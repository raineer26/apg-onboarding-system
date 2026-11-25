import { Award, CalendarDays, CircleCheck, Clock, Pencil, TrendingUp } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import {
  type InternRecord,
  formatDateShort,
  formatHoursMinutes,
  hoursFromParts,
  hoursProgress,
  shownEndText,
} from '@apg/shared';
import { appUrl } from '../apps.ts';
import { api, errorMessage } from '../api.ts';
import { HelpTip } from '../components/HelpTip.tsx';
import { useToast } from '../toasts.tsx';

function HoursTile({ icon, tone, value, label }: { icon: ReactNode; tone: string; value: string; label: string }) {
  return (
    <div className="hours-tile">
      <span className={`hours-icon is-${tone}`} aria-hidden>
        {icon}
      </span>
      <span className="hours-value tabular">{value}</span>
      <span className="hours-label">{label}</span>
    </div>
  );
}

/** Hours typed as hours and minutes, saved as hours. Opens in place, so there is no need to open the whole profile. */
function UpdateHours({ record, onRecord, onDone }: { record: InternRecord; onRecord: (record: InternRecord) => void; onDone: () => void }) {
  const toast = useToast();
  const total = Math.round(record.profile.completedHours * 60);
  const [hours, setHours] = useState(String(Math.floor(total / 60)));
  const [minutes, setMinutes] = useState(String(total % 60));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    const h = Number(hours || 0);
    const m = Number(minutes || 0);
    if (!Number.isFinite(h) || h < 0 || !Number.isInteger(h)) return setError('Hours must be a whole number, 0 or more.');
    if (!Number.isFinite(m) || m < 0 || m > 59 || !Number.isInteger(m)) return setError('Minutes must be 0 to 59.');
    setBusy(true);
    setError('');
    try {
      const saved = await api<InternRecord>(`/interns/${record.id}`, {
        method: 'PATCH',
        body: { completedHours: hoursFromParts(h, m) },
      });
      onRecord(saved);
      toast(`Hours rendered set to ${formatHoursMinutes(saved.profile.completedHours)}.`);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="hours-form" onSubmit={save} noValidate>
      <span className="hours-form-label" id="hours-form-label">
        Hours rendered so far
      </span>
      <div className="hours-form-inputs" role="group" aria-labelledby="hours-form-label">
        <label className="unit-input">
          <input
            className="input tabular"
            inputMode="numeric"
            value={hours}
            onChange={(event) => setHours(event.target.value.replace(/[^\d]/g, ''))}
            aria-label="Hours"
            autoFocus
          />
          <span>h</span>
        </label>
        <label className="unit-input">
          <input
            className="input tabular"
            inputMode="numeric"
            value={minutes}
            onChange={(event) => setMinutes(event.target.value.replace(/[^\d]/g, '').slice(0, 2))}
            aria-label="Minutes"
          />
          <span>m</span>
        </label>
        <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="btn btn-text btn-small" onClick={onDone} disabled={busy}>
          Cancel
        </button>
      </div>
      {error ? (
        <span className="field-error" role="alert">
          {error}
        </span>
      ) : null}
    </form>
  );
}

export function HoursPanel({ record, onRecord }: { record: InternRecord; onRecord: (record: InternRecord) => void }) {
  const [editing, setEditing] = useState(false);
  const progress = hoursProgress(record.profile);
  const pct = progress.percent ?? 0;
  const behind =
    !progress.done && progress.percent !== null && progress.calendarPercent !== null && progress.percent + 5 < progress.calendarPercent;

  let pace: ReactNode = null;
  if (!progress.required) pace = 'Set the required hours in the profile to see progress.';
  else if (progress.done)
    pace = (
      <span className="pace-done">
        Required hours are complete. The Certificate of Completion can be prepared.
        <a className="btn btn-outline btn-small" href={appUrl('certify', `/interns/${record.id}/completion`)}>
          <Award aria-hidden />
          Open in Certify
        </a>
      </span>
    );
  else if (progress.perWeekdayNeeded !== null && progress.weekdaysLeft !== null)
    pace = (
      <>
        About <strong>{formatHoursMinutes(progress.perWeekdayNeeded)}</strong> a weekday to finish by the end date (
        {progress.weekdaysLeft} {progress.weekdaysLeft === 1 ? 'weekday' : 'weekdays'} left).
      </>
    );
  else if (progress.endDate) pace = `The end date has passed with ${formatHoursMinutes(progress.remaining)} still to go.`;
  else if (progress.projectedEnd && progress.pacePerWeekday)
    // No fixed end date: the estimate follows how the intern actually reports.
    pace = (
      <>
        At their pace of about <strong>{formatHoursMinutes(progress.pacePerWeekday)}</strong> a weekday, they should finish around{' '}
        <strong>{formatDateShort(progress.projectedEnd)}</strong>. The estimate moves as their hours come in.
      </>
    );
  else pace = 'Add a start date to estimate when they will finish.';

  return (
    <section className="panel" aria-labelledby="hours-heading">
      <h2 id="hours-heading" className="visually-hidden">
        OJT hours
      </h2>
      {editing ? (
        <UpdateHours record={record} onRecord={onRecord} onDone={() => setEditing(false)} />
      ) : (
        <div className="hours-head">
          <button type="button" className="btn btn-outline btn-small" onClick={() => setEditing(true)} title="Type the hours rendered so far">
            <Pencil aria-hidden />
            Update hours
          </button>
        </div>
      )}

      <div className="hours-tiles">
        <HoursTile icon={<CircleCheck />} tone="success" value={formatHoursMinutes(progress.rendered)} label="Hours rendered" />
        <HoursTile
          icon={<Clock />}
          tone="gold"
          value={progress.required ? formatHoursMinutes(progress.required).replace(/ 00m$/, '') : 'Not set'}
          label="Hours required"
        />
        {/* Without required hours there is nothing to count down from, so no "0h 00m" that looks like done. */}
        <HoursTile icon={<TrendingUp />} tone="amber" value={progress.required ? formatHoursMinutes(progress.remaining) : '—'} label="Remaining" />
        <HoursTile
          icon={<CalendarDays />}
          tone="gold"
          value={progress.percent === null ? '—' : `${progress.percent.toFixed(1)}%`}
          label="Progress"
        />
      </div>

      <div className="hours-progress">
        <div className="hours-progress-head">
          <h3>
            Internship progress
            <HelpTip label="About internship progress">
              The bar shows hours rendered out of hours required. The thin line marks where today falls between the start
              and end dates, so you can see if the intern is keeping pace. Hours are typed in by HR with Update hours.
            </HelpTip>
          </h3>
          {progress.done ? (
            <span className="status is-success">Complete</span>
          ) : behind ? (
            <span className="status is-warning">Behind schedule</span>
          ) : progress.calendarPercent !== null && progress.required ? (
            <span className="status is-success">On track</span>
          ) : null}
        </div>
        <div
          className={`hours-bar${progress.done ? ' is-done' : ''}`}
          role="progressbar"
          aria-label="Hours rendered"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-valuetext={`${formatHoursMinutes(progress.rendered)} of ${formatHoursMinutes(progress.required)}`}
        >
          <span className="hours-bar-fill" style={{ width: `${pct}%` }} />
          {progress.calendarPercent !== null && !progress.done ? (
            <span className="hours-bar-today" style={{ left: `${progress.calendarPercent}%` }} title="Today" />
          ) : null}
        </div>
        <div className="hours-progress-foot tabular">
          <span>{progress.startDate ? formatDateShort(progress.startDate) : 'No start date'}</span>
          <span>{shownEndText(record.profile) ?? 'No end date'}</span>
        </div>
        <p className="hours-pace">{pace}</p>
      </div>
    </section>
  );
}
