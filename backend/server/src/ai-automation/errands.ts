/** D-410 slice 12c, the server's part — errands at work (§7.5; ruling 30: renewals and bills, and Cancel drafts the
 *  cancellation when the company takes email).
 *
 *  - **Its cases.** The automation that takes errands is the first mail automation switched over and on, with a model,
 *    whose "Handle bills and renewals" is on (`handles_errands`), as 12a's follow-ups and 12b's reminders pick theirs.
 *    A sweep soon after boot and every few minutes opens a case on each pending commitment the Bills and Subscriptions
 *    packs made from the owner's mail (a bill's, a renewal's or a trial's end), once per commitment, ever. It keeps each
 *    open case in step with its commitment: done, cancelled, expired or deleted closes it, and its date moved moves its
 *    ask.
 *  - **Its asks.** At its time a case asks the owner, never a company: Keep it or Cancel it a week before a renewal,
 *    whether they paid a bill the day after it was due, each in the commitment's own words. Keep it and Paid mark the
 *    commitment done as the owner's own close does (`fulfil`). Cancel it waits for the company's confirmation: the
 *    turn that reads the renewal email for how to cancel, and drafts the cancellation when the company takes email,
 *    comes in the next part. Nothing here pays or cancels anything.
 *  - **Held.** While its errands are turned off, or its automation is off, a timer waits and is looked at again; nothing
 *    is asked, and an ask already raised stays the owner's to answer. Paused, or without a model, the service holds the
 *    timer before it gets here.
 *
 *  Spec: D-410 §7.5, §12 (slice 12c). */
import {
  AI_AUTOMATION_ERRAND_ASK_KIND, AI_AUTOMATION_ERRAND_ASK_OPTIONS, aiAutomationErrandAnswerFits, aiAutomationErrandAskMessage,
  aiAutomationErrandKey, aiAutomationErrandNotice, aiAutomationErrandOf, aiAutomationOrderWithdrawnNote, errandDayAt,
  isAiAutomationErrandCaseKey, parseAiAutomationErrandAskPayload, switchedOverAiAutomation,
  type AiAutomationCaseEvent, type AiAutomationCaseStep, type AiAutomationErrandAnswer, type AiAutomationErrandAskPayload,
  type AiAutomationErrandKind, type Commitment, type CommitmentLifecycleState, type DishAiAutomation, type ErrandState,
} from '@recued/contracts';

import { mailThreadLinkKey } from '../storage/mail-work-store.js';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import type { AiAutomationCase, AiAutomationStore } from './ai-automation-store.js';
import type { AiAutomationTurnErrand } from './turn-text.js';

/** A mail automation's dish, as its errands read it: its settings as stored, read through `switchedOverAiAutomation`. */
export interface ErrandDish {
  readonly dish_id: string;
  readonly recipe_id: string;
  readonly enabled?: boolean;
  readonly ai_automation?: unknown;
}

/** A bill's or a renewal's commitment, as its case reads it now. */
export interface ErrandCommitment {
  readonly commitment_id: string;
  readonly kind: AiAutomationErrandKind;
  /** Its own words, as its pack wrote them (the owner may have edited them since). */
  readonly statement: string;
  /** Its date, a calendar day (`YYYY-MM-DD`): a bill's due date, a renewal's. */
  readonly due_on: string;
  readonly state: CommitmentLifecycleState;
  /** Cancelled, and its mail fact says the subscription was (the company's email): the one proof a cancellation took. */
  readonly confirmed_cancelled?: true;
  /** D-410 slice 12c, its third part — the mail fact it was read from (`thing_id`): its emails are the company's. Empty
   *  when its commitment names none. */
  readonly thing_id: string;
}

/** D-410 slice 12c, its third part — the email a commitment's mail fact was read from, the newest: the company's. */
export interface ErrandSourceEmail {
  readonly slug: string;
  readonly record_id: string;
  /** Its From, bare. */
  readonly sender: string;
  readonly thread_id: string | null;
}

/** The owner's commitments, as errands read them. `open` and `get` throw when they cannot be read. */
export interface ErrandCommitments {
  /** Every pending bill's and renewal's commitment. */
  readonly open: () => Promise<readonly ErrandCommitment[]>;
  /** One as it stands now; null once it is gone (deleted). */
  readonly get: (commitment_id: string) => Promise<ErrandCommitment | null>;
  /** Marked done as the owner's own close marks it, on their answer (Keep it, Paid). Throws when it cannot be. */
  readonly fulfil: (commitment_id: string) => Promise<void>;
}

export interface ErrandsDeps {
  readonly store: Pick<AiAutomationStore,
    'caseById' | 'step' | 'deferTimer' | 'openErrandCase' | 'errandCaseOf' | 'openErrandCases' | 'noteErrandAsk'
    | 'errandAskOf' | 'dropErrandAsk' | 'errandEmailLearned'>;
  /** The mail automations, in a stable order: the first switched over and on, with a model and its errands on, takes
   *  them. */
  readonly dishes: () => readonly ErrandDish[];
  readonly dishById: (dish_id: string) => ErrandDish | undefined;
  readonly commitments: ErrandCommitments;
  /** D-410 slice 12c, its third part — the email a mail fact was read from, the newest that is still in its mailbox: its
   *  company's. Null: none can be read. Absent: no errand case learns its company, and none takes a thread. */
  readonly sourceEmail?: (thing_id: string) => Promise<ErrandSourceEmail | null>;
  /** D-410 slice 12c, its third part's second half — Cancel it's turn started (the service's `startErrandCancel`): it
   *  reads the company's email for how to cancel, tells the owner in a task, and drafts the cancellation when the
   *  company takes email. Not started: why. Absent: the owner is told to cancel it themselves. */
  readonly cancelTurn?: (case_id: string) => Promise<{ readonly started: true } | { readonly started: false; readonly because: string }>;
  /** Where the owner is (IANA), for the hour its asks go. Absent, or a throw: UTC. */
  readonly ownerTimeZone?: () => string;
  /** An ask to the owner (`NotificationBlock.ask`), answered by the handler wired at every boot. `expires_at`: when its
   *  question stops mattering (a renewal's day), so quiet hours never hold it past that. */
  readonly ask: (
    message: { readonly title: string; readonly text: string },
    options: ReadonlyArray<{ readonly id: string; readonly label: string }>,
    meta: { readonly kind: string; readonly payload: Record<string, unknown> },
    extras?: { readonly expires_at?: number },
  ) => Promise<{ readonly ask_id: string }>;
  /** An ask closed before the owner answered it, saying why (`NotificationBlock.cancelAsk`). */
  readonly cancelAsk?: (ask_id: string, options: { readonly note: string }) => Promise<unknown>;
  /** One notice to the owner about a case that surfaced, its place the automation's own page. */
  readonly notice?: (notice: {
    readonly dish_id: string; readonly case_id: string; readonly message: { readonly title: string; readonly text: string };
  }) => Promise<void>;
  /** A case was opened with a timer: the worker looks at its timers again. */
  readonly timersChanged?: () => void;
  readonly now?: () => number;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

export interface AiAutomationErrands {
  /** An errand case's timer came due (the worker's, for a case of this playbook). `held`: it waits, looked at again
   *  later. */
  readonly timer: (held: AiAutomationCase) => Promise<'settled' | 'held'>;
  /** The case's open ask withdrawn, saying why (the owner took it over). */
  readonly withdraw: (case_id: string, because: string) => Promise<void>;
  /** The owner's answer to an errand's ask. */
  readonly answer: (payload: Record<string, unknown>, option: string) => Promise<void>;
  /** Every pending commitment gets its case, and every open case follows its commitment. */
  readonly sweep: () => Promise<void>;
  /** D-410 slice 12c, its third part — an errand case's commitment as it stands now, for its turn's message: its kind,
   *  its words and its day. Undefined when it is no errand's, or cannot be read. */
  readonly factsOf: (case_id: string) => Promise<AiAutomationTurnErrand | undefined>;
}

/** A timer held (its errands off, its automation off, a commitment that cannot be read) is looked at again so often. */
export const AI_AUTOMATION_ERRAND_HELD_RECHECK_MS = 60_000;
/** One whose errands are turned off, so often: they stay off until the owner turns them on. */
export const AI_AUTOMATION_ERRAND_OFF_RECHECK_MS = 60 * 60_000;

export const createAiAutomationErrands = (deps: ErrandsDeps): AiAutomationErrands => {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);
  const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

  /** One case's work at a time: a timer, a sweep and an answer each wait for the one before. */
  const lanes = new Map<string, Promise<unknown>>();
  const inLane = <T>(case_id: string, work: () => Promise<T>, failed: T): Promise<T> => {
    const next = (lanes.get(case_id) ?? Promise.resolve()).then(work, work);
    const kept = next.catch((error: unknown) => {
      log('ai automation: an errand\'s case was not worked', { case_id, error: message(error) });
      return failed;
    });
    lanes.set(case_id, kept);
    void kept.then(() => { if (lanes.get(case_id) === kept) lanes.delete(case_id); });
    return kept;
  };

  /** Why each case's timer waits, as last said: said again only when it changes. */
  const waitingFor = new Map<string, string>();
  const timeZone = (): string | undefined => {
    try {
      return deps.ownerTimeZone?.();
    } catch {
      return undefined;
    }
  };
  const settingsOf = (dish: ErrandDish | undefined): DishAiAutomation | undefined =>
    dish === undefined ? undefined : switchedOverAiAutomation(dish);

  /** The automation that takes errands, if one does. */
  const taking = (): ErrandDish | undefined => deps.dishes().find((dish) => {
    const settings = settingsOf(dish);
    return dish.enabled !== false && settings?.handles_errands === true && settings.model_source_id !== undefined;
  });

  const readCommitment = async (commitment_key: string): Promise<ErrandCommitment | null | 'unreadable'> => {
    const id = aiAutomationErrandOf(commitment_key);
    if (id === null) return null;
    try {
      return await deps.commitments.get(id);
    } catch (error) {
      log('ai automation: an errand\'s commitment could not be read', { commitment_key, error: message(error) });
      return 'unreadable';
    }
  };

  /** The case's open ask withdrawn, saying why. */
  const withdrawAsk = async (case_id: string, because: string): Promise<void> => {
    const ask_id = deps.store.dropErrandAsk(case_id);
    if (ask_id === null || deps.cancelAsk === undefined) return;
    await deps.cancelAsk(ask_id, { note: aiAutomationOrderWithdrawnNote(because) }).catch(() => undefined);
  };

  const noticeOf = async (case_id: string, because: string, handed_over: boolean, known?: ErrandCommitment): Promise<void> => {
    if (deps.notice === undefined) return;
    const held = deps.store.caseById(case_id);
    if (held === null || held.life.playbook !== 'errand') return;
    const read = known ?? await readCommitment(held.life.commitment_key);
    const facts = read === null || read === 'unreadable' ? undefined : read;
    await deps.notice({ dish_id: held.dish_id, case_id, message: aiAutomationErrandNotice(facts, because, handed_over) })
      .catch((error: unknown) => { log('ai automation: an errand\'s notice was not sent', { case_id, error: message(error) }); });
  };

  /** The owner asked, in the commitment's words as it stands now; kept, so it is withdrawn if the case moves on first. */
  const askAbout = async (case_id: string, facts: ErrandCommitment): Promise<void> => {
    const held = deps.store.caseById(case_id);
    if (held === null || held.life.playbook !== 'errand' || held.life.state !== 'asked') return;
    const life = held.life;
    try {
      const { ask_id } = await deps.ask(aiAutomationErrandAskMessage({ kind: life.kind, statement: facts.statement, due_on: facts.due_on }),
        AI_AUTOMATION_ERRAND_ASK_OPTIONS[life.kind], {
          kind: AI_AUTOMATION_ERRAND_ASK_KIND,
          payload: { case_id, commitment_key: life.commitment_key, kind: life.kind, asked: life.asks } satisfies AiAutomationErrandAskPayload,
        },
        // A renewal's question stops mattering on its day.
        life.kind === 'renewal' ? { expires_at: life.due_at } : undefined);
      deps.store.noteErrandAsk(case_id, held.dish_id, ask_id);
    } catch (error) {
      log('ai automation: an errand\'s ask was not raised', { case_id, error: message(error) });
    }
  };

  /** One event in the case, and what its step says the host does (§7.1): what it asked withdrawn, and a surfacing either
   *  its ask (`errand_ask`) or one notice, naming the commitment as it stands now. */
  const stepCase = async (case_id: string, event: AiAutomationCaseEvent, facts?: ErrandCommitment): Promise<AiAutomationCaseStep | null> => {
    const zone = timeZone();
    const stepped = deps.store.step(case_id, event, zone !== undefined ? { time_zone: zone } : {});
    if (stepped === null) return null;
    if (stepped.effects.includes('withdraw')) await withdrawAsk(case_id, stepped.because);
    if (stepped.effects.includes('surface')) {
      if (stepped.errand_ask === true) {
        const read = facts ?? await readCommitment(stepped.life.playbook === 'errand' ? stepped.life.commitment_key : '');
        // One that cannot be read now is asked by the sweep that next reads it (`followOne`).
        if (read !== null && read !== 'unreadable') await askAbout(case_id, read);
      } else {
        await noticeOf(case_id, stepped.because, stepped.life.handed_over, facts);
      }
    }
    return stepped;
  };

  /** The case follows its commitment as its store holds it now: closed as it was closed, its ask moved with its date.
   *  The commitment, while it is pending; null once the case closed or nothing follows. */
  const follow = async (held: AiAutomationCase): Promise<ErrandCommitment | null | 'unreadable'> => {
    if (held.life.playbook !== 'errand' || held.life.closed) return null;
    const facts = await readCommitment(held.life.commitment_key);
    if (facts === 'unreadable') return facts;
    const at = now();
    if (facts === null) {
      await stepCase(held.case_id, { kind: 'commitment', at, fact: 'deleted' });
      return null;
    }
    if (facts.state !== 'pending') {
      await stepCase(held.case_id, facts.state === 'cancelled'
        ? { kind: 'commitment', at, fact: 'cancelled', ...(facts.confirmed_cancelled === true ? { confirmed: true } : {}) }
        : { kind: 'commitment', at, fact: facts.state === 'fulfilled' ? 'done' : 'expired' }, facts);
      return null;
    }
    const due_at = errandDayAt(facts.due_on, timeZone());
    if (due_at !== null && due_at !== held.life.due_at) {
      await stepCase(held.case_id, { kind: 'commitment', at, fact: 'moved', due_on: facts.due_on }, facts);
    }
    return facts;
  };

  const timerStep = async (case_id: string): Promise<'settled' | 'held'> => {
    const held = deps.store.caseById(case_id);
    if (held === null || held.life.playbook !== 'errand' || held.life.closed) return 'settled';
    const wait = (why: string, ms = AI_AUTOMATION_ERRAND_HELD_RECHECK_MS): 'held' => {
      deps.store.deferTimer(case_id, now() + ms);
      // Said once for each reason, not at every look.
      if (waitingFor.get(case_id) !== why) log('ai automation: an errand waits', { case_id, why });
      waitingFor.set(case_id, why);
      return 'held';
    };
    const dish = deps.dishById(held.dish_id);
    const settings = settingsOf(dish);
    if (dish === undefined || settings === undefined || dish.enabled === false) return wait('its automation is off');
    // Its errands turned off: nothing more is asked until they are on again. An ask already raised stays the owner's.
    if (settings.handles_errands !== true) return wait('its errands are turned off', AI_AUTOMATION_ERRAND_OFF_RECHECK_MS);
    const facts = await follow(held);
    if (facts === 'unreadable') return wait('its commitment cannot be read');
    if (facts === null) return 'settled';
    await stepCase(case_id, { kind: 'timer', at: now() }, facts);
    return 'settled';
  };

  /** A timer looked at: its reason to wait forgotten once it no longer waits. */
  const timerNow = async (case_id: string): Promise<'settled' | 'held'> => {
    const outcome = await timerStep(case_id);
    if (outcome !== 'held') waitingFor.delete(case_id);
    return outcome;
  };

  const answerNow = async (payload: AiAutomationErrandAskPayload, option: string): Promise<void> => {
    const held = deps.store.caseById(payload.case_id);
    if (held === null || held.life.playbook !== 'errand' || held.life.commitment_key !== payload.commitment_key) return;
    // An answer to an earlier ask than the case's own moves nothing: the case moved on since.
    if (held.life.state !== 'asked' || held.life.asks !== payload.asked) return;
    deps.store.dropErrandAsk(held.case_id);
    if (!aiAutomationErrandAnswerFits(held.life.kind, option)) return;
    const stepped = await stepCase(held.case_id, { kind: 'errand_answer', at: now(), answer: option });
    // Cancel it: its turn reads how to cancel, and drafts the cancellation when the company takes email. One that cannot
    // start leaves it to the owner, told why: nothing in Recued cancels anything.
    if (stepped?.cancel === true) {
      const tried = deps.cancelTurn === undefined
        ? { started: false as const, because: 'Recued cannot read its email for how to cancel' }
        : await deps.cancelTurn(held.case_id).catch((error: unknown) => {
          log('ai automation: an errand\'s cancel was not started', { case_id: held.case_id, error: message(error) });
          return { started: false as const, because: 'its turn could not be started' };
        });
      if (!tried.started) await noticeOf(held.case_id, `${tried.because}: cancel it yourself, as its company says`, false);
      return;
    }
    if (stepped?.fulfil !== true) return;
    const id = aiAutomationErrandOf(held.life.commitment_key);
    if (id === null) return;
    try {
      await deps.commitments.fulfil(id);
    } catch (error) {
      // The answer stands, its case closed; the commitment is the owner's to mark, and they are told.
      log('ai automation: an errand\'s commitment was not marked done', { case_id: held.case_id, error: message(error) });
      await noticeOf(held.case_id, 'Recued could not mark it done in your commitments: mark it there', false);
    }
  };

  /** D-410 slice 12c, its third part — the case learns its company's email, and takes its thread, until it has. */
  const learn = async (case_id: string, facts: ErrandCommitment): Promise<void> => {
    const held = deps.store.caseById(case_id);
    if (held === null || deps.sourceEmail === undefined || facts.thing_id === '' || !isAiAutomationErrandCaseKey(held.thread_key)) return;
    let email: ErrandSourceEmail | null;
    try {
      email = await deps.sourceEmail(facts.thing_id);
    } catch (error) {
      log('ai automation: an errand\'s email could not be read', { case_id, error: message(error) });
      return;
    }
    if (email === null) return;
    const thread_key = mailThreadLinkKey({ slug: email.slug, thread_id: email.thread_id, seed_record_id: email.record_id });
    if (await deps.store.errandEmailLearned(case_id, {
      thread_key, slug: email.slug, thread_id: email.thread_id, sender: email.sender,
      mail: { slug: email.slug, record_id: email.record_id },
    })) {
      log('ai automation: an errand\'s case took its email\'s thread', { case_id });
    }
  };

  const followOne = async (case_id: string): Promise<void> => {
    const held = deps.store.caseById(case_id);
    if (held === null) return;
    const facts = await follow(held);
    if (facts === null || facts === 'unreadable') return;
    await learn(case_id, facts);
    // A case that asked, but whose ask did not go (the asks could not be reached, or the commitment not read), asks
    // again: an ask the owner never saw must not leave the case waiting on it.
    const now_held = deps.store.caseById(case_id);
    if (now_held !== null && now_held.life.playbook === 'errand' && now_held.life.state === 'asked' && !now_held.life.closed
      && !now_held.life.handed_over && deps.store.errandAskOf(case_id) === null) {
      await askAbout(case_id, facts);
    }
  };

  const sweep = async (): Promise<void> => {
    const dish = taking();
    if (dish !== undefined) {
      let open: readonly ErrandCommitment[] = [];
      try {
        open = await deps.commitments.open();
      } catch (error) {
        log('ai automation: the commitments could not be read for errands', { error: message(error) });
      }
      let opened = false;
      for (const facts of open) {
        if (facts.state !== 'pending') continue;
        const commitment_key = aiAutomationErrandKey(facts.commitment_id);
        if (deps.store.errandCaseOf(commitment_key) !== null) continue;
        const zone = timeZone();
        const made = await deps.store.openErrandCase({
          dish_id: dish.dish_id, kind: facts.kind, commitment_key, due_on: facts.due_on, ...(zone !== undefined ? { time_zone: zone } : {}),
        });
        if (made?.opened === true) {
          opened = true;
          log('ai automation: an errand\'s case opened', { case_id: made.case.case_id, kind: facts.kind });
        }
      }
      if (opened) deps.timersChanged?.();
    }
    // Every open case follows its commitment, whoever opened it.
    for (const held of deps.store.openErrandCases()) await inLane(held.case_id, () => followOne(held.case_id), undefined);
  };

  return {
    timer: (held) => inLane(held.case_id, () => timerNow(held.case_id), 'held'),
    withdraw: (case_id, because) => inLane(case_id, () => withdrawAsk(case_id, because), undefined),
    answer: async (raw, option) => {
      const payload = parseAiAutomationErrandAskPayload(raw);
      if (payload === null) return;
      await inLane(payload.case_id, () => answerNow(payload, option), undefined);
    },
    sweep,
    factsOf: async (case_id) => {
      const held = deps.store.caseById(case_id);
      if (held === null || held.life.playbook !== 'errand') return undefined;
      const read = await readCommitment(held.life.commitment_key);
      if (read === null || read === 'unreadable') return undefined;
      const decided = ERRAND_DECIDED[held.life.state];
      return { kind: read.kind, statement: read.statement, due_on: read.due_on, ...(decided !== undefined ? { decided } : {}) };
    },
  };
};

/** D-410 slice 12c, its fifth part — the owner's answer an errand case's state holds, which its turns are told
 *  (`aiAutomationErrandTurnLine`): a state no answer led to (its time not come, asked, its date passed, closed elsewhere,
 *  escalated) holds none. */
const ERRAND_DECIDED: Readonly<Partial<Record<ErrandState, AiAutomationErrandAnswer>>> = {
  cancelling: 'cancel', cancelled: 'cancel', kept: 'keep', paid: 'paid', unpaid: 'not_yet',
};

export const AI_AUTOMATION_ERRAND_SWEEP_FIRST_MS = 30_000;
export const AI_AUTOMATION_ERRAND_SWEEP_EVERY_MS = 5 * 60_000;

/** The errands' sweep, soon after boot and every few minutes, one at a time. Returns its stop. */
export const startAiAutomationErrandSweeps = (
  errands: Pick<AiAutomationErrands, 'sweep'>,
  options: { readonly first_ms?: number; readonly every_ms?: number; readonly log?: (message: string, detail?: Record<string, unknown>) => void } = {},
): (() => void) => {
  let running = false;
  const once = (): void => {
    if (running) return;
    running = true;
    void errands.sweep()
      .catch((error: unknown) => options.log?.('ai automation: the errands\' sweep failed', { error: error instanceof Error ? error.message : String(error) }))
      .finally(() => { running = false; });
  };
  const first = setTimeout(once, options.first_ms ?? AI_AUTOMATION_ERRAND_SWEEP_FIRST_MS);
  first.unref?.();
  const every = setInterval(once, options.every_ms ?? AI_AUTOMATION_ERRAND_SWEEP_EVERY_MS);
  every.unref?.();
  return () => { clearTimeout(first); clearInterval(every); };
};

/** A commitment as an errand: one the Bills pack made from a bill read in the owner's mail, or the Subscriptions pack from
 *  a renewal's or a trial's end (`source_extension_blob`: `mail_fact`, `bill` or `subscription`), with a date. Null for
 *  any other, and for one deleted or no longer live. Its day is the one its pack read: a date-only value is kept as its
 *  UTC midnight. `confirmed`: whether its mail fact says the subscription was cancelled. */
export const errandCommitmentOf = (
  commitment: Commitment, confirmed: (thing_id: string) => boolean = () => false,
): ErrandCommitment | null => {
  const blob = commitment.source_extension_blob;
  if (blob === undefined || blob.kind !== 'mail_fact') return null;
  const kind: AiAutomationErrandKind | null = blob.fact_type === 'bill' ? 'bill' : blob.fact_type === 'subscription' ? 'renewal' : null;
  if (kind === null || commitment.deleted_at != null || commitment.sync_state !== 'live') return null;
  const at = commitment.promised_for_at;
  if (typeof at !== 'number' || !Number.isFinite(at)) return null;
  const thing_id = typeof blob.thing_id === 'string' ? blob.thing_id : '';
  const cancelled = commitment.lifecycle_state === 'cancelled' && kind === 'renewal' && thing_id !== '' && confirmed(thing_id);
  return {
    commitment_id: commitment.id, kind, statement: commitment.statement, due_on: new Date(at).toISOString().slice(0, 10),
    state: commitment.lifecycle_state, thing_id, ...(cancelled ? { confirmed_cancelled: true as const } : {}),
  };
};

/** The owner's commitments as errands read them, from the work-entity store: the pending bills and renewals, one as it
 *  stands now, and Keep it or Paid closed as the owner's own close closes one (`close`, given by the composition).
 *  `thingState`: a mail fact's state, which says whether a cancelled subscription's company confirmed it. */
export const workEntityErrandCommitments = (input: {
  readonly work: Pick<WorkEntityStore, 'listCommitments' | 'readCommitment'>;
  readonly close: (commitment_id: string) => Promise<void>;
  readonly thingState?: (thing_id: string) => string | undefined;
}): ErrandCommitments => {
  const confirmed = (thing_id: string): boolean => {
    try {
      return input.thingState?.(thing_id) === 'cancelled';
    } catch {
      return false;
    }
  };
  const PAGE = 500;
  return {
    open: async () => {
      const found: ErrandCommitment[] = [];
      for (let offset = 0; ; offset += PAGE) {
        const rows = input.work.listCommitments({ limit: PAGE, offset });
        for (const row of rows) {
          if (row.lifecycle_state !== 'pending') continue;
          const errand = errandCommitmentOf(row, confirmed);
          if (errand !== null) found.push(errand);
        }
        if (rows.length < PAGE) break;
      }
      return found;
    },
    get: async (commitment_id) => {
      const row = input.work.readCommitment(commitment_id);
      return row === null ? null : errandCommitmentOf(row, confirmed);
    },
    fulfil: (commitment_id) => input.close(commitment_id),
  };
};
