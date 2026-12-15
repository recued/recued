import { createHash, randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RpcError, type SourceRegistration, type Task, type TaskDuplicateChangeRequest,
  type TaskDuplicateRecord, type TaskDuplicateReview,
} from '@recued/contracts';
import { matchTaskAgainstCrossSourceCandidates } from '../housekeeping/producers/task-duplicate-candidate.js';
import { contactAddressSet } from './contact-merge-graph.js';
import type { WorkEntityStore } from './work-entity-store.js';

export const TASK_DUPLICATE_TABLE = 'task_duplicate_decisions';

export const ensureTaskDuplicateSchema = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TASK_DUPLICATE_TABLE} (
      first_id TEXT NOT NULL REFERENCES data_task(id) ON DELETE CASCADE,
      second_id TEXT NOT NULL REFERENCES data_task(id) ON DELETE CASCADE,
      primary_id TEXT,
      secondary_id TEXT GENERATED ALWAYS AS (
        CASE primary_id WHEN first_id THEN second_id WHEN second_id THEN first_id ELSE NULL END
      ) VIRTUAL,
      decision TEXT NOT NULL CHECK (decision IN ('group', 'dismiss', 'separate')),
      revision TEXT NOT NULL,
      request_revision TEXT NOT NULL,
      PRIMARY KEY (first_id, second_id),
      CHECK (first_id <> second_id),
      CHECK ((decision = 'group' AND primary_id IS NOT NULL AND primary_id IN (first_id, second_id))
        OR (decision <> 'group' AND primary_id IS NULL))
    );
    CREATE INDEX IF NOT EXISTS idx_task_duplicates_second ON ${TASK_DUPLICATE_TABLE} (second_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_task_duplicates_primary ON ${TASK_DUPLICATE_TABLE} (primary_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_task_duplicates_secondary ON ${TASK_DUPLICATE_TABLE} (secondary_id);
    CREATE TRIGGER IF NOT EXISTS task_duplicates_retire_on_identity_change
      AFTER UPDATE OF source_id, source_record_id, created_at ON data_task
      WHEN OLD.source_id IS NOT NEW.source_id OR OLD.source_record_id IS NOT NEW.source_record_id
        OR OLD.created_at IS NOT NEW.created_at
      BEGIN
        DELETE FROM ${TASK_DUPLICATE_TABLE} WHERE first_id = OLD.id OR second_id = OLD.id;
      END;
  `);
};

type PairRow = {
  first_id: string;
  second_id: string;
  primary_id: string | null;
  decision: TaskDuplicateChangeRequest['decision'];
  revision: string;
  request_revision: string;
};

type TaskReads = Pick<WorkEntityStore, 'readTask' | 'getSource' | 'findCrossSourceTaskCandidates'>;
type ContactName = (id: string) => string | undefined;

const pairKey = (a: string, b: string): [string, string] => a < b ? [a, b] : [b, a];

const canRead = (task: Task, source: SourceRegistration | null): boolean =>
  source !== null && source.sync_posture !== 'read_through' && task.deleted_at == null
  && (task.sync_state === 'live' || task.sync_state === 'stale_unreachable');

const record = (task: Task, source: SourceRegistration | null, contactName?: ContactName): TaskDuplicateRecord => {
  if (source === null || !canRead(task, source)) {
    return { id: task.id, title: 'Unavailable task', source_label: source?.source_label ?? 'Unavailable source',
      done: false, status: 'unavailable' };
  }
  return {
    id: task.id, title: task.title, done: task.done, source_label: source.source_label,
    ...(!source.write_capable ? { read_only: true } : {}),
    ...(task.due_at === undefined ? {} : { due_at: task.due_at }),
    ...(task.assigned_contact_id ? { assignee: contactName?.(task.assigned_contact_id) ?? task.assigned_contact_id } : {}),
    status: task.pending_write ? 'pending' : task.sync_state === 'stale_unreachable' ? 'stale' : 'current',
  };
};

const validId = (id: unknown): id is string => typeof id === 'string' && id.length > 0;
const changed = (): RpcError => new RpcError('resource_changed', 'The tasks or their grouping changed. Review them again.', 409);

export const createTaskDuplicateStore = (db: Database.Database, tasks: TaskReads) => {
  const readPair = (a: string, b: string): PairRow | undefined =>
    db.prepare(`SELECT * FROM ${TASK_DUPLICATE_TABLE} WHERE first_id = ? AND second_id = ?`)
      .get(...pairKey(a, b)) as PairRow | undefined;
  const grouping = (id: string): PairRow | undefined =>
    db.prepare(`SELECT * FROM ${TASK_DUPLICATE_TABLE} WHERE primary_id = ? OR secondary_id = ?`)
      .get(id, id) as PairRow | undefined;
  const available = (task: Task): boolean => canRead(task, tasks.getSource(task.source_id));
  const view = (task: Task, other: Task, row?: PairRow, contactName?: ContactName): TaskDuplicateReview => {
    const first = record(task, tasks.getSource(task.source_id), contactName);
    const second = record(other, tasks.getSource(other.source_id), contactName);
    // Use a stable order so either reader can review the same pair. Include
    // source identity and update timestamps as well as the displayed facts.
    const revisions = [[task, first], [other, second]] as const;
    const snapshot = revisions.map(([item, summary]) => [
      item.id, item.source_id, item.source_record_id, item.created_at, item.updated_at, item.assigned_contact_id,
      summary.title, summary.source_label, summary.due_at, summary.done, summary.status, summary.read_only,
    ]);
    if (task.id > other.id) snapshot.reverse();
    return {
      task: first, other: second,
      revision: row?.revision ?? createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
      ...(row?.primary_id ? { primary_task_id: row.primary_id } : {}),
    };
  };

  const review = (id: string, contactName?: ContactName): TaskDuplicateReview | null => {
    if (!validId(id)) throw new RpcError('bad_request', 'Choose a task to review.', 400);
    const task = tasks.readTask(id);
    if (!task || !available(task)) throw new RpcError('not_found', 'This task is unavailable.', 404);
    const saved = grouping(id);
    if (saved) {
      const other = tasks.readTask(saved.first_id === id ? saved.second_id : saved.first_id);
      if (other) return view(task, other, saved, contactName);
    }
    if (task.done) return null;

    const candidate = matchTaskAgainstCrossSourceCandidates({
      findCrossSourceTaskCandidates: input => tasks.findCrossSourceTaskCandidates(input).filter(other =>
        available(other) && !readPair(id, other.id) && !grouping(other.id)),
    }, task, task.assigned_contact_id ? contactAddressSet(db, task.assigned_contact_id) : undefined)
      ?.duplicate_candidate_set[0];
    const other = candidate ? tasks.readTask(candidate) : null;
    return other ? view(task, other, undefined, contactName) : null;
  };

  const change = db.transaction((input: TaskDuplicateChangeRequest, contactName?: ContactName): TaskDuplicateReview | null => {
    if (!validId(input?.task_id) || !validId(input.other_task_id) || input.task_id === input.other_task_id
      || typeof input.revision !== 'string' || !/^[a-f0-9]{64}$/.test(input.revision)
      || !['group', 'dismiss', 'separate'].includes(input.decision)
      || (input.decision === 'group' && input.primary_task_id !== input.task_id && input.primary_task_id !== input.other_task_id)) {
      throw new RpcError('bad_request', 'Review the pair and choose what to do with it.', 400);
    }
    const { task_id, other_task_id, decision, revision } = input;
    const primary = decision === 'group' ? input.primary_task_id : null;
    const task = tasks.readTask(task_id);
    const other = tasks.readTask(other_task_id);
    if (!task || !other || task.source_id === other.source_id) throw changed();
    const prior = readPair(task_id, other_task_id);
    if (prior?.request_revision === revision && prior.decision === decision && prior.primary_id === primary) {
      return primary ? view(task, other, prior, contactName) : null;
    }
    if (decision === 'separate') {
      if (prior?.decision !== 'group' || prior.revision !== revision) throw changed();
    } else if (prior || grouping(task_id) || grouping(other_task_id) || task.done
      || !available(task) || !available(other) || view(task, other).revision !== revision) {
      throw changed();
    }
    const [first, second] = pairKey(task_id, other_task_id);
    db.prepare(`INSERT INTO ${TASK_DUPLICATE_TABLE}
      (first_id, second_id, primary_id, decision, revision, request_revision) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(first_id, second_id) DO UPDATE SET primary_id = excluded.primary_id,
        decision = excluded.decision, revision = excluded.revision, request_revision = excluded.request_revision`)
      .run(first, second, primary, decision, randomBytes(32).toString('hex'), revision);
    return primary ? view(task, other, readPair(task_id, other_task_id), contactName) : null;
  });

  return {
    review,
    change: (input: TaskDuplicateChangeRequest, contactName?: ContactName) => change.immediate(input, contactName),
  };
};
