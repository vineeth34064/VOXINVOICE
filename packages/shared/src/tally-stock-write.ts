import { z } from 'zod';
import {
  buildFetchStockGroupsXml, buildFetchStockUnitsXml, buildFetchStockXml, escapeXml,
  readTallyField, readTallyStock, readTallyStockBody, readTallyStockGroups, readTallyStockUnits, type TallyLocalClient,
} from './tally-masters.js';
import { parseTallyVoucherResponse } from './tally-vouchers.js';

const text = (max: number) => z.string().trim().min(1).max(max).refine(value => !/\p{C}/u.test(value));
const amount = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/);
export const StockLevelSchema = z.string().trim().regex(/^\d{1,10}(?:\.\d{1,4})?$/, 'Enter a non-negative quantity with up to four decimal places.');
export const TallyStockItemInputSchema = z.object({
  name: text(160),
  category: text(100),
  createGroup: z.boolean().optional(),
  unit: text(32),
  hsnCode: z.string().trim().regex(/^(?:\d{4}|\d{6}|\d{8})$/, 'Enter a 4-, 6- or 8-digit goods HSN code.'),
  gstRatePercent: z.string().regex(/^\d{1,2}(?:\.\d{1,2})?$/)
    .refine(value => Number(value) > 0 && Number(value) <= 28 && Math.round(Number(value) * 100) % 2 === 0,
      'Enter a supported positive GST rate up to 28% that splits into equal two-decimal CGST and SGST rates.'),
  sellingPrice: amount.optional(),
  openingQuantity: StockLevelSchema.optional(),
  purchasePrice: amount.optional(),
  description: z.string().trim().max(500).refine(value => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value)).optional(),
});

export type TallyStockItemInput = z.infer<typeof TallyStockItemInputSchema>;
type Client = Pick<TallyLocalClient, 'postXml'>;

const normalize = (value: string) => value.trim().toLowerCase();
const addField = (tag: string, value: string) => `<${tag}>${escapeXml(value)}</${tag}>`;

function importXml(company: string, master: string): string {
  return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC>
    <REPORTNAME>All Masters</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(company)}</SVCURRENTCOMPANY></STATICVARIABLES>
    </REQUESTDESC><REQUESTDATA><TALLYMESSAGE>${master}</TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
}

function datedEntries(previous: string, tag: string, dateTag: string, date: string, entry: string): string {
  const entries = [...previous.matchAll(new RegExp(`<${tag}\\.LIST(?:\\s[^>]*)?>[\\s\\S]*?</${tag}\\.LIST>`, 'gi'))]
    .map(match => match[0])
    .filter(row => readTallyField(row, dateTag) !== date);
  return [...entries, entry].sort((a, b) => readTallyField(a, dateTag).localeCompare(readTallyField(b, dateTag))).join('');
}

type Stock = ReturnType<typeof readTallyStock>[number];

export function buildSaveStockItemXml(company: string, input: TallyStockItemInput, date: string, previous?: string, existing?: Stock): string {
  if (!/^\d{8}$/.test(date)) throw new Error('Invalid stock effective date.');
  const { name, unit, category, hsnCode, sellingPrice, purchasePrice, description, gstRatePercent } = input;
  const split = (Number(gstRatePercent) / 2).toFixed(2);
  const rates = [['Central Tax', split], ['State Tax', split], ['Integrated Tax', gstRatePercent], ['Cess', '0']];
  const gstRates = rates.map(([head, rate]) => `<RATEDETAILS.LIST>${addField('GSTRATEDUTYHEAD', head!)}
    <GSTRATEVALUATIONTYPE>Based on Value</GSTRATEVALUATIONTYPE>${addField('GSTRATE', rate!)}</RATEDETAILS.LIST>`).join('');
  const gst = `<GSTDETAILS.LIST><APPLICABLEFROM>${date}</APPLICABLEFROM><CALCULATIONTYPE>On Value</CALCULATIONTYPE>
    ${addField('HSNCODE', hsnCode)}<TAXABILITY>Taxable</TAXABILITY>
    <STATEWISEDETAILS.LIST><STATENAME>&#4; Any</STATENAME>${gstRates}</STATEWISEDETAILS.LIST></GSTDETAILS.LIST>`;
  const hsn = `<HSNDETAILS.LIST><APPLICABLEFROM>${date}</APPLICABLEFROM>${addField('HSNCODE', hsnCode)}</HSNDETAILS.LIST>`;
  const prices = (tag: string, price: string) => datedEntries(previous ?? '', tag, 'DATE', date,
    `<${tag}.LIST><DATE>${date}</DATE>${addField('RATE', `${price}/${unit}`)}</${tag}.LIST>`);
  const hsnChanged = existing?.hsnCode !== hsnCode;
  const gstChanged = hsnChanged || Number(existing?.gstRatePercent || NaN) !== Number(gstRatePercent);
  const sellingPriceChanged = sellingPrice !== undefined && Number(existing?.sellingPrice || 0) !== Number(sellingPrice);
  const purchasePriceChanged = purchasePrice !== undefined && Number(existing?.purchasePrice || NaN) !== Number(purchasePrice);
  return importXml(company, `<STOCKITEM NAME="${escapeXml(name)}" ACTION="${previous ? 'Alter' : 'Create'}">
    ${addField('NAME', name)}${existing?.category === category ? '' : addField('PARENT', category === 'Ungrouped' ? 'Primary' : category)}
    ${existing ? '' : addField('BASEUNITS', unit)}
    ${description === undefined || existing?.description === description ? '' : addField('DESCRIPTION', description)}
    ${gstChanged ? '<GSTAPPLICABLE>&#4; Applicable</GSTAPPLICABLE><GSTTYPEOFSUPPLY>Goods</GSTTYPEOFSUPPLY>' : ''}
    ${gstChanged ? datedEntries(previous ?? '', 'GSTDETAILS', 'APPLICABLEFROM', date, gst) : ''}
    ${hsnChanged ? datedEntries(previous ?? '', 'HSNDETAILS', 'APPLICABLEFROM', date, hsn) : ''}
    ${sellingPriceChanged && Number(sellingPrice) > 0 ? prices('STANDARDPRICELIST', sellingPrice!) : ''}
    ${!previous && Number(input.openingQuantity) > 0 ? addField('OPENINGBALANCE', `${input.openingQuantity} ${unit}`) : ''}
    ${purchasePriceChanged ? prices('STANDARDCOSTLIST', purchasePrice) : ''}
    </STOCKITEM>`);
}

export async function fetchStockOptions(tally: Client, company: string) {
  const [groups, units] = await Promise.all([
    tally.postXml(buildFetchStockGroupsXml(company)).then(readTallyStockGroups),
    tally.postXml(buildFetchStockUnitsXml(company)).then(readTallyStockUnits),
  ]);
  return { groups: ['Ungrouped', ...groups].sort(), units: [...new Set(units)].sort() };
}

function matchesStock(stock: Stock, input: TallyStockItemInput) {
  return Boolean(stock.sku && !stock.hasCess && stock.unit === input.unit && stock.category === input.category &&
    stock.hsnCode === input.hsnCode && stock.gstRatePercent && Number(stock.gstRatePercent) === Number(input.gstRatePercent) &&
    (input.sellingPrice === undefined || Number(stock.sellingPrice || 0) === Number(input.sellingPrice)) &&
    (input.openingQuantity === undefined || Number(stock.openingQuantity ?? 0) === Number(input.openingQuantity)) &&
    (input.purchasePrice === undefined || (stock.purchasePrice && Number(stock.purchasePrice) === Number(input.purchasePrice))) &&
    (input.description === undefined || (stock.description ?? '') === input.description));
}

export async function saveTallyStockItem(tally: Client, company: string, input: TallyStockItemInput, date: string, update: boolean, expectedGuid?: string) {
  const load = () => tally.postXml(buildFetchStockXml(company, [input.name]));
  const findItem = (xml: string) => {
    const matches = readTallyStock(xml).filter(stock => normalize(stock.name) === normalize(input.name));
    if (matches.length > 1) throw new Error('More than one TallyPrime stock item matched this name. Refresh stock before retrying.');
    return matches[0];
  };
  if (update && input.openingQuantity !== undefined) throw new Error('Enter opening quantities only when creating stock items.');
  const before = await load();
  const existing = findItem(before);
  if (expectedGuid && existing?.sku !== expectedGuid) throw new Error('Refresh stock. The TallyPrime stock item identity changed.');
  // A retry after a confirmed import or a lost response reuses the same item.
  if (existing && matchesStock(existing, input)) return existing;
  if (existing && !update) throw new Error('A TallyPrime stock item with that name already exists. Refresh stock and open the existing item to edit it.');
  if (update && !existing) throw new Error('The linked TallyPrime stock item is missing. Refresh stock before editing it.');
  if (existing && (existing.name !== input.name || existing.unit !== input.unit || existing.hasCess)) {
    throw new Error('Keep the name and base unit of existing items. Stock items with cess require specialised tax configuration.');
  }
  const previous = existing ? readTallyStockBody(before, existing.name) : undefined;
  const changesTax = existing && (existing.hsnCode !== input.hsnCode || Number(existing.gstRatePercent || NaN) !== Number(input.gstRatePercent));
  if (changesTax && previous && [...previous.matchAll(/<STATENAME(?:\s[^>]*)?>([^<]*)<\/STATENAME>/gi)]
    .some(match => !/^\s*(?:&#4;\s*)?Any\s*$/i.test(match[1]!))) {
    throw new Error('This item has state-specific GST history. Review it in your GST accounting workflow.');
  }
  const options = await fetchStockOptions(tally, company);
  if (!options.units.includes(input.unit)) throw new Error('Select a base unit already configured in the TallyPrime company.');
  if (!options.groups.includes(input.category)) {
    if (!input.createGroup || options.groups.some(group => normalize(group) === normalize(input.category))) {
      throw new Error('Select the existing stock group or choose to create a new group.');
    }
    await tally.postXml(importXml(company, `<STOCKGROUP NAME="${escapeXml(input.category)}" ACTION="Create">
      ${addField('NAME', input.category)}<PARENT>Primary</PARENT><ISADDABLE>No</ISADDABLE></STOCKGROUP>`));
    const groups = readTallyStockGroups(await tally.postXml(buildFetchStockGroupsXml(company)));
    if (!groups.includes(input.category)) throw new Error('TallyPrime did not confirm the new stock group.');
  }
  const saved = parseTallyVoucherResponse(await tally.postXml(buildSaveStockItemXml(company, input, date, previous, existing)));
  if (!saved.hasImportResult || saved.errors || saved.exceptions || saved.ignored || saved.combined || saved.deleted ||
      saved.cancelled || saved.lineError || saved.created !== (update ? 0 : 1) || saved.altered !== (update ? 1 : 0)) {
    throw new Error(saved.lineError || 'TallyPrime did not confirm the stock item import. Refresh stock before retrying.');
  }
  const verified = findItem(await load());
  if (!verified || !matchesStock(verified, input) || (existing && verified.sku !== existing.sku)) {
    throw new Error('TallyPrime did not return the expected stock item details after saving. Refresh stock before retrying.');
  }
  return verified;
}
