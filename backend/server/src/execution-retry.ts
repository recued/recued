import {
  HIDDEN_SECRET_VALUE,
  deriveRecipeTargeting,
  isAssetDate,
  isEphemeralDishId,
  recipeMailboxSettings,
  withoutSecrets,
  type ExecutionPrepareRetryResponse,
  type RecipeDefinition,
  type VariableDefault,
} from '@recued/contracts';
import { isSecretShapedKey } from '@recued/ingredient-authoring';
import { hashRecipe } from '@recued/recipes';
import type { AuditEntry } from '@recued/storage';
import type { WsClient } from './ws-server.js';

/** A per-call gate can return the same error code after other steps ran. The
 * recipe-entry gate owns this error ID and writes it before entering the engine. */
export const ownerEntryRefusal = (run: AuditEntry, client?: WsClient): boolean => {
  if (!client?.instance_id || client.client_kind !== 'webclient' || run.trigger_source !== 'manual'
    || run.commit_status !== 'failed' || run.duration_ms !== 0 || run.recovered_from_run_id
    || run.checkpoint_id || run.ask_id || run.exchange_ref) return false;
  const source = run.execution_source;
  if (source?.channel !== 'user' || source.actor !== 'user_self' || source.contract_id
    || source.user_id !== (client.user_id ?? 'local')) return false;
  const [error] = run.errors ?? [];
  return (run.errors?.length ?? 0) === 1 && error?.code === 'RECIPE_POLICY_DENIED'
    && error.severity === 'fatal' && error.retryable === false && error.source?.recipe_id === run.recipe_id
    && typeof error.error_id === 'string' && error.error_id.startsWith('policy-') && error.error_id.endsWith(`-${run.recipe_id}`)
    && Array.isArray(error.details?.denials) && error.details.denials.length > 0;
};

type RetryValue = string | number | boolean;

/** ⛔ With the value too: `token_prefix` names no secret, and a whole token in it is one. */
const isSecret = (name: string, value: unknown): boolean =>
  isSecretShapedKey(name) || withoutSecrets(name, value) === HIDDEN_SECRET_VALUE;

const reusableValue = (key: string, definition: VariableDefault, value: unknown): value is RetryValue => {
  if (isSecret(key, value) || ['__proto__', 'prototype', 'constructor'].includes(key)) return false;
  if (typeof value !== 'string' && typeof value !== 'boolean' && typeof value !== 'number') return false;
  if (Array.isArray(definition)) return typeof value === 'string' && definition.includes(value);
  if (definition === null) return false;
  if (typeof definition !== 'object') {
    return typeof definition === typeof value && (typeof value !== 'number' || Number.isFinite(value));
  }
  const hint = definition;
  if (hint.page_binding || (typeof hint.label === 'string' && isSecret(hint.label.replace(/\s+/gu, '_'), value))) return false;
  switch (hint.type as string) {
    case 'boolean': return typeof value === 'boolean';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return typeof value === 'number' && Number.isSafeInteger(value);
    case 'enum': return typeof value === 'string' && Array.isArray(hint.options) && hint.options.includes(value);
    case 'date': return typeof value === 'string' && isAssetDate(value);
    case 'datetime': return typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/u.test(value) && Number.isFinite(Date.parse(value));
    case 'text':
    case 'string': return typeof value === 'string';
    default: return false;
  }
};

/** Resolves the installed recipe, with its standing dish when one was used. */
export type RetryRecipeReader = (recipeId: string, dishId?: string) => RecipeDefinition | null;

/** The audit also holds defaults as authored, internal keys and sensitive
 * values. Restore only values the current ordinary form can present. */
export const prepareRunRetry = (
  run: AuditEntry,
  readRecipe: RetryRecipeReader | undefined,
): ExecutionPrepareRetryResponse | null => {
  const dish_id = run.dish_id && !isEphemeralDishId(run.dish_id) ? run.dish_id : undefined;
  const recipe = readRecipe?.(run.recipe_id, dish_id);
  if (!recipe || recipe.recipe_id !== run.recipe_id || hashRecipe(recipe) !== run.recipe_hash
    || deriveRecipeTargeting(recipe).targets.some(target => target.kind !== 'config')) return null;

  const config: Record<string, RetryValue> = {};
  const snapshot = run.config_snapshot ?? {};
  const mailboxSettings = new Set(recipeMailboxSettings(recipe).map(setting => setting.key));
  for (const [key, definition] of Object.entries(recipe.variables ?? {})) {
    if (mailboxSettings.has(key) || !Object.hasOwn(snapshot, key)) continue;
    const value = snapshot[key];
    if (reusableValue(key, definition, value)) config[key] = value;
  }
  return Object.keys(config).length > 0
    ? { recipe_id: run.recipe_id, recipe_hash: run.recipe_hash, ...(dish_id ? { dish_id } : {}), config }
    : null;
};
