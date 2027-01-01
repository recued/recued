import {
  CASE_STEP_LABELS, isCaseMilestone, AI_AUTOMATION_GRID_CELL_WORDS, GRID_CELLS, GRID_PRESET_NAMES, aiAutomationAiLine, aiAutomationAutoOn,
  aiAutomationGridLoosened, aiAutomationCellAllows, aiAutomationKnowsLoosened, AI_AUTOMATION_KNOWLEDGE_MAX,
  aiAutomationUsesModel, gridPresetWords, gridCells, isIncidentRank, isActionRank, type AiAutomationPresetCounts,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { startLabel } from './flow-starts.js';
import { caseStarts } from './flow-case-options.js';
import { aiAutomationModelChoices } from './ai-automation-line.js';
import { branchChange, noticeChange, updatePrompt, writeAI, type FlowChange } from './flow-changes.js';
import { aiForFlow, comparison, editableGrid, gridDiff, gridEdit, gridFields, option, tryFlow, type Walk } from './flow-preview.js';
import { emailBranchChange, emailFields, emailKindNote, emailStart, emailValueField, emailWhenField, offersEmailStep } from './flow-email-step.js';
import { readMailKinds, type Flow, type FlowCall, type FlowSource, type MailKinds } from './flow-model.js';

export interface FormContext {
  source: FlowSource;
  plan: Flow;
  call: FlowCall;
  form: HTMLFormElement;
  showSample(walk: Walk): void;
}

export const valueOf = (form: HTMLFormElement, field: string) => String(new FormData(form).get(field) ?? '');
const submit = (title = 'Review changes') => `<button type="submit" class="af-primary">${e(title)}</button>`;
const select = (label: string, name: string, options: string) =>
  `<label>${e(label)}<select name="${name}" required>${options}</select></label>`;

export const startRules = (plan: Flow) => {
  const first = plan.steps[0];
  return (first?.rule ? [first] : first?.paths ?? []).filter(row => !!row.rule);
};

const samples: Array<[RegExp, string]> = [
  [/\b(interview|application|candidate)\b/i, 'Help a candidate'],
  [/\b(rent|leak|repair)\b/i, 'Tenant requests'],
  [/\b(quote|price|cost|discount)\b/i, 'Prepare a quote'],
  [/\b(book|time|meeting|appointment|available)\b/i, 'Offer times'],
  [/\b(invoice|unpaid)\b/i, 'Invoice reminders'],
];

export const sampleForm = ({ source, plan, form }: FormContext) => {
  const ai = aiForFlow(source);
  const grid = editableGrid(source);
  const jobs = plan.steps.find(step => step.role === 'job')?.paths;
  const starts = plan.steps[0]?.role === 'start' ? plan.steps[0].paths : undefined;
  const mail = ai?.works === 'mail';
  form.innerHTML = `<p>Try a made-up situation. This stays on this page. Nothing runs, saves or sends.</p>
    ${starts ? `<fieldset class="af-start-options"><legend>Starting rule</legend>
      ${starts.map((step, i) => `<label class="af-choice">
        <input type="radio" name="start" value="${i}"${i === 0 ? ' checked' : ''}>
        <span>${e(startLabel(step))}</span>
      </label>`).join('')}</fieldset>` : ''}
    ${mail ? '<label>Sample message<textarea name="message" maxlength="2000" rows="3">What time do you open on Saturday?</textarea></label>' : ''}
    ${jobs?.length ? select('Example path', 'job', jobs.map((step, i) => option(i, step.title)).join('')) : ''}
    ${mail ? `<p>${jobs?.length ? 'Keywords suggest a path. You can change it. ' : ''}You choose the action and importance. This example does not send the text to AI.</p>` : ''}
    ${grid ? gridFields() + (mail ? '<label class="af-choice"><input type="checkbox" name="reply" checked> Assume this reply goes to someone the case allows</label>' : '')
      + '<p>The example uses your grid and Auto setting. Live limits, special approvals and learned permissions may change the result.</p>' : ''}
    ${!ai && !source.prompt ? select('Assume the recipe', 'result', option('completed','Succeeds') + option('failed','Fails or is refused')) : ''}
    ${submit('Show example path')}`;
  const job = form.querySelector<HTMLSelectElement>('[name=job]');
  const message = form.querySelector<HTMLTextAreaElement>('[name=message]');
  if (job && message && jobs) message.oninput = () => {
    const match = samples.find(([words, title]) => words.test(message.value) && jobs.some(row => row.title === title));
    job.selectedIndex = Math.max(0, jobs.findIndex(row => row.title === (match?.[1] ?? 'Answer a question')));
  };
};

export const runSample = ({ source, plan, form, showSample }: FormContext) => {
  const read = (key: string) => valueOf(form, key);
  const walk = tryFlow(source, plan, { start: Number(read('start')), job: Number(read('job')),
    rank: read('rank'), action: Number(read('action')), reply: !!read('reply'), result: read('result') });
  const message = read('message').trim();
  if (message) walk.reason.unshift(`Sample message · ${message}`);
  showSample(walk);
};

export const gridForm = ({ source, form, call }: FormContext) => {
  const settings = editableGrid(source)!;
  const before = settings.grid;
  const counts = call('ai_automation.rehearsal.presets', { automation_id: source.dish!.dish_id }).catch(() => undefined);
  form.innerHTML = `<p>Currently ${e(gridPresetWords(before.preset))}. ${aiAutomationAutoOn(settings)
    ? 'Auto is on. A less restrictive rule can allow future actions without asking.' : 'Auto is off. Editing a rule leaves Auto off.'}</p>
    ${select('What to change', 'grid', option('custom', 'One rule') + GRID_PRESET_NAMES.map(item => option(item, gridPresetWords(item) + ' preset')).join(''))}
    <div data-cells>${gridFields()}
    ${select('Permission', 'cell', GRID_CELLS.map(item => option(item, AI_AUTOMATION_GRID_CELL_WORDS[item])).join(''))}</div>
    <p>One rule affects all matching cases. A preset replaces the entire grid. Stricter checks still apply.</p>
    ${submit()}`;
  const choose = () => {
    const rank = valueOf(form, 'rank');
    const action = Number(valueOf(form, 'action'));
    form.querySelector<HTMLElement>('[data-cells]')!.hidden = valueOf(form, 'grid') !== 'custom';
    if (isIncidentRank(rank) && isActionRank(action)) {
      form.querySelector<HTMLSelectElement>('[name=cell]')!.value = gridCells(before)[rank][action - 1]!;
    }
  };
  choose();
  form.onchange = event => { if ((event.target as HTMLSelectElement).name !== 'cell') choose(); };
  return async (): Promise<FlowChange> => {
    const next = gridEdit(before, valueOf(form, 'grid'), valueOf(form, 'rank'), Number(valueOf(form, 'action')), valueOf(form, 'cell'));
    const lines = gridDiff(before, next);
    if (!lines.length && (before.preset === next.preset || next.preset === 'custom')) throw new Error('Choose a different rule first.');
    const results: AiAutomationPresetCounts | undefined = await counts;
    const permissions = aiAutomationGridLoosened(before, next).map(change => aiAutomationCellAllows(change));
    return { title: 'Change approval rules?', confirm: 'Save approval rules', lines: [
      `${gridPresetWords(before.preset)} → ${gridPresetWords(next.preset)}. Applies across this automation.`,
      ...lines, ...permissions, comparison(results, before, next), aiAutomationAutoOn(settings)
        ? 'Auto stays on. Future actions may proceed without asking.' : 'Auto stays off. Actions still need your approval.',
    ], apply: () => writeAI(call, source, { grid: next }) };
  };
};

export const promptForm = ({ source, form, call }: FormContext) => {
  const row = source.prompt!;
  form.innerHTML = `<label>Instructions<textarea name="prompt" rows="5" required>${e(row.prompt)}</textarea></label>
    ${row.notify_on_done !== undefined ? `<label class="af-choice"><input type="checkbox" name="notify"${row.notify_on_done ? ' checked' : ''}> Notify me when it finishes</label>` : ''}
    <p>Future prompts in this conversation will use the new instructions.</p>${submit()}`;
  return (): FlowChange => {
    const prompt = valueOf(form, 'prompt').trim();
    const notify = !!valueOf(form, 'notify');
    const changed = row.notify_on_done !== undefined && row.notify_on_done !== notify;
    if (!prompt || (prompt === row.prompt && !changed)) throw new Error('Enter new instructions or change the notification setting.');
    return { title: 'Update this prompt?', confirm: 'Save prompt', lines: [
      ...(prompt !== row.prompt ? [`Before — ${row.prompt}`, `After — ${prompt}`] : []),
      ...(changed ? [notify ? 'Send results to your notification channels.' : 'Keep results in Chat.'] : []),
      'This leaves the schedule unchanged.'],
      apply: () => updatePrompt(call, source, { prompt, ...(changed ? { notify_on_done: notify } : {}) }) };
  };
};

export const aiForm = async ({ source, form, call }: FormContext) => {
  const ai = aiForFlow(source)!;
  const { settings } = ai;
  const list = aiAutomationUsesModel(ai.works)
    ? aiAutomationModelChoices((await call('server.getLLMConfig', undefined)).config) : [];
  const mail = ai.works === 'mail';
  const line = aiAutomationAiLine(settings) ?? '';
  form.innerHTML = `${list.length ? select('Where the AI runs', 'model', option('', 'Choose a model') + list.map(item =>
    option(item.id, item.label, item.id === settings.model_source_id)).join('')) : '<p>Connect an AI model in Settings to choose it here.</p>'}
    ${mail ? `<label>AI disclosure on replies<textarea name="line" rows="2" maxlength="200">${e(line)}</textarea></label>
    <p>Leave this empty to remove the disclosure. Your shared notes and the rest of the reply stay unchanged.</p>` : ''}
    <p>Changing the model changes where future case information is processed.</p>
    ${list.length || mail ? submit() : ''}`;
  return (): FlowChange => {
    const model = list.find(item => item.id === valueOf(form, 'model'));
    const text = valueOf(form, 'line').trim();
    const changeModel = model && model.id !== settings.model_source_id;
    const changeLine = mail && text !== line;
    if (!changeModel && !changeLine) throw new Error('Choose a change first.');
    return { title: 'Update AI settings?', confirm: 'Save AI settings', lines: [
      ...(model && changeModel ? [`Future messages will be processed by ${model.label}.`] : []),
      ...(changeLine ? [`Current disclosure — ${line || 'Off'}`, `New disclosure — ${text || 'Off'}`] : []),
    ], apply: () => writeAI(call, source, {
      ...(model && changeModel ? { model_source_id: model.id } : {}),
      ...(changeLine ? { voice: { speaks_for: 'business', ...settings.voice, ai_line: text } } : {}),
    }) };
  };
};

export const notesForm = async ({ source, form, call }: FormContext) => {
  const { settings, works } = aiForFlow(source)!;
  const automation_id = source.dish!.dish_id;
  const knowledge = await call('ai_automation.knowledge.read', { automation_id });
  const before = settings.knowledge?.memory_ids ?? [];
  const known = [...knowledge.notes, ...knowledge.others];
  const titles = new Map(known.map(note => [note.memory_id, note.title]));
  const note = (id: string) => titles.get(id) || `Unavailable note · ${id.slice(-6)}`;
  const ids = [...new Set([...before, ...knowledge.others.map(item => item.memory_id)])];
  const isPublic = works === 'comments' || works === 'discord';
  form.innerHTML = `<p>${isPublic ? 'Selected notes can be quoted in public replies.' : 'Recued may quote a selected note to anyone who writes.'} Leave private information out.</p>
    <div class="af-notes">${ids.map((id, i) => `<label class="af-choice"><input type="checkbox" name="note" value="${i}"${before.includes(id) ? ' checked' : ''}>${e(note(id))}</label>`).join('')}</div>
    ${ids.length ? submit() : '<p>No notes are available yet. Create one in Memory first.</p>'}`;
  return (): FlowChange => {
    const chosen = new Set(new FormData(form).getAll('note').map(Number));
    const next = ids.filter((_, i) => chosen.has(i));
    if (next.length > AI_AUTOMATION_KNOWLEDGE_MAX) throw new Error(`Choose up to ${AI_AUTOMATION_KNOWLEDGE_MAX} notes.`);
    const removed = before.filter(id => !next.includes(id));
    const added = next.filter(id => !before.includes(id));
    if (!added.length && !removed.length) throw new Error('Choose a change first.');
    const warnings = aiAutomationKnowsLoosened({ notes: before, lookups: [] }, { notes: next, lookups: [] },
      { note, lookup: id => id, publicReplies: works === 'comments' });
    return {
      title: 'Change shared notes?', confirm: 'Save shared notes', lines: [
        ...removed.map(id => `Stop sharing “${note(id)}”.`), ...warnings,
        ...(added.length && works === 'discord' ? ['These replies are public on Discord.'] : []),
        'This applies to the whole automation. Removing access leaves the original note in Memory.',
      ],
      apply: async () => {
        if (added.length) {
          const latest = await call('ai_automation.knowledge.read', { automation_id });
          if (added.some(id => !latest.others.some(row => row.memory_id === id && row.title === titles.get(id)))) {
            throw new Error('The available notes changed. Check their titles before sharing.');
          }
        }
        return writeAI(call, source, { knowledge: { ...settings.knowledge, memory_ids: next,
          ...(!before.length && { reviewed_at: Date.now() }) } });
      },
    };
  };
};

export const addForm = async ({ source, form, call }: FormContext) => {
  const next = source.dishes.filter(row => row.enabled && row.recipe_id !== source.recipeId && !row.ai_automation?.inbox);
  const events = caseStarts(source);
  const byEmail = offersEmailStep(source);
  const kinds = byEmail ? await readMailKinds(call).catch(() => undefined) : undefined;
  form.innerHTML = `<p>Choose what happens next. A case can stay open after the recipe finishes.</p>
    ${select('When', 'outcome', option('completed', 'The recipe succeeds') + option('failed', 'The recipe fails or is refused')
      + (kinds ? option('email', 'An email is read') : ''))}
    ${byEmail && !kinds ? '<p>Your kinds of email could not be read, so a start by email is missing here. Close this window to try again.</p>' : ''}
    ${kinds ? `<div data-email>${emailFields(kinds, source.dish?.dish_id)}</div>` : ''}
    ${select('Next step', 'type', (next.length ? option('link', 'Start another automation') : '')
      + option('notice', 'Notify me in Recued') + option('reminder', 'Remind me later'))}
    <div data-destination>
    ${events.length ? `<div data-event>${select('Start from','event',option('result', 'The recipe result above') +
      events.map(on => option(on, CASE_STEP_LABELS[on])).join(''))}
      <p>Case events wait for the actual event. Set reminder times in Edit case steps.</p></div>` : ''}
    ${select('Automation', 'target', option('', 'Choose an automation') + next.map(item =>
      option(item.dish_id, `${item.name || item.recipe_id} · ${item.recipe_id} · ${item.dish_id.slice(-6)}`)).join(''))}
    <p data-receives></p></div>
    <div data-notice><label>Message<textarea name="text" rows="3" required maxlength="500"></textarea></label>
    <label>Delay in minutes<input name="minutes" type="number" min="1" max="43200" required value="30"></label></div>
    ${submit('Review new step')}`;
  const email = () => valueOf(form, 'outcome') === 'email' ? kinds : undefined;
  /** The kind decides what can be compared, and the value how it is given. */
  const chooseEmail = (field: string, chosen: MailKinds) => {
    const put = (selector: string, html: string) => {
      const node = form.querySelector<HTMLElement>(selector)!;
      node.innerHTML = html;
      node.hidden = !html;
    };
    const kind = valueOf(form, 'kind');
    if (field === 'kind') {
      put('[data-kind-note]', e(emailKindNote(chosen, kind)));
      put('[data-kind-when]', emailWhenField(chosen, kind));
    }
    if (field === 'kind' || field === 'variable') put('[data-kind-value]', emailValueField(chosen, kind, valueOf(form, 'variable')));
  };
  const update = (event?: Event) => {
    const chosen = email();
    if (event && chosen) chooseEmail((event.target as HTMLInputElement).name, chosen);
    const type = valueOf(form, 'type');
    const show = (selector: string, active: boolean) => {
      const node = form.querySelector<HTMLElement>(selector);
      if (!node) return;
      node.hidden = !active;
      node.querySelectorAll<HTMLInputElement>('input, select, textarea').forEach(control => { control.disabled = !active; });
    };
    show('[data-email]', !!chosen);
    show('[data-destination]', type === 'link');
    show('[data-event]', type === 'link' && !chosen);
    show('[data-notice]', type !== 'link');
    show('[data-notice] label:last-child', type === 'reminder');
    show('label:has([name=outcome])', !isCaseMilestone(valueOf(form,'event')));
    form.querySelector('[data-receives]')!.textContent = `The next automation receives ${chosen ? 'what was read from the email'
      : events.length ? 'the result and run ID or the event and case ID' : 'the result and run ID'}. It uses its own settings and permissions.`;
  };
  form.onchange = update;
  update();
  return (): FlowChange => {
    const type = valueOf(form, 'type');
    const outcome = valueOf(form, 'outcome') === 'failed' ? 'failed' : 'completed';
    const chosen = email();
    const start = chosen && emailStart(chosen, valueOf(form, 'kind'), valueOf(form, 'variable'), valueOf(form, 'value'));
    if (type !== 'link') return noticeChange(call, source, start ?? outcome, valueOf(form, 'text').trim(),
      type === 'reminder' ? Number(valueOf(form, 'minutes')) : 0);
    const selected = next.find(item => item.dish_id === valueOf(form, 'target'));
    if (!selected) throw new Error('Choose an automation to start.');
    if (start) return emailBranchChange(call, source, selected, start);
    const on = valueOf(form,'event');
    return branchChange(call, source, selected, isCaseMilestone(on) && events.includes(on) ? { milestone:on } : outcome);
  };
};
