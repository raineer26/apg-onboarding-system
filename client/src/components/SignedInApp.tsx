import { Clock } from 'lucide-react';
import { type ReactElement, useCallback, useEffect, useState } from 'react';
import type { AppSettings, AuthState } from '@apg/shared';
import { UNAUTHORIZED_EVENT, api, errorMessage } from '../api.ts';
import { SignIn } from '../pages/SignIn.tsx';
import { SystemsPage } from '../pages/Systems.tsx';
import { useRouter } from '../router.tsx';
import { SessionContext } from '../session.tsx';
import { useToast } from '../toasts.tsx';
import { type AppInfo, AppFrame, LoadFailed, SYSTEMS_PATH, clearLoadCache } from './ui.tsx';

export interface Routed {
  page: ReactElement;
  /** Pages without the header and menu (the print sheet, "page not found"). */
  frameless?: boolean;
}

/**
 * The HR side of an app: sign-in, the signed-in session (with its "you will be signed out soon" warning) and the
 * shared page frame around whatever `route` returns for the address.
 */
export function SignedInApp({ app, route, loadSettings = false }: { app: AppInfo; route: (path: string) => Routed; loadSettings?: boolean }) {
  const { path, navigate } = useRouter();
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [authError, setAuthError] = useState<unknown>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);

  useEffect(() => setExpiresAt(auth?.sessionExpiresAt ?? null), [auth]);

  const loadAuth = useCallback(() => {
    setAuthError(null);
    api<AuthState>('/auth/state', { quiet401: true })
      .then(setAuth)
      .catch(setAuthError);
  }, []);

  useEffect(loadAuth, [loadAuth]);

  // A session that ended (or signing out) goes back to sign-in with fresh state, so the demo box shows again.
  useEffect(() => {
    window.addEventListener(UNAUTHORIZED_EVENT, loadAuth);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, loadAuth);
  }, [loadAuth]);

  useEffect(() => {
    if (!auth?.user || !loadSettings) return;
    api<{ settings: AppSettings }>('/settings')
      .then((data) => setSettings(data.settings))
      .catch(() => {});
  }, [auth?.user, loadSettings]);

  const signOut = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    clearLoadCache();
    navigate('/', { replace: true });
    loadAuth();
  }, [navigate, loadAuth]);

  if (authError) {
    return (
      <div className="auth-page">
        <LoadFailed error={authError} onRetry={loadAuth} />
      </div>
    );
  }
  if (!auth) return null;
  if (!auth.user) {
    return (
      <SignIn
        app={app.key}
        setupRequired={auth.setupRequired}
        demoAccount={auth.demoAccount}
        onSignedIn={(state) => {
          // Signing in at the app's own address leads to the choice between the two systems. A link to a page
          // inside the app (an intern's record, "Open in Certify") carries on to that page instead.
          if (path === '/') navigate(SYSTEMS_PATH, { replace: true });
          setAuth(state);
        }}
      />
    );
  }

  const { page, frameless } = path === SYSTEMS_PATH ? { page: <SystemsPage app={app.key} />, frameless: true } : route(path);
  return (
    <SessionContext.Provider value={{ user: auth.user, signOut, settings, setSettings }}>
      {frameless ? page : <AppFrame app={app}>{page}</AppFrame>}
      {expiresAt ? <SessionWarning key={expiresAt} expiresAt={expiresAt} onExtended={setExpiresAt} onEnded={loadAuth} /> : null}
    </SessionContext.Provider>
  );
}

const WARN_BEFORE_MS = 10 * 60_000;

/** Shows up 10 minutes before the sign-in ends, with a button to keep working. */
function SessionWarning({
  expiresAt,
  onExtended,
  onEnded,
}: {
  expiresAt: string;
  onExtended: (expiresAt: string) => void;
  onEnded: () => void;
}) {
  const toast = useToast();
  const end = Date.parse(expiresAt);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const warning = end - now <= WARN_BEFORE_MS;

  useEffect(() => {
    // Sleep until the warning is due, then tick every 15 seconds so the minutes count down.
    const wait = warning ? 15_000 : Math.min(end - WARN_BEFORE_MS - Date.now(), 2_147_000_000);
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1000, wait));
    return () => clearTimeout(timer);
  }, [now, end, warning]);

  useEffect(() => {
    if (end <= now) onEnded();
  }, [end, now, onEnded]);

  if (!warning || end <= now) return null;
  const minutes = Math.max(1, Math.ceil((end - now) / 60_000));
  return (
    <div className="session-warning" role="alert">
      <Clock aria-hidden />
      <span>
        For safety, you will be signed out in <strong className="tabular">{minutes} {minutes === 1 ? 'minute' : 'minutes'}</strong>.
        Changes already made are saved.
      </span>
      <button
        type="button"
        className="btn btn-primary btn-small"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const result = await api<{ sessionExpiresAt: string }>('/auth/extend', { method: 'POST' });
            onExtended(result.sessionExpiresAt);
            toast('You are signed in for another 12 hours.');
          } catch (error) {
            toast(errorMessage(error), 'error');
            setBusy(false);
          }
        }}
      >
        {busy ? 'One moment…' : 'Stay signed in'}
      </button>
    </div>
  );
}

export function NotFound({ home = 'Go to the start' }: { home?: string }) {
  const { navigate } = useRouter();
  return (
    <div className="auth-page">
      <div className="panel auth-card">
        <h1>Page not found</h1>
        <p className="auth-sub">That address does not match a page here.</p>
        <button type="button" className="btn btn-primary" onClick={() => navigate('/')}>
          {home}
        </button>
      </div>
    </div>
  );
}
