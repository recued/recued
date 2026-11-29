/** D-173 D10, built 2026-11-28 (the owner: "Build all four, with cleanup off by default. For export, one
 *  JSON file fine") — the cleanup of turned-away Reception requests, "Keep this request", and the export,
 *  over the real subview and submission stores. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReceptionRecordOpenResult } from '@recued/contracts';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import { createReceptionFormSubmissionStore } from '../storage/reception-form-store.js';
import { createReceptionInboxSubviewStore } from '../storage/reception-inbox-subview-store.js';
import { createReceptionDropBlobStore } from '../storage/reception-drop-store.js';
import { composeReceptionVisitorRecords } from '../reception-visitor-records.js';
import { composeReceptionInboxCleanup, runReceptionInboxCleanup } from '../reception-inbox-cleanup.js';
import {
  handleReceptionInboxExport,
  handleReceptionInboxKeep,
  handleReceptionInboxList,
} from '../reception-inbox-handler.js';

const DAY = 86_400_000;
const NOW = 2_000_000_000_000;
const owner = { instance_id: 'owner-webclient' };
const databases: Database.Database[] = [];
afterEach(() => { while (databases.length > 0) databases.pop()!.close(); });

const world = () => {
  const db = new Database(':memory:');
  databases.push(db);
  ensureReceptionSchema(db);
  const submissions = createReceptionFormSubmissionStore(db);
  const drops = createReceptionDropBlobStore(db);
  const subview = createReceptionInboxSubviewStore(db);
  /** What the visitor sent, deleted as the server composes it (form posts and drops' records). */
  const records = composeReceptionVisitorRecords({ submissions, drops });
  const drop = (blob_id: string, file_record_id: string | null) => {
    drops.insert({ blob_id, endpoint_id: 'ep-drop', uploaded_at: NOW - 200 * DAY, source_ip_hash: null, visitor_email_encrypted: 'SEALED-EMAIL',
      visitor_name_encrypted: 'SEALED-NAME', visitor_description_encrypted: null, filename_sanitized: `${blob_id}.pdf`,
      mime_type_reported: 'application/pdf', mime_type_detected: 'application/pdf', size_bytes: 10, content_hash: `h-${blob_id}`,
      storage_path: `h-${blob_id}`, processing_outcome: 'pending' });
    drops.markProcessed({ blob_id, outcome: 'processed', data_file_entity_id: file_record_id });
  };
  const post = (submission_id: string) => submissions.insert({
    submission_id, endpoint_id: 'ep-form', form_definition_id: 'fd-1', submitted_at: NOW - 200 * DAY, source_ip_hash: 'ip-hash',
    visitor_email_encrypted: 'CIPHERTEXT-EMAIL', submission_blob_encrypted: 'CIPHERTEXT-BLOB', schema_version: 1, processing_outcome: 'pending',
  });
  const decline = (hold_id: string, record: string, daysAgo: number) => subview.record({
    hold_id, status: 'dismissed', top_tier_kind: 'task', source_record_ref: record, dismissed_at: NOW - daysAgo * DAY, reason: 'not for us',
  });
  const activities: Array<{ action: string; detail?: string; reserve?: boolean }> = [];
  const auditLog = { logActivity: async (a: { action: string; detail?: string; reserve?: boolean }) => { activities.push(a); } };
  const rows = () => (db.prepare('SELECT hold_id FROM reception_inbox_subview ORDER BY hold_id').all() as Array<{ hold_id: string }>).map((r) => r.hold_id);
  const posts = () => (db.prepare('SELECT submission_id FROM reception_form_submission ORDER BY submission_id').all() as Array<{ submission_id: string }>)
    .map((r) => r.submission_id);
  const dropsLeft = () => (db.prepare('SELECT blob_id FROM reception_drop_blob_metadata ORDER BY blob_id').all() as Array<{ blob_id: string }>)
    .map((r) => r.blob_id);
  return { db, submissions, drops, records, subview, post, drop, decline, activities, auditLog, rows, posts, dropsLeft };
};

/** Every case the cleanup must tell apart, a year after each was turned away. */
const everyCase = (w: ReturnType<typeof world>) => {
  w.post('sub-declined'); w.decline('h-declined', 'sub-declined', 365);
  // One the owner accepted: a task points back at it.
  w.post('sub-made'); w.submissions.markProcessed({ submission_id: 'sub-made', outcome: 'processed', resolved: { kind: 'task', id: 'task-1' } });
  w.decline('h-made', 'sub-made', 365);
  // One the owner keeps.
  w.post('sub-kept'); w.decline('h-kept', 'sub-kept', 365);
  w.subview.keep!({ hold_id: 'h-kept', keep: true, by: 'owner', now: NOW - 300 * DAY });
  // Two inbox items point at one record; one is recent.
  w.post('sub-shared'); w.decline('h-shared-old', 'sub-shared', 365); w.decline('h-shared-new', 'sub-shared', 2);
  // An open request still waits on this one.
  w.post('sub-open'); w.decline('h-open-old', 'sub-open', 365);
  // A drop: its record (the visitor's sealed email, name and note) goes; its file in Data → Files is not
  // this pass's to touch.
  w.drop('drop-1', 'file-1'); w.decline('h-drop', 'drop-1', 365);
  // A drop another request still points at, one the owner keeps: its record stays.
  w.drop('drop-kept', 'file-2'); w.decline('h-drop-old', 'drop-kept', 365); w.decline('h-drop-kept', 'drop-kept', 365);
  w.subview.keep!({ hold_id: 'h-drop-kept', keep: true, by: 'owner', now: NOW - 300 * DAY });
  // An approval: only its inbox entry goes.
  w.decline('h-approval', 'intent-1', 365);
};
const checkpoints = { list: async () => [{ checkpoint_id: 'cp-1', step_state: { review: { input: { metadata: { reception_form_submission_id: 'sub-open' } } } } }] as never };

describe('D-173 D10 — the cleanup of turned-away requests', () => {
  it('⛔ is OFF by default: a year on, nothing is cleared', async () => {
    const w = world(); everyCase(w);
    const before = { rows: w.rows(), posts: w.posts(), drops: w.dropsLeft() };
    for (const days of [0, undefined, 'ninety', -3]) {
      expect(await runReceptionInboxCleanup({ subviewStore: w.subview as never, readDays: () => days, checkpointStore: checkpoints,
        deleteVisitorRecord: (id) => w.records.delete(id), auditLog: w.auditLog, now: () => NOW }))
        .toEqual({ days: 0, cleared: 0, details_deleted: 0 });
    }
    expect({ rows: w.rows(), posts: w.posts(), drops: w.dropsLeft() }).toEqual(before);
    expect(w.activities).toEqual([]);
  });

  it('on, clears what is past its days, with what the visitor sent only where nothing else needs it', async () => {
    const w = world(); everyCase(w);
    const result = await runReceptionInboxCleanup({ subviewStore: w.subview as never, readDays: () => 90, checkpointStore: checkpoints,
      deleteVisitorRecord: (id) => w.records.delete(id), auditLog: w.auditLog, now: () => NOW });
    expect(result).toEqual({ days: 90, cleared: 7, details_deleted: 2 });
    // The kept ones and the recent one stay in the inbox.
    expect(w.rows()).toEqual(['h-drop-kept', 'h-kept', 'h-shared-new']);
    // Only the plain turned-away post went: the accepted one, the kept one, the shared one and the open
    // one keep their records.
    expect(w.posts()).toEqual(['sub-kept', 'sub-made', 'sub-open', 'sub-shared']);
    // The cleared drop's record went; the one a kept request points at stays.
    expect(w.dropsLeft()).toEqual(['drop-kept']);
    expect(w.activities).toEqual([expect.objectContaining({ action: 'reception.inbox.cleaned', reserve: true,
      detail: JSON.stringify({ days: 90, cleared: 7, details_deleted: 2 }) })]);
  });

  it('⛔ deletes what the visitor sent before the inbox entries: a stop between leaves entries the next pass clears', async () => {
    const w = world();
    w.post('sub-1'); w.decline('h-1', 'sub-1', 365);
    let fail = true;
    const store = { ...w.subview, listClearable: w.subview.listClearable!, countForRecord: w.subview.countForRecord!,
      remove: (ids: readonly string[]) => { if (fail) throw new Error('stopped'); return w.subview.remove!(ids); } };
    const run = () => runReceptionInboxCleanup({ subviewStore: store, readDays: () => 30, checkpointStore: checkpoints,
      deleteVisitorRecord: (id) => w.records.delete(id), now: () => NOW });
    await expect(run()).rejects.toThrow('stopped');
    // The details are gone; the entry still points at nothing.
    expect(w.posts()).toEqual([]);
    expect(w.rows()).toEqual(['h-1']);
    fail = false;
    expect(await run()).toEqual({ days: 30, cleared: 1, details_deleted: 0 });
    expect(w.rows()).toEqual([]);
  });

  it('as the server composes it: with the drop store, a cleared drop takes its record; without it, the record stays', async () => {
    const config = { get: () => 90 } as never;
    const w = world(); w.drop('drop-1', 'file-1'); w.decline('h-drop', 'drop-1', 365);
    const run = composeReceptionInboxCleanup({ db: w.db, submissions: w.submissions, drops: w.drops, checkpointStore: checkpoints,
      runtimeConfig: config, now: () => NOW });
    expect(await run()).toEqual({ days: 90, cleared: 1, details_deleted: 1 });
    expect(w.dropsLeft()).toEqual([]);
    const older = world(); older.drop('drop-1', 'file-1'); older.decline('h-drop', 'drop-1', 365);
    const before = composeReceptionInboxCleanup({ db: older.db, submissions: older.submissions, checkpointStore: checkpoints,
      runtimeConfig: config, now: () => NOW });
    expect(await before()).toEqual({ days: 90, cleared: 1, details_deleted: 0 });
    expect(older.dropsLeft()).toEqual(['drop-1']);
  });

  it('keeps a request: idempotent, released on request, and while kept never listed to clear nor removed', () => {
    const w = world();
    w.decline('h-1', 'sub-1', 400); w.decline('h-2', 'sub-2', 400);
    expect(w.subview.keep!({ hold_id: 'h-1', keep: true, by: 'owner', now: NOW })).toEqual({ hold_id: 'h-1', kept_at: NOW });
    expect(w.subview.keep!({ hold_id: 'h-1', keep: true, by: 'owner', now: NOW + 5 })).toEqual({ hold_id: 'h-1', kept_at: NOW });
    expect(w.subview.keep!({ hold_id: 'nope', keep: true, by: 'owner', now: NOW })).toBeNull();
    // A re-reject of the same hold keeps the keep.
    w.decline('h-1', 'sub-1', 400);
    expect(w.subview.list(10).find((r) => r.hold_id === 'h-1')?.kept_at).toBe(NOW);
    expect(w.subview.listClearable!(NOW).map((r) => r.hold_id)).toEqual(['h-2']);
    // Named anyway (the cleanup reads, then removes), the kept one stays.
    expect(w.subview.remove!(['h-1', 'h-2'])).toBe(1);
    expect(w.rows()).toEqual(['h-1']);
    expect(w.subview.keep!({ hold_id: 'h-1', keep: false, by: 'owner', now: NOW })).toEqual({ hold_id: 'h-1', kept_at: null });
    expect(w.subview.listClearable!(NOW).map((r) => r.hold_id)).toEqual(['h-1']);
    expect(w.subview.remove!(['h-1'])).toBe(1);
    expect(w.rows()).toEqual([]);
  });
});

describe('D-173 D10 — keep and export, through the handlers', () => {
  const deps = (w: ReturnType<typeof world>, openRecord?: (id: string) => Promise<ReceptionRecordOpenResult | null>) =>
    ({ subviewStore: w.subview, now: () => NOW, auditLog: w.auditLog, ...(openRecord ? { openRecord } : {}) }) as never;

  it('keeps one, says so in the Dismissed list, and refuses a stranger, a bad value and an unknown request', async () => {
    const w = world(); w.decline('h-1', 'sub-1', 10);
    expect(await handleReceptionInboxKeep(deps(w), { hold_id: 'h-1', keep: true }, owner)).toEqual({ hold_id: 'h-1', kept_at: NOW });
    const listed = await handleReceptionInboxList(deps(w), { view: 'subview' }, owner);
    expect(listed.items[0]).toMatchObject({ hold_id: 'h-1', kept_at: NOW });
    await expect(handleReceptionInboxKeep(deps(w), { hold_id: 'h-1', keep: true }, undefined)).rejects.toMatchObject({ code: 'permission_denied' });
    await expect(handleReceptionInboxKeep(deps(w), { hold_id: 'h-1', keep: 'yes' } as never, owner)).rejects.toMatchObject({ code: 'bad_request' });
    await expect(handleReceptionInboxKeep(deps(w), { hold_id: 'h-9', keep: true }, owner)).rejects.toMatchObject({ code: 'hold_not_found' });
  });

  it('exports every turned-away request in one file, with what each visitor sent where it can be opened', async () => {
    const w = world();
    w.decline('h-post', 'sub-1', 3); w.decline('h-drop', 'drop-1', 2); w.decline('h-broken', 'sub-broken', 1);
    w.subview.keep!({ hold_id: 'h-post', keep: true, by: 'owner', now: NOW - 1 });
    const opened = { record: { record_id: 'sub-1' }, form_name: 'Contact us', visitor_email: 'ann@example.com',
      answers: [{ label: 'Message', value: 'Please call me' }] } as unknown as ReceptionRecordOpenResult;
    const openRecord = async (id: string) => {
      if (id === 'sub-1') return opened;
      if (id === 'sub-broken') throw new Error('sealed with another key');
      return null;
    };
    const exported = await handleReceptionInboxExport(deps(w, openRecord), undefined, owner);
    expect(exported.exported_at).toBe(NOW);
    expect(exported.items.map((i) => [i.hold_id, i.details_note ?? 'opened'])).toEqual([
      ['h-broken', 'unreadable'], ['h-drop', 'not_a_form_post'], ['h-post', 'opened']]);
    expect(exported.items[2]).toMatchObject({ record_ref: 'sub-1', kept_at: NOW - 1, reason: 'not for us', details: opened });
    // One activity says how many went out, never what.
    expect(w.activities).toEqual([expect.objectContaining({ action: 'reception.inbox.exported', detail: JSON.stringify({ requests: 3 }) })]);
    expect(JSON.stringify(w.activities)).not.toContain('ann@example.com');
    // Without the reception key, each is listed without what the visitor sent.
    const bare = await handleReceptionInboxExport(deps(w), undefined, owner);
    expect(bare.items.every((i) => i.details === null && i.details_note === 'unreadable')).toBe(true);
    await expect(handleReceptionInboxExport(deps(w, openRecord), undefined, undefined)).rejects.toMatchObject({ code: 'permission_denied' });
  });
});
