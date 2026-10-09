import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db/client.js';

const config = loadConfig();
const db = openDb(config.DATABASE_PATH);
const app = buildApp({ config, db });

if (config.NODE_ENV === 'production' && config.TRUST_PROXY_HOPS === 0) {
  app.log.warn('TRUST_PROXY_HOPS is 0: behind a proxy every visitor shares one rate limit');
}

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'shutting down');
  let exitCode = 0;
  try {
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
} catch (error) {
  app.log.fatal({ err: error }, 'failed to start');
  process.exit(1);
}
