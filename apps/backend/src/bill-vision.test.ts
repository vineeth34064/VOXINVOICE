import { describe, expect, it, vi } from 'vitest';
import { AppError, ErrorCodes } from '@voxinvoice/shared';
import sharp from 'sharp';
import { normalizeDigits, parseVisionBill } from './services/local-bill-vision.js';
import { parseHandwrittenBillText, scanHandwrittenBillImage } from './services/bill-scanner.service.js';
import { parseVoiceTranscriptRuleBased } from './services/voice-ai.service.js';
import { env } from './config/env.js';
import { matchBillProduct } from './services/bill-product-match.js';

describe('Multilingual bill extraction', () => {
  it('returns a reviewable Kannada bill when the printed OCR times out', async () => {
    const previous = env.BILL_VISION_PROVIDER;
    const localOcr = await import('./services/local-bill-ocr.js');
    const rawText = 'ಹೆಸರು: ರಮೇಶ್\nಸ್ಥಳ: ಮೈಸೂರು\nಯೂರಿಯಾ ೧೦ ಕೆಜಿ @ ೨೮೦';
    const primary = vi.spyOn(localOcr, 'readLocalBillText').mockRejectedValue(new AppError({
      errorCode: ErrorCodes.VALIDATION_FAILED, category: 'INTEGRATION', userMessage: 'Local OCR timed out.',
      correlationId: 'bill-test', retryEligible: true, httpStatus: 503,
    }));
    const fallback = vi.spyOn(localOcr, 'recognizeLocalHandwriting').mockResolvedValue({ paddle: [], arjuna: [rawText] });
    env.BILL_VISION_PROVIDER = 'tesseract';
    try {
      const image = await sharp({ create: { width: 250, height: 100, channels: 3, background: 'white' } }).png().toBuffer();
      await expect(scanHandwrittenBillImage(image, 'image/png')).resolves.toMatchObject({
        provider: 'arjuna-kannada', rawText, customerName: 'ರಮೇಶ್', requiresReview: true,
        items: [{ englishProductName: 'Urea', quantity: '10', unit: 'kg', unitPrice: '280', gstRatePercent: '' }],
      });
    } finally {
      env.BILL_VISION_PROVIDER = previous;
      primary.mockRestore();
      fallback.mockRestore();
    }
  });

  it('finds HSN from a verified stock name and requires a choice for a shared HSN', async () => {
    const stock = [
      { id: 'urea-a', name: 'Urea', sku: 'UREA-KG', hsnCode: '31021000', unit: 'kg', sellingPrice: '5.50', gstRatePercent: '5' },
      { id: 'urea-b', name: 'Urea bag', sku: 'UREA-BAG', hsnCode: '31021000', unit: 'bag', sellingPrice: '270', gstRatePercent: '5' },
    ];
    const findMany = vi.fn().mockResolvedValue(stock);
    const prisma = { product: { findMany } } as never;
    await expect(matchBillProduct(prisma, 'farm-supplies', { productName: 'ಯೂರಿಯಾ', englishProductName: 'Urea' }))
      .resolves.toMatchObject({ matchedProduct: { id: 'urea-a', hsnCode: '31021000', gstRatePercent: '5' } });
    await expect(matchBillProduct(prisma, 'farm-supplies', { productName: '', hsnCode: '31021000' }))
      .resolves.toMatchObject({ matchedProduct: null, candidates: [{ id: 'urea-a' }, { id: 'urea-b' }] });
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ businessId: 'farm-supplies', isActive: true, OR: [{ hsnCode: '31021000' }] }) }));
  });

  it('expands a shared quantity across every named product', () => {
    const result = parseVoiceTranscriptRuleBased('Generate an invoice for Ramesh Bhat who bought 10 bags each of Urea, DAP, and NPK.');
    expect(result.customer_name).toBe('Ramesh Bhat');
    expect(result.items).toEqual(['Urea', 'DAP', 'NPK'].map(product_name => ({ product_name, quantity: '10', unit: 'bags' })));
  });
  it('preserves Kannada names and normalizes native digits', () => {
    const result = parseVisionBill(JSON.stringify({ rawText: 'ರಮೇಶ್', customerName: 'ರಮೇಶ್', place: 'ಮೈಸೂರು', items: [{ productName: 'ಯೂರಿಯಾ', quantity: '೧೦', unit: 'ಕೆಜಿ', unitPrice: '೨೮೦', gstRatePercent: '' }] }));
    expect(result.items[0]).toMatchObject({ productName: 'ಯೂರಿಯಾ', quantity: '10', unitPrice: '280', gstRatePercent: '' });
    expect(result.requiresReview).toBe(true);
  });
  it('parses Kannada labels and item names in manual text', () => {
    const result = parseHandwrittenBillText('ಹೆಸರು: ರಮೇಶ್\nಸ್ಥಳ: ಮೈಸೂರು\nಯೂರಿಯಾ ೧೦ ಕೆಜಿ @ ೨೮೦');
    expect(result.customerName).toBe('ರಮೇಶ್');
    expect(result.place).toBe('ಮೈಸೂರು');
    expect(result.items[0]).toMatchObject({ quantity: '10', productName: 'ಯೂರಿಯಾ', unitPrice: '280', gstRatePercent: '' });
  });
  it('preserves mixed-script OCR rows and leaves an ambiguous price or buyer for review', () => {
    const result = parseHandwrittenBillText('Apex Fertilisers\nस्थान: पुणे\nDAP ५ बोरी १,३५० HSN 31053000\nಯೂರಿಯಾ ೨ ಕೆಜಿ @ ೨೮೦', true);
    expect(result.customerName).toBe('');
    expect(result.place).toBe('पुणे');
    expect(result.items).toMatchObject([
      { productName: 'DAP', quantity: '5', unit: 'bag', hsnCode: '31053000', unitPrice: '' },
      { productName: 'ಯೂರಿಯಾ', englishProductName: 'Urea', quantity: '2', unit: 'kg', unitPrice: '280' },
    ]);
  });

  it('reconciles handwritten line amounts with a final amount after a detached mark', () => {
    const text = 'Lotus Supplies\nDate-12/1/27\nName:- Maya\nPlaces- Pune\n10kg Urea 280\n5bag DAP 1350';
    const bill = parseHandwrittenBillText(`${text}\n2 1630`, true);
    expect(bill).toMatchObject({ customerName: 'Maya', place: 'Pune', sourceDate: '12/1/27',
      sourceSeller: 'Lotus Supplies', sourceTotal: '1630', checkedLeadingMark: true,
      items: [{ unitPrice: '28.00', sourceLineTotal: '280' }, { unitPrice: '270.00', sourceLineTotal: '1350' }],
    });
    const mismatch = parseHandwrittenBillText(`${text}\n2 1620`, true);
    expect(mismatch.sourceTotal).toBeUndefined();
    expect(mismatch.checkedLeadingMark).toBe(false);
    expect(mismatch.items.every(item => item.unitPrice === '')).toBe(true);
  });

  it('corrects Kannada OCR label and unit errors while preserving the original scan', () => {
    const raw = 'ಹೆಸರು: ಸುಮಾ\nಸ್ಮಳ: ಮೈಸೂರು\n೮ಆಕಜಿ ಯೂರಿಯಾ ೪೦೦\n೨ ಚೀಲ ಡಿಎಪಿ ೨೦೦೦\nಒಟಬ್ಬು: ೨೪೦೦';
    expect(parseHandwrittenBillText(raw, true)).toMatchObject({ rawText: raw, place: 'ಮೈಸೂರು', sourceTotal: '2400', items: [
      { productName: 'ಯೂರಿಯಾ', quantity: '8', unit: 'kg', sourceLineTotal: '400' },
      { productName: 'ಡಿಎಪಿ', quantity: '2', unit: 'bag', sourceLineTotal: '2000' },
    ] });
    expect(parseHandwrittenBillText(raw.replace('೮ಆಕಜಿ', 'ಆಕಜಿ'), true).items.map(item => item.quantity)).toEqual(['2']);
  });
  it('preserves readable fields when another value is malformed', () => {
    expect(parseVisionBill('{"customerName":"Suresh","items":[{"productName":"rice","quantity":"ten","unit":"kg","unitPrice":"50"}]}').items[0]).toMatchObject({ productName: 'rice', quantity: '', unitPrice: '50', gstRatePercent: '' });
    expect(normalizeDigits('೧೨.೫ १२ ١٢')).toBe('12.5 12 12');
  });
  it('separates written line totals from unit prices on the sample bill', () => {
    const text = 'Name:- Suresh bhai\nPlace:- Pune\n10kg Urea 280\n5 bag DAP 1350\n₹ 1630';
    const result = parseHandwrittenBillText(text);
    expect(result).toMatchObject({ customerName: 'Suresh bhai', place: 'Pune', sourceTotal: '1630' });
    expect(result.items).toMatchObject([
      { productName: 'Urea', quantity: '10', sourceLineTotal: '280', unitPrice: '28.00', gstRatePercent: '' },
      { productName: 'DAP', quantity: '5', sourceLineTotal: '1350', unitPrice: '270.00', gstRatePercent: '' },
    ]);
    expect(parseVisionBill(JSON.stringify({ rawText: text, sourceTotal: '₹1,630', items: [
      { productName: 'Urea', quantity: 10, unitPrice: '₹280' },
      { productName: 'DAP', quantity: 5, sourceLineTotal: '1,350' },
    ] })).items.map(item => item.unitPrice)).toEqual(['28.00', '270.00']);
  });
  it('accepts a JPEG with a generic MIME type and reports a missing model separately', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 404 }));
    const previousProvider = env.BILL_VISION_PROVIDER;
    env.BILL_VISION_PROVIDER = 'ollama';
    vi.stubGlobal('fetch', fetchMock);
    try {
      await expect(scanHandwrittenBillImage(Buffer.from([0xff, 0xd8, 0xff]), 'application/octet-stream', undefined, 'scan-request'))
        .rejects.toMatchObject({ httpStatus: 503, correlationId: 'scan-request', userMessage: expect.stringContaining('still missing or downloading') });
      expect(fetchMock).toHaveBeenCalledOnce();
    } finally {
      env.BILL_VISION_PROVIDER = previousProvider;
      vi.unstubAllGlobals();
    }
  });

  it('treats local GLM output as original-script text that still needs review', async () => {
    const provider = env.BILL_VISION_PROVIDER;
    env.BILL_VISION_PROVIDER = 'glm-ocr';
    const rawText = 'ಹೆಸರು: ರಮೇಶ್\nಸ್ಥಳ: ಮೈಸೂರು\nಯೂರಿಯಾ ೧೦ ಕೆಜಿ @ ೨೮೦';
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: { content: rawText } })));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const image = await sharp({ create: { width: 250, height: 100, channels: 3, background: 'white' } }).png().toBuffer();
      await expect(scanHandwrittenBillImage(image, 'image/png')).resolves.toMatchObject({
        provider: 'glm-ocr', rawText, customerName: 'ರಮೇಶ್', requiresReview: true,
        items: [{ englishProductName: 'Urea', quantity: '10', unit: 'kg', unitPrice: '280' }],
      });
      expect(fetchMock.mock.calls[0]?.[0]).toBe('http://127.0.0.1:11434/api/chat');
      const request = JSON.parse(fetchMock.mock.calls[0]?.[1].body);
      expect(request.model).toBe('glm-ocr:q8_0');
      expect(request.messages[0].content).toBe('Text Recognition:');
    } finally {
      env.BILL_VISION_PROVIDER = provider;
      vi.unstubAllGlobals();
    }
  });
  it('retries Gemini bill recognition after temporary unavailability', async () => {
    const previous = { key: env.GEMINI_API_KEY, bill: env.BILL_VISION_PROVIDER, billModel: env.GEMINI_BILL_MODEL,
      paid: env.GEMINI_PAID_PROJECT_CONFIRMED };
    env.GEMINI_API_KEY = 'test-key';
    env.GEMINI_PAID_PROJECT_CONFIRMED = 'true';
    env.BILL_VISION_PROVIDER = 'gemini';
    env.GEMINI_BILL_MODEL = 'gemini-3.5-flash-lite';
    const reply = (text: string) => new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] }));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 503 }))
      .mockResolvedValueOnce(reply(JSON.stringify({
        customerName: 'Suresh', items: [{ productName: 'DAP', quantity: '5', sourceLineTotal: '1350' }],
      })));
    vi.stubGlobal('fetch', fetchMock);
    try {
      await expect(scanHandwrittenBillImage(Buffer.from([0xff, 0xd8, 0xff]), 'application/octet-stream'))
        .resolves.toMatchObject({ provider: 'gemini', customerName: 'Suresh', items: [{ unitPrice: '270.00', gstRatePercent: '' }] });
      expect(fetchMock.mock.calls[0]?.[1].headers['x-goog-api-key']).toBe('test-key');
      const scan = JSON.parse(fetchMock.mock.calls[0]?.[1].body);
      expect(scan.generationConfig.responseMimeType).toBe('application/json');
      expect(scan.contents[0].parts[1].mediaResolution.level).toBe('MEDIA_RESOLUTION_ULTRA_HIGH');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1]).toEqual(fetchMock.mock.calls[0]);
    } finally {
      env.GEMINI_API_KEY = previous.key;
      env.GEMINI_PAID_PROJECT_CONFIRMED = previous.paid;
      env.BILL_VISION_PROVIDER = previous.bill;
      env.GEMINI_BILL_MODEL = previous.billModel;
      vi.unstubAllGlobals();
    }
  });

  it.each([
    { reread: '೧೬೩೦', expected: '1630', mismatch: false },
    { reread: '1620', expected: '1620', mismatch: true },
  ])('rechecks a Kannada total against independently read line amounts ($reread)', async ({ reread, expected, mismatch }) => {
    const previous = { key: env.GEMINI_API_KEY, bill: env.BILL_VISION_PROVIDER };
    env.GEMINI_API_KEY = 'test-key';
    env.BILL_VISION_PROVIDER = 'gemini';
    const reply = (data: object) => new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(data) }] } }] }));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply({ sourceTotal: '1620', items: [
        { productName: 'ಯೂರಿಯಾ', quantity: '೧೦', sourceLineTotal: '೨೮೦' },
        { productName: 'DAP', quantity: '5', sourceLineTotal: '1350' },
      ] }))
      .mockResolvedValueOnce(reply({ sourceTotal: reread }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const result = await scanHandwrittenBillImage(Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg');
      expect(result).toMatchObject({ provider: 'gemini', sourceTotal: expected, requiresReview: true });
      expect(result && 'warnings' in result && result.warnings.some(warning => warning.includes('differs from the sum'))).toBe(mismatch);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(JSON.parse(fetchMock.mock.calls[1]?.[1].body).contents[0].parts[0].text).toContain('Do not calculate a total');
    } finally {
      env.GEMINI_API_KEY = previous.key;
      env.BILL_VISION_PROVIDER = previous.bill;
      vi.unstubAllGlobals();
    }
  });
});
