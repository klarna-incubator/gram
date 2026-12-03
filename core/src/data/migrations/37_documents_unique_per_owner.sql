-- The same content with the same title is attached to a model only once.
--
-- Local databases created while this feature was in development may already
-- hold identical uploads; keep the oldest of each group and drop the rest so
-- the unique index can be created. Attachments go first (document FK).
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY owner_type, owner_id, sha256, title
           ORDER BY created_at, id
         ) AS rn
  FROM documents
)
DELETE FROM attachments
WHERE document_id IN (SELECT id FROM ranked WHERE rn > 1);

WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY owner_type, owner_id, sha256, title
           ORDER BY created_at, id
         ) AS rn
  FROM documents
)
DELETE FROM documents
WHERE id IN (SELECT id FROM ranked WHERE rn > 1);

CREATE UNIQUE INDEX IF NOT EXISTS documents_owner_sha256_title_unique
  ON documents (owner_type, owner_id, sha256, title);
