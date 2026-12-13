import type { BuyerBillingDetails } from '@voxinvoice/shared';
import { buyerBillingStates, gstStateCode } from './gst-state.js';

const labels = {
  billingAddress: 'billing\\s+address|address|ಬಿಲ್ಲಿಂಗ್\\s+(?:ವಿಳಾಸ|ಅಡ್ರೆಸ್)|ವಿಳಾಸ|ಅಡ್ರೆಸ್|ಅಡ್ರೆಸ್ಸ್|बिलिंग\\s+पता|पता',
  state: `billing\\s+state|state(?=\\s*[:=]|\\s+(?:${buyerBillingStates.map(state => state.name.replaceAll(' ', '\\s+')).join('|')})(?![\\p{L}\\p{M}]))|ಬಿಲ್ಲಿಂಗ್\\s+ರಾಜ್ಯ|ರಾಜ್ಯ|बिलिंग\\s+राज्य|राज्य`,
  gstin: 'gstin|gst\\s*(?:number|no\\.?|id)|g\\s+s\\s+t(?:\\s+i\\s+n)?|ಜ[ಿೀ]\\s*ಎಸ್\\s*ಟಿ(?:\\s*(?:ನಂಬರ್|ಸಂಖ್ಯೆ|ಐ\\s*ಎನ್))?|ज[िी]\\s*एस\\s*टी(?:\\s*(?:नंबर|संख्या|आई\\s*एन))?',
} as const;

const labelPattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${Object.entries(labels).map(([key, pattern]) =>
  `(?<${key}>${pattern})`).join('|')})(?=\\s|[:=]|$)\\s*[:=]?\\s*`, 'giu');

const regionalStates: ReadonlyArray<readonly [string, string]> = [
  ['ಕರ್ನಾಟಕ', 'Karnataka'], ['कर्नाटक', 'Karnataka'], ['ಮಹಾರಾಷ್ಟ್ರ', 'Maharashtra'], ['महाराष्ट्र', 'Maharashtra'],
  ['ಗೋವಾ', 'Goa'], ['गोवा', 'Goa'], ['ತೆಲಂಗಾಣ', 'Telangana'], ['तेलंगाना', 'Telangana'],
  ['ಆಂಧ್ರ ಪ್ರದೇಶ', 'Andhra Pradesh'], ['आंध्र प्रदेश', 'Andhra Pradesh'], ['ತಮಿಳುನಾಡು', 'Tamil Nadu'], ['तमिलनाडु', 'Tamil Nadu'],
  ['ಕೇರಳ', 'Kerala'], ['केरल', 'Kerala'], ['ಗುಜರಾತ್', 'Gujarat'], ['गुजरात', 'Gujarat'],
  ['ದೆಹಲಿ', 'Delhi'], ['दिल्ली', 'Delhi'],
];

const digits = ['೦೧೨೩೪೫೬೭೮೯', '०१२३४५६७८९'];
const spokenDigits = [
  ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'],
  ['ಸೊನ್ನೆ', 'ಒಂದು', 'ಎರಡು', 'ಮೂರು', 'ನಾಲ್ಕು', 'ಐದು', 'ಆರು', 'ಏಳು', 'ಎಂಟು', 'ಒಂಬತ್ತು'],
  ['शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ'],
];
const spokenLetters = new Map([
  ['ಎ', 'A'], ['ಏ', 'A'], ['ಬಿ', 'B'], ['ಸಿ', 'C'], ['ಡಿ', 'D'], ['ಇ', 'E'], ['ಈ', 'E'], ['ಎಫ್', 'F'],
  ['ಜಿ', 'G'], ['ಎಚ್', 'H'], ['ಐ', 'I'], ['ಜೆ', 'J'], ['ಕೆ', 'K'], ['ಎಲ್', 'L'], ['ಎಂ', 'M'], ['ಎನ್', 'N'],
  ['ಒ', 'O'], ['ಪಿ', 'P'], ['ಕ್ಯೂ', 'Q'], ['ಆರ್', 'R'], ['ಎಸ್', 'S'], ['ಟಿ', 'T'], ['ಯು', 'U'], ['ವಿ', 'V'],
  ['ಡಬ್ಲ್ಯೂ', 'W'], ['ಎಕ್ಸ್', 'X'], ['ವೈ', 'Y'], ['ಝೆಡ್', 'Z'],
]);

function normalizeDigits(value: string) {
  return value.replace(/[೦-೯०-९]/gu, digit => String(digits.find(set => set.includes(digit))!.indexOf(digit)));
}

function stateByCode(code?: string) {
  return buyerBillingStates.find(state => state.code === code)?.name;
}

function spokenState(text: string) {
  const regional = regionalStates.find(([name]) => name === text.replace(/\s+/gu, ' '));
  return stateByCode(gstStateCode(regional?.[1] ?? text));
}

function stateInAddress(address: string) {
  const end = normalizeDigits(address).replace(/(?:[\s,-]+\d{6})?[,\s.]+$/u, '')
    .replace(/[\s,-]+\d{6}$/u, '').trim().toLowerCase();
  const named = [...regionalStates, ...buyerBillingStates.map(state => [state.name.toLowerCase(), state.name] as const)]
    .find(([name]) => end === name || end.endsWith(` ${name}`) || end.endsWith(`,${name}`))?.[1];
  if (named) return named;
  if (/(?<![\p{L}\p{M}])(?:bagalkot(?:e)?|ಬಾಗಲಕೋಟೆ|ಬಾಗಲಕೋಟ)(?![\p{L}\p{M}])/iu.test(end)) return 'Karnataka';
}

const addressClue = /(?<![\p{L}\p{M}])(?:road|street|lane|market|main|cross|ward|layout|near|district|taluk|village|ರಸ್ತೆ|ರೋಡ್|ಬೀದಿ|ಮಾರ್ಕೆಟ್|ಮೇನ್|ಕ್ರಾಸ್|ವಾರ್ಡ್|ಹತ್ತಿರ|ಜಿಲ್ಲೆ|ತಾಲೂಕು|ಊರು|ಗಲ್ಲಿ|मार्ग|सड़क|गली|जिला)(?![\p{L}\p{M}])/iu;

export const spokenGstinPattern = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/;

function spokenGstin(text: string) {
  return normalizeDigits(text).split(/[\s-]+/u).map(word => {
    const value = word.toLowerCase();
    const digit = spokenDigits.map(set => set.indexOf(value)).find(index => index >= 0);
    return digit !== undefined ? String(digit) : spokenLetters.get(value) ?? word.toUpperCase();
  }).join('');
}

export function buyerDetailMarkers(transcript: string) {
  return [...transcript.matchAll(labelPattern)];
}

export function parseVoiceBuyerDetails(transcript: string, addressDictation = false): Partial<BuyerBillingDetails> {
  const text = transcript.normalize('NFC').replace(/[\u200c\u200d]/gu, '').trim();
  const markers = buyerDetailMarkers(text);
  const details: Partial<BuyerBillingDetails> = {};
  let saidState = false;
  for (const [index, marker] of markers.entries()) {
    const value = text.slice(marker.index + marker[0].length, markers[index + 1]?.index)
      .trim().replace(/[,;:।.!?]+$/u, '').trimEnd().replace(/\s+(?:and|ಮತ್ತು|ಆಮ್ಯಾಲೆ|और)$/iu, '').trim();
    if (marker.groups?.billingAddress && value.length <= 500 && /[\p{L}\p{N}]/u.test(value)) details.billingAddress = value;
    if (marker.groups?.state) {
      saidState = true;
      details.state = spokenState(value);
    }
    if (marker.groups?.gstin && value) details.gstin = spokenGstin(value).slice(0, 64);
  }
  if (addressDictation && !details.billingAddress && !markers.some(marker => marker.groups?.billingAddress)) {
    const address = text.slice(0, markers[0]?.index).replace(/[,;:।.!?\s]+$/u, '').trim();
    const stateOnly = spokenState(address);
    if (stateOnly && !saidState) details.state = stateOnly;
    else if (address.length <= 500 && (addressClue.test(address) || /\b[1-9]\d{5}\b/u.test(normalizeDigits(address)) || stateInAddress(address))) {
      details.billingAddress = address;
    }
  }
  if (!saidState && !details.state) details.state = (details.billingAddress && stateInAddress(details.billingAddress)) ||
    (details.gstin && spokenGstinPattern.test(details.gstin) ? stateByCode(details.gstin.slice(0, 2)) : undefined);
  if (!details.state) delete details.state;
  return details;
}
