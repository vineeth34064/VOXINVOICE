import { describe, expect, it, vi } from 'vitest';
import { syncTallyStock } from './services/tally-stock.service.js';

const companyName = 'Apex Sample Traders';
const stock = [
  { sku: 'urea-guid', name: 'Urea', category: 'Fertilisers', unit: 'kg', hsnCode: '31021000', gstRatePercent: '5.00', sellingPrice: '28.00',
    purchasePrice: '23.00', description: 'Sample urea', stockQuantity: '40.000', aliases: ['UREA-45KG'] },
  { sku: 'neem-guid', name: 'Neem spray', category: 'Pesticides', unit: 'bottle', hsnCode: '3808', gstRatePercent: '18.00', sellingPrice: '' },
  { sku: 'unclassified-guid', name: 'Unclassified spray', category: 'Pesticides', unit: 'bottle', hsnCode: '', gstRatePercent: '18.00', sellingPrice: '' },
];

function setup(exportCompany: string) {
  const upsert = vi.fn().mockResolvedValueOnce({ id: 'urea-product', tallyStockItemId: 'Urea' })
    .mockResolvedValueOnce({ id: 'neem-product', tallyStockItemId: 'Neem spray' });
  const sendCommand = vi.fn().mockResolvedValue({ companyName: exportCompany, items: stock });
  const prisma = {
    business: { findUniqueOrThrow: vi.fn().mockResolvedValue({ tallyCompanyName: companyName }) },
    product: { findMany: vi.fn().mockResolvedValue([]), upsert },
  };
  return {
    sync: () => syncTallyStock(prisma as never, { sendCommand } as never, 'business-id', 'request-id'),
    sendCommand, upsert,
  };
}

describe('TallyPrime stock refresh', () => {
  it('syncs stock without a catalog rate for owner pricing and skips items without an HSN', async () => {
    const { sync, sendCommand, upsert } = setup(companyName);
    await expect(sync()).resolves.toEqual({
      companyName, productIds: ['urea-product', 'neem-product'], countedProductIds: ['urea-product'], syncedCount: 2, skipped: ['Unclassified spray'],
      aliases: new Map([['urea-45kg', ['urea-product']]]),
      issues: { 'Unclassified spray': ['HSN'] },
      groups: [{ group: 'Fertilisers', items: ['Urea'] }, { group: 'Pesticides', items: ['Neem spray', 'Unclassified spray'] }],
    });
    expect(sendCommand).toHaveBeenCalledWith('business-id', 'tally.fetch_stock', { companyName }, 'request-id');
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({
      name: 'Neem spray', sellingPrice: '0', catalogPriceMissing: true,
    }) }));
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ category: 'Fertilisers', hsnCode: '31021000', sellingPrice: '28.00', tallyStockItemId: 'Urea',
        purchasePrice: '23.00', description: 'Sample urea', stockQuantity: '40.000' }),
    }));
  });

  it('rejects a response for another company before writing stock', async () => {
    const { sync, upsert } = setup('Another Company');
    await expect(sync()).rejects.toMatchObject({ httpStatus: 502 });
    expect(upsert).not.toHaveBeenCalled();
  });
});
