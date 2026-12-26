/**
 * § 7 auto-PII APPLICATION (reactive-design § 7 follow-on) — turn the trace's
 * injection plan into a rewritten recipe.
 *
 * Two mechanisms, both reusing the D-167 alias substrate end-to-end:
 *
 *   1. `llm.pii_fields` INJECTION (the plan's `injections`): merge the derived
 *      tag map into the ai-step's input. The executor's own
 *      alias→call→restore round-trip handles everything (single AND batch
 *      mode); downstream steps see real values — fully transparent.
 *
 *   2. BRACKET SYNTHESIS for the plan's gaps: insert the `pii-protect` /
 *      `pii-restore` bracket the author would have written (§ 7: "auto-injects
 *      the bracket"). One `pii-protect` step before the ai-step over every
 *      tainted value its payload reads, each under a name of its own; the
 *      payload refs rewritten into its `.aliased` output; one `pii-restore`
 *      after the ai-step, and every DOWNSTREAM reference to the ai-step
 *      rewired to its `.restored` — so later steps observe the same values
 *      they would have seen without the bracket (zero-failure-restore
 *      invariant; restore passes unknown values through verbatim).
 *
 * What hides a value depends on what it is (`piiTagsFor`). A value that is a
 * name, an address, a number is replaced whole. A text with one in it is looked
 * through instead (`content`), or a line made of a sender and a subject would
 * reach the AI as one stand-in, with nothing left to read. What to look for in
 * it is `known`: every name the steps so far have read (`finding.told`).
 *
 * CONTENT-only findings are bracketed too (owner ruling, 2026-10-05): a
 * `content` tag hides the identifiers told by the same protect step's tags
 * plus — on a server — the warehouse's known contacts and every email in the
 * text (D-316 amendment), so it is no longer decorative. Such a bracket is
 * kept only if it covers EVERY content path the step receives — claiming
 * "auto-protected" over a half-tagged body would be a false reassurance —
 * and the finding's info line still says what a content tag cannot hide.
 *
 * "No harm done" is enforced MECHANICALLY, not by hope:
 *   - per-finding verification: after a candidate bracket is applied the
 *     trace re-runs; the bracket is kept only if the target finding's
 *     uncovered identifier set is now empty AND no other finding's verdict
 *     regressed AND no new flow opacity appeared — otherwise it rolls back
 *     and the finding lands in `residual`. What no protection around the step
 *     can get to (`isBeyondHiding`: a name that is the name of a field, or part
 *     of a longer word) may be left, and `AppliedPiiBracket.left` says so: half
 *     the names hidden and the owner told is better than none hidden;
 *   - a final `parseRecipe` gate: if the rewritten recipe carries more
 *     error-severity issues than the original, every bracket rolls back
 *     (injections are re-checked alone, then dropped too if still failing);
 *   - synthesized protect steps cannot introduce runtime failures: their
 *     tags are static `{ path, kind }` literals over the 9-kind enum (the
 *     only `pii-protect` throw path), and protect/restore pass null /
 *     unexpected shapes through unchanged, so a skipped ai-step or an
 *     absent upstream value degrades exactly like the unbracketed recipe.
 *
 * The rewrite is DETERMINISTIC (ids derived from the ai-step id, no
 * clock/randomness), so re-deriving from the same stored recipe + classifier
 * yields byte-identical output — execution-time application is stable across
 * runs, resumes, and held-action identity hashing. It is also IDEMPOTENT by
 * construction: tracing an already-rewritten recipe yields protected
 * verdicts, an empty plan, and `changed: false`.
 *
 * Degrade-to-flag boundaries (each lands in `residual` with an outcome):
 *   - an ai-step in a loop that reads what would be hidden in an entry for
 *     something else too, a condition say → `no_bracketable_source`. Else the
 *     list it goes through is what the protect step holds;
 *   - nothing in it but what is beyond hiding: the KEYS of what a step gave
 *     (`group_by` a sender, with no `aggregate`), a first and a last name put
 *     into one text with nothing between → `out_of_reach`;
 *   - ai-step outside the sequential `steps` array (prefetch/trigger phases
 *     don't guarantee in-array ordering) → `unsupported_position`;
 *   - a `{{context.recipe.<ai_step>}}` prior-run continuity reference
 *     anywhere in the recipe (the engine snapshots the RAW step output —
 *     aliased text whose ledger dies with the run), or a later step that takes
 *     every result at once (`{{step}}`), this raw one among them →
 *     `continuity_reference`;
 *   - the ai-step's own `fail_on` reading its own output (it evaluates
 *     BEFORE the restore step) → `self_referential_fail_on`; the same for its
 *     own `stop_when` → `self_referential_stop_when`.
 *
 * Checkpoint pause/resume across the bracket (the former known edge) is
 * CLOSED by the pii-ledger-in-checkpoint substrate: a preflight pause
 * serializes the run's `PiiLedgerStore` onto `Checkpoint.pii_ledgers`, and
 * resume hydrates the fresh process's store from it, so `step.<protect>.
 * ledger_handle` strings carried in `step_state` resolve and the post-ai
 * restore returns REAL values. Shared with authored brackets — one substrate
 * heals both. (Legacy snapshot-free checkpoints keep the old degrade:
 * aliases — never raw PII — pass through downstream.)
 *
 * CONTRACT: trusts input like `tracePiiFlow` — never throws on malformed
 * recipes; run `validateRecipe` first if correctness matters. Pure — no IO.
 */

import {
  deriveAutoPiiFieldInjections,
  isBeyondHiding,
  isOfItem,
  piiTagsFor,
  refsIn,
  tracePiiFlow,
} from '@recued/contracts';
import type {
  EntityFieldPrivacy,
  PiiEgressFinding,
  PiiEgressVerdict,
  PiiFieldInjection,
  PiiInjectionGap,
  PiiSourceClassifier,
  RecipeDefinition,
  RecipePiiTrace,
} from '@recued/contracts';
import { parseRecipe } from './parse.js';

/* ──────────────── Result shapes ──────────────── */

/** One value of the payload that the protect step holds. */
export interface AppliedPiiBracketSource {
  /** The payload ref (`step.contacts_raw`). */
  ref: string;
  /** Path in that value → kind, `''` being the value itself. */
  fields: Readonly<Record<string, EntityFieldPrivacy>>;
}

export interface AppliedPiiBracket {
  /** The ai-step the bracket protects. */
  step_id: string;
  slug: string;
  sources: readonly AppliedPiiBracketSource[];
  /** The steps whose names, addresses and numbers are looked for in the texts among `sources`. */
  told: readonly string[];
  /** Where one may still reach the AI: the places beyond hiding (`isBeyondHiding`). */
  left: PiiEgressFinding['uncovered'];
  protect_step_id: string;
  /** What downstream refs read. */
  restore_step_id: string;
}

export type AutoPiiResidualOutcome =
  /** Nothing to wrap: the payload reads the entry of the step's own loop, and
   *  so does something else of the step (`PiiEgressFinding.loop`). */
  | 'no_bracketable_source'
  /** All there is to hide is beyond hiding: the name of a field, or part of a
   *  longer word (`isBeyondHiding`). */
  | 'out_of_reach'
  /** The ai-step is not in the sequential `steps` array. */
  | 'unsupported_position'
  /** A `{{context.recipe.<step>}}` continuity ref reads this ai-step's
   *  prior-run output — bracketing would persist un-restorable aliases. Or a
   *  later step takes every result at once (`{{step}}`), this one's among them. */
  | 'continuity_reference'
  /** The ai-step's own `fail_on` reads its own output — that condition
   *  evaluates BEFORE the synthesized restore, so it would observe aliased
   *  echoes where the original observed raw text. */
  | 'self_referential_fail_on'
  /** The same, for the ai-step's own `stop_when`: it too is checked right after
   *  the step, before the restore, and would decide whether the run goes on from
   *  aliased echoes. */
  | 'self_referential_stop_when'
  /** The step declares a non-static `llm.pii_fields` (a `{{ref}}`) the
   *  injection must not clobber. */
  | 'declaration_conflict'
  /** The candidate rewrite failed the re-trace / parse verification gate
   *  and was rolled back. */
  | 'verification_failed';

export interface AutoPiiResidual {
  step_id: string;
  slug: string;
  /** Why `llm.pii_fields` injection could not cover it (the plan's gap).
   *  Absent for injection-side residuals (`declaration_conflict`). */
  gap_reason?: PiiInjectionGap['reason'];
  /** Why bracket synthesis did not cover it either. */
  outcome: AutoPiiResidualOutcome;
}

export interface AutoPiiApplication {
  /** The rewritten recipe — the INPUT object (unchanged, same reference)
   *  when nothing applied; a deep clone otherwise. */
  recipe: RecipeDefinition;
  changed: boolean;
  injections: readonly PiiFieldInjection[];
  brackets: readonly AppliedPiiBracket[];
  residual: readonly AutoPiiResidual[];
  /** The trace of the ORIGINAL recipe (callers surface findings from it). */
  trace: RecipePiiTrace;
}

/* ──────────────── Internals ──────────────── */

type Rec = Record<string, unknown>;

const asRecord = (v: unknown): Rec | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : null;

/** What an ai-step sends: its `input`, or the `args` of a `core.ai.*` step. A run gets here with the second made the first; what
 *  an install or a save tells is made from the recipe as it is written. */
const payloadOf = (step: Rec): Rec | null => asRecord(step.input) ?? asRecord(step.args);

/** Recipes are JSON documents — a JSON round-trip is a faithful deep clone
 *  and preserves key order (determinism). */
const deepClone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const VERDICT_RANK: Record<PiiEgressVerdict, number> = {
  clean: 0,
  protected_alias: 1,
  protected_declared: 1,
  content_reaches_llm: 2,
  pii_untraced: 3,
  pii_reaches_llm: 4,
};

const hasIdentifierLeak = (f: PiiEgressFinding): boolean =>
  f.uncovered.some((u) => u.kinds.some((k) => k !== 'content'));

/** What a protection around the step could hide and does not. */
const stillToHide = (f: PiiEgressFinding): PiiEgressFinding['uncovered'] => f.uncovered.filter((u) => !isBeyondHiding(u.path));

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The exact-ref pattern the engine's resolver matches: `{{ref}}` /
 *  `{{ref:format}}` with optional padding. Capture keeps the format hint. */
const refPattern = (ref: string): RegExp =>
  new RegExp(`\\{\\{\\s*${escapeRegExp(ref)}\\s*(:[a-zA-Z_]+)?\\s*\\}\\}`, 'g');

/** Replace every `{{ref}}` occurrence in a JSON value tree. */
const rewriteRef = (v: unknown, re: RegExp, newRef: string): unknown => {
  if (typeof v === 'string') {
    return v.replace(re, (_m, hint: string | undefined) => `{{${newRef}${hint ?? ''}}}`);
  }
  if (Array.isArray(v)) return v.map((el) => rewriteRef(el, re, newRef));
  const rec = asRecord(v);
  if (rec) {
    const out: Rec = {};
    for (const [k, val] of Object.entries(rec)) out[k] = rewriteRef(val, re, newRef);
    return out;
  }
  return v;
};

/** Rewire every `{{step.<aiId>…}}` reference (any selection, any format
 *  hint, token-boundary safe) onto the restore step's `.restored` view. */
const rewireStepRef = (v: unknown, aiId: string, restoredRef: string): unknown => {
  const re = new RegExp(`\\{\\{(\\s*)step\\.${escapeRegExp(aiId)}(?=[.:\\s}])`, 'g');
  const walk = (x: unknown): unknown => {
    if (typeof x === 'string') return x.replace(re, (_m, pad: string) => `{{${pad}${restoredRef}`);
    if (Array.isArray(x)) return x.map(walk);
    const rec = asRecord(x);
    if (rec) {
      const out: Rec = {};
      for (const [k, val] of Object.entries(rec)) out[k] = walk(val);
      return out;
    }
    return x;
  };
  return walk(v);
};

const mintId = (base: string, taken: Set<string>): string => {
  let id = base;
  let n = 1;
  while (taken.has(id)) {
    n += 1;
    id = `${base}_${n}`;
  }
  taken.add(id);
  return id;
};

const allStepIds = (recipe: Rec): Set<string> => {
  const ids = new Set<string>();
  for (const key of ['prefetch_steps', 'steps', 'trigger_steps'] as const) {
    const arr = recipe[key];
    if (!Array.isArray(arr)) continue;
    for (const s of arr) {
      const rec = asRecord(s);
      if (rec && typeof rec.id === 'string') ids.add(rec.id);
    }
  }
  return ids;
};

const findStep = (
  recipe: Rec,
  stepId: string,
): { where: 'prefetch_steps' | 'steps' | 'trigger_steps'; index: number; step: Rec } | null => {
  for (const key of ['prefetch_steps', 'steps', 'trigger_steps'] as const) {
    const arr = recipe[key];
    if (!Array.isArray(arr)) continue;
    for (let i = 0; i < arr.length; i++) {
      const rec = asRecord(arr[i]);
      if (rec && rec.id === stepId) return { where: key, index: i, step: rec };
    }
  }
  return null;
};

/** Tags as `pii-protect` takes them, always in the same order. */
const tagList = (tags: Readonly<Record<string, EntityFieldPrivacy>>): Array<{ path: string; kind: EntityFieldPrivacy }> =>
  Object.entries(tags).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([path, kind]) => ({ path, kind }));

/** Whether something reads what a step gives, by its own name or with everything else in the store it stands in. */
const reads = (value: unknown, ...name: readonly string[]): boolean =>
  refsIn(value).some(({ ns, path }) => [ns, ...(path === '' ? [] : path.split('.'))].every((seg, i) => name[i] === undefined || seg === name[i]));

/** Bare `step.<aiId>[.path]` rewiring for output section sources — the one
 *  recipe surface that holds step paths WITHOUT mustache braces (the engine
 *  wraps `source` itself at render time). Covers canonical `output.render` and
 *  legacy `output.sidebar`. */
const rewireBareSources = (output: unknown, aiId: string, restoredRef: string): unknown => {
  const exact = `step.${aiId}`;
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    const rec = asRecord(x);
    if (!rec) return x;
    const out: Rec = {};
    for (const [k, val] of Object.entries(rec)) {
      out[k] =
        k === 'source' && typeof val === 'string'
        && (val === exact || val.startsWith(`${exact}.`))
          ? `${restoredRef}${val.slice(exact.length)}`
          : walk(val);
    }
    return out;
  };
  return walk(output);
};

/** Verification gate: every identifier of the target finding covered that can
 *  be, nobody else regressed, no new flow opacity. */
const verifyBracket = (
  prev: RecipePiiTrace,
  next: RecipePiiTrace,
  targetStepId: string,
  contentOnly: boolean,
): boolean => {
  const target = next.findings.find((f) => f.step_id === targetStepId);
  if (!target || stillToHide(target).some((u) => u.kinds.some((k) => k !== 'content')) || target.untraced) return false;
  // A content-only bracket has nothing else to show for itself: it must cover
  // every content path, or the summary would call a half-tagged body protected.
  if (contentOnly && stillToHide(target).length > 0) return false;
  if (next.untraced_steps.length > prev.untraced_steps.length) return false;
  for (const nf of next.findings) {
    if (nf.step_id === targetStepId) continue;
    const pf = prev.findings.find((f) => f.step_id === nf.step_id);
    if (!pf) return false; // a new finding — fail closed
    if (VERDICT_RANK[nf.verdict] > VERDICT_RANK[pf.verdict]) return false;
  }
  return true;
};

const errorCount = (recipe: unknown): number =>
  parseRecipe(recipe).issues.filter((i) => i.severity === 'error').length;

/* ──────────────── The application ──────────────── */

export const applyAutoPiiProtection = (
  input: unknown,
  classifier?: PiiSourceClassifier,
): AutoPiiApplication => {
  const trace = tracePiiFlow(input, classifier);
  const plan = deriveAutoPiiFieldInjections(trace);
  const original = input as RecipeDefinition;
  const unchanged: AutoPiiApplication = {
    recipe: original,
    changed: false,
    injections: [],
    brackets: [],
    residual: [],
    trace,
  };
  const rec = asRecord(input);
  if (!rec) return unchanged;
  if (plan.injections.length === 0 && plan.gaps.length === 0) return unchanged;

  const work = deepClone(rec);
  const injections: PiiFieldInjection[] = [];
  const brackets: AppliedPiiBracket[] = [];
  const residual: AutoPiiResidual[] = [];

  // ── 1. llm.pii_fields injections (executor-internal, position-free) ──
  for (const inj of plan.injections) {
    const loc = findStep(work, inj.step_id);
    const inputRec = loc ? payloadOf(loc.step) : null;
    if (!loc || !inputRec) continue; // malformed — trace already trusted input
    const existing = inputRec['llm.pii_fields'];
    const authored = asRecord(existing);
    if (existing !== undefined && existing !== null && !authored) {
      // a `{{ref}}` / non-map declaration — never clobber the author's hand
      residual.push({
        step_id: inj.step_id,
        slug: inj.slug,
        outcome: 'declaration_conflict',
      });
      continue;
    }
    // The author's kind wins on a path collision (plan contract).
    inputRec['llm.pii_fields'] = { ...inj.fields, ...(authored ?? {}) };
    injections.push(inj);
  }

  // ── 2. Bracket synthesis for the gaps (identifier leaks; content-only too) ──
  const gapByStep = new Map(plan.gaps.map((g) => [g.step_id, g]));
  let currentTrace = injections.length > 0 ? tracePiiFlow(work, classifier) : trace;

  for (const gap of plan.gaps) {
    // Of the recipe as it is now: a bracket before this one moves what this step reads to its restored view.
    const finding = currentTrace.findings.find((f) => f.step_id === gap.step_id);
    if (!finding) continue;
    const fail = (outcome: AutoPiiResidualOutcome): void => {
      residual.push({ step_id: gap.step_id, slug: gap.slug, gap_reason: gap.reason, outcome });
    };
    if (gap.reason === 'untraced') {
      fail('no_bracketable_source');
      continue;
    }
    // A content-only finding is bracketed too (D-316 amendment), under the
    // stricter full-coverage check below.
    const contentOnly = !hasIdentifierLeak(finding);
    const loc = findStep(work, gap.step_id);
    if (!loc) continue;
    if (loc.where !== 'steps') {
      fail('unsupported_position');
      continue;
    }
    const later = [...(work.steps as unknown[]).slice(loc.index + 1), work.output];
    if (reads(work, 'context', 'recipe', gap.step_id) || refsIn(later).some(({ ns, path }) => ns === 'step' && path === '')) {
      fail('continuity_reference');
      continue;
    }
    if (reads(loc.step.fail_on, 'step', gap.step_id)) {
      fail('self_referential_fail_on');
      continue;
    }
    if (reads(loc.step.stop_when, 'step', gap.step_id)) {
      fail('self_referential_stop_when');
      continue;
    }

    // Each value of the payload once, however often it is read. For what it reads of the entry of its own loop, the list.
    const { loop } = finding, ofSteps = finding.sources.filter(({ ref }) => !isOfItem(ref));
    if (finding.sources.length === 0 || (ofSteps.length < finding.sources.length && loop === undefined)) {
      fail('no_bracketable_source');
      continue;
    }
    const byRef = new Map([...ofSteps, ...(loop ? [loop] : [])].map(({ ref, profile }) => [ref, profile]));

    // ── Candidate rewrite on a clone of the working recipe ──
    const candidate = deepClone(work);
    const steps = candidate.steps as unknown[];
    const aiStep = steps[loc.index] as Rec;
    const aiInput = payloadOf(aiStep);
    if (!aiInput) {
      fail('no_bracketable_source');
      continue;
    }
    const taken = allStepIds(candidate);
    const pid = mintId(`${gap.step_id}_pii_protect`, taken);
    const rid = mintId(`${gap.step_id}_pii_restore`, taken);

    const names = new Set<string>();
    const data: Rec = {};
    let tags: Record<string, EntityFieldPrivacy> = {};
    for (const [ref, profile] of byRef) {
      const name = mintId(ref.replace(/^step\./, '').replace(/\W+/g, '_'), names);
      data[name] = `{{${ref}}}`;
      tags = { ...tags, ...piiTagsFor(name, profile) };
      for (const key of new Set(ofSteps.filter((s) => s.ref === ref).map((s) => s.input_key))) {
        aiInput[key] = rewriteRef(aiInput[key], refPattern(ref), `step.${pid}.aliased.${name}`);
      }
      if (ref === loop?.ref) aiStep.foreach = `{{step.${pid}.aliased.${name}}}`;
    }
    const told = Object.keys(finding.told);
    steps.splice(loc.index + 1, 0, {
      id: rid, transform: 'pii-restore', data: `{{step.${gap.step_id}}}`, ledger_handle: `{{step.${pid}.ledger_handle}}`,
    });
    steps.splice(loc.index, 0, {
      id: pid,
      transform: 'pii-protect',
      data,
      fields: tagList(tags),
      ...(told.length > 0 ? { known: {
        data: Object.fromEntries(told.map((id) => [id, `{{step.${id}}}`])),
        fields: tagList(Object.assign({}, ...told.map((id) => piiTagsFor(id, finding.told[id]!)))),
      } } : {}),
    });

    // Rewire downstream consumers (later steps + every non-step top-level
    // field) onto the restored view.
    const restoredRef = `step.${rid}.restored`;
    for (let i = loc.index + 3; i < steps.length; i++) {
      steps[i] = rewireStepRef(steps[i], gap.step_id, restoredRef);
    }
    for (const [key, value] of Object.entries(candidate)) {
      if (key === 'steps' || key === 'prefetch_steps' || key === 'trigger_steps') continue;
      candidate[key] = rewireStepRef(value, gap.step_id, restoredRef);
    }
    // Output section sources hold BARE `step.X` paths (no braces).
    if (candidate.output !== undefined) {
      candidate.output = rewireBareSources(candidate.output, gap.step_id, restoredRef);
    }

    // ── Verify or roll back ──
    const nextTrace = tracePiiFlow(candidate, classifier);
    if (!verifyBracket(currentTrace, nextTrace, gap.step_id, contentOnly)) {
      fail('verification_failed');
      continue;
    }
    const left = nextTrace.findings.find((f) => f.step_id === gap.step_id)!.uncovered;
    if (JSON.stringify(left) === JSON.stringify(finding.uncovered)) {
      fail('out_of_reach');
      continue;
    }
    Object.assign(work, candidate);
    currentTrace = nextTrace;
    brackets.push({
      step_id: gap.step_id,
      slug: gap.slug,
      sources: [...byRef].map(([ref, profile]) => ({ ref, fields: piiTagsFor('', profile) })),
      told,
      left,
      protect_step_id: pid,
      restore_step_id: rid,
    });
  }

  if (injections.length === 0 && brackets.length === 0) {
    return { ...unchanged, residual };
  }

  // ── 3. Final parse gate — the rewrite must not add error-severity issues ──
  if (errorCount(work) > errorCount(rec)) {
    if (brackets.length > 0) {
      // Drop every bracket, keep injections (re-derived on a fresh clone).
      const fallback = deepClone(rec);
      for (const inj of injections) {
        const loc = findStep(fallback, inj.step_id);
        const inputRec = loc ? payloadOf(loc.step) : null;
        if (!loc || !inputRec) continue;
        const authored = asRecord(inputRec['llm.pii_fields']);
        inputRec['llm.pii_fields'] = { ...inj.fields, ...(authored ?? {}) };
      }
      for (const b of brackets) {
        const reason = gapByStep.get(b.step_id)?.reason;
        residual.push({
          step_id: b.step_id,
          slug: b.slug,
          ...(reason !== undefined ? { gap_reason: reason } : {}),
          outcome: 'verification_failed',
        });
      }
      brackets.length = 0;
      if (injections.length > 0 && errorCount(fallback) <= errorCount(rec)) {
        return {
          recipe: fallback as unknown as RecipeDefinition,
          changed: true,
          injections,
          brackets: [],
          residual,
          trace,
        };
      }
    }
    // Injections alone still fail (or nothing left) — apply nothing.
    return { ...unchanged, residual };
  }

  return {
    recipe: work as unknown as RecipeDefinition,
    changed: true,
    injections,
    brackets,
    residual,
    trace,
  };
};
