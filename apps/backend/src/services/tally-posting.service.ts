import type { PrismaClient } from '@prisma/client';
import { AppError, ErrorCodes, calculateInvoice } from '@voxinvoice/shared';
import { computeDraftContentHash } from '@voxinvoice/shared/hash';
import { educationalVoucherDateError, tallyDate } from '@voxinvoice/shared/tally-commands';
import { recordAuditLog } from './audit.service.js';
import type { ConnectorGateway } from './connector-gateway.js';
import { assertSupportedIssue, isTaxInvoiceNumber, rejectUnallocatedAdjustments } from './issuance-policy.js';
import { env } from '../config/env.js';
import { invoiceIdentityKey, snapshotInvoiceIdentity } from './invoice-identity.js';
import { normalizeStockUnit } from '../lib/stock-unit.js';
import { createPostingCapacity } from './tally-posting-capacity.js';
import { ensureInvoiceBuyerLedger } from './tally-customers.service.js';

const postingCapacity = createPostingCapacity(env.TALLY_MAX_CONCURRENT_POSTS);

export interface TallyPostResult {
  posted: boolean;
  voucherNumber?: string;
  voucherGuid?: string;
  rawSummary?: string;
  rejectedReason?: string;
}

export interface TallyVerifyResult {
  verified: boolean;
  voucherNumber?: string;
  voucherGuid?: string;
  voucherDate?: string;
  totalAmount?: string;
}

type PostDraftParams = {
  businessId: string;
  userId: string;
  draftId: string;
  idempotencyKey: string;
  expectedContentHash: string;
  reviewedVersion?: number;
  correlationId: string;
  ipAddress?: string;
};

async function postDraft(
  prisma: PrismaClient,
  gateway: ConnectorGateway,
  params: PostDraftParams,
) {
  // 1. Idempotency check: if voucher already exists for this key, return it without re-posting
  const existingByKey = await prisma.tallyVoucher.findUnique({
    where: { idempotencyKey: params.idempotencyKey },
  });
  if (existingByKey) {
    if (existingByKey.businessId !== params.businessId || existingByKey.draftId !== params.draftId) {
      throw new AppError({ errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', userMessage: 'Posting reference belongs to another invoice.', correlationId: params.correlationId, retryEligible: false, recommendedAction: 'Use the reference assigned to this invoice.', httpStatus: 409 });
    }
    if (existingByKey.verificationStatus !== 'REJECTED') return existingByKey;
  }

  const draft = await prisma.invoiceDraft.findFirst({
    where: { id: params.draftId, businessId: params.businessId },
    include: {
      business: true,
      customer: true,
      items: { include: { product: true } },
      approvals: {
        where: { isInvalidated: false, decision: 'APPROVED' },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
      tallyVoucher: true,
    },
  });

  if (!draft) {
    throw new AppError({
      errorCode: ErrorCodes.VALIDATION_FAILED,
      category: 'VALIDATION',
      userMessage: 'Invoice draft not found.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Check the draft ID.',
      httpStatus: 404,
    });
  }

  if (draft.tallyVoucher && draft.tallyVoucher.verificationStatus !== 'REJECTED') {
    return draft.tallyVoucher;
  }

  // 2. Enforce Owner Approval + Content Hash Binding
  const reviewedHere = params.reviewedVersion !== undefined;
  const activeApproval = draft.approvals[0];
  if (reviewedHere && !['PENDING_APPROVAL', 'APPROVED', 'FAILED'].includes(draft.status)) {
    throw new AppError({ errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', httpStatus: 409,
      correlationId: params.correlationId, retryEligible: false, userMessage: 'Complete the buyer details and review this draft before issuing it.',
      recommendedAction: 'Open the invoice in All Invoices.' });
  }
  if (!reviewedHere && (!['APPROVED', 'FAILED'].includes(draft.status) || !activeApproval)) {
    throw new AppError({
      errorCode: ErrorCodes.APPROVAL_REQUIRED,
      category: 'AUTHORIZATION',
      userMessage: 'Invoice draft must be approved by the Owner before posting to TallyPrime.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Submit the draft to Invoice Approvals and have the Owner approve it.',
      httpStatus: 403,
    });
  }

  if (
    (reviewedHere ? params.reviewedVersion !== draft.version :
      activeApproval?.draftVersion !== draft.version || activeApproval.approvedHash !== draft.contentHash) ||
    draft.contentHash !== params.expectedContentHash
  ) {
    throw new AppError({
      errorCode: ErrorCodes.APPROVAL_HASH_MISMATCH,
      category: 'AUTHORIZATION',
      userMessage: 'The invoice changed after it was opened for review.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Review the latest draft version before issuing it.',
      httpStatus: 409,
    });
  }
  if (reviewedHere && (draft.customer.status !== 'ACTIVE' || (draft.usesOwnerPricing && draft.items.some(item => Number(item.unitPrice) <= 0)))) {
    throw new AppError({ errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', httpStatus: 409,
      correlationId: params.correlationId, retryEligible: false, userMessage: 'Complete the buyer details and set a selling price on every line.',
      recommendedAction: 'Update the draft in All Invoices and review the total.' });
  }

  // 3. Revalidate calculation deterministically before posting
  rejectUnallocatedAdjustments(draft.invoiceDiscountAmount.toString(), draft.additionalCharges.toString(), params.correlationId);
  await assertSupportedIssue(prisma, draft, params.correlationId);
  const recalc = calculateInvoice({
    businessStateCode: draft.business.stateCode,
    customerStateCode: draft.customer.stateCode,
    items: draft.items.map((it) => ({
      productId: it.productId,
      sku: it.sku,
      productName: it.productName,
      hsnCode: it.hsnCode,
      unit: it.unit,
      quantity: it.quantity.toString(),
      unitPrice: it.unitPrice.toString(),
      gstRatePercent: it.gstRatePercent.toString(),
      discountPercent: it.discountPercent.toString(),
    })),
    invoiceDiscountAmount: draft.invoiceDiscountAmount.toString(),
    additionalCharges: draft.additionalCharges.toString(),
    roundToNearestRupee: true,
  });

  const recomputedHash = computeDraftContentHash({
    businessId: draft.businessId,
    customerId: draft.customerId,
    version: draft.version,
    paymentTerms: draft.paymentTerms,
    notes: draft.notes,
    usesOwnerPricing: draft.usesOwnerPricing,
    calculation: recalc,
  });

  if (recomputedHash !== draft.contentHash) {
    throw new AppError({
      errorCode: ErrorCodes.CALCULATION_INVALID,
      category: 'PERMANENT',
      userMessage: 'Stored draft totals failed recalculation integrity check.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Edit and re-save the draft to recalculate.',
      httpStatus: 409,
    });
  }

  if (gateway.isConnectorOnline?.(draft.businessId) === false) throw new AppError({
    errorCode: ErrorCodes.CONNECTOR_OFFLINE, category: 'INTEGRATION', httpStatus: 503,
    correlationId: params.correlationId, retryEligible: true,
    userMessage: 'The draft is saved. Connect TallyPrime and issue the invoice from All Invoices.',
    recommendedAction: 'Check the connection from TallyPrime Integration.',
  });

  const dateYyyymmdd = tallyDate();
  const health = await gateway.postingHealth?.(draft.businessId, params.correlationId);
  if (health?.companyCountry && health.companyCountry.toLowerCase() !== 'india') {
    throw new AppError({ errorCode: ErrorCodes.TALLY_VOUCHER_REJECTED, category: 'INTEGRATION', httpStatus: 422,
      userMessage: `TallyPrime reports ${health.companyCountry} as the company country. VoxInvoice posting currently supports Indian GST.`,
      correlationId: params.correlationId, retryEligible: false,
      recommendedAction: 'Keep the invoice as a draft until posting is supported for this company country.' });
  }
  const dateError = educationalVoucherDateError(dateYyyymmdd, health?.isEducationalMode);
  if (dateError) {
    throw new AppError({ errorCode: ErrorCodes.TALLY_VOUCHER_REJECTED, category: 'INTEGRATION', httpStatus: 422,
      userMessage: dateError, correlationId: params.correlationId, retryEligible: true,
      recommendedAction: 'The invoice draft is saved. Activate the TallyPrime licence, then retry the draft in All Invoices.' });
  }

  if (env.NODE_ENV === 'production' || env.TALLY_REQUIRE_LIVE_CATALOG === 'true') {
    const companyName = draft.business.tallyCompanyName?.trim();
    const stockNames = [...new Set(draft.items.flatMap(item => item.product.tallyStockItemId ? [item.product.tallyStockItemId] : []))];
    const exported = companyName && stockNames.length && await gateway.sendCommand<{ companyName: string; items: Record<string, unknown>[] }>(
      draft.businessId, 'tally.fetch_stock', { companyName, stockNames }, params.correlationId,
    );
    if (!exported || exported.companyName !== companyName || !Array.isArray(exported.items) || draft.items.some(item => {
      const matches = exported.items.filter(stock => stock.name === item.product.tallyStockItemId);
      const stock = matches[0];
      return matches.length !== 1 || !stock || stock.hasCess === true || stock.hsnCode !== item.hsnCode ||
        typeof stock.unit !== 'string' || normalizeStockUnit(stock.unit) !== normalizeStockUnit(item.unit) ||
        typeof stock.gstRatePercent !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(stock.gstRatePercent) ||
        Number(stock.gstRatePercent) !== Number(item.gstRatePercent) ||
        (!draft.usesOwnerPricing && (stock.sellingPrice === '' || stock.sellingPrice == null || Number(stock.sellingPrice) !== Number(item.unitPrice)));
    })) {
      throw new AppError({ errorCode: ErrorCodes.CALCULATION_INVALID, category: 'VALIDATION', httpStatus: 409,
        correlationId: params.correlationId, retryEligible: false,
        userMessage: 'The reviewed item details no longer match the active TallyPrime stock.',
        recommendedAction: 'Refresh stock and re-save the draft before issuing the invoice.' });
    }
  }

  const customerLedgerId = draft.business.tallyCompanyName ? await ensureInvoiceBuyerLedger(prisma, gateway, {
    businessId: draft.businessId, userId: params.userId, companyName: draft.business.tallyCompanyName,
    correlationId: params.correlationId, buyer: draft.customer,
  }) : draft.customer.tallyLedgerId;

  // 4. Create PENDING voucher record & mark draft POSTING
  const voucherDate = parseTallyDate(dateYyyymmdd)!;
  const voucher = await prisma.$transaction(async (tx) => {
    const claimed = await tx.invoiceDraft.updateMany({
      where: { id: draft.id, status: draft.status, version: draft.version, contentHash: draft.contentHash },
      data: { status: 'POSTING' },
    });
    if (!claimed.count) throw new AppError({
      errorCode: ErrorCodes.APPROVAL_HASH_MISMATCH, category: 'VALIDATION', httpStatus: 409,
      correlationId: params.correlationId, retryEligible: false,
      userMessage: 'This invoice changed or another posting attempt is in progress.',
      recommendedAction: 'Refresh invoice history to see its current status.',
    });
    const key = invoiceIdentityKey(draft.id);
    const value = snapshotInvoiceIdentity({
      business: draft.business,
      customer: { ...draft.customer, shippingAddress: draft.customer.shippingAddress ?? null },
    });
    await tx.systemSetting.upsert({ where: { businessId_key: { businessId: draft.businessId, key } },
      create: { businessId: draft.businessId, key, value }, update: { value } });
    const createdVoucher = draft.tallyVoucher ? await tx.tallyVoucher.update({
      where: { id: draft.tallyVoucher.id },
      data: { verificationStatus: 'PENDING', voucherDate, postedAt: new Date(), rawResponseSummary: null },
    }) : await tx.tallyVoucher.create({
      data: {
        businessId: draft.businessId,
        draftId: draft.id,
        idempotencyKey: params.idempotencyKey,
        voucherDate,
        verificationStatus: 'PENDING',
      },
    });
    await recordAuditLog(tx as unknown as PrismaClient, {
      businessId: draft.businessId,
      userId: params.userId,
      correlationId: params.correlationId,
      action: 'TALLY_POSTING_INITIATED',
      entityType: 'TALLY_VOUCHER',
      entityId: createdVoucher.id,
      metadata: { idempotencyKey: createdVoucher.idempotencyKey, draftId: draft.id,
        ...(reviewedHere ? { reviewedVersion: params.reviewedVersion, reviewedHash: params.expectedContentHash } : {}) },
      ipAddress: params.ipAddress,
    });
    return createdVoucher;
  });

  // 5. Send validated voucher payload to Local Windows Tally Connector
  try {
    const postPayload = {
      idempotencyKey: voucher.idempotencyKey,
      dateYyyymmdd,
      companyName: draft.business.tallyCompanyName ?? draft.business.name,
      voucherType: draft.business.defaultVoucherType,
      customerLedgerName: draft.customer.name,
      customerLedgerId: customerLedgerId ?? undefined,
      placeOfSupply: draft.customer.state,
      supplyType: draft.supplyType,
      grandTotal: draft.grandTotal.toFixed(2),
      invoiceDiscountAmount: recalc.invoiceDiscountAmount,
      additionalCharges: recalc.additionalCharges,
      roundingAdjustment: recalc.roundingAdjustment,
      cgstTotal: draft.cgstTotal.toFixed(2),
      sgstTotal: draft.sgstTotal.toFixed(2),
      igstTotal: draft.igstTotal.toFixed(2),
      narration: `VOXINVOICE Draft ${draft.id} (Ref: ${voucher.idempotencyKey})`,
      items: draft.items.map((it) => ({
        stockItemName: it.product.tallyStockItemId ?? it.productName,
        quantity: it.quantity.toString(),
        unit: it.unit,
        rate: it.unitPrice.toFixed(2),
        discountPercent: it.discountPercent.toString(),
        amount: it.taxableValue.toFixed(2),
      })),
    };

    const postRes = await gateway.sendCommand<TallyPostResult>(
      draft.businessId,
      'tally.post_voucher',
      postPayload,
      params.correlationId,
      25_000,
    );

    if (!postRes.posted) {
      await prisma.$transaction(async tx => {
        await tx.tallyVoucher.update({
          where: { id: voucher.id },
          data: {
            verificationStatus: 'REJECTED',
            rawResponseSummary: postRes.rejectedReason ?? postRes.rawSummary ?? 'Rejected by Tally',
          },
        });
        await tx.invoiceDraft.update({
          where: { id: draft.id },
          data: { status: 'FAILED' },
        });
      });
      throw new AppError({
        errorCode: ErrorCodes.TALLY_VOUCHER_REJECTED,
        category: 'INTEGRATION',
        userMessage: `TallyPrime rejected the voucher: ${postRes.rejectedReason ?? 'Unknown reason'}`,
        correlationId: params.correlationId,
        retryEligible: true,
        recommendedAction: 'Correct the stated issue in VOXINVOICE, then retry from All Invoices.',
        httpStatus: 422,
      });
    }

    // 6. Mandatory Post-Submission Verification Query against TallyPrime
    const verifyRes = await gateway.sendCommand<TallyVerifyResult>(
      draft.businessId,
      'tally.verify_voucher',
      {
        companyName: draft.business.tallyCompanyName ?? draft.business.name,
        idempotencyKey: voucher.idempotencyKey,
        dateYyyymmdd,
        voucherType: postPayload.voucherType,
        customerLedgerName: postPayload.customerLedgerName,
        total: postPayload.grandTotal,
        tax: { cgst: postPayload.cgstTotal, sgst: postPayload.sgstTotal, igst: postPayload.igstTotal },
        voucherNumber: postRes.voucherNumber,
        voucherGuid: postRes.voucherGuid,
      },
      params.correlationId,
      15_000,
    );

    if (!verifyRes.verified || !isTaxInvoiceNumber(verifyRes.voucherNumber) ||
        (postRes.voucherGuid && postRes.voucherGuid !== verifyRes.voucherGuid)) {
      await prisma.$transaction(async tx => {
        await tx.tallyVoucher.update({
          where: { id: voucher.id },
          data: { verificationStatus: 'UNKNOWN', rawResponseSummary: 'Verification query failed' },
        });
        await tx.invoiceDraft.update({
          where: { id: draft.id },
          data: { status: 'POSTING_UNKNOWN' },
        });
      });
      throw new AppError({
        errorCode: ErrorCodes.TALLY_POSTING_UNKNOWN,
        category: 'UNKNOWN_TRANSACTION_STATUS',
        userMessage: 'Voucher submission succeeded but TallyPrime verification did not confirm it.',
        correlationId: params.correlationId,
        retryEligible: false,
        recommendedAction: 'Run voucher reconciliation before retrying to avoid duplicate entries.',
        httpStatus: 502,
      });
    }

    const verifiedVoucher = await prisma.$transaction(async (tx) => {
      const updated = await tx.tallyVoucher.update({
        where: { id: voucher.id },
        data: {
          voucherNumber: verifyRes.voucherNumber,
          voucherGuid: verifyRes.voucherGuid ?? postRes.voucherGuid ?? null,
          voucherDate: parseTallyDate(verifyRes.voucherDate) ?? voucherDate,
          verificationStatus: 'VERIFIED',
          verifiedAt: new Date(),
          rawResponseSummary: postRes.rawSummary ?? 'Verified in TallyPrime',
        },
      });
      await tx.invoiceDraft.update({
        where: { id: draft.id },
        data: { status: 'POSTED' },
      });
      await recordAuditLog(tx as unknown as PrismaClient, {
        businessId: draft.businessId,
        userId: params.userId,
        correlationId: params.correlationId,
        action: 'TALLY_VOUCHER_VERIFIED',
        entityType: 'TALLY_VOUCHER',
        entityId: updated.id,
        metadata: {
          voucherNumber: updated.voucherNumber,
          voucherGuid: updated.voucherGuid,
          draftId: draft.id,
        },
        ipAddress: params.ipAddress,
      });
      return updated;
    });

    return verifiedVoucher;
  } catch (err) {
    if (!(err instanceof AppError && err.errorCode === ErrorCodes.TALLY_VOUCHER_REJECTED)) {
      await prisma.$transaction(async tx => {
        await tx.tallyVoucher.update({
          where: { id: voucher.id },
          data: { verificationStatus: 'UNKNOWN', rawResponseSummary: 'Posting interrupted; reconciliation required.' },
        });
        await tx.invoiceDraft.update({
          where: { id: draft.id },
          data: { status: 'POSTING_UNKNOWN' },
        });
      });
    }
    if (err instanceof AppError) throw err;
    throw new AppError({
      errorCode: ErrorCodes.TALLY_POSTING_UNKNOWN, category: 'UNKNOWN_TRANSACTION_STATUS',
      httpStatus: 502, correlationId: params.correlationId, retryEligible: false,
      userMessage: 'TallyPrime did not confirm this invoice. Check the existing voucher from All Invoices.',
      recommendedAction: 'Verify the existing voucher before another posting attempt.',
    });
  }
}

export async function postApprovedDraftToTally(prisma: PrismaClient, gateway: ConnectorGateway, params: PostDraftParams) {
  const release = postingCapacity.acquire(params.businessId);
  if (!release) {
    throw new AppError({ errorCode: ErrorCodes.TALLY_BUSY, category: 'INTEGRATION', httpStatus: 503,
      correlationId: params.correlationId, retryEligible: true,
      userMessage: 'TallyPrime is processing other invoices. Check the current invoice status before retrying.',
      recommendedAction: 'Wait briefly, then use Save to TallyPrime in All Invoices.' });
  }
  try {
    return await postDraft(prisma, gateway, params);
  } finally {
    release();
  }
}

export function parseTallyDate(value?: string): Date | undefined {
  if (!value || !/^\d{8}$/.test(value)) return undefined;
  const iso = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(iso) ? date : undefined;
}
