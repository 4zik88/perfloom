import type { AuditProcessor } from '../audits/process.js';
import type { MetricsResult } from '../psi/processor.js';
import { evaluateRules } from './evaluate.js';
import type { KnowledgeBase } from './knowledge.js';

/**
 * Adds recommendations to what the metrics step measured. For now the only
 * layer is the rules-only one (ARCHITECTURE.md §6.2, layer 3); the LLM layer
 * and its cache go in front of it next. A rules-only result is `degraded`:
 * correct, but not prioritised for the site, and the plugin says so.
 */
export function withAdvice(
  measure: AuditProcessor<MetricsResult>,
  kb: KnowledgeBase,
): AuditProcessor {
  return async (input) => {
    const outcome = await measure(input);
    return {
      status: 'degraded',
      psiSummary: outcome.psiSummary,
      result: {
        ...outcome.result,
        source: 'rules',
        kb_version: kb.version,
        recommendations: evaluateRules(kb, input.snapshot, outcome.result.metrics),
      },
    };
  };
}
