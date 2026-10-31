import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  backupKey,
  backupTarget,
  msUntilNextBackup,
  runBackup,
  type BackupTarget,
} from '../src/backup/backup.js';
import { signS3Request } from '../src/backup/s3.js';
import { loadConfig } from '../src/config.js';
import { openDb, type Db } from '../src/db/client.js';
import { waitlist } from '../src/db/schema.js';

describe('S3 request signing', () => {
  it('matches the GET Object example in the AWS Signature Version 4 documentation', () => {
    const headers = signS3Request(
      {
        method: 'GET',
        url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
        headers: { Range: 'bytes=0-9' },
        payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      },
      {
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
        region: 'us-east-1',
      },
      new Date('2013-05-24T00:00:00Z'),
    );

    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
    expect(headers['x-amz-date']).toBe('20130524T000000Z');
    expect(headers).not.toHaveProperty('host');
  });
});

describe('backup schedule and names', () => {
  it('names the copy after the day of the month, so a month of nights rotates in place', () => {
    expect(backupKey(new Date('2026-11-07T03:00:00Z'))).toBe('daily/perfloom-07.db.gz');
    expect(backupKey(new Date('2026-12-31T03:00:00Z'))).toBe('daily/perfloom-31.db.gz');
  });

  it('runs at the next 03:00 UTC', () => {
    expect(msUntilNextBackup(new Date('2026-11-07T01:00:00Z'))).toBe(2 * 3600_000);
    expect(msUntilNextBackup(new Date('2026-11-07T03:00:00Z'))).toBe(24 * 3600_000);
  });
});

describe('backup settings', () => {
  const env = {
    NODE_ENV: 'test',
    BACKUP_S3_ENDPOINT: 'https://acc.r2.cloudflarestorage.com',
    BACKUP_S3_BUCKET: 'perfloom-backups',
    BACKUP_S3_ACCESS_KEY_ID: 'key-id',
    BACKUP_S3_SECRET_ACCESS_KEY: 'secret',
  } as const;

  it('are off without an endpoint', () => {
    expect(backupTarget(loadConfig({ NODE_ENV: 'test', BACKUP_S3_ENDPOINT: '' }))).toBeUndefined();
  });

  it('need the bucket and both keys once an endpoint is set', () => {
    expect(() => loadConfig({ ...env, BACKUP_S3_SECRET_ACCESS_KEY: '' })).toThrow(
      /BACKUP_S3_ENDPOINT needs BACKUP_S3_SECRET_ACCESS_KEY/,
    );
    expect(backupTarget(loadConfig(env))?.bucket).toMatchObject({
      bucket: 'perfloom-backups',
      region: 'auto',
    });
  });
});

describe('runBackup', () => {
  let dir: string;
  let path: string;
  let db: Db;
  let uploads: { url: string; body: Buffer; headers: Record<string, string> }[];
  let pings: string[];
  let answer: number;

  const target: BackupTarget = {
    bucket: {
      endpoint: 'https://acc.r2.cloudflarestorage.com',
      bucket: 'perfloom-backups',
      accessKeyId: 'key-id',
      secretAccessKey: 'secret',
      region: 'auto',
    },
    heartbeatUrl: 'https://hc-ping.com/uuid',
  };

  /** Records uploads and heartbeat pings instead of sending them. */
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === 'PUT') {
      uploads.push({
        url,
        body: Buffer.from(init.body as Uint8Array),
        headers: init.headers as Record<string, string>,
      });
      return new Response(answer === 200 ? '' : '<Error><Code>AccessDenied</Code></Error>', {
        status: answer,
      });
    }
    pings.push(url);
    return new Response('OK');
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'perfloom-backup-'));
    path = join(dir, 'perfloom.db');
    db = openDb(path);
    db.insert(waitlist).values({ id: 'w1', email: 'a@example.com', interest: 'plugin' }).run();
    uploads = [];
    pings = [];
    answer = 200;
  });

  afterEach(() => {
    db.$client.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('uploads a gzipped copy that opens as the same database, then pings the heartbeat', async () => {
    const result = await runBackup(db, path, target, new Date('2026-12-01T03:00:00Z'), fakeFetch);

    expect(result.key).toBe('daily/perfloom-01.db.gz');
    expect(uploads.map((upload) => upload.url)).toEqual([
      'https://acc.r2.cloudflarestorage.com/perfloom-backups/daily/perfloom-01.db.gz',
    ]);
    expect(uploads[0]?.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=key-id\//);
    expect(pings).toEqual(['https://hc-ping.com/uuid']);

    const restored = join(dir, 'restored.db');
    writeFileSync(restored, gunzipSync(uploads[0]?.body ?? Buffer.alloc(0)));
    const copy = new Database(restored, { readonly: true });
    expect(copy.prepare('select email from waitlist').all()).toEqual([{ email: 'a@example.com' }]);
    copy.close();
    expect(existsSync(`${path}.backup`)).toBe(false);
  });

  it('fails with the storage error, skips the heartbeat and removes the snapshot', async () => {
    answer = 403;

    await expect(
      runBackup(db, path, target, new Date('2026-11-07T03:00:00Z'), fakeFetch),
    ).rejects.toThrow(/daily\/perfloom-07\.db\.gz answered 403: .*AccessDenied/);
    expect(pings).toEqual([]);
    expect(existsSync(`${path}.backup`)).toBe(false);
  });
});
