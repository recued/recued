/** D-403 slice 5 — the owner deletes the visits to the server's public pages and links from before a date.
 *
 *  The owner, 2026-11-28: *"do slice 5"*. `public_endpoint_access_log` keeps a row for every request to a
 *  public page, form, drop link or status link (rejected and rate-limited ones too, and every refresh of an
 *  open status page), so the internet decides how fast it grows, and nothing ever deleted one: its schema
 *  promises 90 days (D-149 §N.6), never built. Nothing points at a visit. ⛔ The last 7 days stay whatever
 *  the owner chooses: the Abuse Inbox reads them. */
import type Database from 'better-sqlite3';

const TABLE = 'public_endpoint_access_log';
/** The days the Abuse Inbox reads (`reception-visitor-ux.ts`), which a purge never takes. */
export const VISITS_KEPT_DAYS = 7;
const BATCH = 2_000;

export interface VisitsPurge {
  available(): boolean;
  /** Every visit: how many, the oldest, and how many in the last 30 days. Through `accessed_at`'s index. */
  totals(since: number): { items: number; oldest: number | null; added: number };
  count(before: number): { items: number; bytes: number; oldest: number | null; newest: number | null };
  purge(before: number): Promise<{ deleted: number; bytes_freed: number }>;
}

const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

export const createVisitsPurge = (db: Database.Database): VisitsPurge => {
  const live = (): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(TABLE);
  /** A visit's bytes, as its row keeps them. */
  const BYTES = `coalesce(length(id), 0) + coalesce(length(endpoint_id), 0) + coalesce(length(source_ip_hash), 0)
    + coalesce(length(user_agent_hash), 0) + coalesce(length(action_taken), 0) + coalesce(length(outcome), 0)
    + coalesce(length(url_path_redacted), 0) + coalesce(length(metadata_blob), 0) + 8`;
  return {
    available: live,
    totals(since) {
      // Each through the index: the internet decides how many there are.
      return db.prepare(`SELECT (SELECT count(*) FROM ${TABLE}) AS items, (SELECT min(accessed_at) FROM ${TABLE}) AS oldest,
        (SELECT count(*) FROM ${TABLE} WHERE accessed_at >= ?) AS added`).get(since) as { items: number; oldest: number | null; added: number };
    },
    count(before) {
      return db.prepare(`SELECT count(*) AS items, coalesce(sum(${BYTES}), 0) AS bytes, min(accessed_at) AS oldest, max(accessed_at) AS newest
        FROM ${TABLE} WHERE accessed_at < ?`).get(before) as { items: number; bytes: number; oldest: number | null; newest: number | null };
    },
    async purge(before) {
      const drop = db.prepare(`DELETE FROM ${TABLE} WHERE rowid IN (SELECT rowid FROM ${TABLE} WHERE accessed_at < ? LIMIT ${BATCH})`);
      const bytes = (db.prepare(`SELECT coalesce(sum(${BYTES}), 0) AS bytes FROM ${TABLE} WHERE accessed_at < ?`).get(before) as { bytes: number }).bytes;
      let deleted = 0;
      for (;;) {
        const changes = drop.run(before).changes;
        if (changes === 0) break;
        deleted += changes;
        await yieldToLoop();
      }
      return { deleted, bytes_freed: bytes };
    },
  };
};
