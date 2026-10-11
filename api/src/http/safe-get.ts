import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { isPublicAddress } from './public-address.js';

export type SafeGetResult =
  | { ok: true; status: number; location: string | undefined; body: string }
  | {
      ok: false;
      reason: 'blocked_address' | 'blocked_port' | 'unreachable' | 'timeout' | 'too_large';
    };

export interface SafeGetOptions {
  timeoutMs?: number;
  /** Bytes of body read before giving up; the challenge answer is 64 characters. */
  maxBytes?: number;
  /** Which resolved addresses may be connected to. Tests loosen it to reach a local server. */
  isAllowedAddress?: (address: string) => boolean;
  /** Allow a port other than 80/443. Tests only, for a local server on a random port. */
  allowAnyPort?: boolean;
  /** DNS resolver, for tests. */
  resolve?: typeof dnsLookup;
}

class BlockedAddressError extends Error {}

/**
 * A lookup that validates every address the host resolves to and hands the
 * connection only those it validated, so a DNS answer cannot change between
 * the check and the connect (DNS rebinding).
 */
export function createSafeLookup(
  isAllowedAddress: (address: string) => boolean,
  resolve: typeof dnsLookup = dnsLookup,
): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { all: true, family: options.family ?? 0 }, (error, addresses) => {
      if (error) return callback(error, '', 0);
      const list = addresses as unknown as LookupAddress[];
      const [first] = list;
      if (first === undefined || list.some((entry) => !isAllowedAddress(entry.address))) {
        return callback(new BlockedAddressError('blocked address'), '', 0);
      }
      if (options.all) return callback(null, list);
      return callback(null, first.address, first.family);
    });
  };
}

/**
 * GET a URL supplied by a client: http(s) on the default port only, no
 * redirects followed (the caller sees the status and Location), a hard timeout
 * and a body cap. Only public addresses are reached unless `isAllowedAddress`
 * says otherwise. Every refusal resolves to a result; it never rejects.
 */
export function safeGet(rawUrl: string, options: SafeGetOptions = {}): Promise<SafeGetResult> {
  const {
    timeoutMs = 10_000,
    maxBytes = 4096,
    isAllowedAddress = isPublicAddress,
    allowAnyPort = false,
    resolve,
  } = options;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return Promise.resolve({ ok: false, reason: 'blocked_address' });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return Promise.resolve({ ok: false, reason: 'blocked_address' });
  }
  // Default ports only, so a client cannot use the API to probe other services on public hosts.
  if (url.port !== '' && !allowAnyPort) {
    return Promise.resolve({ ok: false, reason: 'blocked_port' });
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) !== 0 && !isAllowedAddress(host)) {
    return Promise.resolve({ ok: false, reason: 'blocked_address' });
  }

  return new Promise((settle) => {
    let done = false;
    const finish = (result: SafeGetResult): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      settle(result);
    };

    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
      url,
      {
        method: 'GET',
        // A fresh connection every time: no pooled socket, and no proxy taken from the environment
        // (NODE_USE_ENV_PROXY), either of which would bypass the address check in the lookup.
        agent: false,
        lookup: createSafeLookup(isAllowedAddress, resolve),
        headers: {
          'user-agent': 'Perfloom-Verify/1 (+https://perfloom.com)',
          accept: 'text/plain',
          'cache-control': 'no-cache',
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            request.destroy();
            finish({ ok: false, reason: 'too_large' });
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () =>
          finish({
            ok: true,
            status: response.statusCode ?? 0,
            location: response.headers.location,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
        response.on('error', () => finish({ ok: false, reason: 'unreachable' }));
      },
    );

    const timer = setTimeout(() => {
      request.destroy();
      finish({ ok: false, reason: 'timeout' });
    }, timeoutMs);

    request.on('error', (error) =>
      finish({
        ok: false,
        reason: error instanceof BlockedAddressError ? 'blocked_address' : 'unreachable',
      }),
    );
    request.end();
  });
}
