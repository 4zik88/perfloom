import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { createRateLimiter, rateLimitKey, type RateLimiter } from '../http/rate-limit.js';
import type { SafeGetResult } from '../http/safe-get.js';
import { registerSite } from '../sites/register.js';
import { normaliseSiteUrl } from '../sites/site-url.js';
import { verifySite } from '../sites/verify.js';

const SiteBody = z.object({
  site_url: z.string().max(2048),
  /** Random secret the plugin keeps; the site proves it holds it without ever serving it. */
  verify_token: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
});

export interface SiteRouteOptions {
  db: Db;
  /** Fetches the verification URL; safeGet in production, a stub in tests. */
  get: (url: string) => Promise<SafeGetResult>;
  registrationLimiter?: RateLimiter;
}

/** POST /v1/sites: register a site, verify the plugin runs on it, issue a key (ARCHITECTURE.md §2.1). */
export function siteRoutes(
  app: FastifyInstance,
  {
    db,
    get,
    registrationLimiter = createRateLimiter({ limit: 10, windowMs: 60 * 60_000 }),
  }: SiteRouteOptions,
): void {
  app.post('/v1/sites', { bodyLimit: 4096 }, async (request, reply) => {
    const limit = registrationLimiter.hit(rateLimitKey(request.ip));
    if (!limit.allowed) {
      return reply
        .code(429)
        .header('retry-after', String(limit.retryAfterSeconds))
        .send({ ok: false, error: 'rate_limited' });
    }

    const parsed = SiteBody.safeParse(request.body);
    const siteUrl = parsed.success ? normaliseSiteUrl(parsed.data.site_url) : null;
    if (!parsed.success || siteUrl === null) {
      return reply.code(400).send({ ok: false, error: 'invalid_body' });
    }

    const result = await verifySite(siteUrl, parsed.data.verify_token, get);
    if (result.outcome === 'failed') {
      request.log.info({ reason: result.reason }, 'site verification failed');
      return reply
        .code(422)
        .send({ ok: false, error: 'verification_failed', reason: result.reason });
    }

    const verification = result.outcome === 'verified' ? 'plugin' : 'none';
    const { siteId, siteKey } = registerSite(db, siteUrl, verification);
    request.log.info(
      { verification, ...(result.outcome === 'local' ? { reason: result.reason } : {}) },
      'site registered',
    );
    return reply.code(201).send({
      ok: true,
      site_id: siteId,
      site_key: siteKey,
      local_mode: verification === 'none',
      ...(result.outcome === 'local' ? { reason: result.reason } : {}),
    });
  });
}
