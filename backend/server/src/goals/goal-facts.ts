/** D-419 §5.5, §5.11 — what a goal's automations are at now, read from where the server keeps it: whether each is on,
 *  why its runs fail, the workflows it left stuck and the steps that wait for the owner. ⛔ Never from run history, and
 *  never from what was announced: a stuck workflow and a switched-off automation are never announced.
 *
 *  The stores come as narrow reads, bound in `serve/compose-goals.ts`. */

import {
  AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, AI_AUTOMATION_PLAYBOOKS, aiAutomationOf, coversWholeRecipe, goalAutomationKey, goalWakeOf, isEphemeralDishId,
  sameTrigger, stallReasonWords, startsOnItsOwn, type AiAutomationPlaybookId, type Checkpoint, type Dish, type DishAiAutomation, type ExecutionSource,
  type GoalAutomationChoice, type GoalAutomationLink, type GoalAutomationRef, type GoalUses, type PromptSchedule, type PromptScheduleRunOutcome,
  type RecipeDefinition, type RunDecision, type RunExit, type TriggerPreapprovalChoiceWrite, type TriggerPreapprovalTrigger,
  type TriggerPreapprovalView, type WorkflowStall,
} from '@recued/contracts';
import { isPreflightApprovalKind, preflightAskHolds } from '@recued/gateway';
import type { PendingAsk } from '@recued/notification';

import { presentAutomationFailure } from '../automation-failure.js';
import { automationNameOf } from '../automation-failure-reporter.js';
import { promptRanToItsEnd } from '../prompt-schedule-outcome.js';
import type { GoalAutomationFacts, GoalWait, GoalWaitOutcome } from './goal-look.js';
import { goalTargetsOf } from './goal-targets.js';

/** One thing that starts a dish on its own: a trigger, a schedule or its recipe's timer. */
export interface GoalAutomationStart {
  readonly trigger: TriggerPreapprovalTrigger;
  /** As its owner has it, with a reviewed run (D-261) or not. */
  readonly on: boolean;
  /** Why its last run failed, when it did. */
  readonly failed?: string;
}

export interface GoalFactsDeps {
  readonly dishes: { readonly list: () => readonly Dish[]; readonly get: (dish_id: string) => Dish | null };
  readonly recipeOf: (recipe_id: string) => RecipeDefinition | null;
  /** What starts each dish, read once for all of them; a one-off that already ran is not one of them. */
  readonly startsNow: () => (dish_id: string) => readonly GoalAutomationStart[];
  readonly prompts?: () => { readonly list: () => Promise<PromptSchedule[]>; readonly get: (schedule_id: string) => Promise<PromptSchedule> } | undefined;
  /** The workflows with nothing moving or waiting while their record is open, as Needs you lists them. */
  readonly stalled?: () => readonly { readonly workflow_id: string; readonly container: string; readonly title?: string; readonly stall: WorkflowStall }[];
  readonly asks?: { readonly listOpen: () => Promise<readonly PendingAsk[]>; readonly get: (ask_id: string) => Promise<PendingAsk | null> };
  readonly checkpointOf?: (checkpoint_id: string) => Promise<Checkpoint | null>;
  readonly runOf?: (run_id: string) => Promise<{ readonly dish_id?: string; readonly execution_source?: ExecutionSource } | null>;
  /** An AI automation's cases. */
  readonly cases?: {
    readonly get: (case_id: string) => { readonly dish_id: string; readonly playbook: AiAutomationPlaybookId; readonly name?: string } | null;
    readonly count: (dish_id: string, playbook?: AiAutomationPlaybookId) => { readonly open: number; readonly last_at?: number };
    readonly kinds: (dish_id: string) => readonly AiAutomationPlaybookId[];
  };
  readonly decisions?: {
    readonly exitsFor: (chain_ids: readonly string[]) => Map<string, RunExit>;
    readonly forChains: (chain_ids: readonly string[]) => Map<string, RunDecision[]>;
  };
  /** What the owner let automations do without asking, each with whether it still counts. */
  readonly preapprovals?: () => Promise<readonly GoalPreapproval[]>;
  /** What one of a dish's starts may change, as the automation's own page lists it. */
  readonly stepsOf?: (trigger: TriggerPreapprovalTrigger) => Promise<readonly GoalStartSteps[]>;
  /** What a recipe works with, read once for all of them: what a goal its automation is in starts out being let use. */
  readonly usesOf?: () => (recipe: RecipeDefinition | null) => GoalUses | undefined;
}
type GoalPreapproval = Pick<TriggerPreapprovalView, 'id' | 'trigger' | 'recipe_id' | 'state'>;
/** What one start of an automation may change, a recipe at a time, with what its owner let it do without asking. */
type GoalStartSteps = { readonly writes: readonly Pick<TriggerPreapprovalChoiceWrite, 'op' | 'label' | 'offerable'>[];
  readonly preapprovals: readonly Pick<TriggerPreapprovalView, 'state' | 'writes' | 'max_per_run'>[] };

/** One of a goal's automations now, with what only its page and its number need. */
export interface GoalAutomationNow extends GoalAutomationFacts {
  readonly cases?: { readonly open: number; readonly last_at?: number };
  /** When work of its that counts last ended, where that is not a run's end the goal's store noted. */
  readonly moved_at?: number;
}
export interface GoalWaitNow extends GoalWait {
  /** Whose step it is ({@link goalAutomationKey}, or {@link goalOwnKey}), and the kind of case it is in. */
  readonly automation: string;
  readonly playbook?: AiAutomationPlaybookId;
}
/** What was read once for every goal: the approvals that wait and the workflows that are stuck. */
export interface GoalFactsNow {
  readonly of: (link: GoalAutomationLink) => Promise<GoalAutomationNow>;
  /** What the goal itself asked and still waits for (slice 3). */
  readonly own: (goal_id: string) => readonly GoalWaitNow[];
}
/** The steps a goal's own turns asked for, beside its automations'. No automation has such a key. */
const OWN = 'goal:';
export const goalOwnKey = (goal_id: string): string => `${OWN}${goal_id}`;
export const goalOfOwnKey = (key: string): string | undefined => (key.startsWith(OWN) ? key.slice(OWN.length) : undefined);

const REASON_MAX = 200;
const plainReason = (raw: string): string => {
  const text = presentAutomationFailure(raw).userMessage.replace(/\s+/gu, ' ').trim();
  return text.length <= REASON_MAX ? text : `${text.slice(0, REASON_MAX - 1).trimEnd()}…`;
};
const failedText = (why: string): string => (why === '' ? 'Its last run failed.' : `Its last run failed: ${why}`);

/** Why a scheduled prompt's last run did not do its work, when it did not. An answer of the owner's is no failure, and nor is
 *  a run that gave its answer after a call of its had failed. */
const promptFailed = (outcome: PromptScheduleRunOutcome | null | undefined): string | undefined => {
  if (outcome === null || outcome === undefined || promptRanToItsEnd(outcome)) return undefined;
  if (outcome.status !== 'failed' && outcome.status !== 'interrupted' && outcome.status !== 'needs_attention') return undefined;
  switch (outcome.reason) {
    case 'tool_failed': return 'Something it tried reported an error.';
    case 'outcome_unknown': return 'Its run was cut short, so check what was done.';
    case 'approval_declined': case 'approval_expired': case 'action_held': case 'awaiting_execution': return undefined;
    default: return 'Its run could not finish.';
  }
};

/** The kinds of case an AI automation takes on by its settings, and those it has already had, in one order. */
const caseKinds = (settings: DishAiAutomation, had: readonly AiAutomationPlaybookId[]): AiAutomationPlaybookId[] => {
  const kinds = new Set<string>(had);
  if (settings.discord_channel_id !== undefined) kinds.add('comment');
  else kinds.add(settings.paid_documents !== undefined ? 'order' : settings.store_orders !== undefined ? 'store_order' : settings.playbook ?? 'support');
  if (settings.follows_up === true) kinds.add('outreach');
  if (settings.reminds_invoices !== undefined) kinds.add('getting_paid');
  if (settings.handles_errands === true) kinds.add('errand');
  if (settings.tenant_requests !== undefined) for (const kind of ['tenant_request', 'rent']) kinds.add(kind);
  if (settings.hiring !== undefined) kinds.add('hiring');
  return AI_AUTOMATION_PLAYBOOKS.filter((kind) => kinds.has(kind));
};

const DOES_MAX = 160;
/** A text up to so many characters, never cut in a word. */
export const goalCutText = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s+\S*$/u, '')}…`);
/** What an automation is for, in its recipe's own words: its description without the line every shipped one opens with
 *  ("Use “Chase invoices” in Recued."), or as much of it as `max` holds. */
export const goalRecipeWords = (recipe: RecipeDefinition | null, max = DOES_MAX): string | undefined => {
  const text = (recipe?.metadata?.description ?? '').replace(/^Use “[^”]*” in Recued\.\s*/u, '').replace(/\s+/gu, ' ').trim();
  return text === '' ? undefined : goalCutText(text, max);
};

/** What an approval would do, as its title says it, without the word that asks. */
const askText = (ask: PendingAsk, name?: string): string => {
  const title = (ask.message.title ?? '').replace(/^(?:Approve|Release or hold): /u, '').trim();
  const what = title !== '' ? title : ask.message.text.replace(/\s+/gu, ' ').trim().slice(0, 160);
  return name === undefined || name === '' || what.includes(name) ? what : `${what}: ${name}`;
};

/** An approval's id for the goal: the run it holds, which stays when the approval is raised again, else its own. */
const ASK = 'ask:';

export const createGoalFacts = (deps: GoalFactsDeps) => {
  const nameOf = (dish: Dish): string => automationNameOf(() => ({ recipe: deps.recipeOf(dish.recipe_id), dish })) ?? 'An automation';

  /** Whose step an approval is: an AI automation's case first, since a run inside one is that automation's. */
  const waitOf = async (ask: PendingAsk): Promise<GoalWaitNow | undefined> => {
    // A reminder's own ask, and the notice of a call that goes unless it is stopped: neither waits for a yes.
    if (ask.delivery_group_id !== undefined || ask.handler_kind === AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND) return undefined;
    const base = { ask_id: ask.ask_id, since: ask.created_at };
    const inCase = (case_id: string, id: string): GoalWaitNow | undefined => {
      const held = deps.cases?.get(case_id) ?? null;
      return held === null ? undefined
        : { ...base, id, text: askText(ask, held.name), automation: goalAutomationKey({ kind: 'dish', dish_id: held.dish_id }), playbook: held.playbook };
    };
    const { case_id } = ask.handler_payload;
    if (typeof case_id === 'string') return inCase(case_id, `${ASK}${ask.ask_id}`);
    if (!isPreflightApprovalKind(ask.handler_kind)) return undefined;
    const [hold] = preflightAskHolds(ask);
    if (hold === undefined) return undefined;
    const checkpoint = hold.checkpoint_id === undefined ? null : await deps.checkpointOf?.(hold.checkpoint_id) ?? null;
    const run_id = hold.run_id ?? checkpoint?.run_id;
    if (run_id === undefined) return undefined;
    const reaches = { targets: goalTargetsOf([ask.message.title, ask.message.text, ask.body, checkpoint?.raw_op?.op_args,
      checkpoint?.preflight_context?.held_details, checkpoint?.preflight_context?.foreach_cover?.items]) };
    const own = goalWakeOf(checkpoint?.raw_op?.execution_source);
    if (own !== undefined) return { ...base, ...reaches, id: run_id, text: askText(ask), automation: goalOwnKey(own.goal_id) };
    const run = checkpoint?.raw_op !== undefined ? null : await deps.runOf?.(run_id) ?? null;
    const source = checkpoint?.raw_op?.execution_source ?? run?.execution_source;
    const automation = aiAutomationOf(source)?.case_id;
    if (automation !== undefined) {
      const wait = inCase(automation, run_id);
      return wait === undefined ? undefined : { ...wait, ...reaches };
    }
    const wait = { ...base, ...reaches, id: run_id, text: askText(ask) };
    if (run?.dish_id !== undefined && !isEphemeralDishId(run.dish_id)) {
      return { ...wait, automation: goalAutomationKey({ kind: 'dish', dish_id: run.dish_id }) };
    }
    const prompt = source?.channel === 'schedule' ? source.prompt_schedule?.schedule_id : undefined;
    return prompt === undefined ? undefined : { ...wait, automation: goalAutomationKey({ kind: 'prompt', schedule_id: prompt }) };
  };

  /** Every approval that waits, by whose step it is. One that cannot be read is left out: it still waits in Approvals. */
  const waits = async (): Promise<Map<string, GoalWaitNow[]>> => {
    const by = new Map<string, GoalWaitNow[]>();
    for (const ask of await deps.asks?.listOpen() ?? []) {
      const wait = await waitOf(ask).catch(() => undefined);
      if (wait !== undefined) by.set(wait.automation, [...by.get(wait.automation) ?? [], wait]);
    }
    return by;
  };

  const promptNow = async (schedule_id: string): Promise<Pick<GoalAutomationNow, 'name' | 'on' | 'failing' | 'stopped' | 'moved_at'>> => {
    const prompt = await deps.prompts?.()?.get(schedule_id).catch(() => undefined);
    if (prompt === undefined) return { on: false };
    // A one-off that ran is done, not switched off.
    const on = prompt.enabled || (prompt.mode === 'one_shot' && prompt.last_run_at !== null);
    const failed = promptFailed(prompt.last_outcome) ?? (prompt.scheduling_issue ? 'Its next run could not be put in line.' : undefined);
    return { name: prompt.title, on, ...(failed !== undefined ? (on ? { failing: failed } : { stopped: failed }) : {}),
      ...(prompt.last_run_at !== null ? { moved_at: prompt.last_run_at } : {}) };
  };

  const dishNow = (dish: Dish, startsOf: ReturnType<GoalFactsDeps['startsNow']>): Pick<GoalAutomationNow, 'name' | 'on' | 'failing' | 'stopped'> => {
    const name = nameOf(dish);
    const settings = dish.ai_automation;
    if (dish.enabled && settings?.switched_over === true && settings.paused === true) {
      return { name, on: false, ...(settings.paused_why !== undefined ? { stopped: 'Recued paused it: a payout it made was not what had been checked.' } : {}) };
    }
    const starts = startsOf(dish.dish_id);
    const on = dish.enabled && (starts.length === 0 || starts.some((start) => start.on));
    const failed = starts.find((start) => start.failed !== undefined && start.on === on)?.failed ?? starts.find((start) => start.failed !== undefined)?.failed;
    // Off by the owner's switch is theirs, whatever failed before it.
    if (failed === undefined || !dish.enabled) return { name, on };
    return on ? { name, on, failing: plainReason(failed) } : { name, on, stopped: failedText(plainReason(failed)) };
  };

  return {
    /** What the owner can put in a goal: each automation they have, those that are on first. */
    choices: async (): Promise<GoalAutomationChoice[]> => {
      const startsOf = deps.startsNow();
      const usesOf = deps.usesOf?.();
      const dishes = deps.dishes.list().map((dish): GoalAutomationChoice => {
        const uses = usesOf?.(deps.recipeOf(dish.recipe_id));
        return {
          ref: { kind: 'dish', dish_id: dish.dish_id }, name: nameOf(dish), on: dishNow(dish, startsOf).on, ...(uses !== undefined ? { uses } : {}),
          ...(dish.ai_automation?.switched_over === true ? { cases: caseKinds(dish.ai_automation, deps.cases?.kinds(dish.dish_id) ?? []) } : {}),
        };
      });
      const prompts = (await deps.prompts?.()?.list().catch(() => []) ?? []).map((prompt): GoalAutomationChoice => ({
        ref: { kind: 'prompt', schedule_id: prompt.schedule_id }, name: prompt.title, on: prompt.enabled,
      }));
      return [...dishes, ...prompts].sort((a, b) => Number(b.on) - Number(a.on) || a.name.localeCompare(b.name));
    },
    /** Whether a recipe is an automation of the owner's: one that runs by itself now, one that would once it is switched on,
     *  or none. Read once for all of them. ⛔ Never from whether their Chat may call it: that is a switch of its own, and it
     *  is off for nearly every recipe that starts by itself. */
    runsByItself: (): ((recipe_id: string) => 'on' | 'off' | undefined) => {
      const startsOf = deps.startsNow();
      const dishes = deps.dishes.list().filter((dish) => startsOf(dish.dish_id).length > 0);
      return (recipe_id) => {
        const own = dishes.filter((dish) => dish.recipe_id === recipe_id);
        if (own.some((dish) => dishNow(dish, startsOf).on)) return 'on';
        const recipe = deps.recipeOf(recipe_id);
        return own.length > 0 || (recipe !== null && startsOnItsOwn(recipe)) ? 'off' : undefined;
      };
    },
    /** What one of the owner's automations is for and whether anything starts it on its own, for whoever has to tell
     *  which of them serve a goal (slice 2). Read once for all of them. */
    describe: (): ((ref: GoalAutomationRef) => { readonly does?: string; readonly starts: boolean }) => {
      const startsOf = deps.startsNow();
      return (ref) => {
        // A scheduled prompt is named by its owner, and its schedule starts it.
        if (ref.kind === 'prompt') return { starts: true };
        const dish = deps.dishes.get(ref.dish_id);
        const does = dish === null ? undefined : goalRecipeWords(deps.recipeOf(dish.recipe_id));
        return { ...(does !== undefined ? { does } : {}), starts: startsOf(ref.dish_id).length > 0 };
      };
    },
    /** What an automation asks its owner before it does it (§5.11): each step that changes something and that they did not
     *  allow, by its own words, or where its steps are not known before it runs, what it asks. Nothing when it asks for
     *  nothing. */
    asksFirst: async (ref: GoalAutomationRef): Promise<string[]> => {
      if (ref.kind === 'prompt') return ['before it changes anything, except what you let it do without asking'];
      if (deps.dishes.get(ref.dish_id)?.ai_automation?.switched_over === true) return ['what you chose on its own page'];
      const starts = deps.startsNow()(ref.dish_id);
      const steps = (await Promise.all(starts.map((start) => deps.stepsOf?.(start.trigger).catch(() => []) ?? []))).flat();
      return [...new Set(steps.flatMap(({ writes, preapprovals }) => {
        const allowed = preapprovals.filter((row) => row.state === 'live');
        return writes.filter(({ op, offerable }) => !offerable || !allowed.some((row) => coversWholeRecipe(row) || row.writes.includes(op)))
          .map(({ label }) => label);
      }))];
    },
    now: async (): Promise<GoalFactsNow> => {
      const waiting = await waits();
      const preapprovals = await deps.preapprovals?.().catch(() => undefined);
      /** Those of one automation, by what starts it. One a change ended is news only while its recipe is there to ask. */
      const allowedBy = (starts: readonly TriggerPreapprovalTrigger[]): Pick<GoalAutomationNow, 'allowed'> => {
        if (preapprovals === undefined) return {};
        const own = preapprovals.filter((row) => starts.some((start) => sameTrigger(start, row.trigger)));
        const live = own.filter((row) => row.state === 'live');
        const changed = own.filter((row) => row.state === 'outdated' && (row.trigger.kind === 'prompt_schedule' || deps.recipeOf(row.recipe_id) !== null)
          && !live.some((other) => other.recipe_id === row.recipe_id && sameTrigger(other.trigger, row.trigger)));
        return { allowed: [...live.map(({ id }) => ({ id })), ...changed.map(({ id }) => ({ id, changed: true as const }))] };
      };
      const stalled = deps.stalled?.() ?? [];
      const startsOf = deps.startsNow();
      return {
        own: (goal_id) => waiting.get(goalOwnKey(goal_id)) ?? [],
        of: async (link) => {
          const key = goalAutomationKey(link.ref);
          const playbook = link.counts.kind === 'cases' ? link.counts.playbook : undefined;
          const own = (waiting.get(key) ?? []).filter((wait) => playbook === undefined || wait.playbook === playbook)
            .sort((a, b) => a.since - b.since);
          if (link.ref.kind === 'prompt') {
            const { schedule_id } = link.ref;
            return { key, stuck: [], waiting: own, ...allowedBy([{ kind: 'prompt_schedule', schedule_id }]), ...await promptNow(schedule_id) };
          }
          const dish = deps.dishes.get(link.ref.dish_id);
          if (dish === null) return { key, on: false, stuck: [], waiting: own };
          const cases = dish.ai_automation?.switched_over === true ? deps.cases?.count(dish.dish_id, playbook) : undefined;
          // A workflow of a dish in a group lives in its group; what left it stuck names the dish it was.
          const stuck = playbook !== undefined ? [] : stalled.filter((one) => one.container === key
            || (dish.group_id !== undefined && one.container === `group:${dish.group_id}` && (one.stall.dish_id ?? dish.dish_id) === dish.dish_id))
            .map((one) => {
              const recipe = (one.stall.recipe_id !== undefined ? deps.recipeOf(one.stall.recipe_id)?.metadata?.name : undefined) ?? 'its last step';
              const reason = stallReasonWords(one.stall.reason, recipe);
              return { id: one.workflow_id, text: one.title === undefined ? reason : `${one.title}: ${reason}`,
                ...(one.stall.reason === 'failed' ? { failed: true as const } : {}) };
            });
          return { key, stuck, waiting: own, ...allowedBy(startsOf(dish.dish_id).map((start) => start.trigger)), ...dishNow(dish, startsOf),
            ...(cases !== undefined ? { cases, ...(cases.last_at !== undefined ? { moved_at: cases.last_at } : {}) } : {}) };
        },
      };
    },
    /** What became of steps that wait no more, from what is kept of each: the owner's answer to the run it held, how that
     *  run ended, and the approval's own row for the owner's note. */
    outcomes: async (gone: readonly { readonly id: string; readonly ask_id: string }[]): Promise<Record<string, GoalWaitOutcome>> => {
      const runs = gone.map((one) => one.id).filter((id) => !id.startsWith(ASK));
      const exits = runs.length === 0 ? undefined : deps.decisions?.exitsFor(runs);
      const chains = runs.length === 0 ? undefined : deps.decisions?.forChains(runs);
      const out: Record<string, GoalWaitOutcome> = {};
      for (const { id, ask_id } of gone) {
        const ask = await deps.asks?.get(ask_id).catch(() => null) ?? null;
        const note = ask?.answer?.note?.replace(/\s+/gu, ' ').trim().slice(0, REASON_MAX);
        const said = note === undefined || note === '' ? {} : { note };
        const answer = ask?.answer?.option;
        const verdict = chains?.get(id)?.filter((one) => one.by === 'owner' && one.verdict !== 'asked_owner').at(-1)?.verdict;
        const end = exits?.get(id); const exit = end?.reason;
        if (verdict === 'refused' || exit === 'refused_by_owner') out[id] = { outcome: 'no', ...said };
        else if (verdict === 'let_through' || (exit === 'done' && !id.startsWith(ASK))) {
          out[id] = { outcome: 'yes', ...(end === undefined ? {} : { ended: exit === 'done' ? 'done' : 'failed', ended_at: end.at }), ...(ask?.answer !== undefined ? { at: ask.answer.answered_at } : {}), ...said };
        }
        else if (exit === 'nobody_answered') out[id] = { outcome: 'expired' };
        else if (exit === 'replaced') out[id] = { outcome: 'replaced' };
        else if (answer === 'yes' || answer === 'approve') out[id] = { outcome: 'yes', at: ask!.answer!.answered_at, ...said };
        else if (answer === 'no' || answer === 'deny') out[id] = { outcome: 'no', ...said };
        else if (answer !== undefined) {
          // Neither a yes nor a no: "Keep it", "Not yet".
          out[id] = { outcome: 'answered', answer: ask!.options.find((option) => option.id === answer)?.label ?? answer, ...said };
        }
        else out[id] = { outcome: 'unknown' };
      }
      return out;
    },
    /** The step an approval holds and whose it is, so the approval can say which goals it serves. */
    stepOf: async (ask: PendingAsk): Promise<GoalWaitNow | undefined> => waitOf(ask).catch(() => undefined),
  };
};
export type GoalFacts = ReturnType<typeof createGoalFacts>;
