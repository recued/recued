import type { ConditionOp, Condition } from '@recued/contracts';
import { CANONICAL_SYSTEM_FIELDS, formatHint, interpolationText } from '@recued/contracts';
import { canonicalJSONStringifyStrict } from '@recued/crypto/canonical-json';
import type { TransformFn, SortField, ReduceOp } from './types.js';
import { getField, evaluateOp } from './evaluate.js';
import { evaluateMathExpression } from './numeric.js';
import { applyValueParam, getTransformSchema } from './schemas.js';

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const setSafe = (
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void => {
  if (DANGEROUS_KEYS.has(key)) return;
  target[key] = value;
};

/** D-119 Phase 12 — copy `_id` + `_collection` from `source` onto
 *  `target` when the source carries them and target doesn't. Used by
 *  `map.expression` to keep object-template projections canonical-
 *  ref-addressable by default. Author-supplied `_*` in the template
 *  always wins. Mongo / CouchDB convention. */
const preserveCanonicalFields = (
  source: unknown,
  target: Record<string, unknown>,
): Record<string, unknown> => {
  if (source == null || typeof source !== 'object' || Array.isArray(source)) {
    return target;
  }
  const src = source as Record<string, unknown>;
  for (const sf of CANONICAL_SYSTEM_FIELDS) {
    if (
      Object.prototype.hasOwnProperty.call(src, sf) &&
      !Object.prototype.hasOwnProperty.call(target, sf)
    ) {
      target[sf] = src[sf];
    }
  }
  return target;
};

export const filter: TransformFn = (p) => {
  const arr = p.array as unknown[];
  if (!Array.isArray(arr)) return [];

  if (Array.isArray(p.conditions)) {
    const conds = p.conditions as Condition[];
    // mode 'all' (default) → AND across conditions (every must match)
    // mode 'any'           → OR  across conditions (at least one matches)
    const useAny = p.mode === 'any';
    const predicate = (item: unknown): boolean => {
      const test = (c: Condition): boolean =>
        evaluateOp(getField(item, c.field), c.operator as ConditionOp, c.value);
      return useAny ? conds.some(test) : conds.every(test);
    };
    return arr.filter(predicate);
  }

  // Single-condition mode: { array, field, operator, value }
  const field = p.field as string;
  const op = p.operator as ConditionOp;
  return arr.filter(item => evaluateOp(getField(item, field), op, p.value));
};

export const sort: TransformFn = (p) => {
  const arr = p.array as unknown[];
  if (!Array.isArray(arr)) return [];
  const fields = (p.fields ?? [{ field: p.field, direction: p.direction ?? 'asc' }]) as SortField[];
  return [...arr].sort((a, b) => {
    for (const { field, direction } of fields) {
      const av = getField(a, field), bv = getField(b, field);
      // Missing values (null / undefined) always sort LAST, regardless of
      // `direction`. A desc sort must NOT float them to the top — otherwise a
      // "top N by value" ranking on a nullable field (e.g. deal amount, account
      // revenue) would rank the value-LESS rows #1. So the null verdict is
      // direction-INDEPENDENT; `direction` only orders the present values.
      if (av == null || bv == null) {
        if (av == null && bv == null) continue; // tie on this field → next field
        return av == null ? 1 : -1; // the missing one goes after the present one
      }
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      if (cmp !== 0) return direction === 'desc' ? -cmp : cmp;
    }
    return 0;
  });
};

export const map: TransformFn = (p, ctx) => {
  const arr = p.array as unknown[];
  if (!Array.isArray(arr)) return [];

  // Expression mode: { array, expression, output_field? }
  // The expression is either a simple {{item.path}} lookup, an object/array
  // template with embedded {{item.*}} refs, or a math expression that mixes
  // operators and {{item.*}} references (e.g. "{{item.amount}} * {{item.prob}} / 100").
  //
  // When output_field is provided, the computed value is attached to each
  // original item as a new field — downstream steps like `sum` can then
  // aggregate that field. Without output_field, returns a flat array of
  // computed values.
  if (p.expression !== undefined) {
    const outputField = p.output_field as string | undefined;
    return arr.map(item => {
      const value = resolveExpression(p.expression, item, ctx.numericExpressionValue);
      if (outputField) {
        // Spread on item already preserves `_*`; nothing extra needed.
        const out = { ...(item as Record<string, unknown>) };
        setSafe(out, outputField, value);
        return out;
      }
      // D-119 Phase 12 — when the expression projects an object
      // template, the resulting object loses the source item's
      // canonical refs unless we copy them. Other expression shapes
      // (pure ref returning a scalar, math expression returning a
      // number, raw value) deliberately leave the canonical realm —
      // they're not record projections.
      if (
        value !== null
        && typeof value === 'object'
        && !Array.isArray(value)
      ) {
        return preserveCanonicalFields(item, value as Record<string, unknown>);
      }
      return value;
    });
  }

  // Apply mode: { array, apply, field?, ...params, output_field }
  if (p.apply) {
    // An unknown apply target is a silent-corruption hazard, not a degrade
    // case: returning the array unchanged ships rows whose output_field is
    // simply missing, and downstream filters / aggregates compute on
    // nothing (s13 spot-run: two recipes shipped with ingredient slugs in
    // `apply` and never produced a real result). Fail loud — the validator
    // rejects this at authoring time; this throw covers dynamic shapes.
    const fn = ctx.getTransform?.(p.apply as string);
    if (!fn) {
      throw new Error(
        `map apply: "${String(p.apply)}" is not a registered transform`
        + ` — ingredient slugs cannot run inside a transform step; use a`
        + ` foreach ingredient step (or D-162 batch mode for ai-*) instead`,
      );
    }
    // Inject the per-item value under the TARGET transform's value param
    // (shared table — see APPLY_VALUE_PARAM in schemas.ts). The legacy
    // field-present → `from` rule fed every non-date_diff target an
    // undefined value.
    const valueParam = applyValueParam(p.apply as string);
    // A target whose schema never declares that param cannot RECEIVE the item
    // value: it computes on undefined and returns its own empty case, once per
    // row, with nothing raised. `join` did exactly that before it was added to
    // the table — every row got `""` because join reads `array` and the value
    // arrived as `input`. The recipe validator already refuses this at
    // authoring time (`apply_target_incompatible`, derived from the same
    // schema); this is the dynamic-shape half that the unregistered-target
    // throw above already covers for its own case. A target with no schema
    // entry at all is left alone rather than guessed at.
    const targetSchema = getTransformSchema(p.apply as string);
    if (targetSchema !== undefined && !(valueParam in targetSchema)) {
      throw new Error(
        `map apply: "${String(p.apply)}" has no "${valueParam}" parameter`
        + ` — it cannot receive the per-item value and would compute on`
        + ` undefined for every row; use expression mode or a different target`,
      );
    }
    const outputField = p.output_field as string;
    const { array: _, apply: __, output_field: ___, ...subParams } = p;
    return arr.map(item => {
      // No `field`: the target gets the whole row — what one that reads a
      // record rather than a value needs (`event_when`).
      const value = p.field === undefined ? item : getField(item, p.field as string);
      const input = { ...subParams, [valueParam]: value };
      const result = fn(input as Record<string, unknown>, ctx);
      const out = { ...(item as Record<string, unknown>) };
      setSafe(out, outputField, result);
      return out;
    });
  }

  return arr;
};

/** Single-object analogue of `map` for the connection-agnostic single-object
 *  RESPONSE projection (read / create / update — ops that return ONE record, not a
 *  collection). `map` over a non-array returns `[]`, so it can't project a lone
 *  record; `project` applies the SAME projection template to a single object and
 *  returns the projected object. It's exactly "one map iteration": the template's
 *  `{{item.<field_path>}}` refs resolve against the single record `obj` via the
 *  shared `resolveExpression`, so the G2 `{{item.x | number}}` numeric +
 *  `{{item.x | date_ms}}` date coercions, nested object/array templates, and
 *  pure-ref type-preservation all behave identically to the `map` expression path.
 *  A null / non-object (incl. array) input → `null`. */
export const project: TransformFn = (p, ctx) => {
  const obj = p.object;
  if (obj === null || obj === undefined || typeof obj !== 'object' || Array.isArray(obj)) return null;
  return resolveExpression(p.expression, obj, ctx.numericExpressionValue);
};

/** Regex used to both detect and substitute {{item.path}} references. */
/** ⛔ The character class includes `-` because JSON APIs use kebab-case constantly and
 *  the omission failed SILENTLY. `{{item.first-release-date}}` did not match, fell through
 *  to the "return as-is" branch, and the LITERAL TEMPLATE STRING was written into the
 *  projected row — a column reading `{{item.first-release-date}}` instead of `1979-11-30`,
 *  with nothing raised. Found while binding MusicBrainz, whose payload is kebab-case
 *  throughout (`first-release-date`, `primary-type`, `artist-credit`, `release-groups`).
 *
 *  ⚠ Widening is safe and was measured: a hyphen INSIDE `{{item.…}}` is unambiguously part
 *  of the key, because the ref cannot extend past its closing `}}` — so a math expression
 *  like `"{{item.a}} - {{item.b}}"` is untouched. And it can only turn a passthrough into a
 *  resolution: at the time of the change ZERO shipped recipes used a hyphenated `item` ref,
 *  so no existing behaviour changes. Plain `{{step.x.a-b}}` refs already resolved — only
 *  these six item-scoped patterns were narrow.
 *
 *  ⛔⛔ AND THEY WERE NARROW IN A SECOND WAY, FOUND THE SAME WAY: the first path
 *  character required a LETTER, so `{{item.0}}` matched nothing and shipped as
 *  literal text. `getField` has always indexed an array by a numeric segment
 *  (`if (!Number.isNaN(n) && Array.isArray(acc)) return acc[n]`) — only the
 *  regex disagreed. `track-flight-opensky` reads OpenSky state vectors, which
 *  ARE positional arrays, and rendered `{{item.0}}` for every one of twelve
 *  fields while reporting success. Twice now this comment's own list has been
 *  the thing that was wrong; the corpus check beside these tests is what will
 *  notice the third time. */
const ITEM_REF_RE = /\{\{\s*item(?:\.([\w][\w.-]*))?\s*\}\}/g;

/** Hint-aware variant for the interpolation case: `{{item.path:currency}}`.
 *  The optional `:hint` group mirrors the engine value system — a hint
 *  formats during STRING interpolation only (Case 2.5); a pure single ref
 *  ignores it and preserves type (Case 1). The math case stays hint-blind
 *  on the plain regex: a formatted string inside arithmetic is authoring
 *  nonsense, and degrading it to interpolation keeps the output readable. */
const ITEM_REF_HINT_RE = /\{\{\s*item(?:\.([\w][\w.-]*))?(?::([a-zA-Z_]+))?\s*\}\}/g;

/** Single `{{item.path | number}}` numeric-coercion form. The `| number` filter
 *  sits INSIDE the braces, so this is deliberately invisible to `ITEM_REF_RE`
 *  (which requires `}}` straight after the path) — a coercion expression is never
 *  mistaken for a plain ref by the math / interpolation cases. See
 *  `resolveExpression` Case 1.5. */
const ITEM_NUMERIC_COERCE_RE = /^\{\{\s*item(?:\.([\w][\w.-]*))?\s*\|\s*number\s*\}\}$/;

/** Single `{{item.path | date_ms}}` date-coercion form (G2 datetime unify) — the
 *  sibling of `| number` for canonical `datetime` (`date_ms`) fields. Same
 *  inside-the-braces shape, so it is equally invisible to the plain-ref / math /
 *  interpolation regexes. See `resolveExpression` Case 1.6. */
const ITEM_DATE_COERCE_RE = /^\{\{\s*item(?:\.([\w][\w.-]*))?\s*\|\s*date_ms\s*\}\}$/;

/** D-190 — email local-part projection hint (`{{item.path | local_part}}`): the
 *  substring before the FIRST '@' of the resolved value. Same inside-the-braces
 *  shape as the number / date_ms coercions, invisible to the plain-ref / math /
 *  interpolation regexes. See `resolveExpression` Case 1.7. */
const ITEM_LOCAL_PART_RE = /^\{\{\s*item(?:\.([\w][\w.-]*))?\s*\|\s*local_part\s*\}\}$/;

/** Boolean coercion for the `$ternary` condition. A vendor flag arrives as a real
 *  boolean (Salesforce `IsClosed`) OR a "true"/"false" STRING (HubSpot returns all
 *  properties as strings), and a missing flag is falsey. Treat ONLY real `true` or
 *  the string "true" (case-insensitive) as truthy — `Boolean("false")` would be a
 *  silent bug. */
const coerceBool = (v: unknown): boolean =>
  v === true || (typeof v === 'string' && v.toLowerCase() === 'true');

/** One item-scoped field read, where an ABSENT path means the element ITSELF.
 *
 *  ⛔⛔ `{{item}}` USED TO SHIP AS LITERAL TEXT. Every item regex below required
 *  `item.<path>`, so a bare reference matched none of them and fell to
 *  `resolveExpression`'s last case — "Anything else: returned as-is". Six
 *  shipped recipes mapped a STRING array (urls, terms, claim lines, checklist
 *  labels) into objects, which is precisely the shape where there IS no path to
 *  write, and every one of them rendered the characters `{{item}}` while
 *  reporting success. `open-document-request` wrote them into Records as
 *  document labels, where the matcher then classified against them.
 *
 *  🔑 IT WAS ALREADY THE RULE EVERYWHERE ELSE. `resolveRef` ends
 *  `return path ? walkPath(store, path) : store` — a bare `{{item}}` under a
 *  `foreach` has always resolved to the element, which is why 97 of the corpus's
 *  103 bare references work and why authors keep reaching for it here. This
 *  makes `map` agree with its own sibling rather than inventing a meaning.
 *
 *  ⚠ In a `map` nested under a `foreach`, the MAP's element wins — the innermost
 *  binding, which is what `{{item.<path>}}` already does. */
const itemField = (item: unknown, path: string | undefined): unknown =>
  (path === undefined || path === '' ? item : getField(item, path));

/** Evaluate a map expression in the context of a single array item.
 *
 *  Supported shapes:
 *   1. Pure string reference: "{{item.amount}}" → returns the raw field value
 *      (preserves type — number stays number, object stays object)
 *   2. Math expression mixing refs + operators: "{{item.amount}} * {{item.prob}} / 100"
 *      → substitutes each ref with its numeric value, evaluates via the safe
 *      recursive-descent math parser (shared with the `math` transform)
 *   3. Object or array template: recursively resolves embedded {{item.*}} refs,
 *      preserving structure. Used when projecting items into a new shape.
 *   4. Anything else: returned as-is.
 */
function resolveExpression(expr: unknown, item: unknown, numericValue?: (value: unknown) => number): unknown {
  if (typeof expr === 'string') {
    // Case 1: single ref, entire string is {{item.path}} (an optional
    // `:hint` is accepted and IGNORED — the value-system rule: pure refs
    // preserve type, hints only format string interpolation).
    const singleMatch = /^\{\{\s*item(?:\.([\w][\w.-]*))?(?::[a-zA-Z_]+)?\s*\}\}$/.exec(expr);
    if (singleMatch) return itemField(item, singleMatch[1]);

    // Case 1.5: numeric coercion — `{{item.path | number}}`. Coerce the field to a
    // real number via Number() (so a numeric STRING like "30000" or an exponent
    // form like "1e-7" becomes a number), preserving a missing / empty / non-finite
    // value as null (NOT 0 — a 0 would wrongly satisfy is_not_null / equal 0 /
    // less <n>). Used by the connection-agnostic projection for `number` canonical
    // fields whose vendor value arrives as a string (G2). Returning the value
    // DIRECTLY (no math-text re-parse) is what keeps exponents + nulls correct.
    const coerceMatch = ITEM_NUMERIC_COERCE_RE.exec(expr);
    if (coerceMatch) {
      const raw = itemField(item, coerceMatch[1]);
      if (raw === null || raw === undefined || raw === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    }

    // Case 1.6: date coercion — `{{item.path | date_ms}}`. Normalize a canonical
    // `datetime` (`date_ms`) field to a single unix-MS NUMBER so the same canonical
    // field reads identically across vendors (G2 datetime unify): HubSpot returns
    // `closedate` as an epoch-ms STRING ("1735689600000"), Salesforce returns
    // `CloseDate` as an ISO string ("2025-01-15") / datetime — a pure ref would leave
    // them as two different shapes, breaking portability + numeric date compares /
    // `:date` formatting. Number()-first honors the epoch-ms (string or number) form
    // AND keeps a real ms number exact (Date.parse would re-stringify-then-parse);
    // a non-numeric value falls back to Date.parse (ISO → ms). A missing / empty /
    // WHITESPACE-only / unparseable value PRESERVES as null (NOT 0 / epoch — `Number("  ")`
    // is 0, which would wrongly satisfy is_not_null and read as 1970): we trim a string
    // first, so a blank cell is null and a PADDED epoch-ms (" 1735… ") still parses.
    // Number()-first is deliberate even for a small/compact all-digit string ("2025"):
    // the field is registry-DECLARED `date_ms` (epoch-ms), so an all-digit value IS
    // epoch-ms by contract — a vendor that emits a bare year/basic-date for a date_ms
    // field has mis-declared its schema, and an epoch-ms range gate would instead
    // silently drop legitimately old/small epoch-ms values. Mirrors Case 1.5's null
    // discipline.
    const dateMatch = ITEM_DATE_COERCE_RE.exec(expr);
    if (dateMatch) {
      const raw = itemField(item, dateMatch[1]);
      if (raw === null || raw === undefined) return null;
      const trimmed = typeof raw === 'string' ? raw.trim() : raw;
      if (trimmed === '') return null;
      const n = Number(trimmed);
      if (Number.isFinite(n)) return n;
      const parsed = Date.parse(String(trimmed));
      return Number.isNaN(parsed) ? null : parsed;
    }

    // Case 1.7: email local-part — `{{item.path | local_part}}`. The substring
    // before the FIRST '@' of the resolved value (D-190 — the contact `name`
    // concat's email fallback projects "alice", not "alice@x.com"). No '@' →
    // the whole trimmed value (a malformed/non-email value passes through);
    // missing/empty → null; a leading '@' (empty local part) → "" so the
    // `$concat` fallback drops it to null. Mirrors Cases 1.5 / 1.6's null discipline.
    const localMatch = ITEM_LOCAL_PART_RE.exec(expr);
    if (localMatch) {
      const raw = itemField(item, localMatch[1]);
      if (raw === null || raw === undefined) return null;
      const trimmed = String(raw).trim();
      if (trimmed === '') return null;
      const at = trimmed.indexOf('@');
      return at === -1 ? trimmed : trimmed.slice(0, at);
    }

    // Case 2: math expression — has operators AND at least one {{item.*}} ref
    ITEM_REF_RE.lastIndex = 0; // global regex carries state across CALLS
    // ⛔ An operator is not enough. Every Records reference is `<entity>/<id>`,
    // so `"rental_contract/{{item.id}}"` contains `/` and was read as DIVISION:
    // the ref substituted to a number, `rental_contract/0` evaluated, and the
    // whole thing resolved to null. Silently — a seeded grid row arrived with a
    // null tenancy and the write failed downstream for an unrelated-looking
    // reason. No ref could ever be built inline in a map expression, which is
    // why the corpus builds them in a `template` step instead.
    //
    // Real arithmetic has nothing but refs, numbers, operators and whitespace
    // between its parts. Anything else — a word, a slash in a path — means the
    // author wrote text, so it falls through to interpolation below.
    ITEM_REF_RE.lastIndex = 0;
    // Strip the refs and the function names `evaluateMathExpression` supports
    // (min, max, abs, ceil, floor, round) — what remains of REAL arithmetic is
    // only digits, operators, parens and whitespace. `round({{item.minutes}} *
    // 125 / 60 * 100) / 100` is arithmetic; `rental_contract/{{item.id}}` is
    // not, and the difference is a word that is not a function.
    //
    // ⚠ A first cut checked the leftovers without stripping the functions, and
    // broke every priced line in `billable-hours` and `invoice-book` — the
    // guard has to know what the evaluator accepts, or it rejects the
    // expressions it exists to protect.
    const withoutRefs = expr
      .replace(ITEM_REF_RE, ' ')
      .replace(/\b(?:min|max|abs|ceil|floor|round)\b/g, ' ');
    // ⛔ AND PARENTHESES ALONE ARE NOT ARITHMETIC. `{{item.name}} ({{item.id}})`
    // — a label — leaves only `( )` once its refs are stripped, which passed the
    // character test: both refs became numbers, `0 (0)` evaluated, and every
    // label in the list read "0". Silently, like the slash case above (found
    // 2026-10-04 listing Home Assistant cameras). Arithmetic needs an operator,
    // or a call to one of the functions the evaluator knows — `abs({{item.x}})`
    // has no operator and is the one such expression in the corpus.
    const looksArithmetic = /^[\d\s+\-*/%().,]*$/.test(withoutRefs)
      && (/[+\-*/%]/.test(withoutRefs) || /\b(?:min|max|abs|ceil|floor|round)\s*\(/.test(expr));
    ITEM_REF_RE.lastIndex = 0;
    if (ITEM_REF_RE.test(expr) && /[+\-*/%()]/.test(expr) && looksArithmetic) {
      ITEM_REF_RE.lastIndex = 0; // reset after .test()
      const substituted = expr.replace(ITEM_REF_RE, (_, path) => {
        const v = itemField(item, path);
        const n = numericValue ? numericValue(v) : Number(v);
        if (numericValue && !Number.isFinite(n)) throw new Error('arithmetic item reference is not a finite number');
        return Number.isFinite(n) ? String(n) : '0';
      });
      const answer = evaluateMathExpression(substituted);
      return numericValue ? numericValue(answer) : answer;
    }

    // Case 2.5: interpolation — has {{item.*}} ref(s) but NO math operators
    // (e.g. "{{item.company}} news last 7 days"). Substitute each item ref via
    // `interpolationText`, the same garble-aware text form as the engine's own
    // interpolation (an object field renders compact JSON, never
    // "[object Object]"); a `:hint` suffix formats via the engine's
    // `formatHint` ("{{item.raw_total:currency}}" → "$499,000") — pre-fix
    // the hinted refs failed every regex and survived as literal braces
    // (s13 spot-run: forecast-open-deals' monthly text reached the model
    // half-garbled). Reached when the engine deferred item refs for a map
    // expression (deferItem); non-deferred contexts never hand a raw item
    // ref to a map.
    ITEM_REF_HINT_RE.lastIndex = 0;
    if (ITEM_REF_HINT_RE.test(expr)) {
      ITEM_REF_HINT_RE.lastIndex = 0;
      return expr.replace(ITEM_REF_HINT_RE, (_, path: string, hint?: string) => {
        const value = itemField(item, path);
        return hint
          ? formatHint(value, hint as Parameters<typeof formatHint>[1])
          : interpolationText(value);
      });
    }

    // Plain string without refs — return literally
    return expr;
  }

  if (typeof expr === 'object' && expr != null) {
    if (Array.isArray(expr)) return expr.map(e => resolveExpression(e, item, numericValue));
    // Case 3.5: conditional construct `{ $ternary: { if, then, else } }`. Resolve
    // `if`, BOOL-coerce it, and return the resolved `then` (truthy) or `else`. The
    // branches resolve recursively, so a `$ternary` can nest (the CRM closed-state
    // projection nests two: closed ? (won ? "won" : "lost") : "open"). Emitted by
    // the connection-agnostic resolver for a derived canonical field; a plain
    // object template never carries a `$ternary` key, so this is unambiguous.
    const ternary = (expr as Record<string, unknown>).$ternary;
    if (ternary !== undefined && typeof ternary === 'object' && ternary !== null && !Array.isArray(ternary)) {
      const t = ternary as Record<string, unknown>;
      return coerceBool(resolveExpression(t.if, item, numericValue))
        ? resolveExpression(t.then, item, numericValue)
        : resolveExpression(t.else, item, numericValue);
    }
    // Case 3.6: string concat `{ $concat: { parts: [...], separator?, fallback? } }`.
    // Resolve each part, DROP empty/whitespace ones, join the rest with `separator`
    // (default ''); when every part is empty, resolve `fallback` (else null). Emitted
    // by the connection-agnostic resolver for a `concat`-derived canonical field (the
    // cross-vendor contact `name`); a plain object template never carries a `$concat`
    // key, so this is unambiguous.
    const concat = (expr as Record<string, unknown>).$concat;
    if (concat !== undefined && typeof concat === 'object' && concat !== null && !Array.isArray(concat)) {
      const c = concat as Record<string, unknown>;
      const parts = Array.isArray(c.parts) ? c.parts : [];
      const separator = typeof c.separator === 'string' ? c.separator : '';
      const asStr = (v: unknown): string => (v === null || v === undefined ? '' : safeString(v).trim());
      const pieces = parts.map((p) => asStr(resolveExpression(p, item, numericValue))).filter((s) => s.length > 0);
      if (pieces.length > 0) return pieces.join(separator);
      if (c.fallback !== undefined) {
        const fb = asStr(resolveExpression(c.fallback, item, numericValue));
        return fb.length > 0 ? fb : null;
      }
      return null;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(expr)) {
      setSafe(out, k, resolveExpression(v, item, numericValue));
    }
    return out;
  }
  return expr;
}

export const reduce: TransformFn = (p) => {
  const arr = p.array as unknown[];
  if (!Array.isArray(arr)) return p.initial ?? null;
  if (p.operator === 'count') return arr.length;
  if (arr.length === 0) return p.initial ?? null;
  return applyReduce(arr, p.field as string, p.operator as ReduceOp, p.initial);
};

// Number()/String() on a null-prototype object (what `merge` emits) throws —
// no valueOf/toString on the chain — so coercion must never assume a primitive path.
function safeNumber(v: unknown): number {
  try { return Number(v); } catch { return NaN; }
}

function safeString(v: unknown): string {
  try { return String(v); } catch { return '[object]'; }
}

export function applyReduce(arr: unknown[], field: string, op: ReduceOp, initial?: unknown): unknown {
  if (op === 'count') return arr.length;
  const values = field ? arr.map(item => getField(item, field)) : arr;
  // Preserve observed order and types. Last listed is not the numeric maximum;
  // an absent field on that row stays null rather than selecting another row.
  if (op === 'first') return values[0] ?? null;
  if (op === 'last') return values.at(-1) ?? null;
  const nums = values.map(safeNumber).filter(n => !isNaN(n));

  if (op === 'sum') return nums.reduce((a, b) => a + b, Number(initial ?? 0));
  if (op === 'avg') return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
  if (op === 'min') return nums.length ? Math.min(...nums) : null;
  if (op === 'max') return nums.length ? Math.max(...nums) : null;
  return null;
}

export const unique: TransformFn = (p) => {
  const arr = p.array as unknown[];
  if (!Array.isArray(arr)) return [];
  if (p.keys !== undefined) {
    const keys = p.keys;
    if (p.field !== undefined || !Array.isArray(keys) || keys.length < 1 || keys.length > 32
      || !keys.every(key => typeof key === 'string' && key.length > 0 && key.length <= 160 && !DANGEROUS_KEYS.has(key))
      || new Set(keys).size !== keys.length) {
      throw new Error('unique keys need 1-32 distinct record field names and cannot be combined with field');
    }
    // Across distinct captures, equal keys may identify a changed record.
    // Keep the first equal row and surface conflicting payloads.
    const seen = new Map<string, string>();
    return arr.filter(row => {
      if (row === null || typeof row !== 'object' || Array.isArray(row) || !keys.every(key => Object.hasOwn(row, key))) {
        throw new Error('unique keys must be present on each record');
      }
      const values = row as Record<string, unknown>;
      const key = canonicalJSONStringifyStrict(keys.map(name => values[name]));
      const serialized = canonicalJSONStringifyStrict(row);
      const previous = seen.get(key);
      if (previous !== undefined) {
        if (previous !== serialized) throw new Error('unique found conflicting records for the same keys');
        return false;
      }
      seen.set(key, serialized);
      return true;
    });
  }
  if (!p.field) return [...new Set(arr)];
  const seen = new Set<unknown>();
  return arr.filter(item => {
    const v = getField(item, p.field as string);
    if (seen.has(v)) return false;
    seen.add(v);
    return true;
  });
};

export const flatten: TransformFn = (p) => {
  const arr = p.array as unknown[];
  if (!Array.isArray(arr)) return [];
  return arr.flat(Number(p.depth ?? 1));
};

export const slice: TransformFn = (p) => {
  const arr = p.array as unknown[];
  if (!Array.isArray(arr)) return [];
  return arr.slice(Number(p.start ?? 0), p.end === undefined ? undefined : Number(p.end));
};

/** Split an array into fixed-size runs — the missing half of the D-226 records
 *  `batch` action, whose `RECORDS_MAX_BATCH_OPS = 100` cap a recipe previously had
 *  no way to feed from a larger array. `partition` splits by PREDICATE and `slice`
 *  takes ONE window; neither expresses "this 1000-row import as ten batches".
 *
 *  ⚠ CHUNKING FORFEITS ATOMICITY, DELIBERATELY. D-226 calls the cap "a design
 *  constraint on the caller rather than a knob to raise", because a chunked batch is
 *  no longer all-or-none. This transform buys the VOLUME win — one gateway dispatch,
 *  one transaction and one audit row per chunk instead of per row, which matters
 *  because audit is quota'd and evicts oldest-first (D-230). Callers who genuinely
 *  need all-or-none must reshape the work, not chunk it.
 *
 *  ⛔⛔ A NON-POSITIVE SIZE THROWS, AND THE REASON IS WORSE THAN DATA LOSS. `size: 0`
 *  makes the loop below `i += 0` — it never advances, pushes empty slices forever, and
 *  takes the worker out with `JS heap out of memory`. Measured, by removing this guard:
 *  the suite did not fail, it DIED. A negative size is the same non-advancing loop. So
 *  this is a liveness guard first and a data-integrity guard second; degrading to `[]`
 *  would merely trade a hang for a bulk import that writes nothing and reports success.
 *  ⚠ A FRACTIONAL size is refused for the separate reason that it silently re-batches:
 *  `size: 2.5` advances by 2.5 and `slice` floors, producing runs of 2 and 3 in a
 *  pattern the author never declared — a batch whose size is not what the recipe says
 *  is a batch nobody can reason about afterwards. */
export const chunk: TransformFn = (p) => {
  const arr = p.array as unknown[];
  if (!Array.isArray(arr)) return [];
  const size = Number(p.size);
  if (!Number.isInteger(size) || size < 1) {
    throw new Error(
      `chunk: size must be a positive integer (got ${String(p.size)})`
      + ' — a non-positive size would drop every row while the run reported success',
    );
  }
  const out: unknown[][] = [];
  /** An EMPTY array yields NO chunks, never `[[]]`: an empty chunk becomes a batch
   *  call carrying zero ops, which is a wasted dispatch and an audit row recording
   *  that nothing happened. */
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
};

export const GROUP_BY_AGGREGATE_OPERATORS = [
  'count', 'sum', 'avg', 'min', 'max', 'first', 'last', 'values', 'distinct', 'count_distinct',
] as const;

type GroupAggregate = { operator: typeof GROUP_BY_AGGREGATE_OPERATORS[number]; field?: string };

const aggregateGroup = (rows: unknown[], { operator, field }: GroupAggregate): unknown => {
  if (operator !== 'values' && operator !== 'distinct' && operator !== 'count_distinct') {
    return applyReduce(rows, field ?? '', operator);
  }
  if (operator === 'values' && field === undefined) return rows;
  if (typeof field !== 'string' || !field.trim()) throw new Error(`group_by.${operator} requires a field`);
  const values = rows.map(row => {
    const value = getField(row, field);
    if (value === undefined) throw new Error(`group_by.${operator} field ${JSON.stringify(field)} is absent on an input row`);
    return value;
  });
  if (operator === 'values') return values;
  if (values.some(value => value !== null
    && typeof value !== 'string' && typeof value !== 'boolean'
    && (typeof value !== 'number' || !Number.isFinite(value)))) {
    throw new Error(`group_by.${operator} requires scalar JSON values in ${JSON.stringify(field)}`);
  }
  const distinct = new Set(values);
  return operator === 'count_distinct' ? distinct.size : [...distinct];
};

export const group_by: TransformFn = (p) => {
  const arr = p.array as unknown[];
  if (!Array.isArray(arr)) return {};
  const field = p.field as string;
  // The group key lands on each aggregate row under `group_as` when present,
  // else under `field`. `group_as` exists because a DOTTED field path (e.g. a
  // raw vendor read `properties.hubspot_owner_id`, D-182 Tier-P) would store
  // the key under the literal dotted string — which `getField` (dot-split)
  // can't read back downstream. `group_as` names the output key plainly so a
  // raw group-by stays readable without an intervening projection step. Absent
  // → unchanged behavior (non-dotted fields store under their own name).
  const keyAs = typeof p.group_as === 'string' && p.group_as !== '' ? p.group_as : field;
  const groups: Record<string, unknown[]> = Object.create(null);
  for (const item of arr) {
    const key = safeString(getField(item, field) ?? 'null');
    (groups[key] ??= []).push(item);
  }
  if (!p.aggregate) return groups;
  const agg = p.aggregate as Record<string, GroupAggregate>;
  return Object.entries(groups).map(([key, items]) => {
    const row: Record<string, unknown> = {};
    setSafe(row, keyAs, key);
    for (const [name, spec] of Object.entries(agg)) {
      setSafe(row, name, aggregateGroup(items, spec));
    }
    return row;
  });
};

export const to_list: TransformFn = (p) => {
  const input = p.input;
  if (input == null || typeof input !== 'object' || Array.isArray(input)) return [];
  return Object.entries(input as Record<string, unknown>).map(([key, value]) => ({ key, value }));
};

/** Splits an array into `{ matched, unmatched }` by a predicate. Mirrors the
 *  filter API (single-condition or `conditions` array with `mode: all|any`)
 *  so authors can flip between them without re-learning params. Useful when
 *  a recipe needs BOTH sides of a split — e.g. `won` deals and `lost` deals
 *  from one pass — without running filter twice. */
export const partition: TransformFn = (p) => {
  const arr = p.array as unknown[];
  if (!Array.isArray(arr)) return { matched: [], unmatched: [] };

  let predicate: (item: unknown) => boolean;
  if (Array.isArray(p.conditions)) {
    const conds = p.conditions as Condition[];
    const useAny = p.mode === 'any';
    predicate = (item) => {
      const test = (c: Condition) => evaluateOp(getField(item, c.field), c.operator as ConditionOp, c.value);
      return useAny ? conds.some(test) : conds.every(test);
    };
  } else {
    const field = p.field as string;
    const op = p.operator as ConditionOp;
    predicate = (item) => evaluateOp(getField(item, field), op, p.value);
  }

  const matched: unknown[] = [];
  const unmatched: unknown[] = [];
  for (const item of arr) (predicate(item) ? matched : unmatched).push(item);
  return { matched, unmatched };
};

/** Attach fields from a SECOND array onto each item of the first, matched on a
 *  key. The relational join the recipe language was missing.
 *
 *  ── Why this exists ──────────────────────────────────────────────
 *  A board that lists one collection and wants a column from another had no way
 *  to express it. `group_by` produces a keyed object, but a `map` expression
 *  cannot do a DYNAMIC lookup into it: the step's input is resolved before the
 *  transform runs, so `{{step.by_id.{{item.key}}}}` is a nested template and is
 *  not resolvable. `find` matches one element but cannot be called per item from
 *  inside `map`. So the only alternatives were N per-row op reads, or storing a
 *  denormalised copy on the left-hand record.
 *
 *  By default, the first right-hand row for a key wins. Keys are compared as
 *  strings to support mixed warehouse and provider IDs. Match "unique" uses
 *  typed scalar keys and requires one right-hand row per key.
 *
 *  ⚠ An unmatched item gets each declared field as `null`, never a missing key —
 *  a renderer that reads `row.description` must not see `undefined` for "no
 *  match" and a real absence identically. */
export const enrich_by: TransformFn = (p) => {
  const left = p.array as unknown[];
  if (!Array.isArray(left)) return [];
  const right = Array.isArray(p.with) ? (p.with as unknown[]) : [];
  const leftKey = String(p.key ?? '');
  const rightKey = String(p.with_key ?? p.key ?? '');
  const uniqueMatch = p.match === 'unique';
  const fields = (typeof p.fields === 'object' && p.fields !== null
    ? p.fields
    : {}) as Record<string, unknown>;

  const read = (row: unknown, field: string): unknown => uniqueMatch && row !== null
    && typeof row === 'object' && !Array.isArray(row) && !DANGEROUS_KEYS.has(field) && Object.hasOwn(row, field)
    ? (row as Record<string, unknown>)[field] : getField(row, field);
  const inputError = (operand: 'array' | 'with', message: string): Error =>
    Object.assign(new Error(message), { transformOperand: operand });
  const keyOf = (row: unknown, field: string, operand: 'array' | 'with'): string | number | boolean | undefined => {
    const value = read(row, field);
    if (value == null) return undefined;
    if (!uniqueMatch) return String(value);
    if (typeof value === 'string' || typeof value === 'boolean'
      || (typeof value === 'number' && Number.isFinite(value))) return value;
    throw inputError(operand, `enrich_by requires a scalar key in ${JSON.stringify(field)}`);
  };

  const index = new Map<string | number | boolean, unknown>();
  for (const row of right) {
    const key = keyOf(row, rightKey, 'with');
    if (key === undefined) {
      if (uniqueMatch) throw inputError('with', `enrich_by needs ${JSON.stringify(rightKey)} on each right row`);
      continue;
    }
    if (index.has(key)) {
      if (uniqueMatch) throw Object.assign(inputError('with', `enrich_by found duplicate right keys in ${JSON.stringify(rightKey)}`),
        { transformDuplicateRightKey: true });
      continue;
    }
    index.set(key, row);
  }

  return left.map((item) => {
    const key = keyOf(item, leftKey, 'array');
    const match = key === undefined ? undefined : index.get(key);
    const out = { ...(item as Record<string, unknown>) };
    for (const [outName, path] of Object.entries(fields)) {
      const value = match === undefined ? null : read(match, String(path));
      if (uniqueMatch && value === undefined) {
        throw Object.assign(inputError('with', `enrich_by right field ${JSON.stringify(path)} is absent on a matched row`),
          { transformMissingRightField: String(path) });
      }
      // setSafe: `fields` keys are recipe-authored, so the prototype filter is
      // load-bearing here exactly as it is for `map`'s `output_field`.
      setSafe(out, outName, value === undefined ? null : value);
    }
    return out;
  });
};
