import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../api/client';
import { Button } from './ui/button';
import { Input } from './ui/input';

export function SarvamSettings() {
  const [configured, setConfigured] = useState<boolean>();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<{ configured: boolean }>('/api/v1/speech/sarvam', { signal: controller.signal })
      .then(result => setConfigured(result.configured))
      .catch(() => { if (!controller.signal.aborted) setMessage('Sarvam settings could not be loaded.'); });
    return () => controller.abort();
  }, []);

  async function save(apiKey: string | null) {
    setBusy(true);
    setMessage('');
    try {
      const result = await apiRequest<{ configured: boolean }>('/api/v1/speech/sarvam', {
        method: 'PUT', body: JSON.stringify({ apiKey }),
      });
      setConfigured(result.configured);
      setMessage(result.configured ? 'Key saved for this business. Confirm cloud processing before recording.' : 'Key removed from this workspace.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the key.');
    } finally { setKey(''); setBusy(false); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (key.trim()) void save(key.trim());
  }

  return <section className="mb-5 space-y-3 rounded-xl border border-border bg-card p-4">
    <h3 className="font-semibold">Sarvam speech transcription</h3>
    <p className="text-sm text-muted-foreground">Use your business’s Sarvam API key. It is never shown after saving.</p>
    <form onSubmit={submit} className="space-y-2">
      <label className="block text-sm" htmlFor="sarvam-api-key">Sarvam API key</label>
      <Input id="sarvam-api-key" type="password" autoComplete="off" maxLength={200} value={key}
        onChange={event => setKey(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || !key.trim()}>{configured ? 'Replace key' : 'Save key'}</Button>
        {configured && <Button type="button" variant="outline" disabled={busy} onClick={() => void save(null)}>Remove key from workspace</Button>}
      </div>
    </form>
    {message && <p role="status" className="text-sm">{message}</p>}
  </section>;
}
