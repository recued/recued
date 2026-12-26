/** First setups belong to Use. Automation owns additional setups and resuming
 * paused work. A review is a fixed set of recipes, even across a list change. */
import { isNotSwitchedOn, type Dish, type DishListRow } from '@recued/contracts';
import { e, renderReferenceLink, whatStartsIt } from '@recued/ui-shared';
import { serializeShellRoute } from '../shell/route.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { shortDescription, type PackAppRecipe } from './pack-app-model.js';

export const PACK_APP_AUTOMATION_ATTR = 'data-recued-pack-app-automation';
export const PACK_APP_AUTOMATION_STATE_ATTR = 'data-recued-pack-app-automation-state';
export const PACK_APP_SWITCH_ON_ALL_ATTR = 'data-recued-pack-app-switch-on-all';
export const PACK_APP_SWITCH_ON_OUTCOME_ATTR = 'data-recued-pack-app-switch-on-outcome';
export const REVIEW_CONFIRM = 'data-pack-confirm-starts';
export const REVIEW_CANCEL = 'data-pack-cancel-starts';
export const REVIEW_RETRY = 'data-pack-check-starts';
export const REVIEW_ALL = 'data-pack-toggle-starts';
export const REVIEW_PICK = 'data-pack-pick-start';

type FirstSetup = { recipe_id: string; first_for_hash: string };
type Overlay = Record<string, unknown>;
type Outcome = { id: string; state: 'saved' | 'skipped' | 'refused' | 'unverified'; reason?: string };
export type PackActivationReceipts = Map<string, Outcome[]>;

export interface PackAppAutomationDishes {
  list(): Promise<{ dishes: readonly DishListRow[]; first_setup_supported?: true }>;
  defaults(args: FirstSetup): Promise<{ config_overlay: Overlay; first_setup_supported?: true }>;
  create(args: FirstSetup & { config_overlay: Overlay }, signal?: AbortSignal): Promise<unknown>;
  /** In-memory, scoped to this client and server. Never retain settings. */
  receipts?: PackActivationReceipts;
  subscribe?(changed: () => void): () => void;
}

export type PackAppAutomationState = 'on' | 'off' | 'not_switched_on';
export const packAppAutomationState = (
  automation: Pick<PackAppRecipe, 'recipe_id' | 'entry'>, dishes: readonly Dish[],
): PackAppAutomationState | null => {
  const mine = dishes.filter(dish => dish.recipe_id === automation.recipe_id);
  if (isNotSwitchedOn({ recipe: automation.entry.recipe, dishes: mine.length })) return 'not_switched_on';
  if (!mine.length) return null;
  return mine.some(dish => dish.enabled) ? 'on' : 'off';
};

const stateLabel = { on: 'On', off: 'Off', not_switched_on: 'Not switched on' };
const unsupported = 'Open Automation to set this up. This server cannot check for an existing setup here.';
const manage = ({ name, recipe_id }: PackAppRecipe) => renderReferenceLink({
  label: 'Manage', referenceId: recipe_id, href: serializeShellRoute('automation', recipe_id),
  className: 'pack-app-automation-manage', ariaLabel: `Manage ${name} in Automation (${recipe_id})`,
  attributes: { [PACK_APP_AUTOMATION_ATTR]: recipe_id },
});

const cadence = ({ entry: { recipe } }: PackAppRecipe) => {
  if (recipe.auto_run && recipe.event_triggers?.length) {
    return `${whatStartsIt(recipe)} ${whatStartsIt({ ...recipe, auto_run: undefined })}`;
  }
  return recipe.auto_run || recipe.event_triggers?.length ? whatStartsIt(recipe) : 'Starts from an event.';
};

const starts = (rows: readonly DishListRow[]) => {
  if (!rows.length) return '';
  const setups = rows.length === 1 ? '1 setup' : `${rows.length} setups`;
  if (rows.some(row => !row.starts)) return `${setups} · Start status unavailable`;
  const total = rows.reduce((n, row) => n + row.starts!.total, 0);
  const enabled = rows.reduce((n, row) => n + (row.enabled ? row.starts!.enabled : 0), 0);
  return `${setups} · ${total ? `${enabled} of ${total} ${total === 1 ? 'start' : 'starts'} enabled` : 'No automatic starts'}`;
};

interface Choice {
  item: PackAppRecipe;
  selected: boolean;
  settings?: Overlay;
  problem?: string;
}
const request = (item: PackAppRecipe): FirstSetup => ({
  recipe_id: item.recipe_id, first_for_hash: item.entry.recipe_hash,
});

// Installation overlays currently select mail templates. Never print arbitrary
// configuration values (they can include credentials or private identifiers).
const settingsLabel = (choice: Choice) => {
  if (choice.problem) return choice.problem;
  if (!choice.settings) return 'Checking settings…';
  const keys = Object.keys(choice.settings);
  if (!keys.length) return 'Recipe defaults';
  return `Install settings · ${keys.map(key => key.replace(/_/g, ' ')).join(', ')}`;
};

export const packActivation = (
  slug: string, items: PackAppRecipe[], caller: PackAppAutomationDishes | undefined,
  packName: (id: string) => string, changed: (focus?: string) => void,
) => {
  let rows: readonly DishListRow[] | null = null;
  let supported = false;
  let readError = '';
  let review: Choice[] | null = null;
  let progress = '';
  let receipt = caller?.receipts?.get(slug) ?? [];
  let readId = 0;
  let batch = 0;
  let saving: AbortController | undefined;
  let closed = false;
  let refreshPending = false;
  const remember = (next: Outcome[]) => {
    receipt = next;
    caller?.receipts?.set(slug, receipt);
  };
  const eligible = (item: PackAppRecipe) => !!rows && supported && !readError
    && packAppAutomationState(item, rows) === 'not_switched_on';
  const load = async (focus?: string) => {
    if (!caller || closed || !items.length) return;
    if (progress) { refreshPending = true; return; }
    const token = ++readId;
    try {
      const result = await caller.list();
      if (closed || token !== readId) return;
      rows = result.dishes;
      supported = result.first_setup_supported === true;
      readError = '';
      for (const choice of review ?? []) {
        if (eligible(choice.item)) continue;
        choice.selected = false;
        choice.problem = supported ? 'Setup changed. Review in Automation.' : unsupported;
      }
    } catch (err) {
      if (closed || token !== readId) return;
      rows = null;
      readError = humanizeRpcError(err);
    }
    changed(focus);
  };

  const begin = async (visible: PackAppRecipe[]) => {
    if (!caller || progress || review || closed) return;
    const choices: Choice[] = visible.filter(eligible).map(item => ({ item, selected: true }));
    if (!choices.length) return;
    const token = ++batch;
    readId++;
    review = choices;
    progress = 'Checking installation settings…';
    changed('review');
    // Bound parallel reads. No start is requested until the owner confirms.
    let cursor = 0;
    const check = async () => {
      while (token === batch && cursor < choices.length) {
        const choice = choices[cursor++]!;
        try {
          const answer = await caller.defaults(request(choice.item));
          if (!answer.first_setup_supported) choice.problem = unsupported;
          else choice.settings = answer.config_overlay;
        } catch (err) {
          choice.problem = humanizeRpcError(err);
        }
        if (choice.problem) choice.selected = false;
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, choices.length) }, check));
    if (token !== batch) return;
    progress = '';
    changed();
    if (refreshPending || choices.some(choice => choice.problem)) {
      refreshPending = false;
      await load();
    }
  };

  const commit = async () => {
    if (!caller || !review || progress || closed || !rows || readError || !supported) return;
    const selection = review.filter(c => c.selected && c.settings && !c.problem && eligible(c.item));
    if (!selection.length) return;
    const token = ++batch;
    readId++;
    review = null;
    saving = new AbortController();
    const { signal } = saving;
    remember(selection.map(({ item }) => ({ id: item.recipe_id, state: 'skipped' })));
    for (const [index, choice] of selection.entries()) {
      if (token !== batch) return;
      const row = receipt[index]!;
      progress = `Switching on ${index + 1} of ${selection.length} · ${choice.item.name}`;
      row.state = 'unverified';
      changed(index === 0 ? 'receipt' : undefined);
      try {
        await caller.create({ ...request(choice.item), config_overlay: choice.settings! }, signal);
        row.state = 'saved';
      } catch (err) {
        if (signal.aborted) return;
        const { code } = classifyRpcError(err);
        if (code === 'conflict') {
          row.state = 'skipped';
          row.reason = humanizeRpcError(err);
        } else if (['bad_request', 'dish_settings_missing', 'dish_connection_missing', 'pack_not_installed',
          'forbidden', 'unauthorized', 'aborted', 'cancelled'].includes(code ?? '')) {
          row.state = 'refused';
          row.reason = humanizeRpcError(err);
        }
      }
    }
    if (token !== batch) return;
    saving = undefined;
    progress = '';
    refreshPending = false;
    rows = null;
    changed();
    await load();
  };

  const stop = () => {
    ++batch;
    ++readId;
    saving?.abort();
    saving = undefined;
    progress = '';
    review = null;
    refreshPending = false;
  };
  const source = (item: PackAppRecipe) => item.from_pack ? `From ${packName(item.from_pack)}` : 'This pack';
  const bySource = (list: PackAppRecipe[], render: (item: PackAppRecipe) => string) => {
    const groups = new Map<string, PackAppRecipe[]>();
    for (const item of list) {
      const key = item.from_pack ?? '';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(item);
    }
    return [...groups.values()].map(group =>
      `<div class="pack-start-group"><h4>${e(source(group[0]!))}</h4>${group.map(render).join('')}</div>`).join('');
  };
  const details = (item: PackAppRecipe) =>
    `<strong>${e(item.name)}</strong>${item.internal ? '<span class="pack-internal">Internal</span>' : ''}`
    + (item.description ? `<span class="pack-start-note">${e(shortDescription(item))}</span>` : '')
    + `<span class="pack-start-note">${e(cadence(item))}</span>`;
  const card = (item: PackAppRecipe) => {
    const state = rows && packAppAutomationState(item, rows);
    const mine = rows?.filter(row => row.recipe_id === item.recipe_id) ?? [];
    return `<article class="pack-app-automation-card"${state ? ` ${PACK_APP_AUTOMATION_STATE_ATTR}="${state}"` : ''}>
      <div>${details(item)}<span class="pack-start-note">${e(starts(mine))}</span></div>
      <div class="pack-start-actions">${state ? `<span class="pack-app-automation-state pack-app-automation-state--${state}">${stateLabel[state]}</span>` : ''}
      ${manage(item)}</div></article>`;
  };
  const result = () => {
    if (!receipt.length && !progress) return '';
    const list = receipt.map(({ id, state, reason }) => {
      const item = items.find(a => a.recipe_id === id);
      if (!item) return '';
      const observed = rows && packAppAutomationState(item, rows);
      const message = state === 'saved' ? 'Setup saved' : state === 'refused' ? 'Needs attention'
        : state === 'skipped' ? 'Skipped' : observed === 'on' ? 'Now on · Save reply missing'
        : observed === 'off' ? 'Now off · Save reply missing' : 'Save unconfirmed · Check status before retrying';
      return `<li><strong>${e(item.name)}</strong> · ${e(message)}${reason ? ` — ${e(reason)}` : ''}</li>`;
    }).join('');
    return `<div class="pack-start-result" role="status" tabindex="-1" ${PACK_APP_SWITCH_ON_OUTCOME_ATTR}>
      <strong>${e(progress || 'Last setup review')}</strong>${progress ? '' : `<ul>${list}</ul>`}</div>`;
  };
  const status = () => readError ? `<p role="alert">Could not check automation status. ${e(readError)}</p>`
    : rows && !supported ? `<p>${e(unsupported)}</p>` : '';
  const retry = () => caller && !progress
    ? `<button type="button" class="rx-btn rx-btn-secondary" ${REVIEW_RETRY}>${readError ? 'Retry status' : 'Check status'}</button>` : '';
  const selection = () => {
    const ready = review?.filter(c => c.settings && !c.problem) ?? [];
    const selected = ready.filter(c => c.selected);
    const label = progress ? 'Checking…' : !selected.length ? 'Select a recipe'
      : selected.length === 1 ? `Switch on ${selected[0]!.item.name}` : `Switch on ${selected.length}`;
    return {
      label,
      disabled: !!progress || !selected.length || !!readError,
      toggleLabel: selected.length === ready.length ? 'Clear selection' : 'Select all ready',
      ready,
    };
  };
  const render = (visible: PackAppRecipe[]) => {
    if (review) {
      const { ready, label, disabled, toggleLabel } = selection();
      const choices = review;
      const body = bySource(choices.map(c => c.item), item => {
        const c = choices.find(choice => choice.item === item)!;
        return `<div class="pack-start-choice"><label>
          <input type="checkbox" ${REVIEW_PICK}="${e(item.recipe_id)}"${c.selected ? ' checked' : ''}${!c.settings || c.problem || progress || readError ? ' disabled' : ''}>
          <span>${details(item)}<span class="pack-start-note">${e(settingsLabel(c))}</span></span></label>${c.problem ? manage(item) : ''}</div>`;
      });
      const internal = choices.filter(c => c.item.internal).length;
      const sources = new Set(choices.flatMap(c => c.item.from_pack ? [packName(c.item.from_pack)] : []));
      const scope = [internal ? `${internal} internal` : '', sources.size ? `Also from ${[...sources].join(', ')}` : ''].filter(Boolean);
      const blocked = choices.length - ready.length;
      const toggle = ready.length > 1 && !progress && !readError
        ? `<button type="button" class="rx-btn rx-btn-secondary" ${REVIEW_ALL}>${toggleLabel}</button>` : '';
      return `<section data-pack-review tabindex="-1" aria-label="Review automations">
        <h3>Review automations</h3><p>Only the selected recipes will start. Existing setups stay as they are.</p>
        ${scope.length ? `<p class="pack-start-scope">${e(scope.join(' · '))}</p>` : ''}
        ${status()}${progress ? `<p role="status">${e(progress)}</p>` : blocked ? `<p role="status">${blocked === 1 ? 'One recipe needs' : `${blocked} recipes need`} attention before setup.</p>` : ''}
        ${toggle}${body}
        <div class="pack-start-controls">
          <button type="button" class="rx-btn rx-btn-secondary" ${REVIEW_CANCEL}>Cancel</button>
          ${readError ? retry() : `<button type="button" class="rx-btn rx-btn-primary" ${REVIEW_CONFIRM}${disabled ? ' disabled' : ''}>${e(label)}</button>`}
        </div></section>`;
    }
    if (!visible.length && !progress) return '';
    const targets = visible.filter(eligible);
    const label = targets.length === 1 ? `Review ${targets[0]!.name}` : `Review ${targets.length} automations`;
    return `<section class="pack-app-operations pack-starts">
      <h3 class="pack-app-operations-title">Runs on its own</h3>${result()}${status()}
      <div class="pack-start-controls">
      ${targets.length && !progress ? `<button type="button" class="rx-btn rx-btn-primary" ${PACK_APP_SWITCH_ON_ALL_ATTR}="">${e(label)}</button>` : ''}
      ${retry()}</div>${bySource(visible, card)}</section>`;
  };
  return {
    render, load, begin, commit, busy: () => !!progress, reviewing: () => !!review,
    toggle() {
      if (!review || progress || readError) return;
      const { ready } = selection();
      const select = ready.some(c => !c.selected);
      for (const choice of ready) choice.selected = select;
    },
    pick(id: string, selected: boolean) {
      const choice = review?.find(c => c.item.recipe_id === id);
      if (!progress && !readError && choice?.settings && !choice.problem) choice.selected = selected;
      return selection();
    },
    cancel() { stop(); changed('begin'); void load(); },
    dispose() { closed = true; stop(); },
  };
};
