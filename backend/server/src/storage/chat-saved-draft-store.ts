import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { RpcError, type ChatSavedDraft, type ChatSavedDraftChange, type ChatSavedDraftContent } from '@recued/contracts';
import { decodeCiphertext, decrypt, encodeCiphertext, encrypt } from '@recued/crypto';
import type { ChatKeyProvider } from './chat-store.js';

export const ensureChatSavedDraftSchema = (db: Database.Database): void => {
  db.exec(`CREATE TABLE IF NOT EXISTS chat_saved_drafts (
    session_id TEXT PRIMARY KEY REFERENCES chat_sessions(session_id) ON DELETE CASCADE,
    revision TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    content_encrypted TEXT NOT NULL
  )`);
};

/** Also called inside the queue's admission transaction. */
export const takeChatSavedDraftRevision = (db: Database.Database, sessionId: string, revision: string): boolean =>
  db.prepare('DELETE FROM chat_saved_drafts WHERE session_id = ? AND revision = ?').run(sessionId, revision).changes > 0;

interface DraftRow {
  session_id: string;
  revision: string;
  updated_at: number;
  content_encrypted: string;
}

const aad = ({ session_id, revision }: Pick<DraftRow, 'session_id' | 'revision'>): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(['recued/chat-saved-draft/v1', session_id, revision]));

export interface ChatSavedDraftStore {
  get(sessionId: string): Promise<ChatSavedDraft | null>;
  save(sessionId: string, expected: string | null, content: ChatSavedDraftContent, now?: number): Promise<ChatSavedDraftChange>;
  discard(sessionId: string, expected: string): Promise<ChatSavedDraftChange>;
}

export const createChatSavedDraftStore = (db: Database.Database, getKey: ChatKeyProvider): ChatSavedDraftStore => {
  const getRow = (sessionId: string) =>
    db.prepare<[string], DraftRow>('SELECT * FROM chat_saved_drafts WHERE session_id = ?').get(sessionId);
  const requireKey = () => {
    const key = getKey();
    if (!key) throw new RpcError('vault_locked', 'Unlock the server vault to use saved Chat drafts.', 409);
    return key;
  };
  const decode = async (row: DraftRow): Promise<ChatSavedDraft> => {
    const { content_encrypted, ...metadata } = row;
    const bytes = await decrypt(requireKey(), decodeCiphertext(content_encrypted), aad(row));
    return { ...JSON.parse(new TextDecoder().decode(bytes)) as ChatSavedDraftContent, ...metadata };
  };
  return {
    async get(sessionId) {
      const row = getRow(sessionId);
      return row ? decode(row) : null;
    },
    async save(sessionId, expected, content, now = Date.now()) {
      const draft = { ...content, session_id: sessionId, revision: randomUUID(), updated_at: now };
      const plaintext = new TextEncoder().encode(JSON.stringify(content));
      const ciphertext = encodeCiphertext(await encrypt(requireKey(), plaintext, aad(draft)));
      const result = db.transaction(() => {
        if (!db.prepare('SELECT 1 FROM chat_sessions WHERE session_id = ?').get(sessionId)) {
          throw new RpcError('not_found', 'The conversation no longer exists.', 404);
        }
        const current = getRow(sessionId);
        if ((current?.revision ?? null) !== expected) return { current };
        db.prepare(`INSERT INTO chat_saved_drafts (session_id, revision, updated_at, content_encrypted)
          VALUES (?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE
          SET revision = excluded.revision, updated_at = excluded.updated_at, content_encrypted = excluded.content_encrypted`)
          .run(sessionId, draft.revision, now, ciphertext);
        return null;
      }).immediate();
      return result === null ? { status: 'applied', draft }
        : { status: 'conflict', draft: result.current ? await decode(result.current) : null };
    },
    async discard(sessionId, expected) {
      const newer = db.transaction(() => {
        if (takeChatSavedDraftRevision(db, sessionId, expected)) return undefined;
        return getRow(sessionId);
      }).immediate();
      return newer ? { status: 'conflict', draft: await decode(newer) } : { status: 'applied', draft: null };
    },
  };
};
