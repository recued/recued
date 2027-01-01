/** D-261 — how a run the owner had approved in advance ended, told to them when it did not do what they said yes to.
 *
 *  2026-12-31, the owner: *"yes fix both"*. A schedule's approved run that failed told nobody, and its row read
 *  "member_failed". As silent were one whose time passed while the computer slept, and a scheduled email that the mail
 *  server refused.
 *
 *  The approvals' own queue calls `tell` at every step of a run, so an end is not lost in a restart, and the queue tells it once.
 *
 *  ⛔ NOT THROUGH D-268's DOOR, which tells the first failure in a row, counts it and turns the automation off: each of
 *  these runs took a yes of its own, so each is told, and none is counted but one that nobody can tell the end of (`retire`).
 *
 *  ⛔ WHAT STARTS ON AN EVENT OR BY A TIMER DOES GO THROUGH THAT DOOR WHEN IT HAS RUN, and is counted there. So D-268 has the
 *  first word of it (`told`), and the queue says the rest. Until 2027-01-01 it left them all to D-268, which keeps to itself
 *  a second failure in a row, a stop by a restart, and a run it never got the answer of.
 *
 *  ⛔ BUT NOT OF A RUN THAT NOBODY CAN TELL THE END OF (`unclear`): D-268 leads to the automation and not to the run that has to be
 *  looked at, and its reason may say nothing of that ("It took too long."). */
import type Database from 'better-sqlite3';
import type { NotificationBlock, NotificationMessage } from '@recued/notification';
import { preapprovalAsksOneEmail, preapprovalEndReason, type PreapprovalInspection } from '@recued/contracts';
import { executeResponseAuditRunId, type ExecuteResponse } from './types.js';
import { presentAutomationFailure } from './automation-failure.js';
import { automatedMailSkipReason, automationFixFor, deliverAutomationFailureNotice, describeFilesUnsavedNotice, failureOfRun,
  filesUnsavedOf, handOffFix, runWasStopped, trimReason, type AutomationFix } from './automation-failure-reporter.js';
import { receiptItems, type GatedActionStore } from './gated-action-store.js';
import type { PreapprovalRepository } from './storage/preapproval-repository.js';

/** What only the run itself says of its end: kept with it, sealed, until the owner has been told. */
export interface PreapprovalRunSaid {
  readonly reason?: string | undefined;
  readonly fix?: AutomationFix | undefined;
  readonly files_unsaved?: number;
  readonly run_id?: string | undefined;
  /** The owner stopped it, or a check of the recipe's own did before anything had failed (`OWN_CHECKS`). */
  readonly no_news?: boolean;
}
interface End {
  future_ref: string; proposal_id: string; target_kind: string; state: string; status_reason: string | null; grant_status: string;
  begun: number; owner_changed: number; event_caught: number; settled: number; updated_at: number;
}
const LEFT_OFF = 'Recued turned this automation off: turn it on again when you have checked.';
const UNDER_WAY: ReadonlySet<string> = new Set(['prepared', 'active', 'running', 'held']);
/** D-268 speaks as soon as such a run is over. */
const D268_SPEAKS_WITHIN_MS = 30_000;

/** ⛔ Whether a message goes out when the recipe itself stops the run is for the recipe alone to decide (owner, 2027-01-01; D-268):
 *  it can send one before that step. An action that had failed by then is told: that is not the recipe's doing. */
const OWN_CHECKS: ReadonlySet<string | undefined> = new Set(['RECIPE_GUARD_TRIGGERED', 'RECIPE_FAIL_ON_TRIGGERED']);

/** ⛔ Neither who an email is for nor its subject, so no answer of a mail server either, which may name them: a message goes
 *  out to the owner's messengers (as in `mailFollowUpAlertMessage`). */
const EMAIL_FAILED = 'An email could not be sent. The run says which and why.';
/** What the first action that failed says of it. An email comes before any other: a step that called another recipe quotes what
 *  failed there. */
const failedAction = (members: PreapprovalInspection['members']): string | undefined => {
  const failed = members.filter(({ status }) => status === 'failed');
  if (failed.some(({ op_id }) => op_id === 'core.mail.send')) return EMAIL_FAILED;
  return failed[0]?.status_message ? presentAutomationFailure(failed[0].status_message).userMessage : undefined;
};

/** What a run's answer, or what it threw, says of its end. Of several things that went wrong, what the first action says: the
 *  steps after it are only told that the run may not go on. */
export const saidOf = (ended: ExecuteResponse | { readonly thrown: unknown }, members: PreapprovalInspection['members'],
  stopping: boolean): PreapprovalRunSaid => {
  const action = failedAction(members);
  if ('thrown' in ended) {
    return { reason: action ?? presentAutomationFailure(ended.thrown).userMessage,
      no_news: !stopping && (ended.thrown as { code?: unknown } | null)?.code === 'run_killed' };
  }
  const failure = failureOfRun(ended);
  return { reason: action ?? (failure && (failure.code?.startsWith('MAIL_SEND_') ? EMAIL_FAILED : automatedMailSkipReason(ended) ?? failure.reason)),
    fix: failure && (handOffFix(failure.code, failure.run_id) ?? automationFixFor(failure.needs)),
    run_id: executeResponseAuditRunId(ended), files_unsaved: filesUnsavedOf(ended), no_news: runWasStopped(ended) ? !stopping : action === undefined && OWN_CHECKS.has(failure?.code) };
};

export const createPreapprovalEnds = (deps: {
  db: Database.Database; repository: Pick<PreapprovalRepository, 'inspect' | 'executionForRun' | 'runSaid' | 'settleEnd'>;
  /** Every action that asked the owner. */
  asked?: Pick<GatedActionStore, 'list'> | undefined;
  notify: NotificationBlock['notify']; isStopping: () => boolean; now?: (() => number) | undefined;
}) => {
  const now = deps.now ?? Date.now;
  /** Whether an action of it was done. Its state counts only those that the yes in advance covered, not one it asked for on its way. */
  const didSomething = async (futureRef: string): Promise<boolean> => (await deps.asked?.list() ?? [])
    .some(action => receiptItems(action).succeeded > 0 && deps.repository.executionForRun(action.run_id) === futureRef);
  /** ⛔ No grant, no message: they had not said yes. */
  const read = (futureRef: string): End | undefined => deps.db.prepare(`SELECT e.future_ref, e.proposal_id, e.target_kind, e.state, e.status_reason,
      g.status AS grant_status, e.occurrence_key IS NOT NULL AS begun, COALESCE(a.owner_changed, 0) AS owner_changed, e.updated_at,
      EXISTS(SELECT 1 FROM preapproval_trigger_candidates c WHERE c.future_ref=e.future_ref) AS event_caught,
      EXISTS(SELECT 1 FROM preapproval_outbox o WHERE o.event_id=e.future_ref || ':end' AND o.kind='end_settled') AS settled
    FROM preapproval_executions e JOIN preapproval_grants g ON g.future_ref=e.future_ref
    LEFT JOIN preapproval_activations a ON a.future_ref=e.future_ref WHERE e.future_ref=?`).get(futureRef) as End | undefined;

  /** ⛔ What the owner did themself is no news: they took the yes back, paused or changed the automation, stopped the run, or
   *  put a backup in place, whose emails may have gone out long ago. An uncertain end is news all the same: they have to look. */
  const noNews = (end: End, ran: PreapprovalRunSaid | undefined): boolean => end.state !== 'in_doubt'
    && (end.status_reason === 'restored_lineage' || ran?.no_news === true || end.owner_changed === 1 && end.begun === 0
      || end.grant_status === 'revoked' && end.status_reason !== 'schedule_mailbox_sync_skipped');
  const startsByItself = ({ target_kind }: End): boolean => target_kind === 'next_trigger' || target_kind === 'next_auto_run';

  const messageOf = async (end: End, ran: PreapprovalRunSaid | undefined): Promise<NotificationMessage | undefined> => {
    if (noNews(end, ran)) return undefined;
    // Until an event comes nothing is lost: the next one starts a run as usual.
    if (startsByItself(end) && end.begun === 0 && end.event_caught === 0 && end.status_reason !== 'preapproval_limit_exceeded') return undefined;
    const worked = end.state === 'succeeded' && ran?.reason === undefined;
    if (worked && !ran?.files_unsaved) return undefined;
    const { reviewed, members, automation_left_off } = await deps.repository.inspect(end.proposal_id);
    const name = reviewed?.recipe.display_name ?? 'A run';
    if (worked) {
      return describeFilesUnsavedNotice({ unit: { kind: 'schedule', id: '', recipe_id: reviewed?.recipe.recipe_id ?? '', name },
        unsaved: ran!.files_unsaved!, run_id: ran!.run_id, already_off: true });
    }
    const link_url = `#approvals/preapproval/${encodeURIComponent(end.proposal_id)}`;
    const begun = end.begun === 1;
    if (reviewed && end.target_kind === 'one_shot' && preapprovalAsksOneEmail(reviewed)) {
      const email = members.find(member => member.op_id === 'core.mail.send');
      if (email?.status === 'succeeded' || email?.mail_follow_up_stop?.kind === 'reply') return undefined;
      const what = reviewed.activation.kind === 'mail_undo_send' ? 'Your email' : 'Your scheduled email';
      return end.state === 'in_doubt' ? { title: `${what} needs checking`, text: 'Recued cannot tell whether it was sent.', link_url }
        : { title: `${what} was not sent`, text: preapprovalEndReason(end.status_reason, begun, 'Open it to see why.'), link_url };
    }
    const reason = preapprovalEndReason(end.state === 'in_doubt' ? 'preapproval_in_doubt' : end.status_reason, begun, ran?.reason ?? failedAction(members));
    const how = end.state === 'in_doubt' ? 'needs checking'
      : end.state === 'partial' || begun && await didSomething(end.future_ref) ? 'was only partly done'
      : end.state === 'failed' || end.state === 'succeeded' ? 'failed' : begun ? 'did not finish' : 'did not run';
    return { title: `${name} ${how}`, link_url: ran?.fix?.link_url ?? link_url,
      text: ['You approved this run in advance.', trimReason(reason), ran?.fix?.text, automation_left_off && LEFT_OFF].filter(Boolean).join(' ') };
  };

  return {
    /** False: not now, so the queue asks again. */
    async tell(futureRef: string): Promise<boolean> {
      const end = read(futureRef);
      if (end === undefined || UNDER_WAY.has(end.state) || end.settled === 1) return true;
      const message = await messageOf(end, deps.repository.runSaid(futureRef));
      // Sent while the server stops, a message can be lost: it is left for the next start.
      if (message !== undefined && (deps.isStopping() || startsByItself(end) && now() - end.updated_at < D268_SPEAKS_WITHIN_MS)) return false;
      // Once for each run, told or not. And not waited for: a messenger that does not answer may hold up neither the next run
      // nor the start of the server.
      if (deps.repository.settleEnd(futureRef) && message !== undefined) void deliverAutomationFailureNotice(message, deps.notify);
      return true;
    },
    /** Whether an automation's run was approved in advance and nobody can tell how it ended. ⛔ By the state first: it is asked after each
     *  run that an event or a timer starts, and no index leads from a run to its approval. */
    unclear(run_id: string | undefined): boolean {
      return run_id !== undefined
        && deps.db.prepare("SELECT 1 FROM preapproval_executions WHERE state='in_doubt' AND root_run_id=?").get(run_id) !== undefined;
    },
    /** D-268 has told the owner how this run ended. Not while the server stops, when that can be lost: they rather hear it twice. */
    told(run_id: string | undefined): void {
      const futureRef = run_id === undefined || deps.isStopping() ? null : deps.repository.executionForRun(run_id);
      if (futureRef !== null) deps.repository.settleEnd(futureRef);
    },
  };
};
