import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { createRateLimiter, rateLimitKey } from '../http/rate-limit.js';
import { waitlistCsv } from '../waitlist/export.js';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** The password from a Basic authorization header; the user name is ignored. */
const basicPassword = (header: string | undefined): string | null => {
  if (!header || !/^basic /i.test(header)) return null;
  const decoded = Buffer.from(header.slice('basic '.length), 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  return colon === -1 ? null : decoded.slice(colon + 1);
};

/**
 * Owner-only download of the waitlist, behind HTTP Basic auth so a browser
 * shows its own password prompt. Absent unless ADMIN_PASSWORD is set.
 */
export function adminRoutes(
  app: FastifyInstance,
  { config, db }: { config: Config; db: Db },
): void {
  const password = config.ADMIN_PASSWORD;
  if (password === undefined) return;
  const expected = digest(password);
  const failures = createRateLimiter({ limit: 10, windowMs: 10 * 60_000 });

  app.get('/v1/admin/waitlist.csv', async (request, reply) => {
    const key = rateLimitKey(request.ip);
    if (failures.blocked(key)) {
      return reply.code(429).send({ ok: false, error: 'rate_limited' });
    }

    const given = basicPassword(request.headers.authorization);
    // Compare fixed-length digests, so timing reveals nothing about the password.
    if (given === null || !timingSafeEqual(digest(given), expected)) {
      failures.hit(key);
      return reply
        .code(401)
        .header('www-authenticate', 'Basic realm="Perfloom admin", charset="UTF-8"')
        .send({ ok: false, error: 'unauthorized' });
    }

    request.log.info('waitlist exported');
    const day = new Date().toISOString().slice(0, 10);
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="perfloom-waitlist-${day}.csv"`)
      .header('cache-control', 'no-store')
      .send(waitlistCsv(db));
  });
}
