import {
  hasInterpolation, hasUnknownMailDraftFields, isOptionalVariable, isRef, isResolvedInputField, markResolvedInput, projectResolvedArgs,
  resolveDeep, resolveValue, stripCorePrefix, type NamespaceStores, type RecipeDefinition,
} from '@recued/contracts';

type Recipe = Pick<RecipeDefinition, 'variables'> & Partial<Pick<RecipeDefinition, 'steps'>>;

/** What a step hands its action.
 *
 *  An optional setting left blank is not sent: "user can skip this and the recipe still works" (`ValueHint`). It was
 *  handed over as a missing or empty value, and an action with a closed argument list refuses the missing one: ten shipped
 *  recipes stopped unless every optional box was filled in. A service refuses the empty one where it takes a date or an id.
 *  The same goes for a setting that a step only trimmed, and for one inside a larger value (`"body": { "due_on": … }`). A
 *  value that had nothing else in it goes too: `"Owner": { "id": … }` without its id names nobody.
 *
 *  ⛔ Only a setting that the recipe calls optional, passed as it is or trimmed. Any other missing value stays and is
 *  refused: a filter that a step failed to fill would otherwise drop out of the call and widen the search.
 *  ⛔ An item of a service's list stays, also a blank one: its place can matter, as in a row of a spreadsheet. */
export const resolveStepArgs = (
  args: unknown, stores: NamespaceStores, recipe: Recipe, options?: { deferVault: true },
): unknown => withoutBlanks(args, resolveDeep(args, stores, options), recipe);

/** Recued's own actions that a blank optional setting is left out of too: those that make or change an event, a task, a project,
 *  a note, a promise, a booking, a thing the owner owns, a contact or a reminder. The owner, 2026-12-25, of an event that lost
 *  its place when a recipe changed it and its optional place was left empty: "keep the place"; of the other six kinds: "yes
 *  follow the same rule". 2026-12-26, of making a new one (a priority typed and deleted again stopped the run: "unknown
 *  priority ''"), of contacts and of reminders: "go ahead".
 *  A saved email draft has a rule of its own (`draftArgs`).
 *  ⛔ Every other one is still handed the blank, and some take it as "empty this". Nobody has decided about those. */
const LEFT_OUT_OF: ReadonlySet<string> = new Set([
  ...['calendar', 'task', 'project', 'note', 'commitment', 'booking', 'asset', 'reminder'].flatMap((kind) => [`${kind}-create`, `${kind}-update`]),
  'commitment-propose', 'contact-upsert',
]);

/** What a step has written for one of Recued's own actions, without blank optional settings or missing list entries.
 *  A list or group that held nothing else goes with them. Sending an empty list of guests would remove every guest.
 *  The rest stays as written for dispatch to fill in, with the manifest's defaults under it.
 *
 *  ⛔ An event's `patch` stays, also with nothing in it: without one the change is no call at all. */
export const leaveOutBlankSettings = (
  ingredient: string, written: Record<string, unknown>, stores: NamespaceStores, recipe: Recipe,
): Record<string, unknown> => {
  const slug = stripCorePrefix(ingredient);
  if (slug === 'mail-draft-create' || slug === 'mail-draft-update') return draftArgs(written, stores, recipe, slug === 'mail-draft-create');
  if (!LEFT_OUT_OF.has(slug)) return written;
  const left = withoutBlankSettings(written, stores, recipe) as Record<string, unknown>;
  return isRecord(written.patch) && left.patch === undefined ? { ...left, patch: {} } : left;
};

/** A step can build a whole change, its content or a group in it. Use the fields that survive
 *  a checkpoint or a cache hit even on the first pass: a missing member of an object is absent.
 *  These are values already. Braces in an email must never be filled in a second time. */
const fromDraftStep = (value: Record<string, unknown>): Record<string, unknown> =>
  markResolvedInput(projectResolvedArgs(value));

/** A draft replaces its whole content. The approval and the run must distinguish a field the
 *  recipe left out (remove it) from one only the owner left blank (keep it). Carry only names:
 *  the saved values are never recipe input. A new body takes the normal plain text default. */
const draftArgs = (written: Record<string, unknown>, stores: NamespaceStores, recipe: Recipe, create: boolean) => {
  if (isResolvedInputField(written, 'content')) return fromDraftStep(written);
  if (!isRecord(written.content)) return { ...written, content: draftValue(written.content, stores) };
  // Let the draft parser refuse a misspelling before a blank setting can hide it.
  if (hasUnknownMailDraftFields(written.content)) return written;
  const content = withoutBlankSettings(written.content, stores, recipe, 'draft') as Record<string, unknown>;
  if (create) return { ...written, content: { subject: '', body: '', ...content } };
  const keep = Object.keys(written.content).filter(key => key !== 'body_format' && !Object.hasOwn(content, key));
  if (keep.includes('body')) {
    delete content.body_format;
    keep.push('body_format');
  }
  return { ...written, content, ...(keep.length ? { keep } : {}) };
};

const draftValue = (written: unknown, stores: NamespaceStores): unknown => {
  if (typeof written !== 'string' || !/^\{\{\s*step\.[\w.-]+\s*\}\}$/u.test(written)) return written;
  const value = resolveValue(written, stores);
  return isRecord(value) ? fromDraftStep(value) : written;
};

/** Inside a list, a missing reference is no entry, even inside a group such as a guest.
 *  A whole list of blanks also means nothing was found. An actual [] means remove every link.
 *  Leave values from other steps as references so the dispatch fills them in just once.
 *  ⛔ A draft still has to refuse a missing recipient. Only an optional setting can be left out. */
const withoutBlankSettings = (
  written: unknown, stores: NamespaceStores, recipe: Recipe, place: 'field' | 'list' | 'draft' = 'field',
): unknown => {
  const inside = place === 'field' && Array.isArray(written) ? 'list' : place;
  /** What is left of `value`, as a list of one; an empty list when nothing is. */
  const rest = (value: unknown): unknown[] => {
    if (inside === 'draft') {
      if (isOptionalSetting(value, recipe, stores.config) && isBlank(resolveValue(value, stores))) return [];
    } else if (isRef(value) && !hasInterpolation(value)) {
      const given = resolveValue(value, stores, { deferVault: true });
      if (isBlank(given) && (inside === 'list' || isOptionalSetting(value, recipe))) return [];
      if (inside === 'field' && Array.isArray(given) && given.length > 0 && given.every(isBlank)) return [];
    }
    const kept = withoutBlankSettings(value, stores, recipe, inside);
    return isEmptied(value, kept) ? [] : [kept];
  };
  if (Array.isArray(written)) return written.flatMap(rest);
  if (!isRecord(written)) return place === 'draft' ? draftValue(written, stores) : written;
  return Object.fromEntries(Object.entries(written).flatMap(([name, value]) => rest(value).map((kept) => [name, kept])));
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const withoutBlanks = (written: unknown, resolved: unknown, recipe: Recipe): unknown => {
  if (Array.isArray(written) && Array.isArray(resolved)) {
    return resolved.map((item, index) => withoutBlanks(written[index], item, recipe));
  }
  if (!isRecord(written) || !isRecord(resolved)) return resolved;
  return Object.fromEntries(Object.entries(resolved).flatMap(([name, value]) => {
    if (isBlank(value)) return isOptionalSetting(written[name], recipe) ? [] : [[name, value]];
    const kept = withoutBlanks(written[name], value, recipe);
    return isEmptied(value, kept) ? [] : [[name, kept]];
  }));
};

/** Whether `value`, a list or a group, had parts and has none left. */
const isEmptied = (value: unknown, kept: unknown): boolean => partsIn(value) > 0 && partsIn(kept) === 0;

const partsIn = (value: unknown): number => value !== null && typeof value === 'object' ? Object.keys(value).length : 0;

const isBlank = (value: unknown): boolean => value === undefined || value === null || value === '';

/** Whether `written` hands on an optional setting and nothing else: `{{config.owner}}`, or the step that trims it. */
const isOptionalSetting = (written: unknown, recipe: Recipe, draftConfig?: NamespaceStores['config']): boolean => {
  const step = nameIn(written, 'step');
  const trim = step === undefined ? undefined : recipe.steps?.find(({ id }) => id === step) as { transform?: string; input?: unknown } | undefined;
  const setting = nameIn(trim?.transform === 'trim' ? trim.input : written, 'config');
  if (setting === undefined || !isOptionalVariable(recipe.variables?.[setting])) return false;
  // A skipped trim gives null even for a new recipient. Only a blank setting can keep the old one.
  if (draftConfig && trim?.transform === 'trim') {
    const supplied = draftConfig[setting];
    return isBlank(typeof supplied === 'string' ? supplied.trim() : supplied);
  }
  return true;
};

/** `owner` in `{{config.owner}}`. */
const nameIn = (written: unknown, namespace: 'config' | 'step'): string | undefined => {
  const found = typeof written === 'string' ? /^\{\{\s*(config|step)\.([\w-]+)\s*\}\}$/.exec(written) : null;
  return found?.[1] === namespace ? found[2] : undefined;
};
