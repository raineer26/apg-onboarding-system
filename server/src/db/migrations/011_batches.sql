-- Interns by batch (HR's intake groups, "Batch 10"), with the days they report, how their internship ended, HR's
-- remarks, a Certificate of Completion given before APG Onboard, and for each requirement the day its physical copy
-- came in or that it is not needed (the HR sheet's columns, 2026-11-27).
CREATE TABLE batches (
  number INTEGER PRIMARY KEY,
  starts_on TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

ALTER TABLE interns ADD COLUMN batch INTEGER REFERENCES batches(number) ON DELETE SET NULL;
ALTER TABLE interns ADD COLUMN work_days TEXT NOT NULL DEFAULT 'mon,tue,wed,thu,fri';
ALTER TABLE interns ADD COLUMN outcome TEXT NOT NULL DEFAULT '';
ALTER TABLE interns ADD COLUMN remarks TEXT NOT NULL DEFAULT '';
ALTER TABLE interns ADD COLUMN coc_outside INTEGER NOT NULL DEFAULT 0;
ALTER TABLE interns ADD COLUMN coc_outside_on TEXT;
CREATE INDEX interns_batch ON interns(batch);

ALTER TABLE intern_requirements ADD COLUMN received_on TEXT;
ALTER TABLE intern_requirements ADD COLUMN not_needed INTEGER NOT NULL DEFAULT 0;
