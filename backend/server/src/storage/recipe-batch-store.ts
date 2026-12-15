import type Database from 'better-sqlite3';
import {
  RpcError, type RecipeBatchItemState, type RecordsRecipeBatch, type RecordsRecipeBatchRetry,
  type RecordsRecipeBatchListRequest, type RecordsRecipeBatchScope,
} from '@recued/contracts';

export interface RecipeBatchRecord {
  batch_id: string;
  request_digest: string;
  scope_key: string;
  recipe_id: string;
  recipe_name: string;
  recipe_revision: string;
  owner_token_id: string;
  owner_instance_id: string;
  created_at: number;
}

export interface RecipeBatchRow {
  batch_id: string;
  record_id: string;
  record_revision: string;
  state: RecipeBatchItemState;
  attempt: number;
  run_id: string | null;
  detail: string | null;
}

export const recordsRecipeBatchScopeKey = ({ owner, entity }: RecordsRecipeBatchScope): string =>
  JSON.stringify([owner.publisher, owner.pack_slug, entity]);

const ACTIVE = "('running', 'awaiting_approval', 'awaiting_peer')";
const MAX_ACTIVE_BATCHES = 12;
const RECENT_BATCHES = 20;

const canRecover = (row: RecipeBatchRow): boolean => row.run_id === null
  && (row.state === 'blocked' || row.state === 'retryable' || row.state === 'cancelled');
const reviewChanged = () => new RpcError('records_recipe_batch_changed', 'The remaining records changed. Review the batch again.', 409);

export const createRecipeBatchStore = (db: Database.Database, source: 'records' | 'files') => {
  // Keep the queue tables separate so a previous server release can still
  // process its Records queue without claiming newer Files work.
  const prefix = source === 'files' ? 'file_recipe_batch' : 'records_recipe_batch';
  const batches = `${prefix}es`;
  const items = `${prefix}_items`;
  const recoveries = `${prefix}_recoveries`;
  const itemName = source === 'files' ? 'file' : 'record';
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${batches} (
      batch_id TEXT PRIMARY KEY,
      request_digest TEXT NOT NULL,
      scope_key TEXT NOT NULL,
      recipe_id TEXT NOT NULL,
      recipe_name TEXT NOT NULL,
      recipe_revision TEXT NOT NULL,
      owner_token_id TEXT NOT NULL,
      owner_instance_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${items} (
      batch_id TEXT NOT NULL REFERENCES ${batches}(batch_id) ON DELETE CASCADE,
      record_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      record_revision TEXT NOT NULL,
      state TEXT NOT NULL,
      attempt INTEGER NOT NULL DEFAULT 0,
      run_id TEXT,
      detail TEXT,
      PRIMARY KEY (batch_id, record_id)
    );
    CREATE TABLE IF NOT EXISTS ${recoveries} (
      successor_batch_id TEXT PRIMARY KEY REFERENCES ${batches}(batch_id),
      source_batch_id TEXT NOT NULL REFERENCES ${batches}(batch_id)
    );
    CREATE INDEX IF NOT EXISTS ${recoveries}_source
      ON ${recoveries}(source_batch_id);
    CREATE INDEX IF NOT EXISTS ${batches}_scope
      ON ${batches}(scope_key, created_at, batch_id);
    CREATE INDEX IF NOT EXISTS ${prefix}_work
      ON ${items}(state, batch_id, ordinal)
      WHERE state IN ('queued', 'running', 'awaiting_approval', 'awaiting_peer');
  `);
  const batchById = db.prepare<[string], RecipeBatchRecord>(`SELECT * FROM ${batches} WHERE batch_id=?`);
  const itemsByBatch = db.prepare<[string], RecipeBatchRow>(
    `SELECT * FROM ${items} WHERE batch_id=? ORDER BY ordinal`,
  );
  const itemById = db.prepare<[string, string], RecipeBatchRow>(
    `SELECT * FROM ${items} WHERE batch_id=? AND record_id=?`,
  );
  const sourceBySuccessor = db.prepare<[string], { source_batch_id: string }>(
    `SELECT source_batch_id FROM ${recoveries} WHERE successor_batch_id=?`,
  );
  const successorItems = db.prepare<[string], { record_id: string; successor_batch_id: string }>(`
    SELECT item.record_id, recovery.successor_batch_id FROM ${recoveries} recovery
    JOIN ${items} item ON item.batch_id=recovery.successor_batch_id
    WHERE recovery.source_batch_id=?
  `);
  const linkRecovery = db.prepare(`INSERT INTO ${recoveries}(successor_batch_id,source_batch_id) VALUES (?,?)`);
  const activeCount = db.prepare<[], { count: number }>(`SELECT count(DISTINCT batch_id) AS count
    FROM ${items} WHERE state='queued' OR state IN ${ACTIVE}`);
  const overlapping = db.prepare<[string, string, string]>(`SELECT 1 FROM ${items} i
    JOIN ${batches} b USING (batch_id) WHERE b.scope_key=? AND b.recipe_id=? AND i.record_id=?
    AND (i.state='queued' OR i.state IN ${ACTIVE}) LIMIT 1`);
  const insert = db.prepare<RecipeBatchRecord>(`INSERT INTO ${batches} VALUES (
    @batch_id, @request_digest, @scope_key, @recipe_id, @recipe_name, @recipe_revision,
    @owner_token_id, @owner_instance_id, @created_at
  )`);
  const insertItem = db.prepare(`INSERT INTO ${items}(batch_id,record_id,ordinal,record_revision,state)
    VALUES (?,?,?,?,'queued')`);
  const active = db.prepare<[], RecipeBatchRow>(`SELECT * FROM ${items} WHERE state IN ${ACTIVE}`);
  const available = db.prepare<[], RecipeBatchRow>(`SELECT i.* FROM ${items} i
    JOIN ${batches} b USING (batch_id) WHERE i.state='queued'
    AND NOT EXISTS (SELECT 1 FROM ${items} a WHERE a.batch_id=i.batch_id AND a.state IN ${ACTIVE})
    ORDER BY b.created_at, b.batch_id, i.ordinal LIMIT 1`);
  const claim = db.prepare(`UPDATE ${items} SET state='running', attempt=attempt+1, run_id=NULL, detail=NULL
    WHERE batch_id=? AND record_id=? AND state='queued'`);
  const bind = db.prepare(`UPDATE ${items} SET run_id=? WHERE batch_id=? AND record_id=?
    AND attempt=? AND state='running' AND run_id IS NULL`);
  const settle = db.prepare(`UPDATE ${items} SET state=?, detail=? WHERE batch_id=? AND record_id=?
    AND attempt=? AND state=?`);
  const retry = db.prepare(`UPDATE ${items} SET state='queued', detail=NULL
    WHERE batch_id=? AND record_id=? AND state='retryable' AND attempt=? AND run_id IS NULL`);
  const stop = db.prepare(`UPDATE ${items} SET state='cancelled', detail=NULL WHERE batch_id=?
    AND (state='queued' OR (state='running' AND run_id IS NULL))`);
  const recent = db.prepare<[string, number], RecipeBatchRecord>(`SELECT b.* FROM ${batches} b WHERE b.scope_key=?
    ORDER BY EXISTS (SELECT 1 FROM ${items} i WHERE i.batch_id=b.batch_id
      AND (i.state='queued' OR i.state IN ${ACTIVE})) DESC, b.created_at DESC, b.batch_id DESC LIMIT ?`);

  const successors = (batchId: string) =>
    new Map(successorItems.all(batchId).map(row => [row.record_id, row.successor_batch_id]));
  const view = (batch: RecipeBatchRecord): RecordsRecipeBatch => {
    const source = sourceBySuccessor.get(batch.batch_id);
    const next = successors(batch.batch_id);
    const rows = itemsByBatch.all(batch.batch_id);
    return {
      batch_id: batch.batch_id, recipe_id: batch.recipe_id, recipe_name: batch.recipe_name, created_at: batch.created_at,
      ...(source ? { source_batch_id: source.source_batch_id } : {}),
      remaining_count: rows.filter(row => canRecover(row) && !next.has(row.record_id)).length,
      items: rows.map(row => {
        const successor_batch_id = next.get(row.record_id);
        return {
          record_id: row.record_id, state: row.state, attempt: row.attempt,
          ...(row.run_id ? { run_id: row.run_id } : {}), ...(row.detail ? { detail: row.detail } : {}),
          ...(successor_batch_id ? { successor_batch_id } : {}),
        };
      }),
    };
  };
  const requireBatch = (id: string): RecipeBatchRecord => {
    const batch = batchById.get(id);
    if (!batch) throw new RpcError('not_found', source === 'files' ? 'This file recipe batch could not be found.' : 'This Records batch could not be found.', 404);
    return batch;
  };
  const reviewRemaining = (scope: RecordsRecipeBatchScope, batchId: string, ids?: readonly string[]) => {
    const batch = requireBatch(batchId);
    if (batch.scope_key !== recordsRecipeBatchScopeKey(scope))
      throw new RpcError('not_found', 'This Records batch could not be found.', 404);
    const next = successors(batchId);
    const eligible = itemsByBatch.all(batchId).filter(row => canRecover(row) && !next.has(row.record_id));
    if (ids === undefined) {
      if (!eligible.length) throw reviewChanged();
      return { batch, rows: eligible };
    }
    const byId = new Map(eligible.map(row => [row.record_id, row]));
    const rows = ids.map(id => {
      const row = byId.get(id);
      if (!row) throw reviewChanged();
      return row;
    });
    return { batch, rows };
  };
  const checkCapacity = () => {
    if ((activeCount.get()?.count ?? 0) >= MAX_ACTIVE_BATCHES)
      throw new RpcError('batch_busy', `Wait for a batch to finish or stop its queued ${itemName}s.`, 409);
  };
  const checkOverlap = (batch: RecipeBatchRecord, id: string): void => {
    if (overlapping.get(batch.scope_key, batch.recipe_id, id))
      throw new RpcError('conflict', `This recipe is already queued or running for a selected ${itemName}.`, 409);
  };
  return {
    batch: requireBatch,
    get: (id: string) => batchById.get(id),
    view,
    list: (key: string, includeBatchId?: string) => {
      const rows = recent.all(key, RECENT_BATCHES);
      if (includeBatchId && !rows.some(row => row.batch_id === includeBatchId)) {
        const requested = batchById.get(includeBatchId);
        if (requested?.scope_key === key) rows.push(requested);
      }
      return rows.map(view);
    },
    reviewRemaining,
    create: db.transaction((batch: RecipeBatchRecord, records: readonly { id: string; revision: string }[], sourceBatchId?: string) => {
      const existing = batchById.get(batch.batch_id);
      if (existing) {
        if (existing.request_digest !== batch.request_digest)
          throw new RpcError('conflict', 'This request already started a different batch.', 409);
        return view(existing);
      }
      checkCapacity();
      for (const record of records) checkOverlap(batch, record.id);
      insert.run(batch);
      records.forEach((record, index) => insertItem.run(batch.batch_id, record.id, index, record.revision));
      if (sourceBatchId) linkRecovery.run(batch.batch_id, sourceBatchId);
      return view(batch);
    }).immediate,
    active: () => active.all(),
    claim: db.transaction(() => {
      const row = available.get();
      if (!row || claim.run(row.batch_id, row.record_id).changes !== 1) return null;
      return itemById.get(row.batch_id, row.record_id) ?? null;
    }).immediate,
    bindRun: (row: RecipeBatchRow, runId: string) =>
      bind.run(runId, row.batch_id, row.record_id, row.attempt).changes === 1,
    settle: (row: RecipeBatchRow, state: RecipeBatchItemState, detail?: string) =>
      settle.run(state, detail ?? null, row.batch_id, row.record_id, row.attempt, row.state),
    retry: db.transaction(({ batch_id, record_id, expected_attempt }: RecordsRecipeBatchRetry) => {
      const batch = requireBatch(batch_id);
      const row = itemById.get(batch_id, record_id);
      if (!row) throw new RpcError('not_found', `This ${itemName} is not in the batch.`, 404);
      if (row.state === 'retryable' && row.attempt === expected_attempt && row.run_id === null && !successors(batch_id).has(record_id)) {
        checkOverlap(batch, record_id);
        if (!itemsByBatch.all(batch_id).some(item => item.state === 'queued' || item.state === 'running'
          || item.state === 'awaiting_approval' || item.state === 'awaiting_peer')) checkCapacity();
        retry.run(batch_id, record_id, expected_attempt);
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
