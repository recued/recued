/** Phase B audit retention pruner.
 *
 *  Two-pass reclaim for the `audit` gate:
 *   1. Age-based pass  — drop every non-reserve audit_entries row
 *      where `started_at < now - retention_days * 86400000`, and
 *      every non-reserve audit_activities row where
 *      `timestamp < now - retention_days * 86400000`.
 *   2. Size-based pass — if post-age usage still exceeds
 *      `prune_at_pct × quota`, drop oldest non-reserve rows up to
 *      `prune_max_rows_per_run`, never allowing the non-reserve
 *      tail to fall below the reserve floor (`quota × reserve_pct`).
 *
 *  Reserve rows (pressure-transition, kill-switch, quota-exceeded,
 *  account-mismatch-rejected, audit-retention-prune, etc.) are
 *  excluded from both passes — they're the ledger we care most
 *  about keeping. `'awaiting_approval'` run anchors are likewise
 *  excluded from both entry passes (D-157 N.8): a paused run's anchor
 *  is the user's pending approval, and pruning it would strand the
 *  run's checkpoint — see `nonAwaitingSql` below.
 *
 *  Bytes-freed are reported by the audit store's `onBytesChanged`
 *  hook, which feeds the audit gate. After the pruner runs, it
 *  `setUsed`s the gate to the recomputed total so rounding drift
 *  across many partial writes doesn't accumulate.
 *
 *  The pruner is idempotent and coalesces concurrent calls into a
 *  single in-flight Promise — two cron ticks firing close together
 *  share the same result. */

import type Database from 'better-sqlite3';
import type { StorageGate } from '@recued/storage-gate';
import type { AuditLogStore } from '@recued/storage';
import { RESERVE_ACTIONS } from '@recued/storage';

import { readAuditUsageBytes } from './audit-usage-counter.js';
import { RUN_NOT_HELD_SQL, runCommits } from './storage/run-commits.js';
import { ensureKeptRunsSchema, RUN_NOT_KEPT_SQL } from './storage/kept-runs.js';

export interface AuditRetentionConfig {
  /** Keep all entries younger than this. `null` disables age-based
   *  prune entirely (the post-D-120 default per
   *  `MEMORY_RETENTION_DEFAULT_DAYS`); size-based reclaim still runs.
   *  Wire format: the runtime-config schema carries `0` as the
   *  no-expiry sentinel; `bin.ts` collapses `0 → null` here. */
  retentionDays: number | null;
  /** Byte ceiling for the audit surface. Mirrors
   *  `audit.quota.bytes`. */
  quotaBytes: number;
  /** Size-based prune kicks in once usage > `pruneAtPct × quota`.
   *  Default 70. */
  pruneAtPct: number;
  /** Rows per size-based pass. Default 1000. */
  pruneMaxRowsPerRun: number;
  /** Reserve floor (percentage of quota) that size-based pass must
   *  leave intact — the pruner never evicts non-reserve rows when
   *  doing so would leave more reserve bytes than non-reserve. */
  reservePct: number;
}

export interface AuditRetentionDeps {
  db: Database.Database;
  auditLog: AuditLogStore;
  /** Optional — when wired, `setUsed` after prune keeps the gate
   *  aligned with live row totals. */
  gate?: StorageGate;
  now?: () => number;
  /** Live config view. Reads on every call so runtime reconfigure
   *  (Commit 11) takes effect without restart. */
  config: () => AuditRetentionConfig;
}

export interface PruneResult {
  /** Rows dropped across both tables. */
  rows_removed: number;
  /** Byte count released per `SUM(length(data))`. */
  bytes_freed: number;
  /** True when the age-based pass fired (i.e. the cutoff window
   *  removed at least one row). */
  age_pass_ran: boolean;
  /** True when the size-based pass fired. */
  size_pass_ran: boolean;
  /** Wall-clock duration of the whole pass. */
  duration_ms: number;
}

export interface AuditRetention {
  run(): Promise<PruneResult>;
  /** Cron-ready wrapper — never throws; logs errors on the audit log
   *  (via `audit_retention_prune` activity) and returns the result. */
  runSafe(): Promise<PruneResult | null>;
}

export const createAuditRetention = (deps: AuditRetentionDeps): AuditRetention => {
  ensureKeptRunsSchema(deps.db);
  let inflight: Promise<PruneResult> | null = null;

  const cutoffMs = (now: number, retentionDays: number): number =>
    now - retentionDays * 86_400_000;

  const reserveSql = `(json_extract(data, '$.reserve') IS NULL OR json_extract(data, '$.reserve') != 1)`;

  // D-157 N.8 (codex BLOCKER fold) — an `'awaiting_approval'` run anchor
  // is the user's pending approval, the I-8 analog of an unreconciled
  // `in_doubt` commit: pruning it strands the paused run's checkpoint
  // (the resumer can no longer recover config / execution_source) and
  // hands the checkpoint sweep an "orphan" it would garbage-collect —
  // a dropped decision. Exempt from BOTH passes. Self-bounding: the row
  // is INSERT-OR-REPLACEd to a terminal status the moment the run
  // resumes / is denied / is expired by the checkpoint staleness guard,
  // and outstanding-approval volume is a handful of rows at most.
  // ⛔ D-403 slice 5 — and a run held for a PEER'S answer (`awaiting_peer`, D-234): the same checkpoint
  // waits on it. This kept only `awaiting_approval` before (`storage/run-commits.ts`).
  const removableRuns = `${reserveSql} AND ${RUN_NOT_HELD_SQL} AND ${RUN_NOT_KEPT_SQL}`;
  // A run's commits go with it, but those a failed run, a reviewed execution or the owner still needs.
  // Looked up at each pass: the commits table may be made after this pruner.
  const commitsNow = () => { try { return runCommits(deps.db); } catch { return undefined; } };

  /** ⛔ WAS A FULL SCAN OF THE ENTIRE AUDIT CORPUS, on an HOURLY tick, to
   *  answer "am I over the trigger?" — which on a healthy server is always
   *  "no". Measured on the old statement: 0.18ms at 1k rows, 33ms at 100k,
   *  124ms at 400k, linear; D-230's 5 GB quota puts the steady-state corpus in
   *  the millions of rows, i.e. seconds per tick.
   *
   *  Now an O(1) read of a counter SQLite maintains through triggers, so every
   *  writer and deleter — including the raw `DELETE FROM audit_entries`
   *  statements below and in `audit-compaction`, which never went through the
   *  store — is covered by the schema rather than by a contract each caller
   *  has to remember. See `audit-usage-counter.ts` for why the storage gate's
   *  existing total could not be used instead. */
  const measureAuditUsage = (): number => readAuditUsageBytes(deps.db);

  const measureReserveTotal = (): number => {
    const row = deps.db
      .prepare(
        `SELECT COALESCE(
           (SELECT SUM(length(data)) FROM audit_entries
              WHERE json_extract(data, '$.reserve') = 1), 0
         ) + COALESCE(
           (SELECT SUM(length(data)) FROM audit_activities
              WHERE json_extract(data, '$.reserve') = 1), 0
         ) AS total`,
      )
      .get() as { total: number };
    return row.total;
  };

  const ageBasedPrune = (cfg: AuditRetentionConfig, now: number): {
    rowsRemoved: number;
    bytesFreed: number;
  } => {
    if (cfg.retentionDays === null) return { rowsRemoved: 0, bytesFreed: 0 };
    const cutoff = cutoffMs(now, cfg.retentionDays);
    // Capture the bytes we're about to drop BEFORE deleting, since
    // `length(data)` is only computable while the row exists.
    const entriesBytes = deps.db
      .prepare(
        `SELECT COALESCE(SUM(length(data)), 0) AS total FROM audit_entries
           WHERE json_extract(data, '$.started_at') < ? AND ${removableRuns}`,
      )
      .get(cutoff) as { total: number };
    const activitiesBytes = deps.db
      .prepare(
        `SELECT COALESCE(SUM(length(data)), 0) AS total FROM audit_activities
           WHERE json_extract(data, '$.timestamp') < ? AND ${reserveSql}`,
      )
      .get(cutoff) as { total: number };

    const commits = commitsNow();
    if (commits) {
      for (const run of deps.db.prepare(`SELECT key, json_extract(data, '$.commit_status') AS status FROM audit_entries
          WHERE json_extract(data, '$.started_at') < ? AND ${removableRuns}`).all(cutoff) as Array<{ key: string; status: unknown }>) {
        commits.drop(run.key, run.status);
      }
    }
    const entriesRes = deps.db
      .prepare(
        `DELETE FROM audit_entries
           WHERE json_extract(data, '$.started_at') < ? AND ${removableRuns}`,
      )
      .run(cutoff);
    const activitiesRes = deps.db
      .prepare(
        `DELETE FROM audit_activities
           WHERE json_extract(data, '$.timestamp') < ? AND ${reserveSql}`,
      )
      .run(cutoff);

    return {
      rowsRemoved: entriesRes.changes + activitiesRes.changes,
      bytesFreed: entriesBytes.total + activitiesBytes.total,
    };
  };

  /** Drop oldest non-reserve rows across both tables until either
   *  the budget caps the work OR the reserve floor would be crossed.
   *  Returns { rowsRemoved, bytesFreed }. */
  const sizeBasedPrune = async (
    cfg: AuditRetentionConfig,
  ): Promise<{ rowsRemoved: number; bytesFreed: number }> => {
    const cap = cfg.pruneMaxRowsPerRun;
    const reserveFloor = Math.floor(cfg.quotaBytes * (cfg.reservePct / 100));
    // We never drop non-reserve rows below the reserve floor — if
    // reserve total already exceeds floor, the pruner is free to
    // shrink non-reserve to zero. The constraint is more subtle:
    // `non_reserve_bytes` should not fall below
    // `reserveFloor - reserve_bytes`. In practice just use the pruner
    // as a guard against runaway growth; this clause keeps us honest
    // when the reserve tier is nearly empty.
    const reserveBytes = measureReserveTotal();
    const minNonReserveFloor = Math.max(0, reserveFloor - reserveBytes);

    let rowsRemoved = 0;
    let bytesFreed = 0;

    // Age-oldest non-reserve entries — entries (by started_at) then
    // activities (by timestamp). Shared cap across both tables.
    const entriesOldest = deps.db
      .prepare(
        `SELECT key, length(data) AS len, json_extract(data, '$.commit_status') AS status FROM audit_entries
           WHERE ${removableRuns}
           ORDER BY json_extract(data, '$.started_at') ASC
           LIMIT ?`,
      )
      .all(cap) as Array<{ key: string; len: number; status: unknown }>;
    // ⛔ MEASURED ONCE, THEN TRACKED — not re-measured per row.
    //
    //  `measureAuditUsage()` is `SUM(length(data))` over both audit tables: a
    //  FULL SCAN of the entire audit corpus. It used to be called inside both
    //  delete loops, i.e. once per deleted row, making a single pass
    //  O(rows_deleted x corpus). Measured before the change: deleting 5 rows
    //  cost 10 full scans, 50 cost 55, and 500 cost 505 — and
    //  `pruneMaxRowsPerRun` defaults to 1000, so one pass on a 100k-row audit
    //  table did on the order of 10^8 row reads. Invisible on a fresh install,
    //  quadratic as the server ages, which is exactly the long-horizon shape
    //  the audit exists to catch (found 2026-08-04 by its optimization pass).
    //
    //  The running total is EXACT, not an approximation. Deleting a row of
    //  `length(data) = len` reduces the sum by exactly `len`; `reserveBytes` is
    //  unaffected because both queries exclude reserve rows (`reserveSql`), and
    //  node is single-threaded so nothing else writes these tables mid-loop.
    //  The activities loop CONTINUES this running total rather than restarting
    //  it — `measureAuditUsage` spans both tables, so a re-measure there would
    //  have picked up the entries deletions and a fresh start would not.
    let nonReserveBytes = measureAuditUsage() - reserveBytes;

    // ⛔ ONE TRANSACTION, TWO HOISTED STATEMENTS — not one of each per row.
    //
    //  Each `.run()` outside an explicit transaction is its own implicit
    //  transaction, i.e. its own WAL commit. Deleting `pruneMaxRowsPerRun`
    //  (default 1000) rows therefore paid 1000 commits AND re-`prepare`d the
    //  same DELETE 1000 times. Measured on a file-backed WAL database — the
    //  shape the server actually runs, and the reason an `:memory:` benchmark
    //  is useless here: it has no commits to pay for and reported a quarter of
    //  the real cost.
    //
    //  ⚠ The loops stay SYNCHRONOUS inside `db.transaction()`. better-sqlite3
    //  transactions are synchronous by construction; an `await` in here would
    //  silently break atomicity rather than fail.
    const deleteEntry = deps.db.prepare(`DELETE FROM audit_entries WHERE key = ? AND ${removableRuns}`);
    const commits = commitsNow();
    const deleteActivity = deps.db.prepare(`DELETE FROM audit_activities WHERE key = ?`);

    deps.db.transaction(() => {
      for (const row of entriesOldest) {
        // Check floor BEFORE deleting.
        if (nonReserveBytes - row.len < minNonReserveFloor) break;
        if (!deleteEntry.run(row.key).changes) continue;
        commits?.drop(row.key, row.status);
        nonReserveBytes -= row.len;
        rowsRemoved++;
        bytesFreed += row.len;
      }

      if (rowsRemoved < cap) {
        const remaining = cap - rowsRemoved;
        const activitiesOldest = deps.db
          .prepare(
            `SELECT key, length(data) AS len FROM audit_activities
               WHERE ${reserveSql}
               ORDER BY json_extract(data, '$.timestamp') ASC
               LIMIT ?`,
          )
          .all(remaining) as Array<{ key: string; len: number }>;
        for (const row of activitiesOldest) {
          if (nonReserveBytes - row.len < minNonReserveFloor) break;
          deleteActivity.run(row.key);
          nonReserveBytes -= row.len;
          rowsRemoved++;
          bytesFreed += row.len;
        }
      }
    })();

    return { rowsRemoved, bytesFreed };
  };

  const runOnce = async (): Promise<PruneResult> => {
    const start = deps.now?.() ?? Date.now();
    const cfg = deps.config();

    // Age-based pass no-ops when retention is null — user has opted
    // into "keep forever." Size-based reclaim still runs below
    // because it protects the quota, not the retention window.
    const ageRes = deps.db.transaction(() => ageBasedPrune(cfg, start)).immediate();
    const pruneTrigger = Math.floor(cfg.quotaBytes * (cfg.pruneAtPct / 100));
    let sizeRes = { rowsRemoved: 0, bytesFreed: 0 };
    let size_pass_ran = false;
    if (measureAuditUsage() > pruneTrigger) {
      size_pass_ran = true;
      sizeRes = await sizeBasedPrune(cfg);
    }

    const rows_removed = ageRes.rowsRemoved + sizeRes.rowsRemoved;
    const bytes_freed = ageRes.bytesFreed + sizeRes.bytesFreed;

    // Re-anchor the gate's `used` to the ground-truth byte total so
    // many per-row delta ticks don't drift the gate over time.
    if (deps.gate) deps.gate.setUsed(measureAuditUsage());

    const end = deps.now?.() ?? Date.now();
    const result: PruneResult = {
      rows_removed,
      bytes_freed,
      age_pass_ran: ageRes.rowsRemoved > 0,
      size_pass_ran,
      duration_ms: end - start,
    };

    // Emit an audit_retention_prune activity only when actual work
    // happened. Reserve-class (auto-classified by `RESERVE_ACTIONS`),
    // so it survives its own prune.
    if (rows_removed > 0) {
      await deps.auditLog.logActivity({
        activity_id: '',
        timestamp: end,
        action: 'audit_retention_prune',
        target: 'audit',
        detail: `rows=${rows_removed} bytes=${bytes_freed} age=${ageRes.rowsRemoved} size=${sizeRes.rowsRemoved}`,
      });
    }

    return result;
  };

  return {
    async run() {
      if (inflight) return inflight;
      inflight = runOnce().finally(() => {
        inflight = null;
      });
      return inflight;
    },

    async runSafe() {
      try {
        return await this.run();
      } catch (err) {
        // Pruner failures surface via an audit activity so the user
        // sees something went wrong without the cron crashing.
        try {
          await deps.auditLog.logActivity({
            activity_id: '',
            timestamp: deps.now?.() ?? Date.now(),
            action: 'audit_retention_prune',
            target: 'audit',
            detail: `error: ${err instanceof Error ? err.message : String(err)}`,
          });
        } catch { /* best-effort */ }
        return null;
      }
    },
  };
};

// ────────────────────────────────────────────────────────────────
// Reserve-action export for other modules
// ────────────────────────────────────────────────────────────────

// Re-export so callers that need to check reserve classification
// without pulling in `@recued/storage` directly stay dependency-free
// at the server-side composition surface.
export { RESERVE_ACTIONS };
