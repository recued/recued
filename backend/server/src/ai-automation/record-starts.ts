/** D-410 ruling 17 — the owner's recipes that an AI automation's records can start (§6.1), for its What it does (part
 *  4c's first step), before anything has run.
 *
 *  Read by kind, never by who made a given record: the kinds of record the automation may make (its grid's, worked out
 *  by `aiAutomationRecordKinds`), the owner's rules that are on whose trigger takes an event on one of them, and what
 *  those rules' recipes make in turn, `AI_AUTOMATION_RECORD_START_STEPS` recipes deep. Each recipe is named once, with
 *  whether it acts without asking (its rule's Always allow is on, as the Contracts page lists it) or asks, the recipe it
 *  is reached through, and how many of the records the automation made have started it, from slice 2's ledger (9d).
 *
 *  The walk is pure, so the warning that comes as either side is set up can walk a change before it is made.
 *
 *  Spec: D-410 §6.1, §12 (part 4c), §17.3. */
import {
  AI_AUTOMATION_RECORD_START_STEPS,
  getKernelOp,
  kernelOpForBackingSlug,
  WORK_ENTITY_BUS_ENTITY_TYPE,
  WORK_ENTITY_BUS_PLATFORM,
  WORK_ENTITY_KINDS,
  WORK_RECORD_EVENT_KINDS,
  type AiAutomationRecipeStart,
  type AiAutomationRecordStarts,
  type RecipeDefinition,
  type TriggerPreapprovalView,
  type WorkEntityKind,
} from '@recued/contracts';
import type { PackOpResolution } from '@recued/recipes';
import { eventPath, matchesPattern } from '@recued/warehouse-events';

import type { RecipeStore } from '../recipe-store.js';
import type { RunRecordLedgerStore } from '../storage/run-record-ledger-store.js';
import { recipeStepOps, type TriggerPreapprovalOpDeps } from '../trigger-preapproval-ops.js';

/** One of the owner's rules, as the walk reads it: an event trigger that is on, its dish on, its recipe installed. */
export interface RecordStartRule {
  readonly trigger_id: string;
  readonly recipe_id: string;
  readonly dish_id?: string;
  readonly pattern: string;
}

/** Whether a rule's trigger takes an event on a kind of work record: any event on one would start it. */
export const ruleTakesKind = (pattern: string, kind: WorkEntityKind): boolean => WORK_RECORD_EVENT_KINDS.some((event) =>
  matchesPattern(pattern, eventPath(WORK_ENTITY_BUS_PLATFORM, kind, WORK_ENTITY_BUS_ENTITY_TYPE, event)));

/** The kernel ops that make a work record, beside each kind's `create`: a proposed commitment is made as one. */
const MAKES_BESIDE_CREATE: ReadonlyMap<string, WorkEntityKind> = new Map([['core.work-entity.commitment.propose', 'commitment']]);

/** The kinds of work record a recipe's steps make, from the op each step calls as a pre-approval names it
 *  (`recipeStepOps`: a kernel op by its ingredient's slug): each kind's `create`, and a proposed commitment. */
export const workRecordsMadeBy = (ops: Iterable<string>): WorkEntityKind[] => {
  const made = new Set<WorkEntityKind>();
  for (const op of ops) {
    const id = getKernelOp(op) !== undefined ? op : kernelOpForBackingSlug(op);
    if (id === undefined) continue;
    const beside = MAKES_BESIDE_CREATE.get(id);
    if (beside !== undefined) { made.add(beside); continue; }
    const kind = WORK_ENTITY_KINDS.find((each) => id === `core.work-entity.${each}.create`);
    if (kind !== undefined) made.add(kind);
  }
  return WORK_ENTITY_KINDS.filter((kind) => made.has(kind));
};

/** Where a recipe's steps' ops are read from: the apps' manifests, and the installed packs' catalogs for a step still
 *  written as a pack's `op`. */
export interface RecipeMakesDeps {
  readonly manifestOf: TriggerPreapprovalOpDeps['manifestOf'];
  readonly packs?: () => PackOpResolution;
}

/** What a recipe's own steps make, read from its definition: each step's op as a pre-approval names it
 *  (`recipeStepOps`, which lowers each step as a run lowers it). Part 4c's second step reads a recipe a change would
 *  write with it (slice 2c). */
export const recipeDefinitionMakesOf = (deps: RecipeMakesDeps) => (recipe: RecipeDefinition): WorkEntityKind[] =>
  workRecordsMadeBy(recipeStepOps(recipe, {
    manifestOf: deps.manifestOf, ...(deps.packs !== undefined ? { packs: deps.packs() } : {}),
  }).values());

/** What a recipe's own steps make, as the server holds it installed. A recipe not installed makes nothing. */
export const recipeMakesOf = (deps: RecipeMakesDeps & { readonly recipes: Pick<RecipeStore, 'get'> }) => {
  const makesOf = recipeDefinitionMakesOf(deps);
  return (recipe_id: string): WorkEntityKind[] => {
    const recipe = deps.recipes.get(recipe_id);
    return recipe === null ? [] : makesOf(recipe);
  };
};

/** A rule the walk reached: the kinds that start it, the rule whose recipe makes them (absent: the automation's own
 *  records start it), and how many recipes deep it is. */
export interface ReachedRule {
  readonly rule: RecordStartRule;
  readonly kinds: readonly WorkEntityKind[];
  readonly through?: RecordStartRule;
  readonly step: number;
}

/** The rules the automation's records can start, nearest first, each once: the rules whose trigger takes a kind it
 *  may make, then those whose trigger takes a kind one of those rules' recipes makes, and so on, at most
 *  `AI_AUTOMATION_RECORD_START_STEPS` recipes deep. `deeper`: a rule further along starts too. */
export const walkRecordStarts = (input: {
  readonly kinds: readonly WorkEntityKind[];
  readonly rules: readonly RecordStartRule[];
  readonly makes: (recipe_id: string) => readonly WorkEntityKind[];
}): { readonly reached: readonly ReachedRule[]; readonly deeper: boolean } => {
  const reached: ReachedRule[] = [];
  const seen = new Set<string>();
  let frontier: ReadonlyArray<{ readonly kinds: readonly WorkEntityKind[]; readonly through?: RecordStartRule }> =
    input.kinds.length > 0 ? [{ kinds: input.kinds }] : [];
  for (let step = 1; frontier.length > 0; step += 1) {
    const next: Array<{ readonly kinds: readonly WorkEntityKind[]; readonly through: RecordStartRule }> = [];
    for (const { kinds, through } of frontier) {
      for (const rule of input.rules) {
        if (seen.has(rule.trigger_id)) continue;
        const taken = kinds.filter((kind) => ruleTakesKind(rule.pattern, kind));
        if (taken.length === 0) continue;
        if (step > AI_AUTOMATION_RECORD_START_STEPS) return { reached, deeper: true };
        seen.add(rule.trigger_id);
        reached.push({ rule, kinds: taken, ...(through !== undefined ? { through } : {}), step });
        const made = input.makes(rule.recipe_id);
        if (made.length > 0) next.push({ kinds: made, through: rule });
      }
    }
    frontier = next;
  }
  return { reached, deeper: false };
};

/** Each rule's Always allow while it is on, as the Contracts page lists them: live, on an event trigger. A rule may hold
 *  several, one for each set of writes the owner allowed. */
export const livePreapprovalsByRule = (views: readonly TriggerPreapprovalView[]): Map<string, TriggerPreapprovalView[]> => {
  const live = new Map<string, TriggerPreapprovalView[]>();
  for (const view of views) {
    if (view.state !== 'live' || view.trigger.kind !== 'event_trigger') continue;
    live.set(view.trigger.trigger_id, [...live.get(view.trigger.trigger_id) ?? [], view]);
  }
  return live;
};

export interface RecordStartsDeps {
  /** The owner's rules that are on: each trigger on, its dish on and its recipe installed. */
  readonly rules: () => readonly RecordStartRule[];
  /** The kinds of work record a recipe's own steps make ({@link workRecordsMadeBy}). */
  readonly makes: (recipe_id: string) => readonly WorkEntityKind[];
  /** A rule's recipe as the owner knows it: its dish's name, else its recipe's. */
  readonly nameOf: (rule: RecordStartRule) => string;
  /** Every trigger's pre-approval with its state now, as the Contracts page lists them. */
  readonly preapprovals: () => Promise<readonly TriggerPreapprovalView[]>;
  readonly ledger: Pick<RunRecordLedgerStore, 'startsByMaker'>;
}

/** The owner's recipes an automation's records can start, given the kinds of record it may make. Its own dish's rules
 *  are not among them: they take its mail. */
export const recordStartsOf = async (
  deps: RecordStartsDeps,
  automation_id: string,
  kinds: readonly WorkEntityKind[],
): Promise<AiAutomationRecordStarts> => {
  const rules = deps.rules().filter((rule) => rule.dish_id !== automation_id);
  const { reached, deeper } = walkRecordStarts({ kinds, rules, makes: deps.makes });
  if (reached.length === 0) return { kinds, recipes: [], deeper };
  const live = livePreapprovalsByRule(await deps.preapprovals());
  // 9d — the records it made that started each rule, once each, while they are kept.
  const started = new Map<string, Map<string, WorkEntityKind>>();
  for (const { trigger_id, record } of deps.ledger.startsByMaker(automation_id)) {
    if (record.kind !== 'work') continue;
    const records = started.get(trigger_id) ?? new Map<string, WorkEntityKind>();
    records.set(`${record.entity}:${record.id}`, record.entity);
    started.set(trigger_id, records);
  }
  const recipes = reached.map(({ rule, kinds: taken, through }): AiAutomationRecipeStart => {
    const counts: Partial<Record<WorkEntityKind, number>> = {};
    for (const kind of started.get(rule.trigger_id)?.values() ?? []) counts[kind] = (counts[kind] ?? 0) + 1;
    return {
      trigger_id: rule.trigger_id,
      name: deps.nameOf(rule),
      ...(rule.dish_id !== undefined && rule.dish_id !== '' ? { dish_id: rule.dish_id } : {}),
      kinds: taken,
      ...(through !== undefined ? { through: deps.nameOf(through) } : {}),
      preapprovals: (live.get(rule.trigger_id) ?? []).map((view) => ({ id: view.id, description: view.description })),
      records: counts,
    };
  });
  return { kinds, recipes, deeper };
};
