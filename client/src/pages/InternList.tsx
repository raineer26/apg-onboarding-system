import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  type AttentionKey,
  INTERNSHIP_STATUS_LABEL,
  type InternSummary,
  type InternshipStatus,
  REQUIREMENTS,
  REQUIREMENT_STATUS_LABEL,
  type RequirementCell,
  formatDateShort,
  formatHoursCompact,
  hoursProgress,
  monthName,
  shownEndText,
  todayIso,
} from '@apg/shared';
import { api } from '../api.ts';
import { Pager, usePaging } from '../components/Pager.tsx';
import { appUrl } from '../apps.ts';
import { InternshipStatusText, LoadFailed, Progress, Segmented, Shell, formatTimestampDate, useLoad } from '../components/ui.tsx';
import { InternMeta } from '../components/InternMeta.tsx';
import { AttentionPanel } from './AttentionPanel.tsx';
import { Link, useQueryState, useRouter } from '../router.tsx';
import { useToast } from '../toasts.tsx';
import { ProfileDialog } from './ProfileDialog.tsx';

// ---------------------------------------------------------------------------------------------------------------
// Filters, kept in the address bar
// ---------------------------------------------------------------------------------------------------------------

const DEFAULTS = {
  q: '',
  show: 'current',
  internship: 'any',
  req: 'any',
  school: '',
  dept: '',
  group: 'none',
  sort: 'name',
  dir: 'asc',
  view: 'list',
};
type Filters = typeof DEFAULTS;
/** How the list is shown, as opposed to which interns are in it. */
const LAYOUT_KEYS = new Set<keyof Filters>(['group', 'sort', 'dir', 'view']);

const INTERNSHIP_OPTIONS: { value: string; label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'ending', label: 'Ending within 30 days' },
  { value: 'behind', label: 'Behind on hours' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'finished', label: 'Finished' },
  { value: 'not_scheduled', label: 'No dates yet' },
];

const REQUIREMENT_OPTIONS: { value: string; label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: 'pending', label: 'Something still missing' },
  { value: 'complete', label: 'All complete' },
  { value: 'scan', label: 'Waiting for a scanned copy' },
  { value: 'physical', label: 'Waiting for a paper copy' },
];

const SHOW_OPTIONS = [
  { value: 'current', label: 'Current only' },
  { value: 'archived', label: 'Archived only' },
  { value: 'all', label: 'Current and archived' },
];

const GROUP_OPTIONS = [
  { value: 'none', label: 'No grouping' },
  { value: 'internship', label: 'Internship status' },
  { value: 'school', label: 'School' },
  { value: 'department', label: 'Role' },
  { value: 'start', label: 'Start month' },
  { value: 'requirements', label: 'Requirements progress' },
];

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Ending within 30 days, by the fixed end date or else the estimate from the intern's pace. */
function endingSoon(intern: InternSummary, today: string): boolean {
  const end = hoursProgress(intern, today).shownEnd;
  return intern.internshipStatus === 'ongoing' && !!end && end <= addDays(today, 30);
}

function matches(intern: InternSummary, f: Filters, today: string): boolean {
  if (f.show === 'current' && intern.archived) return false;
  if (f.show === 'archived' && !intern.archived) return false;
  if (f.internship === 'ending') {
    if (!endingSoon(intern, today)) return false;
  } else if (f.internship === 'behind') {
    if (intern.internshipStatus !== 'ongoing') return false;
    const progress = hoursProgress(intern, today);
    if (progress.percent === null || progress.calendarPercent === null || progress.percent + 5 >= progress.calendarPercent) return false;
  } else if (f.internship !== 'any' && intern.internshipStatus !== f.internship) return false;
  const done = intern.requirementsComplete === intern.requirementsTotal;
  if (f.req === 'complete' && !done) return false;
  if (f.req === 'pending' && done) return false;
  if (f.req === 'scan' && !intern.requirements.some((cell) => !cell.scan)) return false;
  if (f.req === 'physical' && !intern.requirements.some((cell) => cell.physical === false)) return false;
  if (f.req.startsWith('missing:')) {
    const cell = intern.requirements.find((item) => item.key === f.req.slice(8));
    if (!cell || cell.status === 'complete') return false;
  }
  if (f.school && intern.school !== f.school) return false;
  if (f.dept && intern.department !== f.dept) return false;
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const haystack =
      `${intern.fullName} ${intern.sortName} ${intern.employeeId} ${intern.school} ${intern.course} ${intern.department}`.toLowerCase();
    if (!words.every((word) => haystack.includes(word))) return false;
  }
  return true;
}

const SORTS: Record<string, (a: InternSummary, b: InternSummary) => number> = {
  name: (a, b) => a.sortName.localeCompare(b.sortName),
  start: (a, b) => (a.startDate ?? '9999').localeCompare(b.startDate ?? '9999'),
  end: (a, b) => (hoursProgress(a).shownEnd ?? '9999').localeCompare(hoursProgress(b).shownEnd ?? '9999'),
  hours: (a, b) => ratio(a.completedHours, a.requiredHours) - ratio(b.completedHours, b.requiredHours),
  requirements: (a, b) => a.requirementsComplete - b.requirementsComplete,
  updated: (a, b) => a.updatedAt.localeCompare(b.updatedAt),
};

function ratio(value: number, max: number): number {
  return max > 0 ? value / max : 0;
}

const STATUS_ORDER: InternshipStatus[] = ['ongoing', 'upcoming', 'finished', 'not_scheduled'];

function groupKey(intern: InternSummary, group: string): { key: string; label: string; order: string } {
  switch (group) {
    case 'internship':
      return {
        key: intern.internshipStatus,
        label: INTERNSHIP_STATUS_LABEL[intern.internshipStatus],
        order: String(STATUS_ORDER.indexOf(intern.internshipStatus)),
      };
    case 'school':
      return { key: intern.school || '-', label: intern.school || 'School not set', order: intern.school || '~' };
    case 'department':
      return { key: intern.department || '-', label: intern.department || 'No role yet', order: intern.department || '~' };
    case 'start':
      return intern.startDate
        ? { key: intern.startDate.slice(0, 7), label: `Started ${monthName(intern.startDate)} ${intern.startDate.slice(0, 4)}`, order: intern.startDate.slice(0, 7) }
        : { key: '-', label: 'No start date', order: '9999' };
    case 'requirements': {
      const done = intern.requirementsComplete === intern.requirementsTotal;
      return done
        ? { key: 'done', label: 'Requirements complete', order: '2' }
        : { key: 'pending', label: 'Requirements pending', order: '1' };
    }
    default:
      return { key: 'all', label: '', order: '' };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------------------------------------------

function shortLabel(key: string): string {
  return REQUIREMENTS.find((item) => item.key === key)?.shortLabel ?? key;
}

function RequirementsCellSummary({ intern }: { intern: InternSummary }) {
  const done = intern.requirementsComplete === intern.requirementsTotal;
  const none = intern.requirementsComplete === 0;
  return (
    <>
      <span className={`status ${done ? 'is-success' : none ? 'is-danger' : 'is-warning'}`}>
        {done ? 'Complete' : `${intern.requirementsComplete} of ${intern.requirementsTotal} complete`}
      </span>
      {/* Naming all five says nothing more than "0 of 5", so only a partly done checklist lists what is left. */}
      {!done && !none ? <span className="cell-sub">Pending: {intern.pendingRequirements.map(shortLabel).join(', ')}</span> : null}
    </>
  );
}

/**
 * One mark per requirement in the Checklist: a check when every copy needed is in, the missing copy's name ("Paper"
 * or "Scan") when one is still to come, and a cross when nothing has come in. Only what is missing is spelled out.
 */
function RequirementMark({ cell }: { cell: RequirementCell }) {
  const def = REQUIREMENTS.find((item) => item.key === cell.key)!;
  const paperMissing = cell.physical === false;
  const title = `${def.label}: scanned copy ${cell.scan ? 'stored' : 'not yet'}${
    cell.physical === null ? '' : `, paper copy ${cell.physical ? 'in the cabinet' : 'not yet'}`
  }.`;
  if (cell.scan && !paperMissing) {
    return (
      <span className="req-mark is-done" title={title}>
        <Check aria-hidden />
        <span className="visually-hidden">{def.label}: all in</span>
      </span>
    );
  }
  if (!cell.scan && (paperMissing || cell.physical === null)) {
    return (
      <span className="req-mark is-none" title={title}>
        <X aria-hidden />
        <span className="visually-hidden">{def.label}: nothing in yet</span>
      </span>
    );
  }
  return (
    <span className="req-mark is-partial" title={title}>
      <span className="visually-hidden">{def.label}: still missing the </span>
      {cell.scan ? 'Paper' : 'Scan'}
    </span>
  );
}

function SortButton({ column, label, filters, update }: { column: string; label: string; filters: Filters; update: (changes: Partial<Filters>) => void }) {
  const active = filters.sort === column;
  return (
    <button
      type="button"
      className={`sort-button${active ? ' is-active' : ''}`}
      onClick={() => update({ sort: column, dir: active && filters.dir === 'asc' ? 'desc' : 'asc' })}
    >
      {label}
      {active ? filters.dir === 'asc' ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden /> : null}
    </button>
  );
}

function ariaSort(filters: Filters, column: string): 'ascending' | 'descending' | undefined {
  if (filters.sort !== column) return undefined;
  return filters.dir === 'asc' ? 'ascending' : 'descending';
}

// ---------------------------------------------------------------------------------------------------------------
// CSV export of what is on screen
// ---------------------------------------------------------------------------------------------------------------

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportCsv(rows: InternSummary[]) {
  const header = [
    'Name', 'Employee ID', 'School', 'Course', 'Role', 'Start date', 'End date', 'Required hours', 'Completed hours',
    'Internship', 'Requirements complete',
    ...REQUIREMENTS.map((item) => item.label),
    'Archived',
  ];
  const lines = rows.map((intern) => [
    intern.fullName, intern.employeeId, intern.school, intern.course, intern.department, intern.startDate ?? '',
    shownEndText(intern, (iso) => iso) ?? '', intern.requiredHours, intern.completedHours, INTERNSHIP_STATUS_LABEL[intern.internshipStatus],
    `${intern.requirementsComplete} of ${intern.requirementsTotal}`,
    ...REQUIREMENTS.map((item) => REQUIREMENT_STATUS_LABEL[intern.requirements.find((cell) => cell.key === item.key)!.status]),
    intern.archived ? 'Yes' : 'No',
  ]);
  const csv = [header, ...lines].map((line) => line.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `APG interns ${todayIso()}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------------------------

export function InternList() {
  const { navigate } = useRouter();
  const toast = useToast();
  const [filters, update, reset] = useQueryState(DEFAULTS, 'apg:intern-list');
  const [adding, setAdding] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { result, reload } = useLoad((signal) => api<InternSummary[]>('/interns', { signal }), [], 'interns');
  const today = todayIso();

  // "/" jumps to the search box, as on most sites.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable="true"], .dialog')) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const interns = result.state === 'ready' ? result.data : [];
  const current = useMemo(() => interns.filter((intern) => !intern.archived), [interns]);
  const schools = useMemo(() => [...new Set(interns.map((intern) => intern.school).filter(Boolean))].sort(), [interns]);
  const departments = useMemo(() => [...new Set(interns.map((intern) => intern.department).filter(Boolean))].sort(), [interns]);

  const visible = useMemo(() => {
    const rows = interns.filter((intern) => matches(intern, filters, today));
    const compare = SORTS[filters.sort] ?? SORTS.name;
    rows.sort((a, b) => {
      const order = compare(a, b) || SORTS.name(a, b);
      return filters.dir === 'desc' ? -order : order;
    });
    return rows;
  }, [interns, filters, today]);

  // Checklist: interns with every paper in fold into one line, so the table shows only what still needs collecting.
  const [showComplete, setShowComplete] = useState(false);
  const checklist = filters.view === 'checklist';
  const complete = useMemo(() => (checklist ? visible.filter((intern) => intern.requirementsComplete === intern.requirementsTotal) : []), [checklist, visible]);
  const listed = useMemo(
    () => (checklist && !showComplete ? visible.filter((intern) => intern.requirementsComplete !== intern.requirementsTotal) : visible),
    [checklist, showComplete, visible],
  );
  const paging = usePaging(listed, [filters, showComplete], 'interns');

  const groups = useMemo(() => {
    if (filters.group === 'none') return [{ key: 'all', label: '', rows: paging.rows }];
    const map = new Map<string, { key: string; label: string; order: string; rows: InternSummary[] }>();
    for (const intern of paging.rows) {
      const group = groupKey(intern, filters.group);
      const entry = map.get(group.key) ?? { ...group, rows: [] };
      entry.rows.push(intern);
      map.set(group.key, entry);
    }
    return [...map.values()].sort((a, b) => a.order.localeCompare(b.order));
  }, [paging.rows, filters.group]);

  // The chips under the filters: one per filter that is not at its default, each with its own clear button.
  const chips: { key: keyof Filters; label: string }[] = [];
  if (filters.q) chips.push({ key: 'q', label: `"${filters.q}"` });
  if (filters.show !== 'current') chips.push({ key: 'show', label: SHOW_OPTIONS.find((o) => o.value === filters.show)!.label });
  if (filters.internship !== 'any') chips.push({ key: 'internship', label: INTERNSHIP_OPTIONS.find((o) => o.value === filters.internship)?.label ?? '' });
  if (filters.req !== 'any') chips.push({ key: 'req', label: REQUIREMENT_OPTIONS.find((o) => o.value === filters.req)?.label ?? '' });
  if (filters.school) chips.push({ key: 'school', label: filters.school });
  if (filters.dept) chips.push({ key: 'dept', label: filters.dept });
  const filtered = chips.length > 0;
  const filterCount = chips.filter((chip) => chip.key !== 'q').length;
  const columns = filters.view === 'checklist' ? 2 + REQUIREMENTS.length : 5;

  const quick = (changes: Partial<Filters>) => update({ ...DEFAULTS, view: filters.view, group: filters.group, ...changes });
  // The "Needs attention" count whose filter is on (only when it is the one filter in use; sorting and view don't count).
  const onlyFilter = (changes: Partial<Filters>) =>
    (Object.keys(DEFAULTS) as (keyof Filters)[]).every((key) => LAYOUT_KEYS.has(key) || filters[key] === (changes[key] ?? DEFAULTS[key]));
  const attentionFilter: AttentionKey | null = onlyFilter({ req: 'physical' })
    ? 'physical'
    : onlyFilter({ req: 'scan' })
      ? 'scan'
      : onlyFilter({ internship: 'behind' })
        ? 'behind'
        : onlyFilter({ internship: 'ending' })
          ? 'ending'
          : null;

  return (
    <Shell
      title="Interns"
      description={
        result.state === 'ready'
          ? `${current.length} current intern${current.length === 1 ? '' : 's'}${interns.length > current.length ? ` · ${interns.length - current.length} archived` : ''}`
          : undefined
      }
      toolbar={
        <>
          <button
            type="button"
            className="btn btn-outline"
            disabled={visible.length === 0}
            onClick={() => {
              exportCsv(visible);
              toast(`Exported ${visible.length} intern${visible.length === 1 ? '' : 's'} as a spreadsheet file.`);
            }}
          >
            <Download aria-hidden />
            Export
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            Add intern
          </button>
        </>
      }
    >
      {result.state === 'failed' ? <LoadFailed error={result.error} onRetry={reload} /> : null}

      {result.state === 'ready' ? (
        <AttentionPanel
          version={interns}
          active={attentionFilter}
          onAction={(key) => {
            if (key === 'certificate') return window.location.assign(appUrl('certify', '/'));
            // Pressing the count that is already on shows everyone again.
            if (key === attentionFilter) update(key === 'physical' || key === 'scan' ? { req: 'any' } : { internship: 'any' });
            else if (key === 'physical') quick({ req: 'physical' });
            else if (key === 'scan') quick({ req: 'scan' });
            else if (key === 'behind') quick({ internship: 'behind' });
            else if (key === 'ending') quick({ internship: 'ending' });
            // Bring the list into view only when it is off the screen.
            const bar = document.querySelector('.filter-bar');
            if (bar && bar.getBoundingClientRect().top > window.innerHeight - 160) bar.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        />
      ) : null}
      <section className={`filter-bar${filtersOpen ? ' is-open' : ''}`} aria-label="Search and filters">
        <div className="filter-row">
          <label className="search">
            <span className="visually-hidden">Search interns</span>
            <Search aria-hidden />
            <input
              ref={searchRef}
              className="input"
              type="search"
              placeholder="Search name, school, course…"
              value={filters.q}
              onChange={(event) => update({ q: event.target.value })}
            />
            <kbd className="search-key" aria-hidden>
              /
            </kbd>
          </label>
          <button
            type="button"
            className={`btn btn-outline filter-toggle${filterCount ? ' has-filters' : ''}`}
            aria-expanded={filtersOpen}
            aria-controls="list-filters"
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal aria-hidden />
            Filters{filterCount ? ` · ${filterCount}` : ''}
          </button>
          <Segmented
            className="view-switch"
            label="View"
            value={filters.view}
            onChange={(value) => update({ view: value })}
            options={[
              { value: 'list', label: 'List' },
              { value: 'checklist', label: 'Checklist' },
            ]}
          />
        </div>
        {filtersOpen ? (
          <div className="filter-panel" id="list-filters">
            <FilterSelect label="Internship" value={filters.internship} onChange={(value) => update({ internship: value })} options={INTERNSHIP_OPTIONS} />
            <FilterSelect label="Requirements" value={filters.req} onChange={(value) => update({ req: value })} options={REQUIREMENT_OPTIONS} />
            <FilterSelect
              label="School"
              value={filters.school}
              onChange={(value) => update({ school: value })}
              options={[{ value: '', label: 'Any school' }, ...schools.map((school) => ({ value: school, label: school }))]}
            />
            <FilterSelect
              label="Role"
              value={filters.dept}
              onChange={(value) => update({ dept: value })}
              options={[{ value: '', label: 'Any role' }, ...departments.map((dept) => ({ value: dept, label: dept }))]}
            />
            <FilterSelect label="Records" value={filters.show} onChange={(value) => update({ show: value })} options={SHOW_OPTIONS} />
            <FilterSelect label="Group by" value={filters.group} onChange={(value) => update({ group: value })} options={GROUP_OPTIONS} />
          </div>
        ) : null}
        {filtered || filters.group !== 'none' ? (
          <div className="filter-summary" aria-live="polite">
            <span className="tabular">
              {result.state === 'ready' ? `Showing ${visible.length} of ${filters.show === 'current' ? current.length : interns.length}` : 'Loading…'}
            </span>
            {chips.map((chip) => (
              <button key={chip.key} type="button" className="chip" onClick={() => update({ [chip.key]: DEFAULTS[chip.key] })}>
                {chip.label}
                <X aria-label={`Clear ${chip.label}`} />
              </button>
            ))}
            {filters.group !== 'none' ? (
              <button type="button" className="chip" onClick={() => update({ group: 'none' })}>
                Grouped by {GROUP_OPTIONS.find((o) => o.value === filters.group)?.label.toLowerCase()}
                <X aria-label="Stop grouping" />
              </button>
            ) : null}
            <button type="button" className="btn btn-text btn-small" onClick={() => quick({ group: 'none' })}>
              Clear all
            </button>
          </div>
        ) : null}
      </section>

      {result.state !== 'failed' ? (
        <div className={`table-wrap${filters.view === 'checklist' ? ' is-checklist' : ''}`}>
          {filters.view === 'checklist' ? (
            <p className="table-legend">
              <span className="req-mark is-done">
                <Check aria-hidden />
              </span>
              all in
              <span className="req-mark is-partial">Paper</span>
              <span className="req-mark is-partial">Scan</span>
              the copy still missing
              <span className="req-mark is-none">
                <X aria-hidden />
              </span>
              nothing in yet
            </p>
          ) : null}
          <table className={`data-table${filters.view === 'checklist' ? ' checklist-table' : ''}`}>
            <thead>
              {filters.view === 'checklist' ? (
                <tr>
                  <th scope="col" aria-sort={ariaSort(filters, 'name')}>
                    <SortButton column="name" label="Intern" filters={filters} update={update} />
                  </th>
                  {REQUIREMENTS.map((item) => (
                    <th key={item.key} scope="col" title={item.label}>
                      {item.shortLabel}
                    </th>
                  ))}
                  <th scope="col" aria-sort={ariaSort(filters, 'requirements')}>
                    <SortButton column="requirements" label="Done" filters={filters} update={update} />
                  </th>
                </tr>
              ) : (
                <tr>
                  <th scope="col" aria-sort={ariaSort(filters, 'name')}>
                    <SortButton column="name" label="Intern" filters={filters} update={update} />
                  </th>
                  <th scope="col" aria-sort={ariaSort(filters, 'start')}>
                    <SortButton column="start" label="Internship" filters={filters} update={update} />
                  </th>
                  <th scope="col" aria-sort={ariaSort(filters, 'hours')}>
                    <SortButton column="hours" label="OJT hours" filters={filters} update={update} />
                  </th>
                  <th scope="col" aria-sort={ariaSort(filters, 'requirements')}>
                    <SortButton column="requirements" label="Requirements" filters={filters} update={update} />
                  </th>
                  <th scope="col" className="col-updated" aria-sort={ariaSort(filters, 'updated')}>
                    <SortButton column="updated" label="Updated" filters={filters} update={update} />
                  </th>
                </tr>
              )}
            </thead>
            {result.state === 'loading' ? (
              <tbody>
                {Array.from({ length: 5 }, (_, index) => (
                  <tr key={index} className="skeleton-row" aria-hidden>
                    {Array.from({ length: columns }, (_, cell) => (
                      <td key={cell}>
                        <span style={{ width: `${40 + ((index + cell) % 4) * 12}%` }} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ) : (
              groups.map((group) => (
                <tbody key={group.key}>
                  {group.label ? (
                    <tr className="group-row">
                      <th colSpan={columns} scope="rowgroup">
                        {group.label}
                        <span className="group-count tabular">{group.rows.length}</span>
                      </th>
                    </tr>
                  ) : null}
                  {group.rows.map((intern) =>
                    filters.view === 'checklist' ? (
                      <ChecklistRow key={intern.id} intern={intern} onOpen={() => navigate(`/interns/${intern.id}`)} />
                    ) : (
                      <ListRow key={intern.id} intern={intern} onOpen={() => navigate(`/interns/${intern.id}`)} />
                    ),
                  )}
                </tbody>
              ))
            )}
          </table>
          {result.state === 'ready' && checklist && complete.length ? (
            <button type="button" className="fold-row" onClick={() => setShowComplete((value) => !value)} aria-expanded={showComplete}>
              <span className="req-mark is-done">
                <Check aria-hidden />
              </span>
              {showComplete
                ? `Hide the ${complete.length} ${complete.length === 1 ? 'intern' : 'interns'} with everything in`
                : `${complete.length === visible.length ? 'All' : ''} ${complete.length} ${complete.length === 1 ? 'intern has' : 'interns have'} everything in. Show them`.trim()}
            </button>
          ) : null}
          <Pager paging={paging} noun="interns" />
          {result.state === 'ready' && visible.length === 0 ? (
            <div className="empty-state">
              {interns.length === 0 ? (
                <>
                  <p>No intern records yet.</p>
                  <p>Use Add intern to create the first one.</p>
                </>
              ) : (
                <>
                  <p>No interns match these filters.</p>
                  <button type="button" className="btn btn-text" onClick={() => quick({})}>
                    Clear all filters
                  </button>
                </>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {adding ? (
        <ProfileDialog
          onClose={() => setAdding(false)}
          onSaved={(record) => {
            setAdding(false);
            navigate(`/interns/${record.id}`);
          }}
        />
      ) : null}
    </Shell>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className={`filter-select${value && value !== options[0]?.value ? ' is-set' : ''}`}>
      <span className="filter-select-label">{label}</span>
      <select className="select" value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Name, then employee ID, role and school on one quiet line (the school after a cap icon, cut short if long). */
function NameCell({ intern }: { intern: InternSummary }) {
  return (
    <td className="cell-name">
      <Link to={`/interns/${intern.id}`} onClick={(event) => event.stopPropagation()}>
        {intern.fullName}
      </Link>
      {intern.archived ? <span className="archived-tag">Archived</span> : null}
      <InternMeta intern={intern} />
    </td>
  );
}

function ListRow({ intern, onOpen }: { intern: InternSummary; onOpen: () => void }) {
  return (
    <tr className="is-link" onClick={onOpen}>
      <NameCell intern={intern} />
      <td data-label="Internship">
        <InternshipStatusText status={intern.internshipStatus} />
        {/* With no dates, the status ("No dates yet") already says so. */}
        {intern.startDate || intern.endDate ? (
          <span className="cell-sub tabular nowrap">
            {intern.startDate ? formatDateShort(intern.startDate) : 'No start date'} – {shownEndText(intern) ?? 'no end date'}
          </span>
        ) : null}
      </td>
      <td className="cell-hours tabular" data-label="OJT hours">
        {formatHoursCompact(intern.completedHours)} / {intern.requiredHours ? formatHoursCompact(intern.requiredHours) : '—'}
        <Progress value={intern.completedHours} max={intern.requiredHours} label={`${intern.fullName}'s OJT hours`} />
      </td>
      <td data-label="Requirements">
        <RequirementsCellSummary intern={intern} />
      </td>
      <td className="col-updated muted tabular" data-label="Updated">
        {formatTimestampDate(intern.updatedAt)}
      </td>
    </tr>
  );
}

function ChecklistRow({ intern, onOpen }: { intern: InternSummary; onOpen: () => void }) {
  return (
    <tr className="is-link" onClick={onOpen}>
      <NameCell intern={intern} />
      {REQUIREMENTS.map((item) => (
        <td key={item.key} data-label={item.shortLabel} className="req-cell">
          <RequirementMark cell={intern.requirements.find((cell) => cell.key === item.key)!} />
        </td>
      ))}
      <td className="tabular" data-label="Done">
        <span className={`status ${intern.requirementsComplete === intern.requirementsTotal ? 'is-success' : intern.requirementsComplete === 0 ? 'is-danger' : 'is-warning'}`}>
          {intern.requirementsComplete}/{intern.requirementsTotal}
        </span>
      </td>
    </tr>
  );
}
