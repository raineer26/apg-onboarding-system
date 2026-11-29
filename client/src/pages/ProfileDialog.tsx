import { type FormEvent, useEffect, useState } from 'react';
import {
  type InternSummary,
  type BatchInfo,
  EMPTY_PROFILE,
  GENDER_OPTIONS,
  OUTCOME_OPTIONS,
  type InternProfile,
  type InternRecord,
  PROFILE_FIELD_LABELS,
  type ProfileField,
  type SchoolEntry,
  normalizeEmployeeId,
  profileFieldText,
} from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { Dialog, useConfirm } from '../components/Dialog.tsx';
import { LockedField } from '../components/LockedField.tsx';
import { WorkDaysPicker } from '../components/WorkDaysPicker.tsx';
import { useToast } from '../toasts.tsx';

type FormValues = Record<ProfileField, string>;

function toForm(profile: InternProfile): FormValues {
  const values = {} as FormValues;
  for (const key of Object.keys(EMPTY_PROFILE) as ProfileField[]) values[key] = profileFieldText(profile, key);
  return values;
}

interface FieldSpec {
  key: ProfileField;
  span?: 1 | 2 | 3;
  type?: 'text' | 'email' | 'tel' | 'number' | 'date' | 'gender' | 'batch' | 'workdays' | 'outcome' | 'textarea';
  required?: boolean;
  autoComplete?: string;
  hint?: string;
}

const SECTIONS: { title: string; fields: FieldSpec[] }[] = [
  {
    title: 'Personal',
    fields: [
      { key: 'firstName', required: true, autoComplete: 'off' },
      { key: 'middleName', autoComplete: 'off' },
      { key: 'lastName', required: true, autoComplete: 'off' },
      { key: 'suffix', autoComplete: 'off', hint: 'Jr., III' },
      { key: 'email', type: 'email', autoComplete: 'off' },
      { key: 'phone', type: 'tel', autoComplete: 'off' },
      { key: 'gender', type: 'gender', hint: 'Sets He or She in certificate wording.' },
      { key: 'address', span: 2, autoComplete: 'off' },
      { key: 'emergencyContactName', span: 2, autoComplete: 'off' },
      { key: 'emergencyContactPhone', type: 'tel', autoComplete: 'off' },
    ],
  },
  {
    title: 'School',
    fields: [
      { key: 'school', span: 3, autoComplete: 'off', hint: 'Pick a suggested school so it is spelled the same way for every intern from it.' },
      { key: 'course', span: 3 },
    ],
  },
  {
    title: 'Internship at APG',
    fields: [
      { key: 'batch', type: 'batch', hint: 'The intake group, e.g. 10 for Batch 10.' },
      { key: 'employeeId', autoComplete: 'off', hint: 'Same as in the attendance system, e.g. APG-2026-108.' },
      { key: 'department', hint: 'As in the attendance system, e.g. IT / Marketing Associate.' },
      { key: 'requiredHours', type: 'number' },
      { key: 'startDate', type: 'date' },
      { key: 'endDate', type: 'date' },
      { key: 'workDays', type: 'workdays', span: 3, hint: 'The pace and the estimated end date count only these days.' },
    ],
  },
  {
    title: 'How it ended',
    fields: [
      { key: 'outcome', type: 'outcome', hint: 'Set when the internship ends. It then shows as the status, instead of Hours done or Ongoing.' },
      { key: 'remarks', type: 'textarea', span: 2, hint: 'Anything HR should remember, e.g. stayed on as a volunteer.' },
    ],
  },
];

interface Props {
  record?: InternRecord;
  onClose: () => void;
  onSaved: (record: InternRecord) => void;
}

/** First and last name as compared for duplicates: small letters, single spaces, no dots or commas. */
function nameKey(first: string, last: string): string {
  const tidy = (text: string) => text.toLowerCase().replace(/[.,]/g, '').replace(/\s+/g, ' ').trim();
  return `${tidy(first)}|${tidy(last)}`;
}

/** Interns (current or past) with the same first and last name as the one being added. */
async function possibleDuplicates(first: string, last: string): Promise<InternSummary[]> {
  try {
    const all = await api<InternSummary[]>('/interns');
    const key = nameKey(first, last);
    return all.filter((intern) => nameKey(intern.firstName, intern.lastName) === key);
  } catch {
    return []; // the check is a help, not a gate: if the list cannot be read, adding still works
  }
}

/** Add or edit an intern's profile. Archive and Delete are in the record's More menu. */
export function ProfileDialog({ record, onClose, onSaved }: Props) {
  const toast = useToast();
  const [opened] = useState<FormValues>(() => toForm(record?.profile ?? EMPTY_PROFILE));
  const [values, setValues] = useState<FormValues>(opened);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmElement, confirm] = useConfirm();
  const formId = 'profile-form';
  const [schoolNames, setSchoolNames] = useState<string[]>([]);
  const [batches, setBatches] = useState<BatchInfo[]>([]);

  // Names from the school directory, offered as the school is typed.
  useEffect(() => {
    const controller = new AbortController();
    api<SchoolEntry[]>('/schools', { signal: controller.signal })
      .then((list) => setSchoolNames(list.map((school) => school.name)))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  // The batches so far, offered as the batch is typed; a new intern starts in the newest one.
  useEffect(() => {
    const controller = new AbortController();
    api<BatchInfo[]>('/batches', { signal: controller.signal })
      .then((list) => {
        setBatches(list);
        if (!record && list.length) setValues((current) => (current.batch ? current : { ...current, batch: String(list[0].number) }));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [record]);

  // Put the cursor on the field that has the problem.
  useEffect(() => {
    if (error?.field) document.getElementById(`profile-${error.field}`)?.focus();
  }, [error]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!values.firstName.trim()) return setError({ message: 'Enter the first name.', field: 'firstName' });
    if (!values.lastName.trim()) return setError({ message: 'Enter the last name.', field: 'lastName' });
    setError(null);
    // Adding someone who may already be on the list (current or past): ask first, naming who it may be.
    if (!record) {
      const same = await possibleDuplicates(values.firstName, values.lastName);
      if (same.length) {
        const yes = await confirm({
          title: 'This intern may already be on the list',
          message: (
            <>
              <p style={{ color: 'var(--muted)' }}>
                {same.length === 1 ? 'There is already a record with this name:' : `There are already ${same.length} records with this name:`}
              </p>
              <ul className="duplicate-list">
                {same.slice(0, 5).map((intern) => (
                  <li key={intern.id}>
                    <strong>{intern.fullName}</strong>
                    <span>
                      {[intern.batch ? `Batch ${intern.batch}` : 'No batch', intern.archived ? 'past intern' : 'current intern', intern.employeeId].filter(Boolean).join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
              <p style={{ color: 'var(--muted)' }}>Add a new record only if this is a different person, or the same person coming back.</p>
            </>
          ),
          confirmLabel: 'Add anyway',
          cancelLabel: 'Go back',
          tone: 'normal',
        });
        if (!yes) return;
      }
    }
    setBusy(true);
    const fieldValue = (key: ProfileField) => {
      const value = values[key].trim();
      return key === 'startDate' || key === 'endDate' || key === 'batch' ? value || null : value;
    };
    const body: Record<string, unknown> = {};
    if (record) {
      // Only what HR changed, with what it was when the form opened: the rest is left as it is on the record (it may
      // have been changed meanwhile, by someone else or by the intern through their link), and a field someone else
      // changed meanwhile is not overwritten (the server answers with a conflict).
      const opened = toForm(record.profile);
      const changed = (Object.keys(values) as ProfileField[]).filter((key) => values[key].trim() !== opened[key].trim());
      if (!changed.length) {
        toast('Nothing was changed.', 'info');
        onClose();
        return;
      }
      for (const key of changed) body[key] = fieldValue(key);
      body.expected = Object.fromEntries(changed.map((key) => [key, opened[key]]));
    } else {
      for (const key of Object.keys(values) as ProfileField[]) body[key] = fieldValue(key);
    }
    try {
      const saved = record
        ? await api<InternRecord>(`/interns/${record.id}`, { method: 'PATCH', body })
        : await api<InternRecord>('/interns', { method: 'POST', body });
      toast(record ? 'Profile saved.' : `${saved.fullName} added.`);
      onSaved(saved);
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiError ? err.field : undefined });
      setBusy(false);
    }
  }

  return (
    <>
    {confirmElement}
    <Dialog
      title={record ? 'Edit profile' : 'Add intern'}
      description={record ? record.fullName : 'Only the name is needed now. The intern can fill in the rest through their link.'}
      size="wide"
      onClose={onClose}
      dirty={!busy && JSON.stringify(values) !== JSON.stringify(opened)}
      footer={
        <>

          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy} data-dismiss>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : record ? 'Save profile' : 'Add intern'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        {SECTIONS.map((section) => (
          <fieldset key={section.title} className="profile-section">
            <legend className="section-label">{section.title}</legend>
            <div className="form-grid">
              {section.fields.map((field) => {
                const id = `profile-${field.key}`;
                const invalid = error?.field === field.key;
                // An employee ID rarely changes, so once set it sits behind a pencil.
                if (field.key === 'employeeId' && record?.profile.employeeId) {
                  return (
                    <LockedField
                      key={field.key}
                      id={id}
                      label={PROFILE_FIELD_LABELS.employeeId}
                      value={values.employeeId}
                      onChange={(value) => setValues((current) => ({ ...current, employeeId: value }))}
                      normalize={normalizeEmployeeId}
                      emptyText="Not set"
                      placeholder="APG-2026-108"
                      invalid={invalid}
                      hint={invalid ? <span className="field-error">{error.message}</span> : 'Change it only if it was entered wrong. It must match the attendance system.'}
                    />
                  );
                }
                if (field.type === 'workdays') {
                  return (
                    <div key={field.key} className="field span-3">
                      <span className="field-label" id={`${id}-label`}>
                        {PROFILE_FIELD_LABELS[field.key]}
                      </span>
                      <WorkDaysPicker
                        id={id}
                        value={values[field.key]}
                        onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))}
                      />
                      {invalid ? (
                        <span id="profile-error" className="field-error" role="alert">
                          {error.message}
                        </span>
                      ) : (
                        <span className="field-hint">{field.hint}</span>
                      )}
                    </div>
                  );
                }
                return (
                  <div key={field.key} className={`field${field.span === 2 ? ' span-2' : field.span === 3 ? ' span-3' : ''}`}>
                    <label htmlFor={id}>
                      {PROFILE_FIELD_LABELS[field.key]}
                      {field.required ? <span className="required-mark"> (needed)</span> : null}
                    </label>
                    {field.type === 'outcome' ? (
                      <select
                        id={id}
                        className="select"
                        value={values.outcome}
                        aria-invalid={invalid}
                        onChange={(event) => setValues((current) => ({ ...current, outcome: event.target.value }))}
                      >
                        {OUTCOME_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    ) : field.type === 'textarea' ? (
                      <textarea
                        id={id}
                        className="textarea"
                        rows={2}
                        value={values[field.key]}
                        aria-invalid={invalid}
                        onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
                      />
                    ) : field.type === 'gender' ? (
                      <select
                        id={id}
                        className="select"
                        value={values[field.key]}
                        onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
                      >
                        {GENDER_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={id}
                        className="input"
                        type={field.type === 'batch' ? 'number' : (field.type ?? 'text')}
                        inputMode={field.type === 'number' ? 'decimal' : field.type === 'batch' ? 'numeric' : undefined}
                        min={field.type === 'number' ? 0 : field.type === 'batch' ? 1 : undefined}
                        step={field.type === 'number' ? 'any' : field.type === 'batch' ? 1 : undefined}
                        autoComplete={field.type === 'batch' ? 'off' : field.autoComplete}
                        list={
                          field.key === 'school' && schoolNames.length
                            ? 'profile-school-names'
                            : field.type === 'batch' && batches.length
                              ? 'profile-batch-numbers'
                              : undefined
                        }
                        value={values[field.key]}
                        aria-invalid={invalid}
                        aria-describedby={invalid ? 'profile-error' : undefined}
                        onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
                      />
                    )}
                    {invalid ? (
                      <span id="profile-error" className="field-error" role="alert">
                        {error.message}
                      </span>
                    ) : field.hint ? (
                      <span className="field-hint">{field.hint}</span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </fieldset>
        ))}
        <datalist id="profile-school-names">
          {schoolNames.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <datalist id="profile-batch-numbers">
          {batches.map((batch) => (
            <option key={batch.number} value={batch.number}>{`Batch ${batch.number}`}</option>
          ))}
        </datalist>
        {error && !error.field ? (
          <p className="field-error" role="alert" style={{ marginTop: 12 }}>
            {error.message}
          </p>
        ) : null}
      </form>
    </Dialog>
    </>
  );
}
