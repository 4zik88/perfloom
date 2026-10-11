import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

const createdAt = () =>
  text('created_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`);

/**
 * One row per WordPress site that registered with the API (ADR-009). A public
 * address has at most one verified row; local-mode rows are not unique, since
 * many installs share addresses such as http://localhost:8890.
 */
export const sites = sqliteTable(
  'sites',
  {
    id: text('id').primaryKey(),
    siteUrl: text('site_url').notNull(),
    keyHash: text('key_hash').notNull(),
    /** How the site was admitted: `plugin` answered the challenge, `owner` registered it by hand, `none` is local mode. */
    verification: text('verification', { enum: ['plugin', 'owner', 'none'] })
      .notNull()
      .default('none'),
    verifiedAt: text('verified_at'),
    localMode: integer('local_mode', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
    lastSeenAt: text('last_seen_at'),
  },
  (table) => [
    uniqueIndex('sites_key_hash_unique').on(table.keyHash),
    uniqueIndex('sites_verified_url_unique')
      .on(table.siteUrl)
      .where(sql`${table.localMode} = 0`),
  ],
);

/** Background jobs processed by the in-process worker (no Redis, ADR-003). */
export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    type: text('type').notNull(),
    payloadJson: text('payload_json').notNull(),
    status: text('status', { enum: ['queued', 'running', 'done', 'failed'] })
      .notNull()
      .default('queued'),
    attempts: integer('attempts').notNull().default(0),
    runAfter: text('run_after').notNull(),
    lockedAt: text('locked_at'),
    lastError: text('last_error'),
    createdAt: createdAt(),
  },
  (table) => [index('jobs_status_run_after_idx').on(table.status, table.runAfter)],
);

/**
 * Landing-page signups (validation, ADR-002). Email, interest and a site-count
 * bucket only: no IP, no user agent (RISKS.md R-15).
 */
export const waitlist = sqliteTable(
  'waitlist',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    interest: text('interest', { enum: ['plugin', 'agency'] }).notNull(),
    sitesBucket: text('sites_bucket', { enum: ['0-4', '5-20', '21-100', '100+'] }),
    source: text('source').notNull().default('landing'),
    createdAt: createdAt(),
  },
  (table) => [uniqueIndex('waitlist_email_interest_unique').on(table.email, table.interest)],
);

/** Anonymous daily counters for the landing page's fake-door test: no IP, no cookie. */
export const landingEvents = sqliteTable(
  'landing_events',
  {
    day: text('day').notNull(),
    event: text('event', { enum: ['view', 'cta_plugin', 'cta_agency'] }).notNull(),
    count: integer('count').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.day, table.event] })],
);

/**
 * One audit request from a site: the snapshot it sent and, once the worker is
 * done, the result. Columns for the LLM layer (fingerprint, source, provider,
 * tokens) arrive with it in week 5.
 */
export const audits = sqliteTable(
  'audits',
  {
    id: text('id').primaryKey(),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['queued', 'running', 'done', 'failed', 'degraded'] })
      .notNull()
      .default('queued'),
    snapshotJson: text('snapshot_json').notNull(),
    psiSummaryJson: text('psi_summary_json'),
    resultJson: text('result_json'),
    /** A short error code for failed audits, never a message that could quote input. */
    error: text('error'),
    createdAt: createdAt(),
    finishedAt: text('finished_at'),
  },
  (table) => [index('audits_site_created_idx').on(table.siteId, table.createdAt)],
);
