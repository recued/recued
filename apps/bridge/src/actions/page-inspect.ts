/** D-335 slice A — the Bridge's page read for an AI: the page, or one region of
 *  it, as cleaned HTML (D-335 §3.2), with a ref on every element
 *  a person can act on. The ordinary executor (`executor.ts`) and the reviewed
 *  one (`reviewed-document.ts`) both inject `inspectPage` and read its answer
 *  with `inspectOutcome`.
 *
 *  ⛔ `inspectPage` IS INJECTED, SO IT MUST BE SELF-CONTAINED. Chrome serializes
 *  its source and runs it with only its arguments (see `page-fields.ts`).
 *
 *  🔑 A REF LIVES IN THE BRIDGE, NEVER IN THE PAGE. Every injection into one
 *  document runs in the same isolated world, whose globals the page's own
 *  scripts cannot see, so the ref map kept there lasts from one command to the
 *  next and goes with the document. The page is never written to: the HTML says
 *  `ref="e12"`, but a page could put that attribute on another element, so a
 *  ref resolves only through the map, and a ref whose element has gone fails
 *  rather than falling back to a match. */

import {
  BRIDGE_INSPECT_CEILING_CHARS,
  BRIDGE_INSPECT_MAX_CHARS,
  BRIDGE_INSPECT_MAX_VALUE_CHARS,
  BRIDGE_PAGE_CHANGED_MESSAGE,
  BRIDGE_PAGE_GONE_MESSAGE,
  isPatternWithinGrantedOrigins,
  type BridgeErrorCode,
} from '@recued/contracts';
import type { SelectorRules } from '../picker/selector-engine.js';
import type { ActionExecutorOutcome } from '../queue/dispatcher.js';
import type { DocumentScripting } from './reviewed-document.js';
import type { PageWaitCheck } from './page-wait.js';
import type { PageMessageRules } from './page-problems.js';
import type { PageFieldAnswer } from './page-fields.js';
import {
  chromiumButtonCaptions, chromiumFilePickerCaptions, type NativeButtonCaptions, type NativeFilePickerCaptions,
} from './native-button-captions.js';
import { chromiumQuoteDelimiters } from './native-quote-delimiters.js';

/** What to read: the whole page, one element inspect marked, or one by CSS. */
export interface PageInspectScope {
  ref?: string;
  selector?: string;
}

export interface PageScrollButton {
  host: HTMLElement;
  direction: 'left' | 'right' | 'up' | 'down';
  label: string;
}

export interface LivePageScrollButton extends PageScrollButton {
  rect: DOMRect;
  enabled: boolean;
  horizontal: boolean;
  delta: number;
}

/** An interaction check shared by scripts in the same Bridge document world. */
export interface PageInteractionWorld {
  recuedInertOf?: (element: Element) => boolean;
  recuedElementLabel?: (element: Element) => string;
  recuedDeferredTextChanges?: WeakSet<HTMLInputElement | HTMLTextAreaElement>;
  recuedMousePositions?: WeakMap<Document, { target: Element; x: number; y: number }>;
  recuedScrollButtons?: {
    byRef: Map<string, PageScrollButton>;
    byHost: WeakMap<HTMLElement, string>;
    read(element: Element): LivePageScrollButton | undefined;
  };
  recuedListboxSelection?: WeakMap<HTMLSelectElement, {
    anchor: HTMLOptionElement;
    head: HTMLOptionElement;
    selected: HTMLOptionElement[];
    rangeBase?: Set<HTMLOptionElement>;
    nonContiguous?: true;
  }>;
  recuedPopovers?: {
    observe(root: Node): void;
    byInvoker: WeakMap<Element, WeakRef<Element>>;
    byPopover: WeakMap<Element, WeakRef<Element>>;
  };
  recuedCaptureDownloads?: (target: Element, options: {
    maxBytes: number;
    maxFiles?: number | null;
    waitMs?: number | null;
    linked?: boolean;
  }, dispatch: () => PageFieldAnswer | Promise<PageFieldAnswer>) => Promise<PageFieldAnswer>;
  recuedValidation?: {
    observe(root: Node): void;
    reports: WeakMap<Element, { event: Event; url: string; message: string }>;
  };
}

type ValidationField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export interface PageInspectLimits {
  max_chars: number;
  max_value_chars: number;
  native_button_captions?: NativeButtonCaptions;
  native_file_picker_captions?: NativeFilePickerCaptions;
  native_quote_delimiters?: Readonly<Record<string, string>>;
}

export const PAGE_INSPECT_LIMITS: PageInspectLimits = {
  max_chars: BRIDGE_INSPECT_MAX_CHARS,
  max_value_chars: BRIDGE_INSPECT_MAX_VALUE_CHARS,
  native_quote_delimiters: chromiumQuoteDelimiters,
};

/** Exactly one key, as the field functions answer (`page-fields.ts`). */
export type PageInspectAnswer =
  | { waiting: { url: string; title: string } }
  | { outputs: { url: string; title: string; html: string; truncated: boolean; loading?: boolean; selector_matches?: number; selected_index?: number;
      structure_complete?: boolean; structure_root?: string; structure_scoped?: boolean } }
  /** No element matches the selector. */
  | { missing: true }
  /** The selector is not valid CSS. */
  | { invalid: true }
  /** The ref names no element on this page any more. */
  | { stale: true }
  /** The owner client, or a reviewed document whose address changed. */
  | { blocked: true };

/** The page, or the element `scope` names, as cleaned HTML:
 *  - removed: styles, scripts, `noscript`, templates, frames, embedded
 *    objects, SVG drawing data (visible text and its groups stay), comments, and every
 *    element a person cannot see, which is also where injected text hides;
 *  - kept: a closed list of attributes, at most three readable class names,
 *    and each field's live state (its value, `checked`, `selected`) rather
 *    than its markup;
 *  - a password, hidden, sign-in code or card field keeps its element and
 *    loses its value;
 *  - every element a person can act on carries `ref="eN"`, numbered in
 *    document order the first time it is seen and kept for the page's life;
 *  - D-335 slice R: what a person sees inside a web component (its shadow root,
 *    open or closed, with the page's own content in its slots) and inside a
 *    frame from the same site (an editor's, mostly) is read in place, its refs
 *    in this document's map; a frame from another site, which no script here can
 *    read, is `<iframe data-recued-frame="N">`, for the Bridge to name as a page
 *    of its own (`settleFrames`);
 *  - at most `max_chars`, cut at an element boundary with every open element
 *    closed, answering `truncated`; one text, value or attribute at most
 *    `max_value_chars`, then an ellipsis.
 *  `expectedUrl` is a reviewed document's address, checked in the same
 *  injection as the read. Slice T: `keepGone` is how many refs of elements the page removed a
 *  `reread` keeps ({@link PAGE_REREAD_KEPT_GONE}); an inspection keeps none.
 *  `preserveStructure` is a whole-page collection read: omitted roots retain
 *  only their original tag and an internal marker, with sibling-fidelity metadata. */
export const inspectPage = (
  scope: PageInspectScope,
  limits: PageInspectLimits,
  expectedUrl?: string | null,
  keepGone = 0,
  domReady = false,
  when?: PageWaitCheck | null,
  preserveStructure = false,
  scopedStructure = false,
): PageInspectAnswer | Promise<PageInspectAnswer> => {
  // Chrome passes arguments as JSON, so an absent one can arrive as null.
  if (document.documentElement?.hasAttribute('data-recued-owner-surface')
    || (expectedUrl != null && location.href !== expectedUrl)) return { blocked: true };
  if (preserveStructure && (scope.ref !== undefined || scope.selector !== undefined)) return { invalid: true };
  if (scopedStructure && !preserveStructure) return { invalid: true };

  /** What holds an element as a person sees it: the slot showing it, its parent, else the web
   *  component whose shadow root it is in. */
  const above = (at: Element): Element | null =>
    at.assignedSlot ?? at.parentElement ?? (at.getRootNode() as ShadowRoot).host ?? null;
  /** Slice R — a web component's shadow root, open or closed: what it draws. `chrome.dom` reaches a
   *  closed one, which a page's own scripts cannot. */
  const shadowOf = (element: Element): ShadowRoot | null => {
    try {
      const dom = (globalThis as typeof globalThis & {
        chrome?: { dom?: { openOrClosedShadowRoot?: (host: Element) => ShadowRoot | null | undefined } } }).chrome?.dom;
      return dom?.openOrClosedShadowRoot?.(element) ?? element.shadowRoot;
    } catch {
      return element.shadowRoot;
    }
  };

  // 2026-11-22 — a dialog the page marks hidden (`aria-hidden="true"` on it or around it) while a person
  // sees it on top of the page. cnn.com's "Legal Terms and Privacy" sits in a `div aria-hidden="true"`,
  // in a see-through layer over the whole page: a person's click anywhere lands on it, yet a read leaving
  // out what is aria-hidden showed the page as if it were not there, with nothing to answer it by. Such a
  // dialog is read like any other: found where a click at the screen's centre, or at the centre of one of
  // its quarters, would land (into web components, as a click's own test looks, `clickPageElement`), the
  // outermost dialog marked hidden around what is there. What it marks hidden inside it stays out, and so
  // does what is around it: the wrappers on the way to it are walked through, writing nothing of their own
  // (`leadsTo`). Not in a structural read.
  // 2026-11-22 (the owner: "build the 'show the blocker' version") — and what covers the page at the
  // screen's centre that the page marks hidden, though it is no dialog: the outermost element fixed on the
  // screen around what a click there lands on, such as an ad's full-screen layer over a page whose body is
  // marked hidden (Google's vignette, a link shortener's ad). Before, the read was empty, and a countdown
  // or a Close button in it never reached the model. It is marked `data-recued-cover`, so the outline says
  // something covers the page. Not while the page has a modal dialog open that it does not hide: what it
  // hides then is what is behind that dialog, on purpose.
  const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
  const onTop = new Set<Element>();
  const leadsTo = new Set<Element>();
  const covers = new Set<Element>();
  if (!preserveStructure) {
    try {
      const marked = (element: Element) => {
        for (let at: Element | null = element; at; at = above(at)) if (at.getAttribute('aria-hidden') === 'true') return true;
        return false;
      };
      const lead = (root: Element) => { for (let at = above(root); at; at = above(at)) leadsTo.add(at); };
      const openModal = [...document.querySelectorAll(DIALOG)].some((element) => !marked(element)
        && (element.matches(':modal') || element.getAttribute('aria-modal') === 'true')
        && element.checkVisibility({ checkVisibilityCSS: true }));
      for (const [x, y] of [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const) {
        const px = innerWidth * x;
        const py = innerHeight * y;
        let hit = document.elementFromPoint(px, py);
        for (let depth = 0; hit !== null && depth < 32; depth += 1) {
          const inner = shadowOf(hit)?.elementFromPoint(px, py) ?? null;
          if (inner === null || inner === hit) break;
          hit = inner;
        }
        let dialog: Element | null = null;
        for (let at: Element | null = hit; at; at = above(at)) if (at.matches(DIALOG) && marked(at)) dialog = at;
        if (dialog !== null && !onTop.has(dialog)) {
          onTop.add(dialog);
          lead(dialog);
        }
        if (x !== 0.5 || y !== 0.5 || openModal) continue;
        let cover: Element | null = null;
        for (let at: Element | null = hit; at; at = above(at)) {
          if (marked(at) && getComputedStyle(at).position === 'fixed') cover = at;
        }
        if (cover !== null && !onTop.has(cover)) {
          onTop.add(cover);
          lead(cover);
          if (!cover.matches(DIALOG)) covers.add(cover);
        }
      }
    } catch {
      // A document that cannot say where a click lands reads as before.
      onTop.clear();
      leadsTo.clear();
      covers.clear();
    }
  }

  // A scoped root can inherit exclusion without carrying the flag itself. A dialog on top is read
  // whatever is marked on it or around it; what is marked inside it stays out.
  const ariaExcluded = (element: Element): boolean => {
    for (let at: Element | null = element; at; at = above(at)) {
      if (onTop.has(at)) return false;
      if (at.getAttribute('aria-hidden') === 'true') return true;
    }
    return false;
  };

  // The worker owns polling/deadlines. This one synchronous injection tests
  // readiness and reads the chosen region from the same document state.
  let readyRoot: Element | undefined;
  let selectorMatches: Element[] | undefined;
  if (when != null) {
    if (when.until !== 'shown' || when.selector !== scope.selector || scope.ref !== undefined) return { invalid: true };
    const normal = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
    let matches: Element[];
    try { matches = [...document.querySelectorAll(when.selector)]; } catch { return { invalid: true }; }
    selectorMatches = matches;
    const wanted = when.text == null ? '' : normal(when.text);
    readyRoot = matches.find(element => !ariaExcluded(element)
      && (element.checkVisibility({ checkVisibilityCSS: true }) || getComputedStyle(element).display === 'contents')
      && (wanted === '' || normal((element as HTMLElement).innerText ?? element.textContent ?? '').includes(wanted)));
    if (!readyRoot) return { waiting: { url: location.href, title: document.title.slice(0, 200) } };
  }
  if (!document.documentElement) return { missing: true };

  // The ref map, kept in this document's isolated world for the next command.
  // D-347 follow-up 17 — and what each element with a ref showed at the read that last wrote it (`seen`),
  // with how that is taken (`print`), so a step by the ref can tell whether the page has since drawn
  // something else into it (`page-rebind.ts`).
  type Print = Record<string, string>;
  type RefMap = { next: number; byRef: Map<string, Element>; byElement: WeakMap<Element, string>;
    seen?: WeakMap<Element, Print>; print?: (element: Element) => Print; svgLabel?: (element: Element) => string;
    labelledByName?: (element: Element) => string; cssImageLabel?: (element: Element) => string;
    buttonCaption?: (element: Element) => string | undefined;
    labelChoices?: Map<string, { control: HTMLInputElement; type: string }>;
    fieldContexts?: WeakMap<Element, number>; nextFieldContext?: number };
  const world = globalThis as typeof globalThis & PageInteractionWorld & { recuedPageRefs?: RefMap };
  const refs: RefMap = world.recuedPageRefs ??= { next: 1, byRef: new Map(), byElement: new WeakMap() };
  const buttonCaption = (element: Element): string | undefined => {
    if (element.localName !== 'input' || element.namespaceURI !== 'http://www.w3.org/1999/xhtml'
      || element.hasAttribute('value')) return undefined;
    const type = (element as HTMLInputElement).type;
    return type === 'reset' || type === 'submit' ? limits.native_button_captions?.[type] : undefined;
  };
  refs.buttonCaption = buttonCaption;
  const inertOf = world.recuedInertOf ??= (element: Element): boolean => {
    for (let at: Element | null = element; at !== null;) {
      if (at.hasAttribute('inert')) return true;
      // A modal escapes inherited inertness within its own document.
      const frame: Element | null = at.ownerDocument.defaultView?.frameElement ?? null;
      at = at.matches('dialog:modal') ? frame : above(at) ?? frame;
    }
    return element.ownerDocument.defaultView?.getComputedStyle(element).getPropertyValue('interactivity') === 'inert';
  };
  const scrollButtons = world.recuedScrollButtons ??= { byRef: new Map(), byHost: new WeakMap(), read: () => undefined };
  for (const [ref, button] of scrollButtons.byRef) {
    if (!button.host.isConnected) scrollButtons.byRef.delete(ref);
  }
  scrollButtons.read = (element: Element): LivePageScrollButton | undefined => {
    const view = element.ownerDocument.defaultView;
    if (!view || !(element instanceof view.HTMLElement) || !element.isConnected || inertOf(element)
      || element.closest('[aria-hidden="true"],[aria-disabled="true"],dialog:not([open]),a[href],button,label,summary')
      || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      || !view.CSS.supports('selector(::scroll-button(right))')) return;
    const host = element as HTMLElement;
    const style = view.getComputedStyle(host);
    const canOverflow = (overflow: string) => /^(?:auto|scroll)$/.test(overflow);
    if (!(canOverflow(style.overflowX) && host.scrollWidth > host.clientWidth)
      && !(canOverflow(style.overflowY) && host.scrollHeight > host.clientHeight)) return;
    const pseudo = view.getComputedStyle(host, '::scroll-button(right)');
    if (pseudo.display === 'none' || pseudo.visibility !== 'visible' || pseudo.opacity === '0'
      || pseudo.pointerEvents === 'none' || !/^(?:absolute|fixed)$/.test(pseudo.position)) return;
    const caption = /^"((?:\\.|[^"\\])*)"(?:\s*\/\s*"((?:\\.|[^"\\])*)")?$/.exec(pseudo.content);
    const label = (caption?.[2] ?? caption?.[1] ?? '').replace(/\\(["\\])/g, '$1').replace(/\s+/g, ' ').trim();
    if (!label || label.length > 200 || label.includes('\\')) return;

    // This Chromium build resolves computed style to the first generated
    // scroll button for every direction. Require a unique authored direction.
    const authored = new Set<string>();
    const root = host.getRootNode() as Document | ShadowRoot;
    const sheets = new Set<CSSStyleSheet>();
    let unreadable = false;
    const branches = (selector: string) => {
      const parts: string[] = [];
      let start = 0, depth = 0, quote = '';
      for (let index = 0; index < selector.length; index++) {
        const char = selector[index];
        if (char === '\\') { index++; continue; }
        if (quote) { if (char === quote) quote = ''; continue; }
        if (char === '"' || char === "'") quote = char;
        else if (char === '(' || char === '[') depth++;
        else if (char === ')' || char === ']') depth--;
        else if (char === ',' && depth === 0) {
          parts.push(selector.slice(start, index));
          start = index + 1;
        }
      }
      parts.push(selector.slice(start));
      return parts;
    };
    const list = (rules: CSSRuleList, parent?: string) => {
      for (const rule of rules) {
        if (rule instanceof view.CSSImportRule) {
          if ((!rule.media.mediaText || view.matchMedia(rule.media.mediaText).matches)
            && (!rule.supportsText || view.CSS.supports('(' + rule.supportsText + ')')) && rule.styleSheet) scan(rule.styleSheet);
          continue;
        }
        if (rule instanceof view.CSSMediaRule && !view.matchMedia(rule.conditionText).matches) continue;
        if (rule instanceof view.CSSSupportsRule && !view.CSS.supports(rule.conditionText)) continue;
        if (rule instanceof view.CSSStyleRule) {
          const selector = parent === undefined ? rule.selectorText : rule.selectorText.includes('&')
            ? rule.selectorText.replaceAll('&', ':is(' + parent + ')') : ':is(' + parent + ') ' + rule.selectorText;
          if (rule.style.content === pseudo.content) {
            for (const branch of branches(selector)) {
              const match = /^(.*?)::scroll-button\(([-\w]+|\*)\)(?::(?:enabled|disabled))?$/i.exec(branch.trim());
              if (!match) continue;
              try { if (host.matches(match[1] || '*')) authored.add(match[2]!.toLowerCase()); } catch { /* CSSOM may expose an unsupported selector. */ }
            }
          }
          if (rule.cssRules.length > 0) list(rule.cssRules, selector);
        } else if ('cssRules' in rule) list((rule as CSSGroupingRule).cssRules, parent);
      }
    };
    const scan = (sheet: CSSStyleSheet) => {
      if (sheets.has(sheet) || sheet.disabled || sheet.media.mediaText && !view.matchMedia(sheet.media.mediaText).matches) return;
      sheets.add(sheet);
      try { list(sheet.cssRules); } catch { unreadable = true; }
    };
    for (const sheet of [...root.styleSheets, ...root.adoptedStyleSheets]) scan(sheet);
    if (unreadable || authored.size !== 1) return;
    const written = [...authored][0]!;
    const inlineHorizontal = style.writingMode === 'horizontal-tb';
    const inlineReverse = (style.direction === 'rtl') !== (style.writingMode === 'sideways-lr');
    const blockReverse = !inlineHorizontal && style.writingMode.endsWith('-rl');
    const inline = inlineHorizontal ? (inlineReverse ? ['right', 'left'] : ['left', 'right'])
      : (inlineReverse ? ['down', 'up'] : ['up', 'down']);
    const block = inlineHorizontal ? ['up', 'down'] : blockReverse ? ['right', 'left'] : ['left', 'right'];
    const logical = { 'inline-start': inline[0], 'inline-end': inline[1], 'block-start': block[0], 'block-end': block[1] };
    const physical = logical[written as keyof typeof logical] ?? written;
    if (!['left', 'right', 'up', 'down'].includes(physical)) return;
    const direction = physical as PageScrollButton['direction'];
    const horizontal = direction === 'left' || direction === 'right';
    if (!canOverflow(horizontal ? style.overflowX : style.overflowY)) return;
    const extent = horizontal ? host.clientWidth : host.clientHeight;
    const maximum = (horizontal ? host.scrollWidth : host.scrollHeight) - extent;
    if (extent <= 0 || maximum <= 0) return;
    const inInlineAxis = horizontal === inlineHorizontal;
    const reverseFlex = style.display.includes('flex') && style.flexDirection === (inInlineAxis ? 'row-reverse' : 'column-reverse');
    const reversed = (inInlineAxis ? inlineReverse : blockReverse) !== reverseFlex;
    const offset = horizontal ? host.scrollLeft : host.scrollTop;
    const forward = direction === 'right' || direction === 'down';
    const enabled = forward ? offset < (reversed ? 0 : maximum) - 0.5 : offset > (reversed ? -maximum : 0) + 0.5;

    const simpleBox = (value: CSSStyleDeclaration) => value.transform === 'none' && value.translate === 'none'
      && value.scale === 'none' && value.rotate === 'none' && value.perspective === 'none' && Number(value.zoom || 1) === 1;
    if (!simpleBox(pseudo) || pseudo.clipPath !== 'none' || !['auto', 'none', ''].includes(pseudo.getPropertyValue('position-anchor'))) return;
    const fixed = pseudo.position === 'fixed';
    let containing: HTMLElement | undefined;
    for (let ancestor = above(host); ancestor; ancestor = above(ancestor)) {
      const layout = view.getComputedStyle(ancestor);
      if (!simpleBox(layout) || layout.filter !== 'none' || layout.backdropFilter !== 'none'
        || layout.contain !== 'none' || layout.containerType !== 'normal' || layout.willChange !== 'auto'
        || layout.contentVisibility !== 'visible') return;
      if (!containing && !fixed && layout.position !== 'static' && ancestor instanceof view.HTMLElement) containing = ancestor;
    }
    const size = (raw: string) => /^-?(?:\d+|\d*\.\d+)px$/.test(raw) ? Number.parseFloat(raw) : NaN;
    const actualSize = (raw: string, insets: string[]) => size(raw)
      + (pseudo.boxSizing === 'border-box' ? 0 : insets.reduce((sum, value) => sum + size(value), 0));
    const width = actualSize(pseudo.width, [pseudo.paddingLeft, pseudo.paddingRight, pseudo.borderLeftWidth, pseudo.borderRightWidth]);
    const height = actualSize(pseudo.height, [pseudo.paddingTop, pseudo.paddingBottom, pseudo.borderTopWidth, pseudo.borderBottomWidth]);
    const base = containing?.getBoundingClientRect();
    const doc = host.ownerDocument;
    const baseX = containing && base ? base.left + containing.clientLeft - containing.scrollLeft : fixed ? 0 : -view.scrollX;
    const baseY = containing && base ? base.top + containing.clientTop - containing.scrollTop : fixed ? 0 : -view.scrollY;
    const origin = (start: string, end: string, startMargin: string, endMargin: string, available: number, length: number) =>
      end === 'auto' ? size(start) + size(startMargin)
        : start === 'auto' ? available - size(end) - size(endMargin) - length : NaN;
    const left = baseX + origin(pseudo.left, pseudo.right, pseudo.marginLeft, pseudo.marginRight,
      containing?.clientWidth ?? doc.documentElement.clientWidth, width);
    const top = baseY + origin(pseudo.top, pseudo.bottom, pseudo.marginTop, pseudo.marginBottom,
      containing?.clientHeight ?? doc.documentElement.clientHeight, height);
    if (!Number.isFinite(left) || !Number.isFinite(top) || !(width > 0 && height > 0)) return;
    const rect = new DOMRect(left, top, width, height);
    if (root.elementFromPoint(left + width / 2, top + height / 2) !== host) return;
    const padding = (value: string) => value.endsWith('%') ? (Number.parseFloat(value) || 0) * extent / 100 : size(value) || 0;
    const startPadding = horizontal ? style.scrollPaddingLeft : style.scrollPaddingTop;
    const endPadding = horizontal ? style.scrollPaddingRight : style.scrollPaddingBottom;
    const distance = Math.max(1, Math.floor((extent - padding(startPadding) - padding(endPadding)) * 0.875));
    return { host, direction, label, rect, enabled, horizontal, delta: forward ? distance : -distance };
  };
  let focused = document.activeElement;
  for (let depth = 0; focused && depth < 32; depth++) {
    const inner = shadowOf(focused)?.activeElement;
    if (!inner) break;
    focused = inner;
  }
  let focusInPopover = false;
  for (let at = focused; at; at = above(at)) {
    const mode = (at as HTMLElement).popover;
    if ((mode === 'auto' || mode === 'hint') && at.matches(':popover-open')) {
      focusInPopover = true;
      break;
    }
  }
  let focusedModal: Element | null = focused;
  while (focusedModal && !focusedModal.matches('dialog:modal')) focusedModal = above(focusedModal);
  // An element the page removed loses its ref, here and in the HTML to come. Slice T: a re-read the
  // server makes after an action keeps the latest of them, so a ref read before the action is still
  // found again where the page drew its element anew (slice M).
  const gone = [...refs.byRef].filter(([, element]) => !element.isConnected);
  for (const [ref, element] of gone.slice(0, Math.max(0, gone.length - keepGone))) {
    refs.byRef.delete(ref);
    refs.byElement.delete(element);
    refs.labelChoices?.delete(ref);
  }

  let root: Element | null;
  if (scope.ref !== undefined) {
    root = refs.byRef.get(scope.ref) ?? null;
    if (!root) return { stale: true };
  } else if (scope.selector !== undefined) {
    try {
      selectorMatches ??= [...document.querySelectorAll(scope.selector)];
      root = readyRoot ?? selectorMatches[0] ?? null;
    } catch {
      return { invalid: true };
    }
    if (!root) return { missing: true };
  } else {
    root = document.body ?? document.documentElement;
  }

  const SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'object', 'embed', 'link', 'meta', 'base', 'head']);
  const VOID = new Set(['area', 'br', 'col', 'embed', 'hr', 'img', 'input', 'source', 'track', 'wbr', 'link', 'meta', 'base']);
  const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
  const SVG_GROUPS = new Set(['svg', 'g', 'a', 'switch', 'text', 'foreignObject']);
  const SVG_TEXT_CHILDREN = new Set(['tspan', 'textPath', 'a']);
  let structureComplete = true;
  // `value`, `checked`, `selected` and `disabled` are written from the live element below.
  // Slice U — and `aria-modal`, so the server can say a dialog that blocks the page is open.
  const KEPT = ['id', 'name', 'type', 'role', 'href', 'alt', 'title', 'placeholder', 'for', 'aria-label',
    'data-testid', 'contenteditable', 'aria-expanded', 'aria-checked', 'aria-selected', 'aria-modal',
    'aria-controls', 'aria-owns', 'aria-labelledby', 'aria-activedescendant', 'aria-disabled', 'aria-current', 'aria-sort',
    'aria-invalid', 'aria-errormessage',
    'usemap', 'shape', 'coords'];
  const ACTIONABLE_ROLES = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem',
    'menuitemcheckbox', 'menuitemradio', 'option', 'textbox', 'searchbox', 'combobox', 'slider',
    'spinbutton', 'treeitem']);
  const ARIA_RANGE_ROLES = new Set(['slider', 'spinbutton', 'meter', 'progressbar', 'scrollbar', 'separator']);
  const PROTECTED = /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i;

  const cut = (text: string) => text.length > limits.max_value_chars
    ? `${text.slice(0, limits.max_value_chars)}…` : text;
  const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const attribute = (name: string, value: string) => ` ${name}="${escapeText(cut(value)).replace(/"/g, '&quot;')}"`;
  const resolveHref = (value: string, base?: string): URL | undefined => {
    try { return new URL(value, base); } catch { return undefined; }
  };

  const styleOf = (element: Element) => (element.ownerDocument.defaultView ?? window).getComputedStyle(element);
  const collapsedTables = new WeakMap<Element, boolean>();
  const hasCollapsedColumn = (table: Element): boolean => {
    const cached = collapsedTables.get(table);
    if (cached !== undefined) return cached;
    const collapsed = [...table.children].some(group => {
      if (group.localName !== 'colgroup') return false;
      const style = styleOf(group);
      if (style.display !== 'table-column-group') return false;
      const columns = [...group.children].filter(child => child.localName === 'col');
      if (!columns.length) return style.visibility === 'collapse';
      return columns.some(column => {
        const track = styleOf(column);
        return track.display === 'table-column' && track.visibility === 'collapse';
      });
    });
    collapsedTables.set(table, collapsed);
    return collapsed;
  };
  const collapsedCell = (element: Element): boolean => {
    if (element.localName !== 'td' && element.localName !== 'th') return false;
    const table = element.closest('table');
    return table !== null && hasCollapsedColumn(table) && element.getBoundingClientRect().width <= 0;
  };
  let scopeInCollapsedCell = false;
  for (let at: Element | null = root; at; at = above(at)) {
    if (at.matches(':modal, :popover-open, :fullscreen')) break;
    if (collapsedCell(at)) { scopeInCollapsedCell = true; break; }
  }
  type WhiteSpace = 'collapse' | 'preserve' | 'preserve-breaks' | 'preserve-spaces';
  const whiteSpaceOf = (style: CSSStyleDeclaration): WhiteSpace => {
    const collapse = style.whiteSpaceCollapse;
    if (collapse === 'preserve-breaks' || collapse === 'preserve-spaces') return collapse;
    if (collapse === 'preserve' || collapse === 'break-spaces') return 'preserve';
    if (!collapse && /^(?:pre|pre-wrap|break-spaces)$/.test(style.whiteSpace)) return 'preserve';
    return !collapse && style.whiteSpace === 'pre-line' ? 'preserve-breaks' : 'collapse';
  };
  // A contents wrapper has no box, but can still contain rendered text and elements.
  const showsContents = (style: CSSStyleDeclaration) =>
    style.display === 'contents' && style.visibility === 'visible' && style.contentVisibility !== 'hidden';
  const transparentBoxes = new WeakMap<Element, boolean>();
  const hasZeroPaintOpacity = (element: Element, style?: CSSStyleDeclaration): boolean => {
    const cached = transparentBoxes.get(element);
    if (cached !== undefined) return cached;
    const box = style ?? styleOf(element);
    const parent = above(element);
    // display:contents has no box. Top-layer boxes paint independently
    // of the opacity of their DOM ancestors.
    const hidden = box.display !== 'contents' && box.opacity === '0'
      || parent !== null && !element.matches(':modal, :popover-open, :fullscreen') && hasZeroPaintOpacity(parent);
    transparentBoxes.set(element, hidden);
    return hidden;
  };
  const shown = (element: Element) => !ariaExcluded(element)
    && (element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })
      || !hasZeroPaintOpacity(element)
        && (element.checkVisibility({ checkVisibilityCSS: true }) || showsContents(styleOf(element))));
  // The DOM focus stays on the widget. Its active item is separate from
  // selection and can be in an owned or controlled popup.
  const activeFor = (owner: Element | null): Element | null => {
    if (!owner) return null;
    const root = owner.getRootNode() as Document | ShadowRoot;
    const id = owner.getAttribute('aria-activedescendant');
    const active = owner.ariaActiveDescendantElement ?? (id ? root.getElementById(id) : null);
    if (!active || active === owner || !shown(owner) || inertOf(owner) || !shown(active) || inertOf(active)) return null;
    if (owner.contains(active) || owner.ariaOwnsElements?.includes(active)) return active;
    const role = (owner.getAttribute('role') ?? '').trim().split(/\s+/, 1)[0];
    return /^(?:combobox|textbox|searchbox)$/.test(role ?? '') && owner.ariaControlsElements?.some(popup =>
      popup.contains(active) || popup.ariaOwnsElements?.includes(active)) ? active : null;
  };
  const activeItem = activeFor(focused);

  type DisplayOrder = { direction: 'top-to-bottom' | 'left-to-right'; positions: Map<Element, number> };
  const displayOrders = new WeakMap<Element, DisplayOrder | null>();
  const displayOrderOf = (parent: Element): DisplayOrder | null => {
    if (parent.childElementCount < 2 || parent.childElementCount > 24) return null;
    const saved = displayOrders.get(parent);
    if (saved !== undefined) return saved;
    displayOrders.set(parent, null);
    if (!/^(?:inline-)?(?:flex|grid)$/.test(styleOf(parent).display) || shadowOf(parent)) return null;
    const boxes = Array.from(parent.children).filter(child => !ariaExcluded(child)
      && child.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }))
      .map(child => ({ child, rect: child.getBoundingClientRect() }));
    if (boxes.length < 2 || boxes.some(({ rect }) => rect.width <= 0 || rect.height <= 0)) return null;
    // Report a sequence only when the boxes form one clear track. A second
    // axis of separation, or overlapping items, need more layout evidence.
    const orderedBy = (start: 'top' | 'left', end: 'bottom' | 'right',
      crossStart: 'top' | 'left', crossEnd: 'bottom' | 'right') => {
      const sorted = [...boxes].sort((first, second) => first.rect[start] - second.rect[start]);
      const crossMin = Math.max(...boxes.map(({ rect }) => rect[crossStart]));
      const crossMax = Math.min(...boxes.map(({ rect }) => rect[crossEnd]));
      return crossMin < crossMax && sorted.every(({ rect }, i) => i === 0 || sorted[i - 1]!.rect[end] <= rect[start] + 0.5)
        ? sorted : undefined;
    };
    const vertical = orderedBy('top', 'bottom', 'left', 'right');
    const ordered = vertical ?? orderedBy('left', 'right', 'top', 'bottom');
    if (!ordered || ordered.every((box, i) => box === boxes[i])) return null;
    const layout: DisplayOrder = { direction: vertical ? 'top-to-bottom' : 'left-to-right',
      positions: new Map(ordered.map(({ child }, i) => [child, i + 1])) };
    displayOrders.set(parent, layout);
    return layout;
  };
  const listOrdinals = new WeakMap<Element, Map<Element, { value: number; style: string }>>();
  const ordinalListStyle = /^(?:decimal|lower-roman|upper-roman)$/;
  const listInteger = (element: Element, name: string): number | undefined => {
    const digits = /^[\t\n\f\r ]*([+-]?\d+)/.exec(element.getAttribute(name) ?? '')?.[1];
    return digits === undefined ? undefined : Number(digits);
  };
  const listOrdinal = (item: Element): { value: number; style: string } | undefined => {
    const list = item.parentElement;
    if (list?.localName !== 'ol') return undefined;
    const cached = listOrdinals.get(list);
    if (cached !== undefined) return cached.get(item);
    const ordinals = new Map<Element, { value: number; style: string }>();
    listOrdinals.set(list, ordinals);
    const view = list.ownerDocument.defaultView ?? window;
    const customCounter = (style: CSSStyleDeclaration) =>
      /\blist-item\b/.test([style.counterReset, style.counterSet, style.counterIncrement].join(' '));
    const listStyle = view.getComputedStyle(list);
    if (listStyle.display === 'contents' || customCounter(listStyle)) return undefined;
    const children = [...list.children];
    if (children.some(child => !['li', 'script', 'style', 'template'].includes(child.localName))) return undefined;
    // Use the live list, even for a scoped read. A visibility-hidden item still counts,
    // and a display-none item has no list-item box.
    const rendered = children.filter(child => child.localName === 'li').map(child => ({ child, style: view.getComputedStyle(child) }))
      .filter(({ style }) => /\blist-item\b/.test(style.display));
    const reversed = list.hasAttribute('reversed');
    let ordinal = listInteger(list, 'start') ?? (reversed ? rendered.length : 1);
    for (const { child, style } of rendered) {
      ordinal = listInteger(child, 'value') ?? ordinal;
      if (customCounter(style) || ordinal < -2_147_483_648 || ordinal > 2_147_483_647) {
        ordinals.clear();
        break;
      }
      const marker = style.listStyleType;
      if (style.listStyleImage === 'none'
        && view.getComputedStyle(child, '::marker').content === 'normal') {
        ordinals.set(child, { value: ordinal, style: marker });
      }
      ordinal += reversed ? -1 : 1;
    }
    return ordinals.get(item);
  };
  const romanOrdinal = (value: number) => {
    let digits = '';
    for (const [weight, symbol] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'],
      [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']] as const) {
      digits += symbol.repeat(Math.floor(value / weight));
      value %= weight;
    }
    return digits;
  };
  const formatCounter = (value: number, style: string): string => {
    if (style === 'decimal-leading-zero') {
      return String(value).padStart(2, '0');
    }
    if (style === 'lower-roman' || style === 'upper-roman') {
      if (value < 1 || value > 3999) return String(value);
      const roman = romanOrdinal(value);
      return style === 'lower-roman' ? roman.toLowerCase() : roman;
    }
    if (/^(?:lower|upper)-(?:alpha|latin)$/.test(style) && value > 0) {
      const base = style.startsWith('lower-') ? 97 : 65;
      let letters = '';
      for (let ordinal = value; ordinal > 0; ordinal = Math.floor((ordinal - 1) / 26)) {
        letters = String.fromCharCode(base + (ordinal - 1) % 26) + letters;
      }
      return letters;
    }
    return String(value);
  };
  /** What a person sees inside an element, in order: a component's shadow root in place of its
   *  own children, and in a slot the page's content it shows, else the slot's own. */
  const childrenOf = (element: Element, captureStructure = true): Node[] => {
    if (element.localName === 'slot') {
      const assigned = (element as HTMLSlotElement).assignedNodes({ flatten: true });
      return assigned.length > 0 ? assigned : [...element.childNodes];
    }
    const shadow = shadowOf(element);
    if (shadow && captureStructure) structureComplete = false;
    return [...(shadow ?? element).childNodes];
  };
  const readChildrenOf = (element: Element): Node[] => {
    const children = childrenOf(element);
    if (preserveStructure || element.localName !== 'table'
      || !/^(?:inline-)?table$/.test(styleOf(element).display)) return children;
    const tableBlock = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE
      && (node as Element).matches('thead, tbody, tfoot, tr');
    const blocks = children.filter(tableBlock);
    const displays = blocks.map(block => ({ block, display: styleOf(block).display }));
    const head = displays.find(({ display }) => display === 'table-header-group')?.block;
    const foot = displays.find(({ display }) => display === 'table-footer-group')?.block;
    const rank = (block: Element) => block === head ? -1 : block === foot ? 1 : 0;
    blocks.sort((a, b) => rank(a) - rank(b));
    let at = 0;
    return children.map(child => tableBlock(child) ? blocks[at++]! : child);
  };
  /** An observation binds each external iframe to its actual browsing context. */
  const frameSlots = new Map<string, FrameSlot>();
  let frameObservation: string | undefined;
  const isProtected = (element: Element) => {
    const type = element.localName === 'input' ? (element as HTMLInputElement).type : '';
    return type === 'password' || type === 'hidden' || PROTECTED.test(element.getAttribute('autocomplete') ?? '');
  };
  const visibleMaps = new WeakMap<Element, boolean>();
  const mappedArea = (element: Element): boolean => {
    const map = element.closest('map[name]');
    const name = map?.getAttribute('name');
    if (!map || !name) return false;
    const cached = visibleMaps.get(map);
    if (cached !== undefined) return cached;
    const root = map.getRootNode() as Document | ShadowRoot;
    const first = root.querySelector(`map[name="${CSS.escape(name)}"]`);
    const visible = first === map && [...root.querySelectorAll<HTMLImageElement>(`img[usemap="${CSS.escape('#' + name)}"]`)]
      .some(img => img.naturalWidth > 0 && shown(img) && !inertOf(img) && img.getClientRects().length > 0);
    visibleMaps.set(map, visible);
    return visible;
  };
  const defaultDisclosure = (element: Element): element is HTMLDetailsElement => element.localName === 'details'
    && element.namespaceURI === 'http://www.w3.org/1999/xhtml' && element.querySelector(':scope > summary') === null;
  const actionable = (element: Element) => {
    const tag = element.localName;
    if (element.getAttribute('draggable')?.toLowerCase() === 'true') return true;
    if (tag === 'a') return element.hasAttribute('href');
    if (tag === 'area') return element.hasAttribute('href') && mappedArea(element);
    if (['button', 'input', 'select', 'textarea', 'summary'].includes(tag)) return true;
    if (defaultDisclosure(element)) return true;
    if ((tag === 'audio' || tag === 'video') && element.hasAttribute('controls')) return true;
    // An editor's own paragraphs are part of it; only the editor takes a ref.
    if ((element as HTMLElement).isContentEditable) return !element.parentElement?.isContentEditable;
    if (ACTIONABLE_ROLES.has((element.getAttribute('role') ?? '').trim().split(/\s+/)[0]!)) return true;
    const tabindex = element.getAttribute('tabindex');
    return tabindex !== null && tabindex.trim() !== '' && Number(tabindex) >= 0;
  };
  const hiddenLabelChoice = (element: Element): HTMLInputElement | undefined => {
    if (element.localName !== 'label' || element.namespaceURI !== 'http://www.w3.org/1999/xhtml') return undefined;
    const control = (element as HTMLLabelElement).control as HTMLInputElement | null;
    return control?.localName === 'input' && (control.type === 'radio' || control.type === 'checkbox')
      && !control.matches(':disabled, [aria-disabled="true"]') && !inertOf(control)
      && !shown(control) ? control : undefined;
  };
  const hasVisibleFileLabel = (element: Element): boolean => {
    if (element.localName !== 'input' || element.namespaceURI !== 'http://www.w3.org/1999/xhtml') return false;
    const input = element as HTMLInputElement;
    return input.type === 'file' && !isProtected(input) && !inertOf(input)
      && !input.matches(':disabled, [aria-disabled="true"]')
      && [...(input.labels ?? [])].some(label => shown(label) && !inertOf(label)
        && !label.matches('[aria-disabled="true"]'));
  };
  /** D-347 follow-up 17 — what an element shows, as a step by its ref holds it to: its own words and
   *  attributes, and the row it sits in (a list item, a table row, an article) with the addresses that
   *  row's links lead to. `shows` and `in` are what a refusal quotes, never compared. */
  const ROW = 'li, tr, [role="row"], [role="listitem"], [role="option"], [role="article"], article';
  const said = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
  const NON_LABEL_CONTENT = new Set([...SKIPPED, 'input', 'textarea', 'select', 'option', 'iframe', 'frame']);
  const documentSelectionOf = (region: Element): { text: string; block: Element | null } | undefined => {
    if (preserveStructure || covers.size || region.namespaceURI !== 'http://www.w3.org/1999/xhtml') return;
    const doc = region.ownerDocument;
    const active = focused?.ownerDocument === doc ? focused : doc.activeElement;
    // Native fields own their selection, including protected values and literal whitespace.
    if (active?.matches('input, textarea, select')) return;
    const tree = region.getRootNode() as Document | (ShadowRoot & { getSelection?: () => Selection | null });
    const selection = tree.getSelection?.() ?? doc.getSelection?.();
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
    const range = selection.getRangeAt(0);
    if (range.collapsed || !region.contains(range.startContainer) || !region.contains(range.endContainer)) return;

    // Check the entire selected range before using its browser-rendered string.
    // The DOM range can include hidden or protected text between visible endpoints.
    const readable = (node: Node) => {
      const element = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
      if (!element || !shown(element) || inertOf(element)) return false;
      let inModal = focusedModal === null;
      for (let at: Element | null = element; at; at = above(at)) {
        if (at === focusedModal) inModal = true;
        if (at.hasAttribute('data-recued-owner-surface') || NON_LABEL_CONTENT.has(at.localName) || isProtected(at)) return false;
      }
      return inModal;
    };
    if (!readable(range.startContainer) || !readable(range.endContainer)) return;
    const walker = doc.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    if (range.startContainer.nodeType === Node.TEXT_NODE) walker.currentNode = range.startContainer;
    let node = walker.currentNode.nodeType === Node.TEXT_NODE ? walker.currentNode : walker.nextNode();
    let inspected = 0, chars = 0;
    for (; node; node = walker.nextNode()) {
      if (++inspected > 512) return;
      if (!range.intersectsNode(node)) {
        if (range.comparePoint(node, 0) > 0) break;
        continue;
      }
      const value = node.nodeValue ?? '';
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : value.length;
      chars += end - start;
      if (chars > limits.max_value_chars || value.slice(start, end).trim() && !readable(node)) return;
      if (node === range.endContainer) break;
    }
    if (chars === 0) return;
    const value = selection.toString();
    if (!value.trim() || value.length > limits.max_value_chars) return;
    const common = range.commonAncestorContainer;
    const owner = common.nodeType === Node.ELEMENT_NODE ? common as Element : common.parentElement;
    // One visible text block can be clicked to place the caret or dismiss the
    // selection. Ordinary unselected paragraphs do not add interaction refs.
    const block = owner?.closest('p, li, dt, dd, pre, blockquote, figcaption, h1, h2, h3, h4, h5, h6') ?? null;
    return { text: value, block: block && region.contains(block) && readable(block)
      && !block.closest('[contenteditable]:not([contenteditable="false"])') ? block : null };
  };
  const documentSelection = documentSelectionOf(root);
  // Resolve explicit name, description and error references in their own tree. Only
  // bounded text becomes evidence for the visible control.
  const referencedText = (element: Element, relation: 'aria-labelledby' | 'aria-describedby' | 'aria-errormessage'): string => {
    const references = element.getAttribute(relation);
    if (!references || references.length > 2_000) return '';
    const root = element.getRootNode() as Document | ShadowRoot;
    const ids = [...new Set(said(references).split(' '))];
    const max = 200;
    let name = '', count = 0;
    const append = (text: string) => {
      const room = max + 1 - name.length;
      if (room > 0) name += text.slice(0, room * 4).replace(/\s+/g, ' ').slice(0, room);
    };
    const readName = (node: Node, includeHidden: boolean): void => {
      if (count++ >= 256 || name.length > max) return;
      if (node.nodeType === Node.TEXT_NODE) { append(node.nodeValue ?? ''); return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const part = node as HTMLElement;
      if (NON_LABEL_CONTENT.has(part.localName) || part.isContentEditable || isProtected(part)
        || part.hasAttribute('data-recued-owner-surface') || !includeHidden && !shown(part)) return;
      const given = said(part.getAttribute('aria-label') ?? (part.localName === 'img' ? part.getAttribute('alt') : null));
      if (given) { append(given); return; }
      const block = !['inline', 'contents'].includes((part.ownerDocument.defaultView ?? window).getComputedStyle(part).display);
      if (block) append(' ');
      const children = part.localName === 'slot' ? (part as HTMLSlotElement).assignedNodes({ flatten: true }) : [];
      for (const child of children.length ? children : (shadowOf(part) ?? part).childNodes) {
        if (count >= 256 || name.length > max) break;
        readName(child, includeHidden);
      }
      if (block) append(' ');
    };
    for (const id of ids.slice(0, 16)) {
      if (count >= 256 || name.length > max) break;
      const source = root.getElementById?.(id);
      if (!source) continue;
      if (name) append(' ');
      readName(source, relation !== 'aria-errormessage' && !shown(source));
    }
    const normalized = said(name);
    return normalized && (normalized.length > max || count >= 256 || ids.length > 16)
      ? normalized.slice(0, max).trimEnd() + '…' : normalized;
  };
  const labelledByName = (element: Element): string => referencedText(element, 'aria-labelledby');
  const ICON_CONTROL = 'button, a[href], summary, [role="button"], [role="link"]';
  const svgLabelOf = (element: Element): string => {
    if (!element.matches(ICON_CONTROL)
      || ['aria-label', 'aria-labelledby', 'title'].some(name => said(element.getAttribute(name)))) return '';
    if (element.localName === 'a' && element.namespaceURI === SVG_NAMESPACE) {
      return said(element.querySelector(':scope > title')?.textContent);
    }
    const icons = element.querySelectorAll('svg');
    if (!icons.length || said((element as HTMLElement).innerText)) return '';
    const labels: string[] = [];
    for (const icon of icons) {
      if (icon.namespaceURI !== SVG_NAMESPACE || icon.closest(ICON_CONTROL) !== element || ariaExcluded(icon)
        || !icon.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) continue;
      const role = said(icon.getAttribute('role')).split(' ')[0];
      if (role === 'none' || role === 'presentation') continue;
      const title = icon.querySelector(':scope > title');
      const namedBy = said(icon.getAttribute('aria-labelledby'));
      // A direct title reference has the same source as the SVG's native name.
      if (namedBy && namedBy !== title?.id) continue;
      const label = (namedBy ? '' : said(icon.getAttribute('aria-label'))) || said(title?.textContent);
      if (label) labels.push(label);
    }
    return labels.join(' ');
  };
  const cssImageLabelOf = (element: Element): string => {
    if (!element.matches(ICON_CONTROL) || element.childElementCount || said(element.textContent)
      || ariaExcluded(element) || isProtected(element)
      || ['aria-label', 'aria-labelledby'].some(name => said(element.getAttribute(name)))
      || !element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) return '';
    const view = element.ownerDocument.defaultView ?? window;
    const labels: string[] = [];
    for (const pseudo of ['::before', '::after']) {
      const style = view.getComputedStyle(element, pseudo);
      if (style.display === 'none' || style.visibility !== 'visible'
        || style.opacity === '0' || style.contentVisibility === 'hidden') continue;
      const { content } = style;
      if (content === 'normal' || content === 'none' || content === '""') continue;
      // CSSOM quotes the URL and alternative separately. The image is
      // never fetched or included in the control name.
      const alternative = content.length <= 65_536 ? cssImageAlternative.exec(content)?.[1] : undefined;
      if (alternative === undefined) return '';
      labels.push(cssString(alternative));
    }
    const name = said(labels.join(' '));
    return name.length <= 200 ? name : name.slice(0, 200).trimEnd() + '…';
  };
  const printOf = (element: Element, iconLabel = svgLabelOf(element), referencedName = labelledByName(element),
    cssLabel = cssImageLabelOf(element)): Print => {
    const form = (element as HTMLInputElement).form ?? element.closest('form');
    const row = element.parentElement?.closest(ROW) ?? null;
    // A field's text is what it holds, which typing changes.
    const fallback = defaultDisclosure(element);
    const caption = buttonCaption(element) ?? '';
    const text = fallback || element.matches('input, textarea, select') ? '' : said(element.textContent).slice(0, 200);
    const label = fallback ? 'Details' : referencedName || said(element.getAttribute('aria-label')) || cssLabel || iconLabel || caption;
    const title = said(element.getAttribute('title'));
    const placeholder = said(element.getAttribute('placeholder'));
    const rowText = row === null ? '' : said(row.textContent).slice(0, 300);
    return {
      tag: element.localName, type: said(element.getAttribute('type')).toLowerCase(), name: element.getAttribute('name') ?? '',
      ...(element.localName === 'option' && element.closest('select') ? {
        choice: JSON.stringify([contextOf(element.closest('select')!), (element as HTMLOptionElement).label,
          (element as HTMLOptionElement).value]),
      } : {}),
      ...(fallback ? { defaultDisclosure: 'true' } : {}),
      accesskey: element.getAttribute('accesskey') ?? '',
      role: said(element.getAttribute('role')).toLowerCase(), label: label.toLowerCase(), labelledBy: referencedName.toLowerCase(),
      placeholder: placeholder.toLowerCase(),
      title: title.toLowerCase(), text: text.toLowerCase(),
      value: element.matches('input[type="submit" i], input[type="button" i], input[type="reset" i]')
        ? said((element as HTMLInputElement).value || caption).toLowerCase() : '',
      href: element.getAttribute('href') ?? '',
      form: form === null ? '' : `${form.id}|${form.getAttribute('action') ?? ''}|${said(form.getAttribute('method')).toLowerCase()}`,
      row: rowText.toLowerCase(),
      links: row === null ? '' : [...row.querySelectorAll('a[href]')].filter((link) => link !== element)
        .map((link) => link.getAttribute('href') ?? '').sort().join(' ').slice(0, 300),
      shows: (label || text || title || placeholder || element.localName).slice(0, 60),
      in: rowText.slice(0, 80),
    };
  };
  refs.seen ??= new WeakMap();
  refs.print = printOf;
  refs.svgLabel = svgLabelOf;
  refs.labelledByName = labelledByName;
  refs.cssImageLabel = cssImageLabelOf;
  const refOf = (element: Element) => {
    let ref = refs.byElement.get(element);
    if (ref === undefined) {
      ref = `e${refs.next++}`;
      refs.byElement.set(element, ref);
      refs.byRef.set(ref, element);
    }
    return ref;
  };
  // Separate node identities keep non-actionable forms out of the public eN
  // sequence, while detecting a replaced owner even with identical attributes.
  const contextOf = (element: Element): number => {
    refs.fieldContexts ??= new WeakMap();
    const old = refs.fieldContexts.get(element);
    if (old !== undefined) return old;
    const next = refs.nextFieldContext = (refs.nextFieldContext ?? 0) + 1;
    refs.fieldContexts.set(element, next);
    return next;
  };
  const activeVideoCaption = (video: HTMLVideoElement): string => {
    const Cue = (video.ownerDocument.defaultView as (Window & typeof globalThis) | null)?.VTTCue;
    if (!Cue || video.seeking) return '';
    const time = video.currentTime;
    let text = '';
    for (const track of video.textTracks) {
      if (track.mode !== 'showing' || (track.kind !== 'captions' && track.kind !== 'subtitles')) continue;
      const active = track.activeCues;
      if (!active) continue;
      for (const cue of active) {
        if (!(cue instanceof Cue) || cue.startTime > time || cue.endTime <= time) continue;
        const readable = cue.getCueAsHTML().textContent?.trim();
        if (readable) text += (text ? '\n' : '') + readable;
        if (text.length >= limits.max_value_chars) return text;
      }
    }
    return text;
  };
  const openTag = (element: Element, whiteSpace?: WhiteSpace, style?: CSSStyleDeclaration) => {
    const tag = element.localName;
    let text = `<${tag}`;
    if (tag === 'rt' && element.namespaceURI === 'http://www.w3.org/1999/xhtml' && element.closest('ruby')) {
      style ??= styleOf(element);
      const position = style.getPropertyValue('ruby-position');
      if (style.display === 'ruby-text' && style.writingMode === 'horizontal-tb' && (position === 'over' || position === 'under')) {
        text += attribute('data-recued-ruby-position', position === 'over' ? 'above' : 'below');
      }
    }
    if ((tag === 'input' || tag === 'textarea') && element.namespaceURI === 'http://www.w3.org/1999/xhtml'
      && element.matches(':focus') && !isProtected(element) && !inertOf(element)) {
      const field = element as HTMLInputElement | HTMLTextAreaElement;
      const { selectionStart: start, selectionEnd: end } = field;
      if (start !== null && end !== null && end > start && end - start <= limits.max_value_chars) {
        text += attribute('data-recued-selected-text', field.value.slice(start, end));
      }
    }
    if (world.recuedValidation && ['input', 'select', 'textarea'].includes(tag)) {
      world.recuedValidation.observe(element.getRootNode());
      const report = world.recuedValidation.reports.get(element);
      const field = element as ValidationField;
      if (report?.message && !report.event.defaultPrevented && report.url === element.ownerDocument.URL
        && field.matches(':focus') && !inertOf(field) && !isProtected(field)
        && field.willValidate && field.validationMessage.slice(0, 2_000) === report.message) {
        text += attribute('data-recued-validation-message', field.validationMessage);
      }
    }
    // The computed decoration in effect includes propagated strikes and the
    // browser's formatting boundaries, even for a scoped read of a child.
    if (tag !== 'textarea' && !VOID.has(tag)
      && [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim())) {
      style ??= styleOf(element);
      const decoration = style.getPropertyValue?.('-webkit-text-decorations-in-effect') || style.textDecorationLine;
      if (/\bline-through\b/.test(decoration)) text += ' data-recued-text-decoration="line-through"';
    }
    const rendered = renderedText(element, style);
    if (rendered !== undefined) text += attribute('data-recued-rendered-text', rendered);
    if ((tag === 'audio' || tag === 'video') && element.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      const media = element as HTMLMediaElement;
      if (media.controls) {
        text += ' controls';
        text += attribute('data-recued-media-current', `${media.currentTime}s`);
        if (Number.isFinite(media.duration)) text += attribute('data-recued-media-duration', `${media.duration}s`);
        text += attribute('data-recued-media-state', media.paused ? 'paused' : 'playing');
        text += attribute('data-recued-media-rate', String(media.playbackRate));
        text += attribute('data-recued-media-muted', String(media.muted));
      }
      if (tag === 'video') {
        const caption = activeVideoCaption(element as HTMLVideoElement);
        if (caption) text += attribute('data-recued-media-caption', caption);
      }
    }
    if (element === activeItem) text += ' data-recued-keyboard-item';
    if ((activeItem !== null || focusInPopover) && element === focused) text += ' data-recued-keyboard-owner';
    const layout = displayOrderOf(element);
    if (layout) text += attribute('data-recued-display-order', `${layout.direction}:${layout.positions.size}`);
    const layoutParent = element.parentElement;
    const position = layoutParent === null ? undefined : displayOrderOf(layoutParent)?.positions.get(element);
    // A bare "1" can be classified as a numeric hostname in a Chat HTML value.
    if (position !== undefined) text += attribute('data-recued-display-position', `position-${position}`);
    const role = (element.getAttribute('role') ?? '').trim().split(/\s+/)[0];
    if (tag === 'table' || ['table', 'grid', 'treegrid'].includes(role ?? '')) {
      const count = element.getAttribute('aria-colcount');
      if (count !== null && count.length <= limits.max_value_chars) text += attribute('aria-colcount', count);
      // A cleaned capture cannot align omitted cells or flattened shadow/slot
      // structure with the native table reader. Keep header texts in that case,
      // but do not advertise them as complete column keys. Bound the extra walk.
      const pending: Element[] = [element];
      let known = tag !== 'table' || !hasCollapsedColumn(element), visited = 0;
      while (known && pending.length) {
        const node = pending.pop()!;
        if (++visited > 1_000 || shadowOf(node) || node.localName === 'slot'
          || node.matches('th,td,[role="columnheader"],[role="rowheader"],[role="cell"],[role="gridcell"]') && !shown(node)) { known = false; break; }
        pending.push(...node.children);
      }
      text += ` data-recued-table-layout="${known ? '1' : '0'}"`;
    }
    const tableCell = ['th', 'td'].includes(tag) || ['columnheader', 'rowheader', 'cell', 'gridcell'].includes(role ?? '');
    if (tableCell || tag === 'tr' || role === 'row') {
      const column = element.getAttribute('aria-colindex');
      if (column !== null && column.length <= limits.max_value_chars) text += attribute('aria-colindex', column);
    }
    if (tableCell) {
      for (const name of ['colspan', 'rowspan', 'aria-colspan', 'aria-rowspan']) {
        const value = element.getAttribute(name);
        if (value !== null) text += attribute(name, value);
      }
    }
    if (tag === 'a' || tag === 'area') {
      const download = element.getAttribute('download');
      if (download !== null) {
        text += ' data-recued-download';
        if (download.length <= limits.max_value_chars) text += attribute('download', download);
      }
    }
    if (element.getAttribute('draggable')?.toLowerCase() === 'true') text += ' draggable="true"';
    // Only the Bridge writes this marker. A transformed branch does not
    // disqualify sibling-preserving fields in an unrelated native subtree.
    // Slots are flattened into their parent; mark that parent before walking.
    if (scopedStructure && (shadowOf(element) !== null
      || [...element.children].some(child => child.localName === 'slot')
      || tag === 'select' && element.querySelector('optgroup') !== null
      || tag === 'svg' && element.childElementCount > 0 || tag === 'iframe' || tag === 'frame' || tag === 'object')) {
      text += ' data-recued-structure-incomplete';
      structureComplete = false;
    }
    const choice = hiddenLabelChoice(element);
    const checkbox = choice ?? (tag === 'input' ? element as HTMLInputElement : undefined);
    const mixed = checkbox?.type === 'checkbox' && checkbox.indeterminate;
    // During a text selection, name visible landmarks that the user can
    // indicate as destinations. The ref identifies the region and the drag
    // action still checks whether that live region accepts the drop.
    const namedRegion = documentSelection?.block != null
      && (tag === 'section' || element.getAttribute('role')?.trim().split(/\s+/)[0] === 'region')
      && Boolean(said(element.getAttribute('aria-label')) || labelledByName(element));
    const canAct = choice !== undefined || actionable(element) || element === documentSelection?.block || namedRegion;
    const inert = canAct && inertOf(element);
    if (inert) text += ' data-recued-inert';
    else if (canAct) {
      const ref = refOf(element);
      text += ` ref="${ref}"`;
      if (choice) {
        (refs.labelChoices ??= new Map()).set(ref, { control: choice, type: choice.type });
        text += attribute('data-recued-label-choice', choice.type);
        if (choice.checked) text += ' checked';
      }
      const iconLabel = svgLabelOf(element);
      const referencedName = labelledByName(element);
      const cssLabel = cssImageLabelOf(element);
      if (iconLabel) text += attribute('data-recued-svg-label', iconLabel);
      if (referencedName) text += attribute('data-recued-labelledby-name', referencedName);
      if (cssLabel) text += attribute('data-recued-accessible-name', cssLabel);
      const help = referencedText(element, 'aria-describedby') || said(element.getAttribute('aria-description')).slice(0, 200);
      if (help) text += attribute('data-recued-description', help);
      const invalid = element.getAttribute('aria-invalid')?.trim().toLowerCase();
      const error = invalid && invalid !== 'false' && !isProtected(element)
        ? referencedText(element, 'aria-errormessage') : '';
      if (error) text += attribute('data-recued-field-error', error);
      refs.seen!.set(element, printOf(element, iconLabel, referencedName, cssLabel));
    }
    if (defaultDisclosure(element)) {
      text += attribute('data-recued-summary-expanded', String(element.open));
    } else if (tag === 'summary') {
      const details = element.parentElement;
      if (details?.localName === 'details' && details.querySelector(':scope > summary') === element) {
        text += attribute('data-recued-summary-expanded', String((details as HTMLDetailsElement).open));
      }
    }
    for (const name of KEPT) {
      if (mixed && name === 'aria-checked') continue;
      const value = element.getAttribute(name);
      if (value !== null) text += attribute(name, value);
    }
    // A document selector must reach this element rather than an earlier node
    // with the same id. Shadow-tree ids are absent from the document's lookup.
    if (element.ownerDocument === document && element.id && document.getElementById(element.id) !== element) {
      text += ' data-recued-id-unaddressable';
    }
    if (canAct && !inert && element === focused && tag !== 'body' && tag !== 'html') text += ' data-recued-focused';
    if (canAct && !inert && element !== element.ownerDocument.scrollingElement && tag !== 'body'
      && (element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth)) {
      style ??= styleOf(element);
      const userOverflow = /^(?:auto|scroll|overlay)$/;
      const vertical = element.clientHeight > 0 && element.scrollHeight > element.clientHeight
        && userOverflow.test(style.overflowY);
      const horizontal = element.clientWidth > 0 && element.scrollWidth > element.clientWidth
        && userOverflow.test(style.overflowX);
      if (vertical || horizontal) {
        text += attribute('data-recued-scroll-area', vertical && horizontal ? 'both' : vertical ? 'vertical' : 'horizontal');
      }
    }
    const shortcuts = element.getAttribute('aria-keyshortcuts');
    if (shortcuts !== null && shortcuts.length <= limits.max_value_chars) text += attribute('aria-keyshortcuts', shortcuts);
    if (tag === 'button' || tag === 'input') {
      const submitter = element as HTMLButtonElement | HTMLInputElement;
      const form = submitter.form;
      const action = element.getAttribute('formaction');
      const method = element.getAttribute('formmethod');
      if (form && (submitter.type === 'submit' || tag === 'input' && submitter.type === 'image')
        && (action !== null || method !== null)) {
        for (const [name, value] of [['form', element.getAttribute('form')], ['formaction', action], ['formmethod', method]] as const) {
          if (value !== null && value.length <= limits.max_value_chars) text += attribute(name, value);
        }
        const methodName = (method ?? form.getAttribute('method') ?? '').toLowerCase();
        const address = action === null ? form.getAttribute('action') || form.ownerDocument.URL : submitter.formAction;
        const url = resolveHref(address, form.baseURI);
        if (methodName !== 'dialog' && url && (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password) {
          const origin = resolveHref(element.ownerDocument.URL)?.origin;
          const destination = url.origin === origin ? url.pathname + url.search : url.href;
          const route = `${methodName === 'post' ? 'POST' : 'GET'} ${destination}`;
          if (route.length <= limits.max_value_chars) text += attribute('data-recued-submit-route', route);
        }
      }
    }
    if (role === 'button' || !role && (tag === 'button' || tag === 'input'
      && /^(?:button|submit|reset|image)$/.test((element as HTMLInputElement).type))) {
      const pressed = element.getAttribute('aria-pressed')?.trim().toLowerCase();
      if (pressed === 'true' || pressed === 'false' || pressed === 'mixed') text += attribute('aria-pressed', pressed);
    }
    const nativeMeasure = tag === 'meter' || tag === 'progress';
    const nativeRange = tag === 'input' && ['range', 'number'].includes((element as HTMLInputElement).type);
    if ((nativeMeasure || nativeRange || ARIA_RANGE_ROLES.has(role ?? '')) && !isProtected(element)) {
      for (const name of ['aria-valuenow', 'aria-valuemin', 'aria-valuemax', 'aria-valuetext']) {
        const value = element.getAttribute(name);
        if (value !== null) text += attribute(name, value);
      }
      if (!canAct && !nativeMeasure) {
        const referencedName = labelledByName(element);
        if (referencedName) text += attribute('data-recued-labelledby-name', referencedName);
      }
    }
    if (tag === 'time' && element.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      const datetime = (element as HTMLTimeElement).dateTime;
      // Preserve the authored value and offset. A clipped value could look like a different time.
      if (datetime && datetime.length <= limits.max_value_chars) text += attribute('datetime', datetime);
    }
    if (tag === 'data' && element.namespaceURI === 'http://www.w3.org/1999/xhtml' && !isProtected(element)) {
      const value = element.getAttribute('value');
      if (value !== null && value.length <= limits.max_value_chars) text += attribute('value', value);
    }
    if (tag === 'ol') {
      const start = element.getAttribute('start');
      if (start !== null) text += attribute('start', start);
      if (element.hasAttribute('reversed')) text += ' reversed';
    } else if (tag === 'li') {
      const value = element.getAttribute('value');
      if (value !== null) text += attribute('value', value);
      const ordinal = listOrdinal(element);
      if (ordinal !== undefined && ordinalListStyle.test(ordinal.style)) {
        // The predefined Roman styles fall back to decimal outside this range.
        if (ordinal.style === 'decimal' || ordinal.value < 1 || ordinal.value > 3999) {
          text += attribute('data-recued-list-ordinal', String(ordinal.value));
        } else {
          text += attribute('data-recued-list-marker', formatCounter(ordinal.value, ordinal.style));
        }
      }
    }
    if (mixed) text += ' aria-checked="mixed"';
    // Keep literal hrefs for CSS. Record the browser destination only where the document or frame
    // base changes it. An empty marker means the modeled link has no usable web destination.
    const svgAnchor = tag === 'a' && element.namespaceURI === SVG_NAMESPACE;
    if ((tag === 'a' || tag === 'area') && (element.baseURI !== location.href || svgAnchor)) {
      const written = element.getAttribute('href');
      if (written !== null) {
        const nativeHref = svgAnchor ? (element as SVGAElement).href.animVal : (element as HTMLAnchorElement).href;
        const resolved = resolveHref(typeof nativeHref === 'string' ? nativeHref : written, element.baseURI);
        if (resolved?.href !== resolveHref(written, location.href)?.href) {
          text += attribute('data-recued-resolved-href', resolved && /^https?:$/.test(resolved.protocol)
            && !resolved.username && !resolved.password ? resolved.href : '');
        }
      }
    }
    if (tag === 'img' && element.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      const image = element as HTMLImageElement;
      const source = image.complete && image.naturalWidth > 0 ? resolveHref(image.currentSrc) : undefined;
      if (source && /^https?:$/.test(source.protocol) && !source.username && !source.password) {
        const path = source.origin === location.origin && !source.pathname.startsWith('//')
          ? source.pathname + source.search + source.hash : source.href;
        // Keep the selected, loaded URL whole, including any query from srcset or picture.
        if (path.length <= limits.max_value_chars) text += attribute('data-recued-current-src', path);
      }
    }
    const names = [...element.classList].filter(name => name.length >= 3 && !/[\d:[]/.test(name)).slice(0, 3);
    if (names.length > 0) text += attribute('class', names.join(' '));
    if (element.matches(':disabled')) text += ' disabled';
    if (tag === 'select') {
      const list = element as HTMLSelectElement;
      if (list.multiple) text += ' multiple';
      if (list.size > 0) text += attribute('size', String(list.size));
    }
    if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      const field = element as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      if (field.required) text += ' required';
      if ('readOnly' in field && field.readOnly) text += ' readonly';
      const textInput = tag === 'input' && /^(?:text|search|tel|url|email|password)$/.test(field.type);
      if ('minLength' in field && (tag === 'textarea' || textInput)) {
        if (field.minLength >= 0) text += attribute('minlength', String(field.minLength));
        if (field.maxLength >= 0) text += attribute('maxlength', String(field.maxLength));
      }
      if (textInput) {
        const pattern = field.getAttribute('pattern');
        if (pattern !== null && pattern.length <= limits.max_value_chars) text += attribute('pattern', pattern);
      }
      if (field.willValidate) {
        // The browser accounts for disabled fieldsets, read-only fields, and radio groups.
        if (!isProtected(element) && field.validity.valueMissing) {
          text += ' data-recued-required-state="missing"';
        } else if (field.matches(':required')) {
          text += ' data-recued-required-state="required"';
        }
      }
    }
    // Slice U — a dialog shown as a modal one: nothing behind it can be used until it closes.
    if (tag === 'dialog' && element.matches(':modal')) {
      text += ' modal';
      if (element === focusedModal) text += ' data-recued-focused-modal';
    }
    // 2026-11-22 — what covers the page though the page marks it hidden (`covers`): only the Bridge writes it.
    if (covers.has(element)) text += ' data-recued-cover';
    if ((tag === 'meter' || tag === 'progress') && element.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      if (tag === 'meter') {
        const meter = element as HTMLMeterElement;
        for (const key of ['value', 'min', 'max'] as const) text += attribute(key, String(meter[key]));
      } else {
        const progress = element as HTMLProgressElement;
        // Preserve the distinction between indeterminate progress and determinate zero.
        if (progress.position !== -1) text += attribute('value', String(progress.value));
        text += attribute('max', String(progress.max));
      }
      if (!canAct) {
        const referencedName = labelledByName(element);
        if (referencedName) text += attribute('data-recued-labelledby-name', referencedName);
      }
    } else if (tag === 'input') {
      const field = element as HTMLInputElement;
      const caption = buttonCaption(field);
      if (caption !== undefined) text += attribute('data-recued-button-caption', caption);
      if (field.type === 'file') {
        if (field.multiple) text += ' multiple';
        const accept = field.getAttribute('accept');
        if (accept !== null && accept.length <= limits.max_value_chars) text += attribute('accept', accept);
        const files = field.files;
        if (files != null && !isProtected(element)) {
          const captions = limits.native_file_picker_captions;
          if (captions) {
            text += attribute('data-recued-file-button', field.multiple ? captions.multiple : captions.single);
            if (files.length === 0) text += attribute('data-recued-file-empty', captions.empty);
          }
          const names: string[] = [];
          let chars = 2;
          for (const file of files) {
            if (file.name.length + 2 > limits.max_value_chars - chars) break;
            const name = JSON.stringify(file.name);
            chars += name.length + (names.length ? 1 : 0);
            if (chars > limits.max_value_chars) break;
            names.push(name);
          }
          text += attribute('data-recued-file-count', String(files.length));
          if (limits.max_value_chars >= 2) text += attribute('data-recued-file-names', `[${names.join(',')}]`);
        }
      } else if (field.type === 'checkbox' || field.type === 'radio') {
        if (field.checked) text += ' checked';
        // D-402 slice G — what the box sends, as the page wrote it, which tells boxes of one name apart
        // (`checkboxes[]`, `cb1` to `cb3`) for a selector that finds one alone. Never `.value`, which
        // reads "on" for a box the page gave no value.
        const sent = element.getAttribute('value');
        if (sent !== null && sent.length <= 200) text += attribute('value', sent);
      } else if (!isProtected(element) && field.value !== '') {
        text += attribute('value', field.value);
      }
      if (field.type === 'range') {
        // Parse the constraints through Chrome's numeric input grammar.
        const number = element.ownerDocument.createElement('input');
        number.type = 'number';
        const readNumber = (raw: string, fallback: number) => {
          number.value = raw;
          return Number.isFinite(number.valueAsNumber) ? number.valueAsNumber : fallback;
        };
        const min = readNumber(field.min, 0);
        const max = Math.max(min, readNumber(field.max, 100));
        const step = readNumber(field.step, 1);
        text += attribute('min', String(min)) + attribute('max', String(max))
          + attribute('step', field.step.toLowerCase() === 'any' ? 'any' : String(step > 0 ? step : 1));
      } else if (['number', 'date', 'datetime-local', 'time', 'month', 'week'].includes(field.type)) {
        const parser = element.ownerDocument.createElement('input');
        parser.type = field.type;
        for (const key of ['min', 'max'] as const) {
          parser.value = field[key];
          if (Number.isFinite(parser.valueAsNumber)) text += attribute(key, parser.value);
        }
        parser.type = 'number';
        parser.value = field.step;
        const step = parser.valueAsNumber;
        if (field.step.toLowerCase() === 'any') text += attribute('step', 'any');
        else if (Number.isFinite(step) && step > 0) text += attribute('step', String(step));
      }
      const list = field.list;
      if (list && !isProtected(element) && !element.matches(':disabled, [readonly]') && !ariaExcluded(list)) {
        // The list itself draws no page box. Its choices are offered by this input.
        const suggestions: string[] = [];
        let chars = 2;
        let inspected = 0;
        let incomplete = false;
        for (const option of list.options) {
          if (++inspected > limits.max_value_chars) { incomplete = true; break; }
          const value = option.value;
          if (value === '' || option.matches(':disabled, [hidden]') || ariaExcluded(option)) continue;
          const style = (option.ownerDocument.defaultView ?? window).getComputedStyle(option);
          if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') continue;
          const label = option.label;
          if (value.length + label.length > limits.max_value_chars) { incomplete = true; continue; }
          const pair = JSON.stringify([label, value]);
          const length = pair.length + (suggestions.length ? 1 : 0);
          if (chars + length > limits.max_value_chars) { incomplete = true; break; }
          suggestions.push(pair);
          chars += length;
        }
        if (suggestions.length || incomplete) {
          text += attribute('list', list.id) + attribute('data-recued-suggestions', `[${suggestions.join(',')}]`);
          if (incomplete) text += ' data-recued-suggestions-incomplete';
        }
      }
    }
    // A loading form can remain usable while unrelated ads/text change.
    // Keep its ownership/context separately, with no entered values. The
    // server still compares the field itself and the document/URL twice.
    if (actionable(element) && (['input', 'select', 'textarea'].includes(tag) || (element as HTMLElement).isContentEditable)) {
      const form = (element as HTMLInputElement).form ?? element.closest('form');
      const ancestors: unknown[] = [];
      for (let at = element.parentElement; at; at = at.parentElement) {
        if (at.matches('form, fieldset, dialog, [role="dialog"], [aria-modal="true"]')) {
          ancestors.push([contextOf(at), at.localName, at.id, at.getAttribute('role'), at.getAttribute('aria-modal'),
            at.hasAttribute('disabled'), at.getAttribute('aria-disabled')]);
        }
      }
      const context = JSON.stringify([form ? [contextOf(form), form.id, form.action, form.method, form.enctype, form.target] : null,
        element.getAttribute('form'), element.hasAttribute('readonly'), ancestors]);
      // Never turn a cut context into positive stability evidence. A Bridge
      // without this marker keeps the previous whole-page comparison.
      if (context.length <= limits.max_value_chars) text += attribute('data-recued-field-context', context);
    }
    if (whiteSpace !== undefined) text += attribute('data-recued-white-space', whiteSpace);
    if (element === root && documentSelection !== undefined) text += attribute('data-recued-selected-text', documentSelection.text);
    return `${text}>`;
  };

  /** A child whose DOM is readable in the current document world. */
  const inlineDocument = (inner: Document, tag: string, open: string) => {
    if (inner.documentElement?.hasAttribute('data-recued-owner-surface')) {
      // Keep its sibling slot without any owner-client content or identity.
      if (preserveStructure) {
        const placeholder = `<${tag} data-recued-structural-only data-recued-structure-incomplete></${tag}>`;
        if (fits(placeholder)) write(placeholder); else truncated = true;
      }
      return;
    }
    const close = `</${tag}>`;
    if (!fits(`${open}>${close}`)) { truncated = true; return; }
    const mark = out.length;
    write(`${open}>`);
    owed += close.length;
    const body = inner.body ?? inner.documentElement;
    if (body) walk(body);
    owed -= close.length;
    if (truncated && out.length === mark + 1) {
      out.length = mark;
      length -= open.length + 1;
      return;
    }
    write(close);
  };

  const objectDocument = (owner: HTMLObjectElement): Document | undefined => {
    try {
      const inner = owner.contentDocument;
      const view = inner?.defaultView;
      if (inner?.contentType === 'text/html' && view?.frameElement === owner
        && view.origin === window.origin && /^https?:/.test(inner.URL)) return inner;
    } catch { /* Only the live same-origin document is readable. */ }
    return undefined;
  };

  const out: string[] = [];
  const imageFallbacks: Array<{ index: number; original: string; marked: string;
    failed: Promise<boolean>; stillCurrent: () => boolean }> = [];
  let length = 0;
  // Closing tags still to write, so that a cut page stays well-formed.
  let owed = 0;
  let truncated = false;
  const fits = (text: string) => length + text.length + owed <= limits.max_chars;
  const write = (text: string) => {
    out.push(text);
    length += text.length;
  };
  const writeText = (raw: string, keepWhitespace = false, whiteSpace: WhiteSpace = 'collapse') => {
    if (raw === '' || whiteSpace === 'collapse' && !keepWhitespace && raw.trim() === '') return;
    const lines = whiteSpace === 'collapse' ? raw : raw.replace(/\r\n?/g, '\n');
    const value = whiteSpace === 'preserve' ? lines : whiteSpace === 'preserve-spaces' ? lines.replace(/[\n\t]/g, ' ')
      : whiteSpace === 'preserve-breaks' ? lines.replace(/[ \t]*\n[ \t]*/g, '\n').replace(/[ \t]+/g, ' ')
        : lines.replace(/\s+/g, ' ');
    const text = escapeText(cut(value));
    if (fits(text)) write(text);
    else truncated = true;
  };

  type GeneratedPseudo = '::before' | '::after' | '::marker';
  type GeneratedCounter = { counter: string; style: string; separator?: string };
  type GeneratedPart = { text: string } | { quote: string } | GeneratedCounter;
  // Chrome serializes this reader without its module scope.
  const cssString = (value: string) => value.replace(/\\(?:([\da-f]{1,6}) ?|(.))/gi,
    (_, hex: string | undefined, escaped: string) => hex === undefined ? escaped : String.fromCodePoint(parseInt(hex, 16)));
  const counterName = String.raw`(?:[\w\u0080-\uffff-]|\\(?:[\da-fA-F]{1,6} ?|.))+`;
  const quotedCss = String.raw`"((?:[^"\\]|\\.)*)"`;
  const cssImageAlternative = /^url\("(?:[^"\\]|\\.)*"\)\s*\/\s*"((?:[^"\\]|\\.)*)"$/;
  const namedCounterStyle = new RegExp(`^${counterName}$`);
  const counterSymbols = new RegExp(String.raw` *(?:${quotedCss}|(${counterName}))(?= |$)`, 'gy');
  const textSymbols = (value: string): string[] | undefined => {
    if (value.length > 4096) return undefined;
    const symbols: string[] = [];
    let end = 0;
    for (const match of value.matchAll(counterSymbols)) {
      symbols.push(cssString((match[1] ?? match[2])!));
      end = match.index + match[0].length;
    }
    return end === value.length ? symbols : undefined;
  };
  const counterRules = new WeakMap<Document, Map<string, CSSCounterStyleRule | null> | null>();
  const counterStyleRules = (element: Element): Map<string, CSSCounterStyleRule | null> | null => {
    const doc = element.ownerDocument;
    if (element.getRootNode() !== doc) return null;
    const cached = counterRules.get(doc);
    if (cached !== undefined) return cached;
    const view = doc.defaultView;
    if (!view) return null;
    const rules = new Map<string, CSSCounterStyleRule | null>();
    let count = 0;
    const matching = (media: MediaList) => !media.mediaText || view.matchMedia(media.mediaText).matches;
    const scanSheet = (sheet: CSSStyleSheet, depth: number) => {
      if (!sheet.disabled && matching(sheet.media)) scan(sheet.cssRules, depth);
    };
    const scan = (items: CSSRuleList, depth: number) => {
      if (depth > 8) throw new RangeError('Nested counter styles');
      for (const rule of items) {
        if (++count > 4096) throw new RangeError('Counter style scan limit');
        if (rule.type === CSSRule.COUNTER_STYLE_RULE) {
          const style = rule as CSSCounterStyleRule;
          const name = cssString(style.name);
          // A repeated definition can depend on layer ordering.
          rules.set(name, rules.has(name) ? null : style);
        } else if (rule.type === CSSRule.IMPORT_RULE) {
          const imported = rule as CSSImportRule;
          if (!matching(imported.media) || imported.supportsText && !CSS.supports(`(${imported.supportsText})`)) continue;
          if (!imported.styleSheet) throw new Error('Counter styles still loading');
          scanSheet(imported.styleSheet, depth + 1);
        } else if (rule.type === CSSRule.MEDIA_RULE) {
          const media = rule as CSSMediaRule;
          if (matching(media.media)) scan(media.cssRules, depth + 1);
        } else if (rule.type === CSSRule.SUPPORTS_RULE) {
          const supporting = rule as CSSSupportsRule;
          if (CSS.supports(supporting.conditionText)) scan(supporting.cssRules, depth + 1);
        } else if (typeof CSSLayerBlockRule === 'function' && rule instanceof CSSLayerBlockRule) {
          scan(rule.cssRules, depth + 1);
        }
      }
    };
    try {
      for (const sheet of [...doc.styleSheets, ...doc.adoptedStyleSheets]) scanSheet(sheet, 0);
      counterRules.set(doc, rules);
      return rules;
    } catch {
      // An unreadable stylesheet can redefine a named style in this scope.
      counterRules.set(doc, null);
      return null;
    }
  };
  const namedCounterRepresentation = (rules: Map<string, CSSCounterStyleRule | null>,
    name: string, value: number): string | undefined => {
    const seen = new Set<string>();
    for (let key = name;;) {
      if (key === 'decimal' || seen.has(key)) return String(value);
      const rule = rules.get(key);
      if (!rule || rule.pad) return undefined;
      const fixed = /^fixed(?: (-?\d+))?$/.exec(rule.system);
      if (!fixed && rule.system !== 'cyclic') return undefined;
      const symbols = textSymbols(rule.symbols);
      if (!symbols?.length) return undefined;
      const inRange = !rule.range || rule.range === 'auto' || rule.range.split(',').some(interval => {
        const [low, high] = interval.trim().split(' ');
        return (low === 'infinite' || value >= Number(low)) && (high === 'infinite' || value <= Number(high));
      });
      const index = fixed ? value - Number(fixed[1] ?? 1) : ((value - 1) % symbols.length + symbols.length) % symbols.length;
      if (inRange && symbols[index] !== undefined) return symbols[index];
      seen.add(key);
      key = cssString(rule.fallback || 'decimal');
    }
  };
  const namedListMarker = (element: Element, name: string, value: number): string => {
    const rules = counterStyleRules(element);
    const style = rules?.get(name);
    if (!rules || !style) return '';
    const prefix = style.prefix ? textSymbols(style.prefix)?.[0] : '';
    const suffix = style.suffix ? textSymbols(style.suffix)?.[0] : '. ';
    const symbol = namedCounterRepresentation(rules, name, value);
    if (prefix === undefined || suffix === undefined || symbol === undefined) return '';
    const text = prefix + symbol + suffix;
    return text.length <= limits.max_value_chars ? text : '';
  };
  const predefinedCounterStyle = /^(?:decimal(?:-leading-zero)?|(?:lower|upper)-(?:alpha|latin|roman))$/;
  const generatedToken = new RegExp(String.raw` *${quotedCss}| *(\b(?:no-)?(?:open|close)-quote)(?= |$)`
    + String.raw`| *counter\((${counterName})(?:, *(${counterName}))?\)(?= |$)`
    + String.raw`| *counters\((${counterName}), *${quotedCss}(?:, *(${counterName}))?\)(?= |$)`, 'gy');
  const generatedParts = (content: string): GeneratedPart[] | undefined => {
    const parts: GeneratedPart[] = [];
    let end = 0;
    for (const match of content.matchAll(generatedToken)) {
      const [, text, quote, name, style, nestedName, separator, nestedStyle] = match;
      if (text !== undefined) parts.push({ text: cssString(text) });
      else if (quote !== undefined) parts.push({ quote });
      else {
        const counter = cssString((name ?? nestedName)!);
        parts.push({ counter, style: cssString(style ?? nestedStyle ?? 'decimal'),
          ...(separator === undefined ? {} : { separator: cssString(separator) }) });
      }
      end = match.index + match[0].length;
    }
    // The accessibility alternative after "/" does not appear on screen.
    return end === content.length || content.startsWith(' / ', end) ? parts : undefined;
  };
  type CounterScope = Map<string, Counter | undefined>;
  type Counter = { value: number | null; outer?: Counter };
  type CounterContext = { counters: Map<string, Counter>; outer?: CounterContext };
  type CounterSnapshot = Map<string, Array<number | null>>;
  type CounterReadings = WeakMap<Element, Partial<Record<GeneratedPseudo, CounterSnapshot>>>;
  const counterScans = new WeakMap<Document, CounterReadings>();
  const counterDirective = new RegExp(
    ` *(?:reversed\\((${counterName})\\)|(${counterName}))(?: (-?\\d+))?`, 'gy');
  const restoreCounters = (changes: CounterScope, { counters }: CounterContext) => {
    for (const [name, previous] of changes) {
      if (previous) counters.set(name, previous);
      else counters.delete(name);
    }
  };
  const applyCounters = (style: CSSStyleDeclaration, context: CounterContext, siblings: CounterScope,
    element?: Element): CounterScope => {
    const nested: CounterScope = new Map();
    const { counters } = context;
    if (style.display === 'contents') return nested;
    const apply = (name: string, kind: 'reset' | 'increment' | 'set', value: number | null) => {
      let counter = counters.get(name);
      if (kind === 'reset' || counter === undefined) {
        // An ancestor's counter resumes at the next sibling. A new counter
        // without an ancestor of the same name remains in this sibling group.
        const replaces = siblings.has(name) || nested.has(name);
        if (!replaces) (counter ? nested : siblings).set(name, counter);
        const outer = replaces ? counter?.outer : counter;
        counter = { value: 0, ...(outer ? { outer } : {}) };
        counters.set(name, counter);
      }
      if (kind !== 'increment') counter.value = value;
      else if (value !== null && counter.value !== null) {
        counter.value = Math.max(-2147483648, Math.min(2147483647, counter.value + value));
      }
    };
    let explicitListCounter = false;
    for (const [kind, directives] of [
      ['reset', style.counterReset], ['increment', style.counterIncrement], ['set', style.counterSet],
    ] as const) {
      if (!directives || directives === 'none') continue;
      for (const [, reversed, plain, amount] of directives.matchAll(counterDirective)) {
        const name = cssString((reversed ?? plain)!);
        if (name === 'list-item') explicitListCounter = true;
        const explicitReversedStart = name === 'list-item' && amount !== undefined && element?.matches('ol[reversed]');
        const value = reversed !== undefined && !explicitReversedStart ? null
          : amount !== undefined ? Number(amount) : kind === 'increment' ? 1 : 0;
        apply(name, kind, value);
      }
    }
    if (explicitListCounter || element?.namespaceURI !== 'http://www.w3.org/1999/xhtml') return nested;
    const tag = element.localName;
    if (tag === 'ol') {
      const reversed = element.hasAttribute('reversed');
      const start = listInteger(element, 'start') ?? (reversed ? undefined : 1);
      // A reversed start that depends on layout has no numeric CSSOM value.
      const initial = start === undefined || start < -2147483648 || start > 2147483647 ? null
        : Math.max(-2147483648, Math.min(2147483647, start + (reversed ? 1 : -1)));
      apply('list-item', 'reset', initial);
    } else if (tag === 'ul' || tag === 'menu' || tag === 'dir') {
      apply('list-item', 'reset', 0);
    } else if (tag === 'li' && style.display.split(' ').includes('list-item')) {
      if (listInteger(element, 'value') !== undefined) {
        // Legacy Chromium can use different values for the marker and counter().
        apply('list-item', 'set', null);
      } else {
        const reversed = element.parentElement?.closest('ol, ul, menu, dir')?.matches('ol[reversed]');
        apply('list-item', 'increment', reversed ? -1 : 1);
      }
    }
    return nested;
  };
  const valuesOfCounter = (context: CounterContext, name: string): Array<number | null> => {
    const values: Array<number | null> = [];
    for (let at: CounterContext | undefined = context; at !== undefined; at = at.outer) {
      for (let counter = at.counters.get(name); counter !== undefined; counter = counter.outer) {
        values.push(counter.value);
      }
    }
    return values.length ? values.reverse() : [0];
  };
  const renderedCounter = (element: Element, part: GeneratedCounter, snapshot?: CounterSnapshot): string | undefined => {
    const values = snapshot?.get(part.counter);
    if (!values) return undefined;
    const predefined = predefinedCounterStyle.test(part.style);
    const rules = predefined ? null : counterStyleRules(element);
    if (!predefined && !rules) return undefined;
    const rendered: string[] = [];
    for (const value of part.separator === undefined ? values.slice(-1) : values) {
      if (value == null) return undefined;
      const text = rules ? namedCounterRepresentation(rules, part.style, value) : formatCounter(value, part.style);
      if (text === undefined) return undefined;
      rendered.push(text);
    }
    return rendered.join(part.separator ?? '');
  };
  const counterValues = (element: Element, pseudo: GeneratedPseudo): CounterSnapshot | undefined => {
    const doc = element.ownerDocument;
    const cached = counterScans.get(doc);
    if (cached !== undefined) return cached.get(element)?.[pseudo];
    const readings: CounterReadings = new WeakMap();
    counterScans.set(doc, readings);
    const view = doc.defaultView ?? window;
    const record = (node: Element, part: GeneratedPseudo, context: CounterContext, siblings: CounterScope) => {
      const style = view.getComputedStyle(node, part);
      if (style.display === 'none' || style.content === 'none' || (part !== '::marker' && style.content === 'normal')) return;
      const nested = applyCounters(style, context, siblings);
      if (/\bcounters?\(/.test(style.content)) {
        const parts = generatedParts(style.content);
        const values: CounterSnapshot = new Map();
        for (const token of parts ?? []) {
          if (!('counter' in token)) continue;
          values.set(token.counter, valuesOfCounter(context, token.counter));
        }
        const tokens = readings.get(node) ?? {};
        tokens[part] = values;
        readings.set(node, tokens);
      }
      restoreCounters(nested, context);
    };
    const replaced = new Set(['img', 'input', 'textarea', 'select', 'iframe', 'object', 'embed', 'video', 'audio', 'canvas']);
    // Walk from the document root even for a scoped read. Counters use laid
    // out tree order, including siblings and visibility:hidden boxes.
    let visited = 0;
    const scan = (node: Element, context: CounterContext, siblings: CounterScope, depth: number): boolean => {
      if (++visited > 10_000 || depth > 256) return false;
      const style = styleOf(node);
      const contents = style.display === 'contents';
      if (style.display === 'none' || !contents && !node.checkVisibility()) return true;
      const nested = applyCounters(style, context, siblings, node);
      if (!replaced.has(node.localName)) {
        const contained = !contents && (/(?:^| )(?:style|content|strict)(?: |$)/.test(style.contain)
          || style.contentVisibility === 'auto' || style.contentVisibility === 'hidden');
        const inside = contained ? { counters: new Map<string, Counter>(), outer: context } : context;
        const children: CounterScope = contents ? siblings : new Map();
        if (style.display.split(' ').includes('list-item') && (style.listStyleType !== 'none' || style.listStyleImage !== 'none'
          || !['none', 'normal'].includes(view.getComputedStyle(node, '::marker').content))) {
          record(node, '::marker', inside, children);
        }
        record(node, '::before', inside, children);
        for (const child of childrenOf(node, false)) {
          if (child.nodeType === Node.ELEMENT_NODE && !scan(child as Element, inside, children, depth + 1)) return false;
        }
        record(node, '::after', inside, children);
        if (children !== siblings) restoreCounters(children, inside);
      }
      restoreCounters(nested, context);
      return true;
    };
    if (doc.documentElement) scan(doc.documentElement, { counters: new Map() }, new Map(), 0);
    return readings.get(element)?.[pseudo];
  };
  const quoteScans = new WeakMap<Document, WeakMap<Element, Partial<Record<GeneratedPseudo, string>>>>();
  const autoQuoteDelimiters = (style: CSSStyleDeclaration): string => {
    // The computed pseudo-element style already has Chromium's quote locale,
    // including the surrounding language of an HTML q with its own lang.
    const declared = style.getPropertyValue('-webkit-locale');
    const locale = declared.startsWith('"') ? cssString(declared.slice(1, -1)).replaceAll('_', '-').toLowerCase() : '';
    const delimiters = limits.native_quote_delimiters;
    const parent = locale.substring(0, locale.lastIndexOf('-'));
    if (delimiters && Object.hasOwn(delimiters, locale)) return delimiters[locale]!;
    if (delimiters && Object.hasOwn(delimiters, parent)) return delimiters[parent]!;
    return '“”‘’';
  };
  const quoteText = (element: Element, pseudo: GeneratedPseudo): string => {
    const doc = element.ownerDocument;
    const resolved = quoteScans.get(doc);
    if (resolved !== undefined) return resolved.get(element)?.[pseudo] ?? '';
    const values: WeakMap<Element, Partial<Record<GeneratedPseudo, string>>> = new WeakMap();
    quoteScans.set(doc, values);
    const view = doc.defaultView ?? window;
    // Quote nesting follows the composed document, even for a scoped read
    // whose first quote was opened by a different DOM node.
    type Visit = { node: Element; exit?: { scoped: boolean; depth: number | null } };
    const pending: Visit[] = doc.documentElement ? [{ node: doc.documentElement }] : [];
    let depth: number | null = 0;
    const record = (node: Element, part: GeneratedPseudo) => {
      const style = view.getComputedStyle(node, part);
      if (style.display === 'none' || !style.content.includes('quote')) return;
      const pieces = generatedParts(style.content);
      if (!pieces) {
        // A mixed string we cannot interpret can make subsequent depth unknown.
        depth = null;
        return;
      }
      if (!pieces.some(piece => 'quote' in piece)) return;
      const marks = style.quotes === 'auto' ? autoQuoteDelimiters(style)
        : Array.from(style.quotes.matchAll(/"((?:[^"\\]|\\.)*)"/g), match => cssString(match[1]!));
      const counterReadings = pieces.some(piece => 'counter' in piece) ? counterValues(node, part) : undefined;
      let text = '';
      let complete = true;
      for (const piece of pieces) {
        if ('text' in piece) { text += piece.text; continue; }
        if ('counter' in piece) {
          const value = renderedCounter(node, piece, counterReadings);
          if (value === undefined) complete = false;
          else text += value;
          continue;
        }
        if (depth === null) continue;
        const opening = piece.quote.endsWith('open-quote');
        if (!opening && depth === 0) continue;
        const level = opening ? depth++ : --depth;
        if (!piece.quote.startsWith('no-') && marks.length >= 2 && marks.length % 2 === 0) {
          text += marks[2 * Math.min(level, marks.length / 2 - 1) + (opening ? 0 : 1)]!;
        }
      }
      if (complete && depth !== null && marks.length >= 2 && text) {
        const tokens = values.get(node) ?? {};
        tokens[part] = text;
        values.set(node, tokens);
      }
    };
    for (let visited = 0; pending.length && visited < 10_000; visited++) {
      const { node, exit } = pending.pop()!;
      if (exit) {
        record(node, '::after');
        if (exit.scoped) depth = exit.depth;
        continue;
      }
      const style = styleOf(node);
      if (style.display === 'none' || !node.checkVisibility() && style.display !== 'contents'
        || ['img', 'input', 'textarea', 'select', 'iframe', 'object', 'embed', 'video', 'audio', 'canvas'].includes(node.localName)) continue;
      const scoped = style.display !== 'contents' && (/(?:^| )(?:style|content|strict)(?: |$)/.test(style.contain)
        || style.contentVisibility === 'auto');
      pending.push({ node, exit: { scoped, depth } });
      if (style.display.split(' ').includes('list-item')) record(node, '::marker');
      record(node, '::before');
      const children = childrenOf(node, false);
      for (const child of children.reverse()) if (child.nodeType === Node.ELEMENT_NODE) pending.push({ node: child as Element });
    }
    return values.get(element)?.[pseudo] ?? '';
  };
  const generatedText = (element: Element, pseudo: GeneratedPseudo): string => {
    const view = element.ownerDocument?.defaultView;
    const marker = pseudo === '::marker' ? styleOf(element) : undefined;
    if (marker && !marker.display.split(' ').includes('list-item')) return '';
    const style = view?.getComputedStyle(element, pseudo) ?? getComputedStyle(element, pseudo);
    const normalMarker = marker && style.content === 'normal' && marker.listStyleImage === 'none';
    const content = normalMarker ? marker.listStyleType : style.content;
    const ordinal = normalMarker && content !== 'none' && !ordinalListStyle.test(content) && namedCounterStyle.test(content)
      ? listOrdinal(element) : undefined;
    if (!content || (ordinal === undefined && !content.startsWith('"') && !/^counters?\(/.test(content)
      && !/^(?:no-)?(?:open|close)-quote(?: |$)/.test(content))
      || style.display === 'none' || style.visibility !== 'visible'
      || style.opacity === '0' || style.contentVisibility === 'hidden' || style.fontSize === '0px') return '';
    if (!element.checkVisibility({ checkOpacity: true })
      && (view?.getComputedStyle(element) ?? getComputedStyle(element)).display !== 'contents') return '';

    if (ordinal !== undefined) {
      const text = namedListMarker(element, cssString(ordinal.style), ordinal.value);
      return text.trim() ? text.trimEnd() + ' ' : '';
    }
    const parts = generatedParts(content);
    if (!parts) return '';
    const rendersQuote = parts.some(part => 'quote' in part && !part.quote.startsWith('no-'));
    let text: string;
    if (rendersQuote && style.quotes !== 'none') {
      text = quoteText(element, pseudo);
    } else {
      const counters = parts.some(part => 'counter' in part) ? counterValues(element, pseudo) : undefined;
      const values = parts.map(part => 'counter' in part ? renderedCounter(element, part, counters)
        : 'text' in part ? part.text : '');
      if (values.some(value => value === undefined)) return '';
      text = values.join('');
    }
    if (marker) return text.trim() ? text.trimEnd() + ' ' : '';
    return text && !style.display.startsWith('inline') && style.display !== 'contents' ? ' ' + text + ' ' : text;
  };

  const inlineFormatting = new Set(['b', 'bdi', 'bdo', 'cite', 'code', 'dfn', 'em', 'i', 'kbd',
    'mark', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'var']);
  const plainInlineText = (element: Element): boolean => {
    if (element.childElementCount > 64) return false;
    const pending = [...element.children];
    const view = element.ownerDocument.defaultView ?? window;
    let visited = 0;
    while (pending.length) {
      const part = pending.pop()!;
      if (++visited + pending.length + part.childElementCount > 64
        || part.namespaceURI !== element.namespaceURI || !inlineFormatting.has(part.localName)
        || ariaExcluded(part) || actionable(part) || isProtected(part) || shadowOf(part)
        || part.matches('[contenteditable], [title], [onclick], [aria-label], [aria-labelledby], [aria-describedby]')) return false;
      const style = styleOf(part);
      if (style.display !== 'inline' || style.fontSize === '0px'
        || !part.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        || /\bline-through\b/.test(style.getPropertyValue('-webkit-text-decorations-in-effect') || style.textDecorationLine)) return false;
      if (['::before', '::after'].some(pseudo => !['none', 'normal'].includes(view.getComputedStyle(part, pseudo).content))) return false;
      pending.push(...part.children);
    }
    return true;
  };

  // Keep the captured HTML and refs. A run of visible inline formatting may
  // also carry Chromium's whole rendered reading, including cross-node casing.
  const renderedText = (element: Element, style?: CSSStyleDeclaration): string | undefined => {
    if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml'
      || NON_LABEL_CONTENT.has(element.localName) || (element as HTMLElement).isContentEditable
      || shadowOf(element) || isProtected(element)) return undefined;
    const mixed = element.childElementCount > 0;
    if (mixed && ![...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim())) return undefined;
    if ((style ?? styleOf(element)).textTransform === 'none') {
      if (mixed) return undefined;
      const first = (element.ownerDocument.defaultView ?? window).getComputedStyle(element, '::first-letter').textTransform;
      if (!first || first === 'none') return undefined;
    }
    const source = element.textContent ?? '';
    if (!source.trim() || source.length > limits.max_value_chars || (mixed && !plainInlineText(element))) return undefined;
    if (!element.checkVisibility({ checkVisibilityCSS: true })) return undefined;
    const rendered = (element as HTMLElement).innerText;
    if (!rendered.trim() || rendered.trim() === source.trim()) return undefined;
    const text = generatedText(element, '::marker') + generatedText(element, '::before') + (source.match(/^\s*/)?.[0] ?? '') + rendered.trim()
      + (source.match(/\s*$/)?.[0] ?? '') + generatedText(element, '::after');
    return text.length <= limits.max_value_chars ? text : undefined;
  };

  const textMetrics = new WeakMap<Document, CanvasRenderingContext2D | null>();
  let graphemes: Intl.Segmenter | undefined;
  const paintedEllipsis = (element: Element, style: CSSStyleDeclaration): string | undefined => {
    const rtl = style.direction === 'rtl';
    const startAligned = style.textAlign === 'start' || style.textAlign === (rtl ? 'right' : 'left');
    if (preserveStructure || !/^(hidden|clip)$/.test(style.overflowX)
      || !/^(visible|hidden|clip)$/.test(style.overflowY)
      || style.writingMode !== 'horizontal-tb' || !startAligned
      || !/^(block|inline-block|flow-root)$/.test(style.display) || style.textTransform !== 'none'
      || element.namespaceURI !== 'http://www.w3.org/1999/xhtml' || element.childNodes.length !== 1
      || (element as HTMLElement).isContentEditable || shadowOf(element) || isProtected(element) || element.scrollLeft !== 0) return;
    const inline = style.textOverflow === 'ellipsis' && style.whiteSpace === 'nowrap';
    const legacy = style.getPropertyValue('-webkit-box-orient') === 'vertical'
      ? style.getPropertyValue('-webkit-line-clamp') : '';
    const block = style.getPropertyValue('line-clamp') || legacy;
    const lineCount = inline ? 1 : Number(block);
    if (!inline && (rtl || style.whiteSpace !== 'normal' || !/^[1-9]\d*$/.test(block) || !Number.isSafeInteger(lineCount)
      || !/^(?:auto)?$/.test(style.getPropertyValue('block-ellipsis'))
      || !/^(hidden|clip)$/.test(style.overflowY) || element.scrollHeight <= element.clientHeight || element.scrollTop !== 0)) return;
    const node = element.firstChild;
    if (node?.nodeType !== Node.TEXT_NODE) return;
    const raw = node.nodeValue ?? '';
    if (!raw.trim() || raw.length > limits.max_value_chars
      || /[\u200f\u202a-\u202e\u2066-\u2069]/u.test(raw)
      || !rtl && /[\u0590-\u08ff\ufb1d-\ufdfc\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1eeff}]/u.test(raw)) return;
    const doc = element.ownerDocument;
    const view = doc.defaultView ?? window;
    const px = (value: string) => Number.parseFloat(value) || 0;
    const before = px(style.borderLeftWidth) + px(style.paddingLeft);
    const after = px(style.borderRightWidth) + px(style.paddingRight);
    const layoutWidth = Number.parseFloat(style.width) + (style.boxSizing === 'border-box' ? 0 : before + after);
    const box = element.getBoundingClientRect();
    // Range coordinates and font advances need to use the same scale.
    if (!Number.isFinite(layoutWidth) || Math.abs(box.width - layoutWidth) > 0.125) return;
    const range = doc.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()];
    const lines = [...new Set(rects.map(rect => rect.top))].sort((a, b) => a - b);
    const lastTop = lines[lineCount - 1];
    const right = box.right - after;
    const left = box.left + before;
    const precision = 0.015625;
    const inside = (rect: DOMRect, edge: number) => rtl ? rect.left >= edge - precision : rect.right <= edge + precision;
    // Blink can expose overlapping fragments for the visible and truncated runs.
    if (lastTop === undefined) return;
    if (inline ? lines.length !== 1 || inside(range.getBoundingClientRect(), rtl ? left : right)
      : lines.length <= lineCount || lastTop >= box.bottom - px(style.borderBottomWidth) - px(style.paddingBottom)) return;
    if (['::before', '::after'].some(pseudo => !['normal', 'none'].includes(view.getComputedStyle(element, pseudo).content))
      || view.getComputedStyle(element, '::first-letter').textTransform !== 'none') return;

    let canvas = textMetrics.get(doc);
    if (canvas === undefined) {
      canvas = doc.createElement('canvas').getContext('2d');
      textMetrics.set(doc, canvas);
    }
    if (!canvas || px(style.letterSpacing) < 0) return;
    const line = lineCount === 1 ? view.getComputedStyle(element, '::first-line') : style;
    canvas.font = line.font || `${line.fontStyle} ${line.fontWeight} ${line.fontSize} ${line.fontFamily}`;
    canvas.letterSpacing = `${px(line.letterSpacing)}px`;
    canvas.direction = rtl ? 'rtl' : 'ltr';
    const ellipsisWidth = canvas.measureText('…').width;
    const limit = rtl ? left + ellipsisWidth : right - ellipsisWidth;
    graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    const ends = Array.from(graphemes.segment(raw), part => part.index + part.segment.length);
    let low = 0, high = ends.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      range.setEnd(node, ends[middle - 1]!);
      const fits = inline ? inside(range.getBoundingClientRect(), limit)
        : [...range.getClientRects()].every(rect => rect.top < lastTop
          || rect.top === lastTop && rect.right <= limit + precision);
      if (fits) low = middle;
      else high = middle - 1;
    }
    if (low === 0) return;
    if (rtl && low + 1 < ends.length) {
      // The first excluded grapheme can straddle the cutoff. If a later
      // grapheme lies on the visible side, the painted text is not a prefix.
      range.setEnd(node, raw.length);
      range.setStart(node, ends[low]!);
      if (range.getBoundingClientRect().right > limit + precision) return;
    }
    const prefix = raw.slice(0, ends[low - 1]);
    return (inline ? prefix : prefix.trimEnd()) + '…';
  };

  const svgUseTarget = (instance: SVGUseElement) => {
    const address = resolveHref(instance.href.animVal, instance.baseURI);
    const page = resolveHref(instance.ownerDocument.URL);
    if (!address || !page || !instance.href.animVal) return;
    let id: string;
    try { id = decodeURIComponent(address.hash.slice(1)); } catch { return; }
    address.hash = page.hash = '';
    if (address.href === page.href) return id ? { id, local: true, url: address.href } : undefined;
    if (instance.ownerDocument === document && address.origin === page.origin
      && /^https?:$/.test(address.protocol) && !address.username && !address.password) {
      return { id, local: false, url: address.href };
    }
  };
  const svgUseIsDrawn = (instance: SVGUseElement): boolean => {
    if (ariaExcluded(instance) || !instance.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    for (let at: Element | null = instance; at; at = above(at)) {
      if (at.hasAttribute('data-recued-owner-surface') || isProtected(at)) return false;
    }
    const { width, height } = instance.getBBox();
    return width > 0 && height > 0;
  };

  // Chrome keeps the rendered <use> instance tree private. Read the same
  // origin's already drawn static definition as inert SVG, once per capture.
  const externalSprites = new Map<string, Document>();
  const readSvgSprite = async (address: string): Promise<void> => {
    const maxBytes = 256 * 1024;
    try {
      const response = await fetch(address, {
        mode: 'same-origin', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(500),
      });
      const mediaType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
      if (!response.ok || mediaType !== 'image/svg+xml' || Number(response.headers.get('content-length')) > maxBytes) {
        await response.body?.cancel();
        return;
      }
      const reader = response.body?.getReader();
      if (!reader) return;
      const decoder = new TextDecoder();
      let xml = '', bytes = 0;
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > maxBytes) {
          await reader.cancel();
          return;
        }
        xml += decoder.decode(chunk.value, { stream: true });
      }
      xml += decoder.decode();
      if (xml.includes('<!DOCTYPE') || xml.includes('<?xml-stylesheet')) return;
      const sprite = new DOMParser().parseFromString(xml, 'image/svg+xml');
      if (sprite.documentElement?.localName !== 'svg' || sprite.documentElement.namespaceURI !== SVG_NAMESPACE
        || sprite.querySelector('parsererror, style, script')) return;
      externalSprites.set(address, sprite);
    } catch {
      // The rendered page remains readable if the definition cannot be read.
    }
  };
  const svgTextHidden = (element: Element, tag: string, local: boolean): boolean => {
    if (local) {
      const style = styleOf(element);
      return style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0'
        || style.contentVisibility === 'hidden' || tag === 'text' && style.fontSize === '0px';
    }
    const style = (element as SVGElement).style;
    const property = (key: string) => style.getPropertyValue(key) || element.getAttribute(key) || '';
    return property('display') === 'none' || /^(?:hidden|collapse)$/.test(property('visibility'))
      || parseFloat(property('opacity')) === 0 || property('content-visibility') === 'hidden'
      || tag === 'text' && parseFloat(property('font-size')) === 0;
  };
  const svgInstanceText = (instance: SVGUseElement): string | undefined => {
    const target = svgUseTarget(instance);
    if (!target || !svgUseIsDrawn(instance)) return;
    const tree = target.local ? instance.getRootNode() as Document | ShadowRoot : externalSprites.get(target.url);
    const source = target.id ? tree?.getElementById(target.id) : (tree as Document | undefined)?.documentElement;
    if (!source || source.namespaceURI !== SVG_NAMESPACE) return;
    for (let at: Element | null = source; at; at = above(at)) {
      if (at.hasAttribute('data-recued-owner-surface') || isProtected(at)) return;
    }
    // Read bounded labels from the referenced definition. Its links acquire no refs.
    const labels: string[] = [];
    let visited = 0, chars = 0;
    const visit = (node: Node, parts?: string[]) => {
      visited += 1;
      if (node.nodeType === Node.TEXT_NODE && parts) {
        const value = node.nodeValue ?? '';
        chars += value.length;
        if (chars <= limits.max_value_chars) parts.push(value);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const element = node as Element;
      const tag = element.localName;
      const allowed = parts ? SVG_TEXT_CHILDREN.has(tag) : tag === 'symbol' || SVG_GROUPS.has(tag) && tag !== 'switch';
      if (!allowed || element.namespaceURI !== SVG_NAMESPACE || element.getAttribute('aria-hidden') === 'true') return;
      if (svgTextHidden(element, tag, target.local)) return;
      const text = tag === 'text' ? [] : parts;
      for (let child = element.firstChild; child && visited <= 512 && chars <= limits.max_value_chars; child = child.nextSibling) {
        visit(child, text);
      }
      if (tag === 'text' && text) {
        const label = said(text.join(''));
        if (label) labels.push(label);
      }
    };
    visit(source);
    const value = labels.join('\n');
    return value && visited <= 512 && chars <= limits.max_value_chars && value.length <= limits.max_value_chars ? value : undefined;
  };

  /** Slice R — a frame. One from this site (or an editor's blank one) is read in place, its
   *  document's body as the frame's content, so an editor's body takes its ref; one from another
   *  site is named and read as a page of its own; the owner's client is never read. */
  const frame = (element: HTMLIFrameElement) => {
    let inner: Document | null = null;
    try {
      inner = element.contentDocument;
    } catch {
      inner = null;
    }
    const tag = preserveStructure ? element.localName : 'iframe';
    let open = preserveStructure ? openTag(element).slice(0, -1) : '<iframe';
    const src = typeof element.src === 'string' ? element.src : '';
    if (/^https?:/i.test(src)) open += attribute('src', src);
    const title = element.getAttribute('title') ?? element.getAttribute('name');
    if (title && !preserveStructure) open += attribute('title', title);
    if (inner !== null) {
      inlineDocument(inner, tag, open);
      return;
    }
    frameObservation ??= Array.from(crypto.getRandomValues(new Uint32Array(2)), word => word.toString(16).padStart(8, '0')).join('');
    const child = element.contentWindow;
    let path: string | undefined;
    if (child !== null) {
      // WindowProxy exposes parent and indexed frame slots across origins, but no foreign DOM.
      const indices: number[] = [];
      let at = child;
      const top = at.top;
      while (at !== top && indices.length < 32) {
        const parent = at.parent;
        let index = 0;
        const length = Math.min(parent.length, 4_096);
        while (index < length && parent.frames[index] !== at) index++;
        if (index === length) break;
        indices.push(index);
        at = parent;
      }
      if (at === top && indices.length > 0) path = ['0', ...indices.reverse()].join('.');
    }
    const named = `${open} data-recued-frame="${frameObservation}:${path ?? '-'}"></${tag}>`;
    if (fits(named)) {
      write(named);
      if (path !== undefined && child !== null) {
        frameSlots.set(path, { element, child, src });
        (globalThis as FrameObservationWorld).recuedFrameObservation = { id: frameObservation, url: location.href, slots: frameSlots };
      }
    } else truncated = true;
  };

  const walk = (node: Node, svgParent?: 'group' | 'text', parentSpace: WhiteSpace = 'collapse'): void => {
    if (truncated) return;
    if (node.nodeType === Node.TEXT_NODE) {
      if (svgParent === 'group') return;
      const raw = node.nodeValue ?? '';
      if (parentSpace !== 'collapse' || svgParent === 'text' || raw.trim() !== '') {
        writeText(raw, svgParent === 'text', parentSpace);
      }
      else if (node.previousSibling && node.nextSibling) {
        // Preserve the space between rendered inline siblings. Formatting
        // whitespace between blocks has no rendered area.
        const range = node.ownerDocument!.createRange();
        range.selectNodeContents(node);
        const { width, height } = range.getBoundingClientRect();
        if (width > 0 && height > 0) writeText(raw, true);
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    const tag = element.localName;
    if (tag === 'use' && element.namespaceURI === SVG_NAMESPACE) {
      structureComplete = false;
      const text = svgInstanceText(element as SVGUseElement);
      if (text !== undefined) {
        const instance = `${openTag(element).slice(0, -1)}${attribute('data-recued-rendered-text', text)}></use>`;
        if (fits(instance)) write(instance); else truncated = true;
      }
      return;
    }
    const svgText = svgParent === 'text' || svgParent === 'group' && tag === 'text';
    const foreignObject = tag === 'foreignObject' && element.namespaceURI === SVG_NAMESPACE;
    if (svgParent !== undefined) {
      const allowed = svgParent === 'text' ? SVG_TEXT_CHILDREN : SVG_GROUPS;
      if (element.namespaceURI !== SVG_NAMESPACE || !allowed.has(tag) || ariaExcluded(element)
        || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: svgText })) return;
    }
    if (svgText || foreignObject) {
      // Chrome can report visibility for an SVG text or embedded region with no rendered area.
      const { width, height } = element.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
    }
    const object = tag === 'object' && element.namespaceURI === 'http://www.w3.org/1999/xhtml';
    const inner = object ? objectDocument(element as HTMLObjectElement) : undefined;
    const excluded = SKIPPED.has(tag) && inner === undefined || ariaExcluded(element)
      || collapsedCell(element) || element === root && scopeInCollapsedCell;
    const drawn = !excluded && element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true });
    const style = !excluded && !drawn ? styleOf(element) : undefined;
    const transparent = style !== undefined && hasZeroPaintOpacity(element, style);
    // A visible native label can open an undrawn file input. Capture that
    // input's ordinary metadata at its own node, without exposing hidden text.
    const visible = drawn || style !== undefined && (!transparent
      && (showsContents(style) || element.checkVisibility({ checkVisibilityCSS: true })) || hasVisibleFileLabel(element));
    // Descendants can override inherited CSS visibility. Walk only element
    // children here so hidden text and attributes never enter the observation.
    // A modal or popover can also paint above a transparent ancestor.
    const canReveal = !object && !VOID.has(tag) && (transparent ? !preserveStructure
      : style?.visibility === 'hidden' && style.contentVisibility !== 'hidden'
        && (style.display === 'contents' || element.checkVisibility()));
    if (preserveStructure && !visible && !canReveal) {
      // Internal marker, never copied from page attributes. Keep only the
      // original root tag: no hidden text, values, attributes, refs or subtree.
      const placeholder = `<${tag} data-recued-structural-only>${VOID.has(tag) ? '' : `</${tag}>`}`;
      if (fits(placeholder)) write(placeholder); else truncated = true;
      return;
    }
    // A wrapper the page marks hidden (or draws nothing of) around a dialog on top: walked through to
    // it alone, writing nothing of its own and nothing else it holds.
    if (leadsTo.has(element) && !visible) {
      for (const child of childrenOf(element)) {
        if (child.nodeType === Node.ELEMENT_NODE && (leadsTo.has(child as Element) || onTop.has(child as Element))) walk(child);
      }
      return;
    }
    // A slot is where a component shows the page's content: what it shows is read in its place.
    if (tag === 'slot') {
      structureComplete = false;
      if (visible || canReveal) for (const child of childrenOf(element)) {
        if (visible || child.nodeType === Node.ELEMENT_NODE) walk(child, svgParent, parentSpace);
      }
      return;
    }
    if (canReveal) {
      // A structural read keeps the shell for sibling positions and marks the
      // subtree incomplete because hidden attributes and text were omitted.
      const open = preserveStructure ? `<${tag} data-recued-structure-incomplete>` : '';
      const close = preserveStructure ? `</${tag}>` : '';
      if (!fits(open + close)) { truncated = true; return; }
      structureComplete = false;
      if (open) write(open);
      owed += close.length;
      for (const child of childrenOf(element)) {
        if (child.nodeType === Node.ELEMENT_NODE) walk(child, foreignObject ? undefined : svgParent, parentSpace);
      }
      owed -= close.length;
      if (close) write(close);
      return;
    }
    if (!visible) return;
    if (tag === 'iframe' || tag === 'frame') {
      structureComplete = false;
      frame(element as HTMLIFrameElement);
      return;
    }
    if (inner !== undefined) {
      structureComplete = false;
      inlineDocument(inner, tag, openTag(element).slice(0, -1));
      return;
    }
    const textStyle = svgParent === undefined && tag !== 'textarea' && tag !== 'select' && !VOID.has(tag)
      ? style ?? styleOf(element) : undefined;
    const whiteSpace = textStyle ? whiteSpaceOf(textStyle) : parentSpace;
    const defaultSpace = tag === 'pre' ? 'preserve' : parentSpace;
    let open = openTag(element, whiteSpace === defaultSpace ? undefined : whiteSpace, textStyle);
    const close = VOID.has(tag) ? '' : `</${tag}>`;
    if (!fits(open + close)) {
      truncated = true;
      return;
    }
    const mark = out.length;
    if (visible && tag === 'img' && element.namespaceURI === 'http://www.w3.org/1999/xhtml' && imageFallbacks.length < 32) {
      const image = element as HTMLImageElement;
      const { alt, src, currentSrc } = image;
      const unavailable = () => image.complete && image.naturalWidth === 0 && image.naturalHeight === 0;
      if (alt.trim() && unavailable() && typeof image.decode === 'function' && (style ?? styleOf(image)).content === 'normal') {
        const marked = open.slice(0, -1) + ' data-recued-image-fallback>';
        if (fits(marked)) {
          // A completed image can lack intrinsic dimensions and still decode.
          // Reserve space for the marker and keep it only on a decode failure.
          const failed = Promise.resolve().then(() => image.decode()).then(() => false,
            (error: unknown) => error instanceof DOMException && error.name === 'EncodingError');
          imageFallbacks.push({ index: mark, original: open, marked, failed,
            stillCurrent: () => image.isConnected && image.ownerDocument.defaultView !== null && unavailable()
              && image.src === src && image.currentSrc === currentSrc && image.alt === alt });
          open = marked;
        }
      }
    }
    write(open);
    owed += close.length;
    if (tag === 'textarea') {
      const value = isProtected(element) ? '' : escapeText(cut((element as HTMLTextAreaElement).value));
      if (fits(value)) write(value);
      else truncated = true;
    } else if (tag === 'select') {
      if (element.querySelector('optgroup')) structureComplete = false;
      // A closed list draws no options, but they are what a person can choose.
      const list = element as HTMLSelectElement;
      const view = list.ownerDocument.defaultView ?? window;
      const hidden = (option: Element): boolean => {
        const style = view.getComputedStyle(option);
        return option.hasAttribute('hidden') || option.getAttribute('aria-hidden') === 'true'
          || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse';
      };
      const groupEnd = '</optgroup>';
      let openGroup: HTMLOptGroupElement | null = null;
      const closeGroup = () => {
        if (openGroup === null) return;
        owed -= groupEnd.length;
        write(groupEnd);
        openGroup = null;
      };
      for (const option of list.options) {
        const owner = option.closest<HTMLOptGroupElement>('optgroup');
        const groupHidden = owner !== null && hidden(owner);
        const unavailable = groupHidden || hidden(option);
        if (unavailable && !preserveStructure) continue;
        const group = groupHidden ? null : owner;
        if (openGroup !== group) closeGroup();
        const begin = group !== null && group !== openGroup
          ? `<optgroup${attribute('label', group.label)}${group.disabled ? ' disabled' : ''}>` : '';
        let piece = '<option data-recued-structural-only></option>';
        if (!unavailable) {
          const text = option.text.trim();
          const label = option.label;
          piece = '<option';
          if (option.value !== text) piece += attribute('value', option.value);
          if (label && label !== text) piece += attribute('label', label);
          if (option.disabled || owner?.disabled) piece += ' disabled';
          else if ((list.multiple || list.size > 1) && !list.matches(':disabled, [aria-disabled="true"], [aria-readonly="true"]')
            && !inertOf(list) && !option.matches('[aria-disabled="true"]') && option.checkVisibility({ checkVisibilityCSS: true })) {
            piece += attribute('ref', refOf(option));
            refs.seen!.set(option, printOf(option));
          }
          if (option.selected && !isProtected(element)) piece += ' selected';
          piece += `>${escapeText(cut(text))}</option>`;
        }
        if (!fits(begin + piece + (begin ? groupEnd : ''))) {
          truncated = true;
          break;
        }
        if (begin) {
          write(begin);
          owed += groupEnd.length;
          openGroup = group;
        }
        write(piece);
      }
      closeGroup();
    } else if (!foreignObject && (tag === 'svg' || svgParent !== undefined)) {
      // A filtered SVG cannot prove sibling positions in structural reads.
      if (tag === 'svg' && element.childElementCount > 0) structureComplete = false;
      if (svgParent !== undefined || element.querySelector('text, a[href], use, foreignObject') !== null) {
        for (const child of element.childNodes) walk(child, svgText ? 'text' : 'group');
      }
    } else if (!VOID.has(tag)) {
      const clipped = textStyle && paintedEllipsis(element, textStyle);
      if (clipped !== undefined) writeText(clipped, false, whiteSpace);
      else {
        writeText(generatedText(element, '::marker'), false, whiteSpace);
        writeText(generatedText(element, '::before'), false, whiteSpace);
        for (const child of readChildrenOf(element)) walk(child, undefined, whiteSpace);
        if (!truncated) writeText(generatedText(element, '::after'), false, whiteSpace);
      }
    }
    owed -= close.length;
    const svgLink = svgParent !== undefined && tag === 'a' && element.hasAttribute('href');
    if ((truncated || svgParent !== undefined && !svgLink) && out.length === mark + 1) {
      // Skip empty SVG groups and elements whose content did not fit.
      out.length = mark;
      length -= open.length;
      return;
    }
    write(close);
    if (!preserveStructure && !truncated && textStyle
      && [textStyle.overflowX, textStyle.overflowY].some(overflow => overflow === 'auto' || overflow === 'scroll')) {
      const button = scrollButtons.read(element);
      if (button) {
        const previous = scrollButtons.byHost.get(button.host);
        const known = previous === undefined ? undefined : scrollButtons.byRef.get(previous);
        const ref = known?.direction === button.direction && known.label === button.label ? previous! : 'e' + refs.next++;
        const line = '<button type="button" ref="' + ref + '"' + (!button.enabled ? ' disabled' : '') + '>'
          + escapeText(button.label) + '</button>';
        if (fits(line)) {
          if (previous !== undefined && ref !== previous) scrollButtons.byRef.delete(previous);
          scrollButtons.byHost.set(button.host, ref);
          scrollButtons.byRef.set(ref, { host: button.host, label: button.label, direction: button.direction });
          write(line);
        }
      }
    }
  };
  const capture = (): PageInspectAnswer | Promise<PageInspectAnswer> => {
    walk(root);

    const siblings = preserveStructure ? [...(root.parentNode?.children ?? [root])] : [];
    const typed = siblings.filter(element => element.localName === root.localName);
    const rootPosition = `${siblings.indexOf(root) + 1},${siblings.length},${typed.indexOf(root) + 1},${typed.length}`;

    const url = location.href;
    const outputs = { url, title: cut(document.title), html: '', truncated,
      ...(selectorMatches ? { selector_matches: selectorMatches.length, selected_index: selectorMatches.indexOf(root) + 1 } : {}),
      ...(preserveStructure ? { structure_complete: structureComplete && !truncated, structure_root: rootPosition } : {}),
      ...(scopedStructure ? { structure_scoped: true } : {}),
      ...(domReady ? { loading: document.readyState !== 'complete' } : {}) };
    const finish = (): PageInspectAnswer => ({ outputs: { ...outputs, html: out.join('') } });
    if (imageFallbacks.length === 0) return finish();
    let deadline: ReturnType<typeof setTimeout>;
    const cutoff = new Promise<readonly boolean[]>(resolve => { deadline = setTimeout(() => resolve([]), 100); });
    return Promise.race([Promise.all(imageFallbacks.map(image => image.failed)), cutoff]).then(failed => {
      clearTimeout(deadline);
      if (location.href !== url || document.documentElement?.hasAttribute('data-recued-owner-surface')) return { blocked: true };
      for (const [index, image] of imageFallbacks.entries()) {
        if (out[image.index] === image.marked && (!failed[index] || !image.stillCurrent())) out[image.index] = image.original;
      }
      return finish();
    });
  };

  const url = location.href;
  const addresses = new Set<string>();
  for (const element of root.localName === 'use' ? [root] : root.querySelectorAll('use')) {
    if (element.namespaceURI !== SVG_NAMESPACE) continue;
    const instance = element as SVGUseElement;
    const target = svgUseTarget(instance);
    if (!target || target.local || addresses.has(target.url) || !svgUseIsDrawn(instance)) continue;
    addresses.add(target.url);
    if (addresses.size === 6) break;
  }
  if (addresses.size === 0) return capture();
  return Promise.all([...addresses].map(readSvgSprite)).then(() => {
    if (location.href !== url || document.documentElement?.hasAttribute('data-recued-owner-surface')) return { blocked: true };
    if (!root.isConnected) return { stale: true };
    return capture();
  });
};

/** Exactly one key, as `inspectPage` answers. */
export type PageDescribeAnswer =
  | { outputs: { url: string; title: string; role: string; label: string; protected: boolean; stable_selector?: string;
    prepared_sends?: boolean; prepared_unsent?: string } }
  | { missing: true }
  | { invalid: true }
  | { stale: true }
  | { inert: true }
  | { blocked: true };

/** D-335 slice B — one element as a person would name it: what kind of thing
 *  it is (`button`, `link`, `text field`…) and its label, read from the page
 *  itself, never from what a model called it. An ask for a write shows this,
 *  and a write by ref reads it first to know its page and element are still
 *  there before anything is typed or clicked. `protected` marks a password,
 *  sign-in code or card field. Injected, so self-contained. */
export const describePageElement = (target: PageInspectScope, expectedUrl?: string | null,
  rules?: SelectorRules | null, messages?: PageMessageRules | null): PageDescribeAnswer => {
  // Chrome passes arguments as JSON, so an absent one can arrive as null.
  if (document.documentElement.hasAttribute('data-recued-owner-surface')
    || (expectedUrl != null && location.href !== expectedUrl)) return { blocked: true };
  const world = globalThis as typeof globalThis & PageInteractionWorld & {
    recuedPageRefs?: { byRef: Map<string, Element>; svgLabel?: (element: Element) => string; labelledByName?: (element: Element) => string;
      buttonCaption?: (element: Element) => string | undefined; cssImageLabel?: (element: Element) => string;
      labelChoices?: Map<string, { control: HTMLInputElement; type: string }> };
  };
  const marked = world.recuedPageRefs;
  const button = target.ref === undefined ? undefined : world.recuedScrollButtons?.byRef.get(target.ref);
  if (button) {
    const current = world.recuedScrollButtons?.read(button.host);
    if (current?.direction !== button.direction || current.label !== button.label) return { stale: true };
  }
  let element: Element | null;
  if (target.ref !== undefined) {
    element = button?.host ?? marked?.byRef.get(target.ref) ?? null;
    if (!element?.isConnected) return { stale: true };
  } else {
    try {
      // An iframe owns focus in its parent document while the key goes to
      // the focused control inside it. The parent may have no CSS :focus match.
      element = target.selector === ':focus' ? document.activeElement : document.querySelector(target.selector ?? '');
    } catch {
      return { invalid: true };
    }
    if (!element) return { missing: true };
  }

  // A standalone selector can arrive before any page capture installed the check.
  const inertOf = world.recuedInertOf ??= (node: Element): boolean => {
    for (let at: Element | null = node; at !== null;) {
      if (at.hasAttribute('inert')) return true;
      const frame: Element | null = at.ownerDocument.defaultView?.frameElement ?? null;
      at = at.matches('dialog:modal') ? frame : at.assignedSlot ?? at.parentElement ?? (at.getRootNode() as ShadowRoot).host ?? frame;
    }
    return node.ownerDocument.defaultView?.getComputedStyle(node).getPropertyValue('interactivity') === 'inert';
  };
  if (inertOf(element)) return { inert: true };
  // The action preflight prepares the same bounded observer for pointer and
  // keyboard activation. Its listeners live only around the dispatched action.
  world.recuedCaptureDownloads ??= async (target, { maxBytes, maxFiles, waitMs, linked }, dispatch) => {
    const doc = target.ownerDocument;
    const win = (doc.defaultView ?? window) as Window & typeof globalThis;
    const navigation = (win as Window & { navigation?: EventTarget }).navigation;
    if (!navigation) return dispatch();
    type DownloadEvent = Event & { downloadRequest?: string | null; destination?: { url: string };
      signal?: AbortSignal; sourceElement?: Element | null };
    type DownloadReceipt = { filename: string; mime_type: string; size: number; data: string }
      | { failure: 'unreadable' | 'too_large' | 'total_too_large' };
    const downloads: Array<{ event: DownloadEvent; pending: Promise<DownloadReceipt> }> = [];
    const limit = maxFiles ?? 1;
    let overflow = false;
    let linkedDownload: string | undefined;
    let dispatching = false;
    let remaining = maxBytes;
    const unreadable = { failure: 'unreadable' } as const;
    const startUrl = doc.URL;
    const until = waitMs == null ? undefined : performance.now() + waitMs;
    const controller = until === undefined ? undefined : new AbortController();
    const link = controller && linked ? target.closest('a[download][href], area[download][href]') : null;
    const interrupted = () => doc.defaultView !== win || doc.URL !== startUrl
      || document.documentElement.hasAttribute('data-recued-owner-surface')
      || doc.documentElement.hasAttribute('data-recued-owner-surface');
    const interrupt = (event: Event) => { if (event.isTrusted) controller?.abort(); };
    const read = async (address: string, filename: string): Promise<DownloadReceipt> => {
      try {
        // Start the fetch before returning to the page, which may immediately revoke the Blob URL.
        const timeout = AbortSignal.timeout(2_500);
        const signal = controller ? AbortSignal.any([controller.signal, timeout]) : timeout;
        const response = await win.fetch(address, { signal });
        const length = response.headers.get('content-length');
        const size = length === null ? NaN : Number(length);
        if (!response.ok || !Number.isSafeInteger(size) || size < 0 || size > remaining) {
          const failure = size > maxBytes ? 'too_large' : size > remaining ? 'total_too_large' : 'unreadable';
          await response.body?.cancel().catch(() => undefined);
          return { failure };
        }
        // Reserve the bytes before awaiting the body so concurrent reads share the limit.
        remaining -= size;
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length !== size) return unreadable;
        let binary = '';
        for (let start = 0; start < bytes.length; start += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
        }
        const mime_type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim() || 'application/octet-stream';
        return { filename, mime_type, size, data: btoa(binary) };
      } catch {
        return unreadable;
      }
    };
    const observe = (event: DownloadEvent) => {
      const address = event.destination?.url;
      if (!event.isTrusted || event.defaultPrevented) return;
      if (until !== undefined && (performance.now() > until || controller!.signal.aborted || interrupted())) return;
      if (controller && address && address !== startUrl && event.downloadRequest == null) controller.abort();
      if (typeof event.downloadRequest !== 'string' || !address) return;
      const url = new URL(address);
      if (url.origin === 'null' || url.origin !== win.location.origin) return;
      if (url.protocol !== 'blob:') {
        // The link's native default confirms the click selected a file. Use
        // the bounded linked-file fetch once in place of the OS download.
        if (dispatching && link && event.sourceElement === link && event.cancelable && downloads.length === 0
          && (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
          && (link as HTMLAnchorElement).href === url.href) {
          event.preventDefault();
          if (event.defaultPrevented) linkedDownload = url.href;
        }
        return;
      }
      if (downloads.length >= limit) { overflow = true; return; }
      const filename = event.downloadRequest.replace(/[\\/\u0000-\u001f\u007f]/g, '_').trim().slice(0, 255) || 'download';
      downloads.push({ event, pending: read(url.href, filename) });
    };
    // Listen on this document only. An explicit wait also permits a delayed signal from it.
    navigation.addEventListener('navigate', observe);
    const inputEvents = ['pointerdown', 'keydown', 'click', 'pagehide'];
    if (controller) {
      for (const type of inputEvents) win.addEventListener(type, interrupt, { capture: true, signal: controller.signal });
    }
    try {
      dispatching = true;
      const gesture = dispatch();
      dispatching = false;
      const result = gesture instanceof Promise ? await gesture : gesture;
      if (!('outputs' in result)) return result;
      const withDownloads = (extra: Record<string, unknown>) => ({ outputs: { ...result.outputs, ...extra } });
      if (linkedDownload !== undefined) return { linked_download: linkedDownload };
      if (!controller) navigation.removeEventListener('navigate', observe);
      if (controller && until !== undefined && !controller.signal.aborted && !interrupted()) {
        // Keep observing through the authorized window for the rest of this export.
        await new Promise<void>(resolve => {
          const done = () => {
            clearTimeout(timer);
            controller.signal.removeEventListener('abort', done);
            resolve();
          };
          const timer = setTimeout(done, Math.max(0, until - performance.now()));
          controller.signal.addEventListener('abort', done, { once: true });
        });
      }
      if (controller?.signal.aborted || until !== undefined && interrupted()) {
        return withDownloads({ generated_download: { failure: 'interrupted' } });
      }
      if (overflow) {
        return withDownloads({ generated_download: { failure: limit === 1 ? 'multiple' : 'too_many' } });
      }
      if (downloads.length === 0) {
        return until === undefined ? result : withDownloads({ generated_download: { failure: 'timed_out' } });
      }
      const receipts = await Promise.all(downloads.map(({ pending }) => pending));
      if (controller?.signal.aborted || until !== undefined && interrupted()) {
        return withDownloads({ generated_download: { failure: 'interrupted' } });
      }
      // A later download supersedes the earlier Navigation API event in Chrome
      // even when both files transfer. Keep checking actual cancellation and the last signal.
      if (downloads.some(({ event }) => event.defaultPrevented) || downloads.at(-1)?.event.signal?.aborted) {
        return withDownloads({ generated_download: unreadable });
      }
      const failure = receipts.find(receipt => 'failure' in receipt);
      return withDownloads(failure || receipts.length === 1
        ? { generated_download: failure ?? receipts[0]! } : { generated_downloads: receipts });
    } finally {
      navigation.removeEventListener('navigate', observe);
      controller?.abort();
    }
  };
  if (!world.recuedValidation) {
    const roots = new WeakSet<Node>();
    const reports = new WeakMap<Element, { event: Event; url: string; message: string }>();
    const observe = (root: Node) => {
      if (roots.has(root)) return;
      roots.add(root);
      root.addEventListener('invalid', event => {
        const field = event.target as ValidationField | null;
        if (!event.isTrusted || !field?.willValidate || !['input', 'select', 'textarea'].includes(field.localName)) return;
        if (field.type === 'password' || field.type === 'hidden'
          || /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i.test(field.getAttribute('autocomplete') ?? '')) return;
        // Keep the actual report of this field and action in this isolated world.
        reports.set(field, { event, url: field.ownerDocument.URL, message: field.validationMessage.slice(0, 2_000) });
      }, true);
      const clear = (event: Event) => reports.delete(event.target as Element);
      root.addEventListener('input', clear, true);
      root.addEventListener('focusout', clear, true);
    };
    world.recuedValidation = { observe, reports };
    for (const seen of marked?.byRef.values() ?? []) if (seen.isConnected) observe(seen.getRootNode());
  }
  world.recuedValidation.observe(document);
  world.recuedValidation.observe(element.getRootNode());
  const pageWorld = (element.ownerDocument?.defaultView ?? globalThis) as PageInteractionWorld;
  if (!pageWorld.recuedPopovers) {
    const roots = new WeakSet<Node>();
    const byInvoker = new WeakMap<Element, WeakRef<Element>>();
    const byPopover = new WeakMap<Element, WeakRef<Element>>();
    const observe = (root: Node) => {
      if (roots.has(root)) return;
      roots.add(root);
      const update = (event: Event) => {
        if (!event.isTrusted) return;
        const toggle = event as ToggleEvent & { source?: Element | null };
        const popup = event.target as Element;
        const previous = byPopover.get(popup)?.deref();
        if (previous && byInvoker.get(previous)?.deref() === popup) byInvoker.delete(previous);
        byPopover.delete(popup);
        const source = toggle.source;
        if (toggle.newState === 'open' && popup.hasAttribute('popover') && source?.isConnected
          && source.ownerDocument === popup.ownerDocument) {
          byInvoker.set(source, new WeakRef(popup));
          byPopover.set(popup, new WeakRef(source));
        }
      };
      // Observe the source before the key action, including a click followed
      // immediately by Tab. The walk also checks the live top-layer state.
      root.addEventListener('beforetoggle', update, true);
    };
    pageWorld.recuedPopovers = { observe, byInvoker, byPopover };
  }
  pageWorld.recuedPopovers.observe(element.ownerDocument ?? document);
  pageWorld.recuedPopovers.observe(element.getRootNode());
  // A generated control shares the host's document event observers. Install
  // them before returning its own name and role to the click preflight.
  if (button) {
    return { outputs: { url: location.href, title: document.title, role: 'button', label: button.label, protected: false,
      ...(messages ? { prepared_sends: false } : {}) } };
  }
  const tag = element.localName;
  const field = element as HTMLInputElement;
  const editor = (element as HTMLElement).isContentEditable === true;
  const ROLE_WORDS: Record<string, string> = { textbox: 'text field', searchbox: 'search box', combobox: 'list',
    listbox: 'list', menuitem: 'menu item', menuitemcheckbox: 'menu item', menuitemradio: 'menu item',
    spinbutton: 'number field', treeitem: 'tree item' };
  const INPUT_WORDS: Record<string, string> = { checkbox: 'checkbox', radio: 'radio button', button: 'button',
    submit: 'button', reset: 'button', image: 'button', range: 'slider', number: 'number field',
    search: 'search box', file: 'file picker', password: 'password field' };
  const choice = target.ref === undefined ? undefined : marked?.labelChoices?.get(target.ref);
  const explicit = (element.getAttribute('role') ?? '').trim().split(/\s+/)[0]!;
  // D-335 slice L — a field typed into that suggests as you type is a text field to its owner; a
  // combobox that is no field is a list to choose from.
  const role = choice ? INPUT_WORDS[choice.type]!
    : explicit === 'combobox' && (tag === 'input' || tag === 'textarea') ? 'text field'
    : explicit ? ROLE_WORDS[explicit] ?? explicit
    : (tag === 'a' || tag === 'area') && element.hasAttribute('href') ? 'link'
      : tag === 'button' || tag === 'summary' ? 'button'
        : tag === 'select' ? 'list'
          : tag === 'textarea' ? 'text field'
            : tag === 'input' ? INPUT_WORDS[field.type] ?? 'text field'
              : editor ? 'text editor'
                : tag;

  const words = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
  const labelOf = (node: Element): string => {
    const host = node as HTMLElement;
    const input = node as HTMLInputElement;
    const kind = node.localName;
    const labelledBy = node.getAttribute('aria-labelledby');
    const labels = 'labels' in node && input.labels ? [...input.labels].map(label => words(label.textContent)).join(' ') : '';
    // An editor's text is what it holds, not what it is called.
    const inner = ['input', 'select', 'textarea'].includes(kind) || host.isContentEditable ? '' : host.innerText;
    return (marked?.labelledByName ? marked.labelledByName(node) : undefined)
      || words(node.getAttribute('aria-label'))
      // Slice R — a label inside the same web component, or the same frame, as the element.
      || (!marked?.labelledByName && labelledBy ? labelledBy.split(/\s+/).map(id => words(((node.getRootNode() as Document | ShadowRoot).getElementById?.(id)
        ?? node.ownerDocument.getElementById(id))?.textContent)).join(' ').trim() : '')
      || words(labels)
      || (kind === 'input' && ['button', 'submit', 'reset'].includes(input.type) ? words(input.value) : '')
      || words(marked?.buttonCaption?.(node))
      || words(node.getAttribute('alt'))
      || words(inner)
      || marked?.cssImageLabel?.(node)
      || marked?.svgLabel?.(node)
      || words(node.getAttribute('placeholder'))
      || words(node.getAttribute('aria-placeholder'))
      || words(node.getAttribute('title'))
      || words(node.getAttribute('name'));
  };
  const label = labelOf(element);
  const type = tag === 'input' ? field.type : '';
  const isProtected = type === 'password' || type === 'hidden'
    || /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i.test(element.getAttribute('autocomplete') ?? '');
  // D-402 slice G (§3.1) — which kind of secret a protected field takes, as the page says it: a sign-in
  // code (`one-time-code`), a card (`cc-*`), else a password. None for a hidden field, which takes none.
  const autocomplete = element.getAttribute('autocomplete') ?? '';
  const protectedKind = !isProtected || type === 'hidden' ? undefined
    : /(^|\s)one-time-code(\s|$)/i.test(autocomplete) ? 'sign-in code'
      : /(^|\s)cc-\S+(\s|$)/i.test(autocomplete) ? 'card' : 'password';
  const cut = (text: string) => text.length > 200 ? `${text.slice(0, 200)}…` : text;
  world.recuedElementLabel = node => cut(labelOf(node));
  // D-335 slice W — what finds the element again another day, by the picker's rules
  // (`selector-engine.ts`, passed in as `rules`): its own id or attribute when that alone matches
  // it, else a path up its parents. Only for the page's own document: a selector reaches nothing
  // inside a web component or a frame. None when nothing matches this element alone.
  let stable: string | undefined;
  if (rules != null && element.getRootNode() === document) {
    const generated = rules.generated.map(([source, flags]) => new RegExp(source, flags));
    const looksGenerated = (value: string) => generated.some((pattern) => pattern.test(value));
    const usable = (value: string) => value.length > 0 && value.length <= rules.max_value_chars && !/[\n\r\t]/.test(value)
      && !value.includes('{{');
    const quoted = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const own = (node: Element): string | null => {
      const id = node.id;
      if (id !== '' && !looksGenerated(id) && !id.includes('{{')) {
        if (/^-?[A-Za-z_][\w-]*$/.test(id)) return `#${id}`;
        if (usable(id)) return `${node.localName}[id="${quoted(id)}"]`;
      }
      for (const name of rules.precedence) {
        const value = node.getAttribute(name);
        if (value === null || !usable(value)) continue;
        if (rules.identifier_like.includes(name) && looksGenerated(value)) continue;
        return `${node.localName}[${name}="${quoted(value)}"]`;
      }
      return null;
    };
    const place = (node: Element) => {
      let n = 1;
      for (let sibling = node.previousElementSibling; sibling !== null; sibling = sibling.previousElementSibling) {
        if (sibling.localName === node.localName) n += 1;
      }
      return `${node.localName}:nth-of-type(${String(n)})`;
    };
    const only = (selector: string) => {
      try {
        const all = document.querySelectorAll(selector);
        return all.length === 1 && all[0] === element;
      } catch {
        return false;
      }
    };
    const lead = own(element);
    if (lead !== null && only(lead)) {
      stable = lead;
    } else {
      const parts = [lead ?? place(element)];
      let node = element.parentElement;
      for (let depth = 0; ; depth += 1) {
        const path = parts.join(' > ');
        if (only(path)) {
          stable = path;
          break;
        }
        if (node === null || depth >= rules.max_depth) break;
        parts.unshift(own(node) ?? place(node));
        node = node.parentElement;
      }
    }
  }
  // Ordinary actions can prepare their error baseline and form-send facts in
  // the same injection that described this exact element. No page code runs.
  let preparation: { prepared_sends: boolean; prepared_unsent?: string } | undefined;
  if (messages != null) {
    // Keep message visibility identical to pageProblem's post-action read.
    const shown = (item: Element) => item.getAttribute('aria-hidden') !== 'true'
      && (item.checkVisibility({ checkVisibilityCSS: true }) || getComputedStyle(item).display === 'contents');
    const seen = (item: Element) => `${shown(item)
      ? ((item as HTMLElement).innerText ?? item.textContent ?? '').replace(/\s+/g, ' ').trim() : '∅'}`
      + `|${item.getAttribute('aria-invalid') ?? ''}`;
    const notes = new Map<Element, string>();
    for (const item of document.querySelectorAll(messages.candidates)) notes.set(item, seen(item));
    (globalThis as typeof globalThis & { recuedMessageNotes?: Map<Element, string> }).recuedMessageNotes = notes;
    const form = (element as HTMLButtonElement).form ?? element.closest('form');
    const sends = element.isConnected && form !== null
      && element.matches('button:not([type]), button[type="submit"], input[type="submit"], input[type="image"]')
      && !element.matches(':disabled');
    preparation = { prepared_sends: sends };
    // :invalid reads native validity without firing the page's invalid handler.
    if (sends && form !== null && !form.noValidate && !element.hasAttribute('formnovalidate')) {
      const invalid = [...form.elements].find(item => item.matches(':invalid')) as HTMLInputElement | undefined;
      if (invalid !== undefined) {
        const name = invalid.getAttribute('aria-label') || invalid.getAttribute('name') || invalid.id || 'a field';
        preparation = { prepared_sends: false,
          prepared_unsent: `The form was not sent: ${name}: ${invalid.validationMessage || 'is not valid'}` };
      }
    }
  }
  return { outputs: { url: location.href, title: cut(document.title), role, label: cut(label), protected: isProtected,
    ...(protectedKind !== undefined ? { protected_kind: protectedKind } : {}),
    ...(stable !== undefined ? { stable_selector: stable } : {}), ...preparation } };
};

/** Why a ref no longer reads: its element has gone from a page still open. In
 *  contracts since 2026-11-04, so a server holding a write can tell it apart
 *  (`isBridgeTargetGone`). */
export const PAGE_CHANGED = BRIDGE_PAGE_CHANGED_MESSAGE;
/** Why a page handle no longer reads: Chrome no longer has its document.
 *  Inspecting the same handle again can only fail again, so the AI is sent to
 *  the tabs for the page's current one (D-335 slice D). */
export const PAGE_GONE = BRIDGE_PAGE_GONE_MESSAGE;

/** A page handle names one Chrome document: `<tab id>:<document id>`. */
export const formatPageHandle = (document: { tab_id: number; document_id: string }): string =>
  `${document.tab_id}:${document.document_id}`;

export const parsePageHandle = (handle: unknown): { tab_id: number; document_id: string } | null => {
  if (typeof handle !== 'string') return null;
  const match = /^(\d{1,10}):([\w-]{1,128})$/.exec(handle);
  if (!match) return null;
  const tab_id = Number(match[1]);
  return Number.isSafeInteger(tab_id) ? { tab_id, document_id: match[2]! } : null;
};

/** D-335 slice T — how many refs of elements the page removed a `reread` keeps: refs are numbered
 *  as first seen, and the oldest go first. */
export const PAGE_REREAD_KEPT_GONE = 200;

/** An inspect command's arguments, or why they cannot be run. A ref is only
 *  meaningful in the document it came from, so it needs that page's handle.
 *
 *  D-335 slice P — the server names how much to read: `max_chars` in all and
 *  `max_value_chars` of one text or value, each a whole number. It keeps the
 *  read it outlines and gives a model only part of it, so it can ask for a
 *  whole page; a command naming neither reads 40,000 and 2,000, the sizes a
 *  server from before passes to a model as they are. Past
 *  {@link BRIDGE_INSPECT_CEILING_CHARS}, an answer would not fit one message to
 *  the server, so a size above it reads that much and is cut there. */
export const readInspectRequest = (args: Record<string, unknown>):
  | { scope: PageInspectScope; page?: { tab_id: number; document_id: string }; limits: PageInspectLimits }
  | { error: string } => {
  const { page, ref, selector, max_chars, max_value_chars } = args;
  if (args.preserve_structure !== undefined && typeof args.preserve_structure !== 'boolean'
    || args.preserve_structure === true && (ref !== undefined || selector !== undefined)) {
    return { error: 'preserve_structure is a boolean for a whole-page read.' };
  }
  if (args.structure_scoped !== undefined && typeof args.structure_scoped !== 'boolean'
    || args.structure_scoped === true && args.preserve_structure !== true) {
    return { error: 'structure_scoped is a boolean for a sibling-preserving read.' };
  }
  const handle = page === undefined ? undefined : parsePageHandle(page);
  if (handle === null) return { error: 'The page handle is not one an inspect answered.' };
  if (ref !== undefined && (typeof ref !== 'string' || !/^e[1-9]\d{0,8}$/.test(ref))) {
    return { error: 'A ref looks like e12.' };
  }
  if (selector !== undefined && (typeof selector !== 'string' || selector.trim() === '')) {
    return { error: 'The selector is empty.' };
  }
  if (ref !== undefined && selector !== undefined) return { error: 'Give a ref or a selector, not both.' };
  if (ref !== undefined && handle === undefined) return { error: 'A ref needs the page it came from.' };
  const size = (value: unknown, otherwise: number): number | undefined => value === undefined ? otherwise
    : Number.isSafeInteger(value) && (value as number) >= 1 ? Math.min(value as number, BRIDGE_INSPECT_CEILING_CHARS) : undefined;
  const limits = { max_chars: size(max_chars, PAGE_INSPECT_LIMITS.max_chars),
    max_value_chars: size(max_value_chars, PAGE_INSPECT_LIMITS.max_value_chars) };
  if (limits.max_chars === undefined || limits.max_value_chars === undefined) {
    return { error: 'max_chars and max_value_chars are whole numbers of characters.' };
  }
  const i18n = (globalThis as typeof globalThis & { chrome?: { i18n?: { getUILanguage?: () => string } } }).chrome?.i18n;
  const language = i18n?.getUILanguage?.();
  const captions = chromiumButtonCaptions(language);
  const fileCaptions = chromiumFilePickerCaptions(language);
  return {
    scope: { ...(ref !== undefined ? { ref: ref as string } : {}), ...(selector !== undefined ? { selector: selector as string } : {}) },
    ...(handle !== undefined ? { page: handle } : {}),
    limits: { ...PAGE_INSPECT_LIMITS, max_chars: limits.max_chars, max_value_chars: limits.max_value_chars,
      ...(captions === undefined ? {} : { native_button_captions: captions }),
      ...(fileCaptions === undefined ? {} : { native_file_picker_captions: fileCaptions }) },
  };
};

/** A command on one element (`describe`, and `fill` or `click` by page):
 *  inspect's arguments, naming the element by a ref or a selector. */
export const readElementRequest = (args: Record<string, unknown>):
  | { scope: PageInspectScope; page?: { tab_id: number; document_id: string }; limits: PageInspectLimits }
  | { error: string } => {
  const request = readInspectRequest(args);
  if ('error' in request) return request;
  if (request.scope.ref === undefined && request.scope.selector === undefined) {
    return { error: 'Name the element: a ref or a selector.' };
  }
  return request;
};

/** Translate a page read's answer from one document. It must be exactly one
 *  known key, and its outputs exactly what the function writes, of the types
 *  it writes: anything else proves nothing. On the ordinary path `pattern` is
 *  the grant the command ran under, and a document that has moved off it since
 *  the tab was found is not answered. */
const pageReadOutcome = (
  answer: unknown,
  document: { tab_id: number; document_id: string },
  options: { pattern?: string; blockedMessage: string },
  shape: Record<string, 'string' | 'boolean' | 'number'>,
  /** Keys an answer may hold beside the shape's, of these types. */
  optional: Record<string, 'string' | 'boolean' | 'number'> = {},
): ActionExecutorOutcome => {
  const error = (code: BridgeErrorCode, message: string): ActionExecutorOutcome =>
    ({ status: 'error', error: { code, message } });
  const unproven = error('unknown', 'bridge: no readable answer from the page');
  if (!answer || typeof answer !== 'object' || Array.isArray(answer) || Object.keys(answer).length !== 1) return unproven;
  const reply = answer as Record<string, unknown>;
  if (reply.blocked === true) return error('tab_navigation_blocked', options.blockedMessage);
  if (reply.missing === true) return error('selector_not_found', 'No element on the page matches the selector.');
  if (reply.invalid === true) return error('selector_not_found', 'The selector is not valid CSS.');
  if (reply.stale === true) return error('selector_not_found', PAGE_CHANGED);
  if (reply.inert === true) return error('selector_not_found', 'The element is in an inactive (inert) part of the page.');
  const outputs = reply.outputs as Record<string, unknown> | undefined;
  if (!outputs || typeof outputs !== 'object' || Array.isArray(outputs)
    || Object.keys(outputs).filter((key) => !(key in optional)).sort().join() !== Object.keys(shape).sort().join()
    || Object.entries(shape).some(([key, type]) => typeof outputs[key] !== type)
    || Object.entries(optional).some(([key, type]) => key in outputs && typeof outputs[key] !== type)) return unproven;
  if (options.pattern !== undefined && !isPatternWithinGrantedOrigins(outputs.url as string, [options.pattern])) {
    return error('tab_navigation_blocked', 'The page is no longer on a site this step may read.');
  }
  return { status: 'ok', outputs: { page: formatPageHandle(document), ...outputs } };
};

/** `inspectPage`'s answer from one document (see `pageReadOutcome`). */
export const inspectOutcome = (
  answer: unknown,
  document: { tab_id: number; document_id: string },
  options: { pattern?: string; blockedMessage: string },
): ActionExecutorOutcome => {
  const outcome = pageReadOutcome(answer, document, options,
    { url: 'string', title: 'string', html: 'string', truncated: 'boolean' },
    { loading: 'boolean', structure_complete: 'boolean', structure_root: 'string', structure_scoped: 'boolean', selector_matches: 'number', selected_index: 'number' });
  if (outcome.status === 'ok' && outcome.outputs && (outcome.outputs.selector_matches !== undefined || outcome.outputs.selected_index !== undefined)
    && (!Number.isSafeInteger(outcome.outputs.selector_matches) || Number(outcome.outputs.selector_matches) < 1
      || !Number.isSafeInteger(outcome.outputs.selected_index) || Number(outcome.outputs.selected_index) < 1
      || Number(outcome.outputs.selected_index) > Number(outcome.outputs.selector_matches))) return { status: 'error', error: { code: 'unknown', message: 'bridge: invalid selector selection evidence' } };
  return outcome;
};

/** `describePageElement`'s answer from one document (see `pageReadOutcome`). */
export const describeOutcome = (
  answer: unknown,
  document: { tab_id: number; document_id: string },
  options: { pattern?: string; blockedMessage: string },
): ActionExecutorOutcome => pageReadOutcome(answer, document, options,
  { url: 'string', title: 'string', role: 'string', label: 'string', protected: 'boolean' },
  // Slice W — when the executor asked for it.
  { stable_selector: 'string', prepared_sends: 'boolean', prepared_unsent: 'string', protected_kind: 'string' });

/** The `executeInDocument` of `BridgeBrowserApi` over chrome.scripting, which
 *  the extension and the real-Chrome fixture both use. Chrome refuses a
 *  `document_id` that has gone; without one it runs in the tab's top document.
 *  `frame_id` is 0 for a tab's top document (slice R). */
export const executeInChromeDocument = (scripting: DocumentScripting) => async (
  target: { tab_id: number; document_id?: string },
  func: (...args: any[]) => unknown,
  args: readonly unknown[],
  options?: { immediate?: boolean },
): Promise<{ document_id: string; result: unknown; frame_id?: number } | null> => {
  const results = await scripting.executeScript({
    target: { tabId: target.tab_id, ...(target.document_id !== undefined ? { documentIds: [target.document_id] } : {}) },
    ...(options?.immediate ? { injectImmediately: true } : {}),
    func,
    args,
  });
  const first = results[0];
  return first && typeof first.documentId === 'string'
    ? { document_id: first.documentId, result: first.result, ...(typeof first.frameId === 'number' ? { frame_id: first.frameId } : {}) }
    : null;
};

/** D-335 slice R — how long a tab's frames are waited for. A frame still loading answers as soon as
 *  it can; past this, the frames from another site are named as ones the Bridge cannot read. */
export const PAGE_FRAMES_WAIT_MS = 2_000;

type FrameSlot = { element: HTMLIFrameElement; child: Window; src: string };
type FrameObservationWorld = typeof globalThis & {
  recuedFrameObservation?: { id: string; url: string; slots: Map<string, FrameSlot> };
};

/** Recheck the original iframe elements after collecting the document IDs. Injected in the
 * same document that inspected them. A removed, moved or retargeted iframe stays unread. */
export const verifyFrameObservation = (id: string): string[] => {
  const seen = (globalThis as FrameObservationWorld).recuedFrameObservation;
  if (seen?.id !== id || seen.url !== location.href || document.documentElement.hasAttribute('data-recued-owner-surface')) return [];
  const verified: string[] = [];
  for (const [path, { element, child, src }] of seen.slots) {
    if (!element.isConnected || element.src !== src || element.contentWindow !== child) continue;
    let at: Window | null | undefined = window.top;
    for (const index of path.split('.').slice(1)) at = at?.frames[Number(index)];
    if (at === child) verified.push(path);
  }
  return verified;
};

/** The live address and Chrome-issued identity at a slot in this tab's frame tree. */
export interface PageFrame {
  frame_id: number;
  document_id: string;
  url: string;
  path: string;
}

/** Each frame's own answer to `listChromeFrames`: its address and where it is, nothing it holds,
 *  since a frame on a site the owner listed answers too. Injected, so self-contained. */
export const describePageFrame = (): { url: string; path?: string; owner: boolean } => {
  const indices: number[] = [];
  let at: Window = window;
  const top = window.top;
  while (at !== top && indices.length < 32) {
    const parent = at.parent;
    let index = 0;
    const length = Math.min(parent.length, 4_096);
    while (index < length && parent.frames[index] !== at) index++;
    if (index === length) break;
    indices.push(index);
    at = parent;
  }
  return { url: location.href, ...(at === top ? { path: ['0', ...indices.reverse()].join('.') } : {}),
    owner: document.documentElement?.hasAttribute('data-recued-owner-surface') === true };
};

/** Chrome asks every frame it has a site permission for and leaves out the rest.
 *  Include the top document so the inspected document's ancestry can be checked.
 *  Rejects past {@link PAGE_FRAMES_WAIT_MS}. */
export const listChromeFrames = (scripting: DocumentScripting) => async (tab_id: number): Promise<PageFrame[]> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const results = await Promise.race([
    scripting.executeScript({ target: { tabId: tab_id, allFrames: true }, func: describePageFrame, args: [],
      injectImmediately: true }),
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('the frames did not answer in time')), PAGE_FRAMES_WAIT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
  return results.flatMap((entry) => {
    const answer = entry.result as ReturnType<typeof describePageFrame> | undefined;
    return typeof entry.frameId === 'number' && typeof entry.documentId === 'string'
      && answer && typeof answer.url === 'string' && typeof answer.path === 'string' && /^0(?:\.\d+){0,32}$/.test(answer.path)
      && (entry.frameId === 0) === (answer.path === '0') && answer.owner === false
      ? [{ frame_id: entry.frameId, document_id: entry.documentId, url: answer.url, path: answer.path }] : [];
  });
};

export const frameObservationId = (html: string): string | undefined =>
  / data-recued-frame="([a-f0-9]{16}):/.exec(html)?.[1];

/** Assign only documents in the verified iframe slots beneath the inspected document. Ambiguous
 *  slots and ungranted or blocked ancestors cannot name a page. Reviewed reads pass no listing. */
export const settleFrames = (html: string, tab_id: number, frames: readonly PageFrame[] | null,
  blocked: (url: string) => boolean,
  observation?: { id: string; document_id: string; url: string; paths: readonly string[] },
): string => {
  const NAMED = /<(iframe|frame)((?: [\w-]+="[^"]*")*) data-recued-frame="([a-f0-9]+):([\d.]+|-)"><\/\1>/g;
  if (!html.includes('data-recued-frame="')) return html;
  const unescape = (text: string) => text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const address = (url: string) => {
    try {
      const parsed = new URL(url);
      return ['https:', 'http:'].includes(parsed.protocol) ? parsed : undefined;
    } catch {
      return undefined;
    }
  };
  const byPath = new Map<string, PageFrame | undefined>();
  for (const frame of frames ?? []) byPath.set(frame.path, byPath.has(frame.path) ? undefined : frame);
  const source = observation && (frames ?? []).find(frame => frame.document_id === observation.document_id && frame.url === observation.url);
  const verified = new Set(observation?.paths);
  return html.replace(NAMED, (_match, tag: string, attributes: string, id: string, path: string) => {
    const unread = `<${tag}${attributes} unread=""></${tag}>`;
    if (id !== observation?.id || !source || byPath.get(source.path) !== source
      || !path.startsWith(source.path + '.') || !verified.has(path)) return unread;
    const frame = byPath.get(path);
    const src = address(unescape(/ src="([^"]*)"/.exec(attributes)?.[1] ?? ''));
    if (!frame || !src || address(frame.url)?.origin !== src.origin || blocked(src.href)) return unread;
    let branch = '';
    for (const part of path.split('.')) {
      branch = branch === '' ? part : branch + '.' + part;
      const ancestor = byPath.get(branch);
      if (!ancestor || blocked(ancestor.url)) return unread;
    }
    return `<${tag}${attributes} page="${formatPageHandle({ tab_id, document_id: frame.document_id })}"></${tag}>`;
  });
};
