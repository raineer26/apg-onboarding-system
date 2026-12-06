-- Google reviews: "past interns are not asked" means interns archived before the rule began (this moment, on a
-- system that already had interns). An intern archived later is still asked, so archiving, marking Completed and
-- restoring does not get around the rule.
INSERT INTO settings (key, value)
SELECT 'reviewsSince', strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE true
ON CONFLICT (key) DO NOTHING;
