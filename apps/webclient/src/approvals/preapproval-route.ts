/** One owner review for a concrete execution. Only the explicit decision
 * controls call decide; navigation, selection and refresh cannot approve. */
import type { Conn, PreapprovalDecision, PreapprovalDecisionRequest, PreapprovalInspection,
  PreapprovalContinuationRequest, PreapprovalMailFollowUpStop, PreapprovalReview, ReminderMailReference, ServerPendingAsk, ServerRpcRegistry } from '@recued/contracts';
import { renderResourceReview, parsePreapprovalContinuation, PREAPPROVAL_LIMITS, RpcError, safeGoogleCalendarEventUrl } from '@recued/contracts';
import { localUpdateUndoControl, hasLocalUpdateUndoWork } from './local-update-undo.js';
import { localChangesHref } from './local-change-sets-route.js';
import { createApprovalReviewLayout } from './review-layout.js';
import { hasLocalUpdateResources, type LocalChangeSetPrepare } from '@recued/contracts';
import { FORM_RENDERER_STYLES, MAIL_COMPOSE_STYLES, stampZone } from '@recued/ui-shared';
import { mountMailCompose, type MailComposeDeps, type MailComposeMount } from '../mail/mail-compose-host.js';
import { RUN_REVIEW_LABEL, RUN_REVIEW_LINK_ATTR, runReviewHref } from '../logs/run-review.js';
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
  const title = doc.createElement('h3'); title.textContent = ask.title ?? 'Look at a future run'; card.append(title);
  const text = doc.createElement('p'); text.textContent = ask.text; card.append(text);
  const link = doc.createElement('a'); link.href = preapprovalHref(ask.owner_review.proposal_id);
  link.textContent = 'Look at this run'; card.append(link);
  return card;
};

export const bootstrapPreapprovalRoute = (opts: {
  root: HTMLElement; document?: Document; proposalId?: string; call: Conn<ServerRpcRegistry>; now?: () => number;
  historyOwner?: object;
  serverTimeZone?: () => string | undefined;
  openReceivedReply?(ref: ReminderMailReference): void;
  mailCompose?: MailComposeDeps;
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
  let pendingDecision: PreapprovalDecisionRequest | null = null;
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
  let renderedExpired = false;
  let undoSendDeadline: number | null = null;
  let pollingUndoSend = false;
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
  const status = (value: string): string => {
    if (value === 'schedule_mailbox_sync_skipped') return 'Skipped because the mailbox did not meet the sync requirement.';
    if (value === 'preapproval_mail_replaced') return 'Replaced by an approved edit.';
    return value.replaceAll('_', ' ');
  };
  const reviewChanged = (cause: unknown): boolean => cause instanceof RpcError
    && ['preapproval_stale', 'preapproval_expired'].includes(cause.code);
  const stopLabel = (stop: PreapprovalMailFollowUpStop): string => stop.kind === 'review' ? 'Needs review' : 'Skipped';
  const mailStop = (value: PreapprovalInspection) => value.members.find(member => member.mail_follow_up_stop)?.mail_follow_up_stop;
  const date = (value: number, zone?: string): string => new Date(value).toLocaleString(undefined,
    zone ? { timeZone: zone, timeZoneName: 'short' } : { timeZoneName: 'short' });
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
  const frame = createApprovalReviewLayout(doc, host, {
    title: 'Run you have looked at', view: 'runs', refresh: refreshControl,
  });
  const backToHistory = reviewedRunsBackLink(doc, historyOwner, proposalId);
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
    const queued = { summary: [] as Node[], content: [] as Node[], actions: [] as Node[] };
    const layout = {
      summary: { append: (...items: Node[]) => queued.summary.push(...items) },
      content: { append: (...items: Node[]) => queued.content.push(...items) },
      actions: { append: (...items: Node[]) => queued.actions.push(...items) },
    };
    frame.heading.textContent = review?.recipe.display_name ?? inspection?.retired_review?.recipe_name ?? 'Run you have looked at';
    refreshControl.textContent = busy ? 'Loading…' : 'Refresh';
    refreshControl.setAttribute('aria-disabled', String(busy));
    refreshControl.setAttribute('aria-busy', String(busy));
    host.setAttribute('aria-busy', String(busy));
    if (writing) layout.summary.append(progress);
    else if (busy) { const loading = node('p', 'Loading this review…'); loading.setAttribute('role', 'status'); layout.summary.append(loading); }
    if (acknowledged) { const saved = node('p', acknowledged); saved.setAttribute('role', 'status'); layout.summary.append(saved); }
    try {
      if (error) { const message = node('p', error); message.setAttribute('role', 'alert'); layout.summary.append(message); }
      layout.content.append(backToHistory);
      const replacement = inspection?.scheduled_mail_replacement;
      const undoSend = inspection?.mail_undo_send;
      if (undoSend) {
        const openDraft = (id: string): void => {
          void openComposer(compose => compose.openSaved(id, () => !disposed), 'Open the restored message from Drafts.');
        };
        if ('draft_id' in undoSend) {
          if (opts.mailCompose) layout.summary.append(button('Open draft', () => openDraft(undoSend.draft_id)));
        } else {
          layout.summary.append(button('Undo Send', () => {
            let draftId: string | undefined;
            void mutate(async () => {
              try { draftId = (await opts.call('preapproval.undo_mail', { proposal_id: opts.proposalId! })).draft_id; }
              catch (cause) {
                await load().catch(() => {});
                throw cause;
              }
            }, 'Send undone. Draft saved.').then(() => { if (!disposed && draftId) openDraft(draftId); });
          }, false, 'primary'));
        }
      }
      if (inspection) {
        const stopped = mailStop(inspection);
        const waiting = undoSend && 'send_at' in undoSend;
        const state = node('p', undoSend ? waiting ? undoSendStatus() : 'Send undone. Draft saved.'
          : `Execution: ${stopped ? stopLabel(stopped) : status(inspection.execution_status)}`);
        state.setAttribute('role', waiting ? 'timer' : 'status');
        if (waiting) state.dataset.mailUndoCountdown = '';
        state.setAttribute('data-review-status', stopped ? stopped.kind === 'review' ? 'needs_review' : 'skipped' : inspection.execution_status);
        layout.summary.append(state);
        if (inspection.status_reason && !stopped && !undoSend) layout.summary.append(node('p', status(inspection.status_reason)));
        if (inspection.decision) layout.summary.append(node('p', `Owner decision: ${status(inspection.decision.decision)} · ${date(inspection.decision.decided_at)}`));
        if (inspection.retired_review) layout.summary.append(node('p', `This stopped being valid on ${date(inspection.retired_review.at)}. The decision and operation outcomes remain available.`));
        if (replacement && inspection.status !== 'approved') {
          layout.summary.append(link('Original scheduled email', preapprovalHref(replacement.original_proposal_id)));
          if (inspection.status === 'awaiting_owner' && replacement.original_pending) {
            layout.summary.append(node('p', 'The original email stays scheduled until you approve these changes.'));
          } else if (!replacement.original_pending) {
            const original = replacement.original_status;
            const state = original === 'succeeded' ? 'Sent' : original === 'running' ? 'Sending'
              : original === 'in_doubt' ? 'Delivery needs checking' : original ? status(original) : 'Unavailable';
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
              const row = node('li', item.label + ' · Receipt ' + (item.commit_id ?? item.action_ref) + ' · ');
              row.append(link('Original review', preapprovalHref(item.proposal_id)));
              const run = item.run_id ? runLink(item.run_id) : null;
              if (run) row.append(doc.createTextNode(' · '), run);
              completed.append(row);
            }
            layout.content.append(completed);
          }
        }
        const selectable = (id: string, ancestors = new Set<string>()): boolean => {
          const member = review!.members.find(item => item.member_id === id);
          if (!member?.eligible || ancestors.has(id)) return false;
          const next = new Set(ancestors); next.add(id);
          return member.required_child_ids.every(child => selectable(child, next));
        };
        const who = review.requested_through;
        layout.summary.append(node('p', `Asked for through ${who.display_name}${who.credential_label ? ` · ${who.credential_label}` : ''}`));
        if (who.contract_id) layout.summary.append(node('p', `Contract: ${who.contract_id}`));
        if (review.activation.kind !== 'mail_undo_send') layout.summary.append(node('p', review.scheduled_for !== null ? `Scheduled for ${date(review.scheduled_for, review.time_zone)}`
          : `Applies to the ${status(review.activation.kind)} occurrence.`));
        if (review.activation.kind !== 'one_shot' && review.activation.kind !== 'mail_undo_send') layout.summary.append(node('p',
          'This says yes to the next run only. Later runs still ask you as usual.'));
        if (inspection?.status === 'awaiting_owner' && review.activation.kind === 'one_shot' && !review.continuation
          && review.coverage === 'complete' && review.selected_member_ids.length === review.members.length
          && review.members.length > 0 && review.members.every(member => !member.parent_member_id && !member.conditional
            && member.required_child_ids.length === 0 && member.resource_review && hasLocalUpdateResources(member.resource_review))) {
          layout.summary.append(button('Review as one atomic change set',() => {
            void mutate(async () => {
              pendingAtomic ??= { proposal_id: opts.proposalId!,request_id: crypto.randomUUID() };
              const next = await opts.call('local_changes.prepare',pendingAtomic);
              return () => doc.defaultView?.location.assign(localChangesHref(next.change_set_id));
            });
          },changedSelection()));
        }
        layout.summary.append(node('p', `Decide by ${date(review.decision_deadline, review.time_zone)}. Operations must start by ${date(review.dispatch_deadline, review.time_zone)}.`));
        layout.summary.append(node('p', review.coverage === 'complete'
          ? 'One yes covers everything listed here, and the files it needs to read.'
          : 'This does not cover everything. Anything marked as not covered will still ask you.'));
        for (const note of review.interaction_notes) layout.summary.append(node('p', note));
        const selectedByServer = new Set(review.selected_member_ids);
        for (const member of review.members) {
          const section = node('article'); section.className = 'approval-review-member';
          section.setAttribute('aria-label', member.label);
          if (member.parent_member_id) section.className += ' approval-review-member-child';
          const label = node('label');
          if (member.parent_member_id === null && inspection?.status === 'awaiting_owner' && !review.continuation) {
            const check = node('input'); check.type = 'checkbox'; check.checked = selection.has(member.member_id);
            check.dataset.reviewFocus = 'member:' + member.member_id;
            check.disabled = busy || !!acknowledged || !selectable(member.member_id);
            check.setAttribute('data-preapproval-member', member.member_id);
            check.onchange = () => {
              if (disposed || busy || acknowledged || !host.contains(check)) return;
              if (check.checked) selection.add(member.member_id); else selection.delete(member.member_id);
              render();
              host.querySelector<HTMLInputElement>(`[data-preapproval-member="${CSS.escape(member.member_id)}"]`)?.focus();
            };
            label.append(check);
          }
          label.append(doc.createTextNode(`${member.parent_member_id ? 'Also needs to read or do: ' : ''}${member.label}`)); section.append(label);
          // ⛔ THE TIER LEADS. `always` / `destructive` became reviewable on
          // 2026-09-06, so a member can now be the deletion of a real record —
          // and until this line the review showed content hashes the owner cannot
          // verify by eye while withholding the one fact that decides the answer.
          const tier = node('p', member.risk === 'destructive' ? 'This changes or deletes things for good.'
            : member.risk === 'admin' ? 'This changes your account or workspace settings.'
              : member.risk === 'write' ? 'This writes things.' : 'This only looks at things.');
          tier.setAttribute('data-preapproval-risk', member.risk);
          if (member.risk === 'destructive' || member.risk === 'admin') tier.style.cssText = 'font-weight:650;color:var(--danger)';
          section.append(tier);
          section.append(node('p', member.detail), node('p', member.op_id));
          if (member.conditional) section.append(node('p', 'Runs only when the condition you saw is true.'));
          if (!selectedByServer.has(member.member_id)) section.append(node('p', member.reason ?? 'Not covered: you did not pick it.'));
          const content = node('pre', JSON.stringify(member.arguments, null, 2));
          content.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere'; section.append(content);
          if (member.resource_review) {
            const changes = node('pre', renderResourceReview(member.resource_review));
            changes.setAttribute('data-preapproval-resource-review', member.member_id);
            changes.setAttribute('role', 'region');
            changes.setAttribute('aria-label', 'Reviewed changes for ' + member.label);
            changes.tabIndex = 0;
            changes.style.cssText = 'max-width:100%;max-height:24rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere';
            section.append(changes);
          }
          if (Object.keys(member.output).length) section.append(node('pre', JSON.stringify(member.output, null, 2)));
          if (member.connection_id) section.append(node('p', `Connection: ${member.connection_id}`));
          if (member.account_id) section.append(node('p', `Account: ${member.account_id}`));
          for (const resource of member.resources) section.append(node('p', `${resource.kind}: ${resource.key} · version ${resource.revision} · ${resource.content_hash}`));
          layout.content.append(section);
        }
        for (const call of review.uncovered) layout.content.append(node('p', `Uncovered ${call.op_id ?? 'call'}: ${call.reason}`));
        if (inspection?.status === 'awaiting_owner') {
          const dirty = changedSelection();
          if (dirty) layout.actions.append(button('Bring this up to date', () => { void mutate(async () => {
            await opts.call('preapproval.select', { proposal_id: review!.proposal_id, expected_revision: review!.revision, member_ids: [...selection] });
            pendingDecision = null;
          }); }, selection.size === 0));
          const expired = now() >= Math.min(review.challenge_expires_at ?? 0, review.decision_deadline);
          renderedExpired = expired;
          if (expired) layout.actions.append(node('p', 'Bring this up to date before you decide.'));
          const decide = (decision: PreapprovalDecision): void => {
            if (!review || !review.challenge || busy || changedSelection()
              || now() >= Math.min(review.challenge_expires_at ?? 0, review.decision_deadline)) return;
            if (!pendingDecision || pendingDecision.decision !== decision || pendingDecision.expected_revision !== review.revision) {
              pendingDecision = { proposal_id: review.proposal_id, expected_revision: review.revision,
                review_digest: review.review_digest, challenge: review.challenge, decision, request_id: crypto.randomUUID() };
            }
            void mutate(async () => {
              try { await opts.call('preapproval.decide', pendingDecision!); }
              catch (cause) {
                if (replacement && (reviewChanged(cause) || cause instanceof RpcError && cause.code === 'preapproval_invalid_proof')) {
                  await load().catch(() => {});
                }
                throw cause;
              }
            }, 'Your decision was saved. Refresh to load its current status.');
          };
          const approveLabel = replacement ? 'Approve and replace scheduled email'
            : review.activation.kind === 'mail_undo_send' ? 'Approve send'
            : review.activation.kind === 'one_shot' || review.activation.kind === 'next_schedule'
              ? 'Say yes and schedule it' : 'Say yes and set it up';
          layout.actions.append(button(approveLabel, () => decide('approve'),
            dirty || expired || replacement?.original_pending === false, 'primary'),
          button('Decline', () => decide('deny'), dirty || expired), button('Cancel action', () => decide('cancel'), dirty || expired));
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
      if (inspection?.decision) {
        layout.content.append(node('h2', 'What happened'));
        for (const member of inspection.members) {
          const stopped = member.mail_follow_up_stop;
          const row = node('article', `${member.label}: ${stopped ? stopLabel(stopped) : status(member.status)}${member.status_message ? ` · ${member.status_message}` : ''}`);
          row.className = 'approval-review-member';
          if (stopped?.kind === 'reply' && opts.openReceivedReply) {
            row.append(button('Open received reply', () => opts.openReceivedReply?.(stopped.reply_ref)));
          }
          if (member.reconciled_outcome) row.append(doc.createTextNode(' · Verified outcome: ' + status(member.reconciled_outcome)));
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
          if (member.commit_id) row.append(doc.createTextNode(` · Receipt ${member.commit_id}`));
          const run = member.run_id ? runLink(member.run_id) : null;
          if (run) row.append(doc.createTextNode(' · '), run);
          layout.content.append(row);
        }
      }
      if (inspection?.recovery) {
        const recovery = inspection.recovery;
        if (recovery.successor_proposal_id) layout.actions.append(link('Open continuation review', preapprovalHref(recovery.successor_proposal_id)));
        else if (recovery.eligible) {
          layout.content.append(node('h2', 'Review unfinished changes'), node('p',
            'Completed operations keep their receipts. The next review uses current data and the original requester’s permissions. It applies no changes until you decide.'));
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
    } finally {
      syncChildren(frame.summary, queued.summary); syncChildren(frame.content, queued.content); syncChildren(frame.actions, queued.actions);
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
  const load = async (): Promise<void> => {
    const current = ++generation;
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
    const sameContext = reviewContext(review) === reviewContext(material);
    acceptInspection(state); review = material;
    if (!sameContext) {
      pendingDecision = null;
      selection = new Set(material?.members.filter(member => member.parent_member_id === null
        && material.selected_member_ids.includes(member.member_id)).map(member => member.member_id) ?? []);
    }
    if (!state.recovery?.eligible || state.recovery.successor_proposal_id) {
      continuationForm = null; continuationInput = null; continuationSubmit = null;
      continuationTime = ''; continuationBaseline = ''; pendingContinuation = null;
    }
    acknowledged = '';
  };
  const refresh = async (): Promise<void> => {
    if (disposed || busy) return;
    busy = true; error = ''; render();
    try { await load(); } catch (cause) { error = cause instanceof Error ? cause.message : 'Recued could not load this.'; }
    finally { busy = false; render(); }
  };
  const mutate = async (
    action: () => Promise<void | (() => void)>,
    savedMessage = 'Your request was saved. Refresh to load its current status.',
  ): Promise<void> => {
    if (disposed || busy || acknowledged) return;
    const focusKey = (doc.activeElement as HTMLElement | null)?.dataset.reviewFocus;
    busy = true; writing = true; error = ''; render();
    if (pendingVerification === null) progress.focus({ preventScroll: true });
    let navigate: void | (() => void) = undefined;
    try {
      navigate = await action();
      if (disposed) return;
      acknowledged = savedMessage;
      if (!navigate) await load();
    } catch (cause) {
      if (!disposed) error = cause instanceof Error ? cause.message : 'Recued could not check your decision. Refresh to see where it got to.';
    } finally {
      const ownsFocus = doc.activeElement === progress;
      busy = false; writing = false;
      if (!disposed) {
        render();
        if (ownsFocus) {
          const retry = error && !acknowledged ? [...host.querySelectorAll<HTMLElement>('[data-review-focus]')]
            .find(element => element.dataset.reviewFocus === focusKey && !(element as HTMLButtonElement).disabled) : null;
          (acknowledged ? refreshControl : retry ?? frame.heading).focus({ preventScroll: true });
        }
      }
    }
    if (!disposed && navigate) navigate();
  };
  loaded = refresh();
  const timer = setInterval(() => {
    if (review?.challenge_expires_at && inspection?.status === 'awaiting_owner' && !busy && !renderedExpired
      && now() >= Math.min(review.challenge_expires_at, review.decision_deadline)) render();
    const proposalId = opts.proposalId;
    if (!proposalId || review?.activation.kind !== 'mail_undo_send') return;
    const countdown = host.querySelector('[data-mail-undo-countdown]');
    if (countdown) countdown.textContent = undoSendStatus();
    if (busy || pollingUndoSend || (inspection?.execution_status !== 'running'
      && (undoSendDeadline === null || now() < undoSendDeadline))) return;
    pollingUndoSend = true;
    const current = generation;
    void opts.call('preapproval.get', { proposal_id: proposalId }).then(next => {
      if (disposed || busy || current !== generation || next.updated_at === inspection?.updated_at
        && next.execution_status === inspection.execution_status) return;
      acceptInspection(next);
      review = next.reviewed ?? null;
      render();
    }, () => {}).finally(() => { pollingUndoSend = false; });
  }, 1_000);
  return { refresh: () => { loaded = refresh(); return loaded; }, whenLoaded: () => loaded,
    hasInFlightWork: () => writing || hasUndoWork() || composer?.hasInFlightWork() === true,
    inFlightWorkPrompt: () => hasUndoWork() ? 'An undo action is still in progress. Leave this page anyway?'
      : writing ? 'Your review request is still in progress. Leave this page anyway?' : null,
    hasUnsavedChanges: () => composer?.hasUnsavedChanges() === true || changedSelection() || continuationTime !== continuationBaseline,
    unsavedChangesPrompt: () => composer?.state().dialog ? 'Discard your unsaved email changes?' : 'Discard the changes to this run review?',
    dispose() { disposed = true; generation++; clearInterval(timer); undoControls.clear(); composer?.destroy(); host.remove(); },
  };
};
