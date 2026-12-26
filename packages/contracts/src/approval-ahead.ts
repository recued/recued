/** D-420 §10 (Q2), amending D-402 §7.6 — "Always, for this recipe" given before anyone has run it.
 *
 *  A person's first use of every recipe that changes something asks the owner, and an update asks it all again: five
 *  people with eight such recipes are 40 questions, twice. So the same question is asked once, ahead of the run, in two
 *  places:
 *  - **a contract's page**, for the recipes turned on for it: each with what it does, as its first run would have said;
 *  - **one ask after an update**, for everyone whose recipes it changed: "Anna, Ben and 3 others run these 4 recipes
 *    without asking you. The Car Shop update changes them." **Keep letting them run**, or **Ask me again**.
 *
 *  What a yes gives is the ordinary standing "Always": the same row, for this version of the recipe, ended by the same
 *  "Stop allowing". Here are the words and the shapes both share.
 *
 *  Pure: no I/O, no clock. */

import { grantSwitchText } from './grant-switch-guide.js';
import { runQuestionLine, type RunQuestion } from './run-question.js';

/** A recipe that is turned on for a contract and would ask the owner before its first run. */
export interface ApprovalAhead {
  readonly recipe_id: string;
  readonly question: RunQuestion;
  /** What exactly was read: this version of the recipe, of those it runs, and what it does. A yes names it, so a recipe
   *  that changed while the owner was reading is never allowed unread. */
  readonly review_id: string;
}

/** What a contract's page offers to allow ahead. */
export interface ApprovalsAhead {
  /** Who would run them: the name its key has, else the contract's own. */
  readonly name: string;
  readonly recipes: readonly ApprovalAhead[];
}

const sentence = (text: string): string => (text === '' ? '' : `${text[0]!.toUpperCase()}${text.slice(1)}`);
const listed = (names: readonly string[]): string =>
  (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]!}`);
const quoted = (names: readonly string[]): string => listed(names.map((name) => `“${name}”`));

const switchesOffNote = (names: readonly string[]): string[] => (names.length === 0 ? []
  : [`${quoted(names)} ${names.length === 1 ? 'is' : 'are'} off for this contract, so a step that needs ${names.length === 1 ? 'it' : 'one of them'} is refused. Turn it on under the recipe.`]);

/** What a recipe does without asking, once it may: "Add a visit; send an email to the customer." */
export const approvalAheadDoes = (question: Pick<RunQuestion, 'covers'>): string =>
  (question.covers.length === 0 ? '' : `${sentence(question.covers.map(runQuestionLine).join('; '))}.`);

/** What else its question says, a line each: the switches it needs that are off (a yes turns none on), the recipes it runs,
 *  what still asks whatever the answer, a secret it types, what its AI decides, what it saves. Nothing for a recipe that
 *  only does what `approvalAheadDoes` says. */
export const approvalAheadNotes = (question: RunQuestion): string[] => [
  ...switchesOffNote((question.switches_off ?? []).flatMap((entry) => grantSwitchText(entry)?.title ?? [])),
  ...(question.runs_also !== undefined && question.runs_also.length > 0 ? [`It also runs ${quoted(question.runs_also)}.`] : []),
  ...(question.still.length > 0 ? [`It still asks you before: ${question.still.map(runQuestionLine).join('; ')}.`] : []),
  ...(question.secrets.length > 0 ? [`It asks for your ${listed(question.secrets)} at its step, unless Recued already holds it.`] : []),
  ...(question.ai ? ['Its AI decides what it writes. What it reads goes to your AI models.'] : []),
  ...(question.saves_files > 0
    ? [`It saves ${question.saves_files === 1 ? '1 downloaded file' : `${String(question.saves_files)} downloaded files`} to your files.`] : []),
];

/** The bar on a contract's page: how many of its recipes would ask before their first run. */
export const approvalsAheadBar = (name: string, recipes: readonly ApprovalAhead[]): string => (recipes.length === 1
  ? `“${recipes[0]!.question.recipe_name}” asks you the first time ${name} runs it.`
  : `${String(recipes.length)} recipes ask you the first time ${name} runs them.`);

/** The ask after an update: its handler kind and its two answers. Labels stay within Slack's 75 characters. */
export const UPDATE_APPROVALS_ASK_KIND = 'preapprovals_after_update';
export const UPDATE_APPROVALS_KEEP = 'keep';
export const UPDATE_APPROVALS_ASK_AGAIN = 'ask_again';
export const updateApprovalsOptions = (recipes: number): ReadonlyArray<{ readonly id: string; readonly label: string }> => [
  { id: UPDATE_APPROVALS_KEEP, label: recipes === 1 ? 'Keep letting it run' : 'Keep letting them run' },
  { id: UPDATE_APPROVALS_ASK_AGAIN, label: 'Ask me again' },
];

/** One recipe an update changed, that somebody runs without asking. */
export interface UpdatedApproval {
  readonly question: RunQuestion;
  /** Who runs it without asking, by name. */
  readonly who: readonly string[];
  /** The things it does now that it did not do in the version the owner allowed, as its lines say them. */
  readonly added: readonly string[];
}

/** "Anna"; "Anna and Ben"; "Anna, Ben and 3 others": two by name once there are more than three. */
export const peopleSaid = (names: readonly string[]): string =>
  (names.length <= 3 ? listed(names) : `${names.slice(0, 2).join(', ')} and ${String(names.length - 2)} others`);

/** Everyone the question is about, whoever runs the most of these recipes first: past three, only two are named. */
const everyone = (recipes: readonly UpdatedApproval[]): string[] => {
  const runs = new Map<string, number>();
  for (const name of recipes.flatMap((recipe) => recipe.who)) runs.set(name, (runs.get(name) ?? 0) + 1);
  return [...runs].sort(([, a], [, b]) => b - a).map(([name]) => name);
};

/** "The Car Shop update changes"; "The Shop App and Car Shop updates change", for two the owner made before answering. */
const updatesSaid = (updated: readonly string[]): string =>
  `The ${listed(updated)} ${updated.length === 1 ? 'update changes' : 'updates change'}`;

export const updateApprovalsTitle = (updated: readonly string[], recipes: readonly UpdatedApproval[]): string =>
  `${updatesSaid(updated)} ${recipes.length === 1 ? `“${recipes[0]!.question.recipe_name}”`
    : `${String(recipes.length)} recipes that run without asking you`}`;

/** The ask's text. `room`: the most a message may hold; what does not fit is counted, and read in the app. */
export const updateApprovalsText = (updated: readonly string[], recipes: readonly UpdatedApproval[], room?: number): string => {
  const names = everyone(recipes), one = recipes.length === 1;
  const who = `${peopleSaid(names)} ${names.length === 1 ? 'runs' : 'run'} ${one ? `“${recipes[0]!.question.recipe_name}”`
    : `these ${String(recipes.length)} recipes`} without asking you. ${updatesSaid(updated)} ${one ? 'it' : 'them'}.`;
  const wait = `Until you answer, ${one ? 'it waits' : 'each of them waits'} for you the next time somebody runs it.`;
  // Who runs which, said only where it differs.
  const alike = recipes.every((recipe) => recipe.who.length === names.length);
  const line = (recipe: UpdatedApproval): string => [
    `${one ? 'It does this' : recipe.question.recipe_name}${alike ? '' : ` (${peopleSaid(recipe.who)})`}: ${approvalAheadDoes(recipe.question)}`,
    ...(recipe.added.length > 0 ? [`New in this update: ${recipe.added.join('; ')}.`] : []),
    ...approvalAheadNotes(recipe.question),
  ].join(' ');
  // What is new is read first, on a small message too.
  const lines = [...recipes].sort((a, b) => Number(b.added.length > 0) - Number(a.added.length > 0)).map(line);
  const whole = (shown: readonly string[]): string => {
    const left = lines.length - shown.length;
    return [who, ...(shown.length > 0 ? [shown.map((each) => `- ${each}`).join('\n')] : []),
      ...(left > 0 ? [`${shown.length > 0 ? `And ${String(left)} more: read` : 'Read'} what ${left === 1 ? 'it does' : 'they do'} in Recued.`] : []), wait].join('\n\n');
  };
  if (room === undefined) return whole(lines);
  let shown = lines.length;
  while (shown > 0 && whole(lines.slice(0, shown)).length > room) shown -= 1;
  return whole(lines.slice(0, shown));
};
