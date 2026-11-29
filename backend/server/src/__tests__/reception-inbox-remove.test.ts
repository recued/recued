/** 2026-11-28 — Remove one turned-away Reception request (`reception.inbox.remove`), and a drop in the export.
 *  The owner: "if an inbox file is already becoming a data->file, then it should not be removed along with
 *  the purge. though we can offer per entry removal to remove the linked file together?" Over the real
 *  subview, form-post and drop stores, through `composeReceptionVisitorRecords` as the server composes it. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import { createReceptionFormSubmissionStore } from '../storage/reception-form-store.js';
import { createReceptionDropBlobStore } from '../storage/reception-drop-store.js';
import { createReceptionInboxSubviewStore } from '../storage/reception-inbox-subview-store.js';
import { sealDropBlobPiiField } from '../ports/reception/drop-pii.js';
import { composeReceptionVisitorRecords, openReceptionDrop } from '../reception-visitor-records.js';
import { handleReceptionInboxExport, handleReceptionInboxRemove } from '../reception-inbox-handler.js';

const NOW = 2_000_000_000_000;
const owner = { instance_id: 'owner-webclient' };
const KEY = new Uint8Array(32).fill(7);
const databases: Database.Database[] = [];
afterEach(() => { while (databases.length > 0) databases.pop()!.close(); });

const world = (open: unknown[] = []) => {
  const db = new Database(':memory:');
  databases.push(db);
  ensureReceptionSchema(db);
  const submissions = createReceptionFormSubmissionStore(db);
  const drops = createReceptionDropBlobStore(db);
  const subview = createReceptionInboxSubviewStore(db);
  const post = (submission_id: string) => submissions.insert({
    submission_id, endpoint_id: 'ep-form', form_definition_id: 'fd-1', submitted_at: NOW - 9_000, source_ip_hash: 'ip-hash',
    visitor_email_encrypted: 'CIPHERTEXT-EMAIL', submission_blob_encrypted: 'CIPHERTEXT-BLOB', schema_version: 1, processing_outcome: 'pending',
  });
  const drop = async (blob_id: string, file_record_id: string | null, visitor?: { email: string; name: string; note: string }) => {
    const seal = (field: 'visitor_email' | 'visitor_name' | 'visitor_description', plaintext: string | undefined) =>
      sealDropBlobPiiField({ key: KEY, endpoint_id: 'ep-drop', blob_id, field, plaintext });
    drops.insert({
      blob_id, endpoint_id: 'ep-drop', uploaded_at: NOW - 8_000, source_ip_hash: null,
      visitor_email_encrypted: await seal('visitor_email', visitor?.email),
      visitor_name_encrypted: await seal('visitor_name', visitor?.name),
      visitor_description_encrypted: await seal('visitor_description', visitor?.note),
      filename_sanitized: `${blob_id}.pdf`, mime_type_reported: 'application/pdf', mime_type_detected: 'application/pdf',
      size_bytes: 1234, content_hash: `hash-${blob_id}`, storage_path: `hash-${blob_id}`, processing_outcome: 'pending',
    });
    drops.markProcessed({ blob_id, outcome: 'processed', data_file_entity_id: file_record_id });
  };
  const decline = (hold_id: string, record: string) => subview.record({
    hold_id, status: 'dismissed', top_tier_kind: 'task', source_record_ref: record, dismissed_at: NOW - 1_000, reason: 'not for us',
  });
  const activities: Array<{ action: string; detail?: string; reserve?: boolean }> = [];
  const deps = {
    subviewStore: subview,
    checkpointStore: { list: async () => open },
    visitorRecords: composeReceptionVisitorRecords({ submissions, drops }),
    openRecord: async () => null,
    openDrop: (id: string) => openReceptionDrop({ find: (record_id) => drops.findById(record_id), key: () => KEY }, id),
    auditLog: { logActivity: async (a: { action: string; detail?: string; reserve?: boolean }) => { activities.push(a); } },
    now: () => NOW,
  } as never;
  const rows = () => (db.prepare('SELECT hold_id FROM reception_inbox_subview ORDER BY hold_id').all() as Array<{ hold_id: string }>)
    .map((r) => r.hold_id);
  const has = (table: string, column: string, id: string) =>
    db.prepare(`SELECT 1 FROM ${table} WHERE ${column} = ?`).get(id) !== undefined;
  return { db, submissions, drops, subview, post, drop, decline, activities, deps, rows, has };
};

describe('2026-11-28 — Remove one turned-away request', () => {
  it('a form post: the preview changes nothing; Remove deletes what the visitor sent, then the request', async () => {
    const w = world(); w.post('sub-1'); w.decline('h-1', 'sub-1');
    const preview = await handleReceptionInboxRemove(w.deps, { hold_id: 'h-1', preview: true }, owner);
    expect(preview).toEqual({ hold_id: 'h-1', removed: false, details: { kind: 'form_post', goes: true }, file: null });
    expect(w.rows()).toEqual(['h-1']);
    expect(w.has('reception_form_submission', 'submission_id', 'sub-1')).toBe(true);
    expect(w.activities).toEqual([]);
    const done = await handleReceptionInboxRemove(w.deps, { hold_id: 'h-1' }, owner);
    expect(done).toEqual({ hold_id: 'h-1', removed: true, details: { kind: 'form_post', goes: true }, file: null });
    expect(w.rows()).toEqual([]);
    expect(w.has('reception_form_submission', 'submission_id', 'sub-1')).toBe(false);
    // One activity: whether what the visitor sent went, never what it was.
    expect(w.activities).toEqual([expect.objectContaining({ action: 'reception.inbox.removed', reserve: true,
      detail: JSON.stringify({ details_deleted: true }) })]);
  });

  it('⛔ a drop: its record goes, and its file in Data → Files is named, never deleted here', async () => {
    const w = world(); await w.drop('blob-1', 'file-1'); w.decline('h-drop', 'blob-1');
    const done = await handleReceptionInboxRemove(w.deps, { hold_id: 'h-drop' }, owner);
    expect(done).toEqual({ hold_id: 'h-drop', removed: true, details: { kind: 'drop', goes: true },
      file: { record_id: 'file-1', filename: 'blob-1.pdf' } });
    expect(w.has('reception_drop_blob_metadata', 'blob_id', 'blob-1')).toBe(false);
    // A drop whose link saved no file to Data → Files: no file to name.
    await w.drop('blob-2', null); w.decline('h-drop-2', 'blob-2');
    expect((await handleReceptionInboxRemove(w.deps, { hold_id: 'h-drop-2', preview: true }, owner)).file).toBeNull();
  });

  it('what the visitor sent stays where something needs it; the request still goes', async () => {
    const open = [{ checkpoint_id: 'cp-open', step_state: { review: { input: { metadata: { reception_form_submission_id: 'sub-open' } } } } }];
    const w = world(open);
    w.post('sub-made'); w.submissions.markProcessed({ submission_id: 'sub-made', outcome: 'processed', resolved: { kind: 'task', id: 'task-1' } });
    w.decline('h-made', 'sub-made');
    w.post('sub-shared'); w.decline('h-shared-a', 'sub-shared'); w.decline('h-shared-b', 'sub-shared');
    w.post('sub-open'); w.decline('h-open', 'sub-open');
    await w.drop('blob-shared', 'file-9'); w.decline('h-drop-a', 'blob-shared'); w.decline('h-drop-b', 'blob-shared');
    const cases: Array<[string, string, string]> = [
      ['h-made', 'used', 'sub-made'], ['h-shared-a', 'another_request', 'sub-shared'], ['h-open', 'waiting', 'sub-open'],
      ['h-drop-a', 'another_request', 'blob-shared']];
    for (const [hold_id, why, record] of cases) {
      const done = await handleReceptionInboxRemove(w.deps, { hold_id }, owner);
      expect(done.removed, hold_id).toBe(true);
      expect(done.details, hold_id).toMatchObject({ goes: false, stays_because: why });
      const table = record.startsWith('blob') ? ['reception_drop_blob_metadata', 'blob_id'] : ['reception_form_submission', 'submission_id'];
      expect(w.has(table[0]!, table[1]!, record), hold_id).toBe(true);
    }
    // The last request pointing at the shared post takes it with it.
    expect((await handleReceptionInboxRemove(w.deps, { hold_id: 'h-shared-b' }, owner)).details).toEqual({ kind: 'form_post', goes: true });
    expect(w.has('reception_form_submission', 'submission_id', 'sub-shared')).toBe(false);
    // An approval or a quote: only the request goes.
    w.decline('h-approval', 'intent-1');
    expect(await handleReceptionInboxRemove(w.deps, { hold_id: 'h-approval' }, owner))
      .toEqual({ hold_id: 'h-approval', removed: true, details: null, file: null });
  });

  it('⛔ refuses a kept request, a stranger, a bad value and an unknown one, and changes nothing', async () => {
    const w = world(); w.post('sub-1'); w.decline('h-1', 'sub-1');
    w.subview.keep!({ hold_id: 'h-1', keep: true, by: 'owner', now: NOW });
    await expect(handleReceptionInboxRemove(w.deps, { hold_id: 'h-1' }, owner)).rejects.toMatchObject({ code: 'request_kept' });
    await expect(handleReceptionInboxRemove(w.deps, { hold_id: 'h-1', preview: true }, owner)).rejects.toMatchObject({ code: 'request_kept' });
    await expect(handleReceptionInboxRemove(w.deps, { hold_id: 'h-1' }, undefined)).rejects.toMatchObject({ code: 'permission_denied' });
    await expect(handleReceptionInboxRemove(w.deps, { hold_id: 'h-1', preview: 'yes' } as never, owner)).rejects.toMatchObject({ code: 'bad_request' });
    await expect(handleReceptionInboxRemove(w.deps, { hold_id: '' }, owner)).rejects.toMatchObject({ code: 'bad_request' });
    await expect(handleReceptionInboxRemove(w.deps, { hold_id: 'h-9' }, owner)).rejects.toMatchObject({ code: 'hold_not_found' });
    expect(w.rows()).toEqual(['h-1']);
    expect(w.has('reception_form_submission', 'submission_id', 'sub-1')).toBe(true);
    // Released, it goes.
    w.subview.keep!({ hold_id: 'h-1', keep: false, by: 'owner', now: NOW });
    expect((await handleReceptionInboxRemove(w.deps, { hold_id: 'h-1' }, owner)).removed).toBe(true);
  });

  it('⛔ deletes what the visitor sent before the request: a stop between leaves a request the next Remove takes', async () => {
    const w = world(); w.post('sub-1'); w.decline('h-1', 'sub-1');
    let fail = true;
    const store = { ...w.subview, find: w.subview.find!, countForRecord: w.subview.countForRecord!,
      remove: (ids: readonly string[]) => { if (fail) throw new Error('stopped'); return w.subview.remove!(ids); } };
    const deps = { ...(w.deps as object), subviewStore: store } as never;
    await expect(handleReceptionInboxRemove(deps, { hold_id: 'h-1' }, owner)).rejects.toThrow('stopped');
    expect(w.has('reception_form_submission', 'submission_id', 'sub-1')).toBe(false);
    expect(w.rows()).toEqual(['h-1']);
    fail = false;
    expect(await handleReceptionInboxRemove(deps, { hold_id: 'h-1' }, owner))
      .toEqual({ hold_id: 'h-1', removed: true, details: null, file: null });
  });

  it('a drop still waiting to be read is never deleted: it has no request to remove', async () => {
    const w = world();
    w.drops.insert({ blob_id: 'blob-new', endpoint_id: 'ep-drop', uploaded_at: NOW, source_ip_hash: null, visitor_email_encrypted: null,
      visitor_name_encrypted: null, visitor_description_encrypted: null, filename_sanitized: 'new.pdf', mime_type_reported: 'application/pdf',
      mime_type_detected: 'application/pdf', size_bytes: 1, content_hash: 'hash-new', storage_path: 'hash-new', processing_outcome: 'pending' });
    expect(w.drops.deleteRecord('blob-new')).toBe(false);
    expect(w.has('reception_drop_blob_metadata', 'blob_id', 'blob-new')).toBe(true);
  });

  it('a store without the method answers not_configured; without the records, only the request goes', async () => {
    const w = world(); w.post('sub-1'); w.decline('h-1', 'sub-1');
    const { find: _f, ...older } = w.subview; void _f;
    await expect(handleReceptionInboxRemove({ ...(w.deps as object), subviewStore: older } as never, { hold_id: 'h-1' }, owner))
      .rejects.toMatchObject({ code: 'not_configured' });
    const { visitorRecords: _v, ...bare } = w.deps as { visitorRecords: unknown }; void _v;
    expect(await handleReceptionInboxRemove(bare as never, { hold_id: 'h-1' }, owner)).toEqual({ hold_id: 'h-1', removed: true, details: null, file: null });
    expect(w.has('reception_form_submission', 'submission_id', 'sub-1')).toBe(true);
  });
});

describe('2026-11-28 — a drop in the export', () => {
  it('opens what the visitor sent with the file, and names the file in Data → Files', async () => {
    const w = world();
    await w.drop('blob-1', 'file-1', { email: 'ann@example.com', name: 'Ann', note: 'Our signed contract' });
    await w.drop('blob-2', null);
    w.decline('h-1', 'blob-1'); w.decline('h-2', 'blob-2'); w.decline('h-3', 'intent-1');
    const exported = await handleReceptionInboxExport(w.deps, undefined, owner);
    const byHold = Object.fromEntries(exported.items.map((item) => [item.hold_id, item]));
    expect(byHold['h-1']).toMatchObject({ details: null, drop: { filename: 'blob-1.pdf', mime_type: 'application/pdf', size_bytes: 1234,
      received_at: NOW - 8_000, visitor_email: 'ann@example.com', visitor_name: 'Ann', visitor_note: 'Our signed contract', file_record_id: 'file-1' } });
    expect(byHold['h-1']!.details_note).toBeUndefined();
    expect(byHold['h-2']!.drop).toMatchObject({ visitor_email: null, visitor_name: null, visitor_note: null, file_record_id: null });
    expect(byHold['h-3']).toMatchObject({ details: null, details_note: 'not_a_form_post' });
    expect(byHold['h-3']!.drop).toBeUndefined();
  });

  it('a drop sealed with another key reads unreadable, and the export goes on', async () => {
    const w = world();
    await w.drop('blob-1', 'file-1', { email: 'ann@example.com', name: 'Ann', note: 'x' });
    w.decline('h-1', 'blob-1');
    const other = { ...(w.deps as object),
      openDrop: (id: string) => openReceptionDrop({ find: (record_id) => w.drops.findById(record_id), key: () => new Uint8Array(32).fill(9) }, id) } as never;
    const exported = await handleReceptionInboxExport(other, undefined, owner);
    expect(exported.items[0]).toMatchObject({ hold_id: 'h-1', details: null, details_note: 'unreadable' });
    expect(exported.items[0]!.drop).toBeUndefined();
  });
});
