/** D-163 inbound-answer-dispatcher slice — replaces the log-and-drop
 *  stubs in `composeVendorWebhookPort` with handlers that route the
 *  registry-declared messenger callback payloads
 *  through the matching `RemoteChannel.parseInboundReply` into
 *  `block.submitAnswer`.
 *
 *  Background: D-148 P9 § A.13 lands the verified vendor webhook port
 *  (HMAC-SHA256 for Slack, constant-time secret-token compare for
 *  Telegram, ±5-minute replay window, idempotency ledger). After
 *  verification the port hands the parsed payload to
 *  `dispatchSlackEvent` / `dispatchTelegramEvent`. The substrate slice
 *  shipped log-and-drop stubs because the downstream `block.submitAnswer`
 *  funnel had no boot-time composition yet — D-158 P2's
 *  `RemoteChannel.parseInboundReply` was the seam, but the seam wasn't
 *  wired. This slice closes that gap.
 *
 *  Routing path per event:
 *    1. `parseInboundReply(payload)` on the matching channel. Returns
 *       null for any payload that is not a recognizable option
 *       selection (plain message events, control events,
 *       malformed envelopes — all fall through to log-and-drop).
 *    2. On a non-null reply, `await block.submitAnswer(reply)`. The
 *       block dedups (first-answer-wins, I-6), validates the option
 *       against the persisted ask, and dispatches `on_answer`. Per the
 *       documented contract: a reply to an unknown / already-answered
 *       ask, or an option the ask never offered, is an internal no-op
 *       — `submitAnswer` resolves cleanly without throwing. A handler
 *       throw is also caught inside the block (boot sweep retries
 *       dispatch). So the only path that surfaces as a rejection is a
 *       storage-layer failure (`ask_store.get` / `recordAnswer` reject,
 *       channel `closeAsk` reject). Those failures SHOULD propagate
 *       through `await deps.dispatchEvent(...)` in the vendor provider,
 *       which converts the throw to `{ ok: false }` ⇒ webhook returns
 *       502 ⇒ vendor retries (Slack 3× exponential / Telegram until
 *       acknowledged). The retry budget is the self-healing window: if
 *       the storage hiccup clears, the next retry succeeds and the
 *       answer lands. Silently swallowing the throw + returning 200
 *       would forfeit that recovery for a real bug.
 *
 *  Degraded paths:
 *    - `block === undefined`: the notification block was never
 *      constructed (no db / no auditLog / no checkpointStore /
 *      no annotationStore — pre-storage harness). Dispatch logs +
 *      drops; no submitAnswer call possible.
 *    - `messengerChannels[vendor] === undefined`: the matching
 *      `RemoteChannel` was never built (no connectionStoreRef ⇒ an empty
 *      registry, or the vendor has no transport/recipient leaf). Same log +
 *      drop posture; the substrate stays present but inert.
 *      `composeVendorWebhookPort` already degrades to undefined when no
 *      connection store is wired, so this path is reachable only in the narrow
 *      window between "connection store present, channel substrate not" — kept
 *      for defense-in-depth.
 *
 *  Lock-step invariant: the channel handles this composer receives are
 *  the SAME instances `composeNotificationBlock` registered in the
 *  block's `channels` array. The `RemoteChannel` keeps an in-memory
 *  `ask_id → vendor_message_id` map (D-158 P2a `delivered`), and
 *  `parseInboundReply` does not consult that map — it decodes the
 *  vendor's callback payload self-sufficiently. Shared identity matters
 *  for `closeAsk` (the block calls it on the same instance), not for
 *  parseInboundReply, but threading the same handle keeps composition
 *  reasoning simple.
 *
 *  Spec: D-163 § N.5 / A.1 + D-158 § A.4 /
 *  I-9 + D-148 § A.13. */

import { createHash } from 'node:crypto';
import {
  MESSENGER_EVENT_PLATFORM,
  getMessengerVendorDeclaration,
  listMessengerVendors,
} from '@recued/contracts';
import { closedUnanswered, closedUnansweredWords } from '@recued/notification';
import type {
  InboundMessageRemoval,
  InboundSecret,
  NotificationBlock,
  RemoteChannel,
  SubmitAnswerOutcome,
} from '@recued/notification';
import type { ParsedInbound } from '@recued/transport';
import type { WarehouseEventBus } from '@recued/warehouse-events';
import { signInCodeOf, TYPED_CODE_NOT_GIVEN, TYPED_CODE_REMOVAL, type TypedSecretIntake } from '../../bridges/browser-secrets.js';
import { messengerSourceKey } from '../../watch/source-registry.js';
import type { MessengerLiveControl } from './wire-messenger-live-control.js';
import type { MessengerTurnIngest } from './wire-messenger-turn.js';

/** The vendor-normalized inbound event the unified `dispatchMessengerEvent`
 *  consumes (D-192 CORE #6 seam 2). Each vendor's provider event
 *  (`SlackInboundEvent` / `TelegramInboundUpdate`) maps onto this at the thin
 *  wrapper boundary; the per-vendor id field NAME rides along so log lines stay
 *  byte-identical across the dedup. */
export interface MessengerInboundEvent {
  connection_name: string;
  payload: unknown;
  /** The vendor's native id field name — `'event_id'` (Slack) / `'update_id'`
   *  (Telegram) — reproduced verbatim in log detail. */
  id_field: string;
  /** The id value, or null when the payload carried none. */
  id_value: string | null;
}

/** A vendor's declared post-press ack (Telegram `answerCallbackQuery`) — called
 *  best-effort after a live-control press and after an ask `submitAnswer` to
 *  clear the inline-keyboard spinner. Slack needs no ack and Discord has had
 *  its own; their entries post only when there is `text` to show the presser.
 *  Never allowed to propagate (a 502 would re-fire the callback). */
export type MessengerCallbackAck = (
  payload: unknown,
  connection_name: string,
  text?: string,
) => Promise<void>;

/** D-325 §5.1 — what a press on a reminder that already closed is told. */
export const REMINDER_ALREADY_CLOSED = 'This reminder is already closed.';
/** 2026-12-26 — what a tap is told when a second one is needed and could not be asked for there (`unasked`). */
export const SECOND_TAP_NOT_ASKED = 'This answer needs a second tap, and Recued could not ask for it here. Tap again, or answer in Recued.';
/** What a press in the household group is told: the group only receives reminders. */
export const HOUSEHOLD_ONLY_RECEIVES = 'Reminders in this group are for reading. They are marked done in Recued.';

export interface ComposeInboundAnswerDispatcherDeps {
  /** Host-only D-261 interceptor. This dispatcher receives signature-verified
   * vendor events; offer protected owner reviews before generic replies and
   * model routing can drop sender/message identity. */
  preapprovalReview?: (vendor: string, event: MessengerInboundEvent) => Promise<boolean>;
  /** D-158 notification block — `submitAnswer(reply)` is the funnel
   *  every recognized callback lands at. Absent ⇒ both dispatchers
   *  degrade to log + drop. */
  block?: NotificationBlock;
  /** D-192 CORE #6 seam 7 (Group D) — the `vendor → RemoteChannel` messenger
   *  registry, threaded in whole (the SAME instances the notification block
   *  registered, so `closeAsk` and `parseInboundReply` share identity — D-163
   *  lock-step). `dispatchMessengerEvent` looks up `messengerChannels[vendor]`;
   *  its `parseInboundReply` decodes the vendor's callback envelope into an
   *  `InboundReply`. A vendor absent from the map ⇒ that vendor's dispatch
   *  degrades to log + drop. Replaces the per-vendor `slackChannel` /
   *  `telegramChannel`. */
  messengerChannels?: Record<string, RemoteChannel>;
  /** Read from the same authenticated named connection used by the webhook
   * port. A newly enrolled row cannot answer a previous enrollment's asks. */
  connectionEnrollment?: (name: string) => number | undefined;
  /** The selected household group only receives reminders (D-325 §15.7,
   * 2026-10-24): nothing from it is an answer, an approval, a live control, a
   * chat turn or a message trigger. */
  householdRemindersOnly?: (name: string) => boolean;
  /** D-158 amendment 2026-10-20 — the connection a plain ask on `vendor` goes
   *  out through: the owner's choice for the channel
   *  (`createOwnerNotificationConnection`), or null when none can carry one. An
   *  answer to a plain ask that came in on any other connection is not taken;
   *  a reminder's answer is checked against its own destinations instead.
   *  Absent ⇒ a plain ask takes an answer from any connection, as before. */
  plainAskConnection?: (vendor: string) => Promise<{ name: string; enrolled_at: number } | null>;
  /** D-163 polish — Telegram `answerCallbackQuery` ack. Called
   *  best-effort AFTER `submitAnswer` succeeds so the inline-keyboard
   *  spinner on the user's device clears. Absent ⇒ press is recorded
   *  but the spinner sits until Telegram's own ~5-second client-side
   *  timeout — annoying-not-broken. Failures are caught + logged here;
   *  they MUST NOT propagate (a 502 would cause Telegram to retry the
   *  entire callback, re-firing submitAnswer + the failed ack in
   *  cascade). */
  telegramAck?: MessengerCallbackAck;
  /** D-325 §5.1 — Slack's entry in the same table: an ephemeral reply through
   *  the press's `response_url`, sent only with text. Same never-propagate rule. */
  slackPressReply?: MessengerCallbackAck;
  /** D-177 N.10 — Discord's entry: a follow-up to the press that only the
   *  presser sees, sent only with text. Same never-propagate rule. */
  discordPressReply?: MessengerCallbackAck;
  /** Optional logger — mirrors `composeVendorWebhookPort`'s contract so
   *  the substrate slice's log lines stay consistent when the
   *  dispatcher takes over. */
  log?: (level: 'info' | 'warn', msg: string, data?: Record<string, unknown>) => void;
  /** WatchSource messenger push source — when present, a verified
   *  inbound payload that is NOT an ask callback but IS a plain user
   *  message (`parseInboundMessage`) emits a canonical
   *  `data.messenger.<vendor>.message.created` warehouse event so
   *  `event_triggers` recipes can subscribe to inbound messages (the
   *  D-096 remote-trigger idea, re-slotted onto the one bus). Absent ⇒
   *  the pre-slice log + drop posture. The event `record` carries the
   *  parsed message (`from` / `text` — server-local; the realtime
   *  bridge forwards only `(collection, op, id)` to paired clients).
   *
   *  Deliberately UNGATED (owner-ratified 2026-06-10): the event emits
   *  for EVERY signature-verified user message the bot can see — any
   *  conversation, any named connection row — because the trigger
   *  substrate's job is "messages the bot observes" (e.g. a recipe
   *  watching a #support channel the bot sits in), and per-message
   *  auth is the webhook port's signature verification. The messenger
   *  TURN path applies the canonical-row + conversation-binding gates
   *  (`wire-messenger-turn.ts`); the two consumers are different
   *  products with different boundaries. Recipes consuming these
   *  events treat `record.text` as untrusted external data — do NOT
   *  re-flag this as a missing gate. */
  warehouseBus?: WarehouseEventBus;
  /** WatchSource registry liveness hook — called with the messenger
   *  `source_key` after each bus emit. */
  markSourceEvent?: (source_key: string, at: number) => void;
  /** D-160 A.8 step 6 downstream consumer — when present, a verified
   *  inbound payload that is NOT an ask callback is offered for a
   *  `messenger` TURN (`wire-messenger-turn.ts`: parse → credential →
   *  conversation-binding gate → queue `runMessengerTurn`; the reply
   *  posts back over the vendor transport). The call only parses +
   *  gates + enqueues — the turn runs on the composer's per-vendor
   *  queue, so the webhook response is never held open across an LLM
   *  turn. Runs ALONGSIDE the warehouse-bus emit (orthogonal
   *  consumers: the event is the trigger substrate, the turn is the
   *  conversation). Absent ⇒ the pre-slice posture (event + log). */
  messengerTurnIngest?: MessengerTurnIngest;
  /** D-181 slice 6b — the messenger live-control surface. When present, a
   *  verified inbound payload is offered to it FIRST: a live-control button
   *  press (our `LIVE_CONTROL_CORRELATION_ID`) routes to `execution.{kill,
   *  cancel,promote}` before the ask-reply path, and a `/recued …` command in
   *  the bound conversation renders the active list before the messenger turn.
   *  A press on an ask prompt / a non-command message ⇒ not consumed → the
   *  existing paths run unchanged. Absent ⇒ the pre-slice posture (no `/recued`
   *  command, no control buttons). */
  messengerLiveControl?: MessengerLiveControl;
  /** D-335 slice Z (2026-11-17) — the secrets a waiting browser step may be given by typing them in a
   *  chat app the ask reached: a sign-in code only (`bridges/browser-secrets.ts`). A plain message is
   *  offered here BEFORE the ask answers, the messenger turn and the message event, so a code typed
   *  here becomes none of them: not kept in a chat, not handed to a model, not a recipe trigger, not
   *  a log line. Absent ⇒ none is taken, and a code typed here is a chat message as before. */
  typedSecrets?: TypedSecretIntake;
  /** Test seam — event timestamps. Defaults to `Date.now`. */
  now?: () => number;
}

/** D-192 seam 11 — what a vendor's webhook descriptor hands its dispatcher. The
 *  base shape only: the connection + the raw payload. The vendor's native id
 *  rides on the SAME object under its DECLARED `ingress.id_field` key, read
 *  dynamically below — which is why this is not typed per-vendor.
 *
 *  Assignable to each provider's `Dispatch<Vendor>Event` by contravariance (a
 *  function accepting the supertype is usable where one accepting the subtype is
 *  expected), so the descriptor boundary stays type-checked. */
export type MessengerWebhookDispatch = (event: {
  connection_name: string;
  payload: unknown;
}) => Promise<void>;

export interface InboundAnswerDispatcherBundle {
  /** D-192 seam 11 — vendor → dispatcher. Replaces the named
   *  `dispatchSlackEvent` / `dispatchTelegramEvent` pair, which were the LAST
   *  per-vendor bridge Groups B and D deliberately left standing. */
  messengerDispatchers: Record<string, MessengerWebhookDispatch>;
}

/** Compose the Slack + Telegram inbound-answer dispatchers. Always
 *  returns both — degraded inputs (absent block, absent channel) flip
 *  the corresponding dispatcher to log + drop, NOT to undefined, so the
 *  webhook port has a stable seam regardless of which substrates are
 *  wired. */
export const composeInboundAnswerDispatcher = (
  deps: ComposeInboundAnswerDispatcherDeps,
): InboundAnswerDispatcherBundle => {
  const { block, telegramAck, log, messengerTurnIngest, messengerLiveControl } = deps;
  const now = deps.now ?? (() => Date.now());

  // D-192 CORE #6 seam 7 (Group D) — the vendor→RemoteChannel registry is now
  // threaded in whole (built ONCE in compose-execution-context and shared with
  // the notification block, so `closeAsk` + `parseInboundReply` hit the same
  // instances). The single dispatch body below looks up `channels[vendor]`.
  // `acks` is the "declared post-press hook": a vendor with an entry acks after
  // a press / answer, one without does not. Slack's and Discord's entries act only
  // when there is text to show. (`telegramAck` stays a named dep — the acks
  // registry is a separate seam.)
  const channels: Record<string, RemoteChannel> = deps.messengerChannels ?? {};
  const acks: Record<string, MessengerCallbackAck> = {
    ...(telegramAck ? { telegram: telegramAck } : {}),
    ...(deps.slackPressReply ? { slack: deps.slackPressReply } : {}),
    ...(deps.discordPressReply ? { discord: deps.discordPressReply } : {}),
  };
  /** What a press is told beside what its message shows. D-325 §5.1 — that its
   *  reminder already closed. D-177 N.10 (2026-12-27) — that its request closed
   *  with no answer, so this one changed nothing. After another answer it is told
   *  nothing: the message shows which one counted. */
  const pressNotice = async (outcome: SubmitAnswerOutcome, ask_id: string): Promise<string | undefined> => {
    if (outcome === 'unasked') return SECOND_TAP_NOT_ASKED;
    const ask = outcome === 'closed' ? await block?.getAsk(ask_id) : undefined;
    if (!ask) return undefined;
    if (ask.delivery_group_id) return REMINDER_ALREADY_CLOSED;
    return closedUnanswered(ask) ? closedUnansweredWords(ask) : undefined;
  };
  /** The ack, with the notice when there is one. ⛔ Never an explicit trailing
   *  `undefined`: the call's arity is what a caller's assertion sees. */
  const ackWith = (ack: MessengerCallbackAck, payload: unknown, connection_name: string, notice: string | undefined): Promise<void> =>
    notice === undefined ? ack(payload, connection_name) : ack(payload, connection_name, notice);

  /** Offer a payload to the live-control surface. Defensive catch: a seam bug
   *  must not 502 the webhook into a vendor redelivery loop. `kind: 'press'`
   *  routes a button press, `kind: 'command'` a `/recued …` text command. */
  const offerLiveControl = async (
    kind: 'press' | 'command',
    vendor: string,
    connection_name: string,
    payload: unknown,
  ): Promise<boolean> => {
    if (!messengerLiveControl) return false;
    try {
      return kind === 'press'
        ? await messengerLiveControl.handleControlPress(vendor, connection_name, payload)
        : await messengerLiveControl.handleCommand(vendor, connection_name, payload);
    } catch (e) {
      log?.('warn', `messenger inbound (${vendor}) — live-control ${kind} threw`, {
        connection_name,
        error: e instanceof Error ? e.message : String(e),
      });
      return false;
    }
  };

  /** A transient durable-admission failure must reach the vendor acknowledgement
   * boundary. Stable native IDs make a retry safe after an uncertain local ack. */
  const offerMessengerTurn = async (vendor: string, connection_name: string, payload: unknown): Promise<boolean> =>
    messengerTurnIngest ? messengerTurnIngest(vendor, connection_name, payload) : false;

  /** D-335 slice Z — a sign-in code typed here for a browser step that waits for one (`typedSecrets`).
   *  True when the message was one: it is then nothing else, whether the step took it or not. */
  const offerTypedSecret = async (
    vendor: string,
    connection_name: string,
    channel: RemoteChannel,
    payload: unknown,
    enrolled_at: number | undefined,
  ): Promise<boolean> => {
    const intake = deps.typedSecrets;
    if (intake === undefined || channel.parseInboundSecret === undefined) return false;
    // Nothing more is read while no code is awaited, the common case.
    const asks = intake.typedSecretAsks();
    if (asks.size === 0) return false;
    // An answer to a plain ask: taken only on the connection the owner's asks go out through.
    if (deps.plainAskConnection) {
      const plain = await deps.plainAskConnection(vendor);
      if (plain === null || plain.name !== connection_name || plain.enrolled_at !== enrolled_at) return false;
    }
    let found: InboundSecret | null;
    try {
      found = channel.parseInboundSecret(payload, asks, signInCodeOf);
    } catch (e) {
      // ⛔ The error's name only: its message is the parser's, about this payload.
      log?.('warn', `messenger inbound (${vendor}) — parseInboundSecret threw`, {
        connection_name,
        error: e instanceof Error ? e.name : typeof e,
      });
      return false;
    }
    if (found === null) return false;
    // The code leaves the chat first, whatever becomes of it (2026-11-17): Recued keeps it nowhere,
    // and where the chat app lets its bot delete the owner's message (Telegram), neither does the chat.
    let removal: InboundMessageRemoval = 'unsupported';
    if (channel.deleteInboundMessage !== undefined) {
      try { removal = await channel.deleteInboundMessage(payload); } catch { removal = 'failed'; }
    }
    if (found.kind === 'secret' && await intake.give(found.ask_id, found.value, false, vendor, removal)) return true;
    // Taken all the same, so it reaches no chat; the chat is told why nothing was typed.
    try {
      await channel.deliverNotify({
        text: `${TYPED_CODE_NOT_GIVEN[found.kind === 'ambiguous' ? 'ambiguous' : 'late']} ${TYPED_CODE_REMOVAL[removal]}`,
      });
    } catch (e) {
      log?.('warn', `messenger inbound (${vendor}) — could not say why a typed sign-in code was not used`, {
        connection_name,
        error: e instanceof Error ? e.message : String(e),
      });
    }
    return true;
  };

  /** WatchSource messenger push source — emit a verified non-callback
   *  user message as a canonical bus event. Returns true when an event
   *  emitted (a recognizable user message + a bus to emit on). */
  const emitInboundMessage = (
    vendor: string,
    connection_name: string,
    channel: RemoteChannel,
    payload: unknown,
  ): boolean => {
    if (!deps.warehouseBus) return false;
    let message: ParsedInbound | null;
    try {
      message = channel.parseInboundMessage(payload);
    } catch (e) {
      // A parser throw on an exotic payload must never 502 the webhook
      // (the vendor would retry a payload that can never parse).
      log?.('warn', `messenger inbound (${vendor}) — parseInboundMessage threw`, {
        connection_name,
        error: e instanceof Error ? e.message : String(e),
      });
      return false;
    }
    if (message === null) return false;
    const at = now();
    // Fallback id is an OPAQUE digest — record_id crosses the realtime
    // bridge to paired clients (emit-sites forwards (collection, op,
    // id)), so it must never carry sender identity (codex HIGH fold).
    // Deterministic over the payload so a vendor redelivery mints the
    // same id.
    const record_id =
      message.vendor_message_id !== undefined && message.vendor_message_id.length > 0
        ? message.vendor_message_id
        : createHash('sha256')
            .update([vendor, connection_name, message.from, message.text, String(at)].join('\n'))
            .digest('hex')
            .slice(0, 24);
    deps.warehouseBus.emit({
      platform: MESSENGER_EVENT_PLATFORM,
      slug: vendor,
      entity_type: 'message',
      event_kind: 'created',
      record_id,
      at,
      record: {
        from: message.from,
        text: message.text,
        vendor,
        connection_name,
        media_count: message.media?.length ?? 0,
      },
    });
    deps.markSourceEvent?.(messengerSourceKey(vendor), at);
    return true;
  };

  // D-192 CORE #6 (seam 2) — ONE vendor-generic dispatch over the `channels` /
  // `acks` registries, replacing the two ~130-line near-duplicate
  // `dispatchSlackEvent` / `dispatchTelegramEvent` bodies. A new chat transport
  // adds a `channels` entry (+ an `acks` entry if it needs a post-press ack) and
  // a thin wrapper below — never a third near-dup dispatcher.
  const dispatchMessengerEvent = async (
    vendor: string,
    event: MessengerInboundEvent,
  ): Promise<void> => {
    const { connection_name, payload, id_field, id_value } = event;
    const channel = channels[vendor];
    const ack = acks[vendor];
    // Per-vendor id field name preserved in logs (Slack `event_id`, Telegram
    // `update_id`); omitted when the payload carried none.
    const idLog: Record<string, string> = id_value !== null ? { [id_field]: id_value } : {};

    // D-325 §15.7 (2026-10-24) — the household group only receives reminders, so
    // nothing from it is taken. A press on a button an older build posted there is
    // acknowledged, so the presser's app stops waiting, and changes nothing.
    if (deps.householdRemindersOnly?.(connection_name)) {
      if (ack) {
        try { await ackWith(ack, payload, connection_name, HOUSEHOLD_ONLY_RECEIVES); }
        catch (error) { log?.('warn', 'Household callback acknowledgement failed', {
          connection_name, error: error instanceof Error ? error.message : String(error),
        }); }
      }
      return;
    }

    if (await deps.preapprovalReview?.(vendor, event)) {
      if (ack) {
        try { await ack(payload, connection_name); }
        catch (error) { log?.('warn', `messenger inbound (${vendor}) — review callback ack failed`, {
          connection_name, error: error instanceof Error ? error.message : String(error),
        }); }
      }
      return;
    }

    // D-181 slice 6b — a live-control button press (our correlation id) routes to
    // the registry BEFORE the ask-reply path, so it is never mis-classified as a
    // stale ask. A press on another prompt is not consumed → falls through. A
    // vendor with a declared post-press ack (Telegram) clears its inline-keyboard
    // spinner afterward, best-effort (a 502 would re-fire the whole callback).
    if (await offerLiveControl('press', vendor, connection_name, payload)) {
      if (ack) {
        try {
          await ack(payload, connection_name);
        } catch (e) {
          log?.('warn', `messenger inbound (${vendor}) — live-control ack failed`, {
            connection_name,
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
      log?.('info', `messenger inbound (${vendor}) — live-control press handled`, {
        connection_name,
        ...idLog,
      });
      return;
    }
    // A `/recued …` command in the bound conversation renders the active list and
    // is consumed BEFORE the messenger turn (the LLM never sees it). Self-
    // guarding: returns false for any non-command message / callback shape.
    if (await offerLiveControl('command', vendor, connection_name, payload)) {
      log?.('info', `messenger inbound (${vendor}) — live-control command handled`, {
        connection_name,
        ...idLog,
      });
      return;
    }
    if (!channel) {
      log?.('info', `messenger inbound (${vendor}) — no channel adapter wired`, {
        connection_name,
        ...idLog,
      });
      return;
    }
    await block?.restoreAskDeliveries();
    const enrolled_at = deps.connectionEnrollment?.(connection_name);
    // D-335 slice Z — a sign-in code typed here, BEFORE anything that keeps a message: an ask
    // answer's record, the messenger turn (a chat kept, and handed to a model) and the message event.
    if (await offerTypedSecret(vendor, connection_name, channel, payload, enrolled_at)) {
      log?.('info', `messenger inbound (${vendor}) — a typed sign-in code, taken`, {
        connection_name,
        ...idLog,
      });
      return;
    }
    const reply = channel.parseInboundReply(payload, enrolled_at === undefined ? undefined
      : { name: connection_name, enrolled_at });
    if (reply === null) {
      // Not an interactive callback. A plain user message emits onto the
      // warehouse bus (WatchSource messenger push source) AND is offered for a
      // messenger turn (D-160 A.8 step 6 — orthogonal consumers); anything else
      // (`url_verification`, bot echoes, control events) preserves the log + drop
      // shape so trace continuity holds.
      //
      // ⛔⛔ D-238 — BOTH consumers are gated on the vendor's DECLARED
      // `messenger` role, and neither used to be. A vendor declaring
      // `messenger: false` is saying its conversation is not Recued's business:
      // it is an approval surface, not a chat one. Emitting anyway would make
      // ordinary office chatter a recipe TRIGGER
      // (`data.messenger.<vendor>.message.created`) and route it into an LLM
      // turn — precisely the trigger-source and warehouse non-goals D-238 § 6
      // records, and precisely why the seat was declined in § 0. The role was
      // declared and then not consulted, which is the worst of both.
      //
      // 🔑 Read from the declaration, never a vendor list: the next
      // approval-only vendor is covered with no edit here.
      const conversational =
        getMessengerVendorDeclaration(vendor)?.roles.messenger === true;
      if (!conversational) {
        log?.('info', `messenger inbound (${vendor}) — not a conversational vendor; dropped`, {
          connection_name,
          ...idLog,
        });
        return;
      }
      const turnQueued = await offerMessengerTurn(vendor, connection_name, payload);
      const emitted = emitInboundMessage(vendor, connection_name, channel, payload);
      log?.('info', emitted ? `messenger inbound (${vendor}) — message event emitted` : `messenger inbound (${vendor})`, {
        connection_name,
        ...idLog,
        ...(turnQueued ? { messenger_turn: 'queued' } : {}),
      });
      return;
    }
    if (!block) {
      log?.('info', `messenger inbound (${vendor}) — ask callback dropped, no block wired`, {
        ask_id: reply.ask_id,
        option: reply.option,
      });
      return;
    }
    // D-158 amendment 2026-10-20 — a plain ask went out through the owner's
    // connection for this channel, so only an answer that came in on it settles
    // the ask. A reminder's delivery group checks its own destinations.
    if (deps.plainAskConnection && !(await block.getAsk(reply.ask_id))?.delivery_group_id) {
      const plain = await deps.plainAskConnection(vendor);
      if (plain === null || plain.name !== connection_name || plain.enrolled_at !== enrolled_at) {
        log?.('warn', `messenger inbound (${vendor}) — an answer to a plain ask came in on another connection; not taken`, {
          ask_id: reply.ask_id,
          connection_name,
        });
        if (ack) {
          try { await ack(payload, connection_name); }
          catch (e) { log?.('warn', `messenger inbound (${vendor}) — ack failed`, { connection_name, error: e instanceof Error ? e.message : String(e) }); }
        }
        return;
      }
    }
    // Per the contract, submitAnswer no-ops on stale press / unknown / option-
    // mismatch + handler throws internally. The only reject path is a storage-
    // layer failure; let it propagate so the vendor provider converts it to
    // `{ ok: false }` ⇒ 502 ⇒ vendor retries.
    const outcome = await block.submitAnswer(reply);
    if (outcome === 'unasked') {
      log?.('warn', `messenger inbound (${vendor}) — the question whether an answer is meant could not be shown`, {
        ask_id: reply.ask_id, connection_name,
      });
    }
    const notice = await pressNotice(outcome, reply.ask_id);
    // Best-effort post-answer ack (Telegram `answerCallbackQuery`) — clears the
    // inline-keyboard spinner, and carries the notice for a press on a reminder
    // that already closed. A failure is logged + dropped: an ack failure must
    // never propagate (a 502 would re-fire submitAnswer + the ack in cascade).
    if (ack) {
      try {
        await ackWith(ack, payload, connection_name, notice);
      } catch (e) {
        log?.('warn', `messenger inbound (${vendor}) — the reply to a press failed`, {
          ask_id: reply.ask_id,
          connection_name,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
  };

  // D-192 seam 11 — ONE normalizer, over the registry. The two per-vendor
  // wrappers this replaces were identical apart from which key held the inbound
  // id and what name to reproduce in the log line (Slack `event_id`, Telegram
  // `update_id`) — and that key is now a DECLARED fact (`ingress.id_field`), so
  // there is nothing left for a wrapper to know. A new chat transport dispatches
  // with no wrapper of its own.
  const messengerDispatchers: Record<string, MessengerWebhookDispatch> = {};
  for (const vendor of listMessengerVendors()) {
    const id_field = getMessengerVendorDeclaration(vendor)?.ingress.id_field;
    if (id_field === undefined) continue;
    messengerDispatchers[vendor] = (event) => {
      // The id rides on the provider event under its declared key; the read is
      // dynamic BECAUSE the key is data, so narrow it back to the contract here.
      const raw = (event as unknown as Record<string, unknown>)[id_field];
      return dispatchMessengerEvent(vendor, {
        connection_name: event.connection_name,
        payload: event.payload,
        id_field,
        id_value: typeof raw === 'string' ? raw : null,
      });
    };
  }

  return { messengerDispatchers };
};
