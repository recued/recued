/** D-410 — AI automation: what the AI does on its own, by how much the situation matters (the incident rank, §2)
 *  and how much the action does (the action rank, §3.1). An AI automation's grid holds one cell for each pair (§4).
 *
 *  Slice 1a: the grid at the gate, inert. The gate consults a cell only for a call inside an AI automation, which
 *  only the host can say (§15.1), and nothing says it yet, so every gate decision made today is unchanged. Inside
 *  one, the cell takes the place of the trust ceiling, every standing permission and the learner, while the gate's
 *  reviews and the owner's own settings still come first (§1.1, §5, §15.2): they only ever make a cell stricter.
 *  Slice 1b: an action is ranked by its op's terms (`op-terms.ts`), or by the owner's own rank for the op.
 *
 *  Spec: D-410 §2, §3.1, §3.4 (rules 1, 6 and 9), §4, §5, §12 (slices 1a and 1b), §15.1, §15.2. */

import type { ExecutionSource } from './commits.js';
import type { RiskTier } from './ingredient.js';
// D-410 slice 4a, part 2 — a term's words, for an ask's rows. Only a type of this file goes the other way.
import { OP_TERMS, type OpTermId } from './op-terms.js';
import type { AiAutomationPromiseKind } from './ai-automation-promises.js';

/** How much the situation matters (§2). The AI's reading only ever raises it; facts set floors under it. */
export const INCIDENT_RANKS = ['routine', 'normal', 'important', 'critical'] as const;
export type IncidentRank = typeof INCIDENT_RANKS[number];
export const isIncidentRank = (value: unknown): value is IncidentRank =>
  typeof value === 'string' && (INCIDENT_RANKS as readonly string[]).includes(value);

/** How much the action does (§3.1): 1 look or draft, 2 create inside Recued, 3 change records, 4 send outside,
 *  5 pay or delete. */
export const ACTION_RANKS = [1, 2, 3, 4, 5] as const;
export type ActionRank = typeof ACTION_RANKS[number];
export const isActionRank = (value: unknown): value is ActionRank =>
  typeof value === 'number' && (ACTION_RANKS as readonly number[]).includes(value);

/** A cell (§4). `not_allowed`: the AI never does it. Not D-211's `never`, which means "never asks". */
export const GRID_CELLS = ['auto', 'notify_first', 'ask_until_learned', 'ask_every_time', 'not_allowed'] as const;
export type GridCell = typeof GRID_CELLS[number];
export const isGridCell = (value: unknown): value is GridCell =>
  typeof value === 'string' && (GRID_CELLS as readonly string[]).includes(value);

/** One incident rank's cells, by action rank 1 to 5. */
export type GridRow = readonly [GridCell, GridCell, GridCell, GridCell, GridCell];
export type GridCells = Readonly<Record<IncidentRank, GridRow>>;

export const GRID_PRESET_NAMES = ['balanced', 'cautious', 'hands_off'] as const;
export type GridPresetName = typeof GRID_PRESET_NAMES[number];

const A = 'auto', N = 'notify_first', L = 'ask_until_learned', E = 'ask_every_time', X = 'not_allowed';

/** Recued's presets, exactly as §4 tables them. Balanced is the default. No preset opens column 5 (pay, delete), and
 *  only Hands-off uses Notify first. */
export const GRID_PRESETS: Readonly<Record<GridPresetName, GridCells>> = {
  balanced: {
    routine: [A, A, A, L, E],
    normal: [A, A, L, L, E],
    important: [A, A, E, E, E],
    critical: [A, E, E, E, X],
  },
  cautious: {
    routine: [A, A, L, L, E],
    normal: [A, L, E, E, E],
    important: [A, E, E, E, E],
    critical: [A, E, E, E, X],
  },
  hands_off: {
    routine: [A, A, A, A, L],
    normal: [A, A, A, N, E],
    important: [A, A, L, E, E],
    critical: [A, E, E, E, E],
  },
};

export const DEFAULT_GRID_PRESET: GridPresetName = 'balanced';

// ── D-410 slice 10 — when a Notify first cell tells the owner (§4.1; ruling 9) ─────────────────────────────────────

/** When a Notify first cell tells the owner, and so when its action goes unless the owner stops it (§4.1): after a short
 *  wait, in a notice of its own; in the morning's "Your day"; or in Close the day. Each Notify first cell has its own:
 *  the timing is the cell's, not the op's. */
export const NOTIFY_FIRST_TIMINGS = ['short_wait', 'your_day', 'close_the_day'] as const;
export type NotifyFirstTiming = typeof NOTIFY_FIRST_TIMINGS[number];
export const isNotifyFirstTiming = (value: unknown): value is NotifyFirstTiming =>
  typeof value === 'string' && (NOTIFY_FIRST_TIMINGS as readonly string[]).includes(value);

/** One cell of a grid, as a Notify first timing names it: its incident rank, then its action rank ("normal.4"). */
export type GridCellKey = `${IncidentRank}.${ActionRank}`;
export const gridCellKey = (incident: IncidentRank, action: ActionRank): GridCellKey => `${incident}.${action}`;
const isGridCellKey = (value: string): value is GridCellKey => {
  const [incident, action, ...rest] = value.split('.');
  return rest.length === 0 && isIncidentRank(incident) && action !== undefined && isActionRank(Number(action))
    && String(Number(action)) === action;
};

/** The short wait (§4.1): *recommended* 10 minutes. The owner sets it, in whole minutes up to a day: a longer wait is
 *  what "Your day" and Close the day are for. */
export const NOTIFY_FIRST_WAIT_MINUTES = 10;
export const NOTIFY_FIRST_WAIT_MINUTES_MAX = 1440;

/** What a grid holds for its Notify first cells (§4.1): the short wait's length, and the timing of each cell the owner
 *  chose one for. A timing stays with its cell while the cell is set to something else, and holds again once it is set
 *  back to Notify first. */
export interface GridNotifyFirst {
  readonly wait_minutes?: number;
  readonly timings?: Readonly<Partial<Record<GridCellKey, NotifyFirstTiming>>>;
}

/** An automation's grid: one of Recued's presets, or the owner's own cells (Custom, §4), with the timing of each Notify
 *  first cell (§1.2, §4.1). */
export type AiAutomationGrid =
  | { readonly preset: GridPresetName; readonly notify_first?: GridNotifyFirst }
  | { readonly preset: 'custom'; readonly cells: GridCells; readonly notify_first?: GridNotifyFirst };

export const gridCells = (grid: AiAutomationGrid): GridCells =>
  grid.preset === 'custom' ? grid.cells : GRID_PRESETS[grid.preset];

/** D-410 slice 10 — a Notify first cell's timing (§4.1): the owner's for it, else Recued's (*recommended*, §4.1's
 *  Presets): a send someone is waiting on goes after the short wait, and anything else in "Your day". Column 4 is the
 *  only send a Notify first cell lets go (a Reply in the case, §4's ⚠), so it is the one someone waits on. */
export const notifyFirstTimingFor = (
  grid: AiAutomationGrid, incident: IncidentRank, action: ActionRank,
): NotifyFirstTiming => grid.notify_first?.timings?.[gridCellKey(incident, action)] ?? (action === 4 ? 'short_wait' : 'your_day');

/** D-410 slice 10 — the grid's short wait, in minutes: the owner's, else Recued's 10. */
export const notifyFirstWaitMinutes = (grid: AiAutomationGrid): number =>
  grid.notify_first?.wait_minutes ?? NOTIFY_FIRST_WAIT_MINUTES;

const isGridRow = (value: unknown): value is GridRow =>
  Array.isArray(value) && value.length === 5 && value.every(isGridCell);

const isGridNotifyFirst = (value: unknown): value is GridNotifyFirst => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const settings = value as Record<string, unknown>;
  if (Object.keys(settings).some((key) => key !== 'wait_minutes' && key !== 'timings')) return false;
  const { wait_minutes: wait, timings } = settings;
  if (wait !== undefined && !(typeof wait === 'number' && Number.isSafeInteger(wait) && wait >= 1
    && wait <= NOTIFY_FIRST_WAIT_MINUTES_MAX)) return false;
  if (timings === undefined) return true;
  if (!timings || typeof timings !== 'object' || Array.isArray(timings)) return false;
  return Object.entries(timings).every(([key, timing]) => isGridCellKey(key) && isNotifyFirstTiming(timing));
};

/** A grid read back from anywhere untrusted: a preset carries no cells of its own, and Custom carries a full row of
 *  five valid cells for every incident rank. D-410 slice 10 — and either may carry its Notify first settings: a wait in
 *  whole minutes from 1 to a day, and a known timing for each cell it names. Anything else is not a grid. */
export const isAiAutomationGrid = (value: unknown): value is AiAutomationGrid => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const grid = value as Record<string, unknown>;
  if (grid.notify_first !== undefined && !isGridNotifyFirst(grid.notify_first)) return false;
  if ((GRID_PRESET_NAMES as readonly unknown[]).includes(grid.preset)) return grid.cells === undefined;
  if (grid.preset !== 'custom' || !grid.cells || typeof grid.cells !== 'object' || Array.isArray(grid.cells)) return false;
  const cells = grid.cells as Record<string, unknown>;
  return INCIDENT_RANKS.every((rank) => isGridRow(cells[rank]));
};

/** 2026-12-25 — a case's sender whose domain only looks like one the owner knows (§2, ruling 14): their address, and the
 *  domain it is taken for. */
export interface AiAutomationLookalike {
  readonly sender: string;
  readonly of: string;
}

const lookalikeRead = (value: unknown): AiAutomationLookalike | undefined => {
  const { sender, of } = (value ?? {}) as { readonly sender?: unknown; readonly of?: unknown };
  return typeof sender === 'string' && sender !== '' && typeof of === 'string' && of !== '' ? { sender, of } : undefined;
};

/** The host's word that a run is inside an AI automation (§15.1). The host that starts the automation's work sets it
 *  on the run's source; it is never taken from a caller, a chat message or a model's arguments, and every door that
 *  takes a call from outside builds its own source without it. Nothing sets it in slice 1a, so no run is inside an AI
 *  automation yet. The grid rides with it until the dish holds one (slice 3). */
export interface AiAutomationSourceContext {
  /** The AI automation: its dish (ruling 10). */
  readonly automation_id: string;
  /** The case the run works, when it works one (§7). */
  readonly case_id?: string;
  /** The case's incident rank as the host worked it out: the AI's rating, raised by the floors (§2). */
  readonly incident_rank: IncidentRank;
  /** The automation's grid when the host started the run. */
  readonly grid: AiAutomationGrid;
  /** D-410 slice 4a — Auto is on: the cells decide. Anything else, absent included, is rehearsal, where every action
   *  ranked 2 or more asks whatever its cell, and the log keeps what each preset would have done (§1.1, §15.5). A new
   *  automation starts in rehearsal, and the owner opens Auto through the page's proof, review and activation, which
   *  slice 10 builds; nothing sets this before it. Absent means rehearsal so that a source built without it asks. */
  readonly auto_on?: boolean;
  readonly draft_only?: true;
  /** D-410 slice 6 — what the automation's AI may read beyond its case and its knowledge set, as the dish allowed it when
   *  the host started the run (§6). Read only through `aiAutomationTurnReachOf`, where a reach that is not one reads as
   *  none: it is not checked here, so a malformed one never takes a run outside its automation. */
  readonly reach?: import('./ai-automation-reach.js').AiAutomationReach;
  /** D-410 slice 6 — the host's word that the case's newest message passed its sender check: only then are the
   *  sender's own records read (§6). Absent: they are not. */
  readonly sender_passed?: true;
  /** 2026-12-25 — the host's word that the case's sender only looks like someone the owner knows. Read only through
   *  {@link aiAutomationLookalikeOf}; display alone, since the case's rank already holds what it raises. */
  readonly lookalike?: AiAutomationLookalike;
  /** D-410 slice 7, part 2 — the dish has notes in its knowledge set, so the turn is offered them (`case.notes`, ruling
   *  26). Absent: it has none, and the turn is not. */
  readonly notes?: true;
  /** D-410 part 5c, step 3a — where a booking automation makes its bookings, as the dish set it when the host started
   *  the run. Read only through `aiAutomationTurnBookingOf`, where one that is not a setting reads as none. Absent: the
   *  turn reads no free times. */
  readonly booking?: import('./ai-automation-booking.js').AiAutomationBookingSetting;
  /** D-410 §12f. Only the host's one procedure call may run, including on an approval continuation. */
  readonly hiring?: true;
  /** The email requesting this interview. A later message invalidates the proposed time. */
  readonly interview_request?: { readonly slug: string; readonly record_id: string };
  /** D-410 part 5d, step 3a — what its automation decided at its case, for the run the host started on that decision
   *  (§7.6: decided once, at the case). Read only through `aiAutomationRunDecisionOf`, where one that is not a decision
   *  reads as none. Absent: every write of the run is decided as any is. */
  readonly decided?: import('./ai-automation-order.js').AiAutomationRunDecision;
  /** D-410 slice 12g, its second part, its third step — a comment's case's turn (ruling 35): it is offered the comment's
   *  own tools, reading its thread and replying under it, and never the email's reply. */
  readonly comment?: true;
  readonly discord?: true;
  /** The host marks only the approved public write with the connection and comment the owner reviewed. A second
   *  approval at the pack carries this source in its checkpoint. */
  readonly comment_reply?: { readonly connection: string; readonly reply_to: string; readonly reply_revision?: number };
}

export const isAiAutomationSourceContext = (value: unknown): value is AiAutomationSourceContext => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const context = value as Record<string, unknown>;
  return typeof context.automation_id === 'string' && context.automation_id.length > 0
    && (context.case_id === undefined || typeof context.case_id === 'string')
    && isIncidentRank(context.incident_rank)
    && isAiAutomationGrid(context.grid)
    && (context.auto_on === undefined || typeof context.auto_on === 'boolean');
};

/** D-410 slice 4a — whether an automation's run is in rehearsal: only the host's explicit `auto_on: true` takes it out. */
export const aiAutomationInRehearsal = (context: AiAutomationSourceContext): boolean => context.auto_on !== true;

/** The AI automation a run is inside, if any. Only a `reactive` source with the `system` actor carries one, as a run
 *  the host starts for an automation's dish is; every other source is outside every AI automation. */
export const aiAutomationOf = (source: ExecutionSource | undefined): AiAutomationSourceContext | undefined =>
  source !== undefined && source.channel === 'reactive' && source.actor === 'system'
  && isAiAutomationSourceContext(source.ai_automation) ? source.ai_automation : undefined;

/** The sender a run's case was raised for only looking like someone the owner knows, if it was. */
export const aiAutomationLookalikeOf = (context: AiAutomationSourceContext): AiAutomationLookalike | undefined =>
  lookalikeRead(context.lookalike);

/** What a send is, for §4's ⚠: in column 4, Auto and Notify first cover a Reply in the case only (§3.3), and only
 *  while the automation's reach is limited (§6); anywhere else the highest a cell gives there is Ask until learned.
 *  Both are checks against a stranger's message, not ranks. An op is a Reply when its deciding term is (slice 1b),
 *  and a reach is limited while the turn's source carries no data granted by name (slice 6, `aiAutomationReachLimited`). */
export interface GridSendFacts {
  readonly isReply: boolean;
  readonly reachLimited: boolean;
}

export const NO_SEND_FACTS: GridSendFacts = { isReply: false, reachLimited: false };

export interface GridCellLookup {
  /** The cell the grid holds. */
  readonly held: GridCell;
  /** The cell that decides: the held one, or Ask until learned where §4's ⚠ caps column 4. */
  readonly cell: GridCell;
  /** Why the held cell did not decide, in plain words; absent when it did. */
  readonly capped?: string;
}

export const gridCellFor = (
  grid: AiAutomationGrid, incident: IncidentRank, action: ActionRank, send: GridSendFacts = NO_SEND_FACTS,
): GridCellLookup => {
  const held = gridCells(grid)[incident][action - 1];
  if (action !== 4 || (held !== 'auto' && held !== 'notify_first')) return { held, cell: held };
  if (send.isReply && send.reachLimited) return { held, cell: held };
  const capped = !send.isReply
    ? 'only a Reply in the case goes out on its own, and this is not one'
    : 'a Reply goes out on its own only while the automation reads no more than its reach';
  return { held, cell: 'ask_until_learned', capped };
};

/** What the gate does with a cell in slice 1a. Auto runs and Not allowed is refused; every other cell asks: Notify
 *  first too, whose decision under Auto says it waits for its time (`GridDecision.notify_first`, slice 10) for its host
 *  to keep it, and Ask until learned unless the automation has learned the call (slice 7, read where the cell decides:
 *  `decideByCell`), since no other learner stands in inside an AI automation (§15.2). */
export type GridGateAction = 'run' | 'ask' | 'refuse';

export const gridGateAction = (cell: GridCell): GridGateAction =>
  cell === 'auto' ? 'run' : cell === 'not_allowed' ? 'refuse' : 'ask';

/** Whom an action reaches, as far as the rank is concerned: only the owner, or someone else. */
export type GridReach = 'owner' | 'others';

/** The action rank of an op that declares no term (§3.4, rule 6): a read ranks 1 and a `destructive` op 5, as does an
 *  `admin` one, which changes settings or who can act (beside Change access, §3.3; rule 6 asks only "at least 4", and
 *  this is the stricter reading). Any other op ranks 4, since nothing says whom it reaches, unless its arguments say it
 *  reaches only the owner (§3.1), which creates inside Recued (2) or changes what is there (3). */
export const actionRankWithoutTerm = (
  risk: RiskTier, argumentReach?: { readonly reach: GridReach; readonly creates: boolean },
): ActionRank => {
  if (risk === 'read') return 1;
  if (risk === 'destructive' || risk === 'admin') return 5;
  if (argumentReach?.reach === 'owner') return argumentReach.creates ? 2 : 3;
  return 4;
};

/** What decided an action inside an AI automation, beside its cell: each only makes the cell stricter. Every one but
 *  the pause makes it ask every time, whatever a weaker cell (Auto, Notify first, Ask until learned) gives. */
export interface GridTighteners {
  /** A pause holds it: the server pause (D-188), Pause AI (D-132) or the automation's own (§5, §15.3). */
  readonly paused?: string;
  /** A review the gate gives each time asks, whatever the cell (§3.4, rule 7). */
  readonly review?: string;
  /** The owner's own "Always ask" for the op asks inside an automation too (§5). */
  readonly ownerAlwaysAsks?: string;
  /** D-410 slice 1b — a term that asks every time (Pay out, Buy, Refund, …), until the owner lifts it (§3.4, 9). */
  readonly termAsksEveryTime?: string;
  /** D-410 slice 1b — a term that leaves out a piece it needs is never in pattern (§3.4, 1). */
  readonly incomplete?: string;
  /** D-410 ruling 35 — what it does reaches the public, and what is said in public cannot be unsaid: it asks every time,
   *  whatever the owner lifts, and their yes teaches nothing. */
  readonly publicReach?: string;
  /** D-410 slice 1b — the pack's own `approval: always`, above the risk floor, until its author or the owner lowers it
   *  (§3.6, §3.7). */
  readonly authorAlways?: string;
  /** D-410 slice 4a — what a reply's draft promises (§3.4, 8): a promise the owner's notes do not state, a tripwire, a
   *  promise whose term asks every time, or a draft Recued could not read. */
  readonly promise?: string;
  /** D-410 slice 9 — the kinds of promise in `promise` that the owner's notes do not state, when they are all it holds:
   *  kept on the decision when nothing else asks every time, so What it does counts the asks a note would have saved
   *  (§17.3). */
  readonly unstated?: readonly AiAutomationPromiseKind[];
  /** D-410 slice 10 — what a send nobody reviews never does (§5): answer an email that reads as automatic, came from
   *  an address no person reads or did not pass its sender check, or go with an alias left in its text. */
  readonly sendRule?: string;
  /** D-410 slice 10 — why the automation is past one of its limits (`aiAutomationPastLimit`, §4, §5; ruling 11): what
   *  its cell lets go waits for the owner instead. An ask stays an ask, and a refusal a refusal. */
  readonly pastLimit?: string;
  /** D-410 slice 4a — the case is handed over to the owner, in words (ruling 15, §7.1): a look or a draft (rank 1)
   *  still runs as its cell says, and anything more is refused, since the owner holds the case. Read where a pause is
   *  read, and, like a pause, never a no in the case. */
  readonly held?: string;
}

/** One decision inside an AI automation, as the log keeps it: both ranks, the term, the cell and the pieces that
 *  decided it, which a later slice shows as its Why (§8, §17.3). */
export interface GridDecision {
  readonly automation_id: string;
  readonly incident_rank: IncidentRank;
  readonly action_rank: ActionRank;
  /** The term that decided the rank: the op's strictest, or none for an op that declares no term (§3.4, 6). */
  readonly term: OpTermId | null;
  readonly preset: GridPresetName | 'custom';
  readonly cell: GridCell;
  readonly action: GridGateAction;
  /** Set when the action is `refuse` because a pause holds the automation, rather than because its cell is Not
   *  allowed: the caller reports a pause as a pause. */
  readonly paused?: true;
  /** D-410 slice 4a — set when the action is `refuse` because its case is handed over to the owner (ruling 15): the
   *  caller reports it as the owner holding the case, never as a no. */
  readonly held?: true;
  /** D-410 slice 10 — set when the action is `ask` because the automation is past one of its limits (§4, §5): `cell` is
   *  the one that let it go, and the owner's yes to it teaches nothing. */
  readonly past_limit?: true;
  /** D-410 slice 10 — set when Auto is on and its cell is Notify first, with nothing making it ask (§4.1): it is held,
   *  and goes at its time unless the owner stops it. Its timing, and for the short wait, how long. The action stays
   *  `ask`, so a host that cannot keep it for its time asks. Absent in rehearsal, past a limit (`past_limit`), and
   *  wherever a tightener made the cell Ask every time. */
  readonly notify_first?:
    | { readonly timing: 'short_wait'; readonly wait_minutes: number }
    | { readonly timing: Exclude<NotifyFirstTiming, 'short_wait'> };
  /** D-410 slice 4a — decided in rehearsal: `cell` is what the automation's grid would have done, and `action` asks
   *  for anything ranked 2 or more that the cell would have run (§1.1). */
  readonly rehearsal?: true;
  /** D-410 slice 4a — in rehearsal, the cell each of Recued's presets would have decided with, after the same
   *  tighteners: the rehearsal log's "what it would have done" (§1.1, §15.5, §17.3). */
  readonly by_preset?: Readonly<Record<GridPresetName, GridCell>>;
  /** D-410 slice 7 — the call's learning (ruling 24): the keys it is learned under, whether the owner's approval of
   *  it teaches them, and whether a learned rule let it go. Absent for a call that is not learned (§4). */
  readonly learning?: GridDecisionLearning;
  /** D-410 slice 9 — what a reply promised that the owner's notes do not state, by kind, when that alone made its cell
   *  ask every time (§17.3): its Why names a note that is absent, which would have saved the ask, and What it does
   *  counts it toward that gap. */
  readonly unstated?: readonly AiAutomationPromiseKind[];
  /** 2026-12-25 — the case's sender only looks like someone the owner knows: its ask says so. */
  readonly lookalike?: AiAutomationLookalike;
  readonly pieces: readonly string[];
}

// ── D-410 slice 7 — learning per automation (§4; ruling 24) ─────────────────────────────────────────────────────
// The decision's side: what a key's learning does to a cell, and the words its ask and its log say. The keys, and the
// calls they are learned from, are `ai-automation-learning.ts`'s; the host reads each call's learning off its store.

/** Approvals that teach a key (D-409 §4). */
export const AI_AUTOMATION_LEARN_APPROVALS = 3;
/** How long a learned rule lasts, from when it was learned (ruling 24): no count of uses. */
export const AI_AUTOMATION_LEARNED_FOR_MS = 30 * 86_400_000;

/** What the automation has learned of one call at its ranks, as its host reads it for the gate. */
export interface GridLearning {
  /** The keys the call is learned under: one per address it reaches, or the call itself. */
  readonly keys: readonly string[];
  /** Whom it is learned for, as its ask says it: per address, or the call; D-410 slice 7, part 4 — or per template, a
   *  paid document's send (§7.6). */
  readonly per: 'address' | 'call' | 'template';
  /** Every key has a live rule: where its cell is Ask until learned, the call goes on its own. */
  readonly learned: boolean;
  /** The approvals its keys hold toward their next rule: the fewest of them. */
  readonly approvals: number;
  /** D-410 slice 7, part 2 — a Reply's answer, learned apart from whom it goes to (ruling 9, Q6; ruling 26): its key
   *  (what its turn read), whether it has a live rule, and its approvals toward its next. Absent for a call that is not
   *  a Reply in the case, or whose turn read nothing. A Reply goes on its own once its addresses or its answer are
   *  learned. */
  readonly answer?: { readonly key: string; readonly learned: boolean; readonly approvals: number };
}

/** What a decision keeps of the call's learning, in the automation's log: the keys, whether the owner's approval
 *  teaches them (its cell is Ask until learned), and whether a rule let it go. The keys are hashes: the log holds no
 *  address. */
export interface GridDecisionLearning {
  /** Its addresses' keys (or the call's), then its answer's. */
  readonly keys: readonly string[];
  readonly teaches?: true;
  readonly learned?: true;
  /** The approvals its keys held when it asked: the ask that teaches says so. */
  readonly approvals?: number;
  /** D-410 slice 7, part 2 — its answer's: the approvals it held when it asked, or that its rule let it go. */
  readonly answer?: { readonly approvals?: number; readonly learned?: true };
}

const forWhom = (per: GridLearning['per']): string =>
  per === 'address' ? ' for this address' : per === 'template' ? ' for this template' : '';

/** The piece an ask whose cell is Ask until learned carries: how far its learning is, and, on the ask that teaches,
 *  that approving it does (ruling 24: said, never silent). ⚠ A message clips a row at 200 characters
 *  (`HELD_DETAIL_VALUE_CLIP`, `@recued/gateway`): every value here stays under it, which a test holds. */
export const aiAutomationLearningPiece = (learning: GridLearning, rehearsal: boolean): string => {
  const most = AI_AUTOMATION_LEARN_APPROVALS - 1;
  const clamp = (approvals: number): number => Math.max(0, Math.min(approvals, most));
  const approvals = clamp(learning.approvals);
  const of = `${String(approvals)} of ${String(AI_AUTOMATION_LEARN_APPROVALS)} approvals${forWhom(learning.per)}`;
  const days = String(Math.round(AI_AUTOMATION_LEARNED_FOR_MS / 86_400_000));
  const once = rehearsal ? ', once Auto is on' : '';
  if (learning.answer === undefined) {
    return approvals === most
      ? `learning: ${of}; approving this one teaches it: the next goes without asking for ${days} days${once}`
      : `learning: ${of}; at ${String(AI_AUTOMATION_LEARN_APPROVALS)}, it goes without asking for ${days} days${once}`;
  }
  // D-410 slice 7, part 2 — a Reply learns its address and its answer apart (ruling 26): both are said.
  const answer = clamp(learning.answer.approvals);
  const both = `${of}, ${String(answer)} of ${String(AI_AUTOMATION_LEARN_APPROVALS)} for this answer`;
  if (answer === most) {
    return `learning: ${both}; approving this one teaches the answer: any reply drawing on the same notes and records goes`
      + ` without asking for ${days} days${once}`;
  }
  return approvals === most
    ? `learning: ${both}; approving this one teaches this address: the next reply to it goes without asking for ${days} days${once}`
    : `learning: ${both}; at ${String(AI_AUTOMATION_LEARN_APPROVALS)} either way, it goes without asking for ${days} days${once}`;
};

/** D-410 slice 7, part 2 — the piece a Reply its learned answer let go carries, naming the rule (ruling 26). */
export const aiAutomationAnswerLearnedPiece = (rehearsal: boolean): string =>
  `learned: you approved this answer ${String(AI_AUTOMATION_LEARN_APPROVALS)} times (replies from the same notes and`
  + ` records)${rehearsal ? '; once Auto is on, it goes without asking' : ', so it goes without asking'}`;

/** The piece an action a learned rule let go carries, naming the rule (ruling 24). In rehearsal it still asks. */
export const aiAutomationLearnedPiece = (learning: GridLearning, rehearsal: boolean): string =>
  `learned: you approved it ${String(AI_AUTOMATION_LEARN_APPROVALS)} times${forWhom(learning.per)}`
  + (rehearsal ? '; once Auto is on, it goes without asking' : ', so it goes without asking');

const INCIDENT_WORDS: Readonly<Record<IncidentRank, string>> = {
  routine: 'Routine', normal: 'Normal', important: 'Important', critical: 'Critical',
};
const ACTION_WORDS: Readonly<Record<ActionRank, string>> = {
  1: 'look or draft', 2: 'create inside Recued', 3: 'change records', 4: 'send outside', 5: 'pay or delete',
};
const CELL_WORDS: Readonly<Record<GridCell, string>> = {
  auto: 'Auto', notify_first: 'Notify first', ask_until_learned: 'Ask until learned',
  ask_every_time: 'Ask every time', not_allowed: 'Not allowed',
};
const PRESET_WORDS: Readonly<Record<GridPresetName | 'custom', string>> = {
  balanced: 'Balanced', cautious: 'Cautious', hands_off: 'Hands-off', custom: 'Custom',
};

export interface GridDecisionInput {
  readonly automationId: string;
  readonly grid: AiAutomationGrid;
  readonly incident: IncidentRank;
  readonly action: ActionRank;
  /** Why the action has its rank, in plain words. */
  readonly actionBecause: string;
  /** The term that decided the rank, if the op declares any. */
  readonly term?: OpTermId;
  readonly send?: GridSendFacts;
  readonly tighten?: GridTighteners;
  /** D-410 slice 4a — the automation is in rehearsal (`aiAutomationInRehearsal`). */
  readonly rehearsal?: boolean;
  /** D-410 slice 7 — what the automation has learned of this call at its ranks, read by its host (ruling 24): asked
   *  once per decision, with the action's rank and term as decided. Absent, or undefined from it: nothing is learned
   *  of the call, and Ask until learned asks. */
  readonly learning?: (at: { readonly action: ActionRank; readonly term: OpTermId | null }) => GridLearning | undefined;
}

/** The decision for one action inside an AI automation. A pause stops it, and so does a case the owner holds, for
 *  anything more than a look or a draft; otherwise the cell decides, and a review,
 *  the owner's "Always ask", a term that asks every time, a term left incomplete or the pack's own `always` turns a
 *  cell weaker than Ask every time into Ask every time. Nothing here loosens what the cell gives: Not allowed stays a
 *  refusal whatever else applies.
 *
 *  D-410 slice 4a — in rehearsal the automation "drafts and asks for everything" (§1.1): an action ranked 2 or more
 *  that its cell would have run asks instead, and a look or a draft (rank 1) runs as its cell says. Rehearsal only
 *  turns a run into an ask: a pause and Not allowed still refuse, and every ask stays an ask. The decision keeps what
 *  each preset would have done, worked out with the same ranks and tighteners.
 *
 *  D-410 slice 10 — with Auto on, a Notify first cell that nothing tightened lets its action go at its time unless the
 *  owner stops it (§4.1), and past one of the automation's limits it waits for the owner as a run would (§4, §5). */
export const decideInsideAiAutomation = (input: GridDecisionInput): GridDecision => {
  const decided = waitPastLimit(waitsForItsTime(decideByCell(input), input), input);
  if (input.rehearsal !== true) return decided;
  // Each preset's cell, after the same tighteners. Learning never changes a cell, so it is not read again for them.
  const { learning: _read, ...unlearned } = input;
  const by_preset = Object.fromEntries(
    GRID_PRESET_NAMES.map((preset) => [preset, decideByCell({ ...unlearned, grid: { preset } }).cell]),
  ) as Record<GridPresetName, GridCell>;
  if (decided.action !== 'run' || input.action === 1) return { ...decided, rehearsal: true, by_preset };
  return {
    ...decided, action: 'ask', rehearsal: true, by_preset,
    pieces: [...decided.pieces, 'in rehearsal: every action asks until you switch Auto on'],
  };
};

/** D-410 slice 10 — under Auto, a Notify first cell that nothing made ask lets its action go at its time unless the
 *  owner stops it (§4.1): it asks, so that its host holds it, and says it waits for its time and which. In rehearsal it
 *  asks as every action ranked 2 or more does (§1.1). */
const waitsForItsTime = (decided: GridDecision, input: GridDecisionInput): GridDecision => {
  if (input.rehearsal === true || decided.cell !== 'notify_first' || decided.action !== 'ask') return decided;
  const timing = notifyFirstTimingFor(input.grid, input.incident, input.action);
  return {
    ...decided,
    notify_first: timing === 'short_wait' ? { timing, wait_minutes: notifyFirstWaitMinutes(input.grid) } : { timing },
  };
};

/** D-410 slice 10 — past one of its limits, an action its cell lets go waits for the owner (§4, §5; ruling 11): one it
 *  runs, and one that would go at its time unless stopped (Notify first). A look or a draft (rank 1) acts on nothing,
 *  so it never waits, and in rehearsal nothing goes on its own to wait. Its cell stays the one that let it go, and the
 *  owner's yes to it teaches nothing: letting through what waited is no review of each call (ruling 24). */
const waitPastLimit = (decided: GridDecision, input: GridDecisionInput): GridDecision => {
  const why = input.tighten?.pastLimit;
  const goes = decided.action === 'run' || decided.notify_first !== undefined;
  if (why === undefined || input.rehearsal === true || !goes || input.action === 1) return decided;
  const { learning, notify_first: _itsTime, ...rest } = decided;
  return {
    ...rest, action: 'ask', past_limit: true,
    ...(learning !== undefined ? { learning: { keys: learning.keys } } : {}),
    pieces: [...decided.pieces, `waits: ${why}`],
  };
};

/** How a decision's first three pieces begin: its incident rank, its action rank, and the cell its grid holds for them.
 *  Every other piece says why the cell did not decide alone. */
const PIECE_INCIDENT = 'incident: ';
const PIECE_ACTION = 'action: ';
const PIECE_CELL = 'cell: ';

const decideByCell = (input: GridDecisionInput): GridDecision => {
  const { held, cell: decidingCell, capped } = gridCellFor(
    input.grid, input.incident, input.action, input.send ?? NO_SEND_FACTS,
  );
  const pieces = [
    `${PIECE_INCIDENT}${INCIDENT_WORDS[input.incident]}`,
    `${PIECE_ACTION}${input.action}, ${ACTION_WORDS[input.action]} (${input.actionBecause})`,
    `${PIECE_CELL}${CELL_WORDS[held]}, from ${PRESET_WORDS[input.grid.preset]}`,
  ];
  if (capped) pieces.push(`${CELL_WORDS[decidingCell]} instead: ${capped}`);
  const tighten = input.tighten ?? {};
  const shared = {
    automation_id: input.automationId, incident_rank: input.incident, action_rank: input.action,
    term: input.term ?? null, preset: input.grid.preset,
  } as const;
  if (tighten.paused) {
    return { ...shared, cell: decidingCell, action: 'refuse', paused: true, pieces: [...pieces, `paused: ${tighten.paused}`] };
  }
  // D-410 slice 4a — a case the owner holds only looks and drafts (ruling 15, §7.1).
  if (tighten.held && input.action > 1) {
    return { ...shared, cell: decidingCell, action: 'refuse', held: true, pieces: [...pieces, `handed over: ${tighten.held}`] };
  }
  // D-410 slice 7 — the call's learning, read once its rank and term are decided (ruling 24). Its keys go in the log
  // whatever the cell, so the owner's Deny resets them wherever it asked (D-348 Q4); only Ask until learned teaches.
  const learning = input.learning?.({ action: input.action, term: input.term ?? null });
  // Its addresses' keys (or the call's), then a Reply's answer's (part 2, ruling 26).
  const allKeys = learning === undefined ? []
    : [...learning.keys, ...(learning.answer !== undefined ? [learning.answer.key] : [])];
  const keys = learning !== undefined ? { learning: { keys: allKeys } } : {};
  const everyTime = [
    tighten.review ? `asks each time: ${tighten.review}` : '',
    tighten.ownerAlwaysAsks ? `your setting: ${tighten.ownerAlwaysAsks}` : '',
    tighten.termAsksEveryTime ? `asks every time: ${tighten.termAsksEveryTime}` : '',
    tighten.incomplete ? `asks every time: ${tighten.incomplete}` : '',
    tighten.publicReach ? `asks every time: ${tighten.publicReach}` : '',
    tighten.authorAlways ? `asks every time: ${tighten.authorAlways}` : '',
    tighten.promise ? `asks every time: ${tighten.promise}` : '',
    tighten.sendRule ? `asks every time: ${tighten.sendRule}` : '',
  ].filter(Boolean);
  const weaker = decidingCell === 'auto' || decidingCell === 'notify_first' || decidingCell === 'ask_until_learned';
  if (weaker && everyTime.length > 0) {
    // Slice 9 — promises the notes do not state, the only reason it asks every time: a note would have saved the ask,
    // so What it does counts it (§17.3).
    const unstated = everyTime.length === 1 && tighten.promise !== undefined && tighten.unstated !== undefined
      && tighten.unstated.length > 0 ? { unstated: [...tighten.unstated] } : {};
    return { ...shared, cell: 'ask_every_time', action: 'ask', ...keys, ...unstated, pieces: [...pieces, ...everyTime] };
  }
  // Ask until learned: a call the automation has learned goes on its own, naming the rule; any other asks, saying how
  // far its learning is, and on the ask that teaches, that approving it does (ruling 24).
  if (decidingCell === 'ask_until_learned' && learning !== undefined) {
    const rehearsal = input.rehearsal === true;
    const answer = learning.answer;
    // A Reply goes on its own once its addresses or its answer are learned (part 2, ruling 26).
    if (learning.learned || answer?.learned === true) {
      return {
        ...shared, cell: decidingCell, action: 'run',
        learning: { keys: allKeys, teaches: true, learned: true, ...(answer?.learned === true ? { answer: { learned: true } } : {}) },
        pieces: [...pieces, learning.learned ? aiAutomationLearnedPiece(learning, rehearsal) : aiAutomationAnswerLearnedPiece(rehearsal)],
      };
    }
    return {
      ...shared, cell: decidingCell, action: 'ask',
      learning: {
        keys: allKeys, teaches: true, approvals: learning.approvals,
        ...(answer !== undefined ? { answer: { approvals: answer.approvals } } : {}),
      },
      pieces: [...pieces, aiAutomationLearningPiece(learning, rehearsal)],
    };
  }
  return { ...shared, cell: decidingCell, action: gridGateAction(decidingCell), ...keys, pieces };
};

/** D-410 slice 4a, part 2 — one row of an AI automation's ask, as every channel shows it: what its host wrote of the
 *  call, or of why it asks (§15.5). Display only. `ai_written`: the automation's AI wrote the value (its reply's
 *  text), which a message shows up to 4,096 characters and its card whole (D-409 ruling 9). */
export interface AiAutomationAskRow {
  readonly label: string;
  readonly value: string;
  readonly ai_written?: true;
  /** 2026-12-24 — how Recued's grid came to it (the case's rank, the action's term and rank, the cell): nothing a reader
   *  can act on. A message leaves it out, and the app's card keeps it under "The technical bits". */
  readonly detail?: true;
}

/** 2026-12-24 — the lines of an ask an AI automation writes itself (a reminder, a contractor's email, an order's
 *  document): what it would do, why it asks, and what a no does. */
export const aiAutomationAskText = (rows: readonly AiAutomationAskRow[], why: readonly AiAutomationAskRow[]): string =>
  [...rows, ...why].filter((row) => row.detail !== true).map((row) => `${row.label}: ${row.value}`).join('\n');

/** 2026-12-24 — why a call asks when its cell alone made it: said in words, since the cell's name is folded away. */
const cellReason = (decision: GridDecision): string | undefined =>
  decision.cell === 'ask_every_time'
    ? `its settings ask you each time in ${decision.incident_rank === 'important' ? 'an' : 'a'} ${INCIDENT_WORDS[decision.incident_rank].toLowerCase()} case`
    : decision.cell === 'ask_until_learned' ? 'its settings ask you until you have approved this a few times' : undefined;

/** D-410 slice 4a, part 2 — why an AI automation's call asks the owner, as the rows its ask shows in every channel
 *  (§15.5, §17.1): the case's incident rank, the action's term and rank, the cell its grid holds for them, then each
 *  piece that made it ask beyond that cell, in the words its log's Why keeps (rehearsal, §4's cap on column 4, a review,
 *  a term or a promise that asks every time; §8). In a case, what a Deny does: the case becomes the owner's (ruling
 *  15). The sums are slice 8's. 2026-12-24 — the first three are marked as workings (`detail`), and an ask that nothing
 *  but its cell made says so in a row of its own.
 *
 *  2026-12-25 — a sender who only looks like someone the owner knows is said first, on every ask of the case, with how to
 *  end it for one they do know. ⚠ By the whole address: a messenger makes a link of a bare domain, and this one may be
 *  a thief's. */
export const aiAutomationAskRows = (
  decision: GridDecision, options: { readonly inCase: boolean },
): AiAutomationAskRow[] => {
  const rank = decision.action_rank;
  const term = decision.term !== null && Object.hasOwn(OP_TERMS, decision.term) ? OP_TERMS[decision.term].words : undefined;
  const cell = decision.pieces.find((piece) => piece.startsWith(PIECE_CELL));
  const rows: AiAutomationAskRow[] = [
    { label: 'Case', value: INCIDENT_WORDS[decision.incident_rank], detail: true },
    { label: 'Action', value: term !== undefined ? `${term}, rank ${String(rank)} of 5` : `Rank ${String(rank)} of 5: ${ACTION_WORDS[rank]}`, detail: true },
    { label: 'Its grid', value: cell !== undefined ? cell.slice(PIECE_CELL.length) : `${CELL_WORDS[decision.cell]}, from ${PRESET_WORDS[decision.preset]}`, detail: true },
  ];
  const { lookalike } = decision;
  if (lookalike !== undefined) {
    rows.push({ label: 'Check the sender', value: `${lookalike.sender} looks like an address at ${lookalike.of}, which you know, but it is not one` });
  }
  const workings = rows.length;
  for (const piece of decision.pieces) {
    if (piece.startsWith(PIECE_INCIDENT) || piece.startsWith(PIECE_ACTION) || piece.startsWith(PIECE_CELL)) continue;
    const at = piece.indexOf(': ');
    rows.push(at > 0
      ? { label: `${piece.charAt(0).toUpperCase()}${piece.slice(1, at)}`, value: piece.slice(at + 2) }
      : { label: 'Why', value: piece });
  }
  const reason = rows.length === workings && decision.action === 'ask' ? cellReason(decision) : undefined;
  if (reason !== undefined) rows.push({ label: 'Why', value: reason });
  if (lookalike !== undefined) {
    rows.push({ label: 'If you know them', value: 'open them in Contacts, choose Edit, then Save, and Recued stops warning you about them' });
  }
  if (options.inCase) {
    rows.push({ label: 'If you deny', value: 'the case becomes yours, and its AI only drafts in it until you hand it back' });
  }
  return rows;
};

/** D-410 slice 4b — a case's incident rank in the owner's words, as its header shows it and every ask's Case row does. */
export const incidentRankWords = (rank: IncidentRank): string => INCIDENT_WORDS[rank];

/** D-410 slice 4b — a grid's preset in the owner's words ("Balanced", "Hands-off", "Custom"), as its asks name it. */
export const gridPresetWords = (preset: GridPresetName | 'custom'): string => PRESET_WORDS[preset];

/** D-410 slice 4b — what each of Recued's presets would have done with a call decided in rehearsal (§1.1, §17.3), as a
 *  case's items show it beside why it asked. None for a decision that kept no preset's cell. */
export const aiAutomationPresetsRow = (decision: Pick<GridDecision, 'by_preset'>): AiAutomationAskRow | undefined => {
  const by = decision.by_preset;
  if (by === undefined) return undefined;
  const parts = GRID_PRESET_NAMES.flatMap((preset) => {
    const cell = by[preset];
    return Object.hasOwn(CELL_WORDS, cell) ? [`${PRESET_WORDS[preset]}: ${CELL_WORDS[cell]}`] : [];
  });
  return parts.length > 0 ? { label: 'Each preset', value: parts.join(' · ') } : undefined;
};

/** D-410 slice 4a, part 2's last step — the kind of call an AI automation's ask is, so the owner can approve every
 *  ask of one kind at once (§15.5): the automation, the action's term (the tool, for an op that declares none) and
 *  the case's incident rank. `key` is the same for every ask of the kind and for no other; `words` say it as the
 *  owner reads it. */
export interface AiAutomationAskKind {
  readonly key: string;
  readonly words: string;
}

/** The most asks one approval of a kind answers (D-177's cap on an approval of several, `BATCH_ASK_MAX_MEMBERS`). */
export const AI_AUTOMATION_ASKS_APPROVE_MAX = 50;

/** D-410 slice 4a, part 2's last step — an ask's kind, from the decision its automation's log keeps of the call.
 *  None for an action ranked 5 (pay or delete): each of those is approved on its own, since what it asks on
 *  (a payee, a sum against a learned one, the record it deletes) differs from one to the next and a kind would
 *  approve them unread (*recommended*; ruling 14, §18 5). `toolWords`: the call's own words, for an op with no
 *  term; `automationName`: the automation's dish, as its owner named it. */
export const aiAutomationAskKind = (
  decision: Pick<GridDecision, 'automation_id' | 'incident_rank' | 'action_rank' | 'term'>,
  call: { readonly tool: string; readonly toolWords?: string; readonly automationName?: string },
): AiAutomationAskKind | undefined => {
  // Read back from the log's stored decision: a rank that is not one of 1 to 4, or an unknown incident rank, is none.
  const rank: unknown = decision.action_rank;
  if (rank !== 1 && rank !== 2 && rank !== 3 && rank !== 4) return undefined;
  if (!isIncidentRank(decision.incident_rank) || typeof decision.automation_id !== 'string') return undefined;
  const term = decision.term !== null && Object.hasOwn(OP_TERMS, decision.term) ? decision.term : null;
  const what = term !== null ? OP_TERMS[term].words : call.toolWords?.trim() || call.tool;
  const name = call.automationName?.trim() ?? '';
  return {
    key: JSON.stringify([decision.automation_id, term ?? `tool:${call.tool}`, decision.incident_rank]),
    words: `${what}, in ${INCIDENT_WORDS[decision.incident_rank]} cases${name !== '' ? `, by ${name}` : ''}`,
  };
};
