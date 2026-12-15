import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RECUED_BUILTIN_SOURCE_ID, RpcError, TASK_COMPLETION_NOTE_MAX, type Task,
  type TaskCompletionEntry, type TaskCompletionEvidenceInput, type TaskCompletionHistory,
} from '@recued/contracts';
import { isInboundFileRecordId } from './collections/file/inbound-file-collection.js';
import type { FileAttachmentLifecycle } from './storage/file-attachment-lifecycle.js';
import { TASK_TABLE, type WorkEntityStore } from './storage/work-entity-store.js';

type CompletionWriter = WorkEntityStore['taskRepeats']['complete'];

const PAGE_SIZE = 20;
const LOCAL_TASK = RECUED_BUILTIN_SOURCE_ID('task');
const timestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const revision = /^[a-f0-9]{64}$/u;
const requestId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

interface CompletionRow {
  sequence: number;
  request_id: string;
  completed_at: number;
  note: string | null;
  file_version_id: string | null;
  filename: string | null;
}

export const createTaskCompletionEvidence = (deps: {
  db: Database.Database;
  store: Pick<WorkEntityStore, 'readTask' | 'taskRepeats'>;
  files?: FileAttachmentLifecycle;
}) => {
  const { db, store, files } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_completion_evidence (
      sequence INTEGER PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
      task_id TEXT NOT NULL, task_created_at INTEGER NOT NULL, completed_at INTEGER NOT NULL,
      note TEXT, file_version_id TEXT, filename TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_task_completion_history
      ON task_completion_evidence(task_id, task_created_at, sequence DESC);
    CREATE TRIGGER IF NOT EXISTS delete_task_completion_history
      AFTER DELETE ON ${TASK_TABLE}
      BEGIN DELETE FROM task_completion_evidence WHERE task_id=OLD.id; END;
  `);
  if (files) db.exec(`
    CREATE TRIGGER IF NOT EXISTS release_task_completion_file
      AFTER DELETE ON task_completion_evidence
      BEGIN DELETE FROM file_attachment_bindings WHERE kind='task_completion' AND owner_id=OLD.request_id; END;
  `);

  const findRequest = db.prepare('SELECT request_hash FROM task_completion_evidence WHERE request_id=?');
  const listRows = db.prepare(`
    SELECT sequence, request_id, completed_at, note, file_version_id, filename FROM task_completion_evidence
    WHERE task_id=? AND task_created_at=? AND sequence<? ORDER BY sequence DESC LIMIT ?
  `);
  const insert = db.prepare(`
    INSERT INTO task_completion_evidence
      (request_id, request_hash, task_id, task_created_at, completed_at, note, file_version_id, filename)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const entry = (row: CompletionRow): TaskCompletionEntry => {
    const value: TaskCompletionEntry = { id: row.request_id, completed_at: row.completed_at };
    if (row.note !== null) value.note = row.note;
    if (row.filename !== null && row.file_version_id !== null) {
      const saved = files?.getVersion(row.file_version_id);
      value.file = { filename: row.filename };
      if (saved && files) {
        const selection = files.selection(saved.record_id);
        value.file.target = { record_id: selection.file_id, selection_revision: selection.selection_revision };
      }
    }
    return value;
  };

  const read = (task: Task, before?: number): TaskCompletionHistory | undefined => {
    if (task.source_id !== LOCAL_TASK) return undefined;
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) {
      throw new RpcError('bad_request', 'Choose a valid page of task completions.', 400);
    }
    const rows = listRows.all(task.id, task.created_at, before ?? Number.MAX_SAFE_INTEGER, PAGE_SIZE + 1) as CompletionRow[];
    const page = rows.slice(0, PAGE_SIZE);
    return { files_available: files?.configured() === true, entries: page.map(entry),
      ...(rows.length > PAGE_SIZE ? { next_before: page[PAGE_SIZE - 1]!.sequence } : {}) };
  };

  const captureFile = (id: string, file: NonNullable<TaskCompletionEvidenceInput['file']>) => {
    if (!files?.configured()) throw new RpcError('not_configured', 'Saved files are unavailable on this server.', 503);
    const selection = files.selection(file.file_id);
    if (selection.selection_revision !== file.selection_revision) {
      throw new RpcError('resource_changed', 'The file changed. Choose the saved version again.', 409);
    }
    const prepared = files.prepare([selection]);
    if (prepared.error) throw prepared.error;
    const version = prepared.files[0]?.attachment.file_id;
    if (!version) throw new RpcError('resource_changed', 'The selected file version is unavailable.', 409);
    files.bind('task_completion', id, '', prepared);
    return { version, filename: selection.filename };
  };

  const complete = async (
    task: Task, input: TaskCompletionEvidenceInput, dispatch: (write: CompletionWriter) => Promise<{ task: Task }>,
  ): Promise<Task> => {
    if (task.source_id !== LOCAL_TASK || task.deleted_at != null || task.sync_state !== 'live' || task.pending_write) {
      throw new RpcError('resource_changed', 'Completion evidence requires a current Recued task.', 409);
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || typeof input.request_id !== 'string' || !requestId.test(input.request_id)
      || !timestamp(input.task_created_at) || !timestamp(input.expected_updated_at)
      || Object.keys(input).some(key => !['request_id', 'task_created_at', 'expected_updated_at', 'note', 'file'].includes(key))
      || (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > TASK_COMPLETION_NOTE_MAX))) {
      throw new RpcError('bad_request', 'Provide the current task and valid completion evidence.', 400);
    }
    const { request_id, file } = input;
    const note = input.note?.trim() || null;
    if (file !== undefined && (!file || typeof file !== 'object' || Array.isArray(file)
      || !isInboundFileRecordId(file.file_id) || typeof file.selection_revision !== 'string' || !revision.test(file.selection_revision)
      || Object.keys(file).some(key => key !== 'file_id' && key !== 'selection_revision'))) {
      throw new RpcError('bad_request', 'Choose a saved file version.', 400);
    }
    if (!note && !file) throw new RpcError('bad_request', 'Add a note or choose a saved file.', 400);
    const requestHash = createHash('sha256').update(JSON.stringify([
      task.id, input.task_created_at, input.expected_updated_at, note, file?.file_id, file?.selection_revision,
    ])).digest('hex');
    const prior = findRequest.get(request_id) as { request_hash: string } | undefined;
    if (prior) {
      if (prior.request_hash !== requestHash || task.created_at !== input.task_created_at) {
        throw new RpcError('resource_changed', 'That request already belongs to another completion.', 409);
      }
      return task;
    }

    const write = db.transaction<CompletionWriter>((change, now) => {
      const current = store.readTask(task.id);
      if (!current || current.done || current.created_at !== input.task_created_at || current.updated_at !== input.expected_updated_at
        || current.source_id !== LOCAL_TASK || current.sync_state !== 'live' || current.deleted_at != null || current.pending_write) {
        throw new RpcError('resource_changed', 'The task changed. Reopen it before completing it with evidence.', 409);
      }
      const saved = file ? captureFile(request_id, file) : undefined;
      const result = store.taskRepeats.complete(change, now);
      if (!result.task.done || result.task.completed_at === undefined) {
        throw new RpcError('resource_changed', 'This task occurrence could not be completed.', 409);
      }
      insert.run(request_id, requestHash, task.id, current.created_at, result.task.completed_at, note,
        saved?.version ?? null, saved?.filename ?? null);
      return result;
    });
    return (await dispatch(write.immediate)).task;
  };

  return { read, complete };
};

export type TaskCompletionEvidence = ReturnType<typeof createTaskCompletionEvidence>;
