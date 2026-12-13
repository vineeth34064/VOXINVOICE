import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { ExtractedVoiceCommand } from '@voxinvoice/shared';
import { genericStockCategories, matchesSpokenGrade, normalizeVoiceName } from '../lib/voice-name-match.js';

type AliasKind = 'customer' | 'product';
type Store = Pick<PrismaClient, 'customer' | 'product' | 'systemSetting'>;

function aliasKey(kind: AliasKind, phrase: string) {
  return `voice-alias:${kind}:${createHash('sha256').update(normalizeVoiceName(phrase)).digest('hex')}`;
}

export async function loadVoiceVocabulary(prisma: Store, businessId: string, command: ExtractedVoiceCommand) {
  const keys = [command.customer_name ? aliasKey('customer', command.customer_name) : '',
    ...command.items.map(item => aliasKey('product', item.product_name))].filter(Boolean);
  const rows = keys.length ? await prisma.systemSetting.findMany({
    where: { businessId, key: { in: keys } }, select: { key: true, value: true },
  }) : [];
  const aliases = new Map(rows.flatMap(row => {
    const value = row.value;
    return value && typeof value === 'object' && !Array.isArray(value) && typeof value.targetId === 'string'
      ? [[row.key, value.targetId] as const] : [];
  }));
  return (kind: AliasKind, phrase: string) => aliases.get(aliasKey(kind, phrase));
}

export async function rememberVoiceVocabulary(prisma: Store, businessId: string, kind: AliasKind, phrase: string, targetId: string) {
  if (normalizeVoiceName(phrase).length < 2 || (kind === 'product' && genericStockCategories(phrase).length)) {
    return { error: 'Use a distinct local name for this record. A product category can describe several items.' };
  }
  const where = { id: targetId, businessId };
  const record = kind === 'customer'
    ? await prisma.customer.findFirst({ where: { ...where, status: 'ACTIVE' }, select: { name: true } })
    : await prisma.product.findFirst({ where: { ...where, isActive: true }, select: { name: true } });
  if (!record) return { error: 'The selected record is unavailable.' };
  if (kind === 'product' && !matchesSpokenGrade(phrase, record.name)) {
    return { error: 'The spoken grade or pack size must match this stock item.' };
  }
  const key = aliasKey(kind, phrase);
  const row = await prisma.systemSetting.upsert({
    where: { businessId_key: { businessId, key } },
    create: { businessId, key, value: { phrase, targetId } },
    update: { key },
    select: { value: true },
  });
  const value = row.value;
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.targetId !== targetId) {
    return { error: 'This wording is already linked to a different record.' };
  }
  return { name: record.name };
}
