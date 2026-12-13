import { useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { AppShell } from './components/AppShell';
import { LoginScreen, type AuthUser } from './components/LoginScreen';
import { BrandWordmark } from './components/BrandWordmark';
import type { ThemeMode } from './components/ThemeToggle';
import { apiRequest, ApiClientError, isPhonePreview, setAccessToken, setBackendBaseUrl } from './api/client';

interface PreviewLoginResponse {
  requiresMfa: boolean;
  accessToken?: string;
  user?: AuthUser;
}

export function App() {
  // Preview mode uses the in-memory backend, so every UI action follows the same
  // authorization and API paths as the production application.
  const phonePreview = isPhonePreview();
  const isDesignPreview = phonePreview || new URLSearchParams(window.location.search).has('preview');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [previewAutoLogin, setPreviewAutoLogin] = useState(isDesignPreview);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(isDesignPreview);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem('voxinvoice.theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('voxinvoice.theme', theme);
    } catch {
      // Theme persistence is a progressive enhancement.
    }
  }, [theme]);

  useEffect(() => {
    if (!isDesignPreview || !previewAutoLogin) return;
    let cancelled = false;

    async function authenticatePreview() {
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        if (!phonePreview) setBackendBaseUrl('http://127.0.0.1:4000');
        const response = await apiRequest<PreviewLoginResponse>('/api/v1/preview/session', {
          method: 'POST',
        });
        if (!response.requiresMfa && response.accessToken && response.user && !cancelled) {
          setAccessToken(response.accessToken);
          setUser(response.user);
        } else if (!cancelled) {
          setPreviewError('The preview account could not be authenticated.');
        }
      } catch (err) {
        if (!cancelled) {
          setPreviewError(
            err instanceof ApiClientError
              ? err.payload.userMessage
              : phonePreview
                ? 'Check that the preview link and server are still active, then try again.'
                : 'Start the local preview stack, then try again.',
          );
        }
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    }

    void authenticatePreview();
    return () => {
      cancelled = true;
    };
  }, [isDesignPreview, phonePreview, previewAttempt, previewAutoLogin]);

  return (
    <MotionConfig reducedMotion="user">
      {isDesignPreview && (previewAutoLogin || phonePreview) && !user ? (
        <div className="vox-preview-loading min-h-screen text-foreground flex items-center justify-center p-6">
          <div className="vox-glass-dialog w-full max-w-md rounded-xl border border-border p-7 text-center">
            <div className="mb-5"><BrandWordmark /></div>
            <h1 className="font-display text-xl font-semibold">{previewLoading ? 'Loading preview' : previewAutoLogin ? 'Preview unavailable' : 'Phone preview'}</h1>
            <p className="mt-2 text-sm text-muted-foreground" role={previewError ? 'alert' : 'status'}>
              {!previewAutoLogin ? 'Open the read-only sample workspace.' : previewLoading ? 'Connecting to the local preview workspace…' : previewError}
            </p>
            {!previewLoading && (
              <button
                type="button"
                onClick={() => { setPreviewAutoLogin(true); setPreviewAttempt((value) => value + 1); }}
                className="mt-5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 cursor-pointer"
              >
                {previewAutoLogin ? 'Try again' : 'Open sample preview'}
              </button>
            )}
          </div>
        </div>
      ) : !user ? (
        <LoginScreen
          onAuthenticated={(authenticatedUser) => {
            setUser(authenticatedUser);
            setPreviewAutoLogin(false);
          }}
          theme={theme}
          onThemeChange={setTheme}
        />
      ) : (
        <AppShell
          user={user}
          theme={theme}
          onThemeChange={setTheme}
          previewMode={isDesignPreview}
          phonePreview={phonePreview}
          onLogout={() => {
            setAccessToken(null);
            setUser(null);
            // Sign-out must always land on the login screen. Preview
            // auto-authentication is intentionally disabled for the rest of
            // this browser session so a user is never signed straight back in.
            setPreviewAutoLogin(false);
          }}
        />
      )}
    </MotionConfig>
  );
}

export default App;
