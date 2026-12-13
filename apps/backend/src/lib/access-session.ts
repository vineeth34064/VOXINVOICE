import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';

const prefix = 'Auth.RevokedAccess.';
const expiryKey = (seconds: number) => `${prefix}${String(seconds).padStart(16, '0')}.`;

export function accessSessionKey(token: string, expiresAt: number): string {
  return expiryKey(expiresAt) + createHash('sha256').update(token).digest('hex');
}

export function isAccessSessionRevoked(prisma: PrismaClient, businessId: string, key: string) {
  return prisma.systemSetting.findUnique({ where: { businessId_key: { businessId, key } }, select: { id: true } });
}

export async function revokeAccessSession(prisma: PrismaClient, businessId: string, key: string) {
  const value = true;
  await prisma.systemSetting.upsert({
    where: { businessId_key: { businessId, key } },
    create: { businessId, key, value },
    update: { value },
  });
  await prisma.systemSetting.deleteMany({
    where: { businessId, key: { startsWith: prefix, lt: expiryKey(Math.floor(Date.now() / 1000)) } },
  });
}
