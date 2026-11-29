/** 2026-11-28 — what the visitor sent behind a turned-away Reception request, for the owner's Remove
 *  (`reception.inbox.remove`) and their export (`reception.inbox.export`).
 *
 *  The owner: *"if an inbox file is already becoming a data->file, then it should not be removed along with
 *  the purge. though we can offer per entry removal to remove the linked file together? that way user can
 *  clean up the linked files on entries that don't matter anymore when purge is off"*.
 *
 *  A request points at one of two records the visitor's details live in:
 *  - a form post or booking request (`reception_form_submission`): `used` once something was made from it
 *    (`resolved_target_id`), and then it never goes;
 *  - a drop (`reception_drop_blob_metadata`): the visitor's sealed email, name and note, and the file. When
 *    the drop link saved the file to Data → Files, the record names it (`data_file_entity_id`). ⛔ Nothing
 *    here deletes that file: it is the owner's file in Data → Files, and only Data → Files' own delete takes
 *    it. Deleting a drop's record leaves it there. */
import type { ReceptionInboxExportDrop } from '@recued/contracts';
import type { ReceptionVisitorRecords } from './reception-inbox-handler.js';
import { openDropBlobPiiField } from './ports/reception/drop-pii.js';
import type { DropBlobStore, DropBlobSummary } from './storage/reception-drop-store.js';
import type { FormSubmissionStore } from './storage/reception-form-store.js';

export const composeReceptionVisitorRecords = (stores: {
  readonly submissions?: Pick<FormSubmissionStore, 'findById' | 'deleteUnresolved'>;
  readonly drops?: Pick<DropBlobStore, 'findById' | 'deleteRecord'>;
}): ReceptionVisitorRecords => ({
  find: (record_id) => {
    const post = stores.submissions?.findById(record_id) ?? null;
    if (post !== null) return { kind: 'form_post', used: post.resolved_target_id !== null };
    const drop = stores.drops?.findById(record_id) ?? null;
    if (drop === null) return null;
    return {
      kind: 'drop',
      file: drop.data_file_entity_id !== null ? { record_id: drop.data_file_entity_id, filename: drop.filename_sanitized } : null,
    };
  },
  delete: (record_id) =>
    (stores.submissions?.deleteUnresolved(record_id) ?? false) || (stores.drops?.deleteRecord(record_id) ?? false),
});

/** A drop, opened for the owner's export: what the visitor sent with the file, and the file as Data → Files
 *  holds it. Null when the record is not a drop; throws when a sealed field cannot be opened. */
export const openReceptionDrop = async (
  deps: { readonly find: (record_id: string) => DropBlobSummary | null; readonly key: () => Uint8Array },
  record_id: string,
): Promise<ReceptionInboxExportDrop | null> => {
  const row = deps.find(record_id);
  if (row === null) return null;
  const key = deps.key();
  const open = (field: 'visitor_email' | 'visitor_name' | 'visitor_description', ciphertext: string | null) =>
    openDropBlobPiiField({ key, endpoint_id: row.endpoint_id, blob_id: row.blob_id, field, ciphertext });
  const [visitor_email, visitor_name, visitor_note] = await Promise.all([
    open('visitor_email', row.visitor_email_encrypted),
    open('visitor_name', row.visitor_name_encrypted),
    open('visitor_description', row.visitor_description_encrypted),
  ]);
  return {
    filename: row.filename_sanitized,
    mime_type: row.mime_type_detected || row.mime_type_reported,
    size_bytes: row.size_bytes,
    received_at: row.uploaded_at,
    visitor_email,
    visitor_name,
    visitor_note,
    file_record_id: row.data_file_entity_id,
  };
};
