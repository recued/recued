/** D-426 §§ 2, 5 — one server-wide list, including paths switched off. */
import type Database from 'better-sqlite3';
import { isProgramPort, RECEPTION_PROGRAM_LIMIT, type ReceptionProgram, type ReceptionProgramSetInput } from '@recued/contracts';

export const ensureReceptionProgramSchema = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reception_program (
      word       TEXT PRIMARY KEY NOT NULL,
      port       INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
      enabled    INTEGER NOT NULL CHECK (enabled IN (0, 1)),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);
};

type ProgramRow = Omit<ReceptionProgram, 'enabled'> & { enabled: number };
const program = (row: ProgramRow): ReceptionProgram => ({ ...row, enabled: row.enabled === 1 });

export interface ReceptionProgramStore {
  list(): ReceptionProgram[];
  portFor(word: string): number | null;
  /** Null only for a new word when the list is full. */
  set(input: ReceptionProgramSetInput): ReceptionProgram | null;
  remove(word: string): boolean;
  disableAll(): number;
}

export const createReceptionProgramStore = (db: Database.Database, now = Date.now): ReceptionProgramStore => {
  ensureReceptionProgramSchema(db);
  const list = db.prepare<[], ProgramRow>('SELECT word, port, enabled, created_at, updated_at FROM reception_program ORDER BY word');
  const enabledPort = db.prepare<[string], { port: number }>('SELECT port FROM reception_program WHERE word = ? AND enabled = 1');
  // One statement so two writers cannot both take the last place. An edit
  // takes no place and preserves the switch unless the owner changes it.
  const set = db.prepare<{ word: string; port: number; enabled: number | null; now: number; limit: number }, ProgramRow>(`
    INSERT INTO reception_program (word, port, enabled, created_at, updated_at)
    SELECT @word, @port, COALESCE(@enabled, 1), @now, @now
    WHERE EXISTS (SELECT 1 FROM reception_program WHERE word = @word)
       OR (SELECT COUNT(*) FROM reception_program) < @limit
    ON CONFLICT(word) DO UPDATE SET
      port = excluded.port, enabled = COALESCE(@enabled, reception_program.enabled), updated_at = excluded.updated_at
    RETURNING word, port, enabled, created_at, updated_at
  `);
  const remove = db.prepare('DELETE FROM reception_program WHERE word = ?');
  const disable = db.prepare('UPDATE reception_program SET enabled = 0, updated_at = ? WHERE enabled = 1');
  return {
    list: () => list.all().map(program),
    portFor(word) {
      const port = enabledPort.get(word)?.port;
      return isProgramPort(port) ? port : null;
    },
    set({ word, port, enabled }) {
      const row = set.get({
        word, port, enabled: enabled === undefined ? null : Number(enabled), now: now(), limit: RECEPTION_PROGRAM_LIMIT,
      });
      return row ? program(row) : null;
    },
    remove: (word) => remove.run(word).changes > 0,
    disableAll: () => disable.run(now()).changes,
  };
};
