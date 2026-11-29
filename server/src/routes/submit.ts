import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import {
  INTERN_EDITABLE_FIELDS,
  type InternEditableField,
  type InternProfile,
  PROFILE_FIELD_LABELS,
  REQUIREMENTS,
  type SubmissionView,
  checkInternDetails,
  getRequirement,
  isRequirementKey,
  normalizeMobile,
  tidyName,
} from '@apg/shared';
import { storeRequirementFile } from '../actions.ts';
import { INTERN_ACTOR, type AppContext, upload } from '../context.ts';
import { nowIso, one, run } from '../db/index.ts';
import { HttpError, handle, notFound } from '../http.ts';
import { MAX_PHOTO_PAGES, photoUpload, photosToPdf } from '../photos.ts';
import {
  ensureRequirementRow,
  getInternRow,
  getSettings,
  internForToken,
  loadRecord,
  logActivity,
  parseProfile,
  rowToProfile,
  updateIntern,
} from '../records.ts';

const INTERN_REQUIREMENT_COUNT = REQUIREMENTS.length;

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
    if (!found) {
      // Where to ask, when HR has filled it in (Settings, Company): the intern cannot reach anything else from here.
      const contact = getSettings(db).hrContact.trim();
      throw new HttpError(410, `This link has expired or was turned off. Ask APG HR for a new link${contact ? `: ${contact}` : ''}.`);
    }
    return found;
  }

  function editable(profile: InternProfile): SubmissionView['profile'] {
    const values = {} as SubmissionView['profile'];
    for (const field of INTERN_EDITABLE_FIELDS) (values as Record<string, unknown>)[field] = profile[field];
    return values;
  }

  /** Anything the intern changed through the link after they last submitted. */
  function changedSince(internId: number, submittedAt: string | null): boolean {
    if (!submittedAt) return false;
    const last = one<{ at: string | null }>(
      db,
      "SELECT MAX(created_at) AS at FROM activity WHERE intern_id = :id AND actor = :actor AND action NOT LIKE 'Submitted%'",
      { id: internId, actor: INTERN_ACTOR },
    )?.at;
    return Boolean(last && last > submittedAt);
  }

  function view(internId: number, expiresAt: string): SubmissionView {
    const record = loadRecord(db, internId);
    return {
      firstName: record.profile.firstName,
      companyName: getSettings(db).companyName,
      expiresAt,
      submittedAt: record.submittedAt,
      changedSinceSubmit: changedSince(internId, record.submittedAt),
      profile: editable(record.profile),
      requirements: record.requirements.map((item) => ({
        key: item.key,
        submitted: item.submitted,
        variant: item.variant,
        fileName: item.file?.originalName ?? null,
        uploadedAt: item.file?.uploadedAt ?? null,
        later: item.later,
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
      // Tidy what was typed (capitals, spaces, the mobile number's format), then check every field together.
      for (const field of ['firstName', 'middleName', 'lastName', 'emergencyContactName'] as const) {
        if (changes[field] !== undefined) changes[field] = tidyName(changes[field]!, 'person');
      }
      for (const field of ['school', 'course'] as const) if (changes[field] !== undefined) changes[field] = tidyName(changes[field]!, 'title');
      for (const field of ['phone', 'emergencyContactPhone'] as const) {
        if (changes[field]) changes[field] = normalizeMobile(changes[field]!) ?? changes[field];
      }
      if (changes.email) changes.email = changes.email.toLowerCase();
      const errors = checkInternDetails({ ...editable(before), ...changes });
      const [field] = Object.keys(errors) as InternEditableField[];
      if (field) {
        res.status(400).json({ error: errors[field], field, fields: errors });
        return;
      }
      const changed = (Object.keys(changes) as InternEditableField[]).filter((key) => changes[key] !== before[key]);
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

  /** "Submit to HR": the details must be complete; requirements can still come later through the same link. */
  router.post(
    '/submit/:token/submit',
    handle((req, res) => {
      const { internId, expiresAt } = internFromLink(req);
      if (req.body?.confirm !== true) throw new HttpError(400, 'Tick the box to confirm your details are correct.', 'confirm');
      const errors = checkInternDetails(editable(rowToProfile(getInternRow(db, internId))));
      const [field] = Object.keys(errors) as InternEditableField[];
      if (field) {
        res.status(400).json({ error: 'Some of your details still need fixing. Go back to Your details.', field, fields: errors });
        return;
      }
      // Each requirement is either sent or marked "I'll send this later", so nothing is left unanswered.
      const requirements = loadRecord(db, internId).requirements;
      const open = requirements.filter((item) => !item.file && !item.later);
      if (open.length) {
        const labels = open.map((item) => getRequirement(item.key)!.label).join(', ');
        throw new HttpError(400, `Upload these or mark them "I'll send this later": ${labels}.`, 'requirements');
      }
      const sent = requirements.filter((item) => item.file).length;
      const later = INTERN_REQUIREMENT_COUNT - sent;
      run(db, 'UPDATE interns SET submitted_at = :now WHERE id = :id', { now: nowIso(), id: internId });
      logActivity(
        db,
        internId,
        INTERN_ACTOR,
        `Submitted their onboarding details (${sent} of ${INTERN_REQUIREMENT_COUNT} requirements sent${later ? `, ${later} to follow` : ''})`,
      );
      res.json(view(internId, expiresAt));
    }),
  );

  /** "I'll send this later" on a requirement with no file yet (or untick it). */
  router.put(
    '/submit/:token/requirements/:key/later',
    handle((req, res) => {
      const { internId, expiresAt } = internFromLink(req);
      if (!isRequirementKey(req.params.key)) throw notFound('Unknown requirement.');
      const def = getRequirement(req.params.key)!;
      const later = req.body?.later === true;
      const row = ensureRequirementRow(db, internId, req.params.key);
      if (later && row.file_id) throw new HttpError(400, `${def.label} is already sent.`);
      if (later !== (row.later === 1)) {
        run(db, 'UPDATE intern_requirements SET later = :later, updated_at = :now WHERE intern_id = :id AND requirement_key = :key', {
          later: later ? 1 : 0,
          now: nowIso(),
          id: internId,
          key: req.params.key,
        });
        logActivity(db, internId, INTERN_ACTOR, later ? `Will send the ${def.label} later` : `Unticked "send later" for the ${def.label}`);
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
