import { isIP } from 'node:net';
import { isPublicAddress } from '../http/public-address.js';

/**
 * The canonical form of a site address as WordPress reports it (`home_url()`):
 * http or https, no credentials, query or fragment, no trailing slash. A port
 * is kept (local installs such as http://localhost:8890 have one). A subdirectory install keeps its path. Returns null when the input is
 * not such an address.
 */
export function normaliseSiteUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.search !== '' || url.hash !== '') return null;
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${path}`;
}

/**
 * Whether a normalised site address could be fetched from outside: default
 * port, and not `localhost` or a non-public IP literal. Host names are not
 * resolved here; safeGet checks their addresses at fetch time.
 */
export function isFetchableAddress(siteUrl: string): boolean {
  const url = new URL(siteUrl);
  if (url.port !== '') return false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  return isIP(host) === 0 || isPublicAddress(host);
}
