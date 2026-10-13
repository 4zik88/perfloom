/**
 * LLM providers (ARCHITECTURE.md §6.1). Cloudflare Workers AI and Groq both
 * speak the OpenAI chat-completions protocol, so one client serves both; a
 * provider is that client plus a base URL, a key, a model and its limits.
 * Providers return the raw text: parsing and validation happen upstream,
 * where a failed answer can be repaired or passed to the next provider.
 */

export type ProviderId = 'cloudflare' | 'groq';

/** Published free-tier limits, from config: they change without notice (ADR-006). */
export interface ProviderLimits {
  rpm: number;
  rpd: number;
  tpm?: number | undefined;
  tpd?: number | undefined;
}

export interface Message {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompletionRequest {
  messages: Message[];
  /** JSON Schema the answer must follow; providers apply it as structured output. */
  jsonSchema: { name: string; schema: Record<string, unknown> };
  maxOutputTokens: number;
  temperature: number;
}

export interface CompletionResult {
  text: string;
  usage: { inputTokens: number; outputTokens: number };
  model: string;
  latencyMs: number;
}

export interface LlmProvider {
  readonly id: ProviderId;
  readonly model: string;
  /** Where its usage is counted: Groq's limits are per model, so the model is part of it. */
  readonly usageKey: string;
  readonly limits: ProviderLimits;
  complete(request: CompletionRequest, signal: AbortSignal): Promise<CompletionResult>;
}

/**
 * Why a call failed, as a short code. `rate_limited` and `unavailable` are
 * expected on free tiers and move on to the next provider; `auth` and
 * `bad_request` mean a configuration problem worth an error log.
 */
export class LlmError extends Error {
  constructor(
    readonly kind: 'rate_limited' | 'unavailable' | 'auth' | 'bad_request' | 'truncated',
    readonly code: string,
    /** Tokens the failed call still used, when the provider reported them. */
    readonly usage?: CompletionResult['usage'],
  ) {
    super(code);
    this.name = 'LlmError';
  }
}

export interface OpenAiCompatibleOptions {
  id: ProviderId;
  baseUrl: string;
  key: string;
  model: string;
  limits: ProviderLimits;
  fetch?: typeof fetch;
  /** Per call; a whole audit's advice step has its own, longer deadline. */
  timeoutMs?: number;
}

/**
 * Per-model request options, found by trying each model on 2026-10-13:
 * gpt-oss honours strict JSON Schema and a low reasoning effort (fewer
 * tokens, faster); Qwen 3 takes the schema without strict mode and can skip
 * reasoning altogether.
 */
const modelOptions = (model: string): Record<string, unknown> =>
  model.includes('gpt-oss')
    ? { reasoning_effort: 'low' }
    : model.includes('qwen')
      ? { reasoning_effort: 'none' }
      : {};
const strictSchema = (model: string): boolean => model.includes('gpt-oss');

export function createOpenAiCompatible({
  id,
  baseUrl,
  key,
  model,
  limits,
  fetch: fetchImpl = fetch,
  timeoutMs = 30_000,
}: OpenAiCompatibleOptions): LlmProvider {
  return {
    id,
    model,
    usageKey: `llm:${id}:${model}`,
    limits,
    async complete(request, signal) {
      const started = Date.now();
      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            model,
            messages: request.messages,
            max_tokens: request.maxOutputTokens,
            temperature: request.temperature,
            response_format: {
              type: 'json_schema',
              json_schema: { ...request.jsonSchema, strict: strictSchema(model) },
            },
            ...modelOptions(model),
          }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        });
      } catch (error) {
        const timeout = error instanceof Error && error.name === 'TimeoutError';
        throw new LlmError('unavailable', timeout ? 'timeout' : 'network');
      }

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new LlmError(
          response.status === 429 ? 'rate_limited' : 'unavailable',
          `http_${response.status}`,
        );
      }
      if (response.status === 429) throw new LlmError('rate_limited', 'http_429');
      if (response.status === 401 || response.status === 403) {
        throw new LlmError('auth', `http_${response.status}`);
      }
      if (response.status === 400 || response.status === 404 || response.status === 422) {
        throw new LlmError('bad_request', `http_${response.status}`);
      }
      if (!response.ok) throw new LlmError('unavailable', `http_${response.status}`);

      const parsed = body as {
        choices?: { message?: { content?: unknown }; finish_reason?: unknown }[];
        usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
        model?: unknown;
      };
      const choice = parsed.choices?.[0];
      const usage = {
        inputTokens: Number(parsed.usage?.prompt_tokens) || 0,
        outputTokens: Number(parsed.usage?.completion_tokens) || 0,
      };
      if (choice?.finish_reason === 'length') {
        throw new LlmError('truncated', 'max_tokens', usage);
      }
      if (typeof choice?.message?.content !== 'string') {
        throw new LlmError('unavailable', 'no_content');
      }
      return {
        text: choice.message.content,
        usage,
        model: typeof parsed.model === 'string' ? parsed.model : model,
        latencyMs: Date.now() - started,
      };
    },
  };
}

export const cloudflareBaseUrl = (accountId: string): string =>
  `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`;
export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
