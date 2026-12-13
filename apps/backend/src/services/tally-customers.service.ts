import type { PrismaClient } from '@prisma/client';
import { AppError, ErrorCodes } from '@voxinvoice/shared';
import { sameTallyBuyer } from '@voxinvoice/shared/tally-commands';
import type { readTallyCustomers } from '@voxinvoice/shared/tally-masters';
import { gstStateCode } from '../lib/gst-state.js';
import type { ConnectorGateway } from './connector-gateway.js';
import { recordAuditLog } from './audit.service.js';

export type TallyCustomer = ReturnType<typeof readTallyCustomers>[number];

export async function ensureInvoiceBuyerLedger(prisma: PrismaClient, gateway: ConnectorGateway, params: {
  businessId: string; userId: string; companyName: string; correlationId: string;
  buyer: { id: string; name: string; billingAddress: string; state: string; stateCode: string; status: string;
    gstin: string | null; tallyLedgerId: string | null; mobile: string | null; email: string | null };
}) {
  const { buyer, businessId, companyName, correlationId } = params;
  if (buyer.tallyLedgerId) return buyer.tallyLedgerId;
  const conflict = (userMessage: string) => new AppError({ errorCode: ErrorCodes.CUSTOMER_UNVERIFIED, category: 'VALIDATION',
    httpStatus: 409, correlationId, retryEligible: false, userMessage,
    recommendedAction: 'Refresh Customers and verify the buyer details before retrying from All Invoices.' });
  if (buyer.status !== 'ACTIVE' || !buyer.billingAddress.trim() || !buyer.stateCode || gstStateCode(buyer.state) !== buyer.stateCode) {
    throw conflict('Complete the buyer’s billing address and state before creating the TallyPrime ledger.');
  }
  const customer = { name: buyer.name, address: buyer.billingAddress, state: buyer.state, gstin: buyer.gstin ?? undefined,
    mobile: buyer.mobile ?? undefined, email: buyer.email ?? undefined };
  const { ledger } = await gateway.sendCommand<{ ledger: TallyCustomer }>(businessId, 'tally.ensure_customer',
    { companyName, customer }, correlationId, 40_000);
  if (typeof ledger?.tallyLedgerId !== 'string' || !ledger.tallyLedgerId.trim() || typeof ledger.address !== 'string' ||
      typeof ledger.state !== 'string' || !sameTallyBuyer(customer, ledger)) {
    throw conflict('The TallyPrime ledger does not match the approved buyer name, billing address, state or GSTIN.');
  }

  try {
    return await prisma.$transaction(async tx => {
      const identity = { id: buyer.id, businessId, name: buyer.name, status: 'ACTIVE' as const,
        billingAddress: buyer.billingAddress, state: buyer.state, stateCode: buyer.stateCode, gstin: buyer.gstin };
      const linked = await tx.customer.updateMany({ where: { ...identity, tallyLedgerId: null },
        data: { tallyLedgerId: ledger.tallyLedgerId, lastSyncedAt: new Date() } });
      if (linked.count) {
        await recordAuditLog(tx as unknown as PrismaClient, { businessId, userId: params.userId, correlationId,
          action: 'INVOICE_BUYER_TALLY_LINKED', entityType: 'CUSTOMER', entityId: buyer.id }, true);
      } else if (!await tx.customer.findFirst({ where: { ...identity, tallyLedgerId: ledger.tallyLedgerId }, select: { id: true } })) {
        throw conflict('The buyer record changed before the TallyPrime ledger could be linked.');
      }
      return ledger.tallyLedgerId;
    });
  } catch (error) {
    if ((error as { code?: string } | null)?.code === 'P2002') throw conflict('This TallyPrime ledger is already linked to another buyer record.');
    throw error;
  }
}

export async function syncTallyCustomers(prisma: PrismaClient, gateway: ConnectorGateway, businessId: string, companyName: string, correlationId: string, customerName?: string) {
  const result = await gateway.sendCommand<{ ledgers: TallyCustomer[] }>(businessId, 'tally.fetch_customers',
    { companyName, ...(customerName ? { customerNames: [customerName] } : {}) }, correlationId);
  const syncedAt = new Date();
  let syncedCount = 0;
  let needsReview = 0;
  for (const ledger of result.ledgers) {
    const stateCode = gstStateCode(ledger.state);
    const consistent = stateCode && (!ledger.gstin || ledger.gstin.startsWith(stateCode));
    const status = consistent && ledger.address ? 'ACTIVE' : 'UNVERIFIED';
    const data = {
      name: ledger.name, gstin: ledger.gstin ?? null, state: ledger.state, stateCode: consistent ? stateCode : '',
      billingAddress: ledger.address, email: ledger.email || null, mobile: ledger.mobile || null,
    };
    const where = { businessId_tallyLedgerId: { businessId, tallyLedgerId: ledger.tallyLedgerId } };
    const existing = await prisma.customer.findUnique({ where });
    const nextStatus = existing?.status === 'INACTIVE' ? 'INACTIVE' : status;
    if (existing && existing.status === nextStatus && existing.name === data.name && existing.gstin === data.gstin &&
        existing.state === data.state && existing.stateCode === data.stateCode && existing.billingAddress === data.billingAddress &&
        existing.email === data.email && existing.mobile === data.mobile) {
      syncedCount++;
      if (status === 'UNVERIFIED') needsReview++;
      continue;
    }
    await prisma.customer.upsert({
      where, create: { businessId, tallyLedgerId: ledger.tallyLedgerId, ...data, lastSyncedAt: syncedAt, status },
      update: { ...data, lastSyncedAt: syncedAt, status: nextStatus },
    });
    syncedCount++;
    if (status === 'UNVERIFIED') needsReview++;
  }
  return { syncedCount, needsReview };
}
