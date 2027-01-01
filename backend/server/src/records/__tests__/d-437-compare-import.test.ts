/** D-437 §4.4 — what an import's records are to a pack: new, the same, changed, or nothing it can keep. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RecordsAction, RecordsExecutionBinding, RecordsSchemaSnapshot } from '@recued/contracts';

import { createRecordsStore, type RecordsStore } from '../store.js';

const OWNER = { publisher: 'made-up', pack_slug: 'front-desk' } as const;
const fields: RecordsSchemaSnapshot['entities'][string]['fields'] = [
  { key: 'id', slot: 'pk', kind: 'id', required: true, privacy: 'external_id' },
  { key: 'name', slot: 's1', kind: 'string', required: true },
  { key: 'contact.email', slot: 's2', kind: 'string', required: false },
  { key: 'owes', slot: 'dec1', kind: 'decimal', required: false },
  { key: 'since', slot: 'd1', kind: 'date', required: false },
  { key: 'seen_at', slot: 'dt1', kind: 'datetime', required: false },
];
const schema: RecordsSchemaSnapshot = { decimal_scale: 4, entities: { customer: { kind: 'customer', fields }, visit: { kind: 'visit', fields } } };
const bind = (action: RecordsAction, entity: string, extra: Partial<RecordsExecutionBinding> = {}): RecordsExecutionBinding => ({
  kind: 'core.records', action, entity, owner: OWNER, pack_version: 1, storage_schema_hash: 'a'.repeat(64), declaration_hash: 'b'.repeat(64),
  operation_digest: `${entity}:${action}`, ...extra });
const BATCH = bind('batch', 'customer', { allow: ['customer', 'visit'].flatMap((entity) => [{ entity, action: 'create' as const }, { entity, action: 'update' as const }]) });

describe('an import held against a pack', () => {
  let db: Database.Database, store: RecordsStore;
  beforeEach(() => {
    db = new Database(':memory:');
    store = createRecordsStore(db);
    store.installNamespace({ owner: OWNER, version: 1, storage_schema_hash: 'a'.repeat(64), declaration_hash: 'b'.repeat(64), artifact_digest: 'made-up', schema,
      // A visit is the same one when its customer and day are the same: the pack makes its ID from them.
      bindings: { batch: BATCH, addCustomer: bind('create', 'customer'), change: bind('update', 'customer'), remove: bind('delete', 'customer'),
        addVisit: bind('create', 'visit', { natural_key: ['name', 'since'] }), changeVisit: bind('update', 'visit') } });
  });
  afterEach(() => { db.close(); });

  const compare = (id: string, values: Record<string, unknown>, entity = 'customer') => store.compareImport(BATCH, [{ entity, id, values }])[0]!;
  const save = (op: unknown) => store.execute({ binding: BATCH, principal: 'user_self', cause: 'import', args: { ops: [op] } });
  const saved = (id: string, values: Record<string, unknown>, entity = 'customer'): void => {
    const found = compare(id, values, entity);
    if (found.state !== 'new') throw new Error(`not new: ${JSON.stringify(found)}`);
    save(found.op);
  };
  const anna = { name: 'Anna', contact: { email: 'anna@example.com' }, owes: '9.00', since: '2026-01-05', seen_at: '2026-08-05T10:00:00-07:00' };

  it('is new, then the same however its values are written', () => {
    saved('shop-1', anna);
    expect(store.ownerGet(OWNER, 'customer', 'shop-1')).toMatchObject({ name: 'Anna', contact: { email: 'anna@example.com' }, since: '2026-01-05' });
    expect(compare('shop-1', { ...anna, owes: '9', seen_at: '2026-08-05T17:00:00Z' })).toEqual({ state: 'same' });
    // Fields it does not carry are not its business.
    expect(compare('shop-1', { name: 'Anna' })).toEqual({ state: 'same' });
  });

  it('says what changed, and changes only that', () => {
    saved('shop-1', anna);
    const found = compare('shop-1', { name: 'Anna', contact: { email: 'a.berg@example.com' }, owes: null });
    expect(found).toMatchObject({ state: 'changed', seen: expect.stringMatching(/^.+:\d+$/), changes: [
      { field: 'contact.email', from: 'anna@example.com', to: 'a.berg@example.com' }, { field: 'owes', to: null }] });
    save((found as { op: unknown }).op);
    expect(store.ownerGet(OWNER, 'customer', 'shop-1')).toMatchObject({ name: 'Anna', contact: { email: 'a.berg@example.com' }, since: '2026-01-05' });
    expect(compare('shop-1', { contact: { email: 'a.berg@example.com' }, owes: null })).toEqual({ state: 'same' });
  });

  it('⛔ tells a record apart from the one that was there before it, though both begin again at the same revision', () => {
    const seen = (): string => { const found = compare('shop-1', { name: 'Berta' }); return found.state === 'changed' ? found.seen : found.state; };
    saved('shop-1', anna);
    const first = seen();
    store.execute({ binding: bind('update', 'customer'), principal: 'user_self', args: { id: 'shop-1', expected_version: 1, expected_revision: Number(first.split(':').at(-1)), set: { owes: '1' } } });
    const edited = seen();
    store.execute({ binding: bind('delete', 'customer'), principal: 'user_self', args: { id: 'shop-1', expected_version: 1, expected_revision: Number(edited.split(':').at(-1)) } });
    expect(seen()).toBe('new');
    saved('shop-1', anna);
    expect(new Set([first, edited, seen()]).size).toBe(3);
  });

  it('⛔ takes the ID the pack makes itself where it says what makes a record the same one', () => {
    const visit = { name: 'Anna', since: '2026-03-01' };
    const found = compare('their-own-id', visit, 'visit');
    expect(found).toEqual({ state: 'new', op: { entity: 'visit', action: 'create', args: { values: visit } } });
    save((found as { op: unknown }).op);
    expect(store.ownerGet(OWNER, 'visit', 'their-own-id')).toBeNull();
    // Another ID at the vendor, and still this visit.
    expect(compare('another-id', visit, 'visit')).toEqual({ state: 'same' });
    expect(compare('another-id', { ...visit, owes: '5' }, 'visit')).toMatchObject({ state: 'changed', changes: [{ field: 'owes' }] });
    expect(compare('their-own-id', { ...visit, since: '2026-03-02' }, 'visit')).toMatchObject({ state: 'new' });
    // Without what makes its ID, it is nobody.
    expect(compare('their-own-id', { name: 'Anna' }, 'visit')).toMatchObject({ state: 'refused' });
  });

  it.each([
    ['a day that is none', { ...anna, since: '2026-02-30' }], ['a field the pack does not have', { ...anna, phone: '1' }],
    ['no name', { contact: { email: 'x@example.com' } }], ['a name that is no text', { ...anna, name: 7 }],
  ])('refuses %s, and says why', (_name, values) => {
    expect(compare('shop-1', values)).toEqual({ state: 'refused', reason: expect.stringMatching(/\w{3}/) });
  });

  it('refuses a change that would empty what the pack needs', () => {
    saved('shop-1', anna);
    expect(compare('shop-1', { name: null })).toEqual({ state: 'refused', reason: expect.stringContaining("'name'") });
  });

  it('writes nothing itself', () => {
    compare('shop-1', anna);
    expect(store.getNamespace(OWNER)!.quota.row_count).toBe(0);
  });
});
