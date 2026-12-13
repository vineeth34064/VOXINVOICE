import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';

const address = z.object({
  state: z.string(),
  stateCode: z.string(),
  gstin: z.string().nullable(),
});
const identity = z.object({
  business: address.extend({
    name: z.string(), legalName: z.string(), address: z.string(),
    bankDetails: z.string().nullable(), invoiceFooter: z.string().nullable(),
    tallyCompanyName: z.string().nullable(), defaultVoucherType: z.string(),
  }),
  customer: address.extend({ name: z.string(), billingAddress: z.string(), shippingAddress: z.string().nullable() }),
});

export const invoiceIdentityKey = (draftId: string) => `Invoice.Identity.${draftId}`;

export function snapshotInvoiceIdentity(draft: z.input<typeof identity>) {
  return identity.parse(draft);
}

export async function savedInvoiceIdentity(prisma: PrismaClient, businessId: string, draftId: string) {
  const row = await prisma.systemSetting.findUnique({
    where: { businessId_key: { businessId, key: invoiceIdentityKey(draftId) } }, select: { value: true },
  });
  return identity.safeParse(row?.value).data;
}
