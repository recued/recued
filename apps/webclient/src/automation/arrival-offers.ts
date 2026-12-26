/** D-348 §8 slice 2 (2d) — path 1's offers, where the owner sees them: under the answer of the third run (A5, as
 *  D-404 puts a next step under a chat answer) and on Automation.
 *
 *  The server works each offer out when asked (`automation.arrival_offers.list`, answered only for the owner's paired
 *  webclient); a server without the methods shows nothing. "Never for this kind" ends every offer for those emails
 *  (A5), or files (D-417); an offer left alone stays, since ignoring one is no answer. "Yes, set it up" makes the
 *  trigger switched off, with a rehearsal of past ones saved on it: the card then links to that rehearsal, where the
 *  owner tests it, reviews it and switches it on (`#automation/triggers/<id>/rehearsal`).
 *
 *  The server's scan counts once a day, so offers are read when a place first shows them and again when the window
 *  regains focus, not on every paint.
 *
 *  ⛔ Offers never paint the page again: Chat's transcript paint rebuilds every row, which undoes a focus or scroll
 *  another part of Chat set once (an approved action a link opened). A read places its cards in the rows of the last
 *  paint, as private checks do, and a press replaces its own card. The page's own paints rebuild the cards with it, so
 *  the control that had focus gets it back, unless the owner has since moved elsewhere.
 *
 *  ⛔ An offer's words carry an email's values (the issuer's name, a setting's text) or a file's name: each is set as
 *  text, never as markup. */

import type { ArrivalOffer, ArrivalOfferArmed, Conn, ServerRpcRegistry } from '@recued/contracts';

import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { serializeShellRoute } from '../shell/route.js';

/** The host of offers: under a chat answer, and the Automation page's slot. */
export const ARRIVAL_OFFERS_ATTR = 'data-arrival-offers';
/** On each card: its offer's id. */
export const ARRIVAL_OFFER_ATTR = 'data-arrival-offer';
/** On each control: `arm` and `never` (buttons), `rehearse` and `source` (links). */
export const ARRIVAL_OFFER_ACTION_ATTR = 'data-arrival-offer-action';

/** An armed offer's rehearsal: its trigger's page, opened at the rehearsal. */
export const arrivalOfferRehearsalHref = (trigger_id: string): string =>
  serializeShellRoute('automation', 'triggers', trigger_id, 'rehearsal');

/** Read again on focus at most this often: the server's scan counts once a day. */
export const ARRIVAL_OFFERS_FOCUS_REFRESH_MS = 30_000;

type Action = 'arm' | 'never';

type Outcome =
  | { readonly kind: 'busy'; readonly action: Action }
  | { readonly kind: 'armed'; readonly armed: ArrivalOfferArmed }
  | { readonly kind: 'never' }
  | { readonly kind: 'failed'; readonly action: Action; readonly message: string };

/** A message of the conversation being painted, as much of it as an offer needs to find its answer. */
export interface ArrivalOfferMessage {
  readonly id: string;
  readonly role: string;
  readonly turn_id?: string | undefined;
}

export interface ArrivalOffersView {
  /** Chat: the conversation about to be painted. Each offer goes under the last answer of its turn. */
  conversation(session_id: string | null, messages: readonly ArrivalOfferMessage[]): void;
  /** Chat: an answer's row, under which its offers go. */
  answer(message_id: string, row: HTMLElement): void;
  /** Automation: the page's slot (`[data-arrival-offers]`), filled with every offer. */
  mount(parent: HTMLElement): void;
  dispose(): void;
}

const newRequestId = (doc: Document): string =>
  doc.defaultView?.crypto?.randomUUID?.() ?? `offer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const createArrivalOffers = (
  doc: Document,
  call: Conn<ServerRpcRegistry>,
  place: 'chat' | 'automation',
  /** Chat: runs a change made outside its paint, keeping the owner's reading place in the transcript. */
  keepPlace?: (change: () => void) => void,
): ArrivalOffersView => {
  let offers: readonly ArrivalOffer[] = [];
  let unavailable = false;
  let disposed = false;
  let loading: Promise<void> | undefined;
  let lastAttempt = 0;
  let session: string | null = null;
  let root: HTMLElement | undefined;
  /** Offers answered here, kept with their outcome once the server stops listing them. */
  const answered = new Map<string, { readonly offer: ArrivalOffer; readonly outcome: Outcome }>();
  /** One request id per offer, so a press repeated after a lost answer gets what the first made. */
  const requestIds = new Map<string, string>();
  /** Chat, from the last paint: its conversation, each answer's row, the answer each offer goes under, and the host
   *  of offers in each row that has one. */
  let messagesNow: readonly ArrivalOfferMessage[] = [];
  let anchors = new Map<string, ArrivalOffer[]>();
  const rows = new Map<string, HTMLElement>();
  const hosts = new Map<string, HTMLElement>();
  /** Each offer's card from the latest paint. */
  const cards = new Map<string, HTMLElement>();
  /** The card control that last had focus, while focus has not gone elsewhere since. */
  let focused: { readonly offer_id: string; readonly control: string | null } | undefined;

  const shown = (): ArrivalOffer[] => {
    const byId = new Map(offers.map((offer) => [offer.offer_id, offer] as const));
    for (const [offer_id, entry] of answered) if (!byId.has(offer_id)) byId.set(offer_id, entry.offer);
    return [...byId.values()];
  };

  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className !== '') node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const actionButton = (action: Action, label: string, primary: boolean, disabled: boolean): HTMLButtonElement => {
    const node = element('button', primary ? 'primary' : '', label);
    node.type = 'button';
    node.setAttribute(ARRIVAL_OFFER_ACTION_ATTR, action);
    node.disabled = disabled;
    return node;
  };

  const link = (control: 'rehearse' | 'source', className: string, text: string, href: string): HTMLAnchorElement => {
    const node = element('a', className, text);
    node.href = href;
    node.setAttribute(ARRIVAL_OFFER_ACTION_ATTR, control);
    return node;
  };

  const status = (text: string): HTMLElement => {
    const node = element('p', 'arrival-offer-status', text);
    node.setAttribute('role', 'status');
    return node;
  };

  const card = (offer: ArrivalOffer): HTMLElement => {
    const outcome = answered.get(offer.offer_id)?.outcome;
    const thing = offer.type === 'file' ? 'file' : 'email';
    const node = element('section', 'arrival-offer');
    node.setAttribute(ARRIVAL_OFFER_ATTR, offer.offer_id);
    cards.set(offer.offer_id, node);
    node.append(element('p', 'arrival-offer-text', offer.text));
    if (outcome?.kind === 'armed') {
      const { rehearsal, trigger_id } = outcome.armed;
      node.append(
        status(rehearsal.saved
          ? `Set up and switched off. Its rehearsal holds ${rehearsal.cases} of your past ${thing}${rehearsal.cases === 1 ? '' : 's'}: `
            + 'see what it would have done with each, then switch it on there.'
          : `Set up and switched off. ${rehearsal.reason}`),
        link('rehearse', 'arrival-offer-link', rehearsal.saved ? 'Rehearse it' : 'Open it', arrivalOfferRehearsalHref(trigger_id)),
      );
      return node;
    }
    if (outcome?.kind === 'never') {
      node.append(status(`Recued won’t offer this again for these ${thing}s.`));
      return node;
    }
    node.append(element('p', 'arrival-offer-question', offer.question));
    if (offer.settings.length > 0) {
      const list = element('ul', 'arrival-offer-settings');
      for (const setting of offer.settings) list.append(element('li', '', `${setting.label}: ${setting.value}`));
      node.append(list);
    }
    if (offer.asks.length > 0) {
      node.append(element('p', 'arrival-offer-lead', 'It still asks you each time before it does this:'));
      const list = element('ul', 'arrival-offer-asks');
      for (const ask of offer.asks) list.append(element('li', '', `${ask.label}. ${ask.why}`));
      node.append(list);
    }
    node.append(element('p', 'arrival-offer-lead',
      `It starts switched off: you see what it would have done with your past ${thing}s before you switch it on.`));
    const busy = outcome?.kind === 'busy' ? outcome.action : undefined;
    const actions = element('div', 'arrival-offer-actions');
    actions.append(
      actionButton('arm', busy === 'arm' ? 'Setting it up…' : 'Yes, set it up', true, busy !== undefined),
      actionButton('never', busy === 'never' ? 'Saving…' : 'Never for this kind', false, busy !== undefined),
    );
    node.append(actions);
    if (outcome?.kind === 'failed') {
      const line = element('p', 'arrival-offer-error', outcome.message);
      line.setAttribute('role', 'alert');
      node.append(line);
    }
    if (place === 'automation') {
      node.append(link('source', 'arrival-offer-source', 'Open the chat where you last ran it',
        serializeShellRoute('chat', 'session', offer.turn.session_id)));
    }
    return node;
  };

  /** Focus back on the control it was on, in the card painted last: the same control when it is there and enabled,
   *  else where its outcome reads (the rehearsal's link, the status line), else the card itself (a press in progress
   *  disables both buttons). Nothing moves when the owner is on anything but a card. */
  const restoreFocus = (): void => {
    const want = focused;
    if (want === undefined || disposed) return;
    const node = cards.get(want.offer_id);
    if (!node?.isConnected) return;
    const active = doc.activeElement;
    if (active !== null && active !== doc.body && (node.contains(active) || !active.closest?.(`[${ARRIVAL_OFFER_ATTR}]`))) return;
    let target: HTMLElement | null = null;
    if (want.control !== null) {
      target = node.querySelector<HTMLElement>(`[${ARRIVAL_OFFER_ACTION_ATTR}="${want.control}"]:not(:disabled)`);
    }
    target ??= node.querySelector<HTMLElement>(`[${ARRIVAL_OFFER_ACTION_ATTR}="rehearse"]`)
      ?? node.querySelector<HTMLElement>('[role="status"]');
    if (target === null || target.matches?.('[role="status"]')) {
      target ??= node;
      target.tabIndex = -1;
    }
    target.focus?.({ preventScroll: true });
  };

  const onFocusIn = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    const node = target?.closest?.<HTMLElement>(`[${ARRIVAL_OFFER_ATTR}]`);
    const offer_id = node?.getAttribute(ARRIVAL_OFFER_ATTR);
    if (!target || !offer_id) { focused = undefined; return; }
    // The card takes focus only while its buttons are disabled: keep the control pressed, to land on once it settles.
    if (target === node && focused?.offer_id === offer_id) return;
    focused = { offer_id, control: target.getAttribute(ARRIVAL_OFFER_ACTION_ATTR) };
  };

  const onFocusOut = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    if (!target?.closest?.(`[${ARRIVAL_OFFER_ATTR}]`)) return;
    // Focus that left a control still on the page went to something that takes none (a click on the page, another
    // window): forget it. A control a repaint removed is put back instead.
    queueMicrotask(() => { if (target.isConnected && !target.contains(doc.activeElement)) focused = undefined; });
  };

  /** Each offer of the conversation shown, under its third run's result (A5): the last answer from its turn up to
   *  the owner's next message. A run held for the owner's approval reports in a turn of its own once approved
   *  ("Approved: …", then the result; D-337 `chat-held-results.ts`), after the turn that asked. Found live (D-348
   *  slice 3): under the turn's own answer ("paused for your approval"), the card sat above both. */
  const anchorsOf = (): Map<string, ArrivalOffer[]> => {
    const out = new Map<string, ArrivalOffer[]>();
    if (session === null) return out;
    for (const offer of shown()) {
      if (offer.turn.session_id !== session) continue;
      let anchor: string | undefined;
      let reached = false;
      for (const message of messagesNow) {
        if (message.turn_id === offer.turn.turn_id) reached = true;
        else if (reached && message.role === 'user') break;
        if (reached && message.role === 'assistant') anchor = message.id;
      }
      if (anchor !== undefined) out.set(anchor, [...(out.get(anchor) ?? []), offer]);
    }
    return out;
  };

  const placeIn = (message_id: string, row: HTMLElement, list: readonly ArrivalOffer[]): void => {
    let host = hosts.get(message_id);
    if (host === undefined) {
      host = element('div', 'arrival-offers');
      host.setAttribute(ARRIVAL_OFFERS_ATTR, '');
      host.onclick = handle;
      row.append(host);
      hosts.set(message_id, host);
    }
    host.replaceChildren(...list.map(card));
  };

  const inPlace = (change: () => void): void => {
    if (keepPlace) keepPlace(change);
    else change();
  };

  /** Chat, after a read: the cards into the rows painted last, nothing else of the transcript touched. */
  const relayout = (): void => {
    anchors = anchorsOf();
    if (hosts.size === 0 && anchors.size === 0) return;
    inPlace(() => {
      for (const [message_id, host] of hosts) {
        if (!anchors.has(message_id)) { host.remove(); hosts.delete(message_id); }
      }
      for (const [message_id, list] of anchors) {
        const row = rows.get(message_id);
        if (row?.isConnected) placeIn(message_id, row, list);
      }
    });
    restoreFocus();
  };

  const fill = (): void => {
    if (!root) return;
    const list = shown();
    root.hidden = list.length === 0;
    root.replaceChildren(...(list.length === 0 ? [] : [
      element('h3', 'arrival-offers-heading', 'You do these the same way each time'),
      ...list.map(card),
    ]));
    restoreFocus();
  };

  const afterRead = (): void => {
    if (disposed) return;
    if (place === 'chat') relayout();
    else fill();
  };

  /** After a press: its card alone, in place. */
  const afterAction = (offer_id: string): void => {
    if (disposed) return;
    const old = cards.get(offer_id);
    const offer = shown().find((entry) => entry.offer_id === offer_id);
    if (old?.isConnected && offer !== undefined) inPlace(() => old.replaceWith(card(offer)));
    restoreFocus();
  };

  const read = (): Promise<void> => {
    if (unavailable || disposed) return Promise.resolve();
    if (loading !== undefined) return loading;
    lastAttempt = Date.now();
    // Started inside a `then`, so a call that throws, or a reply without offers, lands in the `catch`: a chat paint
    // must never meet an offer read's rejection. A read waits for the connection (Automation mounts before it is up);
    // the presses below are sent at once or fail, for the owner to press again.
    loading = Promise.resolve()
      .then(() => call('automation.arrival_offers.list', {}))
      .then((reply) => { offers = Array.isArray(reply?.offers) ? reply.offers : []; })
      .catch((error: unknown) => {
        // A server from before offers: nothing to show, nothing to ask again. Anything else waits for the next read.
        if (classifyRpcError(error).code === 'unknown_method') unavailable = true;
      })
      .finally(() => {
        loading = undefined;
        afterRead();
      });
    return loading;
  };

  const act = async (offer_id: string, action: Action): Promise<void> => {
    const offer = shown().find((entry) => entry.offer_id === offer_id);
    if (offer === undefined || answered.get(offer_id)?.outcome.kind === 'busy') return;
    answered.set(offer_id, { offer, outcome: { kind: 'busy', action } });
    afterAction(offer_id);
    let outcome: Outcome;
    try {
      if (action === 'never') {
        await call('automation.arrival_offers.never', { offer_id }, { replay: false });
        outcome = { kind: 'never' };
      } else {
        const request_id = requestIds.get(offer_id) ?? newRequestId(doc);
        requestIds.set(offer_id, request_id);
        outcome = { kind: 'armed', armed: await call('automation.arrival_offers.arm', { offer_id, request_id }, { replay: false }) };
      }
    } catch (error) {
      outcome = { kind: 'failed', action, message: humanizeRpcError(error) };
    }
    answered.set(offer_id, { offer, outcome });
    afterAction(offer_id);
  };

  const handle = (event: Event): void => {
    const target = (event.target as Element | null)?.closest?.<HTMLElement>(`[${ARRIVAL_OFFER_ACTION_ATTR}]`);
    const action = target?.getAttribute(ARRIVAL_OFFER_ACTION_ATTR);
    if (!target || (action !== 'arm' && action !== 'never') || (target as HTMLButtonElement).disabled) return;
    const offer_id = target.closest?.<HTMLElement>(`[${ARRIVAL_OFFER_ATTR}]`)?.getAttribute(ARRIVAL_OFFER_ATTR);
    if (offer_id) void act(offer_id, action);
  };

  const onWindowFocus = (): void => {
    if (disposed || unavailable || loading !== undefined) return;
    if (Date.now() - lastAttempt < ARRIVAL_OFFERS_FOCUS_REFRESH_MS) return;
    // Read again only where offers show: a Chat conversation, or Automation's page with every automation.
    if (place === 'chat' ? session === null : root?.isConnected !== true) return;
    void read();
  };
  doc.defaultView?.addEventListener?.('focus', onWindowFocus);
  doc.addEventListener?.('focusin', onFocusIn);
  doc.addEventListener?.('focusout', onFocusOut);

  return {
    conversation(session_id, messages) {
      session = session_id;
      messagesNow = messages;
      rows.clear();
      hosts.clear();
      anchors = anchorsOf();
      if (session_id !== null && lastAttempt === 0) void read();
    },
    answer(message_id, row) {
      rows.set(message_id, row);
      const list = anchors.get(message_id);
      if (list === undefined || list.length === 0) return;
      placeIn(message_id, row, list);
      // The transcript is attached once the paint returns.
      if (focused !== undefined && list.some((offer) => offer.offer_id === focused?.offer_id)) queueMicrotask(restoreFocus);
    },
    mount(parent) {
      root = parent.querySelector?.<HTMLElement>(`[${ARRIVAL_OFFERS_ATTR}]`) ?? undefined;
      if (!root) return;
      root.className = 'arrival-offers arrival-offers--page';
      root.onclick = handle;
      if (lastAttempt === 0) void read();
      fill();
    },
    dispose() {
      disposed = true;
      doc.defaultView?.removeEventListener?.('focus', onWindowFocus);
      doc.removeEventListener?.('focusin', onFocusIn);
      doc.removeEventListener?.('focusout', onFocusOut);
    },
  };
};

export const ARRIVAL_OFFERS_STYLES = `
.arrival-offers { display: grid; gap: 8px; margin-top: 8px; min-width: 0; }
.arrival-offers[hidden] { display: none; }
.arrival-offers--page { margin-bottom: 16px; }
.arrival-offers-heading { margin: 0; font-size: 14px; }
.arrival-offer { display: grid; gap: 6px; min-width: 0; padding: 10px 12px; border: 1px solid var(--border);
  border-radius: 0.5rem; background: var(--surface-sunk); color: var(--fg); }
.arrival-offer:focus-visible, .arrival-offer :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.arrival-offer p { margin: 0; overflow-wrap: anywhere; }
.arrival-offer-question { font-weight: 600; }
.arrival-offer-lead { font-size: 12px; color: var(--muted); }
.arrival-offer ul { display: grid; gap: 2px; margin: 0; padding-left: 18px; font-size: 13px; overflow-wrap: anywhere; }
.arrival-offer-actions { display: flex; flex-wrap: wrap; gap: 8px; }
/* The look of private checks' controls (private-checks.ts), the other card both places show. */
.arrival-offer button { background: var(--surface); font: inherit; color: inherit; border: 1px solid var(--border);
  padding: 8px 12px; min-height: 42px; border-radius: 9px; cursor: pointer; font-weight: 550; white-space: normal; }
.arrival-offer button:disabled { cursor: wait; opacity: .65; }
.arrival-offer :is(button:hover:not(:disabled), button.primary) {
  background: color-mix(in srgb, var(--accent) 11%, var(--surface)); border-color: var(--accent); }
.arrival-offer-error { font-size: 13px; color: var(--danger); }
.arrival-offer-link, .arrival-offer-source { justify-self: start; font-weight: 600; overflow-wrap: anywhere; }
.arrival-offer-source { font-size: 12px; font-weight: 400; }
`;
