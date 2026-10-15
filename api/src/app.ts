import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import { safeGet, type SafeGetResult } from './http/safe-get.js';
import { stackFrames } from './http/stack-frames.js';
import { createMailer } from './notify/create-mailer.js';
import type { Mailer } from './notify/mailer.js';
import { adminRoutes } from './routes/admin.js';
import { auditRoutes } from './routes/audits.js';
import { healthRoutes } from './routes/health.js';
import { landingRoutes } from './routes/landing.js';
import { siteRoutes } from './routes/sites.js';

export interface AppDeps {
  config: Config;
  db: Db;
  /** Log destination override, for tests that inspect log lines. */
  logStream?: { write(line: string): void };
  /** Mail transport override, for tests; defaults to Resend when configured. */
  mailer?: Mailer;
  /** Fetch used to verify sites; defaults to safeGet, which reaches public addresses only. */
  siteGet?: (url: string) => Promise<SafeGetResult>;
  /** Called after an audit job is queued; the server wires it to the worker. */
  onJobQueued?: () => void;
  /** Clock for the audit routes, for tests. */
  now?: () => Date;
}

/** Builds the Fastify app without listening, so tests can use app.inject(). */
export function buildApp({
  config,
  db,
  logStream,
  mailer = createMailer(config),
  siteGet = (url) => safeGet(url),
  onJobQueued,
  now,
}: AppDeps): FastifyInstance {
  const app = Fastify({
    // Behind Railway or Caddy the client IP is the entry the proxy appended to X-Forwarded-For.
    // Trust only that many hops, so entries a client wrote itself are never used.
    trustProxy:
      config.TRUST_PROXY_HOPS > 0
        ? (_address: string, hop: number) => hop < config.TRUST_PROXY_HOPS
        : false,
    logger: {
      level: config.LOG_LEVEL,
      // Never log bodies, auth headers or client IPs (docs/CONTRIBUTING.md, privacy page).
      serializers: {
        req(request) {
          // Without the query string: the unsubscribe link carries its token there.
          return { method: request.method, url: request.url.split('?', 1)[0] ?? '' };
        },
      },
      ...(logStream ? { stream: logStream } : {}),
    },
  });

  // Fastify's default handler logs the error message, and a JSON parse error quotes the start of
  // the request body: an email or a site address would land in the logs. Log only the code.
  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status < 500) {
      request.log.info({ code: error.code }, 'request rejected');
      return reply
        .code(status)
        .send({ ok: false, error: status === 413 ? 'too_large' : 'invalid_body' });
    }
    // Stack frames help diagnose our own failures, but never the message, which can quote input.
    // Fastify's own errors (FST_ codes) log the code alone.
    const frames = error.code?.startsWith('FST_') ? undefined : stackFrames(error);
    request.log.error(
      { code: error.code, type: error.name, ...(frames ? { frames } : {}) },
      'request failed',
    );
    return reply.code(500).send({ ok: false, error: 'internal' });
  });

  healthRoutes(app, db);
  landingRoutes(app, { config, db, mailer });
  siteRoutes(app, { db, get: siteGet });
  auditRoutes(app, {
    config,
    db,
    ...(onJobQueued ? { onJobQueued } : {}),
    ...(now ? { now } : {}),
  });
  adminRoutes(app, { config, db });

  return app;
}
