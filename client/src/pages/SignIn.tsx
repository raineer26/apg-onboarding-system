import { type FormEvent, useState } from 'react';
import type { AuthState } from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { type AppKey, appUrl } from '../apps.ts';
import { Brand } from '../components/ui.tsx';

interface Props {
  app: AppKey;
  setupRequired: boolean;
  demoAccount: AuthState['demoAccount'];
  onSignedIn: (state: AuthState) => void;
}

/**
 * Sign-in for HR staff, the same account for APG Onboard and APG Certify (Onboard keeps the accounts). On a fresh
 * install Onboard creates the first HR account instead; Certify sends HR there to do it.
 */
export function SignIn({ app, setupRequired, demoAccount, onSignedIn }: Props) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const state = await api<AuthState>(setupRequired ? '/auth/setup' : '/auth/login', {
        method: 'POST',
        body: setupRequired ? { name, email, password } : { email, password },
        quiet401: true,
      });
      onSignedIn(state);
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiError ? err.field : undefined });
      setBusy(false);
    }
  }

  const certify = app === 'certify';
  if (certify && setupRequired) {
    return (
      <div className="auth-page">
        <div className="panel auth-card">
          <Brand app="certify" name="APG Certify" sub="Certificates and awards" />
          <h1>Set up APG Onboard first</h1>
          <p className="auth-sub">Certify signs in with the HR accounts kept in APG Onboard. Create the first account there, then come back.</p>
          <a className="btn btn-primary" href={appUrl('onboard', '/')}>
            Open APG Onboard
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <div className="panel auth-card">
        {/* One sign-in for both systems: the company's mark here, and the choice of system right after. */}
        <Brand app="company" name="Alpha Premier" sub="HR systems · Onboard and Certify" />
        <h1>{setupRequired ? 'Set up the first HR account' : 'HR sign in'}</h1>
        <p className="auth-sub">
          {setupRequired
            ? 'Only HR staff can open intern records. Create your account to start.'
            : 'For APG HR staff only. Sign in once, then choose APG Onboard or APG Certify.'}
        </p>
        {demoAccount && !setupRequired ? (
          <section className="demo-account" aria-labelledby="demo-heading">
            <div className="demo-account-head">
              <h2 id="demo-heading">Demo account</h2>
              <button
                type="button"
                className="btn btn-text btn-small"
                onClick={() => {
                  setEmail(demoAccount.email);
                  setPassword(demoAccount.password);
                  setError(null);
                  document.getElementById('password')?.focus();
                }}
              >
                Use demo account
              </button>
            </div>
            <dl>
              <dt>Email</dt>
              <dd>{demoAccount.email}</dd>
              <dt>Password</dt>
              <dd>{demoAccount.password}</dd>
            </dl>
            <p>For trying the system with demo data. This box goes away once the demo password is changed or the account is turned off in Settings.</p>
          </section>
        ) : null}
        <form onSubmit={submit} noValidate>
          {setupRequired ? (
            <div className="field">
              <label htmlFor="name">Your name</label>
              <input id="name" className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={error?.field === 'name'} required />
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="email">Work email</label>
            <input
              id="email"
              className="input"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={error?.field === 'email'}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              className="input"
              type="password"
              autoComplete={setupRequired ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={error?.field === 'password'}
              required
            />
            {setupRequired ? <span className="field-hint">At least 8 characters.</span> : null}
          </div>
          {error ? (
            <p className="field-error" role="alert">
              {error.message}
            </p>
          ) : null}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Please wait…' : setupRequired ? 'Create account' : 'Sign in'}
          </button>
        </form>
        <p className="auth-foot">
          Forgot your password? Ask another HR admin to reset it in {certify ? 'APG Onboard → Settings' : 'Settings'}.
        </p>
      </div>
    </div>
  );
}
