import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';

export const sarvamSetting = 'Speech.SarvamCredential';
const encryptionKey = () => createHmac('sha256', Buffer.from(env.TOTP_ENCRYPTION_KEY, 'hex')).update(sarvamSetting).update(env.JWT_REFRESH_SECRET).digest();

export async function savedSarvamCredential(prisma: PrismaClient, businessId: string) {
  const setting = await prisma.systemSetting.findUnique({
    where: { businessId_key: { businessId, key: sarvamSetting } }, select: { value: true },
  });
  return typeof setting?.value === 'string' ? setting.value : undefined;
}

export function sealSarvamCredential(secret: string, businessId: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(businessId));
  return Buffer.concat([iv, cipher.update(secret, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
}

export function openSarvamCredential(sealed: string, businessId: string) {
  const bytes = Buffer.from(sealed, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(businessId));
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString('utf8');
}
