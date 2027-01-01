/** What a `map` or a `project` does with the element it is at: what a text in its `expression` makes of it, and which
 *  argument of an applied step gets it.
 *
 *  Two read this: the engine, which does it, and the privacy check (`recipe-pii-trace.ts`), which has to know what of the
 *  element is still in the result. ⛔ One reader for both. The check had a picture of its own, in which any text with a dash or
 *  a bracket was a sum, so `From {{item.from}} - {{item.subject}}` went to an AI as if no name were in it (until 2026-12-25). */

import { fillText } from './one-or-many.js';
import { parseRef } from './resolve.js';
import type { RefHint } from './values.js';

/** What a `{{…}}` in an expression names of the element: a field's path, or '' for the element itself, and a format. Read as
 *  a run reads every other name (`parseRef`); undefined for anything else, a filter (`{{item.x | number}}`) included.
 *  ⛔ No pattern of its own. The one that stood here was too narrow three times, and each time the reference stayed in the row
 *  as it was written, with nothing raised: `first-release-date` (MusicBrainz), `0` (all twelve fields of
 *  `track-flight-opensky`, whose rows are positional arrays) and, until 2026-12-25, a column such as `First name`. */
const elementRef = (inside: string): { path: string; hint?: RefHint } | undefined => {
  const { ns, path, hint } = parseRef(inside.trim());
  return ns === 'item' && !path.includes('|') ? { path, hint } : undefined;
};

/** An expression with each name of the element replaced; what `by` leaves out, and anything else, stays as it was written. */
export const replaceElementRefs = (expr: string, by: (ref: { path: string; hint?: RefHint }) => string | undefined): string =>
  fillText(expr, /\{\{([^{}]+)\}\}/g, (written, inside) => {
    const ref = elementRef(inside);
    return (ref && by(ref)) ?? written;
  });

/** What `{{item.x | …}}` can make of a field. `close_state` is a deal's outcome: 'open', 'won' or 'lost'. */
export type ElementFilter = 'number' | 'date_ms' | 'local_part' | 'close_state';

/** What a text in an expression makes of the element, `path` being the field it reads ('' the element itself). */
export type ElementText =
  /** One name and nothing else: the value itself, its type kept. A format counts only in a longer text. */
  | { readonly makes: 'the value'; readonly path: string }
  /** `{{item.x | number}}` and its three siblings. The filter sits INSIDE the braces, so `elementRef` leaves it out and it is
   *  never mistaken for a name in a sum or in a text. */
  | { readonly makes: ElementFilter; readonly path: string }
  /** A sum: only names, figures, operators and the six functions are in it. */
  | { readonly makes: 'a sum' }
  /** A text with what it names filled in, or one that names nothing. */
  | { readonly makes: 'a text' };

export const readElementText = (expr: string): ElementText => {
  const single = elementRef(/^\{\{([^{}]+)\}\}$/.exec(expr)?.[1] ?? '');
  if (single) return { makes: 'the value', path: single.path };
  const [, path = '', filter] = /^\{\{\s*item(?:\.([^{}|]+?))?\s*\|\s*(number|date_ms|local_part|close_state)\s*\}\}$/.exec(expr) ?? [];
  if (filter) return { makes: filter as ElementFilter, path };
  // ⛔ An operator is not enough for a sum: a text has them too. `rental_contract/{{item.id}}` was read as a division, and each
  // row went on with nothing in that place, with no error (`ad88dca964`). So nothing but figures and operators may be left once
  // the names are out, and the functions `evaluateMathExpression` knows: `round({{item.minutes}} * 125 / 60 * 100) / 100` is a
  // sum. A name with a format is text. ⛔ Brackets alone are no sum either: of `{{item.name}} ({{item.id}})` they are all that
  // is left, and every label in the list read "0". It takes an operator, or a call of one of the functions.
  const withoutNames = replaceElementRefs(expr, ({ hint }) => (hint ? undefined : ' '));
  const rest = withoutNames.replace(/\b(?:min|max|abs|ceil|floor|round)\b/g, ' ');
  return withoutNames !== expr && /^[\d\s+\-*/%().,]*$/.test(rest)
    && (/[+\-*/%]/.test(rest) || /\b(?:min|max|abs|ceil|floor|round)\s*\(/.test(expr))
    ? { makes: 'a sum' } : { makes: 'a text' };
};

/** Where `map` apply-mode injects the per-item field value: the target
 *  transform's value-input parameter name. The dominant convention is
 *  `input` (string / numeric / logic transforms — the default); the
 *  exceptions are listed here. One table shared by the runtime injection
 *  (collection.ts apply mode) and the recipe validator's apply-target
 *  param check, so the two can't drift.
 *
 *  History: apply mode used to inject as `from` whenever `field` was set,
 *  which only `date_diff` reads — every other field-carrying apply target
 *  (`compare` → left, `switch`/`math`-classic → input, `is_past` /
 *  `is_future` / `date_format` / `date_add` → date) silently computed on
 *  undefined and attached null / a wrong constant.
 *
 *  ⚠ ADDING AN ENTRY HERE UNBLOCKS A TARGET — `apply_target_incompatible`
 *  rejects any target whose schema lacks the injected param, so a transform
 *  is unusable in apply mode until it appears here (or already reads
 *  `input`). Two conditions have to hold before adding one:
 *
 *    1. The value param is unambiguous — the target takes exactly one
 *       "the thing being operated on" parameter.
 *    2. The target's schema does NOT declare `field`. Apply mode spreads
 *       every non-(array|apply|output_field) key of the map step into the
 *       target, so the step's `field` — which apply mode ALREADY uses to
 *       extract the per-item value — would arrive as the target's `field`
 *       too and mean something different. `sum`, `unique`, `pluck`,
 *       `min_by`, `filter`, `sort` and friends all collide that way: you
 *       cannot say "extract item.rows, then sum .amount inside it" with one
 *       `field`. They stay blocked deliberately, not by oversight. */
export const APPLY_VALUE_PARAM: Record<string, string> = {
  date_diff: 'from',
  date_add: 'date',
  date_format: 'date',
  // A whole row, from a `map` with no `field`.
  event_when: 'event',
  amount_text: 'row',
  is_past: 'date',
  is_future: 'date',
  compare: 'left',
  // {array, separator} — no `field`, so no collision. Turning a per-row array
  // into a testable string is the common shape (`pubTypeList.pubType` →
  // "Retracted Publication; Journal Article"). Conditions also support exact
  // array membership through `contains`; joining remains useful for display
  // and text substring matching.
  join: 'array',
};

/** Resolve the apply-mode value parameter for a transform name. */
export const applyValueParam = (name: string): string =>
  APPLY_VALUE_PARAM[name] ?? 'input';
