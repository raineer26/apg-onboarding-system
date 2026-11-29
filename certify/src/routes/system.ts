import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { type Response, Router } from 'express';
import type { Overview } from '@apg/shared';
import { getCertificateRow, listCertificates, summaryFor, undoDelete } from '../certificates.ts';
import type { CertifyContext } from '../context.ts';
import { backupFileName, backupStatus, checkBackupFolder, runFolderBackup, saveBackupSettings, writeBackup } from '../backup.ts';
import { OutputClosed } from '../zip.ts';
import { badRequest, currentUser, handle, idParam, notFound, requireAdmin, str } from '../http.ts';
import { logActivity } from '../records.ts';

const FILE_CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'";

function fileHeaders(res: Response, name: string, mimeType: string, download: boolean): void {
  const asciiName = name.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
  res.setHeader('Content-Type', mimeType);
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Lets the browser's own PDF viewer show the file inside the app's viewer frame.
  res.setHeader('Content-Security-Policy', FILE_CSP);
}

/** Interns (from Onboard), stored files, Undo, the menu counts and backups. */
export function systemRoutes(ctx: CertifyContext): Router {
  const router = Router();
  const { db } = ctx;

  // The intern list comes from APG Onboard through the bridge; Certify keeps no copy.
  router.get(
    '/interns',
    handle(async (_req, res) => {
      res.json(await ctx.onboard.interns());
    }),
  );

  /** The Certificate of Completion on the intern's record in Onboard, shown here without keeping a copy. */
  router.get(
    '/interns/:id/completion-file',
    handle(async (req, res) => {
      const id = idParam(req);
      const detail = await ctx.onboard.intern(id);
      if (!detail.intern.coc) throw notFound('This intern has no Certificate of Completion on their record yet.');
      const response = await ctx.onboard.completionFile(id);
      fileHeaders(res, detail.intern.coc.file.originalName, detail.intern.coc.file.mimeType, req.query.download === '1');
      Readable.fromWeb(response.body as WebReadableStream).pipe(res);
    }),
  );

  router.get(
    '/files/:id',
    handle((req, res) => {
      const file = ctx.files.get(db, idParam(req));
      if (!file) throw notFound('That file is no longer stored.');
      fileHeaders(res, file.original_name, file.mime_type, req.query.download === '1');
      res.sendFile(ctx.files.pathFor(file.storage_name), (error) => {
        if (error && !res.headersSent) res.status(404).json({ error: 'That file is no longer stored.' });
      });
    }),
  );

  router.post(
    '/undo/:id',
    handle(async (req, res) => {
      const certificateId = undoDelete(ctx, idParam(req), currentUser(req).name);
      const summary = await summaryFor(ctx, getCertificateRow(db, certificateId));
      res.json({ internId: summary.internId, certificateId, record: null });
    }),
  );

  // Small counts for the section menu: certificates started but not issued yet.
  router.get(
    '/overview',
    handle(async (_req, res) => {
      const overview: Overview = {
        certificateDrafts: (await listCertificates(ctx)).filter((item) => item.status === 'draft').length,
      };
      res.json(overview);
    }),
  );

  // --- Backups (admins only): Certify's own data, apart from Onboard's -----------------------------------------

  router.get(
    '/backup/status',
    requireAdmin,
    handle((_req, res) => {
      res.json(backupStatus(db));
    }),
  );

  router.put(
    '/backup/settings',
    requireAdmin,
    handle((req, res) => {
      const folder = checkBackupFolder(str(req.body?.folder, 400));
      const keep = Number(req.body?.keep ?? 14);
      if (!Number.isInteger(keep) || keep < 1 || keep > 365) throw badRequest('Keep between 1 and 365 copies.', 'keep');
      const status = saveBackupSettings(db, folder, keep);
      logActivity(db, null, currentUser(req).name, folder ? `Set daily backups to ${folder}` : 'Turned off daily backups');
      res.json(status);
    }),
  );

  router.post(
    '/backup/run',
    requireAdmin,
    handle(async (req, res) => {
      res.json(await runFolderBackup(ctx, currentUser(req).name));
    }),
  );

  router.get(
    '/backup/download',
    requireAdmin,
    handle(async (req, res) => {
      const user = currentUser(req);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${backupFileName()}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      try {
        await writeBackup(ctx, res, user.name);
      } catch (error) {
        // Cancelled in the browser: the copy of the database is already cleaned up, so only note it.
        if (!(error instanceof OutputClosed)) throw error;
        logActivity(db, null, user.name, 'Started downloading a backup, then cancelled it');
        return;
      }
      res.end();
      logActivity(db, null, user.name, 'Downloaded a backup');
    }),
  );

  return router;
}
