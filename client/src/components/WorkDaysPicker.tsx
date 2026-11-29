import { WORK_DAYS, WORK_DAY_LABELS, type WorkDay, dayList, formatWorkDays } from '@apg/shared';

interface Props {
  id: string;
  /** The days as stored: "mon,tue,wed", or empty when not recorded (some past interns). */
  value: string;
  onChange: (value: string) => void;
}

/** The days an intern is in, as a button per day. Once set, at least one stays on. */
export function WorkDaysPicker({ id, value, onChange }: Props) {
  const days = dayList(value.split(','));
  const toggle = (day: WorkDay) => {
    const next = days.includes(day) ? days.filter((item) => item !== day) : [...days, day];
    if (next.length) onChange(dayList(next).join(','));
  };
  return (
    <div className="workday-picker" role="group" aria-labelledby={`${id}-label`} id={id}>
      {WORK_DAYS.map((day) => (
        <button
          key={day}
          type="button"
          className={`workday${days.includes(day) ? ' is-on' : ''}`}
          aria-pressed={days.includes(day)}
          aria-label={WORK_DAY_LABELS[day].long}
          title={WORK_DAY_LABELS[day].long}
          onClick={() => toggle(day)}
        >
          {WORK_DAY_LABELS[day].short}
        </button>
      ))}
      <span className="workday-summary" aria-live="polite">
        {days.length ? formatWorkDays(days) : 'Not recorded'}
      </span>
    </div>
  );
}
