export class ApiError extends Error {
  status: number;
  field?: string;
  /** Every field that needs fixing, when the server checked a whole form. */
  fields?: Record<string, string>;
  constructor(status: number, message: string, field?: string, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.field = field;
    this.fields = fields;
  }
}

export const UNAUTHORIZED_EVENT = 'apg:unauthorized';

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  form?: FormData;
  signal?: AbortSignal;
  /** The intern page handles a missing session itself; HR pages go back to sign-in. */
  quiet401?: boolean;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  let body: BodyInit | undefined;
  if (options.form) body = options.form;
  else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      headers,
      body,
      signal: options.signal,
      credentials: 'same-origin',
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    throw new ApiError(0, "Couldn't reach the server. Check the connection and try again.");
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (data as { error?: string } | null)?.error ?? `The server answered with an error (${response.status}).`;
    if (response.status === 401 && !options.quiet401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    const body = data as { field?: string; fields?: Record<string, string> } | null;
    throw new ApiError(response.status, message, body?.field, body?.fields);
  }
  return data as T;
}

/**
 * Sends a form with files and reports how much has gone (fetch cannot). It stops with a clear message when nothing gets
 * through for `stallMs` (a phone that lost its signal would otherwise look stuck), and `signal` cancels it.
 */
export function uploadWithProgress<T>(
  path: string,
  form: FormData,
  options: { method?: 'PUT' | 'POST'; onProgress?: (fraction: number) => void; signal?: AbortSignal; stallMs?: number } = {},
): Promise<T> {
  const stallMs = options.stallMs ?? 45_000;
  return new Promise<T>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(options.method ?? 'PUT', `/api${path}`);
    request.setRequestHeader('Accept', 'application/json');
    let timer: number | undefined;
    let stalled = false;
    const watch = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        stalled = true;
        request.abort();
      }, ms);
    };
    request.upload.onprogress = (event) => {
      watch(stallMs);
      if (event.lengthComputable && event.total) options.onProgress?.(event.loaded / event.total);
    };
    // Everything is sent; the server may still be turning photos into a PDF, so give it longer.
    request.upload.onload = () => {
      options.onProgress?.(1);
      watch(stallMs * 2);
    };
    request.onload = () => {
      window.clearTimeout(timer);
      let data: { error?: string; field?: string; fields?: Record<string, string> } | null = null;
      try {
        data = JSON.parse(request.responseText);
      } catch {
        data = null;
      }
      if (request.status >= 200 && request.status < 300) resolve(data as T);
      else reject(new ApiError(request.status, data?.error ?? `The server answered with an error (${request.status}).`, data?.field, data?.fields));
    };
    request.onerror = () => {
      window.clearTimeout(timer);
      reject(new ApiError(0, "Couldn't reach the server. Check the connection and try again."));
    };
    request.onabort = () => {
      window.clearTimeout(timer);
      reject(
        stalled
          ? new ApiError(0, `The upload stopped: nothing got through for ${Math.round(stallMs / 1000)} seconds. Check the connection, then try again.`)
          : new DOMException('The upload was cancelled.', 'AbortError'),
      );
    };
    options.signal?.addEventListener('abort', () => request.abort());
    watch(stallMs);
    request.send(form);
  });
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Try again.';
}

export function fileUrl(id: number, download = false): string {
  return `/api/files/${id}${download ? '?download=1' : ''}`;
}

/** Where to open a stored file: its own address when it has one (Certify showing a file kept in Onboard). */
export function fileHref(file: { id: number; url?: string }, download = false): string {
  if (!file.url) return fileUrl(file.id, download);
  return download ? `${file.url}${file.url.includes('?') ? '&' : '?'}download=1` : file.url;
}
