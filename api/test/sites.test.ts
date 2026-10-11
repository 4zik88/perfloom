import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDb, type Db } from '../src/db/client.js';
import type { SafeGetResult } from '../src/http/safe-get.js';
import { hashSiteKey } from '../src/sites/keys.js';
import { normaliseSiteUrl } from '../src/sites/site-url.js';
import { challengeAnswer } from '../src/sites/verify.js';

const TOKEN = 'tok_0123456789abcdefghijklmnopqrstuv';
const PASSWORD = 'correct horse battery staple';
const basic = (password: string) => `Basic ${Buffer.from(`owner:${password}`).toString('base64')}`;

/** A site whose plugin answers the challenge with `token`. */
const pluginSite =
  (token: string) =>
  async (url: string): Promise<SafeGetResult> => {
    const challenge = new URL(url).searchParams.get('perfloom_verify') ?? '';
    return {
      ok: true,
      status: 200,
      location: undefined,
      body: `${challengeAnswer(token, challenge)}\n`,
    };
  };

describe('site registration', () => {
  let app: FastifyInstance;
  let db: Db;
  let fetched: string[];
  let logs: string[];

  const setup = (siteGet: (url: string) => Promise<SafeGetResult> = pluginSite(TOKEN)) => {
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      DATABASE_PATH: ':memory:',
      ADMIN_PASSWORD: PASSWORD,
    });
    db = openDb(config.DATABASE_PATH);
    fetched = [];
    logs = [];
    app = buildApp({
      config,
      db,
      logStream: { write: (line: string) => void logs.push(line) },
      siteGet: (url) => {
        fetched.push(url);
        return siteGet(url);
      },
    });
  };

  const register = (body: Record<string, unknown>, ip = '198.51.100.20') =>
    app.inject({ method: 'POST', url: '/v1/sites', remoteAddress: ip, payload: body });

  const rows = () =>
    db.$client
      .prepare('select site_url, key_hash, verification, local_mode, verified_at from sites')
      .all() as {
      site_url: string;
      key_hash: string;
      verification: string;
      local_mode: number;
      verified_at: string | null;
    }[];

  afterEach(async () => {
    await app.close();
    if (db.$client.open) db.$client.close();
  });

  describe('POST /v1/sites', () => {
    it('verifies the plugin with a fresh challenge and stores only the key hash', async () => {
      setup();
      const response = await register({ site_url: 'https://Example.com/', verify_token: TOKEN });

      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body).toMatchObject({ ok: true, local_mode: false });
      expect(body.site_key).toMatch(/^pfk_[A-Za-z0-9_-]{43}$/);

      expect(fetched).toHaveLength(1);
      expect(fetched[0]).toMatch(/^https:\/\/example\.com\/\?perfloom_verify=[A-Za-z0-9_-]{32}$/);

      const [row] = rows();
      expect(row).toMatchObject({
        site_url: 'https://example.com',
        verification: 'plugin',
        local_mode: 0,
      });
      expect(row?.key_hash).toBe(hashSiteKey(body.site_key));
      expect(row?.verified_at).not.toBeNull();
      expect(JSON.stringify(rows())).not.toContain(body.site_key);
    });

    it('sends a different challenge every time', async () => {
      setup();
      await register({ site_url: 'https://example.com', verify_token: TOKEN });
      await register({ site_url: 'https://example.com', verify_token: TOKEN });
      expect(new Set(fetched).size).toBe(2);
    });

    it('rotates the key when a verified site registers again', async () => {
      setup();
      const first = (
        await register({ site_url: 'https://example.com', verify_token: TOKEN })
      ).json();
      const second = (
        await register({ site_url: 'https://example.com', verify_token: TOKEN })
      ).json();

      expect(second.site_id).toBe(first.site_id);
      expect(second.site_key).not.toBe(first.site_key);
      expect(rows()).toHaveLength(1);
      expect(rows()[0]?.key_hash).toBe(hashSiteKey(second.site_key));
    });

    it('refuses a site that answers with the wrong proof', async () => {
      setup(pluginSite('someone_elses_token_0123456789abcdef'));
      const response = await register({ site_url: 'https://example.com', verify_token: TOKEN });

      expect(response.statusCode).toBe(422);
      expect(response.json()).toEqual({
        ok: false,
        error: 'verification_failed',
        reason: 'mismatch',
      });
      expect(rows()).toEqual([]);
    });

    it('refuses a site whose address redirects', async () => {
      setup(async () => ({
        ok: true,
        status: 301,
        location: 'https://www.example.com/',
        body: '',
      }));
      const response = await register({ site_url: 'http://example.com', verify_token: TOKEN });

      expect(response.statusCode).toBe(422);
      expect(response.json().reason).toBe('redirected');
      expect(rows()).toEqual([]);
    });

    it.each([
      [{ ok: false, reason: 'blocked_address' }, 'blocked_address'],
      [{ ok: false, reason: 'unreachable' }, 'unreachable'],
      [{ ok: false, reason: 'timeout' }, 'timeout'],
      [{ ok: true, status: 401, location: undefined, body: '' }, 'http_status'],
    ] as [SafeGetResult, string][])(
      'issues a local-mode key when the site cannot be reached (%j)',
      async (result, reason) => {
        setup(async () => result);
        const response = await register({
          site_url: 'http://staging.example',
          verify_token: TOKEN,
        });

        expect(response.statusCode).toBe(201);
        expect(response.json()).toMatchObject({ ok: true, local_mode: true, reason });
        expect(rows()).toMatchObject([{ verification: 'none', local_mode: 1, verified_at: null }]);
      },
    );

    it('gives a non-standard port local mode without fetching it', async () => {
      setup();
      const response = await register({
        site_url: 'https://example.com:8443',
        verify_token: TOKEN,
      });
      expect(response.json()).toMatchObject({ local_mode: true, reason: 'non_standard_port' });
      expect(fetched).toEqual([]);
    });

    it('gives each local install its own row, even on the same address', async () => {
      setup(async () => ({ ok: false, reason: 'blocked_address' }));
      await register({ site_url: 'http://localhost:8890', verify_token: TOKEN });
      await register({ site_url: 'http://localhost:8890', verify_token: TOKEN });
      expect(rows()).toHaveLength(2);
    });

    it.each([
      { site_url: 'ftp://example.com', verify_token: TOKEN },
      { site_url: 'https://user:pass@example.com', verify_token: TOKEN },
      { site_url: 'https://example.com/?p=1', verify_token: TOKEN },
      { site_url: 'not a url', verify_token: TOKEN },
      { site_url: 'https://example.com', verify_token: 'short' },
      { site_url: 'https://example.com', verify_token: `${TOKEN}!` },
      { verify_token: TOKEN },
    ])('rejects an invalid body without fetching anything (%j)', async (body) => {
      setup();
      const response = await register(body);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ ok: false, error: 'invalid_body' });
      expect(fetched).toEqual([]);
    });

    it('limits registrations to 10 per IP per hour', async () => {
      setup();
      for (let i = 0; i < 10; i += 1) {
        expect(
          (await register({ site_url: `https://site${i}.example`, verify_token: TOKEN }))
            .statusCode,
        ).toBe(201);
      }
      const blocked = await register({ site_url: 'https://site10.example', verify_token: TOKEN });
      expect(blocked.statusCode).toBe(429);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      expect(
        (await register({ site_url: 'https://other.example', verify_token: TOKEN }, '192.0.2.99'))
          .statusCode,
      ).toBe(201);
    });

    it('keeps one verified row per address at the database level', async () => {
      setup();
      await register({ site_url: 'https://example.com', verify_token: TOKEN });
      expect(() =>
        db.$client
          .prepare(
            "insert into sites (id, site_url, key_hash, verification, local_mode) values ('x', 'https://example.com', 'h', 'owner', 0)",
          )
          .run(),
      ).toThrow(/UNIQUE/);
    });

    it('never logs a malformed body', async () => {
      setup();
      const response = await app.inject({
        method: 'POST',
        url: '/v1/sites',
        headers: { 'content-type': 'application/json' },
        payload: `{"site_url": https://private-client.example, "verify_token": "${TOKEN}"`,
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ ok: false, error: 'invalid_body' });
      const text = logs.join('\n');
      expect(text).toContain('request rejected');
      expect(text).not.toContain('private-client');
      expect(text).not.toContain(TOKEN);
    });

    it('logs where our own failures happened, but not their message', async () => {
      setup();
      app.get('/boom', async () => {
        throw new Error('failed for https://private-client.example');
      });
      const response = await app.inject({ method: 'GET', url: '/boom' });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ ok: false, error: 'internal' });
      const line = logs.find((entry) => entry.includes('request failed'));
      expect(line).toContain('sites.test.ts');
      expect(line).not.toContain('private-client');
    });

    it('logs the outcome but never the address, token or key', async () => {
      setup();
      const key = (
        await register({ site_url: 'https://private-client.example', verify_token: TOKEN })
      ).json().site_key;
      const text = logs.join('\n');
      expect(text).toContain('site registered');
      expect(text).not.toContain('private-client');
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(key);
    });
  });

  describe('POST /v1/admin/sites', () => {
    const adminRegister = (body: Record<string, unknown>, password = PASSWORD) =>
      app.inject({
        method: 'POST',
        url: '/v1/admin/sites',
        headers: { authorization: basic(password) },
        payload: body,
      });

    it('registers a site without a challenge for the owner', async () => {
      setup();
      const response = await adminRegister({ site_url: 'https://www.example.org/blog/' });

      expect(response.statusCode).toBe(201);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toMatchObject({ ok: true, local_mode: false });
      expect(fetched).toEqual([]);
      expect(rows()).toMatchObject([
        { site_url: 'https://www.example.org/blog', verification: 'owner', local_mode: 0 },
      ]);
    });

    it('needs the admin password', async () => {
      setup();
      const response = await adminRegister({ site_url: 'https://example.org' }, 'wrong password!!');
      expect(response.statusCode).toBe(401);
      expect(rows()).toEqual([]);
    });

    it.each([
      'javascript:alert(1)',
      'http://localhost:8890',
      'http://localhost',
      'http://wp.localhost',
      'http://10.0.0.5',
      'http://[::1]',
      'https://example.org:8443',
    ])('refuses %s, which could never be fetched', async (siteUrl) => {
      setup();
      expect((await adminRegister({ site_url: siteUrl })).statusCode).toBe(400);
      expect(rows()).toEqual([]);
    });

    it('is absent when no admin password is configured', async () => {
      const config = loadConfig({
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        DATABASE_PATH: ':memory:',
      });
      db = openDb(config.DATABASE_PATH);
      app = buildApp({ config, db });
      const response = await app.inject({
        method: 'POST',
        url: '/v1/admin/sites',
        payload: { site_url: 'https://example.org' },
      });
      expect(response.statusCode).toBe(404);
    });
  });
});

describe('normaliseSiteUrl', () => {
  it.each([
    ['https://Example.COM', 'https://example.com'],
    ['https://example.com///', 'https://example.com'],
    ['http://example.com/wp', 'http://example.com/wp'],
    ['  https://example.com/wp/  ', 'https://example.com/wp'],
    ['https://bücher.example', 'https://xn--bcher-kva.example'],
    ['http://localhost:8890/', 'http://localhost:8890'],
  ])('%s → %s', (input, output) => {
    expect(normaliseSiteUrl(input)).toBe(output);
  });

  it.each(['https://example.com/#top', 'mailto:a@example.com', ''])('rejects %s', (input) => {
    expect(normaliseSiteUrl(input)).toBeNull();
  });
});
