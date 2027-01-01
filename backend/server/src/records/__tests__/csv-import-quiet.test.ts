/** D-437 ruling 3 — an import is a fast batch and starts no other recipe. Each row stays in its record's history, which
 *  is the same table the watchers are fed from: so this holds both halves, against a real watcher and the real delivery. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RECORDS_MAX_CAUSAL_FANOUT,
  type RecipeDefinition, type RecordsExecutionBinding, type RecordsImportResult, type RecordsSchemaSnapshot,
} from '@recued/contracts';

import { drainRecordsOutboxOnce } from '../outbox-runner.js';
import { createRecordsStore, type RecordsChangeNotice, type RecordsStore } from '../store.js';
import { deriveRecordsSubscriberBindings } from '../subscribers.js';

const OWNER = { publisher: 'publisher-a', pack_slug: 'job-list' } as const;
const STORAGE = 'a'.repeat(64);
const DECLARATION = 'b'.repeat(64);
const schema: RecordsSchemaSnapshot = { decimal_scale: 4, entities: { job: { kind: 'job', fields: [
  { key: 'id', slot: 'pk', kind: 'id', required: true },
  { key: 'title', slot: 's1', kind: 'string', required: true },
  { key: 'state', slot: 's2', kind: 'string', required: true },
] } } };
const bind = (action: RecordsExecutionBinding['action']): RecordsExecutionBinding => ({
  kind: 'core.records', action, entity: 'job', owner: OWNER, pack_version: 1,
  storage_schema_hash: STORAGE, declaration_hash: DECLARATION, operation_digest: `${action}-digest`,
});
const watcher = {
  recipe_id: 'tell-me-of-a-job', version: 1, ttl: 0,
  metadata: { name: 'Tell me', description: 'Tell me', author: OWNER.publisher, supported_platforms: [] },
  variables: {}, prefetch_steps: [], steps: [], output: { render: [] }, chat_exposed: false,
  event_triggers: [
    { event: 'record.created', filter: { kind: 'job' } },
    { event: 'record.updated', filter: { kind: 'job' } },
  ],
} as unknown as RecipeDefinition;

let db: Database.Database;
let store: RecordsStore;
let notices: RecordsChangeNotice[];
let time: number;
const open = (): RecordsStore =>
  createRecordsStore(db, { now: () => time++, onChange: notice => { notices.push(notice); } });

beforeEach(() => {
  db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  notices = [];
  time = 1_000;
  store = open();
  const subscribers = deriveRecordsSubscriberBindings(OWNER, [{ recipe: watcher, publisher_id: OWNER.publisher }]);
  store.installNamespace({
    owner: OWNER, version: 1, storage_schema_hash: STORAGE, declaration_hash: DECLARATION, artifact_digest: 'artifact', schema,
    bindings: { import: bind('import'), create: bind('create') },
    subscriber_digest: subscribers.digest, subscribers: subscribers.bindings,
  });
});
afterEach(() => db.close());

const importRows = (rows: readonly string[], extra: Record<string, unknown> = {}, chain: Record<string, unknown> = {}) =>
  store.execute({
    binding: bind('import'), principal: 'owner', ...chain,
    args: {
      csv: ['Title,State', ...rows].join('\n'),
      spec: { columns: [{ column: 'Title', field: 'title' }, { column: 'State', field: 'state' }], dedup_on: ['title'], on_conflict: 'overwrite' },
      ...extra,
    },
  }) as Promise<RecordsImportResult>;
const saveByHand = (id: string, chain: Record<string, unknown> = {}) =>
  store.execute({ binding: bind('create'), principal: 'owner', ...chain, args: { id, values: { title: id, state: 'open' } } });
/** Runs the delivery as the server does and says which records started the watcher. */
const started = async (): Promise<string[]> => {
  const ids: string[] = [];
  await drainRecordsOutboxOnce(store, { admit: () => true, deliver: async ({ event }) => { ids.push(event.id); } });
  return ids;
};
const history = () => store.listChanges({ owner: OWNER }).changes;

describe('a file import starts no recipe', () => {
  it('its rows start no watcher, neither when it adds nor when it changes them; a record saved by hand does', async () => {
    expect(await importRows(['Fence,open', 'Gate,open'])).toMatchObject({ written: 2, failed: 0 });
    expect(await importRows(['Fence,done', 'Gate,open'])).toMatchObject({ updated: 1, replayed: 1 });
    expect(await started()).toEqual([]);

    saveByHand('shed');
    expect(await started()).toEqual(['shed']);
  });

  it('keeps every row in the history, with what the file changed', async () => {
    await importRows(['Fence,open', 'Gate,open']);
    await importRows(['Fence,done']);
    expect(history().map(({ type, cause, changed_fields }) => ({ type, cause, changed_fields }))).toEqual([
      { type: 'record.created', cause: 'import', changed_fields: ['state', 'title'] },
      { type: 'record.created', cause: 'import', changed_fields: ['state', 'title'] },
      { type: 'record.updated', cause: 'import', changed_fields: ['state'] },
    ]);
    expect(history().some(change => change.triggered_runs !== undefined)).toBe(false);
  });

  it('leaves nothing waiting, so a full queue does not stop it and the pack still adds up after a restart', async () => {
    saveByHand('shed');
    store.setQuota(OWNER, { outbox_limit: 1 });
    expect(await importRows(['Fence,open', 'Gate,open'])).toMatchObject({ written: 2, failed: 0 });
    expect(store.getOutboxOverview(OWNER).pending).toBe(1);
    expect(store.auditAccounting(OWNER).coherent).toBe(true);
    expect(open().auditAccounting(OWNER).coherent).toBe(true);
  });

  it('takes none of the limit on what one event may set off, for itself or for the recipe that ran it', async () => {
    saveByHand('shed');
    const chain = { root_event_id: history()[0]!.event_id, causal_depth: 1 };
    const rows = Array.from({ length: RECORDS_MAX_CAUSAL_FANOUT + 1 }, (_, n) => `Job ${n},open`);
    expect(await importRows(rows, {}, chain)).toMatchObject({ written: rows.length, failed: 0 });
    expect(() => saveByHand('barn', chain)).not.toThrow();
  });

  it('tells open pages once for the whole file, and not at all when nothing was saved', async () => {
    await importRows(['Fence,open', 'Gate,open'], { dry_run: true });
    expect(notices).toEqual([]);
    await importRows(['Fence,open', 'Gate,open']);
    expect(notices.splice(0)).toEqual([{ owner: OWNER, entity: 'job', id: '', op: 'insert' }]);
    await importRows(['Fence,open', 'Gate,open']);
    expect(notices).toEqual([]);
    await importRows(['Fence,done', 'Gate,done']);
    expect(notices).toEqual([{ owner: OWNER, entity: 'job', id: '', op: 'update' }]);
  });
});
