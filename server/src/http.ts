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

export function errorHandler(error: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message, field: error.field });
    return;
  }
  const code = (error as { code?: string })?.code;
  if (code === 'LIMIT_FILE_SIZE' && req.path.endsWith('/attendance/import')) {
    res.status(413).json({ error: 'That backup is larger than 200 MB. Make a new backup in the attendance app and try again.' });
    return;
  }
  if (code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: 'That file is larger than 15 MB. Scan it at a lower resolution and try again.' });
    return;
  }
  if ((code === 'LIMIT_FILE_COUNT' || code === 'LIMIT_UNEXPECTED_FILE') && req.path.endsWith('/photos')) {
    res.status(400).json({ error: 'Too many pages at once. Send up to 10 pages at a time.' });
    return;
  }
  if (code === 'LIMIT_FILE_COUNT') {
    res.status(400).json({ error: 'Upload one file at a time.' });
    return;
  }
  if (code === 'LIMIT_UNEXPECTED_FILE') {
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
