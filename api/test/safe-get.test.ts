import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { isPublicAddress } from '../src/http/public-address.js';
import { createSafeLookup, safeGet } from '../src/http/safe-get.js';

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '203.0.113.9',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:7f00:1',
    '::ffff:a00:1',
    '64:ff9b::a00:1',
    'localhost',
    'not-an-ip',
  ])('rejects %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each([
    '93.184.215.14',
    '1.1.1.1',
    '172.32.0.1',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
    '::ffff:808:808',
  ])('accepts %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

describe('createSafeLookup', () => {
  const fakeResolve = (addresses: { address: string; family: number }[]) =>
    ((_host: string, _options: unknown, callback: (...args: unknown[]) => void) =>
      callback(null, addresses)) as never;

  const run = (addresses: { address: string; family: number }[], all: boolean) =>
    new Promise<{ error: Error | null; result: unknown }>((done) => {
      createSafeLookup(isPublicAddress, fakeResolve(addresses))(
        'example.com',
        { all },
        (error: Error | null, result: unknown) => done({ error, result }),
      );
    });

  it('passes public addresses through', async () => {
    const { error, result } = await run([{ address: '93.184.215.14', family: 4 }], true);
    expect(error).toBeNull();
    expect(result).toEqual([{ address: '93.184.215.14', family: 4 }]);
  });

  it('refuses a host when any resolved address is private', async () => {
    const { error } = await run(
      [
        { address: '93.184.215.14', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ],
      false,
    );
    expect(error?.message).toBe('blocked address');
  });
});

describe('safeGet', () => {
  let server: Server | undefined;
  const allowAll = () => true;

  const serve = (handler: Parameters<typeof createServer>[1]) =>
    new Promise<string>((ready) => {
      const created = createServer(handler);
      server = created;
      created.listen(0, '127.0.0.1', () =>
        ready(`http://127.0.0.1:${(created.address() as AddressInfo).port}`),
      );
    });

  afterEach(async () => {
    await new Promise((closed) => (server ? server.close(closed) : closed(undefined)));
    server = undefined;
  });

  it('refuses a loopback address by default, without connecting', async () => {
    let hits = 0;
    const base = await serve((_req, res) => {
      hits += 1;
      res.end('x');
    });
    expect(await safeGet(`${base}/`)).toEqual({ ok: false, reason: 'blocked_address' });
    expect(hits).toBe(0);
  });

  it('refuses an IPv4-mapped loopback literal', async () => {
    expect(await safeGet('http://[::ffff:127.0.0.1]/')).toEqual({
      ok: false,
      reason: 'blocked_address',
    });
  });

  it('refuses a host name that resolves to a private address', async () => {
    expect(await safeGet('http://localhost/')).toEqual({ ok: false, reason: 'blocked_address' });
  });

  it('returns status, body and Location without following redirects', async () => {
    const base = await serve((req, res) => {
      if (req.url === '/moved') {
        res.writeHead(301, { location: 'https://elsewhere.example/' }).end();
        return;
      }
      res.end('hello');
    });

    expect(await safeGet(`${base}/`, { isAllowedAddress: allowAll })).toEqual({
      ok: true,
      status: 200,
      location: undefined,
      body: 'hello',
    });
    expect(await safeGet(`${base}/moved`, { isAllowedAddress: allowAll })).toMatchObject({
      ok: true,
      status: 301,
      location: 'https://elsewhere.example/',
    });
  });

  it('stops reading past the body cap', async () => {
    const base = await serve((_req, res) => res.end('x'.repeat(10_000)));
    expect(await safeGet(`${base}/`, { isAllowedAddress: allowAll, maxBytes: 100 })).toEqual({
      ok: false,
      reason: 'too_large',
    });
  });

  it('gives up after the timeout', async () => {
    const base = await serve(() => {
      // Never answers.
    });
    expect(await safeGet(`${base}/`, { isAllowedAddress: allowAll, timeoutMs: 100 })).toEqual({
      ok: false,
      reason: 'timeout',
    });
  });

  it('reports a refused connection as unreachable', async () => {
    const base = await serve((_req, res) => res.end());
    const closing = server;
    server = undefined;
    await new Promise((closed) => closing?.close(closed));
    expect(await safeGet(`${base}/`, { isAllowedAddress: allowAll })).toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });
});
