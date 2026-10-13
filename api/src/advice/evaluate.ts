import type { Snapshot } from '../audits/snapshot.js';
import type { Metric, Rating, Strategy } from '../psi/extract.js';
import type { MetricsResult, StrategyResult } from '../psi/processor.js';
import type {
  Condition,
  KnowledgeBase,
  MetricName,
  RecommendationText,
  Rule,
} from './knowledge.js';

/** Measured PageSpeed results per strategy, or null when nothing was measured. */
export type AuditMetrics = MetricsResult['metrics'];

/** The measurement a recommendation rests on, so the plugin can say why it is listed. */
export type Evidence =
  | {
      type: 'metric';
      strategy: Strategy;
      metric: MetricName;
      /** `field` for real users (Chrome UX Report), `lab` for the Lighthouse run. */
      source: 'field' | 'lab';
      value: number;
      rating: Rating;
    }
  | { type: 'opportunity'; strategy: Strategy; id: string; savings_ms: number | null };

export interface Recommendation extends RecommendationText {
  /** The knowledge-base rule it came from; feedback votes refer to it. */
  id: string;
  /** Slug of the component it is about, or null for advice about the site as a whole. */
  component: string | null;
  evidence: Evidence[];
}

/** At most this many recommendations per audit; a long list is not read. */
export const MAX_RECOMMENDATIONS = 10;

const IMPACT = { high: 0, medium: 1, low: 2 } as const;
const EFFORT = { minutes: 0, hours: 1 } as const;

type SnapshotComponent = Snapshot['components'][number];

const versionParts = (version: string): number[] =>
  version.split('.').map((part) => Number(/^\d+/.exec(part)?.[0] ?? 0));

/** True when `version` is older than `limit`, comparing numeric parts ("8.1.30" < "8.2"). */
const below = (version: string, limit: number[]): boolean => {
  const parts = versionParts(version);
  for (let i = 0; i < Math.max(parts.length, limit.length); i++) {
    const a = parts[i] ?? 0;
    const b = limit[i] ?? 0;
    if (a !== b) return a < b;
  }
  return false;
};

/** One strategy's value for a metric: real-user data when Chrome has it, the lab run otherwise. */
export function metricOf(
  entry: StrategyResult | undefined,
  metric: MetricName,
): { source: 'field' | 'lab'; value: Metric } | null {
  if (entry === undefined || 'error' in entry) return null;
  const field = entry.field?.[metric as keyof NonNullable<typeof entry.field>];
  if (field !== undefined && typeof field === 'object') return { source: 'field', value: field };
  const lab = entry.lab?.[metric as keyof NonNullable<typeof entry.lab>];
  if (lab !== undefined && lab !== null && typeof lab === 'object') {
    return { source: 'lab', value: lab };
  }
  return null;
}

interface Context {
  snapshot: Snapshot;
  metrics: AuditMetrics;
  component: SnapshotComponent | null;
  slugs: Set<string>;
  families: Set<string>;
}

const strategiesOf = (strategy: 'mobile' | 'desktop' | 'any'): Strategy[] =>
  strategy === 'any' ? ['mobile', 'desktop'] : [strategy];

/** Whether one condition holds, with the measurements that show it. Null means it does not hold. */
function check(condition: Condition, ctx: Context): Evidence[] | null {
  const { snapshot, component } = ctx;
  const holds = (value: boolean): Evidence[] | null => (value ? [] : null);

  switch (condition.kind) {
    case 'setting':
      // A setting the plugin did not report is unknown, not off: such a rule does not fire.
      return holds(component?.settings?.[condition.key] === condition.value);
    case 'meta':
      return holds((component?.meta[condition.key] ?? false) === condition.value);
    case 'version_below':
      return holds(
        typeof component?.version === 'string' && below(component.version, condition.version),
      );
    case 'metric': {
      const evidence: Evidence[] = [];
      for (const strategy of strategiesOf(condition.strategy)) {
        const found = metricOf(ctx.metrics?.[strategy], condition.metric);
        if (found && condition.ratings.includes(found.value.rating)) {
          evidence.push({
            type: 'metric',
            strategy,
            metric: condition.metric,
            source: found.source,
            value: found.value.value,
            rating: found.value.rating,
          });
        }
      }
      return evidence.length > 0 ? evidence : null;
    }
    case 'opportunity': {
      const evidence: Evidence[] = [];
      for (const strategy of ['mobile', 'desktop'] as const) {
        const entry = ctx.metrics?.[strategy];
        if (entry === undefined || 'error' in entry) continue;
        for (const opportunity of entry.opportunities) {
          if (condition.ids.includes(opportunity.id)) {
            evidence.push({
              type: 'opportunity',
              strategy,
              id: opportunity.id,
              savings_ms: opportunity.savings_ms,
            });
          }
        }
      }
      return evidence.length > 0 ? evidence : null;
    }
    case 'missing_families':
      return holds(condition.families.every((family) => !ctx.families.has(family)));
    case 'with_any':
      return holds(condition.slugs.some((slug) => ctx.slugs.has(slug)));
    case 'without':
      return holds(condition.slugs.every((slug) => !ctx.slugs.has(slug)));
    case 'object_cache':
      return holds(snapshot.environment.object_cache === condition.value);
    case 'php_below':
      return holds(below(snapshot.environment.php_version, condition.version));
    case 'server': {
      const product = snapshot.environment.server_software.split('/')[0]?.toLowerCase() ?? '';
      return holds(condition.names.includes(product) !== condition.negate);
    }
    case 'active_plugins_over':
      return holds(snapshot.environment.active_plugin_count > condition.value);
    case 'home_page_over': {
      const page = snapshot.home_page;
      return holds(page.fetched && page[condition.key] > condition.value);
    }
  }
}

/** The rule's recommendation when every condition holds, with the evidence gathered on the way. */
function fire(rule: Rule, ctx: Context): Recommendation | null {
  const evidence: Evidence[] = [];
  for (const condition of rule.conditions) {
    const found = check(condition, ctx);
    if (found === null) return null;
    evidence.push(...found);
  }
  return { id: rule.id, component: rule.component, ...rule.recommendation, evidence };
}

/**
 * The rules-only layer (ARCHITECTURE.md §6.2, layer 3): every knowledge-base
 * rule whose conditions hold for this snapshot and these metrics, without a
 * rule another firing rule supersedes, highest impact first, then quickest,
 * then in knowledge-base order. Deterministic: the same input always gives
 * the same list.
 */
export function evaluateRules(
  kb: KnowledgeBase,
  snapshot: Snapshot,
  metrics: AuditMetrics,
): Recommendation[] {
  const slugs = new Set<string>();
  for (const entry of [...snapshot.components, ...snapshot.plugins]) {
    if (entry.slug !== null) slugs.add(entry.slug);
  }
  const families = new Set(snapshot.components.map((component) => component.family));

  const fired: Recommendation[] = [];
  const superseded = new Set<string>();
  for (const rule of kb.rules) {
    let component: SnapshotComponent | null = null;
    if (rule.component !== null) {
      component = snapshot.components.find((entry) => entry.slug === rule.component) ?? null;
      if (component === null) continue;
    }
    const recommendation = fire(rule, { snapshot, metrics, component, slugs, families });
    if (recommendation === null) continue;
    fired.push(recommendation);
    for (const id of rule.supersedes) superseded.add(id);
  }

  return fired
    .map((recommendation, order) => ({ recommendation, order }))
    .filter(({ recommendation }) => !superseded.has(recommendation.id))
    .sort(
      (a, b) =>
        IMPACT[a.recommendation.impact] - IMPACT[b.recommendation.impact] ||
        EFFORT[a.recommendation.effort] - EFFORT[b.recommendation.effort] ||
        a.order - b.order,
    )
    .slice(0, MAX_RECOMMENDATIONS)
    .map(({ recommendation }) => recommendation);
}
