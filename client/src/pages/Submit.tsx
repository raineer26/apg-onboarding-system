import { Camera, CircleCheck, Info, Upload } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  ACCEPT_ATTRIBUTE,
  ACCEPT_DESCRIPTION,
  GENDER_OPTIONS,
  type InternEditableField,
  MAX_UPLOAD_BYTES,
  PROFILE_FIELD_LABELS,
  REQUIREMENTS,
  type RequirementDefinition,
  type SubmissionView,
  formatDateLong,
} from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { Brand, formatTimestampDate } from '../components/ui.tsx';
import { useToast } from '../toasts.tsx';

const FIELDS: { key: InternEditableField; span?: 2 | 3; type?: string; autoComplete?: string; required?: boolean }[] = [
  { key: 'firstName', autoComplete: 'given-name', required: true },
  { key: 'middleName', autoComplete: 'additional-name' },
  { key: 'lastName', autoComplete: 'family-name', required: true },
  { key: 'suffix', autoComplete: 'honorific-suffix' },
  { key: 'email', type: 'email', autoComplete: 'email' },
  { key: 'phone', type: 'tel', autoComplete: 'tel', required: true },
  { key: 'gender', type: 'gender', autoComplete: 'off' },
  { key: 'address', span: 2, autoComplete: 'street-address' },
  { key: 'emergencyContactName', span: 2, autoComplete: 'off', required: true },
  { key: 'emergencyContactPhone', type: 'tel', autoComplete: 'off' },
  { key: 'school', span: 3, autoComplete: 'organization', required: true },
  { key: 'course', span: 3, autoComplete: 'off', required: true },
];

function RequirementUpload({
  token,
  def,
  item,
  onView,
}: {
  token: string;
  def: RequirementDefinition;
  item: SubmissionView['requirements'][number];
  onView: (view: SubmissionView) => void;
}) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [variant, setVariant] = useState(item.variant ?? def.variants?.[0]?.value ?? '');
  const [busy, setBusy] = useState(false);
  // Photos of a paper document, one per page, sent together as one PDF.
  const [pages, setPages] = useState<{ blob: Blob; url: string }[]>([]);
  const cameraRef = useRef<HTMLInputElement>(null);

  async function addPhotos(files: File[]) {
    for (const file of files) {
      try {
        const blob = await shrinkPhoto(file);
        setPages((current) => [...current, { blob, url: URL.createObjectURL(blob) }]);
      } catch {
        toast(`${file.name} could not be read as a photo.`, 'error');
      }
    }
  }

  function clearPages() {
    setPages((current) => {
      current.forEach((page) => URL.revokeObjectURL(page.url));
      return [];
    });
  }

  async function sendPages() {
    setBusy(true);
    const form = new FormData();
    pages.forEach((page, index) => form.append('photos', page.blob, `page-${index + 1}.jpg`));
    if (def.variants && variant) form.append('variant', variant);
    try {
      onView(await api<SubmissionView>(`/submit/${token}/requirements/${def.key}/photos`, { method: 'PUT', form, quiet401: true }));
      toast(`${def.label} sent to HR as one PDF (${pages.length} ${pages.length === 1 ? 'page' : 'pages'}).`);
      clearPages();
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File) {
    if (file.size > MAX_UPLOAD_BYTES) {
      toast(`${file.name} is larger than 15 MB. Scan it at a lower resolution and try again.`, 'error');
      return;
    }
    setBusy(true);
    const form = new FormData();
    form.append('file', file);
    if (def.variants && variant) form.append('variant', variant);
    try {
      onView(await api<SubmissionView>(`/submit/${token}/requirements/${def.key}/file`, { method: 'PUT', form, quiet401: true }));
      toast(`${def.label} sent to HR.`);
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  const sent = Boolean(item.fileName);
  return (
    <div className="submit-req">
      <div>
        <h3>{def.label}</h3>
        <p className="hint">
          {def.hint} {ACCEPT_DESCRIPTION[def.accepts]}, up to 15 MB.
        </p>
        <p style={{ marginTop: 4 }}>
          {sent ? (
            <span className="status is-success">
              Sent {item.uploadedAt ? formatTimestampDate(item.uploadedAt) : ''} · {item.fileName}
            </span>
          ) : (
            <span className="status">Not sent yet</span>
          )}
        </p>
      </div>
      <div className="req-side">
        {def.variants ? (
          <label>
            <span className="visually-hidden">Which clearance</span>
            <select className="select" value={variant} onChange={(event) => setVariant(event.target.value)}>
              {def.variants.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <button type="button" className="btn btn-outline" onClick={() => inputRef.current?.click()} disabled={busy}>
          <Upload aria-hidden />
          {busy ? 'Uploading…' : sent ? 'Send a new file' : 'Upload a file'}
        </button>
        <button type="button" className="btn btn-outline" onClick={() => cameraRef.current?.click()} disabled={busy}>
          <Camera aria-hidden />
          {pages.length ? 'Add a page' : 'Take photos'}
        </button>
        <input
          ref={cameraRef}
          type="file"
          hidden
          accept="image/*"
          capture="environment"
          multiple
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = '';
            if (files.length) void addPhotos(files);
          }}
        />
        <input
          ref={inputRef}
          type="file"
          hidden
          accept={ACCEPT_ATTRIBUTE[def.accepts]}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void upload(file);
          }}
        />
      </div>
      {pages.length ? (
        <div className="photo-pages">
          <p className="hint">
            {pages.length} {pages.length === 1 ? 'page' : 'pages'} ready. Take a photo of each page, then send them together.
          </p>
          <ol className="photo-thumbs">
            {pages.map((page, index) => (
              <li key={page.url}>
                <img src={page.url} alt={`Page ${index + 1}`} />
                <button
                  type="button"
                  className="photo-remove"
                  aria-label={`Remove page ${index + 1}`}
                  onClick={() =>
                    setPages((current) => {
                      URL.revokeObjectURL(current[index].url);
                      return current.filter((_, i) => i !== index);
                    })
                  }
                  disabled={busy}
                >
                  ×
                </button>
                <span>Page {index + 1}</span>
              </li>
            ))}
          </ol>
          <div className="photo-actions">
            <button type="button" className="btn btn-text" onClick={clearPages} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void sendPages()} disabled={busy}>
              {busy ? 'Sending…' : `Send as one PDF`}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Makes a phone photo smaller (longest side 1800px, JPEG) so it uploads quickly and fits in the PDF. */
async function shrinkPhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('empty'))), 'image/jpeg', 0.82),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The page an intern opens from their private link. Phones first. */
export function SubmitPage({ token }: { token: string }) {
  const toast = useToast();
  const [view, setView] = useState<SubmissionView | null>(null);
  const [failure, setFailure] = useState<{ status: number; message: string } | null>(null);
  const [values, setValues] = useState<Record<InternEditableField, string> | null>(null);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    document.title = 'Intern onboarding · Alpha Premier';
    api<SubmissionView>(`/submit/${token}`, { quiet401: true })
      .then((data) => {
        setView(data);
        setValues({ ...data.profile });
      })
      .catch((err) => setFailure({ status: err instanceof ApiError ? err.status : 0, message: errorMessage(err) }));
  }, [token]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!values) return;
    setSaving(true);
    setError(null);
    try {
      const data = await api<SubmissionView>(`/submit/${token}/profile`, { method: 'PATCH', body: values, quiet401: true });
      setView(data);
      setValues({ ...data.profile });
      toast('Your details were saved.');
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiError ? err.field : undefined });
    } finally {
      setSaving(false);
    }
  }

  const header = (
    <header className="app-header">
      <Brand sub="Intern onboarding" />
    </header>
  );

  if (failure) {
    return (
      <div className="submit-shell">
        {header}
        <div className="submit-hero">
          <h1>{failure.status === 410 ? 'This link no longer works' : "Couldn't open this page"}</h1>
          <p>{failure.message}</p>
        </div>
      </div>
    );
  }
  if (!view || !values) {
    return (
      <div className="submit-shell">
        {header}
        <p className="submit-hero" style={{ color: 'var(--muted)' }}>
          Loading…
        </p>
      </div>
    );
  }

  const sentCount = view.requirements.filter((item) => item.fileName).length;
  return (
    <div className="submit-shell">
      {header}
      <div className="submit-hero">
        <p className="kicker">{view.companyName}</p>
        <h1>Hi {view.firstName},</h1>
        <p>
          Send your onboarding details and requirements to APG HR here. This private link works until{' '}
          {formatDateLong(view.expiresAt.slice(0, 10))}. Please don't share it.
        </p>
      </div>

      <section className="panel" aria-labelledby="details-heading">
        <div className="panel-head">
          <h2 id="details-heading">Your details</h2>
        </div>
        <form onSubmit={save} noValidate>
          <div className="form-grid">
            {FIELDS.map((field) => {
              const id = `submit-${field.key}`;
              const invalid = error?.field === field.key;
              return (
                <div key={field.key} className={`field${field.span === 2 ? ' span-2' : field.span === 3 ? ' span-3' : ''}`}>
                  <label htmlFor={id}>
                    {PROFILE_FIELD_LABELS[field.key]}
                    {field.required ? null : <span className="optional"> (optional)</span>}
                  </label>
                  {field.type === 'gender' ? (
                    <select
                      id={id}
                      className="select"
                      value={values[field.key]}
                      onChange={(event) => setValues((current) => (current ? { ...current, [field.key]: event.target.value } : current))}
                    >
                      {GENDER_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.value ? option.label : 'Choose'}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={id}
                      className="input"
                      type={field.type ?? 'text'}
                      autoComplete={field.autoComplete}
                      value={values[field.key]}
                      aria-invalid={invalid}
                      onChange={(event) => setValues((current) => (current ? { ...current, [field.key]: event.target.value } : current))}
                    />
                  )}
                  {invalid ? (
                    <span className="field-error" role="alert">
                      {error!.message}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
          {error && !error.field ? (
            <p className="field-error" role="alert" style={{ marginTop: 10 }}>
              {error.message}
            </p>
          ) : null}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save my details'}
            </button>
          </div>
        </form>
      </section>

      <section className="panel" aria-labelledby="requirements-heading">
        <div className="panel-head">
          <h2 id="requirements-heading">Requirements</h2>
          <span className="panel-meta tabular">
            {sentCount} of {view.requirements.length} sent
          </span>
        </div>
        {REQUIREMENTS.map((def) => (
          <RequirementUpload
            key={def.key}
            token={token}
            def={def}
            item={view.requirements.find((item) => item.key === def.key)!}
            onView={setView}
          />
        ))}
        <div className="notice" style={{ marginTop: 12 }}>
          <Info />
          <span>
            Upload clear scans or photos of the signed documents here. Please also hand the physical copies of the
            medical certificate, clearance, MOU and endorsement letter to HR.
          </span>
        </div>
        {sentCount === view.requirements.length ? (
          <div className="notice is-success" style={{ marginTop: 10 }}>
            <CircleCheck />
            <span>Everything is sent. HR will check your files.</span>
          </div>
        ) : null}
      </section>
    </div>
  );
}
