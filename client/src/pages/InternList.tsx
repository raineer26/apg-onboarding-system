import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  Link2,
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
  type RequirementCell,
  earnsCertificate,
  formatHoursCompact,
  hoursProgress,
  monthName,
  todayIso,
} from '@apg/shared';
import { api } from '../api.ts';
import { Pager, usePaging } from '../components/Pager.tsx';
import { appUrl } from '../apps.ts';
import { InternshipStatusText, LoadFailed, Progress, Segmented, Shell, formatTimestampDate, useLoad } from '../components/ui.tsx';
import { InternMeta } from '../components/InternMeta.tsx';
import { AttentionPanel } from './AttentionPanel.tsx';
import { BatchLinksDialog } from './BatchLinksDialog.tsx';
import { ExportDialog } from './ExportDialog.tsx';
import { Link, useQueryState, useRouter } from '../router.tsx';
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
  batch: '',
  group: 'none',
  sort: 'name',
  dir: 'asc',
  view: 'list',
};
type Filters = typeof DEFAULTS;
/** How the list is shown, as opposed to which interns are in it. */
const LAYOUT_KEYS = new Set<keyof Filters>(['group', 'sort', 'dir', 'view']);

/**
 * The Internship status dropdown, in this order: first the statuses worked out from the dates and hours, then how HR
 * marked the internship as ended. Only the ones someone in view has are offered, each with its count.
 */
const STATUS_FILTERS: InternshipStatus[] = ['ongoing', 'upcoming', 'finished', 'not_scheduled', 'completed', 'incomplete', 'terminated'];

/** Two slices of Ongoing that the Needs attention counts open. They show as a chip when on, not in the dropdown. */
const ATTENTION_SLICES: Record<string, string> = { ending: 'Ending within 30 days', behind: 'Behind on hours' };

const REQUIREMENT_OPTIONS: { value: string; label: string }[] = [
  { value: 'any', label: 'Any requirements' },
  { value: 'pending', label: 'Something missing' },
  { value: 'complete', label: 'All complete' },
  { value: 'scan', label: 'Scanned copy missing' },
  { value: 'physical', label: 'Physical copy missing' },
  { value: 'reviews', label: 'Google reviews to finish' },
];

const GROUP_OPTIONS = [
  { value: 'none', label: 'No grouping' },
  { value: 'batch', label: 'Batch' },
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
  // A batch shows everyone in it, past interns included; otherwise Current / Past / All.
  if (!f.batch && f.show === 'current' && intern.archived) return false;
  if (!f.batch && f.show === 'archived' && !intern.archived) return false;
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
  // Copies still to collect, as Needs attention counts them: not from interns whose internship HR marked as ended.
  if ((f.req === 'scan' || f.req === 'physical') && intern.outcome) return false;
  if (f.req === 'scan' && !intern.requirements.some((cell) => cell.scan === false)) return false;
  if (f.req === 'physical' && !intern.requirements.some((cell) => cell.physical === false)) return false;
  // As Needs attention counts them: reviews sent and waiting for HR, or still owed by an intern whose hours are done.
  if (f.req === 'reviews' && !(intern.reviews.asked && !intern.reviews.cleared && (intern.reviews.toCheck > 0 || earnsCertificate(intern.internshipStatus)))) return false;
  if (f.req.startsWith('missing:')) {
    const cell = intern.requirements.find((item) => item.key === f.req.slice(8));
    if (!cell || cell.status === 'complete') return false;
  }
  if (f.school && intern.school !== f.school) return false;
  if (f.dept && intern.department !== f.dept) return false;
  if (f.batch === 'none' && intern.batch !== null) return false;
  if (f.batch && f.batch !== 'none' && String(intern.batch) !== f.batch) return false;
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const haystack =
      `${intern.fullName} ${intern.sortName} ${intern.employeeId} ${intern.school} ${intern.course} ${intern.department} ${intern.batch ? `batch ${intern.batch}` : ''}`.toLowerCase();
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

const STATUS_ORDER: InternshipStatus[] = ['ongoing', 'upcoming', 'finished', 'completed', 'incomplete', 'terminated', 'not_scheduled'];

function groupKey(intern: InternSummary, group: string): { key: string; label: string; order: string } {
  switch (group) {
    case 'batch':
      // Newest batch first.
      return intern.batch
        ? { key: `b${intern.batch}`, label: `Batch ${intern.batch}`, order: String(100000 - intern.batch).padStart(6, '0') }
        : { key: 'b-', label: 'No batch yet', order: '999999' };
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
 * One mark per requirement in the Checklist: a check when every copy needed is in, the missing copy's name ("Physical copy"
 * or "Scanned copy") when one is still to come, and a cross when nothing has come in. Only what is missing is spelled out.
 * An earlier batch is asked for the physical copy alone (scan null).
 */
function RequirementMark({ cell }: { cell: RequirementCell }) {
  const def = REQUIREMENTS.find((item) => item.key === cell.key)!;
  if (cell.status === 'not_needed') {
    return (
      <span className="req-mark is-na" title={`${def.label}: not needed for this intern.`}>
        N/A
        <span className="visually-hidden"> {def.label}: not needed</span>
      </span>
    );
  }
  const paperMissing = cell.physical === false;
  const parts = [
    cell.scan === null ? '' : `scanned copy ${cell.scan ? 'stored' : 'not yet'}`,
    cell.physical === null ? '' : `physical copy ${cell.physical ? 'in the cabinet' : 'not yet'}`,
  ].filter(Boolean);
  const title = `${def.label}: ${parts.join(', ')}.`;
  if (cell.scan !== false && !paperMissing) {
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
      {cell.scan ? 'Physical copy' : 'Scanned copy'}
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

// ---------------------------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------------------------

export function InternList() {
  const { navigate } = useRouter();
  const [filters, update, reset] = useQueryState(DEFAULTS, 'apg:intern-list');
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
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
  // Each batch with how many interns are in it, newest first, for the Which interns dropdown.
  const batchCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const intern of interns) if (intern.batch !== null) counts.set(intern.batch, (counts.get(intern.batch) ?? 0) + 1);
    return [...counts].sort((a, b) => b[0] - a[0]);
  }, [interns]);
  const noBatch = interns.filter((intern) => intern.batch === null).length;
  // Which interns: Current, Past, All, or one batch (everyone in it).
  const which = filters.batch ? (filters.batch === 'none' ? 'none' : `b${filters.batch}`) : filters.show;
  const pickWhich = (value: string) => {
    if (value === 'none') update({ batch: 'none', show: 'all' });
    else if (value.startsWith('b')) update({ batch: value.slice(1), show: 'all' });
    else update({ show: value, batch: '' });
  };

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
  // Grouped, the whole list is put in group order before it is cut into pages (the sort still applies inside each
  // group), so a group never shows up again on a later page with only part of its count.
  const ordered = useMemo(() => {
    if (filters.group === 'none') return { rows: listed, sizes: new Map<string, number>() };
    const keyed = listed.map((intern) => ({ intern, group: groupKey(intern, filters.group) }));
    keyed.sort((a, b) => a.group.order.localeCompare(b.group.order)); // stable: keeps the chosen sort within a group
    const sizes = new Map<string, number>();
    for (const { group } of keyed) sizes.set(group.key, (sizes.get(group.key) ?? 0) + 1);
    return { rows: keyed.map((item) => item.intern), sizes };
  }, [listed, filters.group]);
  const paging = usePaging(ordered.rows, [filters, showComplete], 'interns');

  const groups = useMemo(() => {
    if (filters.group === 'none') return [{ key: 'all', label: '', total: 0, continued: false, rows: paging.rows }];
    const list: { key: string; label: string; total: number; continued: boolean; rows: InternSummary[] }[] = [];
    paging.rows.forEach((intern, index) => {
      const group = groupKey(intern, filters.group);
      const last = list[list.length - 1];
      if (last?.key === group.key) last.rows.push(intern);
      else {
        // The first group on a page may have started on the page before.
        const before = index === 0 && paging.from > 1 ? ordered.rows[paging.from - 2] : undefined;
        const continued = Boolean(before) && groupKey(before!, filters.group).key === group.key;
        list.push({ key: group.key, label: group.label, total: ordered.sizes.get(group.key) ?? 0, continued, rows: [intern] });
      }
    });
    return list;
  }, [paging.rows, paging.from, ordered, filters.group]);

  // Chips for the filters kept under More (the others show in their own dropdowns beside the search).
  const chips: { key: keyof Filters; label: string }[] = [];
  if (filters.school) chips.push({ key: 'school', label: filters.school });
  if (filters.dept) chips.push({ key: 'dept', label: filters.dept });
  const filtered = (['q', 'show', 'internship', 'req', 'batch', 'school', 'dept'] as const).some((key) => filters[key] !== DEFAULTS[key]);
  const moreCount = chips.length;
  // A Needs attention slice (ending soon, behind) is not in the dropdown, so it shows as a chip that clears it.
  if (ATTENTION_SLICES[filters.internship]) chips.unshift({ key: 'internship', label: ATTENTION_SLICES[filters.internship] });
  const statusOptions = useMemo(() => {
    const counts = new Map<InternshipStatus, number>();
    for (const intern of interns) {
      if (matches(intern, { ...filters, internship: 'any' }, today)) counts.set(intern.internshipStatus, (counts.get(intern.internshipStatus) ?? 0) + 1);
    }
    const options = [{ value: 'any', label: 'Any status' }];
    for (const status of STATUS_FILTERS) {
      const count = counts.get(status) ?? 0;
      if (count || filters.internship === status) options.push({ value: status, label: `${INTERNSHIP_STATUS_LABEL[status]} (${count})` });
    }
    return options;
  }, [interns, filters, today]);
  const columns = filters.view === 'checklist' ? 2 + REQUIREMENTS.length : 5;

  const quick = (changes: Partial<Filters>) => update({ ...DEFAULTS, view: filters.view, group: filters.group, ...changes });
  // The "Needs attention" count whose filter is on (only when it is the one filter in use; sorting and view don't count).
  const onlyFilter = (changes: Partial<Filters>) =>
    (Object.keys(DEFAULTS) as (keyof Filters)[]).every((key) => LAYOUT_KEYS.has(key) || filters[key] === (changes[key] ?? DEFAULTS[key]));
  const attentionFilter: AttentionKey | null = onlyFilter({ req: 'physical' })
    ? 'physical'
    : onlyFilter({ req: 'reviews' })
      ? 'reviews'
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
      toolbar={
        <>
          <button type="button" className="btn btn-outline" disabled={interns.length === 0} onClick={() => setExporting(true)}>
            <Download aria-hidden />
            Export
          </button>
          {/* A private link for each intern on the list at once (pick a batch first): see BatchLinksDialog. */}
          <button type="button" className="btn btn-outline" disabled={!visible.some((intern) => !intern.archived)} onClick={() => setLinking(true)}>
            <Link2 aria-hidden />
            Intern links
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
            if (key === attentionFilter) update(key === 'physical' || key === 'scan' || key === 'reviews' ? { req: 'any' } : { internship: 'any' });
            else if (key === 'physical') quick({ req: 'physical' });
            else if (key === 'reviews') quick({ req: 'reviews' });
            else if (key === 'scan') quick({ req: 'scan' });
            else if (key === 'behind') quick({ internship: 'behind' });
            else if (key === 'ending') quick({ internship: 'ending' });
            // Bring the list into view only when it is off the screen.
            const bar = document.querySelector('.filter-bar');
            if (bar && bar.getBoundingClientRect().top > window.innerHeight - 160) bar.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        />
      ) : null}
      <section className={`filter-bar${moreOpen ? ' is-open' : ''}`} aria-label="Search and filters">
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
          {/* Always shown: which interns (or a batch), their status and their requirements. */}
          <label className={`filter-select is-inline${which !== 'current' ? ' is-set' : ''}`}>
            <span className="visually-hidden">Which interns</span>
            <select className="select" value={which} onChange={(event) => pickWhich(event.target.value)}>
              <option value="current">Current interns ({current.length})</option>
              <option value="archived">Past interns ({interns.length - current.length})</option>
              <option value="all">All interns ({interns.length})</option>
              {batchCounts.length ? (
                <optgroup label="By batch">
                  {batchCounts.map(([batch, count]) => (
                    <option key={batch} value={`b${batch}`}>
                      Batch {batch} ({count})
                    </option>
                  ))}
                  {noBatch ? <option value="none">No batch yet ({noBatch})</option> : null}
                </optgroup>
              ) : null}
            </select>
          </label>
          <FilterSelect
            inline
            label="Internship status"
            value={ATTENTION_SLICES[filters.internship] ? 'any' : filters.internship}
            onChange={(value) => update({ internship: value })}
            options={statusOptions}
          />
          <FilterSelect inline label="Requirements" value={filters.req} onChange={(value) => update({ req: value })} options={REQUIREMENT_OPTIONS} />
          <button
            type="button"
            className={`btn btn-outline filter-toggle${moreCount ? ' has-filters' : ''}`}
            aria-expanded={moreOpen}
            aria-controls="list-more-filters"
            title="School, role and grouping"
            onClick={() => setMoreOpen((open) => !open)}
          >
            <SlidersHorizontal aria-hidden />
            More{moreCount ? ` · ${moreCount}` : ''}
          </button>
          <Segmented
            className="view-switch"
            label="View"
            value={filters.view === 'checklist' ? 'checklist' : 'list'}
            onChange={(value) => update({ view: value })}
            options={[
              { value: 'list', label: 'List' },
              { value: 'checklist', label: 'Checklist' },
            ]}
          />
        </div>
        {moreOpen ? (
          <div className="filter-panel" id="list-more-filters">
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
            <FilterSelect label="Group by" value={filters.group} onChange={(value) => update({ group: value })} options={GROUP_OPTIONS} />
          </div>
        ) : null}
        {filtered || filters.group !== 'none' ? (
          <div className="filter-summary" aria-live="polite">
            <span className="tabular">
              {result.state === 'ready' ? `Showing ${visible.length} of ${filters.show === 'current' && !filters.batch ? current.length : interns.length}` : 'Loading…'}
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
              <span className="req-mark is-partial">Physical copy</span>
              <span className="req-mark is-partial">Scanned copy</span>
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
                        {group.continued ? <span className="group-continued"> (continued)</span> : null}
                        <span className="group-count tabular" title={`${group.total} in this group`}>
                          {group.total}
                        </span>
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

      {exporting ? (
        <ExportDialog
          interns={interns}
          shown={visible}
          currentBatch={filters.batch ? (filters.batch === 'none' ? 'none' : Number(filters.batch)) : null}
          onClose={() => setExporting(false)}
        />
      ) : null}
      {linking ? (
        <BatchLinksDialog
          interns={visible}
          scope={
            (['q', 'internship', 'req', 'school', 'dept'] as const).some((key) => filters[key] !== DEFAULTS[key])
              ? 'the interns shown on the list'
              : which.startsWith('b')
                ? `Batch ${which.slice(1)}`
                : { current: 'current interns', archived: 'past interns', all: 'all interns', none: 'interns with no batch yet' }[which] ?? 'the interns shown on the list'
          }
          onClose={() => setLinking(false)}
        />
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

/** A dropdown filter; `inline` ones sit beside the search with their label read out but not shown. */
function FilterSelect({
  label,
  value,
  onChange,
  options,
  inline = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  inline?: boolean;
}) {
  return (
    <label className={`filter-select${inline ? ' is-inline' : ''}${value && value !== options[0]?.value ? ' is-set' : ''}`}>
      <span className={inline ? 'visually-hidden' : 'filter-select-label'}>{label}</span>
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

/** Name, then employee ID and role on one quiet line. */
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
        {/* Status only; the start and end dates are on the intern's record. */}
        <InternshipStatusText status={intern.internshipStatus} />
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
