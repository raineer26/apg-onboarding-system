import { Award, CalendarClock, ChevronDown, CircleCheck, FileWarning, Hourglass, Link2, ScanLine } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { AttentionItem, AttentionKey } from '@apg/shared';
import { api } from '../api.ts';
import { useLoad } from '../components/ui.tsx';
import { Link } from '../router.tsx';

interface Line {
  icon: ReactNode;
  /** The full sentence, shown with the names. */
  title: (count: number) => string;
  /** A few words for the one-line strip. */
  short: (count: number) => string;
  /** The button on the full line; lines without one only open the names. */
  action?: string;
}

const LINES: Record<AttentionKey, Line> = {
  certificate: {
    icon: <Award aria-hidden />,
    title: (n) => `${n} finished ${n === 1 ? 'intern has' : 'interns have'} no certificate yet`,
    short: (n) => (n === 1 ? 'needs a certificate' : 'need certificates'),
    action: 'Open certificates',
  },
  physical: {
    icon: <FileWarning aria-hidden />,
    title: (n) => `${n} ${n === 1 ? 'intern owes' : 'interns owe'} paper copies`,
    short: (n) => (n === 1 ? 'owes paper copies' : 'owe paper copies'),
    action: 'Show them',
  },
  scan: {
    icon: <ScanLine aria-hidden />,
    title: (n) => `${n} ${n === 1 ? 'intern is' : 'interns are'} missing scanned copies`,
    short: () => 'missing scans',
    action: 'Show them',
  },
  links: {
    icon: <Link2 aria-hidden />,
    title: (n) => `${n} intern ${n === 1 ? 'link stops' : 'links stop'} in the next 3 days`,
    short: (n) => (n === 1 ? 'link stops soon' : 'links stop soon'),
  },
  behind: {
    icon: <Hourglass aria-hidden />,
    title: (n) => `${n} ${n === 1 ? 'intern is' : 'interns are'} behind on hours`,
    short: () => 'behind on hours',
    action: 'Show them',
  },
  ending: {
    icon: <CalendarClock aria-hidden />,
    title: (n) => `${n} ${n === 1 ? 'internship ends' : 'internships end'} within 30 days`,
    short: () => 'ending soon',
    action: 'Show them',
  },
};

const OPEN_KEY = 'apg:attention-open';

function readOpen(): boolean {
  try {
    return window.localStorage.getItem(OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * "Needs attention": one line of counts above the intern list. Each count filters the list (or opens Certificates);
 * "Show names" opens the full lines with names, and stays open or closed as HR left it.
 * `version` changes when the list changes, so the counts refresh with it. `active` is the count whose filter is on.
 */
export function AttentionPanel({
  version,
  active,
  onAction,
}: {
  version: unknown;
  active: AttentionKey | null;
  onAction: (key: AttentionKey) => void;
}) {
  const { result } = useLoad((signal) => api<AttentionItem[]>('/attention', { signal }), [version], 'attention');
  const [open, setOpenState] = useState(readOpen);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    try {
      window.localStorage.setItem(OPEN_KEY, next ? '1' : '0');
    } catch {
      // Storage can be blocked; it still opens for this visit.
    }
  };

  if (result.state !== 'ready') return null;
  const items = result.data;
  if (!items.length) {
    return (
      <div className="attention-clear">
        <CircleCheck aria-hidden />
        Nothing needs attention right now. Every intern is up to date.
      </div>
    );
  }

  return (
    <section className={`attention${open ? ' is-open' : ''}`} aria-labelledby="attention-heading">
      <div className="attention-bar">
        <h2 id="attention-heading" className="attention-heading">
          Needs attention
        </h2>
        <ul className="attention-chips">
          {items.map((item) => {
            const line = LINES[item.key];
            const filters = Boolean(line.action) && item.key !== 'certificate';
            return (
              <li key={item.key}>
                <button
                  type="button"
                  className={`attention-chip is-${item.tone}`}
                  title={`${line.title(item.count)}. ${
                    item.key === 'certificate' ? 'Opens Certificates.' : filters ? (active === item.key ? 'Press again to show everyone.' : 'Shows them in the list.') : 'Shows their names.'
                  }`}
                  aria-pressed={filters ? active === item.key : undefined}
                  onClick={() => (line.action ? onAction(item.key) : setOpen(true))}
                >
                  {line.icon}
                  <strong className="tabular">{item.count}</strong>
                  {line.short(item.count)}
                </button>
              </li>
            );
          })}
        </ul>
        <button type="button" className="btn btn-text btn-small attention-toggle" aria-expanded={open} aria-controls="attention-lines" onClick={() => setOpen(!open)}>
          {open ? 'Hide names' : 'Show names'}
          <ChevronDown aria-hidden />
        </button>
      </div>

      {open ? (
        <ul className="attention-list" id="attention-lines">
          {items.map((item) => {
            const line = LINES[item.key];
            const shown = item.interns.slice(0, 3);
            return (
              <li key={item.key} className={`attention-item is-${item.tone}`}>
                <span className="attention-icon">{line.icon}</span>
                <span className="attention-text">
                  <strong>{line.title(item.count)}</strong>
                  <span className="attention-names">
                    {shown.map((intern, index) => (
                      <span key={intern.id}>
                        {index ? ' · ' : ''}
                        <Link to={`/interns/${intern.id}`} title={intern.note}>
                          {intern.name}
                        </Link>
                        <span className="attention-note"> ({intern.note})</span>
                      </span>
                    ))}
                    {item.count > shown.length ? <span> and {item.count - shown.length} more</span> : null}
                  </span>
                </span>
                {line.action ? (
                  <button type="button" className="btn btn-outline btn-small" onClick={() => onAction(item.key)}>
                    {active === item.key ? 'Show everyone' : line.action}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
