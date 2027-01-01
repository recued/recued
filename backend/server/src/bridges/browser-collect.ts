import {
  BROWSER_ACT_MAX_STEPS, BROWSER_COLLECT_MAX_CHARS, BROWSER_COLLECT_MAX_ITEMS, BROWSER_COLLECT_MAX_PAGES, BROWSER_COLLECT_MAX_SECONDS,
  BROWSER_COLLECTION_LIMITS, BROWSER_COLLECT_VALUE_CHARS, browserCollectNeedsStructure, isBrowserCalendarDate, parseBrowserCollectSelector,
  isBridgeFormControls, isBridgeFormData, type BrowserSavedFormCheck,
  type BrowserDetailCheck, type BrowserDraftSource, type BrowserSavedCheck, type BrowserSavedIssue, type BrowserCollectSpec, type BrowserCollectSelectorPart, type BrowserLinkedRow, type BrowserLinkedTableFields,
} from '@recued/contracts';
import { rowSubtitle } from './browser-outline-details.js';
import { browserControlScope } from './browser-control-scope.js';
import type { CollectionPrefix } from './browser-collection-checkpoint.js';
import { checkedPage, numericRow, routeRow, searchFailure, verifyBrowserSearch, type BrowserSearchEvidence } from './browser-search.js';
import { verifyBrowserTop, type BrowserTopEvidence } from './browser-top.js';
import { outlinePage, parseInspectHtml, type OutlineElement } from './page-outline.js';

type Value = string | string[] | null;
type Values = Record<string, Value>;
export interface BrowserCollectPage {
  page: string; url: string; title: string; html: string; truncated: boolean; loading?: boolean;
  document_response_status?: number;
  settled?: boolean;
  changed?: boolean;
  structure_complete?: boolean;
  /** All transformed branches are explicitly marked in this preserved tree. */
  structure_scoped?: boolean;
  /** index, sibling count, type index, type count of the serialized root. */
  structure_root?: string;
}
export interface BrowserCollection {
  records: Array<{ values: Values; sources: Array<{ page: number; item: number }>; link_url?: string }>;
  pages: Array<{ page: string; url: string; title: string; items: number }>;
  count: number;
  scanned: number;
  duplicates: number;
  complete: boolean;
  stop_reason: string;
  top?: BrowserTopEvidence;
  search?: BrowserSearchEvidence;
  verified_numbers?: NonNullable<BrowserCollectSpec['verify_numbers']>;
  verified_routes?: { count: number; mode: string; distance_unit: 'm'; duration_unit: 'min' };
  verified_rows?: { count: number; checked_fields: string[] };
  search_failure?: ReturnType<typeof searchFailure>;
  field_failure?: {
    field: string; selector?: string; many: boolean; required: boolean; matches: number; empty_values: number;
    page: number; item: number; restart_url?: string;
    read_step?: { do: 'read'; page: string; form: 'outline' };
    note: string;
  };
  structural_failure?: {
    cause: 'missing_structure_evidence' | 'missing_scope_evidence' | 'whole_page_required' | 'invalid_root_evidence' | 'target_subtree_incomplete';
    required_for: 'item_positions' | 'field_positions' | 'pagination_positions';
    loading: boolean | 'unknown';
    item?: number;
    read_step?: { do: 'read'; page: string };
    note: string;
  };
  next_url?: string;
  /** Current-document reference only. Finding the field authorizes no action. */
  search_field?: { page: string; ref: string };
  linked_targets?: { field: string; urls: string[] };
  terminal_view?: { opening_text: string[]; closing_text: string[] };
  pagination_recovery?: {
    reason: 'same_page_address' | 'non_link_control';
    page: string;
    control: { tag: string; label: string; href?: string; submission_possible: boolean };
    read_step: { do: 'read'; page: string };
    steps?: Array<Record<string, unknown>>;
    note: string;
  };
  /** Processing coverage within the caller's page bound, distinct from global
   * list exhaustion (`complete`). Loading snapshots cannot establish coverage. */
  coverage: {
    page_limit: number;
    pages_processed: number;
    items_processed: number;
    loading_pages: number;
    complete: boolean;
    stopped_at?: { page: number; item: number; field?: string };
  };
  note?: string;
  /** 2026-11-21 (D-402, benchmark task I, live) — the bounds the step asked for above their maxima, and what it read at. */
  bounds?: { asked: NonNullable<BrowserCollectSpec['asked']>; read_at_most: NonNullable<BrowserCollectSpec['asked']>; note: string };
}

/** 2026-11-21 (D-402, benchmark task I, live) — the longest a collect waits for a page it read while it still loaded, and
 *  that showed no Next link, to be ready before it says whether the page has one. */
export const BROWSER_COLLECT_READY_WAIT_MS = 10_000;
// One-page reads often have useful results already, even when an ad keeps
// the document loading. Leave time to return those rows as partial evidence.
const SINGLE_PAGE_READY_WAIT_MS = 4_000;

const attribute = (node: OutlineElement, name: string): string | undefined => {
  const value = node.attrs[name]; return typeof value === 'string' ? value : value === true ? '' : undefined;
};
const words = (value: string) => value.replace(/\s+/g, ' ').trim();
const terminalView = (page: BrowserCollectPage): BrowserCollection['terminal_view'] => {
  const outline = outlinePage(page.html);
  const lines = outline.lines.filter(line => !outline.hasMain || line.main)
    .map(line => line.plain.trim()).filter(Boolean);
  const opening = lines.slice(0, 4);
  const closing = lines.slice(Math.max(opening.length, lines.length - 3));
  // Keep whole observed lines. These excerpts can omit content between or
  // within the two edges, so they do not describe the full page.
  const fit = (edge: string[]) => edge.filter(line => JSON.stringify(line).length <= 112);
  const opening_text = fit(opening), closing_text = fit(closing);
  return opening_text.length || closing_text.length ? { opening_text, closing_text } : undefined;
};

const textOf = (node: OutlineElement): string => {
  const parts: string[] = [], pending = [...node.children].reverse();
  while (pending.length) {
    const child = pending.pop()!;
    if (child.kind === 'text') parts.push(child.text);
    else if (child.structuralOnly) continue;
    else if (['br', 'hr'].includes(child.tag)) parts.push(' ');
    else pending.push(...[...child.children].reverse());
  }
  return words(parts.join(' '));
};

/** Select only within a cleaned-tree scope. No DOM execution or network access. */
type Position = readonly [number, number, number, number];
type Positions = WeakMap<OutlineElement, Position>;
const siblingPositions = (root: OutlineElement, parents?: WeakMap<OutlineElement, OutlineElement>): Positions => {
  const positions: Positions = new WeakMap(), pending = [root];
  while (pending.length) {
    const parent = pending.pop()!;
    const children = parent.children.filter((child): child is OutlineElement => child.kind === 'element');
    const counts = new Map<string, number>(), seen = new Map<string, number>();
    for (const child of children) counts.set(child.tag, (counts.get(child.tag) ?? 0) + 1);
    children.forEach((child, index) => {
      const typed = (seen.get(child.tag) ?? 0) + 1; seen.set(child.tag, typed);
      positions.set(child, [index + 1, children.length, typed, counts.get(child.tag)!]);
      parents?.set(child, parent);
      if (!child.structuralOnly) pending.push(child);
    });
  }
  return positions;
};
/** Field selectors are evaluated within one item. Its subtree and containing
 * branches must be faithful; an opaque frame elsewhere is irrelevant. Parents
 * of a marked branch are unsafe scopes, without tainting their other children. */
const incompleteScopes = (root: OutlineElement): { unsafe: WeakSet<OutlineElement>; marked: boolean } => {
  const unsafe = new WeakSet<OutlineElement>();
  const pending = [{ node: root, ancestors: [] as OutlineElement[], within: false }];
  let visited = 0, marked = false;
  while (pending.length) {
    const { node, ancestors, within } = pending.pop()!;
    if (++visited > 20_000 || ancestors.length > 128) throw new Error('Collection page is too complex');
    if (node.structuralIncomplete) {
      marked = true;
      for (const ancestor of ancestors) unsafe.add(ancestor);
    }
    const affected = within || node.structuralIncomplete === true;
    if (affected) unsafe.add(node);
    for (const child of node.children) if (child.kind === 'element') {
      pending.push({ node: child, ancestors: [...ancestors, node], within: affected });
    }
  }
  return { unsafe, marked };
};
const query = (scope: OutlineElement, selector: string, skipDisabled = false, positions?: Positions): OutlineElement[] => {
  const groups = parseBrowserCollectSelector(selector);
  if (!groups) throw new Error('Unsupported collection selector');
  const found: OutlineElement[] = [];
  const pending: Array<{ node: OutlineElement; ancestors: OutlineElement[] }> = [{ node: scope, ancestors: [] }];
  const matches = (node: OutlineElement, part: BrowserCollectSelectorPart): boolean =>
    !node.structuralOnly && (!part.scope || node === scope) && (part.tag === undefined || part.tag === '*' || node.tag === part.tag)
    && (part.id === undefined || attribute(node, 'id') === part.id)
    && part.classes.every(name => (attribute(node, 'class') ?? '').split(/\s+/).includes(name))
    && part.attributes.every(entry => Object.hasOwn(node.attrs, entry.name)
      && (entry.value === undefined || attribute(node, entry.name) === entry.value))
    && (part.positions ?? []).every(test => {
      const position = positions?.get(node);
      if (!position) return false;
      const offset = test.siblings === 'all' ? 0 : 2;
      const index = test.from === 'start' ? position[offset]! : position[offset + 1]! - position[offset]! + 1;
      const delta = index - test.b;
      return test.a === 0 ? delta === 0 : delta % test.a === 0 && delta / test.a >= 0;
    });
  let comparisons = 0;
  const pathMatches = (path: OutlineElement[], parts: readonly BrowserCollectSelectorPart[], at: number, index: number): boolean => {
    if (++comparisons > 200_000) throw new Error('Collection selector is too complex for this page');
    if (at < 0 || !matches(path[at]!, parts[index]!)) return false;
    if (index === 0) return true;
    if (parts[index]!.relation === 'child') return pathMatches(path, parts, at - 1, index - 1);
    for (let before = at - 1; before >= 0; before--) if (pathMatches(path, parts, before, index - 1)) return true;
    return false;
  };
  let visited = 0;
  while (pending.length) {
    if (++visited > 20_000) throw new Error('Collection page has too many elements');
    const { node, ancestors } = pending.pop()!;
    if (ancestors.length > 128) throw new Error('Collection page is too deeply nested');
    if (node.structuralOnly || skipDisabled && disabled(node)) continue;
    const path = [...ancestors, node];
    if (node !== scope || groups.some(parts => parts.at(-1)?.scope)) {
      if (groups.some(parts => pathMatches(path, parts, path.length - 1, parts.length - 1))) found.push(node);
    }
    for (const child of [...node.children].reverse()) if (child.kind === 'element') pending.push({ node: child, ancestors: path });
  }
  return found;
};

/** Kept in memory for this batch only. Never include the signature in a
 * receipt, failure or model input. */
export interface SavedRecordSnapshot {
  signature: string;
  items?: number;
  alreadyPresent?: boolean;
}

function recordContext(html: string, strict: boolean) {
  const tree = parseInspectHtml(html, strict);
  const scope = browserControlScope(tree);
  const overlap = (a: OutlineElement, b: OutlineElement) => scope.inside(a, b) || scope.inside(b, a);
  const displayed = (node: OutlineElement) => scope.allowed.has(node) && !node.structuralIncomplete
    && !('inert' in node.attrs || 'disabled' in node.attrs || 'contenteditable' in node.attrs)
    && node.attrs['aria-disabled'] !== 'true' && !('aria-live' in node.attrs)
    && !['form', 'input', 'textarea', 'select', 'option', 'button', 'iframe', 'frame', 'output'].includes(node.tag)
    && !['textbox', 'searchbox', 'combobox', 'alert', 'status'].includes(String(node.attrs.role));
  const readable = (node: OutlineElement): boolean => {
    for (let at = scope.parents.get(node); at; at = scope.parents.get(at)) if (!displayed(at)) return false;
    const pending = [node];
    while (pending.length) {
      const child = pending.pop()!;
      if (!displayed(child)) return false;
      for (const part of child.children) {
        if (part.kind === 'element') pending.push(part);
        else if (strict && words(part.text).endsWith('…')) return false;
      }
    }
    return true;
  };
  return { tree, scope, readable, overlap };
}

function recordRegion(spec: { readonly region: string }, html: string, strict: boolean) {
  const { tree, scope, readable, overlap } = recordContext(html, strict);
  const [region, other] = query(tree, spec.region);
  if (!scope.complete || scope.modal_open || !region || other || !scope.allowed.has(region)) return 'record_ambiguous';
  if (scope.nodes.some(node => node.attrs['aria-busy'] === 'true' && overlap(region, node))) return 'page_incomplete';
  return { region, readable, overlap, scope };
}

/** Bind identity and live controls in one cleaned capture. Corroborate them
 * with the native owner's inventory and entries in that same document.
 * An absent entry alone cannot establish that a checkbox is unchecked. */
export function inspectSavedForm(spec: BrowserSavedFormCheck, html: string):
  BrowserSavedIssue | ((read: Record<string, unknown>) => boolean) {
  const record = recordRegion(spec, html, true);
  if (typeof record === 'string') return record;
  const { region, readable, scope } = record;
  const [identity, duplicate] = query(region, spec.identity.selector);
  if (!identity || duplicate || identity === region || !readable(identity)) return 'record_ambiguous';
  if (textOf(identity) !== spec.identity.text) return 'identity_mismatch';
  const form = scope.ids.get(spec.form.slice(5));
  if (form?.tag !== 'form' || !scope.inside(form, region)) return 'control_unverified';
  const expected: Array<{ selector: string; type: string; name: string; values: readonly string[] }> = [];
  const intact = (node: OutlineElement): boolean => !node.structuralOnly && !node.structuralIncomplete
    && node.children.every(child => child.kind === 'text' || intact(child));
  const available = (node: OutlineElement) => {
    for (let at: OutlineElement | undefined = node; at; at = scope.parents.get(at)) {
      if (!scope.allowed.has(at) || at.structuralIncomplete || 'disabled' in at.attrs || 'inert' in at.attrs
        || at.attrs['aria-disabled'] === 'true' || at.attrs['aria-invalid'] === 'true') return false;
    }
    return true;
  };
  for (const field of spec.fields) {
    const node = scope.ids.get(field.selector.slice(1));
    if (!node || !available(node) || !scope.inside(node, form) || 'data-recued-unassigned-form' in node.attrs
      || 'form' in node.attrs && node.attrs.form !== form.attrs.id) return 'control_unverified';
    const name = attribute(node, 'name');
    if (!name || expected.some(c => c.name === name)) return 'control_unverified';
    const multiple = 'multiple' in node.attrs;
    const type = node.tag === 'input' ? attribute(node, 'type')?.toLowerCase() || 'text'
      : node.tag === 'select' ? multiple ? 'select-multiple' : 'select-one' : node.tag;
    let values: readonly string[];
    if ('checked' in field) {
      const checked = 'checked' in node.attrs;
      if (node.tag !== 'input' || type !== 'checkbox' || ['aria-checked', 'data-recued-native-check-state']
        .some(key => key in node.attrs && node.attrs[key] !== String(checked))) return 'control_unverified';
      if (checked !== field.checked) return 'control_mismatch';
      values = checked ? [attribute(node, 'value') ?? 'on'] : [];
    } else if ('selected' in field) {
      if (node.tag !== 'select' || multiple !== Array.isArray(field.selected)
        || 'data-recued-select-placeholder-shown' in node.attrs) return 'control_unverified';
      // A structural placeholder carries no selection state. Even a matching
      // form payload could have omitted a hidden disabled selection.
      if (multiple && !intact(node)) return 'control_unverified';
      const options = query(node, 'option').filter(o => 'selected' in o.attrs);
      if (!multiple && options.length !== 1 || options.some(o => !available(o))) return 'control_unverified';
      values = typeof field.selected === 'string' ? [field.selected] : field.selected;
      if (options.length !== values.length || options.some((o, i) => (attribute(o, 'value') ?? textOf(o)) !== values[i])) return 'control_mismatch';
    } else {
      let entry: string | undefined;
      if (node.tag === 'textarea') entry = node.children.map(c => c.kind === 'text' ? c.text : '').join('');
      else if (node.tag === 'input' && /^(text|number|email|url|tel|search|date)$/.test(type)) entry = attribute(node, 'value');
      else return 'control_unverified';
      if (entry === undefined || entry === '•••') return 'control_unverified';
      if (entry !== field.value) return 'control_mismatch';
      values = [entry];
    }
    expected.push({ selector: field.selector, type, name, values });
  }
  return ({ form_controls, form_data }) => {
    if (!isBridgeFormControls(form_controls) || !form_controls.complete || !isBridgeFormData(form_data) || !form_data.complete) return false;
    return expected.every(({ selector, name, type, values }) => {
      const [item, other] = form_controls.items.filter(c => c.selector === selector || c.name === name);
      if (!item || other || item.selector !== selector || item.name !== name || item.type !== type || item.disabled) return false;
      const entries = form_data.entries.filter(e => e.name === name);
      return entries.length === values.length && entries.every((entry, i) => entry.value === values[i]);
    });
  };
}

/** Resolve both identities before looking for the identifier. A missing
 * SKU in one of two matching rows cannot break the tie in favor of the other. */
export function draftIdentifier(spec: BrowserDraftSource, html: string): string | undefined {
  if (!spec.copy) return;
  const { tree, scope, readable, overlap } = recordContext(html, true);
  if (!scope.complete || scope.modal_open || scope.nodes.some(node => node.attrs['aria-busy'] === 'true')) return;
  const unique = (root: OutlineElement, selector: string, fields: BrowserDraftSource['fields'], exclude: OutlineElement[]) => {
    const candidates = query(root, selector);
    if (candidates.length > 200) return;
    const members = new Set(candidates);
    let found: { node: OutlineElement; used: OutlineElement[] } | undefined;
    for (const node of candidates) {
      if (node.tag === '#root') return;
      for (let at = scope.parents.get(node); at; at = scope.parents.get(at)) if (members.has(at)) return;
      const used = [...exclude];
      let matches = true;
      for (const field of fields) {
        const [part, other] = query(node, field.selector);
        if (!part || other || !readable(part) || used.some(prior => overlap(part, prior))) return;
        const value = textOf(part);
        if (!value) return;
        if (value !== field.text) matches = false;
        used.push(part);
      }
      if (!matches) continue;
      if (found) return;
      found = { node, used };
    }
    return found;
  };
  const record = unique(tree, spec.region, [spec.identity], []);
  const row = record && unique(record.node, spec.copy.row, spec.fields, record.used);
  if (!row) return;
  const [code, other] = query(row.node, spec.copy.selector);
  if (!code || other || !readable(code) || row.used.some(part => overlap(code, part))) return;
  const value = textOf(code);
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value) ? value : undefined;
}

/** Check the same cleaned capture as the detail text. No values escape
 * a rejected region, even if only its final field failed. */
export function inspectDetailRecord(spec: BrowserDetailCheck, expected: string, html: string):
  { fields: Record<string, string> } | { reason: string; field?: string } {
  const record = recordRegion(spec, html, true);
  if (typeof record === 'string') return { reason: record };
  const { region, readable, overlap } = record;
  if (region.tag === '#root') return { reason: 'record_ambiguous' };
  const [identity, duplicate] = query(region, spec.identity.selector);
  if (!identity || duplicate || identity === region || !readable(identity)) return { reason: 'identity_ambiguous' };
  if (textOf(identity) !== expected) return { reason: 'identity_mismatch' };
  const used = [identity];
  const fields: Record<string, string> = {};
  for (const [field, selector] of Object.entries(spec.fields)) {
    const [node, another] = query(region, selector);
    if (!node) return { reason: 'field_missing', field };
    if (another || used.some(prior => overlap(prior, node))) return { reason: 'field_ambiguous', field };
    if (!readable(node)) return { reason: 'field_unreadable', field };
    const value = textOf(node);
    if (!value) return { reason: 'field_empty', field };
    if (value.length > BROWSER_COLLECT_VALUE_CHARS) return { reason: 'field_too_long', field };
    fields[field] = value;
    used.push(node);
  }
  return { fields };
}

/** Compare disjoint, displayed values in one record. For an edit, protect
 * everything in the region except the specified leaf text or one last item. */
export function inspectSavedRecord(spec: BrowserSavedCheck, html: string,
  compare?: 'before' | 'state' | SavedRecordSnapshot): BrowserSavedIssue | SavedRecordSnapshot {
  const record = recordRegion(spec, html, !!compare);
  if (typeof record === 'string') return record;
  const { region, readable, overlap } = record;
  const [identity, duplicate] = query(region, spec.identity.selector);
  if (!identity || duplicate || identity === region || !readable(compare ? region : identity)) return 'record_ambiguous';
  const fields = (root: OutlineElement) => {
    const found: OutlineElement[] = [];
    for (const field of spec.fields) {
      const [node, another] = query(root, field.selector);
      if (!node || another || overlap(identity, node) || found.some(prior => overlap(prior, node))
        || !compare && !readable(node)) return;
      found.push(node);
    }
    return found;
  };
  const prior = typeof compare === 'object' ? compare : undefined;
  const masked = new Map<OutlineElement, number>();
  let appended: OutlineElement | undefined, items: number | undefined, alreadyPresent = false;
  if (spec.append_to) {
    const [list, second] = query(region, spec.append_to.selector);
    if (!compare || !list || second || overlap(list, identity)) return 'record_ambiguous';
    if (textOf(identity) !== spec.identity.text) return 'identity_mismatch';
    const rows = query(list, spec.append_to.item);
    // A filtered subset, nested matches or stray text could hide an overwrite.
    const children = list.children.filter(child => child.kind === 'element' || words(child.text));
    if (children.length !== rows.length || children.some((node, i) => node !== rows[i])) return 'record_ambiguous';
    items = rows.length;
    if (prior && items !== Number(prior.items) + 1) return 'append_count_mismatch';
    if (items > (prior ? 201 : 200)) return 'page_incomplete';
    for (const row of rows) {
      const values = fields(row);
      if (!values) return 'record_ambiguous';
      const matches = values.every((node, i) => textOf(node) === spec.fields[i]!.text);
      if (prior && row === rows.at(-1)) {
        if (!matches) return 'value_mismatch';
        appended = row;
      } else if (matches) alreadyPresent = true;
    }
  } else {
    const values = fields(region);
    if (!values) return 'record_ambiguous';
    if (textOf(identity) !== spec.identity.text) return 'identity_mismatch';
    for (const [index, node] of values.entries()) {
      if (compare && node.children.some(child => child.kind === 'element')) return 'record_ambiguous';
      const matches = textOf(node) === spec.fields[index]!.text;
      if (compare === 'before') alreadyPresent ||= matches;
      else if (!matches) return 'value_mismatch';
      masked.set(node, index);
    }
    if (!compare || compare === 'state') return { signature: '' };
  }
  // Preserve child order, tag, field position and all cleaned attributes
  // except document-local element handles. Keep text distinct from structure.
  const protect = (node: OutlineElement): unknown => [
    node.tag, Object.keys(node.attrs).filter(key => key !== 'ref').sort().map(key => [key, node.attrs[key]]),
    masked.get(node) ?? node.children.filter(child => child !== appended)
      .map(child => child.kind === 'text' ? words(child.text) : protect(child)).filter(part => part !== ''),
  ];
  const signature = JSON.stringify(protect(region));
  if (prior && prior.signature !== signature) return 'unexpected_change';
  return { signature, items, alreadyPresent };
}

/** One pass per selector over the siblings of the chosen records. The latest
 * match applies only to later items with the same parent. */
const precedingFieldMatches = (items: OutlineElement[], selectors: string[],
  parents: WeakMap<OutlineElement, OutlineElement>, positions: Positions) => {
  const itemSet = new Set(items);
  const groups = new Set(items.map(item => parents.get(item)));
  return new Map(selectors.map(selector => {
    const matches = new WeakMap<OutlineElement, OutlineElement[]>();
    for (const parent of groups) {
      let nearest: OutlineElement[] = [];
      for (const sibling of parent?.children ?? []) {
        if (sibling.kind !== 'element' || sibling.structuralOnly) continue;
        if (itemSet.has(sibling)) matches.set(sibling, nearest);
        const found = query(sibling, selector, false, positions);
        if (found.length) nearest = found;
      }
    }
    return [selector, matches] as const;
  }));
};

const pageAddress = (value: string, base?: string): URL | undefined => {
  if (value.length > 4_096) return undefined;
  try {
    const url = new URL(value, base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
    url.hash = ''; return url;
  } catch { return undefined; }
};
const linkedAddress = (node: OutlineElement | undefined, source: URL, sameOrigin = true): string | undefined => {
  if (node?.tag !== 'a') return undefined;
  const href = attribute(node, 'data-recued-resolved-href') ?? attribute(node, 'href');
  if (!href || href.length > 512 || href.endsWith('…')) return undefined;
  try {
    const url = new URL(href, source);
    return ['http:', 'https:'].includes(url.protocol) && (!sameOrigin || url.origin === source.origin)
      && !url.username && !url.password && url.href.length <= 256 ? url.href : undefined;
  } catch { return undefined; }
};
const disabled = (node: OutlineElement) => Object.hasOwn(node.attrs, 'disabled') || attribute(node, 'aria-disabled') === 'true'
  || (attribute(node, 'class') ?? '').split(/\s+/).includes('disabled');

/** An explicit alternative to paging. Never suggest replacing an existing
 *  search or using a different document's control. */
const availableSearchField = (tree: OutlineElement, selector: string): string | undefined => {
  const [field, other] = query(tree, selector);
  if (!field || other || field.tag !== 'input' || attribute(field, 'value') || Object.hasOwn(field.attrs, 'readonly')
    || attribute(field, 'aria-readonly') === 'true') return;
  const type = (attribute(field, 'type') ?? 'text').toLowerCase();
  if (type !== 'search' && !(type === 'text' && ['searchbox', 'combobox'].includes(attribute(field, 'role') ?? ''))) return;
  const ref = attribute(field, 'ref');
  if (!ref || !/^e[1-9]\d{0,8}$/.test(ref)) return;
  const scope = browserControlScope(tree);
  if (!scope.complete || scope.modal_open || !scope.allowed.has(field)
    || scope.nodes.some(node => node !== field && attribute(node, 'ref') === ref)) return;
  for (let node: OutlineElement | undefined = field; node; node = scope.parents.get(node)) {
    if (disabled(node) || node.tag === 'iframe' || node.tag === 'frame' || Object.hasOwn(node.attrs, 'inert')
      || Object.hasOwn(node.attrs, 'data-recued-inert')) return;
  }
  return ref;
};
const linkName = (node: OutlineElement) => words(attribute(node, 'aria-label') ?? textOf(node) ?? '').toLowerCase()
  .replace(/\s*[→›»]+\s*$/u, '').trim();

/** A simple native table binds its visible header to the same cells in each
 * captured link row. Complex headers and merged or incomplete cells stay out. */
const simpleTableCells = (table: OutlineElement, rows: OutlineElement[], display = false) => {
  if (table.attrs['data-recued-table-layout'] !== '1' || table.structuralIncomplete
    || ['presentation', 'none', 'grid', 'treegrid'].includes(attribute(table, 'role') ?? '')) return;
  const heads = query(table, ':scope > thead');
  const header = heads.length === 1 && heads[0] && !heads[0].structuralIncomplete ? query(heads[0], ':scope > tr') : [];
  if (header.length !== 1) return;
  const cells = (row: OutlineElement, headings = false): OutlineElement[] => {
    if (row.structuralIncomplete || row.attrs['aria-colindex'] !== undefined || row.attrs['aria-rowindex'] !== undefined) return [];
    const items = row.children.filter((child): child is OutlineElement => child.kind === 'element');
    return items.every((cell, index) => (headings ? cell.tag === 'th' && ['', 'col'].includes(attribute(cell, 'scope') ?? '')
      : cell.tag === 'td' || cell.tag === 'th' && (attribute(cell, 'scope') === 'row'
        || display && !index && cell.attrs.scope === undefined))
      && !cell.structuralOnly && !cell.structuralIncomplete && !['headers', 'aria-colindex', 'aria-colspan', 'aria-rowspan'].some(key => key in cell.attrs)
      && ['colspan', 'rowspan'].every(key => (cell.attrs[key] ?? '1') === '1')) ? items : [];
  };
  const names = cells(header[0]!, true).map(textOf);
  if (display && names.at(-1) === '') names[names.length - 1] = '[action]';
  if (!names.length || names.length > 8 || new Set(names.map(name => name.toLowerCase())).size !== names.length
    || names.some(name => !name || name.length > 80 || name.endsWith('…'))) return;
  const body = rows.map(row => cells(row));
  if (body.some(row => row.length !== names.length)) return;
  return { names, body };
};

// Keep data collection, status/date selection and their stricter header rules
// unchanged. The display can omit an unnamed, dedicated action column.
function displayFields(table: OutlineElement, rows: OutlineElement[]): BrowserLinkedTableFields | undefined {
  const cells = simpleTableCells(table, rows, true);
  if (!cells || cells.names.length < 3 || cells.names.length > 7) return;
  const columns = cells.names.slice(0, -1);
  if (columns.some(name => name.length > 40)) return;
  const values: string[][] = [];
  for (const [index, row] of cells.body.entries()) {
    const subtitle = rowSubtitle(rows[index]!);
    const last = row.at(-1)!;
    if (!subtitle || last.children.length !== 1 || last.children[0]?.kind !== 'element'
      || last.children[0].tag !== 'a' || row[0]?.tag !== 'th' || subtitle.label !== textOf(row[0])) return;
    const rest = row.slice(1, -1);
    if (!rest.every(cell => cell.tag === 'td' && cell.children.length === 1 && cell.children[0]?.kind === 'text'
      && cell.attrs['data-recued-rendered-text'] === undefined)) return;
    const parts = [subtitle.label, ...rest.map(textOf)];
    if (parts.some(value => !value || value.length > 120 || value.includes('…'))) return;
    values.push(parts);
  }
  return { display: { columns, rows: values } };
}

const linkedTableFields = (table: OutlineElement, rows: OutlineElement[]): BrowserLinkedTableFields | undefined => {
  const cells = simpleTableCells(table, rows);
  if (!cells) return;
  const { names, body } = cells;
  const date_columns = names.flatMap((column, position) => {
    const dates = body.map(row => textOf(row[position]!));
    return dates.every(isBrowserCalendarDate) ? [{ column, dates }] : [];
  }).slice(0, 3);
  const status = names.map((name, index) => /^(?:status|state)$/iu.test(name) ? index : -1).filter(index => index >= 0);
  const [column] = status;
  let status_column: BrowserLinkedTableFields['status_column'];
  if (status.length === 1 && column !== undefined) {
    const linkedColumns = body.map(row => row.flatMap((cell, index) => query(cell, 'a[href]').map(() => index)));
    const link = linkedColumns[0]?.[0];
    const values = body.map(row => textOf(row[column]!));
    if (link !== undefined && link !== column && linkedColumns.every(indices => indices.length === 1 && indices[0] === link)
      && values.every(value => value.length > 0 && value.length <= 48 && !value.endsWith('…'))) {
      status_column = { column: names[column]!, link_column: names[link]!, values };
    }
  }
  if (!date_columns.length && !status_column) return;
  return { ...(date_columns.length ? { date_columns } : {}), ...(status_column ? { status_column } : {}) };
};

const linkedTableCaptureFields = (table: OutlineElement, rows: OutlineElement[]): BrowserCollectSpec['fields'] | undefined => {
  const cells = simpleTableCells(table, rows);
  if (!cells || cells.names.length > 4) return;
  // The extraction summary holds four fields. Keep three text columns and
  // the link column's href when its cells contain only their link labels.
  let linkColumn = -1;
  if (cells.names.length === 4) {
    const labelColumn = (row: OutlineElement[]) => row.findIndex(cell => {
      const links = query(cell, 'a[href]');
      return links.length === 1 && textOf(cell) === textOf(links[0]!);
    });
    linkColumn = labelColumn(cells.body[0]!);
    if (linkColumn === -1 || cells.body.some(row => labelColumn(row) !== linkColumn)) return;
  }
  const names = cells.names.map(name => name.toLowerCase().replace(/[^a-z0-9]+/gu, '_').replace(/^_|_$/gu, ''));
  if (new Set(names).size !== names.length
    || names.some(name => !/^[a-z][a-z0-9_]{0,31}$/u.test(name)
      || ['link_href', 'constructor', 'prototype'].includes(name))) return;
  const fields: Record<string, BrowserCollectSpec['fields'][string]> = {};
  for (const [index, name] of names.entries()) {
    if (index === linkColumn) continue;
    const tag = cells.body[0]?.[index]?.tag;
    if (!tag || cells.body.some(row => {
      const cell = row[index]!;
      const value = textOf(cell);
      return cell.tag !== tag || !value || value.length > BROWSER_COLLECT_VALUE_CHARS || value.endsWith('…');
    })) return;
    fields[name] = { selector: `:scope > ${tag}:nth-child(${String(index + 1)})` };
  }
  return fields;
};

/** A grounded starting point for the existing collector, never an execution plan.
 * Every suggested selector is checked on the current cleaned snapshot. No AI,
 * navigation, task-specific site knowledge or newly invented selectors. */
export const browserCollectHint = (html: string, url: string, options?: { minimumLinkedRows: 2 | 3; currentPageOnly?: boolean }): {
  step: BrowserCollectSpec & { do: 'collect' };
  rows_in_snapshot: number;
  linked_rows?: BrowserLinkedRow[];
  table_fields?: BrowserLinkedTableFields;
  note: string;
} | undefined => {
  try {
    const root = parseInspectHtml(html), address = pageAddress(url);
    if (!address) return undefined;
    const links = query(root, 'a[href]', true).filter(node => ['next', 'next page'].includes(linkName(node))
      || (attribute(node, 'rel') ?? '').toLowerCase().split(/\s+/u).includes('next') && linkName(node) !== '');
    if (links.length > 1) return undefined;
    const next = links[0] ? pageAddress(attribute(links[0], 'href') ?? '', url) : undefined;
    if (links.length && (!next || next.origin !== address.origin || next.href === address.href)) return undefined;
    const pagination = options?.currentPageOnly ? undefined : links[0];
    const safe = (value: string) => /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(value);
    const classes = (node: OutlineElement) => (attribute(node, 'class') ?? '').split(/\s+/).filter(safe);
    const id = (node: OutlineElement | undefined) => {
      const value = node && attribute(node, 'id');
      return value && safe(value) && node && !Object.hasOwn(node.attrs, 'data-recued-id-unaddressable') ? `#${value}` : undefined;
    };
    const selectors = new Set<string>();
    const articleGroups = new Map<string, { scope: string; rows: OutlineElement[] }>();
    const textLists: OutlineElement[] = [];
    const linkedGroups = new Map<OutlineElement, OutlineElement | undefined>();
    const pending: Array<{ node: OutlineElement; parent?: OutlineElement; embedded: boolean }> = [{ node: root, embedded: false }];
    let visited = 0;
    while (pending.length) {
      const { node, parent, embedded } = pending.pop()!;
      if (++visited > 5_000) return undefined;
      if (['nav', 'header', 'footer'].includes(node.tag)) continue;
      const inside = embedded || ['iframe', 'frame', 'object'].includes(node.tag);
      if (!inside && !pagination && ['ul', 'ol', 'table'].includes(node.tag) && linkedGroups.size < 8) linkedGroups.set(node, parent);
      if (!inside && !pagination && articleGroups.size < 8 && !node.structuralIncomplete) {
        const articles = node.children.filter((child): child is OutlineElement => child.kind === 'element'
          && child.tag === 'article' && !child.structuralOnly);
        if (articles.length >= 3 && articles.length <= 50 && articles.every(article => !article.structuralIncomplete)) {
          const owner = id(parent);
          const scope = id(node) ?? (owner && safe(node.tag) ? `${owner} > ${node.tag}` : undefined);
          if (scope) articleGroups.set(`${scope} > article`, { scope, rows: articles });
        }
      }
      if (pagination && !inside && textLists.length < 2 && ['ul', 'ol'].includes(node.tag)
        && safe(attribute(node, 'id') ?? '') && !Object.hasOwn(node.attrs, 'data-recued-id-unaddressable')) {
        const items = node.children.filter((child): child is OutlineElement => child.kind === 'element');
        if (items.length >= 2 && items.length <= 50 && items.every(item => {
          if (item.tag !== 'li' || item.structuralOnly || item.children.some(child => child.kind !== 'text')) return false;
          const text = textOf(item);
          return text.length > 0 && text.length <= BROWSER_COLLECT_VALUE_CHARS && !text.endsWith('…');
        })) textLists.push(node);
      }
      if (['article', 'li', 'tr', 'div', 'section'].includes(node.tag) && selectors.size < 24) {
        for (const name of classes(node).slice(0, 2)) if (selectors.size < 24) selectors.add(`${node.tag}.${name}`);
        if (['article', 'tr'].includes(node.tag)) selectors.add(node.tag);
      }
      for (const child of [...node.children].reverse()) if (child.kind === 'element') {
        pending.push({ node: child, parent: node, embedded: inside });
      }
    }
    let best: { step: BrowserCollectSpec & { do: 'collect' }; rows_in_snapshot: number; score: number } | undefined;
    for (const items of [...selectors, ...articleGroups.keys()]) {
      const group = articleGroups.get(items);
      // A semantic group supplies a fallback when the existing class-based
      // candidates lack enough fields. Its direct article rows stay scoped.
      if (group && best && !articleGroups.has(best.step.items)) break;
      const rows = query(root, items);
      if (rows.length < (next ? 2 : 3) || rows.length > 50) continue;
      if (group && (query(root, group.scope).length !== 1 || rows.length !== group.rows.length
        || rows.some((row, index) => row !== group.rows[index]))) continue;
      const fields: Record<string, BrowserCollectSpec['fields'][string]> = {};
      const offer = (name: string, selector: string, fieldAttribute?: BrowserCollectSpec['fields'][string]['attribute']) => {
        if (Object.keys(fields).length >= 4) return;
        const matches = rows.map(row => query(row, selector));
        const read = (node: OutlineElement) => fieldAttribute ? attribute(node, fieldAttribute) ?? '' : textOf(node);
        if (matches.some(nodes => nodes.length === 0 || nodes.length > 20
          || nodes.some(field => !read(field) || read(field).length > BROWSER_COLLECT_VALUE_CHARS || read(field).endsWith('…')))) return;
        const many = matches.some(nodes => nodes.length > 1);
        if (fieldAttribute === 'datetime' && many) return;
        const key = (many && !name.endsWith('s') ? `${name}s` : name).replace(/-/g, '_');
        if (!/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(key) || key in fields) return;
        fields[key] = { selector, ...(fieldAttribute ? { attribute: fieldAttribute } : {}), ...(many ? { many: true, required: false } : {}) };
      };
      if (group) {
        const headings = rows.map(row => row.children.filter((node): node is OutlineElement =>
          node.kind === 'element' && /^h[1-6]$/.test(node.tag) && !node.structuralOnly && !node.structuralIncomplete));
        const tag = headings[0]?.[0]?.tag;
        if (!tag || !headings.every(nodes => nodes.length === 1 && nodes[0]!.tag === tag)) continue;
        offer('heading', `:scope > ${tag}`);
        if (!fields.heading) continue;
      }
      const children = [...rows[0]!.children].reverse();
      const linksInRows = new Map<string, string>();
      let timed = false;
      let examined = 0;
      while (children.length && Object.keys(fields).length < 4 && examined++ < 100) {
        const node = children.pop()!;
        if (node.kind !== 'element') continue;
        children.push(...[...node.children].reverse());
        const name = classes(node)[0], selector = name ? `${node.tag}.${name}` : node.tag;
        if (node.tag === 'time' && attribute(node, 'datetime')) timed = true;
        if (node.tag === 'a' && attribute(node, 'href')) {
          linksInRows.set(name ? `${name}_href` : 'link_href', `${selector}[href]`);
        }
        // Prefer the leaf fields over a wrapper that repeats their joined text.
        if (node.children.some(child => child.kind === 'element' && classes(child).length > 0)) continue;
        if (name) offer(name, selector);
        else if (node.tag === 'time') offer('time', selector);
        if (attribute(node, 'title')) {
          offer(name ? `${name}_title_attribute` : 'title_attribute', `${selector}[title]`, 'title');
        }
        if (node.tag === 'img' && attribute(node, 'alt')) offer('alt_attribute', `${selector}[alt]`, 'alt');
        if (attribute(node, 'aria-label')) offer('aria_label_attribute', `${selector}[aria-label]`, 'aria-label');
      }
      if (Object.keys(fields).length < 2 || !Object.values(fields).some(field => field.required !== false)) continue;
      const score = rows.length * Object.keys(fields).length;
      for (const [name, selector] of linksInRows) offer(name, selector, 'href');
      // Keep link identity and display text first. Only suggest an authored
      // timestamp if every row has one time element and supplies the value.
      if (timed) offer('datetime_attribute', 'time', 'datetime');
      if (!best || score > best.score) best = { step: { do: 'collect', items, fields,
        ...(pagination ? { next: { text: linkName(pagination) } } : {}), max_pages: 1, max_items: 200, max_seconds: 60 }, rows_in_snapshot: rows.length, score };
    }
    // A paginated text list has one useful field, the item itself. Preserve
    // the list boundary so navigation and unrelated list items stay out.
    if (!best && pagination && textLists.length === 1) {
      const list = textLists[0]!;
      const selector = `#${attribute(list, 'id')}`;
      if (query(root, selector).length === 1) {
        const items = `${selector} > li`;
        const rows = query(root, items);
        if (rows.length >= 2) best = { step: { do: 'collect', items, fields: { text: { selector: ':scope' } },
          next: { text: linkName(pagination) }, max_pages: 1, max_items: 200, max_seconds: 60 }, rows_in_snapshot: rows.length, score: rows.length };
      }
    }
    // A short native list or table with one link per row can carry its exact
    // destinations without styled row selectors.
    if (!best) for (const [group, parent] of linkedGroups) {
      if (group.structuralOnly || group.structuralIncomplete) continue;
      const table = group.tag === 'table';
      const bodies = table ? query(group, ':scope > tbody') : [group];
      const body = bodies[0];
      if (bodies.length !== 1 || !body || body.structuralIncomplete) continue;
      const rowTag = table ? 'tr' : 'li';
      const direct = body.children.filter((child): child is OutlineElement => child.kind === 'element');
      if (direct.length < (options?.minimumLinkedRows ?? 3) || direct.length > 8
        || direct.some(item => item.tag !== rowTag || item.structuralIncomplete || disabled(item))) continue;
      const parentScope = id(parent);
      const scope = id(group) ?? (parentScope ? `${parentScope} > ${group.tag}` : group.tag);
      const items = `${scope}${table ? ' > tbody' : ''} > ${rowTag}`;
      const rows = query(root, items);
      if (rows.length !== direct.length || rows.some((row, index) => row !== direct[index])) continue;
      const selector = table ? 'a[href]' : ':scope > a[href]';
      const addresses = rows.map(row => {
        const children = query(row, 'a[href]');
        const child = children[0];
        const text = textOf(row);
        if (children.length !== 1 || !child || disabled(child) || query(row, selector)[0] !== child
          || Object.hasOwn(child.attrs, 'data-recued-download') || !text || text.length > 160 || text.endsWith('…')) return;
        const role = attribute(child, 'role');
        if (role && role !== 'link') return;
        // A table capture can return the literal href as data. Navigation
        // suggestions and resolved linked rows still require the same origin.
        const url = linkedAddress(child, address, !table);
        const document = url ? pageAddress(url) : undefined;
        return document && document.href !== address.href ? document.href : undefined;
      });
      if (addresses.some(link => link === undefined) || new Set(addresses).size !== rows.length) continue;
      const externalTable = table && addresses.some(link => pageAddress(link!)?.origin !== address.origin);
      const fields = (externalTable ? linkedTableCaptureFields(group, rows) : undefined) ?? { text: { selector: ':scope' } };
      best = { step: { do: 'collect', items, fields: { ...fields, link_href: { selector, attribute: 'href' } },
        max_pages: 1, max_items: 200, max_seconds: 60 }, rows_in_snapshot: rows.length, score: rows.length };
      break;
    }
    if (!best) return undefined;
    let linked_rows: BrowserLinkedRow[] | undefined, table_fields: BrowserLinkedTableFields | undefined;
    const hrefs = Object.values(best.step.fields).filter(field => field.attribute === 'href' && !field.many);
    if (!best.step.next && hrefs.length === 1 && best.rows_in_snapshot <= 8) {
      const selector = hrefs[0]!.selector;
      const elements = query(root, best.step.items);
      const rows = elements.map(row => {
        const children = query(row, selector), link = children.length === 1 ? linkedAddress(children[0], address) : undefined;
        const text = textOf(row);
        return link && text && text.length <= 160 && !text.endsWith('…') ? { text, url: link, path: new URL(link).pathname } : undefined;
      });
      if (rows.length === best.rows_in_snapshot && rows.every((row): row is BrowserLinkedRow => row !== undefined)
        && JSON.stringify(rows).length <= 1_200) {
        linked_rows = rows;
        const table = [...linkedGroups.keys()].find(group => {
          if (group.tag !== 'table' || group.structuralOnly || group.structuralIncomplete) return false;
          const bodies = query(group, ':scope > tbody');
          if (bodies.length !== 1 || !bodies[0] || bodies[0].structuralIncomplete) return false;
          const body = bodies[0].children.filter(child => child.kind === 'element');
          return body.length === elements.length && body.every((row, index) => row === elements[index]);
        });
        if (table) table_fields = linkedTableFields(table, elements) ?? displayFields(table, elements);
      }
    }
    return { step: best.step, rows_in_snapshot: best.rows_in_snapshot, ...(linked_rows ? { linked_rows } : {}),
      ...(table_fields ? { table_fields } : {}),
      note: 'For requested fields across repeated rows, use a collect step in Act on web pages. Set max_pages to the requested bound '
        + '(1 reads this page only), choose fields and any where filter. Attribute fields name their source; displayed text can be abbreviated. '
        + 'These selectors were checked on this snapshot; later layouts may differ. No Next in this hint is not proof that no other page exists.' };
  } catch { return undefined; }
};

/** A value as one number in one format: an optional unit before or after it (a currency sign, a percent), digits with
 *  comma thousands, an optional decimal part. Anything else, a range or another locale's separators included, is not
 *  read as a number. ⚠ A dot before exactly three digits with no comma (`1.250`) is a thousands dot in much of Europe
 *  and a decimal elsewhere, so it is not read: the facts are left out rather than wrong. */
const NUMERIC = /^([^\d\s.,+-]{0,3})\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s?([^\d\s.,]{0,3})$/u;
const numberIn = (text: string): { unit: string; value: number } | undefined => {
  const match = NUMERIC.exec(text.trim());
  if (!match) return undefined;
  if (match[3]?.length === 4 && !match[2]!.includes(',')) return undefined;
  const value = Number(match[2]!.replace(/,/g, '') + (match[3] ?? ''));
  return Number.isFinite(value) ? { unit: `${match[1]}|${match[4]}`, value } : undefined;
};
export interface BrowserCollectionFact { value: string; row: number; name?: string; rows_with_value?: number }
export interface BrowserCollectionFacts {
  rows: number;
  fields: Record<string, { lowest: BrowserCollectionFact; highest: BrowserCollectionFact }>;
  more_pages?: true;
  note: string;
}

/** 2026-11-20 — the lowest and highest of each field of the collection a read found, where every value of the field
 *  reads as one number in one format, each with its row and that row's name. On task I (the cheapest of 11 books) the
 *  model comparing prices by eye answered right 3 times in 6, and 3 times in 3 when it asked for a computation. The
 *  facts are computed from this read's rows only, and say so. */
export const browserCollectionFacts = (html: string, hint: { step: BrowserCollectSpec }): BrowserCollectionFacts | undefined => {
  try {
    const rows = query(parseInspectHtml(html), hint.step.items);
    if (rows.length < 3 || rows.length > 50) return undefined;
    const columns = Object.entries(hint.step.fields).filter(([, field]) =>
      field.many !== true && field.attribute !== 'href' && field.attribute !== 'datetime').map(([key, field]) => ({ key,
      values: rows.map((row) => {
        const nodes = query(row, field.selector);
        return nodes.length === 1 ? (field.attribute ? attribute(nodes[0]!, field.attribute) ?? '' : textOf(nodes[0]!)).trim() : '';
      }) }));
    const numeric = columns.flatMap((column) => {
      const parsed = column.values.map(numberIn);
      if (parsed.some((value) => value === undefined) || new Set(parsed.map((value) => value!.unit)).size !== 1) return [];
      return [{ ...column, numbers: parsed.map((value) => value!.value) }];
    });
    if (numeric.length === 0) return undefined;
    // The row's name: a text field with a value in every row, one called a title or a name first.
    const texts = columns.filter((column) => !numeric.some((n) => n.key === column.key) && column.values.every(Boolean));
    const name = texts.find((column) => /title|name/i.test(column.key)) ?? texts.find((column) => /alt/i.test(column.key)) ?? texts[0];
    const fields = Object.fromEntries(numeric.map((column) => {
      const at = (target: number): BrowserCollectionFact => {
        const index = column.numbers.indexOf(target), count = column.numbers.filter((n) => n === target).length;
        return { value: column.values[index]!, row: index + 1, ...(name ? { name: name.values[index]! } : {}),
          ...(count > 1 ? { rows_with_value: count } : {}) };
      };
      return [column.key, { lowest: at(Math.min(...column.numbers)), highest: at(Math.max(...column.numbers)) }];
    }));
    return { rows: rows.length, fields, ...(hint.step.next ? { more_pages: true as const } : {}),
      note: `Computed from the ${String(rows.length)} rows of this read: the lowest and highest of each field whose every value is a `
        + `number in one format, with the row it is in.${hint.step.next ? ' More rows are on further pages, not counted here.' : ''}` };
  } catch { return undefined; }
};

/** Follow declared next-page links with existing browser navigation. Every read is fresh;
 * unexpected layouts, ambiguous fields, redirects and bounds return partial data. Permission,
 * provider-handoff and cancellation failures from the dispatcher propagate to the batch. */
export const collectBrowserPages = async (options: {
  spec: BrowserCollectSpec;
  /** A readiness reread and a bounded wait for changed rows each need their own fresh read key. */
  read: (iteration: number, remainingMs: number, again?: boolean, waitChangeMs?: number) => Promise<BrowserCollectPage>;
  navigate: (address: string, iteration: number, remainingMs: number) => Promise<{ page?: string; url?: string }>;
  /** 2026-11-21 (task I, live) — waits, at most `ms`, for the page to be ready; whether it was. */
  ready?: (ms: number) => Promise<boolean>;
  assertActive: () => void;
  now?: () => number;
  maxChars?: number;
  /** Host-owned budget when rows are retained independently of the response.
   * Never accepted from a model-authored collection specification. */
  retainForData?: boolean;
  /** Server-only proof, separate from the short linked_targets suggestion. */
  retainDetailLinks?: (urls: string[]) => void;
  /** Host-only snapshot and sink. Neither is an authored recipe argument. */
  prefix?: CollectionPrefix;
  pause?: (prefix: CollectionPrefix) => void;
}): Promise<BrowserCollection> => {
  const { spec } = options, now = options.now ?? Date.now, positional = browserCollectNeedsStructure(spec);
  const top = spec.verify_top && verifyBrowserTop(spec.verify_top, query, textOf);
  const prefix = options.prefix;
  const search = spec.verify_empty && verifyBrowserSearch(spec.verify_empty, query, textOf, prefix?.total);
  const numbers = spec.verify_numbers;
  const routes = spec.verify_routes;
  const identityOf = (row: Record<string, unknown>) => JSON.stringify(spec.dedupe_by!.map(name => row[name]));
  const expectedRows = spec.verify_rows && new Map(spec.verify_rows.map(row => [identityOf(row), row]));
  const rowReceipt = spec.verify_rows && { count: spec.verify_rows.length, checked_fields: Object.keys(spec.verify_rows[0]!) };
  const check = rowReceipt ?? numbers ?? routes;
  const routeReceipt = routes && { count: routes.count, mode: 'selected' in routes.mode ? routes.mode.selected : routes.mode.equals,
    distance_unit: 'm' as const, duration_unit: 'min' as const };
  const countMismatch = expectedRows ? 'row_count_mismatch' : routes ? 'route_count_mismatch' : 'number_count_mismatch';
  const ranged = !!spec.verify_top?.range;
  const strict = !!search || !!spec.checkpoint || !!check || ranged;
  const identities = new Set(prefix?.identities);
  const offset = prefix?.pages.length ?? 0;
  const pageLimit = Math.min(offset + spec.max_pages, BROWSER_COLLECTION_LIMITS.pages);
  const itemLimit = Math.min(identities.size + spec.max_items, BROWSER_COLLECTION_LIMITS.items);
  let searchPage = 1, searchHttp: number | undefined;
  let recheck: { page: number; handle: string; url: string; reason: 'row_filter_mismatch' | 'empty_filter_unverified' } | undefined;
  let recheckedPage = prefix?.rechecked_page;
  const earlyStop = spec.where?.stop_on_match || spec.stop_after_records !== undefined || !!top || strict;
  // Positioning items or Next needs the whole page. A field from an earlier
  // sibling needs the item's parent to be faithfully captured.
  const positionsIn = (selector: string) => parseBrowserCollectSelector(selector)?.some(group => group.some(part => part.positions?.length));
  const itemPositions = positionsIn(spec.items), nextPositions = spec.next && 'selector' in spec.next && positionsIn(spec.next.selector);
  const preceding = [...new Set(Object.values(spec.fields).filter(field => field.from === 'preceding_sibling').map(field => field.selector))];
  const outerPositions = itemPositions || nextPositions;
  const deadline = now() + spec.max_seconds * 1000;
  const result: BrowserCollection = { records: [...(prefix?.records ?? [])], pages: [...(prefix?.pages ?? [])],
    count: 0, scanned: identities.size, duplicates: 0, complete: false, stop_reason: 'not_started',
    ...(top ? { top: top.evidence } : {}),
    coverage: { page_limit: pageLimit, pages_processed: offset, items_processed: identities.size, loading_pages: 0, complete: false } };
  if (spec.asked !== undefined) {
    const read_at_most = Object.fromEntries(Object.keys(spec.asked).map((key) => [key, spec[key as keyof typeof spec.asked]]));
    result.bounds = { asked: spec.asked, read_at_most, note: `A collection reads at most ${String(BROWSER_COLLECT_MAX_PAGES)} pages, `
      + `${String(BROWSER_COLLECT_MAX_ITEMS)} items and ${String(BROWSER_COLLECT_MAX_SECONDS)} seconds; this one asked for more, so it read up to those.` };
  }
  let currentItem: { page: number; item: number } | undefined;
  const seenPages = new Set(result.pages.map(p => p.url)), kept = new Map<string, number>();
  const hrefFields = Object.keys(spec.fields).filter(name => spec.fields[name]!.attribute === 'href');
  const linkField = hrefFields.length === 1 && !spec.fields[hrefFields[0]!]!.many ? hrefFields[0] : undefined;
  const linked: Array<string | undefined> = [];
  let verifiedListing = !spec.where;
  const ceiling = options.retainForData ? 4_000_000 : BROWSER_COLLECT_MAX_CHARS;
  const limit = Math.min(options.maxChars ?? ceiling, ceiling);
  const receiptSize = check ? JSON.stringify({ verified_numbers: numbers, verified_routes: routeReceipt, verified_rows: rowReceipt }).length : 0;
  const fits = () => JSON.stringify(result).length <= limit - 256 - receiptSize;
  const remaining = () => Math.max(0, deadline - now());
  const stop = (reason: string, complete = false, next?: string, recovery?: BrowserCollection['pagination_recovery']) => {
    if (strict && !top) {
      if (complete && search?.total !== undefined && search.total !== result.scanned) {
        complete = false;
        reason = 'inventory_mismatch';
      }
      if (complete && check && result.scanned !== check.count) {
        complete = false;
        reason = countMismatch;
      }
      if (complete && numbers) result.verified_numbers = numbers;
      if (complete && routeReceipt) result.verified_routes = routeReceipt;
      if (complete && rowReceipt) result.verified_rows = rowReceipt;
      if (complete && search) {
        result.search = { status: result.records.length ? 'found' : 'empty',
          basis: result.records.length ? 'rows' : result.scanned ? 'inventory' : spec.verify_empty?.fresh ? 'empty_for_filter' : 'empty_marker',
          ...(spec.verify_empty?.row_matches && result.scanned ? { checked_fields: spec.verify_empty.row_matches.map(m => m.field) } : {}),
          ...(recheckedPage ? { rechecked_page: recheckedPage } : {}),
          ...(search.total !== undefined ? { reported_total: search.total } : {}) };
      } else if (!complete) {
        result.search_failure = searchFailure(reason, searchPage, result.scanned, searchHttp);
        if (recheckedPage) result.search_failure.rechecked_page = recheckedPage;
        result.records = [];
        next = undefined;
        recovery = undefined;
      }
    }
    if (top) {
      // No partial prefix may escape via inline rows, the retained data
      // source, a continuation or a linked-detail plan.
      if (complete && top.evidence.distinct < top.evidence.requested) reason = 'top_too_few_records';
      top.evidence.verified = reason === 'record_target_reached' || complete && reason !== 'top_too_few_records';
      if (!top.evidence.verified) {
        if (ranged) result.search_failure = searchFailure(reason, searchPage, result.scanned, searchHttp);
        result.records = [];
        complete = false;
        next = undefined;
        recovery = undefined;
      }
    }
    result.count = result.records.length; result.stop_reason = reason; result.complete = complete;
    result.coverage.complete = result.coverage.loading_pages === 0 && result.coverage.pages_processed > 0
      && (complete || !top && !strict && reason === 'max_pages' && result.coverage.pages_processed === spec.max_pages);
    const field = /^(?:missing_field|ambiguous_field|field_truncated):(.+)$/.exec(reason)?.[1];
    if (currentItem) result.coverage.stopped_at = { ...currentItem, ...(field ? { field } : {}) };
    if (reason.startsWith('missing_field:')) {
      result.note = 'Fields are required even with many:true. A missing required field stopped capture. count is returned records after filtering and deduplication; source coverage is partial.';
      if (JSON.stringify(result).length > limit) delete result.note;
    }
    if (next !== undefined) {
      result.next_url = next;
      if (JSON.stringify(result).length > limit) delete result.next_url;
    }
    if (recovery) {
      result.pagination_recovery = recovery;
      if (JSON.stringify(result).length > limit) delete result.pagination_recovery;
    }
    if (result.structural_failure && JSON.stringify(result).length > limit) delete result.structural_failure;
    if (result.field_failure && JSON.stringify(result).length > limit) delete result.field_failure;
    if (complete && verifiedListing && linkField && linked.length === result.records.length
      && linked.length > 0 && linked.length <= BROWSER_ACT_MAX_STEPS && new Set(linked).size === linked.length
      && linked.every((url): url is string => typeof url === 'string')) {
      options.retainDetailLinks?.(linked);
    }
    if (complete && result.coverage.loading_pages === 0 && linkField && linked.length === result.records.length
      && linked.length <= 8 && linked.length > 0 && linked.every((url): url is string => typeof url === 'string')) {
      result.linked_targets = { field: linkField, urls: [...new Set(linked)] };
      // Keep resolved navigation addresses tied to their records. The literal
      // href remains one of the captured values and can differ from this URL.
      const records = result.records.map((record, index) => ({ ...record, link_url: linked[index]! }));
      if (JSON.stringify({ ...result, records }).length <= limit) result.records = records;
      else if (JSON.stringify(result).length > limit) delete result.linked_targets;
    }
    // Coverage and recovery precede potentially long records in agent previews.
    const { records, pages, ...summary } = result;
    return { ...summary, pages, records };
  };
  const structuralStop = (cause: NonNullable<BrowserCollection['structural_failure']>['cause'], page: BrowserCollectPage, item?: number) => {
    const note = cause === 'missing_structure_evidence' || cause === 'missing_scope_evidence'
      ? 'The Bridge did not supply the structural evidence required by the requested positions or sibling fields.'
      : cause === 'whole_page_required'
        ? 'This selector positions whole items or Next and requires whole-page sibling fidelity, which the snapshot does not establish.'
        : cause === 'invalid_root_evidence' ? 'The snapshot does not establish the serialized root\'s original sibling position.'
          : 'A selected item or its containing branch was structurally transformed or omitted.';
    result.structural_failure = { cause, required_for: itemPositions ? 'item_positions' : nextPositions ? 'pagination_positions' : 'field_positions',
      loading: typeof page.loading === 'boolean' ? page.loading : 'unknown', ...(item !== undefined ? { item } : {}),
      ...(page.page.length > 0 && page.page.length <= 512 ? { read_step: { do: 'read', page: page.page } } : {}),
      note: `${note} Document loading and structural fidelity are separate; a wait is not a substitute for structural evidence.` };
    return stop('structural_snapshot_required');
  };
  const recoveryFor = (page: BrowserCollectPage, nodes: OutlineElement[], reason: 'same_page_address' | 'non_link_control'): BrowserCollection['pagination_recovery'] => {
    if (nodes.length !== 1 || !page.page || page.page.length > 512) return;
    const node = nodes[0]!, label = words(attribute(node, 'aria-label') ?? textOf(node));
    if (!label || label.length > 200) return;
    const submissionPossible = node.tag !== 'a' && !(node.tag === 'button' && (attribute(node, 'type') ?? '').toLowerCase() === 'button');
    const selector = spec.next && 'selector' in spec.next ? spec.next.selector : undefined;
    const steps = !submissionPossible && !page.loading && result.pages.length < spec.max_pages && result.scanned < spec.max_items && remaining() > 0 ? [{ do: 'click', page: page.page,
      ...(selector ? { selector } : { text: label, role: node.tag === 'a' ? 'link' : 'button' }) }, { do: 'read' }] : undefined;
    const href = node.tag === 'a' ? attribute(node, 'href') : undefined;
    return { reason, page: page.page, control: { tag: node.tag, label, ...(href && href.length <= 256 ? { href } : {}), submission_possible: submissionPossible },
      read_step: { do: 'read', page: page.page }, ...(steps ? { steps } : {}),
      note: 'This Next control was not followed. Collection follows distinct same-origin page URLs; repeating this collection cannot advance this control. '
        + (steps ? 'An optional ordinary one-click/read plan is recorded for this observed control; it has not executed.'
          : 'A click plan is omitted for a possible form submission, a loading snapshot or an exhausted collection bound.') };
  };
  /** The page's Next links that are not disabled: none when the step names no Next; undefined when too complex to read. */
  const nextOn = (tree: ReturnType<typeof parseInspectHtml>, positions: ReturnType<typeof siblingPositions> | undefined): OutlineElement[] | undefined => {
    if (!spec.next) return [];
    let found: OutlineElement[];
    try {
      found = 'selector' in spec.next ? query(tree, spec.next.selector, true, positions)
        : query(tree, 'a, button', true, positions).filter(node => linkName(node) === words(spec.next && 'text' in spec.next ? spec.next.text : '').toLowerCase());
    } catch { return undefined; }
    return found.filter(node => !disabled(node));
  };
  let origin: string | undefined, expected = prefix?.next_url;
  // Only a fully processed page with a checked continuation can pause.
  // Keep the rows private until exhaustion, including on a local filter miss.
  const atBound = (reason: 'max_pages' | 'max_items', next: string) => {
    if (!spec.checkpoint) return stop(reason, false, next);
    if (!options.pause || result.pages.length === offset || next.length > 2_048
      || result.pages.length >= BROWSER_COLLECTION_LIMITS.pages || identities.size >= BROWSER_COLLECTION_LIMITS.items) return stop(reason);
    options.pause({ pages: result.pages, records: result.records, identities: [...identities], next_url: next,
      ...(search?.total !== undefined && { total: search.total }), ...(recheckedPage && { rechecked_page: recheckedPage }) });
    return { ...result, records: [], stop_reason: reason, next_url: next };
  };
  const responseFailure = (page: BrowserCollectPage) => {
    const http = page.document_response_status;
    searchHttp = http !== undefined && Number.isInteger(http) && http >= 100 && http <= 599 ? http : undefined;
    return searchHttp === 200 ? undefined : searchHttp !== undefined && searchHttp >= 400 ? 'http_error' : 'response_unconfirmed';
  };
  if (limit < 512) return stop('output_limit');
  if (!!spec.resume_from !== !!prefix) return stop('unexpected_page');
  for (let iteration = offset + 1; iteration <= pageLimit;) {
    searchPage = iteration;
    searchHttp = undefined;
    options.assertActive();
    const budget = remaining();
    if (budget === 0) return stop('max_seconds');
    const retry = recheck?.page === iteration ? recheck : undefined;
    let page: BrowserCollectPage;
    try {
      page = retry ? await options.read(iteration, budget, true, Math.min(2_000, Math.ceil(budget / 2)))
        : await options.read(iteration, budget);
    }
    catch (error) { options.assertActive(); if (remaining() === 0) return stop('max_seconds'); throw error; }
    options.assertActive();
    if (retry) recheckedPage = iteration;
    if (remaining() === 0) return stop('max_seconds');
    if (retry && (page.page !== retry.handle || page.url !== retry.url)) return stop('unexpected_page');
    // A readiness poll is only a reason to read again. Only the fresh
    // collection read can establish both the rows and their completeness.
    const response = strict && responseFailure(page);
    if (response) return stop(response);
    if (!retry && (!spec.next || top || strict) && page.loading === true && !page.truncated && options.ready && pageAddress(page.url)) {
      const waitMs = Math.min(SINGLE_PAGE_READY_WAIT_MS, Math.floor(remaining() / 2));
      const ready = waitMs > 0 && await options.ready(waitMs);
      options.assertActive();
      const readMs = remaining();
      if (readMs === 0) return stop('max_seconds');
      if (ready) {
        const fresh = await options.read(iteration, readMs, true);
        options.assertActive();
        if (remaining() === 0) return stop('max_seconds');
        // Keep the fragment too. A single-page application can change
        // routes under the same document handle during the wait.
        if (fresh.page !== page.page || fresh.url !== page.url) return stop('unexpected_page');
        const failure = strict && responseFailure(fresh);
        if (failure) return stop(failure);
        if (fresh.truncated) return stop('page_truncated');
        if (fresh.loading === false) page = fresh;
      }
    } else if (!top && !strict && spec.next && page.loading === true && options.ready && !positional) {
      // A loading page may still draw Next. A visible link can be followed
      // immediately unless the step could stop early on the current rows.
      let shown: OutlineElement[] | undefined;
      try { shown = nextOn(parseInspectHtml(page.html, false), undefined); } catch { shown = undefined; }
      const waitMs = Math.min(BROWSER_COLLECT_READY_WAIT_MS, Math.floor(remaining() / 2));
      if (shown !== undefined && (shown.length === 0 || earlyStop) && waitMs > 0 && await options.ready(waitMs)) {
        options.assertActive();
        if (remaining() > 0) {
          try { page = await options.read(iteration, remaining(), true); } catch { /* the read before stands */ }
          options.assertActive();
        }
      }
    }
    const address = pageAddress(page.url);
    if (!address || expected !== undefined && (spec.checkpoint ? page.url : address.href) !== expected) return stop('unexpected_page');
    origin ??= address.origin;
    if (address.origin !== origin) return stop('different_site');
    if (seenPages.has(address.href)) return stop('repeated_page');
    if (page.truncated) return stop('page_truncated');
    if (earlyStop && page.loading !== false) {
      if (page.loading) result.coverage.loading_pages++;
      return stop(page.loading ? 'page_loading' : 'readiness_unknown');
    }
    if (top && page.document_response_status !== 200) return stop('top_response_unverified');
    if (retry && page.changed === false) return stop(retry.reason);
    if (strict && page.settled !== true) return stop('not_settled');
    verifiedListing &&= page.loading === false && page.document_response_status === 200;
    const scoped = positional && page.structure_complete === false && page.structure_scoped === true && !outerPositions;
    if (positional && page.structure_complete !== true && !scoped) return structuralStop(page.structure_complete === undefined
      ? 'missing_structure_evidence' : page.structure_scoped === true && outerPositions ? 'whole_page_required' : 'missing_scope_evidence', page);
    const tree = parseInspectHtml(page.html, positional || !!check || ranged);
    const parents = preceding.length ? new WeakMap<OutlineElement, OutlineElement>() : undefined;
    const positions = positional ? siblingPositions(tree, parents) : undefined;
    let scopes: ReturnType<typeof incompleteScopes> | undefined;
    if (positions) {
      const elements = tree.children.filter((child): child is OutlineElement => child.kind === 'element');
      const parts = page.structure_root?.split(',').map(Number);
      if (elements.length !== 1 || !parts || parts.length !== 4
        || parts.some(n => !Number.isSafeInteger(n) || n < 1)
        || parts[0]! > parts[1]! || parts[2]! > parts[3]! || parts[3]! > parts[1]! || parts[2]! > parts[0]!) return structuralStop('invalid_root_evidence', page);
      positions.set(elements[0]!, [parts[0]!, parts[1]!, parts[2]!, parts[3]!]);
      try { scopes = incompleteScopes(tree); } catch { return stop('page_too_complex'); }
      // An incomplete legacy/unknown read cannot opt in without identifying
      // where fidelity was lost. Never infer positive scope from absent data.
      if (scoped && !scopes.marked) return structuralStop('missing_scope_evidence', page);
    }
    let items: OutlineElement[];
    try { items = query(tree, spec.items, false, positions); } catch { return stop('page_too_complex'); }
    if (spec.checkpoint && items.length > itemLimit - result.scanned) {
      return expected ? atBound('max_items', expected) : stop('max_items');
    }
    if (search) {
      if (spec.verify_empty?.row_matches && items.length > itemLimit - result.scanned) return stop('max_items');
      try {
        const failure = search.page(tree, items, page.url, iteration,
          (item, field) => query(item, spec.fields[field]!.selector, false, positions));
        if ((failure === 'row_filter_mismatch' || failure === 'empty_filter_unverified') && !recheck && !recheckedPage) {
          // One passive reread for the collection. Revalidate the same
          // document from scratch without restarting earlier pages.
          recheck = { page: iteration, handle: page.page, url: page.url, reason: failure };
          continue;
        }
        if (failure) return stop(failure);
      } catch { return stop('page_too_complex'); }
    } else if (items.length === 0) {
      if (check) return stop(result.scanned === 0 ? countMismatch : 'incomplete_collection');
      if (!spec.next && page.loading) {
        result.coverage.loading_pages++;
        return stop('page_loading');
      }
      return stop('items_not_found');
    }
    seenPages.add(address.href);
    const cells = check && checkedPage(tree, items, numbers ?? routes,
      expectedRows ? Object.keys(spec.fields) : spec.dedupe_by ?? [], query, textOf);
    if (check && !cells) return stop('scope_unverified');
    const incompleteItem = scopes ? items.findIndex(item => {
      const parent = parents?.get(item);
      return scopes!.unsafe.has(item)
        || parents !== undefined && (parent === undefined || scoped && parent === tree || scopes!.unsafe.has(parent));
    }) : -1;
    if (incompleteItem >= 0) return structuralStop('target_subtree_incomplete', page, incompleteItem + 1);
    let siblingFields: ReturnType<typeof precedingFieldMatches> | undefined;
    if (parents && positions) {
      try { siblingFields = precedingFieldMatches(items, preceding, parents, positions); }
      catch { return stop('page_too_complex'); }
    }
    result.pages.push({ page: page.page, url: address.href, title: page.title.slice(0, 200), items: items.length });
    if (!fits()) { result.pages.pop(); return stop('output_limit'); }
    if (top) {
      try {
        const failure = top.page(tree, items, iteration);
        if (failure) return stop(failure);
      } catch { return stop('page_too_complex'); }
    }
    if (page.loading) result.coverage.loading_pages++;
    for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
      currentItem = { page: iteration, item: itemIndex + 1 };
      options.assertActive();
      if (remaining() === 0) return stop('max_seconds');
      if (result.scanned >= itemLimit) return stop('max_items');
      const item = items[itemIndex]!, values: Values = {};
      let link: string | undefined;
      let orderCell: OutlineElement | undefined;
      result.scanned++;
      try {
        if (cells && !cells.selection(item)) return stop(routes ? 'route_mode_unverified' : 'selection_unverified');
      } catch { return stop('page_too_complex'); }
      for (const [name, field] of Object.entries(spec.fields)) {
        let nodes: OutlineElement[];
        try {
          nodes = field.from === 'preceding_sibling' ? siblingFields?.get(field.selector)?.get(item) ?? []
            : query(item, field.selector, false, positions);
        } catch { return stop('page_too_complex'); }
        const fieldStop = (cause: 'missing_field' | 'ambiguous_field' | 'field_truncated', empty = 0) => {
          result.field_failure = { field: name, ...(field.selector.length <= 128 ? { selector: field.selector } : {}),
            many: field.many === true, required: field.required !== false, matches: nodes.length, empty_values: empty,
            page: iteration, item: itemIndex + 1,
            ...(result.pages[0]!.url.length <= 2_048 ? { restart_url: result.pages[0]!.url } : {}),
            ...(page.page.length > 0 && page.page.length <= 512 ? { read_step: { do: 'read', page: page.page, form: 'outline' } } : {}),
            note: cause === 'missing_field' ? 'The declared required field has no captured value. Returned records and coverage are partial; field settings, match count and source locations are recorded.'
              : 'The declared field could not be captured unambiguously and completely. Returned records and coverage are partial; field settings, match count and source locations are recorded.' };
          return stop(`${cause}:${name}`);
        };
        if (!field.many && nodes.length > 1) return fieldStop('ambiguous_field');
        const extracted = nodes.map(node => field.attribute !== undefined ? attribute(node, field.attribute) ?? '' : textOf(node));
        if (field.required !== false && (extracted.length === 0 || extracted.some(value => value === ''))) return fieldStop('missing_field', extracted.filter(value => value === '').length);
        if (extracted.some(value => value.length > BROWSER_COLLECT_VALUE_CHARS || value.endsWith('…'))) return fieldStop('field_truncated');
        values[name] = field.many ? extracted : extracted[0] ?? null;
        if (cells && !cells.cell(name, nodes[0], field.attribute !== undefined)) return stop('field_unverified');
        if (name === spec.verify_top?.order?.field) orderCell = nodes[0];
        if (linkField === name && linked.length <= BROWSER_ACT_MAX_STEPS) link = linkedAddress(nodes[0], address);
      }
      const rowFailure = routes ? routeRow(routes, values, page.url)
        : numbers ? numericRow(numbers, values) : top?.row(values, orderCell, currentItem);
      if (rowFailure) return stop(rowFailure);
      // Check identities before filtering. Duplicate non-matches cannot
      // stand in for an unseen row when reconciling the source total.
      const identity = spec.dedupe_by && strict ? identityOf(values) : undefined;
      if (identity && identities.has(identity)) return stop('repeated_item');
      if (identity) identities.add(identity);
      if (check && result.scanned > check.count) return stop(countMismatch);
      // Unique observed keys, inclusion in the requested set and an exact
      // final count prove one-to-one coverage regardless of display order.
      if (expectedRows) {
        const row = identity && expectedRows.get(identity);
        if (!row) return stop('row_identity_mismatch');
        if (Object.entries(row).some(([key, value]) => values[key] !== value)) return stop('row_value_mismatch');
      }
      if (spec.where) {
        const value = values[spec.where.field];
        if (!(Array.isArray(value) ? value.includes(spec.where.equals) : value === spec.where.equals)) {
          result.coverage.items_processed++; continue;
        }
      }
      const key = identity ?? JSON.stringify(spec.dedupe_by ? spec.dedupe_by.map(name => values[name]) : values);
      const previous = kept.get(key), source = { page: iteration, item: itemIndex + 1 };
      if (previous !== undefined) {
        const row = result.records[previous]!;
        if (JSON.stringify(row.values) !== JSON.stringify(values)) return stop('conflicting_duplicate');
        row.sources.push(source);
        if (!fits()) { row.sources.pop(); return stop('output_limit'); }
        if (linked[previous] !== link && previous < linked.length) linked[previous] = undefined;
        result.duplicates++; result.coverage.items_processed++; continue;
      }
      result.records.push({ values, sources: [source] });
      if (!fits()) { result.records.pop(); return stop('output_limit'); }
      const boundaryFailure = top?.keep(result.records.length);
      if (boundaryFailure) return stop(boundaryFailure);
      if (linkField && linked.length <= BROWSER_ACT_MAX_STEPS) linked.push(link);
      kept.set(key, result.records.length - 1);
      result.coverage.items_processed++;
    }
    currentItem = undefined;
    result.coverage.pages_processed++;
    if ((top || strict) && remaining() === 0) return stop('max_seconds');
    const next = nextOn(tree, positions);
    if (next === undefined) return stop('page_too_complex');
    const rangeFailure = top?.pagination(next.length > 0, iteration);
    if (rangeFailure) return stop(rangeFailure);
    if (search && next.length && (!items.length || search.total !== undefined && result.scanned >= search.total)) return stop('conflicting_results');
    if (next.length === 0) {
      if (page.loading) return stop('page_loading');
      if (spec.next && page.loading === false) {
        // The collector already has this document. Expose bounded text
        // evidence without another navigation or browser read.
        try {
          const view = terminalView(page);
          if (view && JSON.stringify(result).length + JSON.stringify(view).length + 64 <= limit) result.terminal_view = view;
        } catch { /* Optional excerpt must not invalidate an acquired collection. */ }
      }
      return stop(spec.next ? 'next_not_found' : 'single_page', true);
    }
    if (next.some(node => node.tag !== 'a' || !attribute(node, 'href'))) return stop('next_not_a_link', false, undefined, recoveryFor(page, next, 'non_link_control'));
    // The ordinary page key ignores fragments. Never turn a fragment
    // route into a different address on behalf of a later caller.
    const urls = next.map(node => {
      const href = attribute(node, 'href')!;
      return spec.checkpoint && href.includes('#') ? undefined : pageAddress(href, address.href);
    });
    if (urls.some(url => !url)) return stop('invalid_next_address');
    const addresses = [...new Set(urls.map(url => url!.href))];
    if (addresses.length !== 1) return stop('ambiguous_next');
    const nextUrl = urls[0]!;
    if (nextUrl.origin !== origin) return stop('different_site');
    if (seenPages.has(nextUrl.href)) return stop('repeated_page', false, undefined,
      nextUrl.href === address.href ? recoveryFor(page, next, 'same_page_address') : undefined);
    // Only replace a valid continuation, after checking the whole page for
    // conflicting rows and missing fields. Neither stop proves exhaustion.
    if (earlyStop) {
      options.assertActive();
      if (remaining() === 0) return stop('max_seconds');
      if (top?.enough() || spec.stop_after_records !== undefined && result.records.length >= spec.stop_after_records) {
        return stop('record_target_reached', false, nextUrl.href);
      }
    }
    if (spec.where?.stop_on_match) {
      if (result.records.length) return stop('match_found');
      if (spec.where.search_field) {
        let ref: string | undefined;
        try { ref = availableSearchField(tree, spec.where.search_field); } catch { return stop('page_too_complex'); }
        if (ref) {
          result.search_field = { page: page.page, ref };
          if (JSON.stringify(result).length > limit - 64) {
            delete result.search_field;
            return stop('output_limit');
          }
          return stop('search_available');
        }
      }
    }
    if (iteration === pageLimit) return atBound('max_pages', nextUrl.href);
    if (result.scanned >= itemLimit) return atBound('max_items', nextUrl.href);
    if (remaining() === 0) return stop('max_seconds');
    options.assertActive();
    let moved: { page?: string; url?: string };
    try { moved = await options.navigate(nextUrl.href, iteration, remaining()); }
    catch (error) { options.assertActive(); if (remaining() === 0) return stop('max_seconds'); throw error; }
    if (!moved.page || !moved.url || pageAddress(moved.url)?.href !== nextUrl.href) return stop('unexpected_page');
    expected = nextUrl.href;
    iteration++;
  }
  return stop('max_pages');
};
