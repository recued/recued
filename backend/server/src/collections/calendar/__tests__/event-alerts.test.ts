/** 2026-12-24 — the alerts before calendar events, sent on the minute (`event-alerts.ts`): the owner's usual one before every
 *  event with a time, and an event's own in its place on Recued's own calendar. Through the wiring the server boots with, over the
 *  real stores. Wednesday 9 December 2026 in Chicago, six hours behind UTC. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanonicalEvent } from '@recued/contracts';

import { wireCalendarAlerts } from '../../../composition/bin/wire-reminders.js';
import type { OccasionEventFacts } from '../../../situations/occasion-calendar-sync.js';
import { createNotificationKindPolicyStore } from '../../../storage/notification-kind-policy-store.js';
import { createQuietHoursStore } from '../../../storage/quiet-hours-store.js';
import { createReminderLedgerStore } from '../../../storage/reminder-ledger-store.js';
import { createServerTimeZoneStore } from '../../../storage/server-timezone-store.js';
import { reminderMarkKey } from '../../../work-entity-reminder-sweep.js';
import { createInstanceStore } from '../../instance-store.js';
import { createCalendarTable } from '../calendar-table.js';
import { usualAlertMinutes } from '../event-alerts.js';

const at = (wall: string): number => Date.parse(`2026-12-${wall.replace(' ', 'T')}:00-06:00`);
const HOUR = 3_600_000;
let db: Database.Database, now: number, tick: () => void, mayDeliver: boolean, sent: string[], occasions: Partial<OccasionEventFacts>;

const calendar = (slug: string, adapter_type: 'local' | 'gcal'): void => {
  createInstanceStore({ db }).upsert({ platform: 'calendar', slug, adapter_type, config: {}, caps: {} as never, auth_state: 'healthy', last_synced_at: null });
};
/** An event of an hour, saved on a calendar; its alerts as minutes, absent when nothing is set. */
const save = (slug: string, summary: string, start: string, alerts?: readonly number[], patch: Partial<CanonicalEvent> = {}): void => {
  const start_at = at(start);
  createCalendarTable({ db, slug }).upsert({ size_bytes: 0, event: {
    source_id: `${slug}-${summary}`, ical_uid: `${slug}-${summary}@recued`, calendar_id: slug, summary, start_at, end_at: start_at + HOUR,
    timezone: 'America/Chicago', is_all_day: false, status: 'confirmed', created_at: 1, updated_at: 1,
    ...(alerts ? { reminders: alerts.map(minutes => ({ method: 'popup' as const, minutes })) } : {}), ...patch } });
};
/** What the minute service sends at that time. */
const minute = (wall: string): string[] => { now = at(wall); sent = []; tick(); return sent; };

beforeEach(() => {
  db = new Database(':memory:'); now = at('09 07:00'); mayDeliver = true; sent = []; occasions = {};
  createServerTimeZoneStore(db).write('fixed', 'America/Chicago', now);
  calendar('local', 'local'); calendar('work', 'gcal');
  wireCalendarAlerts({ db, policies: createNotificationKindPolicyStore(db), now: () => now, mayDeliver: () => mayDeliver,
    occasionEvents: { isPrivate: (slug, id) => occasions.isPrivate?.(slug, id) ?? false, usualAlert: (slug, id) => occasions.usualAlert?.(slug, id) },
    registry: { registerInterval: (service) => {
      expect(service).toMatchObject({ name: 'calendar-alerts', intervalMs: 60_000, fireImmediate: true });
      tick = () => { void service.tick(); };
      return () => {};
    } }, notify: ({ title, text }) => { sent.push(`${title}: ${text}`); } });
});
afterEach(() => { db.close(); vi.restoreAllMocks(); });

describe('the usual alert', () => {
  it('comes on the minute, once, for the events of every calendar, and for none cancelled or all day', () => {
    save('local', 'Maths', '09 09:00'); save('work', 'Stand-up', '09 09:00');
    save('local', 'Dropped', '09 09:00', undefined, { status: 'cancelled' });
    save('local', 'Holiday', '09 09:00', undefined, { is_all_day: true, start_at: Date.parse('2026-12-09T00:00:00Z'), end_at: Date.parse('2026-12-10T00:00:00Z') });
    expect(minute('09 08:44')).toEqual([]);
    expect(minute('09 08:45')).toEqual(['Starting soon: Maths — 9:00 AM', 'Starting soon: Stand-up — 9:00 AM']);
    expect(minute('09 08:46')).toEqual([]);
    expect(minute('09 09:00')).toEqual([]);
  });

  it('follows the owner’s setting: another time, the start itself, or off', () => {
    const policies = createNotificationKindPolicyStore(db);
    save('local', 'Maths', '09 09:00');
    policies.write('calendar', { offset_ms: 30 * 60_000 }, now);
    expect(minute('09 08:29')).toEqual([]);
    expect(minute('09 08:30')).toEqual(['Starting soon: Maths — 9:00 AM']);
    save('local', 'Physics', '09 11:00');
    policies.write('calendar', { offset_ms: 0 }, now);
    expect(minute('09 10:59')).toEqual([]);
    expect(minute('09 11:00')).toEqual(['Starting now: Physics — 11:00 AM']);
    save('local', 'Art', '09 13:00');
    policies.write('calendar', { enabled: false, offset_ms: 15 * 60_000 }, now);
    expect([...minute('09 12:45'), ...minute('09 13:00')]).toEqual([]);
  });

  it('is not sent a second time by an update, whether the sweep before it sent it or the event has its own set to it', () => {
    save('local', 'Maths', '09 09:00'); save('local', 'Physics', '09 09:00', [15]);
    const ledger = createReminderLedgerStore(db);
    for (const name of ['Maths', 'Physics']) {
      ledger.set(reminderMarkKey({ kind: 'calendar', id: `local:local-${name}@recued:${at('09 09:00')}`, anchor_at: at('09 09:00') }), at('09 09:00'));
    }
    expect([...minute('09 08:45'), ...minute('09 08:50')]).toEqual([]);
  });
});

describe('an event’s own alert', () => {
  it('takes the usual one’s place on Recued’s own calendar, and "none" is none', () => {
    save('local', 'Exam', '09 09:00', [60]); save('local', 'Lunch', '09 09:00', []);
    expect(minute('09 07:59')).toEqual([]);
    expect(minute('09 08:00')).toEqual(['Starting soon: Exam — 9:00 AM']);
    expect([...minute('09 08:45'), ...minute('09 09:00')]).toEqual([]);
  });

  it('comes with the usual one turned off', () => {
    createNotificationKindPolicyStore(db).write('calendar', { enabled: false }, now);
    save('local', 'Exam', '09 09:00', [15]);
    expect(minute('09 08:45')).toEqual(['Starting soon: Exam — 9:00 AM']);
  });

  it('on a connected calendar is that calendar’s to send: only the usual one comes from Recued', () => {
    save('work', 'Review', '09 09:00', [60]); save('work', 'Quiet one', '09 09:00', []);
    expect(minute('09 08:00')).toEqual([]);
    expect(minute('09 08:45').sort()).toEqual(['Starting soon: Quiet one — 9:00 AM', 'Starting soon: Review — 9:00 AM']);
  });

  it('can be several, each at its time, and one message when more than one has come due', () => {
    save('local', 'Exam', '10 09:00', [1440, 10]);
    expect(minute('09 09:00')).toEqual(['Coming up: Exam — Thursday 10 December at 9:00 AM']);
    expect(minute('10 08:49')).toEqual([]);
    expect(minute('10 08:50')).toEqual(['Starting soon: Exam — 9:00 AM']);
    save('local', 'Trip', '11 09:00', [1440, 60]);
    expect(minute('11 08:30')).toEqual(['Starting soon: Trip — 9:00 AM']);
    expect(minute('11 08:31')).toEqual([]);
  });

  it('at the start is sent then, and for five minutes after', () => {
    save('local', 'Call', '09 09:00', [0]); save('local', 'Late call', '09 10:00', [0]);
    expect(minute('09 08:59')).toEqual([]);
    expect(minute('09 09:00')).toEqual(['Starting now: Call — 9:00 AM']);
    expect(minute('09 09:01')).toEqual([]);
    expect(minute('09 10:05')).toEqual([]);
  });

  it('of an all-day event counts back from its day where the owner is; a week and four weeks before are sent too', () => {
    const day = (date: string) => ({ is_all_day: true, start_at: Date.parse(`${date}T00:00:00Z`), end_at: Date.parse(`${date}T00:00:00Z`) + 24 * HOUR });
    save('local', 'Fees due', '10 09:00', [360], day('2026-12-10'));
    save('local', 'Trip', '16 09:00', [7 * 1440]);
    save('local', 'Leave', '16 09:00', [28 * 1440], day('2027-01-06'));
    expect(minute('09 08:59')).toEqual(['Coming up: Leave — Wednesday 6 January 2027']);
    expect(minute('09 09:00')).toEqual(['Coming up: Trip — Wednesday 16 December at 9:00 AM']);
    expect(minute('09 17:59')).toEqual([]);
    expect(minute('09 18:00')).toEqual(['Coming up: Fees due — Thursday 10 December']);
  });
});

describe('when alerts wait', () => {
  it('through quiet hours, a pause and a lock; one whose event has begun by then is not sent', () => {
    const quiet = createQuietHoursStore(db);
    quiet.write({ enabled: true, from_minute: 8 * 60, to_minute: 9 * 60, applies_to: ['notification'] }, now);
    save('local', 'Early', '09 08:30', [30]); save('local', 'Maths', '09 09:10', [60]);
    expect([...minute('09 08:10'), ...minute('09 08:20'), ...minute('09 08:59')]).toEqual([]);
    expect(minute('09 09:00')).toEqual(['Starting soon: Maths — 9:10 AM']);
    save('local', 'Physics', '09 11:00');
    mayDeliver = false;
    expect(minute('09 10:45')).toEqual([]);
    mayDeliver = true;
    expect(minute('09 10:52')).toEqual(['Starting soon: Physics — 11:00 AM']);
  });

  it('a moved event alerts at its new time, and again if it had alerted', () => {
    save('local', 'Maths', '09 09:00');
    expect(minute('09 08:45')).toHaveLength(1);
    save('local', 'Maths', '09 10:00');
    expect(minute('09 09:00')).toEqual([]);
    expect(minute('09 09:45')).toEqual(['Starting soon: Maths — 10:00 AM']);
  });
});

describe('what an alert says, and of which calendars', () => {
  it('names no private event, whether its calendar marks it or an occasion of the owner’s holds it', () => {
    save('local', 'Dr. Lee', '09 09:00', [15], { marked_private: true }); save('work', 'Therapy', '09 09:00');
    save('local', '  ', '09 09:00');
    occasions.isPrivate = (slug, id) => slug === 'work' && id === 'work-Therapy';
    expect(minute('09 08:45').sort()).toEqual(['Starting soon: Reminder in Yours — 9:00 AM', 'Starting soon: Reminder in Yours — 9:00 AM',
      'Starting soon: Untitled event — 9:00 AM']);
  });

  it('an event an occasion wrote alerts as every event does while the occasion is not muted, on every calendar, and not once set to none', () => {
    save('local', 'Birthday lunch', '09 09:00'); save('work', 'Dinner', '09 09:00'); save('local', 'Muted lunch', '09 09:00');
    save('work', 'Muted dinner', '09 09:00'); save('local', 'Quiet lunch', '09 09:00', []);
    occasions.usualAlert = (_slug, id) => !id.includes('Muted');
    expect(minute('09 08:45')).toEqual(['Starting soon: Birthday lunch — 9:00 AM', 'Starting soon: Dinner — 9:00 AM']);
  });

  it('the form and Chat say the usual alert as it is sent: its minutes, and none when it is off or an occasion is muted', () => {
    let policy = { enabled: true, offset_ms: 30 * 60_000 };
    const muted = { slug: 'work', source_id: 'work-Muted dinner' }, lunch = { slug: 'local', source_id: 'lunch' }, other = { slug: 'work', source_id: 'other' };
    const says = usualAlertMinutes(() => policy, (_slug, id) => id === 'other' ? undefined : !id.includes('Muted'));
    expect([says(), says(lunch), says(other), says(muted)]).toEqual([30, 30, 30, null]);
    policy = { enabled: true, offset_ms: 0 };
    expect([says(), says(muted)]).toEqual([0, null]);
    policy = { enabled: false, offset_ms: 0 };
    expect([says(), says(lunch)]).toEqual([null, null]);
    expect(usualAlertMinutes(() => ({ enabled: true, offset_ms: 60_000 }))(muted)).toBe(1);
  });

  it('reads a calendar added since the server started, and one that cannot be read stops no other', () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    save('local', 'Maths', '09 09:00'); save('work', 'Stand-up', '09 09:00');
    const table = db.prepare("SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c ON c.name = 'record_payload' WHERE m.type = 'table'")
      .pluck().all().find(name => db.prepare(`SELECT 1 FROM ${name as string} WHERE source_id = 'work-Stand-up'`).get());
    expect(db.prepare(`UPDATE ${table as string} SET record_payload = '{'`).run().changes).toBe(1);
    expect(minute('09 08:45')).toEqual(['Starting soon: Maths — 9:00 AM']);
    minute('09 08:46');
    expect(warned).toHaveBeenCalledOnce();
    calendar('home', 'gcal'); save('home', 'Plumber', '09 09:30');
    expect(minute('09 09:15')).toEqual(['Starting soon: Plumber — 9:30 AM']);
  });
});
