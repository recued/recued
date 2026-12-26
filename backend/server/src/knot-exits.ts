/** D-410 ruling 23, step 23a — EVERY KNOT'S EXIT, AND WHY (spec §20.3).
 *
 *  A knot is one chain as Done shows it: a run, or a call of the owner's conversation held under its hold's id. Every
 *  way it ends gives one exit, with its time and its reason (`RunExitReason`), so a workflow never has to guess:
 *  - a run's end publishes its run-outcome event with the reason beside `completed` / `failed`, the way it always has
 *    at the run's own end (`execute-handler.ts`), and now also where the owner's Deny and an expired approval retire a
 *    held run without running it (`preflight-resumer.ts`, the retention sweep), which published nothing;
 *  - a held call's end (the owner's yes or Deny, a colleague's answer, its ask expiring) is kept as its exit, which Done
 *    reads instead of guessing from the call's last decision.
 *  An exit is kept for each chain something of the owner's decided or held, beside its decisions: a run that held
 *  nothing and nothing decided publishes its outcome as before and keeps no exit, so the table grows with what was
 *  decided, never with every timer's tick. */
import { startingEmailOf, type ExecutionSource, type RunDecision, type RunExitReason, type StartingEmail } from '@recued/contracts';
import type { WarehouseEventBus } from '@recued/warehouse-events';

import { emitRunOutcome } from './run-outcome-events.js';
import { decisionConversationOf, type RunDecisionStore, type RunExitInput } from './storage/run-decision-store.js';
import type { WorkflowStore } from './storage/workflow-store.js';
import type { WorkflowStates } from './workflow-states.js';
import { workflowOfRun } from './workflow-knots.js';

/** How a colleague's ask ended, as a reason: their no; no answer in time; the owner stopping the wait. */
const colleagueReason = (answer: string | undefined): RunExitReason =>
  answer === 'expired' ? 'nobody_answered' : answer === 'withdrawn' ? 'refused_by_owner' : 'refused_by_colleague';

/** Why a knot ended, from whether it ran and what decided its held actions (ruling 22's decisions, oldest first).
 *  A knot that did not run is refused by the decision that refused it: the one at the step that failed, else the
 *  latest. A colleague's check that refused it is said by the colleague's own answer, as History says it. With no
 *  refusal, an ask that expired is "nobody answered"; anything else failed. */
export const exitReasonOf = (input: {
  readonly ran: boolean;
  readonly decisions: readonly RunDecision[];
  /** The step whose error failed the run, when it says. */
  readonly failedStepId?: string | null;
  /** The owner's ask for it expired. */
  readonly expired?: boolean;
}): RunExitReason => {
  if (input.ran) return 'done';
  const refusals = input.decisions.filter((decision) => decision.verdict === 'refused');
  const atStep = input.failedStepId !== undefined && input.failedStepId !== null
    ? refusals.filter((decision) => decision.step_id === input.failedStepId) : [];
  const candidates = atStep.length > 0 ? atStep : refusals;
  const refusal = candidates[candidates.length - 1];
  if (refusal === undefined) return input.expired === true ? 'nobody_answered' : 'failed';
  switch (refusal.by) {
    case 'owner': return 'refused_by_owner';
    case 'colleague': return colleagueReason(refusal.colleague?.answer);
    case 'check': {
      if (refusal.check?.kind !== 'person') return 'refused_by_check';
      const theirs = [...input.decisions].reverse().find((decision) => decision.by === 'colleague'
        && decision.colleague !== undefined
        && (refusal.check?.name === undefined || decision.colleague.name === refusal.check.name));
      return colleagueReason(theirs?.colleague?.answer);
    }
    default: return 'failed';
  }
};

export type KnotExitStore = Pick<RunDecisionStore, 'forChain' | 'recordExit'>;

/** Keep an exit; never throws, as an exit never breaks the end it records. */
const keep = (store: KnotExitStore | undefined, exit: RunExitInput): void => {
  try {
    store?.recordExit(exit);
  } catch {
    // A missing exit leaves Done to guess, as it did before.
  }
};

const decisionsOf = (store: KnotExitStore | undefined, chain_id: string): RunDecision[] => {
  try {
    return store?.forChain(chain_id) ?? [];
  } catch {
    return [];
  }
};

/** A held run that ended without running on (the owner's Deny, its approval expiring): its run-outcome event, the
 *  reason beside `failed`, and its exit. A run with no dish recorded (one from before dishes) publishes nothing, as a
 *  path with no dish would match nothing a handler names, and neither does a backfill run, as at a run's own end
 *  (D-120: a backfill's cursor loop must not fan out one handler fire per pass). */
export const endHeldRun = (
  deps: {
    readonly runDecisions?: KnotExitStore; readonly warehouseBus?: Pick<WarehouseEventBus, 'emit'>;
    /** D-410 ruling 23, step 23b — the workflow the run is a knot of, which its outcome names. */
    readonly workflows?: Pick<WorkflowStore, 'knotOf'>;
    /** D-410 ruling 23, step 23c — its knot's end, and its workflow's state checked. */
    readonly workflowStates?: Pick<WorkflowStates, 'knotEnded'>;
  },
  input: {
    readonly run_id: string; readonly recipe_id: string; readonly dish_id?: string | null;
    readonly reason: RunExitReason; readonly error?: string; readonly run_mode?: string;
    /** D-428 §5.3 — the email it goes back to, off its checkpoint. */
    readonly starting_email?: StartingEmail;
  },
): void => {
  // D-410 ruling 23, step 23c — its knot's end first, so the knot its outcome starts finds it ended.
  void deps.workflowStates?.knotEnded(input.run_id, input.reason);
  if (input.dish_id !== undefined && input.dish_id !== null && input.dish_id !== '' && input.run_mode !== 'backfill') {
    emitRunOutcome(deps.warehouseBus, {
      recipe_id: input.recipe_id, dish_id: input.dish_id, run_id: input.run_id,
      outcome: input.reason === 'done' ? 'completed' : 'failed', at: Date.now(), reason: input.reason,
      ...(input.error !== undefined ? { error: input.error } : {}),
      workflow: workflowOfRun(deps.workflows, input.run_id),
      ...startingEmailOf(input),
    });
  }
  keep(deps.runDecisions, {
    chain_id: input.run_id, kind: 'run', reason: input.reason, recipe_id: input.recipe_id,
    ...(input.dish_id !== undefined && input.dish_id !== null && input.dish_id !== '' ? { dish_id: input.dish_id } : {}),
  });
};

/** A run that reached its own end: its exit, kept when something of the owner's decided it (the reason is what its
 *  run-outcome event carries). Returns the reason. */
export const endRun = (
  store: KnotExitStore | undefined,
  input: {
    readonly run_id: string; readonly recipe_id: string; readonly dish_id?: string;
    readonly ran: boolean; readonly failedStepId?: string | null;
  },
): RunExitReason => {
  const decisions = decisionsOf(store, input.run_id);
  const reason = exitReasonOf({ ran: input.ran, decisions,
    ...(input.failedStepId !== undefined ? { failedStepId: input.failedStepId } : {}) });
  if (decisions.length > 0) {
    keep(store, { chain_id: input.run_id, kind: 'run', reason, recipe_id: input.recipe_id,
      ...(input.dish_id !== undefined ? { dish_id: input.dish_id } : {}) });
  }
  return reason;
};

/** A held call of the owner's conversation that ended: the owner's yes ran it or it failed, their Deny, a colleague's
 *  answer, its ask expiring. `reason` when the end says it outright (a Deny); else from what decided it. */
export const endHeldCall = (
  store: KnotExitStore | undefined,
  input: {
    readonly chain_id: string; readonly ran: boolean; readonly expired?: boolean;
    readonly reason?: RunExitReason; readonly execution_source?: unknown;
  },
): RunExitReason => {
  const reason = input.reason ?? exitReasonOf({ ran: input.ran, decisions: decisionsOf(store, input.chain_id),
    ...(input.expired !== undefined ? { expired: input.expired } : {}) });
  const conversation = isSource(input.execution_source) ? decisionConversationOf(input.execution_source) : undefined;
  keep(store, { chain_id: input.chain_id, kind: 'call', reason,
    ...(conversation !== undefined ? { conversation } : {}) });
  return reason;
};

const isSource = (value: unknown): value is ExecutionSource =>
  value !== null && typeof value === 'object' && typeof (value as { channel?: unknown }).channel === 'string';
