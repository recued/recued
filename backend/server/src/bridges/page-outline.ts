/** D-335 slice O — a page read as an outline, made on the server from the cleaned HTML the
 *  Bridge already answers (`apps/bridge/src/actions/page-inspect.ts`), so every Bridge since
 *  0.0.3 gives it and none needs an update.
 *
 *  Why: markup, not text, is most of a read. Wikipedia's Ada Lovelace article is 70,000
 *  characters of text and 397,000 of cleaned HTML; the 40,000 the Bridge sends hold one word like
 *  "Daguerreotype" in about 90 characters of tags and attributes. A model reading that pays for
 *  every character, and the measured search task spent about 52 s of its 156 s on the round that
 *  read one such page. As an outline the same 40,000 characters are 4,000 to 10,000 (7.3× smaller
 *  over 8 sites, measured 2026-11-05), with every answer the measured tasks needed still in it.
 *
 *  The outline is one line per block of text, in page order:
 *  - a heading starts with `#`s, a list item with `- `, a table row is its cells joined by ` | `;
 *  - what a person can act on is `[its label](eN)`, its ref from the Bridge, so a click or typing
 *    still names it; a form field says what kind it is, its label and its current value;
 *  - a line's text is cut at {@link PAGE_OUTLINE_LINE_CHARS}, in its middle: its start and its end
 *    show, `…` where the rest was, and a cut line ends `…(b12)`: the server keeps the read
 *    ({@link PageReadStore}), so `block: "b12"` answers the whole line, refs and all, and `find`
 *    answers every line that holds some text, without asking the Bridge again.
 *
 *  The HTML is parsed here, not by a library: the Bridge writes a small, strict grammar (its own
 *  tags, a closed list of attributes, every text and value escaped, every element closed, even on
 *  a page it cut), and a parser for exactly that grammar needs no dependency. */

import { createHash } from 'node:crypto';
import { calendarDayMs, isSvgPaintOrder, type BrowserControlEvidence } from '@recued/contracts';
import { clippedRecords, confirmationPrompt, pageMessage, pageRange, rowSubtitle } from './browser-outline-details.js';
import { browserControlScope } from './browser-control-scope.js';
import { browserDataEntries, browserListName, browserListOwnership, declaredHeadingName, displayedChildrenOf, headingLevelOf,
  isAriaHeading, isBrowserList, isBrowserListItem, listPositionsOf, renderedTextOf, type BrowserEntrySnapshot } from './browser-data-entries.js';
import { browserReadRanges, type BrowserReadRange } from './browser-entry-view.js';
import { browserTableHeaders, declaredCellName, declaredTableCellHeaders, displayedTableCells, isBrowserTable } from './browser-table-headers.js';

/** How much of a line's text the outline shows before cutting it. */
export const PAGE_OUTLINE_LINE_CHARS = 100;
const PAGE_OUTLINE_INLINE_FORM_CHARS = 640;
const PAGE_OUTLINE_COMPACT_TABLE_ROWS = 6;
const PAGE_OUTLINE_COMPACT_TABLE_ROW_CHARS = 192;
/** 2026-11-22 (the owner: "build the 'show the blocker' version") — how the outline's first line ends when what is on top
 *  of the page is something the page marks hidden and that is no dialog (`data-recued-cover`): an ad's full-screen layer,
 *  one with a countdown before its Close button shows. ⚠ Model-facing — see `chat-prompt-optimization-log.md`. */
export const PAGE_COVER_NOTE_TAIL = 'Nothing behind it can be read or used until it goes: close it if it shows how, or wait if '
  + 'it says when.';
/** How that first line starts, for a later answer to tell that the model was shown it. */
export const PAGE_COVER_NOTE_START = '(Something covers this page';
/** Whether a page's address shows a Google vignette ad over it (`PAGE_COVERED_BY_AD_NOTE`, dom-adapter.ts). Its cover is
 *  then named by that note, which says how to close it, and not by the outline's (2026-11-22, the owner: "do the two
 *  followups"): two notes with different advice cost turns on bench task ZV. */
export const pageCoveredByAd = (url: string): boolean => {
  try { return new URL(url).hash === '#google_vignette'; } catch { return false; }
};
/** D-335 slice AU — of a cut line, the share its start keeps; its end keeps the rest. The owner, on a
 *  quote's author cut from its line: "Cut in the middle". The end of a line is where its author, its
 *  price, its date or its last link stands, and a line cut at its end lost exactly that: task G with
 *  thinking off named the wrong authors in both runs, five of ten quotes on its first page having
 *  lost theirs. */
export const PAGE_OUTLINE_LINE_HEAD_SHARE = 0.6;
/** D-335 slice P — how much of an outline one answer shows. The server reads a whole page and
 *  keeps it; a model gets it in parts of this size, each naming the line the next starts at. */
export const PAGE_OUTLINE_PART_CHARS = 12_000;
/** How long a page's read is kept for `block` and `find` after it was last used. */
export const PAGE_READ_TTL_MS = 30 * 60_000;
/** How many pages' reads are kept at once; past it the least recently used goes first. */
export const PAGE_READ_MAX_PAGES = 64;
/** How many lines `find` answers at most, and how much of each long line around the text found. */
export const PAGE_FIND_MAX_LINES = 20;
export const PAGE_FIND_LINE_CHARS = 300;
/** D-335 slice Q — how much of a page's text one answer shows: denser than an outline, and read to
 *  the end more often. */
export const PAGE_TEXT_PART_CHARS = 16_000;
/** D-335 slice V — the largest part one answer may ask for (`chars` on `core.dom.inspect`): Ask a
 *  web page sends a part to a separate model, which can take more than a model reading a page
 *  round by round should carry in its context. */
export const PAGE_PART_MAX_CHARS = 60_000;
/** A heading search includes its whole section within one ordinary outline part. */
export const PAGE_FIND_SECTIONS = 3;

export interface OutlineElement {
  kind: 'element';
  tag: string;
  attrs: Record<string, string | true>;
  children: OutlineNode[];
  /** An empty sibling retained only for positional collection, never page evidence. */
  structuralOnly?: true;
  /** This branch's rendered children differ from its original DOM structure. */
  structuralIncomplete?: true;
}
export interface OutlineText {
  kind: 'text';
  text: string;
}
export type OutlineNode = OutlineElement | OutlineText;

/** The elements the Bridge writes without a closing tag (`page-inspect.ts` `VOID`). */
const VOID = new Set(['area', 'br', 'col', 'embed', 'hr', 'img', 'input', 'source', 'track', 'wbr', 'link', 'meta', 'base']);
const TAG = /<(\/?)([A-Za-z][\w.:-]*)((?:\s+[\w:.-]+(?:="[^"]*")?)*)\s*\/?>/y;
const ATTRIBUTE = /\s+([\w:.-]+)(?:="([^"]*)")?/g;

/** The Bridge escapes `&`, `<` and `>` in text, and `"` as well in an attribute. */
const unescape = (text: string): string =>
  text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The Bridge's cleaned HTML as a tree. Tolerant of what the grammar never writes: a `<` that
 *  opens no tag is text, and a closing tag closes whatever it names, or nothing. */
export const parseInspectHtml = (html: string, preserveStructure = false): OutlineElement => {
  const root: OutlineElement = { kind: 'element', tag: '#root', attrs: {}, children: [] };
  const open: OutlineElement[] = [root];
  const top = () => open[open.length - 1]!;
  const text = (raw: string) => {
    if (raw === '') return;
    const children = top().children;
    const last = children[children.length - 1];
    if (last?.kind === 'text') last.text += unescape(raw);
    else children.push({ kind: 'text', text: unescape(raw) });
  };
  let at = 0, hasStructural = false;
  while (at < html.length) {
    const lt = html.indexOf('<', at);
    if (lt === -1) {
      text(html.slice(at));
      break;
    }
    text(html.slice(at, lt));
    TAG.lastIndex = lt;
    const match = TAG.exec(html);
    if (!match) {
      text('<');
      at = lt + 1;
      continue;
    }
    at = TAG.lastIndex;
    const [, closing, name, attributes] = match;
    const tag = name!.toLowerCase();
    if (closing === '/') {
      let index = open.length - 1;
      while (index > 0 && open[index]!.tag !== tag) index -= 1;
      if (index > 0) open.length = index;
      continue;
    }
    const attrs: Record<string, string | true> = {};
    for (const [, key, value] of attributes!.matchAll(ATTRIBUTE)) attrs[key!.toLowerCase()] = value === undefined ? true : unescape(value);
    if (Object.hasOwn(attrs, 'data-recued-structural-only')) hasStructural = true;
    const incomplete = Object.hasOwn(attrs, 'data-recued-structure-incomplete');
    delete attrs['data-recued-structure-incomplete'];
    const xmlLink = tag === 'link' && Object.hasOwn(attrs, 'data-recued-xml-link');
    if (xmlLink) delete attrs['data-recued-xml-link'];
    const element: OutlineElement = { kind: 'element', tag, attrs, children: [],
      ...(preserveStructure && incomplete ? { structuralIncomplete: true } : {}) };
    top().children.push(element);
    if (!VOID.has(tag) || xmlLink) open.push(element);
  }
  // Parse closing tags normally first, so dropping a placeholder cannot close
  // its same-tag parent or expose anything inside a malformed placeholder.
  const pending = hasStructural ? [root] : [];
  while (pending.length) {
    const parent = pending.pop()!;
    parent.children = parent.children.filter(child => {
      if (child.kind !== 'element') return true;
      if (Object.hasOwn(child.attrs, 'data-recued-structural-only')) {
        child.attrs = {}; child.children = []; child.structuralOnly = true;
        return preserveStructure;
      }
      pending.push(child); return true;
    });
  }
  return root;
};

const selectedTextOf = (element: OutlineElement): string | undefined => {
  const text = element.attrs['data-recued-selected-text'];
  return typeof text === 'string' && text !== '' ? text : undefined;
};

const selectedFilesOf = (field: OutlineElement): { count: number; names: string[] } | undefined => {
  const count = field.attrs['data-recued-file-count'];
  const names = field.attrs['data-recued-file-names'];
  if (typeof count !== 'string' || !/^\d+$/.test(count) || typeof names !== 'string') return undefined;
  try {
    const list: unknown = JSON.parse(names);
    const total = Number(count);
    if (Number.isSafeInteger(total) && Array.isArray(list)
      && list.length <= total && list.every(name => typeof name === 'string')) return { count: total, names: list };
  } catch {
    // Older or incomplete captures have no file selection evidence.
  }
  return undefined;
};

const selectedFileMetadataNote = (field: OutlineElement, files: { count: number; names: string[] }): string => {
  const encoded = field.attrs['data-recued-file-metadata'];
  if (typeof encoded !== 'string' || encoded.length > 2_000) return '';
  let entries: unknown;
  try { entries = JSON.parse(encoded); } catch { return ''; }
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > Math.min(8, files.names.length)) return '';
  const details: string[] = [];
  for (const [index, file] of entries.entries()) {
    if (!file || file.name !== files.names[index] || !Number.isSafeInteger(file.size) || file.size < 0
      || typeof file.type !== 'string') return '';
    const size = String(file.size) + ' bytes';
    const type = file.type ? ', MIME type ' + JSON.stringify(file.type) : '';
    const date = typeof file.lastModified === 'number' ? new Date(file.lastModified) : undefined;
    const modified = date && Number.isFinite(date.getTime()) ? ', modified ' + date.toISOString() : '';
    details.push(JSON.stringify(file.name) + ' (' + size + type + modified + ')');
  }
  const label = entries.length < files.count ? 'File metadata for first ' + entries.length : 'File metadata';
  const summary = details.join(', ');
  return summary.length <= 240 && words(summary) === summary
    ? ' [' + label + ': ' + summary + ']' : ' [' + label + ' in scoped HTML]';
};

const boundedStringList = (value: string | true | undefined, maxItems: number): string[] => {
  if (typeof value !== 'string' || value.length > 2_000) return [];
  try {
    const items: unknown = JSON.parse(value);
    if (Array.isArray(items) && items.length <= maxItems && items.every(item => typeof item === 'string')) return items;
  } catch { /* An incomplete capture does not establish these values. */ }
  return [];
};

export const observedMathOperands = (
  node: OutlineElement,
  kind: 'fraction' | 'root' | 'subscript' | 'superscript',
): [string, string] | undefined => {
  if (node.tag !== 'math') return undefined;
  const parts = boundedStringList(node.attrs['data-recued-math-' + kind], 2);
  if (parts.length === 2 && parts.every(part => part.trim() && part.length <= 80)) return [parts[0]!, parts[1]!];
};

export const observedMathScript = (node: OutlineElement) => {
  const subscript = observedMathOperands(node, 'subscript');
  if (subscript) return { kind: 'subscript', base: subscript[0], value: subscript[1], source: 'MathML msub' } as const;
  const superscript = observedMathOperands(node, 'superscript');
  if (superscript) return { kind: 'superscript', base: superscript[0], value: superscript[1], source: 'MathML msup' } as const;
};

export const observedSvgMiterLimit = (node: OutlineElement): string | undefined => {
  const limit = node.tag === 'svg' ? node.attrs['data-recued-svg-miter-limit'] : undefined;
  if (typeof limit === 'string' && /^\d{1,6}(?:\.\d{1,6})?$/.test(limit) && Number(limit) >= 1) return limit;
};

export const observedSvgTextAnchor = (node: OutlineElement): string | undefined => {
  const anchor = node.tag === 'svg' ? node.attrs['data-recued-svg-text-anchor'] : undefined;
  if (anchor === 'middle' || anchor === 'end') return anchor;
};

export const observedRepeatingBackgroundGradient = (node: OutlineElement): string | undefined => {
  if (node.tag !== 'section' && node.attrs.role !== 'region') return undefined;
  const gradient = node.attrs['data-recued-repeating-background-gradient'];
  if (typeof gradient === 'string' && /^repeating-(?:linear|radial|conic)-gradient$/.test(gradient)) return gradient;
};

/** The exact field or document selection attached to the captured root. */
export const scopedSelectedText = (html: string): string | undefined => {
  if (!html.includes(' data-recued-selected-text=')) return undefined;
  const { children } = parseInspectHtml(html);
  const root = children.length === 1 ? children[0] : undefined;
  return root?.kind === 'element' ? selectedTextOf(root) : undefined;
};

/** The elements that start a line of their own. Anything else (a `span`, a custom element) is
 *  see-through: its text joins the line around it, and the blocks inside it are lines of their
 *  own. */
const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'caption', 'center', 'dd', 'details',
  'dialog', 'div', 'dl', 'dt', 'embed', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hgroup', 'hr', 'iframe', 'legend', 'li', 'main', 'menu', 'nav', 'object', 'ol', 'p', 'pre', 'search', 'section', 'table',
  'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul']);
const CELL = new Set(['td', 'th']);
const LIST = new Set(['ul', 'ol', 'menu']);
const CSS_READING_FLOW_LABELS: Readonly<Record<string, string>> = {
  'source-order': 'source order', 'flex-visual': 'visual flex order', 'flex-flow': 'flex flow direction',
  'grid-rows': 'grid rows', 'grid-columns': 'grid columns', 'grid-order': 'grid item order',
};
const FIELD_WORDS: Record<string, string> = { checkbox: 'checkbox', radio: 'radio button', button: 'button',
  submit: 'button', reset: 'button', image: 'button', range: 'slider', number: 'number field', search: 'search box',
  file: 'file picker', password: 'password field', email: 'email field', tel: 'phone field', url: 'address field',
  date: 'date field', time: 'time field', 'datetime-local': 'date field', month: 'month field', week: 'week field',
  color: 'color picker' };
const calendarStepFormats = new Map([
  ['date', /^\d{4,8}-\d{2}-\d{2}$/],
  ['time', /^\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/],
  ['month', /^\d{4,8}-\d{2}$/],
  ['week', /^\d{4,8}-W\d{2}$/],
  ['datetime-local', /^\d{4,8}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/],
]);
const BOUNDED_INPUTS = new Set(['range', 'number', 'date', 'datetime-local', 'time', 'month', 'week']);

// A quoted digit can match part of a masked URL. Only a native number with
// small, explicit bounds gives us enough evidence to show the literal here.
type BoundedNumber = { quoted: string; display: string };
const smallInteger = (value: unknown): value is string => typeof value === 'string' && /^(0|[1-9][0-9]?)$/.test(value);
const boundedNumberLabel = (attrs: OutlineElement['attrs'], flags: string, limits: string): BoundedNumber | undefined => {
  const { value, min, max, step } = attrs;
  if (attrs.role !== undefined || attrs.autocomplete !== undefined || (step !== undefined && step !== '1')
    || !smallInteger(value) || !smallInteger(min) || !smallInteger(max)
    || Number(min) >= Number(max) || Number(value) < Number(min) || Number(value) > Number(max)) return undefined;
  return { quoted: JSON.stringify(value) + flags, display: `${value}${flags} (${limits.trim()})` };
};
const BASIC_SHAPE_KIND = /^(?:circle|ellipse|inset|polygon|rect|xywh|path|shape)$/;
const BIDI_LABELS = new Map([
  ['embed', 'bidirectional embedding'],
  ['isolate', 'bidirectional isolation'],
  ['bidi-override', 'bidirectional ordering override'],
  ['isolate-override', 'bidirectional isolation and ordering override'],
  ['plaintext', 'bidirectional direction from text'],
]);
const ROLE_WORDS: Record<string, string> = { textbox: 'text field', searchbox: 'search box', combobox: 'list',
  checkbox: 'checkbox', radio: 'radio button', switch: 'switch', slider: 'slider', spinbutton: 'number field',
  tab: 'tab', menuitem: 'menu item', menuitemcheckbox: 'menu item', menuitemradio: 'menu item', option: 'option' };
/** The elements whose own id a line names. */
const FIELD_TAGS = new Set(['input', 'select', 'textarea', 'button']);
/** How much of a picture's description a line shows. */
const IMAGE_ALT_CHARS = 40;

const squash = (text: string) => text.replace(/\s+/g, ' ');
const attr = (element: OutlineElement, name: string): string | undefined => {
  const value = element.attrs[name];
  return typeof value === 'string' && value.trim() !== '' ? squash(value).trim() : undefined;
};
export const checkedForAriaRole = (role: string | undefined, state: string | undefined): string | undefined =>
  state === 'mixed' && (role === 'radio' || role === 'menuitemradio' || role === 'switch') ? 'false' : state;
const videoCaption = (element: OutlineElement): string | undefined =>
  element.tag === 'video' ? attr(element, 'data-recued-media-caption') : undefined;

const CURRENT_KINDS = new Set(['page', 'step', 'location', 'date', 'time']);
const currentMarker = (element: OutlineElement): string => {
  const current = attr(element, 'aria-current')?.toLowerCase();
  if (current === undefined || current === 'false') return '';
  return CURRENT_KINDS.has(current) ? `[current ${current}]` : '[current]';
};

export const capturedAriaLabel = (element: OutlineElement): string | undefined => {
  const label = attr(element, 'data-recued-labelledby-name') ?? attr(element, 'aria-label');
  return label?.trim() ? label : attr(element, 'data-recued-accessible-name') ?? label;
};

/** An empty string records a native control with no visible label. */
export const capturedNativeLabel = (element: OutlineElement): string | undefined => {
  const value = element.attrs['data-recued-native-label'];
  return typeof value === 'string' ? squash(value).trim() : undefined;
};

export const capturedNativeCheckedness = (element: OutlineElement, kind: 'checkbox' | 'radio'): boolean | 'mixed' => {
  const state = attr(element, 'data-recued-native-check-state');
  if (kind === 'checkbox' && (state === 'mixed' || state === undefined && attr(element, 'aria-checked') === 'mixed')) return 'mixed';
  return state === 'true' || state !== 'false' && Object.hasOwn(element.attrs, 'checked');
};

export const capturedButtonCaption = (element: OutlineElement): string | undefined =>
  element.tag === 'input' && /^(?:reset|submit)$/i.test(attr(element, 'type') ?? '')
    ? attr(element, 'data-recued-button-caption') : undefined;

const capturedHref = (element: OutlineElement): string | undefined => {
  const resolved = element.attrs['data-recued-resolved-href'];
  const href = typeof resolved === 'string' ? resolved || undefined : element.attrs.href;
  return typeof href === 'string' && !href.endsWith('…') ? href : undefined;
};

const capturedWebUrl = (href: string | undefined, base?: string): URL | undefined => {
  if (href === undefined) return undefined;
  try {
    const url = new URL(href, base);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : undefined;
  } catch {
    return undefined;
  }
};

const CAPTURED_TAGS = new RegExp(TAG.source, 'g');

/** Recover the address represented by HTML escaping before replacing a link.
 *  The Bridge writes quoted attributes and escapes angle brackets in text. */
export const replaceEscapedCapturedLinkUrls = (html: string, replacement: (url: string) => string | undefined): string => {
  if (!html.includes('&amp;')) return html;
  return html.replace(CAPTURED_TAGS, (markup, close: string, name: string, attributes: string) => {
    if (close || !['a', 'area'].includes(name.toLowerCase())) return markup;
    const linked = attributes.replace(ATTRIBUTE, (attribute, key: string, raw: string | undefined) => {
      if (!raw?.includes('&amp;') || !['href', 'data-recued-resolved-href'].includes(key.toLowerCase())) return attribute;
      const url = capturedWebUrl(unescape(raw));
      const alias = url && replacement(url.href);
      return alias === undefined ? attribute : attribute.slice(0, -(raw.length + 1)) + alias + '"';
    });
    const endName = 1 + name.length;
    return markup.slice(0, endName) + linked + markup.slice(endName + attributes.length);
  });
};

/** The native destination when the Bridge observed one, with a fallback for older captures. */
export const capturedLinkUrl = (element: OutlineElement, base?: string): URL | undefined => capturedWebUrl(capturedHref(element), base);

/** 2026-11-21 (D-402, task P) — the kind of card an element is, as `within.card` names it and the Bridge's
 *  `closest()` finds it: its tag with its test id, else with its readable classes (at most three, as a read
 *  keeps them). Undefined for an element with neither, or a name the Act contract does not take. */
export const cardKindOf = (element: OutlineElement): string | undefined => {
  if (!/^[a-z][a-z0-9-]{0,20}$/u.test(element.tag)) return undefined;
  const testid = attr(element, 'data-testid');
  if (testid !== undefined && /^[\w:.-]{1,100}$/u.test(testid)) return `${element.tag}[data-testid="${testid}"]`;
  const classes = (attr(element, 'class') ?? '').split(/\s+/u)
    .filter((name) => /^[A-Za-z][\w-]{1,40}$/u.test(name) && !/\d{4,}|^(ember|react|ng-|__|:r|mui|css-|sc-|jsx-)/iu.test(name)).slice(0, 3);
  return classes.length > 0 ? `${element.tag}.${classes.join('.')}` : undefined;
};
/** Whether an element is of a card kind, as `closest()` matches it: the tag, and the test id, or every class. */
export const isOfCardKind = (element: OutlineElement, kind: string): boolean => {
  const parsed = /^([a-z][a-z0-9-]*)(?:\[data-testid="([^"]+)"\]|((?:\.[\w-]+)+))$/u.exec(kind);
  if (parsed === null || element.tag !== parsed[1]) return false;
  if (parsed[2] !== undefined) return attr(element, 'data-testid') === parsed[2];
  const has = new Set((attr(element, 'class') ?? '').split(/\s+/u));
  return parsed[3]!.slice(1).split('.').every((name) => has.has(name));
};

/** A piece of a line: text, or something a person can act on, kept whole when a line is cut. A gap
 *  is an element that arrived empty where the page showed a space: the Bridge drops text that is
 *  only white space, a no-break space among it, and Wikipedia writes each `&nbsp;` in a `span` of
 *  its own, so "First appeared" arrives as `First<span></span>appeared`. */
type Piece =
  /** `whole`: the text in full where `text` shortens it. `plain` can omit outline annotations. */
  | { text: string; ref?: undefined; gap?: true; whole?: string; plain?: string; verbatim?: true; struck?: true;
      annotation?: string; calendarDate?: string }
  /** `whole`: the label with every picture's description in full. `plain`: what the page's text
   *  shows of it (slice Q): a link's words, and nothing for a field, a button or another control. */
  | { text: string; ref: string; anchor?: string; destination?: OutlineElement; sectionLink?: true;
      whole?: string; plain?: string; help?: string; interactionNote?: string;
      link?: true;
      keepLabelWhitespace?: true;
      /** Display annotations do not consume the page-content clipping budget. */
      typeLabel?: string; limits?: string;
      boundedNumber?: BoundedNumber;
      suggestions?: { choices: string[]; partial: boolean } };

/** Each gap as the space it held ("b. 1894", "1881 – 1953"), but none at a line's edge, after an
 *  opening bracket or before a closing mark ("Did you know..."). A link shows as `[label](eN)`. */
const closeGaps = (pieces: Piece[]): Piece[] => pieces.map((piece, i) => {
  if (piece.ref !== undefined || piece.gap !== true) return piece;
  let before = i - 1;
  while (before >= 0 && pieces[before]!.ref === undefined && pieces[before]!.text === '') before -= 1;
  let after = i + 1;
  while (after < pieces.length && pieces[after]!.ref === undefined && pieces[after]!.text === '') after += 1;
  const prev = pieces[before];
  const next = pieces[after];
  const end = prev === undefined ? '' : prev.ref !== undefined ? ')' : prev.text;
  const start = next === undefined ? '' : next.ref !== undefined ? '[' : next.text;
  const spaced = end !== '' && start !== '' && !/[\s([{]$/u.test(end) && !/^[\s.,;:!?)\]}…]/u.test(start);
  return { text: spaced ? ' ' : '' };
});

/** Texts that sat side by side, joined as a page shows them: "[", "1" and "]" as "[1]". The Bridge
 *  drops text that is only white space, so two words that arrive touching get a space back. */
const joinTexts = (texts: string[]): string => texts.reduce((all, next) =>
  all + (/\w$/.test(all) && /^\w/.test(next) ? ' ' : '') + next, '');
/** Every text inside an element, in order, for a label. */
const textInside = (node: OutlineNode): string => node.kind === 'text' ? node.text
  : renderedTextOf(node) ?? (node.tag === 'img' ? (attr(node, 'alt') ?? '') : joinTexts(node.children.map(textInside)));
const words = (text: string) => squash(text).trim();
const collapseRenderedWhitespace = (text: string) => text.replace(/[ \t\n\r\f]+/g, ' ');
const trimRenderedStart = (text: string) => text.replace(/^[ \t\n\r\f]+/, '');
const trimRenderedEnd = (text: string) => text.replace(/[ \t\n\r\f]+$/, '');
export const compactRenderedText = (text: string) => collapseRenderedWhitespace(text).replace(/^ | $/g, '');
const rubyPlacement = (element: OutlineElement) => {
  if (element.tag !== 'rt' || element.children.length === 0) return undefined;
  const position = attr(element, 'data-recued-ruby-position');
  return position === 'above' || position === 'below' ? position : undefined;
};

/** Keep line breaks already present in the cleaned editor, including soft breaks. */
const editorContents = (node: OutlineNode): string => {
  if (node.kind === 'text') return node.text;
  if (node.tag === 'br') return '\n';
  const displayed = renderedTextOf(node);
  if (displayed !== undefined) return displayed;
  const parts: string[] = [];
  let previousBlock = false;
  for (const child of node.children) {
    const block = child.kind === 'element' && BLOCK.has(child.tag);
    if (parts.length && (previousBlock || block)) parts.push('\n');
    parts.push(editorContents(child));
    previousBlock = block;
  }
  return joinTexts(parts);
};

const nativeSuggestions = (element: OutlineElement): { choices: string[]; partial: boolean } | undefined => {
  const captured = element.attrs['data-recued-suggestions'];
  if (typeof captured !== 'string') return undefined;
  let pairs: unknown;
  try { pairs = JSON.parse(captured); } catch { return undefined; }
  if (!Array.isArray(pairs)) return undefined;
  const choices = pairs.flatMap(pair => {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || typeof pair[1] !== 'string') return [];
    const [label, value] = pair;
    return [label && label !== value ? `${JSON.stringify(value)} (${label})` : JSON.stringify(value)];
  });
  const partial = Object.hasOwn(element.attrs, 'data-recued-suggestions-incomplete');
  return choices.length || partial ? { choices, partial } : undefined;
};

const svgControlRef = (node: OutlineElement): boolean => attr(node, 'ref') !== undefined
  && (node.tag === 'a' || attr(node, 'role') !== undefined);
const defaultDisclosure = (node: OutlineElement): boolean => node.tag === 'details' && attr(node, 'ref') !== undefined
  && ['true', 'false'].includes(attr(node, 'data-recued-summary-expanded') ?? '');

/** Visible SVG labels in adjacent groups, with embedded HTML at its position in the diagram. */
const svgLabelsAndContent = (svg: OutlineElement, separateLabels: boolean): Array<string | OutlineElement> => {
  const text = (node: OutlineNode): string => node.kind === 'text' ? node.text
    : svgControlRef(node) ? '' : node.children.map(text).join('');
  const lines: Array<string | OutlineElement> = [];
  const visit = (group: OutlineElement) => {
    let labels: string[] = [];
    const flush = () => {
      if (labels.length) lines.push(labels.join(' | '));
      labels = [];
    };
    for (const child of group.children) {
      if (child.kind !== 'element' || svgControlRef(child)) continue;
      if (child.tag === 'text') {
        const literal = text(child);
        const label = separateLabels ? compactRenderedText(literal) : words(literal);
        if (label) {
          labels.push(label);
          if (separateLabels) flush();
        }
      } else if (child.tag === 'use') {
        flush();
        const label = renderedTextOf(child);
        if (label) lines.push(...label.split('\n'));
      } else if (child.tag === 'foreignobject') {
        flush();
        lines.push(child);
      } else if (['svg', 'g', 'switch', 'a'].includes(child.tag)) {
        flush();
        visit(child);
      }
    }
    flush();
  };
  visit(svg);
  return lines;
};

/** What an element with no text inside it is called by something inside it, such as Hacker
 *  News's vote arrow, a `div` titled "upvote" inside a link. */
const nameInside = (node: OutlineNode): string | undefined => {
  if (node.kind !== 'element') return undefined;
  for (const child of node.children) {
    if (child.kind !== 'element') continue;
    const name = attr(child, 'aria-label') ?? attr(child, 'title') ?? attr(child, 'alt') ?? nameInside(child);
    if (name !== undefined) return name;
  }
  return undefined;
};
/** The blocks that make a table cell more than a line of text. A `div`, `center` or `span` around
 *  a link does not. */
const STRUCTURE = new Set(['article', 'blockquote', 'dl', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'nav', 'ol',
  'p', 'pre', 'section', 'table', 'ul']);

/** One line of a read: in full, as the page's text shows it, and where it sits. */
export interface OutlineLine {
  /** The line in full, refs and pictures' descriptions whole: what `find` and `block` read. */
  text: string;
  /** The line as the page's text (slice Q): links as their words, no fields or buttons, never cut.
   *  Empty for a line of controls alone. */
  plain: string;
  /** A locator the renderer added after the page text. */
  locator?: string;
  calendarDate?: string;
  heading: string | undefined;
  /** The observed rank of a native or ARIA heading. */
  headingLevel?: number;
  /** An item's leading line or a line carrying controls, kept in a compact section. */
  compactChild?: true;
  /** The observed item title and controls on a line whose prose was clipped. */
  compactItem?: string;
  /** A description value begins here, even if its prose is omitted from the opening view. */
  descriptionValue?: true;
  /** The extent of a named list, region, form or fieldset in the captured outline. */
  labelledGroup?: { kind: 'list' | 'region' | 'form' | 'fieldset'; length: number; target?: string; partial?: true };
  block: string | undefined;
  /** Inside the page's main content (its `main`, or its one `article`), or the page has none. */
  main: boolean;
  /** Server-rendered destination hints in this line's abbreviated outline. */
  references?: OutlineReference[];
}

type OutlineDestination = { kind: 'section'; from: number; to?: undefined; caption?: string; readLink?: string }
  | ({ kind: 'target' | 'dialog' | 'cover' | 'details' } & BrowserReadRange)
  | ({ kind: 'controls'; binding?: { controller: string; region: string } } & BrowserReadRange);

interface OutlineReference {
  offset: number;
  length: number;
  destination: OutlineDestination;
}

/** D-335 slice Y — one thing a person can act on, as the outline names it: its ref, its kind
 *  (`button`, `link`, `text field`, `search box`, `list`, …) and every name the page gives it (its
 *  own words, its label, `aria-label`, placeholder, title, a picture's description, a button's
 *  value), for a step that names an element by its text. */
export interface OutlineControl {
  /** D-402 slice G (§4.1) — what the row it sits in shows (the nearest list item, table row or row by
   *  its role above it, as the Bridge's own check finds it), for a step naming the item it acts in. */
  item?: string;
  /** 2026-11-21 (D-402, task P) — for a control no row holds, what each card above it shows, by the kind of
   *  card (`cardKindOf`, of a kind the page shows more than once): the nearest of each kind, as the Bridge's
   *  `closest()` finds it, for a step naming the card it acts in (`within.card`). */
  cards?: Readonly<Record<string, string>>;
  ref: string;
  kind: string;
  names: string[];
  tag?: string;
  type?: string;
  label?: string;
  /** Observed semantic landmark, used only to order recovery choices. */
  landmark?: 'dialog' | 'main' | 'navigation';
  /** Readable background control, excluded from name lookup while a modal is open. */
  blocked?: true;
  /** The observed native link or submitter declares a new browsing context. */
  opensNewTab?: true;
  /** D-345 slice E — a link's address (http or https, made whole against the page), so a step that
   *  saves the file it links to can have the server fetch it first. */
  href?: string;
  /** Slice Z — how a field is found again on a later visit, for a secret kept for it: its `name`,
   *  else its `id` (`name:passwd`, `id:i0118`). Absent for one with neither. */
  field?: string;
  /** Internal loading-field comparison, derived from the observed field and
   * Bridge form context. Never authorizes a click/submission or leaves the store. */
  field_identity?: string;
}

export interface PageOutline {
  record_block?: ReturnType<typeof clippedRecords>;
  page_range?: ReturnType<typeof pageRange>;
  confirmation?: ReturnType<typeof confirmationPrompt>;
  page_message?: ReturnType<typeof pageMessage>;
  entries?: BrowserEntrySnapshot;
  /** The outline: one line per block, cut lines ending `…(bN)`. */
  text: string;
  /** The same lines one by one, as the outline shows them: what an answer's part is made of. */
  shown: string[];
  /** Each cut line in full, by its block number. */
  blocks: Map<string, string>;
  /** Every line, in page order, with the heading it sits under: the same lines as `shown`, by index. */
  lines: OutlineLine[];
  /** Whether the page marks its main content, so the text leaves the rest out. */
  hasMain: boolean;
  /** Slice Y — every control the outline names, in page order. */
  controls: OutlineControl[];
  /** Slice AL — each id a heading carries (on it, or on a part of it), by the line it starts: what a
   *  `find` of `#Work` reads the section of, as the contents name it `[section, read(find: "#Work")]`. */
  headings: Map<string, number>;
}

/** The roles of a control: text a person types into or a choice they make, not words of the page. */
const CONTROL_ROLES = new Set(['button', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'textbox', 'searchbox',
  'combobox', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'tab']);
const ARIA_SELECTION_ROLES = new Set(['columnheader', 'gridcell', 'option', 'row', 'rowheader', 'tab', 'treeitem']);

/** Where keyboard focus is, noted after the element that has it (`data-recued-keyboard-owner`,
 *  `data-recued-focused`): what a `press` without a ref would reach. */
const KEYBOARD_FOCUS_OWNER_NOTE = ' [keyboard focus owner. Use this ref for press]';
const KEYBOARD_FOCUS_NOTE = ' [keyboard focus for press]';
/** A line as the kept read matches it against another read: without where keyboard focus is. Focus
 *  moving is not the page changing. A click focuses the control it clicked, so a match that read the
 *  note answered every click with a change, its line new and gone at once (slice T, 2026-11-28). The
 *  kept read still notes where focus is now. */
const withoutFocusNotes = (text: string): string =>
  text.replaceAll(KEYBOARD_FOCUS_OWNER_NOTE, '').replaceAll(KEYBOARD_FOCUS_NOTE, '');

/** The outline of a read. `nextBlock` numbers the cut lines, so a page read again never reuses a
 *  number that named another line. `firstLine` is the number the first line gets among the page's
 *  kept lines, for a contents link to name the line its section starts at. */
export const outlinePage = (html: string,
  options: { lineChars?: number; nextBlock?: () => string; url?: string; firstLine?: number; region?: boolean } = {}): PageOutline => {
  const lineChars = options.lineChars ?? PAGE_OUTLINE_LINE_CHARS;
  const firstLine = options.firstLine ?? 1;
  let counter = 0;
  const nextBlock = options.nextBlock ?? (() => `b${String(++counter)}`);
  const root = parseInspectHtml(html);
  const hasServerImageMaps = html.includes(' data-recued-server-image-map=');
  const scrollAreaOf = (element: OutlineElement): string => {
    const axis = attr(element, 'data-recued-scroll-area');
    return axis === 'both' ? 'scroll area'
      : axis === 'vertical' || axis === 'horizontal' ? `${axis} scroll area` : '';
  };
  const scrollInsetNote = (element: OutlineElement, kind: 'margin' | 'padding'): string => {
    const insets = (attr(element, 'data-recued-scroll-' + kind) ?? '').split(' ')
      .filter(entry => /^(?:top|right|bottom|left)=-?\d{1,9}(?:\.\d{1,6})?(?:px|%)$/.test(entry));
    return insets.length && insets.length <= 4
      ? 'scroll ' + kind + ' ' + insets.map(entry => entry.replace('=', ' ')).join(', ') : '';
  };
  const scrollbarColorsOf = (node: OutlineElement): string => {
    const palette = attr(node, 'data-recued-scrollbar-colors') ?? '';
    const pair = /^((?:rgba?|color|lab|lch|oklab|oklch)\([\w .,%/+-]+\)) ((?:rgba?|color|lab|lch|oklab|oklch)\([\w .,%/+-]+\))$/.exec(palette);
    return pair && palette.length <= 128 ? ' [scrollbar thumb ' + pair[1] + ', track ' + pair[2] + ']' : '';
  };
  const scrollBehaviorNote = (element: OutlineElement): string => {
    const blocked = (axis: 'x' | 'y') => {
      const value = attr(element, 'data-recued-overscroll-' + axis);
      return value === 'contain' || value === 'none' ? value : undefined;
    };
    const x = blocked('x'), y = blocked('y');
    const chaining = x && x === y ? ' [horizontal and vertical scroll chaining blocked (' + x + ')]'
      : (x ? ' [horizontal scroll chaining blocked (' + x + ')]' : '')
      + (y ? ' [vertical scroll chaining blocked (' + y + ')]' : '');
    const overflowNote = (axis: 'x' | 'y', direction: string) => {
      const overflow = attr(element, 'data-recued-overflow-' + axis);
      return overflow === 'hidden' ? ' [hidden ' + direction + ' overflow allows programmatic scrolling]'
        : overflow === 'clip' ? ' [clipped ' + direction + ' overflow blocks programmatic scrolling]' : '';
    };
    const anchor = attr(element, 'data-recued-scroll-anchor');
    const anchorNote = anchor === 'none' ? ' [browser scroll anchoring disabled]'
      : anchor === 'auto' ? ' [browser scroll anchoring enabled]' : '';
    const remaining = /^(\d+(?:\.\d+)?)px$/.exec(attr(element, 'data-recued-scroll-down-remaining') ?? '')?.[1];
    const remainingNote = remaining === undefined ? '' : ' [' + remaining + ' CSS px of downward scroll remaining]';
    const snap = /^(x|y|inline|block|both)(?: (mandatory|proximity))?$/.exec(attr(element, 'data-recued-scroll-snap') ?? '');
    const axis = snap?.[1] === 'x' ? 'horizontal' : snap?.[1] === 'y' ? 'vertical' : snap?.[1];
    const snapNote = snap ? ' [' + (snap[2] ?? 'proximity') + ' ' + axis + ' scroll snap]' : '';
    const padding = scrollInsetNote(element, 'padding');
    const paddingNote = padding ? ' [' + padding + ']' : '';
    const touch = attr(element, 'data-recued-touch-action');
    const touchNote = /^(?:none|manipulation|(?:pan-(?:x|y|left|right|up|down)|pinch-zoom)(?: (?:pan-(?:x|y|left|right|up|down)|pinch-zoom)){0,2})$/.test(touch ?? '')
      ? ' [CSS touch-action: ' + touch + ']' : '';
    const smoothNote = attr(element, 'data-recued-scroll-behavior') === 'smooth' ? ' [smooth scrolling requested]' : '';
    const gutter = attr(element, 'data-recued-scrollbar-gutter');
    const gutterNote = gutter === 'stable' || gutter === 'stable both-edges' ? ' [CSS scrollbar-gutter ' + gutter + ']' : '';
    const scrollbarNote = attr(element, 'data-recued-scrollbar-width') === 'thin' ? ' [CSS scrollbar-width thin]' : '';
    return chaining + overflowNote('y', 'vertical') + overflowNote('x', 'horizontal')
      + anchorNote + snapNote + paddingNote + touchNote + smoothNote + gutterNote + scrollbarNote + scrollbarColorsOf(element) + remainingNote;
  };
  const focusNoteOf = (element: OutlineElement): string => {
    const declared = attr(element, 'data-recued-autofocus') === 'on' ? ' [autofocus declared]' : '';
    const current = element.attrs['data-recued-keyboard-owner'] === true ? KEYBOARD_FOCUS_OWNER_NOTE
      : element.attrs['data-recued-focused'] === true ? KEYBOARD_FOCUS_NOTE : '';
    const visible = current ? attr(element, 'data-recued-focus-visible') : undefined;
    const focusVisible = visible === 'true' || visible === 'false' ? ' [focus-visible=' + visible + ']' : '';
    const offset = current ? attr(element, 'data-recued-focus-outline-offset') : undefined;
    const outline = /^-?\d{1,6}(?:\.\d{1,6})?px$/.test(offset ?? '') ? ' [CSS focus outline offset ' + offset + ']' : '';
    return declared + current + focusVisible + outline;
  };
  const scopedTarget = options.region && root.children.length === 1 ? root.children[0] : undefined;
  const scopedSvgGroup = scopedTarget?.kind === 'element' && (scopedTarget.tag === 'g' || scopedTarget.tag === 'switch')
    && scopedTarget.attrs['data-recued-scoped-svg-group'] === true ? scopedTarget : undefined;
  const literalScope = scopedTarget?.kind === 'element' && (scopedTarget.tag === 'textarea'
    || Object.hasOwn(scopedTarget.attrs, 'contenteditable') && attr(scopedTarget, 'contenteditable') !== 'false'
    || scopedTarget.tag === 'input' && attr(scopedTarget, 'type')?.toLowerCase() === 'file');
  const verbatimNodes = new WeakSet<OutlineNode>();
  if (html.includes(' data-recued-white-space=')) {
    const visit = (node: OutlineNode, inherited: boolean) => {
      const mode = node.kind === 'element' ? attr(node, 'data-recued-white-space') : undefined;
      const preserve = mode !== undefined ? mode !== 'collapse'
        : node.kind === 'element' && node.tag === 'pre' || inherited;
      if (preserve) verbatimNodes.add(node);
      if (node.kind === 'element') {
        const childInherits = preserve && !['iframe', 'frame', 'object'].includes(node.tag);
        for (const child of node.children) visit(child, childInherits);
      }
    };
    visit(root, false);
  }
  const page = (() => {
    try {
      const url = new URL(options.url ?? '');
      url.hash = '';
      return url.href;
    } catch {
      return undefined;
    }
  })();
  // The Bridge uses root-relative paths for same-origin loaded images. Resolve
  // them against the captured page while its full address is still available.
  const currentImageAddress = (element: OutlineElement): string | undefined => {
    const source = attr(element, 'data-recued-current-src');
    return capturedWebUrl(source, page)?.href ?? source;
  };
  /** `#id` for a link to a part of this same page, else nothing. */
  const sectionOf = (href: string | undefined): string | undefined => {
    if (href === undefined) return undefined;
    if (/^#[^\s#]+$/.test(href)) return href;
    try {
      const url = new URL(href, page);
      const fragment = url.hash;
      url.hash = '';
      return page !== undefined && url.href === page && /^#[^\s#]+$/.test(fragment) ? fragment : undefined;
    } catch {
      return undefined;
    }
  };

  // A field is named by the label that points at it: `<label for="x">` and the field's `id`.
  const labelFor = new Map<string, string>();
  const fieldIds = new Set<string>();
  // Slice Y — a field inside a label with no `for` is named by the label's own words, as a person
  // reads them beside it (`<label>Email <input></label>`): for a step naming it by its text.
  const labelAround = new WeakMap<OutlineElement, string>();
  const labelledField = (node: OutlineElement): boolean => ['input', 'select', 'textarea'].includes(node.tag)
    || node.tag === 'meter' && attr(node, 'value') !== undefined
    || node.tag === 'progress' && attr(node, 'max') !== undefined;
  const labelWords = (node: OutlineNode): string => node.kind === 'text' ? node.text
    : FIELD_TAGS.has(node.tag) || node.tag === 'meter' || node.tag === 'progress' ? '' : joinTexts(node.children.map(labelWords));
  const fieldIn = (node: OutlineNode): OutlineElement | undefined => node.kind !== 'element' ? undefined
    : labelledField(node) ? node
      : node.children.map(fieldIn).find((found) => found !== undefined);
  const index = (node: OutlineNode) => {
    if (node.kind !== 'element') return;
    const id = attr(node, 'id');
    if (node.tag === 'label' && attr(node, 'for')) labelFor.set(attr(node, 'for')!, words(textInside(node)));
    if (node.tag === 'label' && !attr(node, 'for')) {
      const field = fieldIn(node);
      const around = words(labelWords(node));
      if (field !== undefined && around !== '') labelAround.set(field, around);
    }
    if (id && labelledField(node)) fieldIds.add(id);
    node.children.forEach(index);
  };
  index(root);
  const labelFromFor = (node: OutlineElement) => {
    const id = attr(node, 'id');
    return id ? labelFor.get(id) : undefined;
  };

  const rangeRoles = new Set(['slider', 'spinbutton', 'meter', 'progressbar', 'scrollbar', 'separator']);
  const measureReading = (node: OutlineElement): { kind: string; text: string } | undefined => {
    const role = (attr(node, 'role') ?? '').trim().split(/\s+/)[0]!;
    const nativeMeasure = node.tag === 'meter' || node.tag === 'progress';
    const inputType = node.tag === 'input' ? attr(node, 'type')?.toLowerCase() : undefined;
    const kind = nativeMeasure ? node.tag : rangeRoles.has(role) ? role
      : inputType === 'range' ? 'slider' : inputType === 'number' ? 'spinbutton' : undefined;
    if (kind === undefined) return undefined;
    const boundLabel = capturedNativeLabel(node) ?? (labelFromFor(node) ?? labelAround.get(node));
    const name = capturedAriaLabel(node) ?? (boundLabel || undefined) ?? attr(node, 'title');
    const prefix = name ? name + ' = ' : '';
    const valueText = words(attr(node, 'aria-valuetext') ?? '');
    const declaredValue = attr(node, 'aria-valuenow');
    const nativeRange = inputType === 'range' ? attr(node, 'value') : undefined;
    if (nativeRange !== undefined) {
      // Keep scoped range reads available while using the live value instead
      // of the authored ARIA reading. Ordinary range inputs use the field path.
      return valueText || declaredValue !== undefined ? { kind, text: prefix + nativeRange } : undefined;
    }
    const indeterminate = role === 'progressbar' && attr(node, 'data-recued-aria-progress-state') === 'indeterminate';
    if (valueText) return { kind, text: prefix + valueText + (indeterminate ? ' (indeterminate)' : '') };
    const value = nativeMeasure ? attr(node, 'value') : declaredValue;
    if (value !== undefined && (value.trim() === '' || !Number.isFinite(Number(value)))) return undefined;
    const min = attr(node, nativeMeasure ? 'min' : 'aria-valuemin');
    const max = attr(node, nativeMeasure ? 'max' : 'aria-valuemax');
    if (node.tag === 'progress') {
      // A Bridge without native progress capture does not supply a maximum.
      if (max === undefined || !Number.isFinite(Number(max)) || Number(max) <= 0) return undefined;
      return { kind, text: prefix + (value === undefined ? 'indeterminate' : `${value} of ${max}`) };
    }
    if (value === undefined) return indeterminate ? { kind, text: prefix + 'indeterminate' } : undefined;
    const range = min && max && Number.isFinite(Number(min)) && Number.isFinite(Number(max)) ? ` (${min} to ${max})` : '';
    const thresholds = node.tag === 'meter' ? ['low', 'high', 'optimum'].flatMap(key => {
      const limit = attr(node, key);
      return limit !== undefined && limit.trim() && Number.isFinite(Number(limit)) ? [`${key}=${limit}`] : [];
    }) : [];
    let band = '';
    if (thresholds.length === 3) {
      const reading = Number(value), low = Number(attr(node, 'low')), high = Number(attr(node, 'high'));
      band = reading > high ? 'above high threshold' : reading < low ? 'below low threshold'
        : reading === high ? 'at high threshold' : reading === low ? 'at low threshold' : 'within threshold range';
    }
    const region = node.tag === 'meter' ? attr(node, 'data-recued-meter-band') : undefined;
    const preference = /^(?:optimum|suboptimum|even-less-good)$/.test(region ?? '') ? 'native ' + region + ' region' : '';
    const bands = thresholds.length ? ` ${[...thresholds, band, preference].filter(Boolean).join(', ')}` : '';
    return { kind, text: prefix + value + range + bands };
  };

  // D-402 slice G (§4.1) — the row each element sits in: the nearest list item, table row, article or
  // row by its role above it (`li, tr, [role="row"], [role="listitem"], [role="option"],
  // [role="article"], article`, the Bridge's own list, `page-fields.ts`), and what that row shows.
  const rowAbove = new WeakMap<OutlineElement, OutlineElement>();
  const rowsOf = (node: OutlineNode, row: OutlineElement | undefined): void => {
    if (node.kind !== 'element') return;
    if (row !== undefined) rowAbove.set(node, row);
    const isRow = ['li', 'tr', 'article'].includes(node.tag) || ['row', 'listitem', 'option', 'article'].includes(attr(node, 'role') ?? '');
    for (const child of node.children) rowsOf(child, isRow ? node : row);
  };
  rowsOf(root, undefined);
  const rowShows = new WeakMap<OutlineElement, string>();
  const itemOf = (element: OutlineElement): string | undefined => {
    const row = rowAbove.get(element);
    if (row === undefined) return undefined;
    let shows = rowShows.get(row);
    if (shows === undefined) { shows = words(textInside(row)).slice(0, 500); rowShows.set(row, shows); }
    return shows === '' ? undefined : shows;
  };

  // The page's main content: its `main` (or `role="main"`), else its one `article`.
  const elements = (node: OutlineNode): OutlineElement[] => node.kind !== 'element' ? []
    : [node, ...node.children.flatMap(elements)];
  const all = elements(root);
  const struckNodes = new WeakSet<OutlineNode>();
  if (html.includes(' data-recued-text-decoration=')) {
    for (const element of all) {
      if (element.attrs['data-recued-text-decoration'] !== 'line-through') continue;
      struckNodes.add(element);
      for (const child of element.children) if (child.kind === 'text') struckNodes.add(child);
    }
  }
  const textPiece = (node: OutlineNode, text: string): Piece => ({ text,
    ...(verbatimNodes.has(node) ? { verbatim: true } : {}), ...(struckNodes.has(node) ? { struck: true } : {}) });
  // 2026-11-21 (D-402, task P) — the cards a control no row holds sits in: for each kind of card above it that
  // the page shows more than once, the nearest element of that kind (as `closest()` finds it) and what it shows.
  const parentOf = new WeakMap<OutlineElement, OutlineElement>();
  for (const element of all) for (const child of element.children) if (child.kind === 'element') parentOf.set(child, element);
  const ownership = browserListOwnership(all, parentOf);
  const readChildrenOf = (element: OutlineElement) => ownership.children.get(element) ?? element.children;
  const readParentOf = (element: OutlineElement) => ownership.moved.get(element) ?? parentOf.get(element);
  const markedList = (element: OutlineElement) => ownership.lists.has(element) || browserListName(element) !== undefined;
  const parentListOf = (element: OutlineElement): OutlineElement | undefined => {
    for (let parent = readParentOf(element); parent; parent = readParentOf(parent)) {
      if (isBrowserList(parent)) return parent;
    }
    return undefined;
  };
  const listedItem = (element: OutlineElement): boolean => {
    if (element.tag === 'li') return true;
    if (!isBrowserListItem(element)) return false;
    const parent = parentListOf(element);
    return parent !== undefined && markedList(parent);
  };
  // Each kind counted among the elements that carry its test id or its first class, indexed once, as a long
  // page has thousands of elements and an outline is made for every read.
  let carrying: Map<string, OutlineElement[]> | undefined;
  const kindCounts = new Map<string, number>();
  const kindCount = (kind: string): number => {
    let count = kindCounts.get(kind);
    if (count !== undefined) return count;
    if (carrying === undefined) {
      carrying = new Map();
      for (const element of all) {
        const keys = [...(attr(element, 'class') ?? '').split(/\s+/u).filter(Boolean).map((name) => `.${name}`),
          ...(attr(element, 'data-testid') !== undefined ? [`[${attr(element, 'data-testid')!}]`] : [])];
        for (const key of keys) { const list = carrying.get(key) ?? []; list.push(element); carrying.set(key, list); }
      }
    }
    const testid = /\[data-testid="([^"]+)"\]$/u.exec(kind)?.[1];
    const key = testid !== undefined ? `[${testid}]` : `.${kind.split('.')[1] ?? ''}`;
    count = (carrying.get(key) ?? []).filter((element) => isOfCardKind(element, kind)).length;
    kindCounts.set(kind, count);
    return count;
  };
  const cardsOf = (element: OutlineElement): Record<string, string> | undefined => {
    if (rowAbove.get(element) !== undefined) return undefined;
    const above: OutlineElement[] = [];
    for (let up = parentOf.get(element); up !== undefined; up = parentOf.get(up)) above.push(up);
    const cards: Record<string, string> = {};
    for (const kind of new Set(above.map(cardKindOf).filter((one): one is string => one !== undefined))) {
      if (kindCount(kind) < 2) continue;
      const card = above.find((up) => isOfCardKind(up, kind))!;
      let shows = rowShows.get(card);
      if (shows === undefined) { shows = words(textInside(card)).slice(0, 500); rowShows.set(card, shows); }
      if (shows !== '') cards[kind] = shows;
    }
    return Object.keys(cards).length > 0 ? cards : undefined;
  };
  const controlScope = browserControlScope(root);
  let severalRecordBlocks = false;
  const disclosureGroupKeys = new Map<string, Set<string>>();
  const openDisclosures = new Map<string, string | null>();
  const declaredDisclosureGroup = (node: OutlineElement) => {
    const name = node.tag === 'details' ? attr(node, 'name') : undefined;
    const key = attr(node, 'data-recued-disclosure-group');
    return name && key && /^disclosure-[1-9]\d*$/.test(key) ? { name, key } : undefined;
  };
  if (html.includes(' data-recued-disclosure-group=')) {
    for (const node of controlScope.nodes) {
      const group = declaredDisclosureGroup(node);
      if (!group) continue;
      const keys = disclosureGroupKeys.get(group.name) ?? new Set<string>();
      keys.add(group.key);
      disclosureGroupKeys.set(group.name, keys);
      const summary = defaultDisclosure(node) ? node : node.children.find((child): child is OutlineElement =>
        child.kind === 'element' && child.tag === 'summary' && attr(child, 'data-recued-summary-expanded') !== undefined);
      if (summary && attr(summary, 'data-recued-summary-expanded') === 'true') {
        const title = defaultDisclosure(summary) ? 'Details'
          : words(capturedAriaLabel(summary) || textInside(summary) || attr(summary, 'title') || '');
        if (title && title.length <= 80) openDisclosures.set(group.key, openDisclosures.has(group.key) ? null : title);
      }
    }
  }
  const disclosureGroupNote = (node: OutlineElement): string => {
    if (!disclosureGroupKeys.size || attr(node, 'data-recued-summary-expanded') === undefined) return '';
    const panel = node.tag === 'details' ? node : node.tag === 'summary' ? controlScope.parents.get(node) : undefined;
    if (panel?.tag !== 'details') return '';
    const group = declaredDisclosureGroup(panel);
    if (!group) return attr(panel, 'name') ? '' : ' [independent disclosure]';
    const scope = (disclosureGroupKeys.get(group.name)?.size ?? 0) > 1 ? `, group ${group.key.slice('disclosure-'.length)}` : '';
    const closes = attr(node, 'data-recued-summary-expanded') === 'false' ? openDisclosures.get(group.key) : undefined;
    return ` [exclusive group ${JSON.stringify(group.name)}${scope}${closes ? ', opening closes ' + JSON.stringify(closes) : ''}]`;
  };
  const tableCellHeaders = html.includes(' headers=') ? declaredTableCellHeaders(controlScope.allowed, parentOf) : undefined;
  const headerAlias = (cell: OutlineElement) => cell.tag === 'th' ? attr(cell, 'abbr') : undefined;
  const headerNote = (cell: OutlineElement) => {
    const headers = tableCellHeaders?.get(cell);
    return headers ? `[headers ${headers.join(' / ')}]` : undefined;
  };
  const inPageDocument = (element: OutlineElement): boolean => {
    for (let at = controlScope.parents.get(element); at !== undefined; at = controlScope.parents.get(at)) {
      if (at.tag === 'iframe' || at.tag === 'frame' || at.tag === 'object') return false;
    }
    return true;
  };
  const pagePolicyRoot = root.children.find((node): node is OutlineElement => node.kind === 'element'
    && attr(node, 'data-recued-document-referrer-policy') !== undefined);
  const pageReferrer = pagePolicyRoot && attr(pagePolicyRoot, 'data-recued-document-referrer-policy');
  const mixedReferrers = pageReferrer !== undefined && [...controlScope.allowed].some(node => {
    const override = attr(node, 'data-recued-link-referrer-policy');
    return override !== undefined && override !== pageReferrer && inPageDocument(node);
  });
  const fragmentHeadings = new Map<string, OutlineElement | null>();
  if (html.includes(' data-recued-fragment-name=')) {
    for (const node of controlScope.allowed) {
      const name = attr(node, 'data-recued-fragment-name');
      if (name && inPageDocument(node) && headingLevelOf(node) !== undefined) {
        fragmentHeadings.set(name, fragmentHeadings.has(name) ? null : node);
      }
    }
  }
  const fragmentTarget = (source: OutlineElement, fragment: string): OutlineElement | undefined => {
    if (!inPageDocument(source)) return undefined;
    const nativeTarget = attr(source, 'data-recued-fragment-target');
    let target: OutlineElement | null | undefined;
    if (nativeTarget !== undefined) {
      // The Bridge can resolve a native target that is hidden or beyond the capture.
      // That outcome must take precedence over any other id still visible here.
      if (nativeTarget.startsWith('name:')) return fragmentHeadings.get(nativeTarget.slice(5)) ?? undefined;
      if (nativeTarget.startsWith('id:')) target = controlScope.ids.get(nativeTarget.slice(3));
    } else {
      const id = fragment.slice(1);
      let decoded = id;
      try { decoded = decodeURIComponent(id); } catch { /* The literal fragment may still match. */ }
      const literal = controlScope.ids.get(id), decodedTarget = controlScope.ids.get(decoded);
      if (literal !== undefined && decodedTarget !== undefined && literal !== decodedTarget) return undefined;
      target = literal ?? decodedTarget;
    }
    return target && target !== source && !Object.hasOwn(target.attrs, 'data-recued-id-unaddressable')
      && inPageDocument(target) ? target : undefined;
  };
  const readTargetOf = (element: OutlineElement): string | undefined => {
    const ref = attr(element, 'ref');
    if (ref !== undefined && /^e[1-9]\d{0,8}$/.test(ref)) return `ref: ${JSON.stringify(ref)}`;
    const id = element.attrs.id;
    if (typeof id !== 'string' || id === '' || controlScope.ids.get(id) !== element
        || Object.hasOwn(element.attrs, 'data-recued-id-unaddressable') || !inPageDocument(element)) return undefined;
    const selector = /^[A-Za-z_][\w-]*$/.test(id) ? `#${id}`
      : `[id="${id.replace(/["\\\s\x00-\x1f\x7f]/g, char => '\\' + char.charCodeAt(0).toString(16) + ' ')}"]`;
    return selector.length <= 1_000 ? `selector: ${JSON.stringify(selector)}` : undefined;
  };
  const scrollLandmarks = new Map<OutlineElement, string | null>();
  if (html.includes(' data-recued-scroll-area=')) {
    for (const node of controlScope.allowed) {
      const role = attr(node, 'role')?.trim().split(/\s+/, 1)[0];
      if (!(role === 'navigation' || role === 'tree' || !role && node.tag === 'nav') || !inPageDocument(node)) continue;
      const name = words(capturedAriaLabel(node) ?? '');
      if (!name || name.length > 120) continue;
      for (let scope = parentOf.get(node); scope; scope = parentOf.get(scope)) {
        if (!scrollAreaOf(scope)) continue;
        scrollLandmarks.set(scope, scrollLandmarks.has(scope) ? null : name);
        break;
      }
    }
  }
  const detailsBySource = new Map<string, { targets: string[]; name: string }>();
  const relationSourceLines = new Map<number, string[]>();
  const detailsTargets = new Map<string, OutlineElement | null>();
  const detailAnnotations = new Map<OutlineElement, OutlineElement>();
  const detailNames = new Map<OutlineElement, Set<string>>();
  const renderedDetailAnnotations = new WeakMap<OutlineElement, number>();
  const detailRef = /^e[1-9]\d{0,8}$/;
  if (html.includes(' data-recued-details-refs=')) {
    for (const node of controlScope.allowed) {
      const ref = attr(node, 'data-recued-details-target');
      if (ref && detailRef.test(ref)) detailsTargets.set(ref, detailsTargets.has(ref) ? null : node);
    }
    const nameCounts = new Map<string, number>();
    for (const source of controlScope.allowed) {
      const ref = attr(source, 'ref');
      const linked = attr(source, 'data-recued-details-refs');
      if (!ref || !detailRef.test(ref) || !linked) continue;
      const targets = [...new Set(linked.split(' ').filter(target => target !== ref && detailRef.test(target)))].slice(0, 16);
      if (targets.length === 0) continue;
      const nativeLabel = capturedNativeLabel(source) ?? (labelFromFor(source) ?? labelAround.get(source));
      const name = words(capturedAriaLabel(source) || nativeLabel
        || attr(source, 'placeholder') || attr(source, 'title') || ref).slice(0, 80) || ref;
      detailsBySource.set(ref, { targets, name });
      nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
    }
    for (const [ref, source] of detailsBySource) {
      if ((nameCounts.get(source.name) ?? 0) > 1) source.name += ` (${ref})`;
      for (const targetRef of source.targets) {
        const target = detailsTargets.get(targetRef);
        if (!target) continue;
        let annotation = detailAnnotations.get(target);
        if (!annotation) {
          annotation = elements(target).find(node => headingLevelOf(node) !== undefined && controlScope.allowed.has(node)) ?? target;
          detailAnnotations.set(target, annotation);
        }
        const names = detailNames.get(annotation) ?? new Set<string>();
        names.add(source.name);
        detailNames.set(annotation, names);
      }
    }
  }
  const detailsFor = (element: OutlineElement): string | undefined => {
    const names = detailNames.get(element);
    return names ? [...names].slice(0, 3).join(', ') : undefined;
  };
  const controlsBySource = new Map<string, { targets: string[]; name: string }>();
  const controlledTargets = new Map<string, OutlineElement | null>();
  const controllerNames = new Map<OutlineElement, Set<string>>();
  if (html.includes(' data-recued-controls-refs=')) {
    const nameCounts = new Map<string, number>();
    for (const node of controlScope.allowed) {
      const targetRef = attr(node, 'data-recued-controls-target');
      if (targetRef && detailRef.test(targetRef)) {
        controlledTargets.set(targetRef, controlledTargets.has(targetRef) ? null : node);
      }
      const ref = attr(node, 'ref'), linked = attr(node, 'data-recued-controls-refs');
      if (!ref || !detailRef.test(ref) || !linked) continue;
      const targets = [...new Set(linked.split(' ').filter(target => target !== ref && detailRef.test(target)))].slice(0, 16);
      if (targets.length === 0) continue;
      const name = words(capturedAriaLabel(node) || capturedNativeLabel(node) || textInside(node)
        || capturedButtonCaption(node) || nameInside(node) || attr(node, 'title') || ref).slice(0, 80) || ref;
      controlsBySource.set(ref, { targets, name });
      nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
    }
    for (const [ref, source] of controlsBySource) {
      if ((nameCounts.get(source.name) ?? 0) > 1) source.name += ` (${ref})`;
      for (const targetRef of source.targets) {
        const target = controlledTargets.get(targetRef);
        if (!target) continue;
        const names = controllerNames.get(target) ?? new Set<string>();
        if (names.size < 3) names.add(source.name);
        controllerNames.set(target, names);
      }
    }
  }
  const articles = all.filter((element) => element.tag === 'article');
  const mainElement = all.find((element) => element.tag === 'main' || attr(element, 'role') === 'main')
    ?? (articles.length === 1 ? articles[0] : undefined);
  const landmarks = new WeakMap<OutlineElement, NonNullable<OutlineControl['landmark']>>();
  for (const node of controlScope.nodes) {
    const parent = controlScope.parents.get(node);
    const inherited = parent ? landmarks.get(parent) : undefined;
    const role = attr(node, 'role')?.split(/\s+/)[0];
    const landmark = node === controlScope.modal || inherited === 'dialog' ? 'dialog'
      : ['nav', 'header', 'footer', 'aside'].includes(node.tag)
        || ['navigation', 'banner', 'contentinfo', 'complementary'].includes(role ?? '') ? 'navigation'
        : node === mainElement ? 'main' : inherited;
    if (landmark) landmarks.set(node, landmark);
  }
  let inMain = mainElement === undefined;

  const out: PageOutline = { text: '', shown: [], blocks: new Map(), lines: [], hasMain: mainElement !== undefined, controls: [],
    headings: new Map() };
  const rendered: string[] = [];
  const multiSelectable = (node: OutlineElement): 'true' | 'false' | undefined => {
    const role = attr(node, 'role')?.trim().split(/\s+/, 1)[0];
    if (!role || !/^(?:grid|listbox|tablist|tree|treegrid)$/.test(role) || !controlScope.allowed.has(node)) return undefined;
    const mode = attr(node, 'aria-multiselectable');
    return mode === 'true' || mode === 'false' ? mode : undefined;
  };
  let tableSummaries = 0;
  const compactTableRows = new WeakSet<OutlineElement>();
  let heading: string | undefined;
  /** The line each heading's ids start, for a contents link to name: `#History` → 68. */
  const headingLines = new Map<string, number>();
  const headingCounts = new Map<string, number>();
  const resolveDestinationLines: Array<() => void> = [];
  const elementRanges = new WeakMap<OutlineElement, BrowserReadRange>();
  // D-335 slice U — a dialog that blocks the page (shown as a modal one, or marked aria-modal): the
  // outline's first line says it is open and where, since a model reading from the top would
  // otherwise try what is behind it. The line is kept first, so every number after it holds, and
  // written once the walk has reached the dialog. A read of one part leaves it to the whole page's.
  // 2026-11-22 — or what the Bridge found covering the page though the page marks it hidden (`data-recued-cover`).
  const modal = firstLine === 1 ? controlScope.modal ?? all.find((element) => element.attrs.modal !== undefined || attr(element, 'aria-modal') === 'true'
    || Object.hasOwn(element.attrs, 'data-recued-cover'))
    : undefined;
  // Under Google's vignette ad, its own note names the cover (`pageCoveredByAd`): no line for it here.
  const noted = modal !== undefined && !(Object.hasOwn(modal.attrs, 'data-recued-cover') && pageCoveredByAd(options.url ?? ''));
  if (noted) {
    rendered.push('');
    out.lines.push({ text: '', plain: '', heading: undefined, block: undefined, main: true });
  }
  const sourceLines = new WeakMap<OutlineElement, number>();
  const reached = (element: OutlineElement) => {
    if (!sourceLines.has(element)) sourceLines.set(element, firstLine + out.lines.length);
  };
  const rememberElementRange = (element: OutlineElement, start: number) => {
    if (out.lines.length > start && (element === modal || typeof element.attrs.id === 'string'
      || detailAnnotations.has(element)
      || controllerNames.has(element)
      || element.tag === 'dd' && typeof element.attrs['data-recued-description-group'] === 'string')) {
      elementRanges.set(element, { from: firstLine + start, to: firstLine + out.lines.length - 1 });
    }
  };

  const roleDescriptionOf = (node: OutlineElement): string => {
    const value = words(attr(node, 'aria-roledescription') ?? '');
    return value && value.length <= Math.min(120, lineChars) ? `role description ${JSON.stringify(value)}` : '';
  };
  const physicalObjectPosition = (position: string): string => {
    const edges = /^(0%|50%|100%) (0%|50%|100%)$/.exec(position);
    return edges ? ['left', 'center', 'right'][parseInt(edges[1]!, 10) / 50]
      + ' ' + ['top', 'center', 'bottom'][parseInt(edges[2]!, 10) / 50] : position;
  };
  const imageAppearanceNote = (node: OutlineElement): string => {
    const filter = attr(node, 'data-recued-image-filter');
    const filterNote = filter && filter.length <= 160 && !/\burl\s*\(/i.test(filter) ? 'CSS image filter ' + filter : '';
    const axes = attr(node, 'data-recued-image-mirroring');
    const mirroring = axes === 'horizontal' ? 'CSS scale mirrors horizontally' : axes === 'vertical' ? 'CSS scale mirrors vertically'
      : axes === 'both' ? 'CSS scale mirrors horizontally and vertically' : '';
    const rotation = attr(node, 'data-recued-image-rotation') ?? '';
    const rotateNote = /^(?:z )?-?\d+(?:\.\d+)?deg$/.test(rotation) && rotation.length <= 24 ? 'CSS rotate ' + rotation : '';
    return [filterNote, mirroring, rotateNote].filter(Boolean).join(', ');
  };
  const imageObservationNote = (node: OutlineElement): string => {
    if (node.tag !== 'img' && node.tag !== 'canvas' || !controlScope.allowed.has(node)) return '';
    const rendering = attr(node, 'data-recued-image-rendering');
    const renderingNote = rendering === 'pixelated' || rendering === 'crisp-edges' ? ' [CSS image-rendering: ' + rendering + ']' : '';
    if (node.tag === 'canvas') return renderingNote;
    const priority = attr(node, 'data-recued-image-fetch-priority');
    const priorityNote = priority === 'high' || priority === 'low' ? ' [fetch priority hint ' + priority + ']' : '';
    const decode = attr(node, 'data-recued-image-decoding');
    const decodeNote = decode === 'async' ? ' [asynchronous decoding requested]'
      : decode === 'sync' ? ' [synchronous decoding requested]' : '';
    const loading = attr(node, 'data-recued-image-loading');
    const loadingNote = loading === 'lazy' || loading === 'eager' ? ' [native ' + loading + ' loading requested]' : '';
    const cors = attr(node, 'data-recued-image-cors');
    const corsNote = cors === 'anonymous' || cors === 'use-credentials' ? ' [image CORS mode ' + cors + ']' : '';
    const referrer = attr(node, 'data-recued-image-referrer-policy');
    const referrerNote = referrer ? ' [image referrer policy ' + referrer + ']' : '';
    const appearance = imageAppearanceNote(node);
    const sourceCrop = attr(node, 'data-recued-image-view-box') ?? '';
    const crop = sourceCrop.length <= 120 && /^(?:inset|rect|xywh)\([^<>]+\)$/.test(sourceCrop)
      ? ' [CSS source crop ' + sourceCrop + ']' : '';
    const dragNote = attr(node, 'data-recued-image-drag-policy') === 'css-none' ? ' [CSS disables native image dragging]' : '';
    const map = attr(node, 'data-recued-client-map') ?? '';
    const clientMap = /^#[a-zA-Z][a-zA-Z0-9_.:\-]{0,119}$/.test(map) ? ' [client-side image map ' + map + ']' : '';
    const valign = attr(node, 'data-recued-image-vertical-align');
    const alignment = /^(?:middle|text-top|text-bottom|top|bottom|sub|super)$/.test(valign ?? '')
      ? ' [CSS vertical-align ' + valign + ']' : '';
    const preferences = priorityNote + decodeNote + loadingNote + renderingNote + corsNote + referrerNote + dragNote
      + (appearance ? ' [' + appearance + ']' : '') + crop + clientMap + alignment;
    const state = attr(node, 'data-recued-image-state');
    if (state === 'pending') return ' [image load pending]' + preferences;
    if (state === 'failed') return ' [image load failed]' + preferences;
    const size = attr(node, 'data-recued-image-intrinsic-size') ?? '';
    const layout = attr(node, 'data-recued-image-layout-size') ?? '';
    const intrinsic = /^[1-9]\d{0,8}×[1-9]\d{0,8}$/.test(size) ? ` [intrinsic size ${size} CSS px]` : '';
    const layoutSize = /^[1-9]\d{0,8}×[1-9]\d{0,8}$/.test(layout) ? ` [image layout size ${layout} CSS px]` : '';
    const fit = attr(node, 'data-recued-object-fit') ?? '';
    if (!/^(?:contain|cover|none|scale-down)$/.test(fit)) return intrinsic + layoutSize + preferences;
    const anchor = physicalObjectPosition(attr(node, 'data-recued-object-position') ?? '');
    return ` [object fit ${fit}${anchor ? `, object position ${anchor}` : ''}]` + intrinsic + layoutSize + preferences;
  };
  const addressAnnotation = (label: string, address: string | undefined, max = 200): string => !address ? ''
    : address.length <= Math.min(max, lineChars) ? label + ' ' + address : label + ' in scoped HTML';
  const backgroundAddressNote = (node: OutlineElement): string => {
    const single = attr(node, 'data-recued-background-image');
    const encoded = attr(node, 'data-recued-background-image-layers');
    if (!single && !encoded) return '';
    const name = words(capturedAriaLabel(node) ?? '').slice(0, 100);
    if (!name) return '';
    const label = 'image ' + JSON.stringify(name) + ', ';
    if (single) {
      const size = attr(node, 'data-recued-background-sizing');
      const sizing = size === 'cover' || size === 'contain' ? ', CSS background-size ' + size : '';
      const repeat = attr(node, 'data-recued-background-repeat');
      const tiling = /^(?:repeat-[xy]|(?:no-repeat|repeat|round|space)(?: (?:no-repeat|repeat|round|space))?)$/.test(repeat ?? '')
        ? ', CSS background-repeat ' + repeat : '';
      const attachment = attr(node, 'data-recued-background-attachment');
      const placement = attachment === 'fixed' || attachment === 'local' ? ', CSS background-attachment ' + attachment : '';
      const position = attr(node, 'data-recued-background-position') ?? '';
      const anchor = position.length <= 80 && /^-?\d+(?:\.\d+)?(?:px|%) -?\d+(?:\.\d+)?(?:px|%)$/.test(position)
        ? ', CSS background-position ' + physicalObjectPosition(position) : '';
      return label + addressAnnotation('background image address', single, 160) + sizing + tiling + placement + anchor;
    }
    if (!encoded || encoded.length > 2_000) return '';
    let layers: unknown;
    try { layers = JSON.parse(encoded); } catch { return ''; }
    if (!Array.isArray(layers) || layers.length < 2 || layers.length > 8) return '';
    const notes = layers.flatMap((address, index) => typeof address === 'string'
      ? [addressAnnotation('background layer ' + (index + 1) + ' address', address, 160)] : []);
    return notes.length ? label + notes.join(', ') : '';
  };
  const documentLinkNotes = (node: OutlineElement, relation: 'language-alternates' | 'feeds' | 'media-alternates'): string[] => {
    const encoded = node.attrs['data-recued-document-' + relation];
    if (typeof encoded !== 'string' || encoded.length > 2_000) return [];
    let alternates: unknown;
    try { alternates = JSON.parse(encoded); } catch { return []; }
    if (!Array.isArray(alternates) || alternates.length > 8) return [];
    const notes: string[] = [];
    for (const alternate of alternates) {
      if (typeof alternate?.address !== 'string') continue;
      if (relation === 'language-alternates' && typeof alternate.language === 'string'
        && /^[a-z]{1,8}(?:-[a-z\d]{1,8})*$/i.test(alternate.language)) {
        notes.push(addressAnnotation('declared language alternate ' + alternate.language, alternate.address));
      }
      if (relation === 'feeds' && (alternate.kind === 'rss' || alternate.kind === 'atom')) {
        notes.push(addressAnnotation('declared ' + alternate.kind.toUpperCase() + ' feed', alternate.address));
      }
      if (relation === 'media-alternates' && typeof alternate.media === 'string' && alternate.media.length <= 120) {
        notes.push(addressAnnotation('declared alternate with matching media query', alternate.address));
      }
    }
    return notes;
  };
  const addressNotesOf = (node: OutlineElement): string => {
    const description = attr(node, 'data-recued-document-description');
    const indexing = attr(node, 'data-recued-document-indexing');
    const compatibility = attr(node, 'data-recued-document-compat-mode');
    const restoration = attr(node, 'data-recued-document-scroll-restoration');
    const designMode = attr(node, 'data-recued-document-design-mode');
    const mediaType = attr(node, 'data-recued-document-content-type') ?? '';
    return [
      /^[a-z][a-z\d.+-]{0,31}\/[a-z\d][a-z\d.+-]{0,47}$/i.test(mediaType) ? 'document content type ' + mediaType : '',
      compatibility === 'BackCompat' || compatibility === 'CSS1Compat' ? 'document compatibility ' + compatibility : '',
      restoration === 'auto' || restoration === 'manual' ? 'history scroll restoration ' + restoration : '',
      designMode === 'on' || designMode === 'off' ? 'document design mode ' + designMode : '',
      addressAnnotation('declared document description', description ? JSON.stringify(description) : undefined, 220),
      indexing === 'index' || indexing === 'noindex' ? 'declared document indexing ' + indexing : '',
      addressAnnotation('quotation source', attr(node, 'data-recued-quote-source')),
      addressAnnotation(node.tag === 'ins' ? 'insertion source' : 'deletion source', attr(node, 'data-recued-edit-source')),
      addressAnnotation('canonical address', attr(node, 'data-recued-canonical-address')),
      addressAnnotation('declared previous page', attr(node, 'data-recued-previous-page')),
      addressAnnotation('declared next page', attr(node, 'data-recued-next-page')),
      addressAnnotation('declared document help', attr(node, 'data-recued-help-address')),
      addressAnnotation('declared document license', attr(node, 'data-recued-license-address')),
      addressAnnotation('declared document author', attr(node, 'data-recued-author-address')),
      addressAnnotation('declared web app manifest', attr(node, 'data-recued-manifest-address')),
      addressAnnotation('declared privacy policy', attr(node, 'data-recued-privacy-policy-address')),
      addressAnnotation('declared terms of service', attr(node, 'data-recued-terms-of-service-address')),
      addressAnnotation('declared OpenSearch descriptor', attr(node, 'data-recued-opensearch-address')),
      addressAnnotation('matching document theme color', attr(node, 'data-recued-document-theme-color'), 96),
      ...documentLinkNotes(node, 'language-alternates'),
      ...documentLinkNotes(node, 'feeds'),
      ...documentLinkNotes(node, 'media-alternates'),
      backgroundAddressNote(node),
    ].filter(Boolean).map(note => '[' + note + ']').join(' ');
  };
  const markAddresses = (node: OutlineElement, pieces: Piece[]) => {
    const annotation = addressNotesOf(node);
    if (annotation) pieces.push({ text: '', plain: '', annotation: annotation + ' ' });
  };
  const textSelectionPolicyNote = (node: OutlineElement): string =>
    attr(node, 'data-recued-text-selection') === 'none' ? ' [CSS user-select: none]' : '';
  const markTextSelectionPolicy = (node: OutlineElement, pieces: Piece[]) => {
    const annotation = textSelectionPolicyNote(node);
    if (annotation) pieces.push({ text: '', plain: '', annotation });
  };
  const nativeAccent = (node: OutlineElement): string => {
    const color = controlScope.allowed.has(node) ? attr(node, 'data-recued-native-accent') : undefined;
    return color ? 'native accent color ' + color : '';
  };
  const formResetDescription = (value: string): string => {
    if (value === '') return 'form reset sets an empty value';
    const quoted = JSON.stringify(value);
    return quoted.length <= 160 && words(quoted) === quoted ? 'form reset value ' + quoted : 'form reset value in scoped HTML';
  };
  const regionLayoutNote = (node: OutlineElement): string => {
    const fixed = attr(node, 'data-recued-layout-position') === 'fixed' ? 'CSS position fixed' : '';
    const scheme = attr(node, 'data-recued-color-scheme');
    const color = /^(?:light|dark)(?: (?:light|dark))?(?: only)?$/.test(scheme ?? '') ? 'CSS color-scheme ' + scheme : '';
    const ratio = attr(node, 'data-recued-aspect-ratio') ?? '';
    const aspect = ratio.length <= 40 && /^(?:auto )?\d+(?:\.\d+)? \/ \d+(?:\.\d+)?$/.test(ratio) ? 'CSS aspect-ratio ' + ratio : '';
    const wrap = attr(node, 'data-recued-overflow-wrap');
    const flow = wrap === 'anywhere' || wrap === 'break-word' ? 'CSS overflow-wrap ' + wrap : '';
    const hyphens = attr(node, 'data-recued-hyphens');
    const hyphenation = hyphens === 'none' || hyphens === 'auto' ? 'CSS hyphens ' + hyphens : '';
    const lastLine = attr(node, 'data-recued-text-align-last');
    const alignLast = /^(?:left|right|center|justify|start|end)$/.test(lastLine ?? '') ? 'CSS text-align-last ' + lastLine : '';
    const alignment = attr(node, 'data-recued-physical-text-align');
    const align = /^(?:left|right|center|justify)$/.test(alignment ?? '')
      ? (alignLast ? 'default physical text alignment ' : 'physical text alignment ') + alignment : '';
    const wordBreak = attr(node, 'data-recued-word-break');
    const breaking = wordBreak === 'keep-all' || wordBreak === 'break-all' ? 'CSS word-break ' + wordBreak : '';
    const orientation = attr(node, 'data-recued-text-orientation');
    const verticalText = orientation === 'upright' || orientation === 'sideways' ? 'CSS text-orientation ' + orientation : '';
    const language = attr(node, 'data-recued-inherited-language');
    const inherited = language && /^[a-z]{1,8}(?:-[a-z\d]{1,8})*$/i.test(language) ? 'inherited language ' + language : '';
    const direction = attr(node, 'data-recued-layout-direction');
    const htmlDirection = attr(node, 'data-recued-text-direction');
    const directions = { ltr: 'ltr (left to right)', rtl: 'rtl (right to left)' };
    const layoutDirection = direction === 'rtl' || direction === 'ltr' ? 'CSS layout direction ' + directions[direction] : '';
    const semanticDirection = layoutDirection && (htmlDirection === 'rtl' || htmlDirection === 'ltr')
      ? 'HTML direction ' + directions[htmlDirection] : '';
    const wrapStyle = attr(node, 'data-recued-text-wrap-style');
    const wrapping = wrapStyle === 'balance' ? 'balances text across lines'
      : wrapStyle === 'pretty' || wrapStyle === 'stable' ? 'CSS text-wrap-style ' + wrapStyle : '';
    const breakInside = attr(node, 'data-recued-break-inside');
    const fragmentation = breakInside === 'avoid-column' ? 'prefers to stay together within a column'
      : breakInside === 'avoid' || breakInside === 'avoid-page' ? 'CSS break-inside ' + breakInside : '';
    const deferred = attr(node, 'data-recued-rendering-deferred') === 'true' ? 'contents currently deferred by CSS' : '';
    const preservesSpaces = attr(node, 'data-recued-break-spaces') === 'break-spaces' ? 'CSS break-spaces wraps at preserved spaces' : '';
    const textIndent = attr(node, 'data-recued-text-indent') ?? '';
    const indent = textIndent.length <= 32 && /^-?\d+(?:\.\d+)?(?:px|%)$/.test(textIndent) ? 'CSS first-line indent ' + textIndent : '';
    const float = attr(node, 'data-recued-css-float');
    const floatNote = /^(?:left|right|inline-start|inline-end)$/.test(float ?? '') ? 'CSS float ' + float : '';
    const flexWrap = attr(node, 'data-recued-flex-wrap');
    const flexNote = flexWrap === 'wrap' || flexWrap === 'wrap-reverse' ? 'CSS flex-wrap ' + flexWrap : '';
    const gridFlow = attr(node, 'data-recued-grid-auto-flow');
    const dense = /^(?:(?:row|column) )?dense$/.test(gridFlow ?? '') ? 'CSS grid auto-placement ' + gridFlow : '';
    const digits = attr(node, 'data-recued-font-variant-numeric') === 'tabular-nums' ? 'CSS tabular numerals (tabular-nums)' : '';
    const blur = attr(node, 'data-recued-backdrop-blur');
    const blurNote = /^\d{1,6}(?:\.\d{1,6})?px$/.test(blur ?? '') ? 'CSS backdrop blur ' + blur : '';
    const origin = attr(node, 'data-recued-transform-origin');
    const pivot = /^-?\d{1,8}(?:\.\d{1,6})?px -?\d{1,8}(?:\.\d{1,6})?px$/.test(origin ?? '') ? 'CSS transform-origin ' + origin : '';
    const resize = attr(node, 'data-recued-resize-axis');
    const resizeNote = resize === 'both' ? 'resizes in both directions'
      : resize === 'horizontal' || resize === 'vertical' ? 'resizes ' + resize + ' only' : '';
    const zoom = attr(node, 'data-recued-effective-zoom');
    const zoomNote = /^\d{1,2}(?:\.\d{1,4})?$/.test(zoom ?? '') ? 'CSS zoom ' + zoom + '×' : '';
    const isolation = attr(node, 'data-recued-stacking-isolation') === 'isolate' ? 'CSS isolation creates a stacking context' : '';
    const clipMargin = attr(node, 'data-recued-overflow-clip-margin');
    const clipNote = /^(?:(?:border|padding|content)-box )?\d{1,6}(?:\.\d{1,6})?px$/.test(clipMargin ?? '')
      ? 'CSS overflow clip margin ' + clipMargin : '';
    const subgrid = attr(node, 'data-recued-subgrid-axes');
    const subgridNote = /^(?:columns|rows|columns and rows)$/.test(subgrid ?? '') ? 'CSS subgrid ' + subgrid : '';
    const container = attr(node, 'data-recued-container-type');
    const containerNote = container === 'inline-size' || container === 'size' ? 'CSS container-type ' + container : '';
    const paint = attr(node, 'data-recued-paint-containment') === 'paint' ? 'CSS paint containment' : '';
    const flowRoot = attr(node, 'data-recued-flow-root') === 'flow-root' ? 'CSS display flow-root' : '';
    const area = attr(node, 'data-recued-anchor-position-area');
    const anchorNote = /^(?:top|bottom|left|right|block-start|block-end|inline-start|inline-end)$/.test(area ?? '')
      ? 'CSS anchor position-area ' + area : '';
    const blend = attr(node, 'data-recued-blend-mode') ?? '';
    const blendNote = blend !== 'normal' && /^[a-z][a-z-]{2,23}$/.test(blend) ? 'CSS mix-blend-mode ' + blend : '';
    const justify = attr(node, 'data-recued-justify-content');
    const distribution = /^(?:space-between|space-around|space-evenly)$/.test(justify ?? '') ? 'CSS justify-content ' + justify : '';
    const backface = attr(node, 'data-recued-backface-visibility') === 'hidden' ? 'CSS backface-visibility hidden' : '';
    const mask = attr(node, 'data-recued-mask-image') === 'present' ? 'CSS mask image applied' : '';
    const backgroundClip = attr(node, 'data-recued-background-clip') === 'text' ? 'CSS background-clip text' : '';
    const originBox = attr(node, 'data-recued-background-origin');
    const backgroundOrigin = /^(?:content|border)-box$/.test(originBox ?? '') ? 'CSS background-origin ' + originBox : '';
    const borderImage = attr(node, 'data-recued-border-image') === 'present' ? 'CSS border image configured' : '';
    const clipShape = attr(node, 'data-recued-clip-path-shape');
    const clipping = BASIC_SHAPE_KIND.test(clipShape ?? '') ? 'CSS clip-path ' + clipShape : '';
    const contour = attr(node, 'data-recued-shape-outside');
    const floatShape = BASIC_SHAPE_KIND.test(contour ?? '') ? 'CSS shape-outside ' + contour : '';
    const fillColumns = attr(node, 'data-recued-column-fill');
    const columnFill = /^(?:auto|balance-all)$/.test(fillColumns ?? '') ? 'CSS column-fill ' + fillColumns : '';
    const autoRows = attr(node, 'data-recued-grid-auto-rows');
    const implicitRows = /^\d{1,6}(?:\.\d{1,6})?px$/.test(autoRows ?? '') ? 'CSS grid-auto-rows ' + autoRows : '';
    const caps = attr(node, 'data-recued-font-variant-caps');
    const fontCaps = /^(?:(?:all-)?(?:small|petite)-caps|unicase|titling-caps)$/.test(caps ?? '') ? 'CSS font-variant-caps ' + caps : '';
    const offset = attr(node, 'data-recued-underline-offset');
    const underline = /^-?\d{1,6}(?:\.\d{1,6})?(?:px|%)$/.test(offset ?? '') ? 'CSS underline offset ' + offset : '';
    const itemsAlignment = attr(node, 'data-recued-align-items');
    const itemAlign = /^(?:(?:safe |unsafe )?(?:center|start|end|flex-start|flex-end|self-start|self-end)|(?:first |last )?baseline)$/.test(itemsAlignment ?? '')
      ? 'CSS align-items ' + itemsAlignment : '';
    const depth = attr(node, 'data-recued-transform-style') === 'preserve-3d' ? 'CSS transform-style preserve-3d' : '';
    const combine = attr(node, 'data-recued-text-combine-upright') === 'all' ? 'CSS text-combine-upright all' : '';
    const ruby = attr(node, 'data-recued-ruby-align');
    const rubyAlign = /^(?:start|center|space-between)$/.test(ruby ?? '') ? 'CSS ruby-align ' + ruby : '';
    const blendLayers = attr(node, 'data-recued-background-blend-mode');
    const layerBlend = /^[a-z-]{3,24}(?:, [a-z-]{3,24}){0,7}$/.test(blendLayers ?? '') ? 'CSS background-blend-mode ' + blendLayers : '';
    const contentAlignment = attr(node, 'data-recued-align-content');
    const alignContent = /^(?:(?:safe |unsafe )?(?:center|start|end|flex-start|flex-end)|space-between|space-around|space-evenly|(?:first |last )?baseline)$/.test(contentAlignment ?? '')
      ? 'CSS align-content ' + contentAlignment : '';
    const shift = attr(node, 'data-recued-individual-translate');
    const translate = /^-?\d{1,6}(?:\.\d{1,6})?(?:px|%)(?: -?\d{1,6}(?:\.\d{1,6})?(?:px|%))?(?: -?\d{1,6}(?:\.\d{1,6})?px)?$/.test(shift ?? '')
      ? 'CSS translate ' + shift : '';
    const radius = attr(node, 'data-recued-uniform-border-radius');
    const borderRadius = /^\d{1,6}(?:\.\d{1,6})?(?:px|%)$/.test(radius ?? '') ? 'CSS border-radius ' + radius : '';
    const space = attr(node, 'data-recued-word-spacing');
    const wordSpacing = /^-?\d{1,6}(?:\.\d{1,6})?px$/.test(space ?? '') ? 'CSS word-spacing ' + space : '';
    const ink = attr(node, 'data-recued-skip-ink');
    const skipInk = ink === 'none' || ink === 'all' ? 'CSS text-decoration-skip-ink ' + ink : '';
    const rule = /^(solid|dotted|dashed|double|groove|ridge|inset|outset) (\d{1,6}(?:\.\d{1,6})?px)$/
      .exec(attr(node, 'data-recued-column-rule') ?? '');
    const columnRule = rule ? 'CSS ' + rule[1] + ' column rule ' + rule[2] : '';
    const fragment = attr(node, 'data-recued-current-fragment-target') === 'true' ? 'current fragment target' : '';
    const shadow = attr(node, 'data-recued-inset-box-shadow') === 'true' ? 'CSS inset box shadow' : '';
    const height = attr(node, 'data-recued-line-height');
    const lineHeight = /^\d{1,6}(?:\.\d{1,6})?px$/.test(height ?? '') ? 'CSS line-height ' + height : '';
    const gaps = /^(normal|\d{1,6}(?:\.\d{1,6})?(?:px|%)) (normal|\d{1,6}(?:\.\d{1,6})?(?:px|%))$/
      .exec(attr(node, 'data-recued-grid-flex-gap') ?? '');
    const gap = gaps ? 'CSS row-gap ' + gaps[1] + ', column-gap ' + gaps[2] : '';
    const firstLine = attr(node, 'data-recued-first-line-color');
    const firstLineColor = /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(firstLine ?? '') ? 'CSS first-line color ' + firstLine : '';
    const alpha = attr(node, 'data-recued-box-opacity');
    const opacity = /^0\.\d{1,6}$/.test(alpha ?? '') ? 'CSS opacity ' + alpha : '';
    const thickness = attr(node, 'data-recued-decoration-thickness');
    const decorationThickness = /^\d{1,6}(?:\.\d{1,6})?(?:px|%)$/.test(thickness ?? '')
      ? 'CSS text-decoration-thickness ' + thickness : '';
    const preservesLineBreaks = attr(node, 'data-recued-preserve-line-breaks') === 'preserve-breaks'
      ? 'CSS white-space-collapse preserve-breaks' : '';
    const intrinsic = attr(node, 'data-recued-contain-intrinsic-width');
    const intrinsicWidth = /^(?:auto )?\d{1,6}(?:\.\d{1,6})?px$/.test(intrinsic ?? '') ? 'CSS contain-intrinsic-width ' + intrinsic : '';
    const gradient = observedRepeatingBackgroundGradient(node);
    const repeatingGradient = gradient ? 'CSS ' + gradient : '';
    const columnBreak = attr(node, 'data-recued-break-before-column') === 'column' ? 'CSS break-before column' : '';
    const backgroundBox = attr(node, 'data-recued-background-box-clip');
    const backgroundBoxClip = /^(?:padding|content)-box$/.test(backgroundBox ?? '') ? 'CSS background-clip ' + backgroundBox : '';
    return [fixed, color, aspect, flow, hyphenation, align, alignLast, breaking, verticalText, inherited, layoutDirection,
      semanticDirection, wrapping, fragmentation, deferred, preservesSpaces, indent, floatNote,
      flexNote, dense, digits, blurNote, pivot, resizeNote, zoomNote, isolation, clipNote, subgridNote,
      containerNote, paint, flowRoot, anchorNote, blendNote, distribution, backface, mask, backgroundClip, backgroundOrigin,
      borderImage, clipping, floatShape, columnFill, implicitRows, fontCaps, underline, itemAlign, depth, combine,
      rubyAlign, layerBlend, alignContent, translate, borderRadius, wordSpacing, skipInk, columnRule, fragment, shadow,
      lineHeight, gap, firstLineColor, opacity, decorationThickness, preservesLineBreaks, intrinsicWidth, repeatingGradient,
      columnBreak, backgroundBoxClip]
      .filter(Boolean).join(', ');
  };
  const readingAndFocusNote = (node: OutlineElement): string => {
    const focus = attr(node, 'data-recued-shadow-focus') === 'delegates' ? 'shadow root delegates focus' : '';
    const targets = boundedStringList(node.attrs['data-recued-reading-flow'], 16);
    const labels = targets.length && targets.every(label => label.length <= 160 && label.trim())
      ? targets.map(label => JSON.stringify(label)).join(', ') : '';
    const reading = labels ? (labels.length <= 160 ? 'alternate reading order → ' + labels : 'alternate reading targets in scoped HTML') : '';
    const cssFlow = attr(node, 'data-recued-css-reading-flow');
    const flex = cssFlow === 'flex-flow' ? attr(node, 'data-recued-css-reading-flex-direction') : undefined;
    const direction = flex && /^(?:row|column)(?:-reverse)?$/.test(flex) ? ' (' + flex + ')' : '';
    const flow = cssFlow && Object.hasOwn(CSS_READING_FLOW_LABELS, cssFlow)
      ? 'Tab follows ' + CSS_READING_FLOW_LABELS[cssFlow] + direction + ' in this group, with lower CSS reading-order values first' : '';
    const rank = /^rank:(-?[1-9]\d{0,9})$/.exec(attr(node, 'data-recued-css-reading-order') ?? '')?.[1];
    const order = /^rank:(-?[1-9]\d{0,9})$/.exec(attr(node, 'data-recued-css-reading-layout-order') ?? '')?.[1];
    const grid = /^([1-9]\d{0,4}),([1-9]\d{0,4})$/.exec(attr(node, 'data-recued-css-reading-grid-position') ?? '');
    const subgroup = node.attrs['data-recued-css-reading-subgroup'] === true ? 'nested Tab group' : '';
    const nativeGroup = attr(node, 'data-recued-native-focusgroup');
    const group = nativeGroup === 'none' ? 'opts out of focusgroup navigation'
      : nativeGroup && /^(?:toolbar|tablist|radiogroup|listbox|menu|menubar)(?: (?:inline|block|wrap|nowrap|nomemory)){0,5}$/.test(nativeGroup)
        ? `native focusgroup ${JSON.stringify(nativeGroup)}` : '';
    const groupStart = node.attrs['data-recued-focusgroup-start'] === true ? 'preferred focusgroup Tab entry' : '';
    return [focus, reading, subgroup, flow, group, groupStart, rank && 'CSS reading-order ' + rank, order && 'CSS order ' + order,
      grid && `grid start row ${grid[1]}, column ${grid[2]}`].filter(Boolean).join(', ');
  };
  const textAnnotationOf = (node: OutlineElement): string => {
    const language = attr(node, 'lang');
    const direction = attr(node, 'data-recued-text-direction');
    const writingMode = attr(node, 'data-recued-writing-mode');
    const translation = attr(node, 'data-recued-translation');
    const term = attr(node, 'data-recued-defined-term');
    const scriptPosition = attr(node, 'data-recued-script-position');
    const emphasis = attr(node, 'data-recued-text-emphasis');
    const decoration = attr(node, 'data-recued-decoration-style');
    const decorationBreak = node.tag === 'a' && attr(node, 'data-recued-box-decoration-break') === 'clone'
      ? 'box decoration repeats on each fragment' : '';
    const columnSpan = attr(node, 'data-recued-column-span') === 'all' ? 'spans all columns' : '';
    const animation = attr(node, 'data-recued-animation-state');
    const animationNote = /^(?:running|paused|running and paused)$/.test(animation ?? '') ? 'animation ' + animation : '';
    const fill = attr(node, 'data-recued-animation-final-fill');
    const finishedAnimation = fill === 'forwards' || fill === 'both' ? 'finished animation retains its final state' : '';
    const bidi = BIDI_LABELS.get(attr(node, 'data-recued-bidi') ?? '');
    const sticky = attr(node, 'data-recued-sticky-edges');
    const stickyNote = sticky && /^(?:top|right|bottom|left)(?: (?:top|right|bottom|left)){0,3}$/.test(sticky)
      ? `sticky to ${sticky.split(' ').join(' and ')} edge` : '';
    const stickyInsets = (attr(node, 'data-recued-sticky-insets') ?? '').split(' ').slice(0, 4).flatMap(part => {
      const inset = /^(top|right|bottom|left)=(-?\d{1,8}(?:\.\d{1,6})?(?:px|%))$/.exec(part);
      return inset ? [inset[1] + ' ' + inset[2]] : [];
    });
    const insetNote = stickyInsets.length ? 'sticky inset ' + stickyInsets.join(', ') : '';
    const alignment = attr(node, 'data-recued-scroll-snap-align');
    const snapAlignment = /^(?:none|start|center|end)(?: (?:none|start|center|end))?$/.test(alignment ?? '')
      ? 'scroll snap align ' + alignment : '';
    const snapStop = attr(node, 'data-recued-scroll-snap-stop') === 'always' ? 'scroll snap stop always' : '';
    const actionableLayout = attr(node, 'ref') !== undefined;
    const documentReferrer = (node.tag === 'html' || node.tag === 'body' || node.tag === 'main' || attr(node, 'role') === 'main')
      ? attr(node, 'data-recued-document-referrer-policy') : undefined;
    const defaultReferrerNote = documentReferrer === 'no-referrer' ? 'links send no referrer by default'
      : documentReferrer === 'origin' ? 'links send only the source origin as referrer by default'
        : documentReferrer ? `default document referrer policy ${documentReferrer}` : '';
    const semantic = node.tag === 'mark' ? 'highlighted' : node.tag === 'kbd' ? 'keyboard input' : '';
    return [semantic, language ? `text language ${JSON.stringify(language)}` : '',
      direction === 'ltr' || direction === 'rtl' ? direction.toUpperCase() : '',
      bidi,
      translation === 'no' ? 'keep untranslated' : translation === 'yes' ? 'translation allowed' : '',
      term ? term.length <= Math.min(120, lineChars) ? `defined term ${JSON.stringify(term)}` : 'full defined term in scoped HTML' : '',
      scriptPosition === 'sub' ? 'subscript' : scriptPosition === 'super' ? 'superscript' : '',
      emphasis ? `text emphasis ${emphasis}` : '',
      decoration,
      decorationBreak,
      columnSpan,
      animationNote, finishedAnimation,
      stickyNote,
      insetNote,
      scrollInsetNote(node, 'margin'),
      snapAlignment,
      snapStop,
      actionableLayout ? regionLayoutNote(node) : '',
      !actionableLayout && headingLevelOf(node) !== undefined && controlScope.allowed.has(node) ? readingAndFocusNote(node) : '',
      node.tag === 'progress' ? nativeAccent(node) : '',
      defaultReferrerNote,
      /^(?:vertical|sideways)-(?:lr|rl)$/.test(writingMode ?? '') ? `writing mode ${writingMode}` : ''].filter(Boolean).join(', ');
  };
  const orientationNoteOf = (node: OutlineElement): string => {
    const orientation = attr(node, 'aria-orientation')?.toLowerCase();
    if (orientation === 'horizontal' || orientation === 'vertical') return `declared ${orientation} orientation`;
    const implicit = attr(node, 'data-recued-default-orientation');
    return implicit === 'horizontal' || implicit === 'vertical' ? `default ${implicit} orientation` : '';
  };
  const observedLayoutRegion = (node: OutlineElement): boolean =>
    (node.tag === 'section' || attr(node, 'role') === 'region')
      && (attr(node, 'data-recued-writing-mode') !== undefined || attr(node, 'data-recued-scroll-vertical-position') !== undefined
        || attr(node, 'data-recued-scroll-horizontal-position') !== undefined || attr(node, 'data-recued-overflow-y') !== undefined
        || attr(node, 'data-recued-scroll-anchor') !== undefined || attr(node, 'data-recued-scroll-snap') !== undefined
        || attr(node, 'data-recued-animation-state') !== undefined || attr(node, 'data-recued-animation-final-fill') !== undefined
        || attr(node, 'data-recued-scroll-padding') !== undefined
        || attr(node, 'data-recued-touch-action') !== undefined || attr(node, 'data-recued-scroll-behavior') !== undefined
        || attr(node, 'data-recued-overflow-x') !== undefined || attr(node, 'data-recued-scrollbar-gutter') !== undefined
        || attr(node, 'data-recued-color-scheme') !== undefined || attr(node, 'data-recued-aspect-ratio') !== undefined
        || attr(node, 'data-recued-overflow-wrap') !== undefined || attr(node, 'data-recued-scrollbar-width') !== undefined
        || attr(node, 'data-recued-scrollbar-colors') !== undefined || attr(node, 'data-recued-hyphens') !== undefined
        || attr(node, 'data-recued-physical-text-align') !== undefined || attr(node, 'data-recued-word-break') !== undefined
        || attr(node, 'data-recued-text-orientation') !== undefined || attr(node, 'data-recued-inherited-language') !== undefined
        || attr(node, 'data-recued-layout-direction') !== undefined || attr(node, 'data-recued-text-wrap-style') !== undefined
        || attr(node, 'data-recued-break-inside') !== undefined || attr(node, 'data-recued-rendering-deferred') !== undefined
        || attr(node, 'data-recued-break-spaces') !== undefined || attr(node, 'data-recued-text-indent') !== undefined
        || attr(node, 'data-recued-css-float') !== undefined || attr(node, 'data-recued-flex-wrap') !== undefined
        || attr(node, 'data-recued-grid-auto-flow') !== undefined || attr(node, 'data-recued-font-variant-numeric') !== undefined
        || attr(node, 'data-recued-backdrop-blur') !== undefined || attr(node, 'data-recued-transform-origin') !== undefined
        || attr(node, 'data-recued-resize-axis') !== undefined || attr(node, 'data-recued-effective-zoom') !== undefined
        || attr(node, 'data-recued-stacking-isolation') !== undefined || attr(node, 'data-recued-overflow-clip-margin') !== undefined
        || attr(node, 'data-recued-subgrid-axes') !== undefined || attr(node, 'data-recued-container-type') !== undefined
        || attr(node, 'data-recued-paint-containment') !== undefined || attr(node, 'data-recued-flow-root') !== undefined
        || attr(node, 'data-recued-anchor-position-area') !== undefined || attr(node, 'data-recued-blend-mode') !== undefined
        || attr(node, 'data-recued-justify-content') !== undefined || attr(node, 'data-recued-backface-visibility') !== undefined
        || attr(node, 'data-recued-mask-image') !== undefined || attr(node, 'data-recued-background-clip') !== undefined
        || attr(node, 'data-recued-background-origin') !== undefined || attr(node, 'data-recued-border-image') !== undefined
        || attr(node, 'data-recued-clip-path-shape') !== undefined || attr(node, 'data-recued-shape-outside') !== undefined
        || attr(node, 'data-recued-column-fill') !== undefined || attr(node, 'data-recued-grid-auto-rows') !== undefined
        || attr(node, 'data-recued-font-variant-caps') !== undefined || attr(node, 'data-recued-underline-offset') !== undefined
        || attr(node, 'data-recued-align-items') !== undefined || attr(node, 'data-recued-transform-style') !== undefined
        || attr(node, 'data-recued-text-align-last') !== undefined || attr(node, 'data-recued-text-combine-upright') !== undefined
        || attr(node, 'data-recued-ruby-align') !== undefined || attr(node, 'data-recued-background-blend-mode') !== undefined
        || attr(node, 'data-recued-align-content') !== undefined || attr(node, 'data-recued-individual-translate') !== undefined
        || attr(node, 'data-recued-uniform-border-radius') !== undefined || attr(node, 'data-recued-word-spacing') !== undefined
        || attr(node, 'data-recued-skip-ink') !== undefined || attr(node, 'data-recued-column-rule') !== undefined
        || attr(node, 'data-recued-current-fragment-target') !== undefined || attr(node, 'data-recued-inset-box-shadow') !== undefined
        || attr(node, 'data-recued-line-height') !== undefined || attr(node, 'data-recued-grid-flex-gap') !== undefined
        || attr(node, 'data-recued-first-line-color') !== undefined || attr(node, 'data-recued-box-opacity') !== undefined
        || attr(node, 'data-recued-decoration-thickness') !== undefined || attr(node, 'data-recued-preserve-line-breaks') !== undefined
        || attr(node, 'data-recued-contain-intrinsic-width') !== undefined || attr(node, 'data-recued-repeating-background-gradient') !== undefined
        || attr(node, 'data-recued-break-before-column') !== undefined || attr(node, 'data-recued-background-box-clip') !== undefined);
  const mediaTrackNote = (node: OutlineElement, available: boolean): string => {
    const encoded = attr(node, available ? 'data-recued-media-text-tracks' : 'data-recued-media-showing-tracks');
    if (!encoded || encoded.length > 2_000) return '';
    let tracks: unknown;
    try { tracks = JSON.parse(encoded); } catch { return ''; }
    if (!Array.isArray(tracks) || tracks.length > 8) return '';
    const labels = tracks.flatMap(track => {
      if (track?.kind !== 'captions' && track?.kind !== 'subtitles') return [];
      if (available && track.mode === 'showing') return [];
      const label = typeof track.label === 'string' ? words(track.label) : '';
      const language = typeof track.language === 'string' ? track.language : '';
      const name = label ? JSON.stringify(label) : language;
      const languageNote = available && label && language ? ` (${language})` : '';
      return name ? [`${track.kind} ${name}${languageNote}`] : [];
    });
    return labels.length ? ` [${available ? 'available' : 'selected'} ${labels.join(' | ')}]` : '';
  };
  const mediaChapterNote = (node: OutlineElement): string => {
    const encoded = attr(node, 'data-recued-media-chapters');
    if (!encoded || encoded.length > 2_000) return '';
    let tracks: unknown;
    try { tracks = JSON.parse(encoded); } catch { return ''; }
    if (!Array.isArray(tracks) || tracks.length > 8) return '';
    const labels = tracks.flatMap(track => {
      if (typeof track?.label !== 'string' || !Array.isArray(track.cues) || track.cues.length > 16) return [];
      const cues = track.cues.flatMap((cue: { title?: unknown; start?: unknown } | null) =>
        typeof cue?.title === 'string' && typeof cue.start === 'number' && Number.isFinite(cue.start)
          ? [JSON.stringify(cue.title) + ' at ' + cue.start + 's'] : []);
      return cues.length ? ['chapter track' + (track.label ? ' ' + JSON.stringify(track.label) : '') + ': ' + cues.join(', ')] : [];
    });
    const note = labels.join(' | ');
    return !note ? '' : note.length <= Math.min(280, lineChars) ? ' [' + note + ']' : ' [chapter titles and times in scoped HTML]';
  };

  /** One thing a person can act on, as `[label](eN)`; the refs inside it follow it. */
  const actionable = (element: OutlineElement, pieces: Piece[], nestedTreePosition?: string) => {
    const ref = attr(element, 'ref')!;
    const tag = element.tag;
    const fallback = defaultDisclosure(element);
    const summaryState = tag === 'summary' ? attr(element, 'data-recued-summary-expanded') : undefined;
    const nativeSummary = summaryState === 'true' || summaryState === 'false';
    const plainTag = tag === 'summary' && !nativeSummary ? 'element' : tag;
    const nativeLink = tag === 'a' || tag === 'area';
    const pointerTarget = element.attrs['data-recued-pointer-target'] === true;
    const role = attr(element, 'role')?.split(/\s+/)[0];
    const noteLinkType = nativeLink
      ? role === 'doc-noteref' ? 'footnote or endnote reference' : role === 'doc-backlink' ? 'return link' : undefined
      : undefined;
    const labelChoice = tag === 'label' ? attr(element, 'data-recued-label-choice') : undefined;
    const inputType = tag === 'input' ? (attr(element, 'type') ?? 'text').toLowerCase() : '';
    const declaredChecked = attr(element, 'aria-checked');
    const ariaChecked = checkedForAriaRole(role, declaredChecked);
    const nativeChecked = inputType === 'checkbox' || inputType === 'radio' ? capturedNativeCheckedness(element, inputType) : undefined;
    const checked = nativeChecked !== undefined ? String(nativeChecked)
      : inputType ? declaredChecked : ariaChecked;
    const mixed = checked === 'mixed' && (inputType === 'checkbox' || labelChoice === 'checkbox'
      || role === 'checkbox' || role === 'menuitemcheckbox');
    const isChecked = nativeChecked === undefined ? element.attrs.checked === true || checked === 'true' : nativeChecked === true;
    const isUnchecked = nativeChecked === false || ariaChecked === 'false'
      && (role === 'checkbox' || role === 'radio' || role === 'switch' || role === 'menuitemcheckbox' || role === 'menuitemradio');
    const state = mixed ? ' mixed' : isChecked ? ' checked' : isUnchecked ? ' unchecked' : '';
    const flags = `${state}${element.attrs.disabled === true ? ' disabled' : ''}`;
    const svgLabel = attr(element, 'data-recued-svg-label');
    const ariaName = capturedAriaLabel(element);
    const nativeCaption = capturedButtonCaption(element);
    const nativeLabel = capturedNativeLabel(element);
    const formLabel = nativeLabel ?? labelFromFor(element);
    const surroundingLabel = labelAround.get(element);
    const formCaption = nativeLabel === surroundingLabel && nativeLabel !== undefined ? undefined : formLabel;
    const named = (fallback ? 'Details' : ariaName) ?? (formCaption || undefined)
      ?? attr(element, 'placeholder') ?? attr(element, 'title') ?? svgLabel ?? nativeCaption;
    const reading = measureReading(element);
    const gapped: Piece[] = [];
    const displayed = renderedTextOf(element);
    if (displayed !== undefined) gapped.push(textPiece(element, displayed));
    else if (!fallback) for (const child of element.children) inline(child, gapped, true);
    const inner = closeGaps(gapped);
    const own = compactRenderedText(joinTexts(inner.filter((piece) => piece.ref === undefined).map((piece) => piece.text)));
    const ownName = words(own);
    const wholeText = joinTexts(inner.filter((piece) => piece.ref === undefined).map((piece) => piece.whole ?? piece.text));
    const ownWhole = compactRenderedText(wholeText);
    const regionText = observedLayoutRegion(element) && ariaName && ariaName !== ownName ? ownWhole : '';
    // Put the interaction kind beside the label the model selects. Keep the
    // same raw names below for lookup and the same plain text for page reads.
    const kind = fallback ? 'summary' : labelChoice === 'radio' || labelChoice === 'checkbox' ? FIELD_WORDS[labelChoice]!
      : tag === 'input' ? FIELD_WORDS[inputType] ?? 'text field'
      : tag === 'select' ? 'list' : tag === 'textarea' ? 'text area'
        : Object.hasOwn(element.attrs, 'contenteditable') && attr(element, 'contenteditable') !== 'false' ? 'text editor'
          : role !== undefined && role !== 'button' && role !== 'link' && ROLE_WORDS[role] !== undefined ? ROLE_WORDS[role]!
            : nativeLink || role === 'link' ? 'link' : tag === 'button' || role === 'button' ? 'button'
              : pointerTarget ? 'pointer target' : plainTag;
    const editorValue = kind === 'text editor' ? editorContents(element) : undefined;
    const editorLayout = editorValue?.includes('\n') ? editorValue : undefined;
    // The cleaned textarea contains the exact current value.
    const textareaValue = tag === 'textarea' ? element.children.map(child => child.kind === 'text' ? child.text : '').join('') : undefined;
    let label: string;
    let boundedNumber: BoundedNumber | undefined;
    const literal = (key: string): string | undefined => typeof element.attrs[key] === 'string' ? element.attrs[key]
      : element.attrs[key] === true ? '' : undefined;
    const effectiveEditorMode = attr(element, 'data-recued-editor-mode');
    const editingMode = effectiveEditorMode === 'plaintext-only' ? 'plain text only' : effectiveEditorMode === 'true' ? 'rich text' : undefined;
    const nativeImageDrag = tag === 'img' && element.attrs['data-recued-native-image-drag'] === true;
    const imageSource = tag === 'img' ? currentImageAddress(element) : undefined;
    const imageNote = imageSource ? `[source: ${imageSource}]` : '';
    const attributes = [['type', tag === 'input' || tag === 'button' ? literal('type') : undefined],
      ['role', noteLinkType ? undefined : literal('role')], ['aria-multiselectable', multiSelectable(element)],
      ['aria-selected', declaredSelection(element)], ['contenteditable', editingMode ? undefined : literal('contenteditable')],
      ['editing', editingMode],
      ['draggable', nativeImageDrag || literal('draggable')?.toLowerCase() === 'true' ? 'true' : undefined]] as const;
    const formOwner = attr(element, 'data-recued-form-owner');
    const ownershipNote = formOwner ? ` (form owner ${JSON.stringify(formOwner)})`
      : element.attrs['data-recued-unassigned-form'] === true ? ' (unassigned form control)' : '';
    const dirname = attr(element, 'dirname'), direction = attr(element, 'data-recued-submitted-direction');
    const directionNote = dirname && dirname.length <= 120 && (direction === 'ltr' || direction === 'rtl')
      ? ` (submits ${JSON.stringify(dirname)}=${direction})` : '';
    const formEntries = literal('data-recued-native-form-entries');
    const formEntriesNote = formEntries === undefined ? '' : formEntries.length <= 160 && words(formEntries) === formEntries
      ? ` (native form submits ${formEntries})` : ' (read form_data for native submission values)';
    const resetChoices = tag === 'select' && controlScope.allowed.has(element) ? attr(element, 'data-recued-select-reset-labels') : undefined;
    const resetChoiceNote = resetChoices === undefined ? '' : resetChoices.length <= 160 && words(resetChoices) === resetChoices
      ? ` [form reset selection ${resetChoices}]` : ' [form reset choices in scoped HTML]';
    const requiredPlaceholder = tag === 'select' && controlScope.allowed.has(element)
      && attr(element, 'data-recued-select-placeholder-shown') === 'true';
    const selectButtonText = tag === 'select' && controlScope.allowed.has(element)
      ? attr(element, 'data-recued-select-button-text') : undefined;
    const selectButtonNote = selectButtonText ? ` [select button shows ${JSON.stringify(selectButtonText)}]` : '';
    let selectStateNotes = '';
    const typeLabel = (fallback ? 'summary'
      : noteLinkType ?? (nativeLink && literal('role') === undefined && literal('contenteditable') === undefined ? 'link'
        : pointerTarget ? 'pointer target' : plainTag))
      + attributes.filter(([, value]) => value !== undefined).map(([key, value]) => ` ${key}=${JSON.stringify(value)}`).join('')
      + ((tag === 'select' || tag === 'input' && (inputType === 'file' || inputType === 'email'))
        && Object.hasOwn(element.attrs, 'multiple') ? ' multiple' : '')
      + ownershipNote + directionNote + formEntriesNote;
    const limitKeys = BOUNDED_INPUTS.has(inputType) ? ['min', 'max', 'step']
      : tag === 'input' || tag === 'textarea' ? ['minlength', 'maxlength'] : [];
    const limits = limitKeys.flatMap(key => {
      const value = attr(element, key);
      return value === undefined ? [] : [` ${key}=${value}`];
    }).join('');
    if (reading !== undefined) {
      label = reading.text + flags;
    } else if (tag === 'input') {
      const value = attr(element, 'value');
      const name = named ?? (kind === 'button' ? value : undefined) ?? attr(element, 'name') ?? '';
      // A fallback name equal to the copyable #id adds no identity. Keep human
      // labels and every lookup name, and never invent a missing type attribute.
      const displayName = named === undefined && kind !== 'button' && name === attr(element, 'id') && /^[A-Za-z][\w-]*$/.test(name) ? '' : name;
      const shown = kind !== 'button' && kind !== 'checkbox' && kind !== 'radio button' && value !== undefined ? `${displayName ? ' = ' : ''}${JSON.stringify(value)}` : '';
      label = `${displayName}${shown}${flags}`.trim();
      if (shown && inputType === 'number') boundedNumber = boundedNumberLabel(element.attrs, flags, limits);
    } else if (tag === 'select') {
      const chosen: string[] = [];
      const listed: string[] = [];
      let selectedDisabled = false;
      for (const child of element.children) {
        if (child.kind !== 'element') continue;
        const group = child.tag === 'optgroup' ? words(attr(child, 'label') ?? '') : '';
        const groupDisabled = child.tag === 'optgroup' && Object.hasOwn(child.attrs, 'disabled');
        const options = child.tag === 'option' ? [child] : child.tag === 'optgroup'
          ? child.children.filter((part): part is OutlineElement => part.kind === 'element' && part.tag === 'option') : [];
        const names = options.map(option => {
          const name = words(attr(option, 'label') || textInside(option));
          const optionDisabled = Object.hasOwn(option.attrs, 'disabled') || groupDisabled;
          if (option.attrs.selected === true) {
            chosen.push(group ? `${group} / ${name}` : name);
            selectedDisabled ||= Object.hasOwn(element.attrs, 'disabled') || optionDisabled;
          }
          return optionDisabled && !(group && groupDisabled) ? `${name} (disabled)` : name;
        });
        if (names.length > 0) listed.push(group ? `${group}${groupDisabled ? ' (disabled)' : ''} (${names.join(' | ')})`
          : names.join(' | '));
      }
      // Every option: a long list is cut with its line, and its block names them all.
      const multiple = Object.hasOwn(element.attrs, 'multiple');
      const selectedLabels = JSON.stringify(multiple ? chosen : chosen[0]);
      const selection = !chosen.length ? '' : formEntries === undefined ? ` = ${selectedLabels}`
        : ` (selected${!multiple && selectedDisabled ? ' disabled' : ''} ${selectedLabels})`;
      label = `${named ?? ''}${selection}${flags}`.trim();
      const choices = listed.join(' | ');
      if (resetChoices !== undefined || requiredPlaceholder) {
        label = `${named ?? ''}${flags}`.trim();
        const state = requiredPlaceholder ? 'required placeholder selected' : 'current selection';
        const current = chosen.length ? ` [${state}${!multiple && selectedDisabled ? ' (disabled)' : ''} ${selectedLabels}]`
          : ' [current selection empty]';
        selectStateNotes = current + resetChoiceNote + (choices ? ` [options: ${choices}]` : '');
      } else if (choices) label += `${label ? ': ' : ''}${choices}`;
    } else if (tag === 'textarea') {
      label = `${named ?? ''}${textareaValue ? `${named ? ' = ' : ''}${JSON.stringify(textareaValue)}` : ''}${flags}`.trim();
    } else if (literal('contenteditable') !== undefined && literal('contenteditable') !== 'false') {
      const draft = editorLayout ?? own;
      label = `${named ?? ''}${draft ? `${named ? ' = ' : ''}${JSON.stringify(draft)}` : ''}${flags}`.trim();
    } else {
      const text = own || named || attr(element, 'alt') || nameInside(element)
        || (kind === 'button' || kind === 'link' ? '' : tag);
      label = regionText && ariaName ? ariaName : named && own && named !== ownName ? `${named}: ${own}` : text;
      label += flags;
    }
    // A link to a part of this same page (a contents list) names that part's id, which Read part
    // of a web page takes as a selector. A field or a button names its own id, which a step can use
    // once a page it loaded has no refs yet. Other links' ids are mostly generated and stay out.
    const id = attr(element, 'id');
    const selectAllText = element.attrs['data-recued-select-all-text'] === true;
    const atomicId = selectAllText && id !== undefined && controlScope.ids.get(id) === element
      && !Object.hasOwn(element.attrs, 'data-recued-id-unaddressable') && inPageDocument(element);
    const linkTarget = nativeLink ? literal('data-recued-link-target') : undefined;
    const revealsFragment = nativeLink && literal('data-recued-fragment-reveal') === 'true';
    const jumpsToTop = nativeLink && literal('data-recued-fragment-top') === 'true';
    const textFragment = nativeLink && literal('data-recued-fragment-text') === 'true';
    const anchor = nativeLink ? !revealsFragment && !jumpsToTop && !textFragment && (linkTarget === undefined || linkTarget === '_self') ? sectionOf(capturedHref(element)) : undefined
      : (FIELD_TAGS.has(tag) || atomicId) && id !== undefined && /^[A-Za-z][\w-]*$/.test(id) ? `#${id}` : undefined;
    const destination = nativeLink && anchor !== undefined ? fragmentTarget(element, anchor) : undefined;
    const hasDownload = literal('download') !== undefined || Object.hasOwn(element.attrs, 'data-recued-download');
    const sectionLink = nativeLink && anchor !== undefined && typeLabel === 'link' && !hasDownload;
    // In the page's text a link is its words; a field, a button or another control is not text.
    const control = FIELD_TAGS.has(tag) || (role !== undefined && CONTROL_ROLES.has(role))
      || (Object.hasOwn(element.attrs, 'contenteditable') && attr(element, 'contenteditable') !== 'false');
    const shortImageLabel = nativeImageDrag && label.length > IMAGE_ALT_CHARS
      ? label.slice(0, IMAGE_ALT_CHARS).trimEnd() + '…' : undefined;
    const whole = shortImageLabel !== undefined ? label : regionText || own === ownWhole ? undefined : label.replace(own, () => ownWhole);
    // Slice Y — the control, its kind and every name the page gives it, for a step naming it by text.
    // Every name the outline shows it by (a field's `name` when it has no other) and the words of a
    // label around it, which the outline shows as a line of their own.
    // What a list, a text area or an editor holds (its options, its text) is no name of it.
    const holds = tag === 'select' || tag === 'textarea' || kind === 'text editor';
    const names = fallback ? ['Details'] : [ariaName, formLabel,
      nativeLabel === undefined ? surroundingLabel : undefined,
      attr(element, 'placeholder'), attr(element, 'title'), holds ? undefined : ownName, holds ? undefined : words(ownWhole),
      attr(element, 'alt'), svgLabel, nativeCaption, holds ? undefined : nameInside(element),
      tag === 'input' && (FIELD_WORDS[attr(element, 'type') ?? 'text'] === 'button') ? attr(element, 'value') : undefined,
      FIELD_TAGS.has(tag) && tag !== 'button' ? attr(element, 'name') : undefined]
      .filter((name): name is string => name !== undefined && name.trim() !== '');
    const fieldName = attr(element, 'name');
    const href = nativeLink ? capturedLinkUrl(element, options.url)?.href : undefined;
    const landmark = controlScope.modal && controlScope.allowed.has(element) ? 'dialog' : landmarks.get(element);
    const fieldContext = attr(element, 'data-recued-field-context');
    const selection = tag === 'input' || tag === 'textarea' ? selectedTextOf(element) : undefined;
    const identityElement = selection === undefined ? element
      : { ...element, attrs: { ...element.attrs, 'data-recued-selected-text': undefined } };
    const fieldIdentity = fieldContext !== undefined && fieldContext.length <= 4_000 && !fieldContext.endsWith('…')
      ? createHash('sha256').update(JSON.stringify([identityElement, fieldContext, landmark, controlScope.allowed.has(element)])).digest('hex') : undefined;
    const item = itemOf(element);
    const cards = item === undefined ? cardsOf(element) : undefined;
    const opensNewTab = controlScope.allowed.has(element)
      && (linkTarget === '_blank' && !hasDownload || attr(element, 'data-recued-submit-target') === '_blank');
    out.controls.push({ ref, kind, names: [...new Set(names.map((name) => words(name)))], tag,
      ...(item !== undefined ? { item } : {}),
      ...(cards !== undefined ? { cards } : {}),
      ...(['input', 'button'].includes(tag) && attr(element, 'type') ? { type: attr(element, 'type')!.toLowerCase() } : {}),
      ...(nativeLink || tag === 'button' ? { label: words(named ?? (ownWhole || attr(element, 'alt') || '')).slice(0, 160) } : {}),
      ...(fieldIdentity ? { field_identity: fieldIdentity } : {}),
      ...(landmark ? { landmark } : {}),
      ...(opensNewTab ? { opensNewTab: true as const } : {}),
      ...(!controlScope.allowed.has(element) ? { blocked: true as const } : {}),
      ...(fieldName !== undefined && fieldName.trim() !== '' ? { field: `name:${fieldName.trim()}` }
        : id !== undefined && id.trim() !== '' ? { field: `id:${id.trim()}` } : {}),
      ...(href !== undefined ? { href } : {}) });
    const suggestions = tag === 'input' ? nativeSuggestions(element) : undefined;
    const help = attr(element, 'data-recued-description');
    const pasteLabel = [named, attr(element, 'placeholder')].some(label => /^\s*paste\b/i.test(label ?? ''));
    const pasteAffordance = pasteLabel && controlScope.allowed.has(element)
      && (tag === 'textarea' || tag === 'input' && /^(?:text|search|url|tel|email|number)$/.test(inputType)
        || kind === 'text editor' || role === 'grid' || role === 'treegrid' || tag === 'section' || tag === 'div');
    const mediaState = attr(element, 'data-recued-media-state');
    const mediaTime = attr(element, 'data-recued-media-current');
    const mediaDuration = attr(element, 'data-recued-media-duration');
    const durationNote = mediaDuration === 'indefinite' ? ', indefinite duration' : mediaDuration ? ' / ' + mediaDuration : '';
    const mediaRate = attr(element, 'data-recued-media-rate');
    const defaultRate = attr(element, 'data-recued-media-default-rate');
    const defaultRateNote = defaultRate ? ' [native default playback speed ' + defaultRate + '×]' : '';
    const remotePlayback = attr(element, 'data-recued-media-remote-playback');
    const remotePlaybackNote = remotePlayback === 'disabled' ? ' [Remote Playback API disabled (disableRemotePlayback=true)]'
      : remotePlayback === 'default' ? ' [disableRemotePlayback=false]' : '';
    const playbackPlacementNote = attr(element, 'data-recued-video-playback-placement') === 'inline'
      ? ' [inline playback requested]' : '';
    const autoplayNote = attr(element, 'data-recued-media-autoplay') === 'autoplay' ? ' [native autoplay requested]' : '';
    const mediaCors = attr(element, 'data-recued-media-cors');
    const mediaCorsNote = mediaCors === 'anonymous' || mediaCors === 'use-credentials' ? ' [media CORS ' + mediaCors + ']' : '';
    const mediaMuted = attr(element, 'data-recued-media-muted');
    const mediaVolume = attr(element, 'data-recued-media-volume');
    const mediaError = attr(element, 'data-recued-media-error');
    const mediaSpeed = mediaRate === undefined ? '' : `, ${mediaRate}x speed`;
    const pitch = attr(element, 'data-recued-media-preserves-pitch');
    const pitchNote = pitch === 'true' ? ' [keeps original pitch]' : pitch === 'false' ? ' [pitch changes with playback speed]' : '';
    const defaultMute = attr(element, 'data-recued-media-default-muted');
    const defaultMuteNote = defaultMute === 'true' ? ' [muted by default]' : defaultMute === 'false' ? ' [unmuted by default]' : '';
    const poster = attr(element, 'data-recued-media-poster');
    const posterNote = poster ? ' [' + addressAnnotation('poster address', poster, 160) + ']' : '';
    const currentSource = attr(element, 'data-recued-media-current-source');
    const currentSourceNote = currentSource ? ' [' + addressAnnotation('loaded media source', currentSource, 160) + ']' : '';
    const readiness = attr(element, 'data-recued-media-readiness');
    const mediaReadiness = readiness === 'metadata' ? ' [native media metadata available]'
      : readiness === 'empty' ? ' [awaiting native media metadata]' : '';
    const pictureInPictureNote = attr(element, 'data-recued-media-picture-in-picture') === 'disabled'
      ? ' [picture-in-picture disabled by the page]' : '';
    const videoFit = attr(element, 'data-recued-video-object-fit') ?? '';
    const videoFitNote = /^(?:contain|cover|none|scale-down)$/.test(videoFit) ? ' [video CSS object-fit ' + videoFit + ']' : '';
    const videoPosition = attr(element, 'data-recued-video-object-position');
    const videoPositionNote = videoPosition && videoPosition.length <= 80
      ? ' [video object position ' + physicalObjectPosition(videoPosition) + ']' : '';
    const videoFrames = attr(element, 'data-recued-video-frame-size') ?? '';
    const videoFrameNote = /^[1-9]\d{0,8}×[1-9]\d{0,8}$/.test(videoFrames) ? ' [intrinsic video frame size ' + videoFrames + ' px]' : '';
    const buffered = attr(element, 'data-recued-media-buffered');
    const bufferNote = buffered && buffered.length <= Math.min(128, lineChars) ? ` [buffered ${buffered}]` : '';
    const played = attr(element, 'data-recued-media-played');
    const playedNote = played && played.length <= Math.min(128, lineChars) ? ` [played ${played}]`
      : attr(element, 'data-recued-media-played-empty') === 'true' ? ' [no played ranges]' : '';
    const continuous = attr(element, 'data-recued-media-continuous-playback') ?? '';
    const continuityNote = /^\d+(?:\.\d{1,3})?s$/u.test(continuous) && continuous.length <= 24
      ? ` [observed continuous playback ${continuous} at 1x]` : '';
    const mediaSeekNote = attr(element, 'data-recued-media-observed-seek') === 'true' ? ' [seek observed]' : '';
    const descriptions = boundedStringList(element.attrs['data-recued-media-description-tracks'], 8);
    const descriptionTracksNote = descriptions.length ? ' [description tracks '
      + descriptions.map(name => name ? JSON.stringify(name) : 'unnamed track').join(', ') + ']' : '';
    const controlPreferences = attr(element, 'controlslist')?.split(/\s+/) ?? [];
    const mediaControlNames = [['nodownload', 'download'], ['nofullscreen', 'fullscreen'], ['noremoteplayback', 'remote playback']] as const;
    const hiddenMediaControls = mediaControlNames.filter(([token]) => controlPreferences.includes(token)).map(([, name]) => name).join(', ');
    const mediaControlsNote = hiddenMediaControls ? ` [native controls request hiding ${hiddenMediaControls}]` : '';
    const mediaSound = mediaMuted === 'true' ? ', muted' : mediaMuted === 'false' ? ', unmuted' : '';
    const mediaLevel = mediaVolume !== undefined && /^(?:0(?:\.\d+)?|1)$/.test(mediaVolume)
      ? `, volume ${Number(mediaVolume) * 100}%` : '';
    const mediaLoop = attr(element, 'data-recued-media-loop') === 'true' ? ', repeats at the end' : '';
    const preload = attr(element, 'preload')?.toLowerCase();
    const preloadNote = preload === 'none' || preload === 'metadata' || preload === 'auto' ? ` [preload ${preload}]` : '';
    const mediaFailure = mediaError && /^(?:aborted|network|decode|source-not-supported)$/.test(mediaError)
      ? `native media error: ${mediaError.replaceAll('-', ' ')}` : '';
    const mediaStatus = mediaFailure ? `${mediaFailure}, ${mediaState}` : mediaState === 'ended' ? 'playback ended' : mediaState;
    const seekable = attr(element, 'data-recued-media-seekable');
    const seekState = seekable === 'true' ? ', seekable' : seekable === 'false' ? ', no seekable range' : '';
    const mediaSeek = mediaFailure || seekable === 'false' ? '' : '. Seek with do:"seek", this ref, and at_seconds';
    const mediaNote = (tag === 'audio' || tag === 'video') && mediaState && mediaTime
      ? ` [${mediaStatus} at ${mediaTime}${durationNote}${mediaSpeed}${mediaSound}${mediaLevel}${mediaLoop}${seekState}${mediaSeek}]` : '';
    const caption = videoCaption(element);
    const captionNote = caption ? ` [caption] ${caption}` : '';
    const failedTracks = boundedStringList(element.attrs['data-recued-media-failed-tracks'], 8);
    const failedTrackNote = failedTracks.length
      ? ' [caption or subtitle load failed for ' + failedTracks.map(name => name ? JSON.stringify(name) : 'an unnamed track').join(', ') + ']'
      : '';
    const defaultTracks = boundedStringList(element.attrs['data-recued-media-default-tracks'], 8);
    const defaultTrackNote = defaultTracks.length
      ? ' [declared default caption or subtitle ' + defaultTracks.map(name => name ? JSON.stringify(name) : 'unnamed track').join(', ') + ']'
      : '';
    const allowed = controlScope.allowed.has(element);
    const disabledSource = allowed && attr(element, 'data-recued-disabled-source') === 'fieldset' ? ' [disabled by fieldset]' : '';
    const multiline = allowed ? attr(element, 'aria-multiline') : undefined;
    const multilineNote = multiline === 'true' ? ' [declared multiline editor]'
      : multiline === 'false' ? ' [declared single-line editor]' : '';
    const accent = nativeAccent(element);
    const declaredInvalidity = allowed ? attr(element, 'aria-invalid')?.trim().toLowerCase() : undefined;
    const declaredErrorNote = declaredInvalidity === 'grammar' || declaredInvalidity === 'spelling'
      ? ' [declared ' + declaredInvalidity + ' error]' : '';
    const linkDragNote = allowed && tag === 'a' && attr(element, 'data-recued-link-drag') === 'disabled'
      ? attr(element, 'data-recued-link-drag-policy') === 'css-none' ? ' [CSS disables native link dragging]'
        : ' [native link dragging disabled]' : '';
    const serverMapNote = allowed && nativeLink && hasServerImageMaps
      && elements(element).some(node => node.tag === 'img' && attr(node, 'data-recued-server-image-map') === 'true')
      ? ' [server-side image map sends click coordinates]' : '';
    const shortcuts = allowed ? attr(element, 'aria-keyshortcuts') : undefined;
    const shortcutNote = !shortcuts ? '' : shortcuts.length <= lineChars
      ? ` [Keyboard shortcuts: ${shortcuts}]` : ' [Keyboard shortcuts in scoped HTML]';
    const patternNote = tag === 'input' && allowed && literal('pattern') !== undefined
      ? ' [Validation pattern. Read this ref as HTML]' : '';
    const formRoute = allowed ? attr(element, 'data-recued-submit-route') : undefined;
    const actionQuery = allowed ? attr(element, 'data-recued-submit-action-query') : undefined;
    const actionQueryNote = actionQuery === 'replace' ? ' [GET replaces the action query with form fields]'
      : actionQuery === 'retain' ? ' [POST retains the action query]' : '';
    const submitEntry = allowed ? attr(element, 'data-recued-submit-entry') : undefined;
    let submitEntryNote = submitEntry ? ' [submitter entry in scoped HTML]' : '';
    if (submitEntry && submitEntry.length <= Math.min(160, lineChars)) {
      try {
        const pair: unknown = JSON.parse(submitEntry);
        if (Array.isArray(pair) && pair.length === 2 && pair.every(value => typeof value === 'string')) {
          submitEntryNote = ` [submitter contributes ${JSON.stringify(pair[0])}=${JSON.stringify(pair[1])}]`;
        }
      } catch { /* Leave the scope cue if the capture cannot be rendered as a pair. */ }
    }
    const imageSubmitKeys = allowed ? boundedStringList(element.attrs['data-recued-image-submit-keys'], 2) : [];
    const imageSubmitNote = imageSubmitKeys.length === 2
      ? ' [image submitter sends coordinates in fields ' + imageSubmitKeys.map(key => JSON.stringify(key)).join(', ') + ']' : '';
    const routeNote = !formRoute ? '' : formRoute.length <= lineChars
      ? ` [Form route: ${formRoute}]` : ' [Form route in scoped HTML]';
    const submitTarget = allowed ? attr(element, 'data-recued-submit-target') : undefined;
    const submitTargetNote = submitTarget === '_blank' ? ' [form target _blank, new tab; use its page handle]'
      : submitTarget ? ` [form target ${submitTarget}]` : '';
    const nativeButtonType = tag === 'button' && allowed ? attr(element, 'data-recued-button-type') : undefined;
    const nativeButtonNote = nativeButtonType === 'submit' ? ' [submits its form]'
      : nativeButtonType === 'reset' ? ' [resets its form]' : nativeButtonType === 'button' ? ' [native button type button]' : '';
    const defaultSubmitter = allowed && attr(element, 'data-recued-default-submitter') === 'true' ? ' [default submitter]' : '';
    const skipValidation = allowed && attr(element, 'data-recued-submit-validation') === 'skip'
      ? ' [skips native form validation]' : '';
    const encoding = allowed ? attr(element, 'data-recued-submit-encoding') : undefined;
    const encodingNote = encoding ? ` [POST encoding: ${encoding}]` : '';
    const dialogValue = allowed ? literal('data-recued-dialog-return') : undefined;
    const dialogReturn = dialogValue === undefined ? '' : JSON.stringify(dialogValue);
    const dialogNote = !dialogReturn ? '' : dialogReturn.length <= 160 && words(dialogReturn) === dialogReturn
      ? ` [dialog return ${dialogReturn}]` : ' [Dialog return value in scoped HTML]';
    const targetNote = linkTarget === '_blank' && opensNewTab ? ' [target=_blank, new tab; use its page handle]'
      : linkTarget ? ` [target=${linkTarget}]` : '';
    const targetFrame = nativeLink && allowed ? attr(element, 'data-recued-link-target-frame') : undefined;
    const targetFrameNote = targetFrame ? ` [targets frame ${JSON.stringify(targetFrame)}]` : '';
    const opener = nativeLink && linkTarget === '_blank' ? attr(element, 'data-recued-link-opener')
      : allowed ? attr(element, 'data-recued-submit-opener') : undefined;
    const openerNote = opener === 'retain' ? ' [requests an opener connection]' : opener === 'isolate' ? ' [isolates its opener]' : '';
    const language = nativeLink ? attr(element, 'hreflang') : undefined;
    const languageNote = language ? ` [destination language ${language}]` : '';
    const declaredType = attr(element, 'data-recued-link-media-type');
    const declaredTypeNote = declaredType ? ` [declared destination media type ${declaredType}]` : '';
    const relationship = nativeLink && allowed ? attr(element, 'data-recued-link-relationship') : undefined;
    const relationshipNote = /^(?:nofollow|sponsored|ugc|bookmark)(?: (?:nofollow|sponsored|ugc|bookmark)){0,3}$/.test(relationship ?? '')
      ? ' [declared link rel ' + relationship + ']' : '';
    const referrer = nativeLink && allowed ? attr(element, 'data-recued-link-referrer-policy') : undefined;
    const defaultReferrer = nativeLink && allowed && !sectionLink && !hasDownload
      ? attr(element, 'data-recued-document-referrer-policy')
        ?? (mixedReferrers && inPageDocument(element) && capturedLinkUrl(element, options.url) ? pageReferrer : undefined)
      : undefined;
    const referrerNote = referrer === 'no-referrer' ? ' [sends no referrer]'
      : referrer === 'origin' ? ' [sends only the source origin as referrer]'
        : referrer ? ` [referrer policy ${referrer}]`
          : defaultReferrer === 'no-referrer' ? ' [sends no referrer under document policy]'
            : defaultReferrer ? ` [inherits document referrer policy ${defaultReferrer}]` : '';
    const contact = nativeLink && allowed ? attr(element, 'data-recued-contact-protocol') : undefined;
    const readingFocus = allowed ? readingAndFocusNote(element) : '';
    const contactNote = contact === 'tel:' ? ' [phone call link]' : contact === 'sms:' ? ' [text message link]'
      : contact === 'mailto:' ? ' [email link]' : '';
    const auditCount = nativeLink && allowed ? Number(attr(element, 'data-recued-link-audit-count')?.replace(/^count-/, '')) : 0;
    const auditNote = Number.isSafeInteger(auditCount) && auditCount > 0 && auditCount <= 32
      ? ` [declares ${auditCount} link audit ${auditCount === 1 ? 'request' : 'requests'}]` : '';
    const roleDescription = allowed ? roleDescriptionOf(element) : '';
    const revealNote = revealsFragment && allowed ? ' [reveals hidden-until-found section]' : '';
    const pageTopNote = jumpsToTop && allowed ? ' [jumps to top of this page]' : '';
    const textFragmentNote = textFragment && allowed ? ' [text fragment targets a passage in this page]' : '';
    const relation = nativeLink && allowed ? attr(element, 'rel')?.toLowerCase().split(/\s+/) ?? [] : [];
    const pageSequenceNote = (relation.includes('next') ? ' [next page in sequence]' : '')
      + (relation.includes('prev') ? ' [previous page in sequence]' : '');
    const textAnnotation = allowed ? textAnnotationOf(element) : '';
    const addressNotes = allowed ? addressNotesOf(element) : '';
    const orientation = allowed ? orientationNoteOf(element) : '';
    const resetValue = allowed ? literal('data-recued-reset-value') : undefined;
    const resetNote = resetValue === undefined ? '' : ' [' + formResetDescription(resetValue) + ']';
    const resetChecked = allowed ? attr(element, 'data-recued-reset-checked') : undefined;
    const resetCheckedNote = resetChecked === 'true' ? ' [form reset restores checked]'
      : resetChecked === 'false' ? ' [form reset restores unchecked]' : '';
    const alternateText = tag === 'img' && allowed && ariaName ? attr(element, 'alt') : undefined;
    const altNote = alternateText && words(alternateText) !== words(ariaName ?? '')
      ? alternateText.length <= Math.min(160, lineChars) ? ` [alt text ${JSON.stringify(alternateText)}]` : ' [alt text in scoped HTML]'
      : '';
    const wrapColumns = tag === 'textarea' && allowed && attr(element, 'wrap') === 'hard' ? attr(element, 'cols') : undefined;
    const wrapNote = wrapColumns && /^[1-9]\d{0,9}$/.test(wrapColumns)
      ? ` [hard wrap on form submission, cols=${wrapColumns}]` : '';
    const commandTarget = allowed ? attr(element, 'data-recued-command-target') : undefined;
    const popoverTarget = allowed ? attr(element, 'data-recued-popover-target') : undefined;
    const targetKind = allowed ? attr(element, 'data-recued-invoker-target-kind') : undefined;
    const targetName = attr(element, 'data-recued-invoker-target-label');
    const targetId = commandTarget ?? popoverTarget;
    const hasTarget = targetId !== undefined || /^(?:dialog|popover|element)$/.test(targetKind ?? '');
    const command = hasTarget ? attr(element, 'command') : undefined;
    const popoverAction = hasTarget ? attr(element, 'data-recued-popover-action') : undefined;
    const invoker = command ? `command ${command}` : popoverAction ? `popover ${popoverAction}` : undefined;
    const invokerDestination = targetId ? `${targetName ? targetName + ' ' : ''}#${targetId}` : targetName || targetKind;
    const invokerNote = invoker && invokerDestination ? ` [${invoker} → ${invokerDestination}]` : '';
    const hoverPopover = allowed ? attr(element, 'data-recued-hover-popover') : undefined;
    const hoverTarget = attr(element, 'data-recued-hover-popover-target');
    const hoverAddress = hoverTarget && /^[A-Za-z][\w-]{0,119}$/.test(hoverTarget) ? ' #' + hoverTarget : '';
    const hoverNote = /^(?:auto|hint|manual)$/.test(hoverPopover ?? '')
      ? ` [hover can open ${hoverPopover === 'hint' ? 'hint' : 'popover'}${hoverAddress}]` : '';
    const download = nativeLink && allowed && hasDownload ? literal('download') ?? '' : undefined;
    const quotedDownload = download ? JSON.stringify(download) : undefined;
    const downloadNote = quotedDownload === undefined ? (download === '' ? ' [download]' : '')
      : words(quotedDownload) === quotedDownload ? ` [download filename: ${quotedDownload}]`
        : ' [download filename in HTML]';
    const fileHandoffNote = download !== undefined ? ' [download first, then upload its returned file_ref]' : '';
    const listboxNote = tag === 'select' && allowed
      && (Object.hasOwn(element.attrs, 'multiple') || Number(attr(element, 'size')) > 1)
      ? ' [typeahead: press letter keys]' : '';
    const rowCount = tag === 'select' && allowed ? /^rows-(\d+)$/.exec(attr(element, 'data-recued-select-rows') ?? '')?.[1] : undefined;
    const rowCountNote = rowCount ? ' [native listbox row setting ' + rowCount + ']' : '';
    const requirement = allowed ? attr(element, 'data-recued-required-state') : undefined;
    const requirementNote = requirement === 'missing' ? ' [required value missing]'
      : requirement === 'required' ? ' [required]'
        : allowed && attr(element, 'aria-required') === 'true' ? ' [declared required]' : '';
    const requiredRadioGroup = allowed && attr(element, 'data-recued-radio-required-group') === 'true' ? ' [in a required radio group]' : '';
    const blockerCount = allowed ? Number(attr(element, 'data-recued-hidden-submit-blockers')?.replace(/^count-/, '')) : 0;
    const blockerNote = Number.isSafeInteger(blockerCount) && blockerCount > 0 && blockerCount <= 256
      ? ` [${blockerCount} hidden invalid ${blockerCount === 1 ? 'field blocks' : 'fields block'} form submission]` : '';
    const readOnly = attr(element, 'aria-readonly') === 'true' || Object.hasOwn(element.attrs, 'readonly')
      && (tag === 'textarea' || /^(text|search|url|tel|email|password|date|month|week|time|datetime-local|number)$/.test(inputType));
    const readOnlyNote = allowed && readOnly ? ' [read-only]' : '';
    const validation = allowed ? attr(element, 'data-recued-validation-message') : undefined;
    const validationNote = validation ? ` [browser validation: ${validation}]` : '';
    const invalidReasons = allowed ? attr(element, 'data-recued-invalid-reasons') : undefined;
    const invalidityNote = invalidReasons
      ? ` [native invalid: ${invalidReasons.split(' ').map(reason => reason.replaceAll('-', ' ')).join(', ')}]` : '';
    const userInvalidNote = allowed && attr(element, 'data-recued-user-invalid') === 'true' ? ' [user-invalid after browser validation]' : '';
    const error = allowed ? attr(element, 'data-recued-field-error') : undefined;
    const errorNote = error ? ` [error: ${error}]` : '';
    const quotedSelection = selection !== undefined && allowed ? JSON.stringify(selection) : undefined;
    const selectedNote = quotedSelection === undefined ? '' : words(quotedSelection) === quotedSelection
      ? ` [selected text: ${quotedSelection}]` : ' [selection in this field. Read this ref for exact selected_text]';
    const selectionDirection = allowed ? attr(element, 'data-recued-selection-direction') : undefined;
    const selectionDirectionNote = selection !== undefined && (selectionDirection === 'forward' || selectionDirection === 'backward')
      ? ` [${selectionDirection} selection]` : '';
    const offsets = allowed ? /^offset-(\d+)-(\d+)$/.exec(attr(element, 'data-recued-selection-offsets') ?? '') : null;
    const offsetsNote = offsets ? ' [selection starts at UTF-16 offset ' + offsets[1] + ' and ends at ' + offsets[2] + ']' : '';
    const caret = allowed ? /^offset-(\d+)$/.exec(attr(element, 'data-recued-caret') ?? '')?.[1] : undefined;
    const caretNote = caret === undefined ? '' : ' [caret at UTF-16 offset ' + caret + ']';
    const areaSize = allowed && tag === 'textarea' ? /^rows-(\d+)-cols-(\d+)$/.exec(attr(element, 'data-recued-textarea-size') ?? '') : null;
    const areaNote = areaSize ? ' [native textarea rows ' + areaSize[1] + ', cols ' + areaSize[2] + ']' : '';
    const inputSize = allowed && tag === 'input' ? attributeInteger(element, 'data-recued-native-input-size', 1) : undefined;
    const inputSizeNote = inputSize !== undefined ? ` [native input size ${inputSize} characters]` : '';
    const periodStart = allowed ? attr(element, 'data-recued-period-start') : undefined;
    const periodNote = periodStart ? ' [selected ' + inputType + ' starts ' + periodStart + ']' : '';
    const current = currentMarker(element);
    const files = inputType === 'file' && allowed ? selectedFilesOf(element) : undefined;
    const filenames = files === undefined ? undefined : JSON.stringify(files.names);
    const fileCount = files === undefined ? undefined
      : `Selected files (${files.count}${files.names.length < files.count ? `, showing ${files.names.length}` : ''})`;
    const fileText = fileCount === undefined ? undefined : `${fileCount}: ${filenames}`;
    const fileNote = filenames === undefined ? '' : words(filenames) === filenames
      ? ` [${fileText}]` : ` [${fileCount}. Read this ref as text for exact filenames]`;
    const fileMetadata = files ? selectedFileMetadataNote(element, files) : '';
    const pickerLabels = files === undefined ? [] : [
      attr(element, 'data-recued-file-button'),
      files.count === 0 ? attr(element, 'data-recued-file-empty') : undefined,
    ].filter(Boolean);
    const pickerNote = pickerLabels.length ? ` [${pickerLabels.join(', ')}]` : '';
    const directoryNote = inputType === 'file' && allowed && element.attrs.webkitdirectory === true ? ' [directory picker]' : '';
    const multipleFiles = inputType === 'file' && allowed && !directoryNote
      ? (element.attrs.multiple === true ? ' [multiple files in one selection]' : ' [accepts one file]') : '';
    const capture = inputType === 'file' && allowed ? attr(element, 'data-recued-file-capture') : undefined;
    const captureNote = capture === 'environment' || capture === 'user' ? ' [camera capture preference ' + capture + ']' : '';
    const accept = inputType === 'file' && allowed ? literal('accept') : undefined;
    const filters = accept?.split(',').map(filter => filter.trim()).filter(Boolean) ?? [];
    const filterList = filters.join(', ');
    const filterText = filterList ? `File types: ${filterList}` : '';
    const compactFilters = filterList.length <= 80 && filters.every(filter =>
      /^(?:\.[a-z0-9][a-z0-9.+_-]*|[a-z0-9][a-z0-9.+_-]*\/(?:[a-z0-9][a-z0-9.+_-]*|\*))$/i.test(filter));
    const filterNote = !filterText ? '' : element === scopedTarget || compactFilters ? ` [${filterText}]`
      : ' [File type filters declared. Read this ref as text or HTML for exact types]';
    const struck = inner.filter(piece => piece.ref === undefined && piece.struck).map(piece => words(piece.text)).join(' ').trim();
    const struckNote = struck ? ` [struck text: ${JSON.stringify(struck.slice(0, 200))}]` : '';
    const pressed = allowed ? attr(element, 'aria-pressed') : undefined;
    const pressedNote = pressed === 'true' || pressed === 'false' || pressed === 'mixed' ? ` [pressed=${pressed}]` : '';
    const disclosure = attr(element, 'data-recued-summary-expanded');
    const disclosureNote = disclosure === 'true' ? ' [expanded]' : disclosure === 'false' ? ' [collapsed]' : '';
    const popup = allowed ? attr(element, 'aria-haspopup')?.trim().toLowerCase() : undefined;
    const popupKind = popup === 'true' ? 'menu' : popup;
    const popupNote = /^(menu|listbox|tree|grid|dialog)$/.test(popupKind ?? '') ? ` [declares ${popupKind} popup]`
      : allowed && attr(element, 'data-recued-implicit-popup') === 'listbox' ? ' [default listbox popup]' : '';
    const autocomplete = allowed ? attr(element, 'aria-autocomplete') : undefined;
    const autocompleteNote = autocomplete === 'both' ? ' [declares inline and list autocomplete]'
      : autocomplete === 'inline' || autocomplete === 'list' ? ` [declares ${autocomplete}-only autocomplete]`
        : autocomplete === 'none' ? ' [declares no autocomplete]' : '';
    const inputMode = allowed ? attr(element, 'inputmode') : undefined;
    const enterHint = allowed ? attr(element, 'enterkeyhint') : undefined;
    const keyboardNote = (inputMode ? ` [keyboard mode ${inputMode}]` : '') + (enterHint ? ` [Enter hint ${enterHint}]` : '');
    const virtualKeyboard = allowed ? attr(element, 'data-recued-virtual-keyboard-policy') : undefined;
    const virtualKeyboardNote = virtualKeyboard === 'manual' || virtualKeyboard === 'auto' ? ' [virtual keyboard policy ' + virtualKeyboard + ']' : '';
    const placeholder = allowed ? attr(element, 'aria-placeholder') : undefined;
    const placeholderNote = placeholder ? placeholder.length <= Math.min(160, lineChars)
      ? ` [accessible placeholder ${JSON.stringify(placeholder)}]` : ' [accessible placeholder in scoped HTML]' : '';
    const rangeAxis = inputType === 'range' && allowed ? attr(element, 'data-recued-range-axis') : undefined;
    const rangeDirection = inputType === 'range' && allowed ? attr(element, 'data-recued-range-increases') : undefined;
    const rangeSide = rangeDirection === 'up' ? 'top' : rangeDirection === 'down' ? 'bottom' : rangeDirection;
    const rangeName = rangeAxis === 'vertical' ? 'vertical slider' : 'horizontal slider';
    const rangeNote = rangeSide && /^(?:left|right|top|bottom)$/.test(rangeSide)
      ? ` [${rangeName}, value increases toward the ${rangeSide}]`
      : rangeAxis === 'vertical' ? ' [vertical slider]' : '';
    const rangeStep = inputType === 'range' && allowed ? attr(element, 'step') : undefined;
    const rangeStart = rangeStep ? attr(element, 'data-recued-range-step-base') : undefined;
    const rangeBase = rangeStart && Number.isFinite(Number(rangeStart)) ? rangeStart : undefined;
    const rangeStepNote = rangeStep === 'any' ? ' [continuous range, step any]'
      : rangeStep && Number.isFinite(Number(rangeStep)) && Number(rangeStep) > 0 && (rangeBase !== undefined || Number(rangeStep) !== 1)
        ? ` [range step ${rangeStep}${rangeBase === undefined ? '' : `, base ${rangeBase}`}]` : '';
    const ariaSlider = allowed && role === 'slider' && inputType !== 'range';
    const ariaMin = ariaSlider ? attr(element, 'data-recued-aria-range-min') ?? attr(element, 'aria-valuemin') : undefined;
    const ariaMax = ariaSlider ? attr(element, 'data-recued-aria-range-max') ?? attr(element, 'aria-valuemax') : undefined;
    const sliderBounds = ariaMin?.trim() && ariaMax?.trim() && Number.isFinite(Number(ariaMin)) && Number.isFinite(Number(ariaMax))
      ? ` [accessible min ${ariaMin}, max ${ariaMax}]` : '';
    const accessibleRangeText = inputType === 'range' && allowed && literal('value') !== undefined
      ? words(attr(element, 'aria-valuetext') ?? '') : '';
    const rangeTextNote = accessibleRangeText ? ` [accessible value text ${JSON.stringify(accessibleRangeText)}]` : '';
    const tabOrder = allowed ? attr(element, 'data-recued-tab-order') : undefined;
    const tabIndex = /^index:(-?\d+)$/.exec(tabOrder ?? '')?.[1];
    const tabNote = tabIndex !== undefined && /^-?\d+$/.test(tabIndex)
      ? Number(tabIndex) < 0 ? ' [skips sequential Tab focus]'
        : Number(tabIndex) > 0 ? element.attrs['data-recued-css-reading-tabindex-override'] === true
          ? ' [CSS determines Tab priority]' : ` [Tab priority ${tabIndex}]` : '' : '';
    const accessKey = allowed ? attr(element, 'accesskey') : undefined;
    const accessKeyNote = accessKey ? ` [access key ${JSON.stringify(accessKey)}]` : '';
    const spellcheck = allowed ? attr(element, 'spellcheck') : undefined;
    const spellcheckNote = spellcheck === 'true' ? ' [spellcheck on]' : spellcheck === 'false' ? ' [spellcheck off]' : '';
    const writingSuggestions = allowed ? attr(element, 'data-recued-writing-suggestions') : undefined;
    const writingNote = writingSuggestions === 'false' ? ' [native writing suggestions disabled]'
      : writingSuggestions === 'true' ? ' [native writing suggestions enabled]' : '';
    const autocapitalize = allowed ? attr(element, 'data-recued-autocapitalize') : undefined;
    const capitalizationNote = autocapitalize === 'none' ? ' [autocapitalize off]'
      : autocapitalize ? ` [autocapitalize ${autocapitalize}]` : '';
    const autofillNote = allowed && attr(element, 'data-recued-autocomplete') === 'off' ? ' [requests autocomplete off]' : '';
    const addressPurpose = allowed ? attr(element, 'data-recued-autofill-address') : undefined;
    const addressPurposeNote = addressPurpose ? ` [autofill ${addressPurpose}]` : '';
    const contactPurpose = allowed ? attr(element, 'data-recued-autofill-contact') : undefined;
    const contactPurposeNote = contactPurpose ? ` [contact autocomplete ${contactPurpose}]` : '';
    const addressSection = allowed ? attr(element, 'data-recued-autofill-section') : undefined;
    const addressSectionNote = /^section-[a-z\d_-]{1,56}$/.test(addressSection ?? '') ? ` [autocomplete section ${addressSection}]` : '';
    const ariaDisabled = allowed && element.attrs.disabled !== true && attr(element, 'aria-disabled')?.toLowerCase() === 'true';
    const inheritedAriaDisabled = allowed && attr(element, 'data-recued-inherited-aria-disabled') === 'true';
    const disabledNote = inheritedAriaDisabled ? ' [ancestor declares disabled]' : ariaDisabled ? ' [declared disabled]' : '';
    const resize = tag === 'textarea' && allowed ? attr(element, 'data-recued-resize-axis') : undefined;
    const resizeNote = resize === 'none' ? ' [resize disabled]' : resize === 'both' ? ' [resizes in both directions]'
      : resize === 'horizontal' || resize === 'vertical' ? ` [resizes ${resize} only]` : '';
    const resizeLimit = (axis: 'width' | 'height'): string => {
      const limit = resize ? attr(element, 'data-recued-resize-max-' + axis) : undefined;
      const pixels = /^(\d{1,8}(?:\.\d{1,6})?)px$/.exec(limit ?? '')?.[1];
      return pixels === undefined ? '' : ` [maximum resize ${axis} ${pixels} CSS px]`;
    };
    const pointerNote = allowed && attr(element, 'data-recued-pointer-events') === 'none' ? ' [pointer events off]' : '';
    const svgPointer = allowed ? attr(element, 'data-recued-svg-pointer-events') : undefined;
    const hitNote = /^(?:stroke|fill|visiblestroke|visiblefill|bounding-box)$/.test(svgPointer ?? '')
      ? ' [SVG pointer-events ' + svgPointer + ']' : '';
    const appearance = allowed && (inputType === 'checkbox' || inputType === 'radio')
      && attr(element, 'data-recued-native-appearance') === 'none' ? ' [CSS appearance none]' : '';
    const cursor = allowed ? attr(element, 'data-recued-resize-cursor') : undefined;
    const cursorHint = allowed ? attr(element, 'data-recued-cursor-hint') : undefined;
    const cursorNote = /^(?:col|row|ew|ns|nwse|nesw|[ewns]|ne|nw|se|sw)-resize$/.test(cursor ?? '') ? ' [CSS cursor ' + cursor + ']'
      : /^(?:help|progress|wait|not-allowed|no-drop)$/.test(cursorHint ?? '') ? ' [CSS cursor ' + cursorHint + ']' : '';
    const caretColor = allowed ? attr(element, 'data-recued-caret-color') : undefined;
    const caretColorNote = caretColor && caretColor.length <= 96 ? ' [CSS caret-color ' + caretColor + ']' : '';
    const placeholderShown = allowed ? attr(element, 'data-recued-placeholder-shown') : undefined;
    const nativePlaceholderNote = placeholderShown === 'true' ? ' [native placeholder showing]'
      : placeholderShown === 'false' ? ' [native placeholder inactive]' : '';
    const incrementalSearch = inputType === 'search' && allowed && element.attrs.incremental === true
      ? ' [native search runs while typing]' : '';
    const contentSizing = allowed && attr(element, 'data-recued-field-sizing') === 'content' ? ' [sizes to text content]' : '';
    const canvasSize = allowed && tag === 'canvas' ? attr(element, 'data-recued-canvas-backing-size') : undefined;
    const canvasNote = /^[1-9]\d{0,8}×[1-9]\d{0,8}$/.test(canvasSize ?? '') ? ` [canvas backing size ${canvasSize} px]` : '';
    const colorNote = allowed && inputType === 'color'
      ? (attr(element, 'data-recued-color-space') === 'display-p3' ? ' [Display P3]' : '')
        + (element.attrs['data-recued-color-alpha'] === true ? ' [supports transparency]' : '') : '';
    const stepAlignment = inputType === 'number' && allowed ? attr(element, 'data-recued-step-alignment') : undefined;
    const nearby = stepAlignment ? attr(element, 'data-recued-step-neighbors') : undefined;
    const calendar = allowed ? calendarStepFormats.get(inputType) : undefined;
    const base = calendar ? attr(element, 'data-recued-' + inputType + '-step-base') : undefined;
    const stepBaseNote = stepAlignment ? ` [native step ${stepAlignment}]`
      : base && calendar?.test(base) ? ` [native ${inputType} step base ${base}]` : '';
    const nearbyStepNote = nearby?.startsWith('values:') ? ` [nearby aligned values ${nearby.slice('values:'.length)}]` : '';
    const markData = allowed && inputType === 'range' ? attr(element, 'data-recued-range-ticks') : undefined;
    const marks = boundedStringList(markData, 24).filter(value => Number.isFinite(Number(value)) && String(Number(value)) === value).join(', ');
    const incompleteMarks = allowed && inputType === 'range' && element.attrs['data-recued-range-ticks-incomplete'] === true;
    const tickNote = marks && marks.length <= 96 && !incompleteMarks ? ' [native tick marks ' + marks + ']'
      : markData || incompleteMarks ? ' [native tick marks in scoped HTML]' : '';
    const timeWrap = allowed && inputType === 'time' && attr(element, 'data-recued-time-wrap') === 'true' ? ' [time range wraps across midnight]' : '';
    const scrollArea = allowed ? scrollAreaOf(element) : '';
    const scrollPosition = scrollArea ? attr(element, 'data-recued-scroll-vertical-position') : undefined;
    const scrollPositionNote = /^(?:top|middle|bottom)$/.test(scrollPosition ?? '') ? ` [vertical scroll at ${scrollPosition}]` : '';
    const horizontalPosition = scrollArea ? attr(element, 'data-recued-scroll-horizontal-position') : undefined;
    const horizontalPositionNote = /^(?:left|middle|right)$/.test(horizontalPosition ?? '') ? ` [horizontal scroll at ${horizontalPosition}]` : '';
    const hiddenScrollbar = scrollArea && attr(element, 'data-recued-scrollbar-hidden') === 'true' ? ' [native scrollbar hidden]' : '';
    const regionTextNote = regionText ? regionText.length <= Math.min(160, lineChars)
      ? ` [region text ${JSON.stringify(regionText)}]` : ' [region text in scoped read]' : '';
    const editActionNote = allowed && kind === 'text editor' && element.attrs['data-recued-focused'] === true
      ? ' [press this editor ref with key set to the character to insert at the caret; type replaces the entire editor]'
      : allowed && kind === 'button' && literal('contenteditable') === 'false' ? ' [click this control]' : '';
    const interactionNote = (requiredPlaceholder ? requirementNote : '') + selectStateNotes + selectButtonNote
      + downloadNote + fileHandoffNote + listboxNote + rowCountNote
      + (requiredPlaceholder ? '' : requirementNote) + requiredRadioGroup + readOnlyNote + disabledSource + multilineNote
      + selectedNote + selectionDirectionNote + offsetsNote + caretNote + areaNote + inputSizeNote + periodNote + preloadNote + pitchNote + mediaControlsNote
      + defaultMuteNote + defaultRateNote + posterNote + currentSourceNote + mediaReadiness + pictureInPictureNote + videoFrameNote + videoFitNote
      + videoPositionNote + bufferNote + continuityNote + playedNote + mediaSeekNote
      + remotePlaybackNote + playbackPlacementNote + autoplayNote + mediaCorsNote
      + mediaTrackNote(element, false) + mediaTrackNote(element, true) + defaultTrackNote + failedTrackNote + mediaChapterNote(element)
      + (attr(element, 'data-recued-media-transcript') === 'supported' ? ' [timed captions: Act read or read-web-element, form:"transcript"]' : '')
      + descriptionTracksNote + mediaNote + captionNote
      + (imageNote ? ` ${imageNote}` : '') + imageObservationNote(element) + canvasNote + altNote
      + (allowed ? textSelectionPolicyNote(element) : '') + (selectAllText && allowed ? ' [selects as a unit]' : '')
      + validationNote + invalidityNote + userInvalidNote + declaredErrorNote + patternNote + errorNote + fileNote + fileMetadata + pickerNote + directoryNote + multipleFiles
      + filterNote + captureNote + struckNote + pressedNote + shortcutNote + accessKeyNote + tabNote + routeNote + actionQueryNote + submitEntryNote + imageSubmitNote + submitTargetNote
      + encodingNote + nativeButtonNote + defaultSubmitter + dialogNote + targetNote + openerNote + languageNote + declaredTypeNote + referrerNote + revealNote
      + contactNote + auditNote + relationshipNote
      + targetFrameNote + textFragmentNote + pageTopNote + pageSequenceNote + linkDragNote + serverMapNote
      + (orientation ? ` [${orientation}]` : '')
      + (roleDescription ? ` [${roleDescription}]` : '') + (textAnnotation ? ` [${textAnnotation}]` : '')
      + (addressNotes ? ' ' + addressNotes : '')
      + resetNote + resetCheckedNote + wrapNote + skipValidation + blockerNote
      + (allowed && attr(element, 'data-recued-textarea-wrap-mode') === 'nowrap' ? ' [soft wrapping disabled]' : '')
      + invokerNote + hoverNote + disclosureNote + popupNote + autocompleteNote + placeholderNote + nativePlaceholderNote
      + incrementalSearch + contentSizing + (accent ? ' [' + accent + ']' : '')
      + keyboardNote + virtualKeyboardNote + spellcheckNote + writingNote + capitalizationNote + autofillNote + addressPurposeNote
      + contactPurposeNote + addressSectionNote + disabledNote
      + resizeNote + resizeLimit('width') + resizeLimit('height') + pointerNote + hitNote + appearance + cursorNote
      + caretColorNote + stepBaseNote + nearbyStepNote + tickNote
      + (allowed ? scrollBehaviorNote(element) : '')
      + rangeNote + rangeStepNote + sliderBounds + rangeTextNote + timeWrap + colorNote
      + disclosureGroupNote(element)
      + (allowed && detailRef.test(attr(element, 'data-recued-controlled-region') ?? '')
        ? ' [controls region, click with then_read_controlled:true]' : '')
      + (scrollArea ? ` [${scrollArea}]` : '') + scrollPositionNote + horizontalPositionNote + hiddenScrollbar + regionTextNote
      + (current ? ` ${current}` : '')
      + (element.attrs['data-recued-keyboard-item'] === true ? ' [keyboard-focused item]' : '')
      + (nestedTreePosition ? ' ' + nestedTreePosition : '')
      + focusNoteOf(element) + editActionNote + (readingFocus ? ' [' + readingFocus + ']' : '')
      + (pasteAffordance ? ' [Paste text with do:"type", delivery:"paste" and this ref. Put the actual text, including tabs and newlines, in value. Finish any data call first and copy its result. $input is literal here.]' : '');
    // An explicit read of an editor includes the current value already
    // allowed in the cleaned capture. Whole-page text still omits it.
    const scopedEdit = element !== scopedTarget ? undefined
      : textareaValue !== undefined ? textareaValue : kind === 'text editor' ? editorLayout ?? ownWhole
          : tag === 'input' && /^(?:text|search|url|tel|email|number|color|range)$/.test(inputType) ? attr(element, 'value') : undefined;
    const scopedState = element !== scopedTarget ? undefined
      : [selectButtonText, fileText, ...pickerLabels, filterText].filter(Boolean).join('\n')
        || (pressedNote ? (named ?? (ownWhole || kind)) + pressedNote : undefined);
    // A button selected directly can be read for its rendered caption.
    const scopedButtonText = element === scopedTarget && (tag === 'button' || kind === 'button')
      ? compactRenderedText(wholeText) || nativeCaption : undefined;
    const imageAlt = nativeImageDrag ? attr(element, 'alt') : undefined;
    const readable = reading?.text ?? scopedEdit ?? scopedState ?? scopedButtonText
      ?? (imageAlt ? `[image: ${imageAlt}]${imageNote}` : control ? '' :
        (ownWhole && compactRenderedText(wholeText)) || named || attr(element, 'alt') || nameInside(element) || '');
    const text = caption === undefined ? readable : element === scopedTarget ? caption : (readable + captionNote).trimStart();
    const plain = current ? `${text || names[0] || kind} ${current}` : text;
    const message = [plain, validation ? `Browser validation for ${names[0] ?? kind}: ${validation}` : '',
      error ? `Error for ${names[0] ?? kind}: ${error}` : ''].filter(Boolean).join(' ');
    pieces.push({ text: shortImageLabel ?? label, ref, typeLabel, ...(limits ? { limits } : {}), ...(suggestions ? { suggestions } : {}),
      ...(boundedNumber ? { boundedNumber } : {}),
      ...(nativeLink || role === 'link' ? { link: true as const } : {}),
      ...(textareaValue && words(label) !== label ? { keepLabelWhitespace: true as const } : {}),
      ...(help ? { help } : {}),
      ...(interactionNote ? { interactionNote } : {}),
      ...(anchor !== undefined ? { anchor } : {}), ...(destination !== undefined ? { destination } : {}),
      ...(sectionLink ? { sectionLink: true as const } : {}),
      ...(whole !== undefined ? { whole } : {}),
      plain: message });
    // What can be acted on inside it (a link in a card that is itself a button) follows it.
    for (const piece of inner) if (piece.ref !== undefined) pieces.push(piece);
  };

  const markCurrent = (element: OutlineElement, pieces: Piece[]) => {
    const marker = currentMarker(element);
    if (marker) pieces.push({ text: ` ${marker} ` });
  };

  const displayNotes = new Set<OutlineElement>();
  const tablesWithRowSpans = new WeakSet<OutlineElement>();
  const withinTableWithRowSpans = (element: OutlineElement): boolean => {
    for (let table = parentOf.get(element); table; table = parentOf.get(table)) {
      if (table.tag === 'table' || ['table', 'grid', 'treegrid'].includes(attr(table, 'role') ?? '')) {
        return tablesWithRowSpans.has(table);
      }
    }
    return false;
  };
  const gridCellRoles = ['cell', 'gridcell', 'columnheader', 'rowheader'];
  const displayEdge = { 'top-to-bottom': 'top', 'bottom-to-top': 'bottom',
    'left-to-right': 'left edge', 'right-to-left': 'right edge' };
  const columnSpan = (cell: OutlineElement): number => {
    const span = Number(attr(cell, 'colspan') ?? attr(cell, 'aria-colspan') ?? 1);
    return Number.isSafeInteger(span) && span >= 1 && span <= 100 ? span : 1;
  };
  const alignDisplayedColumns = (element: OutlineElement, cells: OutlineElement[], labels: string[]): string[] | undefined => {
    const tracks = /^tracks-(\d{1,2}):(\d{1,2}(?:,\d{1,2})*)$/.exec(attr(element, 'data-recued-grid-slots') ?? '');
    if (!tracks) return undefined;
    const count = Number(tracks[1]), starts = tracks[2]!.split(',').map(Number);
    if (count < 2 || count > 24 || cells.length !== starts.length) return undefined;
    const values: string[] = Array(count).fill('—');
    let next = 0;
    for (const [index, cell] of cells.entries()) {
      const start = starts[index]! - 1, end = start + columnSpan(cell);
      if (start < next || end > count) return undefined;
      values.fill(labels[index] || '—', start, end);
      next = end;
    }
    return values;
  };
  const displayOrderNote = (element: OutlineElement): string | undefined => {
    if (displayNotes.size >= 3 || displayNotes.has(element) || ownership.children.has(element)) return undefined;
    const displayed = displayedChildrenOf(element);
    if (!displayed) return undefined;
    const columns = attr(element, 'role') === 'row'
      && (displayed.axis === 'columns' || displayed.axis === undefined && displayed.direction === 'left-to-right');
    // A list of just this row's cells can omit continuations from above.
    if (columns && withinTableWithRowSpans(element)) return undefined;
    const children = displayed.children.map(({ child }) => child);
    const visible = children.map(child => words(textInside(child)) || words(capturedAriaLabel(child) ?? nameInside(child) ?? ''));
    const aligned = displayed.axis === 'columns' ? alignDisplayedColumns(element, children, visible) : undefined;
    const labels = aligned ?? visible.map((label, i) => {
      const cell = children[i]!;
      const span = columns && gridCellRoles.includes(attr(cell, 'role') ?? '') ? columnSpan(cell) : 1;
      return label && span > 1 ? `${label} [spans ${span} columns]` : label;
    });
    if (labels.some(label => !label)) return undefined;
    const order = displayed.axis ? `${displayed.axis} in reading order, ${displayEdge[displayed.direction]} first`
      : displayed.direction.replaceAll('-', ' ');
    const direction = attr(element, 'data-recued-layout-direction');
    const itemOrder = (direction === 'rtl' || direction === 'ltr') && displayed.axis === undefined
      && (displayed.direction === 'left-to-right' || displayed.direction === 'right-to-left')
      ? `Items from the ${displayEdge[displayed.direction]}` : `Displayed ${order}`;
    const note = `[${itemOrder}] ${labels.join(' | ')}`;
    if (note.length > 440) return undefined;
    displayNotes.add(element);
    return note;
  };

  const displayedGridRows = (element: OutlineElement) => {
    if (element.tag === 'table' || !['grid', 'treegrid', 'table', 'rowgroup'].includes(attr(element, 'role') ?? '')) return undefined;
    const order = displayedChildrenOf(element);
    if (!order || (order.axis !== 'rows' && (order.axis !== undefined || order.direction !== 'top-to-bottom'))
      || element.children.some(child => child.kind === 'text' && child.text.trim())) return undefined;
    const rows = element.children.filter(child => child.kind === 'element');
    if (rows.length !== order.children.length || rows.some(row => attr(row, 'role') !== 'row'
      || row.structuralOnly || attr(row, 'aria-rowindex') !== undefined || attr(row, 'aria-colindex') !== undefined)) return undefined;
    // Present the observed order once when these are the same visible rows.
    // Author-provided positions still take priority.
    const headerRows = new Set<OutlineElement>();
    for (const row of rows) {
      const cells = row.children.filter(child => child.kind === 'element');
      if (!cells.length || cells.some(cell => cell.structuralOnly || !gridCellRoles.includes(attr(cell, 'role') ?? '')
        || attr(cell, 'aria-colindex') !== undefined || attr(cell, 'aria-rowindex') !== undefined)) return undefined;
      if (cells.every(cell => attr(cell, 'role') === 'columnheader')) headerRows.add(row);
    }
    const positioned = order.children.map(({ child }) => child);
    if (!positioned.every((row, i) => headerRows.has(row) === headerRows.has(rows[i]!))) return undefined;
    return { rows: positioned, direction: order.axis === 'rows' ? order.direction : undefined };
  };

  const displayedGridCells = (element: OutlineElement): OutlineElement[] | undefined => {
    if (attr(element, 'role') !== 'row' || element.children.some(child => child.kind === 'text' && child.text.trim())) return undefined;
    const cells = element.children.filter(child => child.kind === 'element');
    if (cells.some(cell => cell.structuralOnly || !gridCellRoles.includes(attr(cell, 'role') ?? ''))) return undefined;
    return displayedTableCells(element, cells, withinTableWithRowSpans(element));
  };

  const isTreeItem = (node: OutlineElement): boolean => attr(node, 'role')?.trim().split(/\s+/, 1)[0] === 'treeitem';
  const treeLevel = (node: OutlineElement) =>
    attributeInteger(node, 'aria-level', 1) ?? attributeInteger(node, 'data-recued-tree-level', 1);
  const treeIndent = (node: OutlineElement): number =>
    isTreeItem(node) ? Math.min(12, (treeLevel(node) ?? 1) - 1) : 0;
  const treeItemPosition = (node: OutlineElement): string | undefined => {
    if (!isTreeItem(node)) return undefined;
    const level = treeLevel(node);
    const size = attributeInteger(node, 'aria-setsize', -1);
    const position = attributeInteger(node, 'aria-posinset', 1);
    const total = size === -1 ? 'unknown' : size || undefined;
    const sibling = position !== undefined && (typeof total !== 'number' || position <= total)
      ? `sibling ${position}${total === undefined ? '' : total === 'unknown' ? ', total unknown' : ` of ${total}`}`
      : total === undefined ? '' : `siblings ${total}`;
    const parts = [level === undefined ? '' : `level ${level}`, sibling].filter(Boolean);
    return parts.length ? `[tree ${parts.join(', ')}]` : undefined;
  };
  const markSetPosition = (node: OutlineElement, pieces: Piece[]) => {
    const tree = treeItemPosition(node);
    if (tree) {
      pieces.push({ text: tree + ' ', plain: '' });
      return;
    }
    const { set_position, set_size } = listPositionsOf(node);
    if (set_position === undefined && set_size === undefined) return;
    const total = set_size === -1 ? 'unknown' : set_size;
    const label = set_position === undefined ? `set size ${total}`
      : `set position ${set_position}${total === undefined ? '' : `, total ${total}`}`;
    pieces.push({ text: `[${label}] `, plain: '' });
  };

  const declaredBusy = (node: OutlineElement): string | undefined => {
    const state = attr(node, 'aria-busy');
    return state === 'true' || state === 'false' ? `aria-busy=${state}` : undefined;
  };
  const markBusy = (node: OutlineElement, pieces: Piece[]) => {
    const state = declaredBusy(node);
    if (state) pieces.push({ text: `[${state}] `, plain: '' });
  };
  const declaredSelection = (node: OutlineElement): 'true' | 'false' | undefined => {
    const selected = attr(node, 'aria-selected');
    if (selected !== 'true' && selected !== 'false') return undefined;
    const role = attr(node, 'role')?.trim().split(/\s+/, 1)[0];
    // The select control already captures its native options' live selection.
    return node.tag !== 'option' && role !== undefined && ARIA_SELECTION_ROLES.has(role) ? selected : undefined;
  };
  const markSelection = (node: OutlineElement, pieces: Piece[]) => {
    const selected = declaredSelection(node);
    if (selected !== undefined) pieces.push({ text: selected === 'true' ? '[selected] ' : '[unselected] ', plain: '' });
  };

  const markOutputEvidence = (node: OutlineElement, pieces: Piece[]) => {
    if (node.tag !== 'output') return;
    const reset = node.attrs['data-recued-output-reset-value'];
    if (typeof reset === 'string' && controlScope.allowed.has(node)) {
      const name = words(capturedAriaLabel(node) ?? '').slice(0, 100);
      const label = name ? 'output ' + JSON.stringify(name) + ', ' : 'output, ';
      pieces.push({ text: '', plain: '', annotation: ' [' + label + formResetDescription(reset) + ']' });
    }
    const encoded = attr(node, 'data-recued-output-sources');
    if (!encoded || encoded.length > 2_000) return;
    let sources: unknown;
    try { sources = JSON.parse(encoded); } catch { return; }
    if (Array.isArray(sources) && sources.length > 0 && sources.length <= 16
      && sources.every(source => typeof source === 'string' && source.trim() && source.length <= 160)) {
      pieces.push({ text: ` [from ${sources.join(', ')}]`, plain: '' });
    }
  };

  /** The inline content of a node, into `pieces`. Inside something a person acts on, blocks are
   *  part of its label; elsewhere a block is the caller's to start a line for. */
  const gridReadOnlyNote = (node: OutlineElement): string => {
    const readOnly = attr(node, 'data-recued-gridcell-readonly');
    if (readOnly !== 'true' && readOnly !== 'false') return '';
    const name = words(capturedAriaLabel(node) ?? '').slice(0, 100);
    return '[grid cell' + (name ? ' ' + JSON.stringify(name) : '') + ', ARIA read-only ' + readOnly + ']';
  };
  const regionStateNote = (node: OutlineElement): string => {
    if (!controlScope.allowed.has(node)) return '';
    const staticPolicy = attr(node, 'ref') === undefined
      && (attr(node, 'data-recued-scroll-padding') !== undefined || attr(node, 'data-recued-touch-action') !== undefined
        || attr(node, 'data-recued-scroll-behavior') !== undefined || attr(node, 'data-recued-overflow-x') !== undefined
        || attr(node, 'data-recued-scrollbar-gutter') !== undefined || attr(node, 'data-recued-scrollbar-width') !== undefined
        || attr(node, 'data-recued-scrollbar-colors') !== undefined);
    const layout = attr(node, 'ref') === undefined ? regionLayoutNote(node) : '';
    const appearance = node.tag !== 'img' && attr(node, 'role') === 'img' ? imageAppearanceNote(node) : '';
    const help = attr(node, 'ref') === undefined && (node.tag === 'section' || attr(node, 'role') === 'region')
      ? attr(node, 'data-recued-description') : undefined;
    const readingFocus = attr(node, 'ref') === undefined ? readingAndFocusNote(node) : '';
    const popover = node.attrs['data-recued-popover-visible'] === true ? attr(node, 'popover') : undefined;
    const atomic = attr(node, 'aria-atomic');
    const implicitAtomic = attr(node, 'data-recued-implicit-atomic');
    const live = attr(node, 'aria-live')?.trim().toLowerCase();
    const implicitLive = attr(node, 'data-recued-implicit-live');
    const relevant = attr(node, 'aria-relevant');
    const roleDescription = attr(node, 'ref') === undefined ? roleDescriptionOf(node) : '';
    const orientation = attr(node, 'ref') === undefined ? orientationNoteOf(node) : '';
    const cell = gridReadOnlyNote(node);
    const isSearch = attr(node, 'data-recued-landmark') === 'search';
    const requiredGroup = attr(node, 'role') === 'radiogroup' && attr(node, 'aria-required')?.trim().toLowerCase() === 'true';
    if (!popover && atomic === undefined && !implicitAtomic && !live && !implicitLive && !relevant && !roleDescription && !orientation
      && !staticPolicy && !layout && !readingFocus && !appearance && !help && !cell && !isSearch && !requiredGroup) return '';
    const name = words(capturedAriaLabel(node) ?? '').slice(0, 100);
    const policy = staticPolicy ? scrollBehaviorNote(node) : '';
    const viewport = policy && name ? '[scroll region ' + JSON.stringify(name) + ']' + policy : '';
    const dismissal = popover === 'manual' || popover === 'auto' || popover === 'hint'
      ? `popover="${popover}", native outside-click dismissal=${popover === 'manual' ? 'disabled' : 'enabled'}` : '';
    const announcement = atomic === 'true' ? 'aria-atomic=true, announces whole region'
      : atomic === 'false' ? 'aria-atomic=false, announces changes only'
        : implicitAtomic === 'true' ? 'by default announces the whole region'
          : implicitAtomic === 'false' ? 'by default announces changes only' : '';
    const liveNote = live === 'polite' || live === 'assertive' || live === 'off' ? `live announcements ${live}`
      : implicitLive === 'polite' || implicitLive === 'assertive' ? `default live announcements ${implicitLive}` : '';
    const relevantNote = relevant === 'all' ? 'announces additions, removals, and text changes'
      : relevant ? `announcement changes ${relevant}` : '';
    const evidence = [dismissal, announcement, liveNote, relevantNote, roleDescription, orientation].filter(Boolean).join(' | ');
    const liveState = relevantNote && name ? `[live region label=${JSON.stringify(name)}] [${evidence}]`
      : liveNote && name ? `${name} [${evidence}]` : evidence ? `[${name ? JSON.stringify(name) + ' ' : ''}${evidence}]` : '';
    const placement = layout && name ? '[region ' + JSON.stringify(name) + '] [' + layout + ']' : '';
    const relation = readingFocus ? '[' + (name ? JSON.stringify(name) + ' ' : '') + readingFocus + ']' : '';
    const graphic = appearance && name ? '[image ' + JSON.stringify(name) + ', ' + appearance + ']' : '';
    const description = help && name ? '[region ' + JSON.stringify(name) + ', accessible description ' + JSON.stringify(help) + ']' : '';
    const landmark = isSearch && name ? '[search landmark ' + JSON.stringify(name) + ']' : '';
    const group = requiredGroup && name ? '[radio group ' + JSON.stringify(name) + ', required selection]' : '';
    return [liveState, viewport, placement, relation, graphic, description, cell, landmark, group].filter(Boolean).join(' ');
  };

  // Keep annotation and literal text distinct without repeating the visible text.
  const literalTextField = (node: OutlineElement, annotation: string): Piece | undefined => {
    const onlyChild = node.children.length === 1 ? node.children[0] : undefined;
    const content = onlyChild?.kind === 'text' ? renderedTextOf(node) ?? onlyChild.text : undefined;
    if (!content || words(content) !== content) return undefined;
    const literal = node.tag === 'kbd' && !content.includes('`') ? '`' + content + '` [' + annotation + ']'
      : `[${annotation}, text=${JSON.stringify(content)}]`;
    return literal.length <= lineChars ? { text: literal, plain: content } : undefined;
  };

  const mathNoteOf = (node: OutlineElement): string => {
    const fraction = observedMathOperands(node, 'fraction');
    const root = fraction ? undefined : observedMathOperands(node, 'root');
    const script = fraction || root ? undefined : observedMathScript(node);
    const name = fraction || root || script ? words(capturedAriaLabel(node) ?? '').slice(0, 100) : '';
    if (!name) return '';
    const title = '[math ' + JSON.stringify(name);
    if (fraction) return `${title}, numerator ${JSON.stringify(fraction[0])}, denominator ${JSON.stringify(fraction[1])}]`;
    if (root) return `${title}, radicand ${JSON.stringify(root[0])}, root index ${JSON.stringify(root[1])}]`;
    return script ? `${title}, base ${JSON.stringify(script.base)}, ${script.kind} ${JSON.stringify(script.value)}]` : '';
  };

  const inline = (node: OutlineNode, pieces: Piece[], inLabel = false): void => {
    if (node.kind === 'text') {
      pieces.push(textPiece(node, node.text));
      return;
    }
    reached(node);
    // A nested ref is emitted after its parent. Its tree annotation must
    // travel with that ref when the parent's visible label is assembled.
    const nestedTreePosition = inLabel && attr(node, 'ref') !== undefined ? treeItemPosition(node) : undefined;
    if (!nestedTreePosition) markSetPosition(node, pieces);
    markBusy(node, pieces);
    const regionState = regionStateNote(node);
    if (regionState) pieces.push({ text: regionState + ' ', plain: '' });
    if (attr(node, 'ref') !== undefined) {
      actionable(node, pieces, nestedTreePosition);
      if (defaultDisclosure(node)) for (const child of node.children) inline(child, pieces, true);
      markOutputEvidence(node, pieces);
      return;
    }
    markSelection(node, pieces);
    const order = displayOrderNote(node);
    if (order !== undefined) pieces.push({ text: `${order} `, plain: '' });
    const leadingEmphasis = node === listItemTitle?.emphasis ? literalTextField(node, 'strong') : undefined;
    if (leadingEmphasis) {
      pieces.push(leadingEmphasis);
      return;
    }
    if (node.attrs['data-recued-keyboard-item'] === true) pieces.push({ text: '[keyboard-focused item] ', plain: '' });
    if (!inLabel) markCurrent(node, pieces);
    const math = inLabel ? '' : mathNoteOf(node);
    if (math) pieces.push({ text: math + ' ', plain: '' });
    const caption = !inLabel ? videoCaption(node) : undefined;
    if (caption) {
      pieces.push({ text: ` [caption] ${caption} `, plain: node === scopedTarget ? caption : undefined });
      return;
    }
    if (node.tag === 'svg' && (node.children.length > 0 || attr(node, 'data-recued-svg-label') || attr(node, 'data-recued-svg-view-box'))) {
      svgReadLines(node).forEach((entry, index) => {
        if (index > 0) pieces.push({ text: ' / ' });
        if (Array.isArray(entry)) pieces.push(...entry);
        else inline(entry, pieces, true);
      });
      return;
    }
    const reading = measureReading(node);
    if (reading !== undefined) {
      pieces.push({ text: `[${reading.kind}: ${reading.text}]` });
      const accent = node.tag === 'progress' ? nativeAccent(node) : '';
      if (accent) pieces.push({ text: ' [' + accent + ']', plain: '' });
      return;
    }
    if (node.tag === 'img') {
      // A picture's description can be a sentence; a line shows its start, so the text beside it
      // (its caption) is not what the cut takes.
      const alt = attr(node, 'alt');
      // The line in full and the page's text keep the description whole (slice Q).
      const accessibleName = capturedAriaLabel(node);
      const name = alt || accessibleName;
      if (name) {
        const label = node.attrs['data-recued-image-fallback'] === true ? 'image fallback' : 'image';
        pieces.push(name.length > IMAGE_ALT_CHARS ? { text: `[${label}: ${name.slice(0, IMAGE_ALT_CHARS).trimEnd()}…]`, whole: `[${label}: ${name}]` }
          : { text: `[${label}: ${name}]` });
        if (!inLabel && alt && accessibleName && words(alt) !== words(accessibleName)) {
          pieces.push({ text: ` [accessible name ${JSON.stringify(accessibleName)}]`, plain: '' });
        }
        const description = !inLabel && controlScope.allowed.has(node) ? attr(node, 'data-recued-description') : undefined;
        if (description) pieces.push({ text: ` [description ${JSON.stringify(description)}]`, plain: '' });
        const source = currentImageAddress(node);
        if (source) pieces.push({ text: `[source: ${source}]` });
        const observation = imageObservationNote(node);
        if (observation) pieces.push({ text: observation, plain: '' });
      }
      return;
    }
    if (node.tag === 'br') {
      pieces.push(textPiece(node, verbatimNodes.has(node) ? '\n' : ' '));
      return;
    }
    // A label that names a field already says so on the field.
    if (node.tag === 'label' && attr(node, 'for') && fieldIds.has(attr(node, 'for')!)) return;
    if (!inLabel && BLOCK.has(node.tag)) return;
    if (!inLabel) markAddresses(node, pieces);
    const change = node.tag === 'ins' ? 'inserted' : node.tag === 'del' ? 'deleted' : undefined;
    const changeDate = change ? attr(node, 'datetime') : undefined;
    const annotation = [!inLabel ? textAnnotationOf(node) : '', changeDate ? `${change} at ${changeDate}` : ''].filter(Boolean).join(', ');
    if (annotation) {
      const literal = literalTextField(node, annotation);
      if (literal) {
        pieces.push(literal);
        if (!inLabel) markTextSelectionPolicy(node, pieces);
        markOutputEvidence(node, pieces);
        return;
      }
      pieces.push({ text: `[${annotation}] `, plain: '' });
    }
    const pronunciation = rubyPlacement(node);
    if (pronunciation !== undefined) pieces.push({ text: ` [annotation ${pronunciation}: ` });
    const displayed = renderedTextOf(node);
    if (displayed !== undefined) pieces.push(textPiece(node, displayed));
    else if (readChildrenOf(node).length === 0) {
      // `wbr` and the other void elements hold no space.
      if (!VOID.has(node.tag)) pieces.push({ text: '', gap: true });
      markOutputEvidence(node, pieces);
      return;
    } else {
      for (const child of readChildrenOf(node)) inline(child, pieces, inLabel);
    }
    if (pronunciation !== undefined) pieces.push({ text: ']' });
    if (node.tag === 'time') {
      const datetime = attr(node, 'datetime');
      const shown = words(textInside(node));
      const date = datetime ?? shown;
      const day = calendarDayMs(date);
      const matchesText = date === shown;
      if (shown && day !== null && (matchesText || calendarDayMs(shown) === null)) {
        const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(day).getUTCDay()];
        pieces.push({ text: matchesText ? ` [${weekday}]` : ` [datetime: ${date}, ${weekday}]`, plain: '', calendarDate: date });
      } else if (datetime && !matchesText) {
        pieces.push({ text: ` [datetime: ${datetime}]`, plain: '' });
      }
    }
    if (node.tag === 'data') {
      const value = node.attrs.value;
      if (typeof value === 'string' && value !== words(textInside(node))) {
        const quoted = JSON.stringify(value);
        const note = quoted.length <= lineChars && words(quoted) === quoted
          ? ` [data value: ${quoted}]` : ' [exact data value in HTML]';
        pieces.push({ text: note, plain: '' });
      }
    }
    if (!inLabel) markTextSelectionPolicy(node, pieces);
    markOutputEvidence(node, pieces);
  };

  const svgReadLines = (svg: OutlineElement, separateLabels = false): Array<Piece[] | OutlineElement> => {
    const content = svgLabelsAndContent(svg, separateLabels);
    const name = attr(svg, 'data-recued-svg-label');
    const embedded = new Set(content.flatMap(node => typeof node === 'string' ? [] : elements(node)));
    const lines: Array<Piece[] | OutlineElement> = content.map(node => typeof node === 'string' ? [{ text: node }] : node);
    const description = attr(svg, 'data-recued-svg-description');
    const stroke = attr(svg, 'data-recued-svg-stroke') === 'non-scaling-stroke' ? ' [non-scaling stroke]' : '';
    const dash = attr(svg, 'data-recued-stroke-dasharray');
    const dashNote = /^\d{1,6}(?:\.\d{1,6})?(?:px|%)(?:, \d{1,6}(?:\.\d{1,6})?(?:px|%)){0,7}$/.test(dash ?? '')
      ? ' [CSS stroke-dasharray ' + dash + ', dashed stroke]' : '';
    const phase = attr(svg, 'data-recued-svg-dashoffset');
    const dashPhase = dashNote && /^-?\d{1,6}(?:\.\d{1,6})?(?:px|%)$/.test(phase ?? '') ? ' [SVG stroke-dashoffset ' + phase + ']' : '';
    const fill = attr(svg, 'data-recued-svg-fill-rule') === 'evenodd' ? ' [SVG even-odd fill rule]' : '';
    const symbol = attr(svg, 'data-recued-svg-symbol') ?? '';
    const symbolNote = /^#[a-zA-Z][a-zA-Z0-9_:.\-]{0,119}$/.test(symbol) ? ' [SVG symbol ' + symbol + ']' : '';
    const markers = attr(svg, 'data-recued-svg-marker-placement') ?? '';
    const markerNote = /^(?:start(?: mid)?(?: end)?|mid(?: end)?|end)$/.test(markers) ? ' [SVG marker ' + markers + ']' : '';
    const cap = attr(svg, 'data-recued-svg-stroke-linecap');
    const capNote = cap === 'round' || cap === 'square' ? ' [SVG stroke-linecap ' + cap + ']' : '';
    const join = attr(svg, 'data-recued-svg-stroke-linejoin');
    const joinNote = /^(?:round|bevel|miter-clip|arcs)$/.test(join ?? '') ? ' [SVG stroke-linejoin ' + join + ']' : '';
    const miter = observedSvgMiterLimit(svg);
    const miterNote = miter ? ' [SVG stroke-miterlimit ' + miter + ']' : '';
    const anchor = observedSvgTextAnchor(svg);
    const anchorNote = anchor ? ' [SVG text-anchor ' + anchor + ']' : '';
    const adjustment = attr(svg, 'data-recued-svg-length-adjust');
    const lengthNote = adjustment === 'spacing' || adjustment === 'spacingAndGlyphs' ? ' [SVG lengthAdjust ' + adjustment + ']' : '';
    const operations = attr(svg, 'data-recued-svg-paint-order');
    const paintOrder = isSvgPaintOrder(operations) ? ' [SVG paint order ' + operations.split(' ').join(' → ') + ']' : '';
    const paintNotes = stroke + dashNote + dashPhase + fill + symbolNote + markerNote + capNote + joinNote + miterNote
      + paintOrder + lengthNote + anchorNote;
    if (name && (!content.length || description || paintNotes)) {
      const graphic: Piece[] = [{ text: `[image: ${name}]` }];
      if (description) graphic.push({ text: '', plain: '', annotation: ' [accessible description ' + JSON.stringify(description) + ']' });
      if (paintNotes) graphic.push({ text: '', plain: '', annotation: paintNotes });
      lines.push(graphic);
    }
    const viewBox = attr(svg, 'data-recued-svg-view-box');
    if (viewBox) {
      const label = words(capturedAriaLabel(svg) ?? name ?? '').slice(0, 100);
      const aspect = attr(svg, 'data-recued-svg-aspect-ratio');
      const fit = /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max) (?:meet|slice))$/.test(aspect ?? '')
        ? ', preserveAspectRatio ' + aspect : '';
      lines.unshift([{ text: '', plain: '', annotation: '[' + (label ? JSON.stringify(label) + ' ' : '')
        + 'SVG viewBox ' + viewBox + fit + ']' }]);
    }
    for (const control of elements(svg).filter(node => node !== svg && svgControlRef(node) && !embedded.has(node))) {
      const pieces: Piece[] = [];
      inline(control, pieces);
      lines.push(pieces);
    }
    return lines;
  };

  const headingKeyOf = (piece: Piece): string | undefined => {
    const target = piece.ref !== undefined ? piece.destination : undefined;
    if (!target) return undefined;
    const name = attr(target, 'data-recued-fragment-name');
    if (name && fragmentHeadings.get(name) === target && headingLines.has(name)) return name;
    const id = target.attrs.id;
    return typeof id === 'string' && id !== '' && !/\s/u.test(id) && headingLines.has(id) ? id : undefined;
  };
  const headingLineOf = (piece: Piece): number | undefined => headingLines.get(headingKeyOf(piece) ?? '');

  let listItemTitle: { label: string; seen: boolean; emphasis?: OutlineElement; target?: string } | undefined;
  /** Format a line, cutting at `lineChars` of text and keeping the whole line in its block. */
  const formatLine = (pieces: Piece[], at: number, preformatted: boolean, block?: string, itemLabel?: string, textLimit = lineChars) => {
    type ShownPiece = { text: string; ref: boolean; keepWhitespace?: boolean; relationSource?: string;
      reference?: { destination: OutlineDestination; length: number; suffix: string } };
    const labelText = (piece: Piece, text: string): string =>
      piece.ref !== undefined && piece.keepLabelWhitespace ? trimRenderedEnd(trimRenderedStart(text)) : compactRenderedText(text);
    const show = (piece: Piece, text = piece.text): ShownPiece => {
      if (piece.ref === undefined) {
        const content = piece.struck ? text.replace(/\S(?:[\s\S]*\S)?/u, '~~$&~~') : text;
        return { text: (piece.annotation ?? '') + content, ref: false };
      }
      // Clip the original label first. Swap only a complete value and its flags,
      // spending the two quote characters on parentheses around the limits.
      const number = piece.boundedNumber;
      const name = labelText(piece, number && piece.text.endsWith(number.quoted) && text.endsWith(number.quoted)
        ? text.slice(0, -number.quoted.length) + number.display : text + (piece.limits ?? ''));
      const label = piece.typeLabel ? `${piece.typeLabel}${name ? `: ${name}` : ''}` : name;
      const heading = headingLineOf(piece);
      const suffix = (piece.interactionNote ?? '') + (piece.help ? ` [help: ${piece.help}]` : '');
      const keepWhitespace = piece.keepLabelWhitespace === true;
      const link = `[${label}](${piece.ref})`;
      const relationSource = detailsBySource.has(piece.ref) || controlsBySource.has(piece.ref) ? piece.ref : undefined;
      const withHint = (prefix: string, hint: string, destination?: OutlineDestination): ShownPiece => ({
        text: `${prefix ? `${prefix} ` : ''}${hint}${suffix}`, ref: true, keepWhitespace, relationSource,
        ...(destination ? { reference: { destination, length: hint.length, suffix } } : {}),
      });
      if (heading !== undefined && heading !== at) {
        const fragment = '#' + headingKeyOf(piece)!;
        const caption = piece.sectionLink ? name : '';
        const target = options.region ? `from: ${heading}` : `find: ${JSON.stringify(fragment)}`;
        const hint = `${caption ? `${caption} ` : ''}[section, read(${target})]`;
        const readLink = options.region ? undefined : compactSectionReadLink(fragment, caption || 'section', hint);
        return withHint(piece.sectionLink ? '' : link, hint, { kind: 'section', from: heading,
          ...(caption ? { caption } : {}), ...(readLink ? { readLink } : {}) });
      }
      if (heading === undefined && piece.destination !== undefined) {
        const target = readTargetOf(piece.destination);
        if (target !== undefined) {
          const range = elementRanges.get(piece.destination);
          return withHint(link, `[target, read(${target})]`, range ? { kind: 'target', ...range } : undefined);
        }
      }
      return { text: `[${label}](${piece.ref}${piece.anchor ? ` ${piece.anchor}` : ''})${suffix}`,
        ref: true, keepWhitespace, relationSource };
    };
    // Fill missing spaces around referenced elements at word boundaries.
    const join = (shown: ShownPiece[], compact = false, references?: OutlineReference[]) => shown.reduce((all, next, i) => {
      const collapse = compact && !next.keepWhitespace;
      let text = collapse ? collapseRenderedWhitespace(next.text) : next.text;
      if (compact && /[ \t\n\r\f]$/.test(all)) text = trimRenderedStart(text);
      const touching = i > 0 && (next.ref || shown[i - 1]!.ref) && /[\w)\]…]$/.test(all) && /^[\w[]/.test(text);
      if (references && next.reference) {
        const { destination, length, suffix } = next.reference;
        const end = all.length + Number(touching) + text.length - (collapse ? collapseRenderedWhitespace(suffix) : suffix).length;
        references.push({ offset: end - length, length, destination });
      }
      return all + (touching ? ' ' : '') + text;
    }, '');
    const flatten = (shown: ShownPiece[], raw = join(shown)) => shown.some(piece => piece.keepWhitespace)
      ? trimRenderedEnd(trimRenderedStart(join(shown, true))) : compactRenderedText(raw);
    const shownPieces = pieces.map(piece => show(piece));
    const wholePieces = pieces.map(piece => show(piece, piece.whole ?? piece.text));
    const joined = join(shownPieces);
    // In full: each picture's description whole (slice Q).
    const joinedWhole = join(wholePieces);
    // As the page's text: a link's words, no controls, never cut.
    const joinedPlain = join(pieces.map((piece) => ({ text: piece.plain ?? (piece.ref === undefined ? piece.whole ?? piece.text : ''),
      ref: piece.ref !== undefined })));
    // Preformatted text keeps its line breaks when read in full, and is one line in the outline.
    const flat = flatten(shownPieces, joined);
    const flatWhole = flatten(wholePieces, joinedWhole);
    const keepWhiteSpace = pieces.some(piece => piece.ref === undefined && piece.verbatim);
    const full = preformatted ? joinedWhole.replace(/^\s*\n|\n\s*$/g, '') : keepWhiteSpace ? joinedWhole : flatWhole;
    const plainText = literalScope ? joinedPlain
      : preformatted ? joinedPlain.replace(/^\s*\n|\n\s*$/g, '') : keepWhiteSpace ? joinedPlain : compactRenderedText(joinedPlain);
    const visible = shownPieces.some(piece => piece.keepWhitespace)
      ? flatten(pieces.map((piece, i) => ({ text: piece.text, ref: false, keepWhitespace: shownPieces[i]!.keepWhitespace })))
      : compactRenderedText(pieces.map(piece => piece.text).join(''));
    if (visible.trim() === '' && !pieces.some(piece => piece.ref !== undefined || piece.annotation)) return;
    // An escaped literal carries the spacing without changing outline line addresses.
    const exact = !preformatted && keepWhiteSpace && joined !== flat;
    const quoted = exact && pieces.every(piece => piece.ref === undefined) ? JSON.stringify(joined) : undefined;
    let shown = quoted && quoted.length <= textLimit ? `[verbatim] ${quoted}` : flat;
    let displayPieces = shownPieces;
    // An inline group of native fields can show every current value within
    // one bounded line. Middle clipping would hide fields from that form.
    const fits = visible.length <= textLimit || options.lineChars === undefined && !preformatted
      && flat.length <= PAGE_OUTLINE_INLINE_FORM_CHARS && pieces.filter(piece => piece.ref !== undefined
        && /^(?:input|select|textarea)(?: |$)/.test(piece.typeLabel ?? '')).length >= 2;
    // A line the cut shortens, or whose pictures' descriptions it shortened, has its block.
    if (fits && flatWhole !== flat) {
      // D-335 slice T — only a picture's description was shortened: the mark is at its end, so the
      // text beside it (a caption) reads as whole, as it is. At the line's end it sent a model to
      // read the caption's line again (live, 2026-11-05: every run of a search for one).
      const named = block ?? nextBlock();
      block = named;
      out.blocks.set(named, full);
      const first = pieces.findIndex((piece) => piece.whole !== undefined);
      displayPieces = shownPieces.map((piece, i) => i === first ? { ...piece, text: piece.text.replace('…]', `…(${named})]`) } : piece);
      shown = flatten(displayPieces);
    } else if (!fits) {
      // Slice AU — its start and its end, `…` between: the pieces are spans of the line's text, the
      // start keeps the first `head` characters of it and the end the last `lineChars - head`.
      const texts = pieces.map(piece => piece.ref === undefined ? collapseRenderedWhitespace(piece.text) : labelText(piece, piece.text));
      const total = texts.reduce((sum, text) => sum + text.length, 0);
      const head = Math.round(textLimit * PAGE_OUTLINE_LINE_HEAD_SHARE);
      const tailFrom = total - (textLimit - head);
      const start: ShownPiece[] = [];
      const end: ShownPiece[] = [];
      // A piece holding the whole cut, such as a list naming its options, is one piece: its start
      // and its end, `…` between, never two links with one ref.
      let spanned = false;
      let at = 0;
      pieces.forEach((piece, i) => {
        const text = texts[i]!;
        const from = at;
        at += text.length;
        if (from < head && at > tailFrom) {
          start.push(show(piece, `${trimRenderedEnd(text.slice(0, head - from))}…${trimRenderedStart(text.slice(tailFrom - from))}`));
          spanned = true;
        } else if (from < head) {
          start.push(show(piece, at <= head ? text : `${trimRenderedEnd(text.slice(0, head - from))}…`));
        } else if (at > tailFrom) {
          end.push(show(piece, from >= tailFrom ? text : `…${trimRenderedStart(text.slice(tailFrom - from))}`));
        }
      });
      block ??= nextBlock();
      out.blocks.set(block, full);
      // One `…` where the middle was: a cut inside a text says so once, and a link cut inside its
      // label already says so there. Joined as pieces, so a link keeps the space beside its words.
      const last = start.at(-1);
      const first = end[0];
      const cutInLink = (last?.ref === true && /…(?:\]\(| \[section, )/.test(last.text))
        || (first?.ref === true && /^\[?…/.test(first.text));
      if (!spanned && !cutInLink) {
        if (last !== undefined && !last.ref) last.text = last.text.replace(/…$/, '');
        if (first !== undefined && !first.ref) first.text = first.text.replace(/^…/, '');
      }
      displayPieces = spanned || cutInLink ? [...start, ...end] : [...start, { text: '…', ref: false }, ...end];
      shown = `${flatten(displayPieces)}…(${block})`;
    }
    if (exact && shown === flat) {
      block ??= nextBlock();
      out.blocks.set(block, full);
      shown += ` [verbatim in ${block}]`;
    }
    const references: OutlineReference[] = [];
    if (displayPieces.some(piece => piece.reference)) {
      const joinedDisplay = join(displayPieces, true, references);
      const leading = joinedDisplay.length - trimRenderedStart(joinedDisplay).length;
      for (const reference of references) reference.offset -= leading;
    }
    const relations = detailsBySource.size === 0 && controlsBySource.size === 0 ? []
      : [...new Set(displayPieces.flatMap(piece => piece.relationSource ? [piece.relationSource] : []))];
    let compact: string | undefined;
    if (block !== undefined && itemLabel !== undefined) {
      const leading = pieces.find(piece => piece.ref !== undefined || (piece.plain ?? piece.text).trim());
      const linkedTitle = leading?.ref !== undefined && leading.link === true ? words(leading.plain || leading.text) : '';
      if (itemLabel || linkedTitle) {
        const controls = flatten(wholePieces.filter(piece => piece.ref));
        const title = itemLabel === linkedTitle ? '' : itemLabel;
        compact = [title, controls].filter(Boolean).join(' ');
      }
    }
    return { shown, whole: flatWhole, plain: plainText, block, references, relations, compact };
  };

  let frameDepth = 0;
  const line = (prefix: string, gapped: Piece[], preformatted = false, selectorHint?: string, indent = 0, textLimit?: number) => {
    const pieces = closeGaps(gapped);
    const index = out.lines.length;
    const at = firstLine + index;
    const item = listItemTitle && !listItemTitle.seen && pieces.some(piece => piece.ref !== undefined || (piece.plain ?? piece.text).trim())
      ? listItemTitle : undefined;
    const formatted = formatLine(pieces, at, preformatted, undefined, item?.label, textLimit);
    if (!formatted) return;
    if (item) item.seen = true;
    const address = selectorHint ?? item?.target;
    const locator = address && formatted.plain ? ` [${address}]` : '';
    const shownPrefix = ' '.repeat(frameDepth + indent) + prefix;
    rendered.push(`${shownPrefix}${formatted.shown}${locator}`);
    let calendarDate: string | undefined;
    for (const piece of pieces) {
      if (piece.ref !== undefined || piece.calendarDate === undefined) continue;
      if (calendarDate !== undefined && piece.calendarDate !== calendarDate) {
        calendarDate = undefined;
        break;
      }
      calendarDate = piece.calendarDate;
    }
    const entry: OutlineLine = { text: `${prefix}${formatted.whole}`, plain: formatted.plain === '' ? '' : `${prefix}${formatted.plain}`,
      heading, block: formatted.block, main: inMain,
      ...(calendarDate === undefined ? {} : { calendarDate }),
      ...(locator ? { locator } : {}),
      ...(item || pieces.some(piece => piece.ref !== undefined) ? { compactChild: true } : {}),
      ...(formatted.compact ? { compactItem: shownPrefix + formatted.compact } : {}) };
    const setReferences = (references: OutlineReference[]) => {
      if (references.length === 0) return;
      entry.references = references.map(reference => ({ ...reference, offset: shownPrefix.length + reference.offset }));
    };
    setReferences(formatted.references);
    if (formatted.relations.length) relationSourceLines.set(index, formatted.relations);
    out.lines.push(entry);
    // Forward links get their destination's rendered range after the full walk.
    const pending = pieces.filter(piece => piece.ref !== undefined && piece.destination !== undefined
      && headingLineOf(piece) === undefined && !elementRanges.has(piece.destination));
    if (pending.length) resolveDestinationLines.push(() => {
      if (!pending.some(piece => piece.ref !== undefined && piece.destination !== undefined
        && (headingLineOf(piece) !== undefined || elementRanges.has(piece.destination)))) return;
      const resolved = formatLine(pieces, at, preformatted, formatted.block, item?.label, textLimit);
      if (!resolved) return;
      rendered[index] = `${shownPrefix}${resolved.shown}${locator}`;
      entry.text = `${prefix}${resolved.whole}`;
      entry.block = resolved.block;
      if (resolved.compact) entry.compactItem = shownPrefix + resolved.compact;
      setReferences(resolved.references);
      if (resolved.relations.length) relationSourceLines.set(index, resolved.relations);
      else relationSourceLines.delete(index);
    });
    for (const piece of pieces) {
      if (piece.ref === undefined || !piece.suggestions) continue;
      const { choices, partial } = piece.suggestions;
      const name = `Suggestion values to type into ${piece.ref}${partial ? ' (partial)' : ''}`;
      let row = '';
      for (const choice of choices) {
        if (row && name.length + row.length + choice.length + 5 > lineChars) {
          line(prefix, [{ text: `${name}: ${row}` }]);
          row = '';
        }
        row += row ? ' | ' + choice : choice;
      }
      line(prefix, [{ text: row ? `${name}: ${row}` : name }]);
    }
  };

  const attributeInteger = (element: OutlineElement, name: string, minimum: number): number | undefined => {
    const raw = attr(element, name);
    if (raw === undefined || !/^[+-]?\d+$/.test(raw.trim())) return undefined;
    const value = Number(raw);
    return Number.isSafeInteger(value) && value >= minimum ? value : undefined;
  };
  const isGridRow = (element: OutlineElement) => attr(element, 'role')?.trim().split(/\s+/)[0] === 'row';
  const isGridCell = (element: OutlineElement) => gridCellRoles.includes(attr(element, 'role')?.trim().split(/\s+/)[0] ?? '');
  const isIndexedGridRow = (row: OutlineElement) => isGridRow(row) && (attr(row, 'aria-rowindex') !== undefined
    || attr(row, 'aria-colindex') !== undefined
    || row.children.some(child => child.kind === 'element' && isGridCell(child) && attr(child, 'aria-colindex') !== undefined));
  const flatRow = (row: OutlineElement): OutlineElement[] | undefined => {
    const cells = row.children.filter((child): child is OutlineElement => child.kind === 'element'
      && (row.tag === 'tr' ? CELL.has(child.tag) : !child.structuralOnly && isGridCell(child)));
    if (row.tag !== 'tr' && row.children.some(child => child.kind === 'text' ? child.text.trim() : !cells.includes(child))) return undefined;
    // A `div` in a cell is no reason to break the row: Wikipedia's infobox writes a name as
    // `<div style="display:inline">`, and Hacker News puts its vote arrow in a `center`. The Bridge
    // sends no styles, so only real structure (a list, a paragraph, a table) breaks a row.
    const structured = (node: OutlineNode): boolean => node.kind === 'element' && attr(node, 'ref') === undefined
      && (STRUCTURE.has(node.tag) || isAriaHeading(node) || isBrowserTable(node) || node.children.some(structured));
    return cells.length > 0 && !cells.some((cell) => cell.children.some(structured)) ? cells : undefined;
  };
  /** Something a person can act on that holds blocks with more than two lines' worth of text is a
   *  region of the page (GitHub focuses most of a repository's page), not a label: its own line,
   *  and its content outlined under it. A card holding a title and a line of text stays one link. */
  const region = (element: OutlineElement): boolean => !['input', 'select', 'textarea', 'button'].includes(element.tag)
    // An editor is a field, however much it holds (slice R: an editor's frame's body, mostly).
    && (attr(element, 'contenteditable') === undefined || attr(element, 'contenteditable') === 'false')
    && hasBlock(element) && words(textInside(element)).length > 2 * lineChars;

  /** The lines of a container: its own text between its blocks, then each block, in order. */
  const container = (element: OutlineElement, prefix: string, listDepth: number) => {
    const start = out.lines.length;
    containerLines(element, prefix, listDepth);
    if ((element.tag === 'dt' || element.tag === 'dd') && parentListOf(element)?.tag === 'dl') {
      if (element.tag === 'dt') {
        for (let at = start; at < out.lines.length; at += 1) out.lines[at]!.compactChild = true;
      } else if (start === out.lines.length) {
        noteLine('[value]', '').compactChild = true;
      } else {
        out.lines[start]!.descriptionValue = true;
      }
    }
    rememberElementRange(element, start);
  };
  // Keep a bounded set of nearby formatting instructions intact in the same
  // view as a multiline entry field. The ordinary page-part limit still applies.
  const entryProseLimits = new WeakMap<OutlineElement, number>();
  let entryProseBudget = 640;
  const containerLines = (element: OutlineElement, prefix: string, listDepth: number) => {
    if (rubyPlacement(element) !== undefined) {
      const annotation: Piece[] = [];
      inline(element, annotation);
      line(prefix, annotation);
      return;
    }
    reached(element);
    const entersMain = element === mainElement;
    if (entersMain) inMain = true;
    const tabSize = element.tag === 'pre' ? attr(element, 'data-recued-tab-size') : undefined;
    if (tabSize) noteLine('[computed tab-size ' + tabSize + ']', '');
    if (element.tag === 'pre' && attr(element, 'data-recued-pre-wrap') === 'true') {
      const label = words(capturedAriaLabel(element) ?? '').slice(0, 100);
      noteLine('[preformatted wrapping enabled' + (label ? ' for ' + JSON.stringify(label) : '') + ']', '');
    }
    const ownHeaders = headerNote(element);
    if (ownHeaders) noteLine(ownHeaders, '');
    const shortHeader = headerAlias(element);
    if (shortHeader) noteLine(`[short header ${JSON.stringify(shortHeader)}]`, '');
    const columnLabel = attr(element, 'aria-colindextext');
    if (columnLabel) noteLine(`[column index text ${JSON.stringify(columnLabel)}]`, '');
    const busy = declaredBusy(element);
    if (busy) {
      const name = words(capturedAriaLabel(element) ?? '').slice(0, 100);
      noteLine(name ? `[${busy} on ${name}]` : `[${busy}]`, '');
    }
    const regionState = regionStateNote(element);
    if (regionState) noteLine(regionState, '');
    if (attr(element, 'ref') === undefined && controlScope.allowed.has(element)) {
      const axis = scrollAreaOf(element);
      const path = axis && inPageDocument(element) ? attr(element, 'data-recued-scroll-selector') : undefined;
      const target = axis ? readTargetOf(element) ?? (path && path.length <= 512 ? `selector: ${JSON.stringify(path)}` : undefined) : undefined;
      const name = scrollLandmarks.get(element);
      if (target) noteLine(`[${axis}${name ? ' containing ' + JSON.stringify(name) : ''}] [${target}]`, '');
    }
    if ((attr(element, 'aria-rowcount') !== undefined || attr(element, 'aria-colcount') !== undefined) && isBrowserTable(element)) {
      const rows = attributeInteger(element, 'aria-rowcount', -1);
      const columns = attributeInteger(element, 'aria-colcount', -1);
      const totals = [rows === undefined ? '' : `rows ${rows === -1 ? 'unknown' : rows}`,
        columns === undefined ? '' : `columns ${columns === -1 ? 'unknown' : columns}`].filter(Boolean);
      if (totals.length) noteLine(`[table declared ${totals.join(', ')}]`, '');
    }
    const role = attr(element, 'role')?.trim().split(/\s+/, 1)[0];
    if ((role === 'grid' || role === 'treegrid') && attr(element, 'data-recued-scroll-area') === 'both'
      && controlScope.allowed.has(element)) {
      const label = words(capturedAriaLabel(element) ?? '').slice(0, 100);
      const id = attr(element, 'id');
      const selector = id && /^[A-Za-z][\w-]*$/.test(id) && controlScope.ids.get(id) === element && inPageDocument(element)
        ? ' #' + id : '';
      const positions = ['vertical', 'horizontal'].flatMap(axis => {
        const position = attr(element, 'data-recued-scroll-' + axis + '-position');
        return position && /^(?:top|bottom|left|right|middle)$/.test(position) ? [axis + ' ' + position] : [];
      });
      noteLine('[grid' + (label ? ' ' + JSON.stringify(label) : '') + selector + ' scrolls vertically and horizontally'
        + (positions.length ? '; ' + positions.join(', ') : '')
        + '. For a complete grid, read each horizontal window in every row band, then merge by row and column.]', '');
    }
    const selection = attr(element, 'ref') === undefined ? multiSelectable(element) : undefined;
    if (role === 'tree' || role && selection !== undefined) {
      const name = words(capturedAriaLabel(element) ?? '').slice(0, 160);
      const mode = selection === undefined ? '' : ` aria-multiselectable="${selection}"`;
      noteLine(`[${role === 'tree' ? 'Tree' : role}${name ? ` ${JSON.stringify(name)}` : ''}${mode}]`, '');
    }
    const owned = ownership.lists.get(element), listName = browserListName(element);
    const landmarkKind = attr(element, 'data-recued-landmark') === 'form' ? 'form'
      : role === 'region' || !role && element.tag === 'section' ? 'region'
        : element.tag === 'fieldset' && attr(element, 'ref') === undefined ? 'fieldset' : undefined;
    const landmarkName = landmarkKind ? words(capturedAriaLabel(element) ?? '') : '';
    const namedLandmark = landmarkKind && landmarkName && landmarkName.length <= 200
      ? { kind: landmarkKind, name: landmarkName } as const : undefined;
    const groupLabelAt = listName || namedLandmark ? out.lines.length : undefined;
    const legend = groupLabelAt === undefined && element.tag === 'fieldset'
      ? element.children.find(child => child.kind === 'element' && child.tag === 'legend') : undefined;
    let legendAt: number | undefined;
    const nestedDescription = element.tag === 'dl' && parentListOf(element) !== undefined;
    if (owned || listName || nestedDescription) {
      const label = listName ? ` ${JSON.stringify(listName)}` : '';
      const order = owned ? owned.partial ? ' (partial declared order)' : ' (declared order)' : '';
      const kind = nestedDescription ? 'Nested description list' : 'List';
      const markers = attr(element, 'data-recued-list-marker-position') === 'inside' && controlScope.allowed.has(element)
        ? ', markers inside list items' : '';
      const imageMarkers = attr(element, 'data-recued-list-marker-kind') === 'image' && controlScope.allowed.has(element)
        ? ', CSS image markers' : '';
      const listLabel = noteLine(`[${kind}${label}${order}${markers}${imageMarkers}]`, '');
      if (nestedDescription) listLabel.compactChild = true;
    } else if (namedLandmark) {
      const inputs = namedLandmark.kind === 'fieldset' ? elements(element).filter(node => node.tag === 'input'
        && attr(node, 'type')?.toLowerCase() !== 'hidden' && controlScope.allowed.has(node)).length : 0;
      const count = inputs ? `, ${inputs} observed input${inputs === 1 ? '' : 's'}` : '';
      noteLine(`[${namedLandmark.kind} ${JSON.stringify(namedLandmark.name)}${count}]`, '');
    }
    const gridRows = displayedGridRows(element);
    const gridCells = gridRows ? undefined : displayedGridCells(element);
    const order = gridRows ? undefined : displayOrderNote(element);
    if (gridRows?.direction) noteLine(`[Displayed rows ${gridRows.direction.replaceAll('-', ' ')}]`, '');
    if (order !== undefined) noteLine(order, '');
    if (element.attrs['data-recued-keyboard-item'] === true) {
      const label = words(textInside(element)) || words(capturedAriaLabel(element) ?? '');
      if (label) noteLine(`[keyboard-focused item] ${label.slice(0, 160)}`, '');
    }
    let pieces: Piece[] = [];
    markCurrent(element, pieces);
    markSetPosition(element, pieces);
    markSelection(element, pieces);
    if (element.tag === 'caption' && attr(element, 'data-recued-caption-side') === 'bottom') {
      pieces.push({ text: '[caption below rows] ', plain: '' });
    }
    // Addressable prose can receive a point gesture even when it has no control ref.
    const proseSelector = element.tag === 'p' && attr(element, 'ref') === undefined ? readTargetOf(element) : undefined;
    const firstContentLine = out.lines.length;
    const flush = () => {
      const locator = out.lines.length === firstContentLine && proseSelector && proseSelector.length <= 96
        ? proseSelector : undefined;
      line(prefix, pieces, element.tag === 'pre', locator, treeIndent(element), entryProseLimits.get(element));
      pieces = [];
    };
    if (defaultDisclosure(element)) {
      actionable(element, pieces);
      flush();
    }
    const reading = attr(element, 'ref') === undefined ? measureReading(element) : undefined;
    const displayed = reading ? `[${reading.kind}: ${reading.text}]` : renderedTextOf(element);
    const marker = attr(element, 'data-recued-list-marker') ?? '';
    const annotation = [/^0\d$/.test(marker) ? 'list item' : '', textAnnotationOf(element)].filter(Boolean).join(', ');
    if (attr(element, 'ref') === undefined) markAddresses(element, pieces);
    const literalItem = annotation ? literalTextField(element, annotation) : undefined;
    const children = gridRows?.rows ?? gridCells ?? readChildrenOf(element);
    if (options.lineChars === undefined && entryProseBudget > 0) {
      const field = children.findIndex(child => child.kind === 'element' && child.tag === 'textarea'
        && attr(child, 'ref') && controlScope.allowed.has(child) && !Object.hasOwn(child.attrs, 'disabled')
        && !Object.hasOwn(child.attrs, 'readonly') && attr(child, 'aria-disabled') !== 'true' && attr(child, 'aria-readonly') !== 'true');
      if (field > 0) {
        const beforeField = children.slice(0, field);
        const nearby = namedLandmark || element.tag === 'form' ? beforeField
          : beforeField.filter(child => child.kind === 'element').slice(-4);
        const paragraphs = nearby.flatMap(child => child.kind === 'element' && child.tag === 'p'
          && !child.structuralIncomplete && controlScope.allowed.has(child) ? [{ child, length: compactRenderedText(textInside(child)).length }] : []);
        const total = paragraphs.reduce((length, paragraph) => length + paragraph.length, 0);
        if (total <= entryProseBudget && paragraphs.length <= 3) {
          for (const { child, length } of paragraphs) if (length > lineChars) {
            entryProseLimits.set(child, length);
            entryProseBudget -= length - lineChars;
          }
        }
      }
    }
    const describedImage = (node: OutlineNode): node is OutlineElement => node.kind === 'element' && node.tag === 'img'
      && attr(node, 'ref') === undefined && attr(node, 'data-recued-description') !== undefined;
    const standaloneImages = children.some(describedImage) && children.every(child => child.kind === 'text'
      ? child.text.trim() === '' : child.tag === 'img' || isBlock(child));
    if (annotation && !literalItem) pieces.push({ text: `[${annotation}] `, plain: '' });
    if (literalItem) pieces.push(literalItem);
    else if (displayed !== undefined) pieces.push(textPiece(element, displayed));
    else for (const child of children) {
      if (child === modal || child === legend) flush();
      const start = out.lines.length;
      if (child.kind === 'element' && defaultDisclosure(child)) {
        flush();
        container(child, prefix, listDepth);
      } else if (child.kind === 'element' && isAriaHeading(child)) {
        flush();
        blockLines(child, listDepth);
      } else if (child.kind === 'element' && attr(child, 'ref') !== undefined && region(child)) {
        // A region a person can act on (focus, mostly): its own line, then its content.
        flush();
        const name = attr(child, 'aria-label') ?? attr(child, 'title');
        const scrollBehavior = controlScope.allowed.has(child) ? scrollBehaviorNote(child) : '';
        line(prefix, [{ text: name ?? 'region', ref: attr(child, 'ref')!, typeLabel: scrollAreaOf(child),
          interactionNote: focusNoteOf(child) + scrollBehavior }]);
        container(child, prefix, listDepth);
      } else if (standaloneImages && describedImage(child)
        || child.kind === 'element' && attr(child, 'ref') !== undefined && (observedLayoutRegion(child)
          || (child.tag === 'audio' || child.tag === 'video') && (attr(child, 'data-recued-media-remote-playback') !== undefined
            || attr(child, 'data-recued-media-played') !== undefined || attr(child, 'data-recued-media-description-tracks') !== undefined))) {
        flush();
        inline(child, pieces);
        flush();
      } else if (child.kind === 'element' && attr(child, 'ref') !== undefined && treeItemPosition(child)) {
        flush();
        const item: Piece[] = [];
        inline(child, item);
        line(prefix, item, false, undefined, treeIndent(child));
      } else if (child.kind === 'element' && attr(child, 'ref') === undefined
        && (child === scopedSvgGroup || child.tag === 'svg'
          && (child.children.length > 0 || attr(child, 'data-recued-svg-view-box') || attr(child, 'data-recued-svg-label')))) {
        flush();
        for (const entry of svgReadLines(child, child === scopedSvgGroup)) {
          if (Array.isArray(entry)) line(prefix, entry);
          else container(entry, prefix, listDepth);
        }
      } else if (child.kind === 'element' && attr(child, 'ref') === undefined && isBlock(child)) {
        flush();
        blockLines(child, listDepth);
      } else if (child.kind === 'element' && attr(child, 'ref') === undefined
        && child.tag !== 'img' && child.tag !== 'br' && hasBlock(child)) {
        // A see-through wrapper holding blocks: its own text joins this line, its blocks are lines.
        flush();
        container(child, prefix, listDepth);
      } else {
        inline(child, pieces);
      }
      if (child === modal) {
        flush();
        rememberElementRange(child, start);
      }
      if (child === legend) {
        flush();
        const visible = out.lines.slice(start).findIndex(line => line.plain.trim() !== '');
        if (visible >= 0) legendAt = start + visible;
      }
    }
    if (attr(element, 'ref') === undefined) markTextSelectionPolicy(element, pieces);
    markOutputEvidence(element, pieces);
    flush();
    if (nestedDescription) noteLine('[End nested description list]', '').compactChild = true;
    const labelAt = groupLabelAt ?? legendAt;
    if (labelAt !== undefined) {
      const target = readTargetOf(element);
      out.lines[labelAt]!.labelledGroup = { kind: listName ? 'list' : namedLandmark?.kind ?? 'fieldset', length: out.lines.length - labelAt,
        ...(target ? { target } : {}), ...(owned?.partial ? { partial: true } : {}) };
    }
    if (entersMain) inMain = false;
  };
  const isBlock = (node: OutlineElement): boolean =>
    (node.tag === 'output' && node.attrs['data-recued-block-output'] === true) ||
    BLOCK.has(node.tag) || isBrowserTable(node) || markedList(node) || listedItem(node)
      || isIndexedGridRow(node) || detailAnnotations.has(node);
  const hasBlock = (node: OutlineNode): boolean => node.kind === 'element'
    && readChildrenOf(node).some((child) => child.kind === 'element' && (isAriaHeading(child) || attr(child, 'ref') === undefined
      && (isBlock(child) || child.tag === 'svg' && child.children.length > 0 || hasBlock(child))));

  /** A line written whole, never cut: what the server says about the page, not the page's text. */
  const noteLine = (text: string, plain = text) => {
    const entry: OutlineLine = { text, plain, heading, block: undefined, main: inMain };
    rendered.push(' '.repeat(frameDepth) + text);
    out.lines.push(entry);
    return entry;
  };
  /** Slice R — a frame from another site, which the Bridge names as a page of its own (`page`), or
   *  could not read (`unread`); a frame from this site has its content in place. */
  const frameNote = (element: OutlineElement): string => {
    const title = attr(element, 'title');
    const allowed = controlScope.allowed.has(element);
    const documentTitle = allowed ? attr(element, 'data-recued-frame-document-title') : undefined;
    const embeddedTitle = documentTitle && documentTitle.length <= 160 ? documentTitle : undefined;
    const documentLanguage = allowed ? attr(element, 'data-recued-frame-document-language') : undefined;
    let site: string | undefined;
    try {
      site = new URL(attr(element, 'src') ?? '').host || undefined;
    } catch {
      site = undefined;
    }
    const label = title && (title.length > 60 ? title.slice(0, 60).trimEnd() + '…' : title);
    const documentIdentity = [embeddedTitle ? 'embedded document title ' + JSON.stringify(embeddedTitle) : '',
      documentLanguage ? 'embedded document language ' + documentLanguage : ''].filter(Boolean).join(', ');
    const identity = documentIdentity ? (label ? ' label ' + JSON.stringify(label) + ', ' : ' ')
      + documentIdentity : (label ? ' "' + label + '"' : '');
    const named = identity + (site ? ' from ' + site : '');
    const page = attr(element, 'page');
    const policy = allowed ? attr(element, 'data-recued-frame-form-policy') : undefined;
    const sandbox = policy === 'allow' ? ' Its iframe sandbox permits form submissions.'
      : policy === 'block' ? ' Its iframe sandbox blocks form submissions.' : '';
    const downloadPolicy = allowed ? attr(element, 'data-recued-frame-download-policy') : undefined;
    const downloadSandbox = downloadPolicy === 'allow' ? ' Its iframe sandbox permits downloads.'
      : downloadPolicy === 'block' ? ' Its iframe sandbox blocks downloads.' : '';
    const modalPolicy = allowed ? attr(element, 'data-recued-frame-modal-policy') : undefined;
    const modalSandbox = modalPolicy === 'allow' ? ' Its iframe sandbox permits native modal dialogs.'
      : modalPolicy === 'block' ? ' Its iframe sandbox blocks native modal dialogs.' : '';
    const popupPolicy = allowed ? attr(element, 'data-recued-frame-popup-policy') : undefined;
    const popupSandbox = popupPolicy === 'allow' ? ' Its iframe sandbox permits popups.'
      : popupPolicy === 'block' ? ' Its iframe sandbox blocks popups.' : '';
    const popupInheritance = allowed ? attr(element, 'data-recued-frame-popup-inheritance') : undefined;
    const popupSandboxNote = popupInheritance === 'inherits' ? ' Its popups retain the iframe sandbox.'
      : popupInheritance === 'independent' ? ' Its popup documents use their own sandbox policy.' : '';
    const originPolicy = allowed ? attr(element, 'data-recued-frame-origin-policy') : undefined;
    const originSandbox = originPolicy === 'opaque' ? ' Its iframe sandbox gives the document an opaque origin.'
      : originPolicy === 'same-origin' ? ' Its iframe sandbox retains the document’s origin.' : '';
    const topNavigation = allowed ? attr(element, 'data-recued-frame-top-navigation') : undefined;
    const navigationSandbox = topNavigation === 'activation' ? ' Its iframe sandbox permits top-level navigation with user activation.'
      : topNavigation === 'allow' ? ' Its iframe sandbox permits top-level navigation.'
        : topNavigation === 'block' ? ' Its iframe sandbox blocks top-level navigation.' : '';
    const permissionsPolicy = ([['geolocation', 'Geolocation'], ['camera', 'Camera'], ['microphone', 'Microphone'],
      ['clipboard-read', 'Clipboard reading'], ['clipboard-write', 'Clipboard writing'],
      ['autoplay', 'Autoplay'], ['picture-in-picture', 'Picture-in-picture']] as const)
      .map(([feature, label]) => {
        const policy = allowed ? attr(element, 'data-recued-frame-' + feature) : undefined;
        return policy === 'allow' ? ' ' + label + ' is allowed by the frame permissions policy.'
          : policy === 'block' ? ' ' + label + ' is blocked by the frame permissions policy.' : '';
      }).join('');
    const credentialless = allowed && attr(element, 'data-recued-frame-credentialless') === 'true' ? ' Declared credentialless.' : '';
    const fullscreen = allowed ? attr(element, 'data-recued-frame-fullscreen') : undefined;
    const fullscreenPolicy = fullscreen === 'allow' ? ' Fullscreen is allowed by the frame policy.'
      : fullscreen === 'block' ? ' Fullscreen is blocked by the frame policy.' : '';
    const loading = allowed && attr(element, 'loading') === 'lazy' ? ' Configured for lazy loading.' : '';
    const inline = allowed ? attr(element, 'data-recued-frame-inline') : undefined;
    const source = inline === 'true' ? ' Inline document (srcdoc).' : inline === 'false' ? ' Loaded from a URL.' : '';
    const referrer = allowed ? attr(element, 'data-recued-frame-referrer-policy') : undefined;
    const referrerNote = referrer ? ' Embedded request referrer policy ' + referrer + '.' : '';
    const documentTitleNote = documentTitle && !embeddedTitle ? ' Embedded document title in scoped HTML.' : '';
    const objectContent = allowed ? attr(element, 'data-recued-object-content') : undefined;
    const objectNote = objectContent === 'fallback' ? ' Showing fallback content.'
      : objectContent === 'document' ? ' Loaded an HTML document.'
      : objectContent === 'svg-document' ? ' Loaded an SVG document.' : '';
    const details = sandbox + downloadSandbox + modalSandbox + popupSandbox + popupSandboxNote + originSandbox
      + navigationSandbox + credentialless
      + fullscreenPolicy + permissionsPolicy
      + loading + source + referrerNote + documentTitleNote + objectNote;
    if (page !== undefined) return `(Frame${named}: its content is a page of its own, ${page}; inspect that page to read it or act in it.${details})`;
    if (element.attrs.unread !== undefined) return `(Frame${named}: the Browser Bridge cannot read it.${details})`;
    const kind = element.tag === 'object' ? 'Object' : 'Frame';
    const inPlace = allowed && kind === 'Frame' && element.children.length > 0
      && attr(element, 'data-recued-frame-vertical-scroll') === 'true'
      ? ' Scrollable document. Use scroll with a content ref below to scope movement to this frame.' : '';
    return details || documentIdentity || inPlace || (kind === 'Frame' && element.children.length > 0) ? `(${kind}${named}.${details}${inPlace})` : '';
  };

  const blockLines = (element: OutlineElement, listDepth: number) => {
    const start = out.lines.length;
    const details = headingLevelOf(element) === undefined ? detailsFor(element) : undefined;
    if (details) noteLine(`[Details for ${details}]`, '');
    emitBlockLines(element, listDepth);
    if (details && out.lines.length > start + 1) renderedDetailAnnotations.set(element, firstLine + start);
    rememberElementRange(element, start);
  };
  const emitBlockLines = (element: OutlineElement, listDepth: number) => {
    reached(element);
    const tag = element.tag;
    const math = mathNoteOf(element);
    if (math) noteLine(math, '');
    if (tag === 'iframe' || tag === 'object' || tag === 'embed') {
      const note = frameNote(element);
      if (note) noteLine(note, tag === 'object' ? '' : note);
      if (attr(element, 'page') === undefined && element.attrs.unread === undefined) {
        if (tag === 'iframe') frameDepth++;
        container(element, '', listDepth);
        if (tag === 'iframe') frameDepth--;
      }
      return;
    }
    const level = headingLevelOf(element);
    if (level !== undefined) {
      const pieces: Piece[] = [];
      const displayed = renderedTextOf(element);
      if (isAriaHeading(element) && attr(element, 'ref') !== undefined) inline(element, pieces, true);
      else if (displayed !== undefined) pieces.push(textPiece(element, displayed));
      else for (const child of element.children) inline(child, pieces, true);
      const visibleName = words(closeGaps(pieces).map((piece) => piece.text).join(''));
      heading = declaredHeadingName(element) ?? visibleName;
      if (heading !== visibleName) pieces.push({ text: visibleName ? ` [label: ${heading}]` : heading, plain: '' });
      const textAnnotation = attr(element, 'ref') === undefined ? textAnnotationOf(element) : '';
      if (textAnnotation) pieces.push({ text: ` [${textAnnotation}]`, plain: '' });
      if (attr(element, 'ref') === undefined) markTextSelectionPolicy(element, pieces);
      const before = out.lines.length;
      const annotated: Piece[] = [];
      if (attr(element, 'ref') === undefined) markAddresses(element, annotated);
      markCurrent(element, annotated);
      if (!isAriaHeading(element) || attr(element, 'ref') === undefined) markBusy(element, annotated);
      const details = detailsFor(element);
      const hint = details ? ` (details for ${details})` : '';
      if (hint) pieces.push({ text: hint, plain: '' });
      line(`${'#'.repeat(Math.min(level, 6))} `, annotated.concat(pieces));
      if (hint && rendered[before]?.includes(hint)) renderedDetailAnnotations.set(element, firstLine + before);
      // Its ids (on it, or on a part of it, as older wikis write them) name its line.
      if (out.lines.length > before) {
        out.lines[before]!.headingLevel = level;
        if (heading) headingCounts.set(heading, (headingCounts.get(heading) ?? 0) + 1);
        for (const named of elements(element)) {
          const id = named.attrs.id;
          if (typeof id === 'string' && controlScope.ids.get(id) === named && !headingLines.has(id)) {
            headingLines.set(id, firstLine + before);
          }
        }
        const name = attr(element, 'data-recued-fragment-name');
        if (name && fragmentHeadings.get(name) === element) {
          headingLines.set(name, firstLine + before);
        }
      }
      return;
    }
    if (isBrowserTable(element) && tableSummaries < 3) {
      if (tag === 'table' && controlScope.allowed.has(element)) {
        const fixed = attr(element, 'data-recued-table-layout-policy') === 'fixed' ? 'CSS table-layout fixed' : '';
        const borders = attr(element, 'data-recued-border-collapse') === 'collapse' ? 'CSS border-collapse collapse' : '';
        const empty = attr(element, 'data-recued-empty-cells') === 'hide' ? 'CSS empty-cells hide' : '';
        const collapsed = Number(/^count-([1-9]\d{0,2})$/.exec(attr(element, 'data-recued-collapsed-rows') ?? '')?.[1]);
        const rows = collapsed <= 128 ? `${collapsed} ${collapsed === 1 ? 'row' : 'rows'} collapsed by CSS` : '';
        const spacing = attr(element, 'data-recued-table-border-spacing');
        const borderSpacing = /^\d{1,6}(?:\.\d{1,6})?px(?: \d{1,6}(?:\.\d{1,6})?px)?$/.test(spacing ?? '')
          ? 'CSS border-spacing ' + spacing : '';
        const layout = [fixed, borders, empty, rows, borderSpacing].filter(Boolean).join(', ');
        if (layout) {
          const caption = element.children.find(child => child.kind === 'element' && child.tag === 'caption');
          const name = words(capturedAriaLabel(element) ?? (caption ? textInside(caption) : '')).slice(0, 160);
          noteLine(`[table${name ? ' ' + JSON.stringify(name) : ''}, ${layout}]`, '');
        }
      }
      const summary = browserTableHeaders(element, false, true);
      if (tag === 'table' && options.lineChars === undefined && !summary.spansRows) {
        const rows = element.children.flatMap(child => child.kind !== 'element' ? []
          : child.tag === 'tr' ? [child] : ['thead', 'tbody', 'tfoot'].includes(child.tag)
            ? child.children.filter((row): row is OutlineElement => row.kind === 'element' && row.tag === 'tr') : []);
        if (rows.length <= PAGE_OUTLINE_COMPACT_TABLE_ROWS) rows.forEach(row => compactTableRows.add(row));
      }
      const headers = summary.columns ?? summary.headers;
      if (headers?.length) line('', [{ text: `[table ${summary.columns ? 'columns' : 'header cells'}] ${headers.join(' | ')}` }]);
      if (summary.sort) line('', [{ text: `[table sort] ${summary.sort.header} ${summary.sort.direction}` }]);
      if (summary.spansRows) {
        tablesWithRowSpans.add(element);
      }
      if (summary.ownsMembers) noteLine('[Table declares ARIA-owned rows or cells. Read the table to include them.]', '');
      else if (summary.spansRows) noteLine('[Table cells span rows. Read the table for aligned values.]', '');
      if (headers?.length || summary.sort || summary.spansRows || summary.ownsMembers) tableSummaries++;
    }
    if (tag === 'tr' || isIndexedGridRow(element)) {
      const row = attributeInteger(element, 'aria-rowindex', 1);
      const rowLabel = attr(element, 'aria-rowindextext');
      const rowNote = rowLabel ? `row index text ${JSON.stringify(rowLabel)}` : '';
      const cells = flatRow(element);
      if (cells) {
        const pieces: Piece[] = [];
        if (row !== undefined) pieces.push({ text: `[row ${row}] `, plain: '' });
        if (rowNote && cells.length !== 1) pieces.push({ text: `[${rowNote}] `, plain: '' });
        markCurrent(element, pieces);
        markBusy(element, pieces);
        markSelection(element, pieces);
        const startColumn = attributeInteger(element, 'aria-colindex', 1);
        const contiguous = startColumn !== undefined && !withinTableWithRowSpans(element)
          && cells.every(cell => columnSpan(cell) === 1);
        cells.forEach((cell, i) => {
          if (i > 0) pieces.push({ text: ' | ', ...(tag === 'tr' ? {} : { plain: '' }) });
          markCurrent(cell, pieces);
          markBusy(cell, pieces);
          markSelection(cell, pieces);
          const readOnly = gridReadOnlyNote(cell);
          if (readOnly) pieces.push({ text: readOnly + ' ', plain: '' });
          const declared = attributeInteger(cell, 'aria-colindex', 1);
          const column = declared ?? (contiguous ? startColumn + i : i === 0 ? startColumn : undefined);
          if (column !== undefined && Number.isSafeInteger(column)) pieces.push({ text: `[column ${column}] `, plain: '' });
          const columnLabel = attr(cell, 'aria-colindextext');
          const shortHeader = headerAlias(cell);
          const annotation = [cells.length === 1 ? rowNote : '',
            columnLabel ? `column index text ${JSON.stringify(columnLabel)}` : '',
            shortHeader ? `short header ${JSON.stringify(shortHeader)}` : ''].filter(Boolean).join(', ');
          const literal = annotation ? literalTextField(cell, annotation) : undefined;
          if (literal) pieces.push(literal);
          else {
            if (annotation) pieces.push({ text: `[${annotation}] `, plain: '' });
            const displayed = renderedTextOf(cell);
            if (displayed !== undefined) pieces.push(textPiece(cell, displayed));
            else {
              const start = pieces.length;
              for (const child of cell.children) inline(child, pieces, true);
              if (!pieces.slice(start).some(piece => piece.ref !== undefined || piece.text.trim())) {
                const name = declaredCellName(cell);
                if (name) pieces.push(textPiece(cell, name));
              }
            }
          }
          markTextSelectionPolicy(cell, pieces);
          const headers = headerNote(cell);
          if (headers) pieces.push({ text: ` ${headers}`, plain: '' });
        });
        // Short result tables can keep their column values together within a bounded row.
        const compact = compactTableRows.has(element) && pieces.every(piece => piece.ref === undefined && piece.whole === undefined)
          && compactRenderedText(pieces.map(piece => piece.text).join('')).length <= PAGE_OUTLINE_COMPACT_TABLE_ROW_CHARS;
        const index = out.lines.length;
        line(tag === 'tr' ? '| ' : '', pieces, false, undefined, 0, compact ? PAGE_OUTLINE_COMPACT_TABLE_ROW_CHARS : undefined);
        const rowLine = out.lines[index], shown = rendered[index];
        if (rowLine && shown && !options.region && !frameDepth && options.lineChars === undefined) {
          if (rowLine.block && !severalRecordBlocks && shown.endsWith('…(' + rowLine.block + ')')) {
            const found = clippedRecords(cells, controlScope, rowLine.block, rowLine.text, shown, options.url);
            if (found && out.record_block) { severalRecordBlocks = true; delete out.record_block; }
            else if (found) out.record_block = found;
          }
          // Only the displayed row changes. Retain literal data, offsets, control names and block text.
          const subtitle = !rowLine.block && !rowLine.references && rowSubtitle(element);
          if (subtitle) {
            const prefix = '| ' + subtitle.fused + ' | ';
            if (shown.startsWith(prefix)) rendered[index] = '| ' + subtitle.label + ' | ' + shown.slice(prefix.length);
          }
        }
        return;
      }
      if (row !== undefined) noteLine(`[row ${row}]`, '');
      if (rowNote) noteLine(`[${rowNote}]`, '');
    }
    if (LIST.has(tag) || tag !== 'dl' && markedList(element)) {
      container(element, '', listDepth + 1);
      return;
    }
    if (listedItem(element)) {
      const renderedMarker = attr(element, 'data-recued-list-marker');
      const ordinal = attr(element, 'data-recued-list-ordinal');
      const marker = renderedMarker !== undefined && /^(?:[A-Z]{1,15}|[a-z]{1,15}|0\d)$/.test(renderedMarker) ? `${renderedMarker}. `
        : ordinal !== undefined && /^-?\d{1,10}$/.test(ordinal) ? `${ordinal}. ` : '- ';
      const start = out.lines.length;
      const outerItem = listItemTitle;
      const lead = element.children.find(child => child.kind === 'element' || child.text.trim());
      const emphasis = lead?.kind === 'element' && lead.tag === 'strong' ? lead : undefined;
      const target = emphasis && readTargetOf(element);
      listItemTitle = { label: words(capturedAriaLabel(element) ?? ''), seen: false,
        ...(target && target.length <= 96 ? { emphasis, target } : {}) };
      container(element, `${'  '.repeat(Math.max(0, Math.min(listDepth, 4) - 1))}${marker}`, listDepth);
      listItemTitle = outerItem;
      const title = out.lines[start];
      if (title) title.compactChild = true;
      return;
    }
    if (tag === 'hr') return;
    container(element, tag === 'blockquote' ? '> ' : '', listDepth);
  };

  container(root, '', 0);
  if (noted && modal !== undefined) {
    const range = elementRanges.get(modal);
    const contents = elements(modal);
    const heading = contents.find((element) => headingLevelOf(element) !== undefined);
    const shown = range !== undefined ? out.lines[range.from - firstLine]!.plain : '';
    const label = words(attr(modal, 'aria-label') ?? (heading !== undefined ? declaredHeadingName(heading) ?? textInside(heading) : shown));
    const named = label !== '' ? `: “${label.length > 60 ? `${label.slice(0, 60).trimEnd()}…` : label}”` : '';
    const cover = Object.hasOwn(modal.attrs, 'data-recued-cover');
    const kind = cover ? 'cover' : 'dialog';
    const read = readTargetOf(modal) ?? (range && !options.region ? `from: ${range.from}` : undefined);
    const hint = read !== undefined ? `[${kind}, read(${read})]` : 'Its location is unavailable in this view.';
    const before = `${cover ? PAGE_COVER_NOTE_START : '(A dialog is open'}${named}. `;
    const submitter = cover ? undefined : contents.find(element => controlScope.allowed.has(element)
      && attr(element, 'data-recued-default-submitter') === 'true');
    const submitLabel = submitter && words(capturedAriaLabel(submitter) ?? textInside(submitter));
    const readback = submitter
      ? ` ${submitLabel && submitLabel.length <= 60 ? `“${submitLabel}”` : 'The default submitter'} submits the form. For readback, use the displayed values. Leave the dialog open or use an observed Close or Cancel control if needed.`
      : '';
    const after = cover ? PAGE_COVER_NOTE_TAIL
      : `Use the visible dialog for reading and verification.${readback} Controls behind it are blocked while it is open.`;
    const closedBy = modal.tag === 'dialog' ? attr(modal, 'closedby') : undefined;
    const dismissal = closedBy === 'any' ? ' Native dismissal allows Escape and an outside click.'
      : closedBy === 'closerequest' ? ' Native dismissal allows Escape only.'
        : closedBy === 'none' ? ' Native dismissal gestures are disabled.' : '';
    const note = `${before}${hint} ${after}${dismissal})`;
    rendered[0] = note;
    out.lines[0] = { ...out.lines[0]!, text: note, plain: note,
      ...(range ? { references: [{ offset: before.length, length: hint.length, destination: { kind, ...range } }] } : {}) };
  }
  for (const resolve of resolveDestinationLines) resolve();
  // Duplicate headings need a visible binding to the links that lead to them.
  const linkedHeadings = new Map<number, Set<string>>();
  for (const line of out.lines) for (const { destination } of line.references ?? []) {
    if (destination.kind !== 'section') continue;
    const index = destination.from - firstLine;
    const title = out.lines[index]?.heading;
    if ((headingCounts.get(title ?? '') ?? 0) < 2) continue;
    const captions = linkedHeadings.get(destination.from) ?? new Set<string>();
    if (destination.caption && destination.caption.length <= 80 && captions.size < 2) captions.add(destination.caption);
    linkedHeadings.set(destination.from, captions);
  }
  for (const [from, captions] of linkedHeadings) {
    const sources = [...captions].map(caption => JSON.stringify(caption)).join(' and ');
    rendered[from - firstLine] += ` [line ${from}${sources ? ', destination of ' + sources : ''}]`;
  }
  for (const [target, names] of controllerNames) {
    const range = elementRanges.get(target);
    if (!range) continue;
    const titles = [...names].map(name => JSON.stringify(name)).join(', ');
    rendered[range.from - firstLine] += ` [controlled by ${titles}]`;
  }
  for (const [index, sources] of relationSourceLines) {
    const entry = out.lines[index]!;
    for (const source of sources) {
      const details = detailsBySource.get(source);
      if (details) for (const targetRef of details.targets) {
        const hint = ` [details for ${source}, read(ref: "${targetRef}")]`;
        const offset = rendered[index]!.length;
        rendered[index] += hint;
        entry.text += hint;
        const target = detailsTargets.get(targetRef);
        const annotation = target ? detailAnnotations.get(target) : undefined;
        const at = annotation ? renderedDetailAnnotations.get(annotation) : undefined;
        const range = target ? elementRanges.get(target) : undefined;
        const names = annotation ? detailNames.get(annotation) : undefined;
        if (at !== undefined && range && at >= range.from && at <= range.to
          && names && [...names].slice(0, 3).includes(details.name)
          && out.lines.slice(range.from - firstLine, range.to - firstLine + 1).every(line => line.block === undefined)) {
          (entry.references ??= []).push({ offset, length: hint.length, destination: { kind: 'details', ...range } });
        }
      }
      const controls = controlsBySource.get(source);
      if (controls) for (const targetRef of controls.targets) {
        const hint = ` [controls, read(ref: "${targetRef}")]`;
        const offset = rendered[index]!.length;
        rendered[index] += hint;
        entry.text += hint;
        const target = controlledTargets.get(targetRef);
        const range = target ? elementRanges.get(target) : undefined;
        if (range && target && controllerNames.get(target)?.has(controls.name)
          && out.lines.slice(range.from - firstLine, range.to - firstLine + 1).every(line => line.block === undefined)) {
          const binding = controls.targets.length === 1 ? { controller: source, region: targetRef } : undefined;
          (entry.references ??= []).push({ offset, length: hint.length, destination: { kind: 'controls', ...range, binding } });
        }
      }
    }
  }
  const interval = !options.region && pageRange(controlScope);
  if (interval) out.page_range = interval;
  if (!options.region) {
    const confirmation = confirmationPrompt(controlScope);
    const message = !confirmation && pageMessage(controlScope);
    if (confirmation) out.confirmation = confirmation;
    if (message) out.page_message = message;
  }
  out.shown = rendered;
  out.text = rendered.join('\n');
  out.headings = headingLines;
  out.entries = browserDataEntries(mainElement ?? root, node => sourceLines.get(node), ownership, node => elementRanges.get(node));
  return out;
};

/** A page's latest read, kept for `block`, `find` and `from`. */
interface PageRead {
  entries?: BrowserEntrySnapshot;
  control_evidence?: BrowserControlEvidence;
  identity?: string;
  settled?: boolean;
  url: string;
  title: string;
  truncated: boolean;
  lines: OutlineLine[];
  shown: string[];
  blocks: Map<string, string>;
  hasMain: boolean;
  /** Numbers for cut lines, never reused on this page. */
  next: number;
  /** The first block number of the latest read of the whole page: a lower one named a line of a
   *  read since replaced. */
  firstBlock: number;
  /** When the Bridge read it (slice Q). */
  readAt: number;
  /** An action on the page may have changed it since (slice Q). */
  acted: boolean;
  loading?: boolean;
  /** Positive document readiness evidence, independent of action eligibility. */
  reportedLoading?: boolean;
  used: number;
  whole: boolean;
  /** Slice Y — the controls it names. */
  controls: OutlineControl[];
  /** Slice AL — the line each heading id starts. */
  headings: Map<string, number>;
}

/** The two forms a kept read is answered in: the outline, or the page's text (slice Q). */
export type PageForm = 'outline' | 'text';

/** D-335 slice P — a run of a kept read's lines, as the outline shows them, or as the page's text. */
export interface OutlinePart {
  control_evidence?: BrowserControlEvidence;
  controlledRegions?: Array<{ controller: string; region: string }>;
  url: string;
  title: string;
  text: string;
  /** The same lines with read hints, for diagnostic previews that clip the response again. */
  textWithReadHints?: string;
  /** The same outline with compact reads, for responses that include their call template. */
  textWithSectionLinks?: string;
  /** Exact text for outline lines that only differ by an added locator. */
  plainOutlineLines?: Record<number, string>;
  /** The first line shown and the last line before continuation, counted from 1.
   * A part from past the end holds none: `to` is then `from - 1`. */
  from: number;
  to: number;
  total: number;
  /** Displayed source ranges when an opening outline skips over some section bodies. */
  readRanges?: BrowserReadRange[];
  /** Whether lines of this form come after it. */
  more: boolean;
  truncated: boolean;
  /** The page marks its main content: the text shows only that. */
  hasMain: boolean;
}

export interface PageReadStore {
  /** Full cleaned, visible source lines, independently of response paging. */
  dataSnapshot(page: string): { url: string; title: string; truncated: boolean; loading: boolean;
    lines: Array<{ line: number; text: string; heading: string; level: number; calendar_date?: string }>; entries?: BrowserEntrySnapshot } | undefined;
  /** A fresh element view has its own line space and data capture. Register its refs/blocks
   *  without appending region lines to, or renewing, an existing whole-page capture. */
  region(page: string, read: { url: string; title: string; html: string; truncated: boolean; loading?: boolean;
    control_evidence?: BrowserControlEvidence }, options: { from?: number; form: PageForm; chars?: number }):
    { part: OutlinePart; snapshot: PageReadSnapshot };
  /** Outline a read of `page` and keep it; a read of the whole page replaces the last one, a read
   *  of one part adds its lines. `start` is the kept line this read's first line became: 1 for a
   *  whole page. */
  outline(page: string, read: { url: string; title: string; html: string; truncated: boolean; whole: boolean; loading?: boolean; settled?: boolean; control_evidence?: BrowserControlEvidence }): PageOutline & { start: number };
  /** Slice Q — a new read of the whole page set beside the kept one. The same lines keep the kept
   *  read, its numbers and blocks, and only renew its time; others replace it, and `previous` holds
   *  the lines it had, for a part to go on after the line read last. */
  refresh(page: string, read: { url: string; title: string; html: string; truncated: boolean; loading?: boolean; control_evidence?: BrowserControlEvidence }): { changed: boolean; previous?: OutlineLine[] };
  /** Slice Q — how long ago the Bridge read the whole page, `Infinity` once an action may have changed
   *  it, `undefined` when no read of the whole page is kept (a read of one part alone is not one). */
  age(page: string): number | undefined;
  /** Slice Q — an action on the page changed it, or may have: `find` and `from` read it again. */
  markChanged(page: string): void;
  markLoading(page: string, loading: boolean): void;
  loading(page: string): boolean;
  loadingEvidence(page: string): boolean | undefined;
  /** Slice Y — the controls the kept read of `page` names, whether it is of the whole page or of
   *  parts (`whole`), and whether the page's read stopped before its end (`truncated`); undefined
   *  when none is kept or an action may have changed the page since. */
  controls(page: string): { controls: OutlineControl[]; whole: boolean; truncated: boolean } | undefined;
  /** Comparison only: a loading snapshot must not directly authorize an action. */
  pendingControls(page: string): { controls: OutlineControl[]; whole: boolean; truncated: boolean; url: string } | undefined;
  readIdentity(page: string): string | undefined;
  /** Complete underlying capture, independent of the clipped outline shown to Chat. */
  settledIdentity(page: string): string | undefined;
  /** Slice Z — the control a ref names in the kept read of `page`, even after an action on the page:
   *  a ref names one element for as long as its page lasts. */
  controlOf(page: string, ref: string): OutlineControl | undefined;
  /** D-347 follow-up — where the control `ref` names sits among the kept read's controls of its kind
   *  called as it is (its first name), from 0, and how many there are, even after an action on the
   *  page: the place a ref found again on the next page takes ({@link findControl}). */
  positionOf(page: string, ref: string): ControlPosition | undefined;
  /** Slice Q — the number of the kept line that reads exactly `text`, the nearest to line `near`:
   *  where a line read before a change is now. */
  locate(page: string, text: string, near: number): number | undefined;
  /** A cut line in full, from the page's kept read; `replaced` when it named a line of a read the
   *  page has had since. */
  block(page: string, block: string): { url: string; title: string; text: string } | 'replaced' | undefined;
  /** The kept lines from line `from` on, in the outline or as the page's text, as many as a part
   *  holds (or `chars`) and at least one. `undefined` when nothing of the page is kept. */
  part(page: string, from: number, form?: PageForm, chars?: number, options?: { openingSections?: 'fold' | 'compact' }): OutlinePart | undefined;
  /** Slice T — what changed between `previous` (the lines a read kept before) and the kept read:
   *  each line now there that was not, with its number and as the outline shows it, and each that
   *  went, in order. Lines are matched by their whole text, refs included, so a control the page
   *  drew anew is a line that changed; a note of where keyboard focus is does not count, so focus
   *  moving changes no line. `undefined` when nothing of the page is kept. */
  changes(page: string, previous: readonly OutlineLine[]): PageChanges | undefined;
  /** Every kept line of the page that holds `text`, ignoring case, each after its line number; a
   *  heading with the lines of its section after it. An exact heading `#id` reads that section.
   *  `undefined` when no read of the whole page is kept. */
  find(page: string, text: string): { url: string; title: string; truncated: boolean; matches: number; lines: string;
    read_ranges: BrowserReadRange[]; complete: boolean; next?: number } | undefined;
  /** Slice AJ — the page's text under the headings that hold `text`, ignoring case: each section
   *  whole, from its heading to the next heading of its rank or above, its subsections in it, for
   *  the first {@link PAGE_FIND_SECTIONS} such headings, up to `chars` characters (a part of the text
   *  when none). With no heading holding it, every paragraph that does, whole. `undefined` when no
   *  read of the whole page is kept.
   *  Slice AL — `text` may name several, separated by `|`, each read so; and `#id`, an id a heading
   *  carries, names that heading's section alone. */
  sections(page: string, text: string, chars?: number): PageSections | undefined;
  /** Slice AL — the line a heading carrying `id` starts in the kept read of `page`, if one does. */
  headingLine(page: string, id: string): number | undefined;
}

/** D-335 slice AJ — what a text `find` answers: the page's text under the headings that hold it,
 *  each section whole. The outline's `find` preserves actionable refs and uses its own part budget. */
export interface PageSections {
  read_ranges: BrowserReadRange[];
  url: string;
  title: string;
  truncated: boolean;
  complete: boolean;
  /** How many of the page's lines hold the text, headings or not. */
  matches: number;
  /** How many sections whose heading holds it are answered: 0 when no heading does, and the
   *  paragraphs that hold it are answered instead. */
  sections: number;
  text: string;
  /** The line to read on from with `from`, when they went on past the size asked. */
  next?: number;
}

/** D-335 slice T — what an action changed on a page: the lines new since its last read (as the
 *  outline shows them, with their numbers) and the lines that went. */
export interface PageChanges {
  url: string;
  title: string;
  added: Array<{ number: number; shown: string }>;
  gone: string[];
}

export type PageReadSnapshot = NonNullable<ReturnType<PageReadStore['dataSnapshot']>>;

/** Internal to the tool result, including across the spreads that assemble a batch read. */
export const OUTLINE_WITH_READ_HINTS = Symbol('outline with read hints');
export const OUTLINE_CONTROLLED_REGIONS = Symbol('observed controlled regions');
export const outlineForPreview = (read: Record<string, unknown> & { [OUTLINE_WITH_READ_HINTS]?: string }): string | undefined =>
  read[OUTLINE_WITH_READ_HINTS] ?? (typeof read.outline === 'string' ? read.outline : undefined);

const dataSnapshotOf = (read: Pick<PageRead, 'url' | 'title' | 'truncated' | 'loading' | 'entries' | 'lines' | 'blocks'>): PageReadSnapshot => ({
  url: read.url, title: read.title, truncated: read.truncated, loading: read.loading === true,
  ...(read.entries ? { entries: structuredClone(read.entries) } : {}),
  lines: read.lines.map((line, index) => ({ line: index + 1,
    text: line.plain || (line.block ? read.blocks.get(line.block) : undefined) || line.text,
    heading: line.heading ?? '', level: headingRank(line) ?? 0,
    ...(line.calendarDate ? { calendar_date: line.calendarDate } : {}) })),
});

const rangeHint = (destination: OutlineDestination, to: number) => {
  const { kind, from } = destination;
  // The target's own annotation carries this binding when the full target is in view.
  if (kind === 'details' || kind === 'controls') return '';
  const hint = from === to ? `[${kind}, line ${from}]` : `[${kind}, lines ${from}-${to}]`;
  return kind === 'section' && destination.caption ? `${destination.caption} ${hint}` : hint;
};

const compactSectionReadLink = (fragment: string, label: string, hint: string): string | undefined => {
  const escaped = label.replace(/[\\[\]]/g, '\\$&');
  const link = `[${escaped}](read:${fragment})`;
  return fragment.length <= 200 && !/[()[\]<>"\\\s\x00-\x1f\x7f]/u.test(fragment) && link.length <= hint.length ? link : undefined;
};

/** A section spans its nested headings, up to the next heading of its level or higher. */
const sectionEndInPart = (lines: readonly OutlineLine[], start: number, last: number, endKnown: boolean): number | undefined => {
  const rank = headingRank(lines[start - 1]!);
  if (rank === undefined) return undefined;
  // Check the first line after the excerpt too: a heading there closes a section at `last`.
  for (let at = start; at <= last && at < lines.length; at += 1) {
    const next = headingRank(lines[at]!);
    if (next !== undefined && next <= rank) return at;
  }
  return last === lines.length && endKnown ? last : undefined;
};

interface DisplayedOutlineLine {
  at: number;
  text: string;
  itemOnly?: true;
  sectionRead?: { hint: string; link?: string };
}

const referenceHintsInPart = (taken: readonly DisplayedOutlineLine[], lines: readonly OutlineLine[], ranges: readonly BrowserReadRange[],
  endKnown: boolean, whole: boolean): Pick<OutlinePart, 'text' | 'textWithSectionLinks' | 'controlledRegions'> => {
  const sectionEnds = new Map<number, number | undefined>();
  const withLinks: string[] = [];
  const controlledRegions: NonNullable<OutlinePart['controlledRegions']> = [];
  let hasLinks = false;
  const text = taken.map(({ at, text, itemOnly, sectionRead }) => {
    const references = itemOnly ? [] : lines[at]!.references ?? [];
    let rendered = '', linked = '', offset = 0;
    for (const reference of references) {
      const destination = reference.destination;
      const { from, to, kind } = destination;
      const through = ranges.find(range => from >= range.from && from <= range.to)?.to;
      if (through !== undefined && kind === 'section' && !sectionEnds.has(from)) {
        sectionEnds.set(from, sectionEndInPart(lines, from, through, endKnown && whole));
      }
      const end = to ?? sectionEnds.get(from);
      const range = through !== undefined && end !== undefined && end <= through && (end < lines.length || endKnown)
        ? rangeHint(destination, end) : undefined;
      if (range !== undefined && destination.kind === 'controls' && destination.binding) {
        controlledRegions.push(destination.binding);
      }
      const readLink = range === undefined && kind === 'section' ? destination.readLink : undefined;
      if (range === undefined && readLink === undefined) continue;
      const before = text.slice(offset, reference.offset);
      offset = reference.offset + reference.length;
      const hint = range ?? text.slice(reference.offset, offset);
      rendered += before + hint;
      linked += before + (readLink ?? hint);
      hasLinks ||= readLink !== undefined;
    }
    const tail = text.slice(offset);
    hasLinks ||= sectionRead?.link !== undefined;
    withLinks.push(linked + tail + (sectionRead?.link ?? sectionRead?.hint ?? ''));
    return rendered + tail + (sectionRead?.hint ?? '');
  }).join('\n');
  return { text, ...(hasLinks ? { textWithSectionLinks: withLinks.join('\n') } : {}),
    ...(controlledRegions.length ? { controlledRegions } : {}) };
};

/** The outermost content heading still open at the excerpt boundary. A
 * leading level-one heading names the document. The next line can close an
 * entire section even when that next heading does not fit. */
const cutSectionHeading = (lines: readonly OutlineLine[], last: number): number | undefined => {
  const title = lines.findIndex(line => line.headingLevel === 1);
  let nextRank = lines[last + 1]?.headingLevel ?? Infinity;
  let cut: number | undefined;
  for (let at = last; at >= 0; at -= 1) {
    const rank = lines[at]!.headingLevel;
    if (rank === undefined || rank >= nextRank) continue;
    nextRank = rank;
    if (at !== title) cut = at;
  }
  return cut;
};

type OutlinePartRead = Pick<PageRead, 'url' | 'title' | 'shown' | 'lines' | 'headings' | 'hasMain' | 'truncated' | 'acted' | 'loading'
  | 'whole' | 'control_evidence'>;

const outlineLineSize = (line: OutlineLine, text: string, total: number): number =>
  text.length + 1 + (line.references?.reduce((size, ref) =>
    size + Math.max(0, rangeHint(ref.destination, ref.destination.to ?? total).length - ref.length), 0) ?? 0);

const startsOutlineSection = (line: OutlineLine): boolean => line.headingLevel !== undefined || line.labelledGroup !== undefined;

const displayedOutlineText = (read: OutlinePartRead, at: number): string | undefined => {
  const text = read.shown[at];
  const target = read.whole ? read.lines[at]?.labelledGroup?.target : undefined;
  return text !== undefined && target?.startsWith('selector: ') && target.length <= 96 ? `${text} [${target}]` : text;
};

const outlineSectionReadLine = (read: OutlinePartRead, at: number, id?: string): DisplayedOutlineLine => {
  const group = read.lines[at]!.labelledGroup;
  if (group) {
    const target = (read.whole ? group.target : undefined) ?? `from: ${at + 1}`;
    return { at, text: read.shown[at]!, sectionRead: { hint: ` [${group.kind}, read(${target})]` } };
  }
  const fragment = read.whole && id !== undefined ? `#${id}` : undefined;
  const hint = fragment === undefined ? ` [section, read(from: ${at + 1})]`
    : ` [section, read(find: ${JSON.stringify(fragment)})]`;
  const link = fragment === undefined ? undefined : compactSectionReadLink(fragment, 'read section', hint);
  return { at, text: read.shown[at]!, sectionRead: { hint, ...(link ? { link: ` ${link}` } : {}) } };
};

/** Keep the ordinary opening prefix, then budget for headings and named groups.
 * Expand the smallest full sections first. Compact sections keep item titles,
 * term and value boundaries, and controls together. Use any remaining space
 * for complete subsections inside those compact previews. */
const openingOverview = (read: OutlinePartRead, prefix: DisplayedOutlineLine[], start: number,
  budget: number): DisplayedOutlineLine[] | undefined => {
  const { lines, shown } = read;
  if (!lines[start] || !startsOutlineSection(lines[start]) || start === lines.findIndex(line => line.headingLevel === 1)) return;
  const ids = new Map<number, string>();
  for (const [name, line] of read.headings) {
    if (!ids.has(line) && /^[\p{L}\p{M}\p{N}_-]{1,199}$/u.test(name)) ids.set(line, name);
  }
  const size = (item: DisplayedOutlineLine) => (item.itemOnly ? item.text.length + 1 : outlineLineSize(lines[item.at]!, item.text, lines.length))
    + (item.sectionRead?.hint.length ?? 0);
  const lineSize = (at: number) => outlineLineSize(lines[at]!, displayedOutlineText(read, at)!, lines.length);
  const fullSection = (at: number, end: number) => shown.slice(at, end).map((_, index) => ({
    at: at + index, text: displayedOutlineText(read, at + index)!,
  }));
  const sectionHeader = (at: number) => outlineSectionReadLine(read, at, ids.get(at + 1));
  let room = budget - prefix.reduce((sum, item) => sum + size(item), 0);
  const sections: Array<{ at: number; end: number; upgrade: number; display: DisplayedOutlineLine[] }> = [];
  for (let at = start; at < lines.length;) {
    const line = lines[at]!;
    const stub = startsOutlineSection(line) ? sectionHeader(at) : undefined;
    const stubSize = stub ? size(stub) : 0;
    if (stubSize > room) break;
    room -= stubSize;
    const { headingLevel: rank, labelledGroup: group } = line;
    let end = at + 1;
    let fullSize = lineSize(at);
    for (; end < lines.length; end += 1) {
      const next = lines[end]!;
      const boundary = group ? end >= at + group.length
        : rank === undefined ? startsOutlineSection(next) : (next.headingLevel ?? Infinity) <= rank;
      if (boundary) break;
      fullSize += lineSize(end);
    }
    const closed = !group?.partial && (end < lines.length || !read.loading);
    sections.push({ at, end, upgrade: closed ? fullSize - stubSize : Infinity, display: stub ? [stub] : [] });
    at = end;
  }
  if (sections.length === 0 && prefix.length === 0) return;
  for (const section of [...sections].sort((a, b) => a.upgrade - b.upgrade)) {
    if (section.upgrade > room) break;
    room -= section.upgrade;
    section.display = fullSection(section.at, section.end);
  }
  for (const section of sections) {
    if (!section.display[0]?.sectionRead || !Number.isFinite(section.upgrade)) continue;
    const children: DisplayedOutlineLine[] = [];
    let used = 0;
    for (let at = section.at + 1; at < section.end; at += 1) {
      const line = lines[at]!;
      const items: DisplayedOutlineLine[] = line.descriptionValue ? [{ at, text: ' [value]', itemOnly: true }] : [];
      const header = startsOutlineSection(line);
      if (header || line.compactChild) {
        const compact = header ? undefined : line.compactItem;
        if (line.block !== undefined && !compact || line.labelledGroup?.partial) {
          children.length = 0;
          break;
        }
        items.push(header ? sectionHeader(at)
          : compact ? { at, text: compact, itemOnly: true } : { at, text: shown[at]! });
      }
      used += items.reduce((total, item) => total + size(item), 0);
      if (used > room) {
        children.length = 0;
        break;
      }
      children.push(...items);
    }
    if (children.length === 0) continue;
    room -= used;
    section.display.push(...children);
  }
  for (const { display, end: sectionEnd } of sections) {
    if (!display[0]?.sectionRead || display.length < 2) continue;
    const groupEnds = [sectionEnd];
    const nested: Array<{ at: number; end: number; width: number }> = [];
    for (const { at, sectionRead } of display.slice(1)) {
      if (!sectionRead) continue;
      // A heading in a named group stops at that group's boundary.
      while (at >= groupEnds.at(-1)!) groupEnds.pop();
      const boundary = groupEnds.at(-1)!;
      const group = lines[at]!.labelledGroup;
      const end = group ? at + group.length : sectionEndInPart(lines, at + 1, boundary - 1, false) ?? boundary;
      if (group) groupEnds.push(Math.min(boundary, end));
      if (end > boundary || group?.partial) continue;
      let width = 0;
      for (let line = at; line < end && width <= budget; line += 1) width += lineSize(line);
      if (width <= budget) nested.push({ at, end, width });
    }
    for (const { at, end, width } of nested.sort((a, b) => a.width - b.width)) {
      // A previously expanded ancestor may already include this section.
      const from = display.findIndex(item => item.at === at && item.sectionRead !== undefined);
      if (from < 0) continue;
      let stop = from, previousWidth = 0;
      while (stop < display.length && display[stop]!.at < end) previousWidth += size(display[stop++]!);
      const extra = width - previousWidth;
      if (extra > room) continue;
      room -= extra;
      display.splice(from, stop - from, ...fullSection(at, end));
    }
  }
  return prefix.concat(sections.flatMap(section => section.display));
};

const outlinePart = (read: OutlinePartRead, from: number, form: PageForm, chars?: number,
  openingSections?: 'fold' | 'compact'): OutlinePart => {
  const budget = chars ?? (form === 'text' ? PAGE_TEXT_PART_CHARS : PAGE_OUTLINE_PART_CHARS);
  let taken: DisplayedOutlineLine[] = [];
  let size = 0, first = -1, last = -1, more = false;
  for (let at = Math.max(0, from - 1); at < read.lines.length; at += 1) {
    const line = read.lines[at]!;
    const text = form === 'outline' ? displayedOutlineText(read, at) : line.plain !== '' && (line.main || !read.hasMain) ? line.plain : undefined;
    if (text === undefined) continue;
    // Reserve space for the larger hint; picking the excerpt comes before choosing its hints.
    const width = form === 'outline' ? outlineLineSize(line, text, read.lines.length) : text.length + 1;
    if (taken.length > 0 && size + width > budget) { more = true; break; }
    taken.push({ at, text }); size += width;
    if (first < 0) first = at;
    last = at;
  }
  const opening = openingSections && form === 'outline' && from === 1;
  let cut = opening && (more || read.truncated)
    ? cutSectionHeading(read.lines, last) : undefined;
  if (opening && openingSections === 'compact' && (more || read.truncated)) {
    const group = read.lines.findIndex((line, at) => at <= last && line.labelledGroup !== undefined
      && (at + line.labelledGroup.length > last + 1 || read.truncated && at + line.labelledGroup.length === read.lines.length));
    if (group >= 0 && (cut === undefined || group < cut)) cut = group;
  }
  const rest = cut ?? last + 1;
  const overview = opening && openingSections === 'compact' && more && !read.truncated
    ? openingOverview(read, taken.slice(0, rest), rest, budget) : undefined;
  let readRanges: BrowserReadRange[] | undefined;
  if (overview) {
    taken = overview;
    // Title projections omit prose from their source line. Keep those lines
    // available to continuation and out of the retained entry view's ranges.
    const ranges = browserReadRanges(taken.filter(item => !item.itemOnly).map(item => item.at + 1));
    last = (ranges[0]?.to ?? 0) - 1;
    if (ranges.length > 1) readRanges = ranges;
    more = last + 1 < read.lines.length;
  } else if (cut !== undefined) {
    const line = cut + 1;
    const id = [...read.headings].find(([name, at]) => at === line && name.length > 0 && name.length <= 199 && name === name.trim())?.[0];
    taken.length = cut - first + 1;
    taken[taken.length - 1] = outlineSectionReadLine(read, cut, id);
    last = cut;
    more = last + 1 < read.lines.length;
  }
  const withReads = taken.map(line => line.text + (line.sectionRead?.hint ?? '')).join('\n');
  const rendered = form === 'outline'
    ? referenceHintsInPart(taken, read.lines, readRanges ?? [{ from: first + 1, to: last + 1 }],
      !read.truncated && !read.loading && !read.acted, read.whole)
    : { text: withReads };
  const shownLines = form === 'outline' ? (rendered.textWithSectionLinks ?? rendered.text).split('\n') : [];
  const plainOutlineLines: Record<number, string> = {};
  let plainChars = 0;
  if (shownLines.length === taken.length) {
    for (const [index, line] of taken.entries()) {
      const { plain, locator } = read.lines[line.at]!;
      if (!locator || !plain || line.itemOnly || shownLines[index] !== plain + locator) continue;
      if (plainChars + plain.length > 2_000) break;
      plainOutlineLines[index] = plain;
      plainChars += plain.length;
    }
  }
  return { url: read.url, title: read.title, ...rendered,
    ...(plainChars ? { plainOutlineLines } : {}),
    ...(rendered.text !== withReads ? { textWithReadHints: withReads } : {}), ...(readRanges ? { readRanges } : {}),
    from: first < 0 ? from : first + 1,
    to: first < 0 ? from - 1 : last + 1, total: read.lines.length, more, truncated: read.truncated, hasMain: read.hasMain,
    ...(!read.acted && !read.loading && read.control_evidence ? { control_evidence: read.control_evidence } : {}) };
};

// Fold nonbreaking spaces for matching and clipping while keeping the original
// line and its offsets for the returned evidence.
const findText = (text: string): string => text.toLowerCase().replace(/[\u00a0\u202f]/gu, ' ');

/** A line as `find` shows it: a long one around the text, or from its start. */
const clipLine = (line: OutlineLine, needle?: string): string => {
  const body = line.text;
  if (body.length <= PAGE_FIND_LINE_CHARS) return body;
  const at = needle === undefined ? 0 : Math.max(0, findText(body).indexOf(needle) - Math.floor(PAGE_FIND_LINE_CHARS / 3));
  return `${at > 0 ? '…' : ''}${body.slice(at, at + PAGE_FIND_LINE_CHARS)}…${line.block ? `(${line.block})` : ''}`;
};
const headingRank = (line: OutlineLine): number | undefined => line.headingLevel ?? /^(#{1,6}) /.exec(line.text)?.[1]!.length;
/** Slice AL — the texts a `find` names: several separated by `|`, each without case. */
const findNeedles = (text: string): string[] => text.split('|').map((piece) => findText(piece.trim()))
  .filter((piece) => piece !== '');

export const createPageReadStore = (options: { now?: () => number; ttlMs?: number; maxPages?: number } = {}): PageReadStore => {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? PAGE_READ_TTL_MS;
  const maxPages = options.maxPages ?? PAGE_READ_MAX_PAGES;
  // Insertion order is use order: a Map iterates the least recently used first.
  const reads = new Map<string, PageRead>();
  const sweep = () => {
    for (const [page, read] of reads) {
      if (read.used > now() - ttlMs && reads.size <= maxPages) break;
      reads.delete(page);
    }
  };
  const touch = (page: string): PageRead | undefined => {
    sweep();
    const read = reads.get(page);
    if (!read) return undefined;
    read.used = now();
    reads.delete(page);
    reads.set(page, read);
    return read;
  };
  const identityOf = (read: { url: string; html: string; truncated: boolean }) =>
    createHash('sha256').update(JSON.stringify([read.url, read.truncated, read.html])).digest('hex');
  const keepWhole = (page: string, read: { url: string; title: string; html: string; truncated: boolean; loading?: boolean; settled?: boolean; control_evidence?: BrowserControlEvidence }, outline: PageOutline, next: number, firstBlock: number) => {
    reads.delete(page);
    reads.set(page, { identity: identityOf(read), url: read.url, title: read.title, truncated: read.truncated, lines: outline.lines, shown: outline.shown,
      blocks: outline.blocks, hasMain: outline.hasMain, next, firstBlock, readAt: now(), acted: false, used: now(), whole: true,
      controls: outline.controls, headings: outline.headings, control_evidence: read.control_evidence, entries: outline.entries,
      reportedLoading: read.loading, settled: read.settled });
    sweep();
  };
  return {
    dataSnapshot(page) {
      const read = touch(page);
      if (!read?.whole) return undefined;
      return dataSnapshotOf(read);
    },
    region(page, read, options) {
      const kept = touch(page);
      let next = kept?.next ?? 0;
      const firstBlock = next + 1;
      const outline = outlinePage(read.html, { nextBlock: () => `b${String(++next)}`, url: read.url, region: true });
      if (!kept) {
        keepWhole(page, read, outline, next, firstBlock);
        reads.get(page)!.whole = false;
      } else {
        kept.next = next;
        for (const [block, text] of outline.blocks) kept.blocks.set(block, text);
        const controls = new Map(kept.controls.map(control => [control.ref, control]));
        for (const control of outline.controls) controls.set(control.ref, control);
        kept.controls = [...controls.values()];
        // A region never establishes that the rest of a loading/changed page settled.
        if (read.loading === true) kept.loading = true;
      }
      const local = { ...outline, ...read, loading: read.loading === true, acted: false, whole: false };
      // An explicit line can ask to expand a heading folded at local line 1.
      const openingSections = options.from === undefined ? 'compact' : undefined;
      return { part: outlinePart(local, options.from ?? 1, options.form, options.chars, openingSections), snapshot: dataSnapshotOf(local) };
    },
    outline(page, read) {
      const kept = touch(page);
      let next = kept?.next ?? 0;
      const firstBlock = next + 1;
      const adds = !read.whole && kept !== undefined;
      const outline = outlinePage(read.html, { nextBlock: () => `b${String(++next)}`, url: read.url,
        firstLine: adds ? kept.lines.length + 1 : 1 });
      if (!adds) {
        keepWhole(page, read, outline, next, firstBlock);
        if (!read.whole) reads.get(page)!.whole = false;
        return { ...outline, start: 1 };
      }
      reads.delete(page);
      reads.set(page, { ...kept, identity: undefined, lines: [...kept.lines, ...outline.lines], shown: [...kept.shown, ...outline.shown],
        blocks: new Map([...kept.blocks, ...outline.blocks]), hasMain: kept.hasMain || outline.hasMain, next, used: now(),
        controls: [...kept.controls, ...outline.controls.filter((control) => !kept.controls.some((k) => k.ref === control.ref))],
        headings: new Map([...kept.headings, ...outline.headings]), control_evidence: read.control_evidence });
      sweep();
      return { ...outline, start: kept.lines.length + 1 };
    },
    refresh(page, read) {
      const kept = touch(page);
      let next = kept?.next ?? 0;
      const firstBlock = next + 1;
      const outline = outlinePage(read.html, { nextBlock: () => `b${String(++next)}`, url: read.url });
      const sameLines = (key: (text: string) => string) => kept !== undefined && kept.truncated === read.truncated
        && kept.lines.length === outline.lines.length
        && kept.lines.every((line, i) => key(line.text) === key(outline.lines[i]!.text));
      if (kept !== undefined && sameLines((text) => text)) {
        kept.identity = identityOf(read);
        kept.settled = undefined;
        kept.controls = outline.controls;
        // Heading ids and semantic entry boundaries can change without changing visible text.
        kept.headings = outline.headings;
        kept.entries = outline.entries;
        kept.control_evidence = read.control_evidence;
        kept.readAt = now();
        kept.acted = false;
        kept.loading = false;
        kept.reportedLoading = read.loading;
        kept.whole = true;
        return { changed: false };
      }
      // Only keyboard focus moved, as a click moves it: the page reads as it did. The new read is the
      // one kept, so its notes say where focus is now.
      const focusMoved = sameLines(withoutFocusNotes);
      keepWhole(page, read, outline, next, firstBlock);
      // A read of one part replaced by the whole page is not a change the page made.
      return kept?.whole && !focusMoved ? { changed: true, previous: kept.lines } : { changed: false };
    },
    age(page) {
      const read = reads.get(page);
      return read === undefined || !read.whole ? undefined : read.acted || read.loading ? Infinity : now() - read.readAt;
    },
    markChanged(page) {
      const read = reads.get(page);
      if (read) read.acted = true;
    },
    markLoading(page, loading) { const read = reads.get(page); if (read) read.loading = loading; },
    loading(page) { return reads.get(page)?.loading === true; },
    loadingEvidence(page) { return reads.get(page)?.reportedLoading; },
    controls(page) {
      const read = reads.get(page);
      return read === undefined || read.acted || read.loading ? undefined : { controls: read.controls, whole: read.whole, truncated: read.truncated };
    },
    pendingControls(page) {
      const read = reads.get(page);
      return !read || read.acted || !read.loading ? undefined
        : { controls: read.controls, whole: read.whole, truncated: read.truncated, url: read.url };
    },
    readIdentity(page) { const read = reads.get(page); return read?.whole && !read.acted ? read.identity : undefined; },
    settledIdentity(page) {
      const read = touch(page);
      if (!read?.whole || !read.identity || !read.url || !read.settled || read.acted
        || read.truncated || read.loading || read.reportedLoading !== false) return;
      return createHash('sha256').update(JSON.stringify([read.identity, read.title])).digest('hex');
    },
    controlOf(page, ref) {
      return reads.get(page)?.controls.find((control) => control.ref === ref);
    },
    positionOf(page, ref) {
      const controls = reads.get(page)?.controls ?? [];
      const control = controls.find((each) => each.ref === ref);
      if (control?.names[0] === undefined) return undefined;
      const same = namedExactly(ofRole(controls, control.kind), control.names[0]);
      return { at: same.indexOf(control), of: same.length };
    },
    locate(page, text, near) {
      const read = reads.get(page);
      let best: number | undefined;
      const wanted = withoutFocusNotes(text);
      read?.lines.forEach((line, at) => {
        if (withoutFocusNotes(line.text) === wanted && (best === undefined || Math.abs(at + 1 - near) < Math.abs(best - near))) {
          best = at + 1;
        }
      });
      return best;
    },
    block(page, block) {
      const read = touch(page);
      if (!read) return undefined;
      const text = read.blocks.get(block);
      if (text !== undefined) return { url: read.url, title: read.title, text };
      return Number(/^b(\d+)$/.exec(block)?.[1] ?? NaN) < read.firstBlock ? 'replaced' : undefined;
    },
    part(page, from, form = 'outline', chars, options) {
      const read = touch(page);
      if (!read) return undefined;
      return outlinePart(read, from, form, chars, options?.openingSections);
    },
    changes(page, previous) {
      const read = touch(page);
      if (!read) return undefined;
      const count = (lines: readonly OutlineLine[]) => {
        const counted = new Map<string, number>();
        for (const line of lines) {
          const key = withoutFocusNotes(line.text);
          counted.set(key, (counted.get(key) ?? 0) + 1);
        }
        return counted;
      };
      // The same text as often as before is the same line, wherever keyboard focus is; one more is
      // new, one fewer went.
      const before = count(previous);
      const added: PageChanges['added'] = [];
      read.lines.forEach((line, at) => {
        const key = withoutFocusNotes(line.text);
        const left = before.get(key) ?? 0;
        if (left > 0) before.set(key, left - 1);
        else added.push({ number: at + 1, shown: read.shown[at]! });
      });
      const now = count(read.lines);
      const gone = previous.filter((line) => {
        const key = withoutFocusNotes(line.text);
        const left = now.get(key) ?? 0;
        if (left === 0) return true;
        now.set(key, left - 1);
        return false;
      }).map((line) => line.text);
      return { url: read.url, title: read.title, added, gone };
    },
    find(page, text) {
      const read = touch(page);
      if (!read?.whole) return undefined;
      // A section reference names its heading, even if the visible excerpt ends before it.
      const fragment = text.trim();
      const headingLine = fragment.length > 1 && fragment.startsWith('#') ? read.headings.get(fragment.slice(1)) : undefined;
      // Slice AL — several texts, separated by `|`: a line holding any of them.
      const needles = findNeedles(text);
      const holds = (line: OutlineLine) => {
        const searchable = findText(line.text);
        return needles.find((needle) => searchable.includes(needle));
      };
      const needle = needles[0] ?? findText(text);
      // Each line with its number, which `from` reads on at.
      const found = headingLine !== undefined
        ? [{ line: read.lines[headingLine - 1]!, number: headingLine }]
        : read.lines.flatMap((line, at) => holds(line) !== undefined ? [{ line, number: at + 1 }] : []);
      const shown: string[] = [];
      const included = new Set<number>();
      let sections = 0, size = 0;
      let next: number | undefined;
      const omit = (number: number) => { next = Math.min(next ?? number, number); };
      const append = (at: number, section: boolean, nested = false): boolean => {
        if (included.has(at)) return true;
        const line = read.lines[at]!;
        const body = section ? line.text : clipLine(line, holds(line) ?? needle);
        const entry = `${nested ? '  ' : ''}line ${String(at + 1)}: `
          + (!section && line.heading && !body.startsWith('#') ? `${body}   (under "${line.heading}")` : body);
        if (size + entry.length + (shown.length ? 1 : 0) > PAGE_OUTLINE_PART_CHARS) {
          // A very long line keeps its existing block handle instead of cutting refs.
          if (shown.length === 0) {
            shown.push(`line ${String(at + 1)}: ${clipLine(line, holds(line) ?? needle)}`);
            included.add(at);
          }
          omit(at + 1);
          return false;
        }
        shown.push(entry); included.add(at); size += entry.length + (shown.length > 1 ? 1 : 0);
        if (body !== line.text) omit(at + 1);
        return true;
      };
      for (const { line, number } of found.slice(0, PAGE_FIND_MAX_LINES)) {
        if (included.has(number - 1)) continue;
        const rank = headingRank(line);
        if (!append(number - 1, rank !== undefined)) break;
        if (rank === undefined) continue;
        if (sections === PAGE_FIND_SECTIONS) { omit(number); continue; }
        sections += 1;
        let cut = false;
        for (let at = number; at < read.lines.length; at += 1) {
          const nextRank = headingRank(read.lines[at]!);
          if (nextRank !== undefined && nextRank <= rank) break;
          if (!append(at, true, true)) { cut = true; break; }
        }
        if (cut) break;
      }
      const missing = found.filter(({ number }) => !included.has(number - 1));
      if (missing.length) omit(missing[0]!.number);
      const more = missing.length ? `\n…and ${String(missing.length)} more lines` : '';
      return { url: read.url, title: read.title, truncated: read.truncated, matches: found.length,
        read_ranges: browserReadRanges([...included].map(at => at + 1)),
        lines: shown.join('\n') + more, complete: next === undefined && !read.truncated && !read.loading,
        ...(next !== undefined ? { next } : {}) };
    },
    sections(page, text, chars) {
      const read = touch(page);
      if (!read?.whole) return undefined;
      const budget = chars ?? PAGE_TEXT_PART_CHARS;
      // As the text shows a line (`part`): no line of controls alone, and on a page that marks its
      // main content, only that.
      const shown = (at: number): string | undefined => {
        const line = read.lines[at]!;
        return line.plain !== '' && (line.main || !read.hasMain) ? line.plain : undefined;
      };
      // A section runs from its heading to the next heading of its rank or above; a heading inside one
      // already taken is part of it.
      const runs: Array<{ from: number; to: number; section: boolean }> = [];
      const omitted = new Set<number>();
      const inside = (at: number) => runs.some((run) => at >= run.from && at < run.to);
      const sectionAt = (at: number) => {
        const rank = headingRank(read.lines[at]!);
        if (rank === undefined || inside(at)) return;
        if (runs.filter((run) => run.section).length === PAGE_FIND_SECTIONS) { omitted.add(at); return; }
        let to = at + 1;
        for (; to < read.lines.length; to += 1) {
          const next = headingRank(read.lines[to]!);
          if (next !== undefined && next <= rank) break;
        }
        runs.push({ from: at, to, section: true });
      };
      // Slice AL — each text read on its own: a `#id` a heading carries, that heading's section; a
      // text a heading holds, those sections; any other, each paragraph holding it.
      let holding = 0;
      for (const needle of findNeedles(text)) {
        const id = /^#([^\s#.[\]:>]+)$/.exec(needle)?.[1];
        const line = id === undefined ? undefined : [...read.headings].find(([named]) => named.toLowerCase() === id)?.[1];
        if (line !== undefined) {
          holding += 1;
          sectionAt(line - 1);
          continue;
        }
        const lines = read.lines.flatMap((entry, at) => (findText(entry.text).includes(needle) ? [at] : []));
        holding += lines.length;
        const headings = lines.filter((at) => headingRank(read.lines[at]!) !== undefined);
        if (headings.length > 0) for (const at of headings) sectionAt(at);
        else for (const at of lines) if (!inside(at)) runs.push({ from: at, to: at + 1, section: false });
      }
      // In page order, each once: a paragraph or a subsection inside a section taken is read with it.
      runs.sort((a, b) => a.from - b.from || b.to - a.to);
      const kept: typeof runs = [];
      for (const run of runs) if (kept.length === 0 || run.from >= kept.at(-1)!.to) kept.push(run);
      const sections = kept.filter((run) => run.section).length;
      const taken: string[] = [];
      const included: number[] = [];
      let size = 0;
      let next: number | undefined = [...omitted].filter(at => !kept.some(run => at >= run.from && at < run.to))
        .map(at => at + 1).sort((a, b) => a - b)[0];
      let under: string | undefined;
      fill: for (const run of kept) {
        for (let at = run.from; at < run.to; at += 1) {
          let piece = shown(at);
          if (piece === undefined) continue;
          const heading = read.lines[at]!.heading;
          if (!run.section && heading !== undefined && heading !== under) piece = `(under "${heading}") ${piece}`;
          under = heading;
          if (taken.length > 0 && size + piece.length + 1 > budget) {
            next = Math.min(next ?? at + 1, at + 1);
            break fill;
          }
          taken.push(piece);
          included.push(at + 1);
          size += piece.length + 1;
        }
      }
      return { url: read.url, title: read.title, truncated: read.truncated, matches: holding, sections,
        read_ranges: browserReadRanges(included),
        text: taken.join('\n'), complete: next === undefined && !read.truncated && !read.loading,
        ...(next !== undefined ? { next } : {}) };
    },
    headingLine(page, id) {
      const wanted = id.replace(/^#/, '').toLowerCase();
      return [...(reads.get(page)?.headings ?? [])].find(([named]) => named.toLowerCase() === wanted)?.[1];
    },
  };
};

/** The process's store: what the DOM adapter keeps between a read and its `block` or `find`. In
 *  memory only, like the screenshots (`browser-images.ts`): a read is a page as the owner sees it. */
export const pageReads = createPageReadStore();

/** D-335 slice Y — what a step's `role` may name, and the kinds of control each covers. A role it
 *  does not list names the kinds that contain it. */
const ROLE_KINDS: Record<string, readonly string[]> = {
  field: ['text field', 'search box', 'email field', 'phone field', 'address field', 'password field', 'number field',
    'date field', 'time field', 'month field', 'week field', 'text area', 'text editor'],
  button: ['button', 'summary'], link: ['link'], checkbox: ['checkbox'], radio: ['radio button'], 'radio button': ['radio button'],
  list: ['list'], tab: ['tab'], 'menu item': ['menu item'], option: ['option'], switch: ['switch'], slider: ['slider'],
};
/** The most candidates a step's refusal names. */
const CONTROLS_SAID = 6;

/** D-335 slice Y — how a step's text and a control's name are compared: case, spacing, quotes
 *  around it and a colon or a star after it (a label's `Email *`) ignored. */
const nameKey = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim()
  .replace(/^["“”'‘’]+/, '').replace(/["“”'‘’:*\s]+$/, '');

export type ControlMatch = { ref: string; control: OutlineControl } | { several: OutlineControl[] } | { none: OutlineControl[] };
/** D-347 follow-up — a control's place among those of its kind called as it is: `at` of `of`, from 0. */
export type ControlPosition = { readonly at: number; readonly of: number };

/** The controls of the kinds `role` names, every one with no role, in page order. */
const ofRole = (controls: readonly OutlineControl[], role?: string): OutlineControl[] => {
  const kinds = role === undefined ? undefined : ROLE_KINDS[nameKey(role)] ?? [nameKey(role)];
  return controls.filter((control) => !control.blocked && (kinds === undefined || kinds.some((kind) => control.kind === kind
    || (ROLE_KINDS[nameKey(role!)] === undefined && control.kind.includes(kind)))));
};
/** Those of `pool` one of whose names is `text` ({@link nameKey}), in page order. */
const namedExactly = (pool: readonly OutlineControl[], text: string): OutlineControl[] =>
  pool.filter((control) => control.names.some((name) => nameKey(name) === nameKey(text)));
/** Of links that all lead to one address, not to a part of a page (`#…`, which a script may handle for
 *  each link its own way), the first: following any of them is the same. Else none. */
const sameAddress = (controls: readonly OutlineControl[]): OutlineControl | undefined => (controls.every((control) =>
  control.kind === 'link' && control.href !== undefined && !control.href.includes('#') && control.href === controls[0]!.href)
  ? controls[0] : undefined);

/** D-335 slice Y — the control a step names by its text, among a page's: one whose name is the
 *  text before one whose name holds it as whole words, narrowed to `role` when given. Several left
 *  at the best level are `several`; none is `none`, with the controls that share a word with it.
 *  D-347 follow-up (2026-11-08) — of several called exactly that, a ref found again on a new page
 *  (`position`, its place on the page it was read on) takes the one in that place when this page has
 *  as many; and of several at either level, links that all lead to one address are one action (a
 *  pager's "Next" above a list and below it), so the first is taken. Else they are `several`, as before. */
export const findControl = (controls: readonly OutlineControl[], text: string, role?: string,
  position?: ControlPosition, exactName = false): ControlMatch => {
  const wanted = nameKey(text);
  const pool = exactName && role !== undefined ? controls.filter(control => !control.blocked && nameKey(control.kind) === nameKey(role))
    : ofRole(controls, role);
  const exact = namedExactly(pool, text);
  if (exact.length === 1) return { ref: exact[0]!.ref, control: exact[0]! };
  if (exactName) return exact.length > 0 ? { several: exact } : { none: [] };
  if (exact.length > 1) {
    const one = position !== undefined && position.of === exact.length ? exact[position.at] : sameAddress(exact);
    return one !== undefined ? { ref: one.ref, control: one } : { several: exact };
  }
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const within = new RegExp(`(^|\\W)${escaped}($|\\W)`);
  const partial = wanted === '' ? [] : pool.filter((control) => control.names.some((name) => within.test(nameKey(name))));
  if (partial.length === 1) return { ref: partial[0]!.ref, control: partial[0]! };
  if (partial.length > 1) {
    const one = sameAddress(partial);
    return one !== undefined ? { ref: one.ref, control: one } : { several: partial };
  }
  const wordsOf = (value: string) => new Set(nameKey(value).split(/\W+/).filter((word) => word.length > 2));
  const asked = wordsOf(text);
  return { none: pool.filter((control) => control.names.some((name) => [...wordsOf(name)].some((word) => asked.has(word)))) };
};

/** D-335 slice Y — controls as a refusal names them: `the button “Search” (e5)`. */
export const controlsSaid = (controls: readonly OutlineControl[]): string => controls.slice(0, CONTROLS_SAID)
  .map((control) => `the ${control.kind} “${control.names[0] ?? ''}” (${control.ref})`).join(', ')
  + (controls.length > CONTROLS_SAID ? `, and ${String(controls.length - CONTROLS_SAID)} more` : '');
