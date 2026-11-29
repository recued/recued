/** D-408 — the email a Chat follows, named in its header: the thread's subject linked to its newest email, how
 *  many emails it holds, and how many arrived after the Chat's last answer. A branch shows its original's thread.
 *  Read with `mail.work.chat_threads`; a server without it shows nothing. */
import type {
  ChatMailReplyDraft, MailWorkChatThread, MailWorkChatThreadsResult, MailWorkReplyPrepareState, MailWorkRevisingDraft,
} from '@recued/contracts';
import { serializeSourceRecordAddress } from '../shell/route.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export const CHAT_LINKED_MAIL_ATTR = 'data-chat-linked-mail';
/** A Chat can follow several threads. The header names this many; Chat itself reads them all. */
export const CHAT_LINKED_MAIL_SHOWN_MAX = 3;
/** D-408 slice 8 — the switch that prepares an answer when a reply arrives. */
export const CHAT_LINKED_MAIL_PREPARE_ATTR = 'data-chat-linked-mail-prepare';

export interface LinkedMailHeader {
  /** Read this Chat's threads again. The header repaints, later, only when what it shows changes. */
  refresh(sessionId: string | null): void;
  /** The header's line for this Chat, or null when it follows no email (or the read has not answered). */
  build(doc: Document, sessionId: string | null): HTMLElement | null;
  /** D-408 — the draft the owner handed to this Chat for the thread an answer replies in, as last read. */
  revisingDraftFor(sessionId: string, target: Pick<ChatMailReplyDraft, 'slug' | 'record_id' | 'conversation'>): MailWorkRevisingDraft | undefined;
  dispose(): void;
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

export const describeLinkedThread = (thread: MailWorkChatThread): string => [
  plural(thread.message_count, 'email', 'emails') + (thread.message_count_more ? ' or more' : ''),
  ...(thread.new_since_answer ? [`${thread.new_since_answer} new since the last answer`] : []),
].join(' · ');

export const createLinkedMailHeader = (deps: {
  read: (sessionId: string) => Promise<MailWorkChatThreadsResult>;
  repaint: () => void;
  /** D-408 slice 8 — turn "prepare an answer when a reply arrives" on or off for this Chat. */
  setReplyPrepare?: (sessionId: string, enabled: boolean) => Promise<MailWorkReplyPrepareState>;
}): LinkedMailHeader => {
  let shown: { sessionId: string; result: MailWorkChatThreadsResult } | null = null;
  let unavailable = false;
  let disposed = false;
  let generation = 0;
  const show = (next: typeof shown): void => {
    if (JSON.stringify(next) === JSON.stringify(shown)) return;
    shown = next;
    if (!disposed) deps.repaint();
  };
  const header: LinkedMailHeader = {
    // Never repaints synchronously: the Chat calls this while it renders. `build` shows nothing for a Chat whose
    // read has not answered, so another Chat's line never stays up meanwhile.
    refresh(sessionId) {
      const request = ++generation;
      if (sessionId === null || unavailable) return;
      void deps.read(sessionId).then(result => {
        if (disposed || request !== generation) return;
        show(Array.isArray(result?.threads) && result.threads.length > 0 ? { sessionId, result } : null);
      }, error => {
        if (disposed || request !== generation) return;
        // An older server has no such call; stop asking it. Anything else (a locked server) just shows nothing.
        if (classifyRpcError(error).code === 'unknown_method') unavailable = true;
        show(null);
      });
    },
    build(doc, sessionId) {
      if (shown === null || sessionId === null || shown.sessionId !== sessionId) return null;
      const line = doc.createElement('p');
      line.className = 'chat-linked-mail';
      line.setAttribute(CHAT_LINKED_MAIL_ATTR, '');
      const label = doc.createElement('span');
      label.className = 'chat-linked-mail-label';
      label.textContent = shown.result.inherited ? 'Linked email, from the original Chat:' : 'Linked email:';
      line.appendChild(label);
      for (const thread of shown.result.threads.slice(0, CHAT_LINKED_MAIL_SHOWN_MAX)) {
        const item = doc.createElement('span');
        item.className = 'chat-linked-mail-thread';
        const link = doc.createElement('a');
        link.href = serializeSourceRecordAddress({ tab: 'mail', collectionSlug: thread.latest.slug, recordId: thread.latest.record_id });
        link.textContent = thread.subject;
        link.title = thread.latest_from ? `Open the newest email, from ${thread.latest_from}` : 'Open the newest email';
        item.appendChild(link);
        const count = doc.createElement('span');
        count.textContent = ` · ${plural(thread.message_count, 'email', 'emails')}${thread.message_count_more ? ' or more' : ''}`;
        item.appendChild(count);
        if (thread.new_since_answer) {
          const fresh = doc.createElement('span');
          fresh.setAttribute('data-chat-linked-mail-new', String(thread.new_since_answer));
          fresh.textContent = ` · ${thread.new_since_answer} new since the last answer`;
          item.appendChild(fresh);
        }
        line.appendChild(item);
      }
      const more = shown.result.threads.length - CHAT_LINKED_MAIL_SHOWN_MAX;
      if (more > 0) {
        const extra = doc.createElement('span');
        extra.textContent = `and ${plural(more, 'more thread', 'more threads')}`;
        line.appendChild(extra);
      }
      // D-408 slice 8 — off until the owner turns it on; each prepared answer is a Chat turn, so it says the cap.
      const prepare = shown.result.reply_prepare;
      const set = deps.setReplyPrepare;
      if (prepare && set) {
        const toggle = doc.createElement('label');
        toggle.className = 'chat-linked-mail-prepare';
        const box = doc.createElement('input');
        box.type = 'checkbox';
        box.checked = prepare.enabled;
        box.setAttribute(CHAT_LINKED_MAIL_PREPARE_ATTR, '');
        const words = doc.createElement('span');
        words.textContent = 'Prepare an answer when a reply arrives';
        const hint = doc.createElement('span');
        hint.className = 'chat-linked-mail-hint';
        hint.textContent = prepare.enabled
          ? ` · ${String(prepare.today)} of ${String(prepare.limit)} today · nothing is sent`
          : ` · up to ${String(prepare.limit)} a day, each a Chat turn on your model · nothing is sent`;
        const forSession = sessionId;
        box.addEventListener('change', () => {
          const wanted = box.checked;
          box.disabled = true;
          void set(forSession, wanted).then(() => { header.refresh(forSession); }, (error: unknown) => {
            box.checked = !wanted;
            box.disabled = false;
            box.title = classifyRpcError(error).copy;
          });
        });
        toggle.appendChild(box);
        toggle.appendChild(words);
        toggle.appendChild(hint);
        line.appendChild(toggle);
      }
      return line;
    },
    revisingDraftFor(sessionId, target) {
      if (shown === null || shown.sessionId !== sessionId) return undefined;
      return shown.result.threads.find(thread => thread.slug === target.slug && (target.conversation.thread_id !== null
        ? thread.thread_id === target.conversation.thread_id : thread.latest.record_id === target.record_id))?.revising_draft;
    },
    dispose() { disposed = true; },
  };
  return header;
};

export const LINKED_MAIL_HEADER_STYLES = `
.chat-linked-mail { display:flex; flex-wrap:wrap; gap:2px 8px; margin:0; padding:2px 0 6px; font-size:13px; color:var(--muted); min-width:0; }
.chat-linked-mail-label { color:var(--fg); }
.chat-linked-mail-thread { min-width:0; overflow-wrap:anywhere; }
.chat-linked-mail [data-chat-linked-mail-new] { color:var(--fg); font-weight:600; }
.chat-linked-mail-prepare { display:inline-flex; align-items:center; gap:4px; min-width:0; overflow-wrap:anywhere; }
.chat-linked-mail-prepare input { margin:0; }
`;
