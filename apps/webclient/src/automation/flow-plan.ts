import {
  matchesTriggerDispatchFilter, recipeAiAutomationWorks,
  type EventTrigger, type RecipeDefinition, type RecipeStep,
} from '@recued/contracts';
import { eventPath, matchesPattern } from '@recued/warehouse-events';
import { serializeChatSessionAddress, serializeShellRoute } from '../shell/route.js';
import { aiPlan } from './flow-ai-plan.js';
import { sentence, startInWords } from './flow-email-step.js';
import { flowHref, settingsLink, when, words, type Flow, type FlowLink, type FlowSource, type FlowStep } from './flow-model.js';
import { promptSearchTimingText } from './prompt-search-timing.js';
import { belongsToFlow, startStep } from './flow-starts.js';

type Step = RecipeStep | RecipeDefinition['prefetch_steps'][number];

/** D-432 — on the step it is about, what another automation does with the same thing. What starts the automation, and
 *  a step this page does not show, are said on the start. */
const placeConflicts = (source: FlowSource, steps: FlowStep[], ai: boolean): void => {
  const shown = new Map<string, FlowStep>();
  const see = (step: FlowStep): void => { if (step.key) shown.set(step.key.slice(step.key.indexOf('/') + 1), step); step.paths?.forEach(see); };
  steps.forEach(see);
  for (const conflict of source.conflicts ?? []) {
    // Its Related automations name those already.
    if (ai && conflict.kind === 'goes_first') continue;
    const step = (conflict.step_id !== undefined ? shown.get(conflict.step_id) : undefined) ?? steps[0]!;
    (step.meets ??= []).push({ text: conflict.text,
      links: conflict.others.map(({ dish_id, name }) => ({ label: `View “${name}”`, href: flowHref('dishes', dish_id) })) });
  }
};

const condition = (raw: unknown): string => {
  if (typeof raw === 'string') return raw;
  if (!raw || typeof raw !== 'object') return 'its condition matches';
  const { field, operator, value } = raw as Record<string, unknown>;
  const operators: Record<string, string> = { equal: 'is', not_equal: 'is not', greater: 'is greater than',
    greater_or_equal: 'is at least', less: 'is less than', less_or_equal: 'is at most', not_contains: 'does not contain' };
  const op = typeof operator === 'string' ? Object.hasOwn(operators, operator) ? operators[operator] : operator.replaceAll('_', ' ') : '';
  return [typeof field === 'string' ? words(field) : '', op, value === true ? 'yes' : value === false ? 'no' : JSON.stringify(value)]
    .filter(Boolean).join(' ');
};

/** Project only the action and control flow. Never put step arguments or a config snapshot on the page. */
const recipeStep = (step: Step, phase: string, links: FlowLink[]): FlowStep => {
  const action = 'op' in step ? step.op : 'ingredient' in step ? step.ingredient : 'transform' in step ? step.transform : undefined;
  const operation = typeof action === 'string' ? action : undefined;
  const paths: FlowStep[] = [];
  const add = (title: string, raw: unknown) => {
    if (raw !== undefined) paths.push({ title, text: condition(raw), tone: 'stop', links });
  };
  add('Skip this step if', step.skip_when);
  add('Fail the run if', step.fail_on);
  if ('stop_when' in step) add('Finish early if', step.stop_when);
  if ('guard' in step) add('Check before continuing', step.guard);
  if ('on_timeout' in step && step.on_timeout) paths.push({ title: 'On timeout', text: words(String(step.on_timeout)), links });
  const loop = 'foreach' in step && typeof step.foreach === 'string' ? `For each item in ${step.foreach}` : undefined;
  const parts = operation?.split('.') ?? [];
  const resource = parts.at(-2);
  const verb = parts.at(-1);
  const description = verb && resource && ['get', 'list', 'create', 'update', 'delete', 'find', 'search', 'send'].includes(verb)
    ? `${words(verb)} ${resource.replaceAll('_', ' ')} · ${words(parts.slice(0, -2).join(' '))}`.replace(/ · $/, '')
    : operation ? words(operation) : 'Check the rule';
  return { key: phase + '/' + step.id, title: words(step.id), text: description, tag: phase, links,
    facts: [`Step · ${step.id}`, ...(operation ? [`Operation · ${operation}`] : []), ...(loop ? [loop] : []),
      ...('optional' in step && step.optional ? ['Optional step'] : []), ...('hand_off' in step && step.hand_off ? ['Can hand off to you.'] : [])],
    ...(paths.length ? { paths } : {}) };
};

const recipeSteps = (source: FlowSource, recipe: RecipeDefinition, links: FlowLink[]): FlowStep[] => {
  const checks = recipe.trigger_steps ?? [];
  const timer = source.timers.some(t => belongsToFlow(source, 'auto-run', t.dish_id ?? t.recipe_id, t.dish_id));
  const gate: FlowStep[] = !timer || !checks.length ? [] : [{
    title: 'Check whether the timer should run', text: 'Every check must pass. Otherwise this tick stops before a run starts.',
    facts: checks.map(check => words(check.id)), paths: checks.map(step => recipeStep(step, 'Timer check', links)), links,
  }];
  return [...gate, ...(recipe.prefetch_steps ?? []).map(step => recipeStep(step, 'Read first', links)),
    ...(recipe.steps ?? []).map(step => recipeStep(step, 'Recipe', links))];
};

/** Traverse actual outcome subscriptions. Carry the origin rule like the dispatcher, and bound cycles and fan-out.
 *  Beside them the emails that a flow waits for (D-444): those start whatever became of a run, so they stand apart. */
const connections = (source: FlowSource): FlowStep[] => {
  if (!source.recipeId || !source.dish) return [];
  const dishes = new Map(source.dishes.map(d => [d.dish_id, d]));
  const listeners = source.triggers.filter(t => t.enabled && (!t.dish_id || dishes.get(t.dish_id)?.enabled === true));
  const initial = source.target.section === 'triggers' ? source.target.id : undefined;
  const parents = new Set([source.dish.dish_id]);
  let remaining = 80;
  const more: FlowStep = { title: 'More connections', text: 'Open a linked flow to continue.' };
  const branch = (next: EventTrigger, tag: string, text: string, facts: string[], follows?: string): FlowStep => {
    const id = next.dish_id;
    const again = id && parents.has(id);
    const title = id && dishes.get(id)?.name || words(next.recipe_id);
    let children: FlowStep[] = [];
    if (id && !again && parents.size < 6) {
      parents.add(id);
      children = [...follow(next.recipe_id, id, next.trigger_id), ...answered(id)];
      parents.delete(id);
    }
    return { title, text: again ? 'This returns to an earlier automation.' : id && parents.size >= 6
      ? 'Open its flow to see further connections.' : text, tag, facts, ...(follows && { follows }),
      links: [{ label: 'View related flow', href: flowHref('triggers', next.trigger_id) }, settingsLink('triggers', next.trigger_id)],
      ...(children.length ? { paths: children } : {}) };
  };
  /** A paused one is shown too: it is what the owner set up to come next. */
  const answered = (dish: string): FlowStep[] => {
    const paths: FlowStep[] = [];
    for (const next of source.triggers.filter(t => t.after_dish_ids?.includes(dish))) {
      if (remaining-- <= 0) return [...paths, more];
      const on = listeners.includes(next);
      paths.push(branch(next, on ? 'By email' : 'Off', (on ? '' : 'Paused · ') + sentence(startInWords(source, next)),
        ['The email starts it, whether or not a run came before.'], dish === source.dish!.dish_id ? next.trigger_id : undefined));
    }
    return paths;
  };
  const follow = (recipe: string, dish: string, origin?: string): FlowStep[] => {
    const paths: FlowStep[] = [];
    for (const outcome of ['completed', 'failed']) {
      const path = eventPath('run', recipe, dish, outcome);
      // An event started by a trigger cannot send its result back to another rule of the same recipe.
      const matches = (t: EventTrigger) => t.trigger_id !== origin && (!origin || t.recipe_id !== recipe) && matchesPattern(t.pattern, path)
        && matchesTriggerDispatchFilter(t, { platform: 'run', slug: recipe, entity_type: dish,
          record: { recipe_id: recipe, dish_id: dish, outcome } });
      for (const next of listeners) {
        if (!matches(next)) continue;
        if (remaining-- <= 0) return [...paths, more];
        paths.push(branch(next, outcome === 'completed' ? 'On success' : 'On failure', startInWords(source, next),
          [next.pattern, 'This rule runs only if the event and its filters match.']));
      }
    }
    return paths;
  };
  const paths = follow(source.recipeId, source.dish.dish_id, initial);
  const emails = answered(source.dish.dish_id);
  return [
    ...(paths.length ? [{ role: 'connections' as const, title: 'After the recipe runs', text: 'These rules can start from the run result.', paths }] : []),
    ...(emails.length ? [{ role: 'connections' as const, title: 'When an email is read',
      text: 'These wait for an email, however long it takes. The email starts them, not this run.', paths: emails }] : []),
  ];
};

export const plannedFlow = (source: FlowSource, unverified = false): Flow => {
  const { target, recipe, dish, prompt } = source;
  const settings = settingsLink(target.section, target.id);
  const warnings = [...source.warnings];
  if (!unverified && !source.enabled && (prompt || target.section === 'dishes')) warnings.push('Paused. These steps describe the configuration when enabled.');
  if (prompt) {
    const links = [settings, { label: 'Open conversation', href: serializeChatSessionAddress({ sessionId: prompt.session_id }) }];
    return { title: 'Scheduled prompt', note: 'The actions depend on each conversation.', warnings, steps: [
      { title: prompt.mode === 'one_shot' ? 'Run once' : 'On a schedule', text: promptSearchTimingText(prompt),
        facts: prompt.next_run_at ? [`Next run · ${when(prompt.next_run_at)}`] : [], links },
      { role: 'instruction', title: 'Ask in Chat', text: prompt.prompt, links },
      { title: 'Check permissions', text: 'A held action waits for approval. Open the conversation to review it.', links },
      { role: 'notification', title: 'Report the result', text: prompt.notify_on_done ? 'Notify you when finished.' : 'See the result in the conversation.', links },
    ] };
  }
  const start: FlowStep = unverified ? { title: 'Start unverified', text: 'Refresh to check which rules can start work.' }
    : startStep(source);
  const steps: FlowStep[] = [{ ...start, role: 'start' }];
  const links = [settings];
  if (recipe) {
    links.push({ href: serializeShellRoute('recipes', recipe.recipe_id), label: 'Open recipe' });
    const works = recipeAiAutomationWorks(recipe);
    const raw = recipeSteps(source, recipe, links);
    if (dish?.ai_automation?.switched_over && works) {
      // The recipe hands work to a case. Its run can finish before the case is answered.
      steps[0]!.facts = [...steps[0]!.facts ?? [], ...raw.map(step => `${step.tag} · ${step.title} — ${step.text}`)];
      steps[0]!.links = [...steps[0]!.links ?? [], links[1]!];
      steps.push(...aiPlan(source, dish.ai_automation, works));
    } else {
      steps.push(...raw);
    }
  }
  placeConflicts(source, steps, !!dish?.ai_automation?.switched_over);
  steps.push(...connections(source));
  return { title: 'How it works', note: '', steps, warnings };
};
