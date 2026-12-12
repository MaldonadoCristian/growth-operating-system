import { createHash, randomBytes } from 'node:crypto';

const PREFIX = 'bmc_';

/** A new opaque API token. Shown once to the person; only its hash is stored. */
export function generateApiToken(): string {
  return PREFIX + randomBytes(32).toString('base64url');
}

export function hashApiToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}
