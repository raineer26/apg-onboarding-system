import { Router } from 'express';
import {
  type CertificateDraft,
  type CertificateEditorData,
  formatFullName,
  isCertificateKind,
} from '@apg/shared';
import {
  type CertificateRow,
  certificateSignatories,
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
      certificateNo: row.certificate_no,
      overrides: safeJson(row.overrides),
      signatories: certificateSignatories(ctx, row, templateKey),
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
      deleteCertificate(ctx, idParam(req), currentUser(req).name);
      res.status(204).end();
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
