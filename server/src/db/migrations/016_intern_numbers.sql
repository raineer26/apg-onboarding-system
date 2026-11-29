-- Intern record numbers are never given out twice: APG Certify knows interns by this number, so a reused one would show
-- a deleted intern's certificates on someone new. insertIntern keeps the highest number given out here; this remembers
-- the highest one so far, so deleting today's newest intern does not free its number.
INSERT INTO settings (key, value)
SELECT 'lastInternId', CAST(COALESCE(MAX(id), 0) AS TEXT) FROM interns WHERE true
ON CONFLICT (key) DO NOTHING;
