import { LayoutGrid, type LucideIcon, LogOut, RefreshCw, Settings, Type } from 'lucide-react';
import { type ReactNode, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import onboardIcon from '../assets/onboard-icon.png';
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
    <nav className="tabs header-nav" aria-label="Pages" ref={barRef}>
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

/** The cookie both apps read: they run on different ports, so their own storage is separate, but cookies are shared. */
const TEXT_SIZE_COOKIE = 'apg_text_size';

/** Applies the larger-text choice saved on this computer (in either app). Called once before the first render. */
export function applySavedTextSize(): void {
  const fromCookie = document.cookie.split(';').some((part) => part.trim() === `${TEXT_SIZE_COOKIE}=large`);
  let fromStorage = false;
  try {
    fromStorage = localStorage.getItem(TEXT_SIZE_KEY) === 'large';
  } catch {
    // Storage blocked: the cookie alone decides.
  }
  if (fromCookie || fromStorage) document.documentElement.dataset.textSize = 'large';
}

function applyTextSize(large: boolean): void {
  if (large) document.documentElement.dataset.textSize = 'large';
  else delete document.documentElement.dataset.textSize;
  document.cookie = large ? `${TEXT_SIZE_COOKIE}=large; path=/; max-age=31536000; SameSite=Lax` : `${TEXT_SIZE_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
  try {
    if (large) localStorage.setItem(TEXT_SIZE_KEY, 'large');
    else localStorage.removeItem(TEXT_SIZE_KEY);
  } catch {
    // Storage blocked: the cookie still keeps it.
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
        <p className="panel-text">Makes all text bigger in APG Onboard and APG Certify, on this computer only. Each computer keeps its own choice.</p>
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
        <Wordmark name={name} />
        <span className="brand-sub">{sub}</span>
      </span>
    </span>
  );
}

/** An app's name in capitals, with "APG" in gold: "APG ONBOARD", "APG CERTIFY". Other names are set as they are. */
export function Wordmark({ name }: { name: string }) {
  const rest = name.replace(/^APG\s+/, '');
  return (
    <span className="brand-name">
      {rest !== name ? (
        <>
          <span className="brand-apg">APG</span> {rest}
        </>
      ) : (
        name
      )}
    </span>
  );
}

interface ShellProps {
  kicker?: string;
  /** A "Back" link above the title for inner pages; `fallback` is used when the page was opened directly. */
  back?: { fallback: string; label: string; direct?: boolean };
  title: ReactNode;
  /** Something small on the title's line, after the title (the intern record's OJT hours). */
  titleExtra?: ReactNode;
  description?: ReactNode;
  toolbar?: ReactNode;
  toolbarNote?: ReactNode;
  /** Something drawn over the page, such as "Leave without saving?" (see useLeaveGuard). */
  overlay?: ReactNode;
  children: ReactNode;
}

/** The place in the frame where the current page puts its title line (its title with its buttons on the right). */
const FrameContext = createContext<{ title: HTMLElement | null } | null>(null);

/** The last page before Settings (its address with filters, and its title), for Settings' "Back to …" link. */
let lastPage: { url: string; title: string } | null = null;

/**
 * Settings' Back link: to the page HR was on before (for example "Back to Interns" or "Back to Juan A. Dela Cruz"),
 * or to the app's first page when Settings was opened directly.
 */
export function backFromSettings(fallback: string, fallbackLabel: string): { fallback: string; label: string; direct?: boolean } {
  return lastPage ? { fallback: lastPage.url, label: `Back to ${lastPage.title}`, direct: true } : { fallback, label: fallbackLabel };
}

/**
 * The header and section menu, kept on screen while moving between pages, so only the content below changes (no
 * reload feel, and the gold highlight slides to the new section).
 */
export function AppFrame({ app, children }: { app: AppInfo; children: ReactNode }) {
  const { user, signOut } = useSession();
  const { path } = useRouter();
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const onSettings = Boolean(app.settings?.match(path));
  // Remember the page being left (not a Settings page), before the next page reads it: its address and its title.
  const hereRef = useRef('');
  const seenRef = useRef({ path, settings: onSettings });
  if (seenRef.current.path !== path) {
    const [title, appName] = document.title.split(' · ');
    if (!seenRef.current.settings && hereRef.current) lastPage = { url: hereRef.current, title: appName ? title : 'the previous page' };
    seenRef.current = { path, settings: onSettings };
  }
  useEffect(() => {
    hereRef.current = window.location.pathname + window.location.search;
  });
  const frame = useMemo(() => ({ title: titleSlot }), [titleSlot]);
  return (
    <div className="app-shell has-inline-head">
      <header className="app-header is-inline">
        <div className="header-title">
          <div className="brand-row">
            <Link to="/" className="brand" aria-label={`${app.title} home`}>
              <img src={APP_ICONS[app.key]} alt="" />
              <Wordmark name={app.title} />
            </Link>
            {/* The app's pages as tabs beside its name; an app with one page (both, today) shows none. */}
            <SectionTabs sections={app.sections} />
          </div>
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
        {/* The page's title (with a Back button on inner pages) and its buttons on the same line, across the full width. */}
        <div className="header-page" ref={setTitleSlot} />
      </header>
      <AppInfoContext.Provider value={app}>
        <FrameContext.Provider value={frame}>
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
export function Shell({ kicker, back, title, titleExtra, description, toolbar, toolbarNote, overlay, children }: ShellProps) {
  const slots = useContext(FrameContext);
  const appTitle = useContext(AppInfoContext)?.title ?? 'APG';
  useEffect(() => {
    const text = typeof title === 'string' ? title : '';
    document.title = text ? `${text} · ${appTitle}` : appTitle;
  }, [title, appTitle]);
  if (!slots)
    return (
      <div className="page-content">
        {overlay}
        {children}
      </div>
    );
  const heading = (
    <>
      {kicker ? <p className="kicker">{kicker}</p> : null}
      {titleExtra ? (
        <div className="page-title-line">
          <h1>{title}</h1>
          {titleExtra}
        </div>
      ) : (
        <h1>{title}</h1>
      )}
      {description ? <p className="description">{description}</p> : null}
    </>
  );
  // Inner pages: a round "<" Back button on the left of the title (and its kicker).
  const titled = back ? (
    <div className="page-head-title">
      <BackLink fallback={back.fallback} label={back.label} direct={back.direct} />
      <div className="page-head-text">{heading}</div>
    </div>
  ) : (
    <div className="page-head-text">{heading}</div>
  );
  const head = (
    <div className="page-head">
      {titled}
      {toolbar || toolbarNote ? (
        <div className="page-head-actions">
          {toolbar ? <div className="toolbar-actions">{toolbar}</div> : null}
          {toolbarNote ? <p className="toolbar-note">{toolbarNote}</p> : null}
        </div>
      ) : null}
    </div>
  );
  return (
    <>
      {slots.title ? createPortal(head, slots.title) : null}
      {overlay}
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
  not_needed: 'is-muted',
};

export function RequirementStatusText({ status }: { status: RequirementStatus }) {
  return <span className={`status ${REQUIREMENT_TONE[status]}`}>{REQUIREMENT_STATUS_LABEL[status]}</span>;
}

const INTERNSHIP_TONE: Record<InternshipStatus, string> = {
  not_scheduled: '',
  upcoming: '',
  ongoing: 'is-gold',
  finished: 'is-success',
  completed: 'is-success',
  incomplete: 'is-warning',
  terminated: 'is-danger',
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
