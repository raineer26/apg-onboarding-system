-- The ID printed at the top left of APG certificates is the intern's employee ID (APG-2026-108), the same ID the
-- attendance system uses, not a certificate serial number.
ALTER TABLE interns ADD COLUMN employee_id TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX interns_employee_id ON interns (employee_id) WHERE employee_id != '';

-- Certificates for someone outside the intern list can carry an ID typed in by hand. The automatic certificate
-- numbers made so far were not employee IDs, so they are cleared.
ALTER TABLE certificate_docs RENAME COLUMN certificate_no TO employee_id;
UPDATE certificate_docs SET employee_id = '';
UPDATE certificate_docs SET overrides = REPLACE(overrides, '"certificateNo":', '"employeeId":') WHERE overrides LIKE '%"certificateNo":%';

DELETE FROM settings WHERE key IN ('certificatePrefix', 'nextCertificateNumber');
