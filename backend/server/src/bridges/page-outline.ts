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
import type { BrowserControlEvidence } from '@recued/contracts';
import { browserControlScope } from './browser-control-scope.js';
import { browserDataEntries, displayedChildrenOf, renderedTextOf, type BrowserEntrySnapshot } from './browser-data-entries.js';
import { browserReadRanges, type BrowserReadRange } from './browser-entry-view.js';
import { browserTableHeaders } from './browser-table-headers.js';

/** How much of a line's text the outline shows before cutting it. */
export const PAGE_OUTLINE_LINE_CHARS = 100;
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
    const element: OutlineElement = { kind: 'element', tag, attrs, children: [],
      ...(preserveStructure && incomplete ? { structuralIncomplete: true } : {}) };
    top().children.push(element);
    if (!VOID.has(tag)) open.push(element);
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
  'dialog', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hgroup', 'hr', 'iframe', 'legend', 'li', 'main', 'menu', 'nav', 'object', 'ol', 'p', 'pre', 'search', 'section', 'table',
  'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul']);
const CELL = new Set(['td', 'th']);
const LIST = new Set(['ul', 'ol', 'menu']);
const FIELD_WORDS: Record<string, string> = { checkbox: 'checkbox', radio: 'radio button', button: 'button',
  submit: 'button', reset: 'button', image: 'button', range: 'slider', number: 'number field', search: 'search box',
  file: 'file picker', password: 'password field', email: 'email field', tel: 'phone field', url: 'address field',
  date: 'date field', time: 'time field', 'datetime-local': 'date field', month: 'month field', week: 'week field',
  color: 'color picker' };
const BOUNDED_INPUTS = new Set(['range', 'number', 'date', 'datetime-local', 'time', 'month', 'week']);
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

export const capturedButtonCaption = (element: OutlineElement): string | undefined =>
  element.tag === 'input' && /^(?:reset|submit)$/i.test(attr(element, 'type') ?? '')
    ? attr(element, 'data-recued-button-caption') : undefined;

const capturedHref = (element: OutlineElement): string | undefined => {
  const resolved = element.attrs['data-recued-resolved-href'];
  const href = typeof resolved === 'string' ? resolved || undefined : element.attrs.href;
  return typeof href === 'string' && !href.endsWith('…') ? href : undefined;
};

/** The native destination when the Bridge observed one, with a fallback for older captures. */
export const capturedLinkUrl = (element: OutlineElement, base?: string): URL | undefined => {
  const href = capturedHref(element);
  if (href === undefined) return undefined;
  try {
    const url = new URL(href, base);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : undefined;
  } catch {
    return undefined;
  }
};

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
  | { text: string; ref?: undefined; gap?: true; whole?: string; plain?: string; verbatim?: true; struck?: true }
  /** `whole`: the label with every picture's description in full. `plain`: what the page's text
   *  shows of it (slice Q): a link's words, and nothing for a field, a button or another control. */
  | { text: string; ref: string; anchor?: string; destination?: OutlineElement; sectionLink?: true;
      whole?: string; plain?: string; help?: string; interactionNote?: string;
      keepLabelWhitespace?: true;
      /** Display annotations do not consume the page-content clipping budget. */
      typeLabel?: string; limits?: string;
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

const svgLinkRef = (node: OutlineElement): boolean => node.tag === 'a' && attr(node, 'ref') !== undefined;
const defaultDisclosure = (node: OutlineElement): boolean => node.tag === 'details' && attr(node, 'ref') !== undefined
  && ['true', 'false'].includes(attr(node, 'data-recued-summary-expanded') ?? '');

/** Visible SVG labels in adjacent groups, with embedded HTML at its position in the diagram. */
const svgLabelsAndContent = (svg: OutlineElement): Array<string | OutlineElement> => {
  const text = (node: OutlineNode): string => node.kind === 'text' ? node.text
    : svgLinkRef(node) ? '' : node.children.map(text).join('');
  const lines: Array<string | OutlineElement> = [];
  const visit = (group: OutlineElement) => {
    let labels: string[] = [];
    const flush = () => {
      if (labels.length) lines.push(labels.join(' | '));
      labels = [];
    };
    for (const child of group.children) {
      if (child.kind !== 'element' || svgLinkRef(child)) continue;
      if (child.tag === 'text') {
        const label = words(text(child));
        if (label) labels.push(label);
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
  heading: string | undefined;
  block: string | undefined;
  /** Inside the page's main content (its `main`, or its one `article`), or the page has none. */
  main: boolean;
  /** Server-rendered destination hints in this line's abbreviated outline. */
  references?: OutlineReference[];
}

type OutlineDestination = { kind: 'section'; from: number; to?: undefined; caption?: string; readLink?: string }
  | ({ kind: 'target' | 'dialog' | 'cover' } & BrowserReadRange);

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
  const scrollAreaOf = (element: OutlineElement): string => {
    const axis = attr(element, 'data-recued-scroll-area');
    return axis === 'both' ? 'scroll area'
      : axis === 'vertical' || axis === 'horizontal' ? `${axis} scroll area` : '';
  };
  const focusNoteOf = (element: OutlineElement): string =>
    element.attrs['data-recued-keyboard-owner'] === true ? KEYBOARD_FOCUS_OWNER_NOTE
      : element.attrs['data-recued-focused'] === true ? KEYBOARD_FOCUS_NOTE : '';
  const scopedTarget = options.region && root.children.length === 1 ? root.children[0] : undefined;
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

  const rangeRoles = new Set(['slider', 'spinbutton', 'meter', 'progressbar', 'scrollbar', 'separator']);
  const measureReading = (node: OutlineElement): { kind: string; text: string } | undefined => {
    const role = (attr(node, 'role') ?? '').trim().split(/\s+/)[0]!;
    const nativeMeasure = node.tag === 'meter' || node.tag === 'progress';
    const inputType = node.tag === 'input' ? attr(node, 'type')?.toLowerCase() : undefined;
    const kind = nativeMeasure ? node.tag : rangeRoles.has(role) ? role
      : inputType === 'range' ? 'slider' : inputType === 'number' ? 'spinbutton' : undefined;
    if (kind === undefined) return undefined;
    const id = attr(node, 'id');
    const name = capturedAriaLabel(node) ?? (id === undefined ? undefined : labelFor.get(id))
      ?? labelAround.get(node) ?? attr(node, 'title');
    const prefix = name ? name + ' = ' : '';
    const valueText = words(attr(node, 'aria-valuetext') ?? '');
    if (valueText) return { kind, text: prefix + valueText };
    const value = attr(node, nativeMeasure ? 'value' : 'aria-valuenow');
    if (value !== undefined && (value.trim() === '' || !Number.isFinite(Number(value)))) return undefined;
    const min = attr(node, nativeMeasure ? 'min' : 'aria-valuemin');
    const max = attr(node, nativeMeasure ? 'max' : 'aria-valuemax');
    if (node.tag === 'progress') {
      // A Bridge without native progress capture does not supply a maximum.
      if (max === undefined || !Number.isFinite(Number(max)) || Number(max) <= 0) return undefined;
      return { kind, text: prefix + (value === undefined ? 'indeterminate' : `${value} of ${max}`) };
    }
    if (value === undefined) return undefined;
    const range = min && max && Number.isFinite(Number(min)) && Number.isFinite(Number(max)) ? ` (${min} to ${max})` : '';
    return { kind, text: prefix + value + range };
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
  const inPageDocument = (element: OutlineElement): boolean => {
    for (let at = controlScope.parents.get(element); at !== undefined; at = controlScope.parents.get(at)) {
      if (at.tag === 'iframe' || at.tag === 'frame' || at.tag === 'object') return false;
    }
    return true;
  };
  const fragmentTarget = (source: OutlineElement, fragment: string): OutlineElement | undefined => {
    const id = fragment.slice(1);
    let decoded = id;
    try { decoded = decodeURIComponent(id); } catch { /* The literal fragment may still match. */ }
    const literal = controlScope.ids.get(id), decodedTarget = controlScope.ids.get(decoded);
    if (literal !== undefined && decodedTarget !== undefined && literal !== decodedTarget) return undefined;
    const target = literal ?? decodedTarget;
    return target && target !== source && !Object.hasOwn(target.attrs, 'data-recued-id-unaddressable')
      && inPageDocument(source) && inPageDocument(target) ? target : undefined;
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
  let tableSummaries = 0;
  let heading: string | undefined;
  /** The line each heading's ids start, for a contents link to name: `#History` → 68. */
  const headingLines = new Map<string, number>();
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
    if (out.lines.length > start && (element === modal || typeof element.attrs.id === 'string')) {
      elementRanges.set(element, { from: firstLine + start, to: firstLine + out.lines.length - 1 });
    }
  };

  /** One thing a person can act on, as `[label](eN)`; the refs inside it follow it. */
  const actionable = (element: OutlineElement, pieces: Piece[]) => {
    const ref = attr(element, 'ref')!;
    const tag = element.tag;
    const fallback = defaultDisclosure(element);
    const nativeLink = tag === 'a' || tag === 'area';
    const role = attr(element, 'role')?.split(/\s+/)[0];
    const labelChoice = tag === 'label' ? attr(element, 'data-recued-label-choice') : undefined;
    const inputType = tag === 'input' ? (attr(element, 'type') ?? 'text').toLowerCase() : '';
    const checked = attr(element, 'aria-checked');
    const mixed = checked === 'mixed' && (inputType === 'checkbox' || labelChoice === 'checkbox'
      || role === 'checkbox' || role === 'menuitemcheckbox');
    const state = mixed ? ' mixed' : element.attrs.checked === true || checked === 'true' ? ' checked' : '';
    const flags = `${state}${element.attrs.disabled === true ? ' disabled' : ''}`;
    const svgLabel = attr(element, 'data-recued-svg-label');
    const ariaName = capturedAriaLabel(element);
    const nativeCaption = capturedButtonCaption(element);
    const named = (fallback ? 'Details' : ariaName) ?? (attr(element, 'id') ? labelFor.get(attr(element, 'id')!) : undefined)
      ?? attr(element, 'placeholder') ?? attr(element, 'title') ?? svgLabel ?? nativeCaption;
    const reading = measureReading(element);
    const gapped: Piece[] = [];
    const displayed = renderedTextOf(element);
    if (displayed !== undefined) gapped.push(textPiece(element, displayed));
    else if (!fallback) for (const child of element.children) inline(child, gapped, true);
    const inner = closeGaps(gapped);
    const own = words(joinTexts(inner.filter((piece) => piece.ref === undefined).map((piece) => piece.text)));
    // The same with each picture's description whole, for the line in full and the page's text.
    const ownWhole = words(joinTexts(inner.filter((piece) => piece.ref === undefined).map((piece) => piece.whole ?? piece.text)));
    // Put the interaction kind beside the label the model selects. Keep the
    // same raw names below for lookup and the same plain text for page reads.
    const kind = fallback ? 'summary' : labelChoice === 'radio' || labelChoice === 'checkbox' ? FIELD_WORDS[labelChoice]!
      : tag === 'input' ? FIELD_WORDS[inputType] ?? 'text field'
      : tag === 'select' ? 'list' : tag === 'textarea' ? 'text area'
        : Object.hasOwn(element.attrs, 'contenteditable') && attr(element, 'contenteditable') !== 'false' ? 'text editor'
          : role !== undefined && role !== 'button' && role !== 'link' && ROLE_WORDS[role] !== undefined ? ROLE_WORDS[role]!
            : nativeLink || role === 'link' ? 'link' : tag === 'button' || role === 'button' ? 'button' : tag;
    const editorValue = kind === 'text editor' ? editorContents(element) : undefined;
    const editorLayout = editorValue?.includes('\n') ? editorValue : undefined;
    // The cleaned textarea contains the exact current value.
    const textareaValue = tag === 'textarea' ? element.children.map(child => child.kind === 'text' ? child.text : '').join('') : undefined;
    let label: string;
    const literal = (key: string): string | undefined => typeof element.attrs[key] === 'string' ? element.attrs[key]
      : element.attrs[key] === true ? '' : undefined;
    const attributes = [['type', tag === 'input' || tag === 'button' ? literal('type') : undefined],
      ['role', literal('role')], ['contenteditable', literal('contenteditable')],
      ['draggable', literal('draggable')?.toLowerCase() === 'true' ? 'true' : undefined]] as const;
    const typeLabel = (fallback ? 'summary'
      : nativeLink && literal('role') === undefined && literal('contenteditable') === undefined ? 'link' : tag)
      + attributes.filter(([, value]) => value !== undefined).map(([key, value]) => ` ${key}=${JSON.stringify(value)}`).join('')
      + ((tag === 'select' || tag === 'input' && literal('type') === 'file') && Object.hasOwn(element.attrs, 'multiple') ? ' multiple' : '');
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
    } else if (tag === 'select') {
      const chosen: string[] = [];
      const listed: string[] = [];
      for (const child of element.children) {
        if (child.kind !== 'element') continue;
        const group = child.tag === 'optgroup' ? words(attr(child, 'label') ?? '') : '';
        const options = child.tag === 'option' ? [child] : child.tag === 'optgroup'
          ? child.children.filter((part): part is OutlineElement => part.kind === 'element' && part.tag === 'option') : [];
        const names = options.map(option => {
          const name = words(attr(option, 'label') || textInside(option));
          if (option.attrs.selected === true) chosen.push(group ? `${group} / ${name}` : name);
          return name;
        });
        if (names.length > 0) listed.push(group ? `${group} (${names.join(' | ')})` : names.join(' | '));
      }
      // Every option: a long list is cut with its line, and its block names them all.
      const selection = chosen.length ? ` = ${JSON.stringify(Object.hasOwn(element.attrs, 'multiple') ? chosen : chosen[0])}` : '';
      label = `${named ?? ''}${selection}${flags}`.trim();
      const choices = listed.join(' | ');
      if (choices) label += `${label ? ': ' : ''}${choices}`;
    } else if (tag === 'textarea') {
      label = `${named ?? ''}${textareaValue ? `${named ? ' = ' : ''}${JSON.stringify(textareaValue)}` : ''}${flags}`.trim();
    } else if (literal('contenteditable') !== undefined && literal('contenteditable') !== 'false') {
      const draft = editorLayout ?? own;
      label = `${named ?? ''}${draft ? `${named ? ' = ' : ''}${JSON.stringify(draft)}` : ''}${flags}`.trim();
    } else {
      const text = own || named || attr(element, 'alt') || nameInside(element)
        || (kind === 'button' || kind === 'link' ? '' : tag);
      label = named && own && named !== own ? `${named}: ${own}` : text;
      label += flags;
    }
    // A link to a part of this same page (a contents list) names that part's id, which Read part
    // of a web page takes as a selector. A field or a button names its own id, which a step can use
    // once a page it loaded has no refs yet. Other links' ids are mostly generated and stay out.
    const id = attr(element, 'id');
    const anchor = nativeLink ? sectionOf(capturedHref(element))
      : FIELD_TAGS.has(tag) && id !== undefined && /^[A-Za-z][\w-]*$/.test(id) ? `#${id}` : undefined;
    const destination = nativeLink && anchor !== undefined ? fragmentTarget(element, anchor) : undefined;
    const hasDownload = literal('download') !== undefined || Object.hasOwn(element.attrs, 'data-recued-download');
    const sectionLink = nativeLink && anchor !== undefined && typeLabel === 'link' && !hasDownload;
    // In the page's text a link is its words; a field, a button or another control is not text.
    const control = FIELD_TAGS.has(tag) || (role !== undefined && CONTROL_ROLES.has(role))
      || (Object.hasOwn(element.attrs, 'contenteditable') && attr(element, 'contenteditable') !== 'false');
    const whole = own === ownWhole ? undefined : label.replace(own, () => ownWhole);
    // Slice Y — the control, its kind and every name the page gives it, for a step naming it by text.
    // Every name the outline shows it by (a field's `name` when it has no other) and the words of a
    // label around it, which the outline shows as a line of their own.
    // What a list, a text area or an editor holds (its options, its text) is no name of it.
    const holds = tag === 'select' || tag === 'textarea' || kind === 'text editor';
    const names = fallback ? ['Details'] : [ariaName, id !== undefined ? labelFor.get(id) : undefined, labelAround.get(element),
      attr(element, 'placeholder'), attr(element, 'title'), holds ? undefined : own, holds ? undefined : ownWhole,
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
    out.controls.push({ ref, kind, names: [...new Set(names.map((name) => words(name)))], tag,
      ...(item !== undefined ? { item } : {}),
      ...(cards !== undefined ? { cards } : {}),
      ...(['input', 'button'].includes(tag) && attr(element, 'type') ? { type: attr(element, 'type')!.toLowerCase() } : {}),
      ...(nativeLink || tag === 'button' ? { label: words(named ?? (ownWhole || attr(element, 'alt') || '')).slice(0, 160) } : {}),
      ...(fieldIdentity ? { field_identity: fieldIdentity } : {}),
      ...(landmark ? { landmark } : {}),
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
    const mediaRate = attr(element, 'data-recued-media-rate');
    const mediaMuted = attr(element, 'data-recued-media-muted');
    const mediaSpeed = mediaRate === undefined ? '' : `, ${mediaRate}x speed`;
    const mediaSound = mediaMuted === 'true' ? ', muted' : mediaMuted === 'false' ? ', unmuted' : '';
    const mediaNote = (tag === 'audio' || tag === 'video') && mediaState && mediaTime
      ? ` [${mediaState} at ${mediaTime}${mediaDuration ? ` / ${mediaDuration}` : ''}${mediaSpeed}${mediaSound}. Seek with do:"seek", this ref, and at_seconds]` : '';
    const caption = videoCaption(element);
    const captionNote = caption ? ` [caption] ${caption}` : '';
    const allowed = controlScope.allowed.has(element);
    const shortcuts = allowed ? attr(element, 'aria-keyshortcuts') : undefined;
    const shortcutNote = !shortcuts ? '' : shortcuts.length <= lineChars
      ? ` [Keyboard shortcuts: ${shortcuts}]` : ' [Keyboard shortcuts in scoped HTML]';
    const patternNote = tag === 'input' && allowed && literal('pattern') !== undefined
      ? ' [Validation pattern. Read this ref as HTML]' : '';
    const formRoute = allowed ? attr(element, 'data-recued-submit-route') : undefined;
    const routeNote = !formRoute ? '' : formRoute.length <= lineChars
      ? ` [Form route: ${formRoute}]` : ' [Form route in scoped HTML]';
    const download = nativeLink && allowed && hasDownload ? literal('download') ?? '' : undefined;
    const quotedDownload = download ? JSON.stringify(download) : undefined;
    const downloadNote = quotedDownload === undefined ? (download === '' ? ' [download]' : '')
      : words(quotedDownload) === quotedDownload ? ` [download filename: ${quotedDownload}]`
        : ' [download filename in HTML]';
    const listboxNote = tag === 'select' && allowed
      && (Object.hasOwn(element.attrs, 'multiple') || Number(attr(element, 'size')) > 1)
      ? ' [typeahead: press letter keys]' : '';
    const requirement = allowed ? attr(element, 'data-recued-required-state') : undefined;
    const requirementNote = requirement === 'missing' ? ' [required value missing]'
      : requirement === 'required' ? ' [required]' : '';
    const validation = allowed ? attr(element, 'data-recued-validation-message') : undefined;
    const validationNote = validation ? ` [browser validation: ${validation}]` : '';
    const error = allowed ? attr(element, 'data-recued-field-error') : undefined;
    const errorNote = error ? ` [error: ${error}]` : '';
    const quotedSelection = selection !== undefined && allowed ? JSON.stringify(selection) : undefined;
    const selectedNote = quotedSelection === undefined ? '' : words(quotedSelection) === quotedSelection
      ? ` [selected text: ${quotedSelection}]` : ' [selection in this field. Read this ref for exact selected_text]';
    const current = currentMarker(element);
    const files = inputType === 'file' && allowed ? selectedFilesOf(element) : undefined;
    const filenames = files === undefined ? undefined : JSON.stringify(files.names);
    const fileCount = files === undefined ? undefined
      : `Selected files (${files.count}${files.names.length < files.count ? `, showing ${files.names.length}` : ''})`;
    const fileText = fileCount === undefined ? undefined : `${fileCount}: ${filenames}`;
    const fileNote = filenames === undefined ? '' : words(filenames) === filenames
      ? ` [${fileText}]` : ` [${fileCount}. Read this ref as text for exact filenames]`;
    const pickerLabels = files === undefined ? [] : [
      attr(element, 'data-recued-file-button'),
      files.count === 0 ? attr(element, 'data-recued-file-empty') : undefined,
    ].filter(Boolean);
    const pickerNote = pickerLabels.length ? ` [${pickerLabels.join(', ')}]` : '';
    const accept = inputType === 'file' && allowed ? literal('accept') : undefined;
    const filters = accept?.split(',').map(filter => filter.trim()).filter(Boolean).join(', ');
    const filterText = filters ? `File types: ${filters}` : '';
    const filterNote = !filterText ? '' : element === scopedTarget ? ` [${filterText}]`
      : ' [File type filters declared. Read this ref as text or HTML for exact types]';
    const struck = inner.filter(piece => piece.ref === undefined && piece.struck).map(piece => words(piece.text)).join(' ').trim();
    const struckNote = struck ? ` [struck text: ${JSON.stringify(struck.slice(0, 200))}]` : '';
    const pressed = allowed ? attr(element, 'aria-pressed') : undefined;
    const pressedNote = pressed === 'true' || pressed === 'false' || pressed === 'mixed' ? ` [pressed=${pressed}]` : '';
    const disclosureNote = fallback ? attr(element, 'data-recued-summary-expanded') === 'true' ? ' [expanded]' : ' [collapsed]' : '';
    const scrollArea = allowed ? scrollAreaOf(element) : '';
    const interactionNote = downloadNote + listboxNote + requirementNote + selectedNote + mediaNote + captionNote
      + validationNote + patternNote + errorNote + fileNote + pickerNote + filterNote + struckNote + pressedNote + shortcutNote + routeNote + disclosureNote
      + (scrollArea ? ` [${scrollArea}]` : '')
      + (current ? ` ${current}` : '')
      + (element.attrs['data-recued-keyboard-item'] === true ? ' [keyboard-focused item]' : '')
      + focusNoteOf(element)
      + (pasteAffordance ? ' [Paste text with do:"type", delivery:"paste" and this ref. Put the actual text, including tabs and newlines, in value. Finish any data call first and copy its result. $input is literal here.]' : '');
    // An explicit read of an editor includes the current value already
    // allowed in the cleaned capture. Whole-page text still omits it.
    const scopedEdit = element !== scopedTarget ? undefined
      : textareaValue !== undefined ? textareaValue : kind === 'text editor' ? editorLayout ?? ownWhole
          : tag === 'input' && /^(?:text|search|url|tel|email|number)$/.test(inputType) ? attr(element, 'value') : undefined;
    const scopedState = element !== scopedTarget ? undefined
      : [fileText, ...pickerLabels, filterText].filter(Boolean).join('\n') || (pressedNote ? (named ?? (ownWhole || kind)) + pressedNote : undefined);
    const readable = reading?.text ?? scopedEdit ?? scopedState
      ?? (control ? '' : ownWhole || named || attr(element, 'alt') || nameInside(element) || '');
    const text = caption === undefined ? readable : element === scopedTarget ? caption : (readable + captionNote).trimStart();
    const plain = current ? `${text || names[0] || kind} ${current}` : text;
    const message = [plain, validation ? `Browser validation for ${names[0] ?? kind}: ${validation}` : '',
      error ? `Error for ${names[0] ?? kind}: ${error}` : ''].filter(Boolean).join(' ');
    pieces.push({ text: label, ref, typeLabel, ...(limits ? { limits } : {}), ...(suggestions ? { suggestions } : {}),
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
  const displayOrderNote = (element: OutlineElement): string | undefined => {
    if (displayNotes.size >= 3 || displayNotes.has(element)) return undefined;
    const displayed = displayedChildrenOf(element);
    if (!displayed) return undefined;
    const labels = displayed.children.map(({ child }) =>
      words(textInside(child)) || words(capturedAriaLabel(child) ?? nameInside(child) ?? ''));
    if (labels.some(label => !label)) return undefined;
    const note = `[Displayed ${displayed.direction.replaceAll('-', ' ')}] ${labels.join(' | ')}`;
    if (note.length > 440) return undefined;
    displayNotes.add(element);
    return note;
  };

  /** The inline content of a node, into `pieces`. Inside something a person acts on, blocks are
   *  part of its label; elsewhere a block is the caller's to start a line for. */
  const inline = (node: OutlineNode, pieces: Piece[], inLabel = false): void => {
    if (node.kind === 'text') {
      pieces.push(textPiece(node, node.text));
      return;
    }
    reached(node);
    if (attr(node, 'ref') !== undefined) {
      actionable(node, pieces);
      if (defaultDisclosure(node)) for (const child of node.children) inline(child, pieces, true);
      return;
    }
    const order = displayOrderNote(node);
    if (order !== undefined) pieces.push({ text: `${order} `, plain: '' });
    if (node.attrs['data-recued-keyboard-item'] === true) pieces.push({ text: '[keyboard-focused item] ', plain: '' });
    if (!inLabel) markCurrent(node, pieces);
    const caption = !inLabel ? videoCaption(node) : undefined;
    if (caption) {
      pieces.push({ text: ` [caption] ${caption} `, plain: node === scopedTarget ? caption : undefined });
      return;
    }
    if (node.tag === 'svg' && node.children.length > 0) {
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
      return;
    }
    if (node.tag === 'img') {
      // A picture's description can be a sentence; a line shows its start, so the text beside it
      // (its caption) is not what the cut takes.
      const alt = attr(node, 'alt');
      // The line in full and the page's text keep the description whole (slice Q).
      if (alt) {
        const label = node.attrs['data-recued-image-fallback'] === true ? 'image fallback' : 'image';
        pieces.push(alt.length > IMAGE_ALT_CHARS ? { text: `[${label}: ${alt.slice(0, IMAGE_ALT_CHARS).trimEnd()}…]`, whole: `[${label}: ${alt}]` }
          : { text: `[${label}: ${alt}]` });
        const source = attr(node, 'data-recued-current-src');
        if (source) pieces.push({ text: `[source: ${source}]` });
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
    const pronunciation = rubyPlacement(node);
    if (pronunciation !== undefined) pieces.push({ text: ` [annotation ${pronunciation}: ` });
    const displayed = renderedTextOf(node);
    if (displayed !== undefined) pieces.push(textPiece(node, displayed));
    else if (node.children.length === 0) {
      // `wbr` and the other void elements hold no space.
      if (!VOID.has(node.tag)) pieces.push({ text: '', gap: true });
      return;
    } else {
      for (const child of node.children) inline(child, pieces, inLabel);
    }
    if (pronunciation !== undefined) pieces.push({ text: ']' });
    if (node.tag === 'time') {
      const datetime = attr(node, 'datetime');
      if (datetime && datetime !== words(textInside(node))) pieces.push({ text: ` [datetime: ${datetime}]`, plain: '' });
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
  };

  const svgReadLines = (svg: OutlineElement): Array<Piece[] | OutlineElement> => {
    const content = svgLabelsAndContent(svg);
    const embedded = new Set(content.flatMap(node => typeof node === 'string' ? [] : elements(node)));
    const lines: Array<Piece[] | OutlineElement> = content.map(node => typeof node === 'string' ? [{ text: node }] : node);
    for (const link of elements(svg).filter(node => svgLinkRef(node) && !embedded.has(node))) {
      const pieces: Piece[] = [];
      inline(link, pieces);
      lines.push(pieces);
    }
    return lines;
  };

  const headingLineOf = (piece: Piece): number | undefined => {
    const id = piece.ref !== undefined ? piece.destination?.attrs.id : undefined;
    return typeof id === 'string' && !/\s/u.test(id) ? headingLines.get(id) : undefined;
  };

  /** Format a line, cutting at `lineChars` of text and keeping the whole line in its block. */
  const formatLine = (pieces: Piece[], at: number, preformatted: boolean, block?: string) => {
    type ShownPiece = { text: string; ref: boolean; keepWhitespace?: boolean;
      reference?: { destination: OutlineDestination; length: number; suffix: string } };
    const labelText = (piece: Piece, text: string): string =>
      piece.ref !== undefined && piece.keepLabelWhitespace ? text.trim() : words(text);
    const show = (piece: Piece, text = piece.text): ShownPiece => {
      if (piece.ref === undefined) return { text: piece.struck ? text.replace(/\S(?:[\s\S]*\S)?/u, '~~$&~~') : text, ref: false };
      const name = labelText(piece, text + (piece.limits ?? ''));
      const label = piece.typeLabel ? `${piece.typeLabel}${name ? `: ${name}` : ''}` : name;
      const heading = headingLineOf(piece);
      const suffix = (piece.interactionNote ?? '') + (piece.help ? ` [help: ${piece.help}]` : '');
      const keepWhitespace = piece.keepLabelWhitespace === true;
      const link = `[${label}](${piece.ref})`;
      const withHint = (prefix: string, hint: string, destination?: OutlineDestination): ShownPiece => ({
        text: `${prefix ? `${prefix} ` : ''}${hint}${suffix}`, ref: true, keepWhitespace,
        ...(destination ? { reference: { destination, length: hint.length, suffix } } : {}),
      });
      if (heading !== undefined && heading !== at) {
        const fragment = '#' + String(piece.destination!.attrs.id);
        const caption = piece.sectionLink ? name : '';
        const hint = `${caption ? `${caption} ` : ''}[section, read(find: ${JSON.stringify(fragment)})]`;
        const linkLabel = (caption || 'section').replace(/[\\[\]]/g, '\\$&');
        const readLink = `[${linkLabel}](read:${fragment})`;
        const linkFits = fragment.length <= 200 && !/[()[\]<>"\\\s\x00-\x1f\x7f]/u.test(fragment) && readLink.length <= hint.length;
        return withHint(piece.sectionLink ? '' : link, hint, { kind: 'section', from: heading,
          ...(caption ? { caption } : {}), ...(linkFits ? { readLink } : {}) });
      }
      if (heading === undefined && piece.destination !== undefined) {
        const target = readTargetOf(piece.destination);
        if (target !== undefined) {
          const range = elementRanges.get(piece.destination);
          return withHint(link, `[target, read(${target})]`, range ? { kind: 'target', ...range } : undefined);
        }
      }
      return { text: `[${label}](${piece.ref}${piece.anchor ? ` ${piece.anchor}` : ''})${suffix}`,
        ref: true, keepWhitespace };
    };
    // Fill missing spaces around referenced elements at word boundaries.
    const join = (shown: ShownPiece[], compact = false, references?: OutlineReference[]) => shown.reduce((all, next, i) => {
      const collapse = compact && !next.keepWhitespace;
      let text = collapse ? squash(next.text) : next.text;
      if (compact && /\s$/.test(all)) text = text.trimStart();
      const touching = i > 0 && (next.ref || shown[i - 1]!.ref) && /[\w)\]…]$/.test(all) && /^[\w[]/.test(text);
      if (references && next.reference) {
        const { destination, length, suffix } = next.reference;
        const end = all.length + Number(touching) + text.length - (collapse ? squash(suffix) : suffix).length;
        references.push({ offset: end - length, length, destination });
      }
      return all + (touching ? ' ' : '') + text;
    }, '');
    const flatten = (shown: ShownPiece[], raw = join(shown)) => shown.some(piece => piece.keepWhitespace)
      ? join(shown, true).trim() : words(raw);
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
      : preformatted ? joinedPlain.replace(/^\s*\n|\n\s*$/g, '') : keepWhiteSpace ? joinedPlain : words(joinedPlain);
    const visible = shownPieces.some(piece => piece.keepWhitespace)
      ? flatten(pieces.map((piece, i) => ({ text: piece.text, ref: false, keepWhitespace: shownPieces[i]!.keepWhitespace })))
      : words(pieces.map(piece => piece.text).join(''));
    if (visible === '' && !pieces.some((piece) => piece.ref !== undefined)) return;
    // An escaped literal carries the spacing without changing outline line addresses.
    const exact = !preformatted && keepWhiteSpace && joined !== flat;
    const quoted = exact && pieces.every(piece => piece.ref === undefined) ? JSON.stringify(joined) : undefined;
    let shown = quoted && quoted.length <= lineChars ? `[verbatim] ${quoted}` : flat;
    let displayPieces = shownPieces;
    // A line the cut shortens, or whose pictures' descriptions it shortened, has its block.
    if (visible.length <= lineChars && flatWhole !== flat) {
      // D-335 slice T — only a picture's description was shortened: the mark is at its end, so the
      // text beside it (a caption) reads as whole, as it is. At the line's end it sent a model to
      // read the caption's line again (live, 2026-11-05: every run of a search for one).
      const named = block ?? nextBlock();
      block = named;
      out.blocks.set(named, full);
      const first = pieces.findIndex((piece) => piece.whole !== undefined);
      displayPieces = shownPieces.map((piece, i) => i === first ? { ...piece, text: piece.text.replace('…]', `…(${named})]`) } : piece);
      shown = flatten(displayPieces);
    } else if (visible.length > lineChars) {
      // Slice AU — its start and its end, `…` between: the pieces are spans of the line's text, the
      // start keeps the first `head` characters of it and the end the last `lineChars - head`.
      const texts = pieces.map(piece => piece.ref === undefined ? squash(piece.text) : labelText(piece, piece.text));
      const total = texts.reduce((sum, text) => sum + text.length, 0);
      const head = Math.round(lineChars * PAGE_OUTLINE_LINE_HEAD_SHARE);
      const tailFrom = total - (lineChars - head);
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
          start.push(show(piece, `${text.slice(0, head - from).trimEnd()}…${text.slice(tailFrom - from).trimStart()}`));
          spanned = true;
        } else if (from < head) {
          start.push(show(piece, at <= head ? text : `${text.slice(0, head - from).trimEnd()}…`));
        } else if (at > tailFrom) {
          end.push(show(piece, from >= tailFrom ? text : `…${text.slice(tailFrom - from).trimStart()}`));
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
      const leading = joinedDisplay.length - joinedDisplay.trimStart().length;
      for (const reference of references) reference.offset -= leading;
    }
    return { shown, whole: flatWhole, plain: plainText, block, references };
  };

  const line = (prefix: string, gapped: Piece[], preformatted = false) => {
    const pieces = closeGaps(gapped);
    const index = out.lines.length;
    const at = firstLine + index;
    const formatted = formatLine(pieces, at, preformatted);
    if (!formatted) return;
    rendered.push(`${prefix}${formatted.shown}`);
    const entry: OutlineLine = { text: `${prefix}${formatted.whole}`, plain: formatted.plain === '' ? '' : `${prefix}${formatted.plain}`,
      heading, block: formatted.block, main: inMain };
    const setReferences = (references: OutlineReference[]) => {
      if (references.length === 0) return;
      entry.references = references.map(reference => ({ ...reference, offset: prefix.length + reference.offset }));
    };
    setReferences(formatted.references);
    out.lines.push(entry);
    // Forward links get their destination's rendered range after the full walk.
    const pending = pieces.filter(piece => piece.ref !== undefined && piece.destination !== undefined
      && headingLineOf(piece) === undefined && !elementRanges.has(piece.destination));
    if (pending.length) resolveDestinationLines.push(() => {
      if (!pending.some(piece => piece.ref !== undefined && piece.destination !== undefined
        && (headingLineOf(piece) !== undefined || elementRanges.has(piece.destination)))) return;
      const resolved = formatLine(pieces, at, preformatted, formatted.block);
      if (!resolved) return;
      rendered[index] = `${prefix}${resolved.shown}`;
      entry.text = `${prefix}${resolved.whole}`;
      entry.block = resolved.block;
      setReferences(resolved.references);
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

  /** A table row with nothing but text and things to act on in its cells is one line. */
  const flatRow = (row: OutlineElement): OutlineElement[] | undefined => {
    const cells = row.children.filter((child): child is OutlineElement => child.kind === 'element' && CELL.has(child.tag));
    // A `div` in a cell is no reason to break the row: Wikipedia's infobox writes a name as
    // `<div style="display:inline">`, and Hacker News puts its vote arrow in a `center`. The Bridge
    // sends no styles, so only real structure (a list, a paragraph, a table) breaks a row.
    const structured = (node: OutlineNode): boolean => node.kind === 'element' && attr(node, 'ref') === undefined
      && (STRUCTURE.has(node.tag) || node.children.some(structured));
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
    rememberElementRange(element, start);
  };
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
    const order = displayOrderNote(element);
    if (order !== undefined) noteLine(order, '');
    if (element.attrs['data-recued-keyboard-item'] === true) {
      const label = words(textInside(element)) || words(capturedAriaLabel(element) ?? '');
      if (label) noteLine(`[keyboard-focused item] ${label.slice(0, 160)}`, '');
    }
    let pieces: Piece[] = [];
    markCurrent(element, pieces);
    const flush = () => {
      line(prefix, pieces, element.tag === 'pre');
      pieces = [];
    };
    if (defaultDisclosure(element)) {
      actionable(element, pieces);
      flush();
    }
    const reading = attr(element, 'ref') === undefined ? measureReading(element) : undefined;
    const displayed = reading ? `[${reading.kind}: ${reading.text}]` : renderedTextOf(element);
    if (displayed !== undefined) pieces.push(textPiece(element, displayed));
    else for (const child of element.children) {
      if (child === modal) flush();
      const start = out.lines.length;
      if (child.kind === 'element' && defaultDisclosure(child)) {
        flush();
        container(child, prefix, listDepth);
      } else if (child.kind === 'element' && attr(child, 'ref') !== undefined && region(child)) {
        // A region a person can act on (focus, mostly): its own line, then its content.
        flush();
        const name = attr(child, 'aria-label') ?? attr(child, 'title');
        line(prefix, [{ text: name ?? 'region', ref: attr(child, 'ref')!, typeLabel: scrollAreaOf(child), interactionNote: focusNoteOf(child) }]);
        container(child, prefix, listDepth);
      } else if (child.kind === 'element' && child.tag === 'svg' && child.children.length > 0 && attr(child, 'ref') === undefined) {
        flush();
        for (const entry of svgReadLines(child)) {
          if (Array.isArray(entry)) line(prefix, entry);
          else container(entry, prefix, listDepth);
        }
      } else if (child.kind === 'element' && attr(child, 'ref') === undefined && BLOCK.has(child.tag)) {
        flush();
        blockLines(child, listDepth);
      } else if (child.kind === 'element' && attr(child, 'ref') === undefined && !BLOCK.has(child.tag)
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
    }
    flush();
    if (entersMain) inMain = false;
  };
  const hasBlock = (node: OutlineNode): boolean => node.kind === 'element'
    && node.children.some((child) => child.kind === 'element' && attr(child, 'ref') === undefined
      && (BLOCK.has(child.tag) || child.tag === 'svg' && child.children.length > 0 || hasBlock(child)));

  /** A line written whole, never cut: what the server says about the page, not the page's text. */
  const noteLine = (text: string, plain = text) => {
    rendered.push(text);
    out.lines.push({ text, plain, heading, block: undefined, main: inMain });
  };
  /** Slice R — a frame from another site, which the Bridge names as a page of its own (`page`), or
   *  could not read (`unread`); a frame from this site has its content in place. */
  const frameNote = (element: OutlineElement): string => {
    const title = attr(element, 'title');
    let site: string | undefined;
    try {
      site = new URL(attr(element, 'src') ?? '').host || undefined;
    } catch {
      site = undefined;
    }
    const named = `${title ? ` "${title.length > 60 ? `${title.slice(0, 60).trimEnd()}…` : title}"` : ''}${site ? ` from ${site}` : ''}`;
    const page = attr(element, 'page');
    return page !== undefined
      ? `(Frame${named}: its content is a page of its own, ${page}; inspect that page to read it or act in it.)`
      : `(Frame${named}: the Browser Bridge cannot read it.)`;
  };

  const blockLines = (element: OutlineElement, listDepth: number) => {
    const start = out.lines.length;
    emitBlockLines(element, listDepth);
    rememberElementRange(element, start);
  };
  const emitBlockLines = (element: OutlineElement, listDepth: number) => {
    reached(element);
    const tag = element.tag;
    if (tag === 'iframe' || tag === 'object') {
      if (attr(element, 'page') !== undefined || element.attrs.unread !== undefined) noteLine(frameNote(element));
      else container(element, '', listDepth);
      return;
    }
    if (/^h[1-6]$/.test(tag)) {
      const pieces: Piece[] = [];
      const displayed = renderedTextOf(element);
      if (displayed !== undefined) pieces.push(textPiece(element, displayed));
      else for (const child of element.children) inline(child, pieces, true);
      heading = words(closeGaps(pieces).map((piece) => piece.text).join(''));
      const before = out.lines.length;
      const annotated: Piece[] = [];
      markCurrent(element, annotated);
      line(`${'#'.repeat(Number(tag[1]))} `, annotated.concat(pieces));
      // Its ids (on it, or on a part of it, as older wikis write them) name its line.
      if (out.lines.length > before) {
        for (const named of elements(element)) {
          const id = named.attrs.id;
          if (typeof id === 'string' && controlScope.ids.get(id) === named && !headingLines.has(id)) {
            headingLines.set(id, firstLine + before);
          }
        }
      }
      return;
    }
    if ((tag === 'table' || ['table', 'grid', 'treegrid'].includes(attr(element, 'role') ?? '')) && tableSummaries < 3) {
      const summary = browserTableHeaders(element, false);
      const headers = summary.columns ?? summary.headers;
      if (headers?.length) line('', [{ text: `[table ${summary.columns ? 'columns' : 'header cells'}] ${headers.join(' | ')}` }]);
      if (summary.sort) line('', [{ text: `[table sort] ${summary.sort.header} ${summary.sort.direction}` }]);
      if (headers?.length || summary.sort) tableSummaries++;
    }
    if (tag === 'tr') {
      const cells = flatRow(element);
      if (cells) {
        const pieces: Piece[] = [];
        markCurrent(element, pieces);
        cells.forEach((cell, i) => {
          if (i > 0) pieces.push({ text: ' | ' });
          markCurrent(cell, pieces);
          const displayed = renderedTextOf(cell);
          if (displayed !== undefined) pieces.push(textPiece(cell, displayed));
          else for (const child of cell.children) inline(child, pieces, true);
        });
        line('| ', pieces);
        return;
      }
    }
    if (LIST.has(tag)) {
      container(element, '', listDepth + 1);
      return;
    }
    if (tag === 'li') {
      const roman = attr(element, 'data-recued-list-marker');
      const ordinal = attr(element, 'data-recued-list-ordinal');
      const marker = roman !== undefined && /^(?:[IVXLCDM]{1,15}|[ivxlcdm]{1,15})$/.test(roman) ? `${roman}. `
        : ordinal !== undefined && /^-?\d{1,10}$/.test(ordinal) ? `${ordinal}. ` : '- ';
      container(element, `${'  '.repeat(Math.max(0, Math.min(listDepth, 4) - 1))}${marker}`, listDepth);
      return;
    }
    if (tag === 'hr') return;
    container(element, tag === 'blockquote' ? '> ' : '', listDepth);
  };

  container(root, '', 0);
  if (noted && modal !== undefined) {
    const range = elementRanges.get(modal);
    const heading = elements(modal).find((element) => /^h[1-6]$/.test(element.tag));
    const shown = range !== undefined ? out.lines[range.from - firstLine]!.plain : '';
    const label = words(attr(modal, 'aria-label') ?? (heading !== undefined ? textInside(heading) : shown));
    const named = label !== '' ? `: “${label.length > 60 ? `${label.slice(0, 60).trimEnd()}…` : label}”` : '';
    const cover = Object.hasOwn(modal.attrs, 'data-recued-cover');
    const kind = cover ? 'cover' : 'dialog';
    const read = readTargetOf(modal) ?? (range && !options.region ? `from: ${range.from}` : undefined);
    const hint = read !== undefined ? `[${kind}, read(${read})]` : 'Its location is unavailable in this view.';
    const before = `${cover ? PAGE_COVER_NOTE_START : '(A dialog is open'}${named}. `;
    const after = cover ? PAGE_COVER_NOTE_TAIL : 'Answer it or close it first: what is behind it cannot be used until then.';
    const note = `${before}${hint} ${after})`;
    rendered[0] = note;
    out.lines[0] = { ...out.lines[0]!, text: note, plain: note,
      ...(range ? { references: [{ offset: before.length, length: hint.length, destination: { kind, ...range } }] } : {}) };
  }
  for (const resolve of resolveDestinationLines) resolve();
  out.shown = rendered;
  out.text = rendered.join('\n');
  out.headings = headingLines;
  out.entries = browserDataEntries(mainElement ?? root, node => sourceLines.get(node));
  return out;
};

/** A page's latest read, kept for `block`, `find` and `from`. */
interface PageRead {
  entries?: BrowserEntrySnapshot;
  control_evidence?: BrowserControlEvidence;
  identity?: string;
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
  url: string;
  title: string;
  text: string;
  /** The same lines with read hints, for diagnostic previews that clip the response again. */
  textWithReadHints?: string;
  /** The same outline with compact reads, for responses that include their call template. */
  textWithSectionLinks?: string;
  /** The first and the last line it holds, counted from 1 over the kept lines, and how many
   *  those are. A part from past the end holds none: `to` is then `from - 1`. */
  from: number;
  to: number;
  total: number;
  /** Whether lines of this form come after it. */
  more: boolean;
  truncated: boolean;
  /** The page marks its main content: the text shows only that. */
  hasMain: boolean;
}

export interface PageReadStore {
  /** Full cleaned, visible source lines, independently of response paging. */
  dataSnapshot(page: string): { url: string; title: string; truncated: boolean; loading: boolean;
    lines: Array<{ line: number; text: string; heading: string; level: number }>; entries?: BrowserEntrySnapshot } | undefined;
  /** A fresh element view has its own line space and data capture. Register its refs/blocks
   *  without appending region lines to, or renewing, an existing whole-page capture. */
  region(page: string, read: { url: string; title: string; html: string; truncated: boolean; loading?: boolean;
    control_evidence?: BrowserControlEvidence }, options: { from?: number; form: PageForm; chars?: number }):
    { part: OutlinePart; snapshot: PageReadSnapshot };
  /** Outline a read of `page` and keep it; a read of the whole page replaces the last one, a read
   *  of one part adds its lines. `start` is the kept line this read's first line became: 1 for a
   *  whole page. */
  outline(page: string, read: { url: string; title: string; html: string; truncated: boolean; whole: boolean; loading?: boolean; control_evidence?: BrowserControlEvidence }): PageOutline & { start: number };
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
  part(page: string, from: number, form?: PageForm, chars?: number): OutlinePart | undefined;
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
export const outlineForPreview = (read: Record<string, unknown> & { [OUTLINE_WITH_READ_HINTS]?: string }): string | undefined =>
  read[OUTLINE_WITH_READ_HINTS] ?? (typeof read.outline === 'string' ? read.outline : undefined);

const dataSnapshotOf = (read: Pick<PageRead, 'url' | 'title' | 'truncated' | 'loading' | 'entries' | 'lines' | 'blocks'>): PageReadSnapshot => ({
  url: read.url, title: read.title, truncated: read.truncated, loading: read.loading === true,
  ...(read.entries ? { entries: structuredClone(read.entries) } : {}),
  lines: read.lines.map((line, index) => ({ line: index + 1,
    text: line.plain || (line.block ? read.blocks.get(line.block) : undefined) || line.text,
    heading: line.heading ?? '', level: headingRank(line.text) ?? 0 })),
});

const rangeHint = (destination: OutlineDestination, to: number) => {
  const { kind, from } = destination;
  const hint = from === to ? `[${kind}, line ${from}]` : `[${kind}, lines ${from}-${to}]`;
  return kind === 'section' && destination.caption ? `${destination.caption} ${hint}` : hint;
};

/** A section spans its nested headings, up to the next heading of its level or higher. */
const sectionEndInPart = (lines: readonly OutlineLine[], start: number, last: number, endKnown: boolean): number | undefined => {
  const rank = headingRank(lines[start - 1]!.text);
  if (rank === undefined) return undefined;
  // Check the first line after the excerpt too: a heading there closes a section at `last`.
  for (let at = start; at <= last && at < lines.length; at += 1) {
    const next = headingRank(lines[at]!.text);
    if (next !== undefined && next <= rank) return at;
  }
  return last === lines.length && endKnown ? last : undefined;
};

const referenceHintsInPart = (taken: readonly string[], lines: readonly OutlineLine[], first: number, last: number,
  endKnown: boolean, whole: boolean): Pick<OutlinePart, 'text' | 'textWithSectionLinks'> => {
  const sectionEnds = new Map<number, number | undefined>();
  const withLinks: string[] = [];
  let hasLinks = false;
  const text = taken.map((text, i) => {
    const references = lines[first + i - 1]!.references;
    if (!references) {
      withLinks.push(text);
      return text;
    }
    let rendered = '', linked = '', offset = 0;
    for (const reference of references) {
      const destination = reference.destination;
      const { from, to, kind } = destination;
      const startsInPart = from >= first && from <= last;
      if (startsInPart && kind === 'section' && !sectionEnds.has(from)) {
        sectionEnds.set(from, sectionEndInPart(lines, from, last, endKnown && whole));
      }
      const end = to ?? sectionEnds.get(from);
      const range = startsInPart && end !== undefined && end <= last && (end < lines.length || endKnown)
        ? rangeHint(destination, end) : undefined;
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
    withLinks.push(linked + tail);
    return rendered + tail;
  }).join('\n');
  return { text, ...(hasLinks ? { textWithSectionLinks: withLinks.join('\n') } : {}) };
};

const outlinePart = (read: Pick<PageRead, 'url' | 'title' | 'shown' | 'lines' | 'hasMain' | 'truncated' | 'acted' | 'loading' | 'whole' | 'control_evidence'>,
  from: number, form: PageForm, chars?: number): OutlinePart => {
  const budget = chars ?? (form === 'text' ? PAGE_TEXT_PART_CHARS : PAGE_OUTLINE_PART_CHARS);
  const taken: string[] = [];
  let hasReferences = false;
  let size = 0, first = -1, last = -1, more = false;
  for (let at = Math.max(0, from - 1); at < read.lines.length; at += 1) {
    const line = read.lines[at]!;
    const text = form === 'outline' ? read.shown[at] : line.plain !== '' && (line.main || !read.hasMain) ? line.plain : undefined;
    if (text === undefined) continue;
    const references = form === 'outline' ? line.references : undefined;
    // Reserve space for the larger hint; picking the excerpt comes before choosing its hints.
    const extra = references?.reduce((sum, ref) => sum
      + Math.max(0, rangeHint(ref.destination, ref.destination.to ?? read.lines.length).length - ref.length), 0) ?? 0;
    if (taken.length > 0 && size + text.length + extra + 1 > budget) { more = true; break; }
    taken.push(text); size += text.length + extra + 1;
    hasReferences ||= references !== undefined;
    if (first < 0) first = at;
    last = at;
  }
  const withReads = taken.join('\n');
  const rendered = hasReferences
    ? referenceHintsInPart(taken, read.lines, first + 1, last + 1, !read.truncated && !read.loading && !read.acted, read.whole)
    : { text: withReads };
  return { url: read.url, title: read.title, ...rendered, ...(rendered.text !== withReads ? { textWithReadHints: withReads } : {}),
    from: first < 0 ? from : first + 1,
    to: first < 0 ? from - 1 : last + 1, total: read.lines.length, more, truncated: read.truncated, hasMain: read.hasMain,
    ...(!read.acted && !read.loading && read.control_evidence ? { control_evidence: read.control_evidence } : {}) };
};

/** A line as `find` shows it: a long one around the text, or from its start. */
const clipLine = (line: OutlineLine, needle?: string): string => {
  const body = line.text;
  if (body.length <= PAGE_FIND_LINE_CHARS) return body;
  const at = needle === undefined ? 0 : Math.max(0, body.toLowerCase().indexOf(needle) - Math.floor(PAGE_FIND_LINE_CHARS / 3));
  return `${at > 0 ? '…' : ''}${body.slice(at, at + PAGE_FIND_LINE_CHARS)}…${line.block ? `(${line.block})` : ''}`;
};
const headingRank = (text: string): number | undefined => /^(#{1,6}) /.exec(text)?.[1]!.length;
/** Slice AL — the texts a `find` names: several separated by `|`, each without case. */
const findNeedles = (text: string): string[] => text.split('|').map((piece) => piece.trim().toLowerCase())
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
  const keepWhole = (page: string, read: { url: string; title: string; html: string; truncated: boolean; loading?: boolean; control_evidence?: BrowserControlEvidence }, outline: PageOutline, next: number, firstBlock: number) => {
    reads.delete(page);
    reads.set(page, { identity: identityOf(read), url: read.url, title: read.title, truncated: read.truncated, lines: outline.lines, shown: outline.shown,
      blocks: outline.blocks, hasMain: outline.hasMain, next, firstBlock, readAt: now(), acted: false, used: now(), whole: true,
      controls: outline.controls, headings: outline.headings, control_evidence: read.control_evidence, entries: outline.entries,
      reportedLoading: read.loading });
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
      return { part: outlinePart(local, options.from ?? 1, options.form, options.chars), snapshot: dataSnapshotOf(local) };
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
    part(page, from, form = 'outline', chars) {
      const read = touch(page);
      if (!read) return undefined;
      return outlinePart(read, from, form, chars);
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
      const holds = (line: OutlineLine) => needles.find((needle) => line.text.toLowerCase().includes(needle));
      const needle = needles[0] ?? text.toLowerCase();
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
        const rank = headingRank(line.text);
        if (!append(number - 1, rank !== undefined)) break;
        if (rank === undefined) continue;
        if (sections === PAGE_FIND_SECTIONS) { omit(number); continue; }
        sections += 1;
        let cut = false;
        for (let at = number; at < read.lines.length; at += 1) {
          const nextRank = headingRank(read.lines[at]!.text);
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
        const rank = headingRank(read.lines[at]!.text);
        if (rank === undefined || inside(at)) return;
        if (runs.filter((run) => run.section).length === PAGE_FIND_SECTIONS) { omitted.add(at); return; }
        let to = at + 1;
        for (; to < read.lines.length; to += 1) {
          const next = headingRank(read.lines[to]!.text);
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
        const lines = read.lines.flatMap((entry, at) => (entry.text.toLowerCase().includes(needle) ? [at] : []));
        holding += lines.length;
        const headings = lines.filter((at) => headingRank(read.lines[at]!.text) !== undefined);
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
  position?: ControlPosition): ControlMatch => {
  const wanted = nameKey(text);
  const pool = ofRole(controls, role);
  const exact = namedExactly(pool, text);
  if (exact.length === 1) return { ref: exact[0]!.ref, control: exact[0]! };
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
