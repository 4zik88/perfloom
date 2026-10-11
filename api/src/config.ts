import { z } from 'zod';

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
  /** Google PageSpeed Insights API key; unset or empty means audits finish without metrics. */
  PSI_API_KEY: z
    .string()
    .optional()
    .transform((value) => (value ? value : undefined)),
  /** Audits a site may start in a rolling 24 hours (ARCHITECTURE.md §6.3). */
  AUDITS_PER_SITE_PER_DAY: z.coerce.number().int().min(1).max(1000).default(3),
  /** Password for the owner-only routes (waitlist CSV, site registration); unset or empty disables them. */
  ADMIN_PASSWORD: z
    .string()
    .optional()
    .transform((value) => (value ? value : undefined))
    .pipe(z.string().min(16, 'ADMIN_PASSWORD must be at least 16 characters').optional()),
});

export type Config = z.infer<typeof ConfigSchema>;

/** Parses and validates configuration. Throws at boot on invalid values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
