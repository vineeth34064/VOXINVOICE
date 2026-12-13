import { z } from 'zod';
import { AppError, ErrorCodes } from '@voxinvoice/shared';
import { env } from '../config/env.js';
import { canonicalBillingProductName, parseBillingUnit } from '../lib/hindi-billing.js';
import { applyWrittenAmounts, extractBillImage, normalizeDigits } from './local-bill-vision.js';
import { renderBillPdf } from './bill-pdf-input.js';

export const ScannedBillItemSchema = z.object({
  productId: z.string().uuid().optional(),
  hsnCode: z.string().regex(/^\d{4,8}$/).optional(),
  productName: z.string().min(1),
  quantity: z.string().regex(/^\d+(\.\d+)?$/),
  unit: z.string().min(1).default('kg'),
  unitPrice: z.string().regex(/^\d+(\.\d+)?$/),
  gstRatePercent: z.string().regex(/^\d+(\.\d+)?$/).default('5'),
});

export const ScannedBillResultSchema = z.object({
  provider: z.string(),
  rawText: z.string(),
  customerName: z.string(),
  place: z.string(),
  items: z.array(ScannedBillItemSchema),
});

export type ScannedBillItem = z.infer<typeof ScannedBillItemSchema>;
export type ScannedBillResult = z.infer<typeof ScannedBillResultSchema>;

const unitPattern = '(kg|kgs|bag|bags|ltr|l|pcs|nos|packet|packets|bottle|bottles|ಕೆಜಿ|ಕಿಲೋ|ಚೀಲ|ಗೋಣಿ|ಲೀಟರ್|ಬಾಟಲಿ|किलो|किग्रा|बोरी|गोणी|लीटर|बोतल)';
const amountPattern = '(\\d+(?:,\\d{2,3})*(?:\\.\\d+)?)';
const amountSuffix = `\\s*(?:₹|rs\\.?|inr|ರೂ\\.?|रु\\.?)?\\s*${amountPattern}(?:\\s*(?:gst\\s*)?(\\d+(?:\\.\\d+)?)%)?$`;
const quantityFirst = new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*${unitPattern}?\\s+([\\p{L}][\\p{L}\\p{M}0-9 .\\-/]*?)\\s*(@|×|x|[-:]|\\s|(?=₹))${amountSuffix}`, 'iu');
const nameFirst = new RegExp(`^([\\p{L}][\\p{L}\\p{M}0-9 .\\-/]*?)\\s+(\\d+(?:\\.\\d+)?)\\s*${unitPattern}?\\s*(@|×|x|[-:]|\\s|(?=₹))${amountSuffix}`, 'iu');

/**
 * Rule-based parser for OCR or manually transcribed handwritten bill text.
 */
export function parseHandwrittenBillText(rawText: string, fromOcr = false) {
  const lines = normalizeDigits(rawText.normalize('NFC'))
    .split(/\r?\n/)
    .map(line => fromOcr ? line.trim().replace(/^ಸ್ಮಳ(?=\s*[:=\-–])/u, 'ಸ್ಥಳ')
      .replace(/(^|\s|\d)ಕಜಿ(?=\s|$)/gu, '$1ಕೆಜಿ')
      .replace(/^(\d+(?:\.\d+)?)\s*ಆಕಜಿ(?=\s)/u, '$1 ಕೆಜಿ') : line.trim())
    .filter(Boolean);

  let customerName = '';
  let place = '';
  let sourceDate: string | undefined;
  let sourceSeller: string | undefined;
  const items: Array<ScannedBillItem & { sourceLineTotal?: string; explicitRate: boolean }> = [];
  let sourceTotal: string | undefined;
  let totalAfterItems: { digits: string; separatedMark: boolean } | undefined;

  for (const line of lines) {
    const total = line.match(/^(?:(?:(?:grand\s+)?total|ಒಟ್ಟು|ಒಟ್ಬು|ಒಟಬ್ಬು|ಒಯ್ಬು|ಒಹ್ನು|ಮೊತ್ತ|कुल(?:\s+योग)?|योग)\s*[:=\-–]?\s*(?:(?:₹|rs\.?|inr|ರೂ\.?|रु\.?)\s*)?|₹\s*)([\d,]+(?:\.\d{1,2})?)$/iu);
    if (total) {
      sourceTotal = total[1]?.replaceAll(',', '');
      continue;
    }
    // Match explicit Customer / Name / To / M/s
    const nameMatch = line.match(/^(?:name|customer(?:\s+name)?|buyer(?:\s+name)?|dealer(?:\s+name)?|purchaser(?:\s+name)?|party(?:\s+name)?|bill\s*to|to|m\/s|ಹೆಸರು|ಗ್ರಾಹಕ(?:ರ ಹೆಸರು)?|नाम|ग्राहक(?:\s+का\s+नाम)?|क्रेता)\s*[:=\-–]+\s*(.+)$/iu);
    if (nameMatch && !customerName) {
      customerName = nameMatch[1]!.trim();
      continue;
    }

    // Match explicit Place / City / Address / At
    const placeMatch = line.match(/^(?:places?|city|town|village|address|location|at|ಸ್ಥಳ|ಊರು|ವಿಳಾಸ|स्थान|शहर|पता|गाँव)\s*[:=\-–]+\s*(.+)$/iu);
    if (placeMatch && !place) {
      place = placeMatch[1]!.trim();
      continue;
    }

    const hsn = line.match(/\s+(?:hsn(?:\s+code)?|ಎಚ್\s*ಎಸ್\s*ಎನ್|एचएसएन)\s*[:=-]?\s*(\d{4,8})$/iu);
    const row = (hsn ? line.slice(0, hsn.index) : line).replace(/\s+[-–]\s+/gu, ' ');
    const first = row.match(quantityFirst);
    const last = first ? null : row.match(nameFirst);
    if (!first && !last) {
      if (!items.length && !customerName) {
        const date = line.match(/(?:^|[\s:\-])((?:0?[1-9]|[12][0-9]|3[01])[/.-](?:0?[1-9]|1[0-2])[/.-](?:(?:19|20)\d{2}|\d{2}))$/u)?.[1];
        if (date) sourceDate ??= date;
        else if (!sourceSeller && /^[\p{L}\p{M}][\p{L}\p{M}.& -]+\s+[\p{L}\p{M}.& -]{3,}$/u.test(line) && !/^(?:tax\s+)?(?:invoice|bill|receipt)$/iu.test(line)) {
          sourceSeller = line;
        }
      }
      if (items.length >= 2) {
        const unlabelled = line.match(/^(?:(\d)\s+)?(\d{2,}(?:,\d{2,3})*(?:\.\d{1,2})?)$/u);
        if (unlabelled) totalAfterItems = { digits: unlabelled[2]!.replaceAll(',', ''), separatedMark: Boolean(unlabelled[1]) };
      }
      continue;
    }
    const [, productName, quantity, unit, marker, amount, gstRatePercent] = first
      ? [first[0], first[3], first[1], first[2], ...first.slice(4)] : last!;
    items.push({
      productName: productName!.trim(), quantity: quantity!, unit: unit ? parseBillingUnit(unit) ?? unit.toLowerCase() : '',
      unitPrice: amount!.replaceAll(',', ''), gstRatePercent: gstRatePercent ?? '', hsnCode: hsn?.[1],
      explicitRate: /^[@×x]$/iu.test(marker ?? ''),
    });
  }

  let checkedLeadingMark = false;
  if (fromOcr && !sourceTotal && totalAfterItems && !items.some(item => item.explicitRate)) {
    const recorded = applyWrittenAmounts(items, totalAfterItems.digits);
    if (recorded.every(item => item.sourceLineTotal)) {
      sourceTotal = totalAfterItems.digits;
      checkedLeadingMark = totalAfterItems.separatedMark;
    }
  }

  return {
    rawText,
    customerName,
    place,
    sourceDate,
    sourceSeller,
    checkedLeadingMark,
    items: applyWrittenAmounts(items, items.some(item => item.explicitRate) ? undefined : sourceTotal)
      .map(({ explicitRate, ...item }) => {
        const englishProductName = canonicalBillingProductName(item.productName);
        return { ...item, englishProductName: englishProductName === item.productName ? '' : englishProductName,
          unitPrice: fromOcr && !explicitRate && !item.sourceLineTotal && Number(item.quantity) !== 1 ? '' : item.unitPrice };
      }),
    sourceTotal,
  };
}

function completeness(bill: { items: Array<{ unitPrice: string; unit: string }>; customerName: string; place: string; sourceTotal?: string }) {
  const completeRows = bill.items.filter(item => item.unitPrice && item.unit).length;
  return completeRows * 4 + bill.items.length + Number(Boolean(bill.customerName)) * 2 +
    Number(Boolean(bill.place)) + Number(Boolean(bill.sourceTotal)) * 2;
}

async function scanBillPage(image: Buffer, mimeType: string, correlationId: string): ReturnType<typeof extractBillImage> {
  const provider = env.BILL_VISION_PROVIDER;
  if (provider !== 'tesseract' && provider !== 'glm-ocr') return extractBillImage(image, mimeType, correlationId);
  const { readLocalBillText, recognizeLocalHandwriting } = await import('./local-bill-ocr.js');
  let primaryError: AppError | undefined;
  const [rawText = '', ...alternatives] = await readLocalBillText(image, provider, correlationId).catch((error: unknown) => {
    if (provider !== 'tesseract' || !(error instanceof AppError) || error.httpStatus !== 503) throw error;
    primaryError = error;
    return [];
  });
  let result = parseHandwrittenBillText(rawText, true);
  let dateNeedsReview = false;
  const alternateReads = [...new Set(alternatives)].map(text => parseHandwrittenBillText(text, true));
  for (const candidate of alternateReads) {
    if (completeness(candidate) > completeness(result)) result = candidate;
  }
  if (alternateReads.length) {
    const dates = [result.sourceDate, ...alternateReads.map(candidate => candidate.sourceDate)].filter((value): value is string => Boolean(value));
    const unique = [...new Set(dates)];
    if (unique.length === 1 && (!result.sourceDate || dates.length >= 2)) result = { ...result, sourceDate: unique[0] };
    else if (unique.length > 1) {
      dateNeedsReview = true;
      result = { ...result, sourceDate: undefined };
    }
  }
  let selectedProvider: string = provider;
  if (provider === 'tesseract' && (!result.items.length || !result.customerName || result.items.some(item => !item.unitPrice))) {
    const { paddle, arjuna } = await recognizeLocalHandwriting(image);
    const parseReadings = (texts: string[]) => [...new Set(texts)].map(text => parseHandwrittenBillText(text, true));
    const readings = parseReadings(paddle);
    const kannadaReadings = parseReadings(arjuna).filter(bill => bill.items.length > 0 &&
      /\p{Script=Kannada}/u.test([bill.customerName, ...bill.items.map(item => item.productName)].join(' ')));
    for (const handwritten of readings) {
      if (completeness(handwritten) > completeness(result)) {
        result = handwritten;
        selectedProvider = 'paddle-handwriting';
      }
    }
    for (const candidate of kannadaReadings) {
      if (completeness(candidate) > completeness(result)) {
        result = candidate;
        selectedProvider = 'arjuna-kannada';
      }
    }
    if (selectedProvider !== 'tesseract') {
      const selectedReads = selectedProvider === 'arjuna-kannada' ? kannadaReadings : readings;
      const dates = selectedReads.flatMap(reading => reading.sourceDate ? [reading.sourceDate] : []);
      const readDates = [...new Set(dates)];
      dateNeedsReview = Boolean(dates.length && (readDates.length !== 1 || dates.length < 2));
      result = { ...result, sourceDate: dateNeedsReview ? undefined : readDates[0] };
    }
  }
  if (primaryError && !result.rawText) throw primaryError;
  return {
    ...result, provider: selectedProvider, requiresReview: true,
    englishCustomerName: '', englishPlace: '', customerGstin: '',
    items: result.items.map(item => ({ ...item, hsnCode: item.hsnCode ?? '' })),
    warnings: [
      selectedProvider === 'tesseract' ? 'Text recognition works best on printed bills. Verify handwriting against the original.'
        : 'Verify the handwriting transcription against the original.',
      ...(result.checkedLeadingMark ? ['There is an unclear mark before the final amount. The displayed total matches the sum of the written line amounts. Confirm it against the bill.'] : []),
      ...(dateNeedsReview ? ['Read the date from the original bill because the OCR readings disagree.'] : []),
      'If fields are blank, check the extracted text and confirm the missing quantities and prices from the original.',
    ],
  };
}

/**
 * Extracts customer name, place, products, quantities, and unit prices from a handwritten bill image.
 * Uses the configured multilingual vision provider.
 */
export async function scanHandwrittenBillImage(
  imageBuffer: Buffer,
  _mimeType: string,
  overrideText?: string,
  correlationId = 'bill-scan',
  canProcessMedia?: () => Promise<boolean>,
) {
  const signature = imageBuffer.subarray(0, 12);
  const imageType = signature.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'image/jpeg'
    : signature.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'image/png'
    : signature.toString('ascii', 0, 4) === 'RIFF' && signature.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp'
    : undefined;
  const isPdf = signature.toString('ascii', 0, 5) === '%PDF-';
  if (!imageType && !isPdf && (imageBuffer.length > 0 || !overrideText?.trim())) {
    throw new AppError({
      errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', correlationId, httpStatus: 415, retryEligible: false,
      userMessage: 'This file is not a supported bill image or PDF.', recommendedAction: 'Upload a JPEG, PNG, WebP, or PDF.',
    });
  }
  if (overrideText?.trim()) return { provider: 'manual-text', ...parseHandwrittenBillText(overrideText) };
  if (canProcessMedia && !await canProcessMedia()) return undefined;
  if (imageType) return scanBillPage(imageBuffer, imageType, correlationId);
  const scans: Awaited<ReturnType<typeof scanBillPage>>[] = [];
  for (const image of await renderBillPdf(imageBuffer)) scans.push(await scanBillPage(image, 'image/png', correlationId));
  if (env.BILL_VISION_PROVIDER === 'tesseract' && scans.some(scan => /\p{Script=Kannada}/u.test(scan.rawText) &&
    (!scan.items.length || scan.items.some(item => !item.unitPrice)))) {
    const alternatePages = await renderBillPdf(imageBuffer, 1250).catch(() => []);
    for (const [index, page] of alternatePages.entries()) {
      const current = scans[index]!;
      if (!/\p{Script=Kannada}/u.test(current.rawText) || current.items.length && current.items.every(item => item.unitPrice)) continue;
      const alternate = await scanBillPage(page, 'image/png', correlationId);
      if (completeness(alternate) > completeness(current)) scans[index] = alternate;
    }
  }
  const customerNames = new Set(scans.map(scan => scan.customerName.trim()).filter(Boolean));
  const places = new Set(scans.map(scan => scan.place.trim()).filter(Boolean));
  return {
    provider: `${scans[0]?.provider ?? 'vision'}-pdf`,
    rawText: scans.map((scan, index) => `Page ${index + 1}\n${scan.rawText}`).join('\n\n'),
    customerName: customerNames.size === 1 ? [...customerNames][0]! : '',
    place: places.size === 1 ? [...places][0]! : '',
    englishCustomerName: customerNames.size === 1 ? scans.find(scan => scan.englishCustomerName)?.englishCustomerName : undefined,
    englishPlace: places.size === 1 ? scans.find(scan => scan.englishPlace)?.englishPlace : undefined,
    customerGstin: scans.length === 1 ? scans[0]?.customerGstin : undefined,
    sourceTotal: scans.length === 1 ? scans[0]?.sourceTotal : undefined,
    sourceDate: scans.length === 1 ? scans[0]?.sourceDate : undefined,
    sourceSeller: scans.length === 1 ? scans[0]?.sourceSeller : undefined,
    items: scans.flatMap(scan => scan.items),
    requiresReview: true,
    warnings: ['Check every page and item against the PDF. Conflicting customer names or places must be entered manually.',
      ...scans.flatMap((scan, index) => scan.warnings.map(warning => `Page ${index + 1} — ${warning}`))],
  };
}
