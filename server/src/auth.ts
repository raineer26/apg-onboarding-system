import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, RequestHandler, Response } from 'express';
import type { HrRole, HrUser } from '@apg/shared';
import { SESSION_HOURS } from './config.ts';
import { type Db, nowIso, one, run } from './db/index.ts';
import { HttpError, currentUser, setUser } from './http.ts';

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number, options: object) => Promise<Buffer>;

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
export const SESSION_COOKIE = 'apg_session';
export const MIN_PASSWORD_LENGTH = 8;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function validatePassword(password: unknown): string {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `Use at least ${MIN_PASSWORD_LENGTH} characters.`, 'password');
  }
  if (password.length > 200) throw new HttpError(400, 'That password is too long.', 'password');
  return password;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export interface UserRow {
  id: number;
  name: string;
  email: string;
  role: string;
  active: number;
  created_at: string;
  last_login_at: string | null;
}

export function toHrUser(row: UserRow): HrUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role === 'staff' ? 'staff' : 'admin',
    active: row.active === 1,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

export function createSession(db: Db, userId: number): { token: string; expiresAt: Date } {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3600_000);
  run(db, 'DELETE FROM sessions WHERE expires_at < :now', { now: nowIso() });
  run(db, 'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (:hash, :user, :now, :expires)', {
    hash: sha256(token),
    user: userId,
    now: nowIso(),
    expires: expiresAt.toISOString(),
  });
  run(db, 'UPDATE users SET last_login_at = :now WHERE id = :id', { now: nowIso(), id: userId });
  return { token, expiresAt };
}

export function destroySession(db: Db, token: string | undefined): void {
  if (token) run(db, 'DELETE FROM sessions WHERE token_hash = :hash', { hash: sha256(token) });
}

export function destroyUserSessions(db: Db, userId: number, exceptToken?: string): void {
  run(db, 'DELETE FROM sessions WHERE user_id = :user AND token_hash != :keep', {
    user: userId,
    keep: exceptToken ? sha256(exceptToken) : '',
  });
}

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function sessionUser(db: Db, req: Request): HrUser | null {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const row = one<UserRow>(
    db,
    `SELECT u.id, u.name, u.email, u.role, u.active, u.created_at, u.last_login_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = :hash AND s.expires_at > :now AND u.active = 1`,
    { hash: sha256(token), now: nowIso() },
  );
  return row ? toHrUser(row) : null;
}

/** When the request's sign-in ends, or null when it is not signed in. */
export function sessionExpiry(db: Db, req: Request): string | null {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const row = one<{ expires_at: string }>(db, 'SELECT expires_at FROM sessions WHERE token_hash = :hash AND expires_at > :now', {
    hash: sha256(token),
    now: nowIso(),
  });
  return row?.expires_at ?? null;
}

/** Restarts the sign-in's clock ("Stay signed in"). Returns the new end time, or null if it already ended. */
export function extendSession(db: Db, req: Request): { token: string; expiresAt: Date } | null {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token || !sessionExpiry(db, req)) return null;
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3600_000);
  run(db, 'UPDATE sessions SET expires_at = :expires WHERE token_hash = :hash', { expires: expiresAt.toISOString(), hash: sha256(token) });
  return { token, expiresAt };
}

export function setSessionCookie(res: Response, token: string, expiresAt: Date, secure: boolean): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: Response, secure: boolean): void {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure, path: '/' });
}

export function requireHr(db: Db): RequestHandler {
  return (req, _res, next) => {
    const user = sessionUser(db, req);
    if (!user) {
      next(new HttpError(401, 'Your session ended. Sign in again.'));
      return;
    }
    setUser(req, user);
    next();
  };
}

/** For Settings, accounts, backups and deleting records. Runs after requireHr. */
export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (currentUser(req).role !== 'admin') {
    next(new HttpError(403, 'Only an admin can do this. Ask an HR admin.'));
    return;
  }
  next();
};

export function parseRole(value: unknown): HrRole {
  if (value !== 'admin' && value !== 'staff') throw new HttpError(400, 'Choose Admin or Staff.', 'role');
  return value;
}

/**
 * Blocks cross-site form posts: a browser always sends Origin on cross-origin POST/PUT/PATCH/DELETE, and it must
 * name this server. (The session cookie is also SameSite=Lax.)
 */
export const sameOriginWrites: RequestHandler = (req, _res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) {
        next(new HttpError(403, 'This request came from another site and was blocked.'));
        return;
      }
    } catch {
      next(new HttpError(403, 'This request came from another site and was blocked.'));
      return;
    }
  }
  next();
};
