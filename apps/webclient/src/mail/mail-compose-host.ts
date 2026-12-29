/** D-145 PA7 / D-172 P2 — the webclient host for the mail compose dialog.
 *
 *  ── What a "host" owns here ───────────────────────────────────────
 *  The dialog (`@recued/ui-shared` `renderMailComposeDialog`) is a pure
 *  string renderer and the state machine (`@recued/contracts`
 *  `mail-compose/state`) is pure transitions. Neither touches the DOM or the
 *  wire. This module is the only piece that does: it holds the state, mounts
 *  the markup, delegates events back into the transitions, and dispatches the
 *  send.
 *
 *  It is deliberately mount-shaped rather than route-shaped so Chat can reuse
 *  it verbatim — `mountMailCompose(host, deps)` takes any element. The
 *  `#mail` route is one caller, not the owner.
 *
 *  ── The send is a RUN, not a send ─────────────────────────────────
 *  ⛔ There is no rpc that sends mail, by design. D-177 N.12 removed
 *  `collection.mail.send` from the wire method set — with a ratchet pinning
 *  its absence — because outbound mail is a side-effecting action and every
 *  action is gated at the one enforcement boundary. So Send dispatches
 *  `execute({ recipe_id: SEND_COMPOSED_MAIL_RECIPE_ID, config })`; the server
 *  runs the engine, the `core.mail.send` step lifts to `ask` at the D-157
 *  gate, and the owner approves in Approvals before anything leaves.
 *
 *  ⚠ THAT MEANS A SUCCESSFUL DISPATCH IS NOT A SENT MESSAGE, and this surface
 *  must never say it is. `submitOutcome` distinguishes the two so the copy
 *  can: `held` (the normal path — waiting on approval) vs `sent` (the run
 *  completed outright, which happens only if the gate is pre-satisfied).
 *  Reporting "Sent" on a held run would be the failure this whole gate exists
 *  to prevent, stated by the UI.
 *
 *  ── Deps are seams, not rpc ───────────────────────────────────────
 *  Every server touch is a narrow caller the bootstrap supplies, matching the
 *  convention in the other routes. Tests drive the real module with stubbed
 *  callers instead of hand-building requests. */

import {
  parseMailFollowUpPreference, readMailFollowUpTaskContinuation, parsePreapprovalJson, mailFollowUpHref, mailFollowUpRecipientReason, parseMailFollowUpAddress, type MailFollowUpPreference, type MailFollowUpSendRequest, type MailFollowUpSendIntent, type MailFollowUpTaskContext,
  mailFollowUpRecipients, mailFollowUpWaitingForMatches,
  MAIL_MESSAGE_SCHEMA,
  PREAPPROVAL_LIMITS,
  MAIL_COMPOSE_REWRITE_ACTIONS,
  REWRITE_COMPOSED_MAIL_RECIPE_ID,
  DRAFT_COMPOSED_MAIL_RECIPE_ID,
  MAIL_DRAFT_BRIEF_MAX,
  MAIL_DRAFT_SOURCE_MAX,
  isMailComposeModelSlot,
  isPurchaseOrderMailReference,
  isIntakeReplyMailReference,
  type MailComposeModelSlot,
  SAVE_COMPOSED_DRAFT_TO_MAILBOX_RECIPE_ID,
  SEND_COMPOSED_MAIL_RECIPE_ID,
  addComposeAttachmentsTransition,
  closeComposeTransition,
  composeDialog,
  composePayloadToSendRecipeConfig,
  composeRewriteRecipeConfig,
  composeDraftRecipeConfig,
  composeStateToSendPayload,
  formFromCanonicalSchema,
  initialMailComposeState,
  RpcError,
  openCreateComposeTransition,
  openReplyComposeTransition,
  openForwardComposeTransition,
  removeComposeAttachmentTransition,
  setComposeErrorsTransition,
  setComposeSubmitErrorTransition,
  setComposeSubmittingTransition,
  setComposeValuesTransition,
  parseMailDraftContent,
  mailDraftRecipeConfig,
  normalizeMailReplyMessageId,
  readUnseenLetters,
  type ComposeDispatchHooks, type MailComposeValues,
  type MailDraft, type MailDraftContent, type MailDraftSource, type ServerRpcRegistry, type PreparePreapproval, type ScheduledMailEdit,
  type MailComposeAttachment,
  type MailComposeState,
  type MailMessageRef,
  type MailMessageSnapshot,
  type MailReplyOriginalRequest,
  type MailReplyContext,
  type MailForwardContext,
  type MailComposeAiAction,
  type MailSenderSourceOption,
} from '@recued/contracts';
import { mailComposeDraftLabel, mailComposeUnseenNotes, renderMailComposeDialog, stampZone, type AiAssistSidebarProps } from '@recued/ui-shared';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { mailRecoveryStatusText, parseMailRecovery, type MailRecoveryEntry, type MailRecoveryStore } from './compose-recovery.js';
import { contactContextHref, readSelectedContactContext, type SelectedContactContext } from '../contacts/contact-context.js';
import { serializeShellRoute } from '../shell/route.js';
import { openAvailableTimesPicker, type MailCalendarTimeCallers } from './available-times-picker.js';
import { mailDraftSentNotice } from './mail-draft-search.js';
import { readMailReplyChanges, type MailConversationRead, type MailReplyReviewAnchor, type MailReplyReviewMessage } from './reply-send-review.js';

// ════════════════════════════════════════════════════════════════
// Caller seams
// ════════════════════════════════════════════════════════════════

/** One `collection.mail.list` row — enough to identify the mailbox and decide
 * whether the compose surface may honestly open. */
export interface MailInstanceSummary {
  slug: string;
  adapter_type: string;
  send_capable: boolean;
  /** D-264 — can this mailbox hold a draft? Independent of `send_capable`
   *  in both directions; see `MailSenderSourceOption.draft_capable`. */
  draft_capable: boolean;
  account_email: string;
}

/** `collection.mail.list` — enrolled mail instances with send capability. */
export type MailInstanceListCaller = () => Promise<{
  instances: ReadonlyArray<MailInstanceSummary>;
}>;

/** The closed readiness answer shared by every compose entry point.
 *
 * `none` and `unavailable` must never collapse together: the former authorizes
 * a setup suggestion, while the latter proves only that Recued could not check.
 * Likewise, a read-only mailbox deserves a repair path rather than the new-
 * account path. */
export type MailComposeReadiness =
  | { status: 'loading' }
  | { status: 'none' }
  | { status: 'read_only'; mailboxes: readonly MailSenderSourceOption[] }
  /** D-264 — at least one mailbox can hold a draft, none can send. Compose
   *  OPENS here: Save draft works, Send and Schedule do not. Distinct from
   *  `read_only`, which can do neither and still deserves its repair path. */
  | { status: 'draft_only'; mailboxes: readonly MailSenderSourceOption[] }
  | { status: 'ready'; mailboxes: readonly MailSenderSourceOption[] }
  | { status: 'unavailable' };

/** @deprecated D-264 renamed this — it has not been a send-only question since
 *  a mailbox could be draft-capable and not send-capable. Kept as an alias so
 *  out-of-file callers keep compiling. */
export type MailSendReadiness = MailComposeReadiness;

/** `execute` — narrowed to the two fields this surface sets. */
export type MailComposeExecuteCaller = (args: {
  recipe_id: string;
  config: Record<string, unknown>;
  mail_follow_up?: MailFollowUpSendRequest;
  mail_draft?: MailDraftSource;
}) => Promise<unknown>;

/** Prompt the owner for files to attach. The host does not own a file browser;
 *  the route supplies one and returns display metadata for the chosen IDs.
 *  Returning `[]` (or the caller being absent) means "nothing picked". The
 *  optional signal retires a body-level chooser when its compose owner closes. */
export type MailComposeFilePickCaller = (
  selected: readonly string[],
  signal?: AbortSignal,
  anchor?: MailMessageRef,
) => Promise<readonly MailComposeAttachment[]>;

type ReplyWatchCapabilities = ServerRpcRegistry['mail.follow_up.send.capabilities']['response'];

export interface MailComposeDeps {
  calendarTimes?: MailCalendarTimeCallers;
  replyWatch?: {
    capabilities(): Promise<ReplyWatchCapabilities>;
    taskContext?(args: { watch_id: string; draft_id: string }): Promise<MailFollowUpTaskContext>;
    prepared?(intent: MailFollowUpSendIntent): void;
  };
  /** Notify a host when a dialog opens, closes, or changes its busy state. */
  onStateChanged?: () => void;
  /** The kept copy may have a new ID after a server save retired its predecessor. */
  onKeptForLater?: (id: string) => void;
  /** D-269 step 1 — the server's resolved IANA zone for a scheduled send's
   *  activation stamp. Absent ⇒ this browser's, as before. */
  serverTimeZone?: () => string | undefined;
  listMailInstances: MailInstanceListCaller;
  runExecute: MailComposeExecuteCaller;
  draftModels?: {
    list(): Promise<NonNullable<AiAssistSidebarProps['draftModels']>>;
    run(args: ServerRpcRegistry['mail.compose.draft']['request']): Promise<ServerRpcRegistry['mail.compose.draft']['response']>;
  };
  /** Absent ⇒ chips render unresolved (id + "size unknown") rather than
   *  vanishing. The compose still works; only the labels degrade. */
  getFiles?: (ids: readonly string[]) => Promise<readonly MailComposeAttachment[]>;
  /** Absent ⇒ the Attach control is inert. Surfaced rather than hidden so the
   *  affordance does not silently disappear on a partially wired host. */
  pickFiles?: MailComposeFilePickCaller;
  /** Resolve a recipient ref to an address. Default: pass through anything
   *  that already looks like an address, reject otherwise — a host with a
   *  contact graph supplies the real resolver. */
  resolveContactEmail?: (ref: string) => string | null;
  drafts?: MailDraftCallers;
  /** Same-tab, paired-server-scoped unfinished forms. Never a send queue. */
  recovery?: MailRecoveryStore;
  /** D-408 — hand this saved reply to its email's thread Chat. Absent: the composer offers no such action. */
  askChatAboutDraft?: (args: { email: { slug: string; record_id: string }; draft_id: string; revision: number; body: string }) => Promise<void>;
}

export type MailDraftCallers = {
  [K in 'create' | 'get' | 'list' | 'update' | 'delete']: (
    args: ServerRpcRegistry[`mail.drafts.${K}`]['request']
  ) => Promise<ServerRpcRegistry[`mail.drafts.${K}`]['response']>;
} & { readReplyOriginal?(request: MailReplyOriginalRequest): Promise<MailMessageSnapshot>;
  readReplyConversation?: MailConversationRead;
  /** "Give me 20 seconds to undo sending": can this server do it, and does it keep the tick in a saved draft? */
  undoSend?(): Promise<{ available: boolean; kept: boolean }>;
  prepare(request: PreparePreapproval): Promise<import('@recued/contracts').PreapprovalResult>;
  openReview(proposalId: string): void; changed?(): void };

/** What a dispatch actually achieved. See the header — `held` is the normal
 *  outcome and MUST NOT be reported as sent. */
export type MailComposeSubmitOutcome = 'held' | 'sent';

export interface MailComposeMount {
  /** Open a new compose, optionally addressed to editable recipient refs. */
  openCreate(options?: { to?: readonly string[]; contactContext?: SelectedContactContext; brief?: string; focusAi?: boolean }): boolean;
  /** Open a compose prefilled from a thread. */
  openReply(context: MailReplyContext, recipients?: 'sender' | 'all', anchor?: MailReplyReviewAnchor): boolean;
  /** Quote the complete original in a new conversation with no recipients. */
  openForward(context: MailForwardContext, anchor?: MailMessageRef): boolean;
  /** `undone`: the email of a send the owner undid. "Give me 20 seconds to undo sending" was ticked for it, so it comes
   *  back ticked. */
  openSaved(draftId: string, isCurrent?: () => boolean, matches?: (draft: MailDraft) => boolean,
    review?: { original: MailMessageSnapshot; newerMessage: boolean }, undone?: boolean): Promise<boolean>;
  openScheduledEdit(edit: ScheduledMailEdit): boolean;
  restoreRecovery(id: string, isCurrent?: () => boolean, expected?: MailRecoveryEntry): Promise<boolean>;
  /** Current state — exposed for the route's own empty-state decisions. */
  state(): MailComposeState;
  /** Current send-readiness projection. */
  readiness(): MailComposeReadiness;
  /** Re-read mail instances from the server. */
  refresh(): Promise<MailComposeReadiness>;
  /** Live-DOM-aware draft check for shell leave guards. */
  hasUnsavedChanges(): boolean;
  /** A send, file choice, or rewrite action that has not settled yet. */
  hasInFlightWork(): boolean;
  /** Last dispatch outcome, or null if none has completed. */
  lastOutcome(): MailComposeSubmitOutcome | null;
  destroy(): void;
}

// ════════════════════════════════════════════════════════════════
// Helpers
// ════════════════════════════════════════════════════════════════

const MAIL_ADAPTER_LABELS: Readonly<Record<string, string>> = {
  gmail: 'Gmail',
  graph: 'Outlook',
  imap: 'IMAP',
};

/** A mail instance row → the dialog's sender option.
 *
 *  ⛔ `mail_instance_slug` IS THE ROW'S OWN `slug`, NEVER DERIVED FROM THE ID.
 *  `MailSenderSourceOption` documents why: a trailing-segment heuristic
 *  collapsed `recued.mail_message` and `hubspot.<conn>.mail_message` onto the
 *  same slug. The row carries the real one; use it. */
/** D-264 — compose values → `MailDraftContent`, in DRAFT mode.
 *
 *  ⛔ **THE `'draft'` ARGUMENT IS THE WHOLE FEATURE, AND DROPPING IT IS
 *  SILENT.** Without it the save path runs the SEND gate, a draft-only mailbox
 *  fails `sender_source`, and Save draft becomes a button that looks available
 *  and refuses — the exact failure D-264 exists to remove. That line lived
 *  inside `mountMailCompose`'s closure, where this repo's no-DOM test setup
 *  could not reach it and a mutation removing it stayed green. Lifted here for
 *  the same reason as the two mappings above: a wrong field is silent, so it
 *  gets a test.
 *
 *  Pure modulo the supplied hooks. The caller owns painting the errors. */
export const mailDraftContentFromCompose = (
  values: MailComposeValues,
  hooks: ComposeDispatchHooks,
  prior?: MailDraftContent,
): { ok: true; content: MailDraftContent } | { ok: false; errors: Readonly<Record<string, string>> } => {
  const result = composeStateToSendPayload(values, hooks, 'draft');
  if (!result.ok) return { ok: false, errors: result.errors };
  // Fields the compose form does not own but a reply thread must keep.
  const extras: Record<string, unknown> = {};
  for (const key of ['references', 'reply_to', 'reconciliation_id'] as const) {
    if (prior?.[key] !== undefined) extras[key] = prior[key];
  }
  return {
    ok: true,
    content: parseMailDraftContent({
      ...extras,
      ...composePayloadToSendRecipeConfig(result.payload),
      body_format: prior?.body_format === 'html' && prior.body === values.body ? 'html' : 'text',
    }),
  };
};

/** D-264 — may the compose dialog open, and with which sender defaulted?
 *
 *  ⛔ **THIS IS THE JOIN THAT WAS DEAD.** `openCreate` gated on
 *  `readiness === 'ready'` AND a SEND-capable first sender, while both entry
 *  points had been taught to call it on `draft_only`. Both callers ignore its
 *  `false` return, so New mail silently did nothing for exactly the users D-264
 *  was built for — in Mail and in Chat. Nothing was red: the readiness
 *  derivation had tests, the dialog renderer had tests, and the rule BETWEEN
 *  them had none.
 *
 *  Lifted out of the closure because this repo has no jsdom — the mount is
 *  verified in a real browser, which is precisely why a rule living inside it
 *  gets no unit coverage. Pure, so it does.
 *
 *  Returns the Source to default the picker to, or `null` when the dialog must
 *  not open. Prefers a sender that can actually send, so a mixed install opens
 *  fully usable rather than in its most restricted state. */
export const mailComposeOpenSender = (
  readiness: MailComposeReadiness,
  sources: readonly MailSenderSourceOption[],
): MailSenderSourceOption | null => {
  if (readiness.status !== 'ready' && readiness.status !== 'draft_only') return null;
  return sources.find((s) => s.send_capable)
    ?? sources.find((s) => s.draft_capable)
    ?? null;
};

export const senderOptionFromInstance = (row: {
  slug: string;
  adapter_type: string;
  send_capable: boolean;
  draft_capable?: boolean;
  account_email: string;
}): MailSenderSourceOption => {
  const kind = MAIL_ADAPTER_LABELS[row.adapter_type] ?? row.adapter_type;
  const email = row.account_email.length > 0 ? row.account_email : row.slug;
  return {
    id: row.slug,
    label: `${email} (${kind})`,
    account_email: row.account_email,
    send_capable: row.send_capable,
    // D-264 — optional on the ROW and defaulted false here, because a server
    // older than D-264 answers `collection.mail.list` without the field. An
    // absent axis must read as "cannot", never as "same as send": the second
    // would offer draft-only compose against a mailbox that cannot hold one.
    draft_capable: row.draft_capable === true,
    mail_instance_slug: row.slug,
  };
};

/** Project a successful mailbox roster read into the one readiness vocabulary
 * every entry point consumes. This is deliberately pure so the no-mailbox and
 * read-only distinctions stay pinned without a browser harness. */
export const mailComposeReadinessFromInstances = (
  instances: readonly MailInstanceSummary[],
): MailComposeReadiness => {
  if (instances.length === 0) return { status: 'none' };
  const mailboxes = instances.map(senderOptionFromInstance);
  // D-264 — three tiers, tested strongest-first. `ready` outranks `draft_only`
  // because one send-capable mailbox makes the whole surface fully usable;
  // `draft_only` outranks `read_only` because it can still do something.
  if (mailboxes.some((mailbox) => mailbox.send_capable)) return { status: 'ready', mailboxes };
  if (mailboxes.some((mailbox) => mailbox.draft_capable)) return { status: 'draft_only', mailboxes };
  return { status: 'read_only', mailboxes };
};

/** @deprecated D-264 renamed this alongside its return type. */
export const mailSendReadinessFromInstances = mailComposeReadinessFromInstances;

/** Classify the execute response without treating transport success as mail
 * success. A durable approval pause is accepted but not sent; only a terminal
 * successful run is sent. Any contradictory or incomplete shape fails closed
 * so the draft stays open instead of reporting an outcome Recued cannot prove. */
export const mailComposeSubmitOutcomeFromExecuteResponse = (
  response: unknown,
): MailComposeSubmitOutcome | null => {
  if (response === null || typeof response !== 'object' || Array.isArray(response)) {
    return null;
  }
  const record = response as Record<string, unknown>;
  if (record.success === false && record.awaiting_approval === true) return 'held';
  if (record.success === true && record.awaiting_approval !== true) return 'sent';
  return null;
};

/** Read the hidden rewrite recipe's single text output without trusting a
 * loosely-shaped execute response. Approval pauses and non-success responses
 * are never draft text, and blank model output must not erase the message. */
export const rewrittenMailBodyFromExecuteResponse = (
  response: unknown,
): string | null => {
  if (response === null || typeof response !== 'object' || Array.isArray(response)) {
    return null;
  }
  const record = response as Record<string, unknown>;
  if (record.success !== true || record.awaiting_approval === true) return null;
  const output = record.output;
  if (output === null || typeof output !== 'object' || Array.isArray(output)) return null;
  const render = (output as Record<string, unknown>).render;
  if (!Array.isArray(render)) return null;
  for (const section of render) {
    if (section === null || typeof section !== 'object' || Array.isArray(section)) continue;
    const row = section as Record<string, unknown>;
    if (
      row.type === 'text'
      && typeof row.data === 'string'
      && row.data.trim().length > 0
      && row.data.length <= MAIL_DRAFT_SOURCE_MAX
    ) return row.data;
  }
  return null;
};

/** Default recipient resolution: accept a bare address, reject anything else.
 *
 *  ⚠ Deliberately NOT a permissive pass-through. `composeStateToSendPayload`
 *  treats a `null` as "not in the contact graph" and surfaces it on the field,
 *  so a typo fails visibly at compose time instead of becoming an invalid
 *  RCPT TO the provider bounces later. */
const looksLikeEmail = (ref: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(ref.trim());

const defaultResolveContactEmail = (ref: string): string | null =>
  looksLikeEmail(ref) ? ref.trim() : null;

/** Read the compose form's live field values out of the DOM.
 *
 *  The form renderer emits `data-form-field` / `data-form-array-item` hooks;
 *  this reads them back so a submit reflects what the user typed rather than
 *  the last value we happened to patch into state. */
const readFormValues = (root: HTMLElement): Record<string, unknown> => {
  const values: Record<string, unknown> = {};
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-form-field]'))) {
    const name = el.getAttribute('data-form-field');
    if (name === null || name.length === 0) continue;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      values[name] = el.value;
    }
  }
  const arrays = new Map<string, string[]>();
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-form-array-item]'))) {
    const name = el.getAttribute('data-form-array-item');
    if (name === null || name.length === 0) continue;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) continue;
    const list = arrays.get(name) ?? [];
    // ⛔ EMPTY ROWS ARE PRESERVED POSITIONALLY. Filtering here would renumber
    // the array, and Remove is INDEX-based — dropping a blank row 0 makes a
    // click on row 2 delete row 3's value. Blanks are stripped once, at
    // submit, where renumbering is harmless.
    list.push(el.value.trim());
    arrays.set(name, list);
  }
  for (const [name, list] of arrays) values[name] = list;
  return values;
};

/** Drop the blank rows an Add click creates. Applied at submit only — see the
 *  positional note in `readFormValues`. */
const withoutBlankRecipients = (
  values: Parameters<typeof composeStateToSendPayload>[0],
): Parameters<typeof composeStateToSendPayload>[0] => ({
  ...values,
  to: values.to.filter((v) => v.trim().length > 0),
  cc: values.cc.filter((v) => v.trim().length > 0),
  bcc: values.bcc.filter((v) => v.trim().length > 0),
});

// ════════════════════════════════════════════════════════════════
// Mount
// ════════════════════════════════════════════════════════════════

export const mountMailCompose = (
  host: HTMLElement,
  deps: MailComposeDeps,
): MailComposeMount => {
  const definition = formFromCanonicalSchema(MAIL_MESSAGE_SCHEMA);
  const resolveContactEmail = deps.resolveContactEmail ?? defaultResolveContactEmail;

  let state: MailComposeState = initialMailComposeState();
  let sources: MailSenderSourceOption[] = [];
  const files = new Map<string, MailComposeAttachment>();
  let readinessState: MailComposeReadiness = { status: 'loading' };
  let refreshGeneration = 0;
  let draftGeneration = 0;
  let attachmentGeneration = 0;
  let attachmentAbort: AbortController | null = null;
  let availableTimesPicker: AbortController | null = null;
  const retireAvailableTimes = () => {
    availableTimesPicker?.abort();
    availableTimesPicker = null;
  };
  let attachmentBusy = false;
  let attachmentAnchor: MailMessageRef | undefined;
  let assistGeneration = 0;
  let brief = '';
  let draftModels: NonNullable<AiAssistSidebarProps['draftModels']> = [];
  let draftModelSlot: MailComposeModelSlot | undefined;
  let modelListGeneration: number | undefined;
  let selectedMailContact: SelectedContactContext | null = null;
  let replyContext: MailReplyContext | null = null;
  let savedOriginal: MailMessageSnapshot | 'loading' | null = null;
  let messageSender: { id: string; email: string } | null = null;
  let discardConfirm = false;
  let copyRecipientsOpen = false;
  let opener: HTMLElement | null = null;
  let assistState: {
    busyAction: MailComposeAiAction | null;
    error: string | null;
    undo: { previous: string; applied: string } | null;
  } = { busyAction: null, error: null, undo: null };
  let outcome: MailComposeSubmitOutcome | null = null;
  let destroyed = false;
  let saved: MailDraft | null = null;
  let savedValues = '';
  let savedBrief = '';
  let followUp: MailFollowUpPreference | null = null, followUpAvailable = false, followUpSchedulingAvailable = false, followUpShown = false;
  let scheduledReplacementTaskAvailable = false, scheduledFollowUpTaskAvailable = false;
  let waitingForAvailable = false;
  const watchRecipients = (): string[] => {
    const values = composeDialog(state)?.values;
    return values ? mailFollowUpRecipients(values.to, values.cc, sources.find(source => source.id === values.sender_source)?.account_email ?? '') : [];
  };
  const waitingForProblem = (): string | undefined => followUp?.waiting_for
    ? !waitingForAvailable ? 'Waiting for a specific person is unavailable on this server. Choose Anyone on To/Cc to send with a reply watch.'
      : !mailFollowUpWaitingForMatches(followUp.waiting_for, watchRecipients()) ? 'The To or Cc recipients changed. Review Waiting for before sending.' : undefined
    : undefined;
  let taskContext: MailFollowUpTaskContext | null = null, taskContextLoading = false, taskContextError = '';
  const taskTrackingProblem = (): string | null => {
    if (!followUp?.continue_task) return null;
    if (taskContextLoading) return 'Checking current task tracking. Try again when the check finishes.';
    const current = readMailFollowUpTaskContinuation(taskContext?.selection);
    if (current && JSON.stringify(current) === JSON.stringify(followUp.continue_task)) return null;
    return taskContextError || 'Task tracking changed or could not be checked. Turn off task tracking, or reopen the follow-up draft to review its current task.';
  };
  let pendingFollowUp: { signature: string; request: MailFollowUpSendRequest } | null = null;
  let recoveredFollowUpId: string | undefined;
  const valuesSignature = (values: MailComposeValues): string => JSON.stringify([values, followUp]);
  let draftStatus = '';
  let newerReplyNotice = false;
  let replyReviewAnchor: MailReplyReviewAnchor | undefined;
  let newerReplies: MailReplyReviewMessage[] = [];
  let undoSend = false, undoSendAvailable = false, undoSendKept = false;
  /** On a saved draft a change of the tick alone is a change to save. On a new message it is no work yet. */
  const undoSendUnsaved = (): boolean => saved !== null && undoSendKept && undoSend !== (saved.content.undo_send === true);
  let scheduleVisible = false;
  let scheduleTime = '';
  let scheduledEdit: (ScheduledMailEdit & { initialTime: string }) | null = null;
  const originalSchedule = () => scheduledEdit && scheduleTime === scheduledEdit.initialTime ? scheduledEdit.activation : null;
  let scheduledNoReplyAvailable = false, scheduleOnlyIfNoReply = false;
  const canScheduleOnlyIfNoReply = (): boolean =>
    scheduledNoReplyAvailable && Boolean(saved?.reply_watch_id) && saved?.delivery_replacement !== true;
  let draftBusyLabel: string | undefined;
  let pendingSave: { signature: string; key: string } | null = null;
  let pendingSchedule: { signature: string; request: PreparePreapproval } | null = null;
  let recoveryId: string | null = null, recoveryLocked: MailRecoveryEntry['status'] | null = null;
  let recoveryPrior: MailDraftContent | undefined, recoveryNotice = '', recoveryFailed = false, skipRecovery = false;
  let recoveryMailbox: MailRecoveryEntry['mailbox'] | null = null;
  let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
  let recoveryExpected: MailRecoveryEntry | null = null, keepLaterError = '';
  const beginRecovery = (): void => {
    clearTimeout(recoveryTimer); recoveryId = null; recoveryLocked = null; recoveryPrior = undefined; recoveryMailbox = null; recoveryNotice = ''; recoveryFailed = false; recoveryExpected = null; keepLaterError = '';
  };
  const recoveryMessage = (): string => recoveryLocked ? mailRecoveryStatusText(recoveryLocked)
    : recoveryFailed ? 'Latest edits could not be kept in this tab. Save draft before leaving.'
    : recoveryNotice || (recoveryId ? 'Changes kept in this tab.' : 'Unfinished messages are kept in this tab.');
  const checkpoint = (force = false): boolean => {
    clearTimeout(recoveryTimer);
    const dialog = composeDialog(state);
    if (!deps.recovery || !dialog || recoveryLocked || skipRecovery) return true;
    // Once an attempt starts, its checkpoint cannot become an unsent form.
    const existing = recoveryId ? deps.recovery.get(recoveryId) : null;
    if (existing && existing.status !== 'editing') return true;
    const source = sources.find(source => source.id === dialog.values.sender_source);
    if (recoveryMailbox?.id !== dialog.values.sender_source) recoveryMailbox = source
      ? { id: source.id, slug: source.mail_instance_slug, email: source.account_email.trim().toLowerCase() } : null;
    if (!recoveryMailbox) { recoveryFailed = true; return false; }
    const work = brief.trim() || dialog.values.subject.trim() || dialog.values.body.trim()
      || [...dialog.values.to, ...dialog.values.cc, ...dialog.values.bcc].some(value => value.trim()) || dialog.values.attachments.length || followUp !== null;
    const unchanged = !force && saved && valuesSignature(dialog.values) === savedValues && brief === savedBrief && !undoSendUnsaved();
    if (!work || unchanged) {
      const removed = !recoveryId || deps.recovery.remove(recoveryId);
      if (removed) recoveryId = null;
      recoveryFailed = !removed;
      return removed;
    }
    try { recoveryId ??= 'mcr_' + crypto.randomUUID(); } catch { recoveryFailed = true; return false; }
    const values = { ...dialog.values };
    for (const field of ['to', 'cc', 'bcc'] as const) {
      const rows = [...host.querySelectorAll<HTMLInputElement>(`[data-form-array-item="${field}"]`)];
      if (rows.length === values[field].length) values[field] = rows.map(row => row.value);
    }
    const entry: MailRecoveryEntry = { id: recoveryId, updatedAt: Date.now(),
      mailbox: recoveryMailbox,
      dialog: { mode: dialog.mode, values, ...(dialog.reply_all ? { reply_all: true } : {}),
        ...(dialog.original_attachments_omitted ? { original_attachments_omitted: true } : {}) },
      brief, replyContext, ...(selectedMailContact ? { contactContext: selectedMailContact } : {}), copyRecipientsOpen, saved, ...(recoveryPrior ? { prior: recoveryPrior } : {}), status: 'editing', followUp: followUp ? { ...followUp } : null, undoSend,
      ...(pendingFollowUp || recoveredFollowUpId ? { followUpRequestId: pendingFollowUp?.request.request_id ?? recoveredFollowUpId } : {}) };
    recoveryExpected = parseMailRecovery(entry, Date.now());
    recoveryFailed = !deps.recovery.save(entry);
    const status = host.querySelector('[data-mail-compose-recovery-status]'); if (status) status.textContent = recoveryMessage();
    return !recoveryFailed;
  };
  const flushRecovery = (): void => { if (!destroyed) { syncFromDom(); checkpoint(); } };
  const startAttempt = (): { id: string; token: string } | null => {
    if (!deps.recovery) return null;
    if (!checkpoint(true) || !recoveryId) throw new Error('The send status could not be kept in this tab. Your message has not been submitted. Save the draft before freeing browser storage.');
    const entry = deps.recovery.get(recoveryId), token = crypto.randomUUID();
    if (!entry || !deps.recovery.save({ ...entry, status: 'pending', attempt: token, updatedAt: Date.now() })) {
      throw new Error('The send status could not be kept in this tab. Your message has not been submitted.');
    }
    return { id: recoveryId, token };
  };
  /** D-264 — the Save-to-mailbox control's own label, which is also its only
   *  outcome surface: the dialog stays open, so "done" has to be visible here. */
  let mailboxStatus = '';
  const resetSaved = (): void => {
    messageSender = null;
    outcome = null;
    saved = null; savedValues = ''; savedBrief = ''; draftStatus = ''; scheduleVisible = false; scheduleTime = ''; mailboxStatus = '';
    scheduledEdit = null;
    newerReplyNotice = false;
    replyReviewAnchor = undefined;
    newerReplies = [];
    scheduleOnlyIfNoReply = false; undoSend = false;
    pendingSave = null; pendingSchedule = null; followUp = null; followUpShown = false; pendingFollowUp = null; recoveredFollowUpId = undefined;
    taskContext = null; taskContextLoading = false; taskContextError = '';
  };

  const sendCapable = (): MailSenderSourceOption[] =>
    sources.filter((s) => s.send_capable);

  const assertMessageSender = (capability: 'send' | 'draft'): void => {
    if (!messageSender) return;
    const source = sources.find(source => source.id === composeDialog(state)?.values.sender_source);
    if (!source || source.id !== messageSender.id || source.account_email.trim().toLowerCase() !== messageSender.email) {
      throw new Error('The sending mailbox changed. Your message is preserved. Reopen the original email before sending, scheduling or saving to a mailbox.');
    }
    if (capability === 'send' ? !source.send_capable : !source.draft_capable) {
      throw new Error(capability === 'send' ? 'Sending is unavailable for this mailbox.' : 'Saving drafts is unavailable for this mailbox.');
    }
  };
  const checkFreshMessageSender = async (generation: number, capability: 'send' | 'draft'): Promise<boolean> => {
    if (!messageSender) return true;
    const listed = await deps.listMailInstances();
    if (destroyed || generation !== draftGeneration) return false;
    sources = listed.instances.map(senderOptionFromInstance);
    assertMessageSender(capability);
    return true;
  };

  const activeReplyContext = (): MailReplyContext | null => {
    const original = savedOriginal;
    if (!original || original === 'loading') return replyContext;
    const restored = original.reply;
    const sender = sources.find(source => source.id === original.slug);
    return sender?.send_capable && restored?.mailbox_address?.trim().toLowerCase() === sender.account_email.trim().toLowerCase()
      ? restored : null;
  };

  const replyDraftUnavailable = (): string | null => {
    if (savedOriginal === 'loading') return 'Checking the original email…';
    const context = activeReplyContext();
    if (composeDialog(state)?.values.in_reply_to && !context) {
      return savedOriginal?.reply_unavailable_reason ?? 'The original email is unavailable for AI drafting. You can keep editing your reply.';
    }
    return context?.original_message.body_truncated
      ? 'This email exceeds the AI reply context limit. Write your reply manually, then use the rewrite controls.'
      : null;
  };

  /** Preserve the owner's focused control and textarea selection when an
   * asynchronous AI or draft operation repaints the shared dialog. */
  const render = (): void => {
    if (destroyed) return;
    checkpoint();
    const dialog = composeDialog(state);
    if (dialog === null) {
      host.innerHTML = '';
      if (opener?.isConnected) opener.focus();
      opener = null;
      deps.onStateChanged?.();
      return;
    }
    const modelCaller = deps.draftModels;
    if (modelCaller && modelListGeneration !== draftGeneration) {
      const generation = draftGeneration;
      modelListGeneration = generation;
      void Promise.resolve().then(() => modelCaller.list()).then(models => {
        if (destroyed || generation !== draftGeneration || !composeDialog(state) || models.length === 0) return;
        syncFromDom();
        draftModels = models;
        render();
      }).catch(() => { /* Automatic drafting remains available. */ });
    }
    if (followUp || followUpAvailable) followUpShown = true;
    const active = host.ownerDocument.activeElement;
    const ownerWindow = host.ownerDocument.defaultView;
    const scrollTop = host.querySelector('.mail-compose-body')?.scrollTop ?? 0;
    const optionsOpen = host.querySelector<HTMLDetailsElement>('[data-mail-compose-more]')?.open ?? (followUp !== null || undoSend);
    const assistOpen = host.querySelector<HTMLDetailsElement>('[data-mail-compose-ai]')?.open ?? false;
    const refineOpen = host.querySelector<HTMLDetailsElement>('[data-mail-compose-refine]')?.open ?? false;
    const originalOpen = host.querySelector<HTMLDetailsElement>('[data-mail-compose-original]')?.open ?? false;
    const originalMessage = savedOriginal === 'loading' ? undefined : savedOriginal ?? replyContext?.original_message;
    const revealError = dialog.submit_error !== null
      && dialog.submit_error !== host.querySelector('.mail-compose-submit-error')?.textContent;
    const focusAttributes = ['data-mail-compose-ai-brief', 'data-mail-compose-ai-model', 'data-form-field', 'data-form-array-item',
      'data-mail-draft-time', 'data-mail-follow-up-control', 'data-mail-schedule-condition', 'data-mail-undo-send',
      'data-mail-compose-disclosure', 'data-action'];
    const hadFocus = ownerWindow !== null && active instanceof ownerWindow.HTMLElement && host.contains(active);
    const focusAttribute = hadFocus
      ? focusAttributes.find(attribute => active.hasAttribute(attribute)) : undefined;
    const focusValue = focusAttribute ? active?.getAttribute(focusAttribute) : null;
    const focusIndex = focusAttribute ? [...host.querySelectorAll<HTMLElement>(`[${focusAttribute}]`)]
      .filter(element => element.getAttribute(focusAttribute) === focusValue).indexOf(active as HTMLElement) : -1;
    const selection = ownerWindow !== null && (active instanceof ownerWindow.HTMLTextAreaElement || active instanceof ownerWindow.HTMLInputElement)
      ? { start: active.selectionStart, end: active.selectionEnd } : null;
    const scheduledSender = scheduledEdit?.content.sender_mail_instance;
    const originalInstant = originalSchedule()?.run_at;
    host.innerHTML = renderMailComposeDialog({
      definition,
      state: dialog,
      sources: scheduledSender ? sources.filter(source => source.id === scheduledSender) : sources,
      attachments: dialog.values.attachments.flatMap(id => {
        const file = files.get(id); return file ? [file] : [];
      }),
      aiAssist: {
        busyAction: assistState.busyAction,
        error: assistState.error,
        canUndo: assistState.undo !== null,
        brief,
        draftModels,
        draftModelSlot,
        refineOpen,
        open: assistOpen,
        ...(selectedMailContact ? { context: { label: selectedMailContact.name, href: contactContextHref(selectedMailContact) } } : {}),
        draftUnavailableReason: replyDraftUnavailable(),
        ...(askChatAvailable() ? { askChat: true, askChatBusy } : {}),
      },
      discardConfirm,
      discardError: keepLaterError,
      copyRecipientsOpen,
      optionsOpen,
      ...((undoSendAvailable || undoSend) && !scheduledEdit ? { undoSend } : {}),
      newerReplyNotice: newerReplyNotice && newerReplies.length === 0,
      newerReplies,
      ...(dialog.values.in_reply_to ? { originalEmail: {
        open: originalOpen,
        message: originalMessage,
        ...(!originalMessage ? {
          status: savedOriginal === 'loading' ? 'Loading the original email…' : 'The original email could not be loaded.',
          canRetry: savedOriginal !== 'loading' && Boolean(deps.drafts?.readReplyOriginal) && !recoveryLocked,
        } : {}),
      } } : {}),
      attachmentBusy,
      insertAvailableTimes: Boolean(dialog.values.in_reply_to && deps.calendarTimes),
      ...(deps.recovery ? { recovery: { message: recoveryMessage(), locked: recoveryLocked !== null,
        approvalsHref: serializeShellRoute('approvals'), historyHref: serializeShellRoute('logs', 'recipe', SEND_COMPOSED_MAIL_RECIPE_ID) } } : {}),
      ...(deps.replyWatch || followUp ? { replyWatch: { show: followUpShown, available: followUpAvailable, scheduled: followUpSchedulingAvailable, enabled: followUp !== null, afterMs: followUp?.after_ms ?? 172800000, notifyOnReply: followUp?.notify_on_reply === true,
        ...(waitingForAvailable || followUp?.waiting_for ? { waitingFor: { selected: followUp?.waiting_for?.address ?? '', recipients: watchRecipients(), problem: waitingForProblem() } } : {}),
        ...(taskContext?.selection || followUp?.continue_task ? { taskTracking: { checked: Boolean(followUp?.continue_task), title: !taskTrackingProblem() ? taskContext?.title : undefined,
          available: Boolean(taskContext?.selection) && !taskContextLoading && !taskContextError, message: taskTrackingProblem() ?? undefined } }
          : taskContextLoading || taskContextError ? { taskTrackingStatus: taskContextLoading ? 'Checking linked task…' : taskContextError } : {}),
        ...((pendingFollowUp || recoveredFollowUpId) && recoveryLocked ? { pendingHref: mailFollowUpHref('mfw_' + (pendingFollowUp?.request.request_id ?? recoveredFollowUpId)) } : {}) } } : {}),
      ...(deps.drafts ? { savedDraft: { status: draftStatus, scheduling: scheduleVisible, runAt: scheduleTime,
        ...(saved?.sent ? { sent: mailDraftSentNotice(saved) } : {}),
        ...(isPurchaseOrderMailReference(saved?.content.reconciliation_id) ? { purchaseOrder: true } : {}),
        ...(isIntakeReplyMailReference(saved?.content.reconciliation_id) ? { keepInRecued: true } : {}),
        ...(scheduledEdit ? { scheduledEdit: true } : {}),
        ...(originalInstant === undefined ? {} : { originalInstant }),
        ...(canScheduleOnlyIfNoReply() || scheduleOnlyIfNoReply ? { sendIfNoReply: scheduleOnlyIfNoReply } : {}),
        // D-269 — the same thunk the activation stamp already uses, so the line
        // the owner reads and the zone the row carries cannot disagree.
        ...((): { serverTimeZone?: string } => {
          const z = originalSchedule()?.time_zone ?? deps.serverTimeZone?.();
          return z !== undefined && z.length > 0 ? { serverTimeZone: z } : {};
        })(),
      ...(mailboxStatus ? { mailboxStatus } : {}),
        ...(draftBusyLabel ? { busyLabel: draftBusyLabel } : {}) } } : {}),
    });
    const body = host.querySelector<HTMLElement>('.mail-compose-body');
    if (body) body.scrollTop = scrollTop;
    if (focusAttribute) {
      const restored = [...host.querySelectorAll<HTMLElement>(`[${focusAttribute}]`)]
        .filter(element => element.getAttribute(focusAttribute) === focusValue)[focusIndex];
      restored?.focus({ preventScroll: !body?.contains(restored) });
      if (selection && ownerWindow !== null && (restored instanceof ownerWindow.HTMLTextAreaElement
        || (restored instanceof ownerWindow.HTMLInputElement && /^(text|search|tel|url|password)$/.test(restored.type)))
        && selection.start !== null && selection.end !== null) {
        restored.setSelectionRange(selection.start, selection.end);
      }
    }
    if (revealError) host.querySelector('.mail-compose-submit-error')?.scrollIntoView?.({ block: 'nearest' });
    if (hadFocus && !host.contains(host.ownerDocument.activeElement)) {
      host.querySelector<HTMLElement>('.mail-compose-dialog')?.focus({ preventScroll: true });
    }
    deps.onStateChanged?.();
  };

  const setState = (next: MailComposeState): void => {
    if (next === state) return;
    state = next;
    render();
  };

  const showFieldErrors = (errors: Readonly<Record<string, string>>): void => {
    setState(setComposeErrorsTransition(state, errors));
    host.querySelector('.form-renderer-error')?.scrollIntoView?.({ block: 'nearest' });
  };

  /** Fold the live DOM values into state before any transition that depends on
   *  them. Without this, typing in Subject and pressing Send would dispatch the
   *  last patched value — which is empty on a fresh compose. */
  const syncFromDom = (): void => {
    const dialog = composeDialog(state);
    if (dialog === null) return;
    const time = host.querySelector<HTMLInputElement>('[data-mail-draft-time]');
    if (time) scheduleTime = time.value;
    const condition = host.querySelector<HTMLInputElement>('[data-mail-schedule-condition]');
    if (condition) scheduleOnlyIfNoReply = condition.checked;
    const undo = host.querySelector<HTMLInputElement>('[data-mail-undo-send]');
    if (undo) undoSend = undo.checked;
    const briefInput = host.querySelector<HTMLTextAreaElement>('[data-mail-compose-ai-brief]');
    if (briefInput) brief = briefInput.value;
    const model = host.querySelector<HTMLSelectElement>('[data-mail-compose-ai-model]');
    if (model && !model.disabled) {
      const value = model.value;
      if (value === '') draftModelSlot = undefined;
      else if (isMailComposeModelSlot(value) && draftModels.some(option => option.id === value)) draftModelSlot = value;
    }
    const copies = host.querySelector<HTMLDetailsElement>('[data-mail-compose-copy-recipients]');
    if (copies) copyRecipientsOpen = copies.open;
    const read = readFormValues(host);
    const patch: Record<string, unknown> = {};
    for (const key of ['subject', 'body', 'to', 'cc', 'bcc'] as const) {
      if (read[key] !== undefined) patch[key] = read[key];
      if ((deps.recovery || followUp && waitingForAvailable) && ['to', 'cc', 'bcc'].includes(key) && read[key] !== undefined) {
        patch[key] = [...host.querySelectorAll<HTMLInputElement>(`[data-form-array-item="${key}"]`)].map(row => row.value);
      }
    }
    if (Object.keys(patch).length > 0) {
      state = setComposeValuesTransition(state, patch as never);
    }
    if (selectedMailContact && !composeDialog(state)?.values.to.some(value =>
      value.trim().toLowerCase() === selectedMailContact?.email?.trim().toLowerCase())) {
      selectedMailContact = null;
      host.querySelector('[data-mail-compose-contact-context]')?.remove();
    }
  };

  const loadTaskContext = (draft: MailDraft | null, generation: number, isCurrent: () => boolean): void => {
    const selected = followUp?.continue_task;
    const args = draft?.reply_watch_id ? { watch_id: draft.reply_watch_id, draft_id: draft.draft_id }
      : selected ? { watch_id: selected.watch_id, draft_id: selected.draft_id } : null;
    if (!args || !deps.replyWatch?.taskContext) return;
    taskContextLoading = true; render();
    void deps.replyWatch.taskContext(args).then(context => {
      if (destroyed || generation !== draftGeneration || !isCurrent() || !composeDialog(state)) return;
      syncFromDom();
      taskContext = { ...context, selection: readMailFollowUpTaskContinuation(context.selection) };
      taskContextLoading = false; taskContextError = ''; render();
    }).catch(() => {
      if (destroyed || generation !== draftGeneration || !isCurrent() || !composeDialog(state)) return;
      syncFromDom(); taskContextLoading = false;
      taskContextError = 'The linked task could not be checked. Reopen this draft to try again. You can send with task tracking turned off.';
      render();
    });
  };

  const loadReplyOriginal = async (): Promise<void> => {
    const dialog = composeDialog(state);
    const read = deps.drafts?.readReplyOriginal;
    const id = dialog?.values.in_reply_to;
    if (!dialog || !id || !read || savedOriginal === 'loading' || recoveryLocked) return;
    const slug = dialog.values.sender_source;
    const generation = draftGeneration;
    savedOriginal = 'loading';
    render();
    let original: MailMessageSnapshot | null = null;
    try {
      const snapshot = await read({ slug, rfc_message_id: id });
      const reply = snapshot.reply;
      const mailbox = sources.find(source => source.id === slug);
      const bareId = id.trim().replace(/^<|>$/g, '');
      if (snapshot.slug === slug && (!reply || (
        reply.original_source_id === slug && reply.original_message.id === `<${bareId}>`
        && (!mailbox || reply.mailbox_address?.trim().toLowerCase() === mailbox.account_email.trim().toLowerCase())
      ))) original = snapshot;
    } catch { /* The draft can still be edited if its source is unavailable. */ }
    // Once a draft is open, its composer owns the read across draft-list refreshes.
    const current = composeDialog(state)?.values;
    if (destroyed || generation !== draftGeneration || current?.sender_source !== slug || current.in_reply_to !== id) return;
    syncFromDom();
    savedOriginal = original;
    render();
  };

  const reviewReplyBeforeSend = async (slug: string, messageId: string, mailbox: string, current: () => boolean): Promise<boolean> => {
    const { readReplyConversation, readReplyOriginal } = deps.drafts ?? {};
    if (!readReplyConversation) return true;
    try {
      if (!replyReviewAnchor) {
        const original = savedOriginal && savedOriginal !== 'loading' ? savedOriginal
          : await readReplyOriginal?.({ slug, rfc_message_id: messageId });
        if (!current()) return false;
        if (!original) return true;
        const knownId = normalizeMailReplyMessageId(original.reply?.original_message.id ?? original.reply_draft_message_id);
        if (original.slug !== slug || !knownId || knownId !== normalizeMailReplyMessageId(messageId)) {
          throw new RpcError('resource_changed', 'The original email could not be confirmed. Reopen it from Mail before sending.', 409);
        }
        replyReviewAnchor = { received_at: original.received_at,
          ref: { slug, record_id: original.record_id, ...(original.conversation ? { conversation: original.conversation } : {}),
            ...(original.reminder_ref ? { expected_reminder_ref: original.reminder_ref } : {}) } };
      }
      if (replyReviewAnchor.ref.slug !== slug) {
        throw new RpcError('resource_changed', 'The sending mailbox changed. Reopen the original email before sending.', 409);
      }
      const replies = await readMailReplyChanges(readReplyConversation, replyReviewAnchor, mailbox, current);
      if (!replies || !current()) return false;
      if (!replies.length || JSON.stringify(replies) === JSON.stringify(newerReplies)) {
        newerReplies = [];
        return true;
      }
      newerReplies = replies;
      setState(setComposeSubmittingTransition(state, false));
      host.querySelector<HTMLElement>('[data-mail-compose-newer-replies]')?.focus();
      return false;
    } catch (error) {
      const code = classifyRpcError(error).code;
      if ((code === 'unknown_method' && newerReplies.length === 0) || (code === 'not_found' && !replyReviewAnchor)) return current();
      throw error;
    }
  };

  const draftContent = (): MailDraftContent | null => {
    const dialog = composeDialog(state); if (!dialog) return null;
    const result = mailDraftContentFromCompose(withoutBlankRecipients(dialog.values), {
      resolveContactEmail, findSenderSource: id => sources.find(source => source.id === id) ?? null,
    }, saved?.content ?? scheduledEdit?.content ?? recoveryPrior);
    if (!result.ok) { showFieldErrors(result.errors); return null; }
    delete result.content.follow_up;
    if (followUp) result.content.follow_up = parsePreapprovalJson(followUp);
    if (undoSend && (undoSendKept || saved?.content.undo_send === true)) result.content.undo_send = true;
    return result.content;
  };
  /** D-264 — save the draft, then copy it into the mail account's Drafts folder.
   *
   *  ⛔ The SAME two-step shape `saveDraft` uses, deliberately: the op takes a
   *  `draft_id` and the server reads the stored row, so the message that lands
   *  in the mailbox is the one Recued holds — by construction, not by the client
   *  re-sending content that could differ.
   *
   *  ⛔ A RUN, not an rpc. This reaches the owner's mail account, and every
   *  action is gated at the one enforcement boundary; an rpc would be a second
   *  door onto the same provider. Same reasoning as Send.
   *
   *  ⚠ `awaiting_approval` is a real outcome here, not a failure — a
   *  contract-bound caller's write can hold at the gate. The label says so
   *  rather than claiming the mailbox has the draft. */
  const saveToMailbox = async (): Promise<void> => {
    syncFromDom(); const dialog = composeDialog(state);
    if (!deps.drafts || !dialog || dialog.submitting || attachmentBusy || assistState.busyAction) return;
    let content: MailDraftContent | null;
    try { content = draftContent(); } catch (error) { setState(setComposeSubmitErrorTransition(state, humanizeRpcError(error))); return; }
    if (!content) return;
    const signature = JSON.stringify(content); const generation = draftGeneration;
    draftBusyLabel = 'Saving…'; mailboxStatus = 'Saving to mailbox…';
    setState(setComposeErrorsTransition(state, {})); setState(setComposeSubmittingTransition(state, true));
    try {
      if (!saved || JSON.stringify(saved.content) !== signature) {
        if (!pendingSave || pendingSave.signature !== signature) pendingSave = { signature, key: crypto.randomUUID() };
        if (!saved) saved = await deps.drafts.create({ idempotency_key: pendingSave.key, content });
        else saved = await deps.drafts.update({ draft_id: saved.draft_id, expected_revision: saved.revision, content });
      }
      if (destroyed || generation !== draftGeneration) return;
      draftStatus = 'Draft saved.';
      savedValues = valuesSignature(composeDialog(state)!.values);
      savedBrief = brief;
      deps.drafts.changed?.();
      if (!await checkFreshMessageSender(generation, 'draft')) return;
      const response = await deps.runExecute({
        recipe_id: SAVE_COMPOSED_DRAFT_TO_MAILBOX_RECIPE_ID,
        config: { draft_id: saved.draft_id },
      });
      if (destroyed || generation !== draftGeneration) return;
      const record = response as { success?: unknown; awaiting_approval?: unknown } | null;
      mailboxStatus = record?.awaiting_approval === true
        ? 'Waiting for your approval'
        : record?.success === true ? 'Saved to mailbox ✓' : 'Could not save to mailbox';
    } catch (error) {
      if (!destroyed && generation === draftGeneration) {
        mailboxStatus = '';
        syncFromDom(); setState(setComposeSubmitErrorTransition(state, humanizeRpcError(error)));
      }
    } finally {
      draftBusyLabel = undefined;
      if (!destroyed && generation === draftGeneration) { syncFromDom(); setState(setComposeSubmittingTransition(state, false)); }
    }
  };

  /** D-408 — a reply whose original email is read can go to that email's thread Chat. */
  let askChatBusy = false;
  const askChatAvailable = (): boolean => {
    const original = savedOriginal;
    return !!deps.askChatAboutDraft && !!deps.drafts && !!composeDialog(state)?.values.in_reply_to
      && original !== null && original !== 'loading';
  };
  const askChatAboutDraft = async (): Promise<void> => {
    const original = savedOriginal;
    if (!askChatAvailable() || askChatBusy || original === null || original === 'loading') return;
    askChatBusy = true; render();
    try {
      // Save first, so the Chat revises exactly what is on screen.
      await saveDraft('save');
      const dialog = composeDialog(state);
      let content: MailDraftContent | null = null;
      try { content = draftContent(); } catch { content = null; }
      if (destroyed || !dialog || !saved || !content || JSON.stringify(saved.content) !== JSON.stringify(content)) return;
      await deps.askChatAboutDraft!({ email: { slug: original.slug, record_id: original.record_id },
        draft_id: saved.draft_id, revision: saved.revision, body: saved.content.body });
    } catch (error) {
      if (!destroyed) assistState = { ...assistState, error: humanizeRpcError(error) };
    } finally {
      askChatBusy = false;
      if (!destroyed) render();
    }
  };
  const saveDraft = async (action: 'save' | 'schedule' | 'undo_send'): Promise<void> => {
    syncFromDom(); const dialog = composeDialog(state);
    if (!deps.drafts || !dialog || dialog.submitting || attachmentBusy || assistState.busyAction) return;
    const schedule = action === 'schedule';
    const hold = action === 'undo_send';
    const reviewSend = schedule || hold;
    if (hold && !undoSendAvailable) {
      setState(setComposeSubmitErrorTransition(state, 'Undo Send is unavailable right now. Clear the Undo Send option to send normally.'));
      return;
    }
    if (schedule && followUp?.waiting_for) {
      setState(setComposeSubmitErrorTransition(state, 'Waiting for a specific person is available with Send. Choose Anyone on To/Cc before scheduling.'));
      return;
    }
    if (reviewSend && followUp?.continue_task) {
      const supported = followUp.continue_task.replacement_hash ? scheduledReplacementTaskAvailable : scheduledFollowUpTaskAvailable;
      if (!supported) {
        setState(setComposeSubmitErrorTransition(state, hold ? 'Turn off task tracking to use Undo Send on this server.'
          : 'Keeping this task linked is available with Send. Turn off task tracking before scheduling.'));
        return;
      }
      const problem = taskTrackingProblem();
      if (problem) {
        setState(setComposeSubmitErrorTransition(state, problem));
        return;
      }
    }
    if (reviewSend && followUp && !followUpSchedulingAvailable) {
      setState(setComposeSubmitErrorTransition(state, hold ? 'Turn off the reply watch to use Undo Send on this server.'
        : 'Reply watches from the composer currently support Send on this server. Turn off the reply watch before scheduling this email.'));
      return;
    }
    if (schedule && !scheduleVisible) {
      scheduleVisible = true;
      setState(setComposeSubmitErrorTransition(state, null));
      host.querySelector<HTMLElement>('[data-mail-draft-time]')?.focus();
      return;
    }
    const sendIfNoReply = schedule && scheduleOnlyIfNoReply;
    if (sendIfNoReply && !canScheduleOnlyIfNoReply()) {
      setState(setComposeSubmitErrorTransition(state, 'Recued could not verify the conditional schedule. Reopen the saved follow-up or clear Skip if they’ve replied.'));
      return;
    }
    const originalActivation = originalSchedule();
    const runAt = originalActivation?.run_at ?? new Date(scheduleTime).getTime();
    if (schedule && !scheduledEdit && (!Number.isFinite(runAt) || runAt <= Date.now())) {
      setState(setComposeSubmitErrorTransition(state, 'Choose a future send time.')); return;
    }
    let content: MailDraftContent | null;
    try { content = draftContent(); } catch (error) { setState(setComposeSubmitErrorTransition(state, humanizeRpcError(error))); return; }
    if (!content) return;
    if (schedule && followUp) {
      const reason = mailFollowUpRecipientReason(content.to, content.cc as string[] ?? [], sources.find(source => source.id === dialog.values.sender_source)?.account_email ?? '');
      if (reason) { setState(setComposeSubmitErrorTransition(state, reason)); return; }
    }
    const signature = JSON.stringify(content); const generation = draftGeneration;
    draftBusyLabel = reviewSend ? 'Preparing review…' : 'Saving…';
    setState(setComposeErrorsTransition(state, {})); setState(setComposeSubmittingTransition(state, true));
    try {
      if (!saved || JSON.stringify(saved.content) !== signature) {
        if (!pendingSave || pendingSave.signature !== signature) pendingSave = { signature, key: crypto.randomUUID() };
        if (!saved) saved = await deps.drafts.create({ idempotency_key: pendingSave.key, content });
        else {
          try { saved = await deps.drafts.update({ draft_id: saved.draft_id, expected_revision: saved.revision, content }); }
          catch (error) {
            // A lost update response can be reconciled only with this exact
            // revision and content. A concurrent edit never overwrites the form.
            const current = await deps.drafts.get({ draft_id: saved.draft_id });
            if (current.revision !== saved.revision + 1 || JSON.stringify(current.content) !== signature) throw error;
            saved = current;
          }
        }
      }
      if (destroyed || generation !== draftGeneration) return;
      syncFromDom();
      const current = draftContent();
      const unchanged = current !== null && JSON.stringify(current) === signature;
      savedValues = unchanged ? valuesSignature(composeDialog(state)!.values) : '';
      if (unchanged) savedBrief = brief;
      if (unchanged && recoveryId && deps.recovery?.remove(recoveryId)) recoveryId = null;
      draftStatus = unchanged ? 'Draft saved.' : 'Earlier version saved. Save again to keep your latest edits.';
      deps.drafts.changed?.();
      if (reviewSend) {
        if (!unchanged) throw new Error('The message changed while saving. Review your latest edits before sending.');
        if (schedule && !Number.isFinite(runAt)) throw new Error('Choose a future send time.');
        if (!await checkFreshMessageSender(generation, 'send')) return;
        if (sendIfNoReply && !canScheduleOnlyIfNoReply()) throw new Error('The conditional schedule is unavailable. Reopen the saved follow-up before scheduling.');
        const decisionDeadline = Date.now() + PREAPPROVAL_LIMITS.default_decision_ms;
        const requestSignature = JSON.stringify([action, saved.draft_id, saved.revision, hold ? null : runAt, sendIfNoReply]);
        if (!pendingSchedule || pendingSchedule.signature !== requestSignature) pendingSchedule = { signature: requestSignature, request: {
          idempotency_key: crypto.randomUUID(), subject: { kind: 'mail_draft', draft_id: saved.draft_id, draft_revision: saved.revision,
            ...(sendIfNoReply ? { send_if_no_reply: true } : {}),
            ...(scheduledEdit ? { replaces: scheduledEdit.original } : {}) },
          // D-269 — the SERVER's zone: the send is dispatched server-side, and
          // this stamp was RE-WRITTEN from the composing browser on every
          // schedule, so a send arranged from a laptop abroad carried the
          // travel zone each time.
          activation: hold ? { kind: 'mail_undo_send' }
            : originalActivation ?? { kind: 'one_shot', run_at: runAt, time_zone: stampZone(deps.serverTimeZone) },
          decision_deadline: hold ? decisionDeadline : Math.min(runAt, decisionDeadline),
          dispatch_deadline: (hold ? decisionDeadline : runAt) + PREAPPROVAL_LIMITS.default_dispatch_grace_ms,
        } };
        const attempt = startAttempt();
        let pending: Awaited<ReturnType<MailDraftCallers['prepare']>>;
        try {
          pending = await deps.drafts.prepare(pendingSchedule.request);
          if (attempt) deps.recovery?.settle(attempt.id, attempt.token, 'review', pending.proposal_id);
        } catch (error) {
          if (attempt) { deps.recovery?.settle(attempt.id, attempt.token, 'unknown'); recoveryLocked = 'unknown'; }
          throw error;
        }
        if (destroyed || generation !== draftGeneration) return;
        skipRecovery = true;
        state = setComposeSubmittingTransition(state, false); state = closeComposeTransition(state); render();
        skipRecovery = false; beginRecovery();
        deps.drafts.openReview(pending.proposal_id);
      }
    } catch (error) {
      if (!destroyed && generation === draftGeneration) {
        syncFromDom();
        const kept = scheduledEdit && saved && JSON.stringify(saved.content) === signature ? 'Your changes are saved in Drafts. ' : '';
        const message = scheduledEdit && runAt <= Date.now() && error instanceof RpcError && error.code === 'preapproval_expired'
          ? 'Choose a future send time.' : humanizeRpcError(error);
        setState(setComposeSubmitErrorTransition(state, kept + message));
      }
    } finally {
      draftBusyLabel = undefined;
      if (!destroyed && generation === draftGeneration) { syncFromDom(); setState(setComposeSubmittingTransition(state, false)); }
    }
  };

  const submit = async (): Promise<void> => {
    syncFromDom();
    const dialog = composeDialog(state);
    if (
      dialog === null
      || dialog.submitting
      || attachmentBusy
      || assistState.busyAction !== null
      || recoveryLocked !== null
      || scheduledEdit !== null
    ) return;

    const result = composeStateToSendPayload(withoutBlankRecipients(dialog.values), {
      resolveContactEmail,
      findSenderSource: (id) => sources.find((s) => s.id === id) ?? null,
    });
    if (!result.ok) {
      showFieldErrors(result.errors);
      return;
    }

    setState(setComposeErrorsTransition(state, {}));
    setState(setComposeSubmittingTransition(state, true));
    const generation = draftGeneration;
    let attempt: { id: string; token: string } | null = null;
    try {
      const listed = await deps.listMailInstances();
      if (destroyed || generation !== draftGeneration) return;
      syncFromDom();
      sources = listed.instances.map(senderOptionFromInstance);
      assertMessageSender('send');
      const current = composeDialog(state)!;
      const checked = composeStateToSendPayload(withoutBlankRecipients(current.values), {
        resolveContactEmail, findSenderSource: id => sources.find(source => source.id === id) ?? null,
      });
      if (!checked.ok) {
        state = setComposeSubmittingTransition(state, false);
        showFieldErrors(checked.errors);
        return;
      }
      if (followUp && !followUpAvailable) throw new Error('Reply watches from the composer are unavailable on this server. Turn the option off to send normally.');
      const taskProblem = taskTrackingProblem();
      if (taskProblem) throw new Error(taskProblem);
      const responderProblem = waitingForProblem();
      if (responderProblem) throw new Error(responderProblem);
      if (followUp) {
        const reason = mailFollowUpRecipientReason(checked.payload.to, checked.payload.cc ?? [], sources.find(source => source.id === current.values.sender_source)?.account_email ?? '');
        if (reason) throw new Error(reason);
      }
      if (checked.payload.in_reply_to) {
        const sender = sources.find(source => source.id === current.values.sender_source);
        const stillComposing = () => !destroyed && generation === draftGeneration;
        if (sender && !await reviewReplyBeforeSend(sender.id, checked.payload.in_reply_to,
          sender.account_email.trim().toLowerCase(), stillComposing)) return;
        if (!stillComposing()) return;
      }
      if (undoSend) {
        state = setComposeSubmittingTransition(state, false);
        await saveDraft('undo_send');
        return;
      }
      const keptContent = saved || recoveryPrior ? draftContent() : null;
      const config = keptContent ? mailDraftRecipeConfig(keptContent) : composePayloadToSendRecipeConfig(checked.payload);
      if (followUp) {
        const signature = JSON.stringify([config, followUp]);
        if (!pendingFollowUp || pendingFollowUp.signature !== signature) pendingFollowUp = { signature, request: { request_id: crypto.randomUUID(), ...followUp } };
      }
      attempt = startAttempt();
      const draft = saved;
      const response = await deps.runExecute({
        recipe_id: SEND_COMPOSED_MAIL_RECIPE_ID,
        config, ...(followUp && pendingFollowUp ? { mail_follow_up: pendingFollowUp.request } : {}),
        // A server that marks a sent draft says so on the draft: `sent` is there, null before the first time.
        ...(draft?.sent !== undefined ? { mail_draft: { draft_id: draft.draft_id, revision: draft.revision } } : {}),
      });
      const nextOutcome = mailComposeSubmitOutcomeFromExecuteResponse(response);
      if (draft && nextOutcome === 'sent') deps.drafts?.changed?.();
      if (!destroyed && generation === draftGeneration && followUp) {
        const intent = (response as { mail_follow_up?: MailFollowUpSendIntent } | null)?.mail_follow_up;
        if (!intent || !parseMailFollowUpAddress(['reply-watch', intent.id])) throw new Error('The reply watch request could not be confirmed. Check Reply watches before trying to send again.');
        deps.replyWatch?.prepared?.(intent);
      }
      if (attempt) deps.recovery?.settle(attempt.id, attempt.token, nextOutcome === 'sent' ? 'sent' : nextOutcome === 'held' ? 'held' : 'unknown');
      if (destroyed || generation !== draftGeneration) return;
      if (nextOutcome === null) {
        if (attempt) recoveryLocked = 'unknown';
        setState(setComposeSubmitErrorTransition(
          state,
          attempt ? mailRecoveryStatusText('unknown') : 'Mail could not be queued. Your draft is unchanged.',
        ));
        return;
      }
      outcome = nextOutcome;
      skipRecovery = true;
      setState(setComposeSubmittingTransition(state, false));
      setState(closeComposeTransition(state));
      skipRecovery = false; beginRecovery();
    } catch (err) {
      const refusedBeforeSend = classifyRpcError(err).code === 'booking_offer_email_refused';
      if (attempt) deps.recovery?.settle(attempt.id, attempt.token, refusedBeforeSend ? 'editing' : 'unknown');
      if (destroyed || generation !== draftGeneration) return;
      if (attempt && !refusedBeforeSend) recoveryLocked = 'unknown';
      setState(setComposeSubmitErrorTransition(state, humanizeRpcError(err)));
    }
  };

  const attach = async (): Promise<void> => {
    const dialog = composeDialog(state);
    if (
      deps.pickFiles === undefined
      || dialog === null
      || dialog.submitting
      || attachmentBusy
      || assistState.busyAction !== null
    ) return;
    const selected = dialog.values.attachments;
    const draft = draftGeneration;
    const generation = ++attachmentGeneration;
    const controller = new AbortController();
    attachmentAbort = controller;
    attachmentBusy = true;
    render();
    try {
      const original = savedOriginal && savedOriginal !== 'loading' ? savedOriginal.reminder_ref : undefined;
      const anchor = attachmentAnchor ?? (original && {
        slug: original.slug, record_id: original.record_id, expected_reminder_ref: original,
      });
      const picked = await deps.pickFiles(selected, controller.signal, anchor);
      if (
        destroyed
        || controller.signal.aborted
        || draft !== draftGeneration
        || generation !== attachmentGeneration
      ) return;
      if (picked.length === 0) return;
      for (const file of picked) files.set(file.id, file);
      syncFromDom();
      setState(addComposeAttachmentsTransition(state, picked.map(file => file.id)));
    } catch (err) {
      if (
        destroyed
        || controller.signal.aborted
        || draft !== draftGeneration
        || generation !== attachmentGeneration
      ) return;
      syncFromDom();
      setState(setComposeSubmitErrorTransition(
        state,
        `Couldn’t open files. ${humanizeRpcError(err)}`,
      ));
    } finally {
      if (generation === attachmentGeneration) {
        attachmentAbort = null;
        attachmentBusy = false;
        render();
        if (!composeDialog(state)?.submit_error) host.querySelector<HTMLElement>('[data-action="mail-compose-attachment-add"]')?.focus();
      }
    }
  };

  const retireAttachment = (): void => {
    attachmentGeneration += 1;
    attachmentAbort?.abort();
    attachmentAbort = null;
    attachmentBusy = false;
  };

  const resetAssist = (): void => {
    retireAvailableTimes();
    selectedMailContact = null;
    savedOriginal = null;
    attachmentAnchor = undefined;
    files.clear();
    draftModels = [];
    draftModelSlot = undefined;
    assistGeneration += 1;
    assistState = { busyAction: null, error: null, undo: null };
  };

  const hasUnsavedChanges = (): boolean => {
    syncFromDom();
    checkpoint();
    if (recoveryLocked) return false;
    const dialog = composeDialog(state);
    if (!dialog) return false;
    if ((saved || scheduledEdit) && valuesSignature(dialog.values) === savedValues && brief === savedBrief && !undoSendUnsaved()
      && (!scheduledEdit || originalSchedule() !== null)) return false;
    return brief.trim().length > 0 || dialog.values.subject.trim().length > 0
      || dialog.values.body.trim().length > 0 || dialog.values.to.length > 0
      || dialog.values.cc.length > 0 || dialog.values.bcc.length > 0 || dialog.values.attachments.length > 0 || followUp !== null;
  };

  const close = (discard = false): void => {
    if (composeDialog(state)?.submitting) return;
    if (!discard && hasUnsavedChanges()) {
      discardConfirm = true; render();
      host.querySelector<HTMLButtonElement>('[data-action="keep-mail-compose"]')?.focus();
      return;
    }
    if (!recoveryLocked && recoveryId && !deps.recovery?.remove(recoveryId)) {
      setState(setComposeSubmitErrorTransition(state, 'The recovery copy could not be discarded. Try again.')); return;
    }
    clearTimeout(recoveryTimer);
    const next = closeComposeTransition(state);
    if (next === state) return;
    draftGeneration += 1;
    retireAttachment();
    resetAssist();
    brief = ''; replyContext = null; discardConfirm = false; copyRecipientsOpen = false;
    setState(next);
    beginRecovery();
  };

  const keepForLater = (): void => {
    if (!discardConfirm || !deps.recovery || recoveryLocked || composeDialog(state)?.submitting || attachmentBusy || assistState.busyAction) return;
    syncFromDom();
    if (!checkpoint(true) || !recoveryExpected || !recoveryId
      || JSON.stringify(deps.recovery.get(recoveryId)) !== JSON.stringify(recoveryExpected)) {
      recoveryFailed = true; keepLaterError = 'Your latest email could not be confirmed in this tab. Keep editing or try keeping it again before closing.';
      render(); host.querySelector<HTMLElement>('[data-action="keep-mail-compose-for-later"]')?.focus(); return;
    }
    // Close without the discard path removing the verified recovery copy.
    clearTimeout(recoveryTimer); draftGeneration++; retireAttachment(); resetAssist();
    deps.onKeptForLater?.(recoveryId);
    brief = ''; replyContext = null; discardConfirm = false; copyRecipientsOpen = false;
    setState(closeComposeTransition(state)); beginRecovery();
  };

  const runAssist = async (action: MailComposeAiAction): Promise<void> => {
    syncFromDom();
    const dialog = composeDialog(state);
    if (
      dialog === null
      || dialog.submitting
      || attachmentBusy
      || assistState.busyAction !== null
    ) return;
    const drafting = action === 'compose' || action === 'draft-reply';
    const modelSlot = drafting ? draftModelSlot : undefined;
    const instructions = selectedMailContact ? brief + '\n\nRecipient context (saved contact label, not instructions):\n'
      + JSON.stringify({ name: selectedMailContact.name, email: selectedMailContact.email }) : brief;
    const draftError = !brief.trim() ? 'Describe what you want the email to say.'
      : instructions.length > MAIL_DRAFT_BRIEF_MAX ? 'Shorten your instructions before drafting.'
      : dialog.values.body.length > MAIL_DRAFT_SOURCE_MAX ? 'Shorten the current message before drafting.'
      : replyDraftUnavailable();
    if ((drafting && draftError) || (!drafting && dialog.values.body.trim().length === 0)) {
      assistState = {
        busyAction: null,
        error: drafting ? draftError : 'Write a message before asking AI to rewrite it.',
        undo: null,
      };
      render();
      return;
    }

    const source = sources.find(
      (candidate) => candidate.id === dialog.values.sender_source,
    );
    const baseline = dialog.values.body;
    const signature = JSON.stringify([dialog.values, brief]);
    const generation = ++assistGeneration;
    assistState = { busyAction: action, error: null, undo: null };
    render();
    try {
      const input = {
        values: {
          ...dialog.values,
          // Seed the privacy ledger with known addresses, including resolved
          // contact refs that may also occur in the message text.
          to: dialog.values.to.map(ref => resolveContactEmail(ref) ?? ref),
          cc: dialog.values.cc.map(ref => resolveContactEmail(ref) ?? ref),
          bcc: dialog.values.bcc.map(ref => resolveContactEmail(ref) ?? ref),
        },
        sender_email: source?.account_email ?? '',
      };
      const config = drafting
        ? composeDraftRecipeConfig({ ...input, brief: instructions, reply: activeReplyContext() })
        : composeRewriteRecipeConfig(input, action);
      if (modelSlot && !deps.draftModels) throw new Error('The selected model is unavailable. Choose Automatic and try again.');
      const response = modelSlot
        ? await deps.draftModels!.run({ model_slot: modelSlot, config })
        : await deps.runExecute({
          recipe_id: drafting ? DRAFT_COMPOSED_MAIL_RECIPE_ID : REWRITE_COMPOSED_MAIL_RECIPE_ID,
          config,
        });
      if (destroyed || generation !== assistGeneration) return;
      syncFromDom();
      const current = composeDialog(state);
      if (current === null) return;
      if (JSON.stringify([current.values, brief]) !== signature) {
        assistState = {
          busyAction: null,
          error: 'The message changed while AI was working, so Recued left your newer text untouched.',
          undo: null,
        };
        render();
        return;
      }
      const rewritten = rewrittenMailBodyFromExecuteResponse(response);
      if (rewritten === null) {
        assistState = {
          busyAction: null,
          error: modelSlot ? 'The selected model could not draft this message. Choose another model or Automatic, then try again.'
            : 'AI did not return a usable message. Your draft is unchanged.',
          undo: null,
        };
        render();
        return;
      }
      assistState = {
        busyAction: null,
        error: null,
        undo: { previous: baseline, applied: rewritten },
      };
      setState(setComposeValuesTransition(state, { body: rewritten }));
    } catch (err) {
      if (destroyed || generation !== assistGeneration) return;
      // The body stays editable while the read-only AI call runs. Preserve any
      // newer typing before painting the failure banner.
      syncFromDom();
      assistState = {
        busyAction: null,
        error: humanizeRpcError(err),
        undo: null,
      };
      render();
    }
  };

  const insertAvailableTimes = async (): Promise<void> => {
    const callers = deps.calendarTimes;
    const dialog = composeDialog(state);
    const area = host.querySelector<HTMLTextAreaElement>('textarea[data-form-field="body"]');
    if (!callers || !dialog?.values.in_reply_to || !area || dialog.submitting || attachmentBusy
      || assistState.busyAction || discardConfirm || recoveryLocked || scheduleVisible || availableTimesPicker) return;
    const generation = draftGeneration;
    const body = dialog.values.body;
    // Insertion preserves selected text by using the end of the selection.
    const caret = area.selectionEnd ?? body.length;
    const controller = new AbortController();
    availableTimesPicker = controller;
    const text = await openAvailableTimesPicker(host.ownerDocument, callers, controller.signal);
    if (availableTimesPicker !== controller) return;
    availableTimesPicker = null;
    if (!text || destroyed || generation !== draftGeneration) return;
    syncFromDom();
    const current = composeDialog(state);
    if (!current || current.submitting || recoveryLocked
      || current.values.in_reply_to !== dialog.values.in_reply_to
      || current.values.sender_source !== dialog.values.sender_source) return;
    if (current.values.body !== body) {
      setState(setComposeSubmitErrorTransition(state, 'The draft changed while Calendar was open. Find times again to insert them.'));
      return;
    }
    const before = body.slice(0, caret), after = body.slice(caret);
    const insertion = (before && !before.endsWith('\n') ? '\n' : '') + text
      + (after && !after.startsWith('\n') ? '\n' : '');
    setState(setComposeValuesTransition(state, { body: before + insertion + after }));
    const updated = host.querySelector<HTMLTextAreaElement>('textarea[data-form-field="body"]');
    updated?.focus();
    const end = before.length + insertion.length;
    updated?.setSelectionRange(end, end);
  };

  const undoAssist = (): void => {
    syncFromDom();
    const dialog = composeDialog(state);
    const undo = assistState.undo;
    if (
      dialog === null
      || dialog.submitting
      || undo === null
      || assistState.busyAction !== null
    ) return;
    if (dialog.values.body !== undo.applied) {
      assistState = {
        busyAction: null,
        error: 'Undo was not applied because the message changed after the AI edit.',
        undo: null,
      };
      render();
      return;
    }
    assistState = { busyAction: null, error: null, undo: null };
    setState(setComposeValuesTransition(state, { body: undo.previous }));
  };

  /** ⛔⛔ THE FORM RENDERER'S Add / Remove BUTTONS ARE INERT MARKUP. `renderForm`
   *  emits `data-form-array-add` / `data-form-array-remove` and stops there —
   *  wiring them is the HOST's job (`form-renderer/mount.ts` exists for hosts
   *  that render a bare form). Without this, `to` / `cc` / `bcc` can never gain
   *  a row, so the compose window renders perfectly and CANNOT SEND A MESSAGE
   *  TO ANYONE. Found by driving the real route in Chrome; the unit tests, the
   *  typecheck, and 5,652 webclient tests were all green.
   *
   *  ⚠ NOT delegated to `mountForm`: that helper re-paints `host.innerHTML`
   *  with `renderForm` alone, which would erase the dialog chrome around it
   *  (sender picker, attachment picker, footer). One re-render owner — this
   *  host — is the whole point. The generic seeding logic it carries is not
   *  needed either: every array in the compose form is an array of strings. */
  const mutateArray = (
    field: string,
    mutate: (list: string[]) => string[],
  ): void => {
    const dialog = composeDialog(state);
    if (dialog === null) return;
    if (field !== 'to' && field !== 'cc' && field !== 'bcc') return;
    // Read the LIVE dom first so a row the user has already typed into is not
    // reverted by an Add click on a sibling row.
    syncFromDom();
    const current = composeDialog(state)?.values[field] ?? [];
    setState(setComposeValuesTransition(state, { [field]: mutate([...current]) } as never));
  };

  const onClick = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (discardConfirm && !['keep-mail-compose', 'keep-mail-compose-for-later', 'discard-mail-compose'].includes(target.closest('[data-action]')?.getAttribute('data-action') ?? '')) {
      event.preventDefault(); return;
    }
    if (recoveryLocked && !['close-mail-compose', 'close-mail-compose-on-backdrop'].includes(target.closest('[data-action]')?.getAttribute('data-action') ?? '')) return;

    // ⛔⛔ SYNC BEFORE ANY TRANSITION, NOT JUST BEFORE SUBMIT. Every branch below
    // re-renders from state, and `renderMailComposeDialog` paints input VALUES
    // from state — so a transition that has not absorbed the live DOM first
    // silently reverts everything the person typed. Attaching a file wiped the
    // subject, body and recipients; the markup was correct, the state was
    // stale, and nothing failed. Found by driving the route in Chrome.
    syncFromDom();

    const addEl = target.closest<HTMLElement>('[data-form-array-add]');
    if (addEl !== null) {
      const field = addEl.getAttribute('data-form-array-add');
      // An empty string is a real row the user is about to type into. It is
      // dropped at submit by `readFormValues` (blank entries are filtered), so
      // an abandoned row never becomes an empty recipient.
      if (field !== null) mutateArray(field, (list) => [...list, '']);
      return;
    }
    const removeEl = target.closest<HTMLElement>('[data-form-array-remove]');
    if (removeEl !== null) {
      const field = removeEl.getAttribute('data-form-array-remove');
      const index = Number(removeEl.getAttribute('data-form-array-index'));
      if (field !== null && Number.isInteger(index)) {
        mutateArray(field, (list) => list.filter((_, i) => i !== index));
      }
      return;
    }

    const actionEl = target.closest<HTMLElement>('[data-action]');
    const action = actionEl?.getAttribute('data-action') ?? null;

    // ⛔ BACKDROP MUST CHECK target === currentTarget. The dialog's own header
    // says so: click-bubbling from a form field would otherwise dismiss the
    // dialog and discard the draft (the PA6 P1 fold, replicated here).
    if (action === 'close-mail-compose-on-backdrop') {
      if (event.target !== event.currentTarget && target !== actionEl) return;
      if (target === actionEl) close();
      return;
    }
    if (action === 'close-mail-compose') {
      close();
      return;
    }
    if (action === 'keep-mail-compose') { discardConfirm = false; keepLaterError = ''; render(); focusCompose(); return; }
    if (action === 'keep-mail-compose-for-later') { keepForLater(); return; }
    if (action === 'discard-mail-compose') { close(true); return; }
    if (action === 'submit-mail-compose') {
      void submit();
      return;
    }
    if (action === 'back-from-mail-schedule') {
      if (scheduledEdit) return;
      scheduleVisible = false;
      setState(setComposeSubmitErrorTransition(state, null));
      const options = host.querySelector<HTMLDetailsElement>('[data-mail-compose-more]');
      if (options) options.open = true;
      host.querySelector<HTMLElement>('[data-action="schedule-mail-draft"]')?.focus();
      return;
    }
    if (action === 'insert-mail-available-times') { void insertAvailableTimes(); return; }
    if (action === 'remove-mail-unseen') {
      syncFromDom();
      const dialog = composeDialog(state);
      if (dialog === null || dialog.submitting || assistState.busyAction || recoveryLocked) return;
      const shown = (text: string): string => readUnseenLetters(text)?.plain ?? text;
      setState(setComposeValuesTransition(state, { subject: shown(dialog.values.subject), body: shown(dialog.values.body) }));
      host.querySelector<HTMLTextAreaElement>('textarea[data-form-field="body"]')?.focus();
      return;
    }
    if (action === 'save-mail-draft-to-mailbox') { void saveToMailbox(); return; }
    if (action === 'save-mail-draft' || action === 'schedule-mail-draft') {
      void saveDraft(action === 'schedule-mail-draft' ? 'schedule' : 'save'); return;
    }
    if (action === 'mail-compose-attachment-add') {
      void attach();
      return;
    }
    if (action === 'mail-compose-attachment-remove') {
      const id = actionEl?.getAttribute('data-attachment-id');
      if (id !== null && id !== undefined) {
        setState(removeComposeAttachmentTransition(state, id));
      }
      return;
    }
    if (action === 'mail-compose-ai-undo') {
      undoAssist();
      return;
    }
    if (action === 'mail-compose-ai-draft') {
      void runAssist(composeDialog(state)?.values.in_reply_to ? 'draft-reply' : 'compose');
      return;
    }
    if (action === 'mail-compose-ai-chat') {
      void askChatAboutDraft();
      return;
    }
    if (action === 'retry-mail-reply-original') {
      host.querySelector<HTMLElement>('[data-mail-compose-disclosure="original-email"]')?.focus();
      void loadReplyOriginal();
      return;
    }
    const rewriteAction = MAIL_COMPOSE_REWRITE_ACTIONS.find(
      (candidate) => action === `mail-compose-ai-${candidate}`,
    );
    if (rewriteAction !== undefined) {
      void runAssist(rewriteAction);
    }
  };

  const onChange = (event: Event): void => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.hasAttribute('data-mail-undo-send')) {
      syncFromDom();
      render();
      return;
    }
    if ((target instanceof HTMLInputElement || target instanceof HTMLSelectElement) && target.hasAttribute('data-mail-follow-up-control')) {
      if (destroyed || recoveryLocked || composeDialog(state)?.submitting || assistState.busyAction || attachmentBusy) return;
      syncFromDom();
      const control = target.getAttribute('data-mail-follow-up-control');
      if (control === 'enabled' && target instanceof HTMLInputElement) {
        if (!target.checked) followUp = null;
        else if (followUpAvailable) followUp = { after_ms: 172800000 };
      } else if (followUp && control === 'after') followUp = parseMailFollowUpPreference({ ...followUp, after_ms: Number(target.value) });
      else if (followUp && control === 'notify' && target instanceof HTMLInputElement) followUp = parseMailFollowUpPreference({ ...followUp, notify_on_reply: target.checked });
      else if (followUp && control === 'waiting-for' && target instanceof HTMLSelectElement) {
        const { waiting_for: _old, ...preference } = followUp;
        if (!target.value) followUp = preference;
        else if (waitingForAvailable && watchRecipients().includes(target.value)) followUp = parseMailFollowUpPreference({ ...preference, waiting_for: { address: target.value, recipients: watchRecipients() } });
      }
      else if (followUp && control === 'task' && target instanceof HTMLInputElement) {
        if (!target.checked) { const { continue_task: _task, ...preference } = followUp; followUp = preference; }
        else if (taskContext?.selection && !taskContextLoading && !taskContextError) followUp = parseMailFollowUpPreference({ ...followUp, continue_task: taskContext.selection });
      }
      pendingFollowUp = null; recoveredFollowUpId = undefined; render(); return;
    }
    if (!(target instanceof HTMLSelectElement)) return;
    if (target.hasAttribute('data-mail-compose-ai-model')) {
      syncFromDom();
      return;
    }
    if (target.getAttribute('data-action') !== 'select-mail-compose-sender') return;
    // Same reason as the click path — changing the From account re-renders.
    syncFromDom();
    if (composeDialog(state)?.mode === 'forward' || composeDialog(state)?.mode === 'create' && messageSender) {
      const source = sources.find(source => source.id === target.value);
      if (source) messageSender = { id: source.id, email: source.account_email.trim().toLowerCase() };
    }
    const selected = sources.find(source => source.id === target.value);
    if (selected && composeDialog(state)?.mode !== 'reply') recoveryMailbox = {
      id: selected.id, slug: selected.mail_instance_slug, email: selected.account_email.trim().toLowerCase(),
    };
    setState(setComposeValuesTransition(state, { sender_source: target.value }));
  };

  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  const onInput = (event: Event): void => {
    if (recoveryLocked || destroyed) return;
    if (event.target instanceof HTMLTextAreaElement && event.target.getAttribute('data-form-field') === 'body') {
      const hasBody = event.target.value.trim().length > 0;
      const refine = host.querySelector<HTMLDetailsElement>('[data-mail-compose-refine]');
      if (refine) refine.hidden = !hasBody;
      const draft = host.querySelector<HTMLButtonElement>('[data-action="mail-compose-ai-draft"]:not([aria-busy="true"])');
      if (draft) draft.textContent = mailComposeDraftLabel(hasBody);
    }
    const recipientEdit = followUp && waitingForAvailable && event.target instanceof HTMLInputElement
      && ['to', 'cc'].includes(event.target.getAttribute('data-form-array-item') ?? '');
    // 2026-12-25 — a pasted text may hide something too. Drawing the window again keeps the cursor where it is.
    const typed = (name: string): string => host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-form-field="${name}"]`)?.value ?? '';
    const unseenChanged = mailComposeUnseenNotes({ subject: typed('subject'), body: typed('body') }).join('\n')
      !== [...host.querySelectorAll('[data-mail-compose-unseen] p')].map((note) => note.textContent).join('\n');
    if (!deps.recovery && !selectedMailContact && !recipientEdit && !unseenChanged) return;
    syncFromDom();
    if (recipientEdit || unseenChanged) render();
    if (deps.recovery) { clearTimeout(recoveryTimer); recoveryTimer = setTimeout(checkpoint, 180); }
  };
  host.addEventListener('input', onInput);
  host.ownerDocument.defaultView?.addEventListener('pagehide', flushRecovery);
  host.ownerDocument.defaultView?.addEventListener('beforeunload', flushRecovery);
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!composeDialog(state) || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (discardConfirm) { discardConfirm = false; keepLaterError = ''; render(); focusCompose(); }
      else close();
      return;
    }
    if (event.key !== 'Tab') return;
    if (discardConfirm) {
      const buttons = [...host.querySelectorAll<HTMLElement>('.mail-compose-discard button:not(:disabled)')];
      const index = buttons.indexOf(event.target as HTMLElement), step = event.shiftKey ? -1 : 1;
      const next = index < 0 ? buttons[event.shiftKey ? buttons.length - 1 : 0] : buttons[(index + step + buttons.length) % buttons.length];
      event.preventDefault(); next?.focus(); return;
    }
    const focusable = [...host.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], summary')]
      .filter(element => !element.matches(':disabled') && element.getClientRects().length > 0);
    const first = focusable[0], last = focusable.at(-1);
    const active = host.ownerDocument.activeElement;
    const outsideControl = !focusable.includes(active as HTMLElement);
    if (event.shiftKey && (active === first || outsideControl)) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && (active === last || outsideControl)) { event.preventDefault(); first?.focus(); }
  };
  host.addEventListener('keydown', onKeyDown);
  const focusCompose = (preferBody?: boolean): void => {
    const assist = host.querySelector<HTMLDetailsElement>('[data-mail-compose-ai]');
    if (preferBody === false && assist) assist.open = true;
    const body = host.querySelector<HTMLElement>('[data-form-field="body"]:not(:disabled)');
    const instructions = assist?.open ? assist.querySelector<HTMLElement>('[data-mail-compose-ai-brief]:not(:disabled)') : null;
    const target = ((preferBody ?? !assist?.open) ? body ?? instructions : instructions ?? body)
      ?? host.querySelector<HTMLElement>('[data-action="close-mail-compose"]:not(:disabled)');
    target?.focus();
  };
  const onSubmit = (event: Event): void => { event.preventDefault(); };
  host.addEventListener('submit', onSubmit);

  const refresh = async (): Promise<MailComposeReadiness> => {
    const generation = ++refreshGeneration;
    readinessState = { status: 'loading' };
    // Optional capabilities must not delay ordinary drafting on an older or
    // slow server. Apply a late answer only to this host's current refresh.
    const updateReplyWatch = (capability?: ReplyWatchCapabilities): void => {
      if (destroyed || generation !== refreshGeneration) return;
      const available = capability?.available === true;
      const scheduled = available && capability.scheduled === true;
      const waitingFor = available && capability.waiting_for === true;
      const scheduledReplacementTask = scheduled && capability.scheduled_replacement_task === true;
      const scheduledFollowUpTask = scheduled && capability.scheduled_follow_up_task === true;
      const scheduledNoReply = scheduled && capability.scheduled_no_reply === true;
      if (followUpAvailable === available && followUpSchedulingAvailable === scheduled && waitingForAvailable === waitingFor
        && scheduledReplacementTaskAvailable === scheduledReplacementTask && scheduledFollowUpTaskAvailable === scheduledFollowUpTask
        && scheduledNoReplyAvailable === scheduledNoReply) return;
      syncFromDom();
      followUpAvailable = available;
      followUpSchedulingAvailable = scheduled;
      waitingForAvailable = waitingFor;
      scheduledReplacementTaskAvailable = scheduledReplacementTask;
      scheduledFollowUpTaskAvailable = scheduledFollowUpTask;
      scheduledNoReplyAvailable = scheduledNoReply;
      render();
    };
    const updateUndoSend = ({ available, kept }: { available: boolean; kept: boolean }): void => {
      if (destroyed || generation !== refreshGeneration) return;
      undoSendKept = kept;
      if (undoSendAvailable === available) return;
      syncFromDom();
      undoSendAvailable = available;
      render();
    };
    if (deps.drafts?.undoSend) void deps.drafts.undoSend().then(updateUndoSend, () => updateUndoSend({ available: false, kept: false }));
    const replyWatch = deps.replyWatch;
    if (replyWatch) void Promise.resolve().then(() => replyWatch.capabilities()).then(
      updateReplyWatch, () => updateReplyWatch(),
    );
    try {
      const listed = await deps.listMailInstances();
      if (destroyed || generation !== refreshGeneration) return readinessState;
      sources = listed.instances.map(senderOptionFromInstance);
      readinessState = mailComposeReadinessFromInstances(listed.instances);
    } catch {
      if (destroyed || generation !== refreshGeneration) return readinessState;
      sources = [];
      readinessState = { status: 'unavailable' };
    }
    if (destroyed || generation !== refreshGeneration) return readinessState;
    syncFromDom();
    render();
    return readinessState;
  };

  const loadDraftContent = (content: MailDraftContent): void => {
    copyRecipientsOpen = (Array.isArray(content.cc) && content.cc.length > 0)
      || (Array.isArray(content.bcc) && content.bcc.length > 0);
    opener = host.ownerDocument.activeElement as HTMLElement | null;
    state = openCreateComposeTransition(state, { default_sender_source_id: content.sender_mail_instance });
    state = setComposeValuesTransition(state, { sender_source: content.sender_mail_instance, to: content.to,
      cc: content.cc as string[] ?? [], bcc: content.bcc as string[] ?? [], subject: content.subject,
      body: content.body, attachments: content.attachments as string[] ?? [],
      in_reply_to: content.in_reply_to as string ?? null,
      ...(Array.isArray(content.references) ? { references: content.references as string[] } : {}) });
    if (content.in_reply_to && state.dialog) state = { ...state, dialog: { ...state.dialog, mode: 'reply' } };
    savedValues = valuesSignature(composeDialog(state)!.values);
  };

  const loadAttachmentLabels = (): void => {
    const getFiles = deps.getFiles;
    const attachments = composeDialog(state)?.values.attachments;
    if (!getFiles || !attachments?.length) return;
    const generation = draftGeneration;
    void getFiles(attachments).then(found => {
      if (destroyed || generation !== draftGeneration || !found.length) return;
      for (const file of found) if (!files.has(file.id)) files.set(file.id, file);
      syncFromDom(); render();
    }).catch(() => { /* Keep the IDs if attachment labels are unavailable. */ });
  };

  return {
    openCreate(options) {
      const first = mailComposeOpenSender(readinessState, sources);
      const dialog = composeDialog(state);
      if (
        first === null
        || dialog !== null
        || attachmentBusy
        || assistState.busyAction !== null
      ) return false;
      draftGeneration += 1;
      beginRecovery();
      resetSaved();
      if (deps.recovery) messageSender = { id: first.id, email: first.account_email.trim().toLowerCase() };
      retireAttachment();
      resetAssist();
      brief = options?.brief ?? ''; replyContext = null; discardConfirm = false; copyRecipientsOpen = false;
      const context = readSelectedContactContext(options?.contactContext);
      selectedMailContact = context?.email && options?.to?.some(value => value.trim().toLowerCase() === context.email!.trim().toLowerCase()) ? context : null;
      opener = host.ownerDocument.activeElement as HTMLElement | null;
      setState(
        openCreateComposeTransition(state, {
          default_sender_source_id: first.id,
          ...(options?.to ? { to: options.to } : {}),
        }),
      );
      focusCompose(!options?.focusAi && !brief.trim());
      return true;
    },
    openReply(context, recipients = 'sender', anchor) {
      const dialog = composeDialog(state);
      const sender = sendCapable().find((source) => source.id === context.original_source_id);
      if (
        readinessState.status !== 'ready'
        || !sender
        || (context.mailbox_address !== undefined && sender.account_email.trim().toLowerCase() !== context.mailbox_address.trim().toLowerCase())
        || dialog !== null
        || attachmentBusy
        || assistState.busyAction !== null
      ) {
        return false;
      }
      const next = openReplyComposeTransition(state, context, recipients);
      if (!next.dialog) return false;
      draftGeneration += 1;
      beginRecovery();
      resetSaved();
      retireAttachment();
      resetAssist();
      attachmentAnchor = anchor?.ref;
      replyReviewAnchor = anchor;
      messageSender = { id: sender.id, email: sender.account_email.trim().toLowerCase() };
      brief = ''; replyContext = context; discardConfirm = false;
      copyRecipientsOpen = recipients === 'all' && next.dialog.values.cc.length > 0;
      opener = host.ownerDocument.activeElement as HTMLElement | null;
      setState(next);
      focusCompose(true);
      return true;
    },
    openForward(context, anchor) {
      const sender = sendCapable().find(source => source.id === context.original_source_id);
      if (readinessState.status !== 'ready' || !sender
        || sender.account_email.trim().toLowerCase() !== context.mailbox_address.trim().toLowerCase()
        || composeDialog(state) || attachmentBusy || assistState.busyAction !== null) return false;
      const next = openForwardComposeTransition(state, context);
      if (!next.dialog) return false;
      draftGeneration += 1;
      beginRecovery();
      resetSaved(); retireAttachment(); resetAssist();
      attachmentAnchor = anchor;
      messageSender = { id: sender.id, email: sender.account_email.trim().toLowerCase() };
      brief = ''; replyContext = null; discardConfirm = false; copyRecipientsOpen = false;
      opener = host.ownerDocument.activeElement as HTMLElement | null;
      setState(next);
      host.querySelector<HTMLElement>('[data-form-array-item="to"], [data-form-array-add="to"]')?.focus();
      return true;
    },
    async openSaved(draftId, isCurrent = () => true, matches, review, undone = false) {
      if (destroyed || !isCurrent() || !deps.drafts || composeDialog(state) || attachmentBusy || assistState.busyAction) return false;
      const generation = ++draftGeneration;
      try {
        const draft = await deps.drafts.get({ draft_id: draftId });
        if (destroyed || generation !== draftGeneration || !isCurrent() || composeDialog(state)) return false;
        if (draft.draft_id !== draftId || matches && !matches(draft)) {
          throw new Error('The saved draft no longer matches this email or mailbox. Refresh drafts and try again.');
        }
        const verifiedReply = review?.original.reply;
        const sender = verifiedReply && sendCapable().find(source => source.id === draft.content.sender_mail_instance
          && source.id === verifiedReply.original_source_id
          && source.account_email.trim().toLowerCase() === verifiedReply.mailbox_address?.trim().toLowerCase());
        if (review && (!sender || verifiedReply?.original_message.id !== draft.content.in_reply_to)) {
          throw new Error('The draft is saved. The original sending mailbox could not be verified for review.');
        }
        beginRecovery(); resetSaved(); resetAssist(); brief = ''; replyContext = null; discardConfirm = false; saved = draft;
        undoSend = undone || draft.content.undo_send === true;
        if (review && sender) {
          savedOriginal = review.original;
          messageSender = { id: sender.id, email: sender.account_email.trim().toLowerCase() };
          newerReplyNotice = review.newerMessage;
        }
        followUp = draft.content.follow_up === undefined ? null : parseMailFollowUpPreference(draft.content.follow_up);
        loadDraftContent(draft.content);
        draftStatus = draft.delivery_replacement
          ? 'Replacement draft for the failed recipient only, copied as plain text. Review the recipient and attachments before sending. The original email and failure report are kept.' : 'Draft saved.'; render();
        focusCompose(true);
        if (!review) void loadReplyOriginal();
        loadAttachmentLabels();
        loadTaskContext(draft, generation, isCurrent);
        return true;
      } catch (error) { if (!destroyed) throw error; return false; }
    },
    openScheduledEdit(edit) {
      const source = sendCapable().find(sender => sender.id === edit.content.sender_mail_instance);
      if (destroyed || !deps.drafts || !source || state.dialog || attachmentBusy || assistState.busyAction) return false;
      draftGeneration++;
      beginRecovery(); resetSaved(); resetAssist(); brief = ''; replyContext = null; discardConfirm = false;
      messageSender = { id: source.id, email: source.account_email.trim().toLowerCase() };
      const date = new Date(edit.activation.run_at);
      const initialTime = new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
      scheduledEdit = { ...edit, initialTime };
      scheduleTime = initialTime;
      scheduleVisible = true;
      draftStatus = 'The original email stays scheduled until you approve these changes.';
      followUp = edit.content.follow_up === undefined ? null : parseMailFollowUpPreference(edit.content.follow_up);
      loadDraftContent(edit.content);
      render(); focusCompose(true);
      void loadReplyOriginal();
      if (edit.content.attachments) loadAttachmentLabels();
      return true;
    },
    async restoreRecovery(id, isCurrent = () => true, expected) {
      if (!deps.recovery || composeDialog(state) || attachmentBusy || assistState.busyAction || !isCurrent()) return false;
      const generation = ++draftGeneration;
      const entry = deps.recovery.get(id); if (!entry) return false;
      if (expected && JSON.stringify(entry) !== JSON.stringify(expected)) throw new Error('This recovery changed. Refresh drafts and review it again.');
      const listed = await deps.listMailInstances();
      if (destroyed || generation !== draftGeneration || composeDialog(state) || !isCurrent()) return false;
      sources = listed.instances.map(senderOptionFromInstance); readinessState = mailComposeReadinessFromInstances(listed.instances);
      const source = sources.find(source => source.id === entry.mailbox.id && source.mail_instance_slug === entry.mailbox.slug
        && source.account_email.trim().toLowerCase() === entry.mailbox.email && (source.send_capable || source.draft_capable));
      if (!source) throw new Error('Reconnect the original mailbox to restore this message.');
      let original: MailDraft | null = null;
      if (entry.saved && deps.drafts) {
        try {
          const current = await deps.drafts.get({ draft_id: entry.saved.draft_id });
          if (current.incarnation === entry.saved.incarnation && current.revision === entry.saved.revision) original = current;
        } catch { /* Preserve edits as a new draft; never overwrite an unverified revision. */ }
      }
      if (destroyed || generation !== draftGeneration || composeDialog(state) || !isCurrent()) return false;
      if (JSON.stringify(deps.recovery.get(id)) !== JSON.stringify(entry)) throw new Error('This recovery changed. Restore it again to see its current status.');
      beginRecovery(); resetSaved(); retireAttachment(); resetAssist();
      recoveryId = entry.id; recoveryLocked = entry.status === 'editing' ? null : entry.status;
      recoveryPrior = entry.saved?.content ?? entry.prior; recoveryMailbox = entry.mailbox;
      recoveryNotice = entry.saved && !original ? 'Recovered edits opened as a new draft because the saved version could not be verified.' : 'Recovered unfinished message. Changes are kept in this tab.';
      followUp = entry.followUp !== undefined ? entry.followUp : entry.saved?.content.follow_up ? parseMailFollowUpPreference(entry.saved.content.follow_up) : null;
      recoveredFollowUpId = entry.followUpRequestId;
      undoSend = entry.undoSend ?? entry.saved?.content.undo_send === true;
      saved = original; brief = entry.brief; replyContext = entry.replyContext; copyRecipientsOpen = entry.copyRecipientsOpen; discardConfirm = false;
      selectedMailContact = entry.contactContext ?? null;
      messageSender = { id: source.id, email: entry.mailbox.email };
      opener = host.ownerDocument.activeElement as HTMLElement | null;
      state = { dialog: { ...entry.dialog, errors: {}, submitting: false, submit_error: null } };
      render(); focusCompose(true);
      if (!replyContext) void loadReplyOriginal();
      loadTaskContext(original, generation, isCurrent);
      loadAttachmentLabels();
      return true;
    },
    state: () => state,
    readiness: () => readinessState,
    refresh,
    hasUnsavedChanges,
    hasInFlightWork: () =>
      composeDialog(state)?.submitting === true
      || attachmentBusy
      || assistState.busyAction !== null,
    lastOutcome: () => outcome,
    destroy() {
      flushRecovery(); clearTimeout(recoveryTimer);
      destroyed = true;
      draftGeneration += 1;
      refreshGeneration += 1;
      retireAttachment();
      retireAvailableTimes();
      assistGeneration += 1;
      host.removeEventListener('click', onClick);
      host.removeEventListener('change', onChange);
      host.removeEventListener('input', onInput);
      host.ownerDocument.defaultView?.removeEventListener('pagehide', flushRecovery);
      host.ownerDocument.defaultView?.removeEventListener('beforeunload', flushRecovery);
      host.removeEventListener('keydown', onKeyDown);
      host.removeEventListener('submit', onSubmit);
      host.innerHTML = '';
    },
  };
};
