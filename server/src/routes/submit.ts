import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import {
  INTERN_EDITABLE_FIELDS,
  type InternEditableField,
  PROFILE_FIELD_LABELS,
  type SubmissionView,
  getRequirement,
  isRequirementKey,
} from '@apg/shared';
import { storeRequirementFile } from '../actions.ts';
import { INTERN_ACTOR, type AppContext, upload } from '../context.ts';
import { HttpError, handle, notFound } from '../http.ts';
import { MAX_PHOTO_PAGES, photoUpload, photosToPdf } from '../photos.ts';
import {
  getInternRow,
  getSettings,
  internForToken,
  loadRecord,
  logActivity,
  parseProfile,
  rowToProfile,
  updateIntern,
} from '../records.ts';

/**
 * The intern's private submission page. A link only reaches its own intern's record, can add details and upload
 * requirement scans, and never sends stored files back: it shows file names and dates only.
 */
export function submitRoutes(ctx: AppContext): Router {
  const router = Router();
  const { db } = ctx;
  // Only the intern's link pages are limited here; this router is mounted on /api, so a bare router.use() would
  // limit every HR request too.
  router.use(
    '/submit',
    rateLimit({
      windowMs: 15 * 60_000,
      limit: 150,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      message: { error: 'Too many requests from this device. Wait a few minutes and try again.' },
    }),
  );

  function internFromLink(req: Request): { internId: number; expiresAt: string } {
    const found = internForToken(db, String(req.params.token ?? ''));
    if (!found) throw new HttpError(410, 'This link has expired or was turned off. Ask APG HR for a new link.');
    return found;
  }

  function view(internId: number, expiresAt: string): SubmissionView {
    const record = loadRecord(db, internId);
    const profile = {} as SubmissionView['profile'];
    for (const field of INTERN_EDITABLE_FIELDS) (profile as Record<string, unknown>)[field] = record.profile[field];
    return {
      firstName: record.profile.firstName,
      companyName: getSettings(db).companyName,
      expiresAt,
      profile,
      requirements: record.requirements.map((item) => ({
        key: item.key,
        submitted: item.submitted,
        variant: item.variant,
        fileName: item.file?.originalName ?? null,
        uploadedAt: item.file?.uploadedAt ?? null,
      })),
    };
  }

  router.get(
    '/submit/:token',
    handle((req, res) => {
      const { internId, expiresAt } = internFromLink(req);
      res.json(view(internId, expiresAt));
    }),
  );

  router.patch(
    '/submit/:token/profile',
    handle((req, res) => {
      const { internId, expiresAt } = internFromLink(req);
      const before = rowToProfile(getInternRow(db, internId));
      const changes = parseProfile(req.body, INTERN_EDITABLE_FIELDS);
      const changed = (Object.keys(changes) as InternEditableField[]).filter((field) => changes[field] !== before[field]);
      if (changed.length) {
        updateIntern(db, internId, changes);
        logActivity(
          db,
          internId,
          INTERN_ACTOR,
          `Updated ${changed.map((field) => PROFILE_FIELD_LABELS[field].toLowerCase()).join(', ')}`,
        );
      }
      res.json(view(internId, expiresAt));
    }),
  );

  router.put(
    '/submit/:token/requirements/:key/file',
    (req, res, next) => {
      // Check the link before reading the upload body.
      try {
        internFromLink(req);
        next();
      } catch (error) {
        next(error);
      }
    },
    upload.single('file'),
    handle((req, res) => {
      const { internId, expiresAt } = internFromLink(req);
      if (!isRequirementKey(req.params.key)) throw notFound('Unknown requirement.');
      const variant = typeof req.body?.variant === 'string' && req.body.variant ? req.body.variant : undefined;
      storeRequirementFile(ctx, internId, req.params.key, req.file, INTERN_ACTOR, variant);
      res.json(view(internId, expiresAt));
    }),
  );

  // Photos of a paper document taken on the intern's phone, joined into one PDF for the requirement.
  router.put(
    '/submit/:token/requirements/:key/photos',
    (req, res, next) => {
      try {
        internFromLink(req);
        next();
      } catch (error) {
        next(error);
      }
    },
    photoUpload.array('photos', MAX_PHOTO_PAGES),
    handle(async (req, res) => {
      const { internId, expiresAt } = internFromLink(req);
      if (!isRequirementKey(req.params.key)) throw notFound('Unknown requirement.');
      const def = getRequirement(req.params.key)!;
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      const name = rowToProfile(getInternRow(db, internId));
      const fileName = `${def.label} - ${name.firstName} ${name.lastName} (photos).pdf`;
      const pdf = await photosToPdf(files, fileName.replace(/\.pdf$/, ''));
      const variant = typeof req.body?.variant === 'string' && req.body.variant ? req.body.variant : undefined;
      storeRequirementFile(ctx, internId, req.params.key, { buffer: pdf, originalname: fileName, size: pdf.length }, INTERN_ACTOR, variant);
      res.json(view(internId, expiresAt));
    }),
  );

  return router;
}
