import {
  type Task, type TaskReadyReminderGetRequest, type TaskReadyReminderReference,
  type TaskReadyReminderSetRequest, type TaskReadyReminderStatus,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { reminderRecordReference } from './work-reminder.js';

export interface TaskReadyReminderCallers {
  get(args: TaskReadyReminderGetRequest): Promise<TaskReadyReminderStatus>;
  set(args: TaskReadyReminderSetRequest): Promise<TaskReadyReminderStatus>;
}

interface Visit {
  key: string;
  ref: TaskReadyReminderReference;
  current(): boolean;
  status?: TaskReadyReminderStatus;
  busy: 'read' | 'write' | null;
  unsupported?: boolean;
  error?: string;
}

export const createTaskReadyReminder = (callers: TaskReadyReminderCallers | undefined, changed: () => void) => {
  let visit: Visit | undefined;
  const owns = (owner: Visit): boolean => visit === owner && owner.current();

  const load = async (owner: Visit, change?: TaskReadyReminderSetRequest, repaint = true): Promise<void> => {
    if (!callers || !owns(owner) || owner.busy || owner.unsupported) return;
    owner.busy = change ? 'write' : 'read';
    if (repaint) changed();
    try {
      await Promise.resolve();
      if (!owns(owner)) return;
      owner.status = await (change ? callers.set(change) : callers.get({ record_ref: owner.ref }));
      owner.error = undefined;
    } catch (error) {
      const { code, copy } = classifyRpcError(error);
      owner.unsupported = code === 'unknown_method' || code === 'not_configured';
      owner.status = undefined;
      if (!owner.unsupported) owner.error = change ? copy || 'Could not confirm the reminder change.' : 'Could not check the reminder.';
    } finally {
      owner.busy = null;
      if (owns(owner)) changed();
    }
  };

  return {
    sync() { if (visit && !visit.current()) visit = undefined; },
    initialReadPending: () => Boolean(visit?.busy && !visit.status && !visit.error),
    hasInFlightWork: () => visit?.busy === 'write',
    render(task: Task & { _kind: 'task' }, context: { visit: string; current(): boolean }, blocked: boolean): string {
      if (!callers || (!task.blocks_task_ids.length && !task.commitment_blockers?.length) || !context.current()) return '';
      const ref = { ...reminderRecordReference(task), kind: 'task' as const };
      const key = JSON.stringify([context.visit, ref]);
      if (!visit || visit.key !== key) {
        visit = { key, ref, current: context.current, busy: null };
        void load(visit, undefined, false);
      }
      if (visit.unsupported) return '';
      const { status, error, busy } = visit;
      const button = (action: string, label: string) => `<button type="button" class="work-entity-dialog-cancel"
        data-action="task-ready-reminder-${action}" data-task-focus="ready-reminder"${blocked || busy ? ' aria-disabled="true"' : ''}>${label}</button>`;
      let control = '';
      if (status?.watch?.state === 'waiting') {
        control = `<span role="status">Reminder set</span> ${button('cancel', 'Stop reminder')}`;
      } else {
        if (status?.watch?.state === 'delivered') control = `<span role="status"${status.can_arm ? '' : ' tabindex="-1" data-task-focus="ready-reminder"'}>Reminder sent</span> `;
        if (status?.can_arm) control += button('arm', 'Remind me when this is ready');
        else if (status?.watch?.state === 'cancelled') control = '<span role="status" tabindex="-1" data-task-focus="ready-reminder">Reminder stopped</span>';
      }
      if (error) control = `<span role="alert">${e(error)}</span> ${button('retry', 'Check reminder status')}`;
      return control ? `<div data-task-ready-reminder${busy ? ' aria-busy="true"' : ''}>${control}</div>` : '';
    },
    handle(action: string) {
      const owner = visit;
      if (!owner || !owns(owner)) return;
      const watch = owner.status?.watch;
      if (action === 'task-ready-reminder-arm' && owner.status?.can_arm) {
        void load(owner, { record_ref: owner.ref, action: 'arm', expected_watch_id: watch?.watch_id ?? null });
      } else if (action === 'task-ready-reminder-cancel' && watch?.state === 'waiting') {
        void load(owner, { record_ref: owner.ref, action: 'cancel', watch_id: watch.watch_id });
      } else if (action === 'task-ready-reminder-retry') {
        void load(owner);
      }
    },
  };
};
