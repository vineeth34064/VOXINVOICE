import { describe, expect, it, vi } from 'vitest';
import { TallyCommandClient } from './tally-commands.js';

const companyName = 'Apex General Traders Pvt Ltd';
const idempotencyKey = 'fe145b63-d82b-42be-98d2-6d145ae5a98f';
const customerLedgerName = 'Ramesh Bhat';
const dateYyyymmdd = '20261202';
const lookup = { companyName, idempotencyKey, dateYyyymmdd, customerLedgerName, voucherType: 'Sales', total: '15750.00' };
const wrap = (contents: string) => `<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>${contents}</COLLECTION></DATA></BODY></ENVELOPE>`;
const item = (stockItemName: string, rate: string, amount: string) => ({ stockItemName, quantity: '10', unit: 'Bag', rate, amount });
const invoice = {
  ...lookup, supplyType: 'INTRA_STATE', cgstTotal: '375.00', sgstTotal: '375.00', igstTotal: '0.00',
  grandTotal: lookup.total, narration: `VOXINVOICE (Ref: ${idempotencyKey})`,
  items: [item('Urea', '300.00', '3000.00'), item('DAP', '800.00', '8000.00'), item('NPK', '400.00', '4000.00')],
};

function fixture(options: { importReply?: string; voucherTotal?: string; centralTax?: string; omitSalesLedger?: boolean; educational?: boolean } = {}) {
  const writes: string[] = [];
  const postXml = vi.fn(async (xml: string) => {
    if (xml.includes('VoxCompanyHealth')) return wrap(`<COMPANY NAME="${companyName}">${options.educational === undefined ? '' :
      `<VOXEDUCATIONAL TYPE="Logical">${options.educational ? 'Yes' : 'No'}</VOXEDUCATIONAL>`}</COMPANY>`);
    if (xml.includes('VoxLedgers')) return wrap([
      options.omitSalesLedger ? '' : '<LEDGER NAME="Sales Account"><PARENT>Sales Accounts</PARENT></LEDGER>',
      '<LEDGER NAME="CGST"><PARENT>Duties &amp; Taxes</PARENT><GSTDUTYHEAD>Central Tax</GSTDUTYHEAD></LEDGER>',
      '<LEDGER NAME="SGST"><PARENT>Duties &amp; Taxes</PARENT><GSTDUTYHEAD>State Tax</GSTDUTYHEAD></LEDGER>',
    ].join(''));
    if (xml.includes('VoxCustomers')) return wrap(`<LEDGER NAME="${customerLedgerName}"><GUID>customer-guid</GUID><ISBILLWISEON>Yes</ISBILLWISEON></LEDGER>`);
    if (xml.includes('VoxVerifyVoucher')) return wrap(writes.length ? `<VOUCHER><REFERENCE>${idempotencyKey}</REFERENCE><DATE>${dateYyyymmdd}</DATE>
      <GUID>voucher-guid</GUID><VOUCHERNUMBER>42</VOUCHERNUMBER><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><PARTYLEDGERNAME>${customerLedgerName}</PARTYLEDGERNAME>
      <ALLLEDGERENTRIES.LIST><LEDGERNAME>${customerLedgerName}</LEDGERNAME><AMOUNT>-${options.voucherTotal ?? '15750.00'}</AMOUNT></ALLLEDGERENTRIES.LIST>
      <ALLLEDGERENTRIES.LIST><LEDGERNAME>CGST</LEDGERNAME><AMOUNT>${options.centralTax ?? '375.00'}</AMOUNT></ALLLEDGERENTRIES.LIST>
      <ALLLEDGERENTRIES.LIST><LEDGERNAME>SGST</LEDGERNAME><AMOUNT>375.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>` : '');
    writes.push(xml);
    return options.importReply ?? '<RESPONSE><CREATED>1</CREATED><ERRORS>0</ERRORS><LASTVCHID>981</LASTVCHID></RESPONSE>';
  });
  return { client: new TallyCommandClient({ postXml }, companyName), writes };
}

it('detects a non-Indian company and blocks Indian tax writes before sending an import', async () => {
  const postXml = vi.fn(async (_xml: string) => wrap(`<COMPANY NAME="${companyName}"><COUNTRYNAME>United Arab Emirates</COUNTRYNAME></COMPANY>`));
  const client = new TallyCommandClient({ postXml }, companyName);
  await expect(client.health()).resolves.toMatchObject({ companyCountry: 'United Arab Emirates' });
  await expect(client.execute('tally.setup_posting', { companyName })).rejects.toThrow('Indian GST');
  await expect(client.execute('tally.post_voucher', invoice)).resolves.toMatchObject({ posted: false });
  expect(postXml.mock.calls.every(([request]) => !String(request).includes('Import Data'))).toBe(true);
});

describe('TallyPrime sale and independent readback', () => {
  it('finds the new debtor ledger on retry after an inconclusive create response', async () => {
    const buyer = { name: 'Shree Field Traders', state: 'Karnataka', address: '12 Market Road' };
    let imports = 0;
    const postXml = vi.fn(async (xml: string) => {
      if (xml.includes('VoxCompanyHealth')) return wrap(`<COMPANY NAME="${companyName}"></COMPANY>`);
      if (xml.includes('VoxLedgers')) return wrap('');
      if (xml.includes('VoxCustomers')) return wrap(imports ? `<LEDGER NAME="${buyer.name}"><GUID>buyer-guid</GUID>
        <LEDSTATENAME>Karnataka</LEDSTATENAME><ADDRESS>12 Market Road</ADDRESS></LEDGER>` : '');
      expect(xml).toContain('<PARENT>Sundry Debtors</PARENT>');
      imports++;
      throw new Error('Connection dropped during import');
    });
    const client = new TallyCommandClient({ postXml }, companyName);
    const ensured = { ledger: { ...buyer, tallyLedgerId: 'buyer-guid' } };
    await expect(client.execute('tally.ensure_customer', { companyName, customer: buyer })).resolves.toMatchObject(ensured);
    await expect(client.execute('tally.ensure_customer', { companyName, customer: buyer })).resolves.toMatchObject(ensured);
    expect(imports).toBe(1);
  });

  it('leaves a same-name ledger in another accounting group untouched', async () => {
    const buyer = { name: 'Existing Ledger', state: 'Karnataka', address: '12 Market Road' };
    const postXml = vi.fn(async (xml: string) => {
      if (xml.includes('VoxCompanyHealth')) return wrap(`<COMPANY NAME="${companyName}"></COMPANY>`);
      if (xml.includes('VoxCustomers')) return wrap('');
      return wrap(`<LEDGER NAME="${buyer.name}"><PARENT>Indirect Expenses</PARENT></LEDGER>`);
    });
    const client = new TallyCommandClient({ postXml }, companyName);
    await expect(client.execute('tally.ensure_customer', { companyName, customer: buyer })).rejects.toThrow('outside Sundry Debtors');
    expect(postXml.mock.calls.some(([xml]) => xml.includes('Import Data'))).toBe(false);
  });

  it('submits separate CGST and SGST for a Karnataka fertilizer sale and uses the voucher number from the readback', async () => {
    const { client, writes } = fixture();
    await expect(client.execute('tally.verify_voucher', lookup)).resolves.toMatchObject({ verified: false });
    await expect(client.execute('tally.post_voucher', invoice)).resolves.toMatchObject({ posted: true });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toContain('<LEDGERNAME>CGST</LEDGERNAME>');
    expect(writes[0]).toContain('<LEDGERNAME>SGST</LEDGERNAME>');
    expect(writes[0]).toContain('<BILLTYPE>New Ref</BILLTYPE>');
    expect(writes[0]).not.toContain('<LEDGERNAME>IGST</LEDGERNAME>');
    await expect(client.execute('tally.verify_voucher', { ...lookup, tax: { cgst: '375.00', sgst: '375.00', igst: '0' } }))
      .resolves.toMatchObject({ verified: true, voucherNumber: '42', voucherGuid: 'voucher-guid' });
  });

  it('blocks a save when the Sales ledger is absent before submitting anything', async () => {
    const { client, writes } = fixture({ omitSalesLedger: true });
    await expect(client.execute('tally.post_voucher', invoice)).resolves.toMatchObject({ posted: false });
    expect(writes).toHaveLength(0);
  });

  it('blocks the actual invoice date in Educational Mode without submitting an import', async () => {
    const { client, writes } = fixture({ educational: true });
    await expect(client.health()).resolves.toMatchObject({ loadedCompanyName: companyName, isEducationalMode: true });
    await expect(client.execute('tally.post_voucher', { ...invoice, dateYyyymmdd: '20261210' })).resolves.toMatchObject({
      posted: false, rejectedReason: expect.stringContaining('10/12/2026'),
    });
    expect(writes).toHaveLength(0);
  });

  it.each([
    [true, '20261201'], [true, '20261202'], [true, '20261231'], [false, '20261210'],
  ])('sends the original date for mode %s and date %s', async (educational, date) => {
    const { client, writes } = fixture({ educational });
    await expect(client.execute('tally.post_voucher', { ...invoice, dateYyyymmdd: date })).resolves.toMatchObject({ posted: true });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toContain(`<DATE>${date}</DATE>`);
  });

  it('reports malformed imports as uncertain and refuses to verify mismatching amounts', async () => {
    const { client, writes } = fixture({ importReply: '<RESPONSE/>', voucherTotal: '15000.00' });
    await expect(client.execute('tally.post_voucher', invoice)).rejects.toThrow('inconclusive');
    expect(writes).toHaveLength(1);
    await expect(client.execute('tally.verify_voucher', lookup)).resolves.toMatchObject({ verified: false });
  });

  it('requires reconciliation for import exceptions and rejects the wrong tax even when the party total matches', async () => {
    const { client } = fixture({ importReply: '<RESPONSE><CREATED>1</CREATED><ERRORS>0</ERRORS><EXCEPTIONS>1</EXCEPTIONS></RESPONSE>',
      centralTax: '350.00' });
    await expect(client.execute('tally.post_voucher', invoice)).rejects.toThrow('inconclusive');
    await expect(client.execute('tally.verify_voucher', { ...lookup, tax: { cgst: '375.00', sgst: '375.00', igst: '0' } }))
      .resolves.toMatchObject({ verified: false });
  });
});
