import type Database from 'better-sqlite3';
import { RpcError, type FormResponseBatch, type FormResponseBatchItem, type FormResponseBatchItemState } from '@recued/contracts';

export interface FormResponseBatchRecord {
  batch_id: string;
  request_digest: string;
  form_definition_id: string;
  recipe_id: string;
  recipe_name: string;
  recipe_revision: string;
  owner_token_id: string;
  owner_instance_id: string;
  created_at: number;
}

export interface FormResponseBatchRow {
  batch_id: string;
  submission_id: string;
  response_revision: string;
  state: FormResponseBatchItemState;
  attempt: number;
  run_id: string | null;
  detail: string | null;
}

const ACTIVE = "('running', 'awaiting_approval', 'awaiting_peer')";
const MAX_ACTIVE_BATCHES = 12;
const RECENT_BATCHES = 20;

export const createFormResponseBatchStore = (db: Database.Database) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS form_response_batches (
      batch_id TEXT PRIMARY KEY,
      request_digest TEXT NOT NULL,
      form_definition_id TEXT NOT NULL,
      recipe_id TEXT NOT NULL,
      recipe_name TEXT NOT NULL,
      recipe_revision TEXT NOT NULL,
      owner_token_id TEXT NOT NULL,
      owner_instance_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS form_response_batch_items (
      batch_id TEXT NOT NULL REFERENCES form_response_batches(batch_id) ON DELETE CASCADE,
      submission_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      response_revision TEXT NOT NULL,
      state TEXT NOT NULL,
      attempt INTEGER NOT NULL DEFAULT 0,
      run_id TEXT,
      detail TEXT,
      PRIMARY KEY (batch_id, submission_id)
    );
    CREATE INDEX IF NOT EXISTS form_response_batch_item_work
      ON form_response_batch_items(state, batch_id, ordinal)
      WHERE state IN ('queued', 'running', 'awaiting_approval', 'awaiting_peer');
  `);
  const batchById = db.prepare<[string], FormResponseBatchRecord>('SELECT * FROM form_response_batches WHERE batch_id=?');
  const itemsByBatch = db.prepare<[string], FormResponseBatchRow>(
    'SELECT * FROM form_response_batch_items WHERE batch_id=? ORDER BY ordinal',
  );
  const itemById = db.prepare<[string, string], FormResponseBatchRow>(
    'SELECT * FROM form_response_batch_items WHERE batch_id=? AND submission_id=?',
  );
  const activeCount = db.prepare<[], { count: number }>(`SELECT count(DISTINCT batch_id) AS count
    FROM form_response_batch_items WHERE state='queued' OR state IN ${ACTIVE}`);
  const insert = db.prepare<FormResponseBatchRecord>(`INSERT INTO form_response_batches VALUES (
    @batch_id, @request_digest, @form_definition_id, @recipe_id, @recipe_name,
    @recipe_revision, @owner_token_id, @owner_instance_id, @created_at
  )`);
  const insertItem = db.prepare(`INSERT INTO form_response_batch_items(batch_id, submission_id, ordinal, response_revision, state)
    VALUES (?,?,?,?,'queued')`);
  const active = db.prepare<[], FormResponseBatchRow>(`SELECT * FROM form_response_batch_items WHERE state IN ${ACTIVE}`);
  const alreadyQueued = db.prepare<[string, string]>(`SELECT 1 FROM form_response_batch_items i
    JOIN form_response_batches b USING (batch_id) WHERE b.recipe_id=? AND i.submission_id=?
    AND (i.state='queued' OR i.state IN ${ACTIVE}) LIMIT 1`);
  const available = db.prepare<[], FormResponseBatchRow>(`SELECT i.* FROM form_response_batch_items i
    JOIN form_response_batches b USING (batch_id) WHERE i.state='queued'
    AND NOT EXISTS (SELECT 1 FROM form_response_batch_items a WHERE a.batch_id=i.batch_id AND a.state IN ${ACTIVE})
    ORDER BY b.created_at, b.batch_id, i.ordinal LIMIT 1`);
  const next = db.prepare(`UPDATE form_response_batch_items SET state='running', attempt=attempt+1, run_id=NULL, detail=NULL
    WHERE batch_id=? AND submission_id=? AND state='queued'`);
  const bind = db.prepare(`UPDATE form_response_batch_items SET run_id=? WHERE batch_id=? AND submission_id=?
    AND attempt=? AND state='running' AND run_id IS NULL`);
  const setState = db.prepare(`UPDATE form_response_batch_items SET state=?, detail=? WHERE batch_id=? AND submission_id=?
    AND attempt=? AND state=?`);
  const retry = db.prepare(`UPDATE form_response_batch_items SET state='queued', detail=NULL WHERE batch_id=? AND submission_id=?
    AND state='retryable' AND attempt=?`);
  const stop = db.prepare(`UPDATE form_response_batch_items SET state='cancelled', detail=NULL WHERE batch_id=?
    AND (state='queued' OR (state='running' AND run_id IS NULL))`);
  const recent = db.prepare<[number], FormResponseBatchRecord>(`SELECT b.* FROM form_response_batches b
    ORDER BY EXISTS (SELECT 1 FROM form_response_batch_items i WHERE i.batch_id=b.batch_id
      AND (i.state='queued' OR i.state IN ${ACTIVE})) DESC, b.created_at DESC, b.batch_id DESC LIMIT ?`);

  const view = (batch: FormResponseBatchRecord): FormResponseBatch => ({
    batch_id: batch.batch_id, form_definition_id: batch.form_definition_id, recipe_id: batch.recipe_id,
    recipe_name: batch.recipe_name, created_at: batch.created_at,
    items: itemsByBatch.all(batch.batch_id).map((row): FormResponseBatchItem => ({
      submission_id: row.submission_id, state: row.state, attempt: row.attempt,
      ...(row.run_id ? { run_id: row.run_id } : {}), ...(row.detail ? { detail: row.detail } : {}),
    })),
  });
  const requireBatch = (id: string): FormResponseBatchRecord => {
    const batch = batchById.get(id);
    if (!batch) throw new RpcError('not_found', 'This batch could not be found.', 404);
    return batch;
  };
  const checkCapacity = () => {
    if ((activeCount.get()?.count ?? 0) >= MAX_ACTIVE_BATCHES)
      throw new RpcError('batch_busy', 'Wait for a batch to finish or stop its queued responses.', 409);
  };
  const checkOverlap = (recipeId: string, responseId: string): void => {
    if (alreadyQueued.get(recipeId, responseId))
      throw new RpcError('conflict', 'This recipe is already queued or running for a selected response.', 409);
  };

  return {
    batch: requireBatch,
    get: (id: string) => batchById.get(id),
    view,
    list: () => recent.all(RECENT_BATCHES).map(view),
    create: db.transaction((batch: FormResponseBatchRecord, responses: readonly { id: string; revision: string }[]) => {
      const existing = batchById.get(batch.batch_id);
      if (existing) {
        if (existing.request_digest !== batch.request_digest)
          throw new RpcError('conflict', 'This request already started a different batch.', 409);
        return view(existing);
      }
      checkCapacity();
      for (const response of responses) checkOverlap(batch.recipe_id, response.id);
      insert.run(batch);
      responses.forEach((response, ordinal) => insertItem.run(batch.batch_id, response.id, ordinal, response.revision));
      return view(batch);
    }).immediate,
    active: () => active.all(),
    claim: db.transaction(() => {
      const row = available.get();
      if (!row || next.run(row.batch_id, row.submission_id).changes !== 1) return null;
      return itemById.get(row.batch_id, row.submission_id) ?? null;
    }).immediate,
    bindRun: (row: FormResponseBatchRow, runId: string) =>
      bind.run(runId, row.batch_id, row.submission_id, row.attempt).changes === 1,
    settle: (row: FormResponseBatchRow, state: FormResponseBatchItemState, detail?: string) =>
      setState.run(state, detail ?? null, row.batch_id, row.submission_id, row.attempt, row.state),
    retry: db.transaction((id: string, responseId: string, attempt: number) => {
      const batch = requireBatch(id);
      const row = itemById.get(id, responseId);
      if (!row) throw new RpcError('not_found', 'This response is not in the batch.', 404);
      if (row.state === 'retryable' && row.attempt === attempt) {
        checkOverlap(batch.recipe_id, responseId);
        if (!itemsByBatch.all(id).some(item => item.state === 'queued' || item.state === 'running'
          || item.state === 'awaiting_approval' || item.state === 'awaiting_peer')) checkCapacity();
        retry.run(id, responseId, attempt);
      }
      return view(batch);
    }).immediate,
    stop: db.transaction((id: string) => {
      const batch = requireBatch(id);
      stop.run(id);
      return view(batch);
    }).immediate,
  };
};
