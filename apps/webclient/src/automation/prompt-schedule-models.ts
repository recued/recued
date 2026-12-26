import {
  isPromptScheduleModel, promptModelRecoveryLink, type PromptModelIssue,
  type PromptModelOption, type PromptModelOptions, type PromptScheduleModel,
} from '@recued/contracts';

const statusCopy: Record<PromptModelOption['status'], string> = {
  ready: 'Ready now', cooldown: 'Temporarily unavailable', unavailable: 'Unavailable',
  account_limit: 'Account limit reached', daily_limit: 'Daily token limit reached', reconnect: 'Sign in again',
};

/** D-344 slice D — a model, named as Settings → AI / Models names the sources. */
export const SCHEDULE_MODEL_LABELS: Record<PromptScheduleModel, string> = {
  slot_1: 'Slot 1: fast',
  slot_2: 'Slot 2: better, slower thinking',
  free_pool: 'Free pool',
  account_pool: 'Connected pool (uses your plans or credits)',
};
export const SCHEDULE_MODEL_CHOICES: ReadonlyArray<readonly ['' | PromptScheduleModel, string]> = [
  ['', 'Chat default'], ['slot_1', SCHEDULE_MODEL_LABELS.slot_1], ['slot_2', SCHEDULE_MODEL_LABELS.slot_2],
  ['free_pool', SCHEDULE_MODEL_LABELS.free_pool],
];

const sourceName: Record<PromptScheduleModel | 'automatic', string> = {
  slot_1: 'Slot 1', slot_2: 'Slot 2', free_pool: 'Free pool', account_pool: 'Connected pool', automatic: 'Automatic',
};

export const modelRecovery = (doc: Document, issue: PromptModelIssue | 'unavailable') => {
  const link = doc.createElement('a');
  link.href = promptModelRecoveryLink(issue);
  link.textContent = issue === 'reconnect' || issue === 'account_limit' ? 'Review AI accounts' : 'Review AI / Models';
  return link;
};

export const modelFailureText: Record<PromptModelIssue, string> = {
  account_limit: 'The AI account reached its usage limit.',
  daily_limit: 'The model reached its daily token limit.',
  reconnect: 'The AI account needs you to sign in again.',
  mixed: 'The selected models need sign-in or have reached usage limits.',
};

const identity = (option: PromptModelOption) =>
  [option.model || 'No model', option.provider, option.account].filter(Boolean).join(' · ');

/** Keep the saved source independent of the current account and model. A
 * preview can change option labels, never the selection or save readiness. */
export const mountScheduleModelInfo = (
  select: HTMLSelectElement, host: HTMLElement, override?: PromptModelOptions['default_source'],
  /** What none of them being ready means there. */
  noneReady = 'Runs may fail until a model is available.',
) => {
  const doc = host.ownerDocument;
  const original = new Map<string, string>();
  let snapshot: PromptModelOptions | undefined;
  const render = () => {
    const data = snapshot;
    const inherited = override ?? data?.default_source ?? 'automatic';
    for (const option of Array.from(select.options)) {
      const key = option.value;
      if (!original.has(key)) original.set(key, option.text);
      const label = original.get(key)!;
      if (!data || !isPromptScheduleModel(key)) {
        option.text = data && !key ? label + ' · ' + sourceName[inherited] : label;
      } else if (key === 'slot_1' || key === 'slot_2') {
        const slot = data[key];
        option.text = sourceName[key] + ' · ' + (slot
          ? [slot.model, slot.account, statusCopy[slot.status]].filter(Boolean).join(' · ') : 'Not configured');
      } else {
        const pool = data[key];
        option.text = label + ' · ' + (pool.length ? pool.filter(m => m.status === 'ready').length + ' of ' + pool.length + ' ready' : 'Empty');
      }
    }
    const expanded = host.querySelector('details')?.open;
    host.replaceChildren();
    host.hidden = !data;
    if (!data) return;
    const source = isPromptScheduleModel(select.value) ? select.value : inherited;
    const slots = source === 'automatic' ? [data.slot_1, data.slot_2] : source === 'slot_1' || source === 'slot_2' ? [data[source]] : data[source];
    const candidates = slots.filter((s): s is PromptModelOption => !!s);
    const summary = doc.createElement('strong');
    const count = candidates.filter(m => m.status === 'ready').length;
    const only = candidates.length === 1 ? candidates[0] : undefined;
    summary.textContent = !candidates.length ? 'No model configured'
      : only ? statusCopy[only.status] : count + ' of ' + candidates.length + ' ready now';
    summary.dataset.ready = String(count > 0);
    host.append(summary);
    if (!select.value) host.append(' · ' + (override ? 'This conversation' : 'Chat default') + ' · ' + sourceName[source]);
    if (only) {
      const detail = doc.createElement('div');
      detail.textContent = identity(only);
      host.append(detail);
    } else if (candidates.length) {
      const details = doc.createElement('details'), caption = doc.createElement('summary');
      caption.textContent = 'See models and accounts';
      details.open = !!expanded;
      details.append(caption);
      for (const candidate of candidates) {
        const detail = doc.createElement('div');
        detail.textContent = identity(candidate) + ' · ' + statusCopy[candidate.status];
        details.append(detail);
      }
      host.append(details);
    }
    if (count === 0) {
      const statuses = new Set(candidates.map(m => m.status));
      const issue = statuses.size > 1 ? 'mixed' : candidates[0]?.status ?? 'unavailable';
      const note = doc.createElement('div');
      note.append(`${noneReady} `);
      if (issue !== 'cooldown' && issue !== 'ready') note.append(modelRecovery(doc, issue));
      host.append(note);
    }
  };
  select.addEventListener('change', render);
  return (value?: PromptModelOptions) => { snapshot = value; render(); };
};
