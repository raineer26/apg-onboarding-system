import { Router } from 'express';
import { todayIso } from '@apg/shared';
import type { AppContext } from '../context.ts';
import { type ExportExtras, type ExportSheet, writeInternWorkbook } from '../exportXlsx.ts';
import { all } from '../db/index.ts';
import { badRequest, currentUser, handle } from '../http.ts';
import { listSummaries, logActivity } from '../records.ts';

/**
 * The Interns list's Export, as an Excel file: chosen batches with one tab each (oldest first, like HR's sheet; past
 * interns included, as a batch is everyone in it), or the interns shown on the list in one tab.
 */
export function exportRoutes(ctx: AppContext): Router {
  const router = Router();
  const { db } = ctx;

  router.post(
    '/export/interns',
    handle(async (req, res) => {
      const user = currentUser(req);
      const body = (req.body ?? {}) as { batches?: unknown; internIds?: unknown };
      const interns = listSummaries(db);
      let sheets: ExportSheet[];
      if (Array.isArray(body.batches)) {
        // A batch number, or null for interns not in a batch yet.
        const wanted = body.batches.map((value) => (value === null ? null : Number(value)));
        if (!wanted.length || wanted.some((value) => value !== null && (!Number.isInteger(value) || value < 1))) {
          throw badRequest('Choose the batches to export.');
        }
        const numbers = [...new Set(wanted.filter((value): value is number => value !== null))].sort((a, b) => a - b);
        sheets = [
          ...numbers.map((number) => ({ name: `Batch ${number}`, interns: interns.filter((intern) => intern.batch === number), withBatch: false })),
          ...(wanted.includes(null) ? [{ name: 'No batch', interns: interns.filter((intern) => intern.batch === null), withBatch: false }] : []),
        ].filter((sheet) => sheet.interns.length);
      } else if (Array.isArray(body.internIds)) {
        const byId = new Map(interns.map((intern) => [intern.id, intern]));
        const chosen = body.internIds.map(Number).flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
        sheets = chosen.length ? [{ name: 'Interns', interns: chosen, withBatch: true }] : [];
      } else {
        throw badRequest('Choose batches or interns to export.');
      }
      if (!sheets.length) throw badRequest('There are no interns to export in what you chose.');
      const total = sheets.reduce((sum, sheet) => sum + sheet.interns.length, 0);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="APG interns ${todayIso()}.xlsx"`);
      res.setHeader('Cache-Control', 'private, no-store');
      // The certificate and remarks for each intern exported.
      const extras = new Map<number, ExportExtras>(
        all<{ id: number; remarks: string; coc_outside: number; coc_file: number }>(
          db,
          `SELECT i.id, i.remarks, i.coc_outside,
                  EXISTS (SELECT 1 FROM issued_documents d WHERE d.intern_id = i.id AND d.doc_key = 'coc') AS coc_file
             FROM interns i`,
        ).map((row) => [row.id, { certificate: row.coc_file ? 'Issued' : row.coc_outside ? 'Given' : '', remarks: row.remarks ?? '' }]),
      );
      await writeInternWorkbook(res, sheets, extras);
      res.end();
      logActivity(db, null, user.name, `Exported ${total} intern${total === 1 ? '' : 's'} to Excel (${sheets.map((sheet) => sheet.name).join(', ')})`);
    }),
  );

  return router;
}
