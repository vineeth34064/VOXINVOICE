import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { AppError, ErrorCodes } from '@voxinvoice/shared';
import { env } from '../config/env.js';
import { gstStateCode } from '../lib/gst-state.js';

export const EInvoicePolicySchema = z.enum(['REQUIRED', 'NOT_REQUIRED']);

export function rejectUnallocatedAdjustments(discount: string, charges: string, correlationId: string): void {
  if (Number(discount) === 0 && Number(charges) === 0) return;
  throw issuanceError(correlationId, 'Invoice-wide adjustments need a GST allocation before they can be used.', 'Use a documented line discount. Handle taxable charges and older adjusted drafts in your GST accounting workflow.', 422);
}

function issuanceError(correlationId: string, userMessage: string, recommendedAction: string, httpStatus = 409): AppError {
  return new AppError({ errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', correlationId,
    httpStatus, retryEligible: false, userMessage, recommendedAction });
}

export function isTaxInvoiceNumber(number?: string | null): boolean {
  return typeof number === 'string' && /^[A-Za-z0-9/-]{1,16}$/.test(number);
}

export function isGstinForState(gstin: string | null, stateCode: string): boolean {
  if (!gstin || !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin) || !gstin.startsWith(stateCode)) return false;
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const sum = [...gstin.slice(0, -1)].reduce((total, character, index) => {
    const weighted = alphabet.indexOf(character) * (index % 2 + 1);
    return total + Math.floor(weighted / 36) + weighted % 36;
  }, 0);
  return alphabet[(36 - sum % 36) % 36] === gstin.at(-1);
}

export async function assertSupportedIssue(
  prisma: PrismaClient,
  draft: {
    businessId: string;
    business: { legalName: string; address: string; state: string; stateCode: string; gstin: string | null };
    customer: { name: string; billingAddress: string; shippingAddress: string | null; state: string; stateCode: string; gstin: string | null };
    items: { hsnCode: string; gstRatePercent: { toString(): string } }[];
  },
  correlationId: string,
): Promise<void> {
  const { business, customer } = draft;
  if (customer.shippingAddress?.trim() && customer.shippingAddress.trim() !== customer.billingAddress.trim()) {
    throw issuanceError(correlationId, 'This invoice has a separate delivery address.', 'Confirm the statutory place of supply in your GST accounting workflow before issuing the invoice.');
  }
  if (env.NODE_ENV !== 'production') return;
  if (!business.legalName.trim() || !business.address.trim() ||
      gstStateCode(business.state) !== business.stateCode || !isGstinForState(business.gstin, business.stateCode)) {
    throw issuanceError(correlationId, 'The seller’s GST registration details are incomplete or inconsistent.', 'Verify the registered legal name, address, state, and GSTIN.');
  }
  if (!customer.name.trim() || !customer.billingAddress.trim() || gstStateCode(customer.state) !== customer.stateCode ||
      (customer.gstin && !isGstinForState(customer.gstin, customer.stateCode))) {
    throw issuanceError(correlationId, 'The buyer’s GST or delivery details are incomplete or inconsistent.', 'Verify the buyer ledger and the place of supply.');
  }
  if (business.stateCode === customer.stateCode && ['04', '26', '31', '35', '38'].includes(business.stateCode)) {
    throw issuanceError(correlationId, 'This intra-territory sale needs UTGST treatment.', 'Issue the invoice through a workflow configured for UTGST.');
  }
  if (draft.items.some(item => !/^\d{6}(?:\d{2})?$/.test(item.hsnCode) || Number(item.gstRatePercent) === 0)) {
    throw issuanceError(correlationId, 'This invoice contains an unsupported HSN or zero-rated line.', 'Use the verified six- or eight-digit goods HSN. Handle nil-rated, exempt and export supplies in your GST accounting workflow.');
  }
  if (!customer.gstin) return;
  const setting = await prisma.systemSetting.findUnique({
    where: { businessId_key: { businessId: draft.businessId, key: 'Gst.EInvoicePolicy' } },
    select: { value: true },
  });
  if (setting?.value === 'NOT_REQUIRED') return;
  throw issuanceError(correlationId, setting?.value === 'REQUIRED'
    ? 'An IRP-registered e-invoice is required for this supply.'
    : 'Confirm your business’s GST e-invoicing applicability before issuing registered-buyer invoices.',
  'Review the owner’s compliance settings. Use an IRP-enabled workflow when e-invoicing applies.');
}
