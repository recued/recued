/** D-410 ruling 22, step 3a — WHO LET EACH HELD ACTION OF A CHAIN THROUGH (`RunDecision`, contracts), kept as the
 *  decisions happen, so the Automation pages read a run's (or a held call's) history by its chain without scanning the
 *  log.
 *
 *  Three writers, each where its decision is made:
 *  - the gate's call (`observe`, beside the owner's-word ledger): a call that ran keeps each check of the owner's that
 *    vouched for it and the lift that opened it (with the checks Recued's AI confirmed); a call a check refused keeps
 *    the refusal and why. A call the gate held writes no row: what let it through is kept when it runs.
 *  - the owner's answer to a held action's ask (`wire-notification-block.ts`);
 *  - a colleague's answer, their silence, or the owner's stop (`owner-check-person-answers.ts`).
 *  Each decision is kept once (by its id). Kept `RUN_DECISION_KEEP_MS`; pruned as new ones come, at most hourly. */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RUN_DECISION_KEEP_MS, isRunDecision, isRunExit, type ExecutionSource, type GatewayCallAudit, type RunDecision,
  type RunDecisionConversation, type RunExit,
} from '@recued/contracts';

const TABLE = 'run_decisions';
/** D-410 ruling 23, step 23a — each knot's one exit (`RunExit`), kept as long as its decisions. */
const EXITS = 'run_exits';
const PRUNE_EVERY_MS = 3_600_000;

/** A decision to keep: its id (deterministic where a writer can make one, so a second record of it changes nothing)
 *  and its time default to a new one and now. */
export type RunDecisionInput = Omit<RunDecision, 'decision_id' | 'at'> & {
  readonly decision_id?: string;
  readonly at?: number;
};

/** D-410 ruling 22, step 3c — what a gate's call adds to each decision it keeps: the conversation it came from. */
export interface RunDecisionObserveExtra {
  readonly conversation?: RunDecisionConversation;
}

/** D-410 ruling 22, step 3c — the conversation a call came from, as its decisions keep it: the app's chat by its
 *  session, a messenger's or the email chat by its vendor, anything else by its channel. */
export const decisionConversationOf = (source: ExecutionSource | undefined): RunDecisionConversation | undefined => {
  if (source === undefined) return undefined;
  if (source.channel === 'chat') return { channel: 'chat', session_id: source.chat_session_id };
  if (source.channel === 'messenger') return { channel: 'messenger', vendor: source.vendor };
  return { channel: source.channel };
};

/** D-410 ruling 23, step 23a — an exit to keep: its time defaults to now, by the clock its chain's decisions are kept by,
 *  so a knot's exit and its decisions always read on one clock. */
export type RunExitInput = Omit<RunExit, 'at'> & { readonly at?: number };

export interface RunDecisionStore {
  /** Keep one decision. Throws when it cannot be written; the writers catch it, as a history line never breaks what
   *  it records. */
  record(decision: RunDecisionInput): void;
  /** The decisions a gate's call carries (see above), each with what the call adds (its conversation). Never throws. */
  observe(event: Pick<GatewayCallAudit, 'outcome' | 'chain_id' | 'ingredient_id' | 'operation_id' | 'step_id'
    | 'owner_checks' | 'lift' | 'refusal'>, extra?: RunDecisionObserveExtra): void;
  /** A chain's decisions, oldest first. */
  forChain(chain_id: string): RunDecision[];
  /** D-410 ruling 22, step 3b — several chains' decisions in one read (a page of a dish's history), each oldest first;
   *  a chain with none is absent. */
  forChains(chain_ids: readonly string[]): Map<string, RunDecision[]>;
  /** D-410 ruling 22, step 3c — the chains whose last decision is in [from, before), with that time. */
  chainsEndingIn(from: number, before: number): Array<{ chain_id: string; last_at: number }>;
  /** D-410 ruling 22, step 3c — whether a decision, or an exit (ruling 23), older than `at` is kept. */
  keptBefore(at: number): boolean;
  /** D-410 ruling 23, step 23a — keep a knot's one exit: a second for the same chain changes nothing. Throws when it
   *  cannot be written; its writers catch it, as an exit never breaks what it records. */
  recordExit(exit: RunExitInput): void;
  /** D-410 ruling 23, step 23a — several chains' exits, by chain; a chain with none is absent. */
  exitsFor(chain_ids: readonly string[]): Map<string, RunExit>;
  /** D-410 ruling 23, step 23a — the chains whose exit is in [from, before), with its time. */
  exitsEndingIn(from: number, before: number): Array<{ chain_id: string; at: number }>;
}

/** A kept row as a decision; a row that cannot be read is none. */
const decisionOf = (data: string): RunDecision | undefined => {
  try {
    const parsed: unknown = JSON.parse(data);
    return isRunDecision(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

export const createRunDecisionStore = (
  db: Database.Database, opts: { readonly now?: () => number } = {},
): RunDecisionStore => {
  const now = opts.now ?? Date.now;
  db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    decision_id TEXT PRIMARY KEY,
    chain_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ${TABLE}_chain ON ${TABLE} (chain_id, at);
  CREATE INDEX IF NOT EXISTS ${TABLE}_at ON ${TABLE} (at);
  CREATE TABLE IF NOT EXISTS ${EXITS} (
    chain_id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ${EXITS}_at ON ${EXITS} (at);`);
  const insert = db.prepare(`INSERT OR IGNORE INTO ${TABLE} (decision_id, chain_id, at, data) VALUES (?, ?, ?, ?)`);
  const byChain = db.prepare(`SELECT data FROM ${TABLE} WHERE chain_id = ? ORDER BY at, rowid`);
  const byChains = db.prepare(
    `SELECT chain_id, data FROM ${TABLE} WHERE chain_id IN (SELECT value FROM json_each(?)) ORDER BY at, rowid`);
  const prune = db.prepare(`DELETE FROM ${TABLE} WHERE at < ?`);
  const endingIn = db.prepare(`SELECT chain_id, MAX(at) AS last_at FROM ${TABLE}
    WHERE chain_id IN (SELECT chain_id FROM ${TABLE} WHERE at >= @from AND at < @before)
    GROUP BY chain_id HAVING MAX(at) < @before`);
  const anyBefore = db.prepare(`SELECT 1 FROM ${TABLE} WHERE at < @at UNION ALL SELECT 1 FROM ${EXITS} WHERE at < @at LIMIT 1`);
  const insertExit = db.prepare(`INSERT OR IGNORE INTO ${EXITS} (chain_id, at, data) VALUES (?, ?, ?)`);
  const exitsByChains = db.prepare(`SELECT chain_id, data FROM ${EXITS} WHERE chain_id IN (SELECT value FROM json_each(?))`);
  const exitsIn = db.prepare(`SELECT chain_id, at FROM ${EXITS} WHERE at >= ? AND at < ?`);
  const pruneExits = db.prepare(`DELETE FROM ${EXITS} WHERE at < ?`);
  let prunedAt = 0;

  /** Both tables, as new rows come, at most hourly. */
  const maybePrune = (at: number): void => {
    if (at - prunedAt < PRUNE_EVERY_MS) return;
    prunedAt = at;
    prune.run(at - RUN_DECISION_KEEP_MS);
    pruneExits.run(at - RUN_DECISION_KEEP_MS);
  };

  const record = (input: RunDecisionInput): void => {
    const at = input.at ?? now();
    const decision: RunDecision = { ...input, decision_id: input.decision_id ?? `dec_${randomUUID()}`, at };
    insert.run(decision.decision_id, decision.chain_id, at, JSON.stringify(decision));
    maybePrune(at);
  };

  return {
    record,
    observe: (event, extra) => {
      const chain_id = event.chain_id;
      if (chain_id === undefined || chain_id === '') return;
      const base = {
        chain_id, ingredient_id: event.ingredient_id, operation_id: event.operation_id,
        ...(event.step_id !== undefined ? { step_id: event.step_id } : {}),
        ...(extra?.conversation !== undefined ? { conversation: extra.conversation } : {}),
      };
      const checkOf = (entry: NonNullable<NonNullable<GatewayCallAudit['owner_checks']>['ran']>[number]): RunDecision['check'] => ({
        check_id: entry.check_id,
        ...(entry.name !== undefined ? { name: entry.name } : {}),
        ...(entry.kind !== undefined ? { kind: entry.kind } : {}),
        ...(entry.tested === true ? { tested: true as const } : {}),
      });
      try {
        const ran = event.owner_checks?.ran ?? [];
        if (event.outcome === 'success') {
          for (const entry of ran) {
            if (entry.passed) record({ ...base, by: 'check', verdict: 'let_through', check: checkOf(entry) });
          }
          if (event.lift?.opened === true) {
            record({ ...base, by: 'lift', verdict: 'let_through', because: event.lift.because,
              lift: { as: event.lift.as, on: event.lift.on,
                ...(event.lift.ai_confirmed !== undefined && event.lift.ai_confirmed.length > 0
                  ? { ai_confirmed: [...event.lift.ai_confirmed] } : {}) } });
          }
        } else if (event.refusal?.cause === 'owner_check') {
          const because = event.refusal.words;
          const failing = ran.filter((entry) => !entry.passed);
          if (failing.length === 0) record({ ...base, by: 'check', verdict: 'refused', because });
          for (const entry of failing) record({ ...base, by: 'check', verdict: 'refused', check: checkOf(entry), because });
        }
      } catch {
        // A history line: it never breaks a dispatch.
      }
    },
    forChain: (chain_id) => (byChain.all(chain_id) as Array<{ data: string }>).flatMap((row) => {
      const decision = decisionOf(row.data);
      return decision !== undefined ? [decision] : [];
    }),
    forChains: (chain_ids) => {
      const out = new Map<string, RunDecision[]>();
      if (chain_ids.length === 0) return out;
      for (const row of byChains.all(JSON.stringify([...new Set(chain_ids)])) as Array<{ chain_id: string; data: string }>) {
        const decision = decisionOf(row.data);
        if (decision === undefined) continue;
        const list = out.get(row.chain_id);
        if (list === undefined) out.set(row.chain_id, [decision]);
        else list.push(decision);
      }
      return out;
    },
    chainsEndingIn: (from, before) =>
      (endingIn.all({ from, before }) as Array<{ chain_id: string; last_at: number }>)
        .map((row) => ({ chain_id: row.chain_id, last_at: row.last_at })),
    keptBefore: (at) => anyBefore.get({ at }) !== undefined,
    recordExit: (input) => {
      const exit: RunExit = { ...input, at: input.at ?? now() };
      insertExit.run(exit.chain_id, exit.at, JSON.stringify(exit));
      maybePrune(exit.at);
    },
    exitsFor: (chain_ids) => {
      const out = new Map<string, RunExit>();
      if (chain_ids.length === 0) return out;
      for (const row of exitsByChains.all(JSON.stringify([...new Set(chain_ids)])) as Array<{ chain_id: string; data: string }>) {
        try {
          const parsed: unknown = JSON.parse(row.data);
          if (isRunExit(parsed)) out.set(row.chain_id, parsed);
        } catch {
          // A row it cannot read is none.
        }
      }
      return out;
    },
    exitsEndingIn: (from, before) =>
      (exitsIn.all(from, before) as Array<{ chain_id: string; at: number }>)
        .map((row) => ({ chain_id: row.chain_id, at: row.at })),
  };
};
