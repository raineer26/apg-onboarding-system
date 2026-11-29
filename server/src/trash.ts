import { ISSUED_DOCUMENTS, type IssuedDocumentKey, type RequirementKey, getRequirement } from '@apg/shared';
import type { AppContext } from './context.ts';
import { type Db, all, nowIso, one, run, transaction } from './db/index.ts';
import { HttpError, notFound } from './http.ts';
import { logActivity, touchIntern } from './records.ts';

/** How long something removed can still be brought back with "Undo". */
export const TRASH_MINUTES = 30;

/** ('certificate' rows are from before APG Certify took over certificates.) */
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

/** Puts a removed item back. Returns the intern it belongs to. */
export function undoTrash(ctx: AppContext, id: number, actor: string): { internId: number | null; certificateId: number | null } {
  const { db } = ctx;
  const row = one<TrashRow>(db, 'SELECT * FROM trash WHERE id = :id', { id });
  if (!row) throw notFound(UNDO_TOO_LATE);
  if (Date.parse(row.created_at) < Date.now() - TRASH_MINUTES * 60_000) throw new HttpError(410, UNDO_TOO_LATE);
  const payload = JSON.parse(row.payload) as Record<string, unknown>;
  const certificateId: number | null = null;

  transaction(db, () => {
    if (row.kind === 'requirement_file') {
      const key = payload.key as RequirementKey;
      const slot = one<{ file_id: number | null }>(
        db,
        'SELECT file_id FROM intern_requirements WHERE intern_id = :intern AND requirement_key = :key',
        { intern: row.intern_id, key },
      );
      // A file that was replaced comes back in place of the one that replaced it, which goes to the trash in turn.
      const swapping = Boolean(payload.replacedBy) && slot?.file_id === payload.replacedBy;
      if (slot?.file_id && !swapping) throw new HttpError(409, 'A new file was added since, so the old one cannot be put back.');
      run(db, 'UPDATE intern_requirements SET file_id = :file, updated_at = :now WHERE intern_id = :intern AND requirement_key = :key', {
        file: row.file_id,
        now: nowIso(),
        intern: row.intern_id,
        key,
      });
      if (swapping) putInTrash(db, { kind: 'requirement_file', internId: row.intern_id, fileId: slot!.file_id, payload: { key }, actor });
      logActivity(db, row.intern_id, actor, `Undid ${swapping ? 'replacing' : 'removing'} the file for ${getRequirement(key)?.label ?? key}`);
    } else if (row.kind === 'issued_document') {
      const key = payload.key as IssuedDocumentKey;
      const taken = one<{ file_id: number; source: string; issued_at: string }>(
        db,
        'SELECT file_id, source, issued_at FROM issued_documents WHERE intern_id = :intern AND doc_key = :key',
        { intern: row.intern_id, key },
      );
      // A document that was replaced comes back in place of the one that replaced it, which goes to the trash in turn.
      const swapping = Boolean(payload.replacedBy) && taken?.file_id === payload.replacedBy;
      if (taken && !swapping) throw new HttpError(409, 'A new file was added since, so the old one cannot be put back.');
      if (swapping) {
        run(db, 'DELETE FROM issued_documents WHERE intern_id = :i AND doc_key = :k', { i: row.intern_id, k: key });
        putInTrash(db, {
          kind: 'issued_document',
          internId: row.intern_id,
          fileId: taken!.file_id,
          payload: { key, source: taken!.source, issuedAt: taken!.issued_at },
          actor,
        });
      }
      run(db, 'INSERT INTO issued_documents (intern_id, doc_key, file_id, source, issued_at) VALUES (:i, :k, :f, :s, :at)', {
        i: row.intern_id,
        k: key,
        f: row.file_id,
        s: String(payload.source ?? 'uploaded'),
        at: String(payload.issuedAt ?? nowIso()),
      });
      const label = ISSUED_DOCUMENTS.find((doc) => doc.key === key)?.label ?? key;
      logActivity(db, row.intern_id, actor, `Undid ${swapping ? 'replacing' : 'removing'} the ${label}`);
    } else {
      // Certificates moved to APG Certify; one deleted here before the split can no longer be put back.
      throw new HttpError(410, UNDO_TOO_LATE);
    }
    run(db, 'DELETE FROM trash WHERE id = :id', { id });
    if (row.intern_id) touchIntern(db, row.intern_id);
  });
  return { internId: row.intern_id, certificateId };
}
