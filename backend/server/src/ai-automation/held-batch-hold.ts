/** D-410 slice 10, part 3 — a held batch's Hold, on this server (`HeldBatchHold`, `@recued/gateway`): none of the batch
 *  goes, and each call keeps an approval of its own, listed in Approvals and on its case's card, with no notice of its
 *  own (the owner's ruling, 2026-12-08: "Each waits for you").
 *
 *  Its ask is the one any raw hold raises again after a restart (`raisePreflightAsk` over `rawHoldAskContext`, as the
 *  boot sweep and Notify first's ask instead raise it), listed only (`AskExtras.listed_only`), and the call's receipt
 *  points at it, as at its hold. A call answered or settled since is passed over. One given its own ask before (an
 *  answer replayed after a restart) keeps that one: the call's own (`gateway.preflight`), never the batch's, which lists
 *  the call too and is the ask being answered. Every call is tried when one fails; the first failure is thrown after, so
 *  the block replays the answer and each call already given its ask keeps it. */
import { isGatedActionTerminal } from '@recued/contracts';
import {
  PREFLIGHT_HANDLER_KIND, preflightAskHoldsCheckpoint, raisePreflightAsk, type HeldBatchHold, type PreflightNotifier,
} from '@recued/gateway';
import type { NotificationBlock } from '@recued/notification';
import type { CheckpointStore } from '@recued/storage';
import type { GatedActionStore } from '../gated-action-store.js';
import { rawHoldAskContext } from '../preflight-boot-sweep.js';

export interface HeldBatchHoldDeps {
  readonly checkpointStore: Pick<CheckpointStore, 'get'>;
  /** Absent where receipts are not wired: the ask is raised, and no receipt points at it. */
  readonly gatedActionStore?: Pick<GatedActionStore, 'getByCheckpoint' | 'linkApproval'>;
  readonly block: PreflightNotifier & Pick<NotificationBlock, 'listUnresolvedAsks'>;
}

export const createHeldBatchHold = (deps: HeldBatchHoldDeps): HeldBatchHold => async (members, how) => {
  const unresolved = await deps.block.listUnresolvedAsks();
  let failed: unknown;
  for (const member of members) {
    const checkpoint_id = typeof member.checkpoint_id === 'string' ? member.checkpoint_id : undefined;
    if (checkpoint_id === undefined) continue;
    try {
      const checkpoint = await deps.checkpointStore.get(checkpoint_id);
      // Answered, settled or expired since: nothing of it waits.
      if (checkpoint === null) continue;
      const raw = checkpoint.raw_op;
      // ⛔ An automation keeps only its own calls for a batch, each a raw hold. Any other has no ask this can raise: it
      // is left to the boot sweep, which raises each hold's own, and never denied, which would answer for the owner.
      if (raw === undefined) {
        console.warn(`[held-batch] run ${checkpoint.run_id} is no raw hold; the boot sweep raises its own ask`);
        continue;
      }
      const action = await deps.gatedActionStore?.getByCheckpoint(checkpoint_id) ?? null;
      if (action !== null && isGatedActionTerminal(action.status)) continue;
      const own = unresolved.find((ask) =>
        ask.handler_kind === PREFLIGHT_HANDLER_KIND && preflightAskHoldsCheckpoint(ask, checkpoint_id));
      const ask_id = own?.ask_id ?? (await raisePreflightAsk(
        // D-433 — a card answered "One by one" sends each as any approval; a line answered in the app is only listed.
        deps.block, { checkpoint, context: rawHoldAskContext(checkpoint, raw) }, how?.sent === true ? undefined : { listed_only: true },
      )).ask_id;
      if (action !== null) await deps.gatedActionStore?.linkApproval(action.action_ref, action.action_ref, ask_id);
    } catch (error) {
      failed ??= error;
    }
  }
  if (failed !== undefined) throw failed;
};
