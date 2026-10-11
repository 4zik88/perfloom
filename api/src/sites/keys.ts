import { createHash, randomBytes } from 'node:crypto';

/** A new site key. Shown to the plugin once; only its hash is stored (ADR-009). */
export const newSiteKey = (): string => `pfk_${randomBytes(32).toString('base64url')}`;

export const hashSiteKey = (key: string): string => createHash('sha256').update(key).digest('hex');
