-- APG Certify's own database. Interns live in APG Onboard: a certificate keeps only the intern's id there and asks
-- Onboard (through the bridge) for their name, school, hours and dates when it is drawn.

-- Stored files: PDFs of issued awards and custom certificates, and signature pictures. The bytes live in
-- data/certify/uploads/<storage_name>. Certificates of Completion are filed on the intern's record in Onboard instead.
CREATE TABLE files (
  id INTEGER PRIMARY KEY,
  storage_name TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_by TEXT NOT NULL,
  uploaded_at TEXT NOT NULL
);

-- One row per certificate: Completion (one per intern), awards (one per period) and custom certificates (for an
-- intern, a group, or someone outside the intern list).
CREATE TABLE certificates (
  id INTEGER PRIMARY KEY,
  -- The intern's id in APG Onboard, or NULL for someone outside the intern list.
  intern_id INTEGER,
  kind TEXT NOT NULL,
  template_key TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  award_period TEXT NOT NULL DEFAULT '',
  award_title TEXT NOT NULL DEFAULT '',
  recipient_name TEXT NOT NULL DEFAULT '',
  -- Only for someone outside the intern list; interns' IDs come from their profile in Onboard.
  employee_id TEXT NOT NULL DEFAULT '',
  signatories TEXT NOT NULL DEFAULT '[]',
  overrides TEXT NOT NULL DEFAULT '{}',
  print_signatures INTEGER NOT NULL DEFAULT 0,
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  issued_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX certificates_one_completion ON certificates(intern_id) WHERE kind = 'completion';
CREATE INDEX certificates_intern ON certificates(intern_id);
CREATE INDEX certificates_kind ON certificates(kind, updated_at);

-- Company name and address printed on certificates, and the signatory list.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Deleted certificates wait here for a while so "Undo" can bring them back.
CREATE TABLE trash (
  id INTEGER PRIMARY KEY,
  file_id INTEGER REFERENCES files(id) ON DELETE CASCADE,
  payload TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Who did what in Certify. (Issuing a Certificate of Completion is also written to the intern's history in Onboard.)
CREATE TABLE activity (
  id INTEGER PRIMARY KEY,
  intern_id INTEGER,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX activity_intern ON activity(intern_id, id);
