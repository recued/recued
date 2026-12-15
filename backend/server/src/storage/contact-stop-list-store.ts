import type Database from 'better-sqlite3';
import { RpcError, type ContactStopListAddress, type ContactStopListEntry } from '@recued/contracts';

/** D-410 slice 12a, step 1 — THE OWNER'S STOP LIST (Purpose, §3.2; §15.6). Kept beside the Contacts pause
 *  (`contact-mail-automation-store.ts`) and keyed as it is, by the canonical address, so an entry survives contact sync,
 *  merges and mailbox changes. No message nobody asked for (outreach) goes to an address on it, whoever sends it
 *  (`outreach-stop-list.ts`, read by the gate through `entryOf`).
 *
 *  An AI automation adds an address on its own (`addByAutomation`), with its case and the message that asked to stop;
 *  only the owner takes one off (`change`, behind `contact.stop_list.set`). Never purged (D-403's `once`,
 *  `owner-storage.ts`): an address taken off keeps its row and revision, so a change made against an older read is
 *  refused rather than put it back. A second add keeps the first entry: the message that first asked to stop stays the
 *  one the owner reads. */
/** What an AI automation adds with an address: its dish, its case, and the message that asked to stop. */
export interface ContactStopListAutomationAdd {
  readonly dish_id: string;
  readonly case_id?: string;
  readonly message?: ContactStopListEntry['message'];
}

export const createContactStopListStore = (db: Database.Database) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS contact_stop_list (
      email TEXT PRIMARY KEY,
      listed INTEGER NOT NULL,
      added_at INTEGER,
      added_by TEXT,
      dish_id TEXT,
      case_id TEXT,
      message_json TEXT,
      revision INTEGER NOT NULL
    )
  `);
  type Row = {
    listed: number; added_at: number | null; added_by: string | null; dish_id: string | null; case_id: string | null;
    message_json: string | null; revision: number;
  };
  const select = db.prepare('SELECT listed, added_at, added_by, dish_id, case_id, message_json, revision FROM contact_stop_list WHERE email = ?');
  const write = db.prepare(`
    INSERT INTO contact_stop_list (email, listed, added_at, added_by, dish_id, case_id, message_json, revision)
    VALUES (@email, @listed, @added_at, @added_by, @dish_id, @case_id, @message_json, @revision)
    ON CONFLICT(email) DO UPDATE SET listed=excluded.listed, added_at=excluded.added_at, added_by=excluded.added_by,
      dish_id=excluded.dish_id, case_id=excluded.case_id, message_json=excluded.message_json, revision=excluded.revision
  `);

  const messageOf = (json: string | null): ContactStopListEntry['message'] | undefined => {
    if (json === null) return undefined;
    try {
      const value = JSON.parse(json) as Record<string, unknown>;
      if (typeof value.record_id !== 'string' || value.record_id === '') return undefined;
      return {
        record_id: value.record_id,
        ...(typeof value.subject === 'string' ? { subject: value.subject } : {}),
        ...(typeof value.at === 'number' && Number.isFinite(value.at) ? { at: value.at } : {}),
      };
    } catch {
      return undefined;
    }
  };
  /** The entry a row holds while its address is listed. A listed row whose adder cannot be read still holds the
   *  address back, as the owner's: an unreadable entry must not read as none. */
  const entryOfRow = (row: Row | undefined): ContactStopListEntry | undefined => {
    if (row === undefined || row.listed !== 1) return undefined;
    const message = messageOf(row.message_json);
    return {
      added_at: row.added_at ?? 0,
      added_by: row.added_by === 'automation' ? 'automation' : 'owner',
      ...(row.dish_id !== null ? { dish_id: row.dish_id } : {}),
      ...(row.case_id !== null ? { case_id: row.case_id } : {}),
      ...(message !== undefined ? { message } : {}),
    };
  };
  const rowOf = (email: string): Row | undefined => select.get(email) as Row | undefined;
  const read = (email: string): ContactStopListAddress => {
    const row = rowOf(email);
    const entry = entryOfRow(row);
    return { email, ...(entry !== undefined ? { entry } : {}), revision: row?.revision ?? 0 };
  };
  const put = (email: string, entry: ContactStopListEntry | undefined, revision: number): void => {
    write.run({
      email, listed: entry !== undefined ? 1 : 0, added_at: entry?.added_at ?? null, added_by: entry?.added_by ?? null,
      dish_id: entry?.dish_id ?? null, case_id: entry?.case_id ?? null,
      message_json: entry?.message !== undefined ? JSON.stringify(entry.message) : null, revision,
    });
  };

  /** The owner's change: on the list, or off it. Refused when the address changed since the owner read it. */
  const change = db.transaction((email: string, listed: boolean, expectedRevision: number, now: number): ContactStopListAddress => {
    const current = read(email);
    if (current.revision !== expectedRevision) {
      throw new RpcError('conflict', 'The stop list changed for this address. Check it again and try again.', 409);
    }
    if ((current.entry !== undefined) === listed) return current;
    const revision = current.revision + 1;
    const entry: ContactStopListEntry | undefined = listed ? { added_at: now, added_by: 'owner' } : undefined;
    put(email, entry, revision);
    return { email, ...(entry !== undefined ? { entry } : {}), revision };
  });

  /** An AI automation's add, when its case read the person asking to stop. An address already listed keeps its
   *  entry. */
  const addByAutomation = db.transaction((email: string, by: ContactStopListAutomationAdd, now: number): ContactStopListAddress => {
    const current = read(email);
    if (current.entry !== undefined) return current;
    const entry: ContactStopListEntry = {
      added_at: now, added_by: 'automation', dish_id: by.dish_id,
      ...(by.case_id !== undefined ? { case_id: by.case_id } : {}),
      ...(by.message !== undefined ? { message: by.message } : {}),
    };
    const revision = current.revision + 1;
    put(email, entry, revision);
    return { email, entry, revision };
  });

  return {
    read,
    /** The gate's read: the address's entry while it is listed. */
    entryOf: (email: string): ContactStopListEntry | undefined => entryOfRow(rowOf(email)),
    change: (email: string, listed: boolean, revision: number, now: number): ContactStopListAddress =>
      change.immediate(email, listed, revision, now),
    addByAutomation: (email: string, by: ContactStopListAutomationAdd, now: number): ContactStopListAddress =>
      addByAutomation.immediate(email, by, now),
  };
};

export type ContactStopListStore = ReturnType<typeof createContactStopListStore>;
