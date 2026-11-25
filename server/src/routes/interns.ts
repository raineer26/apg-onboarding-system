import { Router } from 'express';
import {
  EMPTY_PROFILE,
  type InternProfile,
  type ProfileField,
  PROFILE_FIELD_LABELS,
  getRequirement,
  isIssuedDocumentKey,
  isRequirementKey,
  formatDateShort,
  formatHoursMinutes,
} from '@apg/shared';
import {
  deleteIntern,
  removeIssuedDocument,
  removeRequirementFile,
  storeIssuedDocument,
  storeRequirementFile,
} from '../actions.ts';
import { storeIdCard } from '../attendanceImport.ts';
import { requireAdmin } from '../auth.ts';

/** "a", "a and b", "a, b and c" */
function listWords(words: string[]): string {
  return words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}
import { LINK_DEFAULT_DAYS, LINK_MAX_DAYS } from '../config.ts';
import { type AppContext, upload } from '../context.ts';
import { nowIso, run, transaction } from '../db/index.ts';
import { badRequest, currentUser, handle, idParam, notFound } from '../http.ts';
import {
  checkDates,
  checkEmployeeId,
  createLink,
  ensureRequirementRow,
  getInternRow,
  insertIntern,
  listActivity,
  listSummaries,
  loadRecord,
  logActivity,
  parseProfile,
  revokeLink,
  rowToProfile,
  touchIntern,
  updateIntern,
} from '../records.ts';

const ALL_FIELDS = Object.keys(EMPTY_PROFILE) as ProfileField[];

function requirementKeyParam(value: string) {
  if (!isRequirementKey(value)) throw notFound('Unknown requirement.');
  return value;
}

function documentKeyParam(value: string) {
  if (!isIssuedDocumentKey(value)) throw notFound('Unknown document.');
  return value;
}

export function internRoutes(ctx: AppContext): Router {
  const router = Router();
  const { db } = ctx;

  router.get(
    '/interns',
    handle((_req, res) => {
      res.json(listSummaries(db));
    }),
  );

  router.post(
    '/interns',
    handle((req, res) => {
      const user = currentUser(req);
      const profile: InternProfile = { ...EMPTY_PROFILE, ...parseProfile(req.body, ALL_FIELDS) };
      if (!profile.firstName) throw badRequest('Enter the first name.', 'firstName');
      if (!profile.lastName) throw badRequest('Enter the last name.', 'lastName');
      checkDates(profile);
      checkEmployeeId(db, profile.employeeId);
      const id = insertIntern(db, profile);
      logActivity(db, id, user.name, 'Created the intern record');
      res.status(201).json(loadRecord(db, id));
    }),
  );

  router.get(
    '/interns/:id',
    handle((req, res) => {
      res.json(loadRecord(db, idParam(req)));
    }),
  );

  router.patch(
    '/interns/:id',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      const before = rowToProfile(getInternRow(db, id));
      const changes = parseProfile(req.body, ALL_FIELDS);
      checkDates({ ...before, ...changes });
      checkEmployeeId(db, changes.employeeId, id);
      const changed = (Object.keys(changes) as ProfileField[]).filter((field) => changes[field] !== before[field]);
      if (changed.length > 0) {
        updateIntern(db, id, changes);
        const names = changed.map((field) => (field === 'gender' ? 'gender' : PROFILE_FIELD_LABELS[field].replace(/^[A-Z][a-z]/, (start) => start.toLowerCase())));
        logActivity(
          db,
          id,
          user.name,
          changed.length === 1 && changed[0] === 'completedHours'
            ? `Set hours rendered to ${formatHoursMinutes(changes.completedHours ?? 0)} (was ${formatHoursMinutes(before.completedHours)})`
            : `Updated the ${listWords(names.length > 4 ? [...names.slice(0, 4), `${names.length - 4} more`] : names)}`,
        );
      }
      const archived = (req.body as { archived?: unknown }).archived;
      if (typeof archived === 'boolean') {
        const row = getInternRow(db, id);
        if (archived !== Boolean(row.archived_at)) {
          run(db, 'UPDATE interns SET archived_at = :at, updated_at = :now WHERE id = :id', {
            at: archived ? nowIso() : null,
            now: nowIso(),
            id,
          });
          logActivity(db, id, user.name, archived ? 'Archived the record' : 'Restored the record from the archive');
        }
      }
      res.json(loadRecord(db, id));
    }),
  );

  router.delete(
    '/interns/:id',
    requireAdmin,
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      const record = loadRecord(db, id);
      deleteIntern(ctx, id, user.name, record.fullName);
      res.status(204).end();
    }),
  );

  router.get(
    '/interns/:id/activity',
    handle((req, res) => {
      const id = idParam(req);
      getInternRow(db, id);
      // The History window shows these a page at a time.
      res.json(listActivity(db, id, 500));
    }),
  );

  // --- Requirements checklist ------------------------------------------------------------------------------------

  router.patch(
    '/interns/:id/requirements/:key',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      getInternRow(db, id);
      const key = requirementKeyParam(req.params.key);
      const def = getRequirement(key)!;
      const body = req.body as { submitted?: unknown; originalReceived?: unknown; variant?: unknown };
      const row = ensureRequirementRow(db, id, key);
      const notes: string[] = [];
      let submitted = row.submitted === 1;
      let originalReceived = row.original_received === 1;
      let variant = row.variant;
      if (typeof body.submitted === 'boolean' && body.submitted !== submitted) {
        submitted = body.submitted;
        notes.push(submitted ? `Ticked received for the scanned copy of ${def.label}` : `Unticked received for the scanned copy of ${def.label}`);
      }
      if (typeof body.originalReceived === 'boolean' && body.originalReceived !== originalReceived) {
        if (!def.needsOriginal) throw badRequest('This item has no paper original to receive.');
        originalReceived = body.originalReceived;
        notes.push(
          originalReceived ? `Ticked received for the physical copy of ${def.label}` : `Unticked received for the physical copy of ${def.label}`,
        );
      }
      if (body.variant !== undefined) {
        const next = body.variant === null || body.variant === '' ? null : String(body.variant);
        if (next !== null && !def.variants?.some((item) => item.value === next)) {
          throw badRequest('Choose which document this is.', 'variant');
        }
        if (next !== variant) {
          variant = next;
          const label = def.variants?.find((item) => item.value === next)?.label;
          notes.push(label ? `Set ${def.label} to ${label}` : `Cleared the type of ${def.label}`);
        }
      }
      run(
        db,
        `UPDATE intern_requirements SET submitted = :s, original_received = :o, variant = :v, updated_at = :now
          WHERE intern_id = :id AND requirement_key = :key`,
        { s: submitted ? 1 : 0, o: originalReceived ? 1 : 0, v: variant, now: nowIso(), id, key },
      );
      if (notes.length) {
        touchIntern(db, id);
        for (const note of notes) logActivity(db, id, user.name, note);
      }
      res.json(loadRecord(db, id));
    }),
  );

  router.put(
    '/interns/:id/requirements/:key/file',
    upload.single('file'),
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      getInternRow(db, id);
      const key = requirementKeyParam(req.params.key);
      const variant = typeof req.body?.variant === 'string' && req.body.variant ? req.body.variant : undefined;
      storeRequirementFile(ctx, id, key, req.file, user.name, variant);
      res.json(loadRecord(db, id));
    }),
  );

  router.delete(
    '/interns/:id/requirements/:key/file',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      getInternRow(db, id);
      const undoId = removeRequirementFile(ctx, id, requirementKeyParam(req.params.key), user.name);
      res.json({ ...loadRecord(db, id), undoId });
    }),
  );

  // --- ID picture: the front of the intern's printed company ID ----------------------------------------------------

  router.put(
    '/interns/:id/id-card',
    upload.single('file'),
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      getInternRow(db, id);
      if (!req.file) throw badRequest('Choose a picture of the ID (JPG, PNG or WebP).');
      const file = req.file;
      transaction(db, () => {
        storeIdCard(ctx, id, file.buffer, file.originalname, user.name);
        logActivity(db, id, user.name, 'Uploaded a picture of the ID');
      });
      res.json(loadRecord(db, id));
    }),
  );

  router.delete(
    '/interns/:id/id-card',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      const row = getInternRow(db, id);
      if (row.id_card_file_id) {
        const fileId = row.id_card_file_id;
        transaction(db, () => {
          run(db, 'UPDATE interns SET id_card_file_id = NULL WHERE id = :id', { id });
          ctx.files.remove(db, fileId);
          logActivity(db, id, user.name, 'Removed the picture of the ID');
        });
      }
      res.json(loadRecord(db, id));
    }),
  );

  // --- Company-issued documents ----------------------------------------------------------------------------------

  router.put(
    '/interns/:id/documents/:key/file',
    upload.single('file'),
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      getInternRow(db, id);
      storeIssuedDocument(ctx, id, documentKeyParam(req.params.key), req.file, user.name, 'uploaded');
      res.json(loadRecord(db, id));
    }),
  );

  router.delete(
    '/interns/:id/documents/:key/file',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      getInternRow(db, id);
      const undoId = removeIssuedDocument(ctx, id, documentKeyParam(req.params.key), user.name);
      res.json({ ...loadRecord(db, id), undoId });
    }),
  );

  // --- Submission link -------------------------------------------------------------------------------------------

  router.post(
    '/interns/:id/link',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      const row = getInternRow(db, id);
      if (row.archived_at) throw badRequest('Restore this record from the archive before making a link.');
      const requested = Number((req.body as { days?: unknown })?.days ?? LINK_DEFAULT_DAYS);
      if (!Number.isInteger(requested) || requested < 1 || requested > LINK_MAX_DAYS) {
        throw badRequest(`Choose between 1 and ${LINK_MAX_DAYS} days.`, 'days');
      }
      const link = createLink(db, id, requested);
      logActivity(db, id, user.name, `Made a new intern link, open until ${formatDateShort(link.expiresAt.slice(0, 10))}`);
      res.json(loadRecord(db, id));
    }),
  );

  router.delete(
    '/interns/:id/link',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      getInternRow(db, id);
      revokeLink(db, id);
      logActivity(db, id, user.name, 'Turned off the intern link');
      res.json(loadRecord(db, id));
    }),
  );

  // --- Files -----------------------------------------------------------------------------------------------------

  router.get(
    '/files/:id',
    handle((req, res) => {
      const file = ctx.files.get(db, idParam(req));
      if (!file) throw notFound('That file is no longer stored.');
      const asciiName = file.original_name.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
      const disposition = req.query.download === '1' ? 'attachment' : 'inline';
      res.setHeader('Content-Type', file.mime_type);
      res.setHeader(
        'Content-Disposition',
        `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(file.original_name)}`,
      );
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // Lets the browser's own PDF viewer show the file inside the app's viewer frame.
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'",
      );
      res.sendFile(ctx.files.pathFor(file.storage_name), (error) => {
        if (error && !res.headersSent) res.status(404).json({ error: 'That file is no longer stored.' });
      });
    }),
  );

  return router;
}
