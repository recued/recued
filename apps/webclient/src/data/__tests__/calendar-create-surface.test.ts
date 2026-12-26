import { expect, it, vi } from 'vitest';
import type { CalendarEventCreateRequest, CalendarEventCreateResult, CalendarEventDestination, CalendarEventDestinations } from '@recued/contracts';
import { calendarCreateTimes, createCalendarCreateSurface, CALENDAR_CREATE_FIELD, type CalendarCreateDraft } from '../calendar-create-surface.js';
import { createCalendarRecoveryStore } from '../calendar-draft-recovery.js';
import { CALENDAR_TIME_FIELD } from '../calendar-time-finder.js';

const calendars: CalendarEventDestinations = { destinations: [{ slug: 'work', calendar_id: 'primary', name: 'Work', provider: 'gcal', incarnation: 'calendar-1', can_invite: true }], unavailable: [] };
const draft = (): CalendarCreateDraft => ({ destination: '', summary: 'Planning', description: '', location: '',
  start: '2026-10-31T09:00', end: '2026-10-31T10:00', allDay: false, startChoice: '', endChoice: '', guests: [], guestQuery: '' });
const result = (request: CalendarEventCreateRequest): CalendarEventCreateResult => ({ slug: request.slug,
  ...(request.send_invitations ? { invitations_requested: true as const } : {}), snapshot: {
  event: { record_id: 'record-1', source_id: 'event-1', calendar_id: request.calendar_id,
    summary: request.summary, description: request.description, location: request.location, start_at: request.start_at, end_at: request.end_at,
    timezone: request.timezone, is_all_day: request.is_all_day, status: 'confirmed', is_recurring: false, updated_at: 1,
    ...(request.guests ? { attendees: request.guests.map(guest => ({ ...guest, response_status: 'needs_action' as const })) } : {}) },
  record: { record_id: 'record-1', source_id: 'event-1', received_at: 1, modified_at: 1, size_bytes: 0, hot_fields: {} },
  incarnation: request.expected_incarnation, resource_version: 'v1', editable: false,
} });
const input = (name: string, value: string) => ({ getAttribute: (key: string) => key === CALENDAR_CREATE_FIELD ? name : null, value }) as unknown as HTMLElement;
const setup = (callers: Parameters<typeof createCalendarCreateSurface>[0]['callers'] = {},
  searchContacts?: Parameters<typeof createCalendarCreateSurface>[0]['searchContacts'],
  options: Partial<Pick<Parameters<typeof createCalendarCreateSurface>[0], 'recovery' | 'context' | 'onSeriesCreated'>> = {}) => {
  const onCreated = vi.fn(), render = vi.fn();
  const surface = createCalendarCreateSurface({ callers: { destinations: async () => calendars, create: async request => result(request), ...callers },
    actionAttr: 'data-action', context: () => ({ day: '2026-10-31', zone: 'America/Los_Angeles', preferredSlug: 'work' }),
    now: () => Date.parse('2026-10-31T12:00:00Z'), render, onCreated, ...(searchContacts ? { searchContacts } : {}), ...options });
  return { surface, onCreated };
};

const recoveryStore = () => {
  const rows = new Map<string, string>();
  return createCalendarRecoveryStore({ scope: 'pair', now: () => Date.parse('2026-10-31T12:00:00Z'), storage: {
    getItem: key => rows.get(key) ?? null, setItem: (key, value) => { rows.set(key, value); }, removeItem: key => { rows.delete(key); },
  } });
};
const recoveryTarget = (id: string) => ({ getAttribute: (key: string) => key === 'data-calendar-draft-id' ? id : null }) as unknown as HTMLElement;
const timeInput = (key: string, value: string | boolean) => ({ getAttribute: (attr: string) => attr === CALENDAR_TIME_FIELD ? key : null, value, checked: value }) as unknown as HTMLElement;

it('applies a suggested interval without changing the rest of the draft or creating until explicitly saved', async () => {
  const recovery = recoveryStore(), create = vi.fn(async (request: CalendarEventCreateRequest) => result(request));
  const { surface } = setup({ create, overlaps: async request => ({ ...request, checked_at: Date.parse('2026-10-31T12:00Z'),
    truncated: false, events: [], sources: [{ slug: 'local', name: 'On this server', status: 'local', last_synced_at: null }] }) }, undefined, { recovery });
  surface.open(); await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  for (const [key, value] of Object.entries({ summary: 'Keep this title', description: 'Keep notes', location: 'Room 2', guestQuery: 'ada@example.test' })) surface.handleInput(input(key, value));
  surface.handleAction('calendar-create-guest-add'); surface.flush();
  const before = structuredClone(recovery.list()[0]!.values.draft);
  surface.handleAction('calendar-create-find-open'); surface.handleAction('calendar-create-find-search');
  await vi.waitFor(() => expect(surface.render()).toContain('6 suggested times'));
  surface.handleAction(/data-action="(calendar-create-find-pick-[^"]+)"/.exec(surface.render())![1]!);
  expect(create).not.toHaveBeenCalled(); surface.flush();
  expect(recovery.list()[0]!.values.draft).toEqual({ ...before, start: '2026-11-02T09:00', end: '2026-11-02T10:00', startChoice: '', endChoice: '' });
  surface.handleAction('calendar-create-save'); await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(create.mock.calls[0]![0]).toMatchObject({ summary: before.summary, description: before.description, location: before.location,
    guests: before.guests, send_invitations: true, start_at: Date.parse('2026-11-02T17:00Z'), end_at: Date.parse('2026-11-02T18:00Z') });
  surface.dispose();
});

it('recovers a suggested second reading of a repeated hour without changing its instant on another browser clock', async () => {
  const recovery = recoveryStore();
  const { surface } = setup({ overlaps: async request => ({ ...request, checked_at: Date.parse('2026-10-31T12:00Z'), truncated: false,
    events: [{ summary: 'First reading busy', start_at: Date.parse('2026-11-01T08:00Z'), end_at: Date.parse('2026-11-01T09:00Z'), is_all_day: false, calendars: ['Work'] }],
    sources: [{ slug: 'work', name: 'Work', status: 'synced', last_synced_at: Date.parse('2026-10-31T12:00Z') }] }) }, undefined, { recovery });
  surface.open(); await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  surface.handleInput(input('summary', 'Repeated hour')); surface.handleAction('calendar-create-find-open');
  for (const [key, value] of Object.entries({ from: '2026-11-01', through: '2026-11-01', duration: '30', workStart: '01:00', workEnd: '02:00', weekdays: false })) surface.handleInput(timeInput(key, value));
  surface.handleAction('calendar-create-find-search');
  await vi.waitFor(() => expect(surface.render()).toContain('2 suggested times'));
  const actions = [...surface.render().matchAll(/data-action="(calendar-create-find-pick-[^"]+)"/g)]; surface.handleAction(actions[1]![1]!);
  surface.dispose(); const row = recovery.list()[0]!;
  expect(row.values.draft.startChoice).toBe(String(Date.parse('2026-11-01T09:30Z')));
  const create = vi.fn(async (request: CalendarEventCreateRequest) => result(request));
  const next = setup({ create }, undefined, { recovery, context: () => ({ day: '2026-11-10', zone: 'Asia/Tokyo' }) }).surface;
  next.handleAction('calendar-create-recovery-resume', recoveryTarget(row.id));
  await vi.waitFor(() => expect(next.render()).not.toContain('Loading writable calendars'));
  next.handleAction('calendar-create-save'); await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(create.mock.calls[0]![0]).toMatchObject({ timezone: 'America/Los_Angeles', start_at: Date.parse('2026-11-01T09:30Z'), end_at: Date.parse('2026-11-01T10:00Z') });
  next.dispose();
});

it('keeps reverted edits current without making recovery copies of an untouched form', async () => {
  const recovery = recoveryStore(), { surface } = setup({}, undefined, { recovery });
  surface.open(); await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  surface.flush(); expect(recovery.list()).toEqual([]);
  surface.handleInput(input('summary', 'Temporary title')); surface.flush();
  surface.handleInput(input('summary', '')); surface.flush(); expect(recovery.list()[0]!.values.draft.summary).toBe('');
  surface.handleInput(input('description', 'Temporary notes')); surface.handleInput(input('description', ''));
  surface.dispose(); expect(recovery.list()[0]!.values.draft.description).toBe('');
});

it('recovers every edited field on the original clock and retains an unavailable calendar until explicitly changed', async () => {
  const recovery = recoveryStore(), first = setup({}, undefined, { recovery }).surface;
  first.open(); await vi.waitFor(() => expect(first.render()).not.toContain('Loading writable calendars'));
  for (const [key, value] of Object.entries({ summary: 'Draft planning', description: '\nKeep all notes\n', location: 'Room 2',
    start: '2026-11-01T01:30', end: '2026-11-01T03:00', startChoice: String(Date.parse('2026-11-01T09:30:00Z')), guestQuery: 'Ada@Example.com' })) first.handleInput(input(key, value));
  first.handleAction('calendar-create-guest-add'); first.handleInput(input('guestQuery', 'Unadded guest')); first.dispose();
  const row = recovery.list()[0]!; expect(row.values.draft.guests).toEqual([{ email: 'ada@example.com' }]);
  const create = vi.fn(async (request: CalendarEventCreateRequest) => result(request));
  const second = setup({ create, destinations: async () => ({ destinations: [], unavailable: [] }) }, undefined, { recovery,
    context: () => ({ day: '2026-11-15', zone: 'Asia/Tokyo' }) }).surface;
  expect(second.render()).toContain('Unfinished calendar events'); expect(second.isOpen()).toBe(false);
  second.handleAction('calendar-create-recovery-resume', recoveryTarget(row.id));
  await vi.waitFor(() => expect(second.render()).not.toContain('Loading writable calendars'));
  expect(second.render()).toContain('Times in America/Los_Angeles'); expect(second.render()).toContain('Keep all notes');
  expect(second.render()).toContain('2026-11-01T01:30'); expect(second.render()).toContain('Unadded guest');
  expect(second.render()).toContain('ada@example.com'); expect(second.render()).toContain('Calendar unavailable');
  second.handleAction('calendar-create-save'); await Promise.resolve(); expect(create).not.toHaveBeenCalled();
  second.flush(); expect(recovery.list()[0]!.values.draft).toEqual(row.values.draft);
  second.handleAction('calendar-create-cancel'); second.handleAction('calendar-create-discard');
  expect(recovery.list()).toEqual([]); second.dispose();
});

it('recovers a submitted request as a locked check and never substitutes another request after refresh', async () => {
  const recovery = recoveryStore(); let fail!: (reason: unknown) => void;
  const firstCreate = vi.fn<(request: CalendarEventCreateRequest) => Promise<CalendarEventCreateResult>>(() => new Promise((_done, reject) => { fail = reject; }));
  const first = setup({ create: firstCreate }, undefined, { recovery }).surface;
  first.open(); await vi.waitFor(() => expect(first.render()).not.toContain('Loading writable calendars'));
  first.handleInput(input('summary', 'Original meeting')); first.handleInput(input('guestQuery', 'ada@example.com'));
  first.handleAction('calendar-create-guest-add'); first.handleAction('calendar-create-save');
  const sent = firstCreate.mock.calls[0]![0]; expect(recovery.list()[0]!.values.request).toEqual(sent); first.dispose();
  const create = vi.fn(async (request: CalendarEventCreateRequest) => result(request)), destinations = vi.fn(async () => calendars);
  const second = setup({ create, destinations }, undefined, { recovery }).surface;
  second.handleAction('calendar-create-recovery-resume', recoveryTarget(recovery.list()[0]!.id));
  expect(create).not.toHaveBeenCalled(); expect(destinations).not.toHaveBeenCalled();
  expect(second.render()).toContain('Check save'); expect(second.render()).toContain('<fieldset disabled');
  second.handleInput(input('summary', 'Must not replace it')); second.handleAction('calendar-create-save');
  await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1)); expect(create.mock.calls[0]![0]).toEqual(sent);
  await vi.waitFor(() => expect(recovery.list()).toEqual([]));
  fail({ code: 'timeout' }); await Promise.resolve(); expect(recovery.list()).toEqual([]); second.dispose();
});

it('requires a fresh selection when the recovered calendar connection was replaced', async () => {
  const recovery = recoveryStore(), first = setup({}, undefined, { recovery }).surface;
  first.open(); await vi.waitFor(() => expect(first.render()).not.toContain('Loading writable calendars'));
  first.handleInput(input('summary', 'Keep the details')); first.dispose();
  const create = vi.fn(async (request: CalendarEventCreateRequest) => result(request));
  const second = setup({ create, destinations: async () => ({ ...calendars, destinations: calendars.destinations.map(value => ({ ...value, incarnation: 'replacement' })) }) }, undefined, { recovery }).surface;
  second.handleAction('calendar-create-recovery-resume', recoveryTarget(recovery.list()[0]!.id));
  await vi.waitFor(() => expect(second.render()).toContain('This calendar connection changed'));
  second.handleAction('calendar-create-save'); await Promise.resolve(); expect(create).not.toHaveBeenCalled();
  second.handleInput(input('destination', JSON.stringify(['work', 'primary'])), true); second.handleAction('calendar-create-save');
  await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1)); expect(create.mock.calls[0]![0].expected_incarnation).toBe('replacement');
  second.dispose();
});

it('reads inclusive all-day dates across DST and requires a valid, explicit timed reading', () => {
  const values = { ...draft(), allDay: true, start: '2026-10-31', end: '2026-11-02' };
  expect(calendarCreateTimes(values, 'America/Los_Angeles')).toEqual({ start_at: Date.parse('2026-10-31T00:00:00Z'), end_at: Date.parse('2026-11-03T00:00:00Z') });
  expect(() => calendarCreateTimes({ ...values, end: '2026-10-30' }, 'America/Los_Angeles')).toThrow(/last day/);
  expect(() => calendarCreateTimes({ ...draft(), start: '2026-03-08T02:30' }, 'America/Los_Angeles')).toThrow(/daylight saving gap/);
  const repeated = { ...draft(), start: '2026-11-01T01:30', end: '2026-11-01T03:00' };
  expect(() => calendarCreateTimes(repeated, 'America/Los_Angeles')).toThrow(/repeated start/);
  expect(calendarCreateTimes({ ...repeated, startChoice: String(Date.parse('2026-11-01T09:30:00Z')) }, 'America/Los_Angeles'))
    .toEqual({ start_at: Date.parse('2026-11-01T09:30:00Z'), end_at: Date.parse('2026-11-01T11:00:00Z') });
});

it('keeps edits made during destination loading and retires a discarded form before a late list returns', async () => {
  let resolve!: (value: CalendarEventDestinations) => void;
  const { surface } = setup({ destinations: () => new Promise(done => { resolve = done; }) });
  surface.open(); surface.handleInput(input('summary', 'Keep this draft'));
  resolve(calendars);
  await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  expect(surface.hasUnsavedChanges()).toBe(true);
  const resume = vi.fn(); expect(surface.beforeLeave(resume)).toBe(false);
  surface.handleAction('calendar-create-keep'); expect(resume).not.toHaveBeenCalled();
  surface.handleAction('calendar-create-reload');
  surface.handleAction('calendar-create-cancel'); surface.handleAction('calendar-create-discard');
  resolve(calendars); await Promise.resolve();
  expect(surface.isOpen()).toBe(false); expect(surface.render()).toBe('');
});

it('locks an uncertain draft and checks the original creation ID while preventing parallel saves', async () => {
  let reject!: (reason: unknown) => void;
  const create = vi.fn<(request: CalendarEventCreateRequest) => Promise<CalendarEventCreateResult>>()
    .mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }))
    .mockImplementation(async request => result(request));
  const { surface, onCreated } = setup({ create }); surface.open();
  await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  surface.handleInput(input('summary', 'Planning session'));
  surface.handleInput(input('guestQuery', 'Ada@Example.com')); surface.handleAction('calendar-create-guest-add');
  surface.handleAction('calendar-create-save'); surface.handleAction('calendar-create-save');
  expect(create).toHaveBeenCalledTimes(1); expect(surface.beforeLeave(vi.fn())).toBe(false);
  reject({ code: 'timeout', message: 'Reply lost' });
  await vi.waitFor(() => expect(surface.hasInFlightWork()).toBe(false));
  expect(onCreated).not.toHaveBeenCalled();
  surface.handleInput(input('summary', 'Must not replace the pending request'));
  surface.handleAction('calendar-create-save');
  await vi.waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
  expect(create.mock.calls[1]?.[0]).toEqual(create.mock.calls[0]?.[0]);
  expect(create.mock.calls[1]?.[0].summary).toBe('Planning session'); expect(surface.isOpen()).toBe(false);
  expect(create.mock.calls[1]?.[0]).toMatchObject({ guests: [{ email: 'ada@example.com' }], send_invitations: true });
});

it('keeps the reviewed guest list when calendars or invitation permissions change and refuses unadded recipients', async () => {
  let allowed = true;
  const destinations = async (): Promise<CalendarEventDestinations> => ({ destinations: [
    { ...calendars.destinations[0]!, can_invite: allowed ? true : undefined },
    { slug: 'local', calendar_id: 'local', provider: 'local', name: 'On this server', incarnation: 'local-1' },
  ], unavailable: [] });
  const create = vi.fn(async (request: CalendarEventCreateRequest) => result(request));
  const { surface } = setup({ create, destinations }); surface.open();
  await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  surface.handleInput(input('summary', 'Meeting'));
  surface.handleInput(input('guestQuery', 'ada@example.com, bob@example.com')); surface.handleAction('calendar-create-guest-add');
  expect(surface.render()).toContain('Enter one email address for each guest.');
  surface.handleInput(input('guestQuery', 'Ada@Example.com'));
  surface.handleAction('calendar-create-save'); await Promise.resolve();
  expect(create).not.toHaveBeenCalled(); expect(surface.render()).toContain('Add the guest or clear the search');
  surface.handleAction('calendar-create-guest-add');
  surface.handleInput(input('guestQuery', 'ada@example.com')); surface.handleAction('calendar-create-guest-add');
  expect(surface.render()).toContain('already on the list');
  surface.handleInput(input('guestQuery', ''));
  surface.handleInput(input('destination', JSON.stringify(['local', 'local'])), true);
  surface.handleAction('calendar-create-save'); await Promise.resolve();
  expect(create).not.toHaveBeenCalled(); expect(surface.render()).toContain('ada@example.com');
  expect(surface.render()).toContain('Choose a calendar that can send invitations');
  surface.handleInput(input('destination', JSON.stringify(['work', 'primary'])), true);
  allowed = false; surface.handleAction('calendar-create-reload');
  await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  surface.handleAction('calendar-create-save'); await Promise.resolve(); expect(create).not.toHaveBeenCalled();
  allowed = true; surface.handleAction('calendar-create-reload');
  await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  surface.handleAction('calendar-create-save');
  await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  expect(create.mock.calls[0]?.[0]).toMatchObject({ slug: 'work', guests: [{ email: 'ada@example.com' }], send_invitations: true });
});

it('ignores contact matches from an older query or a discarded form', async () => {
  const resolves: Array<(guests: Array<{ email: string; display_name?: string }>) => void> = [];
  const search = vi.fn(() => new Promise<Array<{ email: string; display_name?: string }>>(done => { resolves.push(done); }));
  const { surface } = setup({}, search); surface.open();
  await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  surface.handleInput(input('guestQuery', 'Ada')); await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(1));
  surface.handleInput(input('guestQuery', 'Grace')); await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(2));
  resolves[0]!([{ email: 'ada@example.com', display_name: 'Ada' }]); await Promise.resolve();
  expect(surface.render()).not.toContain('Add Ada ·');
  resolves[1]!([{ email: 'grace@example.com', display_name: 'Grace' }]);
  await vi.waitFor(() => expect(surface.render()).toContain('Add Grace ·'));
  surface.handleAction('calendar-create-guest-pick-grace%40example.com');
  expect(surface.render()).toContain('Remove Grace');
  surface.handleInput(input('guestQuery', 'Old query')); await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(3));
  surface.handleAction('calendar-create-guest-remove-grace%40example.com');
  await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(4));
  resolves[2]!([{ email: 'superseded@example.com' }]); await Promise.resolve();
  expect(surface.render()).not.toContain('superseded@example.com');
  surface.handleAction('calendar-create-cancel'); surface.handleAction('calendar-create-discard');
  surface.open(); resolves[3]!([{ email: 'old@example.com' }]); await Promise.resolve();
  expect(surface.render()).not.toContain('old@example.com');
});

// The live pass of 2026-11-08 (D-188): opened while the server was paused, the form said "The
// server is paused" AND "No writable calendars are available. Check your connections", which
// sent the owner to connections that were fine. The second is said only of a list that loaded.
it('says why the calendar list did not load, and claims no empty list it never saw', async () => {
  let refuse = true;
  const { surface } = setup({ destinations: async () => {
    if (refuse) throw Object.assign(new Error('The server is paused. Resume it, then try this again.'), { code: 'server_paused' });
    return { destinations: [], unavailable: [] };
  } });
  surface.open();
  await vi.waitFor(() => expect(surface.render()).toContain('The server is paused. Resume it, then try this again.'));
  expect(surface.render()).not.toContain('No writable calendars');
  refuse = false;
  surface.handleAction('calendar-create-reload');
  await vi.waitFor(() => expect(surface.render()).toContain('No writable calendars are available'));
  expect(surface.render()).not.toContain('The server is paused');
});

it('requires an explicit destination when the selected calendar is unavailable', async () => {
  const create = vi.fn(async (request: CalendarEventCreateRequest) => result(request));
  const { surface } = setup({ create, destinations: async () => ({ destinations: [{ slug: 'local', calendar_id: 'local',
    provider: 'local', name: 'On this server', incarnation: 'local-1' }], unavailable: [{ slug: 'work', reason: 'Needs attention' }] }) });
  surface.open();
  await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  surface.handleInput(input('summary', 'Keep this on work'));
  surface.handleAction('calendar-create-save'); await Promise.resolve();
  expect(create).not.toHaveBeenCalled(); expect(surface.render()).toContain('Choose a writable calendar.');
  surface.handleInput(input('destination', JSON.stringify(['local', 'local'])), true);
  surface.handleAction('calendar-create-save');
  await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  expect(create.mock.calls[0]?.[0].slug).toBe('local');
});

it('lets an input method confirm text without adding a guest or submitting the event', async () => {
  const create = vi.fn(async (request: CalendarEventCreateRequest) => result(request));
  const { surface } = setup({ create }); surface.open();
  await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  const target = input('guestQuery', 'ada@example.com'); surface.handleInput(target);
  const preventDefault = vi.fn();
  surface.handleKeyDown({ key: 'Enter', isComposing: true, keyCode: 229, target, preventDefault } as unknown as KeyboardEvent);
  expect(preventDefault).not.toHaveBeenCalled();
  expect(surface.render()).not.toContain('Remove ada@example.com');
  expect(create).not.toHaveBeenCalled();
  surface.handleKeyDown({ key: 'Enter', isComposing: false, keyCode: 229, target, preventDefault } as unknown as KeyboardEvent);
  expect(preventDefault).not.toHaveBeenCalled();
  surface.handleKeyDown({ key: 'Enter', isComposing: false, keyCode: 13, target, preventDefault } as unknown as KeyboardEvent);
  expect(surface.render()).toContain('Remove ada@example.com'); expect(create).not.toHaveBeenCalled();
});

it('releases an approved leave with its recovery copy intact and retires a late destination read', async () => {
  const recovery = recoveryStore(); let resolve!: (value: CalendarEventDestinations) => void;
  const { surface, onCreated } = setup({ destinations: () => new Promise(done => { resolve = done; }) }, undefined, { recovery });
  surface.open(); surface.handleInput(input('summary', 'Keep this source detour draft'));
  const resume = vi.fn(); expect(surface.beforeLeave(resume)).toBe(false);
  expect(surface.releaseAfterLeave()).toBe(true); expect(surface.isOpen()).toBe(false);
  expect(recovery.list()[0]?.values.draft.summary).toBe('Keep this source detour draft');
  resolve(calendars); await Promise.resolve(); await Promise.resolve();
  expect(surface.isOpen()).toBe(false); expect(resume).not.toHaveBeenCalled(); expect(onCreated).not.toHaveBeenCalled(); surface.dispose();
});

it('does not release a calendar create that is still being submitted', async () => {
  let finish!: (value: CalendarEventCreateResult) => void;
  const create = vi.fn<(request: CalendarEventCreateRequest) => Promise<CalendarEventCreateResult>>(() => new Promise(done => { finish = done; }));
  const { surface } = setup({ create });
  surface.open(); await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  surface.handleInput(input('summary', 'Still submitting')); surface.handleAction('calendar-create-save');
  expect(create).toHaveBeenCalledTimes(1); expect(surface.releaseAfterLeave()).toBe(false); expect(surface.isOpen()).toBe(true);
  finish(result(create.mock.calls[0]![0])); await vi.waitFor(() => expect(surface.isOpen()).toBe(false)); surface.dispose();
});

it('keeps the latest draft before following the first destination and prevents writes while choosing how to leave', async () => {
  const recovery = recoveryStore(), create = vi.fn(async (request: CalendarEventCreateRequest) => result(request));
  const { surface } = setup({ create }, undefined, { recovery }); surface.open();
  await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  for (const [key, value] of Object.entries({ summary: 'Keep for later', description: '\nLatest notes\n', location: 'Room 2',
    start: '2026-11-01T01:30', end: '2026-11-01T03:00', startChoice: String(Date.parse('2026-11-01T09:30Z')), guestQuery: 'ada@example.test' })) surface.handleInput(input(key, value));
  surface.handleAction('calendar-create-guest-add'); surface.handleInput(input('guestQuery', 'Unadded guest'));
  const resume = vi.fn(), replacement = vi.fn(); surface.beforeLeave(resume); surface.beforeLeave(replacement);
  surface.handleInput(input('summary', 'Must not replace it')); surface.handleAction('calendar-create-save');
  const saved = vi.spyOn(recovery, 'save').mockReturnValue(false);
  surface.handleAction('calendar-create-later'); expect(surface.isOpen()).toBe(true); expect(resume).not.toHaveBeenCalled();
  expect(surface.render()).toContain('could not be confirmed'); saved.mockRestore();
  surface.handleAction('calendar-create-later');
  expect(resume).toHaveBeenCalledOnce(); expect(replacement).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
  expect(surface.isOpen()).toBe(false); expect(surface.render()).toContain('Unfinished calendar events');
  const row = recovery.list()[0]!;
  expect(row.values.draft).toMatchObject({ summary: 'Keep for later', description: '\nLatest notes\n', location: 'Room 2',
    destination: JSON.stringify(['work', 'primary']), startChoice: String(Date.parse('2026-11-01T09:30Z')),
    guests: [{ email: 'ada@example.test' }], guestQuery: 'Unadded guest' });
  surface.resumeDraft(row.id); await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  surface.flush(); expect(recovery.list()[0]!.values).toEqual(row.values); surface.dispose();
});

it('keeps an uncertain creation unchanged and checks only its original request after resuming', async () => {
  const recovery = recoveryStore();
  const create = vi.fn<(request: CalendarEventCreateRequest) => Promise<CalendarEventCreateResult>>()
    .mockRejectedValueOnce({ code: 'timeout' }).mockImplementation(async request => result(request));
  const { surface } = setup({ create }, undefined, { recovery }); surface.open();
  await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  surface.handleInput(input('summary', 'Uncertain event')); surface.handleInput(input('guestQuery', 'ada@example.test'));
  surface.handleAction('calendar-create-guest-add'); surface.handleAction('calendar-create-save');
  await vi.waitFor(() => expect(surface.hasInFlightWork()).toBe(false));
  const before = recovery.list()[0]!, resume = vi.fn(); expect(before.status).toBe('unknown');
  surface.beforeLeave(resume); surface.handleAction('calendar-create-later');
  expect(resume).toHaveBeenCalledOnce(); expect(recovery.list()).toEqual([before]); expect(create).toHaveBeenCalledOnce();
  surface.resumeDraft(before.id); expect(create).toHaveBeenCalledOnce();
  surface.handleAction('calendar-create-save'); await vi.waitFor(() => expect(surface.isOpen()).toBe(false));
  expect(create.mock.calls[1]![0]).toEqual(create.mock.calls[0]![0]); expect(recovery.list()).toEqual([]); surface.dispose();
});

it('offers no keep-for-later action without recovery and leaves an untouched form without a prompt', async () => {
  const { surface } = setup(); surface.open();
  await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  expect(surface.beforeLeave(vi.fn())).toBe(true); surface.open();
  await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  surface.handleInput(input('summary', 'Unsaved draft')); const resume = vi.fn(); surface.beforeLeave(resume);
  expect(surface.render()).not.toContain('Keep draft for later'); surface.handleAction('calendar-create-later');
  expect(surface.isOpen()).toBe(true); expect(resume).not.toHaveBeenCalled();
  surface.handleAction('calendar-create-discard'); expect(resume).toHaveBeenCalledOnce(); expect(surface.isOpen()).toBe(false); surface.dispose();
});

const repeating = async (calendar: Partial<CalendarEventDestination>, create = vi.fn(async (request: CalendarEventCreateRequest): Promise<CalendarEventCreateResult> => ({ slug: request.slug,
  series: { source_id: 'series-1', calendar_id: request.calendar_id, incarnation: request.expected_incarnation, creation_id: request.creation_id, start_at: request.start_at, is_all_day: request.is_all_day } })),
recovery = recoveryStore()) => {
  const list = vi.fn(async (): Promise<CalendarEventDestinations> => ({ destinations: [{ ...calendars.destinations[0]!, ...calendar }], unavailable: [] }));
  const onSeriesCreated = vi.fn(), { surface } = setup({ create, destinations: list }, undefined, { recovery, onSeriesCreated });
  const loaded = () => vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  const offered = () => [...(/<select[^>]*="repeat"[^>]*>(.*?)<\/select>/u.exec(surface.render())?.[1] ?? '').matchAll(/<option value="[^"]*"( selected)?>([^<]*)/gu)]
    .map(([, selected, label]) => selected ? `[${label}]` : label);
  const preview = () => surface.render().split('data-calendar-series-preview')[1]?.split('</div>')[0]?.replace(/<[^>]+>/gu, ' ') ?? '';
  const set = (fields: Record<string, string>) => { for (const [key, value] of Object.entries(fields)) surface.handleInput(input(key, value)); };
  surface.open(); await loaded();
  return { surface, create, recovery, list, loaded, onSeriesCreated, offered, preview, set };
};
const monthly = { can_repeat_weekly: true, can_repeat_monthly: true } as const;

it('repeats every month on the day chosen, which follows the start', async () => {
  const f = await repeating({ ...monthly, provider: 'local' });
  f.set({ summary: 'Budget meeting', start: '2026-11-16T09:00', end: '2026-11-16T10:00' });
  expect(f.offered()).toEqual(['[Does not repeat]', 'Every week on Monday', 'Every month on the 16th', 'Every month on the third Monday']);
  expect(f.surface.render()).toContain('One-off event');
  f.set({ repeat: 'weekday', repeatUntil: '2027-04-30' });
  expect(f.surface.render()).toContain('Repeating event');
  // The clocks change on 14 March, and the meeting stays at 9.
  expect(f.preview()).toMatch(/6 occurrences · America\/Los_Angeles.*Mon, Nov 16 · 9:00.*Mon, Dec 21 · 9:00.*Mon, Jan 18 · 9:00/u);
  f.set({ start: '2026-11-18T09:00', end: '2026-11-18T10:00' });
  expect(f.offered()).toEqual(['Does not repeat', 'Every week on Wednesday', 'Every month on the 18th', '[Every month on the third Wednesday]']);
  expect(f.preview()).toMatch(/6 occurrences.*Wed, Nov 18 · 9:00.*Wed, Dec 16 · 9:00.*Wed, Jan 20 · 9:00/u);
  // Another choice ends when the last one did.
  f.set({ repeat: 'date' });
  expect(f.preview()).toMatch(/6 occurrences.*Wed, Nov 18 .*Fri, Dec 18 .*Mon, Jan 18 /u);
  f.set({ repeat: 'weekday' });
  f.surface.handleAction('calendar-create-save'); await vi.waitFor(() => expect(f.onSeriesCreated).toHaveBeenCalledOnce());
  expect(f.create.mock.calls[0]![0]).toMatchObject({ start_at: Date.parse('2026-11-18T17:00Z'), repeat: { frequency: 'monthly', on: [{ nth: 3, weekday: 'wed' }], until_date: '2027-04-30' } });
  f.surface.dispose();
});

it('previews a monthly event on a Google calendar, which needs no end, and says what is wrong with one', async () => {
  const f = await repeating(monthly);
  f.set({ summary: 'Close the month', start: '2027-01-31T17:00', end: '2027-01-31T18:00', repeat: 'last_day' });
  expect(f.preview()).toMatch(/First dates in America\/Los_Angeles.*Sun, Jan 31 · 5:00.*Sun, Feb 28 · 5:00.*Wed, Mar 31 · 5:00/u);
  f.set({ repeatUntil: '2027-01-01' });
  expect(f.preview()).toContain('The repeat end date must be on or after the first event.');
  f.surface.handleAction('calendar-create-save');
  expect(f.surface.render()).toContain('role="alert">The repeat end date must be on or after the first event.');
  expect(f.create).not.toHaveBeenCalled();
  f.set({ repeatUntil: '' }); f.surface.handleAction('calendar-create-save');
  await vi.waitFor(() => expect(f.create).toHaveBeenCalledOnce());
  expect(f.create.mock.calls[0]![0].repeat).toEqual({ frequency: 'monthly', on: [{ day: -1 }] });
  f.surface.dispose();
});

it('offers what the calendar can do: weeks alone on an older server, and only to stop where it cannot repeat', async () => {
  const f = await repeating({ can_repeat_weekly: true });
  f.set({ summary: 'Stand-up', start: '2026-11-16T09:00', end: '2026-11-16T09:15' });
  expect(f.offered()).toEqual(['[Does not repeat]', 'Every week on Monday']);
  f.set({ repeat: 'weekly' });
  f.list.mockResolvedValue(calendars);
  f.surface.handleAction('calendar-create-reload'); await f.loaded();
  expect(f.offered()).toEqual(['Does not repeat', '[Every week on Monday]']);
  f.surface.handleAction('calendar-create-save');
  expect(f.surface.render()).toContain('role="alert">Choose a calendar that supports this repeat');
  f.set({ repeat: 'none' });
  expect(f.offered()).toEqual([]);
  expect(f.create).not.toHaveBeenCalled();
  f.surface.dispose();
});

it('checks the same monthly save after the page was reloaded, on the day its start gave it', async () => {
  const create = vi.fn<(request: CalendarEventCreateRequest) => Promise<CalendarEventCreateResult>>().mockRejectedValue({ code: 'timeout' });
  const f = await repeating(monthly, create);
  // Chosen on the last day of October, and moved to a day that is none.
  f.set({ summary: 'Close the month', repeat: 'last_day', start: '2026-11-16T09:00', end: '2026-11-16T10:00' });
  f.surface.handleAction('calendar-create-save'); await vi.waitFor(() => expect(f.surface.hasInFlightWork()).toBe(false));
  expect(create.mock.calls[0]![0].repeat).toEqual({ frequency: 'monthly', on: [{ day: 16 }] });
  const kept = f.recovery.list()[0]!;
  expect([kept.status, kept.values.request]).toEqual(['unknown', create.mock.calls[0]![0]]);
  f.surface.dispose();
  const again = await repeating(monthly, create, f.recovery);
  again.surface.handleAction('calendar-create-cancel');
  again.surface.resumeDraft(kept.id);
  expect(again.offered()).toEqual(['Does not repeat', '[Every month on the 16th]']);
  again.surface.handleAction('calendar-create-save'); await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  expect(create.mock.calls[1]![0]).toEqual(create.mock.calls[0]![0]);
  again.surface.dispose();
});

it('2026-12-24: saves an alert with the event, one of the owner’s own or none, and nothing while the usual one stands', async () => {
  const local: CalendarEventDestinations = { usual_alert_minutes: 15, unavailable: [], destinations: [
    { slug: 'local', calendar_id: 'local', name: 'On this server', provider: 'local', incarnation: 'local-1' },
    { slug: 'work', calendar_id: 'primary', name: 'Work', provider: 'gcal', incarnation: 'calendar-1', can_invite: true },
    { slug: 'home', calendar_id: 'home', name: 'Home', provider: 'caldav', incarnation: 'home-1' }] };
  const create = vi.fn(async (request: CalendarEventCreateRequest) => result(request)), recovery = recoveryStore();
  const options = (html: string) => [.../<select[^>]*"alert"[^>]*>(.*?)<\/select>/s.exec(html)![1]!.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)/g)]
    .map(([, value, selected, label]) => `${selected ? '> ' : ''}${value}: ${label}`);
  const form = async (listed = local) => {
    const { surface } = setup({ destinations: async () => listed, create }, undefined, { recovery, context: () => ({ day: '2026-10-31', zone: 'America/Los_Angeles', preferredSlug: 'local' }) });
    surface.open(); await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
    surface.handleInput(input('summary', 'Dentist')); return surface;
  };
  const sent = async (surface: Awaited<ReturnType<typeof form>>) => {
    create.mockClear(); surface.handleAction('calendar-create-save'); await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(surface.isOpen()).toBe(false)); return create.mock.calls[0]![0];
  };
  let surface = await form();
  expect(options(surface.render())).toHaveLength(11); expect(options(surface.render())[4]).toBe('> : 15 minutes before (your usual)');
  expect(await sent(surface)).not.toHaveProperty('alert_minutes');
  for (const [choice, minutes] of [['60', 60], ['0', 0], ['none', null]] as const) {
    surface = await form(); surface.handleInput(input('alert', choice));
    expect((await sent(surface)).alert_minutes).toBe(minutes);
  }
  // Back to the usual one, and no copy of the form says otherwise.
  surface = await form(); surface.handleInput(input('alert', '60')); surface.handleInput(input('alert', ''));
  expect(await sent(surface)).not.toHaveProperty('alert_minutes');

  // A connected calendar sends its own; one without a default has none.
  surface = await form(); surface.handleInput(input('alert', '30'));
  surface.handleInput(input('destination', JSON.stringify(['work', 'primary'])), true);
  expect(options(surface.render()).slice(0, 2)).toEqual([': Your calendar’s default', 'none: None']);
  expect(options(surface.render())).toContain('> 30: 30 minutes before');
  expect(surface.render()).toContain('Your calendar sends this alert. Recued also alerts you 15 minutes before.');
  surface.handleInput(input('destination', JSON.stringify(['home', 'home'])), true);
  expect(options(surface.render()).slice(0, 2)).toEqual([': None', '0: At the start']);

  // An hour before a time says nothing of a day; none says the same of both.
  const allDay = (checked: boolean) => surface.handleInput({ getAttribute: (key: string) => key === CALENDAR_CREATE_FIELD ? 'allDay' : null, checked } as unknown as HTMLElement, true);
  allDay(true); expect(options(surface.render()).slice(0, 2)).toEqual(['> : None', '360: The day before at 18:00']);
  surface.handleInput(input('alert', '360')); allDay(false); expect(options(surface.render())[0]).toBe('> : None');
  surface.handleInput(input('alert', 'none')); allDay(true); expect(options(surface.render())[0]).toBe('> none: None');
  surface.flush(); expect(recovery.list()[0]!.values.draft.alert).toBe('none'); surface.dispose();

  // A server that says nothing of alerts is offered none.
  surface = await form({ ...local, usual_alert_minutes: undefined }); expect(surface.render()).not.toContain('>Alert<');
});

it('2026-12-24: after a save was refused, the alert is kept, and one changed then is sent', async () => {
  const create = vi.fn(async (_request: CalendarEventCreateRequest): Promise<CalendarEventCreateResult> => { throw { code: 'forbidden', message: 'Not now' }; });
  const { surface } = setup({ destinations: async () => ({ ...calendars, usual_alert_minutes: 15 }), create });
  surface.open(); await vi.waitFor(() => expect(surface.render()).not.toContain('Loading writable calendars'));
  surface.handleInput(input('summary', 'Dentist')); surface.handleInput(input('alert', '60'));
  const save = async (times: number) => { surface.handleAction('calendar-create-save'); await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(times));
    await vi.waitFor(() => expect(surface.render()).not.toContain('Saving')); return create.mock.calls[times - 1]![0]; };
  const first = await save(1);
  expect(await save(2)).toEqual(first);
  surface.handleInput(input('alert', '5'));
  expect(await save(3)).toEqual({ ...first, alert_minutes: 5 });
});

it('2026-12-24: keeps the alert through a reload and checks the same save', async () => {
  const listed = { ...calendars, usual_alert_minutes: 15 }, recovery = recoveryStore(); let lost = true;
  const create = vi.fn(async (request: CalendarEventCreateRequest) => { if (lost) throw { code: 'timeout', message: 'Reply lost' }; return result(request); });
  const first = setup({ destinations: async () => listed, create }, undefined, { recovery }).surface;
  first.open(); await vi.waitFor(() => expect(first.render()).not.toContain('Loading writable calendars'));
  first.handleInput(input('summary', 'Dentist')); first.handleInput(input('alert', '60')); first.handleAction('calendar-create-save');
  await vi.waitFor(() => expect(first.render()).toContain('Check save'));
  first.handleInput(input('alert', '5')); first.dispose(); lost = false;
  const next = setup({ destinations: async () => listed, create }, undefined, { recovery }).surface;
  next.handleAction('calendar-create-recovery-resume', recoveryTarget(recovery.list()[0]!.id)); next.handleAction('calendar-create-save');
  await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  expect(create.mock.calls[1]![0]).toEqual(create.mock.calls[0]![0]); expect(create.mock.calls[0]![0].alert_minutes).toBe(60);
});
