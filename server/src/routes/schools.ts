import { Router } from 'express';
import { type SchoolContact, type SchoolEntry, formatFullName } from '@apg/shared';
import { requireAdmin } from '../auth.ts';
import type { AppContext } from '../context.ts';
import { type Db, all, nowIso, one, run } from '../db/index.ts';
import { badRequest, currentUser, handle, idParam, notFound, str } from '../http.ts';
import { logActivity } from '../records.ts';

interface SchoolRow extends SchoolContact {
  id: number;
  name: string;
  created_at: string;
  updated_at: string;
}

const key = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** Every school: directory entries, plus schools that interns list but that are not in the directory yet. */
export function listSchools(db: Db): SchoolEntry[] {
  const rows = all<SchoolRow>(db, 'SELECT * FROM schools ORDER BY name COLLATE NOCASE');
  const interns = all<{ id: number; first_name: string; middle_name: string; last_name: string; suffix: string; school: string; archived_at: string | null }>(
    db,
    "SELECT id, first_name, middle_name, last_name, suffix, school, archived_at FROM interns WHERE TRIM(school) != ''",
  );
  const byKey = new Map<string, SchoolEntry>();
  for (const row of rows) {
    byKey.set(key(row.name), {
      id: row.id,
      name: row.name,
      coordinator: row.coordinator,
      email: row.email,
      phone: row.phone,
      address: row.address,
      notes: row.notes,
      interns: [],
      updatedAt: row.updated_at,
    });
  }
  for (const intern of interns) {
    const k = key(intern.school);
    let entry = byKey.get(k);
    if (!entry) {
      entry = { id: null, name: intern.school.trim(), coordinator: '', email: '', phone: '', address: '', notes: '', interns: [], updatedAt: null };
      byKey.set(k, entry);
    }
    entry.interns.push({
      id: intern.id,
      name: formatFullName({ firstName: intern.first_name, middleName: intern.middle_name, lastName: intern.last_name, suffix: intern.suffix }),
      archived: Boolean(intern.archived_at),
    });
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function parseSchool(body: unknown): Omit<SchoolRow, 'id' | 'created_at' | 'updated_at'> {
  const input = (body ?? {}) as Record<string, unknown>;
  const name = str(input.name, 160).replace(/\s+/g, ' ');
  if (!name) throw badRequest('Type the school name.', 'name');
  const email = str(input.email, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('Enter a valid email address.', 'email');
  return {
    name,
    coordinator: str(input.coordinator, 120),
    email,
    phone: str(input.phone, 60),
    address: str(input.address, 300),
    notes: str(input.notes, 1000),
  };
}

export function schoolRoutes(ctx: AppContext): Router {
  const router = Router();
  const { db } = ctx;

  router.get(
    '/schools',
    handle((_req, res) => {
      res.json(listSchools(db));
    }),
  );

  router.post(
    '/schools',
    handle((req, res) => {
      const school = parseSchool(req.body);
      // "Add details" on a school that interns list but that is not in the directory sends that name as `from`:
      // its interns go with the school, even when the name is changed while adding the details.
      const from = str((req.body as Record<string, unknown> | undefined)?.from, 160).replace(/\s+/g, ' ');
      const target = all<SchoolRow>(db, 'SELECT * FROM schools').find((row) => key(row.name) === key(school.name));
      const actor = currentUser(req).name;
      let name = school.name;
      if (target) {
        if (!from || key(from) === key(target.name)) throw badRequest('That school is already in the directory.', 'name');
        // The new name is already in the directory: the interns join that school, and the details typed fill in its
        // blank ones without erasing what it already has.
        name = target.name;
        const merged = { ...school, name };
        for (const field of ['coordinator', 'email', 'phone', 'address', 'notes'] as const) if (!school[field]) merged[field] = target[field];
        run(
          db,
          `UPDATE schools SET coordinator = :coordinator, email = :email, phone = :phone, address = :address, notes = :notes,
                  updated_at = :now WHERE id = :id`,
          { coordinator: merged.coordinator, email: merged.email, phone: merged.phone, address: merged.address, notes: merged.notes, now: nowIso(), id: target.id },
        );
      } else {
        run(
          db,
          `INSERT INTO schools (name, coordinator, email, phone, address, notes, created_at, updated_at)
           VALUES (:name, :coordinator, :email, :phone, :address, :notes, :now, :now)`,
          { ...school, now: nowIso() },
        );
        logActivity(db, null, actor, `Added ${name} to the school directory`);
      }
      let moved = 0;
      if (from && key(from) !== key(name)) {
        for (const intern of all<{ id: number; school: string }>(db, "SELECT id, school FROM interns WHERE TRIM(school) != ''")) {
          if (key(intern.school) === key(from)) {
            run(db, 'UPDATE interns SET school = :next WHERE id = :id', { next: name, id: intern.id });
            moved += 1;
          }
        }
      }
      if (moved) logActivity(db, null, actor, `Moved ${moved} ${moved === 1 ? 'intern' : 'interns'} from ${from} to ${name}`);
      else if (target) logActivity(db, null, actor, `Updated ${name} in the school directory`);
      res.status(201).json(listSchools(db));
    }),
  );

  router.patch(
    '/schools/:id',
    handle((req, res) => {
      const id = idParam(req);
      const before = one<SchoolRow>(db, 'SELECT * FROM schools WHERE id = :id', { id });
      if (!before) throw notFound('That school is no longer in the directory.');
      const school = parseSchool(req.body);
      if (one(db, 'SELECT id FROM schools WHERE name = :name AND id != :id', { name: school.name, id })) {
        throw badRequest('Another school already has that name.', 'name');
      }
      run(
        db,
        `UPDATE schools SET name = :name, coordinator = :coordinator, email = :email, phone = :phone, address = :address,
                notes = :notes, updated_at = :now WHERE id = :id`,
        { ...school, now: nowIso(), id },
      );
      // Renaming the school renames it on its interns' profiles too, so they stay linked.
      if (key(before.name) !== key(school.name)) {
        const old = key(before.name);
        for (const intern of all<{ id: number; school: string }>(db, "SELECT id, school FROM interns WHERE TRIM(school) != ''")) {
          if (key(intern.school) === old) run(db, 'UPDATE interns SET school = :next WHERE id = :id', { next: school.name, id: intern.id });
        }
      }
      logActivity(db, null, currentUser(req).name, `Updated ${school.name} in the school directory`);
      res.json(listSchools(db));
    }),
  );

  router.delete(
    '/schools/:id',
    requireAdmin,
    handle((req, res) => {
      const id = idParam(req);
      const row = one<SchoolRow>(db, 'SELECT * FROM schools WHERE id = :id', { id });
      if (!row) throw notFound('That school is no longer in the directory.');
      run(db, 'DELETE FROM schools WHERE id = :id', { id });
      logActivity(db, null, currentUser(req).name, `Removed ${row.name} from the school directory`);
      res.json(listSchools(db));
    }),
  );

  return router;
}
