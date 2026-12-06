import { Award, History, KeyRound, Plus, Save, ShieldCheck, UserPlus } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { type ActivityLogPage, type AppSettings, HR_ROLES, type HrRole, type HrUser, MAX_REVIEW_PLACES, REVIEWS_OPEN_PERCENT, SETTINGS_LABELS } from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { appUrl } from '../apps.ts';
import { ConfirmDialog, Dialog } from '../components/Dialog.tsx';
import { HelpTip } from '../components/HelpTip.tsx';
import { Pager, usePaging } from '../components/Pager.tsx';
import { backFromSettings, formatTimestamp, LargerTextSetting, LoadFailed, Shell, useLoad } from '../components/ui.tsx';
import { Link } from '../router.tsx';
import { useLeaveGuard } from '../components/LeaveGuard.tsx';
import { useSession } from '../session.tsx';
import { AttendanceImportPanel } from './AttendanceImportPanel.tsx';
import { SheetImportPanel } from './SheetImportPanel.tsx';
import { BackupPanel } from './BackupPanel.tsx';
import { useToast } from '../toasts.tsx';

type FieldError = { message: string; field?: string } | null;
type TextSetting = 'companyName' | 'companyAddress' | 'linkBaseUrl' | 'hrContact';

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
      dirty={!busy && (password !== '' || (!user && (name.trim() !== '' || email.trim() !== '')))}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy} data-dismiss>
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
      dirty={!busy && (current !== '' || next !== '')}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy} data-dismiss>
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
  const latest = useLoad((signal) => api<ActivityLogPage>('/activity?size=3', { signal }), [], 'latest-activity');
  const accounts = usePaging(usersLoad.result.state === 'ready' ? usersLoad.result.data : [], null, 'accounts');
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

  // What is saved, to show "Save changes" only where something was changed.
  const comparable = (settings: AppSettings) =>
    JSON.stringify([settings.companyName, settings.hrContact, settings.linkBaseUrl, settings.scansFromBatch, settings.reviewsRequired, settings.reviewPlaces]);
  const [saved, setSaved] = useState<AppSettings | null>(null);
  useEffect(() => {
    if (settingsLoad.result.state === 'ready') setSaved(settingsLoad.result.data.settings);
  }, [settingsLoad.result]);
  const changed = (pick: (settings: AppSettings) => unknown) =>
    Boolean(isAdmin && values && saved && JSON.stringify(pick(values)) !== JSON.stringify(pick(saved)));
  const dirty = Boolean(isAdmin && values && saved && comparable(values) !== comparable(saved));
  const leaveGuard = useLeaveGuard(dirty);
  const detailsChanged = changed((settings) => [settings.companyName, settings.hrContact]);
  const linkChanged = changed((settings) => settings.linkBaseUrl);
  const scansChanged = changed((settings) => settings.scansFromBatch);
  const reviewsChanged = changed((settings) => [settings.reviewsRequired, settings.reviewPlaces]);
  // One place to review: change its name or link, or take it off the list.
  const setPlace = (index: number, change: { name?: string; url?: string } | null) =>
    setValues((current) =>
      current
        ? { ...current, reviewPlaces: change ? current.reviewPlaces.map((place, at) => (at === index ? { ...place, ...change } : place)) : current.reviewPlaces.filter((_, at) => at !== index) }
        : current,
    );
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
      back={backFromSettings('/', 'Back to Interns')}
      overlay={leaveGuard}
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
      <form id="settings-form" onSubmit={save} noValidate />
      <div className="settings-grid">
        <div>
          <section className="panel paged-panel" aria-labelledby="accounts-heading" data-paged>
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
                {accounts.rows.map((user) => (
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
            <Pager paging={accounts} noun="accounts" />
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
            {latest.result.state === 'ready' && latest.result.data.entries.length ? (
              <ul className="latest-activity">
                {latest.result.data.entries.slice(0, 3).map((entry) => (
                  <li key={entry.id}>
                    <span className="latest-activity-when tabular">{formatTimestamp(entry.createdAt)}</span>
                    <span>
                      <strong>{entry.actor}</strong> {entry.action.charAt(0).toLowerCase() + entry.action.slice(1)}
                      {entry.internName ? <span className="latest-activity-who"> · {entry.internName}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
          <section className="panel panel-row" aria-labelledby="certify-heading">
            <div>
              <h2 id="certify-heading">Certificates</h2>
              <p className="panel-text">Signatories, signature pictures and certificate details are in APG Certify.</p>
            </div>
            <a className="btn btn-outline btn-small" href={appUrl('certify', '/settings')}>
              <Award aria-hidden />
              Certify settings
            </a>
          </section>
          {/* Display: for everyone, admins or not, since it only changes this computer. */}
          <LargerTextSetting />
        </div>

        <div>
          {settingsLoad.result.state === 'failed' ? <LoadFailed error={settingsLoad.result.error} onRetry={settingsLoad.reload} /> : null}
          {values ? (
            <fieldset className="plain-fieldset" disabled={!isAdmin}>
              <section className="panel" aria-labelledby="company-settings">
                <div className="panel-head">
                  <h2 id="company-settings">Company</h2>
                  <span className="panel-meta">On intern links and print sheets</span>
                </div>
                <SettingsInput name="companyName" values={values} error={error} onChange={update} />
                <SettingsInput
                  name="hrContact"
                  values={values}
                  error={error}
                  onChange={update}
                  placeholder="e.g. HR office, mobile number or email"
                  hint="Shown to an intern whose link has expired, so they know whom to ask for a new one."
                />
                {saveBar(detailsChanged)}
              </section>
              <section className="panel" aria-labelledby="requirement-settings">
                <div className="panel-head">
                  <h2 id="requirement-settings">Requirements</h2>
                </div>
                <div className="field">
                  <label htmlFor="setting-scansFromBatch">{SETTINGS_LABELS.scansFromBatch}</label>
                  <input
                    id="setting-scansFromBatch"
                    form="settings-form"
                    className="input input-batch tabular"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    placeholder="Every batch"
                    value={values.scansFromBatch ?? ''}
                    aria-invalid={error?.field === 'scansFromBatch'}
                    onChange={(event) =>
                      setValues((current) => (current ? { ...current, scansFromBatch: event.target.value ? Number(event.target.value) : null } : current))
                    }
                  />
                  {error?.field === 'scansFromBatch' ? (
                    <span className="field-error" role="alert">
                      {error.message}
                    </span>
                  ) : (
                    <span className="field-hint">
                      Earlier batches handed in physical copies only, so their checklists ask for the physical copy alone. Leave
                      empty to ask every batch for scanned copies.
                    </span>
                  )}
                </div>
                {saveBar(scansChanged)}
              </section>
              <section className="panel" aria-labelledby="review-settings">
                <div className="panel-head">
                  <h2 id="review-settings">Before the Certificate of Completion</h2>
                  <span className="panel-meta">Google reviews</span>
                </div>
                <label className="check">
                  <input
                    type="checkbox"
                    form="settings-form"
                    checked={values.reviewsRequired}
                    onChange={(event) => setValues((current) => (current ? { ...current, reviewsRequired: event.target.checked } : current))}
                  />
                  <span>Interns review these places on Google Maps first</span>
                </label>
                <p className="field-hint review-settings-hint">
                  While this is on, a Certificate of Completion cannot be issued or uploaded, and an internship cannot be marked Completed, until HR has verified (or an admin
                  has waived) the intern's review of each place. The step opens on the intern's link at {REVIEWS_OPEN_PERCENT}% of their hours. Interns who already have a
                  certificate, and past interns, are not asked.
                </p>
                <div className="review-places" role="group" aria-label={SETTINGS_LABELS.reviewPlaces}>
                  {values.reviewPlaces.map((place, index) => (
                    <div className="review-place" key={place.id || index}>
                      <div className="field">
                        <label htmlFor={`review-place-name-${index}`}>Place {index + 1}</label>
                        <input
                          id={`review-place-name-${index}`}
                          form="settings-form"
                          className="input"
                          value={place.name}
                          maxLength={120}
                          placeholder="Name, as on Google Maps"
                          onChange={(event) => setPlace(index, { name: event.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label htmlFor={`review-place-url-${index}`}>Its Google Maps link</label>
                        <input
                          id={`review-place-url-${index}`}
                          form="settings-form"
                          className="input"
                          value={place.url}
                          inputMode="url"
                          placeholder="https://maps.app.goo.gl/…"
                          onChange={(event) => setPlace(index, { url: event.target.value })}
                        />
                      </div>
                      <button type="button" className="btn btn-text btn-small" onClick={() => setPlace(index, null)} aria-label={`Remove ${place.name || `place ${index + 1}`}`}>
                        Remove
                      </button>
                    </div>
                  ))}
                  {values.reviewPlaces.length === 0 ? <p className="field-hint">No places listed, so no reviews are asked for.</p> : null}
                </div>
                {error?.field === 'reviewPlaces' || error?.field === 'reviewsRequired' ? (
                  <span className="field-error" role="alert">
                    {error.message}
                  </span>
                ) : null}
                {values.reviewPlaces.length < MAX_REVIEW_PLACES ? (
                  <div>
                    <button
                      type="button"
                      className="btn btn-outline btn-small"
                      onClick={() => setValues((current) => (current ? { ...current, reviewPlaces: [...current.reviewPlaces, { id: '', name: '', url: '' }] } : current))}
                    >
                      <Plus aria-hidden />
                      Add a place
                    </button>
                  </div>
                ) : null}
                {saveBar(reviewsChanged)}
              </section>
              <p className="settings-group-label">IT setup</p>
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
          ) : settingsLoad.result.state === 'loading' ? (
            <div className="panel" aria-busy="true" style={{ minHeight: 200 }} />
          ) : null}
          {error && !error.field ? (
            <p className="field-error" role="alert" style={{ marginTop: 10 }}>
              {error.message}
            </p>
          ) : null}
        </div>
      </div>

      {isAdmin ? (
        <section className="settings-wide" aria-label="Backups">
          <p className="settings-group-label">Backups and data</p>
          <BackupPanel />
          <AttendanceImportPanel />
          <SheetImportPanel />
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
