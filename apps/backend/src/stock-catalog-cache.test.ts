import { describe, expect, it, vi } from 'vitest';
import { createStockCatalogCache } from './services/stock-catalog-cache.js';

describe('Concurrent billing catalog lookup', () => {
  it('shares one in-flight refresh across 100 requests in one business and scopes it by business', async () => {
    const cache = createStockCatalogCache();
    const fetch = vi.fn(async () => undefined);
    await Promise.all(Array.from({ length: 100 }, () => cache.get('business-a', fetch)));
    expect(fetch).toHaveBeenCalledTimes(1);
    await cache.get('business-b', fetch);
    expect(fetch).toHaveBeenCalledTimes(2);
    cache.invalidate('business-a');
    await cache.get('business-a', fetch);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('allows another refresh after a TallyPrime read failure', async () => {
    const cache = createStockCatalogCache();
    const fetch = vi.fn<() => Promise<undefined>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
    await expect(cache.get('business', fetch)).rejects.toThrow('offline');
    await expect(cache.get('business', fetch)).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
