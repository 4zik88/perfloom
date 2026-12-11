import { randomBytes, randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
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

/** Matches the 32 random bytes, hex-encoded, of an unsubscribe token. */
const TOKEN = /^[0-9a-f]{64}$/;

export const unsubscribeUrl = (config: Config, token: string) =>
  `${config.PUBLIC_API_URL.replace(/\/+$/, '')}/v1/unsubscribe?t=${token}`;

/**
 * The welcome email to the person who signed up. Sent from the owner's address,
 * so a reply is a conversation; one-click unsubscribe headers (RFC 8058) let
 * mail clients show their own unsubscribe button.
 */
const welcomeMail = (
  config: Config,
  email: string,
  interest: 'plugin' | 'agency',
  bucket: string | undefined,
  token: string,
): Mail => {
  const link = unsubscribeUrl(config, token);
  const body =
    interest === 'agency'
      ? [
          'Hi,',
          '',
          `Thanks for joining the Perfloom agency waitlist${bucket ? ` (you maintain ${bucket} WordPress sites)` : ''}.`,
          '',
          'Perfloom is a WordPress plugin that reads how a site is actually built (theme, page builder, cache plugin and its settings) and explains, step by step for those tools, what to change to make it faster.',
          '',
          'There will be no paid agency plan after all: Perfloom stays free for every site, and the plugin is live in the WordPress.org plugin directory: https://wordpress.org/plugins/perfloom/ You will only get an occasional email about new releases.',
          '',
          'One question, if you have a minute: when a client says their site is slow, what takes most of your time? Just reply to this email.',
        ]
      : [
          'Hi,',
          '',
          'Thanks for signing up for early access to Perfloom.',
          '',
          'Perfloom is a WordPress plugin that reads how your site is actually built (theme, page builder, cache plugin and its settings) and explains, step by step for those tools, what to change to make it faster.',
          '',
          'The free plugin is live in the WordPress.org plugin directory: https://wordpress.org/plugins/perfloom/ You will only get an occasional email about new releases.',
          '',
          'One question, if you have a minute: which page builder and cache plugin do your sites use? It decides which ones Perfloom learns first. Just reply to this email.',
        ];
  return {
    to: email,
    from: config.WELCOME_FROM,
    replyTo: config.NOTIFY_TO,
    subject:
      interest === 'agency'
        ? "You're on the Perfloom agency waitlist"
        : "You're on the Perfloom early-access list",
    text: [
      ...body,
      '',
      'Viacheslav',
      'Perfloom, https://perfloom.com',
      '',
      '--',
      'You get this because this address was entered at perfloom.com.',
      `Not you, or changed your mind? Unsubscribe and delete your signup: ${link}`,
    ].join('\n'),
    headers: {
      'List-Unsubscribe': `<${link}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
};

/** Tells the owner to remove the address from the digest copies in the mailbox, as the privacy page promises. */
const unsubscribedMail = (email: string): Mail => ({
  subject: 'Waitlist unsubscribe',
  text: [
    `Unsubscribed and deleted: ${email}`,
    '',
    'Delete the waitlist digests in this mailbox that contain this address (privacy page, "How long we keep it").',
  ].join('\n'),
});

/** A small self-contained page for the unsubscribe link; nothing loads from elsewhere. */
const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title} | Perfloom</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#1d2327;background:#fff}button{font:inherit;padding:.5rem 1rem;border:0;border-radius:4px;background:#2c4bd6;color:#fff;cursor:pointer}a{color:#2c4bd6}</style></head><body><h1>${title}</h1>${body}<p><a href="https://perfloom.com">perfloom.com</a></p></body></html>`;

const sendPage = (reply: FastifyReply, status: number, html: string) =>
  reply
    .code(status)
    .header('content-type', 'text/html; charset=utf-8')
    .header('cache-control', 'no-store')
    .header(
      'content-security-policy',
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
    )
    .send(html);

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
  // Global caps on signup emails (the owner's notification and the welcome email, two per
  // signup), so a flood of fake signups cannot use up the mail quota (100 a day on Resend's free
  // plan) the daily digest, the list's off-site copy, depends on. The digest still lists everyone.
  const notifyHourly = createRateLimiter({ limit: 20, windowMs: 60 * 60_000 });
  const notifyDaily = createRateLimiter({ limit: 40, windowMs: 24 * 60 * 60_000 });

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
    const token = randomBytes(32).toString('hex');
    const inserted = db
      .insert(waitlist)
      .values({
        id: randomUUID(),
        email: body.email,
        interest: body.interest,
        sitesBucket: body.interest === 'agency' ? (body.sites_bucket ?? null) : null,
        source: body.source ?? 'landing',
        unsubscribeToken: token,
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
      const failed = (what: string) => (error: unknown) => {
        request.log.error(
          { err: { message: error instanceof Error ? error.message : String(error) } },
          `${what} failed`,
        );
      };
      mailer
        .send(signupMail(body.email, body.interest, body.sites_bucket))
        .catch(failed('signup notification'));
      mailer
        .send(welcomeMail(config, body.email, body.interest, body.sites_bucket, token))
        .catch(failed('welcome email'));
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

  // The link in the welcome email. GET only asks, because mail scanners open links;
  // POST, from the button or a mail client's one-click unsubscribe, deletes the signup.
  // Registered in its own scope: the form body is ignored, so only this route accepts it.
  app.register(async (scope) => {
    scope.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string', bodyLimit: 1024 },
      (_request, _body, done) => done(null, {}),
    );

    const tokenOf = (request: FastifyRequest): string | null => {
      const value = (request.query as Record<string, unknown>).t;
      return typeof value === 'string' && TOKEN.test(value) ? value : null;
    };
    const gone = page(
      'Unsubscribed',
      '<p>This address is not on the Perfloom list (any more). Nothing else to do.</p>',
    );

    scope.get('/v1/unsubscribe', async (request, reply) => {
      const token = tokenOf(request);
      const row =
        token === null
          ? undefined
          : db
              .select({ id: waitlist.id })
              .from(waitlist)
              .where(eq(waitlist.unsubscribeToken, token))
              .get();
      if (!row || token === null) return sendPage(reply, 404, gone);
      return sendPage(
        reply,
        200,
        page(
          'Unsubscribe from Perfloom',
          `<p>This removes your address from the Perfloom list and deletes your signup.</p><form method="post" action="/v1/unsubscribe?t=${token}"><button type="submit">Unsubscribe</button></form>`,
        ),
      );
    });

    scope.post('/v1/unsubscribe', async (request, reply) => {
      const token = tokenOf(request);
      const row =
        token === null
          ? undefined
          : db
              .select({ email: waitlist.email })
              .from(waitlist)
              .where(eq(waitlist.unsubscribeToken, token))
              .get();
      if (!row) return sendPage(reply, 404, gone);

      // Every list the address is on: the privacy page promises deletion, not a flag.
      const deleted = db.delete(waitlist).where(eq(waitlist.email, row.email)).run();
      request.log.info({ rows: deleted.changes }, 'waitlist unsubscribe');
      if (mailer.enabled) {
        mailer.send(unsubscribedMail(row.email)).catch((error: unknown) => {
          request.log.error(
            { err: { message: error instanceof Error ? error.message : String(error) } },
            'unsubscribe notification failed',
          );
        });
      }
      return sendPage(
        reply,
        200,
        page(
          'Unsubscribed',
          '<p>Your address is removed from the Perfloom list and your signup is deleted.</p>',
        ),
      );
    });
  });
}
