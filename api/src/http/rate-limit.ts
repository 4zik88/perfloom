export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the next request would be allowed (0 when allowed). */
  retryAfterSeconds: number;
}

export interface RateLimiter {
  hit(key: string): RateLimitResult;
  /** Number of keys currently tracked. */
  size(): number;
}

export interface RateLimiterOptions {
  limit: number;
  windowMs: number;
  now?: () => number;
}

/**
 * Sliding-window limiter kept in memory. Enough for one API process (ADR-003);
 * idle keys are swept once per window so memory stays bounded.
 */
export function createRateLimiter({
  limit,
  windowMs,
  now = Date.now,
}: RateLimiterOptions): RateLimiter {
  const hits = new Map<string, number[]>();
  let lastSweep = now();

  const sweep = (time: number): void => {
    for (const [key, times] of hits) {
      const latest = times[times.length - 1];
      if (latest === undefined || latest <= time - windowMs) hits.delete(key);
    }
    lastSweep = time;
  };

  return {
    hit(key) {
      const time = now();
      if (time - lastSweep >= windowMs) sweep(time);

      const recent = (hits.get(key) ?? []).filter((t) => t > time - windowMs);
      const oldest = recent[0];
      if (recent.length >= limit && oldest !== undefined) {
        hits.set(key, recent);
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - time) / 1000)),
        };
      }
      recent.push(time);
      hits.set(key, recent);
      return { allowed: true, retryAfterSeconds: 0 };
    },
    size: () => hits.size,
  };
}
