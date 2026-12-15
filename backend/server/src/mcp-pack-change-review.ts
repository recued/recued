import {
  GENERATED_PACK_PUBLISHER, canonicalJSONStringify, parseOpId,
  type IngredientManifest, type McpPackChangeReview, type McpPackRecipeUse,
  type McpPackToolChange, type McpToolDescriptor, type RecipeDefinition,
} from '@recued/contracts';
import { mcpToolDescriptorFingerprint } from '@recued/ingredient-authoring';
import type { RecipeStore } from './recipe-store.js';
import type { ScheduleStore } from './schedule-store.js';

export interface McpPackChangeSources {
  recipes: Pick<RecipeStore, 'listStored' | 'get'>;
  schedules?: Pick<ScheduleStore, 'listByRecipe'>;
}

const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
const required = (schema: Record<string, unknown>): Set<string> => new Set(
  Array.isArray(schema.required)
    ? schema.required.filter((name): name is string => typeof name === 'string')
    : [],
);
const schemaFields = (prior: unknown, current: unknown): NonNullable<McpPackToolChange['fields']> => {
  const before = object(prior), after = object(current);
  const oldFields = object(before.properties), newFields = object(after.properties);
  const oldRequired = required(before), newRequired = required(after);
  return {
    added: Object.keys(newFields).filter(key => !Object.hasOwn(oldFields, key)).sort(),
    removed: Object.keys(oldFields).filter(key => !Object.hasOwn(newFields, key)).sort(),
    changed: Object.keys(oldFields).filter(key => Object.hasOwn(newFields, key)
      && canonicalJSONStringify(oldFields[key]) !== canonicalJSONStringify(newFields[key])).sort(),
    now_required: [...newRequired].filter(key => !oldRequired.has(key)).sort(),
    now_optional: [...oldRequired].filter(key => !newRequired.has(key) && Object.hasOwn(newFields, key)).sort(),
  };
};

const generatedUse = (
  packSlug: string,
  step: RecipeDefinition['steps'][number] | RecipeDefinition['prefetch_steps'][number],
): McpPackRecipeUse['steps'][number] | undefined => {
  let operation: string | undefined;
  if ('op' in step && typeof step.op === 'string') operation = step.op;
  else if ('ingredient' in step && step.ingredient === packSlug && 'input' in step) {
    const key = object(step.input).operation;
    if (typeof key === 'string') operation = `${GENERATED_PACK_PUBLISHER}.${packSlug}.${key}`;
  }
  const parsed = operation ? parseOpId(operation) : null;
  if (parsed?.tier !== 'pack' || parsed.publisher !== GENERATED_PACK_PUBLISHER || parsed.pack !== packSlug) return;
  return { step_id: step.id, operation_id: parsed.raw };
};

/** Direct operation references in saved recipes, including lowered local
 * recipes, linked to the schedules that actually invoke those recipes. */
const recipeUses = (slug: string, sources?: McpPackChangeSources): McpPackRecipeUse[] => {
  if (!sources) return [];
  const uses: McpPackRecipeUse[] = [];
  for (const stored of sources.recipes.listStored()) {
    const recipe = sources.recipes.get(stored.recipe_id);
    if (!recipe) continue;
    const steps = [...(recipe.prefetch_steps ?? []), ...(recipe.trigger_steps ?? []), ...recipe.steps]
      .flatMap(step => generatedUse(slug, step) ?? []);
    if (steps.length === 0) continue;
    uses.push({
      recipe_id: recipe.recipe_id, name: recipe.metadata.name || recipe.recipe_id, steps,
      schedules: (sources.schedules?.listByRecipe(recipe.recipe_id) ?? [])
        .map(({ schedule_id, enabled, cron_expression, run_at }) => ({ schedule_id, enabled, cron_expression, run_at })),
    });
  }
  return uses;
};

export const buildMcpPackChangeReview = (
  catalog: IngredientManifest,
  descriptors: readonly McpToolDescriptor[],
  sources?: McpPackChangeSources,
): McpPackChangeReview => {
  const uses = recipeUses(catalog.slug, sources);
  const selectUses = (predicate: (id: string) => boolean): McpPackRecipeUse[] => uses.flatMap(use => {
    const steps = use.steps.filter(step => predicate(step.operation_id));
    return steps.length ? [{ ...use, steps }] : [];
  });
  const next = new Map(descriptors.map(descriptor => [descriptor.name, descriptor]));
  const tools: McpPackToolChange[] = [];
  const allInstalled = new Set<string>();
  for (const [key, binding] of Object.entries(catalog.surfaces?.api?.executes ?? {})) {
    if (binding.kind !== 'mcp') continue;
    const operationId = catalog.operations?.[key]?.operation_id;
    if (!operationId) continue;
    allInstalled.add(operationId);
    const descriptor = next.get(binding.tool);
    next.delete(binding.tool);
    if (descriptor && mcpToolDescriptorFingerprint(descriptor) === mcpToolDescriptorFingerprint({
      name: binding.tool, input_schema: binding.arguments_schema,
    })) continue;
    tools.push({
      tool: binding.tool,
      kind: descriptor ? 'changed' : 'removed',
      ...(descriptor ? { fields: schemaFields(binding.arguments_schema, descriptor.input_schema) } : {}),
      uses: selectUses(id => id === operationId),
    });
  }
  for (const tool of next.keys()) tools.push({ tool, kind: 'added', uses: [] });
  tools.sort((a, b) => a.tool.localeCompare(b.tool));
  return { tools, unresolved: selectUses(id => !allInstalled.has(id)) };
};
