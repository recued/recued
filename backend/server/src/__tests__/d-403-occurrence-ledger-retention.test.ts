/** D-403, 2026-11-28 — the occurrence ledgers' cleanup. The owner chose "Unread + 90-day window": the rows
 *  of a deleted or replaced schedule or trigger, a schedule's fires after 30 days, a trigger's events after
 *  90, and never a row an approval holds. Every row here is written by its real writer: the schedule
 *  store's fire note, a trigger's capture and ordinary claim, and an approved trigger's offered event and
 *  claimed run. */
import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import type { Schedule } from '@recued/scheduler';
import type { WarehouseEvent } from '@recued/warehouse-events';
import { createScheduleStore } from '../schedule-store.js';
import { createAutoRunSettingsStore, createCircuitBreakerStore } from '../auto-run-scheduler.js';
import { createEventTriggersStore } from '../triggers/store.js';
import { createRecipeStore } from '../recipe-store.js';
import { createPreapprovalActivations } from '../storage/preapproval-activations.js';
import { createPreapprovalTriggerIngress } from '../storage/preapproval-trigger-ingress.js';
import { registerPreapprovalInvalidator } from '../storage/preapproval-lifecycle.js';
import {
  createPreapprovalOccurrenceRetention,
  SCHEDULE_FIRE_NOTE_DAYS,
  TRIGGER_EVENT_DAYS,
} from '../storage/preapproval-occurrence-retention.js';
import { fixtureRecipe, preparedPlan, repositoryFixture, decisionInput, ownerResponder } from './d-261-fixtures.js';

const DAY = 86_400_000;
const databases: Database.Database[] = [];
afterEach(() => { for (const db of databases.splice(0)) if (db.open) db.close(); });

const connect = () => {
  const db = new Database(':memory:');
  databases.push(db);
  const state = { now: 1_000, locked: false };
  const schedules = createScheduleStore(db);
  const triggers = createEventTriggersStore(db);
  const activations = createPreapprovalActivations({ db, schedules, autoRun: createAutoRunSettingsStore(db),
    circuits: createCircuitBreakerStore(db), triggers, recipes: createRecipeStore('/d403-no-bundled-recipes', db), now: () => state.now });
  const { repository, codec } = repositoryFixture(db, state, {
    validateLive: (plan, stage) => activations.validate(plan, !['prepare', 'decide'].includes(stage)),
    activate: activations.activate,
    selectOccurrence: (plan, candidate) => activations.selectOccurrence(plan, candidate.future_execution_ref,
      candidate.occurrence_key, candidate.payload_hash),
  });
  registerPreapprovalInvalidator(db, (kind, key, incarnation) => repository.invalidateDependency(kind, key, incarnation));
  return { db, state, schedules, triggers, activations, repository, ingress: createPreapprovalTriggerIngress(db, codec, () => state.now) };
};
const schedule = (schedule_id: string): Schedule => ({
  schedule_id, recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core', cron_expression: '* * * * *', enabled: true,
  created_at: 0, last_run_at: null, next_run_at: 60_000, last_status: null, last_error: null,
});
const rows = (db: Database.Database, key: string) => (db.prepare(`SELECT occurrence_key, future_ref IS NOT NULL AS held
  FROM preapproval_occurrences WHERE target_key = ? ORDER BY occurrence_key`).all(key) as Array<{ occurrence_key: string; held: number }>);

describe('the occurrence ledgers\' cleanup', () => {
  it('a schedule\'s fires stay 30 days and then go; a deleted schedule\'s, and a replaced one\'s older fires, at once', () => {
    const f = connect();
    f.schedules.set(schedule('kept'));
    f.schedules.noteQualifyingOccurrence!('kept', 'due:60000');
    f.schedules.noteQualifyingOccurrence!('kept', 'due:120000');
    f.schedules.set(schedule('deleted'));
    f.schedules.noteQualifyingOccurrence!('deleted', 'due:60000');
    f.schedules.delete('deleted');
    f.schedules.set(schedule('replaced'));
    f.schedules.noteQualifyingOccurrence!('replaced', 'due:60000');
    f.schedules.delete('replaced');
    f.schedules.set(schedule('replaced'));
    f.schedules.noteQualifyingOccurrence!('replaced', 'due:120000');
    const retention = createPreapprovalOccurrenceRetention(f.db);

    // Now: only what nothing reads any more.
    expect(retention.pruneBatch(Date.now(), 100)).toEqual({ replaced: 2, schedule_fires: 0, trigger_events: 0, event_identities: 0, more: false });
    expect(rows(f.db, 'deleted')).toEqual([]);
    expect(rows(f.db, 'replaced')).toEqual([{ occurrence_key: 'due:120000', held: 0 }]);
    expect(rows(f.db, 'kept')).toHaveLength(2);
    // A day short of 30, the fires stay; past it, they go.
    expect(retention.pruneBatch(Date.now() + (SCHEDULE_FIRE_NOTE_DAYS - 1) * DAY, 100).schedule_fires).toBe(0);
    expect(retention.pruneBatch(Date.now() + (SCHEDULE_FIRE_NOTE_DAYS + 1) * DAY, 100).schedule_fires).toBe(3);
    expect(rows(f.db, 'kept')).toEqual([]);
    // And the schedule notes its next fire as before.
    f.schedules.noteQualifyingOccurrence!('kept', 'due:180000');
    expect(rows(f.db, 'kept')).toEqual([{ occurrence_key: 'due:180000', held: 0 }]);
  });

  it('⛔ a trigger\'s events go after 90 days, and never the event an approval was offered nor its run\'s slot', async () => {
    const f = connect();
    const trigger = f.triggers.create({ trigger_id: 'event-trigger', recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core',
      enabled: true, pattern: 'data.test.live.item.updated', created_at: 1_000 });
    const event: WarehouseEvent = { platform: 'test', slug: 'live', entity_type: 'item', event_kind: 'updated', record_id: 'a', at: 1_001,
      record: { message: 'an ordinary event' } };
    // An ordinary run on an event: its identity, and the row that says it ran.
    const ordinary = f.activations.captureTrigger(trigger, event, f.ingress)!;
    expect(ordinary.kind).toBe('ordinary');
    expect(f.activations.claimOrdinaryTrigger(ordinary as Extract<typeof ordinary, { kind: 'ordinary' }>)).toBe(true);
    // Then the owner approves the trigger's next run, and the next event is the one it is offered.
    const plan = preparedPlan();
    plan.request.activation = { kind: 'next_trigger', trigger_id: trigger.trigger_id, expected_revision: 1 };
    plan.target = f.activations.prepareTarget(plan.request);
    const prepared = await f.repository.prepare(plan, false);
    await f.repository.decide(await decisionInput(f.repository, prepared.proposal_id), ownerResponder);
    const next = { ...event, at: 1_002, record: { message: 'the event the approval takes' } };
    expect(f.activations.captureTrigger(trigger, next, f.ingress)).toMatchObject({ kind: 'preapproved' });
    const offered = await f.ingress.read(prepared.future_execution_ref);
    // Claimed as the driver claims it: the slot after the one the approval was given.
    const selected = f.activations.resolveAutomationActivation('next_trigger', trigger.trigger_id, false);
    if (selected.kind !== 'preapproved') throw new Error('the approval does not own the trigger');
    await f.repository.claimRun({ future_execution_ref: prepared.future_execution_ref, run_id: 'approved-run', worker_id: 'worker',
      occurrence_key: offered.candidate.event_key, occurrence_sequence: selected.selector_sequence + 1,
      payload_hash: offered.candidate.payload_hash });
    expect(rows(f.db, trigger.trigger_id)).toEqual([
      { occurrence_key: ordinary.event_key, held: 0 }, { occurrence_key: offered.candidate.event_key, held: 1 },
    ].sort((a, b) => a.occurrence_key.localeCompare(b.occurrence_key)));
    const seen = () => (f.db.prepare('SELECT event_key FROM preapproval_trigger_ingress ORDER BY event_key').all() as Array<{ event_key: string }>)
      .map((row) => row.event_key);
    expect(seen()).toEqual([ordinary.event_key, offered.candidate.event_key].sort());

    const retention = createPreapprovalOccurrenceRetention(f.db);
    expect(retention.pruneBatch(f.state.now + (TRIGGER_EVENT_DAYS - 1) * DAY, 100))
      .toMatchObject({ trigger_events: 0, event_identities: 0 });
    expect(retention.pruneBatch(f.state.now + (TRIGGER_EVENT_DAYS + 1) * DAY, 100))
      .toMatchObject({ trigger_events: 1, event_identities: 1 });
    expect(rows(f.db, trigger.trigger_id)).toEqual([{ occurrence_key: offered.candidate.event_key, held: 1 }]);
    expect(seen()).toEqual([offered.candidate.event_key]);
    // The approval still reads the event it was offered.
    expect((await f.ingress.read(prepared.future_execution_ref)).event).toEqual(next);
  });

  it('a batch at a time, saying when there may be more', () => {
    const f = connect();
    f.schedules.set(schedule('busy'));
    for (const at of [1, 2, 3, 4, 5]) f.schedules.noteQualifyingOccurrence!('busy', `due:${at * 60_000}`);
    const retention = createPreapprovalOccurrenceRetention(f.db);
    const later = Date.now() + 40 * DAY;
    expect(retention.pruneBatch(later, 2)).toMatchObject({ schedule_fires: 2, more: true });
    expect(retention.pruneBatch(later, 2)).toMatchObject({ schedule_fires: 2, more: true });
    expect(retention.pruneBatch(later, 2)).toMatchObject({ schedule_fires: 1, more: false });
  });

  it('reads by age through its two indexes, never a scan', () => {
    const f = connect();
    createPreapprovalOccurrenceRetention(f.db).pruneBatch(Date.now(), 1);
    const plan = (sql: string, ...args: unknown[]) => (f.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as Array<{ detail: string }>)
      .map((row) => row.detail).join(' | ');
    expect(plan(`SELECT rowid FROM preapproval_occurrences WHERE target_kind = ? AND future_ref IS NULL AND consumed_at < ? LIMIT ?`, 'next_schedule', 0, 1))
      .toMatch(/USING (COVERING )?INDEX preapproval_occurrences_unbound_age/u);
    expect(plan(`SELECT ingress_sequence FROM preapproval_trigger_ingress WHERE received_at < ? LIMIT ?`, 0, 1))
      .toMatch(/USING (COVERING )?INDEX preapproval_trigger_ingress_received/u);
  });

  it('a server that never composed reviewed executions: nothing to do, and no table made', () => {
    const empty = new Database(':memory:');
    databases.push(empty);
    expect(createPreapprovalOccurrenceRetention(empty).pruneBatch(Date.now(), 100))
      .toEqual({ replaced: 0, schedule_fires: 0, trigger_events: 0, event_identities: 0, more: false });
    expect(empty.prepare('SELECT count(*) AS n FROM sqlite_master').get()).toEqual({ n: 0 });
  });
});
