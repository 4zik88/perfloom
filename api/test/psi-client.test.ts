import { afterEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { countRequest, createPsiClient } from '../src/psi/client.js';

const KEY = 'test-key-AIzaNotReal';
const SITE = 'https://private-client.example';
const T0 = new Date('2026-10-27T10:00:30.000Z');

type Reply =
  | { status: number; body: unknown }
  | { status: number; text: string }
  | 'network'
  | 'timeout'
  | 'body-timeout';

/** A fetch that answers from a script and records the URLs and signals it was called with. */
const scripted = (replies: Reply[]) => {
  const calls: string[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const fake = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push(String(input));
    signals.push(init?.signal ?? undefined);
    const next = replies.shift();
    if (next === undefined) throw new Error('unexpected request');
    if (next === 'network') throw new TypeError('fetch failed');
    if (next === 'timeout') throw new DOMException('The operation timed out.', 'TimeoutError');
    if (next === 'body-timeout') {
      // Headers arrive, then the time limit runs out while the body is read.
      const body = new ReadableStream({
        start(controller) {
          controller.error(new DOMException('The operation timed out.', 'TimeoutError'));
        },
      });
      return new Response(body, { status: 200 });
    }
    return new Response('text' in next ? next.text : JSON.stringify(next.body), {
      status: next.status,
    });
  }) as typeof fetch;
  return { fake, calls, signals };
};

const lighthouseError = (status: number, code: string) => ({
  status,
  body: {
    error: {
      code: status,
      message: `Lighthouse returned error: ${code}. Lighthouse was unable to reliably load the page you requested.`,
    },
  },
});

describe('PageSpeed client', () => {
  let db: Db;
  afterEach(() => db.$client.close());

  const client = (replies: Reply[]) => {
    db = openDb(':memory:');
    const { fake, calls, signals } = scripted(replies);
    const fetchPsi = createPsiClient({ key: KEY, db, fetch: fake, retryDelayMs: 1, now: () => T0 });
    return { fetchPsi, calls, signals };
  };

  const signal = () => new AbortController().signal;

  it('asks for the performance category of one strategy, with the key', async () => {
    const { fetchPsi, calls } = client([{ status: 200, body: { lighthouseResult: {} } }]);
    expect(await fetchPsi(SITE, 'mobile', signal())).toEqual({
      ok: true,
      body: { lighthouseResult: {} },
    });

    const url = new URL(calls[0] ?? '');
    expect(url.origin + url.pathname).toBe(
      'https://www.googleapis.com/pagespeedonline/v5/runPagespeed',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      url: SITE,
      strategy: 'mobile',
      category: 'performance',
      key: KEY,
    });
  });

  it.each([
    [lighthouseError(500, 'FAILED_DOCUMENT_REQUEST'), 'FAILED_DOCUMENT_REQUEST'],
    [lighthouseError(400, 'DNS_FAILURE'), 'DNS_FAILURE'],
    [lighthouseError(500, 'NO_FCP'), 'NO_FCP'],
    [{ status: 400, body: { error: { code: 400, message: 'Invalid value' } } }, 'psi_bad_request'],
  ])('reports a page Google could not load without retrying (%#)', async (reply, code) => {
    const { fetchPsi, calls } = client([reply]);
    expect(await fetchPsi(SITE, 'mobile', signal())).toEqual({
      ok: false,
      kind: 'page_failed',
      code,
    });
    expect(calls).toHaveLength(1);
  });

  it.each([
    [{ status: 502, text: '<html><title>502 Bad Gateway</title></html>' }, 'psi_http_502'],
    ['body-timeout', 'psi_timeout'],
    [
      { status: 503, body: { error: { code: 503, message: 'Backend unavailable' } } },
      'psi_http_503',
    ],
    ['network', 'psi_network'],
    ['timeout', 'psi_timeout'],
  ] as [Reply, string][])(
    'retries once, then reports PageSpeed as unavailable (%s)',
    async (reply, code) => {
      const { fetchPsi, calls } = client([reply, reply]);
      expect(await fetchPsi(SITE, 'desktop', signal())).toEqual({
        ok: false,
        kind: 'unavailable',
        code,
      });
      expect(calls).toHaveLength(2);
    },
  );

  it('leaves a quota error to the job backoff instead of retrying at once', async () => {
    const { fetchPsi, calls } = client([
      { status: 429, body: { error: { code: 429, message: 'Quota exceeded' } } },
    ]);
    expect(await fetchPsi(SITE, 'mobile', signal())).toEqual({
      ok: false,
      kind: 'unavailable',
      code: 'psi_quota',
    });
    expect(calls).toHaveLength(1);
  });

  it("passes a signal that follows the job's own abort", async () => {
    const controller = new AbortController();
    const { fetchPsi, signals } = client([{ status: 200, body: { lighthouseResult: {} } }]);
    await fetchPsi(SITE, 'mobile', controller.signal);

    const passed = signals[0];
    expect(passed).toBeInstanceOf(AbortSignal);
    expect(passed?.aborted).toBe(false);
    controller.abort();
    expect(passed?.aborted).toBe(true);
  });

  it('succeeds when the retry does', async () => {
    const { fetchPsi } = client([
      { status: 503, body: { error: { message: 'Backend unavailable' } } },
      { status: 200, body: { lighthouseResult: { lighthouseVersion: '12.8.0' } } },
    ]);
    expect((await fetchPsi(SITE, 'mobile', signal())).ok).toBe(true);
  });

  it('reports a rejected key as a PageSpeed problem, not a page problem, without retrying', async () => {
    const { fetchPsi, calls } = client([
      {
        status: 400,
        body: { error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } },
      },
    ]);
    // Google answers a bad key with 400, which would otherwise read as an invalid page address.
    expect(await fetchPsi(SITE, 'mobile', signal())).toEqual({
      ok: false,
      kind: 'unavailable',
      code: 'psi_auth',
    });
    expect(calls).toHaveLength(1);

    const forbidden = client([{ status: 403, body: { error: { message: 'Forbidden' } } }]);
    expect(await forbidden.fetchPsi(SITE, 'mobile', signal())).toEqual({
      ok: false,
      kind: 'unavailable',
      code: 'psi_auth',
    });
    expect(forbidden.calls).toHaveLength(1);
  });

  it('stops without retrying once the job is aborted', async () => {
    const controller = new AbortController();
    const { fetchPsi, calls } = client(['timeout', 'timeout']);
    controller.abort();
    expect((await fetchPsi(SITE, 'mobile', controller.signal)).ok).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('never puts the key or the address in an error', async () => {
    const { fetchPsi } = client([
      { status: 500, body: { error: { message: `boom for ${SITE}?key=${KEY}` } } },
      { status: 500, body: { error: { message: `boom for ${SITE}?key=${KEY}` } } },
    ]);
    const result = JSON.stringify(await fetchPsi(SITE, 'mobile', signal()));
    expect(result).not.toContain(KEY);
    expect(result).not.toContain('private-client');
  });

  it('counts every request, retries included, per UTC minute', async () => {
    const { fetchPsi } = client([
      { status: 503, body: {} },
      { status: 200, body: {} },
    ]);
    await fetchPsi(SITE, 'mobile', signal());
    countRequest(db, 'psi', new Date('2026-10-27T10:01:05.000Z'));

    expect(
      db.$client
        .prepare(
          'select provider, day, minute_bucket, requests from provider_usage order by minute_bucket',
        )
        .all(),
    ).toEqual([
      { provider: 'psi', day: '2026-10-27', minute_bucket: '10:00', requests: 2 },
      { provider: 'psi', day: '2026-10-27', minute_bucket: '10:01', requests: 1 },
    ]);
  });
});
