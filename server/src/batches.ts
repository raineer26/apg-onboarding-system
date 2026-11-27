import type { BatchInfo } from '@apg/shared';
import { type Db, all, nowIso, run } from './db/index.ts';

/** Adds the batch when an intern is first put in it (batches are numbered by HR: Batch 1, 2, …). */
export function ensureBatch(db: Db, number: number | null | undefined): void {
  if (number === null || number === undefined) return;
  run(db, 'INSERT INTO batches (number, created_at) VALUES (:number, :now) ON CONFLICT (number) DO NOTHING', { number, now: nowIso() });
}

/** Every batch, newest first, with how many interns are in it (all, and those not archived). */
export function listBatches(db: Db): BatchInfo[] {
  const counts = new Map(
    all<{ batch: number; interns: number; current: number }>(
      db,
      `SELECT batch, COUNT(*) AS interns, SUM(CASE WHEN archived_at IS NULL THEN 1 ELSE 0 END) AS current
         FROM interns WHERE batch IS NOT NULL GROUP BY batch`,
    ).map((row) => [row.batch, row]),
  );
  return all<{ number: number; starts_on: string | null; notes: string }>(db, 'SELECT number, starts_on, notes FROM batches ORDER BY number DESC').map(
    (row) => ({
      number: row.number,
      startsOn: row.starts_on,
      notes: row.notes,
      interns: Number(counts.get(row.number)?.interns ?? 0),
      current: Number(counts.get(row.number)?.current ?? 0),
    }),
  );
}

export function saveBatch(db: Db, number: number, changes: { startsOn?: string | null; notes?: string }): void {
  ensureBatch(db, number);
  if (changes.startsOn !== undefined) run(db, 'UPDATE batches SET starts_on = :on WHERE number = :number', { on: changes.startsOn, number });
  if (changes.notes !== undefined) run(db, 'UPDATE batches SET notes = :notes WHERE number = :number', { notes: changes.notes, number });
}
