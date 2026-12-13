import { Prisma, type PrismaClient } from '@prisma/client';

export const salesPeriods = ['month', 'quarter', 'year'] as const;
type SalesPeriod = (typeof salesPeriods)[number];

export async function getSalesSummary(prisma: PrismaClient, businessId: string, period: SalesPeriod, sample = false) {
  // Voucher dates are stored at UTC midnight. Select their calendar dates using the India business clock.
  const india = new Date(Date.now() + 330 * 60_000);
  const year = india.getUTCFullYear();
  const month = india.getUTCMonth();
  const ranges = {
    month: [month, month + 1],
    quarter: [month - (month % 3), month - (month % 3) + 3],
    year: [0, 12],
  } as const;
  const dates = (key: SalesPeriod) => ranges[key].map(value => new Date(Date.UTC(year, value, 1))) as [Date, Date];
  const verifiedDrafts = (key: SalesPeriod): Prisma.InvoiceDraftWhereInput => {
    const [start, end] = dates(key);
    return { businessId, status: 'POSTED', tallyVoucher: {
      businessId, verificationStatus: 'VERIFIED', voucherDate: { gte: start, lt: end },
    } };
  };
  const [periods, sold, products] = await Promise.all([
    Promise.all(salesPeriods.map(async key => {
      const [start, end] = dates(key);
      const totals = sample ? undefined : await prisma.invoiceDraft.aggregate({
        where: verifiedDrafts(key), _sum: { grandTotal: true }, _count: { _all: true },
      });
      return { key, start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10),
        total: totals?._sum.grandTotal?.toFixed(2) ?? '0.00', invoices: totals?._count._all ?? 0 };
    })),
    sample ? [] : prisma.invoiceItem.groupBy({
      by: ['productId', 'unit'], where: { draft: verifiedDrafts(period) },
      _sum: { quantity: true, taxableValue: true },
    }),
    prisma.product.findMany({ where: { businessId }, select: { id: true, name: true, sku: true, isActive: true } }),
  ]);
  const byProduct = new Map<string, { subtotal: Prisma.Decimal; quantities: Array<{ unit: string; value: string }> }>();
  for (const row of sold) {
    const entry = byProduct.get(row.productId) ?? { subtotal: new Prisma.Decimal(0), quantities: [] };
    entry.subtotal = entry.subtotal.plus(row._sum.taxableValue ?? 0);
    entry.quantities.push({ unit: row.unit, value: row._sum.quantity?.toString() ?? '0' });
    byProduct.set(row.productId, entry);
  }
  const ranking = products.filter(product => product.isActive || byProduct.has(product.id))
    .map(({ id, name, sku }) => {
      const sale = byProduct.get(id);
      return { id, name, sku, subtotal: sale?.subtotal ?? new Prisma.Decimal(0), quantities: sale?.quantities ?? [] };
    })
    .sort((a, b) => b.subtotal.comparedTo(a.subtotal) || Number(Boolean(b.quantities.length)) - Number(Boolean(a.quantities.length)) ||
      a.name.localeCompare(b.name) || a.sku.localeCompare(b.sku))
    .map((product, index) => ({ ...product, subtotal: product.subtotal.toFixed(2), rank: index + 1 }));
  return { periods, ranking };
}
