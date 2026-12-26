/** Encrypted owner workbooks. Revision checks also guard writes after an AI call. */
import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { RpcError, type MailWork, type MailWorkCursor, type MailWorkThread } from '@recued/contracts';
import type { PreapprovalCodec } from './preapproval-codec.js';

export interface StoredMailWork {
  work: MailWork;
  /** A followed-work record can adopt a Chat that was opened from Mail first. */
  chat_session_id?: string;
  /** Kept out of the UI: hashes allow changed-message markers without retaining mail bodies. */
  reviewed_sources: Record<string, string>;
  creation_key: string;
}
export type MailThreadLocator = Pick<MailWorkThread, 'slug' | 'thread_id' | 'seed_record_id'>;
interface MailThreadChatLink {
  thread_key: string;
  enrollment: string;
  chat_session_id: string;
  locator?: MailThreadLocator;
  /** D-408 — the reply draft the owner last handed to this thread's Chat. */
  revising_draft?: { draft_id: string; revision: number; handed_at: number };
}
interface MailThreadChatRow { thread_key: string; enrollment: string; ciphertext: string; chat_key: string | null }
const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
export const mailThreadIdentity = (thread: MailThreadLocator): string =>
  JSON.stringify([thread.slug, thread.thread_id, thread.thread_id === null ? thread.seed_record_id : null]);
export const mailThreadLinkKey = (thread: MailThreadLocator): string => hash(mailThreadIdentity(thread));
export const mailThreadEnrollmentKey = (incarnation: string | null | undefined): string => hash(incarnation ?? '');
const chatKey = (sessionId: string): string => hash(`mail-thread-chat:${sessionId}`);
interface Row { id: string; revision: number; ciphertext: string; updated_at: number }
export const mailWorkConflict = (): never => {
  throw new RpcError('conflict', 'This work or its mail changed. Reload it before trying again.', 409);
};
/** The shared codec's locked error names pre-approval; name the feature that is waiting instead. */
const lockedForWork = (error: unknown): never => {
  throw error instanceof RpcError && error.code === 'server_locked'
    ? new RpcError('server_locked', 'Unlock Recued to use followed work.', 423) : error;
};

export const createMailWorkStore = (db: Database.Database, codec: PreapprovalCodec) => {
  db.exec(`CREATE TABLE IF NOT EXISTS mail_work (
    id TEXT PRIMARY KEY, revision INTEGER NOT NULL, ciphertext TEXT NOT NULL, updated_at INTEGER NOT NULL
  ); CREATE INDEX IF NOT EXISTS mail_work_updated ON mail_work(updated_at DESC, id);
  CREATE TABLE IF NOT EXISTS mail_thread_chats (
    thread_key TEXT PRIMARY KEY, enrollment TEXT NOT NULL, ciphertext TEXT NOT NULL, chat_key TEXT
  );`);
  if (!(db.prepare('PRAGMA table_info(mail_thread_chats)').all() as { name: string }[]).some(column => column.name === 'chat_key')) {
    db.exec('ALTER TABLE mail_thread_chats ADD COLUMN chat_key TEXT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS mail_thread_chats_chat_key ON mail_thread_chats(chat_key)');
  const assertUnlocked = (): void => { try { codec.assertUnlocked(); } catch (error) { lockedForWork(error); } };
  const row = (id: string): Row | undefined => db.prepare('SELECT * FROM mail_work WHERE id=?').get(id) as Row | undefined;
  const decode = async (value: Row): Promise<StoredMailWork> => {
    const result = await codec.open(value.ciphertext).catch(lockedForWork) as StoredMailWork | null;
    // The envelope carries no associated data, so bind the plaintext to its row:
    // a ciphertext copied from another row or replayed from an older revision
    // must not be read as this work, or let a write through this ID rewrite another.
    if (result?.work?.id !== value.id || result.work.revision !== value.revision) {
      throw new RpcError('storage_corrupt', 'This followed work could not be read because its saved copy is damaged.', 500);
    }
    // A later writer owns the row, even if this decryption began first.
    if (row(value.id)?.revision !== value.revision) mailWorkConflict();
    return result;
  };
  const threadChatRow = (key: string): MailThreadChatRow | undefined =>
    db.prepare('SELECT * FROM mail_thread_chats WHERE thread_key=?').get(key) as MailThreadChatRow | undefined;
  const damagedLink = () => new RpcError('storage_corrupt', 'The saved Chat link could not be read.', 500);
  const decodeThreadChat = async (row: MailThreadChatRow): Promise<MailThreadChatLink> => {
    const result = await codec.open(row.ciphertext).catch(error => {
      if (error instanceof RpcError && error.code === 'server_locked') lockedForWork(error);
      throw damagedLink();
    }) as MailThreadChatLink | null;
    if (result?.thread_key !== row.thread_key || result.enrollment !== row.enrollment
      || typeof result.chat_session_id !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(result.chat_session_id)
      || (row.chat_key !== null && row.chat_key !== chatKey(result.chat_session_id))
      || (result.locator !== undefined && (!result.locator
        || typeof result.locator.slug !== 'string' || !result.locator.slug
        || typeof result.locator.seed_record_id !== 'string' || !result.locator.seed_record_id
        || (result.locator.thread_id !== null && (typeof result.locator.thread_id !== 'string' || !result.locator.thread_id))
        || mailThreadLinkKey(result.locator) !== row.thread_key))) {
      throw damagedLink();
    }
    return result;
  };
  // Old rows held only a one-way hash of the thread. Index their Chat IDs
  // when the vault can open them, then recover locators from exact saved refs.
  let indexingOldLinks: Promise<void> | undefined;
  const indexOldLinks = async (): Promise<void> => {
    const rows = db.prepare('SELECT * FROM mail_thread_chats WHERE chat_key IS NULL').all() as MailThreadChatRow[];
    const update = db.prepare('UPDATE mail_thread_chats SET chat_key=? WHERE thread_key=? AND ciphertext=? AND chat_key IS NULL');
    for (const row of rows) {
      let link: MailThreadChatLink;
      try { link = await decodeThreadChat(row); }
      catch (error) {
        if (error instanceof RpcError && error.code === 'storage_corrupt') continue;
        throw error;
      }
      assertUnlocked();
      update.run(chatKey(link.chat_session_id), row.thread_key, row.ciphertext);
    }
  };
  return {
    assertUnlocked,
    async threadChat(key: string): Promise<MailThreadChatLink | null> {
      assertUnlocked();
      const row = threadChatRow(key);
      return row ? decodeThreadChat(row) : null;
    },
    async threadChatsForSession(sessionId: string): Promise<MailThreadChatLink[]> {
      assertUnlocked();
      indexingOldLinks ??= indexOldLinks().catch(error => { indexingOldLinks = undefined; throw error; });
      await indexingOldLinks;
      const rows = db.prepare('SELECT * FROM mail_thread_chats WHERE chat_key=? ORDER BY thread_key')
        .all(chatKey(sessionId)) as MailThreadChatRow[];
      const links = await Promise.all(rows.map(decodeThreadChat));
      assertUnlocked();
      return links.filter((link, index) => threadChatRow(link.thread_key)?.ciphertext === rows[index]?.ciphertext);
    },
    async rememberThreadLocator(link: MailThreadChatLink, locator: MailThreadLocator): Promise<void> {
      const row = threadChatRow(link.thread_key);
      if (!row || row.enrollment !== link.enrollment || mailThreadLinkKey(locator) !== link.thread_key) return;
      const current = await decodeThreadChat(row);
      if (current.chat_session_id !== link.chat_session_id || current.locator !== undefined) return;
      const ciphertext = await codec.seal({ ...current, locator }).catch(lockedForWork);
      assertUnlocked();
      db.prepare('UPDATE mail_thread_chats SET ciphertext=?,chat_key=? WHERE thread_key=? AND ciphertext=?')
        .run(ciphertext, chatKey(current.chat_session_id), row.thread_key, row.ciphertext);
    },
    /** D-408 — record the draft the owner handed to this thread's Chat. False when the link changed meanwhile. */
    async rememberRevisingDraft(link: MailThreadChatLink, draft: { draft_id: string; revision: number; handed_at: number }): Promise<boolean> {
      const row = threadChatRow(link.thread_key);
      if (!row || row.enrollment !== link.enrollment) return false;
      const current = await decodeThreadChat(row);
      if (current.chat_session_id !== link.chat_session_id) return false;
      const ciphertext = await codec.seal({ ...current, revising_draft: { draft_id: draft.draft_id, revision: draft.revision, handed_at: draft.handed_at } })
        .catch(lockedForWork);
      assertUnlocked();
      return db.prepare('UPDATE mail_thread_chats SET ciphertext=? WHERE thread_key=? AND ciphertext=?')
        .run(ciphertext, row.thread_key, row.ciphertext).changes > 0;
    },
    async claimThreadChat(value: MailThreadChatLink & { locator: MailThreadLocator }, assertCurrent: () => void): Promise<MailThreadChatLink> {
      const ciphertext = await codec.seal(value).catch(lockedForWork);
      const chat_key = chatKey(value.chat_session_id);
      const winner = db.transaction(() => {
        assertUnlocked();
        const current = threadChatRow(value.thread_key);
        if (current?.enrollment === value.enrollment) return current;
        assertCurrent();
        db.prepare('INSERT INTO mail_thread_chats(thread_key,enrollment,ciphertext,chat_key) VALUES(?,?,?,?)'
          + ' ON CONFLICT(thread_key) DO UPDATE SET enrollment=excluded.enrollment,ciphertext=excluded.ciphertext,chat_key=excluded.chat_key')
          .run(value.thread_key, value.enrollment, ciphertext, chat_key);
        return { thread_key: value.thread_key, enrollment: value.enrollment, ciphertext, chat_key };
      }).immediate();
      return decodeThreadChat(winner);
    },
    /** Guard a lookup followed by an asynchronous encrypted insert. */
    version: (): string => JSON.stringify(db.prepare('SELECT id,revision FROM mail_work ORDER BY id').all()),
    async get(id: string): Promise<StoredMailWork | null> {
      assertUnlocked();
      const value = row(id);
      return value ? decode(value) : null;
    },
    async list(before?: MailWorkCursor): Promise<{ rows: StoredMailWork[]; next_cursor: MailWorkCursor | null }> {
      assertUnlocked();
      const rows = (before
        ? db.prepare('SELECT * FROM mail_work WHERE updated_at < ? OR (updated_at = ? AND id > ?) ORDER BY updated_at DESC, id LIMIT 31')
          .all(before.updated_at, before.updated_at, before.id)
        : db.prepare('SELECT * FROM mail_work ORDER BY updated_at DESC, id LIMIT 31').all()) as Row[];
      const page = rows.slice(0, 30);
      const last = page.at(-1);
      const decoded = await Promise.all(page.map(decode));
      assertUnlocked();
      return { rows: decoded, next_cursor: rows.length > 30 && last ? { updated_at: last.updated_at, id: last.id } : null };
    },
    async put(value: StoredMailWork, expected: number | null, assertCurrent: () => void = () => {}): Promise<void> {
      const ciphertext = await codec.seal(value).catch(lockedForWork);
      db.transaction(() => {
        assertUnlocked();
        assertCurrent();
        const current = row(value.work.id);
        if (expected === null ? current !== undefined : current?.revision !== expected) mailWorkConflict();
        if (value.work.revision !== (expected ?? 0) + 1) mailWorkConflict();
        db.prepare('INSERT INTO mail_work(id,revision,ciphertext,updated_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,ciphertext=excluded.ciphertext,updated_at=excluded.updated_at')
          .run(value.work.id, value.work.revision, ciphertext, value.work.updated_at);
      }).immediate();
    },
    /** Removes the workbook with its reviewed-source hashes. A pending edit or
     * review expects a stored revision, so it cannot write the work back. */
    delete(id: string, expected: number): void {
      db.transaction(() => {
        assertUnlocked();
        if (row(id)?.revision !== expected) mailWorkConflict();
        db.prepare('DELETE FROM mail_work WHERE id=?').run(id);
      }).immediate();
    },
  };
};
export type MailWorkStore = ReturnType<typeof createMailWorkStore>;
