import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { sites } from '../db/schema.js';
import { hashSiteKey, newSiteKey } from './keys.js';

export interface Registration {
  siteId: string;
  siteKey: string;
}

/**
 * Stores a site and returns a fresh key. For a verified site the address keeps
 * one row: registering again rotates its key, which is how the plugin recovers
 * a lost key. Local-mode registrations always get a row of their own.
 */
export function registerSite(
  db: Db,
  siteUrl: string,
  verification: 'plugin' | 'owner' | 'none',
): Registration {
  const siteKey = newSiteKey();
  const keyHash = hashSiteKey(siteKey);
  const now = new Date().toISOString();

  if (verification === 'none') {
    const siteId = randomUUID();
    db.insert(sites).values({ id: siteId, siteUrl, keyHash, verification, localMode: true }).run();
    return { siteId, siteKey };
  }

  return db.transaction((tx) => {
    const existing = tx
      .select({ id: sites.id })
      .from(sites)
      .where(and(eq(sites.siteUrl, siteUrl), eq(sites.localMode, false)))
      .get();
    if (existing) {
      tx.update(sites)
        .set({ keyHash, verification, verifiedAt: now })
        .where(eq(sites.id, existing.id))
        .run();
      return { siteId: existing.id, siteKey };
    }
    const siteId = randomUUID();
    tx.insert(sites)
      .values({ id: siteId, siteUrl, keyHash, verification, verifiedAt: now, localMode: false })
      .run();
    return { siteId, siteKey };
  });
}
