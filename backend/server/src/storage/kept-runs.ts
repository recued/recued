import type Database from 'better-sqlite3';
import { isCommitStatus, isTerminalCommitStatus, RpcError, type ExecutionListCursor } from '@recued/contracts';
import type { AuditEntry } from '@recued/storage';

/** Retention decisions live beside the audit row so replacing the row cannot release a keep. */
const TABLE = 'audit_kept_runs';
const STARTED_AT = "json_extract(audit_entries.data, '$.started_at')";
const KEPT_ENTRIES = `${TABLE} AS kept CROSS JOIN audit_entries ON audit_entries.key = kept.run_id`;

export const RUN_NOT_KEPT_SQL = `NOT EXISTS (SELECT 1 FROM ${TABLE} WHERE run_id = audit_entries.key)`;

export const ensureKeptRunsSchema = (db: Database.Database): void => {
  db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    run_id TEXT PRIMARY KEY NOT NULL,
    kept_at INTEGER NOT NULL
  ) WITHOUT ROWID`);
};

export const keptRunIdsBefore = (db: Database.Database, before: number): string[] =>
  db.prepare(`SELECT kept.run_id FROM ${KEPT_ENTRIES} WHERE ${STARTED_AT} < ? ORDER BY kept.run_id`)
    .pluck().all(before) as string[];

export const canKeepRun = (entry: Pick<AuditEntry, 'reserve' | 'commit_status'>): boolean =>
  entry.reserve !== true && isCommitStatus(entry.commit_status) && isTerminalCommitStatus(entry.commit_status);

export const createKeptRuns = (db: Database.Database, now: () => number = Date.now) => {
  ensureKeptRunsSchema(db);
  const read = db.prepare(`SELECT kept_at FROM ${TABLE} WHERE run_id = ?`).pluck();
  const get = (runId: string): number | null => (read.get(runId) as number | undefined) ?? null;
  const set = db.prepare(`INSERT INTO ${TABLE}(run_id, kept_at) VALUES (?, ?) ON CONFLICT(run_id) DO NOTHING`);
  const drop = db.prepare(`DELETE FROM ${TABLE} WHERE run_id = ?`);

  return {
    get,
    change: db.transaction((runId: string, keep: boolean): number | null => {
      const data = db.prepare('SELECT data FROM audit_entries WHERE key = ?').pluck().get(runId) as string | undefined;
      if (data === undefined) throw new RpcError('not_found', 'This run is no longer available.', 404);
      if (!canKeepRun(JSON.parse(data) as AuditEntry)) {
        throw new RpcError('conflict', 'Choose a finished recipe run to keep.', 409);
      }
      if (keep) set.run(runId, now());
      else drop.run(runId);
      return get(runId);
    }).immediate,
    page(options: { since?: number; until?: number; recipe_id?: string; cursor?: ExecutionListCursor; page_size: number }): AuditEntry[] {
      const page = db.prepare(`SELECT audit_entries.data FROM ${KEPT_ENTRIES}
        WHERE (@since IS NULL OR ${STARTED_AT} >= @since)
          AND (@until IS NULL OR ${STARTED_AT} <= @until)
          AND (@recipe_id IS NULL OR json_extract(audit_entries.data, '$.recipe_id') = @recipe_id)
          AND (@last_started_at IS NULL OR ${STARTED_AT} < @last_started_at
            OR (${STARTED_AT} = @last_started_at AND kept.run_id < @last_run_id))
        ORDER BY ${STARTED_AT} DESC, kept.run_id DESC LIMIT @page_size`).pluck();
      return (page.all({
        since: options.since ?? null, until: options.until ?? null, recipe_id: options.recipe_id ?? null,
        last_started_at: options.cursor?.last_started_at ?? null, last_run_id: options.cursor?.last_run_id ?? null,
        page_size: options.page_size,
      }) as string[]).map(data => JSON.parse(data) as AuditEntry);
    },
  };
};

export type KeptRuns = ReturnType<typeof createKeptRuns>;
