import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { AuthState } from '@apg/shared';
import {
  clearSessionCookie,
  createSession,
  destroySession,
  destroyUserSessions,
  extendSession,
  hashPassword,
  readCookie,
  requireHr,
  SESSION_COOKIE,
  sessionExpiry,
  sessionUser,
  setSessionCookie,
  toHrUser,
  validatePassword,
  verifyPassword,
} from '../auth.ts';
import type { AppContext } from '../context.ts';
import { DEMO_EMAIL, DEMO_PASSWORD } from '../demo.ts';
import { nowIso, one, run } from '../db/index.ts';
import { HttpError, badRequest, currentUser, handle, str } from '../http.ts';
import { BRIDGE_HEADER, CLIENT_ADDRESS_HEADER, bridgeKeyMatches } from './bridge.ts';

export function parseEmail(value: unknown): string {
  const email = str(value, 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('Enter a valid email address.', 'email');
  return email;
}

export function parseName(value: unknown): string {
  const name = str(value, 80).replace(/\s+/g, ' ');
  if (!name) throw badRequest('Enter a name.', 'name');
  return name;
}

interface UserRow {
  id: number;
  name: string;
  email: string;
  role: string;
  password_hash: string;
  active: number;
  created_at: string;
  last_login_at: string | null;
}

export function authRoutes(ctx: AppContext): Router {
  const router = Router();
  const { db, config } = ctx;
  const signInLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { error: 'Too many sign-in attempts. Wait 15 minutes and try again.' },
    // Counted per browser. Sign-ins through APG Certify all reach Onboard from Certify's server, so Certify sends the
    // browser's address with the app key; without the key that address is ignored and cannot be used to dodge the limit.
    keyGenerator: (req) => {
      const through = req.headers[CLIENT_ADDRESS_HEADER];
      if (typeof through === 'string' && through && bridgeKeyMatches(req.headers[BRIDGE_HEADER], ctx.bridgeKey)) {
        return `certify ${through.slice(0, 64)}`;
      }
      return req.ip ?? 'unknown';
    },
  });

  const userCount = () => (one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM users') as { n: number }).n;

  // The password check is remembered per stored hash, so this public endpoint only hashes again after a change.
  let demoCheck: { hash: string; matches: boolean } | null = null;
  async function demoAccount(): Promise<AuthState['demoAccount']> {
    const row = one<{ password_hash: string; active: number }>(
      db,
      'SELECT password_hash, active FROM users WHERE email = :email',
      { email: DEMO_EMAIL },
    );
    if (!row || row.active !== 1) return null;
    if (demoCheck?.hash !== row.password_hash) {
      demoCheck = { hash: row.password_hash, matches: await verifyPassword(DEMO_PASSWORD, row.password_hash) };
    }
    return demoCheck.matches ? { email: DEMO_EMAIL, password: DEMO_PASSWORD } : null;
  }

  router.get(
    '/auth/state',
    handle(async (req, res) => {
      const user = sessionUser(db, req);
      const state: AuthState = {
        setupRequired: userCount() === 0,
        user,
        sessionExpiresAt: user ? sessionExpiry(db, req) : null,
        demoAccount: user ? null : await demoAccount(),
      };
      res.json(state);
    }),
  );

  // First run only: the first HR account is created here, before anyone can sign in.
  router.post(
    '/auth/setup',
    signInLimit,
    handle(async (req, res) => {
      if (userCount() > 0) throw new HttpError(409, 'The system is already set up. Sign in instead.');
      const name = parseName(req.body?.name);
      const email = parseEmail(req.body?.email);
      const password = validatePassword(req.body?.password);
      const id = run(
        db,
        'INSERT INTO users (name, email, password_hash, created_at) VALUES (:name, :email, :hash, :now)',
        { name, email, hash: await hashPassword(password), now: nowIso() },
      ).lastInsertRowid;
      const session = createSession(db, id);
      setSessionCookie(res, session.token, session.expiresAt, config.secureCookies);
      const state: AuthState = {
        setupRequired: false,
        user: toHrUser(one<UserRow>(db, 'SELECT * FROM users WHERE id = :id', { id })!),
        sessionExpiresAt: session.expiresAt.toISOString(),
        demoAccount: null,
      };
      res.status(201).json(state);
    }),
  );

  router.post(
    '/auth/login',
    signInLimit,
    handle(async (req, res) => {
      const email = str(req.body?.email, 120).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const row = one<UserRow>(db, 'SELECT * FROM users WHERE email = :email', { email });
      const valid = row ? await verifyPassword(password, row.password_hash) : await verifyPassword(password, 'scrypt$16384$8$1$AAAA$AAAA');
      if (!row || !valid) throw new HttpError(401, 'That email and password do not match an HR account.');
      if (row.active !== 1) throw new HttpError(403, 'This HR account is turned off. Ask another HR admin to turn it on.');
      const session = createSession(db, row.id);
      setSessionCookie(res, session.token, session.expiresAt, config.secureCookies);
      const state: AuthState = {
        setupRequired: false,
        user: toHrUser({ ...row, last_login_at: nowIso() }),
        sessionExpiresAt: session.expiresAt.toISOString(),
        demoAccount: null,
      };
      res.json(state);
    }),
  );

  router.post(
    '/auth/extend',
    requireHr(db),
    handle((req, res) => {
      const session = extendSession(db, req);
      if (!session) throw new HttpError(401, 'Your sign-in has ended. Sign in again.');
      setSessionCookie(res, session.token, session.expiresAt, config.secureCookies);
      res.json({ sessionExpiresAt: session.expiresAt.toISOString() });
    }),
  );

  router.post(
    '/auth/logout',
    handle((req, res) => {
      destroySession(db, readCookie(req, SESSION_COOKIE));
      clearSessionCookie(res, config.secureCookies);
      res.status(204).end();
    }),
  );

  router.post(
    '/auth/password',
    requireHr(db),
    handle(async (req, res) => {
      const user = currentUser(req);
      const row = one<UserRow>(db, 'SELECT * FROM users WHERE id = :id', { id: user.id })!;
      const current = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      if (!(await verifyPassword(current, row.password_hash))) {
        throw badRequest('Your current password is not right.', 'currentPassword');
      }
      const next = validatePassword(req.body?.newPassword);
      run(db, 'UPDATE users SET password_hash = :hash WHERE id = :id', { hash: await hashPassword(next), id: user.id });
      destroyUserSessions(db, user.id, readCookie(req, SESSION_COOKIE));
      res.status(204).end();
    }),
  );

  return router;
}
