/** D-337 — an answered approval continues the conversation, as it does over MCP.
 *
 *  The owner: "it should be exactly like mcp, approval result reach model, because it continues
 *  the context and work in progress. and triggers the next action". An AI app reads a held call's
 *  outcome through `recued_actionStatus` and carries on; until this, a call held in the owner's
 *  own chat settled outside any turn, and the model only heard its state on the owner's next
 *  message, never its result (D-259: a late result stays outside model recall).
 *
 *  So when a call held in one of the owner's own conversations settles (it ran, the owner refused
 *  it, it failed, or its approval expired), a `held_result` turn is queued in that conversation's
 *  own order (D-265). The turn's row is Recued's record of the answer ("Approved: Add a calendar
 *  event"), stored as `system`, never as the owner's words; the model opens holding the call and
 *  its outcome as if it had just returned (`ChatTurnInput.held_results`), and the result reaches it
 *  through the turn's wire seam like any tool result.
 *
 *  The owner, again: "all channels should behave the same, if I ask from telegram/email to execute
 *  a job requires running recipe, I should get back the same result". So the app's chat, a
 *  messenger chat and an email chat all carry on, for a held write, a held recipe run and a held
 *  pack operation alike. A messenger or email chat keeps no tool-call rows, so a run held there
 *  is watched when it is held (`watchHeldRunsIn`), and found again when it settles
 *  (`createWatchedRunSettlement`). Spec: D-337. */
import {
  isAiAutomationTurnSource,
  MAIL_CHAT_DOOR_VENDOR,
  truncateUtf8,
  type AiAutomationTurnSource,
  type ChatDispatchReason,
  type ChatPriorToolCall,
  type ExecutionSource,
  type RecuedServerSignature,
  type ToolTier,
} from '@recued/contracts';
import { createHash } from 'node:crypto';
import type { ChatBroadcastEmitter, ChatTurnAck, ChatTurnInput } from './chat-orchestrator.js';
import { isNonTerminalToolResult } from './chat-tool-call-context.js';
import type { ChatTurnQueue } from './chat-turn-queue.js';
import type { QueuedChatCommand } from './storage/chat-turn-queue-store.js';
import { HELD_WRITE_EXPIRED_MESSAGE, heldWriteExpiredText, heldWriteLink } from './chat-held-writes.js';
import { carriedHeldSource, conversationCarriesOn, isOwnMessengerSource } from './chat-carries-on.js';
import { mailChatFollowUpText, mailChatRunOutcome } from './mail-chat-door/follow-ups.js';
import type { PreflightRunSettled } from './preflight-resumer.js';
import { heldCallColleagueOf, heldCallUnstopped, type HeldCallColleague } from './held-call-colleague.js';
import { appChangeFailure } from './app-change-error.js';
import { AFTER_NO_ANSWER, AFTER_OWNER_NO, NO_ANSWER_ANOTHER_WAY, OWNER_NO_ANOTHER_WAY, OWNER_SAID_NO } from './owner-no-words.js';
import { projectRunResultForAgent } from './run-result-agent-projection.js';
import type { ChatStore } from './storage/chat-store.js';
import type { HeldResultTurnStore, HeldRunWatch, HeldRunWatchStore } from './storage/chat-held-result-store.js';

export const HELD_RESULT_QUEUE_FAMILY = 'held_result';

/** A result larger than this reaches the model cut, with a note saying so: the queue keeps it,
 *  encrypted, until its turn runs, and the queue refuses a command over 1 MB. */
export const HELD_RESULT_MAX_RESULT_BYTES = 128 * 1024;

/** Approvals answered together carry the conversation on once. A continuation about to run
 *  waits until none other has been queued behind it for this long, and folds those in: Approve
 *  pressed on three cards in a row is one answer, not three. */
export const HELD_RESULT_GATHER_QUIET_MS = 1_500;
/** However many keep coming, it waits no longer than this. */
export const HELD_RESULT_GATHER_MAX_MS = 6_000;

/** A continuation interrupted (the server stopped in it), or one no model answered, is taken up
 *  again only this long after it was queued: past it, the work it was part of has moved on. */
export const HELD_RESULT_RECOVERY_WINDOW_MS = 7 * 86_400_000;
/** A conversation's next turn carries at most this many calls no model was told of: as many as one card has lines (D-433). */
export const HELD_RESULT_CARRY_MAX = 10;
/** D-433 — a card's last line tells what became of at most this many before it: more than its cards have lines. */
const CARD_LINES_WAITING_MAX = 50;
/** The first line of the record when an interrupted continuation runs again. */
export const HELD_RESULT_RESUMED_LINE = 'Carried on after Recued restarted:';
/** D-337 slice M — a continuation no model answered is tried again on its own after each of these
 *  waits, counted from the try before, until a model answers it: a model back within them carries
 *  the work on with no message from anyone. A try whose model fails again before it acts is quiet
 *  (`held_retry`). Past the last, the conversation's next turn carries the calls (§7.10). Slice N:
 *  a wait is kept on its turn's record, and a server started again picks it up where it was. */
export const HELD_RESULT_RETRY_AFTER_MS: readonly number[] = [2 * 60_000, 15 * 60_000, 2 * 3_600_000];
/** The first line of the record when a continuation no model answered is tried again and answered.
 *  ⚠ Model-facing too (the turn's message) — see `chat-prompt-optimization-log.md`. */
export const HELD_RESULT_RETRIED_LINE = 'Carried on after the AI could not answer:';

const strings = (value: unknown): string[] => (Array.isArray(value)
  ? value.filter((line): line is string => typeof line === 'string' && line.length > 0)
  : []);
const heldCalls = (command: QueuedChatCommand): unknown[] => (Array.isArray(command.input.held_results)
  ? command.input.held_results
  : []);

export type HeldResultOutcome = 'ran' | 'refused' | 'failed' | 'expired';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** One settled call, as the conversation it was held in continues with it. */
export interface HeldResultContinuation {
  readonly session_id: string;
  /** The turn that made the call: the continuation joins its lineage (D-214). */
  readonly turn_id?: string;
  readonly run_id: string;
  readonly tool_name: string;
  readonly tier: ToolTier;
  /** What the model sent, when it is known (a held write's plan keeps it). */
  readonly args?: unknown;
  readonly outcome: HeldResultOutcome;
  /** What the call returned: the result the model reads when it ran, the failure when not. */
  readonly result?: unknown;
  /** When the model made the call, and when it settled. */
  readonly called_at: number;
  readonly settled_at: number;
  /** The conversation's source. A Telegram or an email chat's continuation runs as that
   *  conversation, so what it holds next is asked of it; absent ⇒ the owner's app chat. */
  readonly source?: ExecutionSource;
  /** The action in the owner's words ("Add a calendar event"). */
  readonly title?: string;
  /** D-410 ruling 22 — a colleague's answer, not the owner's, ended its wait (or the owner stopped waiting for it). */
  readonly colleague?: HeldCallColleague;
  /** D-410 slice 10 — no one's answer ended its wait: the owner was told it goes unless they stop it, nobody did, and it
   *  went when its time came (Notify first). */
  readonly unstopped?: true;
  /** D-433 — the card it was a line of (`hold.card`): the conversation goes on once every line of it is settled. */
  readonly card?: string;
}

export interface HeldResultContinuations {
  /** Queue the conversation's continuation for one settled call. `true` once it is queued, so
   *  the caller skips its fixed reply; `false` when it was not, and the reply stays. */
  continueWith(continuation: HeldResultContinuation): Promise<boolean>;
}

/** What became of a settled call, as its continuation tells it. A refusal and an expiry first:
 *  neither ran (an expiry settles as retention's `expiredHoldSettlement` words it, `expired:
 *  true`). Then the host's own word when it gave one, else the result's. */
export const heldResultOutcomeOf = (
  settled: Pick<PreflightRunSettled, 'result' | 'state'>,
): HeldResultOutcome => {
  const result = isRecord(settled.result) ? settled.result : {};
  if (result.denied === true) return 'refused';
  if (result.expired === true) return 'expired';
  const succeeded = settled.state !== undefined ? settled.state === 'succeeded' : result.success === true;
  return succeeded ? 'ran' : 'failed';
};

/** How a call that failed is told: an app that answered with an error (its words belong only to the result), a workflow
 *  that stopped, whose earlier changes may have gone through (D-428 § 5.3), or one call. */
const FAILED = { app: 'the app answered with an error', run: 'it did not finish', call: 'it did not go through' } as const;
const failedAs = (result: unknown): keyof typeof FAILED => appChangeFailure(result)?.app_error !== undefined ? 'app'
  : isRecord(result) && Array.isArray(result.steps) ? 'run' : 'call';

/** Recued's record of the answer, the continuation turn's row. D-410 ruling 22: a colleague's answer is theirs, named
 *  by the owner's check, and by their address when it came from one. */
export const heldResultRecord = (
  outcome: HeldResultOutcome, title: string | undefined, colleague?: HeldCallColleague,
  /** D-410 slice 10 — it went because nobody stopped it in its time: never "Approved". */
  unstopped = false,
  failed: keyof typeof FAILED = 'call',
): string => {
  const failure = FAILED[failed];
  if (unstopped && (outcome === 'ran' || outcome === 'failed')) {
    const what = title ?? 'the action that waited for its time';
    return outcome === 'ran'
      ? `Nobody stopped it, so it went when its time came: ${what}.`
      : `Nobody stopped it, but ${failure} when its time came: ${what}.`;
  }
  if (colleague !== undefined) {
    const what = title ?? `the action that waited for "${colleague.name}"`;
    const who = colleague.by ?? 'The colleague asked';
    switch (outcome) {
      case 'ran': return `${who} approved it ("${colleague.name}"): ${what}.`;
      case 'refused': return colleague.answer === 'withdrawn'
        ? `You stopped waiting for "${colleague.name}": ${what}.`
        : `${who} said no ("${colleague.name}"): ${what}.`;
      case 'failed': return colleague.answer === 'yes'
        ? `${who} approved it ("${colleague.name}"), but ${failure}: ${what}.`
        : `It did not go through: ${what}.`;
      case 'expired': return `No answer came in time for "${colleague.name}": ${what}.`;
    }
  }
  const what = title ?? 'the action that waited for your approval';
  switch (outcome) {
    case 'ran': return `Approved: ${what}.`;
    case 'refused': return `You said no: ${what}.`;
    case 'failed': return `Approved, but ${failure}: ${what}.`;
    case 'expired': return `No one answered in time: ${what}.`;
  }
};

/** Cut a result that would not fit, saying so, rather than dropping it. */
const boundedResult = (result: unknown): unknown => {
  let text: string;
  try {
    text = JSON.stringify(result) ?? 'null';
  } catch {
    return { note: 'The result could not be read.' };
  }
  if (Buffer.byteLength(text) <= HELD_RESULT_MAX_RESULT_BYTES) return result;
  return {
    truncated: true,
    note: `The result was ${String(Buffer.byteLength(text))} bytes; this is its start.`,
    start: truncateUtf8(text, HELD_RESULT_MAX_RESULT_BYTES / 2),
  };
};

/** What the call returned, in the form a call that returned in its own turn takes
 *  (`priorToolCallEntry`): a tool's result, a held pack operation's, or a held run's. */
const returned = (
  result: unknown,
): { readonly ok: true; readonly result: unknown } | { readonly ok: false; readonly reason: ChatDispatchReason; readonly detail?: string } => {
  const answer = appChangeFailure(result);
  if (answer !== undefined) return answer;
  if (isRecord(result) && typeof result.ok === 'boolean') {
    if (result.ok) return { ok: true, result: result.result };
    return {
      ok: false,
      reason: typeof result.reason === 'string' ? result.reason as ChatDispatchReason : 'execution_error',
      ...(typeof result.detail === 'string' ? { detail: result.detail } : {}),
    };
  }
  if (isRecord(result) && result.kind === 'completed' && 'result' in result) {
    return { ok: true, result: result.result };
  }
  if (isRecord(result) && typeof result.success === 'boolean') {
    const projected = projectRunResultForAgent(result as unknown as Parameters<typeof projectRunResultForAgent>[0]);
    return result.success
      ? { ok: true, result: projected }
      : { ok: false, reason: 'execution_error', detail: JSON.stringify(projected).slice(0, 2000) };
  }
  return { ok: true, result };
};

/** What the model reads for a held call the owner said no to, or never answered: it did not run, and how far that goes
 *  (`owner-no-words.ts`).
 *  ⚠ Model-facing strings — see `chat-prompt-optimization-log.md`. */
export const HELD_RESULT_REFUSED_DETAIL = `${OWNER_SAID_NO} ${AFTER_OWNER_NO}`;
export const HELD_RESULT_EXPIRED_DETAIL = `${HELD_WRITE_EXPIRED_MESSAGE} ${AFTER_NO_ANSWER}`;
/** The same for an AI automation's case: it is the owner's then, so there is no rest to go on with.
 *  ⚠ Model-facing strings. */
const caseDetail = (outcome: 'refused' | 'expired'): string => (outcome === 'refused'
  ? `${OWNER_SAID_NO} ${OWNER_NO_ANOTHER_WAY}` : `${HELD_WRITE_EXPIRED_MESSAGE} ${NO_ANSWER_ANOTHER_WAY}`);

/** D-410 ruling 22 — the same for a call a colleague's answer ended: whose it was, and that it did not run.
 *  ⚠ Model-facing strings — see `chat-prompt-optimization-log.md`. */
export const heldResultColleagueDetail = (colleague: HeldCallColleague, outcome: 'refused' | 'expired'): string => {
  if (outcome === 'expired') {
    return `No answer came in time for "${colleague.name}", the colleague's approval it needed, so it did not run. ${AFTER_NO_ANSWER}`;
  }
  return `${colleague.answer === 'withdrawn'
    ? `The owner stopped waiting for "${colleague.name}", the colleague's approval it needed, so it did not run.`
    : `The colleague asked for "${colleague.name}" said no to it, so it did not run.`} ${AFTER_OWNER_NO}`;
};

/** The settled call as the model reads it among the turn's opening tool calls. */
export const heldResultCall = (continuation: HeldResultContinuation): ChatPriorToolCall => {
  const call = {
    tool_name: continuation.tool_name,
    tier: continuation.tier,
    args: continuation.args,
    started_at: continuation.called_at,
    completed_at: continuation.settled_at,
  };
  const { outcome: ended } = continuation;
  if (ended === 'refused' || ended === 'expired') {
    return { ...call, status: 'error', reason: 'plan_cancelled', detail: continuation.colleague !== undefined
      ? heldResultColleagueDetail(continuation.colleague, ended)
      : isAiAutomationTurnSource(continuation.source) ? caseDetail(ended)
        : ended === 'refused' ? HELD_RESULT_REFUSED_DETAIL : HELD_RESULT_EXPIRED_DETAIL };
  }
  const outcome = returned(continuation.result);
  return outcome.ok
    ? { ...call, status: 'ok', result: boundedResult(outcome.result) }
    : {
        ...call,
        status: 'error',
        reason: outcome.reason,
        ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}),
      };
};

// Which conversations carry on is one rule, read by the held-call projections too.
export { isOwnMessengerSource } from './chat-carries-on.js';

/** Recued's own line for a settled call, as its fallback says it when no conversation carries on
 *  (the door's follow-up and D-329's reply). A continuation whose model does not answer gives the
 *  owner this instead: in a Telegram or an email chat, where Recued's record of the answer never
 *  goes, its failure would otherwise be all they heard. */
export const heldResultFallback = (continuation: HeldResultContinuation): string => {
  const answer = appChangeFailure(continuation.result);
  if (answer?.app_error !== undefined) {
    return `${heldResultRecord(continuation.outcome, continuation.title, continuation.colleague, continuation.unstopped, 'app')}\n${answer.app_error}`;
  }
  // It ran, though not for each item of its loop.
  const items = continuation.outcome === 'ran' ? mailChatRunOutcome({ result: continuation.result, state: 'succeeded' }).detail : undefined;
  if (items !== undefined) {
    return `${heldResultRecord('ran', continuation.title, continuation.colleague, continuation.unstopped)}\n${items}`;
  }
  // D-410 ruling 22 — a colleague's answer: its record, which says whose it was.
  const failed = failedAs(continuation.result);
  if (continuation.colleague !== undefined) return heldResultRecord(continuation.outcome, continuation.title, continuation.colleague, false, failed);
  // D-410 slice 10 — and nobody's: its record, which says it went unstopped.
  if (continuation.unstopped === true) {
    return heldResultRecord(continuation.outcome, continuation.title, undefined, true, failed);
  }
  switch (continuation.outcome) {
    case 'ran': return `${mailChatFollowUpText('succeeded', continuation.title)}${heldWriteLink(continuation)}`;
    case 'refused': return mailChatFollowUpText('denied', continuation.title);
    case 'expired': return heldWriteExpiredText(continuation.title);
    case 'failed': {
      const { detail } = mailChatRunOutcome({ result: continuation.result, state: 'failed' });
      return mailChatFollowUpText('failed', continuation.title, detail);
    }
  }
};

/** D-410 ruling 22 — how many of a queued continuation's calls a colleague's answer ended. */
const heldColleagueCount = (command: Pick<QueuedChatCommand, 'input'>): number => {
  const count = command.input.held_colleague;
  return typeof count === 'number' && Number.isInteger(count) && count > 0 ? count : 0;
};

/** D-410 slice 10 — how many of a queued continuation's calls went because nobody stopped them in their time. */
const heldUnstoppedCount = (command: Pick<QueuedChatCommand, 'input'>): number => {
  const count = command.input.held_unstopped;
  return typeof count === 'number' && Number.isInteger(count) && count > 0 ? count : 0;
};

export const createHeldResultContinuations = (deps: {
  readonly queue: Pick<ChatTurnQueue, 'submit' | 'register' | 'routing'>
    & Partial<Pick<ChatTurnQueue, 'lastAdmitted' | 'fold' | 'commandOf' | 'whenRecovered'>>;
  readonly runTurn: (input: ChatTurnInput) => Promise<ChatTurnAck>;
  /** D-410 slice 3 — the model an AI automation's dish chose, for its case's continuation (§15.1). Absent, or
   *  undefined for the source: the session's own routing. */
  readonly aiAutomationModelPref?: (source: AiAutomationTurnSource) => ChatTurnInput['model_pref'] | undefined;
  /** Each continuation's turn, recorded as it is admitted: the email door owes its answer, and
   *  writes no fixed follow-up for its run, through it. One folded into another is recorded so. */
  readonly turns?: Pick<HeldResultTurnStore, 'record'>
    & Partial<Pick<HeldResultTurnStore, 'fold' | 'answered' | 'acted' | 'interrupted' | 'refold' | 'unanswered' | 'untoldIn'
      | 'retryDue' | 'retriesDue' | 'severalRequests' | 'untold'>>;
  /** D-433 — is a line of this card still open (`cardIsOpen`)? Absent: none is, and each outcome is told as it comes. */
  readonly cardIsOpen?: (session_id: string, card: string) => Promise<boolean>;
  /** Tell a messenger or email chat Recued's own lines, outside any turn: an interrupted
   *  continuation that is not run again (`createHeldRunReply`). */
  readonly note?: (note: {
    readonly session_id: string; readonly turn_id: string; readonly content: string; readonly source: ExecutionSource;
  }) => Promise<void>;
  /** How long a continuation waits for others answered with it. */
  readonly gather?: { readonly quiet_ms: number; readonly max_ms: number };
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
  /** A continuation's turn has ended. The email door sends its answer then, as it does after its
   *  own turns: its idle look would take up to 15 s. */
  readonly afterTurn?: (ended: { readonly session_id: string; readonly source?: ExecutionSource }) => void;
  /** D-342 §72 — shows the bot typing in the session's messenger conversation, if it has one, until the returned
   *  function is called (`ChatMessengerBridge.typing`). */
  readonly typing?: (session_id: string) => () => void;
  /** Run this after `ms` (a try again, `HELD_RESULT_RETRY_AFTER_MS`). An unref'd timer by default:
   *  the wait is kept on the turn's record (`retryDue`), and a server started again schedules it
   *  anew (`retriesDue`). `run` never rejects. */
  readonly later?: (run: () => Promise<void>, ms: number) => void;
}): HeldResultContinuations => {
  const gather = deps.gather ?? { quiet_ms: HELD_RESULT_GATHER_QUIET_MS, max_ms: HELD_RESULT_GATHER_MAX_MS };
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref?.(); }));
  const now = deps.now ?? Date.now;
  const later = deps.later ?? ((run: () => Promise<void>, ms: number) => { setTimeout(() => { void run(); }, ms).unref?.(); });
  /** The continuations queued right behind this one, once a moment has passed with none new. */
  const gatherBehind = async (turn: string, assertActive: () => void): Promise<QueuedChatCommand[]> => {
    const queue = deps.queue;
    if (queue.lastAdmitted === undefined || queue.fold === undefined) return [];
    const deadline = now() + gather.max_ms;
    for (;;) {
      const last = queue.lastAdmitted(turn, HELD_RESULT_QUEUE_FAMILY);
      const wait = Math.min(last === undefined ? 0 : last + gather.quiet_ms - now(), deadline - now());
      if (wait <= 0) break;
      await sleep(wait);
      assertActive();
    }
    return queue.fold(turn, HELD_RESULT_QUEUE_FAMILY, (taken) => {
      deps.turns?.fold?.(taken, turn);
      return undefined;
    });
  };
  /** D-433 §6 — would this turn tell only of lines whose card still has another open? Then it says nothing yet. */
  const waitsForItsCard = async (group: readonly QueuedChatCommand[]): Promise<boolean> => {
    for (const { session_id, input: { held_card: card } } of group) {
      if (typeof card !== 'string' || !(await deps.cardIsOpen?.(session_id, card).catch(() => false) ?? false)) return false;
    }
    return true;
  };
  /** D-433 — what became of the lines that said nothing yet (`waitsForItsCard`), oldest first: this turn's to tell from here. */
  const takeWaiting = async (session_id: string, turn: string): Promise<QueuedChatCommand[]> => {
    const { turns, queue } = deps;
    if (turns?.untold === undefined || turns.unanswered === undefined || turns.refold === undefined || queue.commandOf === undefined) return [];
    const taken: QueuedChatCommand[] = [];
    for (const { turn_id } of [...turns.untold(session_id, now() - HELD_RESULT_RECOVERY_WINDOW_MS, CARD_LINES_WAITING_MAX)].reverse()) {
      if (typeof (await queue.commandOf(turn_id).catch(() => undefined))?.input.held_card !== 'string') continue;
      // None for one folded into another: it comes with that one.
      const group = turns.unanswered(turn_id);
      if (group === undefined || group.acted) continue;
      const commands = await Promise.all(group.turns.map((id) => queue.commandOf!(id).catch(() => undefined)));
      // ⛔ All of what the turn held, or none: `refold` counts all of it as told once this one is answered.
      if (commands.some((command) => command === undefined)) continue;
      turns.refold(turn_id, turn);
      taken.push(...commands as QueuedChatCommand[]);
    }
    return taken;
  };
  /** D-337 slice M — submit a try again of `turn`, holding the calls of `group` (each record's
   *  command), as a quiet turn (`held_retry`), its `attempt + 1`-th. Its record, and the calls now
   *  its own, in its admission. `resumed`: a run again of a try the server stopped in (slice N). */
  const submitTry = async (
    turn: string,
    group: { readonly session_id: string; readonly run_id: string; readonly turns: readonly string[] },
    attempt: number,
    resumed = false,
  ): Promise<void> => {
    const turns = deps.turns;
    const queue = deps.queue;
    if (turns?.refold === undefined || queue.commandOf === undefined) return;
    const commands: QueuedChatCommand[] = [];
    for (const turn_id of group.turns) {
      const command = await queue.commandOf(turn_id).catch(() => undefined);
      if (command !== undefined && heldCalls(command).length > 0) commands.push(command);
    }
    if (commands.length === 0) return;
    const first = commands[0]!;
    const source = first.input.held_source;
    const origin = first.input.continuation_of_turn_id;
    await queue.submit({
      family: HELD_RESULT_QUEUE_FAMILY,
      session_id: group.session_id,
      message: [HELD_RESULT_RETRIED_LINE, ...commands.map((command) => command.message)].join('\n'),
      input: {
        held_results: commands.flatMap(heldCalls),
        // No lines of Recued's own: the owner had each call's the first time.
        held_retry: true,
        held_retry_attempt: attempt + 1,
        ...(resumed ? { held_retry_resumed: true } : {}),
        ...(typeof origin === 'string' && origin.length > 0 ? { continuation_of_turn_id: origin } : {}),
        ...(carriedHeldSource(source) !== undefined ? { held_source: carriedHeldSource(source) } : {}),
      },
      comparison: { retry_of: turn },
    }, `held-result-retry:${turn}`, undefined, (turn_id) => {
      // ⛔ In the admission transaction: its record, and the calls it tries again now its own.
      turns.record({
        turn_id,
        session_id: group.session_id,
        run_id: group.run_id,
        ...(typeof origin === 'string' && origin.length > 0 ? { origin_turn_id: origin } : {}),
        retry_of: turn,
      });
      turns.refold!(turn, turn_id);
      return undefined;
    });
  };
  /** D-337 slice M — try a continuation no model answered again, holding every call it carried
   *  that is still untold, as a quiet turn (`held_retry`): its record is written only once its
   *  model answers or acts. Not when every call was told since (the conversation's next turn
   *  carried them), and not when it had begun acting: a step it took may have run. */
  const retryUnanswered = async (turn: string, attempt: number): Promise<void> => {
    const turns = deps.turns;
    if (turns?.unanswered === undefined) return;
    try {
      const group = turns.unanswered(turn);
      if (group === undefined || group.acted) return;
      await submitTry(turn, group, attempt);
    } catch (error) {
      console.warn(`[chat] the continuation ${turn} was not tried again`, error);
    }
  };
  /** D-337 slice N — the tries waiting in this process, by the turn each tries again: one wait a
   *  turn, however often the server's recovery looks (`restoreRetries`). */
  const waiting = new Set<string>();
  const schedule = (turn: string, attempt: number, ms: number): void => {
    if (waiting.has(turn)) return;
    waiting.add(turn);
    later(async () => {
      waiting.delete(turn);
      await retryUnanswered(turn, attempt);
    }, Math.max(0, ms));
  };
  /** After the wait for this try, if there is one left. Slice N: kept on the turn's record too. */
  const retryLater = (turn: string, attempt: number): void => {
    const wait = HELD_RESULT_RETRY_AFTER_MS[attempt];
    if (wait === undefined || deps.turns?.unanswered === undefined) return;
    try { deps.turns.retryDue?.(turn, attempt, now() + wait); } catch (error) {
      console.warn(`[chat] the wait to try continuation ${turn} again was not kept`, error);
    }
    schedule(turn, attempt, wait);
  };
  /** D-337 slice N — the tries that were waiting when the server stopped: each waits what is left
   *  of its wait, or runs at once when that is over. */
  const restoreRetries = (): void => {
    const turns = deps.turns;
    if (turns?.retriesDue === undefined || turns.unanswered === undefined) return;
    try {
      for (const due of turns.retriesDue(now() - HELD_RESULT_RECOVERY_WINDOW_MS)) {
        schedule(due.turn_id, due.attempt, due.due_at - now());
      }
    } catch (error) {
      console.warn('[chat] the tries waiting were not picked up', error);
    }
  };

  /** The clock of the message a continuation goes on from, through the continuations between them. On the server's
   *  instead, the answer read the owner's 13:00 as 22:00, and a time in its next step meant another hour. */
  const clockOf = async (origin: unknown): Promise<string | undefined> => {
    for (let at = origin, left = 20; typeof at === 'string' && left > 0; left -= 1) {
      const input: QueuedChatCommand['input'] | undefined = (await deps.queue.commandOf?.(at).catch(() => undefined))?.input;
      if (typeof input?.time_zone === 'string') return input.time_zone;
      at = input?.continuation_of_turn_id;
    }
    return undefined;
  };

  deps.queue.register(HELD_RESULT_QUEUE_FAMILY, async (command, turn, assertActive, complete) => {
    const own = command.input.held_results;
    if (!Array.isArray(own) || own.length === 0) throw new Error('A held result turn has no result.');
    // D-337 slice M — a try again whose calls were told meanwhile (the conversation's next turn
    // carried them while it waited in the queue) has nothing left to say.
    const retrying = command.input.held_retry === true;
    if (retrying && deps.turns?.untoldIn?.(turn) === false) return { turn_id: turn };
    const attempt = typeof command.input.held_retry_attempt === 'number' ? command.input.held_retry_attempt : 0;
    // A try again gathers none behind it: a continuation's first answer is never quiet.
    const group = [command, ...(retrying ? [] : await gatherBehind(turn, assertActive))];
    if (!retrying && await waitsForItsCard(group)) return { turn_id: turn };
    const telling = [...(retrying ? [] : await takeWaiting(command.session_id, turn)), ...group];
    const held = telling.flatMap(heldCalls);
    const fallbacks = telling.flatMap((next) => (Array.isArray(next.input.held_fallbacks)
      ? next.input.held_fallbacks.filter((line): line is string => typeof line === 'string' && line.length > 0)
      : []));
    const origin = command.input.continuation_of_turn_id;
    const source = command.input.held_source;
    const automationModel = isAiAutomationTurnSource(source) ? deps.aiAutomationModelPref?.(source) : undefined;
    const time_zone = await clockOf(origin);
    const colleagueAnswers = telling.reduce((sum, next) => sum + heldColleagueCount(next), 0);
    const unstoppedAnswers = telling.reduce((sum, next) => sum + heldUnstoppedCount(next), 0);
    let several: boolean;
    try { several = deps.turns?.severalRequests?.(turn) === true; } catch { several = true; }
    let answered = false;
    // D-342 §72 — the owner approved in a messenger and waits there: "typing…" until the answer is saved. Live, the
    //   race evening's turn after the yes answered 22 to 26 s on with nothing shown.
    const stopTyping = deps.typing?.(command.session_id) ?? ((): void => undefined);
    try {
      const ack = await deps.runTurn({
        session_id: command.session_id,
        // Recued's record of each answer, one a line.
        message: telling.map((next) => next.message).join('\n'),
        picker_state: { current: 'self' },
        model_routing_snapshot: deps.queue.routing(command.session_id),
        // D-410 slice 3 — an AI automation's case goes on with the model its dish chose (§15.1, ruling 14).
        ...(automationModel !== undefined ? { model_pref: automationModel } : {}),
        ...(time_zone !== undefined ? { time_zone } : {}),
        held_results: held as ChatPriorToolCall[],
        ...(colleagueAnswers > 0 ? { held_colleague_answers: colleagueAnswers } : {}),
        ...(unstoppedAnswers > 0 ? { held_unstopped_answers: unstoppedAnswers } : {}),
        ...(several ? { held_several_requests: true as const } : {}),
        ...(fallbacks.length > 0 ? { held_fallback: fallbacks.join('\n') } : {}),
        ...(retrying ? { held_retry: true as const } : {}),
        // Its next step may run from here: interrupted after this, it is not run again.
        held_acted: () => {
          try { deps.turns?.acted?.(turn); } catch (error) {
            console.warn(`[chat] continuation ${turn} acting was not recorded`, error);
          }
        },
        ...(carriedHeldSource(source) !== undefined ? { held_source: carriedHeldSource(source) } : {}),
        ...(typeof origin === 'string' && origin.length > 0 ? { continuation_of_turn_id: origin } : {}),
        queue_turn_id: turn,
        assert_active: assertActive,
        complete_turn: deps.typing === undefined ? complete : () => { stopTyping(); complete(); },
      });
      // Told: the chat's next turns need not list these calls again (`chat-waited-calls-context.ts`).
      if (ack.answered === true) {
        answered = true;
        try { deps.turns?.answered?.(turn); } catch (error) {
          console.warn(`[chat] the answer of continuation ${turn} was not recorded`, error);
        }
      }
      return ack;
    } finally {
      stopTyping();
      try {
        deps.afterTurn?.({ session_id: command.session_id, ...(isOwnMessengerSource(source) ? { source } : {}) });
      } catch { /* the door's idle look still sends it */ }
      // D-337 slice M — no model answered it: tried again on its own, after a wait.
      if (!answered) retryLater(turn, attempt);
    }
  });

  /** D-337 §7.9 — the continuations the server stopped in. One that had not begun acting runs
   *  again, once, holding every call it carried (its answer was never given: `interrupted` takes
   *  only those). One that had begun, or was already a run again, is not: a step it took may have
   *  run, and a second run could take it twice. A messenger or email chat, where Recued's record
   *  never goes, is told what became of each call instead; the conversation's next turn carries
   *  them to the model (`createCarriedHeldResults`). */
  let recovering = false;
  const recoverInterrupted = async (): Promise<void> => {
    const turns = deps.turns;
    const queue = deps.queue;
    if (recovering || turns?.interrupted === undefined || turns.refold === undefined || queue.commandOf === undefined) return;
    recovering = true;
    try {
      for (const group of turns.interrupted(now() - HELD_RESULT_RECOVERY_WINDOW_MS)) {
        const commands: QueuedChatCommand[] = [];
        for (const turn_id of group.turns) {
          const command = await queue.commandOf(turn_id).catch(() => undefined);
          if (command !== undefined && heldCalls(command).length > 0) commands.push(command);
        }
        if (commands.length === 0) continue;
        const first = commands[0]!;
        const source = first.input.held_source;
        const fallbacks = commands.flatMap((command) => strings(command.input.held_fallbacks));
        if (group.acted || group.retried) {
          // D-337 slice N — a quiet try the server stopped in before it acted runs again once, as
          // that try: the owner had each call's outcome the first time, so nothing is told. One
          // that was itself such a run again is left to the conversation's next turn.
          const own = group.acted ? undefined : await queue.commandOf(group.turn_id).catch(() => undefined);
          if (own?.input.held_retry === true) {
            if (own.input.held_retry_resumed !== true) {
              const attempt = typeof own.input.held_retry_attempt === 'number' ? own.input.held_retry_attempt : 1;
              await submitTry(group.turn_id, group, attempt - 1, true).catch((error: unknown) => {
                console.warn(`[chat] the stopped try ${group.turn_id} was not run again`, error);
              });
            }
            continue;
          }
          if (isOwnMessengerSource(source) && fallbacks.length > 0) {
            await deps.note?.({ session_id: group.session_id, turn_id: group.turn_id, content: fallbacks.join('\n'), source })
              .catch(() => { /* told already: one note a continuation */ });
          }
          continue;
        }
        const origin = first.input.continuation_of_turn_id;
        await queue.submit({
          family: HELD_RESULT_QUEUE_FAMILY,
          session_id: group.session_id,
          message: [HELD_RESULT_RESUMED_LINE, ...commands.map((command) => command.message)].join('\n'),
          input: {
            held_results: commands.flatMap(heldCalls),
            held_fallbacks: fallbacks,
            ...(commands.some((command) => heldColleagueCount(command) > 0)
              ? { held_colleague: commands.reduce((sum, command) => sum + heldColleagueCount(command), 0) } : {}),
            ...(commands.some((command) => heldUnstoppedCount(command) > 0)
              ? { held_unstopped: commands.reduce((sum, command) => sum + heldUnstoppedCount(command), 0) } : {}),
            ...(typeof origin === 'string' && origin.length > 0 ? { continuation_of_turn_id: origin } : {}),
            ...(carriedHeldSource(source) !== undefined ? { held_source: carriedHeldSource(source) } : {}),
          },
          comparison: { retry_of: group.turn_id },
        }, `held-result-retry:${group.turn_id}`, undefined, (turn_id) => {
          // ⛔ In the admission transaction: its record, and the interrupted one's calls now its own.
          turns.record({
            turn_id,
            session_id: group.session_id,
            run_id: group.run_id,
            ...(typeof origin === 'string' && origin.length > 0 ? { origin_turn_id: origin } : {}),
            retry_of: group.turn_id,
          });
          turns.refold!(group.turn_id, turn_id);
          return undefined;
        }).catch((error: unknown) => {
          console.warn(`[chat] the interrupted continuation ${group.turn_id} was not run again`, error);
        });
      }
    } catch (error) {
      console.warn('[chat] interrupted continuations were not looked at', error);
    } finally {
      recovering = false;
    }
  };
  deps.queue.whenRecovered?.(() => {
    restoreRetries();
    void recoverInterrupted();
  });

  return {
    async continueWith(continuation) {
      // The owner's own conversations only: the app's chat (a scheduled one too), a messenger chat
      // or an email chat.
      const source = continuation.source;
      if (source !== undefined && !conversationCarriesOn(source)) return false;
      const notice = appChangeFailure(continuation.result)?.app_error;
      try {
        await deps.queue.submit({
          family: HELD_RESULT_QUEUE_FAMILY,
          session_id: continuation.session_id,
          message: heldResultRecord(continuation.outcome, continuation.title, continuation.colleague,
            continuation.unstopped === true, failedAs(continuation.result)),
          input: {
            // Kept with its own call through folding and restart. The turn takes it off before model use.
            held_results: [{ ...heldResultCall(continuation), ...(notice !== undefined ? { app_error: notice } : {}) }],
            // D-410 ruling 22 — how many of its calls a colleague's answer ended, for the turn's note.
            ...(continuation.colleague !== undefined ? { held_colleague: 1 } : {}),
            // D-410 slice 10 — and how many went because nobody stopped them.
            ...(continuation.unstopped === true && continuation.colleague === undefined ? { held_unstopped: 1 } : {}),
            // What the owner is told if the continuation's model does not answer.
            held_fallbacks: [heldResultFallback(continuation)],
            // D-433 — its card: it says nothing while another line of that waits (`waitsForItsCard`).
            ...(continuation.card !== undefined ? { held_card: continuation.card } : {}),
            ...(continuation.turn_id !== undefined ? { continuation_of_turn_id: continuation.turn_id } : {}),
            ...(carriedHeldSource(continuation.source) !== undefined ? { held_source: carriedHeldSource(continuation.source) } : {}),
          },
          // One continuation per settled call: a settlement told twice is one turn.
          comparison: { run_id: continuation.run_id },
        }, `held-result:${continuation.run_id}`, undefined, (turn_id) => {
          // ⛔ In the admission transaction: a turn admitted is a turn recorded, or neither.
          deps.turns?.record({
            turn_id,
            session_id: continuation.session_id,
            run_id: continuation.run_id,
            ...(continuation.turn_id !== undefined ? { origin_turn_id: continuation.turn_id } : {}),
          });
          return undefined;
        });
        return true;
      } catch (error) {
        console.warn(`[chat] continuing after run ${continuation.run_id} was not queued; its reply stands`, error);
        return false;
      }
    },
  };
};

/** What a conversation's next turn opens holding: the calls whose continuation no model answered
 *  (D-337 §7.10). */
export interface CarriedHeldResults {
  readonly calls: readonly ChatPriorToolCall[];
  readonly run_ids: ReadonlySet<string>;
  /** D-433 — lines of a card are among them: answered while another of it waited, not left by a model that could not answer. */
  readonly of_a_card: boolean;
  /** The model answered the turn that carried them: they are told. */
  told(): void;
}

/** D-337 §7.10 — a continuation its model did not answer (it failed, or was interrupted and not run
 *  again) left its calls untold. The conversation's next turn, whoever starts it, carries them in
 *  front of the model, as if they had just returned, so the work they were part of goes on there.
 *  The newest `HELD_RESULT_CARRY_MAX`, from the last `HELD_RESULT_RECOVERY_WINDOW_MS`. */
export const createCarriedHeldResults = (deps: {
  readonly turns: Pick<HeldResultTurnStore, 'untold' | 'told'>;
  readonly queue: Pick<ChatTurnQueue, 'commandOf'>;
  readonly now?: () => number;
}) => async (session_id: string): Promise<CarriedHeldResults | undefined> => {
  const now = deps.now ?? Date.now;
  const rows = deps.turns.untold(session_id, now() - HELD_RESULT_RECOVERY_WINDOW_MS, HELD_RESULT_CARRY_MAX);
  const calls: ChatPriorToolCall[] = [];
  const run_ids = new Set<string>();
  const own: string[] = [];
  let of_a_card = false;
  // Oldest first, as they settled.
  for (const row of [...rows].reverse()) {
    const command = await deps.queue.commandOf(row.turn_id).catch(() => undefined);
    const held = command === undefined ? [] : heldCalls(command);
    if (held.length === 0) continue;
    calls.push(...(held as ChatPriorToolCall[]));
    if (typeof command?.input.held_card === 'string') of_a_card = true;
    run_ids.add(row.run_id);
    own.push(row.turn_id);
  }
  if (calls.length === 0) return undefined;
  return {
    calls,
    run_ids,
    of_a_card,
    told: () => {
      try { deps.turns.told(own); } catch (error) {
        console.warn(`[chat] calls carried in ${session_id} were not recorded as told`, error);
      }
    },
  };
};

/** Watch the runs held in the owner's own messenger and email chats (D-337): the orchestrator
 *  tells each held run where it was held, and only those conversations' are kept. The app's chat
 *  keeps its tool-call rows instead (`chat-run-settled-sink.ts`). */
export const watchHeldRunsIn = (store: Pick<HeldRunWatchStore, 'watch'>) => ({
  watch(watch: HeldRunWatch & { readonly source: ExecutionSource }): void {
    if (!isOwnMessengerSource(watch.source)) return;
    store.watch({
      run_id: watch.run_id,
      session_id: watch.session_id,
      turn_id: watch.turn_id,
      tool_name: watch.tool_name,
      called_at: watch.called_at,
    });
  },
});

/** A messenger chat's fixed reply when its conversation could not carry on: Recued's line, as a
 *  held write's is (`chat-held-writes.ts`), written in the turn that made the call so the chat's
 *  delivery sends it. One per run. */
export const createHeldRunReply = (deps: {
  readonly chatStore: Pick<ChatStore, 'appendMessage'>;
  readonly signature: RecuedServerSignature;
  readonly broadcast: ChatBroadcastEmitter;
  readonly now?: () => number;
}) => async (watch: HeldRunWatch, content: string, source: ExecutionSource): Promise<void> => {
  const written = await deps.chatStore.appendMessage({
    id: `held-run-reply:${createHash('sha256').update(watch.run_id).digest('hex').slice(0, 32)}`,
    session_id: watch.session_id,
    role: 'assistant',
    content,
    target_server: 'self',
    picker_at_send: { display_name: 'self', signature: deps.signature },
    model_used: { provider: 'recued', model_id: 'approval-follow-up' },
    execution_source: source,
    turn_id: watch.turn_id,
    ts: (deps.now ?? Date.now)(),
  });
  try {
    deps.broadcast.emit({ kind: 'chat.message_complete', session_id: watch.session_id, turn_id: watch.turn_id, final: written });
  } catch { /* observability only */ }
};

/** D-337 — a run held in the owner's messenger or email chat settles: that conversation carries
 *  on from it, as the app's chat does from a held call's row (`chat-run-settled-sink.ts`). `true`
 *  when it was a run watched there, so nothing else settles it.
 *
 *  When no continuation is queued, a messenger chat hears Recued's fixed line, as for a held
 *  write; an email chat's fixed follow-up is the email door's own (`follow-ups.ts`), so none is
 *  written here. */
export const createWatchedRunSettlement = (deps: {
  readonly watches: Pick<HeldRunWatchStore, 'get' | 'done'>;
  readonly continueWith: HeldResultContinuations['continueWith'];
  /** The run's recipe, as the owner knows it (`recipeToolTitle`). */
  readonly toolTitle?: (tool_name: string) => string | undefined;
  readonly reply?: (watch: HeldRunWatch, content: string, source: ExecutionSource) => Promise<void>;
}) => async (settled: PreflightRunSettled): Promise<boolean> => {
  // Held again (a second approval): it has not settled.
  if (isNonTerminalToolResult(settled.result)) return false;
  const source = settled.execution_source;
  if (!isOwnMessengerSource(source)) return false;
  let watch: HeldRunWatch | undefined;
  try {
    watch = deps.watches.get(settled.run_id);
  } catch (error) {
    console.warn(`[chat] the watch for run ${settled.run_id} could not be read`, error);
    return false;
  }
  if (watch === undefined) return false;
  const titleOf = (tool_name: string): string | undefined => {
    try { return deps.toolTitle?.(tool_name); } catch { return undefined; }
  };
  const title = titleOf(settled.tool_name) ?? titleOf(watch.tool_name);
  const outcome = heldResultOutcomeOf(settled);
  const colleague = heldCallColleagueOf(settled.result);
  const notice = appChangeFailure(settled.result)?.app_error;
  const unstopped = notice !== undefined && heldCallUnstopped(settled.result);
  const continuation: HeldResultContinuation = {
    source,
    session_id: watch.session_id,
    turn_id: watch.turn_id,
    run_id: settled.run_id,
    tool_name: watch.tool_name,
    tier: 2,
    outcome,
    ...(outcome === 'ran' || outcome === 'failed' ? { result: settled.result } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(colleague !== undefined ? { colleague } : {}),
    ...(unstopped ? { unstopped: true } : {}),
    called_at: watch.called_at,
    settled_at: settled.ts,
  };
  const continued = await deps.continueWith(continuation).catch(() => false);
  if (!continued && source.vendor !== MAIL_CHAT_DOOR_VENDOR && deps.reply !== undefined) {
    const { outcome: told, detail } = mailChatRunOutcome(settled);
    try {
      await deps.reply(watch, notice !== undefined || colleague !== undefined
        ? heldResultFallback(continuation) : mailChatFollowUpText(told, title, detail), source);
    } catch (error) {
      console.warn(`[chat] the reply for run ${settled.run_id} was not written`, error);
    }
  }
  try { deps.watches.done(settled.run_id); } catch { /* pruned with its age */ }
  return true;
};
