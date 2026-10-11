import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { sites } from '../db/schema.js';
import { hashSiteKey } from './keys.js';

export type Site = typeof sites.$inferSelect;

/**
 * The site a `Bearer pfk_...` header belongs to, or null. Updates
 * `last_seen_at` on success, at most once a minute. Keys are 256-bit random, so the lookup by hash
 * needs no constant-time comparison or attempt limit.
 */
export function authenticateSite(
  db: Db,
  header: string | undefined,
  now = new Date(),
): Site | null {
  const match = /^bearer (pfk_[A-Za-z0-9_-]{43})$/i.exec(header ?? '');
  const key = match?.[1];
  if (key === undefined) return null;
  const site = db
    .select()
    .from(sites)
    .where(eq(sites.keyHash, hashSiteKey(key)))
    .get();
  if (!site) return null;
  // At most one write a minute: the plugin polls every few seconds during an audit.
  if (site.lastSeenAt === null || now.getTime() - Date.parse(site.lastSeenAt) >= 60_000) {
    db.update(sites).set({ lastSeenAt: now.toISOString() }).where(eq(sites.id, site.id)).run();
  }
  return site;
}
