/**
 * One-time move of the certificates made before the split, from APG Onboard's database into APG Certify's.
 *
 *   npm run move-from-onboard -w certify               (Onboard's data in data/, Certify's in data/certify/)
 *   npm run move-from-onboard -w certify -- <path to Onboard's data folder>
 *
 * Copies every certificate (drafts and issued), the PDFs of issued awards and custom certificates, the company name
 * and address, the signatory list and the signature pictures. Onboard's database is only read: its old certificate
 * table stays as it is until the move is checked. Certificates of Completion keep their PDF on the intern's record
 * in Onboard, as before. Runs once: it stops if Certify already has certificates.
 */
import fs from 'node:fs';
import path from 'node:path';
import { type CertifyContext } from './context.ts';
import { type Db, all, loadSqlite, one, run, transaction } from './db/index.ts';
import { getSettings, saveSettings, safeJsonArray } from './records.ts';

interface OldFile {
  id: number;
  storage_name: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  uploaded_by: string;
  uploaded_at: string;
}

export interface MoveReport {
  certificates: number;
  files: number;
  signatures: number;
  skipped: string | null;
}

export function moveFromOnboard(ctx: Pick<CertifyContext, 'db' | 'files'>, onboardDataDir: string): MoveReport {
  const dbFile = path.join(onboardDataDir, 'app.db');
  if (!fs.existsSync(dbFile)) throw new Error(`APG Onboard's database was not found at ${dbFile}.`);
  const target = ctx.db;
  if (one<{ n: number }>(target, 'SELECT COUNT(*) AS n FROM certificates')!.n > 0) {
    return { certificates: 0, files: 0, signatures: 0, skipped: 'Certify already has certificates, so nothing was moved.' };
  }
  const { DatabaseSync } = loadSqlite();
  const source: Db = new DatabaseSync(dbFile);
  try {
    const hasTable = one(source, "SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'certificate_docs'");
    if (!hasTable) return { certificates: 0, files: 0, signatures: 0, skipped: 'Onboard has no certificates to move.' };
    const oldUploads = path.join(onboardDataDir, 'uploads');
    const written: string[] = [];
    /** Copies one stored file's bytes and row; returns its id here (null when the file is gone). */
    const copyFile = (fileId: number | null): number | null => {
      if (!fileId) return null;
      const file = one<OldFile>(source, 'SELECT * FROM files WHERE id = :id', { id: fileId });
      if (!file) return null;
      let bytes: Buffer;
      try {
        bytes = fs.readFileSync(path.join(oldUploads, path.basename(file.storage_name)));
      } catch {
        return null;
      }
      const prepared = ctx.files.prepare(bytes, file.original_name, file.mime_type === 'application/pdf' ? 'pdf' : 'picture');
      written.push(prepared.storageName);
      return ctx.files.insert(target, prepared, file.uploaded_by, file.uploaded_at);
    };

    try {
      return transaction(target, () => {
        let files = 0;
        let signatures = 0;
        // Settings: company details and the signatory list, with each signature picture copied over.
        const oldSettings = new Map(all<{ key: string; value: string }>(source, 'SELECT key, value FROM settings').map((row) => [row.key, row.value]));
        for (const key of ['companyName', 'companyAddress'] as const) {
          const value = oldSettings.get(key);
          if (value) saveSettings(target, { [key]: value });
        }
        if (oldSettings.has('signatories')) {
          const list = (safeJsonArray(oldSettings.get('signatories')!) as Record<string, unknown>[]).map((item) => {
            const signatureId = typeof item.signatureId === 'number' ? copyFile(item.signatureId) : null;
            if (signatureId) signatures += 1;
            return { ...item, signatureId };
          });
          run(target, "INSERT INTO settings (key, value) VALUES ('signatories', :value) ON CONFLICT (key) DO UPDATE SET value = excluded.value", {
            value: JSON.stringify(list),
          });
          getSettings(target); // checks the list reads back
        }
        // Certificates, with the same ids. Completion PDFs stay on the record in Onboard (its Documents tab).
        const rows = all<Record<string, string | number | null>>(source, 'SELECT * FROM certificate_docs ORDER BY id');
        for (const row of rows) {
          const fileId = row.kind === 'completion' ? null : copyFile(row.file_id as number | null);
          if (fileId) files += 1;
          run(
            target,
            `INSERT INTO certificates (id, intern_id, kind, template_key, issue_date, award_period, award_title, recipient_name,
                                       employee_id, signatories, overrides, print_signatures, file_id, issued_at, created_at,
                                       updated_at)
             VALUES (:id, :intern_id, :kind, :template_key, :issue_date, :award_period, :award_title, :recipient_name,
                     :employee_id, :signatories, :overrides, :print_signatures, :file, :issued_at, :created_at, :updated_at)`,
            {
              id: row.id,
              intern_id: row.intern_id,
              kind: row.kind,
              template_key: row.template_key,
              issue_date: row.issue_date,
              award_period: row.award_period ?? '',
              award_title: row.award_title ?? '',
              recipient_name: row.recipient_name ?? '',
              employee_id: row.employee_id ?? '',
              signatories: row.signatories ?? '[]',
              overrides: row.overrides ?? '{}',
              print_signatures: row.print_signatures ?? 0,
              file: fileId,
              issued_at: row.kind === 'completion' ? row.issued_at : fileId ? row.issued_at : null,
              created_at: row.created_at,
              updated_at: row.updated_at,
            },
          );
        }
        run(target, 'INSERT INTO activity (intern_id, actor, action, created_at) VALUES (NULL, :actor, :action, :now)', {
          actor: 'System (move from Onboard)',
          action: `Moved ${rows.length} certificates and ${files + signatures} files from APG Onboard`,
          now: new Date().toISOString(),
        });
        return { certificates: rows.length, files, signatures, skipped: null };
      });
    } catch (error) {
      for (const name of written) ctx.files.unlink(name);
      throw error;
    }
  } finally {
    source.close();
  }
}

// Run from the command line.
if (process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join('src', 'moveFromOnboard.ts'))) {
  const { loadConfig, ROOT_DIR } = await import('./config.ts');
  const { openDatabase } = await import('./db/index.ts');
  const { FileStore } = await import('./storage.ts');
  const config = loadConfig();
  const onboardDir = path.resolve(process.argv[2] ?? process.env.APG_DATA_DIR ?? path.join(ROOT_DIR, 'data'));
  const db = openDatabase(path.join(config.dataDir, 'certify.db'));
  try {
    const report = moveFromOnboard({ db, files: new FileStore(config.dataDir) }, onboardDir);
    if (report.skipped) console.log(report.skipped);
    else
      console.log(
        `Moved ${report.certificates} certificates, ${report.files} issued PDFs and ${report.signatures} signature pictures into ${config.dataDir}.`,
      );
  } finally {
    db.close();
  }
}
