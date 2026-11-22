import os from 'node:os';
import { Router } from 'express';
import { type AppSettings, DEFAULT_SETTINGS, type HrUser } from '@apg/shared';
import { destroyUserSessions, hashPassword, toHrUser, validatePassword } from '../auth.ts';
import type { AppContext } from '../context.ts';
import { all, nowIso, one, run } from '../db/index.ts';
import { HttpError, badRequest, currentUser, handle, idParam, notFound, str } from '../http.ts';
import { getSettings, saveSettings } from '../records.ts';
import { parseEmail, parseName } from './auth.ts';

/** This computer's addresses on the office network, for building intern links other devices can open. */
function lanAddresses(port: string): string[] {
  const addresses: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family === 'IPv4' && !item.internal) addresses.push(`http://${item.address}${port ? `:${port}` : ''}`);
    }
  }
  return addresses;
}

export function adminRoutes(ctx: AppContext): Router {
  const router = Router();
  const { db } = ctx;

  router.get(
    '/settings',
    handle((req, res) => {
      const host = req.headers.host ?? '';
      const port = host.includes(':') ? host.split(':').pop()! : '';
      res.json({ settings: getSettings(db), lanAddresses: lanAddresses(port) });
    }),
  );

  router.put(
    '/settings',
    handle((req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const changes: Partial<AppSettings> = {};
      for (const key of ['companyName', 'companyAddress', 'linkBaseUrl', 'certificatePrefix'] as const) {
        if (!(key in body)) continue;
        let value = str(body[key], key === 'companyAddress' ? 240 : 120);
        if (key === 'linkBaseUrl' && value) {
          try {
            const url = new URL(value);
            if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('protocol');
            value = url.origin;
          } catch {
            throw badRequest('Enter a web address like http://192.168.1.20:4310', 'linkBaseUrl');
          }
        }
        changes[key] = value;
      }
      if ('nextCertificateNumber' in body) {
        const number = Number(body.nextCertificateNumber);
        if (!Number.isInteger(number) || number < 1 || number > 999999) {
          throw badRequest('Enter a whole number, 1 or more.', 'nextCertificateNumber');
        }
        changes.nextCertificateNumber = number;
      }
      if (Array.isArray(body.signatories)) {
        changes.signatories = DEFAULT_SETTINGS.signatories.map((preset) => {
          const sent = (body.signatories as Record<string, unknown>[]).find((item) => item?.key === preset.key);
          return { key: preset.key, name: str(sent?.name, 80), role: str(sent?.role, 80) || preset.role };
        });
      }
      if ('companyName' in changes && !changes.companyName) throw badRequest('Enter the company name.', 'companyName');
      saveSettings(db, changes);
      res.json({ settings: getSettings(db) });
    }),
  );

  router.get(
    '/users',
    handle((_req, res) => {
      const users: HrUser[] = all<Parameters<typeof toHrUser>[0]>(
        db,
        'SELECT id, name, email, active, created_at, last_login_at FROM users ORDER BY name COLLATE NOCASE',
      ).map(toHrUser);
      res.json(users);
    }),
  );

  router.post(
    '/users',
    handle(async (req, res) => {
      const name = parseName(req.body?.name);
      const email = parseEmail(req.body?.email);
      const password = validatePassword(req.body?.password);
      if (one(db, 'SELECT id FROM users WHERE email = :email', { email })) {
        throw badRequest('An HR account already uses this email.', 'email');
      }
      const id = run(
        db,
        'INSERT INTO users (name, email, password_hash, created_at) VALUES (:name, :email, :hash, :now)',
        { name, email, hash: await hashPassword(password), now: nowIso() },
      ).lastInsertRowid;
      res.status(201).json(toHrUser(one(db, 'SELECT * FROM users WHERE id = :id', { id })!));
    }),
  );

  router.patch(
    '/users/:id',
    handle(async (req, res) => {
      const me = currentUser(req);
      const id = idParam(req);
      const row = one<Parameters<typeof toHrUser>[0]>(db, 'SELECT * FROM users WHERE id = :id', { id });
      if (!row) throw notFound('That HR account no longer exists.');
      const body = (req.body ?? {}) as { name?: unknown; active?: unknown; password?: unknown };
      if (body.name !== undefined) run(db, 'UPDATE users SET name = :name WHERE id = :id', { name: parseName(body.name), id });
      if (typeof body.active === 'boolean') {
        if (id === me.id && !body.active) throw new HttpError(400, 'You cannot turn off your own account.');
        run(db, 'UPDATE users SET active = :active WHERE id = :id', { active: body.active ? 1 : 0, id });
        if (!body.active) destroyUserSessions(db, id);
      }
      if (body.password !== undefined) {
        const password = validatePassword(body.password);
        run(db, 'UPDATE users SET password_hash = :hash WHERE id = :id', { hash: await hashPassword(password), id });
        if (id !== me.id) destroyUserSessions(db, id);
      }
      res.json(toHrUser(one(db, 'SELECT * FROM users WHERE id = :id', { id })!));
    }),
  );

  return router;
}
