import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync as DatabaseSyncType, SQLInputValue } from 'node:sqlite';

export type Db = DatabaseSyncType;
export type Params = Record<string, SQLInputValue>;

const require = createRequire(import.meta.url);
const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

/** node:sqlite prints an "experimental" warning once on load; it is stable enough for this app, so keep logs clean. */
export function loadSqlite(): typeof import('node:sqlite') {
  const original = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const message = typeof warning === 'string' ? warning : warning.message;
    if (message.includes('SQLite')) return;
    return (original as (...args: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    return require('node:sqlite') as typeof import('node:sqlite');
  } finally {
    process.emitWarning = original;
  }
}

export function openDatabase(file: string): Db {
  const { DatabaseSync } = loadSqlite();
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

/** Numbered migrations (001_init.sql, 002_….sql) run once each, in order; PRAGMA user_version tracks the last one. */
export function migrate(db: Db): void {
  const current = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  const pendingFiles = files.filter((name) => Number(name.split('_')[0]) > current);
  if (pendingFiles.length === 0) return;
  // Table rebuilds (SQLite's way to change a column) need foreign keys off, or dropping the old table would
  // cascade into the rows that point at it. They are checked again before anything is committed.
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    for (const name of pendingFiles) {
      const version = Number(name.split('_')[0]);
      const sql = fs.readFileSync(path.join(migrationsDir, name), 'utf8');
      transaction(db, () => {
        db.exec(sql);
        const broken = db.prepare('PRAGMA foreign_key_check').all();
        if (broken.length) throw new Error(`Migration ${name} left ${broken.length} broken references`);
        db.exec(`PRAGMA user_version = ${version}`);
      });
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

export function transaction<T>(db: Db, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function one<T>(db: Db, sql: string, params: Params = {}): T | undefined {
  return db.prepare(sql).get(params) as T | undefined;
}

export function all<T>(db: Db, sql: string, params: Params = {}): T[] {
  return db.prepare(sql).all(params) as T[];
}

export function run(db: Db, sql: string, params: Params = {}): { changes: number; lastInsertRowid: number } {
  const result = db.prepare(sql).run(params);
  return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
}

export function nowIso(): string {
  return new Date().toISOString();
}
