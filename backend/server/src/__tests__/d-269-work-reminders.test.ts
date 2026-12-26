/** D-269 — the reminders of tasks, promises and bookings, sent on the minute (`work-entity-reminder-sweep.ts`), and the card of what
 *  came due in quiet hours. Through the wiring the server boots with, over the real stores: until 2026-12-24 the tests handed the
 *  sweep lists of their own, and none saw that it was given 100 rows at most, or that "When it is due" was never sent.
 *  December 2026 in Chicago, six hours behind UTC; the 24th is a Thursday. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID, timedDueMs, type ExecutionSource } from '@recued/contracts';
import { createKernelAdapter, type KernelDispatchers, type ResolvedCall } from '@recued/ingredients';

import { wireOwnerDueMark, wireWorkReminders } from '../composition/bin/wire-reminders.js';
import { buildQuietHoursReleaseHandler } from '../quiet-hours-release-handler.js';
import { createNotificationKindPolicyStore, type NotificationKindPolicyStore } from '../storage/notification-kind-policy-store.js';
import { createQuietHoursStore, type QuietHoursStore } from '../storage/quiet-hours-store.js';
import { createReminderLedgerStore } from '../storage/reminder-ledger-store.js';
import { createServerTimeZoneStore } from '../storage/server-timezone-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema, type WorkEntityStore } from '../storage/work-entity-store.js';
import { handleWorkEntityUpsert } from '../work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';

const at = (wall: string): number => Date.parse(`2026-12-${wall.replace(' ', 'T')}:00-06:00`);
/** Due on a day, without a time: that day's UTC midnight (`due-day.ts`). */
const onDay = (date: number): number => Date.UTC(2026, 11, date);
const HOUR = 3_600_000, DAY = 24 * HOUR;
let db: Database.Database, work: WorkEntityStore, policies: NotificationKindPolicyStore, quietHours: QuietHoursStore;
let now: number, tick: () => void, mayDeliver: boolean, sent: string[], approvalsSentAgain: number;

const task = (title: string, due_at: number, patch: object = {}) =>
  work.writeTask({ id: title, source_id: RECUED_BUILTIN_SOURCE_ID('task'), title, done: false, due_at, ...patch }, now);
const promise = (statement: string, promised_for_at: number, patch: object = {}) =>
  work.writeCommitment({ id: statement, source_id: RECUED_BUILTIN_SOURCE_ID('commitment'), direction: 'outbound', statement,
    derivation: 'user_declared', promised_for_at, ...patch }, now);
const booking = (title: string, slot_start_at: number, patch: object = {}) =>
  work.writeBooking({ id: title, source_id: RECUED_BUILTIN_SOURCE_ID('booking'), title, slot_start_at, slot_end_at: slot_start_at + HOUR, ...patch }, now);
const whenItIsDue = () => { for (const kind of ['task', 'commitment', 'booking'] as const) policies.write(kind, { offset_ms: 0 }, now); };
/** Quiet from 10 PM to 8 AM. */
const quietAtNight = () => quietHours.write({ enabled: true, from_minute: 22 * 60, to_minute: 8 * 60, applies_to: ['notification'] }, now);
/** What the minute service sends at that time. */
const minute = (wall: string): string[] => { now = at(wall); sent = []; tick(); return sent; };
/** As a server starting does. */
const boot = (): void => {
  const notify = ({ title, text }: { title: string; text: string }): void => { sent.push(`${title}: ${text}`); };
  wireWorkReminders({ db, policies, quietHoursStore: quietHours, workEntityStore: work, now: () => now, mayDeliver: () => mayDeliver, notify,
    onQuietHoursEnded: buildQuietHoursReleaseHandler({ notify: async message => notify(message), recoverPendingAsks: async () => { approvalsSentAgain += 1; } }),
    registry: { registerInterval: service => {
      expect(service).toMatchObject({ name: 'work-reminders', intervalMs: 60_000, fireImmediate: true });
      tick = () => { void service.tick(); };
      return () => {};
    } } });
};

beforeEach(() => {
  db = new Database(':memory:'); db.pragma('foreign_keys = ON'); ensureWorkEntitySchema(db);
  now = at('20 12:00'); mayDeliver = true; sent = []; approvalsSentAgain = 0;
  work = createWorkEntityStore(db); policies = createNotificationKindPolicyStore(db); quietHours = createQuietHoursStore(db);
  createServerTimeZoneStore(db).write('fixed', 'America/Chicago', now);
  for (const kind of ['task', 'commitment', 'booking'] as const) {
    work.registerSource({ id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind, source_kind: 'builtin', source_label: 'Recued', write_capable: true, registered_at: now });
  }
  boot();
});
afterEach(() => { db.close(); });

describe('"When it is due"', () => {
  beforeEach(whenItIsDue);

  it('⛔ comes at that minute, once, for a task, a promise and a booking', () => {
    task('Call the bank', at('24 15:00')); promise('Send the deck', at('24 15:00')); booking('Haircut', at('24 15:00'));
    expect(minute('24 14:59')).toEqual([]);
    expect(minute('24 15:00')).toEqual([
      'Booking starting now: Haircut — 3:00 PM', 'Task due now: Call the bank — 3:00 PM', 'Promise due now: Send the deck — 3:00 PM']);
    for (const later of ['24 15:01', '24 18:00', '25 09:00', '27 09:00']) expect(minute(later), later).toEqual([]);
  });

  it('still comes when nothing could be sent then: a booking for five minutes, a task or promise for a day', () => {
    booking('Haircut', at('24 15:00')); booking('Massage', at('24 15:01'));
    expect(minute('24 15:05')).toEqual(['Booking starting now: Massage — 3:01 PM']);
    task('Call the bank', at('24 15:00')); promise('Send the deck', at('24 15:00'));
    task('Water the plants', at('23 17:59'));
    expect(minute('24 18:00')).toEqual(['Task overdue: Call the bank — 3:00 PM', 'Promise overdue: Send the deck — 3:00 PM']);
    // Without a time: its last reminder is due at 9 the morning after, and so is told of until 9 the next.
    task('Pay rent', onDay(24)); task('Buy stamps', onDay(23));
    expect(minute('26 08:59')).toEqual(['Task overdue: Pay rent — Thursday 24 December']);
  });

  it('⛔ is one message for a due date without a time, at 9 that morning; once the day is over, only if none was sent on it', () => {
    task('Pay rent', onDay(24));
    for (const early of ['23 09:00', '24 00:00', '24 08:59']) expect(minute(early), early).toEqual([]);
    expect(minute('24 09:00')).toEqual(['Task due today: Pay rent — Thursday 24 December']);
    expect(minute('25 09:00')).toEqual([]);
    promise('Return the drill', onDay(25));
    // Over at midnight, and told of in the morning.
    for (const early of ['26 00:00', '26 08:59']) expect(minute(early), early).toEqual([]);
    expect(minute('26 09:00')).toEqual(['Promise overdue: Return the drill — Friday 25 December']);
  });

  it('comes at its time for one told of early, before the setting was changed', () => {
    policies.write('task', { offset_ms: DAY }, now);
    task('Call the bank', at('24 15:00'));
    expect(minute('24 09:00')).toEqual(['Task due soon: Call the bank — 3:00 PM']);
    policies.write('task', { offset_ms: 0 }, now);
    expect(minute('24 15:00')).toEqual(['Task due now: Call the bank — 3:00 PM']);
  });
});

describe('an earlier reminder', () => {
  it('comes that long before, on the minute: a day for a task or promise and two hours for a booking unless changed', () => {
    task('Call the bank', at('24 15:00')); promise('Send the deck', at('24 15:00')); booking('Haircut', at('24 15:00'));
    expect(minute('23 14:59')).toEqual([]);
    expect(minute('23 15:00')).toEqual(['Task due soon: Call the bank — Thursday 24 December at 3:00 PM',
      'Promise coming due: Send the deck — Thursday 24 December at 3:00 PM']);
    expect(minute('24 12:59')).toEqual([]);
    expect(minute('24 13:00')).toEqual(['Booking coming up: Haircut — 3:00 PM']);
    policies.write('booking', { offset_ms: HOUR / 4 }, now);
    booking('Massage', at('24 14:00'));
    expect(minute('24 13:44')).toEqual([]);
    expect(minute('24 13:45')).toEqual(['Booking coming up: Massage — 2:00 PM']);
  });

  it('of a task or promise is followed by one when it is due; a booking told of is not told of again as it starts', () => {
    task('Call the bank', at('24 15:00')); promise('Send the deck', at('24 15:00')); booking('Haircut', at('24 15:00'));
    minute('24 14:00');
    expect(minute('24 15:00')).toEqual(['Task due now: Call the bank — 3:00 PM', 'Promise due now: Send the deck — 3:00 PM']);
    expect(minute('24 15:01')).toEqual([]);
  });

  it('⛔ of a due date without a time comes at 9 in the morning, whole days before, and again the morning after', () => {
    policies.write('task', { offset_ms: 7 * DAY }, now); task('Renew the passport', onDay(30));
    expect(minute('23 08:59')).toEqual([]);
    expect(minute('23 09:00')).toEqual(['Task due soon: Renew the passport — Wednesday 30 December']);
    policies.write('task', { offset_ms: DAY }, now); task('Pay rent', onDay(25));
    for (const early of ['24 00:00', '24 08:59']) expect(minute(early), early).toEqual([]);
    expect(minute('24 09:00')).toEqual(['Task due soon: Pay rent — Friday 25 December']);
    for (const later of ['25 09:00', '26 00:00', '26 08:59']) expect(minute(later), later).toEqual([]);
    expect(minute('26 09:00')).toEqual(['Task overdue: Pay rent — Friday 25 December']);
    task('Buy stamps', onDay(26));
    expect(minute('26 14:00')).toEqual(['Task due today: Buy stamps — Saturday 26 December']);
    expect(minute('27 09:00')).toEqual(['Task overdue: Buy stamps — Saturday 26 December']);
    // An hour before a day is 11 PM: it comes on the day.
    policies.write('task', { offset_ms: HOUR }, now); task('Water the plants', onDay(28));
    for (const early of ['27 23:00', '28 08:00']) expect(minute(early), early).toEqual([]);
    expect(minute('28 09:00')).toEqual(['Task due today: Water the plants — Monday 28 December']);
  });

  it('reads 9 in the morning on the owner\'s clock: far ahead of UTC, and on the day the clocks change', () => {
    whenItIsDue();
    const thereIs = (zone: string, wall: string) => { createServerTimeZoneStore(db).write('fixed', zone, now); now = Date.parse(wall); sent = []; tick(); return sent; };
    task('Pay rent', onDay(28));
    expect(thereIs('Pacific/Auckland', '2026-12-28T08:59:00+13:00')).toEqual([]);
    expect(thereIs('Pacific/Auckland', '2026-12-28T09:00:00+13:00')).toEqual(['Task due today: Pay rent — Monday 28 December']);
    task('Change the clocks', Date.UTC(2027, 2, 14));
    expect(thereIs('America/Chicago', '2027-03-14T08:59:00-05:00')).toEqual([]);
    expect(thereIs('America/Chicago', '2027-03-14T09:00:00-05:00')).toEqual(['Task due today: Change the clocks — Sunday 14 March']);
  });
});

describe('what is told of', () => {
  it('one due at a time that is midnight UTC, at that time: its millisecond keeps it from being a day (`timedDueMs`)', () => {
    whenItIsDue(); task('Call the bank', timedDueMs(at('23 18:00')));
    expect(minute('23 17:59')).toEqual([]);
    expect(minute('23 18:01')).toEqual(['Task due now: Call the bank — 6:00 PM']);
    expect(minute('24 00:00')).toEqual([]);
  });

  it('⛔ whatever is due, however many others changed after it', () => {
    task('Call the bank', at('24 15:00')); promise('Send the deck', at('24 15:00')); booking('Haircut', at('24 15:00'));
    now += HOUR;
    for (let i = 0; i < 120; i += 1) {
      task(`Finished ${i}`, at('21 09:00'), { done: true }); promise(`Kept ${i}`, at('21 09:00'), { lifecycle_state: 'fulfilled' });
      booking(`Next month ${i}`, at('24 15:00') + 30 * DAY);
    }
    expect(minute('24 14:00')).toHaveLength(3);
  });

  it('nothing finished, called off, deleted, of a source that is out of reach or of a kind that is turned off, and no promise an occasion or asset has its own reminders for', () => {
    task('Done', at('24 15:00'), { done: true }); task('Deleted', at('24 15:00')); work.deleteTask('Deleted', { tombstone: true });
    task('Out of reach', at('24 15:00')); db.prepare("UPDATE data_task SET sync_state = 'stale_unreachable' WHERE id = 'Out of reach'").run();
    promise('Kept', at('24 15:00'), { lifecycle_state: 'fulfilled' }); promise('Renew the passport', at('24 15:00'), { derivation: 'rule_emitted' });
    for (const state of ['cancelled', 'completed', 'no_show']) booking(state, at('24 15:00'), { lifecycle_state: state });
    expect(minute('24 14:00')).toEqual([]);
    policies.write('task', { enabled: false }, now);
    task('Call the bank', at('24 15:00')); promise('Send the deck', at('24 15:00'));
    expect(minute('24 14:01')).toEqual(['Promise coming due: Send the deck — 3:00 PM']);
  });

  it('one that was moved, again at its new time', () => {
    booking('Haircut', at('24 15:00'));
    expect(minute('24 13:30')).toEqual(['Booking coming up: Haircut — 3:00 PM']);
    booking('Haircut', at('24 17:00'));
    expect(minute('24 14:59')).toEqual([]);
    expect(minute('24 15:00')).toEqual(['Booking coming up: Haircut — 5:00 PM']);
  });

  it('⛔ nothing a second time, after a restart or by the update that brought the minute', () => {
    task('Call the bank', at('24 15:00')); booking('Haircut', at('24 15:00')); task('Pay rent', at('23 17:00'));
    // As the sweep before it marked them: the marks are kept, so their form is.
    const ledger = createReminderLedgerStore(db);
    ledger.set(`task:Call the bank:${at('24 15:00')}:due_soon`, at('24 15:00'));
    ledger.set(`booking:Haircut:${at('24 15:00')}`, at('24 15:00'));
    ledger.set(`task:Pay rent:${at('23 17:00')}:overdue`, at('23 17:00'));
    expect(minute('24 14:00')).toEqual([]);
    expect(minute('24 15:00')).toEqual(['Task due now: Call the bank — 3:00 PM']);
    boot();
    expect(minute('24 15:01')).toEqual([]);
  });

  it('forgets a mark once nothing can be owed for it, and not before', () => {
    policies.write('task', { offset_ms: 7 * DAY }, now);
    task('Call the bank', at('24 15:00')); minute('24 15:00');
    const marks = () => db.prepare('SELECT count(*) AS n FROM reminder_ledger').get();
    now = at('31 15:00') + DAY; tick();
    expect(marks()).toEqual({ n: 1 });
    now = at('31 15:00') + 2 * DAY + 60_000; tick();
    expect(marks()).toEqual({ n: 0 });
  });
});

describe('several at one time', () => {
  it('come as one message for each kind, soonest first, ten of them named', () => {
    whenItIsDue();
    task('Pay rent', onDay(24)); task('Buy stamps', onDay(24)); booking('Haircut', at('24 09:00'));
    expect(minute('24 09:00')).toEqual(['Booking starting now: Haircut — 9:00 AM',
      '2 tasks due today: · Buy stamps — Thursday 24 December\n· Pay rent — Thursday 24 December']);
    for (let i = 10; i < 22; i += 1) promise(`Promise ${i}`, at(`24 08:${i}`));
    const [message, ...more] = minute('24 09:30');
    expect(more).toEqual([]);
    expect(message!.split('\n')).toEqual(['12 promises overdue: · Promise 10 — 8:10 AM', ...Array.from({ length: 9 }, (_, i) => `· Promise ${11 + i} — 8:${11 + i} AM`), 'and 2 more']);
  });
});

describe('quiet hours', () => {
  beforeEach(quietAtNight);

  it('⛔ hold everything, and end with one card: what is still ahead named, what has passed counted', () => {
    task('Call the bank', at('24 23:00')); policies.write('task', { offset_ms: 0 }, now);
    promise('Send the deck', at('25 15:00') + DAY); promise('Return the drill', at('26 07:00'));
    booking('Late train', at('24 23:30')); booking('Haircut', at('25 09:00'));
    for (const night of ['24 22:00', '24 23:00', '25 03:00', '25 07:59']) expect(minute(night), night).toEqual([]);
    expect(minute('25 08:00')).toEqual([
      'While you were away: Quiet hours ran 22:00 → 08:00.\n\nStill ahead:\n· Return the drill — Saturday 26 December at 07:00\n\n1 deadline passed while you were away.',
      'Booking coming up: Haircut — 9:00 AM']);
    expect(minute('25 08:01')).toEqual([]);
    expect(minute('25 15:00')).toEqual(['Promise coming due: Send the deck — Saturday 26 December at 3:00 PM']);
  });

  it('⛔ the card is made of the rows as they are then, and never again of one long past or of a kind that is turned off', () => {
    for (let i = 0; i < 5; i += 1) task(`Old ${i}`, at('01 09:00'));
    promise('Send the deck', at('25 07:00')); promise('Return the drill', at('25 07:00')); booking('Haircut', at('30 09:00'));
    minute('24 22:00');
    now = at('25 03:00'); work.writeCommitment({ ...work.readCommitment('Send the deck')!, lifecycle_state: 'cancelled' }, now);
    expect(minute('25 08:00')).toEqual(['While you were away: Quiet hours ran 22:00 → 08:00.\n\n1 deadline passed while you were away.']);
    policies.write('commitment', { enabled: false }, now); promise('Water the plants', at('26 07:00'));
    minute('25 22:00');
    expect(minute('26 08:00')).toEqual([]);
  });

  it('name one due at the minute they end, as at any other', () => {
    whenItIsDue(); task('Take the tablets', at('25 08:00'));
    minute('24 22:00');
    expect(minute('25 08:00')).toEqual(['Task due now: Take the tablets — 8:00 AM']);
  });

  it('that end before 9 leave a due date without a time to its own hour; that end after it have it on their card', () => {
    whenItIsDue(); task('Pay rent', onDay(25)); minute('24 22:00');
    expect(minute('25 08:00')).toEqual([]);
    expect(minute('25 09:00')).toEqual(['Task due today: Pay rent — Friday 25 December']);
    quietHours.write({ to_minute: 10 * 60 }, now); task('Buy stamps', onDay(26)); minute('25 22:00');
    expect(minute('26 09:00')).toEqual([]);
    expect(minute('26 10:00')).toEqual(['While you were away: Quiet hours ran 22:00 → 10:00.\n\nStill ahead:\n· Buy stamps — Saturday 26 December']);
  });

  it('⛔ end once, over a restart in the night, and send the approvals they held each time, with a deadline or without', () => {
    minute('24 22:00'); boot(); minute('25 03:00');
    expect(approvalsSentAgain).toBe(0);
    expect(minute('25 08:00')).toEqual([]);
    expect(approvalsSentAgain).toBe(1);
    minute('25 08:01'); expect(approvalsSentAgain).toBe(1);
    minute('25 22:00'); task('Call the bank', at('26 09:00')); boot();
    expect(minute('26 08:00')).toEqual(['While you were away: Quiet hours ran 22:00 → 08:00.\n\nStill ahead:\n· Call the bank — 09:00']);
    expect(approvalsSentAgain).toBe(2);
  });
});

describe('while paused or locked', () => {
  it('nothing goes out; the first minute after sends what is still owed, and nothing of a booking that has started', () => {
    task('Call the bank', at('24 15:00')); booking('Haircut', at('24 15:00')); booking('Massage', at('24 17:00'));
    mayDeliver = false;
    for (const paused of ['24 13:00', '24 14:59']) expect(minute(paused), paused).toEqual([]);
    mayDeliver = true;
    expect(minute('24 15:02')).toEqual(['Booking coming up: Massage — 5:00 PM', 'Task due now: Call the bank — 3:00 PM']);
  });
});

describe('a date the owner has just set', () => {
  const OWNER_IN_TELEGRAM: ExecutionSource = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '1' };
  const A_SCHEDULE: ExecutionSource = { channel: 'schedule', actor: 'system', source_recipe: 'someone/evening', cron: '0 20 * * *' };
  const AN_AI_APP: ExecutionSource = { channel: 'mcp', actor: 'contracted_user', agent_id: 'a', tool_call_id: 't', mcp_token_id: 'm', contract_id: 'c' };
  const APP: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'phone' };
  const handlers = () => createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: () => now,
    timeZone: () => 'America/Chicago', onOwnerDue: wireOwnerDueMark({ db, policies, now: () => now }) });
  /** As a step of a run writes it: who asks is the run's word, never the step's. */
  const step = (slug: string, input: object, execution_source: ExecutionSource) => createKernelAdapter(handlers() as unknown as KernelDispatchers)({
    slug, risk_tier: 'write', input: input as Record<string, unknown>, output: {}, stepMeta: { step_id: 'write', execution_source } } as ResolvedCall);

  it('⛔ "tomorrow please", said in the evening, is not answered by "Task due soon"', async () => {
    task('Call the dentist', onDay(23));
    minute('23 12:00'); now = at('23 20:00');
    await step('task-update', { id: 'Call the dentist', due_at: onDay(24) }, OWNER_IN_TELEGRAM);
    for (const later of ['23 20:01', '24 09:00']) expect(minute(later), later).toEqual([]);
    expect(minute('25 09:00')).toEqual(['Task overdue: Call the dentist — Thursday 24 December']);
  });

  it('by anybody else is told of: a schedule, an AI app, and a step that says it is the owner', async () => {
    for (const [title, source] of [['One', A_SCHEDULE], ['Two', AN_AI_APP]] as const) {
      now = at('23 20:00'); task(title, onDay(30));
      await step('task-update', { id: title, due_at: onDay(24), origin_execution_source: OWNER_IN_TELEGRAM }, source);
      expect(minute('23 20:01'), title).toEqual([`Task due soon: ${title} — Thursday 24 December`]);
    }
  });

  it('in the app, for a task and a promise, new or moved; the message of its own hour comes', async () => {
    now = at('23 20:00');
    const deps = { store: work, resolver: createWorkEntityResolver(work), dispatchers: handlers() } as unknown as Parameters<typeof handleWorkEntityUpsert>[0];
    const save = (entity: object) => handleWorkEntityUpsert(deps, entity as unknown as Parameters<typeof handleWorkEntityUpsert>[1], APP);
    const { entity } = await save({ kind: 'task', title: 'Pay the plumber', due_at: at('24 15:00') });
    await save({ kind: 'commitment', direction: 'outbound', statement: 'Send the deck', derivation: 'user_declared', promised_for_at: at('24 15:00') });
    expect(minute('23 20:01')).toEqual([]);
    expect(minute('24 15:00')).toEqual(['Task due now: Pay the plumber — 3:00 PM', 'Promise due now: Send the deck — 3:00 PM']);
    now = at('26 20:00'); await save({ kind: 'task', id: entity.id, due_at: at('27 10:00') });
    expect(minute('26 20:01')).toEqual([]);
  });

  it('further ahead than the reminder comes, is told of at its hour', async () => {
    now = at('20 20:00'); task('Call the dentist', onDay(21));
    await step('task-update', { id: 'Call the dentist', due_at: onDay(24) }, OWNER_IN_TELEGRAM);
    expect(minute('23 08:59')).toEqual([]);
    expect(minute('23 09:00')).toEqual(['Task due soon: Call the dentist — Thursday 24 December']);
  });

  it('a new title for one due tomorrow keeps its reminder', async () => {
    now = at('23 08:00'); task('Call the dentist', onDay(24));
    await step('task-update', { id: 'Call the dentist', title: 'Call Dr Reyes' }, OWNER_IN_TELEGRAM);
    expect(minute('23 09:00')).toEqual(['Task due soon: Call Dr Reyes — Thursday 24 December']);
  });
});
