import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import {
  backoffMs,
  claimNext,
  enqueue,
  failJob,
  releaseStale,
  type Job,
} from '../src/jobs/queue.js';
import {
  createWorker,
  PermanentJobError,
  RetryableJobError,
  type JobHandler,
} from '../src/jobs/worker.js';

const T0 = new Date('2026-10-27T10:00:00.000Z');
const at = (ms: number) => new Date(T0.getTime() + ms);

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

  it('releases jobs a stopped process left running', () => {
    db = openDb(':memory:');
    const stale = enqueue(db, 'audit', {}, T0);
    claimNext(db, T0);
    const fresh = enqueue(db, 'audit', {}, at(4 * 60_000));
    claimNext(db, at(4 * 60_000));

    expect(releaseStale(db, 5 * 60_000, at(6 * 60_000))).toBe(1);
    expect(row(stale).status).toBe('queued');
    expect(row(fresh).status).toBe('running');
  });
});

describe('worker', () => {
  let db: Db;
  // Fastify's no-op logger: these tests check behaviour, not log lines.
  const log = Fastify({ logger: false }).log;
  afterEach(() => db.$client.close());

  const status = (id: string) =>
    (db.$client.prepare('select status from jobs where id = ?').get(id) as { status: string })
      .status;

  const handler = (run: JobHandler['run'], gaveUp: string[] = []): JobHandler => ({
    run,
    giveUp: (job, code) => void gaveUp.push(`${job.id}:${code}`),
  });

  it('runs at most `concurrency` jobs at once and completes them', async () => {
    db = openDb(':memory:');
    const ids = [1, 2, 3].map((n) => enqueue(db, 'audit', { n }, T0));
    let active = 0;
    let peak = 0;
    const worker = createWorker({
      db,
      log,
      concurrency: 2,
      now: () => T0,
      handlers: {
        audit: handler(async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((done) => setTimeout(done, 5));
          active -= 1;
        }),
      },
    });

    await worker.tick();
    expect(peak).toBe(2);
    expect(ids.map(status)).toEqual(['done', 'done', 'queued']);
    await worker.tick();
    expect(status(ids[2] ?? '')).toBe('done');
  });

  it('retries a retryable failure and gives up after the last attempt', async () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, T0);
    const gaveUp: string[] = [];
    let clock = T0;
    const worker = createWorker({
      db,
      log,
      now: () => clock,
      handlers: {
        audit: handler(async () => {
          throw new RetryableJobError('psi_unavailable');
        }, gaveUp),
      },
    });

    await worker.tick();
    expect(status(id)).toBe('queued');
    clock = at(30_000);
    await worker.tick();
    clock = at(90_000);
    await worker.tick();
    expect(status(id)).toBe('failed');
    expect(gaveUp).toEqual([`${id}:psi_unavailable`]);
  });

  it('fails a permanent error at once', async () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, T0);
    const gaveUp: string[] = [];
    const worker = createWorker({
      db,
      log,
      now: () => T0,
      handlers: {
        audit: handler(async () => {
          throw new PermanentJobError('audit_missing');
        }, gaveUp),
      },
    });

    await worker.tick();
    expect(status(id)).toBe('failed');
    expect(gaveUp).toEqual([`${id}:audit_missing`]);
  });

  it('stores a crash as internal_error, never its message', async () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, T0);
    const worker = createWorker({
      db,
      log,
      now: () => T0,
      handlers: {
        audit: handler(async () => {
          throw new Error('cannot parse https://private-client.example');
        }),
      },
    });

    await worker.tick();
    const stored = db.$client.prepare('select last_error from jobs where id = ?').get(id);
    expect(stored).toEqual({ last_error: 'internal_error' });
  });

  it('picks up a queued job soon after start without a tick', async () => {
    db = openDb(':memory:');
    const id = enqueue(db, 'audit', {}, new Date());
    const worker = createWorker({
      db,
      log,
      pollMs: 10,
      handlers: { audit: handler(async () => undefined) },
    });
    worker.start();
    await new Promise((done) => setTimeout(done, 50));
    await worker.stop();
    expect(status(id)).toBe('done');
  });
});
