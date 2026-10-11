import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../db/client.js';
import { stackFrames } from '../http/stack-frames.js';
import {
  claimNext,
  completeJob,
  failJob,
  findStale,
  heartbeat,
  payloadOf,
  type Job,
  type JobType,
} from './queue.js';

/**
 * Thrown by a handler for a failure that will not go away on retry (bad input,
 * a site that no longer exists). The job fails at once instead of backing off.
 */
export class PermanentJobError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** Thrown for a failure worth retrying; `code` is what gets stored. */
export class RetryableJobError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export interface JobHandler {
  /** Does the work. `signal` aborts when the job runs out of time or the worker stops. */
  run(job: Job, signal: AbortSignal): Promise<void>;
  /** The job failed and goes back to the queue for another attempt. */
  retrying?(job: Job, code: string): void;
  /** The job failed for good, so the handler can mark its own records. */
  giveUp(job: Job, code: string): void;
}

export interface WorkerOptions {
  db: Db;
  log: FastifyBaseLogger;
  handlers: Record<JobType, JobHandler>;
  /** Jobs run at once; PageSpeed throttles around 4-5 concurrent requests (ARCHITECTURE.md §6.3). */
  concurrency?: number;
  pollMs?: number;
  maxAttempts?: number;
  /** Longest a single run may take before it is aborted and counted as a failed attempt. */
  jobTimeoutMs?: number;
  /** How often running jobs renew their lease. */
  heartbeatMs?: number;
  /** A lease older than this means the process holding the job is gone. */
  staleMs?: number;
  /** How often to look for abandoned jobs, besides once at start. */
  maintenanceMs?: number;
  /** How long stop() waits for running jobs before leaving them to the lease. */
  stopTimeoutMs?: number;
  now?: () => Date;
}

export interface Worker {
  start(): void;
  /** Stops taking jobs and waits (up to stopTimeoutMs) for running ones to finish. */
  stop(): Promise<void>;
  /** Claims and runs due jobs up to the free slots; resolves when they finish. For tests. */
  tick(): Promise<void>;
  /** Asks for a tick soon, e.g. right after a job is queued. */
  poke(): void;
  /** Fails or requeues jobs whose lease ran out. Runs on start and every maintenanceMs. */
  recoverAbandoned(): number;
}

/** One in-process worker on the jobs table (ADR-003: no Redis). */
export function createWorker({
  db,
  log,
  handlers,
  concurrency = 2,
  pollMs = 1000,
  maxAttempts = 3,
  jobTimeoutMs = 3 * 60_000,
  heartbeatMs = 15_000,
  staleMs = 60_000,
  maintenanceMs = 60_000,
  stopTimeoutMs = 20_000,
  now = () => new Date(),
}: WorkerOptions): Worker {
  const running = new Map<string, { task: Promise<void>; controller: AbortController }>();
  const handlerFor = (type: string): JobHandler | undefined =>
    (handlers as Record<string, JobHandler | undefined>)[type];
  let pollTimer: NodeJS.Timeout | undefined;
  let heartbeatTimer: NodeJS.Timeout | undefined;
  let lastMaintenance = 0;
  let stopped = true;

  /** Records the outcome of a failed attempt and tells the handler. Never throws. */
  const settleFailure = (job: Job, code: string, permanent: boolean): void => {
    try {
      const retry = failJob(db, job, code, {
        maxAttempts: permanent ? job.attempts : maxAttempts,
        now: now(),
      });
      if (retry === null) {
        log.info({ jobId: job.id, code }, 'late failure of a run that was taken over, dropped');
        return;
      }
      log.info(
        { jobId: job.id, type: job.type, attempts: job.attempts, code, retry },
        'job failed',
      );
      const handler = handlerFor(job.type);
      if (retry) handler?.retrying?.(job, code);
      else handler?.giveUp(job, code);
    } catch (error) {
      log.error({ jobId: job.id, frames: stackFrames(error) }, 'could not record a job failure');
    }
  };

  /** Runs one job to an outcome. Never rejects: a rejection here would crash the process. */
  const runOne = async (job: Job, controller: AbortController): Promise<void> => {
    const handler = handlerFor(job.type);
    if (!handler) {
      settleFailure(job, 'unknown_type', true);
      return;
    }
    let timeout: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        handler.run(job, controller.signal),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => {
            // Reject first: a handler that resolves as soon as it is aborted must not win the race.
            reject(new RetryableJobError('job_timeout'));
            controller.abort();
          }, jobTimeoutMs);
        }),
      ]);
      if (!completeJob(db, job)) {
        log.info({ jobId: job.id }, 'late completion of a run that was taken over, dropped');
      }
    } catch (error) {
      const known = error instanceof PermanentJobError || error instanceof RetryableJobError;
      const code = known ? error.code : 'internal_error';
      if (!known) {
        log.error({ jobId: job.id, type: job.type, frames: stackFrames(error) }, 'job crashed');
      }
      settleFailure(job, code, error instanceof PermanentJobError);
    } finally {
      clearTimeout(timeout);
    }
  };

  const recoverAbandoned = (): number => {
    let count = 0;
    try {
      for (const stale of findStale(db, staleMs, now())) {
        if (running.has(stale.id)) continue;
        count += 1;
        settleFailure({ ...stale, payload: payloadOf(db, stale.id) }, 'abandoned', false);
      }
    } catch (error) {
      log.error({ frames: stackFrames(error) }, 'could not recover abandoned jobs');
    }
    if (count > 0) log.warn({ count }, 'recovered jobs abandoned by a stopped process');
    return count;
  };

  /** Starts due jobs up to the free slots without waiting for them, so a long job never blocks a free slot. */
  const fill = (): Promise<void>[] => {
    const started: Promise<void>[] = [];
    while (running.size < concurrency) {
      const job = claimNext(db, now());
      if (!job) break;
      const controller = new AbortController();
      const task = runOne(job, controller).finally(() => {
        running.delete(job.id);
        // A slot just freed up: look for the next job straight away.
        if (!stopped) schedule(0);
      });
      running.set(job.id, { task, controller });
      started.push(task);
    }
    return started;
  };

  const schedule = (delay: number): void => {
    if (stopped) return;
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      try {
        if (now().getTime() - lastMaintenance >= maintenanceMs) {
          lastMaintenance = now().getTime();
          recoverAbandoned();
        }
        fill();
      } catch (error) {
        log.error({ frames: stackFrames(error) }, 'job queue poll failed');
      }
      schedule(pollMs);
    }, delay);
  };

  return {
    start() {
      stopped = false;
      lastMaintenance = now().getTime();
      recoverAbandoned();
      heartbeatTimer = setInterval(() => {
        try {
          heartbeat(db, [...running.keys()], now());
        } catch (error) {
          log.error({ frames: stackFrames(error) }, 'job heartbeat failed');
        }
      }, heartbeatMs);
      schedule(0);
    },
    async stop() {
      stopped = true;
      clearTimeout(pollTimer);
      clearInterval(heartbeatTimer);
      const tasks = [...running.values()];
      let timer: NodeJS.Timeout | undefined;
      const outcome = await Promise.race([
        Promise.allSettled(tasks.map((entry) => entry.task)).then(() => 'drained' as const),
        new Promise<'timeout'>((done) => {
          timer = setTimeout(() => done('timeout'), stopTimeoutMs);
        }),
      ]);
      clearTimeout(timer);
      if (outcome === 'timeout') {
        // Their lease runs out and the next process retries them.
        for (const entry of tasks) entry.controller.abort();
        log.warn({ running: running.size }, 'stopped with jobs still running');
      }
    },
    async tick() {
      await Promise.allSettled(fill());
    },
    poke() {
      if (!stopped && running.size < concurrency) schedule(0);
    },
    recoverAbandoned,
  };
}
