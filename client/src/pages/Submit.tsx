import { ArrowLeft, ArrowRight, Camera, Check, CircleAlert, CircleCheck, Clock, ExternalLink, FileText, Info, LockKeyhole, MapPin, Pencil, Send, Upload } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  ACCEPT_ATTRIBUTE,
  ACCEPT_DESCRIPTION,
  type InternEditableField,
  INTERN_INTERNSHIP_FIELDS,
  type InternInternshipField,
  MAX_PHOTO_PAGES,
  MAX_UPLOAD_BYTES,
  PROFILE_FIELD_LABELS,
  REQUIREMENTS,
  type RequirementDefinition,
  type ReviewStatus,
  SUFFIX_OPTIONS,
  type SubmissionView,
  checkInternDetails,
  checkInternship,
  formatDateLong,
  formatHours,
  googleMapsLink,
  internshipText,
  todayIso,
  officeDay,
  normalizeMobile,
  tidyName,
} from '@apg/shared';
import { ApiError, api, errorMessage, uploadWithProgress } from '../api.ts';
import { Brand, formatTimestamp } from '../components/ui.tsx';
import { useUnsavedWarning } from '../components/Dialog.tsx';
import { WorkDaysPicker } from '../components/WorkDaysPicker.tsx';
import { useToast } from '../toasts.tsx';
import './submit.css';

type Step = 'details' | 'requirements' | 'review' | 'reviews' | 'done';
/** Everything on the details step: personal and school details, then the internship (hours, start date, work days). */
type FormField = InternEditableField | InternInternshipField;
type Values = Record<FormField, string>;
type Errors = Partial<Record<FormField, string>>;

/** The form's values as the page opened: the record, with any internship answer still waiting for HR. */
function fromView(view: SubmissionView): Values {
  return {
    ...(view.profile as Record<InternEditableField, string>),
    requiredHours: view.internship.requiredHours ? formatHours(view.internship.requiredHours) : '',
    startDate: view.internship.startDate ?? '',
    workDays: view.internship.workDays.join(','),
  };
}

/** The internship answers' problems, worded for the intern. */
function internshipErrors(values: Values): Errors {
  return checkInternship({ requiredHours: values.requiredHours, startDate: values.startDate || null, workDays: values.workDays.split(',').filter(Boolean) }, todayIso());
}

// --- Step 1: details -------------------------------------------------------------------------------------------

interface FieldSpec {
  key: InternEditableField;
  type?: 'text' | 'email' | 'tel';
  autoComplete?: string;
  inputMode?: 'text' | 'email' | 'tel';
  placeholder?: string;
  hint?: string;
  /** Width from a tablet up, in quarters of the row: 1 (a quarter), 2 (a half) or 4 (the whole row). Phones: one per row. */
  span: 1 | 2 | 4;
  /** How the value is tidied when leaving the box. */
  tidy?: (value: string) => string;
}

const person = (value: string) => tidyName(value, 'person');
const title = (value: string) => tidyName(value, 'title');

const GROUPS: { title: string; fields: FieldSpec[] }[] = [
  {
    title: 'Your name',
    fields: [
      { key: 'firstName', autoComplete: 'given-name', tidy: person, span: 2 },
      { key: 'middleName', autoComplete: 'additional-name', tidy: person, span: 2 },
      { key: 'lastName', autoComplete: 'family-name', tidy: person, span: 2 },
    ],
  },
  {
    title: 'Contact',
    fields: [
      { key: 'phone', type: 'tel', inputMode: 'tel', autoComplete: 'tel', placeholder: '0917 123 4567', tidy: (value) => normalizeMobile(value) ?? value.trim(), span: 2 },
      { key: 'email', type: 'email', inputMode: 'email', autoComplete: 'email', placeholder: 'juan.delacruz@gmail.com', tidy: (value) => value.trim().toLowerCase(), span: 2 },
      { key: 'address', autoComplete: 'street-address', placeholder: 'House no., street, barangay, city', span: 4 },
    ],
  },
  {
    title: 'In case of emergency',
    fields: [
      { key: 'emergencyContactName', autoComplete: 'off', placeholder: 'e.g. your parent or guardian', tidy: person, span: 2 },
      { key: 'emergencyContactPhone', type: 'tel', inputMode: 'tel', autoComplete: 'off', placeholder: '0917 123 4567', tidy: (value) => normalizeMobile(value) ?? value.trim(), span: 2 },
    ],
  },
  {
    title: 'School',
    fields: [
      { key: 'school', autoComplete: 'organization', placeholder: 'Full name of your school', tidy: title, span: 2 },
      { key: 'course', autoComplete: 'off', placeholder: 'e.g. BS Information Technology', tidy: title, span: 2 },
    ],
  },
];

const OPTIONAL = new Set<InternEditableField>(['middleName', 'suffix']);
/** The order fields are checked and focused in. */
const FIELD_ORDER: FormField[] = ['firstName', 'middleName', 'lastName', 'suffix', 'gender', 'phone', 'email', 'address', 'emergencyContactName', 'emergencyContactPhone', 'school', 'course', 'requiredHours', 'startDate', 'workDays'];

/**
 * A field's problem, read out with the field (its aria-describedby points here). Not an alert of its own: when Save
 * finds several, one summary under the form says so, instead of every field speaking at once.
 */
function FieldError({ message }: { message?: string }) {
  return message ? <span className="field-error">{message}</span> : null;
}

/** Under an internship answer HR has yet to decide on (the record already had something else). */
function Waiting({ field, view }: { field: InternInternshipField; view: SubmissionView }) {
  return view.internship.pending.includes(field) ? <span className="field-hint">Sent. HR will check it against your record.</span> : null;
}

function DetailsStep({
  token,
  view,
  onSaved,
}: {
  token: string;
  view: SubmissionView;
  onSaved: (view: SubmissionView) => void;
}) {
  const toast = useToast();
  // What they typed but did not save yet is kept for this browser tab (not on the phone for good, since some open the
  // link on a shared computer), so a reload or a wrong tap back does not lose it.
  const draftKey = `apg-details-draft:${token.slice(0, 16)}`;
  const [opened] = useState<{ values: Values; restored: boolean }>(() => {
    const fromServer = fromView(view);
    try {
      const saved = JSON.parse(sessionStorage.getItem(draftKey) ?? 'null') as Partial<Values> | null;
      if (saved && FIELD_ORDER.some((field) => typeof saved[field] === 'string' && saved[field] !== (fromServer[field] ?? ''))) {
        return { values: { ...fromServer, ...saved }, restored: true };
      }
    } catch {
      // Storage can be blocked; the form still works, it just cannot keep a draft.
    }
    return { values: fromServer, restored: false };
  });
  const [values, setValues] = useState<Values>(opened.values);
  const [restored, setRestored] = useState(opened.restored);
  const [touched, setTouched] = useState<Set<FormField>>(() => new Set());
  const [showAll, setShowAll] = useState(false);
  const [serverErrors, setServerErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const original = fromView(view);
  const errors: Errors = { ...checkInternDetails(values as SubmissionView['profile']), ...internshipErrors(values), ...serverErrors };
  const visibleError = (field: FormField) => (showAll || touched.has(field) ? errors[field] : undefined);
  const dirty = FIELD_ORDER.some((field) => (values[field] ?? '') !== (original[field] ?? ''));
  const errorCount = Object.keys(errors).length;
  useUnsavedWarning(dirty && !saving);
  useEffect(() => {
    try {
      if (dirty) sessionStorage.setItem(draftKey, JSON.stringify(values));
      else sessionStorage.removeItem(draftKey);
    } catch {
      // See above.
    }
  }, [dirty, values, draftKey]);

  const set = (field: FormField, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setServerErrors((current) => {
      if (!(field in current)) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };
  const leave = (spec: FieldSpec) => {
    if (spec.tidy) set(spec.key, spec.tidy(values[spec.key] ?? ''));
    setTouched((current) => new Set(current).add(spec.key));
  };

  async function save(event: FormEvent) {
    event.preventDefault();
    setShowAll(true);
    setFormError(null);
    if (errorCount) {
      const first = FIELD_ORDER.find((field) => errors[field]);
      if (first) document.getElementById(`submit-${first}`)?.focus();
      return;
    }
    if (!dirty) {
      onSaved(view);
      return;
    }
    setSaving(true);
    try {
      // The internship answers go only when changed: one HR has yet to decide on is not sent again with every save.
      const body: Partial<Values> = {};
      for (const field of Object.keys(values) as FormField[]) {
        if (!(INTERN_INTERNSHIP_FIELDS as readonly string[]).includes(field) || values[field] !== original[field]) body[field] = values[field];
      }
      const data = await api<SubmissionView>(`/submit/${token}/profile`, { method: 'PATCH', body, quiet401: true });
      try {
        sessionStorage.removeItem(draftKey);
      } catch {
        // See above.
      }
      setRestored(false);
      const waiting = data.internship.pending.filter((field) => !view.internship.pending.includes(field));
      toast(
        waiting.length
          ? `Your details are saved. HR already had something else for your ${waiting.map((field) => PROFILE_FIELD_LABELS[field].toLowerCase().replace('ojt', 'OJT')).join(' and ')}, so they will check it.`
          : 'Your details are saved.',
      );
      onSaved(data);
    } catch (err) {
      const fields = err instanceof ApiError ? (err.fields ?? (err.field ? { [err.field]: err.message } : null)) : null;
      if (fields) setServerErrors(fields as Errors);
      else setFormError(errorMessage(err));
      setSaving(false);
    }
  }

  const input = (spec: FieldSpec) => {
    const id = `submit-${spec.key}`;
    const message = visibleError(spec.key);
    return (
      <div key={spec.key} className={`field submit-field s-${spec.span}`}>
        <label htmlFor={id}>
          {PROFILE_FIELD_LABELS[spec.key]}
          {OPTIONAL.has(spec.key) ? <span className="optional"> (optional)</span> : null}
        </label>
        <input
          id={id}
          className="input"
          type={spec.type ?? 'text'}
          inputMode={spec.inputMode}
          autoComplete={spec.autoComplete}
          placeholder={spec.placeholder}
          value={values[spec.key] ?? ''}
          aria-invalid={Boolean(message)}
          aria-describedby={message ? `${id}-error` : undefined}
          onChange={(event) => set(spec.key, event.target.value)}
          onBlur={() => leave(spec)}
        />
        <span id={`${id}-error`}>
          <FieldError message={message} />
        </span>
      </div>
    );
  };

  return (
    <form onSubmit={save} noValidate className="submit-step">
      <p className="submit-step-note">All fields are needed unless marked optional. Nothing is sent until you press Save.</p>
      {restored && dirty ? (
        <div className="notice is-warning" role="status">
          <Info />
          <span>
            We kept what you typed before the page reloaded. It is not sent yet: check it, then press Save.{' '}
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setValues(fromView(view));
                setRestored(false);
              }}
            >
              Start over
            </button>
          </span>
        </div>
      ) : null}
      {GROUPS.map((group, index) => (
        <fieldset key={group.title} className="submit-group">
          <legend>{group.title}</legend>
          <div className="submit-grid">
            {group.fields.map(input)}
            {index === 0 ? (
              <div className="field submit-field s-1">
                <label htmlFor="submit-suffix">
                  {PROFILE_FIELD_LABELS.suffix}
                  <span className="optional"> (optional)</span>
                </label>
                <select
                  id="submit-suffix"
                  className="select"
                  value={values.suffix ?? ''}
                  aria-invalid={Boolean(visibleError('suffix'))}
                  aria-describedby={visibleError('suffix') ? 'submit-suffix-error' : undefined}
                  onChange={(event) => set('suffix', event.target.value)}
                >
                  <option value="">None</option>
                  {[...new Set([...SUFFIX_OPTIONS, ...(values.suffix && !(SUFFIX_OPTIONS as readonly string[]).includes(values.suffix) ? [values.suffix] : [])])].map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
                <span id="submit-suffix-error">
                  <FieldError message={visibleError('suffix')} />
                </span>
              </div>
            ) : null}
            {index === 0 ? (
              <div className="field submit-field s-1">
                <label htmlFor="submit-gender">{PROFILE_FIELD_LABELS.gender}</label>
                <select
                  id="submit-gender"
                  className="select"
                  value={values.gender ?? ''}
                  aria-invalid={Boolean(visibleError('gender'))}
                  aria-describedby={visibleError('gender') ? 'submit-gender-error' : undefined}
                  onChange={(event) => {
                    set('gender', event.target.value);
                    setTouched((current) => new Set(current).add('gender'));
                  }}
                >
                  <option value="" disabled>
                    Choose
                  </option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                </select>
                <span id="submit-gender-error">
                  <FieldError message={visibleError('gender')} />
                </span>
              </div>
            ) : null}
          </div>
        </fieldset>
      ))}

      <fieldset className="submit-group">
        <legend>Your internship</legend>
        <p className="submit-hint submit-group-note">Your school sets the required hours; check your OJT papers if you are not sure. HR can correct these later.</p>
        <div className="submit-grid">
          <div className="field submit-field s-1">
            <label htmlFor="submit-requiredHours">{PROFILE_FIELD_LABELS.requiredHours}</label>
            <input
              id="submit-requiredHours"
              className="input tabular"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="e.g. 486"
              value={values.requiredHours}
              aria-invalid={Boolean(visibleError('requiredHours'))}
              aria-describedby="submit-requiredHours-error"
              onChange={(event) => set('requiredHours', event.target.value.replace(/[^\d.,]/g, ''))}
              onBlur={() => setTouched((current) => new Set(current).add('requiredHours'))}
            />
            <span id="submit-requiredHours-error">
              {visibleError('requiredHours') ? <FieldError message={visibleError('requiredHours')} /> : <Waiting field="requiredHours" view={view} />}
            </span>
          </div>
          <div className="field submit-field s-1">
            <label htmlFor="submit-startDate">First day at APG</label>
            <input
              id="submit-startDate"
              className="input"
              type="date"
              min="2020-01-01"
              value={values.startDate}
              aria-invalid={Boolean(visibleError('startDate'))}
              aria-describedby="submit-startDate-error"
              onChange={(event) => set('startDate', event.target.value)}
              onBlur={() => setTouched((current) => new Set(current).add('startDate'))}
            />
            <span id="submit-startDate-error">
              {visibleError('startDate') ? <FieldError message={visibleError('startDate')} /> : <Waiting field="startDate" view={view} />}
            </span>
          </div>
          <div className="field submit-field s-2">
            <span className="field-label" id="submit-workDays-label">
              Days you report
            </span>
            <WorkDaysPicker
              id="submit-workDays"
              value={values.workDays}
              onChange={(value) => {
                set('workDays', value);
                setTouched((current) => new Set(current).add('workDays'));
              }}
            />
            <span id="submit-workDays-error">
              {visibleError('workDays') ? <FieldError message={visibleError('workDays')} /> : <Waiting field="workDays" view={view} />}
            </span>
          </div>
        </div>
      </fieldset>

      {showAll && errorCount ? (
        <div className="notice is-error" role="alert">
          <CircleAlert />
          <span>
            Please fix the {errorCount === 1 ? 'field' : `${errorCount} fields`} marked in red, then press Save again.
          </span>
        </div>
      ) : null}
      {formError ? (
        <div className="notice is-error" role="alert">
          <CircleAlert />
          <span>{formError}</span>
        </div>
      ) : null}

      <div className="submit-actions">
        <span className={`submit-actions-note tabular ${dirty ? 'is-pending' : errorCount ? 'is-todo' : 'is-done'}`}>
          {dirty ? 'Not saved yet' : errorCount ? `${errorCount} ${errorCount === 1 ? 'field' : 'fields'} to fill in` : 'Saved'}
        </span>
        <button type="submit" className="btn btn-primary submit-actions-main" disabled={saving}>
          {saving ? 'Saving…' : dirty || errorCount ? 'Save and continue' : 'Continue'}
          <ArrowRight aria-hidden />
        </button>
      </div>
    </form>
  );
}

// --- Step 2: requirements --------------------------------------------------------------------------------------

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
  const cameraRef = useRef<HTMLInputElement>(null);
  const [variant, setVariant] = useState(item.variant ?? def.variants?.[0]?.value ?? '');
  const [busy, setBusy] = useState(false);
  const [justSent, setJustSent] = useState(false);
  // How much of the upload has gone (0 to 1) while sending; a failed upload stays shown, with Try again.
  const [progress, setProgress] = useState<number | null>(null);
  const [failed, setFailed] = useState<{ message: string; retry: () => void } | null>(null);
  const cancelRef = useRef<AbortController | null>(null);
  // Photos of a paper document, one per page, sent together as one PDF.
  const [pages, setPages] = useState<{ blob: Blob; url: string }[]>([]);

  async function addPhotos(files: File[]) {
    const room = MAX_PHOTO_PAGES - pages.length;
    if (files.length > room) {
      toast(
        room > 0
          ? `One PDF holds up to ${MAX_PHOTO_PAGES} pages, so only the first ${room} ${room === 1 ? 'photo was' : 'photos were'} added.`
          : `One PDF holds up to ${MAX_PHOTO_PAGES} pages. Send these first, or remove a page.`,
        'error',
      );
    }
    for (const file of files.slice(0, Math.max(0, room))) {
      try {
        const blob = await shrinkPhoto(file);
        setPages((current) => (current.length >= MAX_PHOTO_PAGES ? current : [...current, { blob, url: URL.createObjectURL(blob) }]));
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

  async function send(form: FormData, path: 'file' | 'photos', done: string) {
    setBusy(true);
    setFailed(null);
    setProgress(0);
    if (def.variants && variant) form.set('variant', variant);
    const controller = new AbortController();
    cancelRef.current = controller;
    try {
      onView(
        await uploadWithProgress<SubmissionView>(`/submit/${token}/requirements/${def.key}/${path}`, form, {
          onProgress: setProgress,
          signal: controller.signal,
        }),
      );
      toast(done);
      setJustSent(true);
      if (path === 'photos') clearPages();
    } catch (error) {
      if ((error as Error).name === 'AbortError') toast('Upload cancelled. Nothing was sent.');
      // Stays on the card until it works or they pick something else; the same file goes again with Try again.
      else setFailed({ message: errorMessage(error), retry: () => void send(form, path, done) });
    } finally {
      cancelRef.current = null;
      setProgress(null);
      setBusy(false);
    }
  }

  async function upload(chosen: File) {
    setFailed(null);
    // A big photo chosen with "Upload file" is made smaller first, as "Take photos" does: quicker on a phone, and
    // under the 15 MB limit. PDFs, Word files and small pictures go as they are.
    let file = chosen;
    if (/^image\//.test(chosen.type) && chosen.size > 1_500_000) {
      try {
        const blob = await shrinkPhoto(chosen);
        if (blob.size < chosen.size) file = new File([blob], `${chosen.name.replace(/\.[^.]+$/, '') || 'photo'}.jpg`, { type: 'image/jpeg' });
      } catch {
        // Not a picture this browser can open (HEIC on some phones): send it as it is, and the server says if it can't take it.
      }
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setFailed({ message: `${chosen.name} is larger than 15 MB. Scan it at a lower resolution, or use Take photos instead.`, retry: () => inputRef.current?.click() });
      return;
    }
    const form = new FormData();
    form.append('file', file);
    void send(form, 'file', `${def.label} sent to HR.`);
  }

  async function setLater(later: boolean) {
    setBusy(true);
    try {
      onView(await api<SubmissionView>(`/submit/${token}/requirements/${def.key}/later`, { method: 'PUT', body: { later }, quiet401: true }));
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  const sent = Boolean(item.fileName);
  return (
    <div className={`submit-req${sent ? ' is-sent' : item.later ? ' is-later' : ''}${justSent ? ' is-fresh' : ''}`}>
      <div className="submit-req-head">
        <span className="submit-req-icon" aria-hidden>
          {sent ? <Check /> : item.later ? <Clock /> : <FileText />}
        </span>
        <h3>{def.label}</h3>
        {busy ? (
          <span className="submit-pill is-busy">{progress !== null && progress < 1 ? `Sending ${Math.round(progress * 100)}%` : 'Saving…'}</span>
        ) : sent ? (
          <span className="submit-pill is-sent">Sent to HR</span>
        ) : item.later ? (
          <span className="submit-pill is-later">Will send later</span>
        ) : (
          <span className="submit-pill">Not sent yet</span>
        )}
      </div>
      <div className="submit-req-body">
        {sent ? (
          <p className="submit-req-file">
            <FileText aria-hidden />
            <span>
              <strong>{item.fileName}</strong>
              <span>{item.uploadedAt ? `Received ${formatTimestamp(item.uploadedAt)}` : 'Received'}</span>
            </span>
          </p>
        ) : (
          <p className="submit-hint">
            {def.hint} {ACCEPT_DESCRIPTION[def.accepts]}, up to 15 MB. Or take photos of the paper, up to {MAX_PHOTO_PAGES} pages.
          </p>
        )}
        {busy && progress !== null ? (
          <div className="submit-progress">
            <div
              className="submit-progress-bar"
              role="progressbar"
              aria-label={`Sending the ${def.label}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress * 100)}
            >
              <span style={{ width: `${Math.max(4, Math.round(progress * 100))}%` }} />
            </div>
            <span className="submit-progress-text">
              {progress < 1 ? `Sending… ${Math.round(progress * 100)}%` : 'Sent. HR is saving it…'}
            </span>
            {progress < 1 ? (
              <button type="button" className="btn btn-text btn-small" onClick={() => cancelRef.current?.abort()}>
                Cancel
              </button>
            ) : null}
          </div>
        ) : null}
        {failed && !busy ? (
          <div className="notice is-error submit-failed" role="alert">
            <CircleAlert />
            <span>{failed.message}</span>
            <span className="submit-failed-actions">
              <button type="button" className="btn btn-outline btn-small" onClick={failed.retry}>
                Try again
              </button>
              <button type="button" className="btn btn-text btn-small" onClick={() => setFailed(null)}>
                Dismiss
              </button>
            </span>
          </div>
        ) : null}
        <div className="submit-req-actions">
          {def.variants ? (
            <label className="submit-req-variant">
              <span className="visually-hidden">Which clearance</span>
              <select className="select" value={variant} onChange={(event) => setVariant(event.target.value)} disabled={busy}>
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
            {sent ? 'Replace file' : 'Upload file'}
          </button>
          <button type="button" className="btn btn-outline" onClick={() => cameraRef.current?.click()} disabled={busy || pages.length >= MAX_PHOTO_PAGES}>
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
        {sent ? null : (
          <label className="check submit-later">
            <input type="checkbox" checked={item.later} disabled={busy} onChange={(event) => void setLater(event.target.checked)} />
            <span>Not ready yet? I'll send this later</span>
          </label>
        )}
        {pages.length ? (
          <div className="submit-photos">
            <p className="submit-hint">
              {pages.length} of up to {MAX_PHOTO_PAGES} pages ready. Take a photo of each page, then send them together.
            </p>
            <ol className="submit-photo-thumbs">
              {pages.map((page, index) => (
                <li key={page.url}>
                  <img src={page.url} alt={`Page ${index + 1}`} />
                  <button
                    type="button"
                    className="submit-photo-remove"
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
            <div className="submit-photo-actions">
              <button type="button" className="btn btn-text" onClick={clearPages} disabled={busy}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const form = new FormData();
                  pages.forEach((page, index) => form.append('photos', page.blob, `page-${index + 1}.jpg`));
                  void send(form, 'photos', `${def.label} sent to HR as one PDF (${pages.length} ${pages.length === 1 ? 'page' : 'pages'}).`);
                }}
                disabled={busy}
              >
                {busy ? 'Sending…' : 'Send as one PDF'}
              </button>
            </div>
          </div>
        ) : null}
      </div>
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

// --- Step 3: review and submit ---------------------------------------------------------------------------------

/** The internship answers are all there and make sense (as the page shows them: an answer waiting for HR counts). */
function detailsInternshipOk(view: SubmissionView): boolean {
  const { requiredHours, startDate, workDays } = view.internship;
  return Object.keys(checkInternship({ requiredHours: requiredHours || '', startDate, workDays }, todayIso())).length === 0;
}

function ReviewStep({ token, view, onView, onEdit }: { token: string; view: SubmissionView; onView: (view: SubmissionView) => void; onEdit: (step: Step) => void }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const p = view.profile;
  const unanswered = view.requirements.filter((item) => !item.fileName && !item.later);
  const later = view.requirements.filter((item) => !item.fileName && item.later);
  const detailsOk = Object.keys(checkInternDetails(p)).length === 0 && detailsInternshipOk(view);
  const ready = detailsOk && unanswered.length === 0;
  const fullName = [p.firstName, p.middleName, p.lastName, p.suffix].filter(Boolean).join(' ');
  const rows: [string, string][] = [
    ['Name', fullName],
    ['Gender', p.gender === 'male' ? 'Male' : p.gender === 'female' ? 'Female' : ''],
    ['Mobile number', p.phone],
    ['Email', p.email],
    ['Home address', p.address],
    ['Emergency contact', [p.emergencyContactName, p.emergencyContactPhone].filter(Boolean).join(' · ')],
    ['School', [p.school, p.course].filter(Boolean).join(' · ')],
  ];
  const internship = view.internship;
  const internshipRows: [string, string, boolean][] = [
    [PROFILE_FIELD_LABELS.requiredHours, internship.requiredHours ? internshipText('requiredHours', String(internship.requiredHours)) : '', internship.pending.includes('requiredHours')],
    ['First day at APG', internship.startDate ? formatDateLong(internship.startDate) : '', internship.pending.includes('startDate')],
    ['Days you report', internship.workDays.length ? internshipText('workDays', internship.workDays.join(',')) : '', internship.pending.includes('workDays')],
  ];


  async function submit() {
    if (!confirmed) {
      setError('Tick the box to confirm your details are correct.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onView(await api<SubmissionView>(`/submit/${token}/submit`, { method: 'POST', body: { confirm: true }, quiet401: true }));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="submit-step">
      <section className="submit-review" aria-labelledby="review-details">
        <div className="submit-review-head">
          <h3 id="review-details">Your details</h3>
          <button type="button" className="btn btn-text btn-small" onClick={() => onEdit('details')}>
            <Pencil aria-hidden />
            Edit
          </button>
        </div>
        <dl className="submit-review-list">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value || <span className="submit-review-missing">Missing</span>}</dd>
            </div>
          ))}
          {internshipRows.map(([label, value, waiting]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {value || <span className="submit-review-missing">Missing</span>}
                {value && waiting ? <span className="submit-review-waiting"> · HR will check it</span> : null}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="submit-review" aria-labelledby="review-requirements">
        <div className="submit-review-head">
          <h3 id="review-requirements">Requirements</h3>
          <button type="button" className="btn btn-text btn-small" onClick={() => onEdit('requirements')}>
            <Pencil aria-hidden />
            Change
          </button>
        </div>
        <ul className="submit-review-reqs">
          {REQUIREMENTS.map((def) => {
            const item = view.requirements.find((entry) => entry.key === def.key)!;
            return (
              <li key={def.key} className={item.fileName ? 'is-sent' : item.later ? 'is-later' : 'is-missing'}>
                <span className="submit-review-req-icon" aria-hidden>
                  {item.fileName ? <Check /> : item.later ? <Clock /> : <CircleAlert />}
                </span>
                <span className="submit-review-req-name">{def.label}</span>
                <span className="submit-review-req-state">{item.fileName ? 'Sent' : item.later ? 'Will send later' : 'Not answered'}</span>
              </li>
            );
          })}
        </ul>
        {later.length ? (
          <p className="submit-hint">
            Send the {later.length === 1 ? 'one' : `${later.length}`} marked "later" with this same link when ready, until {formatDateLong(officeDay(view.expiresAt))}.
          </p>
        ) : null}
      </section>

      {!detailsOk ? (
        <div className="notice is-error" role="alert">
          <CircleAlert />
          <span>Some of your details are missing or need fixing. Press Edit above to finish them before submitting.</span>
        </div>
      ) : unanswered.length ? (
        <div className="notice is-error" role="alert">
          <CircleAlert />
          <span>
            For each requirement, upload it or tick "I'll send this later". Still to answer:{' '}
            {unanswered.map((item) => REQUIREMENTS.find((def) => def.key === item.key)!.label).join(', ')}.
          </span>
        </div>
      ) : (
        <label className="check submit-confirm">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
          <span>My details are correct and the files are mine.</span>
        </label>
      )}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="submit-actions">
        <button type="button" className="btn btn-outline submit-actions-back" onClick={() => onEdit('requirements')}>
          <ArrowLeft aria-hidden />
          Back
        </button>
        <button type="button" className="btn btn-primary submit-actions-main" onClick={() => void submit()} disabled={busy || !ready}>
          <Send aria-hidden />
          {busy ? 'Submitting…' : view.submittedAt ? 'Submit again' : 'Submit to HR'}
        </button>
      </div>
    </div>
  );
}

// --- Step 4: Google reviews (before the Certificate of Completion) ----------------------------------------------

type ReviewPlaceView = NonNullable<SubmissionView['reviews']>['places'][number];

/** How a place's review stands, in the intern's words. */
const REVIEW_PILL: Record<ReviewStatus, { text: string; className: string }> = {
  none: { text: 'Not sent yet', className: '' },
  sent: { text: 'Sent to HR', className: ' is-sent' },
  verified: { text: 'Checked by HR', className: ' is-sent' },
  not_found: { text: 'HR could not find it', className: ' is-later' },
  waived: { text: 'Not needed', className: ' is-sent' },
};

/**
 * One place to review: open it on Google Maps, then send the review's own link and a screenshot together. While the
 * step is still locked the card shows what will be asked, greyed out.
 */
function ReviewCard({ token, place, locked, onView }: { token: string; place: ReviewPlaceView; locked: boolean; onView: (view: SubmissionView) => void }) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const settled = place.status === 'verified' || place.status === 'waived';
  const [editing, setEditing] = useState(place.status === 'none' || place.status === 'not_found');
  const [link, setLink] = useState(place.status === 'not_found' ? place.link : '');
  const [shot, setShot] = useState<{ blob: Blob; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [errors, setErrors] = useState<{ link?: string; screenshot?: string; form?: string }>({});
  const pill = REVIEW_PILL[place.status];
  const id = `review-${place.id}`;

  async function pick(file: File) {
    setErrors((current) => ({ ...current, screenshot: undefined }));
    try {
      // Made smaller like the photos of papers, so it sends quickly on a phone.
      const blob = await shrinkPhoto(file);
      const smaller = blob.size < file.size;
      setShot({ blob: smaller ? blob : file, name: smaller ? `${file.name.replace(/\.[^.]+$/, '') || 'review'}.jpg` : file.name });
    } catch {
      setErrors((current) => ({ ...current, screenshot: 'That file could not be opened as a picture. Use a screenshot (JPG or PNG).' }));
    }
  }

  async function send() {
    const next: typeof errors = {};
    if (!link.trim()) next.link = 'Paste the link to your review.';
    else if (!googleMapsLink(link)) next.link = 'That is not a Google Maps link. On your review, tap Share, then copy the link.';
    if (!shot && !place.screenshotName) next.screenshot = 'Add a screenshot of your review.';
    setErrors(next);
    if (Object.keys(next).length) return;
    const form = new FormData();
    form.append('link', link.trim());
    if (shot) form.append('screenshot', shot.blob, shot.name);
    setBusy(true);
    setProgress(0);
    try {
      onView(await uploadWithProgress<SubmissionView>(`/submit/${token}/reviews/${place.id}`, form, { onProgress: setProgress }));
      toast(`Your review of ${place.name} was sent to HR.`);
    } catch (error) {
      const field = error instanceof ApiError ? error.field : undefined;
      setErrors(field === 'link' || field === 'screenshot' ? { [field]: errorMessage(error) } : { form: errorMessage(error) });
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <div className={`submit-req submit-review-card${place.status === 'none' ? '' : place.status === 'not_found' ? ' is-later' : ' is-sent'}`}>
      <div className="submit-req-head">
        <span className="submit-req-icon" aria-hidden>
          {locked ? <LockKeyhole /> : place.status === 'none' ? <MapPin /> : place.status === 'not_found' ? <CircleAlert /> : <Check />}
        </span>
        <h3>{place.name}</h3>
        {locked ? <span className="submit-pill">Opens later</span> : <span className={`submit-pill${busy ? ' is-busy' : pill.className}`}>{busy ? 'Sending…' : pill.text}</span>}
      </div>
      <div className="submit-req-body">
        {locked ? (
          <p className="submit-hint">You will post a review of this place on Google Maps, then send its link and a screenshot here.</p>
        ) : settled ? (
          <p className="submit-hint">{place.status === 'verified' ? 'HR has checked your review. Thank you.' : 'HR marked this one as not needed.'}</p>
        ) : !editing ? (
          <>
            <p className="submit-req-file">
              <FileText aria-hidden />
              <span>
                <strong>{place.link}</strong>
                <span>
                  {place.sentAt ? `Sent ${formatTimestamp(place.sentAt)}` : 'Sent'}
                  {place.screenshotName ? `, with ${place.screenshotName}` : ''}. HR will open the link to check it.
                </span>
              </span>
            </p>
            <div className="submit-req-actions">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setLink(place.link);
                  setEditing(true);
                }}
              >
                <Pencil aria-hidden />
                Change what I sent
              </button>
            </div>
          </>
        ) : (
          <>
            {place.status === 'not_found' ? (
              <div className="notice is-error" role="alert">
                <CircleAlert />
                <span>HR could not find this review{place.note ? `: ${place.note}` : ''}. Check the link and send it again.</span>
              </div>
            ) : null}
            <ol className="submit-review-steps">
              <li>
                <span className="submit-review-step-label">Post your review on Google Maps</span>
                <div className="submit-req-actions">
                  <a className="btn btn-outline" href={place.url} target="_blank" rel="noopener noreferrer">
                    <ExternalLink aria-hidden />
                    Open in Google Maps
                  </a>
                </div>
              </li>
              <li>
                <label className="submit-review-step-label" htmlFor={`${id}-link`}>
                  Paste the link to your review
                </label>
                <input
                  id={`${id}-link`}
                  className="input"
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  placeholder="https://maps.app.goo.gl/…"
                  value={link}
                  disabled={busy}
                  aria-invalid={Boolean(errors.link)}
                  aria-describedby={`${id}-link-help`}
                  onChange={(event) => {
                    setLink(event.target.value);
                    setErrors((current) => ({ ...current, link: undefined, form: undefined }));
                  }}
                />
                <span id={`${id}-link-help`}>
                  {errors.link ? <FieldError message={errors.link} /> : <span className="submit-hint">On your review, tap Share, then Copy link.</span>}
                </span>
              </li>
              <li>
                <span className="submit-review-step-label" id={`${id}-shot-label`}>
                  Add a screenshot of your review
                </span>
                <div className="submit-req-actions">
                  <button type="button" className="btn btn-outline" onClick={() => fileRef.current?.click()} disabled={busy} aria-describedby={`${id}-shot-help`}>
                    <Upload aria-hidden />
                    {shot || place.screenshotName ? 'Change screenshot' : 'Add screenshot'}
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    hidden
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (file) void pick(file);
                    }}
                  />
                </div>
                <span id={`${id}-shot-help`}>
                  {errors.screenshot ? (
                    <FieldError message={errors.screenshot} />
                  ) : shot ? (
                    <span className="submit-hint">Ready to send: {shot.name}</span>
                  ) : place.screenshotName ? (
                    <span className="submit-hint">Already sent: {place.screenshotName}. Add another only to replace it.</span>
                  ) : null}
                </span>
              </li>
            </ol>
            {busy && progress !== null ? (
              <div className="submit-progress">
                <div className="submit-progress-bar" role="progressbar" aria-label={`Sending your review of ${place.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
                  <span style={{ width: `${Math.max(4, Math.round(progress * 100))}%` }} />
                </div>
                <span className="submit-progress-text">{progress < 1 ? `Sending… ${Math.round(progress * 100)}%` : 'Sent. HR is saving it…'}</span>
              </div>
            ) : null}
            {errors.form ? (
              <p className="field-error" role="alert">
                {errors.form}
              </p>
            ) : null}
            <div className="submit-req-actions">
              <button type="button" className="btn btn-primary" onClick={() => void send()} disabled={busy}>
                <Send aria-hidden />
                {busy ? 'Sending…' : place.status === 'sent' ? 'Send again' : 'Send to HR'}
              </button>
              {place.status === 'sent' ? (
                <button type="button" className="btn btn-text" onClick={() => setEditing(false)} disabled={busy}>
                  Cancel
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ReviewsStep({ token, view, onView, onBack }: { token: string; view: SubmissionView; onView: (view: SubmissionView) => void; onBack: () => void }) {
  const reviews = view.reviews!;
  const sent = reviews.places.filter((place) => place.status !== 'none' && place.status !== 'not_found').length;
  return (
    <div className="submit-step">
      {reviews.open ? null : (
        <div className="notice submit-locked" role="status">
          <LockKeyhole />
          <span>
            {reviews.percent !== null
              ? `This step opens once you have rendered ${reviews.opensAtPercent}% of your required hours (you are at ${Math.floor(reviews.percent)}% now).`
              : 'This step opens near the end of your internship. HR will tell you when.'}{' '}
            Nothing is needed here yet.
          </span>
        </div>
      )}
      <div className={`submit-reqs${reviews.open ? '' : ' is-locked'}`}>
        {reviews.places.map((place) => (
          // Its status changing (sent, not found) starts the card afresh.
          <ReviewCard key={`${place.id}:${place.status}:${place.sentAt ?? ''}`} token={token} place={place} locked={!reviews.open} onView={onView} />
        ))}
      </div>
      {reviews.open ? (
        <div className="notice">
          <Info />
          <span>HR opens each link on Google Maps to check it. Your Certificate of Completion follows once they have.</span>
        </div>
      ) : null}
      <div className="submit-actions">
        <button type="button" className="btn btn-outline submit-actions-back" onClick={onBack}>
          <ArrowLeft aria-hidden />
          Back
        </button>
        <span className={`submit-actions-note is-count tabular${sent === reviews.places.length ? ' is-done' : ''}`}>
          {reviews.open ? `${sent} of ${reviews.places.length} sent` : 'Opens later'}
        </span>
      </div>
    </div>
  );
}

// --- The page --------------------------------------------------------------------------------------------------

/**
 * The steps. `short` replaces `label` on narrow phones, where the full names do not fit side by side. Google reviews
 * comes last and only for interns asked for them: it is there from the start, locked until near the end.
 */
const STEPS: { key: Exclude<Step, 'done'>; label: string; short: string }[] = [
  { key: 'details', label: 'Your details', short: 'Details' },
  { key: 'requirements', label: 'Requirements', short: 'Requirements' },
  { key: 'review', label: 'Review and submit', short: 'Submit' },
  { key: 'reviews', label: 'Google reviews', short: 'Reviews' },
];

/** Numbered dots on a line, each with its name and where it stands; tap one to go to that step. */
function Stepper({ step, view, onGo }: { step: Step; view: SubmissionView; onGo: (step: Step) => void }) {
  const detailsOk = Object.keys(checkInternDetails(view.profile)).length === 0 && detailsInternshipOk(view);
  const sent = view.requirements.filter((item) => item.fileName).length;
  const later = view.requirements.filter((item) => !item.fileName && item.later).length;
  const reviewPlaces = view.reviews?.places ?? [];
  const reviewsSent = reviewPlaces.filter((place) => place.status !== 'none' && place.status !== 'not_found').length;
  const reviewsRedo = reviewPlaces.filter((place) => place.status === 'not_found').length;
  const done: Record<Exclude<Step, 'done'>, boolean> = {
    details: detailsOk,
    requirements: sent + later === view.requirements.length,
    review: Boolean(view.submittedAt) && !view.changedSinceSubmit,
    reviews: Boolean(view.reviews?.open) && reviewsSent === reviewPlaces.length,
  };
  const sub: Record<Exclude<Step, 'done'>, string> = {
    details: detailsOk ? 'Saved' : 'To fill in',
    requirements: later ? `${sent} sent · ${later} later` : `${sent} of ${view.requirements.length} sent`,
    review: view.submittedAt ? (view.changedSinceSubmit ? 'Changed since' : 'Submitted') : view.reviews ? 'To submit' : 'Last step',
    reviews: !view.reviews?.open ? (view.reviews?.percent === null ? 'Opens later' : `Opens at ${view.reviews?.opensAtPercent ?? 90}%`) : reviewsRedo ? `${reviewsRedo} to fix` : `${reviewsSent} of ${reviewPlaces.length} sent`,
  };
  const steps = STEPS.filter((item) => item.key !== 'reviews' || view.reviews);
  return (
    <ol className={`submit-steps${steps.length === 4 ? ' has-4' : ''}`}>
      {steps.map((item, index) => {
        const current = step === item.key || (step === 'done' && item.key === 'review');
        const locked = item.key === 'reviews' && !view.reviews?.open;
        return (
          <li key={item.key} className={`${current ? 'is-current' : ''}${done[item.key] ? ' is-done' : ''}${locked ? ' is-locked' : ''}`}>
            <button type="button" onClick={() => onGo(item.key)} aria-current={current ? 'step' : undefined}>
              <span className="submit-steps-dot" aria-hidden>
                {done[item.key] ? <Check /> : locked ? <LockKeyhole /> : index + 1}
              </span>
              <span className="submit-steps-label">
                <span className="submit-steps-long">{item.label}</span>
                <span className="submit-steps-short">{item.short}</span>
              </span>
              <span className="submit-steps-sub tabular">{sub[item.key]}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Panel({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel submit-panel" aria-labelledby="submit-step-title">
      <div className="submit-panel-head">
        <h2 id="submit-step-title" tabIndex={-1}>
          {title}
        </h2>
        {intro ? <p className="submit-intro">{intro}</p> : null}
      </div>
      {children}
    </section>
  );
}

/** The page an intern opens from their private link: their details, their requirement files, then Submit. */
export function SubmitPage({ token }: { token: string }) {
  const [view, setView] = useState<SubmissionView | null>(null);
  const [failure, setFailure] = useState<{ status: number; message: string } | null>(null);
  const [step, setStep] = useState<Step>('details');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    document.title = 'Intern onboarding · Alpha Premier';
    api<SubmissionView>(`/submit/${token}`, { quiet401: true })
      .then((data) => {
        setView(data);
        // Pick up where they left off.
        const detailsOk = Object.keys(checkInternDetails(data.profile)).length === 0 && detailsInternshipOk(data);
        // Back near the end of the internship, with the first part long submitted: straight to the reviews still to send.
        const reviewsToSend = Boolean(data.reviews?.open) && data.reviews!.places.some((place) => place.status === 'none' || place.status === 'not_found');
        setStep(data.submittedAt && !data.changedSinceSubmit ? (reviewsToSend ? 'reviews' : 'done') : detailsOk ? 'requirements' : 'details');
      })
      .catch((err) => setFailure({ status: err instanceof ApiError ? err.status : 0, message: errorMessage(err) }));
  }, [token, attempt]);

  // Moving to another step puts keyboard focus on its heading, so a screen reader says where they are and Tab goes on
  // from the top of the new step (focus would otherwise stay on a button that is gone).
  const moved = useRef(false);
  const go = (next: Step) => {
    moved.current = true;
    setStep(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    requestAnimationFrame(() => document.getElementById('submit-step-title')?.focus({ preventScroll: true }));
  }, [step]);

  const header = (
    <header className="submit-header">
      <Brand app="onboard" name="Alpha Premier" sub="Intern onboarding" />
    </header>
  );

  if (failure) {
    return (
      <div className="submit-shell">
        {header}
        <div className="panel submit-panel submit-message">
          <span className="submit-message-icon" aria-hidden>
            <CircleAlert />
          </span>
          <h1>{failure.status === 410 ? 'This link no longer works' : "Couldn't open this page"}</h1>
          <p>{failure.message}</p>
          {failure.status !== 410 ? (
            // A dropped connection or a busy server: trying again usually works, without finding the link again.
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setFailure(null);
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </button>
          ) : null}
        </div>
      </div>
    );
  }
  if (!view) {
    return (
      <div className="submit-shell">
        {header}
        <p className="submit-loading">Loading…</p>
      </div>
    );
  }

  const sent = view.requirements.filter((item) => item.fileName).length;
  const laterCount = view.requirements.filter((item) => !item.fileName && item.later).length;
  const allAnswered = sent + laterCount === view.requirements.length;
  return (
    <div className="submit-shell">
      {header}
      <div className="submit-hero">
        <h1>Hi {view.firstName},</h1>
        <p className="submit-hero-text">Send your details and requirements to APG HR here.</p>
        <p className="submit-expiry">
          <span className="submit-expiry-chip">
            <Clock aria-hidden />
            <span>
              Your private link works until <strong>{formatDateLong(officeDay(view.expiresAt))}</strong>
            </span>
          </span>
          <span className="submit-expiry-note">
            <LockKeyhole aria-hidden />
            Please don't share it.
          </span>
        </p>
      </div>

      <Stepper step={step} view={view} onGo={go} />

      {view.changedSinceSubmit && step !== 'done' ? (
        <div className="notice is-warning submit-banner">
          <Info />
          <span>You changed something after submitting. Press Submit again on the last step so HR knows.</span>
        </div>
      ) : null}

      {step === 'details' ? (
        <Panel title="Your details" intro="These go on your record. Your name and gender are also used on your certificate.">
          <DetailsStep
            key={view.submittedAt ?? 'new'}
            token={token}
            view={view}
            onSaved={(next) => {
              setView(next);
              go('requirements');
            }}
          />
        </Panel>
      ) : null}

      {step === 'requirements' ? (
        <Panel
          title="Requirements"
          intro={
            <>
              Upload a clear scanned copy, or take photos of each page. <strong>Each file is sent to HR as soon as it finishes uploading</strong>; you'll see "Sent to HR". Not ready yet? Tick "I'll send this later" and send it with this link when you have it.
            </>
          }
        >
          <div className="submit-step">
            <div className="submit-reqs">
              {REQUIREMENTS.map((def) => (
                <RequirementUpload key={def.key} token={token} def={def} item={view.requirements.find((item) => item.key === def.key)!} onView={setView} />
              ))}
            </div>
            <div className="notice">
              <Info />
              <span>Please also hand the physical copies of these documents to HR at the office.</span>
            </div>
            <div className="submit-actions">
              <button type="button" className="btn btn-outline submit-actions-back" onClick={() => go('details')}>
                <ArrowLeft aria-hidden />
                Back
              </button>
              <span className={`submit-actions-note is-count tabular${allAnswered ? ' is-done' : ''}`}>
                {sent} of {view.requirements.length} sent{laterCount ? ` · ${laterCount} later` : ''}
              </span>
              <button type="button" className="btn btn-primary submit-actions-main" onClick={() => go('review')}>
                Review and submit
                <ArrowRight aria-hidden />
              </button>
            </div>
          </div>
        </Panel>
      ) : null}

      {step === 'review' ? (
        <Panel title="Review and submit" intro="Check everything once more. HR is told when you submit.">
          <ReviewStep
            token={token}
            view={view}
            onView={(next) => {
              setView(next);
              go('done');
            }}
            onEdit={go}
          />
        </Panel>
      ) : null}

      {step === 'reviews' && view.reviews ? (
        <Panel
          title="Google reviews"
          intro="Before your Certificate of Completion, share your own experience in a review of each place on Google Maps. Then send each review's link and a screenshot here."
        >
          <ReviewsStep token={token} view={view} onView={setView} onBack={() => go('review')} />
        </Panel>
      ) : null}

      {step === 'done' ? (
        <section className="panel submit-panel submit-message is-success" aria-live="polite">
          <span className="submit-message-icon" aria-hidden>
            <CircleCheck />
          </span>
          <h2 id="submit-step-title" tabIndex={-1}>
            Submitted to APG HR
          </h2>
          <p>
            Received {view.submittedAt ? formatTimestamp(view.submittedAt) : ''}.{' '}
            {sent === view.requirements.length
              ? 'All your requirements were sent.'
              : `${sent} of ${view.requirements.length} requirements were sent; send the ${view.requirements.length - sent} marked "later" with this link when you have them.`}
          </p>
          <p className="submit-hint">Remember to bring the physical copies of your documents to the HR office. You can come back to this link to change anything until {formatDateLong(officeDay(view.expiresAt))}.</p>
          <div className="submit-message-actions">
            <button type="button" className="btn btn-outline" onClick={() => go(sent === view.requirements.length ? 'details' : 'requirements')}>
              {sent === view.requirements.length ? 'Change my details' : 'Send the other files'}
            </button>
            {view.reviews?.open ? (
              <button type="button" className="btn btn-outline" onClick={() => go('reviews')}>
                Google reviews
              </button>
            ) : null}
          </div>
          {view.reviews && !view.reviews.open ? (
            <p className="submit-hint">One step is left for later: Google reviews, which opens {view.reviews.percent === null ? 'near the end of your internship' : `once you have rendered ${view.reviews.opensAtPercent}% of your hours`}.</p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
