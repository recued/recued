import { createHash } from 'node:crypto';
import {
  calendarDayMs, projectCopyTaskDue, RECUED_BUILTIN_SOURCE_ID, RpcError,
  type ProjectReplanApplyRequest, type ProjectReplanResult, type ProjectReplanReview,
  type ProjectReplanReviewRequest, type ProjectReplanTarget, type ProjectReplanTask,
  type SourceRegistration, type Task,
} from '@recued/contracts';
import type { WorkEntityStore } from './storage/work-entity-store.js';
import type { WorkEntityCrudRpcDeps } from './work-entity-crud-handler.js';

const PROJECT_SOURCE = RECUED_BUILTIN_SOURCE_ID('project');
const TASK_SOURCE = RECUED_BUILTIN_SOURCE_ID('task');
const PAGE_SIZE = 50;
const READ_LIMIT = 500;
const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 2048 && value.trim().length > 0 && value === value.trim();
const validDate = (value: unknown): value is number => {
  if (!Number.isSafeInteger(value)) return false;
  const year = new Date(value as number).getUTCFullYear();
  return year >= 1 && year <= 9999;
};
const writable = (source: SourceRegistration | null, kind: 'task' | 'project'): boolean =>
  source?.source_kind === 'builtin' && source.top_tier_kind === kind
  && source.write_capable && source.sync_posture !== 'read_through';

const validateTarget = (args: ProjectReplanTarget): number => {
  const day = typeof args?.target_date === 'string' ? calendarDayMs(args.target_date) : null;
  if (!isId(args?.project_id) || !Number.isSafeInteger(args.project_created_at) || !validDate(day)
    || typeof args.time_zone !== 'string' || !args.time_zone || args.time_zone.length > 80) {
    throw new RpcError('bad_request', 'Choose a valid target date for this project.');
  }
  try { new Intl.DateTimeFormat('en', { timeZone: args.time_zone }); }
  catch { throw new RpcError('bad_request', 'Choose a valid time zone to review the dates.'); }
  return day;
};

const shiftedDate = (due: number, current: number, day: number, zone: string): number | undefined => {
  try {
    const shifted = projectCopyTaskDue(due, current, day, zone);
    return validDate(shifted) ? shifted : undefined;
  } catch { return undefined; }
};

const changed = () => new RpcError('resource_changed', 'The project or its task deadlines changed. Review the current dates again.', 409);

const snapshot = (store: WorkEntityStore, args: ProjectReplanTarget, day: number) => {
  const project = store.readProject(args.project_id);
  if (!project || project.source_id !== PROJECT_SOURCE || project.created_at !== args.project_created_at
    || project.deleted_at != null || project.sync_state !== 'live' || project.pending_write
    || (project.state !== 'active' && project.state !== 'paused') || !validDate(project.target_completion_at)
    || !writable(store.getSource(PROJECT_SOURCE), 'project')) throw changed();

  const currentTarget = project.target_completion_at;
  const target = shiftedDate(currentTarget, currentTarget, day, args.time_zone);
  if (target === undefined) throw new RpcError('bad_request', 'Choose a target date that supports the project’s current time.');
  const digest = createHash('sha256').update(JSON.stringify([project, args.target_date, args.time_zone]));
  const tasks: Array<{ before: Task; item: ProjectReplanTask }> = [];
  if (writable(store.getSource(TASK_SOURCE), 'task')) {
    for (let offset = 0; ; offset += READ_LIMIT) {
      const page = store.listTasks({
        parent_project_id: project.id, source_id: TASK_SOURCE, limit: READ_LIMIT, offset,
        task_filter: { completion: 'open', due: { kind: 'all' }, sort: 'default' },
      });
      for (const task of page) {
        if (!validDate(task.due_at) || task.sync_state !== 'live' || task.deleted_at != null || task.pending_write
          || task.event_deadline || store.taskRepeats.read(task.id)) continue;
        const proposed = shiftedDate(task.due_at, currentTarget, day, args.time_zone);
        digest.update(JSON.stringify([task, proposed]));
        tasks.push({ before: task, item: {
          task_id: task.id, title: task.title, due_at: task.due_at,
          ...(proposed !== undefined ? { proposed_due_at: proposed } : {}),
        } });
      }
      if (page.length < READ_LIMIT) break;
    }
  }
  return { project, currentTarget, target, tasks, revision: digest.digest('hex') };
};

export const reviewProjectReplan = (store: WorkEntityStore, args: ProjectReplanReviewRequest): ProjectReplanReview => {
  const day = validateTarget(args);
  const offset = args.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0) throw new RpcError('bad_request', 'Choose a valid task page.');
  return store.readSnapshot(() => {
    const plan = snapshot(store, args, day);
    return {
      project_title: plan.project.title, current_target_at: plan.currentTarget,
      target_completion_at: plan.target, revision: plan.revision, task_count: plan.tasks.length,
      tasks: plan.tasks.slice(offset, offset + PAGE_SIZE).map(row => row.item),
      ...(offset + PAGE_SIZE < plan.tasks.length ? { next_offset: offset + PAGE_SIZE } : {}),
    };
  });
};

export const applyProjectReplan = (
  deps: Pick<WorkEntityCrudRpcDeps, 'store' | 'dispatchers' | 'now'>,
  args: ProjectReplanApplyRequest,
): ProjectReplanResult => {
  const day = validateTarget(args);
  if (typeof args.request_id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(args.request_id)
    || typeof args.revision !== 'string' || !/^[0-9a-f]{64}$/u.test(args.revision)
    || !Array.isArray(args.move_task_ids) || !args.move_task_ids.every(isId)
    || new Set(args.move_task_ids).size !== args.move_task_ids.length) {
    throw new RpcError('bad_request', 'Review the project and select the deadlines to move before saving.');
  }
  const ids = [...args.move_task_ids].sort();
  const fingerprint = createHash('sha256').update(JSON.stringify([
    args.project_id, args.project_created_at, args.target_date, args.time_zone, args.revision, ids,
  ])).digest('hex');
  const saved = deps.store.writeProjectReplan(args.request_id, fingerprint, () => {
    const plan = snapshot(deps.store, args, day);
    if (plan.revision !== args.revision) throw changed();
    if (plan.target === plan.currentTarget) throw new RpcError('bad_request', 'Choose a different target date.');
    const reviewed = new Map(plan.tasks.map(row => [row.item.task_id, row]));
    const tasks = ids.map(id => {
      const row = reviewed.get(id);
      if (row?.item.proposed_due_at === undefined) throw changed();
      return { before: row.before, due_at: row.item.proposed_due_at };
    });
    return { project: plan.project, target: plan.target, tasks };
  }, deps.now?.());
  if (saved.writes) {
    deps.dispatchers.ownerProjectWritten(saved.writes.after, saved.writes.before);
    for (const change of saved.writes.tasks) deps.dispatchers.ownerTaskWritten(change.after, change.before);
  }
  return saved.result;
};
