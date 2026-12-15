/** D-410 ruling 22, step 3 — WHO LET A HELD ACTION THROUGH, kept per chain.
 *
 *  The owner (2026-12-05): "in webclient automation, there's overview:on/off/needs you/falling, coming up, run history,
 *  all of this already looks like a current & history of the d-410 can be in place?". The Automation pages say, for each
 *  run (or a held call of the owner's own conversation, by its hold's id: its chain), who let each of its held actions
 *  through, or refused it: the owner's answer, a colleague's answer, a check of the owner's that vouched or refused it,
 *  the owner's lift that opened it (Recued's AI confirming it, when the check asks), or the lift staying closed and why.
 *  Kept as the decisions happen (the gate's call, the owner's answer, the colleague's), each once, for
 *  `RUN_DECISION_KEEP_MS`; read by its chain (`execution.decisions.get`). */

import type { WorkflowEntry, WorkflowRecordRef } from './workflows.js';

/** Who decided. */
export type RunDecisionBy = 'owner' | 'colleague' | 'check' | 'lift';

/** What it did to the action: let it through, refused it, or left it to the owner's own ask. */
export type RunDecisionVerdict = 'let_through' | 'refused' | 'asked_owner';

export interface RunDecision {
  readonly decision_id: string;
  /** The run, or a held call's hold id. */
  readonly chain_id: string;
  readonly at: number;
  readonly by: RunDecisionBy;
  readonly verdict: RunDecisionVerdict;
  readonly ingredient_id?: string;
  readonly operation_id?: string;
  readonly step_id?: string;
  /** The owner's check, by its id and, as the gate read it, its name; `tested` when its test stood (it vouched as
   *  evidence, not on the owner's word). */
  readonly check?: {
    readonly check_id: string; readonly name?: string; readonly tested?: true;
    /** The kind of its evidence: a colleague's check (`person`) is the colleague's answer, kept as theirs too. */
    readonly kind?: 'op' | 'mail_fact' | 'recipe' | 'person';
  };
  /** A colleague's answer: the check that asked them, the address that answered, and how the ask ended. */
  readonly colleague?: {
    readonly name: string;
    readonly by?: string;
    readonly answer: 'yes' | 'no' | 'expired' | 'withdrawn';
  };
  /** The owner's lift that opened the call: how (`as`), on what (`on`), and the checks Recued's AI confirmed. */
  readonly lift?: { readonly as: string; readonly on: string; readonly ai_confirmed?: readonly string[] };
  /** Where the owner answered (the channel that carried it). */
  readonly via?: string;
  /** Why, in words: a refusal's, or why a lift stayed closed. */
  readonly because?: string;
  /** D-410 ruling 22, step 3c — where a call of the owner's conversation came from (a chain that is no run), as the
   *  gate's call kept it. */
  readonly conversation?: RunDecisionConversation;
}

/** D-410 ruling 22, step 3c — the conversation a call came from: the app's chat by its session (`channel: 'chat'`), a
 *  messenger's or the email chat by its vendor (`channel: 'messenger'`), or only its channel. */
export interface RunDecisionConversation {
  readonly channel: string;
  readonly session_id?: string;
  readonly vendor?: string;
}

/** D-410 ruling 22, step 3c — one entry of Automation's Done: a chain (a run, or a call of the owner's conversation)
 *  that finished, with who let its held actions through. The owner (2026-12-05): "group one full chain per entry
 *  instead of individual checkpoint, I guess it is the final completed time in this case". */
export interface DoneChain {
  readonly chain_id: string;
  /** When it finished: a run's end; a call's last decision. */
  readonly finished_at: number;
  /** It ran (`done`), a decision refused it (`refused`), or the run failed or stopped another way (`failed`). */
  readonly outcome: 'done' | 'refused' | 'failed';
  /** A run's recipe and dish (the page names them from its own lists), and the run's own status. */
  readonly run?: { readonly recipe_id: string; readonly dish_id?: string; readonly commit_status: string };
  /** D-410 ruling 23, step 23a — why it ended, as its exit says; absent for a chain that ended before exits were kept. */
  readonly reason?: RunExitReason;
  /** A call's conversation, as its decisions kept it. */
  readonly conversation?: RunDecisionConversation;
  readonly decisions: RunDecision[];
  /** D-410 ruling 23, step 23e — the workflow it is a knot of, where one is kept: Done shows one entry per workflow. */
  readonly workflow?: DoneChainWorkflow;
}

/** D-410 ruling 23, step 23e — a chain's workflow as Done names it (§20.7, §20.8): its record and that record's name, or
 *  with none, its first knot's automation and when it opened. */
export interface DoneChainWorkflow {
  readonly workflow_id: string;
  readonly entry: WorkflowEntry;
  readonly record?: WorkflowRecordRef;
  /** The record's name as its owner reads it, while it can be read. */
  readonly title?: string;
  readonly opened_at: number;
  /** The automation of its first knot, which names a workflow with no record. */
  readonly first_recipe_id?: string;
}

/** D-410 ruling 22, step 3c — a page of Done: the chains that finished in [`from`, `before`), newest first, at most
 *  `DONE_PAGE_LIMIT` of its `total`; `older` when an older decision is kept (the next page is `before: from`). */
export interface DonePage {
  readonly chains: DoneChain[];
  readonly from: number;
  readonly before: number;
  readonly total: number;
  readonly older: boolean;
}

/** D-410 ruling 23, step 23a — WHY A KNOT ENDED (spec §20.3): it ran to its end (`done`); the owner refused it (their
 *  Deny, or their stopping a colleague's wait); a colleague said no; one of the owner's checks refused it; nobody
 *  answered in time (the owner's ask, or a colleague's); or it failed another way. A refusal is still published as a
 *  run's `failed`, this beside it, so a recipe listening for failures on a server not yet updated keeps hearing it. */
/** D-410 ruling 23, step 23d — `replaced`: held, it was withdrawn when a newer version of its record reached the same
 *  automation (§20.4). A server before 23d sends none; a page that does not know it says nothing of it. */
export type RunExitReason =
  | 'done' | 'refused_by_owner' | 'refused_by_colleague' | 'refused_by_check' | 'nobody_answered' | 'failed'
  | 'replaced';
export const RUN_EXIT_REASONS: readonly RunExitReason[] = [
  'done', 'refused_by_owner', 'refused_by_colleague', 'refused_by_check', 'nobody_answered', 'failed', 'replaced',
];
export const isRunExitReason = (value: unknown): value is RunExitReason =>
  typeof value === 'string' && (RUN_EXIT_REASONS as readonly string[]).includes(value);

/** D-410 ruling 23, step 23a — A KNOT'S ONE EXIT: when it ended, and why. A run's names its recipe and dish; a held
 *  call's, the conversation it came from. Kept for each chain something of the owner's decided or held. */
export interface RunExit {
  readonly chain_id: string;
  readonly at: number;
  readonly kind: 'run' | 'call';
  readonly reason: RunExitReason;
  readonly recipe_id?: string;
  readonly dish_id?: string;
  readonly conversation?: RunDecisionConversation;
}

export const isRunExit = (value: unknown): value is RunExit => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.chain_id !== 'string' || v.chain_id === '' || typeof v.at !== 'number' || !Number.isFinite(v.at)) return false;
  if ((v.kind !== 'run' && v.kind !== 'call') || !isRunExitReason(v.reason)) return false;
  for (const key of ['recipe_id', 'dish_id'] as const) {
    if (v[key] !== undefined && typeof v[key] !== 'string') return false;
  }
  const conversation = v.conversation as Record<string, unknown> | undefined;
  return conversation === undefined
    || (conversation !== null && typeof conversation === 'object' && typeof conversation.channel === 'string');
};

/** A page of Done spans seven days (the owner: "first page 7 days, more -> next"). */
export const DONE_PAGE_SPAN_MS = 7 * 24 * 3_600_000;
/** At most this many chains a page, so a frequent automation cannot flood it; the page says how many it left out. */
export const DONE_PAGE_LIMIT = 200;

/** How long a decision is kept: what the Automation pages show reaches no further back. */
export const RUN_DECISION_KEEP_MS = 180 * 24 * 3_600_000;

const BY: ReadonlySet<string> = new Set(['owner', 'colleague', 'check', 'lift']);
const VERDICTS: ReadonlySet<string> = new Set(['let_through', 'refused', 'asked_owner']);
const ANSWERS: ReadonlySet<string> = new Set(['yes', 'no', 'expired', 'withdrawn']);

/** A decision as the wire carries it; anything else is none. */
export const isRunDecision = (value: unknown): value is RunDecision => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const text = (x: unknown): boolean => typeof x === 'string' && x.length > 0;
  if (!text(v.decision_id) || !text(v.chain_id) || typeof v.at !== 'number' || !Number.isFinite(v.at)) return false;
  if (typeof v.by !== 'string' || !BY.has(v.by) || typeof v.verdict !== 'string' || !VERDICTS.has(v.verdict)) return false;
  for (const key of ['ingredient_id', 'operation_id', 'step_id', 'via', 'because'] as const) {
    if (v[key] !== undefined && typeof v[key] !== 'string') return false;
  }
  const check = v.check as Record<string, unknown> | undefined;
  if (check !== undefined && (check === null || typeof check !== 'object' || !text(check.check_id))) return false;
  const colleague = v.colleague as Record<string, unknown> | undefined;
  if (colleague !== undefined && (colleague === null || typeof colleague !== 'object' || !text(colleague.name)
    || typeof colleague.answer !== 'string' || !ANSWERS.has(colleague.answer))) return false;
  const lift = v.lift as Record<string, unknown> | undefined;
  if (lift !== undefined && (lift === null || typeof lift !== 'object' || !text(lift.as) || !text(lift.on))) return false;
  const conversation = v.conversation as Record<string, unknown> | undefined;
  if (conversation !== undefined && (conversation === null || typeof conversation !== 'object'
    || !text(conversation.channel))) return false;
  return true;
};
