/** Step-cache seed parser — determines per-step caching eligibility and
 *  dependency schema at recipe-compile time.
 *
 *  Produces a `StepSeed` per step that the step-cache uses at execute
 *  time to compute cache keys without re-walking step JSON:
 *
 *    seed = {
 *      kind:       'transform' | 'ingredient' | 'guard' | 'unknown'
 *      cacheable:  boolean        // false for non-deterministic / side-effect steps
 *      sourceHash: string         // sha256 of canonical(step spec) — stable across runs
 *      refs:       RefPath[]      // every {{ns.path}} in the step, first-occurrence order
 *    }
 *
 *  At execute time, the step-cache resolves each `ref` against the live
 *  stores, canonical-hashes the resolved-values object, combines with
 *  `sourceHash` into a single cache key, and does one store lookup.
 *
 *  Cacheability (non-deterministic / side-effect gating):
 *    - transforms  → cacheable IFF name is on the pure allowlist
 *                    (time-dependent ones like is_past/date_diff are off)
 *    - ingredients → cacheable ONLY when the caller provides a manifest
 *                    lookup that reports read + non-action. The seed
 *                    parser is synchronous; async policy derivation
 *                    happens at wrap time (see `buildCachedStepRunner`
 *                    in execute.ts) — the parser just flags ingredient
 *                    steps as "candidate" and the cache wrapper makes
 *                    the final decision.
 *    - guards      → always cacheable (pure condition eval)
 *    - other/unknown → never cacheable
 */

import type { RecipeDefinition, RecipeStep } from '@recued/contracts';
import { collectRefs, stepType } from '@recued/contracts';
import { canonicalHash, canonicalize } from '@recued/cache';
import { withCardFormats } from './card-formats.js';

/** A single `{{ns.path}}` dependency — the execute-time resolver will
 *  walk `ns` + `path` in the live NamespaceStores to read the current
 *  value. Stored as parts to avoid re-parsing each lookup. */
export interface RefPath {
  ns: string;
  path: string;
}

/** Mirrors `StepType` from `@recued/contracts`. `'unknown'` covers
 *  condition blocks + any future step shape the engine doesn't yet
 *  recognize; those are always non-cacheable. */
export type StepKind = 'transform' | 'ingredient' | 'guard' | 'unknown';

export interface StepSeed {
  /** Stable step id (from step.id) — used for cross-recipe lookup keys
   *  when chaining across steps that share ids (rare but possible). */
  id: string;
  kind: StepKind;
  /** When false, the step is non-deterministic or has side effects and
   *  must never hit / write the step cache. Transforms are checked
   *  against the pure allowlist. Ingredients are a "candidate" — the
   *  cache wrapper gates them through `derivePolicy(manifest)` at
   *  execute time since the manifest isn't available synchronously. */
  cacheable: boolean;
  /** Only meaningful when kind === 'ingredient'. Distinguishes "cache
   *  is disabled up front" (e.g. transform on the deny list) from
   *  "cache depends on the manifest policy, decide later". */
  ingredientCandidate: boolean;
  /** SHA-256 of the canonical step spec. Part of the cache key. */
  sourceHash: string;
  /** Every `{{ns.path}}` ref the step reads, first-occurrence order. */
  refs: RefPath[];
}

/** Transforms whose output is a pure function of their resolved inputs.
 *  Anything NOT on this list is classified as non-deterministic — it's
 *  correctness-first (false negatives are fine; false positives break
 *  cache coherence). Time-dependent transforms are deliberately off:
 *  `is_past`, `is_future`, `date_diff` (with a `now` sentinel), `date_period`
 *  all read `Date.now()` implicitly. Callers that want those cached with a
 *  per-hour bucket can include a time bucket in the recipe's context
 *  before executeRecipe runs.
 *
 *  ⛔ So is `date_add`: its `date` accepts `"now"`, and "now" means the time
 *  THIS run reads it — what makes a `joined_at` / `logged_at` stamp true on
 *  every run. The key holds the word "now", not a time, so caching it replayed
 *  the first run's timestamp for 24 h (live, 2026-09-28: two participants
 *  added 10 s apart got a `joined_at` 12 min old; 269 such steps shipped). An
 *  author who wants a fixed time passes one in, and the steps downstream of it
 *  cache on the value itself. `date_format` / `date_parse` stay: neither reads
 *  the time (`"now"` is not a date to them). They do read the owner's ZONE, named
 *  or not, so it is in every key (`computeStepCacheKey`). */
const PURE_TRANSFORMS: ReadonlySet<string> = new Set([
  // Collection
  'filter', 'sort', 'map', 'reduce', 'unique', 'flatten', 'slice',
  'group_by', 'to_list', 'partition',
  // Object
  'merge', 'prefix_keys', 'pick', 'omit', 'rename', 'set', 'json_byte_length',
  'json_stringify', 'json_parse', 'utf8_byte_length', 'sha256',
  // String
  'lowercase', 'uppercase', 'trim', 'string_length', 'split', 'concat', 'replace', 'template',
  'truncate',
  // Numeric
  'round', 'clamp', 'to_number', 'math', 'weighted_score',
  // Date — `date_add` is NOT here (see above)
  'date_format', 'date_parse', 'event_when',
  // Logic
  'compare', 'coalesce', 'switch', 'all', 'any', 'count', 'default',
  'not', 'ternary', 'pluralize',
  // Privacy
  'hash_replace', 'hash_restore', 'redact',
  // Display
  'to_checklist', 'to_table', 'to_summary', 'to_csv',
  // Boolean
  'starts_with', 'ends_with',
  // Tier 2
  'find', 'pluck', 'sum', 'min_by', 'max_by', 'percent', 'join',
]);

/** `Sent {{step.sent_at:relative}}` prints "Sent 3 days ago", counted from the time it is read. ⛔ The key holds the date, not
 *  the day it is read on, so a text that said "today" said so again tomorrow, for as long as it was read daily (found
 *  2026-12-22; no shipped recipe has one in a sentence, and a reference alone prints the raw date). A transform that holds
 *  one is never cached. */
const RELATIVE_HINT = /:relative\s*\}\}/u;

/** A reference inside a reference, `{{config.names.{{config.who}}}}`: `collectRefs` finds neither of the two, so the key would
 *  be the same whoever `who` is. The validator refuses one; a recipe sent along with its run is not validated. Never kept. */
const NESTED_REF = /\{\{[^{}]*\{\{/u;

/** Prepare a step for sourceHash by folding in out-of-band fields the
 *  caller supplied — currently just `ingredient_version`. Kept as a
 *  stable chokepoint so the hash contract evolves in ONE place if we
 *  later need to add or strip fields.
 *
 *  `ingredientVersion`: when present, it's spliced into the hashed
 *  object under a reserved `__ingredient_version` key. This prevents
 *  stale cache hits after a manifest version bump (same slug, same
 *  step spec, but the ingredient's behavior changed). The pseudo-key
 *  never appears in the user-visible spec — it only shapes the hash. */
const normalizeStepForHash = (
  step: Record<string, unknown>,
  ingredientVersion?: string | number | null,
): unknown => {
  if (ingredientVersion != null && step.ingredient) {
    return { ...step, __ingredient_version: ingredientVersion };
  }
  // A card kept from before its values' formats counted is not this one.
  return step.transform === 'to_summary' ? withCardFormats(step) : step;
};

export interface AnalyzeStepOptions {
  /** Resolve an ingredient slug to its current manifest version. When
   *  provided, the version is folded into the step's sourceHash so a
   *  manifest bump (v1 → v2 with the same slug) produces a different
   *  cache key and retires stale entries without explicit invalidation.
   *
   *  Returns null / undefined when the slug is unknown — the seed
   *  falls back to hashing without a version, and the manifest-unknown
   *  path in the cache wrapper takes over at execute time. */
  getIngredientVersion?: (slug: string) => string | number | null | undefined;
}

/** Analyze one step and produce its seed. Runs at recipe-compile time
 *  (once per recipe install) — the result can be cached alongside the
 *  recipe's installed_hash and re-used on every execute. */
export const analyzeStep = async (
  step: RecipeStep,
  opts: AnalyzeStepOptions = {},
): Promise<StepSeed> => {
  const raw = step as Record<string, unknown>;
  const kind = stepType(raw) as StepKind;
  const id = (raw.id as string) ?? '';

  const refs = collectRefs(step);

  // Only fold in the manifest version for ingredient steps — transforms
  // and guards don't reference manifests.
  const ingredientVersion = kind === 'ingredient' && typeof raw.ingredient === 'string'
    ? opts.getIngredientVersion?.(raw.ingredient) ?? null
    : null;
  const sourceHash = await canonicalHash(normalizeStepForHash(raw, ingredientVersion));

  if (NESTED_REF.test(JSON.stringify(step))) {
    return { id, kind, cacheable: false, ingredientCandidate: false, sourceHash, refs };
  }

  let cacheable = false;
  let ingredientCandidate = false;
  if (kind === 'transform') {
    const name = raw.transform as string;
    // ⛔ A `map` is only as pure as the transform it applies to each row
    // (2026-10-07). `apply: "is_future"` or `apply: "date_diff"` to "now" read
    // the clock, and the key holds the rows, not the time: an event listed as
    // upcoming stayed upcoming after it began, for as long as the rows did not
    // change — and each hit slides the 24 h expiry. 48 shipped steps.
    const applied = name === 'map' ? raw.apply : undefined;
    cacheable = PURE_TRANSFORMS.has(name)
      && (applied === undefined || (typeof applied === 'string' && PURE_TRANSFORMS.has(applied)))
      && !RELATIVE_HINT.test(JSON.stringify(step));
  } else if (kind === 'guard') {
    cacheable = true;
  } else if (kind === 'ingredient') {
    // Policy gating happens at execute time (manifest-dependent). Flag
    // as a candidate so the wrapper knows to probe derivePolicy.
    cacheable = false;
    ingredientCandidate = true;
  }
  // 'unknown' (condition / future types) → cacheable: false

  return { id, kind, cacheable, ingredientCandidate, sourceHash, refs };
};

/** Analyze every step in a recipe. Seeds align to the input order
 *  (`seeds[i]` describes `steps[i]`). */
export const analyzeSteps = async (
  steps: RecipeStep[],
  opts: AnalyzeStepOptions = {},
): Promise<StepSeed[]> =>
  Promise.all(steps.map((s) => analyzeStep(s, opts)));

// ────────────────────────────────────────────────────────────────
// Cache-key composition
// ────────────────────────────────────────────────────────────────

/** Resolve every ref in a seed against the live stores and produce a
 *  canonical object of the resolved values. `step` namespace lookups
 *  walk upstream step outputs that have already been written.
 *
 *  Separated from the store walk so tests can feed synthetic values
 *  without threading full NamespaceStores. */
export interface DepResolver {
  resolve(ref: RefPath): unknown;
  /** The currency the recipe says its amounts are in (`currencyIn`); undefined when it says nothing. */
  currency?(): unknown;
}

/** What every step reads, whether it says so or not: a date step that names no `time_zone`, and a `{{…:date}}` in any text,
 *  use the owner's. ⛔ Left out of the key, a step printed the old day after the owner changed their time zone (2026-12-22). */
const OWNER_ZONE: RefPath = { ns: 'context', path: 'server.time_zone' };

/** Build the step cache key: `sha256(sourceHash + sha256(canonical(deps)))`.
 *  Content-addressable — two steps across different recipes with the
 *  SAME spec AND the same resolved dependency values produce the same
 *  key. That's what makes the cache universal. */
export const computeStepCacheKey = async (
  seed: StepSeed,
  resolver: DepResolver,
): Promise<string> => {
  // Order-preserve per `seed.refs`; duplicates were already removed by
  // collectRefs. Use the ref's `ns.path` as the object key so the
  // canonical hash is stable regardless of insertion order.
  const depValues: Record<string, unknown> = {};
  for (const ref of [OWNER_ZONE, ...seed.refs]) {
    depValues[`${ref.ns}.${ref.path}`] = resolver.resolve(ref);
  }
  // ⛔ A step writes amounts in the recipe's currency without a reference to it: "Pipeline: €12,000" read from an account in
  // euros would come back for one in dollars with the same total. A recipe that names no currency keeps the key it had.
  const currency = resolver.currency?.();
  if (currency !== undefined) depValues['metadata.currency'] = currency;
  const depsHash = await canonicalHash(depValues);
  // Prefix with a version tag so future key-format changes don't
  // silently collide with old entries. Stores will show orphan old-
  // format entries after an upgrade; LRU evicts them naturally.
  // v2 (2026-12-24): a v1 entry of a step that names a stored record sits under the key of "no such record", with what the
  // record said then. It would answer for the record once that is deleted.
  return `v2:step:${seed.sourceHash}:${depsHash}`;
};

/** Sanity helper for tests and the execute.ts integration: canonicalize
 *  a step without hashing, so callers can log the exact JSON that went
 *  into sourceHash when debugging a cache miss. Accepts the same
 *  ingredient-version hint as `analyzeStep` so the stringified form
 *  matches what the hasher actually sees. */
export const canonicalStepSpec = (
  step: RecipeStep,
  ingredientVersion?: string | number | null,
): string =>
  canonicalize(normalizeStepForHash(step as Record<string, unknown>, ingredientVersion));

// ────────────────────────────────────────────────────────────────
// Read fresh before a write
// ────────────────────────────────────────────────────────────────

/** Read fresh before a write — the step-cache rule for recipes that write.
 *
 *  Both cache tiers answer a read by its inputs — the key, the id — not by the
 *  state of the store, and a write clears nothing (D-103). So a recipe that
 *  checks the owner's records and then writes ("recorded already?", "is the
 *  task done?") could be answered with what an EARLIER run saw: recorded twice
 *  within a minute, it wrote a second note; moved to Done and straight back, a
 *  task stayed done (live drive, 2026-09-28).
 *
 *  🔑 THE RULE: in a recipe with any step that writes, every read of the owner's
 *  own records runs fresh — through both tiers — unless the step names its own
 *  `cache`, which stays the author's call. A recipe that only reads (a view, a
 *  briefing) keeps its cache. AI results and vendor reads are not the owner's
 *  records and keep theirs, so an apply still re-uses the answer its preview
 *  showed.
 *
 *  ⚠ A fresh read closes the cache's window, not a race: two runs that start
 *  together can still both read "not there" and both write. Only a check inside
 *  the write (an idempotency key, a compare-and-set) closes that.
 *
 *  The host classifies the steps (`ExecutionContext.stepEffect`) — it holds the
 *  manifests that say what each step does. */

/** What a step does to the owner's records, as the host reads its manifest:
 *  `write` changes something (or cannot be named until it runs); `own_read`
 *  reads the owner's own records; `other` is everything else — transforms, AI,
 *  vendor reads. */
export type StepEffect = 'write' | 'own_read' | 'other';

/** The ids of the steps this run reads fresh: every `own_read` step without a
 *  `cache` of its own, when any step of the recipe writes — else none. */
export const readFreshStepIds = (
  recipe: Pick<RecipeDefinition, 'steps' | 'prefetch_steps' | 'trigger_steps'>,
  classify: (step: RecipeStep) => StepEffect,
): ReadonlySet<string> => {
  const steps = [
    ...(recipe.trigger_steps ?? []),
    ...(recipe.prefetch_steps ?? []),
    ...(recipe.steps ?? []),
  ] as RecipeStep[];
  const effects = steps.map((step) => ({ step, effect: classify(step) }));
  if (!effects.some(({ effect }) => effect === 'write')) return new Set();
  return new Set(
    effects
      .filter(({ step, effect }) =>
        effect === 'own_read' && (step as { cache?: unknown }).cache === undefined)
      .map(({ step }) => step.id),
  );
};
