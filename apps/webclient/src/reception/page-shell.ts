/** D-149 follow-on § A.9 — Reception page shell.
 *
 *  The § A.9 spine (`spine.ts`) and the five satellite Settings
 *  surfaces (`abuse-inbox.ts`, `authoring.ts`,
 *  `view-as-visitor.ts`, `templates.ts`,
 *  `launch-wizard.ts`) are all PURE PROJECTION modules — zero
 *  I/O, every `build*Model` a pure function of server-supplied state,
 *  every `build*Dispatch` a payload-shaper. Nothing rendered them and
 *  nothing called the `reception.*` rpc surface. This is that wiring
 *  layer — the one stateful piece that ties the projections to the WS
 *  conn + the broadcast bus.
 *
 *  ── What the shell owns ───────────────────────────────────────────
 *    - **State** — the current `ReceptionPageModel` (the § A.9 list +
 *      status header), the open per-endpoint detail, the Abuse Inbox
 *      subview, the Templates browser, the View-As-Visitor panel, the
 *      out-of-band status context, plus the in-flight / last-error
 *      bookkeeping. `getState()` snapshots it; `subscribe()` makes the
 *      shell observable so the renderer re-renders on every change.
 *    - **Rpc dispatch** — every action method builds its payload via a
 *      satellite's `build*Dispatch` builder, fires the corresponding
 *      `reception.*` rpc through the injected `call` conn, then refetches
 *      + re-projects. The renderer never touches the conn.
 *    - **Broadcast subscription** — on creation the shell subscribes to
 *      the two reception broadcast kinds. `reception.endpoint_changed`
 *      carries only `{ op, endpoint_id }` (no row), so the shell
 *      refetches `reception.endpoints.list` + re-runs
 *      `buildReceptionPageModel` (the spine has no single-row reducer,
 *      by design). `reception.emergency_disabled` carries enough to
 *      apply optimistically — the shell flips the status override + runs
 *      the spine's `reduceReceptionEmergencyDisabled`, then refetches
 *      for the authoritative state.
 *
 *  ── Dependency injection — why the shell does NOT own the WS client ─
 *  `apps/webclient/src/realtime/ws-client.ts` is fire-and-forget
 *  (`send()` only — no request/response correlation). The page shell
 *  needs typed request/response rpc, so it takes an injected `call`
 *  conn (`ReceptionConn`) — the host (the PWA runtime) wires the real
 *  correlation layer; tests inject a deterministic fake. The broadcast
 *  seam is the injected `subscribe` (exactly `BroadcastSubscriber['on']`
 *  — the host passes `subscriber.on`). The clock is injected too. So
 *  the shell stays I/O-free + fully unit-testable, like every other
 *  module under `apps/webclient/src/settings/`.
 *
 *  ── Templates ────────────────────────────────────────────────────
 *  The shell no longer owns a Templates browser satellite: the inline
 *  `state.templates` / `loadTemplates()` were retired when the standalone
 *  templates-browser modal (`templates-mount.ts`, fed by the
 *  route's own `reception.template.list` cache) became the live surface.
 *
 *  Spec: D-149 § A.9 + § A.10 + § A.20.1-A.20.6. */

import {
  RECEPTION_PAGE_SINGLETON_ENDPOINT_ID,
  RpcError,
  buildShareCards,
  type Conn,
  type EndpointSummary,
  type OutlookBookingCalendarOption,
  type OutlookBookingCalendarRef,
  type ReceptionEndpointCreateResult,
  type ReceptionEndpointKind,
  type ReceptionEndpointPreviewResult,
  type ReceptionEndpointRotateReason,
  type ReceptionEndpointRotateResult,
  type ReceptionEndpointSetCalendarCheckInput,
  type ReceptionEndpointsListResult,
  type ReceptionRpcMethodName,
  type ServerEvent,
  type ServerRpcRegistry,
  type ShareCardsInput,
} from '@recued/contracts';

import type {
  BroadcastListener,
  BroadcastSubscriber,
} from '../realtime/subscriber.js';

import {
  buildReceptionDisableDispatch,
  buildReceptionEmergencyDisableAllDispatch,
  buildReceptionEnableDispatch,
  buildReceptionEndpointDetailModel,
  buildReceptionExtendDispatch,
  buildReceptionPageModel,
  buildReceptionRevokeDispatch,
  buildReceptionRotateDispatch,
  isReceptionEndpointKindAvailable,
  reduceReceptionEmergencyDisabled,
  type ReceptionEndpointDetailModel,
  type ReceptionPageModel,
  type ReceptionStatusInput,
} from './spine.js';
import {
  buildAbuseInboxBanIpDispatch,
  buildAbuseInboxListDispatch,
  buildAbuseInboxUnbanIpDispatch,
  buildAbuseInboxSubviewModel,
  type AbuseInboxSubviewModel,
} from './abuse-inbox.js';
import {
  buildEndpointCreateDispatch,
  buildEndpointPreviewDispatch,
  type ReceptionEndpointCreateDispatch,
  type ReceptionEndpointPreviewDispatch,
  type ReceptionPageUpsertDispatch,
} from './authoring.js';
import {
  buildViewAsVisitorModel,
  previewDispatchArgsFromSummary,
  type ViewAsVisitorModel,
} from './view-as-visitor.js';
import type { LaunchWizardDispatchPlan } from './launch-wizard.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

// ════════════════════════════════════════════════════════════════
// Conn + broadcast wiring types
// ════════════════════════════════════════════════════════════════

/** Typed rpc dispatch narrowed to the `reception.*` method subset of
 *  the full `ServerRpcRegistry`. The host wires a real conn (the WS
 *  envelope sender + request/response correlation layer); tests inject
 *  a deterministic fake. `Pick`-ing the registry keeps the shell from
 *  depending on rpc methods it never calls. */
export type ReceptionConn = Conn<Pick<ServerRpcRegistry, ReceptionRpcMethodName>>;

/** The two broadcast kinds the shell subscribes to on creation. Exposed
 *  as a const so the host can confirm they are in
 *  `WEBCLIENT_DEFAULT_SUBSCRIPTIONS` + tests can assert the registration. */
export const RECEPTION_PAGE_SHELL_BROADCAST_KINDS = [
  'reception.endpoint_changed',
  'reception.emergency_disabled',
] as const;

// ════════════════════════════════════════════════════════════════
// State
// ════════════════════════════════════════════════════════════════

/** A captured rpc failure — code + message only. The renderer resolves
 *  the code to remediation copy through the satellites' closed-list
 *  `*_ERROR_COPY` registries (`RECEPTION_ERROR_COPY`,
 *  `ABUSE_INBOX_ERROR_COPY`, …); the shell stays copy-free. `code` is
 *  the `RpcError.code` for a typed rpc rejection, `'transport'` for a
 *  non-rpc throw (network drop, malformed response). */
export interface ReceptionPageShellError {
  readonly code: string;
  readonly message: string;
}

/** Result of `runLaunchWizard` — the § A.20.1 first-run flow's ordered
 *  substrate operations, executed. */
export interface LaunchWizardRunResult {
  /** Confirmed after an interrupted reply. No previously issued URL is available. */
  readonly recovered?: ReadonlyArray<{ kind: ReceptionEndpointKind; endpoint_id: string }>;
  readonly cancelled?: boolean;
  /** True after the page write is acknowledged; false if stopped before it. */
  readonly page_upserted: boolean;
  /** One entry per `LaunchWizardDispatchPlan` draft, in planner order —
   *  the kind + the `reception.endpoint.create` result (carrying the
   *  one-shot `share_url_once` the renderer captures via
   *  `setEndpointShare`). */
  readonly created: ReadonlyArray<{
    readonly kind: ReceptionEndpointKind;
    readonly result: ReceptionEndpointCreateResult;
  }>;
}

export interface LaunchWizardRunOptions {
  /** Stop future, unsent operations after the owner leaves the wizard. */
  shouldContinue?: () => boolean;
  /** Capture acknowledged results immediately, including one-shot URLs. */
  onProgress?: (progress: LaunchWizardRunResult) => void;
}

/** The full observable state of the Reception page. Every field is a
 *  satellite projection (or `null` until first loaded) — the shell never
 *  synthesises display state, it only holds the builders' output. */
export interface ReceptionPageShellState {
  readonly intake_details_supported?: boolean;
  readonly local_calendar_booking_supported?: boolean;
  readonly one_booking_at_a_time_supported?: boolean;
  readonly special_hours_supported?: boolean;
  readonly booking_closure_calendars?: ReceptionEndpointsListResult['booking_closure_calendars'];
  readonly booking_waitlist_supported?: boolean;
  readonly booking_intake_forms?: ReadonlyArray<{ endpoint_id: string; name: string }>;
  readonly outlook_booking_calendars?: readonly OutlookBookingCalendarOption[];
  readonly booking_team_mailboxes?: ReceptionEndpointsListResult['booking_team_mailboxes'];
  readonly booking_cover_supported?: boolean;
  /** § A.9 management spine — `null` until `loadPage()`. */
  readonly page: ReceptionPageModel | null;
  /** Open per-endpoint detail view — `null` when closed. */
  readonly detail: ReceptionEndpointDetailModel | null;
  /** The requested detail survives a failed access-log read so Refresh can
   * retry that endpoint. Absent on older injected shell snapshots. */
  readonly detail_endpoint_id?: string | null;
  /** § A.20.5 Abuse Inbox subview — `null` until `loadAbuseInbox()`. */
  readonly abuse_inbox: AbuseInboxSubviewModel | null;
  /** § A.20.2 View-As-Visitor panel — `null` until a preview runs. */
  readonly view_as_visitor: ViewAsVisitorModel | null;
  /** Out-of-band status context the page model is projected against —
   *  the exposure resolution's `/reception` public bit + the
   *  emergency-disable override + the resolved base URL. Seeded from
   *  `deps.initialStatus`; updated via `setStatus()` (exposure change)
   *  or the `reception.emergency_disabled` broadcast (override flip). */
  readonly status: ReceptionStatusInput;
  /** Last rpc failure — cleared at the start of every action; `null`
   *  after any success. */
  readonly last_error: ReceptionPageShellError | null;
  /** Only page changes invalidate an open page review. Other endpoint events are unrelated. */
  readonly pageChange?: number;
  /** True while one or more rpc round-trips are in flight. */
  readonly loading: boolean;
}

// ════════════════════════════════════════════════════════════════
// Shell interface + deps
// ════════════════════════════════════════════════════════════════

/** Injected dependencies. All I/O + the clock enter here so the shell
 *  itself stays pure + unit-testable. */
export interface ReceptionPageShellDeps {
  beginWizardWork?: () => () => void;
  /** Typed rpc dispatch over the `reception.*` method subset. */
  readonly call: ReceptionConn;
  /** Broadcast-bus subscription seam — exactly `BroadcastSubscriber['on']`.
   *  The host passes `subscriber.on`; the shell registers the two
   *  reception kinds on creation + tears them down on `dispose()`. */
  readonly subscribe: BroadcastSubscriber['on'];
  /** Clock seam — threaded into every `build*Model` projection. */
  readonly now: () => number;
  /** Initial out-of-band status context (see `ReceptionPageShellState.status`). */
  readonly initialStatus: ReceptionStatusInput;
}

/** The Reception page shell — a stateful, observable container wiring
 *  the spine + five satellite projections to the `reception.*` rpc
 *  surface + the broadcast subscription. */
export interface ReceptionPageShell {
  /** Snapshot the current state (a fresh object — safe for renderer
   *  reference-equality checks). */
  getState(): ReceptionPageShellState;
  /** Observe state changes — the listener fires with a fresh snapshot
   *  on every change. Returns an unsubscribe fn. */
  subscribe(listener: (state: ReceptionPageShellState) => void): () => void;
  /** Tear down the broadcast subscriptions. Idempotent. */
  dispose(): void;

  // ── Spine: list + status + lifecycle ────────────────────────────
  /** Fetch `reception.endpoints.list` + re-run `buildReceptionPageModel`. */
  loadPage(): Promise<void>;
  /** Replace the out-of-band status context (e.g. when the exposure
   *  resolution changes) + re-project the page model. Synchronous —
   *  no rpc. */
  setStatus(status: ReceptionStatusInput): void;
  enableEndpoint(endpoint_id: string): Promise<void>;
  disableEndpoint(endpoint_id: string): Promise<void>;
  setIntakeDetailsEnabled?(endpoint_id: string, enabled: boolean): Promise<void>;
  setSchedulingCalendarCheck?(endpoint_id: string, checked: boolean): Promise<void>;
  setOneBookingAtATime?(endpoint_id: string, checked: boolean): Promise<void>;
  setBookingIntakeForm?(endpoint_id: string, form: NonNullable<ReceptionEndpointSetCalendarCheckInput['pre_appointment_form']>): Promise<void>;
  setSchedulingSpecialHours?(endpoint_id: string, input: Pick<ReceptionEndpointSetCalendarCheckInput, 'special_hours' | 'closure_calendar'>): Promise<void>;
  setSchedulingTeam?(endpoint_id: string, team: NonNullable<ReceptionEndpointSetCalendarCheckInput['team']>): Promise<void>;
  bookingCover?: {
    review(input: import('@recued/contracts').BookingCoverScope): Promise<import('@recued/contracts').BookingCoverReview>;
    apply(input: import('@recued/contracts').BookingCoverApplyRequest): Promise<import('@recued/contracts').BookingCoverApplyResult>;
  };
  bookingWaitlist?: {
    view(endpointId: string, date?: string): Promise<import('@recued/contracts').BookingWaitlistView>;
    setEnabled(endpointId: string, enabled: boolean): Promise<{ ok: true }>;
    offer(endpointId: string, slot: import('@recued/contracts').BookingWaitlistSlot): Promise<import('@recued/contracts').BookingWaitlistOffer>;
    draftEmail?(input: ServerRpcRegistry['reception.booking_waitlist.draft_email']['request']): Promise<ServerRpcRegistry['reception.booking_waitlist.draft_email']['response']>;
  };
  setSchedulingOutlookCalendar?(endpoint_id: string, calendar: OutlookBookingCalendarRef | null): Promise<void>;
  revokeEndpoint(endpoint_id: string, reason?: string): Promise<void>;
  extendEndpoint(endpoint_id: string, new_expires_at: number | null): Promise<void>;
  /** Fire `reception.endpoint.rotate_token` + refetch the list. Returns
   *  the result — `share_url_once` is one-shot (the substrate never
   *  re-surfaces it), so the renderer captures it from the return value
   *  + registers it via `setEndpointShare`. The post-rotate list refetch
   *  is best-effort: a refetch failure is captured into `last_error` but
   *  never swallows the one-shot result. */
  rotateToken(
    endpoint_id: string,
    reason?: ReceptionEndpointRotateReason,
  ): Promise<ReceptionEndpointRotateResult>;
  emergencyDisableAll(reason?: string): Promise<void>;

  // ── Spine: per-endpoint detail ──────────────────────────────────
  /** Fetch `reception.endpoint.access_log` for `endpoint_id` + build the
   *  detail model (pairing the cached `EndpointSummary` + any share URL
   *  registered via `setEndpointShare`). */
  openDetail(endpoint_id: string): Promise<void>;
  closeDetail(): void;
  /** Register the one-shot share URL + copy for an endpoint so the next
   *  `openDetail` surfaces its § A.20.4 Share Cards. The renderer calls
   *  this after a `createEndpoint` / `rotateToken` while it still holds
   *  the never-re-readable `share_url_once`; the shell holds it (the
   *  share URL is genuinely one-shot — see the spine's DD#4). */
  setEndpointShare(endpoint_id: string, share: ShareCardsInput): void;

  // ── Satellite: authoring (preview → create) + page upsert ───────
  /** Owner-only suggestions for typed customer approval workflows. */
  approvalTargets?(): Promise<import('@recued/contracts').ApprovalWorkflowTargetsResult>;
  /** Fire `reception.endpoint.preview_draft` + project the result into
   *  the View-As-Visitor panel. Returns the result so the authoring
   *  flow can take the `preview_hash` for the create step. */
  runPreview(dispatch: ReceptionEndpointPreviewDispatch): Promise<ReceptionEndpointPreviewResult>;
  /** Fire `reception.endpoint.create` + refetch the list. Returns the
   *  result (carrying the one-shot `share_url_once`). */
  createEndpoint(dispatch: ReceptionEndpointCreateDispatch): Promise<ReceptionEndpointCreateResult>;
  /** Fire `reception.page.upsert` for the `reception_page` singleton +
   *  refetch the list. */
  upsertReceptionPage(dispatch: ReceptionPageUpsertDispatch): Promise<void>;

  // ── Satellite: View-As-Visitor ──────────────────────────────────
  /** Run `reception.endpoint.preview_draft` for an already-created
   *  endpoint (the detail-view "View as visitor" button) — looks the
   *  `EndpointSummary` up in the loaded list, projects it via
   *  `previewDispatchArgsFromSummary`. */
  previewEndpointAsVisitor(endpoint_id: string, intakeRequestType?: string): Promise<void>;
  closeViewAsVisitor(): void;

  // ── Satellite: Abuse Inbox ──────────────────────────────────────
  loadAbuseInbox(opts?: {
    since?: number;
    limit?: number;
    cluster_threshold?: number;
  }): Promise<void>;
  banIp(endpoint_id: string, source_ip_hash: string, reason?: string): Promise<void>;
  unbanIp(endpoint_id: string, source_ip_hash: string): Promise<void>;

  // ── Satellite: Launch Wizard orchestration ──────────────────────
  /** Execute a `LaunchWizardDispatchPlan` (built by the renderer via the
   *  launch-wizard satellite's `buildLaunchWizardDispatchPlan`): the
   *  `reception.page.upsert` first, then per draft in planner order
   *  preview → `buildEndpointCreateDispatch({ ...draft, preview_hash })`
   *  → create. Reusing the same unchanged plan resumes after acknowledged
   *  writes; progress callbacks retain partial one-shot results. Refetches
   *  the list after writes, including accepted departure. */
  runLaunchWizard(plan: LaunchWizardDispatchPlan, options?: LaunchWizardRunOptions): Promise<LaunchWizardRunResult>;
}

// ════════════════════════════════════════════════════════════════
// Factory
// ════════════════════════════════════════════════════════════════

export const createReceptionPageShell = (
  deps: ReceptionPageShellDeps,
): ReceptionPageShell => {
  // ── Internal state ────────────────────────────────────────────
  // The raw `reception.endpoints.list` result — `null` until first
  // loaded. Held separately from `state.page` so `setStatus` /
  // `reduceReceptionEmergencyDisabled` can re-project without a refetch.
  let endpoints: ReadonlyArray<EndpointSummary> | null = null;
  let state: ReceptionPageShellState = {
    page: null,
    detail: null,
    detail_endpoint_id: null,
    abuse_inbox: null,
    view_as_visitor: null,
    status: deps.initialStatus,
    last_error: null,
    loading: false,
  };
  let inflight = 0;
  /** Monotonic detail-request token (the DD#8 stale-response-guard pattern,
   *  mirrored from `mountReceptionRoute`'s `asksReloadGeneration`). R19 Slice
   *  4 routes the detail view, so `openDetail` / `closeDetail` now RE-MOUNT
   *  the spine over this LONG-LIVED shell — an in-flight `refetchDetail` can
   *  resolve AFTER a later `closeDetail` / `openDetail` (e.g. a Back nav while
   *  the access-log rpc is slow). Without this guard its trailing `setState`
   *  would repopulate `detail` on the now-list route. Bumped at the start of
   *  each `refetchDetail` + by `closeDetail`; a refetch writes only while its
   *  token is still current. */
  let detailRequestSeq = 0;
  let previewRequestSeq = 0;
  let detailLog: { endpoint_id: string; entries: ReadonlyArray<import('@recued/contracts').AccessLogEntry> } | null = null;
  /** Captured one-shot share URLs keyed by endpoint id — the share URL
   *  is never re-readable, so `openDetail` can only surface Share Cards
   *  when the renderer registered one via `setEndpointShare`. */
  const shareById = new Map<string, ShareCardsInput>();
  const wizardProgress = new WeakMap<LaunchWizardDispatchPlan, {
    signature: string;
    page_upserted: boolean;
    created: Array<LaunchWizardRunResult['created'][number]>;
    recovered: Array<{ kind: ReceptionEndpointKind; endpoint_id: string }>;
    requests: string[];
  }>();
  /** Last `loadAbuseInbox` options — replayed after a ban/unban so the
   *  refetched subview keeps the operator's window / threshold. */
  let lastAbuseOpts: { since?: number; limit?: number; cluster_threshold?: number } = {};
  const listeners = new Set<(s: ReceptionPageShellState) => void>();
  const unsubscribers: Array<() => void> = [];
  let disposed = false;

  // ── State plumbing ────────────────────────────────────────────
  const notify = (): void => {
    const snapshot: ReceptionPageShellState = { ...state };
    for (const listener of [...listeners]) {
      try {
        listener(snapshot);
      } catch {
        // Listener errors are isolated — one broken renderer must not
        // take down the notify loop (same discipline as the broadcast
        // subscriber's dispatch).
      }
    }
  };

  const setState = (partial: Partial<ReceptionPageShellState>): void => {
    state = { ...state, ...partial };
    notify();
  };

  const captureError = (err: unknown): void => {
    const code = err instanceof RpcError ? err.code : 'transport';
    const message = humanizeRpcError(err);
    setState({ last_error: { code, message } });
  };

  /** Wrap a user-initiated action: clear the prior error, raise the
   *  in-flight flag, capture + re-throw any failure. The caller's
   *  promise rejects on failure (so it can `catch`) AND `last_error` is
   *  set (so a renderer that only observes state still sees it). */
  const run = async <T>(fn: () => Promise<T>): Promise<T> => {
    inflight += 1;
    setState({ loading: true, last_error: null });
    try {
      return await fn();
    } catch (err) {
      captureError(err);
      throw err;
    } finally {
      inflight -= 1;
      if (inflight === 0) setState({ loading: false });
    }
  };

  // ── Projection ────────────────────────────────────────────────
  const computePage = (): ReceptionPageModel | null =>
    endpoints === null
      ? null
      : buildReceptionPageModel({
          endpoints,
          status: state.status,
          now: deps.now(),
        });

  // ── Private refetch helpers (no `run` wrap — called inside `run` by
  // the public methods, or by the broadcast handlers which catch their
  // own rejections) ─────────────────────────────────────────────────
  const refetchEndpoints = async (): Promise<void> => {
    const result = await deps.call('reception.endpoints.list');
    endpoints = result.endpoints;
    state = { ...state, local_calendar_booking_supported: result.local_calendar_booking_supported === true,
      intake_details_supported: result.intake_details_supported === true,
      one_booking_at_a_time_supported: result.one_booking_at_a_time_supported === true,
      special_hours_supported: result.special_hours_supported === true,
      booking_closure_calendars: result.booking_closure_calendars,
      booking_waitlist_supported: result.booking_waitlist_supported === true,
      booking_cover_supported: result.booking_cover_supported === true,
      booking_intake_forms: result.booking_intake_supported ? endpoints.flatMap(row =>
        row.kind === 'intake_form' && row.enabled && row.revoked_at === null
          && (row.expires_at === null || row.expires_at > deps.now())
          ? [{ endpoint_id: row.endpoint_id,
              name: typeof row.metadata.display_name === 'string' ? row.metadata.display_name : 'Intake form' }] : []) : undefined,
      outlook_booking_calendars: result.outlook_booking_calendars, booking_team_mailboxes: result.booking_team_mailboxes };
    const id = state.detail_endpoint_id;
    const summary = endpoints.find(row => row.endpoint_id === id);
    // Re-project lifecycle changes without another access-log read. A failed
    // log retry still retains its existing request/intent boundary.
    if (state.detail && id && detailLog?.endpoint_id === id) {
      if (summary) {
        const share = shareById.get(id);
        setState({ page: computePage(), detail: buildReceptionEndpointDetailModel({
          summary, access_log: detailLog.entries, ...(share ? { share } : {}), now: deps.now(),
        }) });
      } else {
        detailRequestSeq++; detailLog = null;
        setState({ page: computePage(), detail: null, detail_endpoint_id: null });
      }
    } else setState({ page: computePage() });
  };

  const refetchDetail = async (endpoint_id: string): Promise<void> => {
    // Claim this detail request; a later openDetail/closeDetail (a Slice 4
    // re-mount) bumps the token + invalidates this in-flight refetch's writes.
    const seq = ++detailRequestSeq;
    // The access-log rpc returns only the log; the row comes from the
    // cached endpoints list. Refetch the list first if it is not loaded.
    if (endpoints === null) await refetchEndpoints();
    const summary = endpoints?.find((e) => e.endpoint_id === endpoint_id);
    if (!summary) {
      // Endpoint not in the list (revoked + filtered out, or a stale id)
      // — clear the detail rather than throw; the renderer shows the
      // "not found" empty state. Skip if a newer request superseded us.
      if (seq === detailRequestSeq) setState({ detail: null, detail_endpoint_id: null });
      return;
    }
    const log = await deps.call('reception.endpoint.access_log', { endpoint_id });
    // A newer openDetail/closeDetail superseded this in-flight refetch (the
    // spine re-mounted over the shared long-lived shell) — drop the stale
    // write so it can't repopulate `detail` on the now-current view.
    if (disposed || seq !== detailRequestSeq) return;
    const currentSummary = endpoints?.find(row => row.endpoint_id === endpoint_id);
    if (!currentSummary) { detailLog = null; setState({ detail: null, detail_endpoint_id: null }); return; }
    detailLog = { endpoint_id, entries: log.entries };
    const share = shareById.get(endpoint_id);
    setState({
      detail: buildReceptionEndpointDetailModel({
        summary: currentSummary,
        access_log: log.entries,
        ...(share !== undefined ? { share } : {}),
        now: deps.now(),
      }),
    });
  };

  const refetchAbuseInbox = async (opts: {
    since?: number;
    limit?: number;
    cluster_threshold?: number;
  }): Promise<void> => {
    lastAbuseOpts = opts;
    const { op, ...payload } = buildAbuseInboxListDispatch(opts);
    const result = await deps.call(op, payload);
    setState({
      abuse_inbox: buildAbuseInboxSubviewModel({
        summary: result.summary,
        blocked: result.blocked,
        now: deps.now(),
      }),
    });
  };

  const runPreviewDraft = (
    dispatch: ReceptionEndpointPreviewDispatch,
  ): Promise<ReceptionEndpointPreviewResult> => {
    const { op, ...payload } = dispatch;
    return deps.call(op, payload);
  };

  // ── Broadcast handlers ────────────────────────────────────────
  const onEndpointChanged: BroadcastListener<'reception.endpoint_changed'> = (
    event,
  ): void => {
    if (event.endpoint_id === RECEPTION_PAGE_SINGLETON_ENDPOINT_ID) {
      setState({ pageChange: (state.pageChange ?? 0) + 1 });
    }
    // The broadcast carries only `{ op, endpoint_id }` — no row — so the
    // spine has no single-row reducer: refetch the list + re-project.
    // When the changed endpoint's detail view is open, refresh it too —
    // but CHAINED after the list refetch, never in parallel: `endpoints`
    // is already non-null (the detail is open ⇒ the page has loaded), so
    // a parallel `refetchDetail` would rebuild the detail row from the
    // stale cached summary before the fresh list lands. The `.catch`
    // captures any failure into `last_error` + keeps the floating
    // promise from surfacing an unhandled rejection.
    void refetchEndpoints()
      .then(() =>
        state.detail && state.detail.row.endpoint_id === event.endpoint_id
          ? refetchDetail(event.endpoint_id)
          : undefined,
      )
      .catch(captureError);
  };

  const onEmergencyDisabled: BroadcastListener<'reception.emergency_disabled'> = (
    _event,
  ): void => {
    setState({ pageChange: (state.pageChange ?? 0) + 1 });
    // Carries `disabled_count` + `reason` — enough to apply optimistically
    // via the spine reducer. Flip the status override + reduce the current
    // page model for instant feedback, then refetch for the authoritative
    // state (which re-projects from raw endpoints + the flipped status).
    const nextStatus: ReceptionStatusInput = {
      ...state.status,
      emergency_disabled: true,
    };
    const optimisticPage =
      state.page !== null ? reduceReceptionEmergencyDisabled(state.page) : null;
    state = { ...state, status: nextStatus, page: optimisticPage };
    notify();
    void refetchEndpoints().catch(captureError);
  };

  // Subscribe on creation — the shell owns the broadcast wiring.
  unsubscribers.push(deps.subscribe('reception.endpoint_changed', onEndpointChanged));
  unsubscribers.push(deps.subscribe('reception.emergency_disabled', onEmergencyDisabled));

  // ── Public surface ────────────────────────────────────────────
  return {
    getState: () => ({ ...state }),

    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    dispose: () => {
      if (disposed) return;
      disposed = true;
      detailLog = null;
      for (const off of unsubscribers) {
        try {
          off();
        } catch {
          // Unsubscribe errors are isolated — tear down the rest.
        }
      }
      unsubscribers.length = 0;
      listeners.clear();
    },

    // ── Spine: list + status + lifecycle ──────────────────────────
    loadPage: () => run(refetchEndpoints),

    setStatus: (status) => {
      state = { ...state, status, page: null };
      // Re-project against the new status (no-op page stays `null` if the
      // list has not loaded yet).
      state = { ...state, page: computePage() };
      notify();
    },

    enableEndpoint: (endpoint_id) =>
      run(async () => {
        const { op, ...payload } = buildReceptionEnableDispatch({ endpoint_id });
        await deps.call(op, payload);
        await refetchEndpoints();
      }),

    disableEndpoint: (endpoint_id) =>
      run(async () => {
        const { op, ...payload } = buildReceptionDisableDispatch({ endpoint_id });
        await deps.call(op, payload);
        await refetchEndpoints();
      }),

    setSchedulingCalendarCheck: (endpoint_id, check_local_calendar) =>
      run(async () => {
        await deps.call('reception.endpoint.set_calendar_check', { endpoint_id, check_local_calendar });
        await refetchEndpoints();
      }),

    setIntakeDetailsEnabled: (endpoint_id, allow_additional_details) =>
      run(async () => {
        await deps.call('reception.endpoint.set_intake_details', { endpoint_id, allow_additional_details });
        await refetchEndpoints();
      }),

    setOneBookingAtATime: (endpoint_id, one_booking_at_a_time) =>
      run(async () => {
        await deps.call('reception.endpoint.set_calendar_check', { endpoint_id, one_booking_at_a_time });
        await refetchEndpoints();
      }),

    setBookingIntakeForm: (endpoint_id, pre_appointment_form) =>
      run(async () => {
        try {
          await deps.call('reception.endpoint.set_calendar_check', { endpoint_id, pre_appointment_form });
        } catch (error) {
          if (error instanceof RpcError && error.code === 'booking_intake_changed') {
            await refetchEndpoints().catch(() => undefined);
          }
          throw error;
        }
        await refetchEndpoints();
      }),

    setSchedulingSpecialHours: (endpoint_id, availability) =>
      run(async () => {
        try {
          await deps.call('reception.endpoint.set_calendar_check', { endpoint_id, ...availability });
        } catch (error) {
          if (error instanceof RpcError && (error.code === 'special_hours_changed' || error.code === 'closure_calendar_changed')) {
            await refetchEndpoints().catch(() => undefined);
          }
          throw error;
        }
        await refetchEndpoints();
      }),

    setSchedulingTeam: (endpoint_id, team) =>
      run(async () => {
        try {
          await deps.call('reception.endpoint.set_calendar_check', { endpoint_id, team });
        } catch (error) {
          if (error instanceof RpcError && error.code === 'booking_team_changed') {
            await refetchEndpoints().catch(() => undefined);
          }
          throw error;
        }
        await refetchEndpoints();
      }),

    bookingCover: {
      review: input => deps.call('reception.booking_cover.review', input),
      apply: input => deps.call('reception.booking_cover.apply', input),
    },
    bookingWaitlist: {
      view: (endpoint_id, date) => deps.call('reception.booking_waitlist.get', { endpoint_id, ...(date ? { date } : {}) }),
      setEnabled: (endpoint_id, enabled) => deps.call('reception.booking_waitlist.set_enabled', { endpoint_id, enabled }),
      offer: (endpoint_id, { start_at, duration_minutes, waitlist_id }) =>
        deps.call('reception.booking_waitlist.offer', { endpoint_id, start_at, duration_minutes, waitlist_id }),
      draftEmail: input => deps.call('reception.booking_waitlist.draft_email', input),
    },

    setSchedulingOutlookCalendar: (endpoint_id, outlook_calendar) =>
      run(async () => {
        await deps.call('reception.endpoint.set_calendar_check', { endpoint_id, outlook_calendar });
        await refetchEndpoints();
      }),

    revokeEndpoint: (endpoint_id, reason) =>
      run(async () => {
        const { op, ...payload } = buildReceptionRevokeDispatch({
          endpoint_id,
          ...(reason !== undefined ? { reason } : {}),
        });
        await deps.call(op, payload);
        await refetchEndpoints();
      }),

    extendEndpoint: (endpoint_id, new_expires_at) =>
      run(async () => {
        const { op, ...payload } = buildReceptionExtendDispatch({
          endpoint_id,
          new_expires_at,
        });
        await deps.call(op, payload);
        await refetchEndpoints();
      }),

    rotateToken: (endpoint_id, reason) =>
      run(async () => {
        const { op, ...payload } = buildReceptionRotateDispatch({
          endpoint_id,
          ...(reason !== undefined ? { reason } : {}),
        });
        // `rotate_token` mints a fresh one-shot `share_url_once`. The
        // shell does not know the human share-card copy, so it does NOT
        // auto-cache — it RETURNS the result so the renderer captures it
        // + calls `setEndpointShare` with the kind-appropriate copy. The
        // post-rotate refetch is best-effort: a refetch failure is
        // captured into `last_error` but must NOT reject before the
        // caller receives the never-re-readable URL.
        const result = await deps.call(op, payload);
        await refetchEndpoints().catch(captureError);
        return result;
      }),

    emergencyDisableAll: (reason) =>
      run(async () => {
        const { op, ...payload } = buildReceptionEmergencyDisableAllDispatch({
          ...(reason !== undefined ? { reason } : {}),
        });
        await deps.call(op, payload);
        // Flip the local status override so the refetched page projects
        // the emergency-disabled header even before the broadcast lands.
        state = {
          ...state,
          status: { ...state.status, emergency_disabled: true },
        };
        await refetchEndpoints();
      }),

    // ── Spine: per-endpoint detail ────────────────────────────────
    openDetail: (endpoint_id) => {
      setState({ detail_endpoint_id: endpoint_id });
      return run(() => refetchDetail(endpoint_id));
    },

    closeDetail: () => {
      // Bump the detail token so an in-flight `refetchDetail` (started before
      // this close) drops its trailing write instead of repopulating `detail`
      // after the close — the R19 Slice 4 re-mount race over the shared shell.
      detailRequestSeq += 1;
      detailLog = null;
      setState({ detail: null, detail_endpoint_id: null });
    },

    setEndpointShare: (endpoint_id, share) => {
      shareById.set(endpoint_id, share);
      // The URL cannot be read again. Publish its cards into an already
      // open detail without relying on a broadcast or another network read.
      const detail = state.detail;
      if (detail?.row.endpoint_id === endpoint_id && isReceptionEndpointKindAvailable(detail.row.kind)) {
        setState({ detail: { ...detail, share_cards: buildShareCards(share), share_url_available: true } });
      }
    },

    // ── Satellite: authoring (preview → create) + page upsert ─────
    approvalTargets: () => run(() => deps.call('reception.approval.targets', undefined)),
    // Authoring owns its preview. Publishing it as the inventory's current
    // view would replace the just-created endpoint detail and its share URL.
    runPreview: (dispatch) => run(() => runPreviewDraft(dispatch)),

    createEndpoint: (dispatch) =>
      run(async () => {
        const { op, ...payload } = dispatch;
        const result = await deps.call(op, payload);
        // Best-effort refetch — `result.share_url_once` is one-shot, so a
        // post-create list-refetch failure must never reject before the
        // caller receives the create result (it is captured into
        // `last_error` instead).
        await refetchEndpoints().catch(captureError);
        return result;
      }),

    upsertReceptionPage: (dispatch) =>
      run(async () => {
        const { op, ...payload } = dispatch;
        await deps.call(op, payload, { replay: false });
        // Once saved, a failed inventory refresh must not invite a second write.
        await refetchEndpoints().catch(captureError);
      }),

    // ── Satellite: View-As-Visitor ────────────────────────────────
    previewEndpointAsVisitor: (endpoint_id, intakeRequestType) => {
      // The shell outlives the Endpoints mount. A retired read cannot replace the next view.
      const seq = ++previewRequestSeq;
      const current = () => !disposed && seq === previewRequestSeq;
      return run(async () => {
        try {
          if (endpoints === null) await refetchEndpoints();
          if (!current()) return;
          const summary = endpoints?.find((e) => e.endpoint_id === endpoint_id);
          if (!summary) {
            throw new RpcError(
              'endpoint_not_found',
              `reception page shell: endpoint '${endpoint_id}' is not in the loaded list — call loadPage() first`,
              404,
              'reception.endpoint.preview_draft',
            );
          }
          const dispatch = buildEndpointPreviewDispatch({
            ...previewDispatchArgsFromSummary(summary),
            ...(intakeRequestType !== undefined ? { intake_request_type: intakeRequestType } : {}),
          });
          const result = await runPreviewDraft(dispatch);
          if (current()) setState({ view_as_visitor: buildViewAsVisitorModel({ result, now: deps.now() }) });
        } catch (error) {
          if (current()) throw error;
        }
      });
    },

    closeViewAsVisitor: () => {
      previewRequestSeq += 1;
      if (state.view_as_visitor !== null) setState({ view_as_visitor: null });
    },

    // ── Satellite: Abuse Inbox ────────────────────────────────────
    loadAbuseInbox: (opts) => run(() => refetchAbuseInbox(opts ?? {})),

    banIp: (endpoint_id, source_ip_hash, reason) =>
      run(async () => {
        const { op, ...payload } = buildAbuseInboxBanIpDispatch({
          endpoint_id,
          source_ip_hash,
          ...(reason !== undefined ? { reason } : {}),
        });
        await deps.call(op, payload);
        await refetchAbuseInbox(lastAbuseOpts);
      }),

    unbanIp: (endpoint_id, source_ip_hash) =>
      run(async () => {
        const { op, ...payload } = buildAbuseInboxUnbanIpDispatch({
          endpoint_id,
          source_ip_hash,
        });
        await deps.call(op, payload);
        await refetchAbuseInbox(lastAbuseOpts);
      }),

    // ── Satellite: Launch Wizard orchestration ────────────────────
    runLaunchWizard: (plan, options = {}) => {
      const release = deps.beginWizardWork?.();
      return run(async () => {
        let progress = wizardProgress.get(plan);
        const signature = JSON.stringify(plan);
        if (progress && progress.signature !== signature)
          throw new Error('Setup has already started. Return to Endpoints to change these settings.');
        if (!progress) {
          const requests = plan.drafts.map(() => Array.from(crypto.getRandomValues(new Uint8Array(16)),
            byte => byte.toString(16).padStart(2, '0')).join(''));
          progress = { signature, page_upserted: false, created: [], recovered: [], requests };
          wizardProgress.set(plan, progress);
        }
        const snapshot = (): LaunchWizardRunResult => ({
          page_upserted: progress.page_upserted, created: [...progress.created],
          ...(progress.recovered.length ? { recovered: [...progress.recovered] } : {}),
        });
        const stopped = () => options.shouldContinue?.() === false;
        const finish = async (cancelled: boolean): Promise<LaunchWizardRunResult> => {
          if (!disposed && progress.page_upserted) await refetchEndpoints().catch(captureError);
          return { ...snapshot(), ...(cancelled ? { cancelled: true } : {}) };
        };
        if (stopped()) return finish(true);
        if (!progress.page_upserted) {
          const { op, ...payload } = plan.page_upsert;
          await deps.call(op, payload, { replay: false });
          progress.page_upserted = true;
          options.onProgress?.(snapshot());
        }
        for (let i = progress.created.length + progress.recovered.length; i < plan.drafts.length; i++) {
          const { draft, preview } = plan.drafts[i]!;
          const requestId = progress.requests[i]!;
          if (stopped()) return finish(true);
          const previewResult = await runPreviewDraft(preview);
          if (stopped()) return finish(true);
          const { op, ...payload } = buildEndpointCreateDispatch({
            kind: draft.kind, packet_declaration: draft.packet_declaration,
            metadata: draft.metadata, preview_hash: previewResult.preview_hash,
            ...(draft.expires_at !== undefined ? { expires_at: draft.expires_at } : {}),
          });
          try {
            const result = await deps.call(op, { ...payload, setup_request_id: requestId }, { replay: false });
            progress.created.push({ kind: draft.kind, result });
          } catch (err) {
            // The first write succeeded but its one-shot reply was lost. A
            // matching receipt completes this step without inventing a share.
            if (!(err instanceof RpcError) || err.code !== 'reception_setup_link_exists'
                || err.details?.setup_request_id !== requestId || typeof err.details.endpoint_id !== 'string'
                || !err.details.endpoint_id) throw err;
            progress.recovered.push({ kind: draft.kind, endpoint_id: err.details.endpoint_id });
          }
          options.onProgress?.(snapshot());
        }
        return finish(stopped());
      }).finally(() => release?.());
    },
  };
};
