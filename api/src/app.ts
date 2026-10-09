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
    // Behind Railway's proxy the client IP is in X-Forwarded-For (rate limits key on it).
    trustProxy: config.TRUST_PROXY,
    logger: {
      level: config.LOG_LEVEL,
      // Never log bodies or auth headers (docs/CONTRIBUTING.md).
      redact: ['req.headers.authorization'],
      ...(logStream ? { stream: logStream } : {}),
    },
  });

  healthRoutes(app, db);
  landingRoutes(app, { config, db });

  return app;
}
