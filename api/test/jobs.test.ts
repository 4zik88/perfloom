import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import {
  backoffMs,
  claimNext,
  completeJob,
  enqueue,
  failJob,
  findStale,
  heartbeat,
  type Job,
} from '../src/jobs/queue.js';
import {
  createWorker,
  PermanentJobError,
  RetryableJobError,
  type JobHandler,
  type WorkerOptions,
} from '../src/jobs/worker.js';

const T0 = new Date('2026-10-27T10:00:00.000Z');
const at = (ms: number) => new Date(T0.getTime() + ms);

/** Resolves once `check` passes, polling every few milliseconds; fails after `ms`. */
const eventually = async (check: () => boolean, ms = 2000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('condition not reached in time');
    await new Promise((done) => setTimeout(done, 5));
  }
};

describe('job queue', () => {
  let db: Db;
  const row = (id: string) =>
    db.$client
      .prepare('select status, attempts, run_after, last_error, locked_at from jobs where id = ?')
      .get(id) as {
      status: string;
      attempts: number;
      run_after: string;
      last_error: string | null;
      locked_at: string | null;
    };

  afterEach(() => db.$client.close());

  it('claims due jobs oldest first, once each', () => {
    db = openDb(':memory:');
    const first = enqueue(db, 'audit', { n: 1 }, T0);
    const second = enqueue(db, 'audit', { n: 2 }, at(1000));
    enqueue(db, 'audit', { n: 3 }, at(60_000));

    expect(claimNext(db, at(2000))).toMatchObject({ id: first, payload: { n: 1 }, attempts: 1 });
    expect(claimNext(db, at(2000))).toMatchObject({ id: second, attempts: 1 });
    expect(claimNext(db, at(2000))).toBeNull();
    expect(row(first)).toMatchObject({ status: 'running', locked_at: at(2000).toISOString() });
  });

  it('backs off 30 s, 60 s, 120 s and caps at 15 minutes', () => {
    expect([1, 2, 3, 10].map(backoffMs)).toEqual([30_000, 60_000, 120_000, 900_000]);
  });

  it('requeues a failed job after the backoff, then fails it for good', () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, T0);

    let job = claimNext(db, T0) as Job;
    expect(failJob(db, job, 'psi_timeout', { now: T0 })).toBe(true);
    expect(row(id)).toMatchObject({
      status: 'queued',
      last_error: 'psi_timeout',
      run_after: at(30_000).toISOString(),
    });
    expect(claimNext(db, at(29_999))).toBeNull();

    job = claimNext(db, at(30_000)) as Job;
    expect(job.attempts).toBe(2);
    expect(failJob(db, job, 'psi_timeout', { now: at(30_000) })).toBe(true);

    job = claimNext(db, at(90_000)) as Job;
    expect(failJob(db, job, 'psi_timeout', { now: at(90_000) })).toBe(false);
    expect(row(id)).toMatchObject({ status: 'failed', attempts: 3 });
  });

  it('treats a job as abandoned only when its lease is not renewed', () => {
    db = openDb(':memory:');
    const kept = enqueue(db, 'audit', {}, T0);
    const lost = enqueue(db, 'audit', {}, T0);
    claimNext(db, T0);
    claimNext(db, T0);
    heartbeat(db, [kept], at(50_000));

    expect(findStale(db, 60_000, at(61_000)).map((job) => job.id)).toEqual([lost]);
  });

  it('drops the late outcome of a run whose attempt was taken over', () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, T0);
    const first = claimNext(db, T0) as Job;
    // Recovered as abandoned and claimed again by another process.
    expect(failJob(db, first, 'abandoned', { now: T0 })).toBe(true);
    const second = claimNext(db, at(30_000)) as Job;

    expect(completeJob(db, first)).toBe(false);
    expect(failJob(db, first, 'job_timeout', { now: at(30_000) })).toBeNull();
    expect(row(id)).toMatchObject({ status: 'running', attempts: 2 });
    expect(completeJob(db, second)).toBe(true);
    expect(row(id).status).toBe('done');
  });

  it('gives a job with an unreadable payload a null payload instead of throwing', () => {
    db = openDb(':memory:');
    db.$client
      .prepare(
        "insert into jobs (id, type, payload_json, run_after) values ('j', 'audit', '{oops', ?)",
      )
      .run(T0.toISOString());
    expect(claimNext(db, T0)).toMatchObject({ id: 'j', payload: null });
  });
});

describe('worker', () => {
  let db: Db;
  let lines: string[];
  const logger = () => {
    lines = [];
    return Fastify({
      logger: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
    }).log;
  };
  afterEach(() => db.$client.close());

  const status = (id: string) =>
    (db.$client.prepare('select status from jobs where id = ?').get(id) as { status: string })
      .status;

  const handler = (run: JobHandler['run'], events: string[] = []): JobHandler => ({
    run,
    retrying: (job, code) => void events.push(`retrying ${job.id}:${code}`),
    giveUp: (job, code) => void events.push(`gave up ${job.id}:${code}`),
  });

  const worker = (options: Partial<WorkerOptions> & Pick<WorkerOptions, 'handlers'>) =>
    createWorker({ db, log: logger(), now: () => T0, ...options });

  it('runs at most `concurrency` jobs at once and completes them', async () => {
    db = openDb(':memory:');
    const ids = [1, 2, 3].map((n) => enqueue(db, 'audit', { n }, T0));
    let active = 0;
    let peak = 0;
    const w = worker({
      concurrency: 2,
      handlers: {
        audit: handler(async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((done) => setTimeout(done, 5));
          active -= 1;
        }),
      },
    });

    await w.tick();
    expect(peak).toBe(2);
    expect(ids.map(status)).toEqual(['done', 'done', 'queued']);
    await w.tick();
    expect(status(ids[2] ?? '')).toBe('done');
  });

  it('tells the handler about each retry, then gives up after the last attempt', async () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, T0);
    const events: string[] = [];
    let clock = T0;
    const w = worker({
      now: () => clock,
      handlers: {
        audit: handler(async () => {
          throw new RetryableJobError('psi_unavailable');
        }, events),
      },
    });

    for (const offset of [0, 30_000, 90_000]) {
      clock = at(offset);
      await w.tick();
    }
    expect(status(id)).toBe('failed');
    expect(events).toEqual([
      `retrying ${id}:psi_unavailable`,
      `retrying ${id}:psi_unavailable`,
      `gave up ${id}:psi_unavailable`,
    ]);
  });

  it('fails a permanent error at once', async () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, T0);
    const events: string[] = [];
    await worker({
      handlers: {
        audit: handler(async () => {
          throw new PermanentJobError('audit_missing');
        }, events),
      },
    }).tick();
    expect(status(id)).toBe('failed');
    expect(events).toEqual([`gave up ${id}:audit_missing`]);
  });

  it('fails a job of an unknown type without crashing', async () => {
    db = openDb(':memory:');
    db.$client
      .prepare(
        "insert into jobs (id, type, payload_json, run_after) values ('j', 'mystery', '{}', ?)",
      )
      .run(T0.toISOString());
    await worker({ handlers: { audit: handler(async () => undefined) } }).tick();
    expect(db.$client.prepare("select status, last_error from jobs where id = 'j'").get()).toEqual({
      status: 'failed',
      last_error: 'unknown_type',
    });
  });

  it('survives a handler whose giveUp throws', async () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, T0);
    const w = worker({
      handlers: {
        audit: {
          run: async () => {
            throw new PermanentJobError('audit_missing');
          },
          giveUp: () => {
            throw new Error('database is locked');
          },
        },
      },
    });
    await expect(w.tick()).resolves.toBeUndefined();
    expect(status(id)).toBe('failed');
    expect(lines.join('\n')).toContain('could not record a job failure');
  });

  it('logs where a crash happened but none of its message, even across lines', async () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, T0);
    await worker({
      handlers: {
        audit: handler(async () => {
          throw new SyntaxError(
            'Unexpected token \'<\', "<!DOCTYPE html>\n<title>private-client.example</title>" is not valid JSON',
          );
        }),
      },
    }).tick();

    const text = lines.join('\n');
    expect(text).toContain('job crashed');
    expect(text).toContain('jobs.test.ts');
    expect(text).not.toContain('private-client');
    expect(text).not.toContain('DOCTYPE');
    expect(db.$client.prepare('select last_error from jobs where id = ?').get(id)).toEqual({
      last_error: 'internal_error',
    });
  });

  it('aborts a run that takes too long and retries it', async () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, T0);
    let aborted = false;
    await worker({
      jobTimeoutMs: 20,
      handlers: {
        audit: handler(
          (_job, signal) =>
            new Promise<void>((done) => {
              signal.addEventListener('abort', () => {
                aborted = true;
                done();
              });
            }),
        ),
      },
    }).tick();
    expect(aborted).toBe(true);
    expect(db.$client.prepare('select status, last_error from jobs where id = ?').get(id)).toEqual({
      status: 'queued',
      last_error: 'job_timeout',
    });
  });

  it('recovers a job abandoned by a stopped process, counting it as an attempt', async () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, T0);
    claimNext(db, T0);
    const events: string[] = [];
    const w = worker({
      now: () => at(2 * 60_000),
      handlers: { audit: handler(async () => undefined, events) },
    });

    expect(w.recoverAbandoned()).toBe(1);
    expect(status(id)).toBe('queued');
    expect(events).toEqual([`retrying ${id}:abandoned`]);
  });

  it('fails a job that keeps being abandoned instead of looping across restarts', async () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, T0);
    const events: string[] = [];
    for (const minute of [0, 10, 20]) {
      claimNext(db, at(minute * 60_000 + 60_000));
      worker({
        now: () => at(minute * 60_000 + 3 * 60_000),
        handlers: { audit: handler(async () => undefined, events) },
      }).recoverAbandoned();
    }
    expect(status(id)).toBe('failed');
    expect(events.at(-1)).toBe(`gave up ${id}:abandoned`);
  });

  it('picks up a queued job after start, and again when poked', async () => {
    db = openDb(':memory:');
    const first = enqueue(db, 'audit', {}, new Date());
    const w = createWorker({
      db,
      log: logger(),
      pollMs: 60_000,
      handlers: { audit: handler(async () => undefined) },
    });
    w.start();
    await eventually(() => status(first) === 'done');

    const second = enqueue(db, 'audit', {}, new Date());
    w.poke();
    await eventually(() => status(second) === 'done');
    await w.stop();
  });

  it('waits for a running job on stop', async () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, new Date());
    let release: () => void = () => undefined;
    const w = createWorker({
      db,
      log: logger(),
      handlers: {
        audit: handler(() => new Promise<void>((done) => (release = done))),
      },
    });
    w.start();
    await eventually(() => status(id) === 'running');

    let stopped = false;
    const stopping = w.stop().then(() => (stopped = true));
    await new Promise((done) => setTimeout(done, 20));
    expect(stopped).toBe(false);
    release();
    await stopping;
    expect(status(id)).toBe('done');
  });

  it('stops after the grace period even if a job never finishes', async () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, new Date());
    const w = createWorker({
      db,
      log: logger(),
      stopTimeoutMs: 20,
      handlers: { audit: handler(() => new Promise<void>(() => undefined)) },
    });
    w.start();
    await eventually(() => status(id) === 'running');
    await w.stop();
    expect(lines.join('\n')).toContain('stopped with jobs still running');
  });
});
