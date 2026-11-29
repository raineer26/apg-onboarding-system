import os from 'node:os';
import { Router } from 'express';
import { type AppSettings, type HrUser } from '@apg/shared';
import { destroyUserSessions, hashPassword, parseRole, requireAdmin, toHrUser, validatePassword } from '../auth.ts';
import type { AppContext } from '../context.ts';
import { all, nowIso, one, run } from '../db/index.ts';
import { HttpError, badRequest, currentUser, handle, idParam, notFound, str } from '../http.ts';
import { attentionItems } from '../attention.ts';
import { getSettings, logActivity, saveSettings } from '../records.ts';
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
    '/attention',
    handle((_req, res) => {
      res.json(attentionItems(db));
    }),
  );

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
    requireAdmin,
    handle((req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const changes: Partial<AppSettings> = {};
      for (const key of ['companyName', 'companyAddress', 'linkBaseUrl', 'hrContact'] as const) {
        if (!(key in body)) continue;
        let value = str(body[key], key === 'companyAddress' ? 240 : key === 'hrContact' ? 160 : 120);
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
      if ('companyName' in changes && !changes.companyName) throw badRequest('Enter the company name.', 'companyName');
      // The first batch asked for scanned copies; empty asks every batch.
      if ('scansFromBatch' in body) {
        const raw = body.scansFromBatch;
        const number = raw === null || raw === '' ? null : Number(raw);
        if (number !== null && (!Number.isInteger(number) || number < 1 || number > 9999)) {
          throw badRequest('Enter a batch number, or leave it empty to ask every batch for scanned copies.', 'scansFromBatch');
        }
        changes.scansFromBatch = number;
      }
      saveSettings(db, changes);
      logActivity(db, null, currentUser(req).name, 'Changed the settings');
      res.json({ settings: getSettings(db) });
    }),
  );

  router.get(
    '/users',
    handle((_req, res) => {
      const users: HrUser[] = all<Parameters<typeof toHrUser>[0]>(
        db,
        'SELECT id, name, email, role, active, created_at, last_login_at FROM users ORDER BY name COLLATE NOCASE',
      ).map(toHrUser);
      res.json(users);
    }),
  );

  router.post(
    '/users',
    requireAdmin,
    handle(async (req, res) => {
      const name = parseName(req.body?.name);
      const email = parseEmail(req.body?.email);
      const password = validatePassword(req.body?.password);
      const role = req.body?.role === undefined ? 'staff' : parseRole(req.body.role);
      if (one(db, 'SELECT id FROM users WHERE email = :email', { email })) {
        throw badRequest('An HR account already uses this email.', 'email');
      }
      const id = run(
        db,
        'INSERT INTO users (name, email, role, password_hash, created_at) VALUES (:name, :email, :role, :hash, :now)',
        { name, email, role, hash: await hashPassword(password), now: nowIso() },
      ).lastInsertRowid;
      logActivity(db, null, currentUser(req).name, `Added an HR account for ${name} (${role === 'admin' ? 'Admin' : 'Staff'})`);
      res.status(201).json(toHrUser(one(db, 'SELECT * FROM users WHERE id = :id', { id })!));
    }),
  );

  router.patch(
    '/users/:id',
    requireAdmin,
    handle(async (req, res) => {
      const me = currentUser(req);
      const id = idParam(req);
      const row = one<Parameters<typeof toHrUser>[0]>(db, 'SELECT * FROM users WHERE id = :id', { id });
      if (!row) throw notFound('That HR account no longer exists.');
      const body = (req.body ?? {}) as { name?: unknown; active?: unknown; password?: unknown; role?: unknown };
      // There must always be at least one admin who can sign in.
      const otherAdmins = () =>
        one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id != :id", { id })!.n;
      const isActiveAdmin = row.role !== 'staff' && row.active === 1;
      const changes: string[] = [];
      if (body.name !== undefined) run(db, 'UPDATE users SET name = :name WHERE id = :id', { name: parseName(body.name), id });
      if (body.role !== undefined) {
        const role = parseRole(body.role);
        if (role === 'staff' && isActiveAdmin && otherAdmins() === 0) {
          throw new HttpError(400, 'This is the only admin. Make someone else an admin first.', 'role');
        }
        if (role !== (row.role === 'staff' ? 'staff' : 'admin')) {
          run(db, 'UPDATE users SET role = :role WHERE id = :id', { role, id });
          changes.push(`made ${row.name} ${role === 'admin' ? 'an Admin' : 'Staff'}`);
        }
      }
      if (typeof body.active === 'boolean') {
        if (id === me.id && !body.active) throw new HttpError(400, 'You cannot turn off your own account.');
        if (!body.active && isActiveAdmin && otherAdmins() === 0) {
          throw new HttpError(400, 'This is the only admin. Make someone else an admin first.');
        }
        run(db, 'UPDATE users SET active = :active WHERE id = :id', { active: body.active ? 1 : 0, id });
        if (!body.active) destroyUserSessions(db, id);
        if (body.active !== (row.active === 1)) changes.push(`${body.active ? 'turned on' : 'turned off'} ${row.name}'s account`);
      }
      if (body.password !== undefined) {
        const password = validatePassword(body.password);
        run(db, 'UPDATE users SET password_hash = :hash WHERE id = :id', { hash: await hashPassword(password), id });
        if (id !== me.id) destroyUserSessions(db, id);
        changes.push(`set a new password for ${row.name}`);
      }
      if (changes.length) {
        const text = changes.join(', ');
        logActivity(db, null, me.name, text.charAt(0).toUpperCase() + text.slice(1));
      }
      res.json(toHrUser(one(db, 'SELECT * FROM users WHERE id = :id', { id })!));
    }),
  );

  return router;
}
