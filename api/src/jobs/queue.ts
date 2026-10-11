import { randomUUID } from 'node:crypto';
import { and, asc, eq, lt, lte } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { jobs } from '../db/schema.js';

export type JobType = 'audit';

export interface Job {
  id: string;
  type: JobType;
  payload: unknown;
  /** 1 on the first run. */
  attempts: number;
}

/** Anything with insert(): the database itself or a transaction. */
type Writer = Pick<Db, 'insert'>;

/** Queues a job, inside the caller's transaction when given one. */
export function enqueue(db: Writer, type: JobType, payload: unknown, now = new Date()): string {
  const id = randomUUID();
  db.insert(jobs)
    .values({ id, type, payloadJson: JSON.stringify(payload), runAfter: now.toISOString() })
    .run();
  return id;
}

/**
 * Takes the oldest job that is due and marks it running. better-sqlite3 runs
 * this synchronously in one transaction, so two workers never get the same job.
 */
export function claimNext(db: Db, now = new Date()): Job | null {
  return db.transaction((tx) => {
    const next = tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.status, 'queued'), lte(jobs.runAfter, now.toISOString())))
      .orderBy(asc(jobs.runAfter))
      .limit(1)
      .get();
    if (!next) return null;
    const attempts = next.attempts + 1;
    tx.update(jobs)
      .set({ status: 'running', attempts, lockedAt: now.toISOString() })
      .where(eq(jobs.id, next.id))
      .run();
    return {
      id: next.id,
      type: next.type as JobType,
      payload: JSON.parse(next.payloadJson) as unknown,
      attempts,
    };
  });
}

export function completeJob(db: Db, id: string): void {
  db.update(jobs).set({ status: 'done', lockedAt: null }).where(eq(jobs.id, id)).run();
}

/** Delay before retry `attempts + 1`: 30 s, 60 s, 120 s ... capped at 15 minutes. */
export const backoffMs = (attempts: number): number =>
  Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 15 * 60_000);

/**
 * Records a failed run. The job goes back to the queue after a backoff, or
 * fails for good after `maxAttempts`. `code` is a short code, never a message
 * that could quote input. Returns whether the job will be retried.
 */
export function failJob(
  db: Db,
  job: Job,
  code: string,
  { maxAttempts = 3, now = new Date() }: { maxAttempts?: number; now?: Date } = {},
): boolean {
  const retry = job.attempts < maxAttempts;
  db.update(jobs)
    .set({
      status: retry ? 'queued' : 'failed',
      lockedAt: null,
      lastError: code,
      ...(retry
        ? { runAfter: new Date(now.getTime() + backoffMs(job.attempts)).toISOString() }
        : {}),
    })
    .where(eq(jobs.id, job.id))
    .run();
  return retry;
}

/**
 * Puts jobs that have been running longer than `staleMs` back in the queue:
 * the process that held them was stopped (a deploy restarts the container).
 * Returns how many were released.
 */
export function releaseStale(db: Db, staleMs = 5 * 60_000, now = new Date()): number {
  const cutoff = new Date(now.getTime() - staleMs).toISOString();
  return db
    .update(jobs)
    .set({ status: 'queued', lockedAt: null, runAfter: now.toISOString() })
    .where(and(eq(jobs.status, 'running'), lt(jobs.lockedAt, cutoff)))
    .run().changes;
}
