/** D-419 slice 3 (§5.3, §5.8, §5.9) — a goal's own work in the owner's Chat: what Recued may be let read for one, how the AI
 *  sets it on a goal it drafts, what the owner's card says of it, and where it is once the goal runs.
 *
 *  🔑 WHAT A GOAL MAY READ IS WHAT ITS OWNER NAMES (§5.13, 2026-12-31): as they set it up, and as they tell it something once
 *  it runs. It is ticked for them, so it is a limit Recued keeps and not a request to an AI. By the same rule in both tools.
 *
 *  ⛔ The AI only drafts it. What Recued would read by itself and how much it may work stand on the card, and nothing of it
 *  holds before the owner's yes.
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */

import {
  GOAL_TURNS_A_DAY, GOAL_TURNS_A_DAY_MAX, GOAL_USES_NOTHING, GOAL_USE_KINDS, GOAL_USE_WORDS, goalHeldBackText, goalUsesAll, goalUsesBeyond, goalUsesEmpty,
  goalUsesKnown, goalUsesNames, goalUsesTogether, goalWorkStart,
  type GoalChoices, type GoalPackChoice, type GoalPage, type GoalUseKind, type GoalUses, type GoalWork,
} from '@recued/contracts';

import { goalDayText } from './goal-look.js';
import { listed } from './goal-turn-text.js';

/** What `goal.start` takes for it, besides `works` itself. */
const SET = ['waits_on', 'may_use', 'may_not_use', 'turns_a_day', 'past_turns'] as const;
export const GOAL_OWN_WORK_ARGS: readonly string[] = ['works', ...SET];

const KINDS: Readonly<Record<GoalUseKind, string>> = {
  mail: 'their email', calendar: 'their calendar', files: 'their files and documents', contacts: 'their contacts',
  web: 'the web, one question at a time, looked up by an AI that is given only the question',
};
const PICK_ACCOUNT = 'Several accounts are connected and none is its default: the user picks one in Packs first.';
const NO_WEB = 'Nothing here can search the web yet: the user adds a web search pack in Packs first.';
const RESULTS_MAX = 5;

const given = (value: unknown): boolean => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0);
const ids = (list: readonly string[]): string => list.map((id) => `\`${id}\``).join(', ');

/** What a goal can be let use now. */
type Choosable = Pick<GoalChoices, 'packs' | 'web'>;

/** All of it but the web, as one id beside the others. ⛔ LIVE, 2026-12-31: told to look "through everything you can read", a model
 *  named the four kinds and none of the packs, 4 of 4. */
const EVERYTHING = 'everything';
/** What `goal.read` lists for `may_use`. ⛔ The web also where nothing can search it. LIVE, 2026-12-31: asked for the web and given no id
 *  for it, a model named `everything` instead, and its card would have opened all the rest. */
export const goalMayUseFacts = ({ packs, web }: Choosable): Record<string, unknown>[] => [
  { id: EVERYTHING, name: 'all of these but the web' },
  ...GOAL_USE_KINDS.map((kind) => ({ id: kind, name: KINDS[kind], ...(kind === 'web' && web !== true ? { not_yet: NO_WEB } : {}) })),
  ...packs.map((one) => ({ id: one.pack, name: one.name, ...(one.pick_account === true ? { not_yet: PICK_ACCOUNT } : {}) })),
];

/** One of the two lists, by the ids `goal.read` gives; a name that only one pack has does as well. Left out, it names nothing. */
const named = (key: 'may_use' | 'may_not_use', raw: unknown, { packs, web }: Choosable): { readonly uses: GoalUses; readonly everything: boolean } | { readonly why: string } => {
  if (!given(raw)) return { uses: GOAL_USES_NOTHING, everything: false };
  if (!Array.isArray(raw)) return { why: `\`${key}\` lists ids from goal.read` };
  const kinds = new Set<GoalUseKind>(); const used = new Set<string>(); const unknown: string[] = []; const opens = key === 'may_use';
  for (const id of raw.filter((each) => each !== EVERYTHING)) {
    const kind = GOAL_USE_KINDS.find((one) => one === id);
    const called = packs.filter((one) => one.name === id);
    const pack = packs.find((one) => one.pack === id) ?? (called.length === 1 ? called[0] : undefined);
    if (opens && kind === 'web' && web !== true) return { why: `it cannot use the web yet. ${NO_WEB}` };
    if (kind !== undefined) kinds.add(kind);
    else if (pack === undefined) unknown.push(String(id).slice(0, 80));
    else if (opens && pack.pick_account === true) return { why: `it cannot use ${pack.name} yet. ${PICK_ACCOUNT}` };
    else used.add(pack.pack);
  }
  return unknown.length > 0 ? { why: `\`${key}\` takes ids from goal.read, and these are not there: ${ids(unknown)}` }
    : { uses: { kinds: GOAL_USE_KINDS.filter((kind) => kinds.has(kind)), packs: [...used].sort() }, everything: raw.includes(EVERYTHING) };
};
/** What a goal may read as its owner said it: what it has, with what they named and without what they ruled out. A name counts
 *  for more than `everything`, so "everything but my contacts" and "only my mail" are each said with the two lists. */
export const goalUsesSaid = (args: Readonly<Record<string, unknown>>, choices: Choosable, has: GoalUses): { readonly uses: GoalUses } | { readonly why: string } => {
  const may = named('may_use', args.may_use, choices); if ('why' in may) return may;
  const not = named('may_not_use', args.may_not_use, choices); if ('why' in not) return not;
  const out = new Set<string>([...not.uses.kinds, ...not.uses.packs]);
  const both = [...may.uses.kinds, ...may.uses.packs, ...(may.everything ? [EVERYTHING] : [])].filter((id) => out.has(id) || (id === EVERYTHING && not.everything));
  if (both.length > 0) return { why: `${ids(both)} cannot be in both \`may_use\` and \`may_not_use\`` };
  const { kinds, packs } = goalUsesTogether([not.everything ? undefined : has, may.everything ? goalUsesAll(choices.packs) : undefined, may.uses]);
  return { uses: { kinds: kinds.filter((kind) => !out.has(kind)), packs: packs.filter((pack) => !out.has(pack)) } };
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
  // What its number and its automations work with stays beside what they name: without it, the goal could not read what it is about.
  // An open goal has no such thing, and reads what they name and nothing else.
  const open = goalUsesEmpty(goalUsesKnown(choices.packs, parts));
  const chosen = goalUsesSaid(args, choices, open && given(args.may_use) ? GOAL_USES_NOTHING : start.uses);
  if ('why' in chosen) return chosen;
  // ⛔ No word of `works`: false here. Offered as the way out, a model took it, and the owner got a goal nobody works on (2 of 4, 2026-12-31).
  if (goalUsesEmpty(chosen.uses)) return { why: '`may_not_use` leaves Recued nothing to read to work on it. Ask the user where it may look, and name that in `may_use`' };
  const turns = given(args.turns_a_day) ? Number(args.turns_a_day) : start.quota.turns;
  if (!Number.isInteger(turns) || turns < 1 || turns > GOAL_TURNS_A_DAY_MAX) return { why: `\`turns_a_day\` is a whole number from 1 to ${String(GOAL_TURNS_A_DAY_MAX)}; left out, it is ${String(GOAL_TURNS_A_DAY)}` };
  const past = given(args.past_turns) ? args.past_turns : start.quota.past;
  if (past !== 'ask' && past !== 'keep_going') return { why: '`past_turns` is `ask` or `keep_going`' };
  return { work: { ...start, uses: chosen.uses, quota: { turns, past } } };
};

/** Writing comes with reading the answers (§5.8). */
const NO_EMAILS = ' (so it writes no emails)';
/** The most packs a card names one by one. ⛔ LIVE, 2027-01-01: for an owner with 28 apps it named 72 packs in one line, which nobody
 *  reads before they say yes. */
const PACKS_NAMED = 8;
const without = (packs: readonly GoalPackChoice[], some: readonly string[]): GoalPackChoice[] => packs.filter((one) => !some.includes(one.pack));
/** Many packs as a card says them: as all of the owner's, with the few that are not among them by name. Nothing where neither are few.
 *  In brackets: a messenger's card joins its lines with commas. */
const mostPacks = (some: readonly string[], packs: readonly GoalPackChoice[]): string | undefined => {
  const rest = without(packs, some).map((one) => one.name);
  return rest.length === 0 ? 'All your packs' : rest.length <= PACKS_NAMED ? `All your packs (except ${listed(rest)})` : undefined;
};
/** What a goal reads, each pack by its name while they are few. ⛔ Where many are in it and many are not, they are named too: the
 *  owner says yes to these. */
const readNames = (uses: GoalUses, packs: readonly GoalPackChoice[]): string[] => {
  const most = uses.packs.length <= PACKS_NAMED ? undefined : mostPacks(uses.packs, packs);
  return most === undefined ? goalUsesNames(uses, packs) : [...goalUsesNames({ kinds: uses.kinds, packs: [] }, packs), most];
};
/** All there is to read, said as that, over what it is. ⛔ LIVE, 2027-01-01: told "look in my files too", an AI asked to open everything
 *  (2 of 14), and the names on the card looked like those of any other goal. */
const everythingName = (uses: GoalUses, packs: readonly GoalPackChoice[]): string | undefined => {
  const all = goalUsesAll(packs); const left = goalUsesBeyond(all, uses); if (!goalUsesEmpty(left)) return undefined;
  const names = readNames(all, packs).map((name) => name.replace(/^Your /u, 'your ').replace(/^All your packs(?: \((?<but>.+)\))?$/u, (_, but?: string) => `all your packs${but === undefined ? '' : ` ${but}`}`));
  return `Everything ${uses.kinds.includes('web') ? 'and' : 'but'} the web (${listed(names)})`;
};
/** What a goal could be let read and is not: who knows better sees it before they say yes (§5.13). */
const closedNames = (uses: GoalUses, { packs, web }: Choosable): string[] => {
  const left = without(packs, uses.packs);
  return [...GOAL_USE_KINDS.filter((kind) => !uses.kinds.includes(kind) && (kind !== 'web' || web === true)).map((kind) => `${GOAL_USE_WORDS[kind]}${kind === 'mail' ? NO_EMAILS : ''}`),
    ...(left.length <= PACKS_NAMED ? left.map((one) => `${one.name}${one.pick_account === true ? ' (choose its default account in Packs first)' : ''}`)
      : [mostPacks(left.map((one) => one.pack), packs) ?? `Your other ${String(left.length)} packs`])];
};
/** What the owner's card says of it: how much it may work, what it reads by itself and what it does not. */
export const goalOwnWorkLines = (work: GoalWork | undefined, choices: Choosable): { readonly work: string; readonly reads: readonly string[]; readonly closed: readonly string[] } => {
  if (work === undefined) return { work: 'None: it only watches', reads: [], closed: [] };
  const turns = `${String(work.quota.turns)} AI turn${work.quota.turns === 1 ? '' : 's'} a day`;
  return { work: work.quota.past === 'ask' ? `Up to ${turns}, then it asks you whether to go on` : `${turns}, and it goes on past them without asking`,
    reads: [everythingName(work.uses, choices.packs) ?? readNames(work.uses, choices.packs)].flat(), closed: closedNames(work.uses, choices) };
};
/** What their words change of what a goal that runs may read, as the card for them says it. Where many packs change at once it says
 *  how they stand then: all that it may read, or all that it may not. */
export const goalReadsChange = (work: GoalWork, uses: GoalUses, { packs }: Choosable): { readonly opens: readonly string[]; readonly closes: readonly string[] } => {
  const opens = goalUsesBeyond(uses, work.uses); const closes = goalUsesBeyond(work.uses, uses);
  const all = opens.kinds.length + opens.packs.length > 1 ? everythingName(uses, packs) : undefined;
  return {
    opens: all !== undefined ? [all] : readNames(opens.packs.length <= PACKS_NAMED ? opens : { kinds: opens.kinds, packs: uses.packs }, packs),
    // No email wakes a goal that may not read their mail.
    closes: readNames(closes.packs.length <= PACKS_NAMED ? closes : { kinds: closes.kinds, packs: without(packs, uses.packs).map((one) => one.pack) }, packs).map((name) => (name !== GOAL_USE_WORDS.mail ? name
      : `${name}${work.wakes_on === undefined ? NO_EMAILS : ' (so it writes no emails, and no email starts its work)'}`)),
  };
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
