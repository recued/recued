/** D-419 slice 3 — the tools a goal's turn is offered (D-419 §5.8): its own, those of what its owner ticked,
 *  and what it uses the packs they ticked with, in full, so its turn spends no round on finding them.
 *
 *  ⛔ Presentation only. What a turn may call is read again at its dispatch, from its source and from the goal as it is then
 *  (`goal-tools.ts`). */

import { goalOnlyToolEntriesFor, goalTurnAdmitsTool, isGoalPackTool, type GoalSourceContext, type ToolEntry } from '@recued/contracts';

import { TOOLS_SEARCH_TOOL_NAME } from '../chat-tools-search-name.js';
import { rawOpEntryForGoal } from '../raw-op-tool-catalog.js';

/** How much of its packs a goal's turn is given in full; it looks the rest up. ⚠ Not measured: most packs have fewer, and a
 *  goal uses one or two of them. */
export const GOAL_OPERATIONS_LISTED = 30;

/** The lookup as a goal's turn reads it: the stock one speaks of recipes, which a goal does not run. ⚠ Model-facing:
 *  internal design notes. */
export const GOAL_LOOKUP_DESCRIPTION = 'Find an action of the user\'s apps and records that your list leaves out. Give a few words for what you need.'
  + ' You get its name and its arguments, and can then call it by that name.';

/** `entries`: what the owner's own turn could be offered, already without what they turned off for their AI. `reads`: whether
 *  a recipe is one the turn may read with, as proven when it began. Those come first: each answers a question its pack's
 *  author wrote it for, where an action gives rows. */
export const goalTurnTools = (goal: GoalSourceContext, entries: readonly ToolEntry[], reads: (tool: string) => boolean): ToolEntry[] => {
  // A question is looked up with what only reads, listed whole: that turn can search for no other action.
  const looksUp = goal.looks_up === true;
  const lookup = looksUp ? undefined : entries.find((entry) => entry.name === TOOLS_SEARCH_TOOL_NAME);
  const recipes = entries.filter((entry) => reads(entry.name));
  const actions = entries.filter((entry) => isGoalPackTool(goal, entry.name)).map(rawOpEntryForGoal);
  const ordered = [...recipes, ...actions.filter((entry) => entry.classification === 'read'), ...(looksUp ? [] : actions.filter((entry) => entry.classification !== 'read'))];
  const listed = lookup === undefined ? ordered : ordered.slice(0, GOAL_OPERATIONS_LISTED);
  return [
    ...goalOnlyToolEntriesFor(goal),
    ...entries.filter((entry) => entry.name !== TOOLS_SEARCH_TOOL_NAME && !isGoalPackTool(goal, entry.name) && goalTurnAdmitsTool(goal, entry.name)),
    ...listed,
    ...(lookup !== undefined && listed.length < ordered.length ? [{ ...lookup, description: GOAL_LOOKUP_DESCRIPTION }] : []),
  ];
};
