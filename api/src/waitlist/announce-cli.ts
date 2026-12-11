import { loadConfig } from '../config.js';
import { openDb } from '../db/client.js';
import { createMailer } from '../notify/create-mailer.js';
import { announce, announcementMail } from './announcement.js';

/**
 * One-off: emails the waitlist that the plugin is live in the directory.
 * Without --send it only counts and prints the text. Never prints addresses.
 *
 *   node dist/waitlist/announce-cli.js                  # dry run
 *   node dist/waitlist/announce-cli.js --send           # send to everyone
 *   node dist/waitlist/announce-cli.js --send --offset=12   # resume after a failure
 */
const args = process.argv.slice(2);
const send = args.includes('--send');
const offsetArg = args.find((arg) => arg.startsWith('--offset='));
const offset = offsetArg ? Number(offsetArg.slice('--offset='.length)) : 0;
if (!Number.isInteger(offset) || offset < 0) {
  console.error('--offset must be a whole number, 0 or more');
  process.exit(2);
}

const config = loadConfig();
const db = openDb(config.DATABASE_PATH);
const mailer = createMailer(config);

if (!send) {
  const sample = announcementMail(config, 'recipient', 'TOKEN');
  console.log(
    `Subject: ${sample.subject}\n\n${sample.text.replace(/\S*TOKEN\S*/, '<unsubscribe link>')}\n`,
  );
}

let result;
try {
  result = await announce(db, mailer, config, { send, offset, delayMs: 700 }, (done, total) => {
    console.log(`sent ${done}/${total}`);
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
} finally {
  db.$client.close();
}

console.log(
  send
    ? `Done: ${result.sent} sent in this run, ${result.total} on the list, ${result.withoutToken} skipped without an unsubscribe token.`
    : `Dry run: ${result.total} would receive it, ${result.withoutToken} skipped without an unsubscribe token. Nothing was sent. Add --send to send.`,
);
if (result.failedAt !== undefined) {
  console.error(
    `Stopped at recipient ${result.failedAt}. Run again with --offset=${result.failedAt} to resume.`,
  );
  process.exit(1);
}
