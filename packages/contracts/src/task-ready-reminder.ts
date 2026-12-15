import type { ReminderRecordReference } from './reminder.js';
import type { SourceRegistration } from './source-primitive.js';
import type { WorkEntitySourceFreshness } from './work-entity-sources.js';

export type TaskReadyReminderReference = ReminderRecordReference & { kind: 'task' };

export interface TaskReadyReminderGetRequest {
  record_ref: TaskReadyReminderReference;
}

export type TaskReadyReminderSetRequest = TaskReadyReminderGetRequest & (
  | { action: 'arm'; expected_watch_id: string | null }
  | { action: 'cancel'; watch_id: string }
);

export interface TaskReadyReminderStatus {
  watch: { watch_id: string; state: 'waiting' | 'delivered' | 'cancelled' } | null;
  can_arm: boolean;
}

/** The task reader and the server both wait for current source evidence. */
export const taskSourceStatus = (
  sourceId: string,
  fresh: WorkEntitySourceFreshness | undefined,
  sources: readonly SourceRegistration[],
  now: number,
): { current: boolean; expiresAt?: number } => {
  const expiresAt = fresh?.state === 'fresh' && fresh.last_success_at != null && fresh.stale_after_ms !== undefined
    ? fresh.last_success_at + fresh.stale_after_ms : undefined;
  return {
    current: fresh
      ? fresh.source_id === sourceId && ['local', 'fresh', 'read_through'].includes(fresh.state)
        && fresh.list_complete !== false && (expiresAt === undefined || now <= expiresAt)
      : sources.some(source => source.id === sourceId && source.source_kind === 'builtin'),
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
};
