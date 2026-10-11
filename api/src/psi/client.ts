import { sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { providerUsage } from '../db/schema.js';
import type { Strategy } from './extract.js';

const ENDPOINT = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';

export type PsiResponse =
  | { ok: true; body: unknown }
  /** Google could not load the page (it blocks Lighthouse, DNS fails, no content painted). Not worth retrying soon. */
  | { ok: false; kind: 'page_failed'; code: string }
  /** PageSpeed itself failed: quota, outage, timeout, bad key. Worth retrying later. */
  | { ok: false; kind: 'unavailable'; code: string };

export interface PsiClientOptions {
  /** API key; without one Google allows no requests at all. */
  key: string;
  db: Db;
  fetch?: typeof fetch;
  /** Per request; PageSpeed takes 10-30 s per strategy, occasionally much longer. */
  timeoutMs?: number;
  /** Pause before the one retry on 5xx / network error / timeout. */
  retryDelayMs?: number;
  now?: () => Date;
}

export type PsiFetcher = (
  url: string,
  strategy: Strategy,
  signal: AbortSignal,
) => Promise<PsiResponse>;

/** Counts one request in `provider_usage` for the current UTC minute. */
export function countRequest(db: Db, provider: string, now = new Date()): void {
  const iso = now.toISOString();
  db.insert(providerUsage)
    .values({ provider, day: iso.slice(0, 10), minuteBucket: iso.slice(11, 16), requests: 1 })
    .onConflictDoUpdate({
      target: [providerUsage.provider, providerUsage.day, providerUsage.minuteBucket],
      set: { requests: sql`${providerUsage.requests} + 1` },
    })
    .run();
}

/** Lighthouse's error code from a PageSpeed error message, e.g. `FAILED_DOCUMENT_REQUEST`. */
const lighthouseCode = (message: string): string | null =>
  /Lighthouse returned error: ([A-Z_]{1,60})/.exec(message)?.[1] ?? null;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done) => {
    const onAbort = () => {
      clearTimeout(timer);
      done();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      done();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });

const isTimeout = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');

/**
 * PageSpeed Insights v5, performance category only (ARCHITECTURE.md §6.3).
 * One retry on 5xx, network errors and timeouts. A 429 is not retried here:
 * PageSpeed quotas are per minute and per day, so the job's own backoff (30 s,
 * then 60 s) is the better wait. Errors carry a short
 * code only: the request URL contains the API key and the site address, so
 * neither may reach a log.
 */
export function createPsiClient({
  key,
  db,
  fetch: fetchImpl = fetch,
  timeoutMs = 60_000,
  retryDelayMs = 3_000,
  now = () => new Date(),
}: PsiClientOptions): PsiFetcher {
  const once = async (
    url: string,
    strategy: Strategy,
    signal: AbortSignal,
  ): Promise<PsiResponse & { retry?: boolean }> => {
    const query = new URLSearchParams({ url, strategy, category: 'performance', key });
    countRequest(db, 'psi', now());
    let response: Response;
    try {
      response = await fetchImpl(`${ENDPOINT}?${query.toString()}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        headers: { accept: 'application/json' },
      });
    } catch (error) {
      return {
        ok: false,
        kind: 'unavailable',
        code: isTimeout(error) ? 'psi_timeout' : 'psi_network',
        retry: true,
      };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      // The time limit also covers reading the body, which can be the slow part.
      if (isTimeout(error))
        return { ok: false, kind: 'unavailable', code: 'psi_timeout', retry: true };
      return {
        ok: false,
        kind: 'unavailable',
        code: `psi_http_${response.status}`,
        retry: response.status >= 500,
      };
    }
    if (response.ok) return { ok: true, body };

    const message = String(
      (body as { error?: { message?: unknown } } | null)?.error?.message ?? '',
    );
    const code = lighthouseCode(message);
    // PageSpeed answers 400 or 500 when Lighthouse could not load the page; the site is the problem.
    if (code !== null) return { ok: false, kind: 'page_failed', code };
    if (response.status === 429) return { ok: false, kind: 'unavailable', code: 'psi_quota' };
    // Google answers a bad or restricted key with 400 "API key not valid", not 401.
    if (response.status === 401 || response.status === 403 || /api key/i.test(message)) {
      return { ok: false, kind: 'unavailable', code: 'psi_auth' };
    }
    // A 400 without a Lighthouse code is more likely our request than the site (addresses
    // are checked at registration); a code of its own keeps the two apart in the data.
    if (response.status === 400) return { ok: false, kind: 'page_failed', code: 'psi_bad_request' };
    return {
      ok: false,
      kind: 'unavailable',
      code: `psi_http_${response.status}`,
      retry: response.status >= 500,
    };
  };

  return async (url, strategy, signal) => {
    const first = await once(url, strategy, signal);
    if (first.ok || !first.retry || signal.aborted) return strip(first);
    await sleep(retryDelayMs, signal);
    if (signal.aborted) return strip(first);
    return strip(await once(url, strategy, signal));
  };
}

const strip = (result: PsiResponse & { retry?: boolean }): PsiResponse => {
  if (result.ok) return result;
  return { ok: false, kind: result.kind, code: result.code };
};
