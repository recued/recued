import { PURSUIT_CLASS_ID, type AssetClassPreset, type AssetRule } from '@recued/contracts';
import { needsHolder, reminderDates } from './asset-create.js';
import { assetRuleWhenWords, ruleOffsetWords } from './asset-rule-editor.js';
import { factName } from './fact-words.js';
import { yoursActions, yoursChoice, yoursInput, yoursMenu, yoursNode as node } from './yours-view.js';

export interface ClassCatalogState {
  search: string;
  source: string;
  selected?: string;
  reveal?: string;
}

export const classSource = (preset: AssetClassPreset) => {
  if (preset.origin === 'owner') return 'My classes';
  if (preset.origin === 'builtin') return 'Built in';
  return preset.origin.split('/').at(-1)!.replace(/^pack:/u, '').replaceAll('-', ' ').replace(/^./u, s => s.toUpperCase());
};

const audience = (preset: AssetClassPreset) => preset.audience === 'household' ? 'Household' : 'Only me';
const isPursuit = (preset: AssetClassPreset) => preset.id === PURSUIT_CLASS_ID;
export function classTiming(rule: AssetRule) {
  if (!rule.enabled) return 'Off';
  if (rule.muted) return 'Muted';
  if (!rule.reaction.notify) return 'No notification';
  if (rule.when.kind === 'condition') return 'When the condition is met';
  const { before, on_day, after } = rule.schedule;
  return [before.length ? `${before.map(ruleOffsetWords).join(', ')} before` : '', on_day ? 'on the day' : '',
    after && rule.expiry_policy !== 'strict_expire' ? `then every ${ruleOffsetWords(after)}` : ''].filter(Boolean).join(', ') || 'No reminder times';
}

const fieldList = (preset: AssetClassPreset) => [
  ...Object.keys(preset.fields.dates), ...Object.keys(preset.fields.readings), ...Object.keys(preset.fields.observations),
].map(factName);

export function previewClass(parent: HTMLElement, preset: AssetClassPreset, invalid = false) {
  parent.replaceChildren();
  node(parent, 'p', 'yours-class-kicker', isPursuit(preset) ? 'Pursuit' : 'New asset preview');
  node(parent, 'h3', '', preset.name.trim() || 'Untitled class');
  const fields = node(parent, 'div', 'yours-class-preview-fields');
  const line = (label: string, value: string) => {
    const row = node(fields, 'div', '');
    node(row, 'span', 'yours-muted', label);
    node(row, 'strong', '', value);
  };
  line('Required', needsHolder(preset) ? 'Name and holder' : 'Name');
  const primary = [...reminderDates(preset)];
  if (primary.length) line('Reminder dates', primary.map(factName).join(', '));
  const others = fieldList(preset).filter(name => !primary.some(key => factName(key) === name));
  if (others.length) line('Other fields', others.join(', '));
  line('Default audience', audience(preset));
  if (!preset.rules.length) node(parent, 'p', 'yours-muted', 'No rules yet. You can add one later.');
  if (invalid) node(parent, 'p', 'yours-muted', 'Check the reminder times to update this preview.');
  else for (const rule of preset.rules) {
    const row = node(parent, 'div', 'yours-class-example');
    node(row, 'strong', '', rule.title);
    node(row, 'p', '', assetRuleWhenWords(rule.when));
    node(row, 'p', 'yours-muted', classTiming(rule));
  }
}

export function mountClassCatalog(host: HTMLElement, presets: AssetClassPreset[], state: ClassCatalogState, options: {
  edit(preset: AssetClassPreset): void;
  remove(preset: AssetClassPreset): Promise<void>;
  button(host: HTMLElement, label: string, handle: () => void | Promise<void>): HTMLButtonElement;
  typing(): void;
}) {
  const area = node(host, 'div', 'yours-classes');
  const toolbar = node(area, 'div', 'yours-classes-tools');
  const search = yoursInput(toolbar, 'Search classes', 'class-search', state.search, () => {
    state.search = search.value; options.typing(); filter();
  }, 'search');
  search.placeholder = 'Name, field or rule';
  const source = yoursChoice(toolbar, 'Source', 'class-source', [['', 'All sources'], ['owner', 'My classes'],
    ['builtin', 'Built in'], ['pack', 'Installed packs']], state.source, () => {
    state.source = source.value; filter();
  });
  const count = node(toolbar, 'span', 'yours-muted');
  count.setAttribute('role', 'status');
  const list = node(area, 'div', 'yours-class-list');
  const detail = node(area, 'aside', 'yours-class-detail');
  detail.setAttribute('aria-label', 'Class preview');
  const empty = node(list, 'div', 'yours-class-empty');
  node(empty, 'h3', '', 'No matching classes');
  options.button(empty, 'Clear filters', () => {
    state.search = search.value = ''; state.source = source.value = ''; filter(); search.focus();
  });
  const rows = presets.map(preset => {
    const item = node(list, 'article', 'yours-class-row');
    item.dataset.yoursFocusScope = JSON.stringify(['class', preset.id]);
    const header = node(item, 'div', 'yours-class-line');
    const title = node(header, 'h3', '');
    const pick = options.button(title, `${preset.name} · v${preset.version}`, () => {
      state.selected = preset.id; select();
    });
    pick.dataset.yoursFocus = 'preview-class';
    pick.title = 'Preview this class';
    const badge = node(header, 'span', 'yours-class-source', classSource(preset));
    if (preset.origin.startsWith('pack:')) badge.title = preset.origin.slice(5);
    const fields = fieldList(preset);
    node(item, 'p', 'yours-muted', [needsHolder(preset) ? 'Holder required' : '',
      `${fields.length} field${fields.length === 1 ? '' : 's'}`, `${preset.rules.length} rule${preset.rules.length === 1 ? '' : 's'}`,
      audience(preset)].filter(Boolean).join(' · '));
    if (preset.rules.length) {
      const [first, ...rest] = preset.rules;
      const timing = classTiming(first).split(', then ')[0];
      node(item, 'p', 'yours-class-rule-names', [`${first.title} · ${timing}`, ...rest.map(rule => rule.title)].join(' · '));
    }
    if (preset.origin !== 'owner' && needsHolder(preset) && preset.fields.settings.holder_required !== true) {
      node(item, 'p', 'yours-muted', 'Personal copies won’t require a holder.');
    }
    const actions = yoursActions(item);
    if (!isPursuit(preset)) {
      const create = node(actions, 'a', 'yours-button', 'Create asset');
      create.href = `#yours/new/${encodeURIComponent(preset.id)}`;
    }
    options.button(actions, preset.origin === 'owner' ? 'Edit class' : 'Make my own copy', () => {
      state.selected = preset.id; options.edit(preset);
    });
    if (preset.origin === 'owner') {
      options.button(yoursMenu(actions, preset.name, ['class', preset.id]), 'Delete class', () => options.remove(preset)).className = 'yours-danger';
    }
    const inline = node(item, 'div', 'yours-class-inline');
    const words = [preset.name, preset.id, preset.origin, classSource(preset), ...fields, ...preset.rules.map(rule => rule.title)].join(' ').toLocaleLowerCase();
    return { preset, item, pick, inline, words };
  });
  function select() {
    const current = rows.find(row => !row.item.hidden && row.preset.id === state.selected) ?? rows.find(row => !row.item.hidden);
    state.selected = current?.preset.id;
    for (const row of rows) {
      row.pick.setAttribute('aria-pressed', String(row === current));
      row.item.classList.toggle('is-selected', row === current);
      row.inline.replaceChildren();
    }
    detail.hidden = !current;
    if (current) {
      previewClass(detail, current.preset);
      previewClass(current.inline, current.preset);
    }
  }
  const matchesSearch = (words: string) => state.search.trim().toLocaleLowerCase().split(/\s+/u).every(word => words.includes(word));
  function filter() {
    let matches = 0;
    for (const { item, preset, words } of rows) {
      const kind = preset.origin.startsWith('pack:') ? 'pack' : preset.origin;
      item.hidden = !!state.source && state.source !== kind || !matchesSearch(words);
      if (!item.hidden) matches++;
    }
    empty.hidden = !!matches;
    count.textContent = `${matches} of ${presets.length}`;
    select();
  }
  const reveal = state.reveal;
  const result = rows.find(row => row.preset.id === reveal);
  if (result) {
    state.selected = reveal; state.reveal = undefined;
    if (state.source !== 'owner') state.source = source.value = '';
    if (!matchesSearch(result.words)) {
      state.search = search.value = '';
    }
  }
  filter();
}
