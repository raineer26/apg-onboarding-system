-- Cleaning days are not kept in APG Onboard (HR, 2026-11-27: "we don't include it here in the system"), so the column
-- that held the HR sheet's cleaners' roster goes. A backup was saved first.
ALTER TABLE interns DROP COLUMN cleaning_days;
