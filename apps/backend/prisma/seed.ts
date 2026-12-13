import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { tenantPrisma, withTenant } from '../src/lib/tenant-db.js';

const demoBusinessId = '11111111-1111-4111-8111-111111111111';
const prisma = tenantPrisma(new PrismaClient());

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('The sample seed is available only in development and staging.');
  }
  const business = await prisma.business.upsert({
    where: { id: demoBusinessId },
    update: {},
    create: {
      id: demoBusinessId,
      name: 'Kisan Agro Supplies',
      legalName: 'Kisan Agro Supplies Pvt. Ltd.',
      gstin: '27AABCK1234F1Z5',
      address: 'Plot 14, Krishi Upaj Mandi, Nashik, Maharashtra 422003',
      state: 'Maharashtra',
      stateCode: '27',
      phone: '+91-9822001122',
      email: 'billing@kisanagro.example.com',
      bankDetails: 'State Bank of India | A/C: 30991122334 | IFSC: SBIN0000432',
      tallyCompanyName: 'Kisan Agro Supplies FY26',
    },
  });

  const ownerRole = await prisma.role.upsert({
    where: { businessId_name: { businessId: business.id, name: 'OWNER' } },
    update: {},
    create: { businessId: business.id, name: 'OWNER', description: 'Shop Owner / Administrator' },
  });
  const staffRole = await prisma.role.upsert({
    where: { businessId_name: { businessId: business.id, name: 'STAFF' } },
    update: {},
    create: { businessId: business.id, name: 'STAFF', description: 'Billing Counter Staff' },
  });
  const acctRole = await prisma.role.upsert({
    where: { businessId_name: { businessId: business.id, name: 'ACCOUNTANT' } },
    update: {},
    create: { businessId: business.id, name: 'ACCOUNTANT', description: 'Accountant' },
  });

  const devHash = await bcrypt.hash('Owner@12345', 10);
  await prisma.user.upsert({
    where: { email: 'owner@kisanagro.local' },
    update: {},
    create: {
      businessId: business.id,
      roleId: ownerRole.id,
      email: 'owner@kisanagro.local',
      fullName: 'Rajesh Patil (Owner)',
      passwordHash: devHash,
      consentAcceptedAt: new Date(),
    },
  });

  await prisma.user.upsert({
    where: { email: 'staff@kisanagro.local' },
    update: {},
    create: {
      businessId: business.id,
      roleId: staffRole.id,
      email: 'staff@kisanagro.local',
      fullName: 'Suresh Kulkarni (Staff)',
      passwordHash: await bcrypt.hash('Staff@12345', 10),
      consentAcceptedAt: new Date(),
    },
  });

  await prisma.user.upsert({
    where: { email: 'accountant@kisanagro.local' },
    update: {},
    create: {
      businessId: business.id,
      roleId: acctRole.id,
      email: 'accountant@kisanagro.local',
      fullName: 'Anita Deshmukh (Accountant)',
      passwordHash: await bcrypt.hash('Accountant@12345', 10),
      consentAcceptedAt: new Date(),
    },
  });

  await prisma.customer.upsert({
    where: { businessId_tallyLedgerId: { businessId: business.id, tallyLedgerId: 'LED-RAMESH' } },
    update: {},
    create: {
      businessId: business.id,
      tallyLedgerId: 'LED-RAMESH',
      name: 'Ramesh Traders',
      contactPerson: 'Ramesh Shinde',
      mobile: '+919822110011',
      email: 'ramesh.traders@example.com',
      billingAddress: 'Shop 7, Market Yard, Sinnar, Nashik, Maharashtra',
      state: 'Maharashtra',
      stateCode: '27',
      gstin: '27AABCR5544M1Z2',
      customerType: 'DEALER',
      creditTerms: 'Net 15 Days',
      status: 'ACTIVE',
    },
  });

  await prisma.customer.upsert({
    where: { businessId_tallyLedgerId: { businessId: business.id, tallyLedgerId: 'LED-MAHESH' } },
    update: {},
    create: {
      businessId: business.id,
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
  });

  const products = [
    {
      sku: 'UREA-NEEM-KG',
      name: 'Urea',
      description: 'Neem Coated Urea (46% N) - Loose / Per Kg',
      tallyStockItemId: 'Neem Coated Urea (Kg)',
      hsnCode: '31021000',
      unit: 'kg',
      gstRatePercent: '5.00',
      sellingPrice: '5.50',
      purchasePrice: '4.90',
      stockQuantity: '2500',
      category: 'Nitrogenous Fertilizer',
      brand: 'IFFCO',
    },
    {
      sku: 'DAP-1846-BAG',
      name: 'DAP',
      description: 'Di-Ammonium Phosphate 18:46:0 (50 kg Bag)',
      tallyStockItemId: 'DAP 18-46-0 (50Kg Bag)',
      hsnCode: '31053000',
      unit: 'bag',
      gstRatePercent: '5.00',
      sellingPrice: '1350.00',
      purchasePrice: '1240.00',
      stockQuantity: '180',
      category: 'Phosphatic Fertilizer',
      brand: 'Coromandel',
    },
    {
      sku: 'NPK-191919-KG',
      name: 'NPK',
      description: 'Water Soluble NPK 19:19:19',
      tallyStockItemId: 'NPK 19-19-19 (Kg)',
      hsnCode: '31052000',
      unit: 'kg',
      gstRatePercent: '18.00',
      sellingPrice: '95.00',
      purchasePrice: '78.00',
      stockQuantity: '600',
      category: 'Water Soluble Fertilizer',
      brand: 'Mahadhan',
    },
  ];

  for (const p of products) {
    await prisma.product.upsert({
      where: { businessId_sku: { businessId: business.id, sku: p.sku } },
      update: {},
      create: { ...p, businessId: business.id },
    });
  }

  console.log('Seeded Kisan Agro Supplies master data.');
}

withTenant(demoBusinessId, main)
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
