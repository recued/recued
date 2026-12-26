import { counted } from '@recued/ui-shared';
import { mailAccountCanReceive, mailAccountHasSentSource } from '@recued/contracts';
/** D-318 step 7 — Settings → Email chat: switching the email chat door on, its
 *  settings, and the test round trip (§4.12).
 *
 *  The owner writes from their own mailbox to a second one they connect for
 *  this, the chat mailbox, and Recued answers from it in the same thread. It is
 *  off until switched on here: the owner picks the chat mailbox and their own
 *  mailboxes, confirms only they send from those (P20), and reads where the
 *  answers are kept (P21). Switching on runs the server's checks first
 *  (`collection.mail.chat_door.check`) and saves only when every one passes.
 *
 *  ⛔ P20'S CONFIRMATION IS THE CHECK, NOT A FORMALITY. Recued knows an email to
 *  the chat mailbox is the owner's by finding it in one of their Sent folders,
 *  so anyone else who can send from that mailbox can ask Recued as the owner.
 *  No provider tells Recued who else sends from a mailbox, so the owner is the
 *  only one who can say it. Switching on is refused until they do.
 *
 *  ⛔ THE ROUND TRIP IS THE REAL TEST. The checks prove what Recued can see from
 *  here. Whether the owner's mail app keeps what it sends in the Sent folder,
 *  whether the address they write to is the chat mailbox's own, whether an
 *  answer goes out: only an email sent the way they will send them shows that.
 *  So the panel asks for one, and shows each request as the door saw it
 *  (`.recent`): checked, theirs, answered, sent, or where it stopped and why.
 *  Never the email's subject or words: a forger writes those.
 *
 *  Step 8 — proof (b): once it is on, the owner can add an address Recued does
 *  not read. The panel shows a code, and the owner sends it FROM that address
 *  TO the chat mailbox. The panel watches for the code's email, then shows the
 *  address confirmed, with its checker, or why not. ⚠ Naming none of the
 *  owner's mailboxes is allowed: such a door is for added addresses only.
 *
 *  One mailbox (§8.18) — the chat mailbox may be ticked among the owner's own
 *  too: they write to themselves. Its mail then stays theirs, and the `ask:`
 *  prefix cannot be switched off (the server refuses it): the panel says so,
 *  and offers no way to.
 *
 *  Spec: D-318 §4.10, §4.12, §8 steps 7 and 8, §8.18. */

import {
  isMailChatAskPrefix,
  isMailChatEnrollableAddress,
  isMailChatOneMailbox,
  isMailChatStaleAfterMinutes,
  mailChatCheckerOrg,
  MAIL_CHAT_ASK_PREFIX_DEFAULT,
  MAIL_CHAT_BURST_MAX,
  MAIL_CHAT_STALE_AFTER_MINUTES_MAX,
  MAIL_CHAT_STALE_AFTER_MINUTES_MIN,
  type MailChatDoorCheckResult,
  mailChatTestSubject,
  type MailChatDoorRecentArgs,
  type MailChatDoorRecentResult,
  type MailChatDoorRecentRequest,
  type MailChatDoorSettings,
  type MailChatEnrolFailure,
  type MailChatEnrolledSender,
} from '@recued/contracts';
import { createMailChatTest, MAIL_CHAT_DOOR_TEST_POLL_MS, type MailChatTestState } from './mail-chat-test.js';
import { EMAIL_CHAT_WORKSPACE_STYLES } from './email-chat-workspace-styles.js';

export const MAIL_CHAT_DOOR_PANEL_ATTR = 'data-recued-mail-chat-door-panel';
export const MAIL_CHAT_DOOR_STATE_ATTR = 'data-recued-mail-chat-door-state';
export const MAIL_CHAT_DOOR_CHAT_PICK_ATTR = 'data-recued-mail-chat-door-chat-pick';
export const MAIL_CHAT_DOOR_OWNER_PICK_ATTR = 'data-recued-mail-chat-door-owner-pick';
export const MAIL_CHAT_DOOR_CONFIRM_ATTR = 'data-recued-mail-chat-door-confirm';
export const MAIL_CHAT_DOOR_DISCLOSURE_ATTR = 'data-recued-mail-chat-door-disclosure';
export const MAIL_CHAT_DOOR_TURN_ON_ATTR = 'data-recued-mail-chat-door-turn-on';
export const MAIL_CHAT_DOOR_CHECK_ATTR = 'data-recued-mail-chat-door-check';
export const MAIL_CHAT_DOOR_CHECK_STATUS_ATTR = 'data-recued-mail-chat-door-check-status';
export const MAIL_CHAT_DOOR_PAUSED_ATTR = 'data-recued-mail-chat-door-paused';
export const MAIL_CHAT_DOOR_RESUME_ATTR = 'data-recued-mail-chat-door-resume';
export const MAIL_CHAT_DOOR_PREFIX_ON_ATTR = 'data-recued-mail-chat-door-prefix-on';
export const MAIL_CHAT_DOOR_PREFIX_ATTR = 'data-recued-mail-chat-door-prefix';
export const MAIL_CHAT_DOOR_STALE_ATTR = 'data-recued-mail-chat-door-stale';
export const MAIL_CHAT_DOOR_SAVE_ATTR = 'data-recued-mail-chat-door-save';
export const MAIL_CHAT_DOOR_TEST_ATTR = 'data-recued-mail-chat-door-test';
export const MAIL_CHAT_DOOR_TEST_START_ATTR = 'data-recued-mail-chat-door-test-start';
export const MAIL_CHAT_DOOR_TEST_STEP_ATTR = 'data-recued-mail-chat-door-test-step';
export const MAIL_CHAT_DOOR_RECENT_ATTR = 'data-recued-mail-chat-door-recent';
export const MAIL_CHAT_DOOR_TURN_OFF_ATTR = 'data-recued-mail-chat-door-turn-off';
export const MAIL_CHAT_DOOR_TURN_OFF_CONFIRM_ATTR = 'data-recued-mail-chat-door-turn-off-confirm';
export const MAIL_CHAT_DOOR_KEEP_ON_ATTR = 'data-recued-mail-chat-door-keep-on';
export const MAIL_CHAT_DOOR_ERROR_ATTR = 'data-recued-mail-chat-door-error';
export const MAIL_CHAT_DOOR_RETRY_ATTR = 'data-recued-mail-chat-door-retry';
export const MAIL_CHAT_DOOR_ENROL_ATTR = 'data-recued-mail-chat-door-enrol';
export const MAIL_CHAT_DOOR_ENROL_INPUT_ATTR = 'data-recued-mail-chat-door-enrol-input';
export const MAIL_CHAT_DOOR_ENROL_ADD_ATTR = 'data-recued-mail-chat-door-enrol-add';
export const MAIL_CHAT_DOOR_ENROL_SENDER_ATTR = 'data-recued-mail-chat-door-enrol-sender';
export const MAIL_CHAT_DOOR_ENROL_STATE_ATTR = 'data-recued-mail-chat-door-enrol-state';
export const MAIL_CHAT_DOOR_ENROL_CODE_ATTR = 'data-recued-mail-chat-door-enrol-code';
export const MAIL_CHAT_DOOR_ENROL_REMOVE_ATTR = 'data-recued-mail-chat-door-enrol-remove';
export const MAIL_CHAT_DOOR_ENROL_RETRY_ATTR = 'data-recued-mail-chat-door-enrol-retry';

export { MAIL_CHAT_DOOR_TEST_POLL_MS, MAIL_CHAT_DOOR_TEST_WATCH_MS, MAIL_CHAT_DOOR_TEST_HINT_MS }
  from './mail-chat-test.js';

/** A connected mailbox, as `collection.mail.list` lists it. */
export interface MailChatDoorMailboxRow {
  readonly adapter_type?: string;
  readonly receive_capable?: boolean;
  readonly sent_lookup_capable?: boolean;
  readonly slug: string;
  readonly account_email?: string | null;
  readonly send_capable?: boolean;
}

export type MailChatDoorSetArgs = {
  chat_mailbox?: string | null;
  ask_prefix?: string | null;
  owner_mailboxes?: readonly string[];
  stale_after_minutes?: number;
  resume?: true;
  /** Step 8 — add an address Recued does not read: a new code. */
  enroll?: string;
  /** Step 8 — remove one. */
  unenroll?: string;
};

export interface MountMailChatDoorPanelOptions {
  host: HTMLElement;
  document?: Document;
  runGet: () => Promise<MailChatDoorSettings>;
  runSet: (args: MailChatDoorSetArgs) => Promise<MailChatDoorSettings>;
  runCheck: (args: { chat_mailbox: string; owner_mailboxes: readonly string[] }) => Promise<MailChatDoorCheckResult>;
  runRecent: (args?: MailChatDoorRecentArgs) => Promise<MailChatDoorRecentResult>;
  runListMailboxes: () => Promise<{ readonly instances: readonly MailChatDoorMailboxRow[] }>;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  locale?: string;
  /** The zone times are shown in. Absent ⇒ the browser's. */
  timeZone?: string;
}

export interface MailChatDoorPanelMount {
  getState(): 'loading' | 'ready' | 'error';
  getError(): string | null;
  hasInFlightWork(): boolean;
  hasUnsavedChanges(): boolean;
  refresh(): Promise<void>;
  dispose(): void;
}

/** Why a request stopped, as the owner reads it — the proof's codes (§8.2, §8.9). */
const REASON_WORDS: Readonly<Record<string, string>> = {
  not_in_sent: 'Recued did not find it in your Sent folder, so it was not answered. Check that your mail app keeps '
    + 'what you send in the Sent folder.',
  mismatch: 'Your Sent folder holds another email under the same message ID, so it was not answered.',
  unreachable: 'Recued could not reach your mailbox to look in its Sent folder, so it was not answered.',
  unsupported: 'Recued cannot look in that mailbox’s Sent folder, so it was not answered.',
  duplicate: 'Two copies of it arrived, and Recued answers neither.',
  unauthenticated: 'It failed the sender check (DMARC) where it arrived, so it was not answered.',
  unverified: 'Your chat mailbox’s provider did not confirm it came from that address’s mail servers, so it was '
    + 'not answered.',
  not_owner: 'It is not from one of your mailboxes or added addresses, so Recued did not answer it.',
  not_addressed: 'The chat mailbox’s own address was not in To (an alias, or Cc), so Recued did not answer it.',
  door_changed: 'The chat mailbox changed before Recued checked it.',
  no_chat_mailbox: 'The chat mailbox was not connected when Recued checked it.',
};

/** Step 8 — why an address was not added, as the owner reads it. */
const ENROL_FAILURE_WORDS: Readonly<Record<MailChatEnrolFailure, string>> = {
  no_check: 'Your chat mailbox’s provider put no sender check on its email, so an email from this address cannot '
    + 'be told apart from a forged one there.',
  foreign_check: 'The sender check on its email was not made by your chat mailbox’s provider, so Recued cannot '
    + 'rely on it.',
  failed_check: 'Its email failed the sender check (DMARC) where it arrived. Check the address’s SPF and DKIM '
    + 'settings.',
  no_pass: 'Its email did not pass the sender check where it arrived: its provider did not sign it for that '
    + 'address’s domain.',
  expired: 'The code ran out before its email arrived.',
  too_many_attempts: 'Too many emails with a wrong code arrived from it.',
};

const durationWords = (minutes: number): string => {
  if (minutes % 1440 === 0) return minutes === 1440 ? 'a day' : `${minutes / 1440} days`;
  if (minutes % 60 === 0) return minutes === 60 ? 'an hour' : `${minutes / 60} hours`;
  return counted(minutes, 'minute');
};

export const mountMailChatDoorPanel = (opts: MountMailChatDoorPanelOptions): MailChatDoorPanelMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error('mountMailChatDoorPanel: no document available — pass `opts.document`');
  }
  const now = opts.now ?? ((): number => Date.now());
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number): unknown => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((handle: unknown): void => clearTimeout(handle as ReturnType<typeof setTimeout>));

  let state: 'loading' | 'ready' | 'error' = 'loading';
  let settings: MailChatDoorSettings | null = null;
  let mailboxes: MailChatDoorMailboxRow[] = [];
  let recent: MailChatDoorRecentRequest[] = [];
  let error: string | null = null;
  let busy = false;
  let operation: 'rules' | 'senders' | 'pause' | 'off' = 'rules';
  let rulesSaved = false;
  let disposed = false;
  let pendingRead: Promise<void> | null = null;
  let retryOffered = false;
  let retryNode: HTMLButtonElement | null = null;
  let settingsVersion = 0;
  // Drafts belong to this mailbox until their corresponding save succeeds.
  let prefixDraft: { enabled: boolean; text: string } | null = null;
  let staleDraft: string | null = null;
  const editControls = new Map<string, HTMLInputElement>();
  // Switching on.
  let pickChat = '';
  const pickOwners = new Set<string>();
  let confirmed = false;
  let setupBaseline = { chat: '', owners: new Set<string>(), confirmed: false };
  const rememberSetup = (): void => {
    setupBaseline = { chat: pickChat, owners: new Set(pickOwners), confirmed };
  };
  let checks: MailChatDoorCheckResult | null = null;
  /** The owner's mailboxes already named start ticked, once. */
  let ownersSeeded = false;
  // Switched on.
  let confirmingOff = false;
  let test: MailChatTestState | null = null;
  let connection: HTMLElement | null = null;
  let activity: HTMLElement | null = null;
  let senderList: HTMLElement | null = null;
  let recentRead = 0;
  let recentFailed = false;
  let loadingRecent = false;
  /** Step 8 — the address being typed, and the look for a code's email. */
  let enrolDraft = '';
  let enrolTimer: unknown = null;
  /** ⚠ A server from before step 8 lists no addresses and refuses `enroll`:
   *  this webclient can be newer than the owner's own server. */
  let enrolSupported = true;

  /** The settings as this panel reads them, from a server of any step. */
  const normalize = (next: MailChatDoorSettings): MailChatDoorSettings => {
    if (Array.isArray((next as Partial<MailChatDoorSettings>).enrolled_senders)) return next;
    enrolSupported = false;
    return { ...next, enrolled_senders: [] };
  };

  const acceptSettings = (next: MailChatDoorSettings): void => {
    const mailboxChanged = settings?.chat_mailbox !== next.chat_mailbox || settings?.chat_address !== next.chat_address;
    const current = normalize(next);
    if (mailboxChanged || settings?.ask_prefix !== next.ask_prefix || !canTest(current)) {
      watch.stop();
      test = null;
    }
    if (mailboxChanged) {
      recentRead++;
      recent = [];
      recentFailed = loadingRecent = confirmingOff = rulesSaved = false;
      prefixDraft = null;
      staleDraft = null;
      enrolDraft = '';
      rememberSetup();
    }
    settings = current;
  };

  const el = (tag: string, text?: string): HTMLElement => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const hint = (text: string): HTMLElement => {
    const p = el('p', text);
    p.className = 'mcd-hint';
    return p;
  };
  const button = (text: string, attr: string, onClick: () => void, kind = 'secondary'): HTMLButtonElement => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = `rx-btn rx-btn-${kind} rx-btn-sm`;
    b.textContent = text;
    b.disabled = busy;
    b.setAttribute(attr, '');
    b.addEventListener('click', onClick);
    return b;
  };
  const time = (ms: number): string => {
    const options: Intl.DateTimeFormatOptions = {
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      ...(opts.timeZone !== undefined ? { timeZone: opts.timeZone } : {}),
    };
    return new Intl.DateTimeFormat(opts.locale ?? 'en-GB', options).format(ms);
  };
  const addressOf = (slug: string): string =>
    mailboxes.find((row) => row.slug === slug)?.account_email ?? slug;
  const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

  // ── reads and writes ──────────────────────────────────────────────────────

  const loadRecent = async (): Promise<void> => {
    const id = ++recentRead;
    loadingRecent = true;
    try {
      const { requests } = await opts.runRecent();
      if (disposed || id !== recentRead) return;
      recent = [...requests];
      recentFailed = false;
    } catch {
      if (!disposed && id === recentRead) recentFailed = true;
    } finally {
      if (id === recentRead) loadingRecent = false;
    }
  };

  const save = async (patch: MailChatDoorSetArgs): Promise<boolean> => {
    if (busy) return false;
    busy = true;
    operation = patch.enroll || patch.unenroll ? 'senders' : patch.resume ? 'pause'
      : patch.chat_mailbox === null ? 'off' : 'rules';
    error = null;
    rulesSaved = false;
    render();
    try {
      const next = await opts.runSet(patch);
      if (disposed) return false;
      settingsVersion += 1;
      acceptSettings(next);
      if (patch.ask_prefix !== undefined) {
        prefixDraft = null;
        rulesSaved = true;
      }
      if (patch.stale_after_minutes !== undefined) staleDraft = null;
      return true;
    } catch (err) {
      if (disposed) return false;
      error = message(err);
      return false;
    } finally {
      busy = false;
      if (!disposed) render();
    }
  };

  /** Switching on needs the chat mailbox, and P20's word for any mailbox of the
   *  owner's picked. None picked is a door for added addresses (step 8). */
  const canTurnOn = (): boolean => pickChat !== '' && (pickOwners.size === 0 || confirmed);

  const turnOn = async (): Promise<void> => {
    if (busy || !canTurnOn()) return;
    busy = true;
    error = null;
    checks = null;
    let enabled = false;
    render();
    const owner_mailboxes = [...pickOwners];
    try {
      const result = await opts.runCheck({ chat_mailbox: pickChat, owner_mailboxes });
      if (disposed) return;
      checks = result;
      if (result.ready) {
        const next = await opts.runSet({ chat_mailbox: pickChat, owner_mailboxes });
        if (disposed) return;
        settingsVersion += 1;
        acceptSettings(next);
        checks = null;
        enabled = true;
      }
    } catch (err) {
      if (disposed) return;
      error = message(err);
    } finally {
      busy = false;
      if (!disposed) {
        render();
        if (enabled && settings?.chat_mailbox && connection !== null) {
          if (canTest(settings)) watch.start(settings);
          // Only take focus after setup if it has not moved elsewhere.
          if (!doc.activeElement || doc.activeElement === doc.body || doc.activeElement === opts.host.parentElement) {
            connection.focus?.({ preventScroll: true });
            connection.scrollIntoView?.({ block: 'start' });
          }
        }
      }
    }
  };

  // ── step 8: addresses Recued does not read ────────────────────────────────

  const isPending = (sender: MailChatEnrolledSender): boolean => sender.state === 'pending';

  const stopEnrolWatch = (): void => {
    if (enrolTimer !== null) clearTimer(enrolTimer);
    enrolTimer = null;
  };

  /** While a code waits for its email, look again every few seconds. */
  const watchEnrolment = (): void => {
    stopEnrolWatch();
    if (disposed || settings === null || !settings.enrolled_senders.some(isPending)) return;
    enrolTimer = setTimer(() => {
      enrolTimer = null;
      // A look already on its way when the panel closed asks nothing.
      if (disposed) return;
      void (async () => {
        const version = settingsVersion;
        try {
          const next = await opts.runGet();
          if (disposed) return;
          if (version === settingsVersion) {
            const before = settings;
            acceptSettings(next);
            if (!busy && settings !== null && before !== null) {
              if (before.chat_mailbox !== next.chat_mailbox || before.chat_address !== next.chat_address
                || before.ask_prefix !== next.ask_prefix || before.stale_after_minutes !== next.stale_after_minutes
                || before.paused_at !== next.paused_at || before.owner_mailboxes.join() !== next.owner_mailboxes.join()) {
                render();
              } else if (JSON.stringify(before.enrolled_senders) !== JSON.stringify(settings.enrolled_senders)) {
                renderSenders(settings);
                renderConnection(settings);
              }
            }
          }
        } catch {
          // The last view stays: a failed look is not "nothing arrived".
        }
        watchEnrolment();
      })();
    }, MAIL_CHAT_DOOR_TEST_POLL_MS);
  };

  const enrol = async (address: string): Promise<void> => {
    const bare = address.trim().toLowerCase();
    if (!isMailChatEnrollableAddress(bare)) {
      operation = 'senders';
      error = 'Enter an email address, such as me@example.com.';
      render();
      return;
    }
    if (await save({ enroll: bare })) {
      enrolDraft = '';
      watchEnrolment();
      render();
    }
  };

  const canTest = (current: MailChatDoorSettings): boolean =>
    current.chat_mailbox !== null && current.paused_at === null
    && (current.owner_mailboxes.length > 0 || current.enrolled_senders.some(sender => sender.state === 'confirmed'));

  const watch = createMailChatTest({
    read: opts.runRecent, now, setTimer, clearTimer,
    update(next, requests) {
      if (disposed || !settings) return;
      const opening = test?.phase === 'preparing' && next.phase === 'waiting';
      const changed = JSON.stringify(next) !== JSON.stringify(test);
      test = next;
      if (changed) renderConnection(settings);
      if (opening && connection?.contains?.(doc.activeElement)) {
        connection.scrollIntoView?.({ block: 'nearest' });
      }
      if (requests !== undefined) {
        recentRead++;
        const redraw = recentFailed || loadingRecent || JSON.stringify(requests) !== JSON.stringify(recent);
        recentFailed = loadingRecent = false;
        recent = [...requests];
        if (redraw) renderActivity();
      }
    },
  });

  // ── rendering ─────────────────────────────────────────────────────────────

  const renderError = (into: HTMLElement): void => {
    if (error === null) return;
    const p = el('p', error);
    p.setAttribute(MAIL_CHAT_DOOR_ERROR_ATTR, '');
    p.setAttribute('role', 'alert');
    into.appendChild(p);
    if (retryOffered) renderReadRetry(into);
  };

  const renderChecks = (into: HTMLElement): void => {
    if (checks === null) return;
    const list = el('ul');
    for (const check of checks.checks) {
      const item = el('li');
      item.setAttribute(MAIL_CHAT_DOOR_CHECK_ATTR, check.slug);
      item.setAttribute(MAIL_CHAT_DOOR_CHECK_STATUS_ATTR, check.status);
      const mark = check.status === 'pass' ? '✓' : check.status === 'fail' ? '✗' : '…';
      const who = check.slug === '' ? '' : `${addressOf(check.slug)}: `;
      item.appendChild(el('span', `${mark} ${who}${check.text}`));
      list.appendChild(item);
    }
    into.appendChild(list);
    if (!checks.ready) {
      into.appendChild(hint(checks.checks.some((check) => check.status === 'fail')
        ? 'Email chat is still off. Fix what is marked ✗, then try again.'
        : 'Email chat is still off. Try again in a moment.'));
    }
  };

  const renderOff = (into: HTMLElement, heading: HTMLElement): void => {
    const setup = el('div');
    setup.className = 'mcd-editors';
    into.appendChild(setup);
    const mailboxesCard = el('section');
    mailboxesCard.className = 'mcd-card mcd-mailboxes';
    mailboxesCard.appendChild(heading);
    setup.appendChild(mailboxesCard);
    mailboxesCard.appendChild(el('p',
      'Choose where to send your questions. Recued replies in the same email thread.'));

    // The chat mailbox: one that can send, since the answers go from it.
    const chatLabel = el('label');
    chatLabel.className = 'mcd-field';
    chatLabel.appendChild(el('span', 'Chat mailbox'));
    const select = doc.createElement('select');
    select.className = 'rx-select';
    select.disabled = busy;
    select.setAttribute(MAIL_CHAT_DOOR_CHAT_PICK_ATTR, '');
    const none = doc.createElement('option');
    none.value = '';
    none.textContent = 'Pick a mailbox';
    select.appendChild(none);
    for (const row of mailboxes) {
      const option = doc.createElement('option');
      option.value = row.slug;
      option.textContent = row.send_capable === true
        ? (row.account_email ?? row.slug)
        : `${row.account_email ?? row.slug} (cannot send)`;
      option.disabled = row.send_capable !== true;
      option.selected = row.slug === pickChat;
      select.appendChild(option);
    }
    select.value = pickChat;
    select.addEventListener('change', () => {
      pickChat = select.value;
      checks = null;
      render();
    });
    chatLabel.appendChild(select);
    mailboxesCard.appendChild(chatLabel);
    mailboxesCard.appendChild(hint('Recued answers from this mailbox, so it must be one it can send from. It can be one of '
      + 'your own: tick it under Your mailboxes too, and you write to yourself. Otherwise use a mailbox only for '
      + 'this: its mail stops being treated as yours.'));
    if (mailboxes.length === 0) {
      mailboxesCard.appendChild(hint('No mailbox is connected yet. Connect the chat mailbox and your own first.'));
    }

    // The owner's mailboxes: the Sent folders that prove an email is theirs.
    const owners = el('fieldset');
    owners.appendChild(el('legend', 'Your mailboxes'));
    for (const row of mailboxes) {
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.checked = pickOwners.has(row.slug);
      box.disabled = busy;
      box.setAttribute(MAIL_CHAT_DOOR_OWNER_PICK_ATTR, row.slug);
      box.addEventListener('change', () => {
        confirmed = false;
        if (pickOwners.has(row.slug)) pickOwners.delete(row.slug);
        else pickOwners.add(row.slug);
        checks = null;
        render();
      });
      const label = el('label');
      label.className = 'rx-checkbox-row';
      label.appendChild(box);
      label.appendChild(el('span', ` ${row.account_email ?? row.slug}${row.slug === pickChat
        ? ' (the chat mailbox: you write to yourself)' : ''}`));
      owners.appendChild(label);
    }
    owners.appendChild(hint('The ones you write from. Recued knows an email to the chat mailbox is yours by '
      + 'finding it in one of these Sent folders.'));
    // §8.18 — one mailbox: what writing to yourself means.
    if (pickChat !== '' && pickOwners.has(pickChat)) {
      owners.appendChild(hint(`You write to yourself at ${addressOf(pickChat)}. Only an email to that address alone `
        + 'whose subject begins with the prefix (ask: unless you change it) starts a conversation, and the prefix '
        + 'cannot be turned off. Your other mail there stays yours: only the conversation is kept out of it.'));
    }
    if (pickOwners.size === 0) {
      owners.appendChild(hint('None picked: once email chat is on, you can add an address Recued does not read '
        + 'instead.'));
    }
    mailboxesCard.appendChild(owners);

    const consentCard = el('section');
    consentCard.className = 'mcd-card mcd-consent';
    consentCard.appendChild(el('h3', 'Before you turn it on'));
    setup.appendChild(consentCard);

    // ⛔ P20 — the owner's word that no one else sends from them.
    if (pickOwners.size > 0) renderConfirm(consentCard);

    // ⛔ P21 — where the answers are kept, said before it is switched on.
    renderDisclosure(consentCard);

    const on = button(busy ? 'Checking…' : 'Check and turn on', MAIL_CHAT_DOOR_TURN_ON_ATTR, () => { void turnOn(); },
      'primary');
    on.disabled = busy || !canTurnOn();
    consentCard.appendChild(on);
    renderChecks(consentCard);
  };

  const renderConfirm = (into: HTMLElement): void => {
    const confirm = doc.createElement('input');
    confirm.type = 'checkbox';
    confirm.checked = confirmed;
    confirm.disabled = busy;
    confirm.setAttribute(MAIL_CHAT_DOOR_CONFIRM_ATTR, '');
    confirm.addEventListener('change', () => {
      confirmed = !confirmed;
      render();
    });
    const confirmLabel = el('label');
    confirmLabel.className = 'rx-checkbox-row';
    confirmLabel.appendChild(confirm);
    confirmLabel.appendChild(el('span', ' Only I send email from these mailboxes'));
    into.appendChild(confirmLabel);
    into.appendChild(hint('Anyone else who can send from them, such as an assistant, a shared login or an app '
      + 'with send access, could ask Recued to act as you. Email chat stays off until you tick this.'));
  };

  const renderDisclosure = (into: HTMLElement): void => {
    const disclosure = el('p',
      'Recued’s answers are emails. Each one stays in the chat mailbox’s Sent folder and in your inbox, at those '
      + 'mail providers, like any email. An answer can quote anything Recued can read for you: a CRM record, a '
      + 'file, another mailbox’s mail.');
    disclosure.setAttribute(MAIL_CHAT_DOOR_DISCLOSURE_ATTR, '');
    into.appendChild(disclosure);
  };

  const testSteps = (request: MailChatDoorRecentRequest): string[] => {
    const steps = [`Arrived at ${time(request.arrived_at)} from ${request.from}.`];
    const added = settings?.enrolled_senders.some((sender) => sender.address === request.from) ?? false;
    if (request.state === 'pending') {
      return [...steps, added ? 'Checking who sent it…' : 'Looking for it in your Sent folder…'];
    }
    if (request.state !== 'proven') {
      return [...steps, REASON_WORDS[request.reason ?? ''] ?? 'Recued did not answer it.'];
    }
    if (request.proof === 'enrolled') {
      steps.push('It passed the sender check for an address you added: it is yours.');
    } else {
      steps.push('Found in your Sent folder: it is yours.');
      steps.push(request.sender_auth === 'pass'
        ? 'It passed the sender check (DMARC) where it arrived.'
        : 'The chat mailbox’s provider gave no sender check (DMARC) for it, so Recued relies on your Sent folder '
          + 'alone.');
    }
    if (request.chat === 'waiting' || request.chat === null) return [...steps, 'Waiting to start the chat…'];
    if (request.chat === 'dropped') return [...steps, `Not answered: ${request.chat_reason ?? 'chat did not take it'}.`];
    if (request.chat === 'gave_up') return [...steps, 'Recued could not start a chat for it within an hour.'];
    switch (request.answer) {
      case null:
      case 'pending':
        return [...steps, 'Recued is answering it…'];
      case 'sending':
        return [...steps, 'Sending the answer…'];
      case 'unknown':
        return [...steps, 'Recued is not sure the answer went out, and has asked you.'];
      case 'sent':
        return [...steps, `Answer sent at ${time(request.answered_at ?? request.arrived_at)}. Look for it in your inbox.`];
      case 'failed':
        return [...steps, 'The answer could not be sent. Check the chat mailbox’s connection.'];
      case 'dropped':
        return [...steps, 'The answer was not sent.'];
    }
  };

  const renderActivity = (): void => {
    const card = activity;
    if (!card) return;
    const refocus = card.contains?.(doc.activeElement);
    card.innerHTML = '';
    const header = el('div');
    header.className = 'mcd-bar';
    header.appendChild(el('h3', 'Recent emails'));
    const refreshButton = button(loadingRecent ? 'Refreshing…' : 'Refresh', 'data-recued-mail-chat-door-refresh', () => {
      if (loadingRecent || busy) return;
      const read = loadRecent();
      renderActivity();
      void read.then(() => { if (!disposed) renderActivity(); });
    });
    refreshButton.setAttribute('aria-label', 'Refresh recent emails');
    if (loadingRecent) refreshButton.setAttribute('aria-disabled', 'true');
    header.appendChild(refreshButton);
    card.appendChild(header);
    if (recentFailed) {
      const failed = hint('Could not refresh recent emails. Try refreshing again.');
      failed.setAttribute('role', 'alert');
      card.appendChild(failed);
    }
    if (recent.length > 0) {
      const list = el('ul');
      list.setAttribute(MAIL_CHAT_DOOR_RECENT_ATTR, '');
      for (const item of recent) {
        const row = el('li');
        row.appendChild(el('span', time(item.arrived_at)));
        row.appendChild(el('strong', item.from));
        const steps = testSteps(item);
        row.appendChild(el('span', steps[steps.length - 1]));
        list.appendChild(row);
      }
      card.appendChild(list);
    } else if (!recentFailed) {
      card.appendChild(hint('Emails to this mailbox will appear here with the last step Recued reached.'));
    }
    if (refocus) refreshButton.focus?.({ preventScroll: true });
  };

  const renderConnection = (current: MailChatDoorSettings): void => {
    const card = connection;
    if (!card) return;
    const owned = card.contains?.(doc.activeElement);
    const stopping = doc.activeElement?.hasAttribute?.('data-recued-mail-chat-door-test-stop');
    card.innerHTML = '';
    const chat = current.chat_address ?? current.chat_mailbox ?? '';
    const owners = [
      ...current.owner_mailboxes.map(slug => slug === current.chat_mailbox ? chat : addressOf(slug)),
      ...current.enrolled_senders.filter(sender => sender.state === 'confirmed').map(sender => sender.address),
    ];
    const self = isMailChatOneMailbox(current) && owners.length === 1;
    const bar = el('div');
    bar.className = 'mcd-bar';
    const identity = el('div');
    identity.className = 'mcd-identity';
    const paused = current.paused_at !== null;
    const status = el('span', paused ? 'Paused' : owners.length === 0 ? 'Needs a sender' : 'On');
    status.className = canTest(current) ? 'mcd-status mcd-on' : 'mcd-status';
    identity.appendChild(status);
    identity.appendChild(el('h3', chat));
    bar.appendChild(identity);
    card.appendChild(bar);
    if (canTest(current) && test === null) {
      bar.appendChild(button('Test email', MAIL_CHAT_DOOR_TEST_START_ATTR, () => {
        card.focus?.({ preventScroll: true });
        watch.start(current);
      }, 'primary'));
    }
    const facts = el('div');
    facts.className = 'mcd-facts';
    const fact = (label: string, text: string): void => {
      const pair = el('div');
      pair.appendChild(el('span', label));
      pair.appendChild(el('strong', text));
      facts.appendChild(pair);
    };
    if (owners.length > 0) fact('Write from', self ? 'Yourself at this mailbox' : owners.join(' or '));
    fact('Saved prefix', current.ask_prefix ?? 'None required');
    card.appendChild(facts);
    if (current.paused_at !== null) {
      const notice = el('div');
      notice.setAttribute(MAIL_CHAT_DOOR_PAUSED_ATTR, '');
      notice.appendChild(el('p',
        `Paused since ${time(current.paused_at)}: more than ${MAIL_CHAT_BURST_MAX} of your emails reached the chat `
        + 'mailbox within a minute. Recued won’t answer mail that arrives while paused. Check for a repeating '
        + 'mail rule or an app resending its outbox before resuming.'));
      notice.appendChild(button('Resume', MAIL_CHAT_DOOR_RESUME_ATTR, () => { void save({ resume: true }); }, 'primary'));
      card.appendChild(notice);
    } else if (owners.length === 0) {
      card.appendChild(hint('Add and confirm a sender below before testing. To choose your own mailboxes, turn email chat off and on again.'));
      if (enrolSupported) card.appendChild(button('Add a sender', 'data-recued-mail-chat-door-add-sender', () => {
        editControls.get(MAIL_CHAT_DOOR_ENROL_INPUT_ATTR)?.focus?.();
      }, 'primary'));
    } else if (test !== null) {
      renderTest(card, current, chat, owners, self, test);
    }
    if (operation === 'pause') renderError(card);
    if (owned) {
      const target = (stopping && test?.phase !== 'waiting'
        ? card.querySelector?.<HTMLElement>('[data-recued-mail-chat-door-test-stop]') : null)
        ?? card.querySelector?.<HTMLElement>('button:not(:disabled)') ?? card;
      target.focus?.({ preventScroll: true });
    }
  };

  const renderTest = (card: HTMLElement, current: MailChatDoorSettings, chat: string, owners: string[],
    self: boolean, result: MailChatTestState): void => {
    const box = el('div');
    box.className = 'mcd-test';
    box.setAttribute('data-recued-mail-chat-door-test-state', result.phase);
    const actions = el('div');
    actions.className = 'mcd-row';
    const announce = (text: string, failed = false): void => {
      const title = el('h4', text);
      title.setAttribute('role', failed ? 'alert' : 'status');
      box.appendChild(title);
    };
    const restart = (label: string): void => {
      actions.appendChild(button(label, MAIL_CHAT_DOOR_TEST_START_ATTR, () => watch.start(current), 'primary'));
    };
    if (result.phase === 'preparing') {
      announce(result.code ? 'Reconnecting…' : 'Preparing your email test…');
    } else if (result.phase === 'legacy') {
      announce('This server can only show recent emails.');
      box.appendChild(el('p', 'Update the server to track one test. Until then, send an email with the saved prefix and refresh Recent emails to check the result.'));
    } else if (result.phase === 'unavailable') {
      announce(result.code ? 'Could not check your test.' : 'Could not start the test.', true);
      box.appendChild(el('p', result.code ? 'Retry to check the same email. You don’t need to send it again.'
        : 'Check the connection and retry before sending an email.'));
      actions.appendChild(button('Retry', MAIL_CHAT_DOOR_TEST_START_ATTR, () => watch.retry(current), 'primary'));
    } else if (result.phase === 'changed') {
      announce('The mailbox settings changed. Reload them before testing again.', true);
      actions.appendChild(button('Reload settings', MAIL_CHAT_DOOR_TEST_START_ATTR, () => {
        if (pendingRead === null) void refresh().then(() => {
          if (!disposed && state === 'ready' && test === result) {
            stopWatching();
          }
        });
      }));
    } else if (result.phase === 'expired') {
      announce('This test has ended.');
      box.appendChild(el('p', 'The watch expires after 15 minutes or when the server restarts. Check Recent emails for late replies or start a new test.'));
      restart('Test again');
    } else if (result.request !== null) {
      const request = result.request;
      const finished = result.phase === 'finished';
      const failed = finished && request.answer !== 'sent';
      announce(finished ? failed ? 'Test stopped before a reply was sent' : 'Test reply sent' : 'Test email received', failed);
      const list = el('ol');
      for (const step of testSteps(request)) {
        const item = el('li', step);
        item.setAttribute(MAIL_CHAT_DOOR_TEST_STEP_ATTR, '');
        list.appendChild(item);
      }
      box.appendChild(list);
      if (finished) restart('Test again');
    } else if (result.code) {
      announce('Waiting for your email…');
      const instruction = self
        ? `Send an email to yourself, ${chat}, with the subject below.`
        : `From ${owners.join(' or ')}, send an email to ${chat} with the subject below.`;
      box.appendChild(el('p', instruction));
      const subject = mailChatTestSubject(current.ask_prefix, result.code);
      const row = el('div');
      row.className = 'mcd-subject';
      const code = el('code', subject);
      code.setAttribute('data-recued-mail-chat-door-test-subject', '');
      row.appendChild(code);
      const copy = button('Copy subject', 'data-recued-mail-chat-door-test-copy', () => {
        void (async () => {
          try {
            const clipboard = doc.defaultView?.navigator.clipboard;
            if (!clipboard) throw new Error('Clipboard unavailable');
            await clipboard.writeText(subject);
            copy.textContent = 'Copied';
          } catch {
            if (!copy.isConnected) return;
            const selection = doc.defaultView?.getSelection();
            selection?.selectAllChildren(code);
            copy.textContent = 'Copy manually';
          }
        })();
      });
      copy.setAttribute('aria-live', 'polite');
      row.appendChild(copy);
      box.appendChild(row);
      box.appendChild(hint(result.hint
        ? 'No match yet. Check the sender, destination and full subject, including the code.'
        : 'Use the whole subject in a new email. Recued will watch for 15 minutes.'));
    }
    if (result.phase !== 'changed') {
      actions.appendChild(button(['legacy', 'finished', 'expired'].includes(result.phase) ? 'Close' : 'Stop watching',
        'data-recued-mail-chat-door-test-stop', stopWatching));
    }
    box.appendChild(actions);
    card.appendChild(box);
  };

  const stopWatching = (): void => {
    watch.stop();
    test = null;
    if (settings) renderConnection(settings);
  };

  const renderSenders = (current: MailChatDoorSettings): void => {
    if (!senderList) return;
    senderList.innerHTML = '';
    senderList.hidden = current.enrolled_senders.length === 0;
    const chat = current.chat_address ?? current.chat_mailbox ?? '';
    if (current.enrolled_senders.length > 0) {
      const list = el('ul');
      for (const sender of current.enrolled_senders) {
        const item = el('li');
        item.setAttribute(MAIL_CHAT_DOOR_ENROL_SENDER_ATTR, sender.address);
        item.setAttribute(MAIL_CHAT_DOOR_ENROL_STATE_ATTR, sender.state);
        const name = el('strong', sender.address);
        name.className = 'mcd-address';
        item.appendChild(name);
        if (sender.state === 'pending' && sender.code !== null) {
          const instruction = el('p');
          instruction.appendChild(el('span', `From ${sender.address}, send an email to ${chat} with this in the subject: `));
          const code = el('strong', sender.code);
          code.setAttribute(MAIL_CHAT_DOOR_ENROL_CODE_ATTR, '');
          instruction.appendChild(code);
          item.appendChild(instruction);
          item.appendChild(hint(sender.expires_at !== null
            ? `Waiting for it. The code works until ${time(sender.expires_at)}.`
            : 'Waiting for it.'));
          item.appendChild(button('Cancel', MAIL_CHAT_DOOR_ENROL_REMOVE_ATTR, () => {
            void save({ unenroll: sender.address });
          }));
        } else if (sender.state === 'confirmed') {
          // The provider, not the host it was seen on: any of its hosts checks.
          item.appendChild(el('p', `Added. Each email from it must pass the sender check by ${
            sender.checked_by === '' || sender.checked_by === null ? 'Microsoft' : mailChatCheckerOrg(sender.checked_by)}.`));
          item.appendChild(button('Remove', MAIL_CHAT_DOOR_ENROL_REMOVE_ATTR, () => {
            void save({ unenroll: sender.address });
          }));
        } else {
          item.appendChild(el('p', `Not added. ${ENROL_FAILURE_WORDS[sender.failure ?? 'no_pass']}`));
          const row = el('div');
          row.className = 'mcd-row';
          row.appendChild(button('Send a new code', MAIL_CHAT_DOOR_ENROL_RETRY_ATTR, () => { void enrol(sender.address); }));
          row.appendChild(button('Remove', MAIL_CHAT_DOOR_ENROL_REMOVE_ATTR, () => {
            void save({ unenroll: sender.address });
          }));
          item.appendChild(row);
        }
        list.appendChild(item);
      }
      senderList.appendChild(list);
    }
  };

  /** Step 8 — the addresses Recued does not read: each one's state, and
   *  adding another. */
  const renderEnrolment = (into: HTMLElement, current: MailChatDoorSettings): void => {
    const section = el('section');
    section.className = 'mcd-card';
    section.setAttribute(MAIL_CHAT_DOOR_ENROL_ATTR, '');
    section.appendChild(el('h3', 'Other sender addresses'));
    section.appendChild(hint('Write from a mailbox Recued doesn’t read. Send a code from that address once so '
      + 'Recued can verify it with your chat mailbox’s provider.'));
    senderList = el('div');
    section.appendChild(senderList);
    renderSenders(current);
    const input = doc.createElement('input');
    input.type = 'email';
    input.className = 'rx-input';
    input.placeholder = 'you@example.com';
    input.value = enrolDraft;
    input.disabled = busy;
    input.setAttribute(MAIL_CHAT_DOOR_ENROL_INPUT_ATTR, '');
    editControls.set(MAIL_CHAT_DOOR_ENROL_INPUT_ATTR, input);
    input.addEventListener('input', () => { enrolDraft = input.value; });
    const label = el('label');
    label.className = 'mcd-field';
    label.appendChild(el('span', 'Add an address'));
    label.appendChild(input);
    section.appendChild(label);
    section.appendChild(button(busy && operation === 'senders' ? 'Updating…' : 'Add',
      MAIL_CHAT_DOOR_ENROL_ADD_ATTR, () => { void enrol(input.value); }));
    if (operation === 'senders') renderError(section);
    section.appendChild(hint('Anyone your provider allows to send as this address could write to your chat. '
      + 'Only add addresses you control.'));
    into.appendChild(section);
  };

  const renderOn = (into: HTMLElement, current: MailChatDoorSettings, heading: HTMLElement): void => {
    connection = el('section');
    connection.className = 'mcd-card mcd-connection';
    connection.setAttribute(MAIL_CHAT_DOOR_TEST_ATTR, '');
    connection.setAttribute('tabindex', '-1');
    connection.setAttribute('aria-label', 'Mailbox and email test');
    into.appendChild(connection);
    renderConnection(current);

    const editors = el('div');
    editors.className = 'mcd-editors';
    into.appendChild(editors);
    const rulesCard = el('section');
    rulesCard.className = 'mcd-card mcd-rules';
    const ruleHeader = el('div');
    ruleHeader.className = 'mcd-bar';
    ruleHeader.appendChild(heading);
    rulesCard.appendChild(ruleHeader);
    editors.appendChild(rulesCard);
    const chat = current.chat_address ?? current.chat_mailbox ?? '';
    const oneMailbox = isMailChatOneMailbox(current);

    // The settings.
    const prefixOn = doc.createElement('input');
    prefixOn.type = 'checkbox';
    prefixOn.checked = oneMailbox || (prefixDraft?.enabled ?? current.ask_prefix !== null);
    // One mailbox: always on, or every email the owner writes to themselves
    // would start a conversation (the server refuses it off).
    prefixOn.disabled = busy || oneMailbox;
    prefixOn.setAttribute(MAIL_CHAT_DOOR_PREFIX_ON_ATTR, '');
    editControls.set(MAIL_CHAT_DOOR_PREFIX_ON_ATTR, prefixOn);
    const prefix = doc.createElement('input');
    prefix.type = 'text';
    prefix.className = 'rx-input';
    prefix.value = prefixDraft?.text ?? current.ask_prefix ?? MAIL_CHAT_ASK_PREFIX_DEFAULT;
    prefix.disabled = busy || !prefixOn.checked;
    prefix.setAttribute(MAIL_CHAT_DOOR_PREFIX_ATTR, '');
    prefix.setAttribute('aria-label', 'Subject prefix');
    editControls.set(MAIL_CHAT_DOOR_PREFIX_ATTR, prefix);
    const markEditing = (): void => {
      if (!rulesSaved) return;
      rulesSaved = false;
      saveButton.textContent = 'Save';
    };
    const keepPrefixDraft = (): void => {
      markEditing();
      prefixDraft = { enabled: prefixOn.checked, text: prefix.value };
    };
    prefix.addEventListener('input', keepPrefixDraft);
    prefixOn.addEventListener('change', () => {
      keepPrefixDraft();
      prefix.disabled = busy || !prefixOn.checked;
    });
    const prefixLabel = el('label');
    prefixLabel.className = 'rx-checkbox-row mcd-prefix-row';
    prefixLabel.appendChild(prefixOn);
    prefixLabel.appendChild(el('span', 'Require a subject prefix for new conversations'));
    rulesCard.appendChild(prefixLabel);
    rulesCard.appendChild(prefix);
    rulesCard.appendChild(hint(oneMailbox
      ? 'You write to yourself, so the prefix stays on. Replies in the same thread need no prefix.'
      : 'Replies need no prefix. Turning this off lets any new email start a chat, including forwarded mail.'));

    const stale = doc.createElement('input');
    stale.type = 'number';
    stale.className = 'rx-input';
    stale.value = staleDraft ?? String(current.stale_after_minutes);
    stale.disabled = busy;
    stale.setAttribute('min', String(MAIL_CHAT_STALE_AFTER_MINUTES_MIN));
    stale.setAttribute('max', String(MAIL_CHAT_STALE_AFTER_MINUTES_MAX));
    stale.setAttribute(MAIL_CHAT_DOOR_STALE_ATTR, '');
    editControls.set(MAIL_CHAT_DOOR_STALE_ATTR, stale);
    stale.addEventListener('input', () => { markEditing(); staleDraft = stale.value; });
    const staleLabel = el('label');
    staleLabel.className = 'mcd-stale-field';
    staleLabel.appendChild(el('span', 'An email is late after'));
    const duration = el('span');
    duration.className = 'mcd-duration';
    duration.appendChild(stale);
    duration.appendChild(el('span', 'minutes'));
    staleLabel.appendChild(duration);
    rulesCard.appendChild(staleLabel);
    rulesCard.appendChild(hint(`Now ${durationWords(current.stale_after_minutes)}. Recued sends a short reply `
      + 'to late emails without acting on them, even after a restart.'));

    const saveLabel = busy && operation === 'rules' ? 'Saving…' : rulesSaved ? 'Saved' : 'Save';
    const saveButton = button(saveLabel, MAIL_CHAT_DOOR_SAVE_ATTR, () => {
      operation = 'rules';
      keepPrefixDraft();
      staleDraft = stale.value;
      const minutes = Number(stale.value);
      if (!isMailChatStaleAfterMinutes(minutes)) {
        error = `Enter whole minutes from ${MAIL_CHAT_STALE_AFTER_MINUTES_MIN} to ${MAIL_CHAT_STALE_AFTER_MINUTES_MAX}.`;
        render();
        return;
      }
      const text = prefix.value.trim();
      const withPrefix = prefixOn.checked || oneMailbox;
      if (withPrefix && !isMailChatAskPrefix(text)) {
        error = 'Enter a prefix of 1 to 32 characters, such as ask:';
        render();
        return;
      }
      void save({ ask_prefix: withPrefix ? text : null, stale_after_minutes: minutes });
    });
    saveButton.setAttribute('aria-label', 'Save conversation rules');
    ruleHeader.appendChild(saveButton);
    if (operation === 'rules') renderError(rulesCard);

    if (enrolSupported) renderEnrolment(editors, current);
    activity = el('section');
    activity.className = 'mcd-card mcd-activity';
    into.appendChild(activity);
    renderActivity();

    const offCard = el('section');
    offCard.className = 'mcd-card mcd-turn-off';
    offCard.appendChild(el('h3', 'Turn off email chat'));
    into.appendChild(offCard);
    if (operation === 'off') renderError(offCard);
    offCard.appendChild(hint('Previous replies stay in the chat mailbox’s Sent folder and in your inbox.'));
    if (!confirmingOff) {
      offCard.appendChild(button('Turn off email chat', MAIL_CHAT_DOOR_TURN_OFF_ATTR, () => {
        confirmingOff = true;
        render();
      }));
    } else {
      offCard.appendChild(el('p', (oneMailbox
        ? `Turn off email chat? Recued stops answering the emails you write to yourself at ${chat}. `
        : `Turn off email chat? Recued stops answering ${chat}, and its mail is treated as yours again. `)
        + 'To change the mailboxes, turn it off and on again: the addresses you added stay added for this chat '
        + 'mailbox.'));
      const actions = el('div');
      actions.className = 'mcd-row';
      offCard.appendChild(actions);
      actions.appendChild(button('Turn off', MAIL_CHAT_DOOR_TURN_OFF_CONFIRM_ATTR, () => {
        void save({ chat_mailbox: null });
      }, 'danger'));
      actions.appendChild(button('Keep it on', MAIL_CHAT_DOOR_KEEP_ON_ATTR, () => {
        confirmingOff = false;
        render();
      }));
    }
  };

  const renderReadRetry = (into: HTMLElement = opts.host): void => {
    const retry = button(pendingRead === null ? 'Retry Email chat settings' : 'Retrying…',
      MAIL_CHAT_DOOR_RETRY_ATTR, () => { void refresh(); });
    if (pendingRead !== null) {
      retry.setAttribute('aria-disabled', 'true');
      retry.setAttribute('aria-busy', 'true');
    }
    retryNode = retry;
    into.appendChild(retry);
  };

  const render = (): void => {
    if (disposed) return;
    const ownedRetry = retryNode !== null && doc.activeElement === retryNode;
    const editing = [...editControls].find(([, node]) => node === doc.activeElement);
    const selection = editing === undefined ? null : {
      start: editing[1].selectionStart, end: editing[1].selectionEnd, direction: editing[1].selectionDirection,
    };
    editControls.clear();
    connection = activity = senderList = null;
    retryNode = null;
    opts.host.innerHTML = '';
    opts.host.setAttribute(MAIL_CHAT_DOOR_PANEL_ATTR, '');
    opts.host.setAttribute(MAIL_CHAT_DOOR_STATE_ATTR, state === 'ready' && settings !== null
      ? (settings.chat_mailbox === null ? 'off' : 'on')
      : state);
    const heading = el('h3', settings === null ? 'Email chat settings'
      : settings.chat_mailbox === null ? 'Mailboxes' : 'Conversation rules');
    heading.setAttribute('tabindex', '-1');
    if (state === 'loading') {
      opts.host.appendChild(heading);
      const status = el('p', retryOffered ? 'Retrying Email chat settings…' : 'Loading…');
      status.setAttribute('role', 'status');
      opts.host.appendChild(status);
      if (retryOffered) renderReadRetry();
    } else if (settings === null) {
      opts.host.appendChild(heading);
      const p = el('p', error ?? 'Could not read the email chat settings.');
      p.setAttribute(MAIL_CHAT_DOOR_ERROR_ATTR, '');
      p.setAttribute('role', 'alert');
      opts.host.appendChild(p);
      renderReadRetry();
    } else if (settings.chat_mailbox === null) {
      renderOff(opts.host, heading);
      renderError(opts.host);
    } else {
      renderOn(opts.host, settings, heading);
    }
    if (ownedRetry) {
      const target = retryNode ?? opts.host.querySelector?.<HTMLElement>(
        'select:not(:disabled), input:not(:disabled), button:not(:disabled)',
      ) ?? heading;
      target.focus?.({ preventScroll: true });
    } else if (editing !== undefined) {
      // Capture the current owner at each paint: a delayed read cannot reclaim
      // focus after the owner has moved to another field or outside the panel.
      const target = editControls.get(editing[0]);
      if (target !== undefined && !target.disabled) {
        target.focus?.({ preventScroll: true });
        if (selection?.start != null && selection.end != null) {
          target.setSelectionRange?.(selection.start, selection.end, selection.direction ?? undefined);
        }
      }
    }
  };

  const refresh = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (pendingRead !== null) return pendingRead;
    if (settings === null) { state = 'loading'; error = null; }
    const version = settingsVersion;
    pendingRead = (async () => {
      try {
        // Keep the batch owned until both reads settle, including when one fails
        // before the other answers. A retry must not overlap that remaining read.
        const [got, mail] = await Promise.allSettled([
          Promise.resolve().then(() => opts.runGet()),
          Promise.resolve().then(() => opts.runListMailboxes()),
        ]);
        if (got.status === 'rejected') throw got.reason;
        if (mail.status === 'rejected') throw mail.reason;
        const next = got.value;
        const listed = mail.value;
        if (disposed || version !== settingsVersion) return;
        // A server from before the door answers with nothing.
        if (next === null || typeof next !== 'object' || !('chat_mailbox' in next)) {
          throw new Error('This server does not have email chat yet. Update Recued to use it.');
        }
        acceptSettings(next);
        mailboxes = [...(listed?.instances ?? [])].filter(row => mailAccountCanReceive(row) && mailAccountHasSentSource(row));
        if (!ownersSeeded) {
          ownersSeeded = true;
          for (const slug of next.owner_mailboxes) if (mailboxes.some((row) => row.slug === slug)) pickOwners.add(slug);
          rememberSetup();
        }
        if (next.chat_mailbox !== null) await loadRecent();
        if (disposed || version !== settingsVersion) return;
        state = 'ready';
        rulesSaved = false;
        error = null;
        retryOffered = false;
        watchEnrolment();
      } catch (err) {
        if (disposed || version !== settingsVersion) return;
        state = 'error';
        operation = 'rules';
        error = message(err);
        retryOffered = true;
      }
    })().finally(() => {
      pendingRead = null;
      if (!disposed) render();
    });
    if (settings === null || retryOffered) render();
    return pendingRead;
  };

  render();
  void refresh();

  return {
    getState: () => state,
    getError: () => error,
    hasInFlightWork: () => !disposed && busy,
    hasUnsavedChanges: () => {
      if (disposed || settings === null) return false;
      if (settings.chat_mailbox === null) {
        return pickChat !== setupBaseline.chat || confirmed !== setupBaseline.confirmed
          || pickOwners.size !== setupBaseline.owners.size
          || [...setupBaseline.owners].some(slug => !pickOwners.has(slug));
      }
      const prefix = prefixDraft === null ? settings.ask_prefix
        : (prefixDraft.enabled || isMailChatOneMailbox(settings) ? prefixDraft.text.trim() : null);
      return prefix !== settings.ask_prefix
        || (staleDraft !== null && staleDraft !== String(settings.stale_after_minutes))
        || enrolDraft !== '';
    },
    refresh,
    dispose: () => {
      disposed = true;
      retryNode = null;
      editControls.clear();
      watch.stop();
      stopEnrolWatch();
    },
  };
};

export const MAIL_CHAT_DOOR_PANEL_STYLES = `
[${MAIL_CHAT_DOOR_PANEL_ATTR}] {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 18px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--fg);
  font-size: 13px;
  max-width: 72ch;
}
[${MAIL_CHAT_DOOR_PANEL_ATTR}] h3,
[${MAIL_CHAT_DOOR_PANEL_ATTR}] h4 {
  margin: 0;
  font-weight: 600;
}
[${MAIL_CHAT_DOOR_PANEL_ATTR}] h3 { font-size: 14px; }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] h4 { font-size: 13px; margin-top: 6px; }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] p { margin: 0; }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] label {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
[${MAIL_CHAT_DOOR_PANEL_ATTR}] fieldset {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
}
[${MAIL_CHAT_DOOR_PANEL_ATTR}] legend { padding: 0 4px; font-weight: 600; }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] .mcd-hint {
  color: var(--fg-muted);
  font-size: 12px;
  max-width: 64ch;
}
[${MAIL_CHAT_DOOR_PANEL_ATTR}] .mcd-nowrap { white-space: nowrap; }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] .mcd-address { overflow-wrap: anywhere; }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] .mcd-row { display: flex; flex-wrap: wrap; gap: 6px; }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] [${MAIL_CHAT_DOOR_ENROL_ATTR}] {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
[${MAIL_CHAT_DOOR_PANEL_ATTR}] [${MAIL_CHAT_DOOR_ENROL_ATTR}] ul { padding-left: 0; list-style: none; gap: 8px; }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] [${MAIL_CHAT_DOOR_ENROL_SENDER_ATTR}] {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
}
[${MAIL_CHAT_DOOR_PANEL_ATTR}] [${MAIL_CHAT_DOOR_ENROL_STATE_ATTR}="failed"] p { color: var(--danger); }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] [${MAIL_CHAT_DOOR_ENROL_CODE_ATTR}] {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 15px;
  letter-spacing: 0.12em;
  white-space: nowrap;
}
[${MAIL_CHAT_DOOR_PANEL_ATTR}] input[type="email"] { width: 100%; max-width: 32ch; box-sizing: border-box; }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] input[type="text"] { width: 8em; }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] input[type="number"] { width: 5.5em; }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] button { align-self: flex-start; }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] [${MAIL_CHAT_DOOR_DISCLOSURE_ATTR}] {
  padding: 8px 10px;
  border-left: 3px solid var(--accent, var(--border));
  background: var(--surface-sunk, var(--bg));
}
[${MAIL_CHAT_DOOR_PANEL_ATTR}] ul,
[${MAIL_CHAT_DOOR_PANEL_ATTR}] ol {
  margin: 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
[${MAIL_CHAT_DOOR_PANEL_ATTR}] [${MAIL_CHAT_DOOR_CHECK_STATUS_ATTR}="fail"] { color: var(--danger); }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] [${MAIL_CHAT_DOOR_CHECK_STATUS_ATTR}="unknown"] { color: var(--fg-muted); }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] [${MAIL_CHAT_DOOR_RECENT_ATTR}] { color: var(--fg-muted); font-size: 12px; }
[${MAIL_CHAT_DOOR_PANEL_ATTR}] [${MAIL_CHAT_DOOR_PAUSED_ATTR}] {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 4px;
  background: var(--danger-bg);
  color: var(--danger);
}
[${MAIL_CHAT_DOOR_PANEL_ATTR}] [${MAIL_CHAT_DOOR_ERROR_ATTR}] {
  padding: 6px 8px;
  background: var(--danger-bg);
  color: var(--danger);
  border-radius: 4px;
  font-size: 12px;
}
[${MAIL_CHAT_DOOR_PANEL_ATTR}] input:disabled,
[${MAIL_CHAT_DOOR_PANEL_ATTR}] select:disabled,
[${MAIL_CHAT_DOOR_PANEL_ATTR}] button:disabled {
  opacity: 0.55;
}
` + '\n' + EMAIL_CHAT_WORKSPACE_STYLES;
