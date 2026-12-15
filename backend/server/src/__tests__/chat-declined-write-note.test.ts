/** A declined held write goes into the conversation's note (2026-11-19; the owner's "4"). Measured: after a declined
 *  rename, a turn that said "Continue." read the note's unchanged intent as a request and proposed the rename again
 *  (1 of 2 runs); the run whose note happened to say so asked instead. The host now writes it, once. */
import { expect, it } from 'vitest';
import { createHeldChatWrites } from '../chat-held-writes.js';
import { declinedActionWords, parseStoredBrief, withDeclinedAction } from '../chat-rolling-brief.js';

const note = JSON.stringify({ intent: 'Rename calendar event EVENT-7 to Review.', constraints: ['Keep answers short.'],
  pending: ['Awaiting approval for the rename.'], findings: [], completed: [] });
const plan = { plan_id: 'p1', session_id: 's', turn_id: 't1', tool: 'calendar.rename', tier: 1,
  args: { event_id: 'EVENT-7', title: 'Review' }, status: 'proposed', created_at: 1, hold: { run_id: 'run-1' } };

const settleWith = async (result: unknown, initial: string | null = note,
  extra: { readonly args?: Record<string, unknown>; readonly timeZone?: () => string } = {}) => {
  let stored = initial; const writes: string[] = [];
  const held_plan = extra.args !== undefined ? { ...plan, args: extra.args } : plan;
  const held = createHeldChatWrites({
    plans: { findByHoldRun: async () => held_plan, resolve: async (_id: string, status: string) => ({ ...held_plan, status, resolved_at: 2 }),
      markConsumed: async () => undefined, recordExecution: async () => undefined, answerMessageId: () => undefined,
      lapseHold: async () => undefined } as never,
    chatStore: { appendMessage: async () => undefined, readSessionBrief: async () => stored,
      writeSessionBrief: async (_s: string, json: string) => { writes.push(json); stored = json; } } as never,
    broadcast: { emit: () => {} }, signature: { server_kind: 'recued', version: 'test', instance_id: 'declined' } as never,
    now: () => 3,
    ...(extra.timeZone !== undefined ? { timeZone: extra.timeZone } : {}),
  });
  const answer = { execution_source: undefined, run_id: 'run-1', tool_name: 'calendar.rename', result, ts: 3 };
  expect(await held.settle(answer)).toBe(true);
  expect(await held.settle(answer)).toBe(true);
  return { writes, stored };
};

it('notes a declined held write in the conversation\'s note, once', async () => {
  const { writes, stored } = await settleWith({ denied: true });
  expect(writes).toHaveLength(1);
  const read = parseStoredBrief(JSON.parse(stored!))!;
  // The fixture's tool has no card title: the tool and its arguments name the action.
  expect(read.constraints).toEqual(['Keep answers short.',
    'The owner declined calendar.rename with event_id: EVENT-7, title: Review; it does not run unless the owner asks for it again.']);
  expect(read.intent).toBe('Rename calendar event EVENT-7 to Review.');
});

it('leaves the note alone when the write ran, and when there is no note', async () => {
  expect((await settleWith({ success: true })).writes).toEqual([]);
  expect((await settleWith({ denied: true }, null)).writes).toEqual([]);
});

it('names the action by its tool, title and arguments, bounded', () => {
  expect(declinedActionWords('work.create', 'Add a task', { kind: 'task', title: 'Call Bob', tags: ['a', 'b'] }))
    .toBe('work.create (Add a task) with kind: task, title: Call Bob, tags: ["a","b"]');
  const long = declinedActionWords('mail.send', undefined, { to: 'ops@example.test', body: `Line one\n\n${'x'.repeat(400)}` });
  expect(long.startsWith('mail.send with to: ops@example.test, body: Line one xxx')).toBe(true);
  expect(long.endsWith('…')).toBe(true);
  expect(long.length).toBe('mail.send with '.length + 240);
  expect(declinedActionWords('notes.clear', undefined, {})).toBe('notes.clear');
});

// 2026-12-06 (the owner: "yes do it", to times in words; then "may need to care for the sever & user timezone difference
//   for this?") — a time the action carries reads on the owner's clock, the zone named: "start_at: 1797091200000" read as
//   nothing to the owner in their note's "From you", and the model had to work it out.
it('writes the times an action carries on the owner\'s clock, the zone named; an all-day event as the days it covers', () => {
  const start_at = Date.UTC(2026, 11, 12, 16); const end_at = Date.UTC(2026, 11, 12, 17);
  expect(declinedActionWords('calendar.update', 'Change a calendar event', { source_id: 'evt-1', start_at, end_at, timezone: 'Europe/Dublin' },
    'Europe/Dublin')).toBe('calendar.update (Change a calendar event) with source_id: evt-1, start_at: Sat 12 Dec 2026 16:00 GMT, '
    + 'end_at: Sat 12 Dec 2026 17:00 GMT, timezone: Europe/Dublin');
  // The same instant for an owner in New York, whatever the server's own clock.
  expect(declinedActionWords('calendar.update', undefined, { start_at }, 'America/New_York')).toBe('calendar.update with start_at: Sat 12 Dec 2026 11:00 GMT-5');
  // With no zone, or one there is no such zone as: UTC, named.
  expect(declinedActionWords('calendar.update', undefined, { start_at })).toBe('calendar.update with start_at: Sat 12 Dec 2026 16:00 UTC');
  expect(declinedActionWords('calendar.update', undefined, { start_at }, 'Not/AZone')).toBe('calendar.update with start_at: Sat 12 Dec 2026 16:00 UTC');
  // At any depth: a reading's `as_of`, a patch's `start_at`.
  expect(declinedActionWords('work.update', undefined, { readings: { progress: { value: 13, unit: 'km', as_of: Date.UTC(2026, 11, 11, 19) } } },
    'Europe/Dublin')).toBe('work.update with readings: {"progress":{"value":13,"unit":"km","as_of":"Fri 11 Dec 2026 19:00 GMT"}}');
  expect(declinedActionWords('calendar.patch', undefined, { patch: { start_at } }, 'Asia/Shanghai'))
    .toBe('calendar.patch with patch: {"start_at":"Sun 13 Dec 2026 00:00 GMT+8"}');
  // An all-day event: the days it covers, the end as its last day, in any zone (on a Los Angeles clock the 24th's
  //   midnight UTC is the 23rd's afternoon).
  expect(declinedActionWords('calendar.create', undefined, { summary: 'Holiday', is_all_day: true, start_at: Date.UTC(2026, 11, 24),
    end_at: Date.UTC(2026, 11, 26) }, 'America/Los_Angeles'))
    .toBe('calendar.create with summary: Holiday, is_all_day: true, start_at: Thu 24 Dec 2026 (all day), end_at: Fri 25 Dec 2026 (all day)');
  // A count under a time's key, and a time-sized number under another key, stay numbers.
  expect(declinedActionWords('fixture.record', undefined, { recorded_at: 2, amount: start_at }, 'Europe/Dublin'))
    .toBe(`fixture.record with recorded_at: 2, amount: ${String(start_at)}`);
});

it('notes a declined write\'s times on the owner\'s clock, as the server\'s zone setting gives it', async () => {
  const { stored } = await settleWith({ denied: true }, note,
    { args: { event_id: 'EVENT-7', start_at: Date.UTC(2026, 11, 12, 16) }, timeZone: () => 'America/New_York' });
  expect(parseStoredBrief(JSON.parse(stored!))!.constraints.at(-1))
    .toBe('The owner declined calendar.rename with event_id: EVENT-7, start_at: Sat 12 Dec 2026 11:00 GMT-5; it does not run unless the owner asks for it again.');
});

it('adds the line once, keeps the rest, and drops the retired style\'s fields', () => {
  const once = withDeclinedAction(JSON.stringify({ ...JSON.parse(note), active_context: { version: 1 },
    legacy_standard_note: { version: 1 } }), 'Rename EVENT-7')!;
  expect(JSON.parse(once)).not.toHaveProperty('active_context');
  expect(JSON.parse(once)).not.toHaveProperty('legacy_standard_note');
  expect(withDeclinedAction(once, 'Rename EVENT-7')).toBeNull();
  expect(withDeclinedAction('not json', 'Rename EVENT-7')).toBeNull();
});
