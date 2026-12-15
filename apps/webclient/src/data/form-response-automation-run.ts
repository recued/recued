import {
  matchFormResponseAutomation,
  type AcceptedFormResponseRouting,
  type FormResponseAutomationRunScope,
  type ServerRecipeListEntry,
} from '@recued/contracts';

export {
  buildFormResponseManualRunContext,
  type AcceptedFormResponseRouting,
  type FormResponseAutomationRunScope,
} from '@recued/contracts';

export interface FormResponseAutomationRunMatch {
  entry: ServerRecipeListEntry;
  scope: FormResponseAutomationRunScope;
}

export const findFormResponseAutomationsForResponse = (
  recipes: ReadonlyArray<ServerRecipeListEntry>,
  response: AcceptedFormResponseRouting,
): FormResponseAutomationRunMatch[] => recipes.flatMap(entry => {
  const scope = matchFormResponseAutomation(entry.recipe?.event_triggers, response);
  return scope === null ? [] : [{ entry, scope }];
});
