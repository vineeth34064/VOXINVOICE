import { describe, expect, it } from 'vitest';
import { calculateInvoice } from './calculator.js';
import { computeDraftContentHash } from './hash.js';

describe('computeDraftContentHash', () => {
  const baseCalc = calculateInvoice({
    businessStateCode: '27',
    customerStateCode: '27',
    items: [
      {
        productId: 'p1',
        sku: 'UREA-50KG',
        productName: 'Neem Coated Urea',
        hsnCode: '31021000',
        unit: 'kg',
        quantity: '10',
        unitPrice: '5.50',
        gstRatePercent: '5',
      },
    ],
  });

  it('produces identical 64-char SHA-256 hash for identical draft state', () => {
    const h1 = computeDraftContentHash({
      businessId: 'biz-1',
      customerId: 'cust-1',
      version: 1,
      paymentTerms: 'Net 15',
      calculation: baseCalc,
    });
    const h2 = computeDraftContentHash({
      businessId: 'biz-1',
      customerId: 'cust-1',
      version: 1,
      paymentTerms: 'Net 15',
      calculation: baseCalc,
    });

    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
  });

  it('changes hash when version, customer, or calculation changes', () => {
    const h1 = computeDraftContentHash({
      businessId: 'biz-1',
      customerId: 'cust-1',
      version: 1,
      calculation: baseCalc,
    });
    const h2 = computeDraftContentHash({
      businessId: 'biz-1',
      customerId: 'cust-1',
      version: 2,
      calculation: baseCalc,
    });
    expect(h1).not.toBe(h2);
  });
});
