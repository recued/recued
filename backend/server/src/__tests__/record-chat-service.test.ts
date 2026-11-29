/** D-408 slice 3 — one lasting Chat per contact, calendar event, project, booking or commitment. */
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { WsClient } from '../ws-server.js';
import { createRecordChatService, createRecordChatStore, makeRecordChatRpcHandlers } from '../record-chat-service.js';

const setup = (opts: { messages?: Set<string>; incarnation?: string | null } = {}) => {
  const db = new Database(':memory:');
  let minted = 0;
  const service = createRecordChatService({ store: createRecordChatStore(db), now: () => 1,
    mintId: () => `00000000-0000-4000-8000-00000000000${++minted}`,
    hasMessages: async id => opts.messages?.has(id) ?? false,
    calendarIncarnation: () => opts.incarnation ?? null });
  return { db, service };
};

describe('record_chat.open and record_chat.status', () => {
  it('links one Chat per record on first open, reopens it after, and asking links nothing', async () => {
    const messages = new Set<string>();
    const { db, service } = setup({ messages });
    const contact = { record: { kind: 'contact' as const, id: 'c-1' } };
    await expect(service.status(contact)).resolves.toEqual({ state: 'none' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM record_chats').get()).toEqual({ n: 0 });
    const opened = await service.open(contact);
    expect(opened).toEqual({ chat_session_id: '00000000-0000-4000-8000-000000000001', has_messages: false });
    messages.add(opened.chat_session_id);
    await expect(service.open(contact)).resolves.toEqual({ chat_session_id: opened.chat_session_id, has_messages: true });
    await expect(service.status(contact)).resolves.toEqual({ state: 'linked', chat_session_id: opened.chat_session_id, has_messages: true });
    // Another record, or the same id of another kind, has its own Chat.
    expect((await service.open({ record: { kind: 'project', id: 'c-1' } })).chat_session_id).not.toBe(opened.chat_session_id);
    // The table holds no record identity, only its hash.
    expect(JSON.stringify(db.prepare('SELECT record_key FROM record_chats').all())).not.toContain('c-1');
  });

  it('keeps a reconnected calendar\'s events apart, and refuses one from a replaced calendar', async () => {
    const { service } = setup({ incarnation: 'v2' });
    const event = (incarnation: string) => ({ record: { kind: 'calendar_event' as const, slug: 'work', record_id: 'e-1', incarnation } });
    await expect(service.open(event('v1'))).rejects.toMatchObject({ code: 'conflict' });
    const current = await service.open(event('v2'));
    expect(current.chat_session_id).toMatch(/^0{8}-/u);
    await expect(service.open({ record: { kind: 'task' as never, id: 't' } })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('serves only a paired webclient', async () => {
    const { service } = setup();
    const handlers = makeRecordChatRpcHandlers(service)!.handlers;
    const record = { record: { kind: 'booking' as const, id: 'b-1' } };
    await expect(handlers['record_chat.open'](record, { client_kind: 'bridge', instance_id: 'b' } as WsClient))
      .rejects.toMatchObject({ code: 'unauthorized' });
    await expect(handlers['record_chat.status'](record, { client_kind: 'webclient', instance_id: 'w' } as WsClient))
      .resolves.toEqual({ state: 'none' });
  });
});
