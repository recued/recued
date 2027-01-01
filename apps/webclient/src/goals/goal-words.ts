/** D-419 §5.10 — a goal in words, for its page and for the list at the top of Automation. The arithmetic is the server's
 *  (`GoalStanding`): nothing here works a number out.
 *
 *  Days read as the goal's trail writes them ("3 January"): its page shows both side by side. */

import {
  AI_AUTOMATION_PLAYBOOK_WORDS, GOAL_MOMENTS_DAYS, goalAmountText, goalAtBestText, goalHeldBackText, goalStandingLabel, goalTurnWhyWords, isAssetDate, isYesNoGoal,
  type Goal, type GoalAgain, type GoalAutomationStanding, type GoalCounts, type GoalEntry, type GoalReading, type GoalSummary, type GoalWork, type GoalWorkStanding,
} from '@recued/contracts';
import { timeAgo } from '@recued/ui-shared';

const dayText = (at: number, now: number, timeZone?: string, withYear = false): string => {
  const zone = timeZone === undefined ? {} : { timeZone };
  const yearOf = (one: number, of: { timeZone?: string }): string => new Intl.DateTimeFormat('en-GB', { ...of, year: 'numeric' }).format(one);
  const sameYear = !withYear && yearOf(at, zone) === yearOf(now, {});
  return new Intl.DateTimeFormat('en-GB', { ...zone, day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' as const }) }).format(at);
};
/** A moment's day: "3 January", with its year when that is not this one. */
export const goalDayWords = (at: number, now: number): string => dayText(at, now);
/** A calendar day (YYYY-MM-DD), the same in every time zone. `withYear`: said beside a day of another year. */
export const goalDateWords = (date: string, now: number, withYear = false): string =>
  (isAssetDate(date) ? dayText(Date.parse(`${date}T00:00:00Z`), now, 'UTC', withYear) : date);

/** What starting a goal again can mean, where its number counts from a first day (§5.14). */
export const goalAgainWords = ({ go_on_from, anew_from }: GoalAgain, { now: stood }: GoalSummary['standing'], now: number): { readonly go_on?: string; readonly anew: string } => {
  const years = go_on_from !== undefined && go_on_from.slice(0, 4) !== anew_from.slice(0, 4);
  const anew = goalDateWords(anew_from, now, years);
  return go_on_from === undefined ? { anew: `It is at its target already, so it counts anew, from ${anew}.` }
    : { go_on: `Go on from ${goalDateWords(go_on_from, now, years)}.${stood === undefined ? '' : ` It stays at ${goalAmountText(stood.value, stood.unit)}.`}`,
      anew: `Count anew from ${anew}. What came before no longer counts.` };
};

export type GoalTone = 'late' | 'good' | 'plain';
export interface GoalWhere {
  /** In a word or two, always shown with the sentence. */
  readonly label: string;
  readonly tone: GoalTone;
  /** What the label rests on, as a sentence that does not repeat it. */
  readonly text: string;
}

/** What its number leaves out, after the sentence that says where it is. */
const notCounted = ({ now }: GoalSummary['standing']): string => (now?.not_counted === undefined ? '' : ` ${now.not_counted}`);

const endedWhere = ({ goal, standing }: GoalSummary, now: number): GoalWhere => {
  const on = goalDayWords(goal.ended_at ?? now, now);
  const last = standing.now;
  const unit = last?.unit;
  const reached = goal.ended_why === 'reached';
  const label = reached ? 'Reached' : goal.ended_why === 'date' ? 'Date passed' : 'Ended';
  const what = reached ? `Reached on ${on}` : goal.ended_why === 'date' ? `Its date passed on ${goalDateWords(goal.target_on, now)}` : `You ended it on ${on}`;
  const at = isYesNoGoal(goal) ? (reached ? '' : ', without a yes')
    : last === undefined ? ', and its number was never read'
      : reached ? `, at ${goalAmountText(last.value, unit)}`
        : `, at ${goalAmountText(last.value, unit)}. The goal was ${goalAmountText(goal.target.value, unit)}`;
  return { label, tone: reached ? 'good' : 'plain', text: `${what}${at}.${notCounted(standing)}` };
};

/** Where a goal stands. */
export const goalWhere = (summary: GoalSummary, now: number): GoalWhere => {
  const { goal, standing } = summary;
  if (goal.state === 'draft') return { label: 'Not started', tone: 'plain', text: 'Not started yet.' };
  if (goal.state === 'ended') return endedWhere(summary, now);
  const last = standing.now;
  const at = last === undefined ? '' : goalAmountText(last.value, last.unit);
  const even = standing.expected === undefined ? '' : goalAmountText(standing.expected, last?.unit);
  const read = last === undefined ? '' : goalDayWords(last.at, now);
  // The pace is of the day the number was read: one the owner gives on Mondays says where it stood that Monday.
  const paced = even === '' ? `It is at ${at}`
    : read === goalDayWords(now, now) ? `It is at ${at}, and an even pace would be at ${even} today`
      : `It was at ${at} on ${read}, and an even pace would have been at ${even} then`;
  const label = goalStandingLabel(goal, standing);
  // How near it can still come says more than its pace toward a target it cannot reach.
  if (standing.at_best !== undefined) {
    const best = goalAtBestText(goal, standing, goalDateWords(goal.target_on, now));
    const is = isYesNoGoal(goal) || at === '' ? '' : read === goalDayWords(now, now) ? ` It is at ${at} now.` : ` It was at ${at} on ${read}.`;
    return { label, tone: 'late', text: `${best}${is}${notCounted(standing)}` };
  }
  const tone: GoalTone = standing.kind === 'reached' || standing.kind === 'on_track' ? 'good' : standing.kind === 'over' || standing.kind === 'behind' ? 'late' : 'plain';
  // A yes or no has nothing more to say than its label.
  if (isYesNoGoal(goal)) return { label, tone, text: '' };
  switch (standing.kind) {
    case 'unread': case 'open': return { label, tone, text: 'Its number has not been read yet.' };
    case 'early': return { label, tone, text: `It is at ${at}, and it is too soon to tell.${notCounted(standing)}` };
    case 'on_track': case 'behind': return { label, tone, text: `${paced}.${notCounted(standing)}` };
    case 'reached': return { label, tone, text: `It is at ${at}.${notCounted(standing)}` };
    case 'over': return { label, tone, text: `Its date has passed, ${at === '' ? 'and its number was never read' : `at ${at}`}.${notCounted(standing)}` };
  }
};

export const goalDaysLeftWords = (days: number): string => (days <= 0 ? '' : days === 1 ? 'Today is its last day.' : `${String(days)} days left.`);

/** What waits for the owner's yes in its automations (§5.11), as its one reminder a day says it. */
export const goalWaitWords = (waiting: GoalSummary['waiting'], now: number): string => {
  if (waiting.count === 0) return '';
  const since = waiting.since === undefined ? '' : goalDayWords(waiting.since, now);
  if (waiting.count === 1) return `1 step waits for your yes${since === '' ? '' : `, since ${since}`}.`;
  return `${String(waiting.count)} steps wait for your yes${since === '' ? '' : `, the oldest since ${since}`}.`;
};

/** Where it has to get to and by when: "From 7,200 EUR on 3 December, down to 0 EUR by 31 January." */
export const goalPathWords = ({ goal, standing }: GoalSummary, now: number): string => {
  const by = `by ${goalDateWords(goal.target_on, now)}`;
  if (isYesNoGoal(goal)) return `A yes ${by}.`;
  const unit = standing.now?.unit;
  const to = `${goal.target.way === 'down' ? 'down' : 'up'} to ${goalAmountText(goal.target.value, unit)} ${by}`;
  return standing.from === undefined ? `${to.charAt(0).toUpperCase()}${to.slice(1)}.`
    : `From ${goalAmountText(standing.from.value, unit)} on ${goalDayWords(standing.from.at, now)}, ${to}.`;
};

const sentence = (text: string): string => (/[.!?…]$/u.test(text) ? text : `${text}.`);
/** Why its latest reading does not count. */
export const goalUnreadWords = (reading: Extract<GoalReading, { state: 'incomplete' | 'failed' }>, now: number): string =>
  `${goalDayWords(reading.at, now)}: ${reading.state === 'failed' ? 'its number could not be read' : 'its number could not be read in full, so it does not count'}. ${sentence(reading.why)}`;

/** Which of an automation's work counts, when it is not all of it. */
export const goalCountsWords = (counts: GoalCounts): string =>
  (counts.kind === 'all' ? '' : `Only its ${AI_AUTOMATION_PLAYBOOK_WORDS[counts.playbook]} cases count.`);

/** The owner's other goals an automation serves. */
export const goalAlsoServesWords = (goals: readonly string[]): string => (goals.length === 0 ? ''
  : `It also serves your ${goals.length === 1 ? 'goal' : 'goals'} ${new Intl.ListFormat('en-GB').format(goals.map((words) => `“${words}”`))}.`);

/** What an automation did since it is in the goal. A scheduled prompt's runs are not counted, so nothing is said of them. */
export const goalWorkWords = (one: Pick<GoalAutomationStanding, 'key' | 'cases' | 'runs'>, now: number): string => {
  if (one.cases !== undefined) {
    const { open, last_at } = one.cases;
    return `${open === 0 ? 'No open cases' : open === 1 ? '1 open case' : `${String(open)} open cases`}${last_at === undefined ? '' : `, last moved ${timeAgo(last_at, now)}`}.`;
  }
  if (one.key.startsWith('prompt:')) return '';
  if (one.runs === undefined || one.runs.ended === 0) return 'No runs since it is in this goal.';
  const { ended, failed, last_at } = one.runs;
  const last = last_at === undefined ? '' : `, last ${timeAgo(last_at, now)}`;
  return `${ended === 1 ? '1 run' : `${String(ended)} runs`} since it is in this goal${failed === 0 ? '' : `, ${String(failed)} failed`}${last}.`;
};

const clock = (at: number): string => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(at);
/** "3 January, 09:00". */
export const goalTimeWords = (at: number, now: number): string => `${goalDayWords(at, now)}, ${clock(at)}`;

/** A result as it is copied: a link to a page of the app opens nothing elsewhere, so its words stay. */
export const goalResultCopied = (text: string): string => text.replace(/\[([^[\]\n]+)\]\(#[^\s()[\]<>"'`]+\)/gu, '$1');

/** What Recued's own work on a goal is at (§5.6), and what holds it back. What it waits for and does next are its last
 *  turn's own words. */
export const goalOwnWorkWords = (work: GoalWorkStanding, now: number): string => {
  const held = goalHeldBackText(work);
  if (held !== undefined) return held;
  if (work.state === 'working') return 'It is working on it now.';
  if (work.state === 'next') return work.next_at === undefined || work.next_at <= now ? 'It is about to work on it.' : `It goes on ${goalTimeWords(work.next_at, now)}.`;
  // ⛔ Not its last turn's words with it: they were written before that answer, and may still ask for it.
  if (work.takes_up_by !== undefined) return `You have answered something since its last turn. It takes that up when it works on this again, on ${goalDayWords(work.takes_up_by, now)} at the latest.`;
  const { pointer } = work;
  if (pointer === undefined) return 'It has not worked on it yet.';
  const until = pointer.until === undefined ? '' : ` It looks again on ${goalDayWords(pointer.until, now)}, or sooner when something happens.`;
  return `${pointer.waiting_for === undefined ? 'It waits.' : `It waits for: ${sentence(pointer.waiting_for)}`} Then: ${sentence(pointer.then)}${until}`;
};
/** How much it may work, for one that has not started. */
export const goalQuotaWords = ({ quota }: GoalWork): string => {
  const turns = quota.turns === 1 ? '1 AI turn a day' : `${String(quota.turns)} AI turns a day`;
  return quota.past === 'ask' ? `up to ${turns}, then it asks you whether to go on` : `${turns}, and it goes on past them without asking`;
};
/** The AI it used today (§5.9), and how far past its quota it is. */
export const goalTurnsWords = ({ quota }: GoalWork, { turns_today, turns_allowed }: GoalWorkStanding): string =>
  (quota.past === 'keep_going' && turns_today > quota.turns ? `AI turns today: ${String(turns_today)}, past its ${String(quota.turns)} a day.`
    : `AI turns today: ${String(turns_today)} of ${String(turns_allowed)}.`);
/** Why a turn started, and what it left the next one, for its line in what happened. */
export const goalTurnWords = ({ turn }: GoalEntry): string => {
  if (turn === undefined) return '';
  const why = goalTurnWhyWords(turn.why);
  return [...(why === '' ? [] : [`It started because ${why}.`]), ...(turn.pointer === undefined ? [] : [`Next: ${sentence(turn.pointer.then)}`])].join(' ');
};

/** How often something came up that needs a decision (§5.5). */
export const goalMomentsWords = (count: number): string => {
  const span = `in the last ${String(GOAL_MOMENTS_DAYS)} days`;
  return count === 0 ? `Nothing came up that needs a decision ${span}.`
    : `Something came up that needs a decision ${count === 1 ? 'once' : `${String(count)} times`} ${span}.`;
};
