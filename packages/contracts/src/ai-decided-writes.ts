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
import { executionSourceHasContract } from './commits.js';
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
 *  stored record or a file. */
export const IDENTIFYING_ARGUMENT =
  /^(email|address|to|cc|bcc|from|sender|recipient|reply_to|.*_id|id|entity_id|contact_id|deal_id|slug|handle|username|phone|key|path)$/i;

/** A step's fields that decide whether it runs, not what it does. */
const CONDITION_FIELDS: ReadonlySet<string> = new Set(['skip_when', 'fail_on', 'stop_when']);
const STEP_REF = /\bstep\.([A-Za-z0-9_-]+)/g;
/** `{{item…}}`: the current element of the step's own `foreach`. */
const ITEM_REF = /\{\{\s*item[.}\s]/;

type Step = Readonly<Record<string, unknown>>;
interface StepsOf {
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

const stepRefsIn = (value: unknown): Set<string> => {
  const ids = new Set<string>();
  for (const text of stringsIn(value)) for (const match of text.matchAll(STEP_REF)) ids.add(match[1]!);
  return ids;
};

/** The steps whose output carries an AI's: the AI steps, and every step whose definition, conditions aside,
 *  refers to one that does, however far down (through transforms, loops and other steps). */
export const aiCarryingSteps = (recipe: StepsOf, aiSteps: ReadonlySet<string>): Set<string> => {
  const steps = stepsOf(recipe);
  const carrying = new Set(aiSteps);
  for (let changed = true; changed;) {
    changed = false;
    for (const step of steps) {
      const id = step.id as string;
      if (carrying.has(id)) continue;
      const refers = Object.entries(step).some(([key, value]) => key !== 'id' && !CONDITION_FIELDS.has(key)
        && [...stepRefsIn(value)].some((ref) => carrying.has(ref)));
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
 *  where it goes (fail closed). */
export const aiReachOfStep = (step: Step, carrying: ReadonlySet<string>): AiReach => {
  const carries = (value: unknown): boolean => [...stepRefsIn(value)].some((ref) => carrying.has(ref));
  const loopCarries = typeof step.foreach === 'string' && carries(step.foreach);
  let any = false;
  let identifying = false;
  const visit = (value: unknown, leaf: string): void => {
    if (typeof value === 'string') {
      if (carries(value) || (loopCarries && ITEM_REF.test(value))) {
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
        if (carries(value) || (loopCarries && ITEM_REF.test(value))) {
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
 *  `anonymous`), and not a scheduled prompt: that is an AI turn, whose writes are the AI's. */
export const ownerAutomation = (source: ExecutionSource): boolean =>
  source.actor === 'system' && !executionSourceHasContract(source)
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
 *  Recued stays free"*): in the owner's automation they run without asking. */
export const ownerOnlyWriteSteps = (
  recipe: StepsOf,
  aiSteps: ReadonlySet<string>,
  writeOf: (step: Step) => StepWrite | undefined,
): Set<string> => {
  const carrying = aiCarryingSteps(recipe, aiSteps);
  const free = new Set<string>();
  for (const step of stepsOf(recipe)) {
    const write = writeOf(step);
    if (write === undefined || write.risk !== 'write' || write.reach !== 'owner') continue;
    const id = step.id as string;
    if (aiSteps.has(id)) continue;
    if (!aiReachOfStep(step, carrying).identifying) free.add(id);
  }
  return free;
};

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
  const carries = (text: string): boolean => [...stepRefsIn(text)].some((ref) => carrying.has(ref));
  const loopCarries = typeof step.foreach === 'string' && carries(step.foreach);
  const reaches = (value: unknown): boolean =>
    stringsIn(value).some((text) => carries(text) || (loopCarries && ITEM_REF.test(text)));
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

/** A reference Recued cannot name a step by (`{{step}}`, `step.{{…}}`): it may be any step. */
const UNNAMED_STEP_REF = /\{\{\s*step\s*\}\}|\bstep\.\s*\{\{/;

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
    if (UNNAMED_STEP_REF.test(s)) got = strongerReach(got, strongest());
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
