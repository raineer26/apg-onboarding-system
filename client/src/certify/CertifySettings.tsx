import { ExternalLink, PenTool, Plus, Save, Trash2, Users, X } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { type CertifySettings, MAX_SIGNATORIES, type SignatoryPreset, isCustomSignatoryKey } from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { appUrl } from '../apps.ts';
import { HelpTip } from '../components/HelpTip.tsx';
import { BackupPanel } from '../pages/BackupPanel.tsx';
import { backFromSettings, LargerTextSetting, LoadFailed, Shell, useLoad } from '../components/ui.tsx';
import { useSession } from '../session.tsx';
import { useToast } from '../toasts.tsx';
import { useConfirm } from '../components/Dialog.tsx';
import { useLeaveGuard } from '../components/LeaveGuard.tsx';

type FieldError = { message: string; field?: string } | null;

/** A signatory's signature picture: shown small, with upload and remove. Saved at once (not with "Save changes"). */
function SignaturePicture({
  signatory,
  saved,
  canEdit,
  onSettings,
}: {
  signatory: SignatoryPreset;
  saved: boolean;
  canEdit: boolean;
  onSettings: (settings: CertifySettings) => void;
}) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [confirmElement, confirm] = useConfirm();
  const label = signatory.name || signatory.role || 'this signatory';

  async function upload(file: File) {
    setBusy(true);
    const form = new FormData();
    form.append('file', file);
    try {
      const data = await api<{ settings: CertifySettings }>(`/signatories/${signatory.key}/signature`, { method: 'PUT', form });
      onSettings(data.settings);
      toast(`Signature saved for ${label}.`);
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const yes = await confirm({
      title: `Remove the signature of ${label}?`,
      message: <p style={{ color: 'var(--muted)' }}>Certificates issued from now on print without it until a new picture is uploaded. Certificates already issued keep theirs.</p>,
      confirmLabel: 'Remove signature',
    });
    if (!yes) return;
    setBusy(true);
    try {
      const data = await api<{ settings: CertifySettings }>(`/signatories/${signatory.key}/signature`, { method: 'DELETE' });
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
      {confirmElement}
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
          title={saved ? 'Upload a picture of their signature (PNG with a clear background works best)' : 'Save changes first'}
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

/** Certify's settings: what every certificate prints besides the person, and who signs. */
export function CertifySettingsPage() {
  const { user: me } = useSession();
  const isAdmin = me.role === 'admin';
  const toast = useToast();
  const load = useLoad((signal) => api<{ settings: CertifySettings }>('/settings', { signal }), [], 'certify-settings');
  const [values, setValues] = useState<CertifySettings | null>(null);
  const [saved, setSaved] = useState<CertifySettings | null>(null);
  const [error, setError] = useState<FieldError>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (load.result.state === 'ready') {
      setValues(load.result.data.settings);
      setSaved(load.result.data.settings);
    }
  }, [load.result]);

  const updateSignatory = (index: number, change: Partial<SignatoryPreset>) =>
    setValues((current) => (current ? { ...current, signatories: current.signatories.map((item, i) => (i === index ? { ...item, ...change } : item)) } : current));
  const addSignatory = () => {
    const key = `custom_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    setValues((current) => (current ? { ...current, signatories: [...current.signatories, { key, name: '', role: '' }] } : current));
    requestAnimationFrame(() => document.getElementById(`signatory-${key}-name`)?.focus());
  };
  const removeSignatory = (key: string) =>
    setValues((current) => (current ? { ...current, signatories: current.signatories.filter((item) => item.key !== key) } : current));
  const savedKeys = new Set(saved?.signatories.map((item) => item.key) ?? []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!values) return;
    setSaving(true);
    setError(null);
    try {
      const data = await api<{ settings: CertifySettings }>('/settings', { method: 'PUT', body: values });
      setValues(data.settings);
      setSaved(data.settings);
      toast('Settings saved.');
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiError ? err.field : undefined });
    } finally {
      setSaving(false);
    }
  }

  // "Save changes" shows only where something changed. Signature pictures save on their own.
  const changed = (pick: (settings: CertifySettings) => unknown) =>
    Boolean(isAdmin && values && saved && JSON.stringify(pick(values)) !== JSON.stringify(pick(saved)));
  const detailsChanged = changed((settings) => [settings.companyName, settings.companyAddress]);
  const signatoriesChanged = changed((settings) => settings.signatories.map((item) => [item.key, item.name, item.role]));
  const dirty = detailsChanged || signatoriesChanged;
  const leaveGuard = useLeaveGuard(dirty);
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

  const textField = (name: 'companyName' | 'companyAddress', label: string, hint?: string) => (
    <div className="field">
      <label htmlFor={`setting-${name}`}>{label}</label>
      <input
        id={`setting-${name}`}
        form="settings-form"
        className="input"
        value={values![name]}
        aria-invalid={error?.field === name}
        onChange={(event) => setValues((current) => (current ? { ...current, [name]: event.target.value } : current))}
      />
      {error?.field === name ? (
        <span className="field-error" role="alert">
          {error.message}
        </span>
      ) : hint ? (
        <span className="field-hint">{hint}</span>
      ) : null}
    </div>
  );

  return (
    <Shell
      back={backFromSettings('/', 'Back to Certificates')}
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
      <div className="settings-grid">
        <div>
          {load.result.state === 'failed' ? <LoadFailed error={load.result.error} onRetry={load.reload} /> : null}
          {values ? (
            <form id="settings-form" onSubmit={save} noValidate>
              <fieldset className="plain-fieldset" disabled={!isAdmin}>
                <section className="panel" aria-labelledby="signatory-settings">
                  <div className="panel-head">
                    <h2 id="signatory-settings">
                      Signatories
                      <HelpTip label="About signatories">Who can sign certificates. Each certificate ticks which of them appear (up to four).</HelpTip>
                    </h2>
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
                            saved={savedKeys.has(signatory.key)}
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
                    <button type="button" className="btn btn-outline btn-small" onClick={addSignatory} disabled={values.signatories.length >= MAX_SIGNATORIES}>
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
          ) : load.result.state === 'loading' ? (
            <div className="panel" aria-busy="true" style={{ minHeight: 200 }} />
          ) : null}
        </div>

        <div>
          {values ? (
            <fieldset className="plain-fieldset" disabled={!isAdmin}>
              <section className="panel" aria-labelledby="cert-settings">
                <div className="panel-head">
                  <h2 id="cert-settings">Certificate details</h2>
                  <span className="panel-meta">Filled into every new certificate</span>
                </div>
                <div className="form-grid cols-2">
                  <div style={{ gridColumn: '1 / -1' }}>{textField('companyName', 'Company name')}</div>
                  <div style={{ gridColumn: '1 / -1' }}>{textField('companyAddress', 'Office address', 'Printed in "Given this … day of …, at …".')}</div>
                </div>
                {saveBar(detailsChanged)}
              </section>
            </fieldset>
          ) : null}
          <section className="panel" aria-labelledby="linked-heading">
            <div className="panel-head">
              <h2 id="linked-heading">
                Interns and accounts
                <HelpTip label="About APG Onboard">
                  Certify reads interns' names, schools, hours and dates from APG Onboard, and files each Certificate of Completion on
                  the intern's record there.
                </HelpTip>
              </h2>
            </div>
            <p className="panel-text">
              Interns' details and HR accounts are kept in APG Onboard. Change them there; Certify shows the change at once.
            </p>
            <div className="panel-links">
              <a className="btn btn-outline btn-small" href={appUrl('onboard', '/')}>
                <ExternalLink aria-hidden />
                Interns in Onboard
              </a>
              <a className="btn btn-outline btn-small" href={appUrl('onboard', '/settings')}>
                <Users aria-hidden />
                HR accounts
              </a>
            </div>
          </section>
          <LargerTextSetting />
        </div>
      </div>

      {isAdmin ? (
        <section className="settings-wide" aria-label="Backups">
          <p className="settings-group-label">Backups</p>
          <BackupPanel holds="certificates, issued awards and custom certificates, signatories and signature pictures (Onboard backs up its own data)" />
        </section>
      ) : null}
    </Shell>
  );
}
