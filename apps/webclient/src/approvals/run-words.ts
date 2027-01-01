/** Where a run a person looked at before it started stands, in their words.
 *
 *  2026-12-25: its page read "Execution: prepared", "Owner decision: approve", "Applies to: next trigger", "Contract: ct_…"
 *  and "preapproval stale": the words the server keeps for itself. A code nobody can read is folded under "Technical
 *  details" instead, never dropped (D-270). The list of these runs uses the same words. */
import { preapprovalNeedsChecking, preapprovalReasonWords, preapprovalRunComesAnyway, type PreapprovalActivation, type PreapprovalDecision, type PreapprovalExecutionStatus,
  type PreapprovalInspection, type PreapprovalMemberStatus } from '@recued/contracts';
import { serializeShellRoute } from '../shell/route.js';

export const RUN_STATE_WORDS: Readonly<Record<PreapprovalExecutionStatus, string>> = {
  prepared: 'Waits for your answer', active: 'Approved, not run yet', running: 'Running now', held: 'Waits for another answer',
  succeeded: 'Done', partial: 'Partly done', failed: 'Failed', in_doubt: 'Needs checking', cancelled: 'Cancelled',
  expired: 'Its time has passed', invalidated: 'No longer valid',
};
export const ACTION_STATE_WORDS: Readonly<Record<PreapprovalMemberStatus, string>> = {
  available: 'Not done yet', dispatching: 'Being done now', succeeded: 'Done', failed: 'Failed', in_doubt: 'Needs checking',
  skipped: 'Skipped', cancelled: 'Cancelled', expired: 'Its time has passed', invalidated: 'No longer valid',
};
export const DECISION_WORDS: Readonly<Record<PreapprovalDecision, string>> = {
  approve: 'You said yes', deny: 'You declined', cancel: 'You cancelled it',
};
/** Which run a yes is for, where no time says it. */
export const RUN_WHEN_WORDS: Readonly<Record<Exclude<PreapprovalActivation['kind'], 'mail_undo_send'>, string>> = {
  one_shot: 'Once', next_schedule: 'The next time its schedule starts it', next_auto_run: 'The next time it runs on its own',
  next_trigger: 'The next time something starts it',
};

export const runStateWords = (run: Pick<PreapprovalInspection, 'execution_status' | 'members' | 'coverage' | 'decision' | 'status_reason'>): string =>
  run.execution_status === 'in_doubt' && !preapprovalNeedsChecking(run) ? 'Checked'
    // Its changes were made, so it is not "Cancelled" to anybody (internal design notes).
    : run.execution_status === 'cancelled' && run.status_reason === 'applied_as_atomic_change_set' ? 'Made together'
    : run.execution_status === 'cancelled' && run.decision?.decision === 'deny' ? 'Declined' : RUN_STATE_WORDS[run.execution_status];

/** What nobody being able to tell the end of a run left off, with its page: only there can the owner turn it on again. */
export const automationLeftOff = (run: Pick<PreapprovalInspection, 'automation_left_off'>, activation: PreapprovalActivation,
): { readonly text: string; readonly href: string } | undefined => {
  const page = activation.kind === 'next_schedule' ? ['schedules', activation.schedule_id] as const
    : activation.kind === 'next_trigger' ? ['triggers', activation.trigger_id] as const
      : activation.kind === 'next_auto_run' ? ['auto-run', activation.dish_id] as const : undefined;
  return run.automation_left_off && page
    ? { text: 'Recued turned its automation off. Turn it on again when you have checked.', href: serializeShellRoute('automation', ...page) } : undefined;
};

/** Why a run stopped. Its words stand in contracts since 2026-12-31: the message about such a run and its schedule's row say the same. */
export const runReasonWords = (run: Pick<PreapprovalInspection, 'execution_status' | 'decision' | 'begun'> & { readonly status_reason: string },
  kind?: PreapprovalActivation['kind']): ReturnType<typeof preapprovalReasonWords> =>
  preapprovalReasonWords(run.status_reason, kind !== undefined && preapprovalRunComesAnyway(kind) && run.decision?.decision !== 'approve',
    run.begun === true || !['prepared', 'cancelled', 'expired', 'invalidated'].includes(run.execution_status));
