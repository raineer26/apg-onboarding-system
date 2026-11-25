import { Router } from 'express';
import type { InternCertificate } from '@apg/shared';
import type { AppContext } from '../context.ts';
import { HttpError, handle, idParam } from '../http.ts';
import { getInternRow } from '../records.ts';

const UNREACHABLE = "Couldn't reach APG Certify, so this intern's certificates can't be listed right now.";

/** Asks APG Certify (with the app key) which certificates an intern received, for their Documents tab. */
export function certifyRoutes(ctx: AppContext): Router {
  const router = Router();

  router.get(
    '/interns/:id/certificates',
    handle(async (req, res) => {
      const id = idParam(req);
      getInternRow(ctx.db, id);
      let response: Response;
      try {
        response = await fetch(`${ctx.config.certifyUrl}/api/bridge/interns/${id}/certificates`, {
          headers: { Accept: 'application/json', 'X-APG-Bridge-Key': ctx.bridgeKey },
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        throw new HttpError(502, UNREACHABLE);
      }
      if (!response.ok) throw new HttpError(502, UNREACHABLE);
      res.json((await response.json()) as InternCertificate[]);
    }),
  );

  return router;
}
