import { createHash } from 'node:crypto';
import {
  RECUED_BUILTIN_SOURCE_ID, RpcError,
  type Project, type ProjectDatePlan, type ProjectDatePlanAddress, type ProjectDatePlanComparison,
  type ProjectDatePlanRequest, type ProjectDatePlanSaveRequest, type ProjectDatePlanTaskChange, type Task,
} from '@recued/contracts';
import type { ProjectDatePlanSnapshot, ProjectDatePlanTask } from './storage/project-date-plan-store.js';
import type { WorkEntityStore } from './storage/work-entity-store.js';

const PROJECT_SOURCE = RECUED_BUILTIN_SOURCE_ID('project');
const TASK_SOURCE = RECUED_BUILTIN_SOURCE_ID('task');
const READ_BATCH = 500;
const PAGE_SIZE = 50;

const requireAddress = (args: ProjectDatePlanAddress): void => {
  if (typeof args?.project_id !== 'string' || !args.project_id.trim() || args.project_id.length > 2048
    || !Number.isSafeInteger(args.project_created_at) || args.project_created_at < 0) {
    throw new RpcError('bad_request', 'Open a Recued project to compare dates.', 400);
  }
};

const availableTask = (task: Task | null): task is Task => task?.source_id === TASK_SOURCE
  && task.sync_state === 'live' && task.deleted_at == null && !task.pending_write;

const readProject = (store: WorkEntityStore, address: ProjectDatePlanAddress): Project => {
  const project = store.readProject(address.project_id);
  if (project?.source_id !== PROJECT_SOURCE || project.created_at !== address.project_created_at
    || project.sync_state !== 'live' || project.deleted_at != null || project.pending_write) {
    throw new RpcError('not_found', 'This Recued project is no longer available.', 404);
  }
  return project;
};

const canSave = (store: WorkEntityStore, project: Project): boolean => {
  const source = store.getSource(PROJECT_SOURCE);
  return source?.source_kind === 'builtin' && source.write_capable && source.sync_posture !== 'read_through'
    && (project.state === 'active' || project.state === 'paused');
};

const readTasks = (store: WorkEntityStore, project: Project): Task[] => {
  if (store.getSource(TASK_SOURCE)?.source_kind !== 'builtin') {
    throw new RpcError('unavailable', 'The Recued task source is unavailable.', 503);
  }
  const tasks: Task[] = [];
  for (let offset = 0;; offset += READ_BATCH) {
    const batch = store.listTasks({ parent_project_id: project.id, source_id: TASK_SOURCE, limit: READ_BATCH, offset });
    for (const task of batch) {
      if (!availableTask(task)) {
        throw new RpcError('unavailable', 'Some Recued tasks are unavailable. Refresh the comparison and try again.', 503);
      }
      tasks.push(task);
    }
    if (batch.length < READ_BATCH) return tasks.sort((a, b) => a.id.localeCompare(b.id, 'en'));
  }
};

const taskSnapshot = (task: Task): ProjectDatePlanTask => ({
  task_id: task.id, task_created_at: task.created_at, title: task.title, due_at: task.due_at,
});

const summarize = (plan: ProjectDatePlanSnapshot): ProjectDatePlan => ({
  saved_at: plan.saved_at, target_completion_at: plan.target_completion_at, task_count: plan.tasks.length,
});

const compareTasks = (store: WorkEntityStore, saved: readonly ProjectDatePlanTask[], current: readonly Task[]): ProjectDatePlanTaskChange[] => {
  const currentById = new Map(current.map(task => [task.id, task]));
  const savedById = new Map(saved.map(task => [task.task_id, task]));
  const changes: ProjectDatePlanTaskChange[] = [];
  for (const task of current) {
    const prior = savedById.get(task.id);
    const existed = prior?.task_created_at === task.created_at;
    if (existed && prior.due_at === task.due_at) continue;
    changes.push({
      task_id: task.id, task_created_at: task.created_at, title: task.title, can_open: true, completed: task.done,
      change: existed ? 'deadline_changed' : 'added', saved_due_at: existed ? prior.due_at : undefined, current_due_at: task.due_at,
    });
  }
  for (const task of saved) {
    const member = currentById.get(task.task_id);
    if (member?.created_at === task.task_created_at) continue;
    const moved = member ?? store.readTask(task.task_id);
    const canOpen = availableTask(moved) && moved.created_at === task.task_created_at;
    changes.push({
      task_id: task.task_id, task_created_at: task.task_created_at, title: canOpen ? moved.title : task.title,
      change: 'removed', saved_due_at: task.due_at, can_open: canOpen,
    });
  }
  return changes;
};

const compare = (store: WorkEntityStore, project: Project, plan: ProjectDatePlanSnapshot | undefined) => {
  const current = readTasks(store, project);
  const tasks = current.map(taskSnapshot);
  const changes = plan ? compareTasks(store, plan.tasks, current) : [];
  const revision = createHash('sha256').update(JSON.stringify([
    project.id, project.created_at, project.title, project.target_completion_at, project.state, plan?.request_id, tasks, changes,
  ])).digest('hex');
  return { tasks, changes, revision };
};

export const readProjectDatePlan = (store: WorkEntityStore, args: ProjectDatePlanRequest): ProjectDatePlanComparison => {
  requireAddress(args);
  const offset = args.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0) throw new RpcError('bad_request', 'Choose a valid page of task changes.', 400);
  return store.readSnapshot(() => {
    const project = readProject(store, args);
    const plan = store.projectDatePlans.read(args);
    const { revision, tasks, changes } = compare(store, project, plan);
    return {
      project_title: project.title, revision,
      ...(plan ? { plan: summarize(plan) } : {}), can_save: canSave(store, project),
      target_completion_at: project.target_completion_at, task_count: tasks.length,
      changes: changes.slice(offset, offset + PAGE_SIZE), change_count: changes.length,
      ...(offset + PAGE_SIZE < changes.length ? { next_offset: offset + PAGE_SIZE } : {}),
    };
  });
};

export const saveProjectDatePlan = (store: WorkEntityStore, args: ProjectDatePlanSaveRequest, now = Date.now()): ProjectDatePlan => {
  requireAddress(args);
  if (typeof args.request_id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(args.request_id)
    || typeof args.revision !== 'string' || !/^[0-9a-f]{64}$/u.test(args.revision)) {
    throw new RpcError('bad_request', 'Review the current dates before saving the plan.', 400);
  }
  return summarize(store.projectDatePlans.save(args, prior => {
    const project = readProject(store, args);
    if (prior?.request_id === args.request_id) {
      if (prior.revision !== args.revision) throw new RpcError('resource_changed', 'This save request was already used.', 409);
      return prior;
    }
    if (!canSave(store, project)) throw new RpcError('resource_changed', 'This project is no longer open for planning.', 409);
    const { tasks, revision } = compare(store, project, prior);
    if (revision !== args.revision) {
      throw new RpcError('resource_changed', 'The project dates or its saved plan changed. Review the current dates again.', 409);
    }
    return {
      request_id: args.request_id, revision: args.revision, saved_at: now,
      target_completion_at: project.target_completion_at, tasks,
    };
  }));
};
