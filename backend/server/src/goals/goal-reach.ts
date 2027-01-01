/** D-419 §5.2 — how near a goal can still come by its last day, where that is not all the way.
 *
 *  A turn says with its end what of the rest cannot come in time, and why; the sum is the server's. ⛔ LIVE, 2026-12-24: of
 *  2,400 USD that could not come before the last day, the AI wrote "the most this goal can come down to is 2,690 USD", which
 *  is what still could; and once that stood on its page, the turns after it wrote it again. So the server also looks for that
 *  figure in what a turn kept ({@link wrongWayRound}). */

import {
  GOAL_OUT_OF_REACH_MAX, GOAL_WHY_MAX, goalAmountText, isYesNoGoal, type Goal, type GoalAtBest, type GoalOutOfReach, type GoalStanding,
} from '@recued/contracts';

import { goalPace, goalTargetMet, type GoalStill } from './goal-standing.js';

const exact = (value: number): number => Math.round(value * 1e6) / 1e6;
const sum = (said: readonly GoalOutOfReach[]): number => exact(said.reduce((total, one) => total + (one.amount ?? 0), 0));

/** Nothing once its number is nearer than that: what was said did not hold. */
export const goalAtBest = (goal: Goal, { kind, now }: GoalStanding, said: readonly GoalOutOfReach[] | undefined): GoalAtBest | undefined => {
  if (goal.state !== 'running' || goal.work === undefined || said === undefined || said.length === 0 || kind === 'reached' || kind === 'over') return undefined;
  const why = [...said].sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0)).map((one) => one.why);
  if (isYesNoGoal(goal)) return { why };
  const value = exact(goal.target.value + (goal.target.way === 'down' ? sum(said) : -sum(said)));
  return now !== undefined && now.value !== value && goalTargetMet({ ...goal.target, value }, now.value) ? undefined : { value, why };
};
/** Where it stands with that. Its pace goes to how near it can still come. ⛔ LIVE, 2026-12-25: held to the 0 that a goal had
 *  said the day before it could not reach, it fell behind on Christmas morning, and a turn with nothing to do asked for an email
 *  that its owner had ruled out. */
export const withAtBest = (goal: Goal, standing: GoalStanding, said: readonly GoalOutOfReach[] | undefined, timeZone: string, quiet?: GoalStill): GoalStanding => {
  const at_best = goalAtBest(goal, standing, said); const { from, now } = standing;
  return at_best === undefined ? standing
    : { ...standing, ...(at_best.value !== undefined && from !== undefined && now !== undefined ? goalPace(goal, { from, now }, at_best.value, timeZone, quiet) : {}), at_best };
};

/** The least amount that is looked for in a text: a smaller one stands in any page, as a day or a count. */
const NAMED_MIN = 100;
/** Whether a text names an amount, however it writes one: "2,690", "2.690,00", "2 690". */
export const namesAmount = (text: string, value: number): boolean => {
  const [whole = '', cents = ''] = value.toFixed(2).split('.');
  const digits = whole.replace(/\B(?=(?:\d{3})+$)/gu, '[.,\'’\\s]?');
  return new RegExp(`(?<![\\d.,])${digits}${cents === '00' ? '(?:[.,]00?)?' : `[.,]${cents.replace(/0$/u, '0?')}`}(?![.,]?\\d)`, 'u').test(text);
};
/** The amounts a sentence names, in its order: not the number in "INV-2031". */
const amountsIn = (sentence: string): number[] =>
  [...sentence.matchAll(/(?<![\p{L}\d.,-])(\d{1,3}(?:[.,'’\s]\d{3})+|\d+)(?:[.,](\d{1,2}))?(?!\d)/gu)]
    .map(([, whole = '', cents = '0']) => Number(`${whole.replace(/\D/gu, '')}.${cents}`));
/** Whether a sentence has an amount beside the parts that add up to it: "625, 640 and 320, which is 1,585 in all". */
export const addsUp = (sentence: string, value: number): boolean => {
  const parts = amountsIn(sentence).filter((one) => one < value);
  return parts.some((_part, from) => {
    let total = 0;
    return parts.slice(from).some((one) => { total = exact(total + one); return total === value; });
  });
};
export const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?…。！？][)\]*_"”’»]*)\s+|\n+/u);

/** What a goal's record has of its own earlier pages and notes: an amount there is one it wrote, not one it read. One in a task
 *  it gave counts, since its owner was sent to look for it. */
export const OWN_WORDS: ReadonlySet<string> = new Set(['note_from_your_last_turn', 'results_you_kept', 'lately']);
/** Whether an amount stands in something a turn read, as a number, as a book writes one ("1250.5000") or in words: what is left
 *  of one invoice, what a client writes that they paid. */
export const readsAmount = (read: unknown, value: number): boolean => {
  if (typeof read === 'number') return exact(read) === value;
  if (typeof read === 'string') return /^\d+(?:\.\d+)?$/u.test(read) ? exact(Number(read)) === value : amountsIn(read).includes(value);
  if (Array.isArray(read)) return read.some((one) => readsAmount(one, value));
  return read !== null && typeof read === 'object' && Object.entries(read).some(([key, one]) => !OWN_WORDS.has(key) && readsAmount(one, value));
};

/** What can still come in, where one of these texts names it on a goal that comes down: the figure its AI took for how near
 *  the goal can come. A sentence that has the parts beside it says what they come to, and is right. ⛔ LIVE, 2026-12-24: such
 *  a sentence was stopped, and its AI took it out. Told to leave it when it is right, 23 of 24 wrote their page again all the
 *  same. Of 85 sentences that had it the wrong way round, one had the parts beside it.
 *
 *  `stands`: whether the turn read that amount somewhere. Then it is somebody's own amount and no sum of its AI's. ⛔ LIVE,
 *  2026-12-26: with one payment left that could still come, its amount was the figure. All four turns that wrote a page that
 *  morning were stopped, none of them wrong, and three pages lost what their owner had to look for in the bank. */
export const wrongWayRound = (goal: Pick<Goal, 'target'>, { now }: GoalStanding, best: number | undefined, texts: readonly string[], stands: (amount: number) => boolean): number | undefined => {
  if (best === undefined || now === undefined || goal.target.way !== 'down') return undefined;
  const comes = exact(now.value - best);
  return comes >= NAMED_MIN && texts.some((text) => sentencesOf(text).some((one) => namesAmount(one, comes) && !addsUp(one, comes))) && !stands(comes) ? comes : undefined;
};

/** Whether its number came nearer by as much as one part that was said not to come in time: it may have come after all. */
export const cameAfterAll = ({ target }: Pick<Goal, 'target'>, said: readonly GoalOutOfReach[] | undefined, before: number, after: number): boolean => {
  const nearer = exact(target.way === 'down' ? before - after : after - before);
  return (said ?? []).some((one) => one.amount !== undefined && nearer >= one.amount);
};

/** What a turn says cannot come in time, as it is kept, or what is wrong with it. No `said` when it did not speak of it: what
 *  an earlier turn said still stands. */
export const readOutOfReach = (raw: unknown, goal: Goal, { now }: GoalStanding): { readonly said?: readonly GoalOutOfReach[] } | { readonly problem: string } => {
  if (raw === undefined || raw === null) return {};
  if (!Array.isArray(raw)) return { problem: 'Give out_of_reach as a list: [] when all that is left can still come in time.' };
  const said: GoalOutOfReach[] = [];
  for (const one of raw as readonly unknown[]) {
    const { amount: given, why: words } = one !== null && typeof one === 'object' ? one as { readonly amount?: unknown; readonly why?: unknown } : {};
    const why = typeof words === 'string' ? words.trim() : '';
    if (why === '') return { problem: 'Say in each part of out_of_reach why it cannot come in time.' };
    if (why.length > GOAL_WHY_MAX) return { problem: `Keep each why in out_of_reach to ${String(GOAL_WHY_MAX)} characters.` };
    if (isYesNoGoal(goal)) { said.push({ why }); continue; }
    const amount = typeof given === 'string' && given.trim() !== '' ? Number(given) : given;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return { problem: 'Say in each part of out_of_reach how much of what is left it is, as a number, such as 800.' };
    if (amount > 0) said.push({ amount, why });
  }
  if (said.length > GOAL_OUT_OF_REACH_MAX) return { problem: `Give at most ${String(GOAL_OUT_OF_REACH_MAX)} parts in out_of_reach: put the smallest together.` };
  const left = now === undefined ? undefined : exact(Math.abs(now.value - goal.target.value));
  if (left !== undefined && sum(said) > left) {
    return { problem: `out_of_reach adds up to ${goalAmountText(sum(said), now?.unit)}, and only ${goalAmountText(left, now?.unit)} is left to come. Name only what is part of that.` };
  }
  return { said };
};
