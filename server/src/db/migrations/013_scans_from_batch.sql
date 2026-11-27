-- Scanned copies started with Batch 10 (HR, 2026-11-27): interns in earlier batches handed in physical copies only,
-- so their checklists ask for the physical copy alone. Set here only where those earlier batches are on record (the
-- HR sheet import); otherwise every batch is asked for scanned copies until HR sets the first batch in Settings.
INSERT INTO settings (key, value)
SELECT 'scansFromBatch', '10'
WHERE EXISTS (SELECT 1 FROM batches WHERE number < 10)
  AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'scansFromBatch');
