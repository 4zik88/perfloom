/**
 * Records a PageSpeed Insights response as a test fixture, trimmed to what
 * api/src/psi/extract.ts reads. URLs, screenshots and asset lists are dropped,
 * so a fixture holds no site content. Reads PSI_API_KEY from the environment
 * and never prints it.
 *
 *   cd api && npx tsx --env-file=.env scripts/record-psi-fixture.ts <url> <mobile|desktop> <name>
 *
 * Writes test/fixtures/psi/<name>.json.
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [url, strategy, name] = process.argv.slice(2);
const key = process.env.PSI_API_KEY;
if (
  !url ||
  (strategy !== 'mobile' && strategy !== 'desktop') ||
  !name ||
  !/^[a-z0-9-]+$/.test(name)
) {
  console.error('usage: record-psi-fixture.ts <url> <mobile|desktop> <name>');
  process.exit(2);
}
if (!key) {
  console.error('PSI_API_KEY is not set (put it in api/.env, which git ignores)');
  process.exit(2);
}

type Json = Record<string, unknown>;
const obj = (value: unknown): Json | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : undefined;

const query = new URLSearchParams({ url, strategy, category: 'performance', key });
const response = await fetch(
  `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${query}`,
  {
    signal: AbortSignal.timeout(120_000),
  },
);
const body = (await response.json()) as Json;

const experience = (value: unknown) => {
  const source = obj(value);
  if (!source) return undefined;
  return {
    ...(source.origin_fallback === undefined ? {} : { origin_fallback: source.origin_fallback }),
    overall_category: source.overall_category,
    metrics: source.metrics,
  };
};

let trimmed: Json;
if (!response.ok) {
  const error = obj(body.error);
  trimmed = { error: { code: error?.code, message: error?.message, status: error?.status } };
} else {
  const lighthouse = obj(body.lighthouseResult) ?? {};
  const performance = obj(obj(lighthouse.categories)?.performance) ?? {};
  const audits: Json = {};
  for (const [id, raw] of Object.entries(obj(lighthouse.audits) ?? {})) {
    const audit = obj(raw) ?? {};
    const details = obj(audit.details);
    audits[id] = {
      id,
      score: audit.score ?? null,
      scoreDisplayMode: audit.scoreDisplayMode,
      ...(typeof audit.numericValue === 'number' ? { numericValue: audit.numericValue } : {}),
      ...(obj(audit.metricSavings) ? { metricSavings: audit.metricSavings } : {}),
      ...(details
        ? {
            details: {
              type: details.type,
              ...(typeof details.overallSavingsMs === 'number'
                ? { overallSavingsMs: details.overallSavingsMs }
                : {}),
            },
          }
        : {}),
    };
  }
  trimmed = {
    loadingExperience: experience(body.loadingExperience),
    originLoadingExperience: experience(body.originLoadingExperience),
    lighthouseResult: {
      lighthouseVersion: lighthouse.lighthouseVersion,
      ...(lighthouse.runtimeError ? { runtimeError: lighthouse.runtimeError } : {}),
      categories: {
        performance: { score: performance.score ?? null, auditRefs: performance.auditRefs },
      },
      audits,
    },
  };
}

const text = JSON.stringify(trimmed, null, 2);
// Belt and braces: nothing that looks like an address or the key may be written.
if (text.includes(key) || /https?:\/\//.test(text.replace(/"url": ?"[^"]*"/g, ''))) {
  console.error('refusing to write: the trimmed response still contains a URL or the key');
  process.exit(1);
}
const out = resolve(dirname(fileURLToPath(import.meta.url)), `../test/fixtures/psi/${name}.json`);
writeFileSync(out, `${text}\n`);
console.log(`HTTP ${response.status} → test/fixtures/psi/${name}.json (${text.length} bytes)`);
