import type { syncTallyStock } from './tally-stock.service.js';

type Catalog = Awaited<ReturnType<typeof syncTallyStock>> | undefined;

export function createStockCatalogCache() {
  const entries = new Map<string, { expiry: number; value: Promise<Catalog> }>();
  const ttlMs = 15_000;
  const limit = 128;
  return {
    get(key: string, fetch: () => Promise<Catalog>): Promise<Catalog> {
      const now = Date.now();
      const cached = entries.get(key);
      if (cached && cached.expiry > now) return cached.value;
      if (entries.size >= limit) {
        for (const [id, entry] of entries) if (entry.expiry <= now) entries.delete(id);
        if (entries.size >= limit) return fetch();
      }
      const value = fetch();
      const entry = { expiry: Infinity, value };
      entries.set(key, entry);
      void value.then(
        () => { entry.expiry = Date.now() + ttlMs; },
        () => { if (entries.get(key) === entry) entries.delete(key); },
      );
      return value;
    },
    invalidate(key: string) { entries.delete(key); },
  };
}
