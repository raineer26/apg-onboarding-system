import { History, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type ActivityLogEntry, type ActivityLogPage, OFFICE_TIME_ZONE, formatDateLong } from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import { LoadFailed, Shell } from '../components/ui.tsx';
import { Link, useQueryState } from '../router.tsx';

const DEFAULTS = { q: '', actor: '' };

function dayOf(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: OFFICE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

function timeOf(iso: string): string {
  return new Intl.DateTimeFormat('en-PH', { timeZone: OFFICE_TIME_ZONE, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}

/** Every change across the system, newest first, with search and a filter by person. */
export function ActivityPage() {
  const [filters, update] = useQueryState(DEFAULTS, 'apg:activity');
  const [query, setQuery] = useState(filters.q);
  const [entries, setEntries] = useState<ActivityLogEntry[]>([]);
  const [actors, setActors] = useState<string[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'more' | { error: unknown }>('loading');

  // Wait for typing to pause before searching.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (query !== filters.q) update({ q: query });
    }, 300);
    return () => clearTimeout(timer);
  }, [query, filters.q, update]);

  async function load(before: number | null, signal?: AbortSignal) {
    const params = new URLSearchParams();
    if (filters.q) params.set('q', filters.q);
    if (filters.actor) params.set('actor', filters.actor);
    if (before) params.set('before', String(before));
    const page = await api<ActivityLogPage>(`/activity?${params}`, { signal });
    setEntries((current) => (before ? [...current, ...page.entries] : page.entries));
    setActors(page.actors);
    setNext(page.next);
    setState('ready');
  }

  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    load(null, controller.signal).catch((error) => {
      if (!controller.signal.aborted) setState({ error });
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.q, filters.actor]);

  const groups: { day: string; items: ActivityLogEntry[] }[] = [];
  for (const entry of entries) {
    const day = dayOf(entry.createdAt);
    const last = groups[groups.length - 1];
    if (last?.day === day) last.items.push(entry);
    else groups.push({ day, items: [entry] });
  }
  const filtered = Boolean(filters.q || filters.actor);

  return (
    <Shell
      kicker="Settings"
      back={{ fallback: '/settings', label: 'Back' }}
      title="Activity log"
      description="Who did what, across every record and setting. Newest first."
    >
      <section className="filter-bar" aria-label="Search the log">
        <div className="filter-row">
          <label className="search">
            <span className="visually-hidden">Search the log</span>
            <Search aria-hidden />
            <input
              className="input"
              type="search"
              placeholder="Search a name or an action…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label className="filter-select is-inline">
            <span className="visually-hidden">Person</span>
            <select className="select" value={filters.actor} onChange={(event) => update({ actor: event.target.value })}>
              <option value="">Everyone</option>
              {actors.map((actor) => (
                <option key={actor} value={actor}>
                  {actor}
                </option>
              ))}
            </select>
          </label>
          {filtered ? (
            <button
              type="button"
              className="btn btn-text btn-small"
              onClick={() => {
                setQuery('');
                update({ q: '', actor: '' });
              }}
            >
              Clear
            </button>
          ) : null}
        </div>
      </section>

      {typeof state === 'object' ? <LoadFailed error={state.error} onRetry={() => void load(null)} /> : null}

      <section className="panel activity-panel" aria-busy={state === 'loading'}>
        {state !== 'loading' && entries.length === 0 && typeof state !== 'object' ? (
          <div className="empty-state">
            <History aria-hidden />
            <p>{filtered ? 'Nothing in the log matches.' : 'Nothing has happened yet.'}</p>
          </div>
        ) : null}
        {groups.map((group) => (
          <div key={group.day} className="activity-day">
            <h2 className="activity-day-title">{formatDateLong(group.day)}</h2>
            <ul className="activity-list">
              {group.items.map((entry) => (
                <li key={entry.id}>
                  <time dateTime={entry.createdAt}>{timeOf(entry.createdAt)}</time>
                  <span>
                    <span className="actor">{entry.actor}</span>
                    {entry.action}
                    {entry.internId && entry.internName ? (
                      <>
                        {' · '}
                        <Link to={`/interns/${entry.internId}`} className="activity-intern">
                          {entry.internName}
                        </Link>
                      </>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {next ? (
          <div className="activity-more">
            <button
              type="button"
              className="btn btn-outline btn-small"
              disabled={state === 'more'}
              onClick={() => {
                setState('more');
                load(next).catch((error) => setState({ error: new Error(errorMessage(error)) }));
              }}
            >
              {state === 'more' ? 'Loading…' : 'Show older'}
            </button>
          </div>
        ) : null}
      </section>
    </Shell>
  );
}
