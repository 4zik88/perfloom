import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SafeGetResult } from '../http/safe-get.js';

export type Verification =
  /** The plugin answered the challenge: the site is public and the plugin runs on it. */
  | { outcome: 'verified' }
  /** The API cannot reach the site (local, private network, password-protected, down): local mode. */
  | {
      outcome: 'local';
      reason: 'blocked_address' | 'unreachable' | 'timeout' | 'http_status' | 'non_standard_port';
    }
  /** The site answered, but not with the expected proof: refuse. */
  | { outcome: 'failed'; reason: 'redirected' | 'mismatch' };

/** What the plugin must return for `challenge`: HMAC-SHA256 keyed with its verify token, hex. */
export const challengeAnswer = (verifyToken: string, challenge: string): string =>
  createHmac('sha256', verifyToken).update(challenge).digest('hex');

const sameText = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/**
 * Proves the plugin runs on `siteUrl` (ARCHITECTURE.md §2.1). The API sends a
 * fresh random challenge and expects an HMAC of it keyed with the token the
 * plugin submitted. The token itself is never served by the site, so someone
 * who can read the site cannot register it in the owner's place.
 */
export async function verifySite(
  siteUrl: string,
  verifyToken: string,
  get: (url: string) => Promise<SafeGetResult>,
): Promise<Verification> {
  // safeGet refuses other ports too; checking here keeps the reason explicit without a fetch.
  if (new URL(siteUrl).port !== '') return { outcome: 'local', reason: 'non_standard_port' };
  const challenge = randomBytes(24).toString('base64url');
  const response = await get(`${siteUrl}/?perfloom_verify=${challenge}`);
  if (!response.ok) {
    // The answer is 64 hex characters: a longer body is the site's normal page,
    // which is what a site without the plugin (or without a live token) serves.
    if (response.reason === 'too_large') return { outcome: 'failed', reason: 'mismatch' };
    if (response.reason === 'blocked_port')
      return { outcome: 'local', reason: 'non_standard_port' };
    return { outcome: 'local', reason: response.reason };
  }
  if (response.status >= 300 && response.status < 400) {
    return { outcome: 'failed', reason: 'redirected' };
  }
  if (response.status !== 200) return { outcome: 'local', reason: 'http_status' };
  return sameText(response.body.trim(), challengeAnswer(verifyToken, challenge))
    ? { outcome: 'verified' }
    : { outcome: 'failed', reason: 'mismatch' };
}
