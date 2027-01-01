import { aiAutomationUsesModel, describeCron, type AutomationHistoryPage } from '@recued/contracts';
import { e, intervalInWords, timerRunsPhrase } from '@recued/ui-shared';
import { dishStartSummary, renderDishStarts } from './dish-starts.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { mountAutomationRehearsalPanel } from './automation-rehearsal-panel.js';
import { caseOptionsForm, offersCaseSteps } from './flow-case-options.js';
import { caseChange, pauseChange, type FlowChange } from './flow-changes.js';
import { emailUnfollowChange, startInWords } from './flow-email-step.js';
import { addForm, aiForm, gridForm, notesForm, promptForm, runSample, sampleForm, startRules } from './flow-forms.js';
import { aiAutomationSettingsHref } from './ai-automation-line.js';
import { flowTimer, parentStop, selectedSchedule, selectedTimer, startLabel } from './flow-starts.js';
import { flowLink } from './flow-diagram.js';
import { templatesHref } from './playbook-template-model.js';
import { settingsLink, type Flow, type FlowCall, type FlowSource, type FlowStep } from './flow-model.js';
import { aiForFlow, editableGrid, type Walk } from './flow-preview.js';

const tool = (key: string, text: string, primary = false) =>
  `<button type="button" data-af-tool="${key}"${primary ? ' class="af-primary"' : ''}>${e(text)}</button>`;

export const flowToolbar = (source: FlowSource, history: boolean, page?: AutomationHistoryPage) => {
  if (history) return page && !page.current.life.closed
    ? tool('case', page.current.life.handed_over ? 'Hand back' : 'Take over', true) : '';
  const timer = selectedTimer(source);
  const timedPause = selectedSchedule(source)?.timed_pause?.pending;
  const parent = parentStop(source);
  const ai = source.target.section === 'dishes' && source.dish?.enabled && source.dish.ai_automation?.switched_over;
  const pause = source.enabled ? 'Pause' : 'Resume';
  return [
    source.recipe || source.prompt ? tool('try', 'Try it', true) : '',
    tool('edit', 'Change a step'),
    aiForFlow(source)?.works === 'mail' && source.dish
      ? flowLink({ href: templatesHref('from',source.dish.dish_id), label: 'Use as template' }) : '',
    source.dish && !source.warnings.length ? tool('add', '+ Add a step') : '',
    parent && source.dish ? flowLink({ ...settingsLink('dishes', source.dish.dish_id), label: 'Review dish' })
      : timedPause ? flowLink({ ...settingsLink('schedules', source.target.id), label: 'Review pause' })
      : timer && (!timer.dish_id || !timer.switch_revision || !flowTimer(source, timer).canToggle)
        ? flowLink({ ...settingsLink('auto-run', source.target.id), label: 'Review timer' })
      : tool('switch', ai ? pause + ' AI' : timer?.auto_disabled ? 'Re-arm' : pause),
  ].join('');
};

export const stepTools = (source: FlowSource, history: boolean, step: FlowStep) => {
  if (history) return step.role === 'decision' ? tool('why', 'Why this decision?') : '';
  const ai = aiForFlow(source);
  if (step.rule) return tool('rule', 'Test or edit this rule');
  if (step.follows) return tool('unfollow', 'Take out of this flow');
  switch (step.role) {
    case 'case-options': return tool('cases', 'Edit case steps');
    case 'permission': return tool('grid', 'Change approval rules');
    case 'notification': case 'instruction': return tool('prompt', 'Edit prompt');
    case 'setup': return tool('edit', 'Fix setup');
    case 'check': return ai && aiAutomationUsesModel(ai.works)
      ? tool('ai', 'Change AI settings') + tool('notes', 'Choose shared notes') : '';
    case 'connections': return source.warnings.length ? '' : tool('add', 'Add a branch');
    default: return '';
  }
};

interface ToolsOptions {
  host: HTMLElement;
  call: FlowCall;
  beginWork: () => () => void;
  refresh(message: string): void;
  highlight(walk: Walk): void;
}
interface OpenFlow {
  source: FlowSource;
  plan: Flow;
  selected?: FlowStep;
  page?: AutomationHistoryPage;
  name?: string;
}

const list = (lines: string[]) => `<ul>${lines.map(line => `<li>${e(line)}</li>`).join('')}</ul>`;
type Rehearsal = ReturnType<typeof mountAutomationRehearsalPanel>;

export const createFlowTools = ({ host, call, beginWork, refresh, highlight }: ToolsOptions) => {
  const doc = host.ownerDocument;
  let dialog: HTMLDialogElement | undefined;
  let rehearsal: Rehearsal | undefined;
  let busy = false;
  let dirty = false;
  let disposed = false;
  let invalidate = false;

  const unsaved = () => dirty || !!rehearsal?.hasUnsavedChanges();
  const inFlight = () => busy || !!rehearsal?.hasInFlightWork();
  const remove = () => {
    rehearsal?.dispose();
    rehearsal = undefined;
    dialog?.close();
    dialog?.remove();
    dialog = undefined;
    dirty = false;
  };
  const close = () => {
    if (inFlight()) return;
    if (unsaved() && !doc.defaultView?.confirm('Discard the unsaved changes?')) return;
    remove();
    if (invalidate && !disposed) refresh('The rule changed. Showing its current settings.');
    invalidate = false;
  };

  const open = (key: string, state: OpenFlow) => {
    if (disposed || dialog || inFlight()) return;
    const { source, plan, selected, page, name } = state;
    const box = doc.createElement('dialog');
    dialog = box;
    box.className = 'af-dialog';
    box.setAttribute('aria-labelledby', 'af-dialog-title');
    box.innerHTML = `<header><div><small>${e(source.name)}</small><h2 id="af-dialog-title" tabindex="-1"></h2></div>
      <button type="button" data-close>Close</button></header>
      <div data-body></div><p role="alert" hidden></p>`;
    host.append(box);
    const content = box.querySelector<HTMLElement>('[data-body]')!;
    const title = box.querySelector<HTMLElement>('h2')!;
    const alert = box.querySelector<HTMLElement>('[role=alert]')!;
    const dismiss = box.querySelector<HTMLButtonElement>('[data-close]')!;
    const current = () => !disposed && dialog === box;
    const show = (heading: string, body: string) => {
      title.textContent = heading;
      content.innerHTML = body;
      alert.hidden = true;
      box.scrollTop = 0;
      title.focus({ preventScroll: true });
    };
    const problem = (err: unknown) => {
      if (!current()) return;
      alert.textContent = err instanceof Error && err.message ? err.message : humanizeRpcError(err);
      alert.hidden = false;
      alert.scrollIntoView({ block: 'nearest' });
    };
    const review = (change: FlowChange) => {
      if (!current()) return;
      const prior = content.firstElementChild;
      const heading = title.textContent;
      const startsReview = change.starts;
      const starts = startsReview ? `<section class="af-starts" tabindex="0" aria-label="Starts to review">${list(change.lines)}<strong>${e(dishStartSummary(startsReview))}</strong>
        ${renderDishStarts(startsReview, {
          cadence: s => s.mode === 'one_shot' ? 'Runs once' : `${describeCron(s.cron_expression)} · ${s.time_zone ?? 'server time'}`,
          trigger: rule => startInWords(source, rule),
          timer: t => source.recipe ? timerRunsPhrase(source.recipe, t.interval_ms, t.config_overlay)
            : `Checks every ${intervalInWords(t.interval_ms)}`,
          waiting: s => s.preapproval?.execution_status === 'held',
        }, startsReview)}</section>` : '';
      show(change.title, `${starts || list(change.lines)}<div class="af-row"><button type="button" data-confirm class="af-primary">${e(change.confirm)}</button>
        <button type="button" data-back>${prior ? 'Back' : 'Cancel'}</button></div>`);
      const back = content.querySelector<HTMLButtonElement>('[data-back]')!;
      const confirm = content.querySelector<HTMLButtonElement>('[data-confirm]')!;
      back.onclick = () => {
        if (!prior) { close(); return; }
        show(heading ?? '', '');
        content.replaceChildren(prior);
      };
      confirm.onclick = async () => {
        if (busy || !current()) return;
        dismiss.disabled = busy = confirm.disabled = back.disabled = true;
        confirm.textContent = 'Saving…';
        const finish = beginWork();
        try {
          const message = await change.apply();
          if (!current()) return;
          invalidate = false;
          remove();
          refresh(message);
        } catch (err) {
          if (current()) {
            if (err && typeof err === 'object' && 'code' in err && err.code === 'aborted') {
              remove();
              return;
            }
            dirty = false;
            if (startsReview && classifyRpcError(err).code === 'conflict') {
              invalidate = true;
              show('The dish or its starts changed', `<p>Review the current rules before switching this dish.</p>
                <button type="button" data-af-tool="switch" class="af-primary">Review changes</button>`);
              return;
            }
            show('Check before trying again', '<p>Refresh the flow to see what was saved before making another change.</p>');
            problem(err);
            invalidate = true;
          }
        } finally {
          busy = dismiss.disabled = false;
          finish();
        }
      };
    };
    const rules = startRules(plan);
    const menu = () => {
      const ai = aiForFlow(source);
      const issues = plan.steps.filter(step => step.role === 'setup');
      const links = issues.flatMap(step => step.links ?? []);
      show('Change a step', `<div class="af-options">
        ${issues.map(step => `<p class="af-warning">${e(step.text)}</p>`).join('')}
        ${rules.map((step, i) => tool('start-' + i, `Test or edit · ${startLabel(step)}`)).join('')}
        ${source.prompt ? tool('prompt', 'Edit prompt and notifications') : ''}
        ${offersCaseSteps(source) ? tool('cases','Edit case steps') : ''}
        ${editableGrid(source) ? tool('grid', 'Change approval rules') : ''}
        ${ai && aiAutomationUsesModel(ai.works) ? tool('ai', 'Change AI settings') + tool('notes', 'Choose shared notes') : ''}
        ${ai ? flowLink({ label: 'All AI settings', href: aiAutomationSettingsHref(source.dish!.dish_id) }) : ''}
        ${links.map(flowLink).join('')}
        ${flowLink(settingsLink(source.target.section, source.target.id))}
        </div>`);
    };
    const start = async (action: string) => {
      if (action === 'edit') { menu(); return; }
      if (action === 'why' && selected) {
        show('Why this decision?', `<h3>${e(selected.title)}</h3><p>${e(selected.text)}</p>
          ${list(selected.facts?.length ? selected.facts : ['No further explanation was recorded.'])}
          <div class="af-links">${(selected.links ?? []).map(flowLink).join('')}</div>`);
        return;
      }
      if (action === 'case' && page) { review(caseChange(call, source, page, name ?? source.name)); return; }
      if (action === 'unfollow' && selected?.follows) { review(emailUnfollowChange(call, source, selected.follows)); return; }
      if (action === 'switch') {
        show('Checking starts…', '');
        try {
          review(await pauseChange(call, source));
        } catch (err) {
          if (!current()) return;
          invalidate = true;
          show('Could not check the starts', '<button type="button" data-af-tool="switch">Retry</button>');
          problem(err);
        }
        return;
      }
      if (action === 'rule' || action.startsWith('start-')) {
        const target = action === 'rule' ? selected?.rule : rules[Number(action.slice(6))]?.rule;
        if (!target) throw new Error('Select a start rule first.');
        show('Test or edit a rule', '<div class="af-rule"></div>');
        box.classList.add('af-wide');
        rehearsal = mountAutomationRehearsalPanel({ host: content.firstElementChild as HTMLElement, target, call,
          beginWork, onActivated: () => { invalidate = true; } });
        return;
      }
      const headings: Record<string, string> = {
        cases: 'Edit case steps', try: 'Try it', add: 'Add a step', grid: 'Change approval rules', prompt: 'Edit prompt', ai: 'Change AI settings', notes: 'Choose shared notes',
      };
      show(headings[action] ?? 'Edit', '<form></form>');
      const form = content.querySelector('form')!;
      form.oninput = () => { if (action !== 'try') dirty = true; };
      const context = { source, plan, form, call, showSample: (walk: Walk) => {
        remove();
        highlight(walk);
      } };
      if (action === 'try') {
        sampleForm(context);
        form.onsubmit = event => { event.preventDefault(); runSample(context); };
        return;
      }
      if (action === 'ai' || action === 'notes' || action === 'add') form.innerHTML = '<p role="status">Reading your choices…</p>';
      const build = action === 'cases' ? caseOptionsForm(context) : action === 'add' ? await addForm(context) : action === 'prompt' ? promptForm(context)
        : action === 'grid' ? gridForm(context) : action === 'notes' ? await notesForm(context) : await aiForm(context);
      form.onsubmit = async event => {
        event.preventDefault();
        if (!current() || form.inert) return;
        alert.hidden = true;
        form.inert = true;
        try { review(await build()); } catch (err) { problem(err); }
        finally { form.inert = false; }
      };
    };
    box.onclick = event => {
      event.stopPropagation();
      const button = (event.target as Element).closest<HTMLButtonElement>('[data-af-tool]');
      if (button?.dataset.afTool) void start(button.dataset.afTool).catch(problem);
    };
    box.oncancel = event => { event.preventDefault(); close(); };
    dismiss.onclick = close;
    box.showModal();
    void start(key).catch(problem);
  };
  return { open, inFlight, unsaved, dispose: () => { disposed = true; remove(); } };
};
