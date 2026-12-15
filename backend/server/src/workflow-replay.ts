/** D-410 ruling 23, step 23d — REPLAY A BRANCH OF A RECORD'S WORKFLOW (spec §20.5).
 *
 *  A record's workflow keeps each branch with what it was given: its first knot's event, as its run was handed it
 *  (`WorkflowKnot.given`). Replaying a branch ("Use this version") runs its automation again on that event, a new
 *  branch of the same workflow naming the one it replays (`replay_of`); as a newer branch at its step it replaces what
 *  still waits there (`knotJoined`), and whoever approves decides afresh on that version's own content. It re-reads its
 *  inputs as the branch was given them, against the record as it is now: a record gone cannot be replayed. The owner
 *  replays from the workflow's page (step 23e); `execution.workflows.replay` is its call. */
import type { Workflow, WorkflowKnot, WorkflowRecordRef } from '@recued/contracts';

import type { WorkflowStore } from './storage/workflow-store.js';
import type { ExecuteRequest, InternalExecuteOverrides } from './types.js';
import type { WorkflowRecordStanding } from './workflow-records.js';
import type { WorkflowStates } from './workflow-states.js';

export type ReplayRefusal = 'not_found' | 'no_record' | 'nothing_kept' | 'record_gone';

/** Why `branch_id` of `workflow` cannot be replayed, undefined when it can: what the call refuses and the workflow's
 *  page shows (step 23e). `first` is the branch's first knot, whose chain id is the branch's; `standing` reads its
 *  record as it is now, asked last. */
export const replayRefusalOf = (
  workflow: Workflow | undefined, first: WorkflowKnot | undefined, branch_id: string,
  standing: (record: WorkflowRecordRef) => WorkflowRecordStanding | undefined,
): ReplayRefusal | undefined => {
  if (workflow === undefined || first === undefined || first.workflow_id !== workflow.workflow_id
    || first.branch_id !== branch_id) return 'not_found';
  if (workflow.entry !== 'record' || workflow.record === undefined) return 'no_record';
  if (first.given === undefined || first.recipe_id === undefined) return 'nothing_kept';
  if (standing(workflow.record)?.status === 'gone') return 'record_gone';
  return undefined;
};

export interface ReplayDeps {
  readonly workflows: Pick<WorkflowStore, 'get' | 'knotOf' | 'join'>;
  readonly states?: Pick<WorkflowStates, 'knotJoined' | 'recordStanding'>;
  /** Run a recipe as the server does (`handleExecute` over its deps). */
  readonly run: (request: ExecuteRequest, internal: InternalExecuteOverrides) => Promise<unknown>;
}

/** Replay `branch_id` of `workflow_id`: the new run's id once it is made, or why it cannot be replayed. */
export const replayBranch = async (
  deps: ReplayDeps, input: { readonly workflow_id: string; readonly branch_id: string },
): Promise<{ readonly run_id: string } | { readonly refused: ReplayRefusal }> => {
  const workflow = deps.workflows.get(input.workflow_id);
  const first = deps.workflows.knotOf(input.branch_id);
  const refused = replayRefusalOf(workflow, first, input.branch_id, (record) => deps.states?.recordStanding(record));
  if (refused !== undefined || workflow === undefined || first?.recipe_id === undefined || first.given === undefined) {
    return { refused: refused ?? 'not_found' };
  }
  const recipe_id = first.recipe_id;
  const given = first.given;
  let made: string | undefined;
  let madeNow!: (run_id: string) => void;
  const minted = new Promise<string>((resolve) => { madeNow = resolve; });
  const running = deps.run({
    recipe_id,
    ...(first.dish_id !== undefined ? { dish_id: first.dish_id } : {}),
    trigger_source: 'event_trigger',
    execution_source: { channel: 'reactive', actor: 'system', event_kind: 'workflow_replay', source_recipe: recipe_id },
    context: { event: given.event },
  } as ExecuteRequest, {
    onRunMinted: (run_id) => {
      made = run_id;
      try {
        const knot = deps.workflows.join({ chain_id: run_id, workflow_id: workflow.workflow_id, branch_id: run_id, recipe_id,
          ...(first.dish_id !== undefined ? { dish_id: first.dish_id } : {}), given, replay_of: input.branch_id });
        void deps.states?.knotJoined(knot);
      } catch {
        // A workflow never breaks the run it records.
      }
      madeNow(run_id);
    },
  });
  // The run goes on by itself, its own record keeping how it ends; a refusal before its id was made is the answer.
  const ended = running.then(
    () => made ?? Promise.reject(new Error('The replay started no run.')),
    (error: unknown) => (made !== undefined ? made : Promise.reject(error)),
  );
  return { run_id: await Promise.race([minted, ended]) };
};
