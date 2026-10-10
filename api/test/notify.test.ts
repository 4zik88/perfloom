import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDb, type Db } from '../src/db/client.js';
import { createResendMailer, type Mail, type Mailer } from '../src/notify/mailer.js';
import { msUntilNextDigest, sendDigestIfDue } from '../src/notify/digest.js';
import { waitlistCsv } from '../src/waitlist/export.js';

const ORIGIN = 'https://perfloom.com';
const PASSWORD = 'correct-horse-battery-staple';

/** Collects mails instead of sending them; can be told to fail. */
const fakeMailer = (fail = false) => {
  const sent: Mail[] = [];
  const mailer: Mailer = {
    enabled: true,
    async send(mail) {
      if (fail) throw new Error('Resend answered 500');
      sent.push(mail);
    },
  };
  return { mailer, sent };
};

describe('signup notifications and export', () => {
  let app: FastifyInstance;
  let db: Db;
  let logs: string[];

  const setup = (mailer: Mailer, env: Record<string, string> = {}) => {
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      DATABASE_PATH: ':memory:',
      ADMIN_PASSWORD: PASSWORD,
      ...env,
    });
    db = openDb(config.DATABASE_PATH);
    logs = [];
    app = buildApp({
      config,
      db,
      mailer,
      logStream: { write: (line: string) => void logs.push(line) },
    });
  };

  const signup = (body: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/v1/waitlist', headers: { origin: ORIGIN }, payload: body });

  /** Lets fire-and-forget notifications settle. */
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  const basic = (password: string) =>
    `Basic ${Buffer.from(`admin:${password}`).toString('base64')}`;

  afterEach(async () => {
    await app.close();
    if (db.$client.open) db.$client.close();
  });

  it('emails each new signup once, with the reply going to the person who signed up', async () => {
    const { mailer, sent } = fakeMailer();
    setup(mailer);

    await signup({ email: 'Anna@Agency.example', interest: 'agency', sites_bucket: '21-100' });
    await signup({ email: 'anna@agency.example', interest: 'agency', sites_bucket: '21-100' });
    await signup({ email: 'bot@spam.example', interest: 'plugin', hp_ref: 'x' });
    await signup({ email: 'ann@example.com', interest: 'plugin' });
    await settle();

    expect(sent.map((mail) => mail.subject)).toEqual([
      'New agency signup (21-100 sites)',
      'New early-access signup',
    ]);
    expect(sent[0]?.replyTo).toBe('anna@agency.example');
    expect(sent[0]?.text).toContain('anna@agency.example');
  });

  it('still accepts the signup when the email fails, and logs the failure without the address', async () => {
    const { mailer } = fakeMailer(true);
    setup(mailer);

    const response = await signup({ email: 'secret-person@example.com', interest: 'plugin' });
    await settle();

    expect(response.statusCode).toBe(202);
    expect(db.$client.prepare('select count(*) as n from waitlist').get()).toEqual({ n: 1 });
    const output = logs.join('\n');
    expect(output).toContain('signup notification failed');
    expect(output).not.toContain('secret-person');
  });

  it('caps signup emails at 20 an hour so a flood cannot use up the mail quota', async () => {
    const { mailer, sent } = fakeMailer();
    setup(mailer);
    for (let i = 0; i < 21; i++) {
      // Different addresses per request get past the per-IP limit only in this test.
      await app.inject({
        method: 'POST',
        url: '/v1/waitlist',
        headers: { origin: ORIGIN },
        remoteAddress: `198.51.100.${i}`,
        payload: { email: `p${i}@example.com`, interest: 'plugin' },
      });
    }
    await settle();

    expect(sent).toHaveLength(20);
    expect(db.$client.prepare('select count(*) as n from waitlist').get()).toEqual({ n: 21 });
    expect(logs.join('\n')).toContain('signup notification suppressed');
  });

  it('answers the signup without waiting for a slow mail service', async () => {
    const hanging: Mailer = { enabled: true, send: () => new Promise(() => {}) };
    setup(hanging);

    const response = await signup({ email: 'ann@example.com', interest: 'plugin' });

    expect(response.statusCode).toBe(202);
  });

  describe('GET /v1/admin/waitlist.csv', () => {
    it('rejects malformed credentials and accepts the scheme in any case', async () => {
      setup(fakeMailer().mailer);
      const get = (authorization: string) =>
        app.inject({ method: 'GET', url: '/v1/admin/waitlist.csv', headers: { authorization } });

      expect(
        (await get(`Basic ${Buffer.from('no-colon-here').toString('base64')}`)).statusCode,
      ).toBe(401);
      expect((await get(`Bearer ${PASSWORD}`)).statusCode).toBe(401);
      expect((await get('Basic %%%not-base64%%%')).statusCode).toBe(401);
      expect(
        (await get(`basic ${Buffer.from(`x:${PASSWORD}`).toString('base64')}`)).statusCode,
      ).toBe(200);
      expect(logs.join('\n')).toContain('waitlist exported');
    });

    it('asks for a password, rejects a wrong one and returns the CSV for the right one', async () => {
      setup(fakeMailer().mailer);
      await signup({ email: 'ann@example.com', interest: 'plugin' });

      const none = await app.inject({ method: 'GET', url: '/v1/admin/waitlist.csv' });
      const wrong = await app.inject({
        method: 'GET',
        url: '/v1/admin/waitlist.csv',
        headers: { authorization: basic('wrong-password-here') },
      });
      const right = await app.inject({
        method: 'GET',
        url: '/v1/admin/waitlist.csv',
        headers: { authorization: basic(PASSWORD) },
      });

      expect(none.statusCode).toBe(401);
      expect(none.headers['www-authenticate']).toContain('Basic');
      expect(wrong.statusCode).toBe(401);
      expect(right.statusCode).toBe(200);
      expect(right.headers['content-type']).toContain('text/csv');
      expect(right.headers['content-disposition']).toMatch(
        /attachment; filename="perfloom-waitlist-\d{4}-\d{2}-\d{2}\.csv"/,
      );
      expect(right.headers['cache-control']).toBe('no-store');
      expect(right.body.split('\n')[0]).toBe('email,interest,sites_bucket,source,created_at');
      expect(right.body).toContain('ann@example.com,plugin,,landing,');
    });

    it('does not exist when no admin password is configured', async () => {
      setup(fakeMailer().mailer, { ADMIN_PASSWORD: '' });
      const response = await app.inject({
        method: 'GET',
        url: '/v1/admin/waitlist.csv',
        headers: { authorization: basic(PASSWORD) },
      });

      expect(response.statusCode).toBe(404);
    });

    it('locks out an address after 10 wrong passwords in 10 minutes', async () => {
      setup(fakeMailer().mailer);
      const attempt = (password: string) =>
        app.inject({
          method: 'GET',
          url: '/v1/admin/waitlist.csv',
          headers: { authorization: basic(password) },
        });
      for (let i = 0; i < 10; i++)
        expect((await attempt(`guess-number-${i}`)).statusCode).toBe(401);

      expect((await attempt('guess-number-10')).statusCode).toBe(429);
      expect((await attempt(PASSWORD)).statusCode).toBe(429);
    });
  });
});

describe('waitlistCsv', () => {
  it('quotes separators and neutralises spreadsheet formulas', () => {
    const db = openDb(':memory:');
    db.$client
      .prepare(
        "insert into waitlist (id, email, interest, sites_bucket, source) values (?, ?, 'plugin', null, ?)",
      )
      .run('1', '=hyperlink("x")@example.com', 'a,b');

    const [, row] = waitlistCsv(db).split('\n');

    expect(row).toMatch(/^"'=hyperlink\(""x""\)@example.com",plugin,,"a,b",/);
    db.$client.close();
  });
});

describe('sendDigestIfDue', () => {
  const seeded = () => {
    const db = openDb(':memory:');
    const insert = db.$client.prepare(
      'insert into waitlist (id, email, interest, sites_bucket, created_at) values (?, ?, ?, ?, ?)',
    );
    insert.run('1', 'old@example.com', 'plugin', null, '2026-10-01T09:00:00.000Z');
    insert.run('2', 'new@agency.example', 'agency', '5-20', '2026-10-13T20:00:00.000Z');
    return db;
  };

  it('sends counts and the full list as a CSV when there were new signups in the last 24 hours', async () => {
    const db = seeded();
    const { mailer, sent } = fakeMailer();

    const result = await sendDigestIfDue(db, mailer, new Date('2026-10-14T06:00:00.000Z'));

    expect(result).toBe('sent');
    expect(sent[0]?.subject).toBe('Perfloom waitlist: 1 new, 2 total');
    expect(sent[0]?.text).toContain('Agency: 1');
    expect(sent[0]?.attachments?.[0]?.filename).toBe('perfloom-waitlist-2026-10-14.csv');
    expect(sent[0]?.attachments?.[0]?.content).toContain('new@agency.example');
    db.$client.close();
  });

  it('skips quiet days but still sends the weekly copy on Mondays', async () => {
    const db = seeded();
    const { mailer, sent } = fakeMailer();

    expect(await sendDigestIfDue(db, mailer, new Date('2026-10-16T06:00:00.000Z'))).toBe('skipped');
    expect(await sendDigestIfDue(db, mailer, new Date('2026-10-19T06:00:00.000Z'))).toBe('sent');
    expect(sent[0]?.subject).toBe('Perfloom waitlist: 0 new, 2 total');
    db.$client.close();
  });

  it('does nothing when email is not configured', async () => {
    const db = seeded();
    const disabled: Mailer = {
      enabled: false,
      async send() {
        throw new Error('should not be called');
      },
    };

    expect(await sendDigestIfDue(db, disabled, new Date('2026-10-14T06:00:00.000Z'))).toBe(
      'skipped',
    );
    db.$client.close();
  });
});

describe('createResendMailer', () => {
  it('posts the mail to Resend with the CSV base64-encoded', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const mailer = createResendMailer({
      apiKey: 're_test_key',
      from: 'Perfloom <notify@perfloom.com>',
      to: 'hello@perfloom.com',
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), init: init ?? {} });
        return new Response('{"id":"x"}', { status: 200 });
      },
    });

    await mailer.send({
      subject: 'Hi',
      text: 'Body',
      replyTo: 'ann@example.com',
      attachments: [{ filename: 'a.csv', content: 'email\nann@example.com' }],
    });

    expect(calls[0]?.url).toBe('https://api.resend.com/emails');
    expect(new Headers(calls[0]?.init.headers).get('authorization')).toBe('Bearer re_test_key');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      from: 'Perfloom <notify@perfloom.com>',
      to: ['hello@perfloom.com'],
      subject: 'Hi',
      text: 'Body',
      reply_to: 'ann@example.com',
      attachments: [
        { filename: 'a.csv', content: Buffer.from('email\nann@example.com').toString('base64') },
      ],
    });
  });

  it('throws on an error status without echoing the response body', async () => {
    const mailer = createResendMailer({
      apiKey: 're_test_key',
      from: 'a@perfloom.com',
      to: 'b@perfloom.com',
      fetchImpl: async () => new Response('{"message":"secret detail"}', { status: 422 }),
    });

    await expect(mailer.send({ subject: 's', text: 't' })).rejects.toThrow(/^Resend answered 422$/);
  });
});

describe('msUntilNextDigest', () => {
  it('waits until the next 06:00 UTC', () => {
    expect(msUntilNextDigest(new Date('2026-10-14T05:00:00.000Z'))).toBe(60 * 60 * 1000);
    expect(msUntilNextDigest(new Date('2026-10-14T06:00:00.000Z'))).toBe(24 * 60 * 60 * 1000);
    expect(msUntilNextDigest(new Date('2026-10-14T23:00:00.000Z'))).toBe(7 * 60 * 60 * 1000);
  });
});

describe('admin and mail configuration', () => {
  it('rejects a short admin password and treats empty values as unset', () => {
    expect(() => loadConfig({ ADMIN_PASSWORD: 'short' })).toThrow(/at least 16 characters/);
    const config = loadConfig({ ADMIN_PASSWORD: '', RESEND_API_KEY: '' });
    expect(config.ADMIN_PASSWORD).toBeUndefined();
    expect(config.RESEND_API_KEY).toBeUndefined();
  });
});
