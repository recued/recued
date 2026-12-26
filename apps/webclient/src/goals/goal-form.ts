/** D-419 §5.1, §5.3 — the form that sets a goal by hand, or changes one: what the owner wants, the number that says how
 *  far it is, where that has to get to and by when, the automations that help, and what Recued does on it itself: what
 *  that reads and how much it may work (§5.8, §5.9).
 *
 *  What is typed lives in `state` and the fields; the form is painted again only when a choice changes which fields there
 *  are. ⛔ Names and settings come from the owner's recipes and automations: every value goes through `e()`. */

import {
  AI_AUTOMATION_PLAYBOOK_WORDS, GOAL_QUESTION_MAX, GOAL_QUOTA_DEFAULT, GOAL_TURNS_A_DAY_MAX, GOAL_USE_KINDS, GOAL_USE_WORDS, GOAL_WHY_MAX, GOAL_WORDS_MAX,
  goalAmountText, goalAutomationDraftOf, goalAutomationKey, goalModelStart, goalWorkStart, isPromptScheduleModel, parseGoalDraft, promptModelRecoveryLink,
  type Conn, type Goal, type GoalAutomationChoice, type GoalAutomationDraft, type GoalChoices, type GoalIdea, type GoalConfigValue, type GoalNumber,
  type GoalNumberOption, type GoalNumberSetting, type GoalPackChoice, type GoalQuota, type GoalUseKind, type GoalUses, type PromptScheduleModel, type ServerRpcRegistry,
} from '@recued/contracts';
import { escapeHtml as e } from '@recued/ui-shared';

import { mountScheduleModelInfo, SCHEDULE_MODEL_CHOICES, SCHEDULE_MODEL_LABELS } from '../automation/prompt-schedule-models.js';
import { serializeShellRoute } from '../shell/route.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export const GOAL_FORM_ATTR = 'data-goal-form';
/** On each button of the form: what it does. */
export const GOAL_FORM_ACTION_ATTR = 'data-goal-form-do';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export interface GoalFormState {
  words: string;
  by: 'recipe' | 'owner';
  /** The number chosen from the list ({@link numberKey}); empty until one is. */
  number: string;
  /** Its recipe's settings, as typed. */
  settings: Record<string, string | boolean>;
  question: string;
  answer: 'number' | 'yes_no';
  ask_on: number[];
  way: 'up' | 'down';
  target: string;
  target_on: string;
  automations: GoalAutomationDraft[];
  /** Whether Recued works on it itself. Nothing until the lists are read: a new goal then works where an AI is set up. */
  works?: boolean;
  /** What that reads by itself, once the owner ticked anything. Before, what its number and its automations work with. */
  uses?: GoalUses;
  turns: string;
  past: GoalQuota['past'];
  model: PromptScheduleModel | '';
  /** What the owner's number is today, asked when a running goal's pace starts again from it. */
  value: string;
}

const numberKey = (one: Pick<GoalNumberOption, 'recipe_id' | 'measure'>): string => JSON.stringify([one.recipe_id, one.measure]);
const settingText = (value: GoalConfigValue): string | boolean => (typeof value === 'number' ? String(value) : value);

export const goalFormState = (goal: Goal | undefined): GoalFormState => {
  const number = goal?.number; const work = goal?.work; const quota = work?.quota ?? GOAL_QUOTA_DEFAULT;
  return {
    words: goal?.words ?? '', by: number?.kind ?? 'recipe',
    number: number?.kind === 'recipe' ? numberKey(number) : '',
    settings: number?.kind === 'recipe' ? Object.fromEntries(Object.entries(number.config).map(([key, value]) => [key, settingText(value)])) : {},
    question: number?.kind === 'owner' ? number.question : '', answer: number?.kind === 'owner' ? number.answer : 'number',
    ask_on: number?.kind === 'owner' ? [...number.ask_on] : [1],
    way: goal?.target.way ?? 'up', target: goal === undefined ? '' : String(goal.target.value), target_on: goal?.target_on ?? '',
    automations: (goal?.automations ?? []).map(goalAutomationDraftOf),
    ...(goal !== undefined ? { works: work !== undefined } : {}), ...(work !== undefined ? { uses: work.uses } : {}),
    turns: String(quota.turns), past: quota.past, model: work?.model ?? '', value: '',
  };
};

/** The number chosen, from the list the server gave. A goal keeps one whose recipe is not in the list any more. */
const optionOf = (state: GoalFormState, choices: GoalChoices): GoalNumberOption | undefined =>
  choices.numbers.find((one) => numberKey(one) === state.number);

const typedSettings = (settings: GoalFormState['settings'], known: readonly GoalNumberSetting[] | undefined): Record<string, GoalConfigValue> => {
  const out: Record<string, GoalConfigValue> = {};
  for (const [key, value] of Object.entries(settings)) {
    const type = known?.find((one) => one.key === key)?.type;
    if (typeof value === 'boolean') out[key] = value;
    else if (value.trim() !== '') out[key] = type === 'number' ? Number(value) : value;
  }
  return out;
};

const numberOf = (state: GoalFormState, choices: GoalChoices, was: Goal | undefined): GoalNumber | undefined => {
  if (state.by === 'owner') return { kind: 'owner', question: state.question, answer: state.answer, ask_on: [...state.ask_on].sort((a, b) => a - b) };
  const option = optionOf(state, choices);
  if (option !== undefined) return { kind: 'recipe', recipe_id: option.recipe_id, measure: option.measure, config: typedSettings(state.settings, option.settings) };
  // One whose recipe is gone stays as it was until another is chosen.
  return was?.number.kind === 'recipe' && numberKey(was.number) === state.number ? was.number : undefined;
};

const nameOf = (key: string, choices: GoalChoices): GoalAutomationChoice | undefined => choices.automations.find((one) => goalAutomationKey(one.ref) === key);

/** What it reads by itself, as the owner ticked it or as it starts. */
const usesOf = (state: GoalFormState, choices: GoalChoices): GoalUses => state.uses ?? goalWorkStart(choices, [
  state.by === 'recipe' ? optionOf(state, choices)?.uses : undefined, ...state.automations.map((one) => nameOf(goalAutomationKey(one.ref), choices)?.uses)]).uses;
const workOf = (state: GoalFormState, choices: GoalChoices): unknown => ({
  uses: usesOf(state, choices), quota: { turns: state.turns.trim() === '' ? undefined : Number(state.turns), past: state.past },
  ...(state.model === '' ? {} : { model: state.model }),
});

const asksYesNo = (state: GoalFormState): boolean => state.by === 'owner' && state.answer === 'yes_no';

/** What the form says, for `goals.save` to check: the same checks as here (`parseGoalDraft`). */
export const goalDraftOf = (state: GoalFormState, choices: GoalChoices, was: Goal | undefined): unknown => ({
  words: state.words, number: numberOf(state, choices, was),
  target: asksYesNo(state) ? { value: 1, way: 'up' } : { value: state.target.trim() === '' ? undefined : Number(state.target), way: state.way },
  target_on: state.target_on, automations: state.automations, ...(state.works === true ? { work: workOf(state, choices) } : {}),
});

/** Whether a running goal is about to be measured another way: its pace then starts again from today's number. */
const measuresAnew = (state: GoalFormState, choices: GoalChoices, was: Goal | undefined): boolean => {
  if (was?.state !== 'running') return false;
  const now = parseGoalDraft(goalDraftOf(state, choices, was));
  if ('error' in now) return false;
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  return !same(was.number, now.value.number) || !same(was.target, now.value.target) || was.target_on !== now.value.target_on;
};
const needsValue = (state: GoalFormState, choices: GoalChoices, was: Goal | undefined): boolean =>
  state.by === 'owner' && state.answer === 'number' && measuresAnew(state, choices, was);

const checked = (on: boolean): string => (on ? ' checked' : '');
const chosen = (on: boolean): string => (on ? ' selected' : '');
const hint = (text: string | undefined, id?: string): string =>
  (text === undefined || text === '' ? '' : `<small${id === undefined ? '' : ` id="${id}"`}>${e(text)}</small>`);

const renderSetting = (one: GoalNumberSetting, value: string | boolean | undefined): string => {
  const name = `set:${one.key}`; const required = one.required === true ? ' required' : '';
  if (one.type === 'boolean') {
    return `<label class="goal-tick"><input type="checkbox" name="${e(name)}"${checked(value === true)}> ${e(one.label)}</label>${hint(one.help)}`;
  }
  const typed = typeof value === 'string' ? value : '';
  if (one.options !== undefined) {
    const options = one.options.map((option) => `<option value="${e(option)}"${chosen(option === typed)}>${e(option)}</option>`).join('');
    return `<label class="goal-field">${e(one.label)}<select name="${e(name)}"${required}>${one.required === true && typed !== '' ? '' : '<option value=""></option>'}${options}</select>${hint(one.help)}</label>`;
  }
  const type = one.type === 'number' ? 'type="number" step="any" inputmode="decimal"' : one.type === 'date' ? 'type="date"' : 'type="text"';
  return `<label class="goal-field">${e(one.label)}<input ${type} name="${e(name)}" value="${e(typed)}"${required}>${hint(one.help)}</label>`;
};

const renderNumberChoice = (state: GoalFormState, choices: GoalChoices, was: Goal | undefined, tried: string): string => {
  const option = optionOf(state, choices);
  const gone = option === undefined && was?.number.kind === 'recipe' && numberKey(was.number) === state.number ? was.number : undefined;
  if (choices.numbers.length === 0 && gone === undefined) {
    return '<p class="automation-section-hint">None of your recipes gives a number yet. Answer a question yourself, or install a recipe that gives one, such as Invoice Book.</p>';
  }
  return `<label class="goal-field">Which number<select name="number" required><option value="">Choose a number…</option>
      ${gone === undefined ? '' : `<option value="${e(state.number)}" selected>${e(gone.measure)} (not in your recipes now)</option>`}
      ${choices.numbers.map((one) => `<option value="${e(numberKey(one))}"${chosen(numberKey(one) === state.number)}>${e(one.measure)}, from ${e(one.name)}</option>`).join('')}
    </select></label>
    ${option === undefined ? '' : `${option.settings.map((one) => renderSetting(one, state.settings[one.key])).join('')}
      <div class="goal-try"><button type="button" class="automation-button" ${GOAL_FORM_ACTION_ATTR}="try">See what it is today</button>
        <span role="status">${e(tried)}</span></div>`}`;
};

const renderQuestion = (state: GoalFormState): string => `
  <label class="goal-field">The question<input type="text" name="question" maxlength="${String(GOAL_QUESTION_MAX)}" value="${e(state.question)}" placeholder="How many customers signed so far?" required></label>
  <fieldset class="goal-choice"><legend>You answer with</legend>
    <label class="goal-tick"><input type="radio" name="answer" value="number"${checked(state.answer === 'number')}> A number</label>
    <label class="goal-tick"><input type="radio" name="answer" value="yes_no"${checked(state.answer === 'yes_no')}> Yes, or not yet</label></fieldset>
  <fieldset class="goal-choice"><legend>Recued asks you on</legend>
    ${DAYS.map((day, index) => `<label class="goal-tick"><input type="checkbox" name="day" value="${String(index + 1)}"${checked(state.ask_on.includes(index + 1))}> ${day}</label>`).join('')}</fieldset>`;

const renderChosenAutomation = (one: GoalAutomationDraft, choices: GoalChoices): string => {
  const key = goalAutomationKey(one.ref); const choice = nameOf(key, choices); const name = choice?.name ?? 'An automation that was deleted';
  const kinds = [...new Set([...(choice?.cases ?? []), ...(one.counts.kind === 'cases' ? [one.counts.playbook] : [])])];
  return `<li><div class="goal-chosen-head"><strong>${e(name)}</strong>${choice === undefined || choice.on ? '' : ' <span class="goal-off">Off</span>'}
      <button type="button" class="automation-button" ${GOAL_FORM_ACTION_ATTR}="remove" value="${e(key)}" aria-label="Take out ${e(name)}">Take out</button></div>
    ${kinds.length === 0 ? '' : `<label class="goal-field">What counts<select name="${e(`counts:${key}`)}"><option value="">All of its work</option>
      ${kinds.map((kind) => `<option value="${e(kind)}"${chosen(one.counts.kind === 'cases' && one.counts.playbook === kind)}>Only its ${e(AI_AUTOMATION_PLAYBOOK_WORDS[kind])} cases</option>`).join('')}</select></label>`}
    <label class="goal-field">How it helps (optional)<input type="text" name="${e(`why:${key}`)}" maxlength="${String(GOAL_WHY_MAX)}" value="${e(one.why ?? '')}"></label></li>`;
};

const renderAutomations = (state: GoalFormState, choices: GoalChoices): string => {
  const taken = new Set(state.automations.map((one) => goalAutomationKey(one.ref)));
  const left = choices.automations.filter((one) => !taken.has(goalAutomationKey(one.ref)));
  return `${state.automations.length === 0 ? '' : `<ul class="goal-chosen">${state.automations.map((one) => renderChosenAutomation(one, choices)).join('')}</ul>`}
    ${left.length === 0 ? (choices.automations.length === 0 ? '<p class="automation-section-hint">You have no automations yet. You can add them here once you do.</p>' : '')
      : `<div class="goal-add"><label class="goal-field">Add an automation<select name="add"><option value="">Choose one…</option>
        ${left.map((one) => `<option value="${e(goalAutomationKey(one.ref))}">${e(one.name)}${one.on ? '' : ' (off)'}</option>`).join('')}</select></label>
        <button type="button" class="automation-button" ${GOAL_FORM_ACTION_ATTR}="add">Add it</button></div>`}`;
};

/** The most packs listed before the rest are folded away. */
const PACKS_SHOWN = 6;
const renderReads = (state: GoalFormState, choices: GoalChoices): string => {
  const uses = usesOf(state, choices); const used = new Set(uses.packs);
  /** `not`: why it cannot be ticked yet. `says`: what ticking it means, where its name alone does not say it. */
  const tick = (value: string, name: string, on: boolean, not?: string, says?: string): string => `<label class="goal-tick"><input type="checkbox" name="uses" value="${e(value)}"${checked(on)}${
    not !== undefined && !on ? ' disabled' : ''}> ${e(name)}${not ?? says ? ` <small>${not ?? says ?? ''}</small>` : ''}</label>`;
  const web = tick('web', GOAL_USE_WORDS.web, uses.kinds.includes('web'), choices.web === true ? undefined : `<a href="${e(serializeShellRoute('packs'))}">Add a web search pack first</a>`,
    'One question at a time. The AI that looks it up is given only the question.');
  const pack = (one: GoalPackChoice): string => tick(one.pack, one.name, used.has(one.pack), one.pick_account !== true ? undefined
    : `<a href="#packs/${e(encodeURIComponent(one.pack.slice(one.pack.indexOf('.') + 1)))}">Choose its default account first</a>`);
  const gone = uses.packs.filter((id) => !choices.packs.some((one) => one.pack === id));
  // Those it uses come first, so none is folded away.
  const packs = [...choices.packs.filter((one) => used.has(one.pack)), ...choices.packs.filter((one) => !used.has(one.pack))];
  const shown = Math.max(PACKS_SHOWN, used.size); const rest = packs.slice(shown);
  return `<fieldset class="goal-choice"><legend>It reads these by itself</legend>
    ${GOAL_USE_KINDS.map((kind) => (kind === 'web' ? '' : tick(kind, GOAL_USE_WORDS[kind], uses.kinds.includes(kind)))).join('')}
    ${gone.map((id) => tick(id, 'A pack that is not here any more', true)).join('')}${packs.slice(0, shown).map(pack).join('')}
    ${rest.length === 0 ? '' : `<details data-goal-packs><summary>Your other packs (${String(rest.length)})</summary><div class="goal-choice">${rest.map(pack).join('')}</div></details>`}${web}
    <small>What you leave out, it does not read.</small></fieldset>`;
};
const renderOwnWork = (state: GoalFormState, choices: GoalChoices): string => {
  const works = state.works === true;
  const none = goalModelStart(choices.models) === undefined
    ? `<p class="automation-section-hint">No AI is set up yet, so it can only watch until one is. <a href="${e(promptModelRecoveryLink('unavailable'))}">Set one up</a></p>` : '';
  const models: ReadonlyArray<readonly [string, string]> = [...SCHEDULE_MODEL_CHOICES,
    ...((choices.models?.account_pool.length ?? 0) > 0 || state.model === 'account_pool' ? [['account_pool', SCHEDULE_MODEL_LABELS.account_pool] as const] : [])];
  return `<fieldset><legend>What Recued does on it</legend>
    <div class="goal-choice"><label class="goal-tick"><input type="radio" name="works" value="yes"${checked(works)}> It works on it too</label>
      <label class="goal-tick"><input type="radio" name="works" value="no"${checked(!works)}> It only watches</label></div>
    <p class="automation-section-hint">${works ? 'Between your automations it prepares what helps: a list, a draft, a task for you. It asks you before it sends or changes anything.'
      : 'It reads the number, follows your automations and tells you where it stands, without AI.'}</p>${none}
    ${!works ? '' : `${renderReads(state, choices)}
    <div class="goal-quota"><label class="goal-field">AI turns a day<input type="number" min="1" max="${String(GOAL_TURNS_A_DAY_MAX)}" step="1" inputmode="numeric" name="turns" value="${e(state.turns)}" required>
        <small>Each time it works on the goal is one turn.</small></label>
      <label class="goal-field">When they are used up<select name="past"><option value="ask"${chosen(state.past === 'ask')}>Ask me whether to go on</option>
        <option value="keep_going"${chosen(state.past === 'keep_going')}>Keep going</option></select></label>
      <label class="goal-field">Its AI<select name="model">${models.map(([value, label]) => `<option value="${e(value)}"${chosen(state.model === value)}>${e(label)}</option>`).join('')}</select></label></div>
    <div class="goal-model-info" data-goal-model-info role="status" hidden></div>`}</fieldset>`;
};

export interface GoalFormView {
  readonly was?: Goal;
  readonly choices?: GoalChoices;
  /** Why the lists could not be read. */
  readonly unread?: string;
  readonly suggestionGone?: boolean;
  readonly saving?: boolean;
  readonly error?: string;
  /** What the number is today, or why it could not be read, once the owner asked. */
  readonly tried?: string;
}

export const renderGoalForm = (state: GoalFormState, { was, choices, unread, suggestionGone, saving, error, tried }: GoalFormView): string => {
  const title = was === undefined ? 'Set a goal' : 'Change the goal';
  const heading = `<h2 class="automation-section-title" tabindex="-1" data-goal-heading>${title}</h2>`;
  if (suggestionGone) return `${heading}<p role="status">This suggestion is no longer available.</p>
    <button type="button" class="automation-button" ${GOAL_FORM_ACTION_ATTR}="cancel">Back to Overview</button>`;
  if (choices === undefined) {
    return unread === undefined ? `${heading}<p class="automation-section-hint" role="status">Reading your automations…</p>`
      : `${heading}<p class="goals-problem" role="alert">Your automations could not be read. ${e(unread)}
        <button type="button" class="automation-button" ${GOAL_FORM_ACTION_ATTR}="retry">Try again</button></p>`;
  }
  return `${heading}<form ${GOAL_FORM_ATTR} class="goal-form">
    <label class="goal-field">What do you want to reach?<input type="text" name="words" maxlength="${String(GOAL_WORDS_MAX)}" value="${e(state.words)}" placeholder="Everything customers owe is paid" required></label>
    <fieldset><legend>The number that says how far it is</legend>
      <div class="goal-choice"><label class="goal-tick"><input type="radio" name="by" value="recipe"${checked(state.by === 'recipe')}> One of your recipes reads it</label>
      <label class="goal-tick"><input type="radio" name="by" value="owner"${checked(state.by === 'owner')}> You answer a question</label></div>
      ${state.by === 'recipe' ? renderNumberChoice(state, choices, was, tried ?? '') : renderQuestion(state)}</fieldset>
    <fieldset class="goal-target"><legend>Where it has to get to, and by when</legend>
      ${asksYesNo(state) ? '' : `<label class="goal-field">It has to go<select name="way"><option value="up"${chosen(state.way === 'up')}>up to</option><option value="down"${chosen(state.way === 'down')}>down to</option></select></label>
      <label class="goal-field">This number<input type="number" step="any" inputmode="decimal" name="target" value="${e(state.target)}" required></label>`}
      <label class="goal-field">By the end of<input type="date" name="target_on" value="${e(state.target_on)}" required></label></fieldset>
    <fieldset><legend>The automations that help</legend>${renderAutomations(state, choices)}</fieldset>
    ${renderOwnWork(state, choices)}
    <label class="goal-field" data-goal-value${needsValue(state, choices, was) ? '' : ' hidden'}>What is the number today?<input type="number" step="any" inputmode="decimal" name="value" value="${e(state.value)}">
      <small>You changed how it is measured, so its pace starts again from here.</small></label>
    ${error === undefined ? '' : `<p class="goals-problem" role="alert">${e(error)}</p>`}
    <div class="goal-actions"><button type="submit" class="automation-button automation-button--primary"${saving === true ? ' aria-disabled="true" aria-busy="true"' : ''}>${
      saving === true ? 'Saving…' : was === undefined ? 'Save and look it over' : 'Save changes'}</button>
      <button type="button" class="automation-button" ${GOAL_FORM_ACTION_ATTR}="cancel">Cancel</button></div>
    ${was === undefined ? '<p class="automation-section-hint">Nothing starts yet: you look it over first, and choose which steps ask you.</p>' : ''}
  </form>`;
};

export interface GoalFormMount {
  readonly host: HTMLElement;
  /** Something was typed or chosen and is not saved. */
  hasDraft(): boolean;
  pending(): boolean;
  dispose(): void;
}

const newGoalId = (doc: Document): string =>
  doc.defaultView?.crypto?.randomUUID?.() ?? `goal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
/** The browser's own day, for a number that counts up to no day. */
const localToday = (now: number): string => {
  const at = new Date(now);
  return `${String(at.getFullYear())}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
};

export const mountGoalForm = (doc: Document, options: {
  readonly call: Conn<ServerRpcRegistry>;
  readonly beginWork: () => () => void;
  readonly now: () => number;
  /** The goal being changed; none sets a new one. */
  readonly was?: Goal;
  readonly idea?: GoalIdea['kind'];
  readonly saved: (goal: Goal) => void;
  readonly cancelled: () => void;
}): GoalFormMount => {
  const { call, was } = options;
  const host = doc.createElement('section');
  host.className = 'goal-page';
  const goal_id = was?.goal_id ?? newGoalId(doc);
  const state = goalFormState(was);
  let view: GoalFormView = was === undefined ? {} : { was };
  let dirty = false; let disposed = false; let trying = 0;

  const fieldNamed = (name: string): HTMLElement | undefined =>
    Array.from(host.querySelectorAll<HTMLInputElement>('input, select, textarea')).find((one) => one.name === name);
  /** Focus goes back to the field or the button it was on, or to `next`. */
  const paint = (next?: string): void => {
    const active = host.contains(doc.activeElement) ? doc.activeElement as HTMLInputElement : null;
    const name = next ?? active?.getAttribute('name');
    const pressed = active?.getAttribute(GOAL_FORM_ACTION_ATTR);
    const packsOpen = host.querySelector<HTMLDetailsElement>('[data-goal-packs]')?.open === true;
    host.innerHTML = renderGoalForm(state, view);
    const packs = host.querySelector<HTMLDetailsElement>('[data-goal-packs]'); if (packs !== null) packs.open = packsOpen;
    const model = host.querySelector<HTMLSelectElement>('select[name="model"]'); const info = host.querySelector<HTMLElement>('[data-goal-model-info]');
    if (model !== null && info !== null) mountScheduleModelInfo(model, info, undefined, 'It cannot work until one is available.')(view.choices?.models);
    if (active === null && next === undefined) return;
    const same = name ? (active?.type === 'radio' || active?.type === 'checkbox')
      ? Array.from(host.querySelectorAll<HTMLInputElement>('input')).find((one) => one.name === name && one.value === active.value) : fieldNamed(name) : undefined;
    (same ?? (pressed ? host.querySelector<HTMLElement>(`[${GOAL_FORM_ACTION_ATTR}="${pressed}"]`) : null)
      ?? host.querySelector<HTMLElement>('[data-goal-heading]'))?.focus({ preventScroll: true });
  };
  const set = (change: Partial<GoalFormView>, next?: string): void => { view = { ...view, ...change }; paint(next); };
  const without = (...keys: (keyof GoalFormView)[]): void => { view = Object.fromEntries(Object.entries(view).filter(([key]) => !keys.includes(key as keyof GoalFormView))); };

  const load = async (): Promise<void> => {
    without('unread'); paint();
    try {
      const [choices, opportunities] = await Promise.all([
        call('goals.choices', {}),
        options.idea ? call('goals.opportunities', { view: 'automation' }) : undefined,
      ]);
      if (disposed) return;
      if (options.idea) {
        // Opening an old link must not put a stale count or a different measure in the form.
        const idea = opportunities?.ideas.find(one => one.kind === options.idea);
        if (!idea || !choices.numbers.some(one => numberKey(one) === numberKey(idea.number))) {
          set({ suggestionGone: true }); return;
        }
        state.words = idea.words;
        state.number = numberKey(idea.number);
        state.settings = Object.fromEntries(Object.entries(idea.number.config).map(([key, value]) => [key, settingText(value)]));
        state.way = idea.target.way;
        state.target = String(idea.target.value);
        state.target_on = idea.target_on;
      }
      // With no recipe that gives a number, the question is the one way there is.
      if (was === undefined && choices.numbers.length === 0) state.by = 'owner';
      if (was === undefined) {
        const start = goalModelStart(choices.models);
        state.works = options.idea === undefined && start !== undefined; state.model = start?.use ?? '';
      }
      set({ choices });
      if (!dirty && doc.activeElement === host.querySelector('[data-goal-heading]')) fieldNamed('words')?.focus({ preventScroll: true });
    } catch (error) { if (!disposed) set({ unread: humanizeRpcError(error) }); }
  };

  const tryNumber = async (): Promise<void> => {
    const choices = view.choices; const option = choices === undefined ? undefined : optionOf(state, choices);
    if (choices === undefined || option === undefined) return;
    if (option.takes_date && state.target_on === '') { set({ tried: 'Choose the day first: this number counts up to it.' }, 'target_on'); return; }
    const turn = ++trying;
    set({ tried: 'Reading it…' });
    let tried: string;
    try {
      const { reading } = await call('goals.try_number', { number: numberOf(state, choices, was)!, target_on: state.target_on || localToday(options.now()) });
      tried = reading.state === 'read' ? `It is ${goalAmountText(reading.value, reading.unit)} today.${reading.not_counted === undefined ? '' : ` ${reading.not_counted}`}`
        : `It could not be read. ${reading.why}`;
    } catch (error) { tried = humanizeRpcError(error); }
    if (!disposed && turn === trying) set({ tried });
  };

  const save = async (): Promise<void> => {
    const choices = view.choices;
    if (choices === undefined || view.saving === true) return;
    without('error');
    const draft = parseGoalDraft(goalDraftOf(state, choices, was));
    if ('error' in draft) { set({ error: draft.error }); return; }
    const value = needsValue(state, choices, was) && state.value.trim() !== '' ? Number(state.value) : undefined;
    set({ saving: true });
    const done = options.beginWork();
    try {
      const { goal } = await call('goals.save', { goal_id, revision: was?.revision ?? null, draft: draft.value, ...(value !== undefined ? { value } : {}) }, { replay: false });
      dirty = false;
      if (!disposed) options.saved(goal);
    } catch (error) {
      if (!disposed) set({ saving: false, error: humanizeRpcError(error) });
    } finally { done(); }
  };

  const add = (): void => {
    const key = (fieldNamed('add') as HTMLSelectElement | undefined)?.value;
    const choice = key === undefined || view.choices === undefined ? undefined : nameOf(key, view.choices);
    if (choice === undefined) { fieldNamed('add')?.focus(); return; }
    state.automations = [...state.automations, { ref: choice.ref, counts: { kind: 'all' } }];
    dirty = true; paint(`why:${key!}`);
  };

  /** Keep what was typed or chosen. True when it changes which fields there are. */
  const take = (field: HTMLInputElement | HTMLSelectElement): boolean => {
    const { name, value } = field; const on = (field as HTMLInputElement).checked;
    const [kind, key] = [name.slice(0, name.indexOf(':') + 1), name.slice(name.indexOf(':') + 1)];
    if (kind === 'set:') { state.settings = { ...state.settings, [key]: field.type === 'checkbox' ? on : value }; return false; }
    if (kind === 'why:' || kind === 'counts:') {
      state.automations = state.automations.map((one) => (goalAutomationKey(one.ref) !== key ? one
        : kind === 'why:' ? { ref: one.ref, counts: one.counts, ...(value.trim() === '' ? {} : { why: value }) }
          : { ...one, counts: value === '' ? { kind: 'all' } : { kind: 'cases', playbook: value as keyof typeof AI_AUTOMATION_PLAYBOOK_WORDS } }));
      return false;
    }
    switch (name) {
      case 'words': case 'question': case 'target': case 'target_on': case 'value': state[name] = value; return false;
      case 'way': state.way = value === 'down' ? 'down' : 'up'; return false;
      case 'day': state.ask_on = [...state.ask_on.filter((day) => day !== Number(value)), ...(on ? [Number(value)] : [])]; return false;
      case 'turns': state.turns = value; return false;
      case 'past': state.past = value === 'keep_going' ? 'keep_going' : 'ask'; return false;
      case 'model': state.model = isPromptScheduleModel(value) ? value : ''; return false;
      case 'works': state.works = value === 'yes'; return true;
      case 'uses': {
        if (view.choices === undefined) return false;
        const { kinds, packs } = usesOf(state, view.choices);
        const without_ = <T extends string>(list: readonly T[]): T[] => list.filter((one) => one !== value);
        state.uses = (GOAL_USE_KINDS as readonly string[]).includes(value) ? { kinds: [...without_(kinds), ...(on ? [value as GoalUseKind] : [])], packs }
          : { kinds, packs: [...without_(packs), ...(on ? [value] : [])] };
        return false;
      }
      case 'by': state.by = value === 'owner' ? 'owner' : 'recipe'; return true;
      case 'answer': state.answer = value === 'yes_no' ? 'yes_no' : 'number'; return true;
      case 'number': {
        state.number = value;
        const option = view.choices === undefined ? undefined : optionOf(state, view.choices);
        state.settings = Object.fromEntries((option?.settings ?? []).flatMap((one) => (one.default === undefined ? [] : [[one.key, settingText(one.default)]])));
        without('tried'); trying += 1;
        return true;
      }
      default: return false;
    }
  };

  // A choice is told by `input` and then by `change`: it is taken on the first, and what is typed as it is typed.
  host.addEventListener('input', (event) => {
    const field = event.target as HTMLInputElement | HTMLSelectElement;
    if (!field.name || field.name === 'add') return;
    dirty = true;
    if (take(field)) { paint(); return; }
    const today = host.querySelector<HTMLElement>('[data-goal-value]');
    if (today !== null && view.choices !== undefined) today.hidden = !needsValue(state, view.choices, was);
  });
  host.addEventListener('submit', (event) => { event.preventDefault(); void save(); });
  host.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest?.<HTMLButtonElement>(`[${GOAL_FORM_ACTION_ATTR}]`);
    switch (button?.getAttribute(GOAL_FORM_ACTION_ATTR)) {
      case 'try': void tryNumber(); break;
      case 'add': add(); break;
      case 'remove': state.automations = state.automations.filter((one) => goalAutomationKey(one.ref) !== button!.value); dirty = true; paint('add'); break;
      case 'retry': void load(); break;
      case 'cancel': dirty = false; options.cancelled(); break;
      default: break;
    }
  });
  void load();

  return {
    host, hasDraft: () => dirty, pending: () => view.saving === true,
    dispose: () => { disposed = true; host.remove(); },
  };
};
