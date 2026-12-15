/** D-410 slice 4a, part 2 — a pack update that lets a recipe the owner already has be an AI automation says what
 *  switching over would change (§1.2; ruling 15). Applying the update changes no dish: each keeps today's rules, its
 *  pre-approvals and grants included, until the owner switches it over on the Automation page, where it starts in
 *  rehearsal. A dish added once it is applied starts switched over, and switching it on asks where its AI runs. */
import { recipeAiAutomationWorks, type PackUpdateView } from '@recued/contracts';

export const PACK_UPDATE_AI_AUTOMATION_ATTR = 'data-pack-update-ai-automation';

const nameOf = (recipe: unknown, fallback: string): string => {
  const metadata = recipe !== null && typeof recipe === 'object' ? (recipe as { metadata?: unknown }).metadata : undefined;
  const name = metadata !== null && typeof metadata === 'object' ? (metadata as { name?: unknown }).name : undefined;
  return typeof name === 'string' && name.trim() !== '' ? name.trim() : fallback;
};

/** By name, the recipes the owner already has that did not declare support and do in this update. A recipe the update
 *  brings in new is not among them: switching it on asks where its AI runs. */
export const recipesGainingAiAutomation = (candidate: Pick<NonNullable<PackUpdateView['candidate']>, 'recipes'>): string[] =>
  candidate.recipes
    .filter((recipe) => recipe.before !== null && recipeAiAutomationWorks(recipe.before) !== 'mail'
      && recipeAiAutomationWorks(recipe.after) === 'mail')
    .map((recipe) => nameOf(recipe.after, recipe.recipe_id));

const listed = (names: readonly string[]): string =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]!}`;

/** What applying the update leaves as it is, and what switching over would change. */
export const packUpdateAiAutomationWords = (names: readonly string[]): { readonly lead: string; readonly changes: readonly string[] } => {
  const one = names.length === 1;
  return {
    lead: `${listed(names)} can now ${one ? 'be an AI automation' : 'each be an AI automation'}. Applying this switches `
      + `none of ${one ? 'its' : 'their'} dishes over: each keeps today's rules, its pre-approvals and grants included, `
      + 'until you switch it over on the Automation page. A dish you add once it is applied starts switched over, and '
      + 'asks you where its AI runs. Switched over:',
    changes: [
      'the emails it works go to the AI model you choose for it;',
      'its AI reads and rates each email that comes in, and works it as a case, in rehearsal first, where every '
        + 'action asks you;',
      'its triggers\' pre-approvals are no longer asked inside it: its grid decides each action.',
    ],
  };
};

/** The notice, or null when the update lets no recipe the owner has be an AI automation. */
export const renderPackUpdateAiAutomation = (doc: Document, names: readonly string[]): HTMLElement | null => {
  if (names.length === 0) return null;
  const words = packUpdateAiAutomationWords(names);
  const box = doc.createElement('div');
  box.setAttribute(PACK_UPDATE_AI_AUTOMATION_ATTR, '');
  const lead = doc.createElement('p');
  lead.textContent = words.lead;
  const changes = doc.createElement('ul');
  for (const change of words.changes) {
    const item = doc.createElement('li');
    item.textContent = change;
    changes.append(item);
  }
  box.append(lead, changes);
  return box;
};
