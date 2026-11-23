-- Each certificate can print the signatories' signature pictures (uploaded in Settings) above their names.
-- Off by default, so certificates can still be signed by hand after printing.
ALTER TABLE certificate_docs ADD COLUMN print_signatures INTEGER NOT NULL DEFAULT 0;
