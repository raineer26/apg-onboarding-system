import { Router } from 'express';
import { isIsoDate } from '@apg/shared';
import { listBatches, saveBatch } from '../batches.ts';
import type { AppContext } from '../context.ts';
import { badRequest, currentUser, handle, str } from '../http.ts';
import { logActivity } from '../records.ts';

/** HR's intake groups ("Batch 10"): the list with counts, and a batch's start date and notes. */
export function batchRoutes(ctx: AppContext): Router {
  const router = Router();
  const { db } = ctx;

  router.get(
    '/batches',
    handle((_req, res) => {
      res.json(listBatches(db));
    }),
  );

  router.put(
    '/batches/:number',
    handle((req, res) => {
      const user = currentUser(req);
      const number = Number(req.params.number);
      if (!Number.isInteger(number) || number < 1 || number > 9999) throw badRequest('Enter the batch as a number, like 10.', 'number');
      const body = (req.body ?? {}) as { startsOn?: unknown; notes?: unknown };
      const changes: { startsOn?: string | null; notes?: string } = {};
      if (body.startsOn !== undefined) {
        if (body.startsOn !== null && body.startsOn !== '' && !isIsoDate(body.startsOn)) throw badRequest('Enter a valid date.', 'startsOn');
        changes.startsOn = body.startsOn ? (body.startsOn as string) : null;
      }
      if (body.notes !== undefined) changes.notes = str(body.notes, 500);
      saveBatch(db, number, changes);
      logActivity(db, null, user.name, `Updated Batch ${number}`);
      res.json(listBatches(db));
    }),
  );

  return router;
}
