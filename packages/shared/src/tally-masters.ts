export function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function decodeXml(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos|#4|#x4);/gi, (_, entity: string) =>
    ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity.toLowerCase()] ?? '')).trim();
}

export function readTallyField(xml: string, tag: string): string {
  return decodeXml(xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, 'i'))?.[1] ?? '');
}

function collectionXml(id: string, definition: string, companyName?: string, names?: readonly string[]): string {
  // Only include names that can be represented as quoted TDL strings. The caller
  // still matches the returned names when an existing name needs a full export.
  const filter = names?.length && names.length <= 100 && names.every(name => name.length <= 200 && !/["\\\p{C}]/u.test(name))
    ? names.map(name => `$$IsEqual:($$Upper:$Name):"${escapeXml(name.toUpperCase())}"`).join(' OR ')
    : undefined;
  return `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER>
  <BODY><DESC>
    <STATICVARIABLES>
      ${companyName ? `<SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>` : ''}
      <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
    </STATICVARIABLES>
    <TDL><TDLMESSAGE><COLLECTION NAME="${id}">${definition}${filter ? '<FILTER>VoxSelectedNames</FILTER>' : ''}</COLLECTION>
      ${filter ? `<SYSTEM TYPE="Formulae" NAME="VoxSelectedNames">${filter}</SYSTEM>` : ''}
    </TDLMESSAGE></TDL>
  </DESC></BODY>
</ENVELOPE>`;
}

export function buildHealthCheckXml(): string {
  return collectionXml('VoxCompanyHealth', `<TYPE>Company</TYPE><NATIVEMETHOD>Name</NATIVEMETHOD>
    <COMPUTE>VOXEDUCATIONAL:$$LicenseInfo:IsEducationalMode</COMPUTE><FETCH>NAME,COUNTRYNAME,VOXEDUCATIONAL</FETCH>`);
}

export function buildFetchCompanyXml(companyName: string): string {
  return collectionXml('VoxCompanyProfile', '<TYPE>Company</TYPE><FETCH>NAME,STATENAME,COUNTRYNAME</FETCH>', companyName);
}

export function buildFetchCustomersXml(companyName: string, names?: readonly string[]): string {
  return collectionXml('VoxCustomers', `<TYPE>Ledger</TYPE><CHILDOF>Sundry Debtors</CHILDOF><BELONGSTO>Yes</BELONGSTO>
    <FETCH>NAME,GUID,PARTYGSTIN,LEDGERMOBILE,EMAIL,LEDSTATENAME,STATENAME,ADDRESS,LEDMAILINGDETAILS.*,ISBILLWISEON</FETCH>`, companyName, names);
}

export function buildFetchLedgersXml(companyName: string, names?: readonly string[]): string {
  return collectionXml('VoxLedgers', '<TYPE>Ledger</TYPE><FETCH>NAME,PARENT,TAXTYPE,GSTDUTYHEAD,GSTTYPE</FETCH>', companyName, names);
}

export function readTallyLedgers(xml: string) {
  return masters(xml, 'LEDGER').filter(({ name }) => name).map(({ name, body }) => ({
    name, parent: readTallyField(body, 'PARENT'), taxType: readTallyField(body, 'TAXTYPE'),
    dutyHead: readTallyField(body, 'GSTDUTYHEAD') || readTallyField(body, 'GSTTYPE'),
  }));
}

export function buildFetchStockXml(companyName: string, names?: readonly string[]): string {
  return collectionXml('VoxStock', `<TYPE>Stock Item</TYPE>
    <FETCH>NAME,GUID,PARENT,BASEUNITS,DESCRIPTION,LANGUAGENAME.*,STANDARDPRICELIST.*,STANDARDCOSTLIST.*,GSTDETAILS.*,HSNDETAILS.*,CLOSINGBALANCE,OPENINGBALANCE</FETCH>`, companyName, names);
}

export function buildFetchStockGroupsXml(companyName: string): string {
  return collectionXml('VoxStockGroups', '<TYPE>Stock Group</TYPE><FETCH>NAME</FETCH>', companyName);
}

export function buildFetchStockUnitsXml(companyName: string): string {
  return collectionXml('VoxStockUnits', '<TYPE>Unit</TYPE><FETCH>NAME,ORIGINALNAME,ISSIMPLEUNIT</FETCH>', companyName);
}
function exportData(xml: string): string {
  const data = xml.match(/<DATA>([\s\S]*?)<\/DATA>/i)?.[1];
  if (!data || /<LINEERROR\b|<STATUS>0<\/STATUS>/i.test(xml)) throw new Error('TallyPrime rejected the master export.');
  return data;
}

function masters(xml: string, kind: 'COMPANY' | 'STOCKITEM' | 'LEDGER' | 'STOCKGROUP' | 'UNIT') {
  const tag = new RegExp(`<${kind}\\b([^>]*)>([\\s\\S]*?)</${kind}>`, 'gi');
  return [...exportData(xml).matchAll(tag)].map(([, attributes, contents]) => {
    const body = contents ?? '';
    const name = decodeXml(attributes?.match(/\bNAME="([^"]*)"/i)?.[1] ?? '') || readTallyField(body, 'NAME');
    return { name, body };
  });
}

export function readTallyStockGroups(xml: string): string[] {
  return masters(xml, 'STOCKGROUP').map(({ name }) => name).filter(Boolean);
}

export function readTallyStockUnits(xml: string): string[] {
  return masters(xml, 'UNIT').filter(({ body }) => !/^no$/i.test(readTallyField(body, 'ISSIMPLEUNIT')))
    .map(({ name, body }) => name || readTallyField(body, 'ORIGINALNAME')).filter(Boolean);
}

export function readTallyStockBody(xml: string, name: string): string | undefined {
  const matches = masters(xml, 'STOCKITEM').filter(item => item.name.toLowerCase() === name.toLowerCase());
  if (matches.length > 1) throw new Error('TallyPrime returned more than one matching stock item.');
  return matches[0]?.body;
}

export function readTallyCompanies(xml: string): string[] {
  return masters(xml, 'COMPANY').map(({ name }) => name).filter(Boolean);
}

export function readTallyHealth(xml: string, expectedCompanyName: string) {
  const companies = masters(xml, 'COMPANY').filter(({ name }) => name);
  const match = companies.find(({ name }) => name === expectedCompanyName) ?? companies[0];
  const educational = match && readTallyField(match.body, 'VOXEDUCATIONAL').toLowerCase();
  const companyCountry = match && readTallyField(match.body, 'COUNTRYNAME');
  return { loadedCompanyName: match?.name,
    ...(companyCountry ? { companyCountry } : {}),
    isEducationalMode: educational === 'yes' ? true : educational === 'no' ? false : undefined };
}

export function readTallyCompany(xml: string, companyName: string) {
  const company = masters(xml, 'COMPANY').find(({ name }) => name === companyName);
  if (!company) return undefined;
  return { state: readTallyField(company.body, 'STATENAME'), country: readTallyField(company.body, 'COUNTRYNAME') };
}

export function readTallyCustomers(xml: string) {
  return masters(xml, 'LEDGER').filter(({ name }) => name).map(({ name, body }) => ({
    tallyLedgerId: readTallyField(body, 'GUID') || name,
    name,
    gstin: readTallyField(body, 'PARTYGSTIN') || undefined,
    state: readTallyField(body, 'LEDSTATENAME') || readTallyField(body, 'STATENAME'),
    address: [...body.matchAll(/<ADDRESS(?:\s[^>]*)?>([^<]*)<\/ADDRESS>/gi)].map(entry => decodeXml(entry[1] ?? '')).filter(Boolean).join(', '),
    mobile: readTallyField(body, 'LEDGERMOBILE'),
    email: readTallyField(body, 'EMAIL'),
    billwise: /^yes$/i.test(readTallyField(body, 'ISBILLWISEON')),
  }));
}

function effectiveDetail(body: string, tag: string, dateTag: string, today: number): string {
  return [...body.matchAll(new RegExp(`<${tag}\\.LIST[^>]*>([\\s\\S]*?)</${tag}\\.LIST>`, 'gi'))]
    .map(entry => ({ body: entry[1]!, date: Number(readTallyField(entry[1]!, dateTag)) }))
    .filter(entry => entry.date <= today).sort((a, b) => b.date - a.date)[0]?.body ?? '';
}

function standardRate(body: string, tag: string, today: number): string {
  const rate = readTallyField(effectiveDetail(body, tag, 'DATE', today), 'RATE').split('/')[0]?.trim() ?? '';
  return /^\d+(?:\.\d{1,2})?$/.test(rate) ? rate : '';
}

export function readTallyStock(xml: string, date = new Date()) {
  const today = Number(date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).replaceAll('-', ''));
  return masters(xml, 'STOCKITEM').filter(({ name }) => name).map(({ name, body }) => {
    const gst = effectiveDetail(body, 'GSTDETAILS', 'APPLICABLEFROM', today);
    const rates = [...gst.matchAll(/<RATEDETAILS\.LIST[^>]*>([\s\S]*?)<\/RATEDETAILS\.LIST>/gi)];
    function rateFor(pattern: RegExp) {
      const values = new Set(rates.filter(entry => pattern.test(readTallyField(entry[1]!, 'GSTRATEDUTYHEAD')))
        .map(entry => readTallyField(entry[1]!, 'GSTRATE')));
      const value = values.size === 1 ? [...values][0] ?? '' : '';
      return /^\d+(?:\.\d{1,2})?$/.test(value) ? Number(value) : undefined;
    }
    const integrated = rateFor(/integrated tax|^igst$/i);
    const central = rateFor(/central tax|^cgst$/i);
    const state = rateFor(/state tax|^sgst$/i);
    const split = central !== undefined && state !== undefined && central === state ? central + state : undefined;
    const rate = integrated !== undefined && split !== undefined && integrated !== split ? undefined : integrated ?? split;
    const hasCess = rates.some(entry => /cess/i.test(readTallyField(entry[1]!, 'GSTRATEDUTYHEAD')) &&
      [readTallyField(entry[1]!, 'GSTRATE'), readTallyField(entry[1]!, 'GSTRATEPERUNIT')].some(value => Number(value) > 0));
    const group = readTallyField(body, 'PARENT');
    const aliases = [...body.matchAll(/<NAME\.LIST\b[^>]*>([\s\S]*?)<\/NAME\.LIST>/gi)]
      .flatMap(list => [...(list[1] ?? '').matchAll(/<NAME(?:\s[^>]*)?>([^<]*)<\/NAME>/gi)])
      .map(match => decodeXml(match[1] ?? '')).filter(alias => alias && alias.toLowerCase() !== name.toLowerCase());
    const closingBalance = readTallyField(body, 'CLOSINGBALANCE');
    return {
      sku: readTallyField(body, 'GUID'),
      name,
      category: group && !/^primary$/i.test(group) ? group : 'Ungrouped',
      aliases: [...new Set(aliases)],
      description: readTallyField(body, 'DESCRIPTION').slice(0, 500) || undefined,
      unit: readTallyField(body, 'BASEUNITS'),
      hsnCode: readTallyField(effectiveDetail(body, 'HSNDETAILS', 'APPLICABLEFROM', today), 'HSNCODE') || readTallyField(gst, 'HSNCODE'),
      sellingPrice: standardRate(body, 'STANDARDPRICELIST', today),
      purchasePrice: standardRate(body, 'STANDARDCOSTLIST', today) || undefined,
      gstRatePercent: rate?.toFixed(2) ?? '',
      hasCess,
      openingQuantity: readTallyField(body, 'OPENINGBALANCE').match(/^\d+(?:\.\d{1,4})?(?=\s|$)/)?.[0],
      stockQuantity: closingBalance
        ? closingBalance.match(/^-?\d+(?:\.\d{1,4})?(?=\s|$)/)?.[0]
        : /<CLOSINGBALANCE(?:\s|\/?>)/i.test(body) ? '0' : undefined,
    };
  });
}

export class TallyLocalClient {
  constructor(private readonly host = '127.0.0.1', private readonly port = 9000, private readonly timeoutMs = 15000) {
    if (host !== '127.0.0.1' && host !== 'localhost') throw new Error('The TallyPrime connection requires a loopback host.');
  }

  async postXml(xml: string): Promise<string> {
    const res = await fetch(`http://${this.host}:${this.port}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/xml; charset=utf-8' },
      body: xml,
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`TallyPrime HTTP ${res.status}`);
    return res.text();
  }
}
