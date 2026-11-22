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
  monthYear,
  plainText,
  printedSignatories,
  resolveSignatories,
  todayIso,
  unresolvedPlaceholders,
} from '@apg/shared';
import { storeIssuedDocument } from './actions.ts';
import type { AppContext } from './context.ts';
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
  takeCertificateNumber,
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
  certificate_no: string;
  signatories: string;
  overrides: string;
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
    certificateNo: row.certificate_no,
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
 * there. Every new certificate takes the next certificate number.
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
                                     certificate_no, created_at, updated_at)
       VALUES (:intern, :kind, :template, :date, :period, :title, :recipient, :number, :now, :now)`,
      {
        intern: intern?.id ?? null,
        kind: input.kind,
        template: templateKey,
        date: today,
        period: awardPeriod,
        title: awardTitle,
        recipient: recipientName,
        number: takeCertificateNumber(ctx.db, today.slice(0, 4)),
        now: nowIso(),
      },
    ).lastInsertRowid,
  );
  const label = info.freeHand ? `"${awardTitle}" certificate` : info.label;
  if (intern) logActivity(ctx.db, intern.id, actor, `Started the ${label}${awardPeriod ? ` (${awardPeriod})` : ''}`);
  return getCertificateRow(ctx.db, id);
}

export interface DraftInput {
  issueDate: string;
  awardPeriod: string;
  awardTitle: string;
  recipientName: string;
  certificateNo: string;
  overrides: Record<string, string>;
  signatories: CertificateSignatory[];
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
      .filter((item) => presets.some((preset) => preset.key === item.key))
      .map((item) => ({
        key: String(item.key),
        include: item.include === true,
        name: str(item.name, 80),
        role: str(item.role, 80),
      }));
    if (signatories.filter((item) => item.include).length > 4) throw badRequest('A certificate fits up to four signatories.');
  }
  const pick = (key: string, current: string, max: number) => (typeof input[key] === 'string' ? str(input[key], max) : current);
  return {
    issueDate: input.issueDate,
    awardPeriod: pick('awardPeriod', row.award_period, 80),
    awardTitle: pick('awardTitle', row.award_title, 120),
    recipientName: row.intern_id ? '' : pick('recipientName', row.recipient_name, 120),
    certificateNo: pick('certificateNo', row.certificate_no, 60),
    overrides,
    signatories,
  };
}

export function saveDraft(db: Db, id: number, draft: DraftInput): void {
  run(
    db,
    `UPDATE certificate_docs
        SET issue_date = :date, award_period = :period, award_title = :title, recipient_name = :recipient,
            certificate_no = :number, overrides = :overrides, signatories = :signatories, updated_at = :now
      WHERE id = :id`,
    {
      id,
      date: draft.issueDate,
      period: draft.awardPeriod,
      title: draft.awardTitle,
      recipient: draft.recipientName,
      number: draft.certificateNo,
      overrides: JSON.stringify(draft.overrides),
      signatories: JSON.stringify(draft.signatories),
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
    certificateNo: row.certificate_no,
    recipientName: row.recipient_name,
  });
  const signatories = printedSignatories(settings.signatories, certificateSignatories(ctx, row, templateKey));
  return {
    templateKey,
    name: values.fullName || 'Certificate',
    texts: certificateTexts(ctx.templates.template(templateKey), values, safeJson(row.overrides)),
    signatories,
  };
}

export function certificateFileName(row: CertificateRow, name: string, draft = false): string {
  const info = certificateKindInfo(row.kind);
  const label = info.freeHand ? row.award_title || 'Certificate' : info.label;
  const period = row.award_period && !info.freeHand ? ` (${row.award_period})` : '';
  return `${plainText(label).replace(/[\\/:*?"<>|]/g, '')} - ${name}${period}${draft ? ' - draft' : ''}.pdf`;
}

export async function renderCertificate(ctx: AppContext, row: CertificateRow, draft = false) {
  const { templateKey, name, texts, signatories } = certificateFinalTexts(ctx, row);
  const fileName = certificateFileName(row, name, draft);
  const pdf = await ctx.templates.renderPdf(templateKey, texts, signatories, fileName.replace(/\.pdf$/, ''));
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
    logActivity(ctx.db, row.intern_id, actor, `Saved the ${info.freeHand ? `"${row.award_title}"` : info.label} certificate`);
  }
}

/**
 * Deletes a certificate. Its saved PDF goes with it. For the Certificate of Completion only the editor draft goes:
 * the certificate in the record's company-issued documents stays until it is removed there.
 */
export function deleteCertificate(ctx: AppContext, id: number, actor: string): void {
  const row = getCertificateRow(ctx.db, id);
  const file = row.kind === 'completion' ? undefined : fileById(ctx.db, row.file_id);
  transaction(ctx.db, () => {
    run(ctx.db, 'DELETE FROM certificate_docs WHERE id = :id', { id });
    if (file) run(ctx.db, 'DELETE FROM files WHERE id = :id', { id: file.id });
  });
  if (file) ctx.files.unlink(file.storage_name);
  if (row.intern_id) {
    const info = certificateKindInfo(row.kind);
    logActivity(ctx.db, row.intern_id, actor, `Deleted the ${info.freeHand ? `"${row.award_title}"` : info.label} certificate`);
  }
}
