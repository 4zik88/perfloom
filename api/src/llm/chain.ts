import type { Db } from '../db/client.js';
import { recordUsage, usageNow } from '../db/usage.js';
import { LlmError, type LlmProvider, type Message, type ProviderLimits } from './provider.js';

/**
 * Share of a published limit we allow ourselves (ARCHITECTURE.md §6.3): the
 * check runs before a call and other callers share the key, so we stop short
 * of the limit instead of meeting a 429.
 */
const DAY_MARGIN = 0.8;
const MINUTE_MARGIN = 0.7;

/** Why a provider is skipped, or null when it may be called now. */
export function overQuota(
  limits: ProviderLimits,
  usage: ReturnType<typeof usageNow>,
): string | null {
  if (usage.day.requests >= limits.rpd * DAY_MARGIN) return 'quota_rpd';
  if (usage.minute.requests >= limits.rpm * MINUTE_MARGIN) return 'quota_rpm';
  if (limits.tpd !== undefined && usage.day.tokens >= limits.tpd * DAY_MARGIN) return 'quota_tpd';
  if (limits.tpm !== undefined && usage.minute.tokens >= limits.tpm * MINUTE_MARGIN) {
    return 'quota_tpm';
  }
  return null;
}

export interface ChainSuccess<T> {
  ok: true;
  value: T;
  provider: LlmProvider;
  model: string;
  tokensIn: number;
  tokensOut: number;
  /** What happened to the providers tried before this one, e.g. `llm:cloudflare:...=quota_rpd`. */
  skipped: string[];
}

export interface ChainFailure {
  ok: false;
  skipped: string[];
  /** Configuration problems (a rejected key, a request a provider refuses) worth an error log. */
  misconfigured: string[];
}

export interface RunChainOptions<T> {
  db: Db;
  providers: LlmProvider[];
  messages: Message[];
  jsonSchema: { name: string; schema: Record<string, unknown> };
  maxOutputTokens: number;
  temperature: number;
  /** Turns an answer into a value, or explains what is wrong with it for the repair request. */
  validate: (text: string) => { ok: true; value: T } | { ok: false; problem: string };
  repair: (problem: string) => Message;
  signal: AbortSignal;
  now?: () => Date;
}

/**
 * Tries each provider in turn (§6.2 layer 2): skip it when over its quota
 * margin, call it, validate the answer, and on an invalid answer ask once
 * more with the problem spelled out. Every call is counted in
 * `provider_usage`, tokens included. Never throws for provider trouble: the
 * caller falls back to rules on `ok: false`.
 */
export async function runChain<T>({
  db,
  providers,
  messages,
  jsonSchema,
  maxOutputTokens,
  temperature,
  validate,
  repair,
  signal,
  now = () => new Date(),
}: RunChainOptions<T>): Promise<ChainSuccess<T> | ChainFailure> {
  const skipped: string[] = [];
  const misconfigured: string[] = [];

  for (const provider of providers) {
    if (signal.aborted) break;
    const quota = overQuota(provider.limits, usageNow(db, provider.usageKey, now()));
    if (quota !== null) {
      skipped.push(`${provider.usageKey}=${quota}`);
      continue;
    }

    let conversation = messages;
    let tokensIn = 0;
    let tokensOut = 0;
    let outcome: string | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      recordUsage(db, provider.usageKey, now(), { requests: 1 });
      try {
        const result = await provider.complete(
          { messages: conversation, jsonSchema, maxOutputTokens, temperature },
          signal,
        );
        tokensIn += result.usage.inputTokens;
        tokensOut += result.usage.outputTokens;
        recordUsage(db, provider.usageKey, now(), {
          tokensIn: result.usage.inputTokens,
          tokensOut: result.usage.outputTokens,
        });
        const checked = validate(result.text);
        if (checked.ok) {
          return {
            ok: true,
            value: checked.value,
            provider,
            model: result.model,
            tokensIn,
            tokensOut,
            skipped,
          };
        }
        outcome = 'invalid_output';
        conversation = [
          ...conversation,
          { role: 'assistant', content: result.text },
          repair(checked.problem),
        ];
      } catch (error) {
        if (!(error instanceof LlmError)) throw error;
        if (error.usage) {
          recordUsage(db, provider.usageKey, now(), {
            tokensIn: error.usage.inputTokens,
            tokensOut: error.usage.outputTokens,
          });
        }
        outcome = `${error.kind}:${error.code}`;
        if (error.kind === 'auth' || error.kind === 'bad_request') {
          misconfigured.push(`${provider.usageKey}=${outcome}`);
        }
        break;
      }
    }
    skipped.push(`${provider.usageKey}=${outcome ?? 'aborted'}`);
  }
  return { ok: false, skipped, misconfigured };
}
