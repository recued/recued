/** D-269 — the due-status sweep as the COMPOSITION ROOT builds it: real sqlite, the real stores, no builder mocks, and the task that
 *  registered is the one run.
 *
 *  ⛔ Written because audit mutations passed. With the policy read from the wrong place, or `isQuiet` never holding anything, every
 *  suite stayed green: they hand the sweep fakes of their own, and `wire-housekeeping-substrate.test.ts` mocks the task builders.
 *  (What the owner is told is not this sweep's: `d-269-work-reminders.test.ts`.) */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { RECUED_BUILTIN_SOURCE_ID } from '@recued/contracts';

import { composeHousekeepingScheduler, composeHousekeepingStores } from '../composition/bin/wire-housekeeping-substrate.js';
import { clearDefaultHousekeepingRegistry, getHousekeepingTask } from '../housekeeping/registry.js';
import { createNotificationKindPolicyStore } from '../storage/notification-kind-policy-store.js';
import { createQuietHoursStore } from '../storage/quiet-hours-store.js';
import { createServerTimeZoneStore } from '../storage/server-timezone-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';

const NOW = Date.parse('2026-06-15T12:00:00Z');
const HOUR = 3_600_000;

// The registry is a module-level singleton and the composer registers a dozen tasks: all of it resets.
beforeEach(clearDefaultHousekeepingRegistry);
afterEach(clearDefaultHousekeepingRegistry);

const compose = async (zone = 'UTC') => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db), policies = createNotificationKindPolicyStore(db), quietHours = createQuietHoursStore(db);
  const zones = createServerTimeZoneStore(db);
  zones.write('fixed', zone, NOW);
  for (const kind of ['task', 'commitment'] as const) {
    work.registerSource({ id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind, source_kind: 'builtin', source_label: 'Recued',
      write_capable: true, registered_at: NOW - HOUR });
  }
  work.writeTask({ id: 't-1', source_id: RECUED_BUILTIN_SOURCE_ID('task'), title: 'renew the domain', done: false, due_at: NOW + 6 * HOUR }, NOW - HOUR);
  const events: string[] = [];
  await composeHousekeepingScheduler({
    db, stores: composeHousekeepingStores({ db }), enrichmentProducers: new Map(),
    // Everything this task does not touch is a placeholder: the point is the real wiring of the stores above.
    enrichmentStore: {}, recipeStore: {}, collectionRegistry: {}, cacheBlobs: {}, eventBus: { emit: () => {} }, auditLog: undefined,
    warehouseBus: { emit: (event: { slug: string; event_kind: string }) => { events.push(`${event.slug} ${event.event_kind}`); } },
    now: () => NOW, llmCallables: { llm: () => {}, llmWithMeta: () => {}, embed: () => {}, probeAiPath: () => {} },
    workEntityStore: work, notificationKindPolicyStore: policies, quietHoursStore: quietHours, serverTimeZoneStore: zones,
  } as never);
  const task = getHousekeepingTask('work-entity-due-status-sweep');
  expect(task).toBeDefined();
  /** The events of one cycle at that time. */
  const cycle = async (at: number): Promise<string[]> => {
    events.length = 0;
    await task!.step({ now: () => at } as never, { kind: 'start' } as never, 1000);
    return [...events];
  };
  return { work, policies, quietHours, cycle };
};

describe('the due-status sweep, composed as the server composes it', () => {
  it('⛔ emits for a task of the store, as early as the owner set that kind, and not at all with it turned off', async () => {
    const { policies, cycle } = await compose();
    policies.write('task', { offset_ms: HOUR }, NOW);
    expect(await cycle(NOW)).toEqual([]);
    policies.write('task', { offset_ms: 12 * HOUR }, NOW);
    expect(await cycle(NOW)).toEqual(['task due_soon']);
    policies.write('task', { enabled: false }, NOW);
    expect(await cycle(NOW + 7 * HOUR)).toEqual([]);
  });

  it('⛔ holds in quiet hours, on the server\'s clock, and emits after them', async () => {
    const { quietHours, cycle } = await compose('America/New_York');
    // 8:00 AM in New York at NOW.
    quietHours.write({ enabled: true, from_minute: 7 * 60, to_minute: 9 * 60, applies_to: ['notification'] }, NOW);
    expect(await cycle(NOW)).toEqual([]);
    expect(await cycle(NOW + HOUR)).toEqual(['task due_soon']);
  });

  it('⛔ keeps a promise for a day `due_soon` all through that day in the server\'s zone', async () => {
    // "Due Monday" (Monday's UTC midnight) read overdue on Sunday evening in Pacific time.
    const { work, cycle } = await compose('America/Los_Angeles');
    work.writeCommitment({ id: 'c-1', source_id: RECUED_BUILTIN_SOURCE_ID('commitment'), direction: 'outbound', statement: 'send the deck',
      derivation: 'user_declared', promised_for_at: Date.UTC(2026, 8, 28) }, NOW);
    const statusAt = async (at: string) => { await cycle(Date.parse(at)); return work.readCommitment('c-1')?.due_status; };
    expect(await statusAt('2026-09-27T20:00:00-07:00')).toBe('due_soon');
    expect(await statusAt('2026-09-28T23:30:00-07:00')).toBe('due_soon');
    expect(await statusAt('2026-09-29T00:05:00-07:00')).toBe('overdue');
  });
});
