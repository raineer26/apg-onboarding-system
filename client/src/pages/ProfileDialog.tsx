import { type FormEvent, useEffect, useState } from 'react';
import {
  EMPTY_PROFILE,
  GENDER_OPTIONS,
  type InternProfile,
  type InternRecord,
  PROFILE_FIELD_LABELS,
  type ProfileField,
  type SchoolEntry,
  normalizeEmployeeId,
} from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { Dialog } from '../components/Dialog.tsx';
import { LockedField } from '../components/LockedField.tsx';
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
      { key: 'school', span: 3, autoComplete: 'off', hint: 'Suggestions come from the school directory, so the coordinator shows on the record.' },
      { key: 'course', span: 3 },
    ],
  },
  {
    title: 'Internship at APG',
    fields: [
      { key: 'employeeId', autoComplete: 'off', hint: 'Same as in the attendance system, e.g. APG-2026-108.' },
      { key: 'department', hint: 'As in the attendance system, e.g. IT / Marketing Associate.' },
      { key: 'supervisor' },
      { key: 'requiredHours', type: 'number' },
      { key: 'startDate', type: 'date' },
      { key: 'endDate', type: 'date' },
    ],
  },
];

interface Props {
  record?: InternRecord;
  onClose: () => void;
  onSaved: (record: InternRecord) => void;
}

/** Add or edit an intern's profile. Archive and Delete are in the record's More menu. */
export function ProfileDialog({ record, onClose, onSaved }: Props) {
  const toast = useToast();
  const [values, setValues] = useState<FormValues>(() => toForm(record?.profile ?? EMPTY_PROFILE));
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const formId = 'profile-form';
  const [schoolNames, setSchoolNames] = useState<string[]>([]);

  // Names from the school directory, offered as the school is typed.
  useEffect(() => {
    const controller = new AbortController();
    api<SchoolEntry[]>('/schools', { signal: controller.signal })
      .then((list) => setSchoolNames(list.map((school) => school.name)))
      .catch(() => {});
    return () => controller.abort();
  }, []);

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

  return (
    <Dialog
      title={record ? 'Edit profile' : 'Add intern'}
      description={record ? record.fullName : 'Only the name is needed now. The intern can fill in the rest through their link.'}
      size="wide"
      onClose={onClose}
      footer={
        <>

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
                return (
                  <div key={field.key} className={`field${field.span === 2 ? ' span-2' : field.span === 3 ? ' span-3' : ''}`}>
                    <label htmlFor={id}>
                      {PROFILE_FIELD_LABELS[field.key]}
                      {field.required ? <span className="required-mark"> (needed)</span> : null}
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
                        list={field.key === 'school' && schoolNames.length ? 'profile-school-names' : undefined}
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
        {error && !error.field ? (
          <p className="field-error" role="alert" style={{ marginTop: 12 }}>
            {error.message}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
