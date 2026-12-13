import type { PrismaClient, Product } from '@prisma/client';
import { AppError, ErrorCodes, ProductUpsertSchema } from '@voxinvoice/shared';
import { TallyStockItemInputSchema } from '@voxinvoice/shared/tally-stock-write';
import type { ConnectorGateway } from './connector-gateway.js';
import { recordAuditLog } from './audit.service.js';

type StockContext = {
  businessId: string;
  companyName: string;
  userId: string;
  correlationId: string;
};

function stockError(context: StockContext, userMessage: string, httpStatus = 409) {
  return new AppError({ errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', httpStatus,
    correlationId: context.correlationId, retryEligible: false, userMessage,
    recommendedAction: 'Review the product details or refresh TallyPrime stock and try again.' });
}

export async function saveConnectedStock(
  prisma: PrismaClient, gateway: ConnectorGateway, context: StockContext, input: unknown, existing?: Product,
) {
  const parsed = TallyStockItemInputSchema.safeParse(input);
  if (!parsed.success) throw stockError(context, parsed.error.issues[0]?.message ?? 'Enter the required stock details.', 422);
  const item = parsed.data;
  if (existing && item.openingQuantity !== undefined) throw stockError(context, 'Opening quantities can only be entered when creating stock items.', 422);
  if (existing && (!existing.tallyStockItemId || item.name !== existing.tallyStockItemId)) {
    throw stockError(context, 'Refresh TallyPrime stock and select the linked item. Keep its existing stock name when editing.');
  }
  return prisma.$transaction(async tx => {
    // Reserve this business/name through readback and the catalog commit.
    // A competing request receives a retryable conflict without writing to Tally.
    const key = `tally-stock:${context.businessId}:${item.name.toLowerCase()}`;
    const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS acquired`;
    if (!lock?.acquired) {
      throw new AppError({ errorCode: ErrorCodes.VALIDATION_FAILED, category: 'INTEGRATION', httpStatus: 409,
        correlationId: context.correlationId, retryEligible: true,
        userMessage: 'This stock item is already being saved.', recommendedAction: 'Wait briefly, then refresh stock.' });
    }
    const matches = await tx.product.findMany({
      where: { businessId: context.businessId, OR: [
        { tallyStockItemId: { equals: item.name, mode: 'insensitive' } },
        { tallyStockItemId: null, name: { equals: item.name, mode: 'insensitive' } },
      ] }, take: 2,
    });
    if (matches.length > 1 || (existing && matches[0]?.id !== existing.id)) {
      throw stockError(context, 'The local stock link is ambiguous or has changed. Refresh stock before retrying.');
    }
    const linked = matches[0];
    const expectedGuid = linked?.tallyStockItemId && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}-[a-f0-9]+$/i.test(linked.sku)
      ? linked.sku : undefined;
    const result = await gateway.sendCommand<{ companyName: string; stock: Record<string, unknown> }>(
      context.businessId, 'tally.save_stock', { companyName: context.companyName, item, update: Boolean(existing), expectedGuid },
      context.correlationId, 45_000,
    );
    const stock = result?.stock;
    const verified = ProductUpsertSchema.safeParse({ ...stock, sellingPrice: stock?.sellingPrice || '0', tallyStockItemId: stock?.name });
    if (result?.companyName !== context.companyName || !verified.success || verified.data.name.toLowerCase() !== item.name.toLowerCase() ||
        verified.data.category !== item.category || verified.data.unit !== item.unit || verified.data.hsnCode !== item.hsnCode ||
        (item.sellingPrice !== undefined && Number(verified.data.sellingPrice) !== Number(item.sellingPrice)) ||
        (item.openingQuantity !== undefined && Number(stock?.openingQuantity ?? 0) !== Number(item.openingQuantity)) || Number(verified.data.gstRatePercent) !== Number(item.gstRatePercent) ||
        (item.purchasePrice !== undefined && Number(verified.data.purchasePrice) !== Number(item.purchasePrice)) ||
        (item.description !== undefined && (verified.data.description ?? '') !== item.description) || stock?.hasCess === true ||
        (expectedGuid && verified.data.sku !== expectedGuid)) {
      throw stockError(context, 'TallyPrime did not return the saved stock details. Refresh stock before retrying.', 502);
    }

    const { sku, ...catalog } = verified.data;
    const data = {
      name: catalog.name, description: catalog.description ?? null, tallyStockItemId: catalog.tallyStockItemId,
      hsnCode: catalog.hsnCode, unit: catalog.unit, category: catalog.category, gstRatePercent: catalog.gstRatePercent,
      sellingPrice: catalog.sellingPrice, catalogPriceMissing: !stock?.sellingPrice || Number(stock.sellingPrice) === 0, purchasePrice: catalog.purchasePrice ?? null, lastSyncedAt: new Date(),
      ...(stock?.stockQuantity !== undefined ? { stockQuantity: catalog.stockQuantity } : {}),
    };
    const product = linked
      ? await tx.product.update({ where: { id: linked.id }, data })
      : await tx.product.upsert({ where: { businessId_sku: { businessId: context.businessId, sku } },
        create: { ...data, businessId: context.businessId, sku }, update: data });
    await recordAuditLog(tx as unknown as PrismaClient, {
      businessId: context.businessId, userId: context.userId, correlationId: context.correlationId,
      entityType: 'PRODUCT', entityId: product.id,
      action: existing ? 'TALLY_STOCK_UPDATED' : 'TALLY_STOCK_CREATED_OR_LINKED',
    });
    return product;
  }, { timeout: 55_000 });
}
