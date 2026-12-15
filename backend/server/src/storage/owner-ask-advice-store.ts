/** D-410 ruling 19 — the AI's advice on the owner's asks, by the held call's checkpoint, and the owner's decision beside
 *  it. Kept apart from the hold, which is gone once answered (its checkpoint deleted, its ask pruned after a week): the
 *  advice and the decision stay, so a later ruling can see how often the advice agreed with the owner. */
import type Database from 'better-sqlite3';
import {
  OWNER_ASK_ADVICE_LEANS, type OwnerAskAdviceLean, type OwnerAskAdviceRead, type OwnerAskAdviceView,
} from '@recued/contracts';

/** The owner's answer to a held call: it went on, or it did not. */
export type OwnerAskDecision = 'approved' | 'declined';

export interface OwnerAskAdviceRow {
  readonly checkpoint_id: string;
  readonly ask_id: string;
  readonly ingredient_id: string;
  readonly operation_id: string;
  readonly view: OwnerAskAdviceView;
  readonly created_at: number;
  readonly decision?: { readonly answer: OwnerAskDecision; readonly at: number };
}

export interface OwnerAskAdviceStore {
  /** A held call's advice begins: being read. A second begin for its checkpoint (the ask raised again) keeps the
   *  first. True when it began. */
  begin(input: {
    readonly checkpoint_id: string; readonly ask_id: string;
    readonly ingredient_id: string; readonly operation_id: string; readonly at: number;
  }): boolean;
  /** What its reading came to: read, or not read and why. Only advice still being read changes. */
  settle(checkpoint_id: string, view: Exclude<OwnerAskAdviceView, { state: 'reading' }>, at: number): boolean;
  get(checkpoint_id: string): OwnerAskAdviceRow | null;
  /** The owner's decision on the held call, beside its advice: the first one stands. True when it was kept. */
  decide(checkpoint_id: string, answer: OwnerAskDecision, at: number): boolean;
}

const TABLE = 'owner_ask_advice';
const POINTS_MAX = 4;

interface Row {
  readonly checkpoint_id: string;
  readonly ask_id: string;
  readonly ingredient_id: string;
  readonly operation_id: string;
  readonly state: string;
  readonly lean: string | null;
  readonly points_json: string | null;
  readonly read_json: string | null;
  readonly reason: string | null;
  readonly created_at: number;
  readonly decision: string | null;
  readonly decided_at: number | null;
}

const isLean = (value: unknown): value is OwnerAskAdviceLean =>
  (OWNER_ASK_ADVICE_LEANS as readonly unknown[]).includes(value);

const parsed = (text: string | null): unknown => {
  if (text === null) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
};

/** A stored row as its view, read defensively: a lean the store does not know is `closer`, toward caution. */
const viewOf = (row: Row): OwnerAskAdviceView => {
  if (row.state === 'ready') {
    const points = parsed(row.points_json);
    const read = parsed(row.read_json);
    const from = read !== null && typeof read === 'object' ? (read as { message?: { from?: unknown } }).message?.from : undefined;
    return {
      state: 'ready',
      lean: isLean(row.lean) ? row.lean : 'closer',
      points: Array.isArray(points) ? points.filter((point): point is string => typeof point === 'string').slice(0, POINTS_MAX) : [],
      read: typeof from === 'string' && from !== '' ? { message: { from } } : {},
    };
  }
  if (row.state === 'unread') return { state: 'unread', reason: row.reason ?? 'it could not be read' };
  return { state: 'reading' };
};

export const createOwnerAskAdviceStore = (db: Database.Database): OwnerAskAdviceStore => {
  db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    checkpoint_id TEXT PRIMARY KEY,
    ask_id TEXT NOT NULL,
    ingredient_id TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    state TEXT NOT NULL,
    lean TEXT,
    points_json TEXT,
    read_json TEXT,
    reason TEXT,
    created_at INTEGER NOT NULL,
    settled_at INTEGER,
    decision TEXT,
    decided_at INTEGER
  )`);
  const insert = db.prepare(`INSERT OR IGNORE INTO ${TABLE}
    (checkpoint_id, ask_id, ingredient_id, operation_id, state, created_at) VALUES (?, ?, ?, ?, 'reading', ?)`);
  const settleReady = db.prepare(`UPDATE ${TABLE} SET state = 'ready', lean = ?, points_json = ?, read_json = ?,
    settled_at = ? WHERE checkpoint_id = ? AND state = 'reading'`);
  const settleUnread = db.prepare(`UPDATE ${TABLE} SET state = 'unread', reason = ?, settled_at = ?
    WHERE checkpoint_id = ? AND state = 'reading'`);
  const select = db.prepare(`SELECT * FROM ${TABLE} WHERE checkpoint_id = ?`);
  const decideRow = db.prepare(`UPDATE ${TABLE} SET decision = ?, decided_at = ? WHERE checkpoint_id = ? AND decision IS NULL`);
  return {
    begin: (input) => insert.run(input.checkpoint_id, input.ask_id, input.ingredient_id, input.operation_id, input.at).changes === 1,
    settle: (checkpoint_id, view, at) => view.state === 'ready'
      ? settleReady.run(view.lean, JSON.stringify(view.points.slice(0, POINTS_MAX)), JSON.stringify(view.read satisfies OwnerAskAdviceRead),
        at, checkpoint_id).changes === 1
      : settleUnread.run(view.reason, at, checkpoint_id).changes === 1,
    get: (checkpoint_id) => {
      const row = select.get(checkpoint_id) as Row | undefined;
      if (row === undefined) return null;
      return {
        checkpoint_id: row.checkpoint_id, ask_id: row.ask_id, ingredient_id: row.ingredient_id,
        operation_id: row.operation_id, view: viewOf(row), created_at: row.created_at,
        ...(row.decision === 'approved' || row.decision === 'declined'
          ? { decision: { answer: row.decision, at: row.decided_at ?? row.created_at } } : {}),
      };
    },
    decide: (checkpoint_id, answer, at) => decideRow.run(answer, at, checkpoint_id).changes === 1,
  };
};
