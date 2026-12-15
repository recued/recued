import type { ChatSessionChange, ChatSessionChangeCursor, ChatSessionChangesRequest, ChatSessionChangesResult } from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { serializeChatAnswerAddress, serializeChatPlanAddress } from '../shell/route.js';
import { createFilePickerDialog } from './existing-file-picker.js';

const statusWords: Record<ChatSessionChange['state'], string> = {
  confirmed: 'Confirmed', awaiting_approval: 'Awaiting approval', approved: 'Approved',
  running: 'In progress', waiting: 'Waiting for input', unconfirmed: 'Outcome unconfirmed',
  failed: 'Failed', cancelled: 'Cancelled',
};

const DIALOG_ATTR = 'data-chat-conversation-changes';
const DIALOG_STYLES = `
dialog[data-chat-file-picker][${DIALOG_ATTR}] {
  width:min(600px,calc(100vw - 24px)); max-height:min(720px,calc(100dvh - 48px)); padding:0;
}
[${DIALOG_ATTR}] .conversation-changes-header {
  display:flex; flex:none; align-items:center; justify-content:space-between; gap:12px;
  padding:12px 16px; border-bottom:1px solid var(--border);
}
[${DIALOG_ATTR}] .conversation-changes-header h2 { flex:1 1 auto; margin:0; min-width:0; overflow-wrap:anywhere; }
[${DIALOG_ATTR}] .file-picker-body { padding-inline:16px; }
[${DIALOG_ATTR}] .conversation-changes-list { list-style:none; margin:0; padding:0; }
[${DIALOG_ATTR}] .conversation-change {
  display:grid; gap:3px 16px; padding:8px 0; min-width:0;
}
[${DIALOG_ATTR}] .conversation-change + .conversation-change { border-top:1px solid var(--border); }
[${DIALOG_ATTR}] .conversation-change-subject { display:grid; gap:2px; min-width:0; }
[${DIALOG_ATTR}] .conversation-change-subject a {
  width:fit-content; max-width:100%; color:var(--accent); font-weight:600; text-underline-offset:2px;
}
[${DIALOG_ATTR}] .conversation-change-metadata {
  display:flex; align-items:baseline; justify-content:space-between; flex-wrap:wrap; gap:3px 12px; min-width:0;
}
[${DIALOG_ATTR}] :is(.conversation-change-area, .conversation-change-date) { color:var(--fg-muted); font-size:12px; }
[${DIALOG_ATTR}] .conversation-change-outcome { font-size:13px; font-weight:600; }
[${DIALOG_ATTR}] .conversation-change-outcome[data-state="confirmed"] { color:var(--success); }
[${DIALOG_ATTR}] .conversation-change-outcome:is([data-state="unconfirmed"], [data-state="failed"]) { color:var(--danger); }
[${DIALOG_ATTR}] .file-picker-actions {
  align-items:center; justify-content:flex-end; flex-wrap:wrap; gap:6px 12px;
  padding:10px 16px; border-top:1px solid var(--border);
}
[${DIALOG_ATTR}] .file-picker-actions [role="status"] {
  flex:1 1 7rem; min-width:0; margin:0; color:var(--fg-muted); overflow-wrap:anywhere;
}
[${DIALOG_ATTR}] .file-picker-actions [data-error] { color:var(--danger); }
[${DIALOG_ATTR}] :is(.conversation-changes-header, .file-picker-actions) button {
  flex:none; min-height:var(--wc-control-h,44px); margin:0; padding:6px 12px;
  border-color:var(--border-strong); border-radius:var(--wc-radius,9px); font-weight:600;
}
[${DIALOG_ATTR}] button:hover:not([aria-disabled="true"]) { background:var(--surface-sunk); }
[${DIALOG_ATTR}] button[aria-disabled="true"] { opacity:.65; cursor:progress; }
[${DIALOG_ATTR}] :is(a,button):focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
@media (min-width:1280px) and (hover:hover) and (pointer:fine) {
  dialog[data-chat-file-picker][${DIALOG_ATTR}] { width:min(880px,calc(100vw - 64px)); }
  [${DIALOG_ATTR}] .conversation-change {
    grid-template-columns:minmax(0,1fr) auto; align-items:center;
  }
  [${DIALOG_ATTR}] .conversation-change-metadata { display:grid; grid-template-columns:10rem 12rem; gap:16px; }
}
`;

export const openConversationChanges = (doc: Document, options: {
  sessionId: string;
  signal: AbortSignal;
  read(input: ChatSessionChangesRequest): Promise<ChatSessionChangesResult>;
  openTurn(messageId: string): void;
}): Promise<null> => {
  const ui = createFilePickerDialog<never>(doc, 'Changes in this conversation', options.signal);
  ui.dialog.setAttribute(DIALOG_ATTR, '');
  const style = doc.createElement('style'); style.textContent = DIALOG_STYLES;
  ui.dialog.append(style);
  const header = doc.createElement('header'); header.className = 'conversation-changes-header';
  ui.dialog.insertBefore(header, ui.body);
  ui.cancel.textContent = 'Close';
  header.append(ui.heading, ui.cancel);
  const notice = doc.createElement('p'); notice.setAttribute('role', 'status');
  const list = doc.createElement('ul'); list.className = 'conversation-changes-list'; list.setAttribute('role', 'list');
  const more = doc.createElement('button'); more.type = 'button'; more.hidden = true;
  ui.body.append(list);
  ui.actions.append(notice, more);

  const shown = new Set<string>();
  let next: ChatSessionChangeCursor | undefined;
  let busy = false;
  const rowFor = (change: ChatSessionChange): HTMLLIElement => {
    const item = doc.createElement('li'); item.className = 'conversation-change';
    const link = doc.createElement('a');
    const area = change.kind === 'records' ? 'Records' : 'Calendar';
    link.textContent = change.label || `${area} change`;
    if (change.label) link.setAttribute('aria-label', `${area} · ${change.label}`);
    const messageId = change.target.message_id;
    link.href = messageId === undefined
      ? serializeChatPlanAddress({ sessionId: options.sessionId, planId: change.target.id })
      : serializeChatAnswerAddress({ sessionId: options.sessionId, messageId });
    link.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      ui.close();
      if (messageId !== undefined) {
        event.preventDefault();
        options.openTurn(messageId);
      }
    });
    const subject = doc.createElement('div'); subject.className = 'conversation-change-subject';
    subject.append(link);
    if (change.label) {
      const source = doc.createElement('span'); source.className = 'conversation-change-area'; source.textContent = area;
      subject.append(source);
    }
    const outcome = doc.createElement('span'); outcome.className = 'conversation-change-outcome';
    outcome.dataset.state = change.state; outcome.textContent = statusWords[change.state];
    const date = doc.createElement('span'); date.className = 'conversation-change-date';
    date.textContent = formatClientDateTime(change.committed_at ?? change.at, { includeSeconds: false });
    const metadata = doc.createElement('div'); metadata.className = 'conversation-change-metadata';
    metadata.append(outcome, date);
    item.append(subject, metadata);
    return item;
  };

  const load = async (before?: ChatSessionChangeCursor) => {
    if (busy || !ui.alive()) return;
    busy = true;
    const hadFocus = doc.activeElement === more;
    more.setAttribute('aria-disabled', 'true');
    more.setAttribute('aria-busy', 'true');
    notice.removeAttribute('data-error');
    notice.textContent = 'Loading changes…';
    let first: HTMLElement | null = null;
    try {
      const result = await options.read({ session_id: options.sessionId, ...(before ? { before } : {}) });
      if (!ui.alive()) return;
      if (result.session_id !== options.sessionId || !Array.isArray(result.changes)
        || before && result.next?.at === before.at && result.next.id === before.id) {
        throw new Error('Recued could not verify this page of changes.');
      }
      for (const change of result.changes) {
        const key = `${change.target.kind}:${change.target.id}`;
        if (shown.has(key)) continue;
        shown.add(key);
        const row = rowFor(change);
        list.append(row);
        first ??= row.querySelector('a');
      }
      next = result.next;
      more.hidden = !next;
      more.textContent = 'Load earlier changes';
      notice.textContent = shown.size
        ? `${shown.size} ${shown.size === 1 ? 'change' : 'changes'} loaded`
        : 'No reviewed local Records or Calendar changes in this conversation.';
    } catch (cause) {
      if (ui.alive()) {
        notice.setAttribute('data-error', '');
        notice.textContent = classifyRpcError(cause).copy;
        more.hidden = false;
        more.textContent = 'Retry';
      }
    } finally {
      busy = false;
      if (ui.alive()) {
        more.removeAttribute('aria-disabled');
        more.removeAttribute('aria-busy');
        if (hadFocus && (doc.activeElement === doc.body || doc.activeElement === more)) {
          (first ?? (more.hidden ? ui.cancel : more)).focus();
        }
      }
    }
  };
  more.addEventListener('click', () => {
    if (busy) return;
    more.focus({ preventScroll: true });
    void load(next);
  });
  ui.show();
  if (ui.alive()) { ui.cancel.focus({ preventScroll: true }); void load(); }
  return ui.result;
};
