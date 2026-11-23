-- Admin and staff accounts. Everyone who already has an account stays an admin.
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'admin';

-- Things removed in the last half hour, so the screens can offer "Undo". A clean-up deletes them for good later.
CREATE TABLE trash (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  intern_id INTEGER REFERENCES interns(id) ON DELETE CASCADE,
  file_id INTEGER REFERENCES files(id) ON DELETE CASCADE,
  payload TEXT NOT NULL DEFAULT '{}',
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX trash_created ON trash (created_at);
CREATE INDEX activity_created ON activity (id DESC);
