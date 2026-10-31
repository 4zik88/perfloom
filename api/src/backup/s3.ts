import { createHash, createHmac } from 'node:crypto';

export interface S3Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  /** `auto` for Cloudflare R2; the bucket's region elsewhere. */
  region: string;
}

export interface S3Bucket extends S3Credentials {
  /** S3 endpoint without the bucket, e.g. https://<account>.r2.cloudflarestorage.com. */
  endpoint: string;
  bucket: string;
  fetchImpl?: typeof fetch;
}

const sha256 = (data: string | Uint8Array): string =>
  createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string): Buffer =>
  createHmac('sha256', key).update(data).digest();

/** RFC 3986 encoding of one path segment, as Signature Version 4 requires. */
const encodeSegment = (segment: string): string =>
  encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * Signs a request with AWS Signature Version 4 for the S3 service and returns
 * the headers to send: the given ones plus `x-amz-date`,
 * `x-amz-content-sha256` and `authorization`. Every given header is signed.
 * The path must already be encoded; there is no query string.
 */
export function signS3Request(
  request: { method: string; url: URL; headers?: Record<string, string>; payloadHash: string },
  credentials: S3Credentials,
  now: Date,
): Record<string, string> {
  const amzDate = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    host: request.url.host,
    ...Object.fromEntries(
      Object.entries(request.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]),
    ),
    'x-amz-content-sha256': request.payloadHash,
    'x-amz-date': amzDate,
  };
  const names = Object.keys(headers).sort();
  const signedHeaders = names.join(';');
  const canonicalRequest = [
    request.method,
    request.url.pathname,
    '',
    ...names.map((name) => `${name}:${headers[name]?.trim()}`),
    '',
    signedHeaders,
    request.payloadHash,
  ].join('\n');
  const scope = `${day}/${credentials.region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
  const signingKey = ['s3', 'aws4_request'].reduce(
    (key, part) => hmac(key, part),
    hmac(hmac(`AWS4${credentials.secretAccessKey}`, day), credentials.region),
  );
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  // fetch sets Host itself from the URL.
  const sent: Record<string, string> = { ...headers };
  delete sent.host;
  return {
    ...sent,
    authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/** Uploads one object with a single signed PUT (path-style address). */
export async function putObject(
  bucket: S3Bucket,
  key: string,
  body: Uint8Array,
  contentType: string,
  now = new Date(),
): Promise<void> {
  const url = new URL(bucket.endpoint);
  url.pathname = [url.pathname.replace(/\/$/, ''), bucket.bucket, ...key.split('/')]
    .map((segment, index) => (index === 0 ? segment : encodeSegment(segment)))
    .join('/');
  const headers = signS3Request(
    { method: 'PUT', url, headers: { 'content-type': contentType }, payloadHash: sha256(body) },
    bucket,
    now,
  );
  const response = await (bucket.fetchImpl ?? fetch)(url, {
    method: 'PUT',
    headers,
    body,
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    // The body is an S3 XML error with a code and a message, never the credentials.
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`upload of ${key} answered ${response.status}: ${detail}`);
  }
}
