import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';

/** GET /healthz: 200 {"ok":true} when the process and the database respond. */
export function healthRoutes(app: FastifyInstance, db: Db): void {
  app.get('/healthz', async (_request, reply) => {
    try {
      db.get(sql`select 1`);
      return { ok: true };
    } catch (error) {
      app.log.error({ err: error }, 'health check: database unavailable');
      return reply.code(503).send({ ok: false });
    }
  });
}
