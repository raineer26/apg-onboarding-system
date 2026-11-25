-- On their link page an intern can say a requirement is not ready yet ("I'll send this later"), so they can submit
-- the rest now. Sending the file clears it.
ALTER TABLE intern_requirements ADD COLUMN later INTEGER NOT NULL DEFAULT 0;
