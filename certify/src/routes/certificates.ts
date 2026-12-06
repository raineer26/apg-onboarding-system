import fs from 'node:fs';
import { Router } from 'express';
import { PDFDocument } from 'pdf-lib';
import {
  type CertificateDraft,
  type CertificateEditorData,
  type CertificateKind,
  type CertificateMember,
  type CertificateSample,
  type CertificateSummary,
  type CertifyInternDetail,
  EMPTY_PROFILE,
  type InternProfile,
  certificateBundleName,
  certificateKindInfo,
  certificateTexts,
  certificateValues,
  formatDateShort,
  formatFullName,
  hasMembersField,
  isCertificateKind,
  isIsoDate,
  monthYear,
  printedSignatories,
  resolveSignatories,
  todayIso,
} from '@apg/shared';
import {
  type CertificateRow,
  certificateSignatories,
  changedSinceIssued,
  copyCertificate,
  createCertificate,
  deleteCertificate,
  getCertificateRow,
  internDetail,
  issueCertificate,
  listCertificates,
  loadMembers,
  parseDraft,
  parseMembers,
  renderCertificate,
  saveDraft,
  setIssueDate,
  summaryFor,
} from '../certificates.ts';
import type { CertifyContext } from '../context.ts';
import { badRequest, currentUser, handle, idParam, notFound, str } from '../http.ts';
import { one } from '../db/index.ts';
import { getSettings, logActivity, safeJson } from '../records.ts';
import { applySaved, deleteSaved, getSavedRow, listSaved, saveAsTemplate, templateOverrides } from '../savedTemplates.ts';
import { ZipWriter } from '../zip.ts';

/** A list of ids from a request (at most 200). */
function parseIds(value: unknown): number[] {
  const list = Array.isArray(value) ? value : [];
  const ids = [...new Set(list.map((item) => Number(item)).filter((item) => Number.isInteger(item) && item > 0))];
  if (ids.length > 200) throw badRequest('Choose at most 200 at a time.');
  return ids;
}

const MAX_FIELD_TEXT = 900;

function optionalInternId(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest('Choose an intern.', 'internId');
  return id;
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

/** A Content-Disposition value for a file name, with the UTF-8 form for names with accents (ñ, é). */
function disposition(name: string, inline = false): string {
  const ascii = name.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** A downloaded certificate: the file's bytes, its name and what it is (a PDF, or a picture for an uploaded signed copy). */
interface DownloadFile {
  data: Buffer;
  name: string;
  type: string;
}

/** The made-up person on the design previews. */
const SAMPLE_PROFILE: InternProfile = {
  ...EMPTY_PROFILE,
  firstName: 'Juan',
  middleName: 'Santos',
  lastName: 'Dela Cruz',
  gender: 'male',
  employeeId: 'APG-2026-000',
  school: 'Sample University',
  course: 'BS Information Technology',
  department: 'IT',
  requiredHours: 486,
  completedHours: 486,
  startDate: '2026-06-01',
  endDate: '2026-10-30',
};

export function certificateRoutes(ctx: CertifyContext): Router {
  const router = Router();
  const { db, templates } = ctx;

  function draftOf(row: CertificateRow, members: CertificateMember[]): CertificateDraft {
    const templateKey = templates.resolve(row.template_key, row.kind);
    return {
      templateKey,
      members,
      issueDate: row.issue_date,
      awardPeriod: row.award_period,
      awardTitle: row.award_title,
      recipientName: row.recipient_name,
      employeeId: row.employee_id,
      overrides: safeJson(row.overrides),
      signatories: certificateSignatories(ctx, row, templateKey),
      printSignatures: row.print_signatures === 1,
      updatedAt: row.updated_at,
    };
  }

  /**
   * The file a certificate is downloaded as, alone or with others: the issued PDF where there is one (for a Certificate
   * of Completion, the one filed on the intern's record in Onboard, which may be an uploaded signed copy), otherwise the
   * current draft, drawn now.
   */
  async function downloadFile(row: CertificateRow, summary: CertificateSummary): Promise<DownloadFile> {
    if (summary.file) {
      try {
        let data: Buffer | null = null;
        if (row.kind === 'completion' && row.intern_id) {
          data = Buffer.from(await (await ctx.onboard.completionFile(row.intern_id)).arrayBuffer());
        } else {
          const stored = ctx.files.get(db, summary.file.id);
          data = stored ? fs.readFileSync(ctx.files.pathFor(stored.storage_name)) : null;
        }
        if (data) {
          const type = summary.file.mimeType || 'application/pdf';
          const name = summary.file.originalName;
          const withExt = type === 'application/pdf' && !name.toLowerCase().endsWith('.pdf') ? `${name}.pdf` : name;
          return { data, name: withExt, type };
        }
      } catch {
        // Not reachable just now: the draft is drawn instead.
      }
    }
    const rendered = await renderCertificate(ctx, row, summary.status === 'draft');
    return { data: Buffer.from(rendered.pdf), name: rendered.fileName, type: 'application/pdf' };
  }

  /** The certificates in ?ids=, in the order given, each with its list summary. */
  async function chosen(query: unknown): Promise<{ row: CertificateRow; summary: CertificateSummary }[]> {
    const ids = parseIds(String(query ?? '').split(','));
    if (!ids.length) throw badRequest('Choose at least one certificate.');
    const rows = ids.map((id) => getCertificateRow(db, id));
    const summaries = new Map((await listCertificates(ctx)).map((item) => [item.id, item]));
    return rows.map((row) => ({ row, summary: summaries.get(row.id)! }));
  }

  async function editorData(row: CertificateRow): Promise<CertificateEditorData> {
    const detail: CertifyInternDetail | null = await internDetail(ctx, row.intern_id);
    const settings = getSettings(db);
    const draft = draftOf(row, await loadMembers(ctx, row.id));
    return {
      certificate: await summaryFor(ctx, row, detail),
      template: templates.info(draft.templateKey),
      draft,
      profile: detail?.profile ?? null,
      settings: { companyName: settings.companyName, companyAddress: settings.companyAddress },
      signatoryPresets: settings.signatories,
      recipientName: detail ? formatFullName(detail.profile) : row.recipient_name,
      // Only a first Certificate of Completion waits: an issued one can be changed and issued again.
      reviewsHold: row.kind === 'completion' ? (detail?.intern.reviewsHold ?? null) : null,
    };
  }

  router.get(
    '/certificates',
    handle(async (req, res) => {
      const kind = req.query.kind;
      const list = await listCertificates(ctx);
      res.json(isCertificateKind(kind) ? list.filter((item) => item.kind === kind) : list);
    }),
  );

  router.get(
    '/certificate-templates',
    handle((req, res) => {
      const kind = req.query.kind;
      res.json(templates.choices(isCertificateKind(kind) ? kind : undefined));
    }),
  );

  router.post(
    '/certificates',
    handle(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      // Starting from a saved template: its design and type, then its wording and signatories.
      const saved = body.savedTemplateId === undefined || body.savedTemplateId === null ? null : getSavedRow(db, Number(body.savedTemplateId));
      const kind = saved ? saved.kind : body.kind;
      if (!isCertificateKind(kind)) throw badRequest('Choose a certificate type.', 'kind');
      const internId = optionalInternId(body.internId);
      // A Certificate of Completion the intern already has opens as it is; a saved template never overwrites it.
      const existing = kind === 'completion' && internId ? one<{ id: number }>(db, "SELECT id FROM certificates WHERE intern_id = :id AND kind = 'completion'", { id: internId }) : undefined;
      const row = await createCertificate(
        ctx,
        {
          internId,
          kind,
          templateKey: saved ? saved.template_key : text(body.templateKey),
          awardPeriod: text(body.awardPeriod),
          awardTitle: text(body.awardTitle) || saved?.award_title,
          recipientName: text(body.recipientName),
          members: body.members === undefined ? undefined : parseMembers(body.members),
        },
        currentUser(req).name,
      );
      if (saved && row.id !== existing?.id) applySaved(ctx, row.id, saved);
      res.status(201).json(await summaryFor(ctx, getCertificateRow(db, row.id)));
    }),
  );

  /**
   * One ZIP with the chosen certificates, one PDF each (the issued PDF where there is one, otherwise the current draft),
   * each named after the certificate and the person: "Certificate of Completion - Juan S. Dela Cruz.pdf".
   */
  router.get(
    '/certificates/zip',
    handle(async (req, res) => {
      const list = await chosen(req.query.ids);
      const used = new Set<string>();
      const unique = (name: string) => {
        let candidate = name;
        for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = name.replace(/(\.[a-z0-9]+)?$/i, ` (${n})$1`);
        used.add(candidate.toLowerCase());
        return candidate;
      };
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', disposition(certificateBundleName(list.map((item) => item.summary), 'pdfs', todayIso())));
      res.setHeader('Cache-Control', 'private, no-store');
      const zip = new ZipWriter(res);
      for (const { row, summary } of list) {
        const file = await downloadFile(row, summary);
        await zip.add(unique(file.name), file.data);
      }
      await zip.finish();
      res.end();
    }),
  );

  /**
   * The chosen certificates in one PDF, one certificate per page in the order chosen, for printing them all at once.
   * An uploaded signed copy that is a picture gets a page of its own, fitted to the certificate's page size.
   */
  router.get(
    '/certificates/print',
    handle(async (req, res) => {
      const list = await chosen(req.query.ids);
      const name = certificateBundleName(list.map((item) => item.summary), 'print', todayIso());
      const merged = await PDFDocument.create();
      merged.setTitle(name.replace(/\.pdf$/i, ''));
      merged.setCreator('APG Internship Onboarding and Records System');
      merged.setProducer('APG Internship Onboarding and Records System');
      let pageSize: [number, number] = [841.89, 595.28]; // A4 landscape, until a certificate says otherwise
      for (const { row, summary } of list) {
        const file = await downloadFile(row, summary);
        if (file.type === 'application/pdf') {
          const source = await PDFDocument.load(file.data, { ignoreEncryption: true });
          for (const page of await merged.copyPages(source, source.getPageIndices())) {
            merged.addPage(page);
            pageSize = [page.getWidth(), page.getHeight()];
          }
        } else if (file.type === 'image/jpeg' || file.type === 'image/png') {
          const image = file.type === 'image/png' ? await merged.embedPng(file.data) : await merged.embedJpg(file.data);
          const landscape = image.width >= image.height;
          const [w, h] = landscape ? [Math.max(...pageSize), Math.min(...pageSize)] : [Math.min(...pageSize), Math.max(...pageSize)];
          const page = merged.addPage([w, h]);
          const scale = Math.min(w / image.width, h / image.height);
          page.drawImage(image, { x: (w - image.width * scale) / 2, y: (h - image.height * scale) / 2, width: image.width * scale, height: image.height * scale });
        }
      }
      if (!merged.getPageCount()) throw badRequest('None of the chosen certificates could be put in one PDF.');
      const bytes = await merged.save();
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', disposition(name));
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(Buffer.from(bytes));
    }),
  );

  router.post(
    '/certificates/:id/copy',
    handle(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const row = await copyCertificate(
        ctx,
        idParam(req),
        {
          internId: optionalInternId(body.internId),
          awardPeriod: text(body.awardPeriod),
          awardTitle: text(body.awardTitle),
          recipientName: text(body.recipientName),
          members: body.members === undefined ? undefined : parseMembers(body.members),
        },
        currentUser(req).name,
      );
      res.status(201).json(await summaryFor(ctx, row));
    }),
  );

  router.get(
    '/certificates/:id',
    handle(async (req, res) => {
      res.json(await editorData(getCertificateRow(db, idParam(req))));
    }),
  );

  router.put(
    '/certificates/:id',
    handle(async (req, res) => {
      const row = getCertificateRow(db, idParam(req));
      saveDraft(db, row.id, parseDraft(ctx, row, req.body));
      const saved = getCertificateRow(db, row.id);
      res.json({ ...draftOf(saved, await loadMembers(ctx, row.id)), changedSinceIssued: changedSinceIssued(db, saved) });
    }),
  );

  router.delete(
    '/certificates/:id',
    handle((req, res) => {
      res.json({ undoId: deleteCertificate(ctx, idParam(req), currentUser(req).name) });
    }),
  );

  router.get(
    '/certificates/:id/pdf',
    handle(async (req, res) => {
      const row = getCertificateRow(db, idParam(req));
      const { pdf, fileName } = await renderCertificate(ctx, row, true);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${fileName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      );
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'");
      res.send(Buffer.from(pdf));
    }),
  );

  /**
   * One certificate as it is downloaded with others (the issued file where there is one, otherwise the draft), under its
   * proper name. The Certificates page turns these into pictures.
   */
  router.get(
    '/certificates/:id/file',
    handle(async (req, res) => {
      const row = getCertificateRow(db, idParam(req));
      const summary = await summaryFor(ctx, row);
      const file = await downloadFile(row, summary);
      res.setHeader('Content-Type', file.type);
      res.setHeader('Content-Disposition', disposition(file.name));
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(file.data);
    }),
  );

  // --- Several at once ------------------------------------------------------------------------------------------

  /** Starts the same certificate for several interns (Completion: opens the ones already started). */
  router.post(
    '/certificates/batch',
    handle(async (req, res) => {
      const user = currentUser(req);
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (!isCertificateKind(body.kind) || certificateKindInfo(body.kind).freeHand) throw badRequest('Choose a certificate type.', 'kind');
      const ids = parseIds(body.internIds);
      if (!ids.length) throw badRequest('Choose at least one intern.', 'intern');
      const before = new Set(db.prepare('SELECT id FROM certificates').all().map((row) => (row as { id: number }).id));
      const rows: CertificateRow[] = [];
      for (const internId of ids) {
        rows.push(await createCertificate(ctx, { internId, kind: body.kind as CertificateKind, awardPeriod: text(body.awardPeriod) }, user.name));
      }
      const summaries = new Map((await listCertificates(ctx)).map((item) => [item.id, item]));
      res.status(201).json({
        certificates: rows.map((row) => summaries.get(row.id)!),
        created: rows.filter((row) => !before.has(row.id)).length,
      });
    }),
  );

  /** Issues each chosen certificate, reporting the ones that still need details. */
  router.post(
    '/certificates/batch-save',
    handle(async (req, res) => {
      const user = currentUser(req);
      const ids = parseIds((req.body as Record<string, unknown> | undefined)?.ids);
      if (!ids.length) throw badRequest('Choose at least one certificate.');
      const names = new Map((await listCertificates(ctx)).map((item) => [item.id, item.internName]));
      const results: { id: number; name: string; ok: boolean; error?: string }[] = [];
      for (const id of ids) {
        const name = names.get(id) ?? `Certificate ${id}`;
        try {
          await issueCertificate(ctx, id, user.name);
          results.push({ id, name, ok: true });
        } catch (error) {
          results.push({ id, name, ok: false, error: error instanceof Error ? error.message : String(error) });
        }
      }
      res.json({ results });
    }),
  );

  /**
   * Sets the date given on each chosen draft (several certificates handed out on the same day). Issued certificates
   * are left alone: their PDF already carries its date, so they are changed one at a time and issued again.
   */
  router.post(
    '/certificates/batch-date',
    handle(async (req, res) => {
      const user = currentUser(req);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const ids = parseIds(body.ids);
      if (!ids.length) throw badRequest('Choose at least one certificate.');
      if (!isIsoDate(body.issueDate)) throw badRequest('Choose the date given.', 'issueDate');
      const summaries = new Map((await listCertificates(ctx)).map((item) => [item.id, item]));
      let updated = 0;
      let skipped = 0;
      for (const id of ids) {
        const summary = summaries.get(id);
        if (!summary) continue;
        if (summary.status !== 'draft') {
          skipped += 1;
          continue;
        }
        setIssueDate(db, id, body.issueDate);
        updated += 1;
      }
      if (updated) logActivity(db, null, user.name, `Set the date given to ${formatDateShort(body.issueDate)} on ${updated} ${updated === 1 ? 'draft' : 'drafts'}`);
      res.json({ updated, skipped });
    }),
  );

  /** Saves the draft sent with it, then issues the certificate. */
  router.post(
    '/certificates/:id/issue',
    handle(async (req, res) => {
      const row = getCertificateRow(db, idParam(req));
      saveDraft(db, row.id, parseDraft(ctx, row, req.body));
      await issueCertificate(ctx, row.id, currentUser(req).name);
      res.json(await editorData(getCertificateRow(db, row.id)));
    }),
  );

  router.post(
    '/certificate-layout',
    handle((req, res) => {
      const body = (req.body ?? {}) as { templateKey?: unknown; texts?: unknown; signatories?: unknown };
      if (typeof body.templateKey !== 'string' || !templates.has(body.templateKey)) throw badRequest('Unknown template.');
      if (!body.texts || typeof body.texts !== 'object') throw badRequest('Send the certificate text.');
      const texts: Record<string, string> = {};
      for (const [key, value] of Object.entries(body.texts as Record<string, unknown>)) {
        texts[key] = typeof value === 'string' ? value.slice(0, MAX_FIELD_TEXT) : '';
      }
      const signatories = Array.isArray(body.signatories)
        ? (body.signatories as Record<string, unknown>[]).slice(0, 4).map((item, index) => ({
            key: str(item?.key, 40) || `s${index}`,
            name: str(item?.name, 80),
            role: str(item?.role, 80),
            image: item?.image === true,
          }))
        : [];
      res.json(templates.layout(body.templateKey, texts, signatories));
    }),
  );

  /** A design drawn with sample words (and a saved template's own wording), for the gallery. */
  function sampleOf(key: string, overrides: Record<string, string> = {}, savedSignatories?: string, awardTitle?: string): CertificateSample {
    const template = templates.template(key);
    const settings = getSettings(db);
    const today = todayIso();
    const group = hasMembersField(template);
    const values = certificateValues(group ? null : SAMPLE_PROFILE, settings, {
      issueDate: today,
      awardPeriod: monthYear(today),
      awardTitle: awardTitle || (certificateKindInfo(template.kind).freeHand ? 'Mr. and Ms. APG' : ''),
      recipientName: group ? 'Team Alpha' : '',
      members: group ? ['Juan Dela Cruz', 'Maria Santos', 'Jose Reyes'] : [],
    });
    const saved = savedSignatories ? (JSON.parse(savedSignatories) as ReturnType<typeof resolveSignatories>) : null;
    const signatories = printedSignatories(
      settings.signatories,
      resolveSignatories(settings.signatories, saved?.length ? saved : null, template.defaultSignatories),
    ).map((item) => ({ key: item.key, name: item.name, role: item.role, image: false }));
    const info = templates.info(key);
    // Previews draw on the small copy of the artwork.
    return { template: { ...info, backgroundUrl: `${info.backgroundUrl}?size=small` }, layout: templates.layout(key, certificateTexts(template, values, overrides), signatories) };
  }

  router.get(
    '/certificate-templates/:key/sample',
    handle((req, res) => {
      const key = String(req.params.key);
      if (!templates.has(key)) throw notFound('Certificate template not found.');
      res.json(sampleOf(key));
    }),
  );

  // --- Saved templates --------------------------------------------------------------------------------------------

  router.get(
    '/saved-templates',
    handle((_req, res) => {
      res.json(listSaved(ctx));
    }),
  );

  router.post(
    '/saved-templates',
    handle((req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const certificateId = Number(body.certificateId);
      if (!Number.isInteger(certificateId) || certificateId <= 0) throw badRequest('Choose the certificate to save.');
      res.status(201).json(saveAsTemplate(ctx, certificateId, body.name, body.replace === true, currentUser(req).name));
    }),
  );

  router.delete(
    '/saved-templates/:id',
    handle((req, res) => {
      deleteSaved(ctx, idParam(req), currentUser(req).name);
      res.json({ ok: true });
    }),
  );

  router.get(
    '/saved-templates/:id/sample',
    handle((req, res) => {
      const saved = getSavedRow(db, idParam(req));
      if (!templates.has(saved.template_key)) throw notFound('The design of this saved template is no longer there.');
      res.json(sampleOf(saved.template_key, templateOverrides(ctx, saved.template_key, saved.overrides), saved.signatories, saved.award_title));
    }),
  );

  router.get(
    '/certificate-templates/:key/background',
    handle((req, res) => {
      const { bytes, type } = templates.background(req.params.key, req.query.size === 'small');
      res.setHeader('Content-Type', type);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(bytes);
    }),
  );

  router.get(
    '/certificate-fonts/:file',
    handle((req, res) => {
      const bytes = templates.fontFile(String(req.params.file));
      res.setHeader('Content-Type', 'font/ttf');
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.send(bytes);
    }),
  );

  router.get(
    '/certificate-templates/:key/fonts/:font',
    handle((req, res) => {
      const bytes = templates.font(req.params.key, req.params.font);
      res.setHeader('Content-Type', 'font/ttf');
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.send(bytes);
    }),
  );

  return router;
}
