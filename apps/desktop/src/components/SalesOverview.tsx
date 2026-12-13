import { useEffect, useState } from 'react';
import { apiRequest, ApiClientError } from '../api/client';

const periods = { month: 'Monthly', quarter: 'Quarterly', year: 'Yearly' } as const;
type Period = keyof typeof periods;
interface SalesSummary {
  periods: Array<{ key: Period; start: string; end: string; total: string; invoices: number }>;
  ranking: Array<{ id: string; rank: number; name: string; sku: string; subtotal: string; quantities: Array<{ unit: string; value: string }> }>;
}

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const quantity = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 4 });
const date = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const pageSize = 12;

export function SalesOverview({ refreshKey }: { refreshKey: object | null }) {
  const [period, setPeriod] = useState<Period>('month');
  const [leastFirst, setLeastFirst] = useState(false);
  const [page, setPage] = useState(0);
  const [summary, setSummary] = useState<SalesSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const request = new AbortController();
    setError(null);
    setSummary(null);
    void apiRequest<SalesSummary>(`/api/v1/sales/summary?period=${period}`, { signal: request.signal })
      .then(result => { if (!request.signal.aborted) setSummary(result); })
      .catch(error => {
        if (!request.signal.aborted) setError(error instanceof ApiClientError ? error.payload.userMessage : 'Sales are temporarily unavailable. Use Refresh to try again.');
      });
    return () => request.abort();
  }, [period, refreshKey]);

  const ranked = summary?.ranking ?? [];
  const selected = summary?.periods.find(item => item.key === period);
  const pages = Math.max(1, Math.ceil(ranked.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const ordered = leastFirst ? [...ranked].reverse() : ranked;

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5" aria-labelledby="sales-heading">
      <div>
        <h3 id="sales-heading" className="text-base font-semibold">Sales overview</h3>
        <p className="mt-1 text-sm text-muted-foreground">TallyPrime-verified invoices issued through VoxInvoice, including GST.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="Sales ranking period">
        {(Object.keys(periods) as Period[]).map(key => {
          const value = summary?.periods.find(item => item.key === key);
          return (
            <button type="button" key={key} aria-pressed={key === period} onClick={() => { setPeriod(key); setPage(0); }}
              className="rounded-lg border border-border p-3 text-left hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/10">
              <span className="block text-sm font-medium">{periods[key]} sales</span>
              <strong className="mt-1 block text-xl tabular-nums">{value ? money.format(Number(value.total)) : '—'}</strong>
              {value && <span className="block text-xs text-muted-foreground">{value.invoices} verified {value.invoices === 1 ? 'invoice' : 'invoices'}</span>}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold">Product rankings</h4>
          {selected && <p className="text-xs text-muted-foreground">
            {date.format(new Date(selected.start))} to {date.format(new Date(Date.parse(selected.end) - 86_400_000))} · sales before GST
          </p>}
        </div>
        <label className="flex items-center gap-2 text-sm">
          Sort by sales
          <select value={leastFirst ? 'lowest' : 'highest'} onChange={event => { setLeastFirst(event.target.value === 'lowest'); setPage(0); }}
            className="rounded-lg border border-border bg-background px-2 py-1.5">
            <option value="highest">Highest first</option>
            <option value="lowest">Lowest first</option>
          </select>
        </label>
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : !summary ? (
        <p role="status" className="text-sm text-muted-foreground">Loading sales…</p>
      ) : !ranked.length ? (
        <p className="text-sm text-muted-foreground">Products will appear here once they’re in the inventory.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {ordered.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(item => (
            <li key={item.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-2.5 py-2.5 sm:gap-4 sm:px-3">
              <span className="text-xs tabular-nums text-muted-foreground">#{item.rank}</span>
              <div className="min-w-0">
                <p className="break-words text-sm font-medium">{item.name}</p>
                <p className="break-words text-xs text-muted-foreground">{item.sku}{item.quantities.length ? ` · ${item.quantities.map(line => `${quantity.format(Number(line.value))} ${line.unit}`).join(', ')}` : ' · No sales'}</p>
              </div>
              <span className="text-right text-sm tabular-nums">{money.format(Number(item.subtotal))}</span>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && <div className="flex items-center justify-between gap-3 text-xs">
        <button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} className="min-h-9 rounded-lg border border-border px-3 disabled:opacity-50">Previous</button>
        <span className="text-muted-foreground">Page {currentPage + 1} of {pages}</span>
        <button type="button" disabled={currentPage + 1 === pages} onClick={() => setPage(currentPage + 1)} className="min-h-9 rounded-lg border border-border px-3 disabled:opacity-50">Next</button>
      </div>}
    </section>
  );
}
