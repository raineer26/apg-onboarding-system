import { Router } from 'express';
import multer from 'multer';
import type { AttendanceImportReport } from '@apg/shared';
import { applyImport, planImport, readAttendanceBackup } from '../attendanceImport.ts';
import { requireAdmin } from '../auth.ts';
import type { AppContext } from '../context.ts';
import { badRequest, currentUser, handle } from '../http.ts';

/** Attendance backups hold every ID picture and payslip PDF, so they are much larger than a scan. */
const backupUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024 * 1024, files: 1, fields: 2 } });

/**
 * Importing interns from an attendance system backup (.apbackup): send it once to see what would change
 * (`apply` left out), then again with `apply=1` to do it. Admins only.
 */
export function attendanceRoutes(ctx: AppContext): Router {
  const router = Router();

  router.post(
    '/attendance/import',
    requireAdmin,
    backupUpload.single('backup'),
    handle((req, res) => {
      if (!req.file) throw badRequest('Choose the attendance backup file (.apbackup).');
      const { people, skipped } = readAttendanceBackup(req.file.buffer);
      if (!people.length) throw badRequest('That backup has no interns with APG employee IDs.');
      const apply = req.query.apply === '1';
      const rows = apply ? applyImport(ctx, people, currentUser(req).name) : planImport(ctx.db, people);
      const report: AttendanceImportReport = { rows, skipped, applied: apply };
      res.json(report);
    }),
  );

  return router;
}
