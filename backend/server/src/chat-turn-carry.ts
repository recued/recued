/** D-347 (2026-11-07) — a turn's results ride raw to the next turns until the context nears its limit.
 *  The owner: "closing brief only trigger at context window tail say such as 80%, so we have a turn
 *  brief which targeted to prevent exceeding context window, and closing brief at high threshold".
 *
 *  The closing fold ran after every turn that did tool work (`chat-turn-executor.ts`): 15 s median after
 *  the answer, up to 124 s over 112 measured runs, and the conversation's next message waited for it,
 *  since a turn ends when its message is stored. It existed to carry the turn's results to later
 *  turns: a turn opens with the brief, and the 3-row tail holds no tool results. Now the results
 *  themselves ride to the next turn, as prior calls after the brief (so after the system prompt and
 *  the catalog, whose cached prefix they leave alone), until the next turn's packet would reach
 *  {@link CLOSING_FOLD_SHARE} of the turn's input budget. Then the closing fold runs, as before, and
 *  the mid-turn fold still runs whenever a turn's own results near a KNOWN budget (inside a turn no window is
 *  assumed: 2026-11-20, browser task P).
 *
 *  ⛔ What never rides raw, and so still folds as before:
 *  - a recall's results (`memory.search`, `recall.search`): their content is bound to its own turn's
 *    `recall_context`, and outliving that turn is the cross-session bleed its guard exists to stop;
 *  - anything bearing a PII alias: the carry is durable, and after a restart the alias ledger is
 *    rebuilt, so `pii.Person1` could name someone else (the brief's own rule, `stripAliasBearing`);
 *  - a call whose outcome is still to come (held for the owner, a plan awaiting approval, not asked
 *    yet): its outcome reaches a later turn as a held call's does, and riding raw it would read as done
 *    (measured: a proposed send rode to the next turn, and the model answered "sent" without sending);
 *  - a write (a call the registry classifies `write`): the closing brief records a completed act at once
 *    (`completed`), the record that stopped a model doing an act again, and a turn that changed something
 *    keeps that as before;
 *  - a source read (`work.read`, `situation.query`, `document.read`, `document.search`): its result is a
 *    cited source the next turn re-validates against the source, through the brief's carry; riding raw
 *    it would present an earlier read as current;
 *  - the host's own notes (`context.brief`, `context.mail_work_evidence`), which are not results;
 *  - 2026-12-04 (the owner: "go ahead with the order of the fixes") — the model's own notes about its turn, D-214's
 *    `request.dissection` and `outcome.report` ({@link D214_INTERNAL_TOOL_NAMES}), which say nothing a later turn reads
 *    ("Classification recorded. … do not call request.dissection again in this turn"). The year time-lapse's "Your day"
 *    carried every close's into every later one: 34 at the 50th check-in, 21.8k characters, the close's first prompt
 *    630 characters larger each week, the conversation never nearing the closing threshold that folds them. */
import { partitionPriorToolCalls, tier1CallTitle, type ChatPlanRecord, type ChatPriorToolCall } from '@recued/contracts';
import { planApproval } from '@recued/gateway';
import { declinedActionWords, type ActedOnAction } from './chat-rolling-brief.js';
import { isNonTerminalToolResult } from './chat-tool-call-context.js';
import { TOOLS_SEARCH_TOOL_NAME } from './chat-tools-search-name.js';
import { D214_INTERNAL_TOOL_NAMES } from './execution-case-vocabulary.js';

/** The share of the turn's input budget the next packet may reach before the closing fold runs. */
export const CLOSING_FOLD_SHARE = 0.8;

/** With no window learned for the turn's model, the budget the threshold is taken against, in estimated
 *  tokens. A window is learned from an endpoint's first refusal for size (`resolveChatInputTokenBudget`),
 *  and until then every trim in chat is inert, so most servers have none. Slice C found the first cut
 *  (the carry alone capped at 24,000) folding every turn that read three pages, as before D-347. 80% of
 *  this is 102,400 estimated, about 51,000 real tokens at the 4 characters a token these packets measure;
 *  an endpoint smaller than that overflows inside a turn first, which teaches its window. ⚠ The carry's
 *  threshold only: inside a turn no window is assumed (`chat-turn-executor.ts`, 2026-11-20). */
export const UNLEARNED_BUDGET_TOKENS = 128_000;

/** Estimated tokens for a length of text: the same characters ÷ 2 the fold's arithmetic uses. */
export const estimatedTokens = (chars: number): number => Math.floor(chars / 2);

export interface NextPacket {
  readonly catalogTokens: number;
  readonly overheadTokens: number;
  readonly tailTokens: number;
  readonly briefTokens: number;
  readonly carried: readonly ChatPriorToolCall[];
}

/** The next turn's packet, opening with `carried`, in estimated tokens. */
export const nextPacketTokens = (packet: NextPacket): number => packet.catalogTokens + packet.overheadTokens
  + packet.tailTokens + packet.briefTokens + estimatedTokens(JSON.stringify(packet.carried).length);

/** The size at which the closing fold runs: {@link CLOSING_FOLD_SHARE} of the input budget, or of
 *  {@link UNLEARNED_BUDGET_TOKENS} when none is known. */
export const closingFoldLimit = (budgetTokens: number | undefined): number => CLOSING_FOLD_SHARE
  * (budgetTokens !== undefined && Number.isFinite(budgetTokens) ? budgetTokens : UNLEARNED_BUDGET_TOKENS);

/** Whether the next turn's packet would reach the closing limit, so the turn should close with a fold
 *  rather than a carry. */
export const closingFoldDue = (input: NextPacket & { readonly budgetTokens: number | undefined }): boolean =>
  nextPacketTokens(input) >= closingFoldLimit(input.budgetTokens);

/** The reads whose results are cited sources, re-validated against the source each turn: the tools an
 *  answer's sources are taken from (`answerSourceCitations`, `chat-source-citations.ts`). */
export const SOURCE_READ_TOOLS: ReadonlySet<string> = new Set(['work.read', 'situation.query', 'document.read', 'document.search']);

/** A call whose outcome is still to come: held, awaiting an approval or a peer, or not asked yet. */
export const isPendingCall = (call: ChatPriorToolCall): boolean =>
  call.reason === 'awaiting_approval' || (call.reason as string | undefined) === 'not_asked_yet'
  || isNonTerminalToolResult(call.result) || isNonTerminalToolResult({ result: call.result });

/** 2026-12-05 (the owner: "go ahead", the list's item 5) — the reasons a call is refused before it runs: nothing of it
 *  happened. Not `execution_error` or `run_cancelled`, which come once it ran: what it did is not known. */
const REFUSED_BEFORE_RUNNING: ReadonlySet<string> = new Set(['not_implemented', 'unknown_tool', 'invalid_args',
  'identifier_evidence_missing', 'channel_denied', 'kind_gated', 'classification_blocked', 'connection_unavailable',
  'capacity_gap', 'plan_cancelled']);
/** Whether a call was refused before it ran (a call still waiting is not), so it changed nothing: a write so refused is
 *  no reason for a turn to fold, and rides nowhere (a carry's read drops a write, D-347 § 9). The six-week year's one
 *  fold of "Your day" was a turn's own ending, refused as already made: its note's `pending` ("Tell owner … could not be
 *  ended") rode into every later evening. */
export const refusedBeforeRunning = (call: ChatPriorToolCall): boolean =>
  call.status === 'error' && !isPendingCall(call) && REFUSED_BEFORE_RUNNING.has(String(call.reason));

/** 2026-12-06 (the owner: "yes take it"; D-343 §10.41) — whether a turn acted on the owner's message: one of its own
 *  calls (as saved, `ChatToolCall`) is a write (`classify`; a tool it does not know is a read) that ran, or that was held
 *  for the owner's yes, whatever came of it after (a no answers the request too). A write refused before it ran did
 *  nothing. Read as the turn ends, and from the saved conversation after a restart. */
export const turnActedOn = (
  calls: ReadonlyArray<SavedTurnCall>,
  classify: (tool_name: string) => string | undefined,
): boolean => calls.some((call) => actsOnMessage(call, classify));

/** A turn's own call as saved with its answer (`ChatToolCall`), as far as what it did for the message is read. */
type SavedTurnCall = {
  readonly tool_name: string; readonly status: string; readonly reason?: string; readonly awaiting_plan_id?: string; readonly args?: unknown;
};
/** Whether one of a turn's own calls acted on its message (`turnActedOn`). */
const actsOnMessage = (call: SavedTurnCall, classify: (tool_name: string) => string | undefined): boolean =>
  (classify(call.tool_name) ?? 'read') !== 'read'
  && (call.awaiting_plan_id !== undefined || !(call.status === 'error' && REFUSED_BEFORE_RUNNING.has(String(call.reason))));

/** The most writes one acted-on message lists (`actedOnActions`); a turn rarely makes more for one message. */
export const ACTED_ON_ACTIONS_MAX = 8;

/** 2026-12-06 (the owner: "give the "acted on" entry what was actually done"; D-343 §10.42) — what a turn did for the
 *  owner's message: each of its own calls that acted on it (`turnActedOn`), in words (its tool, the card's title, its
 *  arguments: `declinedActionWords`), and how it ended in that turn. Live (D-342 §41's drives), a request acted on rode
 *  later turns as `acted_on_user_statements`, the owner's words alone: in the turn after an evening's record was
 *  approved, whose chat tail no longer showed the morning's milestone kept, the model made the milestone again, on two
 *  evenings (three alike). The approval's own record (`request_execution_context`) showed it only the day it was made. */
export const actedOnActions = (
  calls: ReadonlyArray<SavedTurnCall>,
  classify: (tool_name: string) => string | undefined,
  /** The owner's time zone, for the times the words carry (`declinedActionWords`). */
  timeZone?: string,
): ActedOnAction[] => calls.filter((call) => actsOnMessage(call, classify)).slice(0, ACTED_ON_ACTIONS_MAX).map((call) => {
  // Held for the owner's yes: what came of it is still to come.
  // 2026-12-13 (D-342 §77; the owner: "do #3 then #2") — a call sent back as not asked yet (an earlier call of its turn
  //   waited for the owner) was never put to them: nothing was proposed, held or run for it (`notAskedYetMessage`). Read
  //   as one kept for its round's approval (§10.42; such a call is a held run, settled by the round's ask), it said "held
  //   for the owner's yes" on every turn after, made or not. It is `not_asked`, known by its tool and arguments, which a
  //   turn carrying the request on may make (`remadeActedOnActions`).
  const sentBack = call.awaiting_plan_id === undefined && call.reason === 'not_asked_yet';
  const held = call.awaiting_plan_id !== undefined || call.reason === 'awaiting_approval';
  return {
    words: declinedActionWords(call.tool_name, tier1CallTitle(call.tool_name, call.args), call.args, timeZone),
    ended: sentBack ? 'not_asked' : held ? 'held' : call.status === 'ok' ? 'done' : 'failed',
    ...(call.awaiting_plan_id !== undefined ? { plan_id: call.awaiting_plan_id } : {}),
    ...(sentBack ? { sent_back: { tool: call.tool_name, args_hash: planApproval.computePlanArgsHash(call.args) } } : {}),
  };
});

/** 2026-12-13 (D-342 §77; the owner: "do #3 then #2") — a statement's writes once a turn carrying its request on (the turn
 *  after the owner's answer, `turn_id`) made those its own turn sent back as not asked yet: each such write is what that
 *  turn's calls of it came to, each try as the request's own turn lists its tries (one that failed and the one after it),
 *  a card read from that turn (`plan_turn_id`). The same write is the same tool with the same arguments, as the model sent
 *  them: a card's own are the host's, which adds to them (a zone, a qualified id). One sent back again stays as it was.
 *  `undefined` when the turn made none of them. Live (the §75 season W), the evening's ending, sent back behind the
 *  progress update's card, proposed again by the turn after its yes and approved, read "held for the owner's yes" on the
 *  evening's next turns: its own turn's call had no card, and the card was that later turn's. */
export const remadeActedOnActions = (
  actions: readonly ActedOnAction[],
  calls: ReadonlyArray<SavedTurnCall>,
  classify: (tool_name: string) => string | undefined,
  turn_id: string,
  timeZone?: string,
): ActedOnAction[] | undefined => {
  let changed = false;
  const remade = actions.flatMap((action) => {
    const sent = action.ended === 'not_asked' ? action.sent_back : undefined;
    if (sent === undefined) return [action];
    const made = actedOnActions(calls.filter((call) => call.tool_name === sent.tool
      && planApproval.computePlanArgsHash(call.args) === sent.args_hash), classify, timeZone)
      .filter((now) => now.ended !== 'not_asked');
    if (made.length === 0) return [action];
    changed = true;
    // Its words as its own turn had them: the same arguments, in the order the packets have said them.
    return made.map((now) => ({ ...now, words: action.words, ...(now.plan_id !== undefined ? { plan_turn_id: turn_id } : {}) }));
  });
  return changed ? remade.slice(0, ACTED_ON_ACTIONS_MAX) : undefined;
};

/** 2026-12-06 (D-343 §10.42) — what came of a write an acted-on message's turn made, as the main packet says it beside
 *  the write's words. ⚠ Model-facing strings — see `chat-prompt-optimization-log.md`. */
export const ACTED_ON_OUTCOME_WORDS = {
  done: 'done',
  failed: 'it failed',
  /** Held, and nothing on record says what came of it. */
  held: 'held for the owner\'s yes',
  /** 2026-12-13 (D-342 §77) — sent back as not asked yet (another write of its turn waited for the owner's answer), and no
   *  turn carrying its request on made it: never put to the owner. */
  not_asked: 'sent back as not asked yet, so it was not done',
  waiting: 'waiting for the owner\'s yes',
  approved: 'the owner said yes',
  approved_done: 'done, on the owner\'s yes',
  approved_failed: 'the owner said yes, but it failed',
  /** D-410 slice 10 — held for its time by its AI automation (Notify first), and nobody stopped it: no one's yes. */
  went: 'nobody stopped it, so it went when its time came',
  went_done: 'done: nobody stopped it, so it went when its time came',
  went_failed: 'nobody stopped it, so it went when its time came, but it failed',
  declined: 'the owner said no, so it was not done',
  expired: 'no answer came in time, so it was not done',
  withdrawn: 'it was withdrawn, so it was not done',
} as const;

/** 2026-12-06 (D-343 §10.42) — one write of an acted-on message, as the main packet gives it: its words (`action`) and
 *  what came of it (`outcome`), apart, so an outcome never reads as the end of an argument ("title: Listen to a podcast:
 *  done"). One held for the owner's yes reads its approval's record (`record`: the plan of its `plan_id` in the turn that
 *  made it, with its execution), whenever a packet is made: its arguments as they ran (the owner may change them on the
 *  card) and its answer. With no record, it says it was held. */
export const actedOnActionEntry = (
  action: ActedOnAction, record?: Pick<ChatPlanRecord, 'plan' | 'execution'>, timeZone?: string,
): { readonly action: string; readonly outcome: string } => {
  if (action.ended !== 'held') return { action: action.words, outcome: ACTED_ON_OUTCOME_WORDS[action.ended] };
  if (record === undefined) return { action: action.words, outcome: ACTED_ON_OUTCOME_WORDS.held };
  const { plan, execution } = record;
  const words = plan.args !== null && plan.args !== undefined
    // 2026-12-16 (D-342 §81) — by the names its ask was given, as its card reads ("Mark a milestone reached").
    ? declinedActionWords(plan.tool, tier1CallTitle(plan.tool, plan.args, plan.value_labels), plan.args, timeZone) : action.words;
  const outcome: keyof typeof ACTED_ON_OUTCOME_WORDS = plan.hold?.lapsed_at !== undefined ? 'expired'
    : plan.status === 'cancelled'
      ? (plan.hold?.replaced_at !== undefined || plan.hold?.withdrawn !== undefined ? 'withdrawn' : 'declined')
      : plan.status === 'proposed' ? 'waiting'
        : plan.hold?.unstopped_at !== undefined
          ? (execution?.status === 'completed' ? 'went_done' : execution?.status === 'failed' ? 'went_failed' : 'went')
          : execution?.status === 'completed' ? 'approved_done' : execution?.status === 'failed' ? 'approved_failed' : 'approved';
  return { action: words, outcome: ACTED_ON_OUTCOME_WORDS[outcome] };
};

/** Why `calls` cannot ride raw, the first that holds: a recall's result, a write, a source read, a call
 *  still to come, a PII alias; `null` when they can. A host note is left out without counting against
 *  them. The turn's brief trail records it (`carry_refused:<reason>`). */
export type CarryRefusal = 'recall' | 'write' | 'source_read' | 'pending' | 'alias';
/** What no carry holds: the host's own notes, and the model's own notes about its turn. */
const notAResult = (tool_name: string): boolean => tool_name.startsWith('context.') || D214_INTERNAL_TOOL_NAMES.has(tool_name);
export const carryRefusal = (
  calls: readonly ChatPriorToolCall[],
  hasAlias: (text: string) => boolean,
  isWrite: (tool_name: string) => boolean = () => false,
): CarryRefusal | null => {
  const results = calls.filter((call) => !notAResult(call.tool_name));
  if (partitionPriorToolCalls(results).recall.length > 0) return 'recall';
  if (results.some((call) => isWrite(call.tool_name))) return 'write';
  if (results.some((call) => SOURCE_READ_TOOLS.has(call.tool_name))) return 'source_read';
  if (results.some(isPendingCall)) return 'pending';
  if (results.some((call) => hasAlias(JSON.stringify(call)))) return 'alias';
  return null;
};

/** Whether `calls` can ride raw ({@link carryRefusal} finds no reason they cannot). */
export const carryIsAllowed = (
  calls: readonly ChatPriorToolCall[],
  hasAlias: (text: string) => boolean,
  isWrite: (tool_name: string) => boolean = () => false,
): boolean => carryRefusal(calls, hasAlias, isWrite) === null;

/** The calls a carry holds: the turn's results, without the host's own notes or the model's notes about its turn. */
export const carriedResults = (calls: readonly ChatPriorToolCall[]): ChatPriorToolCall[] =>
  calls.filter((call) => !notAResult(call.tool_name));

/** 2026-12-19 (D-347 §13; the owner: "look into One evening brief of yours also hit the cap") — a search of the tool
 *  catalog (`tools.search`): what tools there are, which every turn is given (`available_tools`) and can search again
 *  in one call, and nothing of the owner's. It rides to the next turn, to run what it found once the owner answers,
 *  and no further ({@link spentCatalogSearch}), and no closing fold reads it. Case 1's check-in 5 searched the catalog
 *  once (66,962 characters: 53 matches, 42 tools turned off), nothing ever used it, and it rode raw in each evening's
 *  calls for 11 weeks, a third of every packet, until check-in 16's evening passed the closing limit and the fold that
 *  closed it was cut at 16,000 tokens. */
export const isCatalogSearch = (call: Pick<ChatPriorToolCall, 'tool_name'>): boolean => call.tool_name === TOOLS_SEARCH_TOOL_NAME;

/** Whether `call` is a catalog search an earlier turn carried in (`carriedIn`, as the turn opened): this turn was the
 *  next one, so it goes no further. Told by when it started, which a copy of the call keeps. */
export const spentCatalogSearch = (carriedIn: readonly ChatPriorToolCall[]): ((call: ChatPriorToolCall) => boolean) => {
  const starts = new Set(carriedIn.filter(isCatalogSearch).map((call) => call.started_at));
  return (call) => isCatalogSearch(call) && starts.has(call.started_at);
};

/** 2026-12-11 (D-343 §10.49; the owner: "do the open items") — what a write did, as far as anyone is told: it ran
 *  (`done`), it ran and failed (`failed`), or nothing yet or at all (still waiting for the owner, refused before it ran,
 *  or answered no: `undefined`). A call as saved (`ChatToolCall`) or as a turn reads it (`ChatPriorToolCall`). */
export const writeOutcome = (call: {
  readonly status: string; readonly reason?: string; readonly awaiting_plan_id?: string; readonly result?: unknown;
}): 'done' | 'failed' | undefined => {
  if (call.awaiting_plan_id !== undefined || call.reason === 'awaiting_approval' || call.reason === 'not_asked_yet'
    || isNonTerminalToolResult(call.result) || isNonTerminalToolResult({ result: call.result })) return undefined;
  if (call.status === 'ok') return 'done';
  return call.status === 'error' && !REFUSED_BEFORE_RUNNING.has(String(call.reason)) ? 'failed' : undefined;
};

/** The kind of thing a tool reads or changes: its name before the first dot (`calendar` for `calendar.search` and
 *  `calendar.update`). */
export const toolKind = (tool_name: string): string => tool_name.split('.', 1)[0] ?? tool_name;

/** 2026-12-11 (D-343 §10.49; the owner: "do the open items") — the reads an earlier turn carried that a write may since
 *  have changed are dropped: a write of the same kind of thing ({@link toolKind}) that ran, or ran and failed
 *  ({@link writeOutcome}), and finished after the read did. A read rode raw until a fold, and nothing retired it: in the
 *  D-342 §36 seasons, Thursday's 08:06 search, made before the strength session moved, still showed it at 15:00 in every
 *  turn to Monday, and in replay, the turn that proposed the move again had it to hand (the move's `source_id`, its old
 *  time); without it, that turn searched first (8 of 8 → 0 of 8 proposing it). The next read is fresh. A write of
 *  another kind (a day's record) retires nothing, and neither does one still waiting or refused before it ran. */
export const withoutStaleReads = (
  carried: readonly ChatPriorToolCall[],
  calls: readonly ChatPriorToolCall[],
  isWrite: (tool_name: string) => boolean,
): ChatPriorToolCall[] => {
  const changed = calls.filter((call) => isWrite(call.tool_name) && writeOutcome(call) !== undefined);
  return changed.length === 0 ? [...carried] : carried.filter((read) => isWrite(read.tool_name) || !changed.some((write) =>
    toolKind(write.tool_name) === toolKind(read.tool_name) && write.completed_at >= read.completed_at));
};

/** 2026-12-24 (D-347 §18; the owner: "fix") — what an evening's close leaves the next turn once its day is recorded: what was
 *  looked up for something else, without a recall's results or a read a write of the evening may have changed. What the
 *  evening looked up (`itsOwn`, told by when) goes with its day: the record keeps that, and a later turn looks again. Left to
 *  ride, some 1,400 characters an evening piled up until a note was written of them all. Its writes stay: they are recorded
 *  as completed. */
export const withoutDayReads = (calls: readonly ChatPriorToolCall[], itsOwn: (at: number) => boolean,
  isWrite: (tool_name: string) => boolean): ChatPriorToolCall[] =>
  withoutStaleReads(partitionPriorToolCalls(calls).prior.filter((call) => isWrite(call.tool_name) || !itsOwn(call.completed_at)), calls, isWrite);

/** 2026-12-25 (D-347 §18) — how long an evening's close goes on, for what it looks up: until then its turns hand that on raw
 *  and write no note. Past it, a message is a turn like any other, though the day's record still waits: one left waiting
 *  overnight had every later message of the conversation taken for the evening's. */
export const EVENING_MS = 3 * 3_600_000;
/** And a source read handed on raw is dropped as it is read: an evening's whose owner never answered would open the next
 *  morning as if it were current. A quick message takes one over sooner, at most as old as the turn that made it is long. */
export const sourceReadLeftBehind = (now: number) => (call: Pick<ChatPriorToolCall, 'tool_name' | 'completed_at'>): boolean =>
  SOURCE_READ_TOOLS.has(call.tool_name) && now - call.completed_at > EVENING_MS;

const isPriorToolCall = (value: unknown): value is ChatPriorToolCall => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const call = value as Record<string, unknown>;
  return typeof call.tool_name === 'string' && !call.tool_name.startsWith('context.')
    && (call.status === 'ok' || call.status === 'error')
    && typeof call.started_at === 'number' && typeof call.completed_at === 'number'
    && (call.tier === 1 || call.tier === 2 || call.tier === 3);
};

/** A stored carry read back: its calls, or none when it does not read as a carry. ⚠ Unreadable reads as
 *  empty, as an unreadable brief reads as no brief: the turn then runs on the brief alone. 2026-12-04 — one saved
 *  with the model's notes about its turn reads without them, the rest kept. */
export const parseStoredCarry = (raw: unknown): ChatPriorToolCall[] => {
  if (!Array.isArray(raw)) return [];
  const calls = raw.filter((value: unknown) => !(value !== null && typeof value === 'object'
    && typeof (value as { tool_name?: unknown }).tool_name === 'string' && D214_INTERNAL_TOOL_NAMES.has((value as { tool_name: string }).tool_name)));
  return calls.every(isPriorToolCall) ? calls : [];
};
