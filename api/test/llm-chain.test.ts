import { afterEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { recordUsage } from '../src/db/usage.js';
import { overQuota, runChain } from '../src/llm/chain.js';
import {
  LlmError,
  type CompletionRequest,
  type LlmProvider,
  type ProviderLimits,
} from '../src/llm/provider.js';

const NOW = new Date('2026-10-27T10:00:30.000Z');

type Step = string | LlmError;

/** A provider that answers from a script and records the conversations it was sent. */
const fake = (
  model: string,
  steps: Step[],
  limits: ProviderLimits = { rpm: 30, rpd: 1000, tpm: 8000, tpd: 200_000 },
) => {
  const seen: CompletionRequest[] = [];
  const provider: LlmProvider = {
    id: 'groq',
    model,
    usageKey: `llm:groq:${model}`,
    limits,
    async complete(request) {
      seen.push(request);
      const step = steps.shift();
      if (step === undefined) throw new Error('unexpected call');
      if (step instanceof LlmError) throw step;
      return { text: step, usage: { inputTokens: 100, outputTokens: 20 }, model, latencyMs: 5 };
    },
  };
  return { provider, seen };
};

/** Accepts `{"n": <number>}` only. */
const validate = (text: string) => {
  try {
    const value = JSON.parse(text) as { n?: unknown };
    if (typeof value.n === 'number') return { ok: true as const, value: value.n };
  } catch {
    // fall through
  }
  return { ok: false as const, problem: 'n must be a number.' };
};

describe('runChain', () => {
  let db: Db;
  afterEach(() => db.$client.close());

  const run = (providers: LlmProvider[], signal = new AbortController().signal) => {
    db ??= openDb(':memory:');
    return runChain({
      db,
      providers,
      messages: [{ role: 'user', content: 'Give n.' }],
      jsonSchema: { name: 'n', schema: {} },
      maxOutputTokens: 100,
      temperature: 0,
      validate,
      repair: (problem) => ({ role: 'user', content: `Fix: ${problem}` }),
      signal,
      now: () => NOW,
    });
  };

  const usage = () =>
    db.$client
      .prepare(
        'select provider, requests, tokens_in, tokens_out from provider_usage order by provider',
      )
      .all();

  it('returns the first valid answer and counts the request and its tokens', async () => {
    db = openDb(':memory:');
    const first = fake('a', ['{"n": 7}']);
    const second = fake('b', ['{"n": 8}']);
    const result = await run([first.provider, second.provider]);

    expect(result).toMatchObject({
      ok: true,
      value: 7,
      model: 'a',
      tokensIn: 100,
      tokensOut: 20,
      skipped: [],
    });
    expect(second.seen).toEqual([]);
    expect(usage()).toEqual([
      { provider: 'llm:groq:a', requests: 1, tokens_in: 100, tokens_out: 20 },
    ]);
  });

  it('asks once more with the problem spelled out, then accepts the repaired answer', async () => {
    db = openDb(':memory:');
    const only = fake('a', ['{"n": "seven"}', '{"n": 7}']);
    const result = await run([only.provider]);

    expect(result).toMatchObject({ ok: true, value: 7, tokensIn: 200, tokensOut: 40 });
    expect(only.seen[1]?.messages).toEqual([
      { role: 'user', content: 'Give n.' },
      { role: 'assistant', content: '{"n": "seven"}' },
      { role: 'user', content: 'Fix: n must be a number.' },
    ]);
  });

  it('moves on after a second invalid answer, a rate limit or an outage', async () => {
    db = openDb(':memory:');
    const invalid = fake('a', ['nope', 'still nope']);
    const limited = fake('b', [new LlmError('rate_limited', 'http_429')]);
    const down = fake('c', [new LlmError('unavailable', 'timeout')]);
    const good = fake('d', ['{"n": 1}']);
    const result = await run([invalid.provider, limited.provider, down.provider, good.provider]);

    expect(result).toMatchObject({
      ok: true,
      model: 'd',
      skipped: [
        'llm:groq:a=invalid_output',
        'llm:groq:b=rate_limited:http_429',
        'llm:groq:c=unavailable:timeout',
      ],
    });
  });

  it('skips a provider near its quota without calling it', async () => {
    db = openDb(':memory:');
    recordUsage(db, 'llm:groq:a', NOW, { requests: 800 });
    const tired = fake('a', ['{"n": 1}']);
    const fresh = fake('b', ['{"n": 2}']);
    const result = await run([tired.provider, fresh.provider]);

    expect(tired.seen).toEqual([]);
    expect(result).toMatchObject({ ok: true, value: 2, skipped: ['llm:groq:a=quota_rpd'] });
  });

  it('fails without throwing when nothing works, flagging configuration problems', async () => {
    db = openDb(':memory:');
    const rejected = fake('a', [new LlmError('auth', 'http_401')]);
    const truncated = fake('b', [
      new LlmError('truncated', 'max_tokens', { inputTokens: 900, outputTokens: 100 }),
    ]);
    expect(await run([rejected.provider, truncated.provider])).toEqual({
      ok: false,
      skipped: ['llm:groq:a=auth:http_401', 'llm:groq:b=truncated:max_tokens'],
      misconfigured: ['llm:groq:a=auth:http_401'],
    });
    // The cut-off answer still cost tokens.
    expect(usage()).toEqual([
      { provider: 'llm:groq:a', requests: 1, tokens_in: 0, tokens_out: 0 },
      { provider: 'llm:groq:b', requests: 1, tokens_in: 900, tokens_out: 100 },
    ]);
  });

  it('stops once the audit is aborted', async () => {
    db = openDb(':memory:');
    const controller = new AbortController();
    controller.abort();
    const never = fake('a', ['{"n": 1}']);
    expect(await run([never.provider], controller.signal)).toEqual({
      ok: false,
      skipped: [],
      misconfigured: [],
    });
    expect(never.seen).toEqual([]);
  });
});

describe('overQuota', () => {
  const limits = { rpm: 30, rpd: 1000, tpm: 8000, tpd: 200_000 };
  const at = (minute: [number, number], day: [number, number]) => ({
    minute: { requests: minute[0], tokens: minute[1] },
    day: { requests: day[0], tokens: day[1] },
  });

  it('keeps 20 % of the daily and 30 % of the per-minute limits in reserve', () => {
    expect(overQuota(limits, at([0, 0], [799, 0]))).toBeNull();
    expect(overQuota(limits, at([0, 0], [800, 0]))).toBe('quota_rpd');
    expect(overQuota(limits, at([20, 0], [20, 0]))).toBeNull();
    expect(overQuota(limits, at([21, 0], [21, 0]))).toBe('quota_rpm');
    expect(overQuota(limits, at([1, 0], [1, 160_000]))).toBe('quota_tpd');
    expect(overQuota(limits, at([1, 5600], [1, 5600]))).toBe('quota_tpm');
    expect(overQuota({ rpm: 300, rpd: 85 }, at([1, 1_000_000], [1, 1_000_000]))).toBeNull();
  });
});
