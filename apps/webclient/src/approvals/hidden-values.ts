/** "Show hidden values" on the approvals of one page. An approval covers a password or a key without asking the owner first, so
 *  they can always look at what it covers. What they asked to see stays on this page alone: until they hide it again, the
 *  approval changes, or the page closes. */

import type { ServerPendingAsk } from '@recued/contracts';
import type { AskCardHandlers, AskCardOptions } from '@recued/ui-shared/approval-card';

import { humanizeRpcError, serverLacksMethod } from '../shell/rpc-error-copy.js';

/** `notification.askHiddenValues`. */
export type AskHiddenValuesCaller = (args: { ask_id: string }) => Promise<{ details: ServerPendingAsk['details'] | null }>;

export const createHiddenValues = (read: AskHiddenValuesCaller | undefined, redraw: () => void) => {
  const shown = new Map<string, { readonly covered: string; readonly details: ServerPendingAsk['details'] }>();
  return {
    /** What the approval's card takes: its button's work, and the rows while they are shown. */
    of: (ask: ServerPendingAsk): { readonly handlers: Pick<AskCardHandlers, 'onHiddenValues'>; readonly options: Pick<AskCardOptions, 'shownDetails'> } => {
      if (read === undefined) return { handlers: {}, options: {} };
      const covered = JSON.stringify([ask.text, ask.details]), seen = shown.get(ask.ask_id), isShown = seen?.covered === covered;
      return {
        handlers: { onHiddenValues: async () => {
          if (isShown) shown.delete(ask.ask_id);
          else {
            const answer = await read({ ask_id: ask.ask_id }).catch((cause: unknown) => {
              if (serverLacksMethod(cause)) return humanizeRpcError(cause);
              throw cause;
            });
            if (typeof answer === 'string') return answer;
            const { details } = answer;
            if (!details) throw new Error('Nothing to show.');
            // Recued kept its covers alone (D-270, "What it cannot show").
            if (JSON.stringify(details) === JSON.stringify(ask.details)) return 'This approval was saved without them, so Recued cannot show them.';
            shown.set(ask.ask_id, { covered, details });
          }
          redraw();
        } },
        options: isShown ? { shownDetails: seen.details } : {},
      };
    },
    forget: (): void => shown.clear(),
  };
};
