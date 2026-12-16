import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateRules, MAX_RECOMMENDATIONS, type AuditMetrics } from '../src/advice/evaluate.js';
import { loadKnowledge, type KnowledgeBase } from '../src/advice/knowledge.js';
import { Snapshot, SETTINGS_KEYS } from '../src/audits/snapshot.js';
import { extractMetrics, type StrategyMetrics } from '../src/psi/extract.js';
import type { StrategyResult } from '../src/psi/processor.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FETCHED_AT = '2026-10-27T10:00:00.000Z';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A one-file knowledge base from YAML text. */
const kbFrom = (yaml: string): KnowledgeBase => {
  const dir = mkdtempSync(join(tmpdir(), 'perfloom-kb-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'rules.yaml'), yaml);
  return loadKnowledge(dir);
};

/** A rule in YAML with the given conditions (one per line) and options. */
const rule = (
  id: string,
  when: string[],
  { impact = 'medium', effort = 'minutes', supersedes = '' } = {},
) => `
  - id: ${id}
    when:
${when.map((line) => `      ${line}`).join('\n')}
${supersedes ? `    supersedes: [${supersedes}]\n` : ''}    recommendation:
      title: Title of ${id}
      why: A reason.
      impact: ${impact}
      effort: ${effort}
      steps:
        - A step.
`;

const snapshot = (overrides: Partial<Snapshot> = {}): Snapshot => ({
  schema_version: 3,
  components: [],
  plugins: [],
  environment: {
    php_version: '8.3.12',
    wp_version: '6.8.3',
    server_software: 'Apache/2.4',
    object_cache: true,
    multisite: false,
    active_plugin_count: 5,
  },
  home_page: { fetched: false, error: 'timeout' },
  ...overrides,
});

const component = (
  family: Snapshot['components'][number]['family'],
  slug: string,
  extra: Partial<Snapshot['components'][number]> = {},
): Snapshot['components'][number] => ({
  family,
  slug,
  version: '1.0',
  meta: {},
  settings: null,
  ...extra,
});

const measured = (
  strategy: 'mobile' | 'desktop',
  overrides: Partial<StrategyMetrics> = {},
): StrategyResult => ({
  strategy,
  field: null,
  lab: { score: 50 },
  lab_error: null,
  opportunities: [],
  lighthouse_version: '13.5.0',
  cached: false,
  fetched_at: FETCHED_AT,
  ...overrides,
});

const ids = (kb: KnowledgeBase, snap: Snapshot, metrics: AuditMetrics = null) =>
  evaluateRules(kb, snap, metrics).map((entry) => entry.id);

describe('evaluateRules', () => {
  it('fires on a setting only when the plugin reported it with that value', () => {
    const kb = kbFrom(
      `component: wp-rocket\nrules:${rule('delay-off', ['settings.js_delay: false'])}`,
    );
    const rocket = (settings: Record<string, boolean> | null) =>
      snapshot({ components: [component('cache_plugin', 'wp-rocket', { settings })] });

    expect(ids(kb, rocket({ js_delay: false }))).toEqual(['delay-off']);
    expect(ids(kb, rocket({ js_delay: true }))).toEqual([]);
    // Not reported is unknown, not off.
    expect(ids(kb, rocket({}))).toEqual([]);
    expect(ids(kb, rocket(null))).toEqual([]);
    // The rule's component must be installed.
    expect(ids(kb, snapshot({ plugins: [{ slug: 'wp-rocket', version: '3.19' }] }))).toEqual([]);
  });

  it('prefers real-user data to the lab run, and records which one it used', () => {
    const kb = kbFrom(`rules:${rule('slow-lcp', ['metrics.mobile.lcp_ms: [poor]'])}`);
    const lab = { score: 40, lcp_ms: { value: 5200, rating: 'poor' as const } };

    // Field says good: the lab's poor value does not count.
    expect(
      ids(kb, snapshot(), {
        mobile: measured('mobile', {
          field: { scope: 'page', lcp_ms: { value: 2100, rating: 'good' } },
          lab,
        }),
        desktop: undefined,
      }),
    ).toEqual([]);

    // No field LCP: the lab decides.
    const [fromLab] = evaluateRules(kb, snapshot(), {
      mobile: measured('mobile', { field: { scope: 'origin' }, lab }),
      desktop: undefined,
    });
    expect(fromLab?.evidence).toEqual([
      {
        type: 'metric',
        strategy: 'mobile',
        metric: 'lcp_ms',
        source: 'lab',
        value: 5200,
        rating: 'poor',
      },
    ]);

    // A strategy Google could not load gives no evidence.
    expect(
      ids(kb, snapshot(), {
        mobile: { strategy: 'mobile', error: 'FAILED_DOCUMENT_REQUEST' },
        desktop: undefined,
      }),
    ).toEqual([]);
    expect(ids(kb, snapshot(), null)).toEqual([]);
  });

  it('matches either strategy with "any" and lists each match', () => {
    const kb = kbFrom(`rules:${rule('shifts', ['metrics.any.cls: [needs_improvement, poor]'])}`);
    const cls = (value: number, rating: 'good' | 'needs_improvement' | 'poor') => ({
      score: 50,
      cls: { value, rating },
    });
    const [result] = evaluateRules(kb, snapshot(), {
      mobile: measured('mobile', { lab: cls(0.3, 'poor') }),
      desktop: measured('desktop', { lab: cls(0.12, 'needs_improvement') }),
    });
    expect(result?.evidence.map((entry) => entry.strategy)).toEqual(['mobile', 'desktop']);

    expect(
      ids(kb, snapshot(), {
        mobile: measured('mobile', { lab: cls(0.01, 'good') }),
        desktop: measured('desktop', { lab: cls(0.02, 'good') }),
      }),
    ).toEqual([]);
  });

  it('attaches the matching PageSpeed findings with their savings', () => {
    const kb = kbFrom(
      `rules:${rule('css', ['opportunities: [unused-css-rules, render-blocking-insight]'])}`,
    );
    const [result] = evaluateRules(kb, snapshot(), {
      mobile: measured('mobile', {
        opportunities: [
          { id: 'render-blocking-insight', score: 0, savings_ms: 1200 },
          { id: 'unused-javascript', score: 0.3, savings_ms: 900 },
        ],
      }),
      desktop: measured('desktop', {
        opportunities: [{ id: 'unused-css-rules', score: 0.5, savings_ms: null }],
      }),
    });
    expect(result?.evidence).toEqual([
      { type: 'opportunity', strategy: 'mobile', id: 'render-blocking-insight', savings_ms: 1200 },
      { type: 'opportunity', strategy: 'desktop', id: 'unused-css-rules', savings_ms: null },
    ]);
  });

  it('drops a rule that a firing rule supersedes, but not one that did not fire', () => {
    const kb = kbFrom(
      `rules:${rule('generic', ['environment.object_cache: false'])}${rule(
        'specific',
        ['environment.object_cache: false', 'with_any: [woocommerce]'],
        { supersedes: 'generic' },
      )}`,
    );
    const noCache = snapshot({
      environment: { ...snapshot().environment, object_cache: false },
    });
    expect(ids(kb, noCache)).toEqual(['generic']);
    expect(ids(kb, { ...noCache, plugins: [{ slug: 'woocommerce', version: '10.2.1' }] })).toEqual([
      'specific',
    ]);
  });

  it('orders by impact, then effort, then knowledge-base order, and keeps the top ten', () => {
    const always = ['environment.object_cache: true'];
    const kb = kbFrom(
      `rules:${rule('low', always, { impact: 'low' })}${rule('high-hours', always, {
        impact: 'high',
        effort: 'hours',
      })}${rule('medium', always)}${rule('high-minutes', always, { impact: 'high' })}`,
    );
    expect(ids(kb, snapshot())).toEqual(['high-minutes', 'high-hours', 'medium', 'low']);

    const many = kbFrom(
      `rules:${Array.from({ length: 12 }, (_, i) => rule(`r${i}`, always)).join('')}`,
    );
    expect(ids(many, snapshot())).toEqual(
      Array.from({ length: MAX_RECOMMENDATIONS }, (_, i) => `r${i}`),
    );
  });

  it('compares versions by their numeric parts', () => {
    const kb = kbFrom(`component: elementor\nrules:${rule('old', ['version_below: "3.25"'])}`);
    const elementor = (version: string | null) =>
      snapshot({ components: [component('page_builder', 'elementor', { version })] });
    expect(ids(kb, elementor('3.24.9'))).toEqual(['old']);
    expect(ids(kb, elementor('3.9'))).toEqual(['old']);
    expect(ids(kb, elementor('3.25'))).toEqual([]);
    expect(ids(kb, elementor('3.25.0-beta1'))).toEqual([]);
    expect(ids(kb, elementor('4.0.1'))).toEqual([]);
    // No version in the header: unknown, so no claim that it is old.
    expect(ids(kb, elementor(null))).toEqual([]);

    const php = kbFrom(`rules:${rule('php', ['environment.php_below: "8.2"'])}`);
    const withPhp = (version: string) =>
      snapshot({ environment: { ...snapshot().environment, php_version: version } });
    expect(ids(php, withPhp('8.1.30'))).toEqual(['php']);
    expect(ids(php, withPhp('8.2.0'))).toEqual([]);
  });

  it('reads the server product, installed slugs, families and page counts', () => {
    const kb = kbFrom(
      `rules:${rule('not-litespeed', ['environment.server_not: [litespeed, unknown]'])}${rule(
        'no-optimizer',
        ['missing_families: [image_optimizer]'],
      )}${rule('without-rocket', ['without: [wp-rocket]'])}${rule('big-page', [
        'home_page.dom_nodes_over: 1500',
      ])}${rule('many', ['environment.active_plugins_over: 40'])}`,
    );
    const base = snapshot();
    expect(ids(kb, base)).toEqual(['not-litespeed', 'no-optimizer', 'without-rocket']);

    const busy = snapshot({
      environment: { ...base.environment, server_software: 'LiteSpeed', active_plugin_count: 41 },
      components: [component('image_optimizer', 'shortpixel')],
      plugins: [{ slug: 'wp-rocket', version: '3.19' }],
      home_page: {
        fetched: true,
        status: 200,
        html_kb: 300,
        dom_nodes: 2400,
        scripts: 30,
        delayed_scripts: 0,
        inline_scripts: 10,
        styles: 12,
        inline_styles: 4,
      },
    });
    expect(ids(kb, busy)).toEqual(['big-page', 'many']);
    expect(
      ids(kb, snapshot({ environment: { ...base.environment, server_software: 'unknown' } })),
    ).not.toContain('not-litespeed');
  });
});

const pluginSnapshot = (name: string): Snapshot =>
  Snapshot.parse(
    JSON.parse(
      readFileSync(resolve(HERE, `../../plugin/tests/fixtures/snapshots/${name}.json`), 'utf8'),
    ),
  );

const recorded = (name: string, strategy: 'mobile' | 'desktop'): StrategyResult => ({
  ...extractMetrics(
    JSON.parse(readFileSync(resolve(HERE, `fixtures/psi/${name}.json`), 'utf8')),
    strategy,
  ),
  cached: false,
  fetched_at: FETCHED_AT,
});

describe('the real knowledge base', () => {
  const kb = loadKnowledge();
  const shop = pluginSnapshot('elementor-litespeed-woo-fetched-cdn');
  const metrics: AuditMetrics = {
    mobile: recorded('wordpress-org-mobile', 'mobile'),
    desktop: recorded('wordpress-org-desktop', 'desktop'),
  };

  it('advises an Elementor, LiteSpeed Cache and WooCommerce shop from recorded PageSpeed data', () => {
    const result = evaluateRules(kb, shop, metrics);
    expect(result.length).toBeGreaterThan(0);
    expect(result.length).toBeLessThanOrEqual(MAX_RECOMMENDATIONS);
    const found = result.map((entry) => entry.id);
    // UCSS is off in the snapshot and PageSpeed reports unused CSS.
    expect(found).toContain('lscache-ucss-off');
    // A 1834-node home page built with Elementor gets the Elementor advice, not the generic one.
    expect(found).toContain('elementor-large-dom');
    expect(found).not.toContain('large-dom');
    // Nothing for components the site does not have.
    expect(found.filter((id) => id.startsWith('wprocket-'))).toEqual([]);
    // Every metric- or finding-based recommendation says what it rests on.
    for (const entry of result) {
      const rule = kb.rules.find((candidate) => candidate.id === entry.id);
      const measuredRule = rule?.conditions.some((condition) =>
        ['metric', 'opportunity'].includes(condition.kind),
      );
      if (measuredRule) expect(entry.evidence.length).toBeGreaterThan(0);
    }
    // The same input always gives the same list.
    expect(evaluateRules(kb, shop, metrics)).toEqual(result);
  });

  it('without metrics (local mode), gives only the advice the stack alone supports', () => {
    expect(ids(kb, shop, null)).toEqual(['elementor-large-dom']);
  });

  it('names the LiteSpeed Cache delay setting when interactions are slow and JS delay is off', () => {
    const settings = Object.fromEntries(SETTINGS_KEYS.map((key) => [key, true]));
    const litespeed = (jsDelay: boolean) =>
      snapshot({
        components: [
          component('cache_plugin', 'litespeed-cache', {
            settings: { ...settings, js_delay: jsDelay } as never,
          }),
        ],
        environment: { ...snapshot().environment, server_software: 'LiteSpeed' },
      });
    const slow: AuditMetrics = {
      mobile: measured('mobile', {
        field: { scope: 'page', inp_ms: { value: 250, rating: 'needs_improvement' } },
      }),
      desktop: undefined,
    };

    const off = ids(kb, litespeed(false), slow);
    expect(off).toContain('lscache-js-delay-inp');
    expect(off).not.toContain('slow-interactions');
    // With the setting already on, the generic advice stays.
    const on = ids(kb, litespeed(true), slow);
    expect(on).not.toContain('lscache-js-delay-inp');
    expect(on).toContain('slow-interactions');
  });

  it('tells Autoptimize users which switch to use, and asks for a page cache only when none is active', () => {
    const ao = (settings: Record<string, boolean> | null, extra: string[] = []) =>
      snapshot({
        components: [
          component('cache_plugin', 'autoptimize', { settings }),
          ...extra.map((slug) => component('cache_plugin', slug, { settings: null })),
        ],
      });
    const blocking: AuditMetrics = {
      mobile: measured('mobile', {
        field: {
          scope: 'page',
          ttfb_ms: { value: 1900, rating: 'poor' },
          fcp_ms: { value: 3200, rating: 'poor' },
        },
        opportunities: [{ id: 'render-blocking-insight', score: 0.2, savings_ms: 900 }],
      }),
      desktop: undefined,
    };

    // Scripts not deferred: the JavaScript rule replaces the generic advice.
    const notDeferred = ids(kb, ao({ js_minify: true, js_defer: false }), blocking);
    expect(notDeferred).toContain('ao-js-defer-off');
    expect(notDeferred).not.toContain('ao-css-render-blocking');
    expect(notDeferred).not.toContain('render-blocking-resources');
    // Scripts deferred: what is left is CSS.
    const deferred = ids(kb, ao({ js_minify: true, js_defer: true }), blocking);
    expect(deferred).toContain('ao-css-render-blocking');
    expect(deferred).not.toContain('ao-js-defer-off');
    // Without a reading nothing about settings is claimed.
    const unknown = ids(kb, ao(null), blocking);
    expect(unknown).not.toContain('ao-js-defer-off');
    expect(unknown).not.toContain('ao-css-render-blocking');

    // Autoptimize is not a page cache; another cache plugin silences the hint.
    expect(notDeferred).toContain('ao-no-page-cache');
    expect(ids(kb, ao({ js_defer: true }, ['wp-super-cache']), blocking)).not.toContain(
      'ao-no-page-cache',
    );
  });

  it('names the Speed Optimizer switches that are off, and stays quiet when they are on', () => {
    const sgo = (settings: Record<string, boolean>) =>
      snapshot({ components: [component('cache_plugin', 'siteground-optimizer', { settings })] });
    const slow: AuditMetrics = {
      mobile: measured('mobile', {
        field: {
          scope: 'page',
          fcp_ms: { value: 3200, rating: 'poor' },
          lcp_ms: { value: 4200, rating: 'poor' },
        },
        opportunities: [
          { id: 'render-blocking-insight', score: 0.2, savings_ms: 900 },
          { id: 'unminified-css', score: 0.4, savings_ms: 100 },
          { id: 'image-delivery-insight', score: 0.3, savings_ms: 400 },
        ],
      }),
      desktop: undefined,
    };
    const off = ids(
      kb,
      sgo({ page_cache: false, js_defer: false, css_minify: false, lazy_load_images: false }),
      slow,
    );
    expect(off).toEqual(
      expect.arrayContaining([
        'sgo-caching-off',
        'sgo-defer-js-off',
        'sgo-minify-css-off',
        'sgo-lazy-load-off',
      ]),
    );
    expect(off).not.toContain('render-blocking-resources');
    const on = ids(
      kb,
      sgo({ page_cache: true, js_defer: true, css_minify: true, lazy_load_images: true }),
      slow,
    );
    expect(on.filter((id) => id.startsWith('sgo-'))).toEqual([]);
    expect(ids(kb, sgo({}), slow).filter((id) => id.startsWith('sgo-'))).toEqual([]);
  });

  it('names the WP-Optimize switches that are off, and stays quiet when they are on', () => {
    const wpo = (settings: Record<string, boolean>) =>
      snapshot({ components: [component('cache_plugin', 'wp-optimize', { settings })] });
    const slow: AuditMetrics = {
      mobile: measured('mobile', {
        field: { scope: 'page', fcp_ms: { value: 3200, rating: 'poor' } },
        opportunities: [
          { id: 'render-blocking-insight', score: 0.2, savings_ms: 900 },
          { id: 'unminified-css', score: 0.4, savings_ms: 100 },
        ],
      }),
      desktop: undefined,
    };
    const off = ids(kb, wpo({ page_cache: false, css_minify: false, js_defer: false }), slow);
    expect(off).toEqual(
      expect.arrayContaining(['wpo-page-cache-off', 'wpo-minify-off', 'wpo-defer-js-off']),
    );
    expect(off).not.toContain('render-blocking-resources');
    const on = ids(kb, wpo({ page_cache: true, css_minify: true, js_defer: true }), slow);
    expect(on.filter((id) => id.startsWith('wpo-'))).toEqual([]);
    expect(ids(kb, wpo({}), slow).filter((id) => id.startsWith('wpo-'))).toEqual([]);
  });

  it('names the W3 Total Cache switches that are off, and stays quiet when they are on', () => {
    const w3tc = (settings: Record<string, boolean>) =>
      snapshot({ components: [component('cache_plugin', 'w3-total-cache', { settings })] });
    const off = ids(kb, w3tc({ page_cache: false, css_minify: false, lazy_load_images: false }), {
      mobile: measured('mobile', {
        opportunities: [{ id: 'unminified-css', score: 0.4, savings_ms: 120 }],
      }),
      desktop: undefined,
    });
    expect(off).toEqual(
      expect.arrayContaining(['w3tc-page-cache-off', 'w3tc-minify-off', 'w3tc-lazy-load-off']),
    );
    const on = ids(kb, w3tc({ page_cache: true, css_minify: true, lazy_load_images: true }), null);
    expect(on.filter((id) => id.startsWith('w3tc-'))).toEqual([]);
    // Without a reading (an old or broken install) nothing is claimed.
    expect(ids(kb, w3tc({}), null).filter((id) => id.startsWith('w3tc-'))).toEqual([]);
  });

  it('names the WP Fastest Cache switches, and never offers a premium switch it did not report', () => {
    const wpfc = (settings: Record<string, boolean> | null) =>
      snapshot({ components: [component('cache_plugin', 'wp-fastest-cache', { settings })] });
    const slowTaps: AuditMetrics = {
      mobile: measured('mobile', {
        field: { scope: 'page', inp_ms: { value: 250, rating: 'needs_improvement' } },
        opportunities: [
          { id: 'unminified-css', score: 0.4, savings_ms: 100 },
          { id: 'cache-insight', score: 0.3, savings_ms: 50 },
        ],
      }),
      desktop: undefined,
    };

    // Free plugin: only the free switches are read.
    const free = ids(kb, wpfc({ page_cache: false, css_minify: false }), slowTaps);
    expect(free).toEqual(
      expect.arrayContaining([
        'wpfc-page-cache-off',
        'wpfc-minify-css-off',
        'wpfc-browser-caching',
      ]),
    );
    expect(free).not.toContain('static-cache-lifetime');
    expect(free).toContain('slow-interactions');
    expect(free.filter((id) => id.startsWith('wpfc-premium-'))).toEqual([]);

    // Premium active: the delay switch replaces the generic slow-interactions advice.
    const premium = ids(
      kb,
      wpfc({ page_cache: true, js_delay: false, lazy_load_images: false }),
      slowTaps,
    );
    expect(premium).toEqual(
      expect.arrayContaining(['wpfc-premium-delay-js', 'wpfc-premium-lazy-load-off']),
    );
    expect(premium).not.toContain('slow-interactions');

    // Nothing read at all: no setting-based claims.
    const unknown = ids(kb, wpfc(null), null);
    expect(unknown.filter((id) => id.startsWith('wpfc-'))).toEqual([]);
  });

  it('tells a WP Super Cache site that caching is off, or how to speed up a slow one', () => {
    const wpsc = (settings: Record<string, boolean> | null) =>
      snapshot({ components: [component('cache_plugin', 'wp-super-cache', { settings })] });
    const slow: AuditMetrics = {
      mobile: measured('mobile', {
        field: {
          scope: 'page',
          ttfb_ms: { value: 1900, rating: 'poor' },
          fcp_ms: { value: 3200, rating: 'poor' },
        },
        opportunities: [{ id: 'render-blocking-insight', score: 0, savings_ms: 800 }],
      }),
      desktop: undefined,
    };

    const off = ids(kb, wpsc({ page_cache: false }), slow);
    expect(off).toContain('wpsc-caching-off');
    expect(off).not.toContain('wpsc-preload');

    const on = ids(kb, wpsc({ page_cache: true }), slow);
    expect(on).toContain('wpsc-preload');
    expect(on).not.toContain('wpsc-caching-off');
    // Its own advice replaces the generic one, which says "add a plugin".
    expect(on).toContain('wpsc-no-file-optimisation');
    expect(on).not.toContain('render-blocking-resources');

    // Not loaded: no claim about the page cache.
    expect(ids(kb, wpsc(null), slow)).not.toContain('wpsc-caching-off');
  });

  it('tells a LiteSpeed Cache site on Apache that its page cache does nothing', () => {
    const apache = {
      ...shop,
      environment: { ...shop.environment, server_software: 'Apache/2.4' },
    };
    expect(ids(kb, apache, null)).toContain('lscache-not-litespeed-server');
    expect(ids(kb, shop, null)).not.toContain('lscache-not-litespeed-server');
  });
});
