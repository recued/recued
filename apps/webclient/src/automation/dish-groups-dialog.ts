import type {
  DishGroup, DishGroupEditorChangeRequest, DishGroupEditorState, DishGroupMember,
  DishGroupSetting, DishGroupValue, ServerRpcRegistry, WorkflowEntry,
} from '@recued/contracts';
import { escapeHtml } from '@recued/ui-shared';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

type Caller<M extends keyof ServerRpcRegistry> = (
  args: ServerRpcRegistry[M]['request'],
) => Promise<ServerRpcRegistry[M]['response']>;

export interface DishGroupCallers {
  list: Caller<'dish_groups.list'>;
  create: Caller<'dish_groups.create'>;
  read: Caller<'dish_groups.editor.get'>;
  change: Caller<'dish_groups.editor.change'>;
}

type Change = DishGroupEditorChangeRequest['change'];
type Review = Extract<Change, { kind: 'setting' | 'inherit' }>;

const STYLES = `
  .dish-groups-dialog { box-sizing:border-box; width:min(38rem, calc(100% - 24px)); max-height:90vh; max-height:90dvh;
    padding:16px; overflow:hidden; border:1px solid var(--border); border-radius:12px;
    color:var(--fg); background:var(--surface); font:inherit; }
  .dish-groups-dialog[open] { display:flex; flex-direction:column; gap:12px; }
  .dish-groups-dialog::backdrop { background:#0006; }
  .dish-groups-dialog [hidden] { display:none !important; }
  .dish-groups-dialog h2, .dish-groups-dialog h3, .dish-groups-dialog p { margin:0; }
  .dish-groups-dialog h2 { font-size:1.2rem; flex:none; }
  .dish-groups-dialog h3 { font-size:1rem; }
  .dish-groups-dialog .dish-groups-body { display:grid; align-content:start; gap:12px; overflow:auto; min-height:0;
    padding:3px; overscroll-behavior:contain; overflow-wrap:anywhere; scroll-padding:6px; }
  .dish-groups-dialog section, .dish-groups-dialog label { display:grid; gap:6px; min-width:0; }
  .dish-groups-dialog input, .dish-groups-dialog select, .dish-groups-dialog button {
    color:var(--fg); background:var(--surface); border:1px solid var(--border); border-radius:6px;
    font:inherit; min-height:36px; padding:4px 8px; }
  .dish-groups-dialog :is(input, select) { box-sizing:border-box; width:100%; min-width:0; }
  .dish-groups-dialog button { cursor:pointer; }
  .dish-groups-dialog button:disabled { opacity:.55; cursor:default; }
  .dish-groups-dialog [data-primary] { color:var(--accent-text, white); background:var(--accent, #3159ae); border-color:transparent; }
  .dish-groups-dialog ul { display:grid; gap:6px; list-style:none; padding:0; margin:0; }
  .dish-groups-dialog li { display:flex; justify-content:space-between; align-items:center; gap:8px; }
  .dish-groups-dialog small { display:block; color:var(--fg-muted, var(--fg)); }
  .dish-groups-dialog [role=alert] { color:var(--danger, var(--fg)); }
  .dish-groups-dialog .dish-groups-footer { display:flex; flex:none; flex-wrap:wrap; gap:8px; justify-content:flex-end; }
`;

const e = (value: string | number | boolean) => escapeHtml(String(value));
const valueText = (value: DishGroupValue | undefined): string => {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (value === '') return 'Empty text';
  return value === undefined ? 'No group value' : String(value);
};

/** D-410 ruling 23, step 23b — what one workflow of the group follows (§20.1), in the owner's words. */
const WORKFLOW_WORDS: Readonly<Record<WorkflowEntry, string>> = {
  record: 'Each record, across its changes',
  occurrence: 'Each start, on its own',
};
/** The group's workflow choice: the triggers' default, or one of the two named. */
const workflowField = (workflow: NonNullable<DishGroupEditorState['workflow']>, disabled: string): string => {
  const chosen = workflow.entry ?? '';
  const option = (value: WorkflowEntry | '', words: string) =>
    `<option value="${value}" ${chosen === value ? 'selected' : ''}>${e(words)}</option>`;
  return `<section aria-label="Workflow"><h3>Workflow</h3>
    <label>What one workflow follows
      <select data-workflow ${disabled}>
        ${option('', `As the triggers start it: ${WORKFLOW_WORDS[workflow.default_entry].toLowerCase()}`)}
        ${option('record', WORKFLOW_WORDS.record)}${option('occurrence', WORKFLOW_WORDS.occurrence)}
      </select></label>
    <small>Each record: a bill or a deal keeps one workflow, and every change to it continues it. Each start: every run
      begins a workflow of its own.</small>
  </section>`;
};

const labelOf = (member: DishGroupMember) =>
  member.name === member.recipe_name ? member.name : `${member.name} (${member.recipe_name})`;

const validValue = (setting: DishGroupSetting, value: DishGroupValue | undefined): boolean => {
  switch (setting.type) {
    case 'text': return typeof value === 'string';
    case 'number': return typeof value === 'number';
    case 'boolean': return typeof value === 'boolean';
    case 'enum': return typeof value === 'string' && setting.options?.includes(value) === true;
  }
};

const valueField = (setting: DishGroupSetting, input: string): string => {
  const options = setting.type === 'boolean' ? [{ value: 'true', name: 'Yes' }, { value: 'false', name: 'No' }]
    : setting.options?.map(option => ({ value: option, name: option })) ?? [];
  if (options.length) {
    return `<select data-value>${options.map(option =>
      `<option value="${e(option.value)}" ${option.value === input ? 'selected' : ''}>${e(option.name)}</option>`).join('')}</select>`;
  }
  return `<input data-value type="${setting.type === 'number' ? 'number' : 'text'}" step="any" value="${e(input)}">`;
};

export const createDishGroupsDialog = (
  doc: Document,
  callers: DishGroupCallers,
  onSaved: () => void,
  restoreFocus: () => void,
) => {
  let close: (() => void) | null = null;
  let saving = false;
  const open = () => {
    if (close) return;
    const dialog = doc.createElement('dialog');
    dialog.className = 'dish-groups-dialog';
    dialog.setAttribute('aria-labelledby', 'dish-groups-heading');
    dialog.innerHTML = `<style>${STYLES}</style><h2 id="dish-groups-heading" tabindex="-1">Dish groups</h2>
      <div class="dish-groups-body"></div><div class="dish-groups-footer">
        <button type="button" data-action="close">Close</button>
        <button type="button" data-action="back" hidden>Back</button>
        <button type="button" data-action="primary" data-primary hidden></button>
      </div>`;
    const body = dialog.querySelector<HTMLElement>('.dish-groups-body')!;
    const primary = dialog.querySelector<HTMLButtonElement>('[data-primary]')!;
    const back = dialog.querySelector<HTMLButtonElement>('[data-action=back]')!;
    const cancel = dialog.querySelector<HTMLButtonElement>('[data-action=close]')!;
    const field = <T extends HTMLElement>(selector: string) => body.querySelector<T>(selector);
    const selectValue = (selector: string) => field<HTMLInputElement | HTMLSelectElement>(selector)?.value ?? '';
    const focus = (selector: string) => (dialog.querySelector<HTMLElement>(selector)
      ?? dialog.querySelector<HTMLElement>('h2'))?.focus();
    let groups: DishGroup[] | null = null;
    let groupId = '';
    let editor: DishGroupEditorState | null = null;
    let createRequest: { name: string; request_id: string } | undefined;
    let name = '', key = '', input = '', candidateId = '', error = '', status = '';
    let available = false, loading = false, stale = false, alive = true;
    let review: Review | null = null;
    const setting = () => editor?.settings.find(item => item.key === key);
    const resetEditor = (state: DishGroupEditorState) => {
      editor = state;
      key = state.settings.some(item => item.key === key) ? key : state.settings[0]?.key ?? '';
      const current = setting();
      input = current && validValue(current, current.value) ? String(current.value)
        : current?.type === 'boolean' ? 'true' : current?.options?.[0] ?? '';
      candidateId = '';
      review = null;
      stale = false;
    };
    const dismiss = (restore: boolean) => {
      alive = false;
      close = null;
      dialog.close();
      dialog.remove();
      if (restore) restoreFocus();
    };
    close = () => dismiss(false);

    const renderReview = (state: DishGroupEditorState, selected: DishGroupSetting, pending: Review) => {
      const value = pending.kind === 'setting' ? pending.value : selected.value;
      const members = pending.kind === 'inherit' ? state.members.filter(member => member.dish_id === pending.dish_id) : state.members;
      return `<section aria-label="Review setting">
        <h3 tabindex="-1" data-review>Review ${e(selected.label)}</h3>
        <p>When run as these dishes</p>
        <ul>${members.map(member => {
          const override = pending.kind === 'setting' && selected.overrides.find(row => row.dish_id === member.dish_id);
          const label = override ? 'Dish override' : value === null ? 'Recipe default or required input' : 'Uses group value';
          const next = override ? override.value === undefined ? 'Custom value' : valueText(override.value)
            : value === null ? '' : valueText(value);
          return `<li><div><strong>${e(member.name)}</strong>
            ${member.name !== member.recipe_name ? `<small>${e(member.recipe_name)}</small>` : ''}</div>
            <div><small>${label}</small>${e(next)}</div></li>`;
        }).join('')}</ul>
        ${pending.kind === 'inherit' && members[0]?.is_main
          ? '<p>Runs that select only the recipe will use its default or ask for this input.</p>' : ''}
      </section>`;
    };

    const render = (focusTo = '') => {
      const selected = setting();
      const locked = loading || saving || stale;
      const disabled = locked ? 'disabled' : '';
      cancel.disabled = saving;
      back.hidden = !review;
      back.disabled = saving;
      const action = !available || stale ? '' : review
        ? review.kind === 'inherit' ? 'Use group value' : 'Save shared setting'
        : !groupId ? 'Create group' : selected ? 'Review change' : '';
      primary.hidden = !action;
      primary.disabled = locked || (!groupId && !name.trim());
      primary.textContent = saving && review ? 'Saving…' : action;

      body.innerHTML = (error ? `<div role="alert" tabindex="-1">${e(error)}
        ${stale || !groups || (groupId && !editor) ? `<button data-action="refresh" ${loading ? 'disabled' : ''}>Refresh groups</button>` : ''}</div>` : '')
        + (loading || saving || status
          ? `<p role="status">${loading ? 'Loading dish groups…' : saving ? 'Saving…' : e(status)}</p>` : '')
        + (groups && !available ? '<p>Dish group editing requires a server update.</p>' : '')
        + (available && groups && !review ? `<label>Dish group
          <select data-group ${loading || saving ? 'disabled' : ''}>
            ${groups.map(group => `<option value="${e(group.group_id)}" ${groupId === group.group_id ? 'selected' : ''}>${e(group.name)}</option>`).join('')}
            <option value="" ${groupId ? '' : 'selected'}>New group…</option>
          </select></label>` : '')
        + (available && !groupId ? `<label>Group name
          <input data-name value="${e(name)}" ${disabled} placeholder="e.g. Issue pipeline">
        </label>` : '')
        + (editor && review && selected ? renderReview(editor, selected, review) : '')
        + (editor && !review ? `<section aria-label="Member dishes"><h3>Member dishes</h3>
          ${editor.members.length ? `<ul>${editor.members.map(member =>
            `<li><div><strong>${e(member.name)}</strong>${member.name !== member.recipe_name ? `<small>${e(member.recipe_name)}</small>` : ''}
              ${member.enabled ? '' : '<small>Off</small>'}</div>
              <button aria-label="Remove ${e(labelOf(member))} from group" data-action="remove" data-id="${e(member.dish_id)}" ${disabled}>Remove</button></li>`).join('')}</ul>`
            : '<p>Add the dishes that should share settings.</p>'}
          ${editor.candidates.length ? `<label>Add existing dish
            <select data-candidate ${disabled}><option value="">Choose a dish…</option>${editor.candidates.map(dish =>
              `<option value="${e(dish.dish_id)}" ${dish.dish_id === candidateId ? 'selected' : ''} ${dish.unavailable_reason ? 'disabled' : ''}>
                ${e(labelOf(dish))}${dish.unavailable_reason ? ` — ${e(dish.unavailable_reason)}` : ''}</option>`).join('')}</select>
            </label><div><button data-action="add" ${locked || !candidateId ? 'disabled' : ''}>Add dish to group</button></div>`
            : '<p>No ungrouped dishes available.</p>'}
          </section>
          ${selected ? `<section aria-label="Shared settings"><h3>Shared settings</h3>
            <label>Setting<select data-key ${disabled}>${editor.settings.map(item =>
              `<option value="${e(item.key)}" ${item.key === key ? 'selected' : ''}>${e(item.label)}</option>`).join('')}</select></label>
            <fieldset style="display:grid;gap:6px;border:0;margin:0;padding:0;min-width:0" ${disabled}>
              <label>Group value ${valueField(selected, input)}</label>
              <small>Saved group value: ${e(valueText(selected.value))}</small>
              ${validValue(selected, selected.value) && selected.overrides.length ? `<ul>${selected.overrides.map(override => {
                const member = editor!.members.find(item => item.dish_id === override.dish_id);
                if (!member) return '';
                return `<li><div><strong>${e(member.name)}</strong><small>Dish override · ${e(override.value === undefined ? 'Custom value' : valueText(override.value))}</small></div>
                  <button data-action="inherit" data-id="${e(member.dish_id)}" aria-label="Use group value for ${e(labelOf(member))}">Use group value</button></li>`;
              }).join('')}</ul>` : ''}
              ${selected.value === undefined ? '' : '<div><button data-action="clear">Review removing group value</button></div>'}
            </fieldset></section>`
            : editor.members.length ? '<p>These recipes have no compatible shared settings.</p>' : ''}
          ${editor.workflow !== undefined ? workflowField(editor.workflow, disabled) : ''}
          ` : '');
      if (focusTo) focus(focusTo);
    };

    const showError = (err: unknown) => {
      const failure = classifyRpcError(err);
      stale = failure.code === 'resource_changed' || failure.code === 'not_found';
      if (stale) review = null;
      error = failure.copy;
    };

    const read = async (roster: boolean, focusTo: string) => {
      loading = true; error = ''; status = ''; review = null; editor = null;
      render();
      try {
        if (roster) {
          const response = await callers.list({});
          if (!alive) return;
          groups = response.groups.map(row => row.group);
          available = response.editor_available === true;
          if (!groups.some(group => group.group_id === groupId)) groupId = groups[0]?.group_id ?? '';
        }
        if (available && groupId) {
          const state = await callers.read({ group_id: groupId });
          if (!alive) return;
          resetEditor(state);
        }
        stale = false;
      } catch (err) { if (alive) showError(err); }
      finally {
        loading = false;
        if (alive) render(error ? '[role=alert]' : groupId ? focusTo : '[data-name]');
      }
    };

    const create = async () => {
      const trimmed = name.trim();
      if (!trimmed || !groups) return;
      if (createRequest?.name !== trimmed) createRequest = { name: trimmed, request_id: crypto.randomUUID() };
      saving = true; error = ''; status = ''; render('h2');
      try {
        const { group } = await callers.create(createRequest);
        if (!alive) return;
        groups = [...groups, group];
        groupId = group.group_id;
        name = '';
        createRequest = undefined;
      } catch (err) { if (alive) showError(err); }
      finally { saving = false; }
      if (!alive) return;
      if (error) render('[role=alert]');
      else await read(false, '[data-candidate]');
    };

    const save = async (change: Change) => {
      if (!editor) return;
      saving = true; error = ''; status = '';
      render('h2');
      try {
        const state = await callers.change({ group_id: editor.group_id, expected_revision: editor.revision, change });
        if (!alive) return;
        resetEditor(state);
        status = change.kind === 'setting' ? 'Shared setting saved.'
          : change.kind === 'inherit' ? 'Dish now uses the group value.'
          : change.kind === 'workflow' ? 'Workflow choice saved.'
          : change.include ? 'Dish added to group.' : 'Dish removed from group.';
        onSaved();
      } catch (err) { if (alive) showError(err); }
      finally {
        saving = false;
        if (alive) {
          render(error ? '[role=alert]' : change.kind === 'membership' ? '[data-candidate]'
            : change.kind === 'workflow' ? '[data-workflow]' : '[data-value]');
        }
      }
    };

    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      if (!saving) dismiss(true);
    });
    body.addEventListener('input', () => {
      if (loading || saving) return;
      name = selectValue('[data-name]') || (groupId ? name : '');
      input = selectValue('[data-value]');
      if (!groupId) primary.disabled = !name.trim();
    });
    body.addEventListener('change', event => {
      if (loading || saving) return;
      const control = event.target as HTMLSelectElement;
      if (control.matches('[data-group]')) {
        groupId = control.value;
        void read(false, '[data-group]');
      } else if (control.matches('[data-key]') && editor) {
        key = control.value;
        resetEditor(editor);
        render('[data-key]');
      } else if (control.matches('[data-workflow]') && editor) {
        // D-410 ruling 23, step 23b — saved as chosen: it changes how runs are kept, never what they do.
        const entry = control.value === 'record' || control.value === 'occurrence' ? control.value : null;
        void save({ kind: 'workflow', entry });
      } else if (control.matches('[data-candidate]')) {
        candidateId = control.value;
        const add = field<HTMLButtonElement>('[data-action=add]');
        if (add) add.disabled = !candidateId;
      }
    });
    dialog.addEventListener('click', event => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button[data-action]');
      if (!button || button.disabled || saving) return;
      const action = button.dataset.action;
      if (action === 'close') { dismiss(true); return; }
      if (loading) return;
      if (action === 'refresh') { void read(true, '[data-group]'); return; }
      if (action === 'back') { review = null; error = ''; render('[data-value]'); return; }
      if (action === 'primary' && !groupId) { void create(); return; }
      if (action === 'add' && candidateId) { void save({ kind: 'membership', dish_id: candidateId, include: true }); return; }
      const dishId = button.dataset.id;
      if (action === 'remove' && dishId) { void save({ kind: 'membership', dish_id: dishId, include: false }); return; }
      const selected = setting();
      if (!selected) return;
      error = ''; status = '';
      if (action === 'inherit' && dishId) review = { kind: 'inherit', key, dish_id: dishId };
      else if (action === 'clear') review = { kind: 'setting', key, value: null };
      else if (action === 'primary' && review) { void save(review); return; }
      else if (action === 'primary') {
        const raw = selectValue('[data-value]');
        const value = selected.type === 'boolean' ? raw === 'true'
          : selected.type === 'number' ? Number(raw) : raw;
        if (selected.type === 'number' && (!raw || !Number.isFinite(value))) {
          error = 'Enter a number for the group value.';
          render('[data-value]');
          return;
        }
        review = { kind: 'setting', key, value };
      }
      render('[data-review]');
    });

    doc.body.append(dialog);
    dialog.showModal();
    focus('h2');
    void read(true, '[data-group]');
  };
  return { open, pending: () => saving, dispose: () => close?.() };
};
