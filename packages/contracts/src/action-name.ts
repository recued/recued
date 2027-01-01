/** What an action is called where only its id is known. One of Recued's own by its switch's title ("Send an email"), asked for by
 *  its op or by its ingredient; one of an app's pack in the words of its id ("Void invoice · QuickBooks Accounting"). Undefined
 *  for what is neither. ⚠ A connected program's tool has a name of its own: ask `madePackTool` first. */
import { grantSwitchText } from './grant-switch-guide.js';
import { madePackTool } from './ingredient.js';
import { kernelOpNamed } from './kernel-op-terms.js';
import { packActionName } from './operation-phrase.js';

export const actionNameFromId = (id: string): string | undefined =>
  kernelOpNamed(id) === undefined ? packActionName(id) : ownStepName(id);

/** Whether a name in words says that something is gone afterwards: "Delete contact · HubSpot", or `delete_page`, a connected
 *  program's own. 2026-12-30: the strictest level also holds what stops, pauses, cancels, pays or sends, 1,854 of the packs' 4,321
 *  actions on it, and each of their questions said "This permanently removes data and cannot be undone". ⛔ Only the name decides:
 *  whatever is not called so gets the words that are true for all of them. */
export const nameSaysItDeletes = (name: string): boolean => /^(?:delete|erase|wipe)(?![a-z])/iu.test(name);

/** What a step of Recued's own is called, by its op or its ingredient: its switch's title, "Change a calendar event". ⛔ Not its
 *  manifest's name, which is written for whoever builds recipes: "Patch an event on a warehouse calendar collection". */
export const ownStepName = (opOrIngredient: string): string | undefined => {
  const own = kernelOpNamed(opOrIngredient);
  return own && grantSwitchText(own.op)?.title;
};

/** The same for a list or a sentence, a connected program's tool by its own name too. What nothing names keeps its id. ⚠ Two
 *  actions of an app can share their words, mostly two versions of one: where the owner sets a rule, its id stands beside. */
export const actionNameOrId = (id: string): string => madePackTool(id) ?? actionNameFromId(id) ?? id;
