import type { Asset, YoursCommand, YoursCommandResult, YoursReadRequest, YoursSnapshot } from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { assetObservationFieldName } from './asset-observation-editor.js';
import type { AssetRequests } from './asset-requests.js';
import { yoursChoice, yoursNode as node } from './yours-view.js';

type Binding = NonNullable<YoursSnapshot['observation_bindings']>[number];
interface WriterEditor {
  form: HTMLFormElement;
  actions: HTMLElement;
  initial: { asset: Asset; binding_id?: string; field?: string; disable?: boolean };
  snapshot: YoursSnapshot;
  requests: AssetRequests;
  read(input: YoursReadRequest): Promise<YoursSnapshot>;
  change(input: YoursCommand): Promise<YoursCommandResult>;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
  active(): boolean;
  dirty(changed: boolean): void;
  close(refresh: boolean): void;
}

const actor = (row: Binding) => row.actor_ref.replace(/^recipe:/u, '');
const fieldName = (path: string) => assetObservationFieldName(path.slice(path.indexOf('.') + 1));
const names = (paths: string[]) => paths.map(fieldName).join(', ') || 'None';
const paths = (asset: Asset) => (['readings', 'observations'] as const).flatMap(group =>
  Object.keys(asset[group]).map(key => group + '.' + key));
const describe = (state: YoursSnapshot, asset: Asset, id: string) => {
  const recipe = state.observation_recipes?.find(row => row.id === id);
  const rows = state.observation_bindings?.filter(row => row.asset_id === asset.id && actor(row) === id) ?? [];
  const current = recipe && rows.find(row => row.enabled && row.available !== false && row.recipe_hash === recipe.hash &&
    row.source_ref === `recipe:${recipe.publisher}/${recipe.id}#${recipe.hash}`);
  return { asset, id, recipe, current, earlier: rows.filter(row => row !== current), allowed: current?.fields ?? [],
    revision: state.writer_reviews?.find(row => row.recipe_id === id)?.revision };
};
type Access = ReturnType<typeof describe>;
const priority = (asset: Asset, path: string) => {
  if (asset.field_sources[path]?.kind !== 'owner') return '';
  return asset.automatic_updates?.[path] !== undefined
    ? 'Automatic updates allowed. A newer report can replace your manual value.'
    : 'Your manual entry keeps priority. Allow automatic updates separately on Overview.';
};
const action = (parent: HTMLElement, title: string, run: () => void, style = 'yours-quiet') => {
  const button = node(parent, 'button', style, title);
  button.type = 'button'; button.addEventListener('click', run);
  return button;
};
const line = (parent: HTMLElement, title: string, value: string) => {
  const row = node(parent, 'div', 'writer-line');
  node(row, 'span', 'yours-muted', title); node(row, 'strong', '', value);
};

export function mountAssetWriterEditor(options: WriterEditor) {
  const { form, initial, actions, requests } = options;
  let state = options.snapshot;
  const selected = state.observation_bindings?.find(row => row.asset_id === initial.asset.id && row.id === initial.binding_id);
  let view = describe(state, initial.asset, selected ? actor(selected) : '');
  let historical = selected && selected !== view.current ? selected : undefined;
  let disable = initial.disable ? selected : undefined;
  let confirming = !!disable;
  let pending = requests.read();
  let newer: YoursSnapshot | undefined;
  let blocked = '';
  let writing = false;
  let generation = 0;
  const drafts = new Map<string, Set<string>>();
  const choices = () => {
    const existing = drafts.get(view.id);
    if (existing) return existing;
    const selected = new Set(view.allowed);
    // Only a first enrollment reached from a specific field has a suggested field.
    if (initial.field && view.recipe && !view.current && !view.earlier.length) selected.add(initial.field);
    drafts.set(view.id, selected);
    return selected;
  };
  const differences = () => {
    const before = disable?.fields ?? view.allowed;
    const after = disable ? [] : paths(view.asset).filter(path => choices().has(path));
    return { after, add: after.filter(path => !before.includes(path)), remove: before.filter(path => !after.includes(path)),
      keep: after.filter(path => before.includes(path)) };
  };
  const title = form.querySelector('h2')!;
  title.tabIndex = -1;
  form.dataset.yoursWriter = '';
  const grid = node(form, 'div', 'writer-grid');
  const side = node(grid, 'aside', 'writer-card writer-side');
  const card = node(grid, 'div', 'writer-card');
  const body = node(card, 'div', 'writer-body');
  const submitButton = actions.querySelector<HTMLButtonElement>('[type=submit]')!;
  const cancel = actions.querySelector<HTMLButtonElement>('[type=button]')!;
  actions.insertBefore(cancel, submitButton);
  card.append(actions);
  const focus = () => {
    const target = body.querySelector<HTMLElement>('h3') ?? title;
    target.tabIndex = -1; target.focus({ preventScroll: true });
    const viewport = form.ownerDocument.defaultView?.innerHeight ?? 0;
    const panel = card.getBoundingClientRect();
    if (panel.height + 80 <= viewport) card.scrollIntoView({ block: 'nearest' });
    else target.scrollIntoView({ block: 'start' });
  };
  const versions = (row: Binding) => row.recipe_hash?.slice(0, 8) ?? 'Earlier enrollment';
  const identity = ({ asset, recipe, id, allowed, current, earlier }: Access) => {
    const device = node(side, 'div', 'writer-identity');
    node(device, 'span', 'writer-icon').innerHTML = renderIcon('asset', undefined, { decorative: true, size: 24 });
    node(device, 'h3', '', asset.name);
    const sub = node(device, 'div', 'writer-row');
    node(sub, 'code', 'writer-serial', asset.serial_number || 'ID ' + asset.id.slice(-8));
    const kind = state.classes.find(item => item.id === asset.class_id)?.name;
    if (kind) node(sub, 'small', 'yours-muted', kind);
    if (pending) return;
    const source = node(side, 'div', 'writer-group');
    const recipes = state.observation_recipes ?? [];
    if (!confirming && !historical && !blocked && !newer && recipes.length && !initial.binding_id) {
      const select = yoursChoice(source, 'Installed observation recipe', 'writer-recipe', [['', 'Choose a recipe'], ...recipes.map(item => {
        const duplicate = recipes.some(other => item.id !== other.id && item.name === other.name && item.publisher === other.publisher);
        return [item.id, (duplicate ? item.hash.slice(0, 8) + ' · ' : '') + item.name + ' · ' + item.publisher + (duplicate ? ' · ' + item.id : '')] as [string, string];
      })], id, () => {
        view = describe(state, asset, select.value);
        paint(); side.querySelector('select')?.focus({ preventScroll: true });
      });
    } else node(source, 'span', 'writer-caption', 'Installed recipe');
    if (recipe) {
      if (!source.querySelector('select') || recipes.some(item => item.id !== recipe.id && item.name === recipe.name)) node(source, 'strong', '', recipe.name);
      node(source, 'small', 'yours-muted', recipe.publisher + ' · Version ' + recipe.hash.slice(0, 8));
      if (recipes.some(item => item.id !== recipe.id && item.name === recipe.name)) node(source, 'code', '', recipe.id);
    } else if (id) node(source, 'strong', '', 'Unavailable · ' + id);
    if (!id) return;
    const access = node(side, 'div', 'writer-group');
    const head = node(access, 'div', 'writer-row');
    node(head, 'span', 'writer-caption', 'Current access');
    node(head, 'span', current ? 'writer-tag writer-enabled' : 'writer-tag', current ? 'Enabled'
      : earlier.some(row => row.enabled) ? 'Needs review' : earlier.length ? 'Disabled' : 'Not enrolled');
    node(access, 'strong', '', names(allowed));
    if (earlier.length) {
      const history = node(side, 'details', 'writer-history');
      node(history, 'summary', '', 'Earlier permissions');
      for (const row of earlier) line(history, versions(row) + (row.enabled ? ' · Needs review' : ' · Disabled'), names(row.fields));
    }
  };

  const edit = () => {
    const { asset, current, earlier, revision } = view;
    node(body, 'h3', '', 'Fields this recipe can report');
    if (!revision) {
      node(body, 'p', 'writer-warning', 'Update the server and reload this page to review access safely.');
      return;
    }
    const fields = paths(asset);
    if (!fields.length) node(body, 'p', '', 'This asset has no readings or conditions to report.');
    const checks = new Map<string, HTMLElement>();
    const list = node(body, 'div', 'writer-list');
    const footer = node(body, 'div', 'writer-row');
    const delta = node(footer, 'strong', '', '');
    delta.setAttribute('aria-live', 'polite');
    const update = () => {
      const { add, remove, after } = differences();
      for (const [path, badge] of checks) {
        badge.textContent = add.includes(path) ? 'Add' : remove.includes(path) ? 'Remove' : view.allowed.includes(path) ? 'Allowed' : '';
        badge.hidden = !badge.textContent;
        badge.classList.toggle('writer-remove', remove.includes(path));
      }
      delta.textContent = [add.length ? 'Add ' + names(add) : '', remove.length ? 'Remove ' + names(remove) : ''].filter(Boolean).join(' · ') || 'No changes selected';
      submitButton.hidden = false;
      submitButton.disabled = !add.length && !remove.length;
      submitButton.textContent = after.length || !current ? 'Review changes' : 'Review disabling';
      options.dirty([...drafts].some(([id, draft]) => {
        const { allowed } = describe(state, asset, id);
        return draft.size !== allowed.length || allowed.some(path => !draft.has(path));
      }));
    };
    for (const path of fields) {
      const reading = path.startsWith('readings.');
      const label = node(list, 'label', 'writer-field');
      const check = node(label, 'input', '');
      check.type = 'checkbox'; check.checked = choices().has(path);
      check.name = 'writer-field-' + path.replace('.', '-'); check.dataset.yoursFocus = check.name;
      check.setAttribute('aria-label', fieldName(path) + (reading ? ' · reading' : ' · condition'));
      const copy = node(label, 'span', 'writer-copy');
      node(copy, 'strong', '', fieldName(path));
      const note = earlier.some(row => row.fields.includes(path)) && !view.allowed.includes(path)
        ? 'Previously allowed' : initial.field === path && !current && !earlier.length ? 'Selected from Overview' : '';
      const hint = node(copy, 'small', 'yours-muted', [reading ? 'Reading' : 'Condition', note, priority(asset, path)].filter(Boolean).join(' · '));
      hint.id = check.name + '-hint'; check.setAttribute('aria-describedby', hint.id);
      checks.set(path, node(label, 'span', 'writer-tag writer-enabled'));
      check.addEventListener('change', () => {
        if (check.checked) choices().add(path); else choices().delete(path);
        update();
      });
    }
    const explanation = node(body, 'p', 'writer-priority');
    node(explanation, 'span', '').innerHTML = renderIcon('info', undefined, { decorative: true, size: 18 });
    node(explanation, 'span', '', 'Manual entries keep priority unless you separately allow automatic updates for a field.');
    body.append(footer);
    if (current) action(footer, 'Disable writer', () => { disable = current; confirming = true; paint(); focus(); }, 'yours-quiet yours-danger');
    update();
  };
  const confirm = () => {
    const { after, add, remove, keep } = differences();
    node(body, 'h3', '', disable ? 'Disable this writer?' : 'Review the changes');
    node(body, 'p', '', disable
      ? `Version ${versions(disable)} will lose access to these fields. Recorded values will stay on this asset.`
      : 'Only this installed version will be able to report the selected fields for this asset.');
    if (add.length) line(body, 'Add', names(add));
    if (remove.length) line(body, 'Remove', names(remove));
    if (keep.length) line(body, 'Keep', names(keep));
    for (const path of after) {
      const copy = priority(view.asset, path);
      if (copy) node(body, 'p', 'writer-warning', fieldName(path) + ' · ' + copy);
    }
    if (!initial.disable || state !== options.snapshot) action(body, 'Edit selection', () => { confirming = false; disable = undefined; paint(); focus(); });
    submitButton.hidden = false; submitButton.disabled = !view.revision;
    submitButton.textContent = disable ? 'Confirm disable' : view.current ? 'Save changes' : 'Enroll writer';
    if (!view.revision) node(body, 'p', 'writer-warning', 'Update the server and reload this page to review access safely.');
  };

  const conflict = (latest: Access | undefined) => {
    const reason = !latest ? blocked || 'This asset is no longer available.'
      : latest.asset.name !== view.asset.name || latest.asset.serial_number !== view.asset.serial_number ? 'The asset details changed.'
      : latest.recipe?.hash !== view.recipe?.hash ? 'The installed recipe changed.'
      : view.current && !latest.current ? 'This writer was disabled.'
      : 'Writer access or field priority changed.';
    node(body, 'h3', '', reason);
    node(body, 'p', 'writer-warning', 'The earlier selection can’t be saved. Review the latest access before making another change.');
    line(body, 'Your draft', names(differences().after));
    if (latest) {
      line(body, 'Allowed now', names(latest.allowed));
      if (latest.recipe && latest.revision) action(body, 'Review current access', () => {
        state = newer!; view = latest; newer = undefined; disable = historical = undefined;
        drafts.clear(); drafts.set(view.id, new Set(view.allowed));
        confirming = false; options.dirty(false); paint(); focus();
      });
    } else if (blocked) action(body, 'Check again', () => { void refresh(true); });
    action(body, 'Keep current access', () => options.close(true));
  };
  const paint = () => {
    side.replaceChildren(); body.replaceChildren();
    submitButton.hidden = true; submitButton.disabled = true;
    cancel.textContent = pending ? 'Leave and check later' : 'Cancel';
    cancel.hidden = !pending && !!(blocked || newer);
    const fresh = newer?.assets.find(row => row.id === initial.asset.id && row.created_at === initial.asset.created_at);
    const latest = fresh && newer ? describe(newer, fresh, view.id) : undefined;
    title.textContent = pending ? 'Check writer access' : historical && !confirming && !newer ? 'Earlier writer version'
      : view.id ? 'Review writer access' : 'Enroll a writer';
    identity(latest ?? view);
    if (pending) {
      node(body, 'h3', '', 'One writer change is unconfirmed');
      node(body, 'p', '', 'Check whether the server saved it. If the request hasn’t arrived, checking will stop it. No changes will be sent again.');
      submitButton.textContent = 'Check writer access';
      submitButton.hidden = false; submitButton.disabled = false;
    } else if (newer || blocked) conflict(latest);
    else if (confirming) confirm();
    else if (historical) {
      node(body, 'h3', '', historical.enabled ? 'This version needs review' : 'This version is disabled');
      line(body, 'Version', versions(historical));
      line(body, 'Earlier permissions', names(historical.fields));
      node(body, 'p', '', 'These permissions are history. They won’t be selected for the installed version.');
      if (view.recipe) action(body, 'Review installed version', () => { historical = undefined; paint(); focus(); });
      else node(body, 'p', 'yours-muted', 'This recipe is no longer installed.');
    } else if (view.recipe) edit();
    else if (state.observation_recipes?.length) {
      node(body, 'h3', '', 'Choose an installed recipe');
      node(body, 'p', 'yours-muted', 'Select a source to review which readings and conditions it can report. A changed recipe needs a new review.');
    } else {
      node(body, 'h3', '', 'No observation recipes installed');
      node(body, 'p', 'yours-muted', 'Install a recipe that can report readings or conditions, then return to this asset.');
    }
  };
  // A broadcast should never replace a draft. Only restart from the new snapshot
  // after the owner sees what changed. The server repeats the comparison at save.
  const refresh = async (refused = false) => {
    if (pending || (writing && !refused)) return;
    const ticket = ++generation;
    try {
      const next = await options.read({ asset_id: initial.asset.id, mark_shown: false });
      if (ticket !== generation || !options.active()) return;
      const revision = next.writer_reviews?.find(row => row.recipe_id === view.id)?.revision;
      if (!refused && !blocked && !newer && view.id && view.revision === revision) return;
      if (!view.id && !refused && !drafts.size) {
        const current = next.assets.find(row => row.id === initial.asset.id && row.created_at === initial.asset.created_at);
        if (current) { state = next; view = describe(state, current, ''); paint(); return; }
      }
      newer = next; blocked = '';
    } catch (error) {
      if (ticket !== generation || !options.active()) return;
      blocked = classifyRpcError(error).copy || 'Current access could not be checked.';
      newer = undefined;
    }
    paint(); focus();
  };
  const send = async () => {
    if (pending) {
      const result = await requests.check(options.change, pending);
      pending = undefined;
      return result;
    }
    const { asset, recipe, revision } = view;
    if (!revision || (!disable && !recipe)) return;
    const request_id = 'writer:' + globalThis.crypto.randomUUID();
    const decision = { asset_id: asset.id, asset_created_at: asset.created_at, expected_revision: revision, request_id };
    const command: YoursCommand = disable ? { action: 'binding.disable', ...decision, id: disable.id } :
      { action: 'binding.save', ...decision, recipe_id: recipe!.id, expected_recipe_hash: recipe!.hash, fields: differences().after };
    requests.remember(request_id);
    try {
      const result = await options.change(command);
      if (result.writer_resolution !== (disable ? 'disabled' : 'saved') || !result.id) throw new Error('Unconfirmed change.');
      requests.forget(request_id);
      return result;
    } catch (error) {
      const { code, connectionCaused, kind } = classifyRpcError(error);
      if (!code || connectionCaused || kind === 'cancelled' || code.toLowerCase() === 'unavailable') {
        pending = request_id; options.dirty(true);
        return;
      }
      requests.forget(request_id);
      if (code === 'resource_changed') { await refresh(true); return; }
      throw error;
    }
  };
  const submit = async () => {
    if (writing || submitButton.disabled || submitButton.hidden || !options.active()) return;
    if (!pending && !confirming) {
      if (!differences().after.length) disable = view.current;
      confirming = true; paint(); focus();
      return;
    }
    writing = true; generation++;
    try { await options.write(send); }
    finally {
      writing = false;
      if (options.active()) { paint(); focus(); }
    }
  };
  paint();
  return { submit, refresh: () => refresh(), pending: () => !!pending,
    needsRefresh: () => !!(pending || newer || blocked || state !== options.snapshot) };
}
