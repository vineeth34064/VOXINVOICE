import type { ExtractedVoiceCommand, ExtractedVoiceItem } from '@voxinvoice/shared';
import { splitSpokenPrice } from './spoken-price.js';

const quantities: Record<string, string> = {
  ಒಂದು: '1', ಒಂದ್: '1', ಒನ್: '1', ಎರಡು: '2', ಎರಡ್: '2', ಎರ್ಡು: '2', ಎರ್ಡ್: '2', ಟು: '2',
  ಮೂರು: '3', ಮೂರ್: '3', ನಾಲ್ಕು: '4', ನಾಲ್ಕ್: '4', ನಾಕ್: '4', ಐದು: '5', ಐದ್: '5',
  ಆರು: '6', ಆರ್: '6', ಏಳು: '7', ಏಳ್: '7', ಎಂಟು: '8', ಎಂಟ್: '8',
  ಒಂಬತ್ತು: '9', ಒಂಬತ್: '9', ಹತ್ತು: '10', ಹತ್: '10', ಹನ್ನೊಂದು: '11', ಹನ್ನೆರಡು: '12',
  ಇಪ್ಪತ್ತು: '20', ಇಪ್ಪತ್: '20', ಇಪ್ಪತ್ತೈದು: '25', ಐವತ್ತು: '50', ನೂರು: '100',
  ಅರ್ಧ: '0.5', ಅರ್ದ: '0.5', ಕಾಲು: '0.25', ಮುಕ್ಕಾಲು: '0.75',
  ಒಂದೂವರೆ: '1.5', ಒಂದ್ರೂವರೆ: '1.5', ಎರಡೂವರೆ: '2.5',
};

const units: Record<string, string> = {
  ಕೆಜಿ: 'kg', ಕೆಜೀ: 'kg', ಕಿಲೋ: 'kg', ಕಿಲೊ: 'kg', ಕಿಲೋಗ್ರಾಂ: 'kg', kg: 'kg',
  ಬ್ಯಾಗು: 'bag', ಬ್ಯಾಗ್: 'bag', ಚೀಲ: 'bag', ಚೀಲಾ: 'bag', ಚೀಲಗಳು: 'bag', ಗೋಣಿ: 'bag', ಗೋಣೀ: 'bag', ಗೋಣ್ಯಾ: 'bag', bag: 'bag',
  ಬಾಟಲ್: 'bottle', ಬಾಟಲಿ: 'bottle', ಬಾಟ್ಲಿ: 'bottle', ಬಾಟ್ಲು: 'bottle', bottle: 'bottle',
  ಪ್ಯಾಕೆಟ್: 'packet', ಪ್ಯಾಕೇಟ್: 'packet', ಪ್ಯಾಕು: 'packet', ಪೊಟ್ಟಣ: 'packet', packet: 'packet',
  ಲೀಟರು: 'ltr', ಲೀಟರ್: 'ltr', ಲೀಟ್ರು: 'ltr', ಲೀಟ್ರ್: 'ltr', ಲೀಟರ: 'ltr', ltr: 'ltr',
  ಮಿಲಿ: 'ml', ಎಂಎಲ್: 'ml', ml: 'ml', ಗ್ರಾಂ: 'g', ಗ್ರಾಮ್: 'g', g: 'g', ಡಬ್ಬಿ: 'box', ಡಬ್ಬಾ: 'box', box: 'box',
  ಪೀಸ್: 'piece', ನಂಬರ್: 'piece', piece: 'piece',
};

const stockTerms: Record<string, string> = {
  ಯೂರಿಯಾ: 'Urea', ಯುರಿಯಾ: 'Urea', ಯೂರಿಯ: 'Urea', ಯುರಿಯ: 'Urea',
  यूरिया: 'Urea', युरिया: 'Urea', डीएपी: 'DAP', डिएपी: 'DAP',
  ಡಿಎಪಿ: 'DAP', ಡಿಏಪಿ: 'DAP', ಡಿಯೆಪಿ: 'DAP', ಎನ್ಪಿಕೆ: 'NPK', ಎನ್ಪೀಕೆ: 'NPK',
  ಪೆಸ್ಟಿಸೈಡ್: 'pesticide', ಕೀಟನಾಶಕ: 'pesticide', ಕೀಟದಔಷಧಿ: 'pesticide', ಹುಳದಔಷಧಿ: 'pesticide',
  ಕೀಡ್ನಾಶಕ: 'pesticide',
  ಶಿಲೀಂಧ್ರನಾಶಕ: 'fungicide', ಕಳೆನಾಶಕ: 'herbicide', ಕಳೆಔಷಧಿ: 'herbicide',
  ಗೊಬ್ಬರ: 'fertiliser', ರಸಗೊಬ್ಬರ: 'fertiliser', ಸಿಮೆಂಟ್: 'cement', ಸಿಮೆಂಟು: 'cement',
  ಪೊಟ್ಯಾಶ್: 'potash', ಪೊಟಾಶ್: 'potash', ಬೀಜ: 'seed', ಬೀಜಗಳು: 'seed',
};

export const kannadaBillingHint = [
  'Recognize North Karnataka Kannada, including Hubballi–Dharwad and Kalaburagi usage, and mixed Kannada/English.',
  'In billing, ಬಿಲ್ ಮಾಡ್ರಿ, ಬಿಲ್ಲು ಹಾಕ್ರಿ, ಬಿಲ್ ಕೊಡ್ರಿ and ಇವಕ್ಕೆ ಇನ್ವಾಯ್ಸ್ ರೆಡಿ ಮಾಡ್ರಿ request an invoice.',
  'The buyer can come after the items, as in ಇದೆಲ್ಲದಕ್ಕೂ [buyer] ಹೆಸರಲ್ಲಿ ಒಂದು ಬಿಲ್ ಮಾಡ್ರಿ. ಒಂದು before ಬಿಲ್ counts the bill, not a stock line.',
  'North Karnataka buyer cues hesrle (ಹೆಸ್ರ್ಲೇ), hesaralli (ಹೆಸರಲ್ಲಿ), and hesarnyaga (ಹೆಸರ್ನ್ಯಾಗ) mean “in the name of”. Do not include these cues in the buyer name.',
  'ಒಂದ್/ಒನ್ is one, ಎರಡ್ is two, ಮೂರ್ is three, ಅರ್ಧ/ಅರ್ದ is half and ಒಂದೂವರೆ is one and a half.',
  'ಕೆಜಿ/ಕಿಲೋ means kg, ಚೀಲ/ಗೋಣಿ means bag, ಬಾಟ್ಲಿ/ಬಾಟ್ಲು means bottle, ಲೀಟ್ರು means litre. Never convert package units to weight or volume.',
  'ಗೊಬ್ಬರ is generic fertiliser and ಹುಳದ ಔಷಧಿ is generic pesticide. Preserve brand, grade and name details when stated.',
].join(' ');

export function canonicalStockTerm(value: string): string {
  const key = value.trim().normalize('NFC').replace(/[\s\u200c\u200d]+/gu, '');
  return stockTerms[key] ?? value;
}

export function suggestedKannadaStockFamily(value: string): string | undefined {
  return /^(?:ಎಂಪಿಗೆ|ಎಂಪಿಕೆ|ಎಮ್ಪಿಕೆ)(?=\s|$)/u.test(value) ? 'NPK' : undefined;
}

export function canonicalKannadaUnit(value?: string): string | undefined {
  return value && (units[value.trim().normalize('NFC').toLowerCase().replace(/\s+/gu, '')] ?? value);
}

export function canonicalKannadaQuantity(value?: string | number): string | undefined {
  if (value === undefined) return;
  const key = String(value).trim().normalize('NFC');
  return quantities[key] ?? key.replace(/[೦-೯]/gu, digit => String(digit.charCodeAt(0) - 0x0ce6));
}

const quantityPattern = `(?:${Object.keys(quantities).join('|')}|[0-9೦-೯]+(?:\\.[0-9೦-೯]+)?)`;
const unitPattern = `(?:${Object.keys(units).join('|')})`;
const joinedNumericUnit = new RegExp(`([0-9೦-೯])(?=${unitPattern}\\s)`, 'giu');
const fusedBagPattern = '(?:ಒಂಚೀಲ|ಒಂದುಚೀಲ|ಒಂದ್ಚೀಲ|ವಂಚೀಲ)';
const measuredItem = `(?:${quantityPattern}\\s+${unitPattern}|${fusedBagPattern})\\s+`;
const invoice = '(?:ಇನ್ವಾಯ್ಸ್|ಇನ್ವಾಯಿಸ್|ಇನ್ವಾಯ್ಸು|ಬಿಲ್ಲು|ಬಿಲ್|invoice|bill)';
const action = '(?:ರೆಡಿ|ತಯಾರು|ಮಾಡ|ಹಾಕ್|ಹಾಕ|ಕೊಡ್|ಕೊಡ)';
const separators = '(?:ಮತ್ತು|ಆಮೇಲೆ|ಆಮ್ಯಾಲೆ|ಮತ್ತೆ|ಮತ್ತ|ಹಾಗೂ|ಕೂಡ)';
const oneBill = '(?:ಒಂದು|ಒಂದ್|ಒನ್|೧|1)';
const suffixCommand = new RegExp(`(?:\\s+(?:ಇದಕ್ಕ\\p{M}*|ಇವಕ್ಕ\\p{M}*|ಇದಕೆ|ಇವಕೆ))?(?:\\s+${oneBill})?\\s+${invoice}\\s+${action}[^\\s,;.!?।]*`, 'iu');
const trailingInvoiceCommand = new RegExp(`${suffixCommand.source}(?:\\s+ಕೊಡ್ರಿ)?$`, 'iu');

export function stripTrailingKannadaInvoiceCommand(text: string) {
  return text.replace(trailingInvoiceCommand, '').trimEnd();
}
const prefixCommand = new RegExp(`^${invoice}\\s+${action}[^\\s]*(?:\\s+ಕೊಡ್ರಿ)?[\\s,:-]*`, 'iu');
export const kannadaBuyerNameCue = '(?:ಹೆಸರಲ್ಲಿ|ಹೆಸರಲ್ಲೇ|ಹೆಸ್ರಲ್ಲಿ|ಹೆಸ್ರಲ್ಲೇ|ಹೆಸರಿನಲ್ಲಿ|ಹೆಸರಿನಲ್ಲೇ|ಹೆಸ್ರಿನಲ್ಲಿ|ಹೆಸ್ರಲಿ|ಹೆಸ್ರಿಗೆ|ಹೆಸ್ರಿಗ್|ಹೆಸಿರ್ಲಿ|ಹಸಿರ್ಲಿ|ಹೆಸ್ರ್ಲೇ|ಹೆಸ್ರ್ಲೆ|ಹೆಸ್ರ್ಲಿ|ಹೆಸರ್ನ್ಯಾಗೆ?|ಹೆಸ್ರ್ನ್ಯಾಗೆ?|ಹೆಸರಿನ್ಯಾಗೆ?|ಹೆಸರ್ನಾಗೆ?|hesrle|hesaralli|hesarnyaga)';
const namedBuyerSuffix = `${kannadaBuyerNameCue}(?:\\s+(?:ಅವ|ಅವರ|ಅವ್ರ))?`;
const buyerNameEnding = new RegExp(`(?:\\s+(?:ಅವ್ರಿಗೆ|ಇವ್ರಿಗೆ|ಅವರಿಗೆ|ಇವರಿಗೆ|ಅವ್ರ ಹೆಸ್ರಿಗೆ|${namedBuyerSuffix})|[,:;]+)+$`, 'iu');
const allItemsBuyerCue = '(?:ಇದೆಲ್ಲದಕ್ಕೂ|ಇವೆಲ್ಲದಕ್ಕೂ|ಇದೆಲ್ಲಕ್ಕೂ|ಇವೆಲ್ಲಕ್ಕೂ|ಎಲ್ಲದಕ್ಕೂ|ಎಲ್ಲಕ್ಕೂ)';
const buyerAfterItems = new RegExp(`(?:[,;]\\s*|\\s+)(?:${allItemsBuyerCue}|ಇದನ್ನ|ಇದನ್ನು|ಇದಕ್ಕೆ|ಇವಕ್ಕೆ)\\s+(.+?)\\s+${namedBuyerSuffix}$`, 'iu');
const trailingBuyerCue = new RegExp(`(?:[,;]\\s*|\\s+)${allItemsBuyerCue}\\s+([^,;.!?]+)$`, 'u');
const buyerAfterComma = new RegExp(`[,;]\\s*([^,;]+?)\\s+${namedBuyerSuffix}$`, 'iu');
const firstItem = new RegExp(`(?:^|\\s)(?=${measuredItem})`, 'iu');
const mixedScriptBuyerAfterItems = new RegExp(
  `(?<=\\s(?:यूरिया|युरिया|डीएपी|डिएपी))\\s+(\\p{Script=Devanagari}+(?:\\s+\\p{Script=Devanagari}+)*)\\s+${namedBuyerSuffix}$`, 'iu',
);
const namedDealerAfterStock = new RegExp(
  `(?<=\\s(?:ಯೂರಿಯಾ|ಯುರಿಯಾ|ಡಿ\\s*ಎ\\s*ಪಿ|ಎನ್\\s*ಪಿ\\s*ಕೆ))\\s+(?!${measuredItem})([^,;]+?\\s+(?:ಟ್ರೇಡರ್ಸ್?|ಫರ್ಟಿಲೈಜರ್ಸ್?|ಫರ್ಟಿಲೈಸರ್ಸ್?|Traders?|Fertilisers?|Fertilizers?))\\s+${namedBuyerSuffix}$`, 'iu',
);
const lineBoundary = new RegExp(
  `(?:[,;]\\s*|\\s+${separators}\\s+)(?=(?:${quantityPattern}|${fusedBagPattern})\\s+)|\\s+(?=${measuredItem})`, 'iu',
);
const itemLine = new RegExp(`^(?:(?<fusedBag>${fusedBagPattern})|(?<quantity>${quantityPattern})(?:\\s+(?<unit>${unitPattern}))?)\\s+(?<product>.+)$`, 'iu');

function parseItems(itemText: string): ExtractedVoiceItem[] | undefined {
  const lines = itemText.trim().split(lineBoundary).map(line => line.replace(/[,;\s]+$/u, '').trim()).filter(Boolean);
  const items: ExtractedVoiceItem[] = [];
  for (const line of lines) {
    const match = itemLine.exec(line)?.groups;
    if (!match) return;
    const { fusedBag, quantity, unit, product } = match;
    const { name, unitPrice } = splitSpokenPrice(product!, true, fusedBag ? 'bag' : canonicalKannadaUnit(unit));
    items.push({
      product_name: canonicalStockTerm(name),
      quantity: fusedBag && fusedBag !== 'ವಂಚೀಲ' ? '1' : canonicalKannadaQuantity(quantity),
      unit: fusedBag && fusedBag !== 'ವಂಚೀಲ' ? 'bag' : canonicalKannadaUnit(unit),
      ...(unitPrice ? { unit_price: unitPrice } : {}),
    });
  }
  return items.length ? items : undefined;
}

function applyFollowUpPrices(items: ExtractedVoiceItem[], followUp: ExtractedVoiceItem[]) {
  const key = (item: ExtractedVoiceItem) => JSON.stringify([item.product_name.toLowerCase(), item.quantity, item.unit?.toLowerCase()]);
  const byItem = new Map<string, ExtractedVoiceItem[]>();
  for (const item of items) {
    const id = key(item);
    byItem.set(id, [...byItem.get(id) ?? [], item]);
  }
  const prices = new Map<string, Set<number>>();
  for (const item of followUp) {
    if (!item.unit_price || !byItem.has(key(item))) continue;
    const id = key(item);
    const rates = prices.get(id) ?? new Set<number>();
    rates.add(Number(item.unit_price));
    prices.set(id, rates);
  }
  const reviewedItems = items.map(item => {
    const id = key(item);
    const rates = prices.get(id);
    if (!rates) return item;
    if (item.unit_price) rates.add(Number(item.unit_price));
    if (rates.size !== 1 || byItem.get(id)!.length !== 1) return { ...item, unit_price: undefined, price_needs_review: true };
    return { ...item, unit_price: String([...rates][0]) };
  });
  return [...reviewedItems, ...followUp.filter(item => !prices.has(key(item)))];
}

export function parseKannadaInvoice(transcript: string): ExtractedVoiceCommand | undefined {
  transcript = transcript.normalize('NFC').replace(/[\u200c\u200d]/gu, '').replace(joinedNumericUnit, '$1 ').replace(/\s+/gu, ' ').trim();
  transcript = transcript
    .replace(/(^|\s)one\s*goni(?=\s)/giu, '$1ಒಂದು ಗೋಣಿ')
    .replace(/(^|\s)ఎరడ్\s*గోని(?=\s)/gu, '$1ಎರಡ್ ಗೋಣಿ');
  const suffix = suffixCommand.exec(transcript);
  const prefix = prefixCommand.exec(transcript);
  const details = (suffix ? transcript.slice(0, suffix.index) : transcript.slice(prefix?.[0].length ?? 0)).trim().replace(/[.!?।]+$/u, '');
  const trailingBuyer = buyerAfterItems.exec(details) ?? buyerAfterComma.exec(details) ?? trailingBuyerCue.exec(details)
    ?? mixedScriptBuyerAfterItems.exec(details) ?? namedDealerAfterStock.exec(details);
  const firstLine = firstItem.exec(details);
  if (!suffix && !prefix && (!trailingBuyer || !firstLine || firstLine.index >= trailingBuyer.index)) return;
  if (!trailingBuyer && !firstLine) return;
  const name = (trailingBuyer ? trailingBuyer[1]! : details.slice(0, firstLine!.index)).trim()
    .replace(/^(?:(?:ಗ್ರಾಹಕರ|ಗ್ರಾಹಕನ|ಡೀಲರ್|ಪಾರ್ಟಿ)\s+)?ಹೆಸರು\s*[:–-]?\s*/u, '')
    .replace(buyerNameEnding, '')
    .replace(/[\u200c\u200d]?ಗೆ$/u, '').trim();
  if (!name) return;
  const itemText = trailingBuyer ? details.slice(0, trailingBuyer.index) : details.slice(firstLine!.index);
  const items = parseItems(itemText);
  if (!items) return;
  const continuation = suffix && transcript.slice(suffix.index + suffix[0].length).replace(/^[,;.!?।\s]+/u, '');
  const followUp = continuation && firstItem.exec(continuation)?.index === 0 && parseItems(
    continuation.slice(0, suffixCommand.exec(continuation)?.index).replace(/(?:\s+(?:ಟೋಟಲ್|ಒಟ್ಟು|total))?[.!?।]*$/iu, ''),
  );
  return { intent: 'create_invoice', customer_name: romanizeKannada(name), items: followUp ? applyFollowUpPrices(items, followUp) : items };
}

export function romanizeKannada(name: string): string {
  const suffixes: Record<string, string> = {
    ಟ್ರೇಡರ್: 'Trader', ಟ್ರೇಡರ್ಸ್: 'Traders', ಎಂಟರ್ಪ್ರೈಸಸ್: 'Enterprises',
    ಫರ್ಟಿಲೈಸರ್: 'Fertiliser', ಫರ್ಟಿಲೈಸರ್ಸ್: 'Fertilisers', ಫರ್ಟಿಲೈಜರ್: 'Fertilizer', ಫರ್ಟಿಲೈಜರ್ಸ್: 'Fertilizers',
  };
  const consonants: Record<string, string> = {
    ಕ: 'k', ಖ: 'kh', ಗ: 'g', ಘ: 'gh', ಙ: 'ng', ಚ: 'ch', ಛ: 'chh', ಜ: 'j', ಝ: 'jh', ಞ: 'ny',
    ಟ: 't', ಠ: 'th', ಡ: 'd', ಢ: 'dh', ಣ: 'n', ತ: 't', ಥ: 'th', ದ: 'd', ಧ: 'dh', ನ: 'n',
    ಪ: 'p', ಫ: 'ph', ಬ: 'b', ಭ: 'bh', ಮ: 'm', ಯ: 'y', ರ: 'r', ಲ: 'l', ವ: 'v',
    ಶ: 'sh', ಷ: 'sh', ಸ: 's', ಹ: 'h', ಳ: 'l',
  };
  const vowels: Record<string, string> = {
    ಅ: 'a', ಆ: 'a', ಇ: 'i', ಈ: 'i', ಉ: 'u', ಊ: 'u', ಋ: 'ri', ಎ: 'e', ಏ: 'e', ಐ: 'ai', ಒ: 'o', ಓ: 'o', ಔ: 'au',
  };
  const marks: Record<string, string> = { 'ಾ': 'a', 'ಿ': 'i', 'ೀ': 'i', 'ು': 'u', 'ೂ': 'u', 'ೃ': 'ri', 'ೆ': 'e', 'ೇ': 'e', 'ೈ': 'ai', 'ೊ': 'o', 'ೋ': 'o', 'ೌ': 'au', '್': '' };
  return name.split(/\s+/gu).map(word => {
    if (suffixes[word]) return suffixes[word];
    if (!/^\p{Script=Kannada}+$/u.test(word)) return word;
    const characters = [...word];
    let result = '';
    for (let index = 0; index < characters.length; index++) {
      const character = characters[index]!;
      const consonant = consonants[character];
      if (consonant) {
        const mark = marks[characters[index + 1] ?? ''];
        result += consonant + (mark ?? 'a');
        if (mark !== undefined) index++;
      } else if (character === 'ಂ') result += 'n';
      else if (vowels[character]) result += vowels[character];
      else return word;
    }
    result = result.replaceAll('shv', 'shw');
    return result.charAt(0).toUpperCase() + result.slice(1);
  }).join(' ');
}
