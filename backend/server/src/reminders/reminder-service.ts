/** D-324 — what the `core.reminder.*` ops do: set, list, change and cancel the
 *  owner's reminders.
 *
 *  Each answer carries the time worded on the owner's clock (`when`), because the
 *  caller is usually a model that will repeat it to the owner, and a time it has
 *  to convert is a time it can get wrong (D-324 P8: never UTC). A time inside
 *  quiet hours comes with the note saying when it will really ring (P1): the
 *  window holds a reminder like any notification, and the owner hears that at
 *  the moment they set it, not the next morning. */

import {
  REMINDER_PAST_GRACE_MS,
  readReminderRecordReference,
  isLocalTaskReminderReference,
  readReminderMailReference,
  sameReminderMailReference,
  type ReminderMailReference,
  type ReminderRecordReference,
  type ReminderEventCreateRequest,
  type ReminderEventAnchor,
  isReminderEventLead,
  isReminderLeadMinutes,
  reminderEventIssueText,
  reminderTaskDeadlineIssueText,
  type ReminderTaskDeadlineCreateRequest,
  type WorkEntity,
  REMINDER_HISTORY_MS,
  REMINDER_TEXT_MAX,
  formatReminderWhen,
  resolveQuietHoursOccurrence,
  type QuietHoursPolicy,
  type Reminder,
  type ReminderCreateResult,
  type ReminderCancelResult,
  type ReminderGetResult,
  type ReminderListResult,
  type ReminderListRequest,
  type ReminderOrigin,
  type ReminderUpdateResult,
  type ReminderView,
} from '@recued/contracts';

import type { ReminderStore } from '../storage/reminder-store.js';
import { createReminderTriageDispatchers, type ReminderTriageDispatchers } from './reminder-triage.js';
import { refreshCalendarReminder, reminderTimeBeforeEvent, type CalendarReminderReader } from './calendar-event-reminders.js';
import { readReminderTaskDeadline, refreshTaskDeadlineReminder, taskDeadlineReminderTime } from './task-deadline-reminders.js';

/** A refusal the caller can act on: an empty text, a time that has passed. */
export class ReminderInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReminderInputError';
  }
}

export interface ReminderServiceDeps {
  store: ReminderStore;
  /** Synchronous saved-only owner lookup. Never reads a provider. */
  readRecord?: (kind: ReminderRecordReference['kind'], id: string) => WorkEntity | null;
  readMail?: (ref: ReminderMailReference) => ReminderMailReference | null;
  calendar?: CalendarReminderReader;
  /** The owner's zone, read per call: it can change while the server runs. */
  timeZone: () => string;
  /** The quiet-hours window, read per call. */
  quietHours: () => QuietHoursPolicy;
  now?: () => number;
}

export interface ReminderDispatchers extends ReminderTriageDispatchers {
  reminderCreate: (input: { text: string; at: number; origin?: ReminderOrigin; creation_id?: string; record_ref?: ReminderRecordReference; mail_ref?: ReminderMailReference; only_if_task_open?: true }) => Promise<ReminderCreateResult>;
  reminderCreateForEvent?: (input: ReminderEventCreateRequest) => Promise<ReminderCreateResult>;
  reminderCreateForTaskDeadline?: (input: ReminderTaskDeadlineCreateRequest) => Promise<ReminderCreateResult>;
  reminderGet: (input: { reminder_id: string }) => Promise<ReminderGetResult>;
  reminderList: (input: ReminderListRequest) => Promise<ReminderListResult>;
  reminderUpdate: (input: { reminder_id: string; text?: string; at?: number; lead_minutes?: number }) => Promise<ReminderUpdateResult>;
  reminderCancel: (input: { reminder_id: string }) => Promise<ReminderCancelResult>;
}

const NOT_FOUND = 'No reminder has that id. My reminders lists the ones still to ring.';
const notPending = (reminder: Reminder, verb: string): string =>
  reminder.state === 'delivered'
    ? `Not ${verb}: that reminder has already rung.`
    : `Not ${verb}: that reminder was ${reminder.state === 'skipped' ? 'skipped' : 'cancelled'}.`;

const LIST_DEFAULT = 50;
const LIST_MAX = 200;

export const createReminderDispatchers = (deps: ReminderServiceDeps): ReminderDispatchers => {
  const now = deps.now ?? Date.now;

  const view = (reminder: Reminder, at: number): ReminderView => {
    const zone = reminder.time_zone ?? deps.timeZone();
    return {
      reminder_id: reminder.reminder_id,
      ...(reminder.record_ref ? { record_ref: reminder.record_ref } : {}),
      ...(reminder.mail_ref ? { mail_ref: reminder.mail_ref } : {}),
      ...(reminder.event_anchor ? { event_anchor: reminder.event_anchor } : {}),
      ...(reminder.event_issue ? { event_issue: reminder.event_issue } : {}),
      ...(reminder.task_deadline_lead_minutes ? { task_deadline_lead_minutes: reminder.task_deadline_lead_minutes } : {}),
      ...(reminder.task_deadline_issue ? { task_deadline_issue: reminder.task_deadline_issue } : {}),
      ...(reminder.only_if_task_open ? { only_if_task_open: true as const } : {}),
      ...(reminder.skip_reason ? { skip_reason: reminder.skip_reason } : {}),
      text: reminder.text,
      at: reminder.at,
      when: formatReminderWhen(reminder.at, zone, at),
      state: reminder.state,
      delivered_at: reminder.delivered_at,
      time_zone: zone,
      ...(reminder.clock ? { managed_by: 'clock' as const } : {}),
    };
  };

  const cleanText = (raw: string): string => {
    const text = raw.replace(/\s+/gu, ' ').trim();
    if (text.length === 0) throw new ReminderInputError('A reminder needs words to say.');
    if (text.length > REMINDER_TEXT_MAX) {
      throw new ReminderInputError(
        `A reminder is at most ${REMINDER_TEXT_MAX} characters; this one is ${text.length}.`,
      );
    }
    return text;
  };

  const checkTime = (at: number, current: number, zone: string): void => {
    if (!Number.isFinite(at) || !Number.isFinite(new Date(at).getTime())) throw new ReminderInputError('A reminder needs a valid time.');
    if (at < current - REMINDER_PAST_GRACE_MS) {
      throw new ReminderInputError(
        `That time has passed: ${formatReminderWhen(at, zone, current)}. Pick a time still to come.`,
      );
    }
  };

  /** ⛔ The window holds a reminder (D-269 REV 15: one master silencer, no kind
   *  exempt), so the owner is told at once when it will come instead. */
  const quietNote = (at: number, zone: string, current: number, anchor?: ReminderEventAnchor): string | undefined => {
    const policy = deps.quietHours();
    if (!policy.enabled || !policy.applies_to.includes('notification')) return undefined;
    const occurrence = resolveQuietHoursOccurrence(policy, zone, at);
    if (occurrence === null || !occurrence.active) return undefined;
    if (anchor && occurrence.end >= at + anchor.lead_minutes * 60_000)
      return 'Quiet hours cover this reminder time and the start of the event.';
    return `That's in your quiet hours, so it will come ${formatReminderWhen(occurrence.end, zone, current)}.`;
  };

  const created = (reminder: Reminder, current: number, zone: string): ReminderCreateResult => {
    const shown = view(reminder, current);
    const note = reminder.state === 'pending' && !reminder.task_deadline_issue
      ? quietNote(reminder.at, reminder.time_zone ?? zone, current, reminder.event_anchor) : undefined;
    return {
      reminder: shown,
      when: shown.when,
      ...(note !== undefined ? { quiet_hours_note: note } : {}),
      confirmation: reminder.state !== 'pending' ? `This alarm was already ${reminder.state}. It has not been scheduled again.`
        : reminder.task_deadline_issue ? reminderTaskDeadlineIssueText(reminder.task_deadline_issue)
        : note !== undefined ? `${shown.when}. ${note}` : shown.when,
    };
  };

  const calendar = deps.calendar;
  const eventTime = (anchor: ReminderEventAnchor, current: number): number => {
    if (!calendar) throw new ReminderInputError('Calendar reminders are unavailable on this server.');
    if (!isReminderEventLead(anchor.lead_minutes)) throw new ReminderInputError('Choose a positive number of minutes before the event.');
    const saved = calendar.saved(anchor);
    if ('issue' in saved) throw new ReminderInputError(reminderEventIssueText(saved.issue));
    if (saved.startAt <= current) throw new ReminderInputError('This event has started. Choose a future event.');
    const at = reminderTimeBeforeEvent(saved.startAt, anchor.lead_minutes);
    if (at < current) throw new ReminderInputError('That reminder time has passed. Choose fewer minutes before the event.');
    return at;
  };

  const readTask = deps.readRecord ? (id: string) => {
    const record = deps.readRecord!('task', id);
    return record?._kind === 'task' ? record : null;
  } : undefined;
  const deadlineTime = (ref: ReminderRecordReference | undefined, lead: number, current: number): number => {
    if (!isReminderLeadMinutes(lead)) throw new ReminderInputError('Choose a positive number of minutes before the deadline.');
    const saved = readReminderTaskDeadline(ref, readTask);
    if ('issue' in saved) {
      if (saved.issue === 'task_unavailable' || saved.issue === 'task_completed')
        throw new ReminderInputError('Choose an open saved Recued task for this reminder.');
      throw new ReminderInputError(reminderTaskDeadlineIssueText(saved.issue));
    }
    const at = taskDeadlineReminderTime(saved.dueAt, lead);
    if (at < current) throw new ReminderInputError('That reminder time has passed. Choose fewer minutes before the deadline.');
    return at;
  };

  return {
    ...createReminderTriageDispatchers(deps, view),
    reminderCreate: async (input) => {
      const current = now();
      const zone = deps.timeZone();
      const text = cleanText(input.text);
      const record_ref = input.record_ref === undefined ? undefined : readReminderRecordReference(input.record_ref);
      if (input.record_ref !== undefined && !record_ref) throw new ReminderInputError('The linked record reference is invalid. Reopen the record.');
      const mail_ref = input.mail_ref === undefined ? undefined : readReminderMailReference(input.mail_ref);
      if (input.mail_ref !== undefined && !mail_ref || mail_ref && record_ref) throw new ReminderInputError('Choose one valid saved email or work record for this reminder.');
      if (input.only_if_task_open && !isLocalTaskReminderReference(record_ref)) {
        throw new ReminderInputError('Choose a local task to set a reminder that checks whether it is still open.');
      }
      const details = { text, at: input.at, ...(record_ref ? { record_ref } : {}), ...(mail_ref ? { mail_ref } : {}),
        ...(input.only_if_task_open ? { only_if_task_open: true as const } : {}) };
      const previous = input.creation_id ? deps.store.findCreated(input.creation_id, details) : undefined;
      if (!previous) {
        checkTime(input.at, current, zone);
        if (record_ref) {
          if (!deps.readRecord) throw new ReminderInputError('This server cannot link reminders to saved records. Update the server.');
          const record = deps.readRecord(record_ref.kind, record_ref.id);
          if (!record || record._kind !== record_ref.kind || record.id !== record_ref.id || record.source_id !== record_ref.source_id
            || (record.source_record_id ?? null) !== record_ref.source_record_id || record.created_at !== record_ref.created_at
            || record.deleted_at != null || record.sync_state !== 'live' || record.pending_write)
            throw new ReminderInputError('This linked record was removed, replaced, or could not be confirmed. Reopen it before setting a reminder.');
        }
        if (mail_ref) {
          const saved = deps.readMail?.(mail_ref);
          if (!saved || !sameReminderMailReference(mail_ref, saved))
            throw new ReminderInputError('This email or mailbox was removed or replaced. Reopen it before setting a reminder.');
        }
      }
      const reminder = previous ?? deps.store.create(
        { ...details, time_zone: zone, origin: input.origin ?? {},
          ...(input.creation_id ? { creation_id: input.creation_id } : {}) },
        current,
      );
      return created(reminder, current, zone);
    },
    ...(calendar ? { reminderCreateForEvent: async (input: ReminderEventCreateRequest) => {
      const current = now();
      const zone = deps.timeZone();
      const text = cleanText(input.text);
      const event_anchor = { ...input.event, lead_minutes: input.lead_minutes };
      const previous = deps.store.findCreated(input.creation_id, { text, event_anchor });
      const reminder = previous
        ? refreshCalendarReminder(deps.store, calendar, previous, current) ?? previous
        : deps.store.create({
        text, at: eventTime(event_anchor, current), time_zone: zone, event_anchor,
        origin: { channel: 'manual' }, creation_id: input.creation_id,
      }, current);
      return created(reminder, current, zone);
    } } : {}),
    ...(readTask ? { reminderCreateForTaskDeadline: async (input: ReminderTaskDeadlineCreateRequest) => {
      const current = now();
      const zone = deps.timeZone();
      const text = cleanText(input.text);
      const record_ref = readReminderRecordReference(input.record_ref);
      if (!isLocalTaskReminderReference(record_ref) || !isReminderLeadMinutes(input.lead_minutes)) {
        throw new ReminderInputError('Choose a saved Recued task and a positive number of minutes before its deadline.');
      }
      const details = { text, record_ref, task_deadline_lead_minutes: input.lead_minutes, only_if_task_open: true as const };
      const previous = deps.store.findCreated(input.creation_id, details);
      const saved = previous ?? deps.store.create({ ...details, at: deadlineTime(record_ref, input.lead_minutes, current), time_zone: zone,
        origin: { channel: 'manual' }, creation_id: input.creation_id }, current);
      const reminder = refreshTaskDeadlineReminder(deps.store, readTask, saved, current) ?? deps.store.get(saved.reminder_id) ?? saved;
      return created(reminder, current, zone);
    } } : {}),

    reminderGet: async (input) => {
      const current = now();
      let reminder = deps.store.get(input.reminder_id);
      if (calendar && reminder) reminder = refreshCalendarReminder(deps.store, calendar, reminder, current) ?? deps.store.get(input.reminder_id);
      if (reminder?.task_deadline_lead_minutes) {
        reminder = refreshTaskDeadlineReminder(deps.store, readTask, reminder, current) ?? deps.store.get(input.reminder_id);
      }
      return { reminder: reminder === null ? null : view(reminder, current) };
    },

    reminderList: async (input) => {
      const current = now();
      if (calendar) {
        for (const row of deps.store.pendingEvents()) refreshCalendarReminder(deps.store, calendar, row, current);
      }
      if (readTask) {
        for (const row of deps.store.pendingTaskDeadlines()) refreshTaskDeadlineReminder(deps.store, readTask, row, current);
      }
      const limit = Math.min(Math.max(Math.trunc(input.limit ?? LIST_DEFAULT), 1), LIST_MAX);
      const page = input.page === undefined ? undefined : input.page.state === undefined
        ? deps.store.pagePending({ ...input.page, limit })
        : deps.store.pageSearch({ ...input.page, state: input.page.state, history_since: current - REMINDER_HISTORY_MS, limit });
      const reminders = (page?.reminders ?? deps.store.listPending(limit)).map((r) => view(r, current));
      const ref = input.page?.record_ref;
      const mail = input.page?.mail_ref;
      const history = input.include_delivered === true ? ref || mail
        ? deps.store.pageSearch({ ...(ref ? { record_ref: ref } : {}), ...(mail ? { mail_ref: mail } : {}),
          history_only: true, state: 'all', history_since: current - REMINDER_HISTORY_MS, limit }).reminders
        : deps.store.listHistory(limit) : undefined;
      return {
        reminders,
        ...(deps.readRecord ? { record_links_supported: true as const, task_open_condition_supported: true as const } : {}),
        ...(readTask ? { task_deadline_supported: true as const } : {}),
        ...(deps.readMail ? { mail_links_supported: true as const } : {}),
        count: deps.store.countPending(),
        ...(page ? { page: { matched_count: page.matched_count, next_cursor: page.next_cursor,
          ...(ref ? { record_ref: ref } : {}),
          ...(mail ? { mail_ref: mail } : {}),
          ...(input.page?.history_only ? { history_only: true as const } : {}),
          ...(input.page?.state !== undefined ? { state: input.page.state } : {}) } } : {}),
        ...(history
          ? { delivered: history.map((r) => view(r, current)) }
          : {}),
      };
    },

    reminderUpdate: async (input) => {
      const current = now();
      const existing = deps.store.get(input.reminder_id);
      if (existing === null) return { updated: false, reason: 'not_found', message: NOT_FOUND };
      if (existing.clock) throw new ReminderInputError('This reminder belongs to a clock. Edit its schedule in Yours.');
      if (existing.state !== 'pending') {
        return {
          updated: false, reason: 'not_pending', reminder: view(existing, current),
          message: notPending(existing, 'changed'),
        };
      }
      const zone = existing.time_zone ?? deps.timeZone();
      const patch: { text?: string; at?: number } = {};
      if (input.text !== undefined) patch.text = cleanText(input.text);
      if (input.at !== undefined) {
        if (existing.event_anchor) throw new ReminderInputError('Change the lead time in minutes for this calendar reminder.');
        if (existing.task_deadline_lead_minutes) throw new ReminderInputError('Change the lead time in minutes for this deadline reminder.');
        checkTime(input.at, current, zone);
        patch.at = input.at;
      }
      let updated: Reminder | null;
      if (input.lead_minutes !== undefined) {
        if (existing.event_anchor) {
          const anchor = { ...existing.event_anchor, lead_minutes: input.lead_minutes };
          updated = deps.store.updateEvent(existing, { ...patch, at: eventTime(anchor, current), lead_minutes: anchor.lead_minutes }, current);
        } else if (existing.task_deadline_lead_minutes) {
          const at = deadlineTime(existing.record_ref, input.lead_minutes, current);
          updated = deps.store.updateTaskDeadline(existing, { ...patch, at, lead_minutes: input.lead_minutes }, current);
        } else throw new ReminderInputError('Choose a date and time for this reminder.');
      } else {
        updated = deps.store.update(input.reminder_id, patch, current);
      }
      if (updated?.task_deadline_lead_minutes) updated = refreshTaskDeadlineReminder(deps.store, readTask, updated, current);
      if (updated === null) {
        // The reminder can become terminal between the read and the write.
        const now_ = deps.store.get(input.reminder_id);
        return {
          updated: false, reason: 'not_pending',
          message: now_ !== null ? notPending(now_, 'changed') : NOT_FOUND,
        };
      }
      const shown = view(updated, current);
      const note = updated.task_deadline_issue ? reminderTaskDeadlineIssueText(updated.task_deadline_issue)
        : quietNote(updated.at, zone, current, updated.event_anchor);
      return {
        updated: true, reminder: shown, when: shown.when,
        ...(note !== undefined ? { quiet_hours_note: note } : {}),
        message: `Changed: ${shown.when}${note !== undefined ? `. ${note}` : '.'}`,
      };
    },

    reminderCancel: async (input) => {
      const current = now();
      const existing = deps.store.get(input.reminder_id);
      if (existing === null) return { cancelled: false, reason: 'not_found', message: NOT_FOUND };
      const cancelled = deps.store.cancel(input.reminder_id, current);
      if (cancelled === null) {
        const now_ = deps.store.get(input.reminder_id) ?? existing;
        return {
          cancelled: false, reason: 'not_pending', reminder: view(now_, current),
          message: now_.state === 'cancelled' ? 'That reminder was already cancelled.' : notPending(now_, 'cancelled'),
        };
      }
      return { cancelled: true, reminder: view(cancelled, current), message: 'Cancelled: it will not ring.' };
    },
  };
};
