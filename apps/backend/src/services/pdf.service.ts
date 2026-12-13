import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { AppError, ErrorCodes } from '@voxinvoice/shared';
import { env } from '../config/env.js';
import { assertSupportedIssue, isTaxInvoiceNumber, rejectUnallocatedAdjustments } from './issuance-policy.js';
import { savedInvoiceIdentity } from './invoice-identity.js';

export async function privatePdfPath(storedPath: string): Promise<string | undefined> {
  try {
    const [root, file] = await Promise.all([fs.realpath(env.PDF_STORAGE_DIR), fs.realpath(storedPath)]);
    const relative = path.relative(root, file);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) ||
      path.extname(file).toLowerCase() !== '.pdf' || !(await fs.stat(file)).isFile()) return undefined;
    return file;
  } catch {
    return undefined;
  }
}

const small = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function englishNumber(value: number): string {
  if (value < 20) return small[value]!;
  if (value < 100) return tens[Math.floor(value / 10)]! + (value % 10 ? `-${small[value % 10]}` : '');
  const scales: Array<[number, string]> = [[10000000, 'crore'], [100000, 'lakh'], [1000, 'thousand'], [100, 'hundred']];
  for (const [scale, label] of scales) {
    if (value >= scale) return `${englishNumber(Math.floor(value / scale))} ${label}${value % scale ? ` ${englishNumber(value % scale)}` : ''}`;
  }
  return '';
}

export function invoiceAmountInWords(amount: string): string {
  const [rupees, paise] = amount.split('.').map(Number);
  return `Rupees ${englishNumber(rupees ?? 0)}${paise ? ` and ${englishNumber(paise)} paise` : ''} only`;
}

export async function generateVerifiedInvoicePdf(
  prisma: PrismaClient,
  params: { businessId: string; draftId: string; correlationId: string },
): Promise<{ filePath: string; fileName: string }> {
  const draft = await prisma.invoiceDraft.findFirst({
    where: { id: params.draftId, businessId: params.businessId },
    include: {
      business: true,
      customer: true,
      items: true,
      tallyVoucher: true,
    },
  });

  if (!draft) {
    throw new AppError({
      errorCode: ErrorCodes.VALIDATION_FAILED,
      category: 'VALIDATION',
      userMessage: 'Invoice not found.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Verify invoice ID.',
      httpStatus: 404,
    });
  }

  if (!draft.tallyVoucher || draft.tallyVoucher.verificationStatus !== 'VERIFIED' || !isTaxInvoiceNumber(draft.tallyVoucher.voucherNumber)) {
    throw new AppError({
      errorCode: ErrorCodes.PDF_NOT_VERIFIED,
      category: 'AUTHORIZATION',
      userMessage: 'Final invoice PDF cannot be generated until the TallyPrime voucher is verified.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Post and verify the voucher in TallyPrime first.',
      httpStatus: 409,
    });
  }

  const existingPdf = draft.pdfPath && await privatePdfPath(draft.pdfPath);
  if (existingPdf) return { filePath: existingPdf, fileName: path.basename(existingPdf) };
  const savedIdentity = await savedInvoiceIdentity(prisma, draft.businessId, draft.id);
  if (!savedIdentity && env.NODE_ENV === 'production') {
    throw new AppError({ errorCode: ErrorCodes.PDF_NOT_VERIFIED, category: 'VALIDATION', httpStatus: 409,
      correlationId: params.correlationId, retryEligible: false,
      userMessage: 'The original invoice identity is unavailable for this voucher.',
      recommendedAction: 'Retrieve the original invoice from the business’s TallyPrime records.' });
  }
  const { business, customer } = savedIdentity ?? draft;
  rejectUnallocatedAdjustments(draft.invoiceDiscountAmount?.toString() ?? '0', draft.additionalCharges?.toString() ?? '0', params.correlationId);
  await assertSupportedIssue(prisma, { ...draft, business, customer }, params.correlationId);

  await fs.mkdir(env.PDF_STORAGE_DIR, { recursive: true, mode: 0o700 });
  const safeVoucher = (draft.tallyVoucher.voucherNumber ?? draft.id).replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `INV_${safeVoucher.slice(0, 100)}_${draft.id}.pdf`;
  const filePath = path.resolve(env.PDF_STORAGE_DIR, fileName);

  const temporaryPath = path.join(path.dirname(filePath), `.${randomUUID()}.tmp`);
  const stream = createWriteStream(temporaryPath, { flags: 'wx', mode: 0o600 });
  const rendered = new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    stream.once('finish', resolve);
    stream.once('error', reject);
    doc.once('error', reject);
    doc.pipe(stream);

    const pageWidth = 595.28;
    const contentWidth = pageWidth - 80;

    // ── Modern Slate Header Band ─────────────────────────────────────────────
    doc.rect(0, 0, pageWidth, 108).fill('#101820');
    doc.rect(0, 108, pageWidth, 4).fill('#2D8C72');

    doc.fillColor('#F4F1EA').fontSize(18).font('Helvetica-Bold').text(
      business.legalName || business.name,
      40,
      26,
      { width: 320 },
    );
    doc.fillColor('#A5B0B9').fontSize(8.5).font('Helvetica').text(business.address, 40, 50, {
      width: 320,
    });
    doc.text(
      `State: ${business.state} (${business.stateCode})  |  GSTIN: ${business.gstin ?? 'N/A'}`,
      40,
      76,
      { width: 340 },
    );

    // Right Header: TAX INVOICE badge + Voucher No
    doc.roundedRect(415, 24, 140, 24, 4).fill('#2D8C72');
    doc.fillColor('#F4F1EA').fontSize(11).font('Helvetica-Bold').text('TAX INVOICE', 415, 30, {
      width: 140,
      align: 'center',
    });
    doc.fillColor('#C5A879').fontSize(9.5).font('Helvetica-Bold').text(
      `No: ${draft.tallyVoucher!.voucherNumber ?? draft.id.slice(0, 8)}`,
      380,
      58,
      { width: 175, align: 'right' },
    );
    doc.fillColor('#A5B0B9').fontSize(8.5).font('Helvetica').text(
      `Date: ${new Date(draft.tallyVoucher!.voucherDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
      380,
      73,
      { width: 175, align: 'right' },
    );
    doc.text(`Terms: ${draft.paymentTerms ?? 'Immediate'}`, 380, 86, {
      width: 175,
      align: 'right',
    });

    // ── Two-Column Bill To & Supply Info Card ────────────────────────────────
    const cardY = 130;
    doc.roundedRect(40, cardY, 325, 76, 6).fillAndStroke('#F8FAFC', '#E2E8F0');
    doc.roundedRect(375, cardY, 180, 76, 6).fillAndStroke('#F8FAFC', '#E2E8F0');

    doc.fillColor('#2D8C72').fontSize(8).font('Helvetica-Bold').text('BILL TO', 52, cardY + 10);
    doc.fillColor('#101820').fontSize(10.5).font('Helvetica-Bold').text(
      customer.name,
      52,
      cardY + 23,
      { width: 300 },
    );
    doc.fillColor('#475569').fontSize(8.5).font('Helvetica').text(
      customer.billingAddress,
      52,
      cardY + 38,
      { width: 300 },
    );
    doc.text(
      `State: ${customer.state} (${customer.stateCode})  |  GSTIN: ${customer.gstin ?? 'Unregistered'}`,
      52,
      cardY + 56,
      { width: 300 },
    );

    doc.fillColor('#2D8C72').fontSize(8).font('Helvetica-Bold').text('SUPPLY DETAILS', 387, cardY + 10);
    doc.fillColor('#475569').fontSize(8.5).font('Helvetica').text(
      `Supply Type: ${draft.supplyType === 'INTRA_STATE' ? 'Intra-State (CGST + SGST)' : 'Inter-State (IGST)'}`,
      387,
      cardY + 26,
      { width: 158 },
    );
    doc.text(`Place of supply: ${customer.state} (${customer.stateCode})`, 387, cardY + 42, { width: 158 });
    doc.text('INR | Reverse charge: No', 387, cardY + 56, { width: 158 });

    // ── Line Items Table ─────────────────────────────────────────────────────
    let y = 224;
    doc.rect(40, y, contentWidth, 24).fill('#101820');
    doc.fillColor('#F4F1EA').fontSize(8.5).font('Helvetica-Bold');
    doc.text('Item / SKU', 48, y + 7, { width: 165 });
    doc.text('HSN', 216, y + 7, { width: 52 });
    doc.text('Qty', 270, y + 7, { width: 52, align: 'right' });
    doc.text('Rate', 326, y + 7, { width: 60, align: 'right' });
    doc.text('Taxable', 390, y + 7, { width: 62, align: 'right' });
    doc.text('GST', 455, y + 7, { width: 35, align: 'right' });
    doc.text('Total', 494, y + 7, { width: 54, align: 'right' });

    y += 26;
    doc.font('Helvetica').fontSize(8.5);
    draft.items.forEach((item, idx) => {
      if (y > 690) {
        doc.addPage();
        y = 40;
      }
      if (idx % 2 === 1) {
        doc.rect(40, y - 2, contentWidth, 22).fill('#F8FAFC');
      }
      doc.fillColor('#101820').text(`${item.productName} (${item.sku})`, 48, y + 3, { width: 165 });
      const discount = Number(item.discountAmount);
      if (discount > 0) {
        doc.fillColor('#475569').fontSize(7).text(`Discount INR ${discount.toFixed(2)}`, 48, y + 12, { width: 165 });
        doc.fontSize(8.5);
      }
      doc.fillColor('#475569').text(item.hsnCode, 216, y + 3, { width: 52 });
      doc.text(`${item.quantity.toString()} ${item.unit}`, 270, y + 3, { width: 52, align: 'right' });
      doc.text(item.unitPrice.toFixed(2), 326, y + 3, { width: 60, align: 'right' });
      doc.text(item.taxableValue.toFixed(2), 390, y + 3, { width: 62, align: 'right' });
      doc.text(`${item.gstRatePercent.toString()}%`, 455, y + 3, { width: 35, align: 'right' });
      doc.fillColor('#101820').font('Helvetica-Bold').text(item.lineTotal.toFixed(2), 494, y + 3, {
        width: 54,
        align: 'right',
      });
      doc.font('Helvetica');
      y += 22;
    });

    doc.moveTo(40, y + 4).lineTo(555, y + 4).strokeColor('#CBD5E1').stroke();
    y += 18;

    // ── Totals Summary Box ───────────────────────────────────────────────────
    if (y > 610) { doc.addPage(); y = 40; }
    const boxX = 335;
    const boxW = 220;
    const boxH = draft.supplyType === 'INTRA_STATE' ? 112 : 96;
    doc.roundedRect(boxX, y, boxW, boxH, 6).fillAndStroke('#F8FAFC', '#E2E8F0');

    let ty = y + 12;
    const drawSummaryRow = (label: string, val: string) => {
      doc.fillColor('#475569').fontSize(9).font('Helvetica').text(label, boxX + 12, ty, { width: 110 });
      doc.fillColor('#101820').font('Helvetica-Bold').text(val, boxX + 120, ty, {
        width: 88,
        align: 'right',
      });
      ty += 16;
    };

    drawSummaryRow('Taxable Subtotal', `INR ${draft.taxableSubtotal.toFixed(2)}`);
    if (draft.supplyType === 'INTRA_STATE') {
      drawSummaryRow('CGST', `INR ${draft.cgstTotal.toFixed(2)}`);
      drawSummaryRow('SGST', `INR ${draft.sgstTotal.toFixed(2)}`);
    } else {
      drawSummaryRow('IGST', `INR ${draft.igstTotal.toFixed(2)}`);
    }
    drawSummaryRow('Rounding Adj.', `INR ${draft.roundingAdjustment.toFixed(2)}`);

    // Grand Total Banner
    doc.roundedRect(boxX, ty + 2, boxW, 28, 4).fill('#2D8C72');
    doc.fillColor('#F4F1EA').fontSize(10.5).font('Helvetica-Bold').text('Grand Total', boxX + 12, ty + 10, {
      width: 95,
    });
    doc.text(`INR ${draft.grandTotal.toFixed(2)}`, boxX + 105, ty + 10, {
      width: 103,
      align: 'right',
    });

    // Bank Details on left side
    doc.fillColor('#101820').font('Helvetica-Bold').fontSize(9).text('Amount in words', 40, y, { width: 270 });
    doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(invoiceAmountInWords(draft.grandTotal.toFixed(2)), 40, y + 14, { width: 270 });
    const paymentY = doc.y + 12;
    if (business.bankDetails) {
      doc.fillColor('#101820').font('Helvetica-Bold').fontSize(9).text('Bank & Payment Details', 40, paymentY);
      doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(business.bankDetails, 40, paymentY + 14, {
        width: 270,
      });
    }

    // Footer
    doc.moveTo(40, 758).lineTo(555, 758).strokeColor('#E2E8F0').stroke();
    doc
      .fontSize(8)
      .fillColor('#64748B')
      .font('Helvetica')
      .text(
        business.invoiceFooter ??
          'Computer-generated Tax Invoice verified against TallyPrime. Powered by VOXINVOICE AI.',
        40,
        768,
        { align: 'center', width: contentWidth },
      );

    doc.end();
  });
  try {
    await rendered;
    // Publish only a finished file. A concurrent request can win without overwriting its copy.
    try { await fs.link(temporaryPath, filePath); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !await privatePdfPath(filePath)) throw error;
    }
  } finally {
    stream.destroy();
    await fs.rm(temporaryPath, { force: true });
  }

  await prisma.invoiceDraft.update({
    where: { id: draft.id },
    data: { pdfPath: filePath },
  });

  return { filePath, fileName };
}
