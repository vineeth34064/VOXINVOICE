import { describe, expect, it } from 'vitest';
import { isConfiguredApiKey, parseVoiceTranscriptRuleBased } from './services/voice-ai.service.js';
import { parseBuyerFirstVoiceInvoice } from './lib/buyer-first-invoice.js';
import { parseVoiceBuyerDetails } from './lib/voice-buyer-details.js';

describe('Voice Transcript Rule-Based Extractor', () => {
  it.each([
    'Ramesh Traders two bags Urea and one bag DAP',
    'Ramesh Traders, Urea two bags, DAP one bag',
    'ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ ಎರಡು ಗೋಣಿ ಯೂರಿಯಾ ಆಮ್ಯಾಲೆ ಒಂದ್ ಗೋಣಿ ಡಿ ಎ ಪಿ',
    'Ramesh Traders के लिए दो बैग यूरिया और एक बोरी डीएपी',
  ])('reads the buyer before the items in %s', transcript => {
    expect(parseBuyerFirstVoiceInvoice(transcript)).toEqual({
      intent: 'create_invoice', customer_name: 'Ramesh Traders',
      items: [{ product_name: 'Urea', quantity: '2', unit: 'bag' },
        { product_name: 'DAP', quantity: '1', unit: 'bag' }],
    });
  });

  it('keeps catalog grades and decimal quantities without using dictated prices', () => {
    expect(parseBuyerFirstVoiceInvoice('Sri 2 Enterprises Pvt. Ltd., ೧.೫kg NPK 19-19-19, 2 bags DAP at ₹500')).toMatchObject({
      customer_name: 'Sri 2 Enterprises Pvt. Ltd.',
      items: [{ product_name: 'NPK 19-19-19', quantity: '1.5', unit: 'kg' },
        { product_name: 'DAP', quantity: '2', unit: 'bag' }],
    });
    expect(parseBuyerFirstVoiceInvoice('Ramesh, 2 bags DAP at ₹500')?.items[0]?.unit_price).toBeUndefined();
  });

  it.each([
    ['Make Way, Hubballi Fertiliser and Seed Traders Ltd. two bags Urea and one bag DAP', 'Make Way, Hubballi Fertiliser and Seed Traders Ltd.'],
    ['Check Agro, Gadag, Urea two bags, DAP one bag', 'Check Agro, Gadag'],
    ['ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ DAP Seeds ಎರಡ್ ಗೋಣಿ ಯೂರಿಯಾ ಮತ್ತ ಒಂದ್ ಗೋಣಿ ಡಿ ಎ ಪಿ', 'Ramesh Traders DAP Seeds'],
  ])('uses the entire name before the product details in %s', (transcript, customer_name) => {
    expect(parseBuyerFirstVoiceInvoice(transcript)).toMatchObject({
      customer_name,
      items: [{ product_name: 'Urea', quantity: '2', unit: 'bag' }, { product_name: 'DAP', quantity: '1', unit: 'bag' }],
    });
  });

  it('keeps buyer and measured stock intact when Kannada dictation ends with a billing request', () => {
    expect(parseBuyerFirstVoiceInvoice('ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ ಅವ್ರಿಗೆ ಎರಡ್ ಗೋಣಿ ಯೂರಿಯಾ ಮತ್ತ ಒಂದ್ ಗೋಣಿ ಡಿ ಎ ಪಿ ಬಿಲ್ಲು ಹಾಕ್ರಿ.')).toMatchObject({
      customer_name: 'Ramesh Traders',
      items: [{ product_name: 'Urea', quantity: '2', unit: 'bag' }, { product_name: 'DAP', quantity: '1', unit: 'bag' }],
    });
  });

  it('fills Kannada buyer details from the invoice dictation while keeping the buyer name and stock lines separate', () => {
    expect(parseBuyerFirstVoiceInvoice('ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್, ಒಂದ್ ಗೋಣಿ ಯೂರಿಯಾ ಮತ್ತ ಎರಡ್ ಗೋಣಿ ಡಿಎಪಿ, ವಿಳಾಸ ೨೪ ಮಾರುಕಟ್ಟೆ ರಸ್ತೆ ಧಾರವಾಡ, ರಾಜ್ಯ ಕರ್ನಾಟಕ, ಜಿಎಸ್‌ಟಿ ೨೯ ಎ ಎ ಬಿ ಸಿ ಡಿ ೧ ೨ ೩ ೪ ಇ ೧ ಝೆಡ್ ೫')).toMatchObject({
      customer_name: 'Ramesh Traders',
      buyer_details: { billingAddress: '೨೪ ಮಾರುಕಟ್ಟೆ ರಸ್ತೆ ಧಾರವಾಡ', state: 'Karnataka', gstin: '29AABCD1234E1Z5' },
      items: [{ product_name: 'Urea', quantity: '1', unit: 'bag' }, { product_name: 'DAP', quantity: '2', unit: 'bag' }],
    });
  });

  it('accepts billing details before the products and avoids treating State Bank as the state', () => {
    expect(parseBuyerFirstVoiceInvoice('Sri Agro, billing address 24 State Bank Road, Dharwad, Karnataka 580001, one bag DAP')).toMatchObject({
      customer_name: 'Sri Agro',
      buyer_details: { billingAddress: '24 State Bank Road, Dharwad, Karnataka 580001', state: 'Karnataka' },
      items: [{ product_name: 'DAP', quantity: '1' }],
    });
  });

  it('extracts only stated buyer details and keeps a malformed GSTIN visible for correction', () => {
    expect(parseVoiceBuyerDetails('पता 24 मार्केट रोड धारवाड़, राज्य कर्नाटक')).toEqual({ billingAddress: '24 मार्केट रोड धारवाड़', state: 'Karnataka' });
    expect(parseVoiceBuyerDetails('billing address 24 Market Road, Dharwad, GSTIN 29 X')).toEqual({ billingAddress: '24 Market Road, Dharwad', gstin: '29X' });
    expect(parseVoiceBuyerDetails('Ramesh Traders')).toEqual({});
  });

  it.each([
    'Two bags Urea for Ramesh Traders',
    'Generate an invoice for Ramesh Traders for two bags Urea',
    'Ramesh Traders, Urea',
    'Ramesh Traders zero bags Urea two bags DAP',
    'Ramesh Traders two bags Urea, DAP',
  ])('requires a name first and measured product lines in %s', transcript => {
    expect(parseBuyerFirstVoiceInvoice(transcript)).toBeUndefined();
  });

  it('does not treat placeholder provider keys as configured credentials', () => {
    expect(isConfiguredApiKey(undefined)).toBe(false);
    expect(isConfiguredApiKey('')).toBe(false);
    expect(isConfiguredApiKey('CHANGE_ME_STT_API_KEY')).toBe(false);
    expect(isConfiguredApiKey('sk-real-key')).toBe(true);
  });

  it('parses "Generate an invoice for Ramesh Traders for 10 kg Urea."', () => {
    const res = parseVoiceTranscriptRuleBased(
      'Generate an invoice for Ramesh Traders for 10 kg Urea.',
    );
    expect(res.intent).toBe('create_invoice');
    expect(res.customer_name).toBe('Ramesh Traders');
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toEqual({
      product_name: 'Urea',
      quantity: '10',
      unit: 'kg',
    });
  });

  it('parses "Create a bill for Mahesh Fertilisers with 5 bags of DAP."', () => {
    const res = parseVoiceTranscriptRuleBased(
      'Create a bill for Mahesh Fertilisers with 5 bags of DAP.',
    );
    expect(res.intent).toBe('create_invoice');
    expect(res.customer_name).toBe('Mahesh Fertilisers');
    expect(res.items[0]).toEqual({
      product_name: 'DAP',
      quantity: '5',
      unit: 'bags',
    });
  });

  it('parses "Add another 20 kg of NPK to this invoice."', () => {
    const res = parseVoiceTranscriptRuleBased('Add another 20 kg of NPK to this invoice.');
    expect(res.intent).toBe('add_item');
    expect(res.items[0]).toEqual({
      product_name: 'NPK',
      quantity: '20',
      unit: 'kg',
    });
  });

  it('parses "Change the quantity of Urea to 25 kg."', () => {
    const res = parseVoiceTranscriptRuleBased('Change the quantity of Urea to 25 kg.');
    expect(res.intent).toBe('update_item');
    expect(res.items[0]).toEqual({
      product_name: 'Urea',
      quantity: '25',
      unit: 'kg',
    });
  });

  it('parses query and status commands', () => {
    expect(parseVoiceTranscriptRuleBased("Show today's invoices.").intent).toBe('query_invoices');
    expect(parseVoiceTranscriptRuleBased('Check whether TallyPrime is connected.').intent).toBe(
      'check_tally_status',
    );
    expect(parseVoiceTranscriptRuleBased('Read out the invoice total.').intent).toBe('read_total');
    const find = parseVoiceTranscriptRuleBased('Find the invoice generated for Ramesh Traders.');
    expect(find.intent).toBe('find_customer_invoice');
    expect(find.customer_name).toBe('Ramesh Traders');
  });

  it('interprets Hindi and mixed-language dictation locally', () => {
    expect(parseVoiceTranscriptRuleBased('रमेश ट्रेडर्स के लिए दस बोरी यूरिया और ५ बैग डीएपी का बिल बना दो।')).toMatchObject({
      intent: 'create_invoice', customer_name: 'रमेश ट्रेडर्स', items: [
        { product_name: 'Urea', quantity: '10', unit: 'bag' }, { product_name: 'DAP', quantity: '5', unit: 'bag' },
      ],
    });
    expect(parseVoiceTranscriptRuleBased('Ramesh Traders के लिए ಒಂದು ಚೀಲ Urea और two bags DAP का बिल बना दो।')).toMatchObject({
      intent: 'create_invoice', customer_name: 'Ramesh Traders', items: [
        { product_name: 'Urea', quantity: '1', unit: 'bag' }, { product_name: 'DAP', quantity: '2', unit: 'bags' },
      ],
    });
    expect(parseVoiceTranscriptRuleBased('रमेश ट्रेडर्स के लिए दो बैग्स यूरिया और डैप का बिल बना दो')).toMatchObject({
      intent: 'create_invoice', items: [{ product_name: 'Urea', quantity: '2', unit: 'bag' }, { product_name: 'DAP' }],
    });
    expect(parseVoiceTranscriptRuleBased('रमेश ट्रेडर्स के लिए ಒಂದು चिल यूरिया एंड टू बैग्स ऑफ डैप का बिल बना दो')).toMatchObject({
      intent: 'create_invoice', items: [
        { product_name: 'Urea', quantity: '1', unit: 'bag' }, { product_name: 'DAP', quantity: '2', unit: 'bag' },
      ],
    });
    expect(parseVoiceTranscriptRuleBased('Generate an invoice for Ramesh Traders with 10kg urea')).toMatchObject({
      items: [{ product_name: 'urea', quantity: '10', unit: 'kg' }],
    });
  });
});
