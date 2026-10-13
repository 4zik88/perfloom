import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { audits, sites } from '../db/schema.js';
import type { Job } from '../jobs/queue.js';
import { PermanentJobError, RetryableJobError, type JobHandler } from '../jobs/worker.js';
import type { Snapshot } from './snapshot.js';

export interface AuditInput {
  auditId: string;
  siteUrl: string;
  localMode: boolean;
  snapshot: Snapshot;
  /** When the audit was requested (ISO 8601). */
  createdAt: string;
  /** Requested after a fix: metrics measured before `createdAt` must not be reused. */
  fresh: boolean;
  /** Aborts when the job runs out of time or the worker stops; pass it to outbound requests. */
  signal: AbortSignal;
}

export interface AuditOutcome<Result = unknown> {
  status: 'done' | 'degraded';
  /** Extracted PageSpeed metrics, stored for later audits and the fingerprint. */
  psiSummary: unknown;
  result: Result;
  /** Where the recommendations came from, for the audit row (ARCHITECTURE.md §5). */
  advice?: {
    fingerprint: string | null;
    source: 'llm' | 'cache' | 'rules';
    provider?: string;
    model?: string;
    tokensIn?: number;
    tokensOut?: number;
  };
}

/** Turns one audit's input into its outcome. PageSpeed (week 4) and the advice layers (week 5) plug in here. */
export type AuditProcessor<Result = unknown> = (input: AuditInput) => Promise<AuditOutcome<Result>>;

/** Until PageSpeed is wired in: a finished audit with no metrics and no advice yet. */
export const placeholderProcessor: AuditProcessor = async () => ({
  status: 'done',
  psiSummary: null,
  result: { metrics: null, recommendations: [] },
});

const payloadAuditId = (job: Job): string => {
  const id = (job.payload as { auditId?: unknown } | null)?.auditId;
  if (typeof id !== 'string') throw new PermanentJobError('bad_payload');
  return id;
};

/** The `audit` job: loads the audit and its site, runs the processor, stores the outcome. */
export function createAuditJobHandler(db: Db, process: AuditProcessor): JobHandler {
  return {
    async run(job, signal) {
      const auditId = payloadAuditId(job);
      const row = db
        .select({
          snapshotJson: audits.snapshotJson,
          siteUrl: sites.siteUrl,
          localMode: sites.localMode,
          createdAt: audits.createdAt,
          fresh: audits.fresh,
        })
        .from(audits)
        .innerJoin(sites, eq(audits.siteId, sites.id))
        .where(eq(audits.id, auditId))
        .get();
      if (!row) throw new PermanentJobError('audit_missing');

      db.update(audits).set({ status: 'running' }).where(eq(audits.id, auditId)).run();
      const outcome = await process({
        auditId,
        siteUrl: row.siteUrl,
        localMode: row.localMode,
        snapshot: JSON.parse(row.snapshotJson) as Snapshot,
        createdAt: row.createdAt,
        fresh: row.fresh,
        signal,
      });
      // Only while this run still owns the audit: after a time-out it may already be
      // queued for a retry or failed, and a late result must not overwrite that.
      if (signal.aborted) throw new RetryableJobError('job_timeout');
      db.update(audits)
        .set({
          status: outcome.status,
          psiSummaryJson: outcome.psiSummary === null ? null : JSON.stringify(outcome.psiSummary),
          resultJson: JSON.stringify(outcome.result),
          error: null,
          fingerprint: outcome.advice?.fingerprint ?? null,
          source: outcome.advice?.source ?? null,
          provider: outcome.advice?.provider ?? null,
          model: outcome.advice?.model ?? null,
          tokensIn: outcome.advice?.tokensIn ?? null,
          tokensOut: outcome.advice?.tokensOut ?? null,
          finishedAt: new Date().toISOString(),
        })
        .where(and(eq(audits.id, auditId), eq(audits.status, 'running')))
        .run();
    },
    retrying(job) {
      const id = (job.payload as { auditId?: unknown } | null)?.auditId;
      if (typeof id !== 'string') return;
      // Back in the queue until the next attempt, so the plugin does not show a stalled run.
      db.update(audits).set({ status: 'queued' }).where(eq(audits.id, id)).run();
    },
    giveUp(job, code) {
      const id = (job.payload as { auditId?: unknown } | null)?.auditId;
      if (typeof id !== 'string') return;
      db.update(audits)
        .set({ status: 'failed', error: code, finishedAt: new Date().toISOString() })
        .where(eq(audits.id, id))
        .run();
    },
  };
}
