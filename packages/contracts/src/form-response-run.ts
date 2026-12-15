import {
  compileTriggerSugarEntry, FORM_RESPONSE_ON_SHORTHAND, matchesTriggerDispatchFilter, validateRecipeEventTriggerEntry,
} from './trigger-sugar.js';
import {
  FORM_RESPONSE_CREATED_EVENT_PATTERN, FORM_RESPONSE_EVENT_ENTITY_TYPE, FORM_RESPONSE_EVENT_PLATFORM, FORM_RESPONSE_EVENT_SLUG,
  type FormResponse, type FormResponseTriggerRecord,
} from './form-response.js';
import type { RecipeEventTrigger } from './recipe.js';

export type AcceptedFormResponseRouting = Pick<
  FormResponse, 'submission_id' | 'endpoint_id' | 'form_definition_id' | 'submitted_at' | 'accepted_at'
>;
export type FormResponseAutomationRunScope = 'current_response' | 'this_form' | 'all_forms';

const eventPayload = (response: AcceptedFormResponseRouting) => {
  const record: FormResponseTriggerRecord = {
    _id: response.submission_id, _collection: 'form_response', submission_id: response.submission_id,
    endpoint_id: response.endpoint_id, form_definition_id: response.form_definition_id,
    submitted_at: response.submitted_at, accepted_at: response.accepted_at,
  };
  return {
    record_id: response.submission_id, at: response.accepted_at, platform: FORM_RESPONSE_EVENT_PLATFORM,
    slug: FORM_RESPONSE_EVENT_SLUG, entity_type: FORM_RESPONSE_EVENT_ENTITY_TYPE, record,
  };
};

const triggerScope = (trigger: RecipeEventTrigger, response: AcceptedFormResponseRouting): FormResponseAutomationRunScope | null => {
  if (!trigger || typeof trigger !== 'object' || trigger.on !== FORM_RESPONSE_ON_SHORTHAND
    || validateRecipeEventTriggerEntry(trigger).length > 0) return null;
  const compiled = compileTriggerSugarEntry(trigger, []);
  if (!compiled?.some(subscription => subscription.pattern === FORM_RESPONSE_CREATED_EVENT_PATTERN
    && matchesTriggerDispatchFilter(subscription, eventPayload(response)))) return null;
  const where = trigger.where;
  if (where === undefined) return 'all_forms';
  if (!where || typeof where !== 'object' || Array.isArray(where)) return null;
  if (Object.keys(where).length === 0) return 'all_forms';

  for (const [field, expected] of Object.entries(where)) {
    const actual = field === 'id' ? response.submission_id
      : field === 'endpoint_id' ? response.endpoint_id : field === 'form_definition_id' ? response.form_definition_id : undefined;
    if (typeof expected !== 'string' || expected !== actual) return null;
  }
  return Object.keys(where).length === 1 && where.form_definition_id === response.form_definition_id
    ? 'this_form' : 'current_response';
};

/** Share the normal trigger match between the one-response picker and saved batches. */
export const matchFormResponseAutomation = (
  triggers: readonly RecipeEventTrigger[] | undefined, response: AcceptedFormResponseRouting,
): FormResponseAutomationRunScope | null => {
  if (!Array.isArray(triggers)) return null;
  let scope: FormResponseAutomationRunScope | null = null;
  for (const trigger of triggers) {
    const match = triggerScope(trigger, response);
    if (match === 'this_form') return match;
    if (match === 'all_forms' || scope === null) scope = match;
  }
  return scope;
};

/** A manual run receives the same routing data as the original event. Answer
 * values, visitor identity, and private metadata stay behind the normal read. */
export const buildFormResponseManualRunContext = (response: AcceptedFormResponseRouting): Record<string, unknown> => ({
  event: { topic: FORM_RESPONSE_CREATED_EVENT_PATTERN.split('.'), kind: 'created', payload: eventPayload(response) },
});
