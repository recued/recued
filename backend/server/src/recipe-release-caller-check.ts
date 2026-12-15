import {
  droppedVariables, hasInterpolation, isCatalogForm, parseOpId, regressionBytes,
  retiredCarriesOf, retiredConnectionsOf, retiredVariablesOf,
  type IngredientManifest, type RecipeDefinition, type RecipeReleaseCallerImpact,
} from '@recued/contracts';
import { describeCatalogAuthority, findMissingVariables } from '@recued/engine';
import { mailSenderSettings, withSlotSettings, type SlotSettingsInput } from '@recued/recipes';
import type { DishStore } from './dish-store.js';
import { mergeRecipeConfigLayers } from './recipe-effective-config.js';
import type { RecipeStore } from './recipe-store.js';

const CALLER_REPORT_BYTES = 64_000;
const phases = [
  ['trigger_steps', 'trigger'],
  ['prefetch_steps', 'prefetch'],
  ['steps', 'run'],
] as const;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

interface CallerLookups {
  recipes: Pick<RecipeStore, 'ids' | 'get' | 'retiredVariables'>;
  dishes?: Pick<DishStore, 'getDefault'>;
  manifestOf: (slug: string, version?: number) => IngredientManifest | null;
  slotSettings: () => SlotSettingsInput;
}

/** Read the same pack operation, manifest version and connection as a fresh
 * run where the saved step fixes these values. A whole-object args reference
 * leaves even the argument names unknown. */
const localArgs = (
  step: Record<string, unknown>, target: string, manifestOf: CallerLookups['manifestOf'],
  packs: SlotSettingsInput['packs'],
): Record<string, unknown> | undefined => {
  let slug = step.ingredient;
  let operation: unknown, args: unknown, version: number | undefined;
  let connection = step.connection;
  if (typeof step.op === 'string') {
    const parsed = parseOpId(step.op);
    if (parsed?.tier !== 'pack') return;
    const binding = packs?.get(parsed.pack_ref);
    if (!binding?.operations.has(parsed.operation)) return;
    slug = binding.catalog_slug;
    operation = parsed.operation;
    args = step.args;
  } else {
    if (!isRecord(step.input)) return;
    operation = step.input.operation;
    args = step.input.args;
    connection ??= step.input.connection;
    if (typeof step.ingredient_version === 'number') version = step.ingredient_version;
  }
  if ((connection ?? '') !== '' || step.connection_follows_record === true
    || typeof slug !== 'string' || hasInterpolation(slug)
    || typeof operation !== 'string' || hasInterpolation(operation)
    || (args != null && !isRecord(args))) return;

  const manifest = manifestOf(slug, version);
  if (!manifest || !isCatalogForm(manifest) || !Object.hasOwn(manifest.operations!, operation)
    || describeCatalogAuthority(manifest, operation, '').local_recipe_id !== target) return;
  // resolveDeep retains argument names, except for these prototype keys.
  return Object.fromEntries(Object.entries(args ?? {}).filter(([key]) =>
    key !== '__proto__' && key !== 'constructor' && key !== 'prototype'));
};

const requiredInputs = (recipe: RecipeDefinition): string[] => {
  const missing = findMissingVariables(recipe.variables ?? {}, {});
  if (missing.length === 0) return [];
  const senders = mailSenderSettings(recipe);
  return missing.map(({ key }) => key).filter(key => {
    const spec = recipe.variables?.[key];
    // The host can settle these settings when it starts the nested run.
    return !senders.has(key) && (!isRecord(spec) || spec.type !== 'connection');
  });
};

export const createRecipeReleaseCallerCheck = (deps: CallerLookups) =>
  (active: RecipeDefinition, draft: RecipeDefinition): RecipeReleaseCallerImpact => {
    const settings = deps.slotSettings();
    const current = withSlotSettings(active, settings).recipe;
    const next = withSlotSettings(draft, settings);
    const formerlyRequired = new Set(requiredInputs(current));
    const required = requiredInputs(next.recipe).filter(key => !formerlyRequired.has(key));
    const removed = droppedVariables(current, next.recipe);
    const declared = next.recipe.variables ?? {};
    const retired = new Set([
      ...droppedVariables(active, draft), ...retiredVariablesOf(draft),
      ...(deps.recipes.retiredVariables?.(active.recipe_id) ?? []),
    ].filter(key => !Object.hasOwn(declared, key)));
    const carries = retiredCarriesOf(draft);
    const connectionAliases = retiredConnectionsOf(draft);
    const install = deps.dishes?.getDefault(active.recipe_id)?.config_overlay ?? {};

    const report: RecipeReleaseCallerImpact = { checked_count: 0, affected_count: 0, affected: [] };
    let bytes = 0;
    for (const id of deps.recipes.ids()) {
      if (id === active.recipe_id) continue;
      const saved = deps.recipes.get(id);
      if (!saved) continue;
      const { recipe } = withSlotSettings(saved, settings);
      for (const [array, phase] of phases) {
        for (const step of recipe[array] ?? []) {
          if (!isRecord(step) || typeof step.id !== 'string') continue;
          const args = localArgs(step, active.recipe_id, deps.manifestOf, settings.packs);
          if (!args) continue;
          report.checked_count++;
          if (!required.length && !removed.length) continue;

          const config = mergeRecipeConfigLayers({ requested: args, install });
          const migrated = new Set<string>(), suppliedByCarry = new Set<string>();
          for (const { variable, when, set } of carries) {
            if (!retired.has(variable) || (config[variable] !== when && !hasInterpolation(args[variable]))) continue;
            // A reference may satisfy a carry at runtime. Only report input
            // loss or absence when even the possible migrations leave it so.
            if (Object.keys(set).some(key => Object.hasOwn(declared, key))) migrated.add(variable);
            for (const key of Object.keys(set)) suppliedByCarry.add(key);
          }
          const missing_inputs = required.filter(key => !Object.hasOwn(config, key) && !suppliedByCarry.has(key));
          const removed_inputs = removed.filter(key => Object.hasOwn(args, key) && !migrated.has(key)
            && !Object.hasOwn(next.bySlot, connectionAliases[key] ?? ''));
          if (!missing_inputs.length && !removed_inputs.length) continue;
          report.affected_count++;
          const issue = { recipe_id: id, recipe_name: saved.metadata?.name?.trim() || id,
            phase, step_id: step.id, missing_inputs, removed_inputs };
          const issueBytes = regressionBytes(issue);
          if (bytes + issueBytes <= CALLER_REPORT_BYTES) {
            report.affected.push(issue);
            bytes += issueBytes;
          }
        }
      }
    }
    return report;
  };
