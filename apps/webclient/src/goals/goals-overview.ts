/** D-419 §5.10 — the owner's goals at the top of Automation's Overview: each with where it stands, how far it is and what
 *  waits for the owner. It is read when the Overview shows and again when a goal changes.
 *
 *  ⛔ A goal's words are the owner's: every value goes through `e()`. */

import { isYesNoGoal, type GoalIdea, type GoalSummary } from '@recued/contracts';
import { escapeHtml as e } from '@recued/ui-shared';

import { goalHref, newGoalHref } from './goal-links.js';
import { goalDateWords, goalDaysLeftWords, goalPathWords, goalWaitWords, goalWhere } from './goal-words.js';

/** On each goal's line: its id. */
export const GOAL_LINE_ATTR = 'data-goal-line';
export const GOALS_RETRY_ATTR = 'data-goals-retry';
/** On an example's button: the sentence it opens Chat with. */
export const GOAL_EXAMPLE_ATTR = 'data-goal-example';

/** A sentence for a first goal, one of each kind: a number one of the owner's packs reads, a number only they know, and a yes
 *  or no. Each has what Chat would else ask for, and a day that is still to come.
 *  ⛔ The yes or no waits on somebody else: what only its owner can bring about is a pursuit (§3), and Chat makes it one. */
export const goalExamples = (now: number): readonly { readonly label: string; readonly words: string }[] => {
  const today = new Date(now);
  const month = (after: number): string => new Intl.DateTimeFormat('en-GB', { month: 'long' }).format(new Date(today.getFullYear(), today.getMonth() + after, 1));
  return [
    { label: 'Get paid by a date', words: `Set a goal: everything customers owe me is paid by the end of ${month(1)}.` },
    { label: 'Win new customers', words: `Set a goal: 10 new customers by the end of ${month(3)}. I have 2 so far.` },
    { label: 'Get something finished by a date', words: `Set a goal: my new website is finished by the end of ${month(2)}. My web designer is building it, so keep after them.` },
  ];
};

const share = (value: number): string => String(Math.round(Math.min(1, Math.max(0, value)) * 1000) / 10);
/** How far its number has come from where it started to its target, with a mark where an even pace would be. */
const renderBar = ({ goal, standing }: GoalSummary): string => {
  const { from, now, expected } = standing;
  if (isYesNoGoal(goal) || from === undefined || now === undefined || from.value === goal.target.value) return '';
  const of = (value: number): string => share((value - from.value) / (goal.target.value - from.value));
  return `<span class="goal-bar" aria-hidden="true"><span style="inline-size:${of(now.value)}%"></span>${
    expected === undefined || goal.state !== 'running' ? '' : `<i style="inset-inline-start:${of(expected)}%"></i>`}</span>`;
};

const renderLine = (summary: GoalSummary, now: number): string => {
  const { goal, standing, waiting } = summary;
  const where = goalWhere(summary, now);
  const said = goal.state === 'ended' ? [where.text]
    : [goal.state === 'draft' ? goalPathWords(summary, now) : where.text, ...(goal.state === 'running' ? [goalDaysLeftWords(standing.days_left)] : [])];
  const asks = summary.answer_due === undefined || goal.number.kind !== 'owner' ? ''
    : `It has waited for your answer since ${goalDateWords(summary.answer_due, now)}: ${goal.number.question}`;
  const waits = goalWaitWords(waiting, now);
  return `<li ${GOAL_LINE_ATTR}="${e(goal.goal_id)}">
    <div class="goal-line-head"><a class="goal-line-words" href="${e(goalHref(goal.goal_id))}">${e(goal.words)}</a>
      <span class="goal-state" data-tone="${where.tone}">${e(where.label)}</span></div>
    ${renderBar(summary)}
    <p>${e(said.filter((text) => text !== '').join(' '))}</p>
    ${waits === '' ? '' : `<p class="goal-line-waits">${e(waits)}</p>`}
    ${asks === '' ? '' : `<p class="goal-line-waits">${e(asks)}</p>`}
  </li>`;
};

export interface GoalsOverviewState {
  /** Nothing until the first read. */
  readonly goals?: readonly GoalSummary[];
  readonly ideas?: readonly GoalIdea[];
  /** Why the last read failed. */
  readonly error?: string;
  /** Chat can be opened with a sentence ready in its box. */
  readonly chat?: boolean;
}

export const renderGoalsOverview = ({ goals, ideas = [], error, chat = false }: GoalsOverviewState, now: number): string => {
  const open = (goals ?? []).filter(({ goal }) => goal.state !== 'ended');
  const ended = (goals ?? []).filter(({ goal }) => goal.state === 'ended');
  const list = (some: readonly GoalSummary[]): string => `<ul class="goals-list">${some.map((summary) => renderLine(summary, now)).join('')}</ul>`;
  return `<header class="goals-head"><h2 id="goals-heading">Goals</h2>
      <a class="automation-button goals-set" href="${e(newGoalHref())}">Set a goal</a></header>
    ${error === undefined ? '' : `<p class="goals-problem" role="alert">Your goals could not be read. ${e(error)}
      <button type="button" class="automation-button" ${GOALS_RETRY_ATTR}>Try again</button></p>`}
    ${goals !== undefined && goals.length === 0 && ideas.length === 0
      ? '<p class="automation-section-hint">Say what you want to reach, and by when. Recued follows its number, shows how your automations are getting you there, and can work on it in between.</p>' : ''}
    ${open.length === 0 ? '' : list(open)}
    ${ideas.length === 0 ? '' : `<ul class="goals-list goal-ideas" aria-label="Suggested goals">${ideas.map(idea =>
      `<li><div><strong>${e(idea.reason)}</strong><p>${idea.kind === 'quotes' ? 'How many do you want to win this month?' : 'Choose a day to have them all confirmed.'}</p></div>
        <a class="automation-button" href="${e(newGoalHref(idea.kind))}" aria-label="Set a goal for ${idea.kind === 'quotes' ? 'quotes' : 'client documents'}">Set a goal</a></li>`).join('')}</ul>`}
    ${!chat || error !== undefined || goals === undefined || goals.length > 0 ? '' : `<p class="automation-section-hint" id="goal-examples">${
      ideas.length === 0 ? 'Say' : 'Or say'} it in Chat. Try one of these:</p>
      <div class="goal-examples" role="group" aria-labelledby="goal-examples">${goalExamples(now).map(({ label, words }) =>
        `<button type="button" class="automation-button" ${GOAL_EXAMPLE_ATTR}="${e(words)}">${e(label)}</button>`).join('')}</div>`}
    ${ended.length === 0 ? '' : `<details class="goals-ended"><summary>Ended (${String(ended.length)})</summary>${list(ended)}</details>`}`;
};
