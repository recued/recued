/** D-324 — the reminder wiring: the `core.reminder.*` dispatchers the kernel
 *  adapter calls, and the minute service that rings them. And (2026-12-24) the
 *  minute services of D-269's own: the alerts before calendar events, and the
 *  reminders of tasks, promises and bookings.
 *
 *  All read the owner's zone and quiet hours per call, not once: the owner can
 *  change either while the server runs, and a reminder set after the change must
 *  be worded and held by the new one. */

import type Database from 'better-sqlite3';
import { resolveServerTimeZone, shouldSuppressForQuietHours, reminderMailReference, type QuietHoursDigest, type Task } from '@recued/contracts';

import { handleNotificationSend, type NotificationDeps } from '../../notification-handler.js';
import {
  REMINDER_DELIVERY_INTERVAL_MS,
  createReminderDelivery,
  type ReminderDelivery,
  type ReminderDeliveryDeps,
} from '../../reminders/reminder-delivery.js';
import { createReminderDispatchers, type ReminderDispatchers } from '../../reminders/reminder-service.js';
import { moveReminderTasks, type ReminderTaskMoveDeps } from '../../reminders/reminder-task-move.js';
import { createQuietHoursStore, type QuietHoursStore } from '../../storage/quiet-hours-store.js';
import { createReminderLedgerStore } from '../../storage/reminder-ledger-store.js';
import { createReminderStore } from '../../storage/reminder-store.js';
import { createServerTimeZoneStore, type ServerTimeZoneStore } from '../../storage/server-timezone-store.js';
import { createWorkEntityStore, type WorkEntityStore } from '../../storage/work-entity-store.js';
import { createInstanceStore } from '../../collections/instance-store.js';
import { calendarAlertReader, sendCalendarAlerts, type CalendarAlertDeps } from '../../collections/calendar/event-alerts.js';
import { collectionTableName, createCollectionTable } from '../../collections/table.js';
import type { NotificationKindPolicyStore } from '../../storage/notification-kind-policy-store.js';
import { markOwnerDue, sendWorkReminders, type WorkReminderDeps } from '../../work-entity-reminder-sweep.js';
import type { OccasionEventFacts } from '../../situations/occasion-calendar-sync.js';
import type { BackgroundServiceRegistry } from './wire-background-services.js';
import type { BrowserReminderPush } from '../../reminders/browser-reminder-push.js';
import { reminderTimeBeforeEvent, type CalendarReminderReader } from '../../reminders/calendar-event-reminders.js';

export interface ReminderWiringDeps {
  db: Database.Database;
  calendar?: CalendarReminderReader;
  /** Absent ⇒ read from `db`, as Reception's reminders read them. */
  serverTimeZoneStore?: Pick<ServerTimeZoneStore, 'read'>;
  quietHoursStore?: Pick<QuietHoursStore, 'read'>;
  now?: () => number;
  publicBaseUrl?: () => string | null;
}

const ownerZone = (store: Pick<ServerTimeZoneStore, 'read'>): string =>
  resolveServerTimeZone(store.read(), Intl.DateTimeFormat().resolvedOptions().timeZone);

const withTaskRepeat = <T extends Task>(store: WorkEntityStore, task: T) => {
  const repeat = store.taskRepeats.read(task.id);
  return repeat ? { ...task, repeat_series: repeat } : task;
};

const settingsOf = (deps: ReminderWiringDeps): {
  zone: Pick<ServerTimeZoneStore, 'read'>;
  quiet: Pick<QuietHoursStore, 'read'>;
} => ({
  zone: deps.serverTimeZoneStore ?? createServerTimeZoneStore(deps.db),
  quiet: deps.quietHoursStore ?? createQuietHoursStore(deps.db),
});

/** The `core.reminder.*` dispatchers. */
export const wireReminderDispatchers = (deps: ReminderWiringDeps): ReminderDispatchers => {
  const { zone, quiet } = settingsOf(deps);
  let work: ReturnType<typeof createWorkEntityStore> | undefined;
  let instances: ReturnType<typeof createInstanceStore> | undefined;
  const mail = new Map<string, ReturnType<typeof createCollectionTable>>();
  return createReminderDispatchers({
    readMail: ref => {
      instances ??= createInstanceStore({ db: deps.db });
      if (!instances.get('mail', ref.slug)) return null;
      const incarnation = instances.getIncarnation?.('mail', ref.slug);
      if (!incarnation || !deps.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(collectionTableName('mail', ref.slug))) return null;
      let table = mail.get(ref.slug);
      if (!table) { table = createCollectionTable({ db: deps.db, platform: 'mail', slug: ref.slug }); mail.set(ref.slug, table); }
      const record = table.get(ref.record_id);
      return record ? reminderMailReference(ref.slug, record, incarnation) ?? null : null;
    },
    readRecord: (kind, id) => {
      work ??= createWorkEntityStore(deps.db);
      const record = work.readByKind(kind, id);
      if (!record || !work.listSources().some(source => source.id === record.source_id && source.sync_posture !== 'read_through')) return null;
      return record._kind === 'task' ? withTaskRepeat(work, record) : record;
    },
    store: createReminderStore(deps.db),
    ...(deps.calendar ? { calendar: deps.calendar } : {}),
    timeZone: () => ownerZone(zone),
    quietHours: () => quiet.read(),
    ...(deps.now ? { now: deps.now } : {}),
  });
};

/** The minute service. It sends the way `core.notification.send` does, through
 *  the same channel dispatchers, so a reminder reaches the owner where the
 *  notifier's reminders did: every channel they set up, in-app always.
 *
 *  D-324 §6 — given the task store, it first moves D-193's reminder tasks into
 *  the reminders store, so the first tick rings them. ⚠ A move that fails is
 *  logged and the service starts anyway: a reminder set from now on must not
 *  wait on an old one. */
export const wireReminderDelivery = async (
  deps: ReminderWiringDeps & {
    registry: Pick<BackgroundServiceRegistry, 'registerInterval' | 'register'>;
    notification: NotificationDeps;
    isVaultUnlocked?: () => boolean;
    /** D-188 — due reminders wait while the owner's pause holds. */
    isPaused?: () => boolean;
    taskReady?: NonNullable<ReminderDeliveryDeps['taskReady']>;
    browserReminders?: BrowserReminderPush;
    workEntityStore?: ReminderTaskMoveDeps['workEntityStore'];
    logActivity?: ReminderTaskMoveDeps['logActivity'];
  },
): Promise<ReminderDelivery> => {
  const { zone, quiet } = settingsOf(deps);
  if (deps.workEntityStore) {
    try {
      await moveReminderTasks({
        workEntityStore: deps.workEntityStore,
        store: createReminderStore(deps.db),
        timeZone: () => ownerZone(zone),
        ...(deps.logActivity ? { logActivity: deps.logActivity } : {}),
        ...(deps.now ? { now: deps.now } : {}),
      });
    } catch (err) {
      console.warn('[reminders] moving the reminder tasks failed; they stay tasks until the next start', err);
    }
  }
  const store = createReminderStore(deps.db);
  let work: ReturnType<typeof createWorkEntityStore> | undefined;
  const readTask = (id: string) => {
    work ??= createWorkEntityStore(deps.db);
    const task = work.readTask(id);
    return task ? withTaskRepeat(work, task) : null;
  };
  const isQuiet = (instant: number) => shouldSuppressForQuietHours({ policy: quiet.read(), instant, timeZone: ownerZone(zone) });
  const browser = deps.browserReminders;
  const stopBrowser = new AbortController();
  const mayDeliver = (at: number) => !isQuiet(at) && deps.isVaultUnlocked?.() !== false && deps.isPaused?.() !== true;
  const flushBrowser = () => browser?.flush({
    store,
    readTask,
    maySend: mayDeliver,
    now: deps.now ?? Date.now,
    signal: stopBrowser.signal,
    ...(deps.calendar ? { verifyEvent: async reminder => {
      if (!reminder.event_anchor) return 'send';
      const now = deps.now ?? Date.now;
      const timing = await deps.calendar!.verify(reminder.event_anchor,
        () => !stopBrowser.signal.aborted && mayDeliver(now()));
      if ('issue' in timing) return timing.issue === 'unconfirmed' ? 'retry' : 'retire';
      return timing.startAt > now() && reminderTimeBeforeEvent(timing.startAt, reminder.event_anchor.lead_minutes) === reminder.at
        ? 'send' : 'retire';
    } } : {}),
  }).catch(() => { console.warn('[reminders] browser delivery could not be checked.'); });
  const delivery = createReminderDelivery({
    store,
    readTask,
    ...(deps.calendar ? { calendar: deps.calendar } : {}),
    send: (message) => handleNotificationSend(deps.notification, message),
    ...(deps.publicBaseUrl ? { publicBaseUrl: deps.publicBaseUrl } : {}),
    isQuiet,
    ...(browser ? { onTimedReminder: (reminder, at) => {
      try {
        browser.enqueue(reminder, at);
        void flushBrowser();
      } catch { console.warn('[reminders] a browser notification could not be queued.'); }
    } } : {}),
    ...(deps.isVaultUnlocked ? { isVaultUnlocked: deps.isVaultUnlocked } : {}),
    ...(deps.isPaused ? { isPaused: deps.isPaused } : {}),
    ...(deps.taskReady ? { taskReady: deps.taskReady } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  });
  deps.registry.registerInterval({
    name: 'reminders',
    intervalMs: REMINDER_DELIVERY_INTERVAL_MS,
    // A restart rings what came due while the server was off at once, not a
    // minute later.
    fireImmediate: true,
    tick: async () => {
      await Promise.all([delivery.tick(), flushBrowser()]);
    },
  });
  // ⛔ The interval's own stop only waits for its tick. This one ends the check
  // in progress (no further send), so that wait ends within the grace too: the
  // shutdown's `stop_timers` starts both at once.
  deps.registry.register({ name: 'reminders-drain', kind: 'emitter', stop: () => {
    stopBrowser.abort();
    return delivery.stop();
  } });
  return delivery;
};

/** What the minute services of D-269's reminders are given alike. */
type MinuteReminderDeps = Pick<ReminderWiringDeps, 'db' | 'serverTimeZoneStore' | 'quietHoursStore' | 'now'> & {
  registry: Pick<BackgroundServiceRegistry, 'registerInterval'>;
  policies: Pick<NotificationKindPolicyStore, 'get'>;
  /** D-188 — nothing goes out while paused or locked: the first minute after sends what is still ahead. */
  mayDeliver: () => boolean;
  notify: (message: { title: string; text: string }) => void;
};

/** 2026-12-24 — the minute service of the alerts before calendar events (`event-alerts.ts`). */
export const wireCalendarAlerts = (deps: MinuteReminderDeps & { occasionEvents?: OccasionEventFacts }): void => {
  const { zone, quiet } = settingsOf(deps);
  const timeZone = (): string => ownerZone(zone);
  const send: CalendarAlertDeps = {
    read: calendarAlertReader(deps.db, deps.occasionEvents ? { usualFor: deps.occasionEvents.usualAlert } : {}),
    usual: () => deps.policies.get('calendar'),
    timeZone,
    isQuiet: instant => shouldSuppressForQuietHours({ policy: quiet.read(), instant, timeZone: timeZone() }),
    ...(deps.occasionEvents ? { isPrivate: deps.occasionEvents.isPrivate } : {}),
    ledger: createReminderLedgerStore(deps.db),
    notify: deps.notify,
    ...(deps.now ? { now: deps.now } : {}),
  };
  deps.registry.registerInterval({ name: 'calendar-alerts', intervalMs: 60_000, fireImmediate: true,
    tick: () => { if (deps.mayDeliver()) sendCalendarAlerts(send); } });
};

/** 2026-12-25 — what the task and promise handlers call when the owner sets a date themself (`markOwnerDue`). */
export const wireOwnerDueMark = (deps: Pick<MinuteReminderDeps, 'db' | 'policies' | 'serverTimeZoneStore' | 'now'>) => {
  const { zone } = settingsOf(deps), ledger = createReminderLedgerStore(deps.db);
  return (kind: 'task' | 'commitment', id: string, due_at: number): void => markOwnerDue({
    policy: of => deps.policies.get(of), timeZone: () => ownerZone(zone), ledger, ...(deps.now ? { now: deps.now } : {}),
  }, kind, id, due_at);
};

/** 2026-12-24 — the minute service of the reminders of tasks, promises and bookings, and of the card at the end of quiet hours
 *  (`work-entity-reminder-sweep.ts`). */
export const wireWorkReminders = (deps: MinuteReminderDeps & {
  quietHoursStore: Pick<QuietHoursStore, 'read' | 'readQuietSince' | 'writeQuietSince'>;
  workEntityStore: Pick<WorkEntityStore, 'listDueBetween'>;
  onQuietHoursEnded: (digest: QuietHoursDigest) => void;
}): void => {
  const { zone, quiet } = settingsOf(deps);
  const timeZone = (): string => ownerZone(zone);
  const send: WorkReminderDeps = {
    due: (kind, from, until) => deps.workEntityStore.listDueBetween(kind, from, until),
    policy: kind => deps.policies.get(kind),
    timeZone,
    quiet: {
      isActive: instant => shouldSuppressForQuietHours({ policy: quiet.read(), instant, timeZone: timeZone() }),
      since: () => deps.quietHoursStore.readQuietSince(),
      mark: since => deps.quietHoursStore.writeQuietSince(since),
      ended: deps.onQuietHoursEnded,
    },
    ledger: createReminderLedgerStore(deps.db),
    notify: deps.notify,
    ...(deps.now ? { now: deps.now } : {}),
  };
  deps.registry.registerInterval({ name: 'work-reminders', intervalMs: 60_000, fireImmediate: true,
    tick: () => { if (deps.mayDeliver()) sendWorkReminders(send); } });
};
