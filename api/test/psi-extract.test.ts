import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractMetrics } from '../src/psi/extract.js';

/**
 * Recorded PageSpeed Insights v5 responses (Lighthouse 13.5), trimmed by
 * scripts/record-psi-fixture.ts to the parts the extractor reads.
 */
const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(
    readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), `fixtures/psi/${name}.json`),
      'utf8',
    ),
  ) as Record<string, unknown>;

describe('extractMetrics on recorded responses', () => {
  it('reads page-level field data with Chrome UX Report ratings (wordpress.org, mobile)', () => {
    const metrics = extractMetrics(fixture('wordpress-org-mobile'), 'mobile');

    expect(metrics.strategy).toBe('mobile');
    expect(metrics.lighthouse_version).toBe('13.5.0');
    expect(metrics.field).toEqual({
      scope: 'page',
      lcp_ms: { value: 2908, rating: 'needs_improvement' },
      inp_ms: { value: 127, rating: 'good' },
      cls: { value: 0.01, rating: 'good' },
      fcp_ms: { value: 2905, rating: 'needs_improvement' },
      ttfb_ms: { value: 1094, rating: 'needs_improvement' },
    });
  });

  it('reads the lab run: score, metrics and ratings on the mobile scale', () => {
    const { lab, lab_error: labError } = extractMetrics(fixture('wordpress-org-mobile'), 'mobile');

    expect(labError).toBeNull();
    expect(lab).toEqual({
      score: 64,
      lcp_ms: { value: 7951, rating: 'poor' },
      cls: { value: 0, rating: 'good' },
      tbt_ms: { value: 192, rating: 'good' },
      fcp_ms: { value: 3136, rating: 'poor' },
      si_ms: { value: 4781, rating: 'needs_improvement' },
      // Server time for the main document, not TTFB: compare the field TTFB of 1094 ms.
      server_ms: { value: 30, rating: 'good' },
    });
  });

  it('rates desktop lab metrics on the stricter desktop scale', () => {
    const { lab } = extractMetrics(fixture('wordpress-org-desktop'), 'desktop');
    // 1261 ms is good on mobile (2500) but not on desktop (1200), as PageSpeed shows it.
    expect(lab?.lcp_ms).toEqual({ value: 1261, rating: 'needs_improvement' });
    expect(lab?.score).toBe(96);
  });

  it('lists failing audits with their savings, worst first, ids only', () => {
    const { opportunities } = extractMetrics(fixture('wordpress-org-mobile'), 'mobile');

    expect(opportunities.length).toBeGreaterThan(0);
    expect(opportunities.length).toBeLessThanOrEqual(25);
    const ids = opportunities.map((entry) => entry.id);
    // Classic audits and Lighthouse 13 insights both appear, with their estimated savings.
    expect(ids).toEqual(expect.arrayContaining(['unused-css-rules', 'render-blocking-insight']));
    expect(
      opportunities.find((entry) => entry.id === 'render-blocking-insight')?.savings_ms,
    ).toBeGreaterThan(0);
    for (const entry of opportunities) {
      expect(entry.id).toMatch(/^[a-z0-9-]+$/);
      expect(entry.score).toBeLessThan(0.9);
    }
    const savings = opportunities.map((entry) => entry.savings_ms ?? 0);
    expect(savings).toEqual([...savings].sort((a, b) => b - a));
    // Metric audits are already in `lab`.
    expect(ids).not.toContain('largest-contentful-paint');
  });

  it('has no field data for a new site, but a full lab run (perfloom.com)', () => {
    const metrics = extractMetrics(fixture('perfloom-mobile-no-field'), 'mobile');
    expect(metrics.field).toBeNull();
    expect(metrics.lab?.score).toBeGreaterThan(0);
    expect(metrics.lab_error).toBeNull();
  });

  it('reads desktop the same way', () => {
    const metrics = extractMetrics(fixture('wordpress-org-desktop'), 'desktop');
    expect(metrics.strategy).toBe('desktop');
    expect(metrics.field?.scope).toBe('page');
    expect(metrics.field?.inp_ms?.value).toBe(30);
  });

  it('uses origin-wide field data, labelled as such, when the page has none of its own', () => {
    const body = fixture('wordpress-org-mobile');
    // PageSpeed marks the page block as a copy of the origin's when it falls back.
    (body.loadingExperience as Record<string, unknown>).origin_fallback = true;
    const metrics = extractMetrics(body, 'mobile');
    expect(metrics.field?.scope).toBe('origin');
    expect(metrics.field?.lcp_ms).toBeDefined();
  });

  it('reports a failed lab run by its Lighthouse code and keeps the field data', () => {
    const body = fixture('wordpress-org-mobile');
    (body.lighthouseResult as Record<string, unknown>).runtimeError = {
      code: 'NO_FCP',
      message: 'The page did not paint any content.',
    };
    const metrics = extractMetrics(body, 'mobile');
    expect(metrics.lab).toBeNull();
    expect(metrics.lab_error).toBe('NO_FCP');
    expect(metrics.opportunities).toEqual([]);
    expect(metrics.field?.scope).toBe('page');
  });

  it('keeps nothing that could name the site', () => {
    const text = JSON.stringify(extractMetrics(fixture('wordpress-org-mobile'), 'mobile'));
    expect(text).not.toMatch(/https?:|wordpress\.org/);
  });

  it('refuses something that is not a PageSpeed response', () => {
    expect(() => extractMetrics(fixture('failed-document-request'), 'mobile')).toThrow(
      'not a PageSpeed response',
    );
    expect(() => extractMetrics('<html>', 'mobile')).toThrow();
  });

  it('ignores malformed numbers instead of storing them', () => {
    const body = fixture('wordpress-org-mobile');
    const audits = (body.lighthouseResult as { audits: Record<string, Record<string, unknown>> })
      .audits;
    audits['largest-contentful-paint'] = { numericValue: 'fast' };
    audits['cumulative-layout-shift'] = { numericValue: -1 };
    const { lab } = extractMetrics(body, 'mobile');
    expect(lab?.lcp_ms).toBeUndefined();
    expect(lab?.cls).toBeUndefined();
  });
});
