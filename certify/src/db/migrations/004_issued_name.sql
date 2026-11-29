-- The intern's name as printed when the certificate was issued, so the list still says whose it is if the intern is
-- later deleted in APG Onboard (instead of "Intern no longer in Onboard"). Filled in at issue time, and for
-- certificates issued before this the first time the list sees their intern.
ALTER TABLE certificates ADD COLUMN issued_name TEXT;
