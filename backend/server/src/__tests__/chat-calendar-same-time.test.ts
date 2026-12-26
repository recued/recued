/** 2026-12-23 — an event Chat or an AI app would add or move says what is on the calendars at that time already: on the owner's
 *  approval, and to the AI. Asked for football every Tuesday at 11:00, Chat put it over the History class on all 12 dates and no
 *  one was told. And a changed place ("Chemistry lab is in Lab D now"), which Chat could not send. On real calendars. */
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { approvalValueLabel, SAME_TIME_ROW, tier1CallDetails, type CalendarEventRepeat, type CanonicalEvent } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { withTurnDates } from '../chat-clock.js';
import { buildChatTier1Handlers, buildChatToolRegistryInputs, type CalendarWriteDeps, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { createCalendarCollection, type CalendarCollection } from '../collections/calendar/calendar-collection.js';
import { calendarUpdateChanges, checkCalendarUpdate, handleCalendarCreate, handleCalendarUpdate } from '../collections/calendar/calendar-dispatcher.js';
import { ownerRepeatingEvents } from '../collections/calendar/event-create-handler.js';
import { readCalendarClashes } from '../collections/calendar/event-overlaps.js';
import { createLocalCalendarProvider, LOCAL_CALENDAR_CAPS } from '../collections/calendar/local-provider.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { createBlobStore } from '../storage/blob-store.js';
import { createCalendarEventCreationStore } from '../storage/calendar-event-creations.js';

const NOW = Date.parse('2027-01-04T09:00:00Z');
const ZONE = 'Europe/Madrid';
let db: Database.Database, dir: string;
let live: Map<string, CalendarCollection>;
let instances: ReturnType<typeof createInstanceStore>;
let repeating: ReturnType<typeof ownerRepeatingEvents>;
let deps: ChatToolHandlerDeps;
let waiting: Array<{ args: Record<string, unknown>; execution_source: unknown }>;
let reads: boolean;

const calendar = (slug: string): void => {
  instances.upsert({ platform: 'calendar', slug, adapter_type: 'local', config: {}, caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: null });
  live.set(slug, createCalendarCollection({ db, slug, provider: createLocalCalendarProvider({ slug, now: () => NOW, readEvent: id => live.get(slug)?.table.get(id)?.event ?? null }),
    bus: createWarehouseEventBus(), blobs: createBlobStore(join(dir, slug)), gate: createStorageGate({ quota: 8_000_000, reservePct: 10, surface: `collection:calendar:${slug}` }),
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 8_000_000, expansion_past_days: 30, expansion_future_days: 365 }) }));
};
const at = (day: string, time: string): number => (withTurnDates('calendar.create', { start_at: `${day}T${time}`, end_at: `${day}T${time}` }, ZONE) as { start_at: number }).start_at;
/** One saved event, as a sync or New event leaves it. */
const event = (id: string, day: string, from: string, to: string, patch: Partial<CanonicalEvent> = {}, slug = 'local') => live.get(slug)!.applyVerifiedUpsert({ description_bytes: 0,
  event: { source_id: id, ical_uid: id, calendar_id: slug, summary: id, start_at: at(day, from), end_at: at(day, to), timezone: ZONE, is_all_day: false,
    status: 'confirmed', created_at: NOW, updated_at: NOW, ...patch } });
const weekly = (summary: string, day: string, from: string, to: string, days: CalendarEventRepeat extends infer R ? R extends { days?: infer D } ? D : never : never, until_date: string) =>
  repeating.create({ slug: 'local', summary, description: '', location: '', start_at: at(day, from), end_at: at(day, to), timezone: ZONE, is_all_day: false,
    repeat: { frequency: 'weekly', days, until_date } } as Parameters<typeof repeating.create>[0]);

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'chat-same-time-')); db = new Database(':memory:');
  instances = createInstanceStore({ db }); live = new Map(); waiting = []; reads = true;
  calendar('local'); calendar('work');
  const dispatch = { instances, getCollection: (slug: string) => live.get(slug), now: () => NOW };
  repeating = ownerRepeatingEvents(dispatch, createCalendarEventCreationStore(db));
  const write: CalendarWriteDeps = {
    calendarCreate: input => handleCalendarCreate(dispatch, input as never), calendarUpdate: input => handleCalendarUpdate(dispatch, input as never), repeating,
    checkCalendarUpdate: input => { const { existing, patch } = checkCalendarUpdate(dispatch, input as never); return { changes: calendarUpdateChanges(existing.event, patch, 'local'), event: existing.event, alert: { sent_by: 'recued' } }; },
    clashes: input => readCalendarClashes(dispatch, input),
  };
  deps = { getCalendarWriteDeps: () => write, getCollectionRegistry: () => ({ list: () => [...live.values()] }), getWaitingCalls: async () => waiting,
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOpGranted: () => true }), now: () => NOW,
    getReadGrantResolver: () => ({ resolveForSource: () => ({ isCollectionReadGranted: () => reads }) }) } as unknown as ChatToolHandlerDeps;
  await weekly('History', '2027-01-12', '11:30', '12:45', ['tue', 'thu'] as never, '2027-04-01');
});
afterEach(async () => { for (const one of live.values()) await one.close(); vi.restoreAllMocks(); db.close(); rmSync(dir, { recursive: true, force: true }); });

const ctx = { execution_source: { channel: 'chat', actor: 'user_self', user_id: 'me', session_id: 's', turn_id: 't' }, session_id: 's', time_zone: ZONE } as never;
type Tool = 'calendar.create' | 'calendar.update';
const call = (tool: Tool, args: Record<string, unknown>) => withTurnDates(tool, args, ZONE) as Record<string, unknown>;
/** The approval's rows as every channel shows them, a value by its label, and what the AI is told beside "held". */
const asked = async (args: Record<string, unknown>, tool: Tool = 'calendar.create') => {
  const inputs = buildChatToolRegistryInputs(deps), held = call(tool, args);
  const labels = await inputs.tier1AskLabels[tool]!(held, ctx), shown = tier1CallDetails(tool, held, labels);
  const rows = Object.fromEntries(Object.entries(shown.args).map(([key, value]) => [key, approvalValueLabel(shown.labels, key, value) ?? value]));
  return { rows, labels, told: (await inputs.tier1AskNotices[tool]!(held, ctx))?.agent };
};
const football = { summary: 'Football practice', start_at: '2027-01-12T11:00', end_at: '2027-01-12T12:30', repeat_weekly_on: ['tue'], repeat_until: '2027-04-02' };

describe('an event at the same time as another', () => {
  it('says so on its approval, after its dates, and to the AI', async () => {
    const { rows, told } = await asked(football);
    expect(Object.entries(rows).slice(0, 5)).toEqual([['summary', 'Football practice'], ['Repeats', 'Every Tue, 11:00–12:30'], ['First date', 'Tue 12 Jan 2027'],
      ['Last date', 'Tue 30 Mar 2027 (12 dates)'], [SAME_TIME_ROW, 'History, 11:30–12:45, on all 12 dates']]);
    expect(told).toBe('At the same time there is already: History, 11:30–12:45, on all 12 dates. The approval says so too. Tell the user.');
  });

  it('counts the dates it is on, and names the first', async () => {
    // Football starts a week before History does, on 5 January.
    const { rows } = await asked({ ...football, start_at: '2027-01-05T11:00', end_at: '2027-01-05T12:30' });
    expect(rows[SAME_TIME_ROW]).toBe('History, 11:30–12:45, on 12 of 13 dates, the first on Tue 12 Jan 2027');
    // One date is that date.
    await event('Dentist', '2027-01-06', '10:00', '11:00');
    const swim = { summary: 'Swimming', start_at: '2027-01-06T10:30', end_at: '2027-01-06T11:30', repeat_weekly_on: ['wed'], repeat_until: '2027-03-31' };
    expect((await asked(swim)).rows[SAME_TIME_ROW]).toBe('Dentist, Wed 6 Jan 2027, 10:00–11:00');
  });

  it('says it of one event, on that event\'s own clock', async () => {
    const dentist = { summary: 'Dentist', start_at: '2027-01-14T12:00', end_at: '2027-01-14T13:00' };
    const { rows, told } = await asked(dentist);
    expect(rows[SAME_TIME_ROW]).toBe('History, Thu 14 Jan 2027, 11:30–12:45');
    expect(Object.keys(rows).indexOf(SAME_TIME_ROW)).toBe(Object.keys(rows).indexOf('end_at') + 1);
    expect(told).toContain('History, Thu 14 Jan 2027, 11:30–12:45');
    // Noon in Madrid is six in the morning in New York.
    expect((await asked({ ...dentist, start_at: '2027-01-14T06:00', end_at: '2027-01-14T07:00', timezone: 'America/New_York' })).rows[SAME_TIME_ROW])
      .toBe('History, Thu 14 Jan 2027, 05:30–06:45');
  });

  it('is silent about what holds no time then', async () => {
    const lunch = { summary: 'Lunch', start_at: '2027-01-13T13:00', end_at: '2027-01-13T14:00' };
    await event('ends as it starts', '2027-01-13', '12:00', '13:00');
    await event('starts as it ends', '2027-01-13', '14:00', '15:00');
    await event('called off', '2027-01-13', '13:00', '14:00', { status: 'cancelled' });
    await event('shown as free', '2027-01-13', '13:00', '14:00', { availability: 'free' });
    await event('all day', '2027-01-13', '00:00', '23:59', { is_all_day: true });
    await event('declined', '2027-01-13', '13:00', '14:00', { attendees: [{ email: 'me@example.com', is_self: true, response_status: 'declined' }] } as Partial<CanonicalEvent>);
    expect(await asked(lunch)).toMatchObject({ labels: undefined, told: undefined });
    // Nor is a day off at the time of anything.
    expect(await asked({ summary: 'Day off', start_at: '2027-01-14T00:00', end_at: '2027-01-15T00:00', is_all_day: true })).toMatchObject({ labels: undefined, told: undefined });
    // An invitation not declined does hold it.
    await event('Invited', '2027-01-13', '13:30', '14:30', { attendees: [{ email: 'me@example.com', is_self: true, response_status: 'needs_action' }] } as Partial<CanonicalEvent>);
    expect((await asked(lunch)).rows[SAME_TIME_ROW]).toBe('Invited, Wed 13 Jan 2027, 13:30–14:30');
  });

  it('never names a private event, whoever marked it', async () => {
    const run = { summary: 'Run', start_at: '2027-01-13T17:00', end_at: '2027-01-13T18:00' };
    await event('Therapy', '2027-01-13', '17:30', '18:30', { marked_private: true } as Partial<CanonicalEvent>);
    const once = await asked(run);
    expect(once.rows[SAME_TIME_ROW]).toBe('A private event, Wed 13 Jan 2027, 17:30–18:30');
    expect(JSON.stringify(once)).not.toContain('Therapy');
    // Private because of the occasion that holds it (D-342): Google and Outlook store no such mark on the event.
    await event('Surprise party', '2027-01-15', '17:30', '18:30', {}, 'work');
    deps = { ...deps, getOccasions: () => ({ eventPrivate: (slug: string, id: string) => slug === 'work' && id === 'Surprise party' }) } as unknown as ChatToolHandlerDeps;
    const party = await asked({ ...run, start_at: '2027-01-15T17:00', end_at: '2027-01-15T18:00' });
    expect(party.rows[SAME_TIME_ROW]).toBe('A private event, Fri 15 Jan 2027, 17:30–18:30');
    expect(JSON.stringify(party)).not.toContain('Surprise');
  });

  it('counts one event on two calendars once, and names three at most', async () => {
    const fair = { summary: 'Open day', start_at: '2027-01-13T09:00', end_at: '2027-01-13T18:00' };
    await event('Maths', '2027-01-13', '09:00', '10:00'); await event('Maths', '2027-01-13', '09:00', '10:00', {}, 'work');
    expect((await asked(fair)).rows[SAME_TIME_ROW]).toBe('Maths, Wed 13 Jan 2027, 09:00–10:00');
    await event('Art', '2027-01-13', '10:00', '11:00'); await event('Music', '2027-01-13', '11:00', '12:00', {}, 'work');
    await event('Biology', '2027-01-13', '12:00', '13:00'); await event('Latin', '2027-01-13', '13:00', '14:00');
    expect((await asked(fair)).rows[SAME_TIME_ROW]).toBe(
      'Maths, Wed 13 Jan 2027, 09:00–10:00 · Art, Wed 13 Jan 2027, 10:00–11:00 · Music, Wed 13 Jan 2027, 11:00–12:00 · and 2 more');
  });

  it('gives no one time to a class that is at different ones', async () => {
    await weekly('Maths', '2027-01-11', '09:00', '10:00', ['mon'] as never, '2027-01-25');
    await weekly('Maths', '2027-01-12', '14:00', '15:00', ['tue'] as never, '2027-01-19');
    const camp = { summary: 'Camp', start_at: '2027-01-11T08:00', end_at: '2027-01-11T18:00', repeat_weekly_on: ['mon', 'tue', 'wed'], repeat_until: '2027-01-27' };
    expect((await asked(camp)).rows[SAME_TIME_ROW]).toBe(
      'Maths, on 5 of 9 dates, the first on Mon 11 Jan 2027 · History, 11:30–12:45, on 3 of 9 dates, the first on Tue 12 Jan 2027');
    // Two on one date are one date.
    await event('Study', '2027-02-02', '09:00', '09:30'); await event('Study again', '2027-02-02', '10:00', '10:30', { summary: 'Study' });
    expect((await asked({ summary: 'Course', start_at: '2027-02-02T09:00', end_at: '2027-02-02T11:00', repeat_weekly_on: ['tue'], repeat_until: '2027-02-16' })).rows[SAME_TIME_ROW])
      .toBe('Study, Tue 2 Feb 2027');
  });

  it('says only what the AI may read to the AI', async () => {
    reads = false;
    const { rows, told } = await asked(football);
    expect(rows[SAME_TIME_ROW]).toBe('History, 11:30–12:45, on all 12 dates');
    expect(told).toBeUndefined();
  });

  it('sees the new events that wait for the same yes: two classes of one timetable', async () => {
    const other = { channel: 'mcp', actor: 'contracted_user', agent_id: 'a', tool_call_id: 'c', mcp_token_id: 'app', contract_id: 'app' };
    const swim = { summary: 'Swimming', start_at: '2027-01-13T10:00', end_at: '2027-01-13T11:00', repeat_weekly_on: ['wed'], repeat_until: '2027-01-27' };
    waiting = [{ args: call('calendar.create', { ...swim, summary: 'Maths', start_at: '2027-01-13T10:30', end_at: '2027-01-13T11:30' }), execution_source: (ctx as { execution_source: unknown }).execution_source },
      { args: call('calendar.create', { summary: 'Dentist', start_at: '2027-01-20T10:00', end_at: '2027-01-20T10:30' }), execution_source: other }];
    const { rows, told } = await asked(swim);
    expect(rows[SAME_TIME_ROW]).toBe('Maths, 10:30–11:30, on all 3 dates, also waiting for your yes · Dentist, Wed 20 Jan 2027, 10:00–10:30, also waiting for your yes');
    // One saved and one waiting under the same name are two lines.
    await event('Maths', '2027-01-13', '10:30', '11:30');
    expect((await asked(swim)).rows[SAME_TIME_ROW]).toContain('Maths, Wed 13 Jan 2027, 10:30–11:30 · Maths, 10:30–11:30, on all 3 dates, also waiting for your yes');
    // An AI hears of its own, never of what another app asked for.
    expect(told).toBe('At the same time there is already: Maths, 10:30–11:30, on all 3 dates, also waiting for approval. The approval says so too. Tell the user.');
  });

  it('tells nothing, and stops nothing, when the calendars cannot be read', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { clashes: _, ...without } = deps.getCalendarWriteDeps!()!;
    deps = { ...deps, getCalendarWriteDeps: () => without } as unknown as ChatToolHandlerDeps;
    expect(await asked(football)).toMatchObject({ labels: undefined, told: undefined });
    deps = { ...deps, getCalendarWriteDeps: () => ({ ...without, clashes: () => { throw new Error('went away'); } }) } as unknown as ChatToolHandlerDeps;
    expect(await asked(football)).toMatchObject({ labels: undefined, told: undefined });
    expect(warned).toHaveBeenCalled();
    expect(await buildChatTier1Handlers(deps)['calendar.create'](call('calendar.create', football), ctx)).toMatchObject({ ok: true });
  });
});

describe('an event moved', () => {
  const lab = () => event('lab', '2027-01-14', '14:00', '16:00', { summary: 'Chemistry lab', location: 'Lab B' });

  it('says what is at its new time, and never itself', async () => {
    await lab();
    const { rows, told } = await asked({ source_id: 'lab', start_at: at('2027-01-14', '12:00'), end_at: at('2027-01-14', '14:30') }, 'calendar.update');
    expect(rows).toMatchObject({ Event: expect.stringMatching(/^Chemistry lab, /), [SAME_TIME_ROW]: 'History, Thu 14 Jan 2027, 11:30–12:45' });
    expect(told).toContain('History, Thu 14 Jan 2027, 11:30–12:45');
    // Half an hour later it is over only its own old time.
    expect((await asked({ source_id: 'lab', start_at: at('2027-01-14', '14:30'), end_at: at('2027-01-14', '16:30') }, 'calendar.update')).told).toBeUndefined();
  });

  it('says nothing of a change that takes no new time', async () => {
    await lab(); await event('Seminar', '2027-01-14', '15:00', '16:00');
    for (const change of [{ summary: 'Chemistry practical' }, { location: 'Lab D' }, { status: 'cancelled' }, { status: 'cancelled', start_at: at('2027-01-14', '12:00'), end_at: at('2027-01-14', '13:00') }]) {
      const { rows, told } = await asked({ source_id: 'lab', ...change }, 'calendar.update');
      expect(rows).not.toHaveProperty(SAME_TIME_ROW); expect(told).toBeUndefined();
    }
    // One that was called off and is on again takes its time back.
    await event('talk', '2027-01-14', '12:00', '13:00', { summary: 'Talk', status: 'cancelled' });
    expect((await asked({ source_id: 'talk', status: 'confirmed' }, 'calendar.update')).rows[SAME_TIME_ROW]).toBe('History, Thu 14 Jan 2027, 11:30–12:45');
  });
});

describe('a changed place', () => {
  it('shows the owner the old and the new one, and saves it', async () => {
    await event('lab', '2027-01-14', '14:00', '16:00', { summary: 'Chemistry lab', location: 'Lab B' });
    const placeOf = () => live.get('local')!.table.get('lab')!.event.location;
    const change = async (location: string) => (await asked({ source_id: 'lab', location }, 'calendar.update')).rows.location;
    const save = (location: string) => buildChatTier1Handlers(deps)['calendar.update']({ source_id: 'lab', location }, ctx);
    expect(await change('Lab D')).toBe('Lab B → Lab D');
    expect(await save('  Lab D ')).toMatchObject({ ok: true, result: { updated: true, fields: ['location'] } });
    expect(placeOf()).toBe('Lab D');
    expect(await change('')).toBe('Lab D → no place');
    expect(await save('')).toMatchObject({ ok: true });
    expect(placeOf() ?? '').toBe('');
    expect(await change('Hall')).toBe('no place → Hall');
  });
});

describe('a write that asked no one ("Allow in this chat")', () => {
  it('says in its result what else is then, and never the event it just saved', async () => {
    const handlers = buildChatTier1Handlers(deps);
    const saved = (tool: Tool, args: Record<string, unknown>) => handlers[tool](call(tool, args), ctx);
    expect(await saved('calendar.create', football)).toMatchObject({ ok: true, result: { created: true, also_at_that_time: ['History, 11:30–12:45, on all 12 dates'] } });
    const dentist = { summary: 'Dentist', start_at: '2027-01-15T12:00', end_at: '2027-01-15T13:00' };
    const quiet = await saved('calendar.create', dentist) as { ok: true; result: { source_id: string } };
    expect(quiet).toMatchObject({ ok: true, result: { created: true } });
    expect(quiet.result).not.toHaveProperty('also_at_that_time');
    // Saved once more, the first is what is there.
    expect(await saved('calendar.create', dentist)).toMatchObject({ result: { also_at_that_time: ['Dentist, Fri 15 Jan 2027, 12:00–13:00'] } });
    expect(await saved('calendar.update', { source_id: quiet.result.source_id, start_at: at('2027-01-14', '12:00'), end_at: at('2027-01-14', '13:00') }))
      .toMatchObject({ ok: true, result: { updated: true, also_at_that_time: ['History, Thu 14 Jan 2027, 11:30–12:45'] } });
    reads = false;
    expect((await saved('calendar.create', { ...football, summary: 'Rugby' }) as { result: object }).result).not.toHaveProperty('also_at_that_time');
  });
});
