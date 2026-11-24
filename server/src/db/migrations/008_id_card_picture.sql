-- The picture of the front of each intern's printed company ID, brought over from the attendance system.
ALTER TABLE interns ADD COLUMN id_card_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL;
