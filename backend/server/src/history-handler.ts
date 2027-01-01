/** D-169 P2 — historical-view rpc handlers.
 *
 *  The bridge side panel's three list sections (N.5 #2/#3/#4) source
 *  their "what happened recently" slice from these rpcs on mount + on
 *  every (re)connect (cursorless re-fetch — spec § A.5 / DL-6). Live bus
 *  events merge on top of this slice in the client (the rpc-fetched slice
 *  is the authoritative base; live events resume from reconnect onward).
 *
 *  All three are thin reads over EXISTING stores — no bridge-specific
 *  retention substrate (I-7):
 *    - `execution.recent`        → D-120 audit log `listRecent`
 *    - `notification.recent`     → `notification_fired` activity rows
 *                                  (`listActivitiesByAction`); D-169 P2
 *                                  makes the block's `notify` durable
 *    - `notification.pending_asks` → D-158 ask store (`listOpenAsks`)
 *
 *  D-169 P2 Slice 3 adds one write alongside these reads, sourced from the
 *  same notification-block dep:
 *    - `notification.submitAnswer` → D-158 block `submitAnswer` — the
 *                                  bridge approval card's first-answer-wins
 *                                  submit funnel (I-6). Not a retention
 *                                  substrate; it mutates the existing ask
 *                                  store the block already owns.
 *
 *  Composition shape mirrors `system-status-handler.ts` (the P1 rpc
 *  template): a deps object with optional sources; an absent source
 *  resolves the corresponding read to `[]` so a partially-composed boot
 *  (dbless harness / notification block not wired) still serves an empty
 *  slice rather than throwing. Local-UI / local-bridge only — these
 *  methods are omitted from `MCP_TOOL_CATALOG`, the same posture as
 *  `system.status` (host-activity reads don't cross to MCP-channel
 *  agents). */

import type {
  Actor,
  AiAutomationAskKind,
  Checkpoint,
  GridDecision,
  HandlerSlice,
  ServerPendingAsk,
  ServerRecentExecution,
  ServerRecentNotification,
  ServerRpcRegistry,
  ServerPendingAskDetail,
  TypedFrom,
} from '@recued/contracts';
// D-161 P3 — actor-lane default + wire-input sanitizer for the aggregate
// "Recent activity" feed (`execution.recent`).
import {
  AI_AUTOMATION_LEAD_ASK_KIND,
  AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND,
  AI_AUTOMATION_REPLY_TOOL,
  aiAutomationAskKind,
  aiAutomationOf,
  BROWSER_SECRET_ASK_KIND,
  BROWSER_SECRET_MAX_CHARS,
  PREAPPROVAL_NOTIFICATION_HANDLER,
  readBrowserSecretPrompt,
  readTypedFrom,
  tier1CallTitle,
  TIMELINE_DEFAULT_ORIGIN_ACTORS,
  provenanceAttributionFromSource,
  sanitizeTimelineOriginFilter, AI_AUTOMATION_ORDER_ASK_KIND, parseAiAutomationOrderAskPayload,
} from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import {
  isHeldBatchAsk, isPreflightApprovalKind, PREFLIGHT_HANDLER_KIND, preflightAskHolds, type planApproval,
} from '@recued/gateway';
import type { PendingAsk } from '@recued/notification';
import { readRecordedAskRows } from './ask-card-held-op-details.js';
import { EXECUTION_CASE_OFFER_ASK_KIND } from './execution-case-offer.js';
import { PAUSED_APPROVAL_ANSWERS, PAUSED_APPROVAL_REFUSAL } from './pause-approval.js';

import type { WsClient } from './ws-server.js';

/** Default + ceiling for the `limit` param. The ceiling matches the
 *  bridge bus-buffer cap (`BRIDGE_BUS_BUFFER_CAP = 50`) loosely — a
 *  client asking for more than `MAX_LIMIT` is clamped rather than
 *  refused, so a future surface wanting a deeper history degrades
 *  gracefully without a contract change. */
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/** Clamp a caller-supplied `limit` to `[1, MAX_LIMIT]`. An absent,
 *  non-finite, or non-positive value is treated as unset → `DEFAULT_LIMIT`
 *  (a `limit` of 0 / negative is an invalid request, not "zero rows"). */
const clampLimit = (limit: number | undefined): number => {
  if (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 1) {
    return DEFAULT_LIMIT;
  }
  return Math.min(MAX_LIMIT, Math.floor(limit));
};

/** Injected read sources. Every field optional so a partially-composed
 *  boot still serves (absent → the read returns `[]`). */
export interface HistoryDeps {
  /** D-120 audit log — backs `execution.recent` (`listRecent`) +
   *  `notification.recent` (`listActivitiesByAction('notification_fired')`).
   *  Absent → both return `[]`. */
  auditLog?: AuditLogStore;
  /** Durable history whose producer has not released delivery. Audit reads are unchanged. */
  heldNotificationIds?: () => ReadonlySet<string>;
  /** The server's own public address (`publicAddress.baseUrl('root')`), or null when it has
   *  none. A notice's `link_url` that starts with it points into the owner's app, so
   *  `notification.recent` also gives it as `ui_link_url`. Absent ⇒ only a link that is
   *  already in-app (`#…`) gets one. */
  ownerBaseUrl?: () => string | null;
  /** D-423 P3c — the sign-in code in one email (`mail-code-offer.ts`), for the card of the question that offers to type it.
   *  Absent ⇒ the card names the email and shows no digits. */
  emailedCodeIn?: (email: { readonly slug: string; readonly record_id: string }) => Promise<string | undefined>;
  /** D-270 — resolve one ask's "what will happen" rows. Absent ⇒ no ask carries
   *  `details` and every card renders exactly as it did before, which is the
   *  pre-D-270 behaviour and the deliberate fallback.
   *
   *  ⚠ Returns null per ask for everything it cannot honestly resolve; the
   *  handler never distinguishes those nulls, because the owner ruling is that
   *  an unresolvable case is just an ordinary card. */
  resolveAskDetails?: (ask: PendingAsk, shown?: boolean) => Promise<readonly ServerPendingAskDetail[] | null>;
  /** The held action's name as the owner knows it ("Send an email"), or null
   *  (`ask-card-action-name.ts`). Absent ⇒ no ask carries `action_name`. */
  nameAskAction?: (ask: PendingAsk) => string | null;
  /** D-336 slice N — the card in Chat of a held chat write's ask, or null
   *  (`createAskChatPlanFinder`). Absent ⇒ no ask carries `chat_plan`. */
  findAskChatPlan?: (ask: PendingAsk) => Promise<ServerPendingAsk['chat_plan'] | null>;
  /** D-410 slice 4a, part 2 — an AI automation's held call's case, and why it asks, or null
   *  (`createAskAiAutomationFinder`). Absent ⇒ no ask carries `ai_automation`. */
  findAskAiAutomation?: (ask: PendingAsk) => Promise<ServerPendingAsk['ai_automation'] | null>;
  /** D-410 slice 10, part 3 — a held batch's calls' cases, or null (`createHeldBatchCallsFinder`). Absent ⇒ no ask
   *  carries `held_batch`. */
  findHeldBatchCalls?: (ask: PendingAsk) => Promise<ServerPendingAsk['held_batch'] | null>;
  /** D-419 §5.11 — the running goals an ask's automation serves, by their words. Absent ⇒ no ask carries `goals`. */
  goalsOfAsk?: (ask: PendingAsk) => Promise<NonNullable<ServerPendingAsk['goals']>>;
  /** D-410 ruling 19 — the AI's advice on an ask, for an action the owner switched it on for, or null
   *  (`OwnerAskAdvisor.adviceOf`). Absent ⇒ no ask carries `advice`. */
  askAdviceOf?: (ask: PendingAsk) => ServerPendingAsk['advice'] | null;
  /** D-188 — is this ask an approval the owner's pause holds back until Resume
   *  (`pause-approval.ts askWaitsForResume`)? Absent ⇒ no ask carries `paused`. */
  askWaitsForResume?: (ask: PendingAsk) => Promise<boolean>;
  /** D-158 ask-store read — backs `notification.pending_asks`. Injected
   *  as a thunk over `NotificationBlock.listOpenAsks` so the handler
   *  never holds the ask store directly. Absent → returns `[]`. */
  listOpenAsks?: () => Promise<PendingAsk[]>;
  /** The reviews that wait for the owner, for a paired webclient or Browser Bridge: a title, a line about it and a link. */
  waitingReviews?: (client?: WsClient) => Promise<Array<{ proposal_id: string; asked: boolean; title: string; about?: string; created_at: number }>>;
  /** D-169 P2 Slice 3 — submit-answer funnel backing
   *  `notification.submitAnswer`. Injected as a thunk over
   *  `NotificationBlock.submitAnswer`; the wire layer closes over the
   *  `via: 'ui'` channel (the interactive inbound path) so the handler
   *  never names a channel or holds the block. Absent (partially-composed
   *  boot) → the rpc is a no-op that still resolves `{ ok: true }`.
   *  Resolves to what whoever answered is told when it changed nothing. */
  submitAnswer?: (ask_id: string, option_id: string, note?: string) => Promise<string | void>;
  /** D-335 slice Z — give the secret a browser step waits for (`browserSecrets.give`). True when
   *  a step took it. Absent ⇒ no step ever takes one. */
  giveSecret?: (ask_id: string, value: string, remember: boolean) => Promise<boolean>;
}

/** Parse a `notification_fired` activity row's JSON `detail` into the
 *  renderable body. Defensive — a malformed / absent `detail` degrades
 *  to an empty-text row rather than throwing, so one bad row never fails
 *  the whole historical fetch. */
const parseNotificationDetail = (
  detail: string | undefined,
): { title?: string; text: string; link_url?: string } => {
  if (!detail) return { text: '' };
  try {
    const parsed = JSON.parse(detail) as Record<string, unknown>;
    return {
      ...(typeof parsed.title === 'string' ? { title: parsed.title } : {}),
      text: typeof parsed.text === 'string' ? parsed.text : '',
      ...(typeof parsed.link_url === 'string'
        ? { link_url: parsed.link_url }
        : {}),
    };
  } catch {
    return { text: '' };
  }
};

/** D-169 P2 — recent recipe executions (N.5 #2). A trimmed projection of
 *  the D-120 `AuditEntry`. `error_category` carries the first error's
 *  code when the run produced errors. */
export const handleExecutionRecent = async (
  deps: HistoryDeps,
  req: { limit?: number; origin_actors?: ReadonlyArray<Actor> },
): Promise<{ executions: ServerRecentExecution[] }> => {
  if (!deps.auditLog) return { executions: [] };
  // D-161 P3 — the aggregate feed foregrounds the gold-path lane
  // (`user_self`+`system`) by default; an explicit `origin_actors` reaches
  // the agents (`contracted_user`) / reception (`anonymous`) lanes. A `[]` /
  // malformed filter sanitizes to undefined → the default foreground set,
  // never an empty feed (I-7: outside-actor rows are filtered from the
  // default view, never dropped — re-querying the lane returns them).
  const origin_actors =
    sanitizeTimelineOriginFilter(req.origin_actors) ?? TIMELINE_DEFAULT_ORIGIN_ACTORS;
  const rows = await deps.auditLog.listRecent(clampLimit(req.limit), { origin_actors });
  return {
    executions: rows.map((e) => {
      // D-161 P4 — provenance-honesty attribution, DERIVED from the SAME
      // audit row that feeds `origin_actor` below: the agent identity from
      // `execution_source`, the contract version from the `contract_snapshot`
      // the commit already carries (O-3 — render, not store). Defined ONLY
      // for an outside actor; a first-person row → `undefined` → field
      // omitted, so the foregrounded gold path stays unchanged (I-9) and an
      // agent's run never surfaces unattributed (I-10).
      const attribution = provenanceAttributionFromSource(
        e.execution_source,
        e.contract_snapshot,
      );
      return {
        run_id: e.run_id,
        recipe_id: e.recipe_id,
        status: e.commit_status,
        started_at: e.started_at,
        duration_ms: e.duration_ms,
        ...((e.errors ?? []).length > 0
          ? { error_category: (e.errors ?? [])[0]!.code }
          : {}),
        // D-161 P3 — the run's lane, derived from the audit row's write-actor
        // (`execution_source.actor`; absent → `'system'`). Lets the client
        // badge / group lanes it reached via an explicit `origin_actors`.
        origin_actor: e.execution_source?.actor ?? 'system',
        ...(attribution ? { attribution } : {}),
      };
    }),
  };
};

/** D-169 P2 — recent fired notifications (N.5 #3). Reads the activity log
 *  (already newest-first), filters to the `notification_fired` rows, and
 *  projects each row's JSON `detail` to the renderable body.
 *
 *  `listActivities()` is called without a limit because the store lists
 *  the whole activity table then slices in JS — so a pre-slice `limit`
 *  would cut the mixed-action stream BEFORE the `notification_fired`
 *  filter and under-return notifications under heavy non-notify activity.
 *  Filtering the full set then slicing to `limit` is correct and costs
 *  the same list-all work. The activity table is bounded by the D-120
 *  retention pruner; a dedicated indexed `listActivitiesByAction` read is
 *  a clean follow-on if notification volume ever makes this hot. */
/** The in-app address a notice's link names, or undefined when it names somewhere else.
 *
 *  Every owner notice builds its link the same way: the in-app route (`#views/…`), prefixed
 *  with the server's own public address when it has one (`saved-data-view-alert-runtime.ts`,
 *  `reception-turned-away-notice.ts`, …). So a link that IS a route, or is this server's
 *  address followed by one, is a place in the owner's app. ⛔ Matched against THIS server's
 *  address only — a link to another site that happens to carry a `#fragment` is not a route. */
export const noticeUiLink = (
  link_url: string | undefined,
  ownerBaseUrl: string | null | undefined,
): string | undefined => {
  if (link_url === undefined) return undefined;
  if (link_url.startsWith('#')) return link_url;
  if (typeof ownerBaseUrl !== 'string' || ownerBaseUrl === '') return undefined;
  const prefix = `${ownerBaseUrl.replace(/\/+$/, '')}/#`;
  return link_url.startsWith(prefix) ? link_url.slice(prefix.length - 1) : undefined;
};

export const handleNotificationRecent = async (
  deps: HistoryDeps,
  req: { limit?: number },
): Promise<{ notifications: ServerRecentNotification[] }> => {
  if (!deps.auditLog) return { notifications: [] };
  const all = await deps.auditLog.listActivities();
  const held = deps.heldNotificationIds?.();
  const rows = all
    .filter((a) => a.action === 'notification_fired' && !held?.has(a.activity_id))
    .slice(0, clampLimit(req.limit));
  let ownerBaseUrl: string | null = null;
  try {
    ownerBaseUrl = deps.ownerBaseUrl?.() ?? null;
  } catch {
    // No address ⇒ only links already in-app get a `ui_link_url`.
  }
  return {
    notifications: rows.map((a) => {
      const body = parseNotificationDetail(a.detail);
      const ui_link_url = noticeUiLink(body.link_url, ownerBaseUrl);
      return {
        id: a.activity_id,
        ...(body.title !== undefined ? { title: body.title } : {}),
        text: body.text,
        ...(body.link_url !== undefined ? { link_url: body.link_url } : {}),
        ...(ui_link_url !== undefined ? { ui_link_url } : {}),
        fired_at: a.timestamp,
      };
    }),
  };
};

/** D-270 — above this many open asks, the list omits detail rows entirely.
 *
 *  🔑 A CEILING ON A LIST THE LANDING PAGE NEVER HAD. `/ask` resolves one hold
 *  per page load; this endpoint returns every open ask and the card re-fetches,
 *  so resolution is a store round-trip per preflight ask per fetch. At an
 *  owner's real ask volume the cap is never reached; it exists so a pathological
 *  backlog degrades to the pre-D-270 card instead of to a slow one.
 *
 *  ⚠ Omission is SILENT and that is the ruling, not an oversight: an
 *  unresolvable case is just an ordinary card. */
export const PENDING_ASK_DETAIL_RESOLVE_MAX = 50;

/** D-169 P2 — currently-open asks (N.5 #4). The ask store returns
 *  oldest-first; this re-sorts newest-first to match the bridge bus
 *  buffer's prepend ordering so the seeded base + live `notification.ask`
 *  frames render in one consistent order. */
export const handlePendingAsks = async (
  deps: HistoryDeps, client?: WsClient,
): Promise<{ asks: ServerPendingAsk[] }> => {
  if (!deps.listOpenAsks) return { asks: [] };
  const open = (await deps.listOpenAsks()).filter(ask => !ask.delivery_group_id);
  const sorted = [...open].sort((a, b) => b.created_at - a.created_at);
  // D-270 — resolve the detail rows alongside the list.
  //
  // ⛔ BOUNDED, BECAUSE THIS IS A LIST AND THE LANDING PAGE WAS NOT. `/ask`
  // resolves ONE ask on one page load; this returns EVERY open ask and the card
  // re-fetches, so an unbounded resolve is one store round-trip per open ask per
  // fetch. Above the cap the rows are simply omitted — the cards stay correct
  // and fall back to prose, which is the same graceful shape as any other
  // unresolvable case.
  //
  // ⚠ The resolver itself returns null for a non-preflight ask BEFORE any read,
  // so the common case costs nothing even under the cap.
  const details = deps.resolveAskDetails !== undefined
    && sorted.length <= PENDING_ASK_DETAIL_RESOLVE_MAX
    ? await Promise.all(sorted.map(async (p) => {
      try {
        return await deps.resolveAskDetails!(p);
      } catch {
        // One unresolvable ask must never cost the owner the whole list.
        return null;
      }
    }))
    : undefined;
  // D-336 slice N — and each held chat write's card in Chat: one indexed read for a preflight
  // ask, none for the rest. One that cannot be read costs only its own link.
  const chatPlans = deps.findAskChatPlan !== undefined
    ? await Promise.all(sorted.map(async (p) => {
      try {
        return await deps.findAskChatPlan!(p);
      } catch {
        return null;
      }
    }))
    : undefined;
  // D-410 slice 4a, part 2 — and an AI automation's held call's case: one read for a preflight ask (part 5b, step 4: or
  // a lead's), none for the rest. One that cannot be read costs only its own case.
  const automations = deps.findAskAiAutomation !== undefined
    ? await Promise.all(sorted.map(async (p) => {
      try {
        return await deps.findAskAiAutomation!(p);
      } catch {
        return null;
      }
    }))
    : undefined;
  // D-410 ruling 19 — and the AI's advice on each, one stored read for an ask that has some. One that cannot be read
  // is shown without it.
  // D-410 slice 10, part 3 — and a held batch's calls' cases: reads for a held batch only. One that cannot be read
  // costs only its own list.
  const heldBatches = deps.findHeldBatchCalls !== undefined
    ? await Promise.all(sorted.map(async (p) => {
      try {
        return await deps.findHeldBatchCalls!(p);
      } catch {
        return null;
      }
    }))
    : null;
  // D-419 §5.11 — and the goals its automation serves. One that cannot be read is shown without them.
  const goals = deps.goalsOfAsk !== undefined
    ? await Promise.all(sorted.map((p) => deps.goalsOfAsk!(p).catch(() => [])))
    : undefined;
  const advice = deps.askAdviceOf !== undefined
    ? sorted.map((p) => {
      try {
        return deps.askAdviceOf!(p);
      } catch {
        return null;
      }
    })
    : undefined;
  // D-188 — and whether each waits for Resume: no read at all while the server runs, one for a
  // preflight ask while it is paused. One that cannot be read is shown as it was.
  const waits = deps.askWaitsForResume !== undefined
    ? await Promise.all(sorted.map(async (p) => {
      try {
        return await deps.askWaitsForResume!(p);
      } catch {
        return false;
      }
    }))
    : undefined;
  // D-423 P3c — and the sign-in code a yes types, read from its email now: for this answer alone, and kept nowhere. One that
  // cannot be read is shown without it.
  const emailCodes = deps.emailedCodeIn !== undefined
    ? await Promise.all(sorted.map(async (p) => {
      const email = typedFromOf(p).typed_from?.code_in;
      return email === undefined ? undefined : deps.emailedCodeIn!(email).catch(() => undefined);
    }))
    : undefined;
  const asks: ServerPendingAsk[] = sorted.map((p, i) => ({
      ask_id: p.ask_id,
      ...(p.message.title !== undefined ? { title: p.message.title } : {}),
      text: p.message.text,
      options: p.handler_kind === PREAPPROVAL_NOTIFICATION_HANDLER ? [] : p.options.map((o) => ({ id: o.id, label: o.label })),
      ...(p.handler_kind === PREAPPROVAL_NOTIFICATION_HANDLER
        && typeof p.handler_payload.proposal_id === 'string' && p.handler_payload.proposal_id.startsWith('pap_')
        ? { owner_review: { kind: 'preapproval' as const, proposal_id: p.handler_payload.proposal_id } } : {}),
      created_at: p.created_at,
      // D-234 § 234.3 — forwarded because THIS LITERAL IS THE FILTER. Every
      // other channel gets `link_url` off the message itself; the in-app card
      // only ever sees what is named here.
      ...(p.message.link_url !== undefined ? { link_url: p.message.link_url } : {}),
      // D-234 § 234.4e — and the note prompt, for the same reason as `link_url`:
      // this literal is the enumerating copier, so a field it does not NAME is
      // dropped. Without it the in-app card cannot know to collect a reason, and
      // a `'required'` ask would no-op every answer it sent.
      ...(p.note_prompt !== undefined ? { note_prompt: p.note_prompt } : {}),
      ...(p.body !== undefined ? { body: p.body } : {}),
      ...(p.resource_review ? { resource_review: p.resource_review } : {}),
      // D-270 — and the detail rows, named here for the same reason as the two
      // fields above: THIS LITERAL IS THE FILTER, so a field it does not name is
      // dropped however well the server resolved it.
      // ⛔ `length > 0`, NOT TRUTHINESS. An empty array is truthy in JS, so a
      // resolver returning `[]` would ship `details: []` — an empty block where
      // the contract says ABSENT means "render the ordinary card". The current
      // resolver returns null for that case; this guard is at the boundary that
      // states the rule, so a future resolver cannot break it quietly.
      ...(details?.[i]?.length ? { details: details[i] } : {}),
      // And the action's name, for the same reason again.
      ...actionNameOf(deps, p),
      // And the held chat write's card in Chat, for the same reason.
      ...(chatPlans?.[i] ? { chat_plan: chatPlans[i]! } : {}),
      // And the conversation "Worth remembering?" asks about, for the same reason.
      ...(p.handler_kind === EXECUTION_CASE_OFFER_ASK_KIND && typeof p.handler_payload.session_id === 'string'
        ? { chat_session_id: p.handler_payload.session_id } : {}),
      // D-410 slice 4a, part 2 — and an AI automation's held call's case and why it asks, for the same reason.
      ...(automations?.[i] ? { ai_automation: automations[i]! } : {}),
      // D-410 slice 10, part 3 — and a held batch's calls' cases, for the same reason.
      ...(heldBatches?.[i] ? { held_batch: heldBatches[i]! } : {}),
      // D-419 §5.11 — and the goals it serves, for the same reason.
      ...(goals?.[i]?.length ? { goals: goals[i] } : {}),
      // D-410 ruling 19 — and the AI's advice on it, for the same reason.
      ...(advice?.[i] ? { advice: advice[i]! } : {}),
      // D-335 slice Z — and what a secret ask asks for, so its card takes the value in a field of its
      // own: named here for the same reason again.
      ...secretPromptOf(p),
      // D-423 P3b — and where a number it types came from, for the same reason again; P3c — with the code a yes types.
      ...typedFromOf(p),
      ...(emailCodes?.[i] !== undefined ? { email_code: emailCodes[i] } : {}),
      // D-188 — and an approval the owner's pause holds back: the card says why and offers only
      // the answers that still work (declining), named here for the same reason again.
      ...(waits?.[i] === true
        ? {
            paused: {
              message: PAUSED_APPROVAL_REFUSAL,
              allowed_options: p.options.filter((o) => PAUSED_APPROVAL_ANSWERS.has(o.id)).map((o) => o.id),
            },
          }
        : {}),
    }));
  if (deps.waitingReviews) {
    for (const { proposal_id, asked, title, about, created_at } of await deps.waitingReviews(client)) {
      const said = (text: string): string => about === undefined ? text : `${about} ${text}`;
      const at = asks.findIndex(ask => ask.owner_review?.proposal_id === proposal_id);
      if (at >= 0) asks[at] = { ...asks[at]!, title, text: said(asks[at]!.text) };
      // A stable list key only. No notification or answer route exists for this row.
      else if (!asked) asks.push({ ask_id: proposal_id, title, created_at, text: said('Read what it would do, then decide.'),
        options: [], owner_review: { kind: 'preapproval', proposal_id } });
    }
    asks.sort((a, b) => b.created_at - a.created_at);
  }
  return { asks };
};

/** D-336 slice N — the card in Chat of a held chat write (D-329), for its ask: the plan its
 *  hold's run belongs to, while it still waits on that run. D-410 slice 10 — and for the notice of a call held for its
 *  time, that call's card. A preflight ask from anywhere else
 *  (a recipe run, an AI app over MCP) has no plan, so no card. `changeable` when that card can
 *  change the call before the yes: it takes a change to some argument (`editable_args`), and
 *  the reviewed arguments could be read, which the card needs. */
export const createAskChatPlanFinder = (
  plans: Pick<planApproval.PlanApprovalStore, 'findByHoldRun'>,
) => async (ask: PendingAsk): Promise<ServerPendingAsk['chat_plan'] | null> => {
  // D-410 slice 10 — the notice of a call held for its time leads to that call's card, which can change it before it
  // goes, with Go ahead now (§4.1: "or opens a reply to edit it, by its link").
  const notice = ask.handler_kind === AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND;
  // D-177 §N.15.9 (1c-b) — a round's one approval of several of the chat's own writes is their
  // group's card: found by its first hold.
  const [first, ...more] = notice ? [] : preflightAskHolds(ask);
  const run_id = notice ? noticeHoldRun(ask) : isPreflightApprovalKind(ask.handler_kind) ? first?.run_id : undefined;
  if (run_id === undefined) return null;
  // A lapsed hold's plan is cancelled, so it no longer waits either.
  const plan = await plans.findByHoldRun?.(run_id);
  if (plan === undefined || plan.status !== 'proposed') return null;
  // An approval of several takes no change to one of them.
  const changeable = more.length === 0
    && (plan.editable_args?.length ?? 0) > 0 && plan.args !== null && typeof plan.args === 'object';
  return { session_id: plan.session_id, plan_id: plan.plan_id, ...(changeable ? { changeable: true } : {}) };
};

/** D-410 slice 10 — the hold's run the notice of a call held for its time tells of: its payload's, as
 *  `ai-automation/notify-first.ts` raises it, read defensively (stored JSON). */
const noticeHoldRun = (ask: PendingAsk): string | undefined => {
  const run_id: unknown = ask.handler_payload.hold_run_id;
  return typeof run_id === 'string' && run_id !== '' ? run_id : undefined;
};

/** D-410 slice 4a, part 2 — what an AI automation's held call's ask is read from: its hold, its case, and (for its
 *  kind) the automation's log and the automation's name. */
export interface AskAiAutomationDeps {
  readonly getCheckpoint: (checkpoint_id: string) => Promise<Checkpoint | null>;
  readonly caseOf: (case_id: string) => {
    readonly chat_session_id: string | null; readonly life: { readonly handed_over: boolean };
  } | null;
  /** The log's entry for the held write the ask answers (`AiAutomationStore.actionByHold`). Absent: no kind. */
  readonly actionByHold?: (hold_run_id: string) => {
    readonly case_id: string; readonly tool_name: string; readonly grid?: GridDecision;
  } | null;
  /** The automation's dish's name, as its owner named it. */
  readonly automationName?: (automation_id: string) => string | undefined;
  /** D-410 slice 4b — a Chat's title as the owner knows it now: the case's name on its ask. Absent: not named. */
  readonly chatTitleOf?: (chat_session_id: string) => string | undefined;
  /** D-410 slice 10 — a call held for its time, kept as an item (`AiAutomationStore.notifyItem`): its notice's case,
   *  hold and time. Absent: a notice is shown as any ask. */
  readonly notifyItem?: (hold_run_id: string) => {
    readonly case_id: string; readonly checkpoint_id: string; readonly ask_id: string | null; readonly due_at: number | null;
  } | null;
}

/** The deps as the server composes them (`compose-listeners.ts`), its AI automation read when an ask is (it is composed
 *  after the history's deps). The automation's name is its dish's, as the owner named it; a recipe's only dish goes by
 *  the recipe's name (D-319). */
export const aiAutomationAskDeps = (deps: {
  readonly getCheckpoint: AskAiAutomationDeps['getCheckpoint'];
  readonly service: () => {
    caseOf(case_id: string): ReturnType<AskAiAutomationDeps['caseOf']>;
    actionByHold(hold_run_id: string): ReturnType<NonNullable<AskAiAutomationDeps['actionByHold']>>;
    notifyItem(hold_run_id: string): ReturnType<NonNullable<AskAiAutomationDeps['notifyItem']>>;
  } | undefined;
  readonly dishOf: (dish_id: string) => { readonly name: string; readonly recipe_id: string } | null | undefined;
  readonly recipeNameOf: (recipe_id: string) => string | undefined;
  readonly chatTitleOf?: (chat_session_id: string) => string | undefined;
}): AskAiAutomationDeps => ({
  getCheckpoint: deps.getCheckpoint,
  ...(deps.chatTitleOf !== undefined ? { chatTitleOf: deps.chatTitleOf } : {}),
  caseOf: (case_id) => deps.service()?.caseOf(case_id) ?? null,
  actionByHold: (hold_run_id) => deps.service()?.actionByHold(hold_run_id) ?? null,
  notifyItem: (hold_run_id) => deps.service()?.notifyItem(hold_run_id) ?? null,
  automationName: (dish_id) => {
    const dish = deps.dishOf(dish_id);
    if (dish === null || dish === undefined) return undefined;
    return dish.name !== '' ? dish.name : deps.recipeNameOf(dish.recipe_id);
  },
});

/** The case an ask's held call was made in, and the held write it answers (the hold's run). */
const readAskAiAutomation = async (deps: AskAiAutomationDeps, ask: PendingAsk): Promise<{
  readonly found: NonNullable<ServerPendingAsk['ai_automation']>; readonly hold_run_id: string;
} | null> => {
  if (ask.handler_kind !== PREFLIGHT_HANDLER_KIND || ask.handler_payload.batch_id !== undefined) return null;
  // A call's own ask names one hold: a round's gathered approval is another kind, turned away above.
  const [hold] = preflightAskHolds(ask);
  if (hold?.checkpoint_id === undefined) return null;
  const checkpoint = await deps.getCheckpoint(hold.checkpoint_id);
  const case_id = aiAutomationOf(checkpoint?.raw_op?.execution_source)?.case_id;
  const why = readRecordedAskRows(checkpoint?.preflight_context?.ai_automation_rows);
  if (checkpoint === null || case_id === undefined || why.length === 0) return null;
  const held = deps.caseOf(case_id);
  if (held === null) return null;
  const chat_session_id = held.chat_session_id ?? checkpoint.raw_op?.tier1_session_id;
  // Slice 4a, part 2's last step — its kind, as the automation's log decided the call: never in a case the owner
  // holds, where the AI only drafts, and only for the log's entry of this held write in this case.
  const action = held.life.handed_over ? null : deps.actionByHold?.(checkpoint.run_id) ?? null;
  const kind: AiAutomationAskKind | undefined = action !== null && action.case_id === case_id && action.grid !== undefined
    ? aiAutomationAskKind(action.grid, {
      tool: action.tool_name,
      ...withWords(tier1CallTitle(action.tool_name, {})),
      ...withName(deps.automationName?.(action.grid.automation_id)),
    })
    : undefined;
  // Slice 4b — the case by its Chat's name as it is now, and the record the call acts on (§17.1).
  const case_title = chat_session_id !== undefined && chat_session_id !== '' ? chatTitle(deps, chat_session_id) : undefined;
  const record = askRecordOf(checkpoint);
  return {
    found: {
      case_id,
      ...(chat_session_id !== undefined && chat_session_id !== '' ? { chat_session_id } : {}),
      ...(held.life.handed_over ? { handed_over: true as const } : {}),
      why,
      ...(kind !== undefined ? { kind } : {}),
      ...(case_title !== undefined ? { case_title } : {}),
      ...(record !== undefined ? { record } : {}),
    },
    hold_run_id: checkpoint.run_id,
  };
};

/** D-410 slice 4b — a Chat's title, on one line, or undefined when it has none or cannot be read: a name is display
 *  only, and never costs the ask. */
const chatTitle = (deps: AskAiAutomationDeps, chat_session_id: string): string | undefined => {
  try {
    const title = deps.chatTitleOf?.(chat_session_id)?.replace(/\s+/gu, ' ').trim();
    return title !== undefined && title !== '' ? title : undefined;
  } catch {
    return undefined;
  }
};

/** D-410 slice 4b — the record an AI automation's held call acts on, as its host wrote it into the call (§17.1): a
 *  reply's is the email it answers (`answers`, the case's, never the model's). Read defensively: stored JSON. A task
 *  names none; it makes its record only once approved. */
const askRecordOf = (checkpoint: Checkpoint): NonNullable<ServerPendingAsk['ai_automation']>['record'] => {
  if (checkpoint.raw_op?.tier1_tool !== AI_AUTOMATION_REPLY_TOOL) return undefined;
  const args: unknown = checkpoint.raw_op.op_args;
  const answers: unknown = args !== null && typeof args === 'object' ? (args as { answers?: unknown }).answers : undefined;
  if (answers === null || typeof answers !== 'object') return undefined;
  const { slug, record_id } = answers as { slug?: unknown; record_id?: unknown };
  return typeof slug === 'string' && slug !== '' && typeof record_id === 'string' && record_id !== ''
    ? { kind: 'email', slug, record_id } : undefined;
};
const withWords = (toolWords: string | undefined): { toolWords?: string } => toolWords !== undefined ? { toolWords } : {};
const withName = (automationName: string | undefined): { automationName?: string } =>
  automationName !== undefined ? { automationName } : {};

/** D-410 slice 4a, part 2 — an AI automation's held call, for its ask (§7, §15.5, §17.1): the case it was made in, as
 *  the hold recorded it (its source's case, the Chat it was made in, why it asks), whether the owner holds that case
 *  already, and the call's kind. Null for an approval of several, which lists no one call's reasons, for a call
 *  outside a case, and for a case that is no longer there: there is nothing left to take over.
 *  D-410 part 5b, step 4 — and a lead's ask (`readLeadAskAiAutomation`); slice 10, the notice of a call held for its
 *  time (`readNoticeAiAutomation`). */
export const createAskAiAutomationFinder = (deps: AskAiAutomationDeps) =>
  async (ask: PendingAsk): Promise<ServerPendingAsk['ai_automation'] | null> =>
    ask.handler_kind === AI_AUTOMATION_LEAD_ASK_KIND
      ? readLeadAskAiAutomation(deps, ask)
      : ask.handler_kind === AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND
        ? readNoticeAiAutomation(deps, ask)
        : ask.handler_kind === AI_AUTOMATION_ORDER_ASK_KIND
          ? readOrderAskAiAutomation(deps, ask)
          : (await readAskAiAutomation(deps, ask))?.found ?? null;

/** D-410 slice 10, part 3 — a batch an AI automation held past its limits (§17.1), for its card: each call's case as
 *  the case stands now (its Chat and that Chat's title), by the call's number in the ask's text, read from the call's
 *  hold as an ask of one call's is (`readAskAiAutomation`). A call whose hold or case is no longer there is left out;
 *  with none left, none. Its members are stored JSON, read defensively. */
export const createHeldBatchCallsFinder = (deps: AskAiAutomationDeps) =>
  async (ask: PendingAsk): Promise<ServerPendingAsk['held_batch'] | null> => {
    if (!isHeldBatchAsk(ask)) return null;
    const members: unknown = ask.handler_payload.members;
    if (!Array.isArray(members)) return null;
    const calls: Array<NonNullable<ServerPendingAsk['held_batch']>['calls'][number]> = [];
    for (const [index, member] of members.entries()) {
      const checkpoint_id: unknown = member !== null && typeof member === 'object'
        ? (member as { checkpoint_id?: unknown }).checkpoint_id : undefined;
      if (typeof checkpoint_id !== 'string' || checkpoint_id === '') continue;
      const checkpoint = await deps.getCheckpoint(checkpoint_id);
      const case_id = aiAutomationOf(checkpoint?.raw_op?.execution_source)?.case_id;
      if (checkpoint === null || case_id === undefined) continue;
      const held = deps.caseOf(case_id);
      if (held === null) continue;
      const chat_session_id = held.chat_session_id ?? checkpoint.raw_op?.tier1_session_id;
      const case_title = chat_session_id !== undefined && chat_session_id !== '' ? chatTitle(deps, chat_session_id) : undefined;
      calls.push({
        n: index + 1,
        case_id,
        ...(chat_session_id !== undefined && chat_session_id !== '' ? { chat_session_id } : {}),
        ...(case_title !== undefined ? { case_title } : {}),
      });
    }
    return calls.length > 0 ? { calls } : null;
  };

/** D-410 slice 10 — the notice of a call held for its time (§4.1, §15.5), for its card: the case its item keeps, as the
 *  case stands now (its Chat and that Chat's title, whether the owner holds it), the record its call acts on, and when
 *  it goes. It asks for no yes: no reasons and no kind, so approving every ask of one kind never reaches it. Its time is
 *  the item's only for the notice the item sent (an item's time starts as its notice goes out). Null for an item no
 *  longer kept (a deleted automation's) and for a case that is no longer there: it is shown as any ask, with its Stop. */
const readNoticeAiAutomation = async (deps: AskAiAutomationDeps, ask: PendingAsk): Promise<ServerPendingAsk['ai_automation'] | null> => {
  const hold_run_id = noticeHoldRun(ask);
  const item = hold_run_id === undefined ? null : deps.notifyItem?.(hold_run_id) ?? null;
  if (item === null) return null;
  const held = deps.caseOf(item.case_id);
  if (held === null) return null;
  const checkpoint = await deps.getCheckpoint(item.checkpoint_id);
  const chat_session_id = held.chat_session_id ?? checkpoint?.raw_op?.tier1_session_id;
  const case_title = chat_session_id !== undefined && chat_session_id !== '' ? chatTitle(deps, chat_session_id) : undefined;
  const record = checkpoint === null ? undefined : askRecordOf(checkpoint);
  return {
    case_id: item.case_id,
    ...(chat_session_id !== undefined && chat_session_id !== '' ? { chat_session_id } : {}),
    ...(held.life.handed_over ? { handed_over: true as const } : {}),
    why: [],
    ...(case_title !== undefined ? { case_title } : {}),
    ...(record !== undefined ? { record } : {}),
    notify_first: item.ask_id === ask.ask_id && item.due_at !== null ? { goes_at: item.due_at } : {},
  };
};

/** D-410 part 5b, step 4 — a lead's ask (§7.3), for its card: the case it asks about, as the case stands now (its Chat
 *  and that Chat's title, whether the owner holds it), so the card names the case, links its Chat and offers Take over
 *  as a held call's does. It holds no call: no reasons, no kind and no record. The case is the one its payload names
 *  (`ai-automation/lead.ts`), read defensively: stored JSON. Null for a case that is no longer there, whose answer does
 *  nothing (a deleted automation's). */
/** D-410 part 5d, step 4a — an order's ask (§7.6), for its card: the case it asks about, as the case stands now (whether
 *  the owner holds it), and a send's document, which the card links to its page in the app, where it is read before
 *  the yes. It holds no call: no reasons and no kind. Its case has no Chat, and its card no Take over. The payload is
 *  the order work's (`ai-automation/paid-documents.ts`), read defensively: stored JSON. Null for a case that is no
 *  longer there. */
const readOrderAskAiAutomation = (deps: AskAiAutomationDeps, ask: PendingAsk): ServerPendingAsk['ai_automation'] | null => {
  const payload = parseAiAutomationOrderAskPayload(ask.handler_payload);
  if (payload === null) return null;
  const held = deps.caseOf(payload.case_id);
  if (held === null) return null;
  return {
    case_id: payload.case_id,
    ...(held.life.handed_over ? { handed_over: true as const } : {}),
    order: true,
    why: [],
    ...(payload.artifact_ref !== undefined ? { record: { kind: 'file' as const, record_id: payload.artifact_ref } } : {}),
  };
};

const readLeadAskAiAutomation = (deps: AskAiAutomationDeps, ask: PendingAsk): ServerPendingAsk['ai_automation'] | null => {
  const case_id: unknown = ask.handler_payload.case_id;
  if (typeof case_id !== 'string' || case_id === '') return null;
  const held = deps.caseOf(case_id);
  if (held === null) return null;
  const chat_session_id = held.chat_session_id ?? '';
  const case_title = chat_session_id !== '' ? chatTitle(deps, chat_session_id) : undefined;
  return {
    case_id,
    ...(chat_session_id !== '' ? { chat_session_id } : {}),
    ...(held.life.handed_over ? { handed_over: true as const } : {}),
    lead: true,
    why: [],
    ...(case_title !== undefined ? { case_title } : {}),
  };
};

/** D-410 slice 4a, part 2's last step — an ask's kind and the held write it answers, read as its card's kind is, so
 *  approving every ask of one kind approves what the owner was shown (`ai_automation.asks.approve`). Null for an ask
 *  that has no kind. */
export const createAskKindReader = (deps: AskAiAutomationDeps) =>
  async (ask: PendingAsk): Promise<{ readonly kind: AiAutomationAskKind; readonly hold_run_id: string } | null> => {
    const read = await readAskAiAutomation(deps, ask);
    return read?.found.kind !== undefined ? { kind: read.found.kind, hold_run_id: read.hold_run_id } : null;
  };

/** D-335 slice Z — `{ secret_prompt }` for an ask for a browser step's secret, else nothing. */
const secretPromptOf = (ask: PendingAsk): { secret_prompt?: NonNullable<ServerPendingAsk['secret_prompt']> } => {
  if (ask.handler_kind !== BROWSER_SECRET_ASK_KIND) return {};
  const prompt = readBrowserSecretPrompt(ask.handler_payload);
  return prompt !== undefined ? { secret_prompt: prompt } : {};
};

const typedFromOf = (ask: PendingAsk): { typed_from?: TypedFrom } => {
  const typed_from = ask.handler_kind === PREFLIGHT_HANDLER_KIND || ask.handler_kind === BROWSER_SECRET_ASK_KIND
    ? readTypedFrom(ask.handler_payload.typed_from) : undefined;
  return typed_from !== undefined ? { typed_from } : {};
};

/** `{ action_name }` for an ask whose held action has a name, else nothing. A
 *  namer that throws names nothing rather than costing the owner the list. */
const actionNameOf = (deps: HistoryDeps, ask: PendingAsk): { action_name?: string } => {
  let name: string | null = null;
  try {
    name = deps.nameAskAction?.(ask) ?? null;
  } catch {
    name = null;
  }
  return name !== null && name.trim() !== '' ? { action_name: name } : {};
};

/** D-169 P2 Slice 3 — submit an answer to an open ask (N.5 #4 interactive
 *  approval card). Funnels into the notification block's `submitAnswer`
 *  (first-answer-wins dedup across surfaces, D-158 I-6). The block is a
 *  silent no-op on an unknown / already-answered ask or an option the ask
 *  never offered, so this always resolves `{ ok: true }`: the rpc
 *  acknowledges receipt, and the card converges via the
 *  `notification.ask_closed` bus frame + the next history re-fetch. It adds
 *  `changed_nothing` for an answer to a request that had closed with none
 *  (`answer-in-the-app.ts`). An
 *  absent `submitAnswer` dep (partially-composed boot) is a no-op that
 *  still resolves `{ ok: true }`, matching the read handlers' `[]`
 *  graceful-absent posture. */
export const handleSubmitAnswer = async (
  deps: HistoryDeps,
  req: { ask_id: string; option_id: string; note?: string },
): Promise<{ ok: true; changed_nothing?: string }> => {
  // Defensive shape guard (Codex Slice-3 LOW ×2): only forward well-formed,
  // non-empty string ids into the block. A malformed wire payload becomes a
  // no-op `{ ok: true }` rather than reaching the ask store with a bad key —
  // including a non-object `req` itself (`null` / `undefined` / a primitive),
  // which would otherwise throw on the `.ask_id` read instead of no-op'ing.
  // Typed callers are unaffected; the block separately no-ops an unknown /
  // already-answered ask or an option it never offered.
  const args = req as {
    ask_id?: unknown; option_id?: unknown; note?: unknown;
  } | null | undefined;
  if (
    deps.submitAnswer &&
    args != null &&
    typeof args.ask_id === 'string' &&
    args.ask_id !== '' &&
    typeof args.option_id === 'string' &&
    args.option_id !== ''
  ) {
    // D-234 § 234.4e — the note rides through UNVALIDATED beyond its type: the
    // BLOCK owns whether this ask invited one, the cap, and the required-ness.
    // Re-deciding any of that here would put the rule in two places, and the wire
    // layer cannot see `note_prompt` anyway.
    //
    // ⛔ OMITTED WHEN ABSENT, NEVER PASSED AS AN EXPLICIT `undefined`. Third time
    // this exact regression has been caught in this arc (ui-shared's `onAnswer`,
    // the Bridge's, now here): a call with a trailing `undefined` has arity 3, so
    // every `toHaveBeenCalledWith(a, b)` in the codebase goes red — and the
    // reason it MATTERS beyond tests is that a dep typed `(a, b) => …` may still
    // read `arguments.length`.
    const note = typeof args.note === 'string' && args.note !== '' ? args.note : undefined;
    const told = await (note === undefined
      ? deps.submitAnswer(args.ask_id, args.option_id)
      : deps.submitAnswer(args.ask_id, args.option_id, note));
    if (typeof told === 'string') return { ok: true, changed_nothing: told };
  }
  return { ok: true };
};

/** D-335 slice Z — give the secret a browser step waits for, from its ask's card. The value goes to
 *  the step and nowhere else: a malformed call is `{ given: false }`, never an error, since an
 *  error is where a request's arguments could be reported. */
export const handleGiveSecret = async (
  deps: HistoryDeps,
  req: { ask_id: string; value: string; remember?: boolean },
): Promise<{ given: boolean }> => {
  const args = req as { ask_id?: unknown; value?: unknown; remember?: unknown } | null | undefined;
  if (deps.giveSecret === undefined || args == null || typeof args.ask_id !== 'string' || args.ask_id === ''
    || typeof args.value !== 'string' || args.value === '' || args.value.length > BROWSER_SECRET_MAX_CHARS) {
    return { given: false };
  }
  return { given: await deps.giveSecret(args.ask_id, args.value, args.remember === true).catch(() => false) };
};

/** "Show hidden values" on a card: the rows of an approval that still waits, without covers, for this answer alone. */
export const handleAskHiddenValues = async (
  deps: Pick<HistoryDeps, 'listOpenAsks' | 'resolveAskDetails'>, args: { ask_id: string },
): Promise<{ details: readonly ServerPendingAskDetail[] | null }> => {
  const ask = (await deps.listOpenAsks?.())?.find(({ ask_id }) => ask_id === args?.ask_id);
  return { details: ask === undefined ? null : await deps.resolveAskDetails?.(ask, true).catch(() => null) ?? null };
};

type HistoryMethods =
  | 'execution.recent'
  | 'notification.recent'
  | 'notification.pending_asks'
  | 'notification.submitAnswer'
  | 'notification.giveSecret'
  | 'notification.askHiddenValues';

/** Compose the historical-view handler slice. Returns `undefined` when no
 *  deps are wired (the caller drops the slice); each handler self-gates
 *  per-source via the `[]` fallback so a partial `deps` still serves. */
export const makeHistoryHandlers = (
  deps: HistoryDeps | undefined,
): HandlerSlice<ServerRpcRegistry, HistoryMethods, WsClient> | undefined => {
  if (!deps) return undefined;
  return {
    methods: [
      'execution.recent',
      'notification.recent',
      'notification.pending_asks',
      'notification.submitAnswer',
      'notification.giveSecret',
      'notification.askHiddenValues',
    ],
    handlers: {
      'execution.recent': async (req) => handleExecutionRecent(deps, req),
      'notification.recent': async (req) => handleNotificationRecent(deps, req),
      'notification.pending_asks': async (_req, client) => handlePendingAsks(deps, client),
      'notification.submitAnswer': async (req) => handleSubmitAnswer(deps, req),
      'notification.giveSecret': async (req) => handleGiveSecret(deps, req),
      'notification.askHiddenValues': async (req) => handleAskHiddenValues(deps, req),
    },
  };
};
