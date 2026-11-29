import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import type { BackupStatus } from '@apg/shared';
import type { AppContext } from './context.ts';
import { type Db, all, nowIso, one, run } from './db/index.ts';
import { badRequest } from './http.ts';
import { logActivity } from './records.ts';
import { ZipWriter } from './zip.ts';

export const BACKUP_PREFIX = 'APG-records-backup-';
const DEFAULT_KEEP = 14;
/** A day's copy is due when the last one is older than this. */
const DAILY_MS = 23 * 3600_000;

function readKey(db: Db, key: string): string | null {
  return one<{ value: string }>(db, 'SELECT value FROM settings WHERE key = :key', { key })?.value ?? null;
}

function writeKey(db: Db, key: string, value: string | number | null): void {
  if (value === null) run(db, 'DELETE FROM settings WHERE key = :key', { key });
  else run(db, 'INSERT INTO settings (key, value) VALUES (:key, :value) ON CONFLICT (key) DO UPDATE SET value = excluded.value', { key, value: String(value) });
}

export function backupStatus(db: Db): BackupStatus {
  const keep = Number(readKey(db, 'backupKeep'));
  const size = readKey(db, 'backupLastSize');
  return {
    folder: readKey(db, 'backupFolder') ?? '',
    keep: Number.isInteger(keep) && keep > 0 ? keep : DEFAULT_KEEP,
    lastAt: readKey(db, 'backupLastAt'),
    lastFile: readKey(db, 'backupLastFile'),
    lastSize: size === null ? null : Number(size),
    lastError: readKey(db, 'backupLastError'),
  };
}

/** Checks a folder typed in Settings: it must be a full path to a folder this PC can write to. */
export function checkBackupFolder(folder: string): string {
  if (!folder) return '';
  if (!path.isAbsolute(folder)) throw badRequest('Type the full folder path, for example D:\\APG Backups', 'folder');
  const resolved = path.resolve(folder);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw badRequest('That folder does not exist on the computer running the system. Create it first.', 'folder');
  }
  if (!stat.isDirectory()) throw badRequest('That is a file, not a folder.', 'folder');
  try {
    fs.accessSync(resolved, fs.constants.W_OK);
  } catch {
    throw badRequest('The system is not allowed to save files in that folder.', 'folder');
  }
  return resolved;
}

export function saveBackupSettings(db: Db, folder: string, keep: number): BackupStatus {
  writeKey(db, 'backupFolder', folder || null);
  writeKey(db, 'backupKeep', keep);
  return backupStatus(db);
}

function stamp(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}-${get('hour')}${get('minute')}`;
}

export function backupFileName(date = new Date()): string {
  return `${BACKUP_PREFIX}${stamp(date)}.zip`;
}

/**
 * Writes the whole system into a ZIP: a consistent copy of the database (taken with VACUUM INTO, safe while the system
 * runs) and every stored file. Returns how many files went in.
 */
export async function writeBackup(ctx: AppContext, out: Writable, madeBy: string): Promise<{ files: number; missing: number }> {
  const snapshot = path.join(os.tmpdir(), `apg-backup-${process.pid}-${Date.now()}.db`);
  try {
    ctx.db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
    const zip = new ZipWriter(out);
    const files = all<{ storage_name: string; uploaded_at: string }>(ctx.db, 'SELECT storage_name, uploaded_at FROM files ORDER BY id');
    let missing = 0;
    await zip.add(
      'READ ME.txt',
      Buffer.from(
        [
          'APG Internship Records backup',
          `Made ${new Date().toISOString()} by ${madeBy}.`,
          `Holds the database (app.db) and ${files.length} stored files (uploads folder).`,
          '',
          'To restore it:',
          '1. Stop APG Onboard and APG Certify.',
          '2. Open the "data" folder. Make a folder in it named "onboard-old" and move these into it, so nothing is lost:',
          '   app.db, app.db-wal and app.db-shm (when they are there), and the uploads folder.',
          '   Move all three app.db files: an old app.db-wal left next to the restored app.db would damage it.',
          '   Leave everything else where it is. The certify folder is APG Certify\'s own data (it has its own backup),',
          '   and bridge.key is the key the two systems use to talk to each other.',
          '3. Put app.db and the uploads folder from this backup in the "data" folder.',
          '4. Start both systems again and sign in.',
          '',
          'On a new computer: install the system, start it once so it makes the "data" folder, stop it, then follow the',
          'steps above.',
          '',
          'This backup holds personal information covered by the Data Privacy Act. Keep it somewhere only HR can open.',
        ].join('\r\n'),
        'utf8',
      ),
      { compress: true },
    );
    await zip.add('app.db', fs.readFileSync(snapshot), { compress: true });
    for (const file of files) {
      let data: Buffer;
      try {
        data = fs.readFileSync(ctx.files.pathFor(file.storage_name));
      } catch {
        missing += 1;
        continue;
      }
      await zip.add(`uploads/${file.storage_name}`, data, { date: new Date(file.uploaded_at) });
    }
    await zip.finish();
    return { files: files.length - missing, missing };
  } finally {
    fs.rmSync(snapshot, { force: true });
  }
}

/** Saves a copy into the backup folder and removes the oldest copies beyond the number to keep. */
export async function runFolderBackup(ctx: AppContext, actor: string): Promise<BackupStatus> {
  const status = backupStatus(ctx.db);
  if (!status.folder) throw badRequest('Choose a backup folder first.', 'folder');
  const name = backupFileName();
  const target = path.join(status.folder, name);
  const partial = `${target}.part`;
  try {
    checkBackupFolder(status.folder);
    const out = fs.createWriteStream(partial);
    await writeBackup(ctx, out, actor);
    out.end();
    await finished(out);
    fs.renameSync(partial, target);
    const copies = fs
      .readdirSync(status.folder)
      .filter((file) => file.startsWith(BACKUP_PREFIX) && file.endsWith('.zip'))
      .sort()
      .reverse();
    for (const old of copies.slice(status.keep)) fs.rmSync(path.join(status.folder, old), { force: true });
    writeKey(ctx.db, 'backupLastAt', nowIso());
    writeKey(ctx.db, 'backupLastFile', name);
    writeKey(ctx.db, 'backupLastSize', fs.statSync(target).size);
    writeKey(ctx.db, 'backupLastError', null);
    logActivity(ctx.db, null, actor, `Saved a backup copy (${name})`);
  } catch (error) {
    fs.rmSync(partial, { force: true });
    const message = error instanceof Error ? error.message : String(error);
    writeKey(ctx.db, 'backupLastError', message);
    throw error;
  }
  return backupStatus(ctx.db);
}

/** True when a backup folder is set and the last copy is a day old (or there is none). */
export function backupDue(db: Db, now = Date.now()): boolean {
  const status = backupStatus(db);
  if (!status.folder) return false;
  return !status.lastAt || now - Date.parse(status.lastAt) >= DAILY_MS;
}
