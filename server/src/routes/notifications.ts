import { Router } from 'express';
import { type NotificationItem, type NotificationsView, formatFullName } from '@apg/shared';
import { type ProposalRow, toProposal } from '../records.ts';
import { type AppContext, INTERN_ACTOR } from '../context.ts';
import { all, one, run } from '../db/index.ts';
import { badRequest, currentUser, handle } from '../http.ts';

/** How many of the latest changes the bell lists. */
const LIST_SIZE = 40;

/**
 * The bell in Onboard's header: what interns did through their links (uploads, details, "send later", submitting),
 * newest first, and how many are new since this HR account last opened it. Each account keeps its own place. Changes
 * from before the account existed do not count as new.
 */
export function notificationRoutes(ctx: AppContext): Router {
  const router = Router();
  const { db } = ctx;

  const placeOf = (userId: number) =>
    one<{ seen: number; since: string }>(db, 'SELECT seen_activity_id AS seen, created_at AS since FROM users WHERE id = :id', { id: userId }) ?? {
      seen: 0,
      since: '',
    };

  router.get(
    '/notifications',
    handle((req, res) => {
      const { seen, since } = placeOf(currentUser(req).id);
      const rows = all<{ id: number; intern_id: number | null; action: string; created_at: string; first_name: string | null; middle_name: string | null; last_name: string | null; suffix: string | null }>(
        db,
        `SELECT a.id, a.intern_id, a.action, a.created_at, i.first_name, i.middle_name, i.last_name, i.suffix
           FROM activity a LEFT JOIN interns i ON i.id = a.intern_id
          WHERE a.actor = :actor
          ORDER BY a.id DESC
          LIMIT :limit`,
        { actor: INTERN_ACTOR, limit: LIST_SIZE },
      );
      // Internship details the intern sent that differ from the record: open ones get Use and Keep on the bell, decided
      // ones say what HR chose. Withdrawn ones (the intern sent the record's value after all) show as a plain line.
      const ids = rows.map((row) => row.id);
      const proposals = new Map(
        (ids.length
          ? all<ProposalRow>(db, `SELECT * FROM profile_proposals WHERE activity_id IN (${ids.map((_, i) => `:a${i}`).join(', ')})`, Object.fromEntries(ids.map((value, i) => [`a${i}`, value])))
          : []
        )
          .filter((row) => row.resolution !== 'withdrawn')
          .map((row) => [row.activity_id, toProposal(row)]),
      );
      const unseen =
        one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM activity WHERE actor = :actor AND id > :seen AND created_at >= :since', {
          actor: INTERN_ACTOR,
          seen,
          since,
        })?.n ?? 0;
      const items: NotificationItem[] = rows.map((row) => ({
        id: row.id,
        internId: row.intern_id,
        internName: row.first_name
          ? formatFullName({ firstName: row.first_name, middleName: row.middle_name ?? '', lastName: row.last_name ?? '', suffix: row.suffix ?? '' })
          : 'An intern',
        action: row.action,
        createdAt: row.created_at,
        unseen: row.id > seen && row.created_at >= since,
        proposal: proposals.get(row.id) ?? null,
        // A Google review is checked on OJT details; so is an internship answer that differs from the record.
        ...(row.action.startsWith('Sent their Google review') || proposals.has(row.id) ? { opens: 'hours' as const } : {}),
      }));
      const view: NotificationsView = { unseen, items };
      res.json(view);
    }),
  );

  /** Marks everything up to `upTo` as seen for this account (opening the bell does this). */
  router.post(
    '/notifications/seen',
    handle((req, res) => {
      const upTo = Number((req.body as { upTo?: unknown } | undefined)?.upTo);
      if (!Number.isInteger(upTo) || upTo < 0) throw badRequest('Say up to which change was seen.');
      const newest = one<{ top: number | null }>(db, 'SELECT MAX(id) AS top FROM activity')?.top ?? 0;
      run(db, 'UPDATE users SET seen_activity_id = MAX(seen_activity_id, :upTo) WHERE id = :id', { upTo: Math.min(upTo, newest), id: currentUser(req).id });
      res.status(204).end();
    }),
  );

  return router;
}
