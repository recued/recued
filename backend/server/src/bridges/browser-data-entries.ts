import type { OutlineElement, OutlineNode } from './page-outline.js';
import type { BrowserReadRange } from './browser-entry-view.js';

export interface BrowserListPosition {
  set_position?: number;
  set_size?: number;
  ordinal?: number;
}

export interface BrowserPageEntry extends BrowserListPosition {
  kind: 'list_item' | 'definition_term'; text: string; section: string; heading: string;
  heading_path: string[]; group: string; list: number; list_name?: string; position: number; depth: number; values?: string[];
}
type DisplayPosition = { direction: 'top-to-bottom' | 'bottom-to-top' | 'left-to-right' | 'right-to-left'; position: number };
export interface BrowserEntrySnapshot {
  rows: BrowserPageEntry[]; complete: boolean;
  /** Internal alignment with the ordinary read. Not a column in retained data. */
  line_numbers?: Array<number | undefined>;
  display_positions?: Record<number, DisplayPosition>;
  value_ranges?: Record<number, BrowserReadRange[]>;
}
const omitted = (node: OutlineElement) => node.structuralOnly || node.attrs.hidden !== undefined
  || node.attrs['aria-hidden'] === 'true' || ['nav', 'header', 'footer', 'aside', 'form', 'script', 'style', 'template', 'input', 'textarea', 'select', 'button'].includes(node.tag)
  || ['navigation', 'menu', 'menubar'].includes(String(node.attrs.role));
const lists = new Set(['ul', 'ol', 'dl']);
type DescriptionMember = { group: string; number: number };
const descriptionMemberOf = (node: OutlineElement): DescriptionMember | undefined => {
  if (node.tag !== 'dt' && node.tag !== 'dd') return undefined;
  const marker = node.attrs['data-recued-description-group'];
  const match = typeof marker === 'string' ? /^(description-\d+):([1-9]\d{0,3})$/.exec(marker) : null;
  return match ? { group: match[1]!, number: Number(match[2]) } : undefined;
};
const roleOf = (node: OutlineElement): string | undefined =>
  typeof node.attrs.role === 'string' ? node.attrs.role.trim().split(/\s+/, 1)[0] : undefined;
export const isBrowserList = (node: OutlineElement) => lists.has(node.tag) || roleOf(node) === 'list';
export const isBrowserListItem = (node: OutlineElement) => node.tag === 'li' || roleOf(node) === 'listitem';
export const browserListName = (node: OutlineElement): string | undefined => {
  if (!isBrowserList(node)) return undefined;
  const raw = node.attrs['data-recued-labelledby-name'] ?? node.attrs['aria-label'];
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  return name && name.length <= 200 ? name : undefined;
};

interface BrowserListOwnership {
  lists: ReadonlyMap<OutlineElement, { partial: boolean }>;
  children: ReadonlyMap<OutlineElement, OutlineNode[]>;
  moved: ReadonlyMap<OutlineElement, OutlineElement>;
}

/** Project only observed members. Keep original HTML ancestry for selectors,
 * controls and all other DOM queries. */
export const browserListOwnership = (nodes: readonly OutlineElement[],
  parents: WeakMap<OutlineElement, OutlineElement>): BrowserListOwnership => {
  type Owner = { node: OutlineElement; count: number; partial: boolean; members: Map<number, OutlineElement> };
  const owners = new Map<string, Owner>();
  const lists = new Map<OutlineElement, Owner>();
  for (const node of nodes) {
    const marker = node.attrs['data-recued-list-owns'];
    if (typeof marker !== 'string') continue;
    const parts = /^(list-\d+):(\d+)(:partial)?$/.exec(marker);
    if (!parts || owners.has(parts[1]!) || !isBrowserList(node)) continue;
    const owner = { node, count: Number(parts[2]), partial: parts[3] !== undefined, members: new Map<number, OutlineElement>() };
    owners.set(parts[1]!, owner);
    lists.set(node, owner);
  }
  const children = new Map<OutlineElement, OutlineNode[]>();
  const moved = new Map<OutlineElement, OutlineElement>();
  if (!owners.size) return { lists, children, moved };
  for (const node of nodes) {
    const marker = node.attrs['data-recued-list-member'];
    const parts = typeof marker === 'string' ? /^(list-\d+):([1-9]\d*)$/.exec(marker) : null;
    if (!parts) continue;
    const owner = owners.get(parts[1]!);
    if (!owner || omitted(node) || !isBrowserListItem(node)) continue;
    const position = Number(parts[2]);
    if (position > owner.count || owner.members.has(position)) owner.partial = true;
    else owner.members.set(position, node);
  }
  const affected = new Set<OutlineElement>();
  for (const owner of owners.values()) {
    if (owner.members.size !== owner.count) owner.partial = true;
    for (const [position, member] of owner.members) {
      let ancestor: OutlineElement | undefined = owner.node;
      while (ancestor !== undefined && ancestor !== member) ancestor = moved.get(ancestor) ?? parents.get(ancestor);
      if (ancestor === member) {
        owner.members.delete(position);
        owner.partial = true;
        continue;
      }
      moved.set(member, owner.node);
      const previous = parents.get(member);
      if (previous) affected.add(previous);
      affected.add(owner.node);
    }
  }
  for (const node of affected) {
    const members = [...(lists.get(node)?.members ?? [])].sort(([a], [b]) => a - b).map(([, member]) => member);
    children.set(node, node.children.filter(child => child.kind !== 'element' || !moved.has(child)).concat(members));
  }
  return { lists, children, moved };
};

export const LIST_POSITION_NOTE = 'For full-list positions use set_position, or ordinal for native list numbers. set_size is the declared total (-1 means unknown).';

const integer = (value: unknown): number | undefined => {
  if (typeof value !== 'string' || !/^[+-]?\d+$/.test(value.trim())) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : undefined;
};

export const listPositionsOf = (node: OutlineElement): BrowserListPosition => {
  if (!isBrowserListItem(node)) return {};
  const position = integer(node.attrs['aria-posinset']);
  const size = integer(node.attrs['aria-setsize']);
  const ordinal = integer(node.attrs['data-recued-list-ordinal']);
  const fields: BrowserListPosition = {};
  if (size === -1 || size !== undefined && size > 0) fields.set_size = size;
  if (position !== undefined && position > 0
    && (fields.set_size === undefined || fields.set_size === -1 || position <= fields.set_size)) fields.set_position = position;
  if (ordinal !== undefined) fields.ordinal = ordinal;
  return fields;
};

export const isAriaHeading = (node: OutlineElement): boolean =>
  typeof node.attrs.role === 'string' && /^\s*heading(?:\s|$)/.test(node.attrs.role);

export const headingLevelOf = (node: OutlineElement): number | undefined => {
  const native = /^h([1-6])$/.exec(node.tag);
  if (isAriaHeading(node)) {
    const raw = node.attrs['aria-level'];
    if (typeof raw === 'string' && /^\+?[0-9]+$/.test(raw.trim())) {
      const level = Number(raw);
      if (Number.isSafeInteger(level) && level > 0) return level;
    }
  }
  return native ? Number(native[1]) : undefined;
};

export const declaredHeadingName = (node: OutlineElement): string | undefined => {
  if (!isAriaHeading(node)) return undefined;
  const given = node.attrs['data-recued-labelledby-name'] ?? node.attrs['aria-label'];
  return typeof given === 'string' ? given.replace(/\s+/g, ' ').trim() || undefined : undefined;
};

export const renderedTextOf = (element: OutlineElement): string | undefined => {
  const rendered = element.attrs['data-recued-rendered-text'];
  return typeof rendered === 'string' ? rendered : undefined;
};

/** The complete sequence of observed, ranked children for one layout. */
export const displayedChildrenOf = (element: OutlineElement) => {
  const specification = element.attrs['data-recued-display-order'];
  if (typeof specification !== 'string') return undefined;
  const match = /^(?:(rows|columns):)?(top-to-bottom|bottom-to-top|left-to-right|right-to-left):(\d{1,2})$/.exec(specification);
  if (!match) return undefined;
  const children = element.children.flatMap(child => {
    if (child.kind !== 'element') return [];
    const raw = child.attrs['data-recued-display-position'];
    if (typeof raw !== 'string') return [];
    const rank = /^position-(\d{1,2})$/.exec(raw);
    return rank ? [{ child, position: Number(rank[1]) }] : [];
  }).sort((first, second) => first.position - second.position);
  if (children.length < 2 || children.length !== Number(match[3])
    || children.some(({ position }, i) => position !== i + 1)) return undefined;
  const axis = match[1] as 'rows' | 'columns' | undefined;
  const direction = match[2] as DisplayPosition['direction'];
  return { direction, axis, children };
};

/** Preserve observed semantic entries, without interpreting their domain or
 * inferring rows from visual line wrapping. Nested lists have their own rows. */
export const browserDataEntries = (root: OutlineElement, lineOf?: (node: OutlineElement) => number | undefined,
  ownership?: BrowserListOwnership, rangeOf?: (node: OutlineElement) => BrowserReadRange | undefined): BrowserEntrySnapshot => {
  const result: BrowserEntrySnapshot = { rows: [], complete: true };
  if (lineOf) result.line_numbers = [];
  let nodes = 0, chars = 0, nextList = 0;
  const childrenOf = (node: OutlineElement) => ownership?.children.get(node) ?? node.children;
  const declaredPositions = new Map<number, number>();
  const descriptionTerms = new Map<number, DescriptionMember>();
  type DescriptionValue = { text: string; range?: BrowserReadRange };
  const descriptionValues = new Map<string, Map<number, DescriptionValue>>();
  type Heading = { level: number; name: string };
  let headings: Heading[] = [];
  const text = (node: OutlineElement): string => {
    const rendered = renderedTextOf(node);
    const pieces: string[] = rendered === undefined ? [] : [rendered];
    const pending: OutlineNode[] = rendered === undefined ? [...childrenOf(node)].reverse() : [];
    while (pending.length) {
      if (++nodes > 100_000) { result.complete = false; break; }
      const child = pending.pop()!;
      if (child.kind === 'text') pieces.push(child.text);
      else if (!omitted(child) && !isBrowserList(child)) {
        const block = ['br', 'p', 'div', 'section', 'table', 'blockquote'].includes(child.tag) || headingLevelOf(child) !== undefined;
        if (block) { pieces.push(' '); pending.push({ kind: 'text', text: ' ' }); }
        const displayed = renderedTextOf(child);
        if (displayed === undefined) pending.push(...[...childrenOf(child)].reverse());
        else pieces.push(displayed);
      }
    }
    const full = pieces.join('').replace(/\s+/g, ' ').trim();
    if (full.length > 2_000) result.complete = false;
    return full.slice(0, 2_000);
  };
  type Frame = { node: OutlineElement; list: number; listName?: string; depth: number; position: number;
    display?: DisplayPosition } | { restore: Heading[] };
  const pending: Frame[] = [{ node: root, list: 0, depth: 0, position: 0 }];
  while (pending.length) {
    if (++nodes > 100_000 || result.rows.length >= 5_000 || chars > 500_000) { result.complete = false; break; }
    const frame = pending.pop()!;
    if ('restore' in frame) { headings = frame.restore; continue; }
    const { node, list, listName, depth } = frame;
    if (omitted(node)) continue;
    if (['article', 'section', 'li', 'dt', 'dd'].includes(node.tag) || ['listitem', 'term'].includes(String(node.attrs.role)))
      pending.push({ restore: [...headings] });
    const level = headingLevelOf(node);
    if (level !== undefined) {
      while ((headings.at(-1)?.level ?? 0) >= level) headings.pop();
      headings.push({ level, name: declaredHeadingName(node) ?? text(node) });
    }
    const definition = node.tag === 'dt' || node.attrs.role === 'term';
    const member = descriptionMemberOf(node);
    if (member && node.tag === 'dd') {
      let values = descriptionValues.get(member.group);
      if (!values) descriptionValues.set(member.group, values = new Map());
      const content = text(node);
      values.set(member.number, { text: content, range: rangeOf?.(node) });
      chars += content.length;
    }
    if (isBrowserListItem(node) || definition) {
      const declared = declaredPositions.get(list);
      const position = declared === undefined ? frame.position : declared + 1;
      if (declared !== undefined) declaredPositions.set(list, position);
      const content = text(node);
      if (content) {
        const path = headings.map(heading => heading.name).filter(Boolean);
        const section = headings.find(heading => heading.level === 2)?.name
          || headings.find(heading => heading.level === 1)?.name || '';
        const heading = path.at(-1) ?? '';
        const listPositions = definition ? {} : listPositionsOf(node);
        if (member && node.tag === 'dt') descriptionTerms.set(result.rows.length, member);
        result.rows.push({ kind: definition ? 'definition_term' : 'list_item', text: content,
          section, heading, heading_path: path, group: JSON.stringify(path), list, position, depth,
          ...(listName !== undefined && { list_name: listName }), ...listPositions });
        result.line_numbers?.push(lineOf?.(node));
        if (frame.display) (result.display_positions ??= {})[result.rows.length - 1] = frame.display;
        chars += content.length + 2 * path.join('').length + section.length + heading.length + (listName?.length ?? 0) + 200;
        if (Object.keys(listPositions).length) chars += JSON.stringify(listPositions).length;
      }
    }
    const isList = isBrowserList(node), next = isList ? ++nextList : list;
    const declared = ownership?.lists.get(node);
    if (declared || node.tag === 'dl') declaredPositions.set(next, 0);
    if (declared?.partial) result.complete = false;
    const nextName = isList ? browserListName(node) : listName;
    const displayed = lineOf && isList && !declared && !ownership?.children.has(node) ? displayedChildrenOf(node) : undefined;
    const positions = displayed && new Map(displayed.children.map(({ child, position }) => [child,
      { direction: displayed.direction, position }]));
    let ordinal = 0;
    const children = childrenOf(node).filter((child): child is OutlineElement => child.kind === 'element')
      .map(child => ({ node: child, list: next, listName: nextName, depth: isList ? depth + 1 : depth,
        display: positions?.get(child),
        position: isBrowserListItem(child) || child.tag === 'dt' || child.attrs.role === 'term' ? ++ordinal : 0 }));
    pending.push(...children.reverse());
  }
  for (const [row, member] of descriptionTerms) {
    const values = descriptionValues.get(member.group);
    const ordered = values?.size === member.number
      ? Array.from({ length: member.number }, (_, index) => values.get(index + 1)) : [];
    if (ordered.length !== member.number || !ordered.every(value => value !== undefined)) {
      result.complete = false;
      continue;
    }
    const strings = ordered.map(value => value.text);
    chars += JSON.stringify(strings).length;
    if (chars > 500_000) { result.complete = false; break; }
    result.rows[row]!.values = strings;
    const ranges = ordered.map(value => value.range);
    if (ranges.every(range => range !== undefined)) (result.value_ranges ??= {})[row] = ranges;
  }
  return result;
};
