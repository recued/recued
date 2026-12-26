/** What a run that went to its end but not with all of its items is called, in the words Logs uses for the same run
 *  (`historyOutcome`), or null for one that is complete.
 *
 *  A loop goes on past an item that failed, so the run still ends as a success: with a program switched off that every
 *  item needed, the run dialog and the result panel said "Run completed" (2026-12-24).
 *
 *  ⚠ A failed item can be an answer the recipe plans for: "Check certificates" asks of each whether it is good for 30
 *  more days, and "no" is an item that failed. 40 shipped recipes read which of their items failed. So some failed items
 *  count only when the server names what one of them needed (`run_needs`); every item failing always counts. */

import { deriveRunYield, runYieldIsTotalRefusal, type ServerExecuteResponse } from '@recued/contracts';

export const incompleteRunLabel = (
  result: Pick<ServerExecuteResponse, 'success' | 'steps' | 'run_needs'>,
): 'Partial result' | 'All items failed' | null => {
  if (!result.success) return null;
  const tally = deriveRunYield(result.steps);
  if (runYieldIsTotalRefusal(tally)) return 'All items failed';
  return tally.items_failed > 0 && (result.run_needs ?? []).length > 0 ? 'Partial result' : null;
};
