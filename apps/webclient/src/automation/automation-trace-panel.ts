import type {
  AutomationTraceDeal,
  AutomationTraceSkip,
  AutomationTraceStart,
  AutomationTraceView,
  Conn,
  RehearsalCase,
  ServerRpcRegistry,
} from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';
import { serializeShellRoute } from '../shell/route.js';
import { appendAutomationDealPicker } from './automation-deal-picker.js';

const skipping = (decision: AutomationTraceSkip): string => {
  switch (decision.reason) {
    case 'changed_fields': return decision.fields.length === 1
      ? `Skipped because ${decision.fields[0]} stayed the same.`
      : `Skipped because the watched fields ${decision.fields.join(', ')} stayed the same.`;
    case 'payload_filter': return `Skipped because ${decision.field} did not match the rule.`;
    case 'event_pattern': return 'Skipped because this event type or source did not match the rule.';
    case 'rule_off': return 'The rule was switched off when the change arrived.';
    case 'rule_removed': return 'The rule was removed before the change arrived.';
    case 'source_changed': return 'The connection changed during the trace. Pick a deal from the current connection.';
    case 'source_syncing': return 'The source was still completing its initial sync.';
    case 'vault_locked': return 'The vault was locked when this change was evaluated.';
    case 'paused': return 'Automation was paused.';
    case 'deal_paused': return 'Skipped because this automation was paused for the deal.';
    case 'stopped': return 'The server stopped dispatching before this change could start a run.';
    case 'not_admitted': return 'The rule did not admit a run for this change.';
    case 'dish_off': return 'The dish was switched off or removed before dispatch.';
    case 'queue_full': return 'The dispatch queue was full when this change arrived.';
    case 'coalesced': return 'Recued combined this change with another queued change.';
    case 'dispatch_unconfirmed': return 'Recued received the change. It could not confirm that this rule accepted it.';
    case 'start_failed': return 'The rule encountered an error before the trace could link a run.';
  }
};

const summary = (view: AutomationTraceView): string => {
  const { decision } = view;
  switch (decision.state) {
    case 'waiting': return `Waiting for the next synced change until ${formatClientDateTime(view.observe_until, { includeSeconds: false })}.`;
    case 'queued': return 'The rule selected this change. Waiting for a run to start.';
    case 'expired': return 'No synced change was observed for this deal during the trace.';
    case 'unresolved': return 'Recued observed the change. The trace ended before a run could be linked.';
    case 'started': return 'This change started a run.';
    case 'skipped': return skipping(decision);
  }
};

const observing = (view: AutomationTraceView | null): boolean =>
  view?.decision.state === 'waiting' || view?.decision.state === 'queued';

export const mountAutomationTracePanel = (options: {
  host: HTMLDetailsElement;
  triggerId: string;
  call: Conn<ServerRpcRegistry>;
  useInRehearsal(scenario: RehearsalCase): Promise<void>;
}) => {
  const { host, call, triggerId: trigger_id } = options;
  const doc = host.ownerDocument;
  const root = doc.createElement('div');
  root.className = 'automation-trace';
  root.dataset.automationTrace = '';
  host.append(root);
  let view: AutomationTraceView | null = null;
  let results: AutomationTraceDeal[] | null = null;
  let query = '', selected = '', error = '';
  let observationWindow: NonNullable<AutomationTraceStart['window']> = '30m';
  let pendingStart: AutomationTraceStart | undefined;
  let busy = false, reading = false, disposed = false, actionEpoch = 0;
  let poll: ReturnType<typeof setTimeout> | undefined;

  const element = <T extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: T, text?: string) => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    parent.append(node);
    return node;
  };
  const button = (parent: HTMLElement, label: string, action: () => void) => {
    const node = element(parent, 'button', label);
    node.type = 'button';
    node.className = 'automation-button';
    node.disabled = busy;
    node.dataset.traceFocus = label;
    node.addEventListener('click', () => { if (!busy && !disposed) action(); });
    return node;
  };
  const schedule = () => {
    clearTimeout(poll);
    if (!disposed && !error && host.open && host.isConnected && observing(view)) {
      poll = setTimeout(() => { void refresh(false); }, 1500);
    }
  };
  const act = async (action: () => Promise<void>, nextFocus?: string): Promise<void> => {
    if (busy || disposed) return;
    actionEpoch++;
    const focus = root.contains(doc.activeElement) ? (doc.activeElement as HTMLElement).dataset.traceFocus : undefined;
    busy = true;
    error = '';
    clearTimeout(poll);
    root.setAttribute('aria-busy', 'true');
    for (const control of root.querySelectorAll('button')) control.disabled = true;
    try { await action(); }
    catch (failure) { error = failure instanceof Error ? failure.message : 'The trace could not be checked.'; }
    finally {
      busy = false;
      if (!disposed) {
        const keepFocus = root.contains(doc.activeElement) || doc.activeElement === doc.body;
        render();
        if (keepFocus) {
          const desired = error ? focus : nextFocus ?? focus;
          Array.from(root.querySelectorAll<HTMLElement>('[data-trace-focus]'))
            .find(node => node.dataset.traceFocus === desired)?.focus();
        }
        schedule();
      }
    }
  };

  const load = () => call('automation.trace.get', { trigger_id }, { replay: false });
  const accept = (next: AutomationTraceView | null): void => {
    if (disposed) return;
    if (view && !next) error = 'This trace is no longer available. You can start a new one.';
    view = next;
    if (next) pendingStart = undefined;
  };
  const read = async () => { accept(await load()); };
  const refresh = async (manual: boolean): Promise<void> => {
    if (manual) { await act(read); return; }
    if (disposed || busy || reading || !host.open || !host.isConnected) return;
    const epoch = actionEpoch;
    const before = JSON.stringify(view);
    reading = true;
    try {
      const next = await load();
      if (epoch === actionEpoch) accept(next);
    } catch (failure) {
      if (epoch === actionEpoch) error = failure instanceof Error ? failure.message : 'The trace could not be checked.';
    }
    finally {
      reading = false;
      if (!disposed && !busy) {
        if (epoch === actionEpoch && (error || before !== JSON.stringify(view))) render();
        schedule();
      }
    }
  };

  const render = () => {
    root.replaceChildren();
    root.setAttribute('aria-busy', String(busy));
    if (error) element(root, 'p', error).setAttribute('role', 'alert');
    if (view) {
      const trace = view;
      element(root, 'p', `${trace.deal.title} · ${trace.deal.source}`);
      const status = element(root, 'p', summary(trace));
      status.setAttribute('role', 'status');
      status.tabIndex = -1;
      status.dataset.traceFocus = 'status';
      if (trace.event) {
        const when = formatClientDateTime(trace.event.at);
        element(root, 'p', `${trace.event.kind === 'updated' ? 'Deal updated' : 'Deal received'} · ${when}`);
        if (trace.event.changed_fields?.length) element(root, 'p', `Changed fields · ${trace.event.changed_fields.join(', ')}`);
      }
      if (trace.scenario?.input.kind === 'event') {
        const data = trace.scenario.input.event;
        const values = element(root, 'details');
        element(values, 'summary', 'View captured values');
        element(values, 'pre', JSON.stringify({ before: data.prev, after: data.record }, null, 2)).tabIndex = 0;
      }
      const controls = element(root, 'div');
      controls.className = 'automation-trace-actions';
      if (trace.decision.state === 'started') {
        const link = element(controls, 'a', 'Open run');
        link.href = serializeShellRoute('logs', trace.decision.run_id);
      }
      if (trace.scenario) {
        button(controls, 'Use in Rehearsal', () => { void act(() => options.useInRehearsal(trace.scenario!)); });
      }
      if (observing(trace) || error) button(controls, 'Check trace', () => { void refresh(true); });
      button(controls, observing(trace) ? 'Cancel trace' : 'Clear trace', () => {
        void act(async () => {
          await call('automation.trace.clear', { trigger_id, trace_id: trace.id }, { replay: false });
          view = null;
          pendingStart = undefined;
        }, 'deal-query');
      });
      return;
    }

    let updateStart = () => {};
    const { input, picker } = appendAutomationDealPicker(root, {
      query, results, selected, busy,
      queryChanged: value => { query = value; },
      search: value => { void act(async () => {
        const result = await call('automation.trace.search', { trigger_id, query: value }, { replay: false });
        results = result.deals;
        selected = '';
      }, 'deal-results'); },
      select: value => { selected = value; updateStart(); },
    });
    input.dataset.traceFocus = 'deal-query';
    if (picker) {
      picker.dataset.traceFocus = 'deal-results';
      const windowLabel = element(root, 'label', 'Observation window');
      const windowPicker = element(windowLabel, 'select');
      element(windowPicker, 'option', '30 minutes').value = '30m';
      element(windowPicker, 'option', '8 hours').value = '8h';
      windowPicker.value = observationWindow;
      const retryRequest = () => pendingStart?.deal_id === selected && pendingStart.window === observationWindow ? pendingStart : undefined;
      const start = button(root, retryRequest() ? 'Retry trace' : 'Start trace', () => {
        if (!selected) return;
        void act(async () => {
          const request = retryRequest() ?? { trigger_id, deal_id: selected, request_id: crypto.randomUUID(), window: observationWindow };
          pendingStart = request;
          view = await call('automation.trace.start', request, { replay: false });
          pendingStart = undefined;
        }, 'status');
      });
      updateStart = () => {
        start.disabled = busy || !selected;
        start.textContent = retryRequest() ? 'Retry trace' : 'Start trace';
        start.dataset.traceFocus = start.textContent;
      };
      windowPicker.addEventListener('change', () => { observationWindow = windowPicker.value === '8h' ? '8h' : '30m'; updateStart(); });
      updateStart();
    }
    if (error) button(root, 'Check trace', () => { void refresh(true); });
  };

  const toggle = () => {
    clearTimeout(poll);
    if (host.open) void refresh(false);
  };
  host.addEventListener('toggle', toggle);
  render();
  void act(read);
  return {
    dispose() {
      disposed = true;
      clearTimeout(poll);
      host.removeEventListener('toggle', toggle);
      root.remove();
    },
  };
};
