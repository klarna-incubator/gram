import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import log4js from "log4js";
import pg from "pg";
import {
  ConflictError,
  InvalidInputError,
  NotFoundError,
} from "../../util/errors.js";
import { DataAccessLayer } from "../dal.js";
import { GramConnectionPool } from "../postgres.js";
import {
  AttachmentContent,
  AttachmentMetadata,
  DocumentOwnerType,
  NewDocument,
} from "./Document.js";
import type { DocumentsConfiguration } from "../../config/GramConfiguration.js";

export const MAX_TITLE_LENGTH = 255;

/**
 * Arbitrary constant identifying the cleanup sweep for
 * pg_try_advisory_xact_lock, so concurrent sweeps exclude each other.
 */
const CLEANUP_ADVISORY_LOCK_KEY = 7_340_001;

/**
 * Called inside the transaction right after the model row lock is held, so
 * callers can evaluate authorization (e.g. review approval) against state that
 * cannot change under the lock. Throw to abort the operation.
 */
export type LockedAuthorizer = () => Promise<void>;

/**
 * What an upload did: created a new attachment; found the identical document
 * (same title and content) already attached and wrote nothing; replaced the
 * content of the active document with the same title; or restored a removed
 * document with the same title (taking the uploaded content).
 */
export type CreateOutcome = "created" | "existing" | "replaced" | "restored";

export interface CreateResult {
  attachment: AttachmentMetadata;
  outcome: CreateOutcome;
}

export interface CleanupResult {
  attachmentsPurged: number;
  documentsPurged: number;
  skipped: boolean;
}

const SELECT_METADATA = `
  SELECT a.id AS attachment_id, a.document_id, a.model_id, a.created_by AS attached_by,
         a.deleted_at,
         d.owner_type, d.owner_id, d.title, d.filename, d.content_type,
         d.size_bytes, d.sha256, d.created_by, d.created_at, d.updated_by, d.updated_at
  FROM attachments a
  JOIN documents d ON d.id = a.document_id
`;

function toMetadata(row: any): AttachmentMetadata {
  return {
    attachmentId: row.attachment_id,
    documentId: row.document_id,
    modelId: row.model_id,
    ownerType: row.owner_type as DocumentOwnerType,
    ownerId: row.owner_id,
    title: row.title,
    filename: row.filename,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at ?? null,
  };
}

/**
 * Sanitize a client-supplied filename into a safe download name: no path
 * components, control characters or quotes.
 */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"<>:|?*]/g, "")
    .trim()
    .slice(0, 255);
  return cleaned.length > 0 ? cleaned : "document.md";
}

export function validateTitle(title: string): string {
  if (title.trim().length === 0) {
    throw new InvalidInputError("Title must not be blank");
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throw new InvalidInputError(
      `Title must be at most ${MAX_TITLE_LENGTH} characters`
    );
  }
  return title;
}

/**
 * Model documents. Phase 1: every upload creates one document owned by the
 * model plus one attachment; edits change the document in place.
 */
export class DocumentDataService extends EventEmitter {
  private pool: GramConnectionPool;
  config: DocumentsConfiguration;

  log = log4js.getLogger("DocumentDataService");

  constructor(private dal: DataAccessLayer, config: DocumentsConfiguration) {
    super();
    this.pool = dal.pool;
    this.config = config;
  }

  /**
   * Lock the live model row for the duration of the transaction. Ownership is
   * derived from this row, never from client input.
   */
  private async lockModel(client: pg.PoolClient, modelId: string) {
    const res = await client.query(
      `SELECT id FROM models WHERE id = $1::uuid AND deleted_at IS NULL FOR UPDATE`,
      [modelId]
    );
    if (res.rowCount === 0) {
      throw new NotFoundError();
    }
  }

  private async getMetadataTx(
    client: pg.PoolClient,
    modelId: string,
    attachmentId: string,
    forUpdate = false
  ): Promise<AttachmentMetadata | null> {
    const res = await client.query(
      `${SELECT_METADATA} WHERE a.id = $1::uuid AND a.model_id = $2::uuid ${
        forUpdate ? "FOR UPDATE OF a" : ""
      }`,
      [attachmentId, modelId]
    );
    return res.rows.length ? toMetadata(res.rows[0]) : null;
  }

  async getMetadata(
    modelId: string,
    attachmentId: string
  ): Promise<AttachmentMetadata | null> {
    if (!isUuid(modelId) || !isUuid(attachmentId)) return null;
    const res = await this.pool.query(
      `${SELECT_METADATA}
       JOIN models m ON m.id = a.model_id AND m.deleted_at IS NULL
       WHERE a.id = $1::uuid AND a.model_id = $2::uuid`,
      [attachmentId, modelId]
    );
    return res.rows.length ? toMetadata(res.rows[0]) : null;
  }

  /**
   * List attachment metadata for a model. Active items only, unless
   * includeDeleted is set, which adds deleted items that are still inside the
   * retention period and so can be restored.
   */
  async list(
    modelId: string,
    options: { includeDeleted?: boolean } = {}
  ): Promise<AttachmentMetadata[]> {
    if (!isUuid(modelId)) return [];
    const deletedClause = options.includeDeleted
      ? `(a.deleted_at IS NULL OR a.deleted_at > now() - make_interval(days => $2::int))`
      : `a.deleted_at IS NULL`;
    const params: any[] = [modelId];
    if (options.includeDeleted) params.push(this.config.retentionDays);

    const res = await this.pool.query(
      `${SELECT_METADATA}
       JOIN models m ON m.id = a.model_id AND m.deleted_at IS NULL
       WHERE a.model_id = $1::uuid AND ${deletedClause}
       ORDER BY d.created_at DESC, a.id DESC`,
      params
    );
    return res.rows.map(toMetadata);
  }

  /**
   * Exact-byte retrieval through an active attachment of a live model.
   */
  async getContent(
    modelId: string,
    attachmentId: string
  ): Promise<AttachmentContent | null> {
    if (!isUuid(modelId) || !isUuid(attachmentId)) return null;
    const res = await this.pool.query(
      `SELECT a.id AS attachment_id, a.document_id, a.model_id, a.deleted_at,
              d.owner_type, d.owner_id, d.title, d.filename, d.content_type,
              d.size_bytes, d.sha256, d.created_by, d.created_at,
              d.updated_by, d.updated_at, d.content
       FROM attachments a
       JOIN documents d ON d.id = a.document_id
       JOIN models m ON m.id = a.model_id AND m.deleted_at IS NULL
       WHERE a.id = $1::uuid AND a.model_id = $2::uuid AND a.deleted_at IS NULL`,
      [attachmentId, modelId]
    );
    if (res.rows.length === 0) return null;
    return { metadata: toMetadata(res.rows[0]), content: res.rows[0].content };
  }

  private prepareContent(content: Buffer) {
    if (content.length === 0) {
      throw new InvalidInputError("Document must not be empty");
    }
    if (content.length > this.config.maxFileSizeBytes) {
      throw new InvalidInputError(
        `Document exceeds the maximum size of ${this.config.maxFileSizeBytes} bytes`
      );
    }
    return {
      sha256: createHash("sha256").update(content).digest("hex"),
      size: content.length,
    };
  }

  /**
   * Attach a document to the model. A title identifies one document per model
   * (the title defaults to the sanitized filename, compared exactly):
   *
   * - same title and same content, active: nothing is written, the existing
   *   attachment is returned ("existing");
   * - same title, different content, active: the document's content is
   *   replaced in place ("replaced"), with no history;
   * - same title, removed within the retention period: the attachment is
   *   restored with the uploaded content ("restored");
   * - same title, removed past retention but not yet purged: it is cleared and
   *   the upload proceeds as new;
   * - otherwise one document owned by the model plus its attachment are
   *   created ("created").
   *
   * Runs in one transaction under the model row lock.
   */
  async create(
    modelId: string,
    doc: NewDocument,
    userId: string,
    authorize?: LockedAuthorizer
  ): Promise<CreateResult> {
    const filename = sanitizeFilename(doc.filename);
    const title = validateTitle(doc.title ?? filename);
    const { sha256, size } = this.prepareContent(doc.content);
    if (!isUuid(modelId)) throw new NotFoundError();

    const result = await this.pool.runTransaction(
      async (client): Promise<CreateResult> => {
        await this.lockModel(client, modelId);
        if (authorize) await authorize();

        const found = await client.query(
          `SELECT a.id AS attachment_id, a.document_id, a.deleted_at, d.sha256,
                  (a.deleted_at IS NOT NULL
                   AND a.deleted_at <= now() - make_interval(days => $4::int)) AS expired
           FROM documents d
           JOIN attachments a ON a.document_id = d.id AND a.model_id = $2::text::uuid
           WHERE d.owner_type = $1 AND d.owner_id = $2::text AND d.title = $3
           FOR UPDATE OF a`,
          [DocumentOwnerType.Model, modelId, title, this.config.retentionDays]
        );

        if (found.rows.length > 0) {
          const row = found.rows[0];
          const sameContent = row.sha256 === sha256;
          const done = async (
            outcome: CreateOutcome
          ): Promise<CreateResult> => ({
            attachment: (await this.getMetadataTx(
              client,
              modelId,
              row.attachment_id
            ))!,
            outcome,
          });
          const replaceContent = () =>
            client.query(
              `UPDATE documents
               SET filename = $2, size_bytes = $3, sha256 = $4, content = $5,
                   updated_by = $6, updated_at = now()
               WHERE id = $1::uuid`,
              [row.document_id, filename, size, sha256, doc.content, userId]
            );

          if (!row.deleted_at) {
            if (sameContent) return done("existing");
            await replaceContent();
            return done("replaced");
          }
          if (!row.expired) {
            if (!sameContent) await replaceContent();
            await client.query(
              `UPDATE attachments SET deleted_at = NULL WHERE id = $1::uuid`,
              [row.attachment_id]
            );
            return done("restored");
          }
          // Past retention but not yet purged: clear it so the new upload
          // can take its place.
          await client.query(`DELETE FROM attachments WHERE id = $1::uuid`, [
            row.attachment_id,
          ]);
          await client.query(`DELETE FROM documents WHERE id = $1::uuid`, [
            row.document_id,
          ]);
        }

        const docRes = await client.query(
          `INSERT INTO documents
             (owner_type, owner_id, title, filename, size_bytes, sha256, content, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
           RETURNING id`,
          [
            DocumentOwnerType.Model,
            modelId,
            title,
            filename,
            size,
            sha256,
            doc.content,
            userId,
          ]
        );
        const attRes = await client.query(
          `INSERT INTO attachments (model_id, document_id, created_by)
           VALUES ($1::uuid, $2::uuid, $3) RETURNING id`,
          [modelId, docRes.rows[0].id, userId]
        );
        return {
          attachment: (await this.getMetadataTx(
            client,
            modelId,
            attRes.rows[0].id
          ))!,
          outcome: "created",
        };
      }
    );

    if (result.outcome !== "existing") this.notifyUpdated(modelId);
    return result;
  }

  /**
   * Edit an attachment's document in place: a new title, new content, or both.
   * A no-op returns the current record without writing.
   */
  async update(
    modelId: string,
    attachmentId: string,
    changes: { title?: string; file?: { filename: string; content: Buffer } },
    userId: string,
    authorize?: LockedAuthorizer
  ): Promise<AttachmentMetadata> {
    if (!isUuid(modelId) || !isUuid(attachmentId)) throw new NotFoundError();
    const title =
      changes.title !== undefined ? validateTitle(changes.title) : undefined;
    const prepared = changes.file
      ? this.prepareContent(changes.file.content)
      : undefined;

    const { metadata, changed } = await this.pool.runTransaction(
      async (client) => {
        await this.lockModel(client, modelId);
        if (authorize) await authorize();

        const current = await this.getMetadataTx(
          client,
          modelId,
          attachmentId,
          true
        );
        if (!current || current.deletedAt) throw new NotFoundError();

        const titleChanged = title !== undefined && title !== current.title;
        const contentChanged =
          prepared !== undefined && prepared.sha256 !== current.sha256;
        if (!titleChanged && !contentChanged) {
          return { metadata: current, changed: false };
        }

        // A title identifies one document per model, so renaming onto another
        // document's title is a conflict (uploading, in contrast, replaces).
        if (titleChanged) {
          const clash = await client.query(
            `SELECT a.id AS attachment_id, a.deleted_at
             FROM documents d
             JOIN attachments a ON a.document_id = d.id AND a.model_id = $2::text::uuid
             WHERE d.owner_type = $1 AND d.owner_id = $2::text
               AND d.title = $3 AND d.id <> $4::uuid`,
            [DocumentOwnerType.Model, modelId, title, current.documentId]
          );
          if (clash.rows.length > 0) {
            throw new ConflictError(
              "A document with this title is already attached to this model",
              {
                existingAttachmentId: clash.rows[0].attachment_id,
                existingIsRemoved: clash.rows[0].deleted_at !== null,
              }
            );
          }
        }

        if (contentChanged && changes.file && prepared) {
          await client.query(
            `UPDATE documents
             SET title = $2, filename = $3, size_bytes = $4, sha256 = $5, content = $6,
                 updated_by = $7, updated_at = now()
             WHERE id = $1::uuid`,
            [
              current.documentId,
              title ?? current.title,
              sanitizeFilename(changes.file.filename),
              prepared.size,
              prepared.sha256,
              changes.file.content,
              userId,
            ]
          );
        } else {
          await client.query(
            `UPDATE documents SET title = $2, updated_by = $3, updated_at = now()
             WHERE id = $1::uuid`,
            [current.documentId, title, userId]
          );
        }
        return {
          metadata: (await this.getMetadataTx(client, modelId, attachmentId))!,
          changed: true,
        };
      }
    );

    if (changed) this.notifyUpdated(modelId);
    return metadata;
  }

  /**
   * Soft-remove an attachment. Idempotent: an already removed attachment keeps
   * its original deletion time so repeated calls never extend retention.
   * Returns false if the attachment does not exist for this model.
   */
  async remove(
    modelId: string,
    attachmentId: string,
    authorize?: LockedAuthorizer
  ): Promise<boolean> {
    if (!isUuid(modelId) || !isUuid(attachmentId)) return false;
    const found = await this.pool.runTransaction(async (client) => {
      await this.lockModel(client, modelId);
      if (authorize) await authorize();
      const res = await client.query(
        `UPDATE attachments SET deleted_at = COALESCE(deleted_at, now())
         WHERE id = $1::uuid AND model_id = $2::uuid
         RETURNING id`,
        [attachmentId, modelId]
      );
      return (res.rowCount ?? 0) > 0;
    });
    if (found) this.notifyUpdated(modelId);
    return found;
  }

  /**
   * Restore an unexpired deleted attachment. Expiry is re-evaluated after
   * locking the attachment row, so a restore racing the cleanup sweep either
   * wins (and cleanup then skips it) or finds it already purged.
   */
  async restore(
    modelId: string,
    attachmentId: string,
    authorize?: LockedAuthorizer
  ): Promise<AttachmentMetadata> {
    if (!isUuid(modelId) || !isUuid(attachmentId)) throw new NotFoundError();
    const metadata = await this.pool.runTransaction(async (client) => {
      await this.lockModel(client, modelId);
      if (authorize) await authorize();
      const current = await this.getMetadataTx(
        client,
        modelId,
        attachmentId,
        true
      );
      if (!current) throw new NotFoundError();
      if (!current.deletedAt) return current; // already active
      const expiry = await client.query(
        `SELECT $1::timestamptz > now() - make_interval(days => $2::int) AS restorable`,
        [current.deletedAt, this.config.retentionDays]
      );
      if (!expiry.rows[0].restorable) throw new NotFoundError();
      await client.query(
        `UPDATE attachments SET deleted_at = NULL WHERE id = $1::uuid`,
        [attachmentId]
      );
      return (await this.getMetadataTx(client, modelId, attachmentId))!;
    });
    this.notifyUpdated(modelId);
    return metadata;
  }

  /**
   * Soft-delete every active attachment of a model inside the caller's
   * transaction (used by model deletion).
   */
  async softDeleteForModel(client: pg.PoolClient, modelId: string) {
    await client.query(
      `UPDATE attachments SET deleted_at = now()
       WHERE model_id = $1::uuid AND deleted_at IS NULL`,
      [modelId]
    );
  }

  /**
   * One bounded cleanup sweep. Holds a transaction advisory lock so that
   * overlapping sweeps (several processes or timers) do not run concurrently;
   * the loser returns { skipped: true } without effect. Purges attachments
   * past retention first, then documents no attachment row refers to.
   */
  async cleanup(): Promise<CleanupResult> {
    const { retentionDays, cleanupBatchSize } = this.config;
    return this.pool.runTransaction(async (client) => {
      const lock = await client.query(
        `SELECT pg_try_advisory_xact_lock($1) AS locked`,
        [CLEANUP_ADVISORY_LOCK_KEY]
      );
      if (!lock.rows[0].locked) {
        return { attachmentsPurged: 0, documentsPurged: 0, skipped: true };
      }

      const att = await client.query(
        `DELETE FROM attachments
         WHERE id IN (
           SELECT id FROM attachments
           WHERE deleted_at IS NOT NULL
             AND deleted_at <= now() - make_interval(days => $1::int)
           ORDER BY deleted_at
           LIMIT $2
           FOR UPDATE SKIP LOCKED
         )`,
        [retentionDays, cleanupBatchSize]
      );

      // Lock candidate documents, then recheck references in the DELETE
      // itself, so an attachment committed meanwhile keeps its document.
      const doc = await client.query(
        `DELETE FROM documents
         WHERE id IN (
           SELECT d.id FROM documents d
           WHERE NOT EXISTS (SELECT 1 FROM attachments a WHERE a.document_id = d.id)
           ORDER BY d.id
           LIMIT $1
           FOR UPDATE OF d SKIP LOCKED
         )
         AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.document_id = documents.id)`,
        [cleanupBatchSize]
      );

      return {
        attachmentsPurged: att.rowCount ?? 0,
        documentsPurged: doc.rowCount ?? 0,
        skipped: false,
      };
    });
  }

  /** Emit a metadata-only change event; never carries document bytes. */
  notifyUpdated(modelId: string) {
    this.emit("updated-for", { modelId });
  }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}
