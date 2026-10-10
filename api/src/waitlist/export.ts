import { asc, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { waitlist } from '../db/schema.js';

const COLUMNS = ['email', 'interest', 'sites_bucket', 'source', 'created_at'] as const;

/**
 * One CSV cell. Quotes values with separators, and prefixes values a
 * spreadsheet would run as a formula (=, +, -, @) so opening the file is safe.
 */
const cell = (value: string | null): string => {
  let text = value ?? '';
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** The whole waitlist as CSV, oldest first. */
export function waitlistCsv(db: Db): string {
  const rows = db.select().from(waitlist).orderBy(asc(waitlist.createdAt)).all();
  const lines = rows.map((row) =>
    [row.email, row.interest, row.sitesBucket, row.source, row.createdAt].map(cell).join(','),
  );
  return [COLUMNS.join(','), ...lines].join('\n') + '\n';
}

export interface WaitlistStats {
  total: number;
  newSince: number;
  plugin: number;
  agency: number;
  /** Agency signups per site-count bucket. */
  agencyBuckets: Record<string, number>;
}

/** Counts for the digest; `since` is an ISO timestamp. */
export function waitlistStats(db: Db, since: string): WaitlistStats {
  const rows = db
    .select({
      interest: waitlist.interest,
      bucket: waitlist.sitesBucket,
      isNew: sql<number>`${waitlist.createdAt} >= ${since}`,
    })
    .from(waitlist)
    .all();
  const stats: WaitlistStats = {
    total: rows.length,
    newSince: 0,
    plugin: 0,
    agency: 0,
    agencyBuckets: {},
  };
  for (const row of rows) {
    if (row.isNew) stats.newSince++;
    stats[row.interest]++;
    if (row.interest === 'agency' && row.bucket) {
      stats.agencyBuckets[row.bucket] = (stats.agencyBuckets[row.bucket] ?? 0) + 1;
    }
  }
  return stats;
}
