import multer from 'multer';
import { MAX_UPLOAD_BYTES } from '@apg/shared';
import type { CertificateTemplates } from './certificates.ts';
import type { ServerConfig } from './config.ts';
import type { Db } from './db/index.ts';
import type { FileStore } from './storage.ts';

export interface AppContext {
  db: Db;
  files: FileStore;
  templates: CertificateTemplates;
  config: ServerConfig;
}

/** One file per request, held in memory until its type is checked, then written to data/uploads. */
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5, fieldSize: 1024 },
  // Keeps names like "Peñaflor CV.pdf" intact (multer 2 supports this; its type definitions do not list it yet).
  defParamCharset: 'utf8',
} as multer.Options);

export const INTERN_ACTOR = 'Intern (submission link)';
