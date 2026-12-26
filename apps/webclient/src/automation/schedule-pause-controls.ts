import { zonedWallClockToEpochMs, type SchedulePauseChange, type SchedulePausePreview,
  type SchedulePausePreviewRequest, type ServerSchedule } from '@recued/contracts';
import { formatReminderTimePreview, reminderWallClockValue } from '../reminders/reminder-time.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { promptPausePreset } from './prompt-pause-controls.js';

export const RESUME_CONFLICT = 'This timed pause changed. Review the new pause before resuming.';

export interface SchedulePauseCallers {
  preview(input: SchedulePausePreviewRequest): Promise<SchedulePausePreview>;
  change(input: SchedulePauseChange): Promise<{ schedule: ServerSchedule }>;
}

export const mountSchedulePauseControls = (options: {
  host: HTMLElement;
  schedule: ServerSchedule;
  calls: SchedulePauseCallers;
  now(): number;
  onCurrent(schedule: ServerSchedule): void;
  refresh(): Promise<void>;
}) => {
  const { host, calls } = options;
  const doc = host.ownerDocument;
  const id = options.schedule.schedule_id;
  let schedule = options.schedule;
  let disposed = false;
  let editing = false;
  let reading = false;
  let saving = false;
  let generation = 0;
  let error = '';
  let proposed: SchedulePausePreview | undefined;
  let retry: SchedulePauseChange | undefined;
  const make = <K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text?: string) => {
    const element = doc.createElement(tag);
    if (text !== undefined) element.textContent = text;
    parent.append(element);
    return element;
  };
  const button = (parent: HTMLElement, label: string, action: () => void) => {
    const element = make(parent, 'button', label);
    element.type = 'button';
    element.className = 'automation-button';
    element.addEventListener('click', action);
    return element;
  };
  const actions = make(host, 'div');
  actions.className = 'automation-row-actions';
  const open = button(actions, 'Pause until…', () => {
    const state = schedule.timed_pause;
    if (!state) return;
    editing = true;
    input.value = state.pending ? reminderWallClockValue(state.pending.until_at, state.time_zone)
      : promptPausePreset(1, options.now(), state.time_zone);
    render();
    input.focus();
    void readPreview();
  });
  const resume = button(actions, 'Resume now', () => {
    const pending = schedule.timed_pause?.pending;
    if (!pending || pending.until_at <= options.now()) return;
    resume.focus({ preventScroll: true });
    void save({ schedule_id: id, until_at: null, expected_revision: pending.resume_revision });
  });
  const retrySave = button(actions, 'Check pause change', () => { if (retry) void save(retry); });
  const closeRetry = button(actions, 'Close pause review', () => {
    retry = undefined;
    editing = false;
    proposed = undefined;
    error = '';
    render();
    void options.refresh();
  });
  const editor = make(host, 'section');
  editor.className = 'automation-detail-section';
  editor.setAttribute('aria-label', 'Pause recurring recipe');
  make(editor, 'h4', 'Pause until');
  const label = make(editor, 'label');
  const labelText = make(label, 'span');
  const input = make(label, 'input');
  input.type = 'datetime-local';
  input.className = 'automation-input';
  input.addEventListener('change', () => { void readPreview(); });
  const presets = make(editor, 'div');
  presets.className = 'automation-row-actions';
  const presetButtons = ([[1, 'Tomorrow at 9am'], [7, 'Next week at 9am']] as const).map(([days, text]) =>
    button(presets, text, () => {
      const zone = schedule.timed_pause?.time_zone;
      if (!zone) return;
      input.value = promptPausePreset(days, options.now(), zone);
      void readPreview();
    }));
  const previewText = make(editor, 'p');
  previewText.setAttribute('role', 'status');
  const reviewText = make(editor, 'p');
  const confirmActions = make(editor, 'div');
  confirmActions.className = 'automation-row-actions';
  const retryPreview = button(confirmActions, 'Retry preview', () => { void readPreview(); });
  const apply = button(confirmActions, 'Save pause', () => {
    if (proposed) {
      apply.focus({ preventScroll: true });
      void save({ schedule_id: id, until_at: proposed.until_at, expected_revision: proposed.revision });
    }
  });
  const cancel = button(confirmActions, 'Cancel', () => {
    editing = false; proposed = undefined; reading = false; error = ''; generation++;
    render(); open.focus();
  });
  const feedback = make(host, 'p');
  feedback.className = 'automation-row-error';
  feedback.setAttribute('role', 'alert');

  function render(): void {
    if (disposed) return;
    const state = schedule.timed_pause;
    const pending = state?.pending;
    const words = (at: number, zone: string) => formatReminderTimePreview(at, zone);
    const active = pending !== undefined && pending.until_at > options.now();
    host.toggleAttribute('data-reviewing-pause', editing || !!retry);
    open.hidden = editing || !!retry || !state?.can_pause;
    open.textContent = active ? 'Change resume time' : 'Pause until…';
    open.disabled = saving;
    resume.hidden = editing || !!retry || !active;
    resume.disabled = saving;
    retrySave.hidden = !retry;
    retrySave.disabled = saving;
    retrySave.textContent = saving ? 'Checking…' : 'Check pause change';
    closeRetry.hidden = !retry;
    closeRetry.disabled = saving;
    editor.hidden = !editing;
    labelText.textContent = `Resume time (${state?.time_zone ?? ''})`;
    input.disabled = saving || !!retry;
    for (const preset of presetButtons) preset.disabled = input.disabled;
    previewText.textContent = reading ? 'Checking the first run…'
      : proposed ? `First run ${words(proposed.first_run_at, proposed.time_zone)} (${proposed.time_zone}). Runs before the resume time are skipped.` : '';
    reviewText.hidden = proposed?.reviewed_run_at === undefined;
    reviewText.textContent = proposed?.reviewed_run_at === undefined ? ''
      : `The saved approval for ${words(proposed.reviewed_run_at, proposed.time_zone)} will end.`;
    apply.textContent = saving ? 'Saving…' : 'Save pause';
    apply.disabled = saving || !!retry || reading || !proposed || proposed.until_at <= options.now();
    retryPreview.hidden = !error || !!proposed || !!retry;
    retryPreview.disabled = saving || reading;
    cancel.disabled = saving || !!retry;
    feedback.textContent = error;
    feedback.hidden = !error;
  }

  async function readPreview(): Promise<void> {
    const mine = ++generation;
    const zone = schedule.timed_pause?.time_zone;
    proposed = undefined;
    error = '';
    const at = zone ? zonedWallClockToEpochMs(input.value, zone) : null;
    if (at === null || !zone || at <= options.now() || reminderWallClockValue(at, zone) !== input.value) {
      reading = false;
      error = 'Choose a future time that exists in the schedule’s time zone.';
      render();
      return;
    }
    reading = true;
    render();
    try {
      const result = await calls.preview({ schedule_id: id, until_at: at });
      if (disposed || mine !== generation) return;
      if (result.schedule_id !== id || result.until_at !== at || result.time_zone !== zone
        || !Number.isSafeInteger(result.first_run_at) || result.first_run_at < at || !result.revision) {
        throw new Error('The resume time and first run could not be confirmed.');
      }
      proposed = result;
    } catch (failure) {
      if (!disposed && mine === generation) error = humanizeRpcError(failure);
    } finally {
      if (!disposed && mine === generation) { reading = false; render(); }
    }
  }

  async function save(request: SchedulePauseChange): Promise<void> {
    if (disposed || saving) return;
    saving = true;
    error = '';
    render();
    try {
      const result = await calls.change(request);
      if (disposed) return;
      if (result.schedule.schedule_id !== id || !result.schedule.timed_pause) throw new Error('The schedule change could not be confirmed.');
      retry = undefined;
      editing = false;
      proposed = undefined;
      options.onCurrent(result.schedule);
    } catch (failure) {
      if (disposed) return;
      const code = classifyRpcError(failure).code;
      error = code === 'conflict' && request.until_at === null
        ? RESUME_CONFLICT : humanizeRpcError(failure);
      if (code && ['bad_request', 'conflict', 'forbidden', 'unauthorized', 'not_found', 'unknown_method', 'unavailable',
        'preapproval_target_mismatch', 'preapproval_stale', 'storage_pressure'].includes(code)) {
        retry = undefined;
        proposed = undefined;
        await options.refresh().catch(() => { /* Keep the original message visible. */ });
      } else {
        retry = request;
      }
    } finally {
      saving = false;
      render();
      if (!disposed && !open.hidden && (doc.activeElement === doc.body || host.contains(doc.activeElement))) {
        open.focus({ preventScroll: true });
      }
    }
  }

  render();
  return {
    update(row: ServerSchedule) {
      const zoneChanged = row.timed_pause?.time_zone !== schedule.timed_pause?.time_zone;
      schedule = row;
      if (zoneChanged && editing && !saving && !retry) {
        generation++; reading = false; proposed = undefined;
        error = 'The schedule’s time zone changed. Check the resume time again.';
      }
      render();
    },
    pending: () => saving,
    dispose() { disposed = true; generation++; },
  };
};
