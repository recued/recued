import { assetConditionHolds, YOURS_RULE_FIELDS, type Asset, type AssetRule, type YoursCommand, type YoursRuleChanges,
  type YoursRuleReview, type YoursSnapshot } from '@recued/contracts';
import { assetFieldName, readingValueWords } from './reading-words.js';
import { yoursCalendarDate } from './yours-dates.js';

export type RuleWrite = Extract<YoursCommand, { action: 'rule.save' | 'rule.edit' | 'rule.mute' | 'rule.delete' | 'rule.replace_task' }>;
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  return Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) =>
    Object.hasOwn(b, k) && same(v, (b as Record<string, unknown>)[k]));
};

export const changedRuleFields = (before: AssetRule, next: AssetRule): YoursRuleChanges =>
  Object.fromEntries(YOURS_RULE_FIELDS.filter(key => !same(before[key], next[key])).map(key => [key, next[key]]));

export const ruleId = (input: RuleWrite) => input.action === 'rule.save' ? input.rule.id : input.rule_id;

/** Read back just the intended result. In particular a replacement needs a new pending
 * commitment, and a removed asset is not evidence of a successful rule deletion. */
export const ruleWriteSaved = (input: RuleWrite, snapshot: YoursSnapshot, prior?: YoursRuleReview) => {
  const asset = snapshot.assets.find(a => a.id === input.asset_id);
  if (!asset || !snapshot.asset_rule_reviews) return false;
  const rule = asset.rules.find(r => r.id === ruleId(input));
  const before = prior?.task;
  const stillOpen = before?.state === 'pending' && snapshot.occurrences.some(row => row.asset_id === asset.id && row.commitment?.id === before.id);
  if (input.action === 'rule.delete') return !rule && !stillOpen;
  const review = snapshot.asset_rule_reviews.find(row => row.rule_id === rule?.id);
  if (!rule || !review) return false;
  const task = review.task;
  switch (input.action) {
    case 'rule.save': return same(rule, input.rule);
    case 'rule.edit': {
      if (!YOURS_RULE_FIELDS.every(key => !Object.hasOwn(input.changes, key) || same(rule[key], input.changes[key]))) return false;
      if (before?.state !== 'pending') return true;
      if (!rule.enabled || rule.reaction.occurrence !== 'action') return !stillOpen && task?.state !== 'pending';
      return !!input.changes.when || same(task, before);
    }
    case 'rule.mute': return rule.muted === input.muted && same(task, before);
    case 'rule.replace_task': return task?.state === 'pending' && task.id !== before?.id;
  }
};

export const taskWords = (rule: AssetRule, review?: YoursRuleReview) => {
  if (!review) return 'Task status unavailable';
  if (review.task?.state === 'pending') return 'Open task';
  if (review.task?.state === 'cancelled') return 'Task cancelled';
  if (review.task?.state === 'fulfilled') return 'Task completed';
  if (review.task?.state === 'expired') return 'Task expired';
  if (!rule.enabled) return 'Disabled';
  if (review.needs_input) return 'Missing information';
  if (rule.reaction.state) return 'Shown while active';
  if (!rule.reaction.occurrence) return 'No task or notice';
  return rule.reaction.occurrence === 'notice' ? 'Notice' : 'No open task';
};

export const ruleDelivery = (rule: AssetRule, review?: YoursRuleReview) => {
  if (!rule.enabled) return 'Rule disabled';
  if (!rule.reaction.notify) return 'Notifications off';
  if (rule.muted) return 'Reminders muted';
  if (review?.task && review.task.state !== 'pending') return 'No active reminders for this task';
  if (review?.needs_input && !review.task) return 'Waiting for a saved value';
  return 'Notifications on';
};

export const ruleDeadline = (review?: YoursRuleReview) => review?.due_on
  ? `${review.estimated ? 'Estimated' : 'Due'} ${yoursCalendarDate(review.due_on)}` : '';
export const ruleSource = (asset: Asset, rule: AssetRule) => {
  const { kind, field } = rule.when;
  const path = kind === 'objective' ? 'readings' : kind === 'condition' ? 'observations' : 'dates';
  const reading = asset.readings[field];
  const date = asset.dates[field];
  const condition = asset.observations[field];
  const words = path === 'dates' ? date && yoursCalendarDate(date)
    : path === 'readings' ? reading && readingValueWords(reading.value, reading.unit)
    : condition && (assetConditionHolds(condition, Date.now()) ? 'Active' : 'Inactive');
  const target = path === 'readings' ? 'reading/' + encodeURIComponent(field) : 'field/' + encodeURIComponent(path + '.' + field);
  return { label: assetFieldName(field) + ' · ' + (words || 'Unknown'),
    href: Object.hasOwn(asset[path], field) ? `#yours/asset/${encodeURIComponent(asset.id)}/view/overview/${target}` : undefined };
};

type Entry = { item: HTMLElement; rule: AssetRule; review?: YoursRuleReview };
const priority = ({ rule, review }: Entry) => review?.task?.state === 'pending' ? 0 : review?.can_replace ? 1
  : !rule.enabled ? 6 : review?.needs_input ? 2 : review?.task ? 5 : review?.due_on ? 3 : 4;
export const mountRuleList = (host: HTMLElement, entries: Entry[], selected: string | undefined, select: (id: string) => void) => {
  if (!entries.length) return;
  const doc = host.ownerDocument;
  const board = doc.createElement('div'); board.className = 'yours-rules-board';
  const list = doc.createElement('div'); list.className = 'yours-rule-list';
  list.setAttribute('aria-label', 'Choose a rule'); list.setAttribute('role', 'group');
  const panel = doc.createElement('div'); panel.className = 'yours-rule-detail';
  board.append(list, panel); host.append(board);
  const ordered = [...entries].sort((a, b) => priority(a) - priority(b)
    || (a.review?.due_on ?? 'z').localeCompare(b.review?.due_on ?? 'z'));
  const controls = new Map<Entry, HTMLButtonElement>();
  const choose = (active: Entry) => {
    select(active.rule.id);
    for (const [entry, control] of controls) {
      entry.item.hidden = active !== entry;
      control.setAttribute('aria-pressed', String(active === entry));
    }
    const button = controls.get(active)!;
    const box = button.getBoundingClientRect(), bounds = list.getBoundingClientRect();
    if (box.left < bounds.left || box.right > bounds.right) list.scrollLeft += box.left - bounds.left;
    if (box.top < bounds.top || box.bottom > bounds.bottom) list.scrollTop += box.top - bounds.top;
  };
  for (const entry of ordered) {
    const { rule, item, review } = entry;
    const control = doc.createElement('button');
    control.type = 'button'; control.dataset.yoursFocus = `select-rule-${rule.id}`;
    control.dataset.yoursSelectRule = rule.id;
    const title = doc.createElement('strong'); title.textContent = rule.title;
    const subtitle = doc.createElement('small');
    const state = !rule.enabled ? 'Disabled' : review?.task || review?.needs_input ? taskWords(rule, review)
      : !rule.reaction.notify || rule.muted ? ruleDelivery(rule, review) : '';
    subtitle.textContent = [state, rule.enabled && ruleDeadline(review)].filter(Boolean).join(' · ') || taskWords(rule, review);
    control.append(title, subtitle); control.addEventListener('click', () => choose(entry));
    list.append(control); panel.append(item); controls.set(entry, control);
  }
  list.hidden = entries.length < 2;
  choose(ordered.find(entry => entry.rule.id === selected) ?? ordered[0]!);
};
