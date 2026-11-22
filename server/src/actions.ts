import {
  type FileKind,
  type IssuedDocumentKey,
  ISSUED_DOCUMENTS,
  type RequirementKey,
  getRequirement,
} from '@apg/shared';
import type { AppContext } from './context.ts';
import { nowIso, one, run, transaction } from './db/index.ts';
import { badRequest } from './http.ts';
import { ensureRequirementRow, getIssuedRow, logActivity, touchIntern } from './records.ts';
import type { FileRow } from './storage.ts';

export interface IncomingFile {
  buffer: Buffer;
  originalname: string;
  size: number;
}

function requireFile(file: IncomingFile | undefined): IncomingFile {
  if (!file) throw badRequest('Choose a file to upload.');
  return file;
}

/** Writes the file, then swaps it into the database; the replaced file is deleted only after the change is saved. */
function swapFile(
  ctx: AppContext,
  internId: number,
  incoming: IncomingFile,
  kind: FileKind,
  uploadedBy: string,
  apply: (newFileId: number) => number | null,
): { fileName: string } {
  const prepared = ctx.files.prepare(incoming.buffer, incoming.originalname, kind);
  let replaced: FileRow | undefined;
  try {
    transaction(ctx.db, () => {
      const fileId = ctx.files.insert(ctx.db, internId, { ...prepared, size: incoming.size }, uploadedBy);
      const oldId = apply(fileId);
      if (oldId) {
        replaced = ctx.files.get(ctx.db, oldId);
        run(ctx.db, 'DELETE FROM files WHERE id = :id', { id: oldId });
      }
      touchIntern(ctx.db, internId);
    });
  } catch (error) {
    ctx.files.unlink(prepared.storageName);
    throw error;
  }
  if (replaced) ctx.files.unlink(replaced.storage_name);
  return { fileName: prepared.name };
}

export function storeRequirementFile(
  ctx: AppContext,
  internId: number,
  key: RequirementKey,
  file: IncomingFile | undefined,
  actor: string,
  variant?: string | null,
): void {
  const def = getRequirement(key)!;
  const incoming = requireFile(file);
  if (variant !== undefined && variant !== null && !def.variants?.some((item) => item.value === variant)) {
    throw badRequest('Choose which document this is.', 'variant');
  }
  const { fileName } = swapFile(ctx, internId, incoming, def.accepts, actor, (newFileId) => {
    const row = ensureRequirementRow(ctx.db, internId, key);
    run(
      ctx.db,
      `UPDATE intern_requirements
          SET file_id = :file, submitted = 1, variant = COALESCE(:variant, variant), updated_at = :now
        WHERE intern_id = :intern AND requirement_key = :key`,
      { file: newFileId, variant: variant ?? null, now: nowIso(), intern: internId, key },
    );
    return row.file_id;
  });
  logActivity(ctx.db, internId, actor, `Uploaded ${def.label}: ${fileName}`);
}

export function removeRequirementFile(ctx: AppContext, internId: number, key: RequirementKey, actor: string): void {
  const def = getRequirement(key)!;
  let removed: FileRow | undefined;
  transaction(ctx.db, () => {
    const row = ensureRequirementRow(ctx.db, internId, key);
    if (!row.file_id) return;
    removed = ctx.files.get(ctx.db, row.file_id);
    run(ctx.db, 'UPDATE intern_requirements SET file_id = NULL, updated_at = :now WHERE intern_id = :i AND requirement_key = :k', {
      now: nowIso(),
      i: internId,
      k: key,
    });
    run(ctx.db, 'DELETE FROM files WHERE id = :id', { id: row.file_id });
    touchIntern(ctx.db, internId);
  });
  if (removed) {
    ctx.files.unlink(removed.storage_name);
    logActivity(ctx.db, internId, actor, `Removed the file for ${def.label}`);
  }
}

export function storeIssuedDocument(
  ctx: AppContext,
  internId: number,
  key: IssuedDocumentKey,
  file: IncomingFile | undefined,
  actor: string,
  source: 'uploaded' | 'generated',
): void {
  const label = ISSUED_DOCUMENTS.find((doc) => doc.key === key)!.label;
  const incoming = requireFile(file);
  const { fileName } = swapFile(ctx, internId, incoming, 'scan', actor, (newFileId) => {
    const old = getIssuedRow(ctx.db, internId, key);
    run(
      ctx.db,
      `INSERT INTO issued_documents (intern_id, doc_key, file_id, source, issued_at) VALUES (:i, :k, :f, :s, :now)
       ON CONFLICT (intern_id, doc_key) DO UPDATE SET file_id = excluded.file_id, source = excluded.source,
         issued_at = excluded.issued_at`,
      { i: internId, k: key, f: newFileId, s: source, now: nowIso() },
    );
    return old?.file_id ?? null;
  });
  logActivity(
    ctx.db,
    internId,
    actor,
    source === 'generated' ? `Issued the ${label} from the certificate editor` : `Uploaded the ${label}: ${fileName}`,
  );
}

export function removeIssuedDocument(ctx: AppContext, internId: number, key: IssuedDocumentKey, actor: string): void {
  const label = ISSUED_DOCUMENTS.find((doc) => doc.key === key)!.label;
  const row = getIssuedRow(ctx.db, internId, key);
  if (!row) return;
  const file = one<FileRow>(ctx.db, 'SELECT * FROM files WHERE id = :id', { id: row.file_id });
  transaction(ctx.db, () => {
    // Deleting the file row also deletes the issued_documents row (ON DELETE CASCADE).
    run(ctx.db, 'DELETE FROM files WHERE id = :id', { id: row.file_id });
    touchIntern(ctx.db, internId);
  });
  if (file) ctx.files.unlink(file.storage_name);
  logActivity(ctx.db, internId, actor, `Removed the ${label}`);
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
  logActivity(ctx.db, null, actor, `Deleted the intern record of ${name} and its ${files.length} file(s)`);
}
