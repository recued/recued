import type {
  ChatEgressCall,
  ChatEgressInputSummary,
  ChatEgressListResult,
  ChatEgressReadRequest,
  ChatEgressReadResult,
  ChatEgressTarget,
} from '@recued/contracts';
import { ANSWER_CONTROL_ATTR } from './answer-text.js';

export interface ChatModelInputClient {
  (method: 'chat.egress.list', target: ChatEgressTarget): Promise<ChatEgressListResult>;
  (method: 'chat.egress.get', target: ChatEgressReadRequest): Promise<ChatEgressReadResult>;
}

const MODEL_INPUT_ACTION = 'data-chat-model-inputs';
const countLabel = (count: number, singular: string, plural = `${singular}s`): string =>
  count > 0 ? `${count} ${count === 1 ? singular : plural}` : '';

const summaryText = (summary: ChatEgressInputSummary): string => [
  countLabel(summary.earlier_messages, 'earlier message'),
  countLabel(summary.tool_entries, 'tool entry', 'tool entries'),
  countLabel(summary.recalled_entries, 'recalled entry', 'recalled entries'),
  countLabel(summary.prefetched_entries, 'prefetched entry', 'prefetched entries'),
].filter(Boolean).join(' · ');

const renderCall = (
  doc: Document, rpc: ChatModelInputClient, target: ChatEgressTarget, call: ChatEgressCall, current: () => boolean,
): HTMLDetailsElement => {
  const details = doc.createElement('details');
  const title = doc.createElement('summary');
  const model = call.provider && call.model_id ? `${call.provider} · ${call.model_id}` : 'Model unverified';
  title.textContent = `Call ${call.call_index + 1} · ${model}`;
  const context = doc.createElement('p');
  context.hidden = true;
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  const input = doc.createElement('pre');
  input.hidden = true;
  const controls = doc.createElement('div');
  controls.className = 'chat-model-input-controls';
  const button = (label: string): HTMLButtonElement => {
    const node = doc.createElement('button');
    node.type = 'button';
    node.textContent = label;
    return node;
  };
  const previous = button('Previous part');
  const next = button('Next part');
  const retry = button('Retry input');
  retry.hidden = true;
  controls.hidden = true;
  controls.append(previous, next);
  details.append(title);
  if (call.provider && call.answered_model_id) {
    const reported = doc.createElement('p');
    reported.textContent = `Provider reported ${call.answered_model_id} as the answering model.`;
    details.append(reported);
  }
  details.append(context, status, controls, retry, input);

  const offsets = [0];
  let pageIndex = 0;
  let nextOffset: number | undefined;
  let loading = false;
  let started = false;
  let retryPage = { index: 0, offset: 0 };
  const updateControls = (): void => {
    controls.hidden = pageIndex === 0 && nextOffset === undefined;
    previous.setAttribute('aria-disabled', String(loading || pageIndex === 0));
    next.setAttribute('aria-disabled', String(loading || nextOffset === undefined));
  };
  const read = async (index: number, offset: number): Promise<void> => {
    if (loading || !current()) return;
    started = true;
    loading = true;
    retryPage = { index, offset };
    status.textContent = 'Loading input…';
    updateControls();
    try {
      const result = await rpc('chat.egress.get', { ...target, call_index: call.call_index, offset });
      if (!current()) return;
      const packet = result.packets.find(packet => packet.call_index === call.call_index);
      if (!packet) {
        status.textContent = 'This input is no longer available.';
        input.textContent = '';
        input.hidden = true;
        context.hidden = true;
        nextOffset = undefined;
        pageIndex = 0;
      } else {
        if (result.summary) {
          context.textContent = summaryText(result.summary);
          context.hidden = context.textContent === '';
        }
        offsets[index] = offset;
        pageIndex = index;
        nextOffset = result.next_offset;
        input.textContent = packet.prompt;
        input.hidden = false;
        status.textContent = offset > 0 || nextOffset !== undefined
          ? `Part ${index + 1} · Characters ${(offset + 1).toLocaleString()}–${(offset + packet.prompt.length).toLocaleString()}`
          : '';
      }
      if (doc.activeElement === retry) title.focus({ preventScroll: true });
      retry.hidden = true;
    } catch {
      if (!current()) return;
      status.textContent = 'Could not load this input.';
      retry.hidden = false;
    } finally {
      loading = false;
      if (current()) updateControls();
    }
  };
  retry.addEventListener('click', () => { void read(retryPage.index, retryPage.offset); });
  previous.addEventListener('click', () => {
    if (pageIndex > 0) void read(pageIndex - 1, offsets[pageIndex - 1]!);
  });
  next.addEventListener('click', () => {
    if (nextOffset !== undefined) void read(pageIndex + 1, nextOffset);
  });
  details.addEventListener('toggle', () => {
    if (details.open && !started) void read(0, 0);
  });
  return details;
};

/** The reader belongs to one saved answer. A chat switch or close retires its
 * requests, and no prompt text is kept in the route's message state. */
export const createChatModelInputs = (doc: Document, root: HTMLElement, rpc: ChatModelInputClient) => {
  let active: { sessionId: string; close(restoreFocus: boolean): void } | undefined;
  const open = (sessionId: string, messageId: string, key: string): void => {
    if (active) return;
    const dialog = doc.createElement('dialog');
    dialog.className = 'chat-model-input-dialog';
    dialog.setAttribute('aria-labelledby', 'chat-model-input-title');
    dialog.innerHTML = `
      <h2 id="chat-model-input-title">Model inputs</h2>
      <div class="chat-model-input-body">
        <p data-model-input-note hidden>Captured inputs from completed calls, with aliases preserved. Captures precede provider formatting.</p>
        <p role="status" data-model-input-status></p>
        <button type="button" data-model-input-retry hidden>Retry model inputs</button>
        <ol aria-label="Captured model calls"></ol>
      </div>
      <footer><button type="button" data-close autofocus>Close</button></footer>`;
    const note = dialog.querySelector<HTMLElement>('[data-model-input-note]')!;
    const status = dialog.querySelector<HTMLElement>('[data-model-input-status]')!;
    const retry = dialog.querySelector<HTMLButtonElement>('[data-model-input-retry]')!;
    const calls = dialog.querySelector('ol')!;
    const close = dialog.querySelector<HTMLButtonElement>('[data-close]')!;
    const owner = { sessionId, close(restoreFocus: boolean) {
      if (active !== owner) return;
      active = undefined;
      dialog.close();
      dialog.remove();
      if (restoreFocus) {
        Array.from(root.querySelectorAll<HTMLButtonElement>(`[${MODEL_INPUT_ACTION}]`))
          .find(button => button.getAttribute(MODEL_INPUT_ACTION) === key)?.focus({ preventScroll: true });
      }
    } };
    active = owner;
    const current = () => active === owner && dialog.isConnected;
    const target = { session_id: sessionId, message_id: messageId };
    const load = async (): Promise<void> => {
      if (retry.getAttribute('aria-busy') === 'true') return;
      retry.setAttribute('aria-busy', 'true');
      status.textContent = 'Loading model inputs…';
      try {
        const result = await rpc('chat.egress.list', target);
        if (!current()) return;
        if (doc.activeElement === retry) close.focus({ preventScroll: true });
        retry.hidden = true;
        note.hidden = result.calls.length === 0;
        status.textContent = result.calls.length === 0 ? 'No model inputs were captured for this answer.' : '';
        for (const call of result.calls) {
          const item = doc.createElement('li');
          item.append(renderCall(doc, rpc, target, call, current));
          calls.append(item);
        }
      } catch {
        if (!current()) return;
        status.textContent = 'Could not load model inputs.';
        retry.hidden = false;
      } finally {
        if (current()) retry.removeAttribute('aria-busy');
      }
    };
    retry.addEventListener('click', () => { void load(); });
    close.addEventListener('click', () => owner.close(true));
    dialog.addEventListener('cancel', event => { event.preventDefault(); owner.close(true); });
    doc.body.append(dialog);
    dialog.showModal();
    close.focus({ preventScroll: true });
    void load();
  };
  return {
    append(actions: HTMLElement, sessionId: string, messageId: string): void {
      const key = JSON.stringify([sessionId, messageId]);
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'chat-answer-model-inputs';
      button.setAttribute(MODEL_INPUT_ACTION, key);
      button.setAttribute(ANSWER_CONTROL_ATTR, JSON.stringify([key, 'model-inputs']));
      button.textContent = 'Model inputs';
      button.addEventListener('click', () => open(sessionId, messageId, key));
      actions.append(button);
    },
    sync(sessionId: string | undefined): void {
      if (active && active.sessionId !== sessionId) active.close(false);
    },
    dispose(): void { active?.close(false); },
  };
};

export const CHAT_MODEL_INPUT_STYLES = `
.chat-model-input-dialog {
  width:min(48rem, calc(100% - 24px)); max-height:calc(100% - 24px);
  padding:0; border:1px solid var(--border); border-radius:10px; color:var(--fg); background:var(--surface);
}
.chat-model-input-dialog[open] { display:flex; flex-direction:column; }
.chat-model-input-dialog h2 { margin:0; padding:16px 16px 12px; font-size:1.1rem; }
.chat-model-input-body { padding:0 16px 12px; min-height:0; overflow:auto; overflow-wrap:anywhere; }
.chat-model-input-body > p { margin:0 0 12px; color:var(--muted); }
.chat-model-input-body [role=status]:empty { display:none; }
.chat-model-input-body ol { list-style:none; margin:0; padding:0; }
.chat-model-input-body li + li { border-top:1px solid var(--border); }
.chat-model-input-body details { padding:4px 0; }
.chat-model-input-body summary { padding:10px 2px; cursor:pointer; }
.chat-model-input-body pre {
  background:var(--bg); border:1px solid var(--border); border-radius:6px; padding:12px;
  white-space:pre-wrap; overflow-wrap:anywhere;
}
.chat-model-input-controls { display:flex; flex-wrap:wrap; gap:8px; }
.chat-model-input-controls[hidden] { display:none; }
.chat-model-input-dialog footer { border-top:1px solid var(--border); padding:8px 16px; display:flex; justify-content:flex-end; }
.chat-model-input-dialog button {
  font:inherit; color:var(--fg); border:1px solid var(--border); border-radius:6px;
  min-height:36px; padding:4px 10px; background:var(--surface); cursor:pointer;
}
.chat-model-input-dialog button[aria-disabled=true] { opacity:.55; cursor:default; }
.chat-model-input-dialog :is(button,summary):focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
@media (max-width:640px), (pointer:coarse) {
  .chat-model-input-dialog button { min-height:44px; }
}
`;
