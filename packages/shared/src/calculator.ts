import { Decimal } from 'decimal.js';

// Configure Decimal.js for deterministic financial arithmetic (half-up rounding)
Decimal.set({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
});

export interface CalculationLineInput {
  productId: string;
  sku: string;
  productName: string;
  hsnCode: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  gstRatePercent: string;
  discountPercent?: string;
}

export interface CalculatedLineItem {
  productId: string;
  sku: string;
  productName: string;
  hsnCode: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  grossAmount: string;
  discountPercent: string;
  discountAmount: string;
  taxableValue: string;
  gstRatePercent: string;
  cgstRatePercent: string;
  sgstRatePercent: string;
  igstRatePercent: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  totalTaxAmount: string;
  lineTotal: string;
}

export interface InvoiceCalculationInput {
  businessStateCode: string;
  customerStateCode: string;
  items: CalculationLineInput[];
  invoiceDiscountAmount?: string;
  additionalCharges?: string;
  roundToNearestRupee?: boolean;
}

export interface InvoiceCalculationResult {
  supplyType: 'INTRA_STATE' | 'INTER_STATE';
  items: CalculatedLineItem[];
  subtotalGross: string;
  totalLineDiscount: string;
  invoiceDiscountAmount: string;
  taxableSubtotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  totalTax: string;
  additionalCharges: string;
  preRoundTotal: string;
  roundingAdjustment: string;
  grandTotal: string;
}

const ZERO = new Decimal(0);
const HUNDRED = new Decimal(100);
const TWO = new Decimal(2);

function toMoney(val: Decimal): string {
  return val.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

function parseNonNegativeDecimal(raw: string | undefined, fieldName: string): Decimal {
  const str = (raw ?? '0').trim();
  let dec: Decimal;
  try {
    dec = new Decimal(str);
  } catch {
    throw new Error(`Invalid decimal value for ${fieldName}: "${raw}"`);
  }
  if (!dec.isFinite() || dec.isNegative()) {
    throw new Error(`${fieldName} must be a non-negative finite number`);
  }
  return dec;
}

function parsePositiveDecimal(raw: string, fieldName: string): Decimal {
  const dec = parseNonNegativeDecimal(raw, fieldName);
  if (dec.isZero()) {
    throw new Error(`${fieldName} must be greater than zero`);
  }
  return dec;
}

/**
 * Deterministic invoice calculation engine using Decimal arithmetic.
 * Never uses binary floating-point numbers.
 */
export function calculateInvoice(input: InvoiceCalculationInput): InvoiceCalculationResult {
  if (!input.businessStateCode || !/^\d{2}$/.test(input.businessStateCode)) {
    throw new Error('Invalid businessStateCode: must be 2-digit GST state code');
  }
  if (!input.customerStateCode || !/^\d{2}$/.test(input.customerStateCode)) {
    throw new Error('Invalid customerStateCode: must be 2-digit GST state code');
  }
  if (!input.items || input.items.length === 0) {
    throw new Error('Invoice must contain at least one line item');
  }

  const isIntraState = input.businessStateCode === input.customerStateCode;
  const supplyType: 'INTRA_STATE' | 'INTER_STATE' = isIntraState ? 'INTRA_STATE' : 'INTER_STATE';

  let subtotalGross = ZERO;
  let totalLineDiscount = ZERO;
  let taxableSubtotal = ZERO;
  let cgstTotal = ZERO;
  let sgstTotal = ZERO;
  let igstTotal = ZERO;

  const calculatedItems: CalculatedLineItem[] = input.items.map((item, idx) => {
    const qty = parsePositiveDecimal(item.quantity, `items[${idx}].quantity`);
    const unitPrice = parseNonNegativeDecimal(item.unitPrice, `items[${idx}].unitPrice`);
    const gstRate = parseNonNegativeDecimal(item.gstRatePercent, `items[${idx}].gstRatePercent`);
    const discountPct = parseNonNegativeDecimal(
      item.discountPercent ?? '0',
      `items[${idx}].discountPercent`,
    );

    if (discountPct.gt(HUNDRED)) {
      throw new Error(`items[${idx}].discountPercent cannot exceed 100%`);
    }
    if (gstRate.gt(new Decimal(28))) {
      throw new Error(`items[${idx}].gstRatePercent cannot exceed 28%`);
    }

    const gross = qty.mul(unitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const discountAmt = gross.mul(discountPct).div(HUNDRED).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const taxable = gross.sub(discountAmt).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    let cgstRate = ZERO;
    let sgstRate = ZERO;
    let igstRate = ZERO;
    let cgstAmt = ZERO;
    let sgstAmt = ZERO;
    let igstAmt = ZERO;

    if (isIntraState) {
      cgstRate = gstRate.div(TWO);
      sgstRate = gstRate.div(TWO);
      cgstAmt = taxable.mul(cgstRate).div(HUNDRED).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      sgstAmt = taxable.mul(sgstRate).div(HUNDRED).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    } else {
      igstRate = gstRate;
      igstAmt = taxable.mul(igstRate).div(HUNDRED).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    }

    const totalTaxAmt = cgstAmt.add(sgstAmt).add(igstAmt);
    const lineTotal = taxable.add(totalTaxAmt);

    subtotalGross = subtotalGross.add(gross);
    totalLineDiscount = totalLineDiscount.add(discountAmt);
    taxableSubtotal = taxableSubtotal.add(taxable);
    cgstTotal = cgstTotal.add(cgstAmt);
    sgstTotal = sgstTotal.add(sgstAmt);
    igstTotal = igstTotal.add(igstAmt);

    return {
      productId: item.productId,
      sku: item.sku,
      productName: item.productName,
      hsnCode: item.hsnCode,
      unit: item.unit,
      quantity: qty.toString(),
      unitPrice: toMoney(unitPrice),
      grossAmount: toMoney(gross),
      discountPercent: toMoney(discountPct),
      discountAmount: toMoney(discountAmt),
      taxableValue: toMoney(taxable),
      gstRatePercent: toMoney(gstRate),
      cgstRatePercent: toMoney(cgstRate),
      sgstRatePercent: toMoney(sgstRate),
      igstRatePercent: toMoney(igstRate),
      cgstAmount: toMoney(cgstAmt),
      sgstAmount: toMoney(sgstAmt),
      igstAmount: toMoney(igstAmt),
      totalTaxAmount: toMoney(totalTaxAmt),
      lineTotal: toMoney(lineTotal),
    };
  });

  const invoiceDiscount = parseNonNegativeDecimal(
    input.invoiceDiscountAmount ?? '0',
    'invoiceDiscountAmount',
  ).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  if (invoiceDiscount.gt(taxableSubtotal)) {
    throw new Error('invoiceDiscountAmount cannot exceed taxableSubtotal');
  }

  const additionalCharges = parseNonNegativeDecimal(
    input.additionalCharges ?? '0',
    'additionalCharges',
  ).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  const totalTax = cgstTotal.add(sgstTotal).add(igstTotal);
  const preRoundTotal = taxableSubtotal.sub(invoiceDiscount).add(totalTax).add(additionalCharges);

  const shouldRound = input.roundToNearestRupee ?? true;
  const grandTotal = shouldRound
    ? preRoundTotal.toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    : preRoundTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  const roundingAdjustment = grandTotal.sub(preRoundTotal);

  return {
    supplyType,
    items: calculatedItems,
    subtotalGross: toMoney(subtotalGross),
    totalLineDiscount: toMoney(totalLineDiscount),
    invoiceDiscountAmount: toMoney(invoiceDiscount),
    taxableSubtotal: toMoney(taxableSubtotal),
    cgstTotal: toMoney(cgstTotal),
    sgstTotal: toMoney(sgstTotal),
    igstTotal: toMoney(igstTotal),
    totalTax: toMoney(totalTax),
    additionalCharges: toMoney(additionalCharges),
    preRoundTotal: toMoney(preRoundTotal),
    roundingAdjustment: toMoney(roundingAdjustment),
    grandTotal: toMoney(grandTotal),
  };
}
