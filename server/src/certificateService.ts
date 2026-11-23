import fs from 'node:fs';
import {
  type CertificateKind,
  type CertificateSignatory,
  type CertificateStatus,
  type CertificateSummary,
  certificateKindInfo,
  certificateTexts,
  certificateValues,
  formatFullName,
  isIsoDate,
  isOneOffSignatoryKey,
  monthYear,
  normalizeEmployeeId,
  plainText,
  printedSignatories,
  resolveSignatories,
  todayIso,
  unresolvedPlaceholders,
} from '@apg/shared';
import { storeIssuedDocument } from './actions.ts';
import type { AppContext } from './context.ts';
import { putInTrash } from './trash.ts';
import { type Db, all, nowIso, one, run, transaction } from './db/index.ts';
import { badRequest, notFound, str } from './http.ts';
import {
  type InternRow,
  getInternRow,
  getIssuedRow,
  getSettings,
  logActivity,
  rowToProfile,
  safeJson,
  safeJsonArray,
} from './records.ts';
import { type FileRow, toFileInfo } from './storage.ts';

export interface CertificateRow {
  id: number;
  intern_id: number | null;
  kind: CertificateKind;
  template_key: string;
  issue_date: string;
  award_period: string;
  award_title: string;
  recipient_name: string;
  /** Only for someone outside the intern list; interns' IDs come from their profile. */
  employee_id: string;
  signatories: string;
  overrides: string;
  print_signatures: number;
  file_id: number | null;
  issued_at: string | null;
  created_at: string;
  updated_at: string;
}

const MAX_FIELD_TEXT = 900;

function fileById(db: Db, id: number | null | undefined): FileRow | undefined {
  return id ? one<FileRow>(db, 'SELECT * FROM files WHERE id = :id', { id }) : undefined;
}

export function toSummary(db: Db, row: CertificateRow, internName: string | null): CertificateSummary {
  let status: CertificateStatus = 'draft';
  let file: FileRow | undefined;
  if (row.kind === 'completion' && row.intern_id) {
    // The Certificate of Completion in the record may be the editor's PDF or an uploaded signed copy.
    const issued = getIssuedRow(db, row.intern_id, 'coc');
    if (issued) {
      status = issued.source === 'generated' ? 'saved' : 'uploaded';
      file = fileById(db, issued.file_id);
    }
  } else if (row.file_id) {
    file = fileById(db, row.file_id);
    if (file) status = 'saved';
  }
  return {
    id: row.id,
    internId: row.intern_id,
    internName: internName ?? row.recipient_name,
    kind: row.kind,
    templateKey: row.template_key,
    awardPeriod: row.award_period,
    awardTitle: row.award_title,
    issueDate: row.issue_date,
    status,
    file: file ? toFileInfo(file) : null,
    editedFields: Object.keys(safeJson(row.overrides)).length,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function internName(row: Pick<InternRow, 'first_name' | 'middle_name' | 'last_name' | 'suffix'>): string {
  return formatFullName({ firstName: row.first_name, middleName: row.middle_name, lastName: row.last_name, suffix: row.suffix });
}

export function listCertificates(db: Db, internId?: number): CertificateSummary[] {
  const rows = all<CertificateRow & { first_name: string | null; middle_name: string; last_name: string; suffix: string }>(
    db,
    `SELECT c.*, i.first_name, i.middle_name, i.last_name, i.suffix
       FROM certificate_docs c LEFT JOIN interns i ON i.id = c.intern_id
      ${internId ? 'WHERE c.intern_id = :intern' : ''}
      ORDER BY c.updated_at DESC`,
    internId ? { intern: internId } : {},
  );
  return rows.map((row) => toSummary(db, row, row.first_name === null ? null : internName(row as typeof row & { first_name: string })));
}

export function getCertificateRow(db: Db, id: number): CertificateRow {
  const row = one<CertificateRow>(db, 'SELECT * FROM certificate_docs WHERE id = :id', { id });
  if (!row) throw notFound('That certificate no longer exists.');
  return row;
}

export function summaryFor(db: Db, row: CertificateRow): CertificateSummary {
  return toSummary(db, row, row.intern_id ? internName(getInternRow(db, row.intern_id)) : null);
}

export interface NewCertificate {
  internId: number | null;
  kind: CertificateKind;
  templateKey?: string;
  awardPeriod?: string;
  awardTitle?: string;
  recipientName?: string;
}

/**
 * Starts a certificate. The Certificate of Completion is one per intern, so asking again returns the one already
 * there.
 */
export function createCertificate(ctx: AppContext, input: NewCertificate, actor: string): CertificateRow {
  const info = certificateKindInfo(input.kind);
  if (!input.internId && !info.freeHand) throw badRequest('Choose an intern.', 'internId');
  const intern = input.internId ? getInternRow(ctx.db, input.internId) : null;
  if (input.kind === 'completion' && intern) {
    const existing = one<CertificateRow>(
      ctx.db,
      "SELECT * FROM certificate_docs WHERE intern_id = :id AND kind = 'completion'",
      { id: intern.id },
    );
    if (existing) return existing;
  }
  if (intern?.archived_at && input.kind !== 'completion') {
    throw badRequest('This intern is archived. Restore the record first.');
  }
  const recipientName = intern ? '' : str(input.recipientName, 120);
  if (info.freeHand && !intern && !recipientName) throw badRequest('Choose an intern or type the name to print.', 'recipientName');
  const templateKey =
    input.templateKey && ctx.templates.has(input.templateKey) && ctx.templates.template(input.templateKey).kind === input.kind
      ? input.templateKey
      : ctx.templates.keyFor(input.kind)!;
  const today = todayIso();
  const awardPeriod = info.award && !info.freeHand ? (str(input.awardPeriod, 80) || monthYear(today)) : str(input.awardPeriod, 80);
  const awardTitle = info.freeHand ? str(input.awardTitle, 120) : '';
  if (info.freeHand && !awardTitle) throw badRequest('Type the award or event, for example "Mr. Valentine".', 'awardTitle');

  const id = transaction(ctx.db, () =>
    run(
      ctx.db,
      `INSERT INTO certificate_docs (intern_id, kind, template_key, issue_date, award_period, award_title, recipient_name,
                                     created_at, updated_at)
       VALUES (:intern, :kind, :template, :date, :period, :title, :recipient, :now, :now)`,
      {
        intern: intern?.id ?? null,
        kind: input.kind,
        template: templateKey,
        date: today,
        period: awardPeriod,
        title: awardTitle,
        recipient: recipientName,
        now: nowIso(),
      },
    ).lastInsertRowid,
  );
  const label = info.freeHand ? `"${awardTitle}" certificate` : info.label;
  if (intern) logActivity(ctx.db, intern.id, actor, `Started the ${label}${awardPeriod ? ` (${awardPeriod})` : ''}`);
  return getCertificateRow(ctx.db, id);
}

/** Fields that belong to the person, so a copy for someone else does not carry them over. */
const PERSONAL_FIELDS = new Set(['recipientName', 'employeeId']);

/**
 * Starts a new certificate from an existing one: same type, layout, text edits and signatories, for another intern or
 * person (or the next event). The name and ID come from the new recipient.
 */
export function copyCertificate(ctx: AppContext, sourceId: number, input: Omit<NewCertificate, 'kind' | 'templateKey'>, actor: string): CertificateRow {
  const source = getCertificateRow(ctx.db, sourceId);
  if (source.kind === 'completion' && input.internId) {
    const existing = one<{ id: number }>(ctx.db, "SELECT id FROM certificate_docs WHERE intern_id = :id AND kind = 'completion'", {
      id: input.internId,
    });
    if (existing) {
      throw badRequest('That intern already has a Certificate of Completion. Open it from their record instead.', 'internId');
    }
  }
  const row = createCertificate(
    ctx,
    {
      ...input,
      kind: source.kind,
      templateKey: source.template_key,
      awardTitle: input.awardTitle || source.award_title,
    },
    actor,
  );
  const overrides = Object.fromEntries(Object.entries(safeJson(source.overrides)).filter(([key]) => !PERSONAL_FIELDS.has(key)));
  run(
    ctx.db,
    'UPDATE certificate_docs SET overrides = :overrides, signatories = :signatories, print_signatures = :print, updated_at = :now WHERE id = :id',
    { id: row.id, overrides: JSON.stringify(overrides), signatories: source.signatories, print: source.print_signatures, now: nowIso() },
  );
  const info = certificateKindInfo(source.kind);
  const what = info.freeHand ? `"${source.award_title}" certificate` : info.label;
  logActivity(ctx.db, row.intern_id, actor, `Started the ${what} as a copy of ${source.intern_id ? 'another intern' : source.recipient_name || 'another'}'s`);
  return getCertificateRow(ctx.db, row.id);
}

export interface DraftInput {
  issueDate: string;
  awardPeriod: string;
  awardTitle: string;
  recipientName: string;
  employeeId: string;
  overrides: Record<string, string>;
  signatories: CertificateSignatory[];
  printSignatures: boolean;
}

/** Checks the editor's draft: dates, the free-hand details, text edits for the template's own fields, signatories. */
export function parseDraft(ctx: AppContext, row: CertificateRow, body: unknown): DraftInput {
  const input = (body ?? {}) as Record<string, unknown>;
  if (!isIsoDate(input.issueDate)) throw badRequest('Choose the issue date.', 'issueDate');
  const templateKey = ctx.templates.resolve(row.template_key, row.kind);
  const fieldKeys = new Set(ctx.templates.template(templateKey).fields.map((field) => field.key));
  const overrides: Record<string, string> = {};
  if (input.overrides !== undefined) {
    if (!input.overrides || typeof input.overrides !== 'object' || Array.isArray(input.overrides)) {
      throw badRequest('The certificate text was not sent correctly.');
    }
    for (const [key, value] of Object.entries(input.overrides as Record<string, unknown>)) {
      if (!fieldKeys.has(key)) continue;
      if (typeof value !== 'string') throw badRequest('The certificate text was not sent correctly.');
      if (value.length > MAX_FIELD_TEXT) throw badRequest('That text is too long for the certificate.', key);
      overrides[key] = value.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '');
    }
  }
  const presets = getSettings(ctx.db).signatories;
  let signatories: CertificateSignatory[] = safeJsonArray(row.signatories) as CertificateSignatory[];
  if (Array.isArray(input.signatories)) {
    signatories = (input.signatories as unknown[])
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .filter((item) => presets.some((preset) => preset.key === item.key) || isOneOffSignatoryKey(String(item.key)))
      .map((item) => ({
        key: String(item.key),
        include: item.include === true,
        name: str(item.name, 80),
        role: str(item.role, 80),
      }))
      // Someone added for this certificate only has nothing to fall back on, so they need a name.
      .filter((item) => !isOneOffSignatoryKey(item.key) || item.name);
    if (signatories.filter((item) => item.include).length > 4) throw badRequest('A certificate fits up to four signatories.');
  }
  const pick = (key: string, current: string, max: number) => (typeof input[key] === 'string' ? str(input[key], max) : current);
  return {
    issueDate: input.issueDate,
    awardPeriod: pick('awardPeriod', row.award_period, 80),
    awardTitle: pick('awardTitle', row.award_title, 120),
    recipientName: row.intern_id ? '' : pick('recipientName', row.recipient_name, 120),
    employeeId: row.intern_id ? '' : normalizeEmployeeId(pick('employeeId', row.employee_id, 30)),
    overrides,
    signatories,
    printSignatures: typeof input.printSignatures === 'boolean' ? input.printSignatures : row.print_signatures === 1,
  };
}

export function saveDraft(db: Db, id: number, draft: DraftInput): void {
  run(
    db,
    `UPDATE certificate_docs
        SET issue_date = :date, award_period = :period, award_title = :title, recipient_name = :recipient,
            employee_id = :employee, overrides = :overrides, signatories = :signatories, print_signatures = :printSignatures,
            updated_at = :now
      WHERE id = :id`,
    {
      id,
      date: draft.issueDate,
      period: draft.awardPeriod,
      title: draft.awardTitle,
      recipient: draft.recipientName,
      employee: draft.employeeId,
      overrides: JSON.stringify(draft.overrides),
      signatories: JSON.stringify(draft.signatories),
      printSignatures: draft.printSignatures ? 1 : 0,
      now: nowIso(),
    },
  );
}

/** The certificate's signatory list, with Settings and the template's suggestions filled in. */
export function certificateSignatories(ctx: AppContext, row: CertificateRow, templateKey: string): CertificateSignatory[] {
  const presets = getSettings(ctx.db).signatories;
  const saved = safeJsonArray(row.signatories) as CertificateSignatory[];
  return resolveSignatories(presets, saved.length ? saved : null, ctx.templates.template(templateKey).defaultSignatories);
}

/** Everything that prints: each field's final text and the signatories. */
export function certificateFinalTexts(ctx: AppContext, row: CertificateRow) {
  const profile = row.intern_id ? rowToProfile(getInternRow(ctx.db, row.intern_id)) : null;
  const templateKey = ctx.templates.resolve(row.template_key, row.kind);
  const settings = getSettings(ctx.db);
  const values = certificateValues(profile, settings, {
    issueDate: row.issue_date,
    awardPeriod: row.award_period,
    awardTitle: row.award_title,
    recipientName: row.recipient_name,
    employeeId: row.employee_id,
  });
  const printed = printedSignatories(settings.signatories, certificateSignatories(ctx, row, templateKey));
  // Signature pictures print only when this certificate asks for them, and only for people who have one.
  const pictures = new Map<string, { bytes: Buffer; type: 'png' | 'jpg' }>();
  if (row.print_signatures === 1) {
    for (const item of printed) {
      const file = item.signatureId ? ctx.files.get(ctx.db, item.signatureId) : undefined;
      if (!file) continue;
      try {
        pictures.set(item.key, { bytes: fs.readFileSync(ctx.files.pathFor(file.storage_name)), type: file.mime_type === 'image/png' ? 'png' : 'jpg' });
      } catch {
        // A missing picture file just prints without it.
      }
    }
  }
  const signatories = printed.map((item) => ({ key: item.key, name: item.name, role: item.role, image: pictures.has(item.key) }));
  return {
    templateKey,
    name: values.fullName || 'Certificate',
    texts: certificateTexts(ctx.templates.template(templateKey), values, safeJson(row.overrides)),
    signatories,
    pictures,
  };
}

export function certificateFileName(row: CertificateRow, name: string, draft = false): string {
  const info = certificateKindInfo(row.kind);
  const label = info.freeHand ? row.award_title || 'Certificate' : info.label;
  const period = row.award_period && !info.freeHand ? ` (${row.award_period})` : '';
  return `${plainText(label).replace(/[\\/:*?"<>|]/g, '')} - ${name}${period}${draft ? ' - draft' : ''}.pdf`;
}

export async function renderCertificate(ctx: AppContext, row: CertificateRow, draft = false) {
  const { templateKey, name, texts, signatories, pictures } = certificateFinalTexts(ctx, row);
  const fileName = certificateFileName(row, name, draft);
  const pdf = await ctx.templates.renderPdf(templateKey, texts, signatories, fileName.replace(/\.pdf$/, ''), pictures);
  return { pdf, fileName, texts, signatories };
}

/** Saves the certificate's PDF (to the intern's record when there is one), replacing the one saved before. */
export async function issueCertificate(ctx: AppContext, id: number, actor: string): Promise<void> {
  const row = getCertificateRow(ctx.db, id);
  const { pdf, fileName, texts, signatories } = await renderCertificate(ctx, row);
  const missing = unresolvedPlaceholders(texts);
  if (missing.length) {
    throw badRequest(`Fill in ${missing.join(', ').toLowerCase()} before saving. Edit the profile, Settings or the text.`);
  }
  if (signatories.some((item) => !item.name)) {
    throw badRequest('A ticked signatory has no name. Type it in, or add it in Settings.');
  }
  const incoming = { buffer: Buffer.from(pdf), originalname: fileName, size: pdf.byteLength };
  if (row.kind === 'completion' && row.intern_id) {
    // The Certificate of Completion lives in the record's company-issued documents.
    storeIssuedDocument(ctx, row.intern_id, 'coc', incoming, actor, 'generated');
    const issued = getIssuedRow(ctx.db, row.intern_id, 'coc')!;
    run(ctx.db, 'UPDATE certificate_docs SET file_id = :file, issued_at = :now, updated_at = :now WHERE id = :id', {
      file: issued.file_id,
      now: nowIso(),
      id,
    });
    return;
  }
  const prepared = ctx.files.prepare(incoming.buffer, incoming.originalname, 'scan');
  let replaced: FileRow | undefined;
  try {
    transaction(ctx.db, () => {
      const fileId = ctx.files.insert(ctx.db, row.intern_id, { ...prepared, size: incoming.size }, actor);
      replaced = fileById(ctx.db, row.file_id);
      run(ctx.db, 'UPDATE certificate_docs SET file_id = :file, issued_at = :now, updated_at = :now WHERE id = :id', {
        file: fileId,
        now: nowIso(),
        id,
      });
      if (replaced) run(ctx.db, 'DELETE FROM files WHERE id = :id', { id: replaced.id });
    });
  } catch (error) {
    ctx.files.unlink(prepared.storageName);
    throw error;
  }
  if (replaced) ctx.files.unlink(replaced.storage_name);
  if (row.intern_id) {
    const info = certificateKindInfo(row.kind);
    logActivity(ctx.db, row.intern_id, actor, `Issued the ${info.freeHand ? `"${row.award_title}"` : info.label} certificate`);
  }
}

/**
 * Deletes a certificate. Its saved PDF goes with it. For the Certificate of Completion only the editor draft goes:
 * the certificate in the record's company-issued documents stays until it is removed there.
 */
/** Deletes a certificate. It stays in the trash for a while so "Undo" can bring it back. Returns the undo id. */
export function deleteCertificate(ctx: AppContext, id: number, actor: string): number {
  const row = getCertificateRow(ctx.db, id);
  const file = row.kind === 'completion' ? undefined : fileById(ctx.db, row.file_id);
  const undoId = transaction(ctx.db, () => {
    run(ctx.db, 'DELETE FROM certificate_docs WHERE id = :id', { id });
    return putInTrash(ctx.db, { kind: 'certificate', internId: row.intern_id, fileId: file?.id ?? null, payload: { row }, actor });
  });
  const info = certificateKindInfo(row.kind);
  logActivity(
    ctx.db,
    row.intern_id,
    actor,
    `Deleted the ${info.freeHand ? `"${row.award_title}"` : info.label} certificate${row.intern_id ? '' : ` for ${row.recipient_name}`}`,
  );
  return undoId;
}
