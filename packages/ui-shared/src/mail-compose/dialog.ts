/** D-145 PA7 — mail-compose dialog renderer.
 *
 *  Wraps the PA5 form-renderer with a sender-Source picker, an
 *  AI-assist sidebar slot, and a submit / cancel footer. Mirrors the
 *  PA6 work-entity-dialog patterns:
 *    - Backdrop carries `data-action="close-mail-compose-on-backdrop"`
 *      (distinct from the close X / Cancel `close-mail-compose`); host
 *      MUST check `event.target === event.currentTarget` before
 *      closing on the backdrop action — otherwise click-bubbling from
 *      form-field inputs dismisses the dialog (PA6 P1 fold replicated
 *      here).
 *    - Submit + close + cancel buttons disable while
 *      `state.submitting === true`; the close X carries an
 *      `aria-disabled` mirror so screen readers announce the lock.
 *    - The sender-Source picker filters to send-capable Sources only;
 *      when zero send-capable Sources are registered, the picker
 *      collapses to a guidance banner + the submit button is disabled
 *      (defense-in-depth — host normally suppresses the dialog mount
 *      in this state; the substrate enforces independently).
 *
 *  Spec: D-145 § A.5 (Email compose UI). */

import { readUnseenLetters, unseenLettersNote } from '@recued/contracts';
import { describePickedInstantOnServer } from '../two-clock.js';
import type {
  FormDefinition,
  MailComposeAttachment,
  MailComposeDialogState,
  MailConversationItem,
  MailSenderSourceOption,
} from '@recued/contracts';
import { e } from '../template.js';
import { renderActionIcon } from '../icon-render.js';
import { renderForm } from '../form-renderer/render.js';
import { renderAiAssistSidebar } from './ai-assist-sidebar.js';
import type { AiAssistSidebarProps } from './ai-assist-sidebar.js';
import { renderMailComposeAttachmentPicker } from './attachment-picker.js';

/** Drop the `sender_source` ref input from the form-renderer's view of
 *  the mail_message schema — the dialog renders a dedicated From
 *  picker on top of the form, and the canonical-schema-derived ref
 *  control would create a parallel uncurated input that bypasses the
 *  picker's send_capable filter. Codex P2 fold.
 *
 *  The field-name match is exact — the schema's relationship is named
 *  `sender_source`; if a future schema renames the slot, this filter
 *  becomes a no-op (the form renders the new name) and the dialog's
 *  picker remains the single source of truth. */
const SENDER_SOURCE_FIELD_NAME = 'sender_source';

/** D-172 P2 — same treatment, same reason, for `attachments`.
 *
 *  The schema models it as `array<ref data.file>`, and the form renderer only
 *  upgrades a ref to a real picker when the target is `data.contact` — so
 *  leaving it in the generic form renders a bare text input expecting a typed
 *  `file:9a3c…` record id. The dedicated picker
 *  (`renderMailComposeAttachmentPicker`) replaces it, exactly as the From
 *  picker replaces `sender_source`.
 *
 *  ⚠ Both names are matched EXACTLY against the canonical schema. If a future
 *  schema renames either slot this filter silently becomes a no-op and the
 *  generic control reappears alongside the dedicated one — the same failure
 *  mode the sender_source note already calls out. The dialog test pins that
 *  neither name survives into the rendered form. */
const ATTACHMENTS_FIELD_NAME = 'attachments';
const DIALOG_OWNED_FIELD_NAMES = new Set([
  SENDER_SOURCE_FIELD_NAME,
  ATTACHMENTS_FIELD_NAME,
  // Reply headers are verified metadata, not an editable record reference.
  'in_reply_to',
]);
const stripDialogOwnedFields = (definition: FormDefinition): FormDefinition => ({
  kind: definition.kind,
  fields: definition.fields.filter((f) => !DIALOG_OWNED_FIELD_NAMES.has(f.name))
    .map(field => field.name === 'to' ? { ...field, description: 'Email addresses or contacts.' } : field),
});

export interface MailComposeDialogProps {
  /** PA5 `FormDefinition` produced by `formFromCanonicalSchema(MAIL_MESSAGE_SCHEMA)`.
   *  The renderer walks whatever is passed, minus the two slots the dialog
   *  owns directly (`sender_source`, `attachments`).
   *
   *  ⚠ This used to suggest hosts drop `attachments` "while attachment-send
   *  isn't shipped". Attachment-send SHIPPED with D-172 P2 and is drive-proven
   *  end to end over a real SMTP socket; the dialog now renders a dedicated
   *  picker for it. Passing a definition without the field is harmless (the
   *  dialog strips it anyway) but no longer meaningful. */
  definition: FormDefinition;
  state: MailComposeDialogState;
  /** Sender-Source picker options. The dialog filters to entries
   *  where `send_capable === true`. */
  sources: readonly MailSenderSourceOption[];
  /** D-172 P2 — display metadata for the ids in
   *  `state.values.attachments`, in any order. Optional: omitted (or missing
   *  an id) renders that chip unresolved rather than dropping it, so a host
   *  that has not wired an inventory read still shows what is attached. */
  attachments?: readonly MailComposeAttachment[];
  /** Host-owned async rewrite state. Omitted keeps the controls idle. */
  aiAssist?: Omit<AiAssistSidebarProps, 'submitting' | 'hasBody'>;
  /** The host is resolving an attachment choice. Sending and AI rewriting stay
   * locked until the chosen ids are reflected in the draft. */
  attachmentBusy?: boolean;
  insertAvailableTimes?: boolean;
  newerReplyNotice?: boolean;
  newerReplies?: readonly Pick<MailConversationItem, 'received_at' | 'from' | 'snippet'>[];
  savedDraft?: {
    status: string; scheduling: boolean; runAt: string; busyLabel?: string;
    /** What to say under the title when an email has already gone out from this draft, so that nobody sends it twice unawares. */
    sent?: string;
    scheduledEdit?: boolean;
    originalInstant?: number;
    sendIfNoReply?: boolean;
    /** D-269 — the SERVER's resolved zone, so "Send at" can say what the picked
     *  time means on the machine that will dispatch it.
     *
     *  ⚠ The send's EXECUTION is not wrong: `runAt` becomes an absolute instant
     *  and the mail goes exactly then. What was missing is the sentence naming
     *  the clock, which matters once the server may keep a different one.
     *  Absent ⇒ no line, rather than a guessed zone. */
    serverTimeZone?: string;
    /** D-264 — replaces the Save-to-mailbox label while that write is in
     *  flight, and after it lands. The draft stays open, so the outcome has
     *  to be visible on the control itself. */
    mailboxStatus?: string;
    purchaseOrder?: boolean;
    keepInRecued?: boolean;
  };
  discardConfirm?: boolean;
  discardError?: string;
  copyRecipientsOpen?: boolean;
  optionsOpen?: boolean;
  undoSend?: boolean;
  originalEmail?: {
    open: boolean;
    message?: { from: string; subject: string; body?: string | null; body_truncated?: boolean };
    status?: string;
    canRetry?: boolean;
  };
  recovery?: { message: string; locked: boolean; approvalsHref: string; historyHref: string };
  replyWatch?: { show?: boolean; available: boolean; scheduled?: boolean; enabled: boolean; afterMs: number; notifyOnReply: boolean; pendingHref?: string;
    waitingFor?: { selected: string; recipients: string[]; problem?: string };
    taskTracking?: { checked: boolean; available: boolean; title?: string; message?: string }; taskTrackingStatus?: string };
}

const dialogTitle = (state: MailComposeDialogState): string =>
  state.mode === 'reply' ? state.reply_all ? 'Reply all' : 'Reply'
    : state.mode === 'forward' ? 'Forward' : 'New mail';

/** D-264 — locator for the draft-only notice. Exported so a test finds it the
 *  way the DOM does rather than matching prose that can be reworded. */
export const SEND_UNAVAILABLE_ATTR = 'data-mail-compose-send-unavailable';

/** 2026-12-25 — what the email holds in letters that draw nothing: an AI may have written it, or somebody pasted it from a page, and a
 *  text box shows nothing of them. The host draws the window again when this changes under the owner's typing. */
export const mailComposeUnseenNotes = (values: { readonly subject: string; readonly body: string }): string[] =>
  (['subject', 'body'] as const).flatMap((name) => {
    const read = readUnseenLetters(values[name]);
    return read === null ? [] : [`Hidden in the ${name === 'body' ? 'message' : 'subject'}: ${unseenLettersNote(read)}`];
  });

export const renderMailComposeDialog = (
  props: MailComposeDialogProps,
): string => {
  const definition = stripDialogOwnedFields(props.definition);
  const recipientNames = new Set(['to', 'cc', 'bcc']);
  const fields = (names: 'to' | 'copies' | 'subject' | 'message'): string => renderForm({
    kind: definition.kind,
    fields: definition.fields.filter(field => names === 'to' ? field.name === 'to'
      : names === 'copies' ? field.name === 'cc' || field.name === 'bcc'
      : names === 'subject' ? field.name === 'subject'
      : !recipientNames.has(field.name) && (!props.originalEmail || field.name !== 'subject')),
  }, { values: props.state.values as unknown as Record<string, unknown>, errors: props.state.errors });
  const unseen = mailComposeUnseenNotes(props.state.values);
  const copyRecipientsOpen = props.copyRecipientsOpen ?? Boolean(props.state.values.cc.length || props.state.values.bcc.length);
  const copyCount = [...props.state.values.cc, ...props.state.values.bcc].filter(value => value.trim()).length;
  // D-264 — the picker lists every Source this dialog can do ANYTHING with.
  const composable = props.sources.filter((s) => props.state.mode === 'reply'
    ? (s.send_capable || s.draft_capable) && s.id === props.state.values.sender_source
    : s.send_capable || s.draft_capable);
  const senderPicker = renderSenderSourcePicker(
    props.state.values.sender_source,
    composable,
  );
  /** The Send gate is PER-SOURCE, not per-install. With a mixed set — one
   *  mailbox that sends, one that only drafts — an install-level check would
   *  leave Send enabled while a draft-only Source is selected, and the press
   *  would die at `composeStateToSendPayload`'s sender check instead. That is
   *  the refusing-button failure D-264 exists to avoid, moved one layer down.
   *
   *  With nothing selected yet, fall back to the install-level question, which
   *  is what shipped before this change. */
  const selectedSource = composable.find(
    (s) => s.id === props.state.values.sender_source,
  ) ?? null;
  const cannotSubmit = selectedSource === null
    ? composable.every((s) => s.send_capable !== true)
    : selectedSource.send_capable !== true;
  /** Saving a draft is NOT a send. It writes to `mail_drafts` and touches no
   *  provider, so it is gated on whether ANY Source can hold one — never on
   *  `cannotSubmit`, which is the whole point of the split. */
  const cannotDraft = composable.length === 0;
  /** D-264 — writing the draft into the mail account's own Drafts folder needs
   *  the SELECTED source to support it, for the same per-source reason Send
   *  does: an install-level check would leave the control live while a source
   *  that cannot hold a mailbox copy is chosen, and the press would die at the
   *  provider. With nothing selected yet, fall back to the install question. */
  const cannotSaveToMailbox = selectedSource === null
    ? composable.every((s) => s.draft_capable !== true)
    : selectedSource.draft_capable !== true;
  const assistBusy = props.aiAssist?.busyAction !== undefined
    && props.aiAssist.busyAction !== null;
  const attachmentBusy = props.attachmentBusy === true;
  const submitDisabled = props.state.submitting === true
    || props.discardConfirm === true
    || props.recovery?.locked === true
    || cannotSubmit
    || assistBusy
    || attachmentBusy;
  const submittingAttr = submitDisabled ? ' disabled' : '';
  const draftDisabled = props.state.submitting === true
    || props.discardConfirm === true
    || props.recovery?.locked === true
    || cannotDraft
    || assistBusy
    || attachmentBusy;
  const draftAttr = draftDisabled ? ' disabled' : '';
  const mailboxDisabled = props.state.submitting === true
    || props.discardConfirm === true
    || props.recovery?.locked === true
    || cannotSaveToMailbox
    || assistBusy
    || attachmentBusy;
  const mailboxAttr = mailboxDisabled ? ' disabled' : '';
  const reviewMessages = props.savedDraft?.scheduling ? [] : props.newerReplies ?? [];
  const submitLabel = props.state.submitting === true ? props.savedDraft?.busyLabel ?? 'Sending…'
    : props.undoSend ? 'Review send' : reviewMessages.length ? 'Send this draft' : 'Send';
  const replyReview = reviewMessages.length ? `<section class="mail-compose-newer-replies" aria-labelledby="mail-compose-newer-replies"
    data-mail-compose-newer-replies tabindex="-1">
    <h3 id="mail-compose-newer-replies">New replies in this conversation</h3>
    <p>Your draft still replies to the original email.</p>
    <ul>${reviewMessages.map(reply => {
      const time = new Date(reply.received_at);
      return `<li><strong>${e(reply.from || 'Unknown sender')}</strong>
        ${Number.isFinite(time.getTime()) ? `<time datetime="${e(time.toISOString())}">${e(time.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}</time>` : ''}
        ${reply.snippet ? `<p>${e(reply.snippet)}</p>` : ''}</li>`;
    }).join('')}</ul>
  </section>` : '';
  const submitError = props.state.submit_error
    ? `<div class="mail-compose-submit-error" role="alert">${e(props.state.submit_error)}</div>`
    : '';
  /** D-264 — say WHY Send is off. A disabled control with no explanation reads
   *  as a broken surface; this is the one state where the dialog is fully
   *  usable for drafting and cannot send, so it is named rather than implied.
   *  Only shown when drafting actually works — `cannotDraft` means the dialog
   *  should not have opened, and the route's own empty state covers that. */
  const sendUnavailable = cannotSubmit && !cannotDraft
    ? `<p class="mail-compose-send-unavailable" role="status" ${SEND_UNAVAILABLE_ATTR}>`
      + `This mailbox can save drafts but cannot send. `
      + `Save this message, then connect outbound sending to send it.</p>`
    : '';
  // Lock close while sending — the rpc is in flight, dismissing would
  // strand the request mid-call.
  const closeLockAttr =
    props.state.submitting === true ? ' aria-disabled="true" disabled' : '';
  const fieldsLocked = props.state.submitting || props.recovery?.locked || props.discardConfirm;
  const fieldsAttr = fieldsLocked ? ' disabled' : '';
  const original = props.originalEmail;
  const sourceMessage = original?.message;
  const originalEmail = original ? `
    <details class="mail-compose-original" data-mail-compose-original${original.open ? ' open' : ''}>
      <summary data-mail-compose-disclosure="original-email">View original email</summary>
      <div class="mail-compose-original-content">
        ${sourceMessage ? `
          <p class="mail-compose-reply-context">${e(sourceMessage.from)}</p>
          <p><strong>${e(sourceMessage.subject || '(No subject)')}</strong></p>
          <p class="mail-compose-original-body">${e(sourceMessage.body ?? 'The original email text is unavailable.') || '(Empty email)'}</p>
          ${sourceMessage.body_truncated ? '<p class="mail-compose-reply-context">Showing part of the original email.</p>' : ''}` : ''}
        ${original.status ? `<p role="status">${e(original.status)}</p>` : ''}
        ${original.canRetry ? `<button type="button" data-action="retry-mail-reply-original"${fieldsAttr}>Retry loading original email</button>` : ''}
      </div>
    </details>` : '';
  const { savedDraft, replyWatch } = props;
  const schedule = savedDraft?.scheduling ? savedDraft : undefined;
  // datetime-local uses the browser clock. Show the dispatch time on the server
  // clock when its zone differs.
  const picked = schedule ? schedule.originalInstant ?? Date.parse(schedule.runAt) : NaN;
  const serverTime = Number.isFinite(picked) ? describePickedInstantOnServer(picked, schedule?.serverTimeZone) : null;
  const task = replyWatch?.taskTracking;
  const options = `
    ${props.undoSend !== undefined && !schedule ? `<label class="mail-compose-option-check">
      <input type="checkbox" data-mail-undo-send${props.undoSend ? ' checked' : ''}${submittingAttr}>
      <span>Give me 20 seconds to undo sending</span>
    </label>` : ''}
    ${savedDraft && !schedule ? `<button type="button" data-action="schedule-mail-draft"${submittingAttr}>${renderActionIcon('schedule')}<span>Schedule…</span></button>` : ''}
    ${replyWatch && (replyWatch.show || replyWatch.available || replyWatch.enabled || replyWatch.pendingHref) ? `<fieldset class="mail-compose-options"${submittingAttr}>
      <legend>After sending</legend>
      <label class="mail-compose-option-check">
        <input type="checkbox" data-mail-follow-up-control="enabled"${replyWatch.enabled ? ' checked' : ''}${!replyWatch.available && !replyWatch.enabled ? ' aria-disabled="true"' : ''}>
        <span>Watch for a reply</span>
      </label>
      ${!replyWatch.available && !replyWatch.enabled ? '<p>Reply watches from the composer are unavailable on this server.</p>' : ''}
      ${replyWatch.enabled ? `<label class="mail-compose-option-field">Check for a reply after
        <select data-mail-follow-up-control="after" aria-label="Reply check interval">${[
          [3600000, '1 hour'], [86400000, '1 day'], [172800000, '2 days'], [604800000, '1 week'],
          ...([3600000, 86400000, 172800000, 604800000].includes(replyWatch.afterMs) ? [] : [[replyWatch.afterMs, `${replyWatch.afterMs / 3600000} hours`]]),
        ].map(([value, label]) => `<option value="${value}"${value === replyWatch.afterMs ? ' selected' : ''}>${label}</option>`).join('')}</select>
      </label>
      ${replyWatch.waitingFor ? `<label class="mail-compose-option-field">Waiting for
        <select data-mail-follow-up-control="waiting-for">
          ${replyWatch.waitingFor.problem ? '<option value="__review__" disabled selected>Choose who to wait for</option>' : ''}
          <option value=""${!replyWatch.waitingFor.problem && !replyWatch.waitingFor.selected ? ' selected' : ''}>Anyone on To/Cc</option>
          ${replyWatch.waitingFor.recipients.map(address => `<option value="${e(address)}"${!replyWatch.waitingFor!.problem && replyWatch.waitingFor!.selected === address ? ' selected' : ''}>${e(address)}</option>`).join('')}
        </select>
      </label>${replyWatch.waitingFor.problem ? `<p role="status">${e(replyWatch.waitingFor.problem)}</p>` : ''}` : ''}
      <label class="mail-compose-option-check">
        <input type="checkbox" data-mail-follow-up-control="notify"${replyWatch.notifyOnReply ? ' checked' : ''}>
        <span>Notify me when a reply arrives</span>
      </label>
      <p>${replyWatch.available
        ? `The interval starts when the email is sent. Recued verifies the Sent copy before starting the watch.${replyWatch.scheduled ? '' : ' This server supports watches with Send.'}`
        : 'This server cannot start reply watches from the composer. Turn off the watch to send this email, or keep it for later.'}</p>` : ''}
      ${replyWatch.pendingHref ? `<a href="${e(replyWatch.pendingHref)}">View reply watch request</a>` : ''}
    </fieldset>` : ''}
    ${replyWatch?.enabled && (task || replyWatch.taskTrackingStatus) ? `<fieldset class="mail-compose-options"${submittingAttr}>
      <legend>After Sent verification</legend>
      ${task ? `<label class="mail-compose-option-check">
        <input type="checkbox" data-mail-follow-up-control="task"${task.checked ? ' checked' : ''}${!task.checked && !task.available ? ' disabled' : ''}>
        <span>Keep tracking ${task.title ? `“${e(task.title)}”` : 'this task'}</span>
      </label>
      <p>${e(task.message ?? 'Moves the task link to the new reply watch once Recued verifies the exact sent email.')}</p>` : ''}
      ${replyWatch.taskTrackingStatus ? `<p role="status">${e(replyWatch.taskTrackingStatus)}</p>` : ''}
    </fieldset>` : ''}
    ${savedDraft && !schedule && !savedDraft.purchaseOrder && !savedDraft.keepInRecued ? `<button type="button" data-action="save-mail-draft-to-mailbox"${mailboxAttr} title="${
        cannotSaveToMailbox
          ? 'This mailbox cannot keep drafts in its own Drafts folder.'
          : 'Save a copy into this account&#39;s Drafts folder so you can finish it in your mail app.'
      }">${renderActionIcon('mailbox')}<span>${savedDraft.mailboxStatus ?? 'Save to mailbox'}</span></button>` : ''}
  `.trim();
  const delivery = `
    ${savedDraft?.purchaseOrder ? '<p>Use the purchase request to change the approved recipient or order terms.</p>' : ''}
    ${sendUnavailable}
    ${schedule ? `<fieldset class="mail-compose-options"${submittingAttr}>
      <legend>Before sending</legend>
      <label class="mail-compose-option-field">Send at
        <input type="datetime-local" data-mail-draft-time value="${e(schedule.runAt)}"${submittingAttr}>
      </label>
      ${serverTime === null ? '' : `<p data-mail-draft-server-time>${e(serverTime)}</p>`}
      ${schedule.sendIfNoReply !== undefined ? `<label class="mail-compose-option-check">
        <input type="checkbox" data-mail-schedule-condition${schedule.sendIfNoReply ? ' checked' : ''}${submittingAttr}>
        <span>Skip if they’ve replied</span>
      </label>` : ''}
    </fieldset>` : ''}
    ${schedule ? options : options ? `<details class="mail-compose-more" data-mail-compose-more${props.optionsOpen ? ' open' : ''}>
      <summary data-mail-compose-disclosure="options"><span>Mail options</span>${replyWatch?.enabled ? '<small>Reply watch on</small>' : ''}</summary>
      <div class="mail-compose-more-content">${options}</div>
    </details>` : ''}
    ${savedDraft ? `<p role="status" data-mail-draft-status>${e(savedDraft.status)}</p>` : ''}
    ${submitError}
  `.trim();
  return `
    <div
      class="mail-compose-backdrop"
      data-action="close-mail-compose-on-backdrop"
      data-mode="${e(props.state.mode)}"
    >
      <div
        class="mail-compose-dialog"
        role="dialog"
        tabindex="-1"
        aria-modal="true"
        aria-labelledby="mail-compose-title"
        data-mode="${e(props.state.mode)}"
      >
        <header class="mail-compose-header">
          <div class="mail-compose-heading">
            <h2 class="mail-compose-title" id="mail-compose-title">${e(schedule?.scheduledEdit ? 'Edit scheduled email' : dialogTitle(props.state))}</h2>
            ${props.savedDraft?.sent ? `<p role="status" class="mail-compose-reply-context" data-mail-draft-sent>${e(props.savedDraft.sent)}</p>` : ''}
            ${props.newerReplyNotice ? '<p role="status" class="mail-compose-reply-context">This conversation has a newer synced email. The draft still replies to the selected email.</p>' : ''}
          </div>
          <button
            type="button"
            class="mail-compose-close"
            data-action="close-mail-compose"
            aria-label="Close"${closeLockAttr}
          >${renderActionIcon('close')}</button>
        </header>
        ${props.discardConfirm ? `<div class="mail-compose-discard" role="alertdialog" aria-modal="true" aria-labelledby="mail-compose-leave-title"><p id="mail-compose-leave-title">${props.recovery ? 'Keep this email for later?' : 'Discard this unsaved draft?'}</p>${props.recovery ? '<p>Keep this draft in this browser tab for up to 7 days, discard it, or continue editing.</p>' : ''}${props.discardError ? `<p role="alert">${e(props.discardError)}</p>` : ''}<div class="mail-compose-discard-actions"><button type="button" data-action="keep-mail-compose">Keep editing</button>${props.recovery ? `<button type="button" data-action="keep-mail-compose-for-later"${props.state.submitting || assistBusy || attachmentBusy ? ' disabled' : ''}>Keep draft for later</button>` : ''}<button type="button" data-action="discard-mail-compose">Discard draft</button></div></div>` : ''}
        <div class="mail-compose-body">
          <form class="mail-compose-form" data-form-kind="mail_message">
            <div class="mail-compose-message">
              ${props.recovery ? `<div class="mail-compose-recovery"><p role="status" data-mail-compose-recovery-status>${e(props.recovery.message)}</p>
                ${props.recovery.locked ? `<p><a href="${e(props.recovery.approvalsHref)}">Open Approvals</a> · <a href="${e(props.recovery.historyHref)}">Recipe run history</a></p>` : ''}</div>` : ''}
              ${replyReview}
              <fieldset class="mail-compose-fields" aria-label="Message details"${fieldsAttr}>
                ${senderPicker}
                ${fields('to')}
                <details class="mail-compose-copy-recipients" data-mail-compose-copy-recipients${copyRecipientsOpen || props.state.errors.cc || props.state.errors.bcc ? ' open' : ''}>
                  <summary>Cc and Bcc${copyCount ? ` (${copyCount})` : ''}</summary>
                  ${fields('copies')}
                </details>
                ${original ? fields('subject') + originalEmail : ''}
                ${fields('message')}
                ${unseen.length === 0 ? '' : `<div role="status" class="mail-compose-reply-context" data-mail-compose-unseen>${unseen.map((note) => `<p>${e(note)}</p>`).join('')}
                  <button type="button" class="mail-compose-times-action" data-action="remove-mail-unseen"${assistBusy ? ' disabled' : ''}>Take it out</button></div>`}
                ${props.insertAvailableTimes && !schedule ? `<button type="button" class="mail-compose-times-action" data-action="insert-mail-available-times"${assistBusy || attachmentBusy ? ' disabled' : ''}>Insert available times…</button>` : ''}
                ${renderAiAssistSidebar({
                  submitting: props.state.submitting || props.recovery?.locked || attachmentBusy || props.discardConfirm === true,
                  mode: props.state.mode,
                  ...props.aiAssist,
                  hasBody: props.state.values.body.trim().length > 0,
                })}
                ${props.state.original_attachments_omitted ? '<p role="status" class="mail-compose-reply-context">Original attachments are not added automatically. Add any files you want to forward below.</p>' : ''}
                ${renderMailComposeAttachmentPicker({
                  attachment_ids: props.state.values.attachments,
                  known: props.attachments ?? [],
                  submitting: props.state.submitting || props.recovery?.locked || assistBusy || attachmentBusy,
                })}
              </fieldset>
            </div>
            <div class="mail-compose-side">
              ${delivery.length === 0 ? '' : `<fieldset class="mail-compose-delivery" aria-label="Delivery and drafts"${fieldsAttr}>${delivery}</fieldset>`}
            </div>
          </form>
        </div>
        <footer class="mail-compose-actions">
          ${schedule && !schedule.scheduledEdit ? `<button type="button" data-action="back-from-mail-schedule"${fieldsAttr}>Back to message</button>` : ''}
          <button type="button" class="mail-compose-cancel" data-action="close-mail-compose"${closeLockAttr || fieldsAttr}>Cancel</button>
          ${savedDraft && !schedule ? `<button type="button" data-action="save-mail-draft"${draftAttr}>${renderActionIcon('save')}<span>Save draft</span></button>` : ''}
          ${schedule
            ? `<button type="button" class="mail-compose-submit" data-action="schedule-mail-draft"${submittingAttr}>
                ${renderActionIcon('schedule')}<span>${e(schedule.busyLabel ?? (schedule.scheduledEdit ? 'Review scheduled changes' : 'Review scheduled send'))}</span>
              </button>`
            : `<button type="button" class="mail-compose-submit" data-action="submit-mail-compose"${submittingAttr}>
                ${renderActionIcon('send')}<span>${e(submitLabel)}</span>
              </button>`}
        </footer>
      </div>
    </div>
  `;
};

/** D-264 — takes every COMPOSABLE Source (send- or draft-capable), not the
 *  send-capable subset. A mailbox that can only hold a draft still belongs in
 *  the From list; what it cannot do is gated on the Send button instead. */
const renderSenderSourcePicker = (
  selected_source_id: string,
  sendCapable: readonly MailSenderSourceOption[],
): string => {
  if (sendCapable.length === 0) {
    return `
      <div class="mail-compose-sender-readonly" role="status">
        <strong>No send-capable mail Source.</strong> Connect a mail Source with outbound send (Settings → Connections → Mail) before composing.
      </div>
    `;
  }
  if (sendCapable.length === 1) {
    const only = sendCapable[0];
    return `
      <div class="mail-compose-sender-static">
        <span class="mail-compose-sender-label">From</span>
        <span class="mail-compose-sender-value" data-source-id="${e(only.id)}">${e(only.label)}</span>
      </div>
    `;
  }
  const options = sendCapable
    .map((s) => {
      const sel = s.id === selected_source_id ? ' selected' : '';
      return `<option value="${e(s.id)}"${sel}>${e(s.label)}</option>`;
    })
    .join('');
  return `
    <div class="mail-compose-sender-picker">
      <label class="mail-compose-sender-label" for="mail-compose-sender-select">From</label>
      <select
        id="mail-compose-sender-select"
        class="mail-compose-sender-select"
        data-action="select-mail-compose-sender"
        aria-label="From"
      >${options}</select>
    </div>
  `;
};
