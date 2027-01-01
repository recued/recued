/** D-433 — a reply's card once its lines are held (`cardTakes`, `chat-gather.ts`): one shared approval for every change the reply
 *  asked for, of which each can also be answered alone in the app (D-433 §5, §11). */
import { isGatedActionTerminal } from '@recued/contracts';
import { isCardAsk, preflightAskHolds, type HeldBatchHold, type planApproval } from '@recued/gateway';
import type { NotificationBlock } from '@recued/notification';
import type { CheckpointStore } from '@recued/storage';
import type { GatedActionStore } from './gated-action-store.js';

type Receipts = Pick<GatedActionStore, 'getBySubject'> | undefined;

/** What the shared approval says where it was sent, once the last of its changes was answered in the app. */
export const CARD_ANSWERED_NOTE = 'Answered in the app.';

/** Does this change still wait for its answer, or is it being made? By its receipt, which is written before the chat is told. */
const isOpen = async (receipts: Receipts, run_id: string | undefined): Promise<boolean> => {
  const receipt = run_id === undefined ? null : await receipts?.getBySubject(run_id, 'raw_op') ?? null;
  return receipt !== null && !isGatedActionTerminal(receipt.status);
};

/** Is any line of this card still open? */
export const cardIsOpen = async (
  plans: Pick<planApproval.PlanApprovalStore, 'listCard'>, receipts: Receipts, session_id: string, card: string,
): Promise<boolean> => {
  for (const { hold } of await plans.listCard?.(session_id, card) ?? []) if (await isOpen(receipts, hold?.run_id)) return true;
  return false;
};

/** Give a held change an approval of its own, listed only: a line answered in the app is answered on it, and the shared one
 *  passes over it then. False when nothing of the change waits any more. */
export const createOwnAsk = (checkpoints: Pick<CheckpointStore, 'listByRun'>, holdEach: HeldBatchHold) =>
  async (run_id: string): Promise<boolean> => {
    const held = await checkpoints.listByRun(run_id);
    if (held.length > 0) await holdEach(held.map(({ checkpoint_id }) => ({ checkpoint_id })));
    return held.length > 0;
  };

/** Close the shared approval of the card this change is on, once none of its lines is open. */
export const closeSettledCard = async (
  block: Pick<NotificationBlock, 'listUnresolvedAsks' | 'cancelAsk'>, receipts: Receipts, run_id: string, note = CARD_ANSWERED_NOTE,
): Promise<void> => {
  const card = (await block.listUnresolvedAsks()).find((ask) => ask.status === 'open' && isCardAsk(ask)
    && preflightAskHolds(ask).some((hold) => hold.run_id === run_id));
  if (card === undefined) return;
  for (const hold of preflightAskHolds(card)) if (await isOpen(receipts, hold.run_id)) return;
  await block.cancelAsk(card.ask_id, { note });
};
