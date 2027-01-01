/** Route-independent webclient status-toast stack.
 *
 *  The live, transient pop for a one-way D-158 `notify` — the webclient peer
 *  of the bridge's OS notification. On each `notification.notify` bus frame a
 *  toast appears at the app root and auto-dismisses. This is the SOLE webclient
 *  surface for a `notify`: the durable Settings feed was retired (R31 delta D —
 *  a one-way notice is not audit-log material). The server persists every fired
 *  notify as a `notification_fired` audit row, the Bridge side panel keeps its
 *  own notify list, and a toast the owner was not there to see is shown again,
 *  once, by `notice-catch-up.ts`.
 *
 *  ── Why mounted at the app root, not a route ────────────────────────────
 *  A notify can fire while the user is on EITHER webclient route
 *  (`reception` / `settings`); the toast must survive route swaps. So the
 *  bootstrap mounts this once at `options.root` (the same posture as the
 *  reauth banner), independent of `mountedRouteHandle`.
 *
 *  ── Notify input is bus-only ──────────────────────────────────────────
 *  The stack consumes each `notification.notify` bus payload DIRECTLY — it's
 *  ephemeral, so there's no `notification.recent` round-trip. A notice the
 *  owner was not looking at is shown again, once, by `notice-catch-up.ts`,
 *  which reads that history and `push`es what was missed.
 *  Optional links accept HTTP(S) or a saved-view route, with every other
 *  scheme rejected. The public `push` seam lets other durable,
 *  owner-only projections reuse the same accessible presentation without
 *  minting a fake `notification.notify` event.
 *
 *  ── Render model: DOM nodes, not innerHTML ──────────────────────────────
 *  `createElement` + `textContent` for every new card — unsanitised notify
 *  text is never parsed as HTML. Cards are keyed and retained until their own
 *  dismissal, so an arriving notice cannot detach a focused older action.
 *
 *  ── Timers are injectable (DD) ──────────────────────────────────────────
 *  Auto-dismiss uses `setTimer` / `clearTimer` seams (default
 *  `globalThis.setTimeout` / `clearTimeout`) so tests drive dismissal
 *  deterministically without fake clocks. Each toast owns its handle; a
 *  manual dismiss or a maxVisible eviction cancels it.
 *
 *  Spec: D-169 § N.5 #3 (live surface). */

import { CUSTOMER_FOLLOWUP_QUEUES, isMailFollowUpLink, parseReminderLink, savedWorkAddress } from '@recued/contracts';

import type { BroadcastSubscriber } from './realtime/subscriber.js';
import { safeMentions, setTextWithMentions, type TextMention } from './shell/text-with-mentions.js';
import { situationRefHref } from './data/situation-ref-href.js';

// ════════════════════════════════════════════════════════════════
// Public shapes
// ════════════════════════════════════════════════════════════════

export interface NotifyToast {
  /** Stable id (`toast-<seq>`) — the dismiss key + DOM attribute. */
  id: string;
  /** Optional headline; when absent `text` is the only line. */
  title?: string;
  /** Body text. */
  text: string;
  link_url?: string;
  ask_id?: string;
  options?: readonly { id: string; label: string }[];
  /** D-338 §11 — names in `text` that open a record (`text-with-mentions.ts`). */
  mentions?: readonly TextMention[];
  /** The answers a question raised by this app offers. */
  actions?: readonly NotifyToastAction[];
}

/** One answer to a question the app itself raises (`shell/timezone-offer.ts`), never one off the wire. */
export interface NotifyToastAction {
  readonly label: string;
  /** Resolves: the card closes. Rejects: the card stays and can be answered again, showing the
   *  error's message, so reject with words written for the owner. */
  readonly run: () => Promise<unknown>;
}

export interface MountNotifyToastsOptions {
  /** Element the toast container is appended to. The bootstrap passes the
   *  app root so the overlay survives route swaps. */
  host: HTMLElement;
  /** DOM document seam. Defaults to `globalThis.document`. */
  document?: Document;
  /** Live broadcast subscription — REQUIRED (the toast is purely
   *  bus-driven). The mount subscribes to `notification.notify` on
   *  creation + unsubscribes on dispose. */
  subscribe: BroadcastSubscriber['on'];
  /** Paired owner's reminder answer. Dismiss never invokes this seam. */
  answerReminder?: (ask_id: string, option_id: string) => Promise<unknown>;
  /** "Open" was pressed. True when the page at this address is the one that is shown: following the link then changes
   *  nothing, so the app has shown that page again, and the message closes. */
  openedHere?: (href: string) => boolean;
  /** Auto-dismiss delay (ms). Default 6000. A non-positive value disables
   *  auto-dismiss (manual / programmatic dismissal only). */
  durationMs?: number;
  /** Max simultaneously-visible toasts; older ones evict (oldest-first)
   *  when a new toast would exceed this. Default 4. ⚠ An evicted toast is gone
   *  from this page: the durable feed this once pointed to was retired. */
  maxVisible?: number;
  /** `setTimeout`-compatible seam (returns an opaque handle). Defaults to
   *  `globalThis.setTimeout`. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  /** `clearTimeout`-compatible seam. Defaults to `globalThis.clearTimeout`. */
  clearTimer?: (handle: unknown) => void;
}

export interface NotifyToastsMount {
  /** Currently-visible toasts in display order (newest last appended;
   *  inserted newest-on-top in the DOM). */
  getToasts(): ReadonlyArray<NotifyToast>;
  /** Dismiss a toast by id (cancels its auto-dismiss timer). No-op on an
   *  unknown / already-dismissed id. */
  dismiss(id: string): void;
  /** Present another route-independent status through the same accessible
   * stack. Used by durable action-receipt invalidations; it does not turn the
   * source event into a `notification.notify`. `sticky` keeps it until the
   * owner dismisses it — for news that must not vanish unread, such as a
   * webhook that stopped working (`webhook-door-notices.ts`) or a notice the
   * owner missed (`notice-catch-up.ts`). `link_url` passes the same allowlist
   * as a live notice's link; one it does not know is dropped. `actions` make
   * it a question: like a reminder's, other notices cannot push it off.
   * `onClose` hears the owner close it (its Dismiss or its link), not an
   * answer or `dismiss`. Returns the id `dismiss` takes. */
  push(toast: { title?: string; text: string; sticky?: boolean; link_url?: string; link_label?: string; activity_id?: string;
    actions?: readonly NotifyToastAction[]; onClose?: () => void }): string | undefined;
  /** Tear down: clear every timer, drop the subscription, remove the
   *  container. Idempotent. */
  dispose(): void;
}

// ════════════════════════════════════════════════════════════════
// Attribute constants — stable hooks for tests
// ════════════════════════════════════════════════════════════════

export const NOTIFY_TOASTS_HOST_ATTR = 'data-recued-notify-toasts';
export const NOTIFY_TOAST_ATTR = 'data-recued-notify-toast';
export const NOTIFY_TOAST_DISMISS_ATTR = 'data-recued-notify-toast-dismiss';
export const NOTIFY_TOAST_ACTION_ATTR = 'data-recued-notify-toast-action';
/** Marker attr for the `<head>` `<style>` tag the bootstrap injects once
 *  (marker-guarded so a re-bootstrap on the same document doesn't stack). */
export const NOTIFY_TOASTS_STYLES_MARKER = 'data-recued-notify-toasts-styles';

// ════════════════════════════════════════════════════════════════
// Helpers
// ════════════════════════════════════════════════════════════════

const DEFAULT_DURATION_MS = 6000;
const DEFAULT_MAX_VISIBLE = 4;

/** 2026-12-25 — pages whose notices showed no "Open": each notice shipped with an address `safeNotifyLink` did not
 *  know, as D-268's had. `__tests__/notice-places.test.ts` holds every address the server gives a notice against it. */
const NOTICE_PAGES: ReadonlySet<string> = new Set([
  '#automation', '#automation/dishes', '#automation/schedules', '#connections', '#connections/others/oauth-apps', '#contracts', '#packs',
  '#settings/backup', '#settings/server/storage', '#settings/updates', '#settings/seller/customers', '#settings/seller/tiers',
]);
/** And the page of one thing: a due follow-up's queue, a connection to sign in to, a scheduled prompt's answer, a new
 *  version of a file that somebody sent, the email a notice is about (D-444), a run approved in advance that did not do its
 *  job (D-261). */
const NOTICE_PAGE_OF_ONE = new RegExp(`^#(?:${[
  `reception/followups/(?:${CUSTOMER_FOLLOWUP_QUEUES.join('|')})`,
  'connections/(?:calendar|others/review-access/api|webhooks/webhook)/ID',
  'data/mail/record/ID/ID',
  'data/files/remote%3AID',
  'data/files/record/received/ID/new-version',
  'chat/session/ID/(?:answer|plan)/ID',
  'settings/seller/tiers/detail/ID/customers',
  'approvals/preapproval/ID',
].join('|').replaceAll('ID', '(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+')})$`);

/** A notice's or a question's page, when the app may open it. */
export const safeNotifyLink = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  if (NOTICE_PAGES.has(value) || NOTICE_PAGE_OF_ONE.test(value)) return value;
  if (isMailFollowUpLink(value)) return value;
  // ⛔ AN ALLOWLIST, NOT A ROUTER. A server supplies this and the client renders
  // it as a clickable href, so anything not matched here is DROPPED — the toast
  // still shows, silently without its "Open" link. That is why both spellings
  // are listed rather than the canonical one only.
  //
  // D-291 moved the canonical saved-view address to `#views/<id>`; the
  // `#data/view/<id>` form stays because notifications ALREADY DELIVERED carry
  // it, in inboxes and OS notification centres no server can reach. Dropping it
  // would not break the link — the shell's parser still re-points it — it would
  // stop the link being rendered at all.
  if (/^#views\/view_[a-f0-9-]{36}$/.test(value)) return value;
  if (/^#data\/view\/view_[a-f0-9-]{36}$/.test(value)) return value;
  // New reminders open their record; previously sent list links still work.
  if (parseReminderLink(value)) return value;
  if (value.startsWith('#data/task/') && savedWorkAddress(value)?.kind === 'task') return value;
  if (value === '#today') return value;
  // 2026-12-25 — a colleague wrote back about an approval: the page itself, where the owner reminds them or stops waiting.
  if (value === '#approvals') return value;
  if (value === '#settings/notifications' || value === '#settings/server/timezone') return value;
  if (value === '#connections/others/ai-accounts' || value === '#settings/ai-models/providers') return value;
  if (/^#connections\/mail\/[a-z0-9][a-z0-9_-]{0,63}$/.test(value)) return value;
  if (/^#yours\/asset\/(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+$/.test(value)) return value;
  // D-325 — occasion reminders, the last-time opt-in and the extension's open link.
  if (/^#yours\/(?:occasions\/occasion|episodes\/episode)\/(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+$/.test(value)) return value;
  if (value === '#yours/episodes' || value === '#yours/occurrences' || value === '#yours/proposals') return value;
  // D-207 — a selling form turned a buyer away: the offer to fix, the recipe whose settings
  // name it, or the requests list.
  if (/^#settings\/seller\/offers\/detail\/(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+$/.test(value)) return value;
  if (/^#recipes\/(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+$/.test(value)) return value;
  if (value === '#reception/records') return value;
  // D-149 § A.5.4 — a document a client handed in: its line on their checklist.
  if (/^#data\/records\/recued-core\/client-document-intake\/required_doc\/(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+$/.test(value)) return value;
  // D-402 slice E4b — a hand-off's notice: its run carried on in Chat.
  if (/^#chat\/carry-on\/(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+$/.test(value)) return value;
  // D-410 slice 4a — an AI automation's case notice: the case's Chat (`aiAutomationCaseLink`).
  if (/^#chat\/session\/(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+$/.test(value)) return value;
  // D-268 — an automation's failure notice: its rules (`automationRuleLink`, `#automation/<recipe-id>`),
  // or (D-346 follow-up) the pack page where what the run needed is fixed (`#packs/<slug>`). Both were
  // dropped here since they shipped, so a failure's toast showed no "Open". Each exact shape, never a prefix.
  if (/^#automation\/(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+$/.test(value)) return value;
  if (/^#packs\/(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+$/.test(value)) return value;
  // D-348 §8.7 — an automation that saved some of its files and not others: the run's page, which says which and why
  // (`runLogLink`, `#logs/<run-id>`). One run, never a prefix.
  if (/^#logs\/(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+$/.test(value)) return value;
  // D-410 slice 4b — an AI automation's notice that the model could not rate its messages: its own page, whose What it
  // does says which model it uses and where that is set (`aiAutomationPageLink`). One dish, never a prefix: its log
  // (`/log`) is no notice's.
  if (/^#automation\/dishes\/(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+$/.test(value)) return value;
  // D-419 — a goal's notice: that it ended, or that steps of its automations wait for the owner (`goalPageLink`).
  if (/^#automation\/goals\/(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+$/.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch { return undefined; }
};

const nonBlankTitle = (title: string | undefined): string | undefined => {
  // `typeof` guard (not `=== undefined`): the runtime subscriber only
  // kind-narrows frames, so a malformed / version-skewed notify could carry
  // a non-string title (null / object). Treat anything non-string as
  // no-title rather than throwing on `.trim()`.
  if (typeof title !== 'string') return undefined;
  const trimmed = title.trim();
  return trimmed === '' ? undefined : trimmed;
};

// ════════════════════════════════════════════════════════════════
// Mount
// ════════════════════════════════════════════════════════════════

export const mountNotifyToasts = (
  opts: MountNotifyToastsOptions,
): NotifyToastsMount => {
  const doc =
    opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountNotifyToasts: no document available — pass `opts.document` for non-browser environments',
    );
  }
  const durationMs = opts.durationMs ?? DEFAULT_DURATION_MS;
  const maxVisible = Math.max(1, opts.maxVisible ?? DEFAULT_MAX_VISIBLE);
  const setTimer =
    opts.setTimer
    ?? ((fn: () => void, ms: number) =>
      (globalThis as { setTimeout: (fn: () => void, ms: number) => unknown })
        .setTimeout(fn, ms));
  const clearTimer =
    opts.clearTimer
    ?? ((handle: unknown) =>
      (globalThis as { clearTimeout: (h: unknown) => void }).clearTimeout(
        handle,
      ));

  interface InternalToast extends NotifyToast {
    timer: unknown | null;
    activity_id?: string;
    link_label?: string;
    onClose?: () => void;
  }
  /** A question waits for its answer: no notice evicts it, and it does not count against the cap. */
  const asks = (toast: InternalToast): boolean => toast.ask_id !== undefined || toast.actions !== undefined;

  let disposed = false;
  let seq = 0;
  const toasts: InternalToast[] = [];
  const cards = new Map<string, HTMLElement>();
  const parts = new Map<string, { body: HTMLElement; text: HTMLElement; title?: HTMLElement; link?: HTMLAnchorElement }>();
  const seenActivities = new Set<string>();

  const container = doc.createElement('div');
  container.setAttribute(NOTIFY_TOASTS_HOST_ATTR, '');
  container.setAttribute('role', 'status');
  // Polite so a toast announces without interrupting the user's current
  // screen-reader context; `atomic=false` so each appended toast is read
  // on its own rather than re-reading the whole stack.
  container.setAttribute('aria-live', 'polite');
  container.setAttribute('aria-atomic', 'false');
  container.className = 'notify-toasts';
  opts.host.appendChild(container);

  const focusedToastId = (): string | null => {
    const active = doc.activeElement as HTMLElement | null | undefined;
    if (
      active === undefined
      || active === null
      || typeof active.closest !== 'function'
      || !container.contains(active)
    ) return null;
    const card = active.closest(`[${NOTIFY_TOAST_ATTR}]`);
    return card?.getAttribute(NOTIFY_TOAST_ATTR) ?? null;
  };

  const renderToast = (t: InternalToast): HTMLElement => {
    const card = doc.createElement('div');
    card.setAttribute(NOTIFY_TOAST_ATTR, t.id);
    card.className = 'notify-toast';

    const body = doc.createElement('div');
    body.className = 'notify-toast-body';
    const nodes: { body: HTMLElement; text: HTMLElement; title?: HTMLElement; link?: HTMLAnchorElement } = { body, text: doc.createElement('span') };
    const title = nonBlankTitle(t.title);
    if (title !== undefined) {
      const titleEl = doc.createElement('span');
      titleEl.className = 'notify-toast-title';
      titleEl.textContent = title; nodes.title = titleEl;
      body.appendChild(titleEl);
    }
    const textEl = nodes.text;
    textEl.className = 'notify-toast-text';
    // D-338 §11 — an Agenda's birthday names open their contacts.
    setTextWithMentions(doc, textEl, t.text, t.mentions, situationRefHref);
    body.appendChild(textEl);
    let link: HTMLAnchorElement | undefined;
    if (t.link_url) {
      link = doc.createElement('a');
      link.setAttribute('href', t.link_url);
      link.textContent = t.link_label ?? 'Open'; nodes.link = link;
      if (!t.actions) body.appendChild(link);
    }
    card.appendChild(body); parts.set(t.id, nodes);

    const answers = t.actions?.map(action => ({ ...action, attr: NOTIFY_TOAST_ACTION_ATTR, value: '',
      failed: (cause: unknown) => cause instanceof Error ? cause.message : 'That could not be saved. Try again.' }))
      ?? (t.ask_id && t.options && opts.answerReminder ? t.options.map(option => ({
        label: option.label, attr: 'data-reminder-answer', value: option.id,
        run: () => opts.answerReminder!(t.ask_id!, option.id),
        failed: () => 'The answer could not be saved. Try again.' })) : []);
    if (answers.length > 0) {
      const actions = doc.createElement('div');
      actions.className = 'notify-toast-actions';
      const error = doc.createElement('span');
      error.setAttribute('role', 'status');
      const buttons: HTMLButtonElement[] = [];
      for (const answer of answers) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.textContent = answer.label;
        button.setAttribute(answer.attr, answer.value);
        button.addEventListener('click', () => {
          if (button.disabled || disposed) return;
          for (const action of buttons) action.disabled = true;
          error.textContent = '';
          void answer.run().then(() => dismiss_(t.id)).catch((cause: unknown) => {
            if (disposed || !cards.has(t.id)) return;
            error.textContent = answer.failed(cause);
            for (const action of buttons) action.disabled = false;
          });
        });
        buttons.push(button);
        actions.appendChild(button);
      }
      body.appendChild(actions);
      body.appendChild(error);
      // A question's link is one more way to answer it, so it follows the buttons.
      if (link && t.actions) body.appendChild(link);
    }
    // The question's link leads to the setting itself: following it is an answer too.
    if (t.actions) link?.addEventListener('click', () => { dismiss_(t.id); t.onClose?.(); });
    else link?.addEventListener('click', event => {
      // Opened in another tab or window, it leaves this one as it is.
      if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (opts.openedHere?.(link!.getAttribute('href')!)) { dismiss_(t.id); t.onClose?.(); }
    });

    const dismiss = doc.createElement('button');
    dismiss.type = 'button';
    dismiss.setAttribute(NOTIFY_TOAST_DISMISS_ATTR, t.id);
    const dismissContext = title === undefined
      ? t.text
      : `${title} — ${t.text}`;
    dismiss.setAttribute(
      'aria-label',
      dismissContext.trim() === ''
        ? 'Dismiss notification'
        : `Dismiss notification: ${dismissContext}`,
    );
    dismiss.className = 'notify-toast-dismiss';
    dismiss.textContent = '×';
    dismiss.addEventListener('click', () => { dismiss_(t.id); t.onClose?.(); });
    card.appendChild(dismiss);

    return card;
  };

  const removeToastCard = (id: string): void => {
    const card = cards.get(id);
    if (card === undefined) return;
    cards.delete(id); parts.delete(id);
    card.remove();
  };

  const prependToastCard = (toast: InternalToast): HTMLElement => {
    const card = renderToast(toast);
    cards.set(toast.id, card);
    container.insertBefore(card, container.firstChild);
    return card;
  };

  const focusToastDismiss = (card: HTMLElement): void => {
    const dismiss = Array.from(card.children).find((candidate) =>
      candidate.hasAttribute(NOTIFY_TOAST_DISMISS_ATTR)) as HTMLElement | undefined;
    dismiss?.focus?.({ preventScroll: true });
  };

  const armAutoDismiss = (toast: InternalToast): void => {
    toast.timer = setTimer(() => {
      toast.timer = null;
      if (disposed || !toasts.includes(toast)) return;
      // Do not remove the control a keyboard owner is actively using. A full
      // fresh interval after focus leaves keeps the policy deterministic
      // without requiring pointer/focus bookkeeping or a ticking clock.
      if (focusedToastId() === toast.id) {
        armAutoDismiss(toast);
        return;
      }
      dismiss_(toast.id);
    }, durationMs);
  };

  // Named with a trailing underscore so the dismiss button handler + the
  // public `dismiss` can both reach it before the return object exists.
  const dismiss_ = (id: string): void => {
    if (disposed) return;
    const idx = toasts.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const focusOwned = focusedToastId() === id;
    // DOM order is newest-first while `toasts` is oldest-first. Prefer the
    // next card below the dismissed one visually, then the nearest card above.
    const focusSuccessor = focusOwned
      ? toasts[idx - 1] ?? toasts[idx + 1]
      : undefined;
    const [removed] = toasts.splice(idx, 1);
    if (removed && removed.timer !== null) clearTimer(removed.timer);
    removeToastCard(id);
    if (focusSuccessor !== undefined) {
      const successorCard = cards.get(focusSuccessor.id);
      if (successorCard !== undefined) focusToastDismiss(successorCard);
    }
  };

  const push = (
    title: string | undefined,
    text: string,
    link_url?: string,
    sticky = false,
    reminder?: { ask_id: string; options: readonly { id: string; label: string }[] },
    mentions?: readonly TextMention[],
    activity_id?: string,
    question?: Pick<InternalToast, 'actions' | 'link_label' | 'onClose'>,
  ): string | undefined => {
    if (disposed) return undefined;
    if (activity_id && (seenActivities.has(activity_id) || toasts.some(t => t.activity_id === activity_id))) return undefined;
    if (reminder && toasts.some(toast => toast.ask_id === reminder.ask_id)) return undefined;
    const id = `toast-${(seq += 1)}`;
    const toast: InternalToast = {
      id,
      ...(title !== undefined ? { title } : {}),
      text,
      ...(link_url ? { link_url } : {}),
      ...(reminder ? { ask_id: reminder.ask_id, options: reminder.options } : {}),
      ...(mentions ? { mentions } : {}),
      timer: null,
      ...(activity_id ? { activity_id } : {}),
      ...question,
    };
    if (activity_id) {
      seenActivities.add(activity_id);
      if (seenActivities.size > 500) seenActivities.delete(seenActivities.values().next().value!);
    }
    // Evict oldest beyond the cap BEFORE appending the new one, cancelling
    // their timers. ⚠ There is no feed behind this any more (R31 delta D): an
    // evicted card is gone from this page. That is why a catch-up folds what it
    // cannot show one by one into a summary rather than pushing past the cap.
    const focusedId = focusedToastId();
    let evictedFocusedToast = false;
    while (!asks(toast) && toasts.filter(candidate => !asks(candidate)).length >= maxVisible) {
      const nonFocusedIndex = toasts.findIndex((candidate) =>
        !asks(candidate) && candidate.id !== focusedId);
      const evictIndex = nonFocusedIndex < 0 ? toasts.findIndex(candidate => !asks(candidate)) : nonFocusedIndex;
      const [evicted] = toasts.splice(
        evictIndex,
        1,
      );
      if (evicted) {
        if (evicted.id === focusedId) evictedFocusedToast = true;
        if (evicted.timer !== null) clearTimer(evicted.timer);
        removeToastCard(evicted.id);
      }
    }
    if (durationMs > 0 && !sticky) {
      armAutoDismiss(toast);
    }
    toasts.push(toast);
    const card = prependToastCard(toast);
    // With maxVisible=1 there is no non-focused eviction candidate. Keep
    // keyboard ownership inside the toast layer by handing the retired
    // control directly to the only surviving Dismiss action.
    if (evictedFocusedToast) focusToastDismiss(card);
    return id;
  };

  const unsubscribe = opts.subscribe('notification.notify', (event) => {
    if (disposed) return;
    // Defense-in-depth: the runtime subscriber only kind-narrows frames, so
    // a malformed / version-skewed notify with a non-string `text` is
    // dropped — pushing it would schedule a timer + throw while creating the
    // card, wedging this default-on overlay. A non-string title degrades to
    // no-title (via `nonBlankTitle`); guarded here too for clarity.
    if (typeof event.text !== 'string') return;
    const activity = typeof event.activity_id === 'string' && event.activity_id.length > 0 && event.activity_id.length <= 512 ? event.activity_id : undefined;
    if (event.replace_existing === true) {
      const toast = activity ? toasts.find(t => t.activity_id === activity) : undefined;
      const nodes = toast ? parts.get(toast.id) : undefined;
      if (!toast || !nodes) return;
      const title = nonBlankTitle(event.title), link = safeNotifyLink(event.link_url);
      toast.title = title; toast.text = event.text; toast.link_url = link;
      toast.mentions = safeMentions(event.mentions);
      if (title) {
        if (!nodes.title) { nodes.title = doc.createElement('span'); nodes.title.className = 'notify-toast-title'; nodes.body.insertBefore(nodes.title, nodes.text); }
        nodes.title.textContent = title;
      } else { nodes.title?.remove(); nodes.title = undefined; }
      setTextWithMentions(doc, nodes.text, toast.text, toast.mentions, situationRefHref);
      if (link) {
        if (!nodes.link) { nodes.link = doc.createElement('a'); nodes.link.textContent = 'Open'; nodes.body.appendChild(nodes.link); }
        nodes.link.setAttribute('href', link);
      } else { nodes.link?.remove(); nodes.link = undefined; }
      const dismiss = Array.from(cards.get(toast.id)?.children ?? []).find(node => node.hasAttribute(NOTIFY_TOAST_DISMISS_ATTR));
      dismiss?.setAttribute('aria-label', `Dismiss notification: ${title ?? event.text}`);
      return;
    }
    push(typeof event.title === 'string' ? event.title : undefined, event.text, safeNotifyLink(event.link_url), false, undefined,
      safeMentions(event.mentions), activity);
  });
  const reminderSubscriptions = opts.answerReminder ? [
    opts.subscribe('notification.ask', event => {
      if (event.reminder !== true || typeof event.ask_id !== 'string' || typeof event.text !== 'string'
        || !Array.isArray(event.options) || event.options.length < 1 || event.options.length > 8
        || event.options.some(option => typeof option?.id !== 'string' || typeof option.label !== 'string')) return;
      push(nonBlankTitle(event.title), event.text, safeNotifyLink(event.link_url), true,
        { ask_id: event.ask_id, options: event.options });
    }),
    opts.subscribe('notification.ask_closed', event => {
      const toast = toasts.find(candidate => candidate.ask_id === event.ask_id);
      if (toast) dismiss_(toast.id);
    }),
  ] : [];

  return {
    getToasts: () => toasts.map((t) => ({
      id: t.id,
      ...(t.title !== undefined ? { title: t.title } : {}),
      ...(t.link_url ? { link_url: t.link_url } : {}),
      ...(t.ask_id ? { ask_id: t.ask_id, options: t.options } : {}),
      ...(t.actions ? { actions: t.actions } : {}),
      text: t.text,
    })),
    dismiss: (id) => dismiss_(id),
    push: (toast) => {
      if (typeof toast.text !== 'string') return undefined;
      const { actions, link_label, onClose } = toast;
      return push(nonBlankTitle(toast.title), toast.text, safeNotifyLink(toast.link_url), toast.sticky === true, undefined, undefined, toast.activity_id,
        { ...(actions ? { actions } : {}), ...(link_label ? { link_label } : {}), ...(onClose ? { onClose } : {}) });
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const t of toasts) {
        if (t.timer !== null) clearTimer(t.timer);
      }
      toasts.length = 0;
      cards.clear(); parts.clear(); seenActivities.clear();
      for (const stop of [unsubscribe, ...reminderSubscriptions]) {
        try { stop(); } catch { /* One subscription cannot strand the others. */ }
      }
      try {
        opts.host.removeChild(container);
      } catch {
        // Detached host / fake DOM — ignore; the subscription is dropped.
      }
    },
  };
};

// ════════════════════════════════════════════════════════════════
// Styles
// ════════════════════════════════════════════════════════════════

/** Self-scoped CSS for the toast overlay. The bootstrap injects this once
 *  at boot (mirrors the reauth banner's style injection). Fixed to the
 *  top-right; toasts stack downward, newest on top. */
export const NOTIFY_TOASTS_STYLES = `
[${NOTIFY_TOASTS_HOST_ATTR}] {
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: 9999;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: min(320px, calc(100vw - 32px));
  max-width: 320px;
  pointer-events: none;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
}
[${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
[${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast-actions button {
  min-height: 36px;
  max-width: 100%;
  padding: 6px 10px;
  white-space: normal;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
  color: inherit;
  cursor: pointer;
}
@media (max-width: 600px), (pointer: coarse) {
  [${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast-actions button { min-height: 44px; }
}
[${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast {
  pointer-events: auto;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-left: 3px solid var(--accent);
  border-radius: 4px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  color: var(--fg);
  font-size: 13px;
}
[${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1 1 auto;
  min-width: 0;
}
[${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast-title {
  font-weight: 600;
  overflow-wrap: anywhere;
}
[${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast-text {
  color: var(--fg-muted);
  font-size: 12px;
  word-break: break-word;
}
[${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast-body a {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  color: var(--accent);
}
[${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast-body a:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
[${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast-dismiss {
  box-sizing: border-box;
  display: inline-flex;
  width: 36px;
  height: 36px;
  flex: none;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--fg-muted);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  padding: 0;
}
[${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast-dismiss:hover {
  color: var(--fg);
}
[${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast-dismiss:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  color: var(--fg);
}
@media (max-width: 520px) {
  [${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast-body a { min-height: 44px; }
  [${NOTIFY_TOASTS_HOST_ATTR}] .notify-toast-dismiss {
    width: 44px;
    height: 44px;
  }
}
`;
