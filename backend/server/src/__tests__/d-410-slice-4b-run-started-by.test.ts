/** D-410 slice 4b — a run keeps the work record whose event started it (§17.1), and its page names the record and,
 *  when an AI automation made the record, the automation: the ledger keeps the start (`keepStart` / `startOf`,
 *  `run_record_start`) only while its record is, forgotten with it by every path that forgets its entries; `execution.get`
 *  carries it as `started_by` only for a record an AI automation made, named as Data and the automation's own cases
 *  name them. Kept as the run's id is made: `d-410-slice-4b-run-start-kept.test.ts`. Through the composed server, with
 *  the owner's answer: `d-410-slice-3-automation-composed.test.ts`. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ledgerRecordKey, type Checkpoint, type Commit, type LedgerRecordRef, type WorkEntity, type WorkEntityKind,
} from '@recued/contracts';
import {
  buildAuditEntry, createAuditLogStore, createCheckpointStore, createCommitStore, createInMemoryCollection, type AuditEntry,
} from '@recued/storage';

import { aiAutomationNameOf } from '../ai-automation/automation-name.js';
import { composeObservabilityRpcDeps } from '../composition/bin/wire-observability-rpc-deps.js';
import { handleExecutionGet, type ExecutionFeedRpcDeps } from '../execution-feed-handler.js';
import { ensureMemorySchema } from '../memory-schema.js';
import { createRunRecordLedgerStore, type RunRecordLedgerStore } from '../storage/run-record-ledger-store.js';
import {
  ASSET_TABLE, BOOKING_TABLE, COMMITMENT_TABLE, createWorkEntityStore, ensureWorkEntitySchema, NOTE_TABLE, PROJECT_TABLE,
  TASK_TABLE,
} from '../storage/work-entity-store.js';
import { workEntityTitle } from '../work-entity-search.js';

const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const task = (id: string): LedgerRecordRef => ({ kind: 'work', entity: 'task', id });
const note = (id: string): LedgerRecordRef => ({ kind: 'work', entity: 'note', id });
const OWNER_PACK = { publisher: 'recued-core', pack_slug: 'invoice-book' };
const invoice = (id: string): LedgerRecordRef => ({ kind: 'records', ...OWNER_PACK, entity: 'invoice', id });
const bill = (id: string): LedgerRecordRef => ({ kind: 'op', catalog_slug: 'xero', resource: 'bill', id });
/** What an AI automation's turn stamps for a record it made (`stampAiAutomationCreate`). */
const CASE = { run_id: 'case-1', run_kind: 'ai_automation' as const, at: 5, dish_id: 'dsh_desk', recipe_id: 'recipe-desk' };

const open = (order: 'work-first' | 'ledger-first' = 'work-first') => {
  const db = new Database(':memory:');
  dbs.push(db);
  let ledger: RunRecordLedgerStore;
  if (order === 'ledger-first') { ledger = createRunRecordLedgerStore(db); ensureWorkEntitySchema(db); } else {
    ensureWorkEntitySchema(db); ledger = createRunRecordLedgerStore(db);
  }
  const work = createWorkEntityStore(db);
  for (const kind of ['task', 'note'] as const) work.registerSource({ id: `recued.${kind}`, top_tier_kind: kind,
    source_kind: 'builtin', source_label: 'Recued', write_capable: true, registered_at: 1 });
  return { db, work, ledger };
};

describe('D-410 slice 4b — the record whose event started a run', () => {
  it('is kept once per run; with it, the entry of the run that made the record, while the ledger keeps one', () => {
    const { work, ledger } = open();
    for (const id of ['t-1', 't-2']) work.writeTask({ id, source_id: 'recued.task', title: id, done: false });
    ledger.keepStart('run-1', task('t-1'), 10);
    // The owner's own task: no run nobody watched made it.
    expect(ledger.startOf('run-1')).toEqual({ record: task('t-1'), at: 10 });
    ledger.stamp([{ action: 'made', record: task('t-1'), operation_id: 'work.create' }], CASE);
    const [made] = ledger.forRecord(task('t-1'));
    expect(ledger.startOf('run-1')).toEqual({ record: task('t-1'), at: 10, made });
    expect(made).toMatchObject({ action: 'made', run_id: 'case-1', run_kind: 'ai_automation', dish_id: 'dsh_desk' });
    // A second start for the same run keeps the first.
    ledger.keepStart('run-1', task('t-2'), 11);
    expect(ledger.startOf('run-1')?.record).toEqual(task('t-1'));
    expect(ledger.startOf('run-2')).toBeUndefined();
  });

  it('its made entry is the one that made the record, never one that changed it; the first, if two did', () => {
    const { ledger } = open();
    ledger.keepStart('run-1', invoice('inv-1'), 10);
    ledger.stamp([{ action: 'changed', record: invoice('inv-1'), operation_id: 'op.update' }],
      { run_id: 'run-0', run_kind: 'schedule', at: 1 });
    expect(ledger.startOf('run-1')).toEqual({ record: invoice('inv-1'), at: 10 });
    ledger.stamp([{ action: 'made', record: invoice('inv-1'), operation_id: 'op.create' }],
      { run_id: 'run-later', run_kind: 'rule', at: 9 });
    ledger.stamp([{ action: 'made', record: invoice('inv-1'), operation_id: 'op.create' }],
      { run_id: 'run-first', run_kind: 'schedule', at: 3 });
    ledger.stamp([{ action: 'changed', record: invoice('inv-1'), operation_id: 'op.update' }],
      { run_id: 'run-0b', run_kind: 'schedule', at: 0 });
    expect(ledger.startOf('run-1')?.made).toMatchObject({ action: 'made', run_id: 'run-first', at: 3 });
  });

  it('a start that names no run, or no record, is not kept', () => {
    // The ledger's own checks: no work schema, whose guard keeps a start only while its record is.
    const db = new Database(':memory:');
    dbs.push(db);
    const ledger = createRunRecordLedgerStore(db);
    ledger.keepStart('', task('t-1'), 10);
    for (const bad of [{ kind: 'work', entity: 'contact', id: 'x' }, { kind: 'work', entity: 'task', id: '' }, {}]) {
      ledger.keepStart('run-1', bad as LedgerRecordRef, 10);
    }
    expect(ledger.startOf('run-1')).toBeUndefined();
    expect(db.prepare('SELECT COUNT(*) AS n FROM run_record_start').get()).toEqual({ n: 0 });
    ledger.keepStart('run-1', task('t-1'), 10);
    expect(ledger.startOf('run-1')?.record).toEqual(task('t-1'));
  });

  it('is kept only while its record is: none for one deleted outright before its run started; in the trash, kept', () => {
    for (const order of ['work-first', 'ledger-first'] as const) {
      const { work, ledger } = open(order);
      for (const id of ['t-1', 't-2', 't-3']) work.writeTask({ id, source_id: 'recued.task', title: id, done: false });
      expect([work.deleteTask('t-2', { tombstone: true }), work.deleteTask('t-3')]).toEqual([true, true]);
      // Its fire waited, in the queue or for the pre-approval clock, while the task was deleted outright.
      for (const [run, id] of [['run-1', 't-1'], ['run-2', 't-2'], ['run-3', 't-3'], ['run-4', 't-never']] as const) {
        ledger.keepStart(run, task(id), 10);
      }
      // A note is not the task that shares its id; a Records row or a vendor's record is forgotten by its own paths.
      ledger.keepStart('run-5', note('t-1'), 10);
      ledger.keepStart('run-6', invoice('t-3'), 10);
      ledger.keepStart('run-7', bill('t-3'), 10);
      const runs = ['run-1', 'run-2', 'run-3', 'run-4', 'run-5', 'run-6', 'run-7'];
      expect({ order, kept: runs.map((run) => ledger.startOf(run)?.record ?? null) })
        .toEqual({ order, kept: [task('t-1'), task('t-2'), null, null, null, invoice('t-3'), bill('t-3')] });
    }
  });
});

describe('D-410 slice 4b — a start is forgotten with its record, by every path that forgets its entries (§15.6)', () => {
  it('a work record\'s row deleted, whoever deletes it: its starts go; in the trash they stay; others keep theirs', () => {
    const { db, work, ledger } = open();
    work.writeTask({ id: 't-1', source_id: 'recued.task', title: 'Call Ana back', done: false });
    work.writeTask({ id: 't-2', source_id: 'recued.task', title: 'Reply to Bo', done: false });
    work.writeNote({ id: 't-1', source_id: 'recued.note', body: 'A note with the task\'s id' });
    ledger.stamp([{ action: 'made', record: task('t-1'), operation_id: 'work.create' }], CASE);
    ledger.keepStart('run-a', task('t-1'), 10);
    ledger.keepStart('run-b', task('t-1'), 11);
    ledger.keepStart('run-c', task('t-2'), 12);
    ledger.keepStart('run-d', note('t-1'), 13);
    ledger.keepStart('run-e', invoice('t-1'), 14);
    ledger.keepStart('run-f', bill('t-1'), 15);
    expect(work.deleteTask('t-1', { tombstone: true })).toBe(true);
    expect(ledger.startOf('run-a')?.made?.run_id).toBe('case-1');
    expect(work.deleteTask('t-1')).toBe(true);
    expect([ledger.startOf('run-a'), ledger.startOf('run-b')]).toEqual([undefined, undefined]);
    for (const run of ['run-c', 'run-d', 'run-e', 'run-f']) expect(ledger.startOf(run), run).toBeDefined();
    // A statement of its own, not the store's method.
    db.prepare(`DELETE FROM ${NOTE_TABLE} WHERE id = ?`).run('t-1');
    expect(ledger.startOf('run-d')).toBeUndefined();
    expect(ledger.startOf('run-c')).toBeDefined();
  });

  it('a Records row the Records store forgets, a pack\'s namespace purged, a vendor\'s record a run deleted', () => {
    const { ledger } = open();
    ledger.keepStart('run-1', invoice('inv-1'), 10);
    ledger.keepStart('run-2', invoice('inv-2'), 10);
    ledger.keepStart('run-3', { kind: 'records', publisher: 'recued-core', pack_slug: 'invoice-booklet', entity: 'invoice', id: 'inv-1' }, 10);
    ledger.keepStart('run-4', bill('b-1'), 10);
    ledger.keepStart('run-5', bill('b-2'), 10);
    ledger.forgetRecord(OWNER_PACK, 'invoice', 'inv-1');
    expect([ledger.startOf('run-1'), ledger.startOf('run-2')?.record]).toEqual([undefined, invoice('inv-2')]);
    ledger.forgetPack(OWNER_PACK);
    expect(ledger.startOf('run-2')).toBeUndefined();
    // Another pack whose slug the first one's begins: not its namespace.
    expect(ledger.startOf('run-3')).toBeDefined();
    ledger.stamp([{ action: 'deleted', record: bill('b-1'), operation_id: 'xero.bill.delete' }],
      { run_id: 'run-9', run_kind: 'schedule', at: 20 });
    expect([ledger.startOf('run-4'), ledger.startOf('run-5')?.record]).toEqual([undefined, bill('b-2')]);
  });

  it('each kind: triggers of its own forget its starts and its entries; the starts\' keeps one only while its record is', () => {
    const { db } = open();
    const tables = { task: TASK_TABLE, note: NOTE_TABLE, commitment: COMMITMENT_TABLE, project: PROJECT_TABLE,
      booking: BOOKING_TABLE, asset: ASSET_TABLE } as const;
    for (const [entity, table] of Object.entries(tables)) {
      const key = ledgerRecordKey({ kind: 'work', entity: entity as WorkEntityKind, id: '' });
      for (const [name, target] of [[`forget_run_start_${entity}`, 'run_record_start'], [`forget_run_ledger_${entity}`, 'run_record_ledger']]) {
        const trigger = db.prepare("SELECT tbl_name, sql FROM sqlite_master WHERE type = 'trigger' AND name = ?")
          .get(name) as { tbl_name: string; sql: string } | undefined;
        expect({ name, table: trigger?.tbl_name }).toEqual({ name, table });
        expect(trigger!.sql).toContain(`DELETE FROM ${target} WHERE record_key = '${key}' || OLD.id`);
      }
      const guard = db.prepare("SELECT tbl_name, sql FROM sqlite_master WHERE type = 'trigger' AND name = ?")
        .get(`keep_run_start_${entity}`) as { tbl_name: string; sql: string } | undefined;
      expect({ entity, table: guard?.tbl_name }).toEqual({ entity, table: 'run_record_start' });
      expect(guard!.sql).toContain('BEFORE INSERT ON run_record_start');
      expect(guard!.sql).toContain(`WHEN substr(NEW.record_key, 1, ${key.length}) = '${key}'`);
      expect(guard!.sql)
        .toContain(`AND NOT EXISTS (SELECT 1 FROM ${table} WHERE id = substr(NEW.record_key, ${key.length + 1}))`);
      expect(guard!.sql).toContain('SELECT RAISE(IGNORE);');
    }
  });

  it('the work store opens without the ledger, and the starts\' table is there whichever store a server opens first', () => {
    // SQLite checks a trigger's tables as a statement deleting from its table is prepared: the work schema makes them.
    const db = new Database(':memory:');
    dbs.push(db);
    expect(() => { ensureWorkEntitySchema(db); createWorkEntityStore(db); }).not.toThrow();
    for (const order of ['work-first', 'ledger-first'] as const) {
      const { work, ledger } = open(order);
      work.writeTask({ id: 't-2', source_id: 'recued.task', title: 'Reply to Bo', done: false });
      ledger.keepStart('run-1', task('t-2'), 10);
      work.deleteTask('t-2');
      expect({ order, start: ledger.startOf('run-1') }).toEqual({ order, start: undefined });
    }
  });
});

describe('D-410 slice 4b — execution.get names what started the run, when an AI automation made it (§17.1)', () => {
  const feed = async (opts: { title?: false | string; deleted?: true; name?: false; startOf?: false } = {}) => {
    const { db, work, ledger } = open();
    for (const id of ['t-1', 't-owner', 't-rule']) work.writeTask({ id, source_id: 'recued.task', title: id, done: false });
    db.exec('CREATE TABLE IF NOT EXISTS audit_entries (key TEXT PRIMARY KEY, data TEXT NOT NULL);');
    ensureMemorySchema(db);
    const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection());
    for (const run_id of ['run-1', 'run-2', 'run-3', 'run-4']) {
      await auditLog.append(buildAuditEntry({ run_id, recipe_id: 'task-log', recipe_hash: 'h', now: 1_000, duration_ms: 1,
        commit_status: 'succeeded', config_snapshot: {}, errors: [], trigger_url: null, trigger_source: 'event_trigger', instance_id: 'srv' }));
    }
    const titles: Array<[WorkEntityKind, string]> = [];
    const deps: ExecutionFeedRpcDeps = {
      db, auditLog, checkpointStore: createCheckpointStore(createInMemoryCollection<Checkpoint>()),
      commitStore: createCommitStore(createInMemoryCollection<Commit>()), serverInstanceId: 'srv',
      runLedger: opts.startOf === false ? { forRun: (run_id) => ledger.forRun(run_id) } : ledger,
      ...(opts.title !== false ? { workRecordOf: (entity: WorkEntityKind, id: string) => {
        titles.push([entity, id]);
        return { title: typeof opts.title === 'string' ? opts.title : `Title of ${entity} ${id}`,
          ...(opts.deleted === true ? { deleted: true as const } : {}) };
      } } : {}),
      ...(opts.name !== false ? { aiAutomationNameOf: (dish_id: string) => (dish_id === 'dsh_desk' ? 'Front desk' : undefined) } : {}),
    };
    return { deps, ledger, work, titles, get: async (run_id: string) => (await handleExecutionGet(deps, { run_id })).run };
  };

  it('the record, the automation\'s entry that made it, the record as its owner reads it, and the automation\'s name', async () => {
    const { ledger, titles, get } = await feed();
    ledger.stamp([{ action: 'made', record: task('t-1'), operation_id: 'work.create' }], CASE);
    ledger.keepStart('run-1', task('t-1'), 10);
    const [made] = ledger.forRecord(task('t-1'));
    expect((await get('run-1')).started_by).toEqual({ record: task('t-1'), made, title: 'Title of task t-1', automation_name: 'Front desk' });
    expect(titles).toEqual([['task', 't-1']]);
  });

  it('nothing for a run no record started, a record no run made, or one a run that was no AI automation made', async () => {
    const { ledger, get } = await feed();
    ledger.keepStart('run-2', task('t-owner'), 10);
    ledger.keepStart('run-3', task('t-rule'), 10);
    ledger.stamp([{ action: 'made', record: task('t-rule'), operation_id: 'work.create' }], { run_id: 'run-0', run_kind: 'rule', at: 1 });
    ledger.stamp([{ action: 'changed', record: task('t-owner'), operation_id: 'work.update' }], CASE);
    for (const run_id of ['run-1', 'run-2', 'run-3']) expect(await get(run_id), run_id).not.toHaveProperty('started_by');
  });

  it('no title it cannot read, or that is blank; no name for an automation that is gone; an older ledger reads none', async () => {
    const stamped = async (opts: Parameters<typeof feed>[0], dish_id = 'dsh_desk') => {
      const page = await feed(opts);
      page.ledger.stamp([{ action: 'made', record: task('t-1'), operation_id: 'work.create' }], { ...CASE, dish_id });
      page.ledger.keepStart('run-1', task('t-1'), 10);
      return (await page.get('run-1')).started_by;
    };
    expect(await stamped({ title: false })).not.toHaveProperty('title');
    expect(await stamped({ title: '  ' })).not.toHaveProperty('title');
    expect(await stamped({ title: 'Call Ana back' })).toHaveProperty('title', 'Call Ana back');
    // Deleted since: said so, so the page links nowhere Data would not open.
    expect(await stamped({ deleted: true })).toMatchObject({ title: 'Title of task t-1', deleted: true });
    expect(await stamped({})).not.toHaveProperty('deleted');
    expect(await stamped({}, 'dsh_gone')).not.toHaveProperty('automation_name');
    expect(await stamped({ name: false })).not.toHaveProperty('automation_name');
    await expect(stamped({ startOf: false })).resolves.toBeUndefined();
  });
});

describe('D-410 slice 4b — a record and an automation, named as the rest of the app names them', () => {
  it('an AI automation: its dish\'s name, else its recipe\'s, trimmed; none once its dish is gone', () => {
    const dishes = new Map([
      ['dsh_named', { name: '  Front desk ', recipe_id: 'recipe-desk' }],
      ['dsh_blank', { name: '   ', recipe_id: 'recipe-desk' }],
      ['dsh_lost', { name: '', recipe_id: 'recipe-gone' }],
      ['dsh_unnamed', { name: '', recipe_id: 'recipe-blank' }],
    ]);
    const recipes = new Map([['recipe-desk', { metadata: { name: ' Returns desk ' } }], ['recipe-blank', { metadata: { name: ' ' } }]]);
    const nameOf = aiAutomationNameOf({ get: (id) => dishes.get(id) ?? null }, { get: (id) => recipes.get(id) ?? null });
    expect(['dsh_named', 'dsh_blank', 'dsh_lost', 'dsh_unnamed', 'dsh_gone'].map(nameOf))
      .toEqual(['Front desk', 'Returns desk', undefined, undefined, undefined]);
  });

  it('a work record: a task\'s, project\'s or booking\'s title, a note\'s or "Note", a commitment\'s statement, an asset\'s name', () => {
    const titled = (entity: Record<string, unknown>) => workEntityTitle(entity as unknown as WorkEntity);
    expect([
      titled({ _kind: 'task', title: 'Call Ana back' }), titled({ _kind: 'project', title: 'Move office' }),
      titled({ _kind: 'booking', title: 'Dentist' }), titled({ _kind: 'note', title: 'Ideas', body: 'b' }),
      titled({ _kind: 'note', title: '  ', body: 'b' }), titled({ _kind: 'note', body: 'b' }),
      titled({ _kind: 'commitment', statement: 'Send the deck by Friday' }), titled({ _kind: 'asset', name: 'Van' }),
    ]).toEqual(['Call Ana back', 'Move office', 'Dentist', 'Ideas', 'Note', 'Note', 'Send the deck by Friday', 'Van']);
  });

  it('composed: the work store reads the title, and Data\'s rule whether it is deleted; the dish and recipe stores the name', async () => {
    const { db, work, ledger } = open();
    work.writeTask({ id: 't-1', source_id: 'recued.task', title: 'Call Ana back', done: false });
    work.writeTask({ id: 't-trash', source_id: 'recued.task', title: 'Old errand', done: false });
    expect(work.deleteTask('t-trash', { tombstone: true })).toBe(true);
    const compose = (withWork: boolean) => composeObservabilityRpcDeps({
      recipeStore: { get: (id: string) => (id === 'recipe-desk' ? { metadata: { name: 'Returns desk' } } : null) } as never,
      retryDishStore: { get: (id: string) => (id === 'dsh_desk' ? { name: '', recipe_id: 'recipe-desk' } : null) } as never,
      approvalStore: {} as never, packOperations: { shipped: () => [], installed: undefined }, eventBus: { emit: () => undefined } as never, serverStartedAt: 1, db,
      auditLog: createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection()),
      checkpointStore: createCheckpointStore(createInMemoryCollection<Checkpoint>()),
      commitStore: createCommitStore(createInMemoryCollection<Commit>()), runLedger: ledger,
      ...(withWork ? { workEntityStore: work } : {}),
      serverInstanceId: 'srv', pairing: undefined, circuitStore: undefined, getAutoRunHandle: () => undefined,
    }).executionFeedDeps!;
    const composed = compose(true);
    expect(composed.runLedger).toBe(ledger);
    expect(['t-1', 't-trash', 't-gone'].map((id) => composed.workRecordOf?.('task', id)))
      .toEqual([{ title: 'Call Ana back' }, { title: 'Old errand', deleted: true }, undefined]);
    expect([composed.aiAutomationNameOf?.('dsh_desk'), composed.aiAutomationNameOf?.('dsh_gone')]).toEqual(['Returns desk', undefined]);
    expect(compose(false)).not.toHaveProperty('workRecordOf');
  });
});
