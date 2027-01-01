/** One owner review for a concrete execution. Only the explicit decision
 * controls call decide; navigation, selection and refresh cannot approve. */
import type { Conn, PreapprovalDecision, PreapprovalDecisionRequest, PreapprovalInspection,
  PreapprovalContinuationRequest, PreapprovalMailFollowUpStop, PreapprovalReview, ReminderMailReference, ServerPendingAsk, ServerRpcRegistry } from '@recued/contracts';
import { parsePreapprovalContinuation, PREAPPROVAL_LIMITS, PREAPPROVAL_NEXT_RUN_ONLY, preapprovalRunComesAnyway, RpcError,
  safeGoogleCalendarEventUrl } from '@recued/contracts';
import { localUpdateUndoControl, hasLocalUpdateUndoWork } from './local-update-undo.js';
import { localChangesHref } from './local-change-sets-route.js';
import { createApprovalReviewLayout } from './review-layout.js';
import { MAIL_SEND_WORDS, reviewActions, reviewSelection, savedSelection } from './preapproval-members.js';
import { ACTION_STATE_WORDS, automationLeftOff, DECISION_WORDS, RUN_STATE_WORDS, RUN_WHEN_WORDS, runReasonWords, runStateWords } from './run-words.js';
import { RUN_REVIEW_STYLES } from './preapproval-styles.js';
import { followRun } from './run-follow.js';
import { hasLocalUpdateResources, type LocalChangeSetPrepare } from '@recued/contracts';
import { FORM_RENDERER_STYLES, MAIL_COMPOSE_STYLES, stampZone } from '@recued/ui-shared';
import { mountMailCompose, type MailComposeDeps, type MailComposeMount } from '../mail/mail-compose-host.js';
import { RUN_REVIEW_LABEL, RUN_REVIEW_LINK_ATTR, runReviewHref } from '../logs/run-review.js';
import type { WebclientReconnectSubscriber } from '../realtime/connection-status.js';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { mountReviewedRuns, preapprovalHref, rememberReviewedRun, reviewedRunsBackLink } from './reviewed-runs.js';

export { preapprovalHref } from './reviewed-runs.js';

/** Remove the approval on an already pre-approved rule, from the surface the
 *  owner armed it on — no trip through the review page.
 *
 *  🔑 THE GRANT IS READ FRESH, NEVER CARRIED IN THE ROW. `preapproval.revoke`
 *  CASes on `expected_revision`, and the automation list's `preapproval`
 *  projection carries only `{ proposal_id, future_execution_ref,
 *  execution_status }` — no grant id, and any revision cached into a list
 *  rendered minutes ago is exactly the stale one the CAS exists to reject. One
 *  `get` immediately before the revoke is both the only way to build the
 *  request and the correct way to build it.
 *
 *  ⚠ AN ALREADY-INACTIVE GRANT IS SUCCESS, NOT AN ERROR. The execution can have
 *  been revoked from the review page, expired, or fired between render and
 *  click. The owner asked for it gone; it is gone. Reporting a failure would
 *  push them to press again against a grant that no longer exists.
 *
 *  `requestId` is the caller's to keep STABLE across a retry — the repository
 *  dedupes on `(request_id, responder_key)` and refuses a reused key carrying
 *  different input, so a fresh uuid per attempt would turn a lost response into
 *  a second revocation attempt rather than a replay of the first. */
export const removePreapproval = async (
  call: Conn<ServerRpcRegistry>, proposalId: string, requestId: string,
): Promise<void> => {
  const state = await call('preapproval.get', { proposal_id: proposalId });
  const grant = state.grant;
  if (!grant || grant.status !== 'active') return;
  await call('preapproval.revoke', {
    grant_id: grant.grant_id, expected_revision: grant.revision, request_id: requestId,
  });
};

export const renderPreapprovalAsk = (doc: Document, ask: ServerPendingAsk): HTMLElement | null => {
  if (!ask.owner_review) return null;
  const card = doc.createElement('article'); card.className = 'rx-ask-card';
  card.setAttribute('data-recued-preapproval-ask', ask.ask_id);
  // By this class the list beside the card finds its name (2026-12-25: every such row read "Question").
  const title = doc.createElement('h3'); title.className = 'rx-ask-card-title'; title.textContent = ask.title ?? 'Approve in advance'; card.append(title);
  // Likewise: two emails to one person differ in their subject alone.
  const text = doc.createElement('p'); text.className = 'rx-ask-card-about'; text.textContent = ask.text; card.append(text);
  const link = doc.createElement('a'); link.href = preapprovalHref(ask.owner_review.proposal_id);
  link.textContent = 'Read and decide'; card.append(link);
  return card;
};

export const bootstrapPreapprovalRoute = (opts: {
  root: HTMLElement; document?: Document; proposalId?: string; call: Conn<ServerRpcRegistry>; now?: () => number;
  historyOwner?: object;
  onDecision?(): void;
  serverTimeZone?: () => string | undefined;
  openReceivedReply?(ref: ReminderMailReference): void;
  mailCompose?: MailComposeDeps;
  subscribe?: BroadcastSubscriber['on'];
  reconnect?: WebclientReconnectSubscriber;
}) => {
  const doc = opts.document ?? document; const now = opts.now ?? Date.now;
  const { proposalId } = opts;
  const historyOwner = opts.historyOwner ?? opts.call;
  if (!proposalId) return mountReviewedRuns({ root: opts.root, document: doc, owner: historyOwner, call: opts.call });

  const host = doc.createElement('section'); host.setAttribute('data-recued-preapproval-route', '');
  opts.root.append(host);
  let disposed = false, busy = false, writing = false, generation = 0;
  let composer: MailComposeMount | null = null;
  let openingComposer = false;
  let acknowledged = '';
  type ReviewMaterial = Omit<PreapprovalReview, 'challenge' | 'challenge_expires_at'>
    & Partial<Pick<PreapprovalReview, 'challenge' | 'challenge_expires_at'>>;
  let error = '', review: ReviewMaterial | null = null, inspection: PreapprovalInspection | null = null;
  let selection = new Set<string>();
  let pendingDecision: { request: PreapprovalDecisionRequest; expiresAt: number } | null = null;
  let needsStatus = false;
  /** What `error` says is that the last reading failed. */
  let unread = false;
  let selectionNotice = '';
  let localRefresh = false;
  let pendingRevoke: { grant_id: string; expected_revision: number; request_id: string } | null = null;
  let continuationTime = '';
  let continuationBaseline = '';
  let continuationForm: HTMLFormElement | null = null;
  let continuationInput: HTMLInputElement | null = null;
  let continuationSubmit: HTMLButtonElement | null = null;
  let pendingContinuation: { time: string; request: PreapprovalContinuationRequest } | null = null;
  let pendingAtomic: LocalChangeSetPrepare | null = null;
  const undoControls = new Map<string, HTMLElement>();
  const hasUndoWork = (): boolean => [...undoControls.values()].some(hasLocalUpdateUndoWork);
  const verificationMessages = new Map<string, string>();
  let pendingVerification: string | null = null;
  let loaded: Promise<void> = Promise.resolve();
  const expiry = (): 'review' | 'deadline' | null => {
    if (!review || inspection?.status !== 'awaiting_owner') return null;
    if (now() >= review.decision_deadline) return 'deadline';
    return !review.challenge || now() >= (review.challenge_expires_at ?? 0) ? 'review' : null;
  };
  let renderedExpiry: ReturnType<typeof expiry> = null;
  let undoSendDeadline: number | null = null;
  const acceptInspection = (next: PreapprovalInspection): void => {
    inspection = next;
    rememberReviewedRun(historyOwner, doc.defaultView, next);
    const pending = next.mail_undo_send;
    undoSendDeadline = pending && 'send_at' in pending ? now() + Math.max(0, pending.send_at - pending.server_now) : null;
  };
  const undoSendStatus = (): string => {
    const seconds = Math.ceil(((undoSendDeadline ?? now()) - now()) / 1_000);
    return seconds > 0 ? `Sending in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}` : 'Waiting to send';
  };
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => {
    const value = doc.createElement(tag); if (text !== undefined) value.textContent = text; return value;
  };
  const link = (label: string, href: string): HTMLAnchorElement => { const value = node('a', label); value.href = href; return value; };
  const runLink = (runId: string): HTMLAnchorElement | null => {
    const href = runReviewHref(runId, opts.proposalId === undefined ? {} : {
      returnToWorkspace: { surface: 'approvals', proposalId: opts.proposalId },
    });
    if (href === null) return null;
    const value = link(RUN_REVIEW_LABEL, href);
    value.setAttribute(RUN_REVIEW_LINK_ATTR, '');
    return value;
  };
  /** What no person can read, under the line it belongs to. It stays open while the page is drawn again. */
  const folded = (focus: string, ...lines: string[]): HTMLElement => {
    const details = node('details');
    details.className = 'run-technical';
    const summary = node('summary', 'Technical details');
    summary.dataset.reviewFocus = focus;
    details.append(summary, ...lines.map(line => node('p', line)));
    return details;
  };
  const reviewChanged = (cause: unknown): boolean => cause instanceof RpcError
    && ['preapproval_stale', 'preapproval_expired'].includes(cause.code);
  const stopLabel = (stop: PreapprovalMailFollowUpStop): string => stop.kind === 'review' ? 'Needs review' : 'Skipped';
  const mailStop = (value: PreapprovalInspection) => value.members.find(member => member.mail_follow_up_stop)?.mail_follow_up_stop;
  const date = (value: number, zone?: string): string => new Date(value).toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone, timeZoneName: 'short',
  });
  const button = (label: string, action: () => void, disabled = false, tone: 'default' | 'primary' = 'default'): HTMLButtonElement => {
    const value = node('button', label); value.type = 'button'; value.disabled = busy || !!acknowledged || disabled;
    value.dataset.reviewFocus = label;
    value.className = 'approval-review-button' + (tone === 'primary' ? ' approval-review-button-primary' : '');
    value.onclick = () => {
      if (disposed || busy || acknowledged || value.disabled || !host.contains(value)) return;
      value.focus({ preventScroll: true }); action();
    }; return value;
  };
  const changedSelection = (): boolean => review !== null && review.members.some(member => member.parent_member_id === null
    && selection.has(member.member_id) !== review!.selected_member_ids.includes(member.member_id));
  const refreshControl = node('button', 'Refresh'); refreshControl.type = 'button';
  refreshControl.className = 'approval-review-button'; refreshControl.dataset.reviewFocus = 'Refresh';
  refreshControl.onclick = () => { if (!disposed && !busy) void refresh(); };
  const historyLink = reviewedRunsBackLink(doc, historyOwner, proposalId);
  const frame = createApprovalReviewLayout(doc, host, {
    title: 'Run review', view: 'runs', refresh: refreshControl, historyLink,
  });
  host.classList.add('run-review');
  // "Undo Send" has 20 seconds. Its bar is a child of the page itself, so it stays in sight wherever the page is scrolled.
  const undoBar = node('div');
  undoBar.className = 'run-undo-send';
  undoBar.hidden = true;
  frame.summary.before(undoBar);
  const style = node('style', RUN_REVIEW_STYLES);
  const body = node('div');
  body.className = 'run-review-body';
  const shortcut = node('div');
  shortcut.className = 'run-review-shortcut';
  const shortcutText = node('strong');
  const shortcutWarning = node('span');
  const shortcutSummary = node('div');
  shortcutSummary.append(shortcutText, shortcutWarning);
  const shortcutButton = node('button');
  shortcutButton.type = 'button';
  shortcutButton.className = 'approval-review-button';
  shortcutButton.onclick = () => {
    frame.actions.focus({ preventScroll: true });
    frame.actions.scrollIntoView({ block: 'start' });
  };
  shortcut.append(shortcutSummary, shortcutButton);
  frame.actions.setAttribute('role', 'region');
  frame.actions.setAttribute('aria-label', 'Run controls');
  frame.actions.tabIndex = -1;
  body.append(shortcut, frame.content, frame.actions);
  host.append(style, body);
  const statusCheck = node('button');
  statusCheck.className = 'approval-review-button approval-review-button-primary';
  statusCheck.type = 'button';
  statusCheck.onclick = () => { if (host.contains(statusCheck)) void refresh(true); };
  const focusResult = (): void => {
    const target = host.contains(statusCheck) ? statusCheck : host.querySelector<HTMLElement>('[data-selection-saved]')
      ?? host.querySelector<HTMLElement>('[data-review-status]') ?? frame.heading;
    target.focus({ preventScroll: true });
    if (target.hasAttribute('data-review-status')) {
      host.scrollIntoView({ block: 'start' });
      target.scrollIntoView({ block: 'nearest' });
    } else (target.closest('.run-feedback') ?? target).scrollIntoView({ block: 'nearest' });
  };
  const openComposer = async (open: (compose: MailComposeMount) => boolean | Promise<boolean>, unavailable: string): Promise<void> => {
    if (!opts.mailCompose || openingComposer || composer?.state().dialog) return;
    openingComposer = true;
    try {
      if (!composer) {
        const style = node('style', FORM_RENDERER_STYLES + MAIL_COMPOSE_STYLES);
        const dialogHost = node('div');
        host.append(style, dialogHost);
        composer = mountMailCompose(dialogHost, opts.mailCompose);
      }
      await composer.refresh();
      if (!disposed && !await open(composer)) throw new Error(unavailable);
    } catch (cause) {
      if (!disposed) { error = cause instanceof Error ? cause.message : unavailable; render(); }
    } finally {
      openingComposer = false;
    }
  };
  const progress = node('p', 'Checking your request…'); progress.tabIndex = -1;
  progress.setAttribute('role', 'status'); progress.dataset.preapprovalProgress = '';
  const syncChildren = (target: HTMLElement, children: Node[]): void => {
    // Each container has at most one retained form/status node. Insert new
    // siblings around it without moving it: even moving a connected form can
    // blur a native date field and discard its partially edited segment.
    for (let index = 0; index < children.length; index++) {
      const child = children[index]!;
      if (child.parentNode === target) continue;
      const anchor = children.slice(index + 1).find(item => item.parentNode === target) ?? null;
      target.insertBefore(child, anchor);
    }
    for (const child of [...target.childNodes]) if (!children.includes(child)) child.remove();
  };
  const render = (): void => {
    if (disposed) return;
    const active = doc.activeElement as HTMLElement | null;
    const opened = new Set([...host.querySelectorAll('details[open] > summary[data-review-focus]')]
      .map(item => item.getAttribute('data-review-focus')));
    const focusedUndo = active && [...undoControls.values()].some(control => control.contains(active)) ? active : null;
    const undoScroll = [...undoControls.values()].flatMap(control => [...control.querySelectorAll<HTMLElement>('pre')].map(element => ({ element, top: element.scrollTop, left: element.scrollLeft })));
    const focused = active && host.contains(active) ? active.dataset.reviewFocus : undefined;
    const verificationFocus = active && host.contains(active) ? active.dataset.preapprovalVerifyFocus : undefined;
    const resourceScroll = [...host.querySelectorAll<HTMLElement>('[data-preapproval-resource-review]')].map(element => ({
      id: element.dataset.preapprovalResourceReview, text: element.textContent,
      top: element.scrollTop, left: element.scrollLeft, focused: active === element,
    }));
    const scroll = new Map<Element, [number, number]>();
    for (let parent: Element | null = host; parent; parent = parent.parentElement) {
      if (parent.scrollTop || parent.scrollLeft) scroll.set(parent, [parent.scrollTop, parent.scrollLeft]);
    }
    const queued = { undo: [] as Node[], summary: [] as Node[], content: [] as Node[], actions: [] as Node[] };
    const layout = {
      summary: { append: (...items: Node[]) => queued.summary.push(...items) },
      content: { append: (...items: Node[]) => queued.content.push(...items) },
      actions: { append: (...items: Node[]) => queued.actions.push(...items) },
    };
    const reviewedActions: HTMLElement[] = [];
    const pending = inspection?.status === 'awaiting_owner';
    shortcut.hidden = !pending || !review;
    frame.heading.textContent = review?.recipe.display_name ?? inspection?.retired_review?.recipe_name ?? inspection?.run_title ?? 'Run review';
    refreshControl.textContent = busy ? 'Loading…' : 'Refresh';
    refreshControl.setAttribute('aria-disabled', String(busy));
    refreshControl.setAttribute('aria-busy', String(busy));
    host.setAttribute('aria-busy', String(busy));
    renderedExpiry = expiry();
    const feedback = node('div');
    feedback.className = 'run-feedback';
    if (writing || localRefresh) feedback.append(progress);
    else if (busy) { const loading = node('p', 'Loading this review…'); loading.setAttribute('role', 'status'); layout.summary.append(loading); }
    if (acknowledged) { const saved = node('p', acknowledged); saved.setAttribute('role', 'status'); feedback.append(saved); }
    if (error) { const message = node('p', error); message.setAttribute('role', 'alert'); feedback.append(message); }
    if (!busy && (needsStatus || acknowledged || expiry())) {
      if (renderedExpiry === 'deadline') feedback.append(node('p', 'The decision deadline has passed. Check the current run status.'));
      else if (renderedExpiry === 'review' && !needsStatus && !acknowledged) {
        feedback.append(node('p', 'This review expired. Refresh it before deciding.'));
      }
      statusCheck.textContent = renderedExpiry === 'review' && !needsStatus && !acknowledged ? 'Refresh review' : 'Check status';
      feedback.append(statusCheck);
    }
    if (feedback.childElementCount) (pending ? layout.actions : layout.summary).append(feedback);
    try {
      const replacement = inspection?.scheduled_mail_replacement;
      const undoSend = inspection?.mail_undo_send;
      if (undoSend) {
        const openDraft = (id: string): void => {
          void openComposer(compose => compose.openSaved(id, () => !disposed, undefined, undefined, true), 'Open the restored message from Drafts.');
        };
        if ('draft_id' in undoSend) {
          if (opts.mailCompose) layout.summary.append(button('Open draft', () => openDraft(undoSend.draft_id)));
        } else {
          queued.undo.push(button('Undo Send', () => {
            let draftId: string | undefined;
            // A decision: the page goes to its start, where a refusal says that the email could not be stopped any more.
            void mutate(async () => {
              try { draftId = (await opts.call('preapproval.undo_mail', { proposal_id: opts.proposalId! })).draft_id; }
              catch (cause) {
                await load().catch(() => {});
                throw cause;
              }
            }, 'Send undone. Draft saved.', 'decision').then(() => { if (!disposed && draftId) openDraft(draftId); });
          }, false, 'primary'));
        }
      }
      // The page a person lands on with "Give me 20 seconds to undo sending": it is about their email, not about a run.
      const ownEmail = review?.activation.kind === 'mail_undo_send';
      // After a no nothing was done, and what a yes would have meant says nothing any more.
      const refused = inspection?.decision != null && inspection.decision.decision !== 'approve';
      if (inspection) {
        const stopped = mailStop(inspection);
        const waiting = undoSend && 'send_at' in undoSend;
        const state = node('p', undoSend ? waiting ? undoSendStatus() : 'Send undone. Draft saved.'
          : pending && (needsStatus || acknowledged) ? 'Status needs checking'
          : ownEmail && !stopped && MAIL_SEND_WORDS[inspection.execution_status]
            || (stopped ? stopLabel(stopped) : runStateWords(inspection)));
        state.tabIndex = -1;
        state.setAttribute('role', waiting ? 'timer' : 'status');
        if (waiting) state.dataset.mailUndoCountdown = '';
        state.setAttribute('data-review-status', stopped ? stopped.kind === 'review' ? 'needs_review' : 'skipped' : inspection.execution_status);
        // The time stands before its button: the page puts the focus on it, and Tab goes on to "Undo Send".
        if (waiting) queued.undo.unshift(state); else layout.summary.append(state);
        // What became of a scheduled email whose change was refused is told below.
        if (inspection.status_reason && !stopped && !undoSend && !(replacement && refused)) {
          const reason = runReasonWords({ ...inspection, status_reason: inspection.status_reason }, review?.activation.kind);
          layout.summary.append(node('p', reason.text), ...(reason.code === undefined ? [] : [folded('reason', reason.code)]));
        }
        const leftOff = review && automationLeftOff(inspection, review.activation);
        if (leftOff) layout.summary.append(node('p', leftOff.text), link('Open the automation', leftOff.href));
        if (inspection.decision) {
          const { decision, decided_at } = inspection.decision;
          layout.summary.append(node('p', `${DECISION_WORDS[decision]} · ${date(decided_at)}`));
        }
        if (inspection.retired_review) layout.summary.append(node('p', `This stopped being valid on ${date(inspection.retired_review.at)}. What you decided and what was done stay here.`));
        if (replacement && inspection.status !== 'approved') {
          layout.summary.append(link('Original scheduled email', preapprovalHref(replacement.original_proposal_id)));
          if (inspection.status === 'awaiting_owner' && replacement.original_pending) {
            layout.summary.append(node('p', 'The original email stays scheduled until you approve these changes.'));
          } else {
            const original = replacement.original_status;
            const state = replacement.original_pending ? 'Still scheduled'
              : original ? MAIL_SEND_WORDS[original] ?? RUN_STATE_WORDS[original] : 'Unavailable';
            layout.summary.append(node('p', `Original email: ${state}. Your changes are saved in Drafts.`));
            if (opts.mailCompose) layout.actions.append(button('Open saved draft', () => {
              void openComposer(compose => compose.openSaved(replacement.draft_id, () => !disposed), 'The edited draft could not be opened.');
            }));
          }
        }
      }
      if (review) {
        if (review.continuation) {
          layout.content.append(node('p', 'This continues an earlier run. The unfinished changes below need a new decision.'),
            link('Original review', preapprovalHref(review.continuation.proposal_id)));
          if (review.continuation.completed.length) {
            layout.content.append(node('h2', 'Completed earlier'));
            const completed = node('ul'); completed.setAttribute('data-preapproval-completed', '');
            for (const item of review.continuation.completed) {
              const row = node('li', item.label + ' · ');
              row.append(link('Original review', preapprovalHref(item.proposal_id)));
              const run = item.run_id ? runLink(item.run_id) : null;
              if (run) row.append(doc.createTextNode(' '), run);
              row.append(folded(`completed:${item.member_id}`, `Receipt ${item.commit_id ?? item.action_ref}`));
              completed.append(row);
            }
            layout.content.append(completed);
          }
        }
        const scope = reviewSelection(review, selection);
        const expired = renderedExpiry;
        const locked = needsStatus || !!acknowledged || expired === 'deadline';
        const who = review.requested_through;
        const facts = node('dl');
        facts.className = 'run-review-facts';
        const fact = (label: string, text: string): void => {
          const pair = node('div');
          pair.append(node('dt', label), node('dd', text));
          facts.append(pair);
        };
        fact('Asked for by', [who.display_name, who.credential_label].filter(Boolean).join(' · '));
        if (review.activation.kind !== 'mail_undo_send') {
          if (review.scheduled_for !== null) fact('Scheduled for', date(review.scheduled_for, review.time_zone));
          else fact('When', RUN_WHEN_WORDS[review.activation.kind]);
        }
        if (pending && !acknowledged) {
          fact(expired === 'deadline' ? 'Decision deadline passed' : 'Decide by', date(review.decision_deadline, review.time_zone));
          fact('Must start by', date(review.dispatch_deadline, review.time_zone));
        }
        layout.summary.append(facts);
        if (who.contract_id) layout.summary.append(folded('contract', `Contract: ${who.contract_id}`));
        if (pending && !acknowledged && preapprovalRunComesAnyway(review.activation.kind)) {
          layout.summary.append(node('p', PREAPPROVAL_NEXT_RUN_ONLY));
        }
        if (!refused) for (const note of review.interaction_notes) layout.summary.append(node('p', note));
        const members = reviewActions(doc, review, scope, {
          disabled: busy || locked,
          change: pending && !review.continuation ? (check, id) => {
            if (disposed || busy || locked || check.disabled || !host.contains(check)) return;
            if (check.checked) selection.add(id); else selection.delete(id);
            selectionNotice = '';
            render();
            host.querySelector<HTMLInputElement>(`[data-preapproval-member="${CSS.escape(id)}"]`)?.focus();
          } : undefined,
        });
        if (pending) {
          layout.content.append(node('h2', 'Actions'), ...members);
          const heading = node('h2', 'Your decision');
          const count = node('strong', scope.count);
          const selectionInfo = node('div');
          selectionInfo.className = 'run-selection';
          selectionInfo.setAttribute('role', 'status');
          selectionInfo.append(count);
          if (scope.required) selectionInfo.append(node('span', `+ ${scope.required} required ${scope.required === 1 ? 'step' : 'steps'}`));
          if (scope.warning) {
            const warning = node('p', scope.warning);
            warning.className = 'run-warning';
            selectionInfo.append(warning);
          }
          layout.actions.append(heading, selectionInfo);
          shortcutText.textContent = (scope.dirty ? 'Draft · ' : '') + scope.count;
          shortcutWarning.textContent = scope.warning;
          shortcutButton.textContent = needsStatus || acknowledged ? 'Status' : scope.dirty ? 'Selection' : 'Decision';
          if (!acknowledged && !needsStatus && !expired) {
            if (scope.dirty) {
              layout.actions.append(node('p', selection.size === 0
                ? 'Select at least one action or restore the saved selection.'
                : 'Unsaved changes. Save the selection before deciding. Saving does not approve this run.'));
            } else {
              layout.actions.append(node('p', review.coverage === 'complete'
                ? 'One yes covers everything listed here, including any required steps.'
                : 'This does not cover everything. Actions outside the selection still need separate approval.'));
            }
          }
          if (selectionNotice && !scope.dirty && !expired && !error && !busy && !acknowledged) {
            const note = node('p', selectionNotice);
            note.setAttribute('role', 'status');
            note.dataset.selectionSaved = '';
            note.tabIndex = -1;
            layout.actions.append(note);
          }
          if (scope.dirty) {
            layout.actions.append(button('Save selection', () => {
              void mutate(async () => {
                await opts.call('preapproval.select', { proposal_id: review!.proposal_id, expected_revision: review!.revision, member_ids: [...selection] });
                pendingDecision = null;
              }, 'Selection saved. Check the current status before deciding.', 'selection');
            }, locked || !!expired || selection.size === 0, 'primary'), button('Restore saved selection', () => {
              selection = savedSelection(review!);
              selectionNotice = 'Saved selection restored.';
              render();
              focusResult();
            }, locked));
          }
          const decide = (decision: PreapprovalDecision): void => {
            if (!review?.challenge || busy || needsStatus || acknowledged || changedSelection() || expiry()) return;
            // A retry of a still-valid request must be identical, including its
            // proof. After a read confirms the run is still pending, the old
            // proof can expire even while the freshly loaded one remains valid.
            if (!pendingDecision || pendingDecision.request.decision !== decision
              || pendingDecision.request.expected_revision !== review.revision || pendingDecision.expiresAt <= now()) {
              pendingDecision = {
                expiresAt: review.challenge_expires_at!,
                request: { proposal_id: review.proposal_id, expected_revision: review.revision,
                  review_digest: review.review_digest, challenge: review.challenge, decision, request_id: crypto.randomUUID() },
              };
            }
            const request = pendingDecision.request;
            void mutate(async () => {
              try { await opts.call('preapproval.decide', request); }
              catch (cause) {
                const rejected = cause instanceof RpcError && cause.code === 'preapproval_invalid_proof';
                if (rejected) pendingDecision = null;
                if (replacement && (reviewChanged(cause) || rejected)) await load().catch(() => {});
                throw cause;
              }
              opts.onDecision?.();
            }, 'Your decision was saved. Refresh to load its current status.', 'decision');
          };
          const approveLabel = replacement ? 'Approve and replace scheduled email'
            : review.activation.kind === 'mail_undo_send' ? 'Approve send'
            : review.activation.kind === 'one_shot' || review.activation.kind === 'next_schedule'
              ? 'Say yes and schedule it' : 'Say yes and set it up';
          const blocked = scope.dirty || !!expired || locked;
          layout.actions.append(button(approveLabel, () => decide('approve'),
            blocked || replacement?.original_pending === false, blocked ? 'default' : 'primary'));
          const decline = button('Decline', () => decide('deny'), blocked);
          decline.classList.add('run-secondary');
          layout.actions.append(decline);
          if (review.activation.kind === 'one_shot' && !review.continuation
            && review.coverage === 'complete' && review.selected_member_ids.length === review.members.length
            && review.members.length > 0 && review.members.every(member => !member.parent_member_id && !member.conditional
              && member.required_child_ids.length === 0 && member.resource_review && hasLocalUpdateResources(member.resource_review))) {
            layout.actions.append(button('Make these changes now, together…', () => {
              void mutate(async () => {
                pendingAtomic ??= { proposal_id: opts.proposalId!, request_id: crypto.randomUUID() };
                const next = await opts.call('local_changes.prepare', pendingAtomic);
                return () => doc.defaultView?.location.assign(localChangesHref(next.change_set_id));
              });
            }, blocked));
          }
        } else if (members.length) {
          reviewedActions.push(node('h2', 'Reviewed actions'), ...members);
        }
      }
      if (inspection?.scheduled_mail_edit && opts.mailCompose) {
        layout.actions.append(button('Edit scheduled email', () => {
          void openComposer(async compose => {
            const latest = await opts.call('preapproval.get', { proposal_id: opts.proposalId! });
            if (disposed) return false;
            if (!latest.scheduled_mail_edit) {
              inspection = latest; review = latest.reviewed ?? null;
              throw new Error('This email is no longer waiting to send. Check its status here.');
            }
            return compose.openScheduledEdit(latest.scheduled_mail_edit);
          }, 'Reconnect the original sending mailbox to edit this email.');
        }));
      }
      if (inspection?.grant?.status === 'active' && review?.activation.kind !== 'mail_undo_send') layout.actions.append(button('Take back this yes', () => { void mutate(async () => {
        const grant = inspection!.grant!;
        if (!pendingRevoke || pendingRevoke.grant_id !== grant.grant_id || pendingRevoke.expected_revision !== grant.revision) {
          pendingRevoke = { grant_id: grant.grant_id, expected_revision: grant.revision, request_id: crypto.randomUUID() };
        }
        await opts.call('preapproval.revoke', pendingRevoke);
      }); }));
      if (inspection?.decision && !refused) {
        layout.content.append(node('h2', 'What happened'));
        for (const member of inspection.members) {
          const stopped = member.mail_follow_up_stop;
          const where = stopped ? stopLabel(stopped)
            : (ownEmail && member.op_id === 'core.mail.send' && MAIL_SEND_WORDS[member.status] || ACTION_STATE_WORDS[member.status]).toLowerCase();
          // "Completed." says what the word before it says.
          const said = member.status_message && member.status_message !== 'Completed.' ? ` · ${member.status_message}` : '';
          const row = node('article', `${member.label}: ${where}${said}`);
          row.className = 'approval-review-member';
          if (stopped?.kind === 'reply' && opts.openReceivedReply) {
            row.append(button('Open received reply', () => opts.openReceivedReply?.(stopped.reply_ref)));
          }
          if (member.reconciled_outcome) row.append(doc.createTextNode(` · Checked: ${ACTION_STATE_WORDS[member.reconciled_outcome].toLowerCase()}`));
          const calendar = member.provider_verification === 'calendar';
          if (calendar && member.reconciled_outcome === 'succeeded' && !inspection.retired_review) {
            const url = safeGoogleCalendarEventUrl(member.verified_calendar_event_url);
            if (url) {
              const open = node('a', 'Open event in Google Calendar');
              open.href = url;
              open.target = '_blank';
              open.rel = 'noopener noreferrer';
              row.append(open);
            }
          }
          if (member.status === 'in_doubt' && !member.reconciled_outcome && member.provider_verification && !inspection.retired_review) {
            const verify = button(calendar ? 'Verify calendar outcome' : 'Verify mail outcome', () => {
              // Safari does not focus a clicked button. Own this explicit action
              // before repainting so the verification-status handoff can follow it.
              verify.focus({ preventScroll: true });
              pendingVerification = member.member_id;void mutate(async () => {
              const result = await opts.call('preapproval.reconcile', { proposal_id: inspection!.proposal_id, member_id: member.member_id });
              if (!disposed) verificationMessages.set(member.member_id, result.message);
            }).finally(() => { pendingVerification = null;render(); }); });
            verify.dataset.preapprovalVerifyFocus = member.member_id;
            row.append(verify);
          }
          if (member.status === 'in_doubt' && (member.op_id === 'core.mail.send' || calendar && !inspection.retired_review)) {
            const detail = calendar ? member.reconciled_outcome === 'succeeded' ? 'Google Calendar confirmed the original event.'
              : 'Check the original calendar for this event.' : 'Verification does not send mail or resume this run.';
            const notice = node('span', pendingVerification === member.member_id ? 'Checking the original attempt…' : verificationMessages.get(member.member_id) ?? detail);
            notice.setAttribute('role', 'status');notice.tabIndex = -1;notice.dataset.preapprovalVerifyStatus = member.member_id;
            notice.dataset.preapprovalVerifyFocus = member.member_id;row.append(notice);
          }
          if (member.local_receipt) {
            const receipt = member.local_receipt;
            const proof = node('span', ` · ${receipt.kind === 'records' ? 'Records' : 'Calendar'} change confirmed · ${date(receipt.committed_at)}`);
            proof.setAttribute('data-local-mutation-receipt', receipt.receipt_id);
            row.append(proof);
            let control = undoControls.get(receipt.receipt_id);
            if (!control) {
              control = localUpdateUndoControl(doc, {
                get: args => opts.call('local_undo.get', args),
                review: args => opts.call('local_undo.review', args), decide: args => opts.call('local_undo.decide', args),
              }, receipt.receipt_id);
              undoControls.set(receipt.receipt_id, control);
            }
            row.append(control);
          }
          const run = member.run_id ? runLink(member.run_id) : null;
          if (run) row.append(doc.createTextNode(' '), run);
          if (member.commit_id) row.append(folded(`receipt:${member.member_id}`, `Receipt ${member.commit_id}`));
          layout.content.append(row);
        }
      }
      if (inspection?.recovery) {
        const recovery = inspection.recovery;
        if (recovery.successor_proposal_id) layout.actions.append(link('Open continuation review', preapprovalHref(recovery.successor_proposal_id)));
        else if (recovery.eligible) {
          layout.content.append(node('h2', 'Review unfinished changes'), node('p',
            'What is done stays done. The rest is shown to you again as things stand now, and nothing runs before your yes.'));
          if (!continuationForm) {
            const form = node('form'); continuationForm = form; form.className = 'approval-review-member';
            const label = node('label', 'Run at (your time) ');
            const runAt = node('input'); continuationInput = runAt; runAt.type = 'datetime-local'; runAt.required = true; runAt.disabled = busy;
            runAt.setAttribute('data-preapproval-continuation-time', '');
            if (!continuationTime) {
              const value = new Date(now() + 10 * 60_000);
              continuationTime = new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
            }
            continuationBaseline = continuationTime; runAt.value = continuationTime;
            runAt.dataset.reviewFocus = 'continuation-time';
            runAt.addEventListener('input', () => { continuationTime = runAt.value; pendingContinuation = null; });
            label.append(runAt); form.append(label);
            const submit = button('Prepare continuation review', () => form.requestSubmit());
            continuationSubmit = submit; form.append(submit);
            form.addEventListener('submit', event => {
              event.preventDefault();
              if (disposed || busy || acknowledged || !host.contains(form)) return;
              void mutate(async () => {
                const time = new Date(continuationTime).getTime();
                if (!Number.isFinite(time) || time <= now()) throw new Error('Pick a run time in the future.');
                if (!pendingContinuation || pendingContinuation.time !== continuationTime) pendingContinuation = {
                  time: continuationTime, request: parsePreapprovalContinuation({
                    proposal_id: inspection!.proposal_id, idempotency_key: crypto.randomUUID(),
                    // D-269 — the SERVER's zone: the continuation runs server-side,
                    // so a run arranged from a laptop abroad must not carry the travel zone.
                    activation: { kind: 'one_shot', run_at: time, time_zone: stampZone(opts.serverTimeZone) },
                    decision_deadline: Math.min(time, now() + PREAPPROVAL_LIMITS.default_decision_ms),
                    dispatch_deadline: time + PREAPPROVAL_LIMITS.default_dispatch_grace_ms,
                  }),
                };
                const next = await opts.call('preapproval.continue', pendingContinuation.request);
                return () => {
                  continuationBaseline = continuationTime;
                  doc.defaultView?.location.assign(preapprovalHref(next.proposal_id));
                };
              });
            });
          }
          continuationInput!.disabled = writing || !!acknowledged;
          continuationSubmit!.disabled = busy || !!acknowledged;
          layout.content.append(continuationForm);
        } else if (recovery.reason) layout.summary.append(node('p', recovery.reason));
      }
      if (!pending && queued.actions.length) queued.actions.unshift(node('h2', 'Run actions'));
      layout.content.append(...reviewedActions);
    } finally {
      undoBar.hidden = queued.undo.length === 0;
      syncChildren(undoBar, queued.undo);
      syncChildren(frame.summary, queued.summary); syncChildren(frame.content, queued.content); syncChildren(frame.actions, queued.actions);
      for (const summary of host.querySelectorAll<HTMLElement>('details > summary[data-review-focus]')) {
        if (opened.has(summary.dataset.reviewFocus!)) summary.closest('details')!.open = true;
      }
      if (active && !active.isConnected && (!doc.activeElement || doc.activeElement === doc.body || host.contains(doc.activeElement))) {
        const target = verificationFocus
          ? [...host.querySelectorAll<HTMLElement>('[data-preapproval-verify-status]')].find(item => item.dataset.preapprovalVerifyStatus === verificationFocus)
          : [...host.querySelectorAll<HTMLElement>('[data-review-focus]')].find(item => item.dataset.reviewFocus === focused && !(item as HTMLButtonElement).disabled);
        target?.focus({ preventScroll: true });
      }
      if (focusedUndo?.isConnected && (!doc.activeElement || doc.activeElement === doc.body || host.contains(doc.activeElement))) focusedUndo.focus({ preventScroll: true });
      for (const saved of undoScroll) if (saved.element.isConnected) { saved.element.scrollTop = saved.top; saved.element.scrollLeft = saved.left; }
      for (const saved of resourceScroll) {
        const target = [...host.querySelectorAll<HTMLElement>('[data-preapproval-resource-review]')]
          .find(element => element.dataset.preapprovalResourceReview === saved.id && element.textContent === saved.text);
        if (!target) continue;
        target.scrollTop = saved.top; target.scrollLeft = saved.left;
        if (saved.focused && (!doc.activeElement || doc.activeElement === doc.body)) target.focus({ preventScroll: true });
      }
      for (const [element, [top, left]] of scroll) { element.scrollTop = top; element.scrollLeft = left; }
    }
  };
  const reviewContext = (value: ReviewMaterial | null): string => {
    if (!value) return '';
    const { challenge: _challenge, challenge_expires_at: _expires, ...material } = value;
    return JSON.stringify(material);
  };
  /** The page shows this from here on. */
  const accept = (state: PreapprovalInspection, material: ReviewMaterial | null): void => {
    const sameContext = reviewContext(review) === reviewContext(material);
    acceptInspection(state); review = material;
    if (!sameContext) {
      pendingDecision = null;
      selection = material ? savedSelection(material) : new Set();
      selectionNotice = '';
    }
    if (!state.recovery?.eligible || state.recovery.successor_proposal_id) {
      continuationForm = null; continuationInput = null; continuationSubmit = null;
      continuationTime = ''; continuationBaseline = ''; pendingContinuation = null;
    }
    acknowledged = '';
    needsStatus = false;
    if (unread) { unread = false; error = ''; }
  };
  const load = async (): Promise<void> => {
    const current = ++generation;
    unread = true;
    let state = await opts.call('preapproval.get', { proposal_id: proposalId });
    if (disposed || current !== generation) return;
    let material: ReviewMaterial | null = state.reviewed ?? null;
    if (state.status === 'awaiting_owner') {
      try { material = await opts.call('preapproval.review', { proposal_id: proposalId }); }
      catch (cause) {
        if (!state.scheduled_mail_replacement || !reviewChanged(cause)) throw cause;
        if (disposed || current !== generation) return;
        state = await opts.call('preapproval.get', { proposal_id: proposalId });
        material = state.reviewed ?? null;
      }
    }
    if (disposed || current !== generation) return;
    accept(state, material);
  };
  const refresh = async (fromDecision = false): Promise<void> => {
    if (disposed || busy) return;
    localRefresh = fromDecision;
    busy = true; error = ''; render();
    if (fromDecision) {
      progress.focus({ preventScroll: true });
      progress.scrollIntoView({ block: 'nearest' });
    }
    try { await load(); } catch (cause) {
      if (inspection?.status === 'awaiting_owner') needsStatus = true;
      error = cause instanceof Error ? cause.message : 'Recued could not load this.';
    } finally {
      const ownsFocus = doc.activeElement === progress;
      busy = false; localRefresh = false; render();
      if (!disposed && ownsFocus) {
        if (inspection?.status === 'awaiting_owner' && !host.contains(statusCheck)) {
          frame.actions.focus({ preventScroll: true });
          frame.actions.scrollIntoView({ block: 'nearest' });
        } else focusResult();
      }
    }
  };
  const mutate = async (
    action: () => Promise<void | (() => void)>,
    savedMessage = 'Your request was saved. Refresh to load its current status.',
    kind?: 'decision' | 'selection',
  ): Promise<void> => {
    if (disposed || busy || acknowledged) return;
    const focusKey = (doc.activeElement as HTMLElement | null)?.dataset.reviewFocus;
    const requested = kind === 'selection' ? selection : null;
    busy = true; writing = true; error = ''; unread = false; selectionNotice = ''; render();
    if (pendingVerification === null) {
      progress.focus({ preventScroll: true });
      if (kind) progress.scrollIntoView({ block: 'nearest' });
    }
    let navigate: void | (() => void) = undefined;
    try {
      navigate = await action();
      if (disposed) return;
      acknowledged = savedMessage;
      if (!navigate) await load();
      if (requested && inspection?.status === 'awaiting_owner') {
        selectionNotice = requested.size === selection.size && [...requested].every(id => selection.has(id))
          ? 'Selection saved. Review it before deciding.'
          : 'The selection changed elsewhere. Review the current actions before deciding.';
      }
    } catch (cause) {
      if (kind && inspection?.status === 'awaiting_owner') needsStatus = true;
      if (!disposed) error = cause instanceof Error ? cause.message : 'Recued could not check your decision. Refresh to see where it got to.';
    } finally {
      const ownsFocus = doc.activeElement === progress;
      busy = false; writing = false;
      if (!disposed) {
        render();
        if (ownsFocus && (kind || acknowledged)) focusResult();
        else if (ownsFocus) {
          const retry = error && !acknowledged ? [...host.querySelectorAll<HTMLElement>('[data-review-focus]')]
            .find(element => element.dataset.reviewFocus === focusKey && !(element as HTMLButtonElement).disabled) : null;
          (retry ?? frame.heading).focus({ preventScroll: true });
        }
      }
    }
    if (!disposed && navigate) navigate();
  };
  const follow = followRun({ proposalId, read: () => opts.call('preapproval.get', { proposal_id: proposalId }),
    settled: () => busy ? undefined : generation, current: () => inspection,
    show: next => {
      // Still the owner's to decide: what they have ticked stays, and a yes to anything older is refused.
      if (next.status === 'awaiting_owner') { if (!inspection) void refresh(); return; }
      accept(next, next.reviewed ?? null);
      render();
    },
    ...(opts.subscribe ? { subscribe: opts.subscribe } : {}), ...(opts.reconnect ? { reconnect: opts.reconnect } : {}) });
  loaded = refresh();
  const timer = setInterval(() => {
    if (!busy && expiry() !== renderedExpiry) render();
    const countdown = host.querySelector('[data-mail-undo-countdown]');
    if (countdown) countdown.textContent = undoSendStatus();
    // An email with "Undo Send" goes out within seconds, and a server of before 2027-01-01 does not say so.
    void follow.tick(review?.activation.kind === 'mail_undo_send' && (inspection?.execution_status === 'running'
      || undoSendDeadline !== null && now() >= undoSendDeadline));
  }, 1_000);
  return { refresh: () => { loaded = refresh(); return loaded; }, whenLoaded: () => loaded,
    /** A message about this run was opened while its page is the one that is shown. */
    openedAgain: () => { void refresh(true); },
    hasInFlightWork: () => writing || hasUndoWork() || composer?.hasInFlightWork() === true,
    inFlightWorkPrompt: () => hasUndoWork() ? 'An undo action is still in progress. Leave this page anyway?'
      : writing ? 'Your review request is still in progress. Leave this page anyway?' : null,
    hasUnsavedChanges: () => composer?.hasUnsavedChanges() === true || changedSelection() || continuationTime !== continuationBaseline,
    unsavedChangesPrompt: () => composer?.state().dialog ? 'Discard your unsaved email changes?' : 'Discard the changes to this run review?',
    dispose() { disposed = true; generation++; clearInterval(timer); follow.stop(); undoControls.clear(); composer?.destroy(); host.remove(); },
  };
};
