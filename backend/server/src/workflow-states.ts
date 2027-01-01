/** D-410 ruling 23, step 23c — A WORKFLOW'S STATE, AND WHAT ENDS IT (spec §20.2, §20.8).
 *
 *  A workflow is always moving (a knot of it runs), waiting (one is held, for the owner or a colleague), ended or
 *  stalled. A record's workflow ends when its record reaches a final state of its kind or goes
 *  (`workflow-records.ts`), or the owner closes it; one with no record, when its last knot ended with nothing after
 *  it. Stalled is a record's workflow with nothing moving or waiting, its record still open: it goes to Needs you with
 *  the exit that left it so, at once when that was a refusal, a failure or nobody answering, and once it has been
 *  quiet a day (the owner's setting) when its knots all went through (`stallDueAt`). The owner's Deny stalls it; it
 *  does not end it (§20.8). A record that can never say it is over (`one_off`: an email of a kind without states, as a
 *  colleague's yes) ends its workflow as one with no record does, once its knots all went through.
 *
 *  Checked when a knot ends (`knotEnded`, from a run's end, the owner's Deny and an expired approval), when a record
 *  changes, inside a workflow or outside one (`recordChanged`, from the warehouse bus: the bill became paid), when
 *  the owner closes it, and by an hourly sweep (`sweep`), which also ends a knot that ended unseen (its run's anchor
 *  says so, or it never came back). A knot joining sets its workflow moving (`workflow-store.ts`). Nothing here ever
 *  throws into what it records. */
import {
  WORKFLOW_QUIET_DEFAULT_HOURS, isHeldRunAnchorStatus, stallDueAt, workflowRecordOfEvent,
  type Checkpoint, type RunExitReason, type StalledWorkflow, type Workflow, type WorkflowKnot, type WorkflowRecordRef,
  type WorkflowState,
} from '@recued/contracts';
import { preflightAskHolds } from '@recued/gateway';

import type { WorkflowStore } from './storage/workflow-store.js';
import {
  readWorkflowRecord, standingOfEvent, type WorkflowRecordReaders, type WorkflowRecordStanding,
} from './workflow-records.js';

const HOUR = 3_600_000;
/** A knot still going after this long, its run with no anchor, never came back (a server stopped under it): its run
 *  is over, failed. Runs are bounded in minutes; a held one has its anchor. */
export const KNOT_GONE_AFTER_MS = 24 * HOUR;

export interface WorkflowStatesDeps {
  readonly workflows: WorkflowStore;
  readonly records: WorkflowRecordReaders;
  /** A run's anchor: whether a knot still going is held (`awaiting_approval`, `awaiting_peer`), or ended unseen. */
  readonly auditLog?: { get(run_id: string): Promise<{ commit_status?: unknown } | null | undefined> };
  /** The owner's setting, in hours: how long a workflow whose knots all went through stays quiet before Needs you. */
  readonly quietAfterHours?: () => number;
  readonly now?: () => number;
}

/** D-410 ruling 23, step 23d — the note a withdrawn ask closes with, everywhere it was sent. */
export const KNOT_REPLACED_NOTE = 'Replaced by a newer version.';

/** D-410 ruling 23, step 23d — how a held knot is withdrawn when a newer version replaces it: the owner's ask closed
 *  first (so an answer that got there first wins), then the run, then its checkpoint. Bound once the approvals are
 *  composed (`compose-execution-context.ts`); unbound, nothing is withdrawn. */
export interface KnotReplacementBinding {
  readonly getAsk: (ask_id: string) => Promise<{
    readonly handler_kind: string; readonly handler_payload: Record<string, unknown>;
  } | null | undefined>;
  /** D-410 ruling 23, step 23f — `tell`: the owner is told why wherever it went, in the app and by email too. */
  readonly cancelAsk: (ask_id: string, options: { note: string; tell?: true }) => Promise<'cancelled' | 'not_open'>;
  readonly checkpoints: {
    get(checkpoint_id: string): Promise<Checkpoint | null>;
    delete(checkpoint_id: string): Promise<void>;
  };
  readonly withdrawHeldRun: (checkpoint: Checkpoint, by: { readonly replaced_by: string }) => Promise<'withdrawn' | 'skipped'>;
}

export type WorkflowCloseResult =
  | { readonly closed: Workflow }
  | { readonly refused: 'not_found' | 'not_stalled' };

export interface WorkflowStates {
  /** A knot ended: its exit kept at once, then its workflow checked. */
  knotEnded(chain_id: string, reason: RunExitReason): Promise<void>;
  /** Check a workflow's state and keep it. */
  check(workflow_id: string): Promise<WorkflowState | undefined>;
  /** A record changed, as an event says: each of its workflows ends where the record reached a final state or went. */
  recordChanged(event: unknown): Promise<void>;
  /** The owner's Close, of a stalled workflow only. */
  close(workflow_id: string): WorkflowCloseResult;
  /** The stalled workflows due in Needs you, the longest stalled first. */
  stalled(): StalledWorkflow[];
  /** The quiet a workflow whose knots all went through keeps before Needs you. */
  quietAfterMs(): number;
  /** Recheck workflows not ended, the longest unchecked first. Returns how many. */
  sweep(limit?: number): Promise<number>;
  /** D-410 ruling 23, step 23d — a knot joined a record's workflow: each knot of an older version's branch held at the
   *  same automation, or further along from it on that branch (the owner, 2026-12-06), is withdrawn, replaced (§20.4);
   *  one acting on an approval already given is not. The knots it replaced. */
  knotJoined(knot: WorkflowKnot): Promise<string[]>;
  /** D-410 ruling 23, step 23d — what a run's branch replaced at the run's own step, for its ask: when the earliest it
   *  replaced started. */
  replacedBy(run_id: string): Promise<{ readonly at: number } | undefined>;
  bindReplacement(binding: KnotReplacementBinding): void;
  /** D-410 ruling 23, step 23d — where a record stands now, as its kind's store says (a replay refuses one gone). */
  recordStanding(record: WorkflowRecordRef): WorkflowRecordStanding;
}

/** D-410 ruling 23, step 23d — a knot of the same automation as `knot`: its dish, else, with no dish, its recipe. */
const sameAutomation = (knot: WorkflowKnot) => (other: WorkflowKnot): boolean => (knot.dish_id !== undefined
  ? other.dish_id === knot.dish_id : other.dish_id === undefined && other.recipe_id === knot.recipe_id);

/** D-410 ruling 23 — each branch's place in the order the branches started: its first knot's, as the store lists a
 *  workflow's knots (by time, then as they joined), so two started in the same millisecond still have an order. */
const branchOrder = (knots: readonly WorkflowKnot[]): Map<string, number> => {
  const order = new Map<string, number>();
  knots.forEach((knot, index) => { if (!order.has(knot.branch_id)) order.set(knot.branch_id, index); });
  return order;
};

/** How many knots' replacements are kept for their own asks to wait on. */
const REPLACING_KEPT = 500;

export const createWorkflowStates = (deps: WorkflowStatesDeps): WorkflowStates => {
  const store = deps.workflows;
  const now = deps.now ?? Date.now;
  let replacement: KnotReplacementBinding | undefined;
  /** Each joined knot's replacement while it runs, so its own ask can wait for it: the newest few hundred, as a run
   *  asks within minutes of its knot joining. */
  const replacing = new Map<string, Promise<string[]>>();

  const replaceEarlier = async (knot: WorkflowKnot): Promise<string[]> => {
    const binding = replacement;
    if (binding === undefined || store.get(knot.workflow_id)?.entry !== 'record') return [];
    const same = sameAutomation(knot);
    const knots = store.knotsOf(knot.workflow_id);
    const order = branchOrder(knots);
    const mine = order.get(knot.branch_id);
    if (mine === undefined) return [];
    const byChain = new Map(knots.map((other) => [other.chain_id, other] as const));
    // At the step this knot starts again, or further along from it (the owner, 2026-12-06): the held knot itself, or
    // one whose start goes back, knot by knot on its branch, to a knot of this one's automation. A branch that never
    // came through this step (a note starting Bookkeeping) is left alone.
    const atOrAfterThisStep = (other: WorkflowKnot): boolean => {
      const seen = new Set<string>();
      for (let step: WorkflowKnot | undefined = other; step !== undefined && !seen.has(step.chain_id);
        step = step.started_by === undefined ? undefined : byChain.get(step.started_by)) {
        seen.add(step.chain_id);
        if (same(step)) return true;
      }
      return false;
    };
    // An older version's branch only: one that started before this knot's branch did, whatever the time this knot
    // joined (an older version arriving late at a step never withdraws a newer one).
    const earlier = knots.filter((other) => other.branch_id !== knot.branch_id && other.ended_at === undefined
      && other.replaced_by === undefined && (order.get(other.branch_id) ?? Number.POSITIVE_INFINITY) < mine
      && atOrAfterThisStep(other));
    const replaced: string[] = [];
    for (const held of earlier) {
      try {
        const anchor = await deps.auditLog?.get(held.chain_id) as { commit_status?: unknown; checkpoint_id?: unknown; ask_id?: unknown }
          | null | undefined;
        // Acting on an approval already given, or ended: that branch goes on (§20.4).
        if (!isHeldRunAnchorStatus(anchor?.commit_status) || typeof anchor?.checkpoint_id !== 'string') continue;
        if (anchor.commit_status === 'awaiting_approval' && typeof anchor.ask_id === 'string') {
          const ask = await binding.getAsk(anchor.ask_id);
          // An ask that holds several runs (a batch) is never withdrawn for one.
          if (ask !== null && ask !== undefined && preflightAskHolds(ask).length > 1) continue;
          if (await binding.cancelAsk(anchor.ask_id, { note: KNOT_REPLACED_NOTE, tell: true }) !== 'cancelled') continue;
        }
        const checkpoint = await binding.checkpoints.get(anchor.checkpoint_id);
        if (checkpoint === null) continue;
        if (await binding.withdrawHeldRun(checkpoint, { replaced_by: knot.chain_id }) !== 'withdrawn') continue;
        await binding.checkpoints.delete(anchor.checkpoint_id);
        store.setReplacedBy(held.chain_id, knot.chain_id);
        replaced.push(held.chain_id);
      } catch {
        // One that cannot be withdrawn stays waiting; the newer one still asks.
      }
    }
    return replaced;
  };
  const quietAfterMs = (): number => {
    let hours: unknown;
    try { hours = deps.quietAfterHours?.(); } catch { hours = undefined; }
    return typeof hours === 'number' && Number.isFinite(hours) && hours >= 0 ? hours * HOUR : WORKFLOW_QUIET_DEFAULT_HOURS * HOUR;
  };

  /** A knot still going: held, going, or ended unseen (whose end is kept here). */
  const liveState = async (knot: WorkflowKnot, at: number): Promise<'held' | 'going' | 'ended'> => {
    let anchor: { commit_status?: unknown } | null | undefined;
    try { anchor = await deps.auditLog?.get(knot.chain_id); } catch { anchor = undefined; }
    const status = anchor?.commit_status;
    if (isHeldRunAnchorStatus(status)) return 'held';
    if (typeof status === 'string') {
      store.endKnot(knot.chain_id, { reason: status === 'succeeded' ? 'done' : 'failed', at });
      return 'ended';
    }
    if (at - knot.at > KNOT_GONE_AFTER_MS) {
      store.endKnot(knot.chain_id, { reason: 'failed', at });
      return 'ended';
    }
    return 'going';
  };

  /** The knot whose exit left the workflow with nothing moving or waiting: on the branch that ended last, the last
   *  refusal, failure or approval nobody answered, else its last knot. */
  const stallOf = (knots: readonly WorkflowKnot[]) => {
    const ended = knots.filter((knot) => knot.ended_at !== undefined)
      .sort((a, b) => (a.ended_at! - b.ended_at!) || (a.at - b.at));
    const last = ended[ended.length - 1];
    if (last === undefined) return undefined;
    const onBranch = ended.filter((knot) => knot.branch_id === last.branch_id);
    const decider = [...onBranch].reverse().find((knot) => knot.reason !== undefined && knot.reason !== 'done') ?? last;
    return {
      at: last.ended_at!, reason: decider.reason ?? 'done', chain_id: decider.chain_id,
      ...(decider.recipe_id !== undefined ? { recipe_id: decider.recipe_id } : {}),
      ...(decider.dish_id !== undefined ? { dish_id: decider.dish_id } : {}),
    };
  };

  const check = async (workflow_id: string): Promise<WorkflowState | undefined> => {
    try {
      const workflow = store.get(workflow_id);
      if (workflow === undefined) return undefined;
      const at = now();
      // Ended by its record or the owner: so until its record's next event opens it as a new branch (the store's join).
      if (workflow.state === 'ended' && workflow.end !== undefined && workflow.end.by !== 'knots') return 'ended';
      let oneOff = false;
      if (workflow.record !== undefined) {
        const standing = readWorkflowRecord(deps.records, workflow.record);
        oneOff = standing.status === 'open' && standing.one_off === true;
        if (standing.status === 'final' || standing.status === 'gone') {
          store.setState(workflow_id, { state: 'ended', at,
            end: { at, by: 'record', state: standing.status === 'gone' ? 'deleted' : standing.state } });
          return 'ended';
        }
      }
      let held = false;
      let going = false;
      for (const knot of store.knotsOf(workflow_id).filter((k) => k.ended_at === undefined)) {
        const live = await liveState(knot, at);
        held ||= live === 'held';
        going ||= live === 'going';
      }
      if (held || going) {
        const state = held ? 'waiting' : 'moving';
        store.setState(workflow_id, { state, at });
        return state;
      }
      // Nothing moving or waiting.
      const stall = workflow.record === undefined ? undefined : stallOf(store.knotsOf(workflow_id));
      if (workflow.record === undefined || (oneOff && stall?.reason === 'done')) {
        store.setState(workflow_id, { state: 'ended', at, end: { at, by: 'knots' } });
        return 'ended';
      }
      store.setState(workflow_id, { state: 'stalled', at, ...(stall !== undefined ? { stall } : {}) });
      return 'stalled';
    } catch {
      return undefined;
    }
  };

  return {
    knotEnded: async (chain_id, reason) => {
      replacing.delete(chain_id);
      try {
        // Kept before the first wait, so the knot its end starts finds it ended.
        const knot = store.endKnot(chain_id, { reason, at: now() });
        if (knot !== undefined) await check(knot.workflow_id);
      } catch {
        // A workflow never breaks the run it records.
      }
    },
    check,
    recordChanged: async (event) => {
      try {
        const ref = workflowRecordOfEvent(event);
        if (ref === undefined) return;
        const open = store.forRecord(ref).filter((workflow) => workflow.state !== 'ended');
        if (open.length === 0) return;
        const standing = standingOfEvent(event) ?? readWorkflowRecord(deps.records, ref);
        if (standing.status !== 'final' && standing.status !== 'gone') return;
        const at = now();
        for (const workflow of open) {
          store.setState(workflow.workflow_id, { state: 'ended', at,
            end: { at, by: 'record', state: standing.status === 'gone' ? 'deleted' : standing.state } });
        }
      } catch {
        // An outside change missed here is the sweep's to find.
      }
    },
    close: (workflow_id) => {
      const workflow = store.get(workflow_id);
      if (workflow === undefined) return { refused: 'not_found' };
      if (workflow.state !== 'stalled') return { refused: 'not_stalled' };
      const at = now();
      return { closed: store.setState(workflow_id, { state: 'ended', at, end: { at, by: 'owner' } })! };
    },
    stalled: () => {
      const quiet = quietAfterMs();
      const at = now();
      return store.inState('stalled').flatMap((workflow): StalledWorkflow[] => {
        if (workflow.record === undefined || workflow.stall === undefined) return [];
        if (stallDueAt(workflow.stall, quiet) > at) return [];
        const standing = readWorkflowRecord(deps.records, workflow.record);
        const title = standing.status !== 'unknown' ? standing.title : undefined;
        return [{ workflow_id: workflow.workflow_id, record: workflow.record, stall: workflow.stall,
          ...(title !== undefined ? { title } : {}) }];
      });
    },
    quietAfterMs,
    knotJoined: (knot) => {
      const running = replaceEarlier(knot).catch(() => []);
      replacing.set(knot.chain_id, running);
      for (const chain_id of replacing.keys()) {
        if (replacing.size <= REPLACING_KEPT) break;
        replacing.delete(chain_id);
      }
      return running;
    },
    replacedBy: async (run_id) => {
      try {
        const knot = store.knotOf(run_id);
        if (knot === undefined) return undefined;
        // What its branch replaced at its step: there, by this run, or further along, by a knot before it on the branch
        // (the newer version came in earlier in the workflow), once those replacements are done.
        const branch = store.knotsOf(knot.workflow_id).filter((other) => other.branch_id === knot.branch_id)
          .map((other) => other.chain_id);
        await Promise.all([run_id, ...branch].map((chain_id) => replacing.get(chain_id)));
        const mine = new Set(branch);
        const same = sameAutomation(knot);
        const replaced = store.knotsOf(knot.workflow_id).filter((other) => other.replaced_by !== undefined
          && mine.has(other.replaced_by) && same(other));
        return replaced.length === 0 ? undefined : { at: Math.min(...replaced.map((other) => other.at)) };
      } catch {
        return undefined;
      }
    },
    bindReplacement: (binding) => { replacement = binding; },
    recordStanding: (record) => readWorkflowRecord(deps.records, record),
    sweep: async (limit = 200) => {
      const batch = store.unended(limit);
      for (const workflow of batch) await check(workflow.workflow_id);
      return batch.length;
    },
  };
};
