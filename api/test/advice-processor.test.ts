import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateRules, type AuditMetrics, type Recommendation } from '../src/advice/evaluate.js';
import { loadKnowledge } from '../src/advice/knowledge.js';
import { withAdvice } from '../src/advice/processor.js';
import type { AuditInput, AuditProcessor } from '../src/audits/process.js';
import { Snapshot } from '../src/audits/snapshot.js';
import { openDb, type Db } from '../src/db/client.js';
import {
  buildAdviceInput,
  fingerprintOf,
  PROMPT_VERSION,
  validateAdvice,
} from '../src/llm/prompts/audit.v1.js';
import { LlmError, type CompletionRequest, type LlmProvider } from '../src/llm/provider.js';
import { extractMetrics } from '../src/psi/extract.js';
import type { MetricsResult, StrategyResult } from '../src/psi/processor.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const T0 = new Date('2026-10-27T10:00:00.000Z');
const DAY = 24 * 60 * 60_000;
const kb = loadKnowledge();

const SHOP = Snapshot.parse(
  JSON.parse(
    readFileSync(
      resolve(
        HERE,
        '../../plugin/tests/fixtures/snapshots/elementor-litespeed-woo-fetched-cdn.json',
      ),
      'utf8',
    ),
  ),
);

const recorded = (name: string, strategy: 'mobile' | 'desktop'): StrategyResult => ({
  ...extractMetrics(
    JSON.parse(readFileSync(resolve(HERE, `fixtures/psi/${name}.json`), 'utf8')),
    strategy,
  ),
  cached: false,
  fetched_at: T0.toISOString(),
});
const METRICS: AuditMetrics = {
  mobile: recorded('wordpress-org-mobile', 'mobile'),
  desktop: recorded('wordpress-org-desktop', 'desktop'),
};

/** The same ratings with different raw values: another site with the same problems. */
const nudged = (metrics: AuditMetrics): AuditMetrics => {
  const copy = structuredClone(metrics) as { mobile: StrategyResult; desktop: StrategyResult };
  const mobile = copy.mobile as Extract<StrategyResult, { field: unknown }>;
  if (mobile.field?.lcp_ms) mobile.field.lcp_ms.value = 3100;
  for (const entry of mobile.opportunities) entry.savings_ms = (entry.savings_ms ?? 0) + 50;
  return copy;
};

const measure =
  (metrics: AuditMetrics): AuditProcessor<MetricsResult> =>
  async () => ({
    status: 'done',
    psiSummary: metrics,
    result: { metrics, attribution: 'Data from Google PageSpeed Insights' },
  });

const input = (overrides: Partial<AuditInput> = {}): AuditInput => ({
  auditId: 'a1',
  siteUrl: 'https://private-client.example',
  localMode: false,
  snapshot: SHOP,
  createdAt: '2026-10-27T09:59:00.000Z',
  fresh: false,
  signal: new AbortController().signal,
  ...overrides,
});

/** The model's answer: the candidates in reverse order, each with a reason naming it. */
const reversed = (request: CompletionRequest): string => {
  const site = JSON.parse(request.messages[1]?.content.replace(/^Site:\n/, '') ?? '{}') as {
    candidates: { id: string }[];
  };
  return JSON.stringify({
    summary: 'Start with the image at the top of the page.',
    recommendations: [...site.candidates]
      .reverse()
      .map((candidate) => ({ id: candidate.id, why: `Because of ${candidate.id} on this site.` })),
  });
};

const fakeProvider = (answer: (request: CompletionRequest) => string | LlmError) => {
  const seen: CompletionRequest[] = [];
  const provider: LlmProvider = {
    id: 'cloudflare',
    model: '@cf/openai/gpt-oss-120b',
    usageKey: 'llm:cloudflare:@cf/openai/gpt-oss-120b',
    limits: { rpm: 300, rpd: 85 },
    async complete(request) {
      seen.push(request);
      const reply = answer(request);
      if (reply instanceof LlmError) throw reply;
      return {
        text: reply,
        usage: { inputTokens: 1400, outputTokens: 600 },
        model: this.model,
        latencyMs: 9,
      };
    },
  };
  return { provider, seen };
};

describe('withAdvice', () => {
  let db: Db;
  let clock: Date;
  let logs: { level: string; details: object; message: string }[];
  afterEach(() => db.$client.close());

  const setup = (providers: LlmProvider[], metrics: AuditMetrics = METRICS) => {
    db = openDb(':memory:');
    clock = T0;
    logs = [];
    return withAdvice(measure(metrics), {
      kb,
      db,
      providers,
      now: () => clock,
      log: {
        info: (details, message) => logs.push({ level: 'info', details, message }),
        error: (details, message) => logs.push({ level: 'error', details, message }),
      },
    });
  };

  const candidates = (): Recommendation[] => evaluateRules(kb, SHOP, METRICS);

  it('without a provider, serves the rules as they are and marks the audit degraded', async () => {
    const outcome = await setup([])(input());
    expect(outcome.status).toBe('degraded');
    expect(outcome.result).toMatchObject({
      source: 'rules',
      kb_version: kb.version,
      attribution: 'Data from Google PageSpeed Insights',
      recommendations: candidates(),
    });
    expect(outcome.advice).toEqual({
      fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
      source: 'rules',
    });
    expect(db.$client.prepare('select count(*) as n from llm_cache').get()).toEqual({ n: 0 });
  });

  it("ranks and explains the candidates with the model, keeping the knowledge base's steps and this audit's evidence", async () => {
    const { provider, seen } = fakeProvider(reversed);
    const outcome = await setup([provider])(input());
    const expected = candidates().reverse();

    expect(outcome.status).toBe('done');
    expect(outcome.result).toMatchObject({
      source: 'llm',
      summary: 'Start with the image at the top of the page.',
      recommendations: expected.map((candidate) => ({
        ...candidate,
        why: `Because of ${candidate.id} on this site.`,
      })),
    });
    expect(outcome.advice).toEqual({
      fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
      source: 'llm',
      provider: 'cloudflare',
      model: '@cf/openai/gpt-oss-120b',
      tokensIn: 1400,
      tokensOut: 600,
    });
    expect(
      db.$client
        .prepare('select provider, model, prompt_version, kb_version, hits from llm_cache')
        .all(),
    ).toEqual([
      {
        provider: 'cloudflare',
        model: '@cf/openai/gpt-oss-120b',
        prompt_version: PROMPT_VERSION,
        kb_version: kb.version,
        hits: 0,
      },
    ]);
    expect(logs).toEqual([
      expect.objectContaining({
        level: 'info',
        message: 'advice',
        details: expect.objectContaining({ source: 'llm' }),
      }),
    ]);

    // The model sees no address and no raw measurement (ARCHITECTURE.md §4).
    const sent = JSON.stringify(seen[0]?.messages);
    expect(sent).not.toContain('private-client');
    expect(sent).not.toMatch(/2908|1834|10\.2\.1|8\.2\.29/);
    expect(sent).toContain('needs_improvement (real users)');
  });

  it('serves another site with the same stack and ratings from the cache, with its own evidence', async () => {
    const { provider, seen } = fakeProvider(reversed);
    const process = setup([provider]);
    const first = await process(input());

    clock = new Date(T0.getTime() + 13 * DAY);
    const other = withAdvice(measure(nudged(METRICS)), {
      kb,
      db,
      providers: [provider],
      now: () => clock,
    });
    const second = await other(input({ auditId: 'a2', siteUrl: 'https://another-client.example' }));

    expect(seen).toHaveLength(1);
    expect(second.advice).toMatchObject({
      source: 'cache',
      fingerprint: first.advice?.fingerprint,
    });
    expect(second.status).toBe('done');
    const result = second.result as { source: string; recommendations: Recommendation[] };
    expect(result.source).toBe('cache');
    const lcp = result.recommendations
      .find((entry) => entry.id === 'lcp-image-lazy-loaded')
      ?.evidence.find((entry) => entry.type === 'metric');
    expect(lcp).toMatchObject({ metric: 'lcp_ms', value: 3100 });
    expect(db.$client.prepare('select hits from llm_cache').get()).toEqual({ hits: 1 });

    // After 14 days the model is asked again.
    clock = new Date(T0.getTime() + 15 * DAY);
    await process(input());
    expect(seen).toHaveLength(2);
  });

  it('gives a different fingerprint when a rating, the stack or the knowledge base changes', () => {
    const base = buildAdviceInput(SHOP, METRICS, candidates());
    const print = fingerprintOf(base, kb.version);
    expect(fingerprintOf(buildAdviceInput(SHOP, nudged(METRICS), candidates()), kb.version)).toBe(
      print,
    );
    expect(fingerprintOf(base, 'other-kb')).not.toBe(print);

    const older = structuredClone(SHOP);
    older.components = older.components.map((component) =>
      component.slug === 'elementor' ? { ...component, version: '3.31.0' } : component,
    );
    expect(fingerprintOf(buildAdviceInput(older, METRICS, candidates()), kb.version)).not.toBe(
      print,
    );

    const worse = structuredClone(METRICS) as {
      mobile: Extract<StrategyResult, { field: unknown }>;
    };
    if (worse.mobile.field?.cls) worse.mobile.field.cls.rating = 'poor';
    expect(
      fingerprintOf(buildAdviceInput(SHOP, worse as AuditMetrics, candidates()), kb.version),
    ).not.toBe(print);
  });

  it('falls back to the rules when every provider fails, and logs a configuration problem', async () => {
    const { provider } = fakeProvider(() => new LlmError('auth', 'http_401'));
    const outcome = await setup([provider])(input());

    expect(outcome.status).toBe('degraded');
    expect(outcome.result).toMatchObject({ source: 'rules', recommendations: candidates() });
    expect(logs.map((entry) => [entry.level, entry.message])).toEqual([
      ['error', 'LLM provider refused the request'],
      ['info', 'advice'],
    ]);
  });

  it('does not call the model when no rule fires', async () => {
    const { provider, seen } = fakeProvider(reversed);
    const clean = Snapshot.parse(
      JSON.parse(
        readFileSync(
          resolve(HERE, '../../plugin/tests/fixtures/snapshots/block-theme-vanilla.json'),
          'utf8',
        ),
      ),
    );
    const outcome = await setup([provider], null)(input({ snapshot: clean }));
    expect(seen).toEqual([]);
    expect(outcome.result).toMatchObject({ source: 'rules', recommendations: [] });
    expect(outcome.status).toBe('done');
  });

  it('lets a failed measurement fail the audit', async () => {
    db = openDb(':memory:');
    const process = withAdvice(
      async () => {
        throw new Error('psi_quota');
      },
      { kb, db, providers: [] },
    );
    await expect(process(input())).rejects.toThrow('psi_quota');
  });
});

describe('validateAdvice', () => {
  const site = buildAdviceInput(SHOP, METRICS, evaluateRules(kb, SHOP, METRICS));
  const ids = site.candidates.map((candidate) => candidate.id);
  const answer = (list: string[], extra: object = {}) =>
    JSON.stringify({
      summary: 'Fine.',
      recommendations: list.map((id) => ({ id, why: 'Because.' })),
      ...extra,
    });

  it('accepts every candidate once, in any order', () => {
    expect(validateAdvice(answer([...ids].reverse()), site)).toMatchObject({ ok: true });
  });

  it.each([
    ['not JSON', '{"summary": "x"', 'not valid JSON'],
    ['an unknown id', answer([...ids.slice(1), 'invent-a-fix']), 'Unknown: invent-a-fix'],
    ['a missing id', answer(ids.slice(1)), `missing: ${ids[0]}`],
    ['a repeated id', answer([...ids.slice(1), ids[1] ?? '']), 'exactly once'],
    ['an extra field', answer(ids, { steps: [] }), 'Unrecognized key'],
    ['an empty reason', answer(ids).replace(/"Because\."/, '""'), 'recommendations.0.why'],
  ])('refuses %s, saying what is wrong', (_name, text, problem) => {
    const result = validateAdvice(text, site);
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.problem).toContain(problem);
  });
});
