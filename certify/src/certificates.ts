import fs from 'node:fs';
import {
  type CertificateKind,
  type CertificateMember,
  type CertificateSignatory,
  type CertificateStatus,
  type CertificateSummary,
  type CertifyIntern,
  type CertifyInternDetail,
  type FileInfo,
  certificateKindInfo,
  certificateTexts,
  certificateValues,
  hasMembersField,
  isIsoDate,
  isMembersField,
  isOneOffSignatoryKey,
  monthYear,
  normalizeEmployeeId,
  plainText,
  printedSignatories,
  resolveSignatories,
  reviewsHoldMessage,
  tidyName,
  todayIso,
  unresolvedPlaceholders,
} from '@apg/shared';
import type { CertifyContext } from './context.ts';
import { type Db, all, nowIso, one, run, transaction } from './db/index.ts';
import { HttpError, badRequest, notFound, str } from './http.ts';
import { getSettings, logActivity, safeJson, safeJsonArray } from './records.ts';
import { type FileRow, toFileInfo } from './storage.ts';

export interface CertificateRow {
  id: number;
  /** The intern's id in APG Onboard. */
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
  /** contentFingerprint() when it was last issued here; null for drafts and older certificates. */
  issued_content: string | null;
  /** The intern's name as printed when issued, kept for when the intern is later deleted in Onboard. */
  issued_name: string | null;
  created_at: string;
  updated_at: string;
}

const MAX_FIELD_TEXT = 900;
/** Shown for a certificate whose intern was deleted in Onboard. */
const GONE = 'Intern no longer in Onboard';

/** Where the screens open the Certificate of Completion kept on the intern's record in Onboard. */
export const completionFileUrl = (internId: number) => `/api/interns/${internId}/completion-file`;

function completionFile(intern: CertifyIntern): FileInfo | null {
  return intern.coc ? { ...intern.coc.file, url: completionFileUrl(intern.id) } : null;
}

// --- Group members -----------------------------------------------------------------------------------------------

export const MAX_MEMBERS = 40;

interface MemberRow {
  certificate_id: number;
  position: number;
  intern_id: number | null;
  name: string;
}

/**
 * What a certificate says, as stored: its design, dates, wording, signatories and members. Kept at issue time, so a
 * later edit (which the issued PDF does not have) can be told apart from changing something and changing it back.
 */
export function contentFingerprint(db: Db, row: CertificateRow): string {
  return JSON.stringify([
    row.template_key,
    row.issue_date,
    row.award_period,
    row.award_title,
    row.recipient_name,
    row.employee_id,
    row.overrides,
    row.signatories,
    row.print_signatures,
    memberRows(db, row.id).map((member) => [member.intern_id, member.name]),
  ]);
}

/** True when an issued certificate was edited since, so its PDF has the earlier text. */
export function changedSinceIssued(db: Db, row: CertificateRow): boolean {
  return row.issued_content !== null && row.issued_content !== contentFingerprint(db, row);
}

function memberRows(db: Db, certificateId?: number): MemberRow[] {
  return all<MemberRow>(
    db,
    `SELECT certificate_id, position, intern_id, name FROM certificate_members
      ${certificateId ? 'WHERE certificate_id = :id' : ''} ORDER BY certificate_id, position`,
    certificateId ? { id: certificateId } : {},
  );
}

/** Members as they print: an intern's current name from Onboard, or the name kept when they were added. */
function named(rows: MemberRow[], interns: Map<number, CertifyIntern> | null): CertificateMember[] {
  return rows.map((row) => ({ internId: row.intern_id, name: (row.intern_id ? interns?.get(row.intern_id)?.fullName : undefined) ?? row.name }));
}

/** A certificate's members, asking Onboard for interns' current names only when there are interns among them. */
export async function loadMembers(ctx: CertifyContext, certificateId: number, interns?: CertifyIntern[]): Promise<CertificateMember[]> {
  const rows = memberRows(ctx.db, certificateId);
  if (!rows.some((row) => row.intern_id)) return named(rows, null);
  const list = interns ?? (await ctx.onboard.interns().catch(() => [] as CertifyIntern[]));
  return named(rows, new Map(list.map((intern) => [intern.id, intern])));
}

/**
 * Checks a members list sent by the screens: interns by id, other people by name. Names lose extra spaces;
 * the same intern or name twice is kept once; empty rows are dropped.
 */
export function parseMembers(value: unknown): CertificateMember[] {
  if (!Array.isArray(value)) throw badRequest('The members were not sent correctly.');
  const members: CertificateMember[] = [];
  for (const item of value as unknown[]) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const internId = raw.internId === null || raw.internId === undefined || raw.internId === '' ? null : Number(raw.internId);
    if (internId !== null && (!Number.isInteger(internId) || internId <= 0)) throw badRequest('The members were not sent correctly.');
    const name = str(raw.name, 120).replace(/\s+/g, ' ');
    if (!internId && !name) continue;
    const same = members.some((member) => (internId ? member.internId === internId : !member.internId && member.name.toLowerCase() === name.toLowerCase()));
    if (!same) members.push({ internId, name });
  }
  if (members.length > MAX_MEMBERS) throw badRequest(`A certificate fits up to ${MAX_MEMBERS} members.`, 'members');
  return members;
}

export function saveMembers(db: Db, certificateId: number, members: CertificateMember[]): void {
  run(db, 'DELETE FROM certificate_members WHERE certificate_id = :id', { id: certificateId });
  members.forEach((member, position) => {
    run(db, 'INSERT INTO certificate_members (certificate_id, position, intern_id, name) VALUES (:id, :position, :intern, :name)', {
      id: certificateId,
      position,
      intern: member.internId,
      name: member.name,
    });
  });
}

/**
 * The list entry for a certificate. A Certificate of Completion's status and PDF are whatever is on the intern's
 * record in Onboard (issued from here, or a signed copy HR uploaded there).
 */
export function toSummary(ctx: CertifyContext, row: CertificateRow, intern: CertifyIntern | null, members: string[] = []): CertificateSummary {
  let status: CertificateStatus = 'draft';
  let file: FileInfo | null = null;
  if (row.kind === 'completion' && row.intern_id) {
    if (intern?.coc) {
      status = intern.coc.source === 'generated' ? 'saved' : 'uploaded';
      file = completionFile(intern);
    }
  } else if (row.file_id) {
    const stored = ctx.files.get(ctx.db, row.file_id);
    if (stored) {
      status = 'saved';
      file = toFileInfo(stored);
    }
  }
  return {
    id: row.id,
    internId: row.intern_id,
    internName: row.intern_id ? (intern?.fullName ?? row.issued_name ?? GONE) : row.recipient_name,
    kind: row.kind,
    templateKey: row.template_key,
    awardPeriod: row.award_period,
    awardTitle: row.award_title,
    issueDate: row.issue_date,
    status,
    file,
    members,
    changedSinceIssued: status !== 'draft' && changedSinceIssued(ctx.db, row),
    editedFields: Object.keys(safeJson(row.overrides)).length,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Every certificate (or one intern's), newest first, with names and statuses from Onboard. */
export async function listCertificates(ctx: CertifyContext, interns?: CertifyIntern[]): Promise<CertificateSummary[]> {
  const rows = all<CertificateRow>(ctx.db, 'SELECT * FROM certificates ORDER BY updated_at DESC');
  const byId = new Map((interns ?? (await ctx.onboard.interns())).map((intern) => [intern.id, intern]));
  const members = new Map<number, MemberRow[]>();
  for (const member of memberRows(ctx.db)) members.set(member.certificate_id, [...(members.get(member.certificate_id) ?? []), member]);
  // Certificates issued before names were kept: keep the intern's name now, while Onboard still has them.
  for (const row of rows) {
    const intern = row.intern_id ? byId.get(row.intern_id) : undefined;
    if (row.issued_at && !row.issued_name && intern) {
      run(ctx.db, 'UPDATE certificates SET issued_name = :name WHERE id = :id', { name: intern.fullName, id: row.id });
      row.issued_name = intern.fullName;
    }
  }
  return rows.map((row) =>
    toSummary(ctx, row, row.intern_id ? (byId.get(row.intern_id) ?? null) : null, named(members.get(row.id) ?? [], byId).map((member) => member.name)),
  );
}

export function getCertificateRow(db: Db, id: number): CertificateRow {
  const row = one<CertificateRow>(db, 'SELECT * FROM certificates WHERE id = :id', { id });
  if (!row) throw notFound('That certificate no longer exists.');
  return row;
}

/** The intern from Onboard, or null when they were deleted there. */
export async function internDetail(ctx: CertifyContext, internId: number | null): Promise<CertifyInternDetail | null> {
  if (!internId) return null;
  try {
    return await ctx.onboard.intern(internId);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}

export async function summaryFor(ctx: CertifyContext, row: CertificateRow, detail?: CertifyInternDetail | null): Promise<CertificateSummary> {
  const found = detail === undefined ? await internDetail(ctx, row.intern_id) : detail;
  const members = await loadMembers(ctx, row.id);
  return toSummary(ctx, row, found?.intern ?? null, members.map((member) => member.name));
}

export interface NewCertificate {
  internId: number | null;
  kind: CertificateKind;
  templateKey?: string;
  awardPeriod?: string;
  awardTitle?: string;
  recipientName?: string;
  /** Group designs: the members, interns by id or anyone by name. */
  members?: CertificateMember[];
}

function labelOf(row: Pick<CertificateRow, 'kind' | 'award_title'>): string {
  const info = certificateKindInfo(row.kind);
  return info.freeHand ? `"${row.award_title}" certificate` : info.label;
}

/**
 * Starts a certificate. The Certificate of Completion is one per intern, so asking again returns the one already
 * there.
 */
export async function createCertificate(ctx: CertifyContext, input: NewCertificate, actor: string): Promise<CertificateRow> {
  const info = certificateKindInfo(input.kind);
  if (!input.internId && !info.freeHand) throw badRequest('Choose an intern.', 'internId');
  const detail = input.internId ? await internDetail(ctx, input.internId) : null;
  if (input.internId && !detail) throw badRequest('That intern is no longer in APG Onboard.', 'internId');
  const intern = detail?.intern ?? null;
  if (input.kind === 'completion' && intern) {
    const existing = one<CertificateRow>(ctx.db, "SELECT * FROM certificates WHERE intern_id = :id AND kind = 'completion'", { id: intern.id });
    if (existing) return existing;
  }
  if (intern?.archived && input.kind !== 'completion') throw badRequest('This intern is archived in Onboard. Restore the record first.');
  const templateKey =
    input.templateKey && ctx.templates.has(input.templateKey) && ctx.templates.template(input.templateKey).kind === input.kind
      ? input.templateKey
      : ctx.templates.keyFor(input.kind)!;
  const group = hasMembersField(ctx.templates.template(templateKey));
  // Typed names are tidied (spaces, and capitals when typed all small; see tidyName).
  const recipientName = intern ? '' : tidyName(str(input.recipientName, 120), 'title');
  if (info.freeHand && !intern && !recipientName) {
    throw badRequest(group ? 'Type the name of the group.' : 'Choose an intern or type the name to print.', 'recipientName');
  }
  let members: CertificateMember[] = [];
  if (group && input.members?.length) {
    const list = input.members.some((member) => member.internId) ? await ctx.onboard.interns() : [];
    members = input.members.map((member) => {
      if (!member.internId) return { internId: null, name: tidyName(member.name, 'person') };
      const found = list.find((item) => item.id === member.internId);
      if (!found) throw badRequest('One of the members is no longer in APG Onboard. Choose them again.', 'members');
      return { internId: found.id, name: found.fullName };
    });
  }
  const today = todayIso();
  const awardPeriod = info.award && !info.freeHand ? str(input.awardPeriod, 80) || monthYear(today) : str(input.awardPeriod, 80);
  const awardTitle = info.freeHand ? tidyName(str(input.awardTitle, 120), 'title') : '';
  if (info.freeHand && !awardTitle) throw badRequest('Type the award or event, for example "Mr. Valentine".', 'awardTitle');

  const id = transaction(ctx.db, () => {
    const newId = run(
      ctx.db,
      `INSERT INTO certificates (intern_id, kind, template_key, issue_date, award_period, award_title, recipient_name,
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
    ).lastInsertRowid;
    if (members.length) saveMembers(ctx.db, newId, parseMembers(members));
    return newId;
  });
  const who = intern ? intern.fullName : recipientName;
  logActivity(ctx.db, intern?.id ?? null, actor, `Started the ${labelOf({ kind: input.kind, award_title: awardTitle })} for ${who}${awardPeriod ? ` (${awardPeriod})` : ''}`);
  return getCertificateRow(ctx.db, id);
}

/** Fields that belong to the person, so a copy for someone else does not carry them over. */
const PERSONAL_FIELDS = new Set(['recipientName', 'employeeId']);

/**
 * Starts a new certificate from an existing one: same type, layout, text edits and signatories, for another intern or
 * person (or the next event). The name and ID come from the new recipient.
 */
export async function copyCertificate(
  ctx: CertifyContext,
  sourceId: number,
  input: Omit<NewCertificate, 'kind' | 'templateKey'>,
  actor: string,
): Promise<CertificateRow> {
  const source = getCertificateRow(ctx.db, sourceId);
  if (source.kind === 'completion' && input.internId) {
    const existing = one(ctx.db, "SELECT id FROM certificates WHERE intern_id = :id AND kind = 'completion'", { id: input.internId });
    if (existing) throw badRequest('That intern already has a Certificate of Completion. Open it from the list instead.', 'internId');
  }
  const row = await createCertificate(
    ctx,
    { ...input, kind: source.kind, templateKey: source.template_key, awardTitle: input.awardTitle || source.award_title },
    actor,
  );
  const overrides = Object.fromEntries(Object.entries(safeJson(source.overrides)).filter(([key]) => !PERSONAL_FIELDS.has(key)));
  run(
    ctx.db,
    'UPDATE certificates SET overrides = :overrides, signatories = :signatories, print_signatures = :print, updated_at = :now WHERE id = :id',
    { id: row.id, overrides: JSON.stringify(overrides), signatories: source.signatories, print: source.print_signatures, now: nowIso() },
  );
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
  /** Group designs: the new members list, when it was sent. */
  members?: CertificateMember[];
}

/** Checks the editor's draft: dates, the free-hand details, text edits for the template's own fields, signatories. */
export function parseDraft(ctx: CertifyContext, row: CertificateRow, body: unknown): DraftInput {
  const input = (body ?? {}) as Record<string, unknown>;
  if (!isIsoDate(input.issueDate)) throw badRequest('Choose the issue date.', 'issueDate');
  const templateKey = ctx.templates.resolve(row.template_key, row.kind);
  const template = ctx.templates.template(templateKey);
  // The members line always follows the members list, so it is not kept as typed text.
  const fieldKeys = new Set(template.fields.filter((field) => !isMembersField(field)).map((field) => field.key));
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
      .map((item) => ({ key: String(item.key), include: item.include === true, name: str(item.name, 80), role: str(item.role, 80) }))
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
    members: hasMembersField(template) && input.members !== undefined ? parseMembers(input.members) : undefined,
  };
}

export function saveDraft(db: Db, id: number, draft: DraftInput): void {
  run(
    db,
    `UPDATE certificates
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
  if (draft.members) saveMembers(db, id, draft.members);
}

/** Changes only the date given (the "Given this … day of …" line), leaving the rest of the draft as it is. */
export function setIssueDate(db: Db, id: number, issueDate: string): void {
  run(db, 'UPDATE certificates SET issue_date = :date, updated_at = :now WHERE id = :id', { id, date: issueDate, now: nowIso() });
}

/** The certificate's signatory list, with Settings and the template's suggestions filled in. */
export function certificateSignatories(ctx: CertifyContext, row: CertificateRow, templateKey: string): CertificateSignatory[] {
  const presets = getSettings(ctx.db).signatories;
  const saved = safeJsonArray(row.signatories) as CertificateSignatory[];
  return resolveSignatories(presets, saved.length ? saved : null, ctx.templates.template(templateKey).defaultSignatories);
}

/** Everything that prints: each field's final text and the signatories. */
export function certificateFinalTexts(ctx: CertifyContext, row: CertificateRow, detail: CertifyInternDetail | null, members: string[] = []) {
  const templateKey = ctx.templates.resolve(row.template_key, row.kind);
  const settings = getSettings(ctx.db);
  const values = certificateValues(detail?.profile ?? null, settings, {
    issueDate: row.issue_date,
    awardPeriod: row.award_period,
    awardTitle: row.award_title,
    recipientName: row.intern_id ? '' : row.recipient_name,
    employeeId: row.employee_id,
    members,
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

export async function renderCertificate(ctx: CertifyContext, row: CertificateRow, draft = false, detail?: CertifyInternDetail | null) {
  const intern = detail === undefined ? await internDetail(ctx, row.intern_id) : detail;
  const members = (await loadMembers(ctx, row.id)).map((member) => member.name);
  const { templateKey, name, texts, signatories, pictures } = certificateFinalTexts(ctx, row, intern, members);
  const fileName = certificateFileName(row, name, draft);
  const pdf = await ctx.templates.renderPdf(templateKey, texts, signatories, fileName.replace(/\.pdf$/, ''), pictures);
  return { pdf, fileName, texts, signatories, templateKey, name };
}

/**
 * Issues the certificate. A Certificate of Completion is filed on the intern's record in Onboard (its Documents tab);
 * other certificates are kept here, replacing the PDF issued before.
 */
export async function issueCertificate(ctx: CertifyContext, id: number, actor: string): Promise<void> {
  const row = getCertificateRow(ctx.db, id);
  const detail = await internDetail(ctx, row.intern_id);
  if (row.intern_id && !detail) throw badRequest('This intern is no longer in APG Onboard, so the certificate cannot be issued.');
  // A Certificate of Completion waits for the intern's Google reviews. Onboard keeps the rule and refuses the file too.
  if (row.kind === 'completion' && detail?.intern.reviewsHold) {
    throw badRequest(reviewsHoldMessage(detail.intern.reviewsHold, detail.profile.firstName));
  }
  const { pdf, fileName, texts, signatories, templateKey, name } = await renderCertificate(ctx, row, false, detail);
  const missing = unresolvedPlaceholders(texts);
  if (missing.length) {
    throw badRequest(`Fill in ${missing.join(', ').toLowerCase()} before saving. Edit the profile in Onboard, Settings or the text.`);
  }
  if (signatories.some((item) => !item.name)) throw badRequest('A ticked signatory has no name. Type it in, or add it in Settings.');
  // The same check the editor shows in red, made here too, so issuing from the list cannot print text off the page.
  const tooLong = ctx.templates.layout(templateKey, texts, signatories).fields.filter((field) => field.overflow);
  if (tooLong.length) {
    const labels = ctx.templates.template(templateKey).fields.filter((field) => tooLong.some((item) => item.key === field.key)).map((field) => field.label.toLowerCase());
    throw badRequest(`Some text is too long to fit on the certificate (${labels.join(', ') || 'a text box'}). Open it and shorten the text marked in red.`);
  }
  const content = contentFingerprint(ctx.db, row);

  if (row.kind === 'completion' && row.intern_id) {
    await ctx.onboard.fileCompletion(row.intern_id, pdf, fileName, actor);
    run(ctx.db, 'UPDATE certificates SET issued_at = :now, issued_content = :content, issued_name = :name, updated_at = :now WHERE id = :id', {
      now: nowIso(),
      content,
      name: detail?.intern.fullName ?? name,
      id,
    });
    logActivity(ctx.db, row.intern_id, actor, `Issued the Certificate of Completion for ${detail!.intern.fullName}`);
    return;
  }
  const prepared = ctx.files.prepare(Buffer.from(pdf), fileName, 'pdf');
  let replaced: FileRow | undefined;
  try {
    transaction(ctx.db, () => {
      const fileId = ctx.files.insert(ctx.db, prepared, actor);
      replaced = ctx.files.get(ctx.db, row.file_id);
      run(ctx.db, 'UPDATE certificates SET file_id = :file, issued_at = :now, issued_content = :content, issued_name = :name, updated_at = :now WHERE id = :id', {
        file: fileId,
        now: nowIso(),
        content,
        name: detail?.intern.fullName ?? name,
        id,
      });
      if (replaced) run(ctx.db, 'DELETE FROM files WHERE id = :id', { id: replaced.id });
    });
  } catch (error) {
    ctx.files.unlink(prepared.storageName);
    throw error;
  }
  if (replaced) ctx.files.unlink(replaced.storage_name);
  logActivity(ctx.db, row.intern_id, actor, `Issued the ${labelOf(row)} for ${detail?.intern.fullName ?? row.recipient_name}`);
}

/**
 * Deletes a certificate; it waits in the trash for a while so "Undo" can bring it back. Returns the undo id. For the
 * Certificate of Completion only the draft goes: the PDF on the intern's record in Onboard stays until it is removed
 * there.
 */
export function deleteCertificate(ctx: CertifyContext, id: number, actor: string): number {
  const row = getCertificateRow(ctx.db, id);
  const file = row.kind === 'completion' ? undefined : ctx.files.get(ctx.db, row.file_id);
  const members = memberRows(ctx.db, id);
  const undoId = transaction(ctx.db, () => {
    run(ctx.db, 'DELETE FROM certificates WHERE id = :id', { id });
    return run(ctx.db, 'INSERT INTO trash (file_id, payload, actor, created_at) VALUES (:file, :payload, :actor, :now)', {
      file: file?.id ?? null,
      payload: JSON.stringify({ row, members }),
      actor,
      now: nowIso(),
    }).lastInsertRowid;
  });
  logActivity(ctx.db, row.intern_id, actor, `Deleted the ${labelOf(row)}${row.intern_id ? '' : ` for ${row.recipient_name}`}`);
  return undoId;
}

/** How long a deleted certificate can still be brought back with "Undo". */
export const TRASH_MINUTES = 30;
const UNDO_TOO_LATE = 'This can no longer be undone.';

/** Puts a deleted certificate back. Returns its id. */
export function undoDelete(ctx: CertifyContext, trashId: number, actor: string): number {
  const item = one<{ id: number; payload: string; created_at: string }>(ctx.db, 'SELECT * FROM trash WHERE id = :id', { id: trashId });
  if (!item) throw notFound(UNDO_TOO_LATE);
  if (Date.parse(item.created_at) < Date.now() - TRASH_MINUTES * 60_000) throw new HttpError(410, UNDO_TOO_LATE);
  const { row, members = [] } = JSON.parse(item.payload) as { row: CertificateRow; members?: MemberRow[] };
  return transaction(ctx.db, () => {
    if (row.kind === 'completion' && row.intern_id) {
      const exists = one(ctx.db, "SELECT 1 AS x FROM certificates WHERE intern_id = :i AND kind = 'completion'", { i: row.intern_id });
      if (exists) throw new HttpError(409, 'A new Certificate of Completion was started since, so this one cannot be put back.');
    }
    const columns = Object.keys(row) as (keyof CertificateRow)[];
    const sameId = one(ctx.db, 'SELECT 1 AS x FROM certificates WHERE id = :id', { id: row.id });
    const insert = sameId ? columns.filter((column) => column !== 'id') : columns;
    const id = run(
      ctx.db,
      `INSERT INTO certificates (${insert.join(', ')}) VALUES (${insert.map((column) => `:${column}`).join(', ')})`,
      Object.fromEntries(insert.map((column) => [column, row[column]])),
    ).lastInsertRowid;
    saveMembers(ctx.db, id, members.map((member) => ({ internId: member.intern_id, name: member.name })));
    run(ctx.db, 'DELETE FROM trash WHERE id = :id', { id: trashId });
    logActivity(ctx.db, row.intern_id, actor, `Undid deleting the ${labelOf(row)}`);
    return id;
  });
}

/** Deletes for good whatever has been in the trash longer than the undo window. */
export function purgeTrash(ctx: CertifyContext, now = Date.now()): number {
  const cutoff = new Date(now - TRASH_MINUTES * 60_000).toISOString();
  const rows = all<{ id: number; file_id: number | null }>(ctx.db, 'SELECT id, file_id FROM trash WHERE created_at < :cutoff', { cutoff });
  for (const row of rows) {
    // Removing the file row also removes the trash row (ON DELETE CASCADE).
    if (row.file_id) ctx.files.remove(ctx.db, row.file_id);
    run(ctx.db, 'DELETE FROM trash WHERE id = :id', { id: row.id });
  }
  return rows.length;
}
