-- Internship details an intern sent through their link (required OJT hours, start date, work days) where the record
-- already had something different (set by HR, the HR sheet or the attendance system). They wait here until HR uses
-- them or keeps the record's value, so nothing HR set is overwritten without HR choosing it. One open proposal per
-- intern and field; sending again replaces it. activity_id links it to the bell entry that announced it.
-- resolution: 'used' or 'kept' (HR chose), 'withdrawn' (the intern sent the record's value after all), or 'filled'
-- (a row written already resolved when the answer filled an empty field: while the record still has that value, it
-- is the intern's own answer and they may correct it without HR).
CREATE TABLE profile_proposals (
  id INTEGER PRIMARY KEY,
  intern_id INTEGER NOT NULL REFERENCES interns(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  value TEXT NOT NULL,
  current TEXT NOT NULL,
  activity_id INTEGER,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolution TEXT,
  resolved_by TEXT
);
CREATE INDEX profile_proposals_open ON profile_proposals(intern_id, field, resolved_at);
CREATE INDEX profile_proposals_activity ON profile_proposals(activity_id);
