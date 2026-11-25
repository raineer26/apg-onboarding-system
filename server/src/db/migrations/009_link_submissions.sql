-- When the intern pressed "Submit to HR" on their link page (they can still change things and submit again).
ALTER TABLE interns ADD COLUMN submitted_at TEXT;
