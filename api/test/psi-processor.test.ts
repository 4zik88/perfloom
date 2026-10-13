import { afterEach, describe, expect, it } from 'vitest';
import type { AuditInput } from '../src/audits/process.js';
import type { Snapshot } from '../src/audits/snapshot.js';
import { openDb, type Db } from '../src/db/client.js';
import { RetryableJobError } from '../src/jobs/worker.js';
import type { PsiFetcher, PsiResponse } from '../src/psi/client.js';
import type { Strategy } from '../src/psi/extract.js';
import { createPsiProcessor, noPsiProcessor, PSI_ATTRIBUTION } from '../src/psi/processor.js';

const SITE = 'https://private-client.example';
const T0 = new Date('2026-10-27T10:00:00.000Z');
const HOUR = 60 * 60_000;

/** The smallest PageSpeed body extractMetrics reads: a lab LCP and a performance score. */
const body = (lcp: number) => ({
  lighthouseResult: {
    lighthouseVersion: '12.8.0',
    categories: { performance: { score: 0.5, auditRefs: [] } },
    audits: { 'largest-contentful-paint': { numericValue: lcp } },
  },
});

const input = (overrides: Partial<AuditInput> = {}): AuditInput => ({
  auditId: 'a1',
  siteUrl: SITE,
  localMode: false,
  snapshot: {} as Snapshot,
  createdAt: '2026-10-27T09:59:00.000Z',
  fresh: false,
  signal: new AbortController().signal,
  ...overrides,
});

describe('PageSpeed audit processor', () => {
  let db: Db;
  let clock: Date;
  let calls: string[];
  afterEach(() => db.$client.close());

  const setup = (answer: (strategy: Strategy) => PsiResponse) => {
    db = openDb(':memory:');
    clock = T0;
    calls = [];
    const fetchPsi: PsiFetcher = async (url, strategy) => {
      calls.push(`${strategy} ${url}`);
      return answer(strategy);
    };
    return createPsiProcessor({ db, fetchPsi, now: () => clock });
  };

  it('measures mobile, then desktop, and attributes the data to Google', async () => {
    const process = setup((strategy) => ({
      ok: true,
      body: body(strategy === 'mobile' ? 4200 : 1900),
    }));
    const outcome = await process(input());

    expect(calls).toEqual([`mobile ${SITE}`, `desktop ${SITE}`]);
    expect(outcome.status).toBe('done');
    expect(outcome.result).toMatchObject({
      attribution: PSI_ATTRIBUTION,
      metrics: {
        mobile: {
          strategy: 'mobile',
          cached: false,
          lab: { score: 50, lcp_ms: { value: 4200, rating: 'poor' } },
        },
        desktop: {
          strategy: 'desktop',
          lab: { lcp_ms: { value: 1900, rating: 'needs_improvement' } },
        },
      },
    });
    expect(outcome.psiSummary).toEqual((outcome.result as { metrics: unknown }).metrics);
  });

  it('serves a second audit within 24 hours from the cache', async () => {
    const process = setup(() => ({ ok: true, body: body(3000) }));
    await process(input());
    clock = new Date(T0.getTime() + 23 * HOUR);
    const again = await process(input());

    expect(calls).toHaveLength(2);
    expect(again.result).toMatchObject({
      metrics: {
        mobile: { cached: true, fetched_at: T0.toISOString() },
        desktop: { cached: true },
      },
    });

    clock = new Date(T0.getTime() + 24 * HOUR);
    await process(input());
    expect(calls).toHaveLength(4);
  });

  it('measures again for a re-check after a fix, but its own retry reuses what it measured', async () => {
    let desktopUp = true;
    const process = setup((strategy) =>
      strategy === 'desktop' && !desktopUp
        ? { ok: false, kind: 'unavailable', code: 'psi_quota' }
        : { ok: true, body: body(strategy === 'mobile' ? 4000 : 2000) },
    );
    await process(input());
    expect(calls).toHaveLength(2);

    // An hour later the owner fixes something and asks for a re-check.
    clock = new Date(T0.getTime() + HOUR);
    const recheck = input({
      fresh: true,
      createdAt: new Date(clock.getTime() - 1000).toISOString(),
    });
    desktopUp = false;
    calls = [];
    await expect(process(recheck)).rejects.toBeInstanceOf(RetryableJobError);
    expect(calls).toEqual([`mobile ${SITE}`, `desktop ${SITE}`]);

    // The retry keeps the fresh mobile run and measures only desktop.
    desktopUp = true;
    clock = new Date(T0.getTime() + HOUR + 60_000);
    calls = [];
    const outcome = await process(recheck);
    expect(calls).toEqual([`desktop ${SITE}`]);
    expect(outcome.result).toMatchObject({
      metrics: {
        mobile: { cached: true, fetched_at: new Date(T0.getTime() + HOUR).toISOString() },
        desktop: { cached: false },
      },
    });
  });

  it('keeps the cache per address and stores no address in it', async () => {
    const process = setup(() => ({ ok: true, body: body(3000) }));
    await process(input());
    await process(input({ siteUrl: 'https://other.example' }));
    expect(calls).toHaveLength(4);
    const rows = JSON.stringify(db.$client.prepare('select * from psi_cache').all());
    expect(rows).not.toContain('private-client');
    expect(rows).not.toContain('other.example');
  });

  it('records a page Google could not load and carries on with the other strategy', async () => {
    const process = setup((strategy) =>
      strategy === 'mobile'
        ? { ok: false, kind: 'page_failed', code: 'FAILED_DOCUMENT_REQUEST' }
        : { ok: true, body: body(2000) },
    );
    const outcome = await process(input());

    expect(outcome.status).toBe('done');
    expect(outcome.result).toMatchObject({
      metrics: {
        mobile: { strategy: 'mobile', error: 'FAILED_DOCUMENT_REQUEST' },
        desktop: { lab: { lcp_ms: { value: 2000 } } },
      },
    });
  });

  it('does not cache a failed lab run, so the next audit measures again', async () => {
    let lab = false;
    const process = setup(() => ({
      ok: true,
      body: lab
        ? body(2000)
        : {
            lighthouseResult: {
              runtimeError: { code: 'NO_FCP', message: 'The page did not paint any content.' },
            },
          },
    }));
    const first = await process(input());
    expect(first.status).toBe('degraded');
    expect(first.result).toMatchObject({ metrics: { mobile: { lab: null, lab_error: 'NO_FCP' } } });

    lab = true;
    clock = new Date(T0.getTime() + HOUR);
    const second = await process(input());
    expect(calls).toHaveLength(4);
    expect(second.result).toMatchObject({
      metrics: { mobile: { cached: false, lab: { score: 50 } } },
    });
  });

  it('fails the run, without caching, when Google answers 200 with something else', async () => {
    const process = setup(() => ({ ok: true, body: { kind: 'unexpected' } }));
    await expect(process(input())).rejects.toThrow('not a PageSpeed response');
    expect(db.$client.prepare('select count(*) as n from psi_cache').get()).toEqual({ n: 0 });
  });

  it('marks the audit degraded when nothing could be measured', async () => {
    const process = setup(() => ({ ok: false, kind: 'page_failed', code: 'NO_FCP' }));
    expect((await process(input())).status).toBe('degraded');
  });

  it('asks for a retry when PageSpeed is unavailable, keeping what it already measured', async () => {
    const process = setup((strategy) =>
      strategy === 'mobile'
        ? { ok: true, body: body(3000) }
        : { ok: false, kind: 'unavailable', code: 'psi_quota' },
    );
    await expect(process(input())).rejects.toEqual(new RetryableJobError('psi_quota'));

    // The retry finds mobile in the cache and only asks for desktop.
    calls = [];
    await expect(process(input())).rejects.toBeInstanceOf(RetryableJobError);
    expect(calls).toEqual([`desktop ${SITE}`]);
  });

  it('skips PageSpeed for a local-mode site', async () => {
    const process = setup(() => ({ ok: true, body: body(1) }));
    const outcome = await process(input({ localMode: true }));
    expect(calls).toEqual([]);
    expect(outcome).toEqual({
      status: 'done',
      psiSummary: null,
      result: { metrics: null, psi_skipped: 'local_mode' },
    });
  });

  it('without a key, finishes degraded and says why', async () => {
    db = openDb(':memory:');
    expect(await noPsiProcessor(input())).toEqual({
      status: 'degraded',
      psiSummary: null,
      result: { metrics: null, psi_skipped: 'not_configured' },
    });
    expect((await noPsiProcessor(input({ localMode: true }))).status).toBe('done');
  });
});
