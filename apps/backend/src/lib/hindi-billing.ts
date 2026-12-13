import type { ExtractedVoiceCommand } from '@voxinvoice/shared';
import { canonicalKannadaQuantity, canonicalKannadaUnit, canonicalStockTerm } from './kannada-billing.js';
import { splitSpokenPrice } from './spoken-price.js';

const spokenNumbers = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const hindiNumbers = 'शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस'.split(' ');
const otherNumbers: Record<string, string> = {
  पांच: '5', छः: '6', पन्द्रह: '15', पच्चीस: '25', तीस: '30', चालीस: '40', पचास: '50', सौ: '100',
  आधा: '0.5', डेढ़: '1.5', ढाई: '2.5',
  वन: '1', टू: '2', थ्री: '3', फोर: '4', फाइव: '5', सिक्स: '6', सेवन: '7', एट: '8', नाइन: '9', टेन: '10',
};
const hindiUnits: Record<string, string> = {
  किलो: 'kg', किलोग्राम: 'kg', केजी: 'kg', बोरी: 'bag', बोरियां: 'bag', बोरियाँ: 'bag', बोरे: 'bag', बैग: 'bag', बैग्स: 'bag',
  चिल: 'bag', चील: 'bag',
  बोतल: 'bottle', बोतलें: 'bottle', पैकेट: 'packet', लीटर: 'ltr', ग्राम: 'g', डिब्बा: 'box', पीस: 'piece',
};
const englishUnits = /^(?:kgs?|kilograms?|bags?|nos|pieces?|pcs|units?|boxes|box|packets?|packs?|pcks?|bottles?|btls?|lit(?:re|er)s?|ltrs?|ml|l|grams?|g)$/i;
const productNames: Record<string, string> = {
  यूरिया: 'Urea', युरिया: 'Urea', डीएपी: 'DAP', डिएपी: 'DAP', डैप: 'DAP', एनपीके: 'NPK', सीमेंट: 'cement',
  कीटनाशक: 'pesticide', फफूंदनाशक: 'fungicide', खरपतवारनाशक: 'herbicide', उर्वरक: 'fertiliser', खाद: 'fertiliser',
};

export function parseSpokenQuantity(text: string) {
  const word = text.toLowerCase();
  const digits = canonicalKannadaQuantity(word)?.replace(/[०-९]/gu, digit => String(digit.charCodeAt(0) - 0x0966));
  if (digits && /^\d+(?:\.\d+)?$/.test(digits)) return digits;
  const index = Math.max(hindiNumbers.indexOf(word), spokenNumbers.indexOf(word));
  return index < 0 ? otherNumbers[word] : String(index);
}

export function parseBillingUnit(text: string) {
  if (englishUnits.test(text)) return text;
  const unit = canonicalKannadaUnit(text);
  return hindiUnits[text] ?? (unit !== text ? unit : undefined);
}

export function canonicalBillingProductName(text: string) {
  const normalized = text.trim().replace(/\s+/gu, '');
  return productNames[normalized] ?? canonicalStockTerm(text.trim());
}

export function parseSpokenInvoiceItem(text: string): ExtractedVoiceCommand['items'][number] {
  const parts = text.trim().replace(/^([\d०-९೦-೯]+(?:\.[\d०-९೦-೯]+)?)(?=\p{L})/u, '$1 ').split(/\s+/u);
  const quantity = parseSpokenQuantity(parts[0] ?? '');
  const unit = parseBillingUnit(parts[1] ?? '');
  const product = parts.slice(unit ? 2 : 1).join(' ').replace(/^(?:of|ऑफ)\s+/iu, '');
  const priced = splitSpokenPrice(quantity && product ? product : text, true, unit);
  return { product_name: canonicalBillingProductName(priced.name), ...(quantity && product ? { quantity, unit } : {}),
    ...(priced.unitPrice ? { unit_price: priced.unitPrice } : {}) };
}

export function parseHindiInvoice(transcript: string): ExtractedVoiceCommand | undefined {
  const text = transcript.trim().normalize('NFC');
  const command = /(?:\s+(?:का|की|के|को))?\s+(?:एक\s+)?(?:बिल|बिल्ल|इनवॉइस|इनवाइस|इंवॉइस|invoice|bill)\s+(?:बना|कर|निकाल|तैयार|काट)[^।.!?]*[।.!?]*$/iu.exec(text);
  if (!command) return;
  const details = text.slice(0, command.index).trim();
  const buyerFirst = details.match(/^(.+?)\s+के\s+(?:लिए|नाम\s+(?:पर|से))\s*[,;:]?\s+(.+)$/u);
  const buyerLast = details.match(/^(.+?)(?:[,;]\s*(?:इन\s+सबका\s+)?|\s+इन\s+सबका\s+)(.+?)\s+के\s+नाम\s+(?:पर|से)$/u);
  const buyer = buyerFirst?.[1] ?? buyerLast?.[2];
  const itemsText = buyerFirst?.[2] ?? buyerLast?.[1];
  if (!buyer || !itemsText) return;
  const parts = itemsText.split(/\s*[,;]\s*|\s+(?:और|एवं|तथा|एंड|and|ಮತ್ತು|ಆಮೇಲೆ)\s+/iu).filter(Boolean);
  const shared = parts[0]?.match(/^(\S+)-(\S+)\s+(\S+)\s+(.+)$/u);
  const sharedQuantity = shared && parseSpokenQuantity(shared[1]!);
  const sharedUnit = shared && parseBillingUnit(shared[3]!);
  const items = shared && sharedQuantity && sharedUnit && sharedQuantity === parseSpokenQuantity(shared[2]!)
    ? [shared[4]!, ...parts.slice(1)].map(product => ({ product_name: canonicalBillingProductName(product), quantity: sharedQuantity, unit: sharedUnit }))
    : parts.map(parseSpokenInvoiceItem);
  const customerName = buyer.replace(/^(?:ग्राहक|नाम)\s*[:–-]?\s+/u, '').trim();
  if (!customerName || !items.some(item => item.quantity)) return;
  return { intent: 'create_invoice', customer_name: customerName, items };
}

const consonants: Record<string, string> = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'ng', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'ny',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n', त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v',
  श: 'sh', ष: 'sh', स: 's', ह: 'h',
};
const vowels: Record<string, string> = {
  अ: 'a', आ: 'a', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au',
};
const marks: Record<string, string> = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', '्': '' };
const businessWords: Record<string, string> = { ट्रेडर्स: 'traders', ट्रेडर: 'trader', एंटरप्राइजेज: 'enterprises', फर्टिलाइजर्स: 'fertilisers' };

export function romanizeHindiBuyerForSearch(name: string) {
  return name.replace(/\p{Script=Devanagari}+/gu, word => {
    if (businessWords[word]) return businessWords[word];
    const characters = [...word];
    let result = '';
    for (let index = 0; index < characters.length; index++) {
      const character = characters[index]!;
      const consonant = consonants[character];
      if (consonant) {
        const mark = marks[characters[index + 1] ?? ''];
        result += consonant + (mark ?? (index === characters.length - 1 ? '' : 'a'));
        if (mark !== undefined) index++;
      } else if (character === 'ं' || character === 'ँ') result += 'n';
      else if (vowels[character]) result += vowels[character];
      else return word;
    }
    return result;
  });
}
