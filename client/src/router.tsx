import {
  type AnchorHTMLAttributes,
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

interface RouterValue {
  path: string;
  navigate: (to: string, options?: { replace?: boolean }) => void;
  /** Runs a way of leaving the page (navigate, Back) unless a page with unsaved changes asks first. */
  attempt: (leave: () => void) => void;
  /** A page with unsaved changes registers what to do when someone tries to leave; returns the way to remove it. */
  guard: (onLeave: (proceed: () => void) => void) => () => void;
}

const RouterContext = createContext<RouterValue>({ path: '/', navigate: () => {}, attempt: (leave) => leave(), guard: () => () => {} });

/** How many pages deep into this system the current history entry is (0 = opened directly or reloaded fresh). */
export function historyDepth(): number {
  const depth = (window.history.state as { depth?: unknown } | null)?.depth;
  return typeof depth === 'number' ? depth : 0;
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [path, setPath] = useState(() => window.location.pathname);

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // A page with unsaved changes (see useLeaveGuard) gets to ask before anything leaves it; `bypass` lets the leaving
  // go ahead once it says yes, without asking again.
  const guardRef = useRef<((proceed: () => void) => void) | null>(null);
  const bypass = useRef(false);
  const attempt = useCallback((leave: () => void) => {
    const proceed = () => {
      bypass.current = true;
      try {
        leave();
      } finally {
        bypass.current = false;
      }
    };
    if (guardRef.current && !bypass.current) guardRef.current(proceed);
    else proceed();
  }, []);
  const guard = useCallback((onLeave: (proceed: () => void) => void) => {
    guardRef.current = onLeave;
    return () => {
      if (guardRef.current === onLeave) guardRef.current = null;
    };
  }, []);

  const go = useCallback((to: string, options?: { replace?: boolean }) => {
    if (to === window.location.pathname + window.location.search) return;
    const before = window.location.pathname;
    if (options?.replace) window.history.replaceState({ depth: historyDepth() }, '', to);
    else window.history.pushState({ depth: historyDepth() + 1 }, '', to);
    const next = new URL(to, window.location.origin).pathname;
    setPath(next);
    // Same page with other filters (e.g. a search result for the page that is open): let its filters re-read the address.
    if (next === before) window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    window.scrollTo({ top: 0 });
  }, []);
  const navigate = useCallback((to: string, options?: { replace?: boolean }) => attempt(() => go(to, options)), [attempt, go]);

  return <RouterContext.Provider value={{ path, navigate, attempt, guard }}>{children}</RouterContext.Provider>;
}

export function useRouter(): RouterValue {
  return useContext(RouterContext);
}

/**
 * Filters kept in the address bar (?q=…&school=…), so a filtered list survives a reload and can be bookmarked.
 * Values equal to their default are left out of the address.
 */
export function useQueryState<T extends Record<string, string>>(
  defaults: T,
  /** Remembers the last filters for this browser tab, so coming back to the page keeps them. */
  storageKey?: string,
): [T, (changes: Partial<T>) => void, () => void] {
  const read = useCallback((): T => {
    let search = window.location.search;
    if (!search && storageKey) {
      try {
        search = window.sessionStorage.getItem(storageKey) ?? '';
        if (search) window.history.replaceState({ depth: historyDepth() }, '', `${window.location.pathname}${search}`);
      } catch {
        search = '';
      }
    }
    const params = new URLSearchParams(search);
    const values = { ...defaults };
    for (const key of Object.keys(defaults)) {
      const value = params.get(key);
      if (value !== null) (values as Record<string, string>)[key] = value;
    }
    return values;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [state, setState] = useState<T>(read);

  useEffect(() => {
    const onPop = () => setState(read());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [read]);

  const write = useCallback(
    (next: T) => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(next)) if (value !== defaults[key]) params.set(key, value);
      const query = params.toString();
      window.history.replaceState({ depth: historyDepth() }, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
      if (storageKey) {
        try {
          window.sessionStorage.setItem(storageKey, query ? `?${query}` : '');
        } catch {
          // Storage can be blocked; the filters still work for this visit.
        }
      }
      setState(next);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const latest = useRef(state);
  latest.current = state;
  const update = useCallback((changes: Partial<T>) => write({ ...latest.current, ...changes }), [write]);
  const reset = useCallback(() => write({ ...defaults }), [write, defaults]);
  return [state, update, reset];
}

/** "/interns/:id" against "/interns/12" → { id: "12" } */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = path.split('/').filter(Boolean);
  if (patternParts.length !== pathParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < patternParts.length; i += 1) {
    const part = patternParts[i];
    if (part.startsWith(':')) params[part.slice(1)] = decodeURIComponent(pathParts[i]);
    else if (part !== pathParts[i]) return null;
  }
  return params;
}

export function Link({ to, children, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const { navigate } = useRouter();
  return (
    <a
      href={to}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
          return;
        }
        event.preventDefault();
        navigate(to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
