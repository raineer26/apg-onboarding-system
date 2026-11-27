-- Suspensions (HR, 2026-11-27): an intern is not allowed in on certain weekdays for a while, e.g. every Tuesday from
-- Dec 1 to Dec 18, after two or three lates. Rare; kept per intern. days is like 'tue' or 'tue,fri'; ends_on is the
-- last day, NULL until HR lifts it.
CREATE TABLE suspensions (
  id INTEGER PRIMARY KEY,
  intern_id INTEGER NOT NULL REFERENCES interns(id) ON DELETE CASCADE,
  days TEXT NOT NULL,
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX suspensions_intern ON suspensions(intern_id);
