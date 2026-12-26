import { type AssetClassPreset, type AssetRule } from '@recued/contracts';
import { assetRuleWhenWords, ruleOffsetWords } from './asset-rule-editor.js';
import { yoursNode } from './yours-view.js';

export function assetTypeChoices(classes: AssetClassPreset[]): Array<[string, string]> {
  const source = (entry: AssetClassPreset) => {
    if (entry.origin === 'builtin') return 'Built in';
    if (entry.origin === 'owner') return 'Custom';
    return entry.origin.split('/').at(-1)!.replace(/^pack:/u, '').replaceAll('-', ' ').replace(/^./u, s => s.toUpperCase());
  };
  return classes.map(type => {
    if (!classes.some(other => other.id !== type.id && other.name === type.name)) return [type.id, type.name];
    const label = source(type);
    const ambiguous = classes.some(other => other.id !== type.id && other.name === type.name && source(other) === label);
    return [type.id, `${type.name} · ${label}${ambiguous ? ' · ' + type.id : ''}`];
  });
}

export const needsHolder = (type?: AssetClassPreset) => !!type &&
  (['passport', 'id_card', 'visa', 'driving_licence'].includes(type.id) || type.fields.settings.holder_required === true);

export const reminderDates = (preset?: AssetClassPreset) => new Set(preset?.rules.flatMap(rule =>
  rule.enabled && !rule.muted && (rule.when.kind === 'expiry' || rule.when.kind === 'interval')
    && Object.hasOwn(preset.fields.dates, rule.when.field) ? [rule.when.field] : []));

const reminderText = (rule: AssetRule, dates: Record<string, string | null>) => {
  const when = rule.when;
  if (when.kind === 'interval' && !dates[when.field]) {
    return `${rule.title} · If you leave the date blank, Yours will ask when it was last done.`;
  }
  if (when.kind === 'expiry' && !dates[when.field]) {
    const label = when.field === 'expires_on' ? 'an expiry date' : when.field === 'renews_on' ? 'a renewal date'
      : `“${when.field.replaceAll('_', ' ')}”`;
    return `Add ${label} to schedule reminders.`;
  }
  if (when.kind === 'expiry' && !when.offset) {
    const before = rule.schedule.before.map(ruleOffsetWords);
    const lead = new Intl.ListFormat('en', { type: 'conjunction' }).format(before);
    const timing = [lead ? `${lead} before the date` : '', rule.schedule.on_day ? 'on the day' : ''].filter(Boolean);
    if (timing.length) return `${rule.title} · ${timing.join(', then ')}.`;
  }
  return `${rule.title} · ${assetRuleWhenWords(when)}.`;
};

export function updateReminderPreview(host: HTMLElement, preset: AssetClassPreset | undefined,
  dates: Record<string, string | null>, active: boolean, household: boolean, known: boolean) {
  host.replaceChildren();
  const rules = preset?.rules.filter(rule => rule.enabled && !rule.muted && rule.reaction.notify) ?? [];
  host.classList.toggle('yours-create-reminders', !!rules.length);
  if (!rules.length) {
    yoursNode(host, 'p', 'yours-muted', preset ? 'You can add documents and reminders after saving.'
      : 'A name is enough to start. Choose a type now or add it later.');
    return;
  }
  yoursNode(host, 'h3', '', 'Reminders');
  if (!active) {
    yoursNode(host, 'p', '', 'Check the reminder rules on the saved asset after changing its status.');
    return;
  }
  for (const text of new Set(rules.map(rule => reminderText(rule, dates)))) yoursNode(host, 'p', '', text);
  if (!household) yoursNode(host, 'p', 'yours-muted', 'Only you receive reminders.');
  else if (!known) yoursNode(host, 'p', 'yours-muted', 'Household delivery could not be verified.');
}

// Ask before carrying personal details from one type to another. Field names
// are enough for this decision. Keep identifiers out of the summary.
export function reviewTypeChange(form: HTMLFormElement, choice: HTMLSelectElement, prior: string,
  details: string[], apply: (clear: boolean) => void) {
  const next = choice.value;
  const label = choice.selectedOptions[0]!.textContent;
  choice.value = prior;
  const dialog = yoursNode(form, 'dialog', 'yours-type-review');
  const title = yoursNode(dialog, 'h3', '', next ? `Change type to ${label}?` : 'Remove the type?');
  title.id = 'yours-type-title';
  dialog.setAttribute('aria-labelledby', title.id);
  yoursNode(dialog, 'p', '', 'Some details may be hidden on the new form. Keep the ones that still apply or clear them and start with just the name.');
  yoursNode(dialog, 'p', 'yours-muted', details.join(' · '));
  const actions = yoursNode(dialog, 'div', 'yours-actions');
  const decide = (text: string, result: string) => {
    const button = yoursNode(actions, 'button', result === 'keep' ? 'yours-primary' : '', text);
    button.type = 'button';
    button.addEventListener('click', () => dialog.close(result));
  };
  decide('Keep details', 'keep');
  decide('Clear details', 'clear');
  decide('Cancel', '');
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (!form.isConnected) return;
    if (dialog.returnValue) {
      choice.value = next;
      apply(dialog.returnValue === 'clear');
    }
    choice.focus();
  }, { once: true });
  dialog.showModal();
}
