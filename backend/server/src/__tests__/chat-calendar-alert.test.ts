/** 2026-12-24 — the alert before a calendar event, from Chat and an AI app: given with a new event, set or taken away on one date, or on a
 *  date of a repeating event and every later one. Asked to "remind me 15 minutes before each of my maths classes", Chat offered 36
 *  reminders of its own, which stay where they are when a class moves. Through Recued's calendars as the server composes them, with a
 *  Google-like one beside them. Today is Monday 4 January 2027. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { approvalValueLabel, tier1CallDetails, type CanonicalEvent, type ResourceReview } from '@recued/contracts';
import { withTurnDates } from '../chat-clock.js';
import { buildChatTier1Handlers, buildChatToolRegistryInputs, type CalendarWriteDeps, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import type { CalendarCollection } from '../collections/calendar/calendar-collection.js';
import { createLocalCalendarAdapterFactory, LOCAL_CALENDAR_CAPS } from '../collections/calendar/local-provider.js';
import { newCalendarFeedFixture, FEED_NOW } from '../collections/calendar/__tests__/feed-fixture.js';
import { currentResourceReview, resourceReviewHash, withResourceReview } from '../resource-review.js';
import { createCalendarEventCreationStore } from '../storage/calendar-event-creations.js';

const NOW = Date.parse('2027-01-04T09:00:00Z');
const ZONE = 'Europe/Madrid';
let f: ReturnType<typeof newCalendarFeedFixture>, deps: ChatToolHandlerDeps, usual: number | null;

const calendar = (slug = 'local'): CalendarCollection => f.stack.listLive().find(one => one.slug === slug)!;
const readEvent = (slug: string, source_id: string): CanonicalEvent | null => calendar(slug)?.table.get(source_id)?.event ?? null;
const base = createLocalCalendarAdapterFactory({ now: () => NOW, readEvent });
const google = { ...base, kind: 'gcal' as const, create: (ctx: Parameters<typeof base.create>[0]) => ({ ...base.create(ctx), kind: 'gcal' as const }) };

beforeEach(async () => {
  usual = 15;
  f = newCalendarFeedFixture(undefined, { factories: [google as never] });
  f.advance(NOW - FEED_NOW);
  f.stack.instances.upsert({ platform: 'calendar', slug: 'work', adapter_type: 'gcal', config: {}, caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: null });
  await f.startLocalCalendar();
  // As `compose-listeners.ts` hands them to Chat.
  const write: CalendarWriteDeps = {
    calendarCreate: f.stack.kernelDispatchers.calendarCreate as never, calendarUpdate: f.stack.kernelDispatchers.calendarUpdate as never,
    checkCalendarCreate: f.stack.writeChecks.create, checkCalendarUpdate: f.stack.writeChecks.update,
    repeating: f.stack.repeatingEvents(createCalendarEventCreationStore(f.db)), seriesAlerts: f.stack.seriesAlerts, usualAlertMinutes: () => usual,
  };
  deps = { getCalendarWriteDeps: () => write, getCollectionRegistry: () => ({ list: () => f.stack.listLive() }), now: () => NOW,
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOpGranted: () => true }),
    getReadGrantResolver: () => ({ resolveForSource: () => ({ isCollectionReadGranted: () => true }) }) } as unknown as ChatToolHandlerDeps;
});
afterEach(() => f.close());

type Tool = 'calendar.create' | 'calendar.update';
const ctx = { execution_source: { channel: 'chat', actor: 'user_self', user_id: 'me', session_id: 's', turn_id: 't' }, session_id: 's', time_zone: ZONE } as never;
const read = (tool: Tool, args: Record<string, unknown>) => withTurnDates(tool, args, ZONE) as Record<string, unknown>;
const check = (tool: Tool, args: Record<string, unknown>) => buildChatToolRegistryInputs(deps).tier1Checks[tool]!(read(tool, args), ctx);
const run = (tool: Tool, args: Record<string, unknown>) => buildChatTier1Handlers(deps)[tool]!(read(tool, args), ctx);
/** The approval's rows as every channel shows them. */
const asked = async (tool: Tool, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
  const held = read(tool, args), shown = tier1CallDetails(tool, held, await buildChatToolRegistryInputs(deps).tier1AskLabels[tool]!(held, ctx));
  return Object.fromEntries(Object.entries(shown.args).map(([key, value]) => [key, approvalValueLabel(shown.labels, key, value) ?? value]));
};
const search = async (args: Record<string, unknown>) =>
  (await buildChatTier1Handlers(deps)['calendar.search']!(args, ctx) as { result: { matches: Array<Record<string, unknown>> } & Record<string, unknown> }).result;
/** What is refused, before the owner is asked and at the run alike. */
const refusal = async (args: Record<string, unknown>, tool: Tool = 'calendar.update'): Promise<string> => {
  const [before, atRun] = [await check(tool, args), await run(tool, args)] as Array<{ ok: boolean; detail: string }>;
  expect(before).toMatchObject({ ok: false }); expect(atRun).toEqual(before);
  return before!.detail;
};
const rows = (slug = 'local') => calendar(slug).table.listSnapshots({ order_by: 'start_at', direction: 'asc', limit: 200 }).map(row => row.event);
const said = (event: CanonicalEvent) => event.reminders === undefined ? '-' : event.reminders.map(({ minutes }) => minutes).join('+') || 'none';
const alerts = (slug = 'local') => rows(slug).map(event => `${new Date(event.start_at).toISOString().slice(8, 10)} ${said(event)}`).join(', ');
/** One saved event, as a sync or New event leaves it. */
const save = (id: string, day: string, patch: Partial<CanonicalEvent> = {}, slug = 'local') => {
  const start_at = Date.parse(`${day}T09:00:00+01:00`);
  return calendar(slug).applyVerifiedUpsert({ description_bytes: 0, event: { source_id: id, ical_uid: id, calendar_id: slug, summary: id, start_at, end_at: start_at + 3_600_000,
    timezone: ZONE, is_all_day: false, status: 'confirmed', created_at: NOW, updated_at: NOW, ...patch } });
};
/** Mondays, Wednesdays and Fridays from 11 to 22 January: six dates. */
const maths = { summary: 'Maths', start_at: '2027-01-11T09:00', end_at: '2027-01-11T10:00', repeat_weekly_on: ['mon', 'wed', 'fri'], repeat_until: '2027-01-22' };
const mathsOn = (day: number): string => rows().find(event => event.summary === 'Maths' && new Date(event.start_at).getUTCDate() === day)!.source_id;

it('is asked for once: the change that waits for a class’s later dates covers its other weekdays', async () => {
  await run('calendar.create', maths); await run('calendar.create', { ...maths, summary: 'History', repeat_weekly_on: ['wed'] });
  const every = (day: number, alert_minutes_before: number | string = 10) => ({ source_id: mathsOn(day), alert_minutes_before, all_later_dates: true });
  const history = rows().find(({ summary }) => summary === 'History')!.source_id;
  const other = { channel: 'mcp', actor: 'external_ai', contract_id: 'someone-elses-app' };
  let waiting: Array<{ args: Record<string, unknown>; execution_source: unknown }> = [];
  deps = { ...deps, getWaitingCalls: async (tool: string) => tool === 'calendar.update' ? waiting : [] } as unknown as ChatToolHandlerDeps;
  const holds = (args: Record<string, unknown>, source: unknown = (ctx as { execution_source: unknown }).execution_source) => {
    waiting = [{ args: read('calendar.update', args), execution_source: source }];
  };
  holds(every(11));
  const covered = 'Nothing more to ask: this date is of the same repeating event as the change that waits for the user\'s yes, which sets this alert on all 6 dates, on '
    + 'Mon, Wed, Fri. Send no other change for it.';
  // Its Wednesdays, said again as an event of their own; and one of them alone.
  for (const again of [every(13), { source_id: mathsOn(15), alert_minutes_before: 10 }]) {
    expect(await check('calendar.update', again)).toMatchObject({ ok: false, reason: 'invalid_args', detail: covered });
  }
  // Another alert, another class, an earlier date than those, a change of something else, and the waiting call itself are asked.
  for (const more of [every(13, 30), every(13, 'none'), { ...every(13), source_id: history }, every(11)]) expect(await check('calendar.update', more)).toBeNull();
  expect(await check('calendar.update', { source_id: mathsOn(13), alert_minutes_before: 10, location: 'Room 5' })).toBeNull();
  holds(every(13)); expect(await check('calendar.update', { source_id: mathsOn(11), alert_minutes_before: 10 })).toBeNull();
  // One that waits for a single date sets no other.
  holds({ source_id: mathsOn(11), alert_minutes_before: 10 }); expect(await check('calendar.update', every(13))).toBeNull();
  // What another app waits for is not this one's to be told, nor what cannot be read.
  holds(every(11), other); expect(await check('calendar.update', every(13))).toBeNull();
  holds({ ...every(11), source_id: 'gone' }); expect(await check('calendar.update', every(13))).toBeNull();
  deps = { ...deps, getWaitingCalls: async () => { throw new Error('unreadable'); } } as unknown as ChatToolHandlerDeps;
  expect(await check('calendar.update', every(13))).toBeNull();
  // Approved, it runs whatever waits.
  expect(await run('calendar.update', every(13))).toMatchObject({ ok: true, result: { dates: 5 } });
});

describe('a new event with its alert', () => {
  it('is approved in words, saved with it, and said back', async () => {
    const dentist = { summary: 'Dentist', start_at: '2027-01-14T12:00', end_at: '2027-01-14T13:00', alert_minutes_before: 60 };
    expect(await check('calendar.create', dentist)).toBeNull();
    expect(rows()).toEqual([]);
    expect(await asked('calendar.create', dentist)).toMatchObject({ Alert: '1 hour before' });
    expect(await run('calendar.create', dentist)).toMatchObject({ ok: true, result: { created: true, alert: '1 hour before' } });
    expect(rows()[0]!.reminders).toEqual([{ method: 'popup', minutes: 60 }]);

    const lunch = { summary: 'Lunch', start_at: '2027-01-15T12:00', end_at: '2027-01-15T13:00', alert_minutes_before: 'none' };
    expect(await asked('calendar.create', lunch)).toMatchObject({ Alert: 'None' });
    expect(await run('calendar.create', lunch)).toMatchObject({ ok: true, result: { alert: 'none' } });
    expect(alerts()).toBe('14 60, 15 none');
    // Nothing said of one leaves the usual one.
    const { alert_minutes_before: _none, ...plain } = { ...dentist, summary: 'Optician' };
    expect((await run('calendar.create', plain) as { result: object }).result).not.toHaveProperty('alert');
    expect(rows().find(event => event.summary === 'Optician')).not.toHaveProperty('reminders');
  });

  it('that repeats has it on every date, and an all-day one counts back from its first day', async () => {
    expect(await asked('calendar.create', { ...maths, alert_minutes_before: 10 })).toMatchObject({ Alert: '10 minutes before' });
    expect(await run('calendar.create', { ...maths, alert_minutes_before: 10 })).toMatchObject({ ok: true, result: { dates: 6, alert: '10 minutes before' } });
    expect(alerts()).toBe('11 10, 13 10, 15 10, 18 10, 20 10, 22 10');
    const trip = { summary: 'Trip', start_at: '2027-01-29', end_at: '2027-01-29', is_all_day: true, alert_minutes_before: 360 };
    expect(await asked('calendar.create', trip)).toMatchObject({ Alert: 'The day before at 18:00' });
    expect(await run('calendar.create', trip)).toMatchObject({ ok: true, result: { alert: 'The day before at 18:00' } });
  });

  it('is not saved with an alert no calendar can keep', async () => {
    const soon = { ...maths, repeat_weekly_on: undefined, repeat_until: undefined };
    for (const alert_minutes_before of ['soon', -5, 50_000, 2.5]) {
      expect(await refusal({ ...soon, alert_minutes_before }, 'calendar.create')).toMatch(/^Nothing was added\. An alert is a whole number of minutes before the event/u);
    }
    expect(rows()).toEqual([]);
  });
});

describe('the alert of an event in Recued’s own calendar', () => {
  beforeEach(async () => { await run('calendar.create', maths); });

  it('is set on the one date named, and the approval says both', async () => {
    const change = { source_id: mathsOn(13), alert_minutes_before: 30 };
    expect(await check('calendar.update', change)).toBeNull();
    const shown = await asked('calendar.update', change);
    expect(shown).toMatchObject({ Event: 'Maths, Wed 13 Jan 2027, 09:00–10:00', Alert: '30 minutes before' });
    expect(shown).not.toHaveProperty('Dates');
    expect(await run('calendar.update', change)).toMatchObject({ ok: true, result: { updated: true, fields: ['alert_minutes'], alert: '30 minutes before' } });
    expect(alerts()).toBe('11 -, 13 30, 15 -, 18 -, 20 -, 22 -');
    await run('calendar.update', { ...change, alert_minutes_before: 'none' });
    expect(alerts()).toBe('11 -, 13 none, 15 -, 18 -, 20 -, 22 -');
  });

  it('is set on that date and every later one in one approval, which says which', async () => {
    const change = { source_id: mathsOn(13), alert_minutes_before: 30, all_later_dates: true };
    expect(await check('calendar.update', change)).toBeNull();
    expect(await asked('calendar.update', change)).toMatchObject({ Event: 'Maths, Wed 13 Jan 2027, 09:00–10:00', Alert: '30 minutes before',
      Dates: 'This date and the 4 after it, on Mon, Wed, Fri' });
    expect(await asked('calendar.update', { ...change, source_id: mathsOn(22) })).toMatchObject({ Dates: 'This date, the last' });
    // As it runs once approved: held to the one date the owner saw.
    const input = { slug: 'local', source_id: change.source_id, patch: { alert_minutes: 30 } };
    const review: ResourceReview = { schema_version: 1, operation: 'calendar.update', input_hash: resourceReviewHash(input), captured_at: NOW,
      resources: [f.stack.reviewMutation('calendar-update', input)] };
    expect(await withResourceReview(review, () => run('calendar.update', change))).toMatchObject({ ok: true, result: { alert: '30 minutes before', dates: 5 } });
    expect(currentResourceReview()).toBeUndefined();
    expect(alerts()).toBe('11 -, 13 30, 15 30, 18 30, 20 30, 22 30');
  });

  it('already so is said, before the owner is asked: set there, none there, or Recued’s usual one', async () => {
    const every = { source_id: mathsOn(11), all_later_dates: true };
    expect(await refusal({ ...every, alert_minutes_before: 15 }))
      .toBe('calendar.update: nothing needs to change. Recued already alerts the user 15 minutes before every event with a time, these dates included. Tell the user so.');
    expect(await refusal({ source_id: mathsOn(13), alert_minutes_before: 15 })).toContain('this one included');
    await run('calendar.update', { ...every, alert_minutes_before: 30 });
    expect(await refusal({ ...every, alert_minutes_before: 30 })).toBe('calendar.update: nothing would change. That alert is set there already: 30 minutes before. Tell the user so.');
    // One date without it, and there is something to do. The usual one in place of its own is too.
    await run('calendar.update', { source_id: mathsOn(18), alert_minutes_before: 'none' });
    expect(await check('calendar.update', { ...every, alert_minutes_before: 30 })).toBeNull();
    expect(await check('calendar.update', { ...every, alert_minutes_before: 15 })).toBeNull();
    expect(await refusal({ source_id: mathsOn(18), alert_minutes_before: 'none' })).toContain('No alert is set there already');
    // With the usual one off, 15 minutes is an alert of the event's own.
    usual = null;
    await save('Checkup', '2027-01-27');
    expect(await check('calendar.update', { source_id: 'Checkup', alert_minutes_before: 15 })).toBeNull();
    // Moved as well, it is no longer the same call.
    usual = 15;
    expect(await check('calendar.update', { source_id: 'Checkup', alert_minutes_before: 15, start_at: Date.parse('2027-01-27T10:00Z'), end_at: Date.parse('2027-01-27T11:00Z') })).toBeNull();
  });

  it('refuses every later date for any other change, for a date that is over, and for minutes that are none', async () => {
    const every = { source_id: mathsOn(13), all_later_dates: true };
    expect(await refusal({ ...every, alert_minutes_before: 30, location: 'Lab 2' })).toMatch(/`all_later_dates` is for `alert_minutes_before` alone/u);
    expect(await refusal({ ...every, alert_minutes_before: 'soon' })).toContain('An alert is a whole number of minutes');
    await save('Last week', '2027-01-01');
    expect(await refusal({ source_id: 'Last week', alert_minutes_before: 30 })).toContain('that event has begun');
    expect(await refusal({ ...every, source_id: 'nowhere', alert_minutes_before: 30 })).toContain('CALENDAR_EVENT_NOT_FOUND');
    expect(alerts()).toBe('01 -, 11 -, 13 -, 15 -, 18 -, 20 -, 22 -');
  });

  it('an event that does not repeat is its only date', async () => {
    await save('Checkup', '2027-01-27');
    const change = { source_id: 'Checkup', alert_minutes_before: 120, all_later_dates: true };
    expect(await asked('calendar.update', change)).toMatchObject({ Alert: '2 hours before', Dates: 'This date: it does not repeat' });
    expect(await run('calendar.update', change)).toMatchObject({ ok: true, result: { alert: '2 hours before' } });
    expect(rows().find(event => event.summary === 'Checkup')!.reminders).toEqual([{ method: 'popup', minutes: 120 }]);
  });

  it('of an all-day event is said by its clock time', async () => {
    const start_at = Date.UTC(2027, 0, 29);
    await save('Trip', '2027-01-29', { is_all_day: true, start_at, end_at: start_at + 86_400_000 });
    expect(await asked('calendar.update', { source_id: 'Trip', alert_minutes_before: 900 })).toMatchObject({ Alert: 'The day before at 09:00' });
    // The usual alert is for events with a time.
    expect(await check('calendar.update', { source_id: 'Trip', alert_minutes_before: 15 })).toBeNull();
  });
});

describe('the alert of an event in a connected calendar', () => {
  it('is that calendar’s: set one date at a time, and Recued’s own usual one is named', async () => {
    await save('Review', '2027-01-13', { recurring_event_id: 'reviews', attendees: [{ email: 'ana@example.com', response_status: 'accepted' }] }, 'work');
    const change = { source_id: 'Review', calendar_id: 'work', alert_minutes_before: 30 };
    // No guest hears of the owner's own alert; of a move they do.
    expect(await asked('calendar.update', change)).toMatchObject({ Event: 'Review, Wed 13 Jan 2027, 09:00–10:00', Alert: '30 minutes before' });
    expect((await asked('calendar.update', { ...change, location: 'Room 2' })).Event).toBe('Review, Wed 13 Jan 2027, 09:00–10:00 (Google emails its guest)');
    expect(await refusal({ ...change, all_later_dates: true })).toBe('Nothing was changed: this event\'s own calendar sends its alerts, so the user sets one for all its dates there. '
      + 'You can set one date\'s without `all_later_dates`. Recued itself already alerts the user 15 minutes before every event with a time, these dates included: tell them so.');
    expect(await run('calendar.update', change)).toMatchObject({ ok: true, result: { alert: '30 minutes before',
      note: 'That calendar sends this alert. Recued also alerts the user 15 minutes before every event with a time.' } });
    expect(alerts('work')).toBe('13 30');
    // An event on its calendar's default alert can be given none.
    await save('Demo', '2027-01-14', {}, 'work');
    expect(await check('calendar.update', { source_id: 'Demo', calendar_id: 'work', alert_minutes_before: 'none' })).toBeNull();
    usual = null;
    expect(await refusal({ ...change, all_later_dates: true })).toMatch(/without `all_later_dates`\.$/u);
  });
});

describe('what a search tells of alerts', () => {
  it('the usual one once, and an event’s own beside it', async () => {
    await run('calendar.create', { ...maths, repeat_until: '2027-01-15' });
    await run('calendar.update', { source_id: mathsOn(13), alert_minutes_before: 60 });
    await run('calendar.update', { source_id: mathsOn(15), alert_minutes_before: 'none' });
    for (const args of [{ query: 'Maths' }, {}]) {
      const result = await search(args);
      expect(result.usual_alert_minutes_before).toBe(15);
      expect(Object.fromEntries(result.matches.map(match => [new Date((match.hot_fields as { start_at: number }).start_at).getUTCDate(), match.alert_minutes_before])))
        .toEqual({ 11: undefined, 13: [60], 15: 'none' });
    }
    const { matches } = await search({ query: 'Maths' });
    const one = await search({ record_id: matches.find(match => match.source_id === mathsOn(13))!.record_id });
    expect(one).toMatchObject({ usual_alert_minutes_before: 15, matches: [{ alert_minutes_before: [60] }] });
    usual = null;
    expect(await search({ query: 'Maths' })).not.toHaveProperty('usual_alert_minutes_before');
  });
});
