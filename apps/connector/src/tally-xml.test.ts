import { describe, expect, it } from 'vitest';
import {
  buildSalesVoucherXml,
  buildVerifyVoucherXml,
  escapeXml,
  parseTallyVoucherResponse,
} from './tally-xml.js';

describe('TallyPrime XML Builder & Parser', () => {
  it('escapes XML special characters to prevent XML injection', () => {
    expect(escapeXml('Ramesh & Sons <Agro> "Best"\'s')).toBe(
      'Ramesh &amp; Sons &lt;Agro&gt; &quot;Best&quot;&apos;s',
    );
  });

  it('generates valid TallyPrime Sales Voucher XML with idempotency narration', () => {
    const xml = buildSalesVoucherXml({
      idempotencyKey: '11111111-2222-3333-4444-555555555555',
      companyName: 'Kisan Agro Supplies FY26',
      voucherType: 'Sales',
      customerLedgerName: 'Ramesh Traders',
      supplyType: 'INTRA_STATE',
      grandTotal: '58.00',
      cgstTotal: '1.38',
      sgstTotal: '1.38',
      igstTotal: '0.00',
      narration: 'VOXINVOICE Ref: 11111111-2222-3333-4444-555555555555',
      dateYyyymmdd: '20261130',
      items: [
        {
          stockItemName: 'Neem Coated Urea (Kg)',
          quantity: '10',
          unit: 'kg',
          rate: '5.50',
          amount: '55.00',
        },
      ],
    });

    expect(xml).toContain('<SVCURRENTCOMPANY>Kisan Agro Supplies FY26</SVCURRENTCOMPANY>');
    expect(xml).toContain('<PARTYLEDGERNAME>Ramesh Traders</PARTYLEDGERNAME>');
    expect(xml).toContain('<STOCKITEMNAME>Neem Coated Urea (Kg)</STOCKITEMNAME>');
    expect(xml).toContain('<LEDGERNAME>CGST</LEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>SGST</LEDGERNAME>');
    expect(xml).not.toContain('<LEDGERNAME>IGST</LEDGERNAME>');
  });

  it('builds voucher verification XML filtering by idempotencyKey', () => {
    const xml = buildVerifyVoucherXml('Kisan Agro Supplies FY26', 'idem-123');
    expect(xml).toContain('VoxVerifyVoucher');
    expect(xml).toContain('idem-123');
  });

  it('parses TallyPrime success and rejection responses accurately', () => {
    const okXml = `<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><ERRORS>0</ERRORS><VOUCHERNUMBER>SAL/26-27/0042</VOUCHERNUMBER><GUID>guid-99</GUID></RESPONSE>`;
    const ok = parseTallyVoucherResponse(okXml);
    expect(ok.created).toBe(1);
    expect(ok.errors).toBe(0);
    expect(ok.voucherNumber).toBe('SAL/26-27/0042');
    expect(ok.voucherGuid).toBe('guid-99');

    const errXml = `<RESPONSE><CREATED>0</CREATED><ERRORS>1</ERRORS><LINEERROR>Ledger 'Unknown Party' does not exist!</LINEERROR></RESPONSE>`;
    const err = parseTallyVoucherResponse(errXml);
    expect(err.created).toBe(0);
    expect(err.errors).toBe(1);
    expect(err.lineError).toContain('does not exist');
  });
});
