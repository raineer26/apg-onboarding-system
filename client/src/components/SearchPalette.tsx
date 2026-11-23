import { Award, FileBadge, GraduationCap, History, Search, Settings, User, Users } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type CertificateSummary, type InternSummary, type SchoolEntry, certificateKindInfo } from '@apg/shared';
import { api } from '../api.ts';
import { useRouter } from '../router.tsx';

interface Result {
  key: string;
  group: 'Interns' | 'Schools' | 'Certificates' | 'Pages';
  icon: ReactNode;
  title: string;
  sub: string;
  to: string;
  haystack: string;
}

const PAGES: Result[] = [
  { key: 'p-interns', group: 'Pages', icon: <Users aria-hidden />, title: 'Interns', sub: 'The list of interns', to: '/', haystack: 'interns list home' },
  { key: 'p-certs', group: 'Pages', icon: <Award aria-hidden />, title: 'Certificates', sub: 'Completion, awards and custom', to: '/certificates', haystack: 'certificates awards completion custom' },
  { key: 'p-schools', group: 'Pages', icon: <GraduationCap aria-hidden />, title: 'Schools', sub: 'OJT coordinators and contacts', to: '/schools', haystack: 'schools directory coordinator ojt contact university college' },
  { key: 'p-settings', group: 'Pages', icon: <Settings aria-hidden />, title: 'Settings', sub: 'Signatories, accounts, backups', to: '/settings', haystack: 'settings signatories accounts backups password' },
  { key: 'p-activity', group: 'Pages', icon: <History aria-hidden />, title: 'Activity log', sub: 'Who changed what', to: '/activity', haystack: 'activity log history changes' },
];

const LIMIT = 6;

/**
 * Search everything: interns (name, employee ID, school, course), schools and coordinators, certificates and pages. Opens with Ctrl+K (or the
 * Search button); arrow keys move, Enter opens, Esc closes.
 */
export function SearchPalette() {
  const { navigate } = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [data, setData] = useState<{ interns: InternSummary[]; certificates: CertificateSummary[]; schools: SchoolEntry[] } | null>(null);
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
    Promise.all([
      api<InternSummary[]>('/interns', { signal: controller.signal }),
      api<CertificateSummary[]>('/certificates', { signal: controller.signal }),
      api<SchoolEntry[]>('/schools', { signal: controller.signal }),
    ])
      .then(([interns, certificates, schools]) => setData({ interns, certificates, schools }))
      .catch(() => {});
    requestAnimationFrame(() => inputRef.current?.focus());
    return () => controller.abort();
  }, [open]);

  const results = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (item: Result) => words.every((word) => item.haystack.includes(word));
    const interns: Result[] = (data?.interns ?? []).map((intern) => ({
      key: `i-${intern.id}`,
      group: 'Interns',
      icon: <User aria-hidden />,
      title: intern.fullName,
      sub: [intern.employeeId, intern.school, intern.archived ? 'Archived' : ''].filter(Boolean).join(' · ') || 'Intern',
      to: `/interns/${intern.id}`,
      haystack: `${intern.fullName} ${intern.sortName} ${intern.employeeId} ${intern.school} ${intern.course} ${intern.department}`.toLowerCase(),
    }));
    const certificates: Result[] = (data?.certificates ?? []).map((item) => {
      const info = certificateKindInfo(item.kind);
      const what = info.freeHand ? item.awardTitle || 'Custom certificate' : info.label;
      return {
        key: `c-${item.id}`,
        group: 'Certificates',
        icon: <FileBadge aria-hidden />,
        title: `${what} · ${item.internName || 'No name yet'}`,
        sub: [item.awardPeriod, item.status === 'draft' ? 'Draft' : 'Issued'].filter(Boolean).join(' · '),
        to: `/certificates/${item.id}`,
        haystack: `${what} ${item.internName} ${item.awardPeriod} ${item.awardTitle} certificate`.toLowerCase(),
      };
    });
    const schools: Result[] = (data?.schools ?? []).map((school) => ({
      key: `s-${school.name}`,
      group: 'Schools',
      icon: <GraduationCap aria-hidden />,
      title: school.name,
      sub: [school.coordinator, school.email, school.phone].filter(Boolean).join(' · ') || (school.id === null ? 'Not in the directory yet' : 'School'),
      to: `/schools?q=${encodeURIComponent(school.name)}`,
      haystack: `school ${school.name} ${school.coordinator} ${school.email} ${school.phone}`.toLowerCase(),
    }));
    if (!words.length) return [...PAGES, ...interns.slice(0, 4)];
    return [...interns.filter(hit).slice(0, LIMIT), ...schools.filter(hit).slice(0, 3), ...certificates.filter(hit).slice(0, LIMIT), ...PAGES.filter(hit)];
  }, [data, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const go = (result: Result | undefined) => {
    if (!result) return;
    setOpen(false);
    navigate(result.to);
  };

  const button = (
    <button type="button" className="header-search" onClick={() => setOpen(true)} title="Search interns, certificates and pages (Ctrl+K)">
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
                placeholder="Search an intern, employee ID, school, certificate or page…"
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
                    {heading ? <p className="search-group">{!query.trim() && heading === 'Interns' ? 'Some interns' : heading}</p> : null}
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
