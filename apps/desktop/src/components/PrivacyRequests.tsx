import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest, ApiClientError } from '../api/client';

const requestTypes = {
  ACCESS: 'Access', CORRECTION: 'Correction', ERASURE: 'Erasure',
  WITHDRAWAL: 'Withdraw consent', GRIEVANCE: 'Grievance', NOMINATION: 'Nomination',
} as const;
const requestStatuses = {
  OPEN: 'Open', VERIFYING: 'Verifying', LEGAL_HOLD: 'Legal hold', RESOLVED: 'Resolved',
} as const;
type RequestType = keyof typeof requestTypes;
type RequestStatus = keyof typeof requestStatuses;
type PrivacyRequest = { id: string; type: RequestType; ticketReference: string; receivedAt: string; status: RequestStatus };

export function PrivacyRequests() {
  const [requests, setRequests] = useState<PrivacyRequest[]>([]);
  const [reference, setReference] = useState('');
  const [type, setType] = useState<RequestType>('ACCESS');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<{ requests: PrivacyRequest[] }>('/api/v1/privacy/requests', { signal: controller.signal }).then(
      data => setRequests(data.requests), () => { if (!controller.signal.aborted) setMessage('Privacy requests could not be loaded.'); },
    );
    return () => controller.abort();
  }, []);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage('');
    try {
      const request = await apiRequest<PrivacyRequest>('/api/v1/privacy/requests', {
        method: 'POST', body: JSON.stringify({ type, ticketReference: reference }),
      });
      setRequests(current => [request, ...current]);
      setReference('');
    } catch (error) {
      setMessage(error instanceof ApiClientError ? error.payload.userMessage : 'The request could not be recorded.');
    } finally { setSaving(false); }
  }

  async function update(request: PrivacyRequest, status: RequestStatus) {
    setSaving(true);
    setMessage('');
    try {
      await apiRequest(`/api/v1/privacy/requests/${request.id}`, {
        method: 'PATCH', body: JSON.stringify({ status, expectedStatus: request.status }),
      });
      setRequests(current => current.map(item => item.id === request.id ? { ...item, status } : item));
    } catch (error) {
      setMessage(error instanceof ApiClientError ? error.payload.userMessage : 'The request could not be updated.');
    } finally { setSaving(false); }
  }

  return (
    <section className="mb-4 space-y-3 rounded-xl border border-border bg-card p-5 text-sm text-foreground">
      <h2 className="font-semibold">Privacy requests</h2>
      <p className="text-xs text-muted-foreground">Record requests received through the business privacy contact. Use an internal ticket ID. Verify identity and review statutory holds before sharing, correcting or deleting any data.</p>
      <form className="flex flex-wrap items-end gap-2" onSubmit={create}>
        <label className="grid min-w-0 max-w-full gap-1">
          Request type
          <select className="rounded border border-border bg-background p-2" value={type} onChange={event => setType(event.target.value as RequestType)}>
            {Object.entries(requestTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 max-w-full gap-1">
          Internal ticket ID
          <input required minLength={3} maxLength={48} pattern={String.raw`[A-Za-z0-9._\/\-]{3,48}`} className="w-full rounded border border-border bg-background p-2"
            value={reference} onChange={event => setReference(event.target.value)} />
        </label>
        <button type="submit" disabled={saving} className="rounded bg-primary px-4 py-2 font-semibold text-primary-foreground">Record request</button>
      </form>
      <ul className="divide-y divide-border">
        {requests.map(request => <li key={request.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span>{request.ticketReference} · {requestTypes[request.type]} · {new Date(request.receivedAt).toLocaleDateString('en-IN')}</span>
          <select aria-label={`Status of ${request.ticketReference}`} className="rounded border border-border bg-background p-2"
            value={request.status} disabled={saving} onChange={event => void update(request, event.target.value as RequestStatus)}>
            {Object.entries(requestStatuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </li>)}
      </ul>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
