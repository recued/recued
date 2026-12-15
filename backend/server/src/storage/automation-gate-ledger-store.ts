/** D-410 slice 10 — what the gate did with each AI automation's calls, for its digest (spec §8, §17.1): the calls
 *  Recued's checks refused, by cause (a record check's, or the automation's reach), and the calls a lift the owner
 *  chose on their word opened, by op.
 *
 *  Told of every call by the durable audit emitter, beside the owner's-word ledger, which counts the second kind by op
 *  for the op's row on its pack's page, whoever made the call; this keeps only an AI automation's, by its dish, so the
 *  digest reads a day or a week of one automation without scanning the log. A call refused by the automation's own
 *  grid (Not allowed) never reaches the checks this counts: its refusal is in the automation's log
 *  (`ai_automation_actions`), which the digest counts already. Kept 35 days (the weekly digest reads 7); deleted with
 *  the automation (D-403). Nothing in it names a person or a record: a dish, a cause, an op and a time. */
import type Database from 'better-sqlite3';
import {
  aiAutomationOf, isAiAutomationDigestRefusalCause, type AiAutomationDigestRefusalCause, type AiAutomationRefusalAlert, type GatewayCallAudit,
} from '@recued/contracts';

const TABLE = 'ai_automation_gate_calls';
const KEEP_MS = 35 * 24 * 60 * 60 * 1000;
const PRUNE_EVERY_MS = 3_600_000;
const HOUR = 3_600_000;
const HISTORY = 30 * 24 * HOUR;

type RefusalListener = (automation_id: string, alert: AiAutomationRefusalAlert) => void;

/** One automation's counts over a span. */
export interface AutomationGateCounts {
  /** The calls Recued's checks refused, by cause. */
  readonly refused: Readonly<Partial<Record<AiAutomationDigestRefusalCause, number>>>;
  /** The calls that ran on the owner's word, by op, most first. */
  readonly owner_word: readonly { readonly ingredient_id: string; readonly operation_id: string; readonly count: number }[];
}

export interface AutomationGateLedgerStore {
  /** Keep a call of an AI automation's that the checks refused or that ran on the owner's word; any other call is not
   *  kept. Best effort: never throws. */
  observe(event: Pick<GatewayCallAudit, 'outcome' | 'ingredient_id' | 'operation_id' | 'execution_source' | 'refusal'
    | 'reach_refusal' | 'lift'>): void;
  /** The automation's calls kept after `from`, up to and with `to`. */
  counts(automation_id: string, from: number, to: number): AutomationGateCounts;
  /** One notice per burst of attempts to act on records belonging to someone else (§8). */
  onRefusalAlert(listener: RefusalListener): () => void;
  recentAlert(automation_id: string): AiAutomationRefusalAlert | undefined;
  /** Delete the automation's calls (D-403). */
  forget(automation_id: string): void;
}

export const createAutomationGateLedgerStore = (
  db: Database.Database, opts: { readonly now?: () => number } = {},
): AutomationGateLedgerStore => {
  const now = opts.now ?? Date.now;
  db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    automation_id TEXT NOT NULL,
    cause TEXT,
    ingredient_id TEXT,
    operation_id TEXT,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ${TABLE}_automation_at ON ${TABLE} (automation_id, at);
  CREATE INDEX IF NOT EXISTS ${TABLE}_at ON ${TABLE} (at);
  CREATE TABLE IF NOT EXISTS ai_automation_refusal_alerts (
    automation_id TEXT PRIMARY KEY, at INTEGER NOT NULL, count INTEGER NOT NULL,
    previous_peak INTEGER NOT NULL, last_at INTEGER NOT NULL
  );`);
  const insertRefused = db.prepare(`INSERT INTO ${TABLE} (automation_id, cause, at) VALUES (?, ?, ?)`);
  const insertWord = db.prepare(`INSERT INTO ${TABLE} (automation_id, ingredient_id, operation_id, at) VALUES (?, ?, ?, ?)`);
  const prune = db.prepare(`DELETE FROM ${TABLE} WHERE at < ?`);
  const refusedOf = db.prepare(`SELECT cause, COUNT(*) AS n FROM ${TABLE}
    WHERE automation_id = ? AND cause IS NOT NULL AND at > ? AND at <= ? GROUP BY cause`);
  const wordOf = db.prepare(`SELECT ingredient_id, operation_id, COUNT(*) AS n FROM ${TABLE}
    WHERE automation_id = ? AND cause IS NULL AND at > ? AND at <= ? GROUP BY ingredient_id, operation_id
    ORDER BY n DESC, ingredient_id, operation_id`);
  const forget = db.prepare(`DELETE FROM ${TABLE} WHERE automation_id = ?`);
  const listeners = new Set<RefusalListener>();
  const latest = db.prepare('SELECT at, count, previous_peak FROM ai_automation_refusal_alerts WHERE automation_id=? AND at>?');
  const extend = db.prepare('UPDATE ai_automation_refusal_alerts SET last_at=? WHERE automation_id=? AND last_at>?');
  const recent = db.prepare(`SELECT COUNT(*) AS n FROM ${TABLE} WHERE automation_id=? AND cause='not_the_cases' AND at>? AND at<=?`);
  // Compare to rolling hours, including peaks that straddle a clock-hour boundary. The current hour is disjoint.
  const peak = db.prepare(`SELECT COALESCE(MAX(n),0) AS n FROM (
    SELECT COUNT(*) OVER (ORDER BY at RANGE BETWEEN ${HOUR - 1} PRECEDING AND CURRENT ROW) AS n
    FROM ${TABLE} WHERE automation_id=? AND cause='not_the_cases' AND at>? AND at<=?)`);
  const keep = db.prepare(`INSERT OR REPLACE INTO ai_automation_refusal_alerts
    (automation_id,at,count,previous_peak,last_at) VALUES (?,?,?,?,?)`);
  const check = db.transaction((id: string, at: number): AiAutomationRefusalAlert | undefined => {
    // One quiet hour ends the burst. Remember its last refusal across restarts, independently for each automation.
    if (extend.run(at, id, at - HOUR).changes > 0) return;
    const count = (recent.get(id, at - HOUR, at) as { n: number }).n;
    if (count < 3) return;
    const previous_peak = (peak.get(id, at - HOUR - HISTORY, at - HOUR) as { n: number }).n;
    if (count <= previous_peak) return;
    keep.run(id, at, count, previous_peak, at);
    return { at, count, previous_peak };
  });
  const dropAlert = db.prepare('DELETE FROM ai_automation_refusal_alerts WHERE automation_id=?');
  const expire = db.prepare('DELETE FROM ai_automation_refusal_alerts WHERE last_at<=?');
  let prunedAt = -Infinity;
  return {
    observe: (event) => {
      try {
        const automation = aiAutomationOf(event.execution_source);
        if (automation === undefined) return;
        const at = now();
        const cause = event.outcome !== 'failed' ? undefined : event.refusal?.cause ?? event.reach_refusal;
        if (cause !== undefined) {
          if (!isAiAutomationDigestRefusalCause(cause)) return;
          insertRefused.run(automation.automation_id, cause, at);
          if (cause === 'not_the_cases' && listeners.size > 0) {
            const alert = check(automation.automation_id, at);
            if (alert) {
              for (const listener of listeners) {
                try { listener(automation.automation_id, alert); } catch { /* never interrupt the gate */ }
              }
            }
          }
        } else if (event.outcome === 'success' && event.lift?.opened === true && event.lift.on === 'owner_word') {
          insertWord.run(automation.automation_id, event.ingredient_id, event.operation_id, at);
        } else return;
        if (at - prunedAt >= PRUNE_EVERY_MS) { prune.run(at - KEEP_MS); expire.run(at - HISTORY); prunedAt = at; }
      } catch { /* a count for the digest: it never breaks a dispatch */ }
    },
    counts: (automation_id, from, to) => {
      const refused: Partial<Record<AiAutomationDigestRefusalCause, number>> = {};
      for (const row of refusedOf.all(automation_id, from, to) as Array<{ cause: unknown; n: number }>) {
        if (isAiAutomationDigestRefusalCause(row.cause)) refused[row.cause] = row.n;
      }
      const owner_word = (wordOf.all(automation_id, from, to) as Array<{ ingredient_id: string; operation_id: string; n: number }>)
        .map((row) => ({ ingredient_id: row.ingredient_id, operation_id: row.operation_id, count: row.n }));
      return { refused, owner_word };
    },
    onRefusalAlert: listener => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    recentAlert: id => latest.get(id, now() - HISTORY) as AiAutomationRefusalAlert | undefined,
    forget: (automation_id) => { forget.run(automation_id); dropAlert.run(automation_id); },
  };
};

/** The gate's call ledgers as one, for the durable audit emitter (`createGatewayAuditEmitter`'s `ownerWord`): each is
 *  told every call's whole row, in turn, and one that throws never keeps the next from hearing of it. */
export const gateCallLedgers = (
  ...ledgers: ReadonlyArray<{ observe(event: GatewayCallAudit): void } | undefined>
): { observe(event: GatewayCallAudit): void } => ({
  observe: (event) => {
    for (const ledger of ledgers) {
      try {
        ledger?.observe(event);
      } catch { /* each ledger is a count for a page: it never breaks a dispatch, nor another ledger */ }
    }
  },
});
