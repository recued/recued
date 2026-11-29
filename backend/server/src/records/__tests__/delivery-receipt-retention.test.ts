/** D-403, 2026-11-28 — the Records outbox's delivery receipts go 30 days after their event finished; every
 *  event row stays. The owner, told the outbox is each record's change history and what the invoice book
 *  checks against, chose "Receipts only". Over the real Records store with two real watchers, their receipts
 *  settled through the store's own delivery methods. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canonicalHash } from '@recued/ingredient-authoring';
import type { RecipeDefinition, RecordsExecutionBinding, RecordsSchemaSnapshot } from '@recued/contracts';
import { deriveRecordsSubscriberBindings } from '../subscribers.js';
import { createRecordsStore, RECORDS_TABLES, type RecordsStore } from '../store.js';
import { createRecordsReceiptRetention, RECORDS_RECEIPT_RETENTION_DAYS } from '../delivery-receipt-retention.js';

const DAY = 86_400_000;
const OWNER = { publisher: 'publisher-a', pack_slug: 'watch-pack' } as const;
const STORAGE = 'a'.repeat(64);
const DECLARATION = 'b'.repeat(64);
const GRANT = { installed_pack_id: 'records-pack', ingredient_id: 'records-catalog', connection_name: 'records-catalog', group_ids: ['read'] };
const schema: RecordsSchemaSnapshot = {
  decimal_scale: 4,
  entities: { job: { kind: 'job', fields: [
    { key: 'id', slot: 'pk', kind: 'id', required: true },
    { key: 'title', slot: 's1', kind: 'string', required: true },
  ] } },
};
const create: RecordsExecutionBinding = {
  kind: 'core.records', action: 'create', entity: 'job', owner: OWNER, pack_version: 1,
  storage_schema_hash: STORAGE, declaration_hash: DECLARATION, operation_digest: 'create-digest',
};
/** Two watchers on every new job: an event finishes only once both receipts have. */
const watcherOf = (recipe_id: string) => ({
  recipe_id, version: 1, ttl: 0,
  metadata: { name: recipe_id, description: recipe_id, author: OWNER.publisher, supported_platforms: [] },
  variables: {}, prefetch_steps: [], event_triggers: [{ event: 'record.created', filter: { kind: 'job' } }],
  steps: [], output: { render: [] }, chat_exposed: false,
}) as unknown as RecipeDefinition;
const WATCHERS = [watcherOf('watch-created-job'), watcherOf('file-created-job')];

describe('the Records outbox\'s delivery receipts', () => {
  let db: Database.Database;
  let store: RecordsStore;
  let clock: number;
  const T0 = 1_000 * DAY;

  beforeEach(async () => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    clock = T0;
    store = createRecordsStore(db, { now: () => clock });
    const subscribers = deriveRecordsSubscriberBindings(OWNER, await Promise.all(WATCHERS.map(async (recipe) => ({
      recipe, publisher_id: OWNER.publisher, recipe_digest: await canonicalHash(recipe),
    }))), GRANT);
    store.installNamespace({
      owner: OWNER, version: 1, storage_schema_hash: STORAGE, declaration_hash: DECLARATION, artifact_digest: 'artifact',
      schema, bindings: { create }, subscriber_digest: subscribers.digest, subscribers: subscribers.bindings,
    });
  });
  afterEach(() => { db.close(); });

  const write = (id: string) => store.execute({ binding: create, args: { id, values: { title: id } }, principal: 'owner' });
  const waitingFor = (id: string) => store.listPendingDeliveries().filter((d) => d.event.id === id);
  const deliver = (d: ReturnType<typeof waitingFor>[number]) => store.acknowledgeDelivery(d.event.event_id, d.subscriber.binding_digest);
  const deliverAll = (id: string) => { for (const d of waitingFor(id)) expect(deliver(d)).toBe(true); };
  const receipts = () => (db.prepare(`SELECT o.pk, d.status FROM ${RECORDS_TABLES.outbox_deliveries} d
    JOIN ${RECORDS_TABLES.outbox} o ON o.event_id = d.event_id ORDER BY o.pk, d.status`).all() as Array<{ pk: string; status: string }>)
    .map((row) => `${row.pk}:${row.status}`);
  /** What the invoice book reads of a record: its count of events and its last one. */
  const fingerprint = (id: string) => db.prepare(`SELECT count(*) AS n, max(event_id) AS event_id FROM ${RECORDS_TABLES.outbox}
    WHERE publisher = ? AND pack_slug = ? AND kind = 'job' AND pk = ?`).get(OWNER.publisher, OWNER.pack_slug, id);

  /** At T0: one event both watchers took; one the second watcher failed (dead-lettered); one the second has
   *  not taken yet. The last two each hold a receipt that WAS delivered, under an event that did not finish. */
  const settle = () => {
    write('delivered'); write('dead'); write('waiting');
    deliverAll('delivered');
    const [deadFirst, deadSecond] = waitingFor('dead');
    expect(deliver(deadFirst!)).toBe(true);
    expect(store.failDelivery(deadSecond!.event.event_id, deadSecond!.subscriber.binding_digest, 'the watcher failed', 1)).toBe(true);
    expect(deliver(waitingFor('waiting')[0]!)).toBe(true);
    expect(receipts()).toEqual(['dead:dead_letter', 'dead:delivered', 'delivered:delivered', 'delivered:delivered',
      'waiting:delivered', 'waiting:pending']);
  };

  it('⛔ takes a finished event\'s receipts after 30 days, and never an event, nor any receipt of one that did not finish', () => {
    settle();
    const before = { delivered: fingerprint('delivered'), dead: fingerprint('dead'), waiting: fingerprint('waiting') };
    const history = store.listChanges({ owner: OWNER }).changes.map((change) => change.id);
    const retention = createRecordsReceiptRetention(db);
    expect(retention.pruneBatch(T0 + (RECORDS_RECEIPT_RETENTION_DAYS - 1) * DAY, 100)).toEqual({ deleted: 0, more: false });
    expect(retention.pruneBatch(T0 + (RECORDS_RECEIPT_RETENTION_DAYS + 1) * DAY, 100)).toEqual({ deleted: 2, more: false });
    expect(receipts()).toEqual(['dead:dead_letter', 'dead:delivered', 'waiting:delivered', 'waiting:pending']);
    // Every event stays: the change history reads the same, and so does what the invoice book checks.
    expect(store.listChanges({ owner: OWNER }).changes.map((change) => change.id)).toEqual(history);
    expect({ delivered: fingerprint('delivered'), dead: fingerprint('dead'), waiting: fingerprint('waiting') }).toEqual(before);
    // The waiting one still delivers after; the diagnostic still lists the finished event, without its
    // receipts, and the dead letter with what failed.
    expect(deliver(waitingFor('waiting')[0]!)).toBe(true);
    const overview = new Map(store.getOutboxOverview(OWNER).events.map((event) => [event.event.id, event]));
    expect([...overview.keys()].sort()).toEqual(['dead', 'delivered', 'waiting']);
    expect(overview.get('delivered')).toMatchObject({ status: 'delivered', deliveries: [] });
    expect(overview.get('dead')!.status).toBe('dead_letter');
    expect(overview.get('dead')!.deliveries.map((d) => d.status).sort()).toEqual(['dead_letter', 'delivered']);
    expect(overview.get('waiting')).toMatchObject({ status: 'delivered' });
    expect(overview.get('waiting')!.deliveries).toHaveLength(2);
    // The store's own count of what waits holds, as a reopened store checks it.
    expect(() => createRecordsStore(db, { now: () => clock })).not.toThrow();
  });

  it('by when the EVENT finished, not when it was written', () => {
    write('late');
    clock = T0 + 20 * DAY;
    deliverAll('late');
    const retention = createRecordsReceiptRetention(db);
    // 31 days after it was written, 11 after it finished: kept.
    expect(retention.pruneBatch(T0 + 31 * DAY, 100).deleted).toBe(0);
    expect(retention.pruneBatch(T0 + 51 * DAY, 100).deleted).toBe(2);
  });

  it('a batch at a time, saying when there may be more', () => {
    for (const id of ['a', 'b', 'c', 'd', 'e']) { write(id); deliverAll(id); }
    const retention = createRecordsReceiptRetention(db);
    const later = T0 + 40 * DAY;
    expect(retention.pruneBatch(later, 4)).toEqual({ deleted: 4, more: true });
    expect(retention.pruneBatch(later, 4)).toEqual({ deleted: 4, more: true });
    expect(retention.pruneBatch(later, 4)).toEqual({ deleted: 2, more: false });
  });

  it('reads through the receipts\' index, each joined to its event by key', () => {
    const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT d.event_id, d.binding_digest FROM ${RECORDS_TABLES.outbox_deliveries} d
      JOIN ${RECORDS_TABLES.outbox} o ON o.event_id = d.event_id
      WHERE d.status = 'delivered' AND o.status = 'delivered' AND o.delivered_at < ? LIMIT ?`).all(0, 1) as Array<{ detail: string }>;
    const details = plan.map((row) => row.detail).join(' | ');
    expect(details).toMatch(/core_record_outbox_delivery_pending_idx/u);
    expect(details).not.toMatch(/SCAN (d|core_record_outbox_deliveries)\b(?! USING)/u);
  });

  it('a server without the Records store: nothing to do', () => {
    const empty = new Database(':memory:');
    try {
      expect(createRecordsReceiptRetention(empty).pruneBatch(T0, 100)).toEqual({ deleted: 0, more: false });
      expect(empty.prepare(`SELECT count(*) AS n FROM sqlite_master`).get()).toEqual({ n: 0 });
    } finally { empty.close(); }
  });
});
