import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../db/client.js';
import { claimNext, completeJob, failJob, releaseStale, type Job, type JobType } from './queue.js';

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
  run(job: Job): Promise<void>;
  /** Called once when the job will not be retried, so the handler can mark its own records. */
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
  now?: () => Date;
}

export interface Worker {
  start(): void;
  /** Stops polling and waits for running jobs to finish. */
  stop(): Promise<void>;
  /** Claims and runs due jobs up to the free slots; resolves when they finish. For tests. */
  tick(): Promise<void>;
  /** Asks for a tick soon, e.g. right after a job is queued. */
  poke(): void;
}

/** One in-process worker on the jobs table (ADR-003: no Redis). */
export function createWorker({
  db,
  log,
  handlers,
  concurrency = 2,
  pollMs = 1000,
  maxAttempts = 3,
  now = () => new Date(),
}: WorkerOptions): Worker {
  const running = new Set<Promise<void>>();
  let timer: NodeJS.Timeout | undefined;
  let stopped = true;

  const runOne = async (job: Job): Promise<void> => {
    const handler = handlers[job.type];
    try {
      await handler.run(job);
      completeJob(db, job.id);
    } catch (error) {
      const permanent = error instanceof PermanentJobError;
      const code =
        error instanceof PermanentJobError || error instanceof RetryableJobError
          ? error.code
          : 'internal_error';
      if (code === 'internal_error') {
        // Frames only: the first stack line is the message, which may quote input.
        const frames =
          error instanceof Error ? error.stack?.split('\n').slice(1).join('\n') : undefined;
        log.error({ jobId: job.id, type: job.type, frames }, 'job crashed');
      }
      const retry = failJob(db, job, code, {
        maxAttempts: permanent ? job.attempts : maxAttempts,
        now: now(),
      });
      log.info(
        { jobId: job.id, type: job.type, attempts: job.attempts, code, retry },
        'job failed',
      );
      if (!retry) handler.giveUp(job, code);
    }
  };

  /** Starts due jobs up to the free slots without waiting for them, so a long job never blocks a free slot. */
  const fill = (): Promise<void>[] => {
    const started: Promise<void>[] = [];
    while (running.size < concurrency) {
      const job = claimNext(db, now());
      if (!job) break;
      const task: Promise<void> = runOne(job).finally(() => {
        running.delete(task);
        // A slot just freed up: look for the next job straight away.
        if (!stopped) schedule(0);
      });
      running.add(task);
      started.push(task);
    }
    return started;
  };

  const tick = async (): Promise<void> => {
    await Promise.all(fill());
  };

  const schedule = (delay: number): void => {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        fill();
      } catch (error) {
        log.error({ code: (error as { code?: string }).code }, 'job queue poll failed');
      }
      schedule(pollMs);
    }, delay);
  };

  return {
    start() {
      stopped = false;
      const released = releaseStale(db, undefined, now());
      if (released > 0) log.warn({ released }, 'released jobs left running by a previous process');
      schedule(0);
    },
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await Promise.all(running);
    },
    tick,
    poke() {
      if (!stopped && running.size < concurrency) schedule(0);
    },
  };
}
