/** D-410 slice 3 — an AI automation's cases and the messages handed to them.
 *
 *  `ai_automation_cases` — one row per email thread an automation works: the thread's claim (one worker per thread,
 *  §7, §15.4: the row's automation is the thread's only worker), the case's incident rank and the highest the AI has
 *  rated it (a case's rank rises with a later message, §2), whether a message in it failed authentication (a forged
 *  message stays in the case), and, sealed under the vault key, the sender and the playbook's variables, folded by
 *  arrival (§7.1). The sender is also kept as a hash, so the sender's other open cases can be found (§2).
 *
 *  `ai_automation_messages` — each message handed (`core.mail.hand-to-ai-automation`): waiting to be rated, retried while the
 *  model is unavailable (as the mail facts' AI pass retries), then its turn queued.
 *
 *  `ai_automation_answered` — the senders each automation has answered: the new-sender floor's fact, which ends with
 *  the first reply in one of its cases (§2, ruling 11). A sender's key only.
 *
 *  Slice 4a — a case's life in its playbook (§7.1, §7.2): its state, whether it is closed or handed over, its wait and
 *  when its next timer comes due, stepped one event at a time (`stepAiAutomationCase`, by its playbook: support, or
 *  sales since D-410 part 5a). `state` is whether the case is open ('open' | 'closed'): a closed case is not one of its
 *  sender's open cases, and the next message reopens it.
 *
 *  `ai_automation_actions` — slice 4a: the automation's log (§1.1, §8, §15.5). Each action its turn asked for, with
 *  the grid's decision whole: both ranks, the term, the cell, the pieces that decided it, and in rehearsal each
 *  preset's cell, so presets compare with no model call; then what became of it: run on its own, approved as it was
 *  or edited, denied, expired, withdrawn, failed, or refused. Ids, ranks and Recued's own words, no words of the
 *  sender's or the owner's and no address, so it is kept in the clear. A reply's entry names what it settles (the
 *  email it answers, or the reminder that follows it, by the email's ids), so an email has one ask at a time.
 *
 *  Slice 4a — a message is marked answered (`answered_at`) when the case's reply to it goes, or when the owner replies
 *  in the thread after it came: an email gets one answer (§3.3, Settles).
 *
 *  Slice 4a, part 1's sixth step — handed back, the case's newest unanswered message waits again (`requeueNewest`),
 *  marked `again` when it was rated and stepped once already: it is worked as a new one, but not rated or stepped a
 *  second time, so an anger the owner has seen does not hand the case straight back to them (ruling 15). Each change to
 *  what a case shows its owner (its rank, its life, its log) is announced (`onCaseChanged`), for the cases bus kind.
 *
 *  D-410 slice 7 — learning per automation (§4; ruling 24). `ai_automation_learn_keys`: each key a call of the turn is
 *  learned under (`aiAutomationLearnKeyHash`), its call sealed (an address is never kept in the clear), its ranks, and
 *  its rule: when it was learned, when it lapses (30 days on, no count of uses), when it ended and why, and the asks
 *  that taught it. `ai_automation_action_keys`: the keys each logged action carries, and whether its approval teaches
 *  them (its cell is Ask until learned). A key's approvals are read from the log itself: asks approved as they were,
 *  within 30 days, after its last reset and its last rule, a group approved together counted once (ruling 14).
 *  Part 2 (ruling 26): `ai_automation_turn_reads`, what each turn read, as the gate kept it: the owner's notes by their
 *  ids and the sender's records by the lookups that read them, never what they hold; a reply's answer is keyed by them.
 *  Part 3: the live rules are read for the automation's page and Contracts (`learnedRules`), and the owner's End rule
 *  ends one (`endRule`, `end_reason` 'ended'), its approvals counting again from then.
 *
 *  D-410 slice 12e, its third part (ruling 34) — `ai_automation_case_threads`: a tenant's request's second thread, the one
 *  Recued's own email to the contractor opened, kept by that email's reconciliation id before it goes and joined to the
 *  case once its send names it, or its copy lands (its thread key), so the contractor's answer is the case's and no
 *  other automation works it; with the address it went to as a key (`aiAutomationSenderKey`), never the address, so an answer from another is
 *  told as one. It is never the case's own thread: the owner writing in it answers no tenant's email and withdraws
 *  nothing. A thread a later email to a contractor lands in too is that email's: what is answered in it is answered to
 *  the newest.
 *  `ai_automation_contractor_replies`: each answer of the contractor's, waiting for its own pass, apart from the case's
 *  messages, whose turns, answers, hand-backs and earlier emails are the tenant's alone. Ids and a state, as a message.
 *
 *  How each is kept (§15.6, D-403): a case lives as long as its automation's dish; deleting the dish deletes its
 *  cases, messages, answered senders and learned keys (`forgetDish`). A message row is a few ids and a state, and goes with its case. Nothing here
 *  holds a mail body: the case's Chat holds the conversation, under the chat's own key. */
import { createHash, randomUUID } from 'node:crypto';
import { createPlaybookEvidence } from './playbook-evidence.js';
import { createLiveCaseStore } from './live-case-store.js';
import { createCaseSteps, type CaseStepSource } from './case-steps.js';
import type Database from 'better-sqlite3';
import {
  canCorrectAiAutomationAction, type AiAutomationWrongCallResult,
  type AutomationCaseCursor, type AutomationEventCursor, type AutomationCaseEvent,
  RpcError, AI_AUTOMATION_ACTION_OUTCOMES, higherIncidentRank, isAiAutomationActionOutcome, isGridCell, isIncidentRank,
  aiAutomationCaseNextTimerAt, newOutreachCaseLife, newSupportCaseLife, parseAiAutomationCaseLife, stepAiAutomationCase,
  switchAiAutomationCasePlaybook, type AiAutomationActionOutcome, type AiAutomationCaseEvent, type AiAutomationCaseLife,
  type AiAutomationCasePrice, type AiAutomationCaseStep, type AiAutomationCaseStepSettings, type AiAutomationLeadRecord,
  type AiAutomationLeadRun, type AiAutomationPlaybookId, type GridDecision, type GridGateAction, type IncidentRank,
  // D-410 part 5d — an order's case.
  aiAutomationOrderCaseKey, newOrderCaseLife, type AiAutomationOrderFacts,
  // D-410 slice 12b — a getting-paid case, keyed by itself until its first reminder lands.
  aiAutomationInvoiceCaseKey, isAiAutomationInvoiceCaseKey, newGettingPaidCaseLife,
  // D-410 slice 12c — an errand's case, keyed by itself: it is opened on its commitment.
  aiAutomationErrandCaseKey, isAiAutomationErrandCaseKey, newErrandCaseLife, type AiAutomationErrandKind,
  // D-410 slice 12d, its second part — a store's order (ruling 31).
  aiAutomationStoreOrderCaseKey, newStoreOrderCaseLife, type StoreOrderRead,
  // D-410 slice 12g, its second part — a comment on the owner's YouTube channel (ruling 35).
  type DiscordCommentChannel, aiAutomationCommentCaseKey, commentAuthorOf, commentVideoTitleOf, newCommentCaseLife, readCommentThread, type CommentAuthor, type CommentNews,
  isCommentState, COMMENT_STATE_WORDS, type ChatSessionAiCase,
  type CommentRead, type CommentThreadRead,
  // D-410 slice 12e, its second part — a tenant's request, on its sender's contract (ruling 32).
  switchToTenantRequestCase,
  switchToHiringCase, type HiringTracker,
  // D-410 slice 12e, its fourth part — a rent case, keyed by itself until its first reminder lands (ruling 34).
  aiAutomationRentCaseKey, isAiAutomationRentCaseKey, newRentCaseLife,
} from '@recued/contracts';
// D-410 slice 7 — learning per automation.
import {
  AI_AUTOMATION_LEARN_APPROVALS, AI_AUTOMATION_LEARN_WINDOW_MS, AI_AUTOMATION_LEARNED_FOR_MS,
  AI_AUTOMATION_LIMIT_HISTORY_DAYS, AI_AUTOMATION_REPLY_TOOL,
  type AiAutomationLearnAtom, type AiAutomationLearnEndReason, type AiAutomationLimitCounts,
} from '@recued/contracts';
// D-410 slice 10 — why an action was withdrawn.
import { isChatPlanWithdrawal, type ChatPlanWithdrawal } from '@recued/contracts';
import { isNotifyFirstTiming, type NotifyFirstTiming } from '@recued/contracts';
// D-410 slice 10, part 4 — Auto switched on, and why it went off.
import type { AiAutomationAutoOffWhy } from '@recued/contracts';
// D-410 slice 10 — the digest.
import {
  isActionRank, type ActionRank, type AiAutomationDigestCounts, type AiAutomationLogCountedKind,
} from '@recued/contracts';
import type { PreapprovalCodec } from '../storage/preapproval-codec.js';
import type { CaseCommentKept } from './case-comment.js';

/** A withdrawn ask that needs a fresh decision. Never keep a recipient, text or permission to send. */
type Reapproval =
  | { readonly send: 'invoice'; readonly reminder: number }
  | { readonly send: 'rent'; readonly reminder: number; readonly due_on: string }
  | { readonly send: 'contractor' | 'visit' };

/** The playbook's variables (§7.2), each the newest value read, by arrival. */
export type AiAutomationVariables = Readonly<Record<string, string | boolean>>;

/** D-410 part 5b, step 2 — a person's lead in a CRM, as one of their cases keeps it. */
export type AiAutomationCrmLead =
  | { readonly record: AiAutomationLeadRecord; readonly run?: undefined }
  | { readonly run: AiAutomationLeadRun; readonly record?: undefined };

/** What a case keeps sealed: who wrote, and what the conversation has established. */
export interface AiAutomationCaseDetails {
  readonly sender: string;
  readonly slug: string;
  readonly thread_id: string | null;
  readonly variables: AiAutomationVariables;
  /** D-410 part 5e, step 2 — a sales case's price, worked out as its newest email arrived (§3.9), or why it has none.
   *  Sealed with the rest: it names the sender, and what the owner charges them. */
  readonly price?: AiAutomationCasePrice;
  /** D-410 part 5d — an order's case's facts, as its order and its verified payment hold them (§7.6). Sealed with the
   *  rest: they name the customer and the payer. */
  readonly order?: AiAutomationOrderFacts;
  /** D-410 slice 12b — a getting-paid case's newest reminder, as its own email landed back in the mailbox: the next
   *  reminder answers it, in its thread. Absent: none has landed yet. Slice 12e, its fourth part — a rent case's too. */
  readonly reminder_mail?: { readonly slug: string; readonly record_id: string };
  /** The newest reminder's own Message-ID, and the one it answered, as its send gave them: the next reminder answers it
   *  though its copy never lands (an IMAP account that reads only its inbox). Absent: sent before this was kept, or by a
   *  provider whose send gives no Message-ID (Gmail), whose copy always lands. */
  readonly reminder_sent?: { readonly message_id: string; readonly in_reply_to?: string };
  /** D-410 slice 12c — an errand case's email its commitment was read from (the bill, the renewal's notice): the
   *  company's, whom its replies answer, and whose thread it holds. Absent: not learned yet. */
  readonly source_mail?: { readonly slug: string; readonly record_id: string };
}

export interface AiAutomationCase {
  readonly thread_key: string;
  readonly dish_id: string;
  readonly case_id: string;
  readonly sender_key: string;
  readonly rank: IncidentRank;
  /** The highest the AI has rated the case; undefined while it has rated none. */
  readonly rated_max?: IncidentRank;
  /** A message in the case failed authentication: Critical while it stays (§2). */
  readonly forged: boolean;
  /** Slice 4a — whether the case is open; a closed one reopens on the next message (§7.1). */
  readonly state: 'open' | 'closed';
  /** Slice 4a — where the case stands in its playbook (§7.2). */
  readonly life: AiAutomationCaseLife;
  /** When the case's next timer comes due (a reminder, a close), if one runs. */
  readonly timer_at?: number;
  readonly chat_session_id: string | null;
  readonly created_at: number;
  readonly updated_at: number;
}

/** Slice 4a — what became of an action, in the log (contracts' `AI_AUTOMATION_ACTION_OUTCOMES`, which the owner's case
 *  view reads too). Absent: an ask still waiting. */
export { AI_AUTOMATION_ACTION_OUTCOMES, type AiAutomationActionOutcome };
const isActionOutcome = isAiAutomationActionOutcome;

/** Slice 4a — one action in the automation's log. */
export interface AiAutomationAction {
  readonly action_id: string;
  readonly corrected_at?: number;
  readonly case_id: string;
  readonly dish_id: string;
  readonly session_id: string;
  readonly turn_id: string;
  readonly tool_name: string;
  /** What the grid decided, whole (§8): absent only for a row whose decision cannot be read back. */
  readonly grid?: GridDecision;
  /** What its cell let it do: run on its own, ask, or refuse. */
  readonly decision: GridGateAction;
  /** The held write its ask is, when it was held. */
  readonly hold_run_id?: string;
  /** The call's arguments as the model made it (`computePlanArgsHash`): an answer that ran others was edited. */
  readonly args_hash: string;
  /** A reply's: what it settles (`aiAutomationReplySettles`), ids only. */
  readonly settles?: string;
  readonly outcome?: AiAutomationActionOutcome;
  readonly decided_at: number;
  readonly settled_at?: number;
  /** Slice 4a, part 2's last step — approved with every ask of its kind at once, in this group (§15.5): learning counts
   *  the group once per key, not once per ask (ruling 14). */
  readonly approved_with?: string;
  /** D-410 slice 10 — why it was withdrawn (`outcome: 'withdrawn'`), when that was kept. */
  readonly withdrawn_because?: ChatPlanWithdrawal;
  /** D-410 part 5d, step 3b — the owner's ask it is, when it was asked outside a held write (an order's action): what
   *  withdrawing it closes. */
  readonly ask_id?: string;
}

/** D-410 slice 10 — where a Notify first item is (§4.1, §15.5). `waiting`: a call held for its time, its notice out once
 *  it has an `ask_id`, its time (`due_at`) counted from then. `going`: its time came, nobody stopped it, and it is let
 *  go; `went` once its go settled. `asking`: it asks instead, its hold's own ask being raised; `asked` once that is out.
 *  `stopping`, then `stopped`: the owner stopped it. `withdrawn`: its case was taken over, or answered by the owner.
 *  `ended`: its hold ended some other way first (gone, or answered elsewhere). */
export const AI_AUTOMATION_NOTIFY_STATES = [
  'waiting', 'going', 'went', 'asking', 'asked', 'stopping', 'stopped', 'withdrawing', 'withdrawn', 'ended',
] as const;
export type AiAutomationNotifyState = (typeof AI_AUTOMATION_NOTIFY_STATES)[number];

/** D-410 slice 10 — one Notify first item: a call of an automation's held for its time (§4.1). */
export interface AiAutomationNotifyItem {
  readonly hold_run_id: string;
  readonly dish_id: string;
  readonly case_id: string;
  readonly checkpoint_id: string;
  /** How long it waits once its notice is out. */
  readonly wait_ms: number;
  /** D-410 slice 10 — when the owner is told (§4.1): `short_wait`, by a notice of its own at once; `your_day` or
   *  `close_the_day`, in that message, which carries its notice, its time counted once the message reached them. */
  readonly timing: NotifyFirstTiming;
  /** D-410 slice 10, step 2d — when it must have gone by, if it must (§4.1; the owner, 2026-12-08: a booking's
   *  start): once its wait would end past this, its notice does not go, nor does a message carry it; it asks instead.
   *  Null: none. */
  readonly deadline_at: number | null;
  /** When it goes: set as its notice goes out. */
  readonly due_at: number | null;
  /** Its notice, an ask answered Stop or Stop all. */
  readonly ask_id: string | null;
  readonly state: AiAutomationNotifyState;
  /** When the worker looks at it next: null once there is nothing left to do. */
  readonly next_at: number | null;
  readonly created_at: number;
  readonly updated_at: number;
}

interface ActionRow {
  action_id: string; case_id: string; dish_id: string; session_id: string; turn_id: string; tool_name: string;
  decision: string; cell: string; rehearsal: number; grid: string; hold_run_id: string | null; args_hash: string;
  outcome: string | null; decided_at: number; settled_at: number | null; settles: string | null;
  corrected_at?: number | null;
  approved_with?: string | null;
  withdrawn_because?: string | null;
  ask_id?: string | null;
}

/** D-410 slice 7 — a key's row (`ai_automation_learn_keys`). */
interface LearnKeyRow {
  dish_id: string; key_hash: string; atom: string | null; tool_name: string; action_rank: number; incident_rank: string;
  term: string | null; seen_at: number; reset_at: number | null; learned_at: number | null; lapses_at: number | null;
  ended_at: number | null; end_reason: string | null; taught_by: string | null;
}

/** The asks a rule keeps as the ones that taught it, at most. */
const LEARN_TAUGHT_BY_KEPT = 50;

/** D-410 slice 7, part 3 — a live rule, as the automation's page and Contracts list it: its key's call opened (null when
 *  it cannot be: the vault locked, or locked when the key was first seen), its ranks, and the asks that taught it. */
export interface AiAutomationLearnedRow {
  readonly dish_id: string;
  readonly key_hash: string;
  readonly atom: AiAutomationLearnAtom | null;
  readonly tool_name: string;
  readonly action_rank: number;
  readonly incident_rank: string;
  readonly term: string | null;
  readonly learned_at: number;
  readonly lapses_at: number;
  /** The asks that taught it, oldest first, by id. */
  readonly taught_by: readonly string[];
}

const textList = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.every((item) => typeof item === 'string') ? value as string[] : undefined;

/** A key's call as it was sealed, or null for anything that is not one: never read as something it does not say. */
const learnAtomOf = (value: unknown): AiAutomationLearnAtom | null => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const atom = value as Record<string, unknown>;
  if (typeof atom.op !== 'string' || (atom.recipient !== undefined && typeof atom.recipient !== 'string')) return null;
  if (atom.answer === undefined) {
    return { op: atom.op, ...(atom.recipient !== undefined ? { recipient: atom.recipient as string } : {}) };
  }
  const answer = atom.answer !== null && typeof atom.answer === 'object' ? atom.answer as Record<string, unknown> : {};
  const notes = textList(answer.notes);
  const lookups = textList(answer.lookups);
  return notes === undefined || lookups === undefined ? null : { op: atom.op, answer: { notes, lookups } };
};

/** The asks a rule keeps as the ones that taught it (`taught_by`), by id. */
const taughtByOf = (text: string | null): string[] => {
  if (text === null) return [];
  try {
    return textList(JSON.parse(text) as unknown) ?? [];
  } catch {
    return [];
  }
};

const readGrid = (text: string): GridDecision | undefined => {
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed !== null && typeof parsed === 'object' && isGridCell((parsed as { cell?: unknown }).cell)
      ? parsed as GridDecision : undefined;
  } catch {
    return undefined;
  }
};

const toAction = (row: ActionRow): AiAutomationAction => {
  const grid = readGrid(row.grid);
  return {
    action_id: row.action_id, case_id: row.case_id, dish_id: row.dish_id, session_id: row.session_id, turn_id: row.turn_id,
    tool_name: row.tool_name, ...(grid !== undefined ? { grid } : {}),
    decision: row.decision === 'run' || row.decision === 'refuse' ? row.decision : 'ask',
    ...(row.hold_run_id !== null ? { hold_run_id: row.hold_run_id } : {}), args_hash: row.args_hash,
    ...(row.settles !== null && row.settles !== undefined ? { settles: row.settles } : {}),
    ...(isActionOutcome(row.outcome) ? { outcome: row.outcome } : {}), decided_at: row.decided_at,
    ...(row.settled_at !== null ? { settled_at: row.settled_at } : {}),
    ...(typeof row.corrected_at === 'number' ? { corrected_at: row.corrected_at } : {}),
    ...(typeof row.approved_with === 'string' ? { approved_with: row.approved_with } : {}),
    // Written only with a withdrawal (`settleAction`).
    ...(isChatPlanWithdrawal(row.withdrawn_because) ? { withdrawn_because: row.withdrawn_because } : {}),
    ...(typeof row.ask_id === 'string' ? { ask_id: row.ask_id } : {}),
  };
};

type NotifyRow = Omit<AiAutomationNotifyItem, 'state' | 'timing'> & { readonly state: string; readonly timing: string };
const isNotifyState = (value: string): value is AiAutomationNotifyState =>
  (AI_AUTOMATION_NOTIFY_STATES as readonly string[]).includes(value);
/** A row read back: a state this build does not know is read as ended, so the worker leaves it alone; a timing it does
 *  not know, as the short wait's, so its own notice goes at once. */
const toNotifyItem = (row: NotifyRow): AiAutomationNotifyItem => {
  const timing = isNotifyFirstTiming(row.timing) ? row.timing : 'short_wait';
  return isNotifyState(row.state) ? { ...row, timing, state: row.state } : { ...row, timing, state: 'ended', next_at: null };
};

/** A thread claimed for an automation: its key (`mailThreadLinkKey`), the automation's dish, and the case's sender. */
export interface AiAutomationClaim {
  readonly thread_key: string;
  readonly dish_id: string;
  readonly sender: string;
  readonly slug: string;
  readonly thread_id: string | null;
  /** D-410 slice 12e, its sixth part — the email passed its sender check: only then may its sender's address join a new
   *  thread to the tenant's request whose contractor they are. */
  readonly sender_passed?: boolean;
}

export type AiAutomationMessageState = 'waiting' | 'queued' | 'dropped';

/** D-410 slice 12e, its third part — a contractor's answer in the thread Recued's email opened, waiting for its own pass
 *  (ruling 34), then read (`done`) or not worked (`dropped`). */
export interface AiAutomationContractorReply {
  readonly dish_id: string;
  readonly slug: string;
  readonly record_id: string;
  readonly case_id: string;
  readonly state: 'waiting' | 'done' | 'dropped';
  readonly attempts: number;
  readonly next_at: number;
  readonly reason: string | null;
  readonly created_at: number;
  readonly updated_at: number;
}

export interface AiAutomationMessage {
  readonly dish_id: string;
  readonly slug: string;
  readonly record_id: string;
  readonly case_id: string;
  readonly state: AiAutomationMessageState;
  readonly attempts: number;
  readonly next_at: number;
  readonly turn_id: string | null;
  readonly reason: string | null;
  readonly created_at: number;
  readonly updated_at: number;
  /** Slice 4a — when it got its answer: the case's reply, or the owner's own in the thread. Null while it has none. */
  readonly answered_at: number | null;
  /** Slice 4a — waiting again since the owner handed the case back, rated and stepped once already: worked as a new
   *  one, without its rating or its step a second time (1), or as any new message (0). */
  readonly again: number;
  /** D-410 slice 10 — the email whose turn last carried it, as `<slug>/<record_id>`: its own reply was withdrawn when the
   *  customer wrote again, so that turn was given it to answer too (§4.1). Null while no turn has. */
  readonly carried_by: string | null;
  /** 2026-12-27 — when its own turn began (`turnBegan`), which may be long after it was queued. Null until then. */
  readonly begun_at: number | null;
}

/** Slice 4a — a case whose view changed: its rank, its life or its log (the cases bus kind, §15.5). */
export interface AiAutomationCaseChange {
  readonly case_id: string;
  readonly dish_id: string;
  readonly chat_session_id: string | null;
}

interface CaseRow {
  thread_key: string; dish_id: string; case_id: string; sender_key: string; rank: string; rated_max: string | null;
  forged: number; state: string; chat_session_id: string | null; ciphertext: string | null; created_at: number; updated_at: number;
  life: string | null; timer_at: number | null; reapproval: string | null;
}

const lifeOfRow = (raw: string | null): AiAutomationCaseLife => {
  if (raw === null) return newSupportCaseLife();
  try { return parseAiAutomationCaseLife(JSON.parse(raw)); } catch { return newSupportCaseLife(); }
};

const hash = (value: string): string => createHash('sha256').update(value).digest('hex');

/** D-410 slice 10 — what the digest counts of an automation's log, in a span: what went on its own, by column from 2
 *  and never in rehearsal, as its cell or a learned rule let it run (2026-12-25 — not one that then failed, or became a
 *  draft) or as Notify first's call went at its time; and the
 *  calls its grid refused (a pause, or the owner holding the case, is no refusal). Each is one condition over
 *  `ai_automation_actions` as `a` names it, its `?`s the span's from and to, as often as `DIGEST_LOG_SPAN_PARAMS` says.
 *  The digest counts these, and its link shows them (slice 10, its third step's third part), so they cannot drift. */
const digestLogCounted = (a: string): Readonly<Record<AiAutomationLogCountedKind, string>> => ({
  on_its_own: `${a}rehearsal=0 AND json_extract(${a}grid,'$.action_rank')>=2 AND ((${a}decision='run' AND ${a}outcome='auto' AND ${a}decided_at>?`
    + ` AND ${a}decided_at<=?) OR (${a}outcome='went' AND ${a}settled_at>? AND ${a}settled_at<=?))`,
  refused: `${a}decision='refuse' AND json_extract(${a}grid,'$.paused') IS NULL AND json_extract(${a}grid,'$.held') IS NULL`
    + ` AND ${a}decided_at>? AND ${a}decided_at<=?`,
});
/** How many times each condition reads its span's from and to. */
const DIGEST_LOG_SPAN_PARAMS: Readonly<Record<AiAutomationLogCountedKind, number>> = { on_its_own: 2, refused: 1 };
const digestLogParams = (kind: AiAutomationLogCountedKind, from: number, to: number): number[] =>
  Array.from({ length: DIGEST_LOG_SPAN_PARAMS[kind] }, () => [from, to]).flat();
/** The sender's key: their bare address, hashed, so an open case can be found by sender without keeping the address
 *  in the clear. */
export const aiAutomationSenderKey = (address: string): string => hash(`ai-automation-sender:${address.trim().toLowerCase()}`);

const toCase = (row: CaseRow): AiAutomationCase => ({
  thread_key: row.thread_key,
  dish_id: row.dish_id,
  case_id: row.case_id,
  sender_key: row.sender_key,
  rank: isIncidentRank(row.rank) ? row.rank : 'critical',
  ...(row.rated_max !== null && isIncidentRank(row.rated_max) ? { rated_max: row.rated_max } : {}),
  forged: row.forged === 1,
  state: row.state === 'closed' ? 'closed' : 'open',
  life: lifeOfRow(row.life),
  ...(row.timer_at !== null ? { timer_at: row.timer_at } : {}),
  chat_session_id: row.chat_session_id,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

/** How each table is kept (D-403, §15.6). A case lives under its Chat's key: the owner's delete of the Chat, or D-403's
 *  purge of old conversations, takes the case and its messages with it and frees the thread, and that purge keeps a
 *  Chat while one of its case's messages waits for its turn, or its case's timer runs (`storage/conversations-purge.ts`).
 *  A case's life is a few counts, times and flags, no words of the sender's, so it is kept in the clear. A case not yet given
 *  its Chat, and the senders an automation has answered (a row a sender), go with the dish (`forgetDish`). The action log
 *  goes with its case or its dish, and so does the group an ask was approved with (`approved_with`), one of its columns.
 *  No table here holds a file. ⚠ Needs the chat tables in the same database: a case names its Chat only once it exists. */
export const createAiAutomationStore = (
  db: Database.Database, codec: PreapprovalCodec, now: () => number = Date.now,
  options: {
    /** Slice 4a — told after each change to what a case shows its owner. A listener that throws changes nothing. */
    readonly caseSteps?: (dish: string) => CaseStepSource | undefined;
    readonly stepsChanged?: () => void;
    readonly onCaseChanged?: (change: AiAutomationCaseChange) => void;
    /** D-410 slice 10 — told after each Notify first item kept, told to its owner, moved, or forgotten with its
     *  automation: what waits to go changed (Today, §17.1). By its automation alone. A listener that throws changes
     *  nothing. */
    readonly onWaitingChanged?: (change: { readonly dish_id: string }) => void;
  } = {},
) => {
  db.exec(`CREATE TABLE IF NOT EXISTS ai_automation_cases (
    thread_key TEXT PRIMARY KEY,
    dish_id TEXT NOT NULL,
    case_id TEXT NOT NULL UNIQUE,
    sender_key TEXT NOT NULL,
    rank TEXT NOT NULL,
    rated_max TEXT,
    forged INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'open',
    chat_session_id TEXT REFERENCES chat_sessions(session_id) ON DELETE CASCADE,
    ciphertext TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ai_automation_cases_updated ON ai_automation_cases(dish_id, updated_at, case_id);
  CREATE INDEX IF NOT EXISTS ai_automation_cases_sender ON ai_automation_cases(dish_id, sender_key, state);
  CREATE TABLE IF NOT EXISTS ai_automation_messages (
    dish_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    record_id TEXT NOT NULL,
    case_id TEXT NOT NULL REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE,
    state TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL,
    turn_id TEXT,
    reason TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (dish_id, slug, record_id)
  );
  CREATE INDEX IF NOT EXISTS ai_automation_messages_case ON ai_automation_messages(case_id, created_at);
  CREATE INDEX IF NOT EXISTS ai_automation_messages_due ON ai_automation_messages(state, next_at);
  CREATE TABLE IF NOT EXISTS ai_automation_answered (
    dish_id TEXT NOT NULL,
    sender_key TEXT NOT NULL,
    answered_at INTEGER NOT NULL,
    PRIMARY KEY (dish_id, sender_key)
  );
  CREATE TABLE IF NOT EXISTS ai_automation_actions (
    action_id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE,
    dish_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    turn_id TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    decision TEXT NOT NULL,
    cell TEXT NOT NULL,
    rehearsal INTEGER NOT NULL DEFAULT 0,
    grid TEXT NOT NULL,
    hold_run_id TEXT UNIQUE,
    args_hash TEXT NOT NULL,
    outcome TEXT,
    decided_at INTEGER NOT NULL,
    settled_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS ai_automation_actions_dish ON ai_automation_actions(dish_id, decided_at);
  CREATE INDEX IF NOT EXISTS ai_automation_actions_case ON ai_automation_actions(case_id, outcome);
  CREATE TABLE IF NOT EXISTS ai_automation_learn_keys (
    dish_id TEXT NOT NULL,
    key_hash TEXT NOT NULL,
    atom TEXT,
    tool_name TEXT NOT NULL,
    action_rank INTEGER NOT NULL,
    incident_rank TEXT NOT NULL,
    term TEXT,
    seen_at INTEGER NOT NULL,
    reset_at INTEGER,
    learned_at INTEGER,
    lapses_at INTEGER,
    ended_at INTEGER,
    end_reason TEXT,
    taught_by TEXT,
    PRIMARY KEY (dish_id, key_hash)
  );
  CREATE TABLE IF NOT EXISTS ai_automation_action_keys (
    action_id TEXT NOT NULL REFERENCES ai_automation_actions(action_id) ON DELETE CASCADE,
    dish_id TEXT NOT NULL,
    key_hash TEXT NOT NULL,
    teaches INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (action_id, key_hash)
  );
  CREATE INDEX IF NOT EXISTS ai_automation_action_keys_key ON ai_automation_action_keys(dish_id, key_hash);
  CREATE TABLE IF NOT EXISTS ai_automation_turn_reads (
    turn_id TEXT NOT NULL,
    dish_id TEXT NOT NULL,
    case_id TEXT NOT NULL REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    ref TEXT NOT NULL,
    read_at INTEGER NOT NULL,
    PRIMARY KEY (turn_id, kind, ref)
  );
  CREATE INDEX IF NOT EXISTS ai_automation_turn_reads_case ON ai_automation_turn_reads(case_id);`);
  // Slice 4a — the case's life, added to a table slice 3 may already have made (unreleased, but on dev servers). A
  // case without one is a new support case, open.
  const caseColumns = new Set((db.prepare('PRAGMA table_info(ai_automation_cases)').all() as Array<{ name: string }>).map((column) => column.name));
  if (!caseColumns.has('life')) db.exec('ALTER TABLE ai_automation_cases ADD COLUMN life TEXT');
  if (!caseColumns.has('handed_over')) db.exec('ALTER TABLE ai_automation_cases ADD COLUMN handed_over INTEGER NOT NULL DEFAULT 0');
  if (!caseColumns.has('reapproval')) db.exec('ALTER TABLE ai_automation_cases ADD COLUMN reapproval TEXT');
  if (!caseColumns.has('timer_at')) db.exec('ALTER TABLE ai_automation_cases ADD COLUMN timer_at INTEGER');
  // Slice 4a, part 1's fourth step — the reply's Settles: on tables earlier steps may already have made (unreleased).
  const columnsOf = (table: string): Set<string> =>
    new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((column) => column.name));
  if (!columnsOf('ai_automation_messages').has('answered_at')) db.exec('ALTER TABLE ai_automation_messages ADD COLUMN answered_at INTEGER');
  if (!columnsOf('ai_automation_actions').has('settles')) db.exec('ALTER TABLE ai_automation_actions ADD COLUMN settles TEXT');
  // Slice 4a, part 1's sixth step — a message waiting again after a hand back (unreleased, as above).
  if (!columnsOf('ai_automation_messages').has('again')) db.exec('ALTER TABLE ai_automation_messages ADD COLUMN again INTEGER NOT NULL DEFAULT 0');
  // Slice 4a, part 2's last step — the group an ask was approved in, with every ask of its kind (unreleased, as above).
  if (!columnsOf('ai_automation_actions').has('corrected_at')) db.exec('ALTER TABLE ai_automation_actions ADD COLUMN corrected_at INTEGER');
  db.exec(`CREATE TABLE IF NOT EXISTS ai_automation_limit_exclusions (
    case_id TEXT NOT NULL REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE,
    dish_id TEXT NOT NULL, at INTEGER NOT NULL, reason TEXT NOT NULL,
    PRIMARY KEY(case_id,at,reason)
  );
  CREATE INDEX IF NOT EXISTS ai_automation_excluded_time ON ai_automation_limit_exclusions(dish_id,at)`);
  if (!columnsOf('ai_automation_actions').has('approved_with')) db.exec('ALTER TABLE ai_automation_actions ADD COLUMN approved_with TEXT');
  // D-410 slice 10 — why an action was withdrawn (unreleased, as above).
  if (!columnsOf('ai_automation_actions').has('withdrawn_because')) db.exec('ALTER TABLE ai_automation_actions ADD COLUMN withdrawn_because TEXT');
  // D-410 part 5d, step 3b — the owner's ask an order's action is (unreleased, as above).
  if (!columnsOf('ai_automation_actions').has('ask_id')) db.exec('ALTER TABLE ai_automation_actions ADD COLUMN ask_id TEXT');
  // D-410 slice 10 — the email whose turn carried a message its own reply never answered (unreleased, as above).
  if (!columnsOf('ai_automation_messages').has('carried_by')) db.exec('ALTER TABLE ai_automation_messages ADD COLUMN carried_by TEXT');
  // 2026-12-27 — when a message's own turn began. One queued before the column was there counts as begun: nearly every such
  // turn is long over, and a reply to an email before it then asks the owner at its time, and is not lost.
  if (!columnsOf('ai_automation_messages').has('begun_at')) {
    db.exec(`ALTER TABLE ai_automation_messages ADD COLUMN begun_at INTEGER;
      UPDATE ai_automation_messages SET begun_at=updated_at WHERE state='queued'`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS ai_automation_cases_chat ON ai_automation_cases(chat_session_id) WHERE chat_session_id IS NOT NULL');
  db.exec('CREATE INDEX IF NOT EXISTS ai_automation_cases_timer ON ai_automation_cases(timer_at) WHERE timer_at IS NOT NULL');
  // D-410 slice 10 — Notify first's items (§4.1, §15.5): one per call held for its time, kept across a restart.
  db.exec(`CREATE TABLE IF NOT EXISTS ai_automation_notify_items (
    hold_run_id TEXT PRIMARY KEY,
    dish_id TEXT NOT NULL,
    case_id TEXT NOT NULL REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE,
    checkpoint_id TEXT NOT NULL,
    wait_ms INTEGER NOT NULL,
    timing TEXT NOT NULL DEFAULT 'short_wait',
    deadline_at INTEGER,
    due_at INTEGER,
    ask_id TEXT,
    state TEXT NOT NULL,
    next_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ai_automation_notify_items_next ON ai_automation_notify_items(next_at) WHERE next_at IS NOT NULL;
  CREATE INDEX IF NOT EXISTS ai_automation_notify_items_dish ON ai_automation_notify_items(dish_id, state);
  CREATE INDEX IF NOT EXISTS ai_automation_notify_items_case ON ai_automation_notify_items(case_id, state);`);
  // D-410 slice 10, step 2d — when an item is told; one kept before is the short wait's.
  if (!columnsOf('ai_automation_notify_items').has('timing')) {
    db.exec("ALTER TABLE ai_automation_notify_items ADD COLUMN timing TEXT NOT NULL DEFAULT 'short_wait'");
  }
  // Step 2d — when an item must have gone by; one kept before has none.
  if (!columnsOf('ai_automation_notify_items').has('deadline_at')) {
    db.exec('ALTER TABLE ai_automation_notify_items ADD COLUMN deadline_at INTEGER');
  }
  // D-410 slice 10, part 4 — each time an automation's Auto was switched on, with what its owner was shown (the review
  // they switched it on from), and when and why it went off (§8; the owner, 2026-12-11).
  db.exec(`CREATE TABLE IF NOT EXISTS ai_automation_auto_switches (
    dish_id TEXT NOT NULL,
    on_at INTEGER NOT NULL,
    shown TEXT NOT NULL,
    off_at INTEGER,
    off_why TEXT,
    PRIMARY KEY (dish_id, on_at)
  )`);
  // D-410 slice 10 — how each case ended, for the digest (§8, §7): `resolved` (support; `unconfirmed` while it closed 7
  // quiet days after a fix went out, with no confirmation from the customer), `escalated` (its playbook handed it to the
  // owner) and `lead` (sales). One row per case and end, at the last time the case ended so: a case that reopens and
  // ends the same way again counts again in a later digest, and never twice in one. D-410 slice 12a — and an outreach
  // case's: `no_answer` after its last follow-up, or `follow_up_unsent` when the follow-up it waited on never went.
  // D-410 slice 12e, its eighth part — and a tenant's repair: `repair_reported`, `repair_contractor_asked` and
  // `repair_done`; and a rent case's reminder gone, `rent_reminded`.
  db.exec(`CREATE TABLE IF NOT EXISTS ai_automation_case_ends (
    case_id TEXT NOT NULL REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE,
    dish_id TEXT NOT NULL,
    end_kind TEXT NOT NULL,
    unconfirmed INTEGER NOT NULL DEFAULT 0,
    ended_at INTEGER NOT NULL,
    PRIMARY KEY (case_id, end_kind)
  );
  CREATE INDEX IF NOT EXISTS ai_automation_case_ends_dish ON ai_automation_case_ends(dish_id, ended_at)`);
  // D-410 slice 12c — the owner's ask an errand case raised and nobody answered yet (ruling 30): one per case, kept so it
  // is withdrawn when the case moves on, a restart between included.
  db.exec(`CREATE TABLE IF NOT EXISTS ai_automation_errand_asks (
    case_id TEXT PRIMARY KEY REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE,
    dish_id TEXT NOT NULL,
    ask_id TEXT NOT NULL,
    asked_at INTEGER NOT NULL
  )`);
  // D-410 slice 12d, its second part — how far each store-orders automation has read each store (ruling 31): from when
  // it started (`since`: an order created before it opens no case), up to `read_to` (every order changed by then is
  // read), and, while a sweep catches up on more than it reads at once, the end of the window it reads next
  // (`catch_up_to`).
  // D-410 slice 12e, its third part — a tenant's request's contractor's thread, and their answers in it (ruling 34).
  // Its sixth part — `by_address`: a thread the contractor started, joined by their address alone; and the new emails of
  // a contractor Recued asked about two or more open repairs, which it told the owner of once each.
  db.exec(`CREATE TABLE IF NOT EXISTS ai_automation_case_threads (
    reconciliation_id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE,
    dish_id TEXT NOT NULL,
    thread_key TEXT UNIQUE,
    repair_at INTEGER NOT NULL,
    contractor_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    by_address INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS ai_automation_contractor_unplaced (
    dish_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    record_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (dish_id, slug, record_id)
  );
  CREATE TABLE IF NOT EXISTS ai_automation_contractor_replies (
    dish_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    record_id TEXT NOT NULL,
    case_id TEXT NOT NULL REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE,
    state TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL,
    reason TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (dish_id, slug, record_id)
  );
  CREATE INDEX IF NOT EXISTS ai_automation_contractor_replies_due ON ai_automation_contractor_replies(state, next_at)`);
  // On a table its third part may already have made (unreleased, but on dev servers).
  if (!columnsOf('ai_automation_case_threads').has('by_address')) {
    db.exec('ALTER TABLE ai_automation_case_threads ADD COLUMN by_address INTEGER NOT NULL DEFAULT 0');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS ai_automation_store_order_reads (
    dish_id TEXT NOT NULL,
    connection TEXT NOT NULL,
    since INTEGER NOT NULL,
    read_to INTEGER NOT NULL,
    catch_up_to INTEGER,
    PRIMARY KEY (dish_id, connection)
  )`);
  // D-410 ruling 33 — how far the paid orders' sweep has read a Stripe connection's disputes: every dispute created by
  // `read_to` was read. A connection read first starts at that read: a dispute from before it is told to no case.
  db.exec(`CREATE TABLE IF NOT EXISTS ai_automation_order_dispute_reads (
    connection TEXT PRIMARY KEY,
    read_to INTEGER NOT NULL
  )`);
  // D-410 slice 12g, its second part — how far an automation has read its YouTube channel's comments: it started at
  // `since` (a comment posted before it opens no case), and its last sweep read to `read_to`.
  db.exec(`CREATE TABLE IF NOT EXISTS ai_automation_comment_reads (
    dish_id TEXT NOT NULL,
    connection TEXT NOT NULL,
    since INTEGER NOT NULL,
    read_to INTEGER NOT NULL,
    PRIMARY KEY (dish_id, connection)
  )`);
  if (!columnsOf('ai_automation_comment_reads').has('discord_after')) {
    db.exec('ALTER TABLE ai_automation_comment_reads ADD COLUMN discord_after TEXT');
  }
  // …and what a read told a comment's case, in the order it was posted: a commenter's comment, its author and its words
  // sealed, waiting to be rated and answered; or the channel's own reply, made at YouTube. Each goes with its case.
  db.exec(`CREATE TABLE IF NOT EXISTS ai_automation_comments (
    dish_id TEXT NOT NULL,
    case_id TEXT NOT NULL REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE,
    comment_id TEXT NOT NULL,
    by_whom TEXT NOT NULL,
    posted_at INTEGER NOT NULL,
    ciphertext TEXT,
    state TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (case_id, comment_id)
  );
  CREATE INDEX IF NOT EXISTS ai_automation_comments_message ON ai_automation_comments(dish_id, comment_id);
  CREATE INDEX IF NOT EXISTS ai_automation_comments_waiting ON ai_automation_comments(state, posted_at)`);
  // A reply can be approved long after the question on its card. Keep that question's ID too,
  // since a follow-up may have exactly the same posting time.
  if (!columnsOf('ai_automation_comments').has('answered_through')) {
    db.exec('ALTER TABLE ai_automation_comments ADD COLUMN answered_through INTEGER');
  }
  if (!columnsOf('ai_automation_comments').has('answered_comment_id')) {
    db.exec('ALTER TABLE ai_automation_comments ADD COLUMN answered_comment_id TEXT');
  }
  /** D-410 slice 10 — what a step ended, kept for the digest (§8): a support case resolved, a case its playbook
   *  escalated, a sales case that became a lead; and a case that closed without the customer's confirmation, then had
   *  it, kept as confirmed. D-410 slice 12a — an outreach case closed with no answer (§7.5). D-410 slice 12e, its eighth
   *  part — a tenant's repair reported, sent to its contractor and done, a rent reminder gone, and a tenant's case handed
   *  over. Inside the step's transaction. */
  const keepEnds = (case_id: string, dish_id: string, before: AiAutomationCaseLife, stepped: AiAutomationCaseStep): void => {
    const after = stepped.life;
    type EndKind = 'resolved' | 'escalated' | 'lead' | 'no_answer' | 'follow_up_unsent' | 'errand_paid' | 'errand_kept'
      | 'errand_cancelled' | 'repair_reported' | 'repair_contractor_asked' | 'repair_done' | 'rent_reminded';
    const end = (kind: EndKind, unconfirmed = false): void => {
      db.prepare(`INSERT INTO ai_automation_case_ends (case_id,dish_id,end_kind,unconfirmed,ended_at) VALUES (?,?,?,?,?)
        ON CONFLICT(case_id,end_kind) DO UPDATE SET unconfirmed=excluded.unconfirmed, ended_at=excluded.ended_at`)
        .run(case_id, dish_id, kind, unconfirmed ? 1 : 0, now());
    };
    // Handed to the owner as its step hands it over (D-410 slice 12e, its eighth part; it was counted as the case
    // escalated): every escalation does, and so does a playbook with no escalated state of its own (an invoice disputed,
    // unread or overdue; an errand not paid after its last ask; the owner's no to a store's order or a tenant's request;
    // a rent case's tenant who says they paid, asks for time, disputes it or reports a repair). Never a case the owner
    // holds already, to whom an escalation hands nothing (`escalate`), nor the owner taking a case over (`take_over`).
    if (stepped.effects.includes('hand_over')) end('escalated');
    // …a tenant's repair: handed to the owner (`repair`), sent to its contractor (a new `contractor_asked_at`, which only
    // Recued's email gone to them sets; the owner's "Not this one" to a day keeps it as it was), done as it closes.
    if (after.playbook === 'tenant_request') {
      if (stepped.repair === true) end('repair_reported');
      const asked_at = before.playbook === 'tenant_request' ? before.contractor_asked_at : undefined;
      if (after.contractor_asked_at !== undefined && after.contractor_asked_at !== asked_at) end('repair_contractor_asked');
      if (after.state === 'done' && after.closed && !before.closed) end('repair_done');
    }
    // …and a rent reminder gone.
    if (after.playbook === 'rent' && before.playbook === 'rent' && after.reminders > before.reminders) end('rent_reminded');
    if (stepped.lead === true) end('lead');
    // No answer after its last follow-up; or, kept apart, closed because the follow-up its turn was asked for never
    // went (`reminded` as it closed), which the digest must not say as one nobody answered.
    if (after.playbook === 'outreach' && after.state === 'no_answer'
      && before.playbook === 'outreach' && before.state !== 'no_answer') {
      end(before.reminded === true ? 'follow_up_unsent' : 'no_answer');
    }
    // D-410 slice 12c — an errand's end as it closes: a bill paid, a renewal kept, a subscription its company confirmed
    // cancelled. One closed any other way (its date came, closed elsewhere) is not counted: the digest says what happened.
    if (after.playbook === 'errand' && before.playbook === 'errand' && after.closed && !before.closed) {
      if (after.state === 'paid') end('errand_paid');
      else if (after.state === 'kept') end('errand_kept');
      else if (after.state === 'cancelled') end('errand_cancelled');
    }
    // Resolved as it closes: a case the owner holds keeps its state when the customer writes again, so the state alone
    // would not tell its second resolution from its first.
    const resolved = (life: AiAutomationCaseLife): boolean => life.playbook === 'support' && life.state === 'resolved' && life.closed;
    if (after.playbook !== 'support' || !resolved(after)) return;
    if (!resolved(before)) end('resolved', after.resolved_unconfirmed === true);
    else if (before.playbook === 'support' && before.resolved_unconfirmed === true && after.resolved_unconfirmed !== true) {
      db.prepare("UPDATE ai_automation_case_ends SET unconfirmed=0 WHERE case_id=? AND end_kind='resolved'").run(case_id);
    }
  };

  const caseByThread = (thread_key: string): AiAutomationCase | null => {
    const row = db.prepare('SELECT * FROM ai_automation_cases WHERE thread_key=?').get(thread_key) as CaseRow | undefined;
    return row ? toCase(row) : null;
  };
  const openComment = async (row: { comment_id: string; posted_at: number; ciphertext: string | null }): Promise<CommentRead | null> => {
    const opened = row.ciphertext === null ? null : await codec.open(row.ciphertext) as { author?: unknown; text?: unknown } | null;
    const author = commentAuthorOf(opened?.author);
    if (author === null || typeof opened?.text !== 'string') return null;
    return { comment_id: row.comment_id, author, text: opened.text, published_at: row.posted_at };
  };

  const resetLearning = (action_id: string, reason: 'denied' | 'failed' | 'wrong_call', at: number = now()): string[] => {
    return db.transaction((): string[] => {
      const action = db.prepare('SELECT * FROM ai_automation_actions WHERE action_id=?').get(action_id) as ActionRow | undefined;
      if (action === undefined) return [];
      const keys = db.prepare('SELECT key_hash FROM ai_automation_action_keys WHERE action_id=?')
        .all(action_id) as Array<{ key_hash: string }>;
      const ended: string[] = [];
      for (const { key_hash } of keys) {
        const row = ensureLearnKey(action, key_hash, at);
        if (learnedLive(row, at)) {
          db.prepare('UPDATE ai_automation_learn_keys SET ended_at=?, end_reason=? WHERE dish_id=? AND key_hash=?')
            .run(at, reason, action.dish_id, key_hash);
          ended.push(key_hash);
        }
        db.prepare('UPDATE ai_automation_learn_keys SET reset_at=? WHERE dish_id=? AND key_hash=?').run(at, action.dish_id, key_hash);
      }
      return ended;
    })();
  };

  // Count the incident and the affected work against current limits. Neither day should raise future limits.
  const excludeDay = (case_id: string, dish_id: string, at: number, reason: 'correction' | 'dispute' | 'reversal'): void => {
    db.prepare('INSERT OR IGNORE INTO ai_automation_limit_exclusions (case_id,dish_id,at,reason) VALUES (?,?,?,?)')
      .run(case_id, dish_id, at, reason);
  };

  /** Call inside the transaction that records the event. Publish the case only after it commits. */
  const caseSteps = createCaseSteps(db, now, options.caseSteps);
  const stepInTransaction = (
    case_id: string, event: AiAutomationCaseEvent, settings: AiAutomationCaseStepSettings = {},
  ): AiAutomationCaseStep | null => {
    const row = db.prepare('SELECT * FROM ai_automation_cases WHERE case_id=?').get(case_id) as CaseRow | undefined;
    if (row === undefined) return null;
    const before = lifeOfRow(row.life);
    const next = stepAiAutomationCase(before, event, settings);
    // A new email or an ordinary reply may leave the same reminder waiting. Its short approval retry
    // must survive those events. A timer itself advances or restores the normal schedule.
    const reminder = next.life.playbook === 'getting_paid' || next.life.playbook === 'rent';
    const retired = reminder && (!next.life.reminded || next.life.handed_over || next.effects.includes('withdraw'));
    const scheduled = aiAutomationCaseNextTimerAt(next.life);
    const timer_at = reminder && !retired && !next.life.closed && event.kind !== 'timer'
      && row.reapproval !== null && row.timer_at !== null ? Math.min(row.timer_at, scheduled ?? row.timer_at) : scheduled;
    db.prepare('UPDATE ai_automation_cases SET life=?, state=?, handed_over=?, timer_at=?, updated_at=? WHERE case_id=?')
      .run(JSON.stringify(next.life), next.life.closed ? 'closed' : 'open', next.life.handed_over ? 1 : 0,
        timer_at ?? null, now(), case_id);
    if (row.reapproval !== null && (next.life.closed || retired)) {
      db.prepare('UPDATE ai_automation_cases SET reapproval=NULL WHERE case_id=?').run(case_id);
    }
    const after = next.life;
    const disputed = (after.state === 'disputed' && before.state !== 'disputed')
      || (after.playbook === 'store_order' && after.dispute !== undefined && before.playbook === 'store_order' && before.dispute === undefined);
    const reversed = after.state === 'refunded' && before.state !== 'refunded';
    if (disputed || reversed) {
      const reason = disputed ? 'dispute' : 'reversal';
      excludeDay(case_id, row.dish_id, event.at, reason);
      // A chargeback can arrive long after delivery. Exclude this case's prior work in the history window too.
      db.prepare(`INSERT OR IGNORE INTO ai_automation_limit_exclusions (case_id,dish_id,at,reason)
        SELECT case_id,dish_id,decided_at,? FROM ai_automation_actions WHERE case_id=? AND decided_at>=?
        AND (outcome='auto' OR outcome='went') AND rehearsal=0 AND json_extract(grid,'$.action_rank')>=2`)
        .run(reason, case_id, now() - (AI_AUTOMATION_LIMIT_HISTORY_DAYS + 1) * 86_400_000);
    }
    if ((event.kind==='take_over' || event.kind==='hand_back') && before.handed_over!==next.life.handed_over)
      evidence.recordEvent(row.dish_id,case_id,event.kind);
    // Only an incoming message completes a measured wait. A second send, quiet close or
    // handoff may change the timer without any customer response. Booking has no waiting_since.
    if (event.kind === 'message') evidence.recordEvent(row.dish_id,case_id,'received');
    if (event.kind === 'reply_sent' && !event.reminder && !next.life.closed && !next.life.handed_over)
      evidence.recordEvent(row.dish_id,case_id,'awaiting');
    if (!before.closed && next.life.closed) evidence.recordEvent(row.dish_id,case_id,'closed');
    keepEnds(case_id, row.dish_id, before, next);
    if (event.kind === 'message' || event.kind === 'reply_sent' || event.kind === 'take_over' || next.life.closed ||
        (event.kind === 'booking_made' && next.life.playbook === 'booking' && next.life.booking) ||
        (event.kind === 'no' && (event.cause === 'denied' || event.cause === 'stopped'))) live.retire(case_id);
    if (caseSteps.record(case_id, row.dish_id, before, event, next) && options.stepsChanged) queueMicrotask(options.stepsChanged);
    return next;
  };

  /** A receipt kept while locked still answers its question. A later read of that exact post
   *  can fill in the words, even behind the read position or after another question arrived. */
  const restoreReplyText = (case_id: string, posted: string, reply_to: string, sealed: string): boolean =>
    db.prepare(`UPDATE ai_automation_comments SET ciphertext=?, updated_at=?
      WHERE case_id=? AND comment_id=? AND by_whom='owner' AND answered_comment_id=? AND ciphertext IS NULL`)
      .run(sealed, now(), case_id, posted, reply_to).changes === 1;

  /** The furthest question answered, even if approvals arrived out of order. Break ties by intake
   *  order. Resolve the saved ID in this case each time so no SQLite row number has to be persisted.
   *  A direct reply or a legacy approval without a target ID covers questions known at the time
   *  of the reply, up to the posting time or the approval's saved answer time respectively. */
  const commentAnswer = (case_id: string) => {
    const last = db.prepare(`SELECT COALESCE(a.answered_through, a.posted_at) AS at,
        COALESCE(q.rowid, a.rowid) AS position
      FROM ai_automation_comments a LEFT JOIN ai_automation_comments q
        ON q.case_id=a.case_id AND q.comment_id=a.answered_comment_id AND q.by_whom='commenter'
      WHERE a.case_id=? AND a.by_whom='owner' ORDER BY at DESC, position DESC LIMIT 1`)
      .get(case_id) as { at: number; position: number } | undefined;
    return last ?? { at: 0, position: 0 };
  };

  const caseById = (case_id: string): AiAutomationCase | null => {
    const row = db.prepare('SELECT * FROM ai_automation_cases WHERE case_id=?').get(case_id) as CaseRow | undefined;
    return row ? toCase(row) : null;
  };
  /** D-410 slice 12b — an invoice's open getting-paid case, the newest if ever two were. */
  const gettingPaidCaseOf = (invoice_key: string): AiAutomationCase | null => {
    const row = db.prepare(`SELECT * FROM ai_automation_cases WHERE state='open' AND life IS NOT NULL AND json_valid(life)
      AND json_extract(life,'$.playbook')='getting_paid' AND json_extract(life,'$.invoice_key')=?
      ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(invoice_key) as CaseRow | undefined;
    return row ? toCase(row) : null;
  };
  /** D-410 slice 12e, its fourth part — a tenancy's open rent case, the newest if ever two were. */
  const rentCaseOf = (contract_id: string): AiAutomationCase | null => {
    const row = db.prepare(`SELECT * FROM ai_automation_cases WHERE state='open' AND life IS NOT NULL AND json_valid(life)
      AND json_extract(life,'$.playbook')='rent' AND json_extract(life,'$.contract_id')=?
      ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(contract_id) as CaseRow | undefined;
    return row ? toCase(row) : null;
  };
  /** D-410 slice 12c — the errand case of a commitment, the newest if ever two were, open or closed: a commitment has one
   *  case, ever. */
  const errandCaseOf = (commitment_key: string): AiAutomationCase | null => {
    const row = db.prepare(`SELECT * FROM ai_automation_cases WHERE life IS NOT NULL AND json_valid(life)
      AND json_extract(life,'$.playbook')='errand' AND json_extract(life,'$.commitment_key')=?
      ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(commitment_key) as CaseRow | undefined;
    return row ? toCase(row) : null;
  };
  const live = createLiveCaseStore(db, now, id => changed(id));
  const evidence = createPlaybookEvidence(db,codec,now,caseSteps);
  /** Slice 4a — tell the listener a case's view changed. Never throws: an announcement is not the change. */
  const changed = (case_id: string): void => {
    if (options.onCaseChanged === undefined) return;
    try {
      const row = db.prepare('SELECT dish_id, chat_session_id FROM ai_automation_cases WHERE case_id=?').get(case_id) as
        { dish_id: string; chat_session_id: string | null } | undefined;
      if (row !== undefined) options.onCaseChanged({ case_id, dish_id: row.dish_id, chat_session_id: row.chat_session_id });
    } catch { /* the announcement only */ }
  };
  /** D-410 slice 10 — what waits to go changed, of an automation's (Today). Never throws. */
  const waitingChanged = (dish_id: string): void => {
    if (options.onWaitingChanged === undefined) return;
    try { options.onWaitingChanged({ dish_id }); } catch { /* the announcement only */ }
  };
  /** D-410 slice 10 — a Notify first item moved: its case's view shows it (`waiting`), and so its card does; and so
   *  does what waits to go. */
  const itemChanged = (hold_run_id: string): void => {
    if (options.onCaseChanged === undefined && options.onWaitingChanged === undefined) return;
    try {
      const row = db.prepare('SELECT case_id, dish_id FROM ai_automation_notify_items WHERE hold_run_id=?')
        .get(hold_run_id) as { case_id: string; dish_id: string } | undefined;
      if (row === undefined) return;
      changed(row.case_id);
      waitingChanged(row.dish_id);
    } catch { /* the announcement only */ }
  };

  // ── D-410 slice 7 — learning per automation (ruling 24) ────────────────────────────────────────────────────────
  const learnKeyRow = (dish_id: string, key_hash: string): LearnKeyRow | undefined =>
    db.prepare('SELECT * FROM ai_automation_learn_keys WHERE dish_id=? AND key_hash=?').get(dish_id, key_hash) as LearnKeyRow | undefined;
  /** A rule is live from when it was learned until it lapses, 30 days on, unless it ended first. */
  const learnedLive = (row: LearnKeyRow | undefined, at: number): boolean =>
    row !== undefined && row.learned_at !== null && row.ended_at === null && row.lapses_at !== null && row.lapses_at > at;
  /** A key's approvals toward its next rule: asks that teach it, approved as they were, within the window, after its
   *  last reset and its last rule. A group approved together is one approval (ruling 14). */
  const approvalsOf = (dish_id: string, key_hash: string, row: LearnKeyRow | undefined, at: number):
    { readonly occasions: number; readonly action_ids: string[] } => {
    const since = Math.max(at - AI_AUTOMATION_LEARN_WINDOW_MS, row?.reset_at ?? Number.MIN_SAFE_INTEGER,
      row?.learned_at ?? Number.MIN_SAFE_INTEGER);
    const rows = db.prepare(`SELECT a.action_id, a.approved_with FROM ai_automation_action_keys k
      JOIN ai_automation_actions a ON a.action_id = k.action_id
      WHERE k.dish_id=? AND k.key_hash=? AND k.teaches=1 AND a.decision='ask' AND a.outcome='approved'
        AND a.settled_at > ? AND a.settled_at <= ? ORDER BY a.settled_at, a.rowid`)
      .all(dish_id, key_hash, since, at) as Array<{ action_id: string; approved_with: string | null }>;
    return {
      occasions: new Set(rows.map((one) => one.approved_with ?? one.action_id)).size,
      action_ids: rows.map((one) => one.action_id),
    };
  };
  /** A key's row, made from the action that carries it when the gate's note of it was lost: the rule still learns,
   *  and its call reads as one that could not be shown. */
  const ensureLearnKey = (action: ActionRow, key_hash: string, at: number): LearnKeyRow | undefined => {
    const kept = learnKeyRow(action.dish_id, key_hash);
    if (kept !== undefined) return kept;
    const grid = readGrid(action.grid);
    db.prepare(`INSERT OR IGNORE INTO ai_automation_learn_keys
      (dish_id,key_hash,atom,tool_name,action_rank,incident_rank,term,seen_at) VALUES (?,?,NULL,?,?,?,?,?)`)
      .run(action.dish_id, key_hash, action.tool_name, grid?.action_rank ?? 0, grid?.incident_rank ?? 'normal', grid?.term ?? null, at);
    return learnKeyRow(action.dish_id, key_hash);
  };

  const claimDetails = (input: AiAutomationClaim): AiAutomationCaseDetails =>
    ({ sender: input.sender, slug: input.slug, thread_id: input.thread_id, variables: {} });
  /** D-410 slice 12e, its sixth part — an automation's open tenant's requests whose repair, as it stands, Recued emailed
   *  this address about (ruling 34): its email went (the case is Contractor asked, or Visit booked since), or they
   *  answered it. One per case. */
  const contractorRepairsOf = (dish_id: string, sender: string): Array<{ readonly case_id: string; readonly repair_at: number }> => {
    const rows = db.prepare('SELECT case_id, repair_at FROM ai_automation_case_threads WHERE dish_id=? AND contractor_key=?')
      .all(dish_id, aiAutomationSenderKey(sender)) as Array<{ case_id: string; repair_at: number }>;
    const found = new Map<string, number>();
    for (const row of rows) {
      const held = caseById(row.case_id);
      if (held === null || held.life.playbook !== 'tenant_request' || held.life.closed) continue;
      if (held.life.reported_at !== row.repair_at) continue;
      if (held.life.state !== 'contractor_asked' && held.life.state !== 'booked' && held.life.contractor_heard !== true) continue;
      found.set(row.case_id, row.repair_at);
    }
    return [...found].map(([case_id, repair_at]) => ({ case_id, repair_at }));
  };
  const insertClaim = (input: AiAutomationClaim, sealed: string): { readonly holder: string; readonly case: AiAutomationCase } => {
    // D-410 slice 12e, its third part — a contractor's thread is its tenant's request's: no case opens on it.
    const joined = db.prepare('SELECT case_id FROM ai_automation_case_threads WHERE thread_key=?').get(input.thread_key) as
      { case_id: string } | undefined;
    const held = joined === undefined ? null : caseById(joined.case_id);
    if (held !== null) return { holder: held.dish_id, case: held };
    // Its sixth part — a thread no case holds yet, from an email that passed its sender check, whose sender Recued asked
    // about exactly one of this automation's open repairs, is that repair's: their answer in a new email of their own
    // (*recommended*), joined by their address alone (`by_address`). Every later email in it is the request's, as in
    // Recued's own thread. Two or more such repairs: the caller leaves the email to the owner before it claims.
    if (input.sender_passed === true && caseByThread(input.thread_key) === null) {
      const repairs = contractorRepairsOf(input.dish_id, input.sender);
      const only = repairs.length === 1 ? repairs[0] : undefined;
      if (only !== undefined) {
        db.prepare(`INSERT OR IGNORE INTO ai_automation_case_threads
          (reconciliation_id,case_id,dish_id,thread_key,repair_at,contractor_key,created_at,by_address) VALUES (?,?,?,?,?,?,?,1)`)
          .run(`by_address:${input.thread_key}`, only.case_id, input.dish_id, input.thread_key, only.repair_at,
            aiAutomationSenderKey(input.sender), now());
        const repair = caseById(only.case_id);
        if (repair !== null) return { holder: repair.dish_id, case: repair };
      }
    }
    const at = now();
    db.prepare(`INSERT OR IGNORE INTO ai_automation_cases
      (thread_key,dish_id,case_id,sender_key,rank,rated_max,forged,state,chat_session_id,ciphertext,created_at,updated_at,life)
      VALUES (?,?,?,?,'normal',NULL,0,'open',NULL,?,?,?,?)`)
      .run(input.thread_key, input.dish_id, `case_${randomUUID()}`, aiAutomationSenderKey(input.sender), sealed, at, at,
        JSON.stringify(newSupportCaseLife()));
    const found = caseByThread(input.thread_key)!;
    return { holder: found.dish_id, case: found };
  };

  /** The case's sealed details as stored; undefined when the case is gone. */
  const sealedOf = (case_id: string): { readonly ciphertext: string | null } | undefined =>
    db.prepare('SELECT ciphertext FROM ai_automation_cases WHERE case_id=?').get(case_id) as { ciphertext: string | null } | undefined;
  const opened = async (ciphertext: string | null): Promise<AiAutomationCaseDetails | null> =>
    ciphertext ? (await codec.open(ciphertext) as AiAutomationCaseDetails | null) ?? null : null;
  /** The case's sealed details, opened; null when the case has none or is gone. */
  const details = async (case_id: string): Promise<AiAutomationCaseDetails | null> => opened(sealedOf(case_id)?.ciphertext ?? null);

  /** D-410 slice 12b — how many times a writer reads a case's details again because another write came first. */
  const DETAILS_TRIES = 5;
  /** D-410 slice 12b — the one way a case's sealed details change once it is open. Opening and sealing them wait on the
   *  codec, so two writers can each read them before either writes (a reminder's copy landing back while a client's
   *  email is rated), and the later write would put back what the earlier one changed. So the details are written only
   *  over those read, in one transaction with the rest of the writer's work; a writer that finds them changed reads them
   *  again and makes its change again, and one that keeps finding them changed writes nothing and throws.
   *  `change`: the new details from those read (null when the case has none), or null to leave them as they are.
   *  `alongside`: the rest of the writer's work, told whether the details were written. Undefined when the case is gone. */
  const changeDetails = async <T>(
    case_id: string,
    change: (read: AiAutomationCaseDetails | null) => AiAutomationCaseDetails | null,
    alongside: (wrote: boolean) => T,
  ): Promise<{ readonly wrote: boolean; readonly result: T } | undefined> => {
    for (let tried = 0; tried < DETAILS_TRIES; tried += 1) {
      const read = sealedOf(case_id);
      if (read === undefined) return undefined;
      const next = change(await opened(read.ciphertext));
      const sealed = next === null ? null : await codec.seal(next);
      const landed = db.transaction((): { readonly wrote: boolean; readonly result: T } | 'gone' | 'changed' => {
        const now_sealed = sealedOf(case_id);
        if (now_sealed === undefined) return 'gone';
        if (now_sealed.ciphertext !== read.ciphertext) return 'changed';
        if (sealed !== null) db.prepare('UPDATE ai_automation_cases SET ciphertext=?, updated_at=? WHERE case_id=?').run(sealed, now(), case_id);
        return { wrote: sealed !== null, result: alongside(sealed !== null) };
      })();
      if (landed === 'gone') return undefined;
      if (landed !== 'changed') return landed;
    }
    throw new Error(`A case's details kept changing while they were written (${case_id}): nothing was written.`);
  };

  return {
    caseSteps, live, evidence,
    changeReminder(input: import('@recued/contracts').ChangeReminderRequest) {
      codec.assertUnlocked();
      const result=db.transaction(()=>{
        const reminder=caseSteps.changeReminder(input);
        evidence.recordEvent(input.automation_id,input.case_id,input.minutes===1440?'day':'two_days');
        return reminder;
      }).immediate();
      changed(input.case_id);
      if (options.stepsChanged) queueMicrotask(options.stepsChanged);
      return result;
    },
    assertUnlocked: (): void => codec.assertUnlocked(),
    caseByThread,
    caseById,
    hasPriorBooking(caseId: string): boolean {
      return !!db.prepare(`SELECT 1 FROM ai_automation_cases history JOIN ai_automation_cases current
        ON current.dish_id=history.dish_id AND current.sender_key=history.sender_key
        WHERE current.case_id=? AND current.forged=0 AND history.forged=0 AND history.case_id<>current.case_id
        AND json_extract(history.life,'$.playbook')='booking' AND json_extract(history.life,'$.booking.id') IS NOT NULL LIMIT 1`)
        .get(caseId);
    },
    /** Include cases without a Chat or a single action. Equal update times page by case id. */
    casesOf(dish: string, limit: number, cursor?: AutomationCaseCursor) {
      const query = 'SELECT case_id, chat_session_id, updated_at FROM ai_automation_cases WHERE dish_id=?';
      const order = ' ORDER BY updated_at DESC, case_id DESC LIMIT ?';
      return (cursor
        ? db.prepare(query + ' AND (updated_at, case_id) < (?, ?)' + order).all(dish, cursor.updated_at, cursor.case_id, limit)
        : db.prepare(query + order).all(dish, limit)) as Array<AutomationCaseCursor & { chat_session_id: string | null }>;
    },
    /** Read the retained events of a single case. Only the selected action rows need their grid opened.
     * A decision and a later settlement have separate positions. Equal timestamps page in a fixed order. */
    caseEvents(id: string, limit: number, cursor?: AutomationEventCursor) {
      const rows = db.prepare(`WITH events(at, position, kind, action, name, unconfirmed) AS (
        SELECT created_at, rowid*8, 'mail', NULL, NULL, 0 FROM ai_automation_messages WHERE case_id=@id
        UNION ALL SELECT created_at, rowid*8+1, CASE WHEN by_whom='owner' THEN 'owner_comment' ELSE 'comment' END,
          NULL, NULL, 0 FROM ai_automation_comments WHERE case_id=@id
        UNION ALL SELECT decided_at, rowid*8+2, 'action', action_id, NULL, 0 FROM ai_automation_actions WHERE case_id=@id
        UNION ALL SELECT settled_at, rowid*8+3, 'outcome', action_id, NULL, 0 FROM ai_automation_actions
          WHERE case_id=@id AND settled_at > decided_at AND outcome IS NOT NULL
        UNION ALL SELECT ended_at, rowid*8+4, 'milestone', NULL, end_kind, unconfirmed FROM ai_automation_case_ends WHERE case_id=@id
      ), page AS (
        SELECT * FROM events WHERE (at, position) < (@at, @position) ORDER BY at DESC, position DESC LIMIT @limit
      ) SELECT page.*, a.* FROM page LEFT JOIN ai_automation_actions a ON a.action_id=page.action
        ORDER BY page.at DESC, page.position DESC`).all({
          id, limit, at: cursor?.at ?? Number.MAX_SAFE_INTEGER, position: cursor?.position ?? Number.MAX_SAFE_INTEGER,
        }) as Array<AutomationEventCursor & ActionRow & { kind: AutomationCaseEvent['kind']; name: string; unconfirmed: number }>;
      return rows.map(row => {
        const { at, position, kind } = row;
        if (kind === 'action' || kind === 'outcome') return { at, position, kind, action: toAction(row) };
        if (kind === 'milestone') return { at, position, kind, name: row.name, unconfirmed: row.unconfirmed === 1 };
        return { at, position, kind };
      });
    },
    /** Slice 4a — the case a Chat is, if one is: a Chat is one thread's, and a thread one case's (§7). */
    caseByChat(chat_session_id: string): AiAutomationCase | null {
      const row = db.prepare('SELECT * FROM ai_automation_cases WHERE chat_session_id=? ORDER BY updated_at DESC LIMIT 1')
        .get(chat_session_id) as CaseRow | undefined;
      return row ? toCase(row) : null;
    },
    /** D-410 slice 4b — each case's Chat with its automation and whether the owner holds it, for the Chat list: every
     *  case's, or those whose Chat is among `chat_session_ids`. A Chat with two cases is the newer's, as `caseByChat`
     *  reads it. Plain columns, so it reads while the vault is locked. */
    chatCases(chat_session_ids?: readonly string[]): Map<string, { readonly dish_id: string; readonly handed_over: boolean } & Pick<ChatSessionAiCase, 'comment'>> {
      // A comment's Chat always has a generic title. Distinguish threads for the owner without changing that title
      // or opening any comment text. A missing or damaged life must not break the rest of the Chat list.
      const select = `SELECT chat_session_id, dish_id, handed_over, state,
        CASE WHEN thread_key LIKE 'comment:%' AND json_valid(life) THEN json_extract(life,'$.author.name') END AS author,
        CASE WHEN thread_key LIKE 'comment:%' AND json_valid(life) THEN json_extract(life,'$.state') END AS comment_state
        FROM ai_automation_cases `;
      const rows = (chat_session_ids === undefined
        ? db.prepare(select + 'WHERE chat_session_id IS NOT NULL ORDER BY updated_at, rowid').all()
        : db.prepare(select + 'WHERE chat_session_id IN (SELECT value FROM json_each(?)) ORDER BY updated_at, rowid').all(JSON.stringify(chat_session_ids))
      ) as Array<{ chat_session_id: string; dish_id: string; handed_over: number; state: string; author: unknown; comment_state: unknown }>;
      return new Map(rows.map((row) => {
        const status = row.state === 'closed' ? 'Closed' : row.handed_over === 1 ? 'With you'
          : isCommentState(row.comment_state) ? COMMENT_STATE_WORDS[row.comment_state] : undefined;
        return [row.chat_session_id, {
          dish_id: row.dish_id, handed_over: row.handed_over === 1,
          ...(typeof row.author === 'string' && status ? { comment: { author: row.author, status } } : {}),
        }];
      }));
    },
    /** D-410 slice 4b — the automations that have cases, by dish id. */
    caseDishes(): string[] {
      return (db.prepare('SELECT DISTINCT dish_id FROM ai_automation_cases WHERE chat_session_id IS NOT NULL ORDER BY dish_id')
        .all() as Array<{ dish_id: string }>).map((row) => row.dish_id);
    },
    /** The thread's worker: the automation that holds its case, or null while none does (§7, §15.4). */
    holderOf(thread_key: string): string | null {
      const row = (db.prepare('SELECT dish_id FROM ai_automation_cases WHERE thread_key=?').get(thread_key)
        // D-410 slice 12e, its third part — a contractor's thread is held by its tenant's request's automation.
        ?? db.prepare('SELECT dish_id FROM ai_automation_case_threads WHERE thread_key=?').get(thread_key)) as { dish_id: string } | undefined;
      return row?.dish_id ?? null;
    },
    /** D-410 slice 12e, its third part — Recued's email to a tenant's request's contractor, kept before it goes (ruling
     *  34): its thread joins the case as its send names it, else once its copy lands (`contractorThreadLanded`). `repair_at`: when the repair it asks
     *  about was reported, so an answer in it about an earlier repair is told as one; `to`: the address it goes to, kept
     *  as a key, so an answer from another is told as one. Kept once: the same email again is the same. */
    noteContractorThread(input: {
      readonly reconciliation_id: string; readonly case_id: string; readonly repair_at: number; readonly to: string;
    }): void {
      db.prepare(`INSERT OR IGNORE INTO ai_automation_case_threads
        (reconciliation_id,case_id,dish_id,thread_key,repair_at,contractor_key,created_at)
        SELECT ?, case_id, dish_id, NULL, ?, ?, ? FROM ai_automation_cases WHERE case_id=?`)
        .run(input.reconciliation_id, input.repair_at, aiAutomationSenderKey(input.to), now(), input.case_id);
    },
    /** That email went, or its copy landed in the mailbox, in this thread: the thread is its case's now. One an earlier email to a
     *  contractor joined (a provider that threads by subject) is this one's from now: an answer in it answers the newest.
     *  The case it joined; null for any other email, one whose thread joined already, or a thread that is a case's own. */
    contractorThreadLanded(reconciliation_id: string, thread_key: string): string | null {
      return db.transaction((): string | null => {
        const row = db.prepare('SELECT case_id, thread_key FROM ai_automation_case_threads WHERE reconciliation_id=?')
          .get(reconciliation_id) as { case_id: string; thread_key: string | null } | undefined;
        if (row === undefined || row.thread_key !== null) return null;
        if (db.prepare('SELECT 1 FROM ai_automation_cases WHERE thread_key=?').get(thread_key) !== undefined) return null;
        db.prepare('UPDATE ai_automation_case_threads SET thread_key=NULL WHERE thread_key=?').run(thread_key);
        db.prepare('UPDATE ai_automation_case_threads SET thread_key=? WHERE reconciliation_id=?').run(thread_key, reconciliation_id);
        return row.case_id;
      })();
    },
    /** The tenant's request a contractor's thread joined; the repair Recued's email in it asked about; and whether an
     *  address is the one it went to. Null for any other thread. D-410 slice 12e, its sixth part — `by_address`: a thread
     *  the contractor started, joined by their address alone. */
    contractorThreadOf(thread_key: string): {
      readonly case_id: string; readonly dish_id: string; readonly repair_at: number; readonly sentTo: (address: string) => boolean;
      readonly by_address: boolean;
    } | null {
      const row = db.prepare('SELECT case_id, dish_id, repair_at, contractor_key, by_address FROM ai_automation_case_threads WHERE thread_key=?')
        .get(thread_key) as { case_id: string; dish_id: string; repair_at: number; contractor_key: string; by_address: number } | undefined;
      return row === undefined ? null : {
        case_id: row.case_id, dish_id: row.dish_id, repair_at: row.repair_at,
        sentTo: (address) => aiAutomationSenderKey(address) === row.contractor_key,
        by_address: row.by_address === 1,
      };
    },
    /** D-410 slice 12e, its sixth part — the automation's open tenant's requests whose repair, as it stands, Recued
     *  emailed this address about: a new email of theirs joins the one there is, and with two or more is the owner's. */
    contractorRepairs(dish_id: string, sender: string): Array<{ readonly case_id: string; readonly repair_at: number }> {
      return contractorRepairsOf(dish_id, sender);
    },
    /** That new email told to the owner: once per message and automation. Whether it was the first time. */
    noteContractorUnplaced(dish_id: string, slug: string, record_id: string): boolean {
      return db.prepare(`INSERT OR IGNORE INTO ai_automation_contractor_unplaced (dish_id,slug,record_id,created_at)
        VALUES (?,?,?,?)`).run(dish_id, slug, record_id, now()).changes === 1;
    },
    /** Whether Recued's email about a case's repair (reported at `repair_at`) went to an address: the contractor the
     *  automation's setting names is the one it asked, so a notice may name them. */
    contractorEmailed(case_id: string, repair_at: number, address: string): boolean {
      return db.prepare('SELECT 1 FROM ai_automation_case_threads WHERE case_id=? AND repair_at=? AND contractor_key=? LIMIT 1')
        .get(case_id, repair_at, aiAutomationSenderKey(address)) !== undefined;
    },
    /** A contractor's answer handed to its case, waiting for its pass: once per message and automation. */
    enqueueContractorReply(input: { dish_id: string; slug: string; record_id: string; case_id: string }): boolean {
      const at = now();
      return db.prepare(`INSERT OR IGNORE INTO ai_automation_contractor_replies
        (dish_id,slug,record_id,case_id,state,attempts,next_at,reason,created_at,updated_at) VALUES (?,?,?,?,'waiting',0,?,NULL,?,?)`)
        .run(input.dish_id, input.slug, input.record_id, input.case_id, at, at, at).changes === 1;
    },
    /** Contractors' answers waiting for their pass whose time has come, oldest first. */
    dueContractorReplies(limit: number): AiAutomationContractorReply[] {
      return db.prepare(`SELECT * FROM ai_automation_contractor_replies WHERE state='waiting' AND next_at<=?
        ORDER BY next_at, created_at LIMIT ?`).all(now(), limit) as AiAutomationContractorReply[];
    },
    /** A pass that failed, tried again after `retry_at` (`counted`), or one held back while its automation is paused,
     *  looked at again then with no attempt counted. */
    retryContractorReply(reply: Pick<AiAutomationContractorReply, 'dish_id' | 'slug' | 'record_id'>, retry_at: number,
      reason: string | null, counted = true): void {
      db.prepare(`UPDATE ai_automation_contractor_replies SET attempts=attempts+?, next_at=?, reason=COALESCE(?,reason), updated_at=?
        WHERE dish_id=? AND slug=? AND record_id=? AND state='waiting'`)
        .run(counted ? 1 : 0, retry_at, reason, now(), reply.dish_id, reply.slug, reply.record_id);
    },
    settleContractorReply(reply: Pick<AiAutomationContractorReply, 'dish_id' | 'slug' | 'record_id'>, state: 'done' | 'dropped',
      reason?: string): void {
      db.prepare(`UPDATE ai_automation_contractor_replies SET state=?, reason=COALESCE(?,reason), updated_at=?
        WHERE dish_id=? AND slug=? AND record_id=?`).run(state, reason ?? null, now(), reply.dish_id, reply.slug, reply.record_id);
    },
    contractorReply(dish_id: string, slug: string, record_id: string): AiAutomationContractorReply | null {
      return (db.prepare('SELECT * FROM ai_automation_contractor_replies WHERE dish_id=? AND slug=? AND record_id=?')
        .get(dish_id, slug, record_id) as AiAutomationContractorReply | undefined) ?? null;
    },
    /** Open a case on the thread for this automation, or find the one it holds. Another automation's case is never
     *  taken over: its holder is returned, and the caller stands down. One statement, so two hands of one thread
     *  cannot both open one. */
    async claim(input: AiAutomationClaim): Promise<{ readonly holder: string; readonly case: AiAutomationCase }> {
      return insertClaim(input, await codec.seal(claimDetails(input)));
    },
    /** The same, sealed at once: the trigger dispatcher claims a thread before any rule runs on its message. */
    claimSync(input: AiAutomationClaim): { readonly holder: string; readonly case: AiAutomationCase } {
      return insertClaim(input, codec.sealSync(claimDetails(input)));
    },
    /** D-410 part 5d — an order's case, opened as its payment is verified (§7.6): keyed by its order, Routine (a payment
     *  verified at the offer's own price vouches for the customer, so no newness floor, §2), its customer the email the
     *  form gave, its facts sealed with it. An order whose case is open already keeps it: nothing is opened twice. */
    async openOrderCase(input: {
      readonly dish_id: string; readonly sender: string; readonly order: AiAutomationOrderFacts;
    }): Promise<{ readonly case: AiAutomationCase; readonly opened: boolean }> {
      const thread_key = aiAutomationOrderCaseKey(input.order.order_key);
      const kept = caseByThread(thread_key);
      if (kept !== null) return { case: kept, opened: false };
      const sealed = await codec.seal({
        sender: input.sender, slug: '', thread_id: null, variables: {}, order: input.order,
      } satisfies AiAutomationCaseDetails);
      const at = now();
      const inserted = db.prepare(`INSERT OR IGNORE INTO ai_automation_cases
        (thread_key,dish_id,case_id,sender_key,rank,rated_max,forged,state,chat_session_id,ciphertext,created_at,updated_at,life)
        VALUES (?,?,?,?,'routine',NULL,0,'open',NULL,?,?,?,?)`)
        .run(thread_key, input.dish_id, `case_${randomUUID()}`, aiAutomationSenderKey(input.sender), sealed, at, at,
          JSON.stringify(newOrderCaseLife(input.order.order_key)));
      const found = caseByThread(thread_key)!;
      if (inserted.changes > 0) changed(found.case_id);
      return { case: found, opened: inserted.changes > 0 };
    },
    /** D-410 slice 12a — an outreach case, opened on a watch the owner gave this automation (ruling 29): keyed by the
     *  watch's thread, as a case of its person's reply would be, so the reply lands in it; its person the one the watch
     *  waits for; Routine (the owner's own message started it, §2); its first timer three quiet days after that message.
     *  A thread with a case already keeps it: nothing moves into outreach, so that watch is not this automation's. */
    async openOutreachCase(input: {
      readonly dish_id: string; readonly thread_key: string; readonly sender: string; readonly slug: string;
      readonly thread_id: string | null; readonly watch_id: string; readonly sent_at: number;
    }): Promise<{ readonly case: AiAutomationCase; readonly opened: boolean }> {
      const kept = caseByThread(input.thread_key);
      if (kept !== null) return { case: kept, opened: false };
      const sealed = await codec.seal({
        sender: input.sender, slug: input.slug, thread_id: input.thread_id, variables: {},
      } satisfies AiAutomationCaseDetails);
      const life = newOutreachCaseLife(input.watch_id, input.sent_at);
      const at = now();
      const inserted = db.prepare(`INSERT OR IGNORE INTO ai_automation_cases
        (thread_key,dish_id,case_id,sender_key,rank,rated_max,forged,state,chat_session_id,ciphertext,created_at,updated_at,life,timer_at)
        VALUES (?,?,?,?,'routine',NULL,0,'open',NULL,?,?,?,?,?)`)
        .run(input.thread_key, input.dish_id, `case_${randomUUID()}`, aiAutomationSenderKey(input.sender), sealed, at, at,
          JSON.stringify(life), aiAutomationCaseNextTimerAt(life) ?? null);
      const found = caseByThread(input.thread_key)!;
      if (inserted.changes > 0) changed(found.case_id);
      return { case: found, opened: inserted.changes > 0 };
    },
    /** D-410 slice 12b — a getting-paid case, opened on an open invoice (§7.5): keyed by itself until its first
     *  reminder's own email lands (`aiAutomationInvoiceCaseKey`), its client the invoice's email, its mailbox the one its
     *  reminders go from, Routine (the owner's own invoice started it, §2), its first timer its first reminder's. An
     *  invoice whose case is open keeps it. Null, and nothing opened, when no reminder is left to send
     *  (`newGettingPaidCaseLife`). The check and the insert are one transaction: two sweeps cannot both open one. */
    async openGettingPaidCase(input: {
      readonly dish_id: string; readonly invoice_key: string; readonly sender: string; readonly slug: string;
      readonly due_on: string; readonly time_zone?: string;
      readonly reserve?: (case_id:string) => boolean;
    }): Promise<{ readonly case: AiAutomationCase; readonly opened: boolean } | null> {
      const kept = gettingPaidCaseOf(input.invoice_key);
      if (kept !== null) return { case: kept, opened: false };
      const life = newGettingPaidCaseLife(input.invoice_key, input.due_on, now(), input.time_zone);
      if (life === null) return null;
      const sealed = await codec.seal({
        sender: input.sender, slug: input.slug, thread_id: null, variables: {},
      } satisfies AiAutomationCaseDetails);
      const opened = db.transaction((): { readonly case: AiAutomationCase; readonly opened: boolean } | null => {
        const again = gettingPaidCaseOf(input.invoice_key);
        if (again !== null) return { case: again, opened: false };
        const case_id = `case_${randomUUID()}`;
        if (input.reserve && !input.reserve(case_id)) return null;
        const at = now();
        db.prepare(`INSERT INTO ai_automation_cases
          (thread_key,dish_id,case_id,sender_key,rank,rated_max,forged,state,chat_session_id,ciphertext,created_at,updated_at,life,timer_at)
          VALUES (?,?,?,?,'routine',NULL,0,'open',NULL,?,?,?,?,?)`)
          .run(aiAutomationInvoiceCaseKey(case_id), input.dish_id, case_id, aiAutomationSenderKey(input.sender), sealed, at, at,
            JSON.stringify(life), aiAutomationCaseNextTimerAt(life) ?? null);
        return { case: caseById(case_id)!, opened: true };
      })();
      if (opened?.opened) changed(opened.case.case_id);
      return opened;
    },
    /** D-410 slice 12e, its fourth part — a rent case, opened on a live contract (ruling 34): keyed by itself until its
     *  first reminder's own email lands (`aiAutomationRentCaseKey`), its sender the tenant's email, its mailbox the one
     *  its reminders go from, Routine (the owner's own tenancy started it, §2), its first timer its first reminder's
     *  (`newRentCaseLife`). A tenancy whose case is open keeps it. Null, and nothing opened, for a contract's id or a day
     *  of the month it cannot read. The check and the insert are one transaction: two sweeps cannot both open one. */
    async openRentCase(input: {
      readonly dish_id: string; readonly contract_id: string; readonly sender: string; readonly slug: string;
      readonly due_day: number; readonly time_zone?: string;
    }): Promise<{ readonly case: AiAutomationCase; readonly opened: boolean } | null> {
      const kept = rentCaseOf(input.contract_id);
      if (kept !== null) return { case: kept, opened: false };
      const life = newRentCaseLife(input.contract_id, input.due_day, now(), input.time_zone);
      if (life === null) return null;
      const sealed = await codec.seal({
        sender: input.sender, slug: input.slug, thread_id: null, variables: {},
      } satisfies AiAutomationCaseDetails);
      const opened = db.transaction((): { readonly case: AiAutomationCase; readonly opened: boolean } => {
        const again = rentCaseOf(input.contract_id);
        if (again !== null) return { case: again, opened: false };
        const case_id = `case_${randomUUID()}`;
        const at = now();
        db.prepare(`INSERT INTO ai_automation_cases
          (thread_key,dish_id,case_id,sender_key,rank,rated_max,forged,state,chat_session_id,ciphertext,created_at,updated_at,life,timer_at)
          VALUES (?,?,?,?,'routine',NULL,0,'open',NULL,?,?,?,?,?)`)
          .run(aiAutomationRentCaseKey(case_id), input.dish_id, case_id, aiAutomationSenderKey(input.sender), sealed, at, at,
            JSON.stringify(life), aiAutomationCaseNextTimerAt(life) ?? null);
        return { case: caseById(case_id)!, opened: true };
      })();
      if (opened.opened) changed(opened.case.case_id);
      return opened;
    },
    /** D-410 slice 12c — an errand case, opened on a bill's or a renewal's commitment (§7.5, ruling 30): keyed by itself
     *  (`aiAutomationErrandCaseKey`), its sender nobody yet, Routine (the owner's own commitment started it, §2), its
     *  first timer its first ask's. A commitment has one case, ever: one that had a case, open or closed, keeps it, so a
     *  question the owner answered is never asked again by a case opened afresh. Null, and nothing opened, when nothing
     *  is left to ask (`newErrandCaseLife`). The check and the insert are one transaction: two sweeps cannot both open
     *  one. */
    async openErrandCase(input: {
      readonly dish_id: string; readonly kind: AiAutomationErrandKind; readonly commitment_key: string;
      readonly due_on: string; readonly time_zone?: string;
    }): Promise<{ readonly case: AiAutomationCase; readonly opened: boolean } | null> {
      const kept = errandCaseOf(input.commitment_key);
      if (kept !== null) return { case: kept, opened: false };
      const life = newErrandCaseLife(input.kind, input.commitment_key, input.due_on, now(), input.time_zone);
      if (life === null) return null;
      const sealed = await codec.seal({ sender: '', slug: '', thread_id: null, variables: {} } satisfies AiAutomationCaseDetails);
      const opened = db.transaction((): { readonly case: AiAutomationCase; readonly opened: boolean } => {
        const again = errandCaseOf(input.commitment_key);
        if (again !== null) return { case: again, opened: false };
        const case_id = `case_${randomUUID()}`;
        const at = now();
        db.prepare(`INSERT INTO ai_automation_cases
          (thread_key,dish_id,case_id,sender_key,rank,rated_max,forged,state,chat_session_id,ciphertext,created_at,updated_at,life,timer_at)
          VALUES (?,?,?,?,'routine',NULL,0,'open',NULL,?,?,?,?,?)`)
          .run(aiAutomationErrandCaseKey(case_id), input.dish_id, case_id, aiAutomationSenderKey(''), sealed, at, at,
            JSON.stringify(life), aiAutomationCaseNextTimerAt(life) ?? null);
        return { case: caseById(case_id)!, opened: true };
      })();
      if (opened.opened) changed(opened.case.case_id);
      return opened;
    },
    /** D-410 slice 12c, its third part — an errand case learns the email its commitment was read from: its company (that
     *  email's sender, whom its replies answer), and its thread, which it takes, so the company's later emails in it land
     *  in this case. A thread another case holds is taken only from a closed case of the same automation, which gives up
     *  its key for its own (`superseded:<case_id>`): its history stays its own. One an open case holds, or another
     *  automation's, is left: the case keeps its own key, and the sweep tries again. Its details are written only over
     *  those read (`changeDetails`); nothing is written when they already say it. Whether it took the thread. */
    async errandEmailLearned(case_id: string, learned: {
      readonly thread_key: string; readonly slug: string; readonly thread_id: string | null; readonly sender: string;
      readonly mail: { readonly slug: string; readonly record_id: string };
    }): Promise<boolean> {
      const done = await changeDetails(case_id, (read) => {
        if (read === null) return null;
        const same = read.sender === learned.sender && read.slug === learned.slug && read.thread_id === learned.thread_id
          && read.source_mail?.slug === learned.mail.slug && read.source_mail.record_id === learned.mail.record_id;
        return same ? null : {
          ...read, sender: learned.sender, slug: learned.slug, thread_id: learned.thread_id,
          source_mail: { slug: learned.mail.slug, record_id: learned.mail.record_id },
        } satisfies AiAutomationCaseDetails;
      }, (wrote): boolean => {
        if (wrote) {
          db.prepare('UPDATE ai_automation_cases SET sender_key=? WHERE case_id=?').run(aiAutomationSenderKey(learned.sender), case_id);
        }
        const row = db.prepare('SELECT thread_key, dish_id FROM ai_automation_cases WHERE case_id=?').get(case_id) as
          { thread_key: string; dish_id: string };
        if (!isAiAutomationErrandCaseKey(row.thread_key)) return false;
        const holder = db.prepare('SELECT case_id, dish_id, state FROM ai_automation_cases WHERE thread_key=?')
          .get(learned.thread_key) as { case_id: string; dish_id: string; state: string } | undefined;
        if (holder !== undefined) {
          if (holder.dish_id !== row.dish_id || holder.state !== 'closed') return false;
          db.prepare('UPDATE ai_automation_cases SET thread_key=? WHERE case_id=?').run(`superseded:${holder.case_id}`, holder.case_id);
        }
        return db.prepare('UPDATE ai_automation_cases SET thread_key=? WHERE case_id=?').run(learned.thread_key, case_id).changes === 1;
      });
      if (done === undefined) return false;
      if (done.wrote || done.result) changed(case_id);
      return done.result;
    },
    /** D-410 slice 12c — the errand case of a commitment, open or closed, if it ever had one. */
    errandCaseOf: (commitment_key: string): AiAutomationCase | null => errandCaseOf(commitment_key),
    /** D-410 slice 12d, its second part — a store order's case, open or closed, by its store and its order: one case
     *  per order, ever. */
    storeOrderCaseOf(connection: string, order_id: string): AiAutomationCase | null {
      const row = db.prepare('SELECT * FROM ai_automation_cases WHERE thread_key=?')
        .get(aiAutomationStoreOrderCaseKey(connection, order_id)) as CaseRow | undefined;
      return row ? toCase(row) : null;
    },
    /** D-410 slice 12d, its second part — a store order's case, opened by a read that finds the order paid (ruling 31):
     *  keyed by its store and its order, its sender nobody (it answers no email), Routine until its floors rank it, with
     *  no timer (the sweep moves it). An order that had a case, open or closed, keeps it. Null, and nothing opened, when
     *  the read opens none (`newStoreOrderCaseLife`). The check and the insert are one transaction: two sweeps cannot
     *  both open one. */
    async openStoreOrderCase(input: {
      readonly dish_id: string; readonly connection: string; readonly read: StoreOrderRead;
    }): Promise<{ readonly case: AiAutomationCase; readonly opened: boolean } | null> {
      const key = aiAutomationStoreOrderCaseKey(input.connection, input.read.order_id);
      const keptOf = (): AiAutomationCase | null => {
        const row = db.prepare('SELECT * FROM ai_automation_cases WHERE thread_key=?').get(key) as CaseRow | undefined;
        return row ? toCase(row) : null;
      };
      const kept = keptOf();
      if (kept !== null) return { case: kept, opened: false };
      const at = now();
      const life = newStoreOrderCaseLife(input.connection, input.read, at);
      if (life === undefined) return null;
      const sealed = await codec.seal({ sender: '', slug: '', thread_id: null, variables: {} } satisfies AiAutomationCaseDetails);
      const opened = db.transaction((): { readonly case: AiAutomationCase; readonly opened: boolean } => {
        const again = keptOf();
        if (again !== null) return { case: again, opened: false };
        const case_id = `case_${randomUUID()}`;
        db.prepare(`INSERT INTO ai_automation_cases
          (thread_key,dish_id,case_id,sender_key,rank,rated_max,forged,state,chat_session_id,ciphertext,created_at,updated_at,life,timer_at)
          VALUES (?,?,?,?,'routine',NULL,0,'open',NULL,?,?,?,?,NULL)`)
          .run(key, input.dish_id, case_id, aiAutomationSenderKey(''), sealed, at, at, JSON.stringify(life));
        return { case: caseById(case_id)!, opened: true };
      })();
      if (opened.opened) changed(opened.case.case_id);
      return opened;
    },
    /** D-410 slice 12d, its second part — an automation's open store order cases, oldest first: the sweep's, for what
     *  moves with time (an order late to send, a sent one followed long enough). */
    openStoreOrderCases(dish_id: string): AiAutomationCase[] {
      return (db.prepare(`SELECT * FROM ai_automation_cases WHERE dish_id=? AND state='open' AND life IS NOT NULL
        AND json_valid(life) AND json_extract(life,'$.playbook')='store_order' ORDER BY created_at, case_id`)
        .all(dish_id) as CaseRow[]).map(toCase);
    },
    /** D-410 slice 12d, its second part — how far an automation has read a store, if it started. */
    storeOrderReadsOf(dish_id: string, connection: string): StoreOrderReads | null {
      const row = db.prepare('SELECT since, read_to, catch_up_to FROM ai_automation_store_order_reads WHERE dish_id=? AND connection=?')
        .get(dish_id, connection) as { since: number; read_to: number; catch_up_to: number | null } | undefined;
      return row === undefined ? null
        : { since: row.since, read_to: row.read_to, ...(row.catch_up_to !== null ? { catch_up_to: row.catch_up_to } : {}) };
    },
    /** D-410 slice 12d, its second part — an automation starts reading a store at `at`: orders created before it open no
     *  case. One that started keeps its start. */
    startStoreOrderReads(dish_id: string, connection: string, at: number): StoreOrderReads {
      db.prepare(`INSERT INTO ai_automation_store_order_reads (dish_id,connection,since,read_to,catch_up_to)
        VALUES (?,?,?,?,NULL) ON CONFLICT(dish_id,connection) DO NOTHING`).run(dish_id, connection, at, at);
      const row = db.prepare('SELECT since, read_to, catch_up_to FROM ai_automation_store_order_reads WHERE dish_id=? AND connection=?')
        .get(dish_id, connection) as { since: number; read_to: number; catch_up_to: number | null };
      return { since: row.since, read_to: row.read_to, ...(row.catch_up_to !== null ? { catch_up_to: row.catch_up_to } : {}) };
    },
    /** D-410 slice 12d, its second part — how far a sweep read a store: every order changed by `read_to` is read, and
     *  `catch_up_to`, when set, ends the window the next sweep reads. */
    noteStoreOrderReads(dish_id: string, connection: string, reads: { readonly read_to: number; readonly catch_up_to?: number }): void {
      db.prepare('UPDATE ai_automation_store_order_reads SET read_to=?, catch_up_to=? WHERE dish_id=? AND connection=?')
        .run(reads.read_to, reads.catch_up_to ?? null, dish_id, connection);
    },
    /** D-410 ruling 33 — up to when a Stripe connection's disputes were read; null before its first read. */
    orderDisputeReadsOf(connection: string): number | null {
      const row = db.prepare('SELECT read_to FROM ai_automation_order_dispute_reads WHERE connection=?').get(connection) as
        { read_to: number } | undefined;
      return row === undefined ? null : row.read_to;
    },
    /** …every dispute created by `read_to` read. */
    noteOrderDisputeReads(connection: string, read_to: number): void {
      db.prepare(`INSERT INTO ai_automation_order_dispute_reads (connection,read_to) VALUES (?,?)
        ON CONFLICT(connection) DO UPDATE SET read_to=excluded.read_to`).run(connection, read_to);
    },
    /** Find the parent of a Discord reply without reading message text. Discord message ids are globally unique,
     *  but the automation, bot and channel must also match before messages can share a case. */
    discordMessageCase(dish_id: string, connection: string, discord: DiscordCommentChannel, message_id: string): AiAutomationCase | null {
      const row = db.prepare(`SELECT c.* FROM ai_automation_comments m JOIN ai_automation_cases c ON c.case_id=m.case_id
        WHERE m.dish_id=? AND m.comment_id=? AND c.dish_id=? AND c.thread_key LIKE 'comment:%:discord:%'`)
        .get(dish_id, message_id, dish_id) as CaseRow | undefined;
      if (row === undefined) return null;
      const held = toCase(row);
      const life = held.life;
      return life.playbook === 'comment' && life.connection === connection && life.discord?.channel_id === discord.channel_id
        && life.discord.guild_id === discord.guild_id && life.discord.bot_id === discord.bot_id ? held : null;
    },
    /** D-410 slice 12g, its second part — the case of a YouTube comment thread, open or closed. */
    commentCaseOf(connection: string, thread_id: string): AiAutomationCase | null {
      const row = db.prepare('SELECT * FROM ai_automation_cases WHERE thread_key=?')
        .get(aiAutomationCommentCaseKey(connection, thread_id)) as CaseRow | undefined;
      return row ? toCase(row) : null;
    },
    /** D-410 slice 12g, its second part — a comment thread's case, opened by a read of its channel (ruling 35): keyed by
     *  its channel's connection and the thread, its commenter in its life (they are no email address, so its sender
     *  key is nobody's), Routine until its comments are rated, with no Chat yet. A thread that had a case, open or
     *  closed, keeps it. Null, and nothing opened, when it cannot be named (`newCommentCaseLife`). The check and the
     *  insert are one transaction: two sweeps cannot both open one. */
    async openCommentCase(input: {
      readonly dish_id: string; readonly connection: string;
      readonly thread: Parameters<typeof newCommentCaseLife>[1];
      readonly author: CommentAuthor; readonly since: number;
    }): Promise<{ readonly case: AiAutomationCase; readonly opened: boolean } | null> {
      const key = aiAutomationCommentCaseKey(input.connection, input.thread.thread_id, input.thread.discord);
      const keptOf = (): AiAutomationCase | null => {
        const row = db.prepare('SELECT * FROM ai_automation_cases WHERE thread_key=?').get(key) as CaseRow | undefined;
        return row ? toCase(row) : null;
      };
      const kept = keptOf();
      if (kept !== null) return { case: kept, opened: false };
      const life = newCommentCaseLife(input.connection, input.thread, input.author, input.since);
      if (life === undefined) return null;
      const at = now();
      const sealed = await codec.seal({ sender: '', slug: '', thread_id: null, variables: {} } satisfies AiAutomationCaseDetails);
      const opened = db.transaction((): { readonly case: AiAutomationCase; readonly opened: boolean } => {
        const again = keptOf();
        if (again !== null) return { case: again, opened: false };
        const case_id = `case_${randomUUID()}`;
        db.prepare(`INSERT INTO ai_automation_cases
          (thread_key,dish_id,case_id,sender_key,rank,rated_max,forged,state,chat_session_id,ciphertext,created_at,updated_at,life,timer_at)
          VALUES (?,?,?,?,'routine',NULL,0,'open',NULL,?,?,?,?,NULL)`)
          .run(key, input.dish_id, case_id, aiAutomationSenderKey(''), sealed, at, at, JSON.stringify(life));
        return { case: caseById(case_id)!, opened: true };
      })();
      if (opened.opened) changed(opened.case.case_id);
      return opened;
    },
    /** D-410 slice 12g, its second part — an automation's open comment cases, oldest first: the sweep reads each one's
     *  thread again for its replies, and steps its quiet. */
    openCommentCases(dish_id: string): AiAutomationCase[] {
      return (db.prepare(`SELECT * FROM ai_automation_cases WHERE dish_id=? AND state='open' AND life IS NOT NULL
        AND json_valid(life) AND json_extract(life,'$.playbook')='comment' ORDER BY created_at, case_id`)
        .all(dish_id) as CaseRow[]).map(toCase);
    },
    /** D-410 slice 12g — the title of the video a comment's case is under, kept once read. Whether it was: not for a case
     *  of another video, nor for one that has it. */
    nameCommentVideo(case_id: string, video_id: string, title: unknown): boolean {
      const video_title = commentVideoTitleOf(title);
      if (video_title === undefined) return false;
      return db.transaction((): boolean => {
        const life = caseById(case_id)?.life;
        if (life?.playbook !== 'comment' || life.video_id !== video_id || life.video_title !== undefined) return false;
        db.prepare('UPDATE ai_automation_cases SET life=? WHERE case_id=?').run(JSON.stringify({ ...life, video_title }), case_id);
        return true;
      })();
    },
    /** D-410 slice 12g, its second part — a read of a comment case's thread, taken in (`readCommentThread`): how far the
     *  case has read moves past it, and what it tells is kept in order, a commenter's comment sealed, waiting. Read twice,
     *  nothing is kept twice. What it kept, oldest first; none for a case that is not a comment's, and none when the case
     *  moved while its comments were sealed (a step's life is not written over: the next read takes them). */
    async takeCommentThread(case_id: string, read: CommentThreadRead, channel_id: string): Promise<readonly CommentNews[]> {
      const held = caseById(case_id);
      if (held === null || held.life.playbook !== 'comment') return [];
      if (read.thread_id === held.life.thread_id && channel_id === (held.life.discord?.bot_id ?? held.life.youtube_channel_id)
        && (held.life.video_id === undefined || read.video_id === held.life.video_id)
        && read.comments.some(one => one.author.channel_id === channel_id)) {
        const missing = db.prepare(`SELECT comment_id, answered_comment_id FROM ai_automation_comments
          WHERE case_id=? AND by_whom='owner' AND answered_comment_id IS NOT NULL AND ciphertext IS NULL`)
          .all(case_id) as Array<{ comment_id: string; answered_comment_id: string }>;
        let restored = false;
        for (const row of missing) {
          const echo = read.comments.find(one => one.comment_id === row.comment_id && one.author.channel_id === channel_id);
          if (!echo?.text.trim()) continue;
          const sealed = codec.sealSync({ text: echo.text });
          if (restoreReplyText(case_id, row.comment_id, row.answered_comment_id, sealed)) restored = true;
        }
        if (restored) changed(case_id);
      }
      const { life, news } = readCommentThread(held.life, read, channel_id);
      if (life === held.life) return [];
      // A commenter's comment, its author and its words; the owner's own reply, its words (D-410 slice 12g, its second
      // part, its third step: its case's turn reads the whole thread).
      const sealed = await Promise.all(news.map((one) => (one.by === 'commenter'
        ? codec.seal({ author: one.comment.author, text: one.comment.text })
        : codec.seal({ text: read.comments.find((comment) => comment.comment_id === one.comment_id)?.text ?? '' }))));
      const at = now();
      const kept = db.transaction((): boolean => {
        // The case moved meanwhile (a step, or another read): its life is not written over, and nothing is kept.
        const current = caseById(case_id);
        if (current === null || JSON.stringify(current.life) !== JSON.stringify(held.life)) return false;
        db.prepare('UPDATE ai_automation_cases SET life=?, updated_at=? WHERE case_id=?').run(JSON.stringify(life), at, case_id);
        news.forEach((one, i) => {
          db.prepare(`INSERT INTO ai_automation_comments
            (dish_id,case_id,comment_id,by_whom,posted_at,ciphertext,state,created_at,updated_at)
            VALUES (?,?,?,?,?,?,'waiting',?,?) ON CONFLICT(case_id,comment_id) DO NOTHING`)
            .run(held.dish_id, case_id, one.by === 'commenter' ? one.comment.comment_id : one.comment_id, one.by,
              one.by === 'commenter' ? one.comment.published_at : one.at, sealed[i], at, at);
        });
        return true;
      })();
      return kept ? news : [];
    },
    /** D-410 slice 12g, its second part — what waits in a comment case, oldest first: each commenter's comment opened,
     *  and each reply of the owner's own. */
    async waitingComments(case_id: string): Promise<readonly AiAutomationWaitingComment[]> {
      const rows = db.prepare(`SELECT comment_id, by_whom, posted_at, ciphertext FROM ai_automation_comments
        WHERE case_id=? AND state='waiting' ORDER BY posted_at, rowid`).all(case_id) as
        Array<{ comment_id: string; by_whom: string; posted_at: number; ciphertext: string | null }>;
      const out: AiAutomationWaitingComment[] = [];
      for (const row of rows) {
        if (row.by_whom === 'owner') {
          out.push({ by: 'owner', comment_id: row.comment_id, at: row.posted_at });
          continue;
        }
        const comment = await openComment(row);
        if (comment) out.push({ by: 'commenter', comment });
      }
      return out;
    },
    /** D-410 slice 12g, its second part, its second step — what waited in a comment's case, worked. */
    doneComment(case_id: string, comment_id: string): void {
      db.prepare(`UPDATE ai_automation_comments SET state='done', updated_at=? WHERE case_id=? AND comment_id=? AND state='waiting'`)
        .run(now(), case_id, comment_id);
    },
    /** Hand-back works the newest unanswered question again. Never revive an old approval. */
    requeueNewestComment(case_id: string): boolean {
      const answer = commentAnswer(case_id);
      const found = db.prepare(`UPDATE ai_automation_comments SET state='waiting', updated_at=?
        WHERE rowid=(
          SELECT rowid FROM ai_automation_comments WHERE case_id=? AND by_whom='commenter'
          AND (posted_at, rowid) > (?, ?) ORDER BY posted_at DESC, rowid DESC LIMIT 1)`)
        .run(now(), case_id, answer.at, answer.position);
      return found.changes === 1;
    },
    /** …an automation's comment cases with something waiting, open or closed (a new comment opens one again), oldest
     *  first. */
    commentCasesWaiting(dish_id: string): AiAutomationCase[] {
      return (db.prepare(`SELECT c.* FROM ai_automation_cases c WHERE c.dish_id=? AND EXISTS (SELECT 1 FROM
        ai_automation_comments m WHERE m.case_id=c.case_id AND m.state='waiting') ORDER BY c.created_at, c.case_id`)
        .all(dish_id) as CaseRow[]).map(toCase);
    },
    /** D-410 slice 12g, its second part, its third step — a comment case's thread as it keeps it, in the order it was
     *  posted, worked or waiting: each commenter's comment with its author, and each reply of the owner's own, theirs or
     *  one its automation posted. Omit a confirmed reply awaiting its words from both views. It still answers
     *  its question. A failure to open sealed text hides the owner's view until the vault is available. */
    async commentThreadOf(case_id: string, newest?: number): Promise<CaseCommentKept[]> {
      const answer = commentAnswer(case_id);
      const rows = db.prepare(`SELECT comment_id, by_whom, posted_at, ciphertext,
        (posted_at, rowid) > (?, ?) AS unanswered FROM ai_automation_comments
        WHERE case_id=? AND (ciphertext IS NOT NULL OR answered_comment_id IS NULL)
        ORDER BY posted_at DESC, rowid DESC LIMIT ?`)
        .all(answer.at, answer.position, case_id, newest ?? -1).reverse() as
        Array<{ comment_id: string; by_whom: string; posted_at: number; unanswered: number; ciphertext: string | null }>;
      const out: CaseCommentKept[] = [];
      for (const row of rows) {
        const opened = row.ciphertext === null ? null : await codec.open(row.ciphertext) as { author?: unknown; text?: unknown } | null;
        if (typeof opened?.text !== 'string') {
          if (newest !== undefined) throw new Error('Could not open the comment thread.');
          continue;
        }
        if (row.by_whom === 'owner') {
          out.push({ comment_id: row.comment_id, by: 'owner', at: row.posted_at, text: opened.text });
          continue;
        }
        const author = commentAuthorOf(opened.author);
        if (author !== null) out.push({ comment_id: row.comment_id, by: 'commenter', at: row.posted_at, text: opened.text, author,
          ...(row.unanswered ? { unanswered: true } : {}) });
      }
      return out;
    },
    /** Intake keeps the original words once per case and comment. Open just that sealed row on approval,
     *  including when a second approval runs after a restart. */
    async reviewedComment(case_id: string, comment_id: string): Promise<CommentRead | null> {
      const row = db.prepare(`SELECT comment_id, posted_at, ciphertext FROM ai_automation_comments
        WHERE case_id=? AND comment_id=? AND by_whom='commenter'`).get(case_id, comment_id) as
        { comment_id: string; posted_at: number; ciphertext: string | null } | undefined;
      return row ? openComment(row) : null;
    },
    hasPostedReply(case_id: string, reply_to: string): boolean {
      return db.prepare(`SELECT 1 FROM ai_automation_comments
        WHERE case_id=? AND by_whom='owner' AND answered_comment_id=? LIMIT 1`).get(case_id, reply_to) !== undefined;
    },
    /** A provider confirmed the post. Save its ID, the exact question it answered and the new case
     *  state together. If the vault locked during the request, only the reply's words have to wait. */
    keepPostedReply(case_id: string, reply_to: string, posted: string, text: string, at: number): void {
      let sealed: string | null = null;
      try {
        sealed = codec.sealSync({ text });
      } catch (error) {
        if (!(error instanceof RpcError && error.code === 'server_locked')) throw error;
      }
      const kept = db.transaction(() => {
        const time = now();
        const inserted = db.prepare(`INSERT INTO ai_automation_comments
          (dish_id,case_id,comment_id,by_whom,posted_at,answered_through,answered_comment_id,ciphertext,state,created_at,updated_at)
          SELECT dish_id,case_id,?,'owner',?,posted_at,comment_id,?,'done',?,? FROM ai_automation_comments
          WHERE case_id=? AND comment_id=? AND by_whom='commenter' ON CONFLICT(case_id,comment_id) DO NOTHING`)
          .run(posted, at, sealed, time, time, case_id, reply_to);
        if (!inserted.changes) {
          // A replay can supply missing text, even after a follow-up reopened the case. Never step it twice.
          return sealed !== null && restoreReplyText(case_id, posted, reply_to, sealed);
        }
        const newest = db.prepare(`SELECT comment_id FROM ai_automation_comments WHERE case_id=? AND by_whom='commenter'
          ORDER BY posted_at DESC, rowid DESC LIMIT 1`).get(case_id) as { comment_id: string };
        stepInTransaction(case_id, {
          kind: 'reply_sent', at, by: 'automation', offers_fix: false, comment_id: posted,
          ...(newest.comment_id !== reply_to ? { newer_comment: true } : {}),
        });
        return true;
      })();
      if (kept) changed(case_id);
    },
    /** D-410 slice 12g, its second part — how far an automation has read a channel's comments, if it started. */
    commentReadsOf(dish_id: string, connection: string): AiAutomationCommentReads | null {
      const row = db.prepare('SELECT since, read_to FROM ai_automation_comment_reads WHERE dish_id=? AND connection=?')
        .get(dish_id, connection) as { since: number; read_to: number } | undefined;
      return row === undefined ? null : { since: row.since, read_to: row.read_to };
    },
    /** D-410 slice 12g, its second part — an automation starts reading a channel's comments at `at`: one posted before it
     *  opens no case. One that started keeps its start. */
    startCommentReads(dish_id: string, connection: string, at: number): AiAutomationCommentReads {
      db.prepare(`INSERT INTO ai_automation_comment_reads (dish_id,connection,since,read_to) VALUES (?,?,?,?)
        ON CONFLICT(dish_id,connection) DO NOTHING`).run(dish_id, connection, at, at);
      const row = db.prepare('SELECT since, read_to FROM ai_automation_comment_reads WHERE dish_id=? AND connection=?')
        .get(dish_id, connection) as { since: number; read_to: number };
      return { since: row.since, read_to: row.read_to };
    },
    /** …how far a sweep read it. */
    noteCommentReads(dish_id: string, connection: string, read_to: number): void {
      db.prepare('UPDATE ai_automation_comment_reads SET read_to=? WHERE dish_id=? AND connection=?').run(read_to, dish_id, connection);
    },
    /** Discord paginates by snowflake, which must never round-trip through a JS number. */
    startDiscordRead(dish_id: string, key: string, since: number): void {
      db.prepare(`INSERT INTO ai_automation_comment_reads (dish_id,connection,since,read_to) VALUES (?,?,?,?)
        ON CONFLICT(dish_id,connection) DO UPDATE SET since=excluded.since, read_to=excluded.read_to, discord_after=NULL
        WHERE since < excluded.since`).run(dish_id, key, since, since);
    },
    discordAfter(dish_id: string, key: string): string | undefined {
      const row = db.prepare('SELECT discord_after FROM ai_automation_comment_reads WHERE dish_id=? AND connection=?')
        .get(dish_id, key) as { discord_after: string | null } | undefined;
      return row?.discord_after ?? undefined;
    },
    noteDiscordRead(dish_id: string, key: string, after: string, at: number): void {
      db.prepare('UPDATE ai_automation_comment_reads SET discord_after=?,read_to=? WHERE dish_id=? AND connection=?')
        .run(after, at, dish_id, key);
    },
    /** D-410 slice 12c — every open errand case, oldest first: the sweep's, each following its commitment. */
    openErrandCases(): AiAutomationCase[] {
      return (db.prepare(`SELECT * FROM ai_automation_cases WHERE state='open' AND life IS NOT NULL AND json_valid(life)
        AND json_extract(life,'$.playbook')='errand' ORDER BY created_at, case_id`).all() as CaseRow[]).map(toCase);
    },
    /** D-410 slice 12c — the owner's ask an errand case raised, kept until it is answered or withdrawn. */
    noteErrandAsk(case_id: string, dish_id: string, ask_id: string): void {
      db.prepare(`INSERT INTO ai_automation_errand_asks (case_id,dish_id,ask_id,asked_at) VALUES (?,?,?,?)
        ON CONFLICT(case_id) DO UPDATE SET ask_id=excluded.ask_id, asked_at=excluded.asked_at`).run(case_id, dish_id, ask_id, now());
    },
    /** D-410 slice 12c — the open ask an errand case keeps, or null when it keeps none. */
    errandAskOf(case_id: string): string | null {
      const row = db.prepare('SELECT ask_id FROM ai_automation_errand_asks WHERE case_id=?').get(case_id) as
        { ask_id: string } | undefined;
      return row?.ask_id ?? null;
    },
    /** D-410 slice 12c — an errand case's open ask let go of, answered or to withdraw: its id, or null when none was
     *  kept. */
    dropErrandAsk(case_id: string): string | null {
      return db.transaction((): string | null => {
        const row = db.prepare('SELECT ask_id FROM ai_automation_errand_asks WHERE case_id=?').get(case_id) as
          { ask_id: string } | undefined;
        if (row === undefined) return null;
        db.prepare('DELETE FROM ai_automation_errand_asks WHERE case_id=?').run(case_id);
        return row.ask_id;
      })();
    },
    /** D-410 slice 12b — the open getting-paid case of an invoice, if one is. */
    gettingPaidCaseOf: (invoice_key: string): AiAutomationCase | null => gettingPaidCaseOf(invoice_key),
    /** D-410 slice 12b — every open getting-paid case, oldest first: the sweep's, each following its invoice. */
    openGettingPaidCases(): AiAutomationCase[] {
      return (db.prepare(`SELECT * FROM ai_automation_cases WHERE state='open' AND life IS NOT NULL AND json_valid(life)
        AND json_extract(life,'$.playbook')='getting_paid' ORDER BY created_at, case_id`).all() as CaseRow[]).map(toCase);
    },
    /** 2026-12-26 — a client's getting-paid cases, with any automation: those open, and those that closed since then. */
    gettingPaidCasesOf(sender_key: string, closed_since: number): AiAutomationCase[] {
      return (db.prepare(`SELECT * FROM ai_automation_cases WHERE sender_key=? AND (state='open' OR updated_at>=?)
        AND life IS NOT NULL AND json_valid(life) AND json_extract(life,'$.playbook')='getting_paid'
        ORDER BY created_at, case_id`).all(sender_key, closed_since) as CaseRow[]).map(toCase);
    },
    /** D-410 slice 12b — the getting-paid cases still keyed by themselves, open or with a reminder sent: one of these is
     *  the case a reminder's email landing back in the mailbox belongs to, until it moves to that email's thread. An open
     *  one counts before its reminder is counted: its email can land before its send returns. */
    unthreadedGettingPaidCases(): AiAutomationCase[] {
      return (db.prepare(`SELECT * FROM ai_automation_cases WHERE thread_key LIKE 'invoice:%' AND life IS NOT NULL
        AND json_valid(life) AND json_extract(life,'$.playbook')='getting_paid'
        AND (state='open' OR json_extract(life,'$.reminders')>0)
        ORDER BY created_at, case_id`).all() as CaseRow[]).map(toCase);
    },
    /** D-410 slice 12e, its fourth part — a tenancy's open rent case, if one is. */
    rentCaseOf: (contract_id: string): AiAutomationCase | null => rentCaseOf(contract_id),
    /** D-410 slice 12e, its fourth part — every open rent case, oldest first: the sweep's, each following its tenancy. */
    openRentCases(): AiAutomationCase[] {
      return (db.prepare(`SELECT * FROM ai_automation_cases WHERE state='open' AND life IS NOT NULL AND json_valid(life)
        AND json_extract(life,'$.playbook')='rent' ORDER BY created_at, case_id`).all() as CaseRow[]).map(toCase);
    },
    /** D-410 slice 12e, its fourth part — the rent cases still keyed by themselves with a reminder asked or sent: one of
     *  these is the case a reminder's email landing back in the mailbox belongs to, until it moves to that email's thread.
     *  One whose reminder is asked counts before it is counted as sent: its email can land before its send returns. A case
     *  never reminded sent nothing, so is never looked at. */
    unthreadedRentCases(): AiAutomationCase[] {
      return (db.prepare(`SELECT * FROM ai_automation_cases WHERE thread_key LIKE 'rent:%' AND life IS NOT NULL
        AND json_valid(life) AND json_extract(life,'$.playbook')='rent'
        AND (json_extract(life,'$.reminded')=1 OR json_extract(life,'$.reminders')>0)
        ORDER BY created_at, case_id`).all() as CaseRow[]).map(toCase);
    },
    /** D-410 slice 12b — a reminder's own email, as its send named it (`sent`, `reminderSentOf`) or once its copy landed
     *  back in the mailbox (`mail`): the case keeps it as its newest reminder, which the next one answers, and a case
     *  still keyed by itself moves to that email's thread, so the client's reply lands in it. Only to a thread no other
     *  case holds: one that is taken leaves the case where it is. `sent` null: its send gave no Message-ID, and an older
     *  reminder's is forgotten. Whether the case moved. A case with no details is left as it is. */
    async reminderLanded(case_id: string, landed: {
      readonly thread_key?: string; readonly slug: string; readonly thread_id: string | null;
      readonly mail?: { readonly slug: string; readonly record_id: string };
      readonly sent?: { readonly message_id: string; readonly in_reply_to?: string } | null;
    }): Promise<boolean> {
      const done = await changeDetails(case_id, (read) => {
        if (read === null) return null;
        const { reminder_sent: earlier, ...kept } = read;
        const sent = landed.sent === undefined ? earlier : landed.sent;
        return {
          ...kept, slug: landed.slug,
          ...(landed.thread_id !== null ? { thread_id: landed.thread_id } : {}),
          ...(landed.mail !== undefined ? { reminder_mail: { slug: landed.mail.slug, record_id: landed.mail.record_id } } : {}),
          ...(sent != null ? { reminder_sent: sent } : {}),
        } satisfies AiAutomationCaseDetails;
      }, (wrote): boolean => {
        if (!wrote) return false;
        const row = db.prepare('SELECT thread_key FROM ai_automation_cases WHERE case_id=?').get(case_id) as { thread_key: string };
        // D-410 slice 12e, its fourth part — a rent case's too, keyed by itself until then.
        if (landed.thread_key === undefined
          || (!isAiAutomationInvoiceCaseKey(row.thread_key) && !isAiAutomationRentCaseKey(row.thread_key))
          || db.prepare('SELECT 1 FROM ai_automation_cases WHERE thread_key=?').get(landed.thread_key) !== undefined) {
          return false;
        }
        return db.prepare('UPDATE ai_automation_cases SET thread_key=? WHERE case_id=?').run(landed.thread_key, case_id).changes === 1;
      });
      if (done?.wrote !== true) return false;
      changed(case_id);
      return done.result;
    },
    details,
    /** The highest rank among the sender's OTHER open cases with this automation (§2: a customer whose complaint is
     *  Important does not start again at the floor by opening a new thread). */
    openCaseRankOf(dish_id: string, sender_key: string, except_case_id: string): IncidentRank | undefined {
      const rows = db.prepare(`SELECT rank FROM ai_automation_cases WHERE dish_id=? AND sender_key=? AND state='open' AND case_id<>?`)
        .all(dish_id, sender_key, except_case_id) as { rank: string }[];
      let best: IncidentRank | undefined;
      for (const { rank } of rows) {
        if (isIncidentRank(rank)) best = best === undefined ? rank : higherIncidentRank(best, rank);
      }
      return best;
    },
    /** D-410 §12f. Bind only on a confirmed match. Read the life again under the transaction
     * so a takeover during the tracker read sticks. No model rating to fall back to on a later floor change. */
    recordHiring(case_id: string, input: {
      tracker?: HiringTracker; rank: IncidentRank; forged: boolean; chat_session_id: string;
    }): AiAutomationCase | null {
      const saved = db.transaction(() => {
        const current = caseById(case_id);
        if (current === null) return null;
        const life = input.tracker === undefined || current.life.playbook === 'hiring'
          ? current.life : switchToHiringCase(current.life, input.tracker);
        if (life === null) return null;
        db.prepare(`UPDATE ai_automation_cases SET rank=?, rated_max=NULL, forged=MAX(forged,?),
          life=?, timer_at=NULL, chat_session_id=?, updated_at=? WHERE case_id=?`)
          .run(higherIncidentRank(current.rank, input.rank), input.forged ? 1 : 0, JSON.stringify(life),
            input.chat_session_id, now(), case_id);
        return caseById(case_id);
      })();
      if (saved !== null) changed(case_id);
      return saved;
    },
    /** The rank worked out for a message, and what it read: the rating raises `rated_max`, a failed authentication
     *  marks the case for as long as it lasts, and the variables fold by arrival (each keeps the newest value read). */
    async rate(case_id: string, update: {
      rank: IncidentRank; rated: IncidentRank | null; forged: boolean; variables: AiAutomationVariables; chat_session_id?: string;
    }): Promise<void> {
      const done = await changeDetails(case_id, (read) => {
        if (read === null) return null;
        const variables: Record<string, string | boolean> = { ...read.variables };
        for (const [name, value] of Object.entries(update.variables)) variables[name] = value;
        return { ...read, variables } satisfies AiAutomationCaseDetails;
      }, (): void => {
        const current = caseById(case_id)!;
        const rated_max = update.rated === null ? current.rated_max ?? null
          : current.rated_max === undefined ? update.rated : higherIncidentRank(update.rated, current.rated_max);
        db.prepare(`UPDATE ai_automation_cases SET rank=?, rated_max=?, forged=MAX(forged,?),
          chat_session_id=COALESCE(?,chat_session_id), updated_at=? WHERE case_id=?`)
          .run(update.rank, rated_max, update.forged ? 1 : 0, update.chat_session_id ?? null, now(), case_id);
      });
      if (done !== undefined) changed(case_id);
    },
    /** D-410 part 5e, step 2 — the case's price as its newest email's arrival worked it out (§3.9): it replaces the
     *  one before, which was for what the sender asked then. Sealed with the case's details, written as any change to
     *  them is, only over those read (`changeDetails`); a case whose details are gone is left as it is. */
    async notePrice(case_id: string, price: AiAutomationCasePrice): Promise<void> {
      const done = await changeDetails(case_id, (read) => read === null ? null : { ...read, price } satisfies AiAutomationCaseDetails,
        () => undefined);
      if (done?.wrote === true) changed(case_id);
    },
    /** The sender's other open cases with this automation, highest rank first (the turn's message names them). */
    otherOpenCases(dish_id: string, sender_key: string, except_case_id: string): Array<{ case_id: string; rank: IncidentRank }> {
      const rows = db.prepare(`SELECT case_id, rank FROM ai_automation_cases WHERE dish_id=? AND sender_key=? AND state='open' AND case_id<>?
        ORDER BY updated_at DESC LIMIT 20`).all(dish_id, sender_key, except_case_id) as { case_id: string; rank: string }[];
      return rows.filter((row) => isIncidentRank(row.rank)).map((row) => ({ case_id: row.case_id, rank: row.rank as IncidentRank }));
    },
    /** D-410 part 5b, step 2 — the person's lead in a CRM, from another of their cases with any automation (one lead
     *  per person, §7.3): the record it is, or the run making it while its id is not known. The newest made: a case
     *  that found its person's lead gone made a newer one, and an older case still names the one that went. ⛔ By when
     *  the lead was made, never by when its case last changed: an older case's next message would put the lead the
     *  owner deleted first, and a second lead would be made beside the one that is there. */
    crmLeadOf(sender_key: string, create: string, except_case_id: string): AiAutomationCrmLead | null {
      const row = db.prepare(`SELECT life FROM ai_automation_cases WHERE sender_key=? AND case_id<>? AND life IS NOT NULL
        AND json_valid(life) AND (json_extract(life,'$.lead_record.create')=? OR json_extract(life,'$.lead_run.create')=?)
        ORDER BY COALESCE(json_extract(life,'$.lead_record.made_at'), json_extract(life,'$.lead_run.made_at')) DESC,
          updated_at DESC LIMIT 1`)
        .get(sender_key, except_case_id, create, create) as { life: string } | undefined;
      if (row === undefined) return null;
      const life = lifeOfRow(row.life);
      if (life.lead_record?.create === create) return { record: life.lead_record };
      if (life.lead_run?.create === create) return { run: life.lead_run };
      return null;
    },
    /** D-410 part 5b, step 2 (ii) — the cases keeping this run as their lead in a CRM while its record's id is not known:
     *  the case that sent it, and each of the person's later cases that kept it while the gate held it. Oldest first. */
    caseIdsByLeadRun(run_id: string): string[] {
      const rows = db.prepare(`SELECT case_id FROM ai_automation_cases WHERE life IS NOT NULL AND json_valid(life)
        AND json_extract(life,'$.lead_run.run_id')=? ORDER BY created_at, case_id`).all(run_id) as { case_id: string }[];
      return rows.map((row) => row.case_id);
    },
    /** D-410 part 5c, step 3b — the case whose booking call waits in this run, held at its app's gate. */
    caseIdByBookingRun(run_id: string): string | undefined {
      const row = db.prepare(`SELECT case_id FROM ai_automation_cases WHERE life IS NOT NULL AND json_valid(life)
        AND json_extract(life,'$.booking_run.run_id')=? ORDER BY created_at, case_id LIMIT 1`).get(run_id) as { case_id: string } | undefined;
      return row?.case_id;
    },
    /** D-410 part 5d, step 3c — every open order's case, the sweep's: keyed by its order (`order:<order key>`, an order
     *  key always `ord:`), its playbook the order's. */
    openOrderCases(): AiAutomationCase[] {
      return (db.prepare(`SELECT * FROM ai_automation_cases WHERE state='open' AND thread_key LIKE 'order:ord:%'
        AND life IS NOT NULL AND json_valid(life) AND json_extract(life,'$.playbook')='order' ORDER BY created_at, case_id`)
        .all() as CaseRow[]).map(toCase);
    },
    /** The sender's open cases with this automation (a floor's fact ended: each case's rank is worked out again). */
    openCasesOf(dish_id: string, sender_key: string): AiAutomationCase[] {
      return (db.prepare(`SELECT * FROM ai_automation_cases WHERE dish_id=? AND sender_key=? AND state='open'`)
        .all(dish_id, sender_key) as CaseRow[]).map(toCase);
    },
    /** §2 — whether the automation has answered this sender: the new-sender floor's fact. */
    answered(dish_id: string, sender_key: string): boolean {
      return db.prepare('SELECT 1 FROM ai_automation_answered WHERE dish_id=? AND sender_key=?').get(dish_id, sender_key) !== undefined;
    },
    /** The first reply to the sender, seen in one of the automation's cases. True the first time only. */
    markAnswered(dish_id: string, sender_key: string): boolean {
      return db.prepare('INSERT OR IGNORE INTO ai_automation_answered (dish_id,sender_key,answered_at) VALUES (?,?,?)')
        .run(dish_id, sender_key, now()).changes === 1;
    },
    /** A rank worked out again when a floor's fact ended: it falls back to the highest the AI rated and any floor
     *  still holding (§2, ruling 11). */
    setRank(case_id: string, rank: IncidentRank): void {
      if (db.prepare('UPDATE ai_automation_cases SET rank=?, updated_at=? WHERE case_id=?').run(rank, now(), case_id).changes > 0) {
        changed(case_id);
      }
    },
    /** Slice 4a — the playbook's `raise` (§7.1), and the AI's own reading behind it: the rank becomes at least `rank`,
     *  and so does the highest the AI rated, so a later message rated lower does not take it back down (§11 Q4). */
    raise(case_id: string, rank: IncidentRank): void {
      const current = caseById(case_id);
      if (current === null) return;
      const rated_max = current.rated_max === undefined ? rank : higherIncidentRank(current.rated_max, rank);
      db.prepare('UPDATE ai_automation_cases SET rank=?, rated_max=?, updated_at=? WHERE case_id=?')
        .run(higherIncidentRank(current.rank, rank), rated_max, now(), case_id);
      changed(case_id);
    },
    /** Slice 4a — one event in the case's playbook, stepped and kept in one transaction, so two events cannot both
     *  step from the same life: the case's state, whether it is open or handed over, and its next timer. Null when the
     *  case is gone. */
    step(case_id: string, event: AiAutomationCaseEvent, settings: AiAutomationCaseStepSettings = {}): AiAutomationCaseStep | null {
      const stepped = db.transaction(() => stepInTransaction(case_id, event, settings))();
      if (stepped !== null) changed(case_id);
      return stepped;
    },
    /** D-410 part 5a — the case moved to another playbook (§7.4), kept in one transaction with its next timer. Null when
     *  nothing moved: the case is gone, already in that playbook, or held by the owner, who keeps its playbook. Part 5c,
     *  step 2b — or a booking case that keeps a booking or waits on its call, which stays one. */
    switchPlaybook(case_id: string, to: AiAutomationPlaybookId): AiAutomationCaseLife | null {
      const switched = db.transaction((): AiAutomationCaseLife | null => {
        const row = db.prepare('SELECT * FROM ai_automation_cases WHERE case_id=?').get(case_id) as CaseRow | undefined;
        if (row === undefined) return null;
        const next = switchAiAutomationCasePlaybook(lifeOfRow(row.life), to, now());
        if (next === null) return null;
        db.prepare('UPDATE ai_automation_cases SET life=?, state=?, handed_over=?, timer_at=?, updated_at=? WHERE case_id=?')
          .run(JSON.stringify(next), next.closed ? 'closed' : 'open', next.handed_over ? 1 : 0,
            aiAutomationCaseNextTimerAt(next) ?? null, now(), case_id);
        return next;
      })();
      if (switched !== null) changed(case_id);
      return switched;
    },
    /** D-410 slice 12e, its second part — the case became a tenant's request on its sender's live contract (ruling 32),
     *  kept in one transaction with its next timer. Null when nothing moved (`switchToTenantRequestCase`): the case is
     *  gone or a tenant's already, the owner holds it, or it follows an order, an invoice, an errand, a store's order or
     *  a booking it keeps. */
    switchToTenantRequest(case_id: string, contract_id: string): AiAutomationCaseLife | null {
      const switched = db.transaction((): AiAutomationCaseLife | null => {
        const row = db.prepare('SELECT * FROM ai_automation_cases WHERE case_id=?').get(case_id) as CaseRow | undefined;
        if (row === undefined) return null;
        const next = switchToTenantRequestCase(lifeOfRow(row.life), contract_id);
        if (next === null) return null;
        db.prepare('UPDATE ai_automation_cases SET life=?, state=?, handed_over=?, timer_at=?, updated_at=? WHERE case_id=?')
          .run(JSON.stringify(next), next.closed ? 'closed' : 'open', next.handed_over ? 1 : 0,
            aiAutomationCaseNextTimerAt(next) ?? null, now(), case_id);
        return next;
      })();
      if (switched !== null) changed(case_id);
      return switched;
    },
    /** D-410 slice 12e, its second part — what a case read of `names`, replaced by what `read` holds of them: a tenant's
     *  request done and then reported again is a new repair, read afresh, so the one before's readings (its kind, which
     *  names the contractor) are not this one's. Written as any change to its details is (`changeDetails`). */
    async refreshVariables(case_id: string, names: readonly string[], read: AiAutomationVariables): Promise<void> {
      const done = await changeDetails(case_id, (details) => {
        if (details === null) return null;
        const variables: Record<string, string | boolean> = {};
        for (const [name, value] of Object.entries(details.variables)) if (!names.includes(name)) variables[name] = value;
        for (const name of names) {
          const value = read[name];
          if (value !== undefined) variables[name] = value;
        }
        return { ...details, variables } satisfies AiAutomationCaseDetails;
      }, () => undefined);
      if (done?.wrote === true) changed(case_id);
    },
    /** D-410 part 5a — a case closed without a step: its only email has nothing to answer (§7.4), so it is not worked.
     *  The next email in its thread opens it again, as for any closed case. Null when nothing closed: the case is gone,
     *  held by the owner, or closed already. */
    closeUnworked(case_id: string): AiAutomationCaseLife | null {
      const closed = db.transaction((): AiAutomationCaseLife | null => {
        const row = db.prepare('SELECT * FROM ai_automation_cases WHERE case_id=?').get(case_id) as CaseRow | undefined;
        if (row === undefined) return null;
        const life = lifeOfRow(row.life);
        if (life.closed || life.handed_over) return null;
        const next: AiAutomationCaseLife = { ...life, closed: true };
        db.prepare("UPDATE ai_automation_cases SET life=?, state='closed', reapproval=NULL, timer_at=?, updated_at=? WHERE case_id=?")
          .run(JSON.stringify(next), aiAutomationCaseNextTimerAt(next) ?? null, now(), case_id);
        return next;
      })();
      if (closed !== null) changed(case_id);
      return closed;
    },
    /** D-410 slice 12a — an outreach case whose person is on the owner's stop list stops (Purpose, §3.2): no follow-up can
     *  go to them. Null when nothing stopped: the case is gone, not outreach, or closed already. */
    stopOutreach(case_id: string): AiAutomationCaseLife | null {
      const stopped = db.transaction((): AiAutomationCaseLife | null => {
        const row = db.prepare('SELECT * FROM ai_automation_cases WHERE case_id=?').get(case_id) as CaseRow | undefined;
        if (row === undefined) return null;
        const life = lifeOfRow(row.life);
        if (life.playbook !== 'outreach' || life.closed) return null;
        const next: AiAutomationCaseLife = { ...life, state: 'stopped', closed: true };
        db.prepare("UPDATE ai_automation_cases SET life=?, state='closed', timer_at=NULL, updated_at=? WHERE case_id=?")
          .run(JSON.stringify(next), now(), case_id);
        return next;
      })();
      if (stopped !== null) changed(case_id);
      return stopped;
    },
    /** D-410 slice 12a — an outreach case whose watch ended, or whose automation no longer follows it up (ruling 29): its
     *  person replied where the automation did not see it (`replied`), the owner cancelled the watch, took it back or
     *  wrote in the thread, the message bounced, or the automation's follow-ups were turned off. No follow-up goes after.
     *  Null when nothing ended: the case is gone, not outreach, or closed already. */
    endOutreach(case_id: string, replied: boolean): AiAutomationCaseLife | null {
      const ended = db.transaction((): AiAutomationCaseLife | null => {
        const row = db.prepare('SELECT * FROM ai_automation_cases WHERE case_id=?').get(case_id) as CaseRow | undefined;
        if (row === undefined) return null;
        const life = lifeOfRow(row.life);
        if (life.playbook !== 'outreach' || life.closed) return null;
        const next: AiAutomationCaseLife = { ...life, state: replied ? 'replied' : 'ended', closed: true };
        db.prepare("UPDATE ai_automation_cases SET life=?, state='closed', timer_at=NULL, updated_at=? WHERE case_id=?")
          .run(JSON.stringify(next), now(), case_id);
        return next;
      })();
      if (ended !== null) changed(case_id);
      return ended;
    },
    /** D-410 slice 12a — the open outreach cases and the watch each follows up, oldest first: the sweep ends each whose
     *  watch ended. */
    openOutreachCases(): Array<{ readonly case_id: string; readonly dish_id: string; readonly watch_id: string }> {
      return db.prepare(`SELECT case_id, dish_id, json_extract(life,'$.watch_id') AS watch_id FROM ai_automation_cases
        WHERE state='open' AND life IS NOT NULL AND json_valid(life) AND json_extract(life,'$.playbook')='outreach'
        ORDER BY created_at, case_id LIMIT 256`).all() as Array<{ case_id: string; dish_id: string; watch_id: string }>;
    },
    /** D-410 slice 12a — the Chat of an outreach case's thread, kept once it has one: its turns and its asks are there. */
    attachChat(case_id: string, chat_session_id: string): void {
      const result = db.prepare('UPDATE ai_automation_cases SET chat_session_id=? WHERE case_id=? AND chat_session_id IS NULL')
        .run(chat_session_id, case_id);
      if (result.changes > 0) changed(case_id);
    },
    /** Cases whose timer has come due, soonest first. */
    dueTimers(limit: number): AiAutomationCase[] {
      return (db.prepare('SELECT * FROM ai_automation_cases WHERE timer_at IS NOT NULL AND timer_at<=? ORDER BY timer_at LIMIT ?')
        .all(now(), limit) as CaseRow[]).map(toCase);
    },
    /** When the next case timer comes due, if any does. */
    nextTimerAt(): number | undefined {
      const row = db.prepare('SELECT MIN(timer_at) AS at FROM ai_automation_cases WHERE timer_at IS NOT NULL').get() as { at: number | null };
      return row.at ?? undefined;
    },
    /** Retry an interrupted timer. If it already advanced the reminder, keep that slot for a fresh approval. */
    deferTimer(case_id: string, at: number, review?: Extract<Reapproval, { send: 'invoice' | 'rent' }>): void {
      if (review !== undefined) {
        db.prepare(`UPDATE ai_automation_cases SET timer_at=?, reapproval=? WHERE case_id=? AND state='open' AND handed_over=0
          AND json_extract(life,'$.reminded')=1 AND json_extract(life,'$.slot')=?`)
          .run(at, JSON.stringify(review), case_id, review.reminder);
        return;
      }
      db.prepare('UPDATE ai_automation_cases SET timer_at=? WHERE case_id=? AND timer_at IS NOT NULL').run(at, case_id);
    },
    /** A waiting message held back (its automation paused): looked at again at `at`, no attempt counted. */
    defer(message: Pick<AiAutomationMessage, 'dish_id' | 'slug' | 'record_id'>, at: number): void {
      db.prepare(`UPDATE ai_automation_messages SET next_at=?, updated_at=? WHERE dish_id=? AND slug=? AND record_id=? AND state='waiting'`)
        .run(at, now(), message.dish_id, message.slug, message.record_id);
    },
    /** The case's messages still waiting for their turn that were handed by `before`, withdrawn with `reason`: the owner
     *  answered them (ruling 15). How many. */
    withdrawWaiting(case_id: string, before: number, reason: string): number {
      return db.prepare(`UPDATE ai_automation_messages SET state='dropped', reason=?, updated_at=?
        WHERE case_id=? AND state='waiting' AND created_at<=?`).run(reason, now(), case_id, before).changes;
    },
    /** Slice 4a — handed back (ruling 15): the case's newest message that has no answer waits again, now, as a new one,
     *  its attempts counted afresh. One the automation rated and stepped once already (its turn was queued) is marked
     *  `again`, so it is not rated or stepped a second time. Null when every message has its answer. Nothing older
     *  waits again: what the take-over withdrew does not come back on its own. */
    requeueNewest(case_id: string): AiAutomationMessage | null {
      return db.transaction((): AiAutomationMessage | null => {
        const newest = db.prepare(`SELECT * FROM ai_automation_messages WHERE case_id=? AND answered_at IS NULL
          ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(case_id) as AiAutomationMessage | undefined;
        if (newest === undefined) return null;
        const at = now();
        // Rated and stepped once: its turn was queued, or it was dropped after its step (a case it closed, a turn that
        // would not start). Dropped before (withdrawn, gone, not worked) it was never rated, and is rated now.
        const stepped = newest.state === 'queued' || newest.turn_id !== null
          || (newest.state === 'dropped' && (newest.reason === 'case_closed' || newest.reason === 'start_failed'));
        db.prepare(`UPDATE ai_automation_messages SET state='waiting', attempts=0, next_at=?, reason=NULL, again=?, begun_at=NULL,
          updated_at=? WHERE dish_id=? AND slug=? AND record_id=?`)
          .run(at, stepped ? 1 : 0, at, newest.dish_id, newest.slug, newest.record_id);
        return db.prepare('SELECT * FROM ai_automation_messages WHERE dish_id=? AND slug=? AND record_id=?')
          .get(newest.dish_id, newest.slug, newest.record_id) as AiAutomationMessage;
      })();
    },
    hasUnanswered(case_id: string): boolean {
      return db.prepare('SELECT 1 FROM ai_automation_messages WHERE case_id=? AND answered_at IS NULL LIMIT 1')
        .get(case_id) !== undefined;
    },
    /** The newest message handed to the case: the one a reminder follows up. */
    newestMessageOf(case_id: string): AiAutomationMessage | null {
      return (db.prepare('SELECT * FROM ai_automation_messages WHERE case_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1')
        .get(case_id) as AiAutomationMessage | undefined) ?? null;
    },
    /** Slice 4a — the messages handed to the case, newest first: the emails a reply's promises are checked against
     *  (§3.4, 8). */
    messagesOf(case_id: string, limit: number): AiAutomationMessage[] {
      return db.prepare('SELECT * FROM ai_automation_messages WHERE case_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?')
        .all(case_id, limit) as AiAutomationMessage[];
    },
    /** D-410 slice 10 — whether the case holds a message handed to it after `email` (§4.1), in the order its newest is
     *  read by: the customer wrote again after the email a reply answers, or a reminder follows up. Whatever became of
     *  that message counts: it was written. False when `email` is not one of the case's. */
    newerMessageThan(case_id: string, email: { readonly slug: string; readonly record_id: string }): boolean {
      const that = db.prepare('SELECT created_at, rowid AS row FROM ai_automation_messages WHERE case_id=? AND slug=? AND record_id=?')
        .get(case_id, email.slug, email.record_id) as { created_at: number; row: number } | undefined;
      return that !== undefined && db.prepare(
        'SELECT 1 FROM ai_automation_messages WHERE case_id=? AND (created_at>? OR (created_at=? AND rowid>?)) LIMIT 1',
      ).get(case_id, that.created_at, that.created_at, that.row) !== undefined;
    },
    /** 2026-12-27 — whether the case holds a message newer than `email` whose own turn is still to come (§4.1): that turn is
     *  given `email` to answer too when its reply was withdrawn (`earlierUnanswered`). False once each newer one's turn
     *  began, or none will: a reply to `email` withdrawn then would be answered by nobody. */
    newerTurnToCome(case_id: string, email: { readonly slug: string; readonly record_id: string }): boolean {
      const that = db.prepare('SELECT created_at, rowid AS row FROM ai_automation_messages WHERE case_id=? AND slug=? AND record_id=?')
        .get(case_id, email.slug, email.record_id) as { created_at: number; row: number } | undefined;
      return that !== undefined && db.prepare(`SELECT 1 FROM ai_automation_messages WHERE case_id=? AND (created_at>? OR (created_at=?
        AND rowid>?)) AND begun_at IS NULL AND state IN ('waiting','queued') LIMIT 1`)
        .get(case_id, that.created_at, that.created_at, that.row) !== undefined;
    },
    /** D-410 slice 10 — the case's earlier emails the turn of `email` is given to answer too (§4.1): each one older than it
     *  with no answer, whose own reply was withdrawn when the customer wrote again, and none waits for the owner. One a
     *  later turn carried is not given again unless that turn's own reply was withdrawn the same way: that turn answered
     *  it (its reply that went answered both, `answerMessage`), judged it needed none, or waits for the owner with it.
     *  One this very email's turn was given stays its own: it is asked again as that turn begins. Oldest first. */
    earlierUnanswered(case_id: string, email: { readonly slug: string; readonly record_id: string }): Array<{ slug: string; record_id: string }> {
      const that = db.prepare('SELECT created_at, rowid AS row FROM ai_automation_messages WHERE case_id=? AND slug=? AND record_id=?')
        .get(case_id, email.slug, email.record_id) as { created_at: number; row: number } | undefined;
      if (that === undefined) return [];
      // Its own reply went no further: withdrawn because the customer wrote again.
      const replaced = (m: string): string => `EXISTS (SELECT 1 FROM ai_automation_actions a WHERE a.case_id=${m}.case_id
        AND a.tool_name=@tool AND a.outcome='withdrawn' AND a.withdrawn_because='newer_message'
        AND a.settles='message:'||${m}.slug||'/'||${m}.record_id)`;
      return db.prepare(`SELECT m.slug, m.record_id FROM ai_automation_messages m
        WHERE m.case_id=@case_id AND (m.created_at<@at OR (m.created_at=@at AND m.rowid<@row)) AND m.answered_at IS NULL
          AND ${replaced('m')}
          AND NOT EXISTS (SELECT 1 FROM ai_automation_actions p WHERE p.case_id=m.case_id AND p.tool_name=@tool
            AND p.outcome IS NULL AND p.settles='message:'||m.slug||'/'||m.record_id)
          AND (m.carried_by IS NULL OR m.carried_by=@own OR EXISTS (SELECT 1 FROM ai_automation_messages k WHERE k.case_id=m.case_id
            AND k.slug||'/'||k.record_id=m.carried_by AND ${replaced('k')}))
        ORDER BY m.created_at, m.rowid`)
        .all({ case_id, at: that.created_at, row: that.row, own: `${email.slug}/${email.record_id}`, tool: AI_AUTOMATION_REPLY_TOOL }) as
          Array<{ slug: string; record_id: string }>;
    },
    /** D-410 slice 10 — the turn of `by` was given `emails` to answer too: a reply to `by` that goes answers them. */
    carry(case_id: string, emails: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>,
      by: { readonly slug: string; readonly record_id: string }): void {
      const mark = db.prepare('UPDATE ai_automation_messages SET carried_by=?, updated_at=? WHERE case_id=? AND slug=? AND record_id=?');
      db.transaction(() => {
        for (const email of emails) mark.run(`${by.slug}/${by.record_id}`, now(), case_id, email.slug, email.record_id);
      })();
    },
    /** 2026-12-27 — the turn of `email` begins: it is no longer one still to come (`newerTurnToCome`). */
    turnBegan(case_id: string, email: { readonly slug: string; readonly record_id: string }): void {
      const at = now();
      db.prepare('UPDATE ai_automation_messages SET begun_at=?, updated_at=? WHERE case_id=? AND slug=? AND record_id=?')
        .run(at, at, case_id, email.slug, email.record_id);
    },
    /** A message handed to its case: once per message and automation. False when it was handed already. */
    enqueue(input: { dish_id: string; slug: string; record_id: string; case_id: string }): boolean {
      const at = now();
      return db.prepare(`INSERT OR IGNORE INTO ai_automation_messages
        (dish_id,slug,record_id,case_id,state,attempts,next_at,turn_id,reason,created_at,updated_at)
        VALUES (?,?,?,?,'waiting',0,?,NULL,NULL,?,?)`)
        .run(input.dish_id, input.slug, input.record_id, input.case_id, at, at, at).changes === 1;
    },
    /** Messages waiting to be rated whose time has come, oldest first. */
    due(limit: number): AiAutomationMessage[] {
      return db.prepare(`SELECT * FROM ai_automation_messages WHERE state='waiting' AND next_at<=? ORDER BY next_at, created_at LIMIT ?`)
        .all(now(), limit) as AiAutomationMessage[];
    },
    /** When the next waiting message comes due, if any does. */
    nextDueAt(): number | undefined {
      const row = db.prepare(`SELECT MIN(at) AS at FROM (SELECT MIN(next_at) AS at FROM ai_automation_messages WHERE state='waiting'
        UNION ALL SELECT MIN(next_at) AS at FROM ai_automation_contractor_replies WHERE state='waiting')`).get() as { at: number | null };
      return row.at ?? undefined;
    },
    message(dish_id: string, slug: string, record_id: string): AiAutomationMessage | null {
      return (db.prepare('SELECT * FROM ai_automation_messages WHERE dish_id=? AND slug=? AND record_id=?')
        .get(dish_id, slug, record_id) as AiAutomationMessage | undefined) ?? null;
    },
    /** Slice 4a — the case's reply to a message went: it has its answer. False when it had one already. Slice 10 — and so
     *  have the earlier emails its turn was given to answer too (`carry`). */
    answerMessage(dish_id: string, slug: string, record_id: string, at: number): boolean {
      return db.transaction((): boolean => {
        const moved = db.prepare(`UPDATE ai_automation_messages SET answered_at=?, updated_at=?
          WHERE dish_id=? AND slug=? AND record_id=? AND answered_at IS NULL`).run(at, now(), dish_id, slug, record_id).changes === 1;
        db.prepare(`UPDATE ai_automation_messages SET answered_at=?, updated_at=? WHERE dish_id=? AND carried_by=? AND answered_at IS NULL
          AND case_id=(SELECT case_id FROM ai_automation_messages WHERE dish_id=? AND slug=? AND record_id=?)`)
          .run(at, now(), dish_id, `${slug}/${record_id}`, dish_id, slug, record_id);
        return moved;
      })();
    },
    /** Slice 4a — the owner replied in the thread: every message the case had by then has its answer. How many. */
    answerMessagesBefore(case_id: string, at: number): number {
      return db.prepare(`UPDATE ai_automation_messages SET answered_at=?, updated_at=?
        WHERE case_id=? AND created_at<=? AND answered_at IS NULL`).run(at, now(), case_id, at).changes;
    },
    /** A rating that failed: tried again after `retry_at`. */
    retry(message: Pick<AiAutomationMessage, 'dish_id' | 'slug' | 'record_id'>, retry_at: number, reason: string): void {
      db.prepare(`UPDATE ai_automation_messages SET attempts=attempts+1, next_at=?, reason=?, updated_at=?
        WHERE dish_id=? AND slug=? AND record_id=? AND state='waiting'`)
        .run(retry_at, reason, now(), message.dish_id, message.slug, message.record_id);
    },
    settle(message: Pick<AiAutomationMessage, 'dish_id' | 'slug' | 'record_id'>, state: Exclude<AiAutomationMessageState, 'waiting'>,
      fields: { turn_id?: string; reason?: string } = {}): void {
      db.prepare(`UPDATE ai_automation_messages SET state=?, turn_id=COALESCE(?,turn_id), reason=COALESCE(?,reason), updated_at=?
        WHERE dish_id=? AND slug=? AND record_id=?`)
        .run(state, fields.turn_id ?? null, fields.reason ?? null, now(), message.dish_id, message.slug, message.record_id);
    },
    /** Slice 4a — an action its cell decided, into the log. A run or a refusal is settled as it is logged; an ask
     *  waits for its answer. A hold already logged is not logged again (an ask re-shown is that ask). */
    logAction(input: {
      readonly case_id: string; readonly dish_id: string; readonly session_id: string; readonly turn_id: string;
      readonly tool_name: string; readonly grid: GridDecision; readonly hold_run_id?: string; readonly args_hash: string;
      readonly settles?: string;
    }): AiAutomationAction | null {
      const at = now();
      const decision = input.grid.action;
      const outcome: AiAutomationActionOutcome | null = decision === 'run' ? 'auto' : decision === 'refuse' ? 'refused' : null;
      const action_id = `act_${randomUUID()}`;
      // D-410 slice 7 — with the keys its call is learned under, whether its approval teaches them (ruling 24).
      const learning = input.grid.learning;
      const keys = (learning?.keys ?? []).filter((key): key is string => typeof key === 'string' && key.length > 0);
      const inserted = db.transaction((): boolean => {
        const added = db.prepare(`INSERT OR IGNORE INTO ai_automation_actions
          (action_id,case_id,dish_id,session_id,turn_id,tool_name,decision,cell,rehearsal,grid,hold_run_id,args_hash,outcome,
           decided_at,settled_at,settles)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(action_id, input.case_id, input.dish_id, input.session_id, input.turn_id, input.tool_name, decision,
            input.grid.cell, input.grid.rehearsal === true ? 1 : 0, JSON.stringify(input.grid), input.hold_run_id ?? null,
            input.args_hash, outcome, at, outcome === null ? null : at, input.settles ?? null).changes === 1;
        if (!added) return false;
        const keep = db.prepare('INSERT OR IGNORE INTO ai_automation_action_keys (action_id,dish_id,key_hash,teaches) VALUES (?,?,?,?)');
        for (const key of new Set(keys)) keep.run(action_id, input.dish_id, key, learning?.teaches === true ? 1 : 0);
        return true;
      })();
      if (!inserted) return null;
      changed(input.case_id);
      return toAction(db.prepare('SELECT * FROM ai_automation_actions WHERE action_id=?').get(action_id) as ActionRow);
    },
    /** 2026-12-25 — a call its cell let run is kept as done from the moment it is let go. This is what it came to when it
     *  was not done: `failed`, or `withdrawn` (a send kept as a draft, the case being the owner's by then; what was let go
     *  as a draft was one). The newest such call of its turn, once; null when the log holds none. */
    ranOtherwise(run: { readonly case_id: string; readonly turn_id: string; readonly tool_name: string; readonly args_hash: string },
      outcome: 'failed' | 'withdrawn'): AiAutomationAction | null {
      const row = db.prepare(`UPDATE ai_automation_actions SET outcome=?, settled_at=? WHERE rowid=(SELECT rowid FROM
        ai_automation_actions WHERE case_id=? AND turn_id=? AND tool_name=? AND args_hash=? AND decision='run' AND outcome='auto'
        AND (?='failed' OR json_extract(grid,'$.action_rank')>=2) ORDER BY rowid DESC LIMIT 1) RETURNING *`)
        .get(outcome, now(), run.case_id, run.turn_id, run.tool_name, run.args_hash, outcome) as ActionRow | undefined;
      if (row === undefined) return null;
      changed(row.case_id);
      return toAction(row);
    },
    /** D-410 part 5d, step 3b — the owner's ask a waiting action was put as, once it was raised: kept once, and only while
     *  the action still waits (an answer that got there first leaves nothing to withdraw). */
    noteAsk(action_id: string, ask_id: string): boolean {
      return db.prepare('UPDATE ai_automation_actions SET ask_id=? WHERE action_id=? AND outcome IS NULL AND ask_id IS NULL')
        .run(ask_id, action_id).changes === 1;
    },
    /** The logged ask a held write answers, if one does. */
    actionByHold(hold_run_id: string): AiAutomationAction | null {
      const row = db.prepare('SELECT * FROM ai_automation_actions WHERE hold_run_id=?').get(hold_run_id) as ActionRow | undefined;
      return row === undefined ? null : toAction(row);
    },
    /** Slice 4a, part 2's last step — asks the owner approved together, every ask of one kind at once (§15.5): each is
     *  marked with the group once its approval is in, so learning counts the group once per key, not once per ask
     *  (ruling 14). Marked whatever its held write has done since (it may have run already), but never moved from one
     *  group to another. How many were marked. */
    markApprovedTogether(hold_run_ids: readonly string[], group_id: string): number {
      const mark = db.prepare(`UPDATE ai_automation_actions SET approved_with=? WHERE hold_run_id=? AND decision='ask'
        AND approved_with IS NULL`);
      return db.transaction((): number => {
        let marked = 0;
        for (const hold_run_id of new Set(hold_run_ids)) marked += mark.run(group_id, hold_run_id).changes;
        return marked;
      })();
    },
    /** D-410 slice 7 — a group's mark taken back from an ask its approval did not answer (another channel answered it
     *  first, or the approval failed): it counts on its own again. Only while it is still in that group. */
    unmarkApprovedTogether(hold_run_id: string, group_id: string): boolean {
      return db.prepare('UPDATE ai_automation_actions SET approved_with=NULL WHERE hold_run_id=? AND approved_with=?')
        .run(hold_run_id, group_id).changes === 1;
    },
    /** D-410 slice 7 — the keys a call of the automation's turn is learned under, kept as the gate reads its learning,
     *  each with its call sealed and its ranks. A key kept already keeps its row; one whose call could not be sealed
     *  (the vault locked) is sealed the next time it is seen. */
    noteLearnKeys(input: {
      readonly dish_id: string; readonly tool_name: string; readonly action_rank: number; readonly incident_rank: IncidentRank;
      readonly term: string | null; readonly keys: ReadonlyArray<{ readonly key_hash: string; readonly atom: AiAutomationLearnAtom }>;
    }): void {
      const at = now();
      for (const key of input.keys) {
        const kept = db.prepare('SELECT atom FROM ai_automation_learn_keys WHERE dish_id=? AND key_hash=?')
          .get(input.dish_id, key.key_hash) as { atom: string | null } | undefined;
        if (kept !== undefined && kept.atom !== null) continue;
        let sealed: string | null = null;
        try {
          sealed = codec.sealSync(key.atom);
        } catch {
          sealed = null; // the vault is locked: the key still learns, and its call is sealed the next time
        }
        if (kept === undefined) {
          db.prepare(`INSERT OR IGNORE INTO ai_automation_learn_keys
            (dish_id,key_hash,atom,tool_name,action_rank,incident_rank,term,seen_at) VALUES (?,?,?,?,?,?,?,?)`)
            .run(input.dish_id, key.key_hash, sealed, input.tool_name, input.action_rank, input.incident_rank, input.term, at);
        } else if (sealed !== null) {
          db.prepare('UPDATE ai_automation_learn_keys SET atom=? WHERE dish_id=? AND key_hash=? AND atom IS NULL')
            .run(sealed, input.dish_id, key.key_hash);
        }
      }
    },
    /** D-410 slice 7 — what the automation has learned of a call's keys (ruling 24): whether every one has a live rule,
     *  and the fewest approvals any holds toward its next. */
    learningOf(dish_id: string, key_hashes: readonly string[], at: number = now()): { readonly learned: boolean; readonly approvals: number } {
      if (key_hashes.length === 0) return { learned: false, approvals: 0 };
      let learned = true;
      let approvals = Number.POSITIVE_INFINITY;
      for (const key_hash of new Set(key_hashes)) {
        const row = learnKeyRow(dish_id, key_hash);
        if (!learnedLive(row, at)) learned = false;
        approvals = Math.min(approvals, approvalsOf(dish_id, key_hash, row, at).occasions);
      }
      return { learned, approvals };
    },
    /** D-410 slice 7 — an ask the owner approved as it was: each key it teaches is counted again, and one with three
     *  approvals within 30 days, after its last reset and its last rule, is learned for 30 days (ruling 24). The keys
     *  learned now. */
    teach(action_id: string, at: number = now()): string[] {
      return db.transaction((): string[] => {
        const action = db.prepare('SELECT * FROM ai_automation_actions WHERE action_id=?').get(action_id) as ActionRow | undefined;
        if (action === undefined || action.decision !== 'ask' || action.outcome !== 'approved') return [];
        const keys = db.prepare('SELECT key_hash FROM ai_automation_action_keys WHERE action_id=? AND teaches=1')
          .all(action_id) as Array<{ key_hash: string }>;
        const learned: string[] = [];
        for (const { key_hash } of keys) {
          const row = ensureLearnKey(action, key_hash, at);
          const counted = approvalsOf(action.dish_id, key_hash, row, at);
          if (counted.occasions < AI_AUTOMATION_LEARN_APPROVALS) continue;
          db.prepare(`UPDATE ai_automation_learn_keys SET learned_at=?, lapses_at=?, ended_at=NULL, end_reason=NULL,
            taught_by=? WHERE dish_id=? AND key_hash=?`)
            .run(at, at + AI_AUTOMATION_LEARNED_FOR_MS, JSON.stringify(counted.action_ids.slice(0, LEARN_TAUGHT_BY_KEPT)),
              action.dish_id, key_hash);
          learned.push(key_hash);
        }
        return learned;
      })();
    },
    resetLearning,
    /** Correct once. A second click must not end a rule the owner taught after the first correction. */
    wrongCall(dish_id: string, action_id: string): AiAutomationWrongCallResult | null {
      const result = db.transaction(() => {
        const row = db.prepare('SELECT * FROM ai_automation_actions WHERE dish_id=? AND action_id=?')
          .get(dish_id, action_id) as ActionRow | undefined;
        if (!row || !canCorrectAiAutomationAction(toAction(row))) return null;
        if (row.corrected_at != null) return { corrected_at: row.corrected_at, ended: 0 };
        const at = now();
        db.prepare('UPDATE ai_automation_actions SET corrected_at=? WHERE action_id=?').run(at, action_id);
        const ended = resetLearning(action_id, 'wrong_call', at).length;
        excludeDay(row.case_id, dish_id, at, 'correction');
        excludeDay(row.case_id, dish_id, row.decided_at, 'correction');
        return { case_id: row.case_id, corrected_at: at, ended };
      })();
      if (!result) return null;
      if (result.case_id) changed(result.case_id);
      return { corrected_at: result.corrected_at, ended: result.ended };
    },
    /** D-410 slice 7, part 2 — what a case's turn read, as the gate kept it (ruling 26): the owner's notes by their ids,
     *  or a lookup of the sender's records by its name. Kept once per turn; a case that is not the automation's keeps
     *  nothing. */
    noteTurnRead(input: {
      readonly dish_id: string; readonly case_id: string; readonly turn_id: string; readonly kind: 'note' | 'lookup';
      readonly refs: readonly string[];
    }): void {
      const held = db.prepare('SELECT dish_id FROM ai_automation_cases WHERE case_id=?').get(input.case_id) as { dish_id: string } | undefined;
      if (held === undefined || held.dish_id !== input.dish_id || input.turn_id.length === 0) return;
      const keep = db.prepare(`INSERT OR IGNORE INTO ai_automation_turn_reads (turn_id,dish_id,case_id,kind,ref,read_at)
        VALUES (?,?,?,?,?,?)`);
      const at = now();
      db.transaction(() => {
        for (const ref of new Set(input.refs)) if (ref.length > 0) keep.run(input.turn_id, input.dish_id, input.case_id, input.kind, ref, at);
      })();
    },
    /** D-410 slice 7, part 2 — what a case's turn read: its notes and its lookups, each once. */
    turnReads(dish_id: string, turn_id: string): { readonly notes: string[]; readonly lookups: string[] } {
      const rows = db.prepare('SELECT kind, ref FROM ai_automation_turn_reads WHERE dish_id=? AND turn_id=? ORDER BY ref')
        .all(dish_id, turn_id) as Array<{ kind: string; ref: string }>;
      return {
        notes: rows.filter((row) => row.kind === 'note').map((row) => row.ref),
        lookups: rows.filter((row) => row.kind === 'lookup').map((row) => row.ref),
      };
    },
    /** D-410 slice 7, part 3 — an automation's live rules, or every automation's (`dish_id` undefined), the newest
     *  learned first (§17.1): each key's call opened, its ranks, and the asks that taught it. A rule lapsed or ended is
     *  not one. */
    async learnedRules(dish_id: string | undefined, at: number = now()): Promise<AiAutomationLearnedRow[]> {
      const live = 'learned_at IS NOT NULL AND ended_at IS NULL AND lapses_at > ?';
      const rows = (dish_id === undefined
        ? db.prepare(`SELECT * FROM ai_automation_learn_keys WHERE ${live} ORDER BY learned_at DESC, dish_id, key_hash`).all(at)
        : db.prepare(`SELECT * FROM ai_automation_learn_keys WHERE dish_id=? AND ${live} ORDER BY learned_at DESC, key_hash`)
          .all(dish_id, at)) as LearnKeyRow[];
      const rules: AiAutomationLearnedRow[] = [];
      for (const row of rows) {
        let atom: AiAutomationLearnAtom | null = null;
        if (row.atom !== null) {
          try {
            atom = learnAtomOf(await codec.open(row.atom));
          } catch {
            atom = null; // the vault is locked: the rule is listed, and its call said to be one that cannot be shown
          }
        }
        rules.push({
          dish_id: row.dish_id, key_hash: row.key_hash, atom, tool_name: row.tool_name, action_rank: row.action_rank,
          incident_rank: row.incident_rank, term: row.term, learned_at: row.learned_at!, lapses_at: row.lapses_at!,
          taught_by: taughtByOf(row.taught_by),
        });
      }
      return rules;
    },
    /** D-410 slice 7, part 3 — how many live rules an automation has: its What it does says so. */
    learnedCount(dish_id: string, at: number = now()): number {
      return (db.prepare(`SELECT COUNT(*) AS n FROM ai_automation_learn_keys WHERE dish_id=? AND learned_at IS NOT NULL
        AND ended_at IS NULL AND lapses_at > ?`).get(dish_id, at) as { n: number }).n;
    },
    /** D-410 slice 7, part 3 — an automation's logged actions by id, in the order asked, each with its case's Chat: the
     *  asks that taught a rule. One gone with its case is left out. */
    actionsByIds(dish_id: string, action_ids: readonly string[]):
      Array<{ readonly action: AiAutomationAction; readonly chat_session_id: string | null }> {
      const one = db.prepare(`SELECT a.*, c.chat_session_id AS case_chat FROM ai_automation_actions a
        JOIN ai_automation_cases c ON c.case_id = a.case_id WHERE a.action_id=? AND a.dish_id=?`);
      return action_ids.flatMap((action_id) => {
        const row = one.get(action_id, dish_id) as (ActionRow & { case_chat: string | null }) | undefined;
        return row === undefined ? [] : [{ action: toAction(row), chat_session_id: row.case_chat }];
      });
    },
    /** D-410 slice 7, part 3 — End rule (ruling 24): the owner ends one of an automation's live rules. What it covers
     *  asks again, and its approvals count from now, so three more within 30 days teach it again. False when there was
     *  no live rule to end. */
    endRule(dish_id: string, key_hash: string, at: number = now()): boolean {
      return db.transaction((): boolean => {
        if (!learnedLive(learnKeyRow(dish_id, key_hash), at)) return false;
        db.prepare('UPDATE ai_automation_learn_keys SET ended_at=?, end_reason=?, reset_at=? WHERE dish_id=? AND key_hash=?')
          .run(at, 'ended' satisfies AiAutomationLearnEndReason, at, dish_id, key_hash);
        return true;
      })();
    },
    /** Retire the old approval and schedule its replacement together, including on a final reminder with no next timer. */
    requireReapproval(case_id: string, action_id: string, request: Reapproval, retry_at?: number): boolean {
      const kept = db.transaction(() => {
        const row = db.prepare(`UPDATE ai_automation_actions SET outcome='withdrawn', settled_at=?
          WHERE action_id=? AND case_id=? AND decision='ask' AND outcome IS NULL`).run(now(), action_id, case_id);
        if (!row.changes) return false;
        return db.prepare(`UPDATE ai_automation_cases SET reapproval=?, timer_at=COALESCE(?, timer_at)
          WHERE case_id=? AND state='open'`).run(JSON.stringify(request), retry_at ?? null, case_id).changes === 1;
      })();
      if (kept) changed(case_id);
      return kept;
    },
    reapproval(case_id: string): Reapproval | undefined {
      const held = db.prepare("SELECT reapproval FROM ai_automation_cases WHERE case_id=? AND state='open'")
        .get(case_id) as { reapproval: string | null } | undefined;
      return held?.reapproval ? JSON.parse(held.reapproval) as Reapproval : undefined;
    },
    clearReapproval(case_id: string): void {
      db.prepare('UPDATE ai_automation_cases SET reapproval=NULL WHERE case_id=? AND reapproval IS NOT NULL').run(case_id);
    },
    tenantReapprovals(): string[] {
      const rows = db.prepare(`SELECT case_id FROM ai_automation_cases WHERE state='open'
        AND reapproval IS NOT NULL AND json_extract(reapproval,'$.send') IN ('contractor','visit')`).all() as Array<{ case_id: string }>;
      return rows.map(row => row.case_id);
    },
    /** What became of an ask, once: an ask settled already keeps its first outcome. True when this one was kept. */
    settleAction(action_id: string, outcome: AiAutomationActionOutcome, withdrawn_because?: ChatPlanWithdrawal): boolean {
      // D-410 slice 10 — a withdrawal keeps why, which its case's log says.
      const kept = db.prepare('UPDATE ai_automation_actions SET outcome=?, settled_at=?, withdrawn_because=? WHERE action_id=? AND outcome IS NULL')
        .run(outcome, now(), outcome === 'withdrawn' ? withdrawn_because ?? null : null, action_id).changes === 1;
      if (kept) {
        const row = db.prepare('SELECT case_id FROM ai_automation_actions WHERE action_id=?').get(action_id) as { case_id: string } | undefined;
        if (row !== undefined) changed(row.case_id);
      }
      return kept;
    },
    /** Slice 4a — the case's ask still waiting that settles this (an email's reply, or its reminder), if one is. */
    waitingAskFor(case_id: string, settles: string): AiAutomationAction | null {
      const row = db.prepare(`SELECT * FROM ai_automation_actions WHERE case_id=? AND settles=? AND decision='ask'
        AND outcome IS NULL ORDER BY decided_at, rowid LIMIT 1`).get(case_id, settles) as ActionRow | undefined;
      return row === undefined ? null : toAction(row);
    },
    /** D-419 — the automation's cases by kind: how many are open, and when one last moved. */
    caseKinds(dish_id: string): { playbook: AiAutomationPlaybookId; open: number; last_at: number }[] {
      return db.prepare(`SELECT coalesce(json_extract(life,'$.playbook'),'support') AS playbook, sum(state='open') AS open,
        max(updated_at) AS last_at FROM ai_automation_cases WHERE dish_id=? GROUP BY 1`).all(dish_id) as
        { playbook: AiAutomationPlaybookId; open: number; last_at: number }[];
    },
    /** The case's asks still waiting for an answer, oldest first. */
    waitingAsks(case_id: string): AiAutomationAction[] {
      return (db.prepare(`SELECT * FROM ai_automation_actions WHERE case_id=? AND decision='ask' AND outcome IS NULL
        ORDER BY decided_at, rowid`).all(case_id) as ActionRow[]).map(toAction);
    },
    /** Slice 4a — the case's log, newest first, at most `limit` entries (the owner's view of the case, §7, §17). */
    actionsOfCase(case_id: string, limit: number): AiAutomationAction[] {
      return (db.prepare('SELECT * FROM ai_automation_actions WHERE case_id=? ORDER BY decided_at DESC, rowid DESC LIMIT ?')
        .all(case_id, limit) as ActionRow[]).map(toAction);
    },
    /** The automation's log since `since`, oldest first (§15.5). */
    actionsOf(dish_id: string, since: number): AiAutomationAction[] {
      return (db.prepare('SELECT * FROM ai_automation_actions WHERE dish_id=? AND decided_at>=? ORDER BY decided_at, rowid')
        .all(dish_id, since) as ActionRow[]).map(toAction);
    },
    /** D-410 slice 10 — what the automation's limits count at `at`, from its log (§4, §5): its actions ranked 2 or more
     *  that its cells let go, none of rehearsal's asks among them, in the last hour and day; the busiest hour and day of
     *  the 30 days before those, each counted back from `at`; and its replies to `sender_key` in the last hour. */
    limitCounts(dish_id: string, sender_key: string, at: number): AiAutomationLimitCounts {
      const HOUR = 3_600_000;
      const DAY = 24 * HOUR;
      // D-410 slice 10 — with what went because nobody stopped it (Notify first): it acted on its own too. And, from when
      // it is kept, an item that will go unless the owner stops it, so items kept together cannot all go past a limit at
      // their time; one stopped, withdrawn or asking instead no longer counts.
      const goesOnItsOwn = (column: string): string => `(${column}decision='run' OR ${column}outcome='went'
        OR ${column}hold_run_id IN (SELECT hold_run_id FROM ai_automation_notify_items WHERE state IN ('waiting','going','went')))`;
      const letGo = `FROM ai_automation_actions WHERE dish_id=? AND ${goesOnItsOwn('')} AND rehearsal=0
        AND decided_at>? AND decided_at<=? AND json_extract(grid,'$.action_rank')>=2`;
      // Of those, the items still waiting to go: counted, but not done yet, so their words say so.
      const stillWaiting = (column: string): string => ` AND ${column}hold_run_id IN
        (SELECT hold_run_id FROM ai_automation_notify_items WHERE state IN ('waiting','going'))`;
      const within = (span: number, only = ''): number =>
        (db.prepare(`SELECT COUNT(*) AS n ${letGo}${only}`).get(dish_id, at - span, at) as { n: number }).n;
      // Bucket 0 is the window itself; 1 to `last` are the ones before it.
      const busiest = (span: number, last: number): number =>
        (db.prepare(`SELECT MAX(n) AS n FROM (SELECT CAST((?-decided_at)/? AS INTEGER) AS k, COUNT(*) AS n ${letGo}
          AND CAST((?-decided_at)/? AS INTEGER) NOT IN (
            SELECT CAST((?-at)/? AS INTEGER) FROM ai_automation_limit_exclusions WHERE dish_id=? AND at>? AND at<=?)
          GROUP BY k) WHERE k BETWEEN 1 AND ?`)
          .get(at, span, dish_id, at - (last + 1) * span, at,
            at, DAY, at, DAY, dish_id, at - (AI_AUTOMATION_LIMIT_HISTORY_DAYS + 1) * DAY, at, last) as { n: number | null }).n ?? 0;
      const personHour = (only = ''): number => (db.prepare(`SELECT COUNT(*) AS n FROM ai_automation_actions a
        JOIN ai_automation_cases c ON c.case_id=a.case_id
        WHERE a.dish_id=? AND ${goesOnItsOwn('a.')} AND a.rehearsal=0 AND a.tool_name=?
          AND a.decided_at>? AND a.decided_at<=?
          AND c.sender_key=?${only}`).get(dish_id, AI_AUTOMATION_REPLY_TOOL, at - HOUR, at, sender_key) as { n: number }).n;
      const waiting = {
        hour: within(HOUR, stillWaiting('')), day: within(DAY, stillWaiting('')), person_hour: personHour(stillWaiting('a.')),
      };
      return {
        hour: within(HOUR), day: within(DAY),
        busiest_hour: busiest(HOUR, AI_AUTOMATION_LIMIT_HISTORY_DAYS * 24),
        busiest_day: busiest(DAY, AI_AUTOMATION_LIMIT_HISTORY_DAYS),
        person_hour: personHour(),
        ...(waiting.hour > 0 || waiting.day > 0 || waiting.person_hour > 0 ? { waiting } : {}),
      };
    },
    /** D-410 slice 10 — what the automation did after `from`, up to and with `to`, for the digest (§8): what went on its
     *  own, by column from 2 (never in rehearsal), as it ran on its cell or a learned rule, or as Notify first's call went
     *  at its time; its cases' ends; the calls its grid refused (a pause, or the owner holding the case, is no refusal);
     *  and the emails it left with nothing to answer. Plain columns, so it reads while the vault is locked. */
    digestCounts(dish_id: string, from: number, to: number): AiAutomationDigestCounts {
      const on_its_own: Partial<Record<ActionRank, number>> = {};
      const counted = digestLogCounted('');
      const done = db.prepare(`SELECT json_extract(grid,'$.action_rank') AS rank, COUNT(*) AS n FROM ai_automation_actions
        WHERE dish_id=? AND ${counted.on_its_own} GROUP BY rank`)
        .all(dish_id, ...digestLogParams('on_its_own', from, to)) as Array<{ rank: unknown; n: number }>;
      for (const row of done) if (isActionRank(row.rank)) on_its_own[row.rank] = row.n;
      const ends = db.prepare(`SELECT end_kind, COUNT(*) AS n, SUM(unconfirmed) AS u FROM ai_automation_case_ends
        WHERE dish_id=? AND ended_at>? AND ended_at<=? GROUP BY end_kind`).all(dish_id, from, to) as
        Array<{ end_kind: string; n: number; u: number }>;
      const ended = (kind: string): { n: number; u: number } | undefined => ends.find((row) => row.end_kind === kind);
      const refused = (db.prepare(`SELECT COUNT(*) AS n FROM ai_automation_actions WHERE dish_id=? AND ${counted.refused}`)
        .get(dish_id, ...digestLogParams('refused', from, to)) as { n: number }).n;
      const nothing_to_answer = (db.prepare(`SELECT COUNT(*) AS n FROM ai_automation_messages WHERE dish_id=?
        AND state='dropped' AND reason='nothing_to_answer' AND updated_at>? AND updated_at<=?`)
        .get(dish_id, from, to) as { n: number }).n;
      return {
        on_its_own, resolved: ended('resolved')?.n ?? 0, resolved_unconfirmed: ended('resolved')?.u ?? 0,
        escalated: ended('escalated')?.n ?? 0, leads: ended('lead')?.n ?? 0,
        no_answer: ended('no_answer')?.n ?? 0, follow_up_unsent: ended('follow_up_unsent')?.n ?? 0,
        errands_paid: ended('errand_paid')?.n ?? 0, errands_kept: ended('errand_kept')?.n ?? 0,
        errands_cancelled: ended('errand_cancelled')?.n ?? 0,
        repairs_reported: ended('repair_reported')?.n ?? 0, repairs_contractor_asked: ended('repair_contractor_asked')?.n ?? 0,
        repairs_done: ended('repair_done')?.n ?? 0, rent_reminded: ended('rent_reminded')?.n ?? 0,
        refused, nothing_to_answer,
      };
    },
    /** D-410 slice 4b — the automation's log for its page (§17.1): newest first, in a case's own order, at most `limit`
     *  entries after `after` when given, each with its case's Chat. Plain columns, so it reads while the vault is
     *  locked. An `after` no longer there (its case deleted with its Chat) starts the page at the top of its
     *  millisecond, so nothing decided then is skipped; the page's reader drops what it already shows. D-410 slice 10 —
     *  `counted`: only the entries the digest counts of that kind in its span, after `from`, up to and with `to`. */
    logOf(dish_id: string, limit: number, after?: { readonly decided_at: number; readonly action_id: string },
      counted?: { readonly kind: AiAutomationLogCountedKind; readonly from: number; readonly to: number }):
      Array<{ readonly action: AiAutomationAction; readonly chat_session_id: string | null }> {
      const only = counted === undefined ? '' : ` AND (${digestLogCounted('a.')[counted.kind]})`;
      const onlyParams = counted === undefined ? [] : digestLogParams(counted.kind, counted.from, counted.to);
      const select = `SELECT a.*, c.chat_session_id AS case_chat FROM ai_automation_actions a
        JOIN ai_automation_cases c ON c.case_id = a.case_id WHERE a.dish_id=?${only}`;
      const order = ' ORDER BY a.decided_at DESC, a.rowid DESC LIMIT ?';
      const rows = (after === undefined
        ? db.prepare(select + order).all(dish_id, ...onlyParams, limit)
        : db.prepare(`${select} AND (a.decided_at < ? OR (a.decided_at = ? AND a.rowid
          < COALESCE((SELECT rowid FROM ai_automation_actions WHERE action_id=?), 9223372036854775807)))${order}`)
          .all(dish_id, ...onlyParams, after.decided_at, after.decided_at, after.action_id, limit)
      ) as Array<ActionRow & { case_chat: string | null }>;
      return rows.map((row) => ({ action: toAction(row), chat_session_id: row.case_chat }));
    },
    /** D-410 slice 10 — keep a call held for its time as a Notify first item: waiting, its notice not out yet, looked
     *  at at once. False when one is kept for that hold already. `timing`: the short wait's, unless a message is to
     *  carry its notice. `deadline_at` (step 2d): when it must have gone by, if it must. */
    keepNotifyItem(item: {
      readonly hold_run_id: string; readonly dish_id: string; readonly case_id: string; readonly checkpoint_id: string;
      readonly wait_ms: number; readonly timing?: NotifyFirstTiming; readonly deadline_at?: number;
    }): boolean {
      const at = now();
      const kept = db.prepare(`INSERT OR IGNORE INTO ai_automation_notify_items
        (hold_run_id, dish_id, case_id, checkpoint_id, wait_ms, timing, deadline_at, state, next_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?)`)
        .run(item.hold_run_id, item.dish_id, item.case_id, item.checkpoint_id, item.wait_ms, item.timing ?? 'short_wait',
          item.deadline_at ?? null, at, at, at)
        .changes === 1;
      if (kept) {
        changed(item.case_id);
        waitingChanged(item.dish_id);
      }
      return kept;
    },
    notifyItem(hold_run_id: string): AiAutomationNotifyItem | null {
      const row = db.prepare('SELECT * FROM ai_automation_notify_items WHERE hold_run_id=?').get(hold_run_id) as NotifyRow | undefined;
      return row === undefined ? null : toNotifyItem(row);
    },
    /** The items to look at by `at`, soonest first: a notice to send, a time come, a go, an ask or a stop to finish. */
    notifyItemsAt(at: number, limit: number): AiAutomationNotifyItem[] {
      return (db.prepare(`SELECT * FROM ai_automation_notify_items WHERE next_at IS NOT NULL AND next_at<=?
        ORDER BY next_at, rowid LIMIT ?`).all(at, limit) as NotifyRow[]).map(toNotifyItem);
    },
    /** When the next item is to be looked at, if one is. */
    nextNotifyAt(): number | undefined {
      const row = db.prepare('SELECT MIN(next_at) AS at FROM ai_automation_notify_items WHERE next_at IS NOT NULL')
        .get() as { at: number | null };
      return row.at ?? undefined;
    },
    /** A waiting item's notice is out: its ask, and its time, when it is looked at next. Once. A notice a message
     *  carried is out once the message reached the owner: its ask is the one the message carried. */
    notifyItemOut(hold_run_id: string, ask_id: string, due_at: number): boolean {
      const out = db.prepare(`UPDATE ai_automation_notify_items SET ask_id=?, due_at=?, next_at=?, updated_at=?
        WHERE hold_run_id=? AND state='waiting' AND due_at IS NULL AND (ask_id IS NULL OR ask_id=?)`)
        .run(ask_id, due_at, due_at, now(), hold_run_id, ask_id).changes === 1;
      if (out) itemChanged(hold_run_id);
      return out;
    },
    /** D-410 slice 10, step 2d — the items waiting for a message of `timing` that none carries yet, oldest first: at
     *  most `limit`, and how many wait so in all. */
    messageNotifyItems(timing: NotifyFirstTiming, limit: number)
      : { readonly items: AiAutomationNotifyItem[]; readonly waiting: number } {
      const where = "timing=? AND state='waiting' AND ask_id IS NULL";
      const items = (db.prepare(`SELECT * FROM ai_automation_notify_items WHERE ${where} ORDER BY created_at, rowid LIMIT ?`)
        .all(timing, limit) as NotifyRow[]).map(toNotifyItem);
      const { n } = db.prepare(`SELECT count(*) AS n FROM ai_automation_notify_items WHERE ${where}`).get(timing) as { n: number };
      return { items, waiting: n };
    },
    /** A message is about to carry a waiting item's notice, `ask_id`: kept before it goes, so a server stopped while it
     *  went knows of it, and looked at by `next_at` should the message never say it went. Once. */
    carryNotifyItem(hold_run_id: string, ask_id: string, next_at: number): boolean {
      const carried = db.prepare(`UPDATE ai_automation_notify_items SET ask_id=?, next_at=?, updated_at=?
        WHERE hold_run_id=? AND state='waiting' AND ask_id IS NULL AND due_at IS NULL AND timing<>'short_wait'`)
        .run(ask_id, next_at, now(), hold_run_id).changes === 1;
      if (carried) itemChanged(hold_run_id);
      return carried;
    },
    /** The message that was to carry its notice did not go: it waits for the next, looked at by `next_at`. */
    uncarryNotifyItem(hold_run_id: string, ask_id: string, next_at: number): boolean {
      const back = db.prepare(`UPDATE ai_automation_notify_items SET ask_id=NULL, next_at=?, updated_at=?
        WHERE hold_run_id=? AND state='waiting' AND ask_id=? AND due_at IS NULL`)
        .run(next_at, now(), hold_run_id, ask_id).changes === 1;
      if (back) itemChanged(hold_run_id);
      return back;
    },
    /** D-410 slice 10, step 2d — a short wait's item whose notice quiet hours hold moves to a message (§4.1): that
     *  message's `timing` and wait, looked at by `next_at`. Once, and only while its notice is not out: false when it
     *  is, or when something moved it first. */
    retimeNotifyItem(hold_run_id: string, timing: NotifyFirstTiming, wait_ms: number, next_at: number): boolean {
      const moved = db.prepare(`UPDATE ai_automation_notify_items SET timing=?, wait_ms=?, next_at=?, updated_at=?
        WHERE hold_run_id=? AND state='waiting' AND ask_id IS NULL AND due_at IS NULL AND timing='short_wait'`)
        .run(timing, wait_ms, next_at, now(), hold_run_id).changes === 1;
      if (moved) itemChanged(hold_run_id);
      return moved;
    },
    /** Move an item from one of `from` to `to`, looked at again at `next_at` (null: not again). False when it is in
     *  none of them: something else moved it first. */
    moveNotifyItem(
      hold_run_id: string, from: readonly AiAutomationNotifyState[], to: AiAutomationNotifyState, next_at: number | null,
    ): boolean {
      if (from.length === 0) return false;
      const moved = db.prepare(`UPDATE ai_automation_notify_items SET state=?, next_at=?, updated_at=?
        WHERE hold_run_id=? AND state IN (${from.map(() => '?').join(', ')})`)
        .run(to, next_at, now(), hold_run_id, ...from).changes === 1;
      if (moved) itemChanged(hold_run_id);
      return moved;
    },
    /** Look at an item again at `next_at`, where it is: what failed is tried again then. */
    deferNotifyItem(hold_run_id: string, next_at: number): void {
      db.prepare('UPDATE ai_automation_notify_items SET next_at=?, updated_at=? WHERE hold_run_id=? AND next_at IS NOT NULL')
        .run(next_at, now(), hold_run_id);
    },
    /** A case's items its owner may still stop, oldest first: waiting for their time, or going now. */
    caseNotifyItems(case_id: string): AiAutomationNotifyItem[] {
      return (db.prepare(`SELECT * FROM ai_automation_notify_items WHERE case_id=? AND state IN ('waiting', 'going')
        ORDER BY created_at, rowid`).all(case_id) as NotifyRow[]).map(toNotifyItem);
    },
    /** D-410 slice 10 — the items their owner may still stop, of every automation, oldest first, for Today (§17.1):
     *  at most `limit`. */
    notifyQueue(limit: number): AiAutomationNotifyItem[] {
      return (db.prepare(`SELECT * FROM ai_automation_notify_items WHERE state IN ('waiting', 'going')
        ORDER BY created_at, rowid LIMIT ?`).all(limit) as NotifyRow[]).map(toNotifyItem);
    },
    /** The items still waiting for their time: an automation's, or a case's, oldest first. */
    waitingNotifyItems(of: { readonly dish_id: string } | { readonly case_id: string }): AiAutomationNotifyItem[] {
      const [column, value] = 'dish_id' in of ? ['dish_id', of.dish_id] : ['case_id', of.case_id];
      return (db.prepare(`SELECT * FROM ai_automation_notify_items WHERE ${column}=? AND state='waiting'
        ORDER BY created_at, rowid`).all(value) as NotifyRow[]).map(toNotifyItem);
    },
    /** D-410 slice 10, part 4 — Auto switched on: when, and what the owner was shown. A switch kept at that time already
     *  is kept once. */
    autoSwitchedOn(dish_id: string, on_at: number, shown: unknown): void {
      db.prepare('INSERT OR IGNORE INTO ai_automation_auto_switches (dish_id, on_at, shown) VALUES (?, ?, ?)')
        .run(dish_id, on_at, JSON.stringify(shown));
    },
    /** D-410 slice 10, part 4 — Auto went off (Turn off Auto, or switched back to today's rules): its switch kept as
     *  ended, and every live rule it learned ended (ruling 24), its approvals counting again from now, as End rule's do.
     *  How many rules it ended. */
    autoEnded(dish_id: string, why: AiAutomationAutoOffWhy, at: number = now()): number {
      return db.transaction((): number => {
        db.prepare('UPDATE ai_automation_auto_switches SET off_at=?, off_why=? WHERE dish_id=? AND off_at IS NULL')
          .run(at, why, dish_id);
        return db.prepare(`UPDATE ai_automation_learn_keys SET ended_at=?, end_reason=?, reset_at=? WHERE dish_id=?
          AND learned_at IS NOT NULL AND ended_at IS NULL AND lapses_at > ?`)
          .run(at, 'auto_off' satisfies AiAutomationLearnEndReason, at, dish_id, at).changes;
      })();
    },
    /** D-410 slice 10, part 4 — an automation's Auto switches, the newest first: when each went on, what its owner was
     *  shown, and when and why it went off. */
    autoSwitches(dish_id: string): Array<{
      readonly on_at: number; readonly shown: unknown; readonly off_at?: number; readonly off_why?: AiAutomationAutoOffWhy;
    }> {
      const rows = db.prepare('SELECT * FROM ai_automation_auto_switches WHERE dish_id=? ORDER BY on_at DESC')
        .all(dish_id) as Array<{ on_at: number; shown: string; off_at: number | null; off_why: string | null }>;
      return rows.map((row) => {
        let shown: unknown = null;
        try { shown = JSON.parse(row.shown); } catch { shown = null; }
        return {
          on_at: row.on_at, shown,
          ...(row.off_at !== null ? { off_at: row.off_at } : {}),
          ...(row.off_why === 'turned_off' || row.off_why === 'switched_back' ? { off_why: row.off_why } : {}),
        };
      });
    },
    /** D-403 — a dish deleted takes its automation's cases and messages with it; and its Notify first items, so what
     *  waits to go is told when it had any. */
    forgetDish(dish_id: string): void {
      let items = 0;
      db.transaction(() => {
        live.forget(dish_id);
        items = db.prepare('DELETE FROM ai_automation_notify_items WHERE dish_id=?').run(dish_id).changes;
        db.prepare('DELETE FROM ai_automation_action_keys WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_learn_keys WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_turn_reads WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_actions WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_messages WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_case_steps WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_case_ends WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_errand_asks WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_store_order_reads WHERE dish_id=?').run(dish_id);
        // D-410 slice 12g, its second part — and how far it read its channel, and what its reads told its cases.
        db.prepare('DELETE FROM ai_automation_comment_reads WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_comments WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_contractor_replies WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_case_threads WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_contractor_unplaced WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_cases WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_answered WHERE dish_id=?').run(dish_id);
        db.prepare('DELETE FROM ai_automation_auto_switches WHERE dish_id=?').run(dish_id);
      })();
      if (items > 0) waitingChanged(dish_id);
    },
  };
};

export type AiAutomationStore = ReturnType<typeof createAiAutomationStore>;

/** D-410 slice 12g, its second part — how far an automation has read a channel's comments (`ai_automation_comment_reads`). */
export interface AiAutomationCommentReads {
  readonly since: number;
  readonly read_to: number;
}

/** D-410 slice 12g, its second part — one thing a read told a comment's case, waiting to be worked, oldest first: a
 *  commenter's comment, or a reply of the owner's own, made at YouTube. */
export type AiAutomationWaitingComment = CommentNews;

/** D-410 slice 12d, its second part — how far an automation has read a store (`ai_automation_store_order_reads`). */
export interface StoreOrderReads {
  readonly since: number;
  readonly read_to: number;
  readonly catch_up_to?: number;
}
