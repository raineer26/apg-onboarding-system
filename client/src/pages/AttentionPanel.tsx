import { Award, CalendarClock, CircleCheck, FileWarning, Hourglass, Link2, ScanLine, Star } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { AttentionItem, AttentionKey } from '@apg/shared';
import { api } from '../api.ts';
import { useLoad } from '../components/ui.tsx';
import { Link } from '../router.tsx';
import './attention.css';

interface Line {
  icon: ReactNode;
  /** The full sentence, at the top of the card. */
  title: (count: number) => string;
  /** A few words for the strip. */
  short: (count: number) => string;
  /** What pressing the count does; lines without one only show their card. */
  action?: string;
}

const LINES: Record<AttentionKey, Line> = {
  certificate: {
    icon: <Award aria-hidden />,
    title: (n) => `${n} finished ${n === 1 ? 'intern has' : 'interns have'} no certificate yet`,
    short: (n) => (n === 1 ? 'needs a certificate' : 'need certificates'),
    action: 'Press to open APG Certify',
  },
  reviews: {
    icon: <Star aria-hidden />,
    title: (n) => `${n} ${n === 1 ? 'intern has' : 'interns have'} Google reviews to finish before the certificate`,
    short: (n) => (n === 1 ? 'has Google reviews to finish' : 'have Google reviews to finish'),
    action: 'Press to list them',
  },
  physical: {
    icon: <FileWarning aria-hidden />,
    title: (n) => `${n} ${n === 1 ? 'intern owes' : 'interns owe'} physical copies`,
    short: (n) => (n === 1 ? 'owes physical copies' : 'owe physical copies'),
    action: 'Press to list them',
  },
  scan: {
    icon: <ScanLine aria-hidden />,
    title: (n) => `${n} ${n === 1 ? 'intern is' : 'interns are'} missing scanned copies`,
    short: () => 'missing scanned copies',
    action: 'Press to list them',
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
    action: 'Press to list them',
  },
  ending: {
    icon: <CalendarClock aria-hidden />,
    title: (n) => `${n} ${n === 1 ? 'internship ends' : 'internships end'} within 30 days`,
    short: () => 'ending soon',
    action: 'Press to list them',
  },
};

/** Names on a card; the rest are one press away in the list. */
const PEEK_NAMES = 5;

/**
 * "Needs attention" above the intern list: how many interns need something, and one count per kind, all shown (they
 * wrap onto a second line only on a narrow screen). Pressing a count lists those interns (or opens Certify); hovering
 * or focusing it shows a small card with who they are and why. `version` changes when the list changes, so the counts
 * refresh with it. `active` is the count whose filter is on.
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
  const [peek, setPeek] = useState<{ key: AttentionKey; left: number } | null>(null);
  const wrapRef = useRef<HTMLElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const items = result.state === 'ready' ? result.data : null;

  // A pinned card closes with Escape or a click anywhere else.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPeek(null);
    };
    const onDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setPeek(null);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, []);

  if (!items) return null;
  if (!items.length) {
    return (
      <div className="attention-clear">
        <CircleCheck aria-hidden />
        Nothing needs attention right now. Every intern is up to date.
      </div>
    );
  }
  const people = new Set(items.flatMap((item) => item.interns.map((intern) => intern.id))).size;

  const show = (key: AttentionKey, anchor: HTMLElement) => {
    window.clearTimeout(closeTimer.current);
    const section = wrapRef.current?.getBoundingClientRect();
    const rect = anchor.getBoundingClientRect();
    if (!section) return;
    // Under the count, kept inside the strip's width.
    const left = Math.max(0, Math.min(rect.left - section.left, section.width - 360));
    setPeek({ key, left });
  };
  const hideSoon = () => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setPeek(null), 160);
  };
  const press = (key: AttentionKey, anchor: HTMLElement) => {
    if (LINES[key].action) {
      setPeek(null);
      onAction(key);
    } else show(key, anchor);
  };

  const peekItem = peek ? items.find((item) => item.key === peek.key) : undefined;
  return (
    <section className="attention" ref={wrapRef} aria-labelledby="attention-heading">
      <div className="attention-bar">
        <h2 id="attention-heading" className="attention-heading">
          <span className="attention-dot" aria-hidden />
          Needs attention
          <span className="attention-total tabular" title={`${people} ${people === 1 ? 'intern needs' : 'interns need'} something from HR`}>
            {people}
            <span className="visually-hidden"> {people === 1 ? 'intern' : 'interns'}</span>
          </span>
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
                  aria-pressed={filters ? active === item.key : undefined}
                  aria-describedby={peek?.key === item.key ? 'attention-peek' : undefined}
                  onClick={(event) => press(item.key, event.currentTarget)}
                  onMouseEnter={(event) => show(item.key, event.currentTarget)}
                  onMouseLeave={hideSoon}
                  onFocus={(event) => show(item.key, event.currentTarget)}
                  onBlur={hideSoon}
                >
                  {line.icon}
                  <strong className="tabular">{item.count}</strong>
                  {line.short(item.count)}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {peek && peekItem ? (
        <div
          className="attention-peek"
          id="attention-peek"
          role="tooltip"
          style={{ left: peek.left }}
          onMouseEnter={() => window.clearTimeout(closeTimer.current)}
          onMouseLeave={hideSoon}
        >
          <p className="attention-peek-title">{LINES[peekItem.key].title(peekItem.count)}</p>
          <ul>
            {peekItem.interns.slice(0, PEEK_NAMES).map((intern) => (
              <li key={intern.id}>
                <Link to={`/interns/${intern.id}`} onClick={() => setPeek(null)}>
                  {intern.name}
                </Link>
                <span className="attention-peek-note" title={intern.note}>
                  {intern.note}
                </span>
              </li>
            ))}
          </ul>
          <p className="attention-peek-foot">
            {peekItem.count > PEEK_NAMES ? `and ${peekItem.count - PEEK_NAMES} more. ` : ''}
            {LINES[peekItem.key].action ?? 'Open a name to see their record.'}
          </p>
        </div>
      ) : null}
    </section>
  );
}
