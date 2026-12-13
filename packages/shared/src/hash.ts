import { createHash } from 'node:crypto';
import type { InvoiceCalculationResult } from './calculator.js';

export interface CanonicalDraftHashInput {
  businessId: string;
  customerId: string;
  version: number;
  paymentTerms?: string | null;
  notes?: string | null;
  usesOwnerPricing?: boolean;
  calculation: InvoiceCalculationResult;
}

function sortObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortObjectKeys);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = sortObjectKeys((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Computes a deterministic SHA-256 hash of an invoice draft's financial and party payload.
 * Any modification to customer, items, quantities, rates, taxes, or version changes this hash,
 * automatically invalidating any prior owner approval.
 */
export function computeDraftContentHash(input: CanonicalDraftHashInput): string {
  const canonical = sortObjectKeys({
    businessId: input.businessId,
    customerId: input.customerId,
    version: input.version,
    paymentTerms: input.paymentTerms ?? '',
    notes: input.notes ?? '',
    ...(input.usesOwnerPricing ? { usesOwnerPricing: true } : {}),
    calculation: input.calculation,
  });
  const json = JSON.stringify(canonical);
  return createHash('sha256').update(json, 'utf8').digest('hex');
}
