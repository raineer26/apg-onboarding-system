import { Award, GraduationCap, History, Search, Settings, User, Users } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { InternSummary, SchoolEntry } from '@apg/shared';
import { api } from '../api.ts';
import { appUrl } from '../apps.ts';
import { useRouter } from '../router.tsx';

export interface SearchResult {
  key: string;
  group: string;
  icon: ReactNode;
  title: string;
  sub: string;
  /** A page in this app, or a full address in the other app. */
  to: string;
  haystack: string;
}
type Result = SearchResult;

/** What one app searches: its lists (loaded each time the box opens) and its pages. */
export interface SearchSource {
  load: (signal: AbortSignal) => Promise<{ group: string; items: SearchResult[]; limit: number; preview?: { count: number; label: string } }[]>;
  pages: SearchResult[];
  placeholder: string;
  buttonTitle: string;
}

const PAGES: Result[] = [
  { key: 'p-interns', group: 'Pages', icon: <Users aria-hidden />, title: 'Interns', sub: 'The list of interns', to: '/', haystack: 'interns list home' },
  // Certificates are in APG Certify (opens there).
  { key: 'p-certs', group: 'Pages', icon: <Award aria-hidden />, title: 'Certificates', sub: 'Opens APG Certify', to: appUrl('certify', '/'), haystack: 'certificates awards completion custom certify signatories' },
  { key: 'p-schools', group: 'Pages', icon: <GraduationCap aria-hidden />, title: 'Schools', sub: 'OJT coordinators and contacts', to: '/schools', haystack: 'schools directory coordinator ojt contact university college' },
  { key: 'p-settings', group: 'Pages', icon: <Settings aria-hidden />, title: 'Settings', sub: 'Accounts, intern links, backups', to: '/settings', haystack: 'settings accounts backups password link' },
  { key: 'p-activity', group: 'Pages', icon: <History aria-hidden />, title: 'Activity log', sub: 'Who changed what', to: '/activity', haystack: 'activity log history changes' },
];

/** APG Onboard's search: interns (name, employee ID, school, course), schools and coordinators, and pages. */
export const ONBOARD_SEARCH: SearchSource = {
  pages: PAGES,
  placeholder: 'Search an intern, employee ID, school or page…',
  buttonTitle: 'Search interns, schools and pages (Ctrl+K)',
  load: async (signal) => {
    const [interns, schools] = await Promise.all([api<InternSummary[]>('/interns', { signal }), api<SchoolEntry[]>('/schools', { signal })]);
    return [
      {
        group: 'Interns',
        limit: 6,
        preview: { count: 4, label: 'Some interns' },
        items: interns.map((intern) => ({
          key: `i-${intern.id}`,
          group: 'Interns',
          icon: <User aria-hidden />,
          title: intern.fullName,
          sub: [intern.employeeId, intern.school, intern.archived ? 'Archived' : ''].filter(Boolean).join(' · ') || 'Intern',
          to: `/interns/${intern.id}`,
          haystack: `${intern.fullName} ${intern.sortName} ${intern.employeeId} ${intern.school} ${intern.course} ${intern.department}`.toLowerCase(),
        })),
      },
      {
        group: 'Schools',
        limit: 3,
        items: schools.map((school) => ({
          key: `s-${school.name}`,
          group: 'Schools',
          icon: <GraduationCap aria-hidden />,
          title: school.name,
          sub: [school.coordinator, school.email, school.phone].filter(Boolean).join(' · ') || (school.id === null ? 'Not in the directory yet' : 'School'),
          to: `/schools?q=${encodeURIComponent(school.name)}`,
          haystack: `school ${school.name} ${school.coordinator} ${school.email} ${school.phone}`.toLowerCase(),
        })),
      },
    ];
  },
};

/** Search with Ctrl+K (or the Search button); arrow keys move, Enter opens, Esc closes. */
export function SearchPalette({ source = ONBOARD_SEARCH }: { source?: SearchSource }) {
  const { navigate } = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [data, setData] = useState<Awaited<ReturnType<SearchSource['load']>> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Fresh lists each time it opens (they are small).
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    const controller = new AbortController();
    source
      .load(controller.signal)
      .then(setData)
      .catch(() => {});
    requestAnimationFrame(() => inputRef.current?.focus());
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const previewLabels = new Map((data ?? []).filter((group) => group.preview).map((group) => [group.group, group.preview!.label]));
  const results = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (item: Result) => words.every((word) => item.haystack.includes(word));
    const groups = data ?? [];
    if (!words.length) return [...source.pages, ...groups.flatMap((group) => (group.preview ? group.items.slice(0, group.preview.count) : []))];
    return [...groups.flatMap((group) => group.items.filter(hit).slice(0, group.limit)), ...source.pages.filter(hit)];
  }, [data, query, source]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const go = (result: Result | undefined) => {
    if (!result) return;
    setOpen(false);
    if (/^https?:/.test(result.to)) window.location.assign(result.to);
    else navigate(result.to);
  };

  const button = (
    <button type="button" className="header-search" onClick={() => setOpen(true)} title={source.buttonTitle}>
      <Search aria-hidden />
      <span className="header-search-label">Search</span>
      <kbd>Ctrl K</kbd>
    </button>
  );

  if (!open) return button;

  let lastGroup = '';
  return (
    <>
      {button}
      {createPortal(
        <div className="search-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}>
          <div className="search-palette" role="dialog" aria-modal="true" aria-label="Search">
            <div className="search-palette-input">
              <Search aria-hidden />
              <input
                ref={inputRef}
                value={query}
                placeholder={source.placeholder}
                aria-label="Search"
                aria-controls="search-results"
                aria-activedescendant={results[active] ? `search-${results[active].key}` : undefined}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setActive((index) => Math.min(results.length - 1, index + 1));
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setActive((index) => Math.max(0, index - 1));
                  } else if (event.key === 'Enter') {
                    event.preventDefault();
                    go(results[active]);
                  } else if (event.key === 'Escape') {
                    event.preventDefault();
                    setOpen(false);
                  }
                }}
              />
              <kbd>Esc</kbd>
            </div>
            <div className="search-results" id="search-results" role="listbox" ref={listRef}>
              {results.length === 0 ? <p className="search-empty">{data ? 'Nothing matches.' : 'Loading…'}</p> : null}
              {results.map((result, index) => {
                const heading = result.group !== lastGroup ? result.group : null;
                lastGroup = result.group;
                return (
                  <div key={result.key}>
                    {heading ? <p className="search-group">{!query.trim() && previewLabels.has(heading) ? previewLabels.get(heading) : heading}</p> : null}
                    <button
                      type="button"
                      id={`search-${result.key}`}
                      role="option"
                      aria-selected={index === active}
                      data-index={index}
                      className={`search-result${index === active ? ' is-active' : ''}`}
                      onMouseMove={() => setActive(index)}
                      onClick={() => go(result)}
                    >
                      <span className="search-result-icon">{result.icon}</span>
                      <span className="search-result-text">
                        <strong>{result.title}</strong>
                        <span>{result.sub}</span>
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
            <p className="search-help">↑ ↓ to move · Enter to open · Esc to close</p>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
