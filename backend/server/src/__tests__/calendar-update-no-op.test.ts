/** 2026-12-07 (the owner: "go ahead with A") — a calendar update the event already has is refused before the owner is
 *  asked. In the D-342 §36 season (on D-343 §10.43), the strength session moved to Friday at 16:00 on the Thursday, by
 *  that evening's close, was moved there again on three later evenings, each time on a new approval card: the request
 *  that asked for it still waited (D-343 §10.41 marks a message acted on by its own turn's writes only).
 *
 *  ⛔ The REAL calendar stack's check (`composeCalendarStack` over a local calendar and a stored event), as the composition
 *  root hands it to the chat (`checkCalendarUpdate: writeChecks.update`): a stub answering "no changes" would test itself. */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import type { CanonicalEvent, ExecutionSource } from '@recued/contracts';

import { buildChatTier1Handlers, buildChatToolRegistryInputs, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { eventWhenWords } from '../chat-rolling-brief.js';
import { calendarUpdateChanges } from '../collections/calendar/calendar-dispatcher.js';
import { composeCalendarStack } from '../collections/calendar/compose.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { createLocalCalendarAdapterFactory, LOCAL_CALENDAR_CAPS } from '../collections/calendar/local-provider.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { createReadGrantChecker } from '../read-grant-checker.js';
import { createBlobStore } from '../storage/blob-store.js';

/** Fri 18 Dec 2026 16:00 and 17:00 in Dublin (GMT): where the strength session was moved, and moved again. */
const FRI_16 = Date.UTC(2026, 11, 18, 16);
const FRI_17 = Date.UTC(2026, 11, 18, 17);
const SAT_16 = Date.UTC(2026, 11, 19, 16);
const SAT_17 = Date.UTC(2026, 11, 19, 17);
const NOW = Date.UTC(2026, 11, 18, 20);
const owner: ExecutionSource = { channel: 'chat', actor: 'user_self', user_id: 'owner', chat_session_id: 'chat-1' };
const ctx = { execution_source: owner, session_id: 'sess-1', time_zone: 'Europe/Dublin' } as never;
const strength: CanonicalEvent = { source_id: 'strength', calendar_id: 'local', ical_uid: 'strength@local', summary: 'Strength session',
  start_at: FRI_16, end_at: FRI_17, timezone: 'Europe/Dublin', is_all_day: false, status: 'confirmed', created_at: NOW, updated_at: NOW };

const disposers: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const dispose of disposers.splice(0).reverse()) await dispose(); });

const changesOf = (event: CanonicalEvent, patch: Parameters<typeof calendarUpdateChanges>[1]) => calendarUpdateChanges(event, patch, 'local');

describe('what an update would change of an event', () => {
  it('is the fields whose value the event does not have already', () => {
    expect(changesOf(strength, { start_at: FRI_16, end_at: FRI_17, timezone: 'Europe/Dublin', is_all_day: false })).toEqual([]);
    expect(changesOf(strength, { start_at: SAT_16, end_at: SAT_17, timezone: 'Europe/Dublin', is_all_day: false }))
      .toEqual(['start_at', 'end_at']);
    expect(changesOf(strength, { summary: 'Strength session' })).toEqual([]);
    expect(changesOf(strength, { summary: 'Gym' })).toEqual(['summary']);
    expect(changesOf(strength, { status: 'confirmed' })).toEqual([]);
    expect(changesOf(strength, { status: 'cancelled' })).toEqual(['status']);
    // A zone it has another of is a change; one it has none of is no change by itself: its times read the same.
    expect(changesOf(strength, { timezone: 'America/New_York' })).toEqual(['timezone']);
    expect(changesOf({ ...strength, timezone: '' }, { start_at: FRI_16, end_at: FRI_17, timezone: 'Europe/Dublin' })).toEqual([]);
    // 2026-12-11 (D-343 §10.47) — nor is another zone sent with times: they are instants. The season's 12-11 run sent the
    //   times the event had with "UTC", and the move went to the owner again. With other times, the times are the change.
    expect(changesOf(strength, { start_at: FRI_16, end_at: FRI_17, timezone: 'UTC' })).toEqual([]);
    expect(changesOf(strength, { start_at: FRI_16, timezone: 'UTC' })).toEqual([]);
    expect(changesOf(strength, { start_at: SAT_16, end_at: SAT_17, timezone: 'UTC' })).toEqual(['start_at', 'end_at']);
    // An empty description is none.
    expect(changesOf(strength, { description: '' })).toEqual([]);
    expect(changesOf(strength, { description: 'Legs' })).toEqual(['description']);
  });

  it('says when an event is on the owner\'s clock, an all-day one by its days', () => {
    expect(eventWhenWords({ start_at: FRI_16, end_at: FRI_17 }, 'Europe/Dublin'))
      .toBe('starts Fri 18 Dec 2026 16:00 GMT and ends Fri 18 Dec 2026 17:00 GMT');
    expect(eventWhenWords({ start_at: FRI_16, end_at: FRI_17 }, 'America/New_York'))
      .toBe('starts Fri 18 Dec 2026 11:00 GMT-5 and ends Fri 18 Dec 2026 12:00 GMT-5');
    expect(eventWhenWords({ start_at: Date.UTC(2026, 11, 24), end_at: Date.UTC(2026, 11, 25), is_all_day: true }, 'America/Los_Angeles'))
      .toBe('is all day on Thu 24 Dec 2026');
    expect(eventWhenWords({ start_at: Date.UTC(2026, 11, 24), end_at: Date.UTC(2026, 11, 26), is_all_day: true }, 'Europe/Dublin'))
      .toBe('is all day from Thu 24 Dec 2026 to Fri 25 Dec 2026');
  });
});

/** The real calendar stack over a local calendar holding the strength session, and the chat's tools over its own writes. */
const rig = async (event: CanonicalEvent = strength) => {
  const dir = mkdtempSync(join(tmpdir(), 'recued-calendar-no-op-'));
  disposers.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = new Database(join(dir, 'realm.sqlite'));
  disposers.push(() => { db.close(); });
  const now = () => NOW;
  const instances = createInstanceStore({ db, now });
  instances.upsert({ platform: 'calendar', slug: 'local', adapter_type: 'local', config: {}, caps: LOCAL_CALENDAR_CAPS,
    auth_state: 'healthy', last_synced_at: null });
  const blobs = createBlobStore(join(dir, 'blobs'), { getEncryptionKey: () => new Uint8Array(32).fill(4) });
  const gate = createStorageGate({ quota: 1_000_000, reservePct: 0, surface: 'calendar-no-op' });
  const registry = createCollectionRegistry();
  let stack: ReturnType<typeof composeCalendarStack>;
  stack = composeCalendarStack(db, { blobs, bus: createWarehouseEventBus(), getGate: () => gate }, { now, getCollectionRegistry: () => registry,
    factories: [createLocalCalendarAdapterFactory({ now,
      readEvent: (_slug, id) => stack.listLive().find((collection) => collection.slug === 'local')?.table.get(id)?.event ?? null })] });
  await stack.startAll();
  disposers.push(() => stack.disposeAll());
  stack.listLive().find((collection) => collection.slug === 'local')!.table.upsert({ event, size_bytes: 0 });
  const calendarUpdate = vi.fn(async () => ({ source_id: event.source_id }));
  const deps = {
    getReadGrantResolver: () => ({ resolveForSource: () => createReadGrantChecker({ isGranted: () => true }, 'calendar-test-contract') }),
    getCalendarWriteDeps: () => ({ calendarCreate: vi.fn(), calendarUpdate, checkCalendarCreate: stack.writeChecks.create,
      checkCalendarUpdate: stack.writeChecks.update }),
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOpGranted: (_s: ExecutionSource, op?: string) => op === 'core.data.calendar.update' }),
  } as unknown as ChatToolHandlerDeps;
  return { stack, calendarUpdate, check: buildChatToolRegistryInputs(deps).tier1Checks['calendar.update']!,
    run: buildChatTier1Handlers(deps)['calendar.update']! };
};

const MOVED_AGAIN = 'calendar.update: “Strength session” already starts Fri 18 Dec 2026 16:00 GMT and ends Fri 18 Dec 2026 17:00 GMT, '
  + 'as you sent: the move asked for is already made, so nothing would change. Do not move another event in its place unless the user '
  + 'asks for that now.';

describe('2026-12-07 — a calendar update the event already has is refused before the owner is asked', () => {
  it('the calendar\'s own check says what an update would change, with the event as it stands', async () => {
    const r = await rig();
    expect(r.stack.writeChecks.update({ slug: 'local', source_id: 'strength', patch: { start_at: FRI_16, end_at: FRI_17, timezone: 'Europe/Dublin' } }))
      .toEqual({ changes: [], event: { summary: 'Strength session', start_at: FRI_16, end_at: FRI_17, is_all_day: false, timezone: 'Europe/Dublin', status: 'confirmed' }, alert: { sent_by: 'recued' } });
    expect(r.stack.writeChecks.update({ slug: 'local', source_id: 'strength', patch: { start_at: SAT_16, end_at: SAT_17 } }).changes)
      .toEqual(['start_at', 'end_at']);
    // A place it has not got is not a place taken away.
    expect(r.stack.writeChecks.update({ slug: 'local', source_id: 'strength', patch: { location: '' } }).changes).toEqual([]);
    expect(r.stack.writeChecks.update({ slug: 'local', source_id: 'strength', patch: { location: 'Gym 2' } }).changes).toEqual(['location']);
  });

  it('the season\'s repeated move is refused before the owner is asked, and in a run before the calendar is called', async () => {
    const r = await rig();
    const again = { source_id: 'strength', start_at: FRI_16, end_at: FRI_17, timezone: 'Europe/Dublin' };
    expect(await r.check(again, ctx)).toMatchObject({ ok: false, reason: 'invalid_args', detail: MOVED_AGAIN });
    expect(await r.run(again, ctx)).toMatchObject({ ok: false, reason: 'invalid_args', detail: MOVED_AGAIN });
    // 2026-12-11 (D-343 §10.47) — the same, in another zone's name.
    expect(await r.check({ ...again, timezone: 'UTC' }, ctx)).toMatchObject({ ok: false, reason: 'invalid_args', detail: MOVED_AGAIN });
    expect(r.calendarUpdate).not.toHaveBeenCalled();
    // A real move is asked, and runs.
    const saturday = { source_id: 'strength', start_at: SAT_16, end_at: SAT_17 };
    expect(await r.check(saturday, ctx)).toBeNull();
    expect(await r.run(saturday, ctx)).toMatchObject({ ok: true, result: { updated: true } });
    expect(r.calendarUpdate).toHaveBeenCalledTimes(1);
    // An event the calendar does not have: the check says so before the owner is asked; a run leaves it to the calendar's
    // own call, as before.
    const missing = { source_id: 'gone', start_at: SAT_16, end_at: SAT_17 };
    expect(await r.check(missing, ctx)).toMatchObject({ ok: false, reason: 'invalid_args', detail: expect.stringContaining('CALENDAR_EVENT_NOT_FOUND') });
    await r.run(missing, ctx);
    expect(r.calendarUpdate).toHaveBeenCalledTimes(2);
  });

  it('says the change for one that is no move, and names no private event', async () => {
    const r = await rig({ ...strength, marked_private: true });
    expect(await r.check({ source_id: 'strength', summary: 'Strength session' }, ctx)).toMatchObject({ ok: false,
      detail: 'calendar.update: The event already says that, as you sent: the change asked for is already made, so nothing would change. '
        + 'Do not change another event in its place unless the user asks for that now.' });
    const moved = await r.check({ source_id: 'strength', start_at: FRI_16, end_at: FRI_17 }, ctx);
    expect(moved).toMatchObject({ ok: false });
    expect(JSON.stringify(moved)).not.toContain('Strength session');
  });
});
