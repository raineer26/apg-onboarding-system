import { KeyRound, Save, UserPlus } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { type AppSettings, type HrUser, SETTINGS_LABELS } from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { ConfirmDialog, Dialog } from '../components/Dialog.tsx';
import { LoadFailed, Shell, formatTimestamp, useLoad } from '../components/ui.tsx';
import { useSession } from '../session.tsx';
import { useToast } from '../toasts.tsx';

type FieldError = { message: string; field?: string } | null;
type TextSetting = 'companyName' | 'companyAddress' | 'linkBaseUrl' | 'certificatePrefix';

function SettingsInput({
  name,
  values,
  error,
  onChange,
  hint,
  placeholder,
}: {
  name: TextSetting;
  values: AppSettings;
  error: FieldError;
  onChange: (name: TextSetting, value: string) => void;
  hint?: string;
  placeholder?: string;
}) {
  const id = `setting-${name}`;
  const invalid = error?.field === name;
  return (
    <div className="field">
      <label htmlFor={id}>{SETTINGS_LABELS[name]}</label>
      <input
        id={id}
        form="settings-form"
        className="input"
        value={values[name]}
        placeholder={placeholder}
        aria-invalid={invalid}
        onChange={(event) => onChange(name, event.target.value)}
      />
      {invalid ? (
        <span className="field-error" role="alert">
          {error!.message}
        </span>
      ) : hint ? (
        <span className="field-hint">{hint}</span>
      ) : null}
    </div>
  );
}

function AccountDialog({ user, onClose, onSaved }: { user?: HrUser; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<FieldError>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (user) {
        await api(`/users/${user.id}`, { method: 'PATCH', body: { password } });
        toast(`New password set for ${user.name}. Their other sessions were signed out.`);
      } else {
        await api('/users', { method: 'POST', body: { name, email, password } });
        toast(`${name} can now sign in.`);
      }
      onSaved();
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiError ? err.field : undefined });
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={user ? 'Reset password' : 'Add HR account'}
      description={user ? `${user.name} · ${user.email}` : 'Only add HR staff who manage intern records.'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="account-form" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : user ? 'Set password' : 'Add account'}
          </button>
        </>
      }
    >
      <form id="account-form" onSubmit={submit} noValidate style={{ display: 'grid', gap: 12 }}>
        {!user ? (
          <>
            <div className="field">
              <label htmlFor="account-name">Name</label>
              <input id="account-name" className="input" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={error?.field === 'name'} />
            </div>
            <div className="field">
              <label htmlFor="account-email">Work email</label>
              <input id="account-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={error?.field === 'email'} />
            </div>
          </>
        ) : null}
        <div className="field">
          <label htmlFor="account-password">{user ? 'New password' : 'Temporary password'}</label>
          <input
            id="account-password"
            className="input"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={error?.field === 'password'}
          />
          <span className="field-hint">At least 8 characters. Share it privately; they can change it after signing in.</span>
        </div>
        {error ? (
          <p className="field-error" role="alert">
            {error.message}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<FieldError>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title="Change my password"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="password-form" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Change password'}
          </button>
        </>
      }
    >
      <form
        id="password-form"
        noValidate
        style={{ display: 'grid', gap: 12 }}
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api('/auth/password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
            toast('Password changed.');
            onClose();
          } catch (err) {
            setError({ message: errorMessage(err), field: err instanceof ApiError ? err.field : undefined });
            setBusy(false);
          }
        }}
      >
        <div className="field">
          <label htmlFor="current-password">Current password</label>
          <input id="current-password" className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} aria-invalid={error?.field === 'currentPassword'} />
        </div>
        <div className="field">
          <label htmlFor="new-password">New password</label>
          <input id="new-password" className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} aria-invalid={error?.field === 'password'} />
          <span className="field-hint">At least 8 characters.</span>
        </div>
        {error ? (
          <p className="field-error" role="alert">
            {error.message}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

export function SettingsPage() {
  const { user: me, setSettings } = useSession();
  const toast = useToast();
  const settingsLoad = useLoad((signal) => api<{ settings: AppSettings; lanAddresses: string[] }>('/settings', { signal }), []);
  const usersLoad = useLoad((signal) => api<HrUser[]>('/users', { signal }), []);
  const [values, setValues] = useState<AppSettings | null>(null);
  const [error, setError] = useState<FieldError>(null);
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState<{ kind: 'add' } | { kind: 'reset'; user: HrUser } | { kind: 'toggle'; user: HrUser } | { kind: 'password' } | null>(null);

  useEffect(() => {
    if (settingsLoad.result.state === 'ready') setValues(settingsLoad.result.data.settings);
  }, [settingsLoad.result]);

  const update = (name: TextSetting, value: string) => setValues((current) => (current ? { ...current, [name]: value } : current));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!values) return;
    setSaving(true);
    setError(null);
    try {
      const data = await api<{ settings: AppSettings }>('/settings', { method: 'PUT', body: values });
      setValues(data.settings);
      setSettings(data.settings);
      toast('Settings saved.');
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiError ? err.field : undefined });
    } finally {
      setSaving(false);
    }
  }

  const lanAddresses = settingsLoad.result.state === 'ready' ? settingsLoad.result.data.lanAddresses : [];

  return (
    <Shell
      kicker="Settings"
      title="Settings"
      description="Certificate details and signatories, the intern link address, and HR accounts."
      toolbar={
        <button type="submit" form="settings-form" className="btn btn-primary" disabled={!values || saving}>
          <Save aria-hidden />
          {saving ? 'Saving…' : 'Save settings'}
        </button>
      }
    >
      <div className="settings-grid">
        <div>
          {settingsLoad.result.state === 'failed' ? <LoadFailed error={settingsLoad.result.error} onRetry={settingsLoad.reload} /> : null}
          {values ? (
            <form id="settings-form" onSubmit={save} noValidate>
              <section className="panel" aria-labelledby="cert-settings">
                <div className="panel-head">
                  <h2 id="cert-settings">Certificate details</h2>
                  <span className="panel-meta">Filled into every new certificate</span>
                </div>
                <div className="form-grid cols-2">
                  <div style={{ gridColumn: '1 / -1' }}>
                    <SettingsInput name="companyName" values={values} error={error} onChange={update} />
                  </div>
                  <div style={{ gridColumn: '1 / -1' }}>
                    <SettingsInput
                      name="companyAddress"
                      values={values}
                      error={error}
                      onChange={update}
                      hint='Printed in "Given this … day of …, at …".'
                    />
                  </div>
                  <SettingsInput name="certificatePrefix" values={values} error={error} onChange={update} hint={`Numbers look like ${values.certificatePrefix || 'APG'} - ${new Date().getFullYear()} - 001`} />
                  <div className="field">
                    <label htmlFor="setting-nextCertificateNumber">{SETTINGS_LABELS.nextCertificateNumber}</label>
                    <input
                      id="setting-nextCertificateNumber"
                      form="settings-form"
                      className="input"
                      type="number"
                      min={1}
                      value={values.nextCertificateNumber}
                      aria-invalid={error?.field === 'nextCertificateNumber'}
                      onChange={(event) => setValues((current) => (current ? { ...current, nextCertificateNumber: Number(event.target.value) } : current))}
                    />
                    {error?.field === 'nextCertificateNumber' ? (
                      <span className="field-error" role="alert">
                        {error.message}
                      </span>
                    ) : (
                      <span className="field-hint">The next new certificate gets this number.</span>
                    )}
                  </div>
                </div>
              </section>
              <section className="panel" aria-labelledby="signatory-settings">
                <div className="panel-head">
                  <div>
                    <h2 id="signatory-settings">Signatories</h2>
                    <p className="panel-sub">Who can sign certificates. Each certificate ticks which of them appear.</p>
                  </div>
                </div>
                <div className="signatory-settings">
                  {values.signatories.map((signatory, index) => (
                    <div key={signatory.key} className="signatory-setting">
                      <div className="field">
                        <label htmlFor={`signatory-${signatory.key}-name`} className={index ? 'visually-hidden' : undefined}>Name</label>
                        <input
                          id={`signatory-${signatory.key}-name`}
                          form="settings-form"
                          className="input"
                          value={signatory.name}
                          placeholder="e.g. MS. JUANA DELA CRUZ"
                          onChange={(event) =>
                            setValues((current) =>
                              current
                                ? { ...current, signatories: current.signatories.map((item, i) => (i === index ? { ...item, name: event.target.value } : item)) }
                                : current,
                            )
                          }
                        />
                      </div>
                      <div className="field">
                        <label htmlFor={`signatory-${signatory.key}-role`} className={index ? 'visually-hidden' : undefined}>Role</label>
                        <input
                          id={`signatory-${signatory.key}-role`}
                          form="settings-form"
                          className="input"
                          value={signatory.role}
                          onChange={(event) =>
                            setValues((current) =>
                              current
                                ? { ...current, signatories: current.signatories.map((item, i) => (i === index ? { ...item, role: event.target.value } : item)) }
                                : current,
                            )
                          }
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
              {error && !error.field ? (
                <p className="field-error" role="alert" style={{ marginTop: 10 }}>
                  {error.message}
                </p>
              ) : null}
            </form>
          ) : settingsLoad.result.state === 'loading' ? (
            <div className="panel" aria-busy="true" style={{ minHeight: 200 }} />
          ) : null}
        </div>

        <div>
          {values ? (
            <section className="panel" aria-labelledby="link-settings">
              <div className="panel-head">
                <h2 id="link-settings">Intern submission links</h2>
              </div>
              <SettingsInput
                name="linkBaseUrl"
                values={values}
                error={error}
                onChange={update}
                placeholder={window.location.origin}
                hint="The address interns' devices use to reach this system. Leave empty to use the address in your browser."
              />
              {lanAddresses.length ? (
                <div className="suggestions">
                  <span className="field-hint">This computer on the office network:</span>
                  {lanAddresses.map((address) => (
                    <button key={address} type="button" className="btn btn-text btn-small" onClick={() => update('linkBaseUrl', address)}>
                      {address}
                    </button>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}
          <section className="panel" aria-labelledby="accounts-heading">
            <div className="panel-head">
              <h2 id="accounts-heading">HR accounts</h2>
              <button type="button" className="btn btn-outline btn-small" onClick={() => setDialog({ kind: 'add' })}>
                <UserPlus aria-hidden />
                Add account
              </button>
            </div>
            {usersLoad.result.state === 'failed' ? <LoadFailed error={usersLoad.result.error} onRetry={usersLoad.reload} /> : null}
            {usersLoad.result.state === 'ready' ? (
              <ul className="activity-list">
                {usersLoad.result.data.map((user) => (
                  <li key={user.id} className="account-row">
                    <span>
                      <span className="actor" style={{ color: 'var(--ink)' }}>
                        {user.name}
                        {user.id === me.id ? <span style={{ color: 'var(--quiet)', fontWeight: 500 }}> (you)</span> : null}
                      </span>
                      <span style={{ color: 'var(--muted)' }}>{user.email}</span>
                      <span style={{ display: 'block', color: 'var(--quiet)' }}>
                        {user.lastLoginAt ? `Last signed in ${formatTimestamp(user.lastLoginAt)}` : 'Never signed in'}
                      </span>
                    </span>
                    <span className="account-actions">
                      <span className={`status ${user.active ? 'is-success' : ''}`}>{user.active ? 'Active' : 'Turned off'}</span>
                      {user.id === me.id ? (
                        <button type="button" className="btn btn-text btn-small" onClick={() => setDialog({ kind: 'password' })}>
                          <KeyRound aria-hidden />
                          Change password
                        </button>
                      ) : (
                        <>
                          <button type="button" className="btn btn-text btn-small" onClick={() => setDialog({ kind: 'reset', user })}>
                            Reset password
                          </button>
                          <button
                            type="button"
                            className={`btn btn-small ${user.active ? 'btn-danger-text' : 'btn-text'}`}
                            onClick={() => setDialog({ kind: 'toggle', user })}
                          >
                            {user.active ? 'Turn off' : 'Turn on'}
                          </button>
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </div>
      </div>

      {dialog?.kind === 'add' || dialog?.kind === 'reset' ? (
        <AccountDialog
          user={dialog.kind === 'reset' ? dialog.user : undefined}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            usersLoad.reload();
          }}
        />
      ) : null}
      {dialog?.kind === 'password' ? <ChangePasswordDialog onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'toggle' ? (
        <ConfirmDialog
          title={dialog.user.active ? `Turn off ${dialog.user.name}'s account?` : `Turn on ${dialog.user.name}'s account?`}
          tone={dialog.user.active ? 'danger' : 'normal'}
          message={
            <p style={{ color: 'var(--muted)' }}>
              {dialog.user.active
                ? 'They are signed out and cannot sign in until an HR admin turns the account back on.'
                : 'They can sign in again with their current password.'}
            </p>
          }
          confirmLabel={dialog.user.active ? 'Turn off account' : 'Turn on account'}
          onConfirm={async () => {
            await api(`/users/${dialog.user.id}`, { method: 'PATCH', body: { active: !dialog.user.active } });
            toast(dialog.user.active ? 'Account turned off.' : 'Account turned on.');
            usersLoad.reload();
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </Shell>
  );
}
