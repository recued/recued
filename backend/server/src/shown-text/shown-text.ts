/** D-421 — an email's text is what the email shows the person who opens it.
 *
 *  An email may carry its message twice, as plain text and as HTML, and mail
 *  programs show the HTML. The plain text beside it is a second letter nobody
 *  reads: it can say "pay by Friday" where the one on the screen says "nothing
 *  to do". So where there is HTML the text is taken from it, without the words
 *  its styles hide, and the plain text is read only when there is no HTML.
 *
 *  ⛔ NEVER THE PLAIN TEXT AS A FALLBACK FOR HTML THAT SHOWS NO WORDS. An email
 *  that is one picture shows no words, and what its plain text says is then
 *  exactly what the owner did not see. Its text is empty.
 *
 *  The text keeps what makes an email readable: a line where the email breaks
 *  one, a table row on one line with a tab between its cells, `- ` before a
 *  list item, `> ` before quoted lines (the reply readers go by it), and a
 *  link's address after its words, as mail programs write it themselves.
 *
 *  Spec: D-421. */

import { afterNode, attributeOf, htmlTree, HtmlTooTangled, type HtmlElement, type HtmlNode } from './html-tree.js';
import { lookOf, OFF_PAGE, PAGE, StyleSheet, type Look } from './styles.js';

// ────────────────────────────────────────────────────────────────
// Characters that show nothing
// ────────────────────────────────────────────────────────────────

/** Letters a model reads and a person cannot: a whole second alphabet
 *  (U+E0000–E007F) draws nothing, and was made for marking languages. Its one
 *  use today is the flags of England, Scotland and Wales. */
const HIDDEN_LETTERS = /(\u{1F3F4}[\u{E0061}-\u{E007A}]{2,6}\u{E007F})|[\u{E0000}-\u{E0FFF}]+/gu;
/** Spacers senders pad a preview line with, and characters with no shape. */
const SPACERS = /[\u00AD\u034F\u115F\u1160\u17B4\u17B5\u180E\u200B\u2060-\u2064\u206A-\u206F\u3164\uFEFF\uFFA0\uFFF9-\uFFFB]+/g;
/** Joiners mean something between two letters (Persian, Hindi, 👩‍💻), a
 *  variation mark after the character it changes. Anywhere else, nothing. */
const LOOSE_MARKS = /(?<![^\s\u200C\u200D])[\u200C\u200D]+|[\u200C\u200D]+(?![^\s\u200C\u200D])|(?<=[\uFE00-\uFE0F])[\uFE00-\uFE0F]+/g;

/** The text without the characters that show nothing. */
export const withoutUnseenCharacters = (text: string): string =>
  text
    .replace(HIDDEN_LETTERS, (_whole, flag: string | undefined) => flag ?? '')
    .replace(SPACERS, '')
    .replace(LOOSE_MARKS, '');

// ────────────────────────────────────────────────────────────────
// Lines
// ────────────────────────────────────────────────────────────────

/** The line Outlook's own plain text draws above the email it answers. */
const RULE_LINE = '_'.repeat(32);
const MAX_QUOTE_MARKS = 6;
const MAX_INDENT = 6;

/** Text being laid out, line by line. */
class Lines {
  private readonly done: string[] = [];
  private line = '';
  private spaceDue = false;
  private blankDue = false;
  /** A lone `&nbsp;` holds an empty line open: Outlook writes its blank lines so. */
  private held = false;
  private marker = '';
  private lineIndent = 0;
  /** How deep in quotes, and in lists, the next line stands. */
  quotes = 0;
  indent = 0;

  /** Words as HTML writes them: any run of spaces is one. */
  words(text: string): void {
    if (this.line === '' && text.includes('\u00A0')) this.held = true;
    const parts = text.split(/\s+/);
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) this.spaceDue = true;
      if (parts[i] !== '') this.put(parts[i]!);
    }
  }

  /** Words whose spaces and line breaks stay as written. */
  written(text: string): void {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) this.breakLine();
      if (lines[i]!.trim() !== '') this.put(lines[i]!.replace(/\u00A0/g, ' '));
      else if (lines[i] !== '') this.spaceDue = true;
    }
  }

  private put(text: string): void {
    if (this.line === '') {
      if (this.blankDue) this.push('');
      this.blankDue = false;
      this.line = this.marker + text;
      // A list item's first line hangs out by its `- `.
      this.lineIndent = this.marker === '' ? this.indent : this.indent - 1;
      this.marker = '';
    } else this.line += (this.spaceDue ? ' ' : '') + text;
    this.spaceDue = false;
  }

  /** The last character written on this line; '' at its start. */
  get before(): string {
    return this.spaceDue ? ' ' : this.line.slice(-1);
  }

  private push(line: string): void {
    const text = line.trimEnd();
    const quoted = this.quotes === 0 ? '' : '> '.repeat(Math.min(this.quotes, MAX_QUOTE_MARKS));
    const whole = text === '' ? quoted.trimEnd() : `${quoted}${'  '.repeat(Math.min(this.lineIndent, MAX_INDENT))}${text}`;
    // One blank line says as much as five.
    if (text === '' && (this.done.length === 0 || /^[> ]*$/.test(this.done[this.done.length - 1]!))) return;
    this.done.push(whole);
  }

  /** `<br>`: the line ends here, empty or not. */
  breakLine(): void {
    this.push(this.line);
    this.line = '';
    this.spaceDue = false;
    this.held = false;
  }

  /** What comes next starts on a new line, with a blank one between if `apart`. */
  block(apart: boolean): void {
    if (this.line !== '' || this.held) this.breakLine();
    this.spaceDue = false;
    if (apart) this.blankDue = true;
  }

  /** The next words are a list item's. */
  item(marker: string): void {
    this.block(false);
    this.marker = marker;
    this.indent++;
  }

  /** The list item ends. One that showed no words leaves no `- ` behind. */
  endItem(): void {
    this.block(false);
    this.marker = '';
    this.indent--;
  }

  /** Lines laid out elsewhere: a table's row. */
  add(text: string): void {
    if (text === '') return;
    this.block(false);
    for (const line of text.split('\n')) {
      if (line !== '') this.put(line);
      this.breakLine();
    }
  }

  text(): string {
    if (this.line !== '') this.breakLine();
    return this.done.join('\n').trimEnd();
  }
}

// ────────────────────────────────────────────────────────────────
// Links
// ────────────────────────────────────────────────────────────────

const LINK_MAX_CHARS = 2_000;
const bare = (address: string): string => address.toLowerCase().replace(/^(?:https?:\/\/|mailto:)?(?:www\.)?/, '').replace(/\/$/, '');

/** A link's address as mail programs write it after its words, `<https://…>`;
 *  empty when the words are the address already, or it leads nowhere outside. */
const linkAddress = (href: string | undefined, words: string): string => {
  if (href === undefined || !/[\p{L}\p{N}]/u.test(words)) return '';
  const address = href.replace(/[\s\u0000-\u001F]+/g, '').replace(/</g, '%3C').replace(/>/g, '%3E');
  if (address.length > LINK_MAX_CHARS || !/^(?:https?:\/\/|mailto:)[^/?]/i.test(address)) return '';
  if (bare(address) === bare(words.trim())) return '';
  return `<${address.replace(/^mailto:/i, '')}>`;
};

/** An emoji a mail program sent as a picture, by the description it gave it.
 *  No other picture's description is read: nobody sees it. */
const emojiOf = (element: HtmlElement): string => {
  const described = attributeOf(element, 'alt')?.trim() ?? '';
  return described.length <= 16 && /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|[\u200D\uFE0F])+$/u.test(described) ? described : '';
};

// ────────────────────────────────────────────────────────────────
// The email
// ────────────────────────────────────────────────────────────────

/** Tags with a blank line around them, unless their style says otherwise. */
const APART: ReadonlySet<string> = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'dl', 'blockquote', 'pre', 'figure', 'hr', 'table']);
/** Tables inside tables, as far as a row is laid out by its cells. Senders go
 *  to about ten; each level copies the text inside it once. */
const MAX_TABLES = 24;
/** Outlook draws a grey line above the email it answers, and marks it with nothing else. */
const OUTLOOK_DIVIDER = /border-top:\s*solid\s*#(?:e1e1e1|b5c4df)/i;

interface Open {
  readonly element: HtmlElement;
  readonly look: Look;
  readonly apart: boolean;
  /** The lines around a cell, while its own are laid out. */
  readonly outer?: Lines;
  /** A row's cells, as they are finished. */
  readonly cells?: string[];
  /** The next number of a numbered list. */
  number?: number;
  /** A link's words so far. */
  linked?: string;
}

const layOut = (root: HtmlElement, sheet: StyleSheet): string => {
  let lines = new Lines();
  const open: Open[] = [{ element: root, look: PAGE, apart: false }];
  let tables = 0;
  let link: Open | undefined;
  /** Is the rest of this line pulled off the page? */
  let pulled = false;

  const enter = (element: HtmlElement): boolean => {
    const around = open[open.length - 1]!;
    if (isClosed(around.element) && element.tag !== 'summary') return false;
    const look = lookOf(element, around.look, sheet);
    if (look.pullsLine) pulled = true;
    if (look.gone || (pulled && look.inlineBox)) {
      if (look.breaks) { lines.block(false); pulled = false; }
      return false;
    }
    const { tag } = element;
    if (tag === 'br') { lines.breakLine(); pulled = false; return false; }
    if (tag === 'img') { if (look.solid >= 0.1 && !look.hiddenByStyle) lines.words(emojiOf(element)); return false; }
    const apart = APART.has(tag) && look.margin !== false && !((tag === 'ul' || tag === 'ol') && lines.indent > 0);
    const cell = (tag === 'td' || tag === 'th') && around.cells !== undefined;
    if (look.block) lines.block(apart || look.margin === true);
    if (look.block || cell) pulled = look.pullsLine || look.indent <= -OFF_PAGE;
    if (tag === 'hr') { lines.words(RULE_LINE); lines.block(false); return false; }
    if (OUTLOOK_DIVIDER.test(attributeOf(element, 'style') ?? '')) { lines.words(RULE_LINE); lines.block(false); }
    const next: Open = {
      element, look, apart,
      ...(cell ? { outer: lines } : {}),
      ...(tag === 'tr' && tables < MAX_TABLES ? { cells: [] } : {}),
      ...(tag === 'ol' ? { number: Number.parseInt(attributeOf(element, 'start') ?? '1', 10) || 1 } : {}),
      ...(tag === 'a' ? { linked: '' } : {}),
    };
    if (cell) { lines = new Lines(); tables++; }
    if (tag === 'a') link = next;
    if (tag === 'blockquote') lines.quotes++;
    if (tag === 'li') {
      lines.item(around.number === undefined ? '- ' : `${around.number++}. `);
    } else if (tag === 'sup' && /\d/.test(lines.before) && /^\s*\d/.test(firstWords(element))) {
      // `$45<sup>00</sup>` is forty-five dollars, not four thousand five hundred.
      lines.words(' ');
    }
    open.push(next);
    return true;
  };

  const leave = (): void => {
    const { element: { tag }, element, look, apart, outer, cells, linked } = open.pop()!;
    if (linked !== undefined) {
      const address = linkAddress(attributeOf(element, 'href'), linked);
      if (address !== '') { lines.words(' '); lines.words(address); }
      link = undefined;
    }
    if (tag === 'li') lines.endItem();
    if (look.block) { lines.block(apart || look.margin === true); pulled = false; }
    if (tag === 'blockquote') lines.quotes--;
    if (cells !== undefined) {
      const filled = cells.filter((cell) => cell !== '');
      if (filled.some((cell) => cell.includes('\n'))) for (const cell of filled) lines.add(cell);
      else lines.add(filled.join('\t'));
    }
    if (outer !== undefined) {
      const text = lines.text();
      lines = outer;
      tables--;
      pulled = false;
      open[open.length - 1]!.cells!.push(text);
    }
  };

  for (let node: HtmlNode | null = root.first; node !== null;) {
    if (node.kind === 'words') {
      const { look, element } = open[open.length - 1]!;
      if (look.shown && !pulled && !isClosed(element)) {
        if (look.keepsLines) lines.written(node.text); else lines.words(node.text);
        if (link !== undefined && link.linked!.length < LINK_MAX_CHARS) link.linked += node.text;
      } else if (/^\s/.test(node.text) || /\s$/.test(node.text)) lines.words(' ');
    } else if (enter(node)) {
      if (node.first !== null) { node = node.first; continue; }
      leave();
    }
    const next: HtmlNode | null = afterNode(node, root);
    // Every tag that ends before the next node begins.
    while (open.length > 1 && open[open.length - 1]!.element !== next?.parent) leave();
    node = next;
  }
  while (open.length > 1) leave();
  return lines.text();
};

/** A `<details>` nobody opened shows its `<summary>` and nothing else. */
const isClosed = (element: HtmlElement): boolean => element.tag === 'details' && attributeOf(element, 'open') === undefined;

const firstWords = (element: HtmlElement): string => (element.first?.kind === 'words' ? element.first.text : '');

/** What an HTML email, or an event's HTML notes, shows, as text. Empty when it
 *  shows no words, and when it is built so that Recued cannot tell. */
export const htmlShownText = (html: string): string => {
  try {
    const root = htmlTree(html);
    const sheet = new StyleSheet();
    for (let node: HtmlNode | null = root.first; node !== null;) {
      if (node.kind === 'element' && node.tag === 'style') {
        const css = node.first?.kind === 'words' ? node.first.text : '';
        if (css !== '') sheet.add(css, attributeOf(node, 'media'));
      }
      node = node.kind === 'element' && node.first !== null ? node.first : afterNode(node, root);
    }
    return withoutUnseenCharacters(layOut(root, sheet))
      .split('\n').map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  } catch (err) {
    if (err instanceof HtmlTooTangled) return '';
    throw err;
  }
};

/** What an email shows, as text (D-421): its HTML's when it has any, else its
 *  plain text. */
export const emailShownText = (email: { readonly text?: string | null | undefined; readonly html?: string | false | null | undefined }): string => {
  if (typeof email.html === 'string' && email.html.length > 0) return htmlShownText(email.html);
  return typeof email.text === 'string' ? withoutUnseenCharacters(email.text) : '';
};
