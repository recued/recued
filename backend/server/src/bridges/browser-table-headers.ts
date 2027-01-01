import { isBridgeTableSort, type BridgeTableSort } from '@recued/contracts';
import { displayedChildrenOf } from './browser-data-entries.js';
import type { OutlineElement } from './page-outline.js';

const role = (node: OutlineElement) => typeof node.attrs.role === 'string' ? node.attrs.role.trim().split(/\s+/)[0] : undefined;
export const isBrowserTable = (node: OutlineElement) => {
  const kind = role(node) ?? '';
  return node.tag === 'table' ? !['presentation', 'none'].includes(kind) : ['table', 'grid', 'treegrid'].includes(kind);
};
// Row discovery also stops at native layout tables.
const table = (node: OutlineElement) => node.tag === 'table' || isBrowserTable(node);

export const declaredCellName = (node: OutlineElement): string => {
  if (role(node) === 'presentation' || role(node) === 'none') return '';
  const name = node.attrs['data-recued-labelledby-name'] ?? node.attrs['aria-label'];
  return typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
};

export const displayedTableCells = (row: OutlineElement, cells: OutlineElement[], allowPhysicalOrder = false):
  OutlineElement[] | undefined => {
  const order = displayedChildrenOf(row);
  const columns = order?.axis === 'columns'
    || allowPhysicalOrder && order?.axis === undefined && order?.direction === 'left-to-right';
  if (!order || !columns || order.children.length !== cells.length
    || row.attrs['aria-colindex'] !== undefined || row.attrs['aria-rowindex'] !== undefined
    || order.children.some(({ child }) => !cells.includes(child)
      || child.attrs['aria-colindex'] !== undefined || child.attrs['aria-rowindex'] !== undefined)) return undefined;
  return order.children.map(({ child }) => child);
};

const span = (cell: OutlineElement, name: 'colspan' | 'rowspan', max: number) => {
  const raw = cell.attrs[name] ?? cell.attrs['aria-' + name];
  if (name === 'rowspan' && typeof raw === 'string' && /^\s*\+?0+\s*$/.test(raw)) return Infinity;
  const value = Number(raw ?? 1);
  return Number.isInteger(value) && value >= 1 ? Math.min(max, value) : 1;
};

const text = (node: OutlineElement): string => {
  const pending = [...node.children].reverse(), parts: string[] = [];
  while (pending.length) {
    const child = pending.pop()!;
    if (child.kind === 'text') parts.push(child.text);
    else if (child.tag === 'br' || child.tag === 'hr' || isBrowserTable(child)) parts.push(' ');
    else if (!child.structuralOnly && !['iframe', 'frame', 'input', 'select', 'textarea'].includes(child.tag)) {
      const imageName = child.tag === 'svg' ? child.attrs['data-recued-svg-label'] : child.tag === 'img' ? child.attrs.alt : undefined;
      if (typeof imageName === 'string' && imageName) parts.push(' ' + imageName + ' ');
      else pending.push(...[...child.children].reverse());
    }
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
};

/** Only claim a column for a simple, rectangular native table. In particular,
 * an omitted cell or a span in an earlier row can shift every later field.
 * Keep headers separate from accessible labels and action selectors. */
export const fieldColumns = (table: OutlineElement, allowed: ReadonlySet<OutlineElement>) => {
  if (table.tag !== 'table' || !isBrowserTable(table) || table.attrs['data-recued-table-layout'] !== '1') return;
  const elements = (node: OutlineElement) => node.children.filter((c): c is OutlineElement => c.kind === 'element');
  const plain = (node: OutlineElement) => allowed.has(node)
    && !['aria-owns', 'aria-colindex', 'aria-colindextext', 'data-recued-display-order', 'headers']
      .some(key => Object.hasOwn(node.attrs, key))
    && ['colspan', 'rowspan', 'aria-colspan', 'aria-rowspan'].every(key => (node.attrs[key] ?? '1') === '1');
  if (!plain(table)) return;
  const rows: OutlineElement[] = [];
  for (const child of elements(table)) {
    if (child.tag === 'tr') rows.push(child);
    else if (['thead', 'tbody', 'tfoot'].includes(child.tag) && plain(child)) rows.push(...elements(child));
    else if (!['caption', 'colgroup'].includes(child.tag)) return;
  }
  const first = rows[0];
  if (!first || rows.length < 2) return;
  const headers = elements(first);
  if (!headers.length || headers.length > 32 || String(table.attrs['aria-colcount'] ?? headers.length) !== String(headers.length)
    || headers.some(h => h.tag !== 'th' || !plain(h) || (role(h) ?? 'columnheader') !== 'columnheader'
      || (h.attrs.scope ?? 'col') !== 'col')) return;
  const names = headers.map(h => text(h) || declaredCellName(h));
  const columns = new Map<OutlineElement, { index: number; header: string }>();
  for (const row of rows) {
    if (row.tag !== 'tr' || !plain(row)) return;
    if (row === first) continue;
    const cells = elements(row);
    if (cells.length !== headers.length || cells.some(c => c.tag !== 'td' || !plain(c)
      || !['cell', 'gridcell'].includes(role(c) ?? 'cell'))) return;
    cells.forEach((cell, i) => {
      const header = names[i]!;
      if (header && header.length <= 80 && names.indexOf(header) === names.lastIndexOf(header)) {
        columns.set(cell, { index: i + 1, header });
      }
    });
  }
  return columns;
};

/** Bind the native header IDs Bridge resolved to the visible cells of that table. */
export const declaredTableCellHeaders = (
  allowed: ReadonlySet<OutlineElement>, parents: WeakMap<OutlineElement, OutlineElement>,
) => {
  const tableOf = (cell: OutlineElement): OutlineElement | undefined => {
    for (let parent = parents.get(cell); parent !== undefined; parent = parents.get(parent)) {
      if (parent.tag === 'table') return parent;
    }
  };
  const byTable = new WeakMap<OutlineElement, Map<string, string | null>>();
  for (const header of allowed) {
    if (header.tag !== 'th' || typeof header.attrs.id !== 'string') continue;
    const table = tableOf(header);
    if (!table || !isBrowserTable(table)) continue;
    let names = byTable.get(table);
    if (!names) { names = new Map(); byTable.set(table, names); }
    names.set(header.attrs.id, names.has(header.attrs.id) ? null : text(header) || declaredCellName(header));
  }
  const bound = new WeakMap<OutlineElement, string[]>();
  for (const cell of allowed) {
    const refs = cell.attrs.headers;
    if (!['td', 'th'].includes(cell.tag) || typeof refs !== 'string' || !refs.trim()) continue;
    const table = tableOf(cell);
    const names = table ? byTable.get(table) : undefined;
    if (!names) continue;
    const labels = [...new Set(refs.trim().split(/[\t\n\f\r ]+/))].slice(0, 16)
      .flatMap(id => {
        const label = id === cell.attrs.id ? undefined : names.get(id);
        return label ? [label] : [];
      });
    if (labels.length) bound.set(cell, labels);
  }
  return bound;
};

/** Summarize only observed headers. The host marker proves span metadata was
 * preserved; older captures supply header texts without claiming alignment. */
export const browserTableHeaders = (root: OutlineElement, sourceComplete: boolean, forOutline = false): {
  headers?: string[]; columns?: string[]; columns_complete?: boolean; sort?: BridgeTableSort; spansRows?: true; ownsMembers?: true;
} => {
  const nativeTable = root.tag === 'table';
  const rows: Array<{ node: OutlineElement; inHead: boolean; group: OutlineElement }> = [];
  const pending = [{ node: root, inHead: false, group: root }];
  let visited = 0, bounded = true, spansRows = false, ownsMembers = false;
  while (pending.length) {
    const { node, inHead, group } = pending.pop()!;
    if (++visited > 5_000) { bounded = false; break; }
    if (node.structuralOnly || node !== root && table(node)) continue;
    if (node.structuralIncomplete || ['iframe', 'frame', 'input', 'select', 'textarea'].includes(node.tag)) bounded = false;
    const owns = node.attrs['aria-owns'];
    if (!nativeTable && typeof owns === 'string' && owns.trim()
      && (node === root || role(node) === 'row' || role(node) === 'rowgroup')) ownsMembers = true;
    if (!nativeTable && !spansRows && ['columnheader', 'rowheader', 'cell', 'gridcell'].includes(role(node) ?? '')) {
      spansRows = span(node, 'rowspan', 5_000) > 1;
    }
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
    const displayed = header && !nativeTable && root.attrs['aria-rowcount'] === undefined
      ? displayedTableCells(node, cells, spansRows) : undefined;
    const ordered = displayed ?? cells;
    if (!header) body = true;
    if (header && layout.length >= 8) bounded = false;
    const row = new Map<number, string>();
    for (const [column, pending] of carried) {
      row.set(column, pending.value);
      if (--pending.rows === 0) carried.delete(column);
    }
    let column = 0;
    let rowStart = columnNumber(node.attrs['aria-colindex']);
    for (const cell of ordered) {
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
      const value = header ? text(cell) || declaredCellName(cell) : '';
      if (header) { if (headers.length < 8 && value.length <= 80) headers.push(value); else bounded = false; }
      const direction = typeof cell.attrs['aria-sort'] === 'string' ? cell.attrs['aria-sort'].trim().toLowerCase() : undefined;
      if (sortHeaders.length < 2 && (direction === 'ascending' || direction === 'descending' || direction === 'other')
        && (cell.tag === 'th' || role(cell) === 'columnheader' || role(cell) === 'rowheader')) {
        const label = (header ? value : text(cell)) || declaredCellName(cell);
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
  // The DOM capture alone cannot prove the full column alignment when
  // authors declare members outside the captured table.
  const aligned = root.attrs['data-recued-table-layout'] === '1' && !ownsMembers;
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
  const spanNote = forOutline && spansRows;
  const ownershipNote = forOutline && ownsMembers;
  if (!headers.length && !columns.length && !spanNote && !ownershipNote) return sort ? { sort } : {};
  return { ...(headers.length ? { headers } : {}), ...(columns.length ? { columns } : {}),
    columns_complete: aligned && layout.length > 0 && bounded && sourceComplete,
    ...(sort ? { sort } : {}), ...(spanNote ? { spansRows: true as const } : {}),
    ...(ownershipNote ? { ownsMembers: true as const } : {}) };
};
