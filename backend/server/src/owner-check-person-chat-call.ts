/** D-410 ruling 22 — A CALL OF THE OWNER'S OWN CONVERSATION, HELD FOR A COLLEAGUE'S YES, CONTINUED.
 *
 *  The owner (2026-12-05): "hold until colleague answers". A call the owner's chat (or messenger or email chat, or an
 *  AI automation's case) makes that one of the owner's checks holds for a colleague waits for them, under its hold's
 *  id (`raw-op-dispatch.ts`). Their answer, their silence past the check's hours, or the owner's cancel in Approvals
 *  continues it here: the call re-runs through every check (`continueColleagueRawOpHold`), and its conversation is told
 *  what came of it as for any held call that settles after its turn (D-137, D-337), with whose answer it was, so it
 *  never reads as the owner's own. A call that still needs the owner's own approval after the colleague's yes waits
 *  for that under the same id, and settles when the owner answers. */
import type { Checkpoint } from '@recued/contracts';

import { endHeldCall, type KnotExitStore } from './knot-exits.js';
import type { PeerHoldResumeOutcome } from './peer-hold-resumer.js';
import type { PreflightRunSettled } from './preflight-resumer.js';
import { RAW_OP_STEP_ID, type RawOpColleagueContinuation, type RawOpResumeOutcome } from './raw-op-dispatch.js';
import type { OwnerCheckPersonAsk } from './storage/owner-check-person-store.js';
import type { RunDecisionInput } from './storage/run-decision-store.js';
export { heldCallColleagueOf, type HeldCallColleague } from './held-call-colleague.js';

/** D-410 ruling 22, slice 1c — the conversation a held call of the owner's own came from, by the chat session the app
 *  opens: its chat's, or a scheduled conversation's. A messenger, email or automation's conversation names none here. */
export const heldCallConversationOf = (
  checkpoint: Pick<Checkpoint, 'raw_op'> | null | undefined,
): { readonly session_id?: string } => {
  const source = checkpoint?.raw_op?.execution_source as { readonly chat_session_id?: unknown } | undefined;
  return typeof source?.chat_session_id === 'string' && source.chat_session_id !== '' ? { session_id: source.chat_session_id } : {};
};

/** Whether an ask's hold is a call of a conversation's (rather than a recipe run's step). */
export const isChatCallPersonAsk = (ask: Pick<OwnerCheckPersonAsk, 'gated_step_id'>): boolean =>
  ask.gated_step_id === RAW_OP_STEP_ID;

/** What the held call's conversation is told: the outcome, whose answer it was, and, when it did not run because of
 *  that answer, a refusal (their no, the owner's stop) or an expiry (no answer in time), as the owner's own are. */
export const colleagueSettledResult = (outcome: RawOpResumeOutcome, ask: OwnerCheckPersonAsk): Record<string, unknown> => {
  const answer = ask.state === 'yes' || ask.state === 'no' || ask.state === 'expired' || ask.state === 'withdrawn'
    ? ask.state : undefined;
  const ran = outcome.kind === 'completed';
  return {
    success: ran,
    ...outcome,
    ...(answer !== undefined ? {
      colleague: { name: ask.name, answer, ...(ask.answered_by !== undefined ? { by: ask.answered_by } : {}) },
    } : {}),
    ...(!ran && (answer === 'no' || answer === 'withdrawn') ? { denied: true } : {}),
    ...(!ran && answer === 'expired' ? { expired: true } : {}),
  };
};

/** D-410 ruling 22, step 3a — how a colleague's ask ended, as a decision of the chain it held: their yes lets it on;
 *  their no, their silence, or the owner's stop refuses it. An open ask, or a practice, decides nothing. Its id is the
 *  ask's, so a second telling keeps one. */
export const colleagueDecisionOf = (ask: OwnerCheckPersonAsk): RunDecisionInput | undefined => {
  if (ask.kind !== 'hold') return undefined;
  const answer = ask.state === 'yes' || ask.state === 'no' || ask.state === 'expired' || ask.state === 'withdrawn'
    ? ask.state : undefined;
  if (answer === undefined) return undefined;
  return {
    decision_id: `colleague:${ask.ask_id}`, chain_id: ask.run_id,
    ...(ask.answered_at !== undefined ? { at: ask.answered_at } : {}),
    by: 'colleague', verdict: answer === 'yes' ? 'let_through' : 'refused',
    ingredient_id: ask.ingredient_id, operation_id: ask.operation_id, step_id: ask.gated_step_id,
    colleague: { name: ask.name, answer, ...(ask.answered_by !== undefined ? { by: ask.answered_by } : {}) },
  };
};

/** D-410 ruling 22, slice 1d — a run's end, after its colleague's answer, as its conversation is told it: whose answer
 *  it was, and, when the run did not go through because of it, a refusal (their no, the owner's stop) or an expiry, as
 *  `colleagueSettledResult` tells a call's. Anything not a result's object is left as it is. */
export const withColleagueAnswer = (result: unknown, ask: OwnerCheckPersonAsk): unknown => {
  if (result === null || typeof result !== 'object' || Array.isArray(result)) return result;
  const r = result as Record<string, unknown>;
  const answer = ask.state === 'yes' || ask.state === 'no' || ask.state === 'expired' || ask.state === 'withdrawn'
    ? ask.state : undefined;
  if (answer === undefined) return result;
  const ran = r.success === true || (r.ok === true && r.run_failed === undefined);
  return {
    ...r,
    colleague: { name: ask.name, answer, ...(ask.answered_by !== undefined ? { by: ask.answered_by } : {}) },
    ...(!ran && (answer === 'no' || answer === 'withdrawn') ? { denied: true } : {}),
    ...(!ran && answer === 'expired' ? { expired: true } : {}),
  };
};

export interface ColleagueChatCallDeps {
  /** Continue the hold the ask names (`continueColleagueRawOpHold` over the execute deps). Throws: not yet. */
  readonly continueHold: (checkpoint_id: string) => Promise<RawOpColleagueContinuation>;
  /** The chat's sink for a held call that settled later. Absent (chat not composed yet): nobody is told. */
  readonly settled?: (settled: PreflightRunSettled) => void;
  /** D-410 ruling 23, step 23a — where the call's exit is kept, beside its decisions. */
  readonly runDecisions?: KnotExitStore;
  readonly now?: () => number;
}

/** Continue the call an ask held, and tell its conversation when it settles. Held again (the owner's own approval, or
 *  another colleague's) it settles later, as that hold. */
export const continueColleagueChatCall = async (
  deps: ColleagueChatCallDeps,
  ask: OwnerCheckPersonAsk,
): Promise<PeerHoldResumeOutcome> => {
  const continued = await deps.continueHold(ask.checkpoint_id);
  if (continued.kind === 'gone') return { kind: 'skipped', reason: 'its call no longer waits' };
  const raw = continued.checkpoint.raw_op;
  if (continued.kind === 'settled' && raw !== undefined) {
    // D-410 ruling 23, step 23a — the held call's exit, and whose answer ended it. One in doubt has none.
    if (continued.outcome.kind === 'completed' || continued.outcome.kind === 'failed') {
      endHeldCall(deps.runDecisions, {
        chain_id: continued.checkpoint.run_id, ran: continued.outcome.kind === 'completed',
        execution_source: raw.execution_source,
      });
    }
    try {
      deps.settled?.({
        execution_source: raw.execution_source,
        run_id: continued.checkpoint.run_id,
        tool_name: raw.op_id,
        result: colleagueSettledResult(continued.outcome, ask),
        ...(continued.outcome.kind === 'in_doubt' ? { state: 'interrupted' as const } : {}),
        ts: (deps.now ?? Date.now)(),
      });
    } catch {
      // The call is settled; telling its conversation is advisory.
    }
  }
  return { kind: 'resumed' };
};
