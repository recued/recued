/** D-421 — an email's HTML as the tree a browser builds from it.
 *
 *  What an email shows depends on where its broken tags end: a `<div>` ends an
 *  open `<p>`, a `</span>` inside a `<div>` ends nothing, a `<font>` left open
 *  colours every paragraph after it. A sender who knows how Recued guesses at
 *  that could write text Recued reads and no mail program shows. So the tree is
 *  built by the HTML standard's own rules, by `parse5`, and never guessed.
 *
 *  ⛔ BOUNDED WORK, ON MAIL FROM ANYONE. By itself `parse5` took 15 s for a
 *  400 KB email made of open tags: it looks through every open tag at each new
 *  one, through every attribute of a tag at each next one, and moves children
 *  one by one through an array. So the tree is linked (every move takes one
 *  step), and the rest is counted. An email that passes a limit is not read
 *  further, and gives no text: what comes after could hide what came before,
 *  and nothing a person or a shop sends comes near one. */

import { html as HTML, Parser, Tokenizer, type Token, type TreeAdapter, type TreeAdapterTypeMap } from 'parse5';

/** A tag, or the document that holds them all. */
export interface HtmlElement {
  readonly kind: 'element';
  /** Lower-case; `#document` for the document. */
  readonly tag: string;
  /** HTML's own, or that of the `<svg>` or `<math>` it stands in. */
  readonly namespace: HTML.NS;
  readonly attributes: readonly Token.Attribute[];
  parent: HtmlElement | null;
  first: HtmlNode | null;
  last: HtmlNode | null;
  previous: HtmlNode | null;
  next: HtmlNode | null;
}

/** Words between two tags. */
export interface HtmlWords {
  readonly kind: 'words';
  text: string;
  parent: HtmlElement | null;
  previous: HtmlNode | null;
  next: HtmlNode | null;
}

export type HtmlNode = HtmlElement | HtmlWords;

/** Why an email's HTML gives no text: it passed a limit. */
export class HtmlTooTangled extends Error {}

/** Characters of HTML, once its embedded pictures are left out. */
export const HTML_MAX_CHARS = 4_000_000;
/** Tags and texts in one email. */
export const HTML_MAX_NODES = 400_000;
/** Attributes on one tag. */
export const HTML_MAX_ATTRIBUTES = 256;
/** Each tag read costs one for each tag open around it. A conversation of 200
 *  replies, each inside the last, spends a tenth of this. */
export const HTML_MAX_OPEN_TAG_STEPS = 30_000_000;

/** A picture written into the HTML itself is megabytes of letters with no
 *  space among them. Leaving a run this long out changes no tag and no word. */
const PICTURE_RUN = 2_000;
const isPictureCode = (code: number): boolean =>
  (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || (code >= 47 && code <= 57) || code === 43 || code === 61;

/** The HTML without the pictures written into it. One pass, by hand: a pattern
 *  that counts to 2,000 starts over at each letter. */
export const withoutEmbeddedPictures = (html: string): string => {
  if (html.length < 200_000) return html;
  let out = '';
  let kept = 0;
  let run = 0;
  for (let i = 0; i <= html.length; i++) {
    if (i < html.length && isPictureCode(html.charCodeAt(i))) { run++; continue; }
    if (run >= PICTURE_RUN) {
      out += html.slice(kept, i - run);
      kept = i;
    }
    run = 0;
  }
  return out + html.slice(kept);
};

interface Tree extends TreeAdapterTypeMap {
  node: HtmlNode;
  parentNode: HtmlElement;
  childNode: HtmlNode;
  document: HtmlElement;
  documentFragment: HtmlElement;
  element: HtmlElement;
  commentNode: HtmlWords;
  textNode: HtmlWords;
  template: HtmlElement;
  documentType: HtmlWords;
}

const element = (tag: string, namespace: HTML.NS, attributes: Token.Attribute[]): HtmlElement =>
  ({ kind: 'element', tag, namespace, attributes, parent: null, first: null, last: null, previous: null, next: null });
const words = (text: string): HtmlWords => ({ kind: 'words', text, parent: null, previous: null, next: null });

const detach = (node: HtmlNode): void => {
  const { parent, previous, next } = node;
  if (parent === null) return;
  if (previous === null) parent.first = next; else previous.next = next;
  if (next === null) parent.last = previous; else next.previous = previous;
  node.parent = null;
  node.previous = null;
  node.next = null;
};

const insertBefore = (parent: HtmlElement, node: HtmlNode, before: HtmlNode | null): void => {
  const previous = before === null ? parent.last : before.previous;
  node.parent = parent;
  node.previous = previous;
  node.next = before;
  if (previous === null) parent.first = node; else previous.next = node;
  if (before === null) parent.last = node; else before.previous = node;
};

/** `parse5`'s tree, linked. Comments and the doctype are read and left out. */
const linkedTree = (): TreeAdapter<Tree> => {
  let nodes = 0;
  const count = <N>(node: N): N => {
    if (++nodes > HTML_MAX_NODES) throw new HtmlTooTangled('too many tags');
    return node;
  };
  const addText = (parent: HtmlElement, text: string, before: HtmlNode | null): void => {
    const previous = before === null ? parent.last : before.previous;
    if (previous?.kind === 'words') previous.text += text;
    else insertBefore(parent, count(words(text)), before);
  };
  let mode = HTML.DOCUMENT_MODE.NO_QUIRKS;
  return {
    createDocument: () => element('#document', HTML.NS.HTML, []),
    createDocumentFragment: () => element('#fragment', HTML.NS.HTML, []),
    createElement: (tag, namespace, attributes) => count(element(tag, namespace, attributes)),
    createCommentNode: () => words(''),
    createTextNode: (text) => count(words(text)),
    appendChild: (parent, node) => {
      // A comment shows nothing. It is made with no text, and stays out.
      if (node.kind === 'words' && node.text === '') return;
      insertBefore(parent, node, null);
    },
    insertBefore,
    detachNode: detach,
    insertText: (parent, text) => addText(parent, text, null),
    insertTextBefore: addText,
    adoptAttributes: (recipient, attributes) => {
      const own = recipient.attributes as Token.Attribute[];
      const names = new Set(own.map((attribute) => attribute.name));
      for (const attribute of attributes) if (!names.has(attribute.name)) own.push(attribute);
      if (own.length > HTML_MAX_ATTRIBUTES) throw new HtmlTooTangled('too many attributes');
    },
    // A `<template>` shows nothing: its content hangs on no parent.
    setTemplateContent: () => undefined,
    getTemplateContent: () => element('#fragment', HTML.NS.HTML, []),
    setDocumentType: () => undefined,
    setDocumentMode: (_document, next) => { mode = next; },
    getDocumentMode: () => mode,
    getFirstChild: (node) => node.first,
    getChildNodes: () => [],
    getParentNode: (node) => node.parent,
    getAttrList: (node) => node.attributes as Token.Attribute[],
    getTagName: (node) => node.tag,
    getNamespaceURI: (node) => node.namespace,
    getTextNodeContent: (node) => node.text,
    getCommentNodeContent: () => '',
    getDocumentTypeNodeName: () => '',
    getDocumentTypeNodePublicId: () => '',
    getDocumentTypeNodeSystemId: () => '',
    isTextNode: (node): node is HtmlWords => node.kind === 'words',
    isCommentNode: (_node): _node is HtmlWords => false,
    isDocumentTypeNode: (_node): _node is HtmlWords => false,
    isElementNode: (node): node is HtmlElement => node.kind === 'element',
    setNodeSourceCodeLocation: () => undefined,
    getNodeSourceCodeLocation: () => null,
    updateNodeSourceCodeLocation: () => undefined,
  };
};

/** One tag's attributes, counted: `parse5` compares each new name with all
 *  before it, and 45,000 on one tag took it five seconds. */
class CountedTokenizer extends Tokenizer {
  protected override _leaveAttrName(): void {
    const attributes = (this.currentToken as Token.TagToken | null)?.attrs;
    if (attributes !== undefined && attributes.length >= HTML_MAX_ATTRIBUTES) throw new HtmlTooTangled('too many attributes');
    super._leaveAttrName();
  }
}

class CountedParser extends Parser<Tree> {
  private steps = 0;
  constructor() {
    // No mail program runs scripts, so `<noscript>` is read as tags.
    super({ treeAdapter: linkedTree(), scriptingEnabled: false });
    this.tokenizer = new CountedTokenizer(this.options, this);
  }
  private step(): void {
    this.steps += this.openElements.stackTop + 1;
    if (this.steps > HTML_MAX_OPEN_TAG_STEPS) throw new HtmlTooTangled('too many open tags');
  }
  override onStartTag(token: Token.TagToken): void {
    this.step();
    super.onStartTag(token);
  }
  override onEndTag(token: Token.TagToken): void {
    this.step();
    super.onEndTag(token);
  }
}

/** The tree of an email's HTML. Throws `HtmlTooTangled` past a limit. */
export const htmlTree = (html: string): HtmlElement => {
  const read = withoutEmbeddedPictures(html);
  if (read.length > HTML_MAX_CHARS) throw new HtmlTooTangled('too long');
  const parser = new CountedParser();
  parser.tokenizer.write(read, true);
  return parser.document;
};

/** The next node after everything inside `node`, within `root`. */
export const afterNode = (node: HtmlNode, root: HtmlElement): HtmlNode | null => {
  let at: HtmlNode | null = node;
  while (at !== null && at !== root) {
    if (at.next !== null) return at.next;
    at = at.parent;
  }
  return null;
};

export const attributeOf = (node: HtmlElement, name: string): string | undefined =>
  node.attributes.find((attribute) => attribute.name === name)?.value;
