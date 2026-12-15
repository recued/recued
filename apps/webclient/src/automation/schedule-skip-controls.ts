import type { ScheduleSkipChange, ScheduleSkipPreview, ServerSchedule } from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface ScheduleSkipCallers {
  preview(input: { schedule_id: string }): Promise<ScheduleSkipPreview>;
  change(input: ScheduleSkipChange): Promise<{ schedule: ServerSchedule }>;
}

export const mountScheduleSkipControls = (options: {
  host: HTMLElement;
  schedule: ServerSchedule;
  calls: ScheduleSkipCallers;
  now: () => number;
  serverTimeZone?: () => string | undefined;
  onCurrent(schedule: ServerSchedule): void;
  refresh(): Promise<void>;
}) => {
  const { host, calls } = options;
  const doc = host.ownerDocument;
  const id = options.schedule.schedule_id;
  let schedule = options.schedule;
  let disposed = false, reading = false, saving = false;
  let error = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let draft: { request: ScheduleSkipChange; zone: string; following?: number | null; reviewedAt?: number } | undefined;
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement, text?: string) => {
    const element = doc.createElement(tag);
    if (text !== undefined) element.textContent = text;
    parent.append(element);
    return element;
  };
  const button = (parent: HTMLElement, label: string, act: () => void) => {
    const element = make('button', parent, label);
    element.type = 'button';
    element.className = 'automation-button';
    element.addEventListener('click', act);
    return element;
  };
  const words = (at: number, zone?: string) => formatClientDateTime(at, zone ? { timeZone: zone } : undefined);
  const ownsFocus = () => !doc.activeElement || doc.activeElement === doc.body || host.contains(doc.activeElement);
  const actions = make('div', host);
  actions.className = 'automation-row-actions';
  const toggle = button(actions, 'Skip next run', () => { toggle.focus({ preventScroll: true }); void open(); });
  const summary = make('p', host);
  const feedback = make('p', host);
  feedback.className = 'automation-row-error';
  feedback.setAttribute('role', 'alert');
  const review = make('section', host);
  review.className = 'automation-detail-section';
  const heading = make('h4', review);
  heading.tabIndex = -1;
  const dates = make('p', review);
  const following = make('p', review);
  const approval = make('p', review);
  const choices = make('div', review);
  choices.className = 'automation-row-actions';
  const confirm = button(choices, 'Skip this run', () => {
    if (draft) {
      confirm.focus({ preventScroll: true });
      void save(draft.request);
    }
  });
  const cancel = button(choices, 'Cancel', () => { draft = undefined; error = ''; render(); toggle.focus(); });

  function render() {
    if (disposed) return;
    const state = schedule.occurrence_skip;
    const pending = state?.pending;
    const future = pending && pending.run_at > options.now() ? pending : undefined;
    const past = pending && !future ? pending.run_at : state?.last_skipped_at;
    const zone = pending?.time_zone ?? schedule.time_zone ?? options.serverTimeZone?.();
    summary.textContent = future ? `Skipping ${words(future.run_at, zone)}`
      : past === undefined ? '' : `Skipped by you on ${words(past, zone)}`;
    summary.hidden = !summary.textContent;
    toggle.hidden = !!draft || (!future && !state?.can_skip);
    toggle.disabled = reading || saving;
    toggle.textContent = reading ? 'Checking the next run…' : future ? 'Undo skip' : 'Skip next run';
    review.hidden = !draft;
    const undo = draft?.request.action === 'undo';
    heading.textContent = undo ? 'Restore this run?' : 'Skip this run?';
    review.setAttribute('aria-label', heading.textContent);
    dates.textContent = draft ? `${undo ? 'Restore' : 'Skip'} ${words(draft.request.run_at, draft.zone)} (${draft.zone})` : '';
    following.hidden = draft?.following === undefined;
    following.textContent = draft?.following == null ? 'No following time could be calculated.'
      : `Following run ${words(draft.following, draft.zone)} (${draft.zone})`;
    approval.hidden = draft?.reviewedAt === undefined;
    approval.textContent = draft?.reviewedAt === undefined ? ''
      : `The saved approval for ${words(draft.reviewedAt, draft.zone)} will end.`;
    confirm.textContent = saving ? 'Saving…' : undo ? 'Restore this run' : 'Skip this run';
    confirm.disabled = saving || (!!draft && draft.request.run_at <= options.now());
    cancel.disabled = saving;
    feedback.textContent = error;
    feedback.hidden = !error;
  }

  function watchDeadline() {
    clearTimeout(timer);
    const at = schedule.occurrence_skip?.pending?.run_at;
    if (at === undefined || at <= options.now()) return;
    timer = setTimeout(() => {
      if (disposed) return;
      if (at > options.now()) { watchDeadline(); return; }
      render();
      void options.refresh().catch(failure => { error = humanizeRpcError(failure); render(); });
    }, Math.min(at - options.now(), 2_147_000_000));
  }

  async function open() {
    if (reading || saving || disposed) return;
    error = '';
    const pending = schedule.occurrence_skip?.pending;
    if (pending && pending.run_at > options.now()) {
      const request: ScheduleSkipChange = { schedule_id: id, action: 'undo', run_at: pending.run_at, expected_revision: pending.undo_revision };
      if (pending.reviewed_run_at === undefined) { await save(request); return; }
      draft = { request, zone: pending.time_zone, reviewedAt: pending.reviewed_run_at };
      render(); heading.focus();
      return;
    }
    reading = true; render();
    try {
      const preview = await calls.preview({ schedule_id: id });
      if (disposed) return;
      draft = { request: { schedule_id: id, action: 'skip', run_at: preview.run_at, expected_revision: preview.revision },
        zone: preview.time_zone, following: preview.following_run_at, reviewedAt: preview.reviewed_run_at };
    } catch (failure) { error = humanizeRpcError(failure); }
    finally {
      reading = false; render();
      if (!disposed && draft && ownsFocus()) heading.focus();
    }
  }

  async function save(request: ScheduleSkipChange) {
    if (saving || disposed) return;
    saving = true; error = ''; render();
    try {
      const result = await calls.change(request);
      draft = undefined;
      options.onCurrent(result.schedule);
    } catch (failure) {
      error = humanizeRpcError(failure);
      if (!disposed && classifyRpcError(failure).code === 'conflict') {
        draft = undefined;
        await options.refresh().catch(() => { /* Keep the original conflict visible. */ });
      }
    } finally {
      saving = false; render();
      if (!disposed && !draft && !toggle.hidden && ownsFocus()) toggle.focus();
    }
  }

  render();
  watchDeadline();
  return {
    update(row: ServerSchedule) { schedule = row; render(); watchDeadline(); },
    pending: () => saving,
    dispose() { disposed = true; clearTimeout(timer); },
  };
};
