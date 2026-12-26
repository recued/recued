/** D-402 ruling 19 — what a run's settings alone decide. Many recipes tidy or pick from their settings in a step first (a
 *  title trimmed, the file that arrived or else the one chosen), and a question about the run shows what those steps
 *  hand on. They are worked out here before the run, by the engine's own transform code.
 *
 *  ⛔ Only what the run is certain to get again. A step is settled when its transform answers from its input alone (a
 *  closed list: no clock, time zone, stored row or personal-data ledger) and everything it reads is a setting, an
 *  earlier settled step, or the arriving item of a run that has none. The rest, and what reads it, is left to the run.
 *
 *  ⛔ And only under a name that means one thing all through the run (`lastingNames`). In the run the last step to write a
 *  name wins, and a call before it reads nothing: a recipe could take the recipient from its settings in one step and
 *  look up another in a later one of the same name, and the owner would read the first and the email go to the second. */

import { collectRefs, resolveDeep, type NamespaceStores, type RecipeDefinition, type RecipeStep } from '@recued/contracts';

import { evaluateCondition } from './condition.js';
import { runTransform, stopsRun } from './step-runner.js';
import { hasOwnSafe, setNamespaceValue } from './store-safety.js';

/** ⛔ A transform joins only if its input decides its answer: `date_format` reads the time zone, `pii-protect` a ledger. */
const SETTLED_TRANSFORMS: ReadonlySet<string> = new Set([
  'trim', 'lowercase', 'uppercase', 'split', 'join', 'concat', 'replace', 'template', 'truncate', 'string_length', 'sha256',
  'default', 'defaults', 'coalesce', 'compare', 'ternary', 'switch', 'not', 'all', 'any', 'count', 'pluralize',
  'to_number', 'math', 'pick', 'omit', 'merge', 'set',
]);

export interface SettledSteps {
  /** Each settled step's value, by its id. */
  readonly values: Readonly<Record<string, unknown>>;
  /** The step this run is certain to end at, by its own `fail_on` or `stop_when`: none after it runs. */
  readonly ends_at?: string;
}

/** The names a step hands its result on under: its id, and each field of a `defaults` step. None can be told when those
 *  fields are only known as it runs. */
const namesOf = (step: { readonly id: string }): readonly string[] | undefined => {
  const { transform, fields } = step as { transform?: unknown; fields?: unknown };
  if (transform !== 'defaults') return [step.id];
  return typeof fields === 'object' && fields !== null && !Array.isArray(fields) ? [step.id, ...Object.keys(fields)] : undefined;
};

/** The names one step hands on, and only steps after it read. */
const lastingNames = (recipe: RecipeDefinition): ReadonlySet<string> => {
  const early = [...(recipe.trigger_steps ?? []), ...(recipe.prefetch_steps ?? [])];
  const order = [...early.map((step) => [-1, step] as const), ...recipe.steps.map((step, at) => [at, step] as const)];
  const from = new Map<string, number>();
  const spoiled = new Set<string>();
  for (const [at, step] of order) {
    const names = namesOf(step);
    if (names === undefined) return new Set();
    for (const name of names) { if (from.has(name)) spoiled.add(name); from.set(name, at); }
  }
  const readAfter = (value: unknown, last: number): void => {
    for (const { ns, path } of collectRefs(value)) {
      const name = path.split('.')[0]!;
      if (ns === 'step' && (from.get(name) ?? Infinity) > last) spoiled.add(name);
    }
  };
  for (const [at, step] of order) {
    const { fail_on, stop_when, ...before } = step as RecipeStep;
    readAfter(before, at - 1);
    readAfter([fail_on, stop_when], at);   // Its own check reads what it has just handed on.
  }
  return new Set([...from.keys()].filter((name) => !spoiled.has(name)));
};

type Settled = Record<string, unknown>;

/** Works a recipe's steps out one by one, in order, for a run on `stores`. */
const settling = (recipe: RecipeDefinition, stores: NamespaceStores): {
  readonly values: Settled;
  readonly own: NamespaceStores;
  readonly put: (name: string, value: unknown) => void;
  readonly settled: (value: unknown) => boolean;
  readonly settle: (step: RecipeStep) => boolean;
} => {
  const lasting = lastingNames(recipe);
  const values = Object.create(null) as Settled;
  const put = (name: string, value: unknown): void => { if (lasting.has(name)) setNamespaceValue(values, name, value); };
  const own = { ...stores, step: values } as NamespaceStores;
  const arrived = (stores.context as { event?: unknown } | undefined)?.event !== undefined;
  /** `:relative` reads the clock, and `:currency` what the recipe says its amounts are in, which is often a step's answer. */
  const waits = recipe.metadata?.currency === undefined ? /:\s*relative\s*\}\}/u : /:\s*(?:relative|currency)\s*\}\}/u;
  /** A reference inside another leaves its braces in the path, so it is never settled. */
  const settled = (value: unknown): boolean => !waits.test(JSON.stringify(value) ?? '')
    && collectRefs(value).every(({ ns, path }) => /^[\w.-]+$/u.test(path) && (ns === 'config'
      || (ns === 'step' && hasOwnSafe(values, path.split('.')[0]!)) || (ns === 'context' && !arrived && /^event(?:\.|$)/u.test(path))));
  /** Puts a settled step's value in; true when the run is certain to end at it. */
  const settle = (step: RecipeStep): boolean => {
    const { id, transform, foreach, fail_on, fail_reason: _said, stop_when, ...reads } = step as RecipeStep & { id: string; transform?: string; foreach?: unknown };
    if (transform === undefined || !SETTLED_TRANSFORMS.has(transform) || foreach !== undefined || !settled(reads)) return false;
    try {
      if (reads.skip_when !== undefined && evaluateCondition(reads.skip_when, own)) { put(id, null); return false; }
      const value = runTransform(step, { stores: own });
      put(id, value);
      // As the engine publishes them: each field of a `defaults` step under its own name too.
      if (transform === 'defaults') for (const [field, one] of Object.entries(value as Record<string, unknown>)) put(field, one);
      return (fail_on !== undefined && settled(fail_on) && evaluateCondition(fail_on, own))
        || (stop_when !== undefined && settled(stop_when) && stopsRun(step, { stores: own }));
    } catch { return false; }   // The run says what is wrong with it.
  };
  return { values, own, put, settled, settle };
};

/** The steps of `recipe` that `stores.config` settles, for a run with `stores.context`. The ones before its first step
 *  are the run's: they fetch. */
export const settleSteps = (recipe: RecipeDefinition, stores: NamespaceStores): SettledSteps => {
  const { values, settle } = settling(recipe, stores);
  for (const step of recipe.steps) if (settle(step)) return { values, ends_at: step.id };
  return { values };
};

/** List steps that hand on an empty list for an empty one, whatever else they read. */
const EMPTY_STAYS_EMPTY: ReadonlySet<string> = new Set(['filter', 'map', 'slice', 'flatten', 'enrich_by']);

/** D-321 C2 (2026-12-24) — the steps a run with these settings leaves out, whatever it finds: their own `skip_when` says
 *  so, or they go over a list the settings keep empty. That is how a recipe that works with one of several programs passes
 *  over the others, so the run form can name the ones the owner's choice needs, and only those.
 *
 *  ⛔ Only what is certain: a step that is not named here may run. It goes on past a step the settings end the run at,
 *  since the owner may still change them before it starts. */
export const stepsLeftOut = (recipe: RecipeDefinition, stores: NamespaceStores): string[] => {
  const { own, put, settled, settle } = settling(recipe, stores);
  const leftOut: string[] = [];
  const nothingIn = (list: unknown, flat = false): boolean => {
    if (!settled(list)) return false;
    const items = resolveDeep(list, own);
    return Array.isArray(items) && items.every((item) => flat && Array.isArray(item) && item.length === 0);
  };
  /** A `switch` hands on the one case its input picks, so only that one has to be settled. */
  const asPicked = (step: RecipeStep): RecipeStep => {
    const { transform, input, cases } = step as { transform?: unknown; input?: unknown; cases?: unknown };
    if (transform !== 'switch' || !settled(input) || typeof cases !== 'object' || cases === null || Array.isArray(cases)) return step;
    const names = Object.fromEntries(Object.keys(cases).map((name) => [name, name]));
    const picked = runTransform({ ...step, cases: names, default: null } as RecipeStep, { stores: own });
    return (typeof picked === 'string'
      ? { ...step, cases: { [picked]: (cases as Record<string, unknown>)[picked] }, default: null }
      : { ...step, cases: {} }) as RecipeStep;
  };
  for (const step of recipe.steps) {
    const { id, transform, foreach, skip_when, array } = step as RecipeStep & {
      id: string; transform?: string; foreach?: unknown; skip_when?: unknown; array?: unknown;
    };
    const loop = foreach !== undefined && foreach !== null;
    try {
      if (skip_when !== undefined && skip_when !== null && settled(skip_when) && evaluateCondition(skip_when, own)) {
        leftOut.push(id);
        // A loop skipped as a whole hands on null, as a step does; one whose check is an object is asked per item.
        if (!loop || typeof skip_when === 'string') put(id, null);
      } else if (loop) {
        if (nothingIn(foreach)) { leftOut.push(id); put(id, []); }
      } else if (transform !== undefined && EMPTY_STAYS_EMPTY.has(transform) && nothingIn(array, transform === 'flatten')) {
        put(id, []);
      } else {
        settle(asPicked(step));
      }
    } catch { /* The run says what is wrong with it; until then it may run. */ }
  }
  return leftOut;
};
