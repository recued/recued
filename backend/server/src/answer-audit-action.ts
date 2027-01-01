/** D-210 — what an answered ask's line in the activity log says the answer was: a yes, a no, or neither.
 *
 *  ⛔ A yes is known, never guessed: a line that says "allowed" is a record of what somebody agreed to. The known ones are
 *  the answers of a held call, and those of the asks of Recued's own that let something happen (`YES_OF`).
 *
 *  2026-12-26 — and a no is known too. Until then every answer nobody had listed was kept as "Approval denied": "Send it" on
 *  an automation's reminder, "Yes, this time" to a run, and the answer to a plain question ("Paid", a list picked, a goal's
 *  number). The same happened to each new "Always …" until somebody noticed (2026-12-08), so those now come from the one
 *  list every surface asks a second time by. An answer to a question is kept as that. */
import {
  AI_AUTOMATION_INVOICE_ASK_KIND, AI_AUTOMATION_LEAD_ASK_KIND, AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, AI_AUTOMATION_ORDER_ASK_KIND,
  AI_AUTOMATION_RENT_ASK_KIND, AI_AUTOMATION_TENANT_REQUEST_ASK_KIND, BROWSER_SECRET_ASK_KIND, BROWSER_SECRET_OFFER_OPTION,
  BROWSER_TRIAL_ASK_KIND, BROWSER_TRIAL_DO_OPTION, LASTING_ANSWER_IDS, RUN_QUESTION_ASK_KIND, RUN_QUESTION_EACH_STEP,
  RUN_QUESTION_ONCE, UPDATE_APPROVALS_ASK_KIND, UPDATE_APPROVALS_KEEP,
} from '@recued/contracts';
import {
  CARD_ONE_BY_ONE_OPTION_ID, HELD_BATCH_HOLD_OPTION_ID, HELD_BATCH_RELEASE_OPTION_ID, isCardAsk, isHeldBatchAsk, isPreflightApprovalKind,
} from '@recued/gateway';
import type { ActivityAction } from '@recued/storage';

import { MISSED_RUNS_ASK_KIND } from './missed-run-ask.js';
import { PEER_ADMISSION_ACCEPT_OPTION, PEER_ADMISSION_HANDLER_KIND } from './peer-admission-ask.js';
import { CREATE_PLAN_HANDLER_KIND } from './work-entity-create-plan.js';

/** The asks of Recued's own that let something happen, each with its yes; its other answers are a no. "Yes" or "run" on
 *  any other ask is somebody's word: a pack's, a peer's, or the answer to a question. */
const YES_OF: ReadonlyMap<string, readonly string[]> = new Map<string, readonly string[]>([
  [RUN_QUESTION_ASK_KIND, [RUN_QUESTION_ONCE, RUN_QUESTION_EACH_STEP]],
  [BROWSER_SECRET_ASK_KIND, [BROWSER_SECRET_OFFER_OPTION]],
  [BROWSER_TRIAL_ASK_KIND, [BROWSER_TRIAL_DO_OPTION]],
  [UPDATE_APPROVALS_ASK_KIND, [UPDATE_APPROVALS_KEEP]],
  [AI_AUTOMATION_RENT_ASK_KIND, ['yes']],
  [AI_AUTOMATION_INVOICE_ASK_KIND, ['yes']],
  [AI_AUTOMATION_ORDER_ASK_KIND, ['yes']],
  [AI_AUTOMATION_TENANT_REQUEST_ASK_KIND, ['yes']],
  [AI_AUTOMATION_LEAD_ASK_KIND, ['create_lead']],
  [AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, []],
  [MISSED_RUNS_ASK_KIND, ['run']],
  [PEER_ADMISSION_HANDLER_KIND, [PEER_ADMISSION_ACCEPT_OPTION.id]],
  [CREATE_PLAN_HANDLER_KIND, ['approve']],
  // Written out: their own files (`compose-goals`, `episode-runtime`) bring the whole server with them.
  ['goal.quota', ['yes']],
  ['situation-last-time-opt-in', ['on']],
]);

export const answerAuditAction = (
  option: string,
  ask: { readonly handler_kind: string; readonly handler_payload?: Record<string, unknown> },
): ActivityAction => {
  // D-410 slice 10, part 3 — a held batch's two answers, on a held batch's ask only (another ask's "release" or "hold" is a
  // pack's string): Release lets every call go, and Hold decides none of them, each kept waiting with an approval of its
  // own whose answer is recorded as its own.
  if (isHeldBatchAsk({ handler_kind: ask.handler_kind, handler_payload: ask.handler_payload ?? {} })) {
    if (option === HELD_BATCH_RELEASE_OPTION_ID) return 'approval_allow';
    if (option === HELD_BATCH_HOLD_OPTION_ID) return 'approval_hold';
  }
  // D-433 — and a card's "One by one" decides none of its changes either.
  if (option === CARD_ONE_BY_ONE_OPTION_ID
    && isCardAsk({ handler_kind: ask.handler_kind, handler_payload: ask.handler_payload ?? {} })) return 'approval_hold';
  const yes = YES_OF.get(ask.handler_kind);
  if (option === 'approve' || (LASTING_ANSWER_IDS as readonly string[]).includes(option) || yes?.includes(option) === true) {
    return 'approval_allow';
  }
  // ⛔ A held call's answer nobody knows is a no, never a yes; the line's text always says what was answered.
  return option === 'deny' || yes !== undefined || isPreflightApprovalKind(ask.handler_kind) ? 'approval_deny' : 'question_answer';
};
