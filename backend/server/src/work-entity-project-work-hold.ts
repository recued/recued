import type Database from 'better-sqlite3';
import {
  RECUED_BUILTIN_SOURCE_ID, RpcError, type Project, type ProjectWorkHoldApplyRequest, type ProjectWorkHoldReceipt,
  type ProjectWorkHoldReminder, type ProjectWorkHoldReview, type ProjectWorkHoldReviewRequest,
  type ProjectWorkHoldTarget, type ProjectWorkHoldTask, type Reminder, type Task,
} from '@recued/contracts';
import { commitLocalTransaction } from './local-transaction.js';
import { reminderRevision } from './reminders/reminder-revision.js';
import {
  deadlineForTask, refreshTaskDeadlineReminder, skipElapsedProjectDeadline, taskDeadlineReminderTime,
} from './reminders/task-deadline-reminders.js';
import { readReminderTask } from './reminders/task-open-reminder.js';
import { resourceReviewHash } from './resource-review.js';
import type { ReminderStore } from './storage/reminder-store.js';
import { PROJECT_TABLE, type WorkEntityStore } from './storage/work-entity-store.js';

const PROJECT_SOURCE = RECUED_BUILTIN_SOURCE_ID('project');
const TASK_SOURCE = RECUED_BUILTIN_SOURCE_ID('task');
const PAGE_SIZE = 40;
const READ_BATCH = 200;
const changed = () => new RpcError('resource_changed', 'This project or its reminders changed. Review the current work again.', 409);

const validateTarget = (input: ProjectWorkHoldTarget): ProjectWorkHoldTarget => {
  if (typeof input?.project_id !== 'string' || !input.project_id.trim() || input.project_id.length > 2_048
    || !Number.isSafeInteger(input.project_created_at) || input.project_created_at < 0
    || (input.action !== 'hold' && input.action !== 'resume')) {
    throw new RpcError('bad_request', 'Open a Recued project and choose whether to hold or resume its work.', 400);
  }
  return { project_id: input.project_id, project_created_at: input.project_created_at, action: input.action };
};

type DeadlineChange = { reminder: Reminder; preview: ProjectWorkHoldReminder };

export const createProjectWorkHold = (deps: {
  db: Database.Database;
  work: WorkEntityStore;
  reminders: Pick<ReminderStore, 'pendingTaskDeadlines' | 'get' | 'updateTaskDeadline' | 'markSkipped'>;
  retireQueued?: (matches: (reminderId: string) => boolean) => void;
  now?: () => number;
}) => {
  const { db, work, reminders } = deps;
  const now = deps.now ?? Date.now;
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_work_hold_receipts (
      request_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, request_hash TEXT NOT NULL, result_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_project_work_hold_receipts ON project_work_hold_receipts(project_id);
    CREATE TRIGGER IF NOT EXISTS delete_project_work_holds AFTER DELETE ON ${PROJECT_TABLE}
      BEGIN DELETE FROM project_work_hold_receipts WHERE project_id=OLD.id; END;
  `);
  const receipt = db.prepare<[string], { request_hash: string; result_json: string }>(
    'SELECT request_hash, result_json FROM project_work_hold_receipts WHERE request_id=?',
  );
  const saveReceipt = db.prepare('INSERT INTO project_work_hold_receipts VALUES (?,?,?,?)');
  const withRepeat = (task: Task): Task => {
    const repeat = work.taskRepeats.read(task.id);
    return repeat ? { ...task, repeat_series: repeat } : task;
  };
  const readTask = (id: string) => {
    const task = work.readTask(id);
    return task ? withRepeat(task) : null;
  };

  const plan = (input: ProjectWorkHoldTarget, at: number) => {
    const project = work.readProject(input.project_id);
    if (!project || project.source_id !== PROJECT_SOURCE || project.created_at !== input.project_created_at
      || project.deleted_at != null || project.sync_state !== 'live' || project.pending_write
      || work.getSource(PROJECT_SOURCE)?.write_capable !== true) {
      throw new RpcError('not_found', 'This Recued project is no longer editable.', 404);
    }
    if ((project.state !== 'active' && project.state !== 'paused') || (project.work_hold_at != null) !== (input.action === 'resume')) {
      throw changed();
    }

    const tasks = new Map<string, { task: Task; preview: ProjectWorkHoldTask }>();
    for (let offset = 0; ; offset += READ_BATCH) {
      const rows = work.listTasks({ parent_project_id: project.id, source_id: TASK_SOURCE, sync_states: ['live'],
        task_filter: { completion: 'open', due: { kind: 'all' }, sort: 'default' }, offset, limit: READ_BATCH });
      for (const task of rows) tasks.set(task.id, {
        task, preview: { id: task.id, title: task.title, ...(task.due_at !== undefined ? { due_at: task.due_at } : {}), reminders: [] },
      });
      if (rows.length < READ_BATCH) break;
    }
    const deadlineChanges: DeadlineChange[] = [];
    for (const reminder of reminders.pendingTaskDeadlines().sort((a, b) => a.at - b.at || a.reminder_id.localeCompare(b.reminder_id))) {
      const entry = reminder.record_ref && tasks.get(reminder.record_ref.id);
      if (!entry || !reminder.task_deadline_lead_minutes || typeof readReminderTask(reminder.record_ref, () => entry.task) === 'string') continue;
      const deadline = deadlineForTask(withRepeat(entry.task));
      const time = 'dueAt' in deadline ? taskDeadlineReminderTime(deadline.dueAt, reminder.task_deadline_lead_minutes) : reminder.at;
      const outcome = input.action === 'hold' ? 'held' : 'issue' in deadline ? 'waiting' : time <= at ? 'elapsed' : 'resumed';
      const preview = { id: reminder.reminder_id, text: reminder.text, at: time, outcome } satisfies ProjectWorkHoldReminder;
      entry.preview.reminders.push(preview);
      deadlineChanges.push({ reminder, preview });
    }
    const entries = [...tasks.values()];
    const rows = entries.map(entry => entry.preview);
    const revision = resourceReviewHash([input, project.title, project.state, project.updated_at, project.work_hold_at ?? null,
      entries.map(({ task, preview }) => [task.created_at, task.updated_at, preview]),
      deadlineChanges.map(({ reminder }) => [reminder.reminder_id, reminderRevision(reminder)])]);
    return {
      project, deadlineChanges, rows, revision,
      summary: { task_count: rows.length, reminder_count: deadlineChanges.length,
        elapsed_count: deadlineChanges.filter(({ preview }) => preview.outcome === 'elapsed').length },
    };
  };

  return {
    review(raw: ProjectWorkHoldReviewRequest): ProjectWorkHoldReview {
      const input = validateTarget(raw);
      const offset = raw.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0) throw new RpcError('bad_request', 'Choose a valid page of project work.', 400);
      return work.readSnapshot(() => {
        const { project, revision, rows, summary } = plan(input, now());
        const tasks = rows.slice(offset, offset + PAGE_SIZE);
        return { project_title: project.title, revision, tasks, ...summary,
          ...(offset + tasks.length < rows.length ? { next_offset: offset + tasks.length } : {}) };
      });
    },
    apply(raw: ProjectWorkHoldApplyRequest, publish: (after: Project, before: Project) => void): ProjectWorkHoldReceipt {
      const input = validateTarget(raw);
      if (typeof raw.request_id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/u.test(raw.request_id)
        || typeof raw.revision !== 'string' || !/^[0-9a-f]{64}$/u.test(raw.revision)) {
        throw new RpcError('bad_request', 'Review the project work before confirming.', 400);
      }
      const hash = resourceReviewHash([input, raw.revision]);
      const result = commitLocalTransaction(db, () => {
        const prior = receipt.get(raw.request_id);
        if (prior) {
          if (prior.request_hash !== hash) throw changed();
          return { receipt: JSON.parse(prior.result_json) as ProjectWorkHoldReceipt };
        }
        const at = now();
        const current = plan(input, at);
        if (current.revision !== raw.revision) throw changed();
        const after = work.changeProjectWorkHold(current.project, input.action, at);
        if (input.action === 'hold') deps.retireQueued?.(id => {
          const reminder = reminders.get(id);
          if (!reminder?.task_deadline_lead_minutes) return false;
          const task = readReminderTask(reminder.record_ref, work.readTask);
          return typeof task !== 'string' && task.project_work_hold?.project_id === after.id;
        });
        for (const { reminder, preview } of current.deadlineChanges) {
          const updated = preview.outcome === 'elapsed'
            ? skipElapsedProjectDeadline(reminders, reminder, preview.at, at)
            : refreshTaskDeadlineReminder(reminders, readTask, reminder, at);
          if (!updated) throw changed();
        }
        const saved = { project_id: after.id, action: input.action, ...current.summary };
        saveReceipt.run(raw.request_id, after.id, hash, JSON.stringify(saved));
        return { receipt: saved, before: current.project, after };
      });
      if (result.after && result.before) publish(result.after, result.before);
      return result.receipt;
    },
  };
};

export type ProjectWorkHold = ReturnType<typeof createProjectWorkHold>;
