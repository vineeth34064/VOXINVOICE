import { describe, expect, it, vi } from 'vitest';
import { matchesLocalInvoice, parseVoiceTranscriptRuleBased, resolveVoiceEntities } from './services/voice-ai.service.js';
import { loadVoiceVocabulary, rememberVoiceVocabulary } from './services/voice-vocabulary.service.js';

const reportedTranscript = 'ಒಂಚೀಲ ಡಿಎಪಿ ವಂಚೀಲ ಎಂಪಿಗೆ ಒಂದು ಹತ್ತು ಇಪ್ಪತ್ತಾರು ಇಪ್ಪತ್ತಾರು ಆಮೇಲೆ ಒಂದು ಕೀಡ್ ನಾಶಕ\nಇದೆಲ್ಲದಕ್ಕೂ ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್';
const reportedPricedTranscript = 'ಒಂದು ಚೀಲ ಯೂರಿಯಾ ಒಂದು ಚೀಲ ಡಿ ಎ ಪಿ ಒಂದು ಚೀಲ ಎನ್ ಪಿ ಕೆ ಇದನ್ನು ವೆಂಕಟೇಶ್ವರ ಫರ್ಟಿಲೈಜರ್ ಹೆಸರಲ್ಲೇ ಬಿಲ್ ಮಾಡಿರಿ ಒಂದು ಚೀಲ ಯೂರಿಯಾ ಒಂದು ಚೀಲ ಯೂರಿಯಾ ಎಂಟು ನೂರು ರೂಪಾಯಿ ಒಂದು ಚೀಲ ಡಿ ಎ ಪಿ ಒಂಬತ್ತು ನೂರು ರೂಪಾಯಿ ಒಂದು ಚೀಲ ಎನ್ ಪಿ ಕೆ ಒಂಬತ್ತು ನೂರು ರೂಪಾಯಿ ಟೋಟಲ್ ಬಿಲ್ ಮಾಡಿರಿ ಒಂದು ಇನ್ವಾಯ್ಸ್ ರೆಡಿ ಮಾಡಿರಿ';

describe('Kannada invoice instructions', () => {
  it('accepts reordered Sarvam items while protecting explicit quantities and the buyer name', () => {
    const local = parseVoiceTranscriptRuleBased('ಒಂದ್ ಗೋಣಿ ಯೂರಿಯಾ ಎರಡ್ ಗೋಣಿ ಡಿಎಪಿ ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ ಹೆಸರ್ನ್ಯಾಗ ಒಂದ್ ಬಿಲ್ ಮಾಡ್ರಿ');
    expect(local).toMatchObject({ customer_name: 'Ramesh Traders', items: [{ quantity: '1' }, { quantity: '2' }] });
    const model = { ...local, customer_name: 'ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್', items: [...local.items].reverse() };
    expect(matchesLocalInvoice(model, local)).toBe(true);
    expect(matchesLocalInvoice({ ...model, customer_name: 'Suresh Traders' }, local)).toBe(false);
    expect(matchesLocalInvoice({ ...model, items: model.items.map(item => ({ ...item, quantity: '2' })) }, local)).toBe(false);
  });
  it('reads the Bagalkote command when speech recognition mixes Latin, Devanagari and Telugu scripts', () => {
    expect(parseVoiceTranscriptRuleBased('Onegoni यूरिया ఎరడ్గోని डीएपी रमेश ट्रेडर्स ಹೆಸರ್ನಾಗ ಒಂದು ಬಿಲ್ ಮಾಡ್ರಿ')).toMatchObject({
      intent: 'create_invoice', customer_name: 'रमेश ट्रेडर्स',
      items: [{ product_name: 'Urea', quantity: '1', unit: 'bag' }, { product_name: 'DAP', quantity: '2', unit: 'bag' }],
    });
  });
  it.each(['ಹೆಸ್ರ್ಲೇ', 'ಹೆಸರಲ್ಲಿ', 'ಹೆಸರ್ನ್ಯಾಗ', 'hesrle', 'hesaralli', 'hesarnyaga'])('recognizes %s as a buyer cue in either order', cue => {
    const buyer = `ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ ${cue}`;
    const stock = 'ಒಂದ್ ಗೋಣಿ ಯೂರಿಯಾ ಎರಡ್ ಗೋಣಿ ಡಿಎಪಿ';
    for (const command of [`${stock} ಇದೆಲ್ಲದಕ್ಕೂ ${buyer} ಬಿಲ್ ಮಾಡ್ರಿ`, `${buyer} ${stock} ಬಿಲ್ ಮಾಡ್ರಿ`]) {
      expect(parseVoiceTranscriptRuleBased(command)).toMatchObject({
        intent: 'create_invoice', customer_name: 'Ramesh Traders',
        items: [{ product_name: 'Urea', quantity: '1', unit: 'bag' }, { product_name: 'DAP', quantity: '2', unit: 'bag' }],
      });
    }
  });

  it('recognizes the reported buyer and applies the later spoken prices without duplicating the bags', () => {
    expect(parseVoiceTranscriptRuleBased(reportedPricedTranscript)).toMatchObject({
      intent: 'create_invoice', customer_name: 'Venkateshwara Fertilizer', items: [
        { product_name: 'Urea', quantity: '1', unit: 'bag', unit_price: '800' },
        { product_name: 'DAP', quantity: '1', unit: 'bag', unit_price: '900' },
        { product_name: 'NPK', quantity: '1', unit: 'bag', unit_price: '900' },
      ],
    });
  });

  it('leaves conflicting rates for review and retains additional products', () => {
    expect(parseVoiceTranscriptRuleBased('ಒಂದು ಚೀಲ ಯೂರಿಯಾ ಇದನ್ನು ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ ಹೆಸರಲ್ಲೇ ಬಿಲ್ ಮಾಡಿರಿ. ಒಂದು ಚೀಲ ಯೂರಿಯಾ 800 ರೂಪಾಯಿ ಒಂದು ಚೀಲ ಯೂರಿಯಾ 850 ರೂಪಾಯಿ ಒಂದು ಚೀಲ ಡಿಎಪಿ 900 ರೂಪಾಯಿ')).toMatchObject({
      intent: 'create_invoice', customer_name: 'Ramesh Traders', items: [
        { product_name: 'Urea', quantity: '1', unit: 'bag', unit_price: undefined, price_needs_review: true },
        { product_name: 'DAP', quantity: '1', unit: 'bag', unit_price: '900' },
      ],
    });
  });

  it('recovers the buyer and items from the reported recording without supplying an unclear quantity', () => {
    const command = parseVoiceTranscriptRuleBased(reportedTranscript);
    expect(command).toMatchObject({ intent: 'create_invoice', customer_name: 'Ramesh Traders', items: [
      { product_name: 'DAP', quantity: '1', unit: 'bag' },
      { product_name: 'ಎಂಪಿಗೆ ಒಂದು ಹತ್ತು ಇಪ್ಪತ್ತಾರು ಇಪ್ಪತ್ತಾರು', quantity: undefined, unit: undefined },
      { product_name: 'pesticide', quantity: '1', unit: undefined },
    ] });
    expect(parseVoiceTranscriptRuleBased('ಒಂಚೀಲ ಡಿಎಪಿ ಆಮೇಲೆ ಒಂದು ಕೀಡ್ ನಾಶಕ').intent).toBe('unknown');
  });
  it('recognizes the reported buyer phrasing and spelled-out DAP', () => {
    expect(parseVoiceTranscriptRuleBased('ಒಂದ್ ಬ್ಯಾಗ್ ಡಿ ಎ ಪಿ ಒಂದ್ ಬ್ಯಾಗ್ ಯೂರಿಯಾ ಇದನ್ನ ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ ಹಸಿರ್ಲಿ ಅವ ಇನ್ವಾಯ್ಸ್ ರೆಡಿ ಮಾಡ್ತಾರ್')).toMatchObject({
      intent: 'create_invoice', customer_name: 'Ramesh Traders', items: [
        { product_name: 'DAP', quantity: '1', unit: 'bag' }, { product_name: 'Urea', quantity: '1', unit: 'bag' },
      ],
    });
  });

  it('extracts explicit selling prices in Kannada speech and digits', () => {
    expect(parseVoiceTranscriptRuleBased('ಒಂದ್ ಬ್ಯಾಗ್ ಡಿ ಎ ಪಿ ದರ ಒಂದು ಸಾವಿರ ಮುನ್ನೂರ ಐವತ್ತು ರೂಪಾಯಿ ಮತ್ತು ಒಂದ್ ಬ್ಯಾಗ್ ಯೂರಿಯಾ ಬೆಲೆ ೨೮೦ ರೂಪಾಯಿ ಇದನ್ನ ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ ಹಸಿರ್ಲಿ ಅವ ಇನ್ವಾಯ್ಸ್ ರೆಡಿ ಮಾಡ್ತಾರ್')).toMatchObject({
      intent: 'create_invoice', customer_name: 'Ramesh Traders', items: [
        { product_name: 'DAP', quantity: '1', unit: 'bag', unit_price: '1350' }, { product_name: 'Urea', quantity: '1', unit: 'bag', unit_price: '280' },
      ],
    });
  });

  it.each([
    'ಒಂದು ಗೋಣಿ ಯೂರಿಯಾ, ಒಂದು ಗೋಣಿ ಡಿಎಪಿ, ಒಂದು ಗೋಣಿ ಎನ್ ಪಿಕೆ, ಆಮೇಲೆ ಒಂದು ಕೀಟನಾಶಕ, ಇದೆಲ್ಲದಕ್ಕೂ ವಿನೀತ ಟ್ರೇಡರ್ ಹೆಸರಲ್ಲಿ ಒಂದು ಬಿಲ್ ಮಾಡ್ರಿ.',
    'ಒಂದು ಗೋಣಿ ಯೂರಿಯಾ ಒಂದು ಗೋಣಿ ಡಿಎಪಿ ಒಂದು ಗೋಣಿ ಎನ್ ಪಿಕೆ ಆಮೇಲೆ ಒಂದು ಕೀಟನಾಶಕ ಇದೆಲ್ಲದಕ್ಕೂ ವಿನೀತ ಟ್ರೇಡರ್ ಹೆಸರಲ್ಲಿ ಒಂದು ಬಿಲ್ ಮಾಡ್ರಿ',
  ])('keeps all four lines when the buyer follows the items', text => {
    expect(parseVoiceTranscriptRuleBased(text)).toMatchObject({
      intent: 'create_invoice',
      customer_name: 'Vinita Trader',
      items: [
        { product_name: 'Urea', quantity: '1', unit: 'bag' },
        { product_name: 'DAP', quantity: '1', unit: 'bag' },
        { product_name: 'NPK', quantity: '1', unit: 'bag' },
        { product_name: 'pesticide', quantity: '1', unit: undefined },
      ],
    });
  });

  it('understands local bill requests, spoken numbers, and package words', () => {
    const text = 'ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ ಅವ್ರಿಗೆ ಎರಡ್ ಗೋಣಿ ಡಿಎಪಿ ಆಮ್ಯಾಲೆ ಒಂದ್ ಬಾಟ್ಲಿ ಹುಳದ ಔಷಧಿ, ಇವಕ್ಕೆ ಬಿಲ್ಲು ಹಾಕ್ರಿ.';
    expect(parseVoiceTranscriptRuleBased(text)).toMatchObject({
      intent: 'create_invoice', customer_name: 'Ramesh Traders',
      items: [
        { product_name: 'DAP', quantity: '2', unit: 'bag' },
        { product_name: 'pesticide', quantity: '1', unit: 'bottle' },
      ],
    });
  });

  it.each([
    'ಎರ್ಡ್ ಗೋಣಿ ಯೂರಿಯಾ ಆಮ್ಯಾಲೆ ಒಂದ್ ಬ್ಯಾಗ್ ಡಿಎಪಿ ಇದನ್ನ ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ ಹೆಸ್ರಿಗೆ ಬಿಲ್ ಮಾಡ್ಕೊಡಿ',
    'ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ ಇವರಿಗೆ ಎರಡು ಗೋಣ್ಯಾ ಯೂರಿಯಾ ಕೂಡ ಒಂದು ಚೀಲಗಳು ಡಿಎಪಿ ಬಿಲ್ ಮಾಡಿ ಕೊಡಿ',
  ])('keeps dialectal package words and buyer suffixes out of stock names', text => {
    expect(parseVoiceTranscriptRuleBased(text)).toMatchObject({ intent: 'create_invoice', customer_name: 'Ramesh Traders', items: [
      { product_name: 'Urea', quantity: '2', unit: 'bag' }, { product_name: 'DAP', quantity: '1', unit: 'bag' },
    ] });
  });

  it('keeps an adjacent Kannada digit and stock unit separate without changing the amount', () => {
    expect(parseVoiceTranscriptRuleBased('ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ ಅವರಿಗೆ ೨ಕೆಜಿ ಯೂರಿಯಾ ಮತ್ತು ೩kg ಡಿಎಪಿ ಬಿಲ್ ಮಾಡಿ')).toMatchObject({
      intent: 'create_invoice', customer_name: 'Ramesh Traders', items: [
        { product_name: 'Urea', quantity: '2', unit: 'kg' }, { product_name: 'DAP', quantity: '3', unit: 'kg' },
      ],
    });
  });

  it('keeps fractional weight when Kannada is mixed with English', () => {
    expect(parseVoiceTranscriptRuleBased('Bill ಮಾಡ್ರಿ ಪಾರ್ಟಿ ಹೆಸರು ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ ಒಂದ್ರೂವರೆ KG ಯೂರಿಯಾ.')).toMatchObject({
      intent: 'create_invoice', customer_name: 'Ramesh Traders',
      items: [{ product_name: 'Urea', quantity: '1.5', unit: 'kg' }],
    });
  });

  it('keeps the named dealer and the four distinct quantities and units in the reported command', () => {
    const text = 'ಹೆಸರು ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ ಒಂದು ಕೆಜಿ ಯೂರಿಯಾ, ಒನ್ ಕೆಜಿ ಡಿಎಪಿ, ಒನ್ ಕೆಜಿ ಎನ್ ಪಿ ಕೆ ಆಮೇಲೆ ಒನ್ ಬಾಟಲ್ ಪೆಸ್ಟಿಸೈಡ್ ಇದಕ್ಕ ಇನ್ವಾಯ್ಸ್ ರೆಡಿ ಮಾಡ್ರಿ ಒಂದು.';
    expect(parseVoiceTranscriptRuleBased(text)).toMatchObject({
      intent: 'create_invoice',
      customer_name: 'Ramesh Traders',
      items: [
        { product_name: 'Urea', quantity: '1', unit: 'kg' },
        { product_name: 'DAP', quantity: '1', unit: 'kg' },
        { product_name: 'NPK', quantity: '1', unit: 'kg' },
        { product_name: 'pesticide', quantity: '1', unit: 'bottle' },
      ],
    });
  });
});

describe('Invoice vocabulary and database matches', () => {
  const product = (id: string, name: string, unit = 'Bag') => ({
    id, name, sku: id, unit, sellingPrice: '200', gstRatePercent: '5', hsnCode: '31021000', description: null,
  });

  it('keeps the NPK and pesticide choices open even when the catalog returns only one match', async () => {
    const buyer = { id: 'dealer', name: 'Ramesh Traders', state: 'Karnataka', stateCode: '29', status: 'ACTIVE' };
    const findMany = vi.fn().mockResolvedValueOnce([product('dap', 'DAP')])
      .mockResolvedValueOnce([product('npk', 'NPK 10-26-26', 'Kg')])
      .mockResolvedValueOnce([product('spray', 'Neem spray', 'Bottle')]);
    const result = await resolveVoiceEntities({ customer: { findMany: vi.fn().mockResolvedValue([buyer]) }, product: { findMany } } as never,
      'shop-a', parseVoiceTranscriptRuleBased(reportedTranscript), ['dap', 'npk', 'spray']);
    expect(result.customerResolution.selected?.name).toBe('Ramesh Traders');
    expect(result.itemResolutions).toMatchObject([
      { status: 'RESOLVED', selected: { id: 'dap' } },
      { status: 'AMBIGUOUS', quantity: undefined, candidates: [{ id: 'npk' }] },
      { status: 'AMBIGUOUS', quantity: '1', candidates: [{ id: 'spray' }] },
    ]);
    expect(findMany.mock.calls[1]?.[0].where.OR).toContainEqual({ name: { contains: 'NPK', mode: 'insensitive' } });
  });

  it('offers near spellings from the current business without assuming a customer or replacing a grade', async () => {
    const customer = { id: 'dealer', name: 'Ramesh Traders', state: 'Karnataka', stateCode: '29', mobile: null };
    const findCustomers = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValue([customer]);
    const urea = product('u', 'Urea');
    const npk = product('n', 'NPK 19-19-19', 'Kg');
    const findProducts = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([urea])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([npk]);
    const prisma = { customer: { findMany: findCustomers }, product: { findMany: findProducts } };
    const result = await resolveVoiceEntities(prisma as never, 'shop-a', {
      intent: 'create_invoice', customer_name: 'Ramash Tradrs',
      items: [{ product_name: 'Urae', quantity: '೨', unit: 'ಗೋಣಿ' }, { product_name: 'NPK 20 20 20', quantity: '1', unit: 'kg' }],
    }, ['u', 'n']);
    expect(result.customerResolution).toMatchObject({ status: 'AMBIGUOUS', candidates: [{ id: 'dealer' }] });
    expect(result.itemResolutions).toMatchObject([
      { status: 'AMBIGUOUS', quantity: '2', unit: 'bag', candidates: [{ name: 'Urea' }] },
      { status: 'NOT_FOUND', candidates: [] },
    ]);
    expect(findProducts.mock.calls[1]?.[0].where).toMatchObject({ businessId: 'shop-a', isActive: true, id: { in: ['u', 'n'] } });
  });

  it('links confirmed wording only in its business and leaves generic product categories open', async () => {
    const settings = new Map<string, { key: string; value: { targetId: string } }>();
    const urea = product('u', 'Urea');
    const prisma = {
      product: { findFirst: vi.fn().mockResolvedValue(urea), findMany: vi.fn().mockResolvedValue([urea]) },
      systemSetting: {
        upsert: vi.fn(async ({ create }) => {
          const key = create.businessId + create.key;
          if (!settings.has(key)) settings.set(key, create);
          return settings.get(key);
        }),
        findMany: vi.fn(async ({ where }) => where.key.in.flatMap((id: string) => settings.get(where.businessId + id) ?? [])),
      },
    } as never;
    await expect(rememberVoiceVocabulary(prisma, 'shop-a', 'product', 'ಗೊಬ್ಬರ', 'u')).resolves.toHaveProperty('error');
    await expect(rememberVoiceVocabulary(prisma, 'shop-a', 'product', 'ಬಿಳಿ ಚೀಲ', 'u')).resolves.toEqual({ name: 'Urea' });
    const command = { intent: 'add_item' as const, items: [{ product_name: 'ಬಿಳಿ ಚೀಲ', quantity: '1', unit: 'bag' }] };
    const lookup = await loadVoiceVocabulary(prisma, 'shop-a', command);
    expect(lookup('product', 'ಬಿಳಿ ಚೀಲ')).toBe('u');
    expect((await loadVoiceVocabulary(prisma, 'shop-b', command))('product', 'ಬಿಳಿ ಚೀಲ')).toBeUndefined();
    const result = await resolveVoiceEntities(prisma, 'shop-a', command, ['u'], undefined, undefined, lookup);
    expect(result.itemResolutions[0]).toMatchObject({ status: 'RESOLVED', selected: { name: 'Urea' } });
  });
});
