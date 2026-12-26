/** D-335 slice H — one table on a page as rows of text: `core.dom.table`, for an
 *  AI that needs a page's figures without reading the HTML around them.
 *
 *  The rules are `inspectPage`'s: only what a person can see is read (a hidden
 *  or `aria-hidden` element is where injected text hides), and a password,
 *  hidden, sign-in code or card field's value is left out. ⛔ The older
 *  `extract_table` broke both, and had no bound. */

import {
  BRIDGE_INSPECT_MAX_CHARS,
  BRIDGE_INSPECT_MAX_VALUE_CHARS,
  BRIDGE_TABLE_BUSY_DETAIL,
  BRIDGE_TABLE_MAX_ROWS,
  BRIDGE_TABLE_NOT_FOUND_MESSAGE,
  type BRIDGE_TABLE_CELL_LINK_LIMITS,
  type BRIDGE_TABLE_CELL_URL_LIMITS,
  type BRIDGE_TABLE_NAVIGATION_LIMITS,
  isBridgeTableCellHeaders,
  isBridgeTableCellLinks,
  isBridgeTableCellUrls,
  isBridgeTableCellUrlColumn,
  isBridgeTableNavigationLinks,
  isBridgeTablePositions,
  isBridgeTableSort,
  isPatternWithinGrantedOrigins,
  type BridgeErrorCode,
  type BridgeTableCellHeaders,
  type BridgeTableCellLink,
  type BridgeTableCellUrl,
  type BridgeTableNavigationLink,
  type BridgeTablePositions,
  type BridgeTableSort,
} from '@recued/contracts';

import type { ActionExecutorOutcome } from '../queue/dispatcher.js';
import { formatPageHandle, PAGE_CHANGED, type PageInspectScope, type PageInteractionWorld } from './page-inspect.js';

export interface PageTableLimits {
  max_rows: number;
  /** All of the answer's text: column names and cells. */
  max_chars: number;
  max_value_chars: number;
  navigation?: typeof BRIDGE_TABLE_NAVIGATION_LIMITS;
  cellLinks?: typeof BRIDGE_TABLE_CELL_LINK_LIMITS;
  cellLinkUrls?: typeof BRIDGE_TABLE_CELL_URL_LIMITS;
  /** 2026-12-21 — answer `from` and `next_from` (the command expects them). */
  rowWindow?: true;
}

export const PAGE_TABLE_LIMITS: PageTableLimits = {
  max_rows: BRIDGE_TABLE_MAX_ROWS,
  max_chars: BRIDGE_INSPECT_MAX_CHARS,
  max_value_chars: BRIDGE_INSPECT_MAX_VALUE_CHARS,
};

export interface PageTableWalk {
  scroll_scope: PageInspectScope;
  enclosing: number;
  advance?: { table_id: number; scroll_id: number; position: number };
}

interface PageTableWindow {
  table_id: number;
  scroll_id: number;
  first: number;
  total: number;
  position: number;
  limit: number;
}

type TableDirection = 'top-to-bottom' | 'bottom-to-top' | 'left-to-right' | 'right-to-left';
type TableDisplayOrder = { columns: TableDirection; rows: TableDirection };
type GridCellPositions = 'aria' | 'scroll_offsets' | 'text';
type GridScrollDirection = 'left' | 'right' | 'up' | 'down';
const tableDirections = new Set<unknown>(['top-to-bottom', 'bottom-to-top', 'left-to-right', 'right-to-left']);
const isTableDisplayOrder = (value: unknown): value is TableDisplayOrder => {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2) return false;
  const order = value as Partial<TableDisplayOrder>;
  return tableDirections.has(order.columns) && tableDirections.has(order.rows);
};

export type PageTableAnswer =
  | { outputs: { url: string; title: string; columns: string[]; rows: string[][]; truncated: boolean;
      sort?: BridgeTableSort; table_window?: PageTableWindow; display_order?: TableDisplayOrder; positions?: BridgeTablePositions;
      cell_headers?: BridgeTableCellHeaders[]; grid_cells?: GridCellPositions; grid_scroll?: GridScrollDirection[];
      navigation_links?: BridgeTableNavigationLink[]; cell_links?: BridgeTableCellLink[]; cell_link_urls?: BridgeTableCellUrl[];
      cell_link_url_column?: number; from?: number; next_from?: number } }
  | { missing: true }
  | { invalid: true }
  | { stale: true }
  | { address_changed: true }
  | { busy: string }
  | { blocked: true };

/** The table `scope` names, as columns and rows of the text each cell shows.
 *  - The table: the element a ref or selector names when it is one (`<table>`,
 *    or role `table`, `grid` or `treegrid`), else the first shown table inside
 *    it, else the table it is in; with neither, the page's first shown table.
 *  - Columns: the text of the header rows (`<thead>`, or leading rows of header
 *    cells), joined with " / " where there are several; `column N` without.
 *    ARIA column indices align cells with the same observed column across rows.
 *    An entirely absent column leaves the result partial.
 *  - A cell spanning columns or rows fills each place it covers, so every row
 *    reads on its own; a hidden row is left out, and so is an empty one.
 *  - An embedded data table has its own scope. Layout tables contribute text
 *    to their enclosing cell.
 *  - A field in a cell shows its value: a checkbox or radio button `true` or
 *    `false`, a list its chosen options.
 *  - Struck text in body cells is marked with `~~`; column keys stay literal.
 *  - At most `max_rows` rows and `max_chars` characters, `truncated` when cut;
 *    one cell at most `max_value_chars`, then an ellipsis.
 *  - 2026-12-21 — `scope.table_from` skips that many body rows first (rows with
 *    text, as counted below); they still pass through the layout, so a cell
 *    spanning down from one of them fills the rows it reaches. With
 *    `limits.rowWindow` the answer says `from` and, when rows were left
 *    unanswered, `next_from`: the body rows before the first of them.
 *  Injected, so self-contained. */
export const readPageTable = (scope: PageInspectScope, limits: PageTableLimits, expectedUrl?: string,
  walk?: PageTableWalk, captureGridCells = false): PageTableAnswer => {
  // Chrome passes arguments as JSON, so an absent one can arrive as null.
  if (document.documentElement.hasAttribute('data-recued-owner-surface')) return { blocked: true };
  if (expectedUrl != null && location.href !== expectedUrl) return { address_changed: true };

  const TABLES = 'table, [role="table"], [role="grid"], [role="treegrid"]';
  const roleOf = (element: Element) => (element.getAttribute('role') ?? '').trim().split(/\s+/)[0]!;
  const isTable = (element: Element, role = roleOf(element)) => (element.localName === 'table'
    ? !['presentation', 'none'].includes(role)
    : ['table', 'grid', 'treegrid'].includes(role));
  // Keep structure discovery and cell text in the same rendered tree.
  const shadowRoots = new WeakMap<Element, ShadowRoot | null>();
  const shadowOf = (element: Element): ShadowRoot | null => {
    const cached = shadowRoots.get(element);
    if (cached !== undefined) return cached;
    let root = element.shadowRoot;
    if (!root) {
      try {
        const api = (globalThis as typeof globalThis & {
          chrome?: { dom?: { openOrClosedShadowRoot?: (host: Element) => ShadowRoot | null | undefined } };
        }).chrome?.dom;
        root = api?.openOrClosedShadowRoot?.(element) ?? null;
      } catch {
        root = null;
      }
    }
    shadowRoots.set(element, root);
    return root;
  };
  const assignedTo = (element: Element): Node[] | undefined => element.localName === 'slot'
    ? (element as HTMLSlotElement).assignedNodes?.() : undefined;
  const childrenOf = (element: Element): Iterable<Node> => {
    const assigned = assignedTo(element);
    return assigned?.length ? assigned : (shadowOf(element) ?? element).childNodes;
  };
  const closedSlots = new WeakMap<ShadowRoot, Map<Node, Element>>();
  const parent = (node: Element): Element | null => {
    if (node.assignedSlot) return node.assignedSlot;
    const lightParent = node.parentElement;
    if (!lightParent) return (node.getRootNode() as ShadowRoot).host ?? null;
    if (assignedTo(lightParent)?.length) return null; // Inactive slot fallback.
    const root = shadowOf(lightParent);
    if (!root) return lightParent;
    if (root.mode !== 'closed') return null; // Unassigned light content.

    // assignedSlot does not expose slots in a closed root. Recover their
    // ownership from the same root Bridge uses to read the rendered children.
    let slots = closedSlots.get(root);
    if (!slots) {
      slots = new Map();
      for (const slot of root.querySelectorAll('slot')) {
        for (const child of assignedTo(slot) ?? []) slots.set(child, slot);
      }
      closedSlots.set(root, slots);
    }
    return slots.get(node) ?? null;
  };
  const closestRendered = (start: Element | null, matches: (element: Element) => boolean, stop?: Element) => {
    for (let at = start; at && at !== stop; at = parent(at)) {
      if (matches(at)) return at;
    }
    return null;
  };
  const shown = (element: Element) => {
    let checkOpacity = !element.checkVisibility({ checkOpacity: true });
    let inDocument = false;
    const root = element.ownerDocument?.documentElement ?? document.documentElement;
    // ARIA exclusion is inherited, including through component hosts and slots.
    for (let at: Element | null = element; at; at = parent(at)) {
      if (at.getAttribute('aria-hidden') === 'true') return false;
      if (at === root) inDocument = true;
      if (checkOpacity) {
        const { display, opacity, contentVisibility } = getComputedStyle(at);
        if (display === 'none' || contentVisibility === 'hidden' || display !== 'contents' && opacity === '0') return false;
        if (at.matches(':modal, :popover-open, :fullscreen')) checkOpacity = false;
      }
    }
    return element.checkVisibility({ checkVisibilityCSS: true })
      || inDocument && getComputedStyle(element).display === 'contents';
  };
  function* renderedMatches(within: Document | Element, matches: (element: Element) => boolean,
    descend: (element: Element) => boolean = () => true,
    childrenAt: (element: Element) => Iterable<Node> = childrenOf): Generator<Element, void> {
    // Stop as soon as the caller has the table or rows it needs. Deep markup
    // does not use the JS call stack.
    const children = within === document ? document.childNodes : childrenAt(within as Element);
    const stack = [children[Symbol.iterator]()];
    while (stack.length) {
      const next = stack[stack.length - 1]!.next();
      if (next.done) {
        stack.pop();
        continue;
      }
      if (next.value.nodeType !== Node.ELEMENT_NODE) continue;
      const element = next.value as Element;
      if (matches(element)) yield element;
      if (descend(element)) stack.push(childrenAt(element)[Symbol.iterator]());
    }
  }
  const isShownTable = (element: Element) => isTable(element) && shown(element);
  const isRow = (element: Element) => roleOf(element) === 'row';
  const outsideNestedTable = (element: Element) => element.localName !== 'table' && !isTable(element);
  const declaresBusy = (element: Element) => element.getAttribute('aria-busy')?.trim().toLowerCase() === 'true';

  let named: Element | null = null;
  if (scope.ref != null) {
    const world = globalThis as typeof globalThis & PageInteractionWorld & { recuedPageRefs?: { byRef: Map<string, Element> } };
    const table = world.recuedTableRefs?.byRef.get(scope.ref);
    if (table && (!table.current() || !isTable(table.element) || !table.frames.every(shown))) return { stale: true };
    named = table?.element ?? world.recuedPageRefs?.byRef.get(scope.ref) ?? null;
    if (!named?.isConnected) return { stale: true };
  } else if (scope.selector != null) {
    try {
      named = document.querySelector(scope.selector);
    } catch {
      return { invalid: true };
    }
    if (!named) return { missing: true };
  }
  const table = named && isTable(named) ? named
    : renderedMatches(named ?? document, isShownTable).next().value
      ?? closestRendered(named && parent(named), isTable);
  if (!table || !shown(table)) {
    const region = named ?? document.body;
    if (region && shown(region) && closestRendered(region, declaresBusy)) return { busy: location.href };
    return { missing: true };
  }
  // A page can leave prior rows visible while the containing region updates.
  // Detect this in the same document call that would otherwise capture those rows.
  if (closestRendered(table, declaresBusy)) return { busy: location.href };

  const SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'frame', 'object', 'embed', 'svg']);
  const PROTECTED = /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i;
  const isProtected = (element: Element) => {
    const type = element.localName === 'input' ? (element as HTMLInputElement).type : '';
    return type === 'password' || type === 'hidden' || PROTECTED.test(element.getAttribute('autocomplete') ?? '');
  };
  const fieldText = (element: Element): string => {
    if (isProtected(element)) return '';
    if (element.localName === 'select') {
      return [...(element as HTMLSelectElement).selectedOptions].map(option => (option.label || option.text).trim()).join(', ');
    }
    const field = element as HTMLInputElement;
    if (element.localName === 'input' && (field.type === 'checkbox' || field.type === 'radio')) return String(field.checked);
    if (element.localName === 'input' && ['button', 'submit', 'reset', 'image', 'file'].includes(field.type)) {
      return field.type === 'file' ? '' : field.value;
    }
    return field.value ?? '';
  };

  // Chrome serializes this reader without its module scope. Keep the CSSOM string decoder local.
  const generatedText = (element: Element, pseudo: '::before' | '::after'): string => {
    const view = element.ownerDocument?.defaultView;
    const style = view?.getComputedStyle(element, pseudo) ?? getComputedStyle(element, pseudo);
    const content = style.content;
    if (!content?.startsWith('"') || style.display === 'none' || style.visibility !== 'visible'
      || style.opacity === '0' || style.contentVisibility === 'hidden' || style.fontSize === '0px') return '';
    if (!element.checkVisibility({ checkOpacity: true })
      && (view?.getComputedStyle(element) ?? getComputedStyle(element)).display !== 'contents') return '';

    // CSSOM serializes visible strings before any accessibility alternative after "/".
    let text = '';
    let end = 0;
    for (const match of content.matchAll(/ *"((?:[^"\\]|\\.)*)"/gy)) {
      text += match[1]!.replace(/\\(?:([\da-f]{1,6}) ?|(.))/gi,
        (_, hex: string | undefined, escaped: string) => hex === undefined ? escaped : String.fromCodePoint(parseInt(hex, 16)));
      end = match.index + match[0].length;
    }
    if (end !== content.length && !content.startsWith(' / ', end)) return '';
    return text && !style.display.startsWith('inline') && style.display !== 'contents' ? ' ' + text + ' ' : text;
  };

  const cut = (text: string) => text.length > limits.max_value_chars ? `${text.slice(0, limits.max_value_chars)}…` : text;
  const nameText = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
  const labelExcluded = new Set([...SKIPPED, 'input', 'select', 'textarea', 'option']);
  const labelText = (sources: Element[], limit: number, allowHidden = false, incomplete = false): string => {
    let text = '', visited = 0;
    const append = (part: string) => {
      const room = limit + 1 - text.length;
      if (room > 0) text += part.slice(0, room * 4).replace(/\s+/g, ' ').slice(0, room);
    };
    const read = (node: Node, hidden: boolean): void => {
      if (++visited > 256 || text.length > limit) return;
      if (node.nodeType === Node.TEXT_NODE) { append(node.nodeValue ?? ''); return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const part = node as HTMLElement;
      if (labelExcluded.has(part.localName) || part.isContentEditable || isProtected(part)
        || part.hasAttribute('data-recued-owner-surface') || !hidden && !shown(part)) return;
      const name = nameText(part.getAttribute('aria-label') ?? (part.localName === 'img' ? part.getAttribute('alt') : null));
      if (name) { append(name); return; }
      const block = !['inline', 'contents'].includes(getComputedStyle(part).display);
      if (block) append(' ');
      for (const child of childrenOf(part)) {
        if (visited >= 256 || text.length > limit) break;
        read(child, hidden);
      }
      if (block) append(' ');
    };
    for (const source of sources) {
      if (visited >= 256 || text.length > limit) break;
      if (text) append(' ');
      // A directly referenced label can supply the name of a visible icon.
      read(source, allowHidden && !shown(source));
    }
    const name = nameText(text);
    return name && (name.length > limit || visited >= 256 || incomplete) ? name.slice(0, limit).trimEnd() + '…' : name;
  };
  const referencedName = (element: Element): string => {
    const references = element.getAttribute('aria-labelledby');
    if (!references || references.length > 2_000) return '';
    const root = element.getRootNode() as Document | ShadowRoot;
    const ids = [...new Set(references.trim().split(/\s+/))];
    const sources = ids.slice(0, 16).map(id => root.getElementById(id)).filter(source => source !== null);
    return labelText(sources, Math.min(200, limits.max_value_chars), true, ids.length > 16);
  };
  const elementName = (element: Element, role: string): string => {
    if (role === 'presentation' || role === 'none') return '';
    const svg = element.localName === 'svg' && element.namespaceURI === 'http://www.w3.org/2000/svg';
    return referencedName(element) || nameText(element.getAttribute('aria-label'))
      || (svg ? nameText(element.querySelector(':scope > title')?.textContent) : '');
  };
  type ControlPrint = Record<string, string>;
  const cellLinkLimits = walk ? undefined : limits.cellLinks;
  const cellUrlLimits = walk ? undefined : limits.cellLinkUrls;
  const controls = cellLinkLimits ? (globalThis as typeof globalThis & { recuedPageRefs?: {
    byRef: Map<string, Element>;
    byElement: WeakMap<Element, string>;
    seen?: WeakMap<Element, ControlPrint>;
    print?: (element: Element) => ControlPrint;
  } }).recuedPageRefs : undefined;
  const visibleCellLink = (cell: Element): { link: Element; address: URL } | 'uncertain' | undefined => {
    let link: Element | undefined;
    let visited = 0;
    for (const element of renderedMatches(cell, () => true, outsideNestedTable)) {
      if (++visited > 128) return 'uncertain';
      const role = roleOf(element);
      if (element.localName !== 'a' && role !== 'link') continue;
      if (!shown(element)) continue;
      if (link || element.localName !== 'a' || element.namespaceURI !== 'http://www.w3.org/1999/xhtml'
        || element.getAttribute('download') !== null || (role !== '' && role !== 'link')
        || closestRendered(element, node => node.getAttribute('inert') !== null || node.getAttribute('aria-disabled') === 'true')) return 'uncertain';
      link = element;
    }
    const href = link?.getAttribute('href')?.trim();
    if (!link) return;
    if (!link.isConnected || !href) return 'uncertain';
    let address: URL;
    try {
      address = new URL(href, link.baseURI);
      if ((address.protocol !== 'https:' && address.protocol !== 'http:') || address.username || address.password) return 'uncertain';
    } catch { return 'uncertain'; }
    return { link, address };
  };
  const cellLinkRef = (link: Element): Pick<BridgeTableCellLink, 'label' | 'ref'> | undefined => {
    if (!cellLinkLimits || !controls?.seen || !controls.print) return;
    const ref = controls.byElement.get(link);
    const seen = controls.seen.get(link);
    if (!ref || controls.byRef.get(ref) !== link || !seen) return;
    const live = controls.print(link);
    if (Object.keys(seen).length !== Object.keys(live).length || Object.keys(seen).some(key => seen[key] !== live[key])) return;
    const label = elementName(link, roleOf(link)) || labelText([link], cellLinkLimits.label_chars);
    if (!label || label.length > cellLinkLimits.label_chars || label.endsWith('…')) return;
    return { label, ref };
  };
  const navigationLinksFor = (table: Element, space: number): BridgeTableNavigationLink[] | undefined => {
    if (!limits.navigation || walk || space <= 0) return;
    const bounds = limits.navigation;
    let room = Math.min(space, bounds.json_chars) - ',"navigation_links":[]'.length;
    const current = new URL(table.ownerDocument.URL);
    const links: BridgeTableNavigationLink[] = [];
    const owned = new Set<string>();
    const isLink = (element: Element): element is HTMLAnchorElement => element.localName === 'a'
      && element.namespaceURI === 'http://www.w3.org/1999/xhtml' && element.hasAttribute('href');
    const navigation = (element: Element): boolean => roleOf(element) === 'navigation'
      || element.localName === 'nav' && !roleOf(element);
    const relatedLink = (element: Element): boolean => isLink(element) && /(?:^|\s)(?:next|prev)(?:\s|$)/i.test(element.rel);
    const add = (element: Element) => {
      if (!isLink(element) || !shown(element) || element.hasAttribute('download')
        || closestRendered(element, at => at.hasAttribute('inert') || at.getAttribute('aria-disabled') === 'true')) return;
      const href = element.getAttribute('href')?.trim();
      if (!href || href.startsWith('#') || href.length > bounds.url_chars) return;
      let address: URL;
      try { address = new URL(href, element.baseURI); } catch { return; }
      const url = address.href;
      if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password
        || url.length > bounds.url_chars || owned.has(url)
        || address.origin === current.origin && address.pathname === current.pathname && address.search === current.search) return;
      const label = (elementName(element, roleOf(element)) || labelText([element], bounds.label_chars)).slice(0, bounds.label_chars).trim();
      if (!label) return;
      const link = { label, url };
      const size = JSON.stringify(link).length + 1;
      if (size > room) return;
      room -= size;
      owned.add(url);
      links.push(link);
    };

    // Only adjacent branches in the table's own rendered area qualify.
    // A second displayed table in that area makes the links ambiguous.
    let branch = table;
    for (let depth = 0; depth < 4; depth++) {
      const container = parent(branch);
      if (!container || container.localName === 'html') return;
      let previous: Element | undefined, following: Element | undefined, found = false, visited = 0;
      for (const child of childrenOf(container)) {
        if (++visited > 256) return;
        if (child === branch) { found = true; continue; }
        if (child.nodeType !== Node.ELEMENT_NODE || !shown(child as Element)) continue;
        const sibling = child as Element;
        if (!found) previous = sibling;
        else following ??= sibling;
      }
      if (!found) return;
      const neighbors = [previous, following].filter((element): element is Element => element !== undefined
        && (navigation(element) || relatedLink(element)));
      if (neighbors.length) {
        let inspected = 0;
        for (const node of renderedMatches(container, () => true, element => !isTable(element))) {
          if (++inspected > 256 || node !== table && isShownTable(node)) return;
        }
        for (const neighbor of neighbors) {
          if (relatedLink(neighbor)) add(neighbor);
          else {
            let scanned = 0;
            for (const node of renderedMatches(neighbor, () => true, outsideNestedTable)) {
              if (++scanned > 256 || links.length >= bounds.links) break;
              add(node);
            }
          }
          if (links.length >= bounds.links) break;
        }
        return links.length ? links : undefined;
      }
      if (['body', 'main', 'section', 'article'].includes(container.localName)
        || ['main', 'region'].includes(roleOf(container))) return;
      branch = container;
    }
  };
  const cellText = (cell: Element, valueCell: boolean): string => {
    let text = '';
    let struckText = '';
    let renderedParts = 0;
    const flushStrike = () => {
      text += struckText.replace(/\S(?:[\s\S]*\S)?/u, '~~$&~~');
      struckText = '';
    };
    const append = (part: string, struck = false, label = false) => {
      if (!part) return;
      if (!label && /\S/.test(part)) renderedParts++;
      if (struck) struckText += part;
      else {
        if (struckText) flushStrike();
        text += part;
      }
    };
    // Hidden content adds nothing. Field values and image labels are separate
    // from the surrounding text, and non-inline boxes keep their spacing.
    const read = (node: Node, struck = false): void => {
      if (node.nodeType === Node.TEXT_NODE) return append(node.nodeValue ?? '', struck);
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const element = node as Element;
      const tag = element.localName;
      if (SKIPPED.has(tag) && tag !== 'svg' || !shown(element)) return;
      const role = roleOf(element);
      if (element !== cell && isTable(element, role)) return append(' ');
      if (tag === 'svg') {
        const { width, height } = element.getBoundingClientRect();
        if (width <= 0 || height <= 0) return;
        if (role === 'img' || !role && !element.querySelector('text,a,foreignObject')) {
          const name = elementName(element, role);
          if (name) append(` ${name} `, struck, true);
        }
        return;
      }
      if (tag === 'br') return append(' ');
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return append(` ${fieldText(element)} `);
      if (tag === 'img') return append(` ${element.getAttribute('alt') ?? ''} `, false, true);
      const style = getComputedStyle(element);
      const inline = style.display.startsWith('inline');
      const lineThrough = valueCell && /\bline-through\b/.test(
        style.getPropertyValue?.('-webkit-text-decorations-in-effect') || style.textDecorationLine);
      const before = renderedParts;
      const previousText = text, previousStrike = struckText;
      if (!inline) append(' ');
      append(generatedText(element, '::before'));
      for (const child of childrenOf(element)) read(child, lineThrough);
      append(generatedText(element, '::after'));
      if (!inline) append(' ');
      if (before === renderedParts && (element === cell || tag === 'button' || role === 'button' || role === 'img')) {
        const name = elementName(element, role);
        if (name) {
          text = previousText;
          struckText = previousStrike;
          append(` ${name} `, lineThrough, true);
        }
      }
    };
    read(cell);
    if (struckText) flushStrike();
    // Trim cell-edge whitespace and preserve internal separators in displayed
    // values, including nonbreaking spaces in localized figures.
    return cut(valueCell ? text.replace(/[ \t\n\r\f]+/g, ' ').trim() : nameText(text));
  };

  // The table's own rows and cells, never a nested table's.
  const nativeTable = table.localName === 'table';
  const collapsedTracks: Array<{ start: number; end: number }> = [];
  if (nativeTable) {
    let start = 0;
    for (const group of table.children) {
      if (group.localName !== 'colgroup' || getComputedStyle(group).display !== 'table-column-group') continue;
      const columns = [...group.children].filter(child => child.localName === 'col');
      for (const track of columns.length ? columns : [group]) {
        const style = getComputedStyle(track);
        if (style.display !== (track === group ? 'table-column-group' : 'table-column')) continue;
        const end = start + (track as HTMLTableColElement).span;
        if (style.visibility === 'collapse') collapsedTracks.push({ start, end });
        start = end;
      }
    }
  }
  // A native track index is physical. Authors can separately supply logical
  // indices for virtualized rows. In that case keep their positions partial.
  const logicalIndices = collapsedTracks.length > 0
    && [...table.querySelectorAll('[aria-colindex]')].some(cell => cell.closest(TABLES) === table);
  const collapsedColumn = (index: number) => !logicalIndices
    && collapsedTracks.some(track => index >= track.start && index < track.end);
  const cellRoles = new Set(['cell', 'gridcell', 'columnheader', 'rowheader']);
  const isRowGroup = (element: Element) => roleOf(element) === 'rowgroup';
  const isAriaTable = (element: Element) => element.localName !== 'table' && isTable(element);
  type TableClaims = { members: Set<Element>; incomplete: boolean };
  const claimsByOwner = new WeakMap<Element, TableClaims>();
  const ownersByRoot = new WeakMap<Document | ShadowRoot, Map<string, Element | null> | null>();
  const tokens = (list: string) => list.split(/[\t\n\f\r ]+/).filter(Boolean);
  let ownershipIncomplete = false;
  const ownersIn = (root: Document | ShadowRoot) => {
    const cached = ownersByRoot.get(root);
    if (cached !== undefined) return cached;
    const owners = new Map<string, Element | null>();
    let chars = 0;
    for (const owner of root.querySelectorAll('[aria-owns]')) {
      const claims = owner.getAttribute('aria-owns')!;
      chars += claims.length + 1;
      if (chars > limits.max_chars) {
        ownersByRoot.set(root, null);
        return null;
      }
      for (const id of tokens(claims)) {
        const prior = owners.get(id);
        owners.set(id, prior === undefined || prior === owner ? owner : null);
      }
    }
    ownersByRoot.set(root, owners);
    return owners;
  };
  const ownsRole = (owner: Element, member: Element) =>
    isRow(owner) ? owner.localName !== 'tr' && cellRoles.has(roleOf(member))
      : isRowGroup(owner) ? isRow(member)
        : isAriaTable(owner) && (isRow(member) || isRowGroup(member));
  const inNativeLayout = (member: Element) => {
    // Native table tracks and cells use their physical HTML collections.
    for (let at = parent(member); at; at = parent(at)) {
      if (at.localName === 'table' || at.localName === 'tr') return true;
      if (isAriaTable(at)) break;
    }
    return false;
  };
  const claimsOf = (owner: Element): TableClaims | undefined => {
    const cached = claimsByOwner.get(owner);
    if (cached) return cached;
    const claims = owner.getAttribute('aria-owns');
    if (!claims?.trim() || !shown(owner)) return;
    const result: TableClaims = { members: new Set(), incomplete: false };
    claimsByOwner.set(owner, result);
    const root = owner.getRootNode() as Document | ShadowRoot;
    const owners = ownersIn(root);
    if (!owners) {
      result.incomplete = true;
      return result;
    }
    for (const id of new Set(tokens(claims))) {
      const targets = root.querySelectorAll('#' + CSS.escape(id));
      const target = targets[0];
      if (targets.length !== 1 || !target || target.id !== id || owners.get(id) !== owner
        || target.contains(owner) || closestRendered(owner, at => at === target)) {
        result.incomplete = true;
        continue;
      }
      if (!shown(target)) continue;
      if (!ownsRole(owner, target) || inNativeLayout(target)) {
        result.incomplete = true;
        continue;
      }
      result.members.add(target);
    }
    return result;
  };
  const declaredOwner = (member: Element): Element | null => {
    if (!member.id || !(isRow(member) || isRowGroup(member) || cellRoles.has(roleOf(member)))) return null;
    const owner = ownersIn(member.getRootNode() as Document | ShadowRoot)?.get(member.id);
    return owner && claimsOf(owner)?.members.has(member) ? owner : null;
  };
  const effectiveOwners = new WeakMap<Element, Element | null>();
  const effectiveOwner = (member: Element): Element | null => {
    const cached = effectiveOwners.get(member);
    if (cached !== undefined) return cached;
    const owner = declaredOwner(member);
    let accepted: Element | null = null;
    if (owner) {
      // A detached row or group may itself be owned. Follow that relationship
      // to a visible ARIA table before removing a member from its former parent.
      const seen = new Set([member]);
      for (let at: Element | null = owner; at && !seen.has(at); at = declaredOwner(at) ?? parent(at)) {
        if (!outsideNestedTable(at)) {
          if (isAriaTable(at) && shown(at)) accepted = owner;
          break;
        }
        seen.add(at);
      }
    }
    effectiveOwners.set(member, accepted);
    return accepted;
  };
  const rowGroupOf = (row: Element) => (nativeTable ? row.parentElement
    : effectiveOwner(row) ?? closestRendered(parent(row), isRowGroup, table)) ?? table;
  function* orderedChildren(element: Element, resolve: boolean): Generator<Node> {
    for (const child of childrenOf(element)) {
      if (child.nodeType !== Node.ELEMENT_NODE || !effectiveOwner(child as Element)) yield child;
    }
    const claims = resolve ? claimsOf(element) : undefined;
    if (!claims) return;
    ownershipIncomplete ||= claims.incomplete;
    for (const member of claims.members) {
      if (effectiveOwner(member) === element) yield member;
      else ownershipIncomplete = true;
    }
  }
  const tableCell = (element: Element) => element.localName === 'td' || element.localName === 'th' || cellRoles.has(roleOf(element));
  const busyPart = (element: Element) => declaresBusy(element) && shown(element)
    && (isRow(element) || isRowGroup(element) || tableCell(element)
      || ['thead', 'tbody', 'tfoot', 'tr'].includes(element.localName));
  const tableChildren = nativeTable ? childrenOf
    : (element: Element) => orderedChildren(element, element === table || isRowGroup(element) || isRow(element));
  if (!renderedMatches(table, busyPart, element => outsideNestedTable(element) && !tableCell(element), tableChildren).next().done) {
    return { busy: location.href };
  }
  const rowsOf = (): Iterable<Element> => {
    if (!nativeTable) return renderedMatches(table, isRow, outsideNestedTable,
      element => orderedChildren(element, element === table || isRowGroup(element)));
    if (!/^(?:inline-)?table$/.test(getComputedStyle(table).display)) return [...(table as HTMLTableElement).rows];
    const blocks = [...table.children].filter(child => child.matches('thead, tbody, tfoot, tr'));
    const displays = blocks.map(block => ({ block, display: getComputedStyle(block).display }));
    const head = displays.find(({ display }) => display === 'table-header-group')?.block;
    const foot = displays.find(({ display }) => display === 'table-footer-group')?.block;
    // Author header rows supply column names. Order the data groups by their
    // computed table roles, keeping the rows of each group together for spans.
    const rank = (block: Element) => block.localName === 'thead' ? -2 : block === head ? -1 : block === foot ? 1 : 0;
    return blocks.sort((a, b) => rank(a) - rank(b)).flatMap(block =>
      block.localName === 'tr' ? [block] : [...(block as HTMLTableSectionElement).rows]);
  };
  const cellsOf = (row: Element): Element[] => (row.localName === 'tr'
    ? [...(row as HTMLTableRowElement).cells]
    : [...renderedMatches(row, element => cellRoles.has(roleOf(element)),
      element => !isRow(element) && outsideNestedTable(element),
      nativeTable ? childrenOf : element => orderedChildren(element, element === row))]);
  const isHeaderCell = (cell: Element) => cell.localName === 'th' || roleOf(cell) === 'columnheader';
  const isHeaderRow = (row: Element, cells: Element[]) =>
    cells.length > 0 && (row.parentElement?.localName === 'thead' || cells.every(isHeaderCell));
  const ariaInteger = (raw: string | null): number | undefined => {
    if (raw === null || !/^[+-]?\d+$/.test(raw.trim())) return undefined;
    const value = Number(raw);
    return Number.isSafeInteger(value) ? value : undefined;
  };
  const authorIndex = (raw: string | null): number | undefined => {
    const value = ariaInteger(raw);
    return value !== undefined && value > 0 ? value : undefined;
  };
  const declaredTotal = (name: string): number | undefined => {
    const value = ariaInteger(table.getAttribute(name));
    return value !== undefined && value >= -1 ? value : undefined;
  };
  const declaredRows = declaredTotal('aria-rowcount');
  const declaredColumns = declaredTotal('aria-colcount');
  const gridCellWindow = (): PageTableAnswer | undefined => {
    const style = getComputedStyle(table);
    const box = table.getBoundingClientRect();
    const left = box.left + table.clientLeft, top = box.top + table.clientTop;
    const right = left + table.clientWidth, bottom = top + table.clientHeight;
    const clipX = table.clientWidth > 0 && style.overflowX !== 'visible';
    const clipY = table.clientHeight > 0 && style.overflowY !== 'visible';
    const transformed = (layout: CSSStyleDeclaration) => layout.transform !== 'none' || layout.scale !== 'none'
      || layout.rotate !== 'none' || layout.translate !== 'none' || layout.perspective !== 'none' || Number(layout.zoom) !== 1;
    const scrollable = (node: Element, style: CSSStyleDeclaration) =>
      node.scrollWidth > node.clientWidth && /^(auto|scroll|overlay)$/.test(style.overflowX)
      || node.scrollHeight > node.clientHeight && /^(auto|scroll|overlay)$/.test(style.overflowY);
    // Measure scroll-content offsets only in a simple, untransformed viewport.
    // These are physical coordinates, even when there are no author indices.
    const measureOffsets = style.writingMode === 'horizontal-tb' && style.direction === 'ltr'
      && scrollable(table, style) && !closestRendered(table, node => transformed(getComputedStyle(node)));
    const anchored = (node: Element) => {
      const layout = getComputedStyle(node);
      return ['fixed', 'sticky'].includes(layout.position) || transformed(layout) || scrollable(node, layout);
    };
    const cells: Array<{ text: string; indices?: string[]; offsets?: string[] }> = [];
    let chars = 0;
    const isCell = (node: Element) => cellRoles.has(roleOf(node));
    for (const cell of renderedMatches(table, isCell, node => outsideNestedTable(node) && !isCell(node))) {
      if (!shown(cell)) continue;
      const rect = cell.getBoundingClientRect();
      if (clipX && (rect.right <= left || rect.left >= right) || clipY && (rect.bottom <= top || rect.top >= bottom)) continue;
      const text = cellText(cell, true);
      const row = authorIndex(cell.getAttribute('aria-rowindex'));
      const column = authorIndex(cell.getAttribute('aria-colindex'));
      const indices = row !== undefined && column !== undefined && (declaredRows === undefined || declaredRows < 0 || row <= declaredRows)
        && (declaredColumns === undefined || declaredColumns < 0 || column <= declaredColumns) ? [String(row), String(column)] : undefined;
      const offsets = measureOffsets && rect.width > 0 && rect.height > 0 && !closestRendered(cell, anchored, table)
        ? [(rect.top - top + table.scrollTop).toFixed(2), (rect.left - left + table.scrollLeft).toFixed(2)] : undefined;
      chars += text.length + 64;
      if (cells.length >= limits.max_rows || chars > limits.max_chars) break;
      cells.push({ text, indices, offsets });
    }
    if (!cells.length) return undefined;
    const unique = (key: 'indices' | 'offsets') => cells.every(cell => cell[key] !== undefined)
      && new Set(cells.map(cell => cell[key]!.join(','))).size === cells.length;
    const basis = unique('indices') ? 'aria' : unique('offsets') ? 'scroll_offsets' : 'text';
    const columns = basis === 'aria' ? ['row', 'column', 'text'] : basis === 'scroll_offsets' ? ['top', 'left', 'text'] : ['text'];
    const rows = cells.map(({ text, indices, offsets }) => [...(basis === 'aria' ? indices! : basis === 'scroll_offsets' ? offsets! : []), text]);
    const title = document.title.length > 200 ? `${document.title.slice(0, 200)}…` : document.title;
    const directions: GridScrollDirection[] = [];
    if (measureOffsets) {
      if (table.scrollLeft > 0.5) directions.push('left');
      if (table.scrollWidth - table.clientWidth - table.scrollLeft > 0.5 && /^(auto|scroll|overlay)$/.test(style.overflowX))
        directions.push('right');
      if (table.scrollTop > 0.5) directions.push('up');
      if (table.scrollHeight - table.clientHeight - table.scrollTop > 0.5 && /^(auto|scroll|overlay)$/.test(style.overflowY))
        directions.push('down');
    }
    return { outputs: { url: location.href, title, columns, rows, truncated: true, grid_cells: basis,
      ...(measureOffsets ? { grid_scroll: directions } : {}) } };
  };
  if (captureGridCells && !walk && ['grid', 'treegrid'].includes(roleOf(table)) && rowsOf()[Symbol.iterator]().next().done) {
    const window = gridCellWindow();
    if (window) return window;
  }
  const span = (cell: Element, name: 'colspan' | 'rowspan', most: number) => {
    const raw = cell.getAttribute(name) ?? cell.getAttribute(`aria-${name}`);
    if (name === 'rowspan' && raw !== null && /^\s*\+?0+\s*$/.test(raw)) return Infinity;
    const value = Number(raw ?? 1);
    return Number.isInteger(value) && value >= 1 ? Math.min(value, most) : 1;
  };

  // A CSS grid or flex layout can move rows and cells independently of the
  // composed DOM. Require distinct row bands and unambiguous column tracks.
  type Bounds = { inlineStart: number; inlineEnd: number; blockStart: number; blockEnd: number };
  const tolerance = 0.5;
  const orderAlong = <T extends { box: Bounds }>(items: T[], axis: 'block' | 'inline'): T[] | undefined => {
    const [start, end] = axis === 'block' ? ['blockStart', 'blockEnd'] as const : ['inlineStart', 'inlineEnd'] as const;
    const sorted = [...items].sort((first, second) => first.box[start] - second.box[start]);
    return sorted.every(({ box }, index) => box.inlineEnd > box.inlineStart && box.blockEnd > box.blockStart
      && (index === 0 || sorted[index - 1]!.box[end] <= box[start] + tolerance)) ? sorted : undefined;
  };
  const displayedLayout = () => {
    // Native layout, authored indices, and continuation use logical positions.
    if (nativeTable || walk || table.hasAttribute('aria-rowcount')) return;
    const { display, writingMode, direction } = getComputedStyle(table);
    const horizontal = writingMode === 'horizontal-tb';
    if (!horizontal && !/^(?:vertical|sideways)-(?:lr|rl)$/.test(writingMode)) return;
    const reverseInline = (direction === 'rtl') !== (writingMode === 'sideways-lr');
    const reverseBlock = !horizontal && writingMode.endsWith('-rl');
    // Project all boxes onto the table's axes. Both increase in reading order,
    // even when Chromium places grid lines from the right or from the bottom.
    const boundsOf = (node: Element): Bounds => {
      const { left, right, top, bottom } = node.getBoundingClientRect();
      const [inlineStart, inlineEnd, blockStart, blockEnd] = horizontal
        ? [left, right, top, bottom] : [top, bottom, left, right];
      return {
        inlineStart: reverseInline ? -inlineEnd : inlineStart,
        inlineEnd: reverseInline ? -inlineStart : inlineEnd,
        blockStart: reverseBlock ? -blockEnd : blockStart,
        blockEnd: reverseBlock ? -blockStart : blockEnd,
      };
    };
    type BoxedCell = { node: Element; box: Bounds; across: number; down: number };
    const source: Array<{ row: Element; box: Bounds; cells: BoxedCell[]; header: boolean; group: Element }> = [];
    let visited = 0, cellCount = 0, moved = false;
    const flexOrGrid = (display: string) => /^(?:inline-)?(?:flex|grid)$/.test(display);
    let flexible = flexOrGrid(display);
    for (const row of rowsOf()) {
      if (++visited > limits.max_rows || row.hasAttribute('aria-rowindex') || row.hasAttribute('aria-colindex')) return;
      if (!shown(row)) continue;
      const cells = cellsOf(row);
      cellCount += cells.length;
      if (cellCount > limits.max_chars || !cells.length
        || cells.some(cell => !shown(cell) || cell.hasAttribute('aria-rowindex') || cell.hasAttribute('aria-colindex'))) return;
      const ordered = orderAlong(cells.map(node => ({
        node, box: boundsOf(node), across: span(node, 'colspan', 100), down: span(node, 'rowspan', limits.max_rows),
      })), 'inline');
      if (!ordered) return;
      const display = getComputedStyle(row).display;
      let box: Bounds;
      if (display === 'contents') {
        // A merged cell proves its own footprint. Only cells within this row
        // can establish the row band when its wrapper has no box.
        const anchors = ordered.filter(cell => cell.down === 1);
        if (!anchors.length) return;
        box = {
          inlineStart: ordered[0]!.box.inlineStart,
          inlineEnd: ordered.at(-1)!.box.inlineEnd,
          blockStart: Math.min(...anchors.map(cell => cell.box.blockStart)),
          blockEnd: Math.max(...anchors.map(cell => cell.box.blockEnd)),
        };
      } else box = boundsOf(row);
      if (ordered.some(({ node }, index) => node !== cells[index])) moved = true;
      if (!flexible) {
        const container = parent(row);
        flexible = flexOrGrid(display) || container !== null && flexOrGrid(getComputedStyle(container).display);
      }
      source.push({ row, box, cells: ordered, header: isHeaderRow(row, cells), group: rowGroupOf(row) });
    }
    if (!flexible || !source.length) return;
    const ordered = orderAlong(source, 'block');
    if (!ordered || !ordered.every(({ header }, index) => header === source[index]!.header)) return;
    const reference = ordered[0]!;
    const tracks = reference.cells.map(cell => cell.box);
    if (reference.cells.some(cell => cell.across !== 1)) return;
    const columnStarts = new Map<Element, number>();
    const groupEnds = new Map<Element, number>();
    for (const [index, row] of ordered.entries()) groupEnds.set(row.group, index);
    const occupiedThrough = Array<number>(tracks.length).fill(-1);
    for (const [index, { cells, box: band, group, header }] of ordered.entries()) {
      const sameTracks = cells.length === tracks.length && cells.every(({ box, across }, index) => across === 1
        && Math.abs(box.inlineStart - tracks[index]!.inlineStart) <= tolerance
        && Math.abs(box.inlineEnd - tracks[index]!.inlineEnd) <= tolerance);
      // A headerless grid can still use identical tracks. To resolve gaps,
      // insets, and spans, use the observed headers as the column reference.
      if (!sameTracks && !reference.header) return;
      let track = 0;
      for (const { node, box, across, down } of cells) {
        if (!sameTracks) {
          while (track < tracks.length && box.inlineStart >= tracks[track]!.inlineEnd - tolerance) track++;
          const first = tracks[track], last = tracks[track + across - 1];
          if (!first || !last || box.inlineStart < first.inlineStart - tolerance || box.inlineEnd > last.inlineEnd + tolerance
            || box.inlineStart >= first.inlineEnd - tolerance || box.inlineEnd <= last.inlineStart + tolerance) return;
          columnStarts.set(node, track + 1);
        }
        // Verify the declared row extent against consecutive displayed bands
        // and keep spans within their group and the header/body boundary.
        const lastIndex = down === Infinity ? groupEnds.get(group)! : index + down - 1;
        const bottom = ordered[lastIndex]?.box;
        if (!bottom || box.blockStart < band.blockStart - tolerance || box.blockEnd > bottom.blockEnd + tolerance) return;
        if (down > 1 && (box.blockStart >= band.blockEnd - tolerance || box.blockEnd <= bottom.blockStart + tolerance)) return;
        for (let next = index + 1; next <= lastIndex; next++) {
          const covered = ordered[next]!;
          if (covered.group !== group || covered.header !== header) return;
        }
        for (let column = track; column < track + across; column++) {
          if (occupiedThrough[column]! >= index) return;
          occupiedThrough[column] = lastIndex;
        }
        track += across;
      }
    }
    const displayOrder: TableDisplayOrder | undefined = horizontal && !reverseInline ? undefined : {
      columns: horizontal ? 'right-to-left' : reverseInline ? 'bottom-to-top' : 'top-to-bottom',
      rows: horizontal ? 'top-to-bottom' : reverseBlock ? 'right-to-left' : 'left-to-right',
    };
    if (!displayOrder && !moved && !columnStarts.size && ordered.every((entry, index) => entry === source[index])) return;
    return {
      rows: ordered.map(({ row }) => row),
      cells: new Map(ordered.map(({ row, cells }) => [row, cells.map(({ node }) => node)])),
      columnStarts,
      displayOrder,
    };
  };

  // Zero spans last through the row group. A new group starts with empty slots.
  const carried = new Map<number, { text: string; rows: number; headers?: string[] }>();
  let group: Element | undefined;
  let truncated = logicalIndices;
  let indexedColumns = false, relativeColumns = false;
  const sortHeaders: BridgeTableSort[] = [];
  const indexText = (element: Element, axis: 'row' | 'col'): string | undefined => {
    const label = element.getAttribute(`aria-${axis}indextext`)?.trim();
    if (!label || !shown(element) || closestRendered(element, node =>
      node.getAttribute('data-recued-owner-surface') !== null || node.getAttribute('inert') !== null)) return undefined;
    if (label.length <= Math.min(120, limits.max_value_chars)) return label;
    truncated = true;
    return undefined;
  };
  const displayedGrid = displayedLayout();
  const headerLabels = new WeakMap<Element, string>();
  const explicitHeaders = (cell: Element): string[] | undefined => {
    const raw = !walk && nativeTable ? cell.getAttribute('headers') : null;
    if (!raw) return undefined;
    if (raw.length > limits.max_value_chars) { truncated = true; return undefined; }
    const ids = [...new Set(tokens(raw))];
    if (ids.length > 16) truncated = true;
    const root = cell.getRootNode() as Document | ShadowRoot;
    const labels: string[] = [];
    for (const id of ids.slice(0, 16)) {
      const header = root.getElementById?.(id);
      if (!header || header === cell || header.localName !== 'th' || header.closest('table') !== table
        || !shown(header) || header.closest('[data-recued-owner-surface],[inert]')) continue;
      const label = headerLabels.get(header) ?? cellText(header, false);
      headerLabels.set(header, label);
      if (label) labels.push(label);
    }
    return labels.length ? labels : undefined;
  };
  const layout = (row: Element, cells: Element[], visible: boolean, annotate: boolean) => {
    const rowGroup = rowGroupOf(row);
    if (rowGroup !== group) {
      carried.clear();
      group = rowGroup;
    }
    const out = new Map<number, string>();
    let headers: Map<number, string[]> | undefined;
    let columnTexts: Map<number, string> | undefined;
    let actionCells: Map<number, { cell: Element; paired: boolean }> | undefined;
    const recordHeaders = (column: number, labels: string[]) => {
      (headers ??= new Map()).set(column, labels);
    };
    for (const [column, pending] of carried) {
      out.set(column, pending.text);
      if (pending.headers) recordHeaders(column, pending.headers);
      if (--pending.rows === 0) carried.delete(column);
    }
    let column = 0;
    let rowStart = authorIndex(row.getAttribute('aria-colindex'));
    const indexedRow = rowStart !== undefined;
    for (const cell of cells) {
      if (collapsedTracks.length && getComputedStyle(cell).display !== 'table-cell') continue;
      const across = span(cell, 'colspan', 100);
      const cellPosition = authorIndex(cell.getAttribute('aria-colindex'));
      const position = cellPosition ?? rowStart ?? displayedGrid?.columnStarts.get(cell);
      rowStart = undefined;
      if (position !== undefined) {
        const start = position - 1;
        const end = start + across;
        if (start < column || !Number.isSafeInteger(end)) {
          truncated = true;
          continue;
        }
        let free = start;
        while (free < end && !out.has(free)) free++;
        if (free < end) {
          truncated = true;
          continue;
        }
        column = start;
      } else {
        while (out.has(column)) column++;
      }
      if (!Number.isSafeInteger(column + across)) {
        truncated = true;
        break;
      }
      if (visible) {
        if (indexedRow || cellPosition !== undefined) indexedColumns = true;
        else relativeColumns = true;
      }
      const drawn = visible && (!collapsedTracks.length || cell.getBoundingClientRect().width > 0);
      const text = drawn ? cellText(cell, annotate) : '';
      if (!walk && drawn && !collapsedColumn(column) && (indexedRow || cellPosition !== undefined)) {
        const label = indexText(cell, 'col');
        if (label) (columnTexts ??= new Map()).set(column, label);
      }
      const associated = text && annotate ? explicitHeaders(cell) : undefined;
      const direction = cell.getAttribute('aria-sort')?.trim().toLowerCase();
      if (drawn && sortHeaders.length < 2 && (direction === 'ascending' || direction === 'descending' || direction === 'other')
        && (isHeaderCell(cell) || roleOf(cell) === 'rowheader') && shown(cell)) {
        const header = (annotate ? cellText(cell, false) : text) || cut(cell.getAttribute('aria-label')?.trim() ?? '');
        sortHeaders.push({ header, direction });
      }
      const down = span(cell, 'rowspan', limits.max_rows);
      if ((controls || cellUrlLimits) && annotate && drawn && !collapsedColumn(column)) {
        const paired = Boolean(text) && across === 1 && down === 1;
        if (paired || cellUrlLimits) (actionCells ??= new Map()).set(column, { cell, paired });
      }
      for (let i = 0; i < across; i++) {
        const value = collapsedColumn(column) ? '' : text;
        out.set(column, value);
        if (value && associated) recordHeaders(column, associated);
        if (down > 1) carried.set(column, { text: value, rows: down - 1, headers: value && associated ? associated : undefined });
        else carried.delete(column);
        column++;
      }
    }
    return { values: out, headers, columnTexts, actionCells };
  };

  const headerRows: Array<Map<number, string>> = [];
  const headerColumnTexts: Array<Map<number, string> | undefined> = [];
  const headerNodes: Element[] = [];
  let readingHeaders = true;
  let length = 0;
  const body: Array<Map<number, string>> = [];
  const bodyHeaders: Array<Map<number, string[]> | undefined> = [];
  const bodyNodes: Element[] = [];
  const bodyIndices: Array<number | null> = [];
  const bodyRowTexts: Array<string | null> = [];
  const bodyColumnTexts: Array<Map<number, string> | undefined> = [];
  const bodyActionCells: Array<Map<number, { cell: Element; paired: boolean }> | undefined> = [];
  let lastRowIndex = 0, invalidRowIndices = false;
  // A virtual grid's walk reads its windows by scrolling, never by skipping (`executor.ts` refuses both at once).
  const skip = walk ? 0 : scope.table_from ?? 0;
  let skipped = 0, rowCut = false;
  for (const row of displayedGrid?.rows ?? rowsOf()) {
    const visible = shown(row);
    // Invisible native rows that still have a box consume span slots. Their
    // text never enters the read. A display-none row has no layout to count.
    if (!visible && (!nativeTable || !row.checkVisibility())) continue;
    const cells = displayedGrid?.cells.get(row) ?? cellsOf(row);
    if (visible && !isHeaderRow(row, cells)) readingHeaders = false;
    const { values, headers, columnTexts, actionCells } = layout(row, cells, visible, !readingHeaders);
    if (!visible) continue;
    const rowIndex = authorIndex(row.getAttribute('aria-rowindex'));
    if (rowIndex !== undefined) {
      invalidRowIndices ||= rowIndex <= lastRowIndex || declaredRows !== undefined && declaredRows >= 0 && rowIndex > declaredRows;
      lastRowIndex = Math.max(lastRowIndex, rowIndex);
    }
    if (readingHeaders) {
      headerRows.push(values);
      headerColumnTexts.push(columnTexts);
      if (walk) headerNodes.push(row);
      continue;
    }
    let size = 0;
    for (const text of values.values()) size += text.length;
    if (!size) continue;
    if (skipped < skip) {
      skipped += 1;
      continue;
    }
    if (body.length >= limits.max_rows || length + size > limits.max_chars) {
      truncated = true;
      rowCut = true;
      break;
    }
    body.push(values);
    bodyHeaders.push(headers);
    bodyIndices.push(rowIndex ?? null);
    bodyRowTexts.push(!walk && rowIndex !== undefined ? indexText(row, 'row') ?? null : null);
    bodyColumnTexts.push(columnTexts);
    bodyActionCells.push(actionCells);
    if (walk) bodyNodes.push(row);
    length += size;
  }

  // Keep the observed positions. The declared grid can be much wider than the
  // displayed window. A missing cell in a known column becomes a blank.
  const observed = new Set<number>();
  truncated ||= ownershipIncomplete;
  for (const row of [...headerRows, ...body]) for (const column of row.keys()) observed.add(column);
  const positions = [...observed].sort((a, b) => a - b);
  if ((positions.at(-1) ?? -1) + 1 > positions.length || declaredColumns !== undefined && declaredColumns !== positions.length) {
    truncated = true;
  }
  const displayed = positions.filter(position => !collapsedColumn(position));
  // Headers (including joined names and generated ones) share the cells'
  // budget. Keep complete labels as a prefix, then whole rows within those
  // columns, so a cut never shifts a value under another column's name.
  let chars = 0;
  const columns: string[] = [];
  for (const [index, position] of displayed.entries()) {
    const names = [...new Set(headerRows.map(row => row.get(position)).filter(Boolean))];
    const number = collapsedTracks.length && !logicalIndices ? index + 1 : position + 1;
    const label = names.length > 0 ? names.join(' / ') : `column ${number}`;
    if (chars + label.length > limits.max_chars) {
      truncated = true;
      break;
    }
    columns.push(label);
    chars += label.length;
  }
  const keptRows: string[][] = [];
  const keptPositions = displayed.slice(0, columns.length);
  if (columns.length > 0) {
    for (const row of body) {
      const cells = keptPositions.map(position => row.get(position) ?? '');
      const size = cells.reduce((sum, value) => sum + value.length, 0);
      if (chars + size > limits.max_chars) {
        truncated = true;
        break;
      }
      keptRows.push(cells);
      chars += size;
    }
  }
  const cellHeaders: BridgeTableCellHeaders[] = [];
  tableHeaders: for (let row = 0; row < keptRows.length; row++) {
    const named = bodyHeaders[row];
    if (!named) continue;
    for (const [column, position] of keptPositions.entries()) {
      const headers = named.get(position);
      if (!headers) continue;
      const cell = { row: row + 1, column: column + 1, headers };
      const size = JSON.stringify(cell).length + 1;
      if (chars + size > limits.max_chars) { truncated = true; break tableHeaders; }
      cellHeaders.push(cell);
      chars += size;
    }
  }
  const title = document.title.length > 200 ? `${document.title.slice(0, 200)}…` : document.title;
  const sort = sortHeaders.length === 1 ? sortHeaders[0] : undefined;
  // Rows an offset skipped were answered by an earlier read, so they are not missing from this one.
  const returnedRowCount = headerRows.length + skipped + keptRows.length;
  const nextFrom = limits.rowWindow && !walk && keptRows.length > 0 && (rowCut || keptRows.length < body.length)
    ? skip + keptRows.length : undefined;
  const partialRows = invalidRowIndices || lastRowIndex > returnedRowCount
    || declaredRows !== undefined && declaredRows !== returnedRowCount;
  const rowIndices = bodyIndices.slice(0, keptRows.length);
  const positionsInfo: BridgeTablePositions = {
    ...(declaredRows !== undefined ? { total_rows: declaredRows } : {}),
    ...(declaredColumns !== undefined ? { total_columns: declaredColumns } : {}),
    ...(!invalidRowIndices && rowIndices.some(index => index !== null) ? { row_indices: rowIndices } : {}),
    ...(indexedColumns && !relativeColumns && !logicalIndices && !ownershipIncomplete && keptPositions.length
      && (declaredColumns === undefined || declaredColumns === -1 || keptPositions.at(-1)! < declaredColumns)
      ? { column_indices: keptPositions.map(position => position + 1) } : {}),
  };
  const boundedIndexTexts = (labels: Array<string | null>): Array<string | null> | undefined => {
    if (!labels.some(label => label !== null)) return undefined;
    const size = JSON.stringify(labels).length;
    if (chars + size > limits.max_chars) { truncated = true; return undefined; }
    chars += size;
    return labels;
  };
  if (!walk && positionsInfo.row_indices) {
    const labels = boundedIndexTexts(bodyRowTexts.slice(0, keptRows.length));
    if (labels) positionsInfo.row_index_texts = labels;
  }
  if (!walk && positionsInfo.column_indices) {
    const labels = new Map<number, string | null>();
    for (const row of [...headerColumnTexts, ...bodyColumnTexts.slice(0, keptRows.length)]) {
      for (const [position, label] of row ?? []) {
        const prior = labels.get(position);
        labels.set(position, prior === undefined || prior === label ? label : null);
      }
    }
    const aligned = boundedIndexTexts(keptPositions.map(position => labels.get(position) ?? null));
    if (aligned) positionsInfo.column_index_texts = aligned;
  }
  // A continuation validates one window before it can walk to the next.
  const sortSize = sort?.header ? sort.header.length + sort.direction.length : 0;
  const navigationLinks = navigationLinksFor(table, limits.max_chars - chars - sortSize);
  const cellLinks: BridgeTableCellLink[] = [];
  const cellLinkUrls: BridgeTableCellUrl[] = [];
  let linkColumn: number | undefined;
  if (cellLinkLimits && controls || cellUrlLimits) {
    const navigationSize = navigationLinks ? JSON.stringify({ navigation_links: navigationLinks }).length : 0;
    const room = limits.max_chars - chars - sortSize - navigationSize;
    let remaining = Math.min(room, cellLinkLimits?.json_chars ?? 0)
      - ',"cell_links":[]'.length;
    const used = new Set<string>();
    const addresses: BridgeTableCellUrl[] = [];
    const current = cellUrlLimits ? new URL(location.href) : undefined;
    let completeLinks = cellUrlLimits !== undefined && !truncated && !partialRows
      && keptRows.length > 0 && keptRows.length <= cellUrlLimits.links;
    links: for (let row = 0; row < keptRows.length; row++) {
      const cells = bodyActionCells[row];
      if (!cells) continue;
      for (const [column, position] of keptPositions.entries()) {
        const takeRef = controls && cellLinkLimits && cellLinks.length < cellLinkLimits.links && remaining > 0;
        const takeUrl = cellUrlLimits && addresses.length < cellUrlLimits.links;
        if (!takeRef && !takeUrl && !completeLinks) break links;
        const candidate = cells.get(position);
        const found = candidate && visibleCellLink(candidate.cell);
        if (!found) continue;
        if (found === 'uncertain' || !candidate?.paired) {
          completeLinks = false;
          continue;
        }
        const positionInTable = { row: row + 1, column: column + 1 };
        const ref = takeRef ? cellLinkRef(found.link) : undefined;
        if (ref && !used.has(ref.ref)) {
          const item = { ...positionInTable, ...ref };
          const size = JSON.stringify(item).length + 1;
          if (size <= remaining) {
            remaining -= size;
            used.add(ref.ref);
            cellLinks.push(item);
          }
        }
        const { address } = found;
        if (takeUrl && current && address.href.length <= cellUrlLimits.url_chars
          && (address.origin !== current.origin || address.pathname !== current.pathname || address.search !== current.search)) {
          addresses.push({ ...positionInTable, url: address.href });
        } else completeLinks = false;
      }
    }
    if (cellUrlLimits && addresses.length) {
      const refSize = cellLinks.length ? JSON.stringify({ cell_links: cellLinks }).length : 0;
      let available = Math.min(room - refSize, cellUrlLimits.json_chars)
        - ',"cell_link_urls":[]'.length;
      for (const entry of addresses) {
        const size = JSON.stringify(entry).length + 1;
        if (size > available) continue;
        available -= size;
        cellLinkUrls.push(entry);
      }
      const column = cellLinkUrls[0]?.column;
      if (completeLinks && column !== undefined && cellLinkUrls.length === keptRows.length
        && cellLinkUrls.every((entry, index) => entry.row === index + 1 && entry.column === column)
        && available >= JSON.stringify({ cell_link_url_column: column }).length) linkColumn = column;
    }
  }
  const outputs = { url: location.href, title, columns, rows: keptRows, truncated: truncated || !walk && partialRows,
    ...(navigationLinks ? { navigation_links: navigationLinks } : {}),
    ...(cellLinks.length ? { cell_links: cellLinks } : {}),
    ...(cellLinkUrls.length ? { cell_link_urls: cellLinkUrls } : {}),
    ...(linkColumn === undefined ? {} : { cell_link_url_column: linkColumn }),
    ...(!walk && Object.keys(positionsInfo).length ? { positions: positionsInfo } : {}),
    ...(cellHeaders.length ? { cell_headers: cellHeaders } : {}),
    ...(displayedGrid?.displayOrder ? { display_order: displayedGrid.displayOrder } : {}),
    ...(sort?.header && chars + sortSize <= limits.max_chars ? { sort } : {}),
    ...(limits.rowWindow && !walk && scope.table_from !== undefined ? { from: skip } : {}),
    ...(nextFrom !== undefined ? { next_from: nextFrom } : {}) };
  if (!walk || truncated || !keptRows.length || !table.parentNode)
    return walk?.advance ? { stale: true } : { outputs };

  const headerCount = headerNodes.every((row, i) => row.getAttribute('aria-rowindex') === String(i + 1)) ? headerNodes.length : 0;
  const indices = bodyNodes.map(row => Number(row.getAttribute('aria-rowindex')));
  const ariaTotal = Number(table.getAttribute('aria-rowcount')) - headerCount;
  let rowStart = indices[0]! - headerCount, total = ariaTotal;
  if (rowStart < 1 || !indices.every((index, i) => index === indices[0]! + i)
    || !Number.isSafeInteger(total) || total < rowStart + indices.length - 1) {
    // A visible range can stand in for row indices on an otherwise ordinary
    // table. Bind it to one table and one unambiguous status in the surface.
    const surface = closestRendered(table, element => element.localName === 'main' || roleOf(element) === 'main')
      ?? table.ownerDocument.body;
    const tables = renderedMatches(surface, isShownTable);
    const ranges = tables.next().value === table && tables.next().done
      ? [...renderedMatches(surface, element => roleOf(element) === 'status' && shown(element))].flatMap(element => {
        const match = /^showing\s+(?:rows\s+)?(\d+)\s*[-–—]\s*(\d+)\s+of\s+(\d+)\b/i.exec(element.textContent?.trim().slice(0, 140) ?? '');
        return match ? [match.slice(1).map(Number)] : [];
      }) : [];
    const range = ranges.length === 1 ? ranges[0] : undefined;
    if (!range || range[1]! - range[0]! + 1 !== keptRows.length)
      return walk.advance ? { stale: true } : { outputs };
    rowStart = range[0]!;
    total = range[2]!;
  }
  if (!Number.isSafeInteger(rowStart) || rowStart < 1 || !Number.isSafeInteger(total) || total > limits.max_rows
    || rowStart + keptRows.length - 1 > total) return walk.advance ? { stale: true } : { outputs };

  const scrolls = (node: Element): boolean => node.clientHeight > 0 && node.scrollHeight > node.clientHeight + 1
    && (node === node.ownerDocument.scrollingElement
      ? !/^(hidden|clip)$/.test(getComputedStyle(node).overflowY)
      : /^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY));
  let explicit: Element | null = null;
  const target = walk.scroll_scope;
  if (target.ref) {
    const marked = (globalThis as typeof globalThis & { recuedPageRefs?: { byRef: Map<string, Element> } }).recuedPageRefs;
    explicit = marked?.byRef.get(target.ref) ?? null;
  } else if (target.selector) {
    try { explicit = document.querySelector(target.selector); } catch { return { invalid: true }; }
  }
  if ((target.ref || target.selector) && !explicit?.isConnected) return { stale: true };
  const candidates: Element[] = [];
  for (let node: Element | null = table; node; node = parent(node)) {
    if (scrolls(node) && (!explicit || explicit === node)) candidates.push(node);
  }
  const panel = candidates[walk.enclosing];
  if (!panel) return walk.advance ? { stale: true } : { outputs };

  // The table's slot survives a window render that replaces its markup.
  // The slot's parent and chosen scroller have live document-local identities.
  type Bindings = { nodes: WeakMap<Node, Map<string, number>>; serial: number };
  const state = globalThis as typeof globalThis & { recuedTableWalk?: Bindings };
  const bindings = state.recuedTableWalk ??= { nodes: new WeakMap(), serial: 0 };
  const id = (node: Node, slot: string): number => {
    let slots = bindings.nodes.get(node);
    if (!slots) bindings.nodes.set(node, slots = new Map());
    let identity = slots.get(slot);
    if (identity === undefined) slots.set(slot, identity = ++bindings.serial);
    return identity;
  };
  const place = Array.from(table.parentNode.children).indexOf(table);
  const tableId = id(table.parentNode, `${table.localName}:${roleOf(table)}:${place}`);
  const scrollId = id(panel, '');
  const position = Math.max(0, panel.scrollTop);
  const limit = panel.scrollHeight - panel.clientHeight;
  if (walk.advance) {
    if (walk.advance.table_id !== tableId || walk.advance.scroll_id !== scrollId
      || Math.abs(walk.advance.position - position) > 1) return { stale: true };
    panel.scrollTo({ top: Math.min(limit, position + Math.max(1, Math.floor(panel.clientHeight * 0.875))), behavior: 'instant' });
  }
  return {
    outputs: { ...outputs, table_window: { table_id: tableId, scroll_id: scrollId, first: rowStart, total, position, limit } },
  };
};

export const tableBusyAddress = (answer: unknown): string | undefined => {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer) || Object.keys(answer).length !== 1) return;
  const url = (answer as { busy?: unknown }).busy;
  if (typeof url === 'string' && url.length > 0 && url.length <= 2_048) return url;
};

/** `readPageTable`'s answer from one document: exactly one known key, and
 *  outputs of exactly the types it writes, or it proves nothing. On the
 *  ordinary path a document that moved off the command's grant is not answered. */
export const tableOutcome = (
  answer: unknown,
  document: { tab_id: number; document_id: string },
  options: { pattern?: string; window?: boolean; sort?: boolean; displayOrder?: boolean; positions?: boolean; cellHeaders?: boolean;
    gridCells?: boolean; navigation?: boolean; cellLinks?: boolean; cellLinkUrls?: boolean; rowWindow?: boolean },
): ActionExecutorOutcome => {
  const error = (code: BridgeErrorCode, message: string): ActionExecutorOutcome =>
    ({ status: 'error', error: { code, message } });
  const unproven = error('unknown', 'bridge: no readable answer from the page');
  if (!answer || typeof answer !== 'object' || Array.isArray(answer) || Object.keys(answer).length !== 1) return unproven;
  const reply = answer as Record<string, unknown>;
  if (reply.blocked === true) return error('tab_navigation_blocked', 'The owner client cannot be automated.');
  if (reply.missing === true) return error('selector_not_found', BRIDGE_TABLE_NOT_FOUND_MESSAGE);
  if (reply.invalid === true) return error('selector_not_found', 'The selector is not valid CSS.');
  if (reply.stale === true || reply.address_changed === true) return error('selector_not_found', PAGE_CHANGED);
  const busyUrl = tableBusyAddress(reply);
  if (busyUrl) {
    if (options.pattern !== undefined && !isPatternWithinGrantedOrigins(busyUrl, [options.pattern])) {
      return error('tab_navigation_blocked', 'The page is no longer on a site this step may read.');
    }
    return { status: 'error', error: { code: 'unknown', detail: BRIDGE_TABLE_BUSY_DETAIL,
      message: 'The table or its surrounding area is still updating. Read the table again after the update finishes.' } };
  }
  const outputs = reply.outputs as Record<string, unknown> | undefined;
  const texts = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === 'string');
  if (!outputs || typeof outputs !== 'object' || Array.isArray(outputs)
    || Object.keys(outputs).filter(key => key !== 'sort' && key !== 'display_order' && key !== 'positions' && key !== 'cell_headers'
      && key !== 'grid_cells' && key !== 'grid_scroll' && key !== 'navigation_links' && key !== 'cell_links' && key !== 'cell_link_urls'
      && key !== 'cell_link_url_column' && !(options.rowWindow && (key === 'from' || key === 'next_from'))
      && !(options.window && key === 'table_window')).sort().join() !== 'columns,rows,title,truncated,url'
    || Object.hasOwn(outputs, 'from') && !(Number.isSafeInteger(outputs.from) && Number(outputs.from) >= 0)
    || Object.hasOwn(outputs, 'next_from') && !(outputs.truncated === true && Number.isSafeInteger(outputs.next_from)
      && Number(outputs.next_from) > Number(outputs.from ?? 0))
    || Object.hasOwn(outputs, 'sort') && !isBridgeTableSort(outputs.sort)
    || Object.hasOwn(outputs, 'display_order') && !isTableDisplayOrder(outputs.display_order)
    || typeof outputs.url !== 'string' || typeof outputs.title !== 'string' || typeof outputs.truncated !== 'boolean'
    || !texts(outputs.columns) || !Array.isArray(outputs.rows) || !outputs.rows.every(texts)
    || Object.hasOwn(outputs, 'grid_cells') && !['aria', 'scroll_offsets', 'text'].includes(String(outputs.grid_cells))
    || Object.hasOwn(outputs, 'grid_scroll') && (outputs.grid_cells === undefined || !Array.isArray(outputs.grid_scroll)
      || new Set(outputs.grid_scroll).size !== outputs.grid_scroll.length
      || !outputs.grid_scroll.every(direction => ['left', 'right', 'up', 'down'].includes(direction)))
    || Object.hasOwn(outputs, 'positions') && !isBridgeTablePositions(outputs.positions, outputs.rows.length, (outputs.columns as string[]).length)
    || Object.hasOwn(outputs, 'cell_headers') && !isBridgeTableCellHeaders(outputs.cell_headers, outputs.rows.length, (outputs.columns as string[]).length)
    || Object.hasOwn(outputs, 'navigation_links') && !isBridgeTableNavigationLinks(outputs.navigation_links)
    || Object.hasOwn(outputs, 'cell_links') && !isBridgeTableCellLinks(outputs.cell_links, outputs.rows.length, (outputs.columns as string[]).length)
    || Object.hasOwn(outputs, 'cell_link_urls')
      && !isBridgeTableCellUrls(outputs.cell_link_urls, outputs.rows.length, (outputs.columns as string[]).length)
    || Object.hasOwn(outputs, 'cell_link_url_column') && (outputs.truncated
      || !Array.isArray(outputs.cell_link_urls)
      || !isBridgeTableCellUrlColumn(outputs.cell_link_url_column, outputs.cell_link_urls, outputs.rows.length))) return unproven;
  if (options.pattern !== undefined && !isPatternWithinGrantedOrigins(outputs.url as string, [options.pattern])) {
    return error('tab_navigation_blocked', 'The page is no longer on a site this step may read.');
  }
  const { sort, display_order, positions, cell_headers, grid_cells, grid_scroll, navigation_links, cell_links, cell_link_urls, cell_link_url_column,
    from, next_from, ...values } = outputs;
  const edge: Record<TableDirection, string> = { 'top-to-bottom': 'top', 'bottom-to-top': 'bottom',
    'left-to-right': 'left edge', 'right-to-left': 'right edge' };
  const order = options.displayOrder && isTableDisplayOrder(display_order)
    ? `Use the listed column and row order. The first column is at the ${edge[display_order.columns]}. The first row is at the ${edge[display_order.rows]}.`
    : undefined;
  return { status: 'ok', outputs: { page: formatPageHandle(document), ...(order ? { display_order: order } : {}),
    ...(options.navigation && navigation_links ? { navigation_links } : {}),
    ...(options.cellLinks && cell_links ? { cell_links } : {}),
    ...(options.cellLinkUrls && cell_link_urls ? { cell_link_urls } : {}),
    ...(options.cellLinkUrls && cell_link_url_column !== undefined ? { cell_link_url_column } : {}),
    ...values, ...(options.sort && sort ? { sort } : {}), ...(options.positions && positions ? { positions } : {}),
    ...(options.cellHeaders && cell_headers ? { cell_headers } : {}),
    ...(options.gridCells && grid_cells ? { grid_cells, ...(grid_scroll ? { grid_scroll } : {}) } : {}),
    ...(options.rowWindow && from !== undefined ? { from } : {}), ...(options.rowWindow && next_from !== undefined ? { next_from } : {}) } };
};
