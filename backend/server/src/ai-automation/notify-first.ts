/** D-410 slice 10, part 2 — Notify first's items (§4.1, §15.3, §15.5; ruling 15).
 *
 *  A call an automation's Notify first cell lets go is held for its time (`waitsForItsTime`: its checkpoint marked
 *  `waiting_for: 'notify_first'`) and kept here as an item. Its notice is an ask of its own, answered Stop or Stop all,
 *  sent at once; its time is counted from the notice, so a wait the owner was not told of stops nothing, and a notice
 *  that reaches the owner only in the app starts no clock: it asks instead. When its time comes the automation looks
 *  again (`recheck`): a pause, Auto turned off, or its case at a rank whose cell no longer lets it go makes it ask
 *  instead, with its hold's own ask; a case the owner took over withdraws it. Otherwise it goes, as nobody's approval
 *  (`goUnstopped`).
 *
 *  Its notice decides between the owner and the clock: the go, the ask instead and a withdrawal each first close it
 *  (`cancelAsk`, which an answer that got there first wins), and a Stop is that answer. An item moves only by
 *  compare-and-set and is kept across a restart. A step under way (a go, an ask instead, a stop) is looked at again a
 *  minute on, so one a restart or a failure left unfinished is finished then, and never twice at once. Nothing here
 *  approves: a go records no answer of the owner's, and a Stop is their no. */
import {
  AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, AI_AUTOMATION_NOTIFY_FIRST_OPTIONS, aiAutomationOf,
  type ChatPlanWithdrawal, type Checkpoint, type NotifyFirstTiming,
} from '@recued/contracts';
import { mintAskId, type AskDeliveryInput, type NotificationBlock, type NotificationMessage } from '@recued/notification';
import type { RoundMember } from '../chat-gather.js';
import type { RawOpResumeOutcome } from '../raw-op-dispatch.js';
import type { AiAutomationNotifyItem, AiAutomationNotifyState, AiAutomationStore } from './ai-automation-store.js';

/** What a hold for its time is to the items: read, let go, made to ask, or stopped. The server's
 *  (`createAiAutomationNotifyHolds`): the resumer, the checkpoint store, the receipts and the asks' block. */
export interface AiAutomationNotifyHolds {
  /** Its checkpoint; null once it is gone. */
  readonly checkpoint: (checkpoint_id: string) => Promise<Checkpoint | null>;
  /** Let it go, nobody having stopped it (`goUnstopped`). `skipped`: it did not go (it asks, or it is gone). */
  readonly go: (checkpoint: Checkpoint) => Promise<RawOpResumeOutcome['kind']>;
  /** Have it ask instead: its own ask, raised as any hold's, its receipt pointing at it. `gone` once it is not there. */
  readonly askInstead: (checkpoint: Checkpoint) => Promise<'asked' | 'gone'>;
  /** The owner's Stop: their no to it, as a Deny is. */
  readonly stop: (checkpoint: Checkpoint) => Promise<void>;
  /** Its notice: what its hold's own ask would say, saying when it goes unless it is stopped. */
  readonly notice: (checkpoint: Checkpoint, wait_ms: number) => NotificationMessage;
  /** What it does, as its hold's own ask says it ("Reply to an email"): where the owner's day lists it (§17.1). */
  readonly what: (checkpoint: Checkpoint) => string;
}

/** What an item's time finds (§4.1, §15.3): it goes, it asks instead (saying why), or its case was taken over. */
export type AiAutomationNotifyRecheck =
  | { readonly kind: 'go' }
  | { readonly kind: 'ask'; readonly why: string }
  | { readonly kind: 'withdraw'; readonly reason: ChatPlanWithdrawal };

export interface AiAutomationNotifyFirstDeps {
  readonly store: AiAutomationStore;
  readonly block: Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'registerAskHandler'>;
  readonly holds: AiAutomationNotifyHolds;
  /** The channels an ask reaches now (`NotificationChannelName`s): one besides the app starts an item's clock. */
  readonly askChannels: () => Promise<readonly string[]>;
  /** Whether the owner's quiet hours hold a notice at `at` (§4.1): an item's notice waits them out, its time with it,
   *  unless "Your day" is to carry it (step 2d). Absent ⇒ never. */
  readonly isQuiet?: (at: number) => boolean;
  /** D-410 slice 10, step 2d — whether the message of `timing` goes, to a channel the owner reads besides the app
   *  (§4.1): the daily stream's for `your_day`, Close the day's for `close_the_day`. Absent, or false or failing, ⇒ none
   *  does: an item waiting for one asks instead, and a short wait's whose notice quiet hours hold waits them out. */
  readonly messageOn?: (timing: NotifyFirstTiming) => Promise<boolean>;
  /** Step 2d — when the message of `timing` next goes, if that can be told (§4.1): one that must go by a booking's time
   *  waits for that message, or moves to "Your day" in quiet hours, only when it would go an hour after it, before that
   *  time. Absent, null or failing ⇒ it would not. */
  readonly messageAt?: (timing: NotifyFirstTiming) => number | null;
  /** D-410 slice 10, part 3, step 3d — the app's own address of a case's Chat (`aiAutomationCaseLink`), which the app's
   *  notice of a call a message carries opens (§17.1). Absent ⇒ that notice links nothing. Nothing else links: a call's
   *  notice is an ask about a held call, which names its Chat and links nothing beyond the app (D-336, which the owner
   *  kept for these 2026-12-11). */
  readonly caseLink?: (chat_session_id: string) => string;
  /** What its time finds, read from the automation and its case as they are then. */
  readonly recheck: (item: AiAutomationNotifyItem) => AiAutomationNotifyRecheck;
  /** The case's withdrawal of the item's hold, once its notice is closed: its plan, its receipt and its action, as for
   *  the case's other asks (`withdrawAsks`). False when it was not withdrawn: its hold then asks instead. */
  readonly withdrawHold: (item: AiAutomationNotifyItem, reason: ChatPlanWithdrawal) => Promise<boolean>;
  readonly now: () => number;
  readonly log: (message: string, detail?: Record<string, unknown>) => void;
}

/** How long until a call goes, as its notice says it: "in 10 minutes", "in 1 hour and 30 minutes", "in 2 days". */
export const notifyFirstWaitWords = (wait_ms: number): string => {
  const minutes = Math.max(1, Math.round(wait_ms / 60_000));
  const unit = (n: number, one: string): string => `${String(n)} ${one}${n === 1 ? '' : 's'}`;
  if (minutes < 60) return `in ${unit(minutes, 'minute')}`;
  if (minutes < 24 * 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? `in ${unit(hours, 'hour')}` : `in ${unit(hours, 'hour')} and ${unit(rest, 'minute')}`;
  }
  return `in ${unit(Math.round(minutes / (24 * 60)), 'day')}`;
};

/** The line an item's notice closes with, where an ask asks "Approve?". */
export const notifyFirstWhenLine = (wait_ms: number): string =>
  `This goes ${notifyFirstWaitWords(wait_ms)} unless you stop it.`;

/** What an item's notice says once it is closed, by why, beneath what it said. */
export const NOTIFY_FIRST_CLOSED_NOTES = {
  went: 'Nobody stopped it, so it went ahead.',
  ask: (why: string): string => `It did not go: ${why}, so it asks you instead.`,
  owner_answered: 'Withdrawn before its time: you answered in the thread yourself. It did not go.',
  taken_over: 'Withdrawn before its time: you took the case over. It did not go.',
  newer_message: 'Withdrawn before its time: the customer wrote again. It did not go.',
  goal_over: 'Withdrawn before its time: Recued no longer works on the goal it was for. It did not go.',
  goal_moved_on: 'Withdrawn before its time: the goal it was for no longer needs it. It did not go.',
  stopped_with_all: 'Stopped with the others: you chose Stop all. It did not go.',
  answered_in_chat: 'You answered it in its chat.',
  gone: 'It no longer waits to go.',
} as const;

/** Why an item asks instead in a case a no handed to the owner (ruling 12): nothing in it goes on its own now, and the
 *  owner may still approve what it asked (§7). */
export const NOTIFY_FIRST_HANDED_OVER = 'the case is yours now';

/** 2026-12-27 — why a reply asks instead when the customer wrote again and no turn is left to answer both emails (§4.1). */
export const NOTIFY_FIRST_WROTE_AGAIN = 'the customer wrote again after the email it answers';

/** Why an item asks instead when its notice cannot reach the owner but in the app (§4.1). */
export const NOTIFY_FIRST_APP_ONLY = 'Recued tells you only in the app, where nothing would reach you in time';

/** D-410 slice 10, step 2d — why an item waiting for a message asks instead (§4.1): its message is off; none carried it
 *  in time; the one that did reached the owner only in the app; or the one that was to carry it never said it went. */
export const NOTIFY_FIRST_MESSAGE_WHY = {
  off: 'the message it waited for does not reach you outside the app',
  late: 'no message carried it in time',
  app_only: 'the message that carried it reached you only in the app',
  unconfirmed: 'Recued could not confirm the message that carried it went out',
} as const;

/** D-410 slice 10, step 2d — why an item that must go by a booking's time asks instead (§4.1): its wait would end
 *  past that time. */
export const NOTIFY_FIRST_DEADLINE = 'the booking it concerns comes first';

/** An item a message has not carried in this long asks instead: a day and two hours, so the next morning's message is
 *  waited for even when it waits for its suggestions. */
export const NOTIFY_FIRST_MESSAGE_WAIT_MAX_MS = 26 * 60 * 60_000;

/** D-410 slice 10, step 2d — a call a message tells the owner of goes this long after that message reaches them, unless
 *  they stop it (§4.1: *recommended*, one hour). */
export const NOTIFY_FIRST_AFTER_MESSAGE_MS = 60 * 60_000;

/** D-410 slice 10, step 2d — one item a message carries (§4.1): its notice as an ask the message's delivery carries,
 *  what it does, and when it goes, as the message says it. */
export interface AiAutomationMessageItem {
  readonly hold_run_id: string;
  readonly dish_id: string;
  readonly case_id: string;
  /** What it does, as its hold's ask says it ("Reply to an email"). */
  readonly what: string;
  /** Its notice: an ask answered Stop or Stop all, which the message's delivery carries. */
  readonly ask: AskDeliveryInput['asks'][number];
  /** When it goes, as the message says it: the message's one time for what it lists, its longest wait after it. */
  readonly goes_at: number;
}

/** What a message's carry and its outcome need of an item it carried. */
export type AiAutomationMessageCarried = Pick<AiAutomationMessageItem, 'hold_run_id' | 'ask' | 'goes_at'>;

/** What became of the message that carried items: it did not go (`not_sent`), it reached the owner only in the app or
 *  nowhere (`not_reached`), or it reached them at `at`. */
export type AiAutomationMessageOutcome =
  | { readonly kind: 'not_sent' }
  | { readonly kind: 'not_reached' }
  | { readonly kind: 'reached'; readonly at: number };

/** A step under way is looked at again after this, and so is one that failed, or a notice an answer closed first. */
const AGAIN_MS = 60_000;
/** A notice quiet hours hold is looked at again after this. */
const QUIET_AGAIN_MS = 5 * 60_000;
/** An item waiting for a message is looked at again after this: its message turned off, or long in coming. */
const MESSAGE_AGAIN_MS = 15 * 60_000;
/** A message that is to carry an item's notice says it went within this, or the item asks instead. */
const CARRY_MS = 10 * 60_000;
/** Items looked at in one pass. */
const PER_PASS = 20;

export interface AiAutomationNotifyFirst {
  /** Keep a call held for its time as an item (the hold's keeper, `deferAsk`): true when kept, its ask not raised. False
   *  when it cannot be (not a hold for its time, no case, or not stored): the hold then asks at once. `deadline_at`
   *  (step 2d): when it must have gone by, if it must. */
  readonly keep: (
    automation_id: string, call: RoundMember, wait_ms: number, timing?: NotifyFirstTiming, deadline_at?: number,
  ) => boolean;
  /** Look at the items whose time to be looked at came: send a notice, let a call go or have it ask, finish a step. */
  readonly pass: () => Promise<void>;
  /** When an item is to be looked at next. */
  readonly nextAt: () => number | undefined;
  /** Close a waiting item's notice for the case's withdrawal (ruling 15): `released` when it was waiting and is now being
   *  withdrawn, its hold for the caller to withdraw and then `settleRelease`; `raced` when an answer, its go, its ask
   *  instead or another withdrawal got there first; `none` when the hold has no item that still waits or is under way. */
  readonly release: (hold_run_id: string, reason: ChatPlanWithdrawal) => Promise<'released' | 'raced' | 'none'>;
  /** A released item's hold withdrawn, or not: withdrawn, the item is; not, its hold asks instead, answerable as any
   *  held call whose withdrawal fails is, never left with nothing to tell the owner. */
  readonly settleRelease: (hold_run_id: string, withdrawn: boolean) => Promise<void>;
  /** Its card in the chat was answered while it waits for its time: it asks at once, its notice closed, so the answer
   *  goes through its own ask as every answer does (`raiseKeptNow`). True once its ask is out. */
  readonly askNow: (hold_run_id: string) => Promise<boolean>;
  /** A no handed the case over (ruling 12): each of its calls still waiting for its time asks at once, its notice closed
   *  saying why, since nothing in a case the owner holds goes on its own, while the owner may still approve what it
   *  asked (§7, §7.1). One whose Stop, go or ask got there first is left to that. How many asked. */
  readonly handedOver: (case_id: string) => Promise<number>;
  /** Wire the answer: once at boot, so a notice sent before a restart is answerable after it. */
  readonly register: () => void;
  /** D-410 slice 10, step 2d — the items a message of `timing` written at `at` carries, oldest first, at most `room`:
   *  each with its notice, and one time for them all; and how many more wait. Nothing is kept. */
  readonly forMessage: (timing: NotifyFirstTiming, room: number, at: number)
    => Promise<{ readonly items: readonly AiAutomationMessageItem[]; readonly more: number }>;
  /** The message is about to go: each item's notice kept as carried by it. False, with none kept, when one moved since it
   *  was read, so the message is built again. */
  readonly carry: (items: readonly AiAutomationMessageCarried[]) => boolean;
  /** What became of the message (`AiAutomationMessageOutcome`): not sent, each waits for the next; not reached, each
   *  asks instead, its notice closed saying why; reached, each one's time counts from then, and never ends before the
   *  time the message gave. */
  readonly carried: (items: readonly AiAutomationMessageCarried[], outcome: AiAutomationMessageOutcome) => Promise<void>;
  /** Whether each still waits for a message that carries it: what the message read still stands. */
  readonly still: (items: readonly AiAutomationMessageCarried[]) => boolean;
}

/** D-410 slice 10, step 2d — Notify first's calls that wait for the message of `timing`, as that message carries them
 *  (§4.1): each with its case's name, as Today shows it. */
export const notifyFirstMessageItems = (
  notify: Pick<AiAutomationNotifyFirst, 'forMessage' | 'carry' | 'carried' | 'still'>, timing: NotifyFirstTiming,
  caseName: (case_id: string) => string | undefined,
) => ({
  read: async (room: number, at: number) => {
    const read = await notify.forMessage(timing, room, at);
    return {
      more: read.more,
      items: read.items.map((item) => {
        const case_name = caseName(item.case_id);
        return case_name !== undefined ? { ...item, case_name } : item;
      }),
    };
  },
  carry: (items: readonly AiAutomationMessageCarried[]) => notify.carry(items),
  carried: (items: readonly AiAutomationMessageCarried[], outcome: AiAutomationMessageOutcome) => notify.carried(items, outcome),
  still: (items: readonly AiAutomationMessageCarried[]) => notify.still(items),
});

export const createAiAutomationNotifyFirst = (deps: AiAutomationNotifyFirstDeps): AiAutomationNotifyFirst => {
  const { store, block, holds, now, log } = deps;

  const keep: AiAutomationNotifyFirst['keep'] = (automation_id, call, wait_ms, timing = 'short_wait', deadline_at) => {
    const raw = call.checkpoint.raw_op;
    const case_id = aiAutomationOf(raw?.execution_source)?.case_id;
    if (raw?.waiting_for !== 'notify_first' || case_id === undefined || !(wait_ms > 0)) return false;
    try {
      return store.keepNotifyItem({
        hold_run_id: call.run_id, dish_id: automation_id, case_id, checkpoint_id: call.checkpoint.checkpoint_id, wait_ms,
        timing, ...(deadline_at !== undefined ? { deadline_at } : {}),
      });
    } catch (error) {
      log('ai automation notify first item not kept', { error: error instanceof Error ? error.name : 'error' });
      return false;
    }
  };

  /** Close the item's notice with `note`: true when this closed it (or it is not out), false when an answer got there
   *  first. */
  const closeNotice = async (item: AiAutomationNotifyItem, note: string): Promise<boolean> =>
    item.ask_id === null || await block.cancelAsk(item.ask_id, { note }) === 'cancelled';

  /** Step 2d — whether "Your day", or Close the day, would let an item go before the time it must have gone by: an hour
   *  after the message's next send. One with none, always; one whose message's time cannot be told, never. */
  const messageMeetsDeadline = (item: AiAutomationNotifyItem, timing: NotifyFirstTiming): boolean => {
    if (item.deadline_at === null) return true;
    let at: number | null = null;
    try {
      at = deps.messageAt?.(timing) ?? null;
    } catch {
      at = null;
    }
    return at !== null && at + NOTIFY_FIRST_AFTER_MESSAGE_MS < item.deadline_at;
  };

  /** Move it from waiting to a step under way, looked at again a minute on if the step does not finish. */
  const begin = (item: AiAutomationNotifyItem, to: AiAutomationNotifyState): boolean =>
    store.moveNotifyItem(item.hold_run_id, ['waiting'], to, now() + AGAIN_MS);

  /** A waiting item whose notice is not out: sent, its time counted from now; or it asks instead, when nothing but the
   *  app would tell the owner. Quiet hours hold the notice, and so its time: nothing goes on a notice the owner could
   *  not see (§4.1). Step 2d: one they hold moves to the next "Your day" while that message reaches the owner. */
  /** Step 3d — where the app's notice of `item` goes (§17.1): its case's Chat, else the Chat its call was held in, as
   *  its card names it; none without either. One that cannot be read costs the notice its link, never the notice. */
  const appLinkOf = (item: AiAutomationNotifyItem, checkpoint: Checkpoint): string | undefined => {
    if (deps.caseLink === undefined) return undefined;
    try {
      const chat = store.caseById(item.case_id)?.chat_session_id ?? checkpoint.raw_op?.tier1_session_id;
      return chat === undefined || chat === '' ? undefined : deps.caseLink(chat);
    } catch (error) {
      log('ai automation notify first notice not linked', {
        hold_run_id: item.hold_run_id, error: error instanceof Error ? error.name : 'error',
      });
      return undefined;
    }
  };

  const sendNotice = async (item: AiAutomationNotifyItem): Promise<void> => {
    const checkpoint = await holds.checkpoint(item.checkpoint_id);
    if (checkpoint === null) {
      store.moveNotifyItem(item.hold_run_id, ['waiting'], 'ended', null);
      return;
    }
    // D-410 slice 10, step 2d — one a message is to carry waits for it, looked at again now and then: unless that
    // message no longer reaches the owner beyond the app, or none carried it in a day and two hours, when it asks instead.
    if (item.timing !== 'short_wait') {
      const why = await deps.messageOn?.(item.timing).catch(() => false) !== true ? NOTIFY_FIRST_MESSAGE_WHY.off
        : now() - item.created_at >= NOTIFY_FIRST_MESSAGE_WAIT_MAX_MS ? NOTIFY_FIRST_MESSAGE_WHY.late
          // Step 2d — nor once the message, moved or no longer told, would let it go past the time it must have gone by.
          : !messageMeetsDeadline(item, item.timing) ? NOTIFY_FIRST_DEADLINE : undefined;
      if (why === undefined) store.deferNotifyItem(item.hold_run_id, now() + MESSAGE_AGAIN_MS);
      else await askInstead(item, NOTIFY_FIRST_CLOSED_NOTES.ask(why));
      return;
    }
    // Step 2d — a short wait that must go by a booking's time asks instead once its wait would end past it: whatever
    // holds its notice (quiet hours) holds its time too.
    if (item.deadline_at !== null && now() + item.wait_ms >= item.deadline_at) {
      await askInstead(item, NOTIFY_FIRST_CLOSED_NOTES.ask(NOTIFY_FIRST_DEADLINE));
      return;
    }
    const channels = await deps.askChannels().catch((): readonly string[] => []);
    if (!channels.some((channel) => channel !== 'ui')) {
      await askInstead(item, NOTIFY_FIRST_CLOSED_NOTES.ask(NOTIFY_FIRST_APP_ONLY));
      return;
    }
    if (deps.isQuiet?.(now()) === true) {
      // Step 2d — nor does the owner wake to a burst of notices: one decided in quiet hours moves to the next "Your day"
      // while that message reaches them beyond the app, an hour after it as anything it carries. With it off, it waits
      // for quiet hours to end. The decision is unchanged: the case's log shows its cell's timing.
      if (await deps.messageOn?.('your_day').catch(() => false) === true && messageMeetsDeadline(item, 'your_day')
        && store.retimeNotifyItem(item.hold_run_id, 'your_day', NOTIFY_FIRST_AFTER_MESSAGE_MS, now() + MESSAGE_AGAIN_MS)) return;
      store.deferNotifyItem(item.hold_run_id, now() + QUIET_AGAIN_MS);
      return;
    }
    const due_at = now() + item.wait_ms;
    const { ask_id } = await block.ask(
      holds.notice(checkpoint, item.wait_ms), AI_AUTOMATION_NOTIFY_FIRST_OPTIONS,
      { kind: AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, payload: { hold_run_id: item.hold_run_id } },
      undefined,
      // Its expiry is the time it goes: a notice due inside quiet hours is not held past it.
      { expires_at: due_at },
    );
    if (!store.notifyItemOut(item.hold_run_id, ask_id, due_at)) {
      // Moved while it was being sent (withdrawn, or stopped with the others): this notice has nothing to say.
      await block.cancelAsk(ask_id).catch(() => undefined);
    }
  };

  /** Its time came: it goes, it asks instead, or it is withdrawn, as the automation and its case are now. */
  const timeCame = async (item: AiAutomationNotifyItem): Promise<void> => {
    const decided = deps.recheck(item);
    if (decided.kind === 'ask') {
      await askInstead(item, NOTIFY_FIRST_CLOSED_NOTES.ask(decided.why));
      return;
    }
    if (decided.kind === 'withdraw') {
      if (await releaseItem(item, decided.reason) === 'released') {
        await settleRelease(item.hold_run_id, await deps.withdrawHold(item, decided.reason).catch(() => false));
      }
      return;
    }
    // A hold already gone (retention ended it) has nothing to let go: its notice says so.
    if (await holds.checkpoint(item.checkpoint_id) === null) {
      if (await closeNotice(item, NOTIFY_FIRST_CLOSED_NOTES.gone)) store.moveNotifyItem(item.hold_run_id, ['waiting'], 'ended', null);
      return;
    }
    if (!await closeNotice(item, NOTIFY_FIRST_CLOSED_NOTES.went) || !begin(item, 'going')) return;
    await finishGo(item);
  };

  const finishGo = async (item: AiAutomationNotifyItem): Promise<void> => {
    const checkpoint = await holds.checkpoint(item.checkpoint_id);
    const outcome = checkpoint === null ? 'skipped' : await holds.go(checkpoint);
    // A checkpoint already gone went before a restart cut this short, when its action says so.
    const went = outcome !== 'skipped' || store.actionByHold(item.hold_run_id)?.outcome === 'went';
    store.moveNotifyItem(item.hold_run_id, ['going'], went ? 'went' : 'ended', null);
    log('ai automation notify first item looked at', { hold_run_id: item.hold_run_id, outcome });
  };

  /** Have it ask instead (§4.1, §15.3): its notice closed with `note`, then its hold's own ask. False when it was not
   *  waiting, or an answer closed its notice first. */
  const askInstead = async (item: AiAutomationNotifyItem, note: string): Promise<boolean> => {
    if (!await closeNotice(item, note) || !begin(item, 'asking')) return false;
    await finishAsk(item);
    return true;
  };

  const finishAsk = async (item: AiAutomationNotifyItem): Promise<void> => {
    const checkpoint = await holds.checkpoint(item.checkpoint_id);
    const asked = checkpoint === null ? 'gone' : await holds.askInstead(checkpoint);
    store.moveNotifyItem(item.hold_run_id, ['asking'], asked === 'asked' ? 'asked' : 'ended', null);
  };

  const finishStop = async (item: AiAutomationNotifyItem): Promise<void> => {
    const checkpoint = await holds.checkpoint(item.checkpoint_id);
    if (checkpoint !== null) await holds.stop(checkpoint);
    store.moveNotifyItem(item.hold_run_id, ['stopping'], 'stopped', null);
  };

  /** The owner's Stop, or Stop all: each one stopped is marked before any is stopped, so a Stop all that fails part-way
   *  leaves none of them to go; what it did not finish, the pass does. */
  const answer = async (payload: unknown, option: string): Promise<void> => {
    const hold_run_id = payload !== null && typeof payload === 'object'
      ? (payload as { hold_run_id?: unknown }).hold_run_id : undefined;
    if (typeof hold_run_id !== 'string' || (option !== 'stop' && option !== 'stop_all')) return;
    const item = store.notifyItem(hold_run_id);
    if (item === null) return;
    const stopping = begin(item, 'stopping') ? [item] : [];
    if (option === 'stop_all') {
      for (const other of store.waitingNotifyItems({ dish_id: item.dish_id })) {
        if (await closeNotice(other, NOTIFY_FIRST_CLOSED_NOTES.stopped_with_all) && begin(other, 'stopping')) {
          stopping.push(other);
        }
      }
    }
    for (const one of stopping) await finishStop(one);
  };

  /** Close its notice for the case's withdrawal, and mark it being withdrawn: from waiting only, so whatever closed its
   *  notice first, or moved it first, has it. */
  const releaseItem = async (item: AiAutomationNotifyItem, reason: ChatPlanWithdrawal): Promise<'released' | 'raced'> =>
    await closeNotice(item, NOTIFY_FIRST_CLOSED_NOTES[reason]) && begin(item, 'withdrawing') ? 'released' : 'raced';

  const release: AiAutomationNotifyFirst['release'] = async (hold_run_id, reason) => {
    const item = store.notifyItem(hold_run_id);
    const settled: readonly AiAutomationNotifyState[] = ['asked', 'ended', 'went', 'stopped', 'withdrawn'];
    if (item === null || settled.includes(item.state)) return 'none';
    return releaseItem(item, reason);
  };

  const settleRelease: AiAutomationNotifyFirst['settleRelease'] = async (hold_run_id, withdrawn) => {
    if (withdrawn) {
      store.moveNotifyItem(hold_run_id, ['withdrawing'], 'withdrawn', null);
      return;
    }
    const item = store.notifyItem(hold_run_id);
    if (item !== null && store.moveNotifyItem(hold_run_id, ['withdrawing'], 'asking', now() + AGAIN_MS)) await finishAsk(item);
  };

  const askNow: AiAutomationNotifyFirst['askNow'] = async (hold_run_id) => {
    const item = store.notifyItem(hold_run_id);
    if (item === null || item.state !== 'waiting') return false;
    return await askInstead(item, NOTIFY_FIRST_CLOSED_NOTES.answered_in_chat)
      && store.notifyItem(hold_run_id)?.state === 'asked';
  };

  const handedOver: AiAutomationNotifyFirst['handedOver'] = async (case_id) => {
    let asked = 0;
    for (const item of store.waitingNotifyItems({ case_id })) {
      try {
        if (await askInstead(item, NOTIFY_FIRST_CLOSED_NOTES.ask(NOTIFY_FIRST_HANDED_OVER))) asked += 1;
      } catch (error) {
        // Moved to asking before it failed, the pass finishes it a minute on; else its time asks it then.
        log('ai automation notify first item did not ask on its case handed over', {
          hold_run_id: item.hold_run_id, error: error instanceof Error ? error.name : 'error',
        });
      }
    }
    return asked;
  };

  /** A notice a message carried whose clock never started (§4.1): it asks instead, its notice closed saying why should it
   *  be open. Asked whatever the close found: a notice never made, or closed by the restart that replayed its message,
   *  has nothing to close, and an answer that closed it first ran its handler first (the block's lock per ask), which
   *  moved it, so it is not waiting to be asked. */
  const askUncounted = async (item: AiAutomationNotifyItem, why: string): Promise<void> => {
    if (item.ask_id !== null) await block.cancelAsk(item.ask_id, { note: NOTIFY_FIRST_CLOSED_NOTES.ask(why) });
    if (begin(item, 'asking')) await finishAsk(item);
  };

  /** A waiting item: its notice sent, or its time come; one a message carried that never said it went asks instead. */
  const lookAtWaiting = (item: AiAutomationNotifyItem): Promise<void> => item.ask_id === null ? sendNotice(item)
    : item.due_at === null ? askUncounted(item, NOTIFY_FIRST_MESSAGE_WHY.unconfirmed) : timeCame(item);

  const forMessage: AiAutomationNotifyFirst['forMessage'] = async (timing, room, at) => {
    if (timing === 'short_wait' || !(room >= 1)) return { items: [], more: 0 };
    const found = store.messageNotifyItems(timing, Math.floor(room));
    const listed: Array<{ readonly item: AiAutomationNotifyItem; readonly checkpoint: Checkpoint }> = [];
    for (const item of found.items) {
      // A hold already gone, or one that cannot be read, is the pass's to settle: a message lists only what can still
      // go, and keeps nothing.
      const checkpoint = await holds.checkpoint(item.checkpoint_id).catch(() => null);
      if (checkpoint !== null) listed.push({ item, checkpoint });
    }
    // One time for the message, to the minute, its longest wait after it: none goes before it, nor sooner than its own
    // wait after the message reached the owner.
    const wait_ms = Math.max(0, ...listed.map(({ item }) => item.wait_ms));
    const goes_at = Math.floor((at + wait_ms) / 60_000) * 60_000;
    // One whose words or notice cannot be read is left out, the rest listed; one with no words says "An action", as Today.
    const items: AiAutomationMessageItem[] = [];
    for (const { item, checkpoint } of listed) {
      // Step 2d — one the message would let go at or past the time it must have gone by is left out: the pass's next
      // look asks it instead.
      if (item.deadline_at !== null && goes_at >= item.deadline_at) continue;
      try {
        const ui_link_url = appLinkOf(item, checkpoint);
        items.push({
          hold_run_id: item.hold_run_id, dish_id: item.dish_id, case_id: item.case_id,
          what: holds.what(checkpoint).trim() || 'An action', goes_at,
          ask: {
            ask_id: mintAskId(), message: holds.notice(checkpoint, wait_ms),
            // Step 3d — the app's notice of it opens its case's Chat; every other channel's names it (D-336).
            ...(ui_link_url !== undefined ? { ui_link_url } : {}),
            options: [...AI_AUTOMATION_NOTIFY_FIRST_OPTIONS],
            handler: { kind: AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, payload: { hold_run_id: item.hold_run_id } },
          },
        });
      } catch (error) {
        log('ai automation notify first item not read for its message', {
          hold_run_id: item.hold_run_id, error: error instanceof Error ? error.name : 'error',
        });
      }
    }
    return { items, more: found.waiting - found.items.length };
  };

  const carry: AiAutomationNotifyFirst['carry'] = (items) => {
    const kept: AiAutomationMessageCarried[] = [];
    for (const item of items) {
      if (!store.carryNotifyItem(item.hold_run_id, item.ask.ask_id, now() + CARRY_MS)) {
        for (const one of kept) store.uncarryNotifyItem(one.hold_run_id, one.ask.ask_id, now() + MESSAGE_AGAIN_MS);
        return false;
      }
      kept.push(item);
    }
    return true;
  };

  const carried: AiAutomationNotifyFirst['carried'] = async (items, outcome) => {
    for (const item of items) {
      try {
        if (outcome.kind === 'not_sent') {
          // Nothing of it went: its notice, should one have been made, is closed, and the next message carries it.
          await block.cancelAsk(item.ask.ask_id);
          store.uncarryNotifyItem(item.hold_run_id, item.ask.ask_id, now() + MESSAGE_AGAIN_MS);
          continue;
        }
        const stored = store.notifyItem(item.hold_run_id);
        // Moved since it went (its Stop, a withdrawal): that has it.
        if (stored === null || stored.state !== 'waiting' || stored.ask_id !== item.ask.ask_id || stored.due_at !== null) {
          continue;
        }
        if (outcome.kind === 'not_reached') {
          await askUncounted(stored, NOTIFY_FIRST_MESSAGE_WHY.app_only);
          continue;
        }
        // Never before the time the message gave, nor its wait after the message reached the owner.
        const due_at = Math.max(item.goes_at, outcome.at + stored.wait_ms);
        // Step 2d — reaching the owner so late that it would go past the time it must have gone by, it asks instead.
        if (stored.deadline_at !== null && due_at >= stored.deadline_at) await askUncounted(stored, NOTIFY_FIRST_DEADLINE);
        else store.notifyItemOut(item.hold_run_id, item.ask.ask_id, due_at);
      } catch (error) {
        // What it did not finish, its time does: the pass asks it instead once its carry's time is up.
        log('ai automation notify first item not carried', {
          hold_run_id: item.hold_run_id, error: error instanceof Error ? error.name : 'error',
        });
      }
    }
  };

  const still: AiAutomationNotifyFirst['still'] = (items) => items.every((item) => {
    const stored = store.notifyItem(item.hold_run_id);
    return stored !== null && stored.state === 'waiting' && stored.ask_id === null;
  });

  const pass: AiAutomationNotifyFirst['pass'] = async () => {
    for (const item of store.notifyItemsAt(now(), PER_PASS)) {
      try {
        if (item.state === 'waiting') await lookAtWaiting(item);
        else if (item.state === 'going') await finishGo(item);
        else if (item.state === 'asking') await finishAsk(item);
        else if (item.state === 'stopping') await finishStop(item);
        // A withdrawal a restart cut short: done once its hold is gone; else its hold asks instead.
        else if (item.state === 'withdrawing') await settleRelease(item.hold_run_id, await holds.checkpoint(item.checkpoint_id) === null);
      } catch (error) {
        log('ai automation notify first item not done', {
          hold_run_id: item.hold_run_id, state: item.state, error: error instanceof Error ? error.name : 'error',
        });
      }
      // What left it where it was (a step that failed, a notice an answer closed first, its Stop still being finished)
      // is looked at again a minute on, never at once.
      const after = store.notifyItem(item.hold_run_id);
      if (after !== null && after.state === item.state && after.next_at !== null && after.next_at <= now()) {
        store.deferNotifyItem(item.hold_run_id, now() + AGAIN_MS);
      }
    }
  };

  return {
    keep,
    pass,
    nextAt: () => store.nextNotifyAt(),
    release,
    settleRelease,
    askNow,
    handedOver,
    register: () => {
      block.registerAskHandler(AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, (payload, given) => answer(payload, given.option));
    },
    forMessage,
    carry,
    carried,
    still,
  };
};
