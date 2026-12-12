import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  metricOf,
  type AuditMetrics,
  type Evidence,
  type Recommendation,
} from '../../advice/evaluate.js';
import { METRICS } from '../../advice/knowledge.js';
import type { Snapshot } from '../../audits/snapshot.js';
import type { Message } from '../provider.js';

/** Part of the cache key: a prompt change must not serve advice written for the old one. */
export const PROMPT_VERSION = 'audit.v1.2';

/**
 * Everything the model sees about a site, and nothing else (ARCHITECTURE.md
 * §4): built by an allow-list from the snapshot, the metric ratings and the
 * rules that fired. No address, no raw metric values, no page counts:
 * versions are cut to major.minor and metrics to their ratings, so the input
 * is the same for every site with the same stack and the same ratings, and
 * so is its fingerprint.
 */
export interface AdviceInput {
  stack: {
    family: string;
    slug: string | null;
    version: string | null;
    settings: Record<string, boolean> | null;
    /** `meta` flags that are true, e.g. `pro` for Elementor Pro. */
    flags: string[];
  }[];
  environment: {
    php: string;
    wordpress: string;
    server: string;
    object_cache: boolean;
    multisite: boolean;
    active_plugins: '1-10' | '11-20' | '21-40' | '41+';
  };
  /** Rating and source (real users or lab) of each metric, per strategy. */
  metrics: Record<'mobile' | 'desktop', Record<string, string> | null>;
  /** The rules that fired, in rule order; the model ranks and explains these and only these. */
  candidates: {
    id: string;
    component: string | null;
    title: string;
    why: string;
    impact: string;
    effort: string;
    evidence: string[];
  }[];
}

const majorMinor = (version: string | null | undefined): string | null => {
  if (!version) return null;
  const match = /^(\d+)(?:\.(\d+))?/.exec(version);
  return match ? `${match[1]}.${match[2] ?? '0'}` : null;
};

const FLAGS = ['pro', 'fallback', 'block_theme', 'child_theme', 'webp'] as const;

const pluginsBucket = (count: number): AdviceInput['environment']['active_plugins'] =>
  count <= 10 ? '1-10' : count <= 20 ? '11-20' : count <= 40 ? '21-40' : '41+';

const describeEvidence = (entry: Evidence): string =>
  entry.type === 'metric'
    ? `${entry.strategy} ${entry.metric} ${entry.rating} (${entry.source === 'field' ? 'real users' : 'lab'})`
    : `${entry.strategy} PageSpeed finding ${entry.id}`;

export function buildAdviceInput(
  snapshot: Snapshot,
  metrics: AuditMetrics,
  candidates: Recommendation[],
): AdviceInput {
  const stack = snapshot.components
    // A CDN seen only in response headers comes and goes with the home-page fetch (§3.2).
    .filter(
      (component) =>
        component.family !== 'cdn' ||
        component.meta.via_headers !== true ||
        component.meta.via_plugin === true,
    )
    .map((component) => ({
      family: component.family,
      slug: component.slug,
      version: majorMinor(component.version),
      settings: component.settings
        ? Object.fromEntries(
            Object.entries(component.settings).sort(([a], [b]) => a.localeCompare(b)),
          )
        : null,
      flags: FLAGS.filter((flag) => component.meta[flag] === true),
    }));

  const ratings = (strategy: 'mobile' | 'desktop'): Record<string, string> | null => {
    const entry = metrics?.[strategy];
    if (entry === undefined || 'error' in entry) return null;
    const out: Record<string, string> = {};
    for (const metric of METRICS) {
      const found = metricOf(entry, metric);
      if (found)
        out[metric] = `${found.value.rating} (${found.source === 'field' ? 'real users' : 'lab'})`;
    }
    return out;
  };

  const { environment } = snapshot;
  return {
    stack,
    environment: {
      php: majorMinor(environment.php_version) ?? 'unknown',
      wordpress: majorMinor(environment.wp_version) ?? 'unknown',
      server: environment.server_software.split('/')[0]?.toLowerCase() ?? 'unknown',
      object_cache: environment.object_cache,
      multisite: environment.multisite,
      active_plugins: pluginsBucket(environment.active_plugin_count),
    },
    metrics: { mobile: ratings('mobile'), desktop: ratings('desktop') },
    candidates: candidates.map((candidate) => ({
      id: candidate.id,
      component: candidate.component,
      title: candidate.title,
      why: candidate.why,
      impact: candidate.impact,
      effort: candidate.effort,
      // Sorted and de-duplicated: the same findings in another order are the same input.
      evidence: [...new Set(candidate.evidence.map(describeEvidence))].sort(),
    })),
  };
}

/** The cache key (§6.2): the model's whole input plus the prompt and knowledge-base versions. */
export const fingerprintOf = (input: AdviceInput, kbVersion: string): string =>
  createHash('sha256')
    .update(JSON.stringify({ prompt: PROMPT_VERSION, kb: kbVersion, input }))
    .digest('hex');

/** What the model must answer: every candidate once, best first, with a reason for this site. */
export const AdviceOutput = z.strictObject({
  summary: z.string().trim().min(1).max(500),
  recommendations: z
    .array(z.strictObject({ id: z.string(), why: z.string().trim().min(1).max(400) }))
    .min(1)
    .max(10),
});
export type AdviceOutput = z.infer<typeof AdviceOutput>;

/** Checks an answer against the candidates it was given: the schema, then every id exactly once. */
export function validateAdvice(
  text: string,
  input: AdviceInput,
): { ok: true; value: AdviceOutput } | { ok: false; problem: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, problem: 'The answer was not valid JSON.' };
  }
  const result = AdviceOutput.safeParse(raw);
  if (!result.success) {
    return {
      ok: false,
      problem: result.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join('.') || 'answer'}: ${issue.message}`)
        .join('; '),
    };
  }
  const expected = input.candidates.map((candidate) => candidate.id);
  const given = result.data.recommendations.map((entry) => entry.id);
  const unknown = given.filter((id) => !expected.includes(id));
  const missing = expected.filter((id) => !given.includes(id));
  if (unknown.length > 0 || missing.length > 0 || new Set(given).size !== given.length) {
    return {
      ok: false,
      problem: `Return each candidate id exactly once. Unknown: ${unknown.join(', ') || 'none'}; missing: ${missing.join(', ') || 'none'}.`,
    };
  }
  return { ok: true, value: result.data };
}

/** The JSON Schema sent as structured output; the id enum keeps the model to the candidates. */
export const adviceJsonSchema = (input: AdviceInput): Record<string, unknown> => ({
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'recommendations'],
  properties: {
    summary: { type: 'string' },
    recommendations: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'why'],
        properties: {
          id: { type: 'string', enum: input.candidates.map((candidate) => candidate.id) },
          why: { type: 'string' },
        },
      },
    },
  },
});

const SYSTEM = `You are a WordPress performance consultant. You receive an anonymised description of one WordPress site: its stack (theme, page builder, cache plugin and its settings, image optimiser, CDN, heavy plugins), its environment, how its Core Web Vitals rate in Google PageSpeed Insights, and a list of candidate recommendations from a curated knowledge base, each with the evidence it rests on.

Your job is to prioritise and explain these candidates for this site:
- Return every candidate exactly once, ordered by the improvement you expect on this site, biggest first. Weigh poor real-user metrics above lab-only problems, and quick fixes above long ones when the gain is similar.
- For each, write "why": one or two plain-English sentences on why it matters for this site, naming the plugins and the metrics involved. State only facts that are in the input: keep each rating as given but write it as plain words (good, needs improvement or poor) in a sentence that reads naturally, for example "mobile INP needs improvement" or "LCP is poor", never "INP is needs improvement", refer to metrics by their usual names (LCP, INP, CLS, FCP, TTFB) and never by identifiers such as inp_ms or fcp_ms, a metric applies to the strategy (mobile or desktop) the input names, and nothing is known about file formats, sizes, specific page elements or numbers that are not given.
- Do not add recommendations, steps or plugins that are not in the input.
- Write "summary": two or three sentences on the site's main performance problem and where to start.
Answer with JSON only, following the schema.`;

export function buildMessages(input: AdviceInput): Message[] {
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `Site:\n${JSON.stringify(input)}` },
  ];
}

/** The follow-up when an answer fails validation: one chance to fix it (§6.2). */
export const repairMessage = (problem: string): Message => ({
  role: 'user',
  content: `Your answer could not be used: ${problem} Reply again with only the corrected JSON object.`,
});
