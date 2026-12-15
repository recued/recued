import type {
  AutomationDealPause, AutomationDealPauseStart, AutomationTraceDeal, Conn, ServerRpcRegistry,
} from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { appendAutomationDealPicker } from './automation-deal-picker.js';

export const mountAutomationDealPausesPanel = (options: {
  host: HTMLDetailsElement;
  triggerId: string;
  call: Conn<ServerRpcRegistry>;
  beginWork?(): () => void;
}) => {
  const { host, call, triggerId: trigger_id } = options;
  const doc = host.ownerDocument;
  const root = doc.createElement('div');
  root.className = 'automation-deal-pauses';
  root.dataset.automationDealPauses = '';
  host.append(root);
  let pauses: AutomationDealPause[] | null = null;
  let results: AutomationTraceDeal[] | null = null;
  let query = '', selected = '', resumeTime = '', status = '', error = '';
  let pendingStart: AutomationDealPauseStart | undefined;
  let busy = false, disposed = false;
  let expiry: ReturnType<typeof setTimeout> | undefined;

  const element = <T extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: T, text?: string): HTMLElementTagNameMap[T] => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    parent.append(node);
    return node;
  };
  const button = (parent: HTMLElement, label: string, key: string, action: () => void) => {
    const node = element(parent, 'button', label);
    node.type = 'button';
    node.className = 'automation-button';
    node.dataset.dealPauseFocus = key;
    node.disabled = busy;
    node.addEventListener('click', () => { if (!busy && !disposed) action(); });
    return node;
  };

  const act = async (action: () => Promise<void>, focus?: string, mutation = false): Promise<void> => {
    if (busy || disposed) return;
    busy = true;
    error = '';
    status = '';
    root.setAttribute('aria-busy', 'true');
    const previous = root.contains(doc.activeElement) ? (doc.activeElement as HTMLElement).dataset.dealPauseFocus : undefined;
    const finish = mutation ? options.beginWork?.() : undefined;
    for (const control of root.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button, input, select')) {
      control.disabled = true;
    }
    try { await action(); }
    catch (failure) { error = humanizeRpcError(failure); }
    finally {
      finish?.();
      busy = false;
      if (!disposed) {
        const restore = root.contains(doc.activeElement) || doc.activeElement === doc.body;
        render();
        if (restore) {
          const key = error ? previous : focus ?? previous;
          Array.from(root.querySelectorAll<HTMLElement>('[data-deal-pause-focus]'))
            .find(node => node.dataset.dealPauseFocus === key)?.focus();
        }
      }
    }
  };
  const read = async () => { pauses = (await call('automation.deal_pauses.list', { trigger_id }, { replay: false })).pauses; };

  const render = () => {
    clearTimeout(expiry);
    root.replaceChildren();
    root.toggleAttribute('aria-busy', busy);
    if (status) {
      const notice = element(root, 'p', status);
      notice.setAttribute('role', 'status');
      notice.tabIndex = -1;
      notice.dataset.dealPauseFocus = 'status';
    }
    if (error) {
      element(root, 'p', error).setAttribute('role', 'alert');
      button(root, 'Refresh pauses', 'refresh', () => { void act(read); });
    }
    if (pauses === null) {
      if (!error) element(root, 'p', 'Checking deal pauses…').setAttribute('role', 'status');
      return;
    }
    if (pauses.length) {
      const list = element(root, 'ul');
      for (const pause of pauses) {
        const item = element(list, 'li');
        element(item, 'p', `${pause.deal.title} · ${pause.deal.source}`);
        element(item, 'p', `Paused until ${formatClientDateTime(pause.resume_at, { includeSeconds: false })}`);
        const resume = button(item, 'Resume now', pause.pause_id, () => { void act(async () => {
          pauses = (await call('automation.deal_pauses.resume', { trigger_id, pause_id: pause.pause_id }, { replay: false })).pauses;
          status = 'This deal can start the rule on its next qualifying change.';
        }, 'status', true); });
        resume.setAttribute('aria-label', `Resume now for ${pause.deal.title}`);
      }
      const next = Math.min(...pauses.map(pause => pause.resume_at));
      if (host.open && next > Date.now()) expiry = setTimeout(() => { void act(read); },
        Math.min(next - Date.now() + 100, 2_147_483_647));
    }
    let updateApply = () => {};
    const { input, picker } = appendAutomationDealPicker(root, {
      query, results, selected, busy,
      queryChanged: value => { query = value; },
      search: value => { void act(async () => {
        results = (await call('automation.trace.search', { trigger_id, query: value }, { replay: false })).deals;
        selected = '';
      }, 'deals'); },
      select: value => { selected = value; updateApply(); },
    });
    input.dataset.dealPauseFocus = 'query';
    if (!picker) return;
    picker.dataset.dealPauseFocus = 'deals';
    const label = element(root, 'label', 'Resume at');
    const date = element(label, 'input');
    date.type = 'datetime-local';
    date.value = resumeTime;
    date.dataset.dealPauseFocus = 'resume-date';
    date.addEventListener('input', () => { resumeTime = date.value; updateApply(); });
    const apply = button(root, 'Pause for this deal', 'apply', () => { void act(async () => {
      const resume_at = new Date(resumeTime).getTime();
      const request = pendingStart?.deal_id === selected && pendingStart.resume_at === resume_at ? pendingStart
        : { trigger_id, deal_id: selected, request_id: crypto.randomUUID(), resume_at };
      pendingStart = request;
      pauses = (await call('automation.deal_pauses.start', request, { replay: false })).pauses;
      status = pauses.some(pause => pause.pause_id === request.request_id) ? 'Paused for this deal.' : 'The pause has already ended.';
      pendingStart = undefined;
      selected = resumeTime = '';
    }, 'status', true); });
    updateApply = () => { apply.disabled = busy || !selected || !Number.isFinite(new Date(resumeTime).getTime()); };
    updateApply();
  };

  const toggle = () => {
    clearTimeout(expiry);
    if (host.open) void act(read);
  };
  host.addEventListener('toggle', toggle);
  render();
  void act(read);
  return {
    dispose() {
      disposed = true;
      clearTimeout(expiry);
      host.removeEventListener('toggle', toggle);
      root.remove();
    },
  };
};
