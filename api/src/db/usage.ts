import { and, eq, sql } from 'drizzle-orm';
import type { Db } from './client.js';
import { providerUsage } from './schema.js';

/** Adds requests and tokens to `provider_usage` for the current UTC minute. */
export function recordUsage(
  db: Db,
  provider: string,
  now: Date,
  {
    requests = 0,
    tokensIn = 0,
    tokensOut = 0,
  }: { requests?: number; tokensIn?: number; tokensOut?: number },
): void {
  const iso = now.toISOString();
  db.insert(providerUsage)
    .values({
      provider,
      day: iso.slice(0, 10),
      minuteBucket: iso.slice(11, 16),
      requests,
      tokensIn,
      tokensOut,
    })
    .onConflictDoUpdate({
      target: [providerUsage.provider, providerUsage.day, providerUsage.minuteBucket],
      set: {
        requests: sql`${providerUsage.requests} + ${requests}`,
        tokensIn: sql`${providerUsage.tokensIn} + ${tokensIn}`,
        tokensOut: sql`${providerUsage.tokensOut} + ${tokensOut}`,
      },
    })
    .run();
}

export interface Usage {
  requests: number;
  tokens: number;
}

/** A provider's usage in the current UTC minute and the current UTC day. */
export function usageNow(db: Db, provider: string, now: Date): { minute: Usage; day: Usage } {
  const iso = now.toISOString();
  const day = iso.slice(0, 10);
  const total = (minute?: string): Usage => {
    const row = db
      .select({
        requests: sql<number>`coalesce(sum(${providerUsage.requests}), 0)`,
        tokens: sql<number>`coalesce(sum(${providerUsage.tokensIn} + ${providerUsage.tokensOut}), 0)`,
      })
      .from(providerUsage)
      .where(
        and(
          eq(providerUsage.provider, provider),
          eq(providerUsage.day, day),
          minute === undefined ? undefined : eq(providerUsage.minuteBucket, minute),
        ),
      )
      .get();
    return { requests: row?.requests ?? 0, tokens: row?.tokens ?? 0 };
  };
  return { minute: total(iso.slice(11, 16)), day: total() };
}
