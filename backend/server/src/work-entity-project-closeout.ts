import { createHash } from 'node:crypto';
import {
  RECUED_BUILTIN_SOURCE_ID,
  RpcError,
  type Commitment,
  type Project,
  type ProjectCloseoutAddress,
  type ProjectCloseoutApplyRequest,
  type ProjectCloseoutHistory,
  type ProjectCloseoutHistoryRequest,
  type ProjectCloseoutItem,
  type ProjectCloseoutProject,
  type ProjectCloseoutReceipt,
  type ProjectCloseoutReview,
  type ProjectCloseoutReviewRequest,
  type SourceRegistration,
  type Task,
} from '@recued/contracts';
import type { WorkEntityStore } from './storage/work-entity-store.js';
import type { WorkEntityCrudRpcDeps } from './work-entity-crud-handler.js';
import { readThroughSourceIds } from './work-entity-read-resolution.js';

type ReadDeps = Pick<WorkEntityCrudRpcDeps, 'store' | 'resolver'>;
type ApplyDeps = ReadDeps & Pick<WorkEntityCrudRpcDeps, 'dispatchers' | 'now'>;
const PROJECT_SOURCE = RECUED_BUILTIN_SOURCE_ID('project');
const TASK_SOURCE = RECUED_BUILTIN_SOURCE_ID('task');
const PAGE_SIZE = 50;
const READ_BATCH = 500;
const digest = (input: unknown): string => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const isId = (v: unknown): v is string => typeof v === 'string' && v.length <= 2_048 && !!v.trim() && v === v.trim();
const isReceiptId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(v);
const validTimestamp = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

const requireAddress = (args: ProjectCloseoutAddress): void => {
  if (!isId(args?.project_id) || !validTimestamp(args.project_created_at)) {
    throw new RpcError('bad_request', 'Open the project before reviewing its closeout.');
  }
};

const pageOffset = (offset = 0): number => {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new RpcError('bad_request', 'Choose a valid page of project work.');
  return offset;
};

const openProjectState = (project: Project): boolean => project.state === 'active' || project.state === 'paused';
const projectLabel = (project: Project): ProjectCloseoutProject =>
  ({ id: project.id, created_at: project.created_at, title: project.title, state: project.state });

const builtinProject = (store: WorkEntityStore, id: string, createdAt: number): Project => {
  const project = store.readProject(id);
  if (project?.source_id !== PROJECT_SOURCE || project.created_at !== createdAt
    || project.deleted_at != null || project.sync_state !== 'live' || project.pending_write) {
    throw new RpcError('not_found', 'This local project is no longer available.', 404);
  }
  return project;
};

const writableBuiltin = (source: SourceRegistration | null, kind: 'project' | 'task'): boolean =>
  source?.source_kind === 'builtin' && source.top_tier_kind === kind
  && source.write_capable && source.sync_posture !== 'read_through';

const readAll = <T>(list: (offset: number, limit: number) => T[]): T[] => {
  const rows: T[] = [];
  for (let offset = 0;; offset += READ_BATCH) {
    const batch = list(offset, READ_BATCH);
    rows.push(...batch);
    if (batch.length < READ_BATCH) return rows;
  }
};

const workItem = (row: Task | Commitment, kind: ProjectCloseoutItem['kind'], title: string, canMove: boolean): ProjectCloseoutItem => ({
  kind,
  id: row.id,
  source_id: row.source_id,
  ...(row.source_record_id !== undefined ? { source_record_id: row.source_record_id } : {}),
  created_at: row.created_at,
  title: title.replace(/\s+/gu, ' ').trim().slice(0, 240),
  can_move: canMove,
});

/** Called inside one read or write transaction so the revision describes the entire reviewed list. */
const snapshot = (deps: ReadDeps, address: ProjectCloseoutAddress) => {
  const { store, resolver } = deps;
  const project = builtinProject(store, address.project_id, address.project_created_at);
  if (project.work_hold_at !== undefined) throw new RpcError('resource_changed', 'Resume project work before closing it out.', 409);
  if (!openProjectState(project) || !writableBuiltin(store.getSource(PROJECT_SOURCE), 'project')) {
    throw new RpcError('resource_changed', 'This project is no longer open for closeout.', 409);
  }
  const sources = store.listSources();
  const excluded = readThroughSourceIds(sources);
  const sourceFilter = { excluded_source_ids: [...excluded] };
  const taskSourceWritable = writableBuiltin(store.getSource(TASK_SOURCE), 'task');
  const tasks = readAll((offset, limit) => store.listTasks({
    ...sourceFilter, parent_project_id: project.id, offset, limit,
    task_filter: { completion: 'open', due: { kind: 'all' }, sort: 'default' },
  }).map(task => ({
    item: workItem(task, 'task', task.title,
      taskSourceWritable && task.source_id === TASK_SOURCE && task.sync_state === 'live' && task.deleted_at == null && !task.pending_write),
    stamp: [task.updated_at, task.due_at, task.sync_state],
  })));
  const commitments = readAll((offset, limit) => store.listCommitments({
    ...sourceFilter, blocks_project_id: project.id, offset, limit, commitment_filter: { direction: 'all', status: 'open' },
  }).map(commitment => ({
    item: workItem(commitment, 'commitment', commitment.statement, false),
    stamp: [commitment.updated_at, commitment.lifecycle_state, commitment.sync_state],
  })));
  const work = [...tasks, ...commitments];
  const warnings: string[] = [];
  for (const kind of ['task', 'commitment'] as const) {
    const freshness = new Map((resolver.sourceFreshness(kind) ?? []).map(row => [row.source_id, row]));
    for (const source of sources.filter(row => row.top_tier_kind === kind)) {
      if (excluded.has(source.id)) {
        warnings.push(`${source.source_label} is read live at its provider. Review it separately for open work.`);
        continue;
      }
      const status = freshness.get(source.id);
      if (status && (status.list_complete === false || status.state !== 'local' && status.state !== 'fresh')) {
        warnings.push(`${source.source_label} may have open work beyond this saved snapshot.`);
      }
    }
  }
  const revision = digest([projectLabel(project), project.updated_at, work, warnings]);
  return {
    project, revision, warnings,
    items: work.map(row => row.item),
    openTaskCount: tasks.length,
    blockingCommitmentCount: commitments.length,
  };
};

export const readProjectCloseoutReview = (deps: ReadDeps, args: ProjectCloseoutReviewRequest): ProjectCloseoutReview => {
  requireAddress(args);
  const offset = pageOffset(args.offset);
  return deps.store.readSnapshot(() => {
    const review = snapshot(deps, args);
    return {
      project: projectLabel(review.project),
      revision: review.revision,
      items: review.items.slice(offset, offset + PAGE_SIZE),
      open_task_count: review.openTaskCount,
      blocking_commitment_count: review.blockingCommitmentCount,
      warnings: review.warnings,
      has_closeout: deps.store.hasProjectCloseout(args),
      ...(offset + PAGE_SIZE < review.items.length ? { next_offset: offset + PAGE_SIZE } : {}),
    };
  });
};

export const readProjectCloseoutHistory = (store: WorkEntityStore, args: ProjectCloseoutHistoryRequest): ProjectCloseoutHistory => {
  requireAddress(args);
  const offset = pageOffset(args.offset);
  if (args.id !== undefined && !isReceiptId(args.id)) throw new RpcError('bad_request', 'Choose a saved closeout.');
  return store.readSnapshot(() => {
    builtinProject(store, args.project_id, args.project_created_at);
    const saved = store.readProjectCloseout(args, args.id);
    if (!saved) return { receipt: null, items: [] };
    return {
      receipt: saved.record.receipt,
      items: saved.record.items.slice(offset, offset + PAGE_SIZE),
      previous_id: saved.previous_id,
      ...(offset + PAGE_SIZE < saved.record.items.length ? { next_offset: offset + PAGE_SIZE } : {}),
    };
  });
};

export const applyProjectCloseout = (deps: ApplyDeps, args: ProjectCloseoutApplyRequest): ProjectCloseoutReceipt => {
  requireAddress(args);
  const destination = args.destination;
  if (!isReceiptId(args.request_id) || typeof args.revision !== 'string' || !/^[0-9a-f]{64}$/u.test(args.revision)
    || !Array.isArray(args.move_task_ids) || !args.move_task_ids.every(isId)
    || new Set(args.move_task_ids).size !== args.move_task_ids.length
    || !!args.move_task_ids.length !== !!destination
    || destination && (!isId(destination.id) || destination.id === args.project_id
      || !validTimestamp(destination.created_at) || typeof destination.title !== 'string')) {
    throw new RpcError('bad_request', 'Review the project and choose a destination for the selected tasks before completing it.');
  }
  const moveIds = new Set(args.move_task_ids);
  const target = destination ? { id: destination.id, title: destination.title, created_at: destination.created_at } : undefined;
  const fingerprint = digest([args.project_id, args.project_created_at, args.revision, [...moveIds].sort(), target]);
  const saved = deps.store.writeProjectCloseout(args.request_id, fingerprint, () => {
    const review = snapshot(deps, args);
    if (review.revision !== args.revision) {
      throw new RpcError('resource_changed', 'The project or its open work changed. Refresh and review before completing it.', 409);
    }
    if (target) {
      const next = builtinProject(deps.store, target.id, target.created_at);
      if (!openProjectState(next) || next.title !== target.title) {
        throw new RpcError('resource_changed', 'The destination project changed. Choose its current version before completing this project.', 409);
      }
    }
    const movable = new Set(review.items.filter(item => item.can_move).map(item => item.id));
    if ([...moveIds].some(id => !movable.has(id))) {
      throw new RpcError('resource_changed', 'A selected task is no longer available to move. Refresh and review the open work.', 409);
    }
    const tasks = [...moveIds].map(id => {
      const task = deps.store.readTask(id);
      if (!task) throw new RpcError('resource_changed', 'A selected task is no longer available to move.', 409);
      return task;
    });
    const receipt: ProjectCloseoutReceipt = {
      id: args.request_id,
      project: { ...projectLabel(review.project), state: 'completed' },
      closed_at: (deps.now ?? Date.now)(),
      destination: target,
      moved_count: tasks.length,
      remaining_count: review.items.length - tasks.length,
      warnings: review.warnings,
    };
    return {
      project: review.project,
      tasks,
      record: { receipt, items: review.items.map(({ can_move: _move, ...item }) =>
        ({ ...item, moved: item.kind === 'task' && moveIds.has(item.id) })) },
    };
  });
  if (saved.writes) {
    deps.dispatchers.ownerProjectWritten(saved.writes.after, saved.writes.before);
    for (const change of saved.writes.tasks) deps.dispatchers.ownerTaskWritten(change.after, change.before);
  }
  return saved.receipt;
};
