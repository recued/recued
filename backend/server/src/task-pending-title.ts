import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RpcError, canonicalJSONStringify, isPendingTodoistTaskTitle,
  type ExecutionSource, type Task, type TaskPendingTitleReview,
} from '@recued/contracts';
import { getByDotPath } from './source-mirror/fetch.js';
import type { WorkEntityStore } from './storage/work-entity-store.js';
import { SOURCE_READ_RECIPE } from './work-entity-read-tools.js';
import { workEntitySourceContractHash } from './work-entity-source-boot.js';
import { projectWorkEntitySourceRow } from './work-entity-source-projector.js';
import {
  composeVerifiedTaskUpsert, prepareWorkEntitySourceTargetedRead, runWorkEntitySourceTargetedRead,
  type WorkEntityTargetedReadDeps,
} from './work-entity-write-executor.js';

const revisionOf = (values: unknown[]): string => createHash('sha256').update(canonicalJSONStringify(values)).digest('hex');
const changed = () => new RpcError('resource_changed', 'The task or its connection changed. Review the titles again.', 409);
const unavailable = () => new RpcError('unavailable', 'Recued could not read the current Todoist task. Check the Todoist connection and try again.', 503);

export const createTaskPendingTitleReview = (deps: {
  db: Database.Database;
  store: WorkEntityStore;
  targetedReads: () => WorkEntityTargetedReadDeps | undefined;
  connectionRevision: (name: string) => string | undefined;
  taskDispatchActive?: (id: string) => boolean;
  publish?: (before: Task, task: Task) => void;
  now?: () => number;
}) => {
  const target = (id: string) => {
    const task = deps.store.readTask(id);
    if (!task || !isPendingTodoistTaskTitle(task)) throw changed();
    const source = deps.store.getSource(task.source_id);
    if (source?.source_kind !== 'connection' || source.top_tier_kind !== 'task' || !source.write_capable
      || (source.sync_posture ?? 'records') !== 'records' || deps.taskDispatchActive?.(task.id)) throw changed();

    const reads = deps.targetedReads();
    const account = deps.connectionRevision(task.connection_id);
    if (!reads || !account) throw unavailable();
    const route = prepareWorkEntitySourceTargetedRead(reads, { source_id: source.id });
    if (!route.ok) throw unavailable();
    const { prepared } = route;
    const { declaration } = prepared;
    if (prepared.catalogSlug !== 'todoist' || prepared.connection_name !== task.connection_id
      || prepared.readOp.opKey !== 'task.read' || declaration.kind !== 'task' || declaration.sync.mode !== 'read_write'
      || (declaration.sync.posture ?? 'records') !== 'records' || !declaration.writable_fields?.includes('title')) throw changed();
    return {
      task, reads, prepared,
      localRevision: revisionOf([task.id, task.created_at, task.updated_at, task.title, task.sync_state, task.conflict_policy,
        task.pending_write, task.source_record_id, task.source_id, task.connection_id,
        task.source_record_hash ?? null, task.source_version_token ?? null, task.source_updated_at ?? null,
        source.registered_at, account, workEntitySourceContractHash(declaration), prepared.readOp]),
    };
  };

  const compare = async (id: string, owner: ExecutionSource) => {
    const reviewed = target(id);
    const { task, reads, prepared } = reviewed;
    const result = await runWorkEntitySourceTargetedRead(reads, {
      prepared, source_record_id: task.source_record_id,
      auditRecipe: SOURCE_READ_RECIPE, stepId: 'pending_task_title', execution_source: owner, trigger_source: 'manual',
    });
    if (target(id).localRevision !== reviewed.localRevision) throw changed();
    if (!result.ok) {
      if (result.error_code === 'API_NOT_FOUND') throw new RpcError('not_found', 'The task could not be found in Todoist.', 404);
      if (result.kind === 'policy') throw new RpcError('forbidden', 'The Todoist connection does not allow this read.', 403);
      throw unavailable();
    }
    const sourceId = getByDotPath(result.record, prepared.declaration.remote.id);
    if ((typeof sourceId !== 'string' && typeof sourceId !== 'number') || String(sourceId) !== task.source_record_id) throw unavailable();
    const projected = projectWorkEntitySourceRow({
      declaration: prepared.declaration, source_id: task.source_id,
      source_record_id: task.source_record_id, connection_name: task.connection_id, raw: result.record,
    });
    if (!projected.ok || projected.upsert.kind !== 'task') throw unavailable();
    const { write } = projected.upsert;
    const view: TaskPendingTitleReview = {
      recued_title: task.title,
      todoist_title: write.title,
      expected_revision: revisionOf([reviewed.localRevision, write.title, write.source_record_hash ?? null,
        write.source_version_token ?? null, write.source_updated_at ?? null]),
    };
    return { ...reviewed, projected: projected.upsert, view };
  };

  return {
    review: async (id: string, owner: ExecutionSource): Promise<TaskPendingTitleReview> => (await compare(id, owner)).view,
    async useSource(id: string, expectedRevision: string, owner: ExecutionSource): Promise<Task> {
      if (typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/u.test(expectedRevision)) {
        throw new RpcError('bad_request', 'Review both titles before accepting the Todoist version.', 400);
      }
      const current = await compare(id, owner);
      if (current.view.expected_revision !== expectedRevision) throw changed();

      // The provider read is complete. Bind the local title, pending edit,
      // account and Source together under the writer lock before settling it.
      const { before, saved } = deps.db.transaction(() => {
        const latest = target(id);
        if (latest.localRevision !== current.localRevision) throw changed();
        const before = latest.task;
        const { write } = composeVerifiedTaskUpsert(latest.prepared.declaration, before, current.projected);
        deps.store.writeTask({ ...write, id: before.id, sync_state: 'live' }, deps.now?.());
        if (!deps.store.clearPendingWrite('task', before.id)) throw changed();
        const saved = deps.store.readTask(before.id);
        if (!saved) throw changed();
        return { before, saved };
      }).immediate();
      deps.publish?.(before, saved);
      return saved;
    },
  };
};

export type TaskPendingTitleReviewService = ReturnType<typeof createTaskPendingTitleReview>;
