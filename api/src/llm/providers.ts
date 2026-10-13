import type { Config } from '../config.js';
import {
  cloudflareBaseUrl,
  createOpenAiCompatible,
  GROQ_BASE_URL,
  type LlmProvider,
  type ProviderId,
  type ProviderLimits,
} from './provider.js';

/** Models used when LLM_MODEL / LLM_FALLBACK_MODELS are not set (ADR-006). */
export const DEFAULT_MODELS: Record<ProviderId, string> = {
  cloudflare: '@cf/openai/gpt-oss-120b',
  groq: 'openai/gpt-oss-120b',
};

/**
 * Free-tier limits as published on 2026-10-05 (ADR-006), overridable with
 * LLM_LIMITS_JSON. Cloudflare counts neurons, not requests: 10,000 a day is
 * about 85 gpt-oss-120b audits, so the daily request limit stands in for it.
 * Groq's limits apply to each model separately.
 */
export const DEFAULT_LIMITS: Record<ProviderId, ProviderLimits> = {
  cloudflare: { rpm: 300, rpd: 85 },
  groq: { rpm: 30, rpd: 1000, tpm: 8000, tpd: 200_000 },
};

/** The chain from config: the primary provider, then each fallback model in turn. */
export function createProviders(config: Config, fetchImpl: typeof fetch = fetch): LlmProvider[] {
  if (config.LLM_PROVIDER === 'none') return [];

  const make = (id: ProviderId, model: string): LlmProvider => {
    const limits = { ...DEFAULT_LIMITS[id], ...config.LLM_LIMITS_JSON[id] };
    // loadConfig guarantees the credentials of every configured provider.
    const key = id === 'cloudflare' ? config.CLOUDFLARE_AI_TOKEN : config.GROQ_API_KEY;
    const baseUrl =
      id === 'cloudflare' ? cloudflareBaseUrl(config.CLOUDFLARE_ACCOUNT_ID ?? '') : GROQ_BASE_URL;
    return createOpenAiCompatible({ id, baseUrl, key: key ?? '', model, limits, fetch: fetchImpl });
  };

  const chain = [
    make(config.LLM_PROVIDER, config.LLM_MODEL ?? DEFAULT_MODELS[config.LLM_PROVIDER]),
  ];
  const fallback = config.LLM_FALLBACK_PROVIDER;
  if (fallback !== undefined) {
    const models =
      config.LLM_FALLBACK_MODELS.length > 0
        ? config.LLM_FALLBACK_MODELS
        : [DEFAULT_MODELS[fallback]];
    for (const model of models) {
      if (!chain.some((entry) => entry.id === fallback && entry.model === model)) {
        chain.push(make(fallback, model));
      }
    }
  }
  return chain;
}
