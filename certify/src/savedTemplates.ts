import { type SavedTemplate, hasMembersField, isMembersField, tidyName } from '@apg/shared';
import { type CertificateRow, getCertificateRow } from './certificates.ts';
import type { CertifyContext } from './context.ts';
import { type Db, all, nowIso, one, run } from './db/index.ts';
import { HttpError, badRequest, notFound, str } from './http.ts';
import { logActivity, safeJson } from './records.ts';

/** Saved templates: a certificate's wording and signatories under a name, to start new certificates from. */

interface SavedRow {
  id: number;
  name: string;
  kind: SavedTemplate['kind'];
  template_key: string;
  award_title: string;
  overrides: string;
  signatories: string;
  print_signatures: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

/** Text that belongs to one person, so it is never saved into a template. */
const PERSONAL_FIELDS = new Set(['recipientName', 'employeeId']);

function toSaved(ctx: CertifyContext, row: SavedRow): SavedTemplate {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    templateKey: row.template_key,
    awardTitle: row.award_title,
    members: ctx.templates.has(row.template_key) && hasMembersField(ctx.templates.template(row.template_key)),
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

/** Saved templates whose design still exists, newest first. */
export function listSaved(ctx: CertifyContext): SavedTemplate[] {
  return all<SavedRow>(ctx.db, 'SELECT * FROM saved_templates ORDER BY updated_at DESC')
    .filter((row) => ctx.templates.has(row.template_key))
    .map((row) => toSaved(ctx, row));
}

export function getSavedRow(db: Db, id: number): SavedRow {
  const row = one<SavedRow>(db, 'SELECT * FROM saved_templates WHERE id = :id', { id });
  if (!row) throw notFound('That saved template no longer exists.');
  return row;
}

/** The wording to carry over: the template's own fields only, without the person's name, ID or members line. */
export function templateOverrides(ctx: CertifyContext, templateKey: string, overrides: string): Record<string, string> {
  const fields = ctx.templates.template(templateKey).fields.filter((field) => !isMembersField(field) && !PERSONAL_FIELDS.has(field.key));
  const keep = new Set(fields.map((field) => field.key));
  return Object.fromEntries(Object.entries(safeJson(overrides)).filter(([key]) => keep.has(key)));
}

/**
 * Saves a certificate as a template under a name. A name already in use is refused (409) unless `replace` is set,
 * which updates that template instead.
 */
export function saveAsTemplate(ctx: CertifyContext, certificateId: number, rawName: unknown, replace: boolean, actor: string): SavedTemplate {
  const certificate: CertificateRow = getCertificateRow(ctx.db, certificateId);
  const name = tidyName(str(rawName, 60), 'title');
  if (!name) throw badRequest('Give the template a name.', 'name');
  const templateKey = ctx.templates.resolve(certificate.template_key, certificate.kind);
  const values = {
    kind: certificate.kind,
    template: templateKey,
    title: certificate.award_title,
    overrides: JSON.stringify(templateOverrides(ctx, templateKey, certificate.overrides)),
    signatories: certificate.signatories,
    print: certificate.print_signatures,
    by: actor,
    now: nowIso(),
  };
  const existing = one<{ id: number }>(ctx.db, 'SELECT id FROM saved_templates WHERE name = :name COLLATE NOCASE', { name });
  let id: number;
  if (existing) {
    if (!replace) throw new HttpError(409, `A saved template is already called "${name}". Replace it, or pick another name.`, 'name');
    run(
      ctx.db,
      `UPDATE saved_templates SET name = :name, kind = :kind, template_key = :template, award_title = :title, overrides = :overrides,
              signatories = :signatories, print_signatures = :print, created_by = :by, updated_at = :now WHERE id = :id`,
      { ...values, name, id: existing.id },
    );
    id = existing.id;
  } else {
    id = run(
      ctx.db,
      `INSERT INTO saved_templates (name, kind, template_key, award_title, overrides, signatories, print_signatures, created_by, created_at, updated_at)
       VALUES (:name, :kind, :template, :title, :overrides, :signatories, :print, :by, :now, :now)`,
      { ...values, name },
    ).lastInsertRowid;
  }
  logActivity(ctx.db, null, actor, `${existing ? 'Updated' : 'Saved'} the template "${name}"`);
  return toSaved(ctx, getSavedRow(ctx.db, id));
}

export function deleteSaved(ctx: CertifyContext, id: number, actor: string): void {
  const row = getSavedRow(ctx.db, id);
  run(ctx.db, 'DELETE FROM saved_templates WHERE id = :id', { id });
  logActivity(ctx.db, null, actor, `Deleted the saved template "${row.name}"`);
}

/** Gives a new certificate a saved template's wording and signatories. */
export function applySaved(ctx: CertifyContext, certificateId: number, saved: SavedRow): void {
  run(ctx.db, 'UPDATE certificates SET overrides = :overrides, signatories = :signatories, print_signatures = :print, updated_at = :now WHERE id = :id', {
    id: certificateId,
    overrides: JSON.stringify(templateOverrides(ctx, saved.template_key, saved.overrides)),
    signatories: saved.signatories,
    print: saved.print_signatures,
    now: nowIso(),
  });
}
