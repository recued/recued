import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createInboundFileCollection } from '../../collections/file/inbound-file-collection.js';
import { createFormResponseCorrections } from '../../form-response-corrections.js';
import { createFormResponseStore } from '../../storage/form-response-store.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';
import { createReceptionFormSubmissionStore } from '../../storage/reception-form-store.js';
import { ensureReceptionSchema } from '../../storage/reception-store.js';
import { deriveFormSubmissionPiiKeyFromSubDek, sealFormSubmissionField } from '../../ports/reception/form-pii.js';
import { openReceptionRecordBlob } from '../../ports/reception/open-reception-record.js';
import { createEncryptedBlobStore } from '../../storage/blob-store.js';

export const setupFormCorrections = async (db: Database.Database, shareBaseUrl: () => string, scratchRoot?: string) => {
  ensureReceptionSchema(db);
  const responses = createFormResponseStore(db);
  const submissions = createReceptionFormSubmissionStore(db);
  const key = Buffer.alloc(32, 2);
  const piiKey = deriveFormSubmissionPiiKeyFromSubDek(key);
  const getPepper = () => Buffer.alloc(32, 3);
  const original: Record<string, string> = { reference: 'ORDER-OLD', service: 'standard', other: 'Private shipment note', internal: 'owner-only' };
  const definition = { form_definition_id: 'dispatch', user_only_field_names: ['internal'], fields: [
    { name: 'reference', label: 'Order reference', type: 'text', required: true },
    { name: 'service', label: 'Delivery service', type: 'enum', required: true, values: ['standard', 'express'], value_labels: { express: 'Express delivery' } },
    { name: 'other', label: 'Shipping notes', type: 'textarea', required: false },
    { name: 'internal', label: 'Internal tracking', type: 'text', required: false },
    { name: 'website', label: 'Website', type: 'text', required: false },
  ] };
  const id = { submission_id: 'request-1', endpoint_id: 'endpoint-1' };
  const submitted_at = 1_800_000_000_000;
  let clock = submitted_at + 2;
  let paused = false;
  const blobs = scratchRoot ? createEncryptedBlobStore(join(scratchRoot, 'cas'), () => key) : undefined;
  const files = blobs && createInboundFileCollection({
    db, blobs, slug: 'received', bus: createWarehouseEventBus(),
    gate: createStorageGate({ quota: 16 * 1024 * 1024, reservePct: 0, surface: 'collection:file:received' }),
  });
  const attachmentStorage = scratchRoot && blobs && files ? { db, blobs, scratchRoot, files } : undefined;
  let metadata: Record<string, unknown> = {};
  if (files) {
    const file = await files.ingest({
      bytes: Buffer.from('Coverage expires in 2026.'), filename: 'certificate-2026.txt', mime_type: 'text/plain',
      origin: 'reception_drop', source_id: id.submission_id, now: submitted_at,
    });
    const file_id = files.attachmentLifecycle!.keepVersion(file);
    definition.fields.push({ name: 'certificate', label: 'Insurance certificate', type: 'file', required: true });
    original.certificate = file_id;
    metadata = { intake_attachment: { field_name: 'certificate', file_id, content_hash: file.hot_fields.content_hash } };
  }
  const source = submissions.insert({
    ...id,
    form_definition_id: definition.form_definition_id,
    submitted_at,
    source_ip_hash: null,
    visitor_email_encrypted: null,
    submission_blob_encrypted: (await sealFormSubmissionField({
      ...id, key: piiKey, field: 'submission_blob', plaintext: JSON.stringify({ fields: original }),
    }))!,
    schema_version: 1,
    processing_outcome: 'pending',
    metadata: { definition_snapshot: definition, ...metadata },
  });
  responses.accept({
    ...id, form_definition_id: definition.form_definition_id, definition_snapshot: definition,
    values: original, visitor: { email: 'customer@example.test' }, submitted_at, accepted_at: submitted_at + 1, metadata,
  });
  const now = () => clock;
  const isPaused = () => paused;
  const corrections = createFormResponseCorrections({
    db, responses, now, shareBaseUrl, getPepper, isPaused, attachmentStorage,
    codec: createPreapprovalCodec(() => key),
    findSubmission: submissionId => submissions.findById(submissionId),
    openOriginal: async row => (await openReceptionRecordBlob({ row, key: piiKey })).fields,
  });
  return {
    corrections, responses, submissions, source, original, id, getPepper, now, isPaused, attachmentStorage,
    setPaused: (value: boolean) => { paused = value; },
    advance: (ms: number) => { clock += ms; },
    createInput: (fields: string[] = ['reference', 'service']) =>
      ({ submission_id: id.submission_id, correction_id: randomUUID(), field_names: fields }),
  };
};
