import { createMailAttachmentsSurface, MAIL_ATTACHMENTS_STYLES, type MailAttachmentsCaller } from './mail-attachments-surface.js';
import { createMailFind, MAIL_FIND_STYLES } from './mail-find.js';
import type { FilePreviewCallers } from '../files/file-preview.js';
import type {
  CollectionRecord, MailConversationItem, MailConversationRequest, MailConversationSnapshot,
  MailMessageRef, MailMessageSnapshot, MailMessageState, MailMessageStateChange, MailMessageStateResult, MailDraft, MailDraftSummary,
} from '@recued/contracts';
import { deriveReplyAllValues, deriveForwardValues, normalizeMailReplyMessageId } from '@recued/contracts';
import { e, formatClientDateTime, MAIL_COMPOSE_STYLES, renderActionIcon } from '@recued/ui-shared';
import { mountMailCompose, type MailComposeDeps, type MailComposeMount, type MailComposeSubmitOutcome } from '../mail/mail-compose-host.js';
import type { MailRecoveryEntry } from '../mail/compose-recovery.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { COLLECTION_DETAIL_HEADING_ATTR } from './collection-explorer.js';
import type { SelectedContactContext } from '../contacts/contact-context.js';
import { checkDraftOrigin, mailDraftOrigin } from './draft-origin.js';
import { sameReminderMailReference } from '@recued/contracts';
import { createMailFollowUpSurface, type MailFollowUpCallers } from '../mail/mail-follow-up-surface.js';
import { mailDraftRecipients, readMailDraftPage } from '../mail/mail-draft-search.js';

export interface MailMessageCallers {
  followUps?: MailFollowUpCallers;
  attachments?: MailAttachmentsCaller;
  get?: (ref: MailMessageRef) => Promise<MailMessageSnapshot>;
  conversation?: (ref: MailConversationRequest) => Promise<MailConversationSnapshot>;
  updateState?: (input: MailMessageStateChange) => Promise<MailMessageStateResult>;
}
interface MailConversationScroll {
  slug: string;
  thread_id: string | null;
  incarnation: string | null;
  top: number;
  anchor: { record_id: string; offset: number } | null;
}

export const MAIL_MESSAGE_STYLES = MAIL_ATTACHMENTS_STYLES + MAIL_FIND_STYLES + `
.data-mail-conversation { min-width: 0; display: grid; gap: 18px; }
.data-mail-conversation-head { display: grid; gap: 8px; }
.data-mail-conversation-heading { display: flex; align-items: start; justify-content: space-between; gap: 16px; }
.data-mail-conversation-heading h2 { margin: 0; font-size: 1.3rem; line-height: 1.4; overflow-wrap: anywhere; }
.data-mail-conversation-heading .data-button { flex: none; }
.data-mail-conversation-layout { min-width: 0; display: grid; grid-template-columns: minmax(150px, 210px) minmax(0, 1fr); gap: 20px; align-items: start; }
.data-mail-conversation-index { position: sticky; top: 16px; display: grid; gap: 5px; max-height: 70vh; overflow-y: auto; }
.data-mail-conversation-index button { text-align: left; display: grid; gap: 5px; width: 100%; padding: 10px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--fg); font: inherit; font-size: 13px; cursor: pointer; }
.data-mail-conversation-index button[aria-current="true"] { border-color: var(--border); background: var(--surface-sunk); box-shadow: inset 3px 0 var(--accent); }
.data-mail-conversation-index strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.data-mail-conversation-index span { color: var(--fg-muted); font-size: 12px; }
.data-mail-conversation-messages { min-width: 0; display: grid; gap: 12px; }
.data-mail-conversation-card { scroll-margin-top: 16px; min-width: 0; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; background: var(--surface); }
.data-mail-conversation-card.is-selected { box-shadow: inset 3px 0 var(--accent); }
.data-mail-conversation-toggle { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 5px 12px; padding: 14px 16px; width: 100%; border: 0; background: transparent; color: var(--fg); font: inherit; text-align: left; cursor: pointer; }
.data-mail-conversation-toggle:hover, .data-mail-conversation-index button:hover { background: var(--surface-sunk); }
.data-mail-conversation-toggle strong { font-size: 14px; overflow-wrap: anywhere; }
.data-mail-conversation-toggle time { font-size: 12px; color: var(--fg-muted); }
.data-mail-conversation-subject { grid-column: 1 / -1; font-size: 14px; overflow-wrap: anywhere; }
.data-mail-conversation-preview { grid-column: 1 / -1; color: var(--fg-muted); font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.data-mail-conversation-labels { color: var(--fg-muted); font-size: 12px; overflow-wrap: anywhere; }
.data-mail-conversation-card .data-mail-message { padding: 4px 16px 18px; }
.data-mail-message { display: grid; gap: 16px; min-width: 0; }
.data-mail-message dl { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 6px 16px; margin: 0; font-size: 14px; }
.data-mail-message dt { color: var(--fg-muted); }
.data-mail-message dd { margin: 0; overflow-wrap: anywhere; }
.data-mail-message pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; line-height: 1.65; }
.data-mail-message-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.data-mail-message-actions .data-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.data-mail-message-note { margin: 0; color: var(--fg-muted); font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
.data-mail-message-more { display: contents; }
.data-mail-message-menu { order: 1; flex-basis: 100%; min-width: 0; padding: 6px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
.data-mail-message-menu .data-button { justify-content: start; min-width: 0; width: 100%; text-align: left; white-space: normal; overflow-wrap: anywhere; }
.data-mail-message-menu p { grid-column: 1 / -1; padding: 4px 6px; margin: 0; }
.data-mail-message-drafts { grid-template-columns: minmax(0, 1fr); }
.data-mail-message-drafts .data-button { display: grid; gap: 2px; justify-content: stretch; overflow-wrap: anywhere; }
.data-mail-message-drafts small { color: var(--fg-muted); }
.data-mail-message-body-tools { display: grid; justify-items: start; gap: 8px; }
.data-mail-conversation-older { justify-self: start; }
@media (max-width: 720px) {
  .data-mail-conversation-layout { grid-template-columns: minmax(0, 1fr); }
  .data-mail-conversation-index { display: none; }
  .data-mail-conversation-heading { flex-wrap: wrap; gap: 10px; }
  .data-mail-conversation-heading h2 { font-size: 1.15rem; }
  .data-mail-conversation-toggle { padding: 14px 12px; grid-template-columns: minmax(0, 1fr); gap: 6px; }
  .data-mail-conversation-card .data-mail-message { padding: 4px 12px 16px; }
  .data-mail-message dl { gap: 8px 12px; font-size: 13px; }
  .data-mail-message-actions .data-button, .data-mail-conversation-heading .data-button, .data-mail-conversation-older { min-height: 42px; }
}
`;

export const createMailMessageSurface = (opts: {
  document: Document;
  root?: HTMLElement;
  callers: MailMessageCallers;
  onSearchEverywhere?(query: string): void;
  onCreateTask?(message: MailMessageSnapshot, isCurrent: () => boolean): Promise<void>;
  onCreateNote?(message: MailMessageSnapshot, isCurrent: () => boolean): Promise<void>;
  onCreateEvent?(message: MailMessageSnapshot, isCurrent: () => boolean): void;
  onRemind?(message: MailMessageSnapshot, isCurrent: () => boolean): Promise<void>;
  reminderHtml?(message: MailMessageSnapshot): string;
  reminderLifecycle?: { beforeLeave(): boolean; hasDraft(): boolean; pending(): boolean; reset(): void };
  /** Open the linked Chat with the currently selected email. */
  onChat?(ref: MailMessageRef, message: MailMessageSnapshot, isCurrent: () => boolean): Promise<void>;
  /** D-408 — true when this email's thread already has a Chat with history: the button says "Continue in Chat". */
  chatContinues?(ref: MailMessageRef): Promise<boolean>;
  followWorkHref?(ref: MailMessageRef): string;
  openReceivedReply?(ref: import('@recued/contracts').ReminderMailReference): void;
  onExistingEvent?(): boolean;
  files?: FilePreviewCallers;
  compose?: MailComposeDeps;
  now?: () => number;
  timeZone?: () => string | undefined;
  actionAttr: string;
  onSelectedRecord?(slug: string, record: CollectionRecord): void;
  onStateChanged?(slug: string, record: CollectionRecord): void;
  onStateChecked?(ref: MailMessageRef, state: MailMessageState): void;
  render(): void;
}) => {
  let anchor: MailMessageRef | null = null;
  let ref: MailMessageRef | null = null;
  let conversation: MailConversationSnapshot | null = null;
  let messages: MailConversationItem[] = [];
  let snapshot: MailMessageSnapshot | null = null;
  let expectedRead: Pick<MailMessageSnapshot, 'record_id' | 'received_at' | 'state' | 'reminder_ref'> | null = null;
  let expanded = true, olderLoaded = false;
  let loading = false, opening = false, refreshing = false, olderLoading = false;
  let error: string | null = null, conversationError: string | null = null;
  let notice = '';
  let moreOpen = false, mutating = false, stateNeedsCheck = false;
  let draftsOpen = false, checkingDrafts = false, draftCheckFailed = false, draftCheck = 0;
  let replyDrafts: MailDraftSummary[] = [];
  let workOpening: 'task' | 'note' | 'event' | 'chat' | 'reminder' | null = null;
  const chatContinuation = new Map<string, boolean | 'pending'>();
  let uncertainIdentity: string | null = null;
  let generation = 0, readGeneration = 0;
  let disposed = false;
  let portal: HTMLElement | null = null;
  let compose: MailComposeMount | null = null;
  let composeWasOpen = false;
  let composeTarget: 'reply' | 'reply-all' | 'forward' | 'create' = 'reply';
  let createGeneration = 0, createOpening = false;
  let createClosed: ((outcome: MailComposeSubmitOutcome | null, keptId?: string) => void) | null = null;
  let keptRecoveryId: string | undefined;
  const action = (name: string): string => `${opts.actionAttr}="mail-message-${name}"`;
  const busy = (pending: boolean): string => pending ? ' aria-disabled="true" aria-busy="true"' : '';
  const paint = (): void => opts.render();
  /** "Continue in Chat" once the thread's Chat is known to have history; asked once per email, after rendering. */
  const chatLabel = (current: MailMessageRef): string => {
    const key = JSON.stringify([current.slug, current.record_id]);
    const known = chatContinuation.get(key);
    if (known === undefined && opts.chatContinues) {
      chatContinuation.set(key, 'pending');
      void opts.chatContinues(current).then(value => {
        if (chatContinuation.get(key) !== 'pending') return;
        chatContinuation.set(key, value);
        if (value && !disposed) paint();
      }, () => { if (chatContinuation.get(key) === 'pending') chatContinuation.set(key, false); });
    }
    return known === true ? 'Continue in Chat' : 'Chat about this';
  };
  const clearReplyDrafts = (): void => {
    draftCheck++;
    replyDrafts = [];
    draftsOpen = checkingDrafts = draftCheckFailed = false;
  };
  const refreshReplyDrafts = async (): Promise<void> => {
    const list = opts.compose?.drafts?.list;
    const target = ref;
    const messageId = normalizeMailReplyMessageId(snapshot?.reply_draft_message_id);
    if (!target || !list || !messageId) { clearReplyDrafts(); return; }
    const check = ++draftCheck;
    const current = (): boolean => !disposed && check === draftCheck && ref === target
      && snapshot?.reply_draft_message_id === messageId;
    checkingDrafts = true;
    draftCheckFailed = false;
    paint();
    try {
      const found = new Map<string, MailDraftSummary>();
      let cursor: string | null = null;
      do {
        const page = await readMailDraftPage(list, {
          sender_mail_instance: target.slug, in_reply_to: messageId, limit: 25, ...(cursor ? { cursor } : {}),
        }, current);
        if (!page || !current()) return;
        for (const row of page.drafts) {
          if (row.sender_mail_instance !== target.slug || found.has(row.draft_id)) {
            throw new Error('The saved replies could not be confirmed for this email.');
          }
          found.set(row.draft_id, row);
        }
        cursor = page.next_cursor;
      } while (cursor !== null);
      replyDrafts = [...found.values()].sort((a, b) => b.updated_at - a.updated_at || a.draft_id.localeCompare(b.draft_id));
      if (replyDrafts.length < 2) draftsOpen = false;
    } catch {
      if (current()) draftCheckFailed = true;
    } finally {
      if (current()) { checkingDrafts = false; paint(); }
    }
  };
  const find = createMailFind({ document: opts.document, root: opts.root, actionAttr: opts.actionAttr, render: paint, onSearchEverywhere: opts.onSearchEverywhere });
  const attachments = createMailAttachmentsSurface({ document: opts.document, get: opts.callers.attachments, files: opts.files,
    actionAttr: opts.actionAttr, render: paint });
  const focusComposeAction = (): void => {
    (opts.document.querySelector<HTMLButtonElement>(`[${opts.actionAttr}="mail-message-${composeTarget}"]`)
      ?? opts.document.querySelector<HTMLButtonElement>(`[${opts.actionAttr}="mail-message-reply"]`)
      ?? opts.document.querySelector<HTMLButtonElement>(`[${opts.actionAttr}="mail-message-drafts"], [${opts.actionAttr}="mail-message-more"], [${opts.actionAttr}="mail-message-refresh"]`))?.focus();
  };
  const beforeLeave = (): boolean => {
    if (mutating || followUps?.beforeLeave() === false) return false;
    if (opts.reminderLifecycle?.beforeLeave() === false) return false;
    if (compose?.state().dialog) { portal?.querySelector<HTMLElement>('[data-form-field="body"]:not(:disabled)')?.focus(); return false; }
    return true;
  };
  const cancelCreateOpen = (): void => { createGeneration++; createOpening = false; };
  const ensureCompose = (): MailComposeMount | null => {
    if (!opts.compose) return null;
    if (compose) return compose;
    if (!opts.document.head.querySelector('[data-mail-reply-compose-styles]')) {
      const style = opts.document.createElement('style');
      style.setAttribute('data-mail-reply-compose-styles', ''); style.textContent = MAIL_COMPOSE_STYLES;
      opts.document.head.appendChild(style);
    }
    portal = opts.document.createElement('div');
    portal.setAttribute('data-mail-reply-compose-portal', '');
    opts.document.body.appendChild(portal);
    const drafts = opts.compose.drafts;
    compose = mountMailCompose(portal, { ...opts.compose,
      ...(drafts ? { drafts: { ...drafts, changed: () => { drafts.changed?.(); void refreshReplyDrafts(); } } } : {}),
      onKeptForLater: id => { keptRecoveryId = id; opts.compose?.onKeptForLater?.(id); }, onStateChanged: () => {
      opts.compose?.onStateChanged?.();
      const isOpen = compose?.state().dialog != null;
      if (composeWasOpen && !isOpen && !disposed) {
        const outcome = compose?.lastOutcome();
        const keptId = keptRecoveryId; keptRecoveryId = undefined;
        if (composeTarget === 'create') {
          const closed = createClosed; createClosed = null;
          closed?.(outcome ?? null, keptId);
        } else if (outcome) {
          const message = composeTarget === 'forward' ? 'Forward' : 'Reply';
          notice = outcome === 'held' ? `${message} is waiting for approval.` : `${message} sent.`; paint();
        }
        if (composeTarget !== 'create') focusComposeAction();
      }
      composeWasOpen = isOpen;
    } });
    return compose;
  };
  const openSaved = async (request: {
    draftId: string; isCurrent(): boolean; onClosed(outcome: MailComposeSubmitOutcome | null): void; matches?: (draft: MailDraft) => boolean;
  }): Promise<{ opened: boolean; error?: string }> => {
      if (disposed || !request.isCurrent()) return { opened: false };
      if (createOpening) return { opened: false, error: 'An email is already opening.' };
      const host = ensureCompose();
      if (!host) return { opened: false, error: 'Email composition is unavailable here.' };
      if (host.state().dialog) {
        beforeLeave();
        return { opened: false, error: 'Finish or close your open email before opening another draft.' };
      }
      const seq = ++createGeneration, owner = generation;
      const current = (): boolean => !disposed && seq === createGeneration && owner === generation && request.isCurrent();
      createOpening = true;
      try {
        await host.refresh();
        if (!current()) return { opened: false };
        composeTarget = 'create'; createClosed = request.onClosed;
        const opened = await host.openSaved(request.draftId, current, request.matches);
        if (!opened && current()) createClosed = null;
        return opened ? { opened: true } : { opened: false, error: current() ? 'The saved draft could not be opened. Try again.' : undefined };
      } catch (error) {
        if (current()) createClosed = null;
        return { opened: false, error: current() ? humanizeRpcError(error) : undefined };
      } finally { if (seq === createGeneration) createOpening = false; }
    };
  const openReplyDraft = async (draft: MailDraftSummary): Promise<void> => {
    const selected = ref;
    const messageId = normalizeMailReplyMessageId(snapshot?.reply_draft_message_id);
    const visit = generation;
    if (!selected || !messageId || !beforeLeave()) return;
    const current = (): boolean => !disposed && generation === visit && ref === selected
      && snapshot?.reply_draft_message_id === messageId;
    error = null;
    const outcome = await openSaved({
      draftId: draft.draft_id, isCurrent: current,
      matches: saved => saved.content.sender_mail_instance === selected.slug
        && normalizeMailReplyMessageId(saved.content.in_reply_to) === messageId,
      onClosed: result => {
        if (!current()) return;
        draftsOpen = false;
        if (result) notice = result === 'held' ? 'Reply is waiting for approval.' : 'Reply sent.';
        paint();
        opts.root?.querySelector<HTMLElement>('[data-mail-focus="drafts"], [data-mail-focus="reply"], [data-mail-focus="more"]')?.focus();
        void refreshReplyDrafts();
      },
    });
    if (!outcome.opened && current() && outcome.error) {
      error = outcome.error;
      paint();
      void refreshReplyDrafts();
    }
  };
  const followUps = opts.callers.followUps ? createMailFollowUpSurface({
    document: opts.document, callers: opts.callers.followUps, now: opts.now, timeZone: opts.timeZone,
    openDraft: openSaved,
    openReceivedReply: opts.openReceivedReply,
    focusReturn: () => (opts.document.querySelector<HTMLElement>(`[${opts.actionAttr}="mail-message-follow-up"]`)
      ?? opts.document.querySelector<HTMLElement>(`[${opts.actionAttr}="mail-message-watches"]`))?.focus(),
  }) : null;
  const scoped = (id: string): MailMessageRef => ({ slug: anchor!.slug, record_id: id,
    ...(expectedRead?.record_id === id && expectedRead.reminder_ref ? { expected_reminder_ref: expectedRead.reminder_ref } : {}),
    ...(conversation?.incarnation ? { conversation: { thread_id: conversation.thread_id, incarnation: conversation.incarnation } } : {}),
  });
  const syncSelectedRecord = (): void => {
    const selected = messages.find(message => message.record_id === ref?.record_id);
    if (!selected || !ref || !conversation) return;
    opts.onSelectedRecord?.(ref.slug, {
      record_id: selected.record_id, source_id: selected.source_id, received_at: selected.received_at,
      modified_at: selected.modified_at, size_bytes: selected.size_bytes,
      hot_fields: { from: selected.from, to: selected.to, subject: selected.subject,
        thread_id: conversation.thread_id, direction: selected.direction, folder: selected.folder,
        is_read: selected.is_read, is_flagged: selected.is_flagged === true, has_attachments: selected.has_attachments },
    });
  };
  const acceptMessage = (result: MailMessageSnapshot, current: MailMessageRef): void => {
    if (result.slug !== current.slug || result.record_id !== current.record_id) throw new Error('The email changed. Refresh the conversation before continuing.');
    if (expectedRead?.record_id === current.record_id && (result.received_at !== expectedRead.received_at
      || expectedRead.state?.identity && result.state?.identity !== expectedRead.state.identity
      || expectedRead.reminder_ref && (!result.reminder_ref || !sameReminderMailReference(expectedRead.reminder_ref, result.reminder_ref)))) {
      throw new Error('This email has a different identity. Reopen it from Mail to review it.');
    }
    if (stateNeedsCheck && result.state?.verified) {
      if (result.state.identity !== uncertainIdentity) throw new Error('This mailbox changed. Reopen the email from Mail before changing its status.');
      stateNeedsCheck = false; uncertainIdentity = null;
    }
    if (snapshot?.reply_draft_message_id !== result.reply_draft_message_id) clearReplyDrafts();
    snapshot = result;
    if (result.state?.verified) {
      messages = messages.map(message => message.record_id === current.record_id
        ? { ...message, is_read: result.state!.is_read, is_flagged: result.state!.is_flagged } : message);
      syncSelectedRecord();
      opts.onStateChecked?.(current, result.state);
    }
  };
  const read = async (): Promise<void> => {
    if (!ref || !opts.callers.get) return;
    const current = ref, root = generation, request = ++readGeneration;
    loading = true; error = null; notice = '';
    attachments.open(current, messages.find(message => message.record_id === current.record_id)?.has_attachments === true
      || snapshot?.forward?.original_message.has_attachments === true); paint();
    try {
      const result = await opts.callers.get(current);
      if (disposed || root !== generation || request !== readGeneration) return;
      acceptMessage(result, current);
      void refreshReplyDrafts();
    } catch (err) { if (!disposed && root === generation && request === readGeneration) error = humanizeRpcError(err); }
    finally { if (!disposed && root === generation && request === readGeneration) { loading = false; paint(); } }
  };
  const merge = (items: MailConversationItem[]): void => {
    const unique = new Map(messages.map(message => [message.record_id, message]));
    for (const message of items) unique.set(message.record_id, message);
    messages = [...unique.values()].sort((a, b) => a.received_at - b.received_at || (a.record_id < b.record_id ? -1 : a.record_id > b.record_id ? 1 : 0));
  };
  const loadConversation = async (older = false): Promise<void> => {
    if (!anchor || !opts.callers.conversation || refreshing || olderLoading || mutating) return;
    const current = !older && conversation && ref ? { slug: ref.slug, record_id: ref.record_id } : anchor, root = generation;
    const prior = conversation;
    if (older) olderLoading = true; else refreshing = true;
    // Keep the retry control mounted while its request is pending.
    if (prior) conversationError = null;
    paint();
    try {
      const result = await opts.callers.conversation({ ...current,
        ...(!prior && anchor.expected_reminder_ref ? { expected_incarnation: anchor.expected_reminder_ref.incarnation } : {}),
        ...(prior ? { expected_thread_id: prior.thread_id, ...(prior.incarnation ? { expected_incarnation: prior.incarnation } : {}) } : {}),
        ...(older && prior?.next_before ? { before: prior.next_before } : {}),
      });
      if (disposed || root !== generation) return;
      if (result.slug !== current.slug || result.anchor.record_id !== current.record_id
        || prior && (result.thread_id !== prior.thread_id || result.incarnation !== prior.incarnation)
        || anchor.expected_reminder_ref && (result.incarnation !== anchor.expected_reminder_ref.incarnation
          || result.anchor.record_id !== anchor.expected_reminder_ref.record_id || result.anchor.source_id !== anchor.expected_reminder_ref.source_id
          || result.anchor.received_at !== anchor.expected_reminder_ref.received_at)) {
        throw new Error('The conversation changed. Open it again from Mail.');
      }
      // A selection made while metadata was refreshing wins over the older
      // request's anchor, including an email outside the latest page. Its body
      // read still verifies membership and mailbox incarnation before display.
      const retainedSelection = !older ? messages.find(message => message.record_id === ref?.record_id
        && message.record_id !== current.record_id) : undefined;
      anchor = current; conversation = result; olderLoaded = older; conversationError = null;
      if (!older) messages = [];
      merge([...(retainedSelection ? [retainedSelection] : []), ...result.messages, result.anchor]);
      if (!messages.some(message => message.record_id === ref?.record_id)) ref = scoped(current.record_id);
      else ref = scoped(ref!.record_id);
      syncSelectedRecord();
      if (!older) { snapshot = null; notice = ''; void read(); }
    } catch (err) {
      if (disposed || root !== generation) return;
      const code = (err as { code?: string } | null)?.code;
      conversationError = !prior && (code === 'unknown_method' || code === 'method_not_found') ? null : humanizeRpcError(err);
      // History is optional for reading the independently verified anchor.
      // Never replace an already-scoped conversation with an unscoped read.
      if (!prior) void read();
    } finally {
      if (!disposed && root === generation) { refreshing = false; olderLoading = false; paint(); }
    }
  };
  const open = async (next: MailMessageRef, expected?: MailMessageSnapshot): Promise<void> => {
    if (!opts.callers.get) return;
    expectedRead = expected ? { record_id: expected.record_id, received_at: expected.received_at, state: expected.state,
      ...(expected.reminder_ref ? { reminder_ref: expected.reminder_ref } : {}) } : null;
    generation++; readGeneration++; attachments.reset(); find.reset(); clearReplyDrafts();
    anchor = { slug: next.slug, record_id: next.record_id,
      ...(next.expected_reminder_ref ? { expected_reminder_ref: next.expected_reminder_ref } : {}) }; ref = anchor;
    conversation = null; messages = []; snapshot = null; expanded = true; olderLoaded = false;
    loading = false; opening = false; refreshing = false; olderLoading = false;
    error = null; conversationError = null; notice = '';
    moreOpen = false; mutating = false; stateNeedsCheck = false; uncertainIdentity = null;
    if (opts.callers.conversation) await loadConversation(); else await read();
  };
  const select = (id: string, toggle: boolean): void => {
    if (!anchor || !messages.some(message => message.record_id === id) || !beforeLeave() || opening) return;
    if (ref?.record_id === id) { expanded = toggle ? !expanded : true; if (!expanded) { attachments.closePreview(); find.reset(); } paint(); return; }
    attachments.closePreview(); find.reset(); clearReplyDrafts(); ref = scoped(id); snapshot = null; notice = ''; expanded = true;
    moreOpen = false; stateNeedsCheck = false; uncertainIdentity = null;
    syncSelectedRecord(); void read();
  };
  const composeMessage = async (target: 'reply' | 'reply-all' | 'forward'): Promise<void> => {
    if (!ref || !snapshot || !opts.callers.get || opening || loading || refreshing || mutating || createOpening
      || checkingDrafts && target === 'reply' || compose?.state().dialog) return;
    if (target === 'forward' ? !snapshot.forward || !deriveForwardValues(snapshot.forward)
      : !snapshot.reply || target === 'reply-all' && !deriveReplyAllValues(snapshot.reply)) return;
    const host = ensureCompose(); if (!host) return;
    const current = ref, root = generation, request = ++readGeneration;
    composeTarget = target;
    opening = true; error = null; notice = ''; paint();
    try {
      const [fresh] = await Promise.all([opts.callers.get(current), host.refresh()]);
      if (disposed || root !== generation || request !== readGeneration) return;
      acceptMessage(fresh, current);
      // A different sending mailbox cannot lend its capability to this action.
      if (target === 'forward') {
        if (!fresh.forward || !deriveForwardValues(fresh.forward)) error = fresh.forward_unavailable_reason ?? 'Forward is no longer available for this email. Refresh the email to try again.';
        else if (fresh.forward.original_source_id !== current.slug || !host.openForward(fresh.forward)) error = 'Sending is unavailable for this mailbox. Check its connection before forwarding.';
      } else if (!fresh.reply) error = fresh.reply_unavailable_reason ?? 'Reply is unavailable for this email.';
      else if (target === 'reply-all' && !deriveReplyAllValues(fresh.reply)) error = 'Reply all is no longer available for this email. Review the recipients or use Reply.';
      else if (fresh.reply.original_source_id !== current.slug || !host.openReply(fresh.reply, target === 'reply-all' ? 'all' : 'sender')) error = 'Sending is unavailable for this mailbox. Check its connection before replying.';
    } catch (err) { if (!disposed && root === generation && request === readGeneration) error = humanizeRpcError(err); }
    finally { if (!disposed && root === generation && request === readGeneration) { opening = false; paint(); } }
  };
  const changeState = async (kind: 'read' | 'star'): Promise<void> => {
    const state = snapshot?.state;
    if (!ref || !state?.identity || !state.verified || !opts.callers.updateState || stateNeedsCheck
      || mutating || loading || opening || refreshing || olderLoading || compose?.state().dialog
      || !(kind === 'read' ? state.can_mark : state.can_flag)) return;
    const current = ref, root = generation, value = !(kind === 'read' ? state.is_read : state.is_flagged);
    mutating = true; moreOpen = false; error = null; notice = ''; readGeneration++; paint();
    try {
      const result = await opts.callers.updateState({ ...current, expected_identity: state.identity, change: { kind, value } });
      if (disposed || root !== generation) return;
      if (result.slug !== current.slug || result.record_id !== current.record_id || result.record?.record_id !== current.record_id
        || !result.state?.verified || result.state.identity !== state.identity
        || (kind === 'read' ? result.state.is_read : result.state.is_flagged) !== value
        || result.record.hot_fields.is_read !== result.state.is_read || result.record.hot_fields.is_flagged !== result.state.is_flagged) {
        throw new Error('The email change could not be confirmed.');
      }
      if (snapshot) snapshot = { ...snapshot, state: result.state };
      messages = messages.map(message => message.record_id === current.record_id ? { ...message,
        is_read: result.state.is_read, is_flagged: result.state.is_flagged,
        modified_at: result.record.modified_at ?? message.modified_at,
        folder: typeof result.record.hot_fields.folder === 'string' ? result.record.hot_fields.folder : message.folder } : message);
      syncSelectedRecord(); opts.onStateChanged?.(current.slug, result.record);
      notice = kind === 'read' ? value ? 'Marked as read.' : 'Marked as unread.' : value ? 'Email starred.' : 'Star removed.';
    } catch (err) {
      if (disposed || root !== generation) return;
      stateNeedsCheck = true; uncertainIdentity = state.identity;
      error = `${humanizeRpcError(err)} Refresh this email before trying another change.`;
    } finally {
      if (!disposed && root === generation) { mutating = false; paint(); }
    }
  };
  const createWork = async (kind: 'task' | 'note'): Promise<void> => {
    const create = kind === 'task' ? opts.onCreateTask : opts.onCreateNote;
    if (!snapshot || !create || workOpening || loading || opening || refreshing || olderLoading || mutating || !beforeLeave()) return;
    const message = snapshot, root = generation;
    const isCurrent = () => !disposed && root === generation && snapshot === message && !loading;
    workOpening = kind; error = null; paint();
    try { await create(message, isCurrent); }
    catch (cause) { if (isCurrent()) error = humanizeRpcError(cause); }
    finally { if (!disposed && root === generation) { workOpening = null; paint(); } }
  };
  const chatAbout = async (): Promise<void> => {
    if (!ref || !snapshot || !opts.onChat || workOpening || loading || opening || refreshing || olderLoading || mutating || !beforeLeave()) return;
    const message = snapshot, current = ref, root = generation;
    const isCurrent = () => !disposed && root === generation && snapshot === message && ref === current && !loading;
    workOpening = 'chat'; error = null; paint();
    try { await opts.onChat(current, message, isCurrent); }
    catch (cause) { if (isCurrent()) error = humanizeRpcError(cause); }
    finally { if (!disposed && root === generation) { workOpening = null; paint(); } }
  };
  const createEvent = async (): Promise<void> => {
    if (!ref || !snapshot || !opts.onCreateEvent || !opts.callers.get || workOpening || loading || opening || refreshing || olderLoading || mutating || !beforeLeave()) return;
    if (opts.onExistingEvent?.()) return;
    const selected = snapshot, current = ref, root = generation, origin = mailDraftOrigin(selected);
    const owns = () => !disposed && root === generation && ref === current && !loading;
    workOpening = 'event'; error = null; paint();
    try {
      if (!origin) throw new Error('This email could not be confirmed. Reopen it from Mail.');
      const checked = await checkDraftOrigin(origin, { mail: opts.callers.get });
      if (!owns() || snapshot !== selected || checked.kind !== 'mail') return;
      acceptMessage(checked.message, current);
      opts.onCreateEvent(checked.message, () => owns() && snapshot === checked.message);
    } catch (cause) { if (owns()) error = humanizeRpcError(cause); }
    finally { if (!disposed && root === generation) { workOpening = null; paint(); } }
  };
  const renderMessage = (): string => {
    const state = snapshot?.state;
    const pending = loading || opening || refreshing || olderLoading || mutating || createOpening || workOpening !== null;
    const button = (name: string, label: string, icon?: Parameters<typeof renderActionIcon>[0], disabled = pending): string =>
      `<button type="button" class="data-button" data-mail-focus="${name}" ${action(name)}${busy(disabled)}>${icon ? renderActionIcon(icon) : ''}<span>${label}</span></button>`;
    const canReply = !!snapshot?.reply && !!opts.compose;
    const canForward = !!snapshot?.forward && !!opts.compose && !!deriveForwardValues(snapshot.forward);
    const forward = canForward ? button('forward', opening && composeTarget === 'forward' ? 'Checking email…' : 'Forward', 'forward') : '';
    const reply = canReply ? button('reply', opening && composeTarget === 'reply' ? 'Checking reply…'
      : checkingDrafts ? 'Checking drafts…' : 'Reply', 'reply', pending || checkingDrafts) : '';
    const draftAction = replyDrafts.length ? `<button type="button" class="data-button" data-mail-focus="drafts" ${action('drafts')}
      ${replyDrafts.length > 1 ? ` aria-expanded="${draftsOpen}"` : ''}${busy(pending || checkingDrafts)}>${renderActionIcon('save')}<span>Open draft</span></button>` : '';
    const draftChoices = draftsOpen && replyDrafts.length > 1 ? `<div class="data-mail-message-menu data-mail-message-drafts" role="group" aria-label="Saved replies to this email">
      ${replyDrafts.map(row => `<button type="button" class="data-button" data-mail-focus="draft:${e(row.draft_id)}" data-mail-draft-id="${e(row.draft_id)}" ${action('open-draft')}${busy(pending || checkingDrafts)}>
        <strong>${e(row.subject || 'Untitled draft')}</strong>
        <small>${e([mailDraftRecipients(row), formatClientDateTime(row.updated_at, { includeSeconds: false })].filter(Boolean).join(' · '))}</small>
      </button>`).join('')}
    </div>` : '';
    const primary = draftAction || reply || forward;
    const menuActions = [
      draftAction && canReply ? button('reply', 'Start another reply', 'reply', pending || checkingDrafts) : '',
      canReply && snapshot?.reply && deriveReplyAllValues(snapshot.reply)
        ? button('reply-all', opening && composeTarget === 'reply-all' ? 'Checking reply…' : 'Reply all', 'reply-all') : '',
      primary !== forward ? forward : '',
      snapshot && ref && opts.followWorkHref ? `<a class="data-button" data-mail-focus="follow-work" href="${e(opts.followWorkHref(ref))}">Follow this work</a>` : '',
      snapshot?.reminder_ref && followUps && messages.find(item => item.record_id === snapshot!.record_id)?.direction === 'outbound'
        ? button('follow-up', 'Follow up if no reply') : '',
      snapshot?.reminder_ref && opts.onRemind ? button('remind', workOpening === 'reminder' ? 'Checking reminders…' : 'Remind me') : '',
      snapshot && opts.onCreateTask ? button('create-task', workOpening === 'task' ? 'Opening task…' : 'Create task') : '',
      snapshot && opts.onCreateNote ? button('create-note', workOpening === 'note' ? 'Opening note…' : 'Add note') : '',
      snapshot && opts.onCreateEvent && opts.callers.get ? button('create-event', workOpening === 'event' ? 'Checking email…' : 'Create event', 'booking') : '',
      state && opts.callers.updateState ? `<button type="button" class="data-button" data-mail-focus="mark" ${action('mark')}${pending || stateNeedsCheck || !state.can_mark ? ' disabled' : ''}>${state.is_read ? 'Mark as unread' : 'Mark as read'}</button>
        <button type="button" class="data-button" data-mail-focus="star" ${action('star')}${pending || stateNeedsCheck || !state.can_flag ? ' disabled' : ''}>${state.is_flagged ? 'Remove star' : 'Star email'}</button>
        ${stateNeedsCheck ? '<p class="data-mail-message-note">Refresh this email to check whether the change was applied.</p>' : state.unavailable_reason ? `<p class="data-mail-message-note">${e(state.unavailable_reason)}</p>` : ''}` : '',
      snapshot ? button('refresh', 'Refresh email', 'refresh') : '',
      draftCheckFailed ? button('retry-drafts', 'Retry saved drafts') : '',
    ].join('');
    const more = menuActions ? `<div class="data-mail-message-more">
      <button type="button" class="data-button" data-mail-focus="more" ${action('more')} aria-expanded="${moreOpen}"${busy(pending)}>${renderActionIcon('more')}<span>More</span></button>
      ${moreOpen ? `<div class="data-mail-message-menu" role="group" aria-label="Email actions">${menuActions}</div>` : ''}</div>` : '';
    const controls = `<div class="data-mail-message-actions">${primary}
      ${snapshot && ref && opts.onChat ? button('chat', workOpening === 'chat' ? 'Opening chat…' : chatLabel(ref)) : ''}
      ${more}${draftChoices}${snapshot ? '' : button('refresh', 'Refresh email', 'refresh')}</div>`;
    return `<article class="data-mail-message" aria-label="Email message" aria-busy="${loading}">
      ${controls}${loading ? '<p role="status">Reading email…</p>' : ''}${error ? `<p role="alert" tabindex="-1" data-mail-focus="error">${e(error)}</p>` : ''}
      ${notice ? `<p role="status">${e(notice)}</p>` : ''}
      ${draftCheckFailed ? '<p class="data-mail-message-note" role="status">Saved replies could not be checked. Retry from More.</p>' : ''}
      ${mutating ? '<p role="status">Updating email…</p>' : ''}
      ${state ? `<p class="data-mail-message-note" aria-label="Email status">${stateNeedsCheck ? 'Last confirmed: ' : state.verified ? '' : 'Last synced: '}${state.is_read ? 'Read' : 'Unread'}${state.is_flagged ? ' · Starred' : ''}</p>` : ''}
      ${snapshot ? `<dl><dt>From</dt><dd>${e(snapshot.from)}</dd><dt>To</dt><dd>${e(snapshot.to.join(', '))}</dd>
        ${snapshot.cc.length ? `<dt>Cc</dt><dd>${e(snapshot.cc.join(', '))}</dd>` : ''}</dl>
      ${snapshot.reply_unavailable_reason ? `<p class="data-mail-message-note">${e(snapshot.reply_unavailable_reason)}</p>` : ''}
      ${snapshot.forward_unavailable_reason && snapshot.forward_unavailable_reason !== snapshot.reply_unavailable_reason ? `<p class="data-mail-message-note">${e(snapshot.forward_unavailable_reason)}</p>` : ''}
      ${snapshot.read === 'stored' ? '<p class="data-mail-message-note">Showing the stored copy.</p>' : ''}
      ${snapshot.body_truncated ? '<p role="status" class="data-mail-message-note">Showing the beginning of this long email. AI reply drafting is unavailable for a partial message.</p>' : ''}
      ${snapshot.body === null ? '<p role="status">The email body is unavailable.</p>' : `<div class="data-mail-message-body-tools">${find.renderTrigger()}</div><pre data-mail-message-body tabindex="0" aria-label="Email text">
${find.renderBody()}</pre>`}` : ''}
      ${snapshot ? opts.reminderHtml?.(snapshot) ?? '' : ''}
      ${attachments.render()}
    </article>`;
  };
  const reset = (): void => {
    opts.reminderLifecycle?.reset(); followUps?.reset();
    attachments.reset(); find.reset(); clearReplyDrafts(); generation++; readGeneration++; anchor = null; ref = null; conversation = null; messages = []; snapshot = null; expectedRead = null;
    chatContinuation.clear();
    cancelCreateOpen();
    loading = false; opening = false; refreshing = false; olderLoading = false; olderLoaded = false; error = null; conversationError = null; notice = '';
    moreOpen = false; mutating = false; workOpening = null; stateNeedsCheck = false; uncertainIdentity = null;
    if (!compose?.state().dialog) { composeTarget = 'reply'; createClosed = null; }
  };
  const snapshotReading = () => {
    if (!anchor || !ref || !snapshot || loading || opening || refreshing || olderLoading || mutating) return null;
    return { anchor, ref, conversation, messages: [...messages], expanded, olderLoaded, moreOpen, snapshot };
  };
  const resumeReading = async (saved: NonNullable<ReturnType<typeof snapshotReading>>): Promise<void> => {
      if (disposed) return;
      reset(); anchor = saved.anchor; ref = saved.ref; conversation = saved.conversation; messages = saved.messages;
      expanded = saved.expanded; olderLoaded = saved.olderLoaded; moreOpen = saved.moreOpen;
      expectedRead = { record_id: saved.snapshot.record_id, received_at: saved.snapshot.received_at, state: saved.snapshot.state,
        ...(saved.snapshot.reminder_ref ? { reminder_ref: saved.snapshot.reminder_ref } : {}) };
      // The retained index is reading context. Re-read the selected body using
      // its original mailbox/conversation scope before enabling its actions.
      await read();
  };
  const captureReading = (): (() => Promise<void>) | null => {
    const saved = snapshotReading();
    return saved ? () => resumeReading(saved) : null;
  };
  return {
    open,
    captureReading,
    snapshotReading, resumeReading,
    focusWorkAction: (key: 'create-task' | 'create-note' | 'create-event'): HTMLElement | null => {
      if (!opts.root || !snapshot || !expanded) return null;
      if (!moreOpen) {
        draftsOpen = false;
        moreOpen = true;
        paint();
      }
      const control = opts.root.querySelector<HTMLElement>(`[data-mail-focus="${key}"]`);
      control?.focus({ preventScroll: true });
      return control;
    },
    /** Resume the canonical saved draft in the same composer used for replies
     * and contact email. The search owns cancellation and return focus. */
    openSaved,
    async openRecovery(request: { entry: MailRecoveryEntry; isCurrent(): boolean; onClosed(keptId?: string): void }): Promise<{ opened: boolean; error?: string }> {
      if (disposed || !request.isCurrent()) return { opened: false };
      if (createOpening) return { opened: false, error: 'An email is already opening.' };
      const host = ensureCompose();
      if (!host) return { opened: false, error: 'Email composition is unavailable here.' };
      if (host.state().dialog) { beforeLeave(); return { opened: false, error: 'Finish or close your open email before restoring another.' }; }
      const seq = ++createGeneration, owner = generation;
      const current = () => !disposed && seq === createGeneration && owner === generation && request.isCurrent();
      createOpening = true;
      try {
        composeTarget = 'create'; createClosed = (_outcome, keptId) => request.onClosed(keptId);
        const opened = await host.restoreRecovery(request.entry.id, current, request.entry);
        if (!opened && current()) createClosed = null;
        return { opened };
      } catch (error) {
        if (current()) createClosed = null;
        return { opened: false, error: current() ? humanizeRpcError(error) : undefined };
      } finally { if (seq === createGeneration) createOpening = false; }
    },
    /** A contact starts a new message in the same Data compose portal. The
     * caller owns its context; readiness is a read and may finish after leaving. */
    async openCreate(request: {
      to: readonly string[];
      contactContext?: SelectedContactContext;
      brief?: string;
      focusAi?: boolean;
      /** Release the caller’s modal after mailbox checks and before the composer takes focus. */
      beforePresent?(): void;
      isCurrent(): boolean;
      onClosed(outcome: MailComposeSubmitOutcome | null): void;
    }): Promise<{ opened: boolean; error?: string }> {
      if (disposed || !request.isCurrent()) return { opened: false };
      if (createOpening) return { opened: false, error: 'An email is already opening.' };
      const host = ensureCompose();
      if (!host) return { opened: false, error: 'Email composition is unavailable here.' };
      if (host.state().dialog) {
        beforeLeave();
        return { opened: false, error: 'Finish or close your open email before starting another.' };
      }
      const seq = ++createGeneration, owner = generation;
      const current = () => !disposed && seq === createGeneration && owner === generation && request.isCurrent();
      createOpening = true;
      try {
        const readiness = await host.refresh();
        if (!current()) return { opened: false };
        if (host.state().dialog) return { opened: false, error: 'Finish or close your open email before starting another.' };
        if (readiness.status !== 'ready' && readiness.status !== 'draft_only') {
          return { opened: false, error: readiness.status === 'none'
            ? 'Connect a mailbox in Connections before writing an email.'
            : readiness.status === 'read_only'
              ? 'Your mailboxes are read-only. Enable sending or draft access in Connections.'
              : 'Your mail accounts could not be checked. Try Email again.' };
        }
        if (request.beforePresent) {
          request.beforePresent();
          if (!current()) return { opened: false };
        }
        composeTarget = 'create'; createClosed = request.onClosed;
        if (!host.openCreate({ to: request.to, ...(request.contactContext ? { contactContext: request.contactContext } : {}),
          ...(request.brief !== undefined ? { brief: request.brief } : {}), ...(request.focusAi ? { focusAi: true } : {}) })) {
          createClosed = null;
          return { opened: false, error: 'The email could not be opened. Check your mailbox connection and try again.' };
        }
        return { opened: true };
      } catch (error) {
        return { opened: false, error: humanizeRpcError(error) };
      } finally { if (seq === createGeneration) createOpening = false; }
    },
    hasSnapshot: () => ref !== null,
    linkedFromIncarnation: () => conversation?.incarnation ?? null,
    recentSnapshot: () => !loading && !opening && !refreshing && !olderLoading ? snapshot : null,
    render: (): string => {
      if (!opts.callers.get || !ref) return '';
      find.setMessage(JSON.stringify([ref.slug, ref.record_id, conversation?.incarnation ?? snapshot?.state?.identity ?? null]),
        expanded ? snapshot?.body ?? null : null, snapshot?.body_truncated);
      if (!conversation) return `<section class="data-mail-conversation">
        ${snapshot ? `<h2 ${COLLECTION_DETAIL_HEADING_ATTR} tabindex="-1">${e(snapshot.subject || '(No subject)')}</h2>` : ''}
        ${refreshing ? '<p role="status">Loading conversation…</p>' : ''}
        ${conversationError ? `<p role="alert">${e(conversationError)}</p><button type="button" class="data-button" data-mail-focus="conversation-refresh" ${action('conversation-refresh')}${busy(refreshing)}>Retry conversation</button>` : ''}
        ${find.renderBar()}${renderMessage()}
      </section>`;
      const subject = conversation.anchor.subject;
      const label = (message: MailConversationItem): string => message.direction === 'outbound' ? 'Sent' : message.direction === 'inbound' ? 'Received' : 'Email';
      const sender = (message: MailConversationItem): string => message.direction === 'outbound' ? `You${message.to.length ? ` → ${message.to.slice(0, 2).join(', ')}${message.to.length > 2 ? ` +${message.to.length - 2} more` : ''}` : ''}` : message.from || 'Unknown sender';
      return `<section class="data-mail-conversation" aria-label="Email conversation">
        <header class="data-mail-conversation-head">
          <div class="data-mail-conversation-heading"><h2 ${COLLECTION_DETAIL_HEADING_ATTR} tabindex="-1">${e(conversation.anchor.subject || '(No subject)')}</h2>
          <button type="button" class="data-button" data-mail-focus="conversation-refresh" ${action('conversation-refresh')}${busy(refreshing || olderLoading || opening || mutating)}>${refreshing ? 'Refreshing…' : 'Refresh conversation'}</button></div>
          <p class="data-mail-message-note">${e(conversation.mailbox_address)} · ${messages.length} loaded ${messages.length === 1 ? 'message' : 'messages'}</p>
          <p class="data-mail-message-note">${conversation.thread_id === null ? 'No conversation ID is available. Showing this email only.' : 'Showing synced messages from this mailbox. Earlier or unsynced messages may be missing.'}</p>
        </header>
        ${find.renderBar()}
        ${conversationError ? `<p role="alert">${e(conversationError)}</p>` : ''}
        ${conversation.next_before ? `<button type="button" class="data-button data-mail-conversation-older" data-mail-focus="older" ${action('older')}${busy(olderLoading || refreshing || opening || mutating)}>${olderLoading ? 'Loading older messages…' : 'Load older messages'}</button>` : olderLoaded ? '<p class="data-mail-message-note" role="status" tabindex="-1" data-mail-focus="older">All available synced messages are loaded.</p>' : ''}
        <div class="data-mail-conversation-layout">
          <nav class="data-mail-conversation-index" aria-label="Messages in this conversation">${messages.map(message => `<button type="button" ${action('select')} data-mail-record="${e(message.record_id)}" data-mail-focus="index:${e(message.record_id)}" aria-current="${ref!.record_id === message.record_id}"><strong>${e(sender(message))}</strong><span>${label(message)}${!message.is_read ? ' · Unread' : ''}${message.is_flagged ? ' · Starred' : ''} · ${e(formatClientDateTime(message.received_at))}</span></button>`).join('')}</nav>
          <div class="data-mail-conversation-messages">${messages.map((message, index) => {
            const selected = message.record_id === ref!.record_id, isOpen = selected && expanded;
            return `<section class="data-mail-conversation-card${selected ? ' is-selected' : ''}">
              <button type="button" class="data-mail-conversation-toggle" ${action('toggle')} data-mail-record="${e(message.record_id)}" data-mail-focus="card:${e(message.record_id)}" aria-expanded="${isOpen}" aria-controls="mail-message-panel-${index}">
                <strong>${e(sender(message))}</strong><time>${e(formatClientDateTime(message.received_at))}</time>
                ${message.subject && message.subject !== subject ? `<span class="data-mail-conversation-subject">${e(message.subject)}</span>` : ''}
                <span class="data-mail-conversation-labels">${label(message)}${message.folder && message.folder.toLowerCase() !== label(message).toLowerCase() ? ` · ${e(message.folder)}` : ''}${message.direction !== 'outbound' && !message.is_read ? ' · Unread' : ''}${message.is_flagged ? ' · Starred' : ''}${message.has_attachments ? ' · Attachments' : ''} · ${isOpen ? 'Collapse' : 'Read email'}</span>
                ${!isOpen && message.snippet ? `<span class="data-mail-conversation-preview">${e(message.snippet)}</span>` : ''}
              </button><div id="mail-message-panel-${index}"${isOpen ? '' : ' hidden'}>${isOpen ? renderMessage() : ''}</div>
            </section>`;
          }).join('')}</div>
        </div>
      </section>`;
    },
    handleAction: (name: string, target?: HTMLElement): void => {
      if (find.handleAction(name, target)) return;
      if (opts.reminderLifecycle?.beforeLeave() === false) return;
      if (mutating) return;
      if (name === 'mail-message-watches' && beforeLeave()) followUps?.open(null);
      if (name === 'mail-message-follow-up' && snapshot?.reminder_ref && !loading && !opening && beforeLeave()) followUps?.open(snapshot.reminder_ref);
      if (attachments.handleAction(name, target)) return;
      if (name === 'mail-message-more' && !loading && !opening && !refreshing && !createOpening) { moreOpen = !moreOpen; draftsOpen = false; paint(); }
      if (name === 'mail-message-retry-drafts' && !checkingDrafts) void refreshReplyDrafts();
      if (name === 'mail-message-drafts' && !loading && !opening && !refreshing && !createOpening && !checkingDrafts) {
        if (replyDrafts.length === 1) void openReplyDraft(replyDrafts[0]!);
        else if (replyDrafts.length > 1) { draftsOpen = !draftsOpen; moreOpen = false; paint(); }
      }
      if (name === 'mail-message-open-draft' && draftsOpen && !loading && !opening && !refreshing && !createOpening && !checkingDrafts) {
        const draft = replyDrafts.find(row => row.draft_id === target?.getAttribute('data-mail-draft-id'));
        if (draft) void openReplyDraft(draft);
      }
      if (name === 'mail-message-mark') void changeState('read');
      if (name === 'mail-message-star') void changeState('star');
      if (name === 'mail-message-refresh' && ref && !opening && !loading && !refreshing && beforeLeave()) void read();
      if (name === 'mail-message-conversation-refresh' && !opening && beforeLeave()) void loadConversation();
      if (name === 'mail-message-older' && conversation?.next_before && !opening && beforeLeave()) void loadConversation(true);
      if (name === 'mail-message-reply') void composeMessage('reply');
      if (name === 'mail-message-reply-all') void composeMessage('reply-all');
      if (name === 'mail-message-forward') void composeMessage('forward');
      if (name === 'mail-message-create-task') void createWork('task');
      if (name === 'mail-message-create-note') void createWork('note');
      if (name === 'mail-message-create-event') void createEvent();
      if (name === 'mail-message-remind' && snapshot && ref && opts.onRemind && !workOpening && beforeLeave()) {
        const message = snapshot, selected = ref, visit = generation;
        workOpening = 'reminder'; paint();
        void opts.onRemind(message, () => !disposed && generation === visit && ref === selected).finally(() => {
          if (!disposed && generation === visit) { workOpening = null; paint(); }
        });
      }
      if (name === 'mail-message-chat') void chatAbout();
      if (name === 'mail-message-select' || name === 'mail-message-toggle') {
        const id = target?.getAttribute('data-mail-record'); if (id) {
          select(id, name === 'mail-message-toggle');
          if (name === 'mail-message-select') {
            const card = opts.document.querySelector<HTMLElement>('.data-mail-conversation-card.is-selected');
            const index = card?.closest('[data-mail-reading-pane]')?.querySelector<HTMLElement>('.data-mail-conversation-index');
            // The desktop index sits above the cards and stays visible while reading.
            if (card && index?.offsetHeight) card.style.scrollMarginTop = `${index.offsetHeight + 28}px`;
            card?.scrollIntoView({ block: 'start' });
          }
        }
      }
    },
    handleInput: find.handleInput,
    handleKeyDown: (event: KeyboardEvent): boolean => {
      if (find.handleKeyDown(event)) return true;
      const active = opts.document.activeElement;
      if (event.key !== 'Escape' || (!moreOpen && !draftsOpen)
        || !active?.closest('.data-mail-message-actions') || !opts.root?.contains(active)) return false;
      const focus = draftsOpen ? 'drafts' : 'more';
      moreOpen = draftsOpen = false;
      paint();
      opts.root.querySelector<HTMLElement>(`[data-mail-focus="${focus}"]`)?.focus();
      event.preventDefault();
      event.stopPropagation();
      return true;
    },
    captureFind: find.capture,
    captureFindState: find.snapshot,
    restoreFindState: find.restore,
    mountFind: find.mount,
    // The index scrolls independently of the reading area. Keep its first
    // visible message in place when a route repaint replaces the DOM.
    captureScroll: (root: HTMLElement): MailConversationScroll | null => {
      if (!conversation) return null;
      const index = root.querySelector<HTMLElement>('.data-mail-conversation-index');
      if (!index || index.clientHeight === 0) return null;
      const bounds = index.getBoundingClientRect();
      let anchor: MailConversationScroll['anchor'] = null;
      for (const button of index.querySelectorAll<HTMLElement>('[data-mail-record]')) {
        const rect = button.getBoundingClientRect();
        if (rect.bottom > bounds.top && rect.top < bounds.bottom) {
          anchor = { record_id: button.getAttribute('data-mail-record')!, offset: rect.top - bounds.top };
          break;
        }
      }
      return { slug: conversation.slug, thread_id: conversation.thread_id, incarnation: conversation.incarnation,
        top: index.scrollTop, anchor };
    },
    restoreScroll: (root: HTMLElement, previous: MailConversationScroll | null): void => {
      if (!previous || !conversation || previous.slug !== conversation.slug
        || previous.thread_id !== conversation.thread_id || previous.incarnation !== conversation.incarnation) return;
      const index = root.querySelector<HTMLElement>('.data-mail-conversation-index');
      if (!index || index.clientHeight === 0) return;
      const anchor = previous.anchor;
      const target = anchor ? Array.from(index.querySelectorAll<HTMLElement>('[data-mail-record]'))
        .find(button => button.getAttribute('data-mail-record') === anchor.record_id) : null;
      index.scrollTop = target && anchor
        ? index.scrollTop + target.getBoundingClientRect().top - index.getBoundingClientRect().top - anchor.offset
        : previous.top;
    },
    // The route also repaints on unrelated mail-fact and connection updates.
    captureFocus: (active: HTMLElement | null | undefined): { slug: string; record_id: string; key: string } | null => {
      const key = active?.getAttribute('data-mail-focus');
      return key && ref ? { slug: ref.slug, record_id: ref.record_id, key } : null;
    },
    restoreFocus: (root: HTMLElement, previous: { slug: string; record_id: string; key: string } | null): void => {
      if (!previous || previous.slug !== ref?.slug || previous.record_id !== ref.record_id) return;
      const target = Array.from(root.querySelectorAll<HTMLElement>('[data-mail-focus]'))
        .find(node => node.getAttribute('data-mail-focus') === previous.key)
        ?? (previous.key.startsWith('draft:') ? root.querySelector<HTMLElement>('[data-mail-focus="drafts"]') : null)
        ?? (previous.key === 'drafts' || previous.key === 'reply' ? root.querySelector<HTMLElement>('[data-mail-focus="reply"], [data-mail-focus="drafts"]') : null)
        ?? (previous.key === 'mark' || previous.key === 'star' ? root.querySelector<HTMLElement>('[data-mail-focus="more"]') : null)
        ?? (previous.key === 'reply' || previous.key === 'reply-all' || previous.key === 'forward' ? root.querySelector<HTMLElement>('[data-mail-focus="error"]') : null);
      target?.focus({ preventScroll: true });
    },
    beforeLeave,
    /** The shell already accepted leaving unsaved work. Release the composer
     * as route disposal would, retaining its recovery copy, so an in-place
     * reading return does not need to destroy the whole Data route. */
    releaseComposeAfterLeave: (): boolean => {
      if (mutating || compose?.hasInFlightWork() || followUps?.hasInFlightWork() || opts.reminderLifecycle?.pending()) return false;
      opts.reminderLifecycle?.reset(); followUps?.reset();
      cancelCreateOpen(); compose?.destroy(); compose = null; portal?.remove(); portal = null;
      composeWasOpen = false; createClosed = null; composeTarget = 'reply';
      return true;
    },
    cancelCreateOpen,
    reset,
    hasUnsavedChanges: (): boolean => compose?.hasUnsavedChanges() === true || followUps?.hasUnsavedChanges() === true || opts.reminderLifecycle?.hasDraft() === true,
    hasInFlightWork: (): boolean => opening || mutating || compose?.hasInFlightWork() === true || followUps?.hasInFlightWork() === true || opts.reminderLifecycle?.pending() === true,
    isReading: (): boolean => loading || opening || refreshing || olderLoading,
    dispose: (): void => { opts.reminderLifecycle?.reset(); followUps?.dispose(); attachments.dispose(); find.reset(); disposed = true; generation++; readGeneration++; compose?.destroy(); portal?.remove(); },
  };
};
