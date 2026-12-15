/** The owner's Automation alarms and Data → Reminders use the same dispatchers.
 *
 *  ⛔ OWNER-ONLY, AND THE SAME ANSWERS AS THE OPS. `reminder.` is an MCP reserved
 *  prefix, so no door reaches these; a door reaches reminders only through the
 *  `core.reminder.*` op grants. Both run the one set of dispatchers, so the list
 *  on the screen and chat's "My reminders" word a time, refuse a passed one and
 *  say what happened in the same words. */

import { RpcError, isReminderState, readReminderRecordReference, readReminderMailReference, isLocalTaskReminderReference, isReminderLeadMinutes,
  readReminderEventReference, isReminderEventLead, REMINDER_TRIAGE_MAX, type ReminderTriageAction } from '@recued/contracts';
import type { HandlerSlice, ServerRpcRegistry, ReminderListPageInput, TaskReadyReminderReference } from '@recued/contracts';

import type { WsClient } from '../ws-server.js';
import { ReminderInputError, type ReminderDispatchers } from './reminder-service.js';
import { ReminderCreationConflictError, ReminderLimitError } from '../storage/reminder-store.js';
import type { TaskReadyReminders } from './task-ready-reminders.js';
import type { ReminderFollowUps } from './reminder-follow-ups.js';

type ReminderMethods = 'reminder.triage.preview' | 'reminder.triage.apply' | 'reminder.create' | 'reminder.create_for_event' | 'reminder.create_if_task_open' | 'reminder.create_for_task_deadline'
  | 'reminder.list' | 'reminder.get' | 'reminder.follow_up.create' | 'reminder.update' | 'reminder.cancel'
  | 'reminder.task_ready.get' | 'reminder.task_ready.set';

export interface ReminderRpcDeps {
  dispatchers: ReminderDispatchers;
  taskReady?: TaskReadyReminders;
  followUps?: ReminderFollowUps;
}

/** The owner's webclient only, as the Data screens' other rpc are: never a
 *  Bridge, the CLI or MCP. */
const requireClient = (client: WsClient): void => {
  if (!client.instance_id || client.client_kind !== 'webclient') {
    throw new RpcError('unauthorized', 'Reminders require a paired webclient.', 401);
  }
};

const requireId = (raw: unknown, method: string): string => {
  const id = (raw as { reminder_id?: unknown } | undefined)?.reminder_id;
  if (typeof id !== 'string' || id.length === 0) {
    throw new RpcError('bad_request', `${method}: reminder_id is required`);
  }
  return id;
};

const listPage = (value: unknown): ReminderListPageInput => {
  const fail = (message: string): never => { throw new RpcError('bad_request', message); };
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return fail('Reminder search needs valid filters.');
  const raw = value as Record<string, unknown>;
  const record_ref = raw.record_ref === undefined ? undefined : readReminderRecordReference(raw.record_ref);
  if (raw.record_ref !== undefined && !record_ref) return fail('Choose a valid saved task or commitment for this reminder search.');
  const mail_ref = raw.mail_ref === undefined ? undefined : readReminderMailReference(raw.mail_ref);
  if (raw.mail_ref !== undefined && !mail_ref || mail_ref && record_ref) return fail('Choose one valid saved email or work record for this reminder search.');
  if (raw.history_only !== undefined && raw.history_only !== true || raw.history_only === true && raw.state !== 'all')
    return fail('Reminder history requires all statuses.');
  if (raw.query !== undefined && (typeof raw.query !== 'string' || raw.query.length > 200)) return fail('Reminder search must be text of at most 200 characters.');
  if (raw.state !== undefined && raw.state !== 'all' && !isReminderState(raw.state)) return fail('Choose a valid reminder status.');
  const instant = (at: unknown): at is number => typeof at === 'number' && Number.isFinite(at) && Math.abs(at) <= 8.64e15;
  if (raw.from !== undefined && !instant(raw.from) || raw.before !== undefined && !instant(raw.before)) return fail('Reminder dates must be valid instants.');
  if (typeof raw.from === 'number' && typeof raw.before === 'number' && raw.from >= raw.before) return fail('The last reminder date must follow the first.');
  let cursor: ReminderListPageInput['cursor'];
  if (raw.cursor !== undefined) {
    if (raw.cursor === null || typeof raw.cursor !== 'object' || Array.isArray(raw.cursor)) return fail('The reminder page is invalid. Refresh the list.');
    const row = raw.cursor as Record<string, unknown>;
    if (!instant(row.at) || typeof row.reminder_id !== 'string' || !row.reminder_id || row.reminder_id.length > 128) return fail('The reminder page is invalid. Refresh the list.');
    cursor = { at: row.at, reminder_id: row.reminder_id };
  }
  return {
    ...(record_ref ? { record_ref } : {}),
    ...(mail_ref ? { mail_ref } : {}),
    ...(raw.history_only === true ? { history_only: true as const } : {}),
    ...(typeof raw.query === 'string' ? { query: raw.query.trim() } : {}),
    ...(raw.state === 'all' || isReminderState(raw.state) ? { state: raw.state } : {}),
    ...(typeof raw.from === 'number' ? { from: raw.from } : {}),
    ...(typeof raw.before === 'number' ? { before: raw.before } : {}),
    ...(cursor ? { cursor } : {}),
  };
};

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RpcError('bad_request', 'Choose valid reminder changes.');
  return value as Record<string, unknown>;
};
const validToken = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const taskReference = (value: unknown): TaskReadyReminderReference => {
  const ref = readReminderRecordReference(value);
  if (ref?.kind !== 'task') throw new RpcError('bad_request', 'Choose a valid saved task.');
  return { ...ref, kind: 'task' };
};
const triageAction = (value: unknown): ReminderTriageAction => {
  const row = object(value);
  if (row.kind === 'cancel') return { kind: 'cancel' };
  if (row.kind !== 'move' || typeof row.at !== 'number' || !Number.isSafeInteger(row.at) || Math.abs(row.at) > 8.64e15
    || typeof row.time_zone !== 'string' || !row.time_zone || row.time_zone.length > 128)
    throw new RpcError('bad_request', 'Choose a valid future reminder time and time zone.');
  try { new Intl.DateTimeFormat('en', { timeZone: row.time_zone }).format(0); }
  catch { throw new RpcError('bad_request', 'Choose a valid reminder time zone.'); }
  return { kind: 'move', at: row.at, time_zone: row.time_zone };
};

/** A refusal the owner can act on (a passed time, no words) reads as itself. */
const asRpcError = (err: unknown): never => {
  if (err instanceof ReminderCreationConflictError) throw new RpcError('conflict', err.message, 409);
  if (err instanceof ReminderInputError || err instanceof ReminderLimitError) throw new RpcError('bad_request', err.message);
  throw err;
};

export const makeReminderHandlers = (
  deps: ReminderRpcDeps | undefined,
): HandlerSlice<ServerRpcRegistry, ReminderMethods, WsClient> | undefined => {
  if (!deps) return undefined;
  const { dispatchers, taskReady, followUps } = deps;
  const create = async (args: unknown, client: WsClient, onlyIfTaskOpen = false) => {
    requireClient(client);
    const input = object(args);
    if (typeof input.text !== 'string') throw new RpcError('bad_request', 'An alarm needs words to say.');
    if (typeof input.at !== 'number' || !Number.isFinite(input.at)) throw new RpcError('bad_request', 'An alarm needs a valid time.');
    if (typeof input.creation_id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.creation_id)) {
      throw new RpcError('bad_request', 'An alarm needs a stable creation ID.');
    }
    const record_ref = input.record_ref === undefined ? undefined : readReminderRecordReference(input.record_ref);
    if (input.record_ref !== undefined && !record_ref) throw new RpcError('bad_request', 'Choose a valid saved task or commitment for this reminder.');
    const mail_ref = input.mail_ref === undefined ? undefined : readReminderMailReference(input.mail_ref);
    if (input.mail_ref !== undefined && !mail_ref || mail_ref && record_ref) {
      throw new RpcError('bad_request', 'Choose one valid saved email or work record for this reminder.');
    }
    if (input.only_if_task_open !== undefined && (!onlyIfTaskOpen || input.only_if_task_open !== true)) {
      throw new RpcError('bad_request', 'Choose the task reminder action to set this delivery condition.');
    }
    return dispatchers.reminderCreate({ text: input.text, at: input.at, ...(record_ref ? { record_ref } : {}),
      ...(mail_ref ? { mail_ref } : {}), ...(onlyIfTaskOpen ? { only_if_task_open: true } : {}),
      creation_id: JSON.stringify([client.instance_id, input.creation_id]), origin: { channel: 'manual' } }).catch(asRpcError);
  };
  return {
    methods: ['reminder.triage.preview', 'reminder.triage.apply', 'reminder.create', 'reminder.create_for_event', 'reminder.create_if_task_open', 'reminder.create_for_task_deadline',
      'reminder.list', 'reminder.get', 'reminder.follow_up.create', 'reminder.update', 'reminder.cancel',
      'reminder.task_ready.get', 'reminder.task_ready.set'],
    handlers: {
      'reminder.triage.preview': async (args, client) => {
        requireClient(client);
        const raw = object(args), action = triageAction(raw.action), ids = raw.reminder_ids;
        if (!Array.isArray(ids) || !ids.length || ids.length > REMINDER_TRIAGE_MAX
          || ids.some(id => !validToken(id)) || new Set(ids).size !== ids.length)
          throw new RpcError('bad_request', `Select between 1 and ${REMINDER_TRIAGE_MAX} different reminders.`);
        return dispatchers.reminderTriagePreview({ reminder_ids: ids as string[], action }).catch(asRpcError);
      },
      'reminder.triage.apply': async (args, client) => {
        requireClient(client);
        const raw = object(args), action = triageAction(raw.action), items = raw.items;
        if (!validToken(raw.request_id) || !Array.isArray(items) || !items.length || items.length > REMINDER_TRIAGE_MAX)
          throw new RpcError('bad_request', 'Choose a bounded, reviewed reminder selection.');
        const checked = items.map(value => {
          const item = object(value);
          if (!validToken(item.reminder_id) || typeof item.review_token !== 'string' || !/^[a-f0-9]{64}$/.test(item.review_token))
            throw new RpcError('bad_request', 'Review these reminders before applying changes.');
          return { reminder_id: item.reminder_id, review_token: item.review_token };
        });
        if (new Set(checked.map(row => row.reminder_id)).size !== checked.length)
          throw new RpcError('bad_request', 'Select each reminder once.');
        return dispatchers.reminderTriageApply({ request_id: JSON.stringify([client.instance_id, raw.request_id]), action, items: checked });
      },
      'reminder.create': (args, client) => create(args, client),
      'reminder.create_if_task_open': (args, client) => create(args, client, true),
      'reminder.create_for_task_deadline': async (args, client) => {
        requireClient(client);
        if (!dispatchers.reminderCreateForTaskDeadline) throw new RpcError('not_configured', 'Task deadline reminders are unavailable on this server.', 501);
        const raw = object(args), record_ref = readReminderRecordReference(raw.record_ref);
        if (!isLocalTaskReminderReference(record_ref) || !isReminderLeadMinutes(raw.lead_minutes)
          || !validToken(raw.creation_id) || typeof raw.text !== 'string'
          || Object.keys(raw).some(key => !['record_ref', 'lead_minutes', 'creation_id', 'text'].includes(key))) {
          throw new RpcError('bad_request', 'Choose a saved Recued task, a message and a positive number of minutes before the deadline.');
        }
        return dispatchers.reminderCreateForTaskDeadline({ record_ref, text: raw.text, lead_minutes: raw.lead_minutes,
          creation_id: JSON.stringify([client.instance_id, raw.creation_id]) }).catch(asRpcError);
      },
      'reminder.create_for_event': async (args, client) => {
        requireClient(client);
        if (!dispatchers.reminderCreateForEvent) throw new RpcError('not_configured', 'Calendar reminders are unavailable on this server.', 501);
        const raw = object(args);
        const event = readReminderEventReference(raw.event);
        if (!event || !isReminderEventLead(raw.lead_minutes) || !validToken(raw.creation_id) || typeof raw.text !== 'string') {
          throw new RpcError('bad_request', 'Choose a saved event, a message and a positive number of minutes before it.');
        }
        return dispatchers.reminderCreateForEvent({
          event, text: raw.text, lead_minutes: raw.lead_minutes,
          creation_id: JSON.stringify([client.instance_id, raw.creation_id]),
        }).catch(asRpcError);
      },
      'reminder.list': async (args, client) => {
        requireClient(client);
        const input = (args ?? {}) as { include_delivered?: unknown; limit?: unknown; page?: unknown };
        return dispatchers.reminderList({
          ...(input.include_delivered === true ? { include_delivered: true } : {}),
          ...(typeof input.limit === 'number' && Number.isFinite(input.limit) ? { limit: input.limit } : {}),
          ...(input.page !== undefined ? { page: listPage(input.page) } : {}),
        });
      },
      'reminder.get': async (args, client) => {
        requireClient(client);
        const reminder_id = requireId(args, 'reminder.get');
        if (reminder_id.length > 128) throw new RpcError('bad_request', 'The reminder ID is too long.');
        const result = await dispatchers.reminderGet({ reminder_id });
        if (!result.reminder) return result;
        const follow_up = followUps?.status(result.reminder);
        return follow_up ? { reminder: { ...result.reminder, follow_up } } : result;
      },
      'reminder.follow_up.create': async (args, client) => {
        requireClient(client);
        if (!followUps) throw new RpcError('not_configured', 'Reminder follow-up tasks are unavailable.', 501);
        if (!validToken(args?.reminder_id)) throw new RpcError('bad_request', 'Choose a valid reminder.');
        return followUps.create(args);
      },
      'reminder.task_ready.get': async (args, client) => {
        requireClient(client);
        if (!taskReady) throw new RpcError('not_configured', 'Task readiness reminders are unavailable.', 501);
        return taskReady.get(taskReference(object(args).record_ref));
      },
      'reminder.task_ready.set': async (args, client) => {
        requireClient(client);
        if (!taskReady) throw new RpcError('not_configured', 'Task readiness reminders are unavailable.', 501);
        const raw = object(args);
        const record_ref = taskReference(raw.record_ref);
        if (raw.action === 'arm' && (raw.expected_watch_id === null || validToken(raw.expected_watch_id))) {
          return taskReady.set({ record_ref, action: 'arm', expected_watch_id: raw.expected_watch_id });
        }
        if (raw.action === 'cancel' && validToken(raw.watch_id)) {
          return taskReady.set({ record_ref, action: 'cancel', watch_id: raw.watch_id });
        }
        throw new RpcError('bad_request', 'Choose a valid task reminder action.');
      },
      'reminder.update': async (args, client) => {
        requireClient(client);
        const reminder_id = requireId(args, 'reminder.update');
        const input = object(args);
        const patch: Parameters<ReminderDispatchers['reminderUpdate']>[0] = { reminder_id };
        if (input.text !== undefined) {
          if (typeof input.text !== 'string') throw new RpcError('bad_request', 'A reminder needs words to say.');
          patch.text = input.text;
        }
        if (input.at !== undefined) {
          if (typeof input.at !== 'number' || !Number.isFinite(input.at)) throw new RpcError('bad_request', 'A reminder needs a valid time.');
          patch.at = input.at;
        }
        if (input.lead_minutes !== undefined) {
          if (patch.at !== undefined || !isReminderEventLead(input.lead_minutes))
            throw new RpcError('bad_request', 'Choose a positive number of minutes before the event.');
          patch.lead_minutes = input.lead_minutes;
        }
        if (patch.text === undefined && patch.at === undefined && patch.lead_minutes === undefined) {
          throw new RpcError('bad_request', 'reminder.update: give a new text, a new time, or both');
        }
        return dispatchers.reminderUpdate(patch).catch(asRpcError);
      },
      'reminder.cancel': async (args, client) => {
        requireClient(client);
        return dispatchers.reminderCancel({ reminder_id: requireId(args, 'reminder.cancel') });
      },
    },
  };
};
