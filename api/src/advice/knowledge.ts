import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { z } from 'zod';
import { SETTINGS_KEYS } from '../audits/snapshot.js';
import type { Rating } from '../psi/extract.js';

/** `api/knowledge`, from `src/advice/` and from `dist/advice/` alike. */
export const KNOWLEDGE_DIR = fileURLToPath(new URL('../../knowledge', import.meta.url));

const FAMILIES = [
  'theme',
  'parent_theme',
  'page_builder',
  'cache_plugin',
  'image_optimizer',
  'key_plugin',
  'cdn',
] as const;
type Family = (typeof FAMILIES)[number];

/** Metrics a rule may test, by the names an audit result uses. Field data wins over lab data. */
export const METRICS = [
  'lcp_ms',
  'inp_ms',
  'cls',
  'fcp_ms',
  'ttfb_ms',
  'tbt_ms',
  'si_ms',
  'server_ms',
] as const;
export type MetricName = (typeof METRICS)[number];

const META_FLAGS = ['pro', 'fallback', 'block_theme', 'child_theme', 'webp', 'via_plugin'] as const;
const HOME_PAGE_COUNTS = [
  'html_kb',
  'dom_nodes',
  'scripts',
  'delayed_scripts',
  'inline_scripts',
  'styles',
  'inline_styles',
] as const;
export type HomePageCount = (typeof HOME_PAGE_COUNTS)[number];

/** One test in a rule's `when`; a rule fires when all of them hold. */
export type Condition =
  | { kind: 'setting'; key: (typeof SETTINGS_KEYS)[number]; value: boolean }
  | { kind: 'meta'; key: (typeof META_FLAGS)[number]; value: boolean }
  | { kind: 'version_below'; version: number[] }
  | {
      kind: 'metric';
      strategy: 'mobile' | 'desktop' | 'any';
      metric: MetricName;
      ratings: Rating[];
    }
  | { kind: 'opportunity'; ids: string[] }
  | { kind: 'missing_families'; families: Family[] }
  | { kind: 'with_any'; slugs: string[] }
  | { kind: 'without'; slugs: string[] }
  | { kind: 'object_cache'; value: boolean }
  | { kind: 'php_below'; version: number[] }
  | { kind: 'server'; names: string[]; negate: boolean }
  | { kind: 'active_plugins_over'; value: number }
  | { kind: 'home_page_over'; key: HomePageCount; value: number };

const text = (max: number) => z.string().trim().min(1).max(max);
const slug = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,99}$/);
const ruleId = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'lower-case words joined by hyphens');

export const Recommendation = z.strictObject({
  title: text(120),
  /** Why it matters, in general terms; the LLM layer tailors it to the site. */
  why: text(400),
  impact: z.enum(['high', 'medium', 'low']),
  effort: z.enum(['minutes', 'hours']),
  steps: z.array(text(240)).min(1).max(8),
  caveats: z.array(text(300)).max(5).default([]),
});
export type RecommendationText = z.infer<typeof Recommendation>;

const RuleSource = z.strictObject({
  id: ruleId,
  when: z.record(z.string(), z.unknown()),
  recommendation: Recommendation,
  /** Rule ids this one replaces when both fire, e.g. a plugin's own fix over the generic one. */
  supersedes: z.array(ruleId).max(10).default([]),
});

const FileSource = z.strictObject({
  /** The component slug every rule in the file needs; absent for rules about any site. */
  component: slug.optional(),
  rules: z.array(RuleSource).min(1).max(30),
});

export interface Rule {
  id: string;
  /** Path of the file, relative to the knowledge directory, for error messages. */
  file: string;
  component: string | null;
  conditions: Condition[];
  recommendation: RecommendationText;
  supersedes: string[];
}

export interface KnowledgeBase {
  /** Changes whenever any rule does; part of the LLM cache key (ARCHITECTURE.md §6.2). */
  version: string;
  rules: Rule[];
}

const versionParts = z
  .string()
  .regex(/^\d+(\.\d+){0,3}$/, 'a version such as "8.2"')
  .transform((value) => value.split('.').map(Number));
const ratings = z
  .array(z.enum(['good', 'needs_improvement', 'poor']))
  .min(1)
  .max(3);
const positive = z.number().int().min(0);

/** Turns one `when` entry into a condition, or explains why it cannot. */
function compileCondition(key: string, value: unknown, component: string | null): Condition {
  const needsComponent = () => {
    if (component === null) throw new Error(`"${key}" needs a file-level component`);
  };
  const [head, ...rest] = key.split('.');
  const tail = rest.join('.');

  switch (head) {
    case 'settings': {
      needsComponent();
      const settingKey = z.enum(SETTINGS_KEYS).parse(tail);
      return { kind: 'setting', key: settingKey, value: z.boolean().parse(value) };
    }
    case 'meta': {
      needsComponent();
      return { kind: 'meta', key: z.enum(META_FLAGS).parse(tail), value: z.boolean().parse(value) };
    }
    case 'version_below':
      needsComponent();
      return { kind: 'version_below', version: versionParts.parse(value) };
    case 'metrics': {
      const [strategy, metric, extra] = rest;
      if (extra !== undefined) break;
      return {
        kind: 'metric',
        strategy: z.enum(['mobile', 'desktop', 'any']).parse(strategy),
        metric: z.enum(METRICS).parse(metric),
        ratings: ratings.parse(value),
      };
    }
    case 'opportunities':
      if (tail !== '') break;
      return {
        kind: 'opportunity',
        ids: z
          .array(z.string().regex(/^[a-z0-9-]+$/))
          .min(1)
          .parse(value),
      };
    case 'missing_families':
      if (tail !== '') break;
      return { kind: 'missing_families', families: z.array(z.enum(FAMILIES)).min(1).parse(value) };
    case 'with_any':
    case 'without':
      if (tail !== '') break;
      return { kind: head, slugs: z.array(slug).min(1).parse(value) };
    case 'environment':
      switch (tail) {
        case 'object_cache':
          return { kind: 'object_cache', value: z.boolean().parse(value) };
        case 'php_below':
          return { kind: 'php_below', version: versionParts.parse(value) };
        case 'server':
        case 'server_not':
          return {
            kind: 'server',
            names: z
              .array(z.string().regex(/^[a-z][a-z0-9._-]*$/))
              .min(1)
              .parse(value),
            negate: tail === 'server_not',
          };
        case 'active_plugins_over':
          return { kind: 'active_plugins_over', value: positive.parse(value) };
      }
      break;
    case 'home_page': {
      const match = /^([a-z_]+)_over$/.exec(tail);
      const count = z.enum(HOME_PAGE_COUNTS).safeParse(match?.[1]);
      if (!count.success) break;
      return { kind: 'home_page_over', key: count.data, value: positive.parse(value) };
    }
  }
  throw new Error(`unknown condition "${key}"`);
}

const describe = (error: unknown): string =>
  error instanceof z.ZodError
    ? error.issues.map((issue) => issue.message).join('; ')
    : error instanceof Error
      ? error.message
      : String(error);

/** Every `.yaml` file under `dir`, relative paths in a stable order. */
const yamlFiles = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.yaml'))
    .map((path) => path.split('\\').join('/'))
    .sort();

/**
 * Loads and checks the knowledge base. Every problem in every file is
 * collected and thrown together, so a broken rule stops the API at boot
 * instead of silently dropping advice.
 */
export function loadKnowledge(dir: string = KNOWLEDGE_DIR): KnowledgeBase {
  const problems: string[] = [];
  const rules: Rule[] = [];
  const parsedFiles: unknown[] = [];

  for (const file of yamlFiles(dir)) {
    let source: z.infer<typeof FileSource>;
    try {
      const raw: unknown = parse(readFileSync(join(dir, file), 'utf8'));
      const result = FileSource.safeParse(raw);
      if (!result.success) {
        for (const issue of result.error.issues) {
          problems.push(`${file}: ${issue.path.join('.') || '(file)'}: ${issue.message}`);
        }
        continue;
      }
      source = result.data;
    } catch (error) {
      problems.push(`${file}: ${describe(error)}`);
      continue;
    }
    parsedFiles.push([file, source]);

    const component = source.component ?? null;
    for (const rule of source.rules) {
      const conditions: Condition[] = [];
      for (const [key, value] of Object.entries(rule.when)) {
        try {
          conditions.push(compileCondition(key, value, component));
        } catch (error) {
          problems.push(`${file}: ${rule.id}: ${key}: ${describe(error)}`);
        }
      }
      if (conditions.length === 0 && component === null) {
        problems.push(`${file}: ${rule.id}: a rule about any site needs at least one condition`);
      }
      rules.push({
        id: rule.id,
        file,
        component,
        conditions,
        recommendation: rule.recommendation,
        supersedes: rule.supersedes,
      });
    }
  }

  const ids = new Set<string>();
  for (const rule of rules) {
    if (ids.has(rule.id)) problems.push(`${rule.file}: ${rule.id}: duplicate rule id`);
    ids.add(rule.id);
  }
  for (const rule of rules) {
    for (const target of rule.supersedes) {
      if (target === rule.id) problems.push(`${rule.file}: ${rule.id}: supersedes itself`);
      else if (!ids.has(target)) {
        problems.push(`${rule.file}: ${rule.id}: supersedes unknown rule "${target}"`);
      }
    }
  }
  if (rules.length === 0) problems.push('no rules found');

  if (problems.length > 0) {
    throw new Error(`Invalid knowledge base in ${dir}:\n- ${problems.join('\n- ')}`);
  }
  return {
    // From the parsed content, so comments and formatting do not change it.
    version: createHash('sha256').update(JSON.stringify(parsedFiles)).digest('hex').slice(0, 12),
    rules,
  };
}
