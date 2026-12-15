/** D-410 ruling 23, step 23b — A KNOT JOINS ITS WORKFLOW (spec §20.1, §20.7).
 *
 *  As a run's id is made by what starts it on an event (a rule's trigger, `wire-event-triggers.ts`; a pack's Records
 *  watcher, `wire-records-outbox.ts`), it joins a workflow:
 *  - started by another run's outcome (`run.<recipe>.<dish>.<completed|failed>`): that run's workflow, on its branch,
 *    naming it as the knot whose end started this one. The outcome event names the workflow (`record.workflow_id`,
 *    `record.branch_id`), and so does the store once a second knot joins;
 *  - started by a record's event (`workflowRecordOfEvent`: a work record, a pack's Records row, a vendor's record, a
 *    mail fact's thing), where the workflow's entry is a record (the owner's choice on its group or dish, else the
 *    trigger's own): the record's workflow there, reused for every later event on it, this run a new branch of it;
 *  - anything else: a workflow of its own, whose id is the run's, kept only if a knot joins it later.
 *  A run's outcome names its workflow (`workflowOfRun`), so the knot it starts can join. Nothing here ever breaks the
 *  run it records. */
import {
  WORKFLOW_GIVEN_MAX_CHARS, isEphemeralDishId, isRunExitReason, workflowRecordOfEvent,
  type KnotWorkflowRef, type RunExitReason, type WorkflowEntry, type WorkflowKnot,
} from '@recued/contracts';
import { RUN_OUTCOME_PLATFORM } from '@recued/warehouse-events';

import type { DishGroupStore } from './dish-group-store.js';
import type { DishStore } from './dish-store.js';
import type { WorkflowStore } from './storage/workflow-store.js';

export interface WorkflowKnotDeps {
  readonly workflows?: Pick<WorkflowStore, 'recordWorkflow' | 'occurrenceWorkflow' | 'join' | 'knotOf'>;
  readonly dishes?: Pick<DishStore, 'get' | 'getDefault'>;
  readonly groups?: Pick<DishGroupStore, 'get'>;
}

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const standingDish = (dish_id: string | null | undefined): string | undefined =>
  text(dish_id) && !isEphemeralDishId(dish_id) ? dish_id : undefined;

/** Where a run's workflow lives, and the entry the owner set there (§20.1): its dish's group, else the dish on its own;
 *  a run of no standing dish (a Records watcher's, one by hand), its recipe's main dish's place; a recipe with no
 *  dish, the recipe. */
export const workflowContainerOf = (
  deps: Pick<WorkflowKnotDeps, 'dishes' | 'groups'>,
  input: { readonly dish_id?: string | null; readonly recipe_id: string },
): { readonly key: string; readonly entry?: WorkflowEntry } => {
  const own = standingDish(input.dish_id);
  const dish = (own !== undefined ? deps.dishes?.get(own) : undefined) ?? deps.dishes?.getDefault(input.recipe_id) ?? undefined;
  if (dish?.group_id !== undefined && dish.group_id !== null && dish.group_id !== '') {
    const entry = deps.groups?.get(dish.group_id)?.workflow_entry;
    return { key: `group:${dish.group_id}`, ...(entry !== undefined ? { entry } : {}) };
  }
  if (dish !== undefined) {
    return { key: `dish:${dish.dish_id}`, ...(dish.workflow_entry !== undefined ? { entry: dish.workflow_entry } : {}) };
  }
  return { key: `recipe:${input.recipe_id}` };
};

/** The run whose outcome an event is, as the knot it starts needs it. */
const runOutcomeOf = (event: unknown): {
  readonly run_id: string; readonly recipe_id: string; readonly dish_id?: string; readonly started_at: number;
  readonly ended_at: number; readonly reason: RunExitReason;
  readonly workflow_id?: string; readonly branch_id?: string;
} | undefined => {
  if (event === null || typeof event !== 'object') return undefined;
  const { platform, at, record } = event as { platform?: unknown; at?: unknown; record?: unknown };
  if (platform !== RUN_OUTCOME_PLATFORM || record === null || typeof record !== 'object') return undefined;
  const r = record as Record<string, unknown>;
  if (!text(r.run_id) || !text(r.recipe_id)) return undefined;
  const ended = typeof at === 'number' && Number.isFinite(at) ? at : Date.now();
  const took = typeof r.duration_ms === 'number' && Number.isFinite(r.duration_ms) && r.duration_ms > 0 ? r.duration_ms : 0;
  return {
    run_id: r.run_id, recipe_id: r.recipe_id, started_at: ended - took, ended_at: ended,
    // Its exit as the event says it (step 23a), else as its outcome does, from a server before 23a.
    reason: isRunExitReason(r.reason) ? r.reason : r.outcome === 'completed' ? 'done' : 'failed',
    ...(text(r.dish_id) ? { dish_id: r.dish_id } : {}),
    ...(text(r.workflow_id) ? { workflow_id: r.workflow_id } : {}),
    ...(text(r.branch_id) ? { branch_id: r.branch_id } : {}),
  };
};

/** Join the run whose id was just made to its workflow, from the event that started it (a trigger's
 *  `context.event.payload`, a Records watcher's event). The knot as kept; undefined when the run is a workflow of its
 *  own so far, or nothing could be kept. */
export const joinWorkflow = (
  deps: WorkflowKnotDeps,
  input: {
    readonly run_id: string; readonly recipe_id: string; readonly dish_id?: string | null;
    readonly event: unknown; readonly at?: number;
    /** D-410 ruling 23, step 23d — the event as the run was handed it (`context.event`), kept on a record's branch's
     *  first knot for its replay (§20.5). */
    readonly given?: unknown;
  },
): WorkflowKnot | undefined => {
  const store = deps.workflows;
  if (store === undefined) return undefined;
  try {
    const own = standingDish(input.dish_id);
    const knot = {
      chain_id: input.run_id, recipe_id: input.recipe_id,
      ...(own !== undefined ? { dish_id: own } : {}), ...(input.at !== undefined ? { at: input.at } : {}),
    };
    const starter = runOutcomeOf(input.event);
    if (starter !== undefined) {
      const kept = store.knotOf(starter.run_id);
      const workflow_id = kept?.workflow_id ?? starter.workflow_id ?? starter.run_id;
      const branch_id = kept?.branch_id ?? starter.branch_id ?? starter.run_id;
      if (kept === undefined) {
        // Its first knot ended into a second: the occurrence is kept from here, its first knot with it.
        const starterDish = standingDish(starter.dish_id);
        store.occurrenceWorkflow({ workflow_id, at: starter.started_at,
          container: workflowContainerOf(deps, { dish_id: starterDish ?? null, recipe_id: starter.recipe_id }).key });
        // It ended: its outcome is what started this one.
        store.join({ chain_id: starter.run_id, workflow_id, branch_id, recipe_id: starter.recipe_id,
          ...(starterDish !== undefined ? { dish_id: starterDish } : {}), at: starter.started_at,
          ended_at: starter.ended_at, reason: starter.reason });
      }
      return store.join({ ...knot, workflow_id, branch_id, started_by: starter.run_id });
    }
    const record = workflowRecordOfEvent(input.event);
    if (record === undefined) return undefined;
    const container = workflowContainerOf(deps, input);
    if ((container.entry ?? 'record') !== 'record') return undefined;
    const workflow = store.recordWorkflow({ container: container.key, record,
      ...(input.at !== undefined ? { at: input.at } : {}) });
    return store.join({ ...knot, workflow_id: workflow.workflow_id, branch_id: input.run_id, ...givenOf(input.given) });
  } catch {
    // A workflow never breaks the run it records.
    return undefined;
  }
};

/** D-410 ruling 23, step 23d — what a branch's first knot keeps of its event for a replay: a copy, while small enough. */
const givenOf = (event: unknown): { readonly given?: { readonly event: unknown } } => {
  if (event === undefined) return {};
  try {
    const text = JSON.stringify(event);
    return text !== undefined && text.length <= WORKFLOW_GIVEN_MAX_CHARS ? { given: { event: JSON.parse(text) as unknown } } : {};
  } catch {
    return {};
  }
};

/** The workflow a run's outcome names, so the knot it starts joins it: the one it joined, else its own. */
export const workflowOfRun = (
  workflows: Pick<WorkflowStore, 'knotOf'> | undefined, run_id: string,
): KnotWorkflowRef => {
  try {
    const knot = workflows?.knotOf(run_id);
    if (knot !== undefined) return { workflow_id: knot.workflow_id, branch_id: knot.branch_id };
  } catch {
    // Its own, as a run nothing joined is.
  }
  return { workflow_id: run_id, branch_id: run_id };
};
