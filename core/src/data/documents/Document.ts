export enum DocumentOwnerType {
  Model = "model",
}

/**
 * Metadata for an attachment together with its document. Never carries the
 * document bytes.
 */
export interface AttachmentMetadata {
  attachmentId: string;
  documentId: string;
  modelId: string;
  ownerType: DocumentOwnerType;
  ownerId: string;
  title: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  createdBy: string;
  createdAt: Date;
  updatedBy: string;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface AttachmentContent {
  metadata: AttachmentMetadata;
  content: Buffer;
}

export interface NewDocument {
  title?: string;
  filename: string;
  content: Buffer;
}
