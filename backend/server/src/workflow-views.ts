/** D-410 ruling 23, step 23e — WHAT THE WORKFLOW PAGES READ (spec §20.7 need 7).
 *
 *  A workflow's own page: its record and where that stands, its state, and its branches in order, each knot with its
 *  exit, whether it is held (for the owner or a colleague, from its run's anchor) and who let its held actions through
 *  (ruling 22). A branch says whether it can be replayed (§20.5, `replayRefusalOf`); what it was given stays here.
 *
 *  The overview's list: the records' workflows not ended, moving, waiting or stalled, the newest first, each with the
 *  knot that says where it is (the one waiting, else the newest). A workflow with no record is in Done, by its knots
 *  (§20.8); it is never listed here. */
import {
  type DoneChainWorkflow, type Workflow, type WorkflowBranchView, type WorkflowKnot, type WorkflowKnotView,
  type WorkflowSummary, type WorkflowView,
} from '@recued/contracts';

import type { RunDecisionStore } from './storage/run-decision-store.js';
import type { WorkflowStore } from './storage/workflow-store.js';
import type { WorkflowRecordStanding } from './workflow-records.js';
import { replayRefusalOf } from './workflow-replay.js';
import type { WorkflowStates } from './workflow-states.js';

/** The most the overview lists: the newest. */
export const WORKFLOW_LIST_LIMIT = 100;

export interface WorkflowViewDeps {
  readonly workflows: Pick<WorkflowStore, 'get' | 'knotsOf' | 'inState' | 'knotOf'>;
  readonly states?: Pick<WorkflowStates, 'recordStanding'>;
  readonly runDecisions?: Pick<RunDecisionStore, 'forChains'>;
  /** A run's anchor: whether a knot still going is held, and for whom. */
  readonly auditLog?: { get(run_id: string): Promise<{ commit_status?: unknown } | null | undefined> };
  /** The colleague's ask a held run waits on, by its check's name. */
  readonly personWaits?: { waitingFor(run_id: string): { readonly name: string } | undefined };
}

export interface WorkflowViews {
  get(workflow_id: string): Promise<WorkflowView | null>;
  list(): Promise<WorkflowSummary[]>;
  /** One run needs just the id. No record lookup or sibling branches until the owner opens the flow. */
  workflowIdOf?(chain_id: string): string | undefined;
  /** The workflow each chain is a knot of, as Done names it; a chain that is no knot of a kept workflow is absent. */
  chainWorkflows(chain_ids: readonly string[]): Map<string, DoneChainWorkflow>;
}

export const createWorkflowViews = (deps: WorkflowViewDeps): WorkflowViews => {
  const standingOf = (workflow: Workflow): WorkflowRecordStanding | undefined => {
    if (workflow.record === undefined) return undefined;
    try { return deps.states?.recordStanding(workflow.record); } catch { return undefined; }
  };
  const titleOf = (standing: WorkflowRecordStanding | undefined): { readonly title?: string } =>
    standing !== undefined && standing.status !== 'unknown' && standing.title !== undefined ? { title: standing.title } : {};
  /** For whom a knot still going is held: the owner's approval, or a colleague's yes. */
  const heldOf = async (knot: WorkflowKnot): Promise<'owner' | 'colleague' | undefined> => {
    if (knot.ended_at !== undefined) return undefined;
    let status: unknown;
    try { status = (await deps.auditLog?.get(knot.chain_id))?.commit_status; } catch { status = undefined; }
    return status === 'awaiting_approval' ? 'owner' : status === 'awaiting_peer' ? 'colleague' : undefined;
  };
  const shown = (knot: WorkflowKnot, held: 'owner' | 'colleague' | undefined): Omit<WorkflowKnotView, 'decisions'> => {
    const { given: _given, ...rest } = knot;
    let on: string | undefined;
    if (held === 'colleague') {
      try { on = deps.personWaits?.waitingFor(knot.chain_id)?.name; } catch { on = undefined; }
    }
    return { ...rest, ...(held !== undefined ? { held } : {}), ...(on !== undefined && on !== '' ? { waiting_on: on } : {}) };
  };

  return {
    workflowIdOf: chain_id => {
      try { return deps.workflows.knotOf(chain_id)?.workflow_id; } catch { return undefined; }
    },
    get: async (workflow_id) => {
      const workflow = deps.workflows.get(workflow_id);
      if (workflow === undefined) return null;
      const knots = deps.workflows.knotsOf(workflow_id);
      let decided = new Map<string, readonly import('@recued/contracts').RunDecision[]>();
      try { decided = deps.runDecisions?.forChains(knots.map((knot) => knot.chain_id)) ?? decided; } catch { /* none */ }
      const standing = standingOf(workflow);
      // Branches in the order they started, each its knots in theirs.
      const branches = new Map<string, WorkflowKnotView[]>();
      for (const knot of knots) {
        const view: WorkflowKnotView = { ...shown(knot, await heldOf(knot)), decisions: decided.get(knot.chain_id) ?? [] };
        const list = branches.get(knot.branch_id);
        if (list === undefined) branches.set(knot.branch_id, [view]);
        else list.push(view);
      }
      const byChain = new Map(knots.map((knot) => [knot.chain_id, knot]));
      return {
        workflow, ...titleOf(standing),
        branches: [...branches].map(([branch_id, list]): WorkflowBranchView => {
          const first = byChain.get(branch_id);
          return {
            branch_id, ...(first?.replay_of !== undefined ? { replay_of: first.replay_of } : {}),
            replayable: replayRefusalOf(workflow, first, branch_id, () => standing) === undefined,
            knots: list,
          };
        }),
      };
    },
    chainWorkflows: (chain_ids) => {
      const out = new Map<string, DoneChainWorkflow>();
      // Each workflow read once, however many of its knots finished.
      const named = new Map<string, DoneChainWorkflow | null>();
      for (const chain_id of chain_ids) {
        let knot: WorkflowKnot | undefined;
        try { knot = deps.workflows.knotOf(chain_id); } catch { knot = undefined; }
        if (knot === undefined) continue;
        let shownAs = named.get(knot.workflow_id);
        if (shownAs === undefined) {
          const workflow = deps.workflows.get(knot.workflow_id);
          const first = workflow !== undefined ? deps.workflows.knotsOf(workflow.workflow_id)[0] : undefined;
          shownAs = workflow === undefined ? null : {
            workflow_id: workflow.workflow_id, entry: workflow.entry, opened_at: workflow.opened_at,
            ...(workflow.record !== undefined ? { record: workflow.record } : {}), ...titleOf(standingOf(workflow)),
            ...(first?.recipe_id !== undefined ? { first_recipe_id: first.recipe_id } : {}),
          };
          named.set(knot.workflow_id, shownAs);
        }
        if (shownAs !== null) out.set(chain_id, shownAs);
      }
      return out;
    },
    list: async () => {
      const open = (['waiting', 'stalled', 'moving'] as const)
        .flatMap((state) => deps.workflows.inState(state, 500))
        .filter((workflow) => workflow.entry === 'record' && workflow.record !== undefined)
        .sort((a, b) => (b.last_at - a.last_at) || a.workflow_id.localeCompare(b.workflow_id))
        .slice(0, WORKFLOW_LIST_LIMIT);
      const out: WorkflowSummary[] = [];
      for (const workflow of open) {
        const knots = deps.workflows.knotsOf(workflow.workflow_id);
        // Where it is: while it waits, the newest knot held; else its newest.
        let last: Omit<WorkflowKnotView, 'decisions'> | undefined;
        if (workflow.state === 'waiting') {
          for (const knot of [...knots].reverse().filter((k) => k.ended_at === undefined)) {
            const held = await heldOf(knot);
            if (held !== undefined) { last = shown(knot, held); break; }
          }
        }
        const newest = knots[knots.length - 1];
        if (last === undefined && newest !== undefined) last = shown(newest, undefined);
        out.push({ workflow, ...titleOf(standingOf(workflow)), ...(last !== undefined ? { last } : {}) });
      }
      return out;
    },
  };
};
