import { describe, expect, it } from 'vitest';
import { readTallyCompanies, readTallyStock } from './tally-masters.js';

describe('TallyPrime master exports', () => {
  it('reads company names from the collection and ignores the company count', () => {
    const xml = '<ENVELOPE><COMPANY>1</COMPANY><DATA><COLLECTION><COMPANY NAME="Apex &amp; Co"></COMPANY></COLLECTION></DATA></ENVELOPE>';
    expect(readTallyCompanies(xml)).toEqual(['Apex & Co']);
  });

  it('reads grouped stock and effective tax rates in the TallyPrime 2.1 format', () => {
    const xml = `<ENVELOPE><DATA><COLLECTION>
      <STOCKITEM NAME="Wireless Mouse">
        <GUID>item-1</GUID><PARENT TYPE="String">Computer Accessories</PARENT><BASEUNITS TYPE="String">Nos</BASEUNITS>
        <DESCRIPTION TYPE="String">Sample computer pointing device</DESCRIPTION>
        <LANGUAGENAME.LIST><NAME.LIST TYPE="String"><NAME>Wireless Mouse</NAME><NAME>MOUSE-WL</NAME></NAME.LIST></LANGUAGENAME.LIST>
        <CLOSINGBALANCE TYPE="Quantity"></CLOSINGBALANCE>
        <GSTDETAILS.LIST><APPLICABLEFROM>20260401</APPLICABLEFROM><HSNCODE/>
          <STATEWISEDETAILS.LIST>
            <RATEDETAILS.LIST><GSTRATEDUTYHEAD>Central Tax</GSTRATEDUTYHEAD><GSTRATE> 9</GSTRATE></RATEDETAILS.LIST>
            <RATEDETAILS.LIST><GSTRATEDUTYHEAD>State Tax</GSTRATEDUTYHEAD><GSTRATE> 9</GSTRATE></RATEDETAILS.LIST>
            <RATEDETAILS.LIST><GSTRATEDUTYHEAD>Integrated Tax</GSTRATEDUTYHEAD><GSTRATE> 18</GSTRATE></RATEDETAILS.LIST>
            <RATEDETAILS.LIST><GSTRATEDUTYHEAD>Cess</GSTRATEDUTYHEAD><GSTRATE> 18</GSTRATE></RATEDETAILS.LIST>
          </STATEWISEDETAILS.LIST>
        </GSTDETAILS.LIST>
        <STANDARDPRICELIST.LIST><DATE>20270101</DATE><RATE>499.00/Nos</RATE></STANDARDPRICELIST.LIST>
        <STANDARDCOSTLIST.LIST><DATE>20260401</DATE><RATE>500.00/Nos</RATE></STANDARDCOSTLIST.LIST>
        <STANDARDCOSTLIST.LIST><DATE>20270101</DATE><RATE>519.50/Nos</RATE></STANDARDCOSTLIST.LIST>
      </STOCKITEM></COLLECTION></DATA></ENVELOPE>`;
    expect(readTallyStock(xml, new Date('2026-12-02T00:00:00Z'))).toEqual([{
      sku: 'item-1', name: 'Wireless Mouse', category: 'Computer Accessories', unit: 'Nos',
      aliases: ['MOUSE-WL'], description: 'Sample computer pointing device', purchasePrice: '500.00',
      hsnCode: '', sellingPrice: '', gstRatePercent: '18.00', hasCess: true, stockQuantity: '0',
    }]);
  });
});
