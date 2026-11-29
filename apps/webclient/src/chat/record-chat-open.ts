/** D-408 slice 3 — "Chat about this" on a contact, calendar event, project, booking or commitment opens that record's
 *  lasting Chat (`record_chat.open`), as an email opens its thread's Chat. The question it starts with is offered only
 *  while that Chat has no conversation, as for an email. A server without record Chats, or one that cannot answer now,
 *  opens a new Chat as before: the owner's question is never lost to a failed lookup. */
import type { RecordChatOpenResult, RecordChatRef } from '@recued/contracts';
import { serializeChatSessionAddress, serializeShellRoute } from '../shell/route.js';
import type { ChatRouteRecoveryDraft } from './draft-recovery.js';

export interface RecordChatOpenDeps {
  open(record: RecordChatRef): Promise<RecordChatOpenResult>;
  createSession(args: { creation_id: string; title: string }): Promise<{ session_id: string }>;
  /** Hand the draft to the Chat that mounts at `hash`, then go there. */
  go(hash: string, draft: ChatRouteRecoveryDraft): void;
}

const isOpenResult = (value: unknown): value is RecordChatOpenResult => !!value && typeof value === 'object'
  && typeof (value as RecordChatOpenResult).chat_session_id === 'string' && (value as RecordChatOpenResult).chat_session_id.length > 0
  && typeof (value as RecordChatOpenResult).has_messages === 'boolean';

export const openRecordChat = async (
  deps: RecordChatOpenDeps, record: RecordChatRef, title: string, draft: ChatRouteRecoveryDraft,
): Promise<void> => {
  try {
    const linked = await deps.open(record);
    if (isOpenResult(linked)) {
      const session = await deps.createSession({ creation_id: linked.chat_session_id, title: title.slice(0, 200) });
      if (session?.session_id === linked.chat_session_id) {
        deps.go(serializeChatSessionAddress({ sessionId: session.session_id }), linked.has_messages ? { ...draft, text: '' } : draft);
        return;
      }
    }
  } catch { /* An older server, or one that cannot answer now: a new Chat, as before. */ }
  deps.go(serializeShellRoute('chat', 'new'), draft);
};
