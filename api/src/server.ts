import { withAdvice } from './advice/processor.js';
import { loadKnowledge } from './advice/knowledge.js';
import { buildApp } from './app.js';
import { scheduleNightlyBackup } from './backup/backup.js';
import { loadConfig } from './config.js';
import { createAuditJobHandler } from './audits/process.js';
import { openDb } from './db/client.js';
import { createWorker } from './jobs/worker.js';
import { createProviders } from './llm/providers.js';
import { createMailer } from './notify/create-mailer.js';
import { createPsiClient } from './psi/client.js';
import { createPsiProcessor, noPsiProcessor } from './psi/processor.js';
import { scheduleDailyDigest } from './notify/digest.js';

const config = loadConfig();
// Throws on any broken rule, so a bad knowledge-base change never reaches production.
const knowledge = loadKnowledge();
const db = openDb(config.DATABASE_PATH);
const mailer = createMailer(config);
// The callback runs only on requests, after `worker` below exists.
const app = buildApp({ config, db, mailer, onJobQueued: () => worker.poke() });
const providers = createProviders(config);
const worker = createWorker({
  db,
  log: app.log,
  handlers: {
    audit: createAuditJobHandler(
      db,
      withAdvice(
        config.PSI_API_KEY === undefined
          ? noPsiProcessor
          : createPsiProcessor({ db, fetchPsi: createPsiClient({ key: config.PSI_API_KEY, db }) }),
        { kb: knowledge, db, providers, log: app.log },
      ),
    ),
  },
  // PageSpeed: two strategies, each up to 60 s plus one retry, about 4 minutes at
  // worst; the advice step adds at most 90 s.
  jobTimeoutMs: 7 * 60_000,
});
scheduleDailyDigest(app, db, mailer);
scheduleNightlyBackup(app, db, config, mailer);
app.log.info(
  { kb_version: knowledge.version, rules: knowledge.rules.length },
  'knowledge base loaded',
);

if (providers.length === 0) {
  app.log.warn('LLM_PROVIDER is none: audits get rules-only advice');
} else {
  // Names and limits only; the keys never reach the log.
  app.log.info(
    { chain: providers.map((provider) => ({ model: provider.usageKey, limits: provider.limits })) },
    'LLM chain ready',
  );
}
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
