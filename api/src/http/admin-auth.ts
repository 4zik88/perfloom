import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { createRateLimiter, rateLimitKey } from './rate-limit.js';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** The password from a Basic authorization header; the user name is ignored. */
const basicPassword = (header: string | undefined): string | null => {
  if (!header || !/^basic /i.test(header)) return null;
  const decoded = Buffer.from(header.slice('basic '.length), 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  return colon === -1 ? null : decoded.slice(colon + 1);
};

/**
 * HTTP Basic check for the owner-only routes, so a browser shows its own
 * password prompt. Returns true when the request may proceed; otherwise it has
 * already answered 401, or 429 after 10 failures per IP in 10 minutes.
 */
export function createAdminGuard(
  password: string,
): (request: FastifyRequest, reply: FastifyReply) => boolean {
  const expected = digest(password);
  const failures = createRateLimiter({ limit: 10, windowMs: 10 * 60_000 });

  return (request, reply) => {
    const key = rateLimitKey(request.ip);
    if (failures.blocked(key)) {
      void reply.code(429).send({ ok: false, error: 'rate_limited' });
      return false;
    }
    const given = basicPassword(request.headers.authorization);
    // Compare fixed-length digests, so timing reveals nothing about the password.
    if (given === null || !timingSafeEqual(digest(given), expected)) {
      failures.hit(key);
      void reply
        .code(401)
        .header('www-authenticate', 'Basic realm="Perfloom admin", charset="UTF-8"')
        .send({ ok: false, error: 'unauthorized' });
      return false;
    }
    return true;
  };
}
