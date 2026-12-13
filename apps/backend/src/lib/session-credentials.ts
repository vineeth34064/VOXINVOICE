import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

interface CredentialState {
  id: string;
  passwordHash: string;
  mfaEnabled: boolean;
  role: { name: string };
}

export function sessionCredentialVersion(user: CredentialState): string {
  return createHmac('sha256', env.JWT_ACCESS_SECRET)
    .update(JSON.stringify(['voxinvoice-session-v1', user.id, user.passwordHash, user.mfaEnabled, user.role.name]))
    .digest('hex');
}

export function matchesSessionCredentials(user: CredentialState, version: unknown): boolean {
  return typeof version === 'string' && /^[a-f0-9]{64}$/.test(version) &&
    timingSafeEqual(Buffer.from(version, 'hex'), Buffer.from(sessionCredentialVersion(user), 'hex'));
}
