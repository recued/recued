import {
  TASK_TIME_DESCRIPTION_MAX, type TaskTimeChangeRequest, type TaskTimeEngagement,
  type TaskTimeEngagementPage, type TaskTimeEngagementRequest, type TaskTimeEntry, type TaskTimeRef, type TaskTimeRunning, type TaskTimeStopped, type TaskTimeView,
} from '@recued/contracts';
import { e, formatClientDateTime, counted } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { serializeShellRoute } from '../shell/route.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { openTaskTimeMove, type TaskTimeMoveCallers } from './task-time-move.js';

export interface TaskTimeCallers {
  read(input: TaskTimeRef): Promise<TaskTimeView>;
  engagements(input: TaskTimeEngagementRequest): Promise<TaskTimeEngagementPage>;
  change(input: TaskTimeChangeRequest): Promise<TaskTimeView>;
  move?: TaskTimeMoveCallers;
}

interface SelectedTask extends TaskTimeRef {
  title: string;
  sequence: number;
}

interface State {
  task: SelectedTask;
  ref: TaskTimeRef;
  view?: TaskTimeView;
  measuredAt?: number;
  error?: string;
  reading?: boolean;
  writing?: boolean;
  startId?: string;
  review?: AbortController;
}

export const taskTimeElapsedLabel = (milliseconds: number): string => {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const part = (value: number) => String(value).padStart(2, '0');
  return [part(Math.floor(seconds / 3600)), part(Math.floor(seconds / 60) % 60), part(seconds % 60)].join(':');
};

const localDay = (milliseconds: number): string => {
  const date = new Date(milliseconds);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(milliseconds - offset).toISOString().slice(0, 10);
};

type EditableTimeEntry = TaskTimeEntry & { edit_revision: string };

const isEditable = (entry: TaskTimeEntry | undefined): entry is EditableTimeEntry =>
  entry?.edit_revision !== undefined;

export const openTaskTimeEntry = (doc: Document, options: {
  ref: TaskTimeRef;
  title: string;
  timer?: TaskTimeStopped;
  entry?: EditableTimeEntry;
  moveAvailable?: boolean;
  splitAvailable?: boolean;
  logTarget?: TaskTimeView['log_target'];
  calls: TaskTimeCallers;
  signal: AbortSignal;
  save(input: TaskTimeChangeRequest): Promise<TaskTimeView>;
}) => {
  const { ref, title, timer, entry, calls, signal, save } = options;
  const ui = createFilePickerDialog<TaskTimeView>(doc, entry ? 'Edit time' : timer ? 'Review time worked' : 'Log time', signal);
  const requestId = !entry && !timer ? doc.defaultView!.crypto.randomUUID() : undefined;
  let logTarget = options.logTarget;
  const summary = doc.createElement('p');
  summary.textContent = timer ? title + ' · Elapsed ' + taskTimeElapsedLabel(timer.stopped_at - timer.started_at) : title;
  const credit = doc.createElement('p');
  const showCredit = () => {
    credit.hidden = entry !== undefined || timer !== undefined || !logTarget;
    credit.textContent = logTarget?.project_title ? `Credited to ${logTarget.project_title}` : 'Credited to this task';
  };
  showCredit();
  const form = doc.createElement('form');
  form.id = 'task-time-review-form';
  form.className = 'file-options';
  form.style.margin = '0';
  const field = <T extends HTMLElement>(id: string, name: string, input: T): T => {
    const wrapper = doc.createElement('div');
    wrapper.style.display = 'grid';
    wrapper.style.gap = '4px';
    input.id = 'task-time-' + id;
    const label = doc.createElement('label');
    label.htmlFor = input.id;
    label.textContent = name;
    wrapper.append(label, input);
    form.append(wrapper);
    return input;
  };
  const picker = entry ? undefined : (() => {
    const choice = field('engagement', 'Engagement', doc.createElement('select'));
    choice.required = true;
    const tools = doc.createElement('div');
    const more = doc.createElement('button'); more.type = 'button'; more.textContent = 'Load more engagements'; more.hidden = true;
    const refresh = doc.createElement('button'); refresh.type = 'button'; refresh.textContent = timer ? 'Refresh engagements' : 'Refresh details'; refresh.hidden = true;
    tools.append(more, refresh); form.append(tools);
    return { choice, more, refresh };
  })();
  const minutes = field('minutes', 'Minutes worked', doc.createElement('input'));
  minutes.type = 'number'; minutes.min = '1'; minutes.step = '1'; minutes.required = true;
  if (entry) minutes.value = String(entry.minutes);
  else if (timer) minutes.value = String(Math.max(1, Math.round((timer.stopped_at - timer.started_at) / 60_000)));
  const date = field('date', 'Worked on', doc.createElement('input'));
  date.type = 'date'; date.required = true; date.value = entry?.worked_on ?? localDay(timer?.started_at ?? Date.now());
  const description = field('description', 'Description', doc.createElement('textarea'));
  description.rows = 2; description.maxLength = TASK_TIME_DESCRIPTION_MAX;
  description.value = entry?.description ?? title.slice(0, description.maxLength);
  const billable = doc.createElement('input'); billable.type = 'checkbox'; billable.checked = entry?.billable ?? false;
  const billableLabel = doc.createElement('label'); billableLabel.append(billable, ' Billable');
  form.append(billableLabel);
  const status = doc.createElement('p'); status.setAttribute('role', 'status');
  const error = doc.createElement('p'); error.setAttribute('role', 'alert'); error.tabIndex = -1; error.hidden = true;
  const submit = doc.createElement('button'); submit.type = 'submit'; submit.setAttribute('form', form.id); submit.textContent = 'Save time entry';
  submit.disabled = true;
  const moveCallers = entry ? calls.move : undefined;
  const splitReview = entry && entry.minutes >= 2 && options.splitAvailable ? moveCallers?.splitReview : undefined;
  const move = moveCallers && options.moveAvailable ? doc.createElement('button') : undefined;
  const split = splitReview ? doc.createElement('button') : undefined;
  const moveHint = move || split ? doc.createElement('p') : undefined;
  ui.body.append(summary, credit);
  if (moveHint) {
    const actions = doc.createElement('div');
    actions.style.cssText = 'display:flex; flex-wrap:wrap; gap:8px';
    if (move) { move.type = 'button'; move.textContent = 'Move entry'; actions.append(move); }
    if (split) { split.type = 'button'; split.textContent = 'Split time'; actions.append(split); }
    moveHint.hidden = true;
    moveHint.textContent = split ? 'Save your edits before changing the time allocation.' : 'Save your edits before moving this entry.';
    ui.body.append(actions, moveHint);
  }
  ui.body.append(form, status, error); ui.actions.append(submit);

  let cursor: string | undefined;
  let loading = false;
  let saving = false;
  let moving = false;
  let entryChanged = false;
  let retry: Extract<TaskTimeChangeRequest, { action: 'log' }> | undefined;
  const choices = new Map<string, TaskTimeEngagement>();
  const updateMove = () => {
    if (!entry || !moveHint) return;
    const dirty = minutes.value !== String(entry.minutes) || date.value !== entry.worked_on
      || description.value !== entry.description || billable.checked !== entry.billable;
    const disabled = saving || moving || entryChanged || dirty;
    const hideHint = !dirty || entryChanged;
    for (const button of [move, split]) if (button && button.disabled !== disabled) button.disabled = disabled;
    if (moveHint.hidden !== hideHint) moveHint.hidden = hideHint;
  };
  const controls = () => {
    const fieldsLocked = saving || moving || retry !== undefined;
    for (const input of [minutes, date, description, billable]) input.disabled = fieldsLocked;
    if (picker) {
      picker.choice.disabled = fieldsLocked || loading || choices.size === 0;
      picker.more.disabled = picker.refresh.disabled = fieldsLocked || loading;
    }
    const canSave = entry ? !entryChanged : picker && choices.has(picker.choice.value) && (timer || logTarget);
    submit.disabled = saving || moving || loading || (!retry && !canSave);
    ui.cancel.disabled = saving || moving;
    updateMove();
    submit.textContent = saving ? 'Saving…' : retry ? 'Retry save' : 'Save time entry';
  };
  const load = async (next?: string) => {
    if (!picker || loading || saving || retry) return;
    const { choice, more, refresh } = picker;
    const selected = choice.value;
    loading = true;
    error.hidden = true;
    status.textContent = 'Loading engagements…';
    controls();
    try {
      const [page, view] = await Promise.all([
        calls.engagements({ ...ref, ...(next ? { cursor: next } : {}) }),
        !timer && !next ? calls.read(ref) : undefined,
      ]);
      if (!ui.alive()) return;
      if (view) { logTarget = view.log_target; showCredit(); }
      if (!next) choices.clear();
      for (const row of page.engagements) choices.set(row.id, row);
      const prompt = doc.createElement('option'); prompt.value = ''; prompt.textContent = 'Choose an active engagement';
      choice.replaceChildren(prompt);
      for (const row of choices.values()) {
        const option = doc.createElement('option'); option.value = row.id;
        option.textContent = row.client ? row.label + ' · ' + row.client : row.label;
        choice.append(option);
      }
      choice.value = next && choices.has(selected) ? selected : '';
      cursor = page.next_cursor;
      more.hidden = !cursor;
      status.textContent = !timer && !logTarget ? 'Time logging is unavailable for this task.'
        : choices.size ? '' : 'Billable Hours has no active engagements.';
    } catch (cause) {
      if (!ui.alive()) return;
      status.textContent = '';
      error.textContent = humanizeRpcError(cause); error.hidden = false;
    } finally {
      if (ui.alive()) { loading = false; refresh.hidden = false; controls(); }
    }
  };
  picker?.choice.addEventListener('change', controls);
  picker?.more.addEventListener('click', () => { if (cursor) void load(cursor); });
  picker?.refresh.addEventListener('click', () => { void load(); });
  if (entry && moveCallers && (move || split)) {
    form.addEventListener('input', updateMove);
    form.addEventListener('change', updateMove);
    const openAllocation = async (button: HTMLButtonElement) => {
      if (button.disabled || !ui.alive()) return;
      moving = true;
      controls();
      try {
        const result = await openTaskTimeMove(doc, { ref, entry, calls: moveCallers, save, signal,
          ...(button === split && splitReview ? { split: { minutes: entry.minutes, review: splitReview } } : {}) });
        if (result) ui.close(result);
      } catch (cause) {
        if (ui.alive()) { error.textContent = humanizeRpcError(cause); error.hidden = false; }
      } finally {
        moving = false;
        if (ui.alive()) { controls(); (error.hidden ? button : error).focus(); }
      }
    };
    move?.addEventListener('click', () => { void openAllocation(move); });
    split?.addEventListener('click', () => { void openAllocation(split); });
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (loading || saving || moving || entryChanged) return;
    let input: TaskTimeChangeRequest;
    if (retry) input = retry;
    else {
      if (!form.reportValidity()) return;
      const values = {
        minutes: minutes.valueAsNumber,
        worked_on: date.value, description: description.value, billable: billable.checked,
      };
      if (entry) {
        input = { ...ref, ...values, action: 'edit', entry_id: entry.id, entry_revision: entry.edit_revision };
      } else {
        const target = picker && choices.get(picker.choice.value);
        if (!target) return;
        const draft = { ...values, engagement_id: target.id, engagement_revision: target.revision };
        if (timer) input = { ...ref, ...draft, action: 'save', timer_id: timer.timer_id };
        else if (requestId && logTarget) input = { ...ref, ...draft, action: 'log', request_id: requestId, target_revision: logTarget.revision };
        else return;
      }
    }
    saving = true; error.hidden = true; controls();
    void save(input).then(value => ui.close(value), cause => {
      if (!ui.alive()) return;
      saving = false;
      const failure = classifyRpcError(cause);
      if (input.action === 'log') {
        retry = failure.connectionCaused ? input : undefined;
        if (failure.code === 'resource_changed') { logTarget = undefined; showCredit(); }
      }
      if (input.action === 'edit' && (failure.code === 'resource_changed' || failure.code === 'records_conflict')) {
        entryChanged = true;
      }
      controls();
      error.textContent = failure.copy; error.hidden = false; error.focus();
    });
  });
  ui.show();
  if (ui.alive()) {
    minutes.focus();
    if (picker) void load();
    else controls();
  }
  return ui.result;
};

export const createTaskTimeSurface = (deps: {
  root: HTMLElement;
  callers?: TaskTimeCallers;
  current(): SelectedTask | null;
  blocked(): boolean;
}) => {
  const { root, callers } = deps;
  const doc = root.ownerDocument;
  const win = doc.defaultView!;
  let state: State | undefined;
  let clock: number | undefined;
  const slot = () => root.querySelector<HTMLElement>('[data-task-time-worked]');
  const current = (target: State) => {
    const selected = deps.current();
    return state === target && selected?.task_id === target.ref.task_id
      && selected.task_created_at === target.ref.task_created_at && selected.sequence === target.task.sequence;
  };
  const action = (name: string, label: string, disabled: boolean, id?: string, accessibleLabel?: string) =>
    `<button type="button" class="work-entity-dialog-cancel" data-task-time-action="${name}"
      data-task-focus="time:${name}${id ? ':' + e(id) : ''}"${id ? ` data-task-time-id="${e(id)}"` : ''}
      ${accessibleLabel ? ` aria-label="${e(accessibleLabel)}"` : ''}${disabled ? ' disabled' : ''}>${label}</button>`;
  const updateClock = () => {
    const label = slot()?.querySelector<HTMLElement>('[data-task-timer-elapsed]');
    const view = state?.view;
    if (label && view?.running && state?.measuredAt !== undefined) {
      label.textContent = taskTimeElapsedLabel(view.server_now - view.running.started_at + win.performance.now() - state.measuredAt);
    }
  };
  const paint = (focus?: string) => {
    const target = state; const host = slot();
    if (!target || !host) return;
    const view = target.view;
    const focused = host.contains(doc.activeElement) ? (doc.activeElement as HTMLElement).dataset.taskFocus : undefined;
    const active = view?.running;
    const here = active?.task_id === target.ref.task_id && active.task_created_at === target.ref.task_created_at;
    const disabled = Boolean(target.reading || target.writing || deps.blocked());
    host.hidden = !target.error && !view?.available && !here && !view?.stopped.length;
    host.innerHTML = host.hidden ? '' : `<section aria-labelledby="task-time-title">
      <h3 id="task-time-title" tabindex="-1">Time worked</h3>
      ${target.error ? `<p role="alert">${e(target.error)}</p>` : ''}
      ${view?.moved_to_task !== undefined ? `<p role="status">Time entry moved to ${e(view.moved_to_task || 'the selected task')}.</p>` : ''}
      ${view?.split_to_task ? `<p role="status">${view.split_to_task.minutes} min moved to ${e(view.split_to_task.title || 'the selected task')}.</p>` : ''}
      ${active && (here || view?.available) ? `<p>${here ? 'Timer running' : `Timer running on <a href="${e(serializeShellRoute('data', 'task', active.task_id))}">${e(active.task_title)}</a>`} · <span data-task-timer-elapsed></span></p>` : ''}
      ${here && active ? action('stop', 'Stop timer', disabled, active.timer_id)
        : view?.available && !active ? action('start', 'Start timer', disabled)
          : view?.available && view.timer_switch_available && active ? action('switch', 'Switch timer here', disabled, active.timer_id) : ''}
      ${view?.log_target ? action('log', 'Log time', disabled) : ''}
      ${action('refresh', 'Refresh time', disabled || target.reading === true)}
      ${view?.stopped.length ? `<ul class="work-entity-note-related" aria-label="Stopped timers">${view.stopped.map(timer => `<li>
        <span>${e(formatClientDateTime(timer.started_at))} · ${taskTimeElapsedLabel(timer.stopped_at - timer.started_at)} awaiting review</span>
        ${view.available ? action('review', 'Review time', disabled, timer.timer_id) : ''}
        ${action('discard', 'Discard timer', disabled, timer.timer_id)}
      </li>`).join('')}</ul>` : ''}
      ${!view?.available && view?.stopped.length ? '<p>Install or update Billable Hours to save this time.</p>' : ''}
      ${view?.recent_entries.length ? `<h4>Recent time entries</h4><ul class="work-entity-note-related" aria-label="Recent time entries">
        ${view.recent_entries.map(entry => `<li><strong>${entry.minutes} min</strong> · ${e(entry.worked_on)} · ${entry.billable ? 'Billable' : 'Non-billable'}
          ${entry.description ? `<p>${e(entry.description)}</p>` : ''}
          ${entry.billing ? `<p>Claimed for billing${entry.billing.reference ? ' · ' + e(entry.billing.reference) : ''}</p>`
            : isEditable(entry) ? action('edit', 'Edit time', disabled, entry.id,
              `Edit time for ${entry.worked_on}, ${counted(entry.minutes, 'minute')}`) : ''}</li>`).join('')}</ul>` : ''}
    </section>`;
    updateClock();
    if (active && !host.hidden) clock ??= win.setInterval(updateClock, 1000);
    else if (clock !== undefined) { win.clearInterval(clock); clock = undefined; }
    if (focus || focused) {
      const next = [...host.querySelectorAll<HTMLElement>('[data-task-focus]')]
        .find(control => control.dataset.taskFocus === (focus ?? focused) && !control.hasAttribute('disabled'));
      (next ?? host.querySelector<HTMLElement>('h3'))?.focus({ preventScroll: true });
    }
  };
  const accept = (target: State, view: TaskTimeView) => {
    target.view = view; target.measuredAt = win.performance.now(); target.error = undefined;
  };
  const read = async (target: State) => {
    if (!callers || target.reading || target.writing || target.review) return;
    target.reading = true;
    if (target.view || target.error) paint();
    try {
      const view = await callers.read(target.ref);
      if (current(target)) accept(target, view);
    } catch (cause) {
      if (current(target)) target.error = humanizeRpcError(cause);
    } finally {
      target.reading = false;
      if (current(target)) paint();
    }
  };
  const write = async (target: State, input: TaskTimeChangeRequest): Promise<TaskTimeView> => {
    target.writing = true;
    try { return await callers!.change(input); }
    finally { target.writing = false; }
  };
  const review = async (target: State, mode: { timer?: TaskTimeStopped; entry?: EditableTimeEntry } = {}) => {
    if (!callers || target.review) return;
    const controller = new AbortController();
    target.review = controller;
    const result = await openTaskTimeEntry(doc, { ref: target.ref, title: target.task.title, ...mode,
      logTarget: target.view?.log_target, moveAvailable: target.view?.entry_move_available === true,
      splitAvailable: target.view?.entry_split_available === true,
      calls: callers, signal: controller.signal, save: input => write(target, input) });
    target.review = undefined;
    if (!current(target)) return;
    if (result) {
      accept(target, result);
      paint(mode.entry ? 'time:edit:' + mode.entry.id : mode.timer ? 'time:start' : 'time:log');
    }
    else void read(target);
  };
  const switchTimer = async (target: State, active: TaskTimeRunning) => {
    const controller = new AbortController();
    target.review = controller;
    const input: TaskTimeChangeRequest = { ...target.ref, action: 'switch', timer_id: win.crypto.randomUUID(),
      expected_running_timer_id: active.timer_id };
    const ui = createFilePickerDialog<TaskTimeView>(doc, 'Switch timer', controller.signal);
    const review = doc.createElement('p');
    review.textContent = `Stop timing “${active.task_title}” and start timing “${target.task.title}”?`;
    const note = doc.createElement('p');
    note.textContent = 'The first task’s time will be ready in Today → Time to review.';
    const error = doc.createElement('p');
    error.setAttribute('role', 'alert'); error.tabIndex = -1; error.hidden = true;
    ui.body.append(review, note, error);
    const confirm = doc.createElement('button');
    confirm.type = 'button'; confirm.textContent = 'Switch timer';
    let attempted = false;
    let stale: string | undefined;
    confirm.addEventListener('click', () => {
      if (!ui.alive() || !current(target) || target.writing || deps.blocked()) return;
      attempted = true; error.hidden = true;
      confirm.disabled = ui.cancel.disabled = true; confirm.textContent = 'Switching…';
      void write(target, input).then(value => ui.close(value), cause => {
        if (!ui.alive()) return;
        const failure = classifyRpcError(cause);
        if (failure.code === 'resource_changed') {
          stale = failure.copy;
          ui.close();
          return;
        }
        confirm.disabled = ui.cancel.disabled = false;
        confirm.textContent = failure.connectionCaused ? 'Retry switch' : 'Switch timer';
        error.textContent = failure.copy; error.hidden = false; error.focus();
      });
    });
    ui.show(); ui.actions.append(confirm); ui.cancel.focus();
    const result = await ui.result;
    target.review = undefined;
    if (!current(target)) return;
    if (result) {
      accept(target, result);
      paint('time:stop:' + input.timer_id);
    } else if (attempted) {
      // A stale review is closed. Load the new active timer before offering a
      // new switch, and let a fresh review confirm that exact timer.
      if (stale) {
        target.view = undefined;
        target.error = stale;
      }
      await read(target);
      if (current(target) && stale) {
        target.error ??= stale;
        const running = target.view?.running;
        paint(running ? 'time:switch:' + running.timer_id : 'time:start');
      }
    }
  };
  const change = async (target: State, name: 'start' | 'stop' | 'discard', timerId: string) => {
    try {
      const pending = write(target, { ...target.ref, action: name, timer_id: timerId });
      paint();
      const value = await pending;
      if (!current(target)) return;
      if (name === 'start') target.startId = undefined;
      accept(target, value); paint(name === 'stop' ? 'time:review:' + timerId : undefined);
      const stopped = name === 'stop' && value.available ? value.stopped.find(timer => timer.timer_id === timerId) : undefined;
      if (stopped) await review(target, { timer: stopped });
    } catch (cause) {
      if (!current(target)) return;
      target.error = humanizeRpcError(cause); paint('time:refresh');
    }
  };
  const reset = () => {
    state?.review?.abort();
    state = undefined;
    if (clock !== undefined) { win.clearInterval(clock); clock = undefined; }
  };
  const onVisible = () => {
    if (state && doc.visibilityState === 'visible' && current(state)) void read(state);
  };
  doc.addEventListener('visibilitychange', onVisible);
  return {
    mount() {
      const task = deps.current();
      if (!callers || !task || !slot()) { reset(); return; }
      if (state && current(state)) { paint(); return; }
      reset();
      const target: State = { task, ref: { task_id: task.task_id, task_created_at: task.task_created_at } };
      state = target; void read(target);
    },
    handleClick(event: Event): boolean {
      const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-task-time-action]');
      const target = state;
      if (!button || !slot()?.contains(button) || !target || !current(target)) return false;
      if (button.disabled || target.reading || target.writing || target.review || deps.blocked()) return true;
      const name = button.dataset.taskTimeAction;
      const id = button.dataset.taskTimeId;
      if (name === 'refresh') void read(target);
      if (name === 'start') void change(target, name, target.startId ??= win.crypto.randomUUID());
      const active = target.view?.running;
      if (name === 'switch' && target.view?.available && target.view.timer_switch_available && active && active.timer_id === id) {
        button.focus({ preventScroll: true });
        void switchTimer(target, active);
      }
      if (name === 'log' && target.view?.log_target) {
        button.focus({ preventScroll: true });
        void review(target);
      }
      if (name === 'stop' && id) void change(target, name, id);
      if (name === 'review' && id) {
        const timer = target.view?.stopped.find(row => row.timer_id === id);
        if (timer) void review(target, { timer });
      }
      if (name === 'edit' && id) {
        const entry = target.view?.recent_entries.find(row => row.id === id);
        if (isEditable(entry)) {
          button.focus({ preventScroll: true });
          void review(target, { entry });
        }
      }
      if (name === 'discard' && id && win.confirm('Discard this stopped timer?')) void change(target, name, id);
      return true;
    },
    writing: () => state?.writing === true,
    dispose() { reset(); doc.removeEventListener('visibilitychange', onVisible); },
  };
};
