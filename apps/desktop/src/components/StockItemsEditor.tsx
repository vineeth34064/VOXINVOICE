import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../api/client';
import { MasterEditor } from './MasterEditor';

type StockOptions = { companyName: string | null; units: string[]; groups: string[] };
type Product = Record<string, unknown>;

const editable = [
  ['purchasePrice', 'Standard cost (₹)', 'decimal'],
  ['hsnCode', 'HSN code', 'numeric'],
  ['gstRatePercent', 'GST rate (%)', 'decimal'],
  ['description', 'Description', 'text'],
] as const;
const fieldClass = 'mt-1 block w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground';

export function StockItemsEditor({ records, onSaved, canSetThreshold }: { records: Product[]; onSaved: () => void; canSetThreshold: boolean }) {
  const [options, setOptions] = useState<StockOptions>();
  const [selected, setSelected] = useState<Product>();
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState<Product[]>();
  const [searchError, setSearchError] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [threshold, setThreshold] = useState('');
  const [newGroup, setNewGroup] = useState(false);
  const [inProgress, setInProgress] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const selectedId = selected ? String(selected.id) : '';
  const listed = (searchResults ?? records).filter(product => product.tallyStockItemId);
  const choices = selected && !listed.some(product => product.id === selected.id) ? [selected, ...listed] : listed;

  useEffect(() => {
    setSearchError('');
    const term = search.trim();
    if (!term) {
      setSearchResults(undefined);
      return;
    }
    const controller = new AbortController();
    const debounce = setTimeout(async () => {
      try {
        const result = await apiRequest<{ products: Product[] }>(`/api/v1/products?q=${encodeURIComponent(term)}`, { signal: controller.signal });
        if (!controller.signal.aborted) setSearchResults(result.products);
      } catch (failure) {
        if (!controller.signal.aborted) setSearchError(failure instanceof Error ? failure.message : 'Stock search failed.');
      }
    }, 250);
    return () => { clearTimeout(debounce); controller.abort(); };
  }, [search]);

  async function loadOptions() {
    setInProgress(true);
    setError('');
    try { setOptions(await apiRequest<StockOptions>('/api/v1/products/tally-options')); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'TallyPrime stock options could not be loaded.'); }
    finally { setInProgress(false); }
  }

  function choose(id: string) {
    const record = choices.find(product => product.id === id);
    setSelected(record);
    setThreshold(String(record?.reorderThreshold ?? ''));
    setNewGroup(false);
    setStatus('');
    setError('');
    setValues(Object.fromEntries(['name', 'category', 'unit', ...editable.map(([key]) => key)]
      .map(key => [key, String((key === 'name' ? record?.tallyStockItemId ?? record?.name : record?.[key]) ?? '')])));
  }

  function field(key: string, value: string) {
    setValues(current => ({ ...current, [key]: value }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setInProgress(true);
    setError('');
    setStatus('');
    try {
      const { purchasePrice, openingQuantity, ...details } = values;
      const result = await apiRequest<{ product: Product; tallyVerified: boolean }>(
        `/api/v1/products${selectedId ? `/${selectedId}` : ''}`, {
          method: selectedId ? 'PATCH' : 'POST',
          body: JSON.stringify({ ...details, createGroup: newGroup, ...(!selectedId ? { openingQuantity: openingQuantity ?? '0' } : {}), ...(purchasePrice?.trim() ? { purchasePrice } : {}) }),
        },
      );
      if (!result.tallyVerified) throw new Error('TallyPrime did not confirm the save.');
      setSelected(result.product);
      setSearchResults(current => current?.map(product => product.id === result.product.id ? result.product : product));
      setNewGroup(false);
      setOptions(current => current && ({
        ...current, groups: [...new Set([...current.groups, String(result.product.category)])].sort(),
      }));
      setStatus(`${String(result.product.name)} was verified in TallyPrime.`);
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The stock item could not be saved.');
    } finally { setInProgress(false); }
  }

  async function saveThreshold() {
    setInProgress(true);
    setError('');
    setStatus('');
    try {
      const result = await apiRequest<{ reorderThreshold: string | null }>(`/api/v1/products/${selectedId}/reorder-threshold`, {
        method: 'PATCH', body: JSON.stringify({ reorderThreshold: threshold.trim() || null }),
      });
      setSelected(current => current && { ...current, reorderThreshold: result.reorderThreshold });
      setSearchResults(current => current?.map(product => product.id === selectedId
        ? { ...product, reorderThreshold: result.reorderThreshold } : product));
      setStatus(result.reorderThreshold === null ? 'Reorder alert turned off.' : 'Reorder threshold saved.');
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The threshold could not be saved.');
    } finally { setInProgress(false); }
  }

  if (options?.companyName === null) return <MasterEditor kind="products" records={records} onSaved={onSaved} />;
  return (
    <details className="mb-5 rounded-xl border border-border p-4" onToggle={event => {
      if (event.currentTarget.open && !options && !inProgress) void loadOptions();
    }}>
      <summary className="cursor-pointer font-semibold">Manage TallyPrime stock items</summary>
      {inProgress && !options && <p role="status" className="mt-3 text-sm">Loading stock groups and units from TallyPrime…</p>}
      {options && <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={save}>
        <p className="text-sm text-muted-foreground sm:col-span-2">{options.companyName} · Stock quantities come from TallyPrime inventory transactions.</p>
        <label className="sm:col-span-2">Find an existing stock item
          <input type="search" maxLength={160} className={fieldClass} value={search} disabled={inProgress}
            onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
        </label>
        {searchError && <p role="alert" className="sm:col-span-2 text-sm text-red-500">{searchError}</p>}
        <label className="sm:col-span-2">Stock record
          <select className={fieldClass} value={selectedId} disabled={inProgress} onChange={event => choose(event.target.value)}>
            <option value="">Create new stock item</option>
            {choices.map(product =>
              <option key={String(product.id)} value={String(product.id)}>{String(product.name)}</option>)}
          </select>
        </label>
        <label>Stock item name
          <input required maxLength={160} className={fieldClass} value={values.name ?? ''} readOnly={Boolean(selectedId)}
            disabled={inProgress} onChange={event => field('name', event.target.value)} />
        </label>
        <label>Base unit
          <select required className={fieldClass} value={values.unit ?? ''} disabled={inProgress || Boolean(selectedId)}
            onChange={event => field('unit', event.target.value)}>
            <option value="">Select a TallyPrime unit</option>
            {options.units.map(unit => <option key={unit}>{unit}</option>)}
          </select>
        </label>
        <label>Stock group
          <select required aria-label="Stock group" className={fieldClass} disabled={inProgress} value={newGroup ? '__new_group__' : values.category ?? ''}
            onChange={event => {
              const creatingGroup = event.target.value === '__new_group__';
              setNewGroup(creatingGroup);
              field('category', creatingGroup ? '' : event.target.value);
            }}>
            <option value="">Select a stock group</option>
            {options.groups.map(group => <option key={group}>{group}</option>)}
            <option value="__new_group__">Create new stock group</option>
          </select>
        </label>
        {newGroup && <label>New group name
          <input required maxLength={100} className={fieldClass} disabled={inProgress}
            value={values.category ?? ''} onChange={event => field('category', event.target.value)} />
        </label>}
        {!selected && <label>Opening quantity{values.unit ? ` (${values.unit})` : ''}
          <input className={fieldClass} inputMode="decimal" pattern="[0-9]{1,10}([.][0-9]{1,4})?"
            value={values.openingQuantity ?? '0'} disabled={inProgress} onChange={event => field('openingQuantity', event.target.value)} required />
          <span className="text-xs text-muted-foreground">Stock on hand at the start of the TallyPrime books.</span>
        </label>}
        {editable.map(([key, label, inputMode]) => <label key={key}>{label}
          <input className={fieldClass} inputMode={inputMode} required={key !== 'description' && key !== 'purchasePrice'}
            value={values[key] ?? ''} disabled={inProgress} onChange={event => field(key, event.target.value)} />
        </label>)}
        {selected && <p className="sm:col-span-2 text-sm text-muted-foreground">TallyPrime stock on hand {String(selected.stockQuantity ?? '0')} {String(selected.unit)}</p>}
        <button type="submit" disabled={inProgress} className="min-h-11 rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground">
          {inProgress ? 'Saving and verifying…' : 'Save to TallyPrime'}
        </button>
      </form>}
      {canSetThreshold && selected && <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-border pt-3">
        <label>Reorder threshold ({String(selected.unit)})
          <input className={fieldClass} inputMode="decimal" disabled={inProgress} value={threshold}
            onChange={event => setThreshold(event.target.value)} placeholder="Off" />
        </label>
        <button type="button" disabled={inProgress} className="min-h-11 rounded-lg border border-border px-4"
          onClick={() => void saveThreshold()}>Save reorder threshold</button>
        <p className="basis-full text-xs text-muted-foreground">Get an alert when stock drops below this level. Leave blank to turn alerts off.</p>
      </div>}
      {status && <p role="status" className="mt-3 text-sm text-foreground">{status}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-500">{error}</p>}
      {error && !options && <button type="button" className="mt-2 min-h-11 text-sm underline" onClick={() => void loadOptions()}>Reload stock options</button>}
    </details>
  );
}
