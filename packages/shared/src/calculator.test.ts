import { describe, expect, it } from 'vitest';
import { calculateInvoice } from './calculator.js';

describe('calculateInvoice (Deterministic Decimal Engine)', () => {
  it('computes intra-state CGST + SGST accurately for 10 kg Urea at 5% GST', () => {
    const res = calculateInvoice({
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
      roundToNearestRupee: false,
    });

    expect(res.supplyType).toBe('INTRA_STATE');
    expect(res.taxableSubtotal).toBe('55.00');
    expect(res.cgstTotal).toBe('1.38'); // 55 * 2.5% = 1.375 -> 1.38 (HALF_UP)
    expect(res.sgstTotal).toBe('1.38');
    expect(res.igstTotal).toBe('0.00');
    expect(res.totalTax).toBe('2.76');
    expect(res.grandTotal).toBe('57.76');
  });

  it('computes inter-state IGST accurately and applies nearest rupee rounding', () => {
    const res = calculateInvoice({
      businessStateCode: '27',
      customerStateCode: '24',
      items: [
        {
          productId: 'p2',
          sku: 'DAP-50KG',
          productName: 'DAP Fertilizer',
          hsnCode: '31053000',
          unit: 'bag',
          quantity: '5',
          unitPrice: '1350.00',
          gstRatePercent: '5',
          discountPercent: '2.5',
        },
      ],
      roundToNearestRupee: true,
    });

    expect(res.supplyType).toBe('INTER_STATE');
    // 5 * 1350 = 6750.00; 2.5% discount = 168.75; taxable = 6581.25
    expect(res.subtotalGross).toBe('6750.00');
    expect(res.totalLineDiscount).toBe('168.75');
    expect(res.taxableSubtotal).toBe('6581.25');
    // 5% IGST on 6581.25 = 329.0625 -> 329.06
    expect(res.igstTotal).toBe('329.06');
    expect(res.cgstTotal).toBe('0.00');
    expect(res.sgstTotal).toBe('0.00');
    // Pre-round = 6910.31 -> grandTotal = 6910.00, roundingAdjustment = -0.31
    expect(res.preRoundTotal).toBe('6910.31');
    expect(res.grandTotal).toBe('6910.00');
    expect(res.roundingAdjustment).toBe('-0.31');
  });

  it('handles 0% GST agricultural products and additional charges', () => {
    const res = calculateInvoice({
      businessStateCode: '29',
      customerStateCode: '29',
      items: [
        {
          productId: 'p3',
          sku: 'BIO-SEED-01',
          productName: 'Hybrid Maize Seed',
          hsnCode: '10051000',
          unit: 'kg',
          quantity: '12.5',
          unitPrice: '120.00',
          gstRatePercent: '0',
        },
      ],
      invoiceDiscountAmount: '50.00',
      additionalCharges: '75.00',
    });

    expect(res.taxableSubtotal).toBe('1500.00');
    expect(res.totalTax).toBe('0.00');
    expect(res.grandTotal).toBe('1525.00');
  });

  it('avoids binary floating-point errors (0.1 + 0.2)', () => {
    const res = calculateInvoice({
      businessStateCode: '27',
      customerStateCode: '27',
      items: [
        {
          productId: 'p4',
          sku: 'MIC-01',
          productName: 'Micronutrient Mix',
          hsnCode: '31059090',
          unit: 'kg',
          quantity: '0.1',
          unitPrice: '100',
          gstRatePercent: '18',
        },
        {
          productId: 'p5',
          sku: 'MIC-02',
          productName: 'Zinc Sulphate',
          hsnCode: '31059090',
          unit: 'kg',
          quantity: '0.2',
          unitPrice: '100',
          gstRatePercent: '18',
        },
      ],
      roundToNearestRupee: false,
    });

    expect(res.taxableSubtotal).toBe('30.00');
    expect(res.cgstTotal).toBe('2.70');
    expect(res.sgstTotal).toBe('2.70');
    expect(res.grandTotal).toBe('35.40');
  });

  it('rejects zero, negative, or invalid quantities and excessive discounts', () => {
    expect(() =>
      calculateInvoice({
        businessStateCode: '27',
        customerStateCode: '27',
        items: [
          {
            productId: 'p1',
            sku: 'UREA',
            productName: 'Urea',
            hsnCode: '31021000',
            unit: 'kg',
            quantity: '0',
            unitPrice: '100',
            gstRatePercent: '5',
          },
        ],
      }),
    ).toThrow(/greater than zero/i);

    expect(() =>
      calculateInvoice({
        businessStateCode: '27',
        customerStateCode: '27',
        items: [
          {
            productId: 'p1',
            sku: 'UREA',
            productName: 'Urea',
            hsnCode: '31021000',
            unit: 'kg',
            quantity: '-5',
            unitPrice: '100',
            gstRatePercent: '5',
          },
        ],
      }),
    ).toThrow(/non-negative/i);

    expect(() =>
      calculateInvoice({
        businessStateCode: '27',
        customerStateCode: '27',
        items: [
          {
            productId: 'p1',
            sku: 'UREA',
            productName: 'Urea',
            hsnCode: '31021000',
            unit: 'kg',
            quantity: '10',
            unitPrice: '100',
            gstRatePercent: '5',
            discountPercent: '101',
          },
        ],
      }),
    ).toThrow(/cannot exceed 100%/i);
  });
});
