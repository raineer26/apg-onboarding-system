import { LayoutGrid, type LucideIcon, LogOut, RefreshCw, Settings, Type } from 'lucide-react';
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
// Each app's own icon, beside its name in the header and on sign-in: Certify's is the company-issued certificate
// icon, and Onboard's is drawn to match it (a person with a check). The company phoenix stays where the company is
// meant: the ID card, its back and the print sheet.
import certifyIcon from '../assets/certify-icon.png';
import companyLogo from '../assets/logo-phoenix.png';
import onboardIcon from '../assets/onboard-icon.svg';
import { api, errorMessage } from '../api.ts';
import type { AppKey } from '../apps.ts';
import { BackLink } from './BackLink.tsx';
import { MoreMenu } from './MoreMenu.tsx';
import { Link, useRouter } from '../router.tsx';
import { useSession } from '../session.tsx';

// ---------------------------------------------------------------------------------------------------------------
// Page shell
// ---------------------------------------------------------------------------------------------------------------

/** One entry of an app's section menu. */
export interface FrameSection {
  to: string;
  label: string;
  icon: LucideIcon;
  match: (path: string) => boolean;
  /** A small count after the label (e.g. drafts not issued yet), from the app's /overview. */
  count?: (overview: Overview) => number;
  countLabel?: string;
}

/** What makes the shared page frame one app or the other. */
export interface AppInfo {
  key: AppKey;
  /** "APG Onboard": the browser tab's title after the page name. */
  title: string;
  sections: FrameSection[];
  /** Extra header buttons, e.g. search and the guide. */
  tools?: ReactNode;
  /** The app's Settings: an icon at the top right (not a tab), lit while one of its pages is open. */
  settings?: { to: string; match: (path: string) => boolean };
}

const AppInfoContext = createContext<AppInfo | null>(null);

/** Each app's icon. The two are separate systems, opened at their own addresses, so the header shows only its own. */
export const APP_ICONS: Record<AppKey, string> = { onboard: onboardIcon, certify: certifyIcon };

/** The page, in either app, where HR picks APG Onboard or APG Certify after signing in once. */
export const SYSTEMS_PATH = '/systems';

/** Counts next to the section names, refreshed on every page change. */
function useOverview(path: string, wanted: boolean): Overview | null {
  const [overview, setOverview] = useState<Overview | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    api<Overview>('/overview', { signal: controller.signal })
      .then(setOverview)
      .catch(() => {});
    return () => controller.abort();
  }, [path, wanted]);
  return overview;
}

/** Tabs that are links, with the gold thumb sliding to the current one. One section alone needs no tabs. */
function SectionTabs({ sections }: { sections: FrameSection[] }) {
  const { path } = useRouter();
  const barRef = useRef<HTMLElement>(null);
  const [thumb, setThumb] = useState<{ x: number; width: number } | null>(null);
  const activeIndex = sections.findIndex((section) => section.match(path));
  const overview = useOverview(path, sections.some((section) => section.count));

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

  if (sections.length < 2) return null;
  return (
    <nav className="tabs" aria-label="Sections" ref={barRef}>
      {thumb ? (
        <span className="tabs-thumb" style={{ width: thumb.width, transform: `translateX(${thumb.x}px)` }} aria-hidden />
      ) : null}
      {sections.map((section, index) => {
        const count = overview && section.count ? section.count(overview) : 0;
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

function applyTextSize(large: boolean): void {
  if (large) document.documentElement.dataset.textSize = 'large';
  else delete document.documentElement.dataset.textSize;
  try {
    if (large) localStorage.setItem(TEXT_SIZE_KEY, 'large');
    else localStorage.removeItem(TEXT_SIZE_KEY);
  } catch {
    // Storage blocked: the choice lasts until the page is reloaded.
  }
  window.dispatchEvent(new Event('resize'));
}

/** Settings → Display: the "Larger text" switch, remembered on this computer only (it used to sit in the header). */
export function LargerTextSetting() {
  const [large, setLarge] = useState(() => document.documentElement.dataset.textSize === 'large');
  return (
    <section className="panel panel-row" aria-labelledby="display-heading">
      <div>
        <h2 id="display-heading">
          <Type aria-hidden className="panel-row-icon" />
          Larger text
        </h2>
        <p className="panel-text">Makes all text bigger on this computer only. Each computer keeps its own choice.</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={large}
        aria-labelledby="display-heading"
        className={`switch${large ? ' is-on' : ''}`}
        onClick={() => {
          applyTextSize(!large);
          setLarge(!large);
        }}
      >
        <span className="switch-track" aria-hidden>
          <span className="switch-thumb" />
        </span>
        <span className="switch-label">{large ? 'On' : 'Off'}</span>
      </button>
    </section>
  );
}

/**
 * An icon and name with a line under the name: an app's own (the intern's link page), or the company phoenix where
 * both systems are meant (the one sign-in and the "choose a system" page).
 */
export function Brand({ app, name, sub }: { app: AppKey | 'company'; name: string; sub: string }) {
  return (
    <span className={`brand${app === 'company' ? ' is-company' : ''}`}>
      <img src={app === 'company' ? companyLogo : APP_ICONS[app]} alt="" />
      <span>
        <span className="brand-name">{name}</span>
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
export function AppFrame({ app, children }: { app: AppInfo; children: ReactNode }) {
  const { user, signOut } = useSession();
  const { path } = useRouter();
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
          <div className="brand-row">
            <Link to="/" className="brand" aria-label={`${app.title} home`}>
              <img src={APP_ICONS[app.key]} alt="" />
              <span className="brand-name">{app.title}</span>
            </Link>
          </div>
          <div className="header-title-slot" ref={titleRef} />
        </div>
        {/* Top right: Help (?), Settings, Systems, and the signed-in name, whose menu has Sign out. */}
        <div className="header-links">
          {app.tools}
          {app.settings ? (
            <Link
              to={app.settings.to}
              className={`header-icon${app.settings.match(path) ? ' is-current' : ''}`}
              aria-label="Settings"
              title="Settings"
              aria-current={app.settings.match(path) ? 'page' : undefined}
            >
              <Settings aria-hidden />
            </Link>
          ) : null}
          {/* Back to the choice between the two systems, still signed in. */}
          <Link to={SYSTEMS_PATH} className="header-icon" aria-label="Systems: choose APG Onboard or APG Certify" title="Systems: APG Onboard or APG Certify">
            <LayoutGrid aria-hidden />
          </Link>
          <span className="account-menu">
            <MoreMenu
              label={user.name}
              items={[{ label: 'Sign out', icon: <LogOut aria-hidden />, hint: user.email, onSelect: () => void signOut() }]}
            />
          </span>
        </div>
      </header>
      <div className="app-toolbar">
        <SectionTabs sections={app.sections} />
        <div className="toolbar-actions" ref={toolbarRef} />
        <div className="toolbar-note" ref={noteRef} />
      </div>
      <AppInfoContext.Provider value={app}>
        <FrameContext.Provider value={slots}>
          <main>{children}</main>
        </FrameContext.Provider>
      </AppInfoContext.Provider>
    </div>
  );
}

/**
 * A page: its title and buttons go into the frame above; its content fades in below. Main pages need no kicker (the
 * menu shows where you are); inner pages use it to say what they belong to. The description is for live facts such
 * as counts, not instructions.
 */
export function Shell({ kicker, back, title, description, toolbar, toolbarNote, children }: ShellProps) {
  const slots = useContext(FrameContext);
  const appTitle = useContext(AppInfoContext)?.title ?? 'APG';
  useEffect(() => {
    const text = typeof title === 'string' ? title : '';
    document.title = text ? `${text} · ${appTitle}` : appTitle;
  }, [title, appTitle]);
  if (!slots) return <div className="page-content">{children}</div>;
  const head = (
    <>
      {back ? <BackLink fallback={back.fallback} label={back.label} /> : null}
      {kicker ? <p className="kicker">{kicker}</p> : null}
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
/** Forgets remembered page data: one entry, or all of it (e.g. on sign-out). */
export function clearLoadCache(key?: string): void {
  if (key) loadCache.delete(key);
  else loadCache.clear();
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
