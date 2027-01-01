/** D-341 slice B1 — the op each of a recipe's own steps calls, as a trigger's pre-approval names
 *  it, and the op a gate's call is.
 *
 *  🔑 ONE IDENTITY, D-211's: an owner ruling names an op the way the gate resolves it. A catalog
 *  op by the qualified `operation_id` its manifest declares (a Records or MCP pack's own op is
 *  `<publisher>.<pack>.<op>`; an API composition's is its author's), and a single-op ingredient
 *  by its slug (a kernel op lowers to one, `core.dom.click` to `dom-click`).
 *
 *  ⛔ WHY NOT THE STEP'S `op`: an installed recipe is stored LOWERED (`lowerTwoTierOpSteps` at
 *  install), so its steps carry `ingredient` + `input.operation`, never the `op` they were authored
 *  with. Reading `op` matched nothing on a real install (live, 2026-11-08) while every test that
 *  registered a recipe by hand passed. Each step is lowered here as a run lowers it, then named
 *  through its manifest.
 *
 *  A step whose target or operation is templated names none: event content must never choose
 *  which op a pre-approval covers.
 *
 *  🔑 B7 (ruling 14, the owner: "The neutral write") — a vendor-neutral write (`core.crm.deal.update`)
 *  is named by its neutral name, which the recipe's version fixes. The run picks its CRM, and with it
 *  the op it calls (`recued-core/hubspot-catalog.deal.update`, Salesforce's `opportunity.update`),
 *  only when it runs, on the step id the resolver gives that call (`<step>__raw`): any CRM's op that
 *  serves the neutral one is that write, a CRM connected after the grant, or one a record id in the
 *  event points to, included. The owner's own ruling on each vendor's op still holds at the gate,
 *  which asks before it consults a pre-approval. A vendor-neutral read never asks, so names none. */

import {
  approvalFloorForRisk,
  isCatalogForm,
  isOperationApproval,
  getVendorEntityByVendorEntity,
  grantSwitchText,
  isOutboundSendSlug,
  isRiskTier,
  aiDecidedWriteSteps,
  aiWrittenArgsOfStep,
  eventPickedArgsOfStep,
  ownerOnlyWriteSteps,
  kernelOpForBackingSlug,
  kernelOpReach,
  kernelOpRiskTier,
  mergeWriteRecipients,
  OP_TERMS,
  opAlwaysReviewed,
  operationTermsOf,
  operationTripwireOf,
  parseOpId,
  stepRecipientSources,
  writeRecipients,
  stripCorePrefix,
  termsAStepMayCall,
  triggerPreapprovalHasDoor,
  type CarryOptions,
  type IngredientManifest,
  type OwnerOverridePolicy,
  type RecipeDefinition,
  type StepWrite,
  type TriggeredRun,
  type TriggerPreapprovalAdmission,
  type TriggerPreapprovalChoiceWrite,
  type TriggerPreapprovalKind,
  type TriggerPreapprovalOffer,
  type TriggerPreapprovalReach,
  type WriteRecipients,
} from '@recued/contracts';
import { lowerOpStepRecipe, type PackOpResolution } from '@recued/recipes';

import { liveCatalogVendors } from './connection-convention-families.js';
import type { LocalManifestStore } from './ingredient-authoring/local-manifest-store.js';

export interface TriggerPreapprovalOpDeps {
  readonly manifestOf: (slug: string) => IngredientManifest | null | undefined;
  /** B7 — the vendor-neutral write a CRM's catalog op serves (`core.crm.deal.update` for HubSpot's
   *  `deal.update` and Salesforce's `opportunity.update`), by the live vendor registry. Absent ⇒ no
   *  vendor-neutral write is ever matched. */
  readonly neutralWriteOf?: NeutralWriteOf;
  /** The installed packs' catalogs, for a step still written as a pack's `op`. */
  readonly packs?: PackOpResolution;
  /** The owner's own ruling on an op (D-211), as the gates read it: by the ingredient and the op. */
  readonly ownerOverrideOf?: (ingredient_id: string, operation_id: string) => OwnerOverridePolicy | undefined;
}

const fixed = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && !value.includes('{{');

/** B7 — the vendor-neutral write a gate's catalog call serves, or undefined. */
export type NeutralWriteOf = (call: { readonly slug: string; readonly operation_id?: string }) => string | undefined;

/** The suffix the vendor-neutral resolver gives the step that calls its CRM's op
 *  (`connection-agnostic.ts`: `<step>__raw`, reserved: no authored step has it). */
const RAW_SUFFIX = '__raw';

/** B7 — a vendor-neutral CRM write: `core.crm.<record>.<verb>`, a write (a delete is destructive and
 *  always asks; a search or a read never does). */
export const isNeutralWrite = (op: unknown): op is string => {
  if (typeof op !== 'string') return false;
  const parsed = parseOpId(op);
  return parsed !== null && parsed.tier === 'kernel' && parsed.domain === 'crm' && kernelOpRiskTier(op) === 'write';
};

/** B7 — a vendor-neutral write in the owner's words: "Update a deal in your CRM". */
export const describeNeutralWrite = (op: string): string => {
  const [record, verb] = (parseOpId(op) as { op: string } | null)?.op.split('.') ?? [];
  const noun = record === 'account' ? 'an account' : `a ${record ?? 'record'}`;
  return verb === 'create' ? `Add ${noun} to your CRM` : verb === 'update' ? `Change ${noun} in your CRM` : op;
};

/** The op a concrete step calls: its ingredient's, by the manifest. */
const opOfConcreteStep = (step: Record<string, unknown>, deps: TriggerPreapprovalOpDeps): string | undefined => {
  if (!fixed(step.ingredient)) return undefined;
  const manifest = deps.manifestOf(step.ingredient) ?? null;
  if (!isCatalogForm(manifest)) return step.ingredient;
  const input = step.input as { operation?: unknown } | undefined;
  if (!fixed(input?.operation)) return undefined;
  const spec = (manifest!.operations as Record<string, { operation_id?: unknown } | undefined>)[input.operation];
  return fixed(spec?.operation_id) ? spec.operation_id : undefined;
};

/** One step, lowered as a run lowers it (alone, so another step's unresolvable op names none
 *  here and leaves this one's alone). */
const lowered = (
  recipe: RecipeDefinition,
  where: 'steps' | 'prefetch_steps' | 'trigger_steps',
  step: unknown,
  packs: PackOpResolution,
): Record<string, unknown> | undefined => {
  try {
    const one = lowerOpStepRecipe({ ...recipe, steps: [], prefetch_steps: [], trigger_steps: [], [where]: [step] } as RecipeDefinition, packs);
    return (one[where] as unknown[] | undefined)?.[0] as Record<string, unknown> | undefined;
  } catch {
    return undefined;
  }
};

/** Each step as a run lowers it, by step id; a step that does not lower is absent. */
export const concreteSteps = (recipe: RecipeDefinition, deps: TriggerPreapprovalOpDeps): Map<string, Record<string, unknown>> => {
  const steps = new Map<string, Record<string, unknown>>();
  const packs = deps.packs ?? new Map();
  for (const where of ['trigger_steps', 'prefetch_steps', 'steps'] as const) {
    for (const step of (recipe[where] ?? []) as unknown[]) {
      const id = (step as { id?: unknown }).id;
      if (typeof id !== 'string') continue;
      const concrete = lowered(recipe, where, step, packs);
      if (concrete !== undefined) steps.set(id, concrete);
    }
  }
  return steps;
};

/** The op each step calls, by step id. A step that calls none (a transform, a guard) or whose op
 *  is not fixed by the recipe is absent. */
export const recipeStepOps = (recipe: RecipeDefinition, deps: TriggerPreapprovalOpDeps): Map<string, string> => {
  const ops = new Map<string, string>();
  for (const [id, step] of concreteSteps(recipe, deps)) {
    const op = opOfConcreteStep(step, deps);
    if (op !== undefined) ops.set(id, op);
  }
  // B7 — a vendor-neutral write by its neutral name, as the version fixes it.
  for (const [id, op] of neutralWriteSteps(recipe)) if (!ops.has(id)) ops.set(id, op);
  return ops;
};

/** B7 — each step that makes a vendor-neutral write, by step id, as authored (a recipe whose pack
 *  ships no vendor of its own keeps it so when installed). */
const neutralWriteSteps = (recipe: RecipeDefinition): Map<string, string> => {
  const steps = new Map<string, string>();
  for (const where of ['trigger_steps', 'prefetch_steps', 'steps'] as const) {
    for (const step of (recipe[where] ?? []) as unknown[]) {
      const { id, op } = (step ?? {}) as { id?: unknown; op?: unknown };
      if (typeof id === 'string' && isNeutralWrite(op)) steps.set(id, op);
    }
  }
  return steps;
};

/** The first sentence of a description, without its full stop, or undefined. */
const firstSentence = (text: unknown): string | undefined => {
  if (typeof text !== 'string') return undefined;
  const sentence = text.trim().split(/(?<=[.!?])\s/u)[0]?.replace(/[.!?]$/u, '').trim();
  return sentence !== undefined && sentence !== '' ? sentence : undefined;
};

const aOrAn = (noun: string): string => `${/^(?:[aeio]|u(?!ni|s))/iu.test(noun) ? 'an' : 'a'} ${noun}`;
/** What a Records pack's operation does is said for the AI that calls it, most often by a generator
 *  (`scripts/lib/records-operation-description.mjs`): "Change a invoice's owner-set fields under a CAS check". Its owner
 *  reads "Change an invoice". */
const RECORDS_SAID: readonly (readonly [RegExp, (one: string) => string])[] = [
  [/^Create one (.+) row$/u, (one) => `Add ${aOrAn(one)}`],
  [/^Create one (.+) row or update it in place when it already exists$/u, (one) => `Add ${aOrAn(one)}, or change the one there is`],
  [/^Change a (.+)'s owner-set fields under a CAS check$/u, (one) => `Change ${aOrAn(one)}`],
  [/^Remove one (.+) row$/u, (one) => `Delete ${aOrAn(one)}`],
  [/^Apply up to 100 declared (.+) writes in ONE transaction, all or none$/u, (one) => `Save up to 100 ${one} changes at once`],
];
const forOwner = (sentence: string): string => {
  for (const [said, words] of RECORDS_SAID) {
    const one = said.exec(sentence)?.[1];
    if (one !== undefined) return words(one.replaceAll('_', ' '));
  }
  return sentence.replace("'s owner-set fields", '').replace(/,? under a CAS check/u, '').replace(' in ONE transaction, all or none', ' at once');
};

/** What an op does, in the owner's words. Recued's own op is named as its switch is on the
 *  Contracts page (`grantSwitchText`, "Save a value"): its manifest's description is written for
 *  the AI that calls it ("Persist a value under a shared.* (cache tier, LRU+TTL) or data.shared.* …
 *  key"), and a recipe's trigger page and pre-approvals showed it so. Any other op by the first
 *  sentence of what its operation (or its single-op ingredient) says it does, else by its own
 *  name. */
const opLabel = (op: string, said: unknown): string => {
  const kernel = kernelOpForBackingSlug(op);
  const sentence = firstSentence(said);
  return (kernel !== undefined ? grantSwitchText(kernel)?.title : undefined) ?? (sentence === undefined ? op : forOwner(sentence));
};

/** D-177 N.15 (§N.15.6 ruling 3) — what a gate's held call does, in the owner's words (`opLabel`),
 *  read off the manifest of the ingredient it dispatched: a catalog op's own description (the gate
 *  records it by its key or its declared id), else the single-op ingredient's. Undefined when only
 *  the op's id would name it, so "Allow in this chat" is offered only in words the owner reads. */
export const heldCallOpLabel = (
  call: { readonly slug: string; readonly operation_id?: string },
  manifestOf: (slug: string) => IngredientManifest | null | undefined,
): string | undefined => {
  const op = triggerPreapprovalCallOp(call);
  const manifest = manifestOf(call.slug) ?? null;
  const said = !isCatalogForm(manifest) ? manifest?.description
    : call.operation_id === undefined ? undefined
    : Object.entries(manifest!.operations as Record<string, { operation_id?: unknown; description?: unknown } | undefined>)
      .find(([key, spec]) => key === call.operation_id || spec?.operation_id === call.operation_id)?.[1]?.description;
  const label = opLabel(op, said);
  return label === op ? undefined : label;
};

/** The owner's words for each op a recipe's steps call (`opLabel`). */
export const recipeStepOpLabels = (recipe: RecipeDefinition, deps: TriggerPreapprovalOpDeps): Map<string, string> => {
  const labels = new Map<string, string>();
  for (const op of neutralWriteSteps(recipe).values()) labels.set(op, describeNeutralWrite(op));
  for (const step of concreteSteps(recipe, deps).values()) {
    const op = opOfConcreteStep(step, deps);
    if (op === undefined || labels.has(op)) continue;
    const manifest = deps.manifestOf(step.ingredient as string) ?? null;
    const operation = (step.input as { operation?: unknown } | undefined)?.operation;
    const said = isCatalogForm(manifest) && typeof operation === 'string'
      ? (manifest!.operations as Record<string, { description?: unknown } | undefined>)[operation]?.description
      : manifest?.description;
    labels.set(op, opLabel(op, said));
  }
  return labels;
};

/** D-341 slice B2b — the writes a recipe's steps make, as the trigger's page offers them: each op
 *  once, in step order, in the owner's words, and whether a pre-approval may name it. Reads are left
 *  out: they never ask. A destructive op, one the gate always reviews (`opAlwaysReviewed`: a
 *  proposal, a quote, a workflow), and one whose approval is `always`, are listed but not offered:
 *  the gates would ask anyway. Risk and approval are read as the gates read them: the
 *  owner's own ruling on the op (D-211) in place of the pack's, else the risk's floor. ⚠ Not a
 *  connection's own escalation of an op (a source profile): that one is per run. */
/** D-409 ruling 8 — a trigger whose runs are the owner's automation (a schedule, an event trigger, an auto-run): not
 *  a door (a webhook, a form, run as an outsider), and not a scheduled prompt (an AI turn). */
export const ownerAutomationTrigger = (kind: TriggerPreapprovalKind): boolean =>
  !triggerPreapprovalHasDoor(kind) && kind !== 'prompt_schedule';

export const recipeStepWrites = (
  recipe: RecipeDefinition, deps: TriggerPreapprovalOpDeps,
  /** D-409 ruling 8 — the trigger is the owner's automation (`ownerAutomationTrigger`): a write only the owner
   *  sees, whose record no AI step picks, runs without asking there, so there is nothing to allow and it is left
   *  out. A door's trigger (a webhook, a form) runs as an outsider, where it still asks. D-348 A10, D-416 — `event`:
   *  the trigger's pattern, so a write whose record the words of what started it pick asks, and is offered. */
  options: { readonly automation?: boolean; readonly event?: string } = {},
): TriggerPreapprovalChoiceWrite[] => {
  const writes: TriggerPreapprovalChoiceWrite[] = [];
  const seen = new Set<string>();
  const free = options.automation === true
    ? recipeOwnerOnlyWrites(recipe, deps, options.event !== undefined ? { event: options.event } : undefined)
    : new Set<string>();
  // D-409 slice 4 — whom each reaches, said beside it.
  const recipientsOf = recipeWriteRecipients(recipe, deps);
  const withRecipients = (write: TriggerPreapprovalChoiceWrite): TriggerPreapprovalChoiceWrite => {
    const recipients = recipientsOf.get(write.op);
    return recipients !== undefined ? { ...write, recipients } : write;
  };
  // D-410 slice 12e, its fourth part — an op a term may make ask every time at any of its steps: a term may hold only
  // for some of an op's calls (Rental Book's contract update, at a step that ends the tenancy), and a pre-approval
  // names the op, which is listed once, at its first step.
  const everyTimeOps = new Set<string>();
  for (const [, step] of concreteSteps(recipe, deps)) {
    const op = opOfConcreteStep(step, deps);
    const manifest = op === undefined ? null : deps.manifestOf(step.ingredient as string) ?? null;
    const input = step.input as { operation?: unknown; args?: unknown } | undefined;
    if (op === undefined || !isCatalogForm(manifest) || typeof input?.operation !== 'string'
      || (manifest!.operations as Record<string, unknown>)[input.operation] === undefined) continue;
    if ((termsAStepMayCall(operationTermsOf(manifest!, input.operation), input.args) ?? [])
      .some((term) => OP_TERMS[term.term]?.asks_every_time === true)) everyTimeOps.add(op);
  }
  for (const [id, step] of concreteSteps(recipe, deps)) {
    const op = opOfConcreteStep(step, deps);
    if (op === undefined || seen.has(op)) continue;
    const manifest = deps.manifestOf(step.ingredient as string) ?? null;
    const operation = (step.input as { operation?: unknown } | undefined)?.operation;
    const spec = isCatalogForm(manifest) && typeof operation === 'string'
      ? (manifest!.operations as Record<string, { risk_tier?: unknown; approval?: unknown; description?: unknown } | undefined>)[operation]
      : undefined;
    const ruling = deps.ownerOverrideOf?.(step.ingredient as string, op);
    const authored = isRiskTier(spec?.risk_tier) ? spec!.risk_tier : isRiskTier(manifest?.risk_tier) ? manifest!.risk_tier : undefined;
    const risk = ruling?.risk ?? authored;
    if (risk === undefined || risk === 'read') continue;
    const approval = ruling?.approval ?? (isOperationApproval(spec?.approval) ? spec!.approval : undefined)
      ?? approvalFloorForRisk(risk);
    if (free.has(id) && risk === 'write' && approval !== 'always' && !opAlwaysReviewed(op)) continue;
    // D-410 slices 1b and 2 — as the gate resolves a pack's op: a term that asks every time, and, since a trigger's run
    // is one nobody watches, a money flag its pack has not answered, each ask every time with nothing standing in (§3.5,
    // §15.2), so neither is offered ahead. (A pack's op reaches others, so it is never a write the owner's automation
    // runs freely, above.)
    const catalogOp = spec !== undefined && typeof operation === 'string' ? operation : undefined;
    const everyTime = catalogOp !== undefined && everyTimeOps.has(op);
    const flagged = catalogOp !== undefined && operationTripwireOf(manifest!, catalogOp, ruling?.rank).stands;
    seen.add(op);
    const label = opLabel(op, spec !== undefined ? spec.description : manifest?.description);
    writes.push(withRecipients(risk === 'destructive'
      ? { op, label, offerable: false, reason: 'It deletes or can\'t always be undone.' }
      : opAlwaysReviewed(op) || everyTime
        ? { op, label, offerable: false, reason: 'Each one needs your review.' }
        : approval === 'always'
          ? { op, label, offerable: false, reason: 'It\'s set to ask every time.' }
          : flagged
            ? { op, label, offerable: false, reason: 'Recued flagged it as one that may move money, so it asks every time.' }
            : { op, label, offerable: true }));
  }
  // B7 — a vendor-neutral write: a write, which each CRM's own op still answers for at the gate (a
  // CRM's op set to ask every time asks every time).
  for (const op of neutralWriteSteps(recipe).values()) {
    if (seen.has(op)) continue;
    seen.add(op);
    writes.push(withRecipients({ op, label: describeNeutralWrite(op), offerable: true }));
  }
  return writes;
};

/** D-409 slice 4 — whom each of a recipe's sends reaches, by op (`writeRecipients`): where its To, Cc, Bcc, guests,
 *  number or channel come from. A send is one of Recued's own (`OUTBOUND_SEND_INGREDIENT_SLUGS`: "does the recipe
 *  author a destination?"); a pack's write is not read so, since a CRM lead's `email` is its record, not whom it
 *  reaches. A recipe that sends one op in two steps reaches both steps' people. A send that names no one (a post to
 *  the owner's own notification address) is absent. */
export const recipeWriteRecipients = (recipe: RecipeDefinition, deps: TriggerPreapprovalOpDeps): Map<string, WriteRecipients> => {
  const ops = recipeStepOps(recipe, deps);
  const byOp = new Map<string, WriteRecipients>();
  for (const [id, recipients] of recipeStepRecipients(recipe, deps)) {
    const op = ops.get(id);
    if (op === undefined) continue;
    const before = byOp.get(op);
    byOp.set(op, before === undefined ? recipients : mergeWriteRecipients(before, recipients));
  }
  return byOp;
};

/** D-402 ruling 19 — the same, by the step that sends. `settled` holds a step's arguments with the run's settings put
 *  in, for a question asked once they are known: its `{{config.to}}` then reads as the address, not "the people in its
 *  settings". */
export const recipeStepRecipients = (
  recipe: RecipeDefinition, deps: TriggerPreapprovalOpDeps, settled: ReadonlyMap<string, unknown> = new Map(),
): Map<string, WriteRecipients> => {
  const writeOf = stepWriteOf(recipe, deps);
  const concrete = concreteSteps(recipe, deps);
  const reads = new Set<string>();
  const untraced = new Set<string>();
  const reaching: string[] = [];
  for (const where of ['trigger_steps', 'prefetch_steps', 'steps'] as const) {
    for (const step of (recipe[where] ?? []) as unknown[]) {
      if (step === null || typeof step !== 'object') continue;
      const { id, op } = step as { id?: unknown; op?: unknown };
      if (typeof id !== 'string') continue;
      // A vendor-neutral read (`core.crm.deal.search`) is a read, though only its run picks the CRM it calls.
      if (typeof op === 'string' && kernelOpRiskTier(op) === 'read') { reads.add(id); continue; }
      const write = writeOf(step as Record<string, unknown>);
      if (write === undefined) continue;
      // A step Recued cannot read as it will run (an op no installed pack lowers, a target the run decides, an
      // ingredient no manifest names): whom its output names is unknown, not an AI's.
      const slug = concrete.get(id)?.ingredient;
      if (typeof slug !== 'string' || !fixed(slug) || (deps.manifestOf(slug) ?? null) === null) { untraced.add(id); continue; }
      if (write.risk === 'read') reads.add(id);
      else if (isOutboundSendSlug(slug)) reaching.push(id);
    }
  }
  const byStep = new Map<string, WriteRecipients>();
  if (reaching.length === 0) return byStep;
  const aiSteps = new Set(recipeAiSteps(recipe, deps).filter((id) => !untraced.has(id)));
  const sources = stepRecipientSources(recipe, aiSteps, reads, untraced);
  const withSettings = (steps: readonly unknown[] | undefined, id: string): unknown[] => (steps ?? []).map((step) => {
    const own = step as { id?: unknown; args?: unknown };
    return own?.id !== id || !settled.has(id) ? step : { ...own, [own.args !== undefined ? 'args' : 'input']: settled.get(id) };
  });
  for (const id of reaching) {
    const recipients = writeRecipients({ trigger_steps: withSettings(recipe.trigger_steps, id),
      prefetch_steps: withSettings(recipe.prefetch_steps, id), steps: withSettings(recipe.steps, id) }, id, sources);
    if (recipients !== undefined) byStep.set(id, recipients);
  }
  return byStep;
};

/** D-409 slice 4 — what a pre-approval says about whom it reaches: each write it covers that names anyone, in the
 *  owner's words. */
export const recipeReachOf = (writes: readonly TriggerPreapprovalChoiceWrite[]): TriggerPreapprovalReach[] =>
  writes.flatMap((write) => (write.recipients !== undefined ? [{ label: write.label, recipients: write.recipients }] : []));

/** The steps that ask an AI: an ingredient of kind `ai` (or the retired `chat`), a kernel
 *  `core.ai.*` op, a legacy `ai-*` alias. Ruling 8 (2026-11-08): a pre-approval may cover writes
 *  whose values an AI decides; these are what the page, the ask and the view say about it ("Its AI
 *  decides what it writes"). A step that does not lower (an op from a pack not installed) or whose
 *  target is templated is counted as one, so the owner is told rather than not. ⚠ An agent CLI
 *  pack's op is not recognised as AI here. */
export const recipeAiSteps = (recipe: RecipeDefinition, deps: TriggerPreapprovalOpDeps): string[] => {
  const concrete = concreteSteps(recipe, deps);
  const ai: string[] = [];
  for (const where of ['trigger_steps', 'prefetch_steps', 'steps'] as const) {
    for (const step of (recipe[where] ?? []) as unknown[]) {
      const id = (step as { id?: unknown }).id;
      if (typeof id !== 'string') continue;
      const raw = step as { op?: unknown; ingredient?: unknown };
      const lowered = concrete.get(id);
      if (lowered === undefined) {
        if (typeof raw.op === 'string' || typeof raw.ingredient === 'string') ai.push(id);
        continue;
      }
      const slug = lowered.ingredient;
      if (typeof slug !== 'string') continue;
      // A target the run decides could be an AI's: counted as one.
      if (slug.includes('{{')) { ai.push(id); continue; }
      const kind = (deps.manifestOf(slug) ?? null)?.kind;
      // A kernel `core.ai.*` op lowers to its `core-ai-<fn>` slug, which strips to `ai-<fn>`.
      if (kind === 'ai' || kind === 'chat' || stripCorePrefix(slug).startsWith('ai-')) ai.push(id);
    }
  }
  return ai;
};

/** The op a gate's call is: the catalog gate's own resolution for a catalog op, else the slug. */
export const triggerPreapprovalCallOp = (call: { readonly slug: string; readonly operation_id?: string }): string =>
  call.operation_id ?? call.slug;

/** The op a held call may be pre-approved as: its step's own, and only when the call is that op.
 *  ⛔ A step that dispatches something else under its id (a dispatcher, a target the run decides)
 *  is not what was pre-approved. */
export const preapprovableOp = (
  stepOps: ReadonlyMap<string, string>,
  call: TriggerPreapprovalAdmission,
  /** B7 — what a CRM's catalog op serves, for a vendor-neutral write's call. */
  neutralWriteOf?: NeutralWriteOf,
): string | undefined => {
  if (call.step_id === undefined) return undefined;
  const op = stepOps.get(call.step_id);
  if (op !== undefined) return op === triggerPreapprovalCallOp(call) ? op : undefined;
  // B7 — a vendor-neutral write's call, on the id the resolver gives it: its CRM's op, which must
  // serve that very write.
  if (neutralWriteOf === undefined || !call.step_id.endsWith(RAW_SUFFIX)) return undefined;
  const neutral = stepOps.get(call.step_id.slice(0, -RAW_SUFFIX.length));
  return neutral !== undefined && isNeutralWrite(neutral) && neutralWriteOf(call) === neutral ? neutral : undefined;
};

/** B7 — what a CRM's catalog op serves, read from its manifest (the operation whose `operation_id`
 *  the gate resolved) and the live vendor registry (its record's `crm_alias`): `core.crm.deal.update`
 *  for HubSpot's `deal.update` and Salesforce's `opportunity.update`. Undefined for an op of no
 *  CRM, a record with no alias, or a verb that is no write. */
export const createNeutralWriteOf = (deps: {
  readonly manifestOf: (slug: string) => IngredientManifest | null | undefined;
  readonly localManifestStore?: Pick<LocalManifestStore, 'listManifests' | 'getEntitySchemas'>;
}): NeutralWriteOf => (call) => {
  if (call.operation_id === undefined) return undefined;
  const manifest = deps.manifestOf(call.slug) ?? null;
  if (!isCatalogForm(manifest)) return undefined;
  const operation = Object.entries(manifest!.operations as Record<string, { operation_id?: unknown } | undefined>)
    .find(([, spec]) => spec?.operation_id === call.operation_id)?.[0];
  const [record, verb, ...rest] = operation?.split('.') ?? [];
  if (record === undefined || verb === undefined || rest.length > 0) return undefined;
  const { registry, vendorForCatalog } = liveCatalogVendors(deps.localManifestStore);
  const vendor = vendorForCatalog(call.slug);
  const alias = vendor === undefined ? undefined : getVendorEntityByVendorEntity(vendor, record, registry)?.crm_alias;
  const neutral = alias === undefined || alias === null ? undefined : `core.crm.${alias}.${verb}`;
  return isNeutralWrite(neutral) ? neutral : undefined;
};

/** D-341 slice B2 — what a held write's "Always allow for this webhook / schedule / trigger / form" would
 *  grant, or nothing. Offered only where a pre-approval could admit the write, as the gates check
 *  before they do: a trigger's run; one held call (no foreach cover); the hold the run's own
 *  ceiling makes (no review lift), which the owner's policy leaves waivable, below destructive; the
 *  op the held step calls, which the call is. A recipe that asks an AI is offered it too (ruling 8),
 *  marked so the ask says its AI decides what it writes. */
export const triggerPreapprovalOfferFor = (input: {
  readonly run: TriggeredRun | undefined;
  readonly recipe: RecipeDefinition;
  readonly recipe_sha256: string;
  readonly held: {
    readonly gated_step_id?: string;
    /** The held call's ingredient (or tool) slug, and a catalog op's id. */
    readonly slug?: string;
    readonly operation_id?: string;
    readonly risk_tier?: string;
    readonly provenance?: { readonly pre_lift_approval?: string; readonly lift_reason?: string };
    /** False for a held `foreach` step, whose one approval covers many calls. */
    readonly single: boolean;
  };
  readonly deps: TriggerPreapprovalOpDeps;
}): TriggerPreapprovalOffer | undefined => {
  const { run, held } = input;
  if (run === undefined || !held.single || held.slug === undefined || held.gated_step_id === undefined) return undefined;
  if (held.risk_tier === 'destructive' || held.provenance === undefined || held.provenance.lift_reason !== undefined) return undefined;
  if (held.provenance.pre_lift_approval !== 'never' && held.provenance.pre_lift_approval !== 'ask') return undefined;
  // A webhook's or a form's run pins its door: a door-less one could never be covered.
  if (triggerPreapprovalHasDoor(run.trigger.kind) && run.door_contract_id === undefined) return undefined;
  const op = preapprovableOp(recipeStepOps(input.recipe, input.deps), {
    slug: held.slug, ...(held.operation_id !== undefined ? { operation_id: held.operation_id } : {}),
    step_id: held.gated_step_id, risk_tier: 'write',
  }, input.deps.neutralWriteOf);
  if (op === undefined) return undefined;
  // D-409 slice 4 — whom it reaches: every write a trigger's "Always allow" covers (D-402 ruling 10), or, for a
  // recipe a scheduled prompt started, this one.
  const writes = recipeStepWrites(input.recipe, input.deps, {
    automation: ownerAutomationTrigger(run.trigger.kind), ...(run.event !== undefined ? { event: run.event } : {}),
  })
    .filter((write) => write.offerable && (run.prompt_sha256 === undefined || write.op === op));
  const reach = recipeReachOf(writes);
  return {
    trigger: run.trigger,
    ...(run.door_contract_id !== undefined ? { door_contract_id: run.door_contract_id } : {}),
    recipe_id: input.recipe.recipe_id,
    recipe_sha256: input.recipe_sha256,
    op,
    // B6 — a recipe a scheduled prompt started: its AI started it and gave it its settings.
    ...(run.prompt_sha256 !== undefined || recipeAiSteps(input.recipe, input.deps).length > 0 ? { asks_ai: true as const } : {}),
    ...(run.prompt_sha256 !== undefined ? { prompt_sha256: run.prompt_sha256 } : {}),
    ...(reach.length > 0 ? { reach } : {}),
  };
};

/** D-409 — the steps whose write an AI decides, in a run the owner starts by hand (`aiDecidedWriteSteps`). Each
 *  step's action is read as the run will dispatch it, lowered: its risk from its manifest (a catalog op's from its
 *  operation), whom it reaches from the kernel registry (`kernelOpReach`). Fail closed: a step that cannot be
 *  lowered, a target the run decides, or an ingredient no manifest names is a write that reaches others; a pack's
 *  catalog op reaches others; a transform or a guard is no action. */
export const recipeAiDecidedWrites = (recipe: RecipeDefinition, deps: TriggerPreapprovalOpDeps): Set<string> => {
  const aiSteps = new Set(recipeAiSteps(recipe, deps));
  if (aiSteps.size === 0) return new Set();
  return aiDecidedWriteSteps(recipe, aiSteps, stepWriteOf(recipe, deps));
};

/** D-409 ruling 8 — the steps whose write only the owner sees and whose record no AI step picks: in the owner's
  *  automation they run without asking (`ownerOnlyWriteSteps`). D-348 A10, D-416 — `options.event`, a run an
  *  event starts: nor the words of what started it, nor what a step read from it. */
export const recipeOwnerOnlyWrites = (
  recipe: RecipeDefinition, deps: TriggerPreapprovalOpDeps, options?: CarryOptions,
): Set<string> =>
  ownerOnlyWriteSteps(recipe, new Set(recipeAiSteps(recipe, deps)), stepWriteOf(recipe, deps), options);

/** D-348 A10, D-416 — the arguments the words of what started a run picked, for one held step of a run `event`
 *  started, when only they made it ask: a write only the owner sees, free in the owner's automation but for them. Its
 *  ask says so and its card shows each one. None otherwise. */
export const recipeEventPickedArgs = (
  recipe: RecipeDefinition, deps: TriggerPreapprovalOpDeps, stepId: string, event: string,
): { readonly keys: readonly string[]; readonly all: boolean } => {
  const none = { keys: [], all: false };
  if (!recipeOwnerOnlyWrites(recipe, deps).has(stepId)) return none;
  if (recipeOwnerOnlyWrites(recipe, deps, { event }).has(stepId)) return none;
  return eventPickedArgsOfStep(recipe, stepId, event, stepWriteOf(recipe, deps));
};

/** D-348 §8 slice 2 — the ops that ask in a run `event` starts only because the words of what started it pick their
 *  record (A10, D-416): free in the owner's automation otherwise. Path 1's offer gives them that reason. */
export const recipeEventPickedOps = (
  recipe: RecipeDefinition, deps: TriggerPreapprovalOpDeps, event: string,
): Set<string> => {
  const plain = recipeOwnerOnlyWrites(recipe, deps);
  const started = recipeOwnerOnlyWrites(recipe, deps, { event });
  const ops = new Set<string>();
  for (const [id, step] of concreteSteps(recipe, deps)) {
    if (!plain.has(id) || started.has(id)) continue;
    const op = opOfConcreteStep(step, deps);
    if (op !== undefined) ops.add(op);
  }
  return ops;
};

/** D-409 slice 2 — the arguments of one step's action an AI step's output reaches, for its ask and its card
 *  (`aiWrittenArgsOfStep`); `all` when its whole argument object is one. None for a recipe that asks no AI. */
export const recipeAiWrittenArgs = (
  recipe: RecipeDefinition,
  deps: TriggerPreapprovalOpDeps,
  stepId: string,
): { readonly keys: readonly string[]; readonly all: boolean } =>
  aiWrittenArgsOfStep(recipe, new Set(recipeAiSteps(recipe, deps)), stepId);

/** Each step's action as the run will dispatch it, lowered (D-409): its risk from its manifest (a catalog op's from
 *  its operation), whom it reaches from the kernel registry. Fail closed: a step that cannot be lowered, a target the
 *  run decides, or an ingredient no manifest names is a write that reaches others; a pack's catalog op reaches
 *  others; a transform or a guard is no action. */
const stepWriteOf = (recipe: RecipeDefinition, deps: TriggerPreapprovalOpDeps) => {
  const concrete = concreteSteps(recipe, deps);
  const failClosed: StepWrite = { risk: 'write', reach: 'others' };
  return (step: Readonly<Record<string, unknown>>): StepWrite | undefined => {
    const lowered = concrete.get(step.id as string);
    if (lowered === undefined) return typeof step.op === 'string' || typeof step.ingredient === 'string' ? failClosed : undefined;
    const slug = lowered.ingredient;
    if (slug === undefined) return undefined;
    if (!fixed(slug)) return failClosed;
    const manifest = deps.manifestOf(slug) ?? null;
    if (manifest === null) return failClosed;
    if (isCatalogForm(manifest)) {
      const operation = (lowered.input as { operation?: unknown } | undefined)?.operation;
      const risk = fixed(operation) ? manifest.operations?.[operation]?.risk_tier : undefined;
      return { risk: isRiskTier(risk) ? risk : 'write', reach: 'others' };
    }
    const op = kernelOpForBackingSlug(slug);
    return { risk: isRiskTier(manifest.risk_tier) ? manifest.risk_tier : 'write', reach: op !== undefined ? kernelOpReach(op) : 'others' };
  };
};
