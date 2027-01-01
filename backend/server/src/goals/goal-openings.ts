/** D-419 §5.13 — what Recued reads for a goal's turn before its model starts, beside the record: the emails that came in for
 *  the goal since its last turn, and the last thing it kept. A turn reads these first by itself. Over December's trials each
 *  turn that an answer woke read that email, and all 33 that had kept something read a page of it. Read for them, one woken
 *  by an email with two questions took 4.5 rounds in place of 7 (internal design notes). */

import { GOAL_RECORD_TOOL, GOAL_RESULT_TOOL, type GoalEntry, type GoalResult } from '@recued/contracts';

import type { GoalActKept } from './goal-store.js';

/** A call Recued makes for a turn, as the turn itself would: under the same source, and refused where that one is. */
export interface GoalOpening { readonly tool: string; readonly args: Readonly<Record<string, unknown>> }

/** The calls its turn starts with: its record, then these where it is offered their tools. Its owner may have turned one off. */
export const goalOpeningCalls = (opens: readonly GoalOpening[], offered: (tool: string) => boolean): GoalOpening[] =>
  [{ tool: GOAL_RECORD_TOOL, args: {} }, ...opens.filter(({ tool }) => offered(tool))];

/** How many emails a turn finds read, the newest. Where the others are, its record says. */
export const GOAL_EMAILS_OPENED = 3;

export const goalOpenings = (from: {
  /** Whether the goal may read the mail. */
  readonly mail: boolean;
  readonly acts: readonly GoalActKept[];
  readonly trail: readonly GoalEntry[];
  readonly results: readonly GoalResult[];
  /** When its last turn began that came to its end, and the emails that one had read. */
  readonly since: number | undefined;
  readonly read: readonly string[];
}): GoalOpening[] => {
  const since = from.since ?? -Infinity;
  // What came back to an email it sent, and what came in of a kind its owner named: one email can be both.
  const came = !from.mail ? [] : [
    ...from.acts.flatMap(({ came_back: back, came_back_at }) => (back === undefined ? [] : [{ slug: back.slug, record_id: back.record_id, at: came_back_at ?? back.received_at }])),
    ...from.trail.flatMap(({ email, at }) => (email === undefined ? [] : [{ slug: email.slug, record_id: email.record_id, at }])),
  ].filter(({ record_id, at }) => at >= since && !from.read.includes(record_id)).sort((a, b) => b.at - a.at);
  const emails = [...new Map(came.map((one) => [`${one.slug}/${one.record_id}`, one])).values()].slice(0, GOAL_EMAILS_OPENED).reverse();
  // What the web answered since is in the record already, and an older answer of it is no page the goal goes on from.
  const [last] = from.results.filter((result) => result.web !== true).sort((a, b) => (b.changed_at ?? b.at) - (a.changed_at ?? a.at));
  return [...emails.map(({ slug, record_id }) => ({ tool: 'mail.read', args: { slug, record_id } })),
    ...(last === undefined ? [] : [{ tool: GOAL_RESULT_TOOL, args: { result_id: last.result_id } }])];
};
