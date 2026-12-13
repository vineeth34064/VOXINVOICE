import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';

const version = 'v1';
const key = () => Buffer.from(env.TOTP_ENCRYPTION_KEY, 'hex');

export function sealMfaSecret(secret: string, userId: string, lastUsedStep: number): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(userId));
  const ciphertext = Buffer.concat([cipher.update(`${secret}:${lastUsedStep}`, 'utf8'), cipher.final()]);
  return [version, iv.toString('hex'), cipher.getAuthTag().toString('hex'), ciphertext.toString('hex')].join(':');
}

export function openMfaSecret(stored: string, userId: string): { secret: string; lastUsedStep: number } {
  if (/^[A-Z2-7]+=*$/i.test(stored)) return { secret: stored, lastUsedStep: -1 };
  const [storedVersion, iv, tag, ciphertext, extra] = stored.split(':');
  if (storedVersion !== version || !/^[a-f0-9]{24}$/.test(iv ?? '') ||
      !/^[a-f0-9]{32}$/.test(tag ?? '') || !/^(?:[a-f0-9]{2})+$/.test(ciphertext ?? '') || extra !== undefined) {
    throw new Error('Invalid stored MFA secret.');
  }
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv!, 'hex'));
  decipher.setAAD(Buffer.from(userId));
  decipher.setAuthTag(Buffer.from(tag!, 'hex'));
  const plaintext = Buffer.concat([decipher.update(Buffer.from(ciphertext!, 'hex')), decipher.final()]).toString('utf8');
  const [secret, step] = plaintext.split(':');
  if (!secret || !/^[A-Z2-7]+=*$/i.test(secret) || !/^\d+$/.test(step ?? '')) throw new Error('Invalid stored MFA data.');
  return { secret, lastUsedStep: Number(step) };
}
