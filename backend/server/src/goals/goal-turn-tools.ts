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

interface GoalFileSearch { readonly description: string; readonly args: Readonly<Record<string, string>> }
/** The searches of the files as a goal's turn reads them: what each says, and how it describes its arguments. Chat's look in the files of their
 *  conversation unless told otherwise, and say not to look further unasked. A goal's turn has no such files, and its owner opened all of theirs to
 *  it. LIVE, 2027-01-01: a model that left the scope out read that there was no such file, and asked its owner to send the list that lay there.
 *  ⚠ Model-facing: internal design notes. */
const GOAL_FILE_SEARCHES: ReadonlyMap<string, GoalFileSearch> = new Map<string, GoalFileSearch>([
  ['file.search', {
    description: 'Find the user\'s files by words of their name or folder: all they keep in Recued, in the folders it watches and in the places it is'
      + ' connected to (Dropbox, Drive, …). It tells what a file is (`file_id`, `filename`, `media_class`, `size_bytes`, `origin`, `scan_status`),'
      + ' never what is in it: open it with document.read. `origin: \'reception_drop\'` is a stranger\'s upload through the user\'s public form, and'
      + ' `scan_status: \'unscanned\'` means that nobody has checked it. `source_freshness` is the verdict for THIS read, one entry per place: when'
      + ' one is `stale` or `pending > 0`, a new file may not have landed yet, so do not say that it is not there.',
    args: { query: 'Words of the name and the folder, in any order; every one of them must be there. "Sandhurst invoice" finds `Sandhurst/invoice-10823.pdf`.'
      + ' Left out, it lists what is saved in Recued, newest first.' },
  }],
  ['document.search', {
    description: 'Find the user\'s saved files by words INSIDE them; file.search goes by their names. It prepares a few files at a time and returns'
      + ' literal excerpts with file and version. Continue with next_cursor and the same arguments for those still pending. Coverage names'
      + ' unreadable, pending and unsupported files: no match does not prove that they lack the text. Open a hit with document.read before you'
      + ' rely on it. Files that are only in a connected place are not downloaded.',
    args: { file_refs: 'Optional exact saved file references, to search these alone.',
      cursor: 'Copy next_cursor unchanged to prepare the next batch. Keep the same query, file_refs and converter.' },
  }],
]);

const fileSearchForGoal = (entry: ToolEntry): ToolEntry => {
  const own = GOAL_FILE_SEARCHES.get(entry.name);
  if (own === undefined) return entry;
  const schema = entry.arg_schema as { readonly properties?: Readonly<Record<string, Readonly<Record<string, unknown>>>> };
  const properties = Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([name]) => name !== 'scope')
    .map(([name, arg]) => [name, own.args[name] === undefined ? arg : { ...arg, description: own.args[name] }]));
  return { ...entry, description: own.description, arg_schema: { ...schema, properties } };
};

/** Such a search as it is made, whatever scope its model named. Nothing for any other tool. */
export const goalFileSearchArgs = (tool: string, args: Readonly<Record<string, unknown>>): Record<string, unknown> | undefined =>
  (GOAL_FILE_SEARCHES.has(tool) ? { ...args, scope: 'all' } : undefined);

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
    ...entries.filter((entry) => entry.name !== TOOLS_SEARCH_TOOL_NAME && !isGoalPackTool(goal, entry.name) && goalTurnAdmitsTool(goal, entry.name))
      .map(fileSearchForGoal),
    ...listed,
    ...(lookup !== undefined && listed.length < ordered.length ? [{ ...lookup, description: GOAL_LOOKUP_DESCRIPTION }] : []),
  ];
};
