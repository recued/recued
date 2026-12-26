/** Where a value in a recipe's step starts: a setting, what an earlier step
 *  answers with, or a value written in the recipe. It is followed back through
 *  the steps that hand a value on unchanged when it is set.
 *
 *  Shared by the readers that tell what a setting names from the steps that
 *  use it: mailboxes and calendars (`mailbox-settings.ts`), projects
 *  (`project-settings.ts`). A step that may make something else of the value (a
 *  template, a map, a record's field) is not followed: the value starts there. */

export type WiredStep = Readonly<Record<string, unknown>>;

export type ValueOrigin =
  /** One of the recipe's settings, by its key. */
  | { readonly from: 'setting'; readonly key: string }
  /** What a step answers with: whole, or one field of it. */
  | { readonly from: 'step'; readonly step: WiredStep; readonly field?: string }
  /** Written in the recipe itself (a list or an object of arguments). */
  | { readonly from: 'recipe'; readonly value: unknown };

export interface HandOns {
  /** How many steps a value is followed through. */
  readonly hops: number;
  /** Follow lists too: a step that keeps a part of one (`slice`, `unique`) or
   *  takes one of two (`ternary`) hands on the items it keeps. */
  readonly lists?: boolean;
}

const CONFIG_REF = /^\{\{config\.([A-Za-z0-9_-]+)\}\}$/;
const STEP_REF = /^\{\{step\.([A-Za-z0-9_-]+)(?:\.([A-Za-z0-9_-]+))?\}\}$/;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The recipe's steps, in every place it keeps them, and each by its id. */
export const wiredSteps = (
  recipe: Readonly<Record<string, unknown>>,
): { readonly steps: readonly WiredStep[]; readonly byId: ReadonlyMap<string, WiredStep> } => {
  const steps = (['prefetch_steps', 'steps', 'trigger_steps'] as const)
    .flatMap((list) => (Array.isArray(recipe[list]) ? recipe[list] as unknown[] : []))
    .filter(isRecord);
  const byId = new Map<string, WiredStep>();
  for (const step of steps) if (typeof step.id === 'string') byId.set(step.id, step);
  return { steps, byId };
};

/** A step's operation and the arguments it is given. An installed recipe can
 *  hold its kernel steps lowered onto their backing ingredients
 *  (`{ ingredient: 'mail-send', input }`), so a step is known by either:
 *  `opOfIngredient` names the operation behind an ingredient. */
export const stepOperation = (
  step: WiredStep,
  opOfIngredient: (slug: string) => string | undefined,
): { readonly op: string; readonly args: Readonly<Record<string, unknown>> } | null => {
  if (typeof step.op === 'string') return { op: step.op, args: isRecord(step.args) ? step.args : {} };
  const op = typeof step.ingredient === 'string' ? opOfIngredient(step.ingredient) : undefined;
  return op === undefined ? null : { op, args: isRecord(step.input) ? step.input : {} };
};

/** What a step hands on, when it hands anything on unchanged; `null` when a
 *  value read from it starts there. */
const handedOn = (step: WiredStep, field: string | undefined, lists: boolean): readonly unknown[] | null => {
  // `defaults` is read a field at a time (`{{step.<id>.<field>}}`); every other
  // step here is read whole.
  if (step.transform === 'defaults') {
    const entry = field !== undefined && isRecord(step.fields) ? step.fields[field] : undefined;
    return isRecord(entry) ? [entry.value, entry.fallback] : null;
  }
  if (field !== undefined) return null;
  switch (step.transform) {
    case 'trim':
      return [step.input];
    case 'default':
      return [step.value, step.fallback];
    case 'coalesce':
      return Array.isArray(step.values) ? step.values : [];
    case 'slice':
    case 'unique':
      return lists ? [step.array] : null;
    case 'ternary':
      return lists ? [step.then, step.else] : null;
    default:
      return null;
  }
};

/** Everything `value` may start as. A chain of hand-ons longer than `hops` is
 *  most likely not a plain hand-on, and says nothing. */
export const valueOrigins = (
  value: unknown,
  byId: ReadonlyMap<string, WiredStep>,
  follow: HandOns,
  hops = 0,
): ValueOrigin[] => {
  if (typeof value !== 'string') return [{ from: 'recipe', value }];
  const setting = CONFIG_REF.exec(value);
  if (setting !== null) return [{ from: 'setting', key: setting[1]! }];
  const ref = STEP_REF.exec(value);
  const step = ref === null ? undefined : byId.get(ref[1]!);
  if (step === undefined) return [];
  const field = ref![2];
  const inner = handedOn(step, field, follow.lists === true);
  if (inner === null) return [{ from: 'step', step, ...(field !== undefined ? { field } : {}) }];
  return hops >= follow.hops ? [] : inner.flatMap((next) => valueOrigins(next, byId, follow, hops + 1));
};

/** A declaration that holds a name typed or chosen as text: no value (`null`),
 *  a text default, or a hint of a text type. A setting of any other type (a
 *  choice of the author's, a number, a template) keeps its own control. */
export const holdsText = (declaration: unknown): boolean => {
  if (declaration === null || typeof declaration === 'string') return true;
  if (!isRecord(declaration)) return false;
  const type = declaration.type;
  return type === undefined || type === 'string' || type === 'text' || type === 'connection';
};
