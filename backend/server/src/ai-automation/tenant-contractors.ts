/** D-410 slice 12e, its third part — asking the contractor (§7.5, §12 slice 12e; ruling 34: "Ask me each time" and
 *  "Address, problem, name").
 *
 *  - **The email.** Once a tenant's repair is with the owner, Recued offers to email the contractor the automation's
 *    setting names for its kind: Recued's own words (`aiAutomationContractorRequestCall`), giving the unit's address,
 *    what is wrong, where, since when, when someone can get in and the tenant's name, never their phone or email
 *    address. It asks the owner every time, whatever its grid has learned (`AI_AUTOMATION_CONTRACTOR_ALWAYS_ASKS`), and
 *    goes, once approved, from the mailbox the tenant wrote to, in a thread of its own. Not offered, saying why in the
 *    repair's notice: a case the owner holds, a mailbox that cannot send or that the automation does not read, a
 *    contractor whose address is one of the owner's or on their stop list, a home with no address in Rental Book, or a
 *    grid that does not allow it. A contractor with no email address is named in the notice, as before.
 *  - **Its thread.** Kept by the email's reconciliation id before it goes (`noteContractorThread`), it joins the case as
 *    its send names it, or once its copy lands in the mailbox (`landed`): the contractor's answer in it is the case's,
 *    worked by its own pass, never as the tenant's email.
 *  - **Their answer** (`answered`), as that pass read it, moves the case (`stepTenantRequestCase`): a day books the
 *    visit, and the tenant is told it in their thread (`aiAutomationTenantVisitCall`), on its own once learned or asking
 *    the owner, every time when the answer names a cost or asks something; then the owner is told what the contractor
 *    said, and what became of telling the tenant (`aiAutomationContractorNotice`). Silence for 2 days is told once
 *    (`late`).
 *  - **Said once** (2026-12-24). A question opens with its news (the repair, a correction of it, or what the contractor
 *    said), so while it waits no notice says the same beside it.
 *  - **The owner's answers.** Yes sends what was asked, made again from the case as it is now: one that changed asks
 *    again as it is now; one held (a pause, no model, a mailbox that cannot send) waits and asks again once it lifts.
 *    No: the contractor's email is not sent, and the owner arranges the repair; the tenant is not told the day by
 *    Recued. Neither hands the case over.
 *  - ⛔ **Not sent only on proof** (D-207): a send that failed with no claim, or the provider's refusal, was not sent;
 *    anything else may have gone, and the owner is told to look in the sent mail.
 *
 *  Spec: D-410 §7.5, §12 (slice 12e). */
import { isDeepStrictEqual } from 'node:util';
import {
  AI_AUTOMATION_CONTRACTOR_ALWAYS_ASKS, AI_AUTOMATION_CONTRACTOR_ASK_OPTIONS, AI_AUTOMATION_CONTRACTOR_REQUEST,
  AI_AUTOMATION_TENANT_REQUEST_ASK_KIND, AI_AUTOMATION_TENANT_VISIT, AI_AUTOMATION_TENANT_VISIT_ASK_OPTIONS,
  AI_AUTOMATION_TENANT_VISIT_ATOM, aiAutomationSentLine, aiAutomationContractorAskMessage,
  aiAutomationContractorNotice, aiAutomationContractorRequestCall, aiAutomationContractorUnplacedNotice, aiAutomationLearnKeyHash, aiAutomationLimits, aiAutomationOf,
  aiAutomationOrderWithdrawnNote, aiAutomationPastLimit, aiAutomationReminderMailboxHold, aiAutomationReplyWithAiLine,
  aiAutomationTenantContractorFor, aiAutomationTenantSendFailedNotice, aiAutomationTenantVisitAskMessage, aiAutomationTenantVisitCall,
  aiAutomationTenantRepairAskLead, aiAutomationTenantRequestAskRows, aiAutomationTenantVisitDayOf, aiAutomationTenantVisitNotThisWords, aiAutomationTenantVisitRepairKey,
  aiAutomationTenantVisitSettles,
  aiAutomationTurnSource, gridAdmission, parseAiAutomationTenantRequestAskPayload, sameTenantVisit, stopListRefusalOf,
  switchedOverAiAutomation,
  STOP_LIST_WORDS,
  type ActionRank, type AdmissionDecision, type AiAutomationCaseEvent, type AiAutomationCaseStep, type AiAutomationContractor,
  type AiAutomationPreparedCall, type AiAutomationTenantRequestAskPayload, type AiAutomationTenantRequestSend,
  type AiAutomationTenantVisitTold, type ChatPlanWithdrawal, type ContactStopListEntry, type DishAiAutomation,
  type ExecutionSource, type GridLearning, type OpTermId, type TenantRequestCaseLife, type TenantVisit,
} from '@recued/contracts';
import { planApproval } from '@recued/gateway';

import type { MailSendInput, MailSendResult } from '../collections/mail/mail-collection.js';
import { mailChatAnswerReferences } from '../mail-chat-door/answers.js';
import { mailThreadLinkKey } from '../storage/mail-work-store.js';
import type { AiAutomationAction, AiAutomationCase, AiAutomationStore } from './ai-automation-store.js';
import { approvalCellAllows } from './approval-cell.js';
import { aiAutomationReplyReconciliationId, isAiAutomationReplyReconciliationId } from './case-reply.js';
import type { AiAutomationTenancy } from './tenant-requests.js';

/** A mail automation's dish, as its tenants' requests read it. */
export interface TenantContractorDish {
  readonly dish_id: string;
  readonly recipe_id: string;
  readonly enabled?: boolean;
  readonly ai_automation?: unknown;
}

/** A stored email, as the contractor's sends read one: its subject, its ids and its thread. */
export interface TenantContractorMail {
  readonly subject?: string;
  readonly rfc_message_id?: string;
  readonly in_reply_to?: string;
  readonly thread_id: string | null;
}

export interface TenantContractorsDeps {
  readonly store: Pick<AiAutomationStore,
    'requireReapproval' | 'clearReapproval' | 'reapproval' | 'tenantReapprovals' |
    'caseById' | 'details' | 'step' | 'logAction' | 'settleAction' | 'waitingAsks' | 'noteAsk' | 'actionsOfCase' | 'noteLearnKeys'
    | 'learningOf' | 'teach' | 'resetLearning' | 'limitCounts' | 'newestMessageOf' | 'noteContractorThread'
    | 'contractorThreadLanded' | 'contractorEmailed'>;
  readonly dishById: (dish_id: string) => TenantContractorDish | undefined;
  /** A contract as Rental Book holds it now; undefined when it cannot be read, or is gone. */
  readonly tenancy: (contract_id: string) => Promise<AiAutomationTenancy | undefined>;
  /** Every address of the owner's own mailboxes, bare: no contractor is emailed at one of them. */
  readonly ownAddresses: () => ReadonlySet<string>;
  /** A mailbox by its slug: whether it can send, and whether mail sent to it arrives in Recued. Undefined: not
   *  connected. */
  readonly mailbox: (slug: string) => { readonly send_capable: boolean; readonly receives: boolean } | undefined;
  /** Whether an automation takes the new mail of a mailbox: the contractor's answer comes back to the one it went from. */
  readonly reads: (dish_id: string, slug: string) => boolean;
  /** A send from a mailbox, as a case's reply goes (Recued's own send claims refuse a reconciliation id twice). */
  readonly sendMail: (slug: string, input: MailSendInput) => Promise<MailSendResult>;
  readonly readMail: (ref: { readonly slug: string; readonly record_id: string }) => TenantContractorMail | null;
  /** Recued's own send claim for a reconciliation id (D-207), or null: a failed send was not sent only on proof. */
  readonly sendClaimStatus?: (reconciliation_id: string) => string | null;
  /** The pause holding an automation, in words: Pause AI or its own. Undefined: none. */
  readonly paused?: (dish_id: string) => string | undefined;
  /** Whether an automation's Auto is on now, read from its dish. Absent: as its settings say. */
  readonly autoOn?: (dish_id: string) => boolean;
  /** The owner's stop list (Purpose, §3.2): a contractor on it is not emailed. Absent, or a throw: not checked, so none
   *  is offered. */
  readonly stopListed?: (email: string) => ContactStopListEntry | undefined;
  /** An ask to the owner (`NotificationBlock.ask`), answered by the handler wired at every boot. */
  readonly ask: (
    message: { readonly title: string; readonly text: string },
    options: ReadonlyArray<{ readonly id: string; readonly label: string }>,
    meta: { readonly kind: string; readonly payload: Record<string, unknown> },
  ) => Promise<{ readonly ask_id: string }>;
  /** An ask closed before the owner answered it, saying why (`NotificationBlock.cancelAsk`). */
  readonly cancelAsk?: (ask_id: string, options: { readonly note: string }) => Promise<unknown>;
  /** One notice to the owner about a case, its place the automation's own page. */
  readonly notice?: (notice: {
    readonly dish_id: string; readonly case_id: string; readonly message: { readonly title: string; readonly text: string };
  }) => Promise<void>;
  /** A Chat's title, by its session: the case's title, as every case notice names it. Absent, or none: the repair's own
   *  words stand for it. */
  readonly chatTitle?: (chat_session_id: string) => string | undefined;
  /** Where the owner is (IANA), for the day an answer was written. Absent, or a throw: UTC. */
  readonly ownerTimeZone?: () => string;
  readonly now?: () => number;
  /** Runs `run` after `ms`, for a send held when the owner said yes, looked at again; returns its cancel. Absent: the
   *  process's own timer, which never keeps it alive. */
  readonly after?: (ms: number, run: () => void) => () => void;
  /** D-410 slice 12e, its seventh part — a case's timer moved outside the worker's pass (the contractor asked, a day put
   *  back): the worker looks at its timers again, as it sleeps until the next it knew of. Absent: not woken. */
  readonly timersChanged?: () => void;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

/** What the repair's notice says of emailing the contractor (`aiAutomationTenantRepairNotice`'s `contractor_email`):
 *  asked, or why not offered. Undefined: no contractor with an email address is named, and the notice says nothing
 *  more. `raise`: the ask itself, which opens with the repair (`aiAutomationTenantRepairAskLead`). */
export interface AiAutomationContractorOffer {
  readonly says?: 'asked' | { readonly not_offered: string };
  readonly raise: () => Promise<void>;
}

/** A contractor's answer, as the service's pass read it, in the thread their email joined. */
export interface AiAutomationContractorAnswer {
  readonly at: number;
  readonly read: Readonly<Record<string, string | boolean>>;
  /** From an address other than the one Recued emailed: not read, and not theirs. */
  readonly other_sender?: boolean;
  readonly authenticated: boolean;
  readonly unread?: boolean;
  /** The repair Recued's email in its thread asked about. */
  readonly thread: { readonly repair_at: number };
  /** D-410 slice 12e, its sixth part — in a thread the contractor started, joined by their address alone: it may be about
   *  another job, so a day it gives asks the owner before the tenant is told, and the owner's notice says so. */
  readonly new_email?: boolean;
}

export interface AiAutomationTenantContractors {
  /** A repair handed to the owner (its step's `repair`): the contractor's email decided, asking the owner. Its `raise`
   *  answers whether the question now waits for them: it tells the repair, so no notice does. */
  readonly offer: (case_id: string) => Promise<Pick<AiAutomationContractorOffer, 'says'> & { readonly raise: () => Promise<boolean> }>;
  /** The contractor's answer, read: the case moves, the tenant is told a day it books, and the owner what was said. */
  readonly answered: (case_id: string, answer: AiAutomationContractorAnswer) => Promise<void>;
  /** The contractor silent for 2 days (its step's `contractor: 'late'`): told to the owner, once. */
  readonly late: (case_id: string) => Promise<void>;
  /** D-410 slice 12e, its sixth part — a new email from a contractor Recued asked about two or more of these open
   *  repairs, left to the owner: told to them, naming each. `sender`: their address, bare. */
  readonly unplaced: (input: { readonly dish_id: string; readonly sender: string; readonly case_ids: readonly string[] }) => Promise<void>;
  /** What waits in a case withdrawn, saying why: the case closed, the owner took it over, or wrote to the tenant in its
   *  thread. `sends`: which; absent, both. `by`: the owner's doing, which its log names. */
  readonly withdraw: (
    case_id: string, because: string, by?: Extract<ChatPlanWithdrawal, 'owner_answered' | 'taken_over'>,
    sends?: readonly AiAutomationTenantRequestSend[],
  ) => Promise<void>;
  /** D-410 slice 12e, its seventh part — the tenant wrote while the owner's yes to the contractor's email waits: if what
   *  the case holds of the repair changed that email (a correction, a detail first said), its ask is withdrawn, saying
   *  so, and asked again as it is now, so the owner never says yes to words that would not go. `corrected`: they corrected
   *  what they had said. Resolves true when that question waits, which says so (2026-12-25): no notice says it as well. */
  readonly changed: (case_id: string, corrected?: boolean) => Promise<boolean>;
  /** One of the owner's own emails landed in a mailbox: a contractor's email's copy joins its thread to its case. */
  readonly landed: (ref: { readonly slug: string; readonly record_id: string }, mail: {
    readonly thread_id: string | null; readonly reconciliation_id?: string;
  }) => Promise<void>;
  /** The owner's answer to one of its asks. */
  readonly answer: (payload: Record<string, unknown>, option: string) => Promise<void>;
  /** Stops looking again at the sends held when the owner said yes. */
  readonly dispose: () => void;
}

const ASK: AdmissionDecision = {
  verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' },
};

/** A send held (a pause, no model, a mailbox that cannot send) is looked at again so often. */
export const AI_AUTOMATION_TENANT_HELD_RECHECK_MS = 60_000;

/** D-410 slice 12e, its seventh part — how the log's turn names the notice of a day from the contractor's new email whose
 *  No puts the case back to how it was before it: a No to it told nobody the day, so it is not one the tenant knows.
 *  Every other notice's turn is `visit:` and its day. */
const NOT_THIS_TURN = 'visit_new_email:';

/** Why a contractor's email is not offered, in the owner's words, after "Recued did not offer to email them: ". */
export const AI_AUTOMATION_CONTRACTOR_NOT_OFFERED = {
  off: 'the automation is off',
  no_model: 'the automation has no model',
  held: 'you hold the case',
  own_address: 'their address is one of yours',
  stop_listed: 'they are on your stop list',
  stop_list_unread: 'your stop list could not be read',
  cannot_send: 'the mailbox the tenant wrote to cannot send',
  not_read: 'the automation does not read the mailbox the tenant wrote to, where their answer would come',
  no_tenancy: 'Rental Book could not be read',
  paused: 'the automation is paused',
  refused: 'its grid does not allow it',
} as const;

export const createAiAutomationTenantContractors = (deps: TenantContractorsDeps): AiAutomationTenantContractors => {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);
  /** The worker told a case's timer moved. Never throws: the timer is kept already, and is looked at by its next pass. */
  const timersChanged = (): void => {
    try {
      deps.timersChanged?.();
    } catch (error) {
      log('ai automation: the worker was not told of a timer', { error: error instanceof Error ? error.name : 'error' });
    }
  };

  /** One case's work at a time: an offer, an answer, a timer and a landed email each wait for the one before. */
  const lanes = new Map<string, Promise<unknown>>();
  const inLane = <T>(case_id: string, work: () => Promise<T>, failed: T): Promise<T> => {
    const next = (lanes.get(case_id) ?? Promise.resolve()).then(work, work);
    const kept = next.catch((error: unknown) => {
      log('ai automation: a tenant\'s request was not worked', { case_id, error: error instanceof Error ? error.message : String(error) });
      return failed;
    });
    lanes.set(case_id, kept);
    void kept.then(() => { if (lanes.get(case_id) === kept) lanes.delete(case_id); });
    return kept;
  };

  type VisitCheck = 'cost' | 'asks' | 'cost_and_asks';

  const zone = (): string | undefined => {
    try {
      return deps.ownerTimeZone?.();
    } catch {
      return undefined;
    }
  };
  const settingsOf = (dish: TenantContractorDish | undefined): DishAiAutomation | undefined =>
    dish === undefined ? undefined : switchedOverAiAutomation(dish);
  const tenantCase = (case_id: string): (AiAutomationCase & { readonly life: TenantRequestCaseLife }) | null => {
    const held = deps.store.caseById(case_id);
    return held !== null && held.life.playbook === 'tenant_request' ? held as AiAutomationCase & { life: TenantRequestCaseLife } : null;
  };

  /** Why a send waits, or undefined: it may go. */
  const heldBack = (dish: TenantContractorDish | undefined, settings: DishAiAutomation | undefined, slug: string): string | undefined => {
    if (dish === undefined || settings === undefined || dish.enabled === false) return AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.off;
    if (settings.paused === true || deps.paused?.(dish.dish_id) !== undefined) return AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.paused;
    if (settings.model_source_id === undefined) return AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.no_model;
    const hold = aiAutomationReminderMailboxHold(deps.mailbox(slug), deps.reads(dish.dish_id, slug));
    return hold === 'cannot_send' ? AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.cannot_send
      : hold === 'not_read' ? AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.not_read : undefined;
  };

  // The owner can change the case or the automation during a Rental Book read. Check after preparing
  // the email, before learning from a yes or handing anything to the mailbox.
  const changedWhileReading = (held: AiAutomationCase, settings: DishAiAutomation, slug: string): string | undefined => {
    const dish = deps.dishById(held.dish_id);
    const latest = settingsOf(dish);
    const holding = heldBack(dish, latest, slug);
    if (holding !== undefined) return holding;
    const current = tenantCase(held.case_id);
    if (current === null || current.rank !== held.rank || !isDeepStrictEqual(current.life, held.life)
      || !isDeepStrictEqual(settings, latest)) return 'the case or its settings changed while the email was being prepared';
    return undefined;
  };

  /** The send's source, as the host fills a case's turn from the dish now, with Auto on once the owner switched it on. */
  const sourceOf = (held: AiAutomationCase, dish: TenantContractorDish, settings: DishAiAutomation): ExecutionSource => {
    const turn = aiAutomationTurnSource({
      dish_id: dish.dish_id, recipe_id: dish.recipe_id, settings, case_id: held.case_id, incident_rank: held.rank,
      playbook: 'tenant_request',
    });
    return { ...turn, ai_automation: { ...turn.ai_automation, ...(deps.autoOn?.(dish.dish_id) === true ? { auto_on: true } : {}) } };
  };

  /** What the automation has learned of a visit's notice at its ranks (ruling 24): the notice itself, never its tenant.
   *  A contractor's email is never learned. Never throws: a learning that cannot be read is none, and it asks. */
  const learnVisit = (dish_id: string, source: ExecutionSource) =>
    (at: { readonly action: ActionRank; readonly term: OpTermId | null }): GridLearning | undefined => {
      const incident_rank = aiAutomationOf(source)?.incident_rank;
      if (incident_rank === undefined) return undefined;
      try {
        const atom = AI_AUTOMATION_TENANT_VISIT_ATOM;
        const key_hash = aiAutomationLearnKeyHash({ automation_id: dish_id, action_rank: at.action, incident_rank, term: at.term, atom });
        deps.store.noteLearnKeys({
          dish_id, tool_name: AI_AUTOMATION_TENANT_VISIT, action_rank: at.action, incident_rank, term: at.term, keys: [{ key_hash, atom }],
        });
        const standing = deps.store.learningOf(dish_id, [key_hash]);
        return { keys: [key_hash], per: 'call', learned: standing.learned, approvals: standing.approvals };
      } catch (error) {
        log('ai automation learning was not read', { dish_id, error: error instanceof Error ? error.message : String(error) });
        return undefined;
      }
    };
  const unlearn = (action_id: string, reason: 'denied' | 'failed'): void => {
    try {
      deps.store.resetLearning(action_id, reason);
    } catch (error) {
      log('ai automation learning was not reset', { action_id, error: error instanceof Error ? error.message : String(error) });
    }
  };
  const pastLimitOf = (held: AiAutomationCase, settings: DishAiAutomation): string | undefined => {
    try {
      const counts = deps.store.limitCounts(held.dish_id, held.sender_key, now());
      return aiAutomationPastLimit({ limits: aiAutomationLimits(settings, counts), counts, reply: false });
    } catch (error) {
      log('ai automation limits were not read', { dish_id: held.dish_id, error: String(error) });
      return 'its limits could not be read';
    }
  };

  const toolOf = (send: AiAutomationTenantRequestSend): string =>
    send === 'contractor' ? AI_AUTOMATION_CONTRACTOR_REQUEST : AI_AUTOMATION_TENANT_VISIT;

  /** What waits in the case, withdrawn: its action settled first, so an answer that got there first wins and a late one
   *  does nothing, then its ask closed, saying why. */
  const withdrawWaiting = async (
    case_id: string, because: string, by?: Extract<ChatPlanWithdrawal, 'owner_answered' | 'taken_over'>,
    sends: readonly AiAutomationTenantRequestSend[] = ['contractor', 'visit'],
  ): Promise<void> => {
    const tools = new Set(sends.map(toolOf));
    for (const waiting of deps.store.waitingAsks(case_id)) {
      if (!tools.has(waiting.tool_name)) continue;
      if (!deps.store.settleAction(waiting.action_id, 'withdrawn', by)) continue;
      if (waiting.ask_id === undefined || deps.cancelAsk === undefined) continue;
      await deps.cancelAsk(waiting.ask_id, { note: aiAutomationOrderWithdrawnNote(because) }).catch(() => undefined);
    }
  };

  /** D-410 slice 12e, its seventh part — the contractor's email still waiting for the owner, asked again as it is now
   *  when what the case holds of the repair changed it (`decideContractor`'s `replacing`). Driven live: told of a
   *  correction, the owner said yes to the email as first asked, which went nowhere, asked again behind the yes. */
  const askedAsItIs = async (case_id: string, corrected: boolean): Promise<boolean> => {
    const waiting = deps.store.waitingAsks(case_id).find((action) => action.tool_name === AI_AUTOMATION_CONTRACTOR_REQUEST);
    if (waiting === undefined) return false;
    const decided = await decideContractor(case_id, true, { action: waiting, corrected });
    if (decided.says !== 'asked') return false;
    await decided.raise();
    return waits(case_id, 'contractor');
  };

  /** 2026-12-24 — a question about this send waits for the owner now. One that could not be raised is closed
   *  (`requireReapproval`), and a reply of the case's may wait beside it. */
  const waits = (case_id: string, send: AiAutomationTenantRequestSend): boolean =>
    deps.store.waitingAsks(case_id).some((action) => action.tool_name === toolOf(send));

  /** The case's title, as every case notice names it: its Chat's; the repair's own words when it has none. */
  const titleOf = async (held: AiAutomationCase): Promise<string> => {
    let title: string | undefined;
    try {
      title = held.chat_session_id === null ? undefined : deps.chatTitle?.(held.chat_session_id)?.trim();
    } catch {
      title = undefined;
    }
    if (title !== undefined && title !== '') return title;
    const repair = (await deps.store.details(held.case_id))?.variables.repair;
    return typeof repair === 'string' && repair.trim() !== '' ? repair.trim() : 'a repair';
  };

  const tell = async (held: AiAutomationCase, message: { readonly title: string; readonly text: string }): Promise<void> => {
    await deps.notice?.({ dish_id: held.dish_id, case_id: held.case_id, message }).catch((error: unknown) => {
      log('ai automation: a tenant\'s request\'s notice was not sent', {
        case_id: held.case_id, error: error instanceof Error ? error.message : String(error),
      });
    });
  };

  /** Decided once at the case: this send was decided already, unless what was decided was withdrawn. */
  const decidedAlready = (case_id: string, tool: string, settles: string): boolean =>
    deps.store.actionsOfCase(case_id, 500).some((logged) => logged.tool_name === tool && logged.settles === settles
      && logged.outcome !== 'withdrawn');

  /** The contractor the automation's setting names for the repair's kind, as the case read it. */
  const contractorOf = (settings: DishAiAutomation, variables: Readonly<Record<string, string | boolean>>): AiAutomationContractor | undefined =>
    aiAutomationTenantContractorFor(settings.tenant_requests, variables.repair_kind)?.contractor;

  /** The contractor's name for what is said about a repair: the setting's for its kind, when theirs is the address
   *  Recued's email about that repair went to; none otherwise ("the contractor"). */
  const contractorNamed = (
    case_id: string, repair_at: number | undefined, settings: DishAiAutomation | undefined,
    variables: Readonly<Record<string, string | boolean>> | undefined,
  ): string | undefined => {
    if (settings === undefined || variables === undefined || repair_at === undefined) return undefined;
    const named = contractorOf(settings, variables);
    if (named?.email === undefined) return undefined;
    try {
      return deps.store.contractorEmailed(case_id, repair_at, named.email) ? named.name : undefined;
    } catch {
      return undefined;
    }
  };

  /** A send held when the owner said yes, looked at again soon, once per case at a time (`askAgainNow`). */
  const after = deps.after ?? ((ms: number, run: () => void): (() => void) => {
    const handle = setTimeout(run, ms);
    handle.unref?.();
    return () => clearTimeout(handle);
  });
  const rechecks = new Map<string, () => void>();
  let disposed = false;
  const recheck = (case_id: string): void => {
    if (disposed || rechecks.has(case_id)) return;
    rechecks.set(case_id, after(AI_AUTOMATION_TENANT_HELD_RECHECK_MS, () => {
      rechecks.delete(case_id);
      void inLane(case_id, () => askAgainNow(case_id), undefined);
    }));
  };

  // ── The contractor's email ──────────────────────────────────────────────────────────────────────────────────────────

  /** The contractor's email as it would go now, from the case as it is and Rental Book as it holds the tenancy now.
   *  `again`: asked about again since the tenant wrote, which its question says first. */
  const prepareContractor = async (
    held: AiAutomationCase & { readonly life: TenantRequestCaseLife }, settings: DishAiAutomation, again?: 'corrected' | 'wrote',
  ): Promise<
    | { readonly call: AiAutomationPreparedCall; readonly contractor: AiAutomationContractor; readonly slug: string; readonly lead: string }
    | { readonly not_offered: string } | undefined
  > => {
    const details = await deps.store.details(held.case_id);
    const reported_at = held.life.reported_at;
    if (details === null || reported_at === undefined) return undefined;
    const contractor = contractorOf(settings, details.variables);
    if (contractor?.email === undefined) return undefined;
    const tenancy = await deps.tenancy(held.life.contract_id);
    if (tenancy === undefined) return { not_offered: AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.no_tenancy };
    const aiLine = aiAutomationSentLine(settings);
    const call = aiAutomationContractorRequestCall({
      contractor, details: details.variables, contract_id: held.life.contract_id, reported_at, from: details.slug,
      ...(tenancy.unit !== undefined ? { unit: tenancy.unit } : {}),
      ...(tenancy.address !== undefined ? { address: tenancy.address } : {}),
      ...(tenancy.tenant_name !== undefined ? { tenant: tenancy.tenant_name } : {}),
      ...(aiLine !== undefined ? { ai_line: aiLine } : {}),
    });
    // 2026-12-24 — the question tells the repair, which its own notice did beside it.
    const lead = aiAutomationTenantRepairAskLead({
      title: await titleOf(held), variables: details.variables, ...(again !== undefined ? { again } : {}),
      ...(settings.tenant_requests !== undefined ? { setting: settings.tenant_requests } : {}),
      ...(tenancy.tenant_name !== undefined ? { tenant: tenancy.tenant_name } : {}),
      ...(tenancy.unit !== undefined ? { unit: tenancy.unit } : {}),
    });
    return { call, contractor, slug: details.slug, lead };
  };

  /** Why the contractor at `to` is not emailed: one of the owner's own addresses, or on their stop list (or a stop list
   *  that cannot be read). */
  const notTo = (call: Extract<AiAutomationPreparedCall, { ok: true }>, to: string): string | undefined => {
    if (deps.ownAddresses().has(to)) return AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.own_address;
    const refusal = stopListRefusalOf(call.terms, call.args, deps.stopListed);
    if (refusal === undefined) return undefined;
    return refusal.words === STOP_LIST_WORDS.unreadable_list.says || refusal.words === STOP_LIST_WORDS.unreadable_recipient.says
      ? AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.stop_list_unread : AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.stop_listed;
  };

  /** The contractor's email decided at its case (ruling 34): asked every time, or not offered, saying why. `owner_yes`:
   *  asked again after the owner's yes could not go as it was, which is theirs to give in a case they hold too; and so is
   *  an ask of theirs still waiting. `replacing`: D-410 slice 12e, its seventh part — that ask, withdrawn only for one
   *  asked now with other words. The same email, or one that cannot be made, or asked about, now, leaves it waiting: its
   *  yes looks again (`answerNow`), and says why it cannot go. */
  const decideContractor = async (
    case_id: string, owner_yes = false, replacing?: { readonly action: AiAutomationAction; readonly corrected: boolean },
  ): Promise<AiAutomationContractorOffer> => {
    const nothing: AiAutomationContractorOffer = { raise: async () => undefined };
    const held = tenantCase(case_id);
    if (held === null || held.life.closed || held.life.state !== 'with_owner') return nothing;
    const dish = deps.dishById(held.dish_id);
    const settings = settingsOf(dish);
    if (dish === undefined || settings?.tenant_requests === undefined) return nothing;
    const prepared = await prepareContractor(held, settings,
      replacing === undefined ? undefined : replacing.corrected ? 'corrected' : 'wrote');
    if (prepared === undefined) return nothing;
    if ('not_offered' in prepared) return { says: { not_offered: prepared.not_offered }, raise: nothing.raise };
    const { call, contractor, slug, lead } = prepared;
    const not = (why: string): AiAutomationContractorOffer => ({ says: { not_offered: why }, raise: nothing.raise });
    if (!call.ok) return not(call.detail);
    if (held.life.handed_over && !owner_yes) return not(AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.held);
    const holding = changedWhileReading(held, settings, slug);
    if (holding !== undefined) return not(holding);
    const to = (call.args as { readonly to: string }).to;
    const refused = notTo(call, to);
    if (refused !== undefined) return not(refused);
    if (replacing === undefined && decidedAlready(case_id, AI_AUTOMATION_CONTRACTOR_REQUEST, call.settles)) return nothing;
    const decision = gridAdmission({
      source: sourceOf(held, dish!, settings), op: AI_AUTOMATION_CONTRACTOR_REQUEST, risk: 'write', args: call.args,
      terms: call.terms, base: ASK, ownerAlwaysAsks: AI_AUTOMATION_CONTRACTOR_ALWAYS_ASKS,
    });
    if (decision?.grid === undefined) return nothing;
    if (replacing !== undefined) {
      if (decision.grid.action !== 'ask' || planApproval.computePlanArgsHash(call.args) === replacing.action.args_hash) return nothing;
      await withdrawWaiting(case_id, 'the tenant wrote since, and the email is asked about again as it is now', undefined, ['contractor']);
    }
    const logged = deps.store.logAction({
      case_id, dish_id: held.dish_id, session_id: held.chat_session_id ?? '', turn_id: `contractor:${String(held.life.reported_at)}`,
      tool_name: AI_AUTOMATION_CONTRACTOR_REQUEST, grid: decision.grid, args_hash: planApproval.computePlanArgsHash(call.args),
      settles: call.settles,
    });
    // "Ask me each time": no cell lets it go on its own, so a run is never one here; a refusal is the grid's.
    if (decision.grid.action !== 'ask') {
      if (logged !== null && decision.grid.action === 'run') deps.store.settleAction(logged.action_id, 'withdrawn');
      return not(decision.grid.paused === true ? AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.paused : AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.refused);
    }
    if (logged === null) return nothing;
    const why = aiAutomationTenantRequestAskRows(decision.grid, 'contractor');
    // Raised by the caller, in the case's lane: from outside it (a repair just told), or at once from inside it (an
    // answer, a timer).
    return {
      says: 'asked',
      raise: () => askAbout(case_id, 'contractor', logged.action_id, aiAutomationContractorAskMessage(contractor, call.rows ?? [], why, lead),
        AI_AUTOMATION_CONTRACTOR_ASK_OPTIONS),
    };
  };

  const askAbout = async (
    case_id: string, send: AiAutomationTenantRequestSend, action_id: string, message: { readonly title: string; readonly text: string },
    options: ReadonlyArray<{ readonly id: string; readonly label: string }>,
  ): Promise<void> => {
    try {
      const { ask_id } = await deps.ask(message, options, {
        kind: AI_AUTOMATION_TENANT_REQUEST_ASK_KIND,
        payload: { case_id, action_id, send } satisfies AiAutomationTenantRequestAskPayload,
      });
      // Kept with its action, to withdraw it should the case move on first. One answered meanwhile keeps none.
      deps.store.noteAsk(action_id, ask_id);
      if (deps.store.reapproval(case_id)?.send === send) deps.store.clearReapproval(case_id);
    } catch (error) {
      // The owner never received a usable request. Keep only the need to ask and rebuild from the current case.
      if (deps.store.requireReapproval(case_id, action_id, { send })) recheck(case_id);
      log('ai automation: a tenant\'s request\'s ask was not raised', { case_id, send, error: error instanceof Error ? error.name : 'error' });
    }
  };

  /** A send that failed: "not sent" only on proof (D-207), with why; otherwise it may have gone. */
  const failedSend = (reconciliation_id: string, error: unknown): { readonly not_sent?: string } => {
    const claim = deps.sendClaimStatus?.(reconciliation_id) ?? null;
    const proven = claim === null || claim === 'not_sent' || claim === 'released';
    return proven ? { not_sent: (error instanceof Error ? error.message : String(error)).slice(0, 200) } : {};
  };

  /** The owner said yes to the contractor's email and it cannot go now: told, saying why, so they email them themselves.
   *  Named as the setting names them: their email never went. */
  const notSentAfterYes = async (
    held: AiAutomationCase & { readonly life: TenantRequestCaseLife }, settings: DishAiAutomation | undefined, why: string,
  ): Promise<void> => {
    const details = await deps.store.details(held.case_id);
    const named = settings === undefined || details === null ? undefined : contractorOf(settings, details.variables);
    const tenancy = await deps.tenancy(held.life.contract_id);
    await tell(held, aiAutomationTenantSendFailedNotice({
      title: await titleOf(held), send: 'contractor', not_sent: why,
      ...(named !== undefined ? { contractor: named.name } : {}),
      ...(tenancy?.unit !== undefined ? { unit: tenancy.unit } : {}),
    }));
  };

  /** The owner said yes to the visit's notice and it did not go, or may have: told, so they tell the tenant themselves. */
  const visitNotTold = async (
    held: AiAutomationCase & { readonly life: TenantRequestCaseLife }, told: AiAutomationTenantVisitTold | undefined,
    contractor?: string,
  ): Promise<void> => {
    if (typeof told !== 'object' && told !== 'maybe_sent') return;
    const tenancy = await deps.tenancy(held.life.contract_id);
    await tell(held, aiAutomationTenantSendFailedNotice({
      title: await titleOf(held), send: 'visit',
      ...(contractor !== undefined ? { contractor } : {}),
      ...(tenancy?.unit !== undefined ? { unit: tenancy.unit } : {}),
      ...(typeof told === 'object' ? { not_sent: told.not } : {}),
    }));
  };

  /** The contractor's email sent, as the owner approved it: in a thread of its own, kept before it goes and joined to
   *  the case as the send names it, or wherever its copy lands; then the case asks the contractor. */
  const sendContractor = async (
    held: AiAutomationCase & { readonly life: TenantRequestCaseLife }, settings: DishAiAutomation,
    call: Extract<AiAutomationPreparedCall, { ok: true }>, contractor: AiAutomationContractor,
  ): Promise<void> => {
    const args = call.args as {
      readonly reported_at: number; readonly to: string; readonly from: string; readonly subject: string; readonly body: string;
    };
    const reconciliation_id = aiAutomationReplyReconciliationId(held.case_id, call.settles);
    // The repair it asks about is the one the call was prepared for: an answer in its thread is that repair's.
    deps.store.noteContractorThread({ reconciliation_id, case_id: held.case_id, repair_at: args.reported_at, to: args.to });
    let sent: MailSendResult;
    try {
      sent = await deps.sendMail(args.from, {
        to: [args.to], subject: args.subject, body_text: aiAutomationReplyWithAiLine(args.body, aiAutomationSentLine(settings)),
        reconciliation_id,
      });
    } catch (error) {
      const failed = failedSend(reconciliation_id, error);
      log('ai automation: a contractor\'s email was not sent', { case_id: held.case_id, error: error instanceof Error ? error.name : 'error' });
      const tenancy = await deps.tenancy(held.life.contract_id);
      await tell(held, aiAutomationTenantSendFailedNotice({
        title: await titleOf(held), send: 'contractor', contractor: contractor.name, ...failed,
        ...(tenancy?.unit !== undefined ? { unit: tenancy.unit } : {}),
      }));
      return;
    }
    // From the send itself: a mailbox that reads its inbox alone never sees this email's copy land.
    if (sent.thread_id !== undefined && sent.thread_id !== '') {
      deps.store.contractorThreadLanded(reconciliation_id,
        mailThreadLinkKey({ slug: args.from, thread_id: sent.thread_id, seed_record_id: sent.source_id }));
    }
    deps.store.step(held.case_id, { kind: 'contractor_asked', at: now() });
    // Its seventh part — their silence is looked at in 2 days: the worker, asleep until a timer it knew of, looks again.
    timersChanged();
    log('ai automation: a contractor asked for a day', { case_id: held.case_id });
  };

  // ── The day, told to the tenant ─────────────────────────────────────────────────────────────────────────────────────

  /** The visit's notice as it would go now: to the tenant in their thread, answering their newest email, from the case's
   *  mailbox, naming the contractor the setting names for the repair's kind when theirs is the address Recued emailed.
   *  `round`: how many of the repair's notices were decided before it. */
  const prepareVisit = async (
    held: AiAutomationCase & { readonly life: TenantRequestCaseLife }, settings: DishAiAutomation, visit: TenantVisit,
    check: VisitCheck | undefined, round: number, back = false,
  ): Promise<{
    readonly call: AiAutomationPreparedCall; readonly contractor?: string; readonly slug: string; readonly thread_id: string | null;
  } | undefined> => {
    const details = await deps.store.details(held.case_id);
    const reported_at = held.life.reported_at;
    if (details === null || reported_at === undefined) return undefined;
    const contractor = contractorNamed(held.case_id, reported_at, settings, details.variables);
    const tenancy = await deps.tenancy(held.life.contract_id);
    const newest = deps.store.newestMessageOf(held.case_id);
    const mail = newest === null ? null : deps.readMail({ slug: newest.slug, record_id: newest.record_id });
    const aiLine = aiAutomationSentLine(settings);
    const call = aiAutomationTenantVisitCall({
      contract_id: held.life.contract_id, reported_at, to: details.sender, from: details.slug,
      contractor: contractor ?? 'The contractor', visit,
      ...(tenancy?.tenant_name !== undefined ? { tenant: tenancy.tenant_name } : {}),
      ...(mail?.subject !== undefined ? { reply_subject: mail.subject } : {}),
      ...(check !== undefined ? { check } : {}),
      // D-410 slice 12e, its sixth part — a day from an email the contractor wrote new asks the owner every time.
      ...(held.life.visit_new_email === true ? { new_email: true } : {}),
      // Its seventh part — a day the case went back to, the owner having said the one after it was not this repair's.
      ...(back ? { back: true } : {}),
      ...(aiLine !== undefined ? { ai_line: aiLine } : {}),
      ...(round > 0 ? { round } : {}),
    });
    return { call, ...(contractor !== undefined ? { contractor } : {}), slug: details.slug, thread_id: details.thread_id };
  };

  /** The visit's notice decided at its case: sent on its own, asked, or not told, saying why (for the owner's notice).
   *  `back`: its seventh part — the case went back to this day (`notThisRepair`), which asks every time. */
  const decideVisit = async (
    case_id: string, check: VisitCheck | undefined, back = false, reapproval = false, news: 'booked' | 'moved' = 'booked',
  ): Promise<AiAutomationTenantVisitTold | undefined> => {
    const held = tenantCase(case_id);
    if (held === null || held.life.closed || held.life.state !== 'booked' || held.life.visit === undefined) return undefined;
    if (!reapproval && deps.store.reapproval(case_id)?.send === 'visit') deps.store.clearReapproval(case_id);
    // A day moved: the notice of the day before, still waiting, is withdrawn, whatever becomes of this one.
    await withdrawWaiting(case_id, 'the contractor moved the visit', undefined, ['visit']);
    if (held.life.handed_over) return 'held';
    const dish = deps.dishById(held.dish_id);
    const settings = settingsOf(dish);
    const reported_at = held.life.reported_at;
    if (dish === undefined || settings === undefined) return { not: AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.off };
    if (reported_at === undefined) return undefined;
    // The repair's notices decided before, newest first: the day the newest told is not told again; a day moved away and
    // back is, under a key of its own (its round).
    const repair = aiAutomationTenantVisitRepairKey(held.life.contract_id, reported_at);
    const before = deps.store.actionsOfCase(case_id, 500)
      .filter((logged) => logged.tool_name === AI_AUTOMATION_TENANT_VISIT && logged.settles?.startsWith(repair) === true);
    const prepared = await prepareVisit(held, settings, held.life.visit, check, before.length, back);
    if (prepared === undefined) return undefined;
    const { call, slug } = prepared;
    if (!call.ok) return { not: call.detail };
    // Its seventh part — the owner's no to a day from the contractor's new email said it was not this repair's, and told
    // nobody: not a day the tenant knows.
    const newest = before.find((logged) => logged.outcome !== 'withdrawn'
      && !(logged.outcome === 'denied' && logged.turn_id.startsWith(NOT_THIS_TURN)));
    if (newest?.settles !== undefined && aiAutomationTenantVisitDayOf(newest.settles) === aiAutomationTenantVisitDayOf(call.settles)) {
      return undefined;
    }
    const holding = changedWhileReading(held, settings, slug);
    if (holding !== undefined) return { not: holding };
    const source = sourceOf(held, dish, settings);
    const pastLimit = pastLimitOf(held, settings);
    const decision = gridAdmission({
      source, op: AI_AUTOMATION_TENANT_VISIT, risk: 'write', args: call.args, terms: call.terms, base: ASK,
      ...(call.send_rule !== undefined ? { sendRule: call.send_rule } : {}),
      ...(pastLimit !== undefined ? { pastLimit } : {}),
      ...(reapproval ? { ownerAlwaysAsks: 'The previous approval could not be used. Review the visit again.' } : {}),
      learning: learnVisit(dish.dish_id, source),
    });
    if (decision?.grid === undefined) return undefined;
    const args = call.args as { readonly date: string; readonly time?: string };
    // Its seventh part — a day from a new email, whose No puts the case back to how it was before it: so marked in the log.
    const notThis = held.life.visit_new_email === true ? held.life.before_new_email : undefined;
    const logged = deps.store.logAction({
      case_id, dish_id: held.dish_id, session_id: held.chat_session_id ?? '',
      turn_id: `${notThis !== undefined ? NOT_THIS_TURN : 'visit:'}${args.date}${args.time !== undefined ? `T${args.time}` : ''}`,
      tool_name: AI_AUTOMATION_TENANT_VISIT, grid: decision.grid, args_hash: planApproval.computePlanArgsHash(call.args),
      settles: call.settles,
    });
    if (decision.grid.action === 'run') {
      return sendVisit(held, settings, call, call.settles, prepared.thread_id,
        { unreviewed: true, ...(logged !== null ? { action_id: logged.action_id } : {}) });
    }
    if (decision.grid.action === 'refuse') {
      return { not: decision.grid.paused === true ? AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.paused : AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.refused };
    }
    if (logged === null) return undefined;
    const why = aiAutomationTenantRequestAskRows(decision.grid, 'visit', notThis === undefined ? undefined
      : aiAutomationTenantVisitNotThisWords(notThis, held.life.contractor_late_told === true));
    // 2026-12-24 — the question opens with what the contractor said, which their own notice told beside it.
    const unit = (await deps.tenancy(held.life.contract_id))?.unit;
    const lead = aiAutomationContractorNotice({
      title: await titleOf(held), news, visit: held.life.visit,
      ...(prepared.contractor !== undefined ? { contractor: prepared.contractor } : {}),
      ...(unit !== undefined ? { unit } : {}),
      ...(held.life.visit_new_email === true ? { new_email: true } : {}),
    }).text;
    await askAbout(case_id, 'visit', logged.action_id, aiAutomationTenantVisitAskMessage(call.rows ?? [], why, lead),
      AI_AUTOMATION_TENANT_VISIT_ASK_OPTIONS);
    return 'asked';
  };

  /** The visit's notice sent, in the tenant's thread, answering their newest email: marked automatic when nobody read
   *  it first. What became of it, for the owner's notice. */
  const sendVisit = async (
    held: AiAutomationCase & { readonly life: TenantRequestCaseLife }, settings: DishAiAutomation,
    call: Extract<AiAutomationPreparedCall, { ok: true }>, settles: string, thread_id: string | null,
    options: { readonly unreviewed: boolean; readonly action_id?: string },
  ): Promise<AiAutomationTenantVisitTold> => {
    const args = call.args as { readonly to: string; readonly from: string; readonly subject: string; readonly body: string };
    const newest = deps.store.newestMessageOf(held.case_id);
    const parent = newest === null ? null : deps.readMail({ slug: newest.slug, record_id: newest.record_id });
    const reconciliation_id = aiAutomationReplyReconciliationId(held.case_id, settles);
    try {
      await deps.sendMail(args.from, {
        to: [args.to], subject: args.subject, body_text: aiAutomationReplyWithAiLine(args.body, aiAutomationSentLine(settings)),
        ...(options.unreviewed ? { automatic: true } : {}),
        ...(parent?.rfc_message_id !== undefined
          ? { in_reply_to: `<${parent.rfc_message_id}>`,
            references: mailChatAnswerReferences(parent.in_reply_to !== undefined ? [parent.in_reply_to] : [], parent.rfc_message_id) }
          : {}),
        ...(thread_id !== null ? { thread_id } : {}),
        reconciliation_id,
        before_dispatch: () => {
          const current = deps.store.caseById(held.case_id)?.life;
          if (current?.playbook !== 'tenant_request' || current.closed || current.handed_over || current.state !== 'booked'
            || current.repair_review || current.reported_at !== held.life.reported_at || !sameTenantVisit(current.visit,held.life.visit)
            || (current.visit_check_at !== undefined && current.visit_check_at <= now()))
            throw new Error('This repair visit changed.');
        },
      });
    } catch (error) {
      if (options.action_id !== undefined) unlearn(options.action_id, 'failed');
      log('ai automation: a visit\'s notice was not sent', { case_id: held.case_id, error: error instanceof Error ? error.name : 'error' });
      const failed = failedSend(reconciliation_id, error);
      return failed.not_sent !== undefined ? { not: `its email was not sent (${failed.not_sent})` } : 'maybe_sent';
    }
    log('ai automation: a visit told to the tenant', { case_id: held.case_id });
    return 'sent';
  };

  // ── Their answer, and their silence ─────────────────────────────────────────────────────────────────────────────────

  const answered = async (case_id: string, answer: AiAutomationContractorAnswer): Promise<void> => {
    const before = tenantCase(case_id);
    if (before === null) return;
    const event: AiAutomationCaseEvent = {
      kind: 'contractor_reply', at: answer.at, read: answer.read, authenticated: answer.authenticated,
      ...(answer.other_sender === true ? { other_sender: true } : {}),
      ...(answer.unread === true ? { unread: true } : {}),
      ...(answer.thread.repair_at !== before.life.reported_at ? { earlier: true } : {}),
      ...(answer.new_email === true ? { new_email: true } : {}),
    };
    const owner_zone = zone();
    const stepped: AiAutomationCaseStep | null = deps.store.step(case_id, event, owner_zone !== undefined ? { time_zone: owner_zone } : {});
    if (stepped === null || stepped.contractor === undefined || stepped.life.playbook !== 'tenant_request') return;
    const life = stepped.life;
    // The job declined: a day told to the tenant before, still waiting to go, is not theirs any more.
    if (stepped.contractor === 'declined') await withdrawWaiting(case_id, 'the contractor cannot do it', undefined, ['visit']);
    const check = stepped.visit === true || stepped.contractor === 'no_day' ? visitCheckOf(answer.read) : undefined;
    const told = stepped.visit === true
      ? await decideVisit(case_id, check, false, false, stepped.contractor === 'moved' ? 'moved' : 'booked')
      : (stepped.contractor === 'booked' || stepped.contractor === 'moved') && life.handed_over ? 'held' as const : undefined;
    // Asked about, the day is told by its question; one that could not be raised is told here, and asked about again.
    if (!stepped.effects.includes('surface') || (told === 'asked' && waits(case_id, 'visit'))) return;
    await noticeOf(case_id, stepped.contractor, life, check, told, answer.thread.repair_at, answer.new_email === true);
  };

  const visitCheckOf = (read: Readonly<Record<string, string | boolean>>): VisitCheck | undefined =>
    read.names_cost === true && read.asks_something === true ? 'cost_and_asks'
      : read.names_cost === true ? 'cost' : read.asks_something === true ? 'asks' : undefined;

  /** The owner's notice of what the contractor said about the repair reported at `repair_at`, naming them as the setting
   *  does when theirs is the address Recued's email about it went to, and the unit as Rental Book holds it now. */
  const noticeOf = async (
    case_id: string, news: NonNullable<AiAutomationCaseStep['contractor']>, life: TenantRequestCaseLife,
    check: VisitCheck | undefined, told: AiAutomationTenantVisitTold | undefined, repair_at: number | undefined,
    new_email = false,
  ): Promise<void> => {
    const held = tenantCase(case_id);
    if (held === null) return;
    const settings = settingsOf(deps.dishById(held.dish_id));
    const details = await deps.store.details(case_id);
    const contractor = contractorNamed(case_id, repair_at, settings, details?.variables);
    const tenancy = await deps.tenancy(life.contract_id);
    await tell(held, aiAutomationContractorNotice({
      title: await titleOf(held), news,
      ...(contractor !== undefined ? { contractor } : {}),
      ...(tenancy?.unit !== undefined ? { unit: tenancy.unit } : {}),
      ...(life.visit !== undefined ? { visit: life.visit } : {}),
      ...(check !== undefined ? { check } : {}),
      ...(told !== undefined ? { told } : {}),
      ...(new_email ? { new_email: true } : {}),
    }));
  };

  const late = async (case_id: string): Promise<void> => {
    const held = tenantCase(case_id);
    if (held === null) return;
    await noticeOf(case_id, 'late', held.life, undefined, undefined, held.life.reported_at);
    log('ai automation: a contractor\'s silence told to the owner', { case_id });
  };

  /** D-410 slice 12e, its sixth part — a contractor's new email the service left to the owner: told once, naming each
   *  repair Recued asked them about, and them as the automation's setting names them (else by their address). */
  const unplaced = async (input: { readonly dish_id: string; readonly sender: string; readonly case_ids: readonly string[] }): Promise<void> => {
    const repairs: Array<{ readonly title: string; readonly unit?: string }> = [];
    let first: AiAutomationCase | undefined;
    let contractor: string | undefined;
    for (const case_id of input.case_ids) {
      const held = tenantCase(case_id);
      if (held === null) continue;
      first ??= held;
      const details = await deps.store.details(case_id);
      contractor ??= contractorNamed(case_id, held.life.reported_at, settingsOf(deps.dishById(held.dish_id)), details?.variables);
      const tenancy = await deps.tenancy(held.life.contract_id);
      repairs.push({ title: await titleOf(held), ...(tenancy?.unit !== undefined ? { unit: tenancy.unit } : {}) });
    }
    if (first === undefined) return;
    await tell(first, aiAutomationContractorUnplacedNotice({ contractor: contractor ?? input.sender, repairs }));
    log('ai automation: a contractor\'s new email told to the owner', { dish_id: input.dish_id, repairs: repairs.length });
  };

  // ── The owner's answers ─────────────────────────────────────────────────────────────────────────────────────────────

  /** Its seventh part — the owner's no to the notice of a day from the contractor's new email: that day is not this
   *  repair's, so the case goes back to how it was before it (`visit_not_this`), its timer looked at again, and a day it
   *  went back to is asked about as a day the tenant may not know (one they know is not told again). Only the notice of
   *  the day the case holds now: one of an earlier day was withdrawn when the day moved. */
  const notThisRepair = async (case_id: string, action_id: string): Promise<void> => {
    const held = tenantCase(case_id);
    const visit = held?.life.visit;
    const reported_at = held?.life.reported_at;
    if (held === null || visit === undefined || reported_at === undefined || held.life.closed
      || held.life.visit_new_email !== true || held.life.before_new_email === undefined) return;
    const logged = deps.store.actionsOfCase(case_id, 500).find((action) => action.action_id === action_id);
    if (logged?.settles === undefined || aiAutomationTenantVisitDayOf(logged.settles)
      !== aiAutomationTenantVisitDayOf(aiAutomationTenantVisitSettles(held.life.contract_id, reported_at, visit))) return;
    const stepped = deps.store.step(case_id, { kind: 'visit_not_this', at: now(), visit });
    const life = stepped?.life;
    if (life === undefined || life.playbook !== 'tenant_request'
      || (life.visit_new_email === true && sameTenantVisit(life.visit, visit))) return;
    timersChanged();
    log('ai automation: a day from the contractor\'s new email is not this repair\'s', { case_id, state: life.state });
    if (life.state === 'booked') await visitNotTold(held, await decideVisit(case_id, undefined, true));
  };

  const answerNow = async (payload: AiAutomationTenantRequestAskPayload, option: string): Promise<void> => {
    if (option !== 'yes') {
      if (deps.store.settleAction(payload.action_id, 'denied') && payload.send === 'visit') {
        // The owner's no resets what the notice had learned (D-348 Q4); the owner tells the tenant themselves. Its seventh
        // part — or, to a day from the contractor's new email, says it is not this repair's.
        unlearn(payload.action_id, 'denied');
        await notThisRepair(payload.case_id, payload.action_id);
      }
      return;
    }
    const held = tenantCase(payload.case_id);
    const logged = deps.store.waitingAsks(payload.case_id).find((action) => action.action_id === payload.action_id);
    if (held === null || logged?.tool_name !== toolOf(payload.send)) return;
    const dish = deps.dishById(held.dish_id);
    const settings = settingsOf(dish);
    // The owner's own yes to the contractor's email goes in a case they took over since: it is theirs to give. A visit's
    // notice is withdrawn when they take the case over, and they tell the tenant. A case that moved on withdrew its ask,
    // saying why.
    const moved = payload.send === 'contractor'
      ? held.life.closed || held.life.state !== 'with_owner'
      : held.life.closed || held.life.state !== 'booked' || held.life.visit === undefined || held.life.handed_over;
    if (moved) {
      deps.store.settleAction(payload.action_id, 'withdrawn');
      return;
    }
    if (dish === undefined || settings?.tenant_requests === undefined) {
      if (deps.store.settleAction(payload.action_id, 'withdrawn') && payload.send === 'contractor') {
        await notSentAfterYes(held, settings, AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.off);
      }
      return;
    }
    const details = await deps.store.details(held.case_id);
    if (details === null) {
      deps.store.settleAction(payload.action_id, 'withdrawn');
      return;
    }
    // A yes while it is held goes nowhere: withdrawn, to be asked again once the hold lifts, looked at again soon.
    const mustAskAgain = (): boolean => {
      if (changedWhileReading(held, settings, details.slug) === undefined) return false;
      if (deps.store.requireReapproval(payload.case_id, payload.action_id, { send: payload.send })) recheck(payload.case_id);
      return true;
    };
    if (mustAskAgain()) return;
    if (!approvalCellAllows(held, settings, logged)) {
      if (deps.store.settleAction(payload.action_id, 'withdrawn')) {
        const why = AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.refused;
        if (payload.send === 'contractor') await notSentAfterYes(held, settings, why);
        else await visitNotTold(held, { not: why });
      }
      return;
    }
    if (payload.send === 'contractor') {
      const prepared = await prepareContractor(held, settings);
      if (mustAskAgain()) return;
      // The setting names no contractor with an email address for it now: the owner changed it.
      if (prepared === undefined) {
        deps.store.settleAction(payload.action_id, 'withdrawn');
        return;
      }
      const cannot = 'not_offered' in prepared ? prepared.not_offered : !prepared.call.ok ? prepared.call.detail
        : notTo(prepared.call, (prepared.call.args as { readonly to: string }).to);
      if (cannot !== undefined || 'not_offered' in prepared || !prepared.call.ok) {
        if (deps.store.settleAction(payload.action_id, 'withdrawn')) await notSentAfterYes(held, settings, cannot ?? 'it could not be made');
        return;
      }
      // The yes is for the email as it was asked: one whose words changed since (Rental Book's address, the setting's
      // contractor) is asked again as it is now.
      if (planApproval.computePlanArgsHash(prepared.call.args) !== logged.args_hash) {
        if (deps.store.settleAction(payload.action_id, 'withdrawn')) {
          const decided = await decideContractor(payload.case_id, true);
          if (decided.says === 'asked') await decided.raise();
          else if (decided.says !== undefined) await notSentAfterYes(held, settings, decided.says.not_offered);
        }
        return;
      }
      if (!deps.store.settleAction(payload.action_id, 'approved')) return;
      await sendContractor(held, settings, prepared.call, prepared.contractor);
      return;
    }
    const prepared = await prepareVisit(held, settings, held.life.visit!, undefined, 0);
    if (mustAskAgain()) return;
    if (prepared === undefined || !prepared.call.ok || planApproval.computePlanArgsHash(prepared.call.args) !== logged.args_hash) {
      // Its words changed since (the tenant's name in Rental Book, the automation's voice): decided again as it is now.
      // A day moved withdrew this ask already.
      if (deps.store.settleAction(payload.action_id, 'withdrawn')) {
        // The first ask may have been required by a cost or question, even with a live learned rule.
        await visitNotTold(held, await decideVisit(payload.case_id, undefined, false, true));
      }
      return;
    }
    if (!deps.store.settleAction(payload.action_id, 'approved')) return;
    // Approved as it was asked: it teaches its key, where its cell is Ask until learned (ruling 24).
    try {
      const learned = deps.store.teach(payload.action_id);
      if (learned.length > 0) log('ai automation learned', { case_id: payload.case_id, action_id: payload.action_id, keys: learned.length });
    } catch (error) {
      log('ai automation learning was not kept', { action_id: payload.action_id, error: error instanceof Error ? error.message : String(error) });
    }
    const told = await sendVisit(held, settings, prepared.call, logged.settles ?? prepared.call.settles, prepared.thread_id,
      { unreviewed: false, action_id: payload.action_id });
    await visitNotTold(held, told, prepared.contractor);
  };

  /** A send the owner said yes to while it was held, asked about again once the hold lifts; looked at again while it
   *  holds. The visit's notice is the owner's once they hold the case; the contractor's email they said yes to stays
   *  theirs. */
  const askAgainNow = async (case_id: string): Promise<void> => {
    const again = deps.store.reapproval(case_id);
    if (again?.send !== 'contractor' && again?.send !== 'visit') return;
    try {
      const held = tenantCase(case_id);
      if (held === null || held.life.closed || (again.send === 'visit' && held.life.handed_over)) {
        deps.store.clearReapproval(case_id);
        return;
      }
      const dish = deps.dishById(held.dish_id);
      const settings = settingsOf(dish);
      const details = await deps.store.details(case_id);
      if (details === null || settings === undefined) {
        deps.store.clearReapproval(case_id);
        return;
      }
      if (heldBack(dish, settings, details.slug) !== undefined) return;
      if (again.send === 'contractor') {
        const decided = await decideContractor(case_id, true);
        if (decided.says === 'asked') return await decided.raise();
        if (decided.says !== undefined) await notSentAfterYes(held, settings, decided.says.not_offered);
      } else {
        const told = await decideVisit(case_id, undefined, false, true);
        if (told === 'asked') return;
        await visitNotTold(held, told);
      }
      deps.store.clearReapproval(case_id);
    } finally {
      if (deps.store.reapproval(case_id)) recheck(case_id);
    }
  };

  const landed = async (
    ref: { readonly slug: string; readonly record_id: string },
    mail: { readonly thread_id: string | null; readonly reconciliation_id?: string },
  ): Promise<void> => {
    if (!isAiAutomationReplyReconciliationId(mail.reconciliation_id) || mail.thread_id === null) return;
    const thread_key = mailThreadLinkKey({ slug: ref.slug, thread_id: mail.thread_id, seed_record_id: ref.record_id });
    const case_id = deps.store.contractorThreadLanded(mail.reconciliation_id, thread_key);
    if (case_id !== null) log('ai automation: a contractor\'s thread joined its case', { case_id });
  };

  // Unlike invoice and rent reminders, these asks have no playbook timer of their own.
  for (const id of deps.store.tenantReapprovals()) recheck(id);

  return {
    offer: async (case_id) => {
      const decided = await inLane(case_id, () => decideContractor(case_id), { raise: async () => undefined });
      return {
        ...(decided.says !== undefined ? { says: decided.says } : {}),
        raise: () => inLane(case_id, async () => {
          await decided.raise();
          return waits(case_id, 'contractor');
        }, false),
      };
    },
    answered: (case_id, answer) => inLane(case_id, () => answered(case_id, answer), undefined),
    late: (case_id) => inLane(case_id, () => late(case_id), undefined),
    changed: (case_id, corrected = false) => inLane(case_id, () => askedAsItIs(case_id, corrected), false),
    unplaced,
    withdraw: (case_id, because, by, sends) => inLane(case_id, async () => {
      const again = deps.store.reapproval(case_id);
      if ((again?.send === 'contractor' || again?.send === 'visit') && (!sends || sends.includes(again.send))) {
        deps.store.clearReapproval(case_id);
      }
      await withdrawWaiting(case_id, because, by, sends);
    }, undefined),
    landed,
    answer: async (raw, option) => {
      const payload = parseAiAutomationTenantRequestAskPayload(raw);
      if (payload !== null) await inLane(payload.case_id, () => answerNow(payload, option), undefined);
    },
    dispose: () => {
      disposed = true;
      for (const cancel of rechecks.values()) cancel();
      rechecks.clear();
    },
  };
};
