import { describe, expect, it, vi } from 'vitest';
import { calculateInvoice } from '@voxinvoice/shared';
import { apiRequest, getAccessToken, setAccessToken } from './api/client.js';

describe('Desktop Renderer Shared Calculation Integration', () => {
  it('computes GST preview deterministically in browser-compatible bundle', () => {
    const res = calculateInvoice({
      businessStateCode: '27',
      customerStateCode: '27',
      items: [
        {
          productId: 'p1',
          sku: 'UREA-NEEM-KG',
          productName: 'Urea',
          hsnCode: '31021000',
          unit: 'kg',
          quantity: '10',
          unitPrice: '5.50',
          gstRatePercent: '5.00',
        },
      ],
    });
    expect(res.grandTotal).toBe('58.00');
  });

  it('keeps the live session out of preview API requests', async () => {
    const location = new URL('http://127.0.0.1:5173/?local=1');
    const session = new Map<string, string>();
    const fetcher = vi.fn(async (_url: string, _options: RequestInit) => new Response('{}'));
    vi.stubGlobal('window', { location });
    vi.stubGlobal('document', { querySelector: () => null });
    vi.stubGlobal('localStorage', { getItem: () => null });
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => session.get(key),
      setItem: (key: string, value: string) => session.set(key, value),
      removeItem: (key: string) => session.delete(key),
    });
    vi.stubGlobal('fetch', fetcher);
    try {
      setAccessToken('live-session-fixture');
      expect(getAccessToken()).toBe('live-session-fixture');
      location.search = '?preview=1';
      await apiRequest('/api/v1/preview/session', { method: 'POST' });
      const [url, options] = fetcher.mock.calls[0]!;
      expect(url).toBe('http://127.0.0.1:4000/api/v1/preview/session');
      expect(new Headers(options.headers).has('Authorization')).toBe(false);
      expect(options.redirect).toBe('error');
    } finally { vi.unstubAllGlobals(); }
  });
});
