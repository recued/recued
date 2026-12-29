/** D-419 slice 3 (§5.3, §5.8, §5.9) — a goal's own work in the owner's Chat: what Recued may be let read for one, how the AI
 *  sets it on a goal it drafts, what the owner's card says of it, and where it is once the goal runs.
 *
 *  ⛔ The AI only drafts it. What Recued would read by itself and how much it may work stand on the card, and nothing of it
 *  holds before the owner's yes.
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */

import {
  GOAL_TURNS_A_DAY, GOAL_TURNS_A_DAY_MAX, GOAL_USE_KINDS, goalHeldBackText, goalUsesNames, goalWorkStart,
  type GoalChoices, type GoalPackChoice, type GoalPage, type GoalUseKind, type GoalUses, type GoalWork,
} from '@recued/contracts';

import { goalDayText } from './goal-look.js';

/** What `goal.start` takes for it, besides `works` itself. */
const SET = ['waits_on', 'may_use', 'turns_a_day', 'past_turns'] as const;
export const GOAL_OWN_WORK_ARGS: readonly string[] = ['works', ...SET];

const KINDS: Readonly<Record<GoalUseKind, string>> = {
  mail: 'their email', calendar: 'their calendar', files: 'their files and documents', contacts: 'their contacts',
  web: 'the web, one question at a time, looked up by an AI that is given only the question',
};
const PICK_ACCOUNT = 'Several accounts are connected and none is its default: the user picks one in Packs first.';
const RESULTS_MAX = 5;

const given = (value: unknown): boolean => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0);
const ids = (list: readonly string[]): string => list.map((id) => `\`${id}\``).join(', ');

/** What a goal can be let use now. */
type Choosable = Pick<GoalChoices, 'packs' | 'web'>;

/** What `goal.read` lists for `may_use`. */
export const goalMayUseFacts = ({ packs, web }: Choosable): Record<string, unknown>[] => [
  ...GOAL_USE_KINDS.filter((kind) => kind !== 'web' || web === true).map((kind) => ({ id: kind, name: KINDS[kind] })),
  ...packs.map((one) => ({ id: one.pack, name: one.name, ...(one.pick_account === true ? { not_yet: PICK_ACCOUNT } : {}) })),
];

const usesFrom = (raw: unknown, { packs, web }: Choosable): { readonly uses: GoalUses } | { readonly why: string } => {
  if (!Array.isArray(raw)) return { why: '`may_use` lists ids from goal.read' };
  const kinds = new Set<GoalUseKind>(); const used = new Set<string>(); const unknown: string[] = [];
  for (const id of raw) {
    const kind = GOAL_USE_KINDS.find((one) => one === id);
    const named = packs.filter((one) => one.name === id);
    const pack = packs.find((one) => one.pack === id) ?? (named.length === 1 ? named[0] : undefined);
    if (kind === 'web' && web !== true) return { why: 'nothing here can search the web yet: the user adds a web search pack in Packs first' };
    if (kind !== undefined) kinds.add(kind);
    else if (pack === undefined) unknown.push(String(id).slice(0, 80));
    else if (pack.pick_account === true) return { why: `it cannot use ${pack.name} yet. ${PICK_ACCOUNT}` };
    else used.add(pack.pack);
  }
  return unknown.length > 0 ? { why: `\`may_use\` takes ids from goal.read, and these are not there: ${ids(unknown)}` }
    : { uses: { kinds: GOAL_USE_KINDS.filter((kind) => kinds.has(kind)), packs: [...used].sort() } };
};

/** Recued's own work on a goal as the AI set it, or what it has to put right. `parts`: what its number and its automations
 *  work with. */
export const goalOwnWorkFrom = (
  args: Readonly<Record<string, unknown>>, choices: GoalChoices, parts: readonly (GoalUses | undefined)[],
): { readonly work?: GoalWork } | { readonly why: string } => {
  if (given(args.works) && typeof args.works !== 'boolean') return { why: '`works` is false when they only want it watched, else left out' };
  if (args.works === false) {
    const set = SET.filter((key) => given(args[key]));
    return set.length === 0 ? {} : { why: `with \`works\` false Recued only watches the goal, so leave out ${ids(set)}, or leave out \`works\`` };
  }
  const start = goalWorkStart(choices, parts);
  const chosen = given(args.may_use) ? usesFrom(args.may_use, choices) : { uses: start.uses };
  if ('why' in chosen) return chosen;
  if (chosen.uses.kinds.length + chosen.uses.packs.length === 0) {
    // Whom it waits on is never only watched, so that way out is not offered: `goal.start` turns it down.
    return { why: given(args.waits_on)
      ? 'Recued would have nothing to keep after them with. Name in `may_use` what this goal needs, from goal.read\'s `may_use`: `mail` to write to them and read what they answer'
      : 'Recued would have nothing to read to work on it. Name in `may_use` what this goal needs, from goal.read\'s `may_use`; or set `works` to false when it only has to be watched' };
  }
  const turns = given(args.turns_a_day) ? Number(args.turns_a_day) : start.quota.turns;
  if (!Number.isInteger(turns) || turns < 1 || turns > GOAL_TURNS_A_DAY_MAX) return { why: `\`turns_a_day\` is a whole number from 1 to ${String(GOAL_TURNS_A_DAY_MAX)}; left out, it is ${String(GOAL_TURNS_A_DAY)}` };
  const past = given(args.past_turns) ? args.past_turns : start.quota.past;
  if (past !== 'ask' && past !== 'keep_going') return { why: '`past_turns` is `ask` or `keep_going`' };
  return { work: { ...start, uses: chosen.uses, quota: { turns, past } } };
};

/** What the owner's card says of it: how much it may work, and what it reads by itself. */
export const goalOwnWorkLines = (work: GoalWork | undefined, packs: readonly GoalPackChoice[]): { readonly work: string; readonly reads: readonly string[] } => {
  if (work === undefined) return { work: 'None: it only watches', reads: [] };
  const turns = `${String(work.quota.turns)} AI turn${work.quota.turns === 1 ? '' : 's'} a day`;
  return { work: work.quota.past === 'ask' ? `Up to ${turns}, then it asks you whether to go on` : `${turns}, and it goes on past them without asking`,
    reads: goalUsesNames(work.uses, packs) };
};

export const GOAL_ONLY_WATCHED = 'None: Recued only watches it.';
/** Said once beside the goals. Asked to tell a goal something, a model saved it to memory, which no goal reads (2026-12-23). */
export const GOAL_TOLD_HOW = 'Call `goal.tell` with its `id`. Recued shows the user the text and passes it on with their yes. A goal reads nothing you save elsewhere, such as in memory.';

/** Where its own work is, for a goal that runs. What it asked stands with everything that waits for the owner.
 *  ⚠ What comes next is a note its turn left, not a fact. */
export const goalOwnWorkFacts = ({ goal, work, reads }: GoalPage, zone: string): Record<string, unknown> => {
  if (goal.work === undefined || work === undefined) return { own_work: `${GOAL_ONLY_WATCHED} So nothing reads what the user would tell it. With Edit on its page they can let Recued work on it too.` };
  const { pointer, results } = work;
  const tasks = work.acts.filter((act) => act.kind === 'task' && act.state === 'waiting').map((act) => act.text);
  return { own_work: {
    now: goalHeldBackText(work) ?? (work.state === 'working' ? 'Working on it now.' : work.state === 'next' ? 'About to work on it.' : 'Waiting.'),
    // ⛔ Not that note with it: it was written before their answer and may still ask for it. Given both, a model tells them that
    // the goal waits for the yes they gave.
    ...(work.takes_up_by !== undefined ? { comes_next: `The user has answered something since its last turn. Recued takes that up when it works on this goal again, on ${goalDayText(work.takes_up_by, zone)} at the latest.` }
      : pointer === undefined ? {} : { its_note_of_what_comes_next: pointer.then,
        ...(pointer.waiting_for !== undefined ? { waits_for: pointer.waiting_for } : {}),
        ...(pointer.until !== undefined ? { looks_again: goalDayText(pointer.until, zone) } : {}) }),
    reads_by_itself: reads ?? [], ai_turns_today: `${String(work.turns_today)} of ${String(work.turns_allowed)}`,
    ...(tasks.length > 0 ? { tasks_it_gave_the_user: tasks } : {}),
    ...(results.length > 0 ? { prepared_on_its_page: results.slice(0, RESULTS_MAX).map((result) => result.title),
      ...(results.length > RESULTS_MAX ? { more_prepared: results.length - RESULTS_MAX } : {}) } : {}),
  } };
};
