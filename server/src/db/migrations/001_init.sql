-- HR accounts. Only HR staff sign in; interns reach their own record through a private submission link.
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE interns (
  id INTEGER PRIMARY KEY,
  first_name TEXT NOT NULL,
  middle_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL,
  suffix TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  emergency_contact_name TEXT NOT NULL DEFAULT '',
  emergency_contact_phone TEXT NOT NULL DEFAULT '',
  school TEXT NOT NULL DEFAULT '',
  course TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  supervisor TEXT NOT NULL DEFAULT '',
  required_hours REAL NOT NULL DEFAULT 0,
  completed_hours REAL NOT NULL DEFAULT 0,
  start_date TEXT,
  end_date TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Every stored file (requirement scans and company-issued documents). The bytes live in data/uploads/<storage_name>.
CREATE TABLE files (
  id INTEGER PRIMARY KEY,
  intern_id INTEGER NOT NULL REFERENCES interns(id) ON DELETE CASCADE,
  storage_name TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_by TEXT NOT NULL,
  uploaded_at TEXT NOT NULL
);
CREATE INDEX files_intern ON files(intern_id);

CREATE TABLE intern_requirements (
  intern_id INTEGER NOT NULL REFERENCES interns(id) ON DELETE CASCADE,
  requirement_key TEXT NOT NULL,
  submitted INTEGER NOT NULL DEFAULT 0,
  original_received INTEGER NOT NULL DEFAULT 0,
  variant TEXT,
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (intern_id, requirement_key)
);

CREATE TABLE issued_documents (
  intern_id INTEGER NOT NULL REFERENCES interns(id) ON DELETE CASCADE,
  doc_key TEXT NOT NULL,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  PRIMARY KEY (intern_id, doc_key)
);

-- The Certificate of Completion draft: the issue date and any text HR changed (field key → text).
CREATE TABLE certificates (
  intern_id INTEGER PRIMARY KEY REFERENCES interns(id) ON DELETE CASCADE,
  template_key TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  overrides TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

-- One submission link per intern. Making a new link replaces the old one.
CREATE TABLE intern_links (
  intern_id INTEGER PRIMARY KEY REFERENCES interns(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  last_used_at TEXT
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE activity (
  id INTEGER PRIMARY KEY,
  intern_id INTEGER REFERENCES interns(id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX activity_intern ON activity(intern_id, id);
