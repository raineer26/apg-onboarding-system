import { createHash } from 'node:crypto';
import { type RequestHandler, type Response, Router } from 'express';
import type { HrUser } from '@apg/shared';
import { HttpError, handle, setUser } from './http.ts';
import { type OnboardClient, type PassedThrough, sessionCookieOf } from './onboard.ts';

/**
 * Sign-in for now (Step 1 of the split): HR accounts stay in APG Onboard. Certify asks Onboard who the browser's
 * sign-in cookie belongs to, and passes sign-in, sign-out and "Stay signed in" through to Onboard.
 */

const CACHE_MS = 15_000;

export function requireHr(onboard: OnboardClient): RequestHandler {
  // A page load makes several requests at once; ask Onboard once per sign-in every few seconds, not every time.
  const cache = new Map<string, { user: HrUser | null; until: number }>();
  return (req, _res, next) => {
    const cookie = sessionCookieOf(req.headers.cookie);
    if (!cookie) {
      next(new HttpError(401, 'Your session ended. Sign in again.'));
      return;
    }
    const key = createHash('sha256').update(cookie).digest('hex');
    const hit = cache.get(key);
    const known = hit && hit.until > Date.now() ? Promise.resolve(hit.user) : onboard.authState(req.headers.cookie).then((state) => state.user);
    known
      .then((user) => {
        cache.set(key, { user, until: Date.now() + CACHE_MS });
        if (cache.size > 500) for (const [old, value] of cache) if (value.until < Date.now()) cache.delete(old);
        if (!user) throw new HttpError(401, 'Your session ended. Sign in again.');
        setUser(req, user);
        next();
      })
      .catch(next);
  };
}

function relay(res: Response, result: PassedThrough): void {
  if (result.setCookies.length) res.setHeader('Set-Cookie', result.setCookies);
  if (result.body === null) res.status(result.status).end();
  else res.status(result.status).json(result.body);
}

export function authRoutes(onboard: OnboardClient): Router {
  const router = Router();
  router.get(
    '/auth/state',
    handle(async (req, res) => relay(res, await onboard.passThrough('/auth/state', 'GET', req.headers.cookie))),
  );
  router.post(
    '/auth/login',
    handle(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      relay(res, await onboard.passThrough('/auth/login', 'POST', req.headers.cookie, { email: body.email, password: body.password }));
    }),
  );
  router.post(
    '/auth/logout',
    handle(async (req, res) => relay(res, await onboard.passThrough('/auth/logout', 'POST', req.headers.cookie, {}))),
  );
  router.post(
    '/auth/extend',
    handle(async (req, res) => relay(res, await onboard.passThrough('/auth/extend', 'POST', req.headers.cookie, {}))),
  );
  router.post('/auth/setup', (_req, _res, next) => {
    next(new HttpError(400, 'Set up the first HR account in APG Onboard, then sign in here with it.'));
  });
  return router;
}
