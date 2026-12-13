import crypto from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  AppError,
  ErrorCodes,
  calculateInvoice,
  type BuyerBillingDetails,
  type InvoiceItemInput,
  type RoleName,
} from '@voxinvoice/shared';
import { computeDraftContentHash } from '@voxinvoice/shared/hash';
import { normalizeStockUnit } from '../lib/stock-unit.js';
import { recordAuditLog } from './audit.service.js';
import { isGstinForState, rejectUnallocatedAdjustments } from './issuance-policy.js';
import { gstStateCode } from '../lib/gst-state.js';

function checkedStockUnit(requested: string | undefined, configured: string, product: string, correlationId: string): string {
  if (!requested || normalizeStockUnit(requested) === normalizeStockUnit(configured)) return configured;
  throw new AppError({
    errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', correlationId, httpStatus: 422, retryEligible: false,
    userMessage: `${product} is priced per ${configured} in the stock master. The requested unit was ${requested}.`,
    recommendedAction: 'Select a stock item with the correct unit or enter the quantity in the configured unit.',
  });
}

function authorizeInvoicePrices(items: InvoiceItemInput[] | undefined, usesOwnerPricing: boolean | undefined, userRole: RoleName | undefined, correlationId: string) {
  if (!items?.some(item => item.ownerUnitPrice !== undefined)) return;
  if (usesOwnerPricing && userRole) return;
  throw new AppError({
    errorCode: ErrorCodes.AUTH_FORBIDDEN, category: 'AUTHORIZATION', httpStatus: 403, correlationId, retryEligible: false,
    userMessage: 'Selling price overrides require an invoice-specific pricing draft.',
    recommendedAction: 'Enter the selling prices in Voice Workspace or All Invoices.',
  });
}

function invoiceUnitPrice(item: InvoiceItemInput, product: { name: string; sellingPrice: { toString(): string }; catalogPriceMissing: boolean },
  usesOwnerPricing: boolean | undefined, correlationId: string) {
  if (usesOwnerPricing) return item.ownerUnitPrice ?? '0';
  if (product.catalogPriceMissing) throw new AppError({
    errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', httpStatus: 422, correlationId, retryEligible: false,
    userMessage: `No standard selling price is configured for ${product.name}.`,
    recommendedAction: 'Use Voice Workspace to request an owner price or configure a selling price in the stock master.',
  });
  return product.sellingPrice.toString();
}

async function findOrStageBuyer(db: Prisma.TransactionClient, businessId: string, spokenName: string, correlationId: string) {
  const name = spokenName.normalize('NFC').trim().replace(/\s+/gu, ' ');
  const existing = await db.customer.findMany({
    where: { businessId, name: { equals: name, mode: 'insensitive' } }, take: 2,
  });
  if (existing.length > 1) throw new AppError({
    errorCode: ErrorCodes.CUSTOMER_UNVERIFIED, category: 'VALIDATION', httpStatus: 409, correlationId,
    userMessage: 'More than one customer has this name. Select the correct customer.',
    recommendedAction: 'Review the customer matches before saving.', retryEligible: false,
  });
  if (existing[0]) return existing[0];
  // Use one business-scoped ID per normalized name so concurrent drafts reuse the buyer.
  const bytes = crypto.createHash('sha256').update(JSON.stringify([businessId, name.toLowerCase()])).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return db.customer.upsert({
    where: { id }, update: { id },
    create: { id, businessId, name, billingAddress: '', state: '', stateCode: '', status: 'UNVERIFIED' },
  });
}

function buyerBillingState(details: BuyerBillingDetails, correlationId: string) {
  const stateCode = gstStateCode(details.state);
  if (!stateCode || (details.gstin && !isGstinForState(details.gstin, stateCode))) {
    throw new AppError({ errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', httpStatus: 422,
      correlationId, retryEligible: false,
      userMessage: 'Enter a valid billing state and a GSTIN that matches it, if the buyer is registered.',
      recommendedAction: 'Review the buyer’s billing state and registration details.' });
  }
  return stateCode;
}

async function confirmStagedBuyer(tx: Prisma.TransactionClient, buyerId: string, details: BuyerBillingDetails, stateCode: string,
  params: { businessId: string; userId: string; correlationId: string }) {
  const data = { billingAddress: details.billingAddress, state: details.state, stateCode, gstin: details.gstin ?? null, status: 'ACTIVE' as const };
  const confirmed = await tx.customer.updateMany({
    where: { id: buyerId, businessId: params.businessId, status: 'UNVERIFIED', tallyLedgerId: null },
    data,
  });
  if (!confirmed.count) throw new AppError({ errorCode: ErrorCodes.CUSTOMER_UNVERIFIED, category: 'VALIDATION', httpStatus: 409,
    correlationId: params.correlationId, retryEligible: true, userMessage: 'The buyer details changed.',
    recommendedAction: 'Refresh the invoice and verify the buyer.' });
  await recordAuditLog(tx as unknown as PrismaClient, { businessId: params.businessId, userId: params.userId,
    correlationId: params.correlationId, action: 'INVOICE_BUYER_DETAILS_CONFIRMED', entityType: 'CUSTOMER', entityId: buyerId });
  return data;
}

export async function createInvoiceDraft(
  prisma: PrismaClient,
  params: {
    businessId: string;
    userId: string;
    userRole?: RoleName;
    customerId?: string;
    draftBuyerName?: string;
    newBuyerDetails?: BuyerBillingDetails;
    items: InvoiceItemInput[];
    usesOwnerPricing?: boolean;
    invoiceDiscountAmount?: string;
    additionalCharges?: string;
    paymentTerms?: string;
    notes?: string;
    correlationId: string;
    ipAddress?: string;
  },
) {
  authorizeInvoicePrices(params.items, params.usesOwnerPricing, params.userRole, params.correlationId);
  return prisma.$transaction(tx => persistInvoiceDraft(tx, params));
}

async function persistInvoiceDraft(
  tx: Prisma.TransactionClient,
  params: Parameters<typeof createInvoiceDraft>[1],
) {
  rejectUnallocatedAdjustments(params.invoiceDiscountAmount ?? '0', params.additionalCharges ?? '0', params.correlationId);
  const details = params.newBuyerDetails;
  if (details && (!params.userRole || !params.draftBuyerName)) {
    throw new AppError({ errorCode: ErrorCodes.AUTH_FORBIDDEN, category: 'AUTHORIZATION', httpStatus: 403,
      correlationId: params.correlationId, retryEligible: false, userMessage: 'Sign in and enter the name of the buyer to add their billing details.',
      recommendedAction: 'Use Voice Workspace to enter the buyer name and billing details.' });
  }
  const enteredStateCode = details ? buyerBillingState(details, params.correlationId) : undefined;
  const business = await tx.business.findUnique({ where: { id: params.businessId } });
  if (!business) {
    throw new AppError({
      errorCode: ErrorCodes.VALIDATION_FAILED,
      category: 'VALIDATION',
      userMessage: 'Business profile not found.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Verify business setup.',
      httpStatus: 404,
    });
  }
  if (!/^\d{2}$/.test(business.stateCode)) {
    throw new AppError({
      errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', correlationId: params.correlationId,
      userMessage: 'The seller’s GST state is unavailable.', recommendedAction: 'Verify the seller state and retry.',
      httpStatus: 409, retryEligible: true,
    });
  }

  let customer = params.draftBuyerName ? await findOrStageBuyer(tx, params.businessId, params.draftBuyerName, params.correlationId) : await tx.customer.findFirst({
    where: { id: params.customerId, businessId: params.businessId },
  });
  if (!customer) {
    throw new AppError({
      errorCode: ErrorCodes.CUSTOMER_NOT_FOUND,
      category: 'VALIDATION',
      userMessage: 'Selected customer was not found.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Select an existing verified customer.',
      httpStatus: 404,
    });
  }
  if (details && enteredStateCode) {
    if (customer.status === 'UNVERIFIED' && !customer.tallyLedgerId) {
      customer = { ...customer, ...await confirmStagedBuyer(tx, customer.id, details, enteredStateCode, params) };
    } else if (customer.status !== 'ACTIVE' || customer.stateCode !== enteredStateCode ||
        customer.billingAddress.trim() !== details.billingAddress || customer.gstin !== (details.gstin ?? null)) {
      throw new AppError({ errorCode: ErrorCodes.CUSTOMER_UNVERIFIED, category: 'VALIDATION', httpStatus: 409,
        correlationId: params.correlationId, retryEligible: false,
        userMessage: 'A customer with this name already exists and needs review before using these billing details.',
        recommendedAction: 'Confirm the existing customer or enter the correct new buyer name.' });
    }
  }
  const needsBuyerDetails = Boolean(params.draftBuyerName && customer.status === 'UNVERIFIED');
  if (customer.status !== 'ACTIVE' && !needsBuyerDetails) {
    throw new AppError({
      errorCode: ErrorCodes.CUSTOMER_UNVERIFIED,
      category: 'VALIDATION',
      userMessage: `Customer "${customer.name}" is ${customer.status} and cannot be invoiced.`,
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Activate or verify the customer record before creating an invoice.',
      httpStatus: 400,
    });
  }

  const productIds = [...new Set(params.items.map((i) => i.productId))];
  const products = await tx.product.findMany({
    where: { id: { in: productIds }, businessId: params.businessId },
  });
  const productMap = new Map(products.map((p) => [p.id, p]));

  const calcInputs = params.items.map((item) => {
    const product = productMap.get(item.productId);
    if (!product) {
      throw new AppError({
        errorCode: ErrorCodes.PRODUCT_NOT_FOUND,
        category: 'VALIDATION',
        userMessage: `Product ${item.productId} not found.`,
        correlationId: params.correlationId,
        retryEligible: false,
        recommendedAction: 'Select a valid product from the catalogue.',
        httpStatus: 404,
      });
    }
    if (!product.isActive) {
      throw new AppError({
        errorCode: ErrorCodes.PRODUCT_INACTIVE,
        category: 'VALIDATION',
        userMessage: `Product "${product.name}" (SKU: ${product.sku}) is inactive.`,
        correlationId: params.correlationId,
        retryEligible: false,
        recommendedAction: 'Activate the product or choose an active SKU.',
        httpStatus: 400,
      });
    }
    if (item.expectedStock &&
        (item.expectedStock.hsnCode !== product.hsnCode ||
         (!params.usesOwnerPricing && Number(item.expectedStock.unitPrice) !== Number(product.sellingPrice)) ||
         Number(item.expectedStock.gstRatePercent) !== Number(product.gstRatePercent))) {
      throw new AppError({
        errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', correlationId: params.correlationId,
        userMessage: `The price, HSN or GST for "${product.name}" changed. Refresh the invoice preview and review the updated details.`,
        recommendedAction: 'Run the invoice command again to review the current stock details.',
        httpStatus: 409, retryEligible: true,
      });
    }
    return {
      productId: product.id,
      sku: product.sku,
      productName: product.name,
      hsnCode: product.hsnCode,
      unit: checkedStockUnit(item.unit, product.unit, product.name, params.correlationId),
      quantity: item.quantity,
      unitPrice: invoiceUnitPrice(item, product, params.usesOwnerPricing, params.correlationId),
      gstRatePercent: product.gstRatePercent.toString(),
      discountPercent: item.discountPercent ?? '0',
    };
  });

  const calculation = calculateInvoice({
    businessStateCode: business.stateCode,
    customerStateCode: needsBuyerDetails ? business.stateCode : customer.stateCode,
    items: calcInputs,
    invoiceDiscountAmount: params.invoiceDiscountAmount,
    additionalCharges: params.additionalCharges,
    roundToNearestRupee: true,
  });

  const version = 1;
  // The same normalized value must be used for both the signed hash and the
  // persisted draft. Otherwise a customer without credit terms would hash an
  // empty value but store "Immediate", causing a false integrity failure later.
  const paymentTerms = params.paymentTerms ?? customer.creditTerms ?? 'Immediate';
  const contentHash = computeDraftContentHash({
    businessId: params.businessId,
    customerId: customer.id,
    version,
    paymentTerms,
    notes: params.notes,
    usesOwnerPricing: params.usesOwnerPricing,
    calculation,
  });

  const created = await tx.invoiceDraft.create({
    data: {
      businessId: params.businessId,
      customerId: customer.id,
      createdByUserId: params.userId,
      correlationId: params.correlationId,
      version,
      status: needsBuyerDetails ? 'DRAFT' : 'PENDING_APPROVAL',
      supplyType: calculation.supplyType,
      subtotalGross: calculation.subtotalGross,
      totalLineDiscount: calculation.totalLineDiscount,
      invoiceDiscountAmount: calculation.invoiceDiscountAmount,
      taxableSubtotal: calculation.taxableSubtotal,
      cgstTotal: calculation.cgstTotal,
      sgstTotal: calculation.sgstTotal,
      igstTotal: calculation.igstTotal,
      totalTax: calculation.totalTax,
      additionalCharges: calculation.additionalCharges,
      roundingAdjustment: calculation.roundingAdjustment,
      grandTotal: calculation.grandTotal,
      paymentTerms,
      notes: params.notes,
      usesOwnerPricing: params.usesOwnerPricing,
      contentHash,
      items: {
        create: calculation.items.map((item) => ({
          productId: item.productId,
          sku: item.sku,
          productName: item.productName,
          hsnCode: item.hsnCode,
          unit: item.unit,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          discountPercent: item.discountPercent,
          discountAmount: item.discountAmount,
          taxableValue: item.taxableValue,
          gstRatePercent: item.gstRatePercent,
          cgstAmount: item.cgstAmount,
          sgstAmount: item.sgstAmount,
          igstAmount: item.igstAmount,
          lineTotal: item.lineTotal,
        })),
      },
    },
    include: { customer: true, items: true, approvals: true },
  });

  await recordAuditLog(tx as unknown as PrismaClient, {
    businessId: params.businessId,
    userId: params.userId,
    correlationId: params.correlationId,
    action: 'INVOICE_DRAFT_CREATED',
    entityType: 'INVOICE_DRAFT',
    entityId: created.id,
    metadata: {
      version,
      contentHash,
      grandTotal: calculation.grandTotal,
      customerId: customer.id,
    },
    ipAddress: params.ipAddress,
  });

  return created;
}

export async function updateInvoiceDraft(
  prisma: PrismaClient,
  params: {
    businessId: string;
    userId: string;
    userRole?: RoleName;
    draftId: string;
    expectedVersion?: number;
    newBuyerDetails?: BuyerBillingDetails;
    customerId?: string;
    items?: InvoiceItemInput[];
    invoiceDiscountAmount?: string;
    additionalCharges?: string;
    paymentTerms?: string;
    notes?: string;
    correlationId: string;
    ipAddress?: string;
  },
) {
  const existing = await prisma.invoiceDraft.findFirst({
    where: { id: params.draftId, businessId: params.businessId },
    include: { items: true },
  });
  if (!existing) {
    throw new AppError({
      errorCode: ErrorCodes.VALIDATION_FAILED,
      category: 'VALIDATION',
      userMessage: 'Invoice draft not found.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Refresh the drafts list.',
      httpStatus: 404,
    });
  }

  if (['POSTED', 'POSTING', 'POSTING_UNKNOWN'].includes(existing.status)) {
    throw new AppError({
      errorCode: ErrorCodes.VALIDATION_FAILED,
      category: 'PERMANENT',
      userMessage: 'Posted or in-flight invoices cannot be modified.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Create a credit/debit note or a new invoice.',
      httpStatus: 409,
    });
  }

  authorizeInvoicePrices(params.items, existing.usesOwnerPricing, params.userRole, params.correlationId);
  if (params.newBuyerDetails && !params.userRole) {
    throw new AppError({ errorCode: ErrorCodes.AUTH_FORBIDDEN, category: 'AUTHORIZATION', httpStatus: 403,
      correlationId: params.correlationId, retryEligible: false,
      userMessage: 'Sign in to complete the new buyer’s details.',
      recommendedAction: 'Open the draft from the signed-in workspace.' });
  }
  if ((params.expectedVersion !== undefined && params.expectedVersion !== existing.version) ||
      (params.newBuyerDetails && params.expectedVersion === undefined) ||
      (existing.usesOwnerPricing && params.items?.some(item => item.ownerUnitPrice !== undefined) && params.expectedVersion === undefined)) {
    throw new AppError({ errorCode: ErrorCodes.APPROVAL_HASH_MISMATCH, category: 'VALIDATION', httpStatus: 409,
      correlationId: params.correlationId, retryEligible: true,
      userMessage: 'Refresh the invoice before saving prices for the current draft version.',
      recommendedAction: 'Open the latest draft and enter the prices again.' });
  }

  const business = await prisma.business.findUniqueOrThrow({ where: { id: params.businessId } });
  rejectUnallocatedAdjustments(params.invoiceDiscountAmount ?? existing.invoiceDiscountAmount.toString(),
    params.additionalCharges ?? existing.additionalCharges.toString(), params.correlationId);
  const targetCustomerId = params.customerId ?? existing.customerId;
  const buyer = await prisma.customer.findFirst({
    where: { id: targetCustomerId, businessId: params.businessId },
  });
  const details = params.newBuyerDetails;
  const completingBuyer = details && existing.status === 'DRAFT' && targetCustomerId === existing.customerId &&
    buyer?.status === 'UNVERIFIED' && !buyer.tallyLedgerId;
  if (!buyer || (details ? !completingBuyer : buyer.status !== 'ACTIVE')) {
    throw new AppError({
      errorCode: ErrorCodes.CUSTOMER_UNVERIFIED,
      category: 'VALIDATION',
      userMessage: details ? 'This buyer is already linked or was updated. Refresh the draft and use the current buyer.' : 'Customer not found or not active.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Select an active customer.',
      httpStatus: 400,
    });
  }
  const stateCode = details ? buyerBillingState(details, params.correlationId) : buyer.stateCode;
  if (!stateCode) {
    throw new AppError({ errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', httpStatus: 422,
      correlationId: params.correlationId, retryEligible: false,
      userMessage: 'Enter a valid billing state and a GSTIN that matches it, if the buyer is registered.',
      recommendedAction: 'Review the buyer’s billing state and registration details.' });
  }

  const itemInputs: InvoiceItemInput[] =
    params.items ??
    existing.items.map((it) => ({
      productId: it.productId,
      quantity: it.quantity.toString(),
      unit: it.unit,
      discountPercent: it.discountPercent.toString(),
      ...(existing.usesOwnerPricing && Number(it.unitPrice) > 0 ? { ownerUnitPrice: it.unitPrice.toString() } : {}),
    }));

  const products = await prisma.product.findMany({
    where: { id: { in: itemInputs.map((i) => i.productId) }, businessId: params.businessId, isActive: true },
  });
  const productMap = new Map(products.map((p) => [p.id, p]));

  const calcInputs = itemInputs.map((item) => {
    const product = productMap.get(item.productId);
    if (!product) {
      throw new AppError({
        errorCode: ErrorCodes.PRODUCT_NOT_FOUND,
        category: 'VALIDATION',
        userMessage: `Product ${item.productId} not found or inactive.`,
        correlationId: params.correlationId,
        retryEligible: false,
        recommendedAction: 'Choose an active product.',
        httpStatus: 400,
      });
    }
    return {
      productId: product.id,
      sku: product.sku,
      productName: product.name,
      hsnCode: product.hsnCode,
      unit: checkedStockUnit(item.unit, product.unit, product.name, params.correlationId),
      quantity: item.quantity,
      unitPrice: invoiceUnitPrice(item, product, existing.usesOwnerPricing, params.correlationId),
      gstRatePercent: product.gstRatePercent.toString(),
      discountPercent: item.discountPercent ?? '0',
    };
  });

  const calculation = calculateInvoice({
    businessStateCode: business.stateCode,
    customerStateCode: stateCode,
    items: calcInputs,
    invoiceDiscountAmount: params.invoiceDiscountAmount ?? existing.invoiceDiscountAmount.toString(),
    additionalCharges: params.additionalCharges ?? existing.additionalCharges.toString(),
    roundToNearestRupee: true,
  });

  const nextVersion = existing.version + 1;
  const paymentTerms = params.paymentTerms ?? existing.paymentTerms;
  const notes = params.notes ?? existing.notes;
  const contentHash = computeDraftContentHash({
    businessId: params.businessId,
    customerId: targetCustomerId,
    version: nextVersion,
    paymentTerms,
    notes,
    usesOwnerPricing: existing.usesOwnerPricing,
    calculation,
  });

  return prisma.$transaction(async (tx) => {
    const claimed = await tx.invoiceDraft.updateMany({
      where: { id: existing.id, status: existing.status, version: existing.version, contentHash: existing.contentHash },
      data: { version: nextVersion },
    });
    if (!claimed.count) throw new AppError({
      errorCode: ErrorCodes.APPROVAL_HASH_MISMATCH, category: 'VALIDATION', httpStatus: 409,
      correlationId: params.correlationId, retryEligible: false,
      userMessage: 'This invoice changed or posting started while you were editing.',
      recommendedAction: 'Refresh the invoice to see its current status.',
    });
    if (details) {
      await confirmStagedBuyer(tx, buyer.id, details, stateCode, params);
    }
    // Invalidate all previous approvals whenever the draft changes
    await tx.approval.updateMany({
      where: { draftId: existing.id, isInvalidated: false },
      data: { isInvalidated: true },
    });

    await tx.invoiceItem.deleteMany({ where: { draftId: existing.id } });

    const updated = await tx.invoiceDraft.update({
      where: { id: existing.id },
      data: {
        customerId: targetCustomerId,
        version: nextVersion,
        status: 'PENDING_APPROVAL',
        supplyType: calculation.supplyType,
        subtotalGross: calculation.subtotalGross,
        totalLineDiscount: calculation.totalLineDiscount,
        invoiceDiscountAmount: calculation.invoiceDiscountAmount,
        taxableSubtotal: calculation.taxableSubtotal,
        cgstTotal: calculation.cgstTotal,
        sgstTotal: calculation.sgstTotal,
        igstTotal: calculation.igstTotal,
        totalTax: calculation.totalTax,
        additionalCharges: calculation.additionalCharges,
        roundingAdjustment: calculation.roundingAdjustment,
        grandTotal: calculation.grandTotal,
        paymentTerms,
        notes,
        contentHash,
        items: {
          create: calculation.items.map((item) => ({
            productId: item.productId,
            sku: item.sku,
            productName: item.productName,
            hsnCode: item.hsnCode,
            unit: item.unit,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            discountPercent: item.discountPercent,
            discountAmount: item.discountAmount,
            taxableValue: item.taxableValue,
            gstRatePercent: item.gstRatePercent,
            cgstAmount: item.cgstAmount,
            sgstAmount: item.sgstAmount,
            igstAmount: item.igstAmount,
            lineTotal: item.lineTotal,
          })),
        },
      },
      include: { customer: true, items: true, approvals: true },
    });

    await recordAuditLog(tx as unknown as PrismaClient, {
      businessId: params.businessId,
      userId: params.userId,
      correlationId: params.correlationId,
      action: 'INVOICE_DRAFT_UPDATED',
      entityType: 'INVOICE_DRAFT',
      entityId: updated.id,
      metadata: {
        previousVersion: existing.version,
        newVersion: nextVersion,
        newHash: contentHash,
        grandTotal: calculation.grandTotal,
      },
      ipAddress: params.ipAddress,
    });

    return updated;
  });
}

export async function decideInvoiceApproval(
  prisma: PrismaClient,
  params: {
    businessId: string;
    userId: string;
    userRole: RoleName;
    draftId: string;
    decision: 'APPROVED' | 'REJECTED';
    expectedContentHash: string;
    expectedVersion: number;
    comment?: string;
    correlationId: string;
    ipAddress?: string;
  },
) {
  if (params.userRole !== 'OWNER') {
    throw new AppError({
      errorCode: ErrorCodes.AUTH_FORBIDDEN,
      category: 'AUTHORIZATION',
      userMessage: 'Only an authenticated Owner can approve or reject invoice drafts.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Request the shop owner to review and approve this draft.',
      httpStatus: 403,
    });
  }

  const draft = await prisma.invoiceDraft.findFirst({
    where: { id: params.draftId, businessId: params.businessId },
    include: { items: { select: { unitPrice: true } } },
  });
  if (!draft) {
    throw new AppError({
      errorCode: ErrorCodes.VALIDATION_FAILED,
      category: 'VALIDATION',
      userMessage: 'Invoice draft not found.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Refresh the approval queue.',
      httpStatus: 404,
    });
  }

  if (draft.version !== params.expectedVersion || draft.contentHash !== params.expectedContentHash) {
    throw new AppError({
      errorCode: ErrorCodes.APPROVAL_HASH_MISMATCH,
      category: 'VALIDATION',
      userMessage: 'Draft content changed after you opened it. Please review the latest version.',
      correlationId: params.correlationId,
      retryEligible: true,
      recommendedAction: 'Reload the draft and approve the updated version.',
      httpStatus: 409,
    });
  }

  if (draft.status === 'DRAFT' && params.decision === 'APPROVED') {
    throw new AppError({
      errorCode: ErrorCodes.CUSTOMER_UNVERIFIED, category: 'VALIDATION', httpStatus: 409, correlationId: params.correlationId,
      retryEligible: false, userMessage: 'Complete the buyer details and recalculate this draft before approving it.',
      recommendedAction: 'Open the draft in All Invoices and complete the buyer details.',
    });
  }
  if (params.decision === 'APPROVED' && draft.usesOwnerPricing && draft.items.some(item => Number(item.unitPrice) <= 0)) {
    throw new AppError({ errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', httpStatus: 409,
      correlationId: params.correlationId, retryEligible: false,
      userMessage: 'Set a selling price for every line before approving this invoice.',
      recommendedAction: 'Enter the prices in Invoice Approvals and review the recalculated total.' });
  }

  // Check self-approval policy if owner created it? Owners are allowed to approve their own drafts;
  // Staff cannot approve at all unless explicitly configured, which is already blocked above.
  const newStatus = params.decision === 'APPROVED' ? 'APPROVED' : 'REJECTED';

  return prisma.$transaction(async (tx) => {
    const claimed = await tx.invoiceDraft.updateMany({
      where: { id: draft.id, status: 'PENDING_APPROVAL', version: draft.version, contentHash: draft.contentHash },
      data: { status: newStatus },
    });
    if (!claimed.count) throw new AppError({
      errorCode: ErrorCodes.APPROVAL_HASH_MISMATCH, category: 'VALIDATION', httpStatus: 409,
      correlationId: params.correlationId, retryEligible: false,
      userMessage: 'This invoice has already been reviewed or its contents changed.',
      recommendedAction: 'Refresh the invoice to see its current status.',
    });
    const approval = await tx.approval.create({
      data: {
        businessId: params.businessId,
        draftId: draft.id,
        approvedById: params.userId,
        draftVersion: draft.version,
        approvedHash: draft.contentHash,
        decision: params.decision,
        comment: params.comment,
      },
    });

    const updatedDraft = await tx.invoiceDraft.update({
      where: { id: draft.id },
      data: { status: newStatus },
      include: { customer: true, items: true, approvals: true },
    });

    await recordAuditLog(tx as unknown as PrismaClient, {
      businessId: params.businessId,
      userId: params.userId,
      correlationId: params.correlationId,
      action: params.decision === 'APPROVED' ? 'INVOICE_DRAFT_APPROVED' : 'INVOICE_DRAFT_REJECTED',
      entityType: 'INVOICE_DRAFT',
      entityId: draft.id,
      metadata: {
        approvalId: approval.id,
        version: draft.version,
        approvedHash: draft.contentHash,
        comment: params.comment,
      },
      ipAddress: params.ipAddress,
    });

    return { draft: updatedDraft, approval };
  });
}

export function generateIdempotencyKey(): string {
  return crypto.randomUUID();
}
