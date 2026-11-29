import { isBridgeTableSort, type BridgeTableSort } from '@recued/contracts';
import type { OutlineElement } from './page-outline.js';

const role = (node: OutlineElement) => String(node.attrs.role ?? '').trim().split(/\s+/)[0];
const table = (node: OutlineElement) => node.tag === 'table' || ['table', 'grid', 'treegrid'].includes(role(node) ?? '');
const text = (node: OutlineElement): string => {
  const pending = [...node.children].reverse(), parts: string[] = [];
  while (pending.length) {
    const child = pending.pop()!;
    if (child.kind === 'text') parts.push(child.text);
    else if (child.tag === 'br' || child.tag === 'hr') parts.push(' ');
    else if (!child.structuralOnly && !['iframe', 'frame', 'input', 'select', 'textarea'].includes(child.tag)) pending.push(...[...child.children].reverse());
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
};

/** Summarize only observed headers. The host marker proves span metadata was
 * preserved; older captures supply header texts without claiming alignment. */
export const browserTableHeaders = (root: OutlineElement, sourceComplete: boolean): {
  headers?: string[]; columns?: string[]; columns_complete?: boolean; sort?: BridgeTableSort;
} => {
  const nativeTable = root.tag === 'table';
  const rows: Array<{ node: OutlineElement; inHead: boolean; group: OutlineElement }> = [];
  const pending = [{ node: root, inHead: false, group: root }];
  let visited = 0, bounded = true;
  while (pending.length) {
    const { node, inHead, group } = pending.pop()!;
    if (++visited > 5_000) { bounded = false; break; }
    if (node.structuralOnly || node !== root && table(node)) continue;
    if (node.structuralIncomplete || ['iframe', 'frame', 'input', 'select', 'textarea'].includes(node.tag)) bounded = false;
    if (nativeTable ? node.tag === 'tr' : role(node) === 'row') rows.push({ node, inHead, group });
    const section = nativeTable ? ['thead', 'tbody', 'tfoot'].includes(node.tag) : role(node) === 'rowgroup';
    for (const child of [...node.children].reverse()) if (child.kind === 'element') {
      pending.push({ node: child, inHead: inHead || node.tag === 'thead', group: section ? node : group });
    }
  }
  const columnNumber = (raw: unknown): number | undefined => {
    const value = typeof raw === 'string' ? Number(raw) : NaN;
    return Number.isSafeInteger(value) && value >= 1 ? value : undefined;
  };
  const declaredColumns = columnNumber(root.attrs['aria-colcount']);
  const headers: string[] = [];
  const layout: Array<Map<number, string>> = [];
  const carried = new Map<number, { value: string; rows: number }>();
  const observed = new Set<number>();
  const sortHeaders: BridgeTableSort[] = [];
  let lastGroup: OutlineElement | undefined;
  let body = false;
  for (const { node, inHead, group } of rows) {
    if (lastGroup !== group) {
      carried.clear();
      lastGroup = group;
    }
    const cells: OutlineElement[] = [];
    const nodes = [...node.children].reverse();
    while (nodes.length) {
      const child = nodes.pop()!;
      if (child.kind !== 'element' || child.structuralOnly || table(child) || child.tag === 'tr' || role(child) === 'row') continue;
      if (nativeTable ? ['td', 'th'].includes(child.tag) : ['columnheader', 'rowheader', 'cell', 'gridcell'].includes(role(child) ?? '')) cells.push(child);
      else nodes.push(...[...child.children].reverse());
    }
    const header = !body && cells.length > 0 && (inHead || cells.every(cell => cell.tag === 'th' || role(cell) === 'columnheader'));
    if (!header) body = true;
    if (header && layout.length >= 8) bounded = false;
    const row = new Map<number, string>();
    for (const [column, pending] of carried) {
      row.set(column, pending.value);
      if (--pending.rows === 0) carried.delete(column);
    }
    let column = 0;
    let rowStart = columnNumber(node.attrs['aria-colindex']);
    const span = (cell: OutlineElement, name: string, max: number) => {
      const raw = cell.attrs[name] ?? cell.attrs['aria-' + name];
      if (name === 'rowspan' && typeof raw === 'string' && /^\s*\+?0+\s*$/.test(raw)) return Infinity;
      const value = Number(raw ?? 1);
      return Number.isInteger(value) && value >= 1 ? Math.min(max, value) : 1;
    };
    for (const cell of cells) {
      const across = span(cell, 'colspan', 100);
      const position = columnNumber(cell.attrs['aria-colindex']) ?? rowStart;
      rowStart = undefined;
      if (position !== undefined) {
        const start = position - 1;
        const end = start + across;
        if (start < column || !Number.isSafeInteger(end)) {
          bounded = false;
          continue;
        }
        let free = start;
        while (free < end && !row.has(free)) free++;
        if (free < end) {
          bounded = false;
          continue;
        }
        column = start;
      } else {
        while (row.has(column)) column++;
      }
      if (!Number.isSafeInteger(column + across)) {
        bounded = false;
        break;
      }
      const value = header ? text(cell) : '';
      if (header) { if (headers.length < 8 && value.length <= 80) headers.push(value); else bounded = false; }
      const direction = typeof cell.attrs['aria-sort'] === 'string' ? cell.attrs['aria-sort'].trim().toLowerCase() : undefined;
      if (sortHeaders.length < 2 && (direction === 'ascending' || direction === 'descending' || direction === 'other')
        && (cell.tag === 'th' || role(cell) === 'columnheader' || role(cell) === 'rowheader')) {
        const label = (header ? value : text(cell)) || String(cell.attrs['aria-label'] ?? '').trim();
        sortHeaders.push({ header: label, direction });
      }
      const down = span(cell, 'rowspan', 5_000);
      for (let index = 0; index < across; index++) {
        row.set(column, value);
        if (down > 1) carried.set(column, { value, rows: down - 1 });
        else carried.delete(column);
        column++;
      }
    }
    for (const position of row.keys()) observed.add(position);
    if (header && layout.length < 8) layout.push(row);
  }
  const aligned = root.attrs['data-recued-table-layout'] === '1';
  const columns: string[] = [];
  if (aligned && layout.length) {
    const positions = [...observed].sort((a, b) => a - b);
    if ((positions.at(-1) ?? -1) + 1 > positions.length || declaredColumns !== undefined && declaredColumns !== positions.length) {
      bounded = false;
    }
    for (const position of positions) {
      const names = [...new Set(layout.map(row => row.get(position)).filter(Boolean))];
      const name = names.join(' / ') || `column ${position + 1}`;
      if (columns.length === 8 || name.length > 80) { bounded = false; break; }
      columns.push(name);
    }
  }
  const sort = sortHeaders.length === 1 && isBridgeTableSort(sortHeaders[0]) ? sortHeaders[0] : undefined;
  if (!headers.length && !columns.length) return sort ? { sort } : {};
  return { ...(headers.length ? { headers } : {}), ...(columns.length ? { columns } : {}),
    columns_complete: aligned && layout.length > 0 && bounded && sourceComplete, ...(sort ? { sort } : {}) };
};
