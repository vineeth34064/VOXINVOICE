import { z } from 'zod';

export const RoleNameSchema = z.enum(['OWNER', 'STAFF', 'ACCOUNTANT']);
export type RoleName = z.infer<typeof RoleNameSchema>;

export const VoiceIntentTypeSchema = z.enum([
  'create_invoice',
  'add_item',
  'update_item',
  'query_invoices',
  'find_customer_invoice',
  'check_tally_status',
  'read_total',
  'unknown',
]);
export type VoiceIntentType = z.infer<typeof VoiceIntentTypeSchema>;

export const OwnerUnitPriceSchema = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/).refine(price => Number(price) > 0);

export const ExtractedVoiceItemSchema = z.object({
  product_name: z.string().trim().min(1).max(160),
  quantity: z.union([z.number().positive(), z.string().trim().min(1)]).optional(),
  unit: z.string().trim().min(1).max(32).optional(),
  unit_price: OwnerUnitPriceSchema.optional(),
  price_needs_review: z.boolean().optional(),
});
export type ExtractedVoiceItem = z.infer<typeof ExtractedVoiceItemSchema>;

export const ExtractedVoiceCommandSchema = z.object({
  intent: VoiceIntentTypeSchema,
  customer_name: z.string().trim().max(200).optional(),
  items: z.array(ExtractedVoiceItemSchema).max(100).default([]),
  query_text: z.string().trim().max(300).optional(),
  confidence: z.number().min(0).max(1).optional(),
});
export type ExtractedVoiceCommand = z.infer<typeof ExtractedVoiceCommandSchema>;

export const LoginRequestSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  deviceId: z.string().uuid().optional(),
  deviceName: z.string().trim().min(1).max(120).optional(),
});

export const MfaVerifyRequestSchema = z.object({
  mfaToken: z.string().min(10),
  code: z.string().regex(/^\d{6}$/, 'MFA code must be 6 digits'),
});

export const InvoiceItemInputSchema = z.object({
  productId: z.string().uuid(),
  quantity: z.string().regex(/^\d+(\.\d{1,4})?$/, 'Quantity must be a positive decimal'),
  unit: z.string().trim().min(1).max(32),
  discountPercent: z.string().regex(/^\d+(\.\d{1,2})?$/).optional().default('0'),
  ownerUnitPrice: OwnerUnitPriceSchema.optional(),
  expectedStock: z.object({
    hsnCode: z.string().regex(/^\d{4,8}$/),
    unitPrice: z.string().regex(/^\d+(\.\d{1,2})?$/),
    gstRatePercent: z.string().regex(/^\d+(\.\d{1,2})?$/),
  }).optional(),
});
export type InvoiceItemInput = z.infer<typeof InvoiceItemInputSchema>;

const DraftFieldsSchema = z.object({
  customerId: z.string().uuid().optional(),
  items: z.array(InvoiceItemInputSchema).min(1).max(100),
  invoiceDiscountAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional().default('0'),
  additionalCharges: z.string().regex(/^\d+(\.\d{1,2})?$/).optional().default('0'),
  paymentTerms: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(1000).optional(),
  voiceTranscript: z.string().trim().max(2000).optional(),
  correlationId: z.string().uuid().optional(),
});

export const BuyerBillingDetailsSchema = z.object({
  billingAddress: z.string().trim().min(1).max(500),
  state: z.string().trim().min(2).max(100),
  gstin: z.string().trim().toUpperCase().regex(/^[0-9A-Z]{15}$/).optional(),
});
export type BuyerBillingDetails = z.infer<typeof BuyerBillingDetailsSchema>;

export const CreateDraftRequestSchema = DraftFieldsSchema.extend({
  draftBuyerName: z.string().trim().min(1).max(200).optional(),
  newBuyerDetails: BuyerBillingDetailsSchema.optional(),
  usesOwnerPricing: z.boolean().optional(),
}).refine(value => Boolean(value.customerId) !== Boolean(value.draftBuyerName), {
  message: 'Select a customer or enter the buyer name.',
}).refine(value => !value.newBuyerDetails || Boolean(value.draftBuyerName), {
  path: ['newBuyerDetails'],
  message: 'Enter the name for the buyer whose billing details you are adding.',
});

export const UpdateDraftRequestSchema = DraftFieldsSchema.partial().extend({
  items: z.array(InvoiceItemInputSchema).min(1).max(100).optional(),
  expectedVersion: z.number().int().positive().optional(),
  newBuyerDetails: BuyerBillingDetailsSchema.optional(),
});

export const ApprovalDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  postToTally: z.boolean().optional(),
  comment: z.string().trim().max(500).optional(),
  expectedContentHash: z.string().length(64),
  expectedVersion: z.number().int().positive(),
});

export const PostVoucherRequestSchema = z.object({
  idempotencyKey: z.string().uuid(),
  expectedContentHash: z.string().length(64),
});

export const SendCommunicationRequestSchema = z.object({
  channel: z.enum(['EMAIL', 'WHATSAPP']),
  recipient: z.string().trim().min(3).max(255),
});

export const CustomerUpsertSchema = z.object({
  tallyLedgerId: z.string().trim().max(160).optional().nullable(),
  name: z.string().trim().min(1).max(200),
  contactPerson: z.string().trim().max(160).optional().nullable(),
  mobile: z.string().trim().max(20).optional().nullable(),
  email: z.string().email().max(255).optional().nullable(),
  billingAddress: z.string().trim().min(1).max(500),
  shippingAddress: z.string().trim().max(500).optional().nullable(),
  gstin: z
    .string()
    .trim()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, 'Invalid GSTIN format')
    .optional()
    .nullable(),
  state: z.string().trim().min(2).max(100),
  stateCode: z.string().trim().regex(/^\d{2}$/, 'State code must be 2 digits'),
  customerType: z.enum(['B2B', 'B2C', 'DEALER', 'FARMER']).default('B2B'),
  creditTerms: z.string().trim().max(120).optional().nullable(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'UNVERIFIED']).default('ACTIVE'),
});

export const ProductUpsertSchema = z.object({
  sku: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(500).optional().nullable(),
  tallyStockItemId: z.string().trim().max(160).optional().nullable(),
  hsnCode: z.string().trim().regex(/^\d{4,8}$/, 'HSN must be 4 to 8 digits'),
  unit: z.string().trim().min(1).max(32),
  gstRatePercent: z.string().regex(/^\d+(\.\d{1,2})?$/),
  sellingPrice: z.string().regex(/^\d+(\.\d{1,2})?$/),
  purchasePrice: z.string().regex(/^\d+(\.\d{1,2})?$/).optional().nullable(),
  stockQuantity: z.string().regex(/^-?\d+(\.\d{1,4})?$/).optional().default('0'),
  category: z.string().trim().max(100).default('Fertilizer'),
  brand: z.string().trim().max(120).optional().nullable(),
  isActive: z.boolean().default(true),
});
