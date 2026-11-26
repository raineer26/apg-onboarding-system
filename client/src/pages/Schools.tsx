import { GraduationCap, Mail, MapPin, Pencil, Phone, Plus, Search, UserRound } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import type { SchoolContact, SchoolEntry } from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { ConfirmDialog, Dialog } from '../components/Dialog.tsx';
import { Pager, usePaging } from '../components/Pager.tsx';
import { LoadFailed, Shell, useLoad } from '../components/ui.tsx';
import { Link, useQueryState } from '../router.tsx';
import { useSession } from '../session.tsx';
import { useToast } from '../toasts.tsx';

type SchoolValues = SchoolContact & { name: string };

const EMPTY: SchoolValues = { name: '', coordinator: '', email: '', phone: '', address: '', notes: '' };

const FIELDS: { key: keyof SchoolValues; label: string; span?: 2 | 3; type?: string; autoComplete?: string; placeholder?: string }[] = [
  { key: 'name', label: 'School name', span: 3, autoComplete: 'organization', placeholder: 'e.g. Polytechnic University of the Philippines' },
  { key: 'coordinator', label: 'OJT coordinator', autoComplete: 'off', placeholder: 'Full name' },
  { key: 'email', label: 'Email', type: 'email', autoComplete: 'off' },
  { key: 'phone', label: 'Phone', type: 'tel', autoComplete: 'off' },
  { key: 'address', label: 'Office address', span: 3, autoComplete: 'off' },
];

/** Adds a school to the directory, or changes its details. Gives back the whole directory after saving. */
export function SchoolDialog({
  school,
  defaultName = '',
  onSaved,
  onClose,
}: {
  /** The school to edit; leave out to add one. */
  school?: SchoolEntry | (SchoolContact & { id: number; name: string });
  defaultName?: string;
  onSaved: (list: SchoolEntry[]) => void;
  onClose: () => void;
}) {
  const formId = useId();
  const toast = useToast();
  const { user } = useSession();
  const editing = school && school.id !== null ? (school as SchoolContact & { id: number; name: string }) : null;
  const [values, setValues] = useState<SchoolValues>(() =>
    school ? { name: school.name, coordinator: school.coordinator, email: school.email, phone: school.phone, address: school.address, notes: school.notes } : { ...EMPTY, name: defaultName },
  );
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!values.name.trim()) return setError({ message: 'Type the school name.', field: 'name' });
    setBusy(true);
    setError(null);
    try {
      // Adding details to a school its interns already list: `from` takes those interns along if the name changes.
      const list = editing
        ? await api<SchoolEntry[]>(`/schools/${editing.id}`, { method: 'PATCH', body: values })
        : await api<SchoolEntry[]>('/schools', { method: 'POST', body: { ...values, from: defaultName } });
      toast(editing ? 'School saved.' : renaming ? `Saved. Its interns now show ${values.name.trim()}.` : `${values.name.trim()} added to the directory.`);
      onSaved(list);
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiError ? err.field : undefined });
      setBusy(false);
    }
  }

  // Errors show inside the confirmation.
  async function remove() {
    if (!editing) return;
    const list = await api<SchoolEntry[]>(`/schools/${editing.id}`, { method: 'DELETE' });
    toast(`${editing.name} removed from the directory.`);
    onSaved(list);
  }

  // Renaming a directory school, or adding details to a listed-only school under another name: its interns follow.
  const original = editing ? editing.name : defaultName;
  const renaming = Boolean(original && values.name.trim() && values.name.trim().replace(/\s+/g, ' ').toLowerCase() !== original.trim().replace(/\s+/g, ' ').toLowerCase());

  return (
    <>
      <Dialog
        title={editing ? 'Edit school' : 'Add school'}
        description={editing ? editing.name : 'Interns are linked to a school by the school name on their profile.'}
        size="wide"
        onClose={onClose}
        footer={
          <>
            {editing && user.role === 'admin' ? (
              <span className="foot-start">
                <button type="button" className="btn btn-danger-text" onClick={() => setConfirmRemove(true)} disabled={busy}>
                  Remove from directory
                </button>
              </span>
            ) : null}
            <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" form={formId} className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : editing ? 'Save school' : 'Add school'}
            </button>
          </>
        }
      >
        <form id={formId} onSubmit={submit} noValidate>
          <div className="form-grid">
            {FIELDS.map((field) => {
              const id = `school-${field.key}`;
              const invalid = error?.field === field.key;
              return (
                <div key={field.key} className={`field${field.span === 3 ? ' span-3' : field.span === 2 ? ' span-2' : ''}`}>
                  <label htmlFor={id}>
                    {field.label}
                    {field.key === 'name' ? <span className="required-mark"> (needed)</span> : null}
                  </label>
                  <input
                    id={id}
                    className="input"
                    type={field.type ?? 'text'}
                    autoComplete={field.autoComplete}
                    placeholder={field.placeholder}
                    value={values[field.key]}
                    aria-invalid={invalid}
                    aria-describedby={invalid ? 'school-error' : undefined}
                    onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
                  />
                  {invalid ? (
                    <span id="school-error" className="field-error" role="alert">
                      {error.message}
                    </span>
                  ) : field.key === 'name' && renaming ? (
                    <span className="field-hint">Its interns' profiles will show the new name too.</span>
                  ) : null}
                </div>
              );
            })}
            <div className="field span-3">
              <label htmlFor="school-notes">Notes</label>
              <textarea
                id="school-notes"
                className="textarea"
                rows={3}
                placeholder="e.g. MOA signed until 2027. Send evaluations by email."
                value={values.notes}
                onChange={(event) => setValues((current) => ({ ...current, notes: event.target.value }))}
              />
            </div>
          </div>
          {error && !error.field ? (
            <p className="field-error" role="alert" style={{ marginTop: 12 }}>
              {error.message}
            </p>
          ) : null}
        </form>
      </Dialog>
      {confirmRemove && editing ? (
        <ConfirmDialog
          title="Remove this school?"
          message={`${editing.name} and its coordinator's details leave the directory. Its interns keep the school name on their profiles.`}
          confirmLabel="Remove school"
          onConfirm={remove}
          onClose={() => setConfirmRemove(false)}
        />
      ) : null}
    </>
  );
}

/** The coordinator's name, email, phone and address as a short list (blank parts are left out). */
export function SchoolContactLines({ school }: { school: SchoolContact }) {
  return (
    <ul className="school-contact">
      {school.coordinator ? (
        <li>
          <UserRound aria-hidden />
          <span>{school.coordinator}</span>
        </li>
      ) : null}
      {school.email ? (
        <li>
          <Mail aria-hidden />
          <a href={`mailto:${school.email}`}>{school.email}</a>
        </li>
      ) : null}
      {school.phone ? (
        <li>
          <Phone aria-hidden />
          <a href={`tel:${school.phone.replace(/[^\d+]/g, '')}`}>{school.phone}</a>
        </li>
      ) : null}
      {school.address ? (
        <li>
          <MapPin aria-hidden />
          <span>{school.address}</span>
        </li>
      ) : null}
    </ul>
  );
}

const SHOWN_INTERNS = 6;
const FILTER_DEFAULTS = { q: '' };

/** One school as a card: its name and intern count with Edit at the top, then the coordinator, then the interns. */
function SchoolCard({ school, onEdit }: { school: SchoolEntry; onEdit: () => void }) {
  const [showAll, setShowAll] = useState(false);
  const current = school.interns.filter((intern) => !intern.archived);
  const archived = school.interns.length - current.length;
  const listed = school.id !== null;
  const hasContact = Boolean(school.coordinator || school.email || school.phone || school.address);
  const shown = showAll ? school.interns : current.slice(0, SHOWN_INTERNS);
  const hidden = school.interns.length - shown.length;

  return (
    <li className={`panel school-card${listed ? '' : ' is-unlisted'}`}>
      <div className="school-card-head">
        <span className="school-mark" aria-hidden>
          <GraduationCap />
        </span>
        <div className="school-title">
          <h2 className="school-name">{school.name}</h2>
          <p className="school-count">
            {current.length} {current.length === 1 ? 'intern' : 'interns'}
            {archived ? <span> · {archived} archived</span> : null}
            {!listed ? (
              <span className="school-badge" title="Interns list this school, but it is not in the directory yet">
                Not in the directory yet
              </span>
            ) : null}
          </p>
        </div>
        <button type="button" className="btn btn-small btn-outline" onClick={onEdit}>
          <Pencil aria-hidden />
          {listed ? 'Edit' : 'Add details'}
        </button>
      </div>
      <div className="school-card-body">
        <section className="school-block" aria-label={`OJT coordinator of ${school.name}`}>
          <h3 className="school-label">OJT coordinator</h3>
          {hasContact ? (
            <SchoolContactLines school={school} />
          ) : (
            <p className="school-missing">
              No details yet.{' '}
              <button type="button" className="link-button" onClick={onEdit}>
                Add the coordinator
              </button>
            </p>
          )}
          {school.notes ? <p className="school-notes">{school.notes}</p> : null}
        </section>
        <section className="school-block" aria-label={`Interns from ${school.name}`}>
          <h3 className="school-label">Interns</h3>
          {shown.length ? (
            <ul className="school-intern-list">
              {shown.map((intern) => (
                <li key={intern.id}>
                  <Link to={`/interns/${intern.id}`} className={`school-intern${intern.archived ? ' is-archived' : ''}`} title={intern.archived ? 'Archived' : undefined}>
                    {intern.name}
                  </Link>
                </li>
              ))}
              {hidden > 0 ? (
                <li>
                  <button type="button" className="school-intern is-more" onClick={() => setShowAll(true)}>
                    +{hidden} more
                  </button>
                </li>
              ) : null}
            </ul>
          ) : (
            <p className="school-missing">No interns from this school yet.</p>
          )}
        </section>
      </div>
    </li>
  );
}

/** The school directory: each school's OJT coordinator and how to reach them, with the school's interns. */
export function SchoolsPage() {
  const { result, reload, setData } = useLoad((signal) => api<SchoolEntry[]>('/schools', { signal }), [], 'schools');
  const [filters, update] = useQueryState(FILTER_DEFAULTS);
  const [editing, setEditing] = useState<SchoolEntry | 'new' | null>(null);

  const schools = result.state === 'ready' ? result.data : [];
  const words = filters.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = schools.filter((school) => {
    if (!words.length) return true;
    const text = `${school.name} ${school.coordinator} ${school.email} ${school.phone} ${school.address} ${school.notes} ${school.interns.map((i) => i.name).join(' ')}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const unlisted = schools.filter((school) => school.id === null).length;
  const paging = usePaging(shown, filters.q, 'schools');

  return (
    <Shell
      title="Schools"
      description={result.state === 'ready' ? `${schools.length} ${schools.length === 1 ? 'school' : 'schools'}` : undefined}
      toolbar={
        <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
          <Plus aria-hidden />
          Add school
        </button>
      }
    >
      {result.state === 'failed' ? <LoadFailed error={result.error} onRetry={reload} /> : null}

      {schools.length ? (
        <section className="filter-bar" aria-label="Search schools">
          <div className="filter-row">
            <label className="search">
              <span className="visually-hidden">Search schools</span>
              <Search aria-hidden />
              <input
                className="input"
                type="search"
                placeholder="Search a school, coordinator or intern…"
                value={filters.q}
                onChange={(event) => update({ q: event.target.value })}
              />
            </label>
            {unlisted ? (
              <p className="filter-note">
                {unlisted} {unlisted === 1 ? 'school needs' : 'schools need'} coordinator details.
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="school-directory" aria-busy={result.state === 'loading'} aria-label="Schools">
        {result.state === 'ready' && !schools.length ? (
          <div className="panel school-panel">
            <div className="empty-state">
              <GraduationCap aria-hidden />
              <p>No schools yet.</p>
              <p>Add a school with its OJT coordinator, or they appear here once interns fill in their school.</p>
            </div>
          </div>
        ) : result.state === 'ready' && !shown.length ? (
          <div className="panel school-panel">
            <div className="empty-state">
              <Search aria-hidden />
              <p>No school matches “{filters.q.trim()}”.</p>
            </div>
          </div>
        ) : (
          <>
            <ul className="school-grid">
              {paging.rows.map((school) => (
                <SchoolCard key={`${school.id ?? 'new'}-${school.name}`} school={school} onEdit={() => setEditing(school)} />
              ))}
            </ul>
            <Pager paging={paging} noun="schools" />
          </>
        )}
      </section>

      {editing ? (
        <SchoolDialog
          school={editing === 'new' ? undefined : editing.id === null ? undefined : editing}
          defaultName={editing !== 'new' && editing.id === null ? editing.name : ''}
          onSaved={(list) => {
            setData(list);
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </Shell>
  );
}
