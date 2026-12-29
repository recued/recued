/** D-419 §5.1 — a goal's own records, in tables of their own: what the owner set and what its last look saw, its
 *  readings, its trail, and how often its automations ended a run. What a row says is sealed with the vault key, as an
 *  AI automation's cases are; ids, times and states are plain, so the end of a run is noted without opening anything.
 *
 *  ⛔ New tables only, made when the server starts, so a release before this one still opens the database after a
 *  rollback. They are the owner's data (`RESTORE_GUARD_NON_USER_TABLES` never lists them), so nothing is written here
 *  until the owner sets a goal. */

import { randomUUID } from 'node:crypto';

import {
  RpcError, goalAutomationKey, type Goal, type GoalActState, type GoalEntry, type GoalOpens, type GoalOutOfReach, type GoalPointer, type GoalReading, type GoalResult,
  type GoalState, type GoalTurnReason, type PromptModelIssue,
} from '@recued/contracts';
import type Database from 'better-sqlite3';

import type { PreapprovalCodec } from '../storage/preapproval-codec.js';
import type { GoalCameBack } from './goal-email.js';
import type { GoalLine, GoalWatch } from './goal-look.js';

/** The most goals that are not over. */
export const GOALS_OPEN_MAX = 100;
/** How long a wake that is over is kept: longer than any of the owner's days, which its quota counts. */
const WAKES_KEPT_MS = 30 * 86_400_000;

export type GoalCodec = Pick<PreapprovalCodec, 'sealSync' | 'openSync' | 'assertUnlocked'>;

/** How often one of a goal's automations ended a run since it was linked. */
export interface GoalRunEnds {
  readonly ended: number;
  readonly failed: number;
  readonly last_at?: number;
}

/** What a goal's own work changed (slice 3). */
export interface GoalWorkKept {
  readonly state?: GoalWorkState;
  readonly wakes?: readonly GoalWake[];
  readonly results?: readonly GoalResult[];
  readonly acts?: readonly GoalActKept[];
}

/** What comes with a change of a goal, or with a look at it: kept together, or not at all. */
export interface GoalKept {
  readonly at: number;
  /** Null forgets what its looks saw: a goal started again begins anew. */
  readonly watch?: GoalWatch | null;
  readonly reading?: GoalReading;
  /** Older readings a later one of their day replaces ({@link supersededReadings}), by their times. */
  readonly drop?: readonly number[];
  readonly lines?: readonly GoalLine[];
  readonly work?: GoalWorkKept;
}

/** One wake of a goal (§5.6): why it was woken, and the turn it became. `queued` waits its turn; `running` is claimed;
 *  the others are over. `dropped`: nothing was left to do, or the goal may not work any more. `looked_up`: its turn answered
 *  a question from the web, and the goal's own turn comes after it. */
export type GoalWakeState = 'queued' | 'running' | 'done' | 'looked_up' | 'failed' | 'interrupted' | 'dropped';
export interface GoalWake {
  readonly wake_id: string;
  readonly goal_id: string;
  readonly state: GoalWakeState;
  /** When it was put in line: the oldest goes first, so a goal is at the back of the line after its turn. */
  readonly at: number;
  /** It waits in line until then: a turn that failed is tried again later, not at once. */
  readonly after?: number;
  readonly started_at?: number;
  readonly ended_at?: number;
  readonly turn_id?: string;
  readonly why: readonly GoalTurnReason[];
  /** What the turn itself asked for as it ended, before the server settled it. */
  readonly pointer?: GoalPointer;
}

/** What a goal's work is at, between its turns. */
export interface GoalWorkState {
  /** The pointer of its last turn, as the server settled it. */
  readonly pointer?: GoalPointer;
  /** Turns in a row that left nothing (§5.6), and that failed (§5.9). */
  readonly empty: number;
  readonly failed: number;
  /** The owner's day its quota was used up on: how many times they let it go on, and whether they are asked now. */
  readonly past?: { readonly day: string; readonly times: number; readonly asked?: true };
  /** The account trouble that holds its model back, said once. */
  readonly issue?: PromptModelIssue | 'unavailable';
  readonly chat_session_id?: string;
  /** What it prepared that its owner was not told of yet, by its id, and the day they were last told: one message a day at most.
   *  Only what is new: they know of one it wrote again (`left`). */
  readonly untold?: readonly string[];
  readonly told_on?: string;
  /** What its owner refused in its automations, by what it would have reached: it does not do that another way (§5.11). */
  readonly refused?: readonly GoalRefused[];
  /** What its owner told it, the oldest first. `call`: the approved call of theirs that passed it on, once however often it runs. */
  readonly told?: readonly { readonly at: number; readonly text: string; readonly call?: string }[];
  /** What it asked the web and waits to be looked up, the oldest first (§5.8). */
  readonly questions?: readonly string[];
  /** What cannot come in time (§5.2), as the last turn that spoke of it said; what its owner is to be told of it, and whether
   *  they were: once, until they change what the goal is measured by, its target or its date. */
  readonly out_of_reach?: readonly GoalOutOfReach[];
  readonly reach_untold?: string;
  readonly reach_told?: true;
}
/** Its state without any of that. */
export const withoutReach = ({ out_of_reach: _said, reach_untold: _untold, reach_told: _told, ...state }: GoalWorkState): GoalWorkState => state;
export interface GoalRefused { readonly at: number; readonly text: string; readonly targets: readonly string[] }
export const GOAL_WORK_BEGUN: GoalWorkState = { empty: 0, failed: 0 };

/** Something it asked its owner, or gave them to do. */
export interface GoalActKept {
  readonly act_id: string;
  readonly goal_id: string;
  readonly wake_id: string;
  readonly at: number;
  readonly kind: 'ask' | 'task';
  readonly state: GoalActState;
  readonly settled_at?: number;
  /** The held run of an ask, or the task's own id, and the page it opens (§5.12). */
  readonly ref: string;
  readonly opens?: GoalOpens;
  readonly text: string;
  readonly note?: string;
  /** What it would do and to whom or to what ({@link GoalStore} never reads them): the same action on the same record is not
   *  asked twice (§5.11). */
  readonly tool?: string;
  readonly targets: readonly string[];
  /** Exactly what was asked, as a digest: the same again is no new question. */
  readonly content?: string;
  /** The approval that answers it. */
  readonly ask_id?: string;
  /** How the step ended after their yes, as it was announced. */
  readonly ended?: 'done' | 'failed' | 'unsure';
  /** The newest that came back to an email it sent, once a look has said so. */
  readonly came_back?: GoalCameBack;
  /** When a turn was last told that nobody has answered this email. */
  readonly silence_told_at?: number;
}

/** What happened in a goal's work, kept together or not at all. */
export interface GoalWorked extends GoalWorkKept {
  readonly at: number;
  readonly lines?: readonly GoalLine[];
  /** When it looks again if nothing wakes it sooner. */
  readonly check_at?: number;
}

export interface GoalStore {
  /** Every goal's id and state, the latest changed first. Nothing is opened. */
  states(): { readonly goal_id: string; readonly state: GoalState }[];
  get(goal_id: string): Goal | undefined;
  watchOf(goal_id: string): GoalWatch | undefined;
  /** Its readings since `since`, the oldest first. */
  readings(goal_id: string, since?: number): GoalReading[];
  /** Its trail, the newest first; `before`, an entry of it, gives the ones before that one. */
  trail(goal_id: string, limit: number, before?: string): GoalEntry[];
  runEnds(goal_id: string): Map<string, GoalRunEnds>;
  /** Keep the goal as the owner changed it, one revision on. Refused when it changed since `expected`. */
  save(goal: Goal, expected: number | null, kept: GoalKept): void;
  /** Keep what a look at `goal` saw, and its end when it found one. False when the goal changed or went meanwhile:
   *  the look was at another goal, and nothing of it is kept. */
  looked(goal: Goal, kept: GoalKept & { readonly ended?: Goal }): boolean;
  /** Note a run's end for each running goal it counts for; those goals. */
  runEnded(automation: string, failed: boolean, at: number): string[];
  workOf(goal_id: string): GoalWorkState;
  /** Its wakes in one of these states, or every goal's, the first in line first. */
  wakes(states: readonly GoalWakeState[], goal_id?: string): GoalWake[];
  /** How many turns it started since `since`. */
  turnsSince(goal_id: string, since: number): number;
  /** When its own turn before this wake's began: one that looked something up is none. */
  lastTurnAt(goal_id: string, before: string): number | undefined;
  /** Its results, the newest first. */
  results(goal_id: string): GoalResult[];
  /** What it asked and gave to do, the newest first; `waiting` gives only what still waits. */
  acts(goal_id: string, only?: 'waiting'): GoalActKept[];
  /** Keep what its work did. False when the goal is gone: nothing is kept for one that was deleted meanwhile. */
  worked(goal_id: string, kept: GoalWorked): boolean;
  /** The owner deletes one of its results. */
  removeResult(goal_id: string, result_id: string): boolean;
  /** Delete it with everything it kept. */
  remove(goal_id: string): boolean;
}

interface Row { goal_id: string; revision: number; state: GoalState; ciphertext: string; watch: string | null }

export const createGoalStore = (db: Database.Database, codec: GoalCodec): GoalStore => {
  const unseal = codec.openSync;
  if (unseal === undefined) throw new TypeError('A goal is read within one transaction, which needs a codec that reads at once.');
  db.exec(`CREATE TABLE IF NOT EXISTS goals (
      goal_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, state TEXT NOT NULL, updated_at INTEGER NOT NULL,
      ciphertext TEXT NOT NULL, watch TEXT);
    CREATE TABLE IF NOT EXISTS goal_readings (
      id INTEGER PRIMARY KEY AUTOINCREMENT, goal_id TEXT NOT NULL, at INTEGER NOT NULL, ciphertext TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS goal_readings_at ON goal_readings (goal_id, at);
    CREATE TABLE IF NOT EXISTS goal_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT, entry_id TEXT NOT NULL UNIQUE, goal_id TEXT NOT NULL, at INTEGER NOT NULL,
      ciphertext TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS goal_entries_goal ON goal_entries (goal_id, id);
    CREATE TABLE IF NOT EXISTS goal_runs (
      goal_id TEXT NOT NULL, automation TEXT NOT NULL, counts_runs INTEGER NOT NULL, ended INTEGER NOT NULL DEFAULT 0,
      failed INTEGER NOT NULL DEFAULT 0, last_at INTEGER, PRIMARY KEY (goal_id, automation));
    CREATE INDEX IF NOT EXISTS goal_runs_automation ON goal_runs (automation);
    CREATE TABLE IF NOT EXISTS goal_work (goal_id TEXT PRIMARY KEY, ciphertext TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS goal_wakes (
      wake_id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL, started_at INTEGER,
      ciphertext TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS goal_wakes_state ON goal_wakes (state, at);
    CREATE INDEX IF NOT EXISTS goal_wakes_goal ON goal_wakes (goal_id, started_at);
    CREATE TABLE IF NOT EXISTS goal_results (
      result_id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, at INTEGER NOT NULL, ciphertext TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS goal_results_goal ON goal_results (goal_id, at);
    CREATE TABLE IF NOT EXISTS goal_acts (
      act_id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL, ciphertext TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS goal_acts_goal ON goal_acts (goal_id, at);`);
  const rowOf = db.prepare('SELECT goal_id, revision, state, ciphertext, watch FROM goals WHERE goal_id=?');
  const conflict = (): never => { throw new RpcError('conflict', 'This goal changed. Look at it again before you change it.', 409); };
  const open = <T>(ciphertext: string, right: (value: T) => boolean): T => {
    codec.assertUnlocked();
    let value: T;
    try { value = unseal(ciphertext) as T; } catch (error) {
      if (error instanceof RpcError) throw error;
      throw new RpcError('storage_corrupt', 'This goal could not be read.', 500);
    }
    if (value === null || typeof value !== 'object' || !right(value)) throw new RpcError('storage_corrupt', 'This goal could not be read.', 500);
    return value;
  };
  const find = (goal_id: string): Row | undefined => rowOf.get(goal_id) as Row | undefined;
  const goalOf = (row: Row): Goal => open<Goal>(row.ciphertext, (goal) =>
    goal.goal_id === row.goal_id && goal.revision === row.revision && goal.state === row.state);

  const addLines = (goal_id: string, at: number, lines: readonly GoalLine[] = []): void => {
    const add = db.prepare('INSERT INTO goal_entries (entry_id, goal_id, at, ciphertext) VALUES (?,?,?,?)');
    for (const line of lines) {
      const entry: GoalEntry = { entry_id: randomUUID(), at, ...line };
      add.run(entry.entry_id, goal_id, entry.at, codec.sealSync(entry));
    }
  };
  const keepWork = (goal_id: string, at: number, kept: GoalWorkKept): void => {
    if (kept.state !== undefined) {
      db.prepare('INSERT INTO goal_work (goal_id, ciphertext) VALUES (?,?) ON CONFLICT(goal_id) DO UPDATE SET ciphertext=excluded.ciphertext')
        .run(goal_id, codec.sealSync(kept.state));
    }
    if (kept.wakes !== undefined) {
      const wake = db.prepare(`INSERT INTO goal_wakes (wake_id, goal_id, state, at, started_at, ciphertext) VALUES (?,?,?,?,?,?)
        ON CONFLICT(wake_id) DO UPDATE SET state=excluded.state, started_at=excluded.started_at, ciphertext=excluded.ciphertext`);
      for (const one of kept.wakes) wake.run(one.wake_id, goal_id, one.state, one.at, one.started_at ?? null, codec.sealSync(one));
      // What each turn did is in the trail: one that is long over counts for nothing here.
      db.prepare("DELETE FROM goal_wakes WHERE goal_id=? AND state NOT IN ('queued','running') AND at<?").run(goal_id, at - WAKES_KEPT_MS);
    }
    const result = db.prepare(`INSERT INTO goal_results (result_id, goal_id, at, ciphertext) VALUES (?,?,?,?)
      ON CONFLICT(result_id) DO UPDATE SET ciphertext=excluded.ciphertext`);
    for (const one of kept.results ?? []) result.run(one.result_id, goal_id, one.at, codec.sealSync(one));
    const act = db.prepare(`INSERT INTO goal_acts (act_id, goal_id, state, at, ciphertext) VALUES (?,?,?,?,?)
      ON CONFLICT(act_id) DO UPDATE SET state=excluded.state, ciphertext=excluded.ciphertext`);
    for (const one of kept.acts ?? []) act.run(one.act_id, goal_id, one.state, one.at, codec.sealSync(one));
  };
  const keep = (goal_id: string, kept: GoalKept): void => {
    const { reading } = kept;
    if (reading !== undefined) {
      db.prepare('INSERT INTO goal_readings (goal_id, at, ciphertext) VALUES (?,?,?)').run(goal_id, reading.at, codec.sealSync(reading));
    }
    if (kept.drop !== undefined && kept.drop.length > 0) {
      db.prepare('DELETE FROM goal_readings WHERE goal_id=? AND at IN (SELECT value FROM json_each(?))').run(goal_id, JSON.stringify(kept.drop));
    }
    addLines(goal_id, kept.at, kept.lines);
    if (kept.work !== undefined) keepWork(goal_id, kept.at, kept.work);
    if (kept.watch !== undefined) db.prepare('UPDATE goals SET watch=? WHERE goal_id=?').run(kept.watch === null ? null : codec.sealSync(kept.watch), goal_id);
  };
  const write = (goal: Goal): void => {
    db.prepare(`INSERT INTO goals (goal_id, revision, state, updated_at, ciphertext) VALUES (?,?,?,?,?)
      ON CONFLICT(goal_id) DO UPDATE SET revision=excluded.revision, state=excluded.state, updated_at=excluded.updated_at,
      ciphertext=excluded.ciphertext`).run(goal.goal_id, goal.revision, goal.state, goal.updated_at, codec.sealSync(goal));
  };
  /** Its automations' counts follow its links: one it no longer has goes, one it still has keeps its count. */
  const linkRuns = (goal: Goal): void => {
    const keys = goal.automations.map((link) => goalAutomationKey(link.ref));
    db.prepare('DELETE FROM goal_runs WHERE goal_id=? AND automation NOT IN (SELECT value FROM json_each(?))').run(goal.goal_id, JSON.stringify(keys));
    const link = db.prepare(`INSERT INTO goal_runs (goal_id, automation, counts_runs) VALUES (?,?,?)
      ON CONFLICT(goal_id, automation) DO UPDATE SET counts_runs=excluded.counts_runs`);
    for (const one of goal.automations) link.run(goal.goal_id, goalAutomationKey(one.ref), one.counts.kind === 'all' ? 1 : 0);
  };

  const watchOf = (goal_id: string): GoalWatch | undefined => {
    const watch = find(goal_id)?.watch;
    return typeof watch === 'string' ? open<GoalWatch>(watch, (value) => typeof value.looked_at === 'number') : undefined;
  };
  const marks = (count: number): string => Array.from({ length: count }, () => '?').join(',');

  return {
    states: () => db.prepare('SELECT goal_id, state FROM goals ORDER BY updated_at DESC, goal_id').all() as { goal_id: string; state: GoalState }[],
    get(goal_id) {
      const row = find(goal_id);
      return row === undefined ? undefined : goalOf(row);
    },
    watchOf,
    readings: (goal_id, since = 0) => (db.prepare('SELECT at, ciphertext FROM goal_readings WHERE goal_id=? AND at>=? ORDER BY at, id')
      .all(goal_id, since) as { at: number; ciphertext: string }[]).map((row) => open<GoalReading>(row.ciphertext, (reading) => reading.at === row.at)),
    trail: (goal_id, limit, before) => (db.prepare(`SELECT entry_id, ciphertext FROM goal_entries WHERE goal_id=@goal_id
      AND id < coalesce((SELECT id FROM goal_entries WHERE goal_id=@goal_id AND entry_id=@before), 9007199254740991) ORDER BY id DESC LIMIT @limit`)
      .all({ goal_id, limit, before: before ?? null }) as { entry_id: string; ciphertext: string }[])
      .map((row) => open<GoalEntry>(row.ciphertext, (entry) => entry.entry_id === row.entry_id)),
    runEnds: (goal_id) => new Map((db.prepare('SELECT automation, ended, failed, last_at FROM goal_runs WHERE goal_id=? AND counts_runs=1')
      .all(goal_id) as { automation: string; ended: number; failed: number; last_at: number | null }[])
      .map((row) => [row.automation, { ended: row.ended, failed: row.failed, ...(row.last_at !== null ? { last_at: row.last_at } : {}) }])),
    save(goal, expected, kept) {
      db.transaction(() => {
        codec.assertUnlocked();
        const prior = find(goal.goal_id);
        if ((expected === null ? prior !== undefined : prior?.revision !== expected) || goal.revision !== (expected ?? 0) + 1) conflict();
        if ((prior === undefined || prior.state === 'ended') && goal.state !== 'ended') {
          const { n } = db.prepare("SELECT count(*) AS n FROM goals WHERE state<>'ended'").get() as { n: number };
          if (n >= GOALS_OPEN_MAX) throw new RpcError('limit_exceeded', 'End or delete a goal before you set another.', 409);
        }
        write(goal); linkRuns(goal); keep(goal.goal_id, kept);
      }).immediate();
    },
    looked: (goal, kept) => db.transaction((): boolean => {
      codec.assertUnlocked();
      if (find(goal.goal_id)?.revision !== goal.revision) return false;
      if (kept.ended !== undefined) write(kept.ended);
      keep(goal.goal_id, kept);
      return true;
    }).immediate(),
    runEnded: (automation, failed, at) => db.transaction((): string[] => {
      const goals = (db.prepare(`SELECT r.goal_id FROM goal_runs r JOIN goals g ON g.goal_id=r.goal_id
        WHERE r.automation=? AND r.counts_runs=1 AND g.state='running'`).all(automation) as { goal_id: string }[]).map((row) => row.goal_id);
      const note = db.prepare('UPDATE goal_runs SET ended=ended+1, failed=failed+?, last_at=max(coalesce(last_at,0),?) WHERE goal_id=? AND automation=?');
      for (const goal_id of goals) note.run(failed ? 1 : 0, at, goal_id, automation);
      return goals;
    }).immediate(),
    workOf(goal_id) {
      const row = db.prepare('SELECT ciphertext FROM goal_work WHERE goal_id=?').get(goal_id) as { ciphertext: string } | undefined;
      return row === undefined ? GOAL_WORK_BEGUN : open<GoalWorkState>(row.ciphertext, (state) => typeof state.empty === 'number');
    },
    wakes: (states, goal_id) => (db.prepare(`SELECT wake_id, state, ciphertext FROM goal_wakes WHERE state IN (${marks(states.length)})
      ${goal_id === undefined ? '' : 'AND goal_id=?'} ORDER BY at, rowid`).all(...states, ...(goal_id === undefined ? [] : [goal_id])) as
      { wake_id: string; state: string; ciphertext: string }[])
      .map((row) => open<GoalWake>(row.ciphertext, (wake) => wake.wake_id === row.wake_id && wake.state === row.state)),
    turnsSince: (goal_id, since) => (db.prepare('SELECT count(*) AS n FROM goal_wakes WHERE goal_id=? AND started_at>=?')
      .get(goal_id, since) as { n: number }).n,
    lastTurnAt: (goal_id, before) => (db.prepare('SELECT max(started_at) AS at FROM goal_wakes WHERE goal_id=? AND wake_id<>? AND state<>\'looked_up\'')
      .get(goal_id, before) as { at: number | null }).at ?? undefined,
    results: (goal_id) => (db.prepare('SELECT result_id, ciphertext FROM goal_results WHERE goal_id=? ORDER BY at DESC, rowid DESC')
      .all(goal_id) as { result_id: string; ciphertext: string }[])
      .map((row) => open<GoalResult>(row.ciphertext, (result) => result.result_id === row.result_id)),
    acts: (goal_id, only) => (db.prepare(`SELECT act_id, state, ciphertext FROM goal_acts WHERE goal_id=?
      ${only === undefined ? '' : "AND state='waiting'"} ORDER BY at DESC, rowid DESC`).all(goal_id) as { act_id: string; state: string; ciphertext: string }[])
      .map((row) => open<GoalActKept>(row.ciphertext, (act) => act.act_id === row.act_id && act.state === row.state)),
    worked: (goal_id, kept) => db.transaction((): boolean => {
      codec.assertUnlocked();
      if (find(goal_id) === undefined) return false;
      keepWork(goal_id, kept.at, kept);
      addLines(goal_id, kept.at, kept.lines);
      const watch = kept.check_at === undefined ? undefined : watchOf(goal_id);
      if (watch !== undefined) db.prepare('UPDATE goals SET watch=? WHERE goal_id=?').run(codec.sealSync({ ...watch, check_at: kept.check_at }), goal_id);
      return true;
    }).immediate(),
    removeResult: (goal_id, result_id) =>
      db.prepare('DELETE FROM goal_results WHERE goal_id=? AND result_id=?').run(goal_id, result_id).changes > 0,
    remove: (goal_id) => db.transaction((): boolean => {
      for (const table of ['goal_readings', 'goal_entries', 'goal_runs', 'goal_work', 'goal_wakes', 'goal_results', 'goal_acts']) db.prepare(`DELETE FROM ${table} WHERE goal_id=?`).run(goal_id);
      return db.prepare('DELETE FROM goals WHERE goal_id=?').run(goal_id).changes > 0;
    }).immediate(),
  };
};
