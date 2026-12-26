/** D-348 §8.8 slice 4c — path 2's suggestion, on the email it was made for (B2): the recipe an automation would run,
 *  made from the owner's last three handlings and run on this email, its one change held for one approval. The card
 *  shows what stays as it was each time (the settings) and what the AI wrote for this email, and takes A5's answers:
 *  Do it; Edit, which is Do it with the owner's words in place of the AI's (the field is the edit); Not this one;
 *  Never for this kind.
 *
 *  The server makes a suggestion when the email's fact arrives (`backend/server/src/arrival-suggestions.ts`). The card
 *  reads the email's suggestions when the reader opens it and again when the window regains focus
 *  (`automation.arrival_suggestions.list`, answered only for the owner's paired webclient); a server without the
 *  methods shows nothing. The held change waits with the approvals too, where its ask names the suggestion and links
 *  here (`createArrivalSuggestionAsks`); an answer there counts the same.
 *
 *  Slice 4d: Make it an automation, on the card from the first suggestion and offered once three in a row were approved
 *  as prepared (A4): the server saves what was suggested as the owner's recipe and arms a trigger on these emails,
 *  switched off, with a rehearsal of past emails; the card then links to that rehearsal, where the owner reviews it and
 *  switches it on. No more are suggested for these emails.
 *
 *  The reader paints from HTML, so the card is a node of its own, kept across paints: `capture` before a paint notes
 *  the control that has focus and its caret, `place` after it puts the card into the reader's slot and gives the focus
 *  back. The owner's words in a field survive every repaint.
 *
 *  ⛔ A suggestion's words carry an email's values (the issuer's name, what the AI wrote): each is set as text, never
 *  as markup. */

import {
  ARRIVAL_SUGGESTION_ACCEPTED_FOR_OFFER,
  ARRIVAL_SUGGESTION_ANSWERS,
  type ArrivalSuggestion,
  type ArrivalSuggestionAnswer,
  type ArrivalSuggestionAutomated,
  type ArrivalSuggestionStatus,
  type MailFactEmailRef,
} from '@recued/contracts';

import { runReviewHref } from '../logs/run-review.js';
import { arrivalOfferRehearsalHref } from './arrival-offers.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { serializeSourceRecordAddress } from '../shell/route.js';

/** The reader's place for the card, in its HTML. */
export const ARRIVAL_SUGGESTIONS_SLOT_ATTR = 'data-arrival-suggestions-slot';
/** The cards' host, put into the slot after each paint. */
export const ARRIVAL_SUGGESTIONS_ATTR = 'data-arrival-suggestions';
/** On each card: its suggestion's id. */
export const ARRIVAL_SUGGESTION_ATTR = 'data-arrival-suggestion';
/** On each answer's button: `do_it`, `not_this_one`, `never`. */
export const ARRIVAL_SUGGESTION_ACTION_ATTR = 'data-arrival-suggestion-action';
/** On each field the owner can change: the key of what the AI wrote in it. */
export const ARRIVAL_SUGGESTION_WRITTEN_ATTR = 'data-arrival-suggestion-written';
/** Approvals: on the line an ask of a suggestion's held change gets, its suggestion's id. */
export const ARRIVAL_SUGGESTION_ASK_ATTR = 'data-arrival-suggestion-ask';

/** The reader's slot, in its HTML. */
export const ARRIVAL_SUGGESTIONS_SLOT = `<div ${ARRIVAL_SUGGESTIONS_SLOT_ATTR}></div>`;

/** Read again on focus at most this often. */
export const ARRIVAL_SUGGESTIONS_FOCUS_REFRESH_MS = 30_000;

export interface ArrivalSuggestionCallers {
  list(input: { email?: MailFactEmailRef }): Promise<{ suggestions: readonly ArrivalSuggestion[] }>;
  answer(input: { suggestion_id: string; answer: ArrivalSuggestionAnswer; written?: Record<string, string> }):
    Promise<{ suggestion_id: string; status: ArrivalSuggestionStatus }>;
  /** Slice 4d — Make it an automation. */
  automate(input: { suggestion_id: string; request_id: string }): Promise<ArrivalSuggestionAutomated>;
}

/** What became of a suggestion, as its card says once it is answered. Never for this kind is said apart: it ends
 *  every suggestion of the kind, and the server reads it as a no like any other. */
export const arrivalSuggestionOutcomeText = (status: ArrivalSuggestionStatus, answer?: ArrivalSuggestionAnswer): string => {
  if (answer === 'never') return 'Nothing was done, and Recued won’t suggest this again for these emails.';
  switch (status) {
    case 'waiting': return 'It waits for your answer.';
    case 'accepted': return 'You approved it as prepared.';
    case 'edited': return 'You approved it with your change.';
    case 'declined': return 'You said no, so nothing was done.';
    case 'lapsed': return 'It waited too long, so nothing was done.';
    case 'failed': return 'You approved it, but it did not finish.';
  }
};

/** The owner's words in place of the AI's: each field the owner changed, as typed. A field put back as it was is no
 *  change; a blank one is never sent (the server refuses it), it is the first returned as `blank`. */
export const arrivalSuggestionChangesOf = (
  suggestion: Pick<ArrivalSuggestion, 'written'>,
  typed: (key: string) => string | undefined,
): { readonly written: Record<string, string>; readonly blank?: string } => {
  const written: Record<string, string> = {};
  let blank: string | undefined;
  for (const setting of suggestion.written) {
    if (setting.editable !== true) continue;
    const value = typed(setting.key);
    if (value === undefined) continue;
    if (value.trim() === '') blank ??= setting.label;
    else if (value.trim() !== setting.text.trim()) written[setting.key] = value;
  }
  return { written, ...(blank !== undefined ? { blank } : {}) };
};

type Outcome =
  | { readonly kind: 'busy'; readonly answer: ArrivalSuggestionAnswer }
  | { readonly kind: 'answered'; readonly answer: ArrivalSuggestionAnswer; readonly status: ArrivalSuggestionStatus;
    /** The owner's words it went with, in place of the AI's. */
    readonly written?: Readonly<Record<string, string>> }
  | { readonly kind: 'failed'; readonly answer: ArrivalSuggestionAnswer; readonly message: string };

/** Make it an automation, as pressed on a card. */
type Automating =
  | { readonly kind: 'busy' }
  | { readonly kind: 'made'; readonly made: ArrivalSuggestionAutomated }
  | { readonly kind: 'failed'; readonly message: string };

/** The card's Make it an automation, and the link to the automation once it is made. */
const AUTOMATE = 'automate';
const AUTOMATION_LINK = 'automation';
/** The part of a card about its automation. */
export const ARRIVAL_SUGGESTION_AUTOMATION_ATTR = 'data-arrival-suggestion-automation';

/** What the card says once the automation is made: from the press, with its rehearsal, or from the server. */
export const arrivalSuggestionAutomationText = (made?: ArrivalSuggestionAutomated): string => {
  if (made === undefined) return 'These emails have an automation now: rehearse it and switch it on from its page.';
  const lead = 'Made an automation, switched off: no more are suggested for these emails.';
  return made.rehearsal.saved
    ? `${lead} Its rehearsal holds ${made.rehearsal.cases} of your past email${made.rehearsal.cases === 1 ? '' : 's'}: `
      + 'see what it would have done with each, then switch it on there.'
    : `${lead} ${made.rehearsal.reason}`;
};

/** A4's offer, once three in a row were approved as prepared. */
export const ARRIVAL_SUGGESTION_OFFER = `You approved the last ${ARRIVAL_SUGGESTION_ACCEPTED_FOR_OFFER} as prepared. Make it an `
  + 'automation: it starts switched off, and you see what it would have done with your past emails before you switch it on.';

const newRequestId = (doc: Document): string =>
  doc.defaultView?.crypto?.randomUUID?.() ?? `suggestion-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** A control of a card that had focus: an answer's button, a field (`written:<key>`), or the card itself (null). */
interface Focus {
  readonly suggestion_id: string;
  readonly control: string | null;
  readonly selection?: { readonly start: number; readonly end: number; readonly direction: 'forward' | 'backward' | 'none';
    readonly scrollTop: number };
}

const ANSWER_LABELS: Record<ArrivalSuggestionAnswer, { readonly label: string; readonly busy: string }> = {
  do_it: { label: 'Do it', busy: 'Doing it…' },
  not_this_one: { label: 'Not this one', busy: 'Saving…' },
  never: { label: 'Never for this kind', busy: 'Saving…' },
};
const DO_IT_CHANGED = 'Do it with your change';

const isAnswer = (value: string | null | undefined): value is ArrivalSuggestionAnswer =>
  (ARRIVAL_SUGGESTION_ANSWERS as readonly string[]).includes(value ?? '');

const sameEmail = (a: MailFactEmailRef, b: MailFactEmailRef): boolean => a.slug === b.slug && a.record_id === b.record_id;

export interface EmailArrivalSuggestions {
  /** Before the reader paints: the card's control that has focus, and its caret. */
  capture(active: Element | null | undefined): void;
  /** After the reader paints, with the email it shows (null: none, or one the owner sent): the cards into the reader's
   *  slot, with the focus they had. A new email's suggestions are read. */
  place(root: ParentNode, email: MailFactEmailRef | null): void;
  dispose(): void;
}

export const createEmailArrivalSuggestions = (doc: Document, callers: ArrivalSuggestionCallers): EmailArrivalSuggestions => {
  const host = doc.createElement('div');
  host.className = 'arrival-suggestions';
  host.setAttribute(ARRIVAL_SUGGESTIONS_ATTR, '');
  host.hidden = true;
  let email: MailFactEmailRef | null = null;
  let emailKey = '';
  let suggestions: readonly ArrivalSuggestion[] = [];
  let shownJson = '';
  const outcomes = new Map<string, Outcome>();
  const automating = new Map<string, Automating>();
  /** One request id per suggestion's press, kept for a press again after a failure (the server makes it once). */
  const requestIds = new Map<string, string>();
  /** The owner's words in each field, by suggestion and key, kept while a card is drawn again. */
  const typed = new Map<string, string>();
  const cards = new Map<string, HTMLElement>();
  let captured: Focus | undefined;
  let unavailable = false;
  let disposed = false;
  let loading: Promise<void> | undefined;
  let lastAttempt = 0;

  const typedKey = (suggestion_id: string, key: string): string => JSON.stringify([suggestion_id, key]);
  const changesOf = (suggestion: ArrivalSuggestion) =>
    arrivalSuggestionChangesOf(suggestion, (key) => typed.get(typedKey(suggestion.suggestion_id, key)));

  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className !== '') node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const leadOf = (suggestion: ArrivalSuggestion): string => {
    const editable = suggestion.written.filter((setting) => setting.editable === true);
    if (editable.length === 0) return 'Nothing is done until you choose.';
    return `Nothing is done until you choose. You can change ${editable.length === 1
      ? `the ${editable[0]!.label.toLowerCase()}` : 'what it wrote'} first.`;
  };

  const card = (suggestion: ArrivalSuggestion): HTMLElement => {
    const { suggestion_id } = suggestion;
    const outcome = outcomes.get(suggestion_id);
    const status = outcome?.kind === 'answered' ? outcome.status : suggestion.status;
    const open = status === 'waiting';
    const busy = outcome?.kind === 'busy' ? outcome.answer : undefined;
    const node = element('section', 'arrival-suggestion');
    node.setAttribute(ARRIVAL_SUGGESTION_ATTR, suggestion_id);
    node.setAttribute('aria-label', `Suggestion: ${suggestion.recipe_name}`);
    cards.set(suggestion_id, node);
    node.append(
      element('p', 'arrival-suggestion-text', suggestion.text),
      element('p', 'arrival-suggestion-name', suggestion.recipe_name),
    );
    if (suggestion.settings.length > 0) {
      const list = element('ul', 'arrival-suggestion-settings');
      for (const setting of suggestion.settings) list.append(element('li', '', `${setting.label}: ${setting.value}`));
      node.append(list);
    }
    for (const setting of suggestion.written) {
      const editable = open && setting.editable === true;
      const box = element(editable ? 'label' : 'div', 'arrival-suggestion-field');
      box.append(element('span', 'arrival-suggestion-label', setting.label));
      if (editable) {
        const field = element('textarea', '');
        field.setAttribute(ARRIVAL_SUGGESTION_WRITTEN_ATTR, setting.key);
        field.value = typed.get(typedKey(suggestion_id, setting.key)) ?? setting.text;
        field.rows = Math.min(8, Math.max(2, field.value.split('\n').length));
        field.disabled = busy !== undefined;
        box.append(field);
      } else {
        const sent = outcome?.kind === 'answered' ? outcome.written?.[setting.key] : undefined;
        box.append(element('p', 'arrival-suggestion-written', sent ?? setting.text));
      }
      node.append(box);
    }
    if (!open) {
      const line = element('p', 'arrival-suggestion-status',
        arrivalSuggestionOutcomeText(status, outcome?.kind === 'answered' ? outcome.answer
          : suggestion.never === true && status === 'declined' ? 'never' : undefined));
      line.setAttribute('role', 'status');
      node.append(line);
      const href = status === 'failed' ? runReviewHref(suggestion.run_id) : null;
      if (href !== null) node.append(Object.assign(element('a', 'arrival-suggestion-link', 'See what happened'), { href }));
      const automation = automationOf(suggestion, outcome, false);
      if (automation !== null) node.append(automation);
      return node;
    }
    node.append(element('p', 'arrival-suggestion-lead', leadOf(suggestion)));
    const changed = Object.keys(changesOf(suggestion).written).length > 0;
    const actions = element('div', 'arrival-suggestion-actions');
    for (const answer of ARRIVAL_SUGGESTION_ANSWERS) {
      const words = ANSWER_LABELS[answer];
      const button = element('button', answer === 'do_it' ? 'primary' : '',
        busy === answer ? words.busy : answer === 'do_it' && changed ? DO_IT_CHANGED : words.label);
      button.type = 'button';
      button.setAttribute(ARRIVAL_SUGGESTION_ACTION_ATTR, answer);
      button.disabled = busy !== undefined;
      actions.append(button);
    }
    node.append(actions);
    if (outcome?.kind === 'failed') {
      const line = element('p', 'arrival-suggestion-error', outcome.message);
      line.setAttribute('role', 'alert');
      node.append(line);
    }
    const automation = automationOf(suggestion, outcome, true);
    if (automation !== null) node.append(automation);
    return node;
  };

  /** Make it an automation (A4): there from the first, offered once three in a row were approved as prepared; once
   *  made, what was made and its link. None for a kind the owner said never to. */
  const automationOf = (suggestion: ArrivalSuggestion, outcome: Outcome | undefined, open: boolean): HTMLElement | null => {
    const pressed = automating.get(suggestion.suggestion_id);
    const section = element('div', 'arrival-suggestion-automation');
    section.setAttribute(ARRIVAL_SUGGESTION_AUTOMATION_ATTR, '');
    const made = pressed?.kind === 'made' ? pressed.made : undefined;
    const trigger_id = made?.trigger_id ?? suggestion.automation?.trigger_id;
    if (trigger_id !== undefined) {
      const line = element('p', 'arrival-suggestion-status', arrivalSuggestionAutomationText(made));
      line.setAttribute('role', 'status');
      const link = element('a', 'arrival-suggestion-link', made === undefined || !made.rehearsal.saved ? 'Open it' : 'Rehearse it');
      link.href = arrivalOfferRehearsalHref(trigger_id);
      link.setAttribute(ARRIVAL_SUGGESTION_ACTION_ATTR, AUTOMATION_LINK);
      section.append(line, link);
      return section;
    }
    const never = suggestion.never === true || (outcome?.kind === 'answered' && outcome.answer === 'never');
    if (never) return null;
    // Approved as prepared just now: one more in the row; changed or refused: the row starts again (A4).
    const inARow = outcome?.kind === 'answered' && suggestion.status === 'waiting'
      ? (outcome.status === 'accepted' ? suggestion.accepted_in_a_row + 1
        : outcome.status === 'edited' || outcome.status === 'declined' ? 0 : suggestion.accepted_in_a_row)
      : suggestion.accepted_in_a_row;
    const offered = inARow >= ARRIVAL_SUGGESTION_ACCEPTED_FOR_OFFER;
    if (offered) section.append(element('p', 'arrival-suggestion-lead', ARRIVAL_SUGGESTION_OFFER));
    const busy = pressed?.kind === 'busy';
    // The offer leads once answered; while the card waits, Do it does.
    const button = element('button', offered && !open ? 'primary' : '', busy ? 'Making it…' : 'Make it an automation');
    button.type = 'button';
    button.setAttribute(ARRIVAL_SUGGESTION_ACTION_ATTR, AUTOMATE);
    button.disabled = busy;
    const actions = element('div', 'arrival-suggestion-actions');
    actions.append(button);
    section.append(actions);
    if (pressed?.kind === 'failed') {
      const line = element('p', 'arrival-suggestion-error', pressed.message);
      line.setAttribute('role', 'alert');
      section.append(line);
    }
    return section;
  };

  const focusOf = (active: Element | null | undefined): Focus | undefined => {
    if (!active || !host.contains(active)) return undefined;
    const suggestion_id = active.closest?.(`[${ARRIVAL_SUGGESTION_ATTR}]`)?.getAttribute(ARRIVAL_SUGGESTION_ATTR);
    if (!suggestion_id) return undefined;
    const action = active.getAttribute(ARRIVAL_SUGGESTION_ACTION_ATTR);
    const written = active.getAttribute(ARRIVAL_SUGGESTION_WRITTEN_ATTR);
    if (written === null) return { suggestion_id, control: action };
    const field = active as HTMLTextAreaElement;
    return {
      suggestion_id, control: `written:${written}`,
      selection: { start: field.selectionStart ?? 0, end: field.selectionEnd ?? 0,
        direction: field.selectionDirection ?? 'none', scrollTop: field.scrollTop ?? 0 },
    };
  };

  /** Focus back where it was, on the card drawn last: the same control when it is there and enabled, else where its
   *  outcome reads, else the card itself (an answer in progress disables every control). Nothing moves when the
   *  owner is on anything but these cards. */
  const restore = (want: Focus | undefined): void => {
    if (want === undefined || disposed || !host.isConnected) return;
    const active = doc.activeElement;
    if (active !== null && active !== doc.body && !host.contains(active)) return;
    const node = cards.get(want.suggestion_id);
    if (!node?.isConnected) return;
    const controls = Array.from(node.querySelectorAll<HTMLElement>(
      `[${ARRIVAL_SUGGESTION_ACTION_ATTR}], [${ARRIVAL_SUGGESTION_WRITTEN_ATTR}]`));
    let target: HTMLElement | null = want.control === null ? null : controls.find((control) =>
      (control.getAttribute(ARRIVAL_SUGGESTION_ACTION_ATTR) ?? `written:${control.getAttribute(ARRIVAL_SUGGESTION_WRITTEN_ATTR)}`)
        === want.control && !(control as HTMLButtonElement).disabled) ?? null;
    if (target === null) {
      // Make it an automation pressed: where its outcome reads (its link, else its line), else its part of the card.
      const section = want.control === AUTOMATE || want.control === AUTOMATION_LINK
        ? node.querySelector<HTMLElement>(`[${ARRIVAL_SUGGESTION_AUTOMATION_ATTR}]`) : null;
      target = section?.querySelector<HTMLElement>(`[${ARRIVAL_SUGGESTION_ACTION_ATTR}="${AUTOMATION_LINK}"]`) ?? null;
      if (target === null) {
        target = section?.querySelector<HTMLElement>('[role="status"], [role="alert"]') ?? section
          ?? node.querySelector<HTMLElement>('[role="status"], [role="alert"]') ?? node;
        target.tabIndex = -1;
      }
    }
    target.focus?.({ preventScroll: true });
    if (want.selection !== undefined && target.hasAttribute?.(ARRIVAL_SUGGESTION_WRITTEN_ATTR)) {
      const field = target as HTMLTextAreaElement;
      field.setSelectionRange?.(want.selection.start, want.selection.end, want.selection.direction);
      field.scrollTop = want.selection.scrollTop;
    }
  };

  const fill = (): void => {
    const want = focusOf(doc.activeElement);
    cards.clear();
    host.hidden = suggestions.length === 0;
    host.replaceChildren(...suggestions.map(card));
    restore(want);
  };

  /** After an answer, its card alone, in place. */
  const redraw = (suggestion_id: string, want: Focus | undefined): void => {
    if (disposed) return;
    const old = cards.get(suggestion_id);
    const suggestion = suggestions.find((entry) => entry.suggestion_id === suggestion_id);
    if (old === undefined || suggestion === undefined) return;
    old.replaceWith(card(suggestion));
    restore(want);
  };

  const read = (): Promise<void> => {
    if (unavailable || disposed || email === null) return Promise.resolve();
    if (loading !== undefined) return loading;
    const asked = emailKey;
    const ref = email;
    lastAttempt = Date.now();
    // Started inside a `then`, so a call that throws lands in the `catch`: the reader's paint never meets a rejection.
    const attempt: Promise<void> = Promise.resolve()
      .then(() => callers.list({ email: ref }))
      .then((reply) => {
        if (asked !== emailKey || disposed) return;
        const next = (Array.isArray(reply?.suggestions) ? reply.suggestions : [])
          .filter((suggestion) => sameEmail(suggestion.email, ref));
        // An error shown on a card is about the read before this one.
        for (const [suggestion_id, outcome] of outcomes) if (outcome.kind === 'failed') outcomes.delete(suggestion_id);
        for (const [suggestion_id, pressed] of automating) if (pressed.kind === 'failed') automating.delete(suggestion_id);
        const json = JSON.stringify(next);
        if (json === shownJson) return;
        shownJson = json;
        suggestions = next;
        fill();
      })
      .catch((error: unknown) => {
        // A server from before suggestions: nothing to show, nothing to ask again. Anything else waits for a later read.
        if (classifyRpcError(error).code === 'unknown_method') unavailable = true;
      })
      .finally(() => { if (loading === attempt) loading = undefined; });
    loading = attempt;
    return attempt;
  };

  const act = async (suggestion_id: string, answer: ArrivalSuggestionAnswer): Promise<void> => {
    const suggestion = suggestions.find((entry) => entry.suggestion_id === suggestion_id);
    if (suggestion === undefined || outcomes.get(suggestion_id)?.kind === 'busy') return;
    const want = focusOf(doc.activeElement);
    let written: Record<string, string> | undefined;
    if (answer === 'do_it') {
      const changes = changesOf(suggestion);
      if (changes.blank !== undefined) {
        outcomes.set(suggestion_id, { kind: 'failed', answer,
          message: `Write the ${changes.blank.toLowerCase()}, or choose Not this one.` });
        redraw(suggestion_id, want);
        return;
      }
      if (Object.keys(changes.written).length > 0) written = changes.written;
    }
    outcomes.set(suggestion_id, { kind: 'busy', answer });
    redraw(suggestion_id, want);
    let stale = false;
    try {
      const reply = await callers.answer({ suggestion_id, answer, ...(written !== undefined ? { written } : {}) });
      outcomes.set(suggestion_id, { kind: 'answered', answer, status: reply.status,
        ...(written !== undefined ? { written } : {}) });
    } catch (error) {
      const classified = classifyRpcError(error);
      outcomes.set(suggestion_id, { kind: 'failed', answer, message: classified.copy });
      // Answered elsewhere (with the approvals, or on another device): read what became of it.
      stale = classified.code === 'conflict' || classified.code === 'not_found';
    }
    if (disposed) return;
    redraw(suggestion_id, want);
    if (stale) {
      shownJson = '';
      await read();
    }
  };

  const automate = async (suggestion_id: string): Promise<void> => {
    const suggestion = suggestions.find((entry) => entry.suggestion_id === suggestion_id);
    if (suggestion === undefined || automating.get(suggestion_id)?.kind === 'busy') return;
    const want = focusOf(doc.activeElement);
    const request_id = requestIds.get(suggestion_id) ?? newRequestId(doc);
    requestIds.set(suggestion_id, request_id);
    automating.set(suggestion_id, { kind: 'busy' });
    redraw(suggestion_id, want);
    let reread = false;
    try {
      automating.set(suggestion_id, { kind: 'made', made: await callers.automate({ suggestion_id, request_id }) });
      // Every card of these emails says so now.
      reread = true;
    } catch (error) {
      const classified = classifyRpcError(error);
      automating.set(suggestion_id, { kind: 'failed', message: classified.copy });
      // Said never to, or made elsewhere: read what became of it.
      reread = classified.code === 'conflict' || classified.code === 'not_found';
    }
    if (disposed) return;
    redraw(suggestion_id, want);
    if (reread) {
      shownJson = '';
      await read();
    }
  };

  host.addEventListener('click', (event) => {
    const target = (event.target as Element | null)?.closest?.<HTMLElement>(`[${ARRIVAL_SUGGESTION_ACTION_ATTR}]`);
    const action = target?.getAttribute(ARRIVAL_SUGGESTION_ACTION_ATTR);
    if (!target || (target as HTMLButtonElement).disabled) return;
    const suggestion_id = target.closest?.(`[${ARRIVAL_SUGGESTION_ATTR}]`)?.getAttribute(ARRIVAL_SUGGESTION_ATTR);
    if (!suggestion_id) return;
    if (action === AUTOMATE) {
      // WebKit can leave focus on the mail reader after a pointer click.
      // Capture the button before the busy state replaces it. If the owner
      // moves elsewhere during the save, restore leaves that focus alone.
      target.focus({ preventScroll: true });
      void automate(suggestion_id);
    } else if (isAnswer(action)) void act(suggestion_id, action);
  });

  host.addEventListener('input', (event) => {
    const field = event.target as HTMLTextAreaElement | null;
    const key = field?.getAttribute?.(ARRIVAL_SUGGESTION_WRITTEN_ATTR);
    const node = field?.closest?.<HTMLElement>(`[${ARRIVAL_SUGGESTION_ATTR}]`);
    const suggestion_id = node?.getAttribute(ARRIVAL_SUGGESTION_ATTR);
    if (!field || key === null || key === undefined || !node || !suggestion_id) return;
    typed.set(typedKey(suggestion_id, key), field.value);
    const suggestion = suggestions.find((entry) => entry.suggestion_id === suggestion_id);
    const doIt = node.querySelector<HTMLButtonElement>(`[${ARRIVAL_SUGGESTION_ACTION_ATTR}="do_it"]`);
    if (suggestion === undefined || doIt === null || doIt.disabled) return;
    doIt.textContent = Object.keys(changesOf(suggestion).written).length > 0 ? DO_IT_CHANGED : ANSWER_LABELS.do_it.label;
  });

  const onWindowFocus = (): void => {
    if (disposed || unavailable || email === null || loading !== undefined || !host.isConnected) return;
    if (Date.now() - lastAttempt < ARRIVAL_SUGGESTIONS_FOCUS_REFRESH_MS) return;
    void read();
  };
  doc.defaultView?.addEventListener?.('focus', onWindowFocus);

  return {
    capture(active) {
      captured = focusOf(active);
    },
    place(root, next) {
      if (disposed) return;
      const key = next === null ? '' : JSON.stringify([next.slug, next.record_id]);
      if (key !== emailKey) {
        emailKey = key;
        email = next;
        // A read still going for the last email must not stand for this one's.
        loading = undefined;
        suggestions = [];
        shownJson = '';
        outcomes.clear();
        automating.clear();
        requestIds.clear();
        typed.clear();
        cards.clear();
        captured = undefined;
        host.replaceChildren();
        host.hidden = true;
        if (next !== null) void read();
      }
      const slot = root.querySelector?.(`[${ARRIVAL_SUGGESTIONS_SLOT_ATTR}]`);
      if (slot && slot !== host) slot.replaceWith(host);
      const want = captured;
      captured = undefined;
      restore(want);
    },
    dispose() {
      disposed = true;
      doc.defaultView?.removeEventListener?.('focus', onWindowFocus);
    },
  };
};

/** Approvals: which of the pending asks are a suggestion's held change. Read when the asks waiting change; `onChange`
 *  when what it knows changed. A server without the methods marks none. */
export const createArrivalSuggestionAsks = (
  callers: Pick<ArrivalSuggestionCallers, 'list'>,
  onChange: () => void,
): { asks(ask_ids: readonly string[]): void; of(ask_id: string): ArrivalSuggestion | undefined; dispose(): void } => {
  let byAsk = new Map<string, ArrivalSuggestion>();
  let readFor = '';
  let generation = 0;
  let unavailable = false;
  let disposed = false;
  return {
    asks(ask_ids) {
      if (unavailable || disposed) return;
      const key = [...ask_ids].sort().join('\n');
      if (key === readFor) return;
      readFor = key;
      const mine = ++generation;
      if (ask_ids.length === 0) {
        if (byAsk.size > 0) { byAsk = new Map(); onChange(); }
        return;
      }
      void Promise.resolve()
        .then(() => callers.list({}))
        .then((reply) => {
          if (disposed || mine !== generation) return;
          const next = new Map<string, ArrivalSuggestion>();
          for (const suggestion of Array.isArray(reply?.suggestions) ? reply.suggestions : []) {
            if (suggestion.status === 'waiting' && typeof suggestion.ask_id === 'string') next.set(suggestion.ask_id, suggestion);
          }
          const changed = next.size !== byAsk.size
            || [...next].some(([ask_id, suggestion]) => byAsk.get(ask_id)?.suggestion_id !== suggestion.suggestion_id);
          byAsk = next;
          if (changed) onChange();
        })
        .catch((error: unknown) => {
          if (classifyRpcError(error).code === 'unknown_method') unavailable = true;
          // Read again when the asks next change.
          else if (mine === generation) readFor = '';
        });
    },
    of: (ask_id) => byAsk.get(ask_id),
    dispose() { disposed = true; },
  };
};

/** Approvals: the line an ask of a suggestion's held change gets, naming the suggestion and linking to its email,
 *  where its card takes every answer. */
export const renderArrivalSuggestionAskLine = (doc: Document, suggestion: ArrivalSuggestion): HTMLElement => {
  const line = doc.createElement('p');
  line.className = 'arrival-suggestion-ask';
  line.setAttribute(ARRIVAL_SUGGESTION_ASK_ATTR, suggestion.suggestion_id);
  const link = doc.createElement('a');
  link.href = serializeSourceRecordAddress({ tab: 'mail', collectionSlug: suggestion.email.slug,
    recordId: suggestion.email.record_id });
  link.textContent = 'Open the email';
  line.append(`${suggestion.text} `, link, ' to change what it wrote, or to stop suggestions like it.');
  return line;
};

export const ARRIVAL_SUGGESTIONS_STYLES = `
.arrival-suggestions { display: grid; gap: 8px; min-width: 0; margin: 0 0 12px; }
.arrival-suggestions[hidden] { display: none; }
.arrival-suggestion { display: grid; gap: 6px; min-width: 0; padding: 10px 12px; border: 1px solid var(--border);
  border-radius: 0.5rem; background: var(--surface-sunk); color: var(--fg); }
.arrival-suggestion:focus-visible, .arrival-suggestion :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.arrival-suggestion p { margin: 0; overflow-wrap: anywhere; }
.arrival-suggestion-text, .arrival-suggestion-lead { font-size: 12px; color: var(--muted); }
.arrival-suggestion-name { font-weight: 600; }
.arrival-suggestion ul { display: grid; gap: 2px; margin: 0; padding-left: 18px; font-size: 13px; overflow-wrap: anywhere; }
.arrival-suggestion-field { display: grid; gap: 4px; min-width: 0; }
.arrival-suggestion-label { font-size: 12px; font-weight: 600; }
.arrival-suggestion textarea { box-sizing: border-box; width: 100%; min-width: 0; resize: vertical; font: inherit;
  color: inherit; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; }
.arrival-suggestion textarea:disabled { opacity: .65; }
.arrival-suggestion-written { white-space: pre-wrap; padding: 8px 10px; border-radius: 8px; background: var(--surface); }
.arrival-suggestion-actions { display: flex; flex-wrap: wrap; gap: 8px; }
/* The look of the offers' and private checks' controls, the other cards the app shows the same way. */
.arrival-suggestion button { background: var(--surface); font: inherit; color: inherit; border: 1px solid var(--border);
  padding: 8px 12px; min-height: 42px; border-radius: 9px; cursor: pointer; font-weight: 550; white-space: normal; }
.arrival-suggestion button:disabled { cursor: wait; opacity: .65; }
.arrival-suggestion :is(button:hover:not(:disabled), button.primary) {
  background: color-mix(in srgb, var(--accent) 11%, var(--surface)); border-color: var(--accent); }
.arrival-suggestion-error { font-size: 13px; color: var(--danger); }
.arrival-suggestion-link { justify-self: start; font-weight: 600; overflow-wrap: anywhere; }
.arrival-suggestion-automation { display: grid; gap: 6px; min-width: 0; padding-top: 8px; border-top: 1px solid var(--border); }
`;

/** Approvals: the line on a suggestion's ask. */
export const ARRIVAL_SUGGESTION_ASK_STYLES = `
.arrival-suggestion-ask { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
`;
