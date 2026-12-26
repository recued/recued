import type { ChatPriorToolCall, SituationDue, SituationResult } from '@recued/contracts';
import { bodyAsksEasy } from './body-range-states.js';
import { milestoneIdeaIn } from './pursuit-milestones.js';
import { lineNamesPursuit, stepLineIn } from './pursuit-steps.js';

/** 2026-12-19 (D-342 §88; the owner, of the morning's asks spread through its read: "go ahead with both, checklist
 *  first") — each line a stream's AI suggestions are due, from their own read as it goes to the model, in its order: a
 *  step on each pursuit it marks `suggest_step`, the offer its pace makes (`offer_smaller`; 2026-12-24, §102: or
 *  `later_date`), a milestone idea on the one it marks `review_milestone`, and going easy after a bad night, a state of
 *  the body it lists (`bodyAsksEasy`). Built from the items the read keeps, so it names nothing the read leaves out. */
export const situationDue = (result: SituationResult): SituationDue[] => {
  const due: SituationDue[] = [];
  const add = (entry: SituationDue): void => {
    if (!due.some((each) => each.line === entry.line && each.pursuit === entry.pursuit && each.state === entry.state)) due.push(entry);
  };
  for (const cluster of result.clusters) for (const item of cluster.items) {
    const name = item.what.value;
    if (typeof name !== 'string' || name.trim() === '') continue;
    if (item.kind === 'pursuit') {
      if (item.suggest_step !== undefined) add({ pursuit: name, line: 'a step' });
      if (item.pace?.offer_smaller === true) add({ pursuit: name, line: 'the offer of less or a later date' });
      if (item.pace?.later_date !== undefined) add({ pursuit: name, line: 'the offer of a later date' });
      if (item.review_milestone !== undefined) add({ pursuit: name, line: 'a milestone idea' });
    } else if (bodyAsksEasy(item)) add({ state: name, line: 'go easy' });
  }
  return due;
};

/** The read with its due list first, when anything is due: first, so a read cut to fit still has it. */
export const withSituationDue = (result: SituationResult): SituationResult => {
  const due = situationDue(result);
  if (due.length === 0) return result;
  const { due: _earlier, ...rest } = result;
  return { due, ...rest };
};

/** The milestones ahead on a pursuit's path, as the read lists them: a milestone part of it. A step line may name one in
 *  place of the pursuit (D-342 §84), as the host reads it once the answer goes out. */
const milestonesAhead = (result: SituationResult, name: string): string[] =>
  result.clusters.flatMap((cluster) => cluster.items.flatMap((item) => item.kind === 'pursuit' && item.milestone !== undefined
    && typeof item.what.value === 'string' && item.part_of?.includes(name) === true ? [item.what.value] : []));

/** 2026-12-24 (D-342 §99) — whether the owner's own session of a pursuit is over and no other is still to come, as the
 *  calendar's titles name it ("Guitar practice" for Learn guitar): the request then asks for no step, so none was left out. */
const sessionOver = (result: SituationResult, name: string): boolean => {
  const sessions = result.clusters.flatMap((cluster) => cluster.items.filter((item) => item.kind === 'calendar'
    && typeof item.what.value === 'string' && lineNamesPursuit(item.what.value, name)));
  return sessions.length > 0 && sessions.every((item) => item.reasons.includes('ended'));
};

/** 2026-12-19 (D-342 §88) — the due lines an answer gives none of, as the host reads it once it goes out: a step at its own
 *  time (`stepLineIn`, read as `PursuitStepOffers.settle` reads it), a milestone idea to look into (`milestoneIdeaIn`).
 *  After a bad night none of the steps: at most one, or none, is the model's to choose (§57). The offer and going easy are
 *  not read here: no host reader reads them. */
export const dueLeftOut = (result: SituationResult, answer: string): SituationDue[] => {
  const due = result.due ?? [];
  const tired = due.some((entry) => entry.line === 'go easy');
  const stepped = due.flatMap((entry) => entry.line === 'a step' && entry.pursuit !== undefined ? [entry.pursuit] : []);
  return due.filter((entry) => {
    if (entry.pursuit === undefined) return false;
    if (entry.line === 'a step') return !tired && !sessionOver(result, entry.pursuit) && stepLineIn(answer, entry.pursuit,
      milestonesAhead(result, entry.pursuit), stepped.filter((other) => other !== entry.pursuit)) === undefined;
    return entry.line === 'a milestone idea' && milestoneIdeaIn(answer, entry.pursuit) === undefined;
  });
};

const isSituationResult = (value: unknown): value is SituationResult =>
  typeof value === 'object' && value !== null && Array.isArray((value as SituationResult).clusters);

/** 2026-12-19 (D-342 §88) — the calls a second look at an answer reads, when the turn's own latest read with a due list
 *  (`calls` from `from`) is due a line the answer gives none of: the same calls, that read's due lines the answer left
 *  out marked `left_out`. Undefined when the answer gives each, or the turn made no such read. The owner's words stay in
 *  the read, which goes to the model as every tool result does: its aliases hold there, as they do in its items. */
export const dueReviewCalls = (calls: readonly ChatPriorToolCall[], from: number, answer: string): ChatPriorToolCall[] | undefined => {
  for (let index = calls.length - 1; index >= Math.max(0, from); index--) {
    const call = calls[index]!;
    if (call.tool_name !== 'situation.query' || call.status !== 'ok' || !isSituationResult(call.result) || !call.result.due?.length) continue;
    const read = call.result;
    const left = dueLeftOut(read, answer);
    if (left.length === 0) return undefined;
    const marked = { ...read, due: read.due!.map((entry) => left.includes(entry) ? { ...entry, left_out: true as const } : entry) };
    return calls.map((each, at) => at === index ? { ...call, result: marked } : each);
  }
  return undefined;
};

/** What the second look is told, beside the read it marks (`output_feedback`). Host words only: the names stay in the read.
 *  2026-12-24 (D-342 §99) — the last sentence is for a session over that no word of its title ties to its pursuit ("Parkrun"
 *  for Run a 10k), which `sessionOver` cannot see. Asked without it, the second look brought back a second session in 12 of
 *  13 answers (deepseek-flash); with it, in 3 of 89. */
export const DUE_REVIEW_FEEDBACK = 'Your answer gave no line for each entry of the due list marked left_out. Answer again in full, '
  + 'giving each of those its line as the request says, unless the day has no room for it. One whose session that day is already '
  + 'over stays out, with no word about it.';
