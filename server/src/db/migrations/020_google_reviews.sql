-- Google Maps reviews before the Certificate of Completion (HR's rule, December 2026). Near the end of the internship
-- the intern posts a review of each place in Settings and sends its link and a screenshot through their intern link.
-- HR opens the link on Google Maps and marks it verified (or waives it). One row per intern and place.
-- status: 'sent' (waiting for HR), 'verified', 'not_found' (the intern can send again) or 'waived' (an admin, with a
-- reason in note). No row: nothing sent yet. file_id is the screenshot (a row in files, deleted with the intern).
CREATE TABLE intern_reviews (
  intern_id INTEGER NOT NULL REFERENCES interns(id) ON DELETE CASCADE,
  place_id TEXT NOT NULL,
  link TEXT NOT NULL DEFAULT '',
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'sent',
  sent_at TEXT,
  checked_at TEXT,
  checked_by TEXT,
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (intern_id, place_id)
);
CREATE INDEX intern_reviews_link ON intern_reviews(link);

-- The step opens by itself at 90% of the required hours; HR can open it earlier for one intern.
ALTER TABLE interns ADD COLUMN reviews_opened_at TEXT;
ALTER TABLE interns ADD COLUMN reviews_opened_by TEXT;
