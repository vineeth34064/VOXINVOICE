import { OwnerUnitPriceSchema } from '@voxinvoice/shared';
import { normalizeStockUnit } from './stock-unit.js';

const spokenAmounts: Record<string, number> = {
  ಒಂದು: 1, ಒಂದ್: 1, ಎರಡು: 2, ಮೂರು: 3, ನಾಲ್ಕು: 4, ಐದು: 5, ಆರು: 6, ಏಳು: 7, ಎಂಟು: 8, ಒಂಬತ್ತು: 9,
  ಹತ್ತು: 10, ಹನ್ನೊಂದು: 11, ಹನ್ನೆರಡು: 12, ಹದಿಮೂರು: 13, ಹದಿನಾಲ್ಕು: 14, ಹದಿನೈದು: 15,
  ಇಪ್ಪತ್ತು: 20, ಇಪ್ಪತ್ತೈದು: 25, ಮೂವತ್ತು: 30, ನಲವತ್ತು: 40, ಐವತ್ತು: 50, ಅರವತ್ತು: 60, ಎಪ್ಪತ್ತು: 70, ಎಂಬತ್ತು: 80, ತೊಂಬತ್ತು: 90,
  ಎರಡ್: 2, ಮೂರ್: 3, ನಾಕ್: 4, ಐದ್: 5, ಎಂಟ್: 8, ಒಂಬತ್: 9, ಒಂಬತ್ತುನೂರು: 900,
  ಇನ್ನೂರು: 200, ಇನ್ನೂರ: 200, ಮುನ್ನೂರು: 300, ಮುನ್ನೂರ: 300, ನಾನೂರು: 400, ನಾನೂರ: 400, ಐನೂರು: 500, ಐನೂರ: 500,
  ಆರುನೂರು: 600, ಆರುನೂರ: 600, ಏಳುನೂರು: 700, ಏಳುನೂರ: 700, ಎಂಟುನೂರು: 800, ಎಂಟುನೂರ: 800, ಒಂಬೈನೂರು: 900, ಒಂಬೈನೂರ: 900,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5, छह: 6, सात: 7, आठ: 8, नौ: 9, दस: 10, तेरह: 13,
  बीस: 20, तीस: 30, चालीस: 40, पचास: 50, साठ: 60, सत्तर: 70, अस्सी: 80, नब्बे: 90,
};

const currency = '(?:ರೂಪಾಯಿಗಳು|ರೂಪಾಯಿಗೆ|ರೂಪಾಯಿ|ರೂಪೀಸ್|ರೂಪೀ|ರೂ\\.?|रुपये|रुपए|रुपया|rupees?|inr|rs\\.?|₹)';
const marker = /\s+(?:ದರ|ಬೆಲೆ|ರೇಟ್|ದರದಲ್ಲಿ|की\s+दर|दर|रेट|at|rate|price|@|₹)(?:\s*[:=]\s*|\s*₹\s*|\s+|(?<=[@₹])(?=[\d೦-೯०-९]))/iu;

function parseSpokenAmount(text: string) {
  const words = text.toLowerCase().split(/[\s-]+/u).filter(word => word !== 'and');
  const amountUnits: Record<string, number> = {
    ಸಾವಿರ: 1000, ಸಾವಿರದ: 1000, ನೂರು: 100, ನೂರ: 100, ನೂರಾ: 100, thousand: 1000, hundred: 100,
    हजार: 1000, हज़ार: 1000, सौ: 100,
  };
  let total = 0;
  let previousPart = Number.POSITIVE_INFINITY;
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!;
    const amount = spokenAmounts[word];
    const nextUnit = amountUnits[words[index + 1] ?? ''];
    const scale = amountUnits[word];
    const part = nextUnit && amount && amount < 20 ? amount * nextUnit : scale ?? amount;
    if (!part || part >= previousPart || (part < 10 && previousPart < 20)) return;
    if (nextUnit && amount && amount < 20) index++;
    total += part;
    previousPart = part;
  }
  return String(total);
}

function parseUnitPrice(text: string) {
  const amount = text.trim().replace(new RegExp(`^(?:${currency})\\s*`, 'iu'), '')
    .replace(new RegExp(`\\s*(?:${currency})?$`, 'iu'), '').trim()
    .replace(/[೦-೯०-९]/gu, digit => String(digit.charCodeAt(0) - (digit >= '೦' ? 0x0ce6 : 0x0966)));
  const value = /^\d+(?:,\d+)*(?:\.\d{1,2})?$/.test(amount) ? amount.replaceAll(',', '') : parseSpokenAmount(amount);
  return OwnerUnitPriceSchema.safeParse(value).data;
}

export function splitSpokenPrice(line: string, allowCurrencySuffix = false, unit?: string): { name: string; unitPrice?: string } {
  line = line.trim().replace(/[.!?।]+$/u, '');
  const perUnit = /\s+(?:per|a)\s+(bags?|kgs?|kilograms?|pieces?|packets?|packs?|bottles?|litres?|liters?|ltr|nos|ml|box(?:es)?)$/iu.exec(line);
  const mismatchedUnit = perUnit && (!unit || normalizeStockUnit(perUnit[1]!) !== normalizeStockUnit(unit));
  if (perUnit) line = line.slice(0, perUnit.index);
  else line = line.replace(/\s+(?:each|ಪ್ರತಿ ಒಂದಕ್ಕೆ|ಒಂದಕ್ಕೆ)$/iu, '');
  const price = marker.exec(line);
  if (price) return { name: line.slice(0, price.index).trim(), unitPrice: mismatchedUnit ? undefined : parseUnitPrice(line.slice(price.index + price[0].length)) };
  const suffix = allowCurrencySuffix && new RegExp(`(?:\\s+|(?<=[0-9೦-೯०-९]))${currency}$`, 'iu').exec(line.trim());
  if (suffix) {
    const words = line.slice(0, suffix.index).trim().split(/\s+/u);
    let result: { name: string; unitPrice?: string } | undefined;
    for (let index = words.length - 1; index >= Math.max(1, words.length - 16); index--) {
      const unitPrice = parseUnitPrice(words.slice(index).join(' '));
      if (unitPrice) result = { name: words.slice(0, index).join(' '), unitPrice: mismatchedUnit ? undefined : unitPrice };
    }
    if (result) return result;
  }
  return { name: line.trim() };
}
