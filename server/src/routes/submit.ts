import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import {
  INTERN_EDITABLE_FIELDS,
  INTERN_INTERNSHIP_FIELDS,
  type InternEditableField,
  type InternInternshipField,
  type InternProfile,
  type InternRecord,
  PROFILE_FIELD_LABELS,
  REQUIREMENTS,
  REVIEWS_OPEN_PERCENT,
  type SubmissionView,
  checkInternDetails,
  checkInternship,
  dayList,
  getRequirement,
  googleMapsLink,
  hoursProgress,
  internshipText,
  internshipUnset,
  internshipValue,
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
  closeProposal,
  ensureRequirementRow,
  getInternRow,
  getSettings,
  internForToken,
  loadRecord,
  logActivity,
  openProposals,
  parseProfile,
  rowToProfile,
  updateIntern,
} from '../records.ts';
import { storeReview } from '../reviews.ts';

/** A field's name inside a sentence: "school", "required OJT hours". */
const inSentence = (field: InternEditableField | InternInternshipField) => PROFILE_FIELD_LABELS[field].toLowerCase().replace('ojt', 'OJT');

/** The bell's line when an intern's answer differs from what the record already has (HR uses it or keeps theirs). */
function proposalLine(field: InternInternshipField, value: string, current: string): string {
  const sent = internshipText(field, value);
  const has = internshipText(field, current);
  if (field === 'requiredHours') return `Says their school requires ${sent} of OJT; the record has ${has}`;
  if (field === 'startDate') return `Says their first day is ${sent}; the record has ${has}`;
  return `Says they report ${sent}; the record has ${has}`;
}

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
      "SELECT MAX(created_at) AS at FROM activity WHERE intern_id = :id AND actor = :actor AND action NOT LIKE 'Submitted%' AND action NOT LIKE 'Sent their Google review%'",
      { id: internId, actor: INTERN_ACTOR },
    )?.at;
    return Boolean(last && last > submittedAt);
  }

  /** The internship details as the intern sees them: what they sent that HR has yet to decide on, otherwise the record. */
  function internship(record: Pick<InternRecord, 'profile' | 'proposals'>): SubmissionView['internship'] {
    const waiting = (field: InternInternshipField) => record.proposals.find((item) => item.field === field);
    const hours = waiting('requiredHours');
    const start = waiting('startDate');
    const days = waiting('workDays');
    return {
      requiredHours: hours ? Number(hours.value) : record.profile.requiredHours,
      startDate: start ? start.value : record.profile.startDate,
      workDays: days ? dayList(days.value.split(',')) : record.profile.workDays,
      pending: record.proposals.map((item) => item.field),
    };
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
      internship: internship(record),
      requirements: record.requirements.map((item) => ({
        key: item.key,
        submitted: item.submitted,
        variant: item.variant,
        fileName: item.file?.originalName ?? null,
        uploadedAt: item.file?.uploadedAt ?? null,
        later: item.later,
      })),
      // The Google reviews step: there from the start, greyed out until it opens (90% of the hours, or HR opens it).
      reviews: record.reviews.asked
        ? {
            open: record.reviews.open,
            opensAtPercent: REVIEWS_OPEN_PERCENT,
            percent: hoursProgress(record.profile).percent,
            places: record.reviews.items.map((item) => ({
              id: item.place.id,
              name: item.place.name,
              url: item.place.url,
              status: item.status,
              link: item.link,
              screenshotName: item.screenshot?.originalName ?? null,
              sentAt: item.sentAt,
              note: item.status === 'not_found' ? item.note : '',
            })),
          }
        : null,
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
      // The internship answers (required OJT hours, start date, work days), checked together with what the page shows
      // for the ones not sent: an answer HR has yet to decide on, otherwise the record.
      const body = (req.body ?? {}) as Record<string, unknown>;
      const sent = INTERN_INTERNSHIP_FIELDS.filter((key) => key in body);
      const shown = internship({ profile: before, proposals: openProposals(db, internId) });
      const answers = {
        requiredHours: 'requiredHours' in body ? String(body.requiredHours ?? '') : shown.requiredHours || '',
        startDate: 'startDate' in body ? (typeof body.startDate === 'string' && body.startDate ? body.startDate : null) : shown.startDate,
        workDays:
          'workDays' in body
            ? (Array.isArray(body.workDays) ? body.workDays.map(String) : String(body.workDays ?? '').split(',')).map((day) => day.trim().toLowerCase()).filter(Boolean)
            : shown.workDays,
      };
      const internshipErrors = checkInternship(answers);
      for (const key of INTERN_INTERNSHIP_FIELDS) if (!sent.includes(key)) delete internshipErrors[key];
      const errors: Record<string, string> = { ...checkInternDetails({ ...editable(before), ...changes }), ...internshipErrors };
      const [field] = Object.keys(errors);
      if (field) {
        res.status(400).json({ error: errors[field], field, fields: errors });
        return;
      }
      const changed: (InternEditableField | InternInternshipField)[] = (Object.keys(changes) as InternEditableField[]).filter((key) => changes[key] !== before[key]);
      const filled: Partial<InternProfile> = {};
      const waiting: { field: InternInternshipField; value: string; current: string }[] = [];
      const answered: Pick<InternProfile, InternInternshipField> = {
        requiredHours: Math.round(Number(String(answers.requiredHours).replace(/,/g, '')) * 100) / 100,
        startDate: answers.startDate,
        workDays: dayList(answers.workDays),
      };
      const open = openProposals(db, internId);
      // What this link last filled in for a field. While the record still has exactly that, it is the intern's own
      // answer, and they may correct it themselves; once HR or an import changed it, a new answer waits for HR.
      const linkFilled = (key: InternInternshipField) =>
        one<{ value: string }>(db, "SELECT value FROM profile_proposals WHERE intern_id = :id AND field = :field AND resolution = 'filled' ORDER BY id DESC LIMIT 1", {
          id: internId,
          field: key,
        })?.value;
      for (const key of sent) {
        const value = internshipValue(answered, key);
        const current = internshipValue(before, key);
        const proposal = open.find((item) => item.field === key);
        if (value === current) {
          // The same as the record after all: nothing for HR to decide.
          if (proposal) closeProposal(db, proposal.id, 'withdrawn', INTERN_ACTOR);
        } else if (internshipUnset(before, key) || (current !== '' && linkFilled(key) === current)) {
          // Nothing recorded yet (work days: still the default Mon–Fri), or only the intern's own earlier answer: fill it.
          (filled as Record<string, unknown>)[key] = answered[key];
          changed.push(key);
          if (proposal) closeProposal(db, proposal.id, 'withdrawn', INTERN_ACTOR);
        } else if (!proposal || proposal.value !== value) {
          // HR, the HR sheet or the attendance system already set something else: it waits for HR to use or keep.
          waiting.push({ field: key, value, current });
        }
      }
      if (changed.length) {
        updateIntern(db, internId, { ...changes, ...filled });
        logActivity(db, internId, INTERN_ACTOR, `Updated ${changed.map(inSentence).join(', ')}`);
        for (const key of Object.keys(filled) as InternInternshipField[]) {
          const now = nowIso();
          run(
            db,
            `INSERT INTO profile_proposals (intern_id, field, value, current, created_at, resolved_at, resolution, resolved_by)
             VALUES (:intern, :field, :value, :current, :now, :now, 'filled', :by)`,
            { intern: internId, field: key, value: internshipValue(answered, key), current: internshipValue(before, key), now, by: INTERN_ACTOR },
          );
        }
      }
      for (const item of waiting) {
        const activityId = logActivity(db, internId, INTERN_ACTOR, proposalLine(item.field, item.value, item.current));
        const proposal = open.find((each) => each.field === item.field);
        if (proposal) {
          // Sent again with another value: the newest answer replaces the one waiting.
          run(db, 'UPDATE profile_proposals SET value = :value, current = :current, activity_id = :activity, created_at = :now WHERE id = :id', {
            value: item.value,
            current: item.current,
            activity: activityId,
            now: nowIso(),
            id: proposal.id,
          });
        } else {
          run(
            db,
            `INSERT INTO profile_proposals (intern_id, field, value, current, activity_id, created_at)
             VALUES (:intern, :field, :value, :current, :activity, :now)`,
            { intern: internId, field: item.field, value: item.value, current: item.current, activity: activityId, now: nowIso() },
          );
        }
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
      const profile = rowToProfile(getInternRow(db, internId));
      const shown = internship({ profile, proposals: openProposals(db, internId) });
      const errors: Record<string, string> = {
        ...checkInternDetails(editable(profile)),
        ...checkInternship({ requiredHours: shown.requiredHours || '', startDate: shown.startDate, workDays: shown.workDays }),
      };
      const [field] = Object.keys(errors);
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

  /**
   * A Google review of one place: its own link on Google Maps (Share review) and a screenshot, sent together. It then
   * waits for HR, who opens the link. Sending again replaces what was sent, until HR has verified or waived it.
   */
  router.put(
    '/submit/:token/reviews/:placeId',
    (req, res, next) => {
      try {
        internFromLink(req);
        next();
      } catch (error) {
        next(error);
      }
    },
    upload.single('screenshot'),
    handle((req, res) => {
      const { internId, expiresAt } = internFromLink(req);
      const reviews = loadRecord(db, internId).reviews;
      const item = reviews.asked ? reviews.items.find((entry) => entry.place.id === req.params.placeId) : undefined;
      if (!item) throw notFound('That place is not on your list.');
      if (!reviews.open) throw new HttpError(400, `This step opens once you have rendered ${REVIEWS_OPEN_PERCENT}% of your hours.`);
      if (item.status === 'verified' || item.status === 'waived') throw new HttpError(400, 'HR has already checked this one.');
      const link = googleMapsLink(typeof req.body?.link === 'string' ? req.body.link : '');
      if (!link) {
        throw new HttpError(400, 'Paste the link from Google Maps: open your review, press Share, then copy the link.', 'link');
      }
      if (reviews.items.some((other) => other.place.id !== item.place.id && other.link === link)) {
        throw new HttpError(400, 'That is the link you sent for the other place. Each review has its own link.', 'link');
      }
      if (!req.file && !item.screenshot) throw new HttpError(400, 'Add a screenshot of your review.', 'screenshot');
      storeReview(ctx, internId, item.place, link, req.file, INTERN_ACTOR);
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
