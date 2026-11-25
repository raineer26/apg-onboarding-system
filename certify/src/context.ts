import multer from 'multer';
import type { CertifyConfig } from './config.ts';
import type { Db } from './db/index.ts';
import type { OnboardClient } from './onboard.ts';
import type { FileStore } from './storage.ts';
import type { CertificateTemplates } from './templates.ts';

export interface CertifyContext {
  db: Db;
  files: FileStore;
  templates: CertificateTemplates;
  onboard: OnboardClient;
  config: CertifyConfig;
}

/** One picture per request (signature pictures), held in memory until its type is checked. */
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 5, fieldSize: 1024 },
  defParamCharset: 'utf8',
} as multer.Options);
