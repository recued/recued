import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { isReservedLocalRpc, type RecordsFieldEditReview } from '@recued/contracts';
import { fieldEditClient, fieldEditScope, recordsFieldEditFixture } from '../../__tests__/helpers/records-field-edit-fixture.js';
import { makeRecordsRpcHandlers } from '../../records-rpc-handler.js';

const edit = { ...fieldEditScope, field: 'category', value: 'Express', record_ids: ['a', 'b', 'c'] };
const applyRequest = (review: RecordsFieldEditReview) => ({
  ...fieldEditScope, field: edit.field, value: edit.value, request_id: randomUUID(), review_revision: review.revision,
  rows: review.rows.map(({ id, revision }) => ({ id, revision })),
});
const outbox = (db: Database.Database) => db.prepare('SELECT count(*) FROM core_record_outbox').pluck().get();

it('reviews the opted-in field and rejects a replaced row without changing the selection', async () => {
  const db = new Database(':memory:');
  try {
    const f = recordsFieldEditFixture(db);
    f.add('a', 'East delivery', 'Road');
    f.add('b', 'West delivery', 'Rail');
    f.add('c', 'North delivery', 'Express');
    const { handlers } = makeRecordsRpcHandlers({ store: f.store })!;
    const review = handlers['records.field_edit.review'], apply = handlers['records.field_edit.apply'];
    expect(isReservedLocalRpc('records.field_edit.apply')).toBe(true);
    await expect(review(edit, { ...fieldEditClient, client_token_id: undefined })).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(review({ ...edit, field: 'title' }, fieldEditClient)).rejects.toMatchObject({ code: 'records_unauthorized' });
    const preview = await review(edit, fieldEditClient);
    expect(preview).toMatchObject({ value: 'Express', rows: [
      { id: 'a', label: 'East delivery', before: 'Road' }, { id: 'b', label: 'West delivery', before: 'Rail' },
      { id: 'c', label: 'North delivery', before: 'Express' },
    ] });
    f.store.ownerDelete({ ...fieldEditScope, id: 'b', expected_revision: 0, expected_version: 1, principal: 'user_self' });
    f.add('b', 'Replacement delivery', 'Rail');
    const before = outbox(db);
    await expect(apply(applyRequest(preview), fieldEditClient)).rejects.toMatchObject({
      code: 'records_conflict', message: expect.stringContaining('Record “b” changed'),
    });
    expect(['a', 'b', 'c'].map(id => f.read(id).category)).toEqual(['Road', 'Rail', 'Express']);
    expect(outbox(db)).toBe(before);
    const reviewed = applyRequest(await review(edit, fieldEditClient));
    await expect(apply({ ...reviewed, value: 'Air' }, fieldEditClient)).rejects.toMatchObject({ code: 'records_conflict' });
    const saved = await apply(reviewed, fieldEditClient);
    expect(saved).toEqual({ request_id: reviewed.request_id, changed: 2, unchanged: 1 });
    expect(await apply(reviewed, fieldEditClient)).toEqual(saved);
    expect(['a', 'b', 'c'].map(id => [f.read(id).category, f.read(id)._record.revision]))
      .toEqual([['Express', 1], ['Express', 1], ['Express', 0]]);
    expect(db.prepare("SELECT pk, cause FROM core_record_outbox WHERE event_type='record.updated' ORDER BY pk").all())
      .toEqual([{ pk: 'a', cause: 'owner_field_edit' }, { pk: 'b', cause: 'owner_field_edit' }]);
  } finally { db.close(); }
});

it('rolls back row updates, events and notices when the batch receipt fails', () => {
  const db = new Database(':memory:');
  try {
    const notice = vi.fn();
    const f = recordsFieldEditFixture(db, { onChange: notice });
    f.add('a', 'East delivery', 'Road'); f.add('b', 'West delivery', 'Rail');
    notice.mockClear();
    const request = applyRequest(f.store.reviewFieldEdit({ ...edit, record_ids: ['a', 'b'] }));
    const before = outbox(db);
    db.exec(`CREATE TEMP TRIGGER reject_field_edit_receipt BEFORE INSERT ON core_record_field_edit_receipts
      BEGIN SELECT RAISE(ABORT, 'Receipt storage unavailable'); END`);
    expect(() => f.store.applyFieldEdit(request)).toThrow('Receipt storage unavailable');
    expect([f.read('a').category, f.read('b').category]).toEqual(['Road', 'Rail']);
    expect(outbox(db)).toBe(before);
    expect(notice).not.toHaveBeenCalled();
    db.exec('DROP TRIGGER reject_field_edit_receipt');
    expect(f.store.applyFieldEdit(request).changed).toBe(2);
    expect(notice).toHaveBeenCalledTimes(2);
  } finally { db.close(); }
});
