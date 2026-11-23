import { Router } from 'express';
import { type ActivityLogEntry, type ActivityLogPage, formatFullName } from '@apg/shared';
import { requireAdmin } from '../auth.ts';
import { backupFileName, backupStatus, checkBackupFolder, runFolderBackup, saveBackupSettings, writeBackup } from '../backup.ts';
import type { AppContext } from '../context.ts';
import { all } from '../db/index.ts';
import { badRequest, currentUser, handle, idParam, str } from '../http.ts';
import { loadRecord, logActivity } from '../records.ts';
import { undoTrash } from '../trash.ts';

const PAGE_SIZE = 60;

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
      const before = Number(req.query.before);
      const q = str(req.query.q, 80).toLowerCase();
      const actor = str(req.query.actor, 120);
      const params: Record<string, string | number> = { limit: PAGE_SIZE + 1 };
      const where: string[] = [];
      if (Number.isInteger(before) && before > 0) {
        where.push('a.id < :before');
        params.before = before;
      }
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
           FROM activity a LEFT JOIN interns i ON i.id = a.intern_id
          ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          ORDER BY a.id DESC LIMIT :limit`,
        params,
      );
      const entries: ActivityLogEntry[] = rows.slice(0, PAGE_SIZE).map((row) => ({
        id: row.id,
        actor: row.actor,
        action: row.action,
        createdAt: row.created_at,
        internId: row.intern_id,
        internName: row.first_name
          ? formatFullName({ firstName: row.first_name, middleName: row.middle_name ?? '', lastName: row.last_name ?? '', suffix: row.suffix ?? '' })
          : null,
      }));
      const page: ActivityLogPage = {
        entries,
        next: rows.length > PAGE_SIZE ? entries[entries.length - 1].id : null,
        actors: all<{ actor: string }>(db, 'SELECT DISTINCT actor FROM activity ORDER BY actor COLLATE NOCASE LIMIT 100').map((row) => row.actor),
      };
      res.json(page);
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
      await writeBackup(ctx, res, user.name);
      res.end();
      logActivity(db, null, user.name, 'Downloaded a backup');
    }),
  );

  return router;
}
