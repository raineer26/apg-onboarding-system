import { Router } from 'express';
import {
  type CertifySettings,
  DEFAULT_SIGNATORIES,
  MAX_SIGNATORIES,
  type SignatoryPreset,
  isCustomSignatoryKey,
  newSignatoryKey,
} from '@apg/shared';
import { type CertifyContext, upload } from '../context.ts';
import { badRequest, currentUser, handle, notFound, requireAdmin, str } from '../http.ts';
import { getSettings, logActivity, saveSettings } from '../records.ts';

/** What certificates print besides the person: company name and address, signatories and their signature pictures. */
export function settingsRoutes(ctx: CertifyContext): Router {
  const router = Router();
  const { db } = ctx;

  router.get(
    '/settings',
    handle((_req, res) => {
      res.json({ settings: getSettings(db) });
    }),
  );

  router.put(
    '/settings',
    requireAdmin,
    handle((req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const changes: Partial<CertifySettings> = {};
      if ('companyName' in body) {
        changes.companyName = str(body.companyName, 120);
        if (!changes.companyName) throw badRequest('Enter the company name.', 'companyName');
      }
      if ('companyAddress' in body) changes.companyAddress = str(body.companyAddress, 240);
      if (Array.isArray(body.signatories)) {
        const sent = (body.signatories as unknown[]).filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
        // Signature pictures are changed with their own upload, so keep the ones already stored.
        const current = getSettings(db).signatories;
        const signatureOf = (key: string) => current.find((item) => item.key === key)?.signatureId ?? null;
        const standard = DEFAULT_SIGNATORIES.map((preset) => {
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
        if (standard.length + added.length > MAX_SIGNATORIES) throw badRequest(`The list can hold up to ${MAX_SIGNATORIES} signatories.`);
        // People removed from the list take their signature picture with them.
        for (const old of current) {
          if (old.signatureId && ![...standard, ...added].some((item) => item.key === old.key)) ctx.files.remove(db, old.signatureId);
        }
        changes.signatories = [...standard, ...added];
      }
      saveSettings(db, changes);
      logActivity(db, null, currentUser(req).name, 'Changed the certificate settings');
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
      const prepared = ctx.files.prepare(req.file.buffer, req.file.originalname, 'picture');
      const fileId = ctx.files.insert(db, prepared, user.name);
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

  return router;
}
