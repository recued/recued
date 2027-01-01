/** A daily recipe runs once on each of its days (2027-01-01): a made-up digest on the composed server, started by its
 *  own timer. Hourly checks inside its hours used to send it at each of them, and not at all when the computer slept. */
import type { RecipeDefinition } from '@recued/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAutoRunSettingsStore, createCircuitBreakerStore, createServerAutoRunScheduler } from '../auto-run-scheduler.js';
import { createDish } from '../dish-handler.js';
import type { HousekeepingContext } from '../housekeeping/registry.js';
import { auditCompactionTask } from '../housekeeping/tasks/audit-compaction.js';
import { createServerTimeZoneStore } from '../storage/server-timezone-store.js';
import { bootMailFactsServer } from './helpers/mail-facts-live-server.js';

const MINUTE = 60_000, HOUR = 60 * MINUTE;
/** The owner's zone, hardly that of the machine that runs the test. */
const ZONE = 'Asia/Kolkata', THURSDAY = Date.parse('2026-10-01T00:00:00+05:30');

const DIGEST = {
  recipe_id: 'morning-digest', version: 1, ttl: 0, chat_exposed: false, requires: ['notification_send'],
  metadata: { name: 'Morning digest', description: 'Says good morning.', author: 'recued-core', tags: [], supported_platforms: [], budget_ms: 30_000 },
  variables: { title: { label: 'Title', type: 'string', default: 'Good morning' }, down_until: { label: 'Down until', type: 'number', default: 0 } },
  auto_run: { interval_ms: HOUR, dynamic: false },
  trigger_steps: [{ id: 'morning', op: 'core.watch.time', args: { weekdays: [1, 2, 3, 4, 5], start_hour: 8, end_hour: 11, once_a_day: true } }],
  steps: [
    { id: 'now', transform: 'date_add', date: 'now', amount: 0, unit: 'days' },
    { id: 'hour', transform: 'date_format', date: '{{step.now}}', format: 'HH', time_zone: ZONE },
    // The account it reads is down until this hour.
    { id: 'hour_now', transform: 'to_number', input: '{{step.hour}}', fail_on: '{{step.hour_now}} less {{config.down_until}}' },
    { id: 'notify', op: 'core.notification.send', args: { channels: ['in_app'], title: '{{config.title}}', text: 'Here is your day.' } },
  ],
  output: { render: [{ type: 'text', source: 'step.hour' }] },
} as unknown as RecipeDefinition;

/** The same mornings, but what it does waits for the owner's yes. */
const ASKS = {
  ...DIGEST, recipe_id: 'morning-tidy-up', requires: [], variables: {},
  steps: [...DIGEST.steps.slice(0, 2), { id: 'cancel', op: 'core.reminder.cancel', args: { reminder_id: 'rem_old' } }],
} as unknown as RecipeDefinition;

/** No hours of its own: it runs at every check, as most timers do. */
const EACH_HOUR = { ...DIGEST, recipe_id: 'hourly-look', trigger_steps: [] } as unknown as RecipeDefinition;

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()!();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const boot = async (now = THURSDAY) => {
  vi.useFakeTimers({ toFake: ['Date'], now });
  const f = await bootMailFactsServer([], {});
  closers.push(f.close);
  createServerTimeZoneStore(f.storage.db!).write('fixed', ZONE, now);
  for (const recipe of [DIGEST, ASKS, EACH_HOUR]) f.storage.recipeStore.save(recipe, 'recued-core', 'inline');
  const { executeDeps } = f.execution, settingsStore = createAutoRunSettingsStore(f.storage.db!);
  const switchOn = (config_overlay: Record<string, unknown> = {}, { recipe_id } = DIGEST): void => {
    const { dish } = createDish(f.dishDeps, { recipe_id, publisher_id: 'recued-core', enabled: true, config_overlay });
    settingsStore.setEnabled(dish.dish_id, recipe_id, true);
  };
  const inApp = vi.spyOn(f.collection.channelDispatchers!, 'in_app');
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  let unlocked = true;
  const starts = async () => {
    const made = createServerAutoRunScheduler({ recipeStore: executeDeps.recipeStore, executeDeps, dishStore: executeDeps.dishStore!,
      settingsStore, circuitStore: createCircuitBreakerStore(f.storage.db!), isVaultUnlocked: () => unlocked,
      setTimer: () => null, clearTimer: () => undefined });
    await made.start();
    await made.settled!();
    return made;
  };
  let server = await starts();
  /** The clean-up of an idle server deletes the records of repeated runs, and a daily recipe asks those records. */
  let cleaned: Parameters<typeof auditCompactionTask.step>[1] = { kind: 'time', last_seen_at: 0 };
  const cleansUp = async (): Promise<void> => {
    const done = await auditCompactionTask.step({ db: f.storage.db!, now: Date.now } as HousekeepingContext, cleaned, 1_000);
    cleaned = done.cursor ?? cleaned;
  };
  const sent: string[] = [];
  /** Awake for so many hours: each timer looks once a minute. Returns when each message came, sorted: two dishes due at once run in no fixed order. */
  const awake = async (hours: number): Promise<string[]> => {
    await server.refreshRoster();
    for (let i = 0; i < hours * 60; i += 1) {
      const before = inApp.mock.calls.length;
      if (server.roster.size > 0) await server.tick();
      for (const [{ title }] of inApp.mock.calls.slice(before)) sent.push(`${clock.format(Date.now())} ${title}`);
      await cleansUp();
      vi.setSystemTime(Date.now() + MINUTE);
    }
    return sent.splice(0).sort();
  };
  const asleep = (hours: number): void => { vi.setSystemTime(Date.now() + hours * HOUR); };
  /** Every run on record: when it started and how it ended. */
  const runs = (): string[] => (f.storage.db!.prepare('SELECT data FROM audit_entries').all() as Array<{ data: string }>)
    .map(({ data }) => JSON.parse(data) as { started_at: number; commit_status: string }).sort((a, b) => a.started_at - b.started_at)
    .map((run) => `${clock.format(run.started_at)} ${run.commit_status}`);
  return { switchOn, awake, asleep, runs, lock: (locked: boolean) => { unlocked = !locked; }, restart: async () => { await server.stop(); server = await starts(); } };
};

describe('a recipe that runs once a day, on its own timer', () => {
  it('one message a morning; later the same day when the computer slept through it; none for a day that is over', async () => {
    const w = await boot();
    w.switchOn();
    expect(await w.awake(24)).toEqual(['Thu 08:06 Good morning']);
    expect(await w.awake(7)).toEqual([]);
    w.asleep(4); // Friday 7:00 to 11:00
    expect(await w.awake(13)).toEqual(['Fri 11:06 Good morning']);
    expect(await w.awake(48)).toEqual([]);
    w.asleep(31); // all of Monday, to Tuesday 7:00
    expect(await w.awake(24)).toEqual(['Tue 08:06 Good morning']);
  }, 60_000);

  it('a restart repeats nothing, and two dishes of one recipe each have their own day', async () => {
    const w = await boot();
    w.switchOn();
    w.switchOn({ title: 'Guten Morgen' });
    expect(await w.awake(9)).toEqual(['Thu 08:06 Good morning', 'Thu 08:06 Guten Morgen']);
    for (let i = 0; i < 3; i += 1) {
      await w.restart();
      expect(await w.awake(1)).toEqual([]);
    }
  }, 60_000);

  it('a run that failed is tried again within its hours, and not after them', async () => {
    const w = await boot();
    w.switchOn({ down_until: 9 });
    expect(await w.awake(24)).toEqual(['Thu 09:06 Good morning']);
    expect(w.runs()).toEqual(['Thu 08:06 failed', 'Thu 09:06 succeeded']);
  }, 60_000);

  it('an account that is down all day costs only the tries of its hours', async () => {
    const w = await boot();
    w.switchOn({ down_until: 24 });
    expect(await w.awake(48)).toEqual([]);
    expect(w.runs()).toEqual(['Thu', 'Fri'].flatMap((day) => ['08', '09', '10'].map((hour) => `${day} ${hour}:06 failed`)));
  }, 60_000);

  it('a run that waits for the owner is the day\'s run: they are asked once', async () => {
    const w = await boot();
    w.switchOn({}, ASKS);
    await w.awake(24);
    expect(w.runs()).toEqual(['Thu 08:06 awaiting_approval']);
  }, 60_000);

  it('waits six minutes for the network and new mail after Recued was off, asleep or locked, as no other timer does', async () => {
    const w = await boot(THURSDAY + 8 * HOUR + 20 * MINUTE);
    w.switchOn();
    w.switchOn({ title: 'Each hour' }, EACH_HOUR);
    expect(await w.awake(1)).toEqual(['Thu 08:20 Each hour', 'Thu 08:26 Good morning']);
    w.asleep(24); // to Friday 9:20
    expect(await w.awake(1)).toEqual(['Fri 09:20 Each hour', 'Fri 09:26 Good morning']);
    w.lock(true); // to Monday 9:20
    expect(await w.awake(71)).toEqual([]);
    w.lock(false);
    expect(await w.awake(1)).toEqual(['Mon 09:20 Each hour', 'Mon 09:26 Good morning']);
  }, 60_000);

  it('the first timer of all starts at once: that none looked at the clock before was no sleep', async () => {
    const w = await boot(THURSDAY + 6 * HOUR);
    expect(await w.awake(3)).toEqual([]);
    w.switchOn();
    expect(await w.awake(1)).toEqual(['Thu 09:00 Good morning']);
  }, 60_000);

  it('switched on in the afternoon, it begins the next morning', async () => {
    const w = await boot(THURSDAY + 14 * HOUR);
    w.switchOn();
    expect(await w.awake(20)).toEqual(['Fri 08:06 Good morning']);
  }, 60_000);
});
