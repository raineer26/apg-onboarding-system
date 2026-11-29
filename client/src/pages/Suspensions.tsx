import { useState } from 'react';
import {
  type InternRecord,
  type Suspension,
  WEEKDAYS,
  WORK_DAY_LABELS,
  type WorkDay,
  currentSuspensions,
  dayList,
  suspensionState,
  suspensionText,
  todayIso,
} from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { ConfirmDialog, Dialog } from '../components/Dialog.tsx';
import { useToast } from '../toasts.tsx';

// Suspensions on an intern's record: rare (after lates), so a line above the tabs while one runs or is coming up, and
// a small form under More → Suspend.

/** The red line above the record's tabs, one per suspension running now or still to come. */
export function SuspensionNotices({ record, onRecord }: { record: InternRecord; onRecord: (record: InternRecord) => void }) {
  const toast = useToast();
  const [lifting, setLifting] = useState<Suspension | null>(null);
  const current = currentSuspensions(record.suspensions);
  if (!current.length) return null;
  return (
    <>
      {current.map((item) => (
        <p key={item.id} className="record-suspension" role="status">
          <strong>{suspensionState(item) === 'active' ? 'Suspended' : 'Suspension ahead'}</strong>
          <span>
            {suspensionText(item)}
            {item.reason ? ` · ${item.reason}` : ''}
          </span>
          <button type="button" className="btn btn-text btn-small" onClick={() => setLifting(item)}>
            Lift
          </button>
        </p>
      ))}
      {lifting ? (
        <ConfirmDialog
          title="Lift this suspension?"
          tone="normal"
          confirmLabel="Lift suspension"
          message={
            <p className="field-hint" style={{ color: 'var(--muted)' }}>
              {suspensionText(lifting)}.{' '}
              {/* As the server does it: one that started before today ends yesterday; one starting today or later goes. */}
              {lifting.startsOn < todayIso() ? 'It stops now. The days already served stay on the record.' : 'It has not been served yet, so it is removed.'}
            </p>
          }
          onClose={() => setLifting(null)}
          onConfirm={async () => {
            onRecord(await api<InternRecord>(`/interns/${record.id}/suspensions/${lifting.id}/lift`, { method: 'POST' }));
            toast('Suspension lifted.');
          }}
        />
      ) : null}
    </>
  );
}

/** More → Suspend: which weekdays, from when, until when (or until lifted), and why. */
export function SuspendDialog({ record, onClose, onSaved }: { record: InternRecord; onClose: () => void; onSaved: (record: InternRecord) => void }) {
  const toast = useToast();
  const [days, setDays] = useState<WorkDay[]>([]);
  const [startsOn, setStartsOn] = useState(todayIso());
  const [endsOn, setEndsOn] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const toggle = (day: WorkDay) => setDays((current) => dayList(current.includes(day) ? current.filter((item) => item !== day) : [...current, day]));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const saved = await api<InternRecord>(`/interns/${record.id}/suspensions`, { method: 'POST', body: { days, startsOn, endsOn: endsOn || null, reason } });
      toast(`${record.fullName} is suspended.`);
      onSaved(saved);
    } catch (err) {
      setError({ field: err instanceof ApiError ? err.field : undefined, message: errorMessage(err) });
      setBusy(false);
    }
  }

  const fieldError = (field: string) =>
    error?.field === field ? (
      <span className="field-error" role="alert">
        {error.message}
      </span>
    ) : null;

  return (
    <Dialog
      title="Suspend intern"
      description={`${record.fullName} may not come in on the days chosen, until the last day or until you lift it.`}
      onClose={busy ? () => {} : onClose}
      dirty={!busy && (days.length > 0 || startsOn !== todayIso() || endsOn !== '' || reason.trim() !== '')}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy} data-dismiss>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy || !days.length}>
            {busy ? 'Saving…' : 'Suspend'}
          </button>
        </>
      }
    >
      <div className="suspend-form">
        <div className="field">
          <span className="field-label" id="suspend-days-label">
            Days
          </span>
          <div className="workday-picker" role="group" aria-labelledby="suspend-days-label">
            {WEEKDAYS.map((day) => (
              <button
                key={day}
                type="button"
                className={`workday${days.includes(day) ? ' is-on' : ''}`}
                aria-pressed={days.includes(day)}
                aria-label={WORK_DAY_LABELS[day].long}
                onClick={() => toggle(day)}
              >
                {WORK_DAY_LABELS[day].short}
              </button>
            ))}
          </div>
          {fieldError('days') ?? <span className="field-hint">Every week on these days, e.g. every Tuesday.</span>}
        </div>
        <div className="suspend-dates">
          <label className="field">
            <span className="field-label">First day</span>
            <input className="input" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
            {fieldError('startsOn')}
          </label>
          <label className="field">
            <span className="field-label">
              Last day <span className="optional">(optional)</span>
            </span>
            <input className="input" type="date" value={endsOn} min={startsOn || undefined} onChange={(event) => setEndsOn(event.target.value)} />
            {fieldError('endsOn') ?? <span className="field-hint">Empty: until you lift it.</span>}
          </label>
        </div>
        <label className="field">
          <span className="field-label">
            Reason <span className="optional">(optional)</span>
          </span>
          <input className="input" type="text" maxLength={200} placeholder="e.g. 3 lates" value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
        {error && !['days', 'startsOn', 'endsOn'].includes(error.field ?? '') ? (
          <p className="field-error" role="alert">
            {error.message}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
