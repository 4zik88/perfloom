import type { Config } from '../config.js';
import { createResendMailer, disabledMailer, type Mailer } from './mailer.js';

/** Resend when an API key is configured, otherwise a mailer that sends nothing. */
export function createMailer(config: Config): Mailer {
  return config.RESEND_API_KEY
    ? createResendMailer({
        apiKey: config.RESEND_API_KEY,
        from: config.NOTIFY_FROM,
        to: config.NOTIFY_TO,
      })
    : disabledMailer;
}
