/** Shared Run | Schedule modal — pure model (no DOM).
 *
 *  Lifted verbatim from the recipes-route run modal so behaviour is
 *  identical: `parseRunConfig` + `runTargetGate` are the same JSON-object
 *  guard and design-§8 targeting derivation the server re-checks. Kept
 *  DOM-free so the gate + state transitions are unit-testable.
 */

import {
  assessRunTargets,
  deriveRecipeTargeting,
  DEFAULT_MISSED_SCHEDULE_POLICY,
  type Dish,
  type DishListRow,
  FIRST_PARTY_PUBLISHER,
  humanizeAskField,
  type EventTrigger,
  type ServerRecipeListEntry,
  type ServerSchedule,
  type TargetRequirement,
} from '@recued/contracts';

import { connectionLines, type ConnectionLine } from '../connection-lines.js';
import { EMPTY_FILE_DRAFT } from './file-trigger.js';
import type { RunModalMailFactDraft, RunModalState, RunModalTab } from './types.js';

/** Display name for a recipe row — its metadata name, else its id. */
export const recipeDisplayName = (entry: ServerRecipeListEntry): string =>
  entry.recipe.metadata?.name?.trim() || entry.recipe_id;

/** Who made a recipe, in words. Its publisher's code and its own stand folded beside this ("Technical details"). */
export const recipeMaker = (publisher_id: string): string =>
  publisher_id === FIRST_PARTY_PUBLISHER ? 'Made by Recued'
    // What a save in the recipe editor, or from Chat, is stored under.
    : publisher_id === 'kitchen' || publisher_id === 'local' ? 'Your own recipe'
      : `Made by ${publisher_id}`;

/** What the form calls a setting: its author's label, else its name in words. */
export const settingLabel = (key: string, variables: Readonly<Record<string, unknown>> = {}): string => {
  const hint = Object.hasOwn(variables, key) ? variables[key] : undefined;
  const label = typeof hint === 'object' && hint !== null ? (hint as { label?: unknown }).label : undefined;
  return typeof label === 'string' && label.trim() !== '' ? label.trim() : humanizeAskField(key);
};

/** What the window says while the record a run works on is not chosen. An AI or a script gets the names of the fields
 *  instead (`buildTargetRequiredMessage`); a person sees the fields. */
export const targetRequiredText = (
  missing: ReadonlyArray<TargetRequirement>,
  variables: Readonly<Record<string, unknown>> = {},
): string => {
  const fields = missing.filter((target) => target.kind !== 'page')
    .map((target) => `“${settingLabel(target.key, variables)}”`);
  return fields.length > 0
    ? `This works on one record. Fill in ${fields.join(' and ')} first.`
    : 'This works on a page that is open in a connected browser. You can also run it from Chat, and the AI will find the right one for you.';
};

/** `3 steps` / `1 step`. */
export const plural = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? '' : 's'}`;

const isNonEmptyObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Parse the raw-JSON config field. Empty → `{}`; non-object → throws
 *  (surfaced as the run error). */
export const parseRunConfig = (text: string): Record<string, unknown> => {
  const trimmed = text.trim();
  if (trimmed.length === 0) return {};
  const parsed = JSON.parse(trimmed) as unknown;
  if (!isNonEmptyObject(parsed)) {
    throw new Error('Run config must be a JSON object.');
  }
  return parsed;
};

/** D-319 — the dish a dialog starts on: the one it was opened from, else the
 *  recipe's main one, else none. */
export const initialDishId = (
  dishes: readonly Dish[] | undefined,
  requested: string | undefined,
): string | null => {
  const all = dishes ?? [];
  if (requested !== undefined && all.some((dish) => dish.dish_id === requested)) return requested;
  return all.find((dish) => dish.is_default)?.dish_id ?? all[0]?.dish_id ?? null;
};

const dishRunSettings = (dish: DishListRow | undefined): Readonly<Record<string, unknown>> | undefined =>
  dish?.inherited_config === undefined ? dish?.config_overlay : { ...dish.inherited_config, ...dish.config_overlay };

/** D-319 — a run as a dish sends only what the owner changed; the dish holds
 *  the rest. What the dialog shows and checks is both, the changes on top. */
export const configTextAsDish = (
  configText: string,
  dish: DishListRow | undefined,
): string => {
  const dishOverlay = dishRunSettings(dish);
  if (dishOverlay === undefined || Object.keys(dishOverlay).length === 0) return configText;
  try {
    return JSON.stringify({ ...dishOverlay, ...parseRunConfig(configText) });
  } catch {
    // The raw field does not parse: shown as typed, refused on Run.
    return configText;
  }
};

/** Targeting guard (design § 8) — the run tab's gate for one snapshot:
 *  the derived targets, the `context` object the filled inputs build, and
 *  the assessment that drives the warning + Run-button disable. Config
 *  targets read the parsed config overrides (they render as variable
 *  widgets); context targets read the dedicated target inputs. Same rule
 *  set the server enforces — both call the contracts derivation. */
export const runTargetGate = (
  recipe: unknown,
  configText: string,
  targetValues: Record<string, string>,
  contextValues: Record<string, unknown> = {},
): {
  targeting: ReturnType<typeof deriveRecipeTargeting>;
  context: Record<string, unknown>;
  assessment: ReturnType<typeof assessRunTargets>;
} => {
  const targeting = deriveRecipeTargeting(recipe);
  const context: Record<string, unknown> = { ...contextValues };
  for (const [key, value] of Object.entries(targetValues)) {
    if (value.trim().length > 0) context[key] = value.trim();
    else delete context[key];
  }
  let config: Record<string, unknown> = {};
  try {
    config = parseRunConfig(configText);
  } catch {
    config = {};
  }
  return {
    targeting,
    context,
    assessment: assessRunTargets(targeting, config, context),
  };
};

/** D-320 §4 — the Run tab's Connection lines, preselected from the dish it runs
 *  as: its choice, else an old connection setting it holds, else the default. */
export const runConnectionLines = (
  state: Pick<RunModalState, 'connection_slots' | 'dish_id'>,
  dishes: readonly DishListRow[] | undefined,
): ConnectionLine[] => {
  const dish = (dishes ?? []).find((candidate) => candidate.dish_id === state.dish_id);
  return connectionLines(state.connection_slots ?? [], {
    chosen: dish?.connections,
    settings: dishRunSettings(dish),
  });
};

/** Filter a full schedule list to one recipe's rows. */
export const recipeSchedules = (
  schedules: readonly ServerSchedule[],
  recipe_id: string,
): ServerSchedule[] => schedules.filter((s) => s.recipe_id === recipe_id);

/** Filter a full trigger list to one recipe's rows (R21 Trigger tab). */
export const recipeTriggers = (
  triggers: readonly EventTrigger[],
  recipe_id: string,
): EventTrigger[] => triggers.filter((t) => t.recipe_id === recipe_id);

/** D-315 §5.1 — the "A mail fact" form, fresh: any kind, every change. */
export const EMPTY_MAIL_FACT_DRAFT: RunModalMailFactDraft = {
  type: '',
  fields: [],
  where_variable: '',
  where_value: '',
  template_id: '',
};

/** The initial state for one open instance. */
export const initialRunModalState = (
  initialTab: RunModalTab,
  presetExpression: string,
  dishId: string | null = null,
): RunModalState => ({
  tab: initialTab,
  dish_id: dishId,
  missed_policy: DEFAULT_MISSED_SCHEDULE_POLICY,
  config_text: '{}',
  target_values: {},
  context_values: {},
  connection_slots: null,
  connection_choice: {},
  executing: false,
  run_error: null,
  run_next_step: null,
  result_next_step: null,
  before_run: null,
  next_action_status: 'idle',
  next_action_error: null,
  result: null,
  schedules: null,
  preset_expression: presetExpression,
  repeat: true,
  run_at_local: '',
  mutating: false,
  schedule_error: null,
  triggers: null,
  pattern_text: '',
  trigger_kind: 'pattern',
  file_start: EMPTY_FILE_DRAFT,
  file_folders: null,
  mail_fact: EMPTY_MAIL_FACT_DRAFT,
  mail_fact_templates: null,
  mail_fact_types: [],
  trigger_mutating: false,
  trigger_error: null,
});
