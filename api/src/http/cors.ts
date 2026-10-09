import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/**
 * CORS for the landing-page routes only (ARCHITECTURE §8): allowed origins get
 * the headers, every other origin gets none, so browsers block the response.
 */
export function landingCors(origins: readonly string[]) {
  const allowed = new Set(origins);

  const apply = (request: FastifyRequest, reply: FastifyReply): boolean => {
    const origin = request.headers.origin;
    reply.header('vary', 'Origin');
    if (typeof origin !== 'string' || !allowed.has(origin)) return false;
    reply.header('access-control-allow-origin', origin);
    return true;
  };

  /** Registers the preflight route for `url`. */
  const preflight = (app: FastifyInstance, url: string): void => {
    app.options(url, async (request, reply) => {
      if (apply(request, reply)) {
        reply.header('access-control-allow-methods', 'POST');
        reply.header('access-control-allow-headers', 'content-type');
        reply.header('access-control-max-age', '86400');
      }
      return reply.code(204).send();
    });
  };

  return { apply, preflight };
}
