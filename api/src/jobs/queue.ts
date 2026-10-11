import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, lt, lte } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { jobs } from '../db/schema.js';

export type JobType = 'audit';

export interface Job {
  id: string;
  type: string;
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
    let payload: unknown = null;
    try {
      payload = JSON.parse(next.payloadJson);
    } catch {
      // Left null: the handler fails it as a bad payload.
    }
    return { id: next.id, type: next.type, payload, attempts };
  });
}

/**
 * Updates only the attempt that is still running: if this run's lease was
 * taken over (recovered as abandoned and run again), its late outcome is
 * dropped instead of overwriting the newer attempt.
 */
const thisAttempt = (job: Job) =>
  and(eq(jobs.id, job.id), eq(jobs.status, 'running'), eq(jobs.attempts, job.attempts));

/** Marks the attempt done. Returns false when the attempt was already taken over. */
export function completeJob(db: Db, job: Job): boolean {
  return (
    db.update(jobs).set({ status: 'done', lockedAt: null }).where(thisAttempt(job)).run()
      .changes === 1
  );
}

/** Delay before retry `attempts + 1`: 30 s, 60 s, 120 s ... capped at 15 minutes. */
export const backoffMs = (attempts: number): number =>
  Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 15 * 60_000);

/**
 * Records a failed run. The job goes back to the queue after a backoff, or
 * fails for good after `maxAttempts`. `code` is a short code, never a message
 * that could quote input. Returns whether the job will be retried, or null
 * when the attempt was already taken over and nothing was recorded.
 */
export function failJob(
  db: Db,
  job: Job,
  code: string,
  { maxAttempts = 3, now = new Date() }: { maxAttempts?: number; now?: Date } = {},
): boolean | null {
  const retry = job.attempts < maxAttempts;
  const changed = db
    .update(jobs)
    .set({
      status: retry ? 'queued' : 'failed',
      lockedAt: null,
      lastError: code,
      ...(retry
        ? { runAfter: new Date(now.getTime() + backoffMs(job.attempts)).toISOString() }
        : {}),
    })
    .where(thisAttempt(job))
    .run().changes;
  return changed === 1 ? retry : null;
}

/** Renews the lease on jobs this process is still running, so they are not taken for abandoned. */
export function heartbeat(db: Db, ids: string[], now = new Date()): void {
  if (ids.length === 0) return;
  db.update(jobs)
    .set({ lockedAt: now.toISOString() })
    .where(and(eq(jobs.status, 'running'), inArray(jobs.id, ids)))
    .run();
}

/**
 * Jobs whose lease ran out: the process running them stopped without
 * finishing (a crash, or a deploy that outlived its grace period). A running
 * job renews its lease every few seconds, so `staleMs` only has to cover a
 * few missed heartbeats. Each one counts as a failed attempt.
 */
export function findStale(db: Db, staleMs: number, now = new Date()): Job[] {
  const cutoff = new Date(now.getTime() - staleMs).toISOString();
  return db
    .select()
    .from(jobs)
    .where(and(eq(jobs.status, 'running'), lt(jobs.lockedAt, cutoff)))
    .all()
    .map((row) => ({ id: row.id, type: row.type, payload: null, attempts: row.attempts }));
}

/** The payload of a job, for handlers that need it after a stale release. */
export function payloadOf(db: Db, id: string): unknown {
  const row = db.select({ payloadJson: jobs.payloadJson }).from(jobs).where(eq(jobs.id, id)).get();
  if (!row) return null;
  try {
    return JSON.parse(row.payloadJson) as unknown;
  } catch {
    return null;
  }
}
