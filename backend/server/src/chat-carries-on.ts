/** D-337 — which conversations carry on once a call held in them is answered, and what a call held
 *  there tells the model about it.
 *
 *  The owner's own conversations carry on (D-337 §3.1): the app's chat, a scheduled
 *  conversation (ruling 3), and a messenger or email chat of the owner's own (ruling 2). A chat
 *  under a contract does not: a resume cannot re-read its authority (D-329 §6.B), and it keeps its
 *  fixed reply. A leaf, so the held-call projections and the continuations read one rule.
 *
 *  Slice K: in such a conversation, while a call of a turn waits for the owner's answer, a further
 *  call of that turn that would ask them is not asked (`askAfterWaiting`): the model makes it once
 *  the conversation carries on with the first call's outcome. */
import { isAiAutomationTurnSource, type AiAutomationTurnSource, type ExecutionSource } from '@recued/contracts';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The owner's own messenger or email conversation: the only other source a continuation runs
 *  as. A conversation under a contract never continues (D-329: a resume cannot re-read its
 *  authority). An email chat is one (`vendor: 'email'`, the D-318 door): its continuation's
 *  answer is emailed as a reply to the request that made the call (`mail_chat_held_result_answer_owed`). */
export const isOwnMessengerSource = (
  source: unknown,
): source is Extract<ExecutionSource, { channel: 'messenger'; actor: 'user_self' }> =>
  isRecord(source) && source.channel === 'messenger' && source.actor === 'user_self'
  && typeof source.vendor === 'string' && source.vendor.length > 0
  && typeof source.from === 'string' && source.from.length > 0
  && !('contract_id' in source);

export const isOwnAppChatSource = (source: ExecutionSource): boolean =>
  source.channel === 'chat' && source.actor === 'user_self' && source.contract_id === undefined;

/** A scheduled conversation: the owner's own chat, whose prompt the schedule sends (the owner:
 *  "just a normal chat where the user prompt injected on schedule, so there is no separate
 *  treatment"). It carries on as that chat does, as the owner's app chat. Never under a contract
 *  (`prompt_schedule` excludes `contract_id`); a scheduled RECIPE is no conversation. */
export const isOwnScheduledConversationSource = (source: ExecutionSource): boolean =>
  source.channel === 'schedule' && source.prompt_schedule !== undefined
  && typeof source.chat_session_id === 'string' && source.chat_session_id.length > 0;

/** Does a call held in this conversation carry it on once answered? Only a conversation that is
 *  named: an AI app over MCP, or a caller that names none, hears the outcome its own way. */
export const conversationCarriesOn = (source: unknown): boolean => {
  if (!isRecord(source)) return false;
  const s = source as unknown as ExecutionSource;
  return isOwnAppChatSource(s) || isOwnScheduledConversationSource(s) || isOwnMessengerSource(s)
    // D-410 slice 3 — an AI automation's case carries on after an ask, as the automation's (§15.1).
    || isAiAutomationTurnSource(s);
};

/** The source a continuation runs as (`held_source`): the owner's own messenger or email conversation's, or an AI
 *  automation's turn, which stays the automation's after an ask (D-410 §15.1). Anything else goes on as the app's
 *  chat. */
export const carriedHeldSource = (
  source: unknown,
): Extract<ExecutionSource, { channel: 'messenger'; actor: 'user_self' }> | AiAutomationTurnSource | undefined =>
  isOwnMessengerSource(source) || isAiAutomationTurnSource(source) ? source : undefined;

/** What a held run or a held pack action, in a conversation that carries on, tells the model
 *  comes after it (`after_approval`). ⛔ Without it the model was left to guess what came next: a
 *  request ending "tell me what Recued reported" had that promised back in 1 of 3 first answers
 *  (live, 2026-11-01); with it, 3 of 3.
 *  ⛔ A step the user asked for after this one waits too, EVEN ONE THAT WOULD ITSELF ASK: asked to
 *  remove an event and, once it was gone, add another, the model proposed the add at once in 2 of
 *  3 first answers under "do not take a step that needs its result" ("Both actions are queued for
 *  your approval"), the add's own approval then free to run it first or after a no. With these
 *  words, in 1 of 6 (live, 2026-11-01).
 *  `HELD_FOR_APPROVAL_MESSAGE` is shared with MCP and byte-pinned, so this rides beside it.
 *  ⚠ Model-facing string — see `chat-prompt-optimization-log.md`. */
export const HELD_CARRIES_ON_MESSAGE =
  'Once the user answers this approval, this conversation carries on by itself: you will get this '
  + 'call and its outcome then, as if it had just returned, and can take the next step it needs. '
  + 'Until then, do not take a step that should only happen after this one, or that needs its '
  + 'result, even one that would wait for approval too: it could then run first, or run although '
  + 'this one was declined. Do not ask the user to tell you when it is done.';

/** D-410 ruling 22 — the same for a call held for a colleague's yes: the conversation carries on once they answer, or
 *  the wait for them ends, and nothing that should follow it runs before.
 *  ⚠ Model-facing string — see `chat-prompt-optimization-log.md`. */
export const HELD_FOR_COLLEAGUE_CARRIES_ON_MESSAGE =
  'Once the colleague answers, or the wait for them ends, this conversation carries on by itself: you will get this '
  + 'call and its outcome then, as if it had just returned, and can take the next step it needs. Until then, do not '
  + 'take a step that should only happen after this one, or that needs its result, even one that would wait for '
  + 'approval too: it could then run first, or run although this one was declined. Do not ask the user to tell you '
  + 'when it is done.';

/** The turn's calls that wait for the owner's answer, in `turn_state` (one turn's process-local
 *  scratch: never stored, never sent): the tool, and the held run when there is one. */
const WAITING_IN_TURN = 'd337.waiting_in_turn';

/** D-177 §N.15.9 — a round's kept holds, in `turn_state` (`chat-gather.ts`, which reads and writes
 *  it): named here so the rule below reads them without the two modules importing each other. */
export const ROUND_GATHER_STATE = 'd177.round_gather';

/** D-433 — the turn's card, in `turn_state` (`chat-gather.ts` reads and writes it): the changes kept for the one approval
 *  that goes out when the reply is finished. Named here as the round's is. */
export const CHAT_CARD_STATE = 'd433.card';

/** The holds kept for an approval that is not out yet: the round's (D-177 §N.15.9), and the card's (D-433). */
const keptIn = (turn_state: Map<string, unknown> | undefined): ReadonlyArray<{ readonly tool_name?: unknown; readonly args?: unknown }> =>
  [ROUND_GATHER_STATE, CHAT_CARD_STATE].flatMap((key) =>
    (turn_state?.get(key) as { members?: ReadonlyArray<{ tool_name?: unknown; args?: unknown }> } | undefined)?.members ?? []);

interface WaitingCall {
  readonly tool: string;
  readonly run?: string;
  /** 2026-12-12 (D-342 §67) — a write put to the owner: its arguments, so a further call's own
   *  check can be told apart from what this one would change (`checkableWhileWaiting`). None for a held
   *  run or pack action, which may change anything. */
  readonly args?: unknown;
}

const waitingIn = (turn_state: Map<string, unknown> | undefined): readonly WaitingCall[] => {
  const waiting = turn_state?.get(WAITING_IN_TURN);
  return Array.isArray(waiting) ? waiting as WaitingCall[] : [];
};

/** A call of this turn now waits for the owner's answer: a held run or pack action, or a write
 *  put to them. Once per held run: a recipe's hold is seen by its handler and by the turn, and was
 *  noted twice, so an answer given in its round left one note and kept holding back later calls
 *  with nothing to bring them back (found 2026-11-10). */
export const noteWaitingInTurn = (
  turn_state: Map<string, unknown> | undefined,
  tool_name: string,
  run_id?: string,
  args?: unknown,
): void => {
  if (turn_state === undefined) return;
  const waiting = waitingIn(turn_state);
  if (run_id !== undefined && waiting.some((call) => call.run === run_id)) return;
  turn_state.set(WAITING_IN_TURN, [...waiting, {
    tool: tool_name, ...(run_id !== undefined ? { run: run_id } : {}), ...(args !== undefined ? { args } : {}),
  }]);
};

/** The owner's 3a (2026-11-07) — how long a turn of the owner's own app chat waits, in all, for
 *  their answers to the calls it holds for approval, before the model is told a call waits. Task J
 *  measured an answered approval at about 44 s otherwise: a model round writing that the call waits
 *  (27 s), then a continuation turn (17 s), for an answer given in 2. Answered within it, the call
 *  returns what it would have returned had it not waited, in the same round. */
export const OWNER_CHAT_HELD_WAIT_MS = 60_000;

/** The owner's 3a (2026-11-07) — a call this turn waited on was answered while its round waited:
 *  the turn waits on it no more, so a further call that would ask is asked. By its run when it has
 *  one, else the first of that tool. */
export const noteAnsweredInTurn = (
  turn_state: Map<string, unknown> | undefined,
  tool_name: string,
  run_id?: string,
): void => {
  if (turn_state === undefined) return;
  const waiting = waitingIn(turn_state);
  const byRun = run_id !== undefined ? waiting.findIndex((call) => call.run === run_id) : -1;
  const at = byRun !== -1 ? byRun : waiting.findIndex((call) => call.tool === tool_name);
  if (at === -1) return;
  turn_state.set(WAITING_IN_TURN, [...waiting.slice(0, at), ...waiting.slice(at + 1)]);
};

/** D-337 slice K — the call this turn already waits on, when a further call that would ask the
 *  owner must not be asked yet; `undefined` when it may be asked. Only in a conversation that
 *  carries on: there the model gets that call's outcome once the owner answers, and makes this
 *  call then if it should still happen (the owner: "AI proposes it after"). Elsewhere nothing would
 *  bring it back, and the call is asked as before.
 *  ⛔ Words did not hold it: told to wait, the model still put a step the owner asked for after a
 *  held one up for approval at once in 1 of 6 first answers (2 of 3 before slice J's words), and
 *  its approval could then run it before the first, or after a no to it. */
export const askAfterWaiting = (
  source: unknown,
  turn_state: Map<string, unknown> | undefined,
): string | undefined => {
  if (!conversationCarriesOn(source)) return undefined;
  const [first] = waitingIn(turn_state);
  if (first !== undefined) return first.tool;
  // D-177 §N.15.9 — a call this round keeps for its gathered approval waits as a held one does; so does one on the card.
  const kept = keptIn(turn_state)[0]?.tool_name;
  return typeof kept === 'string' ? kept : undefined;
};

/** The records a call's arguments name: each string at a key that holds an id (`id`, `ids`, `…_id`,
 *  `…_ids`, `belongs_to`) or an email (`email`, `emails`, `…_email`), at any depth, compared as lower case. */
const NAMING_KEY = /^(?:id|ids|belongs_to|emails?)$|_(?:ids?|emails?)$/u;
const recordsNamed = (value: unknown, key?: string, into: Set<string> = new Set()): Set<string> => {
  if (typeof value === 'string') {
    if (key !== undefined && NAMING_KEY.test(key) && value.trim() !== '') into.add(value.trim().toLowerCase());
  } else if (Array.isArray(value)) {
    for (const item of value) recordsNamed(item, key, into);
  } else if (value !== null && typeof value === 'object') {
    for (const [name, item] of Object.entries(value)) recordsNamed(item, name, into);
  }
  return into;
};

/** What a day's record closes when it says it was done, by its kind: a task, and (2026-12-24, D-343 §10.61) a commitment, a
 *  booking and what an email told of. */
const CLOSED_BY_A_RECORD: ReadonlySet<unknown> = new Set(['task', 'commitment', 'booking', 'mail_fact']);
/** A day's record (`episode.record`) by what it keeps: its days' records, and what it closes (each recorded `done`).
 *  The pursuits it counts toward are cited, never changed (`episode-record-tool.ts`). */
const dayRecordKeys = (args: unknown, closed: boolean): Set<string> => {
  const keys = new Set<string>();
  if (args === null || typeof args !== 'object') return keys;
  const { day, records } = args as { day?: unknown; records?: unknown };
  if (typeof day === 'string') keys.add(`day:${day}`);
  for (const record of Array.isArray(records) ? records : []) {
    if (record === null || typeof record !== 'object') continue;
    const { day: on, outcome, item } = record as { day?: unknown; outcome?: unknown; item?: { collection?: unknown; id?: unknown } | null };
    if (typeof on === 'string') keys.add(`day:${on}`);
    if (closed && outcome === 'done' && CLOSED_BY_A_RECORD.has(item?.collection) && typeof item?.id === 'string') keys.add(item.id.trim().toLowerCase());
  }
  return keys;
};

/** 2026-12-12 (D-342 §67; the owner: "go ahead") — may a call this turn would answer "Not asked"
 *  (`askAfterWaiting`) meet its own check first (`checkBeforeAsking`), so a call that will be refused is
 *  told so at once? Only when nothing it waits on could change what that check reads: each waiting call
 *  is a write whose arguments were noted, and none would change a record this call names. A write
 *  changes the records its arguments name, except a day's record, which changes only its days' records
 *  and what it closes. A held run or pack action may change anything: while one waits, nothing
 *  is checked early, and the call is "Not asked" as before.
 *  ⛔ Found live (best_insist, 3 of 3): told only "Not asked … tell them it comes after", the chat
 *  promised "I'll update your 100 m best to 10.4 s", which its own check refused once the owner had
 *  approved the day's record. */
export const checkableWhileWaiting = (
  turn_state: Map<string, unknown> | undefined,
  tool_name: string,
  args: unknown,
): boolean => {
  const waiting: ReadonlyArray<{ readonly tool: unknown; readonly args?: unknown }> = [
    ...waitingIn(turn_state),
    ...keptIn(turn_state).map((member) => ({ tool: member.tool_name, args: member.args })),
  ];
  const reads = tool_name === 'episode.record'
    ? new Set([...recordsNamed(args), ...dayRecordKeys(args, false)])
    : recordsNamed(args);
  return waiting.every((call) => {
    if (call.args === undefined || typeof call.tool !== 'string') return false;
    const changes = call.tool === 'episode.record' ? dayRecordKeys(call.args, true) : recordsNamed(call.args);
    return ![...changes].some((key) => reads.has(key));
  });
};

/** D-177 §N.15.9 — does a call of an EARLIER round still wait (a round's own kept holds aside)? A
 *  call its round repeats may join that round's gathered approval only when none does. */
export const earlierCallWaits = (turn_state: Map<string, unknown> | undefined): boolean =>
  waitingIn(turn_state).length > 0;

const COMES_AFTER = 'this conversation carries on by itself with its outcome, and you can make this call then, if it should still '
  + 'happen. It is not waiting for their approval: tell them it comes after.';
/** What the model reads for a call not asked (`not_asked_yet`), naming the call it waits on.
 *  Nothing was proposed, held or run, and nothing is waiting for the owner on its account.
 *  ⚠ Model-facing string — see `chat-prompt-optimization-log.md`. */
export const notAskedYetMessage = (waiting: string): string =>
  `Not asked: an earlier call in this turn (${waiting}) is waiting for the user's approval, and `
  + `nothing more is put to them until they answer it. Once they do, ${COMES_AFTER}`;

/** D-433 §4 — what it reads for a call held back by its own `after`: the change `name` waits (`waits`), it was made and failed or
 *  was refused (`failed`), or no call of the answer has that name. ⚠ Model-facing strings, as above. */
export const goesAfterMessage = (name: string, how: 'waits' | 'failed' | 'unknown'): string => (how === 'waits'
  ? `Not asked: it goes after “${name}”, which waits for the user's approval. Once they answer it, ${COMES_AFTER}`
  : how === 'failed' ? `Not made: it goes after “${name}”, which did not go through. Correct that one first; without it, this one falls away.`
    : `Not made: no change before it in this answer has the name “${name}”. Send it again with "after" as the "name" of the change it `
      + 'must wait for, word for word, or without "after" if it is good on its own.');
