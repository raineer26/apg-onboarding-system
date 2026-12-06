import { Bell } from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import type { NotificationItem, NotificationsView } from '@apg/shared';
import { api } from '../api.ts';
import { Link, useRouter } from '../router.tsx';
import { ProposalButtons, proposalShort } from './ProfileProposals.tsx';
import { formatTimestamp } from './ui.tsx';

/** How often the count is checked while the page is open (and again whenever the window comes back into view). */
const POLL_MS = 60_000;

/** "just now", "5 min ago", "3 h ago", then the date and time. */
export function timeAgo(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return formatTimestamp(iso);
}

/**
 * The bell in Onboard's header: what interns did through their links (uploaded a file, changed their details, chose
 * "send later", submitted), newest first. The count is what is new since this HR account last opened it; opening it
 * marks those as seen, and they stay highlighted until it closes. Each line opens the intern's record.
 */
export function NotificationBell() {
  const { navigate } = useRouter();
  const [view, setView] = useState<NotificationsView | null>(null);
  const [open, setOpen] = useState(false);
  // The ones that were new when the list was opened: highlighted while it stays open.
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const anchorRef = useRef<HTMLSpanElement>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<NotificationsView>('/notifications');
      setView(data);
      return data;
    } catch {
      return null; // a missed check is not worth a message; the next one tries again
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [load]);

  // Close on a click outside or Escape, like the Help menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!anchorRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        anchorRef.current?.querySelector<HTMLButtonElement>('.header-bell')?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function toggle() {
    if (open) return setOpen(false);
    setOpen(true);
    const data = (await load()) ?? view;
    if (!data) return;
    setFresh(new Set(data.items.filter((item) => item.unseen).map((item) => item.id)));
    if (data.unseen && data.items.length) {
      setView({ ...data, unseen: 0 });
      api('/notifications/seen', { method: 'POST', body: { upTo: data.items[0].id } }).catch(() => {});
    }
  }

  function openItem(item: NotificationItem) {
    setOpen(false);
    // An internship answer that differs from the record opens on OJT details, where it is shown with Use and Keep.
    if (item.internId) navigate(`/interns/${item.internId}${item.proposal || item.opens === 'hours' ? '?tab=hours' : ''}`);
  }

  const unseen = view?.unseen ?? 0;
  const label = unseen ? `From interns: ${unseen} new` : 'From interns: nothing new';
  return (
    <span className="help-anchor notify-anchor" ref={anchorRef}>
      <button
        type="button"
        className={`header-icon header-bell${unseen ? ' has-new' : ''}`}
        onClick={() => void toggle()}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Bell aria-hidden />
        {unseen ? (
          <span className="bell-count tabular" aria-hidden>
            {unseen > 99 ? '99+' : unseen}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          className="more-menu-list notify-panel"
          role="dialog"
          aria-label="From interns"
          style={{ '--pop-top': `${Math.round((anchorRef.current?.getBoundingClientRect().bottom ?? 58) + 6)}px` } as CSSProperties}
        >
          <div className="notify-head">
            <strong>From interns</strong>
            <span>What interns did through their links</span>
          </div>
          {view && view.items.length ? (
            <ul className="notify-list">
              {view.items.map((item) => (
                <li key={item.id}>
                  <button type="button" className={`notify-item${fresh.has(item.id) ? ' is-new' : ''}`} onClick={() => openItem(item)} disabled={!item.internId}>
                    {/* The dot's place is kept for every line, so names line up whether new or not. */}
                    <span className={`notify-dot${fresh.has(item.id) ? ' is-on' : ''}`} aria-label={fresh.has(item.id) ? 'New' : undefined} />
                    <span className="notify-text">
                      <strong>{item.internName}</strong>
                      <span>{item.action}</span>
                    </span>
                    <time className="notify-time" dateTime={item.createdAt} title={formatTimestamp(item.createdAt)}>
                      {timeAgo(item.createdAt)}
                    </time>
                  </button>
                  {/* Beside the line, not inside it: the line itself opens the record. */}
                  {item.proposal && item.internId ? (
                    <div className="notify-choice">
                      {item.proposal.resolution ? (
                        <span className="notify-choice-done">
                          {item.proposal.resolution === 'used'
                            ? `Used: the record now has ${proposalShort(item.proposal.field, item.proposal.value)}`
                            : `Kept ${proposalShort(item.proposal.field, item.proposal.current)}`}
                        </span>
                      ) : (
                        <ProposalButtons internId={item.internId} proposal={item.proposal} onAnswered={() => void load()} />
                      )}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="notify-empty">{view ? 'Nothing from interns yet. Uploads, details and submissions from intern links show here.' : 'Loading…'}</p>
          )}
          <div className="notify-foot">
            <Link to="/activity" className="btn btn-text btn-small" onClick={() => setOpen(false)}>
              Everything in the activity log
            </Link>
          </div>
        </div>
      ) : null}
    </span>
  );
}
