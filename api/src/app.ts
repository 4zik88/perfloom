import Fastify, { type FastifyInstance } from 'fastify';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import { healthRoutes } from './routes/health.js';

export interface AppDeps {
  config: Config;
  db: Db;
}

/** Builds the Fastify app without listening, so tests can use app.inject(). */
export function buildApp({ config, db }: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      // Never log bodies or auth headers (docs/CONTRIBUTING.md).
      redact: ['req.headers.authorization'],
    },
  });

  healthRoutes(app, db);

  return app;
}
