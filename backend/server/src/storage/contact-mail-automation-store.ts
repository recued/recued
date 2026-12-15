import type Database from 'better-sqlite3';
import { RpcError, type ContactMailAutomationAddress } from '@recued/contracts';

/** Address policy survives contact synchronization, merges, and mailbox changes. */
export const createContactMailAutomationStore = (db: Database.Database) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS contact_mail_automation (
      email TEXT PRIMARY KEY,
      paused INTEGER NOT NULL,
      revision INTEGER NOT NULL
    )
  `);
  const select = db.prepare('SELECT paused, revision FROM contact_mail_automation WHERE email = ?');
  const write = db.prepare(`
    INSERT INTO contact_mail_automation (email, paused, revision) VALUES (?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET paused=excluded.paused, revision=excluded.revision
  `);
  const read = (email: string): ContactMailAutomationAddress => {
    const row = select.get(email) as { paused: number; revision: number } | undefined;
    return { email, paused: row?.paused === 1, revision: row?.revision ?? 0 };
  };
  const change = db.transaction((email: string, paused: boolean, expectedRevision: number): ContactMailAutomationAddress => {
    const current = read(email);
    if (current.revision !== expectedRevision) {
      throw new RpcError('conflict', 'The automated email setting changed. Check the current setting and try again.', 409);
    }
    if (current.paused === paused) return current;
    const revision = current.revision + 1;
    write.run(email, paused ? 1 : 0, revision);
    return { email, paused, revision };
  });
  return { read, change: (email: string, paused: boolean, revision: number) => change.immediate(email, paused, revision) };
};

export type ContactMailAutomationStore = ReturnType<typeof createContactMailAutomationStore>;
