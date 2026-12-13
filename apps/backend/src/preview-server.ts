import crypto from 'node:crypto';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import { AppError, ErrorCodes } from '@voxinvoice/shared';
import { TallyLocalClient, buildFetchCompanyXml, buildFetchStockXml, buildHealthCheckXml, readTallyCompanies, readTallyCompany, readTallyStock } from '@voxinvoice/shared/tally-masters';
import { gstStateCode } from './lib/gst-state.js';
import type { ConnectorGateway } from './services/connector-gateway.js';
import { configurePhonePreview, configureRemotePhonePreview, phonePreviewApp } from './phone-preview.js';

const previewPort = Number(process.env.VOX_PREVIEW_PORT || 4000);
const phoneHost = process.env.VOX_PHONE_PREVIEW_HOST?.trim();
const remotePhoneOrigin = process.env.VOX_REMOTE_PHONE_PREVIEW_ORIGIN?.trim();
if (phoneHost && remotePhoneOrigin) throw new Error('Choose either a same-network or a remote phone preview.');
const phoneConfig = phoneHost ? configurePhonePreview(phoneHost, previewPort) :
  remotePhoneOrigin ? configureRemotePhonePreview(remotePhoneOrigin) : undefined;
const { createApp } = await import('./app.js');
const { logger } = await import('./lib/logger.js');
const previewCompany = process.env.PREVIEW_TALLY_COMPANY_NAME?.trim() || undefined;
const tally = new TallyLocalClient('127.0.0.1', Number(process.env.TALLY_PORT || 9000));

function createInMemoryPreviewPrisma() {
  const businessId = '11111111-1111-4111-8111-111111111111';
  const ownerId = '22222222-2222-4222-8222-222222222222';
  const staffId = '33333333-3333-4333-8333-333333333333';

  const business = {
    id: businessId,
    name: 'Kisan Agro Supplies',
    legalName: 'Kisan Agro Supplies Pvt. Ltd.',
    gstin: '27AABCK1234F1Z5',
    address: 'Plot 14, Krishi Upaj Mandi, Nashik, Maharashtra 422003',
    state: 'Maharashtra',
    stateCode: '27',
    tallyCompanyName: 'Kisan Agro Supplies FY26',
    defaultVoucherType: 'Sales',
    bankDetails: 'SBI | A/C: 30991122334 | IFSC: SBIN0000432',
    invoiceFooter: 'Computer-generated Tax Invoice verified against TallyPrime.',
  };

  const customers = [
    {
      id: '44444444-4444-4444-8444-444444444441',
      businessId,
      tallyLedgerId: 'LED-RAMESH',
      name: 'Ramesh Traders',
      contactPerson: 'Ramesh Shinde',
      mobile: '+919822110011',
      email: 'ramesh.traders@example.com',
      billingAddress: 'Shop 7, Market Yard, Sinnar, Nashik',
      state: 'Maharashtra',
      stateCode: '27',
      gstin: '27AABCR5544M1Z2',
      customerType: 'DEALER',
      creditTerms: 'Net 15 Days',
      status: 'ACTIVE',
    },
    {
      id: '44444444-4444-4444-8444-444444444442',
      businessId,
      tallyLedgerId: 'LED-MAHESH',
      name: 'Mahesh Fertilisers',
      contactPerson: 'Mahesh Patel',
      mobile: '+919825009988',
      email: 'mahesh.fert@example.com',
      billingAddress: 'NH-48, Navsari, Gujarat 396445',
      state: 'Gujarat',
      stateCode: '24',
      gstin: '24AABCM8899D1Z9',
      customerType: 'DEALER',
      creditTerms: 'Net 30 Days',
      status: 'ACTIVE',
    },
  ];

  const dec = (val: string) => ({
    toString: () => val,
    toFixed: (n: number) => Number(val).toFixed(n),
    // The in-memory preview needs Decimal-like methods for service logic and a
    // JSON representation for the desktop client. Prisma Decimal provides the
    // latter automatically; this fixture must do so explicitly.
    toJSON: () => val,
  });

  const products = [
    {
      id: '55555555-5555-4555-8555-555555555551',
      businessId,
      sku: 'UREA-NEEM-KG',
      name: 'Urea',
      description: 'Neem Coated Urea (46% N)',
      tallyStockItemId: 'Neem Coated Urea (Kg)',
      hsnCode: '31021000',
      unit: 'kg',
      gstRatePercent: dec('5.00'),
      sellingPrice: dec('5.50'),
      stockQuantity: dec('2500'),
      category: 'Nitrogenous Fertilizer',
      brand: 'IFFCO',
      isActive: true,
    },
    {
      id: '55555555-5555-4555-8555-555555555552',
      businessId,
      sku: 'DAP-1846-BAG',
      name: 'DAP',
      description: 'Di-Ammonium Phosphate 18:46:0 (50 kg Bag)',
      tallyStockItemId: 'DAP 18-46-0 (50Kg Bag)',
      hsnCode: '31053000',
      unit: 'bag',
      gstRatePercent: dec('5.00'),
      sellingPrice: dec('1350.00'),
      stockQuantity: dec('180'),
      category: 'Phosphatic Fertilizer',
      brand: 'Coromandel',
      isActive: true,
    },
    {
      id: '55555555-5555-4555-8555-555555555553',
      businessId,
      sku: 'NPK-191919-KG',
      name: 'NPK',
      description: 'Water Soluble NPK 19:19:19',
      tallyStockItemId: 'NPK 19-19-19 (Kg)',
      hsnCode: '31052000',
      unit: 'kg',
      gstRatePercent: dec('18.00'),
      sellingPrice: dec('95.00'),
      stockQuantity: dec('600'),
      category: 'Water Soluble Fertilizer',
      brand: 'Mahadhan',
      isActive: true,
    },
  ];

  if (previewCompany) {
    Object.assign(business, {
      name: previewCompany,
      legalName: previewCompany,
      tallyCompanyName: previewCompany,
      gstin: '',
      address: '',
      state: '',
      stateCode: '',
      bankDetails: '',
      invoiceFooter: '',
    });
    products.length = 0;
    customers.length = 0;
  }

  const users = [
    {
      id: ownerId,
      businessId,
      email: 'owner@kisanagro.local',
      fullName: 'Rajesh Patil (Owner)',
      passwordHash: bcrypt.hashSync('Owner@12345', 6),
      mfaEnabled: false,
      mfaSecretEncrypted: null,
      failedLoginAttempts: 0,
      lockedUntil: null,
      isActive: true,
      role: { name: 'OWNER' },
    },
    {
      id: staffId,
      businessId,
      email: 'staff@kisanagro.local',
      fullName: 'Suresh Kulkarni (Staff)',
      passwordHash: bcrypt.hashSync('Staff@12345', 6),
      mfaEnabled: false,
      mfaSecretEncrypted: null,
      failedLoginAttempts: 0,
      lockedUntil: null,
      isActive: true,
      role: { name: 'STAFF' },
    },
  ];

  const drafts = new Map<string, Record<string, unknown>>();
  const approvals: Array<Record<string, unknown>> = [];
  const vouchers = new Map<string, Record<string, unknown>>();
  const auditLogs: Array<Record<string, unknown>> = [];

  async function getBusiness() {
    if (previewCompany && !business.stateCode) {
      try {
        const company = readTallyCompany(await tally.postXml(buildFetchCompanyXml(previewCompany)), previewCompany);
        const stateCode = company?.country === 'India' ? gstStateCode(company.state) : undefined;
        if (company && stateCode) Object.assign(business, { state: company.state, stateCode });
      } catch (err) {
        logger.debug({ err }, 'TallyPrime company profile unavailable');
      }
    }
    return business;
  }

  function draftItems(input: { create: Array<Record<string, unknown>> }) {
    return input.create.map(item => ({
      ...item,
      id: crypto.randomUUID(),
      product: products.find(product => product.id === item.productId),
      quantity: dec(String(item.quantity)),
      unitPrice: dec(String(item.unitPrice)),
      gstRatePercent: dec(String(item.gstRatePercent)),
      discountPercent: dec(String(item.discountPercent)),
      taxableValue: dec(String(item.taxableValue)),
      lineTotal: dec(String(item.lineTotal)),
    }));
  }

  const voiceSettings = new Map<string, { key: string; value: unknown }>();
  const prisma = {
    systemSetting: {
      findUnique: async ({ where }: { where: { businessId_key: { businessId: string; key: string } } }) =>
        where.businessId_key.businessId === businessId ? voiceSettings.get(where.businessId_key.key) ?? null : null,
      findMany: async ({ where }: { where: { businessId: string; key: { in: string[] } } }) =>
        where.businessId === businessId ? [...voiceSettings.values()].filter(row => where.key.in.includes(row.key)) : [],
      upsert: async ({ where, create }: { where: { businessId_key: { businessId: string; key: string } }; create: { key: string; value: unknown } }) => {
        if (where.businessId_key.businessId !== businessId) throw new Error('Invalid preview business.');
        const row = voiceSettings.get(create.key) ?? create;
        voiceSettings.set(create.key, row);
        return row;
      },
      deleteMany: async ({ where }: { where: { businessId: string; key: { startsWith: string; lt: string } } }) => {
        let count = 0;
        if (where.businessId === businessId) for (const key of voiceSettings.keys()) {
          if (key.startsWith(where.key.startsWith) && key < where.key.lt) {
            voiceSettings.delete(key);
            count++;
          }
        }
        return { count };
      },
    },
    business: {
      findUnique: getBusiness,
      findUniqueOrThrow: getBusiness,
    },
    role: { findUnique: async ({ where }: { where: { businessId_name: { businessId: string; name: string } } }) => where.businessId_name.businessId === businessId ? { id: where.businessId_name.name, name: where.businessId_name.name } : null },
    user: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const rec = { ...users[0]!, ...data, id: crypto.randomUUID(), role: { name: String(data.roleId) }, isActive: true };
        users.push(rec as typeof users[number]); return rec;
      },
      findUnique: async ({ where }: { where: { email?: string; id?: string } }) =>
        users.find((u) => u.email === where.email || u.id === where.id) ?? null,
      findMany: async () => users,
      updateMany: async ({ where, data }: { where: { id: string; passwordHash?: string; failedLoginAttempts?: number; lockedUntil?: Date | null }; data: Record<string, unknown> }) => {
        const user = users.find(row => row.id === where.id && row.isActive &&
          (where.passwordHash === undefined || row.passwordHash === where.passwordHash) &&
          (where.failedLoginAttempts === undefined || row.failedLoginAttempts === where.failedLoginAttempts) &&
          (where.lockedUntil === undefined || row.lockedUntil === where.lockedUntil));
        if (user) Object.assign(user, data);
        return { count: user ? 1 : 0 };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = users.find((x) => x.id === where.id);
        if (u) { Object.assign(u, data); if (data.roleId) u.role = { name: String(data.roleId) }; }
        return u;
      },
    },
    device: {
      upsert: async () => ({}),
      findMany: async () => [],
      findFirst: async () => null,
    },
    customer: {
      updateMany: async ({ where, data }: { where: { id: string; businessId: string }; data: Record<string, unknown> }) => {
        const row = customers.find(c => c.id === where.id && c.businessId === where.businessId);
        if (row) Object.assign(row, data); return { count: row ? 1 : 0 };
      },
      findFirst: async ({ where }: { where: { id?: string; status?: string | { in: string[] } } }) =>
        customers.find(c => c.id === where.id && (!where.status || (typeof where.status === 'string' ? c.status === where.status : where.status.in.includes(c.status)))) ?? null,
      findMany: async ({ where, take }: { where?: { status?: string | { in: string[] }; mobile?: { in: string[] }; name?: { contains?: string; equals?: string; startsWith?: string }; OR?: Array<Partial<Record<'name' | 'mobile' | 'tallyLedgerId', { contains: string }>>> }; take?: number }) =>
        customers.filter(customer => {
          const name = customer.name.toLowerCase();
          const condition = where?.name;
          return (!where?.status || (typeof where.status === 'string' ? customer.status === where.status : where.status.in.includes(customer.status))) &&
            (!where?.mobile?.in || (customer.mobile !== null && where.mobile.in.includes(customer.mobile))) &&
            (condition?.contains === undefined || name.includes(condition.contains.toLowerCase())) &&
            (condition?.equals === undefined || name === condition.equals.toLowerCase()) &&
            (condition?.startsWith === undefined || name.startsWith(condition.startsWith.toLowerCase())) &&
            (!where?.OR || where.OR.some(term =>
              (['name', 'mobile', 'tallyLedgerId'] as const).some(field => {
                const query = term[field]?.contains;
                return query !== undefined && (customer[field]?.toLowerCase().includes(query.toLowerCase()) ?? false);
              }),
            ));
        }).slice(0, take ?? customers.length),
      upsert: async ({ where, create }: { where: { id: string }; create: Record<string, unknown> }) =>
        customers.find(c => c.id === where.id) ?? prisma.customer.create({ data: create }),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const rec = {
          id: typeof data.id === 'string' ? data.id : crypto.randomUUID(),
          businessId,
          name: String(data.name),
          tallyLedgerId: data.tallyLedgerId ? String(data.tallyLedgerId) : null,
          contactPerson: data.contactPerson ? String(data.contactPerson) : null,
          gstin: data.gstin ? String(data.gstin) : null,
          mobile: data.mobile ? String(data.mobile) : null,
          email: data.email ? String(data.email) : null,
          billingAddress: String(data.billingAddress ?? ''),
          shippingAddress: String(data.shippingAddress ?? ''),
          state: String(data.state ?? business.state),
          stateCode: String(data.stateCode ?? business.stateCode),
          status: String(data.status ?? 'ACTIVE'),
        };
        customers.push(rec as unknown as (typeof customers)[number]);
        return rec;
      },
    },
    product: {
      findFirst: async ({ where }: { where: { tallyStockItemId?: string; id?: string; isActive?: boolean } }) =>
        products.find(product => (where.id ? product.id === where.id : product.tallyStockItemId === where.tallyStockItemId)
          && (where.isActive === undefined || product.isActive === where.isActive)) ?? null,
      upsert: async ({ where, create, update }: { where: { businessId_sku: { sku: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const row = products.find(product => product.sku === where.businessId_sku.sku);
        if (row) return prisma.product.update({ where: { id: row.id }, data: update });
        return prisma.product.create({ data: create });
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        await prisma.product.updateMany({ where: { ...where, businessId }, data });
        return products.find(product => product.id === where.id);
      },
      updateMany: async ({ where, data }: { where: { id: string; businessId: string }; data: Record<string, unknown> }) => {
        const row = products.find(p => p.id === where.id && p.businessId === where.businessId);
        if (row) {
          const normalized = { ...data };
          for (const key of ['sellingPrice', 'purchasePrice', 'gstRatePercent', 'stockQuantity']) if (data[key] != null) normalized[key] = dec(String(data[key]));
          Object.assign(row, normalized);
        }
        return { count: row ? 1 : 0 };
      },
      findMany: async ({ where }: { where?: { isActive?: boolean; id?: { in?: string[] }; OR?: Array<{ id?: { in?: string[] }; name?: { contains?: string; equals?: string }; sku?: { equals?: string; contains?: string }; category?: { contains?: string }; hsnCode?: string }> } }) => {
        const stock = where?.isActive === undefined ? products : products.filter(product => product.isActive === where.isActive);
        const productIds = where?.id?.in;
        const eligible = productIds ? stock.filter(p => productIds.includes(p.id)) : stock;
        if (where?.OR) {
          return eligible.filter(p => where.OR!.some(term =>
            term.id?.in?.includes(p.id) ||
            (term.name?.contains !== undefined && p.name.toLowerCase().includes(term.name.contains.toLowerCase())) ||
            (term.name?.equals !== undefined && p.name.toLowerCase() === term.name.equals.toLowerCase()) ||
            (term.sku?.equals !== undefined && p.sku.toLowerCase() === term.sku.equals.toLowerCase()) ||
            (term.sku?.contains !== undefined && p.sku.toLowerCase().includes(term.sku.contains.toLowerCase())) ||
            (term.category?.contains !== undefined && p.category.toLowerCase().includes(term.category.contains.toLowerCase())) ||
            (term.hsnCode !== undefined && p.hsnCode === term.hsnCode)
          ));
        }
        return eligible;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const rec = {
          id: crypto.randomUUID(),
          businessId,
          sku: String(data.sku),
          name: String(data.name),
          tallyStockItemId: data.tallyStockItemId ? String(data.tallyStockItemId) : null,
          description: data.description == null ? null : String(data.description),
          hsnCode: String(data.hsnCode ?? '31021000'),
          unit: String(data.unit ?? 'kg'),
          gstRatePercent: dec(String(data.gstRatePercent ?? '5')),
          sellingPrice: dec(String(data.sellingPrice ?? '0')),
          purchasePrice: data.purchasePrice == null ? null : dec(String(data.purchasePrice)),
          stockQuantity: dec(String(data.stockQuantity ?? '0')),
          category: String(data.category ?? 'Scanned Item'),
          brand: 'Custom',
          isActive: true,
        };
        products.push(rec as unknown as (typeof products)[number]);
        return rec;
      },
    },
    invoiceDraft: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = crypto.randomUUID();
        const customer = customers.find((c) => c.id === data.customerId)!;
        const itemsRaw = draftItems(data.items as Parameters<typeof draftItems>[0]);
        const rec: Record<string, unknown> = {
          ...data,
          id,
          createdAt: new Date().toISOString(),
          business,
          customer,
          items: itemsRaw,
          invoiceDiscountAmount: dec(String(data.invoiceDiscountAmount ?? '0')),
          additionalCharges: dec(String(data.additionalCharges ?? '0')),
          taxableSubtotal: dec(String(data.taxableSubtotal)),
          cgstTotal: dec(String(data.cgstTotal)),
          sgstTotal: dec(String(data.sgstTotal)),
          igstTotal: dec(String(data.igstTotal)),
          roundingAdjustment: dec(String(data.roundingAdjustment)),
          grandTotal: dec(String(data.grandTotal)),
          approvals: [],
          tallyVoucher: null,
          communications: [],
        };
        drafts.set(id, rec);
        return rec;
      },
      findMany: async ({ where = {}, take }: { where?: {
        status?: string; supplyType?: string;
        OR?: [{ createdAt: { lt: Date } }, { createdAt: Date; id: { lt: string } }];
        AND?: [{ OR: [{ customer: { name: { contains: string } } }] }];
      }; take?: number } = {}) => {
        const search = where.AND?.[0]?.OR[0]?.customer.name.contains.replace(/\\([\\%_])/g, '$1').toLowerCase();
        const prior = where.OR?.[1];
        return [...drafts.values()].filter(draft => {
          const createdAt = String(draft.createdAt);
          if (prior) {
            const cursor = prior.createdAt.toISOString();
            if (!(createdAt < cursor || (createdAt === cursor && String(draft.id) < prior.id.lt))) return false;
          }
          if (where.status && draft.status !== where.status) return false;
          if (where.supplyType && draft.supplyType !== where.supplyType) return false;
          if (!search) return true;
          const customer = draft.customer as { name?: string } | undefined;
          const items = draft.items as { productName?: string }[] | undefined;
          return [customer?.name, draft.contentHash, ...(items?.map(item => item.productName) ?? [])]
            .some(value => String(value ?? '').toLowerCase().includes(search));
        }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || String(b.id).localeCompare(String(a.id)))
          .slice(0, take).map(d => ({
            ...d,
            approvals: approvals.filter((a) => a.draftId === d.id && !a.isInvalidated),
            tallyVoucher: [...vouchers.values()].find((v) => v.draftId === d.id) ?? null,
          }));
      },
      findFirst: async ({ where }: { where: { id: string } }) => {
        const d = drafts.get(where.id);
        if (!d) return null;
        return {
          ...d,
          approvals: approvals.filter((a) => a.draftId === where.id && !a.isInvalidated),
          tallyVoucher: [...vouchers.values()].find((v) => v.draftId === where.id) ?? null,
        };
      },
      count: async ({ where }: { where: { status?: string | { in?: string[] } } }) => {
        const list = [...drafts.values()];
        if (!where.status) return list.length;
        if (typeof where.status === 'string') return list.filter((d) => d.status === where.status).length;
        return list.filter((d) => where.status && typeof where.status === 'object' && where.status.in?.includes(String(d.status))).length;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const d = drafts.get(where.id)!;
        const { items, ...fields } = data;
        Object.assign(d, fields, items ? { items: draftItems(items as Parameters<typeof draftItems>[0]) } : {});
        if (fields.customerId) d.customer = customers.find(customer => customer.id === fields.customerId);
        return d;
      },
      updateMany: async ({ where, data }: { where: { id: string; status: string; version: number; contentHash: string }; data: Record<string, unknown> }) => {
        const draft = drafts.get(where.id);
        if (!draft || draft.status !== where.status || draft.version !== where.version || draft.contentHash !== where.contentHash) return { count: 0 };
        Object.assign(draft, data);
        return { count: 1 };
      },
    },
    // Preview items are stored on their draft and replaced by invoiceDraft.update.
    invoiceItem: { deleteMany: async () => ({ count: 0 }) },
    approval: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const rec = { ...data, id: crypto.randomUUID(), isInvalidated: false, createdAt: new Date() };
        approvals.push(rec);
        return rec;
      },
      updateMany: async () => ({ count: 0 }),
    },
    tallyConnection: {
      findUnique: async () => null,
    },
    integrationError: { findMany: async () => [] },
    tallyVoucher: {
      findUnique: async ({ where }: { where: { idempotencyKey: string } }) =>
        vouchers.get(where.idempotencyKey) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const key = String(data.idempotencyKey ?? crypto.randomUUID());
        const rec = { ...data, id: crypto.randomUUID(), voucherDate: data.voucherDate ?? new Date() };
        vouchers.set(key, rec);
        return rec;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        for (const v of vouchers.values()) {
          if (v.id === where.id) {
            Object.assign(v, data);
            return v;
          }
        }
        return null;
      },
    },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const rec = { ...data, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
        auditLogs.unshift(rec);
        return rec;
      },
      findMany: async () => auditLogs.slice(0, 100),
    },
    $transaction: async (arg: unknown) =>
      typeof arg === 'function' ? arg(prisma) : Promise.all(arg as Array<Promise<unknown>>),
  };

  return prisma;
}

const prisma = createInMemoryPreviewPrisma();

async function checkLocalTally(expectedCompanyName: string) {
  try {
    const names = readTallyCompanies(await tally.postXml(buildHealthCheckXml()));
    return { isTallyAvailable: true, expectedCompanyName, loadedCompanyName: names.includes(expectedCompanyName) ? expectedCompanyName : names[0] };
  } catch {
    return { isTallyAvailable: false, expectedCompanyName };
  }
}

const gateway = {
  isConnectorOnline: () => false,
  broadcastToBusiness: () => {},
  sendCommand: async (_businessId: string, command: string, payload: { companyName?: string }, correlationId: string) => {
    if (previewCompany && command === 'tally.fetch_stock' && payload.companyName === previewCompany) {
      const status = await checkLocalTally(previewCompany);
      if (status.loadedCompanyName === previewCompany) {
        try {
          return { companyName: previewCompany, items: readTallyStock(await tally.postXml(buildFetchStockXml(previewCompany))) };
        } catch {
          throw new AppError({
            errorCode: ErrorCodes.VALIDATION_FAILED, category: 'INTEGRATION', httpStatus: 502, correlationId, retryEligible: true,
            userMessage: 'TallyPrime could not export stock from the selected company.',
            recommendedAction: 'Keep the company open in TallyPrime and retry the stock refresh.',
          });
        }
      }
    }
    throw new AppError({
      errorCode: ErrorCodes.VALIDATION_FAILED, category: 'INTEGRATION', httpStatus: 409, correlationId, retryEligible: true,
      userMessage: previewCompany && command === 'tally.fetch_stock'
        ? `Open ${previewCompany} in TallyPrime with XML enabled and retry.`
        : 'Connect the standard VOXINVOICE backend to TallyPrime to use live accounting.',
      recommendedAction: 'Check the TallyPrime company and the connector.',
    });
  },
} as unknown as ConnectorGateway;

// The preview app binds to 127.0.0.1 and opts into an isolated, server-held
// preview session. This keeps visual previews out of the production login
// limiter while normal /auth/login security controls remain unchanged.
const app = createApp(prisma as never, gateway, {
  previewTallyHealth: previewCompany ? () => checkLocalTally(previewCompany) : undefined,
  previewAuth: {
    email: 'owner@kisanagro.local',
    password: 'Owner@12345',
  },
});
const server = http.createServer(phoneConfig ? await phonePreviewApp(app, phoneConfig) : app);

server.listen(previewPort, phoneHost || '127.0.0.1', () => {
  logger.info({ url: phoneConfig?.origin ?? `http://127.0.0.1:${previewPort}` },
    phoneConfig ? 'VOXINVOICE phone preview running with sample data' : 'VOXINVOICE Preview Backend running on loopback');
});
