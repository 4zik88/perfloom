import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDb, type Db } from '../src/db/client.js';
import { createRateLimiter, rateLimitKey } from '../src/http/rate-limit.js';

const ORIGIN = 'https://perfloom.dev';

describe('landing routes', () => {
  let app: FastifyInstance;
  let db: Db;
  let logs: string[];

  const setup = (env: Record<string, string> = {}) => {
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      DATABASE_PATH: ':memory:',
      LANDING_ORIGINS: `${ORIGIN}, http://localhost:8080`,
      ...env,
    });
    db = openDb(config.DATABASE_PATH);
    logs = [];
    app = buildApp({
      config,
      db,
      logStream: { write: (line: string) => void logs.push(line) },
    });
  };

  const signup = (body: Record<string, unknown>, ip = '203.0.113.7') =>
    app.inject({
      method: 'POST',
      url: '/v1/waitlist',
      headers: { origin: ORIGIN },
      remoteAddress: ip,
      payload: body,
    });

  const rows = () =>
    db.$client
      .prepare('select email, interest, sites_bucket, source from waitlist order by email')
      .all();

  afterEach(async () => {
    await app.close();
    if (db.$client.open) db.$client.close();
  });

  describe('POST /v1/waitlist', () => {
    it('stores an early-access signup, lower-casing the email', async () => {
      setup();
      const response = await signup({ email: ' Ann@Example.COM ', interest: 'plugin' });

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual({ ok: true });
      expect(rows()).toEqual([
        { email: 'ann@example.com', interest: 'plugin', sites_bucket: null, source: 'landing' },
      ]);
    });

    it('stores an agency signup with its site-count bucket', async () => {
      setup();
      const response = await signup({
        email: 'ops@agency.example',
        interest: 'agency',
        sites_bucket: '21-100',
      });

      expect(response.statusCode).toBe(202);
      expect(rows()).toEqual([
        {
          email: 'ops@agency.example',
          interest: 'agency',
          sites_bucket: '21-100',
          source: 'landing',
        },
      ]);
    });

    it('requires the site-count bucket for agency signups', async () => {
      setup();
      const response = await signup({ email: 'ops@agency.example', interest: 'agency' });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ ok: false, error: 'invalid', fields: ['sites_bucket'] });
      expect(rows()).toEqual([]);
    });

    it('rejects malformed input and names only the fields', async () => {
      setup();
      const response = await signup({ email: 'not-an-email', interest: 'reseller' });

      expect(response.statusCode).toBe(400);
      expect(response.json().fields).toEqual(['email', 'interest']);
    });

    it('accepts but discards honeypot submissions', async () => {
      setup();
      const response = await signup({
        email: 'bot@spam.example',
        interest: 'plugin',
        hp_ref: 'http://spam.example',
      });

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual({ ok: true });
      expect(rows()).toEqual([]);
    });

    it('answers a repeat signup like a new one and keeps one row', async () => {
      setup();
      await signup({ email: 'ann@example.com', interest: 'plugin' });
      const again = await signup({ email: 'ANN@example.com', interest: 'plugin' });

      expect(again.statusCode).toBe(202);
      expect(again.json()).toEqual({ ok: true });
      expect(rows()).toHaveLength(1);
    });

    it('limits each IP to 5 submissions per 10 minutes', async () => {
      setup();
      for (let i = 0; i < 5; i++) {
        expect((await signup({ email: `a${i}@example.com`, interest: 'plugin' })).statusCode).toBe(
          202,
        );
      }
      const limited = await signup({ email: 'a5@example.com', interest: 'plugin' });
      const otherIp = await signup({ email: 'b@example.com', interest: 'plugin' }, '198.51.100.9');

      expect(limited.statusCode).toBe(429);
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      expect(otherIp.statusCode).toBe(202);
    });

    it('never writes the email or the client IP into the logs', async () => {
      setup();
      await signup({ email: 'secret-person@example.com', interest: 'plugin' });
      await signup({ email: 'secret-bot@example.com', interest: 'plugin', hp_ref: 'x' });

      const output = logs.join('\n');
      expect(output).toContain('waitlist signup');
      expect(output).not.toContain('secret-');
      expect(output).not.toContain('203.0.113.7');
    });

    it('stores no site-count bucket for early-access signups', async () => {
      setup();
      await signup({ email: 'ann@example.com', interest: 'plugin', sites_bucket: '5-20' });

      expect(rows()).toEqual([
        { email: 'ann@example.com', interest: 'plugin', sites_bucket: null, source: 'landing' },
      ]);
    });

    it('names the body when it is not an object', async () => {
      setup();
      const response = await app.inject({
        method: 'POST',
        url: '/v1/waitlist',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        payload: '"just a string"',
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().fields).toEqual(['body']);
    });

    it('limits by the address the trusted proxy saw, not a spoofed X-Forwarded-For', async () => {
      setup({ TRUST_PROXY_HOPS: '1' });
      const viaProxy = (spoofed: string, email: string) =>
        app.inject({
          method: 'POST',
          url: '/v1/waitlist',
          headers: { origin: ORIGIN, 'x-forwarded-for': `${spoofed}, 198.51.100.20` },
          remoteAddress: '10.0.0.2',
          payload: { email, interest: 'plugin' },
        });

      for (let i = 0; i < 5; i++) {
        expect((await viaProxy(`192.0.2.${i}`, `s${i}@example.com`)).statusCode).toBe(202);
      }
      expect((await viaProxy('192.0.2.99', 's9@example.com')).statusCode).toBe(429);

      const otherClient = await app.inject({
        method: 'POST',
        url: '/v1/waitlist',
        headers: { origin: ORIGIN, 'x-forwarded-for': '198.51.100.21' },
        remoteAddress: '10.0.0.2',
        payload: { email: 'other@example.com', interest: 'plugin' },
      });
      expect(otherClient.statusCode).toBe(202);
    });
  });

  describe('CORS', () => {
    it('keeps CORS headers on errors the framework produces', async () => {
      setup();
      const tooLarge = await app.inject({
        method: 'POST',
        url: '/v1/waitlist',
        headers: { origin: ORIGIN },
        payload: { email: 'ann@example.com', interest: 'plugin', source: 'x'.repeat(5000) },
      });

      expect(tooLarge.statusCode).toBe(413);
      expect(tooLarge.headers['access-control-allow-origin']).toBe(ORIGIN);
    });

    it('keeps CORS headers on rate-limited responses', async () => {
      setup();
      for (let i = 0; i < 5; i++) await signup({ email: `a${i}@example.com`, interest: 'plugin' });
      const limited = await signup({ email: 'a5@example.com', interest: 'plugin' });

      expect(limited.statusCode).toBe(429);
      expect(limited.headers['access-control-allow-origin']).toBe(ORIGIN);
    });

    it('allows the landing origins, including the preflight', async () => {
      setup();
      const preflight = await app.inject({
        method: 'OPTIONS',
        url: '/v1/waitlist',
        headers: { origin: 'http://localhost:8080', 'access-control-request-method': 'POST' },
      });

      expect(preflight.statusCode).toBe(204);
      expect(preflight.headers['access-control-allow-origin']).toBe('http://localhost:8080');
      expect(preflight.headers['access-control-allow-methods']).toBe('POST');
      expect(preflight.headers['access-control-allow-headers']).toBe('content-type');
      expect(preflight.headers.vary).toBe('Origin');

      const post = await signup({ email: 'ann@example.com', interest: 'plugin' });
      expect(post.headers['access-control-allow-origin']).toBe(ORIGIN);
    });

    it('sends no CORS headers to other origins', async () => {
      setup();
      const preflight = await app.inject({
        method: 'OPTIONS',
        url: '/v1/waitlist',
        headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
      });
      const post = await app.inject({
        method: 'POST',
        url: '/v1/waitlist',
        headers: { origin: 'https://evil.example' },
        payload: { email: 'ann@example.com', interest: 'plugin' },
      });

      expect(preflight.statusCode).toBe(204);
      expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
      expect(post.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('POST /v1/landing/events', () => {
    it('counts views and button clicks per day, anonymously', async () => {
      setup();
      for (const event of ['view', 'view', 'cta_agency', 'cta_plugin', 'view']) {
        const response = await app.inject({
          method: 'POST',
          url: '/v1/landing/events',
          headers: { origin: ORIGIN },
          payload: { event },
        });
        expect(response.statusCode).toBe(204);
      }

      const counts = db.$client
        .prepare('select event, count from landing_events order by event')
        .all();
      expect(counts).toEqual([
        { event: 'cta_agency', count: 1 },
        { event: 'cta_plugin', count: 1 },
        { event: 'view', count: 3 },
      ]);
      const columns = db.$client
        .prepare("select name from pragma_table_info('landing_events')")
        .all();
      expect(columns).toEqual([{ name: 'day' }, { name: 'event' }, { name: 'count' }]);
    });

    it('limits each IP to 120 events per 10 minutes', async () => {
      setup();
      const event = () =>
        app.inject({
          method: 'POST',
          url: '/v1/landing/events',
          headers: { origin: ORIGIN },
          payload: { event: 'view' },
        });
      for (let i = 0; i < 120; i++) await event();

      expect((await event()).statusCode).toBe(429);
    });

    it('rejects unknown events', async () => {
      setup();
      const response = await app.inject({
        method: 'POST',
        url: '/v1/landing/events',
        headers: { origin: ORIGIN },
        payload: { event: 'purchase' },
      });

      expect(response.statusCode).toBe(400);
    });
  });
});

describe('rateLimitKey', () => {
  it('keys IPv4 by address and IPv6 by its /64 network', () => {
    expect(rateLimitKey('203.0.113.7')).toBe('203.0.113.7');
    expect(rateLimitKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(rateLimitKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(rateLimitKey('2001:db8:1:2:bbbb:cccc:dddd:eeee')).toBe('2001:db8:1:2::/64');
    expect(rateLimitKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
  });
});

describe('createRateLimiter', () => {
  it('allows the limit within the window, then reopens after it', () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => now });

    expect(limiter.hit('a').allowed).toBe(true);
    expect(limiter.hit('a').allowed).toBe(true);
    const blocked = limiter.hit('a');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(1);

    now = 1001;
    expect(limiter.hit('a').allowed).toBe(true);
  });

  it('evicts the least recently used keys beyond maxKeys within one window', () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, maxKeys: 10, now: () => 0 });
    for (let i = 0; i < 50; i++) limiter.hit(`ip-${i}`);

    expect(limiter.size()).toBe(10);
    expect(limiter.hit('ip-49').allowed).toBe(false);
    expect(limiter.hit('ip-0').allowed).toBe(true);
  });

  it('forgets idle keys so memory stays bounded', () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => now });
    for (let i = 0; i < 100; i++) limiter.hit(`ip-${i}`);

    now = 5000;
    limiter.hit('fresh');

    expect(limiter.size()).toBe(1);
  });
});
