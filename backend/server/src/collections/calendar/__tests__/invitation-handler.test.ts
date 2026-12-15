import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CalendarAdapterError, type CanonicalEvent, type CalendarEventRespondRequest, type CalendarInvitationResponse } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createBlobStore } from '../../../storage/blob-store.js';
import { createInstanceStore } from '../../instance-store.js';
import { createCalendarCollection, type CalendarCollection } from '../calendar-collection.js';
import { createLocalCalendarProvider, LOCAL_CALENDAR_CAPS } from '../local-provider.js';
import type { CalendarProvider, ProviderEventPayload } from '../provider.js';
import { CALENDAR_EVENT_PAUSED, getOwnerCalendarEvent, respondToCalendarEvent } from '../invitation-handler.js';
import { createCollectionRegistry } from '../../registry.js';
import { makeCollectionHandlers } from '../../collection-handler.js';
import type { WsClient } from '../../../ws-server.js';

const NOW = Date.parse('2026-10-28T16:00:00Z');
const ref = { slug: 'work', source_id: 'invitation' };
let db: Database.Database;
let dir: string;
let collection: CalendarCollection;
let provider: CalendarProvider;
let instances: ReturnType<typeof createInstanceStore>;
let remote: ProviderEventPayload;
let notificationSupported: boolean;
let declineWithoutReply: boolean;
let timeProposalSupported: boolean;
const deps = () => ({ instances, getCollection: (slug: string) => slug === ref.slug ? collection : undefined, now: () => NOW });
const updateInstance = (patch: Partial<Parameters<typeof instances.upsert>[0]>) =>
  instances.upsert({ ...instances.get('calendar', ref.slug)!, ...patch, platform: 'calendar', slug: ref.slug });
const request = async (response: CalendarInvitationResponse = 'accepted') => {
  const view = await getOwnerCalendarEvent(deps(), ref);
  return { ...ref, response, expected_version: view.resource_version, expected_incarnation: view.incarnation! } satisfies CalendarEventRespondRequest;
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'calendar-rsvp-'));
  db = new Database(':memory:');
  instances = createInstanceStore({ db });
  instances.upsert({ platform: 'calendar', slug: ref.slug, adapter_type: 'gcal', config: {},
    caps: { ...LOCAL_CALENDAR_CAPS, rsvp: 'yes' }, auth_state: 'healthy', last_synced_at: NOW });
  const event: CanonicalEvent = {
    source_id: ref.source_id, ical_uid: 'meeting@example.com', calendar_id: 'primary',
    summary: 'Planning', description: 'Agenda', start_at: NOW, end_at: NOW + 3_600_000,
    timezone: 'America/Los_Angeles', is_all_day: false, status: 'confirmed', created_at: NOW, updated_at: NOW,
    organizer: { email: 'host@example.com', display_name: 'Host' },
    attendees: [{ email: 'me@example.com', is_self: true, response_status: 'needs_action' }],
  };
  remote = { event, etag: 'e1', description_bytes: 6 }; notificationSupported = true; declineWithoutReply = false;
  timeProposalSupported = false;
  provider = {
    ...createLocalCalendarProvider({ slug: ref.slug, now: () => NOW, readEvent: () => null }), kind: 'gcal', accountEmail: 'me@example.com',
    readInvitation: vi.fn(async () => ({ payload: structuredClone(remote), notification_supported: notificationSupported,
      decline_without_reply: declineWithoutReply, ...(timeProposalSupported ? { time_proposal_supported: true as const } : {}) })),
    rsvpEvent: vi.fn(async input => {
      input.before_send?.();
      remote = { ...remote, etag: 'e2', event: { ...remote.event, updated_at: NOW + 1,
        attendees: [{ email: 'me@example.com', is_self: true, response_status: input.response }] } };
      return structuredClone(remote);
    }),
  };
  collection = createCalendarCollection({ db, slug: ref.slug, provider, bus: createWarehouseEventBus(),
    blobs: createBlobStore(join(dir, 'blobs')),
    gate: createStorageGate({ quota: 1024 * 1024, reservePct: 10, surface: 'collection:calendar:work' }),
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 1024 * 1024,
      expansion_past_days: 30, expansion_future_days: 90 }),
  });
  await collection.applyVerifiedUpsert(remote);
});
afterEach(async () => { await collection?.close(); db?.close(); rmSync(dir, { recursive: true, force: true }); });

it('requires a fresh Outlook proposal capability and confirms the handoff independently of the RSVP read', async () => {
  asOutlook();
  remote.event.attendees = [{ email: 'me@example.com', is_self: true, response_status: 'tentative' }];
  const submit = vi.fn<NonNullable<CalendarProvider['proposeEventTime']>>(async args => {
    args.before_send();
    vi.mocked(provider.readInvitation!).mockRejectedValueOnce(new CalendarAdapterError('io_error', 'Refresh unavailable'));
  });
  provider.proposeEventTime = submit;
  const view = await getOwnerCalendarEvent(deps(), ref);
  const input = {
    ...ref, response: 'propose_time', expected_version: view.resource_version, expected_incarnation: view.incarnation!,
    proposal: { start_at: NOW + 86_400_000, end_at: NOW + 90_000_000, note: ' Could we meet tomorrow? ' },
  } satisfies CalendarEventRespondRequest;
  expect(view.invitation).not.toHaveProperty('can_propose_time');
  await expect(respondToCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'forbidden' });

  timeProposalSupported = true;
  expect((await getOwnerCalendarEvent(deps(), ref)).invitation?.can_propose_time).toBe(true);
  await expect(respondToCalendarEvent(deps(), { ...input, proposal: { ...input.proposal, end_at: input.proposal.end_at + 1 } }))
    .rejects.toMatchObject({ code: 'invalid_args' });
  remote.etag = 'organizer-updated';
  await expect(respondToCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(submit).not.toHaveBeenCalled();

  const fresh = await getOwnerCalendarEvent(deps(), ref);
  const result = await respondToCalendarEvent(deps(), { ...input, expected_version: fresh.resource_version });
  expect(result).toMatchObject({ removed: false, proposal_submitted: true,
    snapshot: { event: { start_at: NOW, end_at: NOW + 3_600_000 }, refresh_error: expect.any(String) } });
  expect(submit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    calendar_id: 'primary', source_id: ref.source_id, expected_etag: 'organizer-updated',
    proposal: { ...input.proposal, note: 'Could we meet tomorrow?' },
  }));
  expect(provider.rsvpEvent).not.toHaveBeenCalled();
});

it('reads the live invitation and responds as the connected attendee without sending the same response twice', async () => {
  const input = await request();
  const result = await respondToCalendarEvent(deps(), input);
  expect(result).toMatchObject({ removed: false, snapshot: { provider_verified: true, editable: false, invitation: {
    organizer: { email: 'host@example.com' }, attendee_email: 'me@example.com', response: 'accepted', can_respond: true, scope: 'event',
  } } });
  expect(provider.rsvpEvent).toHaveBeenCalledWith(expect.objectContaining({
    source_id: ref.source_id, calendar_id: 'primary', self_email: 'me@example.com', response: 'accepted', expected_etag: 'e1',
  }));
  expect(collection.table.get(ref.source_id)?.event.attendees?.[0].response_status).toBe('accepted');
  await respondToCalendarEvent(deps(), await request());
  expect(provider.rsvpEvent).toHaveBeenCalledTimes(1);
});

it('keeps the saved event readable when its provider is unavailable without certifying a cached response', async () => {
  vi.mocked(provider.readInvitation!).mockRejectedValueOnce(new CalendarAdapterError('io_error', 'Calendar offline'));
  const cached = await getOwnerCalendarEvent(deps(), ref);
  expect(cached.event).toMatchObject({ summary: 'Planning', start_at: NOW });
  expect(cached).toMatchObject({ invitation: { can_respond: false, response: 'needs_action' },
    refresh_error: 'The calendar could not be refreshed. Showing the last synced details.' });
  expect(cached.provider_verified).toBeUndefined();
  const fresh = await getOwnerCalendarEvent(deps(), ref);
  expect(fresh.provider_verified).toBe(true);
  expect(fresh.invitation?.can_respond).toBe(true);
  expect(provider.rsvpEvent).not.toHaveBeenCalled();
});

// D-188 — the emergency stop: nothing reaches the calendar, yet the owner still sees the event.
it('shows the event as last synced, read-only, while the server is paused, and reads no calendar', async () => {
  let paused = true;
  const view = await getOwnerCalendarEvent({ ...deps(), isPaused: () => paused }, ref);
  expect(view.event).toMatchObject({ summary: 'Planning', start_at: NOW });
  expect(view).toMatchObject({ editable: false, editable_fields: [], read_only_reason: CALENDAR_EVENT_PAUSED.edit,
    refresh_error: CALENDAR_EVENT_PAUSED.refresh,
    invitation: { can_respond: false, response: 'needs_action', unavailable_reason: CALENDAR_EVENT_PAUSED.respond } });
  expect(view.provider_verified).toBeUndefined();
  expect(provider.readInvitation).not.toHaveBeenCalled();
  paused = false;
  expect((await getOwnerCalendarEvent({ ...deps(), isPaused: () => paused }, ref)).provider_verified).toBe(true);
});

it('hands the owner\'s pause to an opened event through the collection rpc', async () => {
  const registry = createCollectionRegistry(); registry.register(collection);
  let paused = true;
  const slice = makeCollectionHandlers({ registry, calendarEnroll: { instances } as never, isServerPaused: () => paused })!;
  const owner: WsClient = { ws: null, realm: 'test', instance_id: 'owner', client_kind: 'webclient', display_name: 'owner', connected_at: 0 };
  expect(await slice.handlers['collection.calendar.event.get'](ref, owner)).toMatchObject({ refresh_error: CALENDAR_EVENT_PAUSED.refresh });
  expect(provider.readInvitation).not.toHaveBeenCalled();
  paused = false;
  expect((await slice.handlers['collection.calendar.event.get'](ref, owner)).provider_verified).toBe(true);
});

it('pages saved replies by the connected guest and keeps the current local all-day invitation', async () => {
  const now = Date.parse('2026-10-29T03:00:00Z');
  const start = Date.parse('2026-10-30T16:00:00Z');
  const put = (source_id: string, patch: Partial<CanonicalEvent> = {}) => collection.applyVerifiedUpsert({
    ...remote, event: { ...remote.event, source_id, summary: source_id, start_at: start, end_at: start + 60_000, ...patch },
  });
  // At 8 pm in Los Angeles on Oct 28, the all-day event has not ended.
  await put('school-day', { is_all_day: true, start_at: Date.parse('2026-10-28T00:00:00Z'), end_at: Date.parse('2026-10-29T00:00:00Z') });
  for (let n = 0; n < 50; n += 1) await put(`pending-${n}`);
  await put('other-guest', { attendees: [{ email: 'shared@example.com', is_self: true, response_status: 'needs_action' }] });
  await put('already-accepted', { attendees: [
    { email: 'ME@example.com', response_status: 'accepted' }, { email: 'other@example.com', response_status: 'needs_action' },
  ] });
  await put('organizer-copy', { organizer: { email: 'me@example.com' } });
  await put('cancelled', { status: 'cancelled' });
  instances.upsert({ platform: 'calendar', slug: 'offline-outlook', adapter_type: 'graph', config: {},
    caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: null });
  const registry = createCollectionRegistry(); registry.register(collection);
  const { handlers } = makeCollectionHandlers({ registry, calendarEnroll: { instances } as never, now: () => now })!;
  const owner = { instance_id: 'owner', client_kind: 'webclient' } as WsClient;
  const list = handlers['collection.calendar.event.needs_reply'];
  const time_zone = 'America/Los_Angeles';
  await expect(list({ time_zone }, { ...owner, instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
  const page = await list({ time_zone }, owner);
  expect(page.items).toHaveLength(50);
  expect(page.items[0]?.title).toBe('school-day');
  expect(page.sources).toContainEqual({ slug: 'offline-outlook', state: 'unavailable' });
  expect(page.next).toBeDefined();
  const final = await list({ time_zone, after: page.next! }, owner);
  expect(final.items).toHaveLength(1);
  expect(final.next).toBeUndefined();
  expect(new Set([...page.items, ...final.items].map(item => item.title))).toEqual(
    new Set(['school-day', ...Array.from({ length: 50 }, (_, n) => `pending-${n}`)]),
  );
  expect(provider.readInvitation).not.toHaveBeenCalled();
});

it('rejects stale views and refreshes changed provider details before any response', async () => {
  const input = await request();
  await expect(respondToCalendarEvent(deps(), { ...input, expected_incarnation: 'retired' })).rejects.toMatchObject({ code: 'resource_changed' });
  await expect(respondToCalendarEvent(deps(), { ...input, expected_version: 'old' })).rejects.toMatchObject({ code: 'resource_changed' });
  remote.event.summary = 'Changed by organizer'; remote.etag = 'changed';
  await expect(respondToCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(collection.table.get(ref.source_id)?.event.summary).toBe('Changed by organizer');
  expect(provider.rsvpEvent).not.toHaveBeenCalled();
});

it('enforces calendar capabilities and native-write policy on direct owner requests', async () => {
  const input = await request();
  for (const patch of [
    { caps: { ...LOCAL_CALENDAR_CAPS, rsvp: 'no' as const } },
    { caps: { ...LOCAL_CALENDAR_CAPS, rsvp: 'yes' as const }, auth_state: 'expired' as const },
    { auth_state: 'healthy' as const, config: { native_write_enabled: false } },
  ]) {
    updateInstance(patch);
    expect((await getOwnerCalendarEvent(deps(), ref)).invitation?.can_respond).toBe(false);
    await expect(respondToCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'forbidden' });
  }
  expect(provider.rsvpEvent).not.toHaveBeenCalled();
});

it('refuses local calendars and unverified scheduling providers even when they advertise RSVP', async () => {
  const input = await request();
  for (const kind of ['local', 'caldav'] as const) {
    Object.defineProperty(provider, 'kind', { value: kind, configurable: true });
    updateInstance({ adapter_type: kind });
    const view = await getOwnerCalendarEvent(deps(), ref);
    expect(view.invitation?.can_respond).not.toBe(true);
    await expect(respondToCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'forbidden' });
  }
  expect(provider.rsvpEvent).not.toHaveBeenCalled();
});

it('refuses non-invitations, organizer copies, cancelled invitations and non-propagating private copies', async () => {
  const original = structuredClone(remote);
  const cases: Array<() => void> = [
    () => { remote.event.attendees = [{ email: 'someone@example.com', response_status: 'needs_action' }]; },
    () => { remote.event.organizer = { email: 'me@example.com' }; },
    () => { remote.event.attendees = [{ email: 'shared-calendar-owner@example.com', is_self: true, response_status: 'needs_action' }]; },
    () => { remote.event.status = 'cancelled'; },
    () => { notificationSupported = false; },
  ];
  for (const change of cases) {
    remote = structuredClone(original); notificationSupported = true; change();
    await collection.applyVerifiedUpsert(remote);
    const input = await request();
    await expect(respondToCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'forbidden' });
  }
  expect(provider.rsvpEvent).not.toHaveBeenCalled();
});

it('prevents concurrent responses and stops when the connection is replaced during a provider read', async () => {
  const input = await request();
  let release!: () => void;
  let started!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  vi.mocked(provider.readInvitation!).mockImplementationOnce(async () => {
    started(); await new Promise<void>(resolve => { release = resolve; });
    return { payload: structuredClone(remote), notification_supported: true };
  });
  const pending = respondToCalendarEvent(deps(), input);
  await entered;
  await expect(respondToCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'conflict' });
  const prior = instances.get('calendar', ref.slug)!;
  instances.delete('calendar', ref.slug); instances.upsert(prior);
  release();
  await expect(pending).rejects.toMatchObject({ code: 'resource_changed' });
  expect(provider.rsvpEvent).not.toHaveBeenCalled();
});

it('keeps an uncertain write out of the mirror and checks provider state without resending', async () => {
  const input = await request('tentative');
  vi.mocked(provider.rsvpEvent).mockImplementationOnce(async () => {
    remote.event.attendees = [{ email: 'me@example.com', is_self: true, response_status: 'tentative' }];
    remote.etag = 'maybe';
    throw new CalendarAdapterError('io_error', 'Reply lost after handoff');
  });
  await expect(respondToCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'upstream_error' });
  expect(collection.table.get(ref.source_id)?.event.attendees?.[0].response_status).toBe('needs_action');
  updateInstance({ auth_state: 'expired' });
  const cached = await getOwnerCalendarEvent(deps(), ref);
  expect(cached.provider_verified).toBeUndefined();
  expect(cached.invitation).toMatchObject({ response: 'needs_action', can_respond: false });
  updateInstance({ auth_state: 'healthy' });
  const checked = await getOwnerCalendarEvent(deps(), ref);
  expect(checked.provider_verified).toBe(true);
  expect(checked.invitation?.response).toBe('tentative');
  await respondToCalendarEvent(deps(), await request('tentative'));
  expect(provider.rsvpEvent).toHaveBeenCalledTimes(1);
});

it('rechecks write permission at provider handoff and fences a replacement after submission', async () => {
  const input = await request();
  vi.mocked(provider.rsvpEvent).mockImplementationOnce(async args => {
    updateInstance({ config: { native_write_enabled: false } });
    args.before_send!();
    throw new Error('A disabled calendar must never reach submission.');
  });
  await expect(respondToCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'forbidden' });
  expect(collection.table.get(ref.source_id)?.event.attendees?.[0].response_status).toBe('needs_action');
  updateInstance({ config: {} });
  vi.mocked(provider.rsvpEvent).mockImplementationOnce(async args => {
    args.before_send!();
    const prior = instances.get('calendar', ref.slug)!;
    instances.delete('calendar', ref.slug); instances.upsert(prior);
    return { ...remote, event: { ...remote.event,
      attendees: [{ email: 'me@example.com', is_self: true, response_status: 'accepted' }] } };
  });
  await expect(respondToCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(collection.table.get(ref.source_id)?.event.attendees?.[0].response_status).toBe('needs_action');
});

it('removes a declined provider copy only after an acknowledged response', async () => {
  const input = await request('declined');
  vi.mocked(provider.rsvpEvent).mockResolvedValueOnce({ removed: true, source_id: ref.source_id, response_status: 'declined' });
  expect(await respondToCalendarEvent(deps(), input)).toEqual({ removed: true, source_id: ref.source_id, response: 'declined' });
  expect(collection.table.get(ref.source_id)).toBeNull();
});

// "Remove without replying": Outlook declines without telling the organizer when
// asked (`sendResponse: false`) and still takes the invitation off the
// calendar. Google's and CalDAV's quiet paths are not verified, so they offer none.
const asOutlook = (): void => {
  updateInstance({ adapter_type: 'graph' });
  (provider as { kind: string }).kind = 'graph';
};

it('an Outlook invitation offers a decline without a reply, and sends the decline with none', async () => {
  asOutlook();
  const view = await getOwnerCalendarEvent(deps(), ref);
  expect(view.invitation).toMatchObject({ can_respond: true, can_decline_without_reply: true });
  vi.mocked(provider.rsvpEvent).mockResolvedValueOnce({ removed: true, source_id: ref.source_id, response_status: 'declined' });
  const input = { ...(await request('declined')), send_reply: false as const };
  expect(await respondToCalendarEvent(deps(), input)).toEqual({ removed: true, source_id: ref.source_id, response: 'declined' });
  expect(provider.rsvpEvent).toHaveBeenCalledWith(expect.objectContaining({ response: 'declined', send_reply: false }));
  expect(collection.table.get(ref.source_id)).toBeNull();
});

it('an ordinary Outlook decline still replies', async () => {
  asOutlook();
  vi.mocked(provider.rsvpEvent).mockResolvedValueOnce({ removed: true, source_id: ref.source_id, response_status: 'declined' });
  await respondToCalendarEvent(deps(), await request('declined'));
  expect(vi.mocked(provider.rsvpEvent).mock.calls[0]?.[0]).not.toHaveProperty('send_reply');
});

it("a Google organizer's invitation offers no decline without a reply, and refuses one", async () => {
  const view = await getOwnerCalendarEvent(deps(), ref);
  expect(view.invitation?.can_respond).toBe(true);
  expect(view.invitation).not.toHaveProperty('can_decline_without_reply');
  await expect(respondToCalendarEvent(deps(), { ...(await request('declined')), send_reply: false }))
    .rejects.toMatchObject({ code: 'forbidden', message: expect.stringContaining('cannot be declined without telling the organizer') });
  expect(provider.rsvpEvent).not.toHaveBeenCalled();
});

it('only a decline goes without a reply', async () => {
  asOutlook();
  await expect(respondToCalendarEvent(deps(), { ...(await request('accepted')), send_reply: false } as never))
    .rejects.toMatchObject({ code: 'invalid_args' });
  await expect(respondToCalendarEvent(deps(), { ...(await request('declined')), send_reply: true } as never))
    .rejects.toMatchObject({ code: 'invalid_args' });
  expect(provider.rsvpEvent).not.toHaveBeenCalled();
});

// A calendar that can remove an invitation without a reply but cannot answer it offers only that.
it('an invitation its calendar can remove but not answer offers only a decline without a reply, and removes it', async () => {
  notificationSupported = false; declineWithoutReply = true;
  const view = await getOwnerCalendarEvent(deps(), ref);
  expect(view.invitation).toMatchObject({ can_respond: false, can_decline_without_reply: true,
    unavailable_reason: 'Organizer notification could not be verified for this invitation.' });
  await expect(respondToCalendarEvent(deps(), await request('declined')))
    .rejects.toMatchObject({ code: 'forbidden', message: 'Organizer notification could not be verified for this invitation.' });
  expect(provider.rsvpEvent).not.toHaveBeenCalled();
  vi.mocked(provider.rsvpEvent).mockResolvedValueOnce({ removed: true, source_id: ref.source_id, response_status: 'declined' });
  const input = { ...(await request('declined')), send_reply: false as const };
  expect(await respondToCalendarEvent(deps(), input)).toEqual({ removed: true, source_id: ref.source_id, response: 'declined' });
  expect(provider.rsvpEvent).toHaveBeenCalledWith(expect.objectContaining({ response: 'declined', send_reply: false }));
  expect(collection.table.get(ref.source_id)).toBeNull();
});

it('a decline without a reply still stops where every change stops', async () => {
  notificationSupported = false; declineWithoutReply = true;
  const quiet = async () => ({ ...(await request('declined')), send_reply: false as const });
  remote.event.status = 'cancelled';
  await collection.applyVerifiedUpsert(remote);
  expect((await getOwnerCalendarEvent(deps(), ref)).invitation).not.toHaveProperty('can_decline_without_reply');
  await expect(respondToCalendarEvent(deps(), await quiet())).rejects.toMatchObject({ code: 'forbidden', message: 'This invitation was cancelled.' });
  remote.event.status = 'confirmed';
  await collection.applyVerifiedUpsert(remote);
  updateInstance({ auth_state: 'expired' });
  expect((await getOwnerCalendarEvent(deps(), ref)).invitation).not.toHaveProperty('can_decline_without_reply');
  await expect(respondToCalendarEvent(deps(), await quiet())).rejects.toMatchObject({ code: 'forbidden', message: 'Reconnect this calendar before responding.' });
  updateInstance({ auth_state: 'healthy' });
  expect((await getOwnerCalendarEvent({ ...deps(), isPaused: () => true }, ref)).invitation).not.toHaveProperty('can_decline_without_reply');
  expect((await getOwnerCalendarEvent(deps(), ref)).invitation).toMatchObject({ can_decline_without_reply: true });
  expect(provider.rsvpEvent).not.toHaveBeenCalled();
});

// Google's copy of an invitation from outside Google: its answers go out as the reply Google
// emails, and it can also be removed without one.
it("Google's copy of an invitation from outside Google offers the answers and a decline without a reply", async () => {
  declineWithoutReply = true;
  const view = await getOwnerCalendarEvent(deps(), ref);
  expect(view.invitation).toMatchObject({ can_respond: true, can_decline_without_reply: true });
  expect(view.invitation).not.toHaveProperty('unavailable_reason');
  const result = await respondToCalendarEvent(deps(), await request('declined'));
  expect(result).toMatchObject({ removed: false, snapshot: { invitation: { response: 'declined' } } });
  expect(vi.mocked(provider.rsvpEvent).mock.calls[0]?.[0]).not.toHaveProperty('send_reply');
});
