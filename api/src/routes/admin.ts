import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { createAdminGuard } from '../http/admin-auth.js';
import { registerSite } from '../sites/register.js';
import { isFetchableAddress, normaliseSiteUrl } from '../sites/site-url.js';
import { waitlistCsv } from '../waitlist/export.js';

const AdminSiteBody = z.object({ site_url: z.string().max(2048) });

/**
 * Owner-only routes behind HTTP Basic auth. Absent unless ADMIN_PASSWORD is set.
 */
export function adminRoutes(
  app: FastifyInstance,
  { config, db }: { config: Config; db: Db },
): void {
  const password = config.ADMIN_PASSWORD;
  if (password === undefined) return;
  const authorised = createAdminGuard(password);

  app.get('/v1/admin/waitlist.csv', async (request, reply) => {
    if (!authorised(request, reply)) return reply;

    request.log.info('waitlist exported');
    const day = new Date().toISOString().slice(0, 10);
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="perfloom-waitlist-${day}.csv"`)
      .header('cache-control', 'no-store')
      .send(waitlistCsv(db));
  });

  /**
   * Registers a public site without the plugin's challenge, for the owner's own
   * test runs and concierge audits. Registering the same address again rotates its key.
   */
  app.post('/v1/admin/sites', { bodyLimit: 4096 }, async (request, reply) => {
    if (!authorised(request, reply)) return reply;

    const parsed = AdminSiteBody.safeParse(request.body);
    const siteUrl = parsed.success ? normaliseSiteUrl(parsed.data.site_url) : null;
    // Owner rows count as public sites, so refuse what PageSpeed and safeGet could never reach.
    if (siteUrl === null || !isFetchableAddress(siteUrl)) {
      return reply.code(400).send({ ok: false, error: 'invalid_body' });
    }

    const { siteId, siteKey } = registerSite(db, siteUrl, 'owner');
    request.log.info({ verification: 'owner' }, 'site registered');
    return reply
      .code(201)
      .header('cache-control', 'no-store')
      .send({ ok: true, site_id: siteId, site_key: siteKey, local_mode: false });
  });
}
