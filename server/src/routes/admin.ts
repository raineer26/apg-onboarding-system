import os from 'node:os';
import { Router } from 'express';
import {
  type AppSettings,
  DEFAULT_SETTINGS,
  type HrUser,
  MAX_SIGNATORIES,
  type Overview,
  type SignatoryPreset,
  isCustomSignatoryKey,
  newSignatoryKey,
} from '@apg/shared';
import { destroyUserSessions, hashPassword, parseRole, requireAdmin, toHrUser, validatePassword } from '../auth.ts';
import { type AppContext, upload } from '../context.ts';
import { all, nowIso, one, run } from '../db/index.ts';
import { HttpError, badRequest, currentUser, handle, idParam, notFound, str } from '../http.ts';
import { attentionItems } from '../attention.ts';
import { listCertificates } from '../certificateService.ts';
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

  // Small counts for the section menu, e.g. "Certificates 2" for drafts not saved yet.
  router.get(
    '/overview',
    handle((_req, res) => {
      const overview: Overview = {
        certificateDrafts: listCertificates(db).filter((item) => item.status === 'draft').length,
      };
      res.json(overview);
    }),
  );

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
      for (const key of ['companyName', 'companyAddress', 'linkBaseUrl'] as const) {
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
      if (Array.isArray(body.signatories)) {
        const sent = (body.signatories as unknown[]).filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
        // Signature pictures are changed with their own upload, so keep the ones already stored.
        const current = getSettings(db).signatories;
        const signatureOf = (key: string) => current.find((item) => item.key === key)?.signatureId ?? null;
        const standard = DEFAULT_SETTINGS.signatories.map((preset) => {
          const found = sent.find((item) => item.key === preset.key);
          return { key: preset.key, name: str(found?.name, 80), role: str(found?.role, 80) || preset.role, signatureId: signatureOf(preset.key) };
        });
        const added: SignatoryPreset[] = [];
        for (const item of sent) {
          if (typeof item.key !== 'string' || !isCustomSignatoryKey(item.key) || added.some((entry) => entry.key === item.key)) continue;
          const name = str(item.name, 80);
          if (!name) throw badRequest('Type the name of each added signatory, or remove the empty row.');
          added.push({ key: item.key, name, role: str(item.role, 80), signatureId: signatureOf(item.key) });
        }
        // People removed from the list take their signature picture with them.
        for (const old of current) {
          if (old.signatureId && ![...standard, ...added].some((item) => item.key === old.key)) ctx.files.remove(db, old.signatureId);
        }
        if (standard.length + added.length > MAX_SIGNATORIES) {
          throw badRequest(`The list can hold up to ${MAX_SIGNATORIES} signatories.`);
        }
        changes.signatories = [...standard, ...added];
      }
      if ('companyName' in changes && !changes.companyName) throw badRequest('Enter the company name.', 'companyName');
      saveSettings(db, changes);
      logActivity(db, null, currentUser(req).name, 'Changed the settings');
      res.json({ settings: getSettings(db) });
    }),
  );

  // Adds one person to the signatory list from the certificate editor, without opening Settings.
  router.post(
    '/signatories',
    requireAdmin,
    handle((req, res) => {
      const name = str(req.body?.name, 80);
      const role = str(req.body?.role, 80);
      if (!name) throw badRequest('Type the name.', 'name');
      const current = getSettings(db).signatories;
      if (current.length >= MAX_SIGNATORIES) {
        throw badRequest(`The signatory list is full (${MAX_SIGNATORIES}). Remove someone in Settings first.`);
      }
      const added: SignatoryPreset = { key: newSignatoryKey('custom'), name, role };
      saveSettings(db, { signatories: [...current, added] });
      logActivity(db, null, currentUser(req).name, `Added ${name}${role ? ` (${role})` : ''} to the signatories`);
      res.status(201).json({ signatory: added, settings: getSettings(db) });
    }),
  );

  // --- Signature pictures (printed above the name when a certificate asks for them) ---------------------------

  function signatoryOr404(key: string) {
    const settings = getSettings(db);
    const target = settings.signatories.find((item) => item.key === key);
    if (!target) throw notFound('That signatory is not in the list.');
    return { settings, target };
  }

  router.put(
    '/signatories/:key/signature',
    requireAdmin,
    upload.single('file'),
    handle((req, res) => {
      const user = currentUser(req);
      const { settings, target } = signatoryOr404(String(req.params.key));
      if (!req.file) throw badRequest('Choose a picture of the signature.');
      const prepared = ctx.files.prepare(req.file.buffer, req.file.originalname, 'scan');
      if (!prepared.mimeType.startsWith('image/')) {
        ctx.files.unlink(prepared.storageName);
        throw badRequest('Upload a PNG or JPG picture of the signature.');
      }
      const fileId = ctx.files.insert(db, null, { ...prepared, size: req.file.size }, user.name);
      saveSettings(db, {
        signatories: settings.signatories.map((item) => (item.key === target.key ? { ...item, signatureId: fileId } : item)),
      });
      if (target.signatureId) ctx.files.remove(db, target.signatureId);
      logActivity(db, null, user.name, `Uploaded the signature picture of ${target.name || target.role}`);
      res.json({ settings: getSettings(db) });
    }),
  );

  router.delete(
    '/signatories/:key/signature',
    requireAdmin,
    handle((req, res) => {
      const user = currentUser(req);
      const { settings, target } = signatoryOr404(String(req.params.key));
      if (target.signatureId) {
        saveSettings(db, {
          signatories: settings.signatories.map((item) => (item.key === target.key ? { ...item, signatureId: null } : item)),
        });
        ctx.files.remove(db, target.signatureId);
        logActivity(db, null, user.name, `Removed the signature picture of ${target.name || target.role}`);
      }
      res.json({ settings: getSettings(db) });
    }),
  );

  router.get(
    '/signatories/:key/signature',
    handle((req, res) => {
      const { target } = signatoryOr404(String(req.params.key));
      const file = target.signatureId ? ctx.files.get(db, target.signatureId) : undefined;
      if (!file) throw notFound('No signature picture yet.');
      res.setHeader('Content-Type', file.mime_type);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(ctx.files.pathFor(file.storage_name));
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
