import { createHash } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import type { AuditProcessor } from '../audits/process.js';
import type { Db } from '../db/client.js';
import { psiCache } from '../db/schema.js';
import { RetryableJobError } from '../jobs/worker.js';
import type { PsiFetcher } from './client.js';
import { extractMetrics, type Strategy, type StrategyMetrics } from './extract.js';

export const PSI_ATTRIBUTION = 'Data from Google PageSpeed Insights';
const CACHE_MS = 24 * 60 * 60_000;
const STRATEGIES: Strategy[] = ['mobile', 'desktop'];

/** One strategy as stored in an audit result. */
export type StrategyResult =
  | (StrategyMetrics & { cached: boolean; fetched_at: string })
  | { strategy: Strategy; error: string };

/** What the metrics step hands to the advice step (`src/advice/processor.ts`). */
export interface MetricsResult {
  metrics: { mobile: StrategyResult | undefined; desktop: StrategyResult | undefined } | null;
  attribution?: typeof PSI_ATTRIBUTION;
  /** Why PageSpeed was not asked at all. */
  psi_skipped?: 'local_mode' | 'not_configured';
}

export interface PsiProcessorOptions {
  db: Db;
  fetchPsi: PsiFetcher;
  now?: () => Date;
}

const urlHash = (url: string): string => createHash('sha256').update(url).digest('hex');

/**
 * The audit processor with PageSpeed: mobile, then desktop (one at a time, so
 * two concurrent audits never exceed two PageSpeed requests), each served from
 * a 24-hour cache when possible, unless the audit asks for fresh metrics.
 * Local-mode sites skip PageSpeed. The advice
 * step adds the recommendations.
 */
export function createPsiProcessor({
  db,
  fetchPsi,
  now = () => new Date(),
}: PsiProcessorOptions): AuditProcessor<MetricsResult> {
  const cached = (hash: string, strategy: Strategy, after: string) =>
    db
      .select()
      .from(psiCache)
      .where(
        and(
          eq(psiCache.urlHash, hash),
          eq(psiCache.strategy, strategy),
          gt(psiCache.fetchedAt, after),
        ),
      )
      .get();

  return async ({ siteUrl, localMode, createdAt, fresh, signal }) => {
    if (localMode) {
      return {
        status: 'done',
        psiSummary: null,
        result: { metrics: null, psi_skipped: 'local_mode' },
      };
    }

    const hash = urlHash(siteUrl);
    const results: StrategyResult[] = [];
    for (const strategy of STRATEGIES) {
      const dayAgo = new Date(now().getTime() - CACHE_MS).toISOString();
      // A re-check after a fix reuses only what this audit measured itself (on a retry).
      const hit = cached(hash, strategy, fresh && createdAt > dayAgo ? createdAt : dayAgo);
      if (hit) {
        results.push({
          ...(JSON.parse(hit.metricsJson) as StrategyMetrics),
          cached: true,
          fetched_at: hit.fetchedAt,
        });
        continue;
      }

      const response = await fetchPsi(siteUrl, strategy, signal);
      if (!response.ok) {
        // An outage or quota problem: retry the whole audit later; strategies done so far are cached.
        if (response.kind === 'unavailable') throw new RetryableJobError(response.code);
        results.push({ strategy, error: response.code });
        continue;
      }
      const metrics = extractMetrics(response.body, strategy);
      const fetchedAt = now().toISOString();
      // A failed lab run is often a one-off on Google's side (NO_FCP, PROTOCOL_TIMEOUT):
      // keep it out of the cache so the next audit measures again.
      if (metrics.lab !== null) {
        db.insert(psiCache)
          .values({ urlHash: hash, strategy, metricsJson: JSON.stringify(metrics), fetchedAt })
          .onConflictDoUpdate({
            target: [psiCache.urlHash, psiCache.strategy],
            set: { metricsJson: JSON.stringify(metrics), fetchedAt },
          })
          .run();
      }
      results.push({ ...metrics, cached: false, fetched_at: fetchedAt });
    }

    const usable = results.some(
      (entry) => !('error' in entry) && (entry.lab !== null || entry.field !== null),
    );
    const metrics = { mobile: results[0], desktop: results[1] };
    return {
      // Nothing measured at all: the audit finishes, but marked degraded so the plugin explains why.
      status: usable ? 'done' : 'degraded',
      psiSummary: metrics,
      result: { metrics, attribution: PSI_ATTRIBUTION },
    };
  };
}

/** For installs without a PageSpeed key: audits finish without metrics and say why. */
export const noPsiProcessor: AuditProcessor<MetricsResult> = async ({ localMode }) => ({
  status: localMode ? 'done' : 'degraded',
  psiSummary: null,
  result: { metrics: null, psi_skipped: localMode ? 'local_mode' : 'not_configured' },
});
