-- Notifications: what interns did through their links (uploads, details, "send later", submitting) since each HR
-- account last looked. Everything already in the activity log counts as seen, so nobody starts with a flood.
ALTER TABLE users ADD COLUMN seen_activity_id INTEGER NOT NULL DEFAULT 0;
UPDATE users SET seen_activity_id = (SELECT COALESCE(MAX(id), 0) FROM activity);
