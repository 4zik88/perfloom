import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { landingEvents, waitlist } from '../db/schema.js';
import { landingCors } from '../http/cors.js';
import { createRateLimiter, type RateLimiter } from '../http/rate-limit.js';

const SITES_BUCKETS = ['0-4', '5-20', '21-100', '100+'] as const;

const WaitlistBody = z
  .object({
    email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
    interest: z.enum(['plugin', 'agency']),
    sites_bucket: z.enum(SITES_BUCKETS).optional(),
    source: z
      .string()
      .trim()
      .max(64)
      .regex(/^[a-z0-9_-]+$/i)
      .optional(),
    /** Honeypot: hidden on the page, so only bots fill it in. */
    website: z.string().max(2048).optional(),
  })
  .superRefine((body, ctx) => {
    if (body.interest === 'agency' && body.sites_bucket === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['sites_bucket'],
        message: 'Required for agency signups.',
      });
    }
  });

const EventBody = z.object({ event: z.enum(['view', 'cta_plugin', 'cta_agency']) });

/** Field names of the failed checks, never the submitted values. */
const fieldsOf = (error: z.ZodError): string[] => [
  ...new Set(error.issues.map((issue) => String(issue.path[0]))),
];

const tooMany = (reply: FastifyReply, retryAfterSeconds: number) =>
  reply
    .code(429)
    .header('retry-after', String(retryAfterSeconds))
    .send({ ok: false, error: 'rate_limited' });

export interface LandingRouteOptions {
  config: Config;
  db: Db;
  waitlistLimiter?: RateLimiter;
  eventsLimiter?: RateLimiter;
}

/**
 * The landing page's two routes: the waitlist form and anonymous daily counters
 * for the fake-door test. Neither stores IPs, user agents or cookies (R-15).
 */
export function landingRoutes(
  app: FastifyInstance,
  {
    config,
    db,
    waitlistLimiter = createRateLimiter({ limit: 5, windowMs: 10 * 60_000 }),
    eventsLimiter = createRateLimiter({ limit: 120, windowMs: 10 * 60_000 }),
  }: LandingRouteOptions,
): void {
  const cors = landingCors(config.LANDING_ORIGINS);
  cors.preflight(app, '/v1/waitlist');
  cors.preflight(app, '/v1/landing/events');

  app.post('/v1/waitlist', { bodyLimit: 4096 }, async (request, reply) => {
    cors.apply(request, reply);
    const limit = waitlistLimiter.hit(request.ip);
    if (!limit.allowed) return tooMany(reply, limit.retryAfterSeconds);

    const parsed = WaitlistBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, error: 'invalid', fields: fieldsOf(parsed.error) });
    }
    const body = parsed.data;

    if (body.website !== undefined && body.website.trim() !== '') {
      request.log.info({ reason: 'honeypot' }, 'waitlist submission discarded');
      return reply.code(202).send({ ok: true });
    }

    // A repeat signup gets the same answer as a new one, so the form never reveals who is on the list.
    db.insert(waitlist)
      .values({
        id: randomUUID(),
        email: body.email,
        interest: body.interest,
        sitesBucket: body.interest === 'agency' ? (body.sites_bucket ?? null) : null,
        source: body.source ?? 'landing',
      })
      .onConflictDoNothing()
      .run();
    request.log.info({ interest: body.interest }, 'waitlist signup');
    return reply.code(202).send({ ok: true });
  });

  app.post('/v1/landing/events', { bodyLimit: 1024 }, async (request, reply) => {
    cors.apply(request, reply);
    const limit = eventsLimiter.hit(request.ip);
    if (!limit.allowed) return tooMany(reply, limit.retryAfterSeconds);

    const parsed = EventBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, error: 'invalid', fields: fieldsOf(parsed.error) });
    }

    db.insert(landingEvents)
      .values({ day: new Date().toISOString().slice(0, 10), event: parsed.data.event, count: 1 })
      .onConflictDoUpdate({
        target: [landingEvents.day, landingEvents.event],
        set: { count: sql`${landingEvents.count} + 1` },
      })
      .run();
    return reply.code(204).send();
  });
}
