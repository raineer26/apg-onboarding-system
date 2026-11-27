import { Router } from 'express';
import { WEEKDAYS, type WorkDay, addDaysIso, dayList, isIsoDate, suspensionText, todayIso } from '@apg/shared';
import type { AppContext } from '../context.ts';
import { one, nowIso, run } from '../db/index.ts';
import { badRequest, currentUser, handle, idParam, notFound, str } from '../http.ts';
import { type SuspensionRow, getInternRow, loadRecord, logActivity, toSuspension, touchIntern } from '../records.ts';

/**
 * Suspending an intern on certain weekdays for a while (after lates), and lifting it. Each is logged in the intern's
 * history. Lifting a suspension that has started ends it yesterday, so the days already served stay on record; one
 * that has not started is removed.
 */
export function suspensionRoutes(ctx: AppContext): Router {
  const router = Router();
  const { db } = ctx;

  router.post(
    '/interns/:id/suspensions',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      getInternRow(db, id);
      const body = (req.body ?? {}) as { days?: unknown; startsOn?: unknown; endsOn?: unknown; reason?: unknown };
      const asked = (Array.isArray(body.days) ? body.days : String(body.days ?? '').split(',')).map((day) => String(day).trim().toLowerCase()).filter(Boolean);
      if (!asked.length || asked.some((day) => !(WEEKDAYS as readonly string[]).includes(day))) {
        throw badRequest('Choose the weekdays the intern may not come in.', 'days');
      }
      const days = dayList(asked) as WorkDay[];
      if (!isIsoDate(body.startsOn)) throw badRequest('Enter the first day of the suspension.', 'startsOn');
      const startsOn = body.startsOn;
      const endsOn = body.endsOn === null || body.endsOn === undefined || body.endsOn === '' ? null : body.endsOn;
      if (endsOn !== null && !isIsoDate(endsOn)) throw badRequest('Enter a valid last day, or leave it empty.', 'endsOn');
      if (endsOn !== null && endsOn < startsOn) throw badRequest('The last day is before the first day.', 'endsOn');
      const reason = str(body.reason, 200);
      run(db, 'INSERT INTO suspensions (intern_id, days, starts_on, ends_on, reason, created_at) VALUES (:id, :days, :startsOn, :endsOn, :reason, :now)', {
        id,
        days: days.join(','),
        startsOn,
        endsOn,
        reason,
        now: nowIso(),
      });
      touchIntern(db, id);
      logActivity(db, id, user.name, `Suspended the intern: ${suspensionText({ days, startsOn, endsOn })}${reason ? ` (${reason})` : ''}`);
      res.status(201).json(loadRecord(db, id));
    }),
  );

  router.post(
    '/interns/:id/suspensions/:suspensionId/lift',
    handle((req, res) => {
      const user = currentUser(req);
      const id = idParam(req);
      const row = one<SuspensionRow>(db, 'SELECT * FROM suspensions WHERE id = :sid AND intern_id = :id', { sid: idParam(req, 'suspensionId'), id });
      if (!row) throw notFound('That suspension no longer exists.');
      const today = todayIso();
      const suspension = toSuspension(row);
      if (row.ends_on !== null && row.ends_on < today) throw badRequest('That suspension is already over.');
      if (row.starts_on >= today) {
        run(db, 'DELETE FROM suspensions WHERE id = :sid', { sid: row.id });
        logActivity(db, id, user.name, `Removed a suspension before it started: ${suspensionText(suspension)}`);
      } else {
        const yesterday = addDaysIso(today, -1);
        run(db, 'UPDATE suspensions SET ends_on = :end WHERE id = :sid', { end: yesterday, sid: row.id });
        logActivity(db, id, user.name, `Lifted the suspension: ${suspensionText({ ...suspension, endsOn: yesterday })}`);
      }
      touchIntern(db, id);
      res.json(loadRecord(db, id));
    }),
  );

  return router;
}
