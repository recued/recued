/** D-410 slice 4a, part 2's last step — approving every ask of one kind at once (§15.5; ruling 14). The Approvals page
 *  offers it beside an AI automation's ask when other asks share its kind (the automation, the action's term, the
 *  case's rank), as a selection: each ask of the kind, shown with what it would do (a reply whole), every one ticked to
 *  begin with. Ticked: approved with the rest, as its own Approve would be. Unticked: left waiting on its own card.
 *  Approve sends only the ticked ones; Cancel sends nothing. The server checks they are still one kind before it
 *  approves any, and marks them approved together, so learning counts them once (§4).
 *
 *  A modal on the shared dialog shell (`createFilePickerDialog`): the page behind keeps repainting as asks come and
 *  go, and none of that reaches the selection. */
import {
  AI_AUTOMATION_ASKS_APPROVE_MAX,
  type AiAutomationAskKind,
  type AiAutomationAsksApproveResult,
  type ServerPendingAsk,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';

export const ASK_KIND_APPROVAL_TITLE = 'Approve every ask of one kind';
/** On each ask's entry, its id. */
export const ASK_KIND_ITEM_ATTR = 'data-recued-ask-kind-item';
/** On each ask's tick box, its id. */
export const ASK_KIND_CHOICE_ATTR = 'data-recued-ask-kind-choice';
/** On the Approve button. */
export const ASK_KIND_APPROVE_ATTR = 'data-recued-ask-kind-approve';
/** On the line that says why approving did not happen. */
export const ASK_KIND_ERROR_ATTR = 'data-recued-ask-kind-error';

export interface AskKindApprovalOptions {
  readonly kind: AiAutomationAskKind;
  /** The asks of the kind, oldest first. Past `AI_AUTOMATION_ASKS_APPROVE_MAX`, the rest wait for the next time. */
  readonly asks: readonly ServerPendingAsk[];
  /** `ai_automation.asks.approve`. A failure keeps the selection open and says why. */
  readonly approve: (ask_ids: readonly string[]) => Promise<AiAutomationAsksApproveResult>;
  /** Aborted: the selection closes, approving nothing more (the page it was opened from has gone). */
  readonly signal?: AbortSignal;
}

const codeOf = (error: unknown): string | undefined => {
  const code = error !== null && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : undefined;
};

/** What a failed approval says: the server's refusals in words, anything else as what is known. */
export const askKindApprovalErrorWords = (error: unknown): string => {
  const code = codeOf(error);
  if (code === 'server_paused') return 'The server is paused. Resume it to approve these; you can still deny each one on its card.';
  if (code === 'conflict') return 'These are no longer all of one kind, so none was approved. Close this and look again.';
  return 'Recued could not approve them all. Close this to see what still waits.';
};

/** What the page says once they are approved. */
export const askKindApprovedWords = (result: AiAutomationAsksApproveResult, words: string): string => {
  const done = result.approved.length;
  const missed = result.not_approved.length;
  const asks = (count: number): string => `${String(count)} ${count === 1 ? 'ask' : 'asks'}`;
  if (done === 0) {
    return `None was approved: ${missed === 1 ? 'it was' : 'they were'} answered or withdrawn first.`;
  }
  const head = `Approved ${asks(done)}: ${words}.`;
  if (missed === 0) return head;
  return `${head} ${missed === 1 ? '1 was' : `${String(missed)} were`} answered or withdrawn first.`;
};

/** Open the selection. Resolves with what the server approved, or null when the owner closed it without approving. */
export const openAskKindApproval = (
  doc: Document, options: AskKindApprovalOptions,
): Promise<AiAutomationAsksApproveResult | null> => {
  const ui = createFilePickerDialog<AiAutomationAsksApproveResult>(doc, ASK_KIND_APPROVAL_TITLE, options.signal);
  const shown = options.asks.slice(0, AI_AUTOMATION_ASKS_APPROVE_MAX);
  const paragraph = (text: string): HTMLParagraphElement => {
    const line = doc.createElement('p');
    line.textContent = text;
    return line;
  };
  ui.body.appendChild(paragraph(`${options.kind.words}.`));
  ui.body.appendChild(paragraph('Each is approved as its own Approve would be. Untick one to leave it waiting on its card.'));
  const more = options.asks.length - shown.length;
  if (more > 0) {
    ui.body.appendChild(paragraph(`The oldest ${String(shown.length)} are here; the other ${String(more)} wait for the next time.`));
  }

  const list = doc.createElement('div');
  list.className = 'file-options';
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', 'Asks of this kind');
  const choices: Array<{ readonly ask_id: string; readonly box: HTMLInputElement }> = [];
  for (const ask of shown) {
    const item = doc.createElement('div');
    item.setAttribute(ASK_KIND_ITEM_ATTR, ask.ask_id);
    item.style.cssText = 'padding-top:12px;border-top:1px solid var(--border,#ccc)';
    const label = doc.createElement('label');
    label.style.cssText = 'align-items:flex-start';
    const box = doc.createElement('input');
    box.type = 'checkbox';
    box.checked = true;
    box.setAttribute(ASK_KIND_CHOICE_ATTR, ask.ask_id);
    box.addEventListener('change', () => paint());
    const rows = (ask.details ?? []).filter((row) => row.detail !== true);
    const long = (row: (typeof rows)[number]): boolean => row.ai_written === true || row.value.length > 120;
    const short = rows.filter((row) => !long(row));
    const written = rows.filter(long);
    const name = doc.createElement('span');
    // What tells one ask from another: its own rows (to whom, which thread), else its title.
    name.textContent = short.length > 0 ? short.map((row) => `${row.label}: ${row.value}`).join(' · ')
      : ask.title?.trim() || 'This ask';
    label.append(box, name);
    item.appendChild(label);
    // What the AI wrote, and any long text, whole, as its card shows it; an ask with no rows, its own words.
    const blocks = written.length > 0 ? written.map((row) => ({ label: row.label, value: row.value }))
      : rows.length === 0 ? [{ label: '', value: ask.text }] : [];
    for (const block of blocks) {
      const wrap = doc.createElement('div');
      wrap.style.cssText = 'margin:6px 0 0 28px;padding:4px 10px;border-left:3px solid var(--border,#888)';
      if (block.label !== '') {
        const caption = doc.createElement('div');
        caption.style.cssText = 'font-size:.85em;opacity:.75';
        caption.textContent = block.label;
        wrap.appendChild(caption);
      }
      const value = doc.createElement('div');
      value.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere';
      value.textContent = block.value;
      wrap.appendChild(value);
      item.appendChild(wrap);
    }
    list.appendChild(item);
    choices.push({ ask_id: ask.ask_id, box });
  }
  ui.body.appendChild(list);

  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.hidden = true;
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  error.setAttribute(ASK_KIND_ERROR_ATTR, '');
  error.hidden = true;
  ui.body.append(status, error);

  const approve = doc.createElement('button');
  approve.type = 'button';
  approve.setAttribute(ASK_KIND_APPROVE_ATTR, '');
  // Filled, as a card's Approve is: the one thing this selection is for.
  approve.style.cssText = 'border-color:var(--accent);background:var(--accent);color:var(--on-accent);font-weight:600';
  ui.actions.appendChild(approve);

  let approving = false;
  const ticked = (): string[] => choices.filter((choice) => choice.box.checked).map((choice) => choice.ask_id);
  const paint = (): void => {
    const count = ticked().length;
    approve.textContent = count === 0 ? 'Approve' : `Approve ${String(count)}`;
    approve.disabled = approving || count === 0;
    ui.cancel.disabled = approving;
    for (const choice of choices) choice.box.disabled = approving;
    status.textContent = approving ? `Approving ${String(count)}…` : '';
    status.hidden = !approving;
  };
  approve.addEventListener('click', () => {
    if (approve.disabled) return;
    const ask_ids = ticked();
    approving = true;
    error.textContent = '';
    error.hidden = true;
    paint();
    void options.approve(ask_ids).then((result) => {
      ui.close(result);
    }, (failure: unknown) => {
      if (!ui.alive()) return;
      approving = false;
      error.textContent = askKindApprovalErrorWords(failure);
      error.hidden = false;
      paint();
    });
  });
  paint();
  ui.show();
  return ui.result;
};
