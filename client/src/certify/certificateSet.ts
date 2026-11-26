/**
 * A set: the certificates HR is going through together, like the pages of one job. It is kept in the address
 * (/certificates/12?set=12,13,14), so Next and Previous in the editor still work after a reload.
 */

const MAX_SET = 150;

export function readCertificateSet(search: string = window.location.search): number[] {
  const raw = new URLSearchParams(search).get('set') ?? '';
  const ids = raw
    .split(',')
    .map((part) => Number(part))
    .filter((value) => Number.isInteger(value) && value > 0);
  return [...new Set(ids)];
}

/** The editor's address for one certificate, carrying the set it belongs to (when there is more than one in it). */
export function editorPath(id: number, set?: readonly number[]): string {
  if (!set || set.length < 2 || !set.includes(id)) return `/certificates/${id}`;
  let ids = [...set];
  if (ids.length > MAX_SET) {
    // A very long list: keep the stretch around the one being opened.
    const start = Math.max(0, Math.min(ids.indexOf(id) - Math.floor(MAX_SET / 2), ids.length - MAX_SET));
    ids = ids.slice(start, start + MAX_SET);
  }
  return `/certificates/${id}?set=${ids.join(',')}`;
}

const TICKED_KEY = 'certify:ticked';

/** Remembers the ticked certificates while HR is in the editor, so the list has them ticked on the way back. */
export function rememberTicked(ids: readonly number[]): void {
  try {
    window.sessionStorage.setItem(TICKED_KEY, JSON.stringify(ids));
  } catch {
    // Without session storage the list simply comes back unticked.
  }
}

/** The ticks remembered for the list. Reading does not clear them (React may ask twice); `forgetTicked` does. */
export function rememberedTicked(): number[] {
  try {
    const raw = window.sessionStorage.getItem(TICKED_KEY);
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(ids) ? ids.filter((value): value is number => Number.isInteger(value) && value > 0) : [];
  } catch {
    return [];
  }
}

export function forgetTicked(): void {
  try {
    window.sessionStorage.removeItem(TICKED_KEY);
  } catch {
    // Nothing to forget.
  }
}
