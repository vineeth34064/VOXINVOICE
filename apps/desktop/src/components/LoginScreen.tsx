import { useRef, useState, type FormEvent } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { AlertCircle, ArrowRight, Link2, Mic, ScanLine, Server } from 'lucide-react';
import businessInvoicing from '../assets/business-invoicing.webp';
import { BrandWordmark } from './BrandWordmark';
import {
  apiRequest,
  ApiClientError,
  getBackendBaseUrl,
  setAccessToken,
  setBackendBaseUrl,
} from '../api/client';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { useGlassHighlight } from './ui/motion-primitives';
import { ThemeToggle, type ThemeMode } from './ThemeToggle';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: 'OWNER' | 'STAFF' | 'ACCOUNTANT';
  businessId: string;
  mfaEnabled: boolean;
}

interface LoginResponse {
  requiresMfa: boolean;
  mfaToken?: string;
  accessToken?: string;
  user?: AuthUser;
}

export function LoginScreen({
  onAuthenticated,
  theme,
  onThemeChange,
}: {
  onAuthenticated: (user: AuthUser) => void;
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  useGlassHighlight(cardRef);
  const reduceMotion = useReducedMotion();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [serverUrl, setServerUrl] = useState(getBackendBaseUrl());
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [signup, setSignup] = useState(false);
  const [signupStates, setSignupStates] = useState<Array<{ code: string; name: string }>>([]);
  const [registered, setRegistered] = useState(false);

  async function openSignup() {
    setSignup(true);
    setError(null);
    setRegistered(false);
    setLoading(true);
    try {
      setBackendBaseUrl(serverUrl);
      const { states } = await apiRequest<{ states: Array<{ code: string; name: string }> }>('/api/v1/auth/signup-options');
      setSignupStates(states);
    } catch (failure) {
      setError(failure instanceof ApiClientError ? failure.payload.userMessage : 'Could not load registration. Check the server endpoint and try again.');
    } finally { setLoading(false); }
  }

  async function registerBusiness(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const details = Object.fromEntries(new FormData(event.currentTarget));
    setLoading(true);
    setError(null);
    try {
      await apiRequest('/api/v1/auth/register-business', {
        method: 'POST',
        body: JSON.stringify({ ...details, gstin: String(details.gstin ?? '').trim() || undefined }),
      });
      setEmail(String(details.email));
      setPassword('');
      setRegistered(true);
      setSignup(false);
    } catch (failure) {
      setError(failure instanceof ApiClientError ? failure.payload.userMessage : 'Registration could not be completed.');
    } finally { setLoading(false); }
  }

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      setBackendBaseUrl(serverUrl);
      const res = await apiRequest<LoginResponse>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      if (res.requiresMfa && res.mfaToken) {
        setMfaToken(res.mfaToken);
      } else if (res.accessToken && res.user) {
        setAccessToken(res.accessToken);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.payload.userMessage : 'Unable to reach backend server.');
    } finally {
      setLoading(false);
    }
  }

  async function handleMfa(e: FormEvent) {
    e.preventDefault();
    if (!mfaToken) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<LoginResponse>('/api/v1/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ mfaToken, code: mfaCode }),
      });
      if (res.accessToken && res.user) {
        setAccessToken(res.accessToken);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.payload.userMessage : 'MFA verification failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="vox-login" style={{ backgroundImage: `url(${businessInvoicing})` }}>
      <section className="vox-login-visual" aria-labelledby="login-story">
        <BrandWordmark />
        <div className="vox-login-story">
          <p className="vox-editorial-label"><span aria-hidden="true" /> Business invoicing</p>
          <h2 id="login-story">From everyday sales<br className="hidden xl:block" /> to TallyPrime.</h2>
          <p>Create invoices from a voice command, typed instructions or a bill photo. Review the details before sending them to TallyPrime.</p>
        </div>
        <ul className="vox-login-capabilities">
          <li><Mic aria-hidden="true" /> Voice &amp; text</li>
          <li><ScanLine aria-hidden="true" /> Bill scanning</li>
          <li><Link2 aria-hidden="true" /> TallyPrime integration</li>
        </ul>
      </section>

      <main className="vox-login-main">
        <header className="vox-login-toolbar">
          <div className="md:hidden"><BrandWordmark /></div>
          <ThemeToggle theme={theme} onThemeChange={onThemeChange} />
        </header>

        <motion.div ref={cardRef} className={`vox-login-card vox-liquid-surface ${signup ? 'vox-signup-card' : ''}`}
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduceMotion ? 0 : .28, ease: 'easeOut' }}>
          <div className="vox-login-intro">
            <h1>{mfaToken ? 'Verify your sign-in' : signup ? 'Create a business account' : 'Sign in'}</h1>
            <p>{mfaToken ? 'Enter the code from your authenticator app.' : signup ? 'Set up your business workspace.' : 'Open your billing workspace.'}</p>
          </div>

          <AnimatePresence initial={false}>
            {error && (
              <motion.div role="alert" className="vox-login-error" initial={{ opacity: reduceMotion ? 1 : 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduceMotion ? 0 : .18 }}>
                <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {registered && <p role="status" className="mb-3 text-sm text-foreground">
            Business account created. Sign in, then open TallyPrime Integration to connect your company.
          </p>}

          {signup ? (
            <form onSubmit={registerBusiness} className="vox-login-form vox-signup-form">
              <label>Business legal name<Input name="businessName" autoComplete="organization" required maxLength={160} /></label>
              <label>Owner name<Input name="fullName" autoComplete="name" required maxLength={160} /></label>
              <label>Work email<Input name="email" type="email" autoComplete="username" required maxLength={255} defaultValue={email} /></label>
              <label>Password<Input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={72} placeholder="12+ characters" /></label>
              <label>Billing address<Input name="address" autoComplete="street-address" required maxLength={500} /></label>
              <label>Billing state
                <select required name="stateCode" defaultValue="" className="min-h-11 rounded-lg border border-input bg-card px-3 text-foreground">
                  <option value="">Select state / UT</option>
                  {signupStates.map(state => <option key={state.code} value={state.code}>{state.name}</option>)}
                </select>
              </label>
              <label>GSTIN (if registered)<Input name="gstin" maxLength={15} autoCapitalize="characters" /></label>
              <label>TallyPrime company name<Input name="tallyCompanyName" placeholder="Exact company name" required maxLength={200} /></label>
              <p className="vox-signup-caption text-xs text-muted-foreground">TallyPrime posting supports Indian GST.</p>
              <div className="vox-signup-actions">
              <Button type="submit" disabled={loading || !signupStates.length} className="vox-login-submit">
                {loading ? 'Please wait…' : 'Create account'}
              </Button>
              <Button type="button" variant="ghost" disabled={loading} onClick={() => { setSignup(false); setError(null); }}>Back to sign in</Button>
              </div>
            </form>
          ) : !mfaToken ? (
            <form onSubmit={(event) => void handleLogin(event)} className="vox-login-form">
              <label htmlFor="login-email">
                Work email
                <Input id="login-email" type="email" autoComplete="username" required value={email}
                  onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" />
              </label>
              <label htmlFor="login-password">
                Password
                <Input id="login-password" type="password" autoComplete="current-password" required value={password}
                  onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" />
              </label>
              <Button type="submit" disabled={loading} size="lg" className="vox-login-submit">
                {loading ? 'Signing in…' : 'Sign in'}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Button>
              <Button type="button" variant="outline" disabled={loading} onClick={() => void openSignup()}>
                Create a business account
              </Button>
              <div className="vox-login-endpoint">
                <button type="button" onClick={() => setShowServerConfig((open) => !open)}
                  aria-expanded={showServerConfig} aria-controls="server-endpoint-panel">
                  <Server className="size-4 shrink-0" aria-hidden="true" />
                  {showServerConfig ? 'Hide server endpoint' : 'Configure server endpoint'}
                </button>
                {showServerConfig && (
                  <div id="server-endpoint-panel">
                    <Input type="url" aria-label="Server URL" value={serverUrl}
                      onChange={(event) => setServerUrl(event.target.value)} placeholder="http://127.0.0.1:4000" />
                  </div>
                )}
              </div>
            </form>
          ) : (
            <form onSubmit={(event) => void handleMfa(event)} className="vox-login-form">
              <label htmlFor="mfa-code">
                Authenticator verification code
                <Input id="mfa-code" type="text" inputMode="numeric" autoComplete="one-time-code" required maxLength={6}
                  value={mfaCode} onChange={(event) => setMfaCode(event.target.value)} placeholder="000000"
                  className="tabular-nums tracking-[0.28em]" />
              </label>
              <Button type="submit" disabled={loading} size="lg" className="vox-login-submit">
                {loading ? 'Verifying…' : 'Verify code'}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Button>
            </form>
          )}

        </motion.div>
      </main>
    </div>
  );
}
