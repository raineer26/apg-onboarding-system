import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { type CertificateKind, type InternCertificate, certificateTitle } from '@apg/shared';
import type { CertifyContext } from '../context.ts';
import { all, one } from '../db/index.ts';
import { HttpError, handle, idParam } from '../http.ts';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Certify's side of the bridge: what APG Onboard asks for (with the same app key it gives Certify), so an intern's
 * Documents tab can list the certificates they received.
 */
export function bridgeRoutes(ctx: CertifyContext): Router {
  const router = Router();

  router.use('/bridge', (req, _res, next) => {
    const key = ctx.config.bridgeKey();
    const sent = req.headers['x-apg-bridge-key'];
    const ok = Boolean(key) && typeof sent === 'string' && sent.length > 0 && timingSafeEqual(digest(sent), digest(key));
    next(ok ? undefined : new HttpError(401, 'This address is for APG Onboard only.'));
  });

  /** Every certificate an intern has, their own (Completion included) or as a member of a group, newest first. */
  router.get(
    '/bridge/interns/:id/certificates',
    handle((req, res) => {
      const id = idParam(req);
      const rows = all<{ id: number; kind: CertificateKind; award_period: string; award_title: string; recipient_name: string; file_id: number | null; updated_at: string; via_group: number }>(
        ctx.db,
        `SELECT id, kind, award_period, award_title, recipient_name, file_id, updated_at, 0 AS via_group
           FROM certificates WHERE intern_id = :id
         UNION
         SELECT c.id, c.kind, c.award_period, c.award_title, c.recipient_name, c.file_id, c.updated_at, 1 AS via_group
           FROM certificates c JOIN certificate_members m ON m.certificate_id = c.id
          WHERE m.intern_id = :id
         ORDER BY updated_at DESC`,
        { id },
      );
      const list: InternCertificate[] = rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        title: certificateTitle({ kind: row.kind, awardPeriod: row.award_period, awardTitle: row.award_title }),
        status: row.file_id ? 'saved' : 'draft',
        group: row.via_group ? row.recipient_name : null,
        updatedAt: row.updated_at,
      }));
      res.json(list);
    }),
  );

  /**
   * The highest Onboard intern number any certificate here names (as the intern, or a group member). Onboard never gives
   * out a number at or below it, even after its own data was restored from an older backup.
   */
  router.get(
    '/bridge/highest-intern-id',
    handle((_req, res) => {
      const top = one<{ top: number | null }>(
        ctx.db,
        'SELECT MAX(id) AS top FROM (SELECT intern_id AS id FROM certificates UNION ALL SELECT intern_id AS id FROM certificate_members)',
      )?.top;
      res.json({ highest: top ?? 0 });
    }),
  );

  return router;
}
