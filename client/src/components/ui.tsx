import { Award, GraduationCap, LogOut, RefreshCw, Settings, Type, Users } from 'lucide-react';
import { type ReactNode, createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  type CertificateStatus,
  type InternshipStatus,
  type Overview,
  type RequirementStatus,
  CERTIFICATE_STATUS_LABEL,
  INTERNSHIP_STATUS_LABEL,
  REQUIREMENT_STATUS_LABEL,
  OFFICE_TIME_ZONE,
} from '@apg/shared';
import logo from '../assets/logo-phoenix.png';
import { api, errorMessage } from '../api.ts';
import { BackLink } from './BackLink.tsx';
import { HelpButton } from './Guide.tsx';
import { SearchPalette } from './SearchPalette.tsx';
import { Link, useRouter } from '../router.tsx';
import { useSession } from '../session.tsx';

// ---------------------------------------------------------------------------------------------------------------
// Page shell
// ---------------------------------------------------------------------------------------------------------------

const SECTIONS = [
  { to: '/', label: 'Interns', icon: Users, match: (path: string) => path === '/' || path.startsWith('/interns'), count: () => 0, countLabel: '' },
  {
    to: '/certificates',
    label: 'Certificates',
    icon: Award,
    match: (path: string) => path.startsWith('/certificates'),
    count: (overview: Overview) => overview.certificateDrafts,
    countLabel: 'draft',
  },
  {
    to: '/schools',
    label: 'Schools',
    icon: GraduationCap,
    match: (path: string) => path.startsWith('/schools'),
    count: () => 0,
    countLabel: '',
  },
  {
    to: '/settings',
    label: 'Settings',
    icon: Settings,
    match: (path: string) => path.startsWith('/settings') || path.startsWith('/activity'),
    count: () => 0,
    countLabel: '',
  },
];

/** Counts next to the section names, refreshed on every page change. */
function useOverview(path: string): Overview | null {
  const [overview, setOverview] = useState<Overview | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    api<Overview>('/overview', { signal: controller.signal })
      .then(setOverview)
      .catch(() => {});
    return () => controller.abort();
  }, [path]);
  return overview;
}

/** Tabs that are links, with the gold thumb sliding to the current one. */
function SectionTabs() {
  const { path } = useRouter();
  const barRef = useRef<HTMLElement>(null);
  const [thumb, setThumb] = useState<{ x: number; width: number } | null>(null);
  const activeIndex = SECTIONS.findIndex((section) => section.match(path));
  const overview = useOverview(path);

  useLayoutEffect(() => {
    const measure = () => {
      const link = barRef.current?.querySelectorAll<HTMLAnchorElement>('a')[activeIndex];
      setThumb(link ? { x: link.offsetLeft, width: link.offsetWidth } : null);
    };
    measure();
    window.addEventListener('resize', measure);
    document.fonts?.ready.then(measure).catch(() => {});
    return () => window.removeEventListener('resize', measure);
  }, [activeIndex, overview]);

  return (
    <nav className="tabs" aria-label="Sections" ref={barRef}>
      {thumb ? (
        <span className="tabs-thumb" style={{ width: thumb.width, transform: `translateX(${thumb.x}px)` }} aria-hidden />
      ) : null}
      {SECTIONS.map((section, index) => {
        const count = overview ? section.count(overview) : 0;
        return (
          <Link key={section.to} to={section.to} aria-current={index === activeIndex ? 'page' : undefined}>
            <section.icon aria-hidden />
            {section.label}
            {count ? (
              <span className="nav-count tabular" title={`${count} ${section.countLabel}${count === 1 ? '' : 's'} not issued yet`}>
                {count}
                <span className="nav-count-word"> {section.countLabel}{count === 1 ? '' : 's'}</span>
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

const TEXT_SIZE_KEY = 'apg:text-size';

/** Applies the larger-text choice saved on this device. Called once before the first render. */
export function applySavedTextSize(): void {
  try {
    if (localStorage.getItem(TEXT_SIZE_KEY) === 'large') document.documentElement.dataset.textSize = 'large';
  } catch {
    // Storage blocked: normal size.
  }
}

/** "Larger text" switch, remembered on this device only. */
function TextSizeToggle() {
  const [large, setLarge] = useState(() => document.documentElement.dataset.textSize === 'large');
  return (
    <button
      type="button"
      className={`text-size-toggle${large ? ' is-on' : ''}`}
      aria-pressed={large}
      title={large ? 'Back to normal text size' : 'Make the text larger'}
      onClick={() => {
        const next = !large;
        setLarge(next);
        if (next) document.documentElement.dataset.textSize = 'large';
        else delete document.documentElement.dataset.textSize;
        try {
          if (next) localStorage.setItem(TEXT_SIZE_KEY, 'large');
          else localStorage.removeItem(TEXT_SIZE_KEY);
        } catch {
          // Storage blocked: the choice lasts until the page is reloaded.
        }
        window.dispatchEvent(new Event('resize'));
      }}
    >
      <Type aria-hidden />
      <span className="text-size-label">Larger text</span>
    </button>
  );
}

export function Brand({ sub = 'Internship Records' }: { sub?: string }) {
  return (
    <span className="brand">
      <img src={logo} alt="" />
      <span>
        <span className="brand-name">ALPHA PREMIER</span>
        <span className="brand-sub">{sub}</span>
      </span>
    </span>
  );
}

interface ShellProps {
  kicker?: string;
  /** A "Back" link above the title for inner pages; `fallback` is used when the page was opened directly. */
  back?: { fallback: string; label: string };
  title: ReactNode;
  description?: ReactNode;
  toolbar?: ReactNode;
  toolbarNote?: ReactNode;
  children: ReactNode;
}

/** Places in the frame where the current page puts its title, buttons and note. */
interface FrameSlots {
  title: HTMLElement | null;
  toolbar: HTMLElement | null;
  note: HTMLElement | null;
}

const FrameContext = createContext<FrameSlots | null>(null);

/**
 * The header and section menu, kept on screen while moving between pages, so only the content below changes (no
 * reload feel, and the gold highlight slides to the new section).
 */
export function AppFrame({ children }: { children: ReactNode }) {
  const { user, signOut } = useSession();
  const [slots, setSlots] = useState<FrameSlots>({ title: null, toolbar: null, note: null });
  const slotRef = (name: keyof FrameSlots) => (element: HTMLElement | null) =>
    setSlots((current) => (current[name] === element ? current : { ...current, [name]: element }));
  const titleRef = useCallback(slotRef('title'), []);
  const toolbarRef = useCallback(slotRef('toolbar'), []);
  const noteRef = useCallback(slotRef('note'), []);
  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-title">
          <Link to="/" className="brand" aria-label="APG Internship Records home">
            <img src={logo} alt="" />
            <span className="brand-name">ALPHA PREMIER</span>
          </Link>
          <div className="header-title-slot" ref={titleRef} />
        </div>
        <div className="header-links">
          <SearchPalette />
          <HelpButton />
          <TextSizeToggle />
          <span className="header-user" title={user.email}>
            {user.name}
          </span>
          <button type="button" onClick={() => void signOut()}>
            <LogOut aria-hidden />
            Sign out
          </button>
        </div>
      </header>
      <div className="app-toolbar">
        <SectionTabs />
        <div className="toolbar-actions" ref={toolbarRef} />
        <div className="toolbar-note" ref={noteRef} />
      </div>
      <FrameContext.Provider value={slots}>
        <main>{children}</main>
      </FrameContext.Provider>
    </div>
  );
}

/** A page: its title and buttons go into the frame above; its content fades in below. */
export function Shell({ kicker = 'Intern records', back, title, description, toolbar, toolbarNote, children }: ShellProps) {
  const slots = useContext(FrameContext);
  useEffect(() => {
    const text = typeof title === 'string' ? title : '';
    document.title = text ? `${text} · APG Internship Records` : 'APG Internship Records';
  }, [title]);
  if (!slots) {
    // Not inside the frame (should not happen): give the page its own.
    return (
      <AppFrame>
        <Shell kicker={kicker} back={back} title={title} description={description} toolbar={toolbar} toolbarNote={toolbarNote}>
          {children}
        </Shell>
      </AppFrame>
    );
  }
  const head = (
    <>
      {back ? <BackLink fallback={back.fallback} label={back.label} /> : null}
      <p className="kicker">{kicker}</p>
      <h1>{title}</h1>
      {description ? <p className="description">{description}</p> : null}
    </>
  );
  return (
    <>
      {slots.title ? createPortal(head, slots.title) : null}
      {slots.toolbar && toolbar ? createPortal(toolbar, slots.toolbar) : null}
      {slots.note && toolbarNote ? createPortal(toolbarNote, slots.note) : null}
      <div className="page-content">{children}</div>
    </>
  );
}
// ---------------------------------------------------------------------------------------------------------------
// Status words
// ---------------------------------------------------------------------------------------------------------------

const REQUIREMENT_TONE: Record<RequirementStatus, string> = {
  complete: 'is-success',
  needs_original: 'is-warning',
  needs_scan: 'is-warning',
  missing: 'is-danger',
};

export function RequirementStatusText({ status }: { status: RequirementStatus }) {
  return <span className={`status ${REQUIREMENT_TONE[status]}`}>{REQUIREMENT_STATUS_LABEL[status]}</span>;
}

const INTERNSHIP_TONE: Record<InternshipStatus, string> = {
  not_scheduled: '',
  upcoming: '',
  ongoing: 'is-gold',
  finished: 'is-success',
};

export function InternshipStatusText({ status }: { status: InternshipStatus }) {
  return <span className={`status ${INTERNSHIP_TONE[status]}`}>{INTERNSHIP_STATUS_LABEL[status]}</span>;
}

const CERTIFICATE_TONE: Record<CertificateStatus, string> = { draft: 'is-warning', saved: 'is-success', uploaded: 'is-success' };

export function CertificateStatusText({ status }: { status: CertificateStatus | 'none' }) {
  if (status === 'none') return <span className="status">Not started</span>;
  return <span className={`status ${CERTIFICATE_TONE[status]}`}>{CERTIFICATE_STATUS_LABEL[status]}</span>;
}

// ---------------------------------------------------------------------------------------------------------------
// Segmented switch: the round glass bar with the gold thumb sliding to the chosen option
// ---------------------------------------------------------------------------------------------------------------

interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  count?: number;
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className = '',
}: {
  value: T;
  options: SegmentedOption<T>[];
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; width: number } | null>(null);
  const activeIndex = options.findIndex((option) => option.value === value);

  useLayoutEffect(() => {
    const measure = () => {
      const button = barRef.current?.querySelectorAll<HTMLButtonElement>('button')[activeIndex];
      setThumb(button ? { x: button.offsetLeft, width: button.offsetWidth } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (barRef.current) observer.observe(barRef.current);
    document.fonts?.ready.then(measure).catch(() => {});
    return () => observer.disconnect();
  }, [activeIndex, options.length]);

  return (
    <div className={`tabs segmented ${className}`} role="radiogroup" aria-label={label} ref={barRef}>
      {thumb ? <span className="tabs-thumb" style={{ width: thumb.width, transform: `translateX(${thumb.x}px)` }} aria-hidden /> : null}
      {options.map((option, index) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={index === activeIndex}
          tabIndex={index === activeIndex ? 0 : -1}
          onClick={() => onChange(option.value)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
            event.preventDefault();
            const next = options[(index + (event.key === 'ArrowRight' ? 1 : options.length - 1)) % options.length];
            onChange(next.value);
            requestAnimationFrame(() => barRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus());
          }}
        >
          {option.label}
          {option.count !== undefined ? <span className="segmented-count tabular">{option.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Stat tiles: a number with its label, optionally a filter shortcut
// ---------------------------------------------------------------------------------------------------------------

export function StatTile({
  label,
  value,
  sub,
  progress,
  tone,
  active,
  onClick,
  icon,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  progress?: { value: number; max: number };
  tone?: 'warning' | 'success' | 'danger';
  active?: boolean;
  onClick?: () => void;
  icon?: ReactNode;
}) {
  const content = (
    <>
      <span className="stat-label">
        {icon}
        {label}
      </span>
      <span className={`stat-value tabular${tone ? ` is-${tone}` : ''}`}>{value}</span>
      {sub ? <span className="stat-sub">{sub}</span> : null}
      {progress ? <Progress value={progress.value} max={progress.max} label={label} /> : null}
    </>
  );
  return onClick ? (
    <button type="button" className={`stat-tile is-button${active ? ' is-active' : ''}`} onClick={onClick} aria-pressed={active}>
      {content}
    </button>
  ) : (
    <div className="stat-tile">{content}</div>
  );
}

export function Progress({ value, max, label }: { value: number; max: number; label: string }) {
  const ratio = max > 0 ? Math.min(1, value / max) : 0;
  return (
    <div
      className={`progress${ratio >= 1 ? ' is-done' : ''}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
    >
      <span style={{ transform: `scaleX(${ratio})` }} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------------------------

export function LoadFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="load-failed" role="alert">
      <span>Couldn't load. {errorMessage(error)}</span>
      <button type="button" className="btn btn-text" onClick={onRetry}>
        <RefreshCw aria-hidden />
        Retry
      </button>
    </div>
  );
}

export type Loadable<T> = { state: 'loading' } | { state: 'ready'; data: T } | { state: 'failed'; error: unknown };

/** Loads data, keeps what is on screen while it reloads, and gives a retry. */
/** Last results of loads that asked to be kept, so a page opened again shows them at once while it refreshes. */
const loadCache = new Map<string, unknown>();

/** Forgets kept results (on sign-out, so the next person never sees them). */
export function clearLoadCache(): void {
  loadCache.clear();
}

/**
 * Loads data for a page. With cacheKey, the last result shows straight away when the page is opened again, and the
 * fresh data replaces it quietly when it arrives.
 */
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[], cacheKey?: string) {
  const [result, setResult] = useState<Loadable<T>>(() =>
    cacheKey && loadCache.has(cacheKey) ? { state: 'ready', data: loadCache.get(cacheKey) as T } : { state: 'loading' },
  );
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((data) => {
        if (cacheKey) loadCache.set(cacheKey, data);
        setResult({ state: 'ready', data });
      })
      .catch((error) => {
        if ((error as Error).name !== 'AbortError') setResult({ state: 'failed', error });
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const setData = useCallback(
    (data: T) => {
      if (cacheKey) loadCache.set(cacheKey, data);
      setResult({ state: 'ready', data });
    },
    [cacheKey],
  );
  return { result, reload, setData };
}

// ---------------------------------------------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------------------------------------------

const dateTime = new Intl.DateTimeFormat('en-PH', {
  timeZone: OFFICE_TIME_ZONE,
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const dateOnly = new Intl.DateTimeFormat('en-PH', { timeZone: OFFICE_TIME_ZONE, month: 'short', day: 'numeric', year: 'numeric' });

export function formatTimestamp(iso: string): string {
  return dateTime.format(new Date(iso));
}

export function formatTimestampDate(iso: string): string {
  return dateOnly.format(new Date(iso));
}
