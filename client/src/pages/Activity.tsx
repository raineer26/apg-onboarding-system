import { History, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type ActivityLogEntry, type ActivityLogPage, OFFICE_TIME_ZONE, formatDateLong } from '@apg/shared';
import { api } from '../api.ts';
import { Pager, rememberSize, rememberedSize, serverPaging } from '../components/Pager.tsx';
import { LoadFailed, Shell } from '../components/ui.tsx';
import { Link, useQueryState } from '../router.tsx';

const DEFAULTS = { q: '', actor: '' };
const TABLE_KEY = 'activity';

function dayOf(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: OFFICE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

function timeOf(iso: string): string {
  return new Intl.DateTimeFormat('en-PH', { timeZone: OFFICE_TIME_ZONE, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}

/** Every change across the system, newest first, a page at a time, with search and a filter by person. */
export function ActivityPage() {
  const [filters, update] = useQueryState(DEFAULTS, 'apg:activity');
  const [query, setQuery] = useState(filters.q);
  const [size, setSize] = useState(() => rememberedSize(TABLE_KEY, 25));
  // The page belongs to one search: a new search or person starts again at page 1.
  const searchKey = `${filters.q}\n${filters.actor}`;
  const [paged, setPaged] = useState({ key: searchKey, page: 1 });
  const page = paged.key === searchKey ? paged.page : 1;
  const [data, setData] = useState<ActivityLogPage | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | { error: unknown }>('loading');
  const [attempt, setAttempt] = useState(0);

  // Wait for typing to pause before searching.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (query !== filters.q) update({ q: query });
    }, 300);
    return () => clearTimeout(timer);
  }, [query, filters.q, update]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), size: String(size) });
    if (filters.q) params.set('q', filters.q);
    if (filters.actor) params.set('actor', filters.actor);
    setState('loading');
    api<ActivityLogPage>(`/activity?${params}`, { signal: controller.signal })
      .then((result) => {
        setData(result);
        setState('ready');
      })
      .catch((error) => {
        if (!controller.signal.aborted) setState({ error });
      });
    return () => controller.abort();
  }, [filters.q, filters.actor, page, size, attempt]);

  const entries = data?.entries ?? [];
  const groups: { day: string; items: ActivityLogEntry[] }[] = [];
  for (const entry of entries) {
    const day = dayOf(entry.createdAt);
    const last = groups[groups.length - 1];
    if (last?.day === day) last.items.push(entry);
    else groups.push({ day, items: [entry] });
  }
  const filtered = Boolean(filters.q || filters.actor);
  const paging = serverPaging({
    rows: entries,
    page: data?.page ?? page,
    size,
    total: data?.total ?? 0,
    setPage: (next) => setPaged({ key: searchKey, page: next }),
    setSize: (next) => {
      setSize(next);
      rememberSize(TABLE_KEY, next);
      setPaged({ key: searchKey, page: 1 });
    },
  });

  return (
    <Shell
      kicker="Settings"
      back={{ fallback: '/settings', label: 'Back to Settings' }}
      title="Activity log"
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
              {(data?.actors ?? []).map((actor) => (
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

      {typeof state === 'object' ? <LoadFailed error={state.error} onRetry={() => setAttempt((n) => n + 1)} /> : null}

      <section className="panel activity-panel" aria-busy={state === 'loading'} data-paged>
        {state === 'ready' && entries.length === 0 ? (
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
        <Pager paging={paging} noun="entries" />
      </section>
    </Shell>
  );
}
