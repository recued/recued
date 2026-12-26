import { createCaseAttention, type CaseAttentionOptions } from '../automation/case-attention.js';
import { createExpectedFilePanel } from '../automation/expected-files.js';
import { createPrivateChecks } from '../automation/private-checks.js';
import { reconcileNativeField as renderAroundDueField } from '../shell/reconcile-native-field.js';
/** The `#today` route — Today as its own surface rather than a Data tab.
 *
 *  Today aggregates tasks, commitments and calendar across sources; it is not
 *  a view of one warehouse collection, which is what every other `#data` tab
 *  is. It kept a Data tab for historical reasons and a drawer seat pointing at
 *  `#data/today`, so the menu already treated it as a first-class destination
 *  while the address said otherwise. This route makes the two agree.
 *
 *  ⛔ THE STATE LIVES IN `today-controller.ts`, NOT HERE. While the Data tab
 *  still exists, both mount the same controller — a second copy of the
 *  partial-paint rule or the write-confirmation checks would be one "tidy" away
 *  from diverging on one surface only.
 *
 *  ⛔ THIS ROUTE OWNS ITS ELEMENT. The shell's contract is `dispose()` then
 *  mount the next route, and it NEVER clears `contentRoot` — a route that
 *  paints into the shared container leaves itself behind and the next route
 *  renders underneath it (the defect `bootstrap-stats-route` records). */
import type { SituationDismissal, SourceRegistration } from '@recued/contracts';
import { e, TASK_BLOCKERS_STYLES } from '@recued/ui-shared';
import { createTaskBlockers } from '../data/task-blockers.js';
import type { TaskBlockerNavigation } from '../data/task-blocker-navigation.js';
import {
  renderToday, TODAY_CLOSE_DAY_ACTION, TODAY_CREATE_ACTION, TODAY_DESKTOP_MEDIA,
  TODAY_OCCASION_NEXT_NONE, TODAY_OCCASION_NEXT_SAVE, TODAY_STREAM_ACTION,
  TODAY_TASK_DUE_DISCLOSURE_ACTION, TODAY_VIEW_STYLES,
} from '../data/today-view.js';
import { openStreamDialog, STREAM_PANEL_STYLES } from './stream-panel.js';
import type { TodaySphereFilter } from '../data/today-view.js';
import {
  createTodayController, type TodayCallers, type TodayController,
} from './today-controller.js';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { createTodayReminders, TODAY_REMINDER_FOCUS } from './reminders.js';
import type { TodayReminderNavigation } from './reminder-navigation.js';
import type { TodayRecordNavigation } from './record-navigation.js';
import { createTodayFollowUps } from './follow-ups.js';
import { followUpResultHref } from '../mail/mail-follow-up-search.js';
import { createTodayGoalActions, TODAY_GOAL_STYLES, type TodayGoalCallers } from './goal-actions.js';
import { createTodayCustomerDecisionReviews } from './customer-decision-reviews.js';
import {
  createTodayRetainerReminders, RETAINER_REMINDER_DISMISS, RETAINER_REMINDER_OPEN, RETAINER_REMINDER_REFRESH,
  type TodayRetainerCallers,
} from './retainer-reminders.js';
import { createTodayTimeReview, TODAY_TIME_REVIEW_ACTION, TODAY_TIME_REVIEW_RETRY, type TodayTimeReviewCallers } from './time-review.js';
import {
  createTodayWaitingToGo, TODAY_WAITING_HEADING_ATTR, TODAY_WAITING_REFRESH, TODAY_WAITING_STOP, TODAY_WAITING_STOP_ALL,
  TODAY_WAITING_STYLES, type TodayWaitingCallers,
} from './waiting-to-go.js';
import { CUSTOMER_WATCH_STYLES, type CustomerDecisionWatchCallers } from '../data/customer-decision-watch.js';
import { createTaskReplyWatchSlots } from '../mail/task-reply-watch.js';

export const TODAY_ROUTE_HOST_ATTR = 'data-recued-today-route';
export const TODAY_ROUTE_STYLES_MARKER = 'data-recued-today-route-styles';
/** Today's own click-dispatch attribute. `renderToday` takes the attribute as
 *  an argument, so the markup carries whichever the host passes. */
export const TODAY_ROUTE_ACTION_ATTR = 'data-recued-today-action';

/** How often Today re-reads purely because the clock moved. One minute — the
 *  smallest unit any of its copy renders ("in 3 minutes", "overdue"). */
export const TODAY_CLOCK_INTERVAL_MS = 60_000;
/** D-407 slice 2 — the boxes of "When is the next one?", each naming its occasion. */
const OCCASION_NEXT_FIELDS = ['data-today-occasion-next-on', 'data-today-occasion-next-time'] as const;

export interface BootstrapTodayRouteOptions {
  reminderNavigation?: TodayReminderNavigation;
  recordNavigation?: TodayRecordNavigation;
  goalActions?: TodayGoalCallers;
  customerDecisionWatches?: Pick<CustomerDecisionWatchCallers, 'reviews' | 'change'>;
  taskTimeReview?: TodayTimeReviewCallers;
  retainers?: TodayRetainerCallers;
  /** D-410 slice 10 — what waits to go, and Stop through each one's notice. Absent ⇒ no such section. */
  attention?: CaseAttentionOptions;
  waiting?: TodayWaitingCallers;
  taskBlockerNavigation?: TaskBlockerNavigation;
  container: HTMLElement;
  callers: TodayCallers;
  now?: () => number;
  /** The shell's broadcast subscriber. Today reads tasks, commitments and
   *  calendar, so it listens on the same kinds the Data tab did. Absent ⇒ the
   *  view refreshes only on demand. */
  subscribe?: BroadcastSubscriber['on'];
  /** D-340 slice 2 — `#today/stream`: open the streams' settings once Today is up (the link the
   *  notifications page leaves where the Agenda's card was). */
  openStream?: boolean;
  searchReturnHash?: string;
}

export interface TodayRoute {
  dispose: () => void;
  hasInFlightWork: () => boolean;
  /** Start a fresh read. No-op while one is already running. */
  refresh: () => void;
  /** Is what is on screen a complete, current answer? Pending reads, source
   * issues, and a view waiting for its reschedule editor to close are unavailable
   * to recovery continuity; a fresh snapshot alone cannot qualify an old paint. */
  getRecoveryContextFreshness: () => 'current' | 'unavailable';
  /** Test seam — settles the in-flight read. */
  whenLoaded: () => Promise<void>;
  /** D-340 slice 2 — open the streams' settings over Today (`#today/stream` while Today is up). */
  openStream: () => void;
}

const errMessage = (err: unknown): string =>
  err instanceof Error && err.message ? err.message : 'Something went wrong.';

export const bootstrapTodayRoute = (opts: BootstrapTodayRouteOptions): TodayRoute => {
  const doc = opts.container.ownerDocument ?? globalThis.document;
  let disposed = false;

  // ⚠ Injected once, keyed by a marker — a second mount must not stack a
  // second copy of the sheet.
  if (doc?.head?.querySelector?.(`style[${TODAY_ROUTE_STYLES_MARKER}]`) == null) {
    const style = doc?.createElement?.('style');
    if (style) {
      style.setAttribute(TODAY_ROUTE_STYLES_MARKER, '');
      style.textContent = `${TODAY_VIEW_STYLES}
        ${TASK_BLOCKERS_STYLES}
        ${STREAM_PANEL_STYLES}
        ${CUSTOMER_WATCH_STYLES}
        ${TODAY_WAITING_STYLES}
        ${TODAY_GOAL_STYLES}
        [${TODAY_ROUTE_HOST_ATTR}] { max-width: var(--wc-content-max, 1080px); margin: 0 auto; padding: var(--wc-page-pad, 24px); }
        [${TODAY_ROUTE_HOST_ATTR}] .today-view { max-width: none; margin-top: 0; }
      `;
      doc?.head?.appendChild?.(style);
    }
  }
  const searchBack = opts.searchReturnHash ? doc.createElement('a') : null;
  if (searchBack) {
    searchBack.href = opts.searchReturnHash!; searchBack.textContent = 'Back to search';
    searchBack.className = 'rx-btn rx-btn-outline'; searchBack.setAttribute('data-search-saved-view-return', '');
    opts.container.appendChild(searchBack);
  }
  const attention = createCaseAttention(doc, opts.attention, () => render(), true);
  const privateChecks = opts.attention && createPrivateChecks(doc, opts.attention.call, 'today', opts.attention.beginWork);
  const root = doc.createElement('div');
  /** D-407 slice 2 — what the owner typed in "When is the next one?", by occasion id. */
  const occasionDrafts = new Map<string, { on: string; time: string }>();
  root.setAttribute(TODAY_ROUTE_HOST_ATTR, '');
  opts.container.appendChild(root);
  const taskReplyWatches = createTaskReplyWatchSlots(opts.callers.taskReplyWatchListCaller, opts.now ?? Date.now);

  let generation = 0;
  let pending: Promise<void> = Promise.resolve();
  const returnOrigin = opts.taskBlockerNavigation?.restoreToday();
  const reminderOrigin = opts.reminderNavigation?.restoreToday();
  const recordOrigin = opts.recordNavigation?.restoreToday();
  const origin = recordOrigin ?? reminderOrigin ?? returnOrigin;
  let reminderRestorePending = !recordOrigin && reminderOrigin !== undefined;
  let recordRestorePending = recordOrigin !== undefined;
  let interaction = 0;
  let restorePending = !recordOrigin && returnOrigin !== undefined;
  let sourcesOpen: boolean | undefined = origin?.sourcesOpen;
  let onHoldOpen = recordOrigin?.onHoldOpen;
  let sphereFilter: TodaySphereFilter = origin?.sphere ?? 'all';
  let dependencySources: readonly SourceRegistration[] = [];
  let deferredViewPaint = false;
  const desktopLayout = doc.defaultView?.matchMedia?.(TODAY_DESKTOP_MEDIA);
  const dueChoicesOpen = new Set(recordOrigin?.dueChoices);
  const taskBlockers = createTaskBlockers({ get: opts.callers.workEntityGetCaller, sources: () => dependencySources,
    refreshCommitments: () => { if (!controller.edit() && !controller.busy() && !controller.refreshing()) pending = load(); },
    openIssue: () => controller.edit() || controller.busy() ? 'Finish or cancel the current change before opening a dependency.' : undefined,
    initialExpanded: origin?.expanded,
    open: async target => {
      if (opts.taskBlockerNavigation) opts.taskBlockerNavigation.open({ ...target, expanded: taskBlockers.expanded(), sphere: sphereFilter,
        sourcesOpen: currentSourcesOpen(), scrollTop: opts.container.scrollTop });
      else if (doc.defaultView) doc.defaultView.location.hash = `#data/task/${encodeURIComponent(target.dependency)}`;
    } });

  const currentSourcesOpen = () => root.querySelector<HTMLDetailsElement>('.today-sources')?.open ?? sourcesOpen;
  const onHoldSelector = 'details[data-today-group="on_hold"]';
  const currentOnHoldOpen = () => root.querySelector<HTMLDetailsElement>(onHoldSelector)?.open ?? onHoldOpen;
  const arrangeToday = (
    phoneStatus = root.querySelector<HTMLElement>('.today-phone-status'),
    active = doc.activeElement as HTMLElement | null,
  ): void => {
    const desktop = desktopLayout?.matches === true;
    const attention = root.querySelector<HTMLElement>('.today-attention');
    const later = root.querySelector<HTMLElement>('.today-later');
    if (attention && later) {
      // The agenda leads when only upcoming work remains. On desktop the side column follows it in tab order.
      const agendaFirst = desktop || later.hasAttribute('data-today-upcoming-lead');
      if (agendaFirst && attention.previousElementSibling !== later) later.after(attention);
      if (!agendaFirst && attention.nextElementSibling !== later) later.before(attention);
    }
    if (phoneStatus) {
      const reminderPanel = root.querySelector('[data-today-reminders]');
      if (reminderPanel) {
        if (phoneStatus.parentElement !== reminderPanel) reminderPanel.append(phoneStatus);
      } else {
        const overview = root.querySelector('.today-overview');
        if (phoneStatus.parentElement !== overview) overview?.prepend(phoneStatus);
      }
    }
    if (active?.isConnected && doc.activeElement !== active) active.focus({ preventScroll: true });
  };

  const render = (): void => {
    if (disposed) return;
    attention?.rememberFocus();
    const blockerFocus = taskBlockers.captureFocus();
    const replyWatchFocus = taskReplyWatches.captureFocus();
    // Preserve the sources disclosure across a repaint — the snapshot changing
    // is not a reason to collapse something the owner opened.
    sourcesOpen = currentSourcesOpen();
    onHoldOpen = currentOnHoldOpen();
    // Most paints replace the DOM, so restore the focused control by identity.
    // An open date field and its ancestry stay connected instead: native
    // partial values and the active segment cannot be reconstructed from text.
    // A repaint here is usually something the owner did NOT ask for — a live
    // broadcast, the minute clock, the read that follows a task write — and
    // `innerHTML =` destroys the focused node, dropping focus to <body>.
    // Keyboard and screen-reader users then lose their place mid-task, and the
    // notice announcing "Completed X" is never reached at all.
    //
    // ⚠ Carried over from the Data tab; the D-290 extraction left it behind and
    // this route repainted without it. Seven of the Today e2e specs caught it
    // and no unit test could: this suite runs without a DOM, so there is no
    // `document.activeElement` here to lose.
    //
    // Matched by IDENTITY, not by index: a refresh reorders and drops rows, so
    // "the nth control" is a different task afterwards. Each branch falls back
    // to a stable landmark rather than nothing.
    const active = doc.activeElement as HTMLElement | null | undefined;
    const held = active?.closest?.(`[${TODAY_ROUTE_HOST_ATTR}]`) != null ? active : null;
    const heldFollowUp = followUps.capture(root, held);
    const heldHref = held?.getAttribute('href');
    const heldAction = held?.getAttribute(TODAY_ROUTE_ACTION_ATTR);
    const heldTaskKey = held?.getAttribute('data-today-task');
    const heldPageAction = heldAction === 'refresh-today' || heldAction === TODAY_STREAM_ACTION || heldAction === TODAY_CLOSE_DAY_ACTION
      || heldAction === TODAY_TIME_REVIEW_ACTION || heldAction === TODAY_TIME_REVIEW_RETRY;
    const heldDisclosure = held?.tagName === 'SUMMARY' ? held.parentElement : null;
    const heldSources = heldDisclosure?.classList.contains('today-sources');
    const heldOnHold = heldDisclosure?.matches(onHoldSelector);
    const heldNotice = held?.hasAttribute('data-today-task-notice') === true;
    const heldError = held?.hasAttribute('data-today-task-error') === true;
    const heldReminderKey = held?.getAttribute(TODAY_REMINDER_FOCUS);
    const heldReview = held?.closest('[data-today-customer-review]')?.getAttribute('data-today-customer-review');
    const expandedReviews = new Set(Array.from(root.querySelectorAll?.('[data-today-customer-review][open]') ?? [])
      .map(row => row.getAttribute('data-today-customer-review') ?? ''));
    const heldGroup = held?.closest('[data-today-goal-group]')?.getAttribute('data-today-goal-group');
    const heldRequest = held?.getAttribute('data-today-request');
    const expandedGroups = new Set(Array.from(root.querySelectorAll?.('[data-today-goal-group][open]') ?? [])
      .map(row => row.getAttribute('data-today-goal-group') ?? ''));
    const showCustomerReviews = sphereFilter === 'all' || sphereFilter === 'professional';
    const html = renderToday(
      controller.snapshot(),
      controller.refreshing(),
      TODAY_ROUTE_ACTION_ATTR,
      sourcesOpen,
      opts.callers.openCreateOverlay !== undefined && reminders.canClaimEmpty() && followUps.canClaimEmpty()
        && (sphereFilter !== 'all' || !expectedFiles || expectedFiles.empty())
        && timeReview.canClaimEmpty() && waiting.canClaimEmpty() && (!showCustomerReviews || !attention || attention.empty())
        && (!showCustomerReviews || goalActions.canClaimEmpty() && customerReviews.canClaimEmpty() && retainers.canClaimEmpty()),
      {
        canComplete: opts.callers.taskMarkDoneCaller !== undefined,
        canReschedule: opts.callers.workEntityUpsertCaller !== undefined,
        dueChoicesOpen,
        onHoldOpen,
        edit: controller.edit(),
        notice: controller.notice(),
        error: controller.error(),
        canCloseCommitment: opts.callers.commitmentCloseCaller !== undefined,
        canAcknowledgeRenewal: opts.callers.occurrenceAcknowledgeCaller !== undefined,
        commitmentBusy: controller.busy(),
        canDismissSituation: opts.callers.situationChangeCaller !== undefined,
        canCloseDay: opts.callers.closeDayCaller !== undefined,
        canOpenStream: opts.callers.stream !== undefined,
        closingDay: controller.closingDay(),
        undoDismissal: controller.undoDismissal(),
        canUndoClose: controller.canUndoClose(),
        occasionDrafts,
        canAnswerOccasionNext: opts.callers.occasionNextCaller !== undefined,
      },
      sphereFilter,
      // D-410 slice 10 — what goes unless the owner stops it comes first, in every sphere.
      waiting.render(TODAY_ROUTE_ACTION_ATTR)
        + (expectedFiles && sphereFilter === 'all' ? '<div data-expected-files hidden></div>' : '')
        + (privateChecks && sphereFilter === 'all' ? '<div data-private-checks hidden></div>' : '')
        + (attention && showCustomerReviews ? '<div data-case-attention-slot></div>' : '') + timeReview.render(TODAY_ROUTE_ACTION_ATTR)
        + (showCustomerReviews ? goalActions.render(TODAY_ROUTE_ACTION_ATTR, expandedGroups, recordRestorePending ? recordOrigin?.href : undefined) : '')
        + (showCustomerReviews ? customerReviews.render(TODAY_ROUTE_ACTION_ATTR, expandedReviews) + retainers.render(TODAY_ROUTE_ACTION_ATTR) : '')
        + followUps.render(TODAY_ROUTE_ACTION_ATTR, desktopLayout?.matches) + reminders.render(TODAY_ROUTE_ACTION_ATTR),
      renderAttentionSummary(),
    );
    const due = root.querySelector<HTMLInputElement>(`[${TODAY_ROUTE_ACTION_ATTR}="today-task-due"]`);
    deferredViewPaint = false;
    // D-407 slice 2 — a "When is the next one?" box being typed in stays in place, as the task editor's date does:
    // a native date keeps its half-typed segments outside `value`.
    const occasionField = due === null ? OCCASION_NEXT_FIELDS.find(name => held?.hasAttribute(name)) : undefined;
    if (occasionField !== undefined && held) {
      const next = doc.createElement('div');
      for (const attr of Array.from(root.attributes)) next.setAttribute(attr.name, attr.value);
      next.innerHTML = html;
      const counterpart = Array.from(next.querySelectorAll(`[${occasionField}]`)).find(node => node.getAttribute(occasionField) === held.getAttribute(occasionField));
      if (!counterpart || !renderAroundDueField(root, next, held, counterpart)) root.innerHTML = html;
    } else if (due !== null) {
      const next = doc.createElement('div');
      for (const attr of Array.from(root.attributes)) next.setAttribute(attr.name, attr.value);
      next.innerHTML = html;
      const nextDue = next.querySelector<HTMLInputElement>(`[${TODAY_ROUTE_ACTION_ATTR}="today-task-due"]`);
      if (nextDue === null) root.innerHTML = html;
      else if (!renderAroundDueField(root, next, due, nextDue)) {
        // A task can leave the list (or its sphere) during an edit. Keep its
        // native control in place, update errors/busy state, and make the
        // pending view explicit until Save or Cancel can retire the editor.
        const editor = due.closest('[data-today-task-editor]');
        const nextEditor = nextDue.closest('[data-today-task-editor]');
        if (editor && nextEditor) renderAroundDueField(editor, nextEditor, due, nextDue);
        deferredViewPaint = true;
        const updated = root.querySelector('.today-updated');
        if (updated) updated.textContent = 'Finish or cancel rescheduling to show the latest results.';
      }
    } else root.innerHTML = html;
    arrangeToday();
    attention?.mount(root);
    privateChecks?.mount(root);
    expectedFiles?.mount(root);
    taskBlockers.mount(root);
    taskReplyWatches.mount(root);
    if (taskReplyWatches.focus(replyWatchFocus)) return;
    if (blockerFocus) { taskBlockers.focus(blockerFocus); return; }
    if (reminders.restoreFocus(root, heldReminderKey)) return;
    if (followUps.restoreFocus(root, heldFollowUp)) return;
    if (reminderRestorePending && reminderOrigin && controller.snapshot()?.complete && reminders.current()) {
      reminderRestorePending = false;
      if (!held && interaction === 0) {
        reminders.restoreFocus(root, reminderOrigin.focus);
        const restored = doc.activeElement as HTMLElement | null;
        if (restored?.getAttribute(TODAY_REMINDER_FOCUS) === reminderOrigin.focus) opts.container.scrollTop = reminderOrigin.scrollTop;
        restored?.scrollIntoView?.({ block: 'nearest' });
      }
    }
    if (restorePending && returnOrigin && controller.snapshot()?.complete) {
      restorePending = false;
      if (!held) { taskBlockers.focus(returnOrigin); opts.container.scrollTop = returnOrigin.scrollTop; }
    }
    // The agenda is ready independently of background attention panels. Wait for
    // Reply watches only when returning to one of its draft links.
    if (recordRestorePending && recordOrigin && controller.snapshot()?.complete && !controller.refreshing()
      && (recordOrigin.clientWork ? goalActions.ready() : recordOrigin.row !== undefined || !followUps.loading())) {
      recordRestorePending = false;
      if (!held && interaction === 0) {
        const row = recordOrigin.row === undefined ? root
          : Array.from(root.querySelectorAll<HTMLElement>('[data-today-item]')).find(item => item.dataset.todayItem === recordOrigin.row);
        const link = Array.from(row?.querySelectorAll<HTMLAnchorElement>('a') ?? [])
          .find(anchor => anchor.getAttribute('href') === recordOrigin.href && anchor.getClientRects().length > 0);
        opts.container.scrollTop = recordOrigin.scrollTop;
        (link ?? root.querySelector<HTMLElement>('[data-today-sphere]'))?.focus({ preventScroll: true });
        if (link) {
          const rect = link.getBoundingClientRect(), bounds = opts.container.getBoundingClientRect();
          if (rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1) link.scrollIntoView({ block: 'nearest' });
        }
      }
    }
    if (held === null) return;
    if (held === due && doc.activeElement === due) return;
    const find = (selector: string, match: (el: HTMLElement) => boolean): HTMLElement | null =>
      Array.from(root.querySelectorAll?.<HTMLElement>(selector) ?? []).find(match) ?? null;
    const refresh = (): HTMLElement | null =>
      root.querySelector?.<HTMLElement>('.today-refresh') ?? null;
    if (heldGroup) {
      const group = find('[data-today-goal-group]', el => el.getAttribute('data-today-goal-group') === heldGroup);
      const target = heldRequest ? find('[data-today-request]', el => el.getAttribute('data-today-request') === heldRequest)
        : heldHref ? find('a[data-today-client-link]', el => el.getAttribute('href') === heldHref) : null;
      (target ?? group?.querySelector<HTMLElement>('summary') ?? refresh())?.focus({ preventScroll: true });
    } else if (heldReview) {
      const review = find('[data-today-customer-review]', row => row.getAttribute('data-today-customer-review') === heldReview);
      const target = heldAction === 'today-customer-review-done'
        ? review?.querySelector<HTMLElement>('button:not(:disabled)') : heldHref ? review?.querySelector<HTMLElement>('a') : null;
      (target ?? review?.querySelector<HTMLElement>('summary')
        ?? root.querySelector<HTMLElement>('[data-today-customer-heading]') ?? refresh())?.focus({ preventScroll: true });
    } else if (held.hasAttribute('data-today-sphere')) {
      root.querySelector<HTMLSelectElement>('[data-today-sphere]')?.focus();
    } else if (heldHref !== null && heldHref !== undefined) {
      (find('a', el => el.getAttribute('href') === heldHref && el.getClientRects().length > 0) ?? refresh())
        ?.focus?.({ preventScroll: true });
    } else if (heldAction?.startsWith('today-attention-')) {
      (find('.today-attention-summary button', el => el.getAttribute(TODAY_ROUTE_ACTION_ATTR) === heldAction) ?? refresh())
        ?.focus({ preventScroll: true });
    } else if (heldAction === TODAY_WAITING_STOP || heldAction === TODAY_WAITING_STOP_ALL || heldAction === TODAY_WAITING_REFRESH) {
      // D-410 slice 10 — the same button while it is there; once what it stopped has left, the section's heading.
      const askId = held.getAttribute('data-ask-id');
      (find(`[${TODAY_ROUTE_ACTION_ATTR}]`, el => el.getAttribute(TODAY_ROUTE_ACTION_ATTR) === heldAction
        && el.getAttribute('data-ask-id') === askId)
        ?? root.querySelector<HTMLElement>(`[${TODAY_WAITING_HEADING_ATTR}]`) ?? refresh())?.focus({ preventScroll: true });
    } else if (heldPageAction) {
      (find(`[${TODAY_ROUTE_ACTION_ATTR}]`, el => el.getAttribute(TODAY_ROUTE_ACTION_ATTR) === heldAction) ?? refresh())
        ?.focus({ preventScroll: true });
    } else if (heldSources || heldOnHold) {
      root.querySelector<HTMLElement>(heldSources ? '.today-sources > summary' : `${onHoldSelector} > summary`)
        ?.focus({ preventScroll: true });
    } else if (heldAction?.startsWith('today-task-') === true || heldAction?.startsWith('today-commitment-') === true) {
      (find(`[${TODAY_ROUTE_ACTION_ATTR}]`, (el) =>
        el.getAttribute(TODAY_ROUTE_ACTION_ATTR) === heldAction
        && el.getAttribute('data-today-task') === heldTaskKey)
        ?? root.querySelector?.<HTMLElement>('[data-today-task-notice]') ?? refresh())
        ?.focus?.({ preventScroll: true });
    } else if (heldNotice || heldError) {
      root.querySelector?.<HTMLElement>(
        heldError ? '[data-today-task-error]' : '[data-today-task-notice]',
      )?.focus?.({ preventScroll: true });
    }
  };

  const controller: TodayController = createTodayController({
    callers: { ...opts.callers, workEntitySourceListCaller: opts.callers.workEntitySourceListCaller ? async () => {
      const response = await opts.callers.workEntitySourceListCaller!(); dependencySources = response.sources; return response;
    } : undefined },
    now: opts.now ?? (() => Date.now()),
    render: () => { render(); },
    isDisposed: () => disposed,
    // A standalone route is only ever mounted when Today is the surface.
    isActive: () => !disposed,
    refreshActive: () => { pending = load(); },
    focusTask: (selector) => { root.querySelector?.<HTMLElement>(selector)?.focus?.(); },
    ownsFocus: () => doc.activeElement == null || doc.activeElement === doc.body
      || (doc.activeElement as HTMLElement).closest?.(`[${TODAY_ROUTE_HOST_ATTR}]`) != null,
    actionAttr: TODAY_ROUTE_ACTION_ATTR,
    errMessage,
  });
  const setDueChoices = (toggle: Element, open: boolean): void => {
    const task = toggle.getAttribute('data-today-task');
    if (!task) return;
    if (open) dueChoicesOpen.add(task);
    else dueChoicesOpen.delete(task);
    toggle.setAttribute('aria-expanded', String(open));
  };
  const dueToggleFor = (control: Element | null | undefined): Element | null => {
    const toggle = control?.closest?.('.task-due-actions')?.previousElementSibling;
    return toggle?.getAttribute(TODAY_ROUTE_ACTION_ATTR) === TODAY_TASK_DUE_DISCLOSURE_ACTION ? toggle : null;
  };
  const onAgendaLayout = (): void => { arrangeToday(); };
  const reminders = createTodayReminders({ callers: opts.callers.reminderCallers,
    now: opts.now ?? Date.now,
    openEvent: href => { if (doc.defaultView) doc.defaultView.location.hash = href; },
    changed: render, blocked: () => controller.edit() !== null || controller.busy(),
    compact: () => desktopLayout?.matches === true, initialActions: recordOrigin?.reminderActions ?? reminderOrigin?.reminderActions,
  });
  const onReminderLayout = (): void => {
    const panel = root.querySelector<HTMLElement>('[data-today-reminders]');
    if (!panel) return;
    const phoneStatus = root.querySelector<HTMLElement>('.today-phone-status');
    const active = doc.activeElement;
    const held = panel.contains(active) ? active?.getAttribute(TODAY_REMINDER_FOCUS) : undefined;
    if (held && desktopLayout?.matches) {
      const row = active?.closest('.today-reminder-action-panel')?.closest('[data-today-reminder-row]');
      const id = row?.getAttribute('data-today-reminder-row');
      if (id) reminders.showActions(id);
    }
    // Replace the reminder panel in place to keep focus in neighboring panels.
    panel.outerHTML = reminders.render(TODAY_ROUTE_ACTION_ATTR);
    arrangeToday(phoneStatus, active as HTMLElement | null);
    if (held && reminders.restoreFocus(root, held)) (doc.activeElement as HTMLElement | null)?.scrollIntoView?.({ block: 'nearest' });
  };
  const followUps = createTodayFollowUps({ list: opts.callers.followUpListCaller, now: opts.now ?? Date.now, changed: render });
  const onFollowUpLayout = (): void => {
    const panel = root.querySelector<HTMLElement>('[data-today-follow-ups]');
    if (!panel) return;
    const held = followUps.capture(panel, doc.activeElement);
    panel.outerHTML = followUps.render(TODAY_ROUTE_ACTION_ATTR, desktopLayout?.matches);
    if (followUps.restoreFocus(root, held)) doc.activeElement?.scrollIntoView?.({ block: 'nearest' });
  };
  const expectedFiles = opts.attention && createExpectedFilePanel(doc, opts.attention.call, 'today', opts.attention.beginWork, render);
  const goalActions = createTodayGoalActions(opts.goalActions, render);
  const customerReviews = createTodayCustomerDecisionReviews({ callers: opts.customerDecisionWatches, changed: render });
  const retainers = createTodayRetainerReminders(doc, opts.retainers, render, id => {
    const review = Array.from(root.querySelectorAll<HTMLElement>(`[${TODAY_ROUTE_ACTION_ATTR}="${RETAINER_REMINDER_OPEN}"]`))
      .find(row => row.getAttribute('data-retainer-engagement') === id);
    (review ?? root.querySelector<HTMLElement>('.today-refresh'))?.focus({ preventScroll: true });
  });
  const timeReview = createTodayTimeReview({ doc, callers: opts.taskTimeReview, changed: render,
    restoreFocus: () => (root.querySelector<HTMLElement>(`[${TODAY_ROUTE_ACTION_ATTR}="${TODAY_TIME_REVIEW_ACTION}"]`)
      ?? root.querySelector<HTMLElement>('.today-refresh'))?.focus({ preventScroll: true }),
  });
  const waiting = createTodayWaitingToGo({ callers: opts.waiting, now: opts.now ?? Date.now, changed: render });

  const renderAttentionSummary = (): string => {
    const due = reminders.dueNow();
    const drafts = followUps.readyDrafts();
    const shortcut = (action: string, label: string) =>
      `<button type="button" class="today-action" ${TODAY_ROUTE_ACTION_ATTR}="today-attention-${action}">${label}</button>`;
    const draft = drafts[0];
    const shortcuts = [
      waiting.canClaimEmpty() ? '' : shortcut('waiting', 'Waiting to go'),
      due.length ? shortcut('reminders', `${due.length} reminder${due.length === 1 ? '' : 's'} due`) : '',
      drafts.length > 1 ? shortcut('drafts', `${drafts.length} drafts ready`)
        : draft ? `<a class="today-action" data-today-attention-draft href="${e(followUpResultHref(draft))}"
            aria-label="Review ready draft for ${e(draft.subject)}">1 draft ready</a>` : '',
    ].join('');
    return shortcuts ? `<aside class="today-attention-summary" aria-label="Attention shortcuts"><h3>Attention</h3>${shortcuts}</aside>` : '';
  };

  const load = async (): Promise<void> => {
    const mine = ++generation;
    taskBlockers.refresh();
    await Promise.all([controller.load(() => !disposed && mine === generation).then(() => {
      if (!disposed && mine === generation) render();
    }), reminders.load(), followUps.load(), expectedFiles?.load(), goalActions.load(), customerReviews.load(), timeReview.load(), retainers.load(), waiting.load()]);
    if (disposed || mine !== generation) return;
    render();
    // Drain AFTER the paint, never during — a broadcast that arrived mid-read
    // is a reason to read again, not a reason to interleave two reads.
    if (controller.takeQueuedLiveRefresh()) pending = load();
  };

  // D-340 slice 2 (§3.7) — the streams' settings, over Today in a dialog of their own, so Today's
  // repaints never touch them. Closing it gives focus back to the button that opened it.
  let streamDialog: ReturnType<typeof openStreamDialog> | null = null;
  const openStream = (): void => {
    const stream = opts.callers.stream;
    if (disposed || !stream || streamDialog) return;
    streamDialog = openStreamDialog(doc, stream, () => {
      streamDialog = null;
      if (!disposed) root.querySelector<HTMLElement>('[data-today-stream-open]')?.focus({ preventScroll: true });
    });
  };
  const onClick = (ev: Event): void => {
    const click = ev as MouseEvent;
    const ordinary = !ev.defaultPrevented && !click.ctrlKey && !click.metaKey && !click.shiftKey && !click.altKey && !click.button;
    const link = (ev.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href^="#"]');
    const row = link?.closest<HTMLElement>('[data-today-item]');
    const href = link?.getAttribute('href');
    const clientWork = link?.hasAttribute('data-today-client-link');
    if (ordinary && href && (row || clientWork || link?.hasAttribute('data-today-attention-draft'))) {
      opts.recordNavigation?.remember({ href, row: row?.dataset.todayItem, ...(clientWork ? { clientWork } : {}), sphere: sphereFilter,
        sourcesOpen: currentSourcesOpen(), scrollTop: opts.container.scrollTop, expanded: taskBlockers.expanded(),
        dueChoices: [...dueChoicesOpen], onHoldOpen: currentOnHoldOpen(), reminderActions: reminders.expandedActions() });
    }
    const target = (ev.target as HTMLElement | null)
      ?.closest?.(`[${TODAY_ROUTE_ACTION_ATTR}]`) as HTMLElement | null;
    const action = target?.getAttribute(TODAY_ROUTE_ACTION_ATTR);
    if (!action) return;
    if (action === 'today-reminder-open') {
      if (!ordinary) return;
      ev.preventDefault();
      const id = target?.getAttribute('data-today-reminder-id'), href = target?.getAttribute('href');
      if (!id || !href || !reminders.beforeOpen()) return;
      if (opts.reminderNavigation) opts.reminderNavigation.open({ id, focus: `open:${id}`, scrollTop: opts.container.scrollTop,
        sphere: sphereFilter, sourcesOpen: currentSourcesOpen(), expanded: taskBlockers.expanded(), reminderActions: reminders.expandedActions() });
      else if (doc.defaultView) doc.defaultView.location.hash = href;
      return;
    }
    // Carry the owner's activated control through the repaint in WebKit too.
    // A programmatic refresh must retain the field the owner is editing.
    if (ev.isTrusted && target?.tagName === 'BUTTON') {
      target.focus?.({ preventScroll: true });
    }
    if (reminders.handle(action, target?.getAttribute('data-today-reminder-id') ?? '', target?.getAttribute('data-today-reminder-preset') ?? undefined)) return;
    // D-410 slice 10 — a Stop goes whatever else is busy here: what it stops goes at its time otherwise.
    if (action === TODAY_WAITING_STOP || action === TODAY_WAITING_STOP_ALL) {
      const askId = target?.getAttribute('data-ask-id');
      if (askId) void waiting.stop(askId, action === TODAY_WAITING_STOP_ALL);
      return;
    }
    if (action === TODAY_WAITING_REFRESH) { void waiting.load(); return; }
    if (action === 'today-attention-waiting' || action === 'today-attention-reminders' || action === 'today-attention-drafts') {
      if (action === 'today-attention-waiting') root.querySelector<HTMLElement>(`[${TODAY_WAITING_HEADING_ATTR}]`)?.focus({ preventScroll: true });
      else if (action === 'today-attention-reminders') {
        const first = reminders.dueNow()[0];
        reminders.restoreFocus(root, first ? `open:${first.reminder_id}` : 'heading');
      } else {
        const draft = followUps.readyDrafts()[0];
        if (draft) followUps.restoreFocus(root, { row: draft.id, control: 'draft' });
      }
      (doc.activeElement as HTMLElement | null)?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (action === TODAY_TASK_DUE_DISCLOSURE_ACTION && target) {
      setDueChoices(target, target.getAttribute('aria-expanded') !== 'true');
      return;
    }
    if (reminders.busy()) return;
    const dueToggle = dueToggleFor(target);
    if (dueToggle) setDueChoices(dueToggle, true);
    if (action === 'today-follow-ups-refresh') { if (!followUps.loading()) void followUps.load(); return; }
    if (action === TODAY_TIME_REVIEW_ACTION) { void timeReview.open(); return; }
    if (action === TODAY_TIME_REVIEW_RETRY) { void timeReview.load(); return; }
    if (action === RETAINER_REMINDER_REFRESH) { void retainers.load(); return; }
    if (action === RETAINER_REMINDER_OPEN || action === RETAINER_REMINDER_DISMISS) {
      const id = target?.getAttribute('data-retainer-engagement');
      if (!id || controller.edit() || controller.busy() || timeReview.writing()) return;
      if (action === RETAINER_REMINDER_OPEN) retainers.open(id);
      else void retainers.dismiss(id);
      return;
    }
    if (action === 'today-client-prepare') { void goalActions.prepare(target?.getAttribute('data-today-request') ?? ''); return; }
    if (action === 'today-client-refresh') { goalActions.retry(); return; }
    if (action === 'today-customer-reviews-refresh') { void customerReviews.load(); return; }
    if (action === 'today-customer-review-done') {
      const id = target?.getAttribute('data-review-id');
      if (id) void customerReviews.reviewed(id);
      return;
    }
    if (action === 'refresh-today') {
      if (!controller.refreshing()) pending = load();
      return;
    }
    if (action === TODAY_CLOSE_DAY_ACTION) { void controller.closeDay(); return; }
    if (action === TODAY_STREAM_ACTION) { openStream(); return; }
    if (action === 'today-task-complete' || action === 'today-task-reschedule') {
      controller.openEditor(
        target?.getAttribute('data-today-task') ?? '',
        action === 'today-task-complete' ? 'complete' : 'reschedule',
      );
      return;
    }
    if (action === 'today-task-save') { void controller.submit(); return; }
    if (action === 'today-task-due-today' || action === 'today-task-due-tomorrow' || action === 'today-task-due-clear') {
      const shortcut = action === 'today-task-due-today' ? 'today' : action === 'today-task-due-tomorrow' ? 'tomorrow' : 'clear';
      void controller.applyDueShortcut(target?.getAttribute('data-today-task') ?? '', shortcut);
      return;
    }
    if (action === 'today-commitment-fulfill' || action === 'today-commitment-cancel') {
      void controller.closeCommitment(target?.getAttribute('data-today-task') ?? '', action === 'today-commitment-fulfill' ? 'fulfill' : 'cancel');
      return;
    }
    if (action === 'today-situation-dismiss') {
      const code = target?.getAttribute('data-today-dismiss') as SituationDismissal | null;
      if (!code) return;
      void controller.dismissSituation(target?.getAttribute('data-today-dismiss-cluster') ?? '', Number(target?.getAttribute('data-today-dismiss-item')), code)
        // "That's wrong" corrects the record itself: open it once the answer is kept.
        .then(href => { if (href && !disposed && doc.defaultView) doc.defaultView.location.hash = href; });
      return;
    }
    // D-407 slice 2 — "When is the next one?": the date typed beside it, or "No next one".
    if (action === TODAY_OCCASION_NEXT_SAVE || action === TODAY_OCCASION_NEXT_NONE) {
      const id = target?.getAttribute('data-today-occasion-id') ?? '';
      const read = (name: string) => [...root.querySelectorAll<HTMLInputElement>(`[${name}]`)].find(node => node.getAttribute(name) === id)?.value ?? '';
      void controller.answerOccasionNext(id, action === TODAY_OCCASION_NEXT_NONE ? null : read(OCCASION_NEXT_FIELDS[0]), read(OCCASION_NEXT_FIELDS[1]));
      return;
    }
    if (action === 'today-commitment-reopen') { void controller.undoClose(); return; }
    if (action === 'today-situation-restore') { void controller.restoreSituation(target?.getAttribute('data-today-dismissal') ?? ''); return; }
    // The link still navigates; this only tells the learner it was opened.
    if (action === 'today-situation-open') {
      controller.recordOpen(target?.getAttribute('data-today-open-cluster') ?? '', Number(target?.getAttribute('data-today-open-item')));
      return;
    }
    if (action === 'today-task-cancel') { controller.closeEditor(); return; }
    if (action === TODAY_CREATE_ACTION) opts.callers.openCreateOverlay?.();
  };

  const onInput = (ev: Event): void => {
    const target = ev.target as HTMLInputElement | null;
    if (target?.getAttribute(TODAY_ROUTE_ACTION_ATTR) === 'today-task-due') {
      controller.setEditValue(target.value);
    }
    // D-407 slice 2 — kept for the next repaint.
    const [onField, timeField] = OCCASION_NEXT_FIELDS;
    const id = target?.getAttribute(onField) ?? target?.getAttribute(timeField);
    if (target && id) {
      const draft = occasionDrafts.get(id) ?? { on: '', time: '' };
      occasionDrafts.set(id, target.hasAttribute(onField) ? { ...draft, on: target.value } : { ...draft, time: target.value });
    }
  };

  /** ⛔ THE EDITOR IS A KEYBOARD SURFACE, SO IT OWES KEYBOARD EXITS. Escape
   *  closes a reschedule without committing it and Enter commits from the date
   *  field, because a field you can only leave by finding a button with the
   *  mouse is not usable by the people most likely to be living in this view.
   *
   *  ⚠ The Data tab had this; the D-290 extraction dropped the whole keydown
   *  handler and left the editor openable but not closable by key. Found by the
   *  e2e, not by a unit test — this suite has no DOM to dispatch a key into.
   *
   *  `stopPropagation` on Escape so it closes the EDITOR rather than whatever
   *  the shell would otherwise treat Escape as dismissing. */
  const onKeyDown = (ev: KeyboardEvent): void => {
    const target = ev.target as HTMLElement | null;
    if (ev.key === 'Escape' && !ev.isComposing && controller.edit() !== null
      && target?.closest?.('[data-today-task-editor]') != null) {
      ev.preventDefault();
      ev.stopPropagation();
      controller.closeEditor();
      return;
    }
    if (ev.key === 'Enter' && !ev.isComposing
      && target?.closest?.(`[${TODAY_ROUTE_ACTION_ATTR}]`)
        ?.getAttribute(TODAY_ROUTE_ACTION_ATTR) === 'today-task-due') {
      ev.preventDefault();
      void controller.submit();
    }
  };

  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);
  root.addEventListener('keydown', onKeyDown);
  onAgendaLayout();
  desktopLayout?.addEventListener('change', onAgendaLayout);
  desktopLayout?.addEventListener('change', onReminderLayout);
  desktopLayout?.addEventListener('change', onFollowUpLayout);
  const interacted = () => { interaction++; };
  root.addEventListener('pointerdown', interacted);
  root.addEventListener('keydown', interacted);
  root.addEventListener('focusin', interacted);
  root.addEventListener('change', event => { const target = event.target as HTMLSelectElement | null;
    if (target?.hasAttribute('data-today-sphere') && ['all', 'personal', 'professional', 'unsorted'].includes(target.value)) {
      sphereFilter = target.value as TodaySphereFilter; render(); root.querySelector<HTMLSelectElement>('[data-today-sphere]')?.focus();
    }
  });

  // ⛔ TIME IS AN INPUT TO THIS SURFACE, AND NOTHING BROADCASTS IT. Today
  // classifies by deadline — overdue, due today, the local-day boundary — so
  // the same rows mean something different a minute later with no warehouse
  // write to announce it. Without this a Today page left open keeps yesterday's
  // answer indefinitely, and it LOOKS current: nothing is stale on screen, the
  // rows are simply sorted against a clock that stopped.
  //
  // ⚠ Carried over from the Data tab, where it was `todayClock` +
  // `onTodayVisible`. The D-290 extraction left both behind and this route ran
  // without them; found by deleting the Data route's dead copy and asking
  // whether the live one had it. A broadcast subscription is NOT a substitute.
  const onTick = (): void => {
    if (disposed || controller.refreshing() || doc.visibilityState === 'hidden') return;
    pending = load();
  };
  const clock = doc.defaultView?.setInterval?.(onTick, TODAY_CLOCK_INTERVAL_MS);
  // Intervals do not fire reliably in a backgrounded tab, so returning to one
  // reads once rather than waiting out the rest of the minute.
  const onVisible = (): void => {
    if (disposed || doc.visibilityState !== 'visible' || controller.refreshing()) return;
    pending = load();
  };
  doc.addEventListener?.('visibilitychange', onVisible);
  const onLive = (): void => {
    if (disposed) return;
    // A read already running owns the next paint; queue rather than race it.
    if (controller.refreshing()) controller.queueLiveRefresh();
    else pending = load();
  };
  // D-410 slice 10 — what waits to go moved: only its list is read again.
  const onWaiting = (): void => { if (!disposed) void waiting.load(); };
  const unsubscribers = opts.subscribe === undefined ? []
    : [opts.subscribe('warehouse', onLive), opts.subscribe('memory', onLive), opts.subscribe('notification.notify', onLive),
      opts.subscribe('ai_automation.waiting_changed', onWaiting),
      ...(opts.goalActions ? [opts.subscribe('records', event => {
        if (event.publisher === 'recued-core' && (event.pack_slug === 'quote-pipeline' || event.pack_slug === 'client-document-intake')) goalActions.refreshSoon();
      })] : [])];

  render();
  pending = load();
  if (opts.openStream) openStream();

  return {
    dispose: () => {
      streamDialog?.close(true);
      disposed = true;
      taskBlockers.dispose();
      taskReplyWatches.dispose();
      reminders.dispose();
      desktopLayout?.removeEventListener('change', onAgendaLayout);
      desktopLayout?.removeEventListener('change', onReminderLayout);
      desktopLayout?.removeEventListener('change', onFollowUpLayout);
      followUps.dispose();
      goalActions.dispose();
      customerReviews.dispose();
      timeReview.dispose();
      retainers.dispose();
      attention?.dispose();
      privateChecks?.dispose();
      expectedFiles?.dispose();
      waiting.dispose();
      for (const off of unsubscribers) off();
      root.removeEventListener('click', onClick);
      root.removeEventListener('input', onInput);
      root.removeEventListener('keydown', onKeyDown);
      if (clock !== undefined) doc.defaultView?.clearInterval?.(clock);
      doc.removeEventListener?.('visibilitychange', onVisible);
      searchBack?.remove();
      root.remove();
    },
    // A task write in flight must retain its owner across a route change.
    hasInFlightWork: () => controller.busy() || reminders.busy() || goalActions.busy() || customerReviews.busy() || timeReview.writing() || retainers.busy()
      || waiting.busy()
      || streamDialog?.panel.hasInFlightWork() === true,
    // ⛔ ALWAYS STARTS A NEW READ — it does NOT skip while one is running.
    // Superseding is the point: `load()` takes a fresh generation, so the
    // in-flight read is retired and can no longer repaint rows the newer one
    // has already replaced. The click handler debounces the BUTTON; this seam
    // must not, or a caller asking for current data would silently get the
    // answer to a question it already knows is stale.
    refresh: () => { pending = load(); },
    getRecoveryContextFreshness: () => {
      const snap = controller.snapshot();
      return disposed || deferredViewPaint || controller.refreshing() || snap === null || snap.issues.length > 0 || !taskBlockers.current() || !reminders.current() || !followUps.current()
        ? 'unavailable' : 'current';
    },
    whenLoaded: () => pending,
    openStream,
  };
};
