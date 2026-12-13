import type { PrismaClient, Product } from '@prisma/client';
import { AppError, ErrorCodes, ProductUpsertSchema } from '@voxinvoice/shared';
import type { ConnectorGateway } from './connector-gateway.js';

export async function syncTallyStock(
  prisma: PrismaClient, gateway: ConnectorGateway, businessId: string, correlationId: string,
) {
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { tallyCompanyName: true } });
  const companyName = business.tallyCompanyName?.trim();
  if (!companyName) throw new AppError({
    errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', correlationId, httpStatus: 409, retryEligible: false,
    userMessage: 'Set this business’s exact TallyPrime company before importing live stock.',
    recommendedAction: 'Use the company name shown in TallyPrime.',
  });
  const syncedAt = new Date();
  const exported = await gateway.sendCommand<{ companyName: string; items: Array<Record<string, unknown>> }>(
    businessId, 'tally.fetch_stock', { companyName }, correlationId,
  );
  if (exported.companyName !== companyName || !Array.isArray(exported.items)) throw new AppError({
    errorCode: ErrorCodes.VALIDATION_FAILED, category: 'INTEGRATION', correlationId, httpStatus: 502, retryEligible: true,
    userMessage: 'TallyPrime did not confirm the requested company for the stock export.',
    recommendedAction: 'Open the correct company and check connector configuration.',
  });
  const skipped: string[] = [];
  const issues: Record<string, string[]> = Object.create(null);
  const productIds: string[] = [];
  const countedProductIds: string[] = [];
  const aliases = new Map<string, string[]>();
  const groups = new Map<string, string[]>();
  const localProducts = new Map<string, Product>();
  const names = [...new Set(exported.items.flatMap(item => typeof item.name === 'string' ? [item.name] : []))];
  for (let offset = 0; offset < names.length; offset += 500) {
    const records = await prisma.product.findMany({
      where: { businessId, tallyStockItemId: { in: names.slice(offset, offset + 500) } },
    });
    for (const product of records) if (product.tallyStockItemId && !localProducts.has(product.tallyStockItemId)) {
      localProducts.set(product.tallyStockItemId, product);
    }
  }
  for (const item of exported.items) {
    const category = typeof item.category === 'string' && item.category.trim() ? item.category.trim() : 'Ungrouped';
    const itemName = String(item.name || item.sku || 'Unnamed item');
    const names = groups.get(category) ?? [];
    names.push(itemName);
    groups.set(category, names);
    const catalogPriceMissing = item.sellingPrice === '' || item.sellingPrice == null;
    const parsed = ProductUpsertSchema.safeParse({ ...item, category, tallyStockItemId: item.name,
      sellingPrice: catalogPriceMissing ? '0' : item.sellingPrice });
    const fields: Record<string, string> = { sku: 'stock ID', unit: 'unit', hsnCode: 'HSN', gstRatePercent: 'GST rate', sellingPrice: 'standard selling price' };
    const invalid = parsed.success ? [] : parsed.error.issues.map(issue => fields[String(issue.path[0])] ?? 'stock details');
    if (Number(item.gstRatePercent) > 28) invalid.push('supported GST rate');
    if (item.hasCess === true) invalid.push('configured cess (unsupported)');
    if (!parsed.success || invalid.length) {
      skipped.push(itemName);
      issues[itemName] = [...new Set(invalid)];
      continue;
    }
    const { sku, name, unit, hsnCode, gstRatePercent, sellingPrice, purchasePrice, description, tallyStockItemId } = parsed.data;
    const data = { name, unit, hsnCode, gstRatePercent, sellingPrice, catalogPriceMissing, tallyStockItemId, category, lastSyncedAt: syncedAt,
      ...(purchasePrice !== undefined ? { purchasePrice } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(item.stockQuantity !== undefined ? { stockQuantity: parsed.data.stockQuantity } : {}),
    };
    const existing = localProducts.get(name);
    let productId: string;
    if (existing) {
      productId = existing.id;
      const changed = existing.name !== name || existing.unit !== unit || existing.hsnCode !== hsnCode ||
        existing.category !== category || Number(existing.gstRatePercent) !== Number(gstRatePercent) ||
        Number(existing.sellingPrice) !== Number(sellingPrice) || Boolean(existing.catalogPriceMissing) !== catalogPriceMissing ||
        (description !== undefined && existing.description !== description) ||
        (purchasePrice !== undefined && (existing.purchasePrice === null || Number(existing.purchasePrice) !== Number(purchasePrice))) ||
        (data.stockQuantity !== undefined && Number(existing.stockQuantity) !== Number(data.stockQuantity));
      if (changed) {
        await prisma.product.updateMany({ where: { businessId, id: existing.id,
          OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lte: syncedAt } }] }, data });
      }
    } else {
      const product = await prisma.product.upsert({ where: { businessId_sku: { businessId, sku } }, update: {},
        create: { businessId, sku, ...data } });
      // Re-link an existing legacy SKU without overwriting a newer verified save.
      if (!product.tallyStockItemId) {
        await prisma.product.updateMany({ where: { businessId, id: product.id, tallyStockItemId: null }, data });
      }
      productId = product.id;
    }
    productIds.push(productId);
    if (item.stockQuantity !== undefined) countedProductIds.push(productId);
    if (Array.isArray(item.aliases)) {
      for (const alias of item.aliases) {
        if (typeof alias !== 'string' || !alias.trim()) continue;
        const key = alias.trim().toLowerCase();
        const ids = aliases.get(key) ?? [];
      if (!ids.includes(productId)) ids.push(productId);
        aliases.set(key, ids);
      }
    }
  }
  return { companyName, syncedCount: productIds.length, skipped, issues, productIds, countedProductIds, aliases,
    groups: [...groups].map(([group, items]) => ({ group, items })) };
}
