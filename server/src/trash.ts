import { ISSUED_DOCUMENTS, type IssuedDocumentKey, type RequirementKey, certificateKindInfo, getRequirement } from '@apg/shared';
import type { AppContext } from './context.ts';
import { type Db, all, nowIso, one, run, transaction } from './db/index.ts';
import { HttpError, notFound } from './http.ts';
import { logActivity, touchIntern } from './records.ts';

/** How long something removed can still be brought back with "Undo". */
export const TRASH_MINUTES = 30;

export type TrashKind = 'requirement_file' | 'issued_document' | 'certificate';

interface TrashRow {
  id: number;
  kind: TrashKind;
  intern_id: number | null;
  file_id: number | null;
  payload: string;
  actor: string;
  created_at: string;
}

export function putInTrash(
  db: Db,
  item: { kind: TrashKind; internId: number | null; fileId: number | null; payload: object; actor: string },
): number {
  return run(
    db,
    `INSERT INTO trash (kind, intern_id, file_id, payload, actor, created_at)
     VALUES (:kind, :intern, :file, :payload, :actor, :now)`,
    {
      kind: item.kind,
      intern: item.internId,
      file: item.fileId,
      payload: JSON.stringify(item.payload),
      actor: item.actor,
      now: nowIso(),
    },
  ).lastInsertRowid;
}

/** Deletes for good whatever has been in the trash longer than the undo window. */
export function purgeTrash(ctx: AppContext, now = Date.now()): number {
  const cutoff = new Date(now - TRASH_MINUTES * 60_000).toISOString();
  const rows = all<TrashRow>(ctx.db, 'SELECT * FROM trash WHERE created_at < :cutoff', { cutoff });
  for (const row of rows) {
    // Removing the file row also removes the trash row (ON DELETE CASCADE).
    if (row.file_id) ctx.files.remove(ctx.db, row.file_id);
    run(ctx.db, 'DELETE FROM trash WHERE id = :id', { id: row.id });
  }
  return rows.length;
}

const UNDO_TOO_LATE = 'This can no longer be undone.';

/** Puts a removed item back. Returns the intern it belongs to (if any) and, for a certificate, its id. */
export function undoTrash(ctx: AppContext, id: number, actor: string): { internId: number | null; certificateId: number | null } {
  const { db } = ctx;
  const row = one<TrashRow>(db, 'SELECT * FROM trash WHERE id = :id', { id });
  if (!row) throw notFound(UNDO_TOO_LATE);
  if (Date.parse(row.created_at) < Date.now() - TRASH_MINUTES * 60_000) throw new HttpError(410, UNDO_TOO_LATE);
  const payload = JSON.parse(row.payload) as Record<string, unknown>;
  let certificateId: number | null = null;

  transaction(db, () => {
    if (row.kind === 'requirement_file') {
      const key = payload.key as RequirementKey;
      const slot = one<{ file_id: number | null }>(
        db,
        'SELECT file_id FROM intern_requirements WHERE intern_id = :intern AND requirement_key = :key',
        { intern: row.intern_id, key },
      );
      if (slot?.file_id) throw new HttpError(409, 'A new file was added since, so the old one cannot be put back.');
      run(db, 'UPDATE intern_requirements SET file_id = :file, updated_at = :now WHERE intern_id = :intern AND requirement_key = :key', {
        file: row.file_id,
        now: nowIso(),
        intern: row.intern_id,
        key,
      });
      logActivity(db, row.intern_id, actor, `Undid removing the file for ${getRequirement(key)?.label ?? key}`);
    } else if (row.kind === 'issued_document') {
      const key = payload.key as IssuedDocumentKey;
      const taken = one(db, 'SELECT 1 AS x FROM issued_documents WHERE intern_id = :intern AND doc_key = :key', {
        intern: row.intern_id,
        key,
      });
      if (taken) throw new HttpError(409, 'A new file was added since, so the old one cannot be put back.');
      run(db, 'INSERT INTO issued_documents (intern_id, doc_key, file_id, source, issued_at) VALUES (:i, :k, :f, :s, :at)', {
        i: row.intern_id,
        k: key,
        f: row.file_id,
        s: String(payload.source ?? 'uploaded'),
        at: String(payload.issuedAt ?? nowIso()),
      });
      logActivity(db, row.intern_id, actor, `Undid removing the ${ISSUED_DOCUMENTS.find((doc) => doc.key === key)?.label ?? key}`);
    } else if (row.kind === 'certificate') {
      const cert = payload.row as Record<string, string | number | null>;
      // Rows put in the trash before the employee ID change used the old column name.
      if ('certificate_no' in cert) {
        cert.employee_id = '';
        delete cert.certificate_no;
      }
      if (cert.kind === 'completion' && cert.intern_id) {
        const exists = one(db, "SELECT 1 AS x FROM certificate_docs WHERE intern_id = :i AND kind = 'completion'", { i: cert.intern_id });
        if (exists) throw new HttpError(409, 'A new Certificate of Completion was started since, so this one cannot be put back.');
      }
      const columns = Object.keys(cert);
      const sameId = one(db, 'SELECT 1 AS x FROM certificate_docs WHERE id = :id', { id: cert.id });
      const insertColumns = sameId ? columns.filter((column) => column !== 'id') : columns;
      certificateId = run(
        db,
        `INSERT INTO certificate_docs (${insertColumns.join(', ')}) VALUES (${insertColumns.map((column) => `:${column}`).join(', ')})`,
        Object.fromEntries(insertColumns.map((column) => [column, cert[column]])),
      ).lastInsertRowid;
      const info = certificateKindInfo(cert.kind as never);
      logActivity(
        db,
        (cert.intern_id as number | null) ?? null,
        actor,
        `Undid deleting the ${info.freeHand ? `"${cert.award_title}"` : info.label} certificate`,
      );
    }
    run(db, 'DELETE FROM trash WHERE id = :id', { id });
    if (row.intern_id) touchIntern(db, row.intern_id);
  });
  return { internId: row.intern_id, certificateId };
}
