import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

const createdAt = () =>
  text('created_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`);

/** One row per WordPress site that registered with the API (ADR-009). */
export const sites = sqliteTable('sites', {
  id: text('id').primaryKey(),
  siteUrl: text('site_url').notNull().unique(),
  keyHash: text('key_hash').notNull(),
  verifiedAt: text('verified_at'),
  localMode: integer('local_mode', { mode: 'boolean' }).notNull().default(false),
  createdAt: createdAt(),
  lastSeenAt: text('last_seen_at'),
});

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
