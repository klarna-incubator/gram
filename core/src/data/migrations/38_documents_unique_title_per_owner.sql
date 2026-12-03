-- A title identifies one document per model: uploading a document with an
-- existing title replaces its content instead of adding a second one.
--
-- Replaces the (owner, sha256, title) rule from migration 37. If a database
-- already holds several documents with the same title on one model (possible
-- before this rule existed), keep the most recently created one and drop the
-- older ones. Attachments go first (document FK).
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY owner_type, owner_id, title
           ORDER BY created_at DESC, id DESC
         ) AS rn
  FROM documents
)
DELETE FROM attachments
WHERE document_id IN (SELECT id FROM ranked WHERE rn > 1);

WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY owner_type, owner_id, title
           ORDER BY created_at DESC, id DESC
         ) AS rn
  FROM documents
)
DELETE FROM documents
WHERE id IN (SELECT id FROM ranked WHERE rn > 1);

DROP INDEX IF EXISTS documents_owner_sha256_title_unique;

CREATE UNIQUE INDEX IF NOT EXISTS documents_owner_title_unique
  ON documents (owner_type, owner_id, title);
