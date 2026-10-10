import { isIPv6 } from 'node:net';

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the next request would be allowed (0 when allowed). */
  retryAfterSeconds: number;
}

export interface RateLimiter {
  hit(key: string): RateLimitResult;
  /** Whether `key` is over the limit right now, without counting a hit. */
  blocked(key: string): boolean;
  /** Number of keys currently tracked. */
  size(): number;
}

export interface RateLimiterOptions {
  limit: number;
  windowMs: number;
  /** Most keys held at once; the oldest is dropped beyond it, so a flood of addresses cannot exhaust memory. */
  maxKeys?: number;
  now?: () => number;
}

/**
 * Sliding-window limiter kept in memory. Enough for one API process (ADR-003);
 * idle keys are swept once per window and the key count is capped. Known limit:
 * someone cycling through more than `maxKeys` addresses within one window can
 * evict their own key and start over; acceptable at this scale.
 */
export function createRateLimiter({
  limit,
  windowMs,
  maxKeys = 50_000,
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
      // Re-insert so Map order tracks recency, then drop the least recent keys beyond the cap.
      hits.delete(key);
      hits.set(key, recent);
      for (const stale of hits.keys()) {
        if (hits.size <= maxKeys) break;
        hits.delete(stale);
      }
      return { allowed: true, retryAfterSeconds: 0 };
    },
    blocked(key) {
      const time = now();
      return (hits.get(key) ?? []).filter((t) => t > time - windowMs).length >= limit;
    },
    size: () => hits.size,
  };
}

/**
 * The key a client is limited by: the IPv4 address, or the IPv6 /64 network,
 * since one IPv6 client usually controls a whole /64.
 */
export function rateLimitKey(ip: string): string {
  if (ip.startsWith('::ffff:') && ip.includes('.')) return ip.slice('::ffff:'.length);
  if (!isIPv6(ip)) return ip;

  const [head = '', tail = ''] = ip.split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === '' ? [] : tail.split(':');
  const groups = ip.includes('::')
    ? [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right]
    : left;
  return `${groups
    .slice(0, 4)
    .map((group) => group.toLowerCase().replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}
