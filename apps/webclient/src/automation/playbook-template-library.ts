import { PLAYBOOK_TEMPLATES, bookingDaysLabel, gridPresetWords, type PlaybookTemplate, type TemplateDraft } from '@recued/contracts';
import { e, formatClientDateTime, renderActionIcon as icon, type IconName } from '@recued/ui-shared';
import { action, actionHtml, picker } from './playbook-template-fields.js';
import { baseDraft, offersTimes, purposes } from './playbook-template-model.js';
import { templatePlan } from './playbook-template-plan.js';
import { copyKey, locationLabel, type SavedPlan } from './playbook-template-storage.js';
import { option } from './flow-preview.js';
import type { AiAutomationModelChoice } from './ai-automation-line.js';

const icons: Record<PlaybookTemplate, IconName> = {
  support: 'reply', sales: 'chart', booking: 'booking', per_case: 'mailbox', hiring: 'contacts',
  tenant: 'project', outreach: 'send', invoices: 'note', errands: 'task',
};
const entries = Object.keys(PLAYBOOK_TEMPLATES) as PlaybookTemplate[];
const categories = { drafts: 'Drafts', templates: 'My templates', examples: 'Examples' };
type Category = keyof typeof categories;
export interface LibraryState {
  mode: 'library' | 'describe' | 'blank';
  category?: Category;
  query: string;
  description: string;
  model: string;
  job: string;
  selected?: string;
}
const time = (row: SavedPlan) => formatClientDateTime(row.at, {
  includeTimeZone: false, includeSeconds: false, emptyText: 'Time unknown',
});
export const ruleSummary = (d: TemplateDraft) => [
  d.draft_only ? 'Drafts only' : gridPresetWords(d.grid.preset) + ' rules',
  ...(offersTimes(d.kind) ? [d.days ? bookingDaysLabel({ allowed_days: d.days }) : d.weekdays ? 'Weekdays' : 'All days',
    ...(d.first ? ['Ask for a first booking'] : [])] : []),
  ...(d.alerts.length ? [d.alerts.length === 1 ? '1 reminder' : d.alerts.length + ' reminders'] : []),
].join(' · ');

interface Item { key: string; draft: TemplateDraft; category: Category; row?: SavedPlan; label: string; subtitle?: string }
export const itemsFor = (saved: SavedPlan[]): Item[] => {
  const subtitles = saved.map(row => [locationLabel(row), time(row)].join(' · '));
  const labels = saved.map((row,i) => row.draft.name + ' · ' + subtitles[i]);
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label,(counts.get(label) ?? 0) + 1);
  const seen = new Map<string, number>();
  const items = saved.map((row,i): Item => {
    const label = labels[i]!;
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label,n);
    const subtitle = subtitles[i]! + (counts.get(label)! > 1 ? ' · Copy ' + n : '');
    return { key:'open:' + copyKey(row), draft:row.draft, row, category:row.reusable ? 'templates' : 'drafts',
      subtitle, label: row.draft.name + ' · ' + subtitle };
  });
  return items.concat(entries.map(kind => ({
    key:'preview:' + kind, draft:baseDraft(kind), category:'examples', label:PLAYBOOK_TEMPLATES[kind],
  })));
};

const glyph = (kind: PlaybookTemplate) => `<span class="pt-icon" data-job="${kind}">${icon(icons[kind])}</span>`;
const rowHtml = (item: Item, selected: boolean) => {
  const { key, draft, row, label } = item;
  const job = PLAYBOOK_TEMPLATES[draft.kind];
  const verb = !row ? 'Preview flow' : row.reusable ? 'Use this template' : 'Resume draft';
  const subtitle = row ? item.subtitle : purposes[draft.kind];
  return `<li class="pt-item${row ? ' pt-saved' : ''}" data-current="${selected}">
    <button class="pt-open" type="button" data-template="${e(key)}" aria-label="${e(row ? verb+' · '+label : job+' · '+verb)}">
      ${glyph(draft.kind)}
      <span class="pt-copy"><strong>${e(draft.name)}</strong><span>${e(subtitle ?? '')}</span>
        ${row ? `<span>${e([...(job === draft.name ? [] : [job]),ruleSummary(draft)].join(' · '))}</span>` : ''}
      </span><span class="pt-go">${row ? `<span>${verb}</span>` : ''}${icon('chevron-right')}</span>
    </button>
    ${row ? actionHtml('delete:'+copyKey(row),icon('delete'),false,`aria-label="Delete ${e(label)}" title="Delete saved copy"`) : ''}
  </li>`;
};
export const overview = ({ draft, row, key }: Item) => {
  const steps = templatePlan(draft, draft).steps.filter(step => step.group !== 'follow' || draft.alerts.length || draft.link);
  return `<div class="pt-overview">
    <div class="af-row">${glyph(draft.kind)}<div><small>${row ? locationLabel(row) : 'Example flow'}</small>
      <h2>${e(draft.name)}</h2></div></div>
    <p>${e(row ? ruleSummary(draft) : purposes[draft.kind])}</p>
    <ol>${steps.map((step,i) => `<li><span>${i+1}</span>${e(step.title)}</li>`).join('')}</ol>
    <p class="pt-info">${row?.reusable ? 'Choose fresh connections when you use this template.' : 'Nothing runs until you review and confirm.'}</p>
    ${action(key,row ? (row.reusable ? 'Use this template' : 'Resume draft') : 'Preview flow',true)}
  </div>`;
};

export const results = (items: Item[], state: LibraryState) => {
  const terms = state.query.trim().toLowerCase().split(/\s+/);
  const matches = items.filter(item => {
    const d = item.draft;
    const text = [item.label, PLAYBOOK_TEMPLATES[d.kind], purposes[d.kind], item.row ? ruleSummary(d) : ''].join(' ').toLowerCase();
    return terms.every(term => text.includes(term));
  });
  const selected = state.category ?? items[0]!.category;
  const shown = matches.filter(item => item.category === selected);
  const active = shown.find(item => item.key === state.selected) ?? shown[0];
  const tabs = (Object.keys(categories) as Category[]).map(key => {
    const count = matches.filter(item => item.category === key).length;
    return actionHtml('category:'+key, `${categories[key]} <span>${count}</span>`,false,`aria-pressed="${key===selected}"`);
  });
  const empty = state.query.trim() ? `<h2>No matches in ${categories[selected]}</h2><p>Try another section or change your search.</p>${action('clear','Clear search')}`
    : `<h2>${selected==='drafts' ? 'No saved drafts' : 'No personal templates'}</h2>
       <p>${selected==='drafts' ? 'Choose an example and save your changes to resume later.' : 'Save a draft as a template to reuse its rules with other accounts.'}</p>
       ${action('category:examples','Browse examples')}`;
  return `<div class="pt-categories" role="group" aria-label="Library sections">${tabs.join('')}</div>
    <div class="pt-results">${active ? `<ul aria-label="${categories[selected]}">${shown.map(item => rowHtml(item,item === active)).join('')}</ul>
      <aside aria-label="Flow summary">${overview(active)}</aside>` : `<div class="af-empty">${empty}</div>`}</div>`;
};

export const library = (items: Item[], state: LibraryState, models: readonly AiAutomationModelChoice[], paired: boolean) => {
  const mode = state.mode;
  const tab = (key:string,title:string,glyph:IconName) => actionHtml(key,icon(glyph)+title,false,`aria-pressed="${mode===key}"`);
  return `<div class="pt-title"><h1 tabindex="-1">New automation</h1>
    <div class="pt-modes" role="group" aria-label="Starting point">
      ${tab('library','Start from a template','bookmark')}${tab('describe','Describe what you want','chat')}${tab('blank','Build from scratch','add')}
    </div></div>
    ${mode === 'describe' ? `<section class="pt-panel pt-fields"><h2>What should happen?</h2>
      <label>Describe your automation<textarea name="description" rows="4" maxlength="1600" placeholder="Offer weekday appointments and remind me if the customer does not reply.">${e(state.description)}</textarea></label>
      ${picker('suggest-model', 'Ask this AI', option('', 'Choose a model') + models.map(m => option(m.id,m.label,m.id===state.model)).join(''))}
      <p data-destination>Only your description goes to the model you choose. Leave out private details. You review the suggestion before using it.</p>
      ${models.length ? action('suggest','Suggest a template',true) : '<a href="#settings/ai-models">Connect a model</a>'}</section>`
    : mode === 'blank' ? `<section class="pt-panel pt-fields"><h2>Start with a new inbox rule</h2>
      <p>Choose the job, then add your sources and rules. Nothing is connected yet.</p>
      ${picker('job','Job',entries.map(key => option(key,PLAYBOOK_TEMPLATES[key],key===state.job)).join(''))}
      ${action('blank-start','Build my flow',true)}
      <p>For a schedule or a custom event rule, open <a href="#automation">Automation → Add automation</a>.</p></section>`
    : `<div class="pt-filter"><label>${icon('search')}<input type="search" name="filter" aria-label="Search drafts, templates and examples" placeholder="Search library" value="${e(state.query)}"></label>
      ${actionHtml('refresh-list',icon('refresh')+'Refresh')}</div>
      ${paired ? '' : '<p class="pt-info pt-offline">Server drafts unavailable. You can save in this browser. Refresh to check again.</p>'}
      <div data-results>${results(items,state)}</div>`}`;
};

// Keep the search and the unsent request within this mounted pairing.
export const libraryView = (host: HTMLElement, pane: HTMLElement, mode: string) => {
  const state: LibraryState = {
    mode: mode === 'describe' || mode === 'blank' ? mode : 'library',
    query: '', description: '', model: '', job: '',
  };
  let items: Item[] = [];
  let position: { key: string; scroll: number; index: number } | undefined;
  const buttons = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.pt-open'));
  const select = (row: HTMLButtonElement) => {
    const key = row.dataset.template;
    const item = items.find(entry => entry.key === key);
    const detail = host.querySelector('.pt-results aside');
    if (!item || !detail?.clientWidth || row.parentElement?.dataset.current === 'true') return;
    for (const button of buttons()) button.parentElement!.dataset.current = String(button === row);
    state.selected = key;
    detail.innerHTML = overview(item);
    detail.scrollTop = 0;
  };
  const highlight = (event: Event) => {
    const row = (event.target as Element).closest<HTMLButtonElement>('.pt-open');
    if (row && (event.type === 'focusin' || (event as PointerEvent).pointerType === 'mouse')) select(row);
  };
  host.addEventListener('focusin',highlight);
  host.addEventListener('pointerover',highlight);
  const update = () => {
    const region = host.querySelector('[data-results]');
    if (region) region.innerHTML = results(items,state);
  };
  return {
    state,
    html(saved: SavedPlan[], models: readonly AiAutomationModelChoice[], paired: boolean) {
      items = itemsFor(saved);
      state.category ??= saved.some(row => !row.reusable) ? 'drafts' : items[0]!.category;
      return library(items,state,models,paired);
    },
    input(field: HTMLInputElement) {
      if (field.name === 'description') state.description = field.value;
      if (field.name === 'suggest-model') state.model = field.value;
      if (field.name === 'job') state.job = field.value;
      if (field.name === 'filter') {
        state.query = field.value;
        state.selected = undefined;
        update();
      }
    },
    category(key: string) {
      if (key !== 'examples' && key !== 'templates' && key !== 'drafts') return;
      state.category = key;
      state.selected = undefined;
      update();
      host.querySelector<HTMLElement>('.pt-categories [aria-pressed=true]')?.focus({preventScroll:true});
    },
    clear() {
      const field = host.querySelector<HTMLInputElement>('[name=filter]')!;
      field.value = state.query = '';
      update();
      field.focus();
    },
    remember(key: string) {
      const index = buttons().findIndex(row => row.dataset.template === key);
      position = {key, scroll:pane.scrollTop, index};
      state.selected = key;
    },
    saved(row: SavedPlan) {
      const key = 'open:' + copyKey(row);
      if (position?.key === key) return;
      state.category = row.reusable ? 'templates' : 'drafts';
      state.query = '';
      state.selected = key;
      position = { key, scroll:0, index:0 };
    },
    restore() {
      const prior = position;
      position = undefined;
      if (!prior) return false;
      const list = buttons();
      const target = list.find(row => row.dataset.template === prior.key)
        ?? list[Math.min(prior.index,list.length-1)] ?? host.querySelector<HTMLElement>('.pt-categories [aria-pressed=true]');
      if (!target) return false;
      pane.scrollTop = prior.scroll;
      target.focus({ preventScroll:true });
      const bounds = target.getBoundingClientRect(), visible = pane.getBoundingClientRect();
      if (bounds.top < visible.top || bounds.bottom > visible.bottom) target.scrollIntoView({ block:'nearest' });
      return true;
    },
    item: (key: string) => items.find(entry => entry.key === key),
  };
};
