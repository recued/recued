/** D-419 §5.10 — a goal's number over time against its target. The dashed line is the target, the dotted one an even pace
 *  from the first reading to it, or to how near it can still come, there as the goal's last day ends. The words beside it
 *  say the numbers: this is the picture of them.
 *
 *  The lines stretch with the page and keep their thickness; the labels are text over them, so they stay readable on a
 *  phone. */

import { goalAmountText, isYesNoGoal, type GoalPage, type GoalReading } from '@recued/contracts';
import { escapeHtml as e } from '@recued/ui-shared';

import { goalDateWords, goalDayWords } from './goal-words.js';

const DAY = 86_400_000;
/** Room above and below the numbers for their labels, in hundredths of the chart. */
const PAD = 18;

type Read = Extract<GoalReading, { state: 'read' }>;
const hundredth = (value: number): string => String(Math.round(value * 100) / 100);
/** The midnight that ends the reader's day `at` falls on. */
const dayEnd = (at: number): number => new Date(at).setHours(24, 0, 0, 0);

/** Nothing for a goal answered with yes or no, or one without a complete reading: there is no number to draw. */
export const renderGoalChart = (page: Pick<GoalPage, 'goal' | 'readings' | 'standing'>, now: number): string => {
  const { goal, standing } = page;
  const reads = page.readings.filter((reading): reading is Read => reading.state === 'read');
  const first = reads[0]; const last = reads.at(-1);
  if (isYesNoGoal(goal) || first === undefined || last === undefined) return '';
  const target = goal.target.value; const unit = last.unit;
  // As the server counts it: nothing is due on the first day, and the goal has all of its last one.
  const starts = dayEnd(first.at); const due = dayEnd(Date.parse(`${goal.target_on}T12:00:00`));
  const end = Math.max(due, last.at, first.at + DAY);
  const best = standing.at_best?.value ?? target;
  const values = [...reads.map((reading) => reading.value), target];
  const min = Math.min(...values); const span = Math.max(...values) - min;
  const x = (at: number): number => 100 * (at - first.at) / (end - first.at);
  const y = (value: number): number => (span === 0 ? 50 : 100 - PAD - (100 - 2 * PAD) * (value - min) / span);
  const line = reads.map((reading) => `${hundredth(x(reading.at))},${hundredth(y(reading.value))}`).join(' ');
  // A dot is a line of no length with a round end, so it stays round however the chart is stretched.
  const dot = (reading: Read, name: string): string => `<path class="${name}" d="M${hundredth(x(reading.at))} ${hundredth(y(reading.value))}h0"/>`;
  const amount = (value: number): string => goalAmountText(value, unit);
  // The number comes to the target from above or from below: its label stays on that side, the target's on the other.
  const [near, far] = goal.target.way === 'down' ? ['above', 'below'] : ['below', 'above'];
  // Its line comes to it from the left, so the label goes to the right of it, as far as the chart's edge: a digit is 1ch.
  const latest = amount(last.value);
  const beside = `inset-inline-start:min(${hundredth(x(last.at))}% + 10px,100% - ${String(latest.length + 1)}ch)`;
  const said = [
    `${amount(first.value)} on ${goalDayWords(first.at, now)}`,
    ...(last === first ? [] : [`${amount(last.value)} on ${goalDayWords(last.at, now)}`,
      ...(standing.expected === undefined ? [] : [`${amount(standing.expected)} at an even pace${best === target ? '' : ` to ${amount(best)}`}`])]),
    `the goal is ${amount(target)} by ${goalDateWords(goal.target_on, now)}`,
  ].join(', ');
  return `<figure class="goal-chart" role="img" aria-label="${e(said)}">
    <div class="goal-chart-plot">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <line class="goal-chart-target" x1="0" x2="100" y1="${hundredth(y(target))}" y2="${hundredth(y(target))}"/>
        ${due > starts ? `<path class="goal-chart-pace" d="M0 ${hundredth(y(first.value))}H${hundredth(x(starts))}L${hundredth(x(due))} ${hundredth(y(best))}"/>` : ''}
        ${reads.length > 1 ? `<polyline class="goal-chart-line" points="${line}"/>` : ''}
        ${dot(first, 'goal-chart-dot')}${last === first ? '' : dot(last, 'goal-chart-dot goal-chart-dot--now')}
      </svg>
      <span class="goal-chart-label goal-chart-label--${near}" style="inset-block-start:${hundredth(y(last.value))}%;${beside}">${e(latest)}</span>
      <span class="goal-chart-label goal-chart-label--${far} goal-chart-label--target" style="inset-block-start:${hundredth(y(target))}%">Goal: ${e(amount(target))}</span>
    </div>
    <figcaption class="goal-chart-days" aria-hidden="true"><span>${e(goalDayWords(first.at, now))}</span><span>${e(goalDateWords(goal.target_on, now))}</span></figcaption>
  </figure>`;
};
