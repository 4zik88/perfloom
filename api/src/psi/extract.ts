/**
 * Turns a PageSpeed Insights v5 response into the few numbers Perfloom keeps.
 * Only metrics, ratings and Lighthouse audit ids leave this function: no URLs,
 * no asset lists, no screenshots (ARCHITECTURE.md §4, §6.3).
 */

export type Strategy = 'mobile' | 'desktop';
export type Rating = 'good' | 'needs_improvement' | 'poor';

export interface Metric {
  value: number;
  rating: Rating;
}

export interface FieldMetrics {
  /** `page` when Chrome has data for the page itself, `origin` when only for the whole site. */
  scope: 'page' | 'origin';
  lcp_ms?: Metric;
  inp_ms?: Metric;
  cls?: Metric;
  fcp_ms?: Metric;
  ttfb_ms?: Metric;
}

export interface LabMetrics {
  /** Lighthouse performance score, 0 to 100. */
  score: number | null;
  lcp_ms?: Metric;
  cls?: Metric;
  tbt_ms?: Metric;
  fcp_ms?: Metric;
  si_ms?: Metric;
  /**
   * How long the server took to answer the main document in the lab run
   * (Lighthouse `server-response-time`). Not TTFB: no network time, so it is
   * far smaller than the field TTFB. Lighthouse passes it under 600 ms; the
   * 1800 ms limit for "poor" is ours, Lighthouse has no middle rating here.
   */
  server_ms?: Metric;
}

export interface Opportunity {
  /** Lighthouse audit id, e.g. `unused-css-rules`; the knowledge layer matches on it. */
  id: string;
  score: number;
  savings_ms: number | null;
}

export interface StrategyMetrics {
  strategy: Strategy;
  /** Real-user data from the Chrome UX Report, or null when the site has too little traffic. */
  field: FieldMetrics | null;
  /** Lighthouse lab run, or null when it failed (see `lab_error`). */
  lab: LabMetrics | null;
  /** Lighthouse's runtime error code when the lab run failed, e.g. `NO_FCP`. */
  lab_error: string | null;
  /** Failing performance audits, worst first, at most 25. */
  opportunities: Opportunity[];
  lighthouse_version: string | null;
}

type Limits = readonly [good: number, poor: number];

/** Real-user limits: web.dev's Core Web Vitals and their companions, the same for every device. */
const FIELD_LIMITS = {
  lcp_ms: [2500, 4000],
  inp_ms: [200, 500],
  cls: [0.1, 0.25],
  fcp_ms: [1800, 3000],
  ttfb_ms: [800, 1800],
} as const satisfies Record<string, Limits>;

/**
 * Lab limits per strategy: Lighthouse's own scoring curves (the 90 and 50
 * points), so a rating matches the colour PageSpeed shows. Desktop is scored
 * much more strictly than mobile.
 */
const LAB_LIMITS = {
  mobile: {
    lcp_ms: [2500, 4000],
    cls: [0.1, 0.25],
    tbt_ms: [200, 600],
    fcp_ms: [1800, 3000],
    si_ms: [3387, 5800],
    server_ms: [600, 1800],
  },
  desktop: {
    lcp_ms: [1200, 2400],
    cls: [0.1, 0.25],
    tbt_ms: [150, 350],
    fcp_ms: [934, 1600],
    si_ms: [1311, 2300],
    server_ms: [600, 1800],
  },
} as const satisfies Record<Strategy, Record<string, Limits>>;

type FieldKey = keyof typeof FIELD_LIMITS;
type LabKey = keyof (typeof LAB_LIMITS)['mobile'];

const rate = ([good, poor]: Limits, value: number): Rating =>
  value <= good ? 'good' : value <= poor ? 'needs_improvement' : 'poor';

const metric = (limits: Limits, value: unknown, decimals = 0): Metric | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  const factor = 10 ** decimals;
  return { value: Math.round(value * factor) / factor, rating: rate(limits, value) };
};

const CRUX_RATING: Record<string, Rating> = {
  FAST: 'good',
  AVERAGE: 'needs_improvement',
  SLOW: 'poor',
};

/** Chrome UX Report metric names; CLS is reported multiplied by 100. */
const FIELD_KEYS: [FieldKey, string, number][] = [
  ['lcp_ms', 'LARGEST_CONTENTFUL_PAINT_MS', 1],
  ['inp_ms', 'INTERACTION_TO_NEXT_PAINT', 1],
  ['cls', 'CUMULATIVE_LAYOUT_SHIFT_SCORE', 100],
  ['fcp_ms', 'FIRST_CONTENTFUL_PAINT_MS', 1],
  ['ttfb_ms', 'EXPERIMENTAL_TIME_TO_FIRST_BYTE', 1],
];

const LAB_KEYS: [LabKey, string][] = [
  ['lcp_ms', 'largest-contentful-paint'],
  ['cls', 'cumulative-layout-shift'],
  ['tbt_ms', 'total-blocking-time'],
  ['fcp_ms', 'first-contentful-paint'],
  ['si_ms', 'speed-index'],
  ['server_ms', 'server-response-time'],
];

type Json = Record<string, unknown>;
const obj = (value: unknown): Json | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : undefined;

function fieldMetrics(experience: unknown, scope: 'page' | 'origin'): FieldMetrics | null {
  const metrics = obj(obj(experience)?.metrics);
  if (!metrics) return null;
  const field: FieldMetrics = { scope };
  for (const [key, name, divisor] of FIELD_KEYS) {
    const entry = obj(metrics[name]);
    const percentile = entry?.percentile;
    if (typeof percentile !== 'number') continue;
    const base = metric(FIELD_LIMITS[key], percentile / divisor, key === 'cls' ? 3 : 0);
    if (!base) continue;
    const reported = typeof entry?.category === 'string' ? CRUX_RATING[entry.category] : undefined;
    field[key] = { ...base, rating: reported ?? base.rating };
  }
  return Object.keys(field).length > 1 ? field : null;
}

const AUDIT_ID = /^[a-z0-9-]{1,80}$/;

/**
 * Estimated time saved, in ms. Classic audits report `details.overallSavingsMs`;
 * Lighthouse 13 insights report `metricSavings` per metric (LCP, FCP ...), of
 * which the largest time saving is taken. CLS savings are not times and are skipped.
 */
function savingsMs(audit: Json | undefined): number | null {
  const overall = obj(audit?.details)?.overallSavingsMs;
  const perMetric = Object.entries(obj(audit?.metricSavings) ?? {})
    .filter(([name, value]) => name !== 'CLS' && typeof value === 'number')
    .map(([, value]) => value as number);
  const best = Math.max(typeof overall === 'number' ? overall : 0, ...perMetric, 0);
  return best > 0 ? Math.round(best) : null;
}

function opportunities(lighthouse: Json): Opportunity[] {
  const audits = obj(lighthouse.audits) ?? {};
  const refs = obj(obj(lighthouse.categories)?.performance)?.auditRefs;
  if (!Array.isArray(refs)) return [];
  const found: Opportunity[] = [];
  for (const ref of refs) {
    const id = obj(ref)?.id;
    const group = obj(ref)?.group;
    // Metric audits are already in `lab`; hidden ones are not shown by Lighthouse either.
    if (typeof id !== 'string' || !AUDIT_ID.test(id) || group === 'metrics' || group === 'hidden') {
      continue;
    }
    const audit = obj(audits[id]);
    const score = audit?.score;
    if (typeof score !== 'number' || score >= 0.9) continue;
    found.push({ id, score: Math.round(score * 100) / 100, savings_ms: savingsMs(audit) });
  }
  return found
    .sort((a, b) => (b.savings_ms ?? 0) - (a.savings_ms ?? 0) || a.score - b.score)
    .slice(0, 25);
}

/** Extracts one strategy's metrics. Throws only when `body` is not a PageSpeed response at all. */
export function extractMetrics(body: unknown, strategy: Strategy): StrategyMetrics {
  const root = obj(body);
  if (!root || (!root.lighthouseResult && !root.loadingExperience)) {
    throw new Error('not a PageSpeed response');
  }
  const pageExperience = obj(root.loadingExperience);
  // PageSpeed falls back to origin data and says so; then the page-level block is the origin's.
  const pageIsOrigin = pageExperience?.origin_fallback === true;
  const field =
    (!pageIsOrigin ? fieldMetrics(pageExperience, 'page') : null) ??
    fieldMetrics(root.originLoadingExperience, 'origin');

  const lighthouse = obj(root.lighthouseResult);
  const runtimeError = obj(lighthouse?.runtimeError);
  const errorCode = typeof runtimeError?.code === 'string' ? runtimeError.code : null;
  const labFailed = !lighthouse || (errorCode !== null && errorCode !== 'NO_ERROR');

  let lab: LabMetrics | null = null;
  if (lighthouse && !labFailed) {
    const audits = obj(lighthouse.audits) ?? {};
    const score = obj(obj(lighthouse.categories)?.performance)?.score;
    lab = { score: typeof score === 'number' ? Math.round(score * 100) : null };
    for (const [key, id] of LAB_KEYS) {
      const value = metric(
        LAB_LIMITS[strategy][key],
        obj(audits[id])?.numericValue,
        key === 'cls' ? 3 : 0,
      );
      if (value) lab[key] = value;
    }
  }

  const version = lighthouse?.lighthouseVersion;
  return {
    strategy,
    field,
    lab,
    lab_error: labFailed
      ? errorCode && /^[A-Z_]{1,60}$/.test(errorCode)
        ? errorCode
        : 'UNKNOWN'
      : null,
    opportunities: lighthouse && !labFailed ? opportunities(lighthouse) : [],
    lighthouse_version:
      typeof version === 'string' && /^[0-9.]{1,20}$/.test(version) ? version : null,
  };
}
