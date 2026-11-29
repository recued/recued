import { createHash, randomUUID } from 'node:crypto';
import {
  calendarDayMs, PROJECT_TITLE_MAX, projectCopyTaskDue, RECUED_BUILTIN_SOURCE_ID, RpcError,
  type Project, type ProjectCopyRequest, type ProjectCopyResult, type ProjectCopySourcePage,
  type ProjectCopySourceRequest, type Task,
} from '@recued/contracts';
import type { WorkEntityStore } from './storage/work-entity-store.js';
import type { WorkEntityCrudRpcDeps } from './work-entity-crud-handler.js';
import { readThroughSourceIds } from './work-entity-read-resolution.js';

const PROJECT_SOURCE = RECUED_BUILTIN_SOURCE_ID('project');
const TASK_SOURCE = RECUED_BUILTIN_SOURCE_ID('task');
const PAGE_SIZE = 50;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value === value.trim();
const isRevision = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
const projectRevision = (project: Project) => digest([project.id, project.created_at, project.title, project.target_completion_at]);
const taskRevision = (task: Task) => digest([task.id, task.source_id, task.source_record_id, task.created_at,
  task.title, task.body, task.due_at, task.priority, task.blocks_task_ids]);

const localProject = (store: WorkEntityStore, id: string): Project => {
  const project = store.readProject(id);
  if (project?.source_id !== PROJECT_SOURCE || project.deleted_at != null || project.sync_state !== 'live' || project.pending_write) {
    throw new RpcError('not_found', 'Choose an available Recued project to copy.', 404);
  }
  return project;
};

const copyableTask = (store: WorkEntityStore, projectId: string, task: Task | null): task is Task => {
  if (!task || task.parent_project_id !== projectId || task.deleted_at != null || task.sync_state !== 'live' || task.pending_write) return false;
  const source = store.getSource(task.source_id);
  return source?.top_tier_kind === 'task' && source.sync_posture !== 'read_through';
};

export const readProjectCopySource = (store: WorkEntityStore, args: ProjectCopySourceRequest): ProjectCopySourcePage => {
  const offset = args?.offset ?? 0;
  if (!isId(args?.project_id) || !Number.isSafeInteger(offset) || offset < 0) {
    throw new RpcError('bad_request', 'Choose a project and a valid task page.');
  }
  return store.readSnapshot(() => {
    const project = localProject(store, args.project_id);
    const excluded = readThroughSourceIds(store.listSources('task'));
    const tasks = store.listTasks({ parent_project_id: project.id, excluded_source_ids: [...excluded],
      limit: PAGE_SIZE + 1, offset });
    return {
      project: { id: project.id, title: project.title, revision: projectRevision(project), target_completion_at: project.target_completion_at },
      tasks: tasks.slice(0, PAGE_SIZE).map(task => ({
        id: task.id, title: task.title, due_at: task.due_at, blocks_task_ids: task.blocks_task_ids,
        revision: copyableTask(store, project.id, task) ? taskRevision(task) : undefined,
      })),
      ...(tasks.length > PAGE_SIZE ? { next_offset: offset + PAGE_SIZE } : {}),
    };
  });
};

export const createProjectCopy = (deps: Pick<WorkEntityCrudRpcDeps, 'store' | 'dispatchers' | 'now'>, args: ProjectCopyRequest): ProjectCopyResult => {
  const title = typeof args?.title === 'string' ? args.title.trim() : '';
  if (!isId(args?.project_id) || !isRevision(args.revision) || !title || title.length > PROJECT_TITLE_MAX
    || typeof args.request_id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(args.request_id)
    || typeof args.include_descriptions !== 'boolean' || !Array.isArray(args.tasks)
    || args.tasks.some(task => !isId(task?.id) || !isRevision(task.revision)
      || task.due_at !== undefined && !Number.isFinite(task.due_at))
    || new Set(args.tasks.map(task => task.id)).size !== args.tasks.length) {
    throw new RpcError('bad_request', 'Review the project name and selected tasks before creating the copy.');
  }
  try {
    if (typeof args.time_zone !== 'string' || args.time_zone.length > 100 || !args.time_zone) throw new RangeError();
    new Intl.DateTimeFormat('en-US', { timeZone: args.time_zone });
  } catch { throw new RpcError('bad_request', 'Choose a valid time zone for the task deadlines.'); }
  const target = args.target_date === undefined ? undefined : typeof args.target_date === 'string' && !args.target_date.startsWith('0000')
    ? calendarDayMs(args.target_date) : null;
  if (target === null) throw new RpcError('bad_request', 'Choose a valid target date.');
  const fingerprint = digest([args.project_id, args.revision, title, target, args.time_zone, args.include_descriptions,
    args.tasks.map(task => [task.id, task.revision, task.due_at])]);

  const { store } = deps;
  const saved = store.writeProjectCopy(args.request_id, fingerprint, projectId => {
    const project = localProject(store, args.project_id);
    if (projectRevision(project) !== args.revision) {
      throw new RpcError('resource_changed', 'The original project changed. Refresh and review the copy again.', 409);
    }
    for (const [id, kind] of [[PROJECT_SOURCE, 'project'], [TASK_SOURCE, 'task']] as const) {
      const source = store.getSource(id);
      if (source?.source_kind !== 'builtin' || source.top_tier_kind !== kind || !source.write_capable) {
        throw new RpcError('unavailable', 'A writable Recued project and task source is required.', 503);
      }
    }
    const ids = new Map(args.tasks.map(task => [task.id, randomUUID()]));
    const tasks = args.tasks.map(selected => {
      const task = store.readTask(selected.id);
      if (!copyableTask(store, project.id, task) || taskRevision(task) !== selected.revision) {
        throw new RpcError('resource_changed', 'A selected task changed. Refresh and review the tasks again.', 409);
      }
      let due_at: number | undefined;
      try { due_at = projectCopyTaskDue(task.due_at, project.target_completion_at, target, args.time_zone); }
      catch { throw new RpcError('bad_request', 'A selected deadline could not be shifted. Review your target date.'); }
      if (due_at !== selected.due_at) {
        throw new RpcError('resource_changed', 'A previewed deadline changed. Refresh and review the tasks again.', 409);
      }
      const dependencies = new Set<string>();
      for (const blocker of task.blocks_task_ids) {
        const copy = ids.get(blocker);
        if (copy && blocker !== task.id) dependencies.add(copy);
      }
      return {
        id: ids.get(task.id)!, source_id: TASK_SOURCE, parent_project_id: projectId,
        title: task.title, ...(args.include_descriptions ? { body: task.body } : {}), priority: task.priority,
        done: false, due_at, blocks_task_ids: [...dependencies],
      };
    });
    return { project: { source_id: PROJECT_SOURCE, title, target_completion_at: target }, tasks };
  }, deps.now?.());
  if (saved.created) {
    deps.dispatchers.ownerProjectWritten(saved.created.project);
    for (const task of saved.created.tasks) deps.dispatchers.ownerTaskWritten(task);
  }
  return saved.result;
};
