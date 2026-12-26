/** D-348 §8 slice 0 — what the housekeeping scan keeps (`arrival-measure.ts`), in the server's own database:
 *
 *   - of each turn of the owner's that made calls, the ids of the emails it read by their id (D-417: and the
 *     references of the files it read) and its calls as the scan keeps them (two hashes, a kind, the run a call
 *     made and how it ended), never their arguments (`arrival_measure_turns`). A conversation the owner deletes
 *     takes its turns with it;
 *   - where the scan has read to, and how many rows did not read back (`server_state`, `d348.arrival_scan`);
 *   - the counts of the last count (`server_state`, `d348.arrival_measure`), which `recued measure` and the
 *     owner-only diagnostics read;
 *   - D-348 slice 2 — the keys whose last three handlings were one call with the same settings, as the last count
 *     found them (`arrival_offer_patterns`): what path 1's offer is made from (`arrival-offers.ts`). Ids and hashes
 *     only, as of the turns;
 *   - D-348 slice 4a — beside them, marked `path: 2`, the keys whose last three handlings were one call the same way
 *     but not with the same settings: what path 2's draft and suggestions are made from (§8.8). Ids and hashes only;
 *   - D-417 slice 3 — beside them, marked `kind: 'file'`, the same as path 1's for the files: their references (a
 *     connected folder's holds its path), what their names share, and hashes. Path 2 keeps none of files.
 *
 *  A page read and the place it moves the scan to are written in one transaction, so a row is read once however a
 *  step ends; a count and what it found settled, likewise. It needs the chat schema first (`ensureChatSchema`): a
 *  turn belongs to its conversation. Reading the counts needs neither (`readArrivalMeasureState`). */

import type Database from 'better-sqlite3';
import type { ChatHistoryCursor, MailFactEmailRef } from '@recued/contracts';

import type { ArrivalFileWhere } from '../arrival-file-key.js';
import type {
  ArrivalCallKind,
  ArrivalCallOutcome,
  ArrivalFileFloor,
  ArrivalFileHandledHow,
  ArrivalFloor,
  ArrivalHandledHow,
  ArrivalMeasureCounts,
} from '../arrival-measure.js';

export const ARRIVAL_MEASURE_STATE_KEY = 'd348.arrival_measure';
export const ARRIVAL_SCAN_STATE_KEY = 'd348.arrival_scan';

export interface ArrivalMeasureRecord {
  readonly version: number;
  readonly measured_at: number;
  readonly took_ms: number;
  readonly counts: ArrivalMeasureCounts;
}

/** One call of a turn, as the scan keeps it. */
export interface StoredArrivalCall {
  readonly loose: string;
  readonly strict: string;
  readonly kind: ArrivalCallKind;
  readonly run_id?: string;
  /** A call with a run is `unknown` until its run is found settled; then it is kept as found. */
  readonly outcome: ArrivalCallOutcome;
}

export interface StoredArrivalTurn {
  readonly session_id: string;
  readonly turn_id: string;
  /** Its first row's, with that row's id: the order turns are counted in. */
  readonly ts: number;
  readonly first_message_id: string;
  /** The emails it read by their id, in the order it read them. */
  readonly items: readonly MailFactEmailRef[];
  /** D-417 slice 0 — the files it read, by their reference. Kept in `items_json` beside the emails, each as
   *  `{ file_ref }`, so the table is as it was. */
  readonly files?: readonly string[];
  readonly calls: readonly StoredArrivalCall[];
}

/** D-348 slice 2 — a key whose last three handlings were one call with the same settings (path 1), still so at the
 *  end of its facts: what path 1's offer is made from. */
export interface ArrivalPathOnePattern {
  /** Absent on path 1's (kept before path 2's were). */
  readonly path?: 1;
  /** `arrivalKeyOf`'s: the fact's type and its key field's value, as compared. */
  readonly key: string;
  readonly type: string;
  /** The one call's settings, its email put aside (`arrivalStrictCallOf`): the same for all three. */
  readonly strict: string;
  /** The three handlings, oldest first: the email (where it is now, and where its turn read it when a provider
   *  has moved it since), the owner's turn it was handled in, the run its call made, and a floor its email met
   *  (§8.5). */
  readonly handled: readonly {
    readonly email: MailFactEmailRef;
    readonly read_as?: MailFactEmailRef;
    readonly email_at: number;
    readonly session_id: string;
    readonly turn_id: string;
    readonly run_id?: string;
    readonly floor?: ArrivalFloor;
  }[];
  /** The type's other emails the owner handled, and how beside this pattern: its rehearsal's near misses, and the
   *  facts it would start on that the owner handled the same way (§8.4). An email of the type not here was left
   *  alone. At most `ARRIVAL_PATTERN_OTHERS_MAX`. */
  readonly others: readonly { readonly email: MailFactEmailRef; readonly how: ArrivalHandledHow }[];
}

/** D-348 slice 4a — a key whose last three handlings were one call each, the same way (the same operation, write
 *  scope and recipients) but not with the same settings, still so at the end of its facts (path 2, §8.4): what path
 *  2's draft and its suggestions are made from (§8.8). The first version takes a handling of one call; several calls
 *  are counted, not kept. */
export interface ArrivalPathTwoPattern {
  readonly path: 2;
  readonly key: string;
  readonly type: string;
  /** The one call's way (`arrivalLooseCallOf`): the same for all three. */
  readonly loose: string;
  /** As path 1's: the three handlings, oldest first, each with the run its one call made. */
  readonly handled: ArrivalPathOnePattern['handled'];
  /** As path 1's, each compared with this pattern by its way, not its settings (`arrivalHandledWayOf`). */
  readonly others: ArrivalPathOnePattern['others'];
}

/** D-417 slice 3 — path 1's, for a file key (F1): what its offer is made from. */
export interface ArrivalFilePattern {
  readonly kind: 'file';
  /** `arrivalFileKeyOf`'s. */
  readonly key: string;
  readonly where: ArrivalFileWhere;
  /** The one call's settings, its file put aside: the same for all three. */
  readonly strict: string;
  /** The three handlings, oldest first: the file that arrived, and the reference its turn gave when that is a copy's
   *  (`arrival-file-rows.ts`), the owner's turn, the run its call made, and a floor the file met (F5). */
  readonly handled: readonly {
    readonly file_ref: string;
    readonly read_as?: string;
    readonly received_at: number;
    readonly session_id: string;
    readonly turn_id: string;
    readonly run_id?: string;
    readonly floor?: ArrivalFileFloor;
  }[];
  /** The other handled files of its collection, and how beside this pattern. At most `ARRIVAL_PATTERN_OTHERS_MAX`. */
  readonly others: readonly { readonly file_ref: string; readonly how: ArrivalFileHandledHow }[];
}

export type ArrivalPattern = ArrivalPathOnePattern | ArrivalPathTwoPattern | ArrivalFilePattern;

export interface ArrivalScanState {
  /** What is kept of a turn changed ⇒ a new version, and the scan reads again from the start. */
  readonly version: number;
  /** The last row read. Absent ⇒ none yet. */
  readonly after?: ChatHistoryCursor;
  /** Rows whose calls could not be read back, over every page. */
  readonly unreadable: number;
  /** Something was read since the last count. */
  readonly dirty: boolean;
}

export interface ArrivalMeasureStore {
  read(): ArrivalMeasureRecord | undefined;
  readScan(): ArrivalScanState | undefined;
  /** The kept turns among these, to fold a page's rows into. */
  turnsOf(keys: readonly { readonly session_id: string; readonly turn_id: string }[]): Map<string, StoredArrivalTurn>;
  /** Every kept turn, in the order they are counted in. */
  listTurns(): StoredArrivalTurn[];
  countTurns(): number;
  /** One page: the turns it touched and where the scan now is, in one transaction. */
  keepPage(turns: readonly StoredArrivalTurn[], scan: ArrivalScanState): void;
  /** One count: its counts, the turns whose calls it found settled, the patterns it found on either path
   *  (replacing the last count's), and `dirty` cleared unless the scan read on past `counted_after` meanwhile, in
   *  one transaction. */
  keepCount(record: ArrivalMeasureRecord, settled: readonly StoredArrivalTurn[], counted_after: ChatHistoryCursor | undefined,
    patterns?: readonly ArrivalPattern[]): void;
  /** D-348 slice 2 — the path-1 patterns the last count found. */
  listPatterns(): ArrivalPathOnePattern[];
  /** D-348 slice 4a — the path-2 patterns the last count found. */
  listPathTwoPatterns(): ArrivalPathTwoPattern[];
  /** D-417 slice 3 — the files' path-1 patterns the last count found. */
  listFilePatterns(): ArrivalFilePattern[];
  /** Forget every kept turn, the patterns found in them, and the scan's place, for a scan that starts again from the
   *  start. */
  reset(version: number): void;
}

export const arrivalTurnKeyOf = (turn: { readonly session_id: string; readonly turn_id: string }): string =>
  `${turn.session_id}\u0000${turn.turn_id}`;

/** What a reader is told: the owner-only diagnostics rpc and `recued measure`. A row that is kept but does not read
 *  back is said so, not reported as never counted; the scan counts again over it at its next step. */
export type ArrivalMeasureState =
  | { readonly state: 'not_measured' }
  | { readonly state: 'unreadable' }
  | ({ readonly state: 'measured' } & ArrivalMeasureRecord);

const parseArrivalMeasureRecord = (value: string): ArrivalMeasureRecord | undefined => {
  try {
    const parsed = JSON.parse(value) as Partial<ArrivalMeasureRecord>;
    return typeof parsed.version === 'number' && typeof parsed.measured_at === 'number'
      && typeof parsed.took_ms === 'number' && parsed.counts !== null && typeof parsed.counts === 'object'
      ? parsed as ArrivalMeasureRecord
      : undefined;
  } catch {
    return undefined;
  }
};

const parseScanState = (value: string): ArrivalScanState | undefined => {
  try {
    const parsed = JSON.parse(value) as Partial<ArrivalScanState>;
    const after = parsed.after;
    return typeof parsed.version === 'number' && typeof parsed.unreadable === 'number' && typeof parsed.dirty === 'boolean'
      && (after === undefined || (typeof after?.ts === 'number' && typeof after.message_id === 'string'))
      ? parsed as ArrivalScanState
      : undefined;
  } catch {
    return undefined;
  }
};

const sameCursor = (a: ChatHistoryCursor | undefined, b: ChatHistoryCursor | undefined): boolean =>
  a === undefined ? b === undefined : b !== undefined && a.ts === b.ts && a.message_id === b.message_id;

/** Reads the kept counts without creating anything, so it works on a database opened read-only (`recued measure`)
 *  and on one whose server never kept a row in `server_state`. */
export const readArrivalMeasureState = (db: Database.Database): ArrivalMeasureState => {
  const table = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'server_state'`).get();
  if (table === undefined) return { state: 'not_measured' };
  const row = db.prepare(`SELECT value FROM server_state WHERE key = ?`).get(ARRIVAL_MEASURE_STATE_KEY) as
    { value: string } | undefined;
  if (row === undefined) return { state: 'not_measured' };
  const record = parseArrivalMeasureRecord(row.value);
  return record === undefined ? { state: 'unreadable' } : { state: 'measured', ...record };
};

interface TurnRow {
  session_id: string;
  turn_id: string;
  ts: number;
  first_message_id: string;
  items_json: string;
  calls_json: string;
}

const turnOf = (row: TurnRow): StoredArrivalTurn => {
  const read = JSON.parse(row.items_json) as (MailFactEmailRef | { readonly file_ref: string })[];
  const files = read.flatMap(entry => ('file_ref' in entry ? [entry.file_ref] : []));
  return {
    session_id: row.session_id,
    turn_id: row.turn_id,
    ts: row.ts,
    first_message_id: row.first_message_id,
    items: read.filter((entry): entry is MailFactEmailRef => !('file_ref' in entry)),
    ...(files.length > 0 ? { files } : {}),
    calls: JSON.parse(row.calls_json) as StoredArrivalCall[],
  };
};

export const createArrivalMeasureStore = (db: Database.Database): ArrivalMeasureStore => {
  // `server_state` is the table `lifecycle/crash-loop.ts` and the update stores keep their own rows in. The turns
  // follow the conversation they came from (`ensureChatSchema` turns foreign keys on for the connection).
  db.exec(`
    CREATE TABLE IF NOT EXISTS server_state (
      key        TEXT PRIMARY KEY,
      value      TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS arrival_measure_turns (
      session_id       TEXT NOT NULL REFERENCES chat_sessions(session_id) ON DELETE CASCADE,
      turn_id          TEXT NOT NULL,
      ts               INTEGER NOT NULL,
      first_message_id TEXT NOT NULL,
      items_json       TEXT NOT NULL,
      calls_json       TEXT NOT NULL,
      PRIMARY KEY (session_id, turn_id)
    );
    CREATE INDEX IF NOT EXISTS idx_arrival_measure_turns_order ON arrival_measure_turns (ts, first_message_id);
    CREATE TABLE IF NOT EXISTS arrival_offer_patterns (
      key  TEXT PRIMARY KEY,
      json TEXT NOT NULL
    );
  `);
  const select = db.prepare(`SELECT value FROM server_state WHERE key = ?`);
  const upsert = db.prepare(`INSERT OR REPLACE INTO server_state (key, value, updated_at) VALUES (?, ?, ?)`);
  const selectTurn = db.prepare(`SELECT * FROM arrival_measure_turns WHERE session_id = ? AND turn_id = ?`);
  const selectTurns = db.prepare(`SELECT * FROM arrival_measure_turns ORDER BY ts, first_message_id`);
  const countTurnsStmt = db.prepare(`SELECT COUNT(*) AS n FROM arrival_measure_turns`);
  const upsertTurn = db.prepare(`INSERT OR REPLACE INTO arrival_measure_turns
    (session_id, turn_id, ts, first_message_id, items_json, calls_json)
    VALUES (@session_id, @turn_id, @ts, @first_message_id, @items_json, @calls_json)`);
  const deleteTurns = db.prepare(`DELETE FROM arrival_measure_turns`);
  const selectPatterns = db.prepare(`SELECT json FROM arrival_offer_patterns ORDER BY key`);
  const insertPattern = db.prepare(`INSERT OR REPLACE INTO arrival_offer_patterns (key, json) VALUES (?, ?)`);
  const deletePatterns = db.prepare(`DELETE FROM arrival_offer_patterns`);

  const readScan = (): ArrivalScanState | undefined => {
    const row = select.get(ARRIVAL_SCAN_STATE_KEY) as { value: string } | undefined;
    return row ? parseScanState(row.value) : undefined;
  };
  const writeTurn = (turn: StoredArrivalTurn): void => {
    upsertTurn.run({
      session_id: turn.session_id, turn_id: turn.turn_id, ts: turn.ts, first_message_id: turn.first_message_id,
      items_json: JSON.stringify([...turn.items, ...(turn.files ?? []).map(file_ref => ({ file_ref }))]),
      calls_json: JSON.stringify(turn.calls),
    });
  };
  const writeScan = (scan: ArrivalScanState, at: number): void => {
    upsert.run(ARRIVAL_SCAN_STATE_KEY, JSON.stringify(scan), at);
  };

  const keepPage = db.transaction((turns: readonly StoredArrivalTurn[], scan: ArrivalScanState) => {
    for (const turn of turns) writeTurn(turn);
    writeScan(scan, Date.now());
  });
  const keepCount = db.transaction((record: ArrivalMeasureRecord, settled: readonly StoredArrivalTurn[],
    counted_after: ChatHistoryCursor | undefined, patterns: readonly ArrivalPattern[] | undefined) => {
    for (const turn of settled) {
      // A turn whose conversation went while it was counted stays gone.
      if (selectTurn.get(turn.session_id, turn.turn_id) !== undefined) writeTurn(turn);
    }
    upsert.run(ARRIVAL_MEASURE_STATE_KEY, JSON.stringify(record), record.measured_at);
    if (patterns !== undefined) {
      deletePatterns.run();
      for (const pattern of patterns) insertPattern.run(pattern.key, JSON.stringify(pattern));
    }
    const scan = readScan();
    if (scan !== undefined && scan.dirty && sameCursor(scan.after, counted_after)) {
      writeScan({ ...scan, dirty: false }, record.measured_at);
    }
  });
  /** Each kept pattern that reads back, of either path and either kind. */
  const readPatterns = (): ArrivalPattern[] => (selectPatterns.all() as { json: string }[]).flatMap((row) => {
    try {
      const pattern = JSON.parse(row.json) as ArrivalPattern;
      if (typeof pattern.key !== 'string' || !Array.isArray(pattern.handled)) return [];
      return [Array.isArray(pattern.others) ? pattern : { ...pattern, others: [] }];
    } catch {
      return [];
    }
  });
  const reset = db.transaction((version: number) => {
    deleteTurns.run();
    deletePatterns.run();
    writeScan({ version, unreadable: 0, dirty: true }, Date.now());
  });

  return {
    read: () => {
      const row = select.get(ARRIVAL_MEASURE_STATE_KEY) as { value: string } | undefined;
      return row ? parseArrivalMeasureRecord(row.value) : undefined;
    },
    readScan,
    turnsOf: (keys) => {
      const found = new Map<string, StoredArrivalTurn>();
      for (const key of keys) {
        const row = selectTurn.get(key.session_id, key.turn_id) as TurnRow | undefined;
        if (row !== undefined) found.set(arrivalTurnKeyOf(row), turnOf(row));
      }
      return found;
    },
    listTurns: () => (selectTurns.all() as TurnRow[]).map(turnOf),
    countTurns: () => (countTurnsStmt.get() as { n: number }).n,
    keepPage: (turns, scan) => keepPage(turns, scan),
    keepCount: (record, settled, counted_after, patterns) => keepCount(record, settled, counted_after, patterns),
    listPatterns: () => readPatterns().flatMap((pattern) => {
      if ('kind' in pattern || pattern.path === 2 || typeof pattern.strict !== 'string') return [];
      return [pattern];
    }),
    listPathTwoPatterns: () => readPatterns().flatMap((pattern) => {
      if ('kind' in pattern || pattern.path !== 2 || typeof pattern.loose !== 'string') return [];
      return [pattern];
    }),
    listFilePatterns: () => readPatterns().flatMap((pattern) => {
      if (!('kind' in pattern) || pattern.kind !== 'file' || typeof pattern.strict !== 'string') return [];
      return [pattern];
    }),
    // The last counts stay, true as of when they were counted, until the next count replaces them.
    reset: (version) => reset(version),
  };
};
