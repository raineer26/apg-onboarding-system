import { useCallback, useEffect, useState } from 'react';
import type { AppSettings, AuthState } from '@apg/shared';
import { UNAUTHORIZED_EVENT, api } from './api.ts';
import { LoadFailed } from './components/ui.tsx';
import { CertificateEditor, CompletionRedirect } from './pages/CertificateEditor.tsx';
import { CertificatesPage } from './pages/Certificates.tsx';
import { InternList } from './pages/InternList.tsx';
import { InternRecordPage } from './pages/InternRecord.tsx';
import { SettingsPage } from './pages/Settings.tsx';
import { SignIn } from './pages/SignIn.tsx';
import { SubmitPage } from './pages/Submit.tsx';
import { matchPath, useRouter } from './router.tsx';
import { SessionContext } from './session.tsx';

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
  else if ((params = matchPath('/certificates/:id', path))) page = <CertificateEditor certificateId={Number(params.id)} />;
  else if ((params = matchPath('/interns/:id/certificate', path))) page = <CompletionRedirect internId={Number(params.id)} />;
  else if ((params = matchPath('/interns/:id', path))) page = <InternRecordPage key={params.id} internId={Number(params.id)} />;

  return (
    <SessionContext.Provider value={{ user: auth.user, signOut, settings, setSettings }}>{page}</SessionContext.Provider>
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
