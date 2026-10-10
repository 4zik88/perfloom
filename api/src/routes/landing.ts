import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import type { Mail, Mailer } from '../notify/mailer.js';
import { landingEvents, waitlist } from '../db/schema.js';
import { landingCors } from '../http/cors.js';
import { createRateLimiter, rateLimitKey, type RateLimiter } from '../http/rate-limit.js';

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
    /** Honeypot: hidden on the page and named so autofill leaves it alone; only bots fill it in. */
    hp_ref: z.string().max(2048).optional(),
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
  ...new Set(
    error.issues.map((issue) => (issue.path.length === 0 ? 'body' : String(issue.path[0]))),
  ),
];

/** The owner's notification for one new signup; replies go to the person who signed up. */
const signupMail = (
  email: string,
  interest: 'plugin' | 'agency',
  bucket: string | undefined,
): Mail => ({
  subject:
    interest === 'agency'
      ? `New agency signup (${bucket ?? '?'} sites)`
      : 'New early-access signup',
  text: [
    `Email: ${email}`,
    `List: ${interest === 'agency' ? 'agency waitlist' : 'early access'}`,
    ...(interest === 'agency' ? [`Sites maintained: ${bucket ?? '?'}`] : []),
    '',
    'Reply to this email to write to them directly.',
  ].join('\n'),
  replyTo: email,
});

const tooMany = (reply: FastifyReply, retryAfterSeconds: number) =>
  reply
    .code(429)
    .header('retry-after', String(retryAfterSeconds))
    .send({ ok: false, error: 'rate_limited' });

export interface LandingRouteOptions {
  config: Config;
  db: Db;
  mailer: Mailer;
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
    mailer,
    waitlistLimiter = createRateLimiter({ limit: 5, windowMs: 10 * 60_000 }),
    eventsLimiter = createRateLimiter({ limit: 120, windowMs: 10 * 60_000 }),
  }: LandingRouteOptions,
): void {
  // Global caps on signup emails, so a flood of fake signups cannot use up the mail
  // quota the daily digest (the list's off-site copy) depends on. The digest still lists everyone.
  const notifyHourly = createRateLimiter({ limit: 20, windowMs: 60 * 60_000 });
  const notifyDaily = createRateLimiter({ limit: 50, windowMs: 24 * 60 * 60_000 });

  const cors = landingCors(config.LANDING_ORIGINS);
  cors.preflight(app, '/v1/waitlist');
  cors.preflight(app, '/v1/landing/events');
  // In onRequest, so framework errors (413, bad JSON) also reach the page instead of looking like a network failure.
  const withCors = {
    onRequest: (request: FastifyRequest, reply: FastifyReply, done: () => void) => {
      cors.apply(request, reply);
      done();
    },
  };

  app.post('/v1/waitlist', { bodyLimit: 4096, ...withCors }, async (request, reply) => {
    const limit = waitlistLimiter.hit(rateLimitKey(request.ip));
    if (!limit.allowed) return tooMany(reply, limit.retryAfterSeconds);

    const parsed = WaitlistBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, error: 'invalid', fields: fieldsOf(parsed.error) });
    }
    const body = parsed.data;

    if (body.hp_ref !== undefined && body.hp_ref.trim() !== '') {
      request.log.info({ reason: 'honeypot' }, 'waitlist submission discarded');
      return reply.code(202).send({ ok: true });
    }

    // A repeat signup gets the same answer as a new one, so the form never reveals who is on the list.
    const inserted = db
      .insert(waitlist)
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

    // Only for a new row; the signup never waits for, or fails because of, the email.
    // An email still in flight at shutdown is dropped; the row is saved and the digest covers it.
    if (inserted.changes === 1 && mailer.enabled) {
      if (notifyHourly.blocked('all') || notifyDaily.blocked('all')) {
        request.log.warn('signup notification suppressed: hourly or daily cap reached');
        return reply.code(202).send({ ok: true });
      }
      notifyHourly.hit('all');
      notifyDaily.hit('all');
      mailer
        .send(signupMail(body.email, body.interest, body.sites_bucket))
        .catch((error: unknown) => {
          request.log.error(
            { err: { message: error instanceof Error ? error.message : String(error) } },
            'signup notification failed',
          );
        });
    }
    return reply.code(202).send({ ok: true });
  });

  app.post('/v1/landing/events', { bodyLimit: 1024, ...withCors }, async (request, reply) => {
    const limit = eventsLimiter.hit(rateLimitKey(request.ip));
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
