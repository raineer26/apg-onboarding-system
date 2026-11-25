import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export const PAGE_SIZES = [10, 25, 50] as const;
const DEFAULT_SIZE = 10;

export interface Paging<T> {
  page: number;
  pages: number;
  size: number;
  setPage: (page: number) => void;
  setSize: (size: number) => void;
  /** The rows on this page. */
  rows: T[];
  from: number;
  to: number;
  total: number;
}

/** The page size chosen for this table on this device, or `fallback`. */
export function rememberedSize(tableKey: string, fallback: number = DEFAULT_SIZE): number {
  try {
    const value = Number(localStorage.getItem(`apg:page-size:${tableKey}`));
    return (PAGE_SIZES as readonly number[]).includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export function rememberSize(tableKey: string, size: number): void {
  try {
    localStorage.setItem(`apg:page-size:${tableKey}`, String(size));
  } catch {
    // Storage blocked: the size lasts until the page is reloaded.
  }
}

/** A Paging for a list the server splits into pages: `rows` are the ones it sent for `page`. */
export function serverPaging<T>(view: { rows: T[]; page: number; size: number; total: number; setPage: (page: number) => void; setSize: (size: number) => void }): Paging<T> {
  const pages = Math.max(1, Math.ceil(view.total / view.size));
  const start = (view.page - 1) * view.size;
  return { ...view, pages, from: view.total ? start + 1 : 0, to: Math.min(start + view.rows.length, view.total) };
}

/**
 * Splits a list into pages of 10 (or `defaultSize`, or the size chosen for this table, remembered on this device).
 * Goes back to page 1 whenever `resetKey` changes (a new search or filter).
 */
export function usePaging<T>(all: T[], resetKey: unknown, tableKey: string, defaultSize: number = DEFAULT_SIZE): Paging<T> {
  const [page, setPage] = useState(1);
  const [size, setSizeState] = useState(() => rememberedSize(tableKey, defaultSize));
  const key = JSON.stringify(resetKey);
  useEffect(() => setPage(1), [key]);
  const pages = Math.max(1, Math.ceil(all.length / size));
  const current = Math.min(page, pages);
  const start = (current - 1) * size;
  return {
    page: current,
    pages,
    size,
    setPage,
    setSize: (next) => {
      setSizeState(next);
      setPage(1);
      rememberSize(tableKey, next);
    },
    rows: all.slice(start, start + size),
    from: all.length ? start + 1 : 0,
    to: Math.min(start + size, all.length),
    total: all.length,
  };
}

/** Page numbers to show: all of them when few, otherwise the first, the last and the ones around the current page. */
function pageList(page: number, pages: number): (number | 'gap')[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, index) => index + 1);
  const keep = new Set([1, pages, page - 1, page, page + 1]);
  const list: (number | 'gap')[] = [];
  for (let n = 1; n <= pages; n += 1) {
    if (keep.has(n)) list.push(n);
    else if (list[list.length - 1] !== 'gap') list.push('gap');
  }
  return list;
}

/**
 * Under a long list: "11–20 of 140 interns", how many to show per page, and Previous / page numbers / Next.
 * Nothing at all when the list is shorter than the smallest page.
 */
export function Pager<T>({ paging, noun = 'rows' }: { paging: Paging<T>; noun?: string }) {
  const nav = useRef<HTMLElement>(null);
  if (paging.total <= PAGE_SIZES[0]) return null;
  const go = (page: number) => {
    paging.setPage(page);
    // Bring the top of the list back into view after changing pages: the top of a window, of a card marked
    // data-paged, or of the page's table, when it has scrolled up out of sight.
    const box = nav.current?.closest<HTMLElement>('.dialog-body');
    if (box) {
      box.scrollTop = 0;
      return;
    }
    const list = nav.current?.closest('[data-paged]') ?? document.querySelector('.table-wrap, .school-list');
    if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: 'start' });
  };
  return (
    <nav ref={nav} className="pager" aria-label={`Pages of ${noun}`}>
      <span className="pager-count tabular">
        {paging.from}–{paging.to} of {paging.total} {noun}
      </span>
      <label className="pager-size">
        <span>Show</span>
        <select className="select select-small" value={paging.size} onChange={(event) => paging.setSize(Number(event.target.value))} aria-label={`${noun} per page`}>
          {PAGE_SIZES.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
      </label>
      {paging.pages > 1 ? (
        <span className="pager-buttons">
          <button type="button" className="icon-btn" onClick={() => go(paging.page - 1)} disabled={paging.page === 1} aria-label="Previous page" title="Previous page">
            <ChevronLeft />
          </button>
          {pageList(paging.page, paging.pages).map((item, index) =>
            item === 'gap' ? (
              <span key={`gap-${index}`} className="pager-gap" aria-hidden>
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                className={`pager-page tabular${item === paging.page ? ' is-current' : ''}`}
                aria-current={item === paging.page ? 'page' : undefined}
                aria-label={`Page ${item}`}
                onClick={() => go(item)}
              >
                {item}
              </button>
            ),
          )}
          <button type="button" className="icon-btn" onClick={() => go(paging.page + 1)} disabled={paging.page === paging.pages} aria-label="Next page" title="Next page">
            <ChevronRight />
          </button>
        </span>
      ) : null}
    </nav>
  );
}
