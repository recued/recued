/** D-410 slice 2 — the ledger of which records each run nobody watched made or changed (spec §8, §15.6; §3.4, 12).
 *
 *  The gate stamps each call that succeeded in such a run (`ledgerStampsFor`, `catalog-gateway.ts`); a record's page
 *  lists its entries, each with its run, and a run's page what it made or changed (§17). Settles reads it from slice 8,
 *  to tell a bill the owner made from one such a run made.
 *
 *  ⛔ KEPT WHILE A RECORD IT NAMES EXISTS (§15.6), not with the run: a run's history may be purged (D-403) and its
 *  entries stay, since what they vouch against is the record. A record's entries go when the record is deleted: the
 *  Records store forgets one of its own records in the transaction that deletes it, whoever deletes it, and a pack's
 *  with its namespace's purge (`RecordsRunLedger`, `records/store.ts`); a vendor's record, when a run's call deletes it
 *  (a `deleted` stamp). D-410 slice 4b — a work record an AI automation made, by the work store's own trigger when its
 *  row is deleted, whoever deletes it (`ensureWorkEntitySchema`; a tombstone keeps the row, and can be restored). One
 *  row per record a call touched, so it grows with what automation writes, never with reads:
 *  a record a schedule changes every hour gains a row an hour while it exists.
 *
 *  D-410 slice 4b — and the record whose event started each rule's run (`run_record_start`), with the rule (9d), so a
 *  run's page can name it, and the automation that made it (§17.1), and an automation's What it does the pre-approved
 *  recipes its records start (§17.3). Kept as the run's id is made, for every run a work record's event
 *  starts: whether an AI automation made the record is the ledger's to say, and its turn writes that after the write
 *  that sends the event, so a check as the run starts could miss it. The page asks when it is read. Forgotten with
 *  its record, by every path that forgets the record's entries. */
import type Database from 'better-sqlite3';
import type { RecordsPackRef } from '@recued/contracts';
import {
  isLedgerRecordRef, ledgerRecordKey, readStartingEmail, unconfirmedSenderOf,
  type LedgerRecordRef, type LedgerRunKind, type LedgerStamp, type RunLedgerEntry, type UnconfirmedSender,
} from '@recued/contracts';

export interface RunLedgerRun {
  readonly run_id: string;
  readonly run_kind: LedgerRunKind;
  readonly at: number;
  readonly recipe_id?: string;
  readonly dish_id?: string;
  readonly trigger_id?: string;
  readonly schedule_id?: string;
  /** D-428 §5.3 — see `RunLedgerEntry.starting_email`. */
  readonly starting_email?: UnconfirmedSender;
}

/** D-410 slice 4b — the record whose event started a run. */
export interface RunStart {
  readonly record: LedgerRecordRef;
  readonly at: number;
  /** The entry of the run that made the record, while this ledger keeps one. */
  readonly made?: RunLedgerEntry;
  /** The rule that fired (9d), kept since: an older start names none. */
  readonly trigger_id?: string;
}

/** D-410 slice 4b — a rule that a record an AI automation made started (9d): one per rule and record. */
export interface RunStartByMaker {
  readonly trigger_id: string;
  readonly record: LedgerRecordRef;
}

export interface RunRecordLedgerStore extends RecordsRunLedger {
  /** Keep what one call made or changed in a run nobody watched. A record deleted is forgotten, with every entry of it. */
  stamp(stamps: readonly LedgerStamp[], run: RunLedgerRun): void;
  /** A record's entries, newest first. */
  forRecord(record: LedgerRecordRef, limit?: number): RunLedgerEntry[];
  /** What a run made or changed, in the order it did. */
  forRun(run_id: string, limit?: number): RunLedgerEntry[];
  /** D-410 slice 4b — keep the record whose event started a run, and the rule that fired, as the run starts. One per
   *  run: a second call for the same run keeps the first. */
  keepStart(run_id: string, record: LedgerRecordRef, at: number, trigger_id?: string): void;
  /** The record whose event started a run, while it exists. */
  startOf(run_id: string): RunStart | undefined;
  /** D-410 slice 4b (9d) — the rules that records an AI automation made started (its dish's id), each with the record,
   *  while the record is kept: an automation's What it does names the pre-approved recipes among them (§17.3). */
  startsByMaker(dish_id: string): RunStartByMaker[];
}

/** The Records store's side (`RecordsRunLedger` there): one of its records is gone, or a whole pack's. */
interface RecordsRunLedger {
  forgetRecord(owner: RecordsPackRef, entity: string, id: string): void;
  forgetPack(owner: RecordsPackRef): void;
}

/** D-410 slice 4b — named for the work store's triggers, which forget a work record's entries. */
export const RUN_RECORD_LEDGER_TABLE = 'run_record_ledger';
const TABLE = RUN_RECORD_LEDGER_TABLE;
/** D-410 slice 4b — named for the work store's triggers, which forget the runs a work record started. */
export const RUN_RECORD_START_TABLE = 'run_record_start';
const START_TABLE = RUN_RECORD_START_TABLE;

/** The ledger's tables. D-410 slice 4b — the work store ensures them too, before its triggers that forget a work
 *  record's entries and starts: whichever store a server opens first, each trigger's table is there. */
export const ensureRunRecordLedgerSchema = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      entry_id INTEGER PRIMARY KEY AUTOINCREMENT,
      record_key TEXT NOT NULL,
      record_json TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('made', 'changed', 'deleted')),
      operation_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      run_kind TEXT NOT NULL,
      recipe_id TEXT,
      dish_id TEXT,
      trigger_id TEXT,
      schedule_id TEXT,
      at INTEGER NOT NULL,
      starting_email TEXT
    );
    CREATE INDEX IF NOT EXISTS ${TABLE}_record ON ${TABLE} (record_key, at);
    CREATE INDEX IF NOT EXISTS ${TABLE}_run ON ${TABLE} (run_id, entry_id);
    CREATE TABLE IF NOT EXISTS ${START_TABLE} (
      run_id TEXT PRIMARY KEY,
      record_key TEXT NOT NULL,
      record_json TEXT NOT NULL,
      at INTEGER NOT NULL,
      trigger_id TEXT
    );
    CREATE INDEX IF NOT EXISTS ${START_TABLE}_record ON ${START_TABLE} (record_key);
  `);
  // 9d — the rule that fired, on a table made before it (9b's, unreleased): its starts name none.
  const lacks = (table: string, name: string): boolean =>
    !(db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((column) => column.name === name);
  if (lacks(START_TABLE, 'trigger_id')) db.exec(`ALTER TABLE ${START_TABLE} ADD COLUMN trigger_id TEXT`);
  // D-428 §5.3 — on a table made before it: its entries say nothing of an email.
  if (lacks(TABLE, 'starting_email')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN starting_email TEXT`);
};

export const createRunRecordLedgerStore = (db: Database.Database): RunRecordLedgerStore => {
  ensureRunRecordLedgerSchema(db);
  const insert = db.prepare(`INSERT INTO ${TABLE}
    (record_key, record_json, action, operation_id, run_id, run_kind, recipe_id, dish_id, trigger_id, schedule_id, at, starting_email)
    VALUES (@record_key, @record_json, @action, @operation_id, @run_id, @run_kind, @recipe_id, @dish_id, @trigger_id, @schedule_id, @at,
      @starting_email)`);
  const forgetEntries = db.prepare(`DELETE FROM ${TABLE} WHERE record_key = ?`);
  const forgetStarts = db.prepare(`DELETE FROM ${START_TABLE} WHERE record_key = ?`);
  // A pack's records, by their keys' prefix (`records:<publisher>/<pack_slug>/`): a slug holds no `/`.
  const forgetEntriesPrefix = db.prepare(`DELETE FROM ${TABLE} WHERE substr(record_key, 1, length(@prefix)) = @prefix`);
  const forgetStartsPrefix = db.prepare(`DELETE FROM ${START_TABLE} WHERE substr(record_key, 1, length(@prefix)) = @prefix`);
  // A record gone: its entries, and the runs it started.
  const forgetKey = db.transaction((record_key: string) => { forgetEntries.run(record_key); forgetStarts.run(record_key); });
  const forgetPrefix = db.transaction((prefix: string) => {
    forgetEntriesPrefix.run({ prefix }); forgetStartsPrefix.run({ prefix });
  });
  const insertStart = db.prepare(`INSERT INTO ${START_TABLE} (run_id, record_key, record_json, at, trigger_id)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (run_id) DO NOTHING`);
  const startRow = db.prepare(`SELECT record_json, at, trigger_id FROM ${START_TABLE} WHERE run_id = ?`);
  // 9d — one row per rule and record, for the records an AI automation's runs made.
  const startsByMaker = db.prepare(`SELECT trigger_id, record_json FROM ${START_TABLE} AS s
    WHERE s.trigger_id IS NOT NULL AND s.trigger_id != '' AND EXISTS (SELECT 1 FROM ${TABLE} AS l
      WHERE l.record_key = s.record_key AND l.action = 'made' AND l.run_kind = 'ai_automation' AND l.dish_id = ?)
    GROUP BY s.trigger_id, s.record_key`);
  const madeEntry = db.prepare(`SELECT * FROM ${TABLE} WHERE record_key = ? AND action = 'made'
    ORDER BY at ASC, entry_id ASC LIMIT 1`);
  const byRecord = db.prepare(`SELECT * FROM ${TABLE} WHERE record_key = ? ORDER BY at DESC, entry_id DESC LIMIT ?`);
  const byRun = db.prepare(`SELECT * FROM ${TABLE} WHERE run_id = ? ORDER BY entry_id ASC LIMIT ?`);

  const entryOf = (row: Record<string, unknown>): RunLedgerEntry | undefined => {
    let record: unknown;
    try { record = JSON.parse(String(row.record_json)); } catch { return undefined; }
    if (!isLedgerRecordRef(record)) return undefined;
    const text = (key: string): string | undefined => (typeof row[key] === 'string' && (row[key] as string).length > 0
      ? row[key] as string : undefined);
    return {
      action: row.action as RunLedgerEntry['action'], record, operation_id: String(row.operation_id),
      run_id: String(row.run_id), run_kind: row.run_kind as LedgerRunKind, at: Number(row.at),
      ...(text('recipe_id') !== undefined ? { recipe_id: text('recipe_id')! } : {}),
      ...(text('dish_id') !== undefined ? { dish_id: text('dish_id')! } : {}),
      ...(text('trigger_id') !== undefined ? { trigger_id: text('trigger_id')! } : {}),
      ...(text('schedule_id') !== undefined ? { schedule_id: text('schedule_id')! } : {}),
      ...((doubt) => (doubt !== undefined ? { starting_email: doubt } : {}))(unconfirmedSenderOf(readStartingEmail(row.starting_email))),
    };
  };
  const stampAll = db.transaction((stamps: readonly LedgerStamp[], run: RunLedgerRun) => {
    for (const stamp of stamps) {
      if (!isLedgerRecordRef(stamp.record)) continue;
      const record_key = ledgerRecordKey(stamp.record);
      if (stamp.action === 'deleted') { forgetKey(record_key); continue; }
      insert.run({
        record_key, record_json: JSON.stringify(stamp.record), action: stamp.action, operation_id: stamp.operation_id,
        run_id: run.run_id, run_kind: run.run_kind, recipe_id: run.recipe_id ?? null, dish_id: run.dish_id ?? null,
        trigger_id: run.trigger_id ?? null, schedule_id: run.schedule_id ?? null, at: run.at,
        starting_email: run.starting_email ?? null,
      });
    }
  });
  const read = (rows: unknown[]): RunLedgerEntry[] =>
    rows.flatMap((row) => { const entry = entryOf(row as Record<string, unknown>); return entry === undefined ? [] : [entry]; });

  return {
    stamp: (stamps, run) => { if (stamps.length > 0) stampAll(stamps, run); },
    forRecord: (record, limit = 50) => read(byRecord.all(ledgerRecordKey(record), Math.max(1, Math.min(limit, 500)))),
    forRun: (run_id, limit = 200) => read(byRun.all(run_id, Math.max(1, Math.min(limit, 1000)))),
    keepStart: (run_id, record, at, trigger_id) => {
      if (run_id.length === 0 || !isLedgerRecordRef(record)) return;
      insertStart.run(run_id, ledgerRecordKey(record), JSON.stringify(record), at,
        typeof trigger_id === 'string' && trigger_id.length > 0 ? trigger_id : null);
    },
    startOf: (run_id) => {
      const row = startRow.get(run_id) as { record_json: string; at: number; trigger_id: string | null } | undefined;
      if (row === undefined) return undefined;
      let record: unknown;
      try { record = JSON.parse(row.record_json); } catch { return undefined; }
      if (!isLedgerRecordRef(record)) return undefined;
      const madeRow = madeEntry.get(ledgerRecordKey(record)) as Record<string, unknown> | undefined;
      const made = madeRow === undefined ? undefined : entryOf(madeRow);
      return {
        record, at: Number(row.at), ...(made !== undefined ? { made } : {}),
        ...(typeof row.trigger_id === 'string' && row.trigger_id.length > 0 ? { trigger_id: row.trigger_id } : {}),
      };
    },
    startsByMaker: (dish_id) => {
      if (dish_id.length === 0) return [];
      return (startsByMaker.all(dish_id) as Array<{ trigger_id: string; record_json: string }>).flatMap((row) => {
        let record: unknown;
        try { record = JSON.parse(row.record_json); } catch { return []; }
        return isLedgerRecordRef(record) ? [{ trigger_id: row.trigger_id, record }] : [];
      });
    },
    forgetRecord: (owner, entity, id) => {
      forgetKey(ledgerRecordKey({ kind: 'records', publisher: owner.publisher, pack_slug: owner.pack_slug, entity, id }));
    },
    forgetPack: (owner) => {
      // `records:<publisher>/<pack_slug>/<entity>/<id>`, as `ledgerRecordKey` writes it, up to the entity.
      const key = ledgerRecordKey({ kind: 'records', publisher: owner.publisher, pack_slug: owner.pack_slug, entity: '', id: '' });
      forgetPrefix(key.slice(0, -1));
    },
  };
};
