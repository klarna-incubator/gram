CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Ownership scope. Phase 1 only allows models; the pair has no FK, so the
  -- service validates the owner under the model row lock.
  owner_type varchar(20) NOT NULL,
  owner_id varchar(255) NOT NULL,

  title varchar(255) NOT NULL,
  filename varchar(255) NOT NULL,
  content_type varchar(100) NOT NULL DEFAULT 'text/markdown; charset=utf-8',
  size_bytes integer NOT NULL,
  sha256 char(64) NOT NULL,
  content bytea NOT NULL,

  created_by varchar NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT current_timestamp,
  updated_by varchar NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT current_timestamp,

  CONSTRAINT documents_owner_type_check CHECK (owner_type IN ('model')),
  CONSTRAINT documents_owner_id_nonblank CHECK (length(btrim(owner_id)) > 0),
  CONSTRAINT documents_title_nonblank CHECK (length(btrim(title)) > 0),
  CONSTRAINT documents_size_matches CHECK (size_bytes = octet_length(content))
);

CREATE INDEX IF NOT EXISTS documents_owner_idx ON documents (owner_type, owner_id);

CREATE TABLE IF NOT EXISTS attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  model_id uuid NOT NULL REFERENCES models (id),
  document_id uuid NOT NULL REFERENCES documents (id) ON DELETE RESTRICT,

  created_by varchar NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT current_timestamp,
  deleted_at TIMESTAMP WITH TIME ZONE,

  CONSTRAINT attachments_model_document_unique UNIQUE (model_id, document_id)
);

CREATE INDEX IF NOT EXISTS attachments_model_idx ON attachments (model_id);
CREATE INDEX IF NOT EXISTS attachments_document_idx ON attachments (document_id);
CREATE INDEX IF NOT EXISTS attachments_deleted_at_idx ON attachments (deleted_at)
  WHERE deleted_at IS NOT NULL;
