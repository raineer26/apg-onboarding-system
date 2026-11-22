-- Certificates now come in three kinds: the Certificate of Completion (one per intern) and two awards, Best in Listing
-- and Best in Inquiries (any number per intern, one per award period). Each row is one certificate: its draft text,
-- and the PDF saved from the editor once it is issued.
CREATE TABLE certificate_docs (
  id INTEGER PRIMARY KEY,
  intern_id INTEGER NOT NULL REFERENCES interns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  template_key TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  award_period TEXT NOT NULL DEFAULT '',
  overrides TEXT NOT NULL DEFAULT '{}',
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  issued_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX certificate_docs_one_completion ON certificate_docs(intern_id) WHERE kind = 'completion';
CREATE INDEX certificate_docs_intern ON certificate_docs(intern_id);
CREATE INDEX certificate_docs_kind ON certificate_docs(kind, updated_at);

-- Existing Certificate of Completion drafts move over, linked to the PDF already saved from the editor, if any.
INSERT INTO certificate_docs (intern_id, kind, template_key, issue_date, award_period, overrides, file_id, issued_at,
                              created_at, updated_at)
SELECT c.intern_id, 'completion', c.template_key, c.issue_date, '', c.overrides,
       CASE WHEN d.source = 'generated' THEN d.file_id END,
       CASE WHEN d.source = 'generated' THEN d.issued_at END,
       c.updated_at, c.updated_at
  FROM certificates c
  LEFT JOIN issued_documents d ON d.intern_id = c.intern_id AND d.doc_key = 'coc';

DROP TABLE certificates;
