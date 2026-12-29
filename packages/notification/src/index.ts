/** @recued/notification — D-158 the notification block.
 *
 *  The discrete user-surface leaf block (N.1): `notify` (fire-and-
 *  forget) + `ask` (one durable, bounded round-trip). Its single
 *  responsibility — deliver a message to the user, and, when the
 *  message is a question, collect the reply, across channels, per the
 *  user's settings. Nothing else.
 *
 *  The block is COMPOSED by the flow controllers — the `gateway`
 *  (D-157) and, later, the `engine` (Flow 1); it is not one. It
 *  composes the channel leaf adapters. It holds no flow-control logic:
 *  *whether* to ask is the calling flow controller's call, *delivering*
 *  the ask is the block's (N.1 / TR-9).
 *
 *  `ask` is durable by construction and returns a durable `ask_id`,
 *  never an awaited answer (I-3): a held answer-promise cannot survive
 *  the caller's execution ending (D-157's gateway ends the execution at
 *  a preflight gate) or a process restart. The `ask_id` + the
 *  boot-wired `on_answer` handler IS the primitive (A.3).
 *
 *  P0 ships the block skeleton + the always-on `ui` channel. P1 adds
 *  the per-pair settings record; P2 the BYO remote channels; P3
 *  hardening (multi-channel close, the staleness guard); P4 the
 *  D-149 / D-152 existing-consumer migration.
 *
 *  Spec: D-158 § N.1-N.9 / A.1-A.9 / P0.
 */

import { askConfirmWords, CHANNEL_ROLES, isDeclaredMessengerVendor, isResourceReview, RpcError, withUnseenSaid } from '@recued/contracts';
import { installProtectedAskHost, isProtectedAskKind, requireProtectedAskCreation } from './protected-asks.js';
export { createProtectedAskController, type ProtectedAskController, type ProtectedAskAuthority } from './protected-asks.js';
import { ASK_BODY_MAX, ASK_NOTE_MAX, withHiddenSaid } from './types.js';
import type { PersistedNotifyExtras } from './types.js';
import { HANDLED_ASK_RETENTION_MS as ASK_LOAD_WINDOW_MS } from './ask-store.js';
import type { AskStore, NewPendingAsk } from './ask-store.js';
import { createAskDeliveryController, type AskDeliveryControllerDeps } from './ask-delivery.js';
import type { AskDestinationResolution, AskDeliveryDestination, AskDeliveryGroup, AskDeliveryInput, AskDeliveryStore, UnmatchedAskReply } from './ask-delivery-store.js';
import { receivesOnly } from './ask-delivery-store.js';
import { closedUnanswered } from './closed-unanswered.js';
import {
  createAskSerializer,
  mintAskId as defaultMintAskId,
  selectAskOption,
} from './correlation.js';
import {
  createHandlerRegistry,
  dispatchAnswer,
  type HandlerRegistry,
} from './handler-registry.js';
import {
  channelApprovalEnabled,
  channelNotifyEnabled,
  createNotificationSettings,
  type BridgeRosterProbe,
  type BridgeRowView,
  type ChannelReadinessProbe,
  type ChannelToggleView,
  type ConnectionRosterProbe,
  type NotificationSettingsStore,
  type PlainConnectionProbe,
  type SetBridgeModeResult,
  type SetChannelResult,
  type SetVerificationPhraseResult,
} from './settings.js';
import {
  routeBridgeAsk,
  routeBridgeNotify,
} from './bridge-routing.js';
import type { Channel, ChannelClose } from './channels/channel.js';
import type {
  Answer,
  AskHandlerFn,
  AskHandlerKind,
  AskHandlerRef,
  AskOption,
  BridgeModeSettings,
  ChannelModeSettings,
  ChannelName,
  ChannelSelector,
  InboundReply,
  NotificationMessage,
  NotificationSettings,
  OfferedOption,
  PendingAsk,
  AnswerAuditRecord,
  AskExtras,
  AskNotePrompt,
  SubmitAnswerOutcome,
} from './types.js';

// ── Public surface ───────────────────────────────────────────────
export {
  HANDLED_ASK_RETENTION_MS,
  createAskStore,
  type AskStore,
  type NewPendingAsk,
} from './ask-store.js';
export { createAskSerializer, mintAskId } from './correlation.js';
export { createAskDeliveryStore, receivesOnly } from './ask-delivery-store.js';
export type {
  AskDeliveryStore, AskDeliveryRecord, AskDeliveryGroup, AskDeliveryInput,
  AskDeliveryDestination, AskDeliveryAttempt, AskDeliveryOutcome, AskDeliveryEnvelope, AskDeliveryLead,
  AskDeliveryReceipt, AskWithdrawalJob, AskReplyOrigin, UnmatchedAskReply,
  AskDestinationResolution,
} from './ask-delivery-store.js';
export {
  createHandlerRegistry,
  type HandlerRegistry,
} from './handler-registry.js';
export {
  BRIDGE_INSTALL_URL,
  channelApprovalEnabled,
  createNotificationSettings,
  createNotificationSettingsStore,
  DEFAULT_BRIDGE_MODE_SETTINGS,
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATION_SETTINGS_KEY,
  NOTIFICATION_VERIFICATION_PHRASE_MAX,
  type BridgeRosterProbe,
  type BridgeRowView,
  type ChannelReadinessProbe,
  type ChannelToggleView,
  type ConnectionRosterProbe,
  type NotificationSettingsDeps,
  type PlainConnectionProbe,
  type NotificationSettingsStore,
  type NotificationSettingsSurface,
  type SetBridgeModeResult,
  type SetChannelResult,
  type SetVerificationPhraseResult,
} from './settings.js';
export {
  CHANNEL_CAPABILITIES,
  isChannelCapability,
  type Channel,
  type ChannelCapability,
  type ChannelClose,
} from './channels/channel.js';
export {
  createUiChannel,
  type UiBusSink,
  type UiChannelOptions,
  type UiNotificationEvent,
} from './channels/ui.js';
export {
  createBridgeChannel,
  type BridgeChannelDeps,
  type BridgeSink,
  type BridgeReminderPort,
  type BridgeChannel,
} from './channels/bridge.js';
export {
  routeBridgeAsk,
  routeBridgeNotify,
  type BridgeAskDisposition,
} from './bridge-routing.js';
export {
  createRemoteChannel,
  type CredentialResolver,
  type RemoteChannel,
  type RemoteChannelCredential,
  type RemoteChannelDeps,
  type RemotePromptRecord,
  type RemoteNoticeHook,
  type RemoteNoticeDecoration,
  type InboundSecret,
  type InboundMessageRemoval,
  type SecretAskState,
} from './channels/remote.js';
export {
  createEmailChannel,
  extractAskId,
  emailReplyText,
  parseEmailReply,
  type EmailChannelDeps,
  type EmailPromptRecord,
  type EmailReplyInput,
  type EmailSender,
  type OutboundEmail,
} from './channels/email.js';
export { mailOwnLines, type MailOwnLines } from './mail-own-lines.js';
export {
  ASK_LANDING_RESPONSE_HEADERS,
  ASK_LANDING_VIA_KEY,
  parseAskLandingSubmission,
  resolveAskLandingVia,
  renderAskLandingHtml,
  renderAskLandingRecoveryHtml,
  type AskLandingDetail,
  type AskLandingEditControl,
  type AskLandingRenderInput,
  type AskLandingSubmission,
} from './channels/ask-landing.js';
export { ASK_BODY_MAX, ASK_NOTE_MAX } from './types.js';
export { closedUnanswered, closedUnansweredWords } from './closed-unanswered.js';
export type {
  Answer,
  AnswerAuditRecord,
  AskHandlerFn,
  AskHandlerKind,
  AskHandlerRef,
  AskOption,
  BridgeModeSettings,
  ChannelModeSettings,
  ChannelName,
  ChannelSelector,
  InboundReply,
  NotificationMessage,
  NotificationSettings,
  PendingAsk,
  PendingAskStatus,
  RemoteChannelName,
  AskExtras,
  AskNotePrompt,
  SubmitAnswerOutcome,
} from './types.js';

/** What `createNotificationBlock` is wired with. The block is channel-
 *  agnostic — it is handed concrete `Channel` adapters and treats them
 *  uniformly; which channels exist, and how they are built, is the
 *  composing server's concern (N.7). */
export interface NotificationBlockDeps {
  /** The durable pending-ask store (`createAskStore` over a
   *  `Collection<PendingAsk>`). */
  askStore: AskStore;
  /** D-325 durable reminder attempts and withdrawals. Required when composing
   * reminder delivery; legacy approval asks retain their existing recovery. */
  deliveryStore?: AskDeliveryStore;
  /** Sealing holds reminder I/O and its uncertain-attempt budget. */
  isVaultUnlocked?: () => boolean;
  /** Notification quiet hours, including retries after a provider failure. */
  shouldHoldReminder?: () => boolean;
  connectionRosterProbe?: ConnectionRosterProbe;
  /** D-158 amendment 2026-10-19 — Settings says which connection plain notifications and approvals use. */
  plainConnectionProbe?: PlainConnectionProbe;
  resolveReminderDestinations?: (settings: NotificationSettings) => Promise<AskDestinationResolution>;
  /** Secret-free live connection/member checks at the answer boundary. */
  authorizeReminderOrigin?: AskDeliveryControllerDeps['authorizeOrigin'];
  /** The channel adapters the block fans out to. P0: `[ui]`. */
  channels: readonly Channel[];
  /** The block-owned per-pair notification-settings store (I-7). `ask`
   *  / `notify` read it to compute the fan-out set; the block's
   *  settings methods are its only writer. Required — a P1 block is
   *  defined to own a settings record (A.6 / I-7). */
  settingsStore: NotificationSettingsStore;
  /** D-163 N.5 — probes whether a togglable channel's readiness backing
   *  is present (a `connection.notification` credential for Slack /
   *  Telegram / Email; a paired Bridge in the pair store for Bridge).
   *  The block is a leaf and cannot reach either backing; `backend/
   *  server` injects this at wire time. Absent → no togglable channel
   *  can be enabled (fail closed). */
  readinessProbe?: ChannelReadinessProbe;
  /** D-169 P1 — probes the set of paired bridges (durable + connected).
   *  The block is a leaf and cannot reach the pair / WS rosters;
   *  `backend/server` injects this at wire time. Absent → Settings
   *  surface returns an empty per-bridge row list. */
  bridgeRosterProbe?: BridgeRosterProbe;
  /** The boot-wired handler registry. Defaults to a fresh empty one;
   *  a server may pass a shared instance it registers handlers on
   *  directly. */
  registry?: HandlerRegistry;
  /** Record an answered ask in the durable activity log.
   *
   *  The block is a leaf and owns no audit store, so `backend/server`
   *  injects this. Live replies call it once after the `open → answered` write wins.
   *  Prepared decisions may replay the same record during boot recovery;
   *  their host projector must use stable row identities. A losing or
   *  replayed live reply never invokes it.
   *
   *  ⚠ Best-effort BY DESIGN, and the tradeoff is deliberate: at the call
   *  site the user's decision is ALREADY durable, and D-158 TR-4's
   *  forbidden failure is silently dropping a decision the user made.
   *  Letting an audit-store fault reject `submitAnswer` would report a
   *  recorded approval back to the user as a failure. So a throw is
   *  swallowed and the answer proceeds.
   *
   *  Absent ⇒ no row. ⛔ Anything that PRUNES terminal asks depends on this
   *  being wired — see `AskStore.pruneHandled`. */
  recordAnswerAudit?: (record: AnswerAuditRecord) => Promise<void>;
  /** Host reconciliation that must become durable before an open ask may be
   * rendered after restart. A throw skips delivery for that ask and makes the
   * recovery call reject after it has attempted the remaining rows. */
  prepareRecoveredAsk?: (ask: PendingAsk) => void | Promise<void>;
  /** Clock — injectable for deterministic tests; defaults to
   *  `Date.now`. */
  now?: () => number;
  /** `ask_id` minter — injectable for deterministic tests; defaults to
   *  the UUID minter in `correlation.ts`. */
  mintAskId?: () => string;
  /** D-210 A.8 slice 3d — the `/ask/<ask_id>` landing-page URL, appended to
   *  the ask text on `inline` channels.
   *
   *  🔑 `inline` ONLY, and the exclusion is the design, not an optimization: a
   *  `landing-page` channel (email) already composes its own affordance, so
   *  appending here would give it the same URL twice. The capability is the
   *  discriminator because it is exactly the fact in question — "does this
   *  channel render its own way to answer".
   *
   *  ⚠ Injected, because the block is a LEAF: the public base URL lives in
   *  `backend/server`, and resolving it here would be an upward import. Absent,
   *  or answering `undefined` (no public address right now) → the ask stays
   *  text-only, exactly as it was. */
  askAnswerLink?: (ask_id: string) => string | undefined;
  /** 2026-12-25 — the server's public address, for a notice or an ask whose `link_url` is a page of the owner's app
   *  (`#…`). The app opens that page itself. On every other channel it is no link: an email ended with
   *  "#reception/jobs". There it goes as the page behind this address, or as no link while the server has none.
   *
   *  Asked per delivery, and injected, for the reasons `askAnswerLink` is. */
  ownerAppAddress?: () => string | null;
  /** D-410 §15.5 (2026-12-17) — a line the host adds to an ask sent to a
   *  messenger (an `inline` channel other than the app), before its answer
   *  link: for an AI automation's ask, how many more of its kind wait in
   *  Approvals. Asked once per delivery, as the ask goes, so the count is the
   *  one when it went.
   *
   *  ⛔ Never the app's (`ui`): its card has the selection beside it already.
   *  ⛔ Words only: the owner kept D-336 ("Name only"), so a messenger's ask
   *  sends no address and no id. And never a button — approving stays in the
   *  paired app, so a press in a group approves nothing.
   *
   *  Injected for the reason `askAnswerLink` is: the block is a LEAF. Absent,
   *  answering `undefined`, or throwing → the ask goes as it was. */
  askMessengerLine?: (ask_id: string) => Promise<string | undefined>;
  /** D-269 step 5 — may this ask's DELIVERY be held until quiet hours ends?
   *
   *  ⛔ INJECTED, because the block is a LEAF and must not learn about
   *  timezones, windows or policy stores. It is handed the one fact it owns (the
   *  raiser's declared `expires_at`) and answers with a boolean; the server
   *  composes `mayHoldAskForQuietHours` behind it.
   *
   *  ⚠ HOLDING CHANGES NOTHING ABOUT THE ASK ITSELF. It is already persisted
   *  `open` with its `fanout_channels` before any delivery (I-2), so a held ask
   *  is indistinguishable from one whose channel was briefly unreachable —
   *  which is TR-10, the case the boot sweep already re-delivers. **Quiet hours
   *  on an approval is TR-10 with a clock.** Absent ⇒ nothing is ever held. */
  shouldHoldAsk?: (expires_at: number | undefined) => boolean;
  /** D-188 — may this answer be recorded now? The owner's ruling of 2026-11-08: while the
   *  server is paused, nothing the pause stops can be approved (declining still works), so
   *  an answer that would let a held action go ahead is refused BEFORE it is recorded and
   *  the ask stays open for after Resume. Answers the refusal (its rpc code and words), or
   *  undefined to record the answer.
   *
   *  ⚠ Injected, because the block is a LEAF: the pause, the held run and who started it
   *  live in `backend/server` (`pause-approval.ts`). Absent ⇒ every valid answer is
   *  recorded, as before. */
  refuseAnswer?: (
    ask: PendingAsk,
    option: string,
  ) => Promise<{ readonly code: string; readonly message: string } | undefined>;
}

/** Host-only preparation: validate and return JSON, without changing held
 *  state. Runs after reply admission under the same per-ask lock as plain
 *  answers; a refused or losing reply never invokes it. */
export interface SubmitAnswerOptions {
  prepare?: (ask: Readonly<PendingAsk>) => Promise<Record<string, unknown>>;
}

/** The notification block's public operations. */
export interface NotificationBlock {
  /** Host binding after the authenticated bridge WebSocket transport exists. */
  bindBridgeReminders(port: import('./channels/bridge.js').BridgeReminderPort): void;
  // ── N.2 — the flow-controller surface ──────────────────────────

  /** Fire-and-forget. Delivers `message` to the fan-out set; collects
   *  no reply; never throws on a delivery failure (best-effort). */
  notify(
    message: NotificationMessage,
    channels?: ChannelSelector,
    extras?: PersistedNotifyExtras,
  ): Promise<void>;

  /** Host flows with a durable retry queue may observe successful channel
   * acceptance. This is not proof that a human read the notification. */
  notifyWithResult?(
    message: NotificationMessage,
    channels?: ChannelSelector,
    extras?: PersistedNotifyExtras,
  ): Promise<{ attempted: number; accepted: number }>;

  /** Interactive. Mints a durable `ask_id`, persists the pending ask
   *  BEFORE any delivery, fans the ask out, and resolves IMMEDIATELY
   *  with `{ ask_id }` — never with the user's answer (I-3). The answer
   *  arrives later via the handler registered under `handler.kind`. */
  ask(
    message: NotificationMessage,
    options: readonly AskOption[],
    handler: AskHandlerRef,
    channels?: ChannelSelector,
    /** D-234 § 234.4e/f — everything an ask carries besides its message: the
     *  note prompt and the readable body. ⛔ ONE OBJECT, not a tail of
     *  positionals — `body` would have been the sixth parameter, which is where
     *  callers start passing `undefined` to reach the one they want. */
    extras?: AskExtras,
  ): Promise<{ ask_id: string }>;

  /** One transport message with independently answerable reminder items. The
   * host persists random ask ids and a stable envelope id before invoking it. */
  askBundle(input: AskDeliveryInput): Promise<{ ask_ids: string[] }>;
  /** After cancelling its previous ask, the flow prepares the replacement
   * without sending, rechecks its canonical occurrence, then releases. */
  prepareAskBundle(input: AskDeliveryInput): Promise<{ ask_ids: string[] }>;
  releaseAskBundle(group_id: string): Promise<void>;
  /** Called before inbound traffic; never sends. Answer/recovery paths also
   * enforce this ordering themselves. */
  restoreAskDeliveries(): Promise<void>;
  /** A bundle reply names an item ("2 done"). The result still goes through
   * submitAnswer's authenticated-origin and first-answer checks. A host with another valid route
   * for the reply can classify without recording an unmatched-reminder warning. */
  parseAskBundleReply(group_id: string, text: string, via: ChannelName,
    options?: { record_unmatched?: boolean }): Promise<{ ask_id: string; option: string } | null>;
  listUnmatchedAskReplies(): Promise<UnmatchedAskReply[]>;
  /** A reminder reply that came after the reminder closed (`submitAnswer` said
   * `closed`) by a surface that cannot answer back joins the unmatched replies,
   * under the reminder's title. Not a reminder: nothing is kept, and one whose
   * ask had closed with no answer is told there, once, that theirs changed
   * nothing (`Channel.tellClosedUnanswered`, 2026-12-27). */
  recordLateAskReply(ask_id: string, via: ChannelName, text: string): Promise<void>;
  dismissUnmatchedAskReply(id: string): Promise<void>;
  getAskDeliveryDestinations(group_id: string): Promise<AskDeliveryDestination[]>;
  supportsReminderChannel(channel: ChannelName): boolean;
  /** Host read of durable attempts, for actual-delivery accounting. */
  getAskDelivery(group_id: string): Promise<AskDeliveryGroup | null>;
  getReminderDestinations(): Promise<AskDestinationResolution>;

  /** Boot-time: wire the function a persisted `handler.kind` re-
   *  dispatches to. Each consumer calls this once at boot (I-4). */
  registerAskHandler(kind: AskHandlerKind, handler: AskHandlerFn): void;

  // ── Channel / server surface ────────────────────────────────────

  /** Funnel an authenticated inbound reply (I-9) into the block. The
   *  block is the correlation owner: it dedups (first answer wins,
   *  every later reply a no-op — I-6), records the answer durably,
   *  closes the ask on every channel it was delivered to, and
   *  dispatches `on_answer`. A reply to an unknown / already-answered
   *  ask, or one carrying an option the ask never offered, is a no-op.
   *  Resolves once the reply is processed (a handler failure does not
   *  reject — the answer is durably recorded and the boot sweep
   *  retries dispatch), with what it did: a valid reply to an ask that
   *  had already closed is `closed`, so the surface can say so. */
  submitAnswer(reply: InboundReply, options?: SubmitAnswerOptions): Promise<SubmitAnswerOutcome>;

  /** The server has begun stopping. From now on `submitAnswer` records the
   *  answer and leaves the rest — closing the prompt on every channel, running
   *  its handler — to the boot sweep, which already finishes any ask it finds
   *  `answered`. ⛔ Both wait on outside parties (a channel edit is up to 15 s
   *  each; an approval's handler is the whole resumed run), so applying an
   *  answer during a restart was one more thing a drain step waited on, and the
   *  exit right after would have cut it off anyway (2026-10-26). */
  beginStopping(): void;

  /** D-177 P5a — retire a still-`open` ask WITHOUT an answer and close
   *  its prompt on every delivered channel. A newer ask that takes its
   *  place goes through `replaceAsk` instead. Serialized against
   *  `submitAnswer` for the same `ask_id`: a reply that wins the race is
   *  processed normally and the cancel degrades to a no-op (`'not_open'`),
   *  ⛔ AFTER everything that reply started, a whole run included: never
   *  await it while holding what that run may need. Never throws on state. */
  cancelAsk(ask_id: string, options?: {
    readonly note?: string;
    /** D-410 ruling 23, step 23f — the owner is told why, wherever the ask went, even where its message cannot be
     *  edited: the in-app card says it where the ask was, an email follows in its thread (`ChannelClose.tell`). */
    readonly tell?: true;
  }): Promise<'cancelled' | 'not_open'>;

  /** D-177 N.10 (2026-12-27) — put a newer ask in a still-open one's place. ⛔ EXACTLY ONE OF {ANSWER, REPLACE}
   *  WINS: `take` raises the newer ask while nobody can answer `ask_id`. `true` withdraws the old ask, whose messages
   *  then say `note`; `false`, or a throw, leaves it open as it was. An answer that came first is `'not_open'` AT
   *  ONCE, not after what that answer started: a whole run, which may be waiting for this very caller. */
  replaceAsk(ask_id: string, take: () => Promise<boolean>, options?: {
    readonly note?: string;
  }): Promise<'replaced' | 'kept' | 'not_open'>;

  /** Boot recovery sweep (I-2 / I-4). Re-delivers still-`open` asks and
   *  re-dispatches `answered`-but-unhandled asks. Idempotent. Intended
   *  to run once at server boot, before live inbound traffic. */
  recoverPendingAsks(): Promise<void>;
  /** Minute recovery for managed reminders, without redrawing legacy asks. */
  recoverReminderAsks(): Promise<void>;
  /** One built-in occurrence owner, installed before inbound traffic and boot
   * recovery. Hooks run outside the per-ask lock, so a stale ask can be cancelled. */
  registerReminderReconciler(reconciler: {
    beforeRecovery(): Promise<void>;
    beforeAnswer(ask_id: string): Promise<void>;
    /** D-325 P31 — the item is no longer the household's; see the delivery controller. */
    householdWithheld?(ask: NewPendingAsk): boolean | Promise<boolean>;
  }): void;
  /** D-210 — drop `handled` asks older than `before` (unix-ms on
   *  `created_at`); returns how many went. The retention half of the
   *  store's long-standing "small + bounded" claim, which until now had no
   *  implementation. `handled` only — see `AskStore.pruneHandled` for why
   *  `answered` and `open` are untouchable. */
  pruneHandledAsks(before: number): Promise<number>;

  /** Cheap count of outstanding (`open`) asks — backs the `ui`
   *  "N asks awaiting you" badge (N.9 SHOULD). */
  countOutstandingAsks(): Promise<number>;

  /** Ask-load readout over the trailing handled-ask retention window —
   *  backs the `system.status` `ask_load` field. `raised` counts asks
   *  CREATED in the window (arrival rate λ's numerator); the median is
   *  over answer latencies (`answered_at − created_at`) of answers that
   *  LANDED in the window, whatever their status is now; `load` is the
   *  dimensionless λ×W occupancy `(raised / window_ms) × median`.
   *  Answered-only, so W is right-censored while asks sit open — the
   *  caller renders `pending_asks` beside it. Cancelled asks count
   *  toward `raised` (they arrived) and never toward the median (no
   *  answer). Window = `HANDLED_ASK_RETENTION_MS`, deliberately: the
   *  prune makes any longer window silently incomplete. */
  askLoadStats(): Promise<{
    window_ms: number;
    raised: number;
    answered_sample: number;
    median_answer_ms: number | null;
    load: number | null;
  }>;

  /** D-169 P2 — the currently-open asks, oldest first. Backs the bridge
   *  side panel section #4 (N.5 #4) `notification.pending_asks` rpc: the
   *  block owns its ask store, so this read is exposed here rather than
   *  leaking the store to the composing server (symmetric with
   *  `countOutstandingAsks`). Slice 2 renders the result read-only;
   *  Slice 3 wires the interactive approval card + `submitAnswer`. */
  listOpenAsks(): Promise<PendingAsk[]>;

  /** Boot/reconciliation read: asks whose durable workflow has not finished.
   * Includes both user-actionable `open` rows and `answered` rows whose handler
   * still must complete. This is deliberately separate from `listOpenAsks` so
   * owner surfaces never render an already-made decision as actionable. */
  listUnresolvedAsks(): Promise<PendingAsk[]>;

  /** D-157 N.8 — one ask row by id, or `null` when unknown. Backs the
   *  stale-checkpoint retention sweep's never-drop-a-decision check
   *  (an `answered` ask is deferred to its dispatch, not expired).
   *  Same store-read-stays-behind-the-block posture as `listOpenAsks`. */
  getAsk(ask_id: string): Promise<PendingAsk | null>;

  // ── Settings surface (A.6 / I-7) ────────────────────────────────

  /** The per-pair notification-settings record. `ui` is always `true`;
   *  the remote channels reflect the user's toggles. The same record
   *  `ask` / `notify` read internally to compute the fan-out set. */
  getNotificationSettings(): Promise<NotificationSettings>;

  /** The Settings → Notifications render model — one toggle row per
   *  channel (`ui` first), each carrying its enabled state, whether it
   *  is togglable (`ui` is not), the capability badge each row carries
   *  (D-163 N.6), and the readiness state the togglable rows gate on
   *  (D-163 N.5). */
  describeNotificationChannels(): Promise<readonly ChannelToggleView[]>;

  /** R31 — patch one channel's two-axis mode for Settings → Approval &
   *  notifications. `ui` is fixed-on (`ui_fixed`); an approval patch on a
   *  notify-only channel is refused (`approval_unsupported`); enabling an
   *  axis whose readiness backing is absent is refused (D-163 N.5 —
   *  `not_ready`) so the surface can route to the install / connect CTA.
   *  Disabling is never readiness-gated. */
  setNotificationChannelMode(
    channel: ChannelName,
    patch: Partial<ChannelModeSettings>,
  ): Promise<SetChannelResult>;

  /** Set or clear the anti-phishing verification phrase (A.6 — rendered
   *  on the `ask` landing page). A non-empty string sets it; `null` or
   *  an empty / whitespace-only string clears it. An over-length phrase
   *  is refused (`too_long`) so the Settings surface can cap the input.
   *  The block is the single front door for its settings (I-7). */
  setNotificationVerificationPhrase(
    phrase: string | null,
  ): Promise<SetVerificationPhraseResult>;

  /** D-169 P1 — render model for the per-bridge sub-row group in
   *  Settings → Notifications. One `BridgeRowView` per paired bridge in
   *  pair-time order. Returns `[]` when no bridges are paired or the
   *  `bridgeRosterProbe` is absent. */
  describeNotificationBridges(): Promise<readonly BridgeRowView[]>;

  /** D-169 P1 — toggle one mode flag on one paired bridge. An unknown
   *  bridge id returns `bridge_unknown` so the Settings UI re-fetches.
   *  Disabling never fails; enabling is not readiness-gated (the
   *  bridge's existence in the roster is the readiness check). The
   *  `patch` shape lets the caller toggle notification, approval, or
   *  both in one call; absent fields preserve their prior value. */
  setNotificationBridgeMode(
    bridge_id: string,
    patch: Partial<BridgeModeSettings>,
  ): Promise<SetBridgeModeResult>;
}

/** Create a notification block. */
export const createNotificationBlock = (
  deps: NotificationBlockDeps,
): NotificationBlock => {
  const now = deps.now ?? Date.now;
  const mint = deps.mintAskId ?? defaultMintAskId;
  const registry = deps.registry ?? createHandlerRegistry();
  const store = deps.askStore;
  const allChannels = deps.channels;
  // The `ui` channel is always-on (N.4). A block wired without a `ui`
  // adapter has no always-available delivery surface — and every `ask`
  // / `notify` would silently skip it: the settings record keeps `ui`
  // enabled, but `resolveChannels` can only return adapters it was
  // handed. Fail loudly at construction rather than degrade silently.
  if (!allChannels.some((channel) => channel.name === 'ui')) {
    throw new Error(
      'createNotificationBlock: the always-on `ui` channel (N.4) must '
        + 'be present in `channels`',
    );
  }
  // D-192 — ROLES and CAPABILITY are orthogonal, but not unconstrained. This is the
  // ONE rule that ties them, and it is checked here because this is the only place
  // both facts are in scope: the declared role (`CHANNEL_ROLES`) and the adapter's
  // actual rendering capability (`channel.capability`).
  //
  //   A `notify-only` channel MUST declare `approval: false`.
  //   You cannot approve where you cannot render.
  //
  // Without it, an ask would be fanned out to a channel structurally unable to carry
  // it — accepted, counted as delivered, and never actually answerable. Green, and
  // mute. Fail at construction instead: the two are declared in different files, so
  // nothing else would catch them disagreeing.
  const contradictory = allChannels.filter(
    (channel) =>
      channel.capability === 'notify-only' && CHANNEL_ROLES[channel.name].approval,
  );
  if (contradictory.length > 0) {
    throw new Error(
      'createNotificationBlock: channel(s) declare `approval: true` in CHANNEL_ROLES '
        + `but render as 'notify-only': ${contradictory.map((c) => c.name).join(', ')}. `
        + 'An ask fanned out there could never be answered.',
    );
  }
  const serializer = createAskSerializer();
  /** Who waits to take an open ask's place (`replaceAsk`), told the moment its answer is recorded. */
  const wantingPlace = new Map<string, Set<() => void>>();
  const recordAnswerAudit = async (ask: PendingAsk): Promise<void> => {
    const answer = ask.answer;
    if (!deps.recordAnswerAudit || !answer || !ask.answered_via) return;
    try {
      await deps.recordAnswerAudit({
        ask_id: ask.ask_id,
        ...(ask.delivery_group_id ? { reminder: true } : {}),
        handler_kind: ask.handler_kind, handler_payload: ask.handler_payload,
        option: answer.option, option_label: selectAskOption(ask, answer.option)?.label ?? answer.option,
        ...(ask.message.title !== undefined ? { title: ask.message.title } : {}),
        answered_at: answer.answered_at, answered_via: ask.answered_via,
        ...(answer.prepared !== undefined ? { prepared: JSON.parse(JSON.stringify(answer.prepared)) as Record<string, unknown> } : {}),
      });
    } catch { /* The decision is durable; the host audit projection is best-effort. */ }
  };

  /** Set by `beginStopping()`: answers are recorded, the boot sweep applies them. */
  let stopping = false;
  const deliveries = deps.deliveryStore ? createAskDeliveryController({ store: deps.deliveryStore,
    asks: store, channels: allChannels, now, mint, canDeliver: deps.isVaultUnlocked,
    ...(deps.authorizeReminderOrigin ? { authorizeOrigin: deps.authorizeReminderOrigin } : {}),
    // Installed later by the occurrence owner (`registerReminderReconciler`).
    householdWithheld: ask => reminderReconciler?.householdWithheld?.(ask) ?? false,
    canSend: () => deps.shouldHoldReminder?.() !== true }) : undefined;
  const settings = createNotificationSettings({
    store: deps.settingsStore,
    ...(deps.readinessProbe ? { readinessProbe: deps.readinessProbe } : {}),
    ...(deps.bridgeRosterProbe ? { bridgeRosterProbe: deps.bridgeRosterProbe } : {}),
    ...(deps.connectionRosterProbe ? { connectionRosterProbe: deps.connectionRosterProbe } : {}),
    ...(deps.plainConnectionProbe ? { plainConnectionProbe: deps.plainConnectionProbe } : {}),
  });

  // ── D-169 P2 Slice 4 — per-bridge bridge fan-out ─────────────────
  // The block holds ONE `'bridge'` Channel adapter (D-163 N.4) but the
  // user pairs N bridges, each with independent
  // `BridgeModeSettings { notification, approval }` (D-169 P1). When a
  // `bridgeRosterProbe` is wired AND at least one bridge is paired, the
  // single bridge adapter is dispatched PER paired bridge per its modes
  // (N.6 / I-10), consulted at every ask/notify raise so a toggle takes
  // effect on the next dispatch (TR-12). The legacy channel-level
  // `enabled['bridge']` only governs the bridge when zero bridges are
  // paired (where it is moot — no surface to deliver to).
  //
  // NOTE (the inert-pending-transport reality): in production the bridge
  // channel's `bridgeSink` is a no-op (wire-notification-block.ts) — the
  // actual delivery to paired bridges is the D-121 broadcast bus emitted
  // by the `ui` channel (untargeted fan-out to every subscribed client),
  // and per-bridge approval-mode gating is enforced CLIENT-SIDE on each
  // bridge (D-169 Slice 4 side-panel gate). This server-side per-bridge
  // dispatch is the spec § A.6 routing decision: observable in a
  // recorded-channel unit test, inert at the production bridge adapter
  // until a future slice wires a bridge-targeted sink.
  const bridgeChannel = allChannels.find((channel) => channel.name === 'bridge');
  const hasBridgeRoster = deps.bridgeRosterProbe !== undefined;

  /** D-163 N.3 — resolve enabled channels for `ask` fan-out, split by
   *  capability:
   *    - `deliver`        — capability ≠ `'notify-only'`: receives
   *                         `deliverAsk` (rendered inline or via
   *                         landing-page link).
   *    - `passiveNotify`  — capability === `'notify-only'`: filtered out
   *                         of the ask delivery set (no inbound-reply
   *                         path) and instead receives a passive
   *                         `deliverNotify` carrying the webclient ask
   *                         URL so the user knows approval is pending.
   *
   *  A settings-enabled channel with no wired adapter is simply absent
   *  from both results — so a partially-wired block stays correct
   *  whatever the record says.
   *
   *  The `ChannelSelector` is accepted for D-158 N.2 surface stability
   *  (D-157 keys on it) but does not yet discriminate — per-intent
   *  routing is a v1.x refinement (D-158 O-4); v1.0 ships flat
   *  per-channel on/off. */
  const resolveAskChannels = async (
    _selector?: ChannelSelector,
  ): Promise<{
    deliver: Channel[];
    passiveNotify: Channel[];
    /** D-169 Slice 4 — count of paired bridges whose approval mode is ON
     *  → the single bridge adapter receives `deliverAsk` once per such
     *  bridge (the per-bridge ask fan-out, I-10). */
    bridgeAsk: number;
    /** D-169 Slice 4 — count of paired bridges with approval OFF but
     *  notification ON → the bridge adapter receives a passive
     *  `deliverNotify` once per such bridge (D-163 I-3). */
    bridgePassiveNotify: number;
  }> => {
    const enabled = await settings.get();
    // D-169 Slice 4 — per-ask roster lookup (TR-12). Only when a roster
    // probe is wired AND at least one bridge is paired does the per-bridge
    // split own the bridge adapter; otherwise the bridge routes through
    // the legacy channel-level loop below (preserves pre-D-169-P2
    // behavior + the many harnesses that wire no roster probe).
    const bridgeRows = hasBridgeRoster ? await settings.describeBridges() : [];
    const usePerBridge = bridgeRows.length > 0;
    const deliver: Channel[] = [];
    const passiveNotify: Channel[] = [];
    for (const channel of allChannels) {
      // The bridge adapter is dispatched per-bridge below when the
      // per-bridge split is active — skip it here so it is not ALSO
      // routed by the channel-level capability split (double-delivery).
      if (usePerBridge && channel.name === 'bridge') continue;
      // R31 — split by capability, gating each on the RIGHT axis. A
      // channel that can carry an ask AND whose APPROVAL axis is on
      // receives the ask; anything else falls back to a passive notify
      // (that an approval is pending) IFF its NOTIFICATION axis is on.
      // (The pre-R31 single `enabled[name]` flag gated both — a
      // dynamic-index truthiness read that would SILENTLY pass every
      // channel now that the value is a two-axis object.)
      //
      // ⛔ THE FALLBACK IS AN `else`, NOT A SECOND `if` — exactly one
      // message per channel per ask. On a chat transport the ask and the
      // notice would land in the SAME conversation, so sending both is a
      // duplicate the owner reads as a bug. `ui` and `bridge` still both
      // fire, and that is not the same thing: an in-app card and an OS
      // notification are different places to look.
      //
      // ⚠ AND THE FALLBACK IS NOT ONLY FOR notify-only CHANNELS. It used
      // to be (`if (capability === 'notify-only')` first), which left an
      // ask-CAPABLE channel whose owner had turned APPROVAL OFF and
      // NOTIFICATION ON receiving **nothing at all** — measured, not
      // inferred: telegram in `{notification: true, approval: false}` got
      // `ask=0 notify=0` while the bridge in the equivalent state got its
      // ping. That is I-3's own named failure ("a silent ask on a user
      // surface = lost approval") reached through the SETTINGS door
      // instead of the capability door, and the spec only ever reasoned
      // about the capability one. "Don't ask me here" is not "don't tell
      // me anything here".
      if (
        channel.capability !== 'notify-only'
        && channelApprovalEnabled(enabled, channel.name)
      ) {
        deliver.push(channel);
      } else if (channelNotifyEnabled(enabled, channel.name)) {
        passiveNotify.push(channel);
      }
    }
    let bridgeAsk = 0;
    let bridgePassiveNotify = 0;
    if (usePerBridge && bridgeChannel) {
      for (const row of bridgeRows) {
        const disposition = routeBridgeAsk(row.modes);
        if (disposition === 'ask') bridgeAsk += 1;
        else if (disposition === 'passive_notify') bridgePassiveNotify += 1;
        // 'skip' (both modes off) — the bridge is dispatched neither way.
      }
    }
    return { deliver, passiveNotify, bridgeAsk, bridgePassiveNotify };
  };

  /** Resolve enabled channels for `notify` fan-out — every enabled
   *  channel regardless of capability (D-163 N.3). A one-way notification
   *  has no interactive contract to honor. */
  const resolveNotifyChannels = async (
    _selector?: ChannelSelector,
  ): Promise<{
    channels: Channel[];
    /** D-169 Slice 4 — count of paired bridges with notification mode ON
     *  → the bridge adapter receives `deliverNotify` once per such
     *  bridge. */
    bridgeNotify: number;
  }> => {
    const enabled = await settings.get();
    const bridgeRows = hasBridgeRoster ? await settings.describeBridges() : [];
    const usePerBridge = bridgeRows.length > 0;
    // R31 — a one-way notify is gated on the NOTIFICATION axis of each
    // channel (`channelNotifyEnabled` resolves the heterogeneous record:
    // ui always, bridge = the channel-level boolean, remotes = their
    // notification axis). The bridge is excluded here when the per-bridge
    // split owns it below.
    const channels = allChannels.filter(
      (channel) =>
        channelNotifyEnabled(enabled, channel.name)
        && !(usePerBridge && channel.name === 'bridge'),
    );
    let bridgeNotify = 0;
    if (usePerBridge && bridgeChannel) {
      for (const row of bridgeRows) {
        if (routeBridgeNotify(row.modes)) bridgeNotify += 1;
      }
    }
    return { channels, bridgeNotify };
  };

  /** Compose the passive-notify body fired to `'notify-only'` channels
   *  when an `ask` is raised (D-163 N.3 / SHOULD). Carries enough text
   *  for the OS / lock-screen / passive-only surface to convey that an
   *  approval is pending; the actual approval action happens in the
   *  webclient ask URL the SHOULD calls for. The URL itself is woven in
   *  at the `backend/server` wire layer (the block is a leaf and cannot
   *  reach the host-specific webclient URL); v1.0 sets the field
   *  unconditionally so a wired URL renders, and a no-op host leaves
   *  the placeholder visible. */
  const composePassiveAskBody = (
    message: NotificationMessage,
  ): NotificationMessage => ({
    ...(message.title !== undefined ? { title: message.title } : {}),
    text: `${message.text} — approval pending; open Recued to act.`,
  });

  /** The channel adapters an ask was fanned out to — its persisted
   *  `fanout_channels` mapped to live adapter instances. The boot re-
   *  delivery and the close-broadcast both walk THIS set, never the
   *  live settings record: an ask's delivery + close target set is
   *  fixed at `create`, so a settings change after `create` can neither
   *  strand a live prompt on a channel the close-broadcast won't reach,
   *  nor re-deliver to a channel this ask was never part of. A
   *  `fanout_channels` entry with no matching wired adapter is dropped
   *  — harmless: it was never delivered, so there is nothing to re-
   *  deliver or close. */
  const channelsForAsk = (ask: PendingAsk): Channel[] =>
    ask.fanout_channels
      .map((name) => allChannels.find((channel) => channel.name === name))
      .filter((channel): channel is Channel => channel !== undefined);

  /** Strip host-only ask controls before crossing a channel boundary. */
  const channelAskExtras = (extras: AskExtras | undefined, channel: Channel): AskExtras | undefined => {
    const review = channel.name === 'ui' ? extras?.resource_review : undefined;
    // D-410 slice 10, part 3 — a listed ask reaches the app's list alone, which says it is listed.
    const listed = channel.name === 'ui' && extras?.listed_only === true;
    if (extras?.note_prompt === undefined && extras?.body === undefined && !review && !listed) return undefined;
    return {
      ...(extras?.note_prompt !== undefined ? { note_prompt: extras.note_prompt } : {}),
      ...(extras?.body !== undefined ? { body: extras.body } : {}),
      ...(review ? { resource_review: review } : {}),
      ...(listed ? { listed_only: true as const } : {}),
    };
  };

  /** D-210 A.8 slice 3d — append the landing-page URL to an `inline` channel's
   *  ask text.
   *
   *  Why the text and not a structured field: `OutboundPrompt` (the shape every
   *  messenger transport's `sendPrompt` takes) carries no `link_url` — only
   *  `OutboundMessage` does. Adding one would mean touching four transports to
   *  reach the same visible result, and would still leave any future transport
   *  silently link-less until it opted in. Appending to the text reaches every
   *  inline channel the moment it exists, which is the property that matters
   *  for a link whose absence is invisible.
   *
   *  Returns the message UNTOUCHED when there is no builder or the channel
   *  renders its own — never a partially-composed one. */
  const withAnswerLink = (
    channel: Channel,
    ask_id: string,
    message: NotificationMessage,
  ): NotificationMessage => {
    if (deps.askAnswerLink === undefined || channel.capability !== 'inline') return message;
    let url: string | undefined;
    try {
      url = deps.askAnswerLink(ask_id);
    } catch {
      // A link builder that throws must cost the ask its convenience, never its
      // delivery — the buttons still work.
      return message;
    }
    if (url === undefined || url.length === 0) return message;
    return { ...message, text: `${message.text}\n\nOpen to review or edit: ${url}` };
  };

  /** D-410 §15.5 — a messenger: an `inline` channel other than the app, whose card offers the selection itself. */
  const isMessenger = (channel: Channel): boolean => channel.capability === 'inline' && channel.name !== 'ui';

  /** D-410 §15.5 — the line after each text a messenger may show of the message: its own, its plain words
   *  (`forTextChannel`) and its chat words (`forChatChannel`). Added to `text` alone, it would be lost on every ask
   *  with plain words, which is every AI automation's. */
  const withMessengerLine = (message: NotificationMessage, line: string): NotificationMessage => ({
    ...message,
    text: `${message.text}\n\n${line}`,
    ...(message.plain !== undefined ? { plain: { ...message.plain, text: `${message.plain.text}\n\n${line}` } } : {}),
    ...(message.chat !== undefined ? { chat: { ...message.chat, text: `${message.chat.text}\n\n${line}` } } : {}),
  });

  /** D-410 §15.5 (2026-12-17) — the host's line for this ask on a messenger, read once per delivery; nothing when no
   *  target is a messenger. A host that throws costs the ask its line, never its delivery. */
  const messengerLineFor = async (targets: readonly Channel[], ask_id: string): Promise<string | undefined> => {
    if (deps.askMessengerLine === undefined || !targets.some(isMessenger)) return undefined;
    try {
      const line = (await deps.askMessengerLine(ask_id))?.trim();
      return line !== undefined && line !== '' ? line : undefined;
    } catch {
      return undefined;
    }
  };

  /** A notice or an ask as a channel beside the app carries it (`ownerAppAddress`). */
  const besideTheApp = (message: NotificationMessage): NotificationMessage => {
    const { link_url: page, ...rest } = message;
    if (page?.startsWith('#') !== true) return message;
    let base: string | null = null;
    try { base = deps.ownerAppAddress?.() ?? null; } catch { /* the notice goes without its link */ }
    return base === null || base === '' ? rest : { ...rest, link_url: `${base.replace(/\/+$/u, '')}/${page}` };
  };

  /** 2026-12-26 — an ask's answers as a chat app is offered them: with what to ask before one is taken, where a wrong
   *  tap would last. ⛔ From the ask's own words, which say what kind of action it holds, never the ones a channel shows. */
  const offered = (message: NotificationMessage, options: readonly AskOption[]): readonly OfferedOption[] =>
    options.map((option) => {
      const confirm = askConfirmWords({ ...message, options }, option);
      return confirm === undefined ? option : { ...option, confirm };
    });

  /** …and the question itself, asked where the tap came from. With nothing chosen: "Back". */
  const confirmAnswer = async (ask: PendingAsk, via: ChannelName, chosen?: OfferedOption): Promise<SubmitAnswerOutcome> => {
    try {
      const channel = allChannels.find((item) => item.name === via);
      if (channel?.confirmAnswer === undefined) return 'unasked';
      await channel.confirmAnswer(ask.ask_id, offered(ask.message, ask.options), chosen);
      return 'unconfirmed';
    } catch {
      return 'unasked';
    }
  };

  /** Best-effort `ask` fan-out — a single channel's delivery failure
   *  never fails `ask` (TR-10: a transient no-reachable-channel state
   *  must not drop a durable decision). The ask is already persisted
   *  `open` with its `fanout_channels`; an undelivered channel is
   *  re-tried by the boot sweep. */
  const fanOutAsk = async (
    targets: readonly Channel[],
    ask_id: string,
    message: NotificationMessage,
    options: readonly AskOption[],
    /** D-234 § 234.4e/f — carried to every adapter that can use them. Threaded
     *  rather than read off the ask row because this helper also serves the BOOT
     *  RE-DELIVERY path, where the row is the only source. */
    extras?: AskExtras,
    protectedAsk = false,
  ): Promise<void> => {
    // D-410 §15.5 — before the answer link, so the link stays last: a messenger that trims a long ask keeps its
    // tail (`fitText`), and the tail is where the link to answer it is.
    const line = protectedAsk ? undefined : await messengerLineFor(targets, ask_id);
    const beside = besideTheApp(message);
    for (const channel of targets) {
      try {
        const own = channel.name === 'ui' ? message : beside;
        const lined = line !== undefined && isMessenger(channel) ? withMessengerLine(own, line) : own;
        await channel.deliverAsk(
          ask_id,
          protectedAsk ? own : withAnswerLink(channel, ask_id, lined),
          isDeclaredMessengerVendor(channel.name) ? offered(message, options) : options,
          channelAskExtras(extras, channel),
        );
      } catch {
        // best-effort — the ask stays durably `open`; the boot sweep
        // re-delivers when the channel recovers (TR-10).
      }
    }
  };

  /** D-163 N.3 — best-effort passive `notify` fan-out fired to
   *  `'notify-only'` channels alongside an `ask` raise. Same best-effort
   *  contract as `notify`: a passive surface that misses the
   *  notification leaves the ask durably `open` on its inbound channels;
   *  the user can still resolve through any capability-≥-landing-page
   *  channel. Not retried on boot — these channels are not in
   *  `fanout_channels`, by D-163 N.3 design. */
  const firePassiveNotify = async (
    targets: readonly Channel[],
    message: NotificationMessage,
  ): Promise<void> => {
    for (const channel of targets) {
      try {
        await channel.deliverNotify(message);
      } catch {
        // best-effort — `notify` collects no reply and never throws.
      }
    }
  };

  /** Close the ask prompt on every channel it was delivered to. The
   *  `ui` channel is multi-surface — D-121 fans one ask out to every
   *  paired client — so the channel a reply arrived on still has
   *  sibling surfaces with a live prompt to resolve. `closeAsk` is
   *  idempotent per channel, so closing every delivered channel
   *  (including the one the answer came in on) is correct and is what
   *  resolves the card on the user's other devices (I-6). */
  /** D-343 (the owner's day audit, 2026-11-15) — what an answered prompt says beneath what it asked, so
   *  a message whose buttons are gone still says how it was answered ("Approved."), as one replaced
   *  says "Replaced by a newer version.". Nothing for an ask with no recorded answer. */
  const answeredNote = (ask: PendingAsk): string | undefined => {
    const option = ask.answer?.option;
    if (option === undefined) return undefined;
    const label = (selectAskOption(ask, option)?.label ?? option).trim();
    if (/^(?:approve|yes)$/iu.test(label)) return 'Approved.';
    if (/^(?:deny|no)$/iu.test(label)) return 'Denied.';
    if (/^allow in this chat$/iu.test(label)) return 'Allowed in this chat.';
    return label === '' ? undefined : `Answered: ${label}.`;
  };
  const closeOnAllChannels = async (ask: PendingAsk, note?: string, close?: ChannelClose): Promise<void> => {
    if (ask.delivery_group_id) {
      if (!deliveries) throw new Error('Reminder delivery store is unavailable');
      await deliveries.withdraw(ask);
      return;
    }
    for (const channel of channelsForAsk(ask)) {
      try {
        await channel.closeAsk(ask.ask_id, note, close);
      } catch {
        // best-effort — a stale prompt on an unreachable channel is
        // tolerable; the answer is already durably recorded.
      }
    }
  };

  /** The asks whose late answer was told so (`recordLateAskReply`). */
  const toldClosed = new Set<string>();
  let reminderReconciler: Parameters<NotificationBlock['registerReminderReconciler']>[0] | undefined;
  const recoverAnswered = async (which: 'managed' | 'legacy'): Promise<void> => {
    for (const ask of await store.listByStatus('answered')) {
      if ((which === 'managed') !== Boolean(ask.delivery_group_id)) continue;
      await serializer.run(ask.ask_id, async () => {
        const current = await store.get(ask.ask_id);
        if (!current || current.status !== 'answered' || !current.answer || isProtectedAskKind(current.handler_kind)) return;
        if (current.answer.prepared !== undefined) await recordAnswerAudit(current);
        await closeOnAllChannels(current, answeredNote(current));
        try { await dispatchAnswer({ registry, store, ask: current }); }
        catch { /* Durable answer remains available for the next recovery. */ }
      });
    }
  };
  const deliverNotify = async (message: NotificationMessage, channels?: ChannelSelector, extras?: PersistedNotifyExtras): Promise<{ attempted: number; accepted: number }> => {
    let attempted = 0, accepted = 0;
    const beside = besideTheApp(message);
    const { channels: targets, bridgeNotify } =
      await resolveNotifyChannels(channels);
    for (const channel of targets) {
      attempted++;
      try {
        if (channel.name === 'ui' && extras) await channel.deliverNotify(message, extras);
        else await channel.deliverNotify(channel.name === 'ui' ? message : beside);
        accepted++;
      } catch {
        // best-effort — `notify` collects no reply and never throws.
      }
    }
    // D-169 Slice 4 — per-bridge notify fan-out: one `deliverNotify`
    // per notification-mode-ON paired bridge over the single bridge
    // adapter (see the block-top note on the inert-pending-transport
    // bridge sink — the production delivery is the D-121 bus).
    if (bridgeChannel) {
      for (let i = 0; i < bridgeNotify; i += 1) {
        attempted++;
        try {
          await bridgeChannel.deliverNotify(beside);
          accepted++;
        } catch {
          // best-effort — same contract as the channel loop above.
        }
      }
    }
    return { attempted, accepted };
  };

  const block: NotificationBlock = {
    registerReminderReconciler(reconciler) {
      if (reminderReconciler) throw new Error('The reminder reconciler is already installed');
      reminderReconciler = reconciler;
    },
    async recoverReminderAsks() {
      await reminderReconciler?.beforeRecovery();
      await recoverAnswered('managed');
      await reminderReconciler?.beforeRecovery();
      await deliveries?.recover();
    },
    async askBundle(input) {
      if (!deliveries) throw new Error('Reminder delivery store is unavailable');
      return deliveries.create(input);
    },
    async prepareAskBundle(input) {
      if (!deliveries) throw new Error('Reminder delivery store is unavailable');
      return deliveries.create(input, false);
    },
    async releaseAskBundle(group_id) {
      if (!deliveries) throw new Error('Reminder delivery store is unavailable');
      await deliveries.release(group_id);
    },
    async restoreAskDeliveries() { await deliveries?.restore(); },
    beginStopping() { stopping = true; },
    async parseAskBundleReply(group_id, text, via, options) {
      return await deliveries?.parseTextReply(group_id, text, via, options) ?? null;
    },
    async listUnmatchedAskReplies() { return await deliveries?.unmatched() ?? []; },
    async recordLateAskReply(ask_id, via, text) {
      const ask = await store.get(ask_id);
      if (ask !== null && !ask.delivery_group_id && closedUnanswered(ask) && !toldClosed.has(ask_id)) {
        toldClosed.add(ask_id);
        await allChannels.find((channel) => channel.name === via)?.tellClosedUnanswered?.(ask);
      }
      if (!ask?.delivery_group_id || !deliveries) return;
      await deliveries.recordUnmatched(ask.delivery_group_id, via, `${ask.message.title ?? ask.message.text}: ${text.trim()}`, 'already_closed');
    },
    async dismissUnmatchedAskReply(id) { await deps.deliveryStore?.dismissUnmatched(id, now()); },
    async getAskDeliveryDestinations(group_id) { return (await deps.deliveryStore?.get(group_id))?.destinations ?? []; },
    bindBridgeReminders(port) {
      const bridge = bridgeChannel as import('./channels/bridge.js').BridgeChannel | undefined;
      bridge?.bindReminderPort?.({ ...port, deliver: async envelope => {
        const current = await settings.get();
        if (!envelope.destination.connection_name || current.bridges?.[envelope.destination.connection_name]?.notification === false)
          return { outcome: 'not_delivered', error: 'Notifications are off for this bridge' };
        return port.deliver(envelope);
      } });
    },
    supportsReminderChannel(channel) { return allChannels.some(item => item.name === channel && (item.name === 'ui' || !!item.deliverAskDelivery)); },
    async getAskDelivery(group_id) { return await deps.deliveryStore?.get(group_id) ?? null; },
    async getReminderDestinations() {
      const current = await settings.get();
      const base = deps.resolveReminderDestinations ? await deps.resolveReminderDestinations(current)
        : { destinations: [{ id: 'owner:ui', channel: 'ui' as const }], issues: [] };
      const bridge = bridgeChannel as import('./channels/bridge.js').BridgeChannel | undefined;
      const extra = await bridge?.reminderDestinations?.(current) ?? [];
      return { ...base, destinations: [...base.destinations, ...extra] };
    },
    /** ⛔⛔⛔ `notify` HAS NO QUIET-HOURS GATE, AND THAT IS LOAD-BEARING BY
     *  OMISSION — DO NOT "FIX" IT BY ADDING ONE.
     *
     *  Quiet hours lives in the `ask` path below, never here. The consequence
     *  nobody wrote down: D-268's unattended-failure notice — the message that
     *  says an automation STOPPED — reaches the owner through `notify`
     *  (`backend/server/src/automation-failure-reporter.ts`), so it bypasses
     *  silence today. It does so BY OMISSION, not by rule, which means the
     *  first person who wires quiet hours through `notify` for consistency will
     *  silently mask stopped automations and nothing will fail.
     *
     *  ⚠ `QUIET_HOURS_APPLIES_TO` INCLUDES `'notification'`, so the DECLARATION
     *  reads as though this path is already covered. It is not; suppression is
     *  applied at the reminder sweep. A round-17 territory reported the disarm
     *  notice as HELD by quiet hours on exactly that reading — from the closed
     *  list rather than the call path — and a cross-check of `notify` found no
     *  gate at all. The declaration and the behaviour disagree; the behaviour is
     *  what ships.
     *
     *  ⇒ If a quiet-hours gate is ever wanted here, the disarm/stop class must
     *  be exempted FIRST and explicitly. A silence window that can swallow the
     *  one message proving the automation is dead is the correction destroying
     *  the detector. */
    async notify(message, channels, extras) { await deliverNotify(message, channels, extras); },
    notifyWithResult: deliverNotify,

    async ask(asked, options, handler, channels, extras) {
      const message = withHiddenSaid(asked);
      if (extras?.body !== undefined) extras = { ...extras, body: withUnseenSaid(extras.body) };
      if (extras?.resource_review !== undefined && (!isResourceReview(extras.resource_review)
        || new TextEncoder().encode(JSON.stringify(extras.resource_review)).length > 64 * 1024)) {
        throw new Error('NotificationBlock.ask: invalid or oversized resource review');
      }
      const resourceReview = extras?.resource_review ? structuredClone(extras.resource_review) : undefined;
      if (resourceReview) extras = { ...extras, resource_review: resourceReview };
      const reservedAskId = extras?.reserved_ask_id;
      if (reservedAskId !== undefined && reservedAskId.length === 0) {
        throw new Error('NotificationBlock.ask: reserved_ask_id must be non-empty');
      }
      const ask_id = reservedAskId ?? mint();
      return serializer.run(ask_id, async () => {
        const protectedAuthority = await requireProtectedAskCreation(block, handler, ask_id);
        const eligibleChannels = (channels: readonly Channel[]) => protectedAuthority
          ? channels.filter(channel => protectedAuthority.canDeliverTo(channel)) : channels;
        const existing = await store.get(ask_id);
        if (existing !== null) {
          const same = reservedAskId !== undefined
            && existing.message.title === message.title
            && existing.message.text === message.text
            && existing.message.link_url === message.link_url
            && existing.handler_kind === handler.kind
            && JSON.stringify(existing.handler_payload)
              === JSON.stringify(handler.payload)
            && JSON.stringify(existing.options) === JSON.stringify(options)
            && existing.note_prompt === extras?.note_prompt
            && JSON.stringify(existing.resource_review) === JSON.stringify(resourceReview)
            && existing.body === (
              extras?.body !== undefined && extras.body !== ''
                ? extras.body.slice(0, ASK_BODY_MAX)
                : undefined
            )
            && (existing.listed_only === true) === (extras?.listed_only === true);
          if (!same) {
            throw new Error(
              `NotificationBlock.ask: ask_id "${ask_id}" is already stored for a different ask`,
            );
          }
          await extras?.on_persisted?.(ask_id);
          // The hook may have failed after `store.create` but before original
          // delivery. Once an exact reserved-id replay repairs the host anchor,
          // retry the persisted target set. Channels reconcile by ask_id.
          if (extras?.on_persisted !== undefined && existing.status === 'open') {
            await fanOutAsk(
              eligibleChannels(channelsForAsk(existing)),
              existing.ask_id,
              existing.message,
              existing.options,
              extras,
              isProtectedAskKind(handler.kind),
            );
          }
          return { ask_id };
        }
        const resolved = await resolveAskChannels(channels);
        // D-410 slice 10, part 3 — a listed ask goes to the app's list alone (`AskExtras.listed_only`): no messenger, no
        // passive notice and no Bridge below, whatever the owner's settings; its one channel is what closes it.
        const listed = extras?.listed_only === true;
        const deliver = eligibleChannels(listed ? allChannels.filter((channel) => channel.name === 'ui') : resolved.deliver);
        // ⛔ THE PASSIVE NOTICE IS AUTHORITY-GATED TOO, AND IT WAS NOT.
        // `composePassiveAskBody` carries the ask's own TITLE AND TEXT, so
        // an unfiltered `passiveNotify` puts a protected review's content
        // on channels its authority named as ineligible — a D-261
        // preapproval says `canDeliverTo: ui` and the body still landed on
        // the bridge. That hole predates the settings-door fix; the fix
        // WIDENED it from "the bridge" to "every ask-capable channel whose
        // approval axis is off", which is what made it visible.
        //
        // 🔑 `canDeliverTo` restricts DELIVERY OF THIS ASK, not answering.
        // A module that wants awareness elsewhere while the answer stays
        // in one place has to say so; inferring that permission from
        // "it is only a notice" is the authority deciding itself.
        const passiveNotify = listed ? [] : eligibleChannels(resolved.passiveNotify);
        const bridgeIneligible = protectedAuthority !== undefined
          && bridgeChannel !== undefined
          && !protectedAuthority.canDeliverTo(bridgeChannel);
        const bridgePassiveNotify = bridgeIneligible || listed ? 0 : resolved.bridgePassiveNotify;
        const bridgeAsk = bridgeIneligible || listed ? 0 : resolved.bridgeAsk;
        const fresh: NewPendingAsk = {
          ask_id,
          message,
          options: [...options],
          handler_kind: handler.kind,
          handler_payload: handler.payload,
        // D-234 § 234.4e — persisted WITH the ask, so the answer path can tell an
        // invited note from an uninvited one long after the raise site is gone.
        // Deriving it later from the handler kind would make the rule "some kinds
        // take notes", which is exactly the coupling the per-ask flag avoids.
          ...(extras?.note_prompt !== undefined
            ? { note_prompt: extras.note_prompt }
            : {}),
          ...(resourceReview ? { resource_review: resourceReview } : {}),
          ...(listed ? { listed_only: true as const } : {}),
        // D-234 § 234.4f — TRUNCATED at entry, not refused: the far side wrote
        // it, and a reviewer who can read four pages of five is better served
        // than one who gets an error where the draft should be.
          ...(extras?.body !== undefined && extras.body !== ''
            ? { body: extras.body.slice(0, ASK_BODY_MAX) }
            : {}),
        // The resolved fan-out target set, persisted with the ask
        // BEFORE any delivery: the close-broadcast set is then correct
        // the instant a card can be visible, with no post-delivery
        // read-modify-write to race a fast inbound reply.
        //
        // D-163 N.3 — `passiveNotify` channels are NOT in the fanout
        // set: the close-broadcast must never target them, and the boot
        // re-delivery sweep must never re-route an ask through
        // `deliverAsk` on them.
        //
        // ⚠ THE REASON IS "WE NEVER SENT IT THE ASK", NOT "IT CANNOT
        // REPLY". That set used to hold only `'notify-only'` channels, for
        // which the two readings coincide. It now also holds ask-CAPABLE
        // channels whose owner turned APPROVAL off — those CAN reply, and
        // must still be excluded, because there is no card on that surface
        // to close. Deriving the set from `deliver` rather than from
        // capability is what keeps that true without a second rule.
          fanout_channels: deliver.map((c) => c.name),
          created_at: now(),
        };
      // Persist BEFORE any delivery — the ask is durable the instant
      // `ask` can fail (D-158 I-2). A store failure rejects `ask`; a
      // delivery failure (handled inside `fanOutAsk` /
      // `firePassiveNotify`) does not.
        await store.create(fresh);
        await extras?.on_persisted?.(ask_id);
        // ⛔⛔ D-269 step 5 — QUIET HOURS HOLDS THE DELIVERY, NEVER THE ASK. The
        // row above is already persisted `open` with its `fanout_channels`, so a
        // held ask is indistinguishable from one whose channel was briefly
        // unreachable — TR-10, the case `recoverPendingAsks` already
        // re-delivers. **Quiet hours on an approval is TR-10 with a clock**, and
        // that is why this needs no queue: skipping the fan-out IS the hold.
        //
        // ⚠ The predicate owns the expiry rule: an ask whose work expires inside
        // the window answers false and is delivered anyway, because holding it
        // would be a deletion wearing a deferral's clothes.
        // D-410 slice 10, part 3 — a listed ask wakes nobody: there is nothing of it to hold.
        const held = !listed && (deps.shouldHoldAsk?.(extras?.expires_at) ?? false);
        if (!held) {
          await fanOutAsk(deliver, ask_id, message, options, extras, isProtectedAskKind(handler.kind));
        }
      // D-163 N.3 / I-3 — passive notify to every channel that did not
      // get the ask but is enabled for notifications, so the owner learns
      // an approval is pending on those surfaces (an OS ping via Bridge;
      // a line in the chat for a transport they read but do not answer
      // on). Best-effort per channel; a failure leaves the ask durably
      // `open` for normal answer paths.
        // ⛔⛔ THE PASSIVE PING IS HELD TOO, OR THE HOLD DOES NOTHING. This is an
        // OS notification via the Bridge and a line in the chat — exactly the
        // interruption quiet hours exists to stop. Holding only the ask fan-out
        // above would silence the answerable prompt and still wake the owner.
        //
        // ⚠ AND IT IS DROPPED, NOT DEFERRED, WHICH IS CORRECT HERE. Passive
        // notify is not in `fanout_channels`, so `recoverPendingAsks` never
        // replays it — and it should not: it is a POINTER to durable state ("an
        // approval is pending"), and the ask itself is re-delivered at release
        // and listed in `pending_asks` throughout. `durable-outbox`'s test —
        // *"would the receiver be unable to RECONSTRUCT it"* — says a pointer
        // needs no durability.
        const passiveBody = composePassiveAskBody(message);
        if (!held) await firePassiveNotify(passiveNotify, passiveBody);
      // D-169 Slice 4 — per-bridge bridge fan-out over the single bridge
      // adapter: one `deliverAsk` per approval-mode-ON paired bridge, one
      // passive `deliverNotify` per notification-only bridge (both-off
      // bridges skipped — TR-8). Inert at the production sink (no-op),
      // observable in a recorded-channel unit test; the real bridge
      // surface converges via the `ui` channel's D-121 bus emit + the
      // side-panel approval-mode gate (Slice 4 client side). The bridge is
      // deliberately NOT in `fanout_channels` (above) — its close + boot
      // re-delivery ride the `ui`/bus path, and its adapter `closeAsk` /
      // re-`deliverAsk` are no-ops.
        if (bridgeChannel && !held) {
          for (let i = 0; i < bridgeAsk; i += 1) {
            try {
              await bridgeChannel.deliverAsk(
                ask_id,
                besideTheApp(message),
                options,
                channelAskExtras(extras, bridgeChannel),
              );
            } catch {
              // best-effort — the ask stays durably `open` on its inbound
              // channels; the bridge surface converges via the bus.
            }
          }
          for (let i = 0; i < bridgePassiveNotify; i += 1) {
            try {
              await bridgeChannel.deliverNotify(passiveBody);
            } catch {
              // best-effort — passive awareness only.
            }
          }
        }
        // Resolve with the ask_id — before any answer, never an awaited
        // answer (I-3).
        return { ask_id };
      });
    },

    registerAskHandler(kind, handler) {
      if (isProtectedAskKind(kind)) throw new RpcError('preapproval_invalid_proof', 'A protected review has no generic answer handler.', 403);
      registry.register(kind, handler);
    },

    async cancelAsk(ask_id, options) {
      // Serialize with `submitAnswer` for this ask_id — the load → state
      // check → terminal write cannot interleave with an inbound reply,
      // so exactly one of {answer, cancel} wins and the loser observes
      // the terminal state.
      let outcome: 'cancelled' | 'not_open' = 'not_open';
      await serializer.run(ask_id, async () => {
        const ask = await store.get(ask_id);
        if (ask === null || ask.status !== 'open') return;
        if (isProtectedAskKind(ask.handler_kind)) throw new RpcError('preapproval_invalid_proof', 'Cancel the pre-approval action through its owner control.', 403);
        outcome = await store.cancel(ask_id);
        if (outcome === 'cancelled') {
          // Resolve the now-stale prompt on every delivered surface —
          // same close-broadcast the answered path runs (idempotent per
          // channel; best-effort inside `closeOnAllChannels`).
          await closeOnAllChannels(ask, options?.note,
            { unanswered: true, ...(options?.tell === true ? { tell: true, message: ask.message } : {}) });
        }
      });
      return outcome;
    },

    async replaceAsk(ask_id, take, options) {
      let tell!: () => void;
      const answered = new Promise<'not_open'>((resolve) => { tell = () => resolve('not_open'); });
      const waiting = wantingPlace.get(ask_id) ?? new Set();
      // Before the first look at it, so that no answer falls between the two.
      wantingPlace.set(ask_id, waiting.add(tell));
      try {
        if ((await store.get(ask_id))?.status !== 'open') return 'not_open';
        return await Promise.race([answered, serializer.run(ask_id, async (): Promise<'replaced' | 'kept' | 'not_open'> => {
          const ask = await store.get(ask_id);
          if (ask === null || ask.status !== 'open') return 'not_open';
          if (isProtectedAskKind(ask.handler_kind)) throw new RpcError('preapproval_invalid_proof', 'Replace the pre-approval action through its owner control.', 403);
          if (!await take()) return 'kept';
          await store.cancel(ask_id, { replaced: true });
          await closeOnAllChannels(ask, options?.note, { unanswered: true });
          return 'replaced';
        })]);
      } finally {
        waiting.delete(tell);
        if (waiting.size === 0) wantingPlace.delete(ask_id);
      }
    },

    async submitAnswer(reply, options) {
      const candidate = await store.get(reply.ask_id);
      if (candidate?.delivery_group_id) await reminderReconciler?.beforeAnswer(reply.ask_id);
      // Serialize every reply for this ask_id — the load → dedup-check
      // → `open → answered` write cannot interleave, so a concurrent
      // second reply observes `answered` and is a no-op (I-6 dedup).
      return await serializer.run(reply.ask_id, async (): Promise<SubmitAnswerOutcome> => {
        const ask = await store.get(reply.ask_id);
        // Unknown ask, or one already past `open` — first answer won;
        // every later reply is a no-op (I-6).
        if (ask === null) return 'ignored';
        if (ask.delivery_group_id && (!deliveries || !await deliveries.accepts(ask, reply))) return 'ignored';
        // Only after the origin check: a stranger learns nothing about the ask.
        if (ask.status !== 'open') return selectAskOption(ask, reply.option) === undefined ? 'ignored' : 'closed';
        if (isProtectedAskKind(ask.handler_kind)) throw new RpcError('preapproval_invalid_proof', 'Complete this review through its verified owner decision.', 403);
        if (reply.press === 'back') return confirmAnswer(ask, reply.via);
        // A reply carrying an option the ask never offered is not a
        // valid answer.
        if (selectAskOption(ask, reply.option) === undefined) return 'ignored';
        // D-188 — an answer the owner's pause holds back is refused before anything is
        // recorded, so the ask stays open and is answered after Resume (`refuseAnswer`).
        const refusal = await deps.refuseAnswer?.(ask, reply.option);
        if (refusal !== undefined) throw new RpcError(refusal.code, refusal.message, 409);

        // D-234 § 234.4e — THE NOTE, admitted only if this ask invited one.
        //
        // ⛔ AN UNINVITED NOTE IS DROPPED, NOT REFUSED. The option is the
        // decision and it is already valid; rejecting a recorded decision over an
        // extra field is TR-4's forbidden failure. Dropping also means a surface
        // that always sends a note cannot write prose onto asks that never asked
        // for any.
        const trimmedNote = typeof reply.note === 'string' ? reply.note.trim() : '';
        const invited = ask.note_prompt !== undefined;
        const note = invited && trimmedNote !== ''
          ? trimmedNote.slice(0, ASK_NOTE_MAX)
          : undefined;
        // ⚠ REQUIRED MEANS THE REPLY IS INVALID WITHOUT ONE — the same no-op the
        // block gives an option it never offered, and for the same reason: a
        // half-answer must not become the durable, once-only recorded answer.
        // The surface is expected to enforce this before sending; this is the
        // backstop for one that does not.
        if (ask.note_prompt === 'required' && note === undefined) return 'ignored';

        // 2026-12-26 (the owner: one rule everywhere) — ⛔ ONE TAP IN A CHAT APP IS NO
        // ANSWER WHERE A WRONG ONE WOULD LAST. Every other surface asks again before it
        // sends an answer; a chat app sends each tap as it is made. Asked here, where
        // every answer comes, so it holds for each app and for the messages already in
        // the chats, and a tap that does not say it was confirmed is asked about. The
        // page behind a message's link asks by itself. A reminder is no approval (D-325
        // §15.7), and its message carries other reminders' buttons too.
        if (isDeclaredMessengerVendor(reply.via) && reply.press !== 'confirmed'
          && reply.landing_capability !== true && !ask.delivery_group_id) {
          const chosen = offered(ask.message, ask.options).find((option) => option.id === reply.option);
          if (chosen?.confirm !== undefined) return confirmAnswer(ask, reply.via, chosen);
        }

        // Preparation is data only. Nothing has changed the held operation
        // if validation or the answer write fails. Freeze the persisted JSON
        // representation before any channel I/O or answer-handler dispatch.
        const prepared = options?.prepare === undefined ? undefined
          : JSON.parse(JSON.stringify(await options.prepare(ask))) as Record<string, unknown>;
        if (prepared !== undefined && (prepared === null || typeof prepared !== 'object' || Array.isArray(prepared))) {
          throw new TypeError('Answer preparation must return a JSON object');
        }
        if (options?.prepare !== undefined) {
          const lateRefusal = await deps.refuseAnswer?.(ask, reply.option);
          if (lateRefusal !== undefined) throw new RpcError(lateRefusal.code, lateRefusal.message, 409);
        }
        const answer: Answer = {
          option: reply.option,
          answered_at: now(),
          ...(note !== undefined ? { note } : {}),
          ...(prepared !== undefined ? { prepared } : {}),
        };
        let participant: { owner: boolean } | undefined;
        if (ask.delivery_group_id) {
          const origin = reply.origin;
          const group = await deps.deliveryStore?.get(ask.delivery_group_id);
          // accepts() already verified the physical origin and its current
          // authority. Persist only the role, never the sender or channel in
          // the handler's Answer. ⚠ By accepts()'s own rule: the owner's
          // destination answers through its principal, or with none from the
          // owner's own private conversation (D-325 §15.7, 2026-10-24); a copy
          // that only receives never answers.
          const owner = reply.via === 'ui' || reply.landing_capability === true || !!origin && group?.destinations.some(destination =>
            destination.channel === reply.via && destination.connection_name === origin.connection_name
            && destination.connection_enrolled_at === origin.connection_enrolled_at && destination.recipient === origin.recipient
            && !receivesOnly(destination)
            && (destination.expected_sender === undefined || destination.expected_sender === origin.sender)) === true;
          participant = { owner };
        }
        // `open → answered` — the durable, once-only dedup point (A.5).
        try {
          if (participant) await store.recordAnswer(reply.ask_id, answer, reply.via, participant);
          else await store.recordAnswer(reply.ask_id, answer, reply.via);
        } catch (error) {
          // Some adapters can report a failure after committing. Continue only
          // when the exact decision (including prepared data) is durable.
          let recorded: PendingAsk | null;
          try { recorded = await store.get(reply.ask_id); } catch { throw error; }
          if (recorded?.status !== 'answered' || recorded.answered_via !== reply.via
            || JSON.stringify(recorded.answer) !== JSON.stringify(answer)) throw error;
        }
        for (const tell of wantingPlace.get(reply.ask_id) ?? []) tell();

        const answered: PendingAsk = {
          ...ask,
          status: 'answered',
          answer,
          answered_via: reply.via,
          ...(participant ? { owner_answer: participant.owner } : {}),
        };
        // Record the decision in the durable activity log, HERE — this is
        // the only point that knows which channel answered (`dispatchAnswer`
        // strips it, I-10), and it is inside the once-only dedup window so a
        // replayed reply writes no second row.
        //
        // Best-effort: the decision is already durable above, and rejecting
        // `submitAnswer` over an audit fault would report a recorded answer
        // back to the user as a failure (TR-4's forbidden failure).
        await recordAnswerAudit(answered);
        // ⛔ DURING A RESTART THE ANSWER IS RECORDED AND THE REST WAITS. It is
        // durably `answered` above, and the boot sweep (`recoverAnswered`)
        // closes the prompt on every channel and runs the handler for exactly
        // such an ask, so stopping here loses nothing (`beginStopping`).
        if (stopping) return 'answered';
        // Resolve the prompt on every delivered channel (A.2 step 7).
        await closeOnAllChannels(answered, answeredNote(answered));
        // Dispatch `on_answer` (A.2 step 8). A missing or throwing
        // handler leaves the ask `answered`; the boot sweep re-
        // dispatches it. The reply itself succeeded — `submitAnswer`
        // resolves regardless.
        try {
          await dispatchAnswer({ registry, store, ask: answered });
        } catch {
          // handler threw — ask stays `answered`, next boot retries.
        }
        return 'answered';
      });
    },

    async pruneHandledAsks(before) {
      // Email replies carry the first item's tag even after it is answered.
      // Keep the anchor while another item or a withdrawal job remains live.
      const preserve = await deliveries?.preserveForPrune(before) ?? [];
      return store.pruneHandled(before, preserve);
    },

    async recoverPendingAsks() {
      await reminderReconciler?.beforeRecovery();
      // Finish a winning answer before a new reminder can replace it.
      await recoverAnswered('managed');
      await reminderReconciler?.beforeRecovery();
      await deliveries?.recover();
      let firstPreparationError: unknown;
      // `open` — re-deliver. A crash before / during the original
      // fan-out left the ask undelivered or partially delivered;
      // `Channel.deliverAsk` is idempotent per `ask_id`, so re-
      // delivering to an already-shown surface reconciles rather than
      // double-renders: across a restart too on a channel given its
      // prompt records (D-158 P3). Re-delivery targets the ask's persisted
      // `fanout_channels` (via `channelsForAsk`), NOT the live settings
      // record: a channel the user toggled off after `create` still
      // holds a live prompt to reconcile, and a channel toggled on
      // after `create` was never part of this ask — delivering to it
      // would leave a prompt the close-broadcast (also `fanout_
      // channels`-keyed) can never resolve.
      for (const ask of await store.listByStatus('open')) {
        // The list row is only a candidate. A live answer/cancel may close it
        // before recovery reaches this iteration; serialize with those paths
        // and re-read under the lock so a close broadcast can never be followed
        // by a stale recovered render of the same decision.
        await serializer.run(ask.ask_id, async () => {
          const current = await store.get(ask.ask_id);
          if (current === null || current.status !== 'open' || current.delivery_group_id) return;
          if (isProtectedAskKind(current.handler_kind)) return;
          try {
            await deps.prepareRecoveredAsk?.(current);
          } catch (error) {
            firstPreparationError ??= error;
            return;
          }
          await fanOutAsk(
            channelsForAsk(current),
            current.ask_id,
            current.message,
            current.options,
            // ⚠ OFF THE PERSISTED ROW, not a caller argument — this is the BOOT
            // re-delivery path, where the raise site is long gone. An ask that
            // invited a reason must still invite one after a restart, and the
            // document must still be there to read.
            {
              ...(current.note_prompt !== undefined
                ? { note_prompt: current.note_prompt }
                : {}),
              ...(current.body !== undefined ? { body: current.body } : {}),
              ...(current.resource_review ? { resource_review: current.resource_review } : {}),
              // D-410 slice 10, part 3 — listed again, never delivered.
              ...(current.listed_only === true ? { listed_only: true as const } : {}),
            },
          );
        });
      }
      // `answered` — finish the post-answer steps a crash interrupted.
      // A crash between `recordAnswer` (A.2 step 6) and the close-
      // broadcast (step 7) leaves an answered ask with prompts still
      // live, so close every fan-out channel first — `closeAsk` is
      // idempotent, so re-closing an already-closed prompt is a no-op
      // — then re-dispatch the handler (step 8, I-4). A still-
      // unregistered or throwing handler leaves the ask `answered` for
      // a later boot.
      await recoverAnswered('legacy');
      if (firstPreparationError !== undefined) throw firstPreparationError;
    },

    countOutstandingAsks() {
      return store.countOpen();
    },

    async askLoadStats() {
      const window_ms = ASK_LOAD_WINDOW_MS;
      const cutoff = now() - window_ms;
      // The store's read shape is by-status; the window spans all three.
      const rows = (
        await Promise.all(
          (['open', 'answered', 'handled'] as const).map((s) => store.listByStatus(s)),
        )
      ).flat();
      const raised = rows.reduce((n, a) => (a.created_at >= cutoff ? n + 1 : n), 0);
      const durations = rows
        .filter((a) => a.answer !== undefined && a.answer.answered_at >= cutoff)
        .map((a) => a.answer!.answered_at - a.created_at)
        .sort((x, y) => x - y);
      const answered_sample = durations.length;
      const mid = answered_sample >> 1;
      const median_answer_ms =
        answered_sample === 0
          ? null
          : answered_sample % 2 === 1
            ? durations[mid]!
            : Math.round((durations[mid - 1]! + durations[mid]!) / 2);
      const load =
        median_answer_ms === null ? null : (raised / window_ms) * median_answer_ms;
      return { window_ms, raised, answered_sample, median_answer_ms, load };
    },

    listOpenAsks() {
      return store.listByStatus('open');
    },

    async listUnresolvedAsks() {
      const rows = (
        await Promise.all([
          store.listByStatus('open'),
          store.listByStatus('answered'),
        ])
      ).flat();
      return rows.sort((a, b) =>
        a.created_at - b.created_at || a.ask_id.localeCompare(b.ask_id));
    },

    getAsk(ask_id) {
      return store.get(ask_id);
    },

    getNotificationSettings() {
      return settings.get();
    },

    describeNotificationChannels() {
      return settings.describe();
    },

    setNotificationChannelMode(channel, patch) {
      return settings.setChannelMode(channel, patch);
    },

    setNotificationVerificationPhrase(phrase) {
      return settings.setVerificationPhrase(phrase);
    },

    describeNotificationBridges() {
      return settings.describeBridges();
    },

    setNotificationBridgeMode(bridge_id, patch) {
      return settings.setBridgeMode(bridge_id, patch);
    },
  };
  installProtectedAskHost(block, {
    project: (askId, kind, authority) => serializer.run(askId, async () => {
      const ask = await store.get(askId);
      if (!ask || ask.handler_kind !== kind) throw new RpcError('preapproval_invalid_proof', 'This is not the bound review prompt.', 403);
      await authority.validatePrompt(askId, ask.handler_payload);
      const projection = await authority.resolveProjection(ask);
      if (!projection) return 'pending';
      if (projection.kind === 'stopped') {
        if (ask.status === 'open') await store.cancel(askId);
        else if (ask.status !== 'handled' || ask.answer !== undefined) throw new RpcError('preapproval_stale', 'The review already records a different terminal decision.', 409);
      } else {
        if (!projection.decision_id || !selectAskOption(ask, projection.answer.option)) {
          throw new RpcError('preapproval_invalid_proof', 'The stored decision does not belong to this review.', 403);
        }
        if (ask.status === 'open') await store.recordAnswer(askId, projection.answer, projection.via);
        else if (!['answered', 'handled'].includes(ask.status)
          || JSON.stringify(ask.answer) !== JSON.stringify(projection.answer) || ask.answered_via !== projection.via) {
          throw new RpcError('preapproval_stale', 'The review already records a different terminal decision.', 409);
        }
        if (ask.status !== 'handled') await store.markHandled(askId);
      }
      // The D-261 outbox owns activity projection. Never call a generic
      // notification handler: the durable owner decision already happened.
      await closeOnAllChannels(ask);
      return 'settled';
    }),
  });
  return block;
};
