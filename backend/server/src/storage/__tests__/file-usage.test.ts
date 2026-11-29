/** D-403 — what besides a conversation uses a received file (`../file-usage.ts`): the walk that finds
 *  file ids, the merge of every source, and ⛔ fail-closed: a source that cannot be read blocks a
 *  delete and stops a purge, so "nothing else uses it" is never a guess. */
import { describe, expect, it, vi } from 'vitest';

import { createFileUsage, fileIdsIn, type FileUsageSource } from '../file-usage.js';

const A = `file:${'a'.repeat(32)}`;
const B = `file:${'b'.repeat(32)}`;
const VERSION_OF_A = `file:${'c'.repeat(32)}`;

const source = (what: string, found: Array<[string, string, true?]>, kind: FileUsageSource['kind'] = 'dish'): FileUsageSource => ({
  what, kind,
  scan: () => found.map(([file_id, label, blocks]) => ({ file_id, use: { kind, label, ...(blocks ? { blocks } : {}) } })),
});

describe('fileIdsIn', () => {
  it('finds a file id as a value, in an array, nested, and as a key', () => {
    expect([...fileIdsIn({ template: A, photos: [B, 'not-a-file'], deep: { deeper: [{ id: A }] } })].sort()).toEqual([A, B]);
    // An asset keeps a document's details under the document's file id.
    expect([...fileIdsIn({ document_details: { [B]: { purpose: 'Warranty' } } })]).toEqual([B]);
  });

  it('takes nothing that only looks like one', () => {
    expect(fileIdsIn(['file:abc', `file:${'A'.repeat(32)}`, `file:remote:${'a'.repeat(32)}`, `x${A}`, 42, null]).size).toBe(0);
  });
});

describe('createFileUsage', () => {
  it("merges every source's uses of a file, its attachment versions' too, blocking first, each once", async () => {
    const usage = createFileUsage({
      rootId: (id) => (id === VERSION_OF_A ? A : id),
      sources: [
        source('dishes', [[A, 'Dish "Weekly invoice"'], [VERSION_OF_A, 'Dish "Weekly invoice"'], [B, 'Dish "Other"']]),
        source('reply watches', [[VERSION_OF_A, 'Reply watch email "Quote", not sent yet', true]], 'mail_send'),
      ],
    });
    expect(await usage.heldBy(A)).toEqual([
      { kind: 'mail_send', label: 'Reply watch email "Quote", not sent yet', blocks: true },
      { kind: 'dish', label: 'Dish "Weekly invoice"' },
    ]);
    // Asked by the version's id, the answer is the file's.
    expect(await usage.heldBy(VERSION_OF_A)).toEqual(await usage.heldBy(A));
    expect(await usage.heldBy(`file:${'d'.repeat(32)}`)).toEqual([]);
    expect([...(await usage.usedFileIds())].sort()).toEqual([A, B]);
  });

  it('⛔ a source that cannot be read blocks a delete, and a purge refuses to guess', async () => {
    const usage = createFileUsage({
      log: vi.fn(),
      sources: [
        source('dishes', [[A, 'Dish "Weekly invoice"']]),
        { what: 'mail drafts', kind: 'mail_draft', scan: async () => { throw Object.assign(new Error('locked'), { code: 'server_locked' }); } },
      ],
    });
    expect(await usage.heldBy(B)).toEqual([{ kind: 'mail_draft', label: 'Could not check mail drafts', blocks: true }]);
    await expect(usage.usedFileIds()).rejects.toThrow(/Could not check mail drafts/u);
  });

  it("a purge of some emails' copies sets their own links aside: an attachment another use holds still counts", async () => {
    const old = { table: 'collection_mail_aaaaaaaaaa', record_id: 'mail-old', received_at: 100 };
    const newer = { table: 'collection_mail_aaaaaaaaaa', record_id: 'mail-new', received_at: 900 };
    const usage = createFileUsage({ sources: [
      { what: 'links from email, contacts and your work', kind: 'linked', scan: () => [
        { file_id: A, use: { kind: 'linked', label: 'Email "Old"' }, email: old },
        { file_id: B, use: { kind: 'linked', label: 'Email "Old"' }, email: old },
        { file_id: B, use: { kind: 'linked', label: 'Email "New"' }, email: newer },
      ] },
      source('dishes', [[A, 'Dish "Weekly invoice"']]),
    ] });
    const purging = (email: { table: string; received_at: number }) => email.table === old.table && email.received_at < 500;
    // A: the old email's link is set aside, the dish's use is not. B: the newer email still links it.
    expect([...(await usage.usedFileIds({ ignore: purging }))].sort()).toEqual([A, B]);
    // Only the old email held it, and nothing else does: it goes with the email.
    const onlyByTheOld = createFileUsage({ sources: [{ what: 'links', kind: 'linked',
      scan: () => [{ file_id: A, use: { kind: 'linked', label: 'Email "Old"' }, email: old }] }] });
    expect((await onlyByTheOld.usedFileIds({ ignore: purging })).size).toBe(0);
    expect([...(await onlyByTheOld.usedFileIds())]).toEqual([A]);
  });

  it('reads every source once for a batch of previews, and again when a delete asks fresh', async () => {
    let clock = 1_000;
    const scan = vi.fn(() => [{ file_id: A, use: { kind: 'dish' as const, label: 'Dish "Weekly invoice"' } }]);
    const usage = createFileUsage({ now: () => clock, ttlMs: 2_000, sources: [{ what: 'dishes', kind: 'dish', scan }] });
    await usage.heldBy(A); await usage.heldBy(B); await usage.heldBy(A);
    expect(scan).toHaveBeenCalledTimes(1);
    await usage.heldBy(A, { fresh: true });
    expect(scan).toHaveBeenCalledTimes(2);
    clock += 2_001;
    await usage.heldBy(B);
    expect(scan).toHaveBeenCalledTimes(3);
  });
});
