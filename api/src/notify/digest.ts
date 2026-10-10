import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';
import { waitlistCsv, waitlistStats } from '../waitlist/export.js';
import type { Mailer } from './mailer.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** 06:00 UTC: morning in Europe, before the working day. */
const DIGEST_HOUR_UTC = 6;
const MONDAY = 1;

/**
 * Emails the owner the waitlist counts with the full list attached when there
 * were new signups in the last 24 hours, and every Monday regardless. The
 * attachment doubles as an off-site copy of the list in the owner's inbox.
 */
export async function sendDigestIfDue(
  db: Db,
  mailer: Mailer,
  now: Date,
): Promise<'sent' | 'skipped'> {
  if (!mailer.enabled) return 'skipped';

  const stats = waitlistStats(db, new Date(now.getTime() - DAY_MS).toISOString());
  if (stats.newSince === 0 && now.getUTCDay() !== MONDAY) return 'skipped';

  const day = now.toISOString().slice(0, 10);
  const buckets = Object.entries(stats.agencyBuckets)
    .map(([bucket, count]) => `  ${bucket} sites: ${count}`)
    .join('\n');
  await mailer.send({
    subject: `Perfloom waitlist: ${stats.newSince} new, ${stats.total} total`,
    text: [
      `New in the last 24 hours: ${stats.newSince}`,
      `Total: ${stats.total}`,
      `Early access: ${stats.plugin}`,
      `Agency: ${stats.agency}`,
      ...(buckets ? [buckets] : []),
      '',
      'The full list is attached as a CSV. Keep this email: it is also a backup copy of the list.',
    ].join('\n'),
    attachments: [{ filename: `perfloom-waitlist-${day}.csv`, content: waitlistCsv(db) }],
  });
  return 'sent';
}

/** Milliseconds until the next 06:00 UTC after `now`. */
export function msUntilNextDigest(now: Date): number {
  const next = new Date(now);
  next.setUTCHours(DIGEST_HOUR_UTC, 0, 0, 0);
  if (next.getTime() <= now.getTime()) next.setTime(next.getTime() + DAY_MS);
  return next.getTime() - now.getTime();
}

/** Runs the digest every day at 06:00 UTC until the app closes. */
export function scheduleDailyDigest(app: FastifyInstance, db: Db, mailer: Mailer): void {
  if (!mailer.enabled) {
    app.log.info('daily digest disabled: no RESEND_API_KEY');
    return;
  }
  let timer: NodeJS.Timeout;
  const run = (): void => {
    sendDigestIfDue(db, mailer, new Date())
      .then((result) => app.log.info({ result }, 'daily digest'))
      .catch((error: unknown) =>
        app.log.error(
          { err: { message: error instanceof Error ? error.message : String(error) } },
          'daily digest failed',
        ),
      )
      .finally(() => {
        timer = setTimeout(run, msUntilNextDigest(new Date()));
      });
  };
  timer = setTimeout(run, msUntilNextDigest(new Date()));
  app.addHook('onClose', async () => clearTimeout(timer));
}
