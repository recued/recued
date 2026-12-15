/** D-410 slice 4b — a work record an AI automation's turn made is in the ledger of what runs nobody watched made
 *  (§8, §15.6; §6, ruling 9), so a run the record starts can name the automation that made it: the upsert stamps it
 *  (`stampAiAutomationCreate`, `work-entity-crud-handler.ts`), its case as its run; and the work store forgets it when
 *  the record's row is deleted, whoever deletes it (`ensureWorkEntitySchema`'s triggers). Through the composed server,
 *  with the owner's answer, in `d-410-slice-3-automation-composed.test.ts`. */
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { ledgerRecordKey, type ExecutionSource, type LedgerRecordRef } from '@recued/contracts';

import { handleWorkEntityUpsert, type WorkEntityCrudRpcDeps } from '../work-entity-crud-handler.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createRunRecordLedgerStore, type RunRecordLedgerStore } from '../storage/run-record-ledger-store.js';
import {
  ASSET_TABLE, BOOKING_TABLE, COMMITMENT_TABLE, createWorkEntityStore, ensureWorkEntitySchema, NOTE_TABLE, PROJECT_TABLE,
  TASK_TABLE,
} from '../storage/work-entity-store.js';

const AUTOMATION: ExecutionSource = {
  channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: 'recipe-desk',
  ai_automation: { automation_id: 'dsh_desk', case_id: 'case-1', incident_rank: 'routine', grid: { preset: 'balanced' } },
} as ExecutionSource;
const OWNER: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'u', client_token_id: 't' };
const RULE: ExecutionSource = { channel: 'reactive', actor: 'system', event_kind: 'data.mail.item.created', source_recipe: 'r' };

const task = (id: string): LedgerRecordRef => ({ kind: 'work', entity: 'task', id });
const note = (id: string): LedgerRecordRef => ({ kind: 'work', entity: 'note', id });

const open = (order: 'work-first' | 'ledger-first' = 'work-first') => {
  const db = new Database(':memory:');
  let ledger: RunRecordLedgerStore;
  if (order === 'ledger-first') { ledger = createRunRecordLedgerStore(db); ensureWorkEntitySchema(db); } else {
    ensureWorkEntitySchema(db); ledger = createRunRecordLedgerStore(db);
  }
  const work = createWorkEntityStore(db);
  // Recued's own Sources, as a server registers them.
  for (const kind of ['task', 'note'] as const) work.registerSource({ id: `recued.${kind}`, top_tier_kind: kind,
    source_kind: 'builtin', source_label: 'Recued', write_capable: true, registered_at: 1 });
  return { db, work, ledger };
};
const RUN = { run_id: 'case-1', run_kind: 'ai_automation' as const, at: 1, dish_id: 'dsh_desk' };

describe('D-410 slice 4b — a work record\'s entries go with its row (§15.6)', () => {
  it('deleting a record forgets its entries, whoever deletes it; a tombstone keeps them; other records keep theirs', () => {
    const { db, work, ledger } = open();
    work.writeTask({ id: 't-1', source_id: 'recued.task', title: 'Call Ana back', done: false });
    work.writeTask({ id: 't-2', source_id: 'recued.task', title: 'Reply to Bo', done: false });
    work.writeNote({ id: 't-1', source_id: 'recued.note', body: 'A note with the task\'s id' });
    const records = { kind: 'records', publisher: 'recued-core', pack_slug: 'invoice-book', entity: 'invoice', id: 't-1' } as const;
    const vendor = { kind: 'op', catalog_slug: 'xero', resource: 'bill', id: 't-1' } as const;
    for (const record of [task('t-1'), task('t-2'), note('t-1'), records, vendor]) {
      ledger.stamp([{ action: 'made', record, operation_id: 'op' }], RUN);
    }
    // In the trash it can be restored: it still exists, and so do its entries.
    expect(work.deleteTask('t-1', { tombstone: true })).toBe(true);
    expect(ledger.forRecord(task('t-1'))).toHaveLength(1);
    expect(work.deleteTask('t-1')).toBe(true);
    expect(ledger.forRecord(task('t-1'))).toEqual([]);
    // Another task, the note sharing its id, and the other kinds of record, keep theirs.
    for (const record of [task('t-2'), note('t-1'), records, vendor]) {
      expect(ledger.forRecord(record), JSON.stringify(record)).toHaveLength(1);
    }
    // Whoever deletes the row: a statement of its own, not the store's method.
    db.prepare(`DELETE FROM ${NOTE_TABLE} WHERE id = ?`).run('t-1');
    expect(ledger.forRecord(note('t-1'))).toEqual([]);
  });

  it('each kind\'s table forgets its own kind\'s entries, by the key the ledger writes', () => {
    const { db } = open();
    const tables = { task: TASK_TABLE, note: NOTE_TABLE, commitment: COMMITMENT_TABLE, project: PROJECT_TABLE,
      booking: BOOKING_TABLE, asset: ASSET_TABLE } as const;
    for (const [entity, table] of Object.entries(tables)) {
      const trigger = db.prepare("SELECT tbl_name, sql FROM sqlite_master WHERE type = 'trigger' AND name = ?")
        .get(`forget_run_ledger_${entity}`) as { tbl_name: string; sql: string } | undefined;
      expect({ entity, table: trigger?.tbl_name }).toEqual({ entity, table });
      const key = ledgerRecordKey({ kind: 'work', entity: entity as keyof typeof tables, id: '' });
      expect(trigger!.sql).toContain(`'${key}' || OLD.id`);
    }
  });

  it('a work database with no ledger store still opens, and deletes its records', () => {
    // SQLite checks a trigger's tables when a statement deleting from its table is prepared, and the work store
    // prepares those as it opens: without the ledger's table here, it would not open at all.
    const db = new Database(':memory:');
    ensureWorkEntitySchema(db);
    expect(() => createWorkEntityStore(db)).not.toThrow();
    const work = createWorkEntityStore(db);
    work.registerSource({ id: 'recued.task', top_tier_kind: 'task', source_kind: 'builtin', source_label: 'Recued',
      write_capable: true, registered_at: 1 });
    work.writeTask({ id: 't-1', source_id: 'recued.task', title: 'Call Ana back', done: false });
    expect(() => work.deleteTask('t-1')).not.toThrow();
    expect(work.readTask('t-1')).toBeNull();
  });

  it('the ledger\'s table is there whichever store a server opens first', () => {
    for (const order of ['work-first', 'ledger-first'] as const) {
      const { work, ledger } = open(order);
      work.writeTask({ id: 't-2', source_id: 'recued.task', title: 'Reply to Bo', done: false });
      ledger.stamp([{ action: 'made', record: task('t-2'), operation_id: 'work.create' }], RUN);
      work.deleteTask('t-2');
      expect({ order, entries: ledger.forRecord(task('t-2')) }).toEqual({ order, entries: [] });
    }
  });
});

describe('D-410 slice 4b — an AI automation\'s create is stamped, its case as its run', () => {
  /** The real store and ledger; the create itself a fake that writes the row, as a local Source does. */
  const deps = (opts: { readThrough?: true; fail?: true; ledgerThrows?: true; noLedger?: true } = {}) => {
    const { work, ledger } = open();
    const taskCreate = vi.fn(async (input: { title: string }) => {
      if (opts.fail) throw new Error('the source refused it');
      if (opts.readThrough) {
        // A read-through Source's record: the vendor's id, and no row here.
        return { task: { ...work.writeTask({ id: 'scratch', source_id: 'recued.task', title: input.title, done: false }),
          id: 'we1:remote-7', source_id: 'todo-app' } };
      }
      return { task: work.writeTask({ id: 't-9', source_id: 'recued.task', title: input.title, done: false }) };
    });
    const noteCreate = vi.fn(async (input: { body: string }) => ({
      note: work.writeNote({ id: 'n-9', source_id: 'recued.note', body: input.body }),
    }));
    const taskUpdate = vi.fn(async (input: { id: string; title: string }) => ({
      task: work.writeTask({ id: input.id, source_id: 'recued.task', title: input.title, done: false }),
    }));
    const stamp = opts.ledgerThrows ? vi.fn(() => { throw new Error('disk full'); }) : vi.fn(ledger.stamp);
    const built = {
      store: work,
      resolver: createWorkEntityResolver(work, {}),
      dispatchers: { taskCreate, noteCreate, taskUpdate },
      ...(opts.noLedger ? {} : { runRecordLedger: { stamp } }),
    } as unknown as WorkEntityCrudRpcDeps;
    return { built, ledger, stamp, work };
  };

  it('made, by the automation (its dish, its recipe), its case as its run; a task and a note alike', async () => {
    const t = deps();
    const { entity } = await handleWorkEntityUpsert(t.built, { kind: 'task', title: 'Call Ana back' } as never, AUTOMATION);
    expect(entity).toMatchObject({ _kind: 'task', id: 't-9' });
    expect(t.ledger.forRecord(task('t-9'))).toEqual([{
      action: 'made', record: task('t-9'), operation_id: 'work.create', run_id: 'case-1', run_kind: 'ai_automation',
      at: expect.any(Number), recipe_id: 'recipe-desk', dish_id: 'dsh_desk',
    }]);
    await handleWorkEntityUpsert(t.built, { kind: 'note', body: 'What Ana asked' } as never, AUTOMATION);
    expect(t.ledger.forRecord(note('n-9'))).toEqual([expect.objectContaining({ run_id: 'case-1', dish_id: 'dsh_desk' })]);
    // The case's run lists what it made.
    expect(t.ledger.forRun('case-1').map((entry) => entry.record)).toEqual([task('t-9'), note('n-9')]);
  });

  it('a source that names no case: the automation itself is the run', async () => {
    const t = deps();
    const noCase = {
      channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: 'recipe-desk',
      ai_automation: { automation_id: 'dsh_desk', incident_rank: 'routine', grid: { preset: 'balanced' } },
    } as ExecutionSource;
    await handleWorkEntityUpsert(t.built, { kind: 'task', title: 'Call Ana back' } as never, noCase);
    expect(t.ledger.forRecord(task('t-9'))).toEqual([expect.objectContaining({ run_id: 'dsh_desk', dish_id: 'dsh_desk' })]);
  });

  it('⛔ not the owner\'s own create, a rule\'s, or one with no source; not an update', async () => {
    for (const source of [OWNER, RULE, undefined]) {
      const t = deps();
      await handleWorkEntityUpsert(t.built, { kind: 'task', title: 'Call Ana back' } as never, source);
      expect({ source: source?.channel, stamped: t.stamp.mock.calls.length }).toEqual({ source: source?.channel, stamped: 0 });
      expect(t.ledger.forRecord(task('t-9'))).toEqual([]);
    }
    const t = deps();
    t.work.writeTask({ id: 't-3', source_id: 'recued.task', title: 'Old title', done: false });
    await handleWorkEntityUpsert(t.built, { kind: 'task', id: 't-3', title: 'New title' } as never, AUTOMATION);
    expect(t.stamp).not.toHaveBeenCalled();
  });

  it('⛔ not a read-through Source\'s record (no row here would forget it), nor a create that failed', async () => {
    const through = deps({ readThrough: true });
    const { entity } = await handleWorkEntityUpsert(through.built, { kind: 'task', title: 'Call Ana back' } as never, AUTOMATION);
    expect(entity.id).toBe('we1:remote-7');
    expect(through.stamp).not.toHaveBeenCalled();
    const failed = deps({ fail: true });
    await expect(handleWorkEntityUpsert(failed.built, { kind: 'task', title: 'Call Ana back' } as never, AUTOMATION))
      .rejects.toThrow('the source refused it');
    expect(failed.stamp).not.toHaveBeenCalled();
  });

  it('the ledger never fails the write; without one, nothing is stamped; the checks still run first, in their order', async () => {
    const broken = deps({ ledgerThrows: true });
    await expect(handleWorkEntityUpsert(broken.built, { kind: 'task', title: 'Call Ana back' } as never, AUTOMATION))
      .resolves.toMatchObject({ entity: { id: 't-9' } });
    expect(broken.stamp).toHaveBeenCalledTimes(1);
    const none = deps({ noLedger: true });
    await expect(handleWorkEntityUpsert(none.built, { kind: 'task', title: 'Call Ana back' } as never, AUTOMATION))
      .resolves.toMatchObject({ entity: { id: 't-9' } });
    expect(none.ledger.forRecord(task('t-9'))).toEqual([]);
    // An unknown kind is refused as before, before its id is read.
    await expect(handleWorkEntityUpsert(none.built, { kind: 'contact', id: 7 } as never, AUTOMATION))
      .rejects.toThrow("work_entity.upsert: unknown work entity kind 'contact'");
  });
});
