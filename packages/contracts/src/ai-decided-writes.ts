/** D-409 — the writes an AI decides, in a run the owner starts by hand.
 *
 *  The owner (2026-11-28): *"we are gating two things: AI and outside actions"*. A run the owner starts from
 *  the app takes the `admin` ceiling (`resolveTrustCeiling`, D-209 §1.4), where a `write` relaxes: the owner
 *  pressed Run on the recipe. An AI step inside it decides what the writes after it carry, and the owner did not
 *  press Run on that. So such a write takes the AI's ceiling, `read`, as in the owner's chats, when:
 *
 *  - it reaches someone other than the owner (`reach: 'others'`, which an op that declares nothing is), and the
 *    AI's output reaches any of its arguments: who it goes to, or what it says; or
 *  - it stays with the owner (`reach: 'owner'`), and the AI's output picks WHICH record or person it acts on (an
 *    identifying argument). The AI's words filling something only the owner sees stay free (D-348 ruling 3,
 *    *"creating inside Recued stays free"*; the owner's watcher: *"AI-draft … we are lifting it with this D"*).
 *
 *  Read from the recipe before the run: the gates ask by step id at dispatch (`evaluatePreflightAdmission`'s
 *  `ai_decided`, the catalog gateway's `ai_decided_write_steps`). Fail closed: a reference the walk cannot place
 *  carries, and an op it cannot name reaches others.
 *
 *  ⚠ Not followed: a condition (`skip_when`, `fail_on`, `stop_when`) decides whether a step runs, not who it
 *  reaches or what it says, so a reference there carries nothing; and an AI's output stored by one step and read
 *  back by a later one through `shared.*` is not traced.
 *
 *  Spec: D-409 §2. */

import type { ExecutionSource } from './commits.js';
import { AUTO_RUN_TICK_EVENT_KIND, executionSourceHasContract } from './commits.js';
import { fileSettingsOf } from './file-start.js';
import { goalWakeOf } from './goal-source.js';
import { MAIL_FACT_EVENT_PLATFORM } from './mail-facts.js';
import type { RecordsEventPointer } from './records.js';
import { namesAllOf, namesLoopEntry, refsIn } from './resolve.js';
import type { RiskTier } from './ingredient.js';
import type { TrustCeiling } from './ingredient-catalog.js';
import {
  CONTRACT_LESS_TRUST_CEILING, CONTRACTED_DEFAULT_TRUST_CEILING, OWNER_CHAT_TRUST_CEILING, resolveTrustCeiling,
} from './op-risk-admission.js';

/** Whom an op's effect reaches: only the owner (Recued's own records, the owner's own mailbox), or someone else
 *  (a send, a post, an outside system, another person's calendar). An op that declares nothing reaches others. */
export type OpReach = 'owner' | 'others';

/** A run the owner starts by hand: contract-free, neither the server's own (`system`) nor an outsider's
 *  (`anonymous`), so `resolveTrustCeiling` gives it the owner's `admin` (D-209 §1.4). The owner's chats take the AI's
 *  ceiling already and automation a lower one, so only this run's AI-decided writes change. */
export const ownerRunByHand = (source: ExecutionSource): boolean =>
  source.actor !== 'system' && source.actor !== 'anonymous' && !executionSourceHasContract(source)
  && resolveTrustCeiling(source) === CONTRACT_LESS_TRUST_CEILING;

/** The ceiling an AI-decided write takes: the AI's, as in the owner's chats (D-177 §N.15.6). */
export const AI_DECIDED_WRITE_CEILING: TrustCeiling = OWNER_CHAT_TRUST_CEILING;

const CEILING_RANK: Readonly<Record<TrustCeiling, number>> = { none: -1, read: 0, write: 1, admin: 2 };

/** The lower of two ceilings: lowering never raises a caller already below it. */
export const lowerTrustCeiling = (a: TrustCeiling, b: TrustCeiling): TrustCeiling =>
  CEILING_RANK[a] <= CEILING_RANK[b] ? a : b;

/** The higher of two ceilings. */
export const raiseTrustCeiling = (a: TrustCeiling, b: TrustCeiling): TrustCeiling =>
  CEILING_RANK[a] >= CEILING_RANK[b] ? a : b;

/** The arguments that say which record or person an action is on: the grounding check's identifying names
 *  (`IDENTIFIER_FIELDS`, `backend/server/src/tool-argument-grounding.ts`), plus `key` and `path`, which pick a
 *  stored record or a file, and an order's two names. */
export const IDENTIFYING_ARGUMENT =
  /^(email|address|to|cc|bcc|from|sender|recipient|reply_to|.*_id|id|entity_id|contact_id|deal_id|slug|handle|username|phone|key|path|order_key|order_handle)$/i;

/** A step's fields that decide whether it runs, not what it does. */
const CONDITION_FIELDS: ReadonlySet<string> = new Set(['skip_when', 'fail_on', 'stop_when']);
const STEP_REF = /\bstep\.([A-Za-z0-9_-]+)/g;

type Step = Readonly<Record<string, unknown>>;
interface StepsOf {
  readonly variables?: unknown;
  readonly trigger_steps?: readonly unknown[];
  readonly prefetch_steps?: readonly unknown[];
  readonly steps?: readonly unknown[];
}

/** Each step, and each field a `defaults` step names as a step of its own: the engine publishes each field as
 *  `step.<field>` (`step-runner.ts`), so a later step refers to it by that name. The field's step holds only its
 *  definition (`defaults_field`). ⛔ Without it, an AI's text passed through a `defaults` field reached a send unseen
 *  (D-409 slice 4 found it): the send referred to a name that was no step's. */
const stepsOf = (recipe: StepsOf): Step[] =>
  [...(recipe.trigger_steps ?? []), ...(recipe.prefetch_steps ?? []), ...(recipe.steps ?? [])]
    .filter((step): step is Step => step !== null && typeof step === 'object'
      && typeof (step as Step).id === 'string')
    .flatMap((step) => {
      const fields = step.transform === 'defaults' ? step.fields : undefined;
      if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) return [step];
      return [step, ...Object.entries(fields as Record<string, unknown>)
        .filter(([name]) => name !== step.id)
        .map(([name, definition]): Step => ({ id: name, defaults_field: definition }))];
    });

const stringsIn = (value: unknown, out: string[] = []): string[] => {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsIn(item, out);
  else if (value !== null && typeof value === 'object') for (const item of Object.values(value)) stringsIn(item, out);
  return out;
};

/** Whether a text's reference has no step's name, so that it may be any of them: `{{step}}`, which is all of them at once,
 *  or `step.{{…}}`. */
const namesAnyStep = (text: string): boolean => /\bstep\.\s*\{\{/.test(text) || namesAllOf(text, 'step');

/** Whether a text refers to one of these steps, by its name or among any. */
const refersToOneOf = (text: string, steps: ReadonlySet<string>): boolean =>
  steps.size > 0 && ([...text.matchAll(STEP_REF)].some((match) => steps.has(match[1]!)) || namesAnyStep(text));

/** D-348 A10, widened by D-416 — what else the walk reads as an AI step's output. `event`: the run is one an event
 *  started (`eventStartedRun`), and this is its topic (`eventOfRun`) or, read before any run, its trigger's pattern.
 *  What the event carries that Recued did not set (`eventWordsRefIn`) carries too: a step that refers to it carries
 *  it, and a write whose record it picks asks. */
export interface CarryOptions {
  readonly event?: string;
}

/** Whether one string of a step refers to a step in `carrying`, or, in a run an event started, to a value its event
 *  carries that someone else wrote. */
const textCarries = (text: string, carrying: ReadonlySet<string>, options: CarryOptions | undefined): boolean =>
  refersToOneOf(text, carrying) || (options?.event !== undefined && eventWordsRefIn(text, options.event));

/** The steps whose output carries an AI's: the AI steps, and every step whose definition, conditions aside,
 *  refers to one that does, however far down (through transforms, loops and other steps). D-348 A10, D-416: in a run
 *  an event started (`options.event`), also every step that refers to a value its event carries that someone else
 *  wrote. */
export const aiCarryingSteps = (recipe: StepsOf, aiSteps: ReadonlySet<string>, options?: CarryOptions): Set<string> => {
  const steps = stepsOf(recipe);
  const carrying = new Set(aiSteps);
  for (let changed = true; changed;) {
    changed = false;
    for (const step of steps) {
      const id = step.id as string;
      if (carrying.has(id)) continue;
      const refers = Object.entries(step).some(([key, value]) => key !== 'id' && !CONDITION_FIELDS.has(key)
        && stringsIn(value).some((text) => textCarries(text, carrying, options)));
      if (refers) {
        carrying.add(id);
        changed = true;
      }
    }
  }
  return carrying;
};

/** Where an AI's output reaches into one step's action: anywhere (`any`), and whether it picks the record or
 *  person the action is on (`identifying`). */
export interface AiReach {
  readonly any: boolean;
  readonly identifying: boolean;
}

/** Where an AI's output reaches into `step`'s action, given the steps that carry one. Its arguments (`input` for
 *  an ingredient step, `args` for an op step) are read leaf by leaf; an argument object that is itself an AI's
 *  output, or a carrying reference anywhere else in the step (its connection, its target), counts as picking
 *  where it goes (fail closed). D-348 A10, D-416: `options.event` reads the event's words as carrying too. */
export const aiReachOfStep = (step: Step, carrying: ReadonlySet<string>, options?: CarryOptions): AiReach => {
  const carries = (value: unknown): boolean => stringsIn(value).some((text) => textCarries(text, carrying, options));
  const loopCarries = typeof step.foreach === 'string' && carries(step.foreach);
  let any = false;
  let identifying = false;
  const visit = (value: unknown, leaf: string): void => {
    if (typeof value === 'string') {
      if (carries(value) || (loopCarries && namesLoopEntry(value))) {
        any = true;
        if (IDENTIFYING_ARGUMENT.test(leaf)) identifying = true;
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, leaf);
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) visit(item, key);
    }
  };
  for (const [key, value] of Object.entries(step)) {
    if (key === 'id' || key === 'foreach' || CONDITION_FIELDS.has(key)) continue;
    if (key === 'args' || key === 'input') {
      if (typeof value === 'string') {
        if (carries(value) || (loopCarries && namesLoopEntry(value))) {
          any = true;
          identifying = true;
        }
      } else {
        visit(value, key);
      }
      continue;
    }
    if (carries(value)) {
      any = true;
      identifying = true;
    }
  }
  return { any, identifying };
};

/** What a step's action is, for the rule: its risk and whom it reaches. Undefined for a step that dispatches
 *  nothing (a transform, a guard). */
export interface StepWrite {
  readonly risk: RiskTier;
  readonly reach: OpReach;
}

/** Whether the rule makes this write the AI's (D-409 §2). A read never is. */
export const isAiDecidedWrite = (write: StepWrite, reach: AiReach): boolean =>
  write.risk !== 'read' && (write.reach === 'others' ? reach.any : reach.identifying);

/** The ids of the steps whose write an AI decides, in a run the owner starts by hand. `aiSteps` are the AI steps
 *  (`recipeAiSteps`: a step of kind `ai` or `chat`, a `core.ai.*` op, a step whose target the run decides, a step
 *  that cannot be resolved); a write that is itself one of them is the AI's outright. */
export const aiDecidedWriteSteps = (
  recipe: StepsOf,
  aiSteps: ReadonlySet<string>,
  writeOf: (step: Step) => StepWrite | undefined,
): Set<string> => {
  const carrying = aiCarryingSteps(recipe, aiSteps);
  const decided = new Set<string>();
  for (const step of stepsOf(recipe)) {
    const write = writeOf(step);
    if (write === undefined) continue;
    const id = step.id as string;
    const reach = aiSteps.has(id) ? { any: true, identifying: true } : aiReachOfStep(step, carrying);
    if (isAiDecidedWrite(write, reach)) decided.add(id);
  }
  return decided;
};

// ── D-409 ruling 8 — the same split for the owner's automation ─────────────────────────────────────
// The owner (2026-11-28): "yes, same split for automations". The owner's automation runs at the `read` ceiling, so
// every write asked there, the AI's draft in a mail watcher included. Now a write only the owner sees, which no AI
// step picks the record of, runs without asking there; a write that reaches others, or one an AI picks the record
// of, still asks.

/** The owner's own automation: a schedule, an auto-run, an event trigger, run by the server for the owner,
 *  contract-free, at the `read` ceiling. Not housekeeping (the server's own, at `admin`), not a door (an outsider's,
 *  `anonymous`), and not a scheduled prompt or a goal's own turn (D-419): each is an AI turn, whose writes are the
 *  AI's. */
export const ownerAutomation = (source: ExecutionSource): boolean =>
  source.actor === 'system' && !executionSourceHasContract(source) && goalWakeOf(source) === undefined
  && (source as { readonly prompt_schedule?: unknown }).prompt_schedule === undefined
  && resolveTrustCeiling(source) === CONTRACTED_DEFAULT_TRUST_CEILING;

/** The ceiling a write only the owner sees takes in the owner's automation, when no AI step picks which record it
 *  acts on: a `write` relaxes there; `admin` and `destructive` still ask. */
export const OWNER_ONLY_WRITE_CEILING: TrustCeiling = 'write';

/** The ceiling one step's dispatch takes: the AI's for a write an AI decided in the owner's own run, `write` for a
 *  write only the owner sees in the owner's automation, else the caller's own (`base`). The raise is honored only
 *  for the owner's automation, whoever asks for it. */
export const stepTrustCeiling = (
  source: ExecutionSource,
  base: TrustCeiling,
  step: { readonly ai_decided?: boolean; readonly owner_only?: boolean },
): TrustCeiling => step.ai_decided === true ? lowerTrustCeiling(base, AI_DECIDED_WRITE_CEILING)
  : step.owner_only === true && ownerAutomation(source) ? raiseTrustCeiling(base, OWNER_ONLY_WRITE_CEILING) : base;

/** The steps whose write only the owner sees and whose record no AI step picks (D-348 ruling 3, *"creating inside
 *  Recued stays free"*): in the owner's automation they run without asking. D-348 A10, D-416: in a run an event
 *  started (`options.event`), nor a value its event carries that someone else wrote, nor what a step read from what
 *  arrived (`eventReadSteps`). */
export const ownerOnlyWriteSteps = (
  recipe: StepsOf,
  aiSteps: ReadonlySet<string>,
  writeOf: (step: Step) => StepWrite | undefined,
  options?: CarryOptions,
): Set<string> => {
  // D-416 §4 — what a step read from what arrived carries as an AI step's output does.
  const seeds = options?.event !== undefined ? new Set([...aiSteps, ...eventReadSteps(recipe, writeOf, options.event)]) : aiSteps;
  const carrying = aiCarryingSteps(recipe, seeds, options);
  const free = new Set<string>();
  for (const step of stepsOf(recipe)) {
    const write = writeOf(step);
    if (write === undefined || write.risk !== 'write' || write.reach !== 'owner') continue;
    const id = step.id as string;
    if (aiSteps.has(id)) continue;
    if (!aiReachOfStep(step, carrying, options).identifying) free.add(id);
  }
  return free;
};

// ── D-348 A10 — the email does not pick the record ─────────────────────────────────────────────────
// The owner (2026-12-20): "I thought once the fact triggers the recipe, it becomes the recipe's territory?", and to
// the recommendation, "go ahead". The recipe decides what a run does, the email not which record. In a run a mail
// fact starts, its event carries the email's words (the thing's values, `identity_keys`, `fact.data`), written by
// its sender or read from it by D-315's AI pass, so they carry as an AI step's output does (`CarryOptions`).

/** What a mail fact's event holds that Recued set and the sender cannot, as paths under `context.event`: its ids,
 *  the email the fact was read from (`fact.email`), its type, template and passes. Any other path carries the
 *  email's words, a path the walk cannot place included (`identity_keys[0]`). */
export const MAIL_FACT_RECUED_EVENT_PATHS: readonly string[] = [
  'payload.record._id', 'payload.record._collection', 'payload.record.thing_id', 'payload.record.type',
  'payload.record.template', 'payload.record.passes', 'payload.record.fact.fact_id', 'payload.record.fact.email',
  'payload.record.fact.template_id', 'payload.record.fact.passes',
];

const EVENT_REF = /\bcontext\.event((?:\.[A-Za-z0-9_$-]+)*)/g;

/** Whether a mail fact's event can start a run of this event pattern or topic: a mail fact's topic is
 *  `data.mail_fact.<type>.thing.<change>`, and a pattern as wide (`data.**`, `**`) matches one too. */
export const eventPatternMayBeMailFact = (pattern: string): boolean => {
  const [first, second] = pattern.split('.');
  if (first === '**') return true;
  if (first !== 'data' && first !== '*') return false;
  return second === MAIL_FACT_EVENT_PLATFORM || second === '*' || second === '**';
};

/** A run a mail fact started: the server's reactive run, fired by a mail fact's event, by the topic the host stamps
 *  on its source (`event_kind`), never by anything the event carried. */
export const mailFactStartedRun = (source: ExecutionSource | undefined): boolean =>
  source !== undefined && source.channel === 'reactive' && source.actor === 'system'
  && eventPatternMayBeMailFact(source.event_kind);

// ── D-416 — a value someone else wrote does not pick the record, whatever event starts the run ─────────────
// The owner (2026-12-20), of A10's rule for every event: "go all as recommended"; (2026-12-21), of building it as one
// rule that names what Recued sets, not the events that carry: "go ahead"; and of a step's read of what arrived
// counting too (§4): "with your recommendation". Spec: D-416.

/** A workflow replay (`workflow-replay.ts`, D-410 ruling 23): it hands the branch its original event, whose topic the
 *  run's context keeps. */
export const WORKFLOW_REPLAY_EVENT_KIND = 'workflow_replay' as const;

/** A records watcher's run (`composition/bin/wire-records-outbox.ts`): the Records outbox hands a change of a row in
 *  one of the owner's packs to each recipe watching it (`record.*`, `record.created`, `.updated`, `.deleted`). */
export const RECORDS_OUTBOX_EVENT_KIND = 'records.outbox' as const;

/** What a Records change is (`RecordsEventPointer.type`), and the patterns a watcher names it by: the reconciler
 *  makes no trigger of these, the Records outbox delivers them (`isRecordsDurablePointer`, `records/subscribers.ts`). */
const RECORDS_POINTER_TYPES: ReadonlySet<string> = new Set<RecordsEventPointer['type']>([
  'record.created', 'record.updated', 'record.deleted',
]);
const RECORDS_POINTER_PATTERNS: ReadonlySet<string> = new Set(['record.*', ...RECORDS_POINTER_TYPES]);

/** Whether a replay was handed a records watcher's event (`RECORDS_WATCHER_RECUED_EVENT_PATHS`): it keeps no topic. */
const isRecordsWatcherEvent = (event: unknown): boolean => {
  if (event === null || typeof event !== 'object') return false;
  const { type, event_id, pack_ref } = event as { readonly type?: unknown; readonly event_id?: unknown; readonly pack_ref?: unknown };
  return typeof type === 'string' && RECORDS_POINTER_TYPES.has(type) && typeof event_id === 'string'
    && typeof pack_ref === 'string';
};

/** A run an event started (§2): the server's reactive run, whatever the event, but an auto-run's tick. Fail closed: a
 *  kind of event added later counts the day it lands. Read off the host's source, never off what the event carried.
 *  It replaces `mailFactStartedRun` wherever A10 read it. */
export const eventStartedRun = (source: ExecutionSource | undefined): boolean =>
  source !== undefined && source.channel === 'reactive' && source.actor === 'system'
  && source.event_kind !== AUTO_RUN_TICK_EVENT_KIND;

/** What started a run an event started, for the walk (`CarryOptions.event`): its topic, which a trigger's run stamps
 *  as its `event_kind`, and a workflow replay keeps in its context as its branch was handed it: a records watcher's
 *  event, which has none, as the watcher's run. Undefined for any other run. ⚠ A replay whose context holds neither
 *  is read by its own kind, whose family is none: only the envelope is Recued's there (fail closed). */
export const eventOfRun = (source: ExecutionSource | undefined, context?: unknown): string | undefined => {
  if (source === undefined || source.channel !== 'reactive' || !eventStartedRun(source)) return undefined;
  if (source.event_kind === WORKFLOW_REPLAY_EVENT_KIND) {
    const event = (context as { readonly event?: { readonly topic?: unknown } } | null | undefined)?.event;
    const topic = event?.topic;
    if (Array.isArray(topic) && topic.length > 0 && topic.every((part) => typeof part === 'string' && part !== '')) {
      return topic.join('.');
    }
    if (isRecordsWatcherEvent(event)) return RECORDS_OUTBOX_EVENT_KIND;
  }
  return source.event_kind;
};

/** §3 — the envelope Recued sets on every event it hands a run (`triggerEventContext`, `triggers/event-context.ts`):
 *  which event, which trigger, and which record it is about. A write to that record itself (the email that arrived,
 *  the file received, the deal that changed) is what the trigger is for, and stays free. */
export const EVENT_ENVELOPE_PATHS: readonly string[] = [
  'topic', 'kind', 'trigger_id', 'payload.record_id', 'payload.at', 'payload.platform', 'payload.slug',
  'payload.entity_type', 'payload.changed_fields',
];

/** §3 — what Recued writes into a run outcome's record (`run-outcome-events.ts`). Its `error` and `reason` are
 *  message text, and carry. */
export const RUN_OUTCOME_RECUED_EVENT_PATHS: readonly string[] = [
  'payload.record.recipe_id', 'payload.record.dish_id', 'payload.record.run_id', 'payload.record.outcome',
  'payload.record.duration_ms', 'payload.record.origin_trigger_id', 'payload.record.workflow_id',
  'payload.record.branch_id', 'payload.record.starting_email',
];

/** §3 — what Recued writes into an AI automation case milestone's record (`compose-ai-automation.ts`). */
export const CASE_MILESTONE_RECUED_EVENT_PATHS: readonly string[] = [
  'payload.record.trigger_id', 'payload.record.case_id', 'payload.record.milestone',
];

/** §3 — the event the Records outbox hands a records watcher (`wire-records-outbox.ts`), all of it Recued's: which
 *  change (`type`, `event_id`, `revision`, `changed_fields`), of which row (`id`) of which kind (`kind`) in which pack
 *  (`pack_ref`, `pack_version`), and why (`cause`, a closed list). The row's own fields are not in it: a step reads
 *  them, and what it reads carries (§4). */
export const RECORDS_WATCHER_RECUED_EVENT_PATHS: readonly string[] = [
  'type', 'event_id', 'pack_ref', 'pack_version', 'kind', 'id', 'revision', 'changed_fields', 'cause',
];

/** The family of an event's topic, or of a trigger's pattern (`eventPath`, `@recued/warehouse-events`): a run's
 *  outcome (`run.<recipe>.<dish>.<outcome>`), a case milestone (`case.<dish>.<milestone>.<kind>`), a records
 *  watcher's change (its run's kind, or the patterns it watches by), else a collection's (`data.<platform>.…`) by its
 *  platform. A pattern that leaves the family open (`data.*`, `**`) has none (`other`). */
type EventFamily = 'mail_fact' | 'mail' | 'calendar' | 'file' | 'run' | 'case' | 'records' | 'record' | 'other';
const OPEN_SEGMENT: ReadonlySet<string> = new Set(['', '*', '**']);
const eventFamilyOf = (event: string): EventFamily => {
  if (event === RECORDS_OUTBOX_EVENT_KIND || RECORDS_POINTER_PATTERNS.has(event)) return 'records';
  const [first = '', second = ''] = event.split('.');
  if (first === 'run') return 'run';
  if (first === 'case') return 'case';
  if (first === 'data') {
    if (OPEN_SEGMENT.has(second)) return 'other';
    if (second === MAIL_FACT_EVENT_PLATFORM) return 'mail_fact';
    if (second === 'mail') return 'mail';
    if (second === 'calendar') return 'calendar';
    if (second === 'file') return 'file';
    return 'record';
  }
  return first === 'record' || first === 'deal' || first === 'contact' ? 'record' : 'other';
};

/** §3 — what Recued set on an event, as paths under `context.event`: the envelope, and what it writes into a mail
 *  fact's, a run outcome's or a case milestone's record, or a records watcher's whole event. Every other path carries
 *  what someone else wrote. */
export const eventRecuedPathsOf = (event: string): readonly string[] => {
  const family = eventFamilyOf(event);
  return [
    ...EVENT_ENVELOPE_PATHS,
    ...(family === 'mail_fact' ? MAIL_FACT_RECUED_EVENT_PATHS
      : family === 'run' ? RUN_OUTCOME_RECUED_EVENT_PATHS
        : family === 'case' ? CASE_MILESTONE_RECUED_EVENT_PATHS
          : family === 'records' ? RECORDS_WATCHER_RECUED_EVENT_PATHS : []),
  ];
};

/** Whether `text` refers to a value the event carries that someone else wrote: any `context.event` path but what
 *  Recued set on `event` (`eventRecuedPathsOf`), a path the walk cannot place included (`payload.record`,
 *  `identity_keys[0]`). ⛔ Not a CRM record's `target_id` or `connection_name`, although routing sets them: the
 *  record's own fields are spread over them, so a property of that name someone filled in wins. */
export const eventWordsRefIn = (text: string, event: string): boolean => {
  const own = eventRecuedPathsOf(event);
  for (const match of text.matchAll(EVENT_REF)) {
    const path = (match[1] ?? '').slice(1);
    if (!own.some((recued) => path === recued || path.startsWith(`${recued}.`))) return true;
  }
  return namesAllOf(text, 'context');
};

/** D-427 §3.5 — the settings that may hold the file whose arrival started the run (`EventTrigger.fills`): each file
 *  setting of a run a file's event may have started. The walk is not told which one the start fills in, so all count. */
const arrivedFileSettings = (recipe: StepsOf, event: string | undefined): ReadonlySet<string> =>
  new Set(event !== undefined && ['file', 'other'].includes(eventFamilyOf(event)) ? fileSettingsOf(recipe).map(({ key }) => key) : []);

/** Whether a text refers to the event at all, any path of it, or to a setting that may hold what arrived (`files`). */
const namesEvent = (text: string, files: ReadonlySet<string>): boolean => /\bcontext\.event\b/.test(text) || namesAllOf(text, 'context')
  || (files.size > 0 && (/\bconfig\.\s*\{\{/.test(text)
    || refsIn(text).some(({ ns, path }) => ns === 'config' && (path === '' || files.has(path.split('.')[0]!)))));

/** §4 — the steps that take in what arrived, in a run an event started: an action (`writeOf` names one) that refers
 *  to the event, any path of it, Recued's own included, directly or through steps that do. The email, invite or file
 *  it returns is someone else's words, so its output carries as an AI step's does. A read, and a write too: a
 *  conversion returns the file's text (`docling`'s is a `write`). A transform is no action: of the envelope it
 *  returns Recued's own values, and it carries what it refers to (`aiCarryingSteps`). ⚠ Fail closed: the walk cannot
 *  tell a field of what it read that is the record's own id from one its sender wrote, nor a read of the recipe's own
 *  state keyed by the mailbox from a read of the email, nor a write's receipt from a conversion's text; all carry,
 *  and a recipe that needs the record's id takes the envelope's. Conditions stay out (`CONDITION_FIELDS`): a check
 *  that the sender is who they claim is theirs to fake. */
export const eventReadSteps = (
  recipe: StepsOf,
  writeOf: (step: Step) => StepWrite | undefined,
  event?: string,
): Set<string> => {
  const steps = stepsOf(recipe);
  const files = arrivedFileSettings(recipe, event);
  const touching = new Set<string>();
  for (let changed = true; changed;) {
    changed = false;
    for (const step of steps) {
      const id = step.id as string;
      if (touching.has(id)) continue;
      const refers = Object.entries(step).some(([key, value]) => key !== 'id' && !CONDITION_FIELDS.has(key)
        && stringsIn(value).some((text) => namesEvent(text, files) || refersToOneOf(text, touching)));
      if (refers) {
        touching.add(id);
        changed = true;
      }
    }
  }
  return new Set(steps
    .filter((step) => touching.has(step.id as string) && writeOf(step) !== undefined)
    .map((step) => step.id as string));
};

/** The arguments of one step's action that pick its record, file or person, and that the words of what started the
 *  run reach, in a run `event` started (A10; D-416, what a step read from what arrived included): the top-level keys
 *  of its `args` or `input` with such a leaf, `all` when its whole argument object is the event's. For the ask's card,
 *  which shows their values. */
export const eventPickedArgsOfStep = (
  recipe: StepsOf,
  stepId: string,
  event: string,
  writeOf: (step: Step) => StepWrite | undefined,
): { readonly keys: readonly string[]; readonly all: boolean } => {
  const step = stepsOf(recipe).find((candidate) => candidate.id === stepId);
  if (step === undefined) return { keys: [], all: false };
  const options: CarryOptions = { event };
  const carrying = aiCarryingSteps(recipe, eventReadSteps(recipe, writeOf, event), options);
  const carries = (text: string): boolean => textCarries(text, carrying, options);
  const loopCarries = typeof step.foreach === 'string' && carries(step.foreach);
  const reaches = (text: string): boolean => carries(text) || (loopCarries && namesLoopEntry(text));
  const picks = (value: unknown, leaf: string): boolean => {
    if (typeof value === 'string') return IDENTIFYING_ARGUMENT.test(leaf) && reaches(value);
    if (Array.isArray(value)) return value.some((item) => picks(item, leaf));
    if (value !== null && typeof value === 'object') return Object.entries(value).some(([key, item]) => picks(item, key));
    return false;
  };
  const keys: string[] = [];
  let all = false;
  for (const where of ['args', 'input'] as const) {
    const value = step[where];
    if (typeof value === 'string') {
      if (reaches(value)) all = true;
      continue;
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (picks(item, key) && !keys.includes(key)) keys.push(key);
    }
  }
  return { keys, all };
};

/** A held checkpoint's `preflight_context.email_picked_args`, read defensively: stored JSON, display only. */
export const readEmailPickedArgs = (context: unknown): readonly string[] => {
  const value = context !== null && typeof context === 'object'
    ? (context as { readonly email_picked_args?: unknown }).email_picked_args
    : undefined;
  return Array.isArray(value)
    ? value.filter((key): key is string => typeof key === 'string' && key.length > 0)
    : [];
};

/** D-416 §6 — what started a run, as its ask names it when its words picked the record. */
export type EventPickedBy = 'email' | 'calendar_event' | 'file' | 'record' | 'run' | 'event';

/** The ask's words for a write only the owner sees whose record what started its run picks (A10, D-416), beside
 *  D-341 ruling 8's for an AI's ("Its AI decides what it writes."). */
export const EVENT_PICKED_NOTES: Readonly<Record<EventPickedBy, string>> = {
  email: 'The email that started it picks which one it changes.',
  calendar_event: 'The calendar event that started it picks which one it changes.',
  file: 'The file that started it picks which one it changes.',
  record: 'The record that started it picks which one it changes.',
  run: 'The run that started it picks which one it changes.',
  event: 'What started it picks which one it changes.',
};

/** A10's note, the email's. */
export const MAIL_FACT_PICKED_NOTE = EVENT_PICKED_NOTES.email;

/** What started a run, as its ask names it, by the family of its event. */
export const eventPickedByOf = (event: string): EventPickedBy => {
  switch (eventFamilyOf(event)) {
    case 'mail_fact':
    case 'mail':
      return 'email';
    case 'calendar':
      return 'calendar_event';
    case 'file':
      return 'file';
    case 'records':
    case 'record':
      return 'record';
    case 'run':
      return 'run';
    default:
      return 'event';
  }
};

/** A held checkpoint's `preflight_context.event_picked_by`, read defensively: one held before D-416 has none, and was
 *  a mail fact's (A10). */
export const readEventPickedBy = (context: unknown): EventPickedBy => {
  const value = context !== null && typeof context === 'object'
    ? (context as { readonly event_picked_by?: unknown }).event_picked_by
    : undefined;
  return typeof value === 'string' && Object.hasOwn(EVENT_PICKED_NOTES, value) ? value as EventPickedBy : 'email';
};

/** Which note a line of an ask is, if any: the card claims it as the composer wrote it. */
export const eventPickedNoteIn = (line: string): string | undefined =>
  Object.values(EVENT_PICKED_NOTES).find((note) => note === line);

// ── D-428 §5.3 — a run started by an email whose sender nothing confirms ───────────────────────────────
// Anyone can write any address as an email's sender. The mailbox's server checks it, and Recued keeps its answer with
// the email. Without a pass no standing yes of the owner's lets a write of the run through: they gave it for what the
// people they know send. The write asks, and its ask says why.

/** Why the sender of the email that started a run is not confirmed: its check failed, or decided nothing; or the owner
 *  has not said yet which server checks this IMAP mailbox (D-410 ruling 28), so no email in it can pass. */
export type UnconfirmedSender = 'failed' | 'unknown' | 'not_pinned';

/** What a run keeps of the email it goes back to, across a pause and into the runs it starts. None: no email. */
export type StartingEmail = 'confirmed' | UnconfirmedSender;

/** The ask's words, one paragraph, beside {@link EVENT_PICKED_NOTES}. */
export const UNCONFIRMED_SENDER_NOTES: Readonly<Record<UnconfirmedSender, string>> = {
  failed: 'The email that started it failed its sender check, so its address may be forged. “Always allow” does not count for it.',
  unknown: 'Recued could not confirm who sent the email that started it. “Always allow” counts only when it can.',
  not_pinned: 'Recued cannot confirm yet who sent the email that started it, so “Always allow” does not count. '
    + 'To change that, open this mailbox under Connections, then Mail. Sender check there says what to do.',
};

/** Stored JSON, or an event's: anything else reads as not told. */
export const readStartingEmail = (value: unknown): StartingEmail | undefined =>
  (typeof value === 'string' && (value === 'confirmed' || Object.hasOwn(UNCONFIRMED_SENDER_NOTES, value))
    ? value as StartingEmail : undefined);

/** The field as one record hands it to the next: left out where nothing is told. */
export const startingEmailOf = (from: { readonly starting_email?: unknown }): { starting_email?: StartingEmail } => {
  const email = readStartingEmail(from.starting_email);
  return email === undefined ? {} : { starting_email: email };
};

/** Why no standing yes counts in a run, by the email it goes back to. */
export const unconfirmedSenderOf = (email: StartingEmail | undefined): UnconfirmedSender | undefined =>
  (email === 'confirmed' ? undefined : email);

/** Whether a trigger's event is an email's, or what Recued read in one: its page says so before the owner allows
 *  anything. */
export const emailStartsTrigger = (event: string): boolean => ['mail', 'mail_fact'].includes(eventFamilyOf(event));

/** Which of those notes a line of an ask is, if any, as {@link eventPickedNoteIn} reads the others. */
export const unconfirmedSenderNoteIn = (line: string): string | undefined =>
  Object.values(UNCONFIRMED_SENDER_NOTES).find((note) => note === line);

// ── D-409 slice 2 — the ask's card shows the AI's values ───────────────────────────────────────────────
// Spec §3: the ask names the write with D-341 ruling 8's words ("Its AI decides what it writes") and shows its
// values, a send's body among them, whatever the operation marks reviewable.

/** The arguments of `step`'s action an AI's output reaches: the top-level keys of its `args` (an op step) or `input`
 *  (an ingredient step) whose value carries one, through a reference or the step's own `foreach` item. `all` when
 *  the argument object is itself such a reference, so every key it resolves to is the AI's. */
export const aiArgumentsOfStep = (
  step: Step,
  carrying: ReadonlySet<string>,
): { readonly keys: readonly string[]; readonly all: boolean } => {
  const carries = (text: string): boolean => refersToOneOf(text, carrying);
  const loopCarries = typeof step.foreach === 'string' && carries(step.foreach);
  const reaches = (value: unknown): boolean =>
    stringsIn(value).some((text) => carries(text) || (loopCarries && namesLoopEntry(text)));
  const keys: string[] = [];
  let all = false;
  for (const where of ['args', 'input'] as const) {
    const value = step[where];
    if (typeof value === 'string') {
      if (reaches(value)) all = true;
      continue;
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (reaches(item) && !keys.includes(key)) keys.push(key);
    }
  }
  return { keys, all };
};

/** The arguments an AI's output reaches in one step of `recipe` (`aiArgumentsOfStep`): none for a recipe that asks
 *  no AI, or a step it does not have. `aiSteps` are its AI steps (`recipeAiSteps`). */
export const aiWrittenArgsOfStep = (
  recipe: StepsOf,
  aiSteps: ReadonlySet<string>,
  stepId: string,
): { readonly keys: readonly string[]; readonly all: boolean } => {
  const step = aiSteps.size === 0 ? undefined : stepsOf(recipe).find((candidate) => candidate.id === stepId);
  return step === undefined ? { keys: [], all: false } : aiArgumentsOfStep(step, aiCarryingSteps(recipe, aiSteps));
};

/** A held checkpoint's `preflight_context.ai_written_args`, read defensively: stored JSON, display only. */
export const readAiWrittenArgs = (context: unknown): readonly string[] => {
  const value = context !== null && typeof context === 'object'
    ? (context as { readonly ai_written_args?: unknown }).ai_written_args
    : undefined;
  return Array.isArray(value)
    ? value.filter((key): key is string => typeof key === 'string' && key.length > 0)
    : [];
};

// ── D-409 slice 4 — whom a recipe's write reaches ─────────────────────────────────────────────────────
// The owner (2026-11-28), of "Always allow for this trigger": *"choose knowingly"*. A trigger's pre-approval covers a
// recipe's writes, not whom they reach (`TriggerPreapprovalRow.writes`), so its offer says whom each one reaches:
// "whoever writes to you", the people the recipe names, the people in its settings, whoever its AI picks.

/** Where a write's recipients come from, broadest first: a value Recued cannot trace (`unknown`), an AI step's output,
 *  an incoming message's sender, a form's visitor, what the trigger's event carries, records it reads, its
 *  settings, a connection's own address, and the recipe's own words (`fixed`). */
export const RECIPIENT_SOURCES = ['unknown', 'ai', 'sender', 'visitor', 'event', 'found', 'settings', 'connection', 'fixed'] as const;
export type RecipientSource = typeof RECIPIENT_SOURCES[number];

export const isRecipientSource = (value: unknown): value is RecipientSource =>
  (RECIPIENT_SOURCES as readonly unknown[]).includes(value);

/** Whom one write reaches. */
export interface WriteRecipients {
  /** Where they come from, in `RECIPIENT_SOURCES`' order, each once. */
  readonly sources: readonly RecipientSource[];
  /** Those the recipe names itself, as it writes them, sorted; present only with `fixed` among the sources, and
   *  possibly empty when they come through another of its steps. */
  readonly fixed: readonly string[];
}

/** The arguments that say whom a write reaches: an email's To, Cc and Bcc, an invite's guests, a text's number, a
 *  post's channel. A sender's own (`from`, `sender_mail_instance`) and the message a reply answers are not. */
export const RECIPIENT_ARGUMENT = /^(to|cc|bcc|recipients?|emails?|attendees|guests|invitees|phone|phone_number|channel|channel_id)$/i;

/** A path's last name that holds an incoming message's sender: its reply goes to whoever wrote. */
const SENDER_LEAF = /^(from|sender|reply_to|author|from_(?:address|email)|sender_(?:address|email))$/i;
/** A path through a form's visitor. */
const VISITOR_SEGMENT = /^visitor(?:_email)?$/i;
const REF_START = /\{\{\s*([A-Za-z_]\w*)((?:\.[\w-]+)*)/gu;
const TEMPLATE_START = /\{\{/u;
const ADDRESS_SHAPE = /^[^\s@<]+@[^\s@]+\.[^\s@]+$/u;

/** Whom a path's own field names, whatever the step it reads: a form's visitor, a message's sender. */
const leafSource = (path: readonly string[]): RecipientSource | undefined =>
  path.some((segment) => VISITOR_SEGMENT.test(segment)) ? 'visitor'
    : path.length > 0 && SENDER_LEAF.test(path[path.length - 1]!) ? 'sender' : undefined;

/** What a field's own name says, kept beside what its step's AI or an untraced value says (those still decide). */
const withLeaf = (out: Set<RecipientSource>, leaf: RecipientSource, from: Iterable<RecipientSource>): void => {
  out.add(leaf);
  for (const source of from) if (source === 'ai' || source === 'unknown') out.add(source);
};

/** What a step's `{{item}}` is an element of: its `foreach`, or, for a transform over a list (`map`, `filter`, `sort`),
 *  its `array`. */
const loopTextOf = (step: Step): string | undefined =>
  typeof step.foreach === 'string' ? step.foreach : typeof step.array === 'string' ? step.array : undefined;

/** Where the values a text refers to come from. `steps` holds each step's, `loop` what the step's `{{item}}` is an
 *  element of. */
const sourcesOfText = (
  text: string,
  steps: ReadonlyMap<string, ReadonlySet<RecipientSource>>,
  stepIds: ReadonlySet<string>,
  loop: ReadonlySet<RecipientSource> | undefined,
): Set<RecipientSource> => {
  const out = new Set<RecipientSource>();
  for (const match of text.matchAll(REF_START)) {
    const path = (match[2] ?? '').split('.').filter((segment) => segment !== '');
    switch (match[1]) {
      case 'step': {
        const id = path[0];
        if (id === undefined || !stepIds.has(id)) { out.add('unknown'); break; }
        const from = steps.get(id) ?? new Set<RecipientSource>();
        const leaf = leafSource(path.slice(1));
        if (leaf !== undefined) withLeaf(out, leaf, from);
        else for (const source of from) out.add(source);
        break;
      }
      case 'item': {
        const from = loop ?? new Set<RecipientSource>(['unknown']);
        const leaf = leafSource(path);
        if (leaf !== undefined) withLeaf(out, leaf, from);
        else for (const source of from) out.add(source);
        break;
      }
      case 'context': {
        const first = path[0];
        if (first === 'recipe') out.add('found');
        else if (first === 'server' || first === 'connections' || first === 'caller') out.add('settings');
        else out.add(leafSource(path) ?? 'event');
        break;
      }
      case 'config': case 'vault': case 'meta': out.add('settings'); break;
      case 'data': case 'shared': out.add(leafSource(path) ?? 'found'); break;
      case 'connection': out.add('connection'); break;
      default: out.add('unknown');
    }
  }
  return out;
};

/** Where each step's output comes from, for whom a later write reaches: an AI step's is its AI's; a read's is
 *  records it found (unless an AI or an untraced value picks what it reads); any other step carries what it refers
 *  to, however far down, and the addresses it writes itself. `reads` are the steps whose action only reads. */
export const stepRecipientSources = (
  recipe: StepsOf,
  aiSteps: ReadonlySet<string>,
  reads: ReadonlySet<string>,
  /** Steps Recued cannot read (an op no installed pack lowers, a target the run decides): their output is
   *  `unknown`, never taken for an AI's or a record's. */
  untraced: ReadonlySet<string> = new Set(),
): Map<string, Set<RecipientSource>> => {
  const steps = stepsOf(recipe);
  const stepIds = new Set(steps.map((step) => step.id as string));
  const sources = new Map<string, Set<RecipientSource>>();
  for (let changed = true; changed;) {
    changed = false;
    for (const step of steps) {
      const id = step.id as string;
      let next: Set<RecipientSource>;
      if (untraced.has(id)) {
        next = new Set(['unknown']);
      } else if (aiSteps.has(id)) {
        next = new Set(['ai']);
      } else {
        const loopText = loopTextOf(step);
        const loop = loopText !== undefined ? sourcesOfText(loopText, sources, stepIds, undefined) : undefined;
        const referred = new Set<RecipientSource>();
        for (const [key, value] of Object.entries(step)) {
          if (key === 'id' || CONDITION_FIELDS.has(key)) continue;
          for (const text of stringsIn(value)) {
            if (TEMPLATE_START.test(text)) for (const source of sourcesOfText(text, sources, stepIds, loop)) referred.add(source);
            else if (!reads.has(id) && ADDRESS_SHAPE.test(text.trim())) referred.add('fixed');
          }
        }
        next = reads.has(id)
          ? new Set<RecipientSource>(['found', ...[...referred].filter((source) => source === 'ai' || source === 'unknown')])
          : referred;
      }
      // Only ever grows, so it settles: a step read before the one it refers to is read again.
      const before = sources.get(id);
      const grown = new Set([...(before ?? []), ...next]);
      if (before === undefined || grown.size !== before.size) {
        sources.set(id, grown);
        changed = true;
      }
    }
  }
  return sources;
};

/** Whom one step's write reaches (`RECIPIENT_ARGUMENT`), or undefined when it names no one: a value the recipe writes
 *  itself, a list in one string split, is `fixed`; a value with a reference comes from where it refers to; a whole
 *  argument object that is one reference names whoever that value does. `sources` are `stepRecipientSources`'. */
export const writeRecipients = (
  recipe: StepsOf,
  stepId: string,
  sources: ReadonlyMap<string, ReadonlySet<RecipientSource>>,
): WriteRecipients | undefined => {
  const steps = stepsOf(recipe);
  const step = steps.find((candidate) => candidate.id === stepId);
  if (step === undefined) return undefined;
  const stepIds = new Set(steps.map((candidate) => candidate.id as string));
  const loopText = loopTextOf(step);
  const loop = loopText !== undefined ? sourcesOfText(loopText, sources, stepIds, undefined) : undefined;
  const found = new Set<RecipientSource>();
  const fixed = new Set<string>();
  let named = false;
  const take = (value: unknown): void => {
    for (const text of stringsIn(value)) {
      if (TEMPLATE_START.test(text)) {
        for (const source of sourcesOfText(text, sources, stepIds, loop)) found.add(source);
        continue;
      }
      for (const part of text.split(/[,;]/u).map((piece) => piece.trim()).filter((piece) => piece !== '')) {
        found.add('fixed');
        fixed.add(part);
      }
    }
  };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (RECIPIENT_ARGUMENT.test(key)) {
        named = true;
        take(item);
      } else {
        visit(item);
      }
    }
  };
  for (const key of ['args', 'input'] as const) {
    const value = step[key];
    if (typeof value === 'string' && TEMPLATE_START.test(value)) {
      named = true;
      take(value);
    } else {
      visit(value);
    }
  }
  if (!named || found.size === 0) return undefined;
  const ordered = RECIPIENT_SOURCES.filter((source) => found.has(source));
  return { sources: ordered, fixed: found.has('fixed') ? [...fixed].sort() : [] };
};

/** Two writes' recipients as one: a recipe that sends twice reaches both. */
export const mergeWriteRecipients = (a: WriteRecipients, b: WriteRecipients): WriteRecipients => ({
  sources: RECIPIENT_SOURCES.filter((source) => a.sources.includes(source) || b.sources.includes(source)),
  fixed: [...new Set([...a.fixed, ...b.fixed])].sort(),
});

// ── D-410 ruling 18 — what an AI's reading reaches in a check's recipe ──────────────────────────────────────────
// The owner (2026-12-05): *"agree, write ruling 18, case 2 can vouch"*. Only values read by rule vouch (D-410 §3.8),
// so a check's recipe is read for what each AI step's reading reaches, not for where the step sits: the values an
// output shows (it decides them), only which record a read fetched or whether a step ran (it selects), or nothing the
// output shows.

/** How far an AI's reading reaches one step's output: it decides values in it (`decided`), or it only chose which
 *  record a read fetched, or whether the step ran (`selected`). */
export type AiOutputReach = 'decided' | 'selected';

/** The fields of a read that say what it reads: whatever an AI's reading reaches there, the read's output is still its
 *  system's. An AI's reading anywhere else in it (its connection, say) picks the system itself (fail closed). */
const READ_SELECTING_FIELDS: ReadonlySet<string> = new Set(['args', 'input', 'foreach']);

const strongerReach = (a: AiOutputReach | undefined, b: AiOutputReach | undefined): AiOutputReach | undefined =>
  a === 'decided' || b === 'decided' ? 'decided' : a ?? b;

/** Every name a reference may give a step: each step's id, and each field a `defaults` step publishes as a step of its
 *  own. */
export const referableStepIds = (recipe: StepsOf): Set<string> => new Set(stepsOf(recipe).map((step) => step.id as string));

/** How far an AI's reading reaches what `value` refers to, given each step's (`reach`): each `step.<id>` it names,
 *  braced or bare, in its keys too (a key can be a reference). One Recued cannot place (a step that is none of the
 *  recipe's, a reference with no step's name) may be any step, so it takes the strongest any step has. */
export const aiOutputReachOf = (
  value: unknown,
  reach: ReadonlyMap<string, AiOutputReach>,
  stepIds: ReadonlySet<string>,
): AiOutputReach | undefined => {
  let got: AiOutputReach | undefined;
  const strongest = (): AiOutputReach | undefined => [...reach.values()].reduce(strongerReach, undefined);
  const text = (s: string): void => {
    for (const match of s.matchAll(STEP_REF)) {
      got = strongerReach(got, stepIds.has(match[1]!) ? reach.get(match[1]!) : strongest());
    }
    if (namesAnyStep(s)) got = strongerReach(got, strongest());
  };
  const walk = (v: unknown): void => {
    if (typeof v === 'string') text(v);
    else if (Array.isArray(v)) for (const item of v) walk(item);
    else if (v !== null && typeof v === 'object') {
      for (const [key, item] of Object.entries(v)) {
        text(key);
        walk(item);
      }
    }
  };
  walk(value);
  return got;
};

/** How far an AI's reading reaches each step's output, by step id (D-410 ruling 18, the four places of §3.8). An AI
 *  step decides what it returns. A read's output is its system's: an AI's reading in what it reads (its arguments, its
 *  loop) or in its condition only selects (cases 2 and 4), and anywhere else picks the system it reads (decided). Any
 *  other step computes its output from what it refers to: it carries that reach, whatever the reach (case 1 when an
 *  AI decided a value it used); one whose condition alone reads an AI's output only ran or did not (case 4). Coarse by
 *  intent: a step that mixes one decided value into its output is decided as a whole. `reads` are the steps whose
 *  action only reads a system. ⚠ A read is taken to return its system's values, so a vendor that echoes an argument
 *  back would pass the AI's value through; a check's record path (`record_at`) normally steps past such an echo. */
export const aiOutputReachOfSteps = (
  recipe: StepsOf,
  aiSteps: ReadonlySet<string>,
  reads: ReadonlySet<string>,
): Map<string, AiOutputReach> => {
  const steps = stepsOf(recipe);
  const stepIds = new Set(steps.map((step) => step.id as string));
  const reach = new Map<string, AiOutputReach>();
  for (const id of aiSteps) reach.set(id, 'decided');
  // Only ever grows, so it settles: a step read before the one it refers to is read again.
  for (let changed = true; changed;) {
    changed = false;
    for (const step of steps) {
      const id = step.id as string;
      if (aiSteps.has(id)) continue;
      const read = reads.has(id);
      let next: AiOutputReach | undefined;
      for (const [key, value] of Object.entries(step)) {
        if (key === 'id') continue;
        const got = aiOutputReachOf(value, reach, stepIds);
        if (got === undefined) continue;
        const selects = CONDITION_FIELDS.has(key) || (read && READ_SELECTING_FIELDS.has(key));
        next = strongerReach(next, selects ? 'selected' : got);
      }
      const grown = strongerReach(reach.get(id), next);
      if (grown !== undefined && grown !== reach.get(id)) {
        reach.set(id, grown);
        changed = true;
      }
    }
  }
  return reach;
};
