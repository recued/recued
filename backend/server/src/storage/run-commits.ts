/** D-403 slice 5 — what goes with a run when run history is pruned or purged, and what never does.
 *
 *  Every action a run takes is a commit (`commits`: its arguments and its output), and nothing ever deleted
 *  one: the owner's purge of run history and the automatic prunes took the run's record and its links and
 *  left its commits behind, outside the run log's byte count, read in full at every boot. A run's commits
 *  now go with it, except:
 *  - one still pending or running, or in doubt: the owner reconciles an in-doubt action;
 *  - one a reviewed execution holds (`preapproval`): its records read it;
 *  - every commit of a failed run: a torn saga's compensation reads what its earlier steps did.
 *
 *  ⛔ And a run that is held is never taken, its commits neither: one waiting for the owner's approval, and
 *  one waiting for a peer's answer (`isHeldRunAnchorStatus`). Its checkpoint resumes it later, and a run
 *  record taken from under it strands the answer. The prunes kept only the first before. */
import type Database from 'better-sqlite3';

/** A run record (`audit_entries`) that is not held: neither waiting for the owner's approval nor for a
 *  peer's answer. */
export const RUN_NOT_HELD_SQL = `(json_extract(data, '$.commit_status') IS NULL
  OR json_extract(data, '$.commit_status') NOT IN ('awaiting_approval', 'awaiting_peer'))`;

/** A run record whose commits all stay: a failed run's, which a saga may still compensate. */
const RUN_KEEPS_COMMITS_SQL = `coalesce(json_extract(data, '$.commit_status'), '') = 'failed'`;

/** A commit that goes with its run: finished, not in doubt, not held by a reviewed execution. */
const COMMIT_GOES_SQL = `json_extract(data, '$.status') IN ('succeeded', 'failed', 'cancelled', 'killed')
  AND json_extract(data, '$.preapproval') IS NULL`;

export interface RunCommits {
  /** The bytes of the commits that would go with the runs a WHERE over `audit_entries` selects. */
  bytesOfRuns(runWhere: string, ...params: unknown[]): number;
  /** Deletes one run's commits that go with it; how many went. */
  drop(runKey: string, runStatus: unknown): number;
}

/** Absent when this database keeps no commits. */
export const runCommits = (db: Database.Database): RunCommits | undefined => {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'commits'").get()) return undefined;
  // Through `commits_request_id_idx`.
  const drop = db.prepare(`DELETE FROM commits WHERE json_extract(data, '$.request_id') = ? AND ${COMMIT_GOES_SQL}`);
  return {
    bytesOfRuns: (runWhere, ...params) => (db.prepare(`SELECT coalesce(sum(length(data)), 0) AS bytes FROM commits
      WHERE json_extract(data, '$.request_id') IN (SELECT key FROM audit_entries WHERE (${runWhere}) AND NOT ${RUN_KEEPS_COMMITS_SQL})
        AND ${COMMIT_GOES_SQL}`).get(...params) as { bytes: number }).bytes,
    drop: (runKey, runStatus) => (runStatus === 'failed' ? 0 : drop.run(runKey).changes),
  };
};
