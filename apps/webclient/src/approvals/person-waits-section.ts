/** D-410 ruling 16, part 5c-3 — APPROVALS' "WAITING FOR A COLLEAGUE" (spec §3.8): the actions a colleague's yes holds,
 *  a run's step or (ruling 22) a call of the owner's own chat.
 *
 *  Not a decision of the owner's, so not among Pending decisions. Each wait names the check, whom it asked, the action
 *  in words and until when it waits, if it has a time limit, with Remind, Cancel and ⛔ NO APPROVE: the owner answering in
 *  the colleague's place would be the owner's word, not the check. Cancelling refuses the action (it goes on to the gate's
 *  refusal), and an answer that comes later counts for nothing, so it asks once more before it does. Remind emails the ask
 *  again (ruling 22, slice 1c), at most once an hour, unless they wrote back since. A run's wait links to its run; a
 *  chat's, to its chat. */
import type { OwnerCheckPersonRemindOutcome, OwnerCheckPersonWait } from '@recued/contracts';

import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { serializeChatSessionAddress, serializeLogsRunAddress } from '../shell/route.js';

export const PERSON_WAITS_ATTR = 'data-recued-person-waits';
export const PERSON_WAIT_ATTR = 'data-recued-person-wait';
export const PERSON_WAIT_CANCEL_ATTR = 'data-recued-person-wait-cancel';
export const PERSON_WAIT_CONFIRM_ATTR = 'data-recued-person-wait-confirm';
export const PERSON_WAIT_KEEP_ATTR = 'data-recued-person-wait-keep';
export const PERSON_WAITS_NOTE_ATTR = 'data-recued-person-waits-note';
/** A colleague's reply that named no answer (2026-12-05). What they wrote themselves leaves the wait with no time limit
 *  (2026-12-25); an automatic reply (out of office) is only shown. */
export const PERSON_WAIT_UNREAD_ATTR = 'data-recued-person-wait-unread';
/** D-410 ruling 22, slice 1c — Remind, and the link to the chat a call waits in. */
export const PERSON_WAIT_REMIND_ATTR = 'data-recued-person-wait-remind';
export const PERSON_WAIT_CHAT_ATTR = 'data-recued-person-wait-chat';

export interface PersonWaitsCallers {
  list(): Promise<{ waits: OwnerCheckPersonWait[] }>;
  cancel(args: { ask_id: string }): Promise<{ cancelled: boolean }>;
  /** D-410 ruling 22, slice 1c. Absent: no Remind is offered. */
  remind?(args: { ask_id: string }): Promise<OwnerCheckPersonRemindOutcome>;
}

export interface PersonWaitsSection {
  readonly element: HTMLElement;
  refresh(): Promise<void>;
  dispose(): void;
}

export const PERSON_WAITS_STYLES = `
[${PERSON_WAITS_ATTR}] { margin: 24px 0 0; }
[${PERSON_WAITS_ATTR}][hidden] { display: none !important; }
[${PERSON_WAITS_ATTR}] .approvals-person-waits-heading { margin: 0 0 4px; font-size: 16px; font-weight: 600; }
[${PERSON_WAITS_ATTR}] .approvals-person-waits-intro { margin: 0 0 12px; color: var(--muted); }
[${PERSON_WAITS_ATTR}] .approvals-person-wait-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
[${PERSON_WAITS_ATTR}] .approvals-person-wait { min-width: 0; padding: 12px 14px; border: 1px solid var(--border);
  border-radius: var(--wc-radius, 9px); background: var(--surface-subtle); overflow-wrap: anywhere; }
[${PERSON_WAITS_ATTR}] .approvals-person-wait p { margin: 4px 0 0; }
[${PERSON_WAITS_ATTR}] .approvals-person-wait-details { display: grid; grid-template-columns: max-content minmax(0, 1fr);
  gap: 2px 12px; margin: 8px 0 0; }
[${PERSON_WAITS_ATTR}] .approvals-person-wait-details dt { color: var(--muted); }
[${PERSON_WAITS_ATTR}] .approvals-person-wait-details dd { margin: 0; min-width: 0; }
[${PERSON_WAITS_ATTR}] .approvals-person-wait-warning { color: var(--danger, #b42318); }
[${PERSON_WAITS_ATTR}] .approvals-person-wait-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  margin: 10px 0 0; }
[${PERSON_WAITS_ATTR}] [${PERSON_WAITS_NOTE_ATTR}] { margin: 0 0 12px; }
[${PERSON_WAITS_ATTR}] [${PERSON_WAITS_NOTE_ATTR}="warn"] { color: var(--danger, #b42318); }
`;

const when = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** What was read as a colleague's reply, on one line and short, as `: “…”`; nothing when they typed nothing. Shared by
 *  every place that says their reply could not be read. */
export const quotedReply = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line === '') return '';
  return `: “${line.length > 160 ? `${line.slice(0, 159)}…` : line}”`;
};

export const createPersonWaitsSection = (opts: {
  readonly document: Document;
  readonly callers: PersonWaitsCallers;
}): PersonWaitsSection => {
  const doc = opts.document;
  const section = doc.createElement('section');
  section.setAttribute(PERSON_WAITS_ATTR, '');
  section.setAttribute('aria-labelledby', 'recued-person-waits-heading');
  section.hidden = true;
  let waits: readonly OwnerCheckPersonWait[] = [];
  let confirming: string | null = null;
  let note: { readonly text: string; readonly warn: boolean } | null = null;
  const busy = new Set<string>();
  let disposed = false;
  let seq = 0;

  const el = (tag: string, attrs: Record<string, string> = {}, text?: string): HTMLElement => {
    const node = doc.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (attr: string, ask_id: string, label: string, onClick: () => void): HTMLElement => {
    const node = el('button', { type: 'button', class: 'approvals-filter-button', [attr]: ask_id }, label);
    if (busy.has(ask_id)) node.setAttribute('disabled', '');
    else node.addEventListener('click', onClick);
    return node;
  };

  const render = (): void => {
    if (disposed) return;
    // Cleared as the route clears its own nodes.
    while (section.firstChild) section.removeChild(section.firstChild);
    section.hidden = waits.length === 0 && note === null;
    if (section.hidden) return;
    section.appendChild(el('h2', { class: 'approvals-person-waits-heading', id: 'recued-person-waits-heading' },
      'Waiting for a colleague'));
    section.appendChild(el('p', { class: 'approvals-person-waits-intro' },
      'Each action here waits for a colleague\'s yes, asked by email. Only they can answer. You can remind them, or '
      + 'stop waiting, which refuses the action.'));
    if (note !== null) {
      section.appendChild(el('p', { [PERSON_WAITS_NOTE_ATTR]: note.warn ? 'warn' : 'done', role: 'status' }, note.text));
    }
    if (waits.length === 0) return;
    const list = el('ul', { class: 'approvals-person-wait-list' });
    for (const wait of waits) {
      const item = el('li', { class: 'approvals-person-wait', [PERSON_WAIT_ATTR]: wait.ask_id });
      item.appendChild(el('strong', {}, wait.name));
      item.appendChild(el('p', {}, `Asked ${wait.from.join(' or ')} on ${when(wait.asked_at)}. `
        + (wait.wrote_back_at !== undefined ? 'It waits with no time limit, as they wrote back.'
          : `It waits until ${when(wait.expires_at)}; no answer by then refuses the action.`)
        + (wait.reminded_at !== undefined ? ` You reminded them on ${when(wait.reminded_at)}.` : '')));
      if (wait.details.length > 0) {
        const rows = el('dl', { class: 'approvals-person-wait-details' });
        for (const row of wait.details) {
          rows.appendChild(el('dt', {}, row.label));
          rows.appendChild(el('dd', {}, row.value));
        }
        item.appendChild(rows);
      }
      if (wait.delivered.length === 0 && wait.delivery_error !== undefined) {
        item.appendChild(el('p', { class: 'approvals-person-wait-warning' },
          `It could not be emailed yet: ${wait.delivery_error}. Recued tries again each minute.`));
      }
      if (wait.unread_reply !== undefined) {
        item.appendChild(el('p', { class: 'approvals-person-wait-warning', [PERSON_WAIT_UNREAD_ATTR]: wait.ask_id },
          wait.wrote_back_at !== undefined
            ? `${wait.unread_reply.by} wrote back on ${when(wait.unread_reply.at)}${quotedReply(wait.unread_reply.text)}. `
              + 'Only Approve or Do not approve counts as their answer. If they asked you something, answer them yourself, then '
              + 'remind them.'
            : `The reply from ${wait.unread_reply.by} on ${when(wait.unread_reply.at)} could not be read as an answer`
              + `${quotedReply(wait.unread_reply.text)}. They can reply again with just Approve or Do not approve.`));
      }
      if (confirming === wait.ask_id) {
        item.appendChild(el('p', { class: 'approvals-person-wait-warning' },
          'Cancel the wait? The action does not run, and an answer that comes later does not count.'));
      }
      const actions = el('div', { class: 'approvals-person-wait-actions' });
      // D-410 ruling 22 — a call of the owner's chat has no run to look at: its chat, when the app opens it.
      if (wait.conversation === undefined) {
        actions.appendChild(el('a', { href: serializeLogsRunAddress({ runId: wait.run_id }) }, 'Look at the run'));
      } else if (wait.conversation.session_id !== undefined) {
        actions.appendChild(el('a', { href: serializeChatSessionAddress({ sessionId: wait.conversation.session_id }),
          [PERSON_WAIT_CHAT_ATTR]: wait.ask_id }, 'Open the chat'));
      } else {
        actions.appendChild(el('span', {}, 'From one of your conversations'));
      }
      // D-410 ruling 22, slice 1c — once it reached them: the sweep keeps trying what has not.
      if (opts.callers.remind !== undefined && wait.delivered.length > 0 && confirming !== wait.ask_id) {
        actions.appendChild(button(PERSON_WAIT_REMIND_ATTR, wait.ask_id, 'Remind', () => { void remind(wait.ask_id); }));
      }
      if (confirming === wait.ask_id) {
        actions.appendChild(button(PERSON_WAIT_CONFIRM_ATTR, wait.ask_id, 'Cancel the wait', () => { void cancel(wait.ask_id); }));
        actions.appendChild(button(PERSON_WAIT_KEEP_ATTR, wait.ask_id, 'Keep waiting', () => { confirming = null; render(); }));
      } else {
        actions.appendChild(button(PERSON_WAIT_CANCEL_ATTR, wait.ask_id, 'Cancel', () => {
          confirming = wait.ask_id;
          note = null;
          render();
        }));
      }
      item.appendChild(actions);
      list.appendChild(item);
    }
    section.appendChild(list);
  };

  const refresh = async (): Promise<void> => {
    const mine = ++seq;
    try {
      const { waits: next } = await opts.callers.list();
      if (disposed || mine !== seq) return;
      waits = next;
      if (confirming !== null && !next.some((wait) => wait.ask_id === confirming)) confirming = null;
    } catch (err) {
      if (disposed || mine !== seq) return;
      // A server older than colleague waits (26.11.29 had none) cannot hold one: nothing waits, and the section stays
      // hidden. It said "could not be loaded: This needs a newer Recued server" on every visit to Approvals, about a
      // check no such server can ask.
      if (classifyRpcError(err).code === 'unknown_method') {
        waits = [];
        confirming = null;
        note = null;
      } else {
        note = { text: `What waits for a colleague could not be loaded: ${humanizeRpcError(err)}`, warn: true };
      }
    }
    render();
  };

  // D-410 ruling 22, slice 1c — the ask again, by email; never an answer of theirs.
  const remind = async (ask_id: string): Promise<void> => {
    if (opts.callers.remind === undefined) return;
    busy.add(ask_id);
    render();
    try {
      const outcome = await opts.callers.remind({ ask_id });
      note = outcome.reminded
        ? { text: `Reminded them by email${outcome.failed !== undefined ? `, though one could not be: ${outcome.failed}` : ''}.`,
          warn: outcome.failed !== undefined }
        : outcome.why === 'too_soon' ? { text: `You can remind them again from ${when(outcome.next_at)}.`, warn: false }
          : outcome.why === 'not_emailed' ? { text: 'It has not reached them yet: Recued tries again each minute.', warn: false }
            : outcome.why === 'not_sent' ? { text: `The reminder could not be emailed: ${outcome.failed}`, warn: true }
              : { text: 'It no longer waited: they answered, or its time ran out.', warn: false };
    } catch (err) {
      note = { text: `They could not be reminded: ${humanizeRpcError(err)}`, warn: true };
    } finally {
      busy.delete(ask_id);
    }
    await refresh();
  };

  const cancel = async (ask_id: string): Promise<void> => {
    busy.add(ask_id);
    render();
    try {
      const { cancelled } = await opts.callers.cancel({ ask_id });
      note = cancelled ? { text: 'You stopped waiting: the action did not run.', warn: false }
        : { text: 'It no longer waited: they answered, or its time ran out.', warn: false };
      confirming = null;
    } catch (err) {
      note = { text: `The wait could not be cancelled: ${humanizeRpcError(err)}`, warn: true };
    } finally {
      busy.delete(ask_id);
    }
    await refresh();
  };

  void refresh();
  return { element: section, refresh, dispose: () => { disposed = true; } };
};
