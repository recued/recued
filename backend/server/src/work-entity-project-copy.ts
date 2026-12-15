import { createHash, randomUUID } from 'node:crypto';
import {
  calendarDayMs, PROJECT_TITLE_MAX, projectCopyTaskDue, RECUED_BUILTIN_SOURCE_ID, RpcError, TASK_TITLE_MAX, TASK_PRIORITIES,
  type Project, type ProjectCopyRequest, type ProjectCopyResult, type ProjectCopySourcePage,
  type ProjectCopySourceRequest, type ProjectCopyExportRequest, type ProjectCopySnapshot, type ProjectCopyImportRequest, type Task,
  type CustomerJobProjectStartRequest,
} from '@recued/contracts';
import type { WorkEntityStore } from './storage/work-entity-store.js';
import type { WorkEntityCrudRpcDeps } from './work-entity-crud-handler.js';
import { readThroughSourceIds } from './work-entity-read-resolution.js';

const PROJECT_SOURCE = RECUED_BUILTIN_SOURCE_ID('project');
const TASK_SOURCE = RECUED_BUILTIN_SOURCE_ID('task');
const PAGE_SIZE = 50;
// RPC accepts a 4 MiB WebSocket message. Leave room for its envelope.
const MAX_COPY_BYTES = 4 * 1024 * 1024 - 1024;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value === value.trim();
const isRevision = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
const isRequestId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value);
const isOptionalDate = (value: unknown): boolean => value === undefined || Number.isFinite(value);
const projectRevision = (project: Project) => digest([project.id, project.created_at, project.title,
  project.target_completion_at, project.description]);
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

const reviewedTitle = (args: ProjectCopyExportRequest): string => {
  const title = typeof args?.title === 'string' ? args.title.trim() : '';
  if (!isId(args?.project_id) || !isRevision(args.revision) || !title || title.length > PROJECT_TITLE_MAX
    || typeof args.include_descriptions !== 'boolean' || !Array.isArray(args.tasks)
    || args.tasks.some(task => !isId(task?.id) || !isRevision(task.revision) || !isOptionalDate(task.due_at))
    || new Set(args.tasks.map(task => task.id)).size !== args.tasks.length) {
    throw new RpcError('bad_request', 'Review the project name and selected tasks before creating the copy.');
  }
  return title;
};

const reviewedCopy = (store: WorkEntityStore, args: ProjectCopyExportRequest, title: string,
  reschedule?: { target: number | undefined; timeZone: string }): ProjectCopySnapshot => {
  const project = localProject(store, args.project_id);
  if (projectRevision(project) !== args.revision) {
    throw new RpcError('resource_changed', 'The original project changed. Refresh and review the copy again.', 409);
  }
  const included = new Set(args.tasks.map(task => task.id));
  const tasks = args.tasks.map(selected => {
    const task = store.readTask(selected.id);
    if (!copyableTask(store, project.id, task) || taskRevision(task) !== selected.revision) {
      throw new RpcError('resource_changed', 'A selected task changed. Refresh and review the tasks again.', 409);
    }
    let due = task.due_at;
    if (reschedule) {
      try { due = projectCopyTaskDue(due, project.target_completion_at, reschedule.target, reschedule.timeZone); }
      catch { throw new RpcError('bad_request', 'A selected deadline could not be shifted. Review your target date.'); }
    }
    if (due !== selected.due_at) {
      throw new RpcError('resource_changed', 'A previewed deadline changed. Refresh and review the tasks again.', 409);
    }
    return {
      id: task.id, title: task.title, ...(args.include_descriptions ? { body: task.body } : {}),
      priority: task.priority, due_at: due,
      blocks_task_ids: [...new Set(task.blocks_task_ids.filter(id => id !== task.id && included.has(id)))],
    };
  });
  return {
    title,
    ...(!reschedule && args.include_descriptions ? { description: project.description } : {}),
    target_completion_at: reschedule ? reschedule.target : project.target_completion_at,
    tasks,
  };
};

const serializeCopy = (copy: ProjectCopySnapshot): string => {
  // Normalize optional fields and property order for replay after a reconnect.
  const json = JSON.stringify([copy.title, copy.description, copy.target_completion_at,
    copy.tasks.map(task => [task.id, task.title, task.body, task.due_at, task.priority, task.blocks_task_ids])]);
  if (Buffer.byteLength(json) > MAX_COPY_BYTES || Buffer.byteLength(JSON.stringify(copy)) > MAX_COPY_BYTES) {
    throw new RpcError('bad_request', 'This copy is too large. Choose fewer tasks or leave out descriptions.');
  }
  return json;
};

export type ProjectCopyDeps = Pick<WorkEntityCrudRpcDeps, 'store' | 'now'> & {
  dispatchers: Pick<WorkEntityCrudRpcDeps['dispatchers'], 'ownerProjectWritten' | 'ownerTaskWritten'>;
};

const writeCopy = (deps: ProjectCopyDeps, requestId: string, fingerprint: string,
  prepare: () => ProjectCopySnapshot, linkTask?: () => Task): ProjectCopyResult => {
  const saved = deps.store.writeProjectCopy(requestId, fingerprint, projectId => {
    for (const [id, kind] of [[PROJECT_SOURCE, 'project'], [TASK_SOURCE, 'task']] as const) {
      const source = deps.store.getSource(id);
      if (source?.source_kind !== 'builtin' || source.top_tier_kind !== kind || !source.write_capable) {
        throw new RpcError('unavailable', 'A writable Recued project and task source is required.', 503);
      }
    }
    const linkedTask = linkTask?.();
    const copy = prepare();
    const ids = new Map(copy.tasks.map(task => [task.id, randomUUID()]));
    return {
      project: { source_id: PROJECT_SOURCE, title: copy.title, description: copy.description,
        target_completion_at: copy.target_completion_at },
      tasks: copy.tasks.map(task => ({
        id: ids.get(task.id)!, source_id: TASK_SOURCE, parent_project_id: projectId,
        title: task.title, body: task.body, priority: task.priority, done: false, due_at: task.due_at,
        blocks_task_ids: task.blocks_task_ids.map(id => ids.get(id)!),
      })),
      linkedTask,
    };
  }, deps.now?.());
  if (saved.created) {
    deps.dispatchers.ownerProjectWritten(saved.created.project);
    for (const task of saved.created.tasks) deps.dispatchers.ownerTaskWritten(task);
    if (saved.created.link) deps.dispatchers.ownerTaskWritten(saved.created.link.after, saved.created.link.before);
  }
  return saved.result;
};

const targetDate = (value: string | undefined) => {
  if (value === undefined) return undefined;
  const target = typeof value === 'string' && !value.startsWith('0000') ? calendarDayMs(value) : null;
  if (target === null) throw new RpcError('bad_request', 'Choose a valid target date.');
  return target;
};

const planProjectCopy = (store: WorkEntityStore, args: ProjectCopyRequest) => {
  const title = reviewedTitle(args);
  try {
    if (typeof args.time_zone !== 'string' || args.time_zone.length > 100 || !args.time_zone) throw new RangeError();
    new Intl.DateTimeFormat('en-US', { timeZone: args.time_zone });
  } catch { throw new RpcError('bad_request', 'Choose a valid time zone for the task deadlines.'); }
  const target = targetDate(args.target_date);
  const values = [args.project_id, args.revision, title, target, args.time_zone, args.include_descriptions,
    args.tasks.map(task => [task.id, task.revision, task.due_at])];
  return { values, prepare: () => reviewedCopy(store, args, title, { target, timeZone: args.time_zone }) };
};

export const createProjectCopy = (deps: ProjectCopyDeps, args: ProjectCopyRequest): ProjectCopyResult => {
  const { values, prepare } = planProjectCopy(deps.store, args);
  if (!isRequestId(args.request_id)) throw new RpcError('bad_request', 'Review the project copy before saving.');
  return writeCopy(deps, args.request_id, digest(values), prepare);
};

export const createCustomerJobProject = (
  deps: ProjectCopyDeps, args: CustomerJobProjectStartRequest, linkTask: () => Task,
): ProjectCopyResult => {
  const title = typeof args?.title === 'string' ? args.title.trim() : '';
  if (!title || title.length > PROJECT_TITLE_MAX || !isRequestId(args.request_id)
    || !isRequestId(args.job_id) || !isRevision(args.expected_revision)) {
    throw new RpcError('bad_request', 'Review the job and project name before saving.');
  }
  const target = targetDate(args.target_date);
  const template = args.template === undefined ? null : planProjectCopy(deps.store, {
    ...args.template, request_id: args.request_id, title, target_date: args.target_date,
  });
  return writeCopy(deps, args.request_id,
    digest(['customer-job-project', args.job_id, args.expected_revision, title, target, template?.values]),
    template?.prepare ?? (() => ({ title, target_completion_at: target, tasks: [] })), linkTask);
};

export const exportProjectCopy = (store: WorkEntityStore, args: ProjectCopyExportRequest): ProjectCopySnapshot => {
  const title = reviewedTitle(args);
  const copy = store.readSnapshot(() => reviewedCopy(store, args, title));
  serializeCopy(copy);
  return copy;
};

export const importProjectCopy = (deps: ProjectCopyDeps, args: ProjectCopyImportRequest): ProjectCopyResult => {
  const copy = args?.copy;
  const validTitle = (value: unknown, max: number) => typeof value === 'string' && !!value.trim() && value.length <= max;
  if (!isRequestId(args?.request_id) || !copy || !validTitle(copy.title, PROJECT_TITLE_MAX)
    || copy.description !== undefined && typeof copy.description !== 'string'
    || !isOptionalDate(copy.target_completion_at) || !Array.isArray(copy.tasks)
    || copy.tasks.some(task => !isId(task?.id) || !validTitle(task.title, TASK_TITLE_MAX)
      || task.body !== undefined && typeof task.body !== 'string'
      || task.priority !== undefined && !TASK_PRIORITIES.includes(task.priority)
      || !isOptionalDate(task.due_at) || !Array.isArray(task.blocks_task_ids))) {
    throw new RpcError('bad_request', 'The reviewed project copy is invalid.');
  }
  const ids = new Set(copy.tasks.map(task => task.id));
  if (ids.size !== copy.tasks.length || copy.tasks.some(task => task.blocks_task_ids.some(id => id === task.id || !ids.has(id)))) {
    throw new RpcError('bad_request', 'The copy contains an invalid task dependency.');
  }
  const fingerprint = createHash('sha256').update('import project copy\0').update(serializeCopy(copy)).digest('hex');
  return writeCopy(deps, args.request_id, fingerprint, () => copy);
};
