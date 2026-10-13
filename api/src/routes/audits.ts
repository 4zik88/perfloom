import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { Snapshot } from '../audits/snapshot.js';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { audits, feedback } from '../db/schema.js';
import { createRateLimiter, type RateLimiter } from '../http/rate-limit.js';
import { enqueue } from '../jobs/queue.js';
import { authenticateSite, type Site } from '../sites/auth.js';

const AuditBody = z.strictObject({
  snapshot: Snapshot,
  /** "Re-check after a fix": measure again instead of serving the 24-hour PageSpeed cache. */
  fresh: z.boolean().optional(),
});
const FeedbackBody = z.strictObject({
  recommendation_id: z.string().min(1).max(100),
  vote: z.enum(['up', 'down']),
});
const AuditParams = z.object({ id: z.uuid() });

const DAY_MS = 24 * 60 * 60_000;

/** Rough wait shown by the plugin: PageSpeed takes 10-30 s per strategy; local mode skips it. */
const etaSeconds = (site: Site): number => (site.localMode ? 5 : 45);

const unauthorised = (reply: FastifyReply) =>
  reply
    .code(401)
    .header('www-authenticate', 'Bearer realm="Perfloom"')
    .send({ ok: false, error: 'unauthorized' });

export interface AuditRouteOptions {
  config: Config;
  db: Db;
  /** Called after a job is queued, so the worker picks it up without waiting for its next poll. */
  onJobQueued?: () => void;
  pollLimiter?: RateLimiter;
  feedbackLimiter?: RateLimiter;
  now?: () => Date;
}

/** POST /v1/audits, GET /v1/audits/:id and their feedback (ARCHITECTURE.md §2.2), authenticated by site key. */
export function auditRoutes(
  app: FastifyInstance,
  {
    config,
    db,
    onJobQueued = () => undefined,
    pollLimiter = createRateLimiter({ limit: 120, windowMs: 60_000 }),
    feedbackLimiter = createRateLimiter({ limit: 60, windowMs: 60_000 }),
    now = () => new Date(),
  }: AuditRouteOptions,
): void {
  // Audit answers are per site and change while polling: never cache any of them.
  const noStore = {
    onSend: async (_request: unknown, reply: FastifyReply) =>
      void reply.header('cache-control', 'no-store'),
  };

  app.post('/v1/audits', { bodyLimit: 256 * 1024, ...noStore }, async (request, reply) => {
    const site = authenticateSite(db, request.headers.authorization, now());
    if (!site) return unauthorised(reply);

    const parsed = AuditBody.safeParse(request.body);
    if (!parsed.success) {
      request.log.info({ issues: parsed.error.issues.length }, 'audit rejected: invalid snapshot');
      return reply.code(400).send({ ok: false, error: 'invalid_snapshot' });
    }

    const time = now();
    const since = new Date(time.getTime() - DAY_MS).toISOString();
    const auditId = randomUUID();
    const admitted = db.transaction((tx) => {
      // Failed audits do not use up the site's allowance (usually our fault).
      const recent = tx
        .select({ createdAt: audits.createdAt, status: audits.status })
        .from(audits)
        .where(and(eq(audits.siteId, site.id), gt(audits.createdAt, since)))
        .orderBy(asc(audits.createdAt))
        .all();
      const limit = config.AUDITS_PER_SITE_PER_DAY;
      const counted = recent.filter((audit) => audit.status !== 'failed');
      // Failed audits are free, but not unlimited: a site whose audits always fail
      // (it blocks PageSpeed, say) must not get a job and a PageSpeed call per request.
      // The next slot opens when the audit that keeps a count at its cap turns 24 hours old;
      // when both caps are reached, the later of the two times applies.
      const opensAt = (list: typeof recent, cap: number): number => {
        const freeing = list.length >= cap ? list[list.length - cap]?.createdAt : undefined;
        return freeing === undefined ? 0 : Date.parse(freeing) + DAY_MS;
      };
      const until = Math.max(opensAt(counted, limit), opensAt(recent, limit * 3));
      if (until > 0) {
        return Math.max(1, Math.ceil((until - time.getTime()) / 1000));
      }
      tx.insert(audits)
        .values({
          id: auditId,
          siteId: site.id,
          snapshotJson: JSON.stringify(parsed.data.snapshot),
          fresh: parsed.data.fresh ?? false,
          createdAt: time.toISOString(),
        })
        .run();
      enqueue(tx, 'audit', { auditId }, time);
      return 0;
    });

    if (admitted > 0) {
      request.log.info('audit refused: daily limit');
      return reply.code(429).header('retry-after', String(admitted)).send({
        ok: false,
        error: 'daily_limit',
        retry_after: admitted,
        limit: config.AUDITS_PER_SITE_PER_DAY,
      });
    }

    onJobQueued();
    request.log.info(
      { localMode: site.localMode, fresh: parsed.data.fresh ?? false },
      'audit queued',
    );
    return reply
      .code(202)
      .send({ ok: true, audit_id: auditId, status: 'queued', eta_seconds: etaSeconds(site) });
  });

  app.get('/v1/audits/:id', noStore, async (request, reply) => {
    const site = authenticateSite(db, request.headers.authorization, now());
    if (!site) return unauthorised(reply);

    const limit = pollLimiter.hit(site.id);
    if (!limit.allowed) {
      return reply
        .code(429)
        .header('retry-after', String(limit.retryAfterSeconds))
        .send({ ok: false, error: 'rate_limited' });
    }

    const params = AuditParams.safeParse(request.params);
    // Another site's audit answers exactly like a missing one.
    const audit = params.success
      ? db
          .select()
          .from(audits)
          .where(and(eq(audits.id, params.data.id), eq(audits.siteId, site.id)))
          .get()
      : undefined;
    if (!audit) return reply.code(404).send({ ok: false, error: 'not_found' });

    return reply.send({
      ok: true,
      audit_id: audit.id,
      status: audit.status,
      created_at: audit.createdAt,
      finished_at: audit.finishedAt,
      result: audit.resultJson === null ? null : (JSON.parse(audit.resultJson) as unknown),
      error: audit.error,
    });
  });
  app.post('/v1/audits/:id/feedback', { bodyLimit: 1024, ...noStore }, async (request, reply) => {
    const site = authenticateSite(db, request.headers.authorization, now());
    if (!site) return unauthorised(reply);

    const limit = feedbackLimiter.hit(site.id);
    if (!limit.allowed) {
      return reply
        .code(429)
        .header('retry-after', String(limit.retryAfterSeconds))
        .send({ ok: false, error: 'rate_limited' });
    }

    const params = AuditParams.safeParse(request.params);
    const auditId = params.success ? params.data.id : null;
    const audit =
      auditId === null
        ? undefined
        : db
            .select({ resultJson: audits.resultJson })
            .from(audits)
            .where(and(eq(audits.id, auditId), eq(audits.siteId, site.id)))
            .get();
    if (auditId === null || !audit) return reply.code(404).send({ ok: false, error: 'not_found' });

    const parsed = FeedbackBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ ok: false, error: 'invalid_body' });

    // Only the recommendations this audit actually showed can be voted on.
    const shown =
      audit.resultJson === null
        ? []
        : ((JSON.parse(audit.resultJson) as { recommendations?: { id: string }[] })
            .recommendations ?? []);
    if (!shown.some((entry) => entry.id === parsed.data.recommendation_id)) {
      return reply.code(422).send({ ok: false, error: 'unknown_recommendation' });
    }

    const { recommendation_id: recommendationId, vote } = parsed.data;
    db.insert(feedback)
      .values({
        id: randomUUID(),
        auditId,
        recommendationId,
        vote,
        createdAt: now().toISOString(),
      })
      .onConflictDoUpdate({
        target: [feedback.auditId, feedback.recommendationId],
        set: { vote, createdAt: now().toISOString() },
      })
      .run();
    request.log.info({ vote }, 'feedback stored');
    return reply.send({ ok: true });
  });
}
