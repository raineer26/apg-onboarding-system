import type { HrUser, ReviewPlace } from '@apg/shared';
import type { IncomingFile } from './actions.ts';
import type { AppContext } from './context.ts';
import { nowIso, one, run, transaction } from './db/index.ts';
import { HttpError, badRequest, str } from './http.ts';
import { type ReviewRow, logActivity, reviewStatusOf, touchIntern } from './records.ts';

/** What HR can do with one place's review. */
export type ReviewAction = 'verify' | 'not_found' | 'waive' | 'undo';

export function isReviewAction(value: unknown): value is ReviewAction {
  return value === 'verify' || value === 'not_found' || value === 'waive' || value === 'undo';
}

const rowOf = (ctx: AppContext, internId: number, placeId: string) =>
  one<ReviewRow>(ctx.db, 'SELECT * FROM intern_reviews WHERE intern_id = :intern AND place_id = :place', { intern: internId, place: placeId });

/**
 * The intern sends (or sends again) their review of one place: its link on Google Maps and a screenshot. It waits
 * for HR from then on. A new screenshot replaces the earlier one; without a new one the earlier one is kept.
 */
export function storeReview(ctx: AppContext, internId: number, place: ReviewPlace, link: string, file: IncomingFile | undefined, actor: string): void {
  let prepared: ReturnType<AppContext['files']['prepare']> | null = null;
  if (file) {
    try {
      prepared = ctx.files.prepare(file.buffer, file.originalname, 'photo');
    } catch {
      throw new HttpError(400, 'The screenshot must be a picture (JPG, PNG or WebP).', 'screenshot');
    }
  }
  let replaced: number | null = null;
  try {
    transaction(ctx.db, () => {
      const existing = rowOf(ctx, internId, place.id);
      const fileId = prepared ? ctx.files.insert(ctx.db, internId, { ...prepared, size: file!.size }, actor) : (existing?.file_id ?? null);
      if (prepared && existing?.file_id) replaced = existing.file_id;
      const now = nowIso();
      run(
        ctx.db,
        `INSERT INTO intern_reviews (intern_id, place_id, link, file_id, status, sent_at, checked_at, checked_by, note, updated_at)
         VALUES (:intern, :place, :link, :file, 'sent', :now, NULL, NULL, '', :now)
         ON CONFLICT (intern_id, place_id) DO UPDATE SET link = excluded.link, file_id = excluded.file_id, status = 'sent',
           sent_at = excluded.sent_at, checked_at = NULL, checked_by = NULL, note = '', updated_at = excluded.updated_at`,
        { intern: internId, place: place.id, link, file: fileId, now },
      );
      touchIntern(ctx.db, internId);
    });
  } catch (error) {
    if (prepared) ctx.files.unlink(prepared.storageName);
    throw error;
  }
  if (replaced) ctx.files.remove(ctx.db, replaced);
  logActivity(ctx.db, internId, actor, `Sent their Google review of ${place.name}`);
}

/**
 * HR's answer on one place: verified (seen on Google Maps), not found (the intern can send again), waived (an admin,
 * with a reason), or undo (back to waiting for HR; a waiver with nothing sent goes back to "not sent").
 */
export function checkReview(
  ctx: AppContext,
  internId: number,
  place: ReviewPlace,
  action: ReviewAction,
  rawNote: unknown,
  user: HrUser,
  /** When the review HR looked at was sent: an answer on a screen opened before the intern sent it again is refused. */
  seenSentAt?: unknown,
): void {
  const row = rowOf(ctx, internId, place.id);
  const status = reviewStatusOf(row);
  if ((action === 'verify' || action === 'not_found') && typeof seenSentAt === 'string' && seenSentAt !== (row?.sent_at ?? '')) {
    throw new HttpError(409, 'The intern sent this review again after you opened the page. Open the intern again and check what they sent now.');
  }
  const note = str(rawNote ?? '', 200);
  const now = nowIso();
  const set = (next: 'sent' | 'verified' | 'not_found' | 'waived', keptNote: string, checked: boolean) =>
    run(
      ctx.db,
      `INSERT INTO intern_reviews (intern_id, place_id, status, checked_at, checked_by, note, updated_at)
       VALUES (:intern, :place, :status, :at, :by, :note, :now)
       ON CONFLICT (intern_id, place_id) DO UPDATE SET status = excluded.status, checked_at = excluded.checked_at,
         checked_by = excluded.checked_by, note = excluded.note, updated_at = excluded.updated_at`,
      { intern: internId, place: place.id, status: next, at: checked ? now : null, by: checked ? user.name : null, note: keptNote, now },
    );
  let log: string;
  if (action === 'verify') {
    if (status === 'none') throw badRequest('Nothing was sent for this place yet.');
    if (status === 'verified' || status === 'waived') throw new HttpError(409, 'This one is already checked. Open the intern again to see it as it is now.');
    set('verified', '', true);
    log = `Verified the Google review of ${place.name}`;
  } else if (action === 'not_found') {
    if (status !== 'sent') throw new HttpError(409, status === 'none' ? 'Nothing was sent for this place yet.' : 'This one is already checked. Open the intern again to see it as it is now.');
    set('not_found', note, true);
    log = `Could not find the Google review of ${place.name}${note ? `: ${note}` : ''}`;
  } else if (action === 'waive') {
    if (user.role !== 'admin') throw new HttpError(403, 'Only an admin can waive a review. Ask an HR admin.');
    if (!note) throw badRequest('Say why it is waived, in a few words.', 'note');
    if (status === 'verified' || status === 'waived') throw new HttpError(409, 'This one is already checked. Open the intern again to see it as it is now.');
    set('waived', note, true);
    log = `Waived the Google review of ${place.name}: ${note}`;
  } else {
    if (status === 'none' || status === 'sent') throw new HttpError(409, 'There is nothing to undo here. Open the intern again to see it as it is now.');
    if (status === 'waived' && user.role !== 'admin') throw new HttpError(403, 'Only an admin can take back a waiver. Ask an HR admin.');
    if (row?.link) set('sent', '', false);
    else run(ctx.db, 'DELETE FROM intern_reviews WHERE intern_id = :intern AND place_id = :place', { intern: internId, place: place.id });
    log = status === 'waived' ? `Took back the waiver for the Google review of ${place.name}` : `Put the Google review of ${place.name} back to be checked`;
  }
  touchIntern(ctx.db, internId);
  logActivity(ctx.db, internId, user.name, log);
}
