import { Router } from 'express';
import { type ActivityLogEntry, type ActivityLogPage, formatFullName } from '@apg/shared';
import { requireAdmin } from '../auth.ts';
import { backupFileName, backupStatus, checkBackupFolder, runFolderBackup, saveBackupSettings, writeBackup } from '../backup.ts';
import { OutputClosed } from '../zip.ts';
import type { AppContext } from '../context.ts';
import { all, one } from '../db/index.ts';
import { badRequest, currentUser, handle, idParam, str } from '../http.ts';
import { loadRecord, logActivity } from '../records.ts';
import { undoTrash } from '../trash.ts';

/** The activity log shows this many to a page unless another size (up to 50) is asked for. */
const PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 50;

/** Undo, the system-wide activity log, and backups. */
export function systemRoutes(ctx: AppContext): Router {
  const router = Router();
  const { db } = ctx;

  router.post(
    '/undo/:id',
    handle((req, res) => {
      const result = undoTrash(ctx, idParam(req), currentUser(req).name);
      res.json({ ...result, record: result.internId ? loadRecord(db, result.internId) : null });
    }),
  );

  router.get(
    '/activity',
    handle((req, res) => {
      const q = str(req.query.q, 80).toLowerCase();
      const actor = str(req.query.actor, 120);
      const askedSize = Number(req.query.size);
      const size = Number.isInteger(askedSize) && askedSize >= 1 && askedSize <= MAX_PAGE_SIZE ? askedSize : PAGE_SIZE;
      const params: Record<string, string | number> = {};
      const where: string[] = [];
      if (actor) {
        where.push('a.actor = :actor');
        params.actor = actor;
      }
      if (q) {
        where.push(
          "(LOWER(a.action) LIKE :q ESCAPE '\\' OR LOWER(i.first_name || ' ' || i.last_name) LIKE :q ESCAPE '\\' OR LOWER(a.actor) LIKE :q ESCAPE '\\')",
        );
        params.q = `%${q.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
      }
      const filter = `FROM activity a LEFT JOIN interns i ON i.id = a.intern_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
      const total = one<{ total: number }>(db, `SELECT COUNT(*) AS total ${filter}`, params)?.total ?? 0;
      const pages = Math.max(1, Math.ceil(total / size));
      const askedPage = Number(req.query.page);
      const page = Math.min(Number.isInteger(askedPage) && askedPage >= 1 ? askedPage : 1, pages);
      const rows = all<{
        id: number;
        actor: string;
        action: string;
        created_at: string;
        intern_id: number | null;
        first_name: string | null;
        middle_name: string | null;
        last_name: string | null;
        suffix: string | null;
      }>(
        db,
        `SELECT a.id, a.actor, a.action, a.created_at, a.intern_id, i.first_name, i.middle_name, i.last_name, i.suffix
           ${filter}
          ORDER BY a.id DESC LIMIT :limit OFFSET :offset`,
        { ...params, limit: size, offset: (page - 1) * size },
      );
      const entries: ActivityLogEntry[] = rows.map((row) => ({
        id: row.id,
        actor: row.actor,
        action: row.action,
        createdAt: row.created_at,
        internId: row.intern_id,
        internName: row.first_name
          ? formatFullName({ firstName: row.first_name, middleName: row.middle_name ?? '', lastName: row.last_name ?? '', suffix: row.suffix ?? '' })
          : null,
      }));
      const result: ActivityLogPage = {
        entries,
        total,
        page,
        size,
        actors: all<{ actor: string }>(db, 'SELECT DISTINCT actor FROM activity ORDER BY actor COLLATE NOCASE LIMIT 100').map((row) => row.actor),
      };
      res.json(result);
    }),
  );

  // --- Backups (admins only) -----------------------------------------------------------------------------------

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
