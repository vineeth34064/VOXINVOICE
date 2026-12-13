import type { PrismaClient } from '@prisma/client';
import { canonicalStockTerm } from '../lib/kannada-billing.js';

function normalizedName(value: string) {
  return value.trim().normalize('NFC').toLowerCase();
}

export async function matchBillProduct(
  prisma: PrismaClient,
  businessId: string,
  item: { productName: string; englishProductName?: string; hsnCode?: string },
  catalog?: { productIds: string[]; aliases: Map<string, string[]> },
) {
  const names = [...new Set([item.productName, canonicalStockTerm(item.productName), item.englishProductName ?? ''].map(normalizedName).filter(Boolean))];
  const aliasIds = new Set(names.flatMap(name => catalog?.aliases.get(name) ?? []));
  const hsn = item.hsnCode?.trim() ?? '';
  const exactNames = names.flatMap(name => [
    { name: { equals: name, mode: 'insensitive' as const } },
    { sku: { equals: name, mode: 'insensitive' as const } },
  ]);
  const validHsn = /^\d{4,8}$/.test(hsn);
  if (!exactNames.length && !validHsn) return { candidates: [], matchedProduct: null };
  const partialNames = names.filter(name => name.length >= 2 && !/[%_\\]/u.test(name))
    .map(name => ({ name: { contains: name, mode: 'insensitive' as const } }));
  const products = await prisma.product.findMany({
    where: { businessId, isActive: true, ...(catalog ? { id: { in: catalog.productIds } } : {}),
      OR: [...exactNames, ...partialNames, ...(aliasIds.size ? [{ id: { in: [...aliasIds] } }] : []), ...(validHsn ? [{ hsnCode: hsn }] : [])] },
    take: 30,
    orderBy: { name: 'asc' },
  });
  const verified = products.filter(product => /^\d{4,8}$/.test(product.hsnCode));
  const exact = verified.filter(product => (!hsn || product.hsnCode === hsn) &&
    (names.includes(normalizedName(product.name)) || names.includes(normalizedName(product.sku)) || aliasIds.has(product.id)));
  const candidates = verified.map(product => ({
    id: product.id, name: product.name, sku: product.sku, hsnCode: product.hsnCode, unit: product.unit,
    unitPrice: product.sellingPrice.toString(), gstRatePercent: product.gstRatePercent.toString(),
  }));
  return { candidates, matchedProduct: exact.length === 1 ? candidates.find(product => product.id === exact[0]?.id) ?? null : null };
}
