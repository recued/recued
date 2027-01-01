import { BROWSER_SEARCH_FAILURE_REASONS, type BrowserCollectEmpty, type BrowserCollectNumbers, type BrowserCollectRoutes, type BrowserSearchFailure } from '@recued/contracts';
import { browserNumberText } from './browser-number-format.js';
import { browserControlScope } from './browser-control-scope.js';
import type { OutlineElement } from './page-outline.js';

export interface BrowserSearchEvidence {
  status: 'empty' | 'found';
  basis: 'empty_marker' | 'empty_for_filter' | 'inventory' | 'rows';
  reported_total?: number;
  checked_fields?: string[];
  rechecked_page?: number;
}

/** Query, result state and inventory must describe the same captured region.
 * Never derive an empty result from absence of a selector or a page limit. */
export function verifyBrowserSearch(spec: BrowserCollectEmpty, query: (root: OutlineElement, selector: string) => OutlineElement[],
  text: (node: OutlineElement) => string, previousTotal?: number) {
  let total = previousTotal;
  return {
    get total() { return total; },
    page(tree: OutlineElement, items: OutlineElement[], url: string, page: number,
      rowField: (item: OutlineElement, name: string) => OutlineElement[]): BrowserSearchFailure['reason'] | undefined {
      const scope = browserControlScope(tree);
      if (!scope.complete) return 'scope_unverified';
      if (spec.blocked_by && query(tree, spec.blocked_by).some(node => scope.allowed.has(node))) return 'access_notice';
      const [region, other] = query(tree, spec.region);
      if (!region || other || scope.modal_open) return 'scope_unverified';
      const available = (node: OutlineElement) => {
        for (let at: OutlineElement | undefined = node; at; at = scope.parents.get(at)) {
          if (!scope.allowed.has(at) || at.structuralIncomplete || at.tag === 'iframe' || at.tag === 'frame'
            || 'inert' in at.attrs || 'disabled' in at.attrs || at.attrs['aria-disabled'] === 'true'
            || 'contenteditable' in at.attrs && at.attrs.contenteditable !== 'false') return false;
        }
        return true;
      };
      if (!available(region) || items.some(item => item === region || !available(item) || !scope.inside(item, region))) return 'scope_unverified';
      const overlap = (a: OutlineElement, b: OutlineElement) => scope.inside(a, b) || scope.inside(b, a);
      if (scope.nodes.some(node => node.attrs['aria-busy'] === 'true' && overlap(region, node))) return 'page_busy';

      const renderedText = (node: OutlineElement) => {
        if (!available(node)) return;
        // A typed field and its surrounding controls are not an applied query.
        const pending = [node];
        while (pending.length) {
          const part = pending.pop()!;
          if (!scope.allowed.has(part) || part.structuralIncomplete || 'contenteditable' in part.attrs
            || ['input', 'textarea', 'select', 'option', 'form', 'iframe', 'frame'].includes(part.tag)
            || ['textbox', 'searchbox', 'combobox'].includes(String(part.attrs.role))) return;
          for (const child of part.children) if (child.kind === 'element') pending.push(child);
        }
        return text(node);
      };
      const used = [...items];
      const label = (nodes: OutlineElement[]) => {
        const [node, another] = nodes;
        if (!node || another || node === region || used.some(previous => overlap(node, previous))) return;
        used.push(node);
        return renderedText(node);
      };
      const applied = spec.applied;
      if ('url' in applied ? url !== applied.url : label(query(region, applied.selector)) !== applied.text) return 'search_not_applied';
      let reported: number | undefined;
      if (spec.total) {
        const value = label(query(region, spec.total));
        if (!value || !/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value))) return 'inventory_mismatch';
        reported = Number(value);
        if (total !== undefined && total !== reported) return 'inventory_mismatch';
      }
      const markers = query(region, spec.marker.selector);
      if (items.length) {
        if (markers.length || reported === 0) return 'conflicting_results';
        // Check the entire snapshot before it contributes a total, identity
        // or record. A discarded page must leave no prefix to merge later.
        if (spec.row_matches) for (const item of items) for (const rule of spec.row_matches) {
          const [node, other] = rowField(item, rule.field);
          const value = node && !other ? renderedText(node) : undefined;
          if (!value || value.endsWith('…')) return 'field_unverified';
          if (value !== rule.equals) return 'row_filter_mismatch';
        }
      } else {
        if (page !== 1 || reported !== undefined && reported > 0) return 'inventory_mismatch';
        if (label(markers) !== spec.marker.text) return 'empty_unconfirmed';
        if (spec.fresh) {
          // A filter chip, count or unrelated DOM change cannot establish
          // which query returned the empty message. Require its own echo.
          if (spec.fresh === true || !('text' in applied)) return 'empty_filter_unverified';
          const block = scope.parents.get(markers[0]!);
          const echoes = query(region, spec.fresh.empty_for);
          if (!block || block === region || !renderedText(block)
            || used.some(node => node !== markers[0] && overlap(node, block))
            || scope.nodes.some(node => (['button', 'label', 'form', 'a'].includes(node.tag)
              || ['button', 'link', 'option', 'combobox', 'searchbox', 'textbox'].includes(String(node.attrs.role))) && overlap(node, block))
            || label(echoes) !== applied.text || scope.parents.get(echoes[0]!) !== block) return 'empty_filter_unverified';
        }
      }
      total ??= reported;
    },
  };
}

export function searchStop(failure: Omit<BrowserSearchFailure, 'step'>): string {
  const status = failure.http_status !== undefined ? ` (HTTP ${failure.http_status})` : '';
  const mismatch = failure.reason === 'row_filter_mismatch' ? ' The rows disagree with the requested filter. The collection already used its one fresh read.'
    : failure.reason === 'empty_filter_unverified' ? ' The empty message could still belong to an earlier search after one reread.' : '';
  return `Search ${failure.status} (${failure.reason}) on page ${failure.page}${status}.${mismatch} No count is available. `
    + 'Do not report zero or repeat the same search without new evidence.';
}

export function searchFailure(stop: string, page: number, scanned: number, http?: number): Omit<BrowserSearchFailure, 'step'> {
  const reason = BROWSER_SEARCH_FAILURE_REASONS.find(code => code === stop)
    ?? (stop.includes('_field:') || stop.startsWith('field_truncated:') ? 'field_unverified' : 'incomplete_collection');
  return { page, scanned, reason, status: reason === 'http_error' || reason === 'access_notice' ? 'blocked' : 'unverified',
    ...(http === undefined ? {} : { http_status: http }), automatic_retry: false };
}

/** Validate the displayed source cells, before any map, filter or reduction
 * can change the evidence. A DOM match alone can be a draft or a hidden row. */
export function checkedPage(tree: OutlineElement, items: OutlineElement[], check: BrowserCollectNumbers | BrowserCollectRoutes | undefined, checkedFields: readonly string[],
  query: (root: OutlineElement, selector: string) => OutlineElement[], text: (node: OutlineElement) => string) {
  const scope = browserControlScope(tree);
  const rows = new Set(items);
  const enabled = (node: OutlineElement) => scope.allowed.has(node) && !node.structuralIncomplete
    && !('inert' in node.attrs || 'disabled' in node.attrs || 'contenteditable' in node.attrs)
    && node.attrs['aria-busy'] !== 'true' && node.attrs['aria-disabled'] !== 'true';
  const available = (node: OutlineElement) => enabled(node)
    && !['input', 'textarea', 'select', 'option', 'iframe', 'frame', 'del', 's', 'strike'].includes(node.tag)
    && !['textbox', 'searchbox', 'combobox'].includes(String(node.attrs.role));
  if (!scope.complete || scope.modal_open || items.some(item => {
    if (!available(item)) return true;
    for (let at = scope.parents.get(item); at; at = scope.parents.get(at)) if (!available(at) || rows.has(at)) return true;
    return false;
  })) return;
  const fields = new Set(checkedFields);
  const endpoints = new Set<string>();
  const selections: { selected_in?: string; equals: string }[] = [];
  if (check && 'from' in check) {
    endpoints.add(check.from.field);
    endpoints.add(check.to.field);
    for (const key of endpoints) fields.add(key);
    if ('summary' in check) fields.add(check.summary);
    else { fields.add(check.distance); fields.add(check.duration); }
    if ('field' in check.mode) fields.add(check.mode.field);
    else selections.push({ selected_in: check.mode.selector, equals: check.mode.selected });
  } else if (check) {
    fields.add(check.field);
    if (check.capacity) fields.add(check.capacity.field);
    for (const rule of check.row_matches ?? []) { fields.add(rule.field); selections.push(rule); }
  }
  const used = new Set<OutlineElement>();
  // A matching option elsewhere on the page cannot establish this row's choice.
  const selection = (item: OutlineElement) => {
    for (const { selected_in, equals } of selections) {
      if (!selected_in) continue;
      const [control, other] = query(item, selected_in);
      if (!control || other || used.has(control) || control.tag !== 'select' || 'multiple' in control.attrs
        || 'data-recued-select-placeholder-shown' in control.attrs) return false;
      const options = query(control, 'option');
      const [choice, extra] = options.filter(o => 'selected' in o.attrs);
      const matches = options.filter(o => (typeof o.attrs.label === 'string' ? o.attrs.label.trim().replace(/\s+/g, ' ') : text(o)) === equals);
      if (!choice || extra || matches.length !== 1 || matches[0] !== choice
        || typeof choice.attrs.value === 'string' && !choice.attrs.value.trim()) return false;
      for (let at: OutlineElement | undefined = choice; at && at !== item; at = scope.parents.get(at)) {
        const usable = at === choice || at === control || at.tag === 'optgroup' ? enabled(at) : available(at);
        if (!usable || at.attrs['aria-invalid'] === 'true') return false;
      }
      used.add(control);
    }
    return true;
  };
  const cell = (name: string, node: OutlineElement | undefined, attribute: boolean) => {
    if (!fields.has(name)) return true;
    if (!node) return false;
    // A resolved directions URL is checked separately. Only the two
    // declared endpoints may use the live value of a text control.
    const input = attribute && endpoints.has(name);
    if (input && (node.tag !== 'input' || !['text', 'search'].includes(String(node.attrs.type ?? 'text'))
      || !enabled(node) || used.has(node) || node.attrs['aria-invalid'] === 'true')) return false;
    for (let at = input ? scope.parents.get(node) : node; at; at = scope.parents.get(at)) {
      if (!available(at) || !attribute && used.has(at)) return false;
      if (rows.has(at)) break;
    }
    if (input) used.add(node);
    if (attribute) return true; // A row can carry its own identity attribute.
    const pending = [node];
    while (pending.length) {
      const part = pending.pop()!;
      if (!available(part) || used.has(part)) return false;
      for (const child of part.children) if (child.kind === 'element') pending.push(child);
    }
    used.add(node);
    return true;
  };
  return { selection, cell };
}

/** Normalize a whole displayed result, never individual instructions or
 * a number extracted from a range. Construct meters without rounding. */
export function routeRow(check: BrowserCollectRoutes, values: Record<string, unknown>, url: string): BrowserSearchFailure['reason'] | undefined {
  for (const { field, equals } of [check.from, check.to]) {
    const value = values[field];
    if (typeof value !== 'string' || value.trim().replace(/\s+/g, ' ') !== equals) return 'route_endpoints_unverified';
  }
  if ('field' in check.mode && values[check.mode.field] !== check.mode.equals) return 'route_mode_unverified';
  if (url !== check.url) return 'route_not_applied';
  let distance, duration;
  if ('summary' in check) {
    const line = values[check.summary];
    const match = typeof line === 'string' && line.length <= 96 && /^Distance: (.+)\. Time: (.+)\.$/.exec(line);
    if (!match) return 'route_measure_unverified';
    [, distance, duration] = match;
  } else {
    distance = values[check.distance];
    duration = values[check.duration];
  }
  const length = typeof distance === 'string' && /^(0|[1-9]\d{0,8})(?:\.(\d{1,3}))? ?(km|m)$/.exec(distance);
  const time = typeof duration === 'string' && /^(\d{1,5}):([0-5]\d)$/.exec(duration);
  if (!length || !time || length[3] === 'm' && length[2]) return 'route_measure_unverified';
  const meters = length[3] === 'm' ? Number(length[1]) : Number(length[1]) * 1000 + Number((length[2] ?? '').padEnd(3, '0'));
  const minutes = Number(time[1]) * 60 + Number(time[2]);
  if (!meters || !minutes) return 'route_measure_unverified';
  values.distance_m = String(meters);
  values.duration_min = String(minutes);
}

export function rowsStop(failure: Omit<BrowserSearchFailure, 'step'>): string {
  const reason = failure.reason === 'row_identity_mismatch' ? 'an unexpected row appeared'
    : failure.reason === 'row_value_mismatch' ? 'a row disagreed with its expected values'
    : failure.reason === 'row_count_mismatch' ? 'the number of rows differed from the requested set'
    : failure.reason === 'repeated_item' ? 'a row identity appeared twice'
    : 'I could not verify the selected rows (' + failure.reason + ')';
  return 'I stopped because ' + reason + '. No rows were returned. Check the displayed results before trying again.';
}

export function routeStop(failure: Omit<BrowserSearchFailure, 'step'>): string {
  const reason = failure.reason === 'route_endpoints_unverified' ? 'the starting point or destination did not match in the requested direction'
    : failure.reason === 'route_mode_unverified' ? 'I could not confirm the requested travel mode'
    : failure.reason === 'route_not_applied' ? 'the page address did not match the resolved trip'
    : failure.reason === 'route_measure_unverified' ? 'I could not verify a single distance in m or km and a duration in hours and minutes'
    : failure.reason === 'route_count_mismatch' || failure.reason === 'repeated_item' ? 'I could not confirm all the distinct alternatives'
    : 'the directions could not be verified (' + failure.reason + ')';
  return 'I stopped before comparing routes because ' + reason + '. Check the directions before using these results.';
}

export function numericRow(check: BrowserCollectNumbers, values: Record<string, unknown>): BrowserSearchFailure['reason'] | undefined {
  for (const rule of check.row_matches ?? []) {
    if (values[rule.field] !== rule.equals) return rule.selected_in ? 'selection_unverified' : 'ineligible_row';
  }
  if (check.capacity) {
    const { field, unit, min } = check.capacity;
    const value = values[field], suffix = ' ' + unit;
    const count = typeof value === 'string' && value.endsWith(suffix) ? value.slice(0, -suffix.length) : '';
    if (!/^(?:0|[1-9]\d{0,15})$/.test(count) || !Number.isSafeInteger(Number(count))) return 'capacity_unverified';
    if (Number(count) < min) return 'capacity_insufficient';
  }
  const raw = values[check.field];
  const digits = typeof raw === 'string' && raw.length <= 80 ? browserNumberText(raw, check.format) : undefined;
  // Reject ranges, exponents and values that could round across a bound.
  if (!digits || !/^[+-]?\d+(?:\.\d{1,6})?$/.test(digits) || digits.replace(/\D/g, '').length > 15) return 'number_format_mismatch';
  const value = Number(digits);
  if (check.min !== undefined && value < check.min || check.max !== undefined && value > check.max) return 'number_out_of_range';
}

export function numericStop(check: BrowserCollectNumbers, failure: Omit<BrowserSearchFailure, 'step'>): string {
  const reason = failure.reason === 'number_out_of_range' ? 'a value is outside the requested range'
    : failure.reason === 'number_format_mismatch' ? 'a value is not one number in the requested format and unit'
    : failure.reason === 'ineligible_row' ? 'a row does not meet the required conditions'
    : failure.reason === 'capacity_unverified' ? 'I could not verify one capacity in the requested unit'
    : failure.reason === 'capacity_insufficient' ? 'the capacity is below the requested minimum'
    : failure.reason === 'selection_unverified' ? 'I could not confirm the selected option and displayed variant agree'
    : failure.reason === 'number_count_mismatch' ? 'expected ' + check.count + ' rows and found '
      + (failure.scanned > check.count ? 'at least ' : '') + failure.scanned
    : failure.reason === 'repeated_item' ? 'a record identity appeared twice'
    : 'the source could not be verified (' + failure.reason + ')';
  if (check.capacity || check.row_matches?.some(rule => rule.selected_in)) {
    return 'I stopped on page ' + failure.page + ' because ' + reason + '. I cannot recommend this item without new evidence.';
  }
  return 'I stopped before calculating from ' + check.field + ' at page ' + failure.page + ' because ' + reason
    + '. Check the source before calculating again.';
}
