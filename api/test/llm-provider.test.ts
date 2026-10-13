import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createOpenAiCompatible, LlmError, type CompletionRequest } from '../src/llm/provider.js';
import { createProviders } from '../src/llm/providers.js';

const REQUEST: CompletionRequest = {
  messages: [
    { role: 'system', content: 'You rank things.' },
    { role: 'user', content: 'Rank a and b.' },
  ],
  jsonSchema: { name: 'answer', schema: { type: 'object' } },
  maxOutputTokens: 500,
  temperature: 0.2,
};

type Reply = { status: number; body: unknown } | 'network' | 'timeout';

/** A fetch that answers from a script and records each request. */
const scripted = (replies: Reply[]) => {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] =
    [];
  const fake = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      headers: init?.headers as Record<string, string>,
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    const next = replies.shift();
    if (next === undefined) throw new Error('unexpected request');
    if (next === 'network') throw new TypeError('fetch failed');
    if (next === 'timeout') throw new DOMException('The operation timed out.', 'TimeoutError');
    return new Response(JSON.stringify(next.body), { status: next.status });
  }) as typeof fetch;
  return { fake, calls };
};

const answer = (content: string, finish = 'stop') => ({
  status: 200,
  body: {
    model: 'openai/gpt-oss-120b',
    choices: [{ message: { content }, finish_reason: finish }],
    usage: { prompt_tokens: 120, completion_tokens: 40 },
  },
});

const provider = (replies: Reply[], model = 'openai/gpt-oss-120b') => {
  const { fake, calls } = scripted(replies);
  return {
    calls,
    llm: createOpenAiCompatible({
      id: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      key: 'test-key',
      model,
      limits: { rpm: 30, rpd: 1000 },
      fetch: fake,
    }),
  };
};

const signal = () => new AbortController().signal;

describe('OpenAI-compatible provider', () => {
  it('asks for structured output with the model options that suit it', async () => {
    const { llm, calls } = provider([answer('{"ok":true}')]);
    const result = await llm.complete(REQUEST, signal());

    expect(result).toMatchObject({
      text: '{"ok":true}',
      usage: { inputTokens: 120, outputTokens: 40 },
      model: 'openai/gpt-oss-120b',
    });
    expect(calls[0]?.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(calls[0]?.headers.authorization).toBe('Bearer test-key');
    expect(calls[0]?.body).toEqual({
      model: 'openai/gpt-oss-120b',
      messages: REQUEST.messages,
      max_tokens: 500,
      temperature: 0.2,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'answer', schema: { type: 'object' }, strict: true },
      },
      reasoning_effort: 'low',
    });
    expect(llm.usageKey).toBe('llm:groq:openai/gpt-oss-120b');
  });

  it('sends Qwen the schema without strict mode and without reasoning', async () => {
    const { llm, calls } = provider([answer('{}')], 'qwen/qwen3.8-27b');
    await llm.complete(REQUEST, signal());
    expect(calls[0]?.body).toMatchObject({
      response_format: { json_schema: { strict: false } },
      reasoning_effort: 'none',
    });
  });

  it.each([
    [
      { status: 429, body: { error: { message: 'Rate limit reached' } } },
      'rate_limited',
      'http_429',
    ],
    [{ status: 401, body: { error: { message: 'Invalid API Key' } } }, 'auth', 'http_401'],
    [{ status: 403, body: {} }, 'auth', 'http_403'],
    [
      { status: 400, body: { error: { message: 'json_schema not supported' } } },
      'bad_request',
      'http_400',
    ],
    [{ status: 404, body: { error: { message: 'model not found' } } }, 'bad_request', 'http_404'],
    [{ status: 503, body: {} }, 'unavailable', 'http_503'],
    ['network', 'unavailable', 'network'],
    ['timeout', 'unavailable', 'timeout'],
    [{ status: 200, body: { choices: [{ message: {} }] } }, 'unavailable', 'no_content'],
  ] as [Reply, string, string][])('reports %j as %s', async (reply, kind, code) => {
    const { llm } = provider([reply]);
    await expect(llm.complete(REQUEST, signal())).rejects.toMatchObject({ kind, code });
  });

  it('treats an answer cut off at the token limit as unusable, and keeps its token count', async () => {
    const { llm } = provider([answer('{"summary":"The site', 'length')]);
    const error = await llm.complete(REQUEST, signal()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LlmError);
    expect(error).toMatchObject({
      kind: 'truncated',
      usage: { inputTokens: 120, outputTokens: 40 },
    });
  });

  it('never puts the key in an error', async () => {
    const { llm } = provider([{ status: 401, body: { error: { message: 'bad key test-key' } } }]);
    const error = await llm.complete(REQUEST, signal()).catch((caught: unknown) => caught);
    expect(JSON.stringify(error)).not.toContain('test-key');
    expect(String(error)).not.toContain('test-key');
  });
});

describe('createProviders', () => {
  const base = { NODE_ENV: 'test', DATABASE_PATH: ':memory:' } as const;
  const cloudflare = {
    CLOUDFLARE_ACCOUNT_ID: 'b'.repeat(32),
    CLOUDFLARE_AI_TOKEN: 'cf-token',
    GROQ_API_KEY: 'groq-key',
  };

  it('is empty with LLM_PROVIDER=none, the default', () => {
    expect(createProviders(loadConfig(base))).toEqual([]);
  });

  it('chains the primary model and each fallback model, without duplicates', () => {
    const chain = createProviders(
      loadConfig({
        ...base,
        ...cloudflare,
        LLM_PROVIDER: 'cloudflare',
        LLM_FALLBACK_PROVIDER: 'groq',
        LLM_FALLBACK_MODELS: 'openai/gpt-oss-120b, openai/gpt-oss-20b,openai/gpt-oss-120b',
        LLM_LIMITS_JSON: '{"groq":{"rpm":60,"rpd":500}}',
      }),
    );
    expect(chain.map((entry) => [entry.usageKey, entry.limits])).toEqual([
      ['llm:cloudflare:@cf/openai/gpt-oss-120b', { rpm: 300, rpd: 85 }],
      ['llm:groq:openai/gpt-oss-120b', { rpm: 60, rpd: 500, tpm: 8000, tpd: 200_000 }],
      ['llm:groq:openai/gpt-oss-20b', { rpm: 60, rpd: 500, tpm: 8000, tpd: 200_000 }],
    ]);
  });

  it.each([
    [
      { LLM_PROVIDER: 'cloudflare', CLOUDFLARE_AI_TOKEN: 'x' },
      'CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AI_TOKEN',
    ],
    [{ LLM_PROVIDER: 'none', LLM_FALLBACK_PROVIDER: 'groq' }, 'groq needs GROQ_API_KEY'],
    [{ CLOUDFLARE_ACCOUNT_ID: 'not-an-id' }, '32 hex characters'],
    [{ LLM_LIMITS_JSON: '{rpm' }, 'not valid JSON'],
    [{ LLM_LIMITS_JSON: '{"groq":{"rpm":30}}' }, 'LLM_LIMITS_JSON'],
  ])('refuses %j at boot', (env, message) => {
    expect(() => loadConfig({ ...base, ...env })).toThrow(message);
  });
});
