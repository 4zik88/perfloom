import { readFile, rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import type { Mailer } from '../notify/mailer.js';
import { putObject, type S3Bucket } from './s3.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** 03:00 UTC: the quietest hour, three hours before the digest. */
const BACKUP_HOUR_UTC = 3;

export interface BackupTarget {
  bucket: S3Bucket;
  /** Pinged after every successful backup, so a backup that stops running is noticed too. */
  heartbeatUrl?: string | undefined;
}

/** The bucket settings from the config, or undefined when backups are off. */
export function backupTarget(config: Config): BackupTarget | undefined {
  if (config.BACKUP_S3_ENDPOINT === undefined) return undefined;
  return {
    bucket: {
      endpoint: config.BACKUP_S3_ENDPOINT,
      bucket: config.BACKUP_S3_BUCKET ?? '',
      accessKeyId: config.BACKUP_S3_ACCESS_KEY_ID ?? '',
      secretAccessKey: config.BACKUP_S3_SECRET_ACCESS_KEY ?? '',
      region: config.BACKUP_S3_REGION,
    },
    heartbeatUrl: config.BACKUP_HEARTBEAT_URL,
  };
}

/**
 * Object name for a backup taken at `now`: one per day of the month, so the
 * bucket holds the last month of nights without any clean-up, and data
 * deleted on request is gone from every copy within 31 days.
 */
export function backupKey(now: Date): string {
  return `daily/perfloom-${now.toISOString().slice(8, 10)}.db.gz`;
}

/**
 * Copies the live database to a file next to it with SQLite's online backup
 * (consistent while the API keeps writing), gzips it and uploads it.
 * Returns the object name and the compressed size.
 */
export async function runBackup(
  db: Db,
  databasePath: string,
  target: BackupTarget,
  now: Date,
  fetchImpl: typeof fetch = fetch,
): Promise<{ key: string; bytes: number }> {
  const snapshot = `${databasePath}.backup`;
  try {
    await db.$client.backup(snapshot);
    const body = await promisify(gzip)(await readFile(snapshot));
    const key = backupKey(now);
    await putObject({ ...target.bucket, fetchImpl }, key, body, 'application/gzip', now);
    if (target.heartbeatUrl !== undefined) {
      const ping = await fetchImpl(target.heartbeatUrl, { signal: AbortSignal.timeout(10_000) });
      if (!ping.ok) throw new Error(`backup uploaded, but the heartbeat answered ${ping.status}`);
    }
    return { key, bytes: body.byteLength };
  } finally {
    await rm(snapshot, { force: true });
  }
}

/** Milliseconds until the next 03:00 UTC after `now`. */
export function msUntilNextBackup(now: Date): number {
  const next = new Date(now);
  next.setUTCHours(BACKUP_HOUR_UTC, 0, 0, 0);
  if (next.getTime() <= now.getTime()) next.setTime(next.getTime() + DAY_MS);
  return next.getTime() - now.getTime();
}

/** Runs the backup every day at 03:00 UTC until the app closes; a failure is logged and emailed. */
export function scheduleNightlyBackup(
  app: FastifyInstance,
  db: Db,
  config: Config,
  mailer: Mailer,
): void {
  const target = backupTarget(config);
  if (target === undefined) {
    app.log.warn('nightly backup disabled: BACKUP_S3_ENDPOINT is not set');
    return;
  }
  let timer: NodeJS.Timeout;
  const run = (): void => {
    runBackup(db, config.DATABASE_PATH, target, new Date())
      .then((result) => app.log.info(result, 'nightly backup uploaded'))
      .catch(async (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        app.log.error({ err: { message } }, 'nightly backup failed');
        if (!mailer.enabled) return;
        await mailer
          .send({
            subject: 'Perfloom: nightly database backup failed',
            text: `The backup at ${new Date().toISOString()} failed:\n\n${message}\n\nThe API keeps running; the next attempt is tomorrow at 03:00 UTC.`,
          })
          .catch(() => app.log.error('could not email the backup failure'));
      })
      .finally(() => {
        timer = setTimeout(run, msUntilNextBackup(new Date()));
      });
  };
  timer = setTimeout(run, msUntilNextBackup(new Date()));
  app.addHook('onClose', async () => clearTimeout(timer));
}
