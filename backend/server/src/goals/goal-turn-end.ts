/** D-419 slice 3 — the end of a goal's turn, sent in one message with other calls, as two of three are.
 *
 *  Once its end goes through, the turn is over and its model reads nothing more. Live, three emails were refused beside it:
 *  nobody was asked anything, and the goal's page said for a week that it waited for a yes to them. Another asked for the
 *  list of what clients owe and ended the turn in the same message: its owner got a result that said "To be filled from the
 *  list". So the end goes after the rest of its message, and not over a call that did not go through, nor over one whose
 *  answer the model has yet to read: it reads what came, and ends the turn again. */

import {
  GOAL_BACK_TOOL, GOAL_EMAIL_TOOL, GOAL_END_TOOL, GOAL_KEEP_TOOL, GOAL_LOOK_UP_TOOL, GOAL_SUGGEST_TOOL, GOAL_TASK_TOOL, type AIOutput, type ChatDispatchResult,
} from '@recued/contracts';

import { GOAL_ENDED_IN_WORDS, goalNotEnded, goalReadBesideEnd } from './goal-turn-text.js';

/** How often in one turn. A model that never gets a call right still ends it. */
const NOT_ENDED_MAX = 2;

type Call = { readonly tool: string };

const isEnd = ({ tool }: Call): boolean => tool === GOAL_END_TOOL;
const wentThrough = (result: ChatDispatchResult): boolean => (result.ok ? result.run_failed === undefined : result.reason === 'awaiting_approval');
/** What a goal leaves or asks for: nothing its model has yet to learn stands in the answer. */
const LEAVES: ReadonlySet<string> = new Set([GOAL_KEEP_TOOL, GOAL_TASK_TOOL, GOAL_BACK_TOOL, GOAL_LOOK_UP_TOOL, GOAL_EMAIL_TOOL, GOAL_SUGGEST_TOOL]);
const hasNews = (call: Call, result: ChatDispatchResult): boolean => result.ok && result.run_held === undefined && !LEAVES.has(call.tool);

/** For one turn; `goalTurn` false, for any turn that is not a goal's, changes nothing. */
export const createGoalTurnEnd = (goalTurn: boolean) => {
  let refused = 0; let gaveTask = false; let askedAgain = false;
  return {
    last: <C extends Call>(calls: readonly C[]): readonly C[] =>
      (goalTurn && calls.some(isEnd) ? [...calls.filter((call) => !isEnd(call)), ...calls.filter(isEnd)] : calls),

    /** One message's calls, which run one after another when the end is among them. */
    afterTheRest: <C extends Call, R extends { readonly result: ChatDispatchResult }>(run: (call: C) => Promise<R>, refuse: (detail: string) => R) => {
      if (!goalTurn) return run;
      const failed: string[] = []; const read: string[] = [];
      return async (call: C): Promise<R> => {
        if (isEnd(call) && failed.length + read.length > 0 && refused < NOT_ENDED_MAX) {
          refused += 1;
          return refuse(failed.length > 0 ? goalNotEnded(failed) : goalReadBesideEnd(read));
        }
        try {
          const ran = await run(call);
          if (!wentThrough(ran.result)) failed.push(call.tool);
          else {
            gaveTask ||= call.tool === GOAL_TASK_TOOL;
            if (hasNews(call, ran.result)) read.push(call.tool);
          }
          return ran;
        } catch (error) { failed.push(call.tool); throw error; }
      };
    },

    /** What its model is told, once in a turn, when its reply would end the turn in words alone and it gave no task. Live,
     *  2026-12-28: one had "left you one task", its owner read that on the goal's page, and there was none. ⛔ Nothing here reads
     *  what the words say: a goal can be in any language. Notes for Chat beside them (`AIOutput.events`) reach no owner either. */
    inWords: ({ response, tool_calls }: Pick<AIOutput, 'response' | 'tool_calls'>): string | undefined => {
      if (!goalTurn || gaveTask || askedAgain || tool_calls.length > 0 || response.trim() === '') return undefined;
      askedAgain = true;
      return GOAL_ENDED_IN_WORDS;
    },
  };
};
