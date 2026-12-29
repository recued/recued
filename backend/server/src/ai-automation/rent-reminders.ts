/** D-410 slice 12e, its fourth part — rent at work (§7.5, §12 slice 12e; ruling 34: "Yes, asking me first" and "One day
 *  you set").
 *
 *  - **Its cases.** The automation that chases rent is the first mail automation switched over and on, with a model,
 *    that takes tenants' requests with rent on (`tenant_requests.rent`), as invoices' reminders pick theirs. A sweep soon
 *    after boot and every few minutes opens a case on each contract live in Rental Book whose tenant has an email (one of
 *    the owner's own, or on the automation's blocked list, is reminded by nobody), and keeps each open case in step with
 *    the book and the setting: its tenancy ended, or gone from the book, closes it, as does rent turned off or its
 *    automation gone; the day of the month changed moves its reminders; and a reminder still asked of the owner when the
 *    statement shows nothing owing any more is withdrawn. A case the owner holds is left to them.
 *  - **Its reminders.** Each month, 7 days after the day the rent falls due and again 14 days after, at 9:00 where the
 *    owner is, the case reads the tenant's statement: owing, a reminder is asked of the owner, every time, in Recued's own
 *    words from the statement (`aiAutomationRentReminderCall`); nothing owing, that reminder is passed over. Approved, the
 *    statement is read again first, and the reminder goes from the setting's mailbox to the tenant's email in Rental
 *    Book, under one reconciliation id per reminder, so it never goes twice: the first opens the tenancy's thread, the
 *    rest answer the one before. A No sends nothing and hands nothing over: the next is asked in its time.
 *  - **Its thread.** A reminder that went moves its case to its email's thread, as the send names it
 *    (`reminder-thread.ts`), so the tenant's reply lands in the case, read for what they say of paying. Its own copy
 *    landing back in the mailbox (`landed`) does the same where a send named none.
 *  - **Held.** While the automation is paused or off, has no model (a reply could not be read, so no reminder may go
 *    past one), or its mailbox cannot send or is not one it reads, a timer waits and is looked at again; nothing is
 *    decided.
 *  - ⛔ **Not sent only on proof** (D-207): a send that failed with no claim, or the provider's refusal, was not sent;
 *    anything else may have gone, and the owner is told to look in the sent mail. Either way the case is theirs.
 *
 *  Spec: D-410 §12 (slice 12e). */
import {
  AI_AUTOMATION_RENT_ALWAYS_ASKS, AI_AUTOMATION_RENT_ASK_KIND, AI_AUTOMATION_RENT_ASK_OPTIONS, AI_AUTOMATION_RENT_REMIND,
  aiAutomationSentLine, aiAutomationInvoiceDayWords, aiAutomationListHas, aiAutomationOrderWithdrawnNote, aiAutomationRentAskMessage,
  aiAutomationRentAskRows, aiAutomationRentCurrencyOf, aiAutomationRentNotice, aiAutomationRentOwes, aiAutomationRentReminderCall,
  aiAutomationRentTenantOf,
  aiAutomationReminderMailboxHold, aiAutomationReplyWithAiLine, aiAutomationTurnSource, bookingLocalDay, gridAdmission,
  parseAiAutomationRentAskPayload, switchedOverAiAutomation, tenantRentDueDayOf,
  type AdmissionDecision, type AiAutomationAskRow, type AiAutomationCaseEvent, type AiAutomationCaseStep,
  type AiAutomationPreparedCall, type AiAutomationRentAskPayload, type AiAutomationTenantRentSetting, type ChatPlanWithdrawal,
  type DishAiAutomation, type ExecutionSource, type RentCaseLife,
  // D-410 slice 12e, its fifth part — what its setting offers, for its form.
  type AiAutomationReminderMailbox, type AiAutomationTenantRequestsOffers,
} from '@recued/contracts';
import { planApproval } from '@recued/gateway';

import type { MailSendInput, MailSendResult } from '../collections/mail/mail-collection.js';
import { mailThreadLinkKey } from '../storage/mail-work-store.js';
import type { AiAutomationCase, AiAutomationCaseDetails, AiAutomationStore } from './ai-automation-store.js';
import { approvalCellAllows } from './approval-cell.js';
import { aiAutomationReplyReconciliationId, isAiAutomationReplyReconciliationId } from './case-reply.js';
import { reminderAnswers, reminderParentOf, reminderSentOf } from './reminder-thread.js';
import type { AiAutomationLiveTenancy, AiAutomationRentBook, AiAutomationTenancy } from './tenant-requests.js';

/** A mail automation's dish, as rent reads it: its settings as stored, read through `switchedOverAiAutomation`. */
export interface RentReminderDish {
  readonly dish_id: string;
  readonly recipe_id: string;
  readonly enabled?: boolean;
  readonly ai_automation?: unknown;
}

/** A stored email, as the reminders read one of their own: its subject, its ids and its thread. */
export interface RentReminderMail {
  readonly subject?: string;
  readonly rfc_message_id?: string;
  readonly in_reply_to?: string;
  readonly thread_id: string | null;
}

export interface RentRemindersDeps {
  readonly store: Pick<AiAutomationStore,
    'requireReapproval' | 'clearReapproval' | 'reapproval' |
    'caseById' | 'caseByThread' | 'details' | 'step' | 'logAction' | 'settleAction' | 'waitingAsks' | 'noteAsk' | 'actionsOfCase'
    | 'closeUnworked' | 'deferTimer' | 'openRentCase' | 'rentCaseOf' | 'openRentCases' | 'unthreadedRentCases' | 'reminderLanded'>;
  /** The mail automations, in a stable order: the first switched over and on, with a model and rent on, chases rent. */
  readonly dishes: () => readonly RentReminderDish[];
  readonly dishById: (dish_id: string) => RentReminderDish | undefined;
  /** Rental Book, read from the owner's records (`rentalBookTenancies`). */
  readonly book: AiAutomationRentBook;
  /** Every address of the owner's own mailboxes, bare: nobody is reminded at one of them. */
  readonly ownAddresses: () => ReadonlySet<string>;
  /** A mailbox by its slug: whether it can send, and whether mail sent to it arrives in Recued (a send-only SMTP account
   *  receives nothing). Undefined: not connected. */
  readonly mailbox: (slug: string) => { readonly send_capable: boolean; readonly receives: boolean } | undefined;
  /** Whether an automation takes the new mail of a mailbox: a reminder goes only from one whose replies it reads. */
  readonly reads: (dish_id: string, slug: string) => boolean;
  /** D-410 slice 12e, its fifth part — the owner's mailboxes, by slug, each with its address (its slug when it has none),
   *  for the mailboxes its setting offers, as an invoice's reminders list theirs. */
  readonly mailboxList: () => ReadonlyArray<{ readonly slug: string; readonly address: string }>;
  /** A send from a mailbox, as a case's reply goes (Recued's own send claims refuse a reconciliation id twice). */
  readonly sendMail: (slug: string, input: MailSendInput) => Promise<MailSendResult>;
  readonly readMail: (ref: { readonly slug: string; readonly record_id: string }) => RentReminderMail | null;
  /** Recued's own send claim for a reconciliation id (D-207), or null: a failed send was not sent only on proof. */
  readonly sendClaimStatus?: (reconciliation_id: string) => string | null;
  /** Where the owner is (IANA), for the day rent falls due and the hour its reminders are asked. Absent, or a throw:
   *  UTC. */
  readonly ownerTimeZone?: () => string;
  /** The pause holding an automation, in words: Pause AI or its own. Undefined: none. */
  readonly paused?: (dish_id: string) => string | undefined;
  /** Whether an automation's Auto is on now, read from its dish. Absent: as its settings say. */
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
export type AiAutomationRentWithdrawnBy = Extract<ChatPlanWithdrawal, 'owner_answered' | 'taken_over'>;

export interface AiAutomationRentReminders {
  /** A rent case's timer came due (the worker's, for a case of this playbook). `held`: it waits, looked at again later. */
  readonly timer: (held: AiAutomationCase) => Promise<'settled' | 'held'>;
  /** What waits in a case withdrawn, saying why: the owner wrote in its thread or took it over, or its tenant wrote.
   *  `by`: the owner's doing, which its log names; absent, the automation's own. */
  readonly withdraw: (case_id: string, because: string, by?: AiAutomationRentWithdrawnBy) => Promise<void>;
  /** One of the owner's own emails landed in a mailbox: a reminder's, its case keeps it and moves to its thread. */
  readonly landed: (ref: { readonly slug: string; readonly record_id: string }, mail: {
    readonly thread_id: string | null; readonly reconciliation_id?: string;
  }) => Promise<void>;
  /** The owner's answer to a reminder's ask. */
  readonly answer: (payload: Record<string, unknown>, option: string) => Promise<void>;
  /** Every live tenancy gets its case, and every open case follows its tenancy. */
  readonly sweep: () => Promise<void>;
  /** The cases whose reminder waits for the owner's yes follow their tenancy: one that owes nothing now is taken back. */
  readonly followWaiting: () => Promise<void>;
  /** D-410 slice 12e, its fifth part — what an automation's tenants' setting offers (`ai_automation.tenant_requests.offers`):
   *  Rental Book's state, the mailboxes its reminders may go from, and the automation that chases rent when it is another.
   *  Null: no such automation. */
  readonly offers: (dish_id: string) => AiAutomationTenantRequestsOffers | null;
}

const ASK: AdmissionDecision = {
  verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' },
};

/** A timer held (a pause, no model, a mailbox that cannot send, a book that cannot be read) is looked at again so
 *  often. */
export const AI_AUTOMATION_RENT_HELD_RECHECK_MS = 60_000;
/** One whose statement cannot be read (a charge or a payment that is no amount, or more than are read), so often. */
export const AI_AUTOMATION_RENT_UNREAD_RECHECK_MS = 60 * 60_000;

type RentCase = AiAutomationCase & { readonly life: RentCaseLife };

export const createAiAutomationRentReminders = (deps: RentRemindersDeps): AiAutomationRentReminders => {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);

  /** One case's work at a time, as an invoice's is: a timer, a sweep, an answer and a landed email each wait for the one
   *  before. */
  const lanes = new Map<string, Promise<unknown>>();
  const inLane = <T>(case_id: string, work: () => Promise<T>, failed: T): Promise<T> => {
    const next = (lanes.get(case_id) ?? Promise.resolve()).then(work, work);
    const kept = next.catch((error: unknown) => {
      log('ai automation: a rent case was not worked', { case_id, error: error instanceof Error ? error.message : String(error) });
      return failed;
    });
    lanes.set(case_id, kept);
    void kept.then(() => { if (lanes.get(case_id) === kept) lanes.delete(case_id); });
    return kept;
  };

  /** Why each case's timer waits, as last said: said again only when it changes. */
  const waitingFor = new Map<string, string>();
  const threadKeyOf = (ref: { readonly slug: string; readonly record_id: string }, thread_id: string | null): string =>
    mailThreadLinkKey({ slug: ref.slug, thread_id, seed_record_id: ref.record_id });
  const timeZone = (): string | undefined => {
    try {
      return deps.ownerTimeZone?.();
    } catch {
      return undefined;
    }
  };
  /** Today where the owner is, as Rental Book's contracts are dated. */
  const today = (): string => bookingLocalDay(now(), timeZone() ?? 'UTC');
  const settingsOf = (dish: RentReminderDish | undefined): DishAiAutomation | undefined =>
    dish === undefined ? undefined : switchedOverAiAutomation(dish);
  const rentOf = (settings: DishAiAutomation | undefined): AiAutomationTenantRentSetting | undefined =>
    settings?.tenant_requests?.rent;
  const rentCase = (case_id: string): RentCase | null => {
    const held = deps.store.caseById(case_id);
    return held !== null && held.life.playbook === 'rent' ? held as RentCase : null;
  };

  /** The automation that chases rent, with its settings and its rent's. */
  const chasing = ():
    { readonly dish: RentReminderDish; readonly settings: DishAiAutomation; readonly rent: AiAutomationTenantRentSetting } | undefined => {
    for (const dish of deps.dishes()) {
      const settings = settingsOf(dish);
      const rent = rentOf(settings);
      if (dish.enabled === false || rent === undefined || settings?.model_source_id === undefined) continue;
      return { dish, settings, rent };
    }
    return undefined;
  };

  /** D-410 slice 12e, its fifth part — what the automation's setting offers, as an invoice's reminders offer theirs: each
   *  mailbox it reads, held by the check a reminder makes before it goes, then the one its setting names when it is not
   *  among them; Rental Book's state; and the automation that chases rent, when it is another. */
  const offers = (dish_id: string): AiAutomationTenantRequestsOffers | null => {
    const dish = deps.dishById(dish_id);
    if (dish === undefined || dish.ai_automation === undefined) return null;
    const from = rentOf(settingsOf(dish))?.from;
    const listed = deps.mailboxList();
    const offer = (slug: string, address: string): AiAutomationReminderMailbox => {
      const held = aiAutomationReminderMailboxHold(deps.mailbox(slug), deps.reads(dish_id, slug));
      return { slug, address, ...(held !== undefined ? { held } : {}) };
    };
    const read = listed.filter((box) => deps.reads(dish_id, box.slug)).map((box) => offer(box.slug, box.address));
    const named = from === undefined || read.some((box) => box.slug === from)
      ? [] : [offer(from, listed.find((box) => box.slug === from)?.address ?? from)];
    const by = chasing()?.dish.dish_id;
    return {
      rental_book: deps.book.state(), mailboxes: [...read, ...named],
      ...(by !== undefined && by !== dish_id ? { rent_chased_by: by } : {}),
    };
  };

  /** Whom a tenancy's reminders go to, or undefined when nobody is reminded: no email an email can go to, one of the
   *  owner's own, or one on the automation's blocked list. */
  const tenantOf = (tenancy: Pick<AiAutomationLiveTenancy, 'tenant_email'>, settings: DishAiAutomation): string | undefined => {
    const tenant = aiAutomationRentTenantOf(tenancy);
    if (tenant === undefined || deps.ownAddresses().has(tenant) || aiAutomationListHas(settings.blocked, tenant)) return undefined;
    return tenant;
  };

  const readTenancy = async (contract_id: string): Promise<AiAutomationTenancy | null | 'unreadable'> => {
    try {
      return await deps.book.tenancy(contract_id, today());
    } catch (error) {
      log('ai automation: a tenancy was not read', { error: error instanceof Error ? error.name : 'error' });
      return 'unreadable';
    }
  };

  /** The reminder's source, as the host fills a case's turn from the dish now. */
  const sourceOf = (held: AiAutomationCase, dish: RentReminderDish, settings: DishAiAutomation): ExecutionSource => {
    const turn = aiAutomationTurnSource({
      dish_id: dish.dish_id, recipe_id: dish.recipe_id, settings, case_id: held.case_id, incident_rank: held.rank,
      playbook: 'rent',
    });
    return { ...turn, ai_automation: { ...turn.ai_automation, ...(deps.autoOn?.(dish.dish_id) === true ? { auto_on: true } : {}) } };
  };

  /** What waits in the case, withdrawn: its action settled first, so an answer that got there first wins and a late
   *  one does nothing, then its ask closed, saying why. */
  const withdrawWaiting = async (case_id: string, because: string, by?: AiAutomationRentWithdrawnBy): Promise<void> => {
    for (const waiting of deps.store.waitingAsks(case_id)) {
      if (waiting.tool_name !== AI_AUTOMATION_RENT_REMIND) continue;
      if (!deps.store.settleAction(waiting.action_id, 'withdrawn', by)) continue;
      if (waiting.ask_id === undefined || deps.cancelAsk === undefined) continue;
      await deps.cancelAsk(waiting.ask_id, { note: aiAutomationOrderWithdrawnNote(because) }).catch(() => undefined);
    }
  };

  /** One event in the case, and what its step says the host does (§7.1): what waits is withdrawn, and a surfacing is
   *  one notice, naming the tenancy as Rental Book holds it now. `say`: what the notice says happened, in place of the
   *  step's own words. */
  const stepCase = async (
    case_id: string, event: AiAutomationCaseEvent, known?: AiAutomationTenancy, say?: string,
  ): Promise<AiAutomationCaseStep | null> => {
    const zone = timeZone();
    const stepped = deps.store.step(case_id, event, zone !== undefined ? { time_zone: zone } : {});
    if (stepped === null) return null;
    if (event.kind === 'rent' && event.fact === 'due_moved') deps.timersChanged?.();
    if (stepped.effects.includes('withdraw')) await withdrawWaiting(case_id, stepped.because);
    if (stepped.effects.includes('surface')) await noticeOf(case_id, say ?? stepped.because, stepped.life.handed_over, known);
    return stepped;
  };

  const noticeOf = async (case_id: string, because: string, handed_over: boolean, known?: AiAutomationTenancy): Promise<void> => {
    if (deps.notice === undefined) return;
    const held = rentCase(case_id);
    if (held === null) return;
    const read = known ?? await readTenancy(held.life.contract_id);
    const tenancy = read === null || read === 'unreadable' ? undefined : read;
    const currency = aiAutomationRentCurrencyOf(rentOf(settingsOf(deps.dishById(held.dish_id))), tenancy);
    await deps.notice({ dish_id: held.dish_id, case_id, message: aiAutomationRentNotice(tenancy, currency, because, handed_over) })
      .catch((error: unknown) => {
        log('ai automation: a rent notice was not sent', { case_id, error: error instanceof Error ? error.message : String(error) });
      });
  };

  /** The case follows its tenancy as Rental Book holds it now: closed once it ended or is gone, or once its tenant has
   *  no email Recued may remind them at; its reminders moved with the setting's day of the month. The tenancy, while
   *  it is live; null once the case closed or nothing follows. */
  const follow = async (
    held: RentCase, settings: DishAiAutomation, rent: AiAutomationTenantRentSetting,
  ): Promise<AiAutomationTenancy | null | 'unreadable'> => {
    if (held.life.closed) return null;
    const tenancy = await readTenancy(held.life.contract_id);
    if (tenancy === 'unreadable') return tenancy;
    if (tenancy === null || !tenancy.live) {
      await stepCase(held.case_id, { kind: 'rent', at: now(), fact: 'ended' }, tenancy ?? undefined);
      return null;
    }
    if (tenantOf(tenancy, settings) === undefined) {
      if (deps.store.closeUnworked(held.case_id) !== null) {
        await withdrawWaiting(held.case_id, 'its tenant has no email Recued may remind them at');
        log('ai automation: a rent case closed: its tenant has no email to remind', { case_id: held.case_id });
      }
      return null;
    }
    const due_day = tenantRentDueDayOf(rent);
    if (due_day !== held.life.due_day) {
      await stepCase(held.case_id, { kind: 'rent', at: now(), fact: 'due_moved', due_day }, tenancy);
    }
    return tenancy;
  };

  /** Decided once at the case: this reminder was decided already, unless what was decided was withdrawn. */
  const decidedAlready = (case_id: string, settles: string): boolean =>
    deps.store.actionsOfCase(case_id, 500).some((logged) => logged.tool_name === AI_AUTOMATION_RENT_REMIND
      && logged.settles === settles && logged.outcome !== 'withdrawn');

  /** The reminder as it would go now: Recued's words from the statement as Rental Book holds it, to the tenant, from the
   *  setting's mailbox, with the AI line the automation's settings hold. */
  const prepare = (
    held: RentCase, settings: DishAiAutomation, rent: AiAutomationTenantRentSetting, tenancy: AiAutomationTenancy,
    due_on: string, reminder: number, details: AiAutomationCaseDetails,
  ): AiAutomationPreparedCall => {
    const aiLine = aiAutomationSentLine(settings);
    return aiAutomationRentReminderCall({
      tenancy, currency: aiAutomationRentCurrencyOf(rent, tenancy), due_on, reminder, from: rent.from,
      ...(aiLine !== undefined ? { ai_line: aiLine } : {}),
      // Its earlier reminders went to the tenant the case opened with: one changed since is said in the ask.
      ...(held.life.reminders > 0 ? { sent_to: details.sender } : {}),
    });
  };

  /** Save a fresh review, never permission to send. The worker may be asleep until next week. */
  const retryApproval = ({ case_id, action_id, due_on, reminder }: AiAutomationRentAskPayload): void => {
    if (deps.store.requireReapproval(case_id, action_id, { send: 'rent', due_on, reminder },
      now() + AI_AUTOMATION_RENT_HELD_RECHECK_MS)) deps.timersChanged?.();
  };

  /** One reminder, decided once at its case into its log: asked of the owner, every time (ruling 34), or refused (a no
   *  in the case). */
  const decide = async (
    case_id: string, tenancy: AiAutomationTenancy,
  ): Promise<'held' | void> => {
    const details = await deps.store.details(case_id);
    const held = rentCase(case_id);
    if (held === null || held.life.closed || held.life.handed_over || !held.life.reminded) return;
    const { due_on, slot: reminder } = held.life;
    const dish = deps.dishById(held.dish_id);
    const settings = settingsOf(dish);
    const rent = rentOf(settings);
    if (details === null || dish === undefined || settings === undefined || rent === undefined
      || tenantRentDueDayOf(rent) !== held.life.due_day || heldBack(dish, settings) !== undefined) {
      deps.store.deferTimer(case_id, now() + AI_AUTOMATION_RENT_HELD_RECHECK_MS, { send: 'rent', due_on, reminder });
      deps.timersChanged?.();
      return 'held';
    }
    if (tenantOf(tenancy, settings) === undefined) return;
    const call = prepare(held, settings, rent, tenancy, due_on, reminder, details);
    if (!call.ok) {
      log('ai automation: a rent reminder was not prepared', { case_id: held.case_id, reminder, why: call.detail });
      return;
    }
    if (decidedAlready(held.case_id, call.settles)) return;
    const decision = gridAdmission({
      source: sourceOf(held, dish, settings), op: AI_AUTOMATION_RENT_REMIND, risk: 'write', args: call.args, terms: call.terms,
      base: ASK, ownerAlwaysAsks: AI_AUTOMATION_RENT_ALWAYS_ASKS,
      ...(call.send_rule !== undefined ? { sendRule: call.send_rule } : {}),
    });
    if (decision?.grid === undefined) return;
    const logged = deps.store.logAction({
      case_id: held.case_id, dish_id: dish.dish_id, session_id: held.chat_session_id ?? '', turn_id: `rent:${due_on}#${String(reminder)}`,
      tool_name: AI_AUTOMATION_RENT_REMIND, grid: decision.grid, args_hash: planApproval.computePlanArgsHash(call.args),
      settles: call.settles,
    });
    if (decision.grid.action === 'refuse') {
      await stepCase(held.case_id, { kind: 'no', at: now(), cause: 'not_allowed' }, tenancy);
      return;
    }
    // Asked every time: no cell lets it go on its own, so a run is never one here.
    if (decision.grid.action === 'run') {
      if (logged !== null) deps.store.settleAction(logged.action_id, 'withdrawn');
      log('ai automation: a rent reminder was let go by its grid, and asks instead', { case_id: held.case_id });
      return;
    }
    if (logged === null) return;
    return askAbout(held, tenancy, call.rows ?? [], aiAutomationRentAskRows(decision.grid), logged.action_id, due_on, reminder);
  };

  const askAbout = async (
    held: RentCase, tenancy: AiAutomationTenancy, rows: readonly AiAutomationAskRow[], why: readonly AiAutomationAskRow[],
    action_id: string, due_on: string, reminder: number,
  ): Promise<'held' | void> => {
    const payload = { case_id: held.case_id, action_id, due_on, reminder };
    try {
      const { ask_id } = await deps.ask(aiAutomationRentAskMessage(tenancy, rows, why), AI_AUTOMATION_RENT_ASK_OPTIONS, {
        kind: AI_AUTOMATION_RENT_ASK_KIND,
        payload,
      });
      // Kept with its action, to withdraw it should the case move on first. One answered meanwhile keeps none.
      deps.store.noteAsk(action_id, ask_id);
    } catch (error) {
      retryApproval(payload);
      log('ai automation: a rent reminder\'s ask was not raised', { case_id: held.case_id, error: error instanceof Error ? error.name : 'error' });
      return 'held';
    }
  };

  /** One reminder sent, the owner having approved it: from the setting's mailbox, with the AI line its settings hold
   *  (§5); the first opens the tenancy's thread, the rest answer the reminder before it, in its thread, under the same
   *  subject, so each goes as its ask showed it. Then its case moves once, read from the case: an earlier attempt that
   *  went (`already_sent`) may have stopped before it moved it. A send that failed is the owner's: its case is handed to
   *  them, saying whether it may have gone. */
  const send = async (
    case_id: string, settings: DishAiAutomation, call: Extract<AiAutomationPreparedCall, { ok: true }>, details: AiAutomationCaseDetails,
  ): Promise<void> => {
    const args = call.args as {
      readonly to: string; readonly from: string; readonly subject: string; readonly body: string; readonly due_on: string;
      readonly reminder: number;
    };
    const parent = reminderParentOf(details, deps.readMail);
    const reconciliation_id = aiAutomationReplyReconciliationId(case_id, call.settles);
    const which = `its reminder for the rent due on ${aiAutomationInvoiceDayWords(args.due_on) ?? args.due_on}`;
    let sent: MailSendResult;
    try {
      sent = await deps.sendMail(args.from, {
        to: [args.to],
        subject: args.subject,
        body_text: aiAutomationReplyWithAiLine(args.body, aiAutomationSentLine(settings)),
        ...reminderAnswers(details, parent, args.from),
        reconciliation_id,
      });
    } catch (error) {
      // ⛔ "Not sent" only on proof (D-207): no claim, the provider's refusal, or the owner's word. A reminder that may
      // have gone is never sent again on its own.
      const claim = deps.sendClaimStatus?.(reconciliation_id) ?? null;
      const proven = claim === null || claim === 'not_sent' || claim === 'released';
      log('ai automation: a rent reminder was not sent', { case_id, error: error instanceof Error ? error.name : 'error', claim });
      await stepCase(case_id, { kind: 'no', at: now(), cause: 'vendor_error' }, undefined, proven
        ? `${which} was not sent (${(error instanceof Error ? error.message : String(error)).slice(0, 200)})`
        : `${which} may have gone, and Recued could not tell: look in the mailbox's sent mail before you send it again`);
      return;
    }
    // Its thread, from the send itself: its copy may never land here, and the client's answer must be heard either way.
    const went = reminderSentOf(args.from, sent, parent);
    if (went !== undefined) {
      try { await deps.store.reminderLanded(case_id, went); } catch (error) {
        log('ai automation: a rent reminder\'s thread was not kept', { case_id, error: error instanceof Error ? error.name : 'error' });
      }
    }
    const after = rentCase(case_id);
    if (after !== null && after.life.reminded === true && after.life.due_on === args.due_on && after.life.slot === args.reminder) {
      await stepCase(case_id, { kind: 'reply_sent', at: now(), by: 'automation', offers_fix: false, reminder: true });
    }
    log('ai automation: a rent reminder sent', { case_id, reminder: args.reminder, ...(sent.already_sent === true ? { earlier: true } : {}) });
  };

  /** Why a case's timer waits, or undefined: it may act. */
  const heldBack = (dish: RentReminderDish | undefined, settings: DishAiAutomation | undefined): string | undefined => {
    if (dish === undefined || settings === undefined || dish.enabled === false) return 'its automation is off';
    if (settings.paused === true || deps.paused?.(dish.dish_id) !== undefined) return 'its automation is paused';
    // Without a model no reply is read, so no reminder may go past one the tenant wrote.
    if (settings.model_source_id === undefined) return 'its automation has no model';
    const rent = rentOf(settings);
    if (rent === undefined) return undefined;
    // A tenant's reply to a reminder goes to the mailbox it came from: one the automation does not read would let the
    // next reminder go past it.
    const hold = aiAutomationReminderMailboxHold(deps.mailbox(rent.from), deps.reads(dish.dish_id, rent.from));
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
    const held = rentCase(case_id);
    if (held === null || held.life.closed) return 'settled';
    const dish = deps.dishById(held.dish_id);
    const settings = settingsOf(dish);
    const wait = (why: string, ms = AI_AUTOMATION_RENT_HELD_RECHECK_MS): 'held' => {
      deps.store.deferTimer(case_id, now() + ms);
      // Said once for each reason, not at every look.
      if (waitingFor.get(case_id) !== why) log('ai automation: a rent reminder waits', { case_id, why });
      waitingFor.set(case_id, why);
      return 'held';
    };
    const holding = heldBack(dish, settings);
    if (holding !== undefined) return wait(holding);
    const rent = rentOf(settings);
    // Rent turned off: the case closes, and what waits in it is withdrawn.
    if (rent === undefined) {
      if (deps.store.closeUnworked(case_id) !== null) await withdrawWaiting(case_id, 'you turned rent reminders off');
      return 'settled';
    }
    const tenancy = await follow(held, settings!, rent);
    if (tenancy === 'unreadable') return wait('Rental Book cannot be read');
    if (tenancy === null) return 'settled';
    const latest = deps.dishById(held.dish_id);
    const hold = heldBack(latest, settingsOf(latest));
    if (hold !== undefined) return wait(hold);
    const current = rentCase(case_id);
    if (current === null || current.life.closed || current.life.handed_over) return 'settled';
    if (tenancy.balance === undefined) return wait('its statement cannot be read', AI_AUTOMATION_RENT_UNREAD_RECHECK_MS);
    // Nothing owing: the reminder whose time came is passed over, and one still asked of the owner is withdrawn.
    if (!aiAutomationRentOwes(tenancy.balance)) {
      deps.store.clearReapproval(case_id);
      await stepCase(case_id, { kind: 'rent', at: now(), fact: 'not_owing' }, tenancy);
      return 'settled';
    }
    const stepped = await stepCase(case_id, { kind: 'timer', at: now() }, tenancy);
    const after = rentCase(case_id);
    if (stepped === null || after === null) return 'settled';
    if (stepped.effects.includes('remind')) {
      deps.store.clearReapproval(case_id);
      return await decide(case_id, tenancy) ?? 'settled';
    }
    // A reminder the owner said yes to while it was held, still the one waiting: asked about again, as it is now.
    const again = deps.store.reapproval(case_id);
    if (again?.send === 'rent') {
      if (after.life.reminded === true && !after.life.handed_over && again.due_on === after.life.due_on
        && again.reminder === after.life.slot) {
        if (await decide(case_id, tenancy) === 'held') return 'held';
      }
      deps.store.clearReapproval(case_id);
    }
    return 'settled';
  };

  const answerNow = async (payload: AiAutomationRentAskPayload, option: string): Promise<void> => {
    if (option !== 'yes') {
      // The owner's no: this reminder does not go, and the case goes on, handing nothing over (ruling 34).
      if (deps.store.settleAction(payload.action_id, 'denied')) {
        deps.store.clearReapproval(payload.case_id);
        await stepCase(payload.case_id, { kind: 'rent', at: now(), fact: 'skipped' });
      }
      return;
    }
    const held = rentCase(payload.case_id);
    const logged = deps.store.waitingAsks(payload.case_id).find((action) => action.action_id === payload.action_id);
    if (held === null || logged?.tool_name !== AI_AUTOMATION_RENT_REMIND) return;
    const initial = deps.dishById(held.dish_id);
    const before = settingsOf(initial);
    const previous = rentOf(before);
    if (before === undefined || previous === undefined) {
      deps.store.settleAction(payload.action_id, 'withdrawn');
      return;
    }
    // A yes that cannot go now goes nowhere: the ask is withdrawn, to be asked again once it can, as an invoice's is. Its
    // timer looks again soon.
    if (heldBack(initial, before) !== undefined) {
      retryApproval(payload);
      return;
    }
    // The yes is for the reminder as it was asked: the statement read again, and the reminder made again from it. One
    // whose tenancy ended meanwhile, or that shows nothing owing now, sends nothing; one whose text changed (a payment
    // that left less owing) is asked again as it is.
    const tenancy = await follow(held, before, previous);
    if (tenancy === 'unreadable') {
      retryApproval(payload);
      return;
    }
    if (tenancy === null) {
      deps.store.settleAction(payload.action_id, 'withdrawn');
      return;
    }
    // Decrypt the thread before the final checks so a pause, takeover or changed recipient wins.
    const details = await deps.store.details(payload.case_id);
    const current = rentCase(payload.case_id);
    if (current === null || current.life.closed) return;
    const dish = deps.dishById(current.dish_id);
    const settings = settingsOf(dish);
    const rent = rentOf(settings);
    if (current.life.handed_over || !current.life.reminded || current.life.due_on !== payload.due_on
      || current.life.slot !== payload.reminder || settings === undefined || rent === undefined
      || tenantOf(tenancy, settings) === undefined) {
      deps.store.settleAction(payload.action_id, 'withdrawn');
      return;
    }
    if (tenancy.balance === undefined || details === null || heldBack(dish, settings) !== undefined
      || tenantRentDueDayOf(rent) !== current.life.due_day) {
      retryApproval(payload);
      return;
    }
    if (!aiAutomationRentOwes(tenancy.balance)) {
      deps.store.settleAction(payload.action_id, 'withdrawn');
      await stepCase(payload.case_id, { kind: 'rent', at: now(), fact: 'not_owing' }, tenancy);
      return;
    }
    if (!approvalCellAllows(current, settings, logged)) {
      if (deps.store.settleAction(payload.action_id, 'withdrawn')) {
        await stepCase(payload.case_id, { kind: 'no', at: now(), cause: 'not_allowed' }, tenancy);
      }
      return;
    }
    const call = prepare(current, settings, rent, tenancy, payload.due_on, payload.reminder, details);
    if (!call.ok || planApproval.computePlanArgsHash(call.args) !== logged.args_hash) {
      if (deps.store.settleAction(payload.action_id, 'withdrawn') && call.ok) await decide(payload.case_id, tenancy);
      return;
    }
    if (!deps.store.settleAction(payload.action_id, 'approved')) return;
    await send(payload.case_id, settings, call, details);
  };

  /** One open case in step with its tenancy and its automation, from the sweep's read of the live tenancies: one whose
   *  rent was turned off, or whose dish is gone, closes; one whose tenancy is no longer live ends; one whose tenant has no
   *  email Recued may remind closes; its day of the month followed; and a reminder still asked of the owner whose
   *  statement shows nothing owing now is withdrawn. A case the owner holds is left to them. `live`: undefined when
   *  Rental Book could not be read, and only the setting is followed. */
  const followOne = async (case_id: string, live: ReadonlyMap<string, AiAutomationLiveTenancy> | undefined): Promise<void> => {
    const held = rentCase(case_id);
    if (held === null || held.life.closed || held.life.handed_over) return;
    const dish = deps.dishById(held.dish_id);
    const settings = settingsOf(dish);
    const rent = rentOf(settings);
    if (dish === undefined || (settings !== undefined && rent === undefined)) {
      if (deps.store.closeUnworked(case_id) !== null) await withdrawWaiting(case_id, 'its rent reminders are off');
      return;
    }
    if (live === undefined || settings === undefined || rent === undefined) return;
    const tenancy = live.get(held.life.contract_id);
    if (tenancy === undefined) {
      const stepped = await stepCase(case_id, { kind: 'rent', at: now(), fact: 'ended' });
      if (stepped?.life.closed === true) log('ai automation: a rent case closed: its tenancy ended', { case_id });
      return;
    }
    if (tenantOf(tenancy, settings) === undefined) {
      if (deps.store.closeUnworked(case_id) !== null) await withdrawWaiting(case_id, 'its tenant has no email Recued may remind them at');
      return;
    }
    const due_day = tenantRentDueDayOf(rent);
    if (due_day !== held.life.due_day) await stepCase(case_id, { kind: 'rent', at: now(), fact: 'due_moved', due_day });
    const current = rentCase(case_id);
    if (current?.life.reminded !== true) return;
    const read = await readTenancy(current.life.contract_id);
    if (read === null || read === 'unreadable' || read.balance === undefined || aiAutomationRentOwes(read.balance)) return;
    deps.store.clearReapproval(case_id);
    await stepCase(case_id, { kind: 'rent', at: now(), fact: 'not_owing' }, read);
  };

  /** The live tenancies by their contract; undefined when Rental Book could not be read, or holds more than rent reads. */
  const liveByContract = async (): Promise<ReadonlyMap<string, AiAutomationLiveTenancy> | undefined> => {
    let live: readonly AiAutomationLiveTenancy[] | null;
    try {
      live = await deps.book.live(today());
    } catch (error) {
      log('ai automation: Rental Book was not read for rent', { error: error instanceof Error ? error.name : 'error' });
      return undefined;
    }
    if (live === null) log('ai automation: Rental Book holds more contracts than rent reads');
    return live === null ? undefined : new Map(live.map((one) => [one.contract_id, one]));
  };

  const followWaiting = async (): Promise<void> => {
    const waiting = deps.store.openRentCases().filter((open) => deps.store.waitingAsks(open.case_id).length > 0);
    if (waiting.length === 0) return;
    const byContract = await liveByContract();
    for (const open of waiting) await inLane(open.case_id, () => followOne(open.case_id, byContract), undefined);
  };

  const sweep = async (): Promise<void> => {
    const byContract = await liveByContract();
    for (const open of deps.store.openRentCases()) await inLane(open.case_id, () => followOne(open.case_id, byContract), undefined);
    const chosen = chasing();
    if (chosen === undefined || byContract === undefined) return;
    const zone = timeZone();
    let opened = 0;
    for (const tenancy of byContract.values()) {
      const tenant = tenantOf(tenancy, chosen.settings);
      if (tenant === undefined || deps.store.rentCaseOf(tenancy.contract_id) !== null) continue;
      const result = await deps.store.openRentCase({
        dish_id: chosen.dish.dish_id, contract_id: tenancy.contract_id, sender: tenant, slug: chosen.rent.from,
        due_day: tenantRentDueDayOf(chosen.rent), ...(zone !== undefined ? { time_zone: zone } : {}),
      });
      if (result?.opened === true) {
        opened += 1;
        log('ai automation: a rent case opened', { dish_id: chosen.dish.dish_id, case_id: result.case.case_id });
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
    const candidates = [...(threaded?.life.playbook === 'rent' ? [threaded] : []), ...deps.store.unthreadedRentCases()];
    for (const held of candidates) {
      const mine = deps.store.actionsOfCase(held.case_id, 500).some((logged) => logged.tool_name === AI_AUTOMATION_RENT_REMIND
        && logged.settles !== undefined && aiAutomationReplyReconciliationId(held.case_id, logged.settles) === id);
      if (!mine) continue;
      await inLane(held.case_id, async () => {
        const moved = await deps.store.reminderLanded(held.case_id, {
          ...(mail.thread_id !== null ? { thread_key: threadKeyOf(ref, mail.thread_id) } : {}),
          slug: ref.slug, thread_id: mail.thread_id, mail: ref,
        });
        if (moved) log('ai automation: a rent case took its thread', { case_id: held.case_id });
      }, undefined);
      return;
    }
  };

  return {
    timer: async (held) => {
      const outcome = await inLane(held.case_id, () => timerNow(held.case_id), 'failed' as const);
      if (outcome !== 'failed') return outcome;
      // Looked at again later, as the worker does with a timer that throws: one that keeps failing never spins.
      try { deps.store.deferTimer(held.case_id, now() + AI_AUTOMATION_RENT_HELD_RECHECK_MS); } catch { /* the worker's own catch */ }
      return 'held';
    },
    withdraw: (case_id, because, by) => inLane(case_id, () => {
      deps.store.clearReapproval(case_id);
      return withdrawWaiting(case_id, because, by);
    }, undefined),
    landed,
    offers,
    answer: async (raw, option) => {
      const payload = parseAiAutomationRentAskPayload(raw);
      if (payload !== null) await inLane(payload.case_id, () => answerNow(payload, option), undefined);
    },
    sweep,
    followWaiting,
  };
};

/** When the rent sweep runs: soon after boot (the server's asks are up by then), then every five minutes, as the
 *  invoice sweep does. */
export const AI_AUTOMATION_RENT_SWEEP_FIRST_MS = 30_000;
export const AI_AUTOMATION_RENT_SWEEP_EVERY_MS = 5 * 60_000;

/** The sweep as `recued serve` runs it: once soon after boot, then every few minutes, never two at once. Returns its
 *  stop. */
export const startAiAutomationRentSweeps = (
  work: Pick<AiAutomationRentReminders, 'sweep'>,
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
      options.log?.('rent was not swept', { error: error instanceof Error ? error.message : String(error) });
    }).finally(() => { sweeping = false; });
  };
  const first = setTimeout(once, options.first_ms ?? AI_AUTOMATION_RENT_SWEEP_FIRST_MS);
  first.unref?.();
  const every = setInterval(once, options.every_ms ?? AI_AUTOMATION_RENT_SWEEP_EVERY_MS);
  every.unref?.();
  return () => { clearTimeout(first); clearInterval(every); };
};
