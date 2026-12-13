import { describe, expect, it, vi } from 'vitest';
import { buildSaveStockItemXml, saveTallyStockItem } from './tally-stock-write.js';

const company = 'Apex Sample Traders';
const date = '20261203';
const input = { name: 'Urea 50 kg', category: 'Fertilisers', unit: 'Bag', hsnCode: '31021000', gstRatePercent: '5',
  sellingPrice: '280.00', description: 'Sample stock' };
const wrap = (content = '') => `<ENVELOPE><BODY><DATA><COLLECTION>${content}</COLLECTION></DATA></BODY></ENVELOPE>`;
const exportItem = (price = '280.00') => wrap(`<STOCKITEM NAME="Urea 50 kg"><GUID>ura-001</GUID><PARENT>Fertilisers</PARENT>
  <BASEUNITS>Bag</BASEUNITS><DESCRIPTION>Sample stock</DESCRIPTION>
  <GSTDETAILS.LIST><APPLICABLEFROM>20260401</APPLICABLEFROM><HSNCODE>31021000</HSNCODE><STATEWISEDETAILS.LIST>
  <STATENAME>&#4; Any</STATENAME><RATEDETAILS.LIST><GSTRATEDUTYHEAD>Integrated Tax</GSTRATEDUTYHEAD><GSTRATE>5</GSTRATE></RATEDETAILS.LIST>
  </STATEWISEDETAILS.LIST></GSTDETAILS.LIST>
  <STANDARDPRICELIST.LIST><DATE>20260401</DATE><RATE>${price}/Bag</RATE></STANDARDPRICELIST.LIST>
  </STOCKITEM>`);

function fixture(initialXml: string, finalXml: string, importReply: string) {
  const writes: string[] = [];
  const postXml = vi.fn(async (xml: string) => {
    if (xml.includes('VoxStockGroups')) return wrap('<STOCKGROUP NAME="Fertilisers"><NAME>Fertilisers</NAME></STOCKGROUP>');
    if (xml.includes('VoxStockUnits')) return wrap('<UNIT NAME="Bag"><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT></UNIT>');
    if (xml.includes('<ID>VoxStock</ID>')) return writes.length ? finalXml : initialXml;
    writes.push(xml);
    return importReply;
  });
  return { tally: { postXml }, writes };
}

describe('TallyPrime stock item import and readback', () => {
  it('creates a stock item once and treats a matching readback as an idempotent retry', async () => {
    const { tally, writes } = fixture(wrap(), exportItem(), '<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><ERRORS>0</ERRORS></RESPONSE>');
    await expect(saveTallyStockItem(tally, company, input, date, false)).resolves.toMatchObject({ sku: 'ura-001', sellingPrice: '280.00' });
    expect(writes[0]).toContain('<STOCKITEM NAME="Urea 50 kg" ACTION="Create">');
    expect(writes[0]).toContain('<GSTRATE>2.50</GSTRATE>');
    expect(writes[0]).toContain('<RATE>280.00/Bag</RATE>');
    expect(writes[0]).not.toContain('OPENINGBALANCE');
    await expect(saveTallyStockItem(tally, company, input, date, false)).resolves.toMatchObject({ sku: 'ura-001' });
    expect(writes).toHaveLength(1);
  });

  it('writes opening stock in the base unit and verifies it without requiring a fixed selling rate', async () => {
    const { sellingPrice: _sellingPrice, ...details } = input;
    const item = { ...details, openingQuantity: '12' };
    const live = exportItem('').replace('</STOCKITEM>', '<OPENINGBALANCE>12 Bag</OPENINGBALANCE><CLOSINGBALANCE>7 Bag</CLOSINGBALANCE></STOCKITEM>');
    const { tally, writes } = fixture(wrap(), live, '<RESPONSE><CREATED>1</CREATED><ERRORS>0</ERRORS></RESPONSE>');
    await expect(saveTallyStockItem(tally, company, item, date, false))
      .resolves.toMatchObject({ openingQuantity: '12', stockQuantity: '7', sellingPrice: '' });
    expect(writes[0]).toContain('<OPENINGBALANCE>12 Bag</OPENINGBALANCE>');
    expect(writes[0]).not.toContain('STANDARDPRICELIST');
    await expect(saveTallyStockItem(tally, company, item, date, true)).rejects.toThrow('only when creating');
  });

  it('preserves older prices and leaves GST configuration untouched during a price alteration', async () => {
    const { tally, writes } = fixture(exportItem(), exportItem('290.00'), '<RESPONSE><CREATED>0</CREATED><ALTERED>1</ALTERED><ERRORS>0</ERRORS></RESPONSE>');
    await expect(saveTallyStockItem(tally, company, { ...input, sellingPrice: '290.00' }, date, true, 'ura-001')).resolves.toMatchObject({ sellingPrice: '290.00' });
    expect(writes[0]).toContain('ACTION="Alter"');
    expect(writes[0]).toContain('<RATE>280.00/Bag</RATE>');
    expect(writes[0]).toContain('<DATE>20261203</DATE><RATE>290.00/Bag</RATE>');
    expect(writes[0]).not.toContain('GSTDETAILS');
  });

  it('rejects duplicate names with different values and import acknowledgements without a matching readback', async () => {
    const duplicate = fixture(exportItem('250.00'), wrap(), '');
    await expect(saveTallyStockItem(duplicate.tally, company, input, date, false)).rejects.toThrow('already exists');
    expect(duplicate.writes).toHaveLength(0);
    const mismatch = fixture(wrap(), exportItem('250.00'), '<RESPONSE><CREATED>1</CREATED><ERRORS>0</ERRORS></RESPONSE>');
    await expect(saveTallyStockItem(mismatch.tally, company, input, date, false)).rejects.toThrow('expected stock item details');
    expect(buildSaveStockItemXml(company, { ...input, name: 'Plants & Seeds' }, date)).toContain('Plants &amp; Seeds');
  });
});
