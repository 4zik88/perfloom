import { z } from 'zod';

const optionalSecret = z
  .string()
  .optional()
  .transform((value) => (value ? value : undefined));
const modelList = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? '')
      .split(',')
      .map((model) => model.trim())
      .filter((model) => model !== ''),
  );
const Limits = z.strictObject({
  rpm: z.number().positive(),
  rpd: z.number().positive(),
  tpm: z.number().positive().optional(),
  tpd: z.number().positive().optional(),
});

const ConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_PATH: z.string().min(1).default('./data/perfloom.db'),
  /** Origins allowed to call the landing-page routes (comma-separated). */
  LANDING_ORIGINS: z
    .string()
    .default('https://perfloom.com')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin !== ''),
    ),
  /**
   * Proxies in front of the API whose X-Forwarded-For entry is trusted: 1 behind
   * Railway or Caddy, 0 when clients connect directly. A hop count, not "trust
   * everything", so a client cannot spoof its address for rate limits.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  /** Resend API key for owner notifications; unset or empty disables email. */
  RESEND_API_KEY: z
    .string()
    .optional()
    .transform((value) => (value ? value : undefined)),
  /** Sender of owner notifications; the domain must be verified in Resend. */
  NOTIFY_FROM: z.string().min(3).default('Perfloom <notify@perfloom.com>'),
  /** Where signup notifications and the daily digest go. */
  NOTIFY_TO: z.email().default('hello@perfloom.com'),
  /** Sender of the welcome email to people who sign up; replies reach the owner. */
  WELCOME_FROM: z.string().min(3).default('Viacheslav from Perfloom <hello@perfloom.com>'),
  /** This API's public address, for links in emails (unsubscribe). */
  PUBLIC_API_URL: z.url().default('https://api.perfloom.com'),
  /** Google PageSpeed Insights API key; unset or empty means audits finish without metrics. */
  PSI_API_KEY: z
    .string()
    .optional()
    .transform((value) => (value ? value : undefined)),
  /** Audits a site may start in a rolling 24 hours (ARCHITECTURE.md §6.3). */
  AUDITS_PER_SITE_PER_DAY: z.coerce.number().int().min(1).max(1000).default(3),
  /**
   * LLM layer (ARCHITECTURE.md §6.1, ADR-006). `none` serves rule-based advice
   * only. The fallback provider's models are tried in turn after the primary.
   */
  LLM_PROVIDER: z.enum(['none', 'cloudflare', 'groq']).default('none'),
  LLM_MODEL: z.string().optional(),
  LLM_FALLBACK_PROVIDER: z.enum(['cloudflare', 'groq']).optional(),
  LLM_FALLBACK_MODELS: modelList,
  /**
   * Published free-tier limits per provider, e.g. `{"groq":{"rpm":30,"rpd":1000,"tpm":8000,"tpd":200000}}`.
   * Merged over the defaults in `src/llm/providers.ts`; free tiers change them without notice.
   */
  LLM_LIMITS_JSON: z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (!value) return {};
      try {
        return JSON.parse(value) as unknown;
      } catch {
        ctx.addIssue({ code: 'custom', message: 'LLM_LIMITS_JSON is not valid JSON' });
        return z.NEVER;
      }
    })
    .pipe(z.partialRecord(z.enum(['cloudflare', 'groq']), Limits)),
  CLOUDFLARE_ACCOUNT_ID: optionalSecret.pipe(
    z
      .string()
      .regex(/^[0-9a-f]{32}$/, 'CLOUDFLARE_ACCOUNT_ID is 32 hex characters')
      .optional(),
  ),
  CLOUDFLARE_AI_TOKEN: optionalSecret,
  GROQ_API_KEY: optionalSecret,
  /** Password for the owner-only routes (waitlist CSV, site registration); unset or empty disables them. */
  ADMIN_PASSWORD: z
    .string()
    .optional()
    .transform((value) => (value ? value : undefined))
    .pipe(z.string().min(16, 'ADMIN_PASSWORD must be at least 16 characters').optional()),
  /**
   * Nightly off-box copy of the database to an S3-compatible bucket (Cloudflare
   * R2, Backblaze B2, ...). Unset endpoint: no backup. The key needs write
   * access to that bucket only.
   */
  BACKUP_S3_ENDPOINT: optionalSecret.pipe(z.url().optional()),
  BACKUP_S3_BUCKET: optionalSecret,
  BACKUP_S3_ACCESS_KEY_ID: optionalSecret,
  BACKUP_S3_SECRET_ACCESS_KEY: optionalSecret,
  BACKUP_S3_REGION: z.string().min(1).default('auto'),
  /** Pinged after each successful backup (a heartbeat monitor such as Healthchecks.io). */
  BACKUP_HEARTBEAT_URL: optionalSecret.pipe(z.url().optional()),
});

/**
 * A provider named in LLM_PROVIDER or LLM_FALLBACK_PROVIDER must have its
 * credentials, and a backup endpoint its bucket and key.
 */
const ConfigWithLlm = ConfigSchema.superRefine((config, ctx) => {
  for (const provider of new Set([config.LLM_PROVIDER, config.LLM_FALLBACK_PROVIDER])) {
    if (
      provider === 'cloudflare' &&
      (config.CLOUDFLARE_ACCOUNT_ID === undefined || config.CLOUDFLARE_AI_TOKEN === undefined)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['CLOUDFLARE_AI_TOKEN'],
        message: 'cloudflare needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AI_TOKEN',
      });
    }
    if (provider === 'groq' && config.GROQ_API_KEY === undefined) {
      ctx.addIssue({ code: 'custom', path: ['GROQ_API_KEY'], message: 'groq needs GROQ_API_KEY' });
    }
  }
  if (config.BACKUP_S3_ENDPOINT !== undefined) {
    for (const name of [
      'BACKUP_S3_BUCKET',
      'BACKUP_S3_ACCESS_KEY_ID',
      'BACKUP_S3_SECRET_ACCESS_KEY',
    ] as const) {
      if (config[name] === undefined) {
        ctx.addIssue({ code: 'custom', path: [name], message: `BACKUP_S3_ENDPOINT needs ${name}` });
      }
    }
  }
});

export type Config = z.infer<typeof ConfigSchema>;

/** Parses and validates configuration. Throws at boot on invalid values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = ConfigWithLlm.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
