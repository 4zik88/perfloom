import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import {
  createAuditJobHandler,
  placeholderProcessor,
  type AuditProcessor,
} from '../src/audits/process.js';
import { loadConfig } from '../src/config.js';
import { openDb, type Db } from '../src/db/client.js';
import { createWorker, RetryableJobError, type Worker } from '../src/jobs/worker.js';
import { registerSite } from '../src/sites/register.js';

const SNAPSHOT = JSON.parse(
  readFileSync(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../plugin/tests/fixtures/snapshots/elementor-litespeed-woo-fetched-cdn.json',
    ),
    'utf8',
  ),
) as Record<string, unknown>;

const T0 = new Date('2026-10-27T10:00:00.000Z');
const HOUR = 60 * 60_000;

describe('audits', () => {
  let app: FastifyInstance;
  let db: Db;
  let worker: Worker;
  let clock: Date;
  let queued: number;
  let logs: string[];

  const setup = (
    process: AuditProcessor = placeholderProcessor,
    env: Record<string, string> = {},
  ) => {
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      DATABASE_PATH: ':memory:',
      ...env,
    });
    db = openDb(config.DATABASE_PATH);
    clock = T0;
    queued = 0;
    logs = [];
    app = buildApp({
      config,
      db,
      logStream: { write: (line: string) => void logs.push(line) },
      onJobQueued: () => void (queued += 1),
      now: () => clock,
    });
    worker = createWorker({
      db,
      log: app.log,
      now: () => clock,
      handlers: { audit: createAuditJobHandler(db, process) },
    });
  };

  const site = (url = 'https://example.com', mode: 'owner' | 'none' = 'owner') =>
    registerSite(db, url, mode).siteKey;

  const submit = (key: string, body: unknown = { snapshot: SNAPSHOT }) =>
    app.inject({
      method: 'POST',
      url: '/v1/audits',
      headers: { authorization: `Bearer ${key}` },
      payload: body as Record<string, unknown>,
    });

  const poll = (key: string, id: string) =>
    app.inject({
      method: 'GET',
      url: `/v1/audits/${id}`,
      headers: { authorization: `Bearer ${key}` },
    });

  afterEach(async () => {
    await app.close();
    if (db.$client.open) db.$client.close();
  });

  it('queues an audit, runs it in the worker and returns the result', async () => {
    setup();
    const key = site();

    const submitted = await submit(key);
    expect(submitted.statusCode).toBe(202);
    const { audit_id: id, ...rest } = submitted.json();
    expect(rest).toEqual({ ok: true, status: 'queued', eta_seconds: 45 });
    expect(queued).toBe(1);
    expect((await poll(key, id)).json()).toMatchObject({ status: 'queued', result: null });

    await worker.tick();

    const done = await poll(key, id);
    expect(done.headers['cache-control']).toBe('no-store');
    expect(done.json()).toMatchObject({
      ok: true,
      audit_id: id,
      status: 'done',
      result: { metrics: null, recommendations: [] },
      error: null,
    });
    expect(done.json().finished_at).not.toBeNull();
  });

  it('passes the site address, mode and stored snapshot to the processor', async () => {
    const seen: unknown[] = [];
    setup(async (input) => {
      seen.push(input);
      return placeholderProcessor(input);
    });
    const key = site('http://localhost:8890', 'none');

    const submitted = await submit(key);
    expect(submitted.json().eta_seconds).toBe(5);
    await worker.tick();

    expect(seen).toEqual([
      {
        auditId: submitted.json().audit_id,
        siteUrl: 'http://localhost:8890',
        localMode: true,
        snapshot: SNAPSHOT,
      },
    ]);
  });

  it('marks the audit failed with a code after the last retry', async () => {
    setup(async () => {
      throw new RetryableJobError('psi_unavailable');
    });
    const key = site();
    const id = (await submit(key)).json().audit_id;

    for (const offset of [0, 30_000, 90_000]) {
      clock = new Date(T0.getTime() + offset);
      await worker.tick();
    }

    expect((await poll(key, id)).json()).toMatchObject({
      status: 'failed',
      error: 'psi_unavailable',
      result: null,
    });
  });

  describe('daily limit', () => {
    it('allows 3 audits in 24 hours and says when the next one is possible', async () => {
      setup();
      const key = site();
      for (const hour of [0, 1, 2]) {
        clock = new Date(T0.getTime() + hour * HOUR);
        expect((await submit(key)).statusCode).toBe(202);
      }

      clock = new Date(T0.getTime() + 3 * HOUR);
      const refused = await submit(key);
      expect(refused.statusCode).toBe(429);
      expect(refused.json()).toEqual({
        ok: false,
        error: 'daily_limit',
        retry_after: 21 * 3600,
        limit: 3,
      });
      expect(refused.headers['retry-after']).toBe(String(21 * 3600));

      clock = new Date(T0.getTime() + 24 * HOUR + 1000);
      expect((await submit(key)).statusCode).toBe(202);
    });

    it('does not count failed audits', async () => {
      setup(async () => {
        throw new RetryableJobError('psi_unavailable');
      });
      const key = site();
      await submit(key);
      for (const offset of [0, 30_000, 90_000]) {
        clock = new Date(T0.getTime() + offset);
        await worker.tick();
      }
      for (let i = 0; i < 3; i += 1) expect((await submit(key)).statusCode).toBe(202);
    });

    it('is per site and configurable', async () => {
      setup(placeholderProcessor, { AUDITS_PER_SITE_PER_DAY: '1' });
      const first = site('https://one.example');
      const second = site('https://two.example');
      expect((await submit(first)).statusCode).toBe(202);
      expect((await submit(first)).statusCode).toBe(429);
      expect((await submit(second)).statusCode).toBe(202);
    });
  });

  describe('authentication and isolation', () => {
    it.each([undefined, 'Bearer pfk_wrong', 'Basic abc', `Bearer pfk_${'a'.repeat(43)}`])(
      'refuses %s',
      async (header) => {
        setup();
        site();
        const response = await app.inject({
          method: 'POST',
          url: '/v1/audits',
          headers: header === undefined ? {} : { authorization: header },
          payload: { snapshot: SNAPSHOT },
        });
        expect(response.statusCode).toBe(401);
        expect(response.headers['www-authenticate']).toBe('Bearer realm="Perfloom"');
      },
    );

    it("hides one site's audits from another", async () => {
      setup();
      const owner = site('https://one.example');
      const stranger = site('https://two.example');
      const id = (await submit(owner)).json().audit_id;

      expect((await poll(stranger, id)).statusCode).toBe(404);
      expect((await poll(owner, '00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
      expect((await poll(owner, 'not-a-uuid')).statusCode).toBe(404);
    });

    it('records when the site was last seen', async () => {
      setup();
      const key = site();
      await submit(key);
      expect(db.$client.prepare('select last_seen_at from sites').get()).toEqual({
        last_seen_at: T0.toISOString(),
      });
    });
  });

  describe('snapshot validation', () => {
    const withChange = (change: (snapshot: Record<string, unknown>) => void) => {
      const copy = structuredClone(SNAPSHOT);
      change(copy);
      return { snapshot: copy };
    };

    it.each([
      ['an unknown top-level key', withChange((s) => (s.site_url = 'https://example.com'))],
      ['an old schema version', withChange((s) => (s.schema_version = 2))],
      [
        'an unknown family',
        withChange((s) => Object.assign((s.components as object[])[0] ?? {}, { family: 'seo' })),
      ],
      [
        'a settings key outside the whitelist',
        withChange((s) =>
          Object.assign((s.components as object[])[0] ?? {}, { settings: { license_key: true } }),
        ),
      ],
      [
        'a raw HTML field',
        withChange((s) => ((s.home_page as Record<string, unknown>).html = '<html>')),
      ],
      ['a missing snapshot', {}],
      ['an extra body key', { snapshot: SNAPSHOT, site_url: 'x' }],
    ])('rejects %s', async (_label, body) => {
      setup();
      const response = await submit(site(), body);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ ok: false, error: 'invalid_snapshot' });
      expect(db.$client.prepare('select count(*) as n from audits').get()).toEqual({ n: 0 });
    });

    it('never logs the snapshot', async () => {
      setup();
      await submit(site());
      expect(logs.join('\n')).not.toContain('litespeed');
    });
  });
});
