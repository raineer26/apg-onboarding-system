import { Archive, Award, Gauge, Hourglass } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  type FileInfo,
  type InternRecord,
  formatDateShort,
  formatHoursMinutes,
  formatWorkDays,
  hoursFromParts,
  hoursProgress,
  shownEndText,
  todayIso,
} from '@apg/shared';
import { appUrl } from '../apps.ts';
import { api, errorMessage } from '../api.ts';
import { HelpTip } from '../components/HelpTip.tsx';
import { useConfirm } from '../components/Dialog.tsx';
import { ProposalNotices } from '../components/ProfileProposals.tsx';
import { GoogleReviewsCard } from './GoogleReviewsCard.tsx';
import { InternshipStatusText } from '../components/ui.tsx';
import { useToast } from '../toasts.tsx';

/** Hours typed as hours and minutes, saved as hours. Opens in place, so there is no need to open the whole profile. */
function UpdateHours({ record, onRecord, onDone }: { record: InternRecord; onRecord: (record: InternRecord) => void; onDone: () => void }) {
  const toast = useToast();
  const total = Math.round(record.profile.completedHours * 60);
  const [hours, setHours] = useState(String(Math.floor(total / 60)));
  const [minutes, setMinutes] = useState(String(total % 60));
  // The day these hours are counted up to: today, or earlier when the hours come from a sheet a few days old.
  const [asOf, setAsOf] = useState(todayIso());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    const h = Number(hours || 0);
    const m = Number(minutes || 0);
    if (!Number.isFinite(h) || h < 0 || !Number.isInteger(h)) return setError('Hours must be a whole number, 0 or more.');
    if (!Number.isFinite(m) || m < 0 || m > 59 || !Number.isInteger(m)) return setError('Minutes must be 0 to 59.');
    if (!asOf || asOf > todayIso()) return setError('Choose the day these hours are counted up to (today or earlier).');
    setBusy(true);
    setError('');
    try {
      const saved = await api<InternRecord>(`/interns/${record.id}`, {
        method: 'PATCH',
        body: { completedHours: hoursFromParts(h, m), hoursAsOf: asOf },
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
        <label className="hours-asof">
          <span>as of</span>
          <input className="input" type="date" value={asOf} max={todayIso()} onChange={(event) => setAsOf(event.target.value)} aria-label="Counted up to this day" />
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

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * A number that glides to its target: from 0 when the tab opens, and from the old value when it changes (after Update
 * hours). Starts a moment late so it plays after the panel has faded in. Jumps straight there when the computer asks
 * for less motion.
 */
function useGlide(target: number, duration = 950, delay = 160): number {
  const [value, setValue] = useState(() => (reducedMotion() ? target : 0));
  const current = useRef(value);
  useEffect(() => {
    if (reducedMotion()) {
      current.current = target;
      setValue(target);
      return;
    }
    const from = current.current;
    const begin = performance.now() + delay;
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - begin) / duration));
      const eased = 1 - Math.pow(1 - t, 3);
      current.current = from + (target - from) * eased;
      setValue(current.current);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, duration, delay]);
  return value;
}

/** A gold ring filling up with the share of the required hours done (green when complete). */
function ProgressRing({ percent, done }: { percent: number | null; done: boolean }) {
  const radius = 52;
  const length = 2 * Math.PI * radius;
  const target = Math.max(0, Math.min(100, percent ?? 0));
  const value = useGlide(target);
  const settled = Math.abs(value - target) < 0.05;
  const finalText = `${target === 100 || target === 0 ? target : target.toFixed(1)}%`;
  const shown = percent === null ? '—' : settled ? finalText : `${value.toFixed(1)}%`;
  return (
    <div className={`hours-ring${done ? ' is-done' : ''}`} role="img" aria-label={percent === null ? 'Progress not known yet' : `${finalText} of the required hours`}>
      <svg viewBox="0 0 120 120" aria-hidden>
        <defs>
          <linearGradient id="hours-ring-gold" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f2d47a" />
            <stop offset="1" stopColor="#b08d46" />
          </linearGradient>
          <linearGradient id="hours-ring-green" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#a7dcb2" />
            <stop offset="1" stopColor="#5f9a6e" />
          </linearGradient>
        </defs>
        <circle className="hours-ring-track" cx="60" cy="60" r={radius} />
        <circle
          className="hours-ring-fill"
          cx="60"
          cy="60"
          r={radius}
          stroke={`url(#hours-ring-${done ? 'green' : 'gold'})`}
          strokeDasharray={length}
          strokeDashoffset={length * (1 - value / 100)}
          transform="rotate(-90 60 60)"
        />
      </svg>
      <span className="hours-ring-label">
        <strong className="tabular">{shown}</strong>
        <span>done</span>
      </span>
    </div>
  );
}

/**
 * The OJT details tab: the internship (dates and status, batch, work days), then how many hours are
 * left, as a ring, and the pace. Hours rendered of required also sit beside the intern's name. Update hours sits on
 * the tab row; while it is open, the form shows here.
 */
/** The internship in one line: dates, status, batch and work days. */
function OjtFacts({ record }: { record: InternRecord }) {
  const p = record.profile;
  const empty = (text: string) => <span className="is-empty">{text}</span>;
  // An estimated end ("Dec 23, 2026 (est.)") shows "est." quieter than the date.
  const end = shownEndText({ ...p, hoursAsOf: record.hoursAsOf });
  const estimated = end?.endsWith(' (est.)') ?? false;
  return (
    <dl className="ojt-facts">
      <div className="ojt-fact is-dates">
        <dt>Internship</dt>
        <dd className="tabular">
          {p.startDate || p.endDate ? (
            <>
              {p.startDate ? formatDateShort(p.startDate) : 'No start date'} – {estimated ? end!.slice(0, -7) : (end ?? 'no end date')}
              {estimated ? <span className="ojt-est">est.</span> : null}
            </>
          ) : (
            empty('No dates yet')
          )}
        </dd>
      </div>
      <div className="ojt-fact">
        <dt>Status</dt>
        <dd>
          <InternshipStatusText status={record.internshipStatus} />
        </dd>
      </div>
      <div className="ojt-fact">
        <dt>Batch</dt>
        <dd>{p.batch ? `Batch ${p.batch}` : empty('Not set')}</dd>
      </div>
      <div className="ojt-fact">
        <dt>Work days</dt>
        <dd>{p.workDays.length ? formatWorkDays(p.workDays) : empty('Not recorded')}</dd>
      </div>
    </dl>
  );
}

export function HoursPanel({
  record,
  onRecord,
  onView,
  editing,
  onEditDone,
}: {
  record: InternRecord;
  onRecord: (record: InternRecord) => void;
  /** Opens a stored file (a review's screenshot) in the record's viewer. */
  onView: (viewing: { file: FileInfo; title: string }) => void;
  editing: boolean;
  onEditDone: () => void;
}) {
  const toast = useToast();
  const [confirmElement, confirm] = useConfirm();
  const [closing, setClosing] = useState(false);
  const progress = hoursProgress({ ...record.profile, hoursAsOf: record.hoursAsOf });
  const behind =
    !progress.done && progress.percent !== null && progress.calendarPercent !== null && progress.percent + 5 < progress.calendarPercent;
  const required = progress.required ? formatHoursMinutes(progress.required).replace(/ 00m$/, '') : null;
  // An internship HR marked as ended (completed, incomplete, terminated) has no pace to keep.
  const ended = Boolean(record.profile.outcome);
  // The Certificate of Completion, once issued in Certify, uploaded, or recorded as given before the system.
  const coc = record.documents.find((doc) => doc.key === 'coc');
  const cocDone = Boolean(coc?.file || coc?.source === 'outside');
  const cocDay = coc?.file ? coc.file.uploadedAt.slice(0, 10) : (coc?.issuedOn ?? null);

  /** The last step in one go: marks the internship Completed and moves the record to Past interns, with Undo. */
  async function completeAndArchive() {
    const first = record.profile.firstName || 'this intern';
    const yes = await confirm({
      title: `Mark ${first}'s internship as Completed?`,
      message: (
        <p style={{ color: 'var(--muted)' }}>
          The status becomes Completed and the record moves to Past interns. Nothing is deleted, and Undo in the message that follows puts both back.
        </p>
      ),
      confirmLabel: 'Mark Completed and archive',
      tone: 'normal',
    });
    if (!yes) return;
    const before = { outcome: record.profile.outcome, archived: record.archived };
    setClosing(true);
    try {
      onRecord(await api<InternRecord>(`/interns/${record.id}`, { method: 'PATCH', body: { outcome: 'completed', archived: true } }));
      toast(`${record.fullName}'s internship is marked Completed and moved to Past interns.`, 'success', {
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              onRecord(await api<InternRecord>(`/interns/${record.id}`, { method: 'PATCH', body: before }));
            } catch (error) {
              toast(errorMessage(error), 'error');
            }
          },
        },
      });
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setClosing(false);
    }
  }

  // The pace card's big figure: the hours a weekday needed to finish by a set end date, or else the pace so far.
  const weekday =
    progress.perWeekdayNeeded !== null && progress.endDate
      ? { value: progress.perWeekdayNeeded, label: `a work day needed to finish by ${formatDateShort(progress.endDate)}` }
      : progress.pacePerWeekday !== null
        ? { value: progress.pacePerWeekday, label: 'a work day, their pace so far' }
        : null;

  let note: ReactNode = null;
  if (!progress.required) note = 'Set the required hours in the profile to see the progress and the pace.';
  else if (progress.done) note = null;
  else if (progress.perWeekdayNeeded !== null && progress.weekdaysLeft !== null)
    note = `${progress.weekdaysLeft} ${progress.weekdaysLeft === 1 ? 'work day' : 'work days'} left until the end date.`;
  else if (progress.endDate) note = `The end date has passed with ${formatHoursMinutes(progress.remaining)} still to go.`;
  else if (progress.projectedEnd)
    // No fixed end date: the estimate follows how the intern actually reports.
    note = (
      <>
        At this pace they should finish around <strong>{formatDateShort(progress.projectedEnd)}</strong>. The estimate moves as their
        hours come in.
      </>
    );
  else note = 'Add a start date to estimate when they will finish.';

  return (
    <section className="panel hours-panel" aria-labelledby="hours-heading">
      {confirmElement}
      <h2 id="hours-heading" className="visually-hidden">
        OJT details
      </h2>
      <ProposalNotices record={record} onRecord={onRecord} />
      <OjtFacts record={record} />
      {editing ? <UpdateHours record={record} onRecord={onRecord} onDone={onEditDone} /> : null}

      <div className={`hours-overview${ended && !progress.done ? ' is-single' : ''}`}>
        <div className="hours-card hours-ring-card">
          <ProgressRing percent={progress.percent} done={progress.done} />
          <div className="hours-figure">
            <span className="hours-kicker">
              <Hourglass aria-hidden />
              Remaining
            </span>
            {/* Without required hours there is nothing to count down from, so no "0h 00m" that looks like done. */}
            <span className="hours-big tabular">{progress.required ? formatHoursMinutes(progress.remaining) : '—'}</span>
            <span className="hours-small">{required ? `of ${required} required` : 'Required hours not set'}</span>
            {progress.hoursAsOf && progress.rendered ? (
              <span className="hours-asof-note" title="The day the hours rendered were counted up to. Pace and the estimate count from it.">
                Hours as of {formatDateShort(progress.hoursAsOf)}
              </span>
            ) : null}
          </div>
        </div>

        {progress.done && cocDone ? (
          // The certificate is done: what is left is marking the internship Completed (then archiving the record).
          <div className="hours-card hours-pace-card is-done">
            <div className="hours-card-head">
              <span className="hours-kicker">
                <Award aria-hidden />
                {record.profile.outcome === 'completed' ? 'Certificate of Completion' : 'Next step'}
              </span>
              <span className="status is-success">
                {record.profile.outcome === 'completed' ? 'Internship completed' : coc?.source === 'outside' ? 'Certificate given' : 'Certificate issued'}
              </span>
            </div>
            {record.profile.outcome === 'completed' ? (
              <>
                <span className="hours-big is-text">{coc?.source === 'outside' ? 'Given' : 'Issued'}</span>
                <span className="hours-small">
                  {cocDay ? `On ${formatDateShort(cocDay)}. ` : ''}
                  {record.archived ? 'The record is in Past interns.' : 'The internship is complete.'}
                </span>
              </>
            ) : (
              <>
                <span className="hours-big is-text">Mark as Completed</span>
                <span className="hours-small">
                  The certificate was {coc?.source === 'outside' ? 'given' : 'issued'}
                  {cocDay ? ` on ${formatDateShort(cocDay)}` : ''}. Close the internship and move the record to Past interns.
                </span>
                <div className="hours-card-action">
                  <button type="button" className="btn btn-primary btn-small" onClick={() => void completeAndArchive()} disabled={closing}>
                    <Archive aria-hidden />
                    {closing ? 'Saving…' : 'Mark Completed and archive'}
                  </button>
                </div>
              </>
            )}
          </div>
        ) : progress.done && record.reviews.asked && !record.reviews.cleared ? (
          // Hours done, but the Google reviews come first: the certificate waits for them (see the card below).
          <div className="hours-card hours-pace-card is-done">
            <div className="hours-card-head">
              <span className="hours-kicker">
                <Award aria-hidden />
                Next step
              </span>
              <span className={`status ${record.reviews.toCheck ? 'is-warning' : 'is-muted'}`}>
                {record.reviews.toCheck ? `${record.reviews.toCheck} to check` : 'Waiting for the intern'}
              </span>
            </div>
            <span className="hours-big is-text">Google reviews</span>
            <span className="hours-small">
              {record.reviews.done} of {record.reviews.total} checked. The Certificate of Completion can be prepared in APG Certify once every review below is
              verified or waived.
            </span>
          </div>
        ) : progress.done ? (
          // Hours done: the card turns into the next step.
          <div className="hours-card hours-pace-card is-done">
            <div className="hours-card-head">
              <span className="hours-kicker">
                <Award aria-hidden />
                Next step
              </span>
              <span className="status is-success">Hours complete</span>
            </div>
            <span className="hours-big is-text">Certificate of Completion</span>
            <span className="hours-small">The required hours are complete, so it can be prepared in APG Certify.</span>
            <div className="hours-card-action">
              <a className="btn btn-outline btn-small" href={appUrl('certify', `/interns/${record.id}/completion`)}>
                <Award aria-hidden />
                Open in Certify
              </a>
            </div>
          </div>
        ) : ended ? null : (
          <div className={`hours-card hours-pace-card${behind ? ' is-behind' : ''}`}>
            <div className="hours-card-head">
              <span className="hours-card-title">
                <span className="hours-kicker">
                  <Gauge aria-hidden />
                  Pace
                </span>
                <HelpTip label="About the pace">
                  The pace is the hours rendered so far over the work days since the start date (Monday to Friday unless the profile says otherwise). With an end date set, it shows
                  the hours a work day still needed, and On track or Behind schedule compares the hours with how much of the
                  internship has passed. Hours are typed in by HR with Update hours.
                </HelpTip>
              </span>
              {behind ? (
                <span className="status is-warning">Behind schedule</span>
              ) : progress.calendarPercent !== null && progress.required ? (
                <span className="status is-success">On track</span>
              ) : progress.projectedEnd ? (
                <span className="status is-gold">Estimated finish</span>
              ) : null}
            </div>
            {weekday ? (
              <>
                <span className="hours-big tabular">{formatHoursMinutes(weekday.value)}</span>
                <span className="hours-small">{weekday.label}</span>
              </>
            ) : null}
            {note ? <p className="hours-pace">{note}</p> : null}
          </div>
        )}
      </div>
      <GoogleReviewsCard record={record} onRecord={onRecord} onView={onView} />
    </section>
  );
}
