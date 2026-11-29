-- What an issued certificate said when it was issued (a fingerprint of its stored text, signatories and members), so
-- the list and the editor can say "Changed since issued" when it was edited afterwards and its PDF no longer matches.
-- Certificates issued before this have none and are not flagged.
ALTER TABLE certificates ADD COLUMN issued_content TEXT;
