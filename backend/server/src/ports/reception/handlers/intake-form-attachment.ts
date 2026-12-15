import type Database from 'better-sqlite3';
import type { IncomingMessage } from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import {
  DROP_LINK_ALLOWED_MIME_TYPES,
  DROP_LINK_SIZE_CAP_DEFAULT_BYTES,
  type IntakeFormConfigField,
} from '@recued/contracts';
import {
  inboundFileRecordId, sanitizeFileDisplayName, type InboundFileCollection, type StoredFileIngestInput,
} from '../../../collections/file/inbound-file-collection.js';
import type { BlobStore } from '../../../storage/blob-store.js';
import { fileLibraryVersionId, fileLibraryVersionKey } from '../../../storage/file-attachment-lifecycle.js';
import type { FormSubmissionSourceInsertResult, FormSubmissionSummary } from '../../../storage/reception-form-store.js';
import { sanitizeFilename, stageDropBlobStream, type StagedDropBlob } from '../drop-blob-storage.js';
import { extractMultipartBoundary, parseMultipartForm } from '../multipart-form.js';

export interface IntakeAttachmentStorage {
  readonly db: Database.Database;
  readonly blobs: BlobStore;
  readonly scratchRoot: string;
  readonly files: InboundFileCollection;
}

export const intakeAttachmentField = (visibleFields: ReadonlyArray<IntakeFormConfigField>): IntakeFormConfigField | undefined => {
  const fields = visibleFields.filter(field => field.type === 'file');
  return fields.length === 1 ? fields[0] : undefined;
};

export class IntakeAttachmentError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface IntakeAttachmentUpload {
  readonly filename: string;
  readonly blob: StagedDropBlob;
  readonly mimeType: string;
}

interface IntakeAttachmentIds {
  readonly libraryId: string;
  readonly fileId: string;
}

/** Use the exact version's address in the sealed response and recipe context. */
export const intakeAttachmentIds = (submissionId: string, upload: IntakeAttachmentUpload, now: number): IntakeAttachmentIds => {
  const libraryId = inboundFileRecordId('reception_drop', submissionId);
  const versionKey = fileLibraryVersionKey(libraryId, {
    received_at: now, size_bytes: upload.blob.size_bytes,
    hot_fields: { content_hash: upload.blob.content_hash, mime_type: upload.mimeType },
  });
  return { libraryId, fileId: fileLibraryVersionId(versionKey, sanitizeFileDisplayName(upload.filename)) };
};

export const intakeSubmissionKey = (endpointId: string, nonce: string): string => {
  const bytes = createHash('sha256').update(JSON.stringify(['intake-form-attachment', endpointId, nonce]))
    .digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/** Stored as a keyed fingerprint so guesses about short answers cannot be
 * tested against the receipt without the server's secret. */
export const intakeAttachmentFingerprint = (
  pepper: Buffer, params: URLSearchParams, upload: IntakeAttachmentUpload | undefined,
): string => createHmac('sha256', pepper).update(JSON.stringify([
  'intake-form-attachment', [...params],
  upload ? [upload.filename, upload.mimeType, upload.blob.size_bytes, upload.blob.content_hash] : null,
])).digest('hex');

export const readIntakeAttachmentBody = async (input: {
  req: IncomingMessage;
  fileField: string;
  textFields: ReadonlySet<string>;
  maxTextBytes: number;
  storage: IntakeAttachmentStorage;
  nonceField?: string;
  authorizeFile: (nonce: string | null) => boolean;
}): Promise<{ params: URLSearchParams; upload?: IntakeAttachmentUpload }> => {
  const boundary = extractMultipartBoundary(input.req.headers['content-type']);
  if (!boundary) {
    throw new IntakeAttachmentError('Reload the form to upload an attachment.', 415);
  }
  const params = new URLSearchParams();
  const nonceField = input.nonceField ?? 'form_nonce';
  const read: { staged?: StagedDropBlob; upload?: IntakeAttachmentUpload } = {};
  try {
    await parseMultipartForm({
      req: input.req, boundary, fileField: input.fileField, textFields: input.textFields, maxTextBytes: input.maxTextBytes,
      onTextField(name, value) {
        if (name === nonceField && params.has(name)) throw new IntakeAttachmentError('Reload the form and try again.', 400);
        params.append(name, value);
      },
      async onFilePart(part) {
        if (!input.authorizeFile(params.get(nonceField))) {
          throw new IntakeAttachmentError('This form is stale. Please reload the page and try again.', 400);
        }
        // Browsers send an empty file part when an optional field is blank.
        if (part.filename === '') {
          for await (const chunk of part.stream) {
            if (chunk.length) throw new IntakeAttachmentError('Choose an attachment with a valid name.', 400);
          }
          return;
        }
        const filename = part.filename === null ? null : sanitizeFilename(part.filename);
        if (!filename) throw new IntakeAttachmentError('Choose an attachment with a valid name.', 400);
        const mimeType = part.content_type?.split(';')[0]?.trim().toLowerCase() ?? '';
        if (!DROP_LINK_ALLOWED_MIME_TYPES.some(type => type === mimeType)) {
          throw new IntakeAttachmentError('This type of attachment is not accepted.', 415);
        }
        const staged = await stageDropBlobStream(part.stream, {
          drop_blobs_root: input.storage.scratchRoot, size_cap_bytes: DROP_LINK_SIZE_CAP_DEFAULT_BYTES,
        });
        read.staged = staged;
        if (staged.mime_detected !== mimeType) {
          throw new IntakeAttachmentError('The attachment does not match its file type.', 415);
        }
        read.upload = { filename, blob: staged, mimeType };
      },
    });
    return { params, upload: read.upload };
  } catch (error) {
    await read.staged?.dispose();
    throw error;
  }
};

export const prepareIntakeAttachment = async (
  storage: IntakeAttachmentStorage, submissionId: string, upload: IntakeAttachmentUpload, now: number,
): Promise<StoredFileIngestInput> => {
  const blob = await upload.blob.put(storage.blobs);
  return {
    storage_ref: { kind: 'cas', blob_hash: blob.content_hash },
    content_hash: blob.content_hash, size_bytes: blob.size_bytes,
    filename: upload.filename, mime_type: upload.mimeType,
    origin: 'reception_drop', source_id: submissionId, scan_status: 'unscanned', now,
  };
};

export type IntakeAttachmentInsertResult = FormSubmissionSourceInsertResult
  | { readonly replay: FormSubmissionSummary };

/** Retain an exact file version in the same commit as the evidence that names
 * it. The evidence writer throws when the enclosing request can no longer land. */
export const commitRetainedIntakeAttachment = <T>(
  storage: IntakeAttachmentStorage,
  file: StoredFileIngestInput,
  ids: IntakeAttachmentIds | undefined,
  writeEvidence: () => T,
): T => {
  let result: T;
  storage.files.ingestStored(file, publish => storage.db.transaction(() => {
    result = writeEvidence();
    if (!storage.files.gate.canWrite(file.size_bytes!).ok) {
      throw new IntakeAttachmentError('There is not enough storage for this attachment. Try again later.', 503);
    }
    const record = publish();
    if (!ids || record.record_id !== ids.libraryId
      || storage.files.attachmentLifecycle?.keepVersion(record) !== ids.fileId) {
      throw new Error('Intake attachment address changed during publication');
    }
    return record;
  }).immediate());
  return result!;
};

class IntakeInsertRefused extends Error {
  constructor(readonly result: Exclude<IntakeAttachmentInsertResult, { row: FormSubmissionSummary }>) {
    super('Intake submission was not inserted');
  }
}

/** The warehouse record and sealed answers share the same SQLite commit.
 * ingestStored publishes file events only after this transaction returns. */
export const commitIntakeAttachmentSubmission = (
  storage: IntakeAttachmentStorage,
  file: StoredFileIngestInput | undefined,
  ids: IntakeAttachmentIds | undefined,
  insert: () => IntakeAttachmentInsertResult,
): IntakeAttachmentInsertResult => {
  if (!file) return storage.db.transaction(insert).immediate();
  try {
    return commitRetainedIntakeAttachment(storage, file, ids, () => {
      const written = insert();
      if (!('row' in written)) throw new IntakeInsertRefused(written);
      return written;
    });
  } catch (error) {
    if (error instanceof IntakeInsertRefused) return error.result;
    throw error;
  }
};
