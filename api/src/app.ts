import Fastify, { type FastifyInstance } from 'fastify';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import { healthRoutes } from './routes/health.js';
import { landingRoutes } from './routes/landing.js';

export interface AppDeps {
  config: Config;
  db: Db;
  /** Log destination override, for tests that inspect log lines. */
  logStream?: { write(line: string): void };
}

/** Builds the Fastify app without listening, so tests can use app.inject(). */
export function buildApp({ config, db, logStream }: AppDeps): FastifyInstance {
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
          return { method: request.method, url: request.url };
        },
      },
      ...(logStream ? { stream: logStream } : {}),
    },
  });

  healthRoutes(app, db);
  landingRoutes(app, { config, db });

  return app;
}
