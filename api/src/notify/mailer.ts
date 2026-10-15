export interface MailAttachment {
  filename: string;
  /** UTF-8 text content; encoded for transport by the mailer. */
  content: string;
}

export interface Mail {
  subject: string;
  text: string;
  /** Recipient; the owner when unset. */
  to?: string;
  /** Sender; the configured notification sender when unset. */
  from?: string;
  replyTo?: string;
  headers?: Record<string, string>;
  attachments?: MailAttachment[];
}

export interface Mailer {
  /** False when no mail service is configured; callers skip sending. */
  readonly enabled: boolean;
  send(mail: Mail): Promise<void>;
}

/** Used when RESEND_API_KEY is not set: nothing is sent. */
export const disabledMailer: Mailer = {
  enabled: false,
  async send() {},
};

export interface ResendMailerOptions {
  apiKey: string;
  from: string;
  to: string;
  fetchImpl?: typeof fetch;
}

/**
 * Sends mail through Resend's HTTP API, to the owner unless the mail names
 * another recipient. Errors carry only the
 * status code, so a response body can never leak into the logs.
 */
export function createResendMailer({
  apiKey,
  from,
  to,
  fetchImpl = fetch,
}: ResendMailerOptions): Mailer {
  return {
    enabled: true,
    async send(mail) {
      const response = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: mail.from ?? from,
          to: [mail.to ?? to],
          subject: mail.subject,
          text: mail.text,
          ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
          ...(mail.headers ? { headers: mail.headers } : {}),
          ...(mail.attachments
            ? {
                attachments: mail.attachments.map((attachment) => ({
                  filename: attachment.filename,
                  content: Buffer.from(attachment.content).toString('base64'),
                })),
              }
            : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Resend answered ${response.status}`);
    },
  };
}
