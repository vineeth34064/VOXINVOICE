import { useState } from 'react';
import { apiRequest } from '../api/client';

type Kind = 'customers' | 'products' | 'users';
const fields: Record<Kind, Array<[string, string, string?]>> = {
  customers: [['name', 'Name'], ['billingAddress', 'Billing address'], ['state', 'State'], ['stateCode', 'State code'], ['email', 'Email', 'email'], ['mobile', 'Mobile'], ['gstin', 'GSTIN'], ['tallyLedgerId', 'Tally ledger'], ['status', 'Status', 'ACTIVE|INACTIVE|UNVERIFIED']],
  products: [['name', 'Name'], ['sku', 'SKU'], ['hsnCode', 'HSN'], ['unit', 'Unit'], ['sellingPrice', 'Selling price'], ['gstRatePercent', 'GST rate (%)'], ['stockQuantity', 'Stock quantity'], ['tallyStockItemId', 'Tally stock item'], ['isActive', 'Active', 'true|false']],
  users: [['fullName', 'Full name'], ['email', 'Email', 'email'], ['roleName', 'Role', 'STAFF|ACCOUNTANT|OWNER'], ['isActive', 'Active', 'true|false'], ['password', 'Password (12+ characters; leave blank to keep)', 'password']],
};

export function MasterEditor({ kind, records, onSaved }: { kind: Kind; records: Array<Record<string, unknown>>; onSaved: () => void }) {
  const [selected, setSelected] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  function choose(id: string) {
    setSelected(id); setMessage(''); setError('');
    const record = records.find(row => row.id === id);
    setValues(Object.fromEntries(fields[kind].map(([key, , type]) => [key, key === 'password' ? '' : String(record?.[key] ?? (key === 'roleName' ? (record?.role as { name?: string })?.name : undefined) ?? (type?.includes('|') ? type.split('|')[0] : ''))])));
  }
  return <details className="vox-glass-bubble mb-5 rounded-xl border border-current/20 p-4">
    <summary className="cursor-pointer font-semibold">Manage {kind}</summary>
    <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); void (async () => {
      setBusy(true); setError(''); setMessage('');
      try {
        const body: Record<string, unknown> = {};
        for (const [key, , type] of fields[kind]) {
          if (key === 'email' && kind === 'users' && selected) continue;
          const value = values[key] ?? (type?.includes('|') ? type.split('|')[0] : '');
          if (key === 'password' && !value && selected) continue;
          body[key] = key === 'isActive' ? value === 'true' : value || (['email', 'mobile', 'gstin', 'tallyLedgerId', 'tallyStockItemId'].includes(key) && kind !== 'users' ? null : '');
        }
        await apiRequest(`/api/v1/${kind}${selected ? `/${selected}` : ''}`, { method: selected ? 'PATCH' : 'POST', body: JSON.stringify(body) });
        setValues(current => ({ ...current, password: '' })); setMessage('Saved successfully.'); onSaved();
      } catch (err) { setError(err instanceof Error ? err.message : 'Could not save changes.'); }
      finally { setBusy(false); }
    })(); }}>
      <label className="sm:col-span-2">Record<select disabled={busy} className="block w-full rounded border p-2 bg-inherit" value={selected} onChange={e => choose(e.target.value)}>
        <option value="">Create new</option>{records.map(row => <option key={String(row.id)} value={String(row.id)}>{String(row.name ?? row.fullName)}</option>)}
      </select></label>
      {fields[kind].map(([key, label, type]) => <label key={key} className="text-sm">{label}
        {type?.includes('|') ? <select disabled={busy} className="block w-full rounded border p-2 bg-inherit" value={values[key] ?? type.split('|')[0]} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))}>{type.split('|').map(option => <option key={option}>{option}</option>)}</select>
          : <input className="block w-full rounded border p-2 bg-inherit" type={type ?? 'text'} disabled={busy || (kind === 'users' && key === 'email' && Boolean(selected))} autoComplete={key === 'password' ? 'new-password' : 'off'} value={values[key] ?? ''} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))} />}
      </label>)}
      <button disabled={busy} className="rounded bg-[#01ff66] p-2 text-black" type="submit">{busy ? 'Saving…' : 'Save changes'}</button>
      {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    </form>
  </details>;
}
