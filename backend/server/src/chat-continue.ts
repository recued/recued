import type { ChatTailMessage } from '@recued/contracts';

/** 2026-12-22 — Continue under an answer that stopped at its round limit sends "Continue."
 *  (`apps/webclient/src/chat/continue-answer.ts`, `CONTINUE_MESSAGE`), and the next turn carries on with the request
 *  that turn was answering. The host read "Continue." as the request: nothing the request asked for applied (a JSON
 *  answer, a report date, a table goal), and D-410's preparation took the word for a correction of a proposal ("Use
 *  earlier turns only to interpret the structured fields such as scope and timing", `proposal_fields.instruction`
 *  "Continue."). A seeded replay of the answering call of 10 Continue turns on browser task P found that removing the
 *  preparation leaves the JSON answers as they were (7 of 24 against 5). It does not stop the prose answers seen in the
 *  release check: the gateway folds the request out of `chat_tail` mid-turn, leaving it only in the request evidence
 *  (bench `results/analysis/2026-12-22-continue-replay`). */
const CONTINUE_CONTROL = /^continue[.!]?$/iu;

/** This turn's message is Continue, right after a turn that stopped at its round limit. */
export const continuesStoppedTurn = (message: string, previousTurnReachedRoundLimit: boolean | undefined): boolean =>
  previousTurnReachedRoundLimit === true && CONTINUE_CONTROL.test(message.trim());

/** The request such a turn carries on with: the newest earlier owner message that is not itself Continue, if the
 *  history still holds one. */
export const continuedRequest = (tail: ReadonlyArray<ChatTailMessage>): string | undefined =>
  [...tail].reverse().find(row => row.role === 'user' && !CONTINUE_CONTROL.test(row.content.trim()))?.content;

/** How many rows at the end of the tail hold the exchange such a turn carries on with: from that request to the end.
 *  0 when the tail holds none. The turn's own message is "Continue.", so this exchange is where its task is. When a
 *  prompt is fitted to its window, the oldest history goes first, and on a Continue turn that was this exchange:
 *  about a kilobyte, gone before any tool result was bounded. After it, the answering call of a Continue turn read the
 *  task only as an earlier request, and on browser task P answered in prose 12 times in 24 replayed replies; with the
 *  exchange kept, 0 of 24 (bench `results/analysis/2026-12-22-continue-replay`, round 3). */
export const continuedExchangeRows = (tail: ReadonlyArray<{ readonly role: string; readonly content: string }>): number => {
  for (let i = tail.length - 1; i >= 0; i -= 1) {
    const row = tail[i]!;
    if (row.role === 'user' && !CONTINUE_CONTROL.test(row.content.trim())) return tail.length - i;
  }
  return 0;
};
