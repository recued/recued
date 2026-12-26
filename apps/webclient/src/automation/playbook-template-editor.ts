import { PLAYBOOK_TEMPLATES, gridCells, isPlaybookTemplate, isChatModelSourceId, recipeAiAutomationWorks } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { flowDiagram } from './flow-diagram.js';
import { flowHref, type FlowCall } from './flow-model.js';
import { gridEdit } from './flow-preview.js';
import { FLOW_STYLES } from './flow-styles.js';
import { type EmailSetupOptions } from './email-automation-setup.js';
import { action, cellSelection, draftFields, editField } from './playbook-template-fields.js';
import { libraryView, itemsFor, ruleSummary } from './playbook-template-library.js';
import { CopyChanged, copyKey, locationLabel, pairedRef, templateShelf, type SavedPlan } from './playbook-template-storage.js';
import { TEMPLATE_STYLES } from './playbook-template-styles.js';
import {
  baseDraft, changedGroup, fromAutomation, portable, purposes, resetGroup, suggestedDraft,
  type TemplateDraft,
} from './playbook-template-model.js';
import { differences, sampleSteps, templatePlan, type TemplateStep } from './playbook-template-plan.js';
import { exampleForm, exampleResult } from './playbook-template-example.js';
import { inventory, missing, reviewTemplate, startTemplate, type Inventory, type ReviewedTemplate } from './playbook-template-review.js';

interface Options extends EmailSetupOptions {
  mode: string; key: string; scope: string; call: FlowCall;
  beginWork: () => () => void;
}

const bullets = (lines: readonly string[]) => `<ul>${lines.map(line => `<li>${e(line)}</li>`).join('')}</ul>`;
const errorText = humanizeRpcError;

export const mountTemplateEditor = (opts: Options) => {
  const doc = opts.root.ownerDocument;
  const host = doc.createElement('section');
  host.className = 'automation-flow pt-page';
  opts.root.replaceChildren(host);
  const shelf = templateShelf(doc.defaultView!,opts.scope,opts.call);
  const browse = libraryView(host,opts.root,opts.mode);
  const ready = shelf.refresh();
  let conflict = false;
  let inspected = false;
  let source: SavedPlan | undefined;
  let data: Inventory | undefined;
  let models: Awaited<ReturnType<Options['models']>> = [];
  let draft: TemplateDraft | undefined;
  let base = baseDraft('support');
  let editing = false;
  let dirty = false;
  let busy = false;
  let disposed = false;
  let warning = '';
  let message = '';
  let section = '';
  let sample: ReturnType<typeof exampleResult> | undefined;
  let reviewed: ReviewedTemplate | undefined;
  let diagram: ReturnType<typeof flowDiagram> | undefined;
  let selected = -1;
  const value = (name: string) => host.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value ?? '';
  const current = () => diagram?.selected() as TemplateStep | undefined;
  const loadModels = async () => {
    models = await opts.models();
    if (!models.some(m => m.id === browse.state.model)) browse.state.model = '';
    await ready;
  };
  const panel = (d: TemplateDraft) => {
    if (section === 'try') return exampleForm(d);
    if (sample) return `<section class="pt-panel"><h2>Example only</h2>${bullets(sample.lines)}
      <p>Follow the highlighted steps. Nothing ran or changed.</p><div>${action('close','Clear example')}</div></section>`;
    if (section === 'changes') {
      const items = differences(d, base, data);
      return `<section class="pt-panel"><h2>My changes</h2>${items.length ? bullets(items) : 'This still matches the starting template.'}
        <div>${action('close','Back to editing')}</div></section>`;
    }
    if (section === 'template') return `<section class="pt-panel pt-fields"><h2>Save as my template</h2>
      <p>Keep the steps, timing and approval rules on ${shelf.paired?'the paired server':'this browser'}. Choose the inbox, model, notes, connected accounts and linked automation again next time.</p>
      <label>Template name<input name="template-name" value="${e(d.name)}" maxlength="80"></label>
      <div class="af-row">${action('keep','Save template',true)}${action('close','Cancel')}</div></section>`;
    if (section === 'copy') return `<section class="pt-panel"><h2>Copy to paired server</h2>
      <p>Keep the original in this browser. Continue editing a new copy on your paired devices.</p>
      <strong>${e(d.name)}</strong><p>${e(ruleSummary(d))}</p>
      <p>The copy includes these settings and the starting settings, including any inbox, model, shared note reference and connected accounts.</p>
      <div class="af-row">${action('transfer','Save server copy',true)}${action('close','Cancel')}</div></section>`;
    if (reviewed) return `<section class="pt-panel pt-review"><h2>Review before starting</h2>
      <strong>${e(reviewed.name)}</strong>${bullets(reviewed.lines)}
      ${reviewed.note ? `<p class="pt-note">${e(reviewed.note)}</p>` : ''}
      <p>Real mail will enter this workflow. Approving a reply can send it. Auto stays off until you turn it on separately.</p>
      <div class="af-row">${action('start','Start with approvals',true)}${action('close','Back to editing')}</div></section>`;
    return '';
  };

  const destination = () => source ? !!source.revision : shelf.paired;
  const tools = (incomplete: boolean) => editing ? `<div class="pt-tools">
    <div class="pt-save">${action('save','Save draft')}
      <span class="pt-info"><strong>${destination() ? 'Paired server' : 'This browser'}</strong>
        <span data-save-state>${dirty ? 'Unsaved changes' : source ? 'Saved draft' : 'New draft'}</span></span>
    </div>
    <div class="pt-commands">${action('try','Try it')}${conflict ? '' : action('review','Review and start',!incomplete)}</div>
    <details class="pt-more"><summary>More options <span aria-hidden="true">▾</span></summary>
      <div class="af-row">${action('changes','Show my changes')}${action('template','Save as my template')}
        ${action('refresh','Refresh choices')}${source && !source.revision && shelf.paired ? action('copy','Copy to paired server') : ''}</div>
    </details></div>`
    : `<div class="pt-tools"><div>${action('use','Use this template',true)}${action('try','Try it')}</div></div>`;

  const recovery = () => {
    const pending = shelf.pending;
    if (pending) {
      const copies = shelf.rows.filter(row => row.revision && row.reusable === pending.reusable);
      return `<section class="pt-panel pt-alert" role="alert" tabindex="-1">
        <h2>Save unconfirmed</h2>
        <p>${e(warning)} “${e(pending.draft.name)}” may already be on the paired server.</p>
        ${pending.request_id ? '<p>Retry uses the same request to avoid creating a second copy.</p>' :
          '<p>This server cannot verify a retry. Check its saved copies before making another.</p>'}
        <div class="af-row">${pending.request_id ? action('retry','Retry save',true) : ''}
          ${action('inspect','Check saved copies')}${action('recover','Save a separate browser copy')}</div>
        ${inspected ? !shelf.paired ? '<p>Cannot reach server drafts. Your changes are still here.</p>' :
          copies.length ? bullets(itemsFor(copies).filter(item=>item.row).map(item=>item.label + ' · ' + ruleSummary(item.draft)))
            : '<p>No matching copy type is on the server.</p>' : ''}
      </section>`;
    }
    if (conflict) return `<section class="pt-panel pt-alert" role="alert" tabindex="-1">
      <h2>Saved copy changed</h2><p>${e(warning || 'Another tab or device changed this copy. Keep your edits separately or review the latest version.')}</p>
      <div class="af-row">${action('separate','Save as a separate draft',true)}${source ? action('latest','Open latest') : ''}</div></section>`;
    return '';
  };
  const checklist = (issues: ReturnType<typeof missing>, failed: boolean) => !issues.length ? '' :
    `<section class="pt-next${failed ? ' pt-alert' : ''}"${failed ? ' role="alert" tabindex="-1"' : ''}>
      <strong>${issues.length === 1 ? 'One choice left' : issues.length + ' choices left'} before review</strong>
      <div class="af-row">${issues.map(({field,text}) => field === 'install'
        ? '<a href="#packs/customer-support-reply-desk" target="_blank" rel="noopener">Open Reply Desk ↗</a>'
        : action('choose:'+field,text)).join('')}</div></section>`;

  const notice = (text: string, problem = false) => !text ? '' : problem
    ? `<div role="alert" class="pt-panel pt-alert" tabindex="-1">${e(text)}</div>`
    : `<p role="status" class="af-warning" tabindex="-1">${e(text)}</p>`;
  const focusTop = (selector: string) => {
    opts.root.scrollTop = 0;
    host.querySelector<HTMLElement>(selector)?.focus({preventScroll:true});
  };
  const paint = (focus?: string) => {
    if (disposed) return;
    const header = `<style>${FLOW_STYLES}${TEMPLATE_STYLES}</style>
      <div class="af-between pt-toolbar"><a href="#automation">← Automation</a>${draft ? action('library','All templates') : ''}</div>`;
    const d = draft;
    if (!d) {
      diagram = undefined;
      host.innerHTML = header + notice(warning || shelf.browserError,true) + notice(message)
        + browse.html(shelf.rows,models,shelf.paired);
      if (focus === 'return' && browse.restore()) return;
      if (warning) focusTop('[role=alert]');
      else if (focus === 'mode') host.querySelector<HTMLElement>('.pt-modes [aria-pressed=true]')?.focus();
      else if (focus === 'refresh-list') host.querySelector<HTMLElement>('[data-template=refresh-list]')?.focus();
      else focusTop('h1');
      return;
    }
    const issues = editing && data ? missing(d,data) : [];
    const failed = !!warning && warning === issues.map(i => i.text).join(' ');
    const plan = templatePlan(d, base, data);
    if (!editing) for (const step of plan.steps) {
      if (step.tag === 'Edit') step.tag = undefined;
    }
    diagram = reviewed || shelf.pending ? undefined : flowDiagram(plan, false, raw => {
      const step = raw as TemplateStep;
      if (!editing) return step.group ? '<p>Choose Use this template to customize this step.</p>' : '';
      return step.group ? draftFields(step.group, d, base, data) : '';
    });
    host.innerHTML = header + (recovery() || (!failed && warning ? notice(warning,true) : notice(message))) +
      `<div class="af-head"><div class="af-row"><h1 tabindex="-1">${e(d.name || PLAYBOOK_TEMPLATES[d.kind])}</h1>
        <span class="pt-badge">${reviewed ? 'Review' : editing ? 'Draft' : 'Template preview'}</span></div>
        <p class="pt-info">${e(purposes[d.kind])}</p></div>` +
      (shelf.pending ? '' : (reviewed ? '' : tools(!!issues.length)) + panel(d)) +
      (diagram ? checklist(issues,failed) + `<p class="af-caption">${editing ? 'Select a step to change it. Drafts cannot run.' : 'Explore a step, then make your own copy.'}</p>${diagram.html}` : '');
    if (selected >= 0) diagram?.select(host, selected);
    if (diagram?.selectedIndex() === -1) diagram.ready(host);
    if (sample) diagram?.highlight(host, sampleSteps(plan.steps, sample.outcome, sample.job));
    if (warning || shelf.pending || (conflict && !focus)) {
      const alert = host.querySelector<HTMLElement>('[role=alert]');
      alert?.focus();
      alert?.scrollIntoView({block:'nearest'});
    } else if (focus === 'top' || reviewed || message) {
      focusTop(message ? '[role=status]' : 'h1');
    } else if (focus) {
      const target = host.querySelector<HTMLElement>(`[name="${CSS.escape(focus)}"]`);
      const details = target?.closest('details');
      if (details) details.open = true;
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:'nearest'});
    } else if (section || sample) {
      const title = host.querySelector<HTMLElement>('.pt-panel h2');
      if (title) { title.tabIndex = -1; title.focus(); }
    }
  };

  const perform = async (work: () => Promise<void>, focus?: string) => {
    if (busy || disposed) return;
    busy = true;
    warning = '';
    const done = opts.beginWork();
    host.setAttribute('aria-busy', 'true');
    host.inert = true;
    const progress = doc.createElement('p');
    progress.textContent = 'Checking your choices…';
    progress.setAttribute('role','status');
    host.before(progress);
    try { await work(); }
    catch (err) {
      if (err instanceof CopyChanged && draft) conflict = true;
      warning = errorText(err);
      reviewed = undefined;
    } finally {
      done();
      busy = false;
      progress.remove();
      host.inert = false;
      host.removeAttribute('aria-busy');
      paint(focus);
    }
  };
  const load = async () => {
    if (!draft) return;
    data = undefined;
    data = await inventory(opts, draft);
    await ready;
  };
  const open = (value: TemplateDraft, baseline: TemplateDraft, edit: boolean, row?: SavedPlan) => {
    draft = value;
    base = baseline;
    source = row;
    conflict = false;
    editing = edit;
    dirty = false;
    selected = -1;
    data = undefined;
    if (edit) void perform(load,'top');
    else paint('top');
  };
  const reset = () => { warning = ''; message = ''; sample = undefined; section = ''; reviewed = undefined; };
  const exit = () => {
    if ((dirty || shelf.pending) && !doc.defaultView?.confirm('Discard your unsaved draft changes?')) return;
    reset();
    draft = undefined;
    dirty = conflict = false;
    source = undefined;
    shelf.clearPending();
    browse.state.mode = 'library';
    void perform(shelf.refresh,'return');
  };
  const saved = (row: SavedPlan) => {
    const where = row.revision ? 'on the paired server' : 'in this browser';
    browse.saved(row);
    if (row.reusable) {
      message = `Template saved ${where}. Your draft is separate.`;
    } else {
      source = row;
      dirty = conflict = false;
      message = `Draft saved ${where}. Resume it from All templates.`;
    }
    inspected = false;
  };
  const save = async (d: TemplateDraft, kind: 'save'|'keep'|'separate'|'transfer') => {
    if (kind === 'keep' && !d.name.trim()) throw new Error('Give this template a name.');
    const server = kind === 'transfer' || (kind === 'keep' ? shelf.paired : destination());
    saved(await shelf.save(d,base,kind === 'keep',server,kind === 'save' ? source : undefined));
  };
  const latest = async () => {
    if (!source) return;
    await shelf.refresh();
    const current = shelf.rows.find(row => copyKey(row) === copyKey(source!));
    if (!current) throw new Error('The latest copy is unavailable. You can still save your edits separately.');
    if (disposed || !doc.defaultView?.confirm(`Open “${current.draft.name}” from ${locationLabel(current)} and discard your unsaved edits?`)) return;
    source = current;
    draft = current.draft;
    base = current.base;
    dirty = conflict = false;
    selected = -1;
    await load();
  };
  const remove = async (row: SavedPlan) => {
    try {
      await shelf.remove(row);
      message = `Deleted “${row.draft.name}” from ${row.revision ? 'the paired server' : 'this browser'}.`;
    } catch (err) {
      await shelf.refresh();
      if (err instanceof CopyChanged) throw new Error('That browser copy changed or was removed. Review the updated list before deleting.');
      throw err;
    }
  };
  const choose = (field: string) => {
    if (!diagram || !draft) return;
    const group = field === 'name' || field === 'box' ? 'start' : field === 'target' ? 'follow'
      : field === 'weekdays' ? 'job' : field === 'draft_only' ? 'permission' : 'check';
    const pos = templatePlan(draft,base,data).steps.findIndex(step => step.group === group);
    const node = host.querySelectorAll<HTMLButtonElement>('.af-spine > li > [data-step]')[pos];
    if (!node) return;
    const index = Number(node.dataset.step);
    diagram.select(host,index);
    selected = diagram.selectedIndex();
    const target = host.querySelector<HTMLElement>(`[name="${CSS.escape(field)}"]`);
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'center'});
  };

  const suggest = async () => {
    const description = value('description').trim();
    const model = value('suggest-model');
    if (!description || !isChatModelSourceId(model) || !models.some(item => item.id === model)) throw new Error('Choose a model and describe what you want.');
    const result = await opts.call('ai_automation.template.suggest', { model, description });
    if (disposed || !isPlaybookTemplate(result.kind)) return;
    browse.state.description = '';
    draft = suggestedDraft(result);
    base = baseDraft(result.kind);
    editing = false;
    source = undefined;
    selected = -1;
    data = undefined;
    message = 'AI suggestion. Check the highlighted choices and set any missing steps yourself. No account or model has been selected.';
  };
  const review = async () => {
    if (!draft) return;
    const fresh = await inventory(opts, draft);
    data = fresh;
    if (disposed) return;
    reviewed = await reviewTemplate(opts, draft, fresh);
  };
  const start = async (earlier: ReviewedTemplate) => {
    if (!draft) return;
    await review();
    if (disposed) return;
    if (JSON.stringify(reviewed) !== JSON.stringify(earlier)) throw new Error('Your choices changed. Check them and review again.');
    let id: string;
    if (source && !source.revision) shelf.local.check(source);
    try { id = await startTemplate(opts.call, earlier,pairedRef(source)); }
    catch (error) { throw new Error('Check Automation before trying again. ' + errorText(error)); }
    if (disposed) return;
    dirty = false;
    browse.state.description = '';
    if (source && !source.revision) try { await shelf.local.remove(source); } catch { /* Never retry a start for a storage error. */ }
    if (!disposed) opts.navigate(flowHref('dishes', id));
  };

  const click = (key: string) => {
    const [what, ...rest] = key.split(':');
    const id = rest.join(':');
    const d = draft;
    const example = { text: value('example'), scenario: value('situation') };
    const prior = reviewed;
    if (what === 'library' && d) { exit(); return; }
    reset();
    if (!d) {
      if (what === 'category') { browse.category(id); return; }
      if (what === 'clear') { browse.clear(); return; }
      if (what === 'refresh-list') { void perform(shelf.refresh,'refresh-list'); return; }
      if (what === 'library' || what === 'describe' || what === 'blank') {
        browse.state.mode = what;
        if (what === 'describe') void perform(loadModels,'mode');
        else paint('mode');
        return;
      }
      if (what === 'suggest') { void perform(suggest,'top'); return; }
      if (what === 'blank-start') {
        const kind = value('job');
        if (isPlaybookTemplate(kind)) open(baseDraft(kind), baseDraft(kind), true);
        return;
      }
      if (what === 'preview' && isPlaybookTemplate(id)) {
        browse.remember(key);
        open(baseDraft(id), baseDraft(id), false);
        return;
      }
      const item = browse.item('open:' + id);
      const row = item?.row;
      if (!row) return;
      if (what === 'delete') {
        const where = row.revision ? 'the paired server for all devices' : 'this browser';
        if (!doc.defaultView?.confirm(`Delete “${item.label}” from ${where}? Live automations are unchanged.`)) return;
        browse.remember(item.key);
        void perform(() => remove(row),'return');
      } else if (what === 'open') {
        browse.remember(key);
        if (row.reusable) {
          const copy = portable(row.draft);
          open(copy,copy,true);
        } else open(row.draft,row.base,true,row);
      }
      return;
    }
    if (shelf.pending) {
      if (what === 'retry') void perform(async () => saved(await shelf.retry()));
      if (what === 'inspect') void perform(async () => { await shelf.refresh(); inspected = true; });
      if (what === 'recover') void perform(async () => {
        const request = shelf.pending!;
        const row = await shelf.local.save(request.draft,request.base,request.reusable);
        shelf.clearPending();
        saved(row);
      });
      return;
    }
    if (what === 'use') { editing = true; dirty = true; void perform(load,'top'); return; }
    if (what === 'refresh') { void perform(load,'top'); return; }
    if (what === 'choose') { choose(id); return; }
    if (what === 'latest') { void perform(latest,'top'); return; }
    if (what === 'save' || what === 'separate' || what === 'transfer' || what === 'keep') {
      const input = what === 'keep' ? {...d,name:value('template-name').trim()} : d;
      void perform(() => save(input,what));
      return;
    }
    if (what === 'changes' || what === 'try' || what === 'template' || what === 'copy') section = what;
    if (what === 'reset') {
      const group = current()?.group;
      if (group === 'follow') selected = followIndex();
      if (group) { draft = resetGroup(d, base, group); dirty = true; }
      if (group === 'check') { void perform(load); return; }
    }
    if (what === 'example') sample = exampleResult(d, example.scenario, example.text.trim());
    if (what === 'review') { void perform(review); return; }
    if (what === 'start' && prior) { void perform(() => start(prior)); return; }
    paint(what === 'close' ? 'top' : undefined);
  };
  host.onclick = event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (busy || !button) return;
    if (button.dataset.step !== undefined) {
      diagram?.select(host, Number(button.dataset.step), true);
      selected = diagram?.selectedIndex() ?? -1;
      return;
    }
    if (button.dataset.template) {
      try { click(button.dataset.template); }
      catch (err) { warning = errorText(err); paint(); }
    }
  };
  const reflectChange = (d: TemplateDraft, group: 'start' | 'follow') => {
    const changed = changedGroup(d, base, group);
    const resetButton = host.querySelector<HTMLButtonElement>('[data-template=reset]');
    if (resetButton) resetButton.hidden = !changed;
    const tag = host.querySelector(`[data-step="${group === 'start' ? 0 : followIndex()}"] .af-node-top small`);
    if (tag) tag.textContent = changed ? 'Changed' : 'Edit';
  };
  host.oninput = event => {
    const field = event.target as HTMLInputElement;
    if (!draft) { browse.input(field); return; }
    if (field.name === 'name' && editing && draft) {
      const state = host.querySelector('[data-save-state]');
      if (state) state.textContent = 'Unsaved changes';
      host.querySelector('[role=status]')?.remove();
      message = '';
      const wasBlank = !draft.name.trim();
      draft = { ...draft, name: field.value };
      dirty = true;
      const title = host.querySelector('h1');
      if (title) title.textContent = draft.name || PLAYBOOK_TEMPLATES[draft.kind];
      reflectChange(draft, 'start');
      if (data && wasBlank !== !draft.name.trim()) {
        const next = missing(draft,data);
        const current = host.querySelector('.pt-next');
        if (current) current.outerHTML = checklist(next,false);
        else if (next.length) host.querySelector('.af-caption')?.insertAdjacentHTML('beforebegin',checklist(next,false));
        host.querySelector('[data-template=review]')?.classList.toggle('af-primary',!next.length);
      }
    }
  };
  const followIndex = () => Number(host.querySelector<HTMLElement>('.af-spine > li:last-child > [data-step]')?.dataset.step ?? -1);
  host.onchange = event => {
    const field = event.target as HTMLInputElement;
    if (!draft) { if (field.name !== 'filter') browse.input(field); return; }
    const key = field.name;
    if (busy || !editing || !draft || !field.closest('[data-group]') || key === 'name') return;
    reset();
    try {
      if (key === 'rank' || key === 'action' || key === 'cell') {
        const pick = cellSelection(host);
        if (!pick) return;
        if (key !== 'cell') {
          host.querySelector<HTMLSelectElement>('[name=cell]')!.value = gridCells(draft.grid)[pick.rank][pick.action - 1]!;
          return;
        }
        draft = { ...draft, grid: gridEdit(draft.grid, 'custom', pick.rank, pick.action, pick.cell) };
      } else draft = editField(draft, key, field.value, field.checked, data);
      dirty = true;
      if (key === 'app') { void perform(load, 'event'); return; }
      if (key.startsWith('alert-') || key === 'target') selected = followIndex();
      // A number field changes on blur. Replacing the clicked button here would swallow its click.
      if (key.startsWith('time-')) {
        reflectChange(draft, 'follow');
        const plan = templatePlan(draft, base, data);
        const follow = plan.steps.find(step => step.group === 'follow')!;
        const labels = host.querySelectorAll('.af-spine > li:last-child .af-fork .af-node strong');
        labels.forEach((label, index) => { label.textContent = follow.paths?.[index]?.title ?? ''; });
        return;
      }
    } catch (err) { warning = errorText(err); }
    paint(key);
  };

  if (opts.mode !== 'describe' && opts.mode !== 'from') void perform(()=>ready,'top');
  if (opts.mode==='preview' && isPlaybookTemplate(opts.key)) {
    // A Chat suggestion opens the same inert preview as the library.
    open(baseDraft(opts.key),baseDraft(opts.key),false);
  }
  if (opts.mode === 'from') void perform(async () => {
    const { dishes } = await opts.dishes();
    const dish = dishes.find(d => d.dish_id === opts.key);
    const { recipes } = await opts.recipes();
    if (!dish?.ai_automation || !recipes.some(r => r.recipe_id === dish.recipe_id && recipeAiAutomationWorks(r.recipe) === 'mail')) {
      throw new Error('Choose an email automation to use as a template.');
    }
    draft = base = fromAutomation(dish.ai_automation);
    editing = true;
    message = 'New draft. Copied the main playbook, grid, voice and matching reminders. Choose accounts, notes and connections again. The original is unchanged.';
    await load();
  });
  else if (opts.mode === 'describe') void perform(loadModels,'top');
  const resize = () => diagram?.resize(host);
  doc.defaultView?.addEventListener('resize',resize);
  return {
    dispose() { disposed = true; host.remove(); doc.defaultView?.removeEventListener('resize',resize); },
    hasInFlightWork: () => busy, hasUnsavedChanges: () => dirty || !!shelf.pending || !!browse.state.description.trim(),
    unsavedChangesPrompt: () => 'Discard your unsaved template changes?',
  };
};
