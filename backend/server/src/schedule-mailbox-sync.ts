import {
  mailAccountCapabilities,
  RpcError,
  type ScheduleMailboxSyncRequirement,
  type ScheduleMailboxSyncSkip,
} from '@recued/contracts';
import { nextScheduleMatch, scheduleHandledThrough, type Schedule } from '@recued/scheduler';
import type { CollectionInstanceStore } from './collections/instance-store.js';
import type { ScheduleStore } from './schedule-store.js';

export type ScheduleMailboxSyncReader = (slug: string) => {
  incarnation: string;
  healthy: boolean;
  initial_sync_complete: boolean;
  last_synced_at: number | null;
} | null;

export const createScheduleMailboxSyncReader = (instances: CollectionInstanceStore): ScheduleMailboxSyncReader =>
  slug => {
    const row = instances.get('mail', slug);
    const incarnation = instances.getIncarnation?.('mail', slug);
    if (!row || !incarnation || !mailAccountCapabilities(row.adapter_type).receive_capable) return null;
    return {
      incarnation,
      healthy: row.auth_state === 'healthy',
      initial_sync_complete: row.backfill_complete,
      last_synced_at: row.last_synced_at,
    };
  };

const validAge = (minutes: unknown): minutes is number =>
  typeof minutes === 'number' && Number.isSafeInteger(minutes) && minutes > 0 && Number.isSafeInteger(minutes * 60_000);

export const readScheduleMailboxSyncRequirement = (
  value: unknown, mode: Schedule['mode'], readMailbox: ScheduleMailboxSyncReader | undefined,
): ScheduleMailboxSyncRequirement | null => {
  if (value === null) return null;
  const rule = value as Partial<ScheduleMailboxSyncRequirement> | undefined;
  if (!rule || typeof rule.slug !== 'string' || !rule.slug || typeof rule.incarnation !== 'string'
    || !rule.incarnation || !validAge(rule.max_age_minutes)) {
    throw new RpcError('bad_request', 'Choose a mailbox and a positive whole number of minutes.', 400);
  }
  if (mode === 'one_shot') throw new RpcError('bad_request', 'Only recurring schedules can require a recent mailbox sync.', 400);
  if (!readMailbox) throw new RpcError('not_configured', 'Mailbox sync checks are unavailable on this server.', 501);
  if (readMailbox(rule.slug)?.incarnation !== rule.incarnation) {
    throw new RpcError('conflict', 'This mailbox changed. Reload the list and choose it again.', 409);
  }
  return { slug: rule.slug, incarnation: rule.incarnation, max_age_minutes: rule.max_age_minutes };
};

const skipReason = (
  rule: ScheduleMailboxSyncRequirement, mailbox: ReturnType<ScheduleMailboxSyncReader>, now: number,
): ScheduleMailboxSyncSkip['reason'] | null => {
  if (!mailbox || mailbox.incarnation !== rule.incarnation) return 'mailbox_unavailable';
  if (!mailbox.healthy) return 'sync_unhealthy';
  const lastSync = mailbox.last_synced_at;
  if (!mailbox.initial_sync_complete || lastSync === null) return 'initial_sync';
  if (!Number.isSafeInteger(lastSync) || !validAge(rule.max_age_minutes)
    || lastSync > now || now - lastSync > rule.max_age_minutes * 60_000) return 'sync_too_old';
  return null;
};

/** Before regular, catch-up or reviewed admission, check the same mailbox.
 * Keep the last actual run and use a separate cursor to retire the skipped slot. */
export const skipScheduleForMailboxSync = (
  store: ScheduleStore, schedule: Schedule, at: number, now: number,
  readMailbox: ScheduleMailboxSyncReader | undefined, serverTimeZone?: string,
): boolean => {
  const rule = schedule.mailbox_sync;
  if (!rule) return false;
  let mailbox: ReturnType<ScheduleMailboxSyncReader> = null;
  try {
    mailbox = readMailbox?.(rule.slug) ?? null;
  } catch {
    // A status read failure cannot grant permission to start unattended work.
  }
  const reason = skipReason(rule, mailbox, now);
  if (reason === null) return false;
  const through = scheduleHandledThrough(schedule);
  if (through === null || through < at) {
    store.updateRun(schedule.schedule_id, {
      mailbox_sync_skip: { at, slug: rule.slug, reason,
        last_synced_at: mailbox?.incarnation === rule.incarnation ? mailbox.last_synced_at : null },
      last_status: 'skipped',
      last_error: null,
      next_run_at: nextScheduleMatch(schedule, at + 60_000, serverTimeZone),
      missed_answer: undefined,
    });
  }
  return true;
};
