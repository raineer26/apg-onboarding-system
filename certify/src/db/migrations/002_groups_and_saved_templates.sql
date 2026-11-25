-- Group certificates list their members: interns (by their id in APG Onboard, so their current name prints and the
-- certificate shows on their record) or names typed in for people outside the intern list.
CREATE TABLE certificate_members (
  id INTEGER PRIMARY KEY,
  certificate_id INTEGER NOT NULL REFERENCES certificates(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  intern_id INTEGER,
  -- As typed, or the intern's name when they were added (used if they are later removed from Onboard).
  name TEXT NOT NULL
);
CREATE INDEX certificate_members_certificate ON certificate_members(certificate_id, position);
CREATE INDEX certificate_members_intern ON certificate_members(intern_id);

-- A certificate's wording and signatories saved under a name, to start new certificates from. Nothing about the
-- person (name, employee ID, members) is saved.
CREATE TABLE saved_templates (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  template_key TEXT NOT NULL,
  award_title TEXT NOT NULL DEFAULT '',
  overrides TEXT NOT NULL DEFAULT '{}',
  signatories TEXT NOT NULL DEFAULT '[]',
  print_signatures INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX saved_templates_name ON saved_templates(name COLLATE NOCASE);
