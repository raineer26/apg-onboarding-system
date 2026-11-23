import { Award, CalendarClock, CircleCheck, FileWarning, Hourglass, Link2, ScanLine } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AttentionItem, AttentionKey } from '@apg/shared';
import { api } from '../api.ts';
import { useLoad } from '../components/ui.tsx';
import { Link } from '../router.tsx';

const LINES: Record<AttentionKey, { icon: ReactNode; title: (count: number) => string; action?: string }> = {
  certificate: {
    icon: <Award aria-hidden />,
    title: (n) => `${n} finished ${n === 1 ? 'intern has' : 'interns have'} no certificate yet`,
    action: 'Open certificates',
  },
  physical: { icon: <FileWarning aria-hidden />, title: (n) => `${n} ${n === 1 ? 'intern owes' : 'interns owe'} paper copies`, action: 'Show them' },
  scan: { icon: <ScanLine aria-hidden />, title: (n) => `${n} ${n === 1 ? 'intern is' : 'interns are'} missing scanned copies`, action: 'Show them' },
  links: { icon: <Link2 aria-hidden />, title: (n) => `${n} intern ${n === 1 ? 'link stops' : 'links stop'} in the next 3 days` },
  behind: { icon: <Hourglass aria-hidden />, title: (n) => `${n} ${n === 1 ? 'intern is' : 'interns are'} behind on hours`, action: 'Show them' },
  ending: { icon: <CalendarClock aria-hidden />, title: (n) => `${n} ${n === 1 ? 'internship ends' : 'internships end'} within 30 days`, action: 'Show them' },
};

/**
 * "Needs attention": what to do next, with names. Each line can filter the list below (or open Certificates).
 * `version` changes when the list changes, so the panel refreshes with it.
 */
export function AttentionPanel({ version, onAction }: { version: unknown; onAction: (key: AttentionKey) => void }) {
  const { result } = useLoad((signal) => api<AttentionItem[]>('/attention', { signal }), [version], 'attention');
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
    <section className="attention" aria-labelledby="attention-heading">
      <h2 id="attention-heading" className="attention-heading">
        Needs attention
      </h2>
      <ul className="attention-list">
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
                  {line.action}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
