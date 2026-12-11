import { asc, isNotNull } from 'drizzle-orm';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { waitlist } from '../db/schema.js';
import type { Mail, Mailer } from '../notify/mailer.js';
import { unsubscribeUrl } from '../routes/landing.js';

const DIRECTORY_URL = 'https://wordpress.org/plugins/perfloom/';

/** The one email sent to the waitlist when the plugin goes live in the directory. */
export const announcementMail = (config: Config, email: string, token: string): Mail => {
  const link = unsubscribeUrl(config, token);
  return {
    to: email,
    from: config.WELCOME_FROM,
    replyTo: config.NOTIFY_TO,
    subject: 'Perfloom is live on WordPress.org',
    text: [
      'Hi,',
      '',
      'You signed up for early access to Perfloom, so you are the first to hear: the free plugin is now in the WordPress.org plugin directory.',
      '',
      'Perfloom reads your theme, page builder, cache plugin and its settings, then turns PageSpeed findings into steps for those exact tools.',
      '',
      `Install: Plugins > Add New > search "Perfloom", or ${DIRECTORY_URL}`,
      '',
      'It is free for every site, with no paid version. If it saves you time, there is a voluntary donate link on the plugin page.',
      '',
      'One request: after your first audit, tell me what was wrong or missing. Just reply to this email. The first stacks I add to the knowledge base will be the ones people ask for.',
      '',
      'Viacheslav',
      'Perfloom, https://perfloom.com',
      '',
      '--',
      'You get this because this address was entered at perfloom.com.',
      `Not you, or changed your mind? Unsubscribe and delete your signup: ${link}`,
    ].join('\n'),
    headers: {
      'List-Unsubscribe': `<${link}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
};

export interface Recipient {
  email: string;
  token: string;
}

/**
 * Everyone on the waitlist once, oldest signup first. An address on both lists
 * gets one email (unsubscribing removes it from both). Rows without an
 * unsubscribe token are left out: a mail without a working unsubscribe link is
 * never sent.
 */
export function announcementRecipients(db: Db): { recipients: Recipient[]; withoutToken: number } {
  const rows = db.select().from(waitlist).orderBy(asc(waitlist.createdAt)).all();
  const withToken = db
    .select({ email: waitlist.email })
    .from(waitlist)
    .where(isNotNull(waitlist.unsubscribeToken))
    .all();
  const tokenless = new Set(rows.map((row) => row.email));
  for (const row of withToken) tokenless.delete(row.email);

  const seen = new Set<string>();
  const recipients: Recipient[] = [];
  for (const row of rows) {
    if (row.unsubscribeToken === null || seen.has(row.email)) continue;
    seen.add(row.email);
    recipients.push({ email: row.email, token: row.unsubscribeToken });
  }
  return { recipients, withoutToken: tokenless.size };
}

export interface AnnounceOptions {
  /** False: count only, nothing is sent. */
  send: boolean;
  /** Skip this many recipients, to resume after a failure. */
  offset: number;
  /** Pause between mails, under the mail service's rate limit. */
  delayMs: number;
}

export interface AnnounceResult {
  total: number;
  withoutToken: number;
  /** Mails sent in this run. */
  sent: number;
  /** Index (in the full list) of the mail that failed, when one did. */
  failedAt?: number;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Sends the announcement one by one; stops at the first failure so it can be resumed with `offset`. */
export async function announce(
  db: Db,
  mailer: Mailer,
  config: Config,
  options: AnnounceOptions,
  progress: (index: number, total: number) => void = () => {},
): Promise<AnnounceResult> {
  const { recipients, withoutToken } = announcementRecipients(db);
  const result: AnnounceResult = { total: recipients.length, withoutToken, sent: 0 };
  if (!options.send) return result;
  if (!mailer.enabled) throw new Error('RESEND_API_KEY is not set: nothing can be sent');

  for (let index = options.offset; index < recipients.length; index += 1) {
    const recipient = recipients[index];
    if (!recipient) break;
    try {
      await mailer.send(announcementMail(config, recipient.email, recipient.token));
    } catch {
      result.failedAt = index;
      return result;
    }
    result.sent += 1;
    progress(index + 1, recipients.length);
    await pause(options.delayMs);
  }
  return result;
}
