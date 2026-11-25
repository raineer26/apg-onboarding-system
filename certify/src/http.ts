import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { HrUser } from '@apg/shared';

export class HttpError extends Error {
  status: number;
  field?: string;
  constructor(status: number, message: string, field?: string) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export const badRequest = (message: string, field?: string) => new HttpError(400, message, field);
export const notFound = (message = 'Not found.') => new HttpError(404, message);

/** Lets route handlers be async and throw HttpError. */
export function handle(fn: (req: Request, res: Response) => unknown | Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    Promise.resolve()
      .then(() => fn(req, res))
      .catch(next);
  };
}

export function errorHandler(error: unknown, _req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message, field: error.field });
    return;
  }
  const code = (error as { code?: string })?.code;
  if (code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: 'That picture is larger than 5 MB. Save it smaller and try again.' });
    return;
  }
  if (code === 'LIMIT_FILE_COUNT' || code === 'LIMIT_UNEXPECTED_FILE') {
    res.status(400).json({ error: 'Upload one file at a time.' });
    return;
  }
  if ((error as { type?: string })?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'The request was not valid JSON.' });
    return;
  }
  console.error(error);
  res.status(500).json({ error: 'Something went wrong on the server. Try again.' });
}

export function idParam(req: Request, name = 'id'): number {
  const value = Number(req.params[name]);
  if (!Number.isInteger(value) || value <= 0) throw notFound();
  return value;
}

/** The signed-in HR user, set by requireHr. */
export function currentUser(req: Request): HrUser {
  const user = (req as Request & { user?: HrUser }).user;
  if (!user) throw new HttpError(401, 'Sign in to continue.');
  return user;
}

export function setUser(req: Request, user: HrUser): void {
  (req as Request & { user?: HrUser }).user = user;
}

export function str(value: unknown, max = 200): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' && typeof value !== 'number') throw badRequest('Expected text.');
  return String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
}

/** For Settings and signature pictures. Runs after requireHr. */
export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (currentUser(req).role !== 'admin') {
    next(new HttpError(403, 'Only an admin can do this. Ask an HR admin.'));
    return;
  }
  next();
};

/** Blocks cross-site form posts: a browser always sends Origin on cross-origin writes, and it must name this server. */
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
