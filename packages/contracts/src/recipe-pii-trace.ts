/**
 * Auto-PII static flow trace (reactive-design § 7 — option B, install-time).
 *
 * A recipe is a static, typed DAG wired by `{{step.X.field}}` refs, so whether
 * a PII-classified source field's VALUE survives the transform graph into an
 * LLM-bound input is statically decidable: walk the steps in declaration
 * order, give every step output a taint profile (dot-path → privacy kinds),
 * propagate through a per-transform PII-flow rule (closed set — every entry in
 * `TRANSFORM_SCHEMAS` has a rule; the exhaustiveness test lives beside the
 * schemas), and judge each `ai-*` step's model-bound inputs.
 *
 * Corpus calibration (2026-06-10, 165 community recipes): 54 recipes carry 64
 * ai-steps; the rule set below traces ALL of them — zero flow-opacity. The
 * judged split: 43 clean (aggregates/derived metrics — the trace PROVES no PII
 * flows), 4 protected by the legacy bare-name hash bracket, 3 protected by
 * authored `pii-protect`, 7 content-only, 7 identifier leaks. Two author traps
 * the trace catches that eyeballing missed: a path-form legacy declaration
 * (`contacts[].email`) that `hash_replace`'s bare-name matcher can never honor
 * (silent no-op — full contact PII egressed), and partial coverage (names
 * tagged, `company` forgotten).
 *
 * Classification is INJECTED (`PiiSourceClassifier`), not embedded: the server
 * builds it from the shipped canonical privacy schemas (`MetaField.privacy`,
 * D-167) + curated kernel tables; this module owns only the flow algebra.
 * Classification-ABSENT sources read clean — matching the chat-mode posture
 * (only tagged fields alias; curation is the lever). `pii_untraced` means the
 * FLOW could not be followed (a transform without a rule, a foreach item the
 * walker cannot bind), never "fields lack tags" — flow opacity propagates as
 * taint and fails closed into the verdict.
 *
 * CONTRACT: trusts input like `analyzeRecipe` / `deriveRecipeTargeting` —
 * never throws on malformed recipes; run `validateRecipe` first if
 * correctness matters. Pure — no IO, no dynamic registries (the one lookup,
 * `kernelOpBackingSlug`, is a compile-time-const kernel-op map).
 */

import { isBatchCapableAISlug } from './ai-batch.js';
import { startsUnspacedWord } from './common-words.js';
import { stripCorePrefix } from './core-pack.js';
import { CANONICAL_SYSTEM_FIELDS } from './canonical-record.js';
import { kernelOpBackingSlug } from './kernel-op-registry.js';
import { applyValueParam, readElementText } from './map-element.js';
import { ENTITY_FIELD_PRIVACY_KINDS } from './pii-alias.js';
import type { EntityFieldPrivacy } from './pii-alias.js';
import { refsIn, refsInJson } from './resolve.js';
import { hasInterpolation, isRef } from './values.js';

/* ──────────────── Taint model ──────────────── */

/**
 * One taint kind flowing through the graph:
 *   - a raw `EntityFieldPrivacy` kind — the classified PII value is present. An identifier kind alone says that the value IS
 *     one (a name, or what was made of a name); beside `content`, that it is a text, or a thing not followed further, with
 *     one somewhere in it. The two are hidden differently: the first is replaced whole, the second looked through, or the AI
 *     would get one stand-in for a whole letter;
 *   - `alias:<kind>` — the value descends from `pii-protect.aliased` /
 *     `hash_replace.data` and is in ALIAS SPACE (safe for egress, restorable);
 *   - `untraced` — flow opacity: a construct the walker has no rule for sits
 *     upstream. Propagates like content and fails the egress verdict closed.
 */
export type PiiTaintKind = EntityFieldPrivacy | `alias:${EntityFieldPrivacy}` | 'untraced';

const IDENTIFIER_KIND_ORDER: readonly EntityFieldPrivacy[] = ENTITY_FIELD_PRIVACY_KINDS;

/** Taint profile of one value: dot-path → kinds. `''` = the value itself
 *  carries the kinds (scalar, or a string the kinds were baked into).
 *
 *  A `[]` path segment marks a LIST boundary (`'[].email'` = each element's
 *  email; `'messages.[].from'` = each element of the `messages` field). The
 *  boundary is load-bearing for runtime honesty in two directions:
 *    - a `{{step.x.email}}` ref into a list resolves UNDEFINED at runtime
 *      (the engine's dot-walk indexes arrays only by NUMERIC segment), so
 *      the trace must not flow taint through a non-numeric ref segment that
 *      meets a `[]` boundary;
 *    - a tag (`llm.pii_fields`, `pii-protect`) crosses it by writing it:
 *      `messages.[].from` tags each element's. In the executor's per-element
 *      BATCH pass over a top-level list, and in `pii-protect` over one, tag
 *      paths are item-relative. */
export type PiiPathProfile = Readonly<Record<string, readonly PiiTaintKind[]>>;

/** The list-boundary path segment (see `PiiPathProfile`). */
export const PII_LIST_SEGMENT = '[]';

/** The value under a key that the data names, not the recipe: `group_by` without `aggregate` gives one list for each value of
 *  its field. A reference reads it by whatever key it names. */
const ANY_KEY = '{}';
/** The text of such a key itself, which can be a name or an address too: `group_by` over `from`. */
const KEY_TEXT = '{key}';
/** A dot inside a field's name (`set` with `field: "copy.email"`, `prefix_keys` with `"reply."`). A reference and a tag both
 *  walk at a dot, so neither reaches a field called that, and here its name is one segment: `copy․email`. */
const DOT_IN_NAME = '\u2024';
/** What a look through a text passes over, always the last segment. A name with a letter, a digit or one of `_ - . @` right
 *  beside it, which the look takes for one longer word (`tag/{{step.mail.from}}__x`), or that was cut in two; an id, which
 *  may be digits alone and is left then, as any number is; and the name of a field in a thing that is not followed further.
 *  Only a tag that replaces the whole value hides one of these. */
const UNSEEN = '{unseen}';
/** The one kind that hides a place: a value that is a name, an address or a number is replaced whole, by the strongest it can
 *  be; a text with one in it is looked through. */
const piiTagKind = (kinds: readonly EntityFieldPrivacy[]): EntityFieldPrivacy =>
  (kinds.includes('content') ? 'content' : kinds[0] ?? 'content');

/** The tags that hide everything a value carries, `at` being where it stands ('' for the value itself). What is under a key
 *  that no tag can name is looked through from there up. */
export const piiTagsFor = (at: string, places: PiiPathProfile): Record<string, EntityFieldPrivacy> => {
  const tags: Record<string, EntityFieldPrivacy> = {};
  for (const [path, kinds] of Object.entries(places)) {
    const segs = [at, path].filter((part) => part !== '').join('.').split('.'), stop = segs.findIndex(isOutOfReach);
    const tag = (stop < 0 ? segs : segs.slice(0, stop)).join('.');
    tags[tag] = stop < 0 ? piiTagKind(IDENTIFIER_KIND_ORDER.filter((k) => kinds.includes(k))) : tags[tag] ?? 'content';
  }
  return tags;
};

/** Where a new field goes. A name that is a number is read like a list's place, and tagged unlike one: it is any key then. */
const segmentOf = (name: string): string => (isNumericSegment(name) ? ANY_KEY : name.replaceAll('.', DOT_IN_NAME));

/** Whether a segment counts into a list, as `walkPath` and `getField` read it: what `Number` takes, an empty one included. */
const isNumericSegment = (seg: string): boolean => !Number.isNaN(Number(seg));

/** A place in a list: any (`[]`), or one the recipe wrote out (`0`, `1`). */
const isEntry = (seg: string): boolean => seg === PII_LIST_SEGMENT || isNumericSegment(seg);

/** Whether no tag names what is under this segment: a key the data names, or its text, or a name with a dot in it. */
const isOutOfReach = (seg: string): boolean => seg === ANY_KEY || isPassedOver(seg) || seg.includes(DOT_IN_NAME);

/** Whether a look through what it is in does not find it either. */
const isPassedOver = (seg: string): boolean => seg === KEY_TEXT || seg === UNSEEN;

/** Whether a place of a finding is one that no protection put around the AI step gets to: the value has to be hidden before
 *  it becomes the name of a field, or part of a longer word. */
export const isBeyondHiding = (path: string): boolean => path.split('.').some(isPassedOver);

/** A place of a finding as a message names it. */
export const piiPlaceText = (path: string): string =>
  path.split('.').filter((seg) => seg !== UNSEEN).join('.').replaceAll(DOT_IN_NAME, '.');

/** Classification lookup for semantic step outputs (ingredient / catalog-op
 * reads and, when curated, model-output shapes). Returns the output taint
 * profile for a step, or undefined for "no classified PII" (the chat-mode
 * untagged posture). An AI step's classified output is applied only after its
 * own egress verdict, so it taints downstream consumers without retroactively
 * changing the call that produced it. Paths in the returned profile use raw
 * `EntityFieldPrivacy` kinds only. `input` is what the step is given, as its
 * author wrote it: a step that answers with whichever kind of record it was
 * asked for is told apart by it. */
export type PiiSourceClassifier = (step: {
  readonly ingredient?: string;
  readonly op?: string;
  readonly input?: Readonly<Record<string, unknown>>;
}) => PiiPathProfile | undefined;

/* ──────────────── Egress findings ──────────────── */

export type PiiEgressVerdict =
  /** No classified PII (raw or aliased) reaches this model call. */
  | 'clean'
  /** Everything PII-bearing arrives in alias space (authored `pii-protect`). */
  | 'protected_alias'
  /** Raw PII arrives but every path is covered by a declared protection
   *  (`llm.pii_fields` map or an effective legacy bare-name `pii_fields`). */
  | 'protected_declared'
  /** Only `content`-kind taint arrives uncovered (free text that may mention
   *  identifiers — content-scan territory, not a whole-value identifier). */
  | 'content_reaches_llm'
  /** An identifier-kind PII value reaches the model uncovered. */
  | 'pii_reaches_llm'
  /** No concrete uncovered PII found, but flow opacity reached this call —
   *  the verdict cannot be trusted to be clean. */
  | 'pii_untraced';

/** One uncovered model-bound taint path. */
export interface PiiUncoveredPath {
  /** The model-bound input key (`llm.data`, `llm.prompt`, `llm.data_a`, …). */
  input_key: string;
  /** Dot-path within that input's value; `''` = the whole value (an
   *  interpolated string or a directly-tainted scalar). */
  path: string;
  /** Raw kinds present (never alias-space, never `untraced`). `content` among others: one of them is in a text here. */
  kinds: readonly EntityFieldPrivacy[];
}

/** One payload-value ref that carried RAW classified taint into a model-bound
 *  input — per-ref provenance for the § 7 bracket synthesizer (an interpolated
 *  `llm.prompt` collapses its refs' taint onto the whole value in `uncovered`,
 *  so only this record says WHICH upstream output to wrap in a
 *  `pii-protect` / `pii-restore` bracket and which paths to tag). */
export interface PiiEgressSource {
  /** The model-bound input key the ref appears under. */
  input_key: string;
  /** The ref dot-path as written (`step.contacts_raw`, `item.email`) —
   *  format hints stripped. */
  ref: string;
  /** RAW kinds the ref selects (alias-space + `untraced` filtered out), in
   *  the ref's OWN coordinate space — `[]` list boundaries preserved
   *  (`'[].email'` = each element's email of the selected list). */
  profile: Readonly<Record<string, readonly EntityFieldPrivacy[]>>;
}

/** A free-text (`content`) path that a legacy bare-name `pii_fields` entry covers —
 *  names the field itself or a field above it. The step-level hash aliases nothing
 *  INSIDE text: it swaps every value under the name for a `HASH_STEP_<n>` token, so
 *  the model gets a token it cannot read in place of the text. It runs at dispatch,
 *  before the AI executor, so an `llm.pii_fields` `content` tag on the same path
 *  finds only the token. */
export interface PiiLegacyContentPath {
  /** The model-bound input key. */
  input_key: string;
  /** Dot-path within that input's value (may carry `[]` list segments). */
  path: string;
  /** The `pii_fields` entry that covers it — the outermost named key on the path. */
  entry: string;
}

export interface PiiEgressFinding {
  step_id: string;
  /** The ai-* ingredient slug. */
  slug: string;
  verdict: PiiEgressVerdict;
  /** Every kind that reached any model-bound input (incl. alias-space and
   *  `untraced`), for display. */
  kinds: readonly PiiTaintKind[];
  /** Uncovered raw-PII paths — what a protection must cover. Empty for
   *  clean / protected verdicts. Paths may carry `[]` list-boundary
   *  segments (see `PiiPathProfile`). */
  uncovered: readonly PiiUncoveredPath[];
  /** Every payload-value ref that carried RAW taint into this call (covered
   *  or not), one entry per (input_key, ref) — the bracket synthesizer's
   *  working set. */
  sources: readonly PiiEgressSource[];
  /** Step id → each place in what it gave that IS a name, an address, a number: what to look for in `sources`, in the texts
   *  and at the places no tag names. Empty where a tag names each place one reaches this call from. */
  told: Readonly<Record<string, PiiPathProfile>>;
  /** The list this step goes through, where its payload reads the entry it is at (`item.*`). Absent where it is no single
   *  value of a step, or where the step reads what would be hidden in an entry for something else too: a condition on a
   *  sender would be decided on the stand-in. */
  loop?: Pick<PiiEgressSource, 'ref' | 'profile'>;
  /** What the step already declares (display + injection-planning input). */
  declared: {
    /** Effective legacy bare-name `pii_fields` entries (path-form entries
     *  are excluded — they never match at runtime). */
    legacy_pii_fields: readonly string[];
    /** The authored `llm.pii_fields` map, verbatim path → kind. */
    llm_pii_fields: Readonly<Record<string, string>>;
    /** The step is an authored D-162 batch call (`llm.id_field` non-empty) —
     *  tag paths apply item-relative over the top-level `llm.data` list. */
    batch: boolean;
  };
  /** Flow opacity reached this call (true whenever `untraced` taint arrived,
   *  regardless of verdict — a concrete leak verdict can carry it too). */
  untraced: boolean;
  /** Free-text paths a legacy bare-name `pii_fields` entry covers (see
   *  {@link PiiLegacyContentPath}) — credited as covered above, but what the model
   *  then gets is a token in place of the text. */
  legacy_content: readonly PiiLegacyContentPath[];
}

export interface PiiUntracedStep {
  step_id: string;
  reason: string;
}

export interface RecipePiiTrace {
  /** One finding per ai-step, in declaration order. */
  findings: readonly PiiEgressFinding[];
  /** Steps whose flow rule was missing/unresolvable (the opacity SOURCES;
   *  `findings[].untraced` marks where the opacity arrived). */
  untraced_steps: readonly PiiUntracedStep[];
  /** Recipe-level flag (design § 7): any finding is `pii_untraced` or
   *  carries residual opacity. */
  pii_untraced: boolean;
}

/* ──────────────── Per-transform flow rules ──────────────── */

/**
 * What each step type does with what it is given. Most declare one of these classes, so that the table stays readable;
 * the ones that build a shape of their own have a rule in `shapeOf`.
 *
 *   - `pass_array`       — item shape preserved; profile of the named arg
 *                          passes through (filter / sort / slice / …).
 *   - `pick_item`        — ONE element of the named list arg comes out
 *                          (find / min_by / max_by): the `[]` boundary strips.
 *   - `destroy`          — result is a count / boolean / date / hash with no
 *                          PII value surviving (count / compare / sha256 / …).
 *   - `as_number`        — a number made of the named args. A phone or an id
 *                          can be one, and `{{item.id}} * 1` is how a recipe
 *                          turns it into one: what is written in digits is
 *                          still there (to_number / math / round / …).
 *   - `rewrite`          — one text in, the same one out, but for its case, its
 *                          markup or the space around it (trim / lowercase /
 *                          strip_html): a name stays one.
 *   - `encode`           — the text in other signs (url_encode / base64). No
 *                          name can be found in that any more: it is one.
 *   - `collapse_render`  — the named args are rendered into one string
 *                          (template / json_stringify): every kind anywhere in
 *                          them is somewhere in it. ⛔ Name EVERY arg that is
 *                          printed.
 *   - `kept_somewhere`   — the named args, or parts of them, are in a shape that
 *                          is not worth following (held / transitions / …).
 *   - `union_values`     — result is one of the named args' values, as it is
 *                          (default / ternary).
 *   - `structural`       — a shape of its own (`shapeOf`).
 *
 * ⛔ Held against the engine: `packages/engine/src/__tests__/privacy-check-follows-every-step.test.ts` runs every step type
 * with a name in each argument, and wherever it comes out, this has to say so. Until 2026-12-25 nothing did, and 25 of the 104
 * step types let one through unsaid in some way of writing them.
 */
export type PiiFlowRule =
  | { readonly rule: 'pass_array'; readonly arg: string }
  | { readonly rule: 'pick_item'; readonly arg: string }
  | { readonly rule: 'destroy' }
  | { readonly rule: 'as_number'; readonly args: readonly string[] }
  | { readonly rule: 'rewrite'; readonly arg: string }
  | { readonly rule: 'encode'; readonly arg: string }
  | { readonly rule: 'collapse_render'; readonly args: readonly string[] }
  | { readonly rule: 'kept_somewhere'; readonly args: readonly string[] }
  | { readonly rule: 'union_values'; readonly args: readonly string[] }
  | { readonly rule: 'structural' };

/**
 * The closed rule table — one entry per `TRANSFORM_SCHEMAS` key. A transform
 * added without a rule here is caught by the exhaustiveness test AND fails
 * closed at trace time (missing rule → `untraced` taint), so a new transform
 * can never silently launder PII past the trace.
 */
export const PII_FLOW_RULES: Readonly<Record<string, PiiFlowRule>> = {
  // ── Collection ──
  filter: { rule: 'pass_array', arg: 'array' },
  sort: { rule: 'pass_array', arg: 'array' },
  map: { rule: 'structural' },
  project: { rule: 'structural' },
  reduce: { rule: 'structural' },
  unique: { rule: 'pass_array', arg: 'array' },
  flatten: { rule: 'structural' },
  slice: { rule: 'pass_array', arg: 'array' },
  chunk: { rule: 'structural' },
  group_by: { rule: 'structural' },
  to_list: { rule: 'structural' },
  partition: { rule: 'structural' },
  // ── Object ──
  merge: { rule: 'structural' },
  enrich_by: { rule: 'structural' },
  reconcile_rows: { rule: 'structural' },
  prefix_keys: { rule: 'structural' },
  pick: { rule: 'structural' },
  omit: { rule: 'structural' },
  rename: { rule: 'structural' },
  set: { rule: 'structural' },
  // Like count: the scalar byte length reveals no recoverable content.
  json_byte_length: { rule: 'destroy' },
  // Serialization and parsing preserve every value and therefore its taint.
  json_stringify: { rule: 'collapse_render', args: ['input'] },
  json_parse: { rule: 'structural' },
  // A bank export is full of names and account references, and parsing moves
  // every one of them into the rows unchanged — the taint travels with them.
  csv_parse: { rule: 'structural' },
  utf8_byte_length: { rule: 'destroy' },
  sha256: { rule: 'destroy' },
  // ── String ──
  lowercase: { rule: 'rewrite', arg: 'input' },
  uppercase: { rule: 'rewrite', arg: 'input' },
  trim: { rule: 'rewrite', arg: 'input' },
  string_length: { rule: 'destroy' },
  // encode_base64 is an ENCODING, not a hash and not redaction: the value
  // survives whole and `atob` reverses it. It reads as obscuring because the
  // output is unreadable, which is exactly why it must not be a `destroy` —
  // that would launder a name straight into a written file. Same shape as the
  // strip_html reasoning below.
  encode_base64: { rule: 'encode', arg: 'input' },
  // decode_base64 REVEALS the plaintext an encode hid — taint must pass or a
  // decoded name would read as clean to the trace.
  decode_base64: { rule: 'encode', arg: 'input' },
  // D-402 slice D3 — an encoding for a web address, reversed by any browser: the value survives whole.
  url_encode: { rule: 'encode', arg: 'input' },
  split: { rule: 'structural' },
  contains_any: { rule: 'destroy' },
  concat: { rule: 'structural' },
  replace: { rule: 'structural' },
  template: { rule: 'collapse_render', args: ['template'] },
  truncate: { rule: 'structural' },
  // strip_html removes markup but NOT text-level PII (a name/email written as
  // body text survives), so taint passes through — not a `destroy`.
  strip_html: { rule: 'rewrite', arg: 'input' },
  // ── Numeric ──
  round: { rule: 'as_number', args: ['input'] },
  clamp: { rule: 'as_number', args: ['input', 'min', 'max'] },
  to_number: { rule: 'as_number', args: ['input'] },
  math: { rule: 'as_number', args: ['expression', 'left', 'right'] },
  decimal_math: { rule: 'as_number', args: ['left', 'right'] },
  weighted_score: { rule: 'as_number', args: ['scores'] },
  // ── Date ── (dates are not one of the 9 privacy kinds: a date in, a date out)
  // An epoch number in, the same number out.
  to_recent_date: { rule: 'as_number', args: ['input'] },
  date_diff: { rule: 'destroy' },
  // The words of a format that stand for no part of a date are printed as they are.
  date_format: { rule: 'collapse_render', args: ['format'] },
  date_add: { rule: 'destroy' },
  date_align: { rule: 'destroy' },
  date_parse: { rule: 'destroy' },
  is_past: { rule: 'destroy' },
  is_future: { rule: 'destroy' },
  date_period: { rule: 'destroy' },
  // event_when reads an event's times and all-day flag only; what it returns is
  // dates and clock times, never the event's text.
  event_when: { rule: 'structural' },
  // date_from_text returns the INPUT'S TEXT with its time phrase taken out, so
  // what the text carried, it still carries.
  date_from_text: { rule: 'structural' },
  // ── Logic ──
  compare: { rule: 'destroy' },
  coalesce: { rule: 'structural' },
  switch: { rule: 'structural' },
  all: { rule: 'destroy' },
  any: { rule: 'destroy' },
  count: { rule: 'destroy' },
  default: { rule: 'union_values', args: ['value', 'fallback'] },
  // Its value stands under the name itself: a profile at `vendor.value` hid nothing, since the run gives `vendor`.
  defaults: { rule: 'structural' },
  not: { rule: 'destroy' },
  ternary: { rule: 'union_values', args: ['then', 'else'] },
  // Prints one of its texts; the number itself only picks which.
  pluralize: { rule: 'collapse_render', args: ['zero', 'one', 'many', 'other'] },
  // ── Privacy ──
  hash_replace: { rule: 'structural' },
  hash_restore: { rule: 'structural' },
  // Only the fields it names are gone; every other goes on as it was.
  redact: { rule: 'structural' },
  'pii-protect': { rule: 'structural' },
  'pii-restore': { rule: 'structural' },
  // ── Display ──
  to_checklist: { rule: 'structural' },
  to_table: { rule: 'structural' },
  to_summary: { rule: 'structural' },
  // Figures and currency signs only, of the field it is told: a text that is no number gives nothing.
  amount_text: { rule: 'structural' },
  to_csv: { rule: 'structural' },
  to_slack_blocks: { rule: 'structural' },
  // ── Boolean ──
  starts_with: { rule: 'destroy' },
  ends_with: { rule: 'destroy' },
  // ── Compound (Tier 2) ──
  find: { rule: 'pick_item', arg: 'array' },
  pluck: { rule: 'structural' },
  sum: { rule: 'structural' },
  min_by: { rule: 'pick_item', arg: 'array' },
  max_by: { rule: 'pick_item', arg: 'array' },
  percent: { rule: 'as_number', args: ['value', 'total'] },
  join: { rule: 'structural' },
  // ── D-115 reactive starter set ──
  mail_received: { rule: 'destroy' }, // boolean match
  file_changed: { rule: 'pass_array', arg: 'files' },
  calendar_starting_soon: { rule: 'pass_array', arg: 'events' },
  recipe_succeeded_since: { rule: 'pass_array', arg: 'entries' },
  time_within_window: { rule: 'destroy' },
  time_elapsed_since: { rule: 'destroy' },
  // D-325 series outputs retain deciding source rows as evidence (and distance
  // matches retain whole rows). Arithmetic is not a redaction: conservatively
  // taint the entire result, including later reads of nested evidence fields.
  held: { rule: 'kept_somewhere', args: ['rows'] },
  transitions: { rule: 'kept_somewhere', args: ['rows'] },
  window_change: { rule: 'kept_somewhere', args: ['rows'] },
  baseline: { rule: 'kept_somewhere', args: ['rows'] },
  trend: { rule: 'kept_somewhere', args: ['rows'] },
  within_distance: { rule: 'kept_somewhere', args: ['rows', 'place'] },
  http_changed: { rule: 'destroy' },
  calendar_changed_since: { rule: 'pass_array', arg: 'events' },
  calendar_new_since: { rule: 'pass_array', arg: 'events' },
  attendee_diff: { rule: 'structural' },
  wait: { rule: 'structural' },
  // Reads a warehouse enrichment row (derived facts); that part of its output is
  // not classifiable from recipe text. Classification-absent posture (clean) —
  // the classifier growth path is enrichment-topic schemas (D-136 registry), not
  // a flow rule. The name of the step to fall back to goes on as it is written.
  'enrichment-or-fetch': { rule: 'structural' },
};

/* ──────────────── Internals ──────────────── */

type Profile = Map<string, Set<PiiTaintKind>>;

/** The names in a text, read as a run reads them (`refsIn`), each from its namespace on. ⛔ No pattern of its own: until
 *  2026-12-25 a column such as `First name` was no name to this trace, and the run gave the AI what stood in it. */
const namesIn = (s: string): string[] => refsIn(s).map(({ ns, path }) => nameOf(ns, path));
const nameOf = (ns: string, path: string): string => (path === '' ? ns : `${ns}.${path}`);

/** Whether a name is of the entry a loop is at. */
export const isOfItem = (ref: string): boolean => ref === 'item' || ref.startsWith('item.');

/** One name with nothing around it: the run hands over the value itself, where a space beside it makes it a text. */
const isPureRef = (s: string): boolean => isRef(s) && !hasInterpolation(s);

const empty = (): Profile => new Map();

const unionInto = (target: Profile, src: Profile, prefix = ''): Profile => {
  for (const [path, kinds] of src) {
    const key = prefix === '' ? path : path === '' ? prefix : `${prefix}.${path}`;
    let into = target.get(key);
    if (!into) {
      into = new Set();
      target.set(key, into);
    }
    for (const k of kinds) into.add(k);
  }
  return target;
};

const allKinds = (p: Profile): Set<PiiTaintKind> => {
  const out = new Set<PiiTaintKind>();
  for (const kinds of p.values()) for (const k of kinds) out.add(k);
  return out;
};

/**
 * Subtree of `profile` at a REF dot-path, re-rooted — segment-aware so `[]`
 * list boundaries mirror the engine's dot-walk:
 *   - a NUMERIC ref segment indexes into a `[]` boundary (consumes it);
 *   - a non-numeric ref segment meeting `[]` resolves UNDEFINED at runtime —
 *     no taint flows (the engine reads a named key off an ARRAY);
 *   - under a key the data names (`{}`) any ref segment reads the value, and
 *     none reads the key's own text;
 *   - an ancestor profile entry (a strict prefix of the path, or `''`) taints
 *     the whole selection.
 */
const selectPath = (profile: Profile, path: string): Profile => {
  if (path === '') return new Map([...profile].map(([p, k]) => [p, new Set(k)]));
  const refSegs = path.split('.');
  const out = empty();
  for (const [p, kinds] of profile) {
    const profSegs = p === '' ? [] : p.split('.');
    const unseen = profSegs.at(-1) === UNSEEN ? [profSegs.pop()!] : [];
    // walk ref segments against profile segments
    let r = 0;
    let q = 0;
    let dead = false;
    while (r < refSegs.length && q < profSegs.length) {
      const rs = refSegs[r] as string;
      const ps = profSegs[q] as string;
      if (isEntry(ps) ? isNumericSegment(rs) && (ps === PII_LIST_SEGMENT || Number(ps) === Number(rs)) : ps === rs || ps === ANY_KEY) {
        r += 1; q += 1;
      } else {
        dead = true; break;
      }
    }
    if (dead) continue;
    if (r === refSegs.length) {
      // profile entry at or below the ref path → re-root the remainder
      unionInto(out, new Map([[[...profSegs.slice(q), ...unseen].join('.'), kinds]]));
    } else {
      // profile entry is an ANCESTOR (q exhausted first): the whole selected
      // value inherits the ancestor's kinds (a whole-value-tainted string /
      // object — any read off it carries the taint).
      unionInto(out, new Map([[unseen.join('.'), kinds]]));
    }
  }
  return out;
};

/** The item view of a list profile: what a single element looks like, whichever one it is. Strips ONE leading `[]`
 *  boundary, or the place of an entry in a list the recipe wrote out (`0`, `1`). Entries under neither (e.g. the
 *  whole-value `''`) pass through unchanged. */
const itemView = (listProfile: Profile): Profile => {
  const out = empty();
  for (const [p, kinds] of listProfile) {
    const [first, ...rest] = p.split('.');
    unionInto(out, new Map([[p !== '' && isEntry(first!) ? rest.join('.') : p, kinds]]));
  }
  return out;
};

/** Re-add the leading `[]` boundary — the list view over an item profile. */
const listView = (itemProfile: Profile): Profile => {
  const out = empty();
  for (const [p, kinds] of itemProfile) {
    unionInto(out, new Map([[p === '' ? PII_LIST_SEGMENT : `${PII_LIST_SEGMENT}.${p}`, kinds]]));
  }
  return out;
};

/** The raw identifier kinds: a value that is one, before anything has hidden it. */
const identifiers = (kinds: Iterable<PiiTaintKind>): EntityFieldPrivacy[] =>
  IDENTIFIER_KIND_ORDER.filter((k) => k !== 'content' && new Set(kinds).has(k));

/** Everything a value carries, somewhere in a text. `joined`: something stands right beside it there. That keeps a name from
 *  being found; of a text with names in it, only the one at its edge. */
const within = (p: Profile, joined = false): Profile => {
  const out = empty();
  for (const [path, kinds] of p) {
    const one = identifiers(kinds), all = new Set<PiiTaintKind>(one.length > 0 ? [...kinds, 'content'] : kinds);
    const passed = path.split('.').at(-1) === UNSEEN, alone = joined && !kinds.has('content');
    if (one.length === 0 || !(passed || alone)) unionInto(out, new Map([['', all]]));
    const unseen = passed || joined ? one : one.filter((k) => k === 'external_id' || k === 'account_id');
    if (unseen.length > 0) unionInto(out, new Map([[UNSEEN, new Set<PiiTaintKind>([...unseen, 'content'])]]));
  }
  return out;
};

/** The names of fields in a value, passed over as they are where they stand. */
const keysUnseen = (p: Profile): Profile =>
  union(...[...p].map(([path, kinds]): Profile => new Map([[path.split('.').includes(KEY_TEXT) ? UNSEEN : path, kinds]])));

/** The same of a thing that is not followed further. The name of a field in it is no text to look through. */
const somewhere = (p: Profile): Profile => within(keysUnseen(p));

/** The same of a value whose places do not matter any more: a name alone stays one. */
const collapse = (p: Profile, into: (p: Profile) => Profile = (all) => within(all)): Profile => (p.size === 1 && p.has('') ? p : into(p));

/** A text that is cut, or taken apart into fields: a name in it can come out in two pieces, or as the name of a field. A name
 *  alone stays one, and so does what is left of it. */
const takenApart = (p: Profile): Profile => {
  const text = collapse(p);
  return union(text, within(new Map([...text].filter(([, kinds]) => kinds.has('content'))), true));
};

/** Whether a delimiter can stand in the middle of a name, an address, a number. */
const canCut = (delimiter: unknown, carries: Profile): boolean => typeof delimiter !== 'string' || delimiter.includes('{{')
  || (allKinds(carries).has('url') ? !/\s/.test(delimiter) : /^[\p{L}\p{N} .,@'’()+_&/-]*$/u.test(delimiter));

/** A text's own words, and by what they carry the values that stand between them. */
type Piece = string | Profile;

/** What stands right before a name, or right after it, and makes one word with it to the look through a text: `scanContent`
 *  in `packages/transforms/src/pii-alias.ts`, and `privacy-check-follows-every-step.test.ts` holds the two together. A name of
 *  two words has more room there, but nobody knows here how many a value will have. */
const JOINS_BEFORE = /[\w.@-]$/;
const joinsAfter = (text: string): boolean => /^\.?[\p{L}\p{N}_-]/u.test(text) && !startsUnspacedWord(text);
/** The start of a web address, which the look takes up to the first space: of a name put at its end, the first word. */
const IN_AN_ADDRESS = /:\/\/\S*$/;
const HAS_SPACES: ReadonlySet<PiiTaintKind> = new Set(['name', 'org', 'phone', 'address', 'content']);

/** What a text carries that is put together from these. Of two values with nothing between them either can end in a letter. */
const textOf = (pieces: readonly Piece[]): Profile => {
  const parts = pieces.filter((piece) => piece !== '');
  return union(...parts.map((piece, i) => {
    if (typeof piece === 'string') return empty();
    const before = parts[i - 1], after = parts[i + 1];
    return within(piece, (typeof before === 'string' ? JOINS_BEFORE.test(before) || (IN_AN_ADDRESS.test(before) && [...allKinds(piece)].some((k) => HAS_SPACES.has(k))) : before !== undefined)
      || (typeof after === 'string' ? joinsAfter(after) || (after === '.' && parts[i + 2] !== undefined) : after !== undefined));
  }));
};

const union = (...parts: readonly Profile[]): Profile => {
  const out = empty();
  for (const part of parts) unionInto(out, part);
  return out;
};

/** A value put under one segment of a new one. */
const under = (segment: string, p: Profile): Profile => unionInto(empty(), p, segment);

/** Each place whose first segment says so, renamed by what it answers; the value itself and whatever `to` leaves out go. */
const byFirst = (p: Profile, to: (first: string, rest: readonly string[]) => string | undefined): Profile => {
  const out = empty();
  for (const [path, kinds] of p) {
    const [first, ...rest] = path.split('.');
    const now = path === '' || path === UNSEEN ? path : to(first!, rest);
    if (now !== undefined) unionInto(out, new Map([[now, kinds]]));
  }
  return out;
};

const pathOf = (first: string, rest: readonly string[]): string => [first, ...rest].join('.');

/** Whether a recipe writes a name that only the run knows. */
const isWorkedOut = (name: unknown): boolean => typeof name !== 'string' || name.includes('{{');

/** `{ ...row, [name]: value }`. A row that is a list itself becomes a thing by that, with `0` and `1` for the names of its fields. */
const withField = (row: Profile, name: unknown, value: Profile): Profile => {
  const key = isWorkedOut(name) ? ANY_KEY : segmentOf(name as string);
  return union(byFirst(row, (first, rest) => (first === key && key !== ANY_KEY ? undefined : pathOf(first === PII_LIST_SEGMENT ? ANY_KEY : first, rest))), under(key, value));
};

/** What a step's own setting carries when it names a field: a name that only the run knows can be a person's. */
const asFieldName = (name: unknown, carries: Profile): Profile => (isWorkedOut(name) ? under(KEY_TEXT, collapse(carries)) : empty());

/** What a row's field carries, named as the recipe names it. One that only the run knows may be any of them. */
const fieldOf = (row: Profile, name: unknown): Profile =>
  name === undefined || name === '' ? empty() : isWorkedOut(name) ? collapse(row, somewhere) : selectPath(row, name as string);

/** The kinds that can be written in digits alone, and so are still there in a number. */
const IN_DIGITS: ReadonlySet<string> = new Set(['phone', 'external_id', 'account_id', 'address', 'untraced']);
const asNumber = (p: Profile): Profile => {
  const kinds = [...allKinds(p)].filter((k) => IN_DIGITS.has(k.replace('alias:', '')));
  return kinds.length === 0 ? empty() : new Map([['', new Set(kinds)]]);
};

/** What a list's rows come to in `reduce`, and in an `aggregate` of `group_by`. */
const reducedTo = (row: Profile, operator: unknown, field: unknown): Profile => {
  const value = field === undefined || field === '' ? row : fieldOf(row, field);
  switch (operator) {
    case 'count': case 'count_distinct': return empty();
    case 'sum': case 'avg': case 'min': case 'max': return asNumber(value);
    case 'first': case 'last': return value;
    case 'values': case 'distinct': return listView(value);
    default: return collapse(row, somewhere);
  }
};

interface Tag { readonly path: string; readonly kind: string }

/** `llm.pii_fields` (`{ path: kind }`) or a `fields` list, as tags; null where one is only known in the run. */
const tagsOf = (written: unknown): Tag[] | null => {
  if (written === undefined || written === null) return [];
  const map = asRecord(written);
  const list: unknown[] = Array.isArray(written) ? written : map ? Object.entries(map).map(([path, kind]) => ({ path, kind })) : [null];
  return list.every((tag): tag is Tag => typeof asRecord(tag)?.path === 'string' && typeof asRecord(tag)?.kind === 'string') ? list : null;
};

/** Whether a tag is on a place, or on something it is in. */
const isOn = (tag: Tag, place: readonly string[]): boolean =>
  tag.path.split('.').every((seg, i) => place[i] !== undefined && (seg === place[i] || (seg === PII_LIST_SEGMENT && isEntry(place[i]))));

/** What is left of a value once it is tagged, as the run hides it (`aliasFields`). An identifier kind replaces all that stands
 *  at its place. `content` looks through each text there, and finds an email by its look and everything else only when told:
 *  by an identifier tag beside it, or by `known`. `perEntry`: the tags are read from inside each entry of a list. */
const tagged = (data: Profile, tags: readonly Tag[], perEntry: boolean, known: Iterable<PiiTaintKind> = []): Profile => {
  const places = [...data].map(([path, kinds]) => {
    const segs = path === '' ? [] : path.split('.');
    const on = tags.filter((tag) => isOn(tag, perEntry && segs[0] !== undefined && isEntry(segs[0]) ? segs.slice(1) : segs));
    return { path, kinds, whole: on.some((tag) => tag.kind !== 'content'), text: on.length > 0 && !segs.some(isPassedOver) };
  });
  const told = new Set<PiiTaintKind>(['content', 'email', ...known, ...places.filter((p) => p.whole).flatMap((p) => [...p.kinds])]);
  return new Map(places.map(({ path, kinds, whole, text }) => [path, new Set([...kinds].map((k): PiiTaintKind =>
    (k === 'untraced' || k.startsWith('alias:') || !(whole || (text && told.has(k))) ? k : (`alias:${k}` as PiiTaintKind))))]));
};

const fromAliasSpace = (p: Profile): Profile => {
  const out = empty();
  for (const [path, kinds] of p) {
    out.set(
      path,
      new Set([...kinds].map((k): PiiTaintKind =>
        k.startsWith('alias:') ? (k.slice('alias:'.length) as PiiTaintKind) : k,
      )),
    );
  }
  return out;
};

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;

const stepsOf = (recipe: Record<string, unknown>): Array<Record<string, unknown>> => {
  const out: Array<Record<string, unknown>> = [];
  for (const key of ['trigger_steps', 'prefetch_steps', 'steps'] as const) {
    const arr = recipe[key];
    if (!Array.isArray(arr)) continue;
    for (const s of arr) {
      const rec = asRecord(s);
      if (rec) out.push(rec);
    }
  }
  return out;
};

/** Model-bound `llm.*` payload keys are OPEN (fail-closed: a new payload key
 *  defaults to traced, and to hidden: `prepareLLMInput`); this is the closed NON-payload set — engine/executor
 *  control knobs whose values never reach the model as content. */
export const LLM_NON_PAYLOAD_KEYS: ReadonlySet<string> = new Set([
  'llm.pii_fields',
  'llm.id_field',
  'llm.model_hint',
  'llm.output_format',
  'llm.allow_search',
  'llm.content_parts',
  'llm.scale',
  'llm.max_length',
  // Which model answers, and how it is asked.
  'llm.requires',
  'llm.pin_slot',
  'llm.force_layer',
  'llm.allow_downgrade',
  'llm.reasoning_token_budget',
  'llm.system_role',
  'llm.cache_rolling_field',
]);

const isAiSlug = (slug: string): boolean =>
  // §5 — a `core-ai-*` kernel alias reaches the LLM exactly like its bare slug, so
  // it must be traced for PII egress identically.
  stripCorePrefix(slug).startsWith('ai-');

/* ──────────────── The trace ──────────────── */

export const tracePiiFlow = (
  input: unknown,
  classifier?: PiiSourceClassifier,
): RecipePiiTrace => {
  const recipe = asRecord(input);
  if (!recipe) return { findings: [], untraced_steps: [], pii_untraced: false };

  const steps = stepsOf(recipe);
  const profiles = new Map<string, Profile>();
  /** `{{trigger.<id>}}`: what a step that decides whether a scheduled run goes on has given. */
  const triggers = new Set((Array.isArray(recipe.trigger_steps) ? recipe.trigger_steps : []).map((s) => asRecord(s)?.id));
  const protectLedgers = new Map<string, Profile>();
  const untracedSteps: PiiUntracedStep[] = [];
  const findings: PiiEgressFinding[] = [];

  const markUntraced = (stepId: string, reason: string): Profile => {
    untracedSteps.push({ step_id: stepId, reason });
    return new Map([['', new Set<PiiTaintKind>(['untraced'])]]);
  };

  const refTaint = (ref: string, itemProfile: Profile | null): Profile => {
    const segs = ref.split('.');
    if (segs[0] === 'item') {
      if (itemProfile) return selectPath(itemProfile, segs.slice(1).join('.'));
      return empty(); // no foreach/array binding in scope — nothing to carry
    }
    if (segs[0] !== 'step' && segs[0] !== 'trigger') return empty();
    const own = segs[0] === 'step' ? profiles : new Map([...profiles].filter(([id]) => triggers.has(id)));
    if (segs.length === 1) {
      // `{{step}}`: what every step so far gave, each under its name.
      const all = empty();
      for (const [id, prof] of own) unionInto(all, prof, segmentOf(id));
      return all;
    }
    const prof = own.get(segs[1] ?? '');
    if (!prof) return empty();
    return selectPath(prof, segs.slice(2).join('.'));
  };

  /** Each place, in what every step so far gave, that is a name, an address, a number: where one in a text can come from. */
  const whatIsOne = (): Record<string, PiiPathProfile> => Object.fromEntries([...profiles].map(([id, prof]) =>
    [id, Object.fromEntries([...prof].map(([path, kinds]) => [path, kinds.has('content') ? [] : identifiers(kinds)] as const).filter(([, kinds]) => kinds.length > 0))] as const)
    .filter(([, places]) => Object.keys(places).length > 0));

  /** What a text is put together from. A line break in it is one here, not the `\n` of its JSON. */
  const piecesOf = (text: string, itemProfile: Profile | null): Piece[] => {
    const json = JSON.stringify(text), words = (from: number, to: number): string => JSON.parse(`"${json.slice(from, to)}"`) as string;
    let at = 1;
    const pieces = refsInJson(json).flatMap(({ ns, path, index, length }): Piece[] => {
      const before = words(at, index);
      at = index + length;
      return [before, refTaint(nameOf(ns, path), itemProfile)];
    });
    return [...pieces, words(at, json.length - 1)];
  };

  /** Taint of an arbitrary input value: a string with refs, an object
   *  template, an array, a literal. `sent`: an AI reads it as it is, so nothing looks through a text of it, where the name
   *  of a field in a value would be found. */
  const valueTaint = (v: unknown, itemProfile: Profile | null, sent = false): Profile => {
    if (typeof v === 'string') {
      if (isPureRef(v)) return refTaint(namesIn(v)[0] as string, itemProfile);
      const pieces = piecesOf(v, itemProfile);
      return textOf(sent ? pieces.map((piece) => (typeof piece === 'string' ? piece : keysUnseen(piece))) : pieces);
    }
    if (Array.isArray(v)) return union(...v.map((el, i) => under(String(i), valueTaint(el, itemProfile, sent))));
    const rec = asRecord(v);
    return rec ? union(...Object.entries(rec).map(([k, val]) => under(segmentOf(k), valueTaint(val, itemProfile, sent)))) : empty();
  };

  /** What an `expression` of a `map` or a `project` makes of the element, as the engine makes it (`resolveExpression`). */
  const expressionTaint = (v: unknown, row: Profile): Profile => {
    if (typeof v === 'string') {
      const text = readElementText(v);
      switch (text.makes) {
        case 'the value': return selectPath(row, text.path);
        case 'number': case 'date_ms': return asNumber(selectPath(row, text.path));
        case 'local_part': return collapse(selectPath(row, text.path));
        case 'close_state': return empty(); // one of three words, never the text it was read from
        // A sum of the element's own fields. One that names a step's result too is a sum only if that is a number: as text,
        // it leaves every name in it to be read.
        case 'a sum': if (namesIn(v).every(isOfItem)) return asNumber(valueTaint(v, row));
      }
      return valueTaint(v, row);
    }
    if (Array.isArray(v)) return union(...v.map((el, i) => under(String(i), expressionTaint(el, row))));
    const rec = asRecord(v);
    if (!rec) return empty();
    const ternary = asRecord(rec.$ternary), concat = asRecord(rec.$concat);
    if (ternary) return union(expressionTaint(ternary.then, row), expressionTaint(ternary.else, row));
    // Its parts with `separator` between them; an element's field is not filled in there. A list of parts from elsewhere: any two can meet.
    if (concat) {
      const between = typeof concat.separator === 'string' ? piecesOf(concat.separator, null) : [], { parts } = concat;
      const texts = Array.isArray(parts) ? parts.map((part) => expressionTaint(part, row)) : Array(2).fill(itemView(expressionTaint(parts, row))) as Profile[];
      return union(textOf(texts.flatMap((part, i): Piece[] => (i === 0 ? [part] : [...between, part]))), within(expressionTaint(concat.fallback, row)));
    }
    return union(...Object.entries(rec).map(([k, val]) => under(segmentOf(k), expressionTaint(val, row))));
  };

  /** What one step gives, from what its arguments carry: `written` is what the recipe writes there, `of` what is in it when
   *  the step runs. */
  const flowOf = (transform: string, written: Readonly<Record<string, unknown>>, of: (arg: string) => Profile, stepId: string, read: (text: string) => Piece[]): Profile => {
    const rule = PII_FLOW_RULES[transform];
    if (!rule) return markUntraced(stepId, `transform '${transform}' has no PII-flow rule`);
    switch (rule.rule) {
      case 'pass_array': return listView(itemView(of(rule.arg)));
      case 'pick_item': return itemView(of(rule.arg));
      case 'destroy': return empty();
      case 'as_number': return asNumber(union(...rule.args.map(of)));
      case 'rewrite': return collapse(of(rule.arg));
      case 'encode': {
        const kinds = allKinds(of(rule.arg));
        if (identifiers(kinds).length > 0) kinds.delete('content');
        return kinds.size === 0 ? empty() : new Map([['', kinds]]);
      }
      case 'collapse_render': return within(union(...rule.args.map(of)));
      case 'kept_somewhere': return somewhere(union(...rule.args.map(of)));
      case 'union_values': return union(...rule.args.map(of));
      case 'structural': return shapeOf(transform, written, of, stepId, read);
    }
  };

  /** The step types that build a shape of their own. ⛔ Each place where the engine puts a value, by the name it puts it under:
   *  a place that is off by one name hides nothing, and the check then says that it did. */
  const shapeOf = (transform: string, written: Readonly<Record<string, unknown>>, of: (arg: string) => Profile, stepId: string, read: (text: string) => Piece[]): Profile => {
    /** What an argument puts into a text: its own words too, where the recipe writes it out. */
    const put = (value: unknown, carries: Profile): Piece[] =>
      (typeof value === 'string' ? read(value) : typeof value === 'number' || typeof value === 'boolean' ? [String(value)] : [carries]);
    switch (transform) {
      case 'map': {
        const row = itemView(of('array'));
        if (written.expression !== undefined) {
          const made = expressionTaint(written.expression, row);
          if (written.output_field) return listView(union(withField(row, written.output_field, made), asFieldName(written.output_field, of('output_field'))));
          // An object takes the row's own `_id` and `_collection` along, unless it writes them itself.
          const text = typeof written.expression === 'string' && readElementText(written.expression).makes !== 'the value';
          const kept = text || Array.isArray(written.expression) ? []
            : CANONICAL_SYSTEM_FIELDS.filter((field) => !Object.hasOwn(asRecord(written.expression) ?? {}, field));
          return listView(union(made, ...kept.map((field) => under(field, selectPath(row, field)))));
        }
        if (!written.apply) return listView(row);
        const { array: _array, apply, output_field, ...given } = written;
        if (typeof apply !== 'string' || !PII_FLOW_RULES[apply]) return markUntraced(stepId, `map.apply '${String(apply)}' has no PII-flow rule`);
        const value = given.field === undefined ? row : fieldOf(row, given.field), into = applyValueParam(apply);
        return listView(union(withField(row, String(output_field), flowOf(apply, given, (arg) => (arg === into ? value : of(arg)), stepId, read)),
          asFieldName(output_field, of('output_field'))));
      }
      case 'project':
        return expressionTaint(written.expression, of('object'));
      case 'group_by': {
        const row = itemView(of('array')), key = collapse(fieldOf(row, written.field));
        // Without `aggregate`, an object: each value of the field, and under it the rows that have it.
        if (!written.aggregate) return union(under(KEY_TEXT, key), under(ANY_KEY, listView(row)));
        const as = typeof written.group_as === 'string' && written.group_as !== '' ? written.group_as : written.field;
        const aggregate = asRecord(written.aggregate), named = as === written.group_as ? asFieldName(as, of('group_as')) : asFieldName(as, of('field'));
        if (!aggregate) return listView(union(collapse(row, somewhere), named, asFieldName(written.aggregate, of('aggregate'))));
        return listView(union(Object.entries(aggregate).reduce((out, [name, spec]) =>
          withField(out, name, reducedTo(row, asRecord(spec)?.operator, asRecord(spec)?.field)), withField(empty(), as, key)), named));
      }
      case 'sum':
        return reducedTo(itemView(of('array')), 'sum', written.field);
      case 'amount_text':
        return asNumber(union(of('amount'), fieldOf(of('row'), written.amount_field), fieldOf(itemView(of('array')), written.amount_field)));
      case 'reduce':
        return union(reducedTo(itemView(of('array')), written.operator, written.field), of('initial'));
      case 'to_list':
        // `[{ key, value }]` of an object. A list gives nothing.
        return byFirst(of('input'), (first, rest) => (first === PII_LIST_SEGMENT ? undefined
          : pathOf(PII_LIST_SEGMENT, first === KEY_TEXT ? ['key', ...rest] : ['value', ...rest])));
      case 'partition': {
        const rows = listView(itemView(of('array')));
        return union(under('matched', rows), under('unmatched', rows));
      }
      case 'chunk':
        return listView(listView(itemView(of('array'))));
      case 'flatten': {
        // A list inside the list goes, down to `depth`; an entry that is none stays as it is.
        const depth = written.depth === undefined ? 1 : Number(written.depth), out = empty();
        for (const [path, kinds] of itemView(of('array'))) {
          const segs = path === '' ? [] : path.split('.');
          for (let gone = 0; ; gone += 1) {
            const inner = segs.length > gone && (segs[gone] === PII_LIST_SEGMENT || isNumericSegment(segs[gone]!));
            // A depth that only the run knows: every one of them, then.
            if (!inner || gone === depth || Number.isNaN(depth)) unionInto(out, new Map([[pathOf(PII_LIST_SEGMENT, segs.slice(gone)), kinds]]));
            if (!inner || gone === depth) break;
          }
        }
        return out;
      }
      case 'merge':
        return itemView(of('sources'));
      case 'coalesce':
        return itemView(of('values'));
      case 'enrich_by': {
        const row = itemView(of('array')), other = itemView(of('with')), fields = asRecord(written.fields);
        if (!fields) return listView(union(row, collapse(other, somewhere), asFieldName(written.fields, of('fields'))));
        // `match: "unique"` reads a field called `a.b` before it takes the dot for a step down.
        return listView(Object.entries(fields).reduce((out, [name, path]) =>
          withField(out, name, union(fieldOf(other, path), typeof path === 'string' ? selectPath(other, segmentOf(path)) : empty())), row));
      }
      case 'reconcile_rows': {
        // `undo` is the row's own saved choices, one of them taken out.
        const left = itemView(of('array')), right = itemView(of('with'));
        const pair = listView(union(under('left', left), under('right', right), under('undo', takenApart(fieldOf(left, written.decisions_field)))));
        return union(under('rows', listView(union(left, right))), under('missing', listView(left)), ...['pending', 'decided', 'pairs'].map((name) => under(name, pair)));
      }
      case 'pick': {
        // A list, or anything else that is no object, goes on as it is.
        const { fields } = written;
        if (!Array.isArray(fields) || fields.some(isWorkedOut)) return of('source');
        const kept = new Set<string>([...fields.map((name) => segmentOf(name as string)), ...CANONICAL_SYSTEM_FIELDS, PII_LIST_SEGMENT, ANY_KEY, KEY_TEXT]);
        return byFirst(of('source'), (first, rest) => (kept.has(first) ? pathOf(first, rest) : undefined));
      }
      case 'omit': {
        const gone = new Set((Array.isArray(written.fields) ? written.fields : []).filter((name) => !isWorkedOut(name)).map((name) => segmentOf(name as string)));
        return byFirst(of('source'), (first, rest) => (first === PII_LIST_SEGMENT || gone.has(first) ? undefined : pathOf(first, rest)));
      }
      case 'rename': {
        const mapping = asRecord(written.mapping);
        if (!mapping) return union(of('source'), byFirst(of('source'), (_first, rest) => pathOf(ANY_KEY, rest)), asFieldName(written.mapping, of('mapping')));
        const now = new Map(Object.entries(mapping).map(([from, to]) => [segmentOf(from), isWorkedOut(to) ? ANY_KEY : segmentOf(to as string)]));
        return union(byFirst(of('source'), (first, rest) => (first === PII_LIST_SEGMENT ? undefined : pathOf(now.get(first) ?? first, rest))),
          ...Object.entries(mapping).map(([from, to]) => asFieldName(to, selectPath(of('mapping'), segmentOf(from)))));
      }
      case 'prefix_keys': {
        const { prefix } = written;
        if (isWorkedOut(prefix) || prefix === '') return markUntraced(stepId, "prefix_keys 'prefix' is not a static non-empty string");
        return byFirst(of('source'), (first, rest) => (first === KEY_TEXT ? pathOf(first, JOINS_BEFORE.test(prefix as string) ? [UNSEEN] : rest)
          : first === ANY_KEY ? pathOf(first, rest) : pathOf(segmentOf(prefix as string) + first, rest)));
      }
      case 'set':
        return union(withField(of('source'), written.field, of('value')), asFieldName(written.field, of('field')));
      case 'defaults':
        // Each entry is `{ value, fallback }`, or the value itself.
        return byFirst(of('fields'), (name, [part, ...rest]) => (part === 'value' || part === 'fallback' ? pathOf(name, rest)
          : part === undefined || part === UNSEEN || isEntry(part) ? pathOf(name, part === undefined ? [] : [part, ...rest]) : undefined));
      case 'join': {
        const entry = itemView(of('array'));
        return textOf([entry, ...put(written.separator ?? ', ', of('separator')), entry]);
      }
      case 'concat': {
        // A list the recipe writes out is one text. Of one from elsewhere, any two can meet.
        const { values } = written, any = itemView(of('values'));
        return textOf(Array.isArray(values) ? values.flatMap((value, i) => put(value, selectPath(of('values'), String(i)))) : [any, any]);
      }
      case 'to_csv': {
        const cell = union(itemView(of('array')), of('columns'));
        return textOf([cell, ...put(written.delimiter ?? ',', of('delimiter')), cell]);
      }
      case 'replace': {
        // What it writes stands between what was on either side; where it writes nothing, those meet. A name alone stays one.
        const from = of('input'), written_in = put(written.replacement ?? '', of('replacement')), alone = from.size === 1 && from.has('') && !from.get('')!.has('content');
        return alone ? union(from, textOf([empty(), ...written_in, empty()])) : textOf([from, ...written_in, from]);
      }
      case 'json_parse': case 'csv_parse':
        // The names of the fields come out of the text too.
        return takenApart(of('input'));
      case 'split': {
        const from = of('input');
        return canCut(written.delimiter ?? '', from) ? takenApart(from) : collapse(from);
      }
      case 'truncate':
        return union(takenApart(of('input')), textOf([empty(), ...put(written.suffix ?? '...', of('suffix')), empty()]));
      case 'to_checklist': {
        const item = itemView(of('items')), at = (name: string): Profile => selectPath(item, name);
        return union(under('title', of('title')), under('items', listView(union(under('label', at('label')),
          under('detail', union(at('detail_ok'), at('detail_issue'), at('detail_null'))),
          under('actions', listView(union(at('action'), itemView(at('actions')))))))));
      }
      case 'to_table':
        return union(under('columns', of('columns')), under('rows', of('array')));
      case 'to_summary':
        return under('fields', of('fields'));
      case 'to_slack_blocks':
        // Slack takes a text up to so many letters, and the rest is cut off.
        return takenApart(somewhere(of('blocks')));
      case 'event_when': {
        // Its start and its end as numbers, whatever number stands there; the rest is dates and clock times.
        const { part } = written, at = asNumber(union(...['start_at', 'end_at'].map((field) => selectPath(of('event'), field))));
        return part === undefined ? union(under('start', at), under('end', at)) : part === 'start' || part === 'end' || isWorkedOut(part) ? at : empty();
      }
      case 'date_from_text':
        return under('text', collapse(of('input')));
      case 'wait':
        return under('waited_ms', asNumber(of('ms')));
      case 'enrichment-or-fetch':
        return under('fallback', new Map([...of('fallback_step')].filter(([path]) => path === '' || path === UNSEEN)));
      case 'switch':
        return union(byFirst(of('cases'), (_case, rest) => rest.join('.')), of('default'));
      case 'pluck':
        return listView(fieldOf(itemView(of('array')), written.field));
      case 'redact': {
        // By a field's bare name at any depth, as `hash_replace`.
        const gone = new Set((Array.isArray(written.fields) ? written.fields : []).filter((name) => !isWorkedOut(name)).map((name) => segmentOf(name as string)));
        return union(new Map([...of('data')].filter(([path]) => !path.split('.').some((seg) => gone.has(seg)))), collapse(of('marker')));
      }
      case 'attendee_diff': {
        const people = union(...['prior', 'current', 'prior_attendees', 'current_attendees', 'attendees'].map((arg) =>
          union(itemView(of(arg)), itemView(selectPath(of(arg), 'attendees')))));
        const person = union(...['email', 'display_name', 'response_status'].map((field) => under(field, selectPath(people, field))));
        const answer = selectPath(people, 'response_status');
        return union(under('added', listView(person)), under('removed', listView(person)), under('response_changed',
          listView(union(under('email', selectPath(people, 'email')), under('from', answer), under('to', answer)))));
      }
      case 'pii-protect': {
        const data = of('data'), tags = tagsOf(written.fields), known = asRecord(written.known);
        protectLedgers.set(stepId, data);
        if (tags === null) {
          return under('aliased', union(markUntraced(stepId, "pii-protect 'fields' is not a static tag array"), within(data)));
        }
        // `known` goes nowhere: it says what else to look for. By kind, as a tag beside it does.
        const toldBy = known ? [...tagged(of('known'), (tagsOf(known.fields) ?? []).map((tag) => ({ ...tag, path: `data.${tag.path}` })), false)] : [];
        return under('aliased', tagged(data, tags, true, toldBy.flatMap(([, kinds]) => [...kinds].filter((k) => k.startsWith('alias:')).map((k) => k.slice('alias:'.length) as PiiTaintKind))));
      }
      case 'pii-restore': {
        const dataTaint = of('data');
        const out = empty();
        unionInto(out, fromAliasSpace(dataTaint), 'restored');
        const handle = typeof written.ledger_handle === 'string' ? written.ledger_handle : '';
        const protectId = namesIn(handle)[0]?.split('.')[1];
        const orig = protectId !== undefined ? protectLedgers.get(protectId) : undefined;
        if (orig) unionInto(out, within(orig), 'restored');
        return out;
      }
      case 'hash_replace': {
        // Runtime deepReplace hashes everything under a LISTED bare key name (any
        // depth), so a path is covered when any key along it is listed; a
        // path-form entry never matches, a non-array `fields` is a no-op.
        const dataTaint = of('data');
        const bareNames = new Set(
          Array.isArray(written.fields)
            ? written.fields.filter(
                (f): f is string => typeof f === 'string' && !/[.[\]]/.test(f),
              )
            : [],
        );
        const hashed = empty();
        for (const [path, kinds] of dataTaint) {
          const covered = path.split('.').some(
            (seg) => seg !== PII_LIST_SEGMENT && bareNames.has(seg),
          );
          hashed.set(
            path,
            new Set(
              [...kinds].map((k): PiiTaintKind =>
                covered && k !== 'untraced' && !k.startsWith('alias:')
                  ? (`alias:${k}` as PiiTaintKind)
                  : k,
              ),
            ),
          );
        }
        const out = empty();
        unionInto(out, hashed, 'data');
        // the token→value mapping holds the REAL values of hashed fields
        unionInto(out, within(dataTaint), 'mapping');
        return out;
      }
      case 'hash_restore':
        // The data itself comes back, with the real values in it: no `data` around it, as `hash_replace` has. They are in the
        // mapping, and stand wherever a token does.
        return union(fromAliasSpace(of('data')), somewhere(of('mapping')));
      default:
        return markUntraced(stepId, `structural transform '${transform}' has no handler`);
    }
  };

  for (const s of steps) {
    const stepId = typeof s.id === 'string' ? s.id : '';
    if (stepId === '') continue;

    // foreach binding: `{{item.*}}` inside this step resolves to the foreach
    // array's ITEM profile (one element's view).
    const itemProfile =
      s.foreach !== undefined ? itemView(valueTaint(s.foreach, null)) : null;
    /** Keeps what the step gives. ⛔ A loop gives a list, each entry with its `result` and the `item` it was at. Until
     *  2026-12-25 the result was kept as if there were no loop, so each email read in one and handed to an AI counted as none. */
    const keep = (given: Profile): void => {
      profiles.set(stepId, itemProfile === null ? given : listView(union(under('result', given), under('item', itemProfile))));
    };

    if (s.guard !== undefined) {
      keep(empty());
      continue;
    }
    if (s.transform !== undefined) {
      const of = (arg: string): Profile => (s[arg] === undefined ? empty() : valueTaint(s[arg], itemProfile));
      keep(flowOf(typeof s.transform === 'string' ? s.transform : '', s, of, stepId, (text) => piecesOf(text, itemProfile)));
      continue;
    }

    const op = typeof s.op === 'string' ? s.op : undefined;
    // D-182 — a CLOSED-KIND kernel op-step (`core.ai.prompt`, `core.mail.get`, …)
    // reaches the LLM / produces PII EXACTLY as its backing kernel ingredient, and
    // its `args` ARE that ingredient's `input`. Resolve it to the backing slug + args
    // view so the egress detection and the source classifier (keyed on the kernel
    // ingredient slug, checked before `op`) treat it identically to the legacy
    // ingredient step. Non-closed-kind ops (bare canonical `deal.search`, tool
    // `web.search`, Tier-P, `core.crm.*`) have no registry backing slug → `slug`
    // stays undefined and the existing `op`-keyed classifier path runs unchanged.
    const backingSlug = op !== undefined ? kernelOpBackingSlug(op) : undefined;
    const slug =
      typeof s.ingredient === 'string' ? s.ingredient : backingSlug;
    const inputSource = backingSlug !== undefined ? s.args : s.input;

    if (slug !== undefined && isAiSlug(slug)) {
      // ── Egress point ──
      const inputRec = asRecord(inputSource) ?? {};
      // The executor's per-element BATCH alias pass (tag paths item-relative)
      // engages only for a top-level llm.data list WITH a non-empty id_field.
      const idField = inputRec['llm.id_field'];
      const batchActive = typeof idField === 'string' && idField !== '';
      const perKey = new Map<string, Profile>();
      const reached = empty();
      // Per-ref provenance (`sources`): the value-level taint below collapses
      // interpolated strings, so the per-ref selection profile is recorded
      // here, before the smear — it is the only place a bracket synthesizer
      // can learn WHICH upstream output carries the taint.
      const sources: PiiEgressSource[] = [];
      const seenSources = new Set<string>();
      const rawIn = (ref: string, item: Profile | null): PiiEgressSource['profile'] => Object.fromEntries([...refTaint(ref, item)]
        .map(([p, kinds]) => [p, IDENTIFIER_KIND_ORDER.filter((k) => kinds.has(k))] as const).filter(([, kinds]) => kinds.length > 0));
      const collectSources = (key: string, v: unknown): void => {
        if (typeof v === 'string') {
          for (const r of namesIn(v)) {
            const dedup = `${key} ${r}`;
            if (seenSources.has(dedup)) continue;
            seenSources.add(dedup);
            const raw = rawIn(r, itemProfile);
            if (Object.keys(raw).length > 0) sources.push({ input_key: key, ref: r, profile: raw });
          }
          return;
        }
        if (Array.isArray(v)) {
          for (const el of v) collectSources(key, el);
          return;
        }
        const nested = asRecord(v);
        if (nested) for (const val of Object.values(nested)) collectSources(key, val);
      };
      const { foreach, input: _input, args: _args, ...around } = s, beside: Record<string, unknown> = around;
      for (const [key, value] of Object.entries(inputRec)) {
        // `llm.*` = the contracted/api surface. `chat.*` is retained
        // for legacy manifest traces and is model-bound payload.
        const isPayload =
          (key.startsWith('llm.') && !LLM_NON_PAYLOAD_KEYS.has(key))
          || key.startsWith('chat.');
        if (!isPayload) {
          beside[key] = value;
          continue;
        }
        const whole = valueTaint(value, itemProfile, true);
        // A place in a list the recipe wrote out is, to a batch, an entry like any other.
        const taint = key === 'llm.data' && batchActive ? byFirst(whole, (first, rest) => pathOf(isEntry(first) ? PII_LIST_SEGMENT : first, rest)) : whole;
        if (taint.size > 0) perKey.set(key, taint);
        unionInto(reached, taint);
        collectSources(key, value);
      }

      // Declared protections.
      // legacy step-level pii_fields: hash_replace deep-matches BARE key names
      // at any depth and hashes everything under each; a path-form entry
      // ('contacts[].email', 'a.b') matches nothing (validate-pii reports those
      // as ineffective).
      const legacyBareNames = new Set(
        Array.isArray(s.pii_fields)
          ? s.pii_fields.filter(
              (p): p is string => typeof p === 'string' && !/[.[\]]/.test(p),
            )
          : [],
      );
      const piiFieldsMap = asRecord(inputRec['llm.pii_fields']);
      const declared = isBatchCapableAISlug(slug) ? tagsOf(piiFieldsMap) ?? [] : [];

      const uncovered: PiiUncoveredPath[] = [];
      const legacyContent: PiiLegacyContentPath[] = [];
      for (const [key, taint] of perKey) {
        const left = key === 'llm.data' ? tagged(taint, declared, batchActive) : taint;
        for (const [path, kinds] of taint) {
          const raw = IDENTIFIER_KIND_ORDER.filter((k) => kinds.has(k));
          if (raw.length === 0) continue;
          const segs = path.split('.');
          // The step-level hash replaces EVERYTHING under a named key, so any key
          // along the path covers it. The outermost one is the key the hash hits
          // first. ⛔ It used to be the LAST key only, for a walk that left a list
          // under a named key in clear — mail `to` / `cc`, which the classifier
          // profiles as plain paths, read covered while every address went out.
          const namedSegment = segs.find(
            (sgm) => sgm !== PII_LIST_SEGMENT && legacyBareNames.has(sgm),
          );
          // Recorded even where `llm.pii_fields` also tags it: the step-level hash
          // runs first, at dispatch, so the content tag would only see the token.
          if (raw.includes('content') && namedSegment !== undefined) {
            legacyContent.push({ input_key: key, path, entry: namedSegment });
          }
          const stays = (k: PiiTaintKind): boolean => namedSegment === undefined && left.get(path)!.has(k);
          if (raw.some(stays)) uncovered.push({ input_key: key, path, kinds: raw.filter((k) => k === 'content' || stays(k)) });
        }
      }

      const reachedKinds = allKinds(reached);
      const untraced = reachedKinds.has('untraced');
      const rawReached = [...reachedKinds].filter(
        (k) => k !== 'untraced' && !k.startsWith('alias:'),
      );
      const uncoveredIdentifier = uncovered.some((u) =>
        u.kinds.some((k) => k !== 'content'),
      );
      const uncoveredAny = uncovered.length > 0;

      const verdict: PiiEgressVerdict =
        uncoveredIdentifier ? 'pii_reaches_llm'
        : uncoveredAny ? 'content_reaches_llm'
        : untraced ? 'pii_untraced'
        : rawReached.length > 0 ? 'protected_declared'
        : reachedKinds.size > 0 ? 'protected_alias'
        : 'clean';

      findings.push({
        step_id: stepId,
        slug,
        verdict,
        kinds: [...reachedKinds].sort(),
        uncovered,
        sources,
        ...(typeof foreach === 'string' && isPureRef(foreach) && sources.some(({ ref }) => isOfItem(ref))
          && !refsIn(beside).some(({ ns, path }) => ns === 'item' && Object.keys(rawIn(`item.${path}`, itemProfile)).length > 0)
          ? { loop: { ref: namesIn(foreach)[0]!, profile: rawIn(namesIn(foreach)[0]!, null) } } : {}),
        told: sources.some((source) => Object.entries(source.profile).some(([path, kinds]) =>
          identifiers(kinds).length > 0 && (kinds.includes('content') || path.split('.').some(isOutOfReach)))) ? whatIsOne() : {},
        declared: {
          legacy_pii_fields: [...legacyBareNames],
          llm_pii_fields: Object.fromEntries(
            Object.entries(piiFieldsMap ?? {}).filter(
              (e): e is [string, string] => typeof e[1] === 'string',
            ),
          ),
          batch: batchActive,
        },
        untraced,
        legacy_content: legacyContent,
      });

      // The model may echo any (restored) input value into any output field:
      // collapse de-aliased input taint onto the whole output. (A protected
      // input is RESTORED post-call by the executor / restore step, so
      // downstream consumers see real values again.) A server classifier may
      // additionally describe the model's semantic output shape — for example,
      // ai-summarize.summary is content even when its opaque file-ref input
      // cannot be statically inspected. Apply that profile only AFTER judging
      // this call, then carry it to downstream consumers.
      const said = within(fromAliasSpace(reached));
      const outputProfile: Profile = said.size === 0 ? said : new Map([['', allKinds(said)]]);
      const classifiedOutput = classifier?.({ ingredient: slug, op, input: asRecord(inputSource) ?? {} });
      if (classifiedOutput) {
        for (const [path, kinds] of Object.entries(classifiedOutput)) {
          const current = outputProfile.get(path) ?? new Set<PiiTaintKind>();
          for (const kind of kinds) current.add(kind);
          outputProfile.set(path, current);
        }
      }
      keep(outputProfile);
      continue;
    }

    if (slug !== undefined || op !== undefined) {
      const classified = classifier?.({ ingredient: slug, op, input: asRecord(inputSource) ?? {} });
      if (classified) {
        const prof = empty();
        for (const [path, kinds] of Object.entries(classified)) {
          prof.set(path, new Set(kinds));
        }
        keep(prof);
      } else {
        keep(empty());
      }
      continue;
    }

    keep(empty());
  }

  const pii_untraced =
    findings.some((f) => f.untraced || f.verdict === 'pii_untraced');

  return { findings, untraced_steps: untracedSteps, pii_untraced };
};

/* ──────────────── Auto-injection plan (the § 7 "auto-inject" half) ─────── */

/**
 * One computed injection: add these `llm.pii_fields` entries to the step's
 * input (union with any author-declared map; the author's kind wins on a
 * path collision). Only derived for batch-capable contracted slugs whose
 * uncovered taint sits entirely on STRUCTURED `llm.data` paths — the shapes
 * the executor's alias→call→restore round-trip handles today.
 */
export interface PiiFieldInjection {
  step_id: string;
  slug: string;
  /** Path → kind, ready to merge into `input['llm.pii_fields']`. */
  fields: Readonly<Record<string, EntityFieldPrivacy>>;
}

/** Why a finding could not be auto-protected (surface-to-author territory). */
export interface PiiInjectionGap {
  step_id: string;
  slug: string;
  reason:
    /** `ai-prompt` / `ai-compare` — `llm.pii_fields` is undefined
     *  for these; the fix is an upstream `pii-protect` bracket. */
    | 'slug_not_contracted'
    /** Taint arrives on a non-`llm.data` payload key, as the whole value, or in a text whose names nothing tells: a tag on
     *  the step's own input does not reach that. */
    | 'unstructured_payload'
    /** Flow opacity — `pii_untraced` (nothing concrete to cover). */
    | 'untraced';
}

export interface AutoPiiInjectionPlan {
  injections: readonly PiiFieldInjection[];
  gaps: readonly PiiInjectionGap[];
}

export const deriveAutoPiiFieldInjections = (
  trace: RecipePiiTrace,
): AutoPiiInjectionPlan => {
  const injections: PiiFieldInjection[] = [];
  const gaps: PiiInjectionGap[] = [];
  for (const f of trace.findings) {
    if (f.verdict === 'pii_untraced') {
      gaps.push({ step_id: f.step_id, slug: f.slug, reason: 'untraced' });
      continue;
    }
    if (f.verdict !== 'pii_reaches_llm' && f.verdict !== 'content_reaches_llm') continue;
    if (!isBatchCapableAISlug(f.slug)) {
      gaps.push({ step_id: f.step_id, slug: f.slug, reason: 'slug_not_contracted' });
      continue;
    }
    // Injection never flips a step into batch mode — but under an AUTHORED batch call (`llm.id_field` set) tag paths apply
    // ITEM-relative over the top-level list, so a `[].`-prefixed path injects as its remainder.
    const fields: Record<string, EntityFieldPrivacy> = {};
    const reached = f.uncovered.every(({ input_key, path, kinds }) => {
      const tag = f.declared.batch && path.startsWith(PII_LIST_SEGMENT) ? path.slice(PII_LIST_SEGMENT.length + 1) : path;
      const told = !kinds.includes('content') || identifiers(kinds).every((k) => k === 'email');
      fields[tag] = piiTagKind(kinds);
      return input_key === 'llm.data' && tag !== '' && told && !tag.split('.').some(isOutOfReach);
    });
    if (!reached) {
      gaps.push({ step_id: f.step_id, slug: f.slug, reason: 'unstructured_payload' });
      continue;
    }
    // A content-only injection is injected too (owner ruling, 2026-10-05). A
    // content tag hides what the identifier pass seeded plus — on a server —
    // the warehouse's known contacts and every email in the text (D-316
    // amendment), so it is no longer decorative. It still misses identifiers
    // the warehouse lacks; the posture summary says exactly what it hides.
    injections.push({ step_id: f.step_id, slug: f.slug, fields });
  }
  return { injections, gaps };
};

/* ──────────────── § 7 third slice — surfacing wire shapes ──────────────── */

/** One display-ready disclosure line about one AI step. The MESSAGE is the
 *  surface: built once server-side (`@recued/recipes`
 *  `summarizeRecipePiiPosture`) and rendered verbatim by every consumer —
 *  the packs install dialog, the webclient recipes view, and the MCP
 *  `recued_saveRecipe` tool result — so the teaching cannot drift between
 *  the human's modal and the model's tool result (the § 8 targeting-guard
 *  precedent). Messages name step ids, input paths, and PII KINDS — never
 *  data values. */
export interface RecipePiiPostureLine {
  step_id: string;
  message: string;
}

/** What a recipe's AI steps read of people, as surfaced at install / save /
 *  Kitchen, in the owner's words. Wire shape only: the builder lives in
 *  `@recued/recipes` (it needs the trace + applicator); the canonical classifier
 *  composition is server-side. The contacts the server knows, and every email
 *  address and link, are hidden in each of these steps whatever stands here
 *  (`hideInCall`): the lines are about whom a step names beside them. */
export interface RecipePiiPostureSummary {
  /** One line on what the AI gets. Empty when no step was found to read about a
   *  person (`infos` / `warnings` may still carry lines, e.g. a declaration that
   *  hides nothing). */
  headline: string;
  /** AI steps whose data is hidden at run time (`llm.pii_fields` injection, or a
   *  `pii-protect` / `pii-restore` pair around the step). Not a warning. */
  auto_protected: readonly RecipePiiPostureLine[];
  /** What the owner should know of: people go to the AI as they are, because
   *  hiding is turned off in the settings, or a declaration hides nothing. */
  warnings: readonly RecipePiiPostureLine[];
  /** What stays readable with hiding on: a value the step also decides by, and
   *  a flow the trace could not follow. */
  infos: readonly RecipePiiPostureLine[];
}

/** One recipe's posture inside a multi-recipe result (`packs.install`
 *  `pii_disclosure`, the `recipe.pii` rpc). */
export interface RecipePiiDisclosureEntry {
  recipe_id: string;
  summary: RecipePiiPostureSummary;
}

/** True when the summary carries anything worth rendering — consumers omit
 *  empty summaries so absence keeps meaning "nothing to disclose". */
export const recipePiiPostureHasContent = (
  summary: RecipePiiPostureSummary,
): boolean =>
  summary.headline !== ''
  || summary.auto_protected.length > 0
  || summary.warnings.length > 0
  || summary.infos.length > 0;
