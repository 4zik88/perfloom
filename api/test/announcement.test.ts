import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/client.js';
import type { Mail, Mailer } from '../src/notify/mailer.js';
import {
  announce,
  announcementMail,
  announcementRecipients,
} from '../src/waitlist/announcement.js';

const config = loadConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:' });

const setup = () => {
  const db = openDb(':memory:');
  const add = (
    email: string,
    interest: 'plugin' | 'agency',
    token: string | null,
    createdAt: string,
  ) =>
    db.$client
      .prepare(
        'insert into waitlist (id, email, interest, source, unsubscribe_token, created_at) values (?, ?, ?, ?, ?, ?)',
      )
      .run(`${email}-${interest}`, email, interest, 'landing', token, createdAt);
  return { db, add };
};

const recordingMailer = (failOn?: string): { mailer: Mailer; sent: Mail[] } => {
  const sent: Mail[] = [];
  return {
    sent,
    mailer: {
      enabled: true,
      async send(mail) {
        if (mail.to === failOn) throw new Error('rate limited');
        sent.push(mail);
      },
    },
  };
};

const options = { send: true, offset: 0, delayMs: 0 };

describe('release announcement', () => {
  it('links the directory page and carries a one-click unsubscribe link', () => {
    const mail = announcementMail(config, 'ann@example.com', 'abc');
    expect(mail.to).toBe('ann@example.com');
    expect(mail.text).toContain('https://wordpress.org/plugins/perfloom/');
    expect(mail.text).toContain('/v1/unsubscribe?t=abc');
    expect(mail.headers?.['List-Unsubscribe']).toContain('/v1/unsubscribe?t=abc');
    expect(mail.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });

  it('lists each address once, oldest first, and leaves out rows without an unsubscribe token', () => {
    const { db, add } = setup();
    add('b@example.com', 'plugin', 'tb', '2026-11-02T00:00:00Z');
    add('a@example.com', 'plugin', 'ta', '2026-11-01T00:00:00Z');
    add('a@example.com', 'agency', 'ta2', '2026-11-03T00:00:00Z');
    add('old@example.com', 'plugin', null, '2026-10-01T00:00:00Z');

    const { recipients, withoutToken } = announcementRecipients(db);

    expect(recipients.map((r) => r.email)).toEqual(['a@example.com', 'b@example.com']);
    expect(withoutToken).toBe(1);
  });

  it('sends nothing without --send, only counts', async () => {
    const { db, add } = setup();
    add('a@example.com', 'plugin', 'ta', '2026-11-01T00:00:00Z');
    const { mailer, sent } = recordingMailer();

    const result = await announce(db, mailer, config, { ...options, send: false });

    expect(result).toMatchObject({ total: 1, sent: 0 });
    expect(sent).toEqual([]);
  });

  it('refuses to send when no mail service is configured', async () => {
    const { db } = setup();
    await expect(
      announce(db, { enabled: false, async send() {} }, config, options),
    ).rejects.toThrow('RESEND_API_KEY');
  });

  it('stops at the first failure and resumes from its index', async () => {
    const { db, add } = setup();
    add('a@example.com', 'plugin', 'ta', '2026-11-01T00:00:00Z');
    add('b@example.com', 'plugin', 'tb', '2026-11-02T00:00:00Z');
    add('c@example.com', 'plugin', 'tc', '2026-11-03T00:00:00Z');
    const first = recordingMailer('b@example.com');

    const failed = await announce(db, first.mailer, config, options);

    expect(failed).toMatchObject({ total: 3, sent: 1, failedAt: 1 });
    expect(first.sent.map((m) => m.to)).toEqual(['a@example.com']);

    const second = recordingMailer();
    const resumed = await announce(db, second.mailer, config, { ...options, offset: 1 });

    expect(resumed.failedAt).toBeUndefined();
    expect(second.sent.map((m) => m.to)).toEqual(['b@example.com', 'c@example.com']);
  });
});
