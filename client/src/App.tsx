import { Clock } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { AppSettings, AuthState } from '@apg/shared';
import { UNAUTHORIZED_EVENT, api, errorMessage } from './api.ts';
import { AppFrame, LoadFailed, clearLoadCache } from './components/ui.tsx';
import { ActivityPage } from './pages/Activity.tsx';
import { CertificateEditor, CompletionRedirect } from './pages/CertificateEditor.tsx';
import { CertificatesPage } from './pages/Certificates.tsx';
import { InternList } from './pages/InternList.tsx';
import { InternRecordPage } from './pages/InternRecord.tsx';
import { PrintSheet } from './pages/PrintSheet.tsx';
import { SchoolsPage } from './pages/Schools.tsx';
import { SettingsPage } from './pages/Settings.tsx';
import { SignIn } from './pages/SignIn.tsx';
import { SubmitPage } from './pages/Submit.tsx';
import { matchPath, useRouter } from './router.tsx';
import { SessionContext } from './session.tsx';
import { useToast } from './toasts.tsx';

export function App() {
  const { path } = useRouter();
  const submit = matchPath('/submit/:token', path);
  if (submit) return <SubmitPage token={submit.token} />;
  return <HrApp />;
}

function HrApp() {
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
    if (!auth?.user) return;
    api<{ settings: AppSettings }>('/settings')
      .then((data) => setSettings(data.settings))
      .catch(() => {});
  }, [auth?.user]);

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
  if (!auth.user) return <SignIn setupRequired={auth.setupRequired} demoAccount={auth.demoAccount} onSignedIn={setAuth} />;

  let page = <NotFound />;
  let params: Record<string, string> | null;
  if (path === '/') page = <InternList />;
  else if (path === '/settings') page = <SettingsPage />;
  else if (path === '/certificates') page = <CertificatesPage />;
  else if (path === '/activity') page = <ActivityPage />;
  else if (path === '/schools') page = <SchoolsPage />;
  else if ((params = matchPath('/certificates/:id', path))) page = <CertificateEditor certificateId={Number(params.id)} />;
  else if ((params = matchPath('/interns/:id/certificate', path))) page = <CompletionRedirect internId={Number(params.id)} />;
  else if ((params = matchPath('/interns/:id/print', path))) page = <PrintSheet internId={Number(params.id)} />;
  else if ((params = matchPath('/interns/:id', path))) page = <InternRecordPage key={params.id} internId={Number(params.id)} />;

  return (
    <SessionContext.Provider value={{ user: auth.user, signOut, settings, setSettings }}>
      {/* The print sheet and the not-found page have no header or menu; every other page shares one frame. */}
      {page.type === PrintSheet || page.type === NotFound ? page : <AppFrame>{page}</AppFrame>}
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

function NotFound() {
  const { navigate } = useRouter();
  return (
    <div className="auth-page">
      <div className="panel auth-card">
        <h1>Page not found</h1>
        <p className="auth-sub">That address does not match a page in the system.</p>
        <button type="button" className="btn btn-primary" onClick={() => navigate('/')}>
          Go to interns
        </button>
      </div>
    </div>
  );
}
