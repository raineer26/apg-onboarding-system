import { History, KeyRound, PenTool, Plus, Save, ShieldCheck, Trash2, UserPlus, X } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  type AppSettings,
  HR_ROLES,
  type HrRole,
  type HrUser,
  MAX_SIGNATORIES,
  SETTINGS_LABELS,
  type SignatoryPreset,
  isCustomSignatoryKey,
} from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { ConfirmDialog, Dialog } from '../components/Dialog.tsx';
import { HelpTip } from '../components/HelpTip.tsx';
import { LoadFailed, Shell, formatTimestamp, useLoad } from '../components/ui.tsx';
import { Link } from '../router.tsx';
import { useSession } from '../session.tsx';
import { AttendanceImportPanel } from './AttendanceImportPanel.tsx';
import { BackupPanel } from './BackupPanel.tsx';
import { useToast } from '../toasts.tsx';

type FieldError = { message: string; field?: string } | null;
type TextSetting = 'companyName' | 'companyAddress' | 'linkBaseUrl';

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

/** A signatory's signature picture: shown small, with upload and remove. Saved at once (not with "Save settings"). */
function SignaturePicture({
  signatory,
  saved,
  canEdit,
  onSettings,
}: {
  signatory: SignatoryPreset;
  saved: boolean;
  canEdit: boolean;
  onSettings: (settings: AppSettings) => void;
}) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const label = signatory.name || signatory.role || 'this signatory';

  async function upload(file: File) {
    setBusy(true);
    const form = new FormData();
    form.append('file', file);
    try {
      const data = await api<{ settings: AppSettings }>(`/signatories/${signatory.key}/signature`, { method: 'PUT', form });
      onSettings(data.settings);
      toast(`Signature saved for ${label}.`);
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      const data = await api<{ settings: AppSettings }>(`/signatories/${signatory.key}/signature`, { method: 'DELETE' });
      onSettings(data.settings);
      toast(`Signature removed for ${label}.`);
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="signature-picture">
      {signatory.signatureId ? (
        <>
          <img src={`/api/signatories/${signatory.key}/signature?v=${signatory.signatureId}`} alt={`Signature of ${label}`} />
          {canEdit ? (
            <button type="button" className="icon-btn" title="Remove the signature" aria-label={`Remove the signature of ${label}`} onClick={() => void remove()} disabled={busy}>
              <X />
            </button>
          ) : null}
        </>
      ) : canEdit ? (
        <button
          type="button"
          className="btn btn-text btn-small"
          onClick={() => inputRef.current?.click()}
          disabled={busy || !saved}
          title={saved ? 'Upload a picture of their signature (PNG with a clear background works best)' : 'Save settings first'}
        >
          <PenTool aria-hidden />
          {busy ? 'Uploading…' : 'Signature'}
        </button>
      ) : (
        <span className="field-hint">No signature</span>
      )}
      <input
        ref={inputRef}
        type="file"
        hidden
        accept="image/png,image/jpeg"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void upload(file);
        }}
      />
    </div>
  );
}

function AccountDialog({ user, onClose, onSaved }: { user?: HrUser; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<HrRole>('staff');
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
        await api('/users', { method: 'POST', body: { name, email, password, role } });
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
            <fieldset className="role-choice">
              <legend>What they can do</legend>
              {HR_ROLES.map((option) => (
                <label key={option.value} className={`role-option${role === option.value ? ' is-selected' : ''}`}>
                  <input type="radio" name="account-role" value={option.value} checked={role === option.value} onChange={() => setRole(option.value)} />
                  <span>
                    <strong>{option.label}</strong>
                    <span>{option.hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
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
  const isAdmin = me.role === 'admin';
  const toast = useToast();
  const settingsLoad = useLoad((signal) => api<{ settings: AppSettings; lanAddresses: string[] }>('/settings', { signal }), [], 'settings');
  const usersLoad = useLoad((signal) => api<HrUser[]>('/users', { signal }), [], 'users');
  const [values, setValues] = useState<AppSettings | null>(null);
  const [error, setError] = useState<FieldError>(null);
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState<{ kind: 'add' } | { kind: 'reset'; user: HrUser } | { kind: 'toggle'; user: HrUser } | { kind: 'password' } | null>(null);

  useEffect(() => {
    if (settingsLoad.result.state === 'ready') setValues(settingsLoad.result.data.settings);
  }, [settingsLoad.result]);

  const update = (name: TextSetting, value: string) => setValues((current) => (current ? { ...current, [name]: value } : current));
  const updateSignatory = (index: number, change: Partial<SignatoryPreset>) =>
    setValues((current) =>
      current ? { ...current, signatories: current.signatories.map((item, i) => (i === index ? { ...item, ...change } : item)) } : current,
    );
  const addSignatory = () => {
    const key = `custom_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    setValues((current) => (current ? { ...current, signatories: [...current.signatories, { key, name: '', role: '' }] } : current));
    requestAnimationFrame(() => document.getElementById(`signatory-${key}-name`)?.focus());
  };
  const savedSignatoryKeys = new Set(settingsLoad.result.state === 'ready' ? settingsLoad.result.data.settings.signatories.map((item) => item.key) : []);
  const removeSignatory = (key: string) =>
    setValues((current) => (current ? { ...current, signatories: current.signatories.filter((item) => item.key !== key) } : current));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!values) return;
    setSaving(true);
    setError(null);
    try {
      const data = await api<{ settings: AppSettings }>('/settings', { method: 'PUT', body: values });
      setValues(data.settings);
      setSaved(data.settings);
      setSettings(data.settings);
      toast('Settings saved.');
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiError ? err.field : undefined });
    } finally {
      setSaving(false);
    }
  }

  const lanAddresses = settingsLoad.result.state === 'ready' ? settingsLoad.result.data.lanAddresses : [];

  // What is saved, to show "Save changes" only where something was changed. Signature pictures save on their own.
  const comparable = (settings: AppSettings) =>
    JSON.stringify({ ...settings, signatories: settings.signatories.map((item) => ({ key: item.key, name: item.name, role: item.role })) });
  const [saved, setSaved] = useState<AppSettings | null>(null);
  useEffect(() => {
    if (settingsLoad.result.state === 'ready') setSaved(settingsLoad.result.data.settings);
  }, [settingsLoad.result]);
  const changed = (pick: (settings: AppSettings) => unknown) =>
    Boolean(isAdmin && values && saved && JSON.stringify(pick(values)) !== JSON.stringify(pick(saved)));
  const dirty = Boolean(isAdmin && values && saved && comparable(values) !== comparable(saved));
  const detailsChanged = changed((settings) => [settings.companyName, settings.companyAddress]);
  const signatoriesChanged = changed((settings) => settings.signatories.map((item) => [item.key, item.name, item.role]));
  const linkChanged = changed((settings) => settings.linkBaseUrl);
  const saveBar = (show: boolean) =>
    show ? (
      <div className="panel-save">
        <span>Not saved yet</span>
        <button type="submit" form="settings-form" className="btn btn-primary btn-small" disabled={saving}>
          <Save aria-hidden />
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    ) : null;

  return (
    <Shell
      title="Settings"
      toolbar={
        dirty ? (
          <button type="submit" form="settings-form" className="btn btn-primary" disabled={saving}>
            <Save aria-hidden />
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        ) : null
      }
      toolbarNote={isAdmin ? (dirty ? 'You have changes that are not saved yet.' : null) : 'You can look at the settings. Only an admin can change them.'}
    >
      <div className="settings-grid">
        <div>
          {settingsLoad.result.state === 'failed' ? <LoadFailed error={settingsLoad.result.error} onRetry={settingsLoad.reload} /> : null}
          {values ? (
            <form id="settings-form" onSubmit={save} noValidate>
              <fieldset className="plain-fieldset" disabled={!isAdmin}>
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
                </div>
                {saveBar(detailsChanged)}
              </section>
              <section className="panel" aria-labelledby="signatory-settings">
                <div className="panel-head">
                  <div>
                    <h2 id="signatory-settings">
                      Signatories
                      <HelpTip label="About signatories">Who can sign certificates. Each certificate ticks which of them appear (up to four).</HelpTip>
                    </h2>
                  </div>
                </div>
                <div className="signatory-settings">
                  {values.signatories.map((signatory, index) => {
                    const added = isCustomSignatoryKey(signatory.key);
                    return (
                      <div key={signatory.key} className="signatory-setting">
                        <div className="field">
                          <label htmlFor={`signatory-${signatory.key}-name`} className={index ? 'visually-hidden' : undefined}>
                            Name
                          </label>
                          <input
                            id={`signatory-${signatory.key}-name`}
                            form="settings-form"
                            className="input"
                            value={signatory.name}
                            placeholder="e.g. MS. JUANA DELA CRUZ"
                            onChange={(event) => updateSignatory(index, { name: event.target.value })}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor={`signatory-${signatory.key}-role`} className={index ? 'visually-hidden' : undefined}>
                            Role
                          </label>
                          <input
                            id={`signatory-${signatory.key}-role`}
                            form="settings-form"
                            className="input"
                            value={signatory.role}
                            placeholder={added ? 'e.g. Operations Manager' : undefined}
                            onChange={(event) => updateSignatory(index, { role: event.target.value })}
                          />
                        </div>
                        <SignaturePicture
                          signatory={signatory}
                          saved={savedSignatoryKeys.has(signatory.key)}
                          canEdit={isAdmin}
                          onSettings={(next) =>
                            setValues((current) =>
                              current
                                ? {
                                    ...current,
                                    // Only the picture changes; any unsaved typing in the rows stays.
                                    signatories: current.signatories.map((item) => ({
                                      ...item,
                                      signatureId: next.signatories.find((entry) => entry.key === item.key)?.signatureId ?? null,
                                    })),
                                  }
                                : current,
                            )
                          }
                        />
                        {added ? (
                          <button
                            type="button"
                            className="icon-btn is-danger signatory-remove"
                            aria-label={`Remove ${signatory.name || 'this signatory'}`}
                            title="Remove"
                            onClick={() => removeSignatory(signatory.key)}
                          >
                            <Trash2 aria-hidden />
                          </button>
                        ) : (
                          <span className="signatory-remove" aria-hidden />
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="signatory-add">
                  <button
                    type="button"
                    className="btn btn-outline btn-small"
                    onClick={addSignatory}
                    disabled={values.signatories.length >= MAX_SIGNATORIES}
                  >
                    <Plus aria-hidden />
                    Add signatory
                  </button>
                  <span className="field-hint">
                    {values.signatories.length >= MAX_SIGNATORIES
                      ? `The list is full (${MAX_SIGNATORIES}).`
                      : 'Added people appear, unticked, in every certificate. Press Save changes to keep new names and roles; signature pictures save at once.'}
                  </span>
                </div>
                {saveBar(signatoriesChanged)}
              </section>
              </fieldset>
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
          <section className="panel" aria-labelledby="accounts-heading">
            <div className="panel-head">
              <div>
                <h2 id="accounts-heading">
                  HR accounts
                  <HelpTip label="About admin and staff accounts">Admins can do everything. Staff do the daily work but cannot delete records or change Settings.</HelpTip>
                </h2>
              </div>
              {isAdmin ? (
                <button type="button" className="btn btn-outline btn-small" onClick={() => setDialog({ kind: 'add' })}>
                  <UserPlus aria-hidden />
                  Add account
                </button>
              ) : null}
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
                        <span className={`role-badge is-${user.role}`}>
                          {user.role === 'admin' ? <ShieldCheck aria-hidden /> : null}
                          {user.role === 'admin' ? 'Admin' : 'Staff'}
                        </span>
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
                      ) : isAdmin ? (
                        <>
                          <label className="visually-hidden" htmlFor={`role-${user.id}`}>
                            {user.name}'s role
                          </label>
                          <select
                            id={`role-${user.id}`}
                            className="select select-small"
                            value={user.role}
                            onChange={async (event) => {
                              try {
                                await api(`/users/${user.id}`, { method: 'PATCH', body: { role: event.target.value } });
                                toast(`${user.name} is now ${event.target.value === 'admin' ? 'an Admin' : 'Staff'}.`);
                              } catch (err) {
                                toast(errorMessage(err), 'error');
                              }
                              usersLoad.reload();
                            }}
                          >
                            <option value="admin">Admin</option>
                            <option value="staff">Staff</option>
                          </select>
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
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
          <section className="panel" aria-labelledby="activity-heading">
            <div className="panel-head">
              <div>
                <h2 id="activity-heading">
                  Activity log
                  <HelpTip label="About the activity log">Who added, ticked, uploaded or changed what, across all records.</HelpTip>
                </h2>
              </div>
              <Link to="/activity" className="btn btn-outline btn-small">
                <History aria-hidden />
                Open the log
              </Link>
            </div>
          </section>
          <p className="settings-group-label">IT setup</p>
          {values ? (
            <fieldset className="plain-fieldset" disabled={!isAdmin}>
            <section className="panel" aria-labelledby="link-settings">
              <div className="panel-head">
                <h2 id="link-settings">Intern link address</h2>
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
              {saveBar(linkChanged)}
            </section>
            </fieldset>
          ) : null}
        </div>
      </div>

      {isAdmin ? (
        <section className="settings-wide" aria-label="Backups">
          <p className="settings-group-label">Backups and data</p>
          <BackupPanel />
          <AttendanceImportPanel />
        </section>
      ) : null}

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
