/** D-408 slice 3 — one lasting Chat per record (`record_chat.open` / `record_chat.status`).
 *
 *  A contact, a calendar event, a project, a booking or a commitment keeps one Chat, as a mail thread does
 *  (`mail-work-service.ts`). The link is kept under a hash of the record's identity, so the table names no record.
 *  Opening links a Chat id the first time; asking the status never links one. */
import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RpcError, recordChatIdentity, recordChatRefOf,
  type HandlerSlice, type RecordChatOpenResult, type RecordChatRef, type RecordChatRequest, type RecordChatStatus,
  type ServerRpcRegistry,
} from '@recued/contracts';
import type { WsClient } from './ws-server.js';

export const createRecordChatStore = (db: Database.Database) => {
  db.exec(`CREATE TABLE IF NOT EXISTS record_chats (
    record_key TEXT PRIMARY KEY, chat_session_id TEXT NOT NULL, created_at INTEGER NOT NULL
  )`);
  const get = db.prepare<[string]>('SELECT chat_session_id FROM record_chats WHERE record_key = ?');
  const insert = db.prepare<[string, string, number]>(
    'INSERT INTO record_chats (record_key, chat_session_id, created_at) VALUES (?, ?, ?) ON CONFLICT(record_key) DO NOTHING');
  return {
    get: (key: string): string | null => (get.get(key) as { chat_session_id: string } | undefined)?.chat_session_id ?? null,
    /** The record's Chat: the one already linked, else this one. Two tabs racing link one Chat. */
    claim: (key: string, chatSessionId: string, now: number): string => db.transaction(() => {
      insert.run(key, chatSessionId, now);
      return (get.get(key) as { chat_session_id: string }).chat_session_id;
    }).immediate(),
  };
};
export type RecordChatStore = ReturnType<typeof createRecordChatStore>;

export interface RecordChatServiceDeps {
  store: RecordChatStore;
  /** Whether a Chat has any conversation yet. Absent: reported as none. */
  hasMessages?: (sessionId: string) => Promise<boolean>;
  /** The calendar's current enrollment. A request naming another is refused: the calendar was replaced. */
  calendarIncarnation?: (slug: string) => string | null;
  mintId?: () => string;
  now?: () => number;
}

const keyOf = (ref: RecordChatRef): string => createHash('sha256').update(`record-chat:${recordChatIdentity(ref)}`).digest('hex');

export const createRecordChatService = (deps: RecordChatServiceDeps) => {
  const recordOf = (input: unknown): RecordChatRef => {
    const ref = recordChatRefOf(input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Partial<RecordChatRequest>).record : undefined);
    if (!ref) throw new RpcError('bad_request', 'Choose a contact, event, project, booking or commitment.', 400);
    if (ref.kind === 'calendar_event' && ref.incarnation !== undefined && deps.calendarIncarnation) {
      const current = deps.calendarIncarnation(ref.slug);
      if (current !== null && current !== ref.incarnation) {
        throw new RpcError('conflict', 'This calendar was connected again. Open the event again.', 409);
      }
    }
    return ref;
  };
  const hasMessages = async (sessionId: string): Promise<boolean> => (await deps.hasMessages?.(sessionId)) ?? false;
  return {
    async open(input: RecordChatRequest): Promise<RecordChatOpenResult> {
      const key = keyOf(recordOf(input));
      const chat_session_id = deps.store.claim(key, (deps.mintId ?? randomUUID)(), (deps.now ?? Date.now)());
      return { chat_session_id, has_messages: await hasMessages(chat_session_id) };
    },
    async status(input: RecordChatRequest): Promise<RecordChatStatus> {
      const chat_session_id = deps.store.get(keyOf(recordOf(input)));
      return chat_session_id === null ? { state: 'none' } : { state: 'linked', chat_session_id, has_messages: await hasMessages(chat_session_id) };
    },
  };
};
export type RecordChatService = ReturnType<typeof createRecordChatService>;

type Methods = 'record_chat.open' | 'record_chat.status';
export const makeRecordChatRpcHandlers = (
  service: RecordChatService | undefined,
): HandlerSlice<ServerRpcRegistry, Methods, WsClient> | undefined => {
  if (!service) return undefined;
  const owner = (client: WsClient): void => {
    if (!client.instance_id || client.client_kind !== 'webclient') {
      throw new RpcError('unauthorized', 'A record\'s Chat opens from a paired webclient.', 401);
    }
  };
  return {
    methods: ['record_chat.open', 'record_chat.status'],
    handlers: {
      'record_chat.open': async (args, client) => { owner(client); return service.open(args); },
      'record_chat.status': async (args, client) => { owner(client); return service.status(args); },
    },
  };
};
