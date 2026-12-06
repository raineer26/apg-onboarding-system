import { Router } from 'express';
import {
  EMPTY_PROFILE,
  INTERN_INTERNSHIP_FIELDS,
  type InternProfile,
  type ProfileField,
  PROFILE_FIELD_LABELS,
  getRequirement,
  isIssuedDocumentKey,
  isRequirementKey,
  formatDateShort,
  officeDay,
  formatHoursMinutes,
  profileFieldText,
  INTERNSHIP_STATUS_LABEL,
  isIsoDate,
  todayIso,
  formatDateLong,
  internshipText,
  internshipValue,
  reviewsHoldMessage,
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
import { HttpError, badRequest, currentUser, handle, idParam, notFound } from '../http.ts';
import {
  checkDates,
  checkEmployeeId,
  closeProposal,
  createLink,
  ensureRequirementRow,
  getInternRow,
  getLink,
  insertIntern,
  listActivity,
  listSummaries,
  loadRecord,
  logActivity,
  openProposals,
  parseProfile,
  reviewsHold,
  revokeLink,
  rowToProfile,
  touchIntern,
  updateIntern,
} from '../records.ts';
import { checkReview, isReviewAction } from '../reviews.ts';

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
      // Edit profile sends what each changed field was when it opened. If someone else changed one of those fields
      // meanwhile (another HR staff member, or the intern through their link), stop instead of overwriting it.
      const expected = (req.body as { expected?: unknown }).expected;
      if (expected && typeof expected === 'object') {
        const stale = ALL_FIELDS.filter(
          (field) => field in expected && profileFieldText(before, field).trim() !== String((expected as Record<string, unknown>)[field] ?? '').trim(),
        );
        if (stale.length) {
          const names = stale.map((field) => (field === 'gender' ? 'gender' : PROFILE_FIELD_LABELS[field].replace(/^[A-Z][a-z]/, (start) => start.toLowerCase())));
          throw new HttpError(
            409,
            `Someone else changed the ${listWords(names)} while this was open, so nothing was saved. Close this window and open Edit profile again to see their change.`,
            stale[0],
          );
        }
      }
      const changes = parseProfile(req.body, ALL_FIELDS);
      checkDates({ ...before, ...changes });
      checkEmployeeId(db, changes.employeeId, id);
      // Completed waits for the Google reviews, like the Certificate of Completion itself.
      if (changes.outcome === 'completed' && before.outcome !== 'completed') {
        const hold = reviewsHold(db, id);
        if (hold) throw badRequest(reviewsHoldMessage(hold, hold.firstName), 'outcome');
      }
      // Work days are a list, so compare by value.
      const changed = (Object.keys(changes) as ProfileField[]).filter((field) => JSON.stringify(changes[field]) !== JSON.stringify(before[field]));
      // New hours come with the day they were counted up to: the one HR gave (not in the future), or today.
      const askedAsOf = (req.body as { hoursAsOf?: unknown }).hoursAsOf;
      const hoursAsOf = typeof askedAsOf === 'string' && isIsoDate(askedAsOf) && askedAsOf <= todayIso() ? askedAsOf : todayIso();
      if (askedAsOf !== undefined && askedAsOf !== null && askedAsOf !== '' && hoursAsOf !== askedAsOf) {
        throw badRequest('The "as of" day cannot be in the future.', 'hoursAsOf');
      }
      if (changed.length > 0) {
        updateIntern(db, id, changes);
        // HR set a detail the intern also sent through their link: that answer is decided (used when HR typed the same).
        const after = { ...before, ...changes };
        for (const proposal of openProposals(db, id)) {
          if (changed.includes(proposal.field)) {
            closeProposal(db, proposal.id, internshipValue(after, proposal.field) === proposal.value ? 'used' : 'kept', user.name);
          }
        }
        if (changed.includes('completedHours')) run(db, 'UPDATE interns SET hours_as_of = :day WHERE id = :id', { day: hoursAsOf, id });
        const names = changed.map((field) => (field === 'gender' ? 'gender' : PROFILE_FIELD_LABELS[field].replace(/^[A-Z][a-z]/, (start) => start.toLowerCase())));
        logActivity(
          db,
          id,
          user.name,
          changed.length === 1 && changed[0] === 'completedHours'
            ? `Set hours rendered to ${formatHoursMinutes(changes.completedHours ?? 0)} (was ${formatHoursMinutes(before.completedHours)})${hoursAsOf !== todayIso() ? `, as of ${formatDateShort(hoursAsOf)}` : ''}`
            : changed.length === 1 && changed[0] === 'outcome'
              ? changes.outcome
                ? `Marked the internship as ${INTERNSHIP_STATUS_LABEL[changes.outcome]}`
                : 'Cleared how the internship ended'
              : changed.length === 1 && changed[0] === 'batch'
                ? changes.batch
                  ? `Put the intern in Batch ${changes.batch}`
                  : 'Took the intern out of their batch'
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

  /**
   * An internship detail the intern sent through their link that differs from the record: HR uses it (the record
   * takes it) or keeps the record as it is. Shown on the bell and on the intern's OJT details.
   */
  router.post(
    '/interns/:id/proposals/:proposalId',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      const proposalId = idParam(req, 'proposalId');
      const use = (req.body as { use?: unknown } | undefined)?.use;
      if (typeof use !== 'boolean') throw badRequest('Choose Use or Keep.');
      const proposal = openProposals(db, id).find((item) => item.id === proposalId);
      if (!proposal) throw new HttpError(409, 'This was already answered. Open the intern again to see the record as it is now.');
      const before = rowToProfile(getInternRow(db, id));
      const field = proposal.field;
      const label = PROFILE_FIELD_LABELS[field].toLowerCase().replace('ojt', 'OJT');
      const sent = internshipText(field, proposal.value);
      const had = internshipText(field, internshipValue(before, field));
      if (use) {
        const changes = parseProfile({ [field]: field === 'workDays' ? proposal.value.split(',') : proposal.value }, [field]);
        if (changes.startDate && before.endDate && before.endDate < changes.startDate) {
          throw badRequest(`That start date is after the end date (${formatDateLong(before.endDate)}). Change the end date first, then use it.`, 'startDate');
        }
        checkDates({ ...before, ...changes });
        updateIntern(db, id, changes);
        closeProposal(db, proposal.id, 'used', user.name);
        logActivity(db, id, user.name, `Used the ${label} the intern sent: ${sent} (was ${had})`);
      } else {
        closeProposal(db, proposal.id, 'kept', user.name);
        logActivity(db, id, user.name, `Kept the ${label} at ${had} (the intern sent ${sent})`);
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
      const body = req.body as { submitted?: unknown; originalReceived?: unknown; variant?: unknown; receivedOn?: unknown; notNeeded?: unknown };
      const row = ensureRequirementRow(db, id, key);
      const notes: string[] = [];
      let submitted = row.submitted === 1;
      let originalReceived = row.original_received === 1;
      let variant = row.variant;
      let receivedOn = row.received_on;
      let notNeeded = row.not_needed === 1;
      if (typeof body.submitted === 'boolean' && body.submitted !== submitted) {
        submitted = body.submitted;
        // Worded after the Scanned copy and Physical copy boxes HR ticks.
        notes.push(`${submitted ? 'Ticked' : 'Unticked'} Scanned copy on ${def.label}`);
      }
      if (typeof body.originalReceived === 'boolean' && body.originalReceived !== originalReceived) {
        if (!def.needsOriginal) throw badRequest('This item needs no physical copy.');
        originalReceived = body.originalReceived;
        notes.push(`${originalReceived ? 'Ticked' : 'Unticked'} Physical copy on ${def.label}`);
        // The day it came in: today when ticked (HR can change it), none once unticked.
        receivedOn = originalReceived ? (receivedOn ?? todayIso()) : null;
      }
      if (body.receivedOn !== undefined) {
        const next = body.receivedOn === null || body.receivedOn === '' ? null : body.receivedOn;
        if (next !== null && !isIsoDate(next)) throw badRequest('Enter a valid date.', 'receivedOn');
        if (next !== null && !def.needsOriginal) throw badRequest('This item needs no physical copy.');
        if (next !== receivedOn) {
          receivedOn = next as string | null;
          if (receivedOn && !originalReceived) originalReceived = true;
          notes.push(
            receivedOn
              ? `Set the day the physical copy of the ${def.label} came in to ${formatDateShort(receivedOn)}`
              : `Cleared the day the physical copy of the ${def.label} came in`,
          );
        }
      }
      if (typeof body.notNeeded === 'boolean' && body.notNeeded !== notNeeded) {
        notNeeded = body.notNeeded;
        notes.push(notNeeded ? `Marked the ${def.label} as not needed` : `Marked the ${def.label} as needed again`);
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
        `UPDATE intern_requirements SET submitted = :s, original_received = :o, variant = :v, received_on = :r, not_needed = :nn,
          updated_at = :now WHERE intern_id = :id AND requirement_key = :key`,
        { s: submitted ? 1 : 0, o: originalReceived ? 1 : 0, v: variant, r: receivedOn, nn: notNeeded ? 1 : 0, now: nowIso(), id, key },
      );
      if (notes.length) {
        touchIntern(db, id);
        for (const note of notes) logActivity(db, id, user.name, note);
      }
      res.json(loadRecord(db, id));
    }),
  );

  // --- A Certificate of Completion given before APG Onboard: recorded without its PDF -------------------------------

  router.put(
    '/interns/:id/documents/coc/outside',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      getInternRow(db, id);
      const raw = (req.body as { issuedOn?: unknown } | undefined)?.issuedOn;
      const issuedOn = raw === undefined || raw === null || raw === '' ? null : raw;
      if (issuedOn !== null && !isIsoDate(issuedOn)) throw badRequest('Enter a valid date.', 'issuedOn');
      run(db, 'UPDATE interns SET coc_outside = 1, coc_outside_on = :on, updated_at = :now WHERE id = :id', { on: issuedOn, now: nowIso(), id });
      logActivity(
        db,
        id,
        user.name,
        issuedOn
          ? `Recorded the Certificate of Completion as given on ${formatDateShort(issuedOn as string)}, outside the system`
          : 'Recorded the Certificate of Completion as given outside the system',
      );
      res.json(loadRecord(db, id));
    }),
  );

  router.delete(
    '/interns/:id/documents/coc/outside',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      getInternRow(db, id);
      run(db, 'UPDATE interns SET coc_outside = 0, coc_outside_on = NULL, updated_at = :now WHERE id = :id', { now: nowIso(), id });
      logActivity(db, id, user.name, 'Cleared the record of a Certificate of Completion given outside the system');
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
      const undoId = storeRequirementFile(ctx, id, key, req.file, user.name, variant);
      res.json({ ...loadRecord(db, id), undoId });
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
      const key = documentKeyParam(req.params.key);
      // A signed Certificate of Completion waits for the Google reviews, like one issued in Certify.
      const hold = key === 'coc' ? reviewsHold(db, id) : null;
      if (hold) throw badRequest(reviewsHoldMessage(hold, hold.firstName));
      const undoId = storeIssuedDocument(ctx, id, key, req.file, user.name, 'uploaded');
      res.json({ ...loadRecord(db, id), undoId });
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

  // --- Google reviews before the Certificate of Completion ---------------------------------------------------------

  /** Opens the Google reviews step on the intern's link page before they reach 90% of their hours (or closes it again). */
  router.post(
    '/interns/:id/reviews/open',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      const row = getInternRow(db, id);
      const open = (req.body as { open?: unknown } | undefined)?.open;
      if (typeof open !== 'boolean') throw badRequest('Say whether to open the step.');
      const reviews = loadRecord(db, id).reviews;
      if (!reviews.asked) throw badRequest('Google reviews are not asked of this intern.');
      if (!open && reviews.items.some((item) => item.status === 'sent' || item.status === 'verified' || item.status === 'not_found')) {
        throw new HttpError(409, 'The intern already sent a review, so the step stays open.');
      }
      if (open !== Boolean(row.reviews_opened_at)) {
        run(db, 'UPDATE interns SET reviews_opened_at = :at, reviews_opened_by = :by, updated_at = :now WHERE id = :id', {
          at: open ? nowIso() : null,
          by: open ? user.name : null,
          now: nowIso(),
          id,
        });
        logActivity(db, id, user.name, open ? 'Opened the Google reviews step on the intern link early' : 'Took back the early opening of the Google reviews step');
      }
      res.json(loadRecord(db, id));
    }),
  );

  /** HR's answer on one place's review: verify, not_found, waive (admins, with a reason) or undo. */
  router.post(
    '/interns/:id/reviews/:placeId',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      getInternRow(db, id);
      const body = (req.body ?? {}) as { action?: unknown; note?: unknown; sentAt?: unknown };
      if (!isReviewAction(body.action)) throw badRequest('Choose Verified, Not found, Waive or Undo.');
      const item = loadRecord(db, id).reviews.items.find((entry) => entry.place.id === req.params.placeId);
      if (!item) throw notFound('That place is no longer on the list in Settings.');
      checkReview(ctx, id, item.place, body.action, body.note, user, body.sentAt);
      res.json(loadRecord(db, id));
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
      logActivity(db, id, user.name, `Made a new intern link, open until ${formatDateShort(officeDay(link.expiresAt))}`);
      res.json(loadRecord(db, id));
    }),
  );

  // Links for several interns at once (a whole batch): each gets their own private link, as above. A link that is
  // still open is kept, since a new one would stop the link the intern already has. All or nothing.
  router.post(
    '/links/batch',
    handle((req, res) => {
      const user = currentUser(req);
      const body = (req.body ?? {}) as { internIds?: unknown; days?: unknown };
      const ids = Array.isArray(body.internIds) ? body.internIds.map(Number) : [];
      if (!ids.length || ids.some((id) => !Number.isInteger(id) || id < 1)) throw badRequest('Choose the interns to make links for.');
      if (ids.length > 200) throw badRequest('Make links for at most 200 interns at a time.');
      if (new Set(ids).size !== ids.length) throw badRequest('Each intern once.');
      const requested = Number(body.days ?? LINK_DEFAULT_DAYS);
      if (!Number.isInteger(requested) || requested < 1 || requested > LINK_MAX_DAYS) {
        throw badRequest(`Choose between 1 and ${LINK_MAX_DAYS} days.`, 'days');
      }
      const made: number[] = [];
      transaction(db, () => {
        for (const id of ids) {
          const row = getInternRow(db, id);
          if (row.archived_at) throw badRequest(`${row.first_name} ${row.last_name} is archived. Restore the record before making a link.`);
          const link = getLink(db, id);
          if (link && !link.revoked && !link.expired) continue;
          const fresh = createLink(db, id, requested);
          made.push(id);
          logActivity(db, id, user.name, `Made a new intern link, open until ${formatDateShort(officeDay(fresh.expiresAt))}`);
        }
      });
      res.json({ made, records: ids.map((id) => loadRecord(db, id)) });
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
