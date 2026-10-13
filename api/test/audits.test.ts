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
import {
  createWorker,
  PermanentJobError as PermanentJobErrorForTest,
  RetryableJobError,
  type Worker,
} from '../src/jobs/worker.js';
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

  it('records on the audit row where its advice came from', async () => {
    setup(async () => ({
      status: 'done',
      psiSummary: null,
      result: { metrics: null, source: 'llm', recommendations: [] },
      advice: {
        fingerprint: 'f'.repeat(64),
        source: 'llm',
        provider: 'groq',
        model: 'openai/gpt-oss-120b',
        tokensIn: 1500,
        tokensOut: 600,
      },
    }));
    const key = site();
    const { audit_id: id } = (await submit(key)).json();
    await worker.tick();

    expect(
      db.$client
        .prepare(
          'select fingerprint, source, provider, model, tokens_in, tokens_out from audits where id = ?',
        )
        .get(id),
    ).toEqual({
      fingerprint: 'f'.repeat(64),
      source: 'llm',
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      tokens_in: 1500,
      tokens_out: 600,
    });
  });

  it('passes the site address, mode, stored snapshot and re-check flag to the processor', async () => {
    const seen: unknown[] = [];
    setup(async (input) => {
      seen.push(input);
      return placeholderProcessor(input);
    });
    const key = site('http://localhost:8890', 'none');

    const submitted = await submit(key);
    expect(submitted.json().eta_seconds).toBe(5);
    await worker.tick();
    clock = new Date(T0.getTime() + HOUR);
    const recheck = await submit(key, { snapshot: SNAPSHOT, fresh: true });
    expect(recheck.statusCode).toBe(202);
    await worker.tick();

    expect(seen).toEqual([
      {
        auditId: submitted.json().audit_id,
        siteUrl: 'http://localhost:8890',
        localMode: true,
        snapshot: SNAPSHOT,
        createdAt: T0.toISOString(),
        fresh: false,
        signal: expect.any(AbortSignal),
      },
      expect.objectContaining({
        auditId: recheck.json().audit_id,
        createdAt: clock.toISOString(),
        fresh: true,
      }),
    ]);
  });

  describe('feedback', () => {
    const RESULT = {
      metrics: null,
      source: 'rules',
      recommendations: [{ id: 'no-page-cache' }, { id: 'font-display' }],
    };
    const vote = (key: string, id: string, payload: unknown) =>
      app.inject({
        method: 'POST',
        url: `/v1/audits/${id}/feedback`,
        headers: { authorization: `Bearer ${key}` },
        payload: payload as Record<string, unknown>,
      });
    const votes = () =>
      db.$client
        .prepare(
          'select audit_id, recommendation_id, vote from feedback order by recommendation_id',
        )
        .all();
    const finished = async () => {
      setup(async () => ({ status: 'done', psiSummary: null, result: RESULT }));
      const key = site();
      const id = (await submit(key)).json().audit_id as string;
      await worker.tick();
      return { key, id };
    };

    it('stores a vote on a recommendation the audit showed, and a second vote replaces it', async () => {
      const { key, id } = await finished();

      const first = await vote(key, id, { recommendation_id: 'no-page-cache', vote: 'up' });
      expect(first.statusCode).toBe(200);
      expect(first.json()).toEqual({ ok: true });
      await vote(key, id, { recommendation_id: 'font-display', vote: 'up' });
      await vote(key, id, { recommendation_id: 'no-page-cache', vote: 'down' });

      expect(votes()).toEqual([
        { audit_id: id, recommendation_id: 'font-display', vote: 'up' },
        { audit_id: id, recommendation_id: 'no-page-cache', vote: 'down' },
      ]);
    });

    it('refuses a recommendation the audit did not show, or an audit without a result yet', async () => {
      const { key, id } = await finished();
      const unknown = await vote(key, id, { recommendation_id: 'lscache-ucss-off', vote: 'up' });
      expect(unknown.statusCode).toBe(422);
      expect(unknown.json()).toEqual({ ok: false, error: 'unknown_recommendation' });

      clock = new Date(T0.getTime() + HOUR);
      const pending = (await submit(key)).json().audit_id as string;
      const early = await vote(key, pending, { recommendation_id: 'no-page-cache', vote: 'up' });
      expect(early.statusCode).toBe(422);
      expect(votes()).toEqual([]);
    });

    it.each([
      [{ recommendation_id: 'no-page-cache', vote: 'meh' }],
      [{ recommendation_id: '', vote: 'up' }],
      [{ recommendation_id: 'no-page-cache', vote: 'up', comment: 'hi' }],
    ])('rejects the body %j', async (payload) => {
      const { key, id } = await finished();
      expect((await vote(key, id, payload)).statusCode).toBe(400);
    });

    it("answers another site's audit, a bad id or a bad key like a missing one", async () => {
      const { key, id } = await finished();
      const other = site('https://other.example');
      const body = { recommendation_id: 'no-page-cache', vote: 'up' };

      expect((await vote(other, id, body)).statusCode).toBe(404);
      expect((await vote(key, 'not-a-uuid', body)).statusCode).toBe(404);
      expect((await vote('wrong', id, body)).statusCode).toBe(401);
      expect(votes()).toEqual([]);
    });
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

  it('shows the audit as queued while it waits for a retry', async () => {
    let calls = 0;
    setup(async (input) => {
      calls += 1;
      if (calls === 1) throw new RetryableJobError('psi_unavailable');
      return placeholderProcessor(input);
    });
    const key = site();
    const id = (await submit(key)).json().audit_id;

    await worker.tick();
    expect((await poll(key, id)).json().status).toBe('queued');
    clock = new Date(T0.getTime() + 30_000);
    await worker.tick();
    expect((await poll(key, id)).json().status).toBe('done');
  });

  describe('daily limit', () => {
    it('frees a slot exactly 24 hours after the oldest counted audit', async () => {
      setup();
      const key = site();
      for (let i = 0; i < 3; i += 1) await submit(key);
      clock = new Date(T0.getTime() + 24 * HOUR - 1);
      expect((await submit(key)).statusCode).toBe(429);
      clock = new Date(T0.getTime() + 24 * HOUR);
      expect((await submit(key)).statusCode).toBe(202);
    });

    it('caps failed audits at three times the limit', async () => {
      setup(async () => {
        throw new PermanentJobErrorForTest('site_blocks_psi');
      });
      const key = site();
      for (let i = 0; i < 9; i += 1) {
        clock = new Date(T0.getTime() + i * 60_000);
        expect((await submit(key)).statusCode).toBe(202);
        await worker.tick();
      }
      const refused = await submit(key);
      expect(refused.statusCode).toBe(429);
      expect(refused.json().retry_after).toBe(24 * 3600 - 8 * 60);
    });

    it('waits for the right audit when more count than the current limit', async () => {
      setup(placeholderProcessor, { AUDITS_PER_SITE_PER_DAY: '5' });
      const key = site();
      for (const hour of [0, 1, 2, 3, 4]) {
        clock = new Date(T0.getTime() + hour * HOUR);
        await submit(key);
      }
      await app.close();
      db.$client.close();
      // Same audits, limit lowered to 3: the slot opens when the third newest turns 24 hours old.
      const rows = [0, 1, 2, 3, 4].map((hour) =>
        new Date(T0.getTime() + hour * HOUR).toISOString(),
      );
      setup(placeholderProcessor, { AUDITS_PER_SITE_PER_DAY: '3' });
      const lowered = site();
      const siteId = db.$client.prepare('select id from sites').get() as { id: string };
      for (const created of rows) {
        db.$client
          .prepare(
            "insert into audits (id, site_id, status, snapshot_json, created_at) values (?, ?, 'done', '{}', ?)",
          )
          .run(created, siteId.id, created);
      }
      clock = new Date(T0.getTime() + 5 * HOUR);
      expect((await submit(lowered)).json().retry_after).toBe(21 * 3600);
    });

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

    it.each([
      [
        'an unknown meta key',
        withChange((s) =>
          Object.assign((s.components as { meta: object }[])[0]?.meta ?? {}, {
            license_email: 'owner@client.example',
          }),
        ),
      ],
      [
        'a version with free text',
        withChange((s) =>
          Object.assign((s.components as object[])[0] ?? {}, { version: '7.9 (licensed to Acme)' }),
        ),
      ],
      [
        'a server string with an OS',
        withChange((s) =>
          Object.assign(s.environment as object, { server_software: 'Apache/2.4.62 (Ubuntu)' }),
        ),
      ],
    ])('rejects %s', async (_label, body) => {
      setup();
      expect((await submit(site(), body)).statusCode).toBe(400);
    });

    it('never logs the snapshot, address or key on any path', async () => {
      setup(placeholderProcessor, { AUDITS_PER_SITE_PER_DAY: '1' });
      const key = site('https://private-client.example');
      await submit(key);
      await submit(key);
      await submit(key, { snapshot: { ...SNAPSHOT, extra: 'https://private-client.example' } });
      const text = logs.join('\n');
      expect(text).toContain('audit refused: daily limit');
      expect(text).toContain('audit rejected: invalid snapshot');
      for (const secret of ['litespeed', 'private-client', key]) expect(text).not.toContain(secret);
    });

    it('marks every answer as not cacheable, errors included', async () => {
      setup();
      const key = site();
      const responses = [
        await submit('pfk_wrong'),
        await poll(key, '00000000-0000-4000-8000-000000000000'),
        await submit(key, {}),
        await submit(key),
      ];
      for (const response of responses) expect(response.headers['cache-control']).toBe('no-store');
    });
  });
});
