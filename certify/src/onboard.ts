import type { AuthState, CertifyIntern, CertifyInternDetail, CompletionSlot } from '@apg/shared';
import { HttpError } from './http.ts';

/** Onboard's sign-in cookie. Both apps run on the same computer name, so the browser sends it to Certify too. */
export const SESSION_COOKIE = 'apg_session';

const UNREACHABLE =
  "Can't reach APG Onboard. Interns' details come from Onboard: make sure it is running, then try again.";
const KEY_REFUSED = "APG Onboard did not accept Certify's app key. Ask IT to check the bridge key on both apps.";

export interface PassedThrough {
  status: number;
  body: unknown;
  setCookies: string[];
}

/** Only the sign-in cookie goes to Onboard, not every cookie the browser has for this computer name. */
export function sessionCookieOf(header: string | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === SESSION_COOKIE) return `${SESSION_COOKIE}=${part.slice(index + 1).trim()}`;
  }
  return null;
}

/**
 * Talks to APG Onboard from Certify's server: the bridge (interns, the Certificate of Completion) with the app key,
 * and HR sign-in, passed through with the browser's sign-in cookie.
 */
export class OnboardClient {
  constructor(
    readonly baseUrl: string,
    private readonly key: () => string,
  ) {}

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    const key = this.key();
    if (!key) throw new HttpError(502, KEY_REFUSED);
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/api${path}`, {
        ...init,
        headers: { Accept: 'application/json', 'X-APG-Bridge-Key': key, ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new HttpError(502, UNREACHABLE);
    }
    if (response.status === 401) throw new HttpError(502, KEY_REFUSED);
    return response;
  }

  private async json<T>(response: Response): Promise<T> {
    const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!response.ok) {
      // 409: Onboard refuses for a reason HR can act on (the intern's Google reviews are not verified yet).
      const status = response.status === 404 || response.status === 400 || response.status === 409 ? response.status : 502;
      throw new HttpError(status, data?.error ?? `APG Onboard answered with an error (${response.status}).`);
    }
    return data as T;
  }

  async interns(): Promise<CertifyIntern[]> {
    return this.json<CertifyIntern[]>(await this.call('/bridge/interns'));
  }

  async intern(id: number): Promise<CertifyInternDetail> {
    return this.json<CertifyInternDetail>(await this.call(`/bridge/interns/${id}`));
  }

  /** Files the issued Certificate of Completion on the intern's record in Onboard. */
  async fileCompletion(id: number, pdf: Uint8Array, fileName: string, actor: string): Promise<CompletionSlot> {
    const form = new FormData();
    form.append('actor', actor);
    form.append('file', new Blob([Buffer.from(pdf)], { type: 'application/pdf' }), fileName);
    return this.json<CompletionSlot>(await this.call(`/bridge/interns/${id}/coc`, { method: 'PUT', body: form }));
  }

  /** The Certificate of Completion file on the record (Certify shows it without keeping a copy). */
  async completionFile(id: number): Promise<Response> {
    const response = await this.call(`/bridge/interns/${id}/coc`, { headers: { Accept: '*/*' } });
    if (!response.ok) await this.json(response);
    return response;
  }

  /**
   * HR sign-in lives in Onboard: these requests go there with the browser's sign-in cookie, and the cookie Onboard
   * sets comes back to the browser. (Step 2 of the split replaces this with Keystone accounts.)
   */
  async passThrough(
    path: string,
    method: 'GET' | 'POST',
    cookieHeader: string | undefined,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<PassedThrough> {
    const cookie = sessionCookieOf(cookieHeader);
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/api${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...extraHeaders,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new HttpError(502, UNREACHABLE);
    }
    return {
      status: response.status,
      body: response.status === 204 ? null : await response.json().catch(() => null),
      setCookies: response.headers.getSetCookie(),
    };
  }

  /**
   * Passes a sign-in through. Onboard limits wrong passwords per browser, and every sign-in here reaches it from this
   * server, so the browser's address goes along with the app key; otherwise one person's wrong passwords would lock
   * everyone out of Certify's sign-in.
   */
  signIn(cookieHeader: string | undefined, body: { email: unknown; password: unknown }, clientAddress: string | undefined): Promise<PassedThrough> {
    const key = this.key();
    const headers: Record<string, string> = key && clientAddress ? { 'X-APG-Bridge-Key': key, 'X-APG-Client-Address': clientAddress } : {};
    return this.passThrough('/auth/login', 'POST', cookieHeader, body, headers);
  }

  async authState(cookieHeader: string | undefined): Promise<AuthState> {
    const result = await this.passThrough('/auth/state', 'GET', cookieHeader);
    if (result.status !== 200) throw new HttpError(502, UNREACHABLE);
    return result.body as AuthState;
  }
}
