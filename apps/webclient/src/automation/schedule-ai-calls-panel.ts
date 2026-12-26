import { DAY_MS, type Conn, type ScheduleAiCallAllowance, type ServerRpcRegistry } from '@recued/contracts';
import { counted } from '@recued/ui-shared';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { serializeLogsRunAddress } from '../shell/route.js';

const utcTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
});

export const mountScheduleAiCallsPanel = (options: {
  host: HTMLElement;
  scheduleId: string;
  call: Conn<ServerRpcRegistry>;
}) => {
  const { host, scheduleId, call } = options;
  const doc = host.ownerDocument;
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) => {
    const element = doc.createElement(tag);
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const button = (text: string) => {
    const element = node('button', text);
    element.type = 'button';
    element.className = 'automation-button';
    return element;
  };
  const usage = node('p', 'Loading AI call usage…');
  usage.setAttribute('role', 'status');
  const stopped = node('p');
  const receipt = doc.createTextNode('');
  const runLink = node('a', 'View stopped run');
  stopped.append(receipt, runLink);
  const error = node('p');
  error.className = 'automation-row-error';
  error.setAttribute('role', 'alert');
  const retry = button('Retry reading usage');
  const edit = button('Set limit');
  const actions = node('div');
  actions.className = 'automation-row-actions';
  actions.append(edit, retry);
  const form = node('form');
  const label = node('label', 'Maximum AI calls per day ');
  const input = node('input');
  input.type = 'number';
  input.className = 'automation-input';
  input.min = '1';
  input.max = String(Number.MAX_SAFE_INTEGER);
  input.step = '1';
  input.placeholder = 'Unlimited';
  label.append(input);
  const formActions = node('div');
  formActions.className = 'automation-row-actions';
  const save = button('Save limit');
  save.type = 'submit';
  const cancel = button('Cancel');
  formActions.append(save, cancel);
  form.append(label, node('p', 'Leave empty for unlimited calls.'), formActions);
  host.append(node('h3', 'Daily AI call limit'), usage, stopped, error, actions, form);

  let view: ScheduleAiCallAllowance | undefined;
  let editing: { expected: number | null } | undefined;
  let loadError = '';
  let saveError = '';
  let saving = false;
  let reading = false;
  let refreshQueued = false;
  let disposed = false;
  let saveVersion = 0;
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => editing !== undefined && editing.expected !== view?.limit;
  const render = () => {
    if (disposed) return;
    if (view) {
      const count = view.limit === null ? `${counted(view.used, 'call')} used` : `${view.used.toLocaleString()} of ${counted(view.limit, 'call')} used`;
      const text = `${count}. Resets ${utcTime.format(view.resets_at)} UTC.`;
      if (usage.textContent !== text) usage.textContent = text;
    } else {
      usage.textContent = reading ? 'Loading AI call usage…' : '';
    }
    const lastStop = view?.last_stop;
    stopped.hidden = lastStop === undefined;
    if (lastStop) {
      receipt.textContent = `Stopped ${utcTime.format(lastStop.stopped_at)} UTC with ${lastStop.used.toLocaleString()} calls used that day. `;
      runLink.href = serializeLogsRunAddress({ runId: lastStop.run_id });
    }
    error.textContent = changed()
      ? 'The saved limit changed. Close and reopen the editor to review it.'
      : saveError || loadError;
    error.hidden = error.textContent === '';
    edit.hidden = editing !== undefined || view === undefined;
    edit.textContent = view?.limit != null ? 'Edit limit' : 'Set limit';
    retry.hidden = loadError === '';
    retry.disabled = reading || saving;
    form.hidden = editing === undefined;
    save.setAttribute('aria-disabled', String(saving || changed()));
    save.textContent = saving ? 'Saving…' : 'Save limit';
    cancel.disabled = saving;
    input.readOnly = saving;
  };

  const refresh = async (): Promise<void> => {
    if (disposed || host.hidden) return;
    if (reading || saving) { refreshQueued = true; return; }
    reading = true;
    refreshQueued = false;
    const version = saveVersion;
    render();
    try {
      const fresh = await call('schedules.ai_calls.get', { schedule_id: scheduleId });
      if (version === saveVersion) {
        updateView(fresh);
        loadError = '';
      }
    } catch (failure) {
      if (version !== saveVersion) return;
      const classified = classifyRpcError(failure);
      if (classified.code === 'unknown_method' || classified.code === 'not_configured' || classified.code === 'forbidden') {
        host.hidden = true;
      } else {
        loadError = classified.copy;
      }
    } finally {
      reading = false;
      render();
      if (refreshQueued) void refresh();
    }
  };
  const updateView = (fresh: ScheduleAiCallAllowance) => {
    if (disposed) return;
    view = fresh;
    clearTimeout(resetTimer);
    const remaining = fresh.resets_at - Date.now();
    if (remaining > 0 && remaining <= DAY_MS) {
      resetTimer = setTimeout(() => { void refresh(); }, remaining + 250);
    }
  };
  retry.addEventListener('click', () => { void refresh(); });
  edit.addEventListener('click', () => {
    if (!view) return;
    editing = { expected: view.limit };
    input.value = view.limit?.toString() ?? '';
    saveError = '';
    render();
    input.focus();
  });
  const finishEditing = () => {
    const restoreFocus = form.contains(doc.activeElement);
    editing = undefined;
    saveError = '';
    render();
    if (restoreFocus) edit.focus();
  };
  cancel.addEventListener('click', finishEditing);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!editing || saving || changed() || !form.reportValidity()) return;
    const expected = editing.expected;
    const limit = input.value === '' ? null : input.valueAsNumber;
    saving = true;
    saveError = '';
    saveVersion += 1;
    render();
    void (async () => {
      try {
        updateView(await call('schedules.ai_calls.set_limit', { schedule_id: scheduleId, limit, expected_limit: expected }));
        loadError = '';
        if (!disposed) finishEditing();
      } catch (failure) {
        const classified = classifyRpcError(failure);
        saveError = classified.copy;
        if (classified.code === 'conflict') refreshQueued = true;
      } finally {
        saving = false;
        render();
        if (refreshQueued) void refresh();
      }
    })();
  });
  void refresh();
  return {
    refresh,
    hasInFlightWork: () => saving || (editing !== undefined && input.value !== (editing.expected?.toString() ?? '')),
    dispose: () => { disposed = true; clearTimeout(resetTimer); host.remove(); },
  };
};
