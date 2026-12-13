import { buildFetchCustomersXml, buildFetchLedgersXml, buildFetchStockXml, buildHealthCheckXml, escapeXml, readTallyHealth, readTallyCustomers, readTallyField, readTallyLedgers, readTallyStock, type TallyLocalClient } from './tally-masters.js';
import { buildSalesVoucherXml, buildVerifyVoucherXml, parseTallyVoucherResponse, type SalesVoucherXmlInput } from './tally-vouchers.js';
import { fetchStockOptions, saveTallyStockItem, TallyStockItemInputSchema } from './tally-stock-write.js';

export const tallyDate = (date = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(date).replaceAll('-', '');

export function educationalVoucherDateError(date: string, isEducationalMode?: boolean): string | undefined {
  if (isEducationalMode !== true || !/^\d{8}$/.test(date)) return;
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(4, 6));
  const day = Number(date.slice(6));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day === 1 || day === 2 || day === lastDay) return;
  const label = `${date.slice(6)}/${date.slice(4, 6)}/${date.slice(0, 4)}`;
  return `TallyPrime is in Educational Mode and does not accept vouchers dated ${label}. Use an active TallyPrime licence to issue this invoice with its actual date.`;
}

export interface TallyHealth {
  isTallyAvailable: boolean;
  expectedCompanyName: string;
  loadedCompanyName?: string;
  companyCountry?: string;
  isEducationalMode?: boolean;
}

type Ledger = { name: string; parent: string; dutyHead?: string };
type Customer = { name: string; state: string; address: string; gstin?: string; mobile?: string; email?: string };
type CustomerIdentity = Pick<Customer, 'name' | 'state' | 'address' | 'gstin'>;

export function sameTallyBuyer(expected: CustomerIdentity, actual: CustomerIdentity): boolean {
  const normalize = (value: string) => value.normalize('NFC').trim().replace(/\s+/gu, ' ');
  const state = (value: string) => normalize(value.replace(/\s*&\s*/g, ' and ')).toLowerCase();
  return expected.name === actual.name && normalize(expected.address) === normalize(actual.address) &&
    state(expected.state) === state(actual.state) && (expected.gstin ?? '') === (actual.gstin ?? '');
}
type VoucherLookup = {
  companyName: string;
  idempotencyKey: string;
  dateYyyymmdd?: string;
  voucherType?: string;
  customerLedgerName?: string;
  total?: string;
  tax?: { cgst: string; sgst: string; igst: string };
};

export class TallyCommandClient {
  private readonly stockWrites = new Set<string>();
  private healthRequest?: Promise<TallyHealth>;
  private readonly names = {
    sales: process.env.TALLY_SALES_LEDGER || 'Sales Account',
    cgst: process.env.TALLY_CGST_LEDGER || 'CGST',
    sgst: process.env.TALLY_SGST_LEDGER || 'SGST',
    igst: process.env.TALLY_IGST_LEDGER || 'IGST',
  };
  private readonly adjustmentLedgers = {
    discount: process.env.TALLY_DISCOUNT_LEDGER || 'VOX Invoice Discount',
    charges: process.env.TALLY_CHARGES_LEDGER || 'VOX Invoice Charges',
    rounding: process.env.TALLY_ROUNDING_LEDGER || 'VOX Round Off',
  };

  constructor(private readonly tally: Pick<TallyLocalClient, 'postXml'>, private readonly companyName: string) {}

  health() {
    this.healthRequest ??= this.checkHealth().finally(() => { this.healthRequest = undefined; });
    return this.healthRequest;
  }

  private async checkHealth(): Promise<TallyHealth> {
    try {
      const details = readTallyHealth(await this.tally.postXml(buildHealthCheckXml()), this.companyName);
      return { isTallyAvailable: true, expectedCompanyName: this.companyName, ...details };
    } catch {
      return { isTallyAvailable: false, expectedCompanyName: this.companyName };
    }
  }

  private get postingLedgers(): Ledger[] {
    return [
      { name: this.names.sales, parent: 'Sales Accounts' },
      { name: this.names.cgst, parent: 'Duties & Taxes', dutyHead: 'Central Tax' },
      { name: this.names.sgst, parent: 'Duties & Taxes', dutyHead: 'State Tax' },
      { name: this.names.igst, parent: 'Duties & Taxes', dutyHead: 'Integrated Tax' },
      { name: this.adjustmentLedgers.discount, parent: 'Indirect Expenses' },
      { name: this.adjustmentLedgers.charges, parent: 'Indirect Incomes' },
      { name: this.adjustmentLedgers.rounding, parent: 'Indirect Expenses' },
    ];
  }

  private async getLedgers(required = this.postingLedgers) {
    return readTallyLedgers(await this.tally.postXml(buildFetchLedgersXml(this.companyName, required.map(ledger => ledger.name))));
  }

  private async saveLedger(ledger: Ledger, customer?: Customer, action: 'Create' | 'Alter' = 'Create') {
    const fields = ledger.dutyHead ? `<TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>${ledger.dutyHead}</GSTDUTYHEAD>` : '';
    const party = customer ? `<ISBILLWISEON>Yes</ISBILLWISEON><COUNTRYNAME>India</COUNTRYNAME><LEDSTATENAME>${escapeXml(customer.state)}</LEDSTATENAME>
      <GSTREGISTRATIONTYPE>${customer.gstin ? 'Regular' : 'Unregistered'}</GSTREGISTRATIONTYPE><PARTYGSTIN>${escapeXml(customer.gstin ?? '')}</PARTYGSTIN>
      <LEDGERMOBILE>${escapeXml(customer.mobile ?? '')}</LEDGERMOBILE><EMAIL>${escapeXml(customer.email ?? '')}</EMAIL>
      <ADDRESS.LIST TYPE="String"><ADDRESS>${escapeXml(customer.address)}</ADDRESS></ADDRESS.LIST>` : '';
    const xml = `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC>
      <REPORTNAME>All Masters</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(this.companyName)}</SVCURRENTCOMPANY></STATICVARIABLES>
      </REQUESTDESC><REQUESTDATA><TALLYMESSAGE><LEDGER NAME="${escapeXml(ledger.name)}" ACTION="${action}">
      <NAME>${escapeXml(ledger.name)}</NAME><PARENT>${escapeXml(ledger.parent)}</PARENT>${fields}${party}
      </LEDGER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
    const result = parseTallyVoucherResponse(await this.tally.postXml(xml));
    if ((action === 'Create' ? result.created : result.altered) !== 1 || result.errors || result.lineError) {
      throw new Error(result.lineError || `TallyPrime did not confirm saving ${ledger.name}.`);
    }
  }

  async execute(command: string, payload: unknown): Promise<unknown> {
    if (command === 'tally.health') return this.health();
    const company = (payload as { companyName?: string } | undefined)?.companyName;
    if (!company || company !== this.companyName) throw new Error('This request does not match the configured TallyPrime company.');
    const health = await this.health();
    if (!health.isTallyAvailable || health.loadedCompanyName !== company) {
      const message = `TallyPrime must be running with ${company} loaded.`;
      if (command === 'tally.post_voucher') return { posted: false, rejectedReason: message };
      throw new Error(message);
    }

    const usesIndianTax = ['tally.save_stock', 'tally.setup_posting', 'tally.create_customer',
      'tally.ensure_customer', 'tally.update_customer', 'tally.post_voucher'].includes(command);
    if (usesIndianTax && health.companyCountry && health.companyCountry.toLowerCase() !== 'india') {
      const message = `The company uses ${health.companyCountry}. VoxInvoice currently supports Indian GST for TallyPrime writes.`;
      if (command === 'tally.post_voucher') return { posted: false, rejectedReason: message };
      throw new Error(message);
    }

    switch (command) {
      case 'tally.fetch_stock': {
        const { stockNames } = payload as { stockNames?: string[] };
        const items = readTallyStock(await this.tally.postXml(buildFetchStockXml(company, stockNames)));
        const selected = stockNames ? new Set(stockNames.map(name => name.toLowerCase())) : undefined;
        return { companyName: company, items: selected ? items.filter(item => selected.has(item.name.toLowerCase())) : items };
      }
      case 'tally.stock_options':
        return { companyName: company, ...await fetchStockOptions(this.tally, company) };
      case 'tally.save_stock': {
        const request = payload as { item: unknown; update?: boolean; expectedGuid?: string };
        const item = TallyStockItemInputSchema.parse(request.item);
        const key = item.name.toLowerCase();
        if (this.stockWrites.has(key)) throw new Error('This stock item is being saved. Wait for the first save to finish.');
        this.stockWrites.add(key);
        try {
          return { companyName: company, stock: await saveTallyStockItem(this.tally, company, item, tallyDate(),
            request.update === true, request.expectedGuid) };
        } finally {
          this.stockWrites.delete(key);
        }
      }
      case 'tally.fetch_customers': {
        const { customerNames } = payload as { customerNames?: string[] };
        const ledgers = readTallyCustomers(await this.tally.postXml(buildFetchCustomersXml(company, customerNames)));
        const selected = customerNames ? new Set(customerNames.map(name => name.toLowerCase())) : undefined;
        return { ledgers: selected ? ledgers.filter(ledger => selected.has(ledger.name.toLowerCase())) : ledgers };
      }
      case 'tally.setup_posting': {
        const existing = await this.getLedgers();
        const configured = this.postingLedgers;
        if (new Set(configured.map(ledger => ledger.name.toLowerCase())).size !== configured.length) {
          throw new Error('Use distinct names for the Sales, GST and adjustment ledgers.');
        }
        const conflict = configured.find(ledger => existing.some(row => row.name.toLowerCase() === ledger.name.toLowerCase()
          && (row.parent !== ledger.parent || (ledger.dutyHead && row.dutyHead !== ledger.dutyHead))));
        if (conflict) throw new Error(`The existing ledger ${conflict.name} has a different accounting group or GST duty head.`);
        const created: string[] = [];
        for (const ledger of configured) {
          const match = existing.find(row => row.name.toLowerCase() === ledger.name.toLowerCase());
          if (!match) {
            await this.saveLedger(ledger);
            created.push(ledger.name);
          }
        }
        const confirmed = await this.getLedgers();
        if (this.postingLedgers.some(ledger => !confirmed.some(row => row.name.toLowerCase() === ledger.name.toLowerCase() &&
          row.parent === ledger.parent && (!ledger.dutyHead || row.dutyHead === ledger.dutyHead)))) {
          throw new Error('TallyPrime did not confirm the Sales and GST ledger setup.');
        }
        return { companyName: company, created };
      }
      case 'tally.create_customer':
      case 'tally.ensure_customer':
      case 'tally.update_customer': {
        const { customer, ledgerId } = payload as { customer: Customer; ledgerId?: string };
        const ensuring = command === 'tally.ensure_customer';
        const loadCustomers = async () => {
          const xml = await this.tally.postXml(buildFetchCustomersXml(company, [customer.name]));
          if (ensuring && (!/<COLLECTION(?:\s|\/?\s*>)/i.test(xml) || /<LINEERROR\b|<STATUS>0<\/STATUS>/i.test(xml))) {
            throw new Error('TallyPrime did not return a valid buyer ledger lookup.');
          }
          const matches = readTallyCustomers(xml).filter(row => row.name.toLowerCase() === customer.name.toLowerCase());
          if (matches.length > 1) throw new Error('TallyPrime returned more than one buyer ledger with this name.');
          return matches[0];
        };
        const existing = await loadCustomers();
        if (ensuring) {
          if (existing) return { ledger: existing };
          const ledgerXml = await this.tally.postXml(buildFetchLedgersXml(company, [customer.name]));
          if (!/<COLLECTION(?:\s|\/?\s*>)/i.test(ledgerXml) || /<LINEERROR\b|<STATUS>0<\/STATUS>/i.test(ledgerXml)) {
            throw new Error('TallyPrime did not return a valid ledger lookup.');
          }
          if (readTallyLedgers(ledgerXml).some(row => row.name.toLowerCase() === customer.name.toLowerCase())) {
            const concurrent = await loadCustomers();
            if (concurrent) return { ledger: concurrent };
            throw new Error('A ledger with this name already exists outside Sundry Debtors. Review the existing ledger groups.');
          }
          try {
            await this.saveLedger({ name: customer.name, parent: 'Sundry Debtors' }, customer);
          } catch (error) {
            // The master may have been created even if the import response was lost.
            const recovered = await loadCustomers();
            if (!recovered) throw error;
            return { ledger: recovered };
          }
          const ledger = await loadCustomers();
          if (!ledger) throw new Error('TallyPrime did not confirm the buyer ledger.');
          return { ledger };
        }
        const updating = command === 'tally.update_customer';
        if (!updating && existing) throw new Error('A TallyPrime customer with this name already exists. Refresh customers to use that ledger.');
        if (updating && (!existing || existing.tallyLedgerId !== ledgerId)) throw new Error('The customer name and ID do not match the TallyPrime ledger. Refresh customers.');
        await this.saveLedger({ name: customer.name, parent: 'Sundry Debtors' }, customer, updating ? 'Alter' : 'Create');
        const verified = await loadCustomers();
        if (!verified || (updating && verified.tallyLedgerId !== ledgerId)) throw new Error('TallyPrime did not verify the updated customer. Refresh customers before retrying.');
        return { ledger: verified };
      }
      case 'tally.post_voucher': {
        const input = payload as SalesVoucherXmlInput;
        const dateYyyymmdd = input.dateYyyymmdd ?? tallyDate();
        const dateError = educationalVoucherDateError(dateYyyymmdd, health.isEducationalMode);
        if (dateError) return { posted: false, rejectedReason: dateError };
        const amounts = [1, input.cgstTotal, input.sgstTotal, input.igstTotal, input.invoiceDiscountAmount, input.additionalCharges, input.roundingAdjustment];
        const required = this.postingLedgers.filter((_, index) => Number(amounts[index]));
        let ledgers: Awaited<ReturnType<TallyCommandClient['getLedgers']>>;
        let customers: ReturnType<typeof readTallyCustomers>;
        try {
          [ledgers, customers] = await Promise.all([
            this.getLedgers(required),
            this.tally.postXml(buildFetchCustomersXml(company, [input.customerLedgerName])).then(readTallyCustomers),
          ]);
        } catch {
          return { posted: false, rejectedReason: 'TallyPrime could not check the posting ledgers. Restore the connection and retry.' };
        }
        const missing = required.find(ledger => !ledgers.some(row => row.name.toLowerCase() === ledger.name.toLowerCase() &&
          row.parent === ledger.parent && (!ledger.dutyHead || row.dutyHead === ledger.dutyHead)));
        if (missing) return { posted: false, rejectedReason: `Set up or correct ${missing.name} in VOXINVOICE → TallyPrime Integration.` };
        const party = customers.find(ledger => ledger.name === input.customerLedgerName);
        if (!party || (input.customerLedgerId && input.customerLedgerId !== party.tallyLedgerId)) {
          return { posted: false, rejectedReason: 'The approved customer is missing from TallyPrime. Refresh customers or create the customer in VOXINVOICE.' };
        }
        const result = parseTallyVoucherResponse(await this.tally.postXml(buildSalesVoucherXml({
          ...input, dateYyyymmdd, billwise: party.billwise, ledgers: this.names, adjustmentLedgers: this.adjustmentLedgers,
        })));
        const conflictingActions = result.altered || result.combined || result.deleted || result.cancelled;
        if (result.created === 1 && !conflictingActions && !result.errors && !result.exceptions && !result.ignored && !result.lineError) {
          return { posted: true, voucherGuid: result.voucherGuid, rawSummary: 'TallyPrime reported one created voucher.' };
        }
        if (result.created === 0 && !conflictingActions && !result.exceptions &&
            (result.lineError || (result.hasImportResult && result.errors))) {
          return { posted: false, rejectedReason: result.lineError || `TallyPrime rejected the voucher with ${result.errors} error(s).` };
        }
        throw new Error('TallyPrime returned an inconclusive import result.');
      }
      case 'tally.verify_voucher': {
        const lookup = payload as VoucherLookup;
        const xml = await this.tally.postXml(buildVerifyVoucherXml(company, lookup.idempotencyKey, lookup.dateYyyymmdd));
        if (!/<COLLECTION(?:\s|>)/i.test(xml) || /<LINEERROR\b|<STATUS>0<\/STATUS>/i.test(xml)) throw new Error('TallyPrime did not return a valid voucher lookup.');
        const matches = [...xml.matchAll(/<VOUCHER(?:\s[^>]*)?>([\s\S]*?)<\/VOUCHER>/gi)]
          .map(match => match[1]!).filter(voucher => readTallyField(voucher, 'REFERENCE') === lookup.idempotencyKey ||
            readTallyField(voucher, 'NARRATION').includes(`(Ref: ${lookup.idempotencyKey})`));
        if (matches.length !== 1) return { verified: false };
        const voucher = matches[0]!;
        const voucherNumber = readTallyField(voucher, 'VOUCHERNUMBER');
        const voucherDate = readTallyField(voucher, 'DATE');
        const voucherGuid = readTallyField(voucher, 'GUID');
        const partyName = readTallyField(voucher, 'PARTYLEDGERNAME');
        const entryPattern = /<(?:ALL)?LEDGERENTRIES\.LIST(?:\s[^>]*)?>([\s\S]*?)<\/(?:ALL)?LEDGERENTRIES\.LIST>/gi;
        const entries = [...voucher.matchAll(entryPattern)].map(match => match[1]!);
        const partyEntry = entries.find(entry => readTallyField(entry, 'LEDGERNAME') === partyName);
        const amount = (partyEntry && readTallyField(partyEntry, 'AMOUNT')) || readTallyField(voucher.replace(entryPattern, ''), 'AMOUNT');
        const matchingAmount = !lookup.total || (amount && Math.abs(Number(amount)) === Number(lookup.total));
        const matchingTax = !lookup.tax || (['cgst', 'sgst', 'igst'] as const).every(head => {
          const ledger = this.names[head];
          const selected = entries.filter(entry => readTallyField(entry, 'LEDGERNAME') === ledger);
          const expected = Number(lookup.tax![head]);
          if (!selected.length) return expected === 0;
          if (selected.length !== 1) return false;
          const taxAmount = readTallyField(selected[0]!, 'AMOUNT');
          return Boolean(taxAmount) && Number(taxAmount) === expected;
        });
        return { verified: Boolean(voucherNumber && voucherGuid && /^\d{8}$/.test(voucherDate) && matchingAmount && matchingTax &&
          (!lookup.dateYyyymmdd || voucherDate === lookup.dateYyyymmdd) &&
          !/^yes$/i.test(readTallyField(voucher, 'ISCANCELLED')) &&
          (!lookup.voucherType || readTallyField(voucher, 'VOUCHERTYPENAME') === lookup.voucherType) &&
          (!lookup.customerLedgerName || partyName === lookup.customerLedgerName)),
        voucherNumber, voucherDate, voucherGuid };
      }
      default:
        throw new Error(`Unsupported connector command: ${command}`);
    }
  }
}
