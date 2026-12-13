import { escapeXml, readTallyField } from './tally-masters.js';

export { escapeXml } from './tally-masters.js';

export interface VoucherItemPayload {
  stockItemName: string;
  quantity: string;
  unit: string;
  rate: string;
  discountPercent?: string;
  amount: string;
}

export interface SalesVoucherXmlInput {
  idempotencyKey: string;
  companyName: string;
  voucherType: string;
  customerLedgerName: string;
  customerLedgerId?: string;
  supplyType: 'INTRA_STATE' | 'INTER_STATE' | string;
  grandTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  invoiceDiscountAmount?: string;
  additionalCharges?: string;
  roundingAdjustment?: string;
  adjustmentLedgers?: { discount?: string; charges?: string; rounding?: string };
  narration: string;
  dateYyyymmdd?: string;
  ledgers?: { sales: string; cgst: string; sgst: string; igst: string };
  placeOfSupply?: string;
  billwise?: boolean;
  items: VoucherItemPayload[];
}

export function buildSalesVoucherXml(input: SalesVoucherXmlInput): string {
  const today = input.dateYyyymmdd ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date()).replace(/-/g, '');
  const ledgers = input.ledgers ?? { sales: 'Sales Account', cgst: 'CGST', sgst: 'SGST', igst: 'IGST' };

  const inventoryXml = input.items
    .map(
      (item) => `
        <ALLINVENTORYENTRIES.LIST>
          <STOCKITEMNAME>${escapeXml(item.stockItemName)}</STOCKITEMNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <RATE>${escapeXml(item.rate)}/${escapeXml(item.unit)}</RATE>
          ${Number(item.discountPercent) > 0 ? `<DISCOUNT>${escapeXml(item.discountPercent!)}</DISCOUNT>` : ''}
          <AMOUNT>${escapeXml(item.amount)}</AMOUNT>
          <ACTUALQTY>${escapeXml(item.quantity)} ${escapeXml(item.unit)}</ACTUALQTY>
          <BILLEDQTY>${escapeXml(item.quantity)} ${escapeXml(item.unit)}</BILLEDQTY>
          <ACCOUNTINGALLOCATIONS.LIST>
            <LEDGERNAME>${escapeXml(ledgers.sales)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>${escapeXml(item.amount)}</AMOUNT>
          </ACCOUNTINGALLOCATIONS.LIST>
        </ALLINVENTORYENTRIES.LIST>`,
    )
    .join('');

  const taxEntries: string[] = [];
  if (Number(input.cgstTotal) > 0) {
    taxEntries.push(`
        <LEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(ledgers.cgst)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <AMOUNT>${escapeXml(input.cgstTotal)}</AMOUNT>
        </LEDGERENTRIES.LIST>`);
  }
  if (Number(input.sgstTotal) > 0) {
    taxEntries.push(`
        <LEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(ledgers.sgst)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <AMOUNT>${escapeXml(input.sgstTotal)}</AMOUNT>
        </LEDGERENTRIES.LIST>`);
  }
  if (Number(input.igstTotal) > 0) {
    taxEntries.push(`
        <LEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(ledgers.igst)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <AMOUNT>${escapeXml(input.igstTotal)}</AMOUNT>
        </LEDGERENTRIES.LIST>`);
  }

  const adjustments: Array<[number, string | undefined]> = [
    [-Number(input.invoiceDiscountAmount ?? 0), input.adjustmentLedgers?.discount],
    [Number(input.additionalCharges ?? 0), input.adjustmentLedgers?.charges],
    [Number(input.roundingAdjustment ?? 0), input.adjustmentLedgers?.rounding],
  ];
  for (const [amount, ledger] of adjustments) {
    if (!amount) continue;
    if (!ledger) throw new Error('Configure the TallyPrime discount, charges or rounding ledger required by this invoice.');
    taxEntries.push(`<LEDGERENTRIES.LIST><LEDGERNAME>${escapeXml(ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${amount < 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${amount.toFixed(2)}</AMOUNT></LEDGERENTRIES.LIST>`);
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(input.companyName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="${escapeXml(input.voucherType)}" ACTION="Create" OBJVIEW="Invoice Voucher View">
            <DATE>${escapeXml(today)}</DATE>
            <VOUCHERTYPENAME>${escapeXml(input.voucherType)}</VOUCHERTYPENAME>
            <PARTYLEDGERNAME>${escapeXml(input.customerLedgerName)}</PARTYLEDGERNAME>
            <REFERENCE>${escapeXml(input.idempotencyKey)}</REFERENCE>
            ${input.placeOfSupply ? `<PLACEOFSUPPLY>${escapeXml(input.placeOfSupply)}</PLACEOFSUPPLY>` : ''}
            <NARRATION>${escapeXml(input.narration)}</NARRATION>
            <PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>
            <ISINVOICE>Yes</ISINVOICE>
            <LEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(input.customerLedgerName)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
              <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
              <ISLASTDEEMEDPOSITIVE>Yes</ISLASTDEEMEDPOSITIVE>
              <AMOUNT>-${escapeXml(input.grandTotal)}</AMOUNT>
              ${input.billwise ? `<BILLALLOCATIONS.LIST><NAME>${escapeXml(input.idempotencyKey)}</NAME><BILLTYPE>New Ref</BILLTYPE><AMOUNT>-${escapeXml(input.grandTotal)}</AMOUNT></BILLALLOCATIONS.LIST>` : ''}
            </LEDGERENTRIES.LIST>${taxEntries.join('')}${inventoryXml}
          </VOUCHER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

export function buildVerifyVoucherXml(companyName: string, idempotencyKey: string, dateYyyymmdd?: string): string {
  if (!/^[\w-]+$/.test(idempotencyKey) || (dateYyyymmdd && !/^\d{8}$/.test(dateYyyymmdd))) throw new Error('Invalid TallyPrime voucher reference.');
  return `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>VoxVerifyVoucher</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        ${dateYyyymmdd ? `<SVFROMDATE>${dateYyyymmdd}</SVFROMDATE><SVTODATE>${dateYyyymmdd}</SVTODATE>` : ''}
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="VoxVerifyVoucher">
            <TYPE>Voucher</TYPE>
            <FETCH>VOUCHERNUMBER,GUID,DATE,NARRATION,REFERENCE,AMOUNT,VOUCHERTYPENAME,PARTYLEDGERNAME,ISCANCELLED,ALLLEDGERENTRIES.LEDGERNAME,ALLLEDGERENTRIES.AMOUNT</FETCH>
            <FILTER>VoxIdemFilter</FILTER>
          </COLLECTION>
          <SYSTEM TYPE="Formulae" NAME="VoxIdemFilter">$$IsEqual:$Reference:"${escapeXml(idempotencyKey)}" OR $$IsContains:$Narration:"(Ref: ${escapeXml(idempotencyKey)})"</SYSTEM>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

export interface ParsedTallyResponse {
  created: number;
  altered: number;
  errors: number;
  ignored: number;
  exceptions: number;
  combined: number;
  deleted: number;
  cancelled: number;
  hasImportResult: boolean;
  lineError?: string;
  voucherNumber?: string;
  voucherGuid?: string;
}

export function parseTallyVoucherResponse(xml: string): ParsedTallyResponse {
  const extractNum = (tag: string): number => {
    const m = xml.match(new RegExp(`<${tag}>\\s*(\\d+)\\s*</${tag}>`, 'i'));
    return m ? Number(m[1]) : 0;
  };
  const extractText = (tag: string): string | undefined => {
    const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i'));
    return m?.[1]?.trim();
  };

  return {
    created: extractNum('CREATED'),
    altered: extractNum('ALTERED'),
    errors: extractNum('ERRORS'),
    ignored: extractNum('IGNORED'),
    exceptions: extractNum('EXCEPTIONS'),
    combined: extractNum('COMBINED'),
    deleted: extractNum('DELETED'),
    cancelled: extractNum('CANCELLED'),
    hasImportResult: /<CREATED>\s*\d+\s*<\/CREATED>/i.test(xml),
    lineError: readTallyField(xml, 'LINEERROR') || undefined,
    voucherNumber: extractText('VOUCHERNUMBER') ?? extractText('LASTVCHID'),
    voucherGuid: extractText('GUID'),
  };
}
