import { describe, expect, it } from 'vitest';
import type { RecordChatOpenResult } from '@recued/contracts';
import { openRecordChat, type RecordChatOpenDeps } from '../record-chat-open.js';

const draft = { text: 'What should I know about this booking?', protected: true, modelSourceId: null };
const id = '11111111-1111-4111-8111-111111111111';
const deps = (open: () => Promise<RecordChatOpenResult>, created = id) => {
  const went: Array<[string, string]> = [];
  const value: RecordChatOpenDeps = { open, createSession: async () => ({ session_id: created }),
    go: (hash, handed) => { went.push([hash, handed.text]); } };
  return { value, went };
};

describe('D-408 slice 3 — Chat about this on a record', () => {
  it('opens the record\'s Chat, with the question only while it has no conversation', async () => {
    const fresh = deps(async () => ({ chat_session_id: id, has_messages: false }));
    await openRecordChat(fresh.value, { kind: 'booking', id: 'b-1' }, 'Dinner at Mira', draft);
    expect(fresh.went).toEqual([[`#chat/session/${id}`, draft.text]]);
    const used = deps(async () => ({ chat_session_id: id, has_messages: true }));
    await openRecordChat(used.value, { kind: 'booking', id: 'b-1' }, 'Dinner at Mira', draft);
    expect(used.went).toEqual([[`#chat/session/${id}`, '']]);
  });

  it('opens a new Chat with the question when the server cannot give the record\'s', async () => {
    for (const open of [async () => { throw Object.assign(new Error('x'), { code: 'unknown_method' }); },
      async () => undefined as never, async () => ({ chat_session_id: '', has_messages: false })]) {
      const older = deps(open);
      await openRecordChat(older.value, { kind: 'contact', id: 'c-1' }, 'Anna', draft);
      expect(older.went).toEqual([['#chat/new', draft.text]]);
    }
    const mismatched = deps(async () => ({ chat_session_id: id, has_messages: false }), 'another-id');
    await openRecordChat(mismatched.value, { kind: 'contact', id: 'c-1' }, 'Anna', draft);
    expect(mismatched.went).toEqual([['#chat/new', draft.text]]);
  });
});
