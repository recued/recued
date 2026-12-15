import type Database from 'better-sqlite3';
import { calendarTaskIdentityKey, type CalendarTaskIdentity, type LinkedCalendarEvent } from '@recued/contracts';
import { commitLocalTransaction, type PreparedLocalWrite } from '../local-transaction.js';

type TaskBlockRef = Pick<LinkedCalendarEvent, 'slug' | 'incarnation' | 'source_id' | 'calendar_id' | 'record_id' | 'received_at'>;

/** A claimed owner request is never sent twice, including after a restart or
 * lost provider response. Pending receipts deliberately have no retry expiry. */
export const createCalendarEventCreationStore = (db: Database.Database) => {
  db.exec(`CREATE TABLE IF NOT EXISTS calendar_event_creations (
    creation_id TEXT PRIMARY KEY,
    input_hash TEXT NOT NULL,
    source_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS calendar_task_blocks (
    creation_id TEXT PRIMARY KEY,
    task_key TEXT NOT NULL,
    slug TEXT NOT NULL,
    incarnation TEXT NOT NULL,
    source_id TEXT NOT NULL,
    calendar_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    received_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS calendar_task_blocks_by_task ON calendar_task_blocks (task_key)`);
  const read = db.prepare('SELECT input_hash, source_id FROM calendar_event_creations WHERE creation_id = ?');
  const claim = db.prepare('INSERT OR IGNORE INTO calendar_event_creations (creation_id, input_hash, created_at) VALUES (?, ?, ?)');
  const complete = db.prepare('UPDATE calendar_event_creations SET source_id = ? WHERE creation_id = ? AND input_hash = ?');
  const link = db.prepare(`INSERT INTO calendar_task_blocks
    (creation_id, task_key, slug, incarnation, source_id, calendar_id, record_id, received_at)
    VALUES (?, ?, @slug, @incarnation, @source_id, @calendar_id, @record_id, @received_at)`);
  const blocks = db.prepare(`SELECT slug, incarnation, source_id, calendar_id, record_id, received_at
    FROM calendar_task_blocks WHERE task_key = ?`);
  const blockByCreation = db.prepare(`SELECT slug, incarnation, source_id, calendar_id, record_id, received_at
    FROM calendar_task_blocks WHERE creation_id = ?`);
  return {
    get: (id: string) => read.get(id) as { input_hash: string; source_id: string | null } | undefined,
    claim: (id: string, hash: string, now: number) => claim.run(id, hash, now).changes === 1,
    complete: (id: string, hash: string, source: string) => { complete.run(source, id, hash); },
    listTaskBlocks: (task: CalendarTaskIdentity) => blocks.all(calendarTaskIdentityKey(task)) as TaskBlockRef[],
    getTaskBlock: (id: string) => blockByCreation.get(id) as TaskBlockRef | undefined,
    /** Both records commit with the verified calendar mirror, before its change is published. */
    completeTaskBlock(writer: Database.Database, id: string, hash: string, task: CalendarTaskIdentity, ref: TaskBlockRef): void {
      if (writer !== db || !db.inTransaction) throw new Error('The calendar block and its receipt must share the realm transaction.');
      if (complete.run(ref.source_id, id, hash).changes !== 1) throw new Error('The calendar block has no matching save receipt.');
      link.run(id, calendarTaskIdentityKey(task), ref);
    },
    /** The local occurrences and their receipt become visible together. */
    saveLocalSeries: (input: { id: string; hash: string; source: string; now: number },
      writes: readonly PreparedLocalWrite[], verify: () => void): boolean =>
      commitLocalTransaction(db, () => {
        if (claim.run(input.id, input.hash, input.now).changes !== 1) return false;
        verify();
        for (const write of writes) {
          if (write.db !== db) throw new Error('Calendar series and receipt must share the realm transaction.');
          write.apply();
        }
        complete.run(input.source, input.id, input.hash);
        return true;
      }),
  };
};
export type CalendarEventCreationStore = ReturnType<typeof createCalendarEventCreationStore>;
