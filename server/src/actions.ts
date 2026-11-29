import {
  type FileKind,
  type IssuedDocumentKey,
  ISSUED_DOCUMENTS,
  type RequirementKey,
  getRequirement,
} from '@apg/shared';
import type { AppContext } from './context.ts';
import { type TrashKind, putInTrash } from './trash.ts';
import { nowIso, one, run, transaction } from './db/index.ts';
import { badRequest } from './http.ts';
import { ensureRequirementRow, getIssuedRow, logActivity, touchIntern } from './records.ts';

export interface IncomingFile {
  buffer: Buffer;
  originalname: string;
  size: number;
}

function requireFile(file: IncomingFile | undefined): IncomingFile {
  if (!file) throw badRequest('Choose a file to upload.');
  return file;
}

/** What a replaced file goes into the trash as, so "Undo" can swap it back. */
interface Replaced {
  oldId: number | null;
  kind: TrashKind;
  payload: object;
}

/**
 * Writes the file, then swaps it into the database. A file it replaces goes into the trash for the undo window, like
 * one removed, instead of being deleted at once. Returns the undo id when a file was replaced.
 */
function swapFile(
  ctx: AppContext,
  internId: number,
  incoming: IncomingFile,
  kind: FileKind,
  uploadedBy: string,
  apply: (newFileId: number) => Replaced,
): { fileName: string; undoId: number | null } {
  const prepared = ctx.files.prepare(incoming.buffer, incoming.originalname, kind);
  let undoId: number | null = null;
  try {
    transaction(ctx.db, () => {
      const fileId = ctx.files.insert(ctx.db, internId, { ...prepared, size: incoming.size }, uploadedBy);
      const replaced = apply(fileId);
      if (replaced.oldId) {
        undoId = putInTrash(ctx.db, {
          kind: replaced.kind,
          internId,
          fileId: replaced.oldId,
          payload: { ...replaced.payload, replacedBy: fileId },
          actor: uploadedBy,
        });
      }
      touchIntern(ctx.db, internId);
    });
  } catch (error) {
    ctx.files.unlink(prepared.storageName);
    throw error;
  }
  return { fileName: prepared.name, undoId };
}

export function storeRequirementFile(
  ctx: AppContext,
  internId: number,
  key: RequirementKey,
  file: IncomingFile | undefined,
  actor: string,
  variant?: string | null,
): number | null {
  const def = getRequirement(key)!;
  const incoming = requireFile(file);
  if (variant !== undefined && variant !== null && !def.variants?.some((item) => item.value === variant)) {
    throw badRequest('Choose which document this is.', 'variant');
  }
  const { fileName, undoId } = swapFile(ctx, internId, incoming, def.accepts, actor, (newFileId) => {
    const row = ensureRequirementRow(ctx.db, internId, key);
    run(
      ctx.db,
      `UPDATE intern_requirements
          SET file_id = :file, submitted = 1, later = 0, variant = COALESCE(:variant, variant), updated_at = :now
        WHERE intern_id = :intern AND requirement_key = :key`,
      { file: newFileId, variant: variant ?? null, now: nowIso(), intern: internId, key },
    );
    return { oldId: row.file_id, kind: 'requirement_file', payload: { key } };
  });
  logActivity(ctx.db, internId, actor, `${undoId ? 'Replaced the file for' : 'Uploaded'} ${def.label}: ${fileName}`);
  return undoId;
}

/** Takes the scan off the checklist. The file stays in the trash for a while so it can be put back. Returns the undo id. */
export function removeRequirementFile(ctx: AppContext, internId: number, key: RequirementKey, actor: string): number | null {
  const def = getRequirement(key)!;
  let undoId: number | null = null;
  transaction(ctx.db, () => {
    const row = ensureRequirementRow(ctx.db, internId, key);
    if (!row.file_id) return;
    run(ctx.db, 'UPDATE intern_requirements SET file_id = NULL, updated_at = :now WHERE intern_id = :i AND requirement_key = :k', {
      now: nowIso(),
      i: internId,
      k: key,
    });
    undoId = putInTrash(ctx.db, { kind: 'requirement_file', internId, fileId: row.file_id, payload: { key }, actor });
    touchIntern(ctx.db, internId);
  });
  if (undoId) logActivity(ctx.db, internId, actor, `Removed the file for ${def.label}`);
  return undoId;
}

export function storeIssuedDocument(
  ctx: AppContext,
  internId: number,
  key: IssuedDocumentKey,
  file: IncomingFile | undefined,
  actor: string,
  source: 'uploaded' | 'generated',
): number | null {
  const label = ISSUED_DOCUMENTS.find((doc) => doc.key === key)!.label;
  const incoming = requireFile(file);
  const { fileName, undoId } = swapFile(ctx, internId, incoming, 'scan', actor, (newFileId) => {
    const old = getIssuedRow(ctx.db, internId, key);
    run(
      ctx.db,
      `INSERT INTO issued_documents (intern_id, doc_key, file_id, source, issued_at) VALUES (:i, :k, :f, :s, :now)
       ON CONFLICT (intern_id, doc_key) DO UPDATE SET file_id = excluded.file_id, source = excluded.source,
         issued_at = excluded.issued_at`,
      { i: internId, k: key, f: newFileId, s: source, now: nowIso() },
    );
    return { oldId: old?.file_id ?? null, kind: 'issued_document', payload: { key, source: old?.source, issuedAt: old?.issued_at } };
  });
  logActivity(
    ctx.db,
    internId,
    actor,
    source === 'generated' ? `Issued the ${label}` : `${undoId ? 'Replaced' : 'Uploaded'} the ${label}: ${fileName}`,
  );
  return undoId;
}

/** Takes an issued document off the record, into the trash for a while. Returns the undo id. */
export function removeIssuedDocument(ctx: AppContext, internId: number, key: IssuedDocumentKey, actor: string): number | null {
  const label = ISSUED_DOCUMENTS.find((doc) => doc.key === key)!.label;
  const row = getIssuedRow(ctx.db, internId, key);
  if (!row) return null;
  const undoId = transaction(ctx.db, () => {
    run(ctx.db, 'DELETE FROM issued_documents WHERE intern_id = :i AND doc_key = :k', { i: internId, k: key });
    touchIntern(ctx.db, internId);
    return putInTrash(ctx.db, {
      kind: 'issued_document',
      internId,
      fileId: row.file_id,
      payload: { key, source: row.source, issuedAt: row.issued_at },
      actor,
    });
  });
  logActivity(ctx.db, internId, actor, `Removed the ${label}`);
  return undoId;
}

/** Deletes an intern record with every file. */
export function deleteIntern(ctx: AppContext, internId: number, actor: string, name: string): void {
  const files = ctx.db
    .prepare('SELECT storage_name FROM files WHERE intern_id = :id')
    .all({ id: internId }) as { storage_name: string }[];
  transaction(ctx.db, () => {
    run(ctx.db, 'DELETE FROM interns WHERE id = :id', { id: internId });
  });
  for (const file of files) ctx.files.unlink(file.storage_name);
  logActivity(ctx.db, null, actor, `Deleted the intern record of ${name}${files.length ? ` and its ${files.length} ${files.length === 1 ? 'file' : 'files'}` : ''}`);
}
