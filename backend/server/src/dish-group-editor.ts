import { createHash } from 'node:crypto';
import {
  RpcError, defaultWorkflowEntry, isWorkflowEntry, undeclaredConfigArguments, type Dish, type DishGroupEditorChangeRequest,
  type DishGroupEditorState, type DishGroupMember, type DishGroupSetting, type DishGroupValue,
  type DishWebhookDoorChange, type RecipeDefinition, type VariableDefault, type WorkflowEntry,
} from '@recued/contracts';
import { canonicalJsonString } from '@recued/recipes';
import type { DishHandlerDeps } from './dish-handler.js';
import { mergeRecipeConfigLayers } from './recipe-effective-config.js';

type SettingDefinition = Pick<DishGroupSetting, 'label' | 'type' | 'options'>;

const scalar = (value: unknown): DishGroupValue | undefined =>
  typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
    ? value : undefined;

const definitionOf = (key: string, variable: VariableDefault | undefined): SettingDefinition | undefined => {
  if (variable === null || typeof variable === 'string') return { label: key, type: 'text' };
  if (typeof variable === 'number') return { label: key, type: 'number' };
  if (typeof variable === 'boolean') return { label: key, type: 'boolean' };
  if (!variable || Array.isArray(variable)) return undefined;
  const label = variable.label || key;
  switch (String(variable.type)) {
    case 'text': case 'string': return { label, type: 'text' };
    case 'number': return { label, type: 'number' };
    case 'boolean': return { label, type: 'boolean' };
    case 'enum': return Array.isArray(variable.options) && variable.options.every(option => typeof option === 'string')
      ? { label, type: 'enum', options: variable.options } : undefined;
    default: return undefined;
  }
};

const accepts = (definition: SettingDefinition, value: unknown): boolean => {
  switch (definition.type) {
    case 'text': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'enum': return typeof value === 'string' && definition.options?.includes(value) === true;
  }
};

const changed = (): never => {
  throw new RpcError('resource_changed', 'This dish group changed. Refresh it and review the current settings.', 409);
};
const invalid = (message: string): never => { throw new RpcError('bad_request', message, 400); };

const snapshot = (deps: DishHandlerDeps, groupId: string) => {
  if (typeof groupId !== 'string' || groupId.length === 0) invalid('Choose a dish group.');
  if (!deps.groupStore || !deps.groupRecipeOf) throw new RpcError('not_configured', 'Dish group editing is unavailable.', 503);
  const group = deps.groupStore.get(groupId);
  if (!group) throw new RpcError('not_found', 'This dish group is gone. Choose another group.', 404);
  const members = deps.store.listByGroup(groupId).sort((a, b) => a.dish_id.localeCompare(b.dish_id));
  const recipes = new Map<string, RecipeDefinition | null>();
  const recipeOf = (dish: Dish) => {
    if (!recipes.has(dish.recipe_id)) recipes.set(dish.recipe_id, deps.groupRecipeOf!(dish.recipe_id));
    return recipes.get(dish.recipe_id);
  };
  const describe = (dish: Dish): DishGroupMember => {
    const recipeName = recipeOf(dish)?.metadata?.name || dish.recipe_id;
    return {
      dish_id: dish.dish_id, name: dish.name || recipeName, recipe_name: recipeName,
      enabled: dish.enabled, is_main: dish.is_default,
    };
  };
  const revision = createHash('sha256').update(canonicalJsonString({
    group, members: members.map(dish => ({ dish, variables: recipeOf(dish)?.variables ?? null })),
  })).digest('hex');
  const declarations = members.map(dish => recipeOf(dish)?.variables ?? {});
  const settings: DishGroupSetting[] = [];
  for (const key of Object.keys(declarations[0] ?? {}).sort()) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) continue;
    const definitions = declarations.map(variables => Object.hasOwn(variables, key) ? definitionOf(key, variables[key]) : undefined);
    const first = definitions[0];
    if (!first || !definitions.every(definition => definition?.type === first.type)) continue;
    const options = first.options?.filter(option => definitions.every(definition => definition?.options?.includes(option)));
    if (options?.length === 0) continue;
    settings.push({ key, label: first.label, type: first.type, ...(options ? { options } : {}),
      value: scalar(group.config_overlay[key]),
      overrides: members.filter(dish => Object.hasOwn(dish.config_overlay, key))
        .map(dish => ({ dish_id: dish.dish_id, value: scalar(dish.config_overlay[key]) })) });
  }
  const candidates = deps.store.list().filter(dish => dish.group_id == null).map(dish => {
    const variables = recipeOf(dish)?.variables;
    const undeclared = undeclaredConfigArguments(variables, group.config_overlay)[0];
    const mismatch = Object.entries(group.config_overlay).find(([key, value]) => {
      const definition = definitionOf(key, variables?.[key]);
      return definition && value !== null && !accepts(definition, value);
    });
    const unavailable_reason = undeclared ? `Recipe does not declare ${undeclared.key}.`
      : mismatch ? `Recipe expects a different value for ${mismatch[0]}.` : undefined;
    return { ...describe(dish), ...(unavailable_reason ? { unavailable_reason } : {}) };
  });
  const view: DishGroupEditorState = {
    group_id: groupId, name: group.name, revision, members: members.map(describe), candidates, settings,
    // D-410 ruling 23, step 23b — where the group's workflow starts: the owner's choice, else its recipes' triggers'.
    workflow: {
      ...(group.workflow_entry !== undefined ? { entry: group.workflow_entry } : {}),
      default_entry: defaultWorkflowEntry(members.map(recipeOf)),
    },
  };
  return { group, members, view };
};

export const readDishGroupEditor = (deps: DishHandlerDeps, groupId: string): DishGroupEditorState => snapshot(deps, groupId).view;

export const changeDishGroupInEditor = (
  deps: DishHandlerDeps, request: DishGroupEditorChangeRequest,
  write: {
    group: (id: string, settings: Record<string, unknown>) => void;
    dish: (id: string, patch: { group_id?: string | null; config_overlay?: Record<string, unknown> }) =>
      { webhook_doors?: DishWebhookDoorChange[] };
    /** D-410 ruling 23, step 23b — the group's workflow entry; `null` clears it. */
    workflow: (id: string, entry: WorkflowEntry | null) => void;
  },
): DishGroupEditorState & { webhook_doors?: DishWebhookDoorChange[] } => {
  const { view, group, members } = snapshot(deps, request?.group_id);
  if (view.revision !== request.expected_revision) return changed();
  const change = request.change;
  if (!change || typeof change !== 'object') return invalid('Choose a dish group change.');
  let webhookDoors: DishWebhookDoorChange[] | undefined;
  switch (change.kind) {
    case 'membership': {
      if (typeof change.include !== 'boolean') return invalid('Choose whether to include this dish.');
      if (change.include) {
        const candidate = view.candidates.find(dish => dish.dish_id === change.dish_id);
        if (!candidate) return changed();
        if (candidate.unavailable_reason) return invalid(candidate.unavailable_reason);
      } else if (!members.some(dish => dish.dish_id === change.dish_id)) return changed();
      webhookDoors = write.dish(change.dish_id, { group_id: change.include ? group.group_id : null }).webhook_doors;
      break;
    }
    case 'setting': {
      const setting = view.settings.find(field => field.key === change.key);
      if (!setting) return invalid('Choose a setting shared by every member recipe.');
      if (change.value !== null && !accepts(setting, change.value)) return invalid('Enter a valid value for this setting.');
      const config = { ...group.config_overlay };
      if (change.value === null) delete config[setting.key];
      else config[setting.key] = change.value;
      for (const dish of members) {
        if (Object.hasOwn(dish.config_overlay, setting.key)) continue;
        const config_overlay = mergeRecipeConfigLayers({ bound_dish: { config_overlay: dish.config_overlay, group_overlay: config } });
        deps.unattendedSettings?.assertDish({ ...dish, group_id: undefined, config_overlay });
      }
      write.group(group.group_id, config);
      break;
    }
    case 'inherit': {
      const setting = view.settings.find(field => field.key === change.key);
      const dish = members.find(member => member.dish_id === change.dish_id);
      if (!setting || setting.value === undefined || !accepts(setting, setting.value) || !dish
        || !Object.hasOwn(dish.config_overlay, setting.key)) return changed();
      const config_overlay = { ...dish.config_overlay };
      delete config_overlay[setting.key];
      webhookDoors = write.dish(dish.dish_id, { config_overlay }).webhook_doors;
      break;
    }
    case 'workflow': {
      if (change.entry !== null && !isWorkflowEntry(change.entry)) return invalid('Choose where the group\'s workflow starts.');
      write.workflow(group.group_id, change.entry);
      break;
    }
    default: return invalid('Choose a dish group change.');
  }
  return { ...readDishGroupEditor(deps, group.group_id), ...(webhookDoors ? { webhook_doors: webhookDoors } : {}) };
};
