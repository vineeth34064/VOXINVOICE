import { describe, expect, it, vi } from 'vitest';
import { env } from './config/env.js';
import { assertSupportedIssue, isGstinForState, isTaxInvoiceNumber } from './services/issuance-policy.js';

describe('Domestic GST issuance', () => {
  it('checks registration state and GSTIN checksum and accepts only valid invoice serial characters', () => {
    expect(isGstinForState('29AABCK1234F1ZV', '29')).toBe(true);
    expect(isGstinForState('29AABCK1234F1ZV', '27')).toBe(false);
    expect(isGstinForState('29AABCK1234F1Z0', '29')).toBe(false);
    expect(isTaxInvoiceNumber('SAL/26-27/0001')).toBe(true);
    expect(isTaxInvoiceNumber('TALLY REGISTER 01')).toBe(false);
    expect(isTaxInvoiceNumber('A'.repeat(17))).toBe(false);
  });

  it('requires production e-invoice review for a registered buyer and holds separate deliveries', async () => {
    const business = { legalName: 'Sample Fertilisers', address: 'Shop 1, Dharwad', state: 'Karnataka', stateCode: '29', gstin: '29AABCK1234F1ZV' };
    const customer = { name: 'Sample Buyer', billingAddress: 'Shop 2, Hubballi', shippingAddress: null,
      state: 'Karnataka', stateCode: '29', gstin: '29AABCR5544M1ZW' };
    const draft = { businessId: 'business-id', business, customer, items: [{ hsnCode: '31021000', gstRatePercent: '5' }] };
    const findUnique = vi.fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ value: 'REQUIRED' })
      .mockResolvedValueOnce({ value: 'NOT_REQUIRED' });
    const prisma = { systemSetting: { findUnique } } as never;
    const original = env.NODE_ENV;
    env.NODE_ENV = 'production';
    try {
      await expect(assertSupportedIssue(prisma, draft, 'test')).rejects.toMatchObject({ httpStatus: 409, userMessage: expect.stringContaining('applicability') });
      await expect(assertSupportedIssue(prisma, draft, 'test')).rejects.toMatchObject({ httpStatus: 409, userMessage: expect.stringContaining('IRP-registered') });
      await expect(assertSupportedIssue(prisma, draft, 'test')).resolves.toBeUndefined();
      await expect(assertSupportedIssue(prisma, { ...draft, customer: { ...customer, shippingAddress: 'Pune' } }, 'test'))
        .rejects.toMatchObject({ httpStatus: 409, userMessage: expect.stringContaining('separate delivery') });
    } finally { env.NODE_ENV = original; }
  });
});
