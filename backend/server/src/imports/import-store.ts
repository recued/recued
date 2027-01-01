/** D-437 §4.3 — an import and its list, in Recued's database but not among the pack's records: a pack's pages and searches do
 *  not see it. Everything the import knows is here, so a restart loses nothing. */
import type Database from 'better-sqlite3';
import { IMPORT_KEPT_DAYS, type ImportExample, type ImportOnChanged, type ImportPhase, type ImportRecord } from '@recued/contracts';

const DAY_MS = 86_400_000;
/** No more than this is read into memory at once: a record can have 2 MB. */
const TAKEN_AT_ONCE_BYTES = 4 * 1024 * 1024;

export interface ImportRow {
  import_id: string;
  recipe_id: string;
  recipe_name: string;
  /** The same recipe with the same settings on the same connection: one import at a time. For a list that is handed in, the
   *  name its app gives it: used once. */
  same_as: string;
  /** `ImportStart`, as it is run for each part: with the settings and connections of the first, whatever changes meanwhile. */
  request: string;
  /** `ImportSource`: who it acts for. */
  source: string;
  /** The recipe as it was when the list was begun: records shaped by two versions of it don't belong in one list. */
  recipe_digest: string;
  save: string | null;
  phase: ImportPhase;
  halt: 'pause' | 'problem' | null;
  /** Why it stopped, or what it waits for. */
  reason: string | null;
  not_before: number;
  /** When the vendor's day began in which it reads now: what it asked for then counts no longer 24 hours later. */
  day_from: number;
  /** Failures in a row; places the vendor refused in a row; times the list was begun again by itself; parts in a row with
   *  nothing new in them. */
  tries: number;
  refused_places: number;
  begun_again: number;
  nothing_new: number;
  list: number | null;
  /** Where the next part begins (`list-positions.ts`). */
  position: string | null;
  /** How far comparing or saving has come in the list. */
  place: number;
  /** The connections it reads, as a JSON list of names, and whose account each was (`connection-revision.ts`). */
  connections: string;
  revisions: string;
  account: string | null;
  total: number | null;
  /** An app hands it in (`output.import.list`); and its last part, once that has come: the same one again is no other list. */
  handed_in: 0 | 1;
  last_part: string | null;
  /** Who said yes to what is being saved, or was: `recordsPrincipalFromExecutionSource`. */
  yes_by: string | null;
  /** `ImportNumbers`. */
  numbers: string;
  review_id: string | null;
  on_changed: ImportOnChanged | null;
  examples: string;
  problems: string;
  turn: number;
  created_at: number;
  updated_at: number;
  ended_at: number | null;
}

export interface ImportNumbers {
  read: number; bytes: number;
  /** In the review: what this look at the list found, and how many looks there were. */
  new: number; changed: number; same_now: number; refused_now: number; looks: number;
  /** While saving: gone through. */
  done: number;
  saved: number; updated: number; same: number; left: number; refused: number; aside: number;
}

export interface ListedRecord { seq: number; entity: string; id: string; values: Record<string, unknown>; state: 'new' | 'changed' | null; seen: string | null }

const COLUMNS = ['import_id', 'recipe_id', 'recipe_name', 'same_as', 'request', 'source', 'recipe_digest', 'save', 'phase', 'halt', 'reason',
  'not_before', 'day_from', 'tries', 'refused_places', 'begun_again', 'nothing_new', 'list', 'position', 'place', 'connections', 'revisions',
  'account', 'total', 'handed_in', 'last_part', 'yes_by', 'numbers', 'review_id', 'on_changed', 'examples', 'problems', 'turn', 'created_at', 'updated_at', 'ended_at'] as const;

export const NO_NUMBERS: ImportNumbers = { read: 0, bytes: 0, new: 0, changed: 0, same_now: 0, refused_now: 0, looks: 0, done: 0,
  saved: 0, updated: 0, same: 0, left: 0, refused: 0, aside: 0 };
export const numbersOf = (row: Pick<ImportRow, 'numbers'>): ImportNumbers => ({ ...NO_NUMBERS, ...(JSON.parse(row.numbers) as Partial<ImportNumbers>) });
export const examplesOf = (json: string): ImportExample[] => JSON.parse(json) as ImportExample[];
export const connectionsOf = (row: Pick<ImportRow, 'connections'>): string[] => JSON.parse(row.connections) as string[];

export const createImportStore = (db: Database.Database, now: () => number) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS imports (
      import_id TEXT PRIMARY KEY, recipe_id TEXT NOT NULL, recipe_name TEXT NOT NULL, same_as TEXT NOT NULL,
      request TEXT NOT NULL, source TEXT NOT NULL, recipe_digest TEXT NOT NULL, save TEXT,
      phase TEXT NOT NULL, halt TEXT, reason TEXT, not_before INTEGER NOT NULL, day_from INTEGER NOT NULL DEFAULT 0,
      tries INTEGER NOT NULL, refused_places INTEGER NOT NULL, begun_again INTEGER NOT NULL, nothing_new INTEGER NOT NULL,
      list INTEGER, position TEXT, place INTEGER NOT NULL, connections TEXT NOT NULL, revisions TEXT NOT NULL,
      account TEXT, total INTEGER, handed_in INTEGER NOT NULL DEFAULT 0, last_part TEXT, yes_by TEXT,
      numbers TEXT NOT NULL, review_id TEXT, on_changed TEXT,
      examples TEXT NOT NULL, problems TEXT NOT NULL, turn INTEGER NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, ended_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS imports_recipe ON imports (recipe_id, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS imports_open ON imports (same_as) WHERE ended_at IS NULL;
    CREATE TABLE IF NOT EXISTS import_rows (
      list INTEGER NOT NULL, entity TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, state TEXT, seen TEXT,
      PRIMARY KEY (list, entity, id)
    ) WITHOUT ROWID;
    CREATE UNIQUE INDEX IF NOT EXISTS import_rows_seq ON import_rows (list, seq);
  `);
  // Only a development database made on 2026-12-29 has the table without these; no release has.
  const has = new Set((db.pragma('table_info(imports)') as Array<{ name: string }>).map(({ name }) => name));
  for (const column of ['day_from INTEGER NOT NULL DEFAULT 0', 'handed_in INTEGER NOT NULL DEFAULT 0', 'last_part TEXT', 'yes_by TEXT']) {
    if (!has.has(column.split(' ')[0]!)) db.exec(`ALTER TABLE imports ADD COLUMN ${column}`);
  }
  const one = <T>(sql: string) => { const statement = db.prepare(sql); return (...args: unknown[]) => statement.get(...args) as T | undefined; };
  const run = (sql: string) => { const statement = db.prepare(sql); return (...args: unknown[]) => statement.run(...args).changes; };

  const get = one<ImportRow>('SELECT * FROM imports WHERE import_id = ?');
  const insert = db.prepare(`INSERT INTO imports (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map((name) => `@${name}`).join(', ')})`);
  const lastSeq = one<{ seq: number }>('SELECT coalesce(max(seq), 0) AS seq FROM import_rows WHERE list = ?');
  const change = run('UPDATE import_rows SET body = ?, state = NULL, seen = NULL WHERE list = ? AND entity = ? AND id = ?');
  const add = run('INSERT INTO import_rows (list, entity, id, seq, body) VALUES (?, ?, ?, ?, ?)');
  const take = db.prepare('SELECT seq, entity, id, body, state, seen FROM import_rows WHERE list = ? AND seq > ? ORDER BY seq LIMIT ?');
  const mark = run('UPDATE import_rows SET state = ?, seen = ? WHERE list = ? AND seq = ?');
  const drop = run('DELETE FROM import_rows WHERE list = ? AND seq = ?');
  // From list to list, not from record to record: this is asked every second.
  const unused = one<{ list: number }>(`WITH RECURSIVE lists (list) AS (
    SELECT min(list) FROM import_rows UNION ALL
    SELECT (SELECT min(r.list) FROM import_rows r WHERE r.list > lists.list) FROM lists WHERE lists.list IS NOT NULL
  ) SELECT list FROM lists WHERE list IS NOT NULL AND list NOT IN (SELECT i.list FROM imports i WHERE i.list IS NOT NULL) LIMIT 1`);
  const dropSome = run(`DELETE FROM import_rows WHERE (list, entity, id) IN (SELECT list, entity, id FROM import_rows WHERE list = ? LIMIT ?)`);
  const forget = run('DELETE FROM imports WHERE ended_at < ?');

  return {
    get,
    open: one<ImportRow>('SELECT * FROM imports WHERE same_as = ? AND ended_at IS NULL'),
    /** Also one that is over. */
    latest: one<ImportRow>('SELECT * FROM imports WHERE same_as = ? ORDER BY created_at DESC, import_id DESC LIMIT 1'),
    insert(row: ImportRow): void {
      forget(now() - IMPORT_KEPT_DAYS * DAY_MS);
      insert.run(row);
    },
    /** Unfinished ones first, then the latest. `contract_id`: only what one app began. */
    list(recipe_id?: string, contract_id?: string): ImportRow[] {
      return db.prepare(`SELECT * FROM imports WHERE (@recipe_id IS NULL OR recipe_id = @recipe_id)
        AND (@contract_id IS NULL OR json_extract(source, '$.execution_source.contract_id') = @contract_id)
        ORDER BY ended_at IS NOT NULL, created_at DESC LIMIT 20`).all({ recipe_id: recipe_id ?? null, contract_id: contract_id ?? null }) as ImportRow[];
    },
    update(import_id: string, fields: Partial<Omit<ImportRow, 'import_id'>>): void {
      const names = Object.keys(fields);
      db.prepare(`UPDATE imports SET ${[...names, 'updated_at'].map((name) => `${name} = @${name}`).join(', ')} WHERE import_id = @import_id`)
        .run({ ...fields, updated_at: now(), import_id });
    },
    /** The import whose turn it is: the one that has waited longest, passing over those a vendor makes wait. */
    next: (at: number) => db.prepare(`SELECT * FROM imports WHERE halt IS NULL AND phase IN ('reading', 'comparing', 'saving') AND not_before <= @at
      AND (phase <> 'reading' OR NOT EXISTS (
        SELECT 1 FROM json_each(imports.connections) c JOIN vendor_waits w ON w.connection = c.value AND w.not_before > @at))
      ORDER BY turn LIMIT 1`).get({ at }) as ImportRow | undefined,
    /** Lists that only an app can go on with, and nobody has asked for since. */
    untouched: (since: number) => db.prepare(`SELECT * FROM imports WHERE ended_at IS NULL AND updated_at < ?
      AND (phase = 'kept' OR (handed_in = 1 AND phase <> 'saving'))`).all(since) as ImportRow[],
    nextTurn: (): number => (db.prepare('SELECT coalesce(max(turn), 0) + 1 AS turn FROM imports').get() as { turn: number }).turn,
    newList: (): number => (db.prepare(`SELECT max(coalesce((SELECT max(list) FROM import_rows), 0), coalesce((SELECT max(list) FROM imports), 0)) + 1 AS list`)
      .get() as { list: number }).list,

    /** Keep these records. One that is there already keeps its place and gets the later values. Returns how many are new, and
     *  the room those take. */
    keep(list: number, records: ReadonlyArray<Required<Pick<ImportRecord, 'id' | 'entity'>> & { body: string }>): { added: number; bytes: number } {
      const first = lastSeq(list)!.seq;
      let added = 0, bytes = 0;
      for (const { entity, id, body } of records) {
        if (change(body, list, entity, id) > 0) continue;
        added += 1; bytes += Buffer.byteLength(body);
        add(list, entity, id, first + added, body);
      }
      return { added, bytes };
    },
    /** The next records after this place, in the order they came: at least one, however large it is. */
    take(list: number, after: number, limit: number, most_bytes = TAKEN_AT_ONCE_BYTES): ListedRecord[] {
      const rows: ListedRecord[] = [];
      let bytes = 0;
      for (const { body, ...row } of take.iterate(list, after, limit) as Iterable<Omit<ListedRecord, 'values'> & { body: string }>) {
        rows.push({ ...row, values: JSON.parse(body) as Record<string, unknown> });
        if ((bytes += body.length) >= most_bytes) break;
      }
      return rows;
    },
    mark: (list: number, seq: number, state: 'new' | 'changed', seen: string | null) => { mark(state, seen, list, seq); },
    drop: (list: number, seq: number) => { drop(list, seq); },
    /** Remove some records of a list no import uses any more. True while there may be more. */
    clear(limit: number): boolean {
      const left = unused();
      return left !== undefined && dropSome(left.list, limit) > 0;
    },
  };
};

export type ImportStore = ReturnType<typeof createImportStore>;
