export interface ApiErrorPayload {
  errorCode: string;
  category: string;
  userMessage: string;
  technicalDetails?: string;
  correlationId?: string;
  recommendedAction?: string;
}

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly payload: ApiErrorPayload,
  ) {
    super(payload.userMessage);
  }
}

export function isPhonePreview(): boolean {
  return document.querySelector('meta[name="vox-phone-preview"][content="same-origin"]') !== null;
}

export function getBackendBaseUrl(): string {
  if (isPhonePreview()) return window.location.origin;
  const local = new URLSearchParams(window.location.search).has('local');
  const saved = localStorage.getItem(local ? 'vox_local_backend_url' : 'vox_backend_url');
  if (saved) {
    try { return normalizeBackendUrl(saved); } catch { setAccessToken(null); }
  }
  if (window.location.protocol === 'https:') return window.location.origin;
  return local ? 'http://127.0.0.1:4001' : 'http://127.0.0.1:4000';
}

function normalizeBackendUrl(url: string): string {
  const parsed = new URL(url.trim());
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:'))) {
    throw new Error('Use an HTTPS server URL, or HTTP on localhost, without credentials or query parameters.');
  }
  return parsed.href.replace(/\/+$/, '');
}

export function setBackendBaseUrl(url: string): void {
  if (isPhonePreview()) throw new Error('The phone preview is connected to its sample-data server.');
  const normalized = normalizeBackendUrl(url);
  if (normalized !== getBackendBaseUrl()) setAccessToken(null);
  const local = new URLSearchParams(window.location.search).has('local');
  localStorage.setItem(local ? 'vox_local_backend_url' : 'vox_backend_url', normalized);
}

export function getAccessToken(): string | null {
  const backend = getBackendBaseUrl();
  try {
    const session = JSON.parse(sessionStorage.getItem('vox_backend_session') ?? 'null') as { backend?: string; token?: string } | null;
    return session?.backend === backend && typeof session.token === 'string' ? session.token : null;
  } catch { return null; }
}

export function setAccessToken(token: string | null): void {
  sessionStorage.removeItem('vox_access_token');
  if (token) {
    sessionStorage.setItem('vox_backend_session', JSON.stringify({ backend: getBackendBaseUrl(), token }));
  } else {
    sessionStorage.removeItem('vox_backend_session');
  }
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getAccessToken();
  const headers = new Headers(options.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${getBackendBaseUrl()}${path}`, {
    ...options,
    headers,
    redirect: 'error',
  });

  if (!res.ok) {
    let payload: ApiErrorPayload;
    try {
      payload = (await res.json()) as ApiErrorPayload;
    } catch {
      payload = {
        errorCode: 'HTTP_ERROR',
        category: 'INTEGRATION',
        userMessage: `Request failed with HTTP ${res.status}`,
      };
    }
    throw new ApiClientError(res.status, payload);
  }

  return (await res.json()) as T;
}
