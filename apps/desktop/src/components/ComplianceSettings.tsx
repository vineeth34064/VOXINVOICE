import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest, ApiClientError } from '../api/client';

type Settings = {
  privacy: { enabled: boolean; contactEmail: string };
  eInvoicePolicy: 'REQUIRED' | 'NOT_REQUIRED' | null;
};

export function ComplianceSettings() {
  const [settings, setSettings] = useState<Settings>();
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Settings>('/api/v1/compliance/settings', { signal: controller.signal }).then(setSettings, () => {
      if (!controller.signal.aborted) setMessage('Compliance settings could not be loaded.');
    });
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;
    setSaving(true);
    setMessage('');
    try {
      setSettings(await apiRequest<Settings>('/api/v1/compliance/settings', { method: 'PUT', body: JSON.stringify(settings) }));
      setMessage('Compliance settings saved.');
    } catch (error) {
      setMessage(error instanceof ApiClientError ? error.payload.userMessage : 'Compliance settings could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mb-4 space-y-3 rounded-xl border border-border bg-card p-5 text-sm text-foreground">
      <h2 className="font-semibold">Compliance settings</h2>
      {settings && (
        <form className="space-y-4" onSubmit={save}>
          <label className="grid gap-1">
            Business privacy contact
            <input type="email" maxLength={254} required={settings.privacy.enabled} className="rounded border border-border bg-background p-2"
              value={settings.privacy.contactEmail}
              onChange={event => setSettings({ ...settings, privacy: { ...settings.privacy, contactEmail: event.target.value } })} />
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={settings.privacy.enabled}
              onChange={event => setSettings({ ...settings, privacy: { ...settings.privacy, enabled: event.target.checked } })} />
            Enable optional cloud AI after reviewing the processor terms and lawful basis. Gemini requires a verified paid project.
          </label>
          <label className="grid gap-1">
            GST e-invoicing applicability
            <select className="rounded border border-border bg-background p-2" value={settings.eInvoicePolicy ?? ''}
              onChange={event => setSettings({ ...settings, eInvoicePolicy: (event.target.value || null) as Settings['eInvoicePolicy'] })}>
              <option value="">Pending review</option>
              <option value="REQUIRED">IRP registration required</option>
              <option value="NOT_REQUIRED">Reviewed and exempt or below the threshold</option>
            </select>
          </label>
          <p className="text-xs text-muted-foreground">Production invoices for GST-registered buyers require a reviewed status. If IRP registration applies, use an IRP-enabled workflow.</p>
          <button type="submit" disabled={saving} className="rounded bg-primary px-4 py-2 font-semibold text-primary-foreground">Save settings</button>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
