import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDb, type Db } from '../src/db/client.js';

describe('GET /healthz', () => {
  let app: FastifyInstance;
  let db: Db;

  const setup = () => {
    const config = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent', DATABASE_PATH: ':memory:' });
    db = openDb(config.DATABASE_PATH);
    app = buildApp({ config, db });
  };

  afterEach(async () => {
    await app.close();
    if (db.$client.open) db.$client.close();
  });

  it('returns ok when the database responds', async () => {
    setup();
    const response = await app.inject({ method: 'GET', url: '/healthz' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
  });

  it('returns 503 when the database is unavailable', async () => {
    setup();
    db.$client.close();
    const response = await app.inject({ method: 'GET', url: '/healthz' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ ok: false });
  });

  it('applies migrations so the week-1 tables exist', () => {
    setup();
    const tables = db.$client
      .prepare("select name from sqlite_master where type = 'table' order by name")
      .all() as { name: string }[];
    expect(tables.map((t) => t.name)).toEqual(expect.arrayContaining(['jobs', 'sites']));
  });
});

describe('loadConfig', () => {
  it('rejects an invalid port', () => {
    expect(() => loadConfig({ PORT: 'not-a-port' })).toThrow(/Invalid configuration/);
  });
});
