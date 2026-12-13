import type { PrismaClient } from '@prisma/client';
import nodemailer from 'nodemailer';
import { AppError, ErrorCodes } from '@voxinvoice/shared';
import { env } from '../config/env.js';
import { recordAuditLog } from './audit.service.js';
import { privatePdfPath } from './pdf.service.js';

export async function sendInvoiceCommunication(
  prisma: PrismaClient,
  params: {
    businessId: string;
    userId: string;
    draftId: string;
    channel: 'EMAIL' | 'WHATSAPP';
    recipient: string;
    correlationId: string;
    ipAddress?: string;
  },
) {
  const draft = await prisma.invoiceDraft.findFirst({
    where: { id: params.draftId, businessId: params.businessId },
    include: { business: true, customer: true, tallyVoucher: true },
  });

  if (!draft || !draft.tallyVoucher || draft.tallyVoucher.verificationStatus !== 'VERIFIED') {
    throw new AppError({
      errorCode: ErrorCodes.PDF_NOT_VERIFIED,
      category: 'AUTHORIZATION',
      userMessage: 'Invoices can only be sent after TallyPrime voucher verification.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Post and verify the invoice first.',
      httpStatus: 409,
    });
  }

  const pdf = draft.pdfPath ? await privatePdfPath(draft.pdfPath) : undefined;
  if (!pdf) {
    throw new AppError({
      errorCode: ErrorCodes.PDF_GENERATION_FAILED,
      category: 'VALIDATION',
      userMessage: 'Generate the final invoice PDF before sending.',
      correlationId: params.correlationId,
      retryEligible: true,
      recommendedAction: 'Click Generate PDF first.',
      httpStatus: 400,
    });
  }

  const comm = await prisma.communication.create({
    data: {
      businessId: params.businessId,
      draftId: draft.id,
      channel: params.channel,
      recipient: params.recipient,
      status: 'PENDING',
    },
  });

  try {
    let providerMessageId = `local-${comm.id}`;

    if (params.channel === 'EMAIL') {
      if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS) {
        throw new AppError({
          errorCode: ErrorCodes.COMM_DELIVERY_FAILED,
          category: 'INTEGRATION',
          userMessage: 'Email SMTP provider is not configured.',
          correlationId: params.correlationId,
          retryEligible: false,
          recommendedAction: 'Configure SMTP_HOST, SMTP_USER, and SMTP_PASS in environment settings.',
          httpStatus: 503,
        });
      }
      const transporter = nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE === 'true',
        requireTLS: env.NODE_ENV === 'production',
        auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
      });

      const info = await transporter.sendMail({
        from: env.EMAIL_FROM,
        to: params.recipient,
        subject: `Tax Invoice ${draft.tallyVoucher.voucherNumber} - ${draft.business.name}`,
        text: `Dear ${draft.customer.name},\n\nPlease find attached your Tax Invoice ${draft.tallyVoucher.voucherNumber} for INR ${draft.grandTotal.toFixed(2)}.\n\nRegards,\n${draft.business.name}`,
        attachments: [{ path: pdf }],
      });
      providerMessageId = info.messageId;
    } else {
      // Official Meta WhatsApp Business Cloud API
      if (!env.WHATSAPP_PHONE_NUMBER_ID || !env.WHATSAPP_ACCESS_TOKEN) {
        throw new AppError({
          errorCode: ErrorCodes.COMM_DELIVERY_FAILED,
          category: 'INTEGRATION',
          userMessage: 'WhatsApp Business Platform API is not configured.',
          correlationId: params.correlationId,
          retryEligible: false,
          recommendedAction:
            'Configure WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN in environment settings.',
          httpStatus: 503,
        });
      }
      const normalizedPhone = params.recipient.replace(/[^\d]/g, '');
      const url = `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: normalizedPhone,
          type: 'template',
          template: {
            name: env.WHATSAPP_TEMPLATE_NAME,
            language: { code: 'en' },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: draft.customer.name },
                  { type: 'text', text: draft.tallyVoucher.voucherNumber ?? draft.id },
                  { type: 'text', text: `INR ${draft.grandTotal.toFixed(2)}` },
                ],
              },
            ],
          },
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`WhatsApp API error ${res.status}: ${body}`);
      }
      const data = (await res.json()) as { messages?: Array<{ id?: string }> };
      providerMessageId = data.messages?.[0]?.id ?? providerMessageId;
    }

    const updated = await prisma.communication.update({
      where: { id: comm.id },
      data: {
        status: 'SENT',
        providerMessageId,
        sentAt: new Date(),
      },
    });

    await recordAuditLog(prisma, {
      businessId: params.businessId,
      userId: params.userId,
      correlationId: params.correlationId,
      action: `INVOICE_SENT_${params.channel}`,
      entityType: 'COMMUNICATION',
      entityId: updated.id,
      metadata: { recipient: params.recipient, providerMessageId },
      ipAddress: params.ipAddress,
    });

    return updated;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Delivery failed';
    await prisma.communication.update({
      where: { id: comm.id },
      data: { status: 'FAILED', errorMessage: errMsg, retryCount: { increment: 1 } },
    });
    throw err;
  }
}
