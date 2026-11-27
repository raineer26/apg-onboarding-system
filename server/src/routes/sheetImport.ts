import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import multer from 'multer';
import { requireAdmin } from '../auth.ts';
import type { AppContext } from '../context.ts';
import { HttpError, badRequest, currentUser, handle } from '../http.ts';
import { applySheetImport, backupBeforeImport, planSheetImport, readInternSheet, sheetReport } from '../sheetImport.ts';

const MAX_SHEET_BYTES = 10 * 1024 * 1024;
const sheetUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_SHEET_BYTES, files: 1, fields: 2 } });

/** Takes the one .xlsx file, with a message about spreadsheets (not scans) when it is too large. */
function receiveSheet(req: Request, res: Response, next: NextFunction): void {
  sheetUpload.single('sheet')(req, res, (error: unknown) => {
    const code = (error as { code?: string } | undefined)?.code;
    if (code === 'LIMIT_FILE_SIZE') next(new HttpError(413, 'That file is larger than 10 MB. Download the sheet from Google Sheets again as Microsoft Excel (.xlsx).'));
    else if (code === 'LIMIT_FILE_COUNT' || code === 'LIMIT_UNEXPECTED_FILE') next(badRequest('Choose one .xlsx file.'));
    else next(error);
  });
}

function sheetFile(req: Request): Buffer {
  if (!req.file) throw badRequest('Choose the intern sheet (.xlsx). In Google Sheets: File → Download → Microsoft Excel.');
  return req.file.buffer;
}

/**
 * Importing HR's intern spreadsheet (the Google Sheet downloaded as .xlsx), admins only: `preview` reads it and says
 * what would happen without saving anything; the import itself makes a backup first, then saves in one transaction.
 */
export function sheetImportRoutes(ctx: AppContext): Router {
  const router = Router();

  router.post(
    '/import/sheet/preview',
    requireAdmin,
    receiveSheet,
    handle((req, res) => {
      const sheet = readInternSheet(ctx.db, sheetFile(req));
      res.json(sheetReport(sheet, planSheetImport(ctx.db, sheet), false, null));
    }),
  );

  router.post(
    '/import/sheet',
    requireAdmin,
    receiveSheet,
    handle(async (req, res) => {
      const actor = currentUser(req).name;
      const buffer = sheetFile(req);
      readInternSheet(ctx.db, buffer); // a file that cannot be read stops here, before the backup
      const backup = await backupBeforeImport(ctx, actor);
      const sheet = readInternSheet(ctx.db, buffer);
      const plan = planSheetImport(ctx.db, sheet);
      applySheetImport(ctx, plan, actor);
      res.json(sheetReport(sheet, plan, true, backup));
    }),
  );

  return router;
}
