import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ACCEPTED_MIME_TYPES, ACCEPT_DESCRIPTION, type FileKind, type FileInfo } from '@apg/shared';
import { type Db, nowIso, one, run } from './db/index.ts';
import { badRequest } from './http.ts';

const EXTENSIONS: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
};

/** Works out the real file type from its first bytes; the browser's claimed type and the file name are not trusted. */
export function detectMimeType(buffer: Buffer, originalName: string): string | null {
  const ext = path.extname(originalName).toLowerCase();
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp';
  }
  if (
    ext === '.docx' &&
    buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) &&
    buffer.includes(Buffer.from('word/'))
  ) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (ext === '.doc' && buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    return 'application/msword';
  }
  return null;
}

export function cleanFileName(name: string): string {
  const base = path.basename(name.replace(/\\/g, '/'));
  const cleaned = base.replace(/[\u0000-\u001F\u007F<>:"/\\|?*]/g, '').trim();
  return (cleaned || 'file').slice(0, 140);
}

export interface FileRow {
  id: number;
  intern_id: number | null;
  storage_name: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  uploaded_by: string;
  uploaded_at: string;
}

export function toFileInfo(row: FileRow): FileInfo {
  return {
    id: row.id,
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    uploadedAt: row.uploaded_at,
    uploadedBy: row.uploaded_by,
  };
}

export class FileStore {
  readonly dir: string;
  constructor(dataDir: string) {
    this.dir = path.join(dataDir, 'uploads');
    fs.mkdirSync(this.dir, { recursive: true });
  }

  pathFor(storageName: string): string {
    // Storage names are generated here (uuid + known extension), never taken from a request.
    return path.join(this.dir, path.basename(storageName));
  }

  /** Checks the file type and writes the bytes to disk. Call `insert` afterwards inside the database change. */
  prepare(buffer: Buffer, originalName: string, kind: FileKind): { storageName: string; mimeType: string; name: string } {
    if (buffer.length === 0) throw badRequest('That file is empty.');
    const name = cleanFileName(originalName);
    const mimeType = detectMimeType(buffer, name);
    if (!mimeType || !ACCEPTED_MIME_TYPES[kind].includes(mimeType)) {
      throw badRequest(`This item accepts ${ACCEPT_DESCRIPTION[kind]} files only.`);
    }
    const storageName = `${randomUUID()}${EXTENSIONS[mimeType]}`;
    fs.writeFileSync(this.pathFor(storageName), buffer, { flag: 'wx' });
    return { storageName, mimeType, name };
  }

  insert(
    db: Db,
    internId: number | null,
    file: { storageName: string; mimeType: string; name: string; size: number },
    uploadedBy: string,
  ): number {
    return run(
      db,
      `INSERT INTO files (intern_id, storage_name, original_name, mime_type, size_bytes, uploaded_by, uploaded_at)
       VALUES (:intern, :storage, :name, :mime, :size, :by, :at)`,
      {
        intern: internId,
        storage: file.storageName,
        name: file.name,
        mime: file.mimeType,
        size: file.size,
        by: uploadedBy,
        at: nowIso(),
      },
    ).lastInsertRowid;
  }

  /** Removes a file row and its bytes. */
  remove(db: Db, fileId: number): void {
    const row = one<FileRow>(db, 'SELECT * FROM files WHERE id = :id', { id: fileId });
    if (!row) return;
    run(db, 'DELETE FROM files WHERE id = :id', { id: fileId });
    this.unlink(row.storage_name);
  }

  unlink(storageName: string): void {
    try {
      fs.unlinkSync(this.pathFor(storageName));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(error);
    }
  }

  get(db: Db, fileId: number): FileRow | undefined {
    return one<FileRow>(db, 'SELECT * FROM files WHERE id = :id', { id: fileId });
  }
}
