import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { type CertifyIntern, type CertifyInternDetail, type CompletionSlot, type InternSummary, reviewsHoldMessage } from '@apg/shared';
import { storeIssuedDocument } from '../actions.ts';
import { type AppContext, upload } from '../context.ts';
import { all } from '../db/index.ts';
import { HttpError, badRequest, handle, idParam, notFound, str } from '../http.ts';
import { getInternRow, listSummaries, reviewsHold, rowToProfile } from '../records.ts';
import { type FileRow, toFileInfo } from '../storage.ts';

/**
 * The bridge: the few addresses APG Certify uses to read interns and to file the Certificate of Completion it issues.
 * Certify's server sends the app key in a header; browsers never see it and HR sign-ins do not open these addresses.
 */

export const BRIDGE_HEADER = 'x-apg-bridge-key';
/** With the app key: the address of the browser a sign-in passed through Certify came from. */
export const CLIENT_ADDRESS_HEADER = 'x-apg-client-address';
const KEY_FILE = 'bridge.key';

/**
 * The app key both apps share: APG_BRIDGE_KEY when set, otherwise the key in data/bridge.key (made on first start).
 * Certify reads the same file, or is given the same APG_BRIDGE_KEY.
 */
export function resolveBridgeKey(dataDir: string, fromEnv: string | undefined): string {
  if (fromEnv && fromEnv.trim().length >= 16) return fromEnv.trim();
  const file = path.join(dataDir, KEY_FILE);
  try {
    const saved = fs.readFileSync(file, 'utf8').trim();
    if (saved.length >= 16) return saved;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const key = randomBytes(32).toString('base64url');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, `${key}\n`, { mode: 0o600 });
  return key;
}

const digest = (value: string) => createHash('sha256').update(value).digest();

interface CocRow extends FileRow {
  coc_intern: number;
  source: 'uploaded' | 'generated';
  issued_at: string;
}

function completionSlots(ctx: AppContext, internId?: number): Map<number, CompletionSlot> {
  const rows = all<CocRow>(
    ctx.db,
    `SELECT f.*, d.intern_id AS coc_intern, d.source, d.issued_at
       FROM issued_documents d JOIN files f ON f.id = d.file_id
      WHERE d.doc_key = 'coc' ${internId ? 'AND d.intern_id = :intern' : ''}`,
    internId ? { intern: internId } : {},
  );
  return new Map(rows.map((row) => [row.coc_intern, { source: row.source, file: toFileInfo(row), issuedAt: row.issued_at }]));
}

function toCertifyIntern(summary: InternSummary, coc: CompletionSlot | undefined): CertifyIntern {
  return {
    id: summary.id,
    fullName: summary.fullName,
    sortName: summary.sortName,
    employeeId: summary.employeeId,
    department: summary.department,
    archived: summary.archived,
    coc: coc ?? null,
    // While set, Certify does not issue this intern's Certificate of Completion (Onboard refuses it too, below).
    reviewsHold: summary.reviews.asked && !summary.reviews.cleared ? { done: summary.reviews.done, total: summary.reviews.total } : null,
  };
}

/** True when a request carries the app key Certify's server sends (compared in constant time). */
export function bridgeKeyMatches(sent: unknown, bridgeKey: string): boolean {
  return typeof sent === 'string' && sent.length > 0 && bridgeKey.length > 0 && timingSafeEqual(digest(sent), digest(bridgeKey));
}

export function bridgeRoutes(ctx: AppContext, bridgeKey: string): Router {
  const router = Router();

  router.use('/bridge', (req, _res, next) => {
    next(bridgeKeyMatches(req.headers[BRIDGE_HEADER], bridgeKey) ? undefined : new HttpError(401, 'This address is for APG Certify only.'));
  });

  const internOr404 = (id: number) => {
    const all = listSummaries(ctx.db);
    const summary = all.find((item) => item.id === id);
    if (!summary) throw notFound('That intern is no longer in APG Onboard.');
    return summary;
  };

  router.get(
    '/bridge/interns',
    handle((_req, res) => {
      const slots = completionSlots(ctx);
      res.json(listSummaries(ctx.db).map((summary) => toCertifyIntern(summary, slots.get(summary.id))));
    }),
  );

  router.get(
    '/bridge/interns/:id',
    handle((req, res) => {
      const id = idParam(req);
      const summary = internOr404(id);
      const profile = rowToProfile(getInternRow(ctx.db, id));
      // Certificates never print contact details, so they stay in Onboard.
      const detail: CertifyInternDetail = {
        intern: toCertifyIntern(summary, completionSlots(ctx, id).get(id)),
        profile: { ...profile, email: '', phone: '', address: '', emergencyContactName: '', emergencyContactPhone: '' },
      };
      res.json(detail);
    }),
  );

  /** The Certificate of Completion file on the intern's record (issued from Certify, or a signed copy). */
  router.get(
    '/bridge/interns/:id/coc',
    handle((req, res) => {
      const id = idParam(req);
      const slot = completionSlots(ctx, id).get(id);
      const file = slot ? ctx.files.get(ctx.db, slot.file.id) : undefined;
      if (!file) throw notFound('This intern has no Certificate of Completion on their record.');
      res.setHeader('Content-Type', file.mime_type);
      res.setHeader('Cache-Control', 'private, no-store');
      res.sendFile(ctx.files.pathFor(file.storage_name));
    }),
  );

  /** Certify sends the issued Certificate of Completion; it replaces whatever was in the slot. */
  router.put(
    '/bridge/interns/:id/coc',
    upload.single('file'),
    handle((req, res) => {
      const id = idParam(req);
      internOr404(id);
      const actor = str(req.body?.actor, 80);
      if (!actor) throw badRequest('Say who issued it.');
      // The rule lives here, so no way of issuing gets around it.
      const hold = reviewsHold(ctx.db, id);
      if (hold) throw new HttpError(409, reviewsHoldMessage(hold, hold.firstName));
      storeIssuedDocument(ctx, id, 'coc', req.file, `${actor} (Certify)`, 'generated');
      res.json(completionSlots(ctx, id).get(id) ?? null);
    }),
  );

  return router;
}
