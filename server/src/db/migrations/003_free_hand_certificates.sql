-- Pronouns for certificate wording ("He is a …" / "She is a …").
ALTER TABLE interns ADD COLUMN gender TEXT NOT NULL DEFAULT '';

-- Free-hand certificates can go to someone who is not an intern in the system, so a stored file no longer needs an
-- intern. (SQLite changes a column by rebuilding the table; the runner turns foreign keys off around this.)
CREATE TABLE files_new (
  id INTEGER PRIMARY KEY,
  intern_id INTEGER REFERENCES interns(id) ON DELETE CASCADE,
  storage_name TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_by TEXT NOT NULL,
  uploaded_at TEXT NOT NULL
);
INSERT INTO files_new (id, intern_id, storage_name, original_name, mime_type, size_bytes, uploaded_by, uploaded_at)
  SELECT id, intern_id, storage_name, original_name, mime_type, size_bytes, uploaded_by, uploaded_at FROM files;
DROP TABLE files;
ALTER TABLE files_new RENAME TO files;
CREATE INDEX files_intern ON files(intern_id);

-- Certificates: optional intern, the name typed for a free-hand certificate, the award or event title, the
-- certificate number and the chosen signatories.
CREATE TABLE certificate_docs_new (
  id INTEGER PRIMARY KEY,
  intern_id INTEGER REFERENCES interns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  template_key TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  award_period TEXT NOT NULL DEFAULT '',
  award_title TEXT NOT NULL DEFAULT '',
  recipient_name TEXT NOT NULL DEFAULT '',
  certificate_no TEXT NOT NULL DEFAULT '',
  signatories TEXT NOT NULL DEFAULT '[]',
  overrides TEXT NOT NULL DEFAULT '{}',
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  issued_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- The placeholder templates are replaced by APG's own designs, so earlier text edits start fresh.
INSERT INTO certificate_docs_new (id, intern_id, kind, template_key, issue_date, award_period, overrides, file_id,
                                  issued_at, created_at, updated_at)
  SELECT id, intern_id, kind, '', issue_date, award_period, '{}', file_id, issued_at, created_at, updated_at
    FROM certificate_docs;
DROP TABLE certificate_docs;
ALTER TABLE certificate_docs_new RENAME TO certificate_docs;
CREATE UNIQUE INDEX certificate_docs_one_completion ON certificate_docs(intern_id) WHERE kind = 'completion';
CREATE INDEX certificate_docs_intern ON certificate_docs(intern_id);
CREATE INDEX certificate_docs_kind ON certificate_docs(kind, updated_at);

-- The old two-signatory settings give way to the signatory list.
DELETE FROM settings WHERE key IN ('signatory1Name', 'signatory1Title', 'signatory2Name', 'signatory2Title');
