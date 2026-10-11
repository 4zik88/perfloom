import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createAuditJobHandler } from './audits/process.js';
import { openDb } from './db/client.js';
import { createWorker } from './jobs/worker.js';
import { createMailer } from './notify/create-mailer.js';
import { createPsiClient } from './psi/client.js';
import { createPsiProcessor, noPsiProcessor } from './psi/processor.js';
import { scheduleDailyDigest } from './notify/digest.js';

const config = loadConfig();
const db = openDb(config.DATABASE_PATH);
const mailer = createMailer(config);
// The callback runs only on requests, after `worker` below exists.
const app = buildApp({ config, db, mailer, onJobQueued: () => worker.poke() });
const worker = createWorker({
  db,
  log: app.log,
  handlers: {
    audit: createAuditJobHandler(
      db,
      config.PSI_API_KEY === undefined
        ? noPsiProcessor
        : createPsiProcessor({ db, fetchPsi: createPsiClient({ key: config.PSI_API_KEY, db }) }),
    ),
  },
  // Two strategies, each up to 60 s plus one retry: worst case about 4 minutes.
  jobTimeoutMs: 5 * 60_000,
});
scheduleDailyDigest(app, db, mailer);

if (config.PSI_API_KEY === undefined) {
  app.log.warn('PSI_API_KEY is not set: audits finish without PageSpeed metrics');
}
if (config.NODE_ENV === 'production' && config.TRUST_PROXY_HOPS === 0) {
  app.log.warn('TRUST_PROXY_HOPS is 0: behind a proxy every visitor shares one rate limit');
}

let shuttingDown = false;
const shutdown = async (signal: string): Promise<void> => {
  shuttingDown = true;
  app.log.info({ signal }, 'shutting down');
  let exitCode = 0;
  try {
    // Jobs still running after the worker's grace period are aborted and their
    // outcome is dropped when the database closes; their lease runs out and the
    // next process retries them (ARCHITECTURE.md §2.2).
    await worker.stop();
    await app.close();
  } catch (error) {
    app.log.error({ err: error }, 'error during shutdown');
    exitCode = 1;
  } finally {
    db.$client.close();
    process.exit(exitCode);
  }
};
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ host: config.HOST, port: config.PORT });
  // A signal during start-up must not start the worker after shutdown began.
  if (!shuttingDown) worker.start();
} catch (error) {
  app.log.fatal({ err: error }, 'failed to start');
  process.exit(1);
}
