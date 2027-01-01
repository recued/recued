import { isBrowserNumberFormat, type BrowserNumberFormat } from './browser-numeric.js';

/** Bounded collection from cleaned HTML; positional selectors negotiate sibling-preserving reads.
 * No page program, generated selector, write loop or additional model call. */
export const BROWSER_COLLECT_MAX_PAGES = 20;
export const BROWSER_COLLECT_MAX_ITEMS = 500;
export const BROWSER_COLLECT_MAX_SECONDS = 120;
/** Aggregate bounds across explicit, separately budgeted reads. */
export const BROWSER_COLLECTION_LIMITS = { pages: 100, items: 5_000 } as const;
export const BROWSER_COLLECTION_CHECKPOINT = /^collection:[a-f0-9-]{36}$/;
export const BROWSER_COLLECT_MAX_CHARS = 40_000;
export const BROWSER_COLLECT_VALUE_CHARS = 2_000;
export const BROWSER_COLLECT_MAX_SELECTOR_ALTERNATIVES = 4;
export const BROWSER_COLLECT_KEYS = ['items', 'fields', 'next', 'max_pages', 'max_items', 'max_seconds', 'dedupe_by', 'where', 'stop_after_records', 'verify_top', 'verify_empty', 'verify_numbers', 'verify_routes', 'verify_rows', 'checkpoint', 'resume_from'] as const;
export const BROWSER_COLLECT_MAX_EXPECTED_ROWS = 32;
export const BROWSER_COLLECT_ATTRIBUTES = ['href', 'src', 'title', 'alt', 'value', 'aria-label', 'name', 'id', 'min', 'max', 'datetime'] as const;

export interface BrowserCollectField {
  readonly selector: string;
  /** Within the nearest earlier sibling of the item that has selector matches. */
  readonly from?: 'preceding_sibling';
  readonly attribute?: typeof BROWSER_COLLECT_ATTRIBUTES[number];
  readonly many?: boolean;
  readonly required?: boolean;
}
/** Verify the requested prefix of the caller's listing. A native sort
 * menu names the selected label. A native table names its sorted header. */
export interface BrowserCollectTop {
  readonly count: number;
  /** Selector for one displayed "1–12 of 6,444" counter on every page. */
  readonly range?: string;
  readonly order?: {
    readonly field: string;
    readonly direction: 'ascending' | 'descending';
    readonly selector: string;
  } & ({ readonly selected: string } | { readonly header: string });
  readonly filters?: readonly ({ readonly selector: string } & (
    { readonly selected: string; readonly field?: string } | { readonly checked: true }
  ))[];
}
interface SearchText { readonly selector: string; readonly text: string }
/** Match an observed listing key and require named, disjoint text fields in the same detail. */
export interface BrowserDetailCheck {
  readonly region: string;
  readonly identity: { readonly selector: string; readonly field: string };
  readonly fields: Readonly<Record<string, string>>;
}
export interface BrowserSavedCheck {
  readonly form?: never;
  /** The read URL is a literal directory. Resolve only the submitting tab's new document. */
  readonly from_navigation?: 'id' | 'id/slug';
  /** With capture_before, check fields inside one new last item. */
  readonly append_to?: { readonly selector: string; readonly item: string };
  readonly region: string;
  readonly identity: SearchText;
  readonly fields: readonly SearchText[];
}
/** A standalone check can distinguish two explicit states of the same record. */
export interface BrowserRecordCheck extends Pick<BrowserSavedCheck, 'region' | 'identity' | 'fields'> {
  readonly pending?: readonly SearchText[];
}
/** The submit guard and independent saved check use the same native values. */
export interface BrowserFormTarget {
  readonly form: string;
  readonly fields: readonly ({ readonly selector: string } & (
    { readonly value: string } | { readonly checked: boolean } | { readonly selected: string | readonly string[] }
  ))[];
}
/** Reopen a known editor and compare native control state. Never use a
 * form as displayed evidence for a draft or a before/after comparison. */
export interface BrowserSavedFormCheck extends BrowserFormTarget, Pick<BrowserSavedCheck, 'region' | 'identity' | 'from_navigation'> {
  readonly append_to?: never;
}
export interface BrowserDraftSource extends Pick<BrowserSavedCheck, 'region' | 'identity' | 'fields'> {
  readonly into: string;
  /** Match fields together in one row of the identified record. Copy a separate displayed identifier. */
  readonly copy?: { readonly row: string; readonly selector: string };
}
export const BROWSER_DRAFT_MARKER = '[[source]]';
export interface BrowserCollectEmpty {
  readonly region: string;
  /** Either the rendered, applied query in the region or the exact results address. */
  readonly applied: SearchText | { readonly url: string };
  /** Applied site filters that every source row must satisfy, before local where. */
  readonly row_matches?: readonly { readonly field: string; readonly equals: string }[];
  readonly marker: SearchText;
  /** A generic empty marker can outlive its query. Only a separate result
   * label beside the message can bind an empty response to applied.text. */
  readonly fresh?: true | { readonly empty_for: string };
  /** Displayed count of all results before local filtering. */
  readonly total?: string;
  /** A visible access or error notice anywhere on this page. */
  readonly blocked_by?: string;
}
/** Full input population for a calculation. No filtering or deduplication
 * may hide a failed check. Original displayed text is preserved. */
export interface BrowserCollectNumbers {
  readonly field: string;
  readonly format: BrowserNumberFormat;
  readonly count: number;
  readonly min?: number;
  readonly max?: number;
  /** A separate displayed whole count in one explicitly named unit. */
  readonly capacity?: { readonly field: string; readonly unit: string; readonly min: number };
  readonly row_matches?: readonly { readonly field: string; readonly equals: string; readonly selected_in?: string }[];
}
interface RouteLabel { readonly field: string; readonly equals: string }
/** One resolved trip. Every alternative must establish the same direction
 * and mode before its distance and duration can enter a comparison. */
export type BrowserCollectRoutes = {
  readonly url: string;
  readonly count: number;
  readonly from: RouteLabel;
  readonly to: RouteLabel;
  readonly mode: RouteLabel | { readonly selector: string; readonly selected: string };
} & ({ readonly summary: string } | { readonly distance: string; readonly duration: string });
export interface BrowserCollectSpec {
  readonly items: string;
  readonly fields: Readonly<Record<string, BrowserCollectField>>;
  readonly next?: { readonly text: string } | { readonly selector: string };
  readonly max_pages: number;
  /** Source items inspected, including filtered and duplicate items. */
  readonly max_items: number;
  /** Stop before following Next once this many filtered, distinct records have been kept. Finish the current page. */
  readonly stop_after_records?: number;
  readonly verify_top?: BrowserCollectTop;
  readonly verify_empty?: BrowserCollectEmpty;
  readonly verify_numbers?: BrowserCollectNumbers;
  readonly verify_routes?: BrowserCollectRoutes;
  /** Exact set of independently known keys, optionally with per-key facts. */
  readonly verify_rows?: readonly Readonly<Record<string, string>>[];
  /** Keep the checked prefix private until the final page. */
  readonly checkpoint?: true;
  readonly resume_from?: string;
  readonly max_seconds: number;
  readonly dedupe_by?: readonly string[];
  /** Exact text match, or membership when the field collects several values. */
  readonly where?: {
    readonly field: string; readonly equals: string;
    /** Stop pagination after the first complete page containing a match. */
    readonly stop_on_match?: true;
    /** After a miss, prefer this observed search input to another page. Never submits it. */
    readonly search_field?: string;
  };
  /** 2026-11-21 (D-402, benchmark task I, live) — the bounds the step asked for above their maxima, each read at its
   *  maximum instead ({@link BROWSER_COLLECT_MAX_PAGES}, {@link BROWSER_COLLECT_MAX_ITEMS}, {@link BROWSER_COLLECT_MAX_SECONDS}). */
  readonly asked?: { readonly max_pages?: number; readonly max_items?: number; readonly max_seconds?: number };
}

export interface BrowserCollectPosition {
  readonly siblings: 'all' | 'type';
  readonly from: 'start' | 'end';
  readonly a: number;
  readonly b: number;
}
export interface BrowserCollectSelectorPart {
  readonly relation: 'descendant' | 'child';
  readonly tag?: string;
  readonly scope?: boolean;
  readonly id?: string;
  readonly classes: readonly string[];
  readonly attributes: readonly { readonly name: string; readonly value?: string }[];
  readonly positions?: readonly BrowserCollectPosition[];
}
export type BrowserCollectSelector = readonly (readonly BrowserCollectSelectorPart[])[];

/** Small CSS subset over cleaned HTML: tags, *, #id, .class, [attr="value"],
 * descendant/child combinators, comma alternatives, :scope and sibling positions
 * (:nth-child/:nth-of-type, their last variants, first/last/only). Other syntax
 * is rejected before any browser command, rather than partially interpreted. */
const readCollectSelector = (value: unknown): BrowserCollectSelectorPart[][] | { alternativeCount: number } | undefined => {
  if (typeof value !== 'string' || value.length > 256 || value.trim() === '' || value.includes('\\')) return undefined;
  const groups: BrowserCollectSelectorPart[][] = [];
  let parts: BrowserCollectSelectorPart[] = [], token = '', bracket = false, parentheses = false, quote = '', relation: 'descendant' | 'child' = 'descendant';
  let needsToken = true;
  const flush = (): boolean => {
    if (token === '') return true;
    let rest = token, tag: string | undefined, scope: boolean | undefined, id: string | undefined;
    const classes: string[] = [], attributes: { name: string; value?: string }[] = [], positions: BrowserCollectPosition[] = [];
    const head = /^(\*|[a-zA-Z][\w-]*|:scope)/.exec(rest);
    if (head) { if (head[0] === ':scope') scope = true; else tag = head[0].toLowerCase(); rest = rest.slice(head[0].length); }
    while (rest !== '') {
      if (rest.startsWith(':scope') && !scope) { scope = true; rest = rest.slice(6); continue; }
      const position = /^:(nth-child|nth-last-child|nth-of-type|nth-last-of-type)\(([^()]*)\)/i.exec(rest);
      const edge = /^:(first-child|last-child|only-child|first-of-type|last-of-type|only-of-type)\b/i.exec(rest);
      if (position || edge) {
        const name = (position ?? edge)![1]!.toLowerCase();
        const siblings = name.endsWith('of-type') ? 'type' : 'all';
        if (position) {
          // CSS An+B; whitespace may surround the offset sign, never split An.
          const expression = position[2]!.trim().toLowerCase();
          const integer = /^[+-]?\d+$/.test(expression);
          const formula = /^([+-]?\d*)n(?:\s*([+-])\s*(\d+))?$/.exec(expression);
          let a: number, b: number;
          if (expression === 'odd' || expression === 'even') { a = 2; b = expression === 'odd' ? 1 : 0; }
          else if (integer) { a = 0; b = Number(expression); }
          else if (formula) {
            a = formula[1] === '' || formula[1] === '+' ? 1 : formula[1] === '-' ? -1 : Number(formula[1]);
            b = formula[3] === undefined ? 0 : Number(`${formula[2]}${formula[3]}`);
          } else return false;
          // Bounded coefficients also keep matching arithmetic exact.
          if (![a, b].every(n => Number.isSafeInteger(n) && Math.abs(n) <= 1_000_000)) return false;
          positions.push({ siblings, from: name.includes('last') ? 'end' : 'start', a, b });
        } else {
          positions.push({ siblings, from: name.startsWith('last') ? 'end' : 'start', a: 0, b: 1 });
          if (name.startsWith('only')) positions.push({ siblings, from: 'end', a: 0, b: 1 });
        }
        rest = rest.slice((position ?? edge)![0].length); continue;
      }
      const named = /^([.#])([A-Za-z_-][\w-]*)/.exec(rest);
      if (named) {
        if (named[1] === '#') { if (id !== undefined) return false; id = named[2]!; }
        else classes.push(named[2]!);
        rest = rest.slice(named[0].length); continue;
      }
      const attribute = /^\[\s*([A-Za-z][\w:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([\w.:/-]+))\s*)?\]/.exec(rest);
      if (!attribute) return false;
      const entry = attribute[2] ?? attribute[3] ?? attribute[4];
      attributes.push({ name: attribute[1]!.toLowerCase(), ...(entry !== undefined ? { value: entry } : {}) });
      rest = rest.slice(attribute[0].length);
    }
    if (parts.length >= 8 || classes.length + attributes.length + positions.length > 8) return false;
    parts.push({ relation, ...(tag !== undefined ? { tag } : {}), ...(scope ? { scope } : {}),
      ...(id !== undefined ? { id } : {}), classes, attributes, ...(positions.length ? { positions } : {}) });
    token = ''; relation = 'descendant'; needsToken = false; return true;
  };
  for (const character of value.trim()) {
    if (quote !== '') { token += character; if (character === quote) quote = ''; continue; }
    if (bracket && (character === '"' || character === "'")) { quote = character; token += character; continue; }
    if (character === '[') { if (bracket) return undefined; bracket = true; token += character; continue; }
    if (character === ']') { if (!bracket) return undefined; bracket = false; token += character; continue; }
    if (!bracket && character === '(') { if (parentheses) return undefined; parentheses = true; token += character; continue; }
    if (!bracket && character === ')') { if (!parentheses) return undefined; parentheses = false; token += character; continue; }
    if (!bracket && !parentheses && (character === ',' || character === '>' || /\s/.test(character))) {
      if (!flush()) return undefined;
      if (character === ',') {
        if (needsToken || parts.length === 0) return undefined;
        groups.push(parts); parts = []; relation = 'descendant'; needsToken = true;
      } else if (character === '>') {
        if (needsToken || parts.length === 0) return undefined;
        relation = 'child'; needsToken = true;
      }
      continue;
    }
    token += character;
  }
  if (bracket || parentheses || quote !== '' || !flush() || needsToken || parts.length === 0) return undefined;
  groups.push(parts);
  return groups.length <= BROWSER_COLLECT_MAX_SELECTOR_ALTERNATIVES ? groups : { alternativeCount: groups.length };
};

export const parseBrowserCollectSelector = (value: unknown): BrowserCollectSelector | undefined => {
  const parsed = readCollectSelector(value);
  return Array.isArray(parsed) ? parsed : undefined;
};

const selectorProblem = (value: unknown, message: string): string | undefined => {
  const parsed = readCollectSelector(value);
  if (Array.isArray(parsed)) return;
  if (parsed) return `${message} The selector has ${parsed.alternativeCount} comma-separated alternatives. Use at most ${BROWSER_COLLECT_MAX_SELECTOR_ALTERNATIVES} observed selectors.`;
  return message + ' Use tag, .class, #id, [attribute], spaces, >, :scope, or :nth-child/:nth-of-type with an integer, odd/even or An+B.';
};

/** Positional matching and preceding-sibling fields need the original sibling structure. */
export const browserCollectNeedsStructure = (spec: BrowserCollectSpec): boolean =>
  Object.values(spec.fields).some(field => field.from === 'preceding_sibling')
  || [spec.items, ...Object.values(spec.fields).map(field => field.selector),
    ...(spec.next && 'selector' in spec.next ? [spec.next.selector] : [])]
    .some(selector => parseBrowserCollectSelector(selector)?.some(group => group.some(part => part.positions?.length)));

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const extra = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).some(key => !keys.includes(key));
const bounded = (value: unknown, limit: number): value is number => Number.isInteger(value) && (value as number) > 0 && (value as number) <= limit;
const text = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= 256;
const nonPositional = (s: unknown): s is string => typeof s === 'string'
  && parseBrowserCollectSelector(s)?.every(group => group.every(part => !part.positions?.length)) === true;

const fieldName = (name: string) => /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(name) && !['constructor', 'prototype'].includes(name);

export function parseBrowserDetailCheck(value: unknown): BrowserDetailCheck | undefined {
  if (!record(value) || extra(value, ['region', 'identity', 'fields']) || !nonPositional(value.region)
    || !record(value.identity) || extra(value.identity, ['selector', 'field'])
    || !nonPositional(value.identity.selector) || typeof value.identity.field !== 'string' || !fieldName(value.identity.field)
    || !record(value.fields) || !bounded(Object.keys(value.fields).length, 4)) return;
  const identity = { selector: value.identity.selector.trim(), field: value.identity.field };
  const fields: Record<string, string> = {};
  for (const [name, selector] of Object.entries(value.fields)) {
    if (!fieldName(name) || !nonPositional(selector) || selector.trim() === identity.selector
      || Object.values(fields).includes(selector.trim())) return;
    fields[name] = selector.trim();
  }
  return { region: value.region.trim(), identity, fields };
}

const phrase = (v: unknown): SearchText | undefined =>
  record(v) && !extra(v, ['selector', 'text']) && nonPositional(v.selector) && text(v.text) && !v.text.trim().endsWith('…')
    ? { selector: v.selector.trim(), text: v.text.trim().replace(/\s+/g, ' ') } : undefined;

export function parseBrowserRecordFields(value: unknown): BrowserSavedCheck['fields'] | undefined {
  if (!Array.isArray(value) || !bounded(value.length, 4)) return;
  const fields: SearchText[] = [];
  for (const input of value) {
    const field = phrase(input);
    if (!field || fields.some(f => f.selector === field.selector)) return;
    fields.push(field);
  }
  return fields;
}

export function distinctRecordStates(fields: BrowserSavedCheck['fields'], pending: BrowserSavedCheck['fields']) {
  return fields.length === pending.length && fields.every((field, i) =>
    field.selector === pending[i]!.selector && field.text !== pending[i]!.text);
}

export function parseBrowserRecordCheck(value: unknown): BrowserRecordCheck | undefined {
  if (!record(value) || extra(value, ['region', 'identity', 'fields', 'pending'])) return;
  const { pending, ...spec } = value;
  const check = parseBrowserSavedCheck(spec);
  if (!check || pending === undefined) return check;
  const before = parseBrowserRecordFields(pending);
  return before && distinctRecordStates(check.fields, before) ? { ...check, pending: before } : undefined;
}

export function parseBrowserSavedCheck(value: unknown): BrowserSavedCheck | undefined {
  if (!record(value) || extra(value, ['region', 'identity', 'fields', 'from_navigation', 'append_to']) || !nonPositional(value.region)
    || value.from_navigation !== undefined && value.from_navigation !== 'id' && value.from_navigation !== 'id/slug') return;
  const list = value.append_to;
  let append_to: BrowserSavedCheck['append_to'];
  if (list !== undefined) {
    if (value.from_navigation !== undefined || !record(list) || extra(list, ['selector', 'item'])
      || !nonPositional(list.selector) || !nonPositional(list.item)) return;
    append_to = { selector: list.selector.trim(), item: list.item.trim() };
  }
  const identity = phrase(value.identity);
  const fields = parseBrowserRecordFields(value.fields);
  if (!identity || !fields || !append_to && fields.some(f => f.selector === identity.selector)) return;
  return { region: value.region.trim(), identity, fields, ...(append_to ? { append_to } : {}),
    ...(value.from_navigation ? { from_navigation: value.from_navigation } : {}) };
}

export const browserControlId = (s: unknown): s is string => typeof s === 'string' && /^#[a-zA-Z_][\w-]{0,159}$/.test(s);

/** A hidden option can be selected yet absent from the native form entries. */
export const browserSavedFormNeedsStructure = (check: unknown): boolean =>
  record(check) && Array.isArray(check.fields) && check.fields.some(field => record(field) && Array.isArray(field.selected));

export function parseBrowserFormTarget(form: unknown, inputs: unknown): BrowserFormTarget | undefined {
  if (typeof form !== 'string' || !form.startsWith('form#') || !browserControlId(form.slice(4))
    || !Array.isArray(inputs) || !bounded(inputs.length, 8)) return;
  const fields: BrowserFormTarget['fields'][number][] = [];
  const literal = (s: unknown): s is string => text(s) && !s.endsWith('…') && s !== '•••';
  for (const field of inputs) {
    if (!record(field) || !browserControlId(field.selector) || Object.keys(field).length !== 2) return;
    const selector = field.selector;
    if (selector === form.slice(4) || fields.some(f => f.selector === selector)) return;
    if (literal(field.value)) fields.push({ selector, value: field.value });
    else if (literal(field.selected)) fields.push({ selector, selected: field.selected });
    else if (Array.isArray(field.selected) && bounded(field.selected.length, 16) && field.selected.every(literal)
      && new Set(field.selected).size === field.selected.length) fields.push({ selector, selected: [...field.selected] });
    else if (typeof field.checked === 'boolean') fields.push({ selector, checked: field.checked });
    else return;
  }
  return { form, fields };
}

export function parseBrowserSavedFormCheck(value: unknown): BrowserSavedFormCheck | undefined {
  if (!record(value) || extra(value, ['region', 'identity', 'form', 'fields', 'from_navigation']) || !nonPositional(value.region)
    || value.from_navigation !== undefined && value.from_navigation !== 'id' && value.from_navigation !== 'id/slug') return;
  const identity = phrase(value.identity);
  const target = parseBrowserFormTarget(value.form, value.fields);
  if (!identity || !target || target.fields.some(f => f.selector === identity.selector)) return;
  return { region: value.region.trim(), identity, form: target.form, fields: target.fields,
    ...(value.from_navigation ? { from_navigation: value.from_navigation } : {}) };
}

export function parseBrowserDraftSource(value: unknown): BrowserDraftSource | undefined {
  if (!record(value)) return;
  const { into, copy, ...recordCheck } = value;
  const spec = parseBrowserSavedCheck(recordCheck);
  if (!spec || spec.from_navigation || spec.append_to || typeof into !== 'string') return;
  if (copy === undefined) return { ...spec, into };
  if (!record(copy) || extra(copy, ['row', 'selector']) || !nonPositional(copy.row) || !nonPositional(copy.selector)) return;
  const selector = copy.selector.trim();
  if (spec.fields.some(field => field.selector === selector)) return;
  return { ...spec, into, copy: { row: copy.row.trim(), selector } };
}

function parseEmpty(value: unknown, fields: Record<string, BrowserCollectField>): BrowserCollectEmpty | undefined {
  if (!record(value) || extra(value, ['region', 'applied', 'marker', 'total', 'blocked_by', 'row_matches', 'fresh']) || !nonPositional(value.region)
    || value.total !== undefined && !nonPositional(value.total)
    || value.blocked_by !== undefined && !nonPositional(value.blocked_by)) return;
  const marker = phrase(value.marker);
  if (!marker) return;
  let applied: BrowserCollectEmpty['applied'] | undefined = phrase(value.applied);
  if (!applied && record(value.applied) && !extra(value.applied, ['url'])
    && typeof value.applied.url === 'string' && value.applied.url.length <= 2048) {
    try {
      const url = new URL(value.applied.url);
      if (/^https?:$/.test(url.protocol) && !url.username && !url.password) applied = { url: url.href };
    } catch { return; }
  }
  if (!applied) return;
  let fresh: BrowserCollectEmpty['fresh'];
  if (value.fresh === true) fresh = true;
  else if (value.fresh !== undefined) {
    if (!record(value.fresh) || extra(value.fresh, ['empty_for']) || !nonPositional(value.fresh.empty_for)
      || !('text' in applied)) return;
    const empty_for = value.fresh.empty_for.trim();
    if ([marker.selector, applied.selector, value.total?.trim(), value.blocked_by?.trim()].includes(empty_for)) return;
    fresh = { empty_for };
  }
  const matches = parseRowMatches(value, fields);
  if (!matches) return;
  return { region: value.region.trim(), applied, marker, ...(fresh ? { fresh } : {}), ...(matches.length ? { row_matches: matches } : {}),
    ...(value.total ? { total: value.total.trim() } : {}),
    ...(value.blocked_by ? { blocked_by: value.blocked_by.trim() } : {}) };
}

function parseRowMatches(value: Record<string, unknown>, fields: Record<string, BrowserCollectField>, allowSelection = false) {
  const matches: { field: string; equals: string; selected_in?: string }[] = [];
  if (value.row_matches !== undefined) {
    if (!Array.isArray(value.row_matches) || !value.row_matches.length || value.row_matches.length > 4) return;
    for (const rule of value.row_matches) {
      if (!record(rule) || extra(rule, allowSelection ? ['field', 'equals', 'selected_in'] : ['field', 'equals']) || typeof rule.field !== 'string'
        || !Object.hasOwn(fields, rule.field) || matches.some(m => m.field === rule.field)
        || !text(rule.equals) || rule.equals.trim().endsWith('…')) return;
      const field = fields[rule.field]!;
      if (field.required === false || field.many || field.from || field.attribute) return;
      const control = rule.selected_in;
      if (control !== undefined && (!nonPositional(control) || matches.some(m => m.selected_in === control.trim()))) return;
      matches.push({ field: rule.field, equals: rule.equals.trim().replace(/\s+/g, ' '),
        ...(control !== undefined ? { selected_in: control.trim() } : {}) });
    }
  }
  return matches;
}

function parseNumbers(value: unknown, fields: Record<string, BrowserCollectField>, dedupe: string[] | undefined,
  limit: number): BrowserCollectNumbers | undefined {
  if (!record(value) || extra(value, ['field', 'format', 'count', 'min', 'max', 'row_matches', 'capacity'])
    || !bounded(value.count, limit) || typeof value.field !== 'string' || !Object.hasOwn(fields, value.field)
    || !isBrowserNumberFormat(value.format) || !['currency', 'number'].includes(value.format.style)
    || value.min !== undefined && (typeof value.min !== 'number' || !Number.isFinite(value.min))
    || value.max !== undefined && (typeof value.max !== 'number' || !Number.isFinite(value.max))
    || value.min !== undefined && value.max !== undefined && value.min > value.max) return;
  const matches = parseRowMatches(value, fields, true);
  const field = fields[value.field]!;
  if (!matches || matches.some(rule => rule.field === value.field) || field.many || field.from || field.attribute || field.required === false
    || !dedupe?.length || dedupe.some(key => key === value.field || matches.some(rule => key === rule.field)
      || fields[key]!.many || fields[key]!.from || fields[key]!.required === false)) return;
  let capacity: BrowserCollectNumbers['capacity'];
  const spec = value.capacity;
  if (spec !== undefined) {
    if (!record(spec) || extra(spec, ['field', 'min', 'unit']) || typeof spec.field !== 'string'
      || !Object.hasOwn(fields, spec.field) || spec.field === value.field || dedupe.includes(spec.field)
      || matches.some(rule => rule.field === spec.field) || !bounded(spec.min, Number.MAX_SAFE_INTEGER)
      || !text(spec.unit) || spec.unit.length > 64 || !/^\p{L}[\p{L}\p{M}\p{N}\s-]*$/u.test(spec.unit.trim())) return;
    const cell = fields[spec.field]!;
    if (cell.many || cell.from || cell.attribute || cell.required === false) return;
    capacity = { field: spec.field, min: spec.min, unit: spec.unit.trim().replace(/\s+/g, ' ') };
  }
  return { field: value.field, count: value.count, format: value.format, ...(capacity ? { capacity } : {}),
    ...(value.min !== undefined ? { min: value.min } : {}), ...(value.max !== undefined ? { max: value.max } : {}),
    ...(matches.length ? { row_matches: matches } : {}) };
}

function parseExpectedRows(value: unknown, fields: Record<string, BrowserCollectField>, keys: string[] | undefined,
  limit: number): BrowserCollectSpec['verify_rows'] {
  if (!Array.isArray(value) || !bounded(value.length, Math.min(limit, BROWSER_COLLECT_MAX_EXPECTED_ROWS))
    || !keys?.length || !record(value[0]) || Object.values(fields).some(f =>
      f.many || f.from || f.attribute || f.required === false || !nonPositional(f.selector))) return;
  const names = Object.keys(value[0]);
  if (keys.some(k => !names.includes(k)) || names.some(k => !Object.hasOwn(fields, k))) return;
  const seen = new Set<string>(), rows: Record<string, string>[] = [];
  for (const input of value) {
    if (!record(input) || Object.keys(input).length !== names.length) return;
    const row: Record<string, string> = {};
    for (const name of names) {
      const cell = input[name];
      if (!Object.hasOwn(input, name) || !text(cell) || cell.trim().endsWith('…')) return;
      row[name] = cell.trim().replace(/\s+/g, ' ');
    }
    const key = JSON.stringify(keys.map(k => row[k]));
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(row);
  }
  return rows;
}

function parseRoutes(value: unknown, fields: Record<string, BrowserCollectField>, keys: string[] | undefined,
  limit: number): BrowserCollectRoutes | undefined {
  if (!record(value) || extra(value, ['url', 'count', 'from', 'to', 'mode', 'summary', 'distance', 'duration'])
    || !bounded(value.count, limit) || value.count > 1 && !keys?.length || typeof value.url !== 'string' || value.url.length > 2048
    || 'distance_m' in fields || 'duration_min' in fields) return;
  let url: URL;
  try { url = new URL(value.url); } catch { return; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.href.length > 2048) return;
  const used = new Set<string>();
  const take = (key: unknown, endpoint = false): key is string => {
    if (typeof key !== 'string' || !Object.hasOwn(fields, key) || used.has(key)) return false;
    const f = fields[key]!;
    if (f.many || f.from || f.required === false || !nonPositional(f.selector)
      || f.attribute && !(endpoint && f.attribute === 'value')) return false;
    used.add(key);
    return true;
  };
  const label = (s: unknown): s is string => text(s) && !s.trim().endsWith('…') && s.trim() !== '•••';
  const match = (v: unknown, endpoint = false) => record(v) && !extra(v, ['field', 'equals'])
    && take(v.field, endpoint) && label(v.equals) ? { field: v.field, equals: v.equals.trim().replace(/\s+/g, ' ') } : undefined;
  const from = match(value.from, true), to = match(value.to, true);
  const m = value.mode;
  const mode = record(m) && !extra(m, ['selector', 'selected']) && nonPositional(m.selector) && label(m.selected)
    ? { selector: m.selector.trim(), selected: m.selected.trim().replace(/\s+/g, ' ') } : match(m);
  if (!from || !to || from.equals === to.equals || !mode) return;
  const measures = value.summary === undefined
    ? take(value.distance) && take(value.duration) && { distance: value.distance, duration: value.duration }
    : value.distance === undefined && value.duration === undefined && take(value.summary) && { summary: value.summary };
  if (!measures || keys?.some(key => !take(key))) return;
  return { url: url.href, count: value.count, from, to, mode, ...measures };
}

function parseTop(value: unknown, fields: Record<string, BrowserCollectField>, maxItems: number): BrowserCollectTop | undefined {
  if (!record(value) || extra(value, ['count', 'order', 'filters', 'range']) || !bounded(value.count, maxItems)
    || value.range !== undefined && !nonPositional(value.range)
    || value.order === undefined && value.filters === undefined) return;
  const scalar = (name: unknown): name is string => typeof name === 'string' && Object.hasOwn(fields, name)
    && !fields[name]!.many && fields[name]!.required !== false && !fields[name]!.from && !fields[name]!.attribute;
  const label = (s: unknown): s is string => text(s) && s.length <= 80 && !s.trim().endsWith('…');
  const { order, filters } = value;
  let sort: BrowserCollectTop['order'];
  if (order !== undefined) {
    if (!record(order) || extra(order, ['field', 'direction', 'selector', 'selected', 'header'])
      || !scalar(order.field) || !nonPositional(order.selector)
      || order.direction !== 'ascending' && order.direction !== 'descending'
      || (order.selected === undefined) === (order.header === undefined)) return;
    const target = label(order.selected) ? { selected: order.selected.trim() }
      : label(order.header) ? { header: order.header.trim() } : undefined;
    if (!target) return;
    sort = { field: order.field, direction: order.direction, selector: order.selector.trim(), ...target };
  }
  const checks: NonNullable<BrowserCollectTop['filters']>[number][] = [];
  if (filters !== undefined) {
    if (!Array.isArray(filters) || !filters.length || filters.length > 4) return;
    for (const filter of filters) {
      if (!record(filter) || !nonPositional(filter.selector)) return;
      const control = filter.selector.trim();
      if (filter.checked === true && !extra(filter, ['selector', 'checked'])) checks.push({ selector: control, checked: true });
      else if (!extra(filter, ['selector', 'selected', 'field']) && label(filter.selected)
        && (filter.field === undefined || scalar(filter.field))) {
        checks.push({ selector: control, selected: filter.selected.trim(), ...(filter.field !== undefined ? { field: filter.field } : {}) });
      } else return;
    }
  }
  return { count: value.count, ...(value.range ? { range: value.range.trim() } : {}),
    ...(sort ? { order: sort } : {}), ...(checks.length ? { filters: checks } : {}) };
}

/** Caller corrections, not page evidence. Values are never echoed, except finite numeric bounds. */
export interface BrowserCollectViolation {
  readonly path: string;
  readonly code: 'invalid_value' | 'required' | 'invalid_type' | 'out_of_range';
  readonly message: string;
  readonly expected_type?: 'integer';
  readonly min?: number;
  readonly max?: number;
  readonly received?: number;
}
export const BROWSER_COLLECT_MAX_VIOLATIONS = 16;

export const parseBrowserCollectSpec = (value: Record<string, unknown>):
  { readonly ok: true; readonly spec: BrowserCollectSpec } | { readonly ok: false; readonly error: string;
    readonly violations: readonly BrowserCollectViolation[]; readonly violations_truncated?: true } => {
  const violations: BrowserCollectViolation[] = [];
  let violationsTruncated = false;
  const invalid = (path: string, message: string, limits?: { min: number; max: number; value: unknown }) => {
    if (violations.length === BROWSER_COLLECT_MAX_VIOLATIONS) { violationsTruncated = true; return; }
    violations.push({ path, code: limits ? limits.value === undefined ? 'required'
      : !Number.isInteger(limits.value) ? 'invalid_type' : 'out_of_range' : 'invalid_value', message,
      ...(limits ? { expected_type: 'integer', min: limits.min, max: limits.max,
        ...(typeof limits.value === 'number' && Number.isFinite(limits.value) ? { received: limits.value } : {}) } : {}) });
  };
  const itemsError = selectorProblem(value.items, 'items needs a selector over cleaned HTML.');
  if (itemsError) invalid('items', itemsError);
  const validFields = record(value.fields) && Object.keys(value.fields).length > 0 && Object.keys(value.fields).length <= 8;
  if (!validFields) invalid('fields', 'fields needs 1 to 8 named fields');
  const fields: Record<string, BrowserCollectField> = {};
  for (const [name, raw] of validFields ? Object.entries(value.fields as Record<string, unknown>) : []) {
    if (!fieldName(name)) {
      invalid('fields', `invalid field name ${name.slice(0, 40)}`); continue;
    }
    const field = typeof raw === 'string' ? { selector: raw } : raw;
    if (!record(field) || extra(field, ['selector', 'from', 'attribute', 'many', 'required'])) {
      invalid(`fields.${name}`, `field ${name} needs a selector, with optional from, attribute, many or required`); continue;
    }
    const selectorError = selectorProblem(field.selector, `field ${name} has an unsupported selector.`);
    if (selectorError) {
      invalid(`fields.${name}.selector`, selectorError); continue;
    }
    if (field.attribute !== undefined && !BROWSER_COLLECT_ATTRIBUTES.some(attribute => attribute === field.attribute))
      invalid(`fields.${name}.attribute`, `field ${name} names an unsupported attribute`);
    if (field.from !== undefined && field.from !== 'preceding_sibling')
      invalid(`fields.${name}.from`, `field ${name} from must be preceding_sibling when supplied`);
    for (const key of ['many', 'required']) if (field[key] !== undefined && typeof field[key] !== 'boolean') invalid(`fields.${name}.${key}`, `field ${name}.${key} is true or false`);
    fields[name] = { selector: String(field.selector).trim(), ...(field.from === 'preceding_sibling' ? { from: field.from } : {}),
      ...(field.attribute !== undefined ? { attribute: field.attribute as BrowserCollectField['attribute'] } : {}),
      ...(field.many !== undefined ? { many: field.many as boolean } : {}), ...(field.required !== undefined ? { required: field.required as boolean } : {}) };
  }
  // 2026-11-21 (D-402, benchmark task I, live) — a bound written above its maximum is read at the maximum, and the collection
  //   says so (`asked`), rather than refused. Asked for a Travel list's 50 pages and 1,000 items in 37 of 57 runs, the model
  //   spent a round on the refusal each time. A bound that is not a whole number of at least 1 is still refused.
  const asked: { max_pages?: number; max_items?: number; max_seconds?: number } = {};
  const atMost = (key: 'max_pages' | 'max_items' | 'max_seconds', raw: unknown, max: number): unknown => {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw <= max) return raw;
    asked[key] = raw;
    return max;
  };
  const maxPages = atMost('max_pages', value.max_pages, BROWSER_COLLECT_MAX_PAGES);
  if (!bounded(maxPages, BROWSER_COLLECT_MAX_PAGES)) invalid('max_pages', value.max_pages === undefined
    ? `max_pages is required, from 1 to ${BROWSER_COLLECT_MAX_PAGES}` : `max_pages must be an integer from 1 to ${BROWSER_COLLECT_MAX_PAGES}`,
    { min: 1, max: BROWSER_COLLECT_MAX_PAGES, value: value.max_pages });
  const maxItems = atMost('max_items', value.max_items ?? 200, BROWSER_COLLECT_MAX_ITEMS);
  const maxSeconds = atMost('max_seconds', value.max_seconds ?? 60, BROWSER_COLLECT_MAX_SECONDS);
  if (!bounded(maxItems, BROWSER_COLLECT_MAX_ITEMS)) invalid('max_items', `max_items is from 1 to ${BROWSER_COLLECT_MAX_ITEMS}, counting source items including duplicates`,
    { min: 1, max: BROWSER_COLLECT_MAX_ITEMS, value: maxItems });
  if (!bounded(maxSeconds, BROWSER_COLLECT_MAX_SECONDS)) invalid('max_seconds', `max_seconds is from 1 to ${BROWSER_COLLECT_MAX_SECONDS}`,
    { min: 1, max: BROWSER_COLLECT_MAX_SECONDS, value: maxSeconds });
  let next: BrowserCollectSpec['next'];
  if (value.next !== undefined) {
    if (record(value.next) && Object.hasOwn(value.next, 'ref')) invalid('next.ref',
      'next.ref is unsupported: refs belong to one document. Use next:{"text":"Next"} or next:{"selector":"a.next"} from the observed page; do not guess a selector.');
    else if (!record(value.next) || extra(value.next, ['text', 'selector'])) invalid('next',
      'next accepts only {"text":"Next"} or {"selector":"a.next"} from the observed page');
    else if ((value.next.text === undefined) === (value.next.selector === undefined)) invalid('next',
      'next names a link by text or selector, not both: use {"text":"Next"} or {"selector":"a.next"}');
    else if (value.next.text !== undefined) {
      if (!text(value.next.text)) invalid('next.text', 'next.text names the next-page link');
      else next = { text: value.next.text.trim() };
    } else {
      const selectorError = selectorProblem(value.next.selector, 'next.selector needs a selector over cleaned HTML.');
      if (selectorError) invalid('next.selector', selectorError);
      else next = { selector: String(value.next.selector).trim() };
    }
  }
  if (typeof value.max_pages === 'number' && value.max_pages > 1 && value.next === undefined) invalid('next', 'next is required when max_pages is greater than 1');
  let dedupe: string[] | undefined;
  if (value.dedupe_by !== undefined) {
    if (!Array.isArray(value.dedupe_by) || value.dedupe_by.length === 0 || value.dedupe_by.length > 8
      || value.dedupe_by.some(key => typeof key !== 'string' || !Object.hasOwn(fields, key))) invalid('dedupe_by', 'dedupe_by is a nonempty list of field names');
    else dedupe = [...new Set(value.dedupe_by)] as string[];
  }
  let where: BrowserCollectSpec['where'];
  if (value.where !== undefined) {
    if (!record(value.where) || extra(value.where, ['field', 'equals', 'stop_on_match', 'search_field']) || typeof value.where.field !== 'string'
      || !Object.hasOwn(fields, value.where.field) || !text(value.where.equals)) invalid('where', 'where needs field and equals, using a declared field');
    else {
      const { field, equals, stop_on_match, search_field } = value.where;
      if (stop_on_match !== undefined && (stop_on_match !== true || !next || fields[field]!.required === false)) {
        invalid('where.stop_on_match', 'stop_on_match takes true with a required match field and a next-page link');
      }
      if (search_field !== undefined) {
        const groups = parseBrowserCollectSelector(search_field);
        if (stop_on_match !== true || !groups || groups.some(group => group.some(part => part.positions?.length))) {
          invalid('where.search_field', 'search_field needs stop_on_match:true and a non-positional selector for the observed search input');
        }
      }
      where = { field, equals, ...(stop_on_match === true ? { stop_on_match } : {}),
        ...(typeof search_field === 'string' ? { search_field: search_field.trim() } : {}) };
    }
  }
  const target = value.stop_after_records;
  if (target !== undefined) {
    if (bounded(maxItems, BROWSER_COLLECT_MAX_ITEMS) && !bounded(target, maxItems)) {
      invalid('stop_after_records', 'stop_after_records must be an integer from 1 through the effective max_items',
        { min: 1, max: maxItems, value: target });
    } else if (!next || where?.stop_on_match || where && fields[where.field]!.required === false
      || dedupe?.some(key => fields[key]!.required === false)) {
      invalid('stop_after_records', 'stop_after_records needs Next, required filter and deduplication fields, and no stop_on_match');
    }
  }
  let top: BrowserCollectTop | undefined;
  if (value.verify_top !== undefined) {
    top = parseTop(value.verify_top, fields, typeof maxItems === 'number' ? maxItems : BROWSER_COLLECT_MAX_ITEMS);
    if (!top) invalid('verify_top', 'verify_top needs count within max_items and an order or 1-4 active filters. Use required single text fields and non-positional selectors for controls and the optional range counter.');
    else if (!dedupe || dedupe.some(key => fields[key]!.required === false || fields[key]!.many)
      || !dedupe.some(key => key !== top!.order?.field && !top!.filters?.some(f => 'field' in f && f.field === key)
        && key !== where?.field) || target !== undefined || where?.stop_on_match || where && fields[where.field]!.required === false) {
      invalid('verify_top', 'verify_top needs dedupe_by with a required single identity distinct from the order and filter fields. Omit stop_after_records and stop_on_match.');
    }
  }
  const numbers = parseNumbers(value.verify_numbers, fields, dedupe, typeof maxItems === 'number' ? maxItems : BROWSER_COLLECT_MAX_ITEMS);
  if (value.verify_numbers !== undefined && (!numbers || top || where || target !== undefined || value.checkpoint !== undefined)) {
    invalid('verify_numbers', 'verify_numbers needs a required single text field, number or currency format, count within max_items, and separate required dedupe_by keys. Use ordered min/max bounds and exact row_matches with optional non-positional selected_in. For capacity use a separate text field, unit and positive integer min. Omit where, early stops and checkpoint.');
  }
  const routes = parseRoutes(value.verify_routes, fields, dedupe, typeof maxItems === 'number' ? maxItems : BROWSER_COLLECT_MAX_ITEMS);
  if (value.verify_routes !== undefined && (!routes || maxPages !== 1 || next || top || numbers || value.verify_empty !== undefined
    || !nonPositional(value.items) || where || target !== undefined || value.checkpoint !== undefined)) {
    invalid('verify_routes', 'verify_routes needs one page, the exact result URL, count, distinct from and to fields, mode, and a summary or distance and duration fields. Use separate required fields and non-positional selectors. For alternatives supply dedupe_by. Omit filters, other checks, pagination and early stops.');
  }
  const rows = parseExpectedRows(value.verify_rows, fields, dedupe, typeof maxItems === 'number' ? maxItems : BROWSER_COLLECT_MAX_ITEMS);
  if (value.verify_rows !== undefined && (!rows || maxPages !== 1 || next || top || routes || numbers && numbers.count !== rows.length
    || !nonPositional(value.items) || where || target !== undefined || value.checkpoint !== undefined)) {
    invalid('verify_rows', 'Use 1-32 distinct rows with the same known fields including every dedupe_by key. Use one page of required single text fields without positional selectors, pagination, filters or early stops. Match max_items and any verify_numbers count.');
  }
  const empty = parseEmpty(value.verify_empty, fields);
  if (value.verify_empty !== undefined) {
    if (!empty || 'url' in empty.applied && maxPages !== 1) {
      invalid('verify_empty', 'verify_empty needs one region, applied result text and an empty marker. Use non-positional selectors. An exact applied.url requires max_pages:1. Optional row_matches takes 1-4 distinct required single text fields with exact equals values. Use fresh:true or fresh.empty_for with a distinct selector and applied.text.');
    } else if (top || target !== undefined || where?.stop_on_match
      || where && (!empty.total || fields[where.field]!.required === false)
      || empty.total && (!dedupe || dedupe.some(key => fields[key]!.required === false || fields[key]!.many)
        || !dedupe.some(key => key !== where?.field))) {
      invalid('verify_empty', 'verify_empty requires a full search. Omit early stops and verify_top. A local where requires a required field and total. With total use dedupe_by on required single identity fields.');
    }
  }
  if (value.checkpoint !== undefined && (value.checkpoint !== true || !next || !dedupe?.length
    || dedupe.some(key => !fields[key] || fields[key]!.required === false || fields[key]!.many)
    || top || target !== undefined || where?.stop_on_match || where && fields[where.field]?.required === false
    || empty && 'url' in empty.applied)) {
    invalid('checkpoint', 'checkpoint:true needs Next, required single dedupe_by fields and a full listing. Omit early stops and verify_top. Use applied text for a verified search.');
  }
  if (value.resume_from !== undefined && (value.checkpoint !== true || typeof value.resume_from !== 'string'
    || !BROWSER_COLLECTION_CHECKPOINT.test(value.resume_from))) {
    invalid('resume_from', 'resume_from needs checkpoint:true and a returned collection checkpoint.');
  }
  if (violations.length) return { ok: false, error: violations[0]!.message, violations,
    ...(violationsTruncated ? { violations_truncated: true } : {}) };
  return { ok: true, spec: { items: String(value.items).trim(), fields, max_pages: maxPages as number, max_items: maxItems as number,
    ...(top ? { verify_top: top } : {}),
    ...(numbers ? { verify_numbers: numbers } : {}),
    ...(routes ? { verify_routes: routes } : {}),
    ...(rows ? { verify_rows: rows } : {}),
    ...(empty ? { verify_empty: empty } : {}),
    ...(value.checkpoint ? { checkpoint: true as const } : {}),
    ...(typeof value.resume_from === 'string' ? { resume_from: value.resume_from } : {}),
    ...(typeof target === 'number' ? { stop_after_records: target } : {}),
    max_seconds: maxSeconds as number, ...(next !== undefined ? { next } : {}), ...(dedupe !== undefined ? { dedupe_by: dedupe } : {}), ...(where !== undefined ? { where } : {}),
    ...(Object.keys(asked).length > 0 ? { asked } : {}) } };
};
