/** D-410 slice 12b, the server's part — getting paid at work (§7.5; the owner's ruling, 2026-12-12: "go with A", each
 *  reminder fixed text built from its invoice).
 *
 *  - **Its cases.** The automation that reminds is the first mail automation switched over and on, with a model, whose
 *    reminders are on (`reminds_invoices`), as 12a's follow-ups pick theirs. A sweep soon after boot and every few
 *    minutes opens a case on each open Invoice Book invoice that has a due date, owes something and names its client's
 *    email (one of the owner's own, or on the automation's blocked list, is reminded by nobody), unless a payment
 *    follow-up of the owner's in Reception → Customer jobs owns it (the owner's ruling, 2026-12-12: that follow-up does
 *    the reminding, and a case already open closes). It keeps each open case in step with its book: settled, credited
 *    or carried forward closes it, a due date moved moves its reminders, and an invoice gone from the book closes its
 *    case.
 *  - **Its reminders.** Each is Recued's own text (`aiAutomationPaymentReminderCall`), decided once at its case when its
 *    timer comes due, read fresh from the book first: it goes on its own, or asks the owner, as the automation's cells,
 *    its learning, its limits and Auto say (`gridAdmission`). It goes from the mailbox the setting names, to the client's
 *    email on the invoice, under one reconciliation id per reminder, so it never goes twice. The first opens the
 *    invoice's thread; the rest answer the one before.
 *  - **Its thread.** A reminder that went moves its case to its email's thread, as the send names it
 *    (`reminder-thread.ts`), so the client's reply lands in the case, where the AI reads and answers it. Its own copy
 *    landing back in the mailbox (`landed`) does the same where a send named none.
 *  - **Held.** While the automation is paused or off, has no model (a reply could not be read, so no reminder may go
 *    past one), or its mailbox cannot send or is not one it reads, a timer waits and is looked at again; nothing is
 *    decided.
 *
 *  Spec: D-410 §7.5, §12 (slice 12b). */
import {
  AI_AUTOMATION_INVOICE_ASK_KIND, AI_AUTOMATION_INVOICE_ASK_OPTIONS, AI_AUTOMATION_PAYMENT_REMIND,
  AI_AUTOMATION_PAYMENT_REMINDER_ATOM, aiAutomationSentLine, aiAutomationAskRows, aiAutomationInvoiceAskMessage, aiAutomationInvoiceKey,
  aiAutomationInvoiceOf,
  aiAutomationInvoiceClientOf, aiAutomationInvoiceNotice, aiAutomationInvoiceOwes, aiAutomationLearnKeyHash, aiAutomationLimits,
  aiAutomationListHas, aiAutomationOf, aiAutomationOrderWithdrawnNote, aiAutomationPastLimit, aiAutomationPaymentReminderCall,
  aiAutomationPaymentReminderSettles, aiAutomationReminderMailboxHold, aiAutomationReplyWithAiLine, aiAutomationTurnSource,
  gettingPaidDayAt, gridAdmission,
  GETTING_PAID_TIMING, parseAiAutomationInvoiceAskPayload, switchedOverAiAutomation,
  type ActionRank, type AdmissionDecision, type AiAutomationAskRow, type AiAutomationCaseEvent, type AiAutomationCaseStep,
  type AiAutomationInvoiceAskPayload, type AiAutomationInvoiceFacts, type AiAutomationPreparedCall, type ChatPlanWithdrawal,
  type AiAutomationReminderMailbox, type AiAutomationReminderMailboxes,
  type DishAiAutomation,
  type ExecutionSource, type GridLearning, type OpTermId,
} from '@recued/contracts';
import { planApproval } from '@recued/gateway';

import type { MailSendInput, MailSendResult } from '../collections/mail/mail-collection.js';
import { INVOICE_BOOK_OWNER, type RecordsStore } from '../records/store.js';
import { mailThreadLinkKey } from '../storage/mail-work-store.js';
import type { AiAutomationCase, AiAutomationCaseDetails, AiAutomationStore } from './ai-automation-store.js';
import { approvalCellAllows } from './approval-cell.js';
import { aiAutomationReplyReconciliationId, isAiAutomationReplyReconciliationId } from './case-reply.js';
import { reminderAnswers, reminderParentOf, reminderSentOf } from './reminder-thread.js';

/** A mail automation's dish, as its reminders read it: its settings as stored, read through
 *  `switchedOverAiAutomation`. */
export interface InvoiceReminderDish {
  readonly dish_id: string;
  readonly recipe_id: string;
  readonly enabled?: boolean;
  readonly ai_automation?: unknown;
}

/** The owner's books, as the reminders read them: their open invoices, and one invoice as it stands now (null: gone).
 *  Each throws when a book cannot be read (Recued locked, or the book not ready). */
export interface InvoiceRemindersBooks {
  readonly open: () => Promise<readonly AiAutomationInvoiceFacts[]>;
  readonly get: (invoice_key: string) => Promise<AiAutomationInvoiceFacts | null>;
}

/** A stored email, as the reminders read one of their own: its subject, its ids and its thread. */
export interface InvoiceReminderMail {
  readonly subject?: string;
  readonly rfc_message_id?: string;
  readonly in_reply_to?: string;
  readonly thread_id: string | null;
}

export interface InvoiceRemindersDeps {
  readonly claims?: import('./invoice-claims.js').InvoiceClaims;
  readonly store: Pick<AiAutomationStore,
    'requireReapproval' | 'clearReapproval' | 'reapproval' |
    'caseById' | 'caseByThread' | 'details' | 'step' | 'logAction' | 'settleAction' | 'waitingAsks' | 'noteAsk' | 'actionsOfCase'
    | 'noteLearnKeys' | 'learningOf' | 'teach' | 'resetLearning' | 'closeUnworked' | 'deferTimer' | 'limitCounts'
    | 'openGettingPaidCase' | 'gettingPaidCaseOf' | 'gettingPaidCasesOf' | 'openGettingPaidCases' | 'unthreadedGettingPaidCases'
    | 'reminderLanded'>;
  /** The mail automations, in a stable order: the first switched over and on, with a model and its reminders on,
   *  reminds. */
  readonly dishes: () => readonly InvoiceReminderDish[];
  readonly dishById: (dish_id: string) => InvoiceReminderDish | undefined;
  readonly books: InvoiceRemindersBooks;
  /** Every address of the owner's own mailboxes, bare: nobody is reminded at one of them. */
  readonly ownAddresses: () => ReadonlySet<string>;
  /** The owner's ruling (2026-12-12): whether a payment follow-up of theirs in Reception → Customer jobs owns an Invoice
   *  Book invoice, by its id there (`customerFollowUpOwnsInvoice`). Such an invoice is that follow-up's, never the
   *  automation's. A throw: it cannot be told, and nothing is reminded meanwhile. */
  readonly customerJobsFollowsUp: (invoice_id: string) => boolean;
  /** A mailbox by its slug: whether it can send, and whether mail sent to it arrives in Recued (a send-only SMTP account
   *  receives nothing). Undefined: not connected. */
  readonly mailbox: (slug: string) => { readonly send_capable: boolean; readonly receives: boolean } | undefined;
  /** Whether an automation takes the new mail of a mailbox (a trigger of its that is on takes it): a reminder goes only
   *  from a mailbox whose replies the automation reads, so no reminder goes past a reply nobody saw. */
  readonly reads: (dish_id: string, slug: string) => boolean;
  /** D-410 slice 12b, its fourth part — the owner's mailboxes, by slug, each with its address (its slug when it has
   *  none): what the setting offers its reminders' mailbox from. */
  readonly mailboxList: () => ReadonlyArray<{ readonly slug: string; readonly address: string }>;
  /** A send from a mailbox, as a case's reply goes (Recued's own send claims refuse a reconciliation id twice). */
  readonly sendMail: (slug: string, input: MailSendInput) => Promise<MailSendResult>;
  readonly readMail: (ref: { readonly slug: string; readonly record_id: string }) => InvoiceReminderMail | null;
  /** Recued's own send claim for a reconciliation id (D-207), or null: a failed send was not sent only on proof. */
  readonly sendClaimStatus?: (reconciliation_id: string) => string | null;
  /** Where the owner is (IANA), for the hour its reminders go. Absent, or a throw: UTC. */
  readonly ownerTimeZone?: () => string;
  /** The pause holding an automation, in words: Pause AI or its own. Undefined: none. */
  readonly paused?: (dish_id: string) => string | undefined;
  /** Whether an automation's Auto is on now, read from its dish (slice 10, part 4). Absent: as its settings say. */
  readonly autoOn?: (dish_id: string) => boolean;
  /** An ask to the owner (`NotificationBlock.ask`), answered by the handler wired at every boot. */
  readonly ask: (
    message: { readonly title: string; readonly text: string },
    options: ReadonlyArray<{ readonly id: string; readonly label: string }>,
    meta: { readonly kind: string; readonly payload: Record<string, unknown> },
  ) => Promise<{ readonly ask_id: string }>;
  /** An ask closed before the owner answered it, saying why (`NotificationBlock.cancelAsk`). */
  readonly cancelAsk?: (ask_id: string, options: { readonly note: string }) => Promise<unknown>;
  /** One notice to the owner about a case that surfaced, its place the automation's own page. */
  readonly notice?: (notice: {
    readonly dish_id: string; readonly case_id: string; readonly message: { readonly title: string; readonly text: string };
  }) => Promise<void>;
  /** A case opened, a due date moved or an approval needs a retry. Wake the worker to check the new deadline. */
  readonly timersChanged?: () => void;
  readonly now?: () => number;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

/** What the owner did that withdrew a reminder, as the case's log says it. */
export type AiAutomationInvoiceWithdrawnBy = Extract<ChatPlanWithdrawal, 'owner_answered' | 'taken_over'>;

export interface AiAutomationInvoiceReminders {
  /** A getting-paid case's timer came due (the worker's, for a case of this playbook). `held`: it waits, looked at again
   *  later. */
  readonly timer: (held: AiAutomationCase) => Promise<'settled' | 'held'>;
  /** What waits in a case withdrawn, saying why: the owner wrote in its thread or took it over, or its client wrote.
   *  `by`: the owner's doing, which its log names; absent, the automation's own. */
  readonly withdraw: (case_id: string, because: string, by?: AiAutomationInvoiceWithdrawnBy) => Promise<void>;
  /** One of the owner's own emails landed in a mailbox: a reminder's, its case keeps it and moves to its thread. */
  readonly landed: (ref: { readonly slug: string; readonly record_id: string }, mail: {
    readonly thread_id: string | null; readonly reconciliation_id?: string;
  }) => Promise<void>;
  /** The owner's answer to a reminder's ask. */
  readonly answer: (payload: Record<string, unknown>, option: string) => Promise<void>;
  /** Every open invoice gets its case, and every open case follows its book. */
  readonly sweep: () => Promise<void>;
  /** The cases whose reminder waits for the owner's yes follow their book: one whose invoice is paid now is taken back. */
  readonly followWaiting: () => Promise<void>;
  /** 2026-12-26 — a client's invoices that came to be settled since, by their numbers: what a reminder in another case of
   *  theirs must not ask for (§7.2). Read from the book now, since a payment just recorded has not closed its case yet. */
  readonly settledSince: (sender_key: string, since: number) => Promise<readonly string[]>;
  /** D-410 slice 12b, its fourth part — the mailboxes an automation's setting offers its reminders' from
   *  (`ai_automation.invoice_reminders.mailboxes`), each held by the check a reminder makes before it goes. Null: no
   *  such automation. */
  readonly mailboxes: (dish_id: string) => AiAutomationReminderMailboxes | null;
}

const ASK: AdmissionDecision = {
  verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' },
};

/** A timer held (a pause, no model, a mailbox that cannot send, a book that cannot be read) is looked at again so
 *  often. */
export const AI_AUTOMATION_INVOICE_HELD_RECHECK_MS = 60_000;

/** Why what waits in a case is withdrawn once its invoice's payment follow-up is the owner's, in Customer jobs. */
export const AI_AUTOMATION_INVOICE_FOLLOWED_UP = 'its invoice has a payment follow-up in Customer jobs';
/** One whose invoice owes nothing for now (a payment that left nothing, still open in its book) or has no due date, so
 *  often. */
export const AI_AUTOMATION_INVOICE_NOTHING_OWED_RECHECK_MS = 60 * 60_000;

export const createAiAutomationInvoiceReminders = (deps: InvoiceRemindersDeps): AiAutomationInvoiceReminders => {
  const { claims } = deps;
  claims?.connect(deps);
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);

  /** One case's work at a time, as an order's is: a timer, a sweep, an answer and a landed email each wait for the one
   *  before. */
  const lanes = new Map<string, Promise<unknown>>();
  const inLane = <T>(case_id: string, work: () => Promise<T>, failed: T): Promise<T> => {
    const next = (lanes.get(case_id) ?? Promise.resolve()).then(work, work);
    const kept = next.catch((error: unknown) => {
      log('ai automation: an invoice\'s case was not worked', { case_id, error: error instanceof Error ? error.message : String(error) });
      return failed;
    });
    lanes.set(case_id, kept);
    void kept.then(() => { if (lanes.get(case_id) === kept) lanes.delete(case_id); });
    return kept;
  };

  /** Why each case's timer waits, as last said: said again only when it changes. */
  const waitingFor = new Map<string, string>();
  /** A thread's case key, as the automation keys a mail case (its service's `threadKeyOf`). */
  const threadKeyOf = (ref: { readonly slug: string; readonly record_id: string }, thread_id: string | null): string =>
    mailThreadLinkKey({ slug: ref.slug, thread_id, seed_record_id: ref.record_id });
  const timeZone = (): string | undefined => {
    try {
      return deps.ownerTimeZone?.();
    } catch {
      return undefined;
    }
  };
  const settingsOf = (dish: InvoiceReminderDish | undefined): DishAiAutomation | undefined =>
    dish === undefined ? undefined : switchedOverAiAutomation(dish);

  const settingsFor = (dish: InvoiceReminderDish | undefined,id:string):DishAiAutomation|undefined =>
    claims ? claims.settings(id,settingsOf(dish)) : settingsOf(dish);

  /** The automation that reminds, with its settings and the mailbox its reminders go from. */
  const reminding = (): { readonly dish: InvoiceReminderDish; readonly settings: DishAiAutomation; readonly from: string } | undefined => {
    for (const dish of deps.dishes()) {
      const settings = settingsOf(dish);
      if (dish.enabled === false || settings?.reminds_invoices === undefined || settings.model_source_id === undefined) continue;
      return { dish, settings, from: settings.reminds_invoices.from };
    }
    return undefined;
  };

  /** Whom an invoice's reminders go to, or undefined when nobody is reminded of it: no email an email can go to, one of
   *  the owner's own, or one on the automation's blocked list. */
  const clientOf = (facts: AiAutomationInvoiceFacts, settings: DishAiAutomation): string | undefined => {
    const client = aiAutomationInvoiceClientOf(facts);
    if (client === undefined || deps.ownAddresses().has(client) || aiAutomationListHas(settings.blocked, client)) return undefined;
    return client;
  };

  const readInvoice = async (invoice_key: string): Promise<AiAutomationInvoiceFacts | null | 'unreadable'> => {
    try {
      return await deps.books.get(invoice_key);
    } catch (error) {
      log('ai automation: an invoice was not read', { error: error instanceof Error ? error.name : 'error' });
      return 'unreadable';
    }
  };

  /** Slice 7, part 4's way — what the automation has learned of a reminder at its ranks, for its cell (ruling 24): the
   *  reminder itself, never its client. Never throws: a learning that cannot be read is none, and the reminder asks. */
  const learnReminder = (dish_id: string, source: ExecutionSource) =>
    (at: { readonly action: ActionRank; readonly term: OpTermId | null }): GridLearning | undefined => {
      const incident_rank = aiAutomationOf(source)?.incident_rank;
      if (incident_rank === undefined) return undefined;
      try {
        const atom = AI_AUTOMATION_PAYMENT_REMINDER_ATOM;
        const key_hash = aiAutomationLearnKeyHash({ automation_id: dish_id, action_rank: at.action, incident_rank, term: at.term, atom });
        deps.store.noteLearnKeys({
          dish_id, tool_name: AI_AUTOMATION_PAYMENT_REMIND, action_rank: at.action, incident_rank, term: at.term,
          keys: [{ key_hash, atom }],
        });
        const standing = deps.store.learningOf(dish_id, [key_hash]);
        return { keys: [key_hash], per: 'call', learned: standing.learned, approvals: standing.approvals };
      } catch (error) {
        log('ai automation learning was not read', { dish_id, error: error instanceof Error ? error.message : String(error) });
        return undefined;
      }
    };
  /** The owner's no, or a reminder that failed once let go, resets what it had learned (D-348 Q4). */
  const unlearn = (action_id: string, reason: 'denied' | 'failed'): void => {
    try {
      deps.store.resetLearning(action_id, reason);
    } catch (error) {
      log('ai automation learning was not reset', { action_id, error: error instanceof Error ? error.message : String(error) });
    }
  };

  /** Why a reminder its cell lets go waits for the owner instead (§4, §5): the automation acted on its own as often as
   *  its limits allow. A count that cannot be read holds it. */
  const pastLimitOf = (held: AiAutomationCase, settings: DishAiAutomation): string | undefined => {
    try {
      const counts = deps.store.limitCounts(held.dish_id, held.sender_key, now());
      return aiAutomationPastLimit({ limits: aiAutomationLimits(settings, counts), counts, reply: false });
    } catch (error) {
      log('ai automation limits were not read', { dish_id: held.dish_id, error: String(error) });
      return 'its limits could not be read';
    }
  };

  /** The reminder's source, as the host fills a case's turn from the dish now, with Auto on once the owner switched it
   *  on. */
  const sourceOf = (held: AiAutomationCase, dish: InvoiceReminderDish, settings: DishAiAutomation): ExecutionSource => {
    const turn = aiAutomationTurnSource({
      dish_id: dish.dish_id, recipe_id: dish.recipe_id, settings, case_id: held.case_id, incident_rank: held.rank,
      playbook: 'getting_paid',
    });
    return { ...turn, ai_automation: { ...turn.ai_automation, ...(deps.autoOn?.(dish.dish_id) === true ? { auto_on: true } : {}) } };
  };

  /** What waits in the case, withdrawn: its action settled first, so an answer that got there first wins and a late
   *  one does nothing, then its ask closed, saying why. `by`: the owner's doing, kept so the case's log names it;
   *  absent, the automation withdrew it itself. */
  const withdrawWaiting = async (case_id: string, because: string, by?: AiAutomationInvoiceWithdrawnBy): Promise<void> => {
    for (const waiting of deps.store.waitingAsks(case_id)) {
      if (waiting.tool_name !== AI_AUTOMATION_PAYMENT_REMIND) continue;
      if (!deps.store.settleAction(waiting.action_id, 'withdrawn', by)) continue;
      if (waiting.ask_id === undefined || deps.cancelAsk === undefined) continue;
      await deps.cancelAsk(waiting.ask_id, { note: aiAutomationOrderWithdrawnNote(because) }).catch(() => undefined);
    }
  };

  /** One event in the case, and what its step says the host does (§7.1): what waits is withdrawn, and a surfacing is
   *  one notice, naming the invoice as its book holds it now. `say`: what the notice says happened, in place of the
   *  step's own words. */
  const stepCase = async (
    case_id: string, event: AiAutomationCaseEvent, facts?: AiAutomationInvoiceFacts, say?: string,
  ): Promise<AiAutomationCaseStep | null> => {
    const zone = timeZone();
    const stepped = deps.store.step(case_id, event, zone !== undefined ? { time_zone: zone } : {});
    if (stepped === null) return null;
    if (stepped.effects.includes('withdraw')) await withdrawWaiting(case_id, stepped.because);
    if (stepped.effects.includes('surface')) await noticeOf(case_id, say ?? stepped.because, stepped.life.handed_over, facts);
    return stepped;
  };

  const noticeOf = async (case_id: string, because: string, handed_over: boolean, known?: AiAutomationInvoiceFacts): Promise<void> => {
    if (deps.notice === undefined) return;
    const held = deps.store.caseById(case_id);
    if (held === null || held.life.playbook !== 'getting_paid') return;
    const read = known ?? await readInvoice(held.life.invoice_key);
    const facts = read === null || read === 'unreadable' ? undefined : read;
    await deps.notice({ dish_id: held.dish_id, case_id, message: aiAutomationInvoiceNotice(facts, because, handed_over) })
      .catch((error: unknown) => {
        log('ai automation: an invoice\'s notice was not sent', { case_id, error: error instanceof Error ? error.message : String(error) });
      });
  };

  /** The case follows its invoice as its book holds it now: closed as the book closed it, its reminders moved with its
   *  due date, closed when it is gone. The invoice, while it is open; null once the case closed or nothing follows. */
  const follow = async (held: AiAutomationCase): Promise<AiAutomationInvoiceFacts | null | 'unreadable'> => {
    if (held.life.playbook !== 'getting_paid' || held.life.closed) return null;
    const life = held.life;
    const facts = await readInvoice(life.invoice_key);
    if (facts === 'unreadable') return facts;
    if (facts === null || facts.status === 'other') {
      // Gone from its book, or a state Recued does not know: nothing is reminded. A case the owner holds stays theirs,
      // and closes when they hand it back.
      if (deps.store.closeUnworked(held.case_id) !== null) {
        await withdrawWaiting(held.case_id, 'its invoice is no longer in your book');
        log('ai automation: an invoice\'s case closed: its invoice is gone', { case_id: held.case_id });
      }
      return null;
    }
    if (facts.status !== 'open') {
      await stepCase(held.case_id, { kind: 'invoice', at: now(), fact: facts.status }, facts);
      return null;
    }
    const due_at = facts.due_on === undefined ? null : gettingPaidDayAt(facts.due_on, timeZone());
    if (due_at !== null && due_at !== life.due_at) {
      await stepCase(held.case_id, { kind: 'invoice', at: now(), fact: 'due_moved', due_at }, facts);
      deps.timersChanged?.();
    }
    return facts;
  };

  /** Whether a payment follow-up of the owner's in Customer jobs owns the invoice (the owner's ruling, 2026-12-12), or
   *  `unreadable` when that cannot be told. */
  const followedUpInCustomerJobs = (invoice_key: string): boolean | 'unreadable' => {
    const invoice = aiAutomationInvoiceOf(invoice_key);
    if (invoice === null) return false;
    try {
      return deps.customerJobsFollowsUp(invoice.id);
    } catch {
      return 'unreadable';
    }
  };

  /** Decided once at the case: this reminder was decided already, unless what was decided was withdrawn (the case asks
   *  again for what it is now). */
  const decidedAlready = (case_id: string, settles: string): boolean =>
    deps.store.actionsOfCase(case_id, 500).some((logged) => logged.tool_name === AI_AUTOMATION_PAYMENT_REMIND
      && logged.settles === settles && logged.outcome !== 'withdrawn');

  /** The reminder as it would go now: Recued's text from the invoice as its book holds it, to its client, from the
   *  setting's mailbox, with the AI line the automation's settings hold. */
  const prepare = (
    held: AiAutomationCase, settings: DishAiAutomation, facts: AiAutomationInvoiceFacts, reminder: number,
    details: AiAutomationCaseDetails,
  ): AiAutomationPreparedCall => {
    const aiLine = aiAutomationSentLine(settings);
    return aiAutomationPaymentReminderCall({
      facts, reminder, from: settings.reminds_invoices!.from,
      ...(aiLine !== undefined ? { ai_line: aiLine } : {}),
      // Its earlier reminders went to the client the case opened with: a client changed since asks every time.
      ...(held.life.playbook === 'getting_paid' && held.life.reminders > 0 ? { sent_to: details.sender } : {}),
    });
  };

  /** Save a fresh review, never permission to send. The worker may be asleep until next week. */
  const retryApproval = ({ case_id, action_id, reminder }: AiAutomationInvoiceAskPayload): void => {
    if (deps.store.requireReapproval(case_id, action_id, { send: 'invoice', reminder },
      now() + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS)) deps.timersChanged?.();
  };

  /** One reminder, decided once at its case into its log: sent, asked, or refused (a no in the case). */
  const decide = async (
    case_id: string, facts: AiAutomationInvoiceFacts, reminder: number, reapproval = false,
  ): Promise<'held' | void> => {
    // Withdrawing a previous ask and reading the thread can take time. Decide against the live case and settings.
    const details = await deps.store.details(case_id);
    const held = deps.store.caseById(case_id);
    if (held === null || held.life.playbook !== 'getting_paid' || held.life.closed || held.life.handed_over
      || !held.life.reminded || held.life.slot !== reminder) return;
    const dish = deps.dishById(held.dish_id);
    const settings = settingsFor(dish,case_id);
    if (details === null || dish === undefined || settings?.reminds_invoices === undefined || heldBack(dish, settings) !== undefined) {
      deps.store.deferTimer(case_id, now() + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS, { send: 'invoice', reminder });
      deps.timersChanged?.();
      return 'held';
    }
    // Nobody is reminded at one of the owner's own addresses, or one on the automation's blocked list.
    if (clientOf(facts, settings) === undefined) return;
    const call = prepare(held, settings, facts, reminder, details);
    if (!call.ok) {
      log('ai automation: a payment reminder was not prepared', { case_id: held.case_id, reminder, why: call.detail });
      return;
    }
    if (decidedAlready(held.case_id, call.settles)) return;
    const args_hash = planApproval.computePlanArgsHash(call.args);
    const source = sourceOf(held, dish, settings);
    const pastLimit = pastLimitOf(held, settings);
    const decision = gridAdmission({
      source, op: AI_AUTOMATION_PAYMENT_REMIND, risk: 'write', args: call.args, terms: call.terms, base: ASK,
      ...(call.send_rule !== undefined ? { sendRule: call.send_rule } : {}),
      ...(pastLimit !== undefined ? { pastLimit } : {}),
      ...(claims?.forCase(case_id) ? { ownerAlwaysAsks:'Review each selected invoice reminder.' }
        : reapproval ? { ownerAlwaysAsks: 'The previous approval could not be used. Review the reminder again.' } : {}),
      ...(!claims?.forCase(case_id) && {learning: learnReminder(dish.dish_id, source)}),
    });
    if (decision?.grid === undefined) return;
    const logged = deps.store.logAction({
      case_id: held.case_id, dish_id: dish.dish_id, session_id: held.chat_session_id ?? '', turn_id: `invoice:${String(reminder)}`,
      tool_name: AI_AUTOMATION_PAYMENT_REMIND, grid: decision.grid, args_hash, settles: call.settles,
    });
    if (decision.grid.action === 'run') {
      await send(held.case_id, settings, call, details, { unreviewed: true, ...(logged !== null ? { action_id: logged.action_id } : {}) });
      return;
    }
    if (decision.grid.action === 'refuse') {
      await stepCase(held.case_id, { kind: 'no', at: now(), cause: 'not_allowed' }, facts);
      return;
    }
    if (logged === null) return;
    return askAbout(held, facts, reminder, call.rows ?? [], aiAutomationAskRows(decision.grid, { inCase: true }), logged.action_id);
  };

  const askAbout = async (
    held: AiAutomationCase, facts: AiAutomationInvoiceFacts, reminder: number, rows: readonly AiAutomationAskRow[],
    why: readonly AiAutomationAskRow[], action_id: string,
  ): Promise<'held' | void> => {
    const payload = { case_id: held.case_id, action_id, reminder };
    try {
      const { ask_id } = await deps.ask(aiAutomationInvoiceAskMessage(facts, rows, why), AI_AUTOMATION_INVOICE_ASK_OPTIONS, {
        kind: AI_AUTOMATION_INVOICE_ASK_KIND,
        payload,
      });
      // Kept with its action, to withdraw it should the case move on first. One answered meanwhile keeps none.
      deps.store.noteAsk(action_id, ask_id);
    } catch (error) {
      retryApproval(payload);
      log('ai automation: a payment reminder\'s ask was not raised', { case_id: held.case_id, error: error instanceof Error ? error.name : 'error' });
      return 'held';
    }
  };

  /** One reminder sent (§7.5): from the setting's mailbox, the AI line its settings hold as it goes (§5), marked
   *  automatic when nobody read it first; the first opens the invoice's thread, the rest answer the reminder before it,
   *  in its thread, under the same subject, so each goes as its ask showed it. Then its case moves once, read from the
   *  case: an earlier attempt that went (`already_sent`) may have stopped before it moved it. A send that failed is the
   *  owner's: its case is handed to them, saying whether it may have gone. */
  const send = async (
    case_id: string, settings: DishAiAutomation, call: Extract<AiAutomationPreparedCall, { ok: true }>,
    details: AiAutomationCaseDetails, options: { readonly unreviewed: boolean; readonly action_id?: string },
  ): Promise<void> => {
    const args = call.args as { readonly to: string; readonly from: string; readonly subject: string; readonly body: string; readonly reminder: number };
    const parent = reminderParentOf(details, deps.readMail);
    const reconciliation_id = aiAutomationReplyReconciliationId(case_id, call.settles);
    let sent: MailSendResult;
    try {
      sent = await deps.sendMail(args.from, {
        to: [args.to],
        subject: args.subject,
        body_text: aiAutomationReplyWithAiLine(args.body, aiAutomationSentLine(settings)),
        ...(options.unreviewed ? { automatic: true } : {}),
        ...reminderAnswers(details, parent, args.from),
        reconciliation_id,
        ...(claims?.forCase(case_id) && { before_dispatch: () => {
          const current = deps.store.caseById(case_id);
          const dish = current && deps.dishById(current.dish_id);
          if (options.unreviewed || !current || current.life.playbook !== 'getting_paid' || current.life.closed
            || current.life.handed_over || !current.life.reminded || current.life.slot !== args.reminder
            || !dish || !settingsFor(dish,case_id) || heldBack(dish,settingsFor(dish,case_id)) !== undefined)
            throw new Error('This invoice approval changed before dispatch.');
        }}),
      });
    } catch (error) {
      // ⛔ "Not sent" only on proof (D-207): no claim, the provider's refusal, or the owner's word. Either way the owner is
      // told, and the case is theirs: a reminder that may have gone is never sent again on its own.
      const claim = deps.sendClaimStatus?.(reconciliation_id) ?? null;
      const proven = claim === null || claim === 'not_sent' || claim === 'released';
      log('ai automation: a payment reminder was not sent', { case_id, error: error instanceof Error ? error.name : 'error', claim });
      if (options.action_id !== undefined) unlearn(options.action_id, 'failed');
      await stepCase(case_id, { kind: 'no', at: now(), cause: 'vendor_error' }, undefined, proven
        ? `its reminder ${String(args.reminder)} was not sent (${(error instanceof Error ? error.message : String(error)).slice(0, 200)})`
        : `its reminder ${String(args.reminder)} may have gone, and Recued could not tell: look in the mailbox's sent mail`
          + ' before you send it again');
      return;
    }
    // Its thread, from the send itself: its copy may never land here, and the client's answer must be heard either way.
    const went = reminderSentOf(args.from, sent, parent);
    if (went !== undefined) {
      try { await deps.store.reminderLanded(case_id, went); } catch (error) {
        log('ai automation: a payment reminder\'s thread was not kept', { case_id, error: error instanceof Error ? error.name : 'error' });
      }
    }
    const after = deps.store.caseById(case_id);
    if (after !== null && after.life.playbook === 'getting_paid' && after.life.reminded === true && after.life.slot === args.reminder) {
      await stepCase(case_id, { kind: 'reply_sent', at: now(), by: 'automation', offers_fix: false, reminder: true });
    }
    log('ai automation: a payment reminder sent', { case_id, reminder: args.reminder, ...(sent.already_sent === true ? { earlier: true } : {}) });
  };

  /** Why a case's timer waits, or undefined: it may act. */
  const heldBack = (dish: InvoiceReminderDish | undefined, settings: DishAiAutomation | undefined): string | undefined => {
    if (dish === undefined || settings === undefined || dish.enabled === false) return 'its automation is off';
    if (settings.paused === true || deps.paused?.(dish.dish_id) !== undefined) return 'its automation is paused';
    // Without a model no reply is read, so no reminder may go past one the client wrote.
    if (settings.model_source_id === undefined) return 'its automation has no model';
    if (settings.reminds_invoices === undefined) return undefined;
    // A client's reply to a reminder goes to the mailbox it came from: one the automation does not read would let the
    // next reminder go past it. Its setting offers mailboxes by the same check.
    const from = settings.reminds_invoices.from;
    const hold = aiAutomationReminderMailboxHold(deps.mailbox(from), deps.reads(dish.dish_id, from));
    return hold === 'cannot_send' ? 'its mailbox cannot send'
      : hold === 'not_read' ? 'it does not read the mailbox its reminders go from' : undefined;
  };

  /** A timer looked at: its reason to wait forgotten once it no longer waits. */
  const timerNow = async (case_id: string): Promise<'settled' | 'held'> => {
    const outcome = await timerStep(case_id);
    if (outcome !== 'held') waitingFor.delete(case_id);
    return outcome;
  };

  const timerStep = async (case_id: string): Promise<'settled' | 'held'> => {
    const held = deps.store.caseById(case_id);
    if (held === null || held.life.playbook !== 'getting_paid' || held.life.closed) return 'settled';
    const dish = deps.dishById(held.dish_id);
    const settings = settingsFor(dish,case_id);
    const holding = heldBack(dish, settings);
    const wait = (why: string, ms = AI_AUTOMATION_INVOICE_HELD_RECHECK_MS): 'held' => {
      deps.store.deferTimer(case_id, now() + ms);
      // Said once for each reason, not at every look.
      if (waitingFor.get(case_id) !== why) log('ai automation: a payment reminder waits', { case_id, why });
      waitingFor.set(case_id, why);
      return 'held';
    };
    if (holding !== undefined) return wait(holding);
    // Its reminders turned off: the case closes, and what waits in it is withdrawn.
    if (settings!.reminds_invoices === undefined) {
      if (deps.store.closeUnworked(case_id) !== null) await withdrawWaiting(case_id, 'you turned its reminders off');
      return 'settled';
    }
    const facts = await follow(held);
    if (facts === 'unreadable') return wait('its book cannot be read');
    if (facts === null) return 'settled';
    const latest = deps.dishById(held.dish_id);
    const hold = heldBack(latest, settingsFor(latest,case_id));
    if (hold !== undefined) return wait(hold);
    const current = deps.store.caseById(case_id);
    if (current === null || current.life.playbook !== 'getting_paid' || current.life.closed || current.life.handed_over) return 'settled';
    // Its invoice followed up in Customer jobs: that follow-up's, so the case closes and what waits is withdrawn. One
    // that cannot be told waits, deciding nothing.
    const elsewhere = followedUpInCustomerJobs(current.life.invoice_key);
    if (elsewhere === 'unreadable') return wait('its follow-ups in Customer jobs cannot be read');
    if (elsewhere) {
      if (deps.store.closeUnworked(case_id) !== null) await withdrawWaiting(case_id, AI_AUTOMATION_INVOICE_FOLLOWED_UP);
      return 'settled';
    }
    if (clientOf(facts, settings!) === undefined) {
      if (deps.store.closeUnworked(case_id) !== null) await withdrawWaiting(case_id, 'its invoice names no client to remind');
      return 'settled';
    }
    if (!aiAutomationInvoiceOwes(facts)) return wait('its invoice owes nothing now', AI_AUTOMATION_INVOICE_NOTHING_OWED_RECHECK_MS);
    // Its due date taken off the invoice: a reminder has no date to say until it has one again.
    if (facts.due_on === undefined) return wait('its invoice has no due date', AI_AUTOMATION_INVOICE_NOTHING_OWED_RECHECK_MS);
    const stepped = await stepCase(case_id, { kind: 'timer', at: now(),
      ...(claims?.forCase(case_id) && {remaining_invoice_slots_only:true}) }, facts);
    const after = deps.store.caseById(case_id);
    if (stepped === null || after === null || after.life.playbook !== 'getting_paid') return 'settled';
    if (stepped.effects.includes('remind')) {
      deps.store.clearReapproval(case_id);
      return await decide(case_id, facts, after.life.slot) ?? 'settled';
    }
    // A reminder the owner said yes to while it was held, still the one waiting: asked about again, as it is now.
    const again = deps.store.reapproval(case_id);
    if (again?.send === 'invoice') {
      if (again.reminder === after.life.slot && after.life.reminded === true && !after.life.handed_over) {
        if (await decide(case_id, facts, again.reminder, true) === 'held') return 'held';
      }
      deps.store.clearReapproval(case_id);
    }
    return 'settled';
  };

  const answerNow = async (payload: AiAutomationInvoiceAskPayload, option: string): Promise<void> => {
    if (option !== 'yes') {
      if (deps.store.settleAction(payload.action_id, 'denied')) {
        // The owner's no resets what the reminder had learned (D-348 Q4), and hands the case to them (ruling 12).
        unlearn(payload.action_id, 'denied');
        await stepCase(payload.case_id, { kind: 'no', at: now(), cause: 'denied' });
      }
      return;
    }
    const held = deps.store.caseById(payload.case_id);
    const logged = deps.store.waitingAsks(payload.case_id).find((action) => action.action_id === payload.action_id);
    if (held === null || logged?.tool_name !== AI_AUTOMATION_PAYMENT_REMIND || held.life.playbook !== 'getting_paid') return;
    const initial = deps.dishById(held.dish_id);
    const before = settingsFor(initial,payload.case_id);
    if (before?.reminds_invoices === undefined) {
      deps.store.settleAction(payload.action_id, 'withdrawn');
      return;
    }
    // A yes while it is held goes nowhere: the ask is withdrawn, to be asked again once the hold lifts, as a paid
    // document's is. Its timer looks again soon.
    if (heldBack(initial, before) !== undefined) {
      retryApproval(payload);
      return;
    }
    // The yes is for the reminder as it was asked: its invoice read again, and the reminder made again from it. One that
    // closed meanwhile sends nothing; one whose text changed (a payment that left less owed) is asked again as it is.
    const facts = await follow(held);
    if (facts === 'unreadable') {
      retryApproval(payload);
      return;
    }
    if (facts === null) {
      deps.store.settleAction(payload.action_id, 'withdrawn');
      return;
    }
    // No asynchronous reads between this check and dispatch. Pause must win even during the book read.
    const details = await deps.store.details(payload.case_id);
    const current = deps.store.caseById(payload.case_id);
    if (current === null || current.life.playbook !== 'getting_paid' || current.life.closed) return;
    const dish = deps.dishById(current.dish_id);
    const settings = settingsFor(dish,payload.case_id);
    if (current.life.handed_over || !current.life.reminded || current.life.slot !== payload.reminder
      || settings?.reminds_invoices === undefined || clientOf(facts, settings) === undefined) {
      deps.store.settleAction(payload.action_id, 'withdrawn');
      return;
    }
    if (details === null || heldBack(dish, settings) !== undefined) {
      retryApproval(payload);
      return;
    }
    // Followed up in Customer jobs meanwhile: nothing is sent, and the case closes. One that cannot be told sends
    // nothing either: withdrawn, as a yes while held is, and asked again once it can be told.
    const elsewhere = followedUpInCustomerJobs(current.life.invoice_key);
    if (elsewhere === 'unreadable') {
      retryApproval(payload);
      return;
    }
    if (elsewhere) {
      deps.store.settleAction(payload.action_id, 'withdrawn');
      if (deps.store.closeUnworked(payload.case_id) !== null) await withdrawWaiting(payload.case_id, AI_AUTOMATION_INVOICE_FOLLOWED_UP);
      return;
    }
    if (!approvalCellAllows(current, settings, logged)) {
      if (deps.store.settleAction(payload.action_id, 'withdrawn')) {
        await stepCase(payload.case_id, { kind: 'no', at: now(), cause: 'not_allowed' }, facts);
      }
      return;
    }
    const call = prepare(current, settings, facts, payload.reminder, details);
    if (!call.ok || planApproval.computePlanArgsHash(call.args) !== logged.args_hash) {
      if (deps.store.settleAction(payload.action_id, 'withdrawn') && call.ok) {
        // Other approvals may have taught the rule while this one waited. The changed text still needs its own yes.
        await decide(payload.case_id, facts, payload.reminder, true);
      }
      return;
    }
    if (!deps.store.settleAction(payload.action_id, 'approved')) return;
    // Approved as it was asked: it teaches its key, where its cell is Ask until learned (ruling 24).
    try {
      const learned = claims?.forCase(payload.case_id) ? [] : deps.store.teach(payload.action_id);
      if (learned.length > 0) log('ai automation learned', { case_id: payload.case_id, action_id: payload.action_id, keys: learned.length });
    } catch (error) {
      log('ai automation learning was not kept', { action_id: payload.action_id, error: error instanceof Error ? error.message : String(error) });
    }
    await send(payload.case_id, settings, call, details, { unreviewed: false, action_id: payload.action_id });
  };

  /** One open case in step with its book, and with its automation: one whose reminders were turned off, or whose dish is
   *  gone, closes. */
  const followOne = async (case_id: string): Promise<void> => {
    const held = deps.store.caseById(case_id);
    if (held === null || held.life.playbook !== 'getting_paid' || held.life.closed) return;
    const dish = deps.dishById(held.dish_id);
    const settings = settingsFor(dish,case_id);
    if (dish === undefined || (settings !== undefined && settings.reminds_invoices === undefined)) {
      if (deps.store.closeUnworked(case_id) !== null) await withdrawWaiting(case_id, 'its reminders are off');
      return;
    }
    const facts = await follow(held);
    // Still open by its book, and its invoice followed up in Customer jobs since: that follow-up's, so the case closes.
    // One that cannot be told is left to its timer.
    if (facts === null || facts === 'unreadable' || followedUpInCustomerJobs(held.life.invoice_key) !== true) return;
    if (deps.store.closeUnworked(case_id) !== null) {
      await withdrawWaiting(case_id, AI_AUTOMATION_INVOICE_FOLLOWED_UP);
      log('ai automation: an invoice\'s case closed: it is followed up in Customer jobs', { case_id });
    }
  };

  const followWaiting = async (): Promise<void> => {
    for (const open of deps.store.openGettingPaidCases()) {
      if (deps.store.waitingAsks(open.case_id).length > 0) await inLane(open.case_id, () => followOne(open.case_id), undefined);
    }
  };

  const settledSince = async (sender_key: string, since: number): Promise<readonly string[]> => {
    const settled: string[] = [];
    for (const { life } of deps.store.gettingPaidCasesOf(sender_key, since)) {
      const facts = life.playbook === 'getting_paid' ? await readInvoice(life.invoice_key) : null;
      if (facts !== null && facts !== 'unreadable' && (facts.status === 'settled' || facts.status === 'credited')) settled.push(facts.ref);
    }
    return settled;
  };

  const sweep = async (): Promise<void> => {
    for (const open of deps.store.openGettingPaidCases()) await inLane(open.case_id, () => followOne(open.case_id), undefined);
    await claims?.drain();
    const chosen = reminding();
    if (chosen === undefined) return;
    let invoices: readonly AiAutomationInvoiceFacts[];
    try {
      invoices = await deps.books.open();
    } catch (error) {
      log('ai automation: open invoices were not read', { error: error instanceof Error ? error.name : 'error' });
      return;
    }
    let opened = 0;
    for (const facts of invoices) {
      if (facts.status !== 'open' || facts.due_on === undefined || !aiAutomationInvoiceOwes(facts)) continue;
      const client = clientOf(facts, chosen.settings);
      if (client === undefined || claims?.claimed(facts.invoice_key) || deps.store.gettingPaidCaseOf(facts.invoice_key) !== null) continue;
      if (followedUpInCustomerJobs(facts.invoice_key) !== false) continue;
      const zone = timeZone();
      const result = await deps.store.openGettingPaidCase({
        dish_id: chosen.dish.dish_id, invoice_key: facts.invoice_key, sender: client, slug: chosen.from, due_on: facts.due_on,
        reserve: () => !claims?.claimed(facts.invoice_key) && followedUpInCustomerJobs(facts.invoice_key) === false,
        ...(zone !== undefined ? { time_zone: zone } : {}),
      });
      if (result?.opened === true) {
        opened += 1;
        log('ai automation: an invoice\'s case opened', { dish_id: chosen.dish.dish_id, case_id: result.case.case_id });
      }
    }
    if (opened > 0) deps.timersChanged?.();
  };

  const landed = async (
    ref: { readonly slug: string; readonly record_id: string },
    mail: { readonly thread_id: string | null; readonly reconciliation_id?: string },
  ): Promise<void> => {
    const id = mail.reconciliation_id;
    if (!isAiAutomationReplyReconciliationId(id)) return;
    const threaded = mail.thread_id === null ? null : deps.store.caseByThread(threadKeyOf(ref, mail.thread_id));
    const candidates = [...(threaded?.life.playbook === 'getting_paid' ? [threaded] : []), ...deps.store.unthreadedGettingPaidCases()];
    for (const held of candidates) {
      if (held.life.playbook !== 'getting_paid') continue;
      const { invoice_key } = held.life;
      const mine = Array.from({ length: GETTING_PAID_TIMING.reminders }, (_, index) => index + 1)
        .some((reminder) => aiAutomationReplyReconciliationId(held.case_id, aiAutomationPaymentReminderSettles(invoice_key, reminder)) === id);
      if (!mine) continue;
      await inLane(held.case_id, async () => {
        const moved = await deps.store.reminderLanded(held.case_id, {
          ...(mail.thread_id !== null ? { thread_key: threadKeyOf(ref, mail.thread_id) } : {}),
          slug: ref.slug, thread_id: mail.thread_id, mail: ref,
        });
        if (moved) log('ai automation: an invoice\'s case took its thread', { case_id: held.case_id });
      }, undefined);
      return;
    }
  };

  /** Each mailbox the automation reads, then the one its setting names when it is not among them; and the automation
   *  that reminds, when it is another. */
  const mailboxes = (dish_id: string): AiAutomationReminderMailboxes | null => {
    const dish = deps.dishById(dish_id);
    if (dish === undefined || dish.ai_automation === undefined) return null;
    const from = settingsOf(dish)?.reminds_invoices?.from;
    const listed = deps.mailboxList();
    const offer = (slug: string, address: string): AiAutomationReminderMailbox => {
      const held = aiAutomationReminderMailboxHold(deps.mailbox(slug), deps.reads(dish_id, slug));
      return { slug, address, ...(held !== undefined ? { held } : {}) };
    };
    const read = listed.filter((box) => deps.reads(dish_id, box.slug)).map((box) => offer(box.slug, box.address));
    const named = from === undefined || read.some((box) => box.slug === from)
      ? [] : [offer(from, listed.find((box) => box.slug === from)?.address ?? from)];
    const by = reminding()?.dish.dish_id;
    return { mailboxes: [...read, ...named], ...(by !== undefined && by !== dish_id ? { reminded_by: by } : {}) };
  };

  return {
    mailboxes,
    timer: async (held) => {
      const outcome = await inLane(held.case_id, () => timerNow(held.case_id), 'failed' as const);
      if (outcome !== 'failed') return outcome;
      // Looked at again later, as the worker does with a timer that throws: one that keeps failing never spins.
      try { deps.store.deferTimer(held.case_id, now() + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS); } catch { /* the worker's own catch */ }
      return 'held';
    },
    withdraw: (case_id, because, by) => inLane(case_id, () => {
      deps.store.clearReapproval(case_id);
      return withdrawWaiting(case_id, because, by);
    }, undefined),
    landed,
    answer: async (raw, option) => {
      const payload = parseAiAutomationInvoiceAskPayload(raw);
      if (payload !== null) await inLane(payload.case_id, () => answerNow(payload, option), undefined);
    },
    sweep,
    followWaiting,
    settledSince,
  };
};

/** When the invoice sweep runs: soon after boot (the server's asks are up by then), then every five minutes, as the
 *  follow-ups' sweep does. */
export const AI_AUTOMATION_INVOICE_SWEEP_FIRST_MS = 30_000;
export const AI_AUTOMATION_INVOICE_SWEEP_EVERY_MS = 5 * 60_000;

/** The sweep as `recued serve` runs it: once soon after boot, then every few minutes, never two at once. Returns its
 *  stop. */
export const startAiAutomationInvoiceSweeps = (
  work: Pick<AiAutomationInvoiceReminders, 'sweep'>,
  options: {
    readonly first_ms?: number; readonly every_ms?: number;
    readonly log?: (message: string, detail?: Record<string, unknown>) => void;
  } = {},
): (() => void) => {
  let sweeping = false;
  const once = (): void => {
    if (sweeping) return;
    sweeping = true;
    void work.sweep().catch((error: unknown) => {
      options.log?.('invoices were not swept', { error: error instanceof Error ? error.message : String(error) });
    }).finally(() => { sweeping = false; });
  };
  const first = setTimeout(once, options.first_ms ?? AI_AUTOMATION_INVOICE_SWEEP_FIRST_MS);
  first.unref?.();
  const every = setInterval(once, options.every_ms ?? AI_AUTOMATION_INVOICE_SWEEP_EVERY_MS);
  every.unref?.();
  return () => { clearTimeout(first); clearInterval(every); };
};

/** Invoice Book's invoices, as the reminders read them, from the owner's records (`INVOICE_BOOK_OWNER`): its open ones
 *  a page at a time, and one by its key. A book that is not installed, or was uninstalled with its records kept, has
 *  none, and an invoice in it is gone; one not ready (its records moving) cannot be read, and its cases wait. */
export const invoiceBookBooks = (
  records: Pick<RecordsStore, 'getNamespaceState' | 'ownerSearch' | 'ownerGet'>,
): InvoiceRemindersBooks => {
  /** Ready: read. Not installed, or uninstalled: none. Anything else throws. */
  const ready = (): boolean => {
    const state = records.getNamespaceState(INVOICE_BOOK_OWNER);
    if (state === null || state.state === 'orphaned') return false;
    if (state.state !== 'ready') throw new Error('Invoice Book is not ready to read');
    return true;
  };
  return {
    open: async () => {
      if (!ready()) return [];
      const open: AiAutomationInvoiceFacts[] = [];
      let cursor: string | undefined;
      // At most 50 pages of 200 open invoices: a book holding more is read that far.
      for (let page = 0; page < 50; page += 1) {
        const found = records.ownerSearch({
          owner: INVOICE_BOOK_OWNER, entity: 'invoice', filters: { status: 'open' }, limit: 200,
          ...(cursor !== undefined ? { cursor } : {}),
        });
        for (const record of found.records) {
          const facts = invoiceBookFactsOf(record);
          if (facts !== null) open.push(facts);
        }
        if (found.next_cursor === undefined) break;
        cursor = found.next_cursor;
      }
      return open;
    },
    get: async (invoice_key) => {
      const named = aiAutomationInvoiceOf(invoice_key);
      if (named === null || named.book !== 'invoice-book' || !ready()) return null;
      const record = records.ownerGet(INVOICE_BOOK_OWNER, 'invoice', named.id);
      return record === null ? null : invoiceBookFactsOf(record);
    },
  };
};

/** Invoice Book's invoice, as a getting-paid case reads it (`AiAutomationInvoiceFacts`); null for a record that is not
 *  one it can read: no id, number or currency, or an amount that is no decimal. */
export const invoiceBookFactsOf = (record: Readonly<Record<string, unknown>>): AiAutomationInvoiceFacts | null => {
  const text = (field: string): string | undefined => {
    const value = record[field];
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  };
  const id = text('id');
  const ref = text('ref');
  const currency = text('currency');
  const outstanding = text('outstanding');
  if (id === undefined || ref === undefined || currency === undefined || outstanding === undefined
    || !/^-?\d+(?:\.\d+)?$/u.test(outstanding)) {
    return null;
  }
  const status = text('status');
  const due = text('due_on');
  const client = text('client_contact');
  return {
    invoice_key: aiAutomationInvoiceKey('invoice-book', id), ref, client_name: text('client_name') ?? '', currency, outstanding,
    ...(client !== undefined ? { client_email: client } : {}),
    ...(due !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(due) ? { due_on: due } : {}),
    status: status === 'open' || status === 'settled' || status === 'credited' || status === 'carried_forward' ? status : 'other',
  };
};
