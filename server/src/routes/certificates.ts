import fs from 'node:fs';
import { Router } from 'express';
import {
  type CertificateDraft,
  type CertificateEditorData,
  type CertificateKind,
  certificateKindInfo,
  formatFullName,
  isCertificateKind,
} from '@apg/shared';
import {
  type CertificateRow,
  certificateSignatories,
  copyCertificate,
  createCertificate,
  deleteCertificate,
  getCertificateRow,
  issueCertificate,
  listCertificates,
  parseDraft,
  renderCertificate,
  saveDraft,
  summaryFor,
} from '../certificateService.ts';
import type { AppContext } from '../context.ts';
import { badRequest, currentUser, handle, idParam, str } from '../http.ts';
import { getInternRow, getSettings, rowToProfile, safeJson } from '../records.ts';
import { ZipWriter } from '../zip.ts';

/** A list of record ids from a request (at most 200). */
function parseIds(value: unknown): number[] {
  const list = Array.isArray(value) ? value : [];
  const ids = [...new Set(list.map((item) => Number(item)).filter((item) => Number.isInteger(item) && item > 0))];
  if (ids.length > 200) throw badRequest('Choose at most 200 at a time.');
  return ids;
}

const MAX_FIELD_TEXT = 900;

export function certificateRoutes(ctx: AppContext): Router {
  const router = Router();
  const { db, templates } = ctx;

  function draftOf(row: CertificateRow): CertificateDraft {
    const templateKey = templates.resolve(row.template_key, row.kind);
    return {
      templateKey,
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

  function editorData(row: CertificateRow): CertificateEditorData {
    const profile = row.intern_id ? rowToProfile(getInternRow(db, row.intern_id)) : null;
    const settings = getSettings(db);
    const draft = draftOf(row);
    return {
      certificate: summaryFor(db, row),
      template: templates.info(draft.templateKey),
      draft,
      profile,
      settings: { companyName: settings.companyName, companyAddress: settings.companyAddress },
      signatoryPresets: settings.signatories,
      recipientName: profile ? formatFullName(profile) : row.recipient_name,
    };
  }

  router.get(
    '/certificates',
    handle((req, res) => {
      const kind = req.query.kind;
      const list = listCertificates(db);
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
    handle((req, res) => {
      const user = currentUser(req);
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (!isCertificateKind(body.kind)) throw badRequest('Choose a certificate type.', 'kind');
      const internId = body.internId === null || body.internId === undefined || body.internId === '' ? null : Number(body.internId);
      if (internId !== null && (!Number.isInteger(internId) || internId <= 0)) throw badRequest('Choose an intern.', 'internId');
      const row = createCertificate(
        ctx,
        {
          internId,
          kind: body.kind,
          templateKey: typeof body.templateKey === 'string' ? body.templateKey : undefined,
          awardPeriod: typeof body.awardPeriod === 'string' ? body.awardPeriod : undefined,
          awardTitle: typeof body.awardTitle === 'string' ? body.awardTitle : undefined,
          recipientName: typeof body.recipientName === 'string' ? body.recipientName : undefined,
        },
        user.name,
      );
      res.status(201).json(summaryFor(db, row));
    }),
  );

  /** One ZIP with the chosen certificates: the saved PDF where there is one, otherwise the current draft. */
  router.get(
    '/certificates/zip',
    handle(async (req, res) => {
      const ids = parseIds(String(req.query.ids ?? '').split(','));
      if (!ids.length) throw badRequest('Choose at least one certificate.');
      const used = new Set<string>();
      const unique = (name: string) => {
        let candidate = name;
        for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = name.replace(/\.pdf$/i, ` (${n}).pdf`);
        used.add(candidate.toLowerCase());
        return candidate;
      };
      const rows = ids.map((id) => getCertificateRow(db, id));
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="APG certificates ${new Date().toISOString().slice(0, 10)}.zip"`);
      res.setHeader('Cache-Control', 'private, no-store');
      const zip = new ZipWriter(res);
      for (const row of rows) {
        const summary = summaryFor(db, row);
        let data: Buffer | null = null;
        let name: string;
        if (summary.file && (summary.status === 'saved' || summary.status === 'uploaded')) {
          const stored = ctx.files.get(db, summary.file.id);
          try {
            data = stored ? fs.readFileSync(ctx.files.pathFor(stored.storage_name)) : null;
          } catch {
            data = null;
          }
          name = summary.file.originalName.toLowerCase().endsWith('.pdf') ? summary.file.originalName : `${summary.file.originalName}.pdf`;
        } else {
          name = '';
        }
        if (!data) {
          const rendered = await renderCertificate(ctx, row, summary.status === 'draft');
          data = Buffer.from(rendered.pdf);
          name = rendered.fileName;
        }
        await zip.add(unique(name), data);
      }
      await zip.finish();
      res.end();
    }),
  );

  router.post(
    '/certificates/:id/copy',
    handle((req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const internId = body.internId === null || body.internId === undefined || body.internId === '' ? null : Number(body.internId);
      if (internId !== null && (!Number.isInteger(internId) || internId <= 0)) throw badRequest('Choose an intern.', 'internId');
      const row = copyCertificate(
        ctx,
        idParam(req),
        {
          internId,
          awardPeriod: typeof body.awardPeriod === 'string' ? body.awardPeriod : undefined,
          awardTitle: typeof body.awardTitle === 'string' ? body.awardTitle : undefined,
          recipientName: typeof body.recipientName === 'string' ? body.recipientName : undefined,
        },
        currentUser(req).name,
      );
      res.status(201).json(summaryFor(db, row));
    }),
  );

  router.get(
    '/certificates/:id',
    handle((req, res) => {
      res.json(editorData(getCertificateRow(db, idParam(req))));
    }),
  );

  router.put(
    '/certificates/:id',
    handle((req, res) => {
      const row = getCertificateRow(db, idParam(req));
      saveDraft(db, row.id, parseDraft(ctx, row, req.body));
      res.json(draftOf(getCertificateRow(db, row.id)));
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

  // --- Several at once ------------------------------------------------------------------------------------------

  /** Starts the same certificate for several interns (Completion: opens the ones already started). */
  router.post(
    '/certificates/batch',
    handle((req, res) => {
      const user = currentUser(req);
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (!isCertificateKind(body.kind) || certificateKindInfo(body.kind).freeHand) throw badRequest('Choose a certificate type.', 'kind');
      const ids = parseIds(body.internIds);
      if (!ids.length) throw badRequest('Choose at least one intern.', 'intern');
      const before = new Set(listCertificates(db).map((item) => item.id));
      const rows = ids.map((internId) =>
        createCertificate(
          ctx,
          { internId, kind: body.kind as CertificateKind, awardPeriod: typeof body.awardPeriod === 'string' ? body.awardPeriod : undefined },
          user.name,
        ),
      );
      res.status(201).json({
        certificates: rows.map((row) => summaryFor(db, row)),
        created: rows.filter((row) => !before.has(row.id)).length,
      });
    }),
  );

  /** Saves each chosen certificate's PDF to the record, reporting the ones that still need details. */
  router.post(
    '/certificates/batch-save',
    handle(async (req, res) => {
      const user = currentUser(req);
      const ids = parseIds((req.body as Record<string, unknown> | undefined)?.ids);
      if (!ids.length) throw badRequest('Choose at least one certificate.');
      const results: { id: number; name: string; ok: boolean; error?: string }[] = [];
      for (const id of ids) {
        let name = `Certificate ${id}`;
        try {
          const row = getCertificateRow(db, id);
          name = summaryFor(db, row).internName;
          await issueCertificate(ctx, id, user.name);
          results.push({ id, name, ok: true });
        } catch (error) {
          results.push({ id, name, ok: false, error: error instanceof Error ? error.message : String(error) });
        }
      }
      res.json({ results });
    }),
  );

  /** Saves the draft sent with it, then saves the PDF. */
  router.post(
    '/certificates/:id/issue',
    handle(async (req, res) => {
      const user = currentUser(req);
      const row = getCertificateRow(db, idParam(req));
      saveDraft(db, row.id, parseDraft(ctx, row, req.body));
      await issueCertificate(ctx, row.id, user.name);
      res.json(editorData(getCertificateRow(db, row.id)));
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

  router.get(
    '/certificate-templates/:key/background',
    handle((req, res) => {
      const { bytes, type } = templates.background(req.params.key);
      res.setHeader('Content-Type', type);
      res.setHeader('Cache-Control', 'private, max-age=3600');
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
