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
    /** Random secret in the welcome email's unsubscribe link; rows from before it have one backfilled. */
    unsubscribeToken: text('unsubscribe_token'),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('waitlist_email_interest_unique').on(table.email, table.interest),
    uniqueIndex('waitlist_unsubscribe_token_unique').on(table.unsubscribeToken),
  ],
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
 * done, the result, with where its advice came from (ARCHITECTURE.md §6.2).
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
    /** Hash of the anonymised advice input; equal fingerprints share cached advice. */
    fingerprint: text('fingerprint'),
    /** Which layer produced the recommendations. */
    source: text('source', { enum: ['llm', 'cache', 'rules'] }),
    provider: text('provider'),
    model: text('model'),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    /** Asked for after a fix: PageSpeed measures again instead of serving the 24-hour cache. */
    fresh: integer('fresh', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
    finishedAt: text('finished_at'),
  },
  (table) => [index('audits_site_created_idx').on(table.siteId, table.createdAt)],
);

/**
 * A thumbs up or down on one recommendation of one audit (ARCHITECTURE.md §2.3).
 * Voting again on the same recommendation replaces the vote.
 */
export const feedback = sqliteTable(
  'feedback',
  {
    id: text('id').primaryKey(),
    auditId: text('audit_id')
      .notNull()
      .references(() => audits.id, { onDelete: 'cascade' }),
    /** The knowledge-base rule id, as in the audit's recommendations. */
    recommendationId: text('recommendation_id').notNull(),
    vote: text('vote', { enum: ['up', 'down'] }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('feedback_audit_recommendation_unique').on(table.auditId, table.recommendationId),
  ],
);

/**
 * Extracted PageSpeed metrics per site address and strategy, reused for 24
 * hours (ARCHITECTURE.md §6.3). The raw PageSpeed response is never stored:
 * it holds asset URLs from the client's site and the metrics are all we use.
 */
export const psiCache = sqliteTable(
  'psi_cache',
  {
    /** sha256 of the site address, so the cache holds no addresses. */
    urlHash: text('url_hash').notNull(),
    strategy: text('strategy', { enum: ['mobile', 'desktop'] }).notNull(),
    metricsJson: text('metrics_json').notNull(),
    fetchedAt: text('fetched_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.urlHash, table.strategy] })],
);

/** Requests (and, for LLMs, tokens) per provider per minute, to stay inside published quotas. */
export const providerUsage = sqliteTable(
  'provider_usage',
  {
    provider: text('provider').notNull(),
    day: text('day').notNull(),
    /** `HH:MM` in UTC. */
    minuteBucket: text('minute_bucket').notNull(),
    requests: integer('requests').notNull().default(0),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.provider, table.day, table.minuteBucket] })],
);

/**
 * LLM advice per fingerprint, reused for 14 days (ARCHITECTURE.md §6.2). The
 * fingerprint covers only the anonymised input the model saw, so no row can
 * name a site; the evidence values are added again for each audit.
 */
export const llmCache = sqliteTable('llm_cache', {
  fingerprint: text('fingerprint').primaryKey(),
  resultJson: text('result_json').notNull(),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  promptVersion: text('prompt_version').notNull(),
  kbVersion: text('kb_version').notNull(),
  createdAt: createdAt(),
  hits: integer('hits').notNull().default(0),
});
