/** 2026-12-23 — Chat and an AI app add an event that repeats every week ("Maths, Monday, Wednesday and Friday, 9 to 10,
 *  until 4 April") or every month ("the first Monday", "the 15th"). The call goes the way it does in the app: its times read on the user's clock, its check before the owner is
 *  asked, then the save, onto a real local calendar. */
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RpcError, TIER1_TOOL_DESCRIPTORS, tier1CallDetails, type CanonicalEvent } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { withTurnDates } from '../chat-clock.js';
import { buildChatTier1Handlers, buildChatToolRegistryInputs, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { createCalendarCollection, type CalendarCollection } from '../collections/calendar/calendar-collection.js';
import { handleCalendarCreate } from '../collections/calendar/calendar-dispatcher.js';
import { ownerRepeatingEvents } from '../collections/calendar/event-create-handler.js';
import { createLocalCalendarProvider, LOCAL_CALENDAR_CAPS } from '../collections/calendar/local-provider.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { mcpToolArguments, validateMcpToolArguments } from '../mcp-server.js';
import { createBlobStore } from '../storage/blob-store.js';
import { createCalendarEventCreationStore } from '../storage/calendar-event-creations.js';

const NOW = Date.parse('2027-01-04T09:00:00Z');
const ZONE = 'Europe/Madrid';
let db: Database.Database, dir: string;
let live: Map<string, CalendarCollection>;
let repeating: ReturnType<typeof ownerRepeatingEvents>;
let deps: ChatToolHandlerDeps;

const calendar = (slug: string, adapter_type: 'local' | 'outlook'): void => {
  instances.upsert({ platform: 'calendar', slug, adapter_type, config: {}, caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: null });
  const own = createLocalCalendarProvider({ slug, now: () => NOW, readEvent: id => live.get(slug)?.table.get(id)?.event ?? null });
  const provider = adapter_type === 'local' ? own
    : { ...own, kind: adapter_type, listWritableCalendars: async () => [{ calendar_id: 'main', name: 'Calendar', is_default: true as const }] };
  live.set(slug, createCalendarCollection({ db, slug, provider: provider as typeof own, bus: createWarehouseEventBus(), blobs: createBlobStore(join(dir, slug)),
    gate: createStorageGate({ quota: 1024 * 1024, reservePct: 10, surface: `collection:calendar:${slug}` }),
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 1024 * 1024, expansion_past_days: 30, expansion_future_days: 365 }) }));
};
let instances: ReturnType<typeof createInstanceStore>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'chat-weekly-'));
  db = new Database(':memory:');
  instances = createInstanceStore({ db });
  live = new Map();
  calendar('local', 'local'); calendar('office', 'outlook');
  const dispatch = { instances, getCollection: (slug: string) => live.get(slug), now: () => NOW };
  repeating = ownerRepeatingEvents(dispatch, createCalendarEventCreationStore(db));
  deps = {
    getCalendarWriteDeps: () => ({ calendarCreate: (input: never) => handleCalendarCreate(dispatch, input), calendarUpdate: vi.fn(), repeating }),
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOpGranted: () => true }),
    now: () => NOW,
  } as unknown as ChatToolHandlerDeps;
});
afterEach(async () => { for (const one of live.values()) await one.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

const ctx = { execution_source: { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '1' }, session_id: 's' } as never;
const maths = { summary: 'Maths', start_at: '2027-01-11T09:00', end_at: '2027-01-11T10:00', repeat_weekly_on: ['mon', 'wed', 'fri'], repeat_until: '2027-04-04' };
const onClock = (args: Record<string, unknown>, zone: string | undefined = ZONE) => withTurnDates('calendar.create', args, zone) as Record<string, unknown>;
const check = (args: Record<string, unknown>) => buildChatToolRegistryInputs(deps).tier1Checks['calendar.create']!(args, ctx);
const save = (args: Record<string, unknown>) => buildChatTier1Handlers(deps)['calendar.create']!(args, ctx);
const saved = (slug = 'local'): CanonicalEvent[] => live.get(slug)!.table.listSnapshots({ limit: 1000 }).map(row => row.event).sort((a, b) => a.start_at - b.start_at);
const local = (at: number) => new Date(at).toLocaleString('sv-SE', { timeZone: ZONE }).slice(0, 16);

describe('an event every week, as the model writes it', () => {
  it('is checked, approved in words and saved on every date, at the same time all term', async () => {
    const call = onClock({ ...maths, location: 'Room 4' });
    expect(await check(call)).toBeNull();
    expect(saved()).toEqual([]);
    expect(tier1CallDetails('calendar.create', call).args).toEqual({ summary: 'Maths', Repeats: 'Every Mon, Wed, Fri, 09:00–10:00',
      'First date': 'Mon 11 Jan 2027', 'Last date': 'Fri 2 Apr 2027 (36 dates)', timezone: ZONE, location: 'Room 4' });

    const result = await save(call);
    const events = saved();
    expect(result).toEqual({ ok: true, result: { created: true, calendar: 'local', source_id: events[0]!.source_id, repeats: 'Every Mon, Wed, Fri, 09:00–10:00',
      first_date: '2027-01-11', last_date: '2027-04-02', dates: 36, note: expect.stringContaining('`calendar.update` changes or cancels one date at a time') } });
    expect(events).toHaveLength(36);
    expect(events.slice(0, 3).map(event => local(event.start_at))).toEqual(['2027-01-11 09:00', '2027-01-13 09:00', '2027-01-15 09:00']);
    // Summer time starts on 28 March: the last class is still at nine.
    expect(local(events.at(-1)!.start_at)).toBe('2027-04-02 09:00');
    expect(events[0]).toMatchObject({ summary: 'Maths', location: 'Room 4', timezone: ZONE, is_all_day: false });
    expect(new Set(events.map(event => event.recurring_event_id)).size).toBe(3);
  });

  it('starts on the first of its weekdays, whatever day the term starts, and the approval says that date', async () => {
    const lab = onClock({ summary: 'Lab', start_at: '2027-01-11T14:00', end_at: '2027-01-11T16:00', repeat_weekly_on: ['thu'], repeat_every_weeks: 2, repeat_until: '2027-02-12' });
    expect(local(lab.start_at as number)).toBe('2027-01-14 14:00');
    expect(tier1CallDetails('calendar.create', lab).args).toMatchObject({ Repeats: 'Every 2 weeks on Thu, 14:00–16:00', 'First date': 'Thu 14 Jan 2027' });
    expect((await save(lab)).ok).toBe(true);
    expect(saved().map(event => local(event.start_at))).toEqual(['2027-01-14 14:00', '2027-01-28 14:00', '2027-02-11 14:00']);
  });

  it.each([
    ['no last day on the local calendar', { repeat_until: undefined }, 'Ask the user when it ends'],
    ['a repeat in another calendar\'s field', { rrule: 'FREQ=WEEKLY;BYDAY=MO' }, 'does not read `rrule`'],
    ['weekdays in full', { repeat_weekly_on: ['monday'] }, 'written "mon" to "sun"'],
    ['an end and no weekdays', { repeat_weekly_on: [] }, 'name the weekdays in `repeat_weekly_on`'],
    ['a weekday that never comes', { repeat_weekly_on: ['mon', 'fri'], repeat_until: '2027-01-14' }, 'No Friday'],
    ['a last day before the first', { repeat_until: '2027-01-01' }, 'must be on or after the first event'],
    ['last January, for one said without a year', { start_at: '2026-01-12T09:00', end_at: '2026-01-12T10:00' }, 'first date is 2026-01-12, more than half a year ago, and today is 2027-01-04'],
    ['a day that does not exist', { start_at: '2027-02-30T09:00' }, 'a day and time that exists'],
    ['a time with an offset', { start_at: '2027-01-11T09:00:00+01:00' }, 'with no offset'],
    ['a zone that is none', { timezone: 'UTC+1 (Madrid)' }, 'is not a timezone Recued knows'],
    ['a calendar that cannot repeat', { calendar_id: 'office' }, 'on its local calendar and on a Google one'],
  ])('is refused before the owner is asked, and saves nothing: %s', async (_name, patch, why) => {
    const call = onClock({ ...maths, ...patch });
    for (const answer of [await check(call), await save(call)]) {
      expect(answer).toMatchObject({ ok: false, detail: expect.stringContaining(why) });
      expect((answer as { detail: string }).detail).toMatch(/^Nothing was added/u);
    }
    expect([...saved(), ...saved('office')]).toEqual([]);
  });

  it('can have begun already: a term that started in September', async () => {
    expect(await check(onClock({ ...maths, start_at: '2026-09-07T09:00', end_at: '2026-09-07T10:00' }))).toBeNull();
  });

  it('is not sent again when its calendar never confirmed it', async () => {
    vi.spyOn(repeating, 'create').mockRejectedValue(new RpcError('outcome_unknown', 'The save could not be confirmed.', 409));
    expect(await save(onClock(maths))).toMatchObject({ ok: false, detail: expect.stringMatching(/^The calendar did not confirm.*Do NOT send it again/u) });
  });
});

describe('an event every month, as the model writes it', () => {
  const budget = { summary: 'Budget meeting', start_at: '2027-02-01T10:00', end_at: '2027-02-01T11:00', repeat_monthly_on: ['first monday'], repeat_until: '2027-12-31' };

  it('is checked, approved in words and saved on every date, at the same time all year', async () => {
    const call = onClock(budget);
    expect(await check(call)).toBeNull();
    expect(saved()).toEqual([]);
    expect(tier1CallDetails('calendar.create', call).args).toEqual({ summary: 'Budget meeting', Repeats: 'Every month on the first Monday, 10:00–11:00',
      'First date': 'Mon 1 Feb 2027', 'Last date': 'Mon 6 Dec 2027 (11 dates)', timezone: ZONE });

    const result = await save(call);
    const events = saved();
    expect(result).toEqual({ ok: true, result: { created: true, calendar: 'local', source_id: events[0]!.source_id, repeats: 'Every month on the first Monday, 10:00–11:00',
      first_date: '2027-02-01', last_date: '2027-12-06', dates: 11, note: expect.stringContaining('"Reschedule this and following"') } });
    expect(events.map(event => local(event.start_at))).toEqual(['2027-02-01', '2027-03-01', '2027-04-05', '2027-05-03', '2027-06-07', '2027-07-05',
      '2027-08-02', '2027-09-06', '2027-10-04', '2027-11-01', '2027-12-06'].map(day => `${day} 10:00`));
  });

  it('starts on the first of its days from the month named, and the approval says that date', async () => {
    const call = onClock({ ...budget, start_at: '2027-02-04T10:00', end_at: '2027-02-04T11:00', repeat_monthly_on: ['31'], repeat_until: '2027-08-31' });
    expect(tier1CallDetails('calendar.create', call).args).toMatchObject({ Repeats: 'Every month on the 31st, 10:00–11:00', 'First date': 'Wed 31 Mar 2027', 'Last date': 'Tue 31 Aug 2027 (4 dates)' });
    expect(await save(call)).toMatchObject({ ok: true, result: { first_date: '2027-03-31', dates: 4 } });
    expect(saved().map(event => local(event.start_at))).toEqual(['2027-03-31 10:00', '2027-05-31 10:00', '2027-07-31 10:00', '2027-08-31 10:00']);
  });

  it('says an event by date can be ended and not moved together', async () => {
    const { result } = await save(onClock({ ...budget, start_at: '2027-01-15', end_at: '2027-01-15', repeat_monthly_on: ['15'], repeat_every_months: 3 })) as { result: { note: string } };
    expect(result).toMatchObject({ repeats: 'Every 3 months on the 15th, all day', first_date: '2027-01-15', last_date: '2027-10-15', dates: 4 });
    expect(result.note).toContain('"End series from here"');
    expect(result.note).not.toContain('Reschedule');
  });

  it.each([
    ['no last day on the local calendar', { repeat_until: undefined }, 'Ask the user when it ends'],
    ['a day Recued has no word for', { repeat_monthly_on: ['last working day'] }, '"last working day" is not a day Recued can repeat on every month. Weekdays are written'],
    ['dates and weekdays at once', { repeat_monthly_on: ['15', 'first monday'] }, 'not both'],
    ['a week and a month at once', { repeat_weekly_on: ['mon'] }, 'send one call for each'],
    ['two dates in one week', { repeat_monthly_on: ['1', '3'] }, 'Add an event for each'],
    ['longer than the local calendar keeps', { repeat_until: '2030-12-31' }, 'less than 104 weeks after the first event'],
    ['a calendar that cannot repeat', { calendar_id: 'office' }, 'on its local calendar and on a Google one'],
  ])('is refused before the owner is asked, and saves nothing: %s', async (_name, patch, why) => {
    const call = onClock({ ...budget, ...patch });
    for (const answer of [await check(call), await save(call)]) {
      expect(answer).toMatchObject({ ok: false, detail: expect.stringContaining(why) });
      expect((answer as { detail: string }).detail).toMatch(/^Nothing was added/u);
    }
    expect([...saved(), ...saved('office')]).toEqual([]);
  });
});

describe('the days and times of any new event', () => {
  const dentist = { summary: 'Dentist', start_at: '2027-07-05T15:00', end_at: '2027-07-05T15:30' };
  it('are read on the user\'s clock, or on the zone the call names', async () => {
    expect(onClock(dentist)).toEqual({ summary: 'Dentist', start_at: Date.parse('2027-07-05T13:00:00Z'), end_at: Date.parse('2027-07-05T13:30:00Z'), timezone: ZONE });
    expect(onClock({ ...dentist, timezone: 'America/New_York' }).start_at).toBe(Date.parse('2027-07-05T19:00:00Z'));
    expect((await save(onClock({ ...dentist, location: 'Calle Sol 4' }))).ok).toBe(true);
    expect(saved()).toMatchObject([{ summary: 'Dentist', location: 'Calle Sol 4', timezone: ZONE, start_at: Date.parse('2027-07-05T13:00:00Z') }]);
  });

  it('take a day alone as an all-day event, to the end of its last day', async () => {
    const leave = onClock({ summary: 'Leave', start_at: '2027-07-05', end_at: '2027-07-09' });
    expect(leave).toEqual({ summary: 'Leave', start_at: Date.UTC(2027, 6, 5), end_at: Date.UTC(2027, 6, 10), timezone: ZONE, is_all_day: true });
    const oneDay = { start_at: Date.UTC(2027, 6, 5), end_at: Date.UTC(2027, 6, 6) };
    expect(onClock({ start_at: '2027-07-05', end_at: '2027-07-05' })).toMatchObject(oneDay);
    expect(onClock({ start_at: '2027-07-05T00:00', end_at: '2027-07-06T00:00', is_all_day: true })).toMatchObject(oneDay);
    expect(onClock({ start_at: '2027-07-05T00:00', end_at: '2027-07-05T23:59', is_all_day: true })).toMatchObject(oneDay);
  });

  it('stay as they came with no clock to read them on, and are refused', async () => {
    expect(withTurnDates('calendar.create', dentist, undefined)).toBe(dentist);
    expect(await save(dentist)).toMatchObject({ ok: false, detail: expect.stringContaining('timezone') });
    expect(saved()).toEqual([]);
  });

  it('are still taken as Unix ms, and are the same call once read', () => {
    const ms = { summary: 'Dentist', start_at: 1_799_000_000_000, end_at: 1_799_003_600_000, timezone: 'Europe/Dublin' };
    expect(onClock(ms)).toEqual(ms);
    for (const call of [dentist, maths, { start_at: '2027-07-05', end_at: '2027-07-09' }]) expect(onClock(onClock(call), 'Asia/Tokyo')).toEqual(onClock(call));
  });

  it('pass the MCP door as an AI app writes them, on the owner\'s clock', () => {
    const schema = TIER1_TOOL_DESCRIPTORS['calendar.create'].arg_schema;
    const call = mcpToolArguments('calendar.create', maths, { ownerTimeZone: () => ZONE });
    expect(call).toMatchObject({ start_at: Date.parse('2027-01-11T08:00:00Z'), timezone: ZONE });
    for (const args of [maths, call, dentist]) expect(validateMcpToolArguments(schema, args)).toBeNull();
    expect(validateMcpToolArguments(schema, { ...maths, repeat_weekly_on: ['monday'] })).toContain('repeat_weekly_on');
  });
});
