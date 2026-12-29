/** An answer given in the app or in the Browser Bridge's panel (`notification.submitAnswer`).
 *
 *  D-177 N.10 (2026-12-27) — ⛔ ONE THAT CHANGED NOTHING IS NEVER TAKEN IN SILENCE. An AI app adds a change just as the
 *  owner presses Yes: the newer approval takes the older one's place, the card they pressed goes, and another one asks
 *  for the same and more. Without a word their yes looks lost, or looks as if it had covered all of it.
 *
 *  `via: 'ui'` for both: the Bridge's own channel only tells, and takes no answer. */

import { closedUnanswered, closedUnansweredWords, type NotificationBlock } from '@recued/notification';

/** Gives the answer. Resolves to what whoever gave it is told: nothing when it counted, nor when another answer had come
 *  first. A reminder that closed has words of its own. */
export const createAnswerInTheApp = (block: Pick<NotificationBlock, 'submitAnswer' | 'getAsk'>) =>
  async (ask_id: string, option: string, note?: string): Promise<string | undefined> => {
    // D-234 § 234.4e — the note as it came: the block decides whether this ask invited one, and caps it.
    const outcome = await block.submitAnswer({ ask_id, option, via: 'ui', ...(note !== undefined ? { note } : {}) });
    const ask = outcome === 'closed' ? await block.getAsk(ask_id) : null;
    return ask !== null && !ask.delivery_group_id && closedUnanswered(ask) ? closedUnansweredWords(ask) : undefined;
  };
