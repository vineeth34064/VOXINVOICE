import { ExtractedVoiceCommandSchema, type BuyerBillingDetails, type ExtractedVoiceCommand, type ExtractedVoiceItem } from '@voxinvoice/shared';
import { canonicalBillingProductName, parseBillingUnit, parseSpokenQuantity } from './hindi-billing.js';
import { kannadaBuyerNameCue, romanizeKannada, stripTrailingKannadaInvoiceCommand } from './kannada-billing.js';
import { splitSpokenPrice } from './spoken-price.js';
import { normalizeStockUnit } from './stock-unit.js';
import { buyerDetailMarkers, parseVoiceBuyerDetails } from './voice-buyer-details.js';

const fieldBreak = /(?:,(?!\p{Nd})|(?<!\p{Nd}),|[;:\n।])/u;
const buyerEnding = new RegExp(`(?:\\s+(?:ಅವರಿಗೆ|ಅವ್ರಿಗೆ|ಇವರಿಗೆ|${kannadaBuyerNameCue}|के लिए)|[,;:।!?])+$`, 'iu');
const nextItem = /\s*(?:,(?!\p{Nd})|(?<!\p{Nd}),|;|।)\s*|\s+(?:and|then|next|ಮತ್ತು|ಆಮೇಲೆ|ಆಮ್ಯಾಲೆ|ಮತ್ತೆ|ಮತ್ತ|ಹಾಗೂ|और|फिर|एंड)\s+/iu;
const trailingJoin = /(?:\s+(?:and|then|next|ಮತ್ತು|ಆಮೇಲೆ|ಆಮ್ಯಾಲೆ|ಮತ್ತೆ|ಮತ್ತ|ಹಾಗೂ|और|फिर|एंड)|[,;।])+$/iu;
const joinedMeasure = /^([\p{Nd}]+(?:\.[\p{Nd}]+)?)([\p{L}\p{M}]+)$/u;

function measures(text: string) {
  const words = [...text.matchAll(/\p{Nd}+(?:\.\p{Nd}+)?[\p{L}\p{M}]*|[\p{L}\p{M}][\p{L}\p{M}\p{Nd}]*/gu)];
  const found: Array<{ start: number; end: number; quantity: string; unit: string }> = [];
  for (const [index, word] of words.entries()) {
    const value = word[0];
    const start = word.index;
    const end = start + value.length;
    if (start > 0 && /[\p{L}\p{M}\p{Nd}.\-]/u.test(text[start - 1]!)) continue;
    if (/^(?:ಒಂಚೀಲ|ಒಂದುಚೀಲ|ಒಂದ್ಚೀಲ)$/u.test(value)) {
      found.push({ start, end, quantity: '1', unit: 'bag' });
      continue;
    }
    const joined = joinedMeasure.exec(value);
    const next = words[index + 1];
    const unit = joined ? parseBillingUnit(joined[2]!) :
      next && /^\s+$/u.test(text.slice(end, next.index)) ? parseBillingUnit(next[0]) : undefined;
    const quantity = parseSpokenQuantity(joined?.[1] ?? value);
    if (quantity && unit) {
      found.push({ start, end: joined ? end : next!.index + next![0].length, quantity, unit });
    }
  }
  return found;
}

function normalizeProduct(text: string, unit: string) {
  const label = text.trim().replace(/^(?:of|ऑफ)\s+/iu, '').replace(trailingJoin, '').replace(/[.!?।]+$/u, '').trim();
  const { name, unitPrice } = splitSpokenPrice(label, true, unit);
  return { productName: /\p{L}/u.test(name) ? canonicalBillingProductName(name) : '', unitPrice };
}

function parseProductDetails(text: string, keepPrices: boolean): ExtractedVoiceItem[] | undefined {
  const details = stripTrailingKannadaInvoiceCommand(text.trim().replace(/[.!?।]+$/u, ''));
  const lines = details.split(fieldBreak).map(line => line.trim()).filter(Boolean);
  const items: ExtractedVoiceItem[] = [];
  for (const line of lines) {
    // Each pause can separate an item. Without pauses, quantity plus unit marks the next item.
    const chunks = line.split(nextItem);
    const groups = chunks.every(chunk => measures(chunk).length > 0) ? chunks : [line];
    for (const group of groups) {
      const quantities = measures(group);
      if (quantities.length === 0 || (quantities.length > 1 && quantities[0]!.start !== 0)) return;
      for (const [index, { start, end, quantity, unit }] of quantities.entries()) {
        if (!/^\d+(?:\.\d{1,4})?$/.test(quantity) || Number(quantity) <= 0) return;
        const leading = group.slice(0, start).trim();
        const trailing = group.slice(end, quantities[index + 1]?.start ?? group.length);
        const nameFirst = index === 0 && leading;
        if (nameFirst && trailing.trim()) return;
        const { productName, unitPrice } = normalizeProduct(nameFirst || trailing, unit);
        if (!productName) return;
        items.push({ product_name: productName, quantity, unit: normalizeStockUnit(unit),
          ...(keepPrices && unitPrice ? { unit_price: unitPrice } : {}) });
      }
    }
  }
  return items.length ? items : undefined;
}

export function parseBuyerFirstVoiceInvoice(transcript: string, keepPrices = false): (ExtractedVoiceCommand & {
  buyer_details?: Partial<BuyerBillingDetails>;
}) | undefined {
  let text = transcript.normalize('NFC').replace(/[\u200c\u200d]/gu, '').replace(/\r\n?/g, '\n').trim();
  let buyerText = '';
  const initialQuantity = measures(text)[0];
  if (!initialQuantity) return;
  const markers = buyerDetailMarkers(text);
  const firstMarker = markers[0];
  const trailingMarker = markers.find(marker => marker.index >= initialQuantity.end);
  if (trailingMarker) {
    buyerText = text.slice(trailingMarker.index);
    text = text.slice(0, trailingMarker.index).trimEnd();
  }
  if (firstMarker && firstMarker.index < initialQuantity.start && /\p{L}/u.test(text.slice(0, firstMarker.index))) {
    buyerText = `${text.slice(firstMarker.index, initialQuantity.start)} ${buyerText}`;
    text = `${text.slice(0, firstMarker.index).trimEnd()} ${text.slice(initialQuantity.start)}`;
  }
  const firstQuantity = measures(text)[0];
  if (!firstQuantity) return;

  // A pause before a product name can introduce a product-first line. Earlier
  // punctuation, or a pause inside the buyer name, belongs to the buyer.
  const prefix = text.slice(0, firstQuantity.start);
  const separator = [...prefix.matchAll(new RegExp(fieldBreak, 'gu'))].at(-1);
  const separatedItems = separator && parseProductDetails(text.slice(separator.index + separator[0].length), keepPrices);
  const items = separatedItems ?? parseProductDetails(text.slice(firstQuantity.start), keepPrices);
  if (!items) return;

  const name = (separatedItems && separator ? prefix.slice(0, separator.index) : prefix).trim()
    .replace(buyerEnding, '').trim();
  const invoiceInstruction = /^(?:please\s+)?(?:generate|create|make)\s+(?:(?:an?|the)\s+)?(?:invoice|bill)\s+for\b/iu;
  if (!/\p{L}/u.test(name) || invoiceInstruction.test(name)) return;

  const command = ExtractedVoiceCommandSchema.safeParse({ intent: 'create_invoice', customer_name: romanizeKannada(name), items }).data;
  if (!command) return;
  const buyerDetails = parseVoiceBuyerDetails(buyerText);
  return Object.keys(buyerDetails).length ? { ...command, buyer_details: buyerDetails } : command;
}
