import { and, eq, gt, sql } from 'drizzle-orm';
import type { AuditProcessor } from '../audits/process.js';
import type { Db } from '../db/client.js';
import { llmCache } from '../db/schema.js';
import { runChain } from '../llm/chain.js';
import {
  adviceJsonSchema,
  AdviceOutput,
  buildAdviceInput,
  buildMessages,
  fingerprintOf,
  PROMPT_VERSION,
  repairMessage,
  validateAdvice,
} from '../llm/prompts/audit.v1.js';
import type { LlmProvider } from '../llm/provider.js';
import type { MetricsResult } from '../psi/processor.js';
import { evaluateRules, type Recommendation } from './evaluate.js';
import type { KnowledgeBase } from './knowledge.js';

const CACHE_MS = 14 * 24 * 60 * 60_000;
/** The whole advice step, every provider and repair included; the job has 7 minutes in all. */
const ADVICE_DEADLINE_MS = 90_000;
const MAX_OUTPUT_TOKENS = 1_500;

interface Log {
  info(details: object, message: string): void;
  error(details: object, message: string): void;
}

export interface AdviceOptions {
  kb: KnowledgeBase;
  db: Db;
  /** In order of preference; empty means rules only (`LLM_PROVIDER=none`). */
  providers: LlmProvider[];
  log?: Log;
  now?: () => Date;
}

/** The candidates in the model's order, each with the model's reason for this site. */
const compose = (candidates: Recommendation[], advice: AdviceOutput): Recommendation[] =>
  advice.recommendations.flatMap(({ id, why }) => {
    const candidate = candidates.find((entry) => entry.id === id);
    return candidate ? [{ ...candidate, why }] : [];
  });

/**
 * Adds recommendations to what the metrics step measured, in three layers
 * (ARCHITECTURE.md §6.2): the rules that fire are the candidates; the
 * fingerprint cache or an LLM ranks them and explains each for this site;
 * when neither can, the rules' own order and wording are used and the audit
 * is `degraded`. Evidence values always come from this audit's own
 * measurements, also on a cache hit.
 */
export function withAdvice(
  measure: AuditProcessor<MetricsResult>,
  { kb, db, providers, log, now = () => new Date() }: AdviceOptions,
): AuditProcessor {
  return async (input) => {
    const outcome = await measure(input);
    const candidates = evaluateRules(kb, input.snapshot, outcome.result.metrics);
    const base = { ...outcome.result, kb_version: kb.version };

    // Nothing to rank: no model call, and nothing missing either.
    if (candidates.length === 0) {
      return {
        status: outcome.status,
        psiSummary: outcome.psiSummary,
        result: { ...base, source: 'rules', recommendations: [] },
        advice: { fingerprint: null, source: 'rules' },
      };
    }

    const adviceInput = buildAdviceInput(input.snapshot, outcome.result.metrics, candidates);
    const fingerprint = fingerprintOf(adviceInput, kb.version);

    const cached = db
      .select()
      .from(llmCache)
      .where(
        and(
          eq(llmCache.fingerprint, fingerprint),
          gt(llmCache.createdAt, new Date(now().getTime() - CACHE_MS).toISOString()),
        ),
      )
      .get();
    if (cached) {
      const advice = AdviceOutput.safeParse(JSON.parse(cached.resultJson));
      if (advice.success) {
        db.update(llmCache)
          .set({ hits: sql`${llmCache.hits} + 1` })
          .where(eq(llmCache.fingerprint, fingerprint))
          .run();
        log?.info({ audit_id: input.auditId, source: 'cache', model: cached.model }, 'advice');
        return {
          status: outcome.status,
          psiSummary: outcome.psiSummary,
          result: {
            ...base,
            source: 'cache',
            summary: advice.data.summary,
            recommendations: compose(candidates, advice.data),
          },
          advice: { fingerprint, source: 'cache', provider: cached.provider, model: cached.model },
        };
      }
    }

    if (providers.length > 0) {
      const chain = await runChain({
        db,
        providers,
        messages: buildMessages(adviceInput),
        jsonSchema: { name: 'audit_advice', schema: adviceJsonSchema(adviceInput) },
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        temperature: 0.2,
        validate: (text) => validateAdvice(text, adviceInput),
        repair: repairMessage,
        signal: AbortSignal.any([input.signal, AbortSignal.timeout(ADVICE_DEADLINE_MS)]),
        now,
      });
      if (chain.ok) {
        const resultJson = JSON.stringify(chain.value);
        const createdAt = now().toISOString();
        db.insert(llmCache)
          .values({
            fingerprint,
            resultJson,
            provider: chain.provider.id,
            model: chain.model,
            promptVersion: PROMPT_VERSION,
            kbVersion: kb.version,
            createdAt,
          })
          .onConflictDoUpdate({
            target: llmCache.fingerprint,
            set: {
              resultJson,
              provider: chain.provider.id,
              model: chain.model,
              createdAt,
              hits: 0,
            },
          })
          .run();
        log?.info(
          {
            audit_id: input.auditId,
            source: 'llm',
            provider: chain.provider.id,
            model: chain.model,
            tokens_in: chain.tokensIn,
            tokens_out: chain.tokensOut,
            skipped: chain.skipped,
          },
          'advice',
        );
        return {
          status: outcome.status,
          psiSummary: outcome.psiSummary,
          result: {
            ...base,
            source: 'llm',
            summary: chain.value.summary,
            recommendations: compose(candidates, chain.value),
          },
          advice: {
            fingerprint,
            source: 'llm',
            provider: chain.provider.id,
            model: chain.model,
            tokensIn: chain.tokensIn,
            tokensOut: chain.tokensOut,
          },
        };
      }
      if (chain.misconfigured.length > 0) {
        log?.error(
          { audit_id: input.auditId, providers: chain.misconfigured },
          'LLM provider refused the request',
        );
      }
      log?.info({ audit_id: input.auditId, source: 'rules', skipped: chain.skipped }, 'advice');
    }

    // Layer 3: correct, but not ranked or explained for this site, and the plugin says so.
    return {
      status: 'degraded',
      psiSummary: outcome.psiSummary,
      result: { ...base, source: 'rules', recommendations: candidates },
      advice: { fingerprint, source: 'rules' },
    };
  };
}
