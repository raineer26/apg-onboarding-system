import { type FormEvent, useEffect, useState } from 'react';
import {
  EMPTY_PROFILE,
  GENDER_OPTIONS,
  type InternProfile,
  type InternRecord,
  PROFILE_FIELD_LABELS,
  type ProfileField,
} from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { ConfirmDialog, Dialog } from '../components/Dialog.tsx';
import { useToast } from '../toasts.tsx';

type FormValues = Record<ProfileField, string>;

function toForm(profile: InternProfile): FormValues {
  const values = {} as FormValues;
  for (const key of Object.keys(EMPTY_PROFILE) as ProfileField[]) {
    const value = profile[key];
    values[key] = value === null || value === undefined ? '' : key.endsWith('Hours') && value === 0 ? '' : String(value);
  }
  return values;
}

interface FieldSpec {
  key: ProfileField;
  span?: 1 | 2 | 3;
  type?: 'text' | 'email' | 'tel' | 'number' | 'date' | 'gender';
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
      { key: 'gender', type: 'gender', hint: 'Used in certificate wording.' },
      { key: 'address', span: 2, autoComplete: 'off' },
      { key: 'emergencyContactName', span: 2, autoComplete: 'off' },
      { key: 'emergencyContactPhone', type: 'tel', autoComplete: 'off' },
    ],
  },
  {
    title: 'School',
    fields: [
      { key: 'school', span: 2 },
      { key: 'course', span: 1 },
    ],
  },
  {
    title: 'Internship at APG',
    fields: [
      { key: 'department' },
      { key: 'supervisor' },
      { key: 'requiredHours', type: 'number' },
      { key: 'startDate', type: 'date' },
      { key: 'endDate', type: 'date' },
      { key: 'completedHours', type: 'number', hint: 'Update as the internship goes.' },
    ],
  },
];

interface Props {
  record?: InternRecord;
  onClose: () => void;
  onSaved: (record: InternRecord) => void;
  onDeleted?: () => void;
}

/** Add or edit an intern's profile. Editing also has Archive and Delete. */
export function ProfileDialog({ record, onClose, onSaved, onDeleted }: Props) {
  const toast = useToast();
  const [values, setValues] = useState<FormValues>(() => toForm(record?.profile ?? EMPTY_PROFILE));
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'archive' | 'delete' | null>(null);
  const formId = 'profile-form';

  // Put the cursor on the field that has the problem.
  useEffect(() => {
    if (error?.field) document.getElementById(`profile-${error.field}`)?.focus();
  }, [error]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!values.firstName.trim()) return setError({ message: 'Enter the first name.', field: 'firstName' });
    if (!values.lastName.trim()) return setError({ message: 'Enter the last name.', field: 'lastName' });
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = {};
    for (const key of Object.keys(values) as ProfileField[]) {
      const value = values[key].trim();
      body[key] = key === 'startDate' || key === 'endDate' ? value || null : value;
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

  if (confirm && record) {
    return confirm === 'delete' ? (
      <ConfirmDialog
        title="Delete this intern record?"
        message={
          <p className="field-hint" style={{ color: 'var(--muted)' }}>
            {record.fullName}'s profile, every uploaded scan and the issued documents are deleted for good. This cannot be
            undone. To keep the record but hide it from the list, archive it instead.
          </p>
        }
        confirmLabel="Delete record and files"
        onConfirm={async () => {
          await api(`/interns/${record.id}`, { method: 'DELETE' });
          toast(`${record.fullName}'s record was deleted.`);
          onDeleted?.();
        }}
        onClose={() => setConfirm(null)}
      />
    ) : (
      <ConfirmDialog
        title={record.archived ? 'Restore this record?' : 'Archive this record?'}
        tone="normal"
        message={
          <p className="field-hint" style={{ color: 'var(--muted)' }}>
            {record.archived
              ? `${record.fullName} goes back on the list of current interns.`
              : `${record.fullName} moves to the Archived list. Nothing is deleted, and the submission link stops working.`}
          </p>
        }
        confirmLabel={record.archived ? 'Restore record' : 'Archive record'}
        onConfirm={async () => {
          const saved = await api<InternRecord>(`/interns/${record.id}`, { method: 'PATCH', body: { archived: !record.archived } });
          toast(record.archived ? 'Record restored.' : 'Record archived.');
          onSaved(saved);
        }}
        onClose={() => setConfirm(null)}
      />
    );
  }

  return (
    <Dialog
      title={record ? 'Edit profile' : 'Add intern'}
      description={record ? record.fullName : 'Only the name is needed now. The intern can fill in the rest through their link.'}
      size="wide"
      onClose={onClose}
      footer={
        <>
          {record ? (
            <div className="foot-start">
              <button type="button" className="btn btn-text" onClick={() => setConfirm('archive')} disabled={busy}>
                {record.archived ? 'Restore from archive' : 'Archive'}
              </button>
              <button type="button" className="btn btn-danger-text" onClick={() => setConfirm('delete')} disabled={busy}>
                Delete record
              </button>
            </div>
          ) : null}
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>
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
          <fieldset key={section.title} style={{ border: 0, margin: 0, padding: 0 }}>
            <legend className="section-label">{section.title}</legend>
            <div className="form-grid">
              {section.fields.map((field) => {
                const id = `profile-${field.key}`;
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
                        type={field.type ?? 'text'}
                        inputMode={field.type === 'number' ? 'decimal' : undefined}
                        min={field.type === 'number' ? 0 : undefined}
                        step={field.type === 'number' ? 'any' : undefined}
                        autoComplete={field.autoComplete}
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
        {error && !error.field ? (
          <p className="field-error" role="alert" style={{ marginTop: 12 }}>
            {error.message}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
