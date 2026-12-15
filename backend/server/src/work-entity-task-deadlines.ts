import { createHash } from 'node:crypto';
import {
  dueDayIso,
  isDateOnlyDue,
  readTaskRepeatOptions,
  RECUED_BUILTIN_SOURCE_ID,
  RpcError,
  taskDeadlineBefore,
  taskDeadlineDay,
  timedDueMs,
  zonedWallClockToEpochMs,
  type Task,
  type TaskDeadlineApplyRequest,
  type TaskDeadlineReview,
  type TaskDeadlineReviewRequest,
} from '@recued/contracts';
import type { WorkEntityStore } from './storage/work-entity-store.js';
import type { WorkEntityCrudRpcDeps } from './work-entity-crud-handler.js';
import { taskUpdateWriteInput } from './work-entity-ingredients.js';

const TASK_SOURCE = RECUED_BUILTIN_SOURCE_ID('task');
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 2_048;
const isTimestamp = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(new Date(value).getTime());

const validateRequest = (args: TaskDeadlineReviewRequest): void => {
  if (!isId(args?.task_id) || !isTimestamp(args.task_created_at) || !isId(args.project_id)
    || (args.expected_project_id !== null && !isId(args.expected_project_id))
    || (args.expected_due_at !== null && !isTimestamp(args.expected_due_at))
    || !isTimestamp(args.due_at) || args.due_at === args.expected_due_at
    || typeof args.time_zone !== 'string' || args.time_zone.length < 1 || args.time_zone.length > 80) {
    throw new RpcError('bad_request', 'Choose a new task deadline to review.');
  }
  try { new Intl.DateTimeFormat('en', { timeZone: args.time_zone }); }
  catch { throw new RpcError('bad_request', 'Choose a valid time zone to review task deadlines.'); }
};

const proposeDeadline = (due: number, args: TaskDeadlineReviewRequest): number => {
  const { due_at: next, expected_due_at: previous, time_zone: zone } = args;
  if (!isDateOnlyDue(due) && !isDateOnlyDue(next) && previous !== null && !isDateOnlyDue(previous)) {
    const proposed = timedDueMs(next + Math.max(0, due - previous));
    return isTimestamp(proposed) ? proposed : next;
  }
  const oldDay = taskDeadlineDay(due, zone);
  const spacing = previous === null ? 0 : Math.max(0, oldDay - taskDeadlineDay(previous, zone));
  const nextDay = taskDeadlineDay(next, zone);
  const proposedDay = isTimestamp(nextDay + spacing) ? nextDay + spacing : nextDay;
  if (isDateOnlyDue(due)) return proposedDay;
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).format(new Date(due));
  const instant = zonedWallClockToEpochMs(`${dueDayIso(proposedDay)}T${time}`, zone);
  const proposed = instant === null ? next : timedDueMs(instant);
  return !taskDeadlineBefore(proposed, next, zone) ? proposed : next;
};

const reviewedTask = (task: Task) =>
  [task.id, task.created_at, task.updated_at, task.title, task.due_at, task.parent_project_id, task.blocks_task_ids];

const snapshot = (store: WorkEntityStore, args: TaskDeadlineReviewRequest) => {
  const task = store.readTask(args.task_id);
  const source = store.getSource(TASK_SOURCE);
  if (!task || task.source_id !== TASK_SOURCE || task.created_at !== args.task_created_at
    || task.done || task.sync_state !== 'live' || task.deleted_at != null || task.pending_write
    || source?.source_kind !== 'builtin' || source.top_tier_kind !== 'task'
    || !source.write_capable || source.sync_posture === 'read_through'
    || (task.due_at ?? null) !== args.expected_due_at || (task.parent_project_id ?? null) !== args.expected_project_id) {
    throw new RpcError('resource_changed', 'This task or its deadline changed. Reopen the task before saving.', 409);
  }
  const affected = store.listLocalTaskDependents(args.project_id, task.id).flatMap(dependent => {
    const due = dependent.due_at;
    if (!dependent.blocks_task_ids.includes(task.id) || !isTimestamp(due)
      || !taskDeadlineBefore(due, args.due_at, args.time_zone)) return [];
    return [{ task: dependent, item: {
      task_id: dependent.id, title: dependent.title, due_at: due, proposed_due_at: proposeDeadline(due, args),
    } }];
  });
  const revision = createHash('sha256').update(JSON.stringify([
    reviewedTask(task), args.project_id, args.due_at, args.time_zone, affected.map(row => [reviewedTask(row.task), row.item]),
  ])).digest('hex');
  return { task, affected, revision };
};

export const readTaskDeadlineReview = (store: WorkEntityStore, args: TaskDeadlineReviewRequest): TaskDeadlineReview => {
  validateRequest(args);
  return store.readSnapshot(() => {
    const state = snapshot(store, args);
    return { revision: state.revision, task_title: state.task.title, dependents: state.affected.map(row => row.item) };
  });
};

export const applyTaskDeadlineReview = (
  deps: Pick<WorkEntityCrudRpcDeps, 'store' | 'dispatchers' | 'now'>,
  args: TaskDeadlineApplyRequest,
): { task: Task; moved_count: number } => {
  validateRequest(args);
  if (typeof args.revision !== 'string' || !/^[0-9a-f]{64}$/u.test(args.revision)
    || !args.task_patch || typeof args.task_patch !== 'object' || Array.isArray(args.task_patch)
    || !Array.isArray(args.moves) || args.moves.some(move => !isId(move?.task_id) || !isTimestamp(move.due_at))
    || new Set(args.moves.map(move => move.task_id)).size !== args.moves.length) {
    throw new RpcError('bad_request', 'Review the affected tasks before saving their deadlines.');
  }
  const repeat = readTaskRepeatOptions(args.task_patch.repeat);
  if (args.task_patch.repeat !== undefined && !repeat) {
    throw new RpcError('bad_request', 'Choose a weekly or monthly repeat and a time zone.');
  }
  const writes = deps.store.writeTaskDeadlineReview(() => {
    const { task, affected, revision } = snapshot(deps.store, args);
    if (revision !== args.revision) {
      throw new RpcError('resource_changed', 'The affected tasks changed. Save again to review their current deadlines.', 409);
    }
    const input = taskUpdateWriteInput(deps, task, {
      ...args.task_patch, id: task.id, due_at: args.due_at, repeat: repeat ?? undefined,
    });
    if (input.parent_project_id !== args.project_id) {
      throw new RpcError('bad_request', 'The task’s project must match the deadline review.');
    }
    const dependents = new Map(affected.map(row => [row.task.id, row]));
    const moves = args.moves.map(move => {
      const row = dependents.get(move.task_id);
      if (!row) throw new RpcError('bad_request', 'Choose a task from the deadline review.');
      if (taskDeadlineBefore(move.due_at, args.due_at, args.time_zone)) {
        throw new RpcError('bad_request', 'Choose a dependent deadline on or after its prerequisite.');
      }
      return { before: row.task, input: taskUpdateWriteInput(deps, row.task, { id: row.task.id, due_at: move.due_at }) };
    });
    return [{ before: task, input }, ...moves];
  }, deps.now?.());
  for (const write of writes) deps.dispatchers.ownerTaskWritten(write.after, write.before);
  return { task: writes[0]!.after, moved_count: writes.length - 1 };
};
