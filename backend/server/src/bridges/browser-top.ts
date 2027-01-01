import type { BrowserCollectTop, BrowserSearchFailure } from '@recued/contracts';
import { browserControlScope } from './browser-control-scope.js';
import { browserTableHeaders, fieldColumns } from './browser-table-headers.js';
import type { OutlineElement } from './page-outline.js';

type Position = { page: number; item: number };
type Sample = Position & { value: string };
export interface BrowserTopEvidence {
  verified: boolean;
  requested: number;
  distinct: number;
  controls_checked_on_pages: number;
  /** Last checked range. Every earlier source position was covered once. */
  range?: { first: number; last: number; total: number };
  order?: { field: string; direction: 'ascending' | 'descending' };
  filters: number;
  failure?: { page: number; item?: number; filter?: number; previous?: Sample; value?: string };
}

// Match the whole counter. Never infer a position from the URL, page
// number, price, or an arbitrary run of digits elsewhere in the toolbar.
function resultRange(label: string) {
  if (label.length > 100) return;
  const parts = /^(?:(?:items|results|showing) )?([\d,]+)(?: ?[-–—] ?| to )([\d,]+) of ([\d,]+)(?: (?:items|results))?$/i.exec(label);
  if (!parts) return;
  const values = parts.slice(1);
  if (!values.every(s => /^(?:[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)$/.test(s))) return;
  const [first, last, total] = values.map(s => Number(s.replaceAll(',', ''))) as [number, number, number];
  if (first <= last && last <= total && Number.isSafeInteger(total)) return { first, last, total };
}

export function rangeStop(failure: Omit<BrowserSearchFailure, 'step'>): string {
  const reason = failure.reason === 'top_range_gap' ? 'the results skipped position ' + (failure.scanned + 1)
    : failure.reason === 'top_range_overlap' ? 'the displayed range overlaps earlier results'
    : failure.reason === 'top_range_total_changed' ? 'the reported total changed'
    : failure.reason === 'top_range_size_mismatch' ? 'the row count disagrees with the displayed range'
    : failure.reason === 'top_range_next_mismatch' ? 'the Next link disagrees with the displayed range'
    : failure.reason === 'top_range_unverified' ? 'I could not confirm a single result range'
    : failure.reason === 'repeated_item' ? 'a record appeared twice'
    : 'the list could not be verified (' + failure.reason + ')';
  return 'I stopped on page ' + failure.page + ' because ' + reason + '. Check the listing before using the first results.';
}

// Compare exact hundredths. Never pick a number out of a range, mix
// currencies, or round two prices into a tie.
function amount(value: string) {
  if (value.length > 64) return;
  const m = /^([$€£¥])?\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s?(%)?$/u.exec(value);
  if (!m || m[1] && m[4]) return;
  return { unit: m[1] ?? m[4] ?? '', number: BigInt(m[2]!.replaceAll(',', '') + (m[3] ?? '').padEnd(2, '0')) };
}

/** The same cleaned snapshot supplies controls, rows and pagination. Keep
 * the previous numeric value across pages, including skipped source rows. */
export function verifyBrowserTop(spec: BrowserCollectTop, query: (root: OutlineElement, selector: string) => OutlineElement[],
  text: (node: OutlineElement) => string) {
  const { order, filters = [], count } = spec;
  const evidence: BrowserTopEvidence = { verified: false, requested: count, distinct: 0, controls_checked_on_pages: 0,
    ...(order ? { order: { field: order.field, direction: order.direction } } : {}), filters: filters.length };
  type Reading = { sample: Sample; number: bigint; unit: string };
  let previous: Reading | undefined, cutoff: Reading | undefined;
  let columns: ReturnType<typeof fieldColumns>;
  const fail = (reason: string, at: NonNullable<BrowserTopEvidence['failure']>) => {
    evidence.failure = at;
    return reason;
  };
  return {
    evidence,
    page(tree: OutlineElement, items: OutlineElement[], page: number) {
      const scope = browserControlScope(tree);
      const available = (node: OutlineElement) => {
        for (let at: OutlineElement | undefined = node; at; at = scope.parents.get(at)) {
          if (!scope.allowed.has(at) || at.structuralIncomplete || at.tag === 'iframe' || at.tag === 'frame'
            || 'inert' in at.attrs || 'disabled' in at.attrs || at.attrs['aria-disabled'] === 'true') return false;
        }
        return true;
      };
      if (!scope.complete || scope.modal_open || items.some(item => {
        if (!available(item)) return true;
        for (let parent = scope.parents.get(item); parent; parent = scope.parents.get(parent)) {
          if ('data-recued-display-order' in parent.attrs) return true;
        }
        return false;
      })) return fail('top_scope_unverified', { page });
      const used = new Set<OutlineElement>();
      const control = (selector: string) => {
        const [node, other] = query(tree, selector);
        if (!node || other || !available(node) || used.has(node)) return;
        used.add(node);
        return node;
      };
      const selected = (node: OutlineElement, label: string) => {
        if (node.tag !== 'select' || 'multiple' in node.attrs || 'data-recued-select-placeholder-shown' in node.attrs) return false;
        const options = query(node, 'option');
        const matches = options.filter(o => (o.attrs.label ?? text(o)) === label);
        return matches.length === 1 && available(matches[0]!) && 'selected' in matches[0]!.attrs
          && options.filter(o => 'selected' in o.attrs).length === 1;
      };
      if (order) {
        const node = control(order.selector);
        if (!node) return fail('top_sort_unverified', { page });
        if ('selected' in order) {
          if (!selected(node, order.selected)) return fail('top_sort_unverified', { page });
        } else {
          columns = fieldColumns(node, scope.allowed);
          const sort = columns && browserTableHeaders(node, true).sort;
          if (!sort || sort.header !== order.header || sort.direction !== order.direction
            || query(node, '[aria-sort]').filter(n => n.attrs['aria-sort'] !== 'none').length !== 1) {
            return fail('top_sort_unverified', { page });
          }
        }
      }
      for (const [i, filter] of filters.entries()) {
        const node = control(filter.selector);
        const matches = node && ('selected' in filter ? selected(node, filter.selected)
          : node.tag === 'input' && (node.attrs.type === 'checkbox' || node.attrs.type === 'radio')
            && 'checked' in node.attrs && (node.attrs['aria-checked'] ?? 'true') === 'true'
            && (node.attrs['data-recued-native-check-state'] ?? 'true') === 'true');
        if (!matches) return fail('top_filter_unverified', { page, filter: i + 1 });
      }
      if (spec.range) {
        const node = control(spec.range);
        if (!node || items.some(item => scope.inside(node, item) || scope.inside(item, node))) {
          return fail('top_range_unverified', { page });
        }
        // Only a displayed counter can attest to positions. Exclude
        // editable values, hidden fragments and stale loading labels.
        const readable = (part: OutlineElement) => scope.allowed.has(part) && !part.structuralIncomplete
          && part.attrs['aria-busy'] !== 'true' && !('contenteditable' in part.attrs)
          && !['input', 'select', 'option', 'textarea', 'iframe', 'frame'].includes(part.tag)
          && !['textbox', 'searchbox', 'combobox'].includes(String(part.attrs.role));
        for (let at = scope.parents.get(node); at; at = scope.parents.get(at)) {
          if (!readable(at)) return fail('top_range_unverified', { page });
        }
        const pending = [node];
        while (pending.length) {
          const part = pending.pop()!;
          if (!readable(part)) return fail('top_range_unverified', { page });
          for (const child of part.children) if (child.kind === 'element') pending.push(child);
        }
        const range = resultRange(text(node));
        if (!range) return fail('top_range_unverified', { page });
        const prior = evidence.range;
        if (prior && prior.total !== range.total) return fail('top_range_total_changed', { page });
        const expected = (prior?.last ?? 0) + 1;
        if (range.first !== expected) return fail(range.first > expected ? 'top_range_gap' : 'top_range_overlap', { page });
        if (range.last - range.first + 1 !== items.length) return fail('top_range_size_mismatch', { page });
        evidence.range = range;
      }
      evidence.controls_checked_on_pages++;
    },
    pagination(hasNext: boolean, page: number) {
      const range = evidence.range;
      if (range && hasNext !== (range.last < range.total)) return fail('top_range_next_mismatch', { page });
    },
    row(values: Record<string, string | string[] | null>, cell: OutlineElement | undefined, at: Position) {
      for (const [i, filter] of filters.entries()) {
        if ('selected' in filter && filter.field && values[filter.field] !== filter.selected) {
          return fail('top_filter_mismatch', { ...at, filter: i + 1 });
        }
      }
      if (!order) return;
      if ('header' in order && (!cell || columns?.get(cell)?.header !== order.header)) return fail('top_column_mismatch', at);
      const value = values[order.field];
      const parsed = typeof value === 'string' ? amount(value) : undefined;
      if (!parsed || typeof value !== 'string') return fail('top_number_unverified', at);
      if (previous) {
        const pair = { ...at, previous: previous.sample, value };
        if (parsed.unit !== previous.unit) return fail('top_unit_mismatch', pair);
        if (order.direction === 'ascending' ? parsed.number < previous.number : parsed.number > previous.number) {
          return fail('top_order_mismatch', pair);
        }
      }
      previous = { ...parsed, sample: { ...at, value } };
    },
    // Only distinct retained records count toward the boundary. Equal
    // values inside the prefix are fine. A tie across the cutoff is not.
    keep(distinct: number) {
      evidence.distinct = distinct;
      if (distinct === count) cutoff = previous;
      if (distinct === count + 1 && previous && cutoff && previous.number === cutoff.number) {
        return fail('top_cutoff_tied', { ...previous.sample, previous: cutoff.sample });
      }
    },
    enough() { return evidence.distinct >= count + (order ? 1 : 0); },
  };
}
