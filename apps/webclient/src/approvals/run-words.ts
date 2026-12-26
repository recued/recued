/** Where a run a person looked at before it started stands, in their words.
 *
 *  2026-12-25: its page read "Execution: prepared", "Owner decision: approve", "Applies to: next trigger", "Contract: ct_…"
 *  and "preapproval stale": the words the server keeps for itself. A code nobody can read is folded under "Technical
 *  details" instead, never dropped (D-270). The list of these runs uses the same words. */
import { preapprovalNeedsChecking, type PreapprovalActivation, type PreapprovalDecision, type PreapprovalExecutionStatus,
  type PreapprovalInspection, type PreapprovalMemberStatus } from '@recued/contracts';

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

/** What kept a run from starting. */
const NOT_STARTED_WORDS: ReadonlyMap<string, string> = new Map(Object.entries({
  denied: '', cancelled: '',
  preapproval_expired: 'Its time passed',
  preapproval_stale: 'Something it depends on changed after it was shown',
  preapproval_authority_changed: 'Whoever asked for it may not do this any more',
}));

const REASON_WORDS: ReadonlyMap<string, string> = new Map(Object.entries({
  preapproval_cancelled: 'It was taken back before it ran.',
  preapproval_limit_exceeded: 'It came to more than the yes covered, so it was stopped.',
  preapproval_in_doubt: 'Recued cannot tell whether one of its actions went through, so it was stopped there.',
  preapproval_checkpoint_missing: 'Recued could not find where it had stopped, so it does not go on.',
  preapproval_mail_replaced: 'Replaced by an approved edit.',
  preapproval_mail_undone: 'Sending was undone.',
  member_failed: 'One of its actions failed, so it was stopped there.',
  mail_recipient_paused: 'Automated email is paused for a recipient in Contacts.',
  automation_deal_paused: 'Automations are paused for this deal.',
  schedule_mailbox_sync_skipped: 'Skipped: the mailbox was not up to date when it was due.',
  schedule_occurrence_changed: 'The time it was approved for has changed.',
  applied_as_atomic_change_set: 'You had its changes made together, so the run itself did not start.',
  local_mutation_recovered: 'Recued stopped part way. What was done by then is kept.',
  restored_lineage: 'It came back with a backup, so it does not run.',
}));

/** Why a run stopped, and the server's own word for it where no sentence is known. `comes_anyway`: an automation's next run
 *  no yes came for. ⛔ It is not "so it did not run" then (`preapprovalRunComesAnyway`). */
export const runReasonWords = (reason: string, comes_anyway = false): { readonly text: string; readonly code?: string } => {
  const why = NOT_STARTED_WORDS.get(reason);
  if (why !== undefined) {
    return { text: comes_anyway ? `${why && `${why}. `}The run itself comes as usual, and asks you then if it has to.`
      : why === '' ? 'Nothing was done.' : `${why}, so it did not run.` };
  }
  const text = REASON_WORDS.get(reason);
  if (text !== undefined) return { text };
  return /^[a-z0-9_.:-]+$/iu.test(reason) ? { text: 'It was stopped before it was done.', code: reason } : { text: reason };
};
