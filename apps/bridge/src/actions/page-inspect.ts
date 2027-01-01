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
  isBridgeFormData,
  isBridgeFormControls,
  isBridgeMediaTranscript,
  isBrowserDocumentResponseStatus,
  isBrowserElementRef,
  isPatternWithinGrantedOrigins,
  type BridgeErrorCode,
  type BridgeFormData,
  type BridgeFormObservation,
  type BridgeFormGuard,
  type BridgeFormControls,
  type BridgeMediaTranscript,
  type BridgeProtectedKind,
  type BrowserPlaybackObservation,
  type BrowserPlaybackTarget,
} from '@recued/contracts';
import type { SelectorRules } from '../picker/selector-engine.js';
import type { ActionExecutorOutcome } from '../queue/dispatcher.js';
import type { DocumentScripting } from './reviewed-document.js';
import type { PageWaitCheck } from './page-wait.js';
import type { PageMessageRules, PageMessageWatch } from './page-problems.js';
import type { PageFieldAnswer } from './page-fields.js';
import type { FrameNavigationState, FrameNavigationWorld, NamedFrameTarget } from './frame-navigation.js';
import {
  chromiumButtonCaptions, chromiumFilePickerCaptions, type NativeButtonCaptions, type NativeFilePickerCaptions,
} from './native-button-captions.js';
import { chromiumQuoteDelimiters } from './native-quote-delimiters.js';

// The DOM typings omit the focus ring option used for pointer activation.
type ScrollControlFocusOptions = FocusOptions & { focusVisible?: boolean };

/** What to read: the whole page, one element inspect marked, or one by CSS. */
export interface PageInspectScope {
  ref?: string;
  selector?: string;
  /** Internal fused read of the bound controller's declared region. */
  controlled_by?: string;
  /** An internal second preflight in the already bound target document. */
  frame_token?: string;
  /** Also bind same-origin HTTP frame owners for a fresh recipe lookup. */
  bind_frames?: true;
  /** The command declares this optional output. */
  document_response_status?: true;
  data_format?: 'form_data' | 'transcript';
  transcript_from?: number;
  /** 2026-12-21 — `read_table` skips this many body rows before it reads (`page-table.ts`). */
  table_from?: number;
  /** Internal native-playback probe. It skips the HTML capture. */
  playback_players?: readonly BrowserPlaybackTarget[];
}

export interface PageScrollButton {
  host: HTMLElement;
  direction: 'left' | 'right' | 'up' | 'down';
  label: string;
}

export interface PageScrollButtonAction extends PageScrollButton {
  enabled: boolean;
  horizontal: boolean;
  delta: number;
}

interface ObservedPageScrollButton extends PageScrollButton {
  /** A hit observed away from a covered center, relative to the button's box. */
  visibleFraction?: { x: number; y: number };
}

export interface LivePageScrollButton extends PageScrollButtonAction, ObservedPageScrollButton {
  rect: DOMRect;
  hitPoint?: { x: number; y: number };
}

export interface PageScrollMarkerTarget {
  owner: HTMLElement;
  scroller: HTMLElement;
  label: string;
  keyboardHidden?: true;
  keyboardSelected?: true;
  column?: { index: number; horizontal: boolean; offset: number; count: number };
}

export interface PageScrollMarker extends PageScrollMarkerTarget {
  pendingSelection?: true;
  observedDuringMotion?: true;
  x: number;
  y: number;
}

export interface PageDatePointFocus {
  value: string;
  min: string;
  max: string;
  step: string;
  segment?: 'month' | 'day' | 'year';
  lifetime: AbortController;
}

interface ObservedPageTable {
  element: Element;
  frames: readonly Element[];
  current: () => boolean;
}

export interface PageFormReceipt {
  form_observation?: BridgeFormObservation;
  sent?: true;
  submitted?: true;
  submit_attempted?: true;
  form_dialog_closed?: true;
  form_navigation_local?: true;
  form_outcome_watch?: number;
  form_destination?: FormDestination;
}

/** A route to correlate with browser observations. Markup alone supplies no receipt. */
export interface FormDestination {
  kind: 'tab' | 'top' | 'parent' | 'named';
  url: string | null;
  get: boolean;
}

export const isFormDestination = (value: unknown): value is FormDestination => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { kind, url, get } = value as Record<string, unknown>;
  return Object.keys(value).length === 3
    && (kind === 'tab' || kind === 'top' || kind === 'parent' || kind === 'named')
    && (url === null || typeof url === 'string') && typeof get === 'boolean';
};

type FormSubmissionOutcome = 'blocked' | 'attempted' | 'local' | 'started';
type FormNavigationDestination = { url: string; sameDocument: boolean };
type FormNavigateEvent = Event & {
  sourceElement?: Element | null;
  signal?: AbortSignal;
  destination?: FormNavigationDestination;
  downloadRequest?: string | null;
};
type FormNavigation = EventTarget & {
  currentEntry?: { url: string | null } | null;
  transition?: { to?: FormNavigationDestination } | null;
};
type FormNavigationObservation = {
  target: FormNavigation;
  event: FormNavigateEvent;
  destination: FormNavigationDestination;
  previous: FormNavigation['currentEntry'];
  outcome?: 'attempted' | 'local';
  checked: boolean;
  superseded: boolean;
};

/** An interaction check shared by scripts in the same Bridge document world. */
export interface PageInteractionWorld {
  recuedInertOf?: (element: Element) => boolean;
  recuedElementLabel?: (element: Element) => string;
  recuedEmbedWindows?: WeakMap<HTMLEmbedElement, WeakRef<Window>>;
  recuedFrameTarget?: {
    token: string;
    element: WeakRef<Element>;
    inline?: true;
    current: (target: Element) => boolean;
    claim: (token: string, target: Element) => boolean;
  };
  recuedDeferredTextChanges?: WeakMap<HTMLInputElement | HTMLTextAreaElement, string>;
  recuedPendingActivation?: { control: HTMLElement; url: string; started: number };
  recuedHistoryBeforeInputs?: WeakSet<InputEvent>;
  /** D-335 slice Z — the fields Recued typed the owner's secret into: a read shows that they are filled, never with what. */
  recuedTypedSecrets?: WeakSet<Element>;
  recuedMousePositions?: WeakMap<Document, { target: Element; x: number; y: number }>;
  recuedHoverInterest?: WeakMap<Element, AbortController>;
  recuedInterestTargets?: WeakMap<Element, { release(cancelable: boolean): boolean }>;
  recuedObservedFrames?: WeakMap<Element, { doc: Document; url: string; id: string }>;
  recuedTableRefs?: { byRef: Map<string, ObservedPageTable>; byElement: WeakMap<Element, string> };
  recuedPageScrollbars?: import('./page-scrollbars.js').PageScrollbars;
  recuedDatePointFocus?: WeakMap<HTMLInputElement, PageDatePointFocus>;
  recuedScrollButtons?: {
    byRef: Map<string, ObservedPageScrollButton>;
    byHost: WeakMap<HTMLElement, Map<PageScrollButton['direction'], string>>;
    describe(element: Element): readonly PageScrollButtonAction[];
    read(element: Element, point?: { x: number; y: number }): readonly LivePageScrollButton[];
    resolve(button: ObservedPageScrollButton): LivePageScrollButton | undefined;
    focus(button: PageScrollButton, current: () => boolean, pointer?: boolean): boolean;
    settleFocus(button: PageScrollButton, current: () => boolean): Promise<void>;
  };
  recuedScrollButtonFocus?: {
    button: PageScrollButton;
    url: string;
    released: boolean;
    pointer: boolean;
    lifetime: AbortController;
    restoreTabIndex?: () => void;
  };
  recuedScrollMarkers?: {
    byRef: Map<string, PageScrollMarker>;
    byOwner: WeakMap<HTMLElement, string>;
    byColumn: WeakMap<HTMLElement, Map<number, string>>;
    read(element: Element, x: number, y: number): PageScrollMarker | undefined;
    readColumn(element: Element, point: { x: number; y: number }): PageScrollMarker | undefined;
    resolve(marker: PageScrollMarker): PageScrollMarker | undefined;
    describe(element: Element, access?: 'pointer' | 'keyboard'): PageScrollMarkerTarget | undefined;
    focus(marker: PageScrollMarkerTarget, current: () => boolean,
      options?: { previous?: Element | null; pointer?: boolean; release?: boolean }): boolean;
    focusCarrier(carrier: HTMLElement, current: () => boolean, control?: PageScrollMarkerTarget | PageScrollButton): boolean;
    members(scroller: HTMLElement, purpose?: 'navigate' | 'tab'): PageScrollMarkerTarget[] | undefined;
    settleFocus(current: () => boolean): Promise<void>;
    visible(scroller: Element, observedMarker?: PageScrollMarker): PageScrollMarker[];
  };
  recuedMarkerFocus?: {
    marker: PageScrollMarkerTarget;
    url: string;
    left: number;
    top: number;
    activated?: boolean;
    released?: true;
    lifetime?: AbortController;
    restoreTabIndex?: () => void;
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
  recuedFormAttempts?: WeakMap<HTMLFormElement, string>;
  recuedFormRefusal?: (target: Element, guard?: BridgeFormGuard) => string | undefined;
  recuedObserveFormSubmission?: (form: HTMLFormElement, success: 'sent' | 'submitted', guard?: BridgeFormGuard) => () => PageFormReceipt | undefined;
  recuedFormOutcomes?: { next: number; pending: Map<number, { outcome: () => FormSubmissionOutcome | null; release: () => void }> };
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

export type PagePlaybackSample =
  | { playback: BrowserPlaybackObservation; source_epoch: number; source_ready: boolean;
    playback_interval?: { id: number; seconds: number } }
  | { unavailable: true; stale?: true };

type PagePlaybackProbe = (players: readonly BrowserPlaybackTarget[]) => {
  outputs: { url: string; title: string; playback_samples: PagePlaybackSample[] };
};

/** Exactly one key, as the field functions answer (`page-fields.ts`). */
export type PageInspectAnswer =
  | { waiting: { url: string; title: string } }
  | { outputs: { url: string; title: string; html: string; truncated: boolean; loading?: boolean; selector_matches?: number; selected_index?: number;
      structure_complete?: boolean; structure_root?: string; structure_scoped?: boolean; document_response_status?: number } }
  | { outputs: { url: string; title: string; form_data: BridgeFormData; form_controls: BridgeFormControls; control_name?: string;
      only_hidden_inputs_omitted?: true } }
  | { form_scope: 'ambiguous' | 'unavailable' }
  | { outputs: { url: string; title: string; transcript: BridgeMediaTranscript } }
  | { transcript_scope: 'ambiguous' | 'unavailable' }
  | ReturnType<PagePlaybackProbe>
  /** No element matches the selector. */
  | { missing: true }
  /** The selector is not valid CSS. */
  | { invalid: true }
  /** The ref names no element on this page any more. */
  | { stale: true }
  /** The owner client, or a reviewed document whose address changed. */
  | { blocked: true };

/** Poll the already installed native probe without injecting the HTML inspector again. */
export const readObservedPlayback = (players: readonly BrowserPlaybackTarget[], expectedUrl: string): PageInspectAnswer => {
  if (location.href !== expectedUrl || document.documentElement.hasAttribute('data-recued-owner-surface')) return { blocked: true };
  const world = globalThis as typeof globalThis & { recuedPlaybackProbe?: PagePlaybackProbe };
  return world.recuedPlaybackProbe?.(players) ?? { stale: true };
};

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

  const documentResponse = (url: string) => {
    if (!scope.document_response_status || !/^https?:\/\//i.test(url)) return {};
    const entry = globalThis.performance?.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
    // Hash changes keep the same HTTP response. A History API path or query
    // change can name an address the browser never fetched for this document.
    if (!entry || entry.name.split('#', 1)[0] !== url.split('#', 1)[0]) return {};
    const status = entry.responseStatus;
    return Number.isInteger(status) && status >= 200 && status <= 599 ? { document_response_status: status } : {};
  };
  const mediaType = document.contentType;
  if (!when && !preserveStructure && !scope.bind_frames && !scope.playback_players && scope.ref === undefined && scope.selector === undefined
    && scope.data_format === undefined && /^(?:application|text)\/(?:[a-z][\w.+-]*\+)?xml$/i.test(mediaType)) {
    const original = document.body?.querySelector(':scope > div#webkit-xml-viewer-source-xml');
    const header = original?.nextElementSibling;
    const viewer = header?.matches('div.header') ? header.nextElementSibling : null;
    if (original?.childElementCount === 1 && viewer instanceof HTMLElement && viewer.matches('div.pretty-print')) {
      // Chrome renders XML tokens in separate spans. The ordinary HTML outline
      // joins those spans and can lose the space before an attribute. Keep
      // the viewer's text inert and give each rendered line its own outline line.
      const head = '<body data-recued-document-content-type="' + mediaType + '">';
      const tail = '</body>';
      const shown = viewer.innerText;
      const lines = shown.slice(0, limits.max_chars).split('\n');
      let truncated = shown.length > limits.max_chars || viewer.querySelector('.folder-button.open') !== null;
      if (shown.length > limits.max_chars) lines.pop();
      let html = head;
      for (const line of lines) {
        const escaped = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const block = '<pre>' + escaped + '</pre>';
        if (line.length > limits.max_value_chars || html.length + block.length + tail.length > limits.max_chars) {
          truncated = true;
          break;
        }
        html += block;
      }
      const fitsWrapper = head.length + tail.length <= limits.max_chars;
      const source = original.firstElementChild;
      const sitemapNamespace = 'http://www.sitemaps.org/schemas/sitemap/0.9';
      const kind = source?.localName;
      if (!truncated && fitsWrapper && source?.namespaceURI === sitemapNamespace && (kind === 'sitemapindex' || kind === 'urlset')) {
        const locations: string[] = [];
        let complete = true;
        let addressChars = 0;
        const rowName = kind === 'sitemapindex' ? 'sitemap' : 'url';
        for (const row of source.children) {
          if (row.namespaceURI !== sitemapNamespace || row.localName !== rowName) continue;
          const loc = Array.from(row.children).filter(el => el.namespaceURI === sitemapNamespace && el.localName === 'loc');
          const address = loc.length === 1 && !loc[0]!.childElementCount ? loc[0]!.textContent?.trim() : undefined;
          if (!address || address.length > 2_048 || !/^https?:\/\/[^\s\u0000-\u001f\u007f]+$/i.test(address)
            || !URL.canParse(address) || !shown.includes(address)) {
            complete = false;
            continue;
          }
          const url = new URL(address);
          if (url.username || url.password) {
            complete = false;
            continue;
          }
          if (locations.length === 20 || addressChars + address.length > 3_000) {
            complete = false;
            break;
          }
          locations.push(address);
          addressChars += address.length;
        }
        const value = JSON.stringify({ kind, locations, locations_complete: complete })
          .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        const attribute = ' data-recued-sitemap="' + value + '"';
        if (html.length + attribute.length + tail.length <= limits.max_chars) {
          html = head.slice(0, -1) + attribute + html.slice(head.length - 1);
        }
      }
      return { outputs: { url: location.href, title: document.title.slice(0, limits.max_value_chars),
        html: fitsWrapper ? html + tail : '', truncated: truncated || !fitsWrapper,
        ...documentResponse(location.href),
        ...(domReady ? { loading: document.readyState !== 'complete' } : {}) } };
    }
  }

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
  const world = globalThis as typeof globalThis & PageInteractionWorld & { recuedPageRefs?: RefMap;
    recuedPlaybackProbe?: PagePlaybackProbe };
  const refs: RefMap = world.recuedPageRefs ??= { next: 1, byRef: new Map(), byElement: new WeakMap() };
  const refOf = (element: Element) => {
    let ref = refs.byElement.get(element);
    if (ref === undefined) {
      ref = `e${refs.next++}`;
      refs.byElement.set(element, ref);
      refs.byRef.set(ref, element);
    }
    return ref;
  };
  type PlaybackInterval = { id: number; position: number; time: number; seconds: number };
  type PlaybackWitness = { seconds: number; seek: boolean; sourceEpoch: number; interval?: { id: number; seconds: number } };
  const observedNativePlayback = (media: HTMLMediaElement): PlaybackWitness => {
    const playbackWorld = world as typeof world & { recuedMediaPlayback?: WeakMap<HTMLMediaElement, () => PlaybackWitness> };
    const witnesses = playbackWorld.recuedMediaPlayback ??= new WeakMap();
    let read = witnesses.get(media);
    if (read) return read();

    let owner = media.ownerDocument, source = media.currentSrc, sourceObject = media.srcObject;
    let longest = 0, seek = false, sourceEpoch = 0;
    let intervalId = 0;
    let since: PlaybackInterval | undefined;
    let latest: PlaybackInterval | undefined;
    const reset = () => {
      owner = media.ownerDocument;
      source = media.currentSrc;
      sourceObject = media.srcObject;
      sourceEpoch += 1;
      longest = 0;
      seek = false;
      since = undefined;
      latest = undefined;
    };
    const currentSource = () => {
      if (owner !== media.ownerDocument || source !== media.currentSrc || sourceObject !== media.srcObject) reset();
    };
    const sample = () => {
      if (!since || media.seeking || media.playbackRate !== 1) return;
      const position = media.currentTime;
      const advance = position - since.position;
      const elapsed = (performance.now() - since.time) / 1000;
      if (!Number.isFinite(advance) || advance < 0 || advance > elapsed + 0.25) {
        since = undefined;
        latest = undefined;
        return;
      }
      const played = media.played;
      for (let i = 0; i < played.length; i++) {
        if (played.start(i) <= since.position + 0.05 && played.end(i) >= position - 0.05) {
          since.seconds = Math.max(since.seconds, Math.min(advance, elapsed));
          longest = Math.max(longest, since.seconds);
          break;
        }
      }
    };
    const observe = () => {
      currentSource();
      sample();
      if (media.paused || media.seeking || media.ended || media.playbackRate !== 1
        || media.readyState < media.HAVE_FUTURE_DATA || (!source && !sourceObject)) {
        since = undefined;
        return;
      }
      since ??= (latest = { id: ++intervalId, position: media.currentTime, time: performance.now(), seconds: 0 });
    };
    const interrupt = (event: Event) => {
      if (!event.isTrusted) return;
      currentSource();
      if (event.type === 'emptied' || event.type === 'loadstart') {
        reset();
        return;
      }
      if (event.type === 'seeking' || event.type === 'seeked') seek = true;
      else if (event.type !== 'ratechange') sample();
      since = undefined;
    };
    for (const name of ['pause', 'waiting', 'seeking', 'seeked', 'ratechange', 'ended', 'emptied', 'loadstart']) {
      media.addEventListener(name, interrupt);
    }
    for (const name of ['playing', 'timeupdate']) {
      media.addEventListener(name, event => { if (event.isTrusted) observe(); });
    }
    read = () => {
      observe();
      return { seconds: Math.floor(longest * 1_000) / 1_000, seek, sourceEpoch,
        ...(latest ? { interval: { id: latest.id, seconds: Math.floor(latest.seconds * 1_000) / 1_000 } } : {}) };
    };
    witnesses.set(media, read);
    return read();
  };
  const readPlayback = (target: BrowserPlaybackTarget): PagePlaybackSample => {
    let player: Element | undefined;
    if (target.ref !== undefined) {
      player = refs.byRef.get(target.ref);
      if (!player?.isConnected) return { unavailable: true, stale: true };
    } else {
      try {
        const matches = document.querySelectorAll(target.selector);
        if (matches.length !== 1) return { unavailable: true };
        player = matches[0];
      } catch { return { unavailable: true }; }
    }
    if (!(player instanceof HTMLMediaElement) || player.ownerDocument !== document || ariaExcluded(player)
      || !player.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) return { unavailable: true };
    const witness = observedNativePlayback(player);
    const source = player.currentSrc;
    const label = player.getAttribute('aria-label')?.trim();
    const state = player.seeking ? 'seeking' : player.ended ? 'ended' : player.paused ? 'paused'
      : player.readyState < player.HAVE_FUTURE_DATA ? 'buffering' : 'playing';
    const played = player.played;
    const ranges = played.length <= 4
      ? Array.from({ length: played.length }, (_, index): [number, number] => [played.start(index), played.end(index)])
      : undefined;
    return {
      source_epoch: witness.sourceEpoch, source_ready: Boolean(source || player.srcObject) && player.readyState >= player.HAVE_METADATA,
      ...(witness.interval ? { playback_interval: witness.interval } : {}),
      playback: { kind: player.localName === 'video' ? 'video' : 'audio', ref: refOf(player), state,
        position_seconds: Math.max(0, player.currentTime), rate: player.playbackRate,
        observed_continuous_playback_seconds: witness.seconds,
        ...(ranges ? { played_media_ranges: ranges } : {}),
        ...(label ? { label: label.slice(0, 160) } : {}),
        ...(source.length > 0 && source.length <= 256 && !source.startsWith('data:') ? { loaded_source: source } : {}),
        ...(witness.seek ? { observed_seek: true } : {}) } };
  };
  if (scope.playback_players) {
    const probe: PagePlaybackProbe = players => ({ outputs: {
      url: location.href, title: document.title.slice(0, 200), playback_samples: players.map(readPlayback),
    } });
    world.recuedPlaybackProbe = probe;
    return probe(scope.playback_players);
  }
  const buttonCaption = (element: Element): string | undefined => {
    if (element.localName !== 'input' || element.namespaceURI !== 'http://www.w3.org/1999/xhtml'
      || element.hasAttribute('value')) return undefined;
    const type = (element as HTMLInputElement).type;
    return type === 'reset' || type === 'submit' ? limits.native_button_captions?.[type] : undefined;
  };
  refs.buttonCaption = buttonCaption;
  const inertOf = world.recuedInertOf ??= (element: Element): boolean => {
    for (let at: Element | null = element; at !== null;) {
      if (at.hasAttribute('inert')
        || at.ownerDocument.defaultView?.getComputedStyle(at).getPropertyValue('interactivity') === 'inert') return true;
      // A modal escapes inherited inertness within its own document.
      const frame: Element | null = at.ownerDocument.defaultView?.frameElement ?? null;
      at = at.matches('dialog:modal') ? frame : above(at) ?? frame;
    }
    return false;
  };
  const generatedCaption = (content: string): string | undefined => {
    if (content.length > 65_536) return;
    const parts = generatedParts(generatedAlternative(content) ?? content);
    if (parts?.every(part => 'text' in part)) return parts.map(part => part.text).join('').replace(/\s+/g, ' ').trim();
  };
  const selectorInRoot = (element: Element, root: Document | ShadowRoot) => {
    if (element.getRootNode() !== root) return;
    const path: string[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      const parent = node.parentNode as Document | ShadowRoot | Element | null;
      if (!parent) return;
      path.unshift(':nth-child(' + (Array.prototype.indexOf.call(parent.children, node) + 1) + ')');
    }
    const selector = path[0] + ':not(* > *)' + path.slice(1).map(part => ' > ' + part).join('');
    if (root.querySelector(selector) === element) return selector;
  };
  const anchorBoxDeclaration = (name: string) => '{all:initial!important;content:""!important;display:block!important;'
    + 'position:fixed!important;position-anchor:' + name + '!important;left:anchor(left,-9000px)!important;'
    + 'top:anchor(top,-9000px)!important;width:anchor-size(width,0px)!important;height:anchor-size(height,0px)!important;'
    + 'visibility:hidden!important;pointer-events:none!important}';
  const cssLengthIn = (view: Window & typeof globalThis, value: string, extent: number): number => {
    if (value === '0') return 0;
    try {
      const terms = view.CSSNumericValue.parse(value).toSum('px', 'percent').values;
      let result = 0;
      for (const term of terms) {
        if (!(term instanceof view.CSSUnitValue)) return NaN;
        if (term.unit === 'percent') {
          if (term.value !== 0) result += term.value * extent / 100;
        } else result += term.value;
      }
      return result;
    } catch {
      return NaN;
    }
  };
  const size = (raw: string) => /^-?(?:\d+|\d*\.\d+)px$/.test(raw) ? Number.parseFloat(raw) : NaN;
  const borderBoxSize = (layout: CSSStyleDeclaration, dimension: 'width' | 'height') => size(layout[dimension])
    + (layout.boxSizing === 'border-box' ? 0 : (dimension === 'width'
      ? [layout.paddingLeft, layout.paddingRight, layout.borderLeftWidth, layout.borderRightWidth]
      : [layout.paddingTop, layout.paddingBottom, layout.borderTopWidth, layout.borderBottomWidth])
      .reduce((sum, value) => sum + size(value), 0));
  // The computed border preserves subpixels when it accounts for the client inset.
  const clientInset = (border: string, client: number) => {
    const exact = size(border);
    return Math.round(exact) === client ? exact : client;
  };
  const boundsThrough = (matrix: DOMMatrixReadOnly, x: number, y: number, width: number, height: number): DOMRect => {
    const center = matrix.transformPoint({ x: x + width / 2, y: y + height / 2 });
    const w = Math.abs(matrix.a) * width + Math.abs(matrix.c) * height;
    const h = Math.abs(matrix.b) * width + Math.abs(matrix.d) * height;
    return new DOMRect(center.x - w / 2, center.y - h / 2, w, h);
  };
  const pointsBounds = (points: readonly { x: number; y: number }[]) => {
    const xs = points.map(({ x }) => x), ys = points.map(({ y }) => y);
    const left = Math.min(...xs), top = Math.min(...ys);
    return new DOMRect(left, top, Math.max(...xs) - left, Math.max(...ys) - top);
  };
  type ClipPoint = { x: number; y: number };
  const quad = (x: number, y: number, width: number, height: number): ClipPoint[] => [
    { x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height },
  ];
  const clipReferenceBox = (box: string, layout: CSSStyleDeclaration | undefined, width: number, height: number) => {
    if (['border-box', 'stroke-box', 'view-box'].includes(box)) return new DOMRect(0, 0, width, height);
    if (!layout) return;
    if (box === 'margin-box') {
      const x = -size(layout.marginLeft), y = -size(layout.marginTop);
      const outerWidth = width + size(layout.marginRight) - x;
      const outerHeight = height + size(layout.marginBottom) - y;
      if (outerWidth > 0 && outerHeight > 0) return new DOMRect(x, y, outerWidth, outerHeight);
      return;
    }
    if (!['padding-box', 'content-box', 'fill-box'].includes(box)) return;
    const padding = (value: string) => box === 'padding-box' ? 0 : size(value);
    const left = size(layout.borderLeftWidth) + padding(layout.paddingLeft);
    const top = size(layout.borderTopWidth) + padding(layout.paddingTop);
    const right = width - size(layout.borderRightWidth) - padding(layout.paddingRight);
    const bottom = height - size(layout.borderBottomWidth) - padding(layout.paddingBottom);
    if (right > left && bottom > top) return new DOMRect(left, top, right - left, bottom - top);
  };
  const svgClipTransforms = (clip: SVGClipPathElement, css: CSSStyleDeclaration, reference: DOMRect, view: Window & typeof globalThis) => {
    const identity = new view.DOMMatrixReadOnly();
    const normalized = clip.clipPathUnits.animVal === view.SVGUnitTypes.SVG_UNIT_TYPE_OBJECTBOUNDINGBOX;
    const units = normalized ? identity.translate(reference.x, reference.y).scale(reference.width, reference.height) : identity;
    let relativeUnits = units;
    if (normalized && css.transform !== 'none' && css.transformBox === 'view-box'
      && [css.translate, css.rotate, css.scale, css.offsetPath].every(value => value === 'none')) {
      const matrix = new view.DOMMatrixReadOnly(css.transform);
      const [x, y] = css.transformOrigin.split(/\s+/).map(size);
      if (matrix.is2D && Number.isFinite(x) && Number.isFinite(y)) {
        const container = identity.translate(x, y).multiply(matrix).translate(-x!, -y!);
        // The child CTM includes the container transform.
        relativeUnits = container.multiply(units).multiply(container.inverse());
      }
    }
    return { normalized, units, relativeUnits };
  };
  const clipToHalfPlane = (polygon: ClipPoint[], distance: (point: ClipPoint) => number) => {
    const result: ClipPoint[] = [];
    for (let i = 0; i < polygon.length; i++) {
      const current = polygon[i]!, previous = polygon[(i + polygon.length - 1) % polygon.length]!;
      const d = distance(current), prior = distance(previous);
      if ((d >= 0) !== (prior >= 0)) {
        const t = prior / (prior - d);
        result.push({ x: previous.x + (current.x - previous.x) * t, y: previous.y + (current.y - previous.y) * t });
      }
      if (d >= 0) result.push(current);
    }
    return result;
  };
  const clipToProjectedEdge = (polygon: ClipPoint[], a: ClipPoint, b: ClipPoint, inside: ClipPoint) => {
    const side = ({ x, y }: ClipPoint) => (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    const direction = Math.sign(side(inside));
    return direction ? clipToHalfPlane(polygon, point => direction * side(point)) : polygon;
  };
  const overflowClipBox = (element: HTMLElement, layout: CSSStyleDeclaration, width: number, height: number) => {
    const margin = layout.getPropertyValue('overflow-clip-margin').split(/\s+/);
    const extra = margin.map(size).find(Number.isFinite) ?? 0;
    const interval = (horizontal: boolean) => {
      let start = horizontal ? element.clientLeft : element.clientTop;
      let end = start + (horizontal ? element.clientWidth : element.clientHeight);
      if ((horizontal ? layout.overflowX : layout.overflowY) === 'clip') {
        if (margin.includes('border-box')) {
          start = 0;
          end = horizontal ? width : height;
        } else if (margin.includes('content-box')) {
          start += size(horizontal ? layout.paddingLeft : layout.paddingTop);
          end -= size(horizontal ? layout.paddingRight : layout.paddingBottom);
        }
        start -= extra;
        end += extra;
      }
      return [start, end] as const;
    };
    const [x, right] = interval(true), [y, bottom] = interval(false);
    if (right > x && bottom > y) return new DOMRect(x, y, right - x, bottom - y);
  };
  const insetClipBounds = (view: Window & typeof globalThis, value: string, width: number, height: number) => {
    const sides = cssImageList(value.split(' round ')[0]!, ' ').filter(Boolean);
    if (!sides.length || sides.length > 4) return;
    const [top, right = top, bottom = top, left = right] = sides;
    const x = cssLengthIn(view, left!, width), y = cssLengthIn(view, top!, height);
    const endX = width - cssLengthIn(view, right!, width), endY = height - cssLengthIn(view, bottom!, height);
    if (endX > x && endY > y) return new DOMRect(x, y, endX - x, endY - y);
  };
  const projectPoint = (matrix: DOMMatrixReadOnly, point: ClipPoint): ClipPoint | undefined => {
    const { x, y, w } = matrix.transformPoint(point);
    if (w > 0 && [x / w, y / w].every(Number.isFinite)) return { x: x / w, y: y / w };
  };
  const unprojectPoint = (matrix: DOMMatrixReadOnly, { x, y }: ClipPoint): ClipPoint | undefined => {
    // Solve the viewport projection for a point on the local z=0 plane.
    const ax = matrix.m11 - x * matrix.m14, bx = matrix.m21 - x * matrix.m24;
    const ay = matrix.m12 - y * matrix.m14, by = matrix.m22 - y * matrix.m24;
    const cx = x * matrix.m44 - matrix.m41, cy = y * matrix.m44 - matrix.m42;
    const determinant = ax * by - bx * ay;
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-8) return;
    const local = { x: (cx * by - bx * cy) / determinant, y: (ax * cy - cx * ay) / determinant };
    if (projectPoint(matrix, local)) return local;
  };
  const projectedBounds = (matrix: DOMMatrixReadOnly, x: number, y: number, width: number, height: number) => {
    if (matrix.is2D) return boundsThrough(matrix, x, y, width, height);
    const points = quad(x, y, width, height).map(point => projectPoint(matrix, point));
    if (points.every(point => point !== undefined)) return pointsBounds(points);
  };
  const alignBoxProjection = (element: HTMLElement, layout: CSSStyleDeclaration, matrix: DOMMatrixReadOnly,
    view: Window & typeof globalThis) => {
    const bounds = (x: number, y: number, width: number, height: number) => projectedBounds(matrix, x, y, width, height);
    const rect = element.getBoundingClientRect();
    const reference = bounds(0, 0, borderBoxSize(layout, 'width'), borderBoxSize(layout, 'height'));
    if (!reference || ![reference.width, reference.height].every(Number.isFinite)
      || Math.abs(reference.width - rect.width) > .75 || Math.abs(reference.height - rect.height) > .75) return;
    // Align the projected border box to the same element's live viewport bounds.
    const dx = rect.left - reference.left, dy = rect.top - reference.top;
    return {
      matrix: new view.DOMMatrixReadOnly().translate(dx, dy).multiply(matrix),
      bounds: (x: number, y: number, width: number, height: number) => {
        const projected = bounds(x, y, width, height);
        if (projected) return new DOMRect(dx + projected.left, dy + projected.top, projected.width, projected.height);
      },
      point: (point: ClipPoint) => {
        const projected = projectPoint(matrix, point);
        if (projected) return { x: dx + projected.x, y: dy + projected.y };
      },
    };
  };
  const individualRotateScale = (view: Window & typeof globalThis, rotation: string, scale: string) => {
    let angle = 0;
    let axis = [0, 0, 1];
    if (rotation !== 'none') {
      const terms = cssImageList(rotation, ' ').filter(Boolean);
      const value = terms.pop();
      if (!value) return;
      if (terms.length === 1 && /^[xyz]$/.test(terms[0]!)) {
        axis = ['x', 'y', 'z'].map(direction => Number(direction === terms[0]));
      } else if (terms.length === 3) axis = terms.map(Number);
      else if (terms.length) return;
      try { angle = view.CSSNumericValue.parse(value).to('deg').value; } catch { return; }
      if (![angle, ...axis].every(Number.isFinite)) return;
    }
    const scales = scale === 'none' ? [1] : scale.split(/\s+/).map(value =>
      value.endsWith('%') ? Number.parseFloat(value) / 100 : Number(value));
    const [sx, sy = sx, sz = 1] = scales;
    if (![sx, sy, sz].every(Number.isFinite)) return;
    const [x, y, z] = axis;
    return new view.DOMMatrixReadOnly().rotateAxisAngle(x!, y!, z!, angle).scale(sx, sy, sz);
  };
  const planarRotateScale = (view: Window & typeof globalThis, rotation: string, scale: string) => {
    const matrix = individualRotateScale(view, rotation, scale);
    if (matrix?.is2D) return matrix;
  };
  const individualTranslation = (view: Window & typeof globalThis, value: string, width: number, height: number) => {
    if (value === 'none') return { x: 0, y: 0, z: 0 };
    const [left = '', top = '0px', depth = '0px'] = cssImageList(value, ' ', Infinity);
    const x = cssLengthIn(view, left, width), y = cssLengthIn(view, top, height), z = size(depth);
    if ([x, y, z].every(Number.isFinite)) return { x, y, z };
  };
  const planarTranslation = (view: Window & typeof globalThis, value: string, width: number, height: number) => {
    const translation = individualTranslation(view, value, width, height);
    if (translation?.z === 0) return translation;
  };
  const boxTransform = (layout: CSSStyleDeclaration, view: Window & typeof globalThis, onMotionPath = false) => {
    const identity = new view.DOMMatrixReadOnly();
    if (!onMotionPath && layout.offsetPath !== 'none') return;
    if ([layout.transform, layout.translate, layout.rotate, layout.scale].every(value => value === 'none')) return identity;
    const reference = clipReferenceBox(layout.transformBox, layout, borderBoxSize(layout, 'width'), borderBoxSize(layout, 'height'));
    if (!reference) return;
    // The motion path composes the individual transforms in its containing block's frame.
    const translation = individualTranslation(view, onMotionPath ? 'none' : layout.translate, reference.width, reference.height);
    const individual = onMotionPath ? identity : individualRotateScale(view, layout.rotate, layout.scale);
    const [left, top, z = 0] = layout.transformOrigin.split(/\s+/).map(size);
    if (!translation || !individual || ![left, top, z].every(Number.isFinite)) return;
    const x = reference.left + left!, y = reference.top + top!;
    const matrix = layout.transform === 'none' ? identity : new view.DOMMatrixReadOnly(layout.transform);
    return identity.translate(x + translation.x, y + translation.y, z + translation.z)
      .multiply(individual).multiply(matrix).translate(-x, -y, -z);
  };
  const preservesDepth = (layout: CSSStyleDeclaration) => layout.transformStyle === 'preserve-3d'
    && [layout.overflowX, layout.overflowY].every(value => value === 'visible' || value === 'clip')
    && layout.opacity === '1' && layout.filter === 'none' && layout.clip === 'auto' && layout.clipPath === 'none'
    && layout.isolation !== 'isolate' && layout.mixBlendMode === 'normal' && layout.maskImage === 'none'
    && ['', 'none'].includes(layout.getPropertyValue('mask-border-source')) && !/\b(?:paint|content|strict)\b/.test(layout.contain)
    && layout.contentVisibility === 'visible';
  const transformProperties = ['transform', 'translate', 'scale', 'rotate', 'perspective', 'offset-path'];
  const transformed = (value: CSSStyleDeclaration) => transformProperties.some(property => {
    const text = value.getPropertyValue(property);
    return text && text !== 'none';
  }) || value.transformStyle === 'preserve-3d';
  const selectorBranches = (selector: string) => {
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
  const visitActiveStyleRules = (root: Document | ShadowRoot, view: Window & typeof globalThis,
    visit: (selector: string, style: CSSStyleDeclaration, conditional: boolean) => void) => {
    const sheets = new Set<CSSStyleSheet>();
    let unreadable = false;
    const list = (rules: CSSRuleList, parent?: string, conditional = false) => {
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
          visit(selector, rule.style, conditional);
          if (rule.cssRules.length > 0) list(rule.cssRules, selector, conditional);
        } else if ('cssRules' in rule) {
          const known = rule instanceof view.CSSMediaRule || rule instanceof view.CSSSupportsRule
            || rule.constructor.name === 'CSSLayerBlockRule';
          list((rule as CSSGroupingRule).cssRules, parent, conditional || !known);
        }
      }
    };
    const scan = (sheet: CSSStyleSheet) => {
      if (sheets.has(sheet) || sheet.disabled || sheet.media.mediaText && !view.matchMedia(sheet.media.mediaText).matches) return;
      sheets.add(sheet);
      try { list(sheet.cssRules); } catch { unreadable = true; }
    };
    for (const sheet of [...root.styleSheets, ...root.adoptedStyleSheets]) scan(sheet);
    return !unreadable;
  };
  const measuredGeometry = (view: Window & typeof globalThis) => {
    const lengthIn = (value: string, extent: number) => cssLengthIn(view, value, extent);
    const polygonVertices = (value: string, width: number, height: number, outerBounds = false) => {
      const coordinates = cssImageList(value, ',', Infinity);
      const header = coordinates[0] ?? '';
      if (/^(?:evenodd|nonzero)$/.test(header) || outerBounds && /^(?:(?:evenodd|nonzero)\s+)?round\s/.test(header)) {
        coordinates.shift();
      }
      if (coordinates.length < 3) return;
      const vertices: { x: number; y: number }[] = [];
      for (const coordinate of coordinates) {
        const terms = cssImageList(coordinate, ' ').filter(Boolean);
        if (terms.length !== 2) return;
        const x = lengthIn(terms[0]!, width), y = lengthIn(terms[1]!, height);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        vertices.push({ x, y });
      }
      return vertices;
    };
    const shapeClipBounds = (shape: string, width: number, height: number): DOMRect[] => {
      const parsed = /^(circle|ellipse|inset|polygon)\((.*)\)$/.exec(shape);
      if (!parsed) return [];
      const [, kind, body = ''] = parsed;
      if (kind === 'polygon') {
        const vertices = polygonVertices(body, width, height, true);
        return vertices ? [pointsBounds(vertices)] : [];
      }
      if (kind === 'inset') {
        const inset = insetClipBounds(view, body, width, height);
        return inset ? [inset] : [];
      }
      const center = /^(?:(.*?)\s+)?at\s+(.+)$/.exec(body);
      const radii = center ? center[1] ?? '' : body;
      const position = center?.[2] ?? '50% 50%';
      const terms = cssImageList(position, ' ').filter(Boolean);
      if (terms.length !== 2) return [];
      const x = lengthIn(terms[0]!, width), y = lengthIn(terms[1]!, height);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return [];
      const [horizontal = 'closest-side', vertical = horizontal] = cssImageList(radii ?? '', ' ').filter(Boolean);
      const radius = (value: string, extent: number, sides: number[]) => {
        if (value === 'closest-side') return Math.min(...sides);
        if (value === 'farthest-side') return Math.max(...sides);
        return lengthIn(value, extent);
      };
      const rx = kind === 'circle'
        ? radius(horizontal, Math.hypot(width, height) / Math.SQRT2, [x, y, width - x, height - y].map(Math.abs))
        : radius(horizontal, width, [x, width - x].map(Math.abs));
      const ry = kind === 'circle' ? rx : radius(vertical, height, [y, height - y].map(Math.abs));
      if (!(rx > 0) || !(ry > 0)) return [];
      return [new DOMRect(x - rx, y - ry, rx * 2, ry * 2)];
    };
    const pathData = (value: string) => /^path\((?:(?:evenodd|nonzero),\s*)?"([^"]+)"\)(?:\s+[\w-]+)?$/.exec(value)?.[1];
    const shapePath = (value: string, width: number, height: number) => {
      const body = /^shape\((.*)\)(?:\s+[\w-]+)?$/.exec(value)?.[1];
      if (!body) return;
      const [from = '', ...commands] = cssImageList(body, ',', Infinity);
      const origin = /^(?:(?:evenodd|nonzero)\s+)?from\s+(.+)$/.exec(from)?.[1];
      if (!origin || !commands.length) return;
      type Coordinates = [number, number];
      const tokens = (text: string) => cssImageList(text, ' ', Infinity).filter(Boolean);
      const coordinate = (term: string, extent: number) => {
        if (/^(?:left|top|x-start|y-start)$/.test(term)) return 0;
        if (/^(?:right|bottom|x-end|y-end)$/.test(term)) return extent;
        return term === 'center' ? extent / 2 : lengthIn(term, extent);
      };
      const pair = (terms: string[]): Coordinates | undefined => {
        if (terms.length !== 2) return;
        const x = coordinate(terms[0]!, width), y = coordinate(terms[1]!, height);
        if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
      };
      const add = (a: Coordinates, b: Coordinates): Coordinates => [a[0] + b[0], a[1] + b[1]];
      const zero: Coordinates = [0, 0];
      const firstPoint = pair(tokens(origin));
      if (!firstPoint) return;
      let current: Coordinates = firstPoint, start: Coordinates = firstPoint;
      const path = ['M ' + current.join(' ')];
      for (const command of commands) {
        if (command === 'close') {
          path.push('Z');
          current = start;
          continue;
        }
        const [verb, direction, ...operands] = tokens(command);
        if (direction !== 'to' && direction !== 'by') return;
        const relative = direction === 'by';
        const axis = verb === 'hline' ? 0 : verb === 'vline' ? 1 : undefined;
        if (axis !== undefined) {
          if (operands.length !== 1) return;
          const end = coordinate(operands[0]!, axis === 0 ? width : height) + (relative ? current[axis] : 0);
          if (!Number.isFinite(end)) return;
          path.push((axis === 0 ? 'H ' : 'V ') + end);
          current = axis === 0 ? [end, current[1]] : [current[0], end];
          continue;
        }
        const split = operands.findIndex(term => term === 'with' || term === 'of');
        const target = pair(split < 0 ? operands : operands.slice(0, split));
        if (!target) return;
        const end = relative ? add(current, target) : target;
        const tail = split < 0 ? [] : operands.slice(split + 1);
        if ((verb === 'move' || verb === 'line') && split < 0) {
          path.push((verb === 'move' ? 'M ' : 'L ') + end.join(' '));
          if (verb === 'move') start = end;
        } else if (verb === 'arc' && operands[split] === 'of') {
          const flags = tail.findIndex(term => /^(?:cw|ccw|large|small|rotate)$/.test(term));
          const radii = flags < 0 ? tail : tail.slice(0, flags);
          const options = flags < 0 ? [] : tail.slice(flags);
          if (radii.length < 1 || radii.length > 2) return;
          const rx = lengthIn(radii[0]!, radii.length === 1 ? Math.hypot(width, height) / Math.SQRT2 : width);
          const ry = radii.length === 1 ? rx : lengthIn(radii[1]!, height);
          if (!Number.isFinite(rx) || !Number.isFinite(ry)) return;
          let rotation = 0;
          const rotate = options.indexOf('rotate');
          if (rotate >= 0) {
            if (rotate !== options.length - 2) return;
            try { rotation = view.CSSNumericValue.parse(options[rotate + 1]!).to('deg').value; } catch { return; }
            options.splice(rotate);
          }
          if (!Number.isFinite(rotation) || !options.every(term => /^(?:cw|ccw|large|small)$/.test(term))) return;
          path.push('A ' + [Math.abs(rx), Math.abs(ry), rotation, Number(options.includes('large')),
            Number(options.includes('cw')), ...end].join(' '));
        } else if (verb === 'smooth' && split < 0) {
          path.push('T ' + end.join(' '));
        } else if ((verb === 'curve' || verb === 'smooth') && operands[split] === 'with') {
          const slash = tail.indexOf('/');
          if (verb === 'smooth' && slash >= 0) return;
          const controls: Coordinates[] = [];
          for (const words of slash < 0 ? [tail] : [tail.slice(0, slash), tail.slice(slash + 1)]) {
            const anchor = words[2] === 'from' && words.length === 4 ? words[3] : relative ? 'start' : 'origin';
            if (words.length !== 2 && !(words.length === 4 && words[2] === 'from')) return;
            const control = pair(words.slice(0, 2));
            const base = anchor === 'start' ? current : anchor === 'end' ? end : anchor === 'origin' ? zero : undefined;
            if (!control || !base) return;
            controls.push(add(base, control));
          }
          const operation = verb === 'smooth' ? 'S' : controls.length === 1 ? 'Q' : 'C';
          path.push(operation + ' ' + [...controls.flat(), ...end].join(' '));
        } else return;
        current = end;
      }
      return path.join(' ');
    };
    const detachedPath = (data: string) => {
      const path = view.document.createElementNS(SVG_NAMESPACE, 'path');
      path.setAttribute('d', data);
      return path;
    };
    const motionPath = (owner: Element, value: string): { path: SVGGeometryElement; closed: boolean } | undefined => {
      const resource = localSvgResource(owner, value);
      if (resource instanceof view.SVGGeometryElement) {
        const data = resource.localName === 'path'
          ? pathData(view.getComputedStyle(resource).getPropertyValue('d')) ?? resource.getAttribute('d') ?? ''
          : '';
        const closed = /z\s*$/i.test(data) || /^(?:circle|ellipse|polygon|rect)$/.test(resource.localName);
        return { path: resource, closed };
      }
      let data = pathData(value) ?? shapePath(value, NaN, NaN);
      const polygon = /^polygon\((.*)\)(?:\s+[\w-]+)?$/.exec(value);
      if (polygon) {
        // Reference-box-dependent paths are screened before we measure anchors.
        const vertices = polygonVertices(polygon[1]!, 0, 0);
        if (!vertices) return;
        data = 'M ' + vertices.map(({ x, y }) => x + ' ' + y).join(' L ') + ' Z';
      }
      if (!data) {
        const shape = /^(circle|ellipse)\((.*)\)(?:\s+[\w-]+)?$/.exec(value);
        if (!shape) return;
        const radii = cssImageList(shape[2]!.split(' at ')[0]!, ' ').filter(Boolean).map(size);
        const rx = radii[0]!, ry = shape[1] === 'circle' ? rx : radii[1]!;
        if (!Number.isFinite(rx) || !Number.isFinite(ry) || rx < 0 || ry < 0) return;
        data = rx === 0 || ry === 0 ? 'M 0 0' : [
          'M ' + rx + ' 0',
          ...[[0, ry], [-rx, 0], [0, -ry], [rx, 0]].map(([x, y]) => 'A ' + rx + ' ' + ry + ' 0 0 1 ' + x + ' ' + y),
          'Z',
        ].join(' ');
      }
      // Resolve the tangent with Chromium SVG geometry in a detached path.
      return { path: detachedPath(data), closed: /z\s*$/i.test(data) };
    };
    const isBoxPath = (layout: CSSStyleDeclaration) => /^(?:border|padding|content)-box$/.test(layout.offsetPath);
    const boxPathAtStart = (layout: CSSStyleDeclaration) => isBoxPath(layout) && lengthIn(layout.offsetDistance, NaN) === 0;
    type SampledPath = { path: SVGGeometryElement; length: number; position: number };
    const samplePath = ({ path, closed }: { path: SVGGeometryElement; closed: boolean }, offset: string): SampledPath | undefined => {
      const length = path.getTotalLength();
      if (!Number.isFinite(length)) return;
      if (!length) return { path, length, position: 0 };
      const distance = lengthIn(offset, length);
      if (!Number.isFinite(distance)) return;
      const position = closed ? ((distance % length) + length) % length : Math.max(0, Math.min(length, distance));
      return { path, length, position };
    };
    const positionOnBoxPath = (owner: Element, layout: CSSStyleDeclaration, block: HTMLElement | null, units: number) => {
      const css = block && view.getComputedStyle(block);
      const viewport = owner.ownerDocument.documentElement;
      const width = css ? borderBoxSize(css, 'width') : viewport.clientWidth;
      const height = css ? borderBoxSize(css, 'height') : viewport.clientHeight;
      const box = css ? clipReferenceBox(layout.offsetPath, css, width, height) : new DOMRect(0, 0, width, height);
      if (!box) return;
      const radii = (css
        ? [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomRightRadius, css.borderBottomLeftRadius]
        : ['0', '0', '0', '0'])
        .map(value => {
          const [x = '', y = x] = cssImageList(value, ' ');
          return { x: lengthIn(x, box.width), y: lengthIn(y, box.height) };
        });
      if (!radii.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) return;
      const [tl, tr, br, bl] = radii as [ClipPoint, ClipPoint, ClipPoint, ClipPoint];
      const scale = Math.min(1, box.width / (tl.x + tr.x), box.width / (bl.x + br.x),
        box.height / (tl.y + bl.y), box.height / (tr.y + br.y));
      const dx = css && block ? clientInset(css.borderLeftWidth, block.clientLeft) : 0;
      const dy = css && block ? clientInset(css.borderTopWidth, block.clientTop) : 0;
      const left = (box.x - dx) / units, top = (box.y - dy) / units;
      const factor = scale / units;
      const right = left + box.width / units, bottom = top + box.height / units;
      const arc = (r: ClipPoint, x: number, y: number) => r.x && r.y
        ? 'A ' + [r.x * factor, r.y * factor, 0, 0, 1, x, y].join(' ') : 'L ' + x + ' ' + y;
      if (boxPathAtStart(layout)) return { point: { x: (box.x + tl.x * scale - dx) / units, y: top } };
      const path = detachedPath([
        'M ' + (left + tl.x * factor) + ' ' + top,
        'H ' + (right - tr.x * factor), arc(tr, right, top + tr.y * factor),
        'V ' + (bottom - br.y * factor), arc(br, right - br.x * factor, bottom),
        'H ' + (left + bl.x * factor), arc(bl, left, bottom - bl.y * factor),
        'V ' + (top + tl.y * factor), arc(tl, left + tl.x * factor, top), 'Z',
      ].join(' '));
      const sample = samplePath({ path, closed: true }, layout.offsetDistance);
      if (sample) return { point: path.getPointAtLength(sample.position), sample };
    };
    const motionRotation = (owner: Element, layout: CSSStyleDeclaration, at?: SampledPath): number | undefined => {
      if (!layout.offsetPath || layout.offsetPath === 'none') return 0;
      const [mode, extra] = layout.offsetRotate.split(/\s+/);
      const followsPath = mode === 'auto' || mode === 'reverse';
      try {
        const angle = view.CSSNumericValue.parse((followsPath ? extra : mode) ?? '0deg').to('deg').value
          + (mode === 'reverse' ? 180 : 0);
        if (!followsPath) return angle;
        const ray = /^ray\(([^\s)]+)/.exec(layout.offsetPath);
        if (ray) return angle + view.CSSNumericValue.parse(ray[1]!).to('deg').value - 90;
        // A box perimeter starts on its top edge and runs toward the right.
        if (boxPathAtStart(layout)) return angle;
        const geometry = at ? undefined : motionPath(owner, layout.offsetPath);
        const sample = at ?? (geometry && samplePath(geometry, layout.offsetDistance));
        if (!sample) return;
        const { path, length, position } = sample;
        if (!length) return angle;
        const step = Math.min(.125, length / 512);
        let a = path.getPointAtLength(Math.max(0, position - step));
        let b = path.getPointAtLength(Math.min(length, position + step));
        if (position > 0 && position < length) {
          const at = path.getPointAtLength(position);
          const inX = at.x - a.x, inY = at.y - a.y;
          const outX = b.x - at.x, outY = b.y - at.y;
          const dot = inX * outX + inY * outY;
          if (dot < .99 * Math.hypot(inX, inY) * Math.hypot(outX, outY)) {
            // Chromium follows the incoming segment at a sharp join. A
            // narrow sample also avoids averaging across a nearby corner.
            const near = path.getPointAtLength(Math.max(0, position - step / 64));
            if (near.x !== at.x || near.y !== at.y) {
              a = near;
              b = at;
            }
          }
        }
        if (a.x === b.x && a.y === b.y) return;
        return angle + Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
      } catch {
        return;
      }
    };
    const localTransform = (element: Element, layout: CSSStyleDeclaration, ownBorderBox = false): DOMMatrixReadOnly | undefined => {
      const identity = new view.DOMMatrixReadOnly();
      if (!transformed(layout)) return identity;
      if (layout.perspective !== 'none' && !ownBorderBox) return;
      const individual = planarRotateScale(view, layout.rotate, layout.scale);
      if (!individual) return;
      const motion = motionRotation(element, layout);
      if (motion === undefined) return;
      const matrix = layout.transform === 'none' ? identity : new view.DOMMatrixReadOnly(layout.transform);
      if (!matrix.is2D) return;
      // Translation and transform origins are recovered from the live bounds.
      const planar = new view.DOMMatrixReadOnly([matrix.a, matrix.b, matrix.c, matrix.d, 0, 0]);
      return individual.rotate(motion).multiply(planar);
    };
    const linearTransform = (owner: Element | null, planarPerspective = false): DOMMatrixReadOnly | undefined => {
      let result: DOMMatrixReadOnly = new view.DOMMatrixReadOnly();
      for (let ancestor: Element | null = owner; ancestor; ancestor = above(ancestor)) {
        const layout = view.getComputedStyle(ancestor);
        if (layout.display === 'contents' || !transformed(layout)) continue;
        if (planarPerspective && !planarTranslation(view, layout.translate, 0, 0)) return;
        const local = localTransform(ancestor, layout, planarPerspective);
        if (!local) return;
        result = local.multiply(result);
      }
      return result;
    };
    const layoutOffsetInParent = (element: HTMLElement, layout: CSSStyleDeclaration, parent: HTMLElement,
      css: CSSStyleDeclaration, units: number) => {
      const body = parent === view.document.body;
      // Chromium's offset for the body does not subtract its border.
      let x = (body ? 0 : clientInset(css.borderLeftWidth, parent.clientLeft)) + element.offsetLeft * units;
      let y = (body ? 0 : clientInset(css.borderTopWidth, parent.clientTop)) + element.offsetTop * units;
      if (body && css.position === 'static' && layout.position !== 'absolute' && layout.position !== 'fixed') {
        // An in-flow child's offset against a static body also includes the body's layout position.
        if (transformed(view.getComputedStyle(view.document.documentElement))) return;
        const local = boxTransform(css, view);
        if (!local?.is2D) return;
        const w = borderBoxSize(css, 'width'), h = borderBoxSize(css, 'height');
        if (![w, h].every(Number.isFinite)) return;
        const zoom = parent.currentCSSZoom;
        const transformedBody = boundsThrough(new view.DOMMatrixReadOnly().scale(zoom).multiply(local), 0, 0, w, h);
        const rect = parent.getBoundingClientRect();
        x -= (rect.left + view.scrollX - transformedBody.left) / zoom;
        y -= (rect.top + view.scrollY - transformedBody.top) / zoom;
      }
      return { x, y };
    };
    const perspectiveTransform = (element: HTMLElement, layout: CSSStyleDeclaration, zoom: number, nesting = 0):
      DOMMatrixReadOnly | undefined => {
      const transform = boxTransform(layout, view);
      if (!transform || nesting >= 16) return;
      let parent = above(element);
      while (parent && view.getComputedStyle(parent).display === 'contents') parent = above(parent);
      if (parent instanceof view.HTMLElement && element.offsetParent === parent) {
        const css = view.getComputedStyle(parent);
        const preserve = preservesDepth(css);
        if (transformed(css)) {
          const parentZoom = parent.currentCSSZoom;
          if (!(parentZoom > 0) || !Number.isFinite(parentZoom)) return;
          const matrix = linearTransform(parent, true)?.scale(parentZoom) ?? perspectiveTransform(parent, css, parentZoom, nesting + 1);
          const outer = matrix && alignBoxProjection(parent, css, matrix, view);
          if (!outer) return;
          const units = zoom / parentZoom;
          const start = layoutOffsetInParent(element, layout, parent, css, units);
          if (!start) return;
          const scrollingViewport = parent === view.document.scrollingElement;
          const left = start.x - (scrollingViewport ? 0 : parent.scrollLeft);
          const top = start.y - (scrollingViewport ? 0 : parent.scrollTop);
          let placement = new view.DOMMatrixReadOnly().translate(left, top).scale(units).multiply(transform);
          if (css.perspective !== 'none') {
            const depth = size(css.perspective), [x, y] = css.perspectiveOrigin.split(/\s+/).map(size);
            if (![x, y, depth].every(Number.isFinite) || depth < 0) return;
            const perspective = new view.DOMMatrix();
            perspective.m34 = -1 / Math.max(1, depth);
            placement = new view.DOMMatrixReadOnly().translate(x!, y!).multiply(perspective).translate(-x!, -y!).multiply(placement);
          }
          // Keep depth through a shared 3D context and flatten at the parent's paint plane.
          const parentPlane = preserve ? outer.matrix : outer.matrix.scale(1, 1, 0);
          return parentPlane.multiply(placement);
        }
      }
      const outer = linearTransform(parent);
      return outer?.scale(zoom).multiply(transform);
    };
    const alignElementProjection = (element: HTMLElement, layout: CSSStyleDeclaration, affine?: DOMMatrixReadOnly) => {
      const zoom = element.currentCSSZoom;
      if (!Number.isFinite(zoom) || zoom <= 0) return;
      const matrix = affine?.scale(zoom) ?? perspectiveTransform(element, layout, zoom);
      if (matrix) return alignBoxProjection(element, layout, matrix, view);
    };
    const projectBoxPath = (element: HTMLElement, layout: CSSStyleDeclaration) => {
      if (!isBoxPath(layout) || layout.offsetPosition !== 'normal' || !['view-box', 'border-box'].includes(layout.transformBox)) return;
      const individual = individualRotateScale(view, layout.rotate, layout.scale);
      const transform = boxTransform(layout, view, true);
      const width = borderBoxSize(layout, 'width'), height = borderBoxSize(layout, 'height');
      const translate = individualTranslation(view, layout.translate, width, height);
      if (!transform || !translate || !individual) return;
      // Motion-path reference boxes use the layout containing block. On Chromium,
      // the CSSOM bounds of an element on a box path can omit its path distance.
      let reference = above(element);
      if (layout.position === 'absolute' || layout.position === 'fixed') reference = element.offsetParent;
      else while (reference && /^(?:contents|inline)$/.test(view.getComputedStyle(reference).display)) reference = above(reference);
      if (reference && (!(reference instanceof view.HTMLElement) || reference.getClientRects().length !== 1)) return;
      const zoom = element.currentCSSZoom;
      const units = zoom / (reference?.currentCSSZoom ?? 1);
      if (!(units > 0) || !Number.isFinite(units)) return;
      const position = positionOnBoxPath(element, layout, reference, units);
      const angle = position && motionRotation(element, layout, position.sample);
      const anchor = layout.offsetAnchor === 'auto' ? layout.transformOrigin : layout.offsetAnchor;
      const [x = '', y = ''] = cssImageList(anchor, ' ');
      const ax = lengthIn(x, width), ay = lengthIn(y, height);
      if (!position || angle === undefined || ![ax, ay].every(Number.isFinite)) return;
      const referenceStyle = reference && view.getComputedStyle(reference);
      const basis = reference && referenceStyle
        ? alignElementProjection(reference, referenceStyle, linearTransform(reference, true))?.matrix
        : new view.DOMMatrixReadOnly();
      if (!basis?.is2D) return;
      const dx = reference && referenceStyle ? clientInset(referenceStyle.borderLeftWidth, reference.clientLeft) : 0;
      const dy = reference && referenceStyle ? clientInset(referenceStyle.borderTopWidth, reference.clientTop) : 0;
      const scrollsWithViewport = reference === element.ownerDocument.scrollingElement;
      const frame = basis.translate(dx - (scrollsWithViewport ? 0 : reference?.scrollLeft ?? 0),
        dy - (scrollsWithViewport ? 0 : reference?.scrollTop ?? 0)).scale(units);
      let posed = frame.translate(position.point.x + translate.x, position.point.y + translate.y, translate.z);
      if (!individual.isIdentity) {
        if (!reference || !referenceStyle) return;
        const offsetParent = element.offsetParent;
        const start = offsetParent === reference ? layoutOffsetInParent(element, layout, reference, referenceStyle, units)
          // A static containing block can share an offset parent with its in-flow child.
          : offsetParent && offsetParent === reference.offsetParent ? {
            x: element.offsetLeft * units - reference.offsetLeft,
            y: element.offsetTop * units - reference.offsetTop,
          } : undefined;
        const [ox, oy, oz = 0] = layout.transformOrigin.split(/\s+/).map(size);
        if (!start || ![ox, oy, oz].every(Number.isFinite)) return;
        const x = (start.x - dx) / units + ox!, y = (start.y - dy) / units + oy!;
        // Rotate and scale around the layout origin before applying the path's displacement.
        posed = frame.translate(x + translate.x, y + translate.y, oz + translate.z).multiply(individual)
          .translate(position.point.x - x, position.point.y - y, -oz);
      }
      return posed.rotate(angle).translate(-ax, -ay).multiply(transform);
    };
    return { lengthIn, polygonVertices, shapeClipBounds, pathData, shapePath, detachedPath, isBoxPath, boxPathAtStart, samplePath,
      positionOnBoxPath, projectBoxPath,
      motionRotation, localTransform, linearTransform, alignElementProjection };
  };
  const scrollableOverflow = (overflow: string) => /^(?:auto|scroll|hidden)$/.test(overflow);
  const scrollButtons = world.recuedScrollButtons ??= {
    byRef: new Map(), byHost: new WeakMap(), describe: () => [], read: () => [], resolve: () => undefined,
    focus: () => false, settleFocus: async () => {},
  };
  for (const [ref, button] of scrollButtons.byRef) {
    if (!button.host.isConnected) scrollButtons.byRef.delete(ref);
  }
  type ScrollButtonRule = {
    direction: string; state: string; style: CSSStyleDeclaration; conditional: boolean; selector: string;
  };
  type ScrollButtonStyles = WeakMap<Document | ShadowRoot, ScrollButtonRule[] | null>;
  const scrollButtonRulesIn = (root: Document | ShadowRoot, view: Window & typeof globalThis) => {
    const rules: ScrollButtonRule[] = [];
    const complete = visitActiveStyleRules(root, view, (selector, style, conditional) => {
      if (!selector.includes('::scroll-button(')) return;
      for (const branch of selectorBranches(selector)) {
        const match = /^(.*?)::scroll-button\(([-\w]+|\*)\)(.*)$/i.exec(branch.trim());
        if (match) rules.push({
          selector: match[1]!.trim(), direction: match[2]!.toLowerCase(), state: match[3]!.trim(), style, conditional,
        });
      }
    });
    return complete ? rules : null;
  };
  const readScrollButtons = (
    element: Element, pointer: boolean, point?: { x: number; y: number }, observed?: ObservedPageScrollButton,
    snapshot?: ScrollButtonStyles,
  ): (PageScrollButtonAction & Pick<LivePageScrollButton, 'hitPoint' | 'visibleFraction'> & { rect?: DOMRect })[] | undefined => {
    const view = element.ownerDocument.defaultView;
    if (!view || !(element instanceof view.HTMLElement) || !element.isConnected
      || element.closest('[aria-hidden="true"],[aria-disabled="true"],dialog:not([open]),a[href],button,label,summary')
      || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true })
      || element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight || inertOf(element)
      || !view.CSS.supports('selector(::scroll-button(right))')) return;
    const host = element as HTMLElement;
    const style = view.getComputedStyle(host);
    if (!(scrollableOverflow(style.overflowX) && host.scrollWidth > host.clientWidth)
      && !(scrollableOverflow(style.overflowY) && host.scrollHeight > host.clientHeight)) return;
    const pseudo = view.getComputedStyle(host, '::scroll-button(right)');
    const drawn = pseudo.display !== 'none' && pseudo.visibility === 'visible' && pseudo.opacity !== '0';
    let counterScopes: ReturnType<typeof scrollButtonCounterScopes> | false;
    let styleRules: CounterStyleCache | undefined;
    // Null denotes generated content with no text and no authored alternative.
    const buttonCaption = (content: string): string | null | undefined => {
      const alternative = generatedAlternative(content);
      if (alternative !== undefined) {
        const parts = generatedParts(alternative);
        if (!parts) return;
        let text = '';
        for (const part of parts) {
          if ('text' in part) { text += part.text; continue; }
          if (!('counter' in part)) return;
          counterScopes ??= scrollButtonCounterScopes(host) ?? false;
          if (!counterScopes) return;
          styleRules ??= new WeakMap();
          const before = renderedCounter(host, part, counterScopes.before.get(part.counter) ?? [0], styleRules);
          const entered = renderedCounter(host, part, counterScopes.entered.get(part.counter) ?? [0], styleRules);
          if (before === undefined || before !== entered) return;
          text += before;
        }
        return text.replace(/\s+/g, ' ').trim();
      }
      const caption = generatedCaption(content);
      if (caption) return caption;
      const parts = cssImageList(content, ' ');
      if (!parts.length) return;
      const image = /^(?:url|(?:-webkit-)?(?:image-set|cross-fade)|image|paint|element|(?:repeating-)?(?:linear|radial|conic)-gradient)\(/i;
      let text = '';
      for (const part of parts) {
        if (image.test(part) && view.CSS.supports('background-image', part)) continue;
        const generated = generatedParts(part);
        if (!generated || generated.some(item => 'quote' in item)) return;
        // Chromium exposes painted strings in the name. Painted counters
        // only contribute when the author uses them in the alternative.
        for (const item of generated) if ('text' in item) text += item.text;
      }
      return text ? text.replace(/\s+/g, ' ').trim() : null;
    };
    const label = buttonCaption(pseudo.content);
    const missingCaption = /^(?:none|normal)$/.test(pseudo.content);
    if (label === undefined && !missingCaption || label === '' || label && label.length > 200) return;

    // This Chromium build resolves computed style to the first generated
    // scroll button for every direction. Only that style has pointer geometry.
    const rulesForButtons: ScrollButtonRule[] = [];
    const root = host.getRootNode() as Document | ShadowRoot;
    let rules = snapshot?.get(root);
    if (rules === undefined) {
      rules = scrollButtonRulesIn(root, view);
      snapshot?.set(root, rules);
    }
    if (!rules?.length) return;
    for (const rule of rules) {
      try {
        if (host.matches(rule.selector || '*')) rulesForButtons.push(rule);
      } catch { /* CSSOM may expose an unsupported selector. */ }
    }
    const inlineHorizontal = style.writingMode === 'horizontal-tb';
    const inlineReverse = (style.direction === 'rtl') !== (style.writingMode === 'sideways-lr');
    const blockReverse = !inlineHorizontal && style.writingMode.endsWith('-rl');
    const inline: PageScrollButton['direction'][] = inlineHorizontal ? (inlineReverse ? ['right', 'left'] : ['left', 'right'])
      : (inlineReverse ? ['down', 'up'] : ['up', 'down']);
    const block: PageScrollButton['direction'][] = inlineHorizontal ? ['up', 'down'] : blockReverse ? ['right', 'left'] : ['left', 'right'];
    const logical = { 'inline-start': inline[0], 'inline-end': inline[1], 'block-start': block[0], 'block-end': block[1] };
    const physical = (name: string) => logical[name as keyof typeof logical] ?? name;
    const actionFor = (name: string, label: string | null): PageScrollButtonAction | undefined => {
      const resolved = physical(name);
      if (!['left', 'right', 'up', 'down'].includes(resolved)) return;
      const direction = resolved as PageScrollButton['direction'];
      const horizontal = direction === 'left' || direction === 'right';
      if (!scrollableOverflow(horizontal ? style.overflowX : style.overflowY)) return;
      const extent = horizontal ? host.clientWidth : host.clientHeight;
      const maximum = (horizontal ? host.scrollWidth : host.scrollHeight) - extent;
      if (extent <= 0 || maximum <= 0) return;
      const inInlineAxis = horizontal === inlineHorizontal;
      const reverseFlex = style.display.includes('flex') && style.flexDirection === (inInlineAxis ? 'row-reverse' : 'column-reverse');
      const reversed = (inInlineAxis ? inlineReverse : blockReverse) !== reverseFlex;
      const offset = horizontal ? host.scrollLeft : host.scrollTop;
      const forward = direction === 'right' || direction === 'down';
      const enabled = forward ? offset < (reversed ? 0 : maximum) - 0.5 : offset > (reversed ? -maximum : 0) + 0.5;
      const padding = (value: string) => value.endsWith('%') ? (Number.parseFloat(value) || 0) * extent / 100 : size(value) || 0;
      const startPadding = horizontal ? style.scrollPaddingLeft : style.scrollPaddingTop;
      const endPadding = horizontal ? style.scrollPaddingRight : style.scrollPaddingBottom;
      const distance = Math.max(1, Math.floor((extent - padding(startPadding) - padding(endPadding)) * 0.875));
      return { host, direction, label: label ?? 'Scroll ' + direction, enabled, horizontal, delta: forward ? distance : -distance };
    };
    const generated = rulesForButtons.filter(rule => rule.style.content && !/^(?:none|normal)$/.test(rule.style.content));
    const directions = new Set(generated.map(rule => physical(rule.direction)));
    const rulesFor = (direction: string) => rulesForButtons.filter(rule => rule.direction === '*' || physical(rule.direction) === direction);
    const layoutProperties = ['content', 'display'] as const;
    type LayoutProperty = typeof layoutProperties[number];
    type LayoutRules = Record<LayoutProperty, ScrollButtonRule | undefined>;
    const resolveLayoutRules = (rules: typeof rulesForButtons): LayoutRules | undefined => {
      const declarations = rules.filter(({ style }) => layoutProperties.some(property => style[property]));
      if (!layoutProperties.some(property => {
        const values = new Set(declarations.map(({ style }) => style[property]).filter(Boolean));
        return values.has('none') || values.size > 1;
      })) return;
      // Use the browser's specificity and priority for plain authored rules.
      // Other cascade contexts and generated-control states need their own proof.
      if (rules.some(({ style }) => style.getPropertyValue('all')
        || [...style].some(property => /^(?:animation|transition)(?:-|$)/.test(property)))) return;
      if (declarations.some(({ conditional, state, style }) => {
        const rule = style.parentRule, sheet = rule?.parentStyleSheet;
        return conditional || state || !rule || rule.parentRule || !sheet || sheet.ownerRule
          || [...sheet.cssRules].some(rule => rule.type === view.CSSRule.NAMESPACE_RULE);
      })) return;
      const target = selectorInRoot(host, root);
      if (!target) return;
      const token = '--recued-scroll-button-layout-' + view.crypto.getRandomValues(new Uint32Array(2)).join('-');
      const probe = new view.CSSStyleSheet();
      probe.replaceSync(declarations.map(({ selector, style }, index) => {
        const flags = layoutProperties.filter(property => style[property]).map(property =>
          token + '-' + property + ':' + (index + 1)
          + (style.getPropertyPriority(property) ? '!important' : '') + ';').join('');
        return target + ':is(' + (selector || '*') + '){' + flags + '}';
      }).join(''));
      if (probe.cssRules.length !== declarations.length) return;
      const sheets = [...root.adoptedStyleSheets];
      try {
        root.adoptedStyleSheets = [...sheets, probe];
        const rendering = view.getComputedStyle(host);
        const winner = (property: LayoutProperty) =>
          declarations[Number(rendering.getPropertyValue(token + '-' + property)) - 1];
        return { content: winner('content'), display: winner('display') };
      } finally {
        root.adoptedStyleSheets = sheets;
      }
    };
    const layoutByDirection = new Map<string, LayoutRules>();
    const suppressedDirections = new Set<string>();
    if (directions.size > 1) {
      for (const direction of directions) {
        const layout = resolveLayoutRules(rulesFor(direction));
        if (!layout) continue;
        layoutByDirection.set(direction, layout);
        if (layout.content?.style.content === 'none' || layout.display?.style.display === 'none') suppressedDirections.add(direction);
      }
    }
    const contentCanWin = (rule: ScrollButtonRule) => {
      const winner = layoutByDirection.get(physical(rule.direction))?.content;
      return !winner || rule === winner;
    };
    // Computed content can expand a URL or attr() and join authored strings.
    // An unresolved declaration can still supply the sampled caption.
    const authored = rulesForButtons.filter(rule => rule.style.content === pseudo.content
      && /^(?::[-\w]+)*$/.test(rule.state) && contentCanWin(rule));
    const painted = generatedParts(pseudo.content);
    const candidates = new Set(label !== null && authored.length && painted?.every(part => 'text' in part)
      ? authored.map(({ direction }) => physical(direction))
      : generated.filter(contentCanWin).flatMap(rule => {
        const caption = buttonCaption(rule.style.content);
        return caption === undefined || caption === label ? [physical(rule.direction)] : [];
      }));
    const computed = candidates.size === 1 && label !== undefined ? actionFor([...candidates][0]!, label) : undefined;
    // CSSOM can keep sampling an absent pseudo-element while another direction is rendered.
    const absentSample = suppressedDirections.size > 0 && missingCaption;
    if (label === undefined && !absentSample) return;
    const isInsetPosition = (position: string) => position === 'absolute' || position === 'fixed';
    const declaredPositions = (rules: typeof rulesForButtons) => rules.map(rule => rule.style.position).filter(Boolean);
    const authoredCaption = (direction: string, rules: typeof rulesForButtons) => {
      let content = layoutByDirection.get(direction)?.content?.style.content;
      if (!content) {
        const contents = new Set(rules.filter(rule => !rule.state && !rule.conditional && rule.style.content)
          .map(rule => rule.style.content));
        if (contents.size !== 1) return;
        content = [...contents][0]!;
      }
      const caption = buttonCaption(content);
      if (caption === null || caption && caption.length <= 200) return { content, caption };
    };
    const describe = (): PageScrollButtonAction[] | undefined => {
      if (directions.size === 1) {
        // A keyboard continuation can still start at a disabled pseudo-element
        // whose disabled style makes it invisible.
        return computed && (drawn || !pointer && !computed.enabled) ? [computed] : undefined;
      }
      if (!computed && label !== null && !absentSample
        || [...directions].some(direction => !['left', 'right', 'up', 'down'].includes(direction))) return;
      const actions: PageScrollButtonAction[] = [];
      for (const direction of [block[0]!, ...inline, block[1]!]) {
        if (!directions.has(direction) || suppressedDirections.has(direction)) continue;
        const rules = rulesFor(direction);
        // Require consistent, literal authored captions and visibility.
        // CSSOM cannot expose another button's computed cascade in Chromium.
        const authored = authoredCaption(direction, rules);
        if (!authored) return;
        const { content, caption } = authored;
        const action = actionFor(direction, caption);
        if (!action) continue;
        const display = new Set<boolean>(), visibility = new Set<boolean>(), opacity = new Set<boolean>();
        const layout = layoutByDirection.get(direction);
        for (const rule of rules) {
          const { state, style, conditional } = rule;
          const contentValue = !layout?.content || layout.content === rule ? style.content : '';
          const displayValue = !layout?.display || layout.display === rule ? style.display : '';
          const affectsRendering = contentValue || displayValue || style.visibility || style.opacity || style.getPropertyValue('all');
          if (!affectsRendering) continue;
          const expectedState = action.enabled ? ':enabled' : ':disabled';
          if ((state === ':enabled' || state === ':disabled') && state !== expectedState) continue;
          if (conditional || state && state !== expectedState || contentValue && contentValue !== content
            || style.getPropertyValue('all') || style.opacity && !Number.isFinite(Number(style.opacity))
            || /[()]|^(?:inherit|initial|unset|revert(?:-layer)?)$/.test(displayValue)
            || style.visibility && !/^(?:visible|hidden|collapse)$/.test(style.visibility)) return;
          if (displayValue) display.add(['none', 'contents'].includes(displayValue));
          if (style.visibility) visibility.add(style.visibility !== 'visible');
          if (style.opacity) opacity.add(Number(style.opacity) === 0);
        }
        const rendering = [display, visibility, opacity];
        if (rendering.some(values => values.size > 1)) return;
        const hidden = rendering.some(values => values.has(true));
        if (pointer && !action.enabled && rules.some(({ state, style }) =>
          state === ':disabled' && ['none', 'contents'].includes(style.display))) {
          // A disabled in-flow sibling can re-enter layout during the press and move the button.
          const positions = declaredPositions(rules);
          if (positions.length === 0 || positions.some(position => !isInsetPosition(position))) return;
        }
        if (!hidden || !pointer && !action.enabled) actions.push(action);
      }
      return actions;
    };
    if (!pointer) return describe();
    if (!computed && label !== null && !absentSample) return;
    const sampleCanHit = drawn && pseudo.pointerEvents !== 'none';
    if (!sampleCanHit && directions.size <= 1) return;

    const clipped = (layout: CSSStyleDeclaration) => layout.clipPath && layout.clipPath !== 'none';
    const referenceDependentPath = (layout: CSSStyleDeclaration) => {
      const path = layout.offsetPath;
      if (!path || path === 'none') return false;
      if (/^(?:(?:content|padding|border|fill|stroke|view)-box$|(?:inset|rect|xywh|ray)\()/.test(path)) return true;
      if (!/^(?:circle|ellipse|polygon|shape)\(/.test(path)) return false;
      return path.includes('%') || layout.offsetPosition.includes('%')
        || /^(?:circle|ellipse)\(/.test(path) && (!path.includes(' at ') || /\b(?:closest|farthest)-side\b/.test(path));
    };
    // An anchor probe can cause Chromium to resolve these paths against a
    // different reference box, moving the control during inspection.
    let referencePath = referenceDependentPath(style) || referenceDependentPath(pseudo)
      || rulesForButtons.some(rule => referenceDependentPath(rule.style));
    const anchor = pseudo.getPropertyValue('position-anchor');
    const positionArea = pseudo.getPropertyValue('position-area');
    // The normal initial value behaves as none when there is no position area.
    const simplePlacement = ['', 'none'].includes(anchor)
      || ['auto', 'normal'].includes(anchor) && ['', 'none'].includes(positionArea);
    const positionedByInsets = isInsetPosition(pseudo.position);
    const differentPosition = (direction: string) => {
      const positions = declaredPositions(rulesFor(direction));
      return positions.length === 0 || positions.some(position => position !== pseudo.position);
    };
    const fixed = pseudo.position === 'fixed';
    const positionContainment = /(?:^| )(?:layout|paint|content|strict)(?: |$)/;
    const zoomed = (layout: CSSStyleDeclaration) => Number(layout.zoom || 1) !== 1;
    const fixedHints = new Set([...transformProperties, 'transform-style', 'offset-position', 'contain']);
    const placementContext = (element: Element, layout: CSSStyleDeclaration) => {
      const hinted = layout.willChange !== 'auto';
      const hints = hinted ? layout.willChange.split(',').map(property => property.trim().toLowerCase()) : [];
      const transform = transformed(layout);
      const filtered = layout.filter !== 'none' || layout.backdropFilter !== 'none'
        || hints.includes('filter') || hints.includes('backdrop-filter');
      const contained = positionContainment.test(layout.contain) || layout.contentVisibility !== 'visible';
      const scaled = zoomed(layout);
      // A filter on the document element leaves fixed positioning in the viewport.
      const fixedBlock = transform || contained || hints.some(property => fixedHints.has(property))
        || filtered && element !== element.ownerDocument.documentElement;
      return { transform, scaled, fixedBlock, measure: fixedBlock || filtered || scaled
        || hinted || layout.containerType !== 'normal' };
    };
    // Some Chromium versions expose an untransformed style for a transformed button.
    let usesTransform = transformed(pseudo) || rulesForButtons.some(rule => transformed(rule.style));
    const clipElements: Element[] = clipped(style) ? [host] : [];
    const overflowClips: { element: HTMLElement; layout: CSSStyleDeclaration }[] = [];
    let usesClipping = clipElements.length > 0 || Boolean(clipped(pseudo)) || rulesForButtons.some(rule => clipped(rule.style));
    const hostContext = placementContext(host, style);
    let contextualPlacement = hostContext.measure || zoomed(pseudo) || rulesForButtons.some(rule => zoomed(rule.style));
    const fixedBlocks = new Set<Element>();
    let outerBoundary: Element | undefined = hostContext.fixedBlock || hostContext.scaled ? host : undefined;
    if (hostContext.fixedBlock) fixedBlocks.add(host);
    let containing: HTMLElement | undefined;
    for (let ancestor = above(host); ancestor; ancestor = above(ancestor)) {
      const layout = view.getComputedStyle(ancestor);
      const context = placementContext(ancestor, layout);
      contextualPlacement ||= context.measure;
      if (context.scaled) outerBoundary = ancestor;
      if (layout.display === 'contents') continue;
      referencePath ||= referenceDependentPath(layout);
      if (clipped(layout)) {
        usesClipping = true;
        clipElements.push(ancestor);
      }
      if (ancestor instanceof view.HTMLElement && [layout.overflowX, layout.overflowY].some(value => value !== 'visible')
        && overflowClips.length < 6) overflowClips.push({ element: ancestor, layout });
      if (context.fixedBlock) {
        fixedBlocks.add(ancestor);
        outerBoundary = ancestor;
      }
      usesTransform ||= context.transform;
      if (!containing && !fixed && layout.position !== 'static' && ancestor instanceof view.HTMLElement) containing = ancestor;
    }
    const measureRenderedBoxes = layoutByDirection.size > 0 || usesTransform || usesClipping || contextualPlacement
      || !computed || !positionedByInsets || !simplePlacement
      || directions.size > 1 && (!sampleCanHit || [...directions].some(differentPosition) || rulesForButtons.some(({ style }) =>
        /anchor(?:-size)?\(/.test(style.cssText) || style.getPropertyValue('position-anchor').startsWith('--')
        || !['', 'none'].includes(style.getPropertyValue('position-area'))));
    const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const contains = (rect: DOMRect, x: number, y: number) =>
      x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
    const viewport = new DOMRect(0, 0, view.innerWidth, view.innerHeight);
    const intersection = (first: DOMRect, second: DOMRect) => {
      const x = Math.max(first.left, second.left), y = Math.max(first.top, second.top);
      const right = Math.min(first.right, second.right), bottom = Math.min(first.bottom, second.bottom);
      if (right > x && bottom > y) return new DOMRect(x, y, right - x, bottom - y);
    };
    const centerInsideViewport = (rect: DOMRect) => contains(viewport, rect.left + rect.width / 2, rect.top + rect.height / 2);
    const sampleHitPoints = function* (visible: DOMRect) {
      const fractions = [.5, .25, .75, .125, .375, .625, .875];
      for (const row of fractions) {
        for (const column of fractions) {
          yield { x: visible.left + visible.width * column, y: visible.top + visible.height * row };
        }
      }
    };
    const rememberBlocker = (element: Element | null, blockers?: Set<Element>) => {
      if (element && element !== host && blockers && blockers.size < 6) blockers.add(element);
    };
    const exposedHitPoints = function* (visible: DOMRect, blockers: Set<Element>) {
      // A narrow exposed area can sit between every evenly spaced point.
      // Paint and overflow edges suggest cells for the same live hit test.
      const columns = new Set([visible.left, visible.right]), rows = new Set([visible.top, visible.bottom]);
      const addEdges = (edges: Set<number>, low: number, high: number, start: number, end: number) => {
        for (const edge of [start, end]) {
          if (edge > low && edge < high && edges.size < 12) edges.add(edge);
        }
      };
      for (const cover of blockers) {
        const rect = cover.getBoundingClientRect();
        if (overlaps(rect, visible)) {
          addEdges(columns, visible.left, visible.right, rect.left, rect.right);
          addEdges(rows, visible.top, visible.bottom, rect.top, rect.bottom);
        }
      }
      if (!usesTransform) {
        for (const { element, layout } of overflowClips) {
          const box = element.getBoundingClientRect(), zoom = element.currentCSSZoom;
          const clip = overflowClipBox(element, layout, box.width / zoom, box.height / zoom);
          if (!clip) continue;
          if (layout.overflowX !== 'visible') addEdges(columns, visible.left, visible.right,
            box.left + clip.left * zoom, box.left + clip.right * zoom);
          if (layout.overflowY !== 'visible') addEdges(rows, visible.top, visible.bottom,
            box.top + clip.top * zoom, box.top + clip.bottom * zoom);
        }
      }
      if (columns.size === 2 && rows.size === 2) return;
      const midpoints = (edges: Set<number>) => [...edges].sort((a, b) => a - b).flatMap((edge, index, sorted) =>
        index > 0 ? [(edge + sorted[index - 1]!) / 2] : []);
      const xs = midpoints(columns);
      for (const y of midpoints(rows)) {
        for (const x of xs) yield { x, y };
      }
    };
    // Scrollport client sizes are rounded to whole CSS pixels.
    const insetTolerance = 0.5;
    const origin = (start: string, end: string, startMargin: string, endMargin: string, available: number, length: number) => {
      const fromStart = size(start) + size(startMargin);
      const fromEnd = available - size(end) - size(endMargin) - length;
      if (end === 'auto') return fromStart;
      if (start === 'auto') return fromEnd;
      // CSSOM may resolve an automatic inset to pixels. Both offsets must
      // agree on the box when both are available.
      return Math.abs(fromStart - fromEnd) <= insetTolerance ? fromStart : NaN;
    };
    const insets = ['left', 'right', 'top', 'bottom'] as const;
    type ButtonInsets = Pick<CSSStyleDeclaration, typeof insets[number]>;
    const insetBox = (inset: ButtonInsets, width: number, height: number, availableWidth: number, availableHeight: number) => {
      const left = origin(inset.left, inset.right, pseudo.marginLeft, pseudo.marginRight, availableWidth, width);
      const top = origin(inset.top, inset.bottom, pseudo.marginTop, pseudo.marginBottom, availableHeight, height);
      if (Number.isFinite(left) && Number.isFinite(top) && width > 0 && height > 0) return new DOMRect(left, top, width, height);
    };
    const dimensions = ['width', 'height'] as const;
    const buttonDeclarations = (button: PageScrollButtonAction) => {
      const properties = new Map<string, string>();
      const sizes: { width: typeof rulesForButtons; height: typeof rulesForButtons } = { width: [], height: [] };
      const active = button.enabled ? ':enabled' : ':disabled';
      const layout = layoutByDirection.get(button.direction);
      for (const rule of rulesFor(button.direction)) {
        const { conditional, state, style } = rule;
        if ((state === ':enabled' || state === ':disabled') && state !== active) continue;
        if (conditional || state && state !== active) return;
        for (const property of style) {
          if (property === 'all' || property.startsWith('inset-')) return;
          if ((property === 'content' || property === 'display') && layout?.[property] && layout[property] !== rule) continue;
          if (property === 'width' || property === 'height') {
            sizes[property].push(rule);
            continue;
          }
          const value = style.getPropertyValue(property);
          if (properties.has(property) && properties.get(property) !== value) return;
          properties.set(property, value);
        }
      }
      for (const dimension of dimensions) {
        let rules = sizes[dimension];
        if (!rules.length) continue;
        const important = rules.filter(({ style }) => style.getPropertyPriority(dimension) === 'important');
        if (important.length) rules = important;
        const last = rules.at(-1)!;
        const value = last.style[dimension];
        // Same-selector declarations in the same rule list share specificity and cascade context.
        if (rules.some(({ style }) => style[dimension] !== value)
          && !rules.every(({ selector, state, style }) => selector === last.selector && state === last.state
            && style.parentRule?.parentRule === last.style.parentRule?.parentRule
            && style.parentRule?.parentStyleSheet === last.style.parentRule?.parentStyleSheet)) return;
        properties.set(dimension, value);
      }
      return properties;
    };
    const pairedInsets = (sample: PageScrollButtonAction) => {
      // Chromium can expose another generated button's dimensions in the sampled cascade.
      const insetsOf = (properties: Map<string, string>): ButtonInsets => ({
        left: properties.get('left') ?? 'auto', right: properties.get('right') ?? 'auto',
        top: properties.get('top') ?? 'auto', bottom: properties.get('bottom') ?? 'auto',
      });
      const shared = buttonDeclarations(sample);
      if (!shared || !directions.has(sample.direction)) return;
      const independent = new Set<string>(['content', ...insets, ...dimensions]);
      const boxes = [{ button: sample, properties: shared }];
      for (const direction of directions) {
        if (direction === sample.direction) continue;
        const authored = authoredCaption(direction, rulesFor(direction));
        const button = authored && actionFor(direction, authored.caption);
        const properties = button && buttonDeclarations(button);
        if (!button || !properties || [...new Set([...shared.keys(), ...properties.keys()])].some(property =>
          !independent.has(property) && shared.get(property) !== properties.get(property))) return;
        boxes.push({ button, properties });
      }
      if (!boxes.some(({ properties }) => dimensions.every(property => size(properties.get(property) ?? '') === size(pseudo[property])))) return;
      const differentSizes = boxes.some(({ properties }) => dimensions.some(property => properties.get(property) !== shared.get(property)));
      if (differentSizes && [...shared.keys()].some(property =>
        /^(?:(?:min-|max-)(?:width|height)|(?:(?:min-|max-)?(?:inline|block)-size)|aspect-ratio)$/.test(property))) return;
      const boxSize = (properties: Map<string, string>, property: typeof dimensions[number]) =>
        borderBoxSize(pseudo, property) + (size(properties.get(property) ?? '') - size(pseudo[property]));
      return boxes.map(({ button, properties }) => ({
        button, inset: insetsOf(properties), width: boxSize(properties, 'width'), height: boxSize(properties, 'height'),
      }));
    };
    const readMeasuredButtons = () => {
      if (!view.CSS.supports('left:anchor(left)') || !view.CSS.supports('width:anchor-size(width)')
        || !['', 'none'].includes(pseudo.getPropertyValue('anchor-name'))
        || rulesForButtons.some(({ style }) => style.getPropertyValue('anchor-name') || style.getPropertyValue('all'))) return;
      const actions = describe();
      if (!actions?.length) return;

      // Try a viewport probe outside containing blocks and CSS zoom first.
      // A scoped anchor may require a probe inside the wrapper.
      const viewportOwner = outerBoundary ? outerBoundary.parentElement : host;
      const probeOwners = new Set<Element>();
      for (let owner = viewportOwner; owner; owner = owner.parentElement) probeOwners.add(owner);
      for (let owner: Element | null = host; owner && owner !== viewportOwner; owner = owner.parentElement) {
        probeOwners.add(owner);
      }
      type ProbeProjection = {
        bounds: (x: number, y: number, width: number, height: number) => DOMRect | undefined;
        matrix?: DOMMatrixReadOnly;
      };
      const { lengthIn, shapeClipBounds, pathData, shapePath, detachedPath, isBoxPath, boxPathAtStart, samplePath,
        positionOnBoxPath, motionRotation, localTransform, linearTransform, alignElementProjection } = measuredGeometry(view);
      const projectedOverflowPoints = function* (visible: DOMRect): Generator<ClipPoint> {
        if (!usesTransform) return;
        const viewportArea = quad(visible.x, visible.y, visible.width, visible.height);
        const midpoint = (polygon: ClipPoint[]) => ({
          x: polygon.reduce((sum, point) => sum + point.x, 0) / polygon.length,
          y: polygon.reduce((sum, point) => sum + point.y, 0) / polygon.length,
        });
        let common = viewportArea, layers = 0;
        for (const { element, layout } of overflowClips) {
          const clip = overflowClipBox(element, layout, borderBoxSize(layout, 'width'), borderBoxSize(layout, 'height'));
          const projection = clip && alignElementProjection(element, layout, linearTransform(element));
          if (!clip || !projection) continue;
          const edges = quad(clip.x, clip.y, clip.width, clip.height).map(projection.point);
          const inside = projection.point({ x: clip.x + clip.width / 2, y: clip.y + clip.height / 2 });
          if (!inside || !edges.every(point => point !== undefined)) continue;
          const clipPolygon = (polygon: ClipPoint[]) => edges.reduce((region, point, index) => {
            const overflow = index % 2 === 0 ? layout.overflowY : layout.overflowX;
            return overflow === 'visible' ? region : clipToProjectedEdge(region, point, edges[(index + 1) % edges.length]!, inside);
          }, polygon);
          const individual = clipPolygon(viewportArea);
          if (individual.length >= 3) yield midpoint(individual);
          common = clipPolygon(common);
          layers++;
        }
        if (layers > 1 && common.length >= 3) yield midpoint(common);
      };
      type ClipOutline = { data: string; fillRule: CanvasFillRule; contours: ClipPoint[][]; matrix: DOMMatrixReadOnly };
      type ClipGeometry = { regions: DOMRect[]; outlines?: ClipOutline[] };
      const pathContours = (data: string): ClipPoint[][] => {
        // Detached SVG paths expose their perimeter, but have no layout box.
        // An absolute move starts a new contour whose bounds can be sampled independently.
        const contours = data.split(/(?=M)/).map(part => part.trim()).filter(Boolean).slice(0, 16);
        return contours.flatMap(contour => {
          try {
            const path = detachedPath(contour);
            const length = path.getTotalLength();
            if (!Number.isFinite(length) || length <= 0) return [];
            return [Array.from({ length: 33 }, (_, index) => path.getPointAtLength(length * index / 32))];
          } catch {
            return [];
          }
        });
      };
      const clipShapeGeometry = (value: string, boxOf: (box: string) => DOMRect | undefined): ClipGeometry => {
        if (!value || value === 'none') return { regions: [] };
        const parts = cssImageList(value, ' ').filter(Boolean);
        const shape = parts.find(part => part.includes('('));
        const reference = boxOf(parts.find(part => part !== shape) ?? 'border-box');
        if (!reference) return { regions: [] };
        if (!shape) return { regions: [reference] };
        const data = pathData(shape) ?? shapePath(shape, reference.width, reference.height);
        const place = (region: DOMRect) => new DOMRect(reference.x + region.x, reference.y + region.y, region.width, region.height);
        if (!data) return { regions: shapeClipBounds(shape, reference.width, reference.height).map(place) };
        const contours = pathContours(data);
        const fillRule = /^(?:path|shape)\(evenodd\b/.test(shape) ? 'evenodd' : 'nonzero';
        const matrix = new view.DOMMatrixReadOnly().translate(reference.x, reference.y);
        return { regions: contours.map(points => place(pointsBounds(points))),
          outlines: [{ data, contours, fillRule, matrix }] };
      };
      const transformClipGeometry = ({ regions, outlines }: ClipGeometry, matrix: DOMMatrixReadOnly): ClipGeometry => ({
        regions: regions.flatMap(({ x, y, width, height }) => projectedBounds(matrix, x, y, width, height) ?? []),
        outlines: outlines?.map(outline => ({ ...outline, matrix: matrix.multiply(outline.matrix) })),
      });
      const svgClipGeometry = (owner: Element, value: string, width: number, height: number): ClipGeometry => {
        const identity = new view.DOMMatrixReadOnly();
        const active = new Set<Element>();
        let remaining = 16;
        const intersectHints = (base: ClipGeometry, clip: ClipGeometry): ClipGeometry => {
          if (!clip.regions.length) return base;
          const neighbors = clip.regions.slice(0, 64);
          const shared = base.regions.slice(0, 64).flatMap(box => neighbors.flatMap(other => intersection(box, other) ?? [])).slice(0, 64);
          return { regions: shared.length ? shared : [...neighbors, ...base.regions.slice(0, 64)],
            outlines: [...(clip.outlines ?? []), ...(base.outlines ?? [])].slice(0, 16) };
        };
        const outlinesOf = (
          child: SVGGraphicsElement, css: CSSStyleDeclaration, box: DOMRect, matrix: DOMMatrixReadOnly,
        ): ClipOutline[] => {
          let shape: Element | undefined = child, placement = matrix;
          if (child instanceof view.SVGUseElement) {
            const target = svgUseTarget(child);
            if (!target?.local) return [];
            shape = (child.getRootNode() as Document | ShadowRoot).getElementById(target.id) ?? undefined;
            if (!(shape instanceof view.SVGPathElement) || isProtected(shape) || shape.closest('[data-recued-owner-surface]')) return [];
            const geometry = shape.getBBox();
            const linear = localTransform(shape, view.getComputedStyle(shape));
            if (!linear) return [];
            const transformed = boundsThrough(linear, geometry.x, geometry.y, geometry.width, geometry.height);
            if (Math.abs(box.width - transformed.width) > .01 || Math.abs(box.height - transformed.height) > .01) return [];
            // The use box includes its instance offset and the source path's transform.
            placement = matrix.translate(box.x - transformed.x, box.y - transformed.y).multiply(linear);
          }
          if (!(shape instanceof view.SVGPathElement)) return [];
          const style = shape === child ? css : view.getComputedStyle(shape);
          const data = pathData(style.getPropertyValue('d'));
          if (!data) return [];
          const contours = pathContours(data);
          // A use can inherit its winding rule where it is instantiated.
          const rules = new Set([style.clipRule, css.clipRule]);
          return [...rules].map(rule => ({ data, contours, matrix: placement, fillRule: rule === 'evenodd' ? 'evenodd' : 'nonzero' }));
        };
        const readClip = (
          target: Element, value: string, reference: DOMRect, toOwner: DOMMatrixReadOnly, clipViewport: DOMRect,
        ): ClipGeometry => {
          const clip = localSvgResource(target, value);
          if (!(clip instanceof view.SVGClipPathElement) || active.has(clip) || remaining <= 0) return { regions: [] };
          remaining--;
          active.add(clip);
          try {
            const css = view.getComputedStyle(clip);
            const { normalized, units, relativeUnits } = svgClipTransforms(clip, css, reference, view);
            const childViewport = normalized ? new DOMRect(0, 0, 1, 1) : clipViewport;
            const viewport = clip.ownerSVGElement?.getCTM();
            const regions: DOMRect[] = [], outlines: ClipOutline[] = [];
            for (const child of clip.children) {
              if (!(child instanceof view.SVGGraphicsElement) || isProtected(child)) continue;
              try {
                const box = child.getBBox();
                if (!(box.width > 0) || !(box.height > 0)) continue;
                const childMatrix = child.getCTM();
                const relative = viewport && childMatrix && viewport.inverse().multiply(childMatrix);
                const matrix = toOwner.multiply(relative ? relativeUnits.multiply(relative) : units);
                const css = view.getComputedStyle(child);
                const base = { regions: [boundsThrough(matrix, box.x, box.y, box.width, box.height)],
                  outlines: outlines.length < 16 ? outlinesOf(child, css, box, matrix) : [] };
                const childClip = css.clipPath;
                const restriction = childClip.startsWith('url(') ? readClip(child, childClip, box, matrix, childViewport)
                  : transformClipGeometry(clipShapeGeometry(childClip, kind => {
                    if (kind === 'view-box') return childViewport;
                    if (['fill-box', 'content-box', 'padding-box'].includes(kind)) return box;
                    if (['stroke-box', 'border-box', 'margin-box'].includes(kind)) {
                      return css.stroke === 'none' ? box : child.getBBox({ fill: true, stroke: true });
                    }
                  }), matrix);
                const geometry = intersectHints(base, restriction);
                regions.push(...geometry.regions);
                outlines.push(...(geometry.outlines ?? []).slice(0, 16 - outlines.length));
              } catch { /* An unresolved resource has no usable bounds. */ }
            }
            const base = { regions, outlines };
            // A clip on the resource itself uses the clipped element's space.
            if (css.clipPath.startsWith('url(')) {
              return intersectHints(base, readClip(clip, css.clipPath, reference, toOwner, clipViewport));
            }
            if (!clipped(css)) return base;
            const restriction = clipShapeGeometry(css.clipPath, kind => kind === 'view-box' ? clipViewport : reference);
            return intersectHints(base, transformClipGeometry(restriction, toOwner));
          } finally {
            active.delete(clip);
          }
        };
        const reference = new DOMRect(0, 0, width, height);
        return readClip(owner, value, reference, identity, reference);
      };
      const clipGeometry = (
        owner: Element, value: string, width: number, height: number, layout?: CSSStyleDeclaration,
      ): ClipGeometry => {
        if (value.startsWith('url(')) return svgClipGeometry(owner, value, width, height);
        return clipShapeGeometry(value, box => clipReferenceBox(box, layout, width, height));
      };
      const projectClip = (
        owner: Element, value: string, bounds: DOMRect, matrix: DOMMatrixReadOnly, layout?: CSSStyleDeclaration,
      ) => {
        // For an unsampled direction only the measured border box is available.
        if (!layout && (matrix.b || matrix.c)) return;
        const width = layout ? borderBoxSize(layout, 'width') : bounds.width / Math.abs(matrix.a);
        const height = layout ? borderBoxSize(layout, 'height') : bounds.height / Math.abs(matrix.d);
        if (!Number.isFinite(width) || !Number.isFinite(height) || !(width > 0) || !(height > 0)) return;
        const reference = boundsThrough(matrix, 0, 0, width, height);
        if (Math.abs(reference.width - bounds.width) > .75 || Math.abs(reference.height - bounds.height) > .75) return;
        const toViewport = new view.DOMMatrixReadOnly().translate(bounds.left - reference.left, bounds.top - reference.top)
          .multiply(matrix);
        return transformClipGeometry(clipGeometry(owner, value, width, height, layout), toViewport);
      };
      const sampleClipRegion = (rect: DOMRect): ClipPoint[] => {
        const coordinates = [.5, .25, .75];
        return coordinates.flatMap(y => coordinates.map(x =>
          ({ x: rect.left + x * rect.width, y: rect.top + y * rect.height })));
      };
      const insetOutlinePoints = function* (outline: ClipOutline): Generator<ClipPoint> {
        // Detached SVG exposes arc length, and canvas evaluates the whole fill,
        // including holes. A live hit test still decides which point is usable.
        const context = new view.OffscreenCanvas(1, 1).getContext('2d');
        if (!context) return;
        const path = new view.Path2D(outline.data);
        const { a, b, c, d } = outline.matrix;
        for (const contour of outline.contours) {
          for (let i = 1; i < contour.length; i++) {
            const first = contour[i - 1]!, second = contour[i]!;
            const dx = second.x - first.x, dy = second.y - first.y;
            const length = Math.hypot(dx, dy);
            if (!length) continue;
            const x = (first.x + second.x) / 2, y = (first.y + second.y) / 2;
            const nx = dy / length, ny = -dx / length;
            let scale = Math.hypot(a * nx + c * ny, b * nx + d * ny);
            if (!outline.matrix.is2D) {
              const center = projectPoint(outline.matrix, { x, y });
              const normal = projectPoint(outline.matrix, { x: x + nx * .01, y: y + ny * .01 });
              if (!center || !normal) continue;
              scale = Math.hypot(normal.x - center.x, normal.y - center.y) * 100;
            }
            if (!(scale > 0)) continue;
            // Measure the inset in viewport pixels, including SVG objectBoundingBox units.
            for (const pixels of [.5, 1, .25, .125]) {
              for (const sign of [1, -1]) {
                const distance = sign * pixels / scale;
                const u = x + distance * nx, v = y + distance * ny;
                if (!context.isPointInPath(path, u, v, outline.fillRule)) continue;
                const point = projectPoint(outline.matrix, { x: u, y: v });
                if (point) yield point;
              }
            }
          }
        }
      };
      type ProjectedBox = { width: number; height: number; matrix: DOMMatrixReadOnly };
      const clippedPoints = function* (
        { direction, rect, enabled, projected }: LivePageScrollButton & { projected?: ProjectedBox }, visible: DOMRect,
      ): Generator<ClipPoint> {
        if (!usesClipping) return;
        const clips: NonNullable<ReturnType<typeof projectClip>>[] = [];
        const ancestors = linearTransform(host);
        // CSSOM exposes only one generated button's computed cascade.
        if (computed?.direction === direction && clipped(pseudo)) {
          const local = localTransform(host, pseudo);
          const zoom = host.currentCSSZoom * Number(pseudo.zoom || 1);
          if (ancestors && local && Number.isFinite(zoom) && zoom > 0) {
            const clip = projectClip(host, pseudo.clipPath, rect, ancestors.multiply(local).scale(zoom), pseudo);
            if (clip) clips.push(clip);
          }
          if (!ancestors && projected && !transformed(pseudo)) {
            const { width, height, matrix } = projected;
            clips.push(transformClipGeometry(clipGeometry(host, pseudo.clipPath, width, height, pseudo), matrix));
          }
        } else if (ancestors) {
          const state = enabled ? ':enabled' : ':disabled';
          const rules = rulesFor(direction).filter(rule => ![':enabled', ':disabled'].includes(rule.state) || rule.state === state);
          if (!rules.some(({ style }) => transformed(style) || zoomed(style) || style.getPropertyValue('all'))) {
            const matrix = ancestors.scale(host.currentCSSZoom);
            const values = new Set(rules.flatMap(({ style }) => clipped(style) ? [style.clipPath] : []));
            // Authored clips suggest points for this direction. The live hit test resolves the cascade.
            for (const value of [...values].slice(0, 8)) {
              const clip = projectClip(host, value, rect, matrix);
              if (clip) clips.push(clip);
            }
          }
        }
        for (const element of clipElements) {
          const css = view.getComputedStyle(element), linear = linearTransform(element);
          if (!linear || !Number.isFinite(element.currentCSSZoom) || element.currentCSSZoom <= 0) continue;
          const clip = projectClip(element, css.clipPath, element.getBoundingClientRect(), linear.scale(element.currentCSSZoom), css);
          if (clip) clips.push(clip);
        }
        // Start with each layer's visible regions, then try their cumulative overlap.
        let common = [visible], layers = 0;
        for (const { regions } of clips) {
          if (!regions.length) continue;
          layers++;
          for (const region of regions) {
            const piece = intersection(region, visible);
            if (piece) yield* sampleClipRegion(piece);
          }
          common = common.flatMap(piece => regions.flatMap(region => intersection(piece, region) ?? [])).slice(0, 64);
        }
        if (layers > 1) {
          for (const region of common) yield* sampleClipRegion(region);
        }
        for (const { outlines } of clips) {
          for (const outline of outlines ?? []) {
            let probes = 0;
            for (const point of insetOutlinePoints(outline)) {
              if (!contains(visible, point.x, point.y)) continue;
              yield point;
              if (++probes >= 64) break;
            }
          }
        }
      };
      const projectFromBlock = (ancestor: Element | null, probeZoom: number): ProbeProjection | undefined => {
        if (!Number.isFinite(probeZoom) || probeZoom <= 0) return;
        if (ancestor) {
          if (!(ancestor instanceof view.HTMLElement) || ancestor.getClientRects().length !== 1) return;
          const layout = view.getComputedStyle(ancestor);
          if (!/^(?:block|flow-root|flex|grid|list-item|inline-(?:block|flex|grid))$/.test(layout.display)) return;
          const rect = ancestor.getBoundingClientRect();
          const viewportScroll = ancestor === ancestor.ownerDocument.scrollingElement;
          const left = clientInset(layout.borderLeftWidth, ancestor.clientLeft) - (viewportScroll ? 0 : ancestor.scrollLeft);
          const top = clientInset(layout.borderTopWidth, ancestor.clientTop) - (viewportScroll ? 0 : ancestor.scrollTop);
          const blockZoom = ancestor.currentCSSZoom;
          const matrix = linearTransform(ancestor);
          if (!Number.isFinite(blockZoom) || blockZoom <= 0) return;
          // Anchor CSSOM lengths use the probe's zoom. The offset starts in the block's units.
          const units = probeZoom / blockZoom;
          if (matrix?.scale(blockZoom).isIdentity) return { bounds: (x, y, w, h) =>
            new DOMRect(rect.left + left + x * units, rect.top + top + y * units, w * units, h * units) };
          const projection = alignElementProjection(ancestor, layout, matrix);
          if (projection) return {
            bounds: (x, y, w, h) => projection.bounds(left + x * units, top + y * units, w * units, h * units),
            matrix: projection.matrix.is2D ? undefined : projection.matrix.translate(left, top).scale(units),
          };
          return;
        }
        return { bounds: (x, y, w, h) => new DOMRect(x * probeZoom, y * probeZoom, w * probeZoom, h * probeZoom) };
      };
      const fixedBlockOf = (element: Element | null) => {
        while (element && !fixedBlocks.has(element)) element = above(element);
        return element;
      };
      const targetSelector = selectorInRoot(host, root);
      if (!targetSelector) return;
      const name = '--recued-scroll-button-' + view.crypto.getRandomValues(new Uint32Array(2)).join('-');
      const probeDeclaration = anchorBoxDeclaration(name);
      const hostOff = targetSelector + '{pointer-events:none!important}';
      const hostUsesPointer = style.pointerEvents === 'auto';
      const sheets = [...root.adoptedStyleSheets];
      const probe = new view.CSSStyleSheet();
      type MeasuredButton = PageScrollButtonAction & { rect: DOMRect; part: string; projected?: ProjectedBox };
      const boxPathPlacement = (button: PageScrollButtonAction, block: HTMLElement | null, units: number, width: number, height: number) => {
        if (![pseudo.transform, pseudo.translate, pseudo.rotate, pseudo.scale].every(value => value === 'none')
          || rulesFor(button.direction).some(({ style }) =>
            ['transform', 'translate', 'rotate', 'scale'].some(property => {
              const value = style.getPropertyValue(property);
              return value && value !== 'none';
            }))) return;
        const position = positionOnBoxPath(host, pseudo, block, units);
        const angle = position && motionRotation(host, pseudo, position.sample);
        const anchor = pseudo.offsetAnchor === 'auto' ? pseudo.transformOrigin : pseudo.offsetAnchor;
        const [x = '', y = ''] = cssImageList(anchor, ' ');
        const ax = lengthIn(x, width), ay = lengthIn(y, height);
        if (!position || angle === undefined || ![ax, ay].every(Number.isFinite)) return;
        return new view.DOMMatrixReadOnly().translate(position.point.x, position.point.y).rotate(angle).translate(-ax, -ay);
      };
      const planarButtonPlacement = (button: PageScrollButtonAction, box: DOMRect) => {
        const properties = buttonDeclarations(button);
        if (!properties) return;
        // Older CSSOM exposes authored insets but omits some transforms on generated buttons.
        const value = (property: string) => {
          const live = pseudo.getPropertyValue(property);
          return !live || live === 'none' || property === 'transform-origin' && live === '50% 50%'
            ? properties.get(property) ?? live : live;
        };
        if (!['', 'none'].includes(value('offset-path')) || !['', 'none'].includes(value('perspective'))
          || value('transform-style') === 'preserve-3d'
          || !['view-box', 'border-box', 'stroke-box'].includes(value('transform-box'))) return;
        const origin = cssImageList(value('transform-origin'), ' ');
        const ox = lengthIn(origin[0] ?? '', box.width), oy = lengthIn(origin[1] ?? '', box.height);
        const translation = value('translate') === 'none' ? [] : cssImageList(value('translate'), ' ');
        const tx = lengthIn(translation[0] ?? '0', box.width), ty = lengthIn(translation[1] ?? '0', box.height);
        if (![ox, oy, tx, ty].every(Number.isFinite) || lengthIn(translation[2] ?? '0', NaN) !== 0
          || lengthIn(origin[2] ?? '0', NaN) !== 0) return;
        const individual = planarRotateScale(view, value('rotate'), value('scale'));
        try {
          const transform = value('transform');
          const matrix = transform === 'none' ? new view.DOMMatrixReadOnly() : new view.DOMMatrixReadOnly(transform);
          if (!individual || !matrix.is2D) return;
          return new view.DOMMatrixReadOnly().translate(box.x + ox + tx, box.y + oy + ty)
            .multiply(individual).multiply(matrix).translate(-ox, -oy);
        } catch { return; }
      };
      const projectButton = (matrix: DOMMatrixReadOnly, width: number, height: number, project: ProbeProjection) => {
        const points = quad(0, 0, width, height).map(point => {
          const { x, y } = matrix.transformPoint(point);
          return project.bounds(x, y, 0, 0);
        });
        if (points.every(point => point !== undefined)) return pointsBounds(points);
      };
      const fromLiveInsets = (): MeasuredButton[] | undefined => {
        if (!computed || !simplePlacement || !positionedByInsets || !sampleCanHit || zoomed(pseudo)
          || rulesForButtons.some(({ style }) => zoomed(style))) return;
        const buttonTransform = transformed(pseudo) || rulesForButtons.some(({ style }) => transformed(style));
        if (buttonTransform && directions.size !== 1) return;
        // Use the laid-out containing block before applying any rule to the button.
        let block = above(host);
        while (block && !fixedBlocks.has(block) && (fixed || view.getComputedStyle(block).position === 'static')) block = above(block);
        if (block && !(block instanceof view.HTMLElement)) return;
        const document = host.ownerDocument;
        const zoom = host.currentCSSZoom;
        const units = zoom / (block?.currentCSSZoom ?? 1);
        const width = borderBoxSize(pseudo, 'width'), height = borderBoxSize(pseudo, 'height');
        if (!(width > 0) || !(height > 0) || !(units > 0) || !Number.isFinite(units)) return;
        const project = projectFromBlock(block, zoom);
        if (!project) return;
        const position = (inset: ButtonInsets, w: number, h: number) => insetBox(inset, w, h,
          (block?.clientWidth ?? document.documentElement.clientWidth) / units,
          (block?.clientHeight ?? document.documentElement.clientHeight) / units);
        const measured = (button: PageScrollButtonAction, rect: DOMRect): MeasuredButton => {
          if (!block && !fixed) {
            rect.x -= view.scrollX;
            rect.y -= view.scrollY;
          }
          return { ...button, rect, part: targetSelector + '::scroll-button(' + button.direction + ')' };
        };
        if (directions.size === 1) {
          const onBoxPath = isBoxPath(pseudo);
          const placement = onBoxPath ? undefined : position(pseudo, width, height);
          const supportedBox = ['view-box', 'border-box', 'stroke-box'].includes(pseudo.transformBox)
            && pseudo.perspective === 'none' && pseudo.transformStyle !== 'preserve-3d';
          const matrix = onBoxPath ? supportedBox && boxPathPlacement(computed, block, units, width, height)
            : buttonTransform && placement && planarButtonPlacement(computed, placement);
          const rect = matrix ? projectButton(matrix, width, height, project)
            : !buttonTransform && placement && project.bounds(placement.x, placement.y, width, height);
          if (rect) return [measured(computed, rect)];
          return;
        }
        // The sampled cascade can combine opposing insets from two directions.
        // Resolve the pair from its authored insets, then isolate each live hit.
        const paired = pairedInsets(computed);
        if (!paired) return;
        const boxes: MeasuredButton[] = [];
        for (const { button, inset, width, height } of paired) {
          if (!actions.some(action => action.direction === button.direction && action.label === button.label)) return;
          const local = position(inset, width, height);
          const rect = local && project.bounds(local.x, local.y, width, height);
          if (!rect) return;
          boxes.push(measured(button, rect));
        }
        return boxes;
      };
      const measureBoxes = (owner: Element, part: string, measure: string, project: ProbeProjection) => {
        const boxes: MeasuredButton[] = [];
        for (const action of actions) {
          const buttonPart = targetSelector + '::scroll-button(' + action.direction + ')';
          probe.replaceSync(buttonPart + '{anchor-name:' + name + '!important}' + measure);
          const measured = view.getComputedStyle(owner, part);
          if (measured.position !== 'fixed' || measured.getPropertyValue('position-anchor') !== name
            || measured.pointerEvents !== 'none' || measured.visibility !== 'hidden') return;
          const [left, top, width, height] = [measured.left, measured.top, measured.width, measured.height].map(size);
          if (!Number.isFinite(left) || !Number.isFinite(top) || !(width > 0 && height > 0)) return;
          const rect = project.bounds(left, top, width, height);
          if (!rect) return;
          if (!usesTransform && !usesClipping && boxes.some(box => overlaps(box.rect, rect))) return;
          const projected = project.matrix && { width, height, matrix: project.matrix.translate(left, top) };
          boxes.push({ ...action, rect, part: buttonPart, projected });
        }
        return boxes;
      };
      const insetButtons = referencePath ? fromLiveInsets() : undefined;
      if (referencePath && !insetButtons) return;
      try {
        root.adoptedStyleSheets = [...sheets, probe];
        let boxes = insetButtons;
        if (!boxes) {
          for (const owner of probeOwners) {
            if (owner.getRootNode() !== root) continue;
            probe.replaceSync('');
            const part = ['::after', '::before'].find(part =>
              ['none', 'normal'].includes(view.getComputedStyle(owner, part).content));
            const selector = selectorInRoot(owner, root);
            if (!part || !selector) continue;
            const project = projectFromBlock(fixedBlockOf(owner), owner.currentCSSZoom);
            if (!project) continue;
            boxes = measureBoxes(owner, part, selector + part + probeDeclaration, project);
            if (boxes || !contextualPlacement && !usesTransform && !usesClipping) break;
          }
        }
        if (!boxes) return;
        const hits = boxes;
        const buttonAt = (x: number, y: number, blockers?: Set<Element>) => {
          const candidates = hits.filter(({ rect }) => contains(rect, x, y));
          if (!candidates.length) return;
          const hitsHost = () => root.elementFromPoint(x, y) === host;
          probe.replaceSync('');
          const front = root.elementFromPoint(x, y);
          if (front !== host) {
            rememberBlocker(front, blockers);
            return;
          }
          if (candidates.length > 1 && candidates.some(({ direction }) => rulesFor(direction).some(({ style }) =>
            style.getPropertyPriority('pointer-events') === 'important' || style.getPropertyValue('all')))) return;
          let match: typeof candidates[number] | undefined;
          // Rotated buttons can have intersecting bounds. Isolate the rendered hits
          // to verify a unique direction while keeping the anchors visible.
          for (const button of candidates) {
            const { part, direction } = button;
            const mask = hostOff + candidates.filter(peer => peer !== button)
              .map(peer => peer.part + '{pointer-events:none!important}').join('');
            probe.replaceSync(mask);
            if (view.getComputedStyle(host).pointerEvents !== 'none') return;
            if (hitsHost()) {
              probe.replaceSync(mask + part + '{pointer-events:none!important}');
              if (hitsHost()) continue;
            } else {
              if (!hostUsesPointer || rulesFor(direction).some(({ style }) =>
                !['', 'auto'].includes(style.getPropertyValue('pointer-events')))) continue;
              const restorePointer = part + '{pointer-events:auto}';
              // Introducing a cascade layer can also re-resolve a motion path.
              // The authored pointer rules above guard the scoped override.
              probe.replaceSync(mask + (referencePath ? restorePointer : '@layer {' + restorePointer + '}'));
              if (!hitsHost()) continue;
            }
            if (match) return;
            match = button;
          }
          return match;
        };
        if (point) {
          const hit = buttonAt(point.x, point.y);
          return hit ? [hit] : [];
        }
        return hits.flatMap(button => {
          if (observed && (button.direction !== observed.direction || button.label !== observed.label)) return [];
          const { rect } = button;
          const visible = intersection(rect, viewport);
          if (!visible) return [];
          const fraction = observed?.visibleFraction;
          if (fraction) {
            const x = rect.left + fraction.x * rect.width, y = rect.top + fraction.y * rect.height;
            return contains(visible, x, y) && buttonAt(x, y) === button ? [{ ...button, hitPoint: { x, y } }] : [];
          }
          const blockers = new Set<Element>();
          if (buttonAt(rect.left + rect.width / 2, rect.top + rect.height / 2, blockers) === button) return [button];
          const coveredCenter = !usesClipping && centerInsideViewport(rect);
          if (observed && coveredCenter) return [];
          // Sample the rendered bounds that intersect the viewport.
          // Each sampled point still has to resolve to this control in the live hit test.
          const candidatePoints = function* () {
            yield* sampleHitPoints(visible);
            yield* clippedPoints(button, visible);
            yield* exposedHitPoints(visible, blockers);
            yield* projectedOverflowPoints(visible);
          };
          for (const { x, y } of candidatePoints()) {
            if (x === rect.left + rect.width / 2 && y === rect.top + rect.height / 2) continue;
            if (buttonAt(x, y, blockers) !== button) continue;
            const visibleFraction = coveredCenter ? { x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height }
              : undefined;
            return [{ ...button, hitPoint: { x, y }, visibleFraction }];
          }
          return [];
        });
      } finally {
        root.adoptedStyleSheets = sheets;
      }
    };
    if (measureRenderedBoxes || observed?.visibleFraction) return readMeasuredButtons();
    if (!computed) return;
    const width = borderBoxSize(pseudo, 'width');
    const height = borderBoxSize(pseudo, 'height');
    const base = containing?.getBoundingClientRect();
    const doc = host.ownerDocument;
    const baseX = containing && base ? base.left + containing.clientLeft - containing.scrollLeft : fixed ? 0 : -view.scrollX;
    const baseY = containing && base ? base.top + containing.clientTop - containing.scrollTop : fixed ? 0 : -view.scrollY;
    const rectangle = (inset: ButtonInsets) => {
      const box = insetBox(inset, width, height, containing?.clientWidth ?? doc.documentElement.clientWidth,
        containing?.clientHeight ?? doc.documentElement.clientHeight);
      if (box) return new DOMRect(baseX + box.x, baseY + box.y, width, height);
    };
    const centerHitsHost = (rect: DOMRect) => root.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === host;
    const rect = rectangle(pseudo);
    // Some Chrome versions leave the button's intrinsic dimensions as `auto`.
    if (!rect) return readMeasuredButtons();
    if (!centerInsideViewport(rect)) return directions.size > 1 || intersection(rect, viewport) ? readMeasuredButtons() : undefined;
    if (!centerHitsHost(rect)) {
      // The sampled box can belong to a different control than the observed ref.
      if (directions.size > 1) return readMeasuredButtons();
      if (observed) return;
      if (point) {
        return contains(rect, point.x, point.y) && root.elementFromPoint(point.x, point.y) === host
          ? readMeasuredButtons() : undefined;
      }
      const visible = intersection(rect, viewport);
      if (visible) {
        const blockers = new Set<Element>();
        const candidatePoints = function* () {
          yield* sampleHitPoints(visible);
          yield* exposedHitPoints(visible, blockers);
        };
        for (const { x, y } of candidatePoints()) {
          const hit = root.elementFromPoint(x, y);
          if (hit === host) return readMeasuredButtons();
          rememberBlocker(hit, blockers);
        }
      }
      return;
    }
    const buttons = [{ ...computed, rect }];
    if (directions.size <= 1) return buttons;

    const paired = pairedInsets(computed);
    // The sampled box can have pixel dimensions while its peers still need rendered measurement.
    if (!paired?.length || paired.some(box => box.width !== width || box.height !== height)) return readMeasuredButtons();
    const [sample, ...peers] = paired;
    const placement = rectangle(sample!.inset);
    if (!placement || !centerHitsHost(placement) || Math.abs(placement.left - rect.left) > insetTolerance
      || Math.abs(placement.top - rect.top) > insetTolerance) return;
    for (const { button, inset } of peers) {
      const peer = rectangle(inset);
      if (!peer || buttons.some(({ rect }) => overlaps(rect, peer))) return;
      if (!centerInsideViewport(peer) || !centerHitsHost(peer)) return readMeasuredButtons();
      buttons.push({ ...button, rect: peer });
    }
    return buttons;
  };
  scrollButtons.describe = element => readScrollButtons(element, false) ?? [];
  const positionedScrollButtons = (element: Element, point?: { x: number; y: number }, snapshot?: ScrollButtonStyles) =>
    (readScrollButtons(element, true, point, undefined, snapshot) ?? []).flatMap(button =>
      button.rect ? [{ ...button, rect: button.rect }] : []);
  scrollButtons.read = positionedScrollButtons;
  scrollButtons.resolve = observed => {
    const button = readScrollButtons(observed.host, true, undefined, observed)?.find(button =>
      button.direction === observed.direction && button.label === observed.label);
    if (button?.rect) return { ...button, rect: button.rect };
  };
  const scrollMarkers = world.recuedScrollMarkers ??= {
    byRef: new Map(), byOwner: new WeakMap(), byColumn: new WeakMap(), read: () => undefined,
    readColumn: () => undefined, resolve: () => undefined, describe: () => undefined,
    focus: () => false, focusCarrier: () => false, members: () => undefined, settleFocus: async () => {}, visible: () => [],
  };
  scrollMarkers.byColumn ??= new WeakMap();
  for (const [ref, marker] of scrollMarkers.byRef) {
    if (!marker.owner.isConnected || !marker.scroller.isConnected) scrollMarkers.byRef.delete(ref);
  }
  const scrollContainer = (style: CSSStyleDeclaration) =>
    [style.overflowX, style.overflowY].some(scrollableOverflow);
  const markerGroup = (style: CSSStyleDeclaration) =>
    /^(?:before|after)(?:\s|$)/.test(style.getPropertyValue('scroll-marker-group').trim());
  const containsPoint = (box: DOMRect, x: number, y: number) => x >= box.left && x < box.right && y >= box.top && y < box.bottom;
  const generatedMarker = (style: CSSStyleDeclaration) => style.display !== 'none'
    && !['none', 'normal', ''].includes(style.content);
  const paintedPseudo = (style: CSSStyleDeclaration) => generatedMarker(style)
    && style.visibility === 'visible' && style.opacity !== '0' && style.pointerEvents !== 'none';
  const withMarkerSheet = <T>(element: Element,
    inspect: (sheet: CSSStyleSheet, root: Document | ShadowRoot, afterClear: (settle: () => void) => void) => T) => {
    const view = element.ownerDocument.defaultView;
    const root = element.getRootNode() as Document | ShadowRoot;
    if (!view || !root.adoptedStyleSheets) return;
    const saved = [...root.adoptedStyleSheets];
    const sheet = new view.CSSStyleSheet();
    let settle: (() => void) | undefined;
    try {
      root.adoptedStyleSheets = [...saved, sheet];
      return inspect(sheet, root, cleanup => { settle = cleanup; });
    } finally {
      try {
        sheet.replaceSync('');
        settle?.();
      } finally {
        root.adoptedStyleSheets = saved;
      }
    }
  };
  type MarkerBounds = { rect: DOMRect; matrix: DOMMatrixReadOnly; center?: ClipPoint };
  const projectMarkerProbe = (owner: HTMLElement, view: Window & typeof globalThis):
    ((x: number, y: number, width: number, height: number) => MarkerBounds | undefined) | undefined => {
    const zoom = owner.currentCSSZoom;
    if (!(zoom > 0) || !Number.isFinite(zoom)) return;
    const fixedHint = /^(?:transform|translate|rotate|scale|perspective|offset-path|offset-position|contain|transform-style|filter|backdrop-filter)$/;
    let block: Element | undefined;
    for (let at: Element | null = owner; at; at = above(at)) {
      const css = view.getComputedStyle(at);
      if (css.display === 'contents') continue;
      if (transformed(css)
        || at !== owner.ownerDocument.documentElement && (css.filter !== 'none' || css.backdropFilter !== 'none')
        || /\b(?:layout|paint|content|strict)\b/.test(css.contain) || css.contentVisibility !== 'visible'
        || css.willChange.split(',').some(hint => fixedHint.test(hint.trim()))) {
        block = at;
        break;
      }
    }
    if (!block) {
      const matrix = new view.DOMMatrixReadOnly().scale(zoom);
      return (x, y, w, h) => ({ rect: new DOMRect(x * zoom, y * zoom, w * zoom, h * zoom), matrix });
    }
    if (!(block instanceof view.HTMLElement) || block.getClientRects().length !== 1) return;
    const blockStyle = view.getComputedStyle(block);
    const blockZoom = block.currentCSSZoom;
    if (!(blockZoom > 0) || !Number.isFinite(blockZoom)) return;
    const geometry = measuredGeometry(view);
    const matrix = geometry.projectBoxPath(block, blockStyle)
      ?? geometry.alignElementProjection(block, blockStyle, geometry.linearTransform(block, true))?.matrix;
    if (!matrix) return;
    const viewportScroll = block === owner.ownerDocument.scrollingElement;
    const left = clientInset(blockStyle.borderLeftWidth, block.clientLeft) - (viewportScroll ? 0 : block.scrollLeft);
    const top = clientInset(blockStyle.borderTopWidth, block.clientTop) - (viewportScroll ? 0 : block.scrollTop);
    const position = matrix.translate(left, top).scale(zoom / blockZoom);
    return (x, y, w, h) => {
      if (position.is2D) return { rect: boundsThrough(position, x, y, w, h), matrix: position };
      const points = quad(x, y, w, h).map(point => projectPoint(position, point));
      if (!points.every(point => point !== undefined)) return;
      // A perspective-projected marker's painted center can differ from its bounds center.
      const center = {
        x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
        y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
      };
      return { rect: pointsBounds(points), center, matrix: position };
    };
  };
  const markerAnchorProbe = (root: Document | ShadowRoot, scroller: HTMLElement, sheet: CSSStyleSheet) => {
    const view = scroller.ownerDocument.defaultView!;
    if (!view.CSS.supports('left:anchor(left)') || !view.CSS.supports('width:anchor-size(width)')) return;
    const prefix = '--recued-scroll-marker-' + view.crypto.getRandomValues(new Uint32Array(2)).join('-');
    let measured = 0;
    const probePseudos = new Map<HTMLElement, string | undefined>();
    type MarkerAnchor = { part: string; previous?: string; origin?: Element; allowLine?: boolean };
    return (parts: readonly MarkerAnchor[], probeStyle = ''): (MarkerBounds | undefined)[] => {
      if (!parts.length) return [];
      const first = root instanceof view.Document ? root.documentElement : root.firstElementChild;
      const owners = new Set<Element>(first ? [first] : []);
      const ancestors = new Set<Element>();
      const siblings = new Set<Element>();
      for (const { origin = scroller } of parts) {
        let child: Element | undefined;
        for (let at: Element | null = origin; at?.getRootNode() === root; child = at, at = above(at)) {
          if (at !== origin) ancestors.add(at);
          if (view.getComputedStyle(at).getPropertyValue('anchor-scope') === 'all') {
            owners.add(at);
            if (child) owners.add(child);
            owners.add(origin);
            break;
          }
          for (let sibling = at.nextElementSibling, count = 0; sibling?.getRootNode() === root && count < 4;
            sibling = sibling.nextElementSibling, count++) siblings.add(sibling);
        }
      }
      // The root pseudo can be authored or precede a positioned anchor in layout order.
      const fallback = root instanceof view.Document ? root.body : root.lastElementChild;
      if (fallback) owners.add(fallback);
      // Other in-root ancestors can supply a free pseudo when both of those slots are authored.
      for (const owner of ancestors) owners.add(owner);
      // A later sibling in the same anchor scope can supply another slot.
      for (const owner of siblings) owners.add(owner);
      const boxes = new Array<MarkerBounds | undefined>(parts.length).fill(undefined);
      for (const owner of owners) {
        if (!(owner instanceof view.HTMLElement)) continue;
        const selector = selectorInRoot(owner, root);
        // Choose against authored content once. Earlier samples can still occupy this pseudo.
        if (!probePseudos.has(owner)) {
          const available = ['::after', '::before'].find(part => ['none', 'normal'].includes(view.getComputedStyle(owner, part).content));
          probePseudos.set(owner, available);
        }
        const pseudo = probePseudos.get(owner);
        const project = projectMarkerProbe(owner, view);
        if (!selector || !pseudo || !project) continue;
        const queries = parts.flatMap(({ part, previous, allowLine }, index) => {
          if (boxes[index]) return [];
          const name = prefix + '-' + ++measured;
          const names = !previous || previous === 'none' ? name : previous + ',' + name;
          return [{ name, index, allowLine, rule: part + '{anchor-name:' + names + '!important}' }];
        });
        if (!queries.length) break;
        const firstName = queries[0]!.name;
        sheet.replaceSync(probeStyle + queries.map(query => query.rule).join('') + selector + pseudo + anchorBoxDeclaration(firstName));
        const probe = sheet.cssRules[sheet.cssRules.length - 1];
        if (!(probe instanceof view.CSSStyleRule)) continue;
        for (const { name, index, allowLine } of queries) {
          if (name !== firstName) probe.style.setProperty('position-anchor', name, 'important');
          const css = view.getComputedStyle(owner, pseudo);
          if (css.position !== 'fixed' || css.getPropertyValue('position-anchor') !== name || css.pointerEvents !== 'none'
            || css.visibility !== 'hidden') continue;
          const x = size(css.left), y = size(css.top), width = size(css.width), height = size(css.height);
          const measuredSize = width > 0 && height > 0
            || allowLine && (width === 0 && height > 0 || width > 0 && height === 0);
          if (Number.isFinite(x) && Number.isFinite(y) && measuredSize) {
            boxes[index] = project(x, y, width, height);
          }
        }
        if (boxes.every(box => box !== undefined)) break;
      }
      return boxes;
    };
  };
  scrollMarkers.describe = (element, access = 'pointer') => {
    const view = element.ownerDocument.defaultView;
    if (!view || !(element instanceof view.HTMLElement) || !element.isConnected || inertOf(element)
      || element.closest('button,input,textarea,select,label,summary,[contenteditable],[aria-disabled="true"],[aria-hidden="true"]')
      || !view.CSS.supports('selector(::scroll-marker)')
      || !element.checkVisibility({ checkOpacity: access === 'pointer', checkVisibilityCSS: true })) return;
    const pseudo = view.getComputedStyle(element, '::scroll-marker');
    if (!(access === 'pointer' ? paintedPseudo(pseudo) : generatedMarker(pseudo))) return;
    let scroller = above(element);
    while (scroller && !scrollContainer(view.getComputedStyle(scroller))) scroller = above(scroller);
    if (!(scroller instanceof view.HTMLElement) || !markerGroup(view.getComputedStyle(scroller)) || inertOf(scroller)
      || scroller.scrollWidth <= scroller.clientWidth && scroller.scrollHeight <= scroller.clientHeight) return;
    const caption = generatedCaption(pseudo.content) ?? '';
    const label = (/[\p{L}\p{N}]/u.test(caption) ? caption
      : element.getAttribute('aria-label') || (element as HTMLElement).innerText).replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!label) return;
    return { owner: element, scroller, label: 'Scroll to ' + label,
      ...(access === 'keyboard' && pseudo.visibility !== 'visible' ? { keyboardHidden: true as const } : {}) };
  };
  const readElementMarker = (element: Element, x: number, y: number, allowOverlap = true): PageScrollMarker | undefined => {
    const view = element.ownerDocument.defaultView;
    const root = element.getRootNode() as Document | ShadowRoot;
    if (!view || x < 0 || y < 0 || x >= view.innerWidth || y >= view.innerHeight || root.elementFromPoint(x, y) !== element) return;
    const withinOwner = [...element.getClientRects()].some(box => containsPoint(box, x, y));
    if (withinOwner && !allowOverlap) return;
    const target = scrollMarkers.describe(element);
    if (!target) return;
    // An originating element and its generated marker share a DOM hit target.
    const style = view.getComputedStyle(element);
    if (withinOwner || element.closest('a[href]') || style.display.includes('list-item') && (style.listStyleType !== 'none' || style.listStyleImage !== 'none')
      || ['::before', '::after', '::marker', '::scroll-button(right)'].some(name => paintedPseudo(view.getComputedStyle(element, name)))) {
      const selector = selectorInRoot(element, root);
      if (!selector || !withMarkerSheet(element, sheet => {
        const markerOff = selector + '::scroll-marker{pointer-events:none!important}';
        sheet.replaceSync(markerOff);
        if (root.elementFromPoint(x, y) !== element) return true;
        const group = withinOwner && selectorInRoot(target.scroller, root);
        if (!group || view.getComputedStyle(target.scroller, '::scroll-marker-group').pointerEvents !== 'none') return false;
        // An otherwise transparent group can distinguish the marker from its
        // panel when the two overlap. Check that the group sits below the hit.
        const groupOn = group + '::scroll-marker-group{pointer-events:auto!important}';
        sheet.replaceSync(groupOn);
        if (root.elementFromPoint(x, y) !== element) return false;
        sheet.replaceSync(groupOn + markerOff);
        return root.elementFromPoint(x, y) === target.scroller;
      })) return;
    }
    return { ...target, x, y };
  };
  scrollMarkers.read = readElementMarker;
  const elementMarkerMembers = (scroller: HTMLElement, access: 'pointer' | 'keyboard' = 'pointer') => {
    // A generated group can have keyboard stops outside its visible strip.
    // Walk the composed layout tree and let each marker identify its scroller.
    const children = (element: Element) => element.localName === 'slot' && (element as HTMLSlotElement).assignedElements().length
      ? (element as HTMLSlotElement).assignedElements() : [...(shadowOf(element) ?? element).children];
    const pending = children(scroller).reverse();
    const members: PageScrollMarkerTarget[] = [];
    const seen = new Set<Element>();
    while (pending.length) {
      const element = pending.pop()!;
      if (seen.has(element)) continue;
      seen.add(element);
      if (seen.size > 2_048) return undefined;
      const target = scrollMarkers.describe(element, access);
      if (target?.scroller === scroller) members.push(target);
      for (const child of children(element).reverse()) pending.push(child);
    }
    return members;
  };
  const markerBoxPoints = (box: DOMRect, view?: Pick<Window, 'innerWidth' | 'innerHeight'>) => {
    const left = view ? Math.max(0, box.left) : box.left, right = view ? Math.min(view.innerWidth, box.right) : box.right;
    const top = view ? Math.max(0, box.top) : box.top, bottom = view ? Math.min(view.innerHeight, box.bottom) : box.bottom;
    if (left >= right || top >= bottom) return [];
    return ([[.5, .5], [.25, .5], [.75, .5], [.5, .25], [.5, .75]] as const)
      .map(([fx, fy]) => ({ x: left + (right - left) * fx, y: top + (bottom - top) * fy }));
  };
  const columnDestinations = (scroller: HTMLElement, style: CSSStyleDeclaration): PageScrollMarkerTarget[] | undefined => {
    if (style.columnCount === 'auto' && style.columnWidth === 'auto') return;
    const horizontal = style.writingMode === 'horizontal-tb';
    const backwards = (style.direction === 'rtl') !== (style.writingMode === 'sideways-lr');
    const client = horizontal ? scroller.clientWidth : scroller.clientHeight;
    const view = scroller.ownerDocument.defaultView!;
    const scrollPadding = style.scrollPaddingInlineStart;
    const inset = !scrollPadding || scrollPadding === 'auto' ? 0 : cssLengthIn(view, scrollPadding, client);
    const total = horizontal ? scroller.scrollWidth : scroller.scrollHeight;
    const padding = parseFloat(style.paddingInlineStart) + parseFloat(style.paddingInlineEnd);
    const inline = client - padding;
    const gap = parseFloat(style.columnGap === 'normal' ? style.fontSize : style.columnGap);
    const columns = style.columnCount === 'auto' ? Infinity : Number(style.columnCount);
    const preferred = style.columnWidth === 'auto' ? Infinity : parseFloat(style.columnWidth);
    const fit = preferred === Infinity ? columns : Math.min(columns, Math.max(1, Math.floor((inline + gap) / (preferred + gap))));
    const stride = (inline + gap) / fit;
    const end = total - client;
    const extra = Math.round(end / stride);
    const count = fit + extra;
    if (!(stride > 0) || !(end > 0) || !Number.isInteger(count) || count < 2 || count > 32
      || !Number.isFinite(inset) || Math.abs(end - extra * stride) > 1) return;
    return Array.from({ length: count }, (_, index) => ({
      owner: scroller, scroller, label: 'Scroll to column ' + (index + 1),
      column: { index, horizontal, count, offset: (backwards ? -1 : 1) * Math.max(0, Math.min(index * stride - inset, end)) },
    }));
  };
  const columnMarkerPacking = (position: string, free: number, count: number, reversed = false) => {
    const align = position.split(' ').at(-1);
    const divisor = align === 'space-between' ? count - 1
      : align === 'space-around' ? count : align === 'space-evenly' ? count + 1 : 0;
    const gap = divisor ? free / divisor : 0;
    const leading = align === 'center' ? free / 2 : align === 'space-around' ? gap / 2
      : align === 'space-evenly' ? gap
      : (align === 'end' || align === 'flex-end') !== reversed && !divisor ? free : 0;
    return { leading, gap };
  };
  const hasProvableMarkerFlow = (scroller: HTMLElement, view: Window & typeof globalThis) => {
    const root = scroller.getRootNode() as Document | ShadowRoot;
    let outsideFlow = false;
    const readable = visitActiveStyleRules(root, view, (selector, style) => {
      if (outsideFlow || !selector.includes('::scroll-marker')) return;
      const floating = style.getPropertyValue('float');
      const position = style.getPropertyValue('position');
      if ((!floating || floating === 'none') && (!position || ['static', 'relative', 'sticky'].includes(position))
        && style.getPropertyValue('all') !== 'inherit') return;
      for (const branch of selectorBranches(selector)) {
        const owner = /^(.*?)::column\b.*::scroll-marker\b/.exec(branch.trim())?.[1];
        if (owner === undefined) continue;
        try {
          if (owner.includes(':host') || scroller.matches(owner || '*')) outsideFlow = true;
        } catch {
          outsideFlow = true;
        }
      }
    });
    return readable && !outsideFlow;
  };
  type FlowClipEdge = { x: number; y: number; boundary: number };
  type ShapedMarkerClip = { element: Element; polygon?: ClipPoint[]; evenOdd?: boolean; contains?: (point: ClipPoint) => boolean };
  const svgMarkerClipRegion = (clip: SVGClipPathElement, reference: DOMRect, geometry: ReturnType<typeof measuredGeometry>,
    view: Window & typeof globalThis) => {
    if (typeof view.OffscreenCanvas !== 'function' || typeof view.Path2D !== 'function') return;
    const context = new view.OffscreenCanvas(1, 1).getContext('2d');
    if (!context) return;
    type Fill = (point: ClipPoint) => boolean;
    type Region = { bounds: DOMRect; contains: Fill };
    const active = new Set<SVGClipPathElement>();
    let remaining = 16;

    const polygonFill = (vertices: readonly ClipPoint[], rule: CanvasFillRule): Fill => {
      const path = new view.Path2D();
      const [first, ...rest] = vertices;
      path.moveTo(first!.x, first!.y);
      for (const { x, y } of rest) path.lineTo(x, y);
      path.closePath();
      return point => context.isPointInPath(path, point.x, point.y, rule);
    };

    const fillShape = (shape: SVGGeometryElement, style: CSSStyleDeclaration, rule: CanvasFillRule): Fill | null | undefined => {
      if (shape instanceof view.SVGPathElement) {
        const computedPath = style.getPropertyValue('d');
        const data = computedPath === 'none' ? undefined : geometry.pathData(computedPath) ?? shape.getAttribute('d');
        if (!data) return null;
        const path = new view.Path2D(data);
        return point => context.isPointInPath(path, point.x, point.y, rule);
      }
      if (shape instanceof view.SVGPolylineElement || shape instanceof view.SVGPolygonElement) {
        const points = shape.animatedPoints;
        if (points.length < 3) return null;
        if (points.length > 1024) return;
        return polygonFill(Array.from({ length: points.length }, (_, index) => points.getItem(index)), rule);
      }
      // A single rectangle or ellipse has the same interior for either winding rule.
      if (shape instanceof view.SVGRectElement || shape instanceof view.SVGCircleElement || shape instanceof view.SVGEllipseElement) {
        return point => shape.isPointInFill(point);
      }
      if (shape instanceof view.SVGLineElement) return null;
    };

    const read = (resource: SVGClipPathElement, box: DOMRect): Region | undefined => {
      if (remaining-- <= 0 || active.has(resource) || isProtected(resource)) return;
      const style = view.getComputedStyle(resource);
      const viewport = resource.ownerSVGElement?.getCTM()?.inverse();
      if (!viewport || !Number.isFinite(viewport.a)) return;
      const { normalized, relativeUnits } = svgClipTransforms(resource, style, box, view);
      active.add(resource);
      try {
        const clipViewport = normalized ? new DOMRect(0, 0, 1, 1) : new DOMRect(0, 0, box.width, box.height);
        const readNested = (owner: Element, value: string, targetBox: DOMRect): Region | undefined => {
          const nested = localSvgResource(owner, value);
          if (nested instanceof view.SVGClipPathElement) return read(nested, targetBox);
          const parts = cssImageList(value, ' ').filter(Boolean);
          const shape = parts.find(part => part.includes('('));
          const kind = parts.find(part => part !== shape) ?? 'view-box';
          const reference = kind === 'view-box' ? clipViewport
            : ['fill-box', 'padding-box', 'content-box'].includes(kind) ? targetBox : undefined;
          if (!reference || !shape) return;
          const rule = /^(?:polygon|path|shape)\(\s*evenodd\b/.test(shape) ? 'evenodd' : 'nonzero';
          const polygon = /^polygon\((.*)\)$/.exec(shape);
          if (polygon) {
            const vertices = geometry.polygonVertices(polygon[1]!, reference.width, reference.height);
            if (!vertices || vertices.length > 1024) return;
            const points = vertices.map(({ x, y }) => ({ x: reference.x + x, y: reference.y + y }));
            return { bounds: pointsBounds(points), contains: polygonFill(points, rule) };
          }
          const data = geometry.pathData(shape) ?? geometry.shapePath(shape, reference.width, reference.height);
          if (data) {
            const path = new view.Path2D(data);
            return { bounds: targetBox, contains: point =>
              context.isPointInPath(path, point.x - reference.x, point.y - reference.y, rule) };
          }
          if (!/^(?:circle|ellipse)\(/.test(shape)) return;
          const ellipse = geometry.shapeClipBounds(shape, reference.width, reference.height)[0];
          if (!ellipse) return;
          const bounds = new DOMRect(reference.x + ellipse.x, reference.y + ellipse.y, ellipse.width, ellipse.height);
          const rx = bounds.width / 2, ry = bounds.height / 2;
          const x = bounds.x + rx, y = bounds.y + ry;
          return { bounds, contains: point => ((point.x - x) / rx) ** 2 + ((point.y - y) / ry) ** 2 <= 1 };
        };
        const crop = style.clipPath === 'none' ? undefined : readNested(resource, style.clipPath, box);
        if (style.clipPath !== 'none' && !crop) return;
        const children: Region[] = [];
        for (const child of resource.children) {
          if (!(child instanceof view.SVGGraphicsElement)) continue;
          const css = view.getComputedStyle(child);
          if (css.display === 'none' || css.visibility !== 'visible') continue;
          if (isProtected(child) || children.length >= 64) return;
          const ctm = child.getCTM();
          if (!ctm) return;
          const childTransform = relativeUnits.multiply(viewport).multiply(ctm);
          let transform = childTransform;
          const clipRule = css.clipRule === 'evenodd' ? 'evenodd' : 'nonzero';
          const childBox = child.getBBox();
          let shapeBox = childBox;
          let fill: Fill | null | undefined;
          if (child instanceof view.SVGUseElement) {
            const target = svgUseTarget(child);
            const shape = target?.local ? (child.getRootNode() as Document | ShadowRoot).getElementById(target.id) : undefined;
            if (!(shape instanceof view.SVGGeometryElement) || isProtected(shape) || shape.closest('[data-recued-owner-surface]')) return;
            const sourceStyle = view.getComputedStyle(shape);
            const source = shape.getBBox();
            const sourceClip = sourceStyle.clipPath === 'none' ? undefined : readNested(shape, sourceStyle.clipPath, source);
            if (sourceStyle.clipPath !== 'none' && !sourceClip) return;
            const linear = geometry.localTransform(shape, sourceStyle);
            if (!linear) return;
            const projected = boundsThrough(linear, source.x, source.y, source.width, source.height);
            if (Math.abs(childBox.width - projected.width) > .01 || Math.abs(childBox.height - projected.height) > .01) return;
            transform = transform.translate(childBox.x - projected.x, childBox.y - projected.y).multiply(linear);
            shapeBox = source;
            fill = fillShape(shape, sourceStyle, clipRule);
            if (fill && sourceStyle.clipRule !== css.clipRule) {
              // A point common to both rules can guide placement even when the instance inherits a different rule.
              const fromInstance = fill;
              const fromSource = fillShape(shape, sourceStyle, sourceStyle.clipRule === 'evenodd' ? 'evenodd' : 'nonzero');
              if (!fromSource) return;
              fill = point => fromInstance(point) && fromSource(point);
            }
            if (fill && sourceClip) {
              const outline = fill;
              fill = point => outline(point) && sourceClip.contains(point);
            }
          } else if (child instanceof view.SVGGeometryElement) {
            fill = fillShape(child, css, clipRule);
          }
          if (fill === null) continue;
          if (!fill) return;
          const nested = css.clipPath === 'none' ? undefined : readNested(child, css.clipPath, childBox);
          if (css.clipPath !== 'none' && !nested) return;
          const bounds = projectedBounds(transform, shapeBox.x, shapeBox.y, shapeBox.width, shapeBox.height);
          if (!bounds || ![bounds.left, bounds.top, bounds.width, bounds.height].every(Number.isFinite)) return;
          children.push({ bounds, contains: point => {
            const local = unprojectPoint(transform, point);
            if (!local || !fill(local)) return false;
            if (!nested) return true;
            // A restriction on <use> belongs to the instance, outside the source geometry's transform.
            const clipped = transform === childTransform ? local : unprojectPoint(childTransform, point);
            return !!clipped && nested.contains(clipped);
          } });
        }
        if (!children.length) return;
        const union = pointsBounds(children.flatMap(({ bounds }) =>
          [{ x: bounds.left, y: bounds.top }, { x: bounds.right, y: bounds.bottom }]));
        const bounds = crop ? new DOMRect(Math.max(union.left, crop.bounds.left), Math.max(union.top, crop.bounds.top),
          Math.max(0, Math.min(union.right, crop.bounds.right) - Math.max(union.left, crop.bounds.left)),
          Math.max(0, Math.min(union.bottom, crop.bounds.bottom) - Math.max(union.top, crop.bounds.top))) : union;
        // The child fills form a union. A clip on the resource crops that union.
        return { bounds, contains: point => (!crop || crop.contains(point)) && children.some(child => child.contains(point)) };
      } catch (error) {
        // Some descendants of an unresolved SVG resource have no geometry.
        if (!(error instanceof view.DOMException)) throw error;
      } finally {
        active.delete(resource);
      }
    };

    return read(clip, reference);
  };
  const markerClipContains = (root: Document | ShadowRoot, clips: ShapedMarkerClip[], point: ClipPoint) => {
    let hits: Element[] | undefined;
    return clips.every(clip => {
      if (clip.contains) return clip.contains(point);
      const polygon = clip.polygon;
      if (!polygon) return (hits ??= root.elementsFromPoint(point.x, point.y)).includes(clip.element);
      let winding = 0;
      for (const [index, start] of polygon.entries()) {
        const end = polygon[(index + 1) % polygon.length]!;
        if ((start.y > point.y) === (end.y > point.y)) continue;
        const crossing = start.x + (end.x - start.x) * (point.y - start.y) / (end.y - start.y);
        if (point.x < crossing) winding += end.y > start.y ? 1 : -1;
      }
      return clip.evenOdd ? Math.abs(winding) % 2 === 1 : winding !== 0;
    });
  };
  const edgeDistance = (edge: FlowClipEdge, point: ClipPoint) => edge.x * point.x + edge.y * point.y - edge.boundary;
  const polygonCenter = (points: ClipPoint[]): ClipPoint => ({
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  });
  const markerFlowViewport = (scroller: HTMLElement, view: Window & typeof globalThis,
    geometry: ReturnType<typeof measuredGeometry>) => {
    let left = 0, top = 0, right = view.innerWidth, bottom = view.innerHeight;
    const edges: FlowClipEdge[] = [];
    const shapedClips: ShapedMarkerClip[] = [];
    let centerProbe = false;
    const addEdges = (polygon: ClipPoint[], clipSide = (_index: number) => true) => {
      const center = polygonCenter(polygon);
      const candidates = polygon.flatMap((start, index) => {
        if (!clipSide(index)) return [];
        const end = polygon[(index + 1) % polygon.length]!;
        const dx = end.x - start.x, dy = end.y - start.y;
        const length = Math.hypot(dx, dy);
        const sign = Math.sign(dx * (center.y - start.y) - dy * (center.x - start.x));
        if (!(length > 0) || !sign) return [];
        const x = -dy * sign / length, y = dx * sign / length;
        return [{ x, y, boundary: x * start.x + y * start.y }];
      });
      // A concave path cannot be described by the intersection of these half planes.
      if (!candidates.length || !candidates.every(edge => polygon.every(point => edgeDistance(edge, point) >= -.01))) return false;
      edges.push(...candidates);
      return true;
    };
    const intersectBox = (box: DOMRect, x = true, y = true) => {
      if (x) { left = Math.max(left, box.left); right = Math.min(right, box.right); }
      if (y) { top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom); }
    };
    for (let parent = above(scroller); parent; parent = above(parent)) {
      if (!(parent instanceof view.HTMLElement) || parent === view.document.body || parent === view.document.documentElement) continue;
      const css = view.getComputedStyle(parent);
      const clipX = css.overflowX !== 'visible', clipY = css.overflowY !== 'visible';
      if (css.display === 'contents' || !clipX && !clipY && css.clipPath === 'none') continue;
      const rect = parent.getBoundingClientRect(), zoom = parent.currentCSSZoom;
      if (!(rect.width > 0 && rect.height > 0 && zoom > 0)) continue;
      const affine = geometry.linearTransform(parent, true);
      const aligned = affine?.isIdentity;
      const alignedProjection = aligned ? undefined : geometry.alignElementProjection(parent, css, affine);
      const project = aligned ? ({ x, y }: ClipPoint) => ({ x: rect.left + x * zoom, y: rect.top + y * zoom })
        : alignedProjection?.point;
      if (!project) continue;
      const width = borderBoxSize(css, 'width'), height = borderBoxSize(css, 'height');
      if (clipX || clipY) {
        // Keep the fractional client inset in the axis-aligned case.
        const box = aligned
          ? new DOMRect(clientInset(css.borderLeftWidth, parent.clientLeft), clientInset(css.borderTopWidth, parent.clientTop),
            parent.clientWidth, parent.clientHeight)
          : overflowClipBox(parent, css, width, height);
        if (box) {
          const polygon = quad(box.x, box.y, box.width, box.height).map(project);
          if (polygon.every(point => point !== undefined)) {
            if (aligned) intersectBox(pointsBounds(polygon), clipX, clipY);
            else addEdges(polygon, index => index % 2 === 0 ? clipY : clipX);
            if (clipX && clipY && [css.borderTopLeftRadius, css.borderTopRightRadius,
              css.borderBottomRightRadius, css.borderBottomLeftRadius].some(radius => !/^0(?:px|%)(?: 0(?:px|%))?$/.test(radius))) {
              // Stay away from rounded corners when observing the complete layout.
              if (!aligned) intersectBox(pointsBounds(polygon));
              centerProbe = true;
            }
          }
        }
      }
      if (css.clipPath === 'none') continue;
      const parts = cssImageList(css.clipPath, ' ').filter(Boolean);
      const shape = parts.find(part => part.includes('('));
      const reference = clipReferenceBox(parts.find(part => part !== shape) ?? 'border-box', css, width, height);
      if (!reference) continue;
      const polygon = /^polygon\((.*)\)$/.exec(shape ?? '');
      const resource = shape?.startsWith('url(') ? localSvgResource(parent, shape) : undefined;
      const svgClip = resource instanceof view.SVGClipPathElement ? resource : undefined;
      const curved = /^(?:circle|ellipse|path|shape)\(/.test(shape ?? '');
      const rounded = /^(?:inset|polygon)\(.*\bround\b/.test(shape ?? '');
      const shaped = svgClip || curved || rounded;
      const hitTestable = css.pointerEvents !== 'none' && parent.getRootNode() === scroller.getRootNode();
      const svgRegion = svgClip && !hitTestable ? svgMarkerClipRegion(svgClip, reference, geometry, view) : undefined;
      const data = shape && (geometry.pathData(shape) ?? (hitTestable ? undefined
        : geometry.shapePath(shape, reference.width, reference.height)));
      const path = data ? geometry.detachedPath(data) : undefined;
      const length = path?.getTotalLength() ?? 0;
      const swept = path && Number.isFinite(length) && length > 0
        ? pointsBounds(Array.from({ length: 65 }, (_, index) => path.getPointAtLength(length * index / 64)))
        : undefined;
      const shapeBounds = shape && !svgClip && !swept && (!polygon || rounded)
        ? geometry.shapeClipBounds(shape, reference.width, reference.height)[0] : undefined;
      const box = svgRegion ? new DOMRect(svgRegion.bounds.x - reference.x, svgRegion.bounds.y - reference.y,
        svgRegion.bounds.width, svgRegion.bounds.height)
        : !shape || svgClip ? new DOMRect(0, 0, reference.width, reference.height)
        : polygon && !rounded ? undefined : swept ?? shapeBounds
          ?? (curved ? new DOMRect(0, 0, reference.width, reference.height) : undefined);
      const vertices = box ? quad(box.x, box.y, box.width, box.height)
        : polygon && geometry.polygonVertices(polygon[1]!, reference.width, reference.height);
      if (!vertices || vertices.length > 64) continue;
      const placed = vertices.map(({ x, y }) => project({ x: reference.left + x, y: reference.top + y }));
      if (!placed.every(point => point !== undefined)) continue;
      const alignedBox = aligned && !!box;
      if (!shaped && !alignedBox && addEdges(placed)) continue;
      intersectBox(pointsBounds(placed));
      if (shaped || !alignedBox) {
        // A bounding box can straddle clipped-out areas. Test the proposed
        // placement against the clip's actual paint before measuring markers.
        centerProbe = true;
        const toLocal = (point: ClipPoint) => alignedProjection ? unprojectPoint(alignedProjection.matrix, point)
          : { x: (point.x - rect.left) / zoom, y: (point.y - rect.top) / zoom };
        if (hitTestable) {
          shapedClips.push({ element: parent });
        } else if (polygon && !rounded) {
          // A parent that cannot be hit can still clip a hit-testable marker.
          shapedClips.push({ element: parent, polygon: placed, evenOdd: /^\s*evenodd\s*,/.test(polygon[1]!) });
        } else if (shapeBounds && /^(?:circle|ellipse)\(/.test(shape ?? '')) {
          const rx = shapeBounds.width / 2, ry = shapeBounds.height / 2;
          const cx = reference.left + shapeBounds.x + rx, cy = reference.top + shapeBounds.y + ry;
          if (rx > 0 && ry > 0) {
            shapedClips.push({ element: parent, contains: point => {
              const local = toLocal(point);
              return !!local && ((local.x - cx) / rx) ** 2 + ((local.y - cy) / ry) ** 2 <= 1;
            } });
          }
        } else if (svgClip) {
          if (svgRegion) shapedClips.push({ element: parent, contains: point => {
            const local = toLocal(point);
            return !!local && svgRegion.contains(local);
          } });
        } else if (data && typeof view.OffscreenCanvas === 'function' && typeof view.Path2D === 'function') {
          const context = new view.OffscreenCanvas(1, 1).getContext('2d');
          if (context) {
            const path = new view.Path2D(data);
            const fill = /^(?:path|shape)\(\s*evenodd\b/.test(shape ?? '') ? 'evenodd' : 'nonzero';
            shapedClips.push({
              element: parent,
              contains: point => {
                const local = toLocal(point);
                return !!local && context.isPointInPath(path, local.x - reference.left, local.y - reference.top, fill);
              },
            });
          }
        }
      }
    }
    return { viewport: new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top)), edges, centerProbe, shapedClips };
  };
  const closestMarkerShift = (corners: ClipPoint[], desired: ClipPoint, edges: FlowClipEdge[], available: ClipPoint[]) => {
    // The nearest corner to each clip edge sets the displacement required to fit the group.
    const limits = edges.map(edge => ({ ...edge, boundary: 1 - Math.min(...corners.map(point => edgeDistance(edge, point))) }));
    if (limits.every(edge => edgeDistance(edge, desired) >= 0)) return desired;
    const feasible = limits.reduce((polygon, edge) => clipToHalfPlane(polygon, point => edgeDistance(edge, point)), available);
    let nearest: ClipPoint | undefined, distance = Infinity;
    for (const [index, start] of feasible.entries()) {
      const end = feasible[(index + 1) % feasible.length]!;
      const x = end.x - start.x, y = end.y - start.y, length = x * x + y * y;
      const t = length ? Math.max(0, Math.min(1, ((desired.x - start.x) * x + (desired.y - start.y) * y) / length)) : 0;
      const point = { x: start.x + x * t, y: start.y + y * t };
      const gap = Math.hypot(point.x - desired.x, point.y - desired.y);
      if (gap < distance) { nearest = point; distance = gap; }
    }
    return nearest;
  };
  const fitMarkerClip = (corners: ClipPoint[], bounds: DOMRect, viewport: DOMRect, desired: ClipPoint, edges: FlowClipEdge[]) => {
    if (bounds.width > viewport.width || bounds.height > viewport.height) return desired;
    const available = quad(viewport.left - bounds.left, viewport.top - bounds.top,
      viewport.width - bounds.width, viewport.height - bounds.height);
    return closestMarkerShift(corners, desired, edges, available) ?? desired;
  };
  const fitShapedMarkerClip = (root: Document | ShadowRoot, corners: ClipPoint[], bounds: DOMRect, viewport: DOMRect,
    preferred: ClipPoint, edges: FlowClipEdge[], ancestors: ShapedMarkerClip[]) => {
    const left = viewport.left - bounds.left + 1, right = viewport.right - bounds.right - 1;
    const top = viewport.top - bounds.top + 1, bottom = viewport.bottom - bounds.bottom - 1;
    if (right < left || bottom < top) return preferred;
    const center = polygonCenter(corners);
    const outline = corners.flatMap((point, index) => {
      const next = corners[(index + 1) % corners.length]!;
      return [point, { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 }];
    }).map(point => {
      const x = center.x - point.x, y = center.y - point.y;
      const inset = Math.min(.5, .5 / Math.hypot(x, y));
      return { x: point.x + x * inset, y: point.y + y * inset };
    });
    const fits = (shift: ClipPoint) => [center, ...outline].every(point => {
      const at = { x: point.x + shift.x, y: point.y + shift.y };
      if (edges.some(edge => edgeDistance(edge, at) < 0)) return false;
      return markerClipContains(root, ancestors, at);
    });
    if (fits(preferred)) return preferred;
    const positions = (first: number, last: number, desired: number) => [...new Set([
      Math.max(first, Math.min(last, desired)), ...[0, .25, .5, .75, 1].map(fraction => first + (last - first) * fraction),
    ])];
    const rows = positions(top, bottom, preferred.y);
    const alternatives = positions(left, right, preferred.x).flatMap(x => rows.map(y => ({ x, y })));
    const distance = ({ x, y }: ClipPoint) => (preferred.x - x) ** 2 + (preferred.y - y) ** 2;
    alternatives.sort((a, b) => distance(a) - distance(b));
    return alternatives.find(fits) ?? preferred;
  };
  const projectMarkerFlow = (scroller: HTMLElement, view: Window & typeof globalThis, geometry: ReturnType<typeof measuredGeometry>,
    local: DOMMatrixReadOnly, width: number, height: number, strip: DOMRect) => {
    const corners = quad(0, 0, width, height).map(point => local.transformPoint(point));
    for (let parent = above(scroller), depth = 0; parent && depth < 8; parent = above(parent), depth++) {
      if (!(parent instanceof view.HTMLElement)) continue;
      const css = view.getComputedStyle(parent);
      const frame = geometry.alignElementProjection(parent, css)?.matrix.scale(scroller.currentCSSZoom / parent.currentCSSZoom);
      if (!frame || frame.is2D) continue;
      // The viewport minima can come from different corners. Match both
      // homogeneous equations, then prove that all four bounds agree.
      const ax = frame.m11 - strip.left * frame.m14, bx = frame.m21 - strip.left * frame.m24;
      const ay = frame.m12 - strip.top * frame.m14, by = frame.m22 - strip.top * frame.m24;
      const determinant = ax * by - bx * ay;
      if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-8) continue;
      const projected = corners.map(point => frame.transformPoint(point));
      let origin: ClipPoint | undefined;
      for (const left of projected) {
        const dx = strip.left * left.w - left.x;
        for (const top of projected) {
          const dy = strip.top * top.w - top.y;
          const x = (dx * by - bx * dy) / determinant, y = (ax * dy - dx * ay) / determinant;
          const candidate = frame.translate(x, y);
          const bounds = projectedBounds(candidate.multiply(local), 0, 0, width, height);
          if (!bounds || !(['left', 'top', 'right', 'bottom'] as const).every(side => Math.abs(bounds[side] - strip[side]) <= .75)) continue;
          if (origin && Math.hypot(origin.x - x, origin.y - y) > .75) return;
          origin = { x, y };
        }
      }
      if (origin) return frame.translate(origin.x, origin.y);
    }
  };
  const fitProjectedMarker = (frame: DOMMatrixReadOnly, corners: ClipPoint[], viewport: DOMRect, edges: FlowClipEdge[],
    extent: number, centerProbe: boolean, root: Document | ShadowRoot, shapedClips: ShapedMarkerClip[]) => {
    const contacts = [...edges,
      { x: 1, y: 0, boundary: viewport.left }, { x: -1, y: 0, boundary: -viewport.right },
      { x: 0, y: 1, boundary: viewport.top }, { x: 0, y: -1, boundary: -viewport.bottom }];
    const limits = [];
    // Pull each viewport half plane into the unprojected group plane.
    for (const { x, y, boundary } of contacts) {
      const a = x * frame.m11 + y * frame.m12 - boundary * frame.m14;
      const b = x * frame.m21 + y * frame.m22 - boundary * frame.m24;
      const c = boundary * frame.m44 - x * frame.m41 - y * frame.m42;
      const length = Math.hypot(a, b);
      if (length > 1e-8) limits.push({ x: a / length, y: b / length, boundary: c / length });
      else if (c > 0) return;
    }
    // Never place a measurement through the projection's vanishing plane.
    const normal = Math.hypot(frame.m14, frame.m24);
    if (normal) limits.push({ x: frame.m14 / normal, y: frame.m24 / normal, boundary: -frame.m44 / normal });
    let desired = { x: 0, y: 0 };
    if (centerProbe && shapedClips.length) {
      const local = unprojectPoint(frame, { x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2 });
      if (local) {
        const center = polygonCenter(corners);
        desired = { x: local.x - center.x, y: local.y - center.y };
      }
    }
    const available = quad(-extent, -extent, 2 * extent, 2 * extent);
    const placement = closestMarkerShift(corners, desired, limits, available);
    if (placement && centerProbe && shapedClips.length) {
      const center = polygonCenter(corners);
      const fits = corners.every(point => {
        const dx = center.x - point.x, dy = center.y - point.y;
        const inset = Math.min(.5, .5 / Math.hypot(dx, dy));
        const at = projectPoint(frame, { x: point.x + placement.x + dx * inset, y: point.y + placement.y + dy * inset });
        return !!at && markerClipContains(root, shapedClips, at);
      });
      if (!fits) return closestMarkerShift(corners, { x: 0, y: 0 }, limits, available);
    }
    return placement;
  };
  const sameMarkerColumn = (observed: NonNullable<PageScrollMarker['column']>, current?: PageScrollMarker['column']) =>
    current?.index === observed.index && current.horizontal === observed.horizontal
    && current.offset === observed.offset && current.count === observed.count;
  const searchMarkerOpening = (root: Document | ShadowRoot, view: Window, pointsIn: (box: DOMRect) => ClipPoint[],
    project?: (point: ClipPoint) => ClipPoint | undefined) => {
    let edgeBudget = 256, interiorBudget = 384;
    return (box: DOMRect, owner: Element, left: number, top: number, width: number, height: number) => {
      const corners = quad(left, top, width, height);
      const points: ClipPoint[] = project ? [] : [...corners];
      const add = (position: ClipPoint, round: boolean) => {
        const point = project ? project(position) : position;
        if (point) points.push(round ? { x: Math.round(point.x), y: Math.round(point.y) } : point);
      };
      for (const [index, start] of corners.entries()) {
        const end = corners[(index + 1) % corners.length]!;
        const dx = end.x - start.x, dy = end.y - start.y;
        const steps = Math.min(48, Math.ceil(Math.hypot(dx, dy) / 2));
        for (let step = 1; step < steps && edgeBudget > 0; step++, edgeBudget--) {
          add({ x: start.x + dx * step / steps, y: start.y + dy * step / steps }, !project);
        }
      }
      // Search beyond edges only when the live cover may have an interior opening.
      const clippedCover = interiorBudget > 0 && pointsIn(box).some(point => {
        const cover = root.elementFromPoint(point.x, point.y);
        return cover && cover !== owner && view.getComputedStyle(cover).clipPath !== 'none';
      });
      if (clippedCover) {
        const area = project ? width * height : box.width * box.height;
        const step = Math.max(2, Math.ceil(Math.sqrt(area / interiorBudget)));
        const columns = Math.max(1, Math.floor(width / step)), rows = Math.max(1, Math.floor(height / step));
        for (let row = 0; row < rows && interiorBudget > 0; row++) {
          for (let col = 0; col < columns && interiorBudget > 0; col++, interiorBudget--) {
            // The hit must survive rounding to the dispatch pixel.
            add({ x: left + (col + .5) * width / columns, y: top + (row + .5) * height / rows }, true);
          }
        }
      }
      return points;
    };
  };
  const columnMarkers = (scroller: HTMLElement, style: CSSStyleDeclaration, group: CSSStyleDeclaration,
    budget: { remaining: number },
    { observedMarker, requestedPoint, hasElementMarkers }: {
      observedMarker?: PageScrollMarker; requestedPoint?: ClipPoint; hasElementMarkers?: boolean;
    } = {},
  ): PageScrollMarker[] => {
    const targets = columnDestinations(scroller, style);
    const view = scroller.ownerDocument.defaultView!;
    const grid = group.display === 'grid' || group.display === 'inline-grid';
    const flex = group.display === 'flex' || group.display === 'inline-flex';
    const flow = !grid && (flex ? group.flexWrap !== 'nowrap' : ['block', 'flow-root', 'inline', 'inline-block'].includes(group.display));
    if (!targets || !view.CSS.supports('selector(::column::scroll-marker:target-before)') || !grid && !flex && !flow) return [];
    // Mixed groups can fill the same tracks with element markers. Measure the
    // isolated column regions instead of assigning every group slot a column.
    const mixed = hasElementMarkers === true || elementMarkerMembers(scroller, 'keyboard')?.length !== 0;
    const measureRegions = flow || mixed;
    if (measureRegions && !hasProvableMarkerFlow(scroller, view)) return [];
    return withMarkerSheet(scroller, (sheet, root, afterClear) => {
      const measure = markerAnchorProbe(root, scroller, sheet);
      const selector = selectorInRoot(scroller, root);
      if (!measure || !selector) return [];
      const groupPart = selector + '::scroll-marker-group';
      const markerPart = selector + '::column::scroll-marker';
      const states = [':target-before', ':target-current', ':target-after'] as const;
      const layoutWidth = borderBoxSize(group, 'width');
      let collapsedBasis: DOMMatrixReadOnly | undefined;
      if (flow && ['relative', 'sticky'].includes(group.position) && borderBoxSize(group, 'height') === 0 && layoutWidth > 0) {
        const geometry = measuredGeometry(view);
        const own = geometry.localTransform(scroller, group, true);
        const basis = own && geometry.linearTransform(above(scroller), true)?.scale(scroller.currentCSSZoom).multiply(own);
        if (basis?.is2D && Math.abs(basis.a * basis.d - basis.b * basis.c) > 1e-8) collapsedBasis = basis;
      }
      const groupAnchor = { part: groupPart, previous: group.getPropertyValue('anchor-name'), allowLine: !!collapsedBasis };
      const measureGroup = (probeStyle = ''): (MarkerBounds & { layoutHeight?: number }) | undefined => {
        const [box] = measure([groupAnchor], probeStyle);
        if (!box || !collapsedBasis) return box;
        // Chrome can paint markers outside a group's collapsed layout box. Locate the
        // projected zero-height edge, then recover a span in the group's own coordinates.
        const edge = boundsThrough(collapsedBasis, 0, 0, layoutWidth, 0);
        if (Math.abs(edge.width - box.rect.width) > .75 || Math.abs(edge.height - box.rect.height) > .75) return;
        const pose = new view.DOMMatrixReadOnly()
          .translate(box.rect.left - edge.left, box.rect.top - edge.top).multiply(collapsedBasis);
        const inverse = pose.inverse();
        const memberBoxes = states.flatMap(state => {
          const previous = view.getComputedStyle(scroller, '::column::scroll-marker' + state).getPropertyValue('anchor-name');
          const [member] = measure([{ part: markerPart + state, previous }], probeStyle);
          if (!member) return [];
          const { left, top, width, height } = member.rect;
          return [boundsThrough(inverse, left, top, width, height)];
        });
        if (!memberBoxes.length || memberBoxes.some(member => member.right < -.75 || member.left > layoutWidth + .75)) return;
        const start = Math.min(0, ...memberBoxes.map(member => member.top));
        const end = Math.max(...memberBoxes.map(member => member.bottom));
        if (!(end > start)) return;
        const layoutHeight = end - start;
        return { ...box, rect: boundsThrough(pose, 0, start, layoutWidth, layoutHeight), layoutHeight };
      };
      const groupBox = measureGroup();
      if (!groupBox) return [];
      const strip = groupBox.rect;
      const innerBox = (dimension: 'width' | 'height', start: string, end: string) => {
        const leading = parseFloat(group.getPropertyValue('padding-' + start))
          + parseFloat(group.getPropertyValue('border-' + start + '-width'));
        const trailing = parseFloat(group.getPropertyValue('padding-' + end))
          + parseFloat(group.getPropertyValue('border-' + end + '-width'));
        const authored = parseFloat(group[dimension]);
        const full = dimension === 'height' && groupBox.layoutHeight !== undefined
          ? groupBox.layoutHeight : authored + (group.boxSizing === 'border-box' ? 0 : leading + trailing);
        const scale = strip[dimension] / full;
        return { leading: leading * scale, length: (full - leading - trailing) * scale, scale, full, inset: leading };
      };

      const x = innerBox('width', 'left', 'right'), y = innerBox('height', 'top', 'bottom');
      if (!(x.length > 0) || !(y.length > 0)) return [];
      const stripLeft = strip.left + x.leading, stripTop = strip.top + y.leading;
      const inlineHorizontal = group.writingMode === 'horizontal-tb';
      const inlineReversed = (group.direction === 'rtl') !== (group.writingMode === 'sideways-lr');
      const blockReversed = group.writingMode.endsWith('-rl');

      const groupOff = groupPart + '{pointer-events:none!important}';
      const mask = (pseudo = '') => markerPart + pseudo + '{pointer-events:none!important}';
      const hit = ({ x, y }: ClipPoint) => root.elementFromPoint(x, y) === scroller;
      const atColumnStop = ({ column }: PageScrollMarkerTarget) =>
        Math.abs((column!.horizontal ? scroller.scrollLeft : scroller.scrollTop) - column!.offset) <= 1;
      const atStop = targets.findIndex(atColumnStop);
      const rangesFor = (current: number) => ([[0, current, states[0]], [current, current + 1, states[1]],
        [current + 1, targets.length, states[2]]] as const).filter(([start, end]) => start < end);
      const boxPoints = (box: DOMRect) => {
        const points = markerBoxPoints(box, view);
        if (requestedPoint && containsPoint(box, requestedPoint.x, requestedPoint.y)) points.unshift(requestedPoint);
        return points;
      };
      const hitsIn = (boxes: readonly (DOMRect | undefined)[], style = '', pointsIn = boxPoints,
        extraPoints?: typeof boxPoints) => {
        const measureHits = (samples: typeof boxPoints) => {
          sheet.replaceSync('');
          const points = boxes.map(box => box ? samples(box).filter(hit) : []);
          // The group box and every column marker retarget to the same scroller.
          sheet.replaceSync(groupOff + style);
          const exposed = points.map(choices => choices.filter(hit));
          sheet.replaceSync(groupOff + style + mask());
          return exposed.map(choices => choices.filter(point => !hit(point)));
        };
        const hits = measureHits(pointsIn);
        if (!extraPoints || hits.every(choices => choices.length)) return hits;
        const found = new Set(boxes.filter((_, index) => hits[index]!.length));
        const additional = measureHits(box => found.has(box) ? [] : extraPoints(box));
        return hits.map((choices, index) => choices.length ? choices : additional[index]!);
      };
      if (requestedPoint && !hitsIn([strip], '', () => [requestedPoint])[0]?.length) return [];
      const prove = (boxes: readonly (DOMRect | undefined)[], current = atStop, pointsIn = boxPoints,
        extraPoints?: typeof boxPoints) => {
        const columnHits = hitsIn(boxes, '', pointsIn, extraPoints);
        if (current < 0) {
          sheet.replaceSync(groupOff + mask(states[1]));
          const active = columnHits.flatMap((choices, index) => choices.some(point => !hit(point)) ? [index] : []);
          if (active.length === 1) current = active[0]!;
        }
        const verified: PageScrollMarker[] = [];
        if (current >= 0) {
          for (const [start, end, pseudo] of rangesFor(current)) {
            sheet.replaceSync(groupOff + mask(pseudo));
            for (let index = start; index < end; index++) {
              const point = columnHits[index]?.find(candidate => !hit(candidate));
              if (point) verified.push({ ...targets[index]!, ...point });
            }
          }
        }
        return { current, verified, columnHits };
      };
      let animations: Animation[] | undefined;
      const markerAnimations = () => {
        if (typeof view.KeyframeEffect !== 'function') return [];
        return animations ??= scroller.getAnimations({ subtree: true }).filter(({ effect }) =>
          effect instanceof view.KeyframeEffect && effect.target === scroller
          && (effect.pseudoElement === '::scroll-marker-group' || effect.pseudoElement === '::scroll-marker'
            || effect.pseudoElement === '::column::scroll-marker'));
      };
      const movesMarker = (property: string) =>
        /^(?:translate|(?:-webkit-)?transform(?:-origin)?|rotate|scale|top|right|bottom|left|inset(?:-[a-z]+)*|offset-(?:anchor|distance|path|position|rotate)|(?:row|column)-gap|padding(?:-[a-z]+)*)$/.test(property);
      const movesGeometry = (animation: Animation) => {
        if (animation.playState !== 'running' && animation.playState !== 'paused') return false;
        if (typeof view.CSSTransition === 'function' && animation instanceof view.CSSTransition) {
          return movesMarker(animation.transitionProperty);
        }
        return typeof view.CSSAnimation === 'function' && animation instanceof view.CSSAnimation
          && animation.effect instanceof view.KeyframeEffect
          && animation.effect.getKeyframes().some(frame => Object.keys(frame)
            .some(property => movesMarker(property.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase())
              .replace(/^webkit-/, '-webkit-'))));
      };
      let movingGeometry: boolean | undefined;
      const geometryMoves = () => {
        if (movingGeometry !== undefined) return movingGeometry;
        let moving = markerAnimations().some(movesGeometry);
        for (let ancestor = above(scroller); !moving && ancestor; ancestor = above(ancestor)) {
          moving = ancestor.getAnimations().some(animation => animation.effect instanceof view.KeyframeEffect
            && animation.effect.target === ancestor && !animation.effect.pseudoElement && movesGeometry(animation));
        }
        return movingGeometry = moving;
      };
      const retainMotionPoint = (verified: PageScrollMarker[], boxes: readonly (DOMRect | undefined)[],
        current: number): PageScrollMarker[] => {
        if (!verified.length) return verified;
        const moving = geometryMoves();
        const observed = observedMarker?.column;
        if (observed && current >= 0 && (moving || observedMarker.observedDuringMotion)) {
          const index = verified.findIndex(marker => sameMarkerColumn(observed, marker.column));
          const box = boxes[observed.index];
          const { x, y } = observedMarker;
          // Keep the observed point only within the currently proved marker slot.
          if (index >= 0 && box && x > box.left && x < box.right && y > box.top && y < box.bottom) {
            const recovered = prove(boxes, current, found => found === box ? [{ x, y }] : []).verified;
            if (recovered.some(marker => sameMarkerColumn(observed, marker.column))) {
              verified[index] = { ...verified[index]!, x, y };
            }
          }
        }
        return moving ? verified.map(marker => ({ ...marker, observedDuringMotion: true })) : verified;
      };
      const proveClippedSlots = (slots: DOMRect[], alreadyVisible: PageScrollMarker[]) => {
        if (alreadyVisible.length === slots.length || slots.some(box => box.width <= 2 || box.height <= 2)) return;
        // A cover can hide a marker from the topmost hit without removing its layout.
        const stackDepth = (point: ClipPoint) => root.elementsFromPoint(point.x, point.y)
          .reduce((count, item) => count + Number(item === scroller), 0);
        const samples = slots.map(box => {
          const x = box.x + box.width / 2, y = box.y + box.height / 2;
          return [{ x, y }, { x: box.left + 1, y }, { x: box.right - 1, y },
            { x, y: box.top + 1 }, { x, y: box.bottom - 1 }];
        });
        if (samples.every(([center]) => hit(center!))) return;

        // Verify that each guessed slot has its own paint. Clip overflow to the
        // marker box so text cannot paint across a seam. A small inset also
        // separates touching slots while preserving paint across a spanning marker.
        const clipped = groupOff + markerPart + '{clip-path:inset(.75px)!important}';
        const seams: ClipPoint[] = [];
        for (const [index, box] of slots.entries()) {
          for (const other of slots.slice(index + 1)) {
            const alignedY = Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top);
            const alignedX = Math.min(box.right, other.right) - Math.max(box.left, other.left);
            const left = Math.min(box.right, other.right), right = Math.max(box.left, other.left);
            const top = Math.min(box.bottom, other.bottom), bottom = Math.max(box.top, other.top);
            if (alignedY > 0 && right >= left) {
              seams.push({ x: (left + right) / 2, y: Math.max(box.top, other.top) + alignedY / 2 });
            }
            if (alignedX > 0 && bottom >= top) {
              seams.push({ x: Math.max(box.left, other.left) + alignedX / 2, y: (top + bottom) / 2 });
            }
          }
        }
        const gaps = seams.filter(({ x, y }) => !slots.some(box =>
          x > box.left && x < box.right && y > box.top && y < box.bottom));
        const points = [...samples.flat(), ...gaps];
        sheet.replaceSync(clipped);
        const painted = points.map(stackDepth);
        sheet.replaceSync(clipped + mask());
        const slotPoints = points.length - gaps.length;
        if (points.some((point, i) => painted[i]! - stackDepth(point) !== Number(i < slotPoints))) return;
        sheet.replaceSync(clipped + mask(states[1]));
        const selected = samples.flatMap((row, i) => painted[i * 5]! > stackDepth(row[0]!) ? [i] : []);
        if (selected.length !== 1) return;
        const current = selected[0]!;
        for (const [start, end, pseudo] of rangesFor(current)) {
          sheet.replaceSync(clipped + mask(pseudo));
          for (let i = start; i < end; i++) {
            if (samples[i]!.some((point, j) => painted[i * 5 + j]! <= stackDepth(point))) return;
          }
        }

        const search = searchMarkerOpening(root, view, boxPoints);
        const exposedPoints = (box: DOMRect) => search(box, scroller, box.x + 1, box.y + 1, box.width - 2, box.height - 2);
        // These probes use the original pointer hit and the original authored clip.
        const proved = prove(slots, current, boxPoints, exposedPoints).verified;
        if (alreadyVisible.every(old =>
          proved.some(marker => sameMarkerColumn(old.column!, marker.column) && marker.x === old.x && marker.y === old.y))) {
          return retainMotionPoint(proved, slots, current);
        }
      };

      if (grid && !measureRegions) {
        // The grid CSSOM exposes resolved track sizes, including populated implicit tracks.
        const tracksIn = (value: string, gap: string, position: string, axis: typeof x, reversed: boolean) => {
          const tracks = value.replace(/\[[^\]]*\]/g, '').trim().split(/\s+/).map(size).map(track => track * axis.scale);
          const spacing = gap === 'normal' ? 0 : cssLengthIn(view, gap, axis.length / axis.scale) * axis.scale;
          if (!tracks.every(track => track > 0) || !Number.isFinite(spacing)) return [];
          const used = tracks.reduce((sum, track) => sum + track, 0) + spacing * (tracks.length - 1);
          const packing = columnMarkerPacking(position, Math.max(0, axis.length - used), tracks.length);
          let start = packing.leading;
          return tracks.map(length => {
            const offset = reversed ? axis.length - start - length : start;
            start += length + spacing + packing.gap;
            return { offset, length };
          });
        };
        const columns = tracksIn(group.gridTemplateColumns, group.columnGap, group.justifyContent,
          inlineHorizontal ? x : y, inlineReversed);
        const rows = tracksIn(group.gridTemplateRows, group.rowGap, group.alignContent, inlineHorizontal ? y : x, blockReversed);
        if (rows.length * columns.length < targets.length) return [];
        const byColumn = group.gridAutoFlow.split(' ').includes('column');
        const columnAt = (index: number) => byColumn ? Math.floor(index / rows.length) : index % columns.length;
        const rowAt = (index: number) => byColumn ? index % rows.length : Math.floor(index / columns.length);
        const cellBox = (index: number) => {
          const inline = columns[columnAt(index)]!;
          const block = rows[rowAt(index)]!;
          const [u, v] = inlineHorizontal ? [inline, block] : [block, inline];
          return new DOMRect(stripLeft + u.offset, stripTop + v.offset, u.length, v.length);
        };
        const markerRuns = (indices: number[], state: typeof states[number]) => {
          const remaining = new Set(indices);
          const adjacency = new Map(indices.map(index => [index, [] as number[]]));
          const adjacent: { first: number; second: number; middle: ClipPoint }[] = [];
          for (const index of indices) {
            const column = columnAt(index), row = rowAt(index);
            for (const [neighbor, alongInline] of [
              [column + 1 < columns.length ? index + (byColumn ? rows.length : 1) : -1, true],
              [row + 1 < rows.length ? index + (byColumn ? 1 : columns.length) : -1, false],
            ] as const) {
              if (!remaining.has(neighbor)) continue;
              const a = cellBox(index), b = cellBox(neighbor);
              const middle = alongInline === inlineHorizontal
                ? { x: (Math.min(a.right, b.right) + Math.max(a.left, b.left)) / 2, y: a.top + a.height / 2 }
                : { x: a.left + a.width / 2, y: (Math.min(a.bottom, b.bottom) + Math.max(a.top, b.top)) / 2 };
              adjacent.push({ first: index, second: neighbor, middle });
            }
          }
          if (adjacent.length) {
            // Trim the border of each generated marker. A spanning marker still paints
            // across an internal track boundary, including when its grid has no gap.
            const trimmed = groupOff + markerPart + '{clip-path:inset(1px)!important}';
            sheet.replaceSync(trimmed);
            const crossing = adjacent.filter(({ middle }) => hit(middle));
            sheet.replaceSync(trimmed + mask(state));
            for (const { first, second, middle } of crossing) {
              if (hit(middle)) continue;
              adjacency.get(first)!.push(second);
              adjacency.get(second)!.push(first);
            }
          }
          const runs: number[][] = [];
          for (const index of indices) {
            if (!remaining.delete(index)) continue;
            const run = [index];
            for (let next = 0; next < run.length; next++) {
              for (const neighbor of adjacency.get(run[next]!)!) {
                if (remaining.delete(neighbor)) run.push(neighbor);
              }
            }
            runs.push(run);
          }
          return runs;
        };
        const guessedSlots = targets.map((_, index) => cellBox(index));
        const placed = prove(guessedSlots);
        const clippedRefs = proveClippedSlots(guessedSlots, placed.verified);
        if (clippedRefs) return clippedRefs;
        const proven = new Set(placed.verified.map(marker => marker.column!.index));
        if (placed.columnHits.every((points, index) => points.length === 0 || proven.has(index))) {
          const separated = placed.current < 0 || rangesFor(placed.current).every(([start, end, state]) => {
            const indices = [...proven].filter(index => index >= start && index < end);
            return markerRuns(indices, state).length === indices.length;
          });
          if (separated) return placed.verified.length === targets.length
            ? retainMotionPoint(placed.verified, guessedSlots, placed.current) : placed.verified;
        }

        // A state can be placed explicitly or span several tracks. Recover its
        // order only when the complete set of live marker regions is observed.
        const cellCount = rows.length * columns.length;
        if (cellCount > 64) return [];
        const cells = Array.from({ length: cellCount }, (_, index) => cellBox(index));
        const clip = markerPart + '{clip-path:inset(0)!important}';
        const cellHits = hitsIn(cells, clip);
        const slots = states.map(pseudo => {
          sheet.replaceSync(groupOff + clip + mask(pseudo));
          return cellHits.flatMap((points, index) => points.some(point => !hit(point)) ? [index] : []);
        });
        const occupied = slots.flat();
        if (new Set(occupied).size !== occupied.length || occupied.length !== cellHits.filter(points => points.length > 0).length) return [];
        const regions = slots.map((indices, index) => markerRuns(indices, states[index]!));
        const current = regions[0]!.length;
        const ordered = regions.flat();
        if (regions[1]!.length !== 1 || ordered.length !== targets.length || atStop >= 0 && atStop !== current) return [];
        // A grid area is rectangular. Disconnected fragments do not establish a marker.
        if (ordered.some(run => new Set(run.map(columnAt)).size * new Set(run.map(rowAt)).size !== run.length)) return [];
        const boxes = ordered.map(run => pointsBounds(run.flatMap(index => {
          const cell = cells[index]!;
          return [{ x: cell.left, y: cell.top }, { x: cell.right, y: cell.bottom }];
        })));
        const verified = prove(boxes, current).verified;
        return verified.length === targets.length ? retainMotionPoint(verified, boxes, current) : [];
      }

      if (measureRegions) {
        // Some display:none states reflow the strip during relative-state
        // probes. Measure unique anchors in the authored layout before probing
        // paint. Keep them only when the same boxes survive the hit checks.
        let currentColumnAnchored = false;
        const anchoredMarkersAtStop = () => {
          if (atStop < 0 || targets.filter(atColumnStop).length !== 1) return [];
          sheet.replaceSync('');
          const statesToMeasure = states.map(pseudo => ({ part: markerPart + pseudo,
            previous: view.getComputedStyle(scroller, '::column::scroll-marker' + pseudo).getPropertyValue('anchor-name') }));
          const anchors = measure(statesToMeasure);
          currentColumnAnchored = Boolean(anchors[1]);
          const ranges = rangesFor(atStop);
          if (ranges.every(([, , pseudo]) => anchors[states.indexOf(pseudo)])
            || ranges.some(([start, end, pseudo]) => end - start > 1 && anchors[states.indexOf(pseudo)])) return [];
          if (!anchors[1]) {
            // An element can be selected at the same stop as a column. Verify
            // that its inline start coincides with that stop's scrollport.
            sheet.replaceSync('');
            const elements = mixed ? elementMarkerMembers(scroller, 'keyboard') : undefined;
            const parts = (elements ?? []).slice(0, 32).flatMap(({ owner }) => {
              const selector = selectorInRoot(owner, root);
              return selector ? [{ part: selector + '::scroll-marker:target-current', origin: owner,
                previous: view.getComputedStyle(owner, '::scroll-marker').getPropertyValue('anchor-name') }] : [];
            });
            const selected = measure(parts).flatMap((box, index) => box ? [parts[index]!.origin] : []);
            const owner = selected.length === 1 ? selected[0] : undefined;
            if (!owner) return [];
            const { horizontal } = targets[atStop]!.column!;
            const reverse = (style.direction === 'rtl') !== (style.writingMode === 'sideways-lr');
            const edge = horizontal ? reverse ? 'right' : 'left' : reverse ? 'bottom' : 'top';
            const border = scroller.getBoundingClientRect();
            const viewportStart = horizontal ? border.left + scroller.clientLeft * scroller.currentCSSZoom
              : border.top + scroller.clientTop * scroller.currentCSSZoom;
            const size = horizontal ? scroller.clientWidth : scroller.clientHeight;
            const padding = style.scrollPaddingInlineStart === 'auto' ? 0 : cssLengthIn(view, style.scrollPaddingInlineStart, size);
            const start = viewportStart + (reverse ? size - padding : padding) * scroller.currentCSSZoom;
            if (!(Math.abs(owner.getBoundingClientRect()[edge] - start) <= 1)) return [];
          }
          const slots = Array<DOMRect | undefined>(targets.length).fill(undefined);
          for (const [start, end, pseudo] of ranges) {
            if (end === start + 1) slots[start] = anchors[states.indexOf(pseudo)]?.rect;
          }
          // Keep the anchor snapshot taken in the authored layout. Replacing
          // the sheet between state probes can rebuild a hidden marker and
          // change which box a shared anchor name resolves to.
          let samples = slots.map(box => box ? boxPoints(box).filter(hit) : []);
          const firstRule = sheet.cssRules.length;
          try {
            sheet.insertRule(groupOff, firstRule);
            samples = samples.map(points => points.filter(hit));
            sheet.insertRule(mask(), firstRule + 1);
            samples = samples.map(points => points.filter(point => !hit(point)));
          } finally {
            while (sheet.cssRules.length > firstRule) sheet.deleteRule(firstRule);
          }
          sheet.replaceSync('');
          const verified = targets.flatMap((target, index) => {
            const point = samples[index]?.find(hit);
            return point ? [{ ...target, ...point }] : [];
          });
          // A state anchor only replaces the full region scan when every
          // anchored slot has a hit. A sibling with a difficult edge still
          // needs the normal region and clip proof.
          return verified.length === slots.filter(Boolean).length ? retainMotionPoint(verified, slots, atStop) : [];
        };
        const anchored = mixed && anchoredMarkersAtStop();
        if (anchored && anchored.length) return anchored;
        // Locate the generated boxes in group coordinates, regardless of the direction they paint.
        const geometry = measuredGeometry(view);
        const local = geometry.localTransform(scroller, group, true) ?? boxTransform(group, view);
        if (!local) return [];
        const matches = (a: DOMRect, b: DOMRect) => Math.abs(a.width - b.width) <= .75 && Math.abs(a.height - b.height) <= .75;
        const ancestors = geometry.linearTransform(above(scroller), true)?.scale(scroller.currentCSSZoom);
        const projection = [ancestors, groupBox.matrix].flatMap(basis => {
          if (!basis?.is2D) return [];
          const { a, b, c, d } = basis;
          const viewportBasis = new view.DOMMatrixReadOnly([a, b, c, d, 0, 0]);
          const matrix = viewportBasis.multiply(local);
          const reference = projectedBounds(matrix, 0, 0, x.full, y.full);
          return reference && matches(reference, strip) && Number.isFinite(viewportBasis.inverse().a)
            ? [{ viewportBasis, matrix, reference }] : [];
        })[0];
        const groupLocal = projection ? local : boxTransform(group, view);
        if (!groupLocal || !projection && !groupLocal.is2D) return [];
        const frame = !projection ? projectMarkerFlow(scroller, view, geometry, groupLocal, x.full, y.full, strip) : undefined;
        const borderPose = projection
          ? new view.DOMMatrixReadOnly().translate(strip.left - projection.reference.left, strip.top - projection.reference.top)
            .multiply(projection.matrix)
          : frame?.multiply(groupLocal);
        if (!borderPose) return [];
        const pose = borderPose.translate(x.inset, y.inset);
        const width = x.length / x.scale, height = y.length / y.scale;
        const bounds = projectedBounds(pose, 0, 0, width, height);
        if (!bounds) return [];
        const { viewport, edges: clips, centerProbe, shapedClips } = markerFlowViewport(scroller, view, geometry);
        if (!(viewport.width > 2 && viewport.height > 2)) return [];
        const fit = (start: number, length: number, leading: number, extent: number, reversed: boolean, centered: boolean) => {
          if (start >= leading && start + length <= leading + extent) return 0;
          const first = leading + 1, last = leading + extent - length - 1;
          if (last < first) return (centered ? (first + last) / 2 : reversed ? last : first) - start;
          return Math.max(first, Math.min(start, last)) - start;
        };
        let inlineFromEnd = inlineReversed !== (flex && group.flexDirection === 'row-reverse');
        let blockFromEnd = blockReversed !== (flex && group.flexDirection === 'column-reverse');
        if (flex) {
          const row = group.flexDirection.startsWith('row');
          const reversed = row ? inlineFromEnd : blockFromEnd;
          const logicalReverse = row ? inlineReversed : blockReversed;
          const align = group.justifyContent.split(' ').at(-1);
          let fromEnd = reversed;
          if (align === 'flex-end') fromEnd = !reversed;
          else if (align === 'end') fromEnd = !logicalReverse;
          else if (align === 'start') fromEnd = logicalReverse;
          else if ((row === inlineHorizontal) && (align === 'left' || align === 'right')) fromEnd = align === 'right';
          if (row) inlineFromEnd = fromEnd;
          else blockFromEnd = fromEnd;
        }
        const centerMain = flex && group.justifyContent.split(' ').at(-1) === 'center';
        const mainHorizontal = group.flexDirection.startsWith('row') === inlineHorizontal;
        const desired = {
          x: centerProbe && bounds.width <= viewport.width ? viewport.left + (viewport.width - bounds.width) / 2 - bounds.left
            : fit(bounds.left, bounds.width, viewport.left, viewport.width,
              inlineHorizontal ? inlineFromEnd : blockFromEnd, centerMain && mainHorizontal),
          y: centerProbe && bounds.height <= viewport.height ? viewport.top + (viewport.height - bounds.height) / 2 - bounds.top
            : fit(bounds.top, bounds.height, viewport.top, viewport.height,
              inlineHorizontal ? blockFromEnd : inlineFromEnd, centerMain && !mainHorizontal),
        };
        const corners = quad(0, 0, width, height).map(point => projectPoint(pose, point));
        let placement = frame ? fitProjectedMarker(frame,
          quad(x.inset, y.inset, width, height).map(point => groupLocal.transformPoint(point)),
          viewport, clips, 4 * Math.max(view.innerWidth, view.innerHeight, x.full, y.full), centerProbe, root, shapedClips)
          : clips.length && corners.every(point => point !== undefined)
            ? fitMarkerClip(corners, bounds, viewport, desired, clips) : desired;
        if (!placement) return [];
        if (!frame && shapedClips.length && corners.every(point => point !== undefined)) {
          placement = fitShapedMarkerClip(root, corners, bounds, viewport, placement, clips, shapedClips);
        }
        const { x: tx, y: ty } = placement;
        let reveal = '', samplePose = pose;
        const groupAnimations = () => markerAnimations().filter(({ effect }) =>
          effect instanceof view.KeyframeEffect && effect.pseudoElement === '::scroll-marker-group');
        let runningTransitions: Set<string> | undefined;
        const groupTransitions = () => {
          if (typeof view.CSSTransition !== 'function' || typeof view.KeyframeEffect !== 'function') return;
          return runningTransitions ??= new Set(groupAnimations().flatMap(animation =>
            animation instanceof view.CSSTransition ? [animation.transitionProperty] : []));
        };
        if (tx || ty) {
          // Fit the sequence inside the usable region for measurement. A wide group
          // can still expose all its markers inside that region.
          const referenceBox = clipReferenceBox(group.transformBox, group, x.full, y.full);
          const current = referenceBox && planarTranslation(view, group.translate, referenceBox.width, referenceBox.height);
          const shift = projection ? projection.viewportBasis.inverse().transformPoint(placement) : placement;
          const translated = current && ('translate:' + (current.x + shift.x) + 'px ' + (current.y + shift.y) + 'px!important;');
          const transitionList = (value: string) => cssImageList(value, ',').map(item => item.trim());
          const listTime = (values: readonly string[], index: number) => {
            const time = values[index % values.length];
            return time === undefined ? NaN : Number.parseFloat(time) * (time.endsWith('ms') ? 1 : 1000);
          };
          const properties = transitionList(group.transitionProperty);
          const durations = transitionList(group.transitionDuration);
          const delays = transitionList(group.transitionDelay);
          const active = groupTransitions();
          const transitions = (property: string, aliases: readonly string[] = []) => {
            if (active?.has(property) || aliases.some(alias => active?.has(alias))) return true;
            for (let index = properties.length - 1; index >= 0; index--) {
              const value = properties[index]!;
              if (value === property || value === 'all' || aliases.includes(value)) {
                return listTime(durations, index) + listTime(delays, index) > 0;
              }
            }
            return false;
          };
          const moveByTransform = () => {
            if (group.offsetPath !== 'none') return;
            // Prepend the same shift to the transform list in its own axes.
            const axes = planarRotateScale(view, group.rotate, group.scale);
            const point = axes?.inverse().transformPoint(shift);
            if (!point || ![point.x, point.y].every(Number.isFinite)) return;
            const transform = group.transform === 'none' ? '' : ' ' + group.transform;
            return 'transform:translate(' + point.x + 'px,' + point.y + 'px)' + transform + '!important;';
          };
          let positions: string[] = [];
          if (translated && !transitions('translate')) {
            positions = [translated];
          } else if (group.offsetPath === 'none' && !transitions('transform', ['-webkit-transform'])) {
            const transformed = moveByTransform();
            if (transformed) positions = [transformed];
          } else if (group.offsetPath === 'none' && ['absolute', 'fixed', 'relative'].includes(group.position)) {
            // Computed insets can show a pixel value even for an authored auto
            // edge. Keep only the placement that preserves the measured size.
            const insetRules = (start: 'left' | 'top', end: 'right' | 'bottom', delta: number) => {
              if (!delta) return [''];
              const inline = (start === 'left') === inlineHorizontal;
              const axis = inline ? 'inset-inline' : 'inset-block';
              const reversed = inline ? inlineReversed : blockReversed;
              return ([[start, delta], [end, -delta]] as const).flatMap(([property, move]) => {
                const startAt = size(group[property]);
                const edge = ((property === start) !== reversed) ? 'start' : 'end';
                return Number.isFinite(startAt) && !transitions(property, ['inset', axis, axis + '-' + edge])
                  ? [property + ':' + (startAt + move) + 'px!important;'] : [];
              });
            };
            const vertical = insetRules('top', 'bottom', shift.y);
            positions = insetRules('left', 'right', shift.x).flatMap(horizontal => vertical.map(value => horizontal + value));
          }
          const shifted = frame?.translate(shift.x, shift.y).multiply(groupLocal);
          const expected = shifted ? projectedBounds(shifted, 0, 0, x.full, y.full)
            : new DOMRect(strip.left + tx, strip.top + ty, strip.width, strip.height);
          if (!expected) return [];
          const matchPlacement = (choices: string[]) => choices.map(rule => groupPart + '{' + rule + '}').find(rule => {
            const moved = measureGroup(rule);
            return moved && matches(moved.rect, expected)
              && Math.abs(moved.rect.left - expected.left) <= .75 && Math.abs(moved.rect.top - expected.top) <= .75;
          });
          let placed = matchPlacement(positions);
          if (!placed && active) {
            // Override only the probe's property. Keep the authored transition entries
            // in place and restore the original value before removing the override.
            const quietProperty = active.has('translate') ? 'transform' : 'translate';
            const aliases = quietProperty === 'transform' ? ['-webkit-transform'] : [];
            if (active.has(quietProperty) || aliases.some(alias => active.has(alias))) return [];
            const declaration = quietProperty === 'translate' ? translated : moveByTransform();
            if (declaration && transitions(quietProperty, aliases)) {
              const appendZero = (values: readonly string[]) =>
                [...properties.map((_, index) => values[index % values.length]), '0s'].join(',');
              const quiet = new view.CSSStyleSheet();
              quiet.replaceSync(groupPart + '{transition-property:' + [...properties, quietProperty].join(',')
                + '!important;transition-duration:' + appendZero(durations)
                + '!important;transition-delay:' + appendZero(delays) + '!important}');
              root.adoptedStyleSheets = [...root.adoptedStyleSheets, quiet];
              const groupStyle = () => view.getComputedStyle(scroller, '::scroll-marker-group');
              afterClear(() => { void groupStyle().getPropertyValue(quietProperty); });
              const applied = groupStyle();
              const appliedProperties = transitionList(applied.transitionProperty);
              const last = appliedProperties.length - 1;
              if (appliedProperties[last] === quietProperty && listTime(transitionList(applied.transitionDuration), last) === 0
                && listTime(transitionList(applied.transitionDelay), last) === 0) {
                placed = matchPlacement([declaration]);
              }
            }
          }
          if (!placed) return [];
          reveal = placed;
          if (shifted) samplePose = shifted.translate(x.inset, y.inset);
        }
        const sample = (point: ClipPoint) => {
          const mapped = projectPoint(samplePose, point);
          if (mapped) return frame ? mapped : { x: mapped.x + tx, y: mapped.y + ty };
        };
        // A marker and its originating scroller can be separate layers at the same point.
        const paintDepth = (point: ClipPoint | undefined) => point
          ? root.elementsFromPoint(point.x, point.y).reduce((count, hit) => count + Number(hit === scroller), 0) : 0;
        const insetMarkerEdges = (box: DOMRect) => {
          const dx = Math.min(1, (box.width + 2 * clipX) / 4), dy = Math.min(1, (box.height + 2 * clipY) / 4);
          return { near: box.left - clipX + dx, far: box.right + clipX - dx,
            top: box.top - clipY + dy, bottom: box.bottom + clipY - dy };
        };
        const localRequest = requestedPoint && unprojectPoint(pose, requestedPoint);
        const pointsIn = (box: DOMRect) => {
          const points = markerBoxPoints(box).map(point => projectPoint(pose, point)).filter(point => point !== undefined);
          if (requestedPoint && localRequest
            && localRequest.x >= box.left - clipX && localRequest.x < box.right + clipX
            && localRequest.y >= box.top - clipY && localRequest.y < box.bottom + clipY) {
            points.unshift(requestedPoint);
          }
          const edges = quad(box.x, box.y, box.width, box.height).map(point => projectPoint(pose, point));
          if (edges.every(point => point !== undefined)
            && !edges.every(point => containsPoint(viewport, point.x, point.y) && clips.every(clip => edgeDistance(clip, point) >= 0))) {
            const clip = quad(viewport.x, viewport.y, viewport.width, viewport.height);
            const inside = { x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2 };
            const visible = clip.reduce((polygon, point, index) =>
              clipToProjectedEdge(polygon, point, clip[(index + 1) % clip.length]!, inside), edges);
            const exposed = clips.reduce((polygon, edge) => clipToHalfPlane(polygon, point => edgeDistance(edge, point)), visible);
            if (exposed.length >= 3) points.push(polygonCenter(exposed));
          }
          // Recover the border from the measured inset before probing exposed edges.
          const { near, far, top, bottom } = insetMarkerEdges(box);
          const midX = box.left + box.width / 2, midY = box.top + box.height / 2;
          for (const [x, y] of [[near, midY], [far, midY], [midX, top], [midX, bottom],
            [near, top], [near, bottom], [far, top], [far, bottom]] as const) {
            const point = projectPoint(pose, { x, y });
            if (point) points.push(point);
          }
          return points;
        };
        // Only scan edges of markers that had no verified hit in the first pass.
        const search = searchMarkerOpening(root, view, pointsIn, point => projectPoint(pose, point));
        const additionalHitPoints = (box: DOMRect) => {
          const { near, far, top, bottom } = insetMarkerEdges(box);
          return search(box, scroller, near, top, far - near, bottom - top);
        };
        const ceiling = 768;
        let step = Math.max(1, Math.ceil(Math.sqrt(width * height / ceiling)));
        while (Math.ceil(width / step) * Math.ceil(height / step) > ceiling) step++;
        let columns = Math.ceil(width / step), rows = Math.ceil(height / step);
        // Spend more of the existing budget across the short axis of oversized
        // groups so a marker still has an interior sample between clipped edges.
        const lineSamples = targets.length * 3;
        if (bounds.width > viewport.width && width > height) {
          rows = Math.min(Math.ceil(height), lineSamples);
          columns = Math.min(Math.ceil(width), Math.floor(ceiling / rows));
        } else if (bounds.height > viewport.height && height > width) {
          columns = Math.min(Math.ceil(width), lineSamples);
          rows = Math.min(Math.ceil(height), Math.floor(ceiling / columns));
        }
        const cost = columns * rows;
        if (cost > budget.remaining) return [];
        budget.remaining -= cost;
        let firstColumn = 0, lastColumn = width, firstRow = 0, lastRow = height;
        if (!frame && pose.is2D && (bounds.width > viewport.width || bounds.height > viewport.height)) {
          // Sample the portion of the long axis Chrome can actually paint.
          // The inverse projection also covers rotated and reflected groups.
          const inverse = pose.inverse();
          const visible = pointsBounds(quad(viewport.left - tx, viewport.top - ty, viewport.width, viewport.height)
            .map(point => inverse.transformPoint(point)));
          if (bounds.width > viewport.width && width > height) {
            firstColumn = Math.max(0, visible.left);
            lastColumn = Math.min(width, visible.right);
          }
          if (bounds.height > viewport.height && height > width) {
            firstRow = Math.max(0, visible.top);
            lastRow = Math.min(height, visible.bottom);
          }
          if (!(lastColumn > firstColumn && lastRow > firstRow)) return [];
        }
        const dx = (lastColumn - firstColumn) / columns, dy = (lastRow - firstRow) / rows;
        const clipX = dx / 2 + .125, clipY = dy / 2 + .125;
        const clip = (extra = 0) => reveal + groupOff + markerPart
          + '{clip-path:inset(' + (clipY + extra) + 'px ' + (clipX + extra) + 'px)!important}';
        const lattice = (col: number, row: number): ClipPoint =>
          ({ x: firstColumn + (col + .5) * dx, y: firstRow + (row + .5) * dy });
        const paintedAt = (points: (ClipPoint | undefined)[], clipping: string) => {
          sheet.replaceSync(clipping);
          const candidate = points.map(paintDepth);
          sheet.replaceSync(clipping + mask());
          return points.map((point, index) => candidate[index]! > paintDepth(point) ? candidate[index]! : 0);
        };
        const samples = Array.from({ length: cost }, (_, index) => sample(lattice(index % columns, Math.floor(index / columns))));
        const clipping = clip();
        const depth = paintedAt(samples, clipping);
        const visible = samples.flatMap((_, index) => depth[index] ? [index] : []);
        if (!visible.length) return [];
        const labels = new Int8Array(cost).fill(-1);
        let classified = 0;
        for (const [state, pseudo] of states.entries()) {
          sheet.replaceSync(clipping + mask(pseudo));
          for (const index of visible) {
            if (paintDepth(samples[index]) >= depth[index]!) continue;
            if (labels[index] >= 0) return [];
            labels[index] = state;
            classified++;
          }
        }
        const pending = classified === 0;
        if (!pending && classified !== visible.length) return [];
        if (pending) for (const index of visible) labels[index] = 0;

        const regions: { state: number; left: number; right: number; top: number; bottom: number }[] = [];
        for (const seed of visible) {
          const state = labels[seed]!;
          if (state < 0) continue;
          const cells = [seed];
          labels[seed] = -1;
          let left = columns, right = -1, top = rows, bottom = -1;
          for (let i = 0; i < cells.length; i++) {
            const index = cells[i]!;
            const col = index % columns, row = Math.floor(index / columns);
            left = Math.min(left, col);
            right = Math.max(right, col);
            top = Math.min(top, row);
            bottom = Math.max(bottom, row);
            for (const next of [col > 0 ? index - 1 : -1, col + 1 < columns ? index + 1 : -1, index - columns, index + columns]) {
              if (labels[next] !== state) continue;
              labels[next] = -1;
              cells.push(next);
            }
          }
          if (cells.length !== (right - left + 1) * (bottom - top + 1)) return [];
          regions.push({ state, left, right, top, bottom });
        }
        if (regions.length > targets.length) return [];
        const byState = states.map((_, index) => regions.filter(region => region.state === index));
        const missingRegions = regions.length < targets.length;
        // A complete state partition identifies ordinals even between stops. If
        // a whole state stops painting, use the unique live stop to preserve its
        // missing slots. A partially measured state cannot establish ordinals.
        const current = missingRegions ? atStop : byState[0]!.length;
        const expected = [current, 1, targets.length - current - 1];
        if (missingRegions && (current < 0 || targets.filter(atColumnStop).length !== 1
          || byState[1]!.length === 0 && !currentColumnAnchored
          || byState.some((side, index) => side.length > 0 && side.length !== expected[index]))) return [];
        const elementSelected = mixed && (byState[0]!.length === targets.length || byState[2]!.length === targets.length);
        if (!pending && !elementSelected && !missingRegions && byState[1]!.length !== 1) return [];

        // Locate the edges more precisely than the sample spacing. A tighter
        // inset must then move every edge while keeping the adjacent interior hit.
        const edges = regions.flatMap(region => {
          const a = lattice(region.left, region.top), b = lattice(region.right, region.bottom);
          const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;
          return [
            { horizontal: true, cross: midY, inward: 1, near: a.x, far: a.x - dx },
            { horizontal: true, cross: midY, inward: -1, near: b.x, far: b.x + dx },
            { horizontal: false, cross: midX, inward: 1, near: a.y, far: a.y - dy },
            { horizontal: false, cross: midX, inward: -1, near: b.y, far: b.y + dy },
          ];
        });
        const edgePoint = (edge: typeof edges[number], along: number) =>
          sample(edge.horizontal ? { x: along, y: edge.cross } : { x: edge.cross, y: along });
        for (let pass = 0; pass < 8; pass++) {
          const middle = edges.map(edge => (edge.near + edge.far) / 2);
          const hits = paintedAt(edges.map((edge, index) => edgePoint(edge, middle[index]!)), clipping);
          for (const [index, edge] of edges.entries()) {
            if (hits[index]) edge.near = middle[index]!;
            else edge.far = middle[index]!;
          }
        }
        const boundary = edges.map(edge => Math.round((edge.near + edge.far) * 32) / 64);
        const outer = edges.map((edge, index) => edgePoint(edge, boundary[index]! + edge.inward * .25));
        const inner = edges.map((edge, index) => edgePoint(edge, boundary[index]! + edge.inward * 1.75));
        const tight = paintedAt([...outer, ...inner], clip(1));
        if (tight.slice(0, edges.length).some(Boolean) || !tight.slice(edges.length).every(Boolean)
          || !paintedAt(outer, clipping).every(Boolean)) return [];

        const boxes = new Map(regions.map((region, index) => {
          const [left, right, top, bottom] = boundary.slice(index * 4, index * 4 + 4);
          return [region, new DOMRect(left, top, right! - left!, bottom! - top!)];
        }));
        const alongInline = grid ? !group.gridAutoFlow.startsWith('column') : !flex || group.flexDirection.startsWith('row');
        const horizontal = alongInline === inlineHorizontal;
        const mainReverse = (alongInline ? inlineReversed : blockReversed) !== (flex && group.flexDirection.endsWith('reverse'));
        const crossReverse = (alongInline ? blockReversed : inlineReversed) !== (flex && group.flexWrap === 'wrap-reverse');
        const crossStart = (box: DOMRect) => horizontal ? crossReverse ? -box.bottom : box.top : crossReverse ? -box.right : box.left;
        const crossLength = (box: DOMRect) => horizontal ? box.height : box.width;
        const mainStart = (box: DOMRect) => horizontal ? mainReverse ? -box.right : box.left : mainReverse ? -box.bottom : box.top;
        const readingOrder = (group: typeof regions) => {
          const ordered = group.map(region => boxes.get(region)!).sort((a, b) => crossStart(a) - crossStart(b));
          const lines: { end: number; boxes: DOMRect[] }[] = [];
          for (const box of ordered) {
            const start = crossStart(box), end = start + crossLength(box);
            const line = lines.at(-1);
            if (line && start < line.end) {
              line.end = Math.min(line.end, end);
              line.boxes.push(box);
            } else lines.push({ end, boxes: [box] });
          }
          return lines.flatMap(line => line.boxes.sort((a, b) => mainStart(a) - mainStart(b)));
        };
        const ordered = byState.flatMap((side, index) => missingRegions && side.length === 0
          ? Array<DOMRect | undefined>(expected[index]!).fill(undefined) : readingOrder(side));
        if (pending || elementSelected) {
          const hits = hitsIn(ordered, '', pointsIn, additionalHitPoints);
          return targets.flatMap((target, index) => {
            const point = hits[index]?.[0];
            return point ? [{ ...target, ...point, ...(pending ? { pendingSelection: true as const } : {}) }] : [];
          });
        }
        // Keep a still-valid observed point if the group moved during or after the read.
        // The same marker must paint at that point and pass the current state mask.
        let matchingPoints = pointsIn;
        const observedColumn = observedMarker?.column;
        const moving = geometryMoves();
        if (observedColumn && (observedMarker.observedDuringMotion || moving)) {
          const observedBox = ordered[targets.findIndex(({ column }) => sameMarkerColumn(observedColumn, column))];
          const { x, y } = observedMarker;
          const localPoint = unprojectPoint(pose, { x, y });
          if (observedBox && localPoint && containsPoint(observedBox, localPoint.x, localPoint.y)) {
            matchingPoints = box => box === observedBox ? [{ x, y }, ...pointsIn(box)] : pointsIn(box);
          }
        }
        // The complete layout defines ordinals. Only live, unobstructed points become refs.
        const verified = prove(ordered, current, matchingPoints, additionalHitPoints).verified;
        return moving ? verified.map(marker => ({ ...marker, observedDuringMotion: true })) : verified;
      }

      const row = group.flexDirection.startsWith('row');
      const horizontal = row === inlineHorizontal;
      const reverseFlow = (row ? inlineReversed : blockReversed) !== group.flexDirection.endsWith('reverse');
      const gap = row ? group.columnGap : group.rowGap;
      const main = horizontal ? x : y;
      const space = gap === 'normal' ? 0 : cssLengthIn(view, gap, main.length / main.scale) * main.scale;
      const span = (main.length - (targets.length - 1) * space) / targets.length;
      if (!(span > 0)) return [];
      const boxAt = (start: number, length: number) => new DOMRect(
        stripLeft + (horizontal ? start : 0), stripTop + (horizontal ? 0 : start),
        horizontal ? length : x.length, horizontal ? y.length : length,
      );
      const slotStart = (index: number) => {
        const slot = reverseFlow ? targets.length - 1 - index : index;
        return slot * (span + space);
      };
      const guessedSlots = targets.map((_, index) => boxAt(slotStart(index), span));
      const initial = prove(guessedSlots);
      const uniform = initial.verified;
      const clippedRefs = proveClippedSlots(guessedSlots, uniform);
      if (clippedRefs) return clippedRefs;

      // Marker states can have different sizes. Temporarily clip their paint
      // to their boxes so overflowing text cannot bridge the gaps in the strip.
      const clipped = groupOff + markerPart + '{clip-path:inset(0)!important}';
      const pointAt = (offset: number): ClipPoint => horizontal
        ? { x: stripLeft + offset, y: stripTop + y.length / 2 }
        : { x: stripLeft + x.length / 2, y: stripTop + offset };
      if (uniform.length === targets.length || uniform.length === 0 && initial.columnHits.every(choices => choices.length > 0)) {
        const inset = Math.min(1, span / 4);
        const edges = targets.map((_, index) => {
          const start = slotStart(index);
          return [pointAt(start + inset), pointAt(start + span - inset)];
        });
        sheet.replaceSync(clipped);
        if (edges.every(pair => pair.every(hit))) {
          if (uniform.length === targets.length) {
            const uniformStates = rangesFor(initial.current).every(([start, end, pseudo]) => {
              sheet.replaceSync(clipped + mask(pseudo));
              return edges.slice(start, end).every(pair => pair.every(point => !hit(point)));
            });
            if (uniformStates) return retainMotionPoint(uniform, guessedSlots, initial.current);
          } else {
            // Chrome can paint a first strip before it assigns any selected state.
            // Prove a complete sequence of separate slots before using its order.
            sheet.replaceSync(clipped + states.map(mask).join(''));
            const unclassified = edges.every(pair => pair.every(hit));
            const separated = space >= 1 && targets.slice(1).every((_, index) => !hit(pointAt((index + 1) * (span + space) - space / 2)));
            if (unclassified && separated) return targets.map((target, index) => ({
              ...target, ...initial.columnHits[index]![0]!, pendingSelection: true,
            }));
          }
        }
      }
      const axisStart = horizontal ? stripLeft : stripTop;
      if (axisStart < 0 || axisStart + main.length > (horizontal ? view.innerWidth : view.innerHeight)) return uniform;
      const count = Math.min(1_536, Math.ceil(main.length));
      const step = main.length / count;
      const samples = Array.from({ length: count }, (_, index) => pointAt(index * step));
      sheet.replaceSync(clipped);
      const hits = samples.map(hit);
      sheet.replaceSync(clipped + mask());
      const markerHits = samples.map((point, index) => hits[index] && !hit(point));
      type Span = { start: number; end: number };
      const stateSpans = states.map(pseudo => {
        sheet.replaceSync(clipped + mask(pseudo));
        const runs: Span[] = [];
        for (let index = 0; index < samples.length; index++) {
          if (!markerHits[index] || hit(samples[index]!)) continue;
          const left = index * step;
          const right = (index + 1) * step;
          const last = runs.at(-1);
          if (last?.end === left) last.end = right;
          else runs.push({ start: left, end: right });
        }
        return runs;
      });
      // Between snap stops, identify the current ordinal from the live CSS states.
      // Require one observed run per marker when its state partition is unknown.
      const complete = stateSpans[1]!.length === 1
        && stateSpans.reduce((total, runs) => total + runs.length, 0) === targets.length;
      const current = atStop >= 0 ? atStop : complete ? stateSpans[0]!.length : initial.current;
      if (current < 0) return uniform;
      const measured: Span[] = [];
      for (const [start, end, pseudo] of rangesFor(current)) {
        const runs = stateSpans[states.indexOf(pseudo)]!;
        if (runs.length === 1 && space < step && end - start > 1) {
          const only = runs[0]!;
          const first = slotStart(start), last = slotStart(end - 1);
          // A cover can remove some of a run even when the remaining cells touch.
          // There is no evidence for splitting it unless it spans the expected slots.
          if (Math.abs(only.start - Math.min(first, last)) > step
            || Math.abs(only.end - Math.max(first, last) - span) > step) return uniform;
          const width = (only.end - only.start) / (end - start);
          for (let slot = start; slot < end; slot++) {
            const index = reverseFlow ? end - slot - 1 : slot - start;
            measured[slot] = { start: only.start + index * width, end: only.start + (index + 1) * width };
          }
        } else {
          if (runs.length !== end - start) return uniform;
          if (reverseFlow) runs.reverse();
          for (let slot = start; slot < end; slot++) measured[slot] = runs[slot - start]!;
        }
      }
      // A cover can split a visible run or hide one entirely. Check the complete strip.
      const ordered = reverseFlow ? [...measured].reverse() : measured;
      const used = ordered.reduce((total, item) => total + item.end - item.start, 0);
      const free = Math.max(0, main.length - used - (targets.length - 1) * space);
      const packing = columnMarkerPacking(group.justifyContent, free, targets.length, reverseFlow);
      const tolerance = step * 1.5;
      const trailing = free - packing.leading - (targets.length - 1) * packing.gap;
      if (Math.abs(ordered[0]!.start - packing.leading) > tolerance
        || Math.abs(main.length - ordered.at(-1)!.end - trailing) > tolerance
        || ordered.some((run, index) => index > 0
        && Math.abs(run.start - ordered[index - 1]!.end - space - packing.gap) > tolerance)) return uniform;
      const boxes = measured.map(run => boxAt(run.start, run.end - run.start));
      const recovered = prove(boxes, current).verified;
      return recovered.length === targets.length ? retainMotionPoint(recovered, boxes, current) : uniform;
    }) ?? [];
  };
  const markerProbes = { remaining: 1_536 };
  const markersOn = (scroller: Element, style: CSSStyleDeclaration, budget = markerProbes, observedMarker?: PageScrollMarker): PageScrollMarker[] => {
    const view = scroller.ownerDocument.defaultView;
    if (!view || !markerGroup(style) || !scrollContainer(style) || typeof view.HTMLElement !== 'function'
      || !(scroller instanceof view.HTMLElement) || inertOf(scroller)) return [];
    const group = view.getComputedStyle(scroller, '::scroll-marker-group');
    // The originating marker can paint even when the generated group box is hidden.
    if (group.display === 'none' || group.opacity === '0') return [];
    const root = scroller.getRootNode() as Document | ShadowRoot;
    const readColumns = (hasElementMarkers?: boolean) => columnMarkers(scroller, style, group, budget,
      { observedMarker, hasElementMarkers });
    if (observedMarker?.column) return readColumns();
    const targets = elementMarkerMembers(scroller)?.slice(0, 32);
    if (targets?.length === 0) return readColumns();
    const geometry = withMarkerSheet(scroller, sheet => {
      const measure = markerAnchorProbe(root, scroller, sheet);
      const selector = selectorInRoot(scroller, root);
      if (!measure || !selector) return;
      const markers = (targets ?? []).flatMap(target => {
        const owner = selectorInRoot(target.owner, root);
        if (!owner) return [];
        return [{ target, origin: target.owner, part: owner + '::scroll-marker', previous: view.getComputedStyle(target.owner, '::scroll-marker')
          .getPropertyValue('anchor-name') }];
      });
      const [strip, ...markerBoxes] = measure([{ part: selector + '::scroll-marker-group', previous: group.getPropertyValue('anchor-name') }, ...markers]);
      const boxes = markers.flatMap(({ target }, index) => markerBoxes[index] ? [{ target, box: markerBoxes[index]! }] : []);
      return { strip, boxes };
    });
    const markers = new Map<HTMLElement, PageScrollMarker>();
    // Anchor queries supply the actual generated boxes. Verify the visible part
    // against page hit testing after restoring the stylesheet.
    for (const { target, box } of geometry?.boxes ?? []) {
      const points = markerBoxPoints(box.rect, view);
      if (box.center) points.unshift(box.center);
      for (const { x, y } of points) {
        const marker = scrollMarkers.read(target.owner, x, y);
        if (marker?.scroller !== scroller) continue;
        markers.set(marker.owner, marker);
        break;
      }
    }
    if (targets?.length && targets.length === markers.size) return [...markers.values(), ...readColumns(true)];
    // Fall back to bounded hit testing for controls without a resolvable anchor.
    const box = geometry?.strip?.rect ?? (above(scroller) ?? scroller).getBoundingClientRect();
    const left = Math.max(0, box.left), right = Math.min(view.innerWidth, box.right);
    const top = Math.max(0, box.top), bottom = Math.min(view.innerHeight, box.bottom);
    const columns = Math.ceil(Math.min(32, (right - left) / 8));
    const rows = Math.ceil(Math.min(24, (bottom - top) / 8));
    const centered = (marker: PageScrollMarker): PageScrollMarker => {
      const boxes = [...marker.owner.getClientRects()];
      const forward = (x: number, y: number, horizontal: boolean, direction: 1 | -1) => {
        const position = horizontal ? x : y;
        const edge = horizontal ? direction > 0 ? right : left : direction > 0 ? bottom : top;
        let low = 0, high = Math.floor(Math.abs(edge - position));
        while (low < high && budget.remaining > 0) {
          budget.remaining--;
          const distance = Math.ceil((low + high) / 2);
          const sample = position + direction * distance;
          const u = horizontal ? sample : x, v = horizontal ? y : sample;
          const sameHit = root.elementFromPoint(u, v) === marker.owner && !boxes.some(rect => containsPoint(rect, u, v));
          if (sameHit) low = distance;
          else high = distance - 1;
        }
        return position + direction * low;
      };
      // Move the sampled point away from the control's edges for activation.
      const x = Math.floor((forward(marker.x, marker.y, true, -1) + forward(marker.x, marker.y, true, 1)) / 2);
      const y = Math.floor((forward(x, marker.y, false, -1) + forward(x, marker.y, false, 1)) / 2);
      return readElementMarker(marker.owner, x, y, false) ?? marker;
    };
    for (let row = 0; row < rows && budget.remaining > 0 && markers.size < 32; row++) {
      for (let col = 0; col < columns && budget.remaining > 0 && markers.size < 32; col++, budget.remaining--) {
        const x = left + (col + 0.5) * (right - left) / columns, y = top + (row + 0.5) * (bottom - top) / rows;
        const hit = root.elementFromPoint(x, y);
        if (!hit || markers.has(hit as HTMLElement)) continue;
        const marker = readElementMarker(hit, x, y, false);
        if (marker?.scroller === scroller) markers.set(marker.owner, centered(marker));
      }
    }
    if (geometry?.boxes.some(({ target }) => !markers.has(target.owner))) {
      const search = searchMarkerOpening(root, view, box => markerBoxPoints(box, view));
      for (const { target, box } of geometry.boxes) {
        if (markers.has(target.owner)) continue;
        const left = Math.max(0, box.rect.left), top = Math.max(0, box.rect.top);
        const width = Math.min(view.innerWidth, box.rect.right) - left;
        const height = Math.min(view.innerHeight, box.rect.bottom) - top;
        if (width <= 2 || height <= 2) continue;
        for (const { x, y } of search(box.rect, target.owner, left + 1, top + 1, width - 2, height - 2)) {
          const marker = scrollMarkers.read(target.owner, Math.round(x), Math.round(y));
          if (marker?.scroller !== scroller) continue;
          markers.set(marker.owner, marker);
          break;
        }
      }
    }
    return [...markers.values(), ...readColumns(true)];
  };
  scrollMarkers.readColumn = (element, point) => {
    const view = element.ownerDocument.defaultView;
    if (!view || !(element instanceof view.HTMLElement) || !element.isConnected || inertOf(element)) return;
    const style = view.getComputedStyle(element);
    if (!markerGroup(style) || !scrollContainer(style)) return;
    const group = view.getComputedStyle(element, '::scroll-marker-group');
    if (group.display === 'none' || group.opacity === '0') return;
    const matches = columnMarkers(element, style, group, { remaining: 768 }, { requestedPoint: point })
      .filter(marker => marker.x === point.x && marker.y === point.y);
    if (matches.length === 1) return matches[0];
  };
  scrollMarkers.visible = (scroller, observedMarker) => {
    const view = scroller.ownerDocument.defaultView;
    return view ? markersOn(scroller, view.getComputedStyle(scroller), { remaining: 768 }, observedMarker) : [];
  };
  scrollMarkers.resolve = marker => {
    const column = marker.column;
    const current = column ? scrollMarkers.visible(marker.scroller, marker).find(item =>
      sameMarkerColumn(column, item.column)
      && (marker.pendingSelection || item.x === marker.x && item.y === marker.y))
      : scrollMarkers.read(marker.owner, marker.x, marker.y);
    if (current?.scroller === marker.scroller && current.label === marker.label) return current;
  };
  const emitScrollFocusPair = (target: Element, relatedTarget: Element | null,
    [first, second]: readonly [string, string], current: () => boolean) => {
    const view = target.ownerDocument.defaultView;
    if (!view || !current()) return false;
    target.dispatchEvent(new view.FocusEvent(first, { relatedTarget, composed: true }));
    if (!current()) return false;
    target.dispatchEvent(new view.FocusEvent(second, { relatedTarget, bubbles: true, composed: true }));
    return current();
  };
  scrollMarkers.focusCarrier = (carrier, current, control) => {
    if (!current()) return false;
    let owner: HTMLElement = carrier;
    if (control && 'scroller' in control) {
      const state = world.recuedMarkerFocus;
      if (!state || state.released || state.marker !== control || control.scroller !== carrier) return false;
      state.lifetime?.abort();
      delete world.recuedMarkerFocus;
      owner = control.owner;
    } else if (control) {
      const state = world.recuedScrollButtonFocus;
      if (!state || state.released || state.button !== control || control.host !== carrier) return false;
      state.lifetime.abort();
      delete world.recuedScrollButtonFocus;
    }
    return emitScrollFocusPair(owner, carrier, ['blur', 'focusout'], current)
      && emitScrollFocusPair(carrier, owner, ['focus', 'focusin'], current);
  };
  const activeIn = (doc: Document) => {
    let focused = doc.activeElement;
    for (let depth = 0; focused && depth < 32; depth++) {
      const next = shadowOf(focused)?.activeElement;
      if (!next) break;
      focused = next;
    }
    return focused;
  };
  const sameButton = (one: PageScrollButton | undefined, other: PageScrollButton) =>
    one?.host === other.host && one.direction === other.direction && one.label === other.label;
  const liveButton = (button: PageScrollButton) =>
    scrollButtons.describe(button.host).find(live => sameButton(live, button));
  const clearButtonFocus = () => {
    world.recuedScrollButtonFocus?.lifetime.abort();
    delete world.recuedScrollButtonFocus;
  };
  scrollButtons.focus = (button, current, pointer = false) => {
    const { host } = button;
    const doc = host.ownerDocument;
    const view = doc.defaultView;
    const available = () => current() && liveButton(button)?.enabled === true;
    if (!view || !available()) return false;
    const previous = activeIn(doc);
    const oldMarker = world.recuedMarkerFocus;
    const oldButton = world.recuedScrollButtonFocus;
    const previousButton = previous === host && oldButton?.button.host === host && !oldButton.released
      && oldButton.url === doc.URL && liveButton(oldButton.button) ? oldButton.button : undefined;
    if (oldButton && sameButton(previousButton, button)) {
      if (pointer) oldButton.pointer = true;
      return true;
    }

    const options: ScrollControlFocusOptions = { preventScroll: true, ...(pointer ? { focusVisible: false } : {}) };
    let restoreTabIndex = previous === host
      ? (oldMarker?.marker.scroller === host ? oldMarker.restoreTabIndex : undefined)
        ?? (oldButton?.button.host === host ? oldButton.restoreTabIndex : undefined)
      : undefined;
    if (previous !== host) {
      host.focus(options);
      if (activeIn(doc) === previous && !host.hasAttribute('tabindex') && available()) {
        // A generated button can take focus even when its scroller cannot.
        host.setAttribute('tabindex', '-1');
        const restoreOnBlur = (event: FocusEvent) => {
          if (event.isTrusted && event.composedPath()[0] === host) restore();
        };
        const restore = () => {
          host.removeEventListener('blur', restoreOnBlur, true);
          if (host.getAttribute('tabindex') === '-1') host.removeAttribute('tabindex');
        };
        host.addEventListener('blur', restoreOnBlur, true);
        host.focus(options);
        if (activeIn(doc) !== host) restore();
        else restoreTabIndex = restore;
      }
    }
    const focused = () => available() && activeIn(doc) === host;
    if (!focused()) return false;
    if (previous === host) {
      const previousMarker = oldMarker?.marker.scroller === host && !oldMarker.released && oldMarker.url === doc.URL
        && oldMarker.left === host.scrollLeft && oldMarker.top === host.scrollTop && oldMarker.marker.owner.isConnected
        ? oldMarker.marker : undefined;
      if (!scrollMarkers.focusCarrier(host, focused, previousMarker ?? previousButton)) return false;
    }
    world.recuedMarkerFocus?.lifetime?.abort();
    delete world.recuedMarkerFocus;
    clearButtonFocus();
    const lifetime = new view.AbortController();
    const listen = { capture: true, signal: lifetime.signal };
    const entry = { button, url: doc.URL, released: false, pointer, lifetime,
      ...(restoreTabIndex ? { restoreTabIndex } : {}) };
    const clear = () => {
      if (world.recuedScrollButtonFocus === entry) clearButtonFocus();
    };
    world.recuedScrollButtonFocus = entry;
    host.addEventListener('blur', event => {
      if (!entry.released && event.isTrusted && event.composedPath()[0] === host) clear();
    }, listen);
    doc.addEventListener('focusin', () => { if (entry.released) clear(); }, listen);
    for (const type of ['pointerdown', 'keydown']) doc.addEventListener(type, event => {
      if (event.isTrusted) clear();
    }, listen);
    view.addEventListener('pagehide', clear, { ...listen, once: true });
    return true;
  };
  scrollButtons.settleFocus = async (button, current) => {
    const { host } = button;
    const doc = host.ownerDocument;
    const view = doc.defaultView;
    const entry = world.recuedScrollButtonFocus;
    if (!view || !current() || !host.isConnected) return;
    await new Promise<void>(resolve => {
      const target = host === doc.scrollingElement ? doc : host;
      const finish = () => {
        view.clearTimeout(timer);
        target.removeEventListener('scrollend', finish);
        resolve();
      };
      const timer = view.setTimeout(finish, 100);
      target.addEventListener('scrollend', finish, { once: true });
    });
    if (!entry || entry.released || !sameButton(entry.button, button) || world.recuedScrollButtonFocus !== entry
      || entry.url !== doc.URL || !current() || activeIn(doc) !== host || liveButton(button)?.enabled !== false) return;
    // A disabled button loses focus but keeps its position for the next Tab.
    entry.released = true;
    host.blur();
    if (world.recuedScrollButtonFocus === entry && activeIn(doc) !== doc.body) clearButtonFocus();
  };
  scrollMarkers.focus = (marker, current, options = {}) => {
    const { owner, scroller } = marker;
    const doc = scroller.ownerDocument;
    const view = doc.defaultView;
    if (!view || !current()) return false;
    // A focus event that leaves a closed tree exposes its host to the window.
    let exposedScroller: Element = scroller;
    for (let root = scroller.getRootNode(); root instanceof view.ShadowRoot; root = root.host.getRootNode()) {
      if (root.mode === 'closed') exposedScroller = root.host;
    }
    const active = () => activeIn(doc);
    const before = active();
    const old = world.recuedMarkerFocus;
    const oldButton = world.recuedScrollButtonFocus;
    const previousProxy = !old?.released && old?.marker.scroller === before ? old.marker : undefined;
    const previousMarker = previousProxy?.scroller === scroller ? previousProxy : undefined;
    const previous = previousProxy?.owner ?? (options.previous === undefined ? before : options.previous);
    const previousFocus = !previousProxy && (previous === doc.body || previous === doc.documentElement)
      && !previous?.matches(':focus') ? null : previous;
    const released = options.release === true;
    const url = doc.URL;
    const forwardFocus = (event: FocusEvent, target: EventTarget, relatedTarget: EventTarget | null) => {
      event.stopImmediatePropagation();
      target.dispatchEvent(new view.FocusEvent(event.type, {
        relatedTarget, bubbles: event.bubbles, composed: event.composed, view: event.view,
      }));
    };
    if (!released && before === scroller && old?.marker.owner === owner && old.marker.label === marker.label
      && old.marker.scroller === scroller && old.marker.column?.index === marker.column?.index) {
      old.left = scroller.scrollLeft;
      old.top = scroller.scrollTop;
      return true;
    }

    const oldButtonRestore = oldButton?.button.host === scroller ? oldButton.restoreTabIndex : undefined;
    let restoreTabIndex = before === scroller ? old?.restoreTabIndex ?? oldButtonRestore : undefined;
    if (released) scroller.blur();
    else if (before !== scroller) {
      // The real activeElement is the scroller. Marker focus events are retargeted to the owner.
      const quiet = (event: Event) => {
        const target = event.composedPath()[0];
        if (target === scroller || target === exposedScroller && active() === scroller) event.stopImmediatePropagation();
      };
      const leaving = (event: FocusEvent) => {
        const target = event.composedPath()[0];
        if (target && event.relatedTarget === scroller
          && (event.isTrusted && target === before || target === previousProxy?.owner)) {
          forwardFocus(event, target, owner);
        }
      };
      const focusOptions: ScrollControlFocusOptions = { preventScroll: true, ...(options.pointer ? { focusVisible: false } : {}) };
      view.addEventListener('focus', quiet, true);
      view.addEventListener('focusin', quiet, true);
      if (owner !== scroller) {
        view.addEventListener('blur', leaving, true);
        view.addEventListener('focusout', leaving, true);
      }
      try {
        scroller.focus(focusOptions);
        if (active() === before && !scroller.hasAttribute('tabindex') && current()) {
          scroller.setAttribute('tabindex', '-1');
          const restoreOnBlur = (event: FocusEvent) => {
            if (event.isTrusted && event.composedPath()[0] === scroller) restore();
          };
          const restore = () => {
            scroller.removeEventListener('blur', restoreOnBlur, true);
            if (scroller.getAttribute('tabindex') === '-1') scroller.removeAttribute('tabindex');
          };
          scroller.addEventListener('blur', restoreOnBlur, true);
          scroller.focus(focusOptions);
          if (active() !== scroller) restore();
          else restoreTabIndex = restore;
        }
      } finally {
        view.removeEventListener('focus', quiet, true);
        view.removeEventListener('focusin', quiet, true);
        if (owner !== scroller) {
          view.removeEventListener('blur', leaving, true);
          view.removeEventListener('focusout', leaving, true);
        }
      }
    }

    const focused = () => current() && active() === scroller;
    if (released ? doc.URL !== url || active() !== doc.body || !scroller.isConnected : !focused()) return false;
    if (!released && before === scroller) {
      // Different stops can share the scroller's real DOM focus.
      const outgoing = previousMarker?.owner ?? scroller;
      if (!emitScrollFocusPair(outgoing, owner, ['blur', 'focusout'], focused)) return false;
      if (oldButton && oldButton.button.host === scroller && world.recuedScrollButtonFocus === oldButton) {
        oldButton.lifetime.abort();
        delete world.recuedScrollButtonFocus;
      }
    }
    old?.lifetime?.abort();
    const lifetime = new view.AbortController();
    const entry = { marker, url, left: scroller.scrollLeft, top: scroller.scrollTop, lifetime,
      ...(released ? { released: true as const } : restoreTabIndex ? { restoreTabIndex } : {}) };
    world.recuedMarkerFocus = entry;
    const clear = () => {
      if (world.recuedMarkerFocus === entry) delete world.recuedMarkerFocus;
      lifetime.abort();
    };
    const { signal } = lifetime;
    if (released) doc.addEventListener('focusin', clear, { capture: true, once: true, signal });
    else scroller.addEventListener('blur', clear, { once: true, signal });
    if (!released && owner !== scroller) {
      // The scroller carries DOM focus for the marker. Relay a focus change
      // that page code initiates as well as one that Bridge initiates.
      const forwardedLoss = new Set<string>();
      const leave = (event: FocusEvent) => {
        if (!event.isTrusted || event.composedPath()[0] !== exposedScroller || forwardedLoss.has(event.type)) return;
        const first = forwardedLoss.size === 0;
        forwardedLoss.add(event.type);
        if (first) {
          if (world.recuedMarkerFocus === entry) delete world.recuedMarkerFocus;
          restoreTabIndex?.();
          // The rest of this native focus change follows blur synchronously.
          view.queueMicrotask(() => lifetime.abort());
        }
        forwardFocus(event, owner, event.relatedTarget);
      };
      const arrive = (event: FocusEvent) => {
        const target = event.composedPath()[0];
        if (forwardedLoss.size && target && event.isTrusted && event.relatedTarget === scroller) {
          forwardFocus(event, target, owner);
        }
      };
      const capture = { capture: true, signal };
      view.addEventListener('blur', leave, capture);
      view.addEventListener('focusout', leave, capture);
      view.addEventListener('focus', arrive, capture);
      view.addEventListener('focusin', arrive, capture);
    }
    for (const type of ['pointerdown', 'keydown']) doc.addEventListener(type, event => {
      if (event.isTrusted) clear();
    }, { capture: true, signal });
    view.addEventListener('pagehide', clear, { once: true, signal });
    if (released) return true;
    const relatedTarget = before !== scroller && !previousProxy && previousFocus === owner ? null : previousFocus;
    if (emitScrollFocusPair(owner, relatedTarget, ['focus', 'focusin'], focused)) return true;
    clear();
    return false;
  };
  scrollMarkers.members = (scroller, purpose) => {
    const view = scroller.ownerDocument.defaultView;
    if (!view || !scroller.isConnected || inertOf(scroller)) return;
    const style = view.getComputedStyle(scroller);
    if (!markerGroup(style) || view.getComputedStyle(scroller, '::scroll-marker-group').display === 'none') return [];
    const targets = elementMarkerMembers(scroller, 'keyboard');
    if (!targets) return;
    const columns = columnDestinations(scroller, style);
    if (!columns) return targets;
    const unproven = () => targets.length ? targets : purpose === 'tab' ? undefined : columns;
    const selected = columns.findIndex(({ column }) => !!column
      && Math.abs((column.horizontal ? scroller.scrollLeft : scroller.scrollTop) - column.offset) <= 1);
    if (selected < 0) return unproven();
    const placed = withMarkerSheet(scroller, (sheet, root) => {
      const selector = selectorInRoot(scroller, root);
      const measure = markerAnchorProbe(root, scroller, sheet);
      if (!selector || !measure) return;
      const marker = selector + '::column::scroll-marker';
      const parts = [':target-before', ':target-current', ':target-after'].map(state => marker + state);
      const boxes = measure(parts.map(part => ({ part, allowLine: true })));
      const hidden = new Set<number>();
      if (purpose !== undefined && boxes.some(Boolean)) for (const [index, box] of boxes.entries()) {
        if (!box) continue;
        const points = markerBoxPoints(box.rect, view);
        if (!points.length) continue;
        const part = parts[index]!;
        const rule = selector + '::scroll-marker-group{pointer-events:none!important}'
          + marker + '{pointer-events:none!important}' + part + '{pointer-events:auto!important}';
        const depth = ({ x, y }: ClipPoint) => root.elementsFromPoint(x, y)
          .filter(element => element === scroller).length;
        sheet.replaceSync(rule);
        const authored = points.map(depth);
        sheet.replaceSync(rule + part + '{visibility:visible!important}');
        if (points.some((point, i) => depth(point) > authored[i]!)) hidden.add(index);
      }
      return { boxes, hidden };
    });
    // Layout can put the column anchors on either side of a selected
    // element marker. A single measured side identifies all the columns.
    if (!placed || !placed.boxes.some(Boolean)) return unproven();
    const columnSelected = Boolean(placed.boxes[1]);
    const columnSide = Boolean(placed.boxes[0]) === Boolean(placed.boxes[2]) ? undefined
      : placed.boxes[0] ? 0 : 2;
    if (!columnSelected && (!targets.length || columnSide === undefined)) return unproven();
    return [...targets, ...columns.flatMap((target, index) => {
      const state = columnSelected ? index < selected ? 0 : index > selected ? 2 : 1 : columnSide!;
      if (!placed.boxes[state]) return [];
      return [{ ...target, ...(state === 1 ? { keyboardSelected: true as const } : {}),
        ...(placed.hidden.has(state) ? { keyboardHidden: true as const } : {}) }];
    })];
  };
  scrollMarkers.settleFocus = async current => {
    const state = world.recuedMarkerFocus;
    if (!state || state.released) return;
    const { owner, scroller, column } = state.marker;
    const view = scroller.ownerDocument.defaultView;
    const stillFocused = () => world.recuedMarkerFocus === state && current() && scroller.isConnected
      && scroller.scrollLeft === state.left && scroller.scrollTop === state.top
      && (scroller.getRootNode() as Document | ShadowRoot).activeElement === scroller && !shadowOf(scroller)?.activeElement;
    if (!view || !stillFocused()) return;

    // The jump can change :target-current during rendering, after the key or click.
    await new Promise<void>(resolve => {
      let frame = 0;
      const finish = () => {
        view.cancelAnimationFrame(frame);
        view.clearTimeout(timer);
        resolve();
      };
      const timer = view.setTimeout(finish, 120);
      frame = view.requestAnimationFrame(() => { frame = view.requestAnimationFrame(finish); });
    });
    if (!stillFocused()) return;
    const live = column ? scrollMarkers.members(scroller, 'navigate')?.find(marker =>
      marker.owner === owner && sameMarkerColumn(column, marker.column))
      : scrollMarkers.describe(owner, 'keyboard');
    if (live?.keyboardHidden && live.scroller === scroller) scrollMarkers.focus(live, stillFocused, { release: true });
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
  if (world.recuedTableRefs) {
    const { byRef, byElement } = world.recuedTableRefs;
    for (const [ref, table] of byRef) {
      if (table.current()) continue;
      byRef.delete(ref);
      byElement.delete(table.element);
    }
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
  const MATHML_NAMESPACE = 'http://www.w3.org/1998/Math/MathML';
  const mathOperandLayouts = new Map([
    ['mfrac', 'fraction'], ['mroot', 'root'], ['msub', 'subscript'], ['msup', 'superscript'],
  ]);
  const isSvgLink = (element: Element): element is SVGAElement =>
    element.localName === 'a' && element.namespaceURI === SVG_NAMESPACE && element.matches(':any-link');
  const isXmlLink = (element: Element) =>
    element.localName === 'link' && element.namespaceURI !== 'http://www.w3.org/1999/xhtml'
    && /(?:\/|\+)xml$/i.test(element.ownerDocument.contentType);
  const xmlLinkMarker = ' data-recued-xml-link';
  const linkHref = (element: Element) => isSvgLink(element) ? element.href.animVal : element.getAttribute('href');
  const SVG_GROUPS = new Set(['svg', 'g', 'a', 'switch', 'text', 'foreignObject']);
  const SVG_TEXT_CHILDREN = new Set(['tspan', 'textPath', 'a']);
  let structureComplete = true;
  // `value`, `checked`, `selected` and `disabled` are written from the live element below.
  // Slice U — and `aria-modal`, so the server can say a dialog that blocks the page is open.
  const KEPT = ['id', 'name', 'type', 'role', 'href', 'alt', 'title', 'placeholder', 'for', 'aria-label',
    'data-testid', 'contenteditable', 'aria-expanded', 'aria-haspopup', 'aria-checked', 'aria-selected', 'aria-modal',
    'aria-controls', 'aria-owns', 'aria-labelledby', 'aria-activedescendant', 'aria-disabled', 'aria-current', 'aria-sort',
    'aria-invalid', 'aria-errormessage', 'aria-readonly', 'aria-required', 'aria-posinset', 'aria-setsize',
    'usemap', 'shape', 'coords'];
  const ACTIONABLE_ROLES = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem',
    'menuitemcheckbox', 'menuitemradio', 'option', 'textbox', 'searchbox', 'combobox', 'slider',
    'spinbutton', 'treeitem']);
  const POPUP_ROLES = new Set(['listbox', 'menu', 'tree', 'grid']);
  const basicShapeKind = /^(?:(?:margin|border|padding|content|fill|stroke|view)-box )?(circle|ellipse|inset|polygon|rect|xywh|path|shape)\(/;
  const calendarStepBases = new Map([
    ['date', { initial: '1970-01-01', format: /^\d{4,8}-\d{2}-\d{2}$/ }],
    ['time', { initial: '00:00', format: /^\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/ }],
    ['month', { initial: '1970-01', format: /^\d{4,8}-\d{2}$/ }],
    ['week', { initial: '1970-W01', format: /^\d{4,8}-W\d{2}$/ }],
    ['datetime-local', { initial: '1970-01-01T00:00', defaultStep: 60,
      format: /^\d{4,8}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/ }],
  ]);
  const ARIA_RANGE_ROLES = new Set(['slider', 'spinbutton', 'meter', 'progressbar', 'scrollbar', 'separator']);
  const PROTECTED = /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i;

  const cut = (text: string) => text.length > limits.max_value_chars
    ? `${text.slice(0, limits.max_value_chars)}…` : text;
  const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const attribute = (name: string, value: string) => ` ${name}="${escapeText(cut(value)).replace(/"/g, '&quot;')}"`;
  const captureLanguage = (value: string): boolean =>
    value.length <= Math.min(64, limits.max_value_chars) && /^[a-z]{1,8}(?:-[a-z0-9]{1,8})*$/i.test(value);
  const resolveHref = (value: string, base?: string): URL | undefined => {
    try { return new URL(value, base); } catch { return undefined; }
  };
  const openerRequest = (rel: string[]) =>
    rel.includes('opener') && !rel.includes('noopener') && !rel.includes('noreferrer') ? 'retain' : 'isolate';
  const referrerPolicyNames = /^(?:no-referrer|no-referrer-when-downgrade|same-origin|origin|origin-when-cross-origin|strict-origin|strict-origin-when-cross-origin|unsafe-url)$/;
  const documentReferrers = new WeakMap<Document, string | undefined>();
  const documentReferrerOf = (doc: Document): string | undefined => {
    if (!documentReferrers.has(doc)) {
      const entries = doc.head?.querySelectorAll('meta[name="referrer" i][content]');
      const value = entries?.length === 1 ? entries[0]?.getAttribute('content')?.trim().toLowerCase() : undefined;
      documentReferrers.set(doc, value && referrerPolicyNames.test(value) ? value : undefined);
    }
    return documentReferrers.get(doc);
  };
  const documentReferenceOf = (element: Element, value: string, preferLocalPath = false): string | undefined => {
    const candidate = value.trim();
    const source = candidate ? resolveHref(candidate, element.baseURI) : undefined;
    if (!source || !/^https?:$/.test(source.protocol) || source.username || source.password) return undefined;
    // Keep site-relative paths copyable, including resolved resources when
    // requested. Queries and fragments keep the absolute URL.
    const local = (preferLocalPath || !/^(?:[a-z][a-z0-9+.-]*:|[\\/]{2})/i.test(candidate)) && !source.pathname.startsWith('//')
      && !source.search && !source.hash && source.origin === resolveHref(element.ownerDocument.URL)?.origin;
    const address = local ? source.pathname : source.href;
    return address.length <= limits.max_value_chars ? address : undefined;
  };
  const documentAddress = resolveHref(document.URL);
  if (documentAddress) documentAddress.hash = '';
  const baseTargets = new WeakMap<Document, string | null>();
  const capturedTargetName = (target: string): string => /^_(?:self|blank|top|parent)$/i.test(target)
    ? target.toLowerCase() : /^[A-Za-z][\w.-]{0,119}$/.test(target) ? target : '';
  const navigationTargetOf = (element: Element, override: string | null = null): string | null => {
    const own = override ?? Element.prototype.getAttribute.call(element, 'target');
    if (own) return own;
    const doc = element.ownerDocument;
    if (!baseTargets.has(doc)) {
      const base = [...doc.querySelectorAll('base[target]')].find(node => node.namespaceURI === 'http://www.w3.org/1999/xhtml');
      baseTargets.set(doc, base?.getAttribute('target') ?? null);
    }
    return baseTargets.get(doc) ?? null;
  };
  const namedAnchors = new Map<string, HTMLAnchorElement | undefined>();
  const firstNamedAnchor = (name: string): HTMLAnchorElement | undefined => {
    if (!namedAnchors.has(name)) {
      let anchor: HTMLAnchorElement | undefined;
      for (const node of document.getElementsByName(name)) {
        if (node instanceof HTMLAnchorElement) { anchor = node; break; }
      }
      namedAnchors.set(name, anchor);
    }
    return namedAnchors.get(name);
  };
  const revealsFragment = (target: Element): boolean => {
    const hidden = '[hidden="until-found" i]';
    if (!target.closest(hidden) || target.closest('[data-recued-owner-surface]')
      || ariaExcluded(target) || inertOf(target)) return false;
    let revealable = false;
    for (let node: Element | null = target; node; node = above(node)) {
      const style = styleOf(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      if (style.contentVisibility === 'hidden') {
        if (!node.matches(hidden) || style.display === 'inline' || style.display === 'contents') return false;
        revealable = true;
      }
    }
    return revealable;
  };
  const fragmentTargetOf = (link: Element, href: string): string | undefined => {
    if (link.ownerDocument !== document || !href.includes('#')) return undefined;
    const url = resolveHref(href, link.baseURI);
    if (!url || !documentAddress) return undefined;
    const raw = url.hash.slice(1);
    url.hash = '';
    if (url.href !== documentAddress.href) return undefined;
    if (raw === '') return 'top';
    if (raw.startsWith(':~:') && raw.slice(3).split('&').some(directive => /^text=.+/.test(directive))) return 'text';
    const fragment = raw.split(':~:', 1)[0]!;
    if (!fragment || fragment.length > limits.max_value_chars) return 'unavailable';
    // The URL decoder handles malformed percent escapes like browser fragment navigation does.
    // Preserve literal plus and ampersand while using it to decode this single value.
    const decoded = fragment.includes('%')
      ? new URLSearchParams('value=' + fragment.replaceAll('+', '%2B').replaceAll('&', '%26')).get('value')!
      : fragment;
    const literalId = document.getElementById(fragment);
    // Ordinary exact-id links need no extra marker. A reveal target can be
    // absent from the capture until the browser navigates to it.
    if (literalId && fragment === raw && fragment === decoded) return revealsFragment(literalId) ? 'reveal' : undefined;
    const observed = (key: string) => {
      const id = document.getElementById(key);
      const target = id ?? firstNamedAnchor(key);
      return target ? revealsFragment(target) ? 'reveal' : (id ? 'id:' : 'name:') + key : undefined;
    };
    const target = observed(fragment) ?? (decoded === fragment ? undefined : observed(decoded));
    if (!target && fragment === raw && /^top$/i.test(decoded)) return 'top';
    return target && target.length <= limits.max_value_chars ? target : 'unavailable';
  };

  const styleOf = (element: Element) => (element.ownerDocument.defaultView ?? window).getComputedStyle(element);
  const scrollInsetsOf = (style: CSSStyleDeclaration, kind: 'margin' | 'padding'): string =>
    ['top', 'right', 'bottom', 'left'].flatMap(edge => {
      const value = style.getPropertyValue('scroll-' + kind + '-' + edge);
      return /^-?\d{1,9}(?:\.\d{1,6})?(?:px|%)$/.test(value) && parseFloat(value) !== 0
        ? [edge + '=' + value] : [];
    }).join(' ');
  const compactTimeRanges = (ranges: TimeRanges): string | undefined => {
    if (ranges.length === 0 || ranges.length > 4) return undefined;
    const parts = Array.from({ length: ranges.length }, (_, index) =>
      `${Number(ranges.start(index).toFixed(3))}–${Number(ranges.end(index).toFixed(3))}s`);
    const value = parts.join(' | ');
    return value.length <= limits.max_value_chars ? value : undefined;
  };
  const transformedLayout = (element: Element): boolean => {
    for (let node: Element | null = element; node; node = above(node)) {
      const style = styleOf(node);
      if (style.transform !== 'none' || style.rotate !== 'none' || style.scale !== 'none') return true;
    }
    return false;
  };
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

  type DisplayDirection = 'top-to-bottom' | 'bottom-to-top' | 'left-to-right' | 'right-to-left';
  type DisplayOrder = { direction: DisplayDirection; axis?: 'rows' | 'columns'; positions: Map<Element, number> };
  type DisplayBounds = Pick<DOMRectReadOnly, 'top' | 'bottom' | 'left' | 'right'>;
  const gridRoles = '[role~="grid"],[role~="treegrid"],[role~="table"]';
  const gridCellRoles = '[role~="cell"],[role~="gridcell"],[role~="columnheader"],[role~="rowheader"]';
  const flexOrGrid = (element: Element) => /^(?:inline-)?(?:flex|grid)$/.test(styleOf(element).display);
  const layoutBox = (element: Element): DisplayBounds | undefined => {
    if (ariaExcluded(element)) return undefined;
    if (element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) return element.getBoundingClientRect();
    if (!element.matches('[role="row"]') || styleOf(element).display !== 'contents'
      || !element.childElementCount || element.childElementCount > 24) return undefined;
    // Only cells confined to this row establish its block-axis band.
    const cells = [...element.children];
    if (cells.some(cell => !cell.matches(gridCellRoles) || !shown(cell))) return undefined;
    const rects = cells.map(cell => cell.getBoundingClientRect());
    if (rects.some(rect => rect.width <= 0 || rect.height <= 0)) return undefined;
    const anchors = rects.filter((_, i) => {
      const cell = cells[i]!;
      return Number(cell.getAttribute('rowspan') ?? cell.getAttribute('aria-rowspan') ?? 1) === 1;
    });
    if (!anchors.length) return undefined;
    const grid = anchors.length < rects.length ? element.closest(gridRoles) : null;
    const vertical = grid && /^(?:vertical|sideways)-/.test(styleOf(grid).writingMode);
    const xBounds = vertical ? anchors : rects;
    const yBounds = vertical ? rects : anchors;
    return {
      top: Math.min(...yBounds.map(rect => rect.top)), bottom: Math.max(...yBounds.map(rect => rect.bottom)),
      left: Math.min(...xBounds.map(rect => rect.left)), right: Math.max(...xBounds.map(rect => rect.right)),
    };
  };
  const displayOrders = new WeakMap<Element, DisplayOrder | null>();
  const displayOrderOf = (parent: Element): DisplayOrder | null => {
    if (parent.childElementCount < 2 || parent.childElementCount > 24) return null;
    const saved = displayOrders.get(parent);
    if (saved !== undefined) return saved;
    displayOrders.set(parent, null);
    const container = parent.parentElement;
    const flattenedRow = container && parent.matches('[role="row"]')
      && styleOf(parent).display === 'contents' && flexOrGrid(container);
    if ((!flexOrGrid(parent) && !flattenedRow) || shadowOf(parent)) return null;
    const boxes = Array.from(parent.children).flatMap(child => {
      const rect = layoutBox(child);
      return rect ? [{ child, rect }] : [];
    });
    if (boxes.length < 2 || boxes.some(({ rect }) => rect.right <= rect.left || rect.bottom <= rect.top)) return null;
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
    const sequence = (vertical: boolean) => vertical ? orderedBy('top', 'bottom', 'left', 'right')
      : orderedBy('left', 'right', 'top', 'bottom');
    const grid = parent.matches(`[role~="row"],[role~="rowgroup"],${gridRoles}`) ? parent.closest(gridRoles) : null;
    const gridStyle = grid && grid.localName !== 'table' ? styleOf(grid) : undefined;
    let axis: DisplayOrder['axis'];
    let direction: DisplayDirection;
    let ordered: typeof boxes | undefined;
    if (grid && gridStyle && (gridStyle.writingMode !== 'horizontal-tb' || gridStyle.direction === 'rtl')) {
      const { writingMode, direction: textDirection } = gridStyle;
      const horizontal = writingMode === 'horizontal-tb';
      if (!horizontal && !/^(?:vertical|sideways)-(?:lr|rl)$/.test(writingMode)) return null;
      const row = parent.matches('[role~="row"]');
      const childRole = row ? gridCellRoles : '[role~="row"]';
      if (boxes.length !== parent.childElementCount || grid.hasAttribute('aria-rowcount')
        || parent.matches('[aria-rowindex],[aria-colindex]')
        || boxes.some(({ child }) => !child.matches(childRole) || child.matches('[aria-rowindex],[aria-colindex]')
          || Number(child.getAttribute('rowspan') ?? child.getAttribute('aria-rowspan') ?? 1) !== 1)) return null;
      const vertical = row ? !horizontal : horizontal;
      const reverse = row ? (textDirection === 'rtl') !== (writingMode === 'sideways-lr')
        : !horizontal && writingMode.endsWith('-rl');
      axis = row ? 'columns' : 'rows';
      direction = vertical ? (reverse ? 'bottom-to-top' : 'top-to-bottom') : (reverse ? 'right-to-left' : 'left-to-right');
      ordered = sequence(vertical);
      if (reverse) ordered?.reverse();
    } else {
      const vertical = sequence(true);
      direction = vertical ? 'top-to-bottom' : 'left-to-right';
      ordered = vertical ?? sequence(false);
      if (ordered?.every((box, i) => box === boxes[i])) return null;
    }
    if (!ordered) return null;
    const layout: DisplayOrder = { direction, ...(axis ? { axis } : {}),
      positions: new Map(ordered.map(({ child }, i) => [child, i + 1])) };
    displayOrders.set(parent, layout);
    return layout;
  };
  const gridColumnSlots = (row: Element, order: DisplayOrder): string | undefined => {
    const grid = row.parentElement;
    if (order.axis !== 'columns' || !grid?.matches(gridRoles)) return undefined;
    const rows = displayOrderOf(grid);
    const header = rows?.axis === 'rows' ? rows.positions.keys().next().value : undefined;
    if (!header?.matches('[role~="row"]') || header === row || ![...header.children].every(cell =>
      cell.matches('[role~="columnheader"]') && Number(cell.getAttribute('colspan') ?? cell.getAttribute('aria-colspan') ?? 1) === 1))
      return undefined;
    const headings = displayOrderOf(header);
    const band = layoutBox(row);
    if (headings?.axis !== 'columns' || headings.direction !== order.direction || !band) return undefined;
    const vertical = order.direction === 'top-to-bottom' || order.direction === 'bottom-to-top';
    const tracks = [...headings.positions.keys()].map(cell => cell.getBoundingClientRect());
    const tolerance = 0.5;
    const slots: number[] = [];
    let next = 0;
    for (const cell of order.positions.keys()) {
      const box = cell.getBoundingClientRect();
      const [start, end] = vertical ? [box.top, box.bottom] : [box.left, box.right];
      if (vertical ? box.left < band.left - tolerance || box.right > band.right + tolerance
        : box.top < band.top - tolerance || box.bottom > band.bottom + tolerance) return undefined;
      const hits = tracks.flatMap((track, index) => {
        const [low, high] = vertical ? [track.top, track.bottom] : [track.left, track.right];
        return Math.min(high, end) - Math.max(low, start) > tolerance ? [{ index, low, high }] : [];
      });
      const span = Number(cell.getAttribute('colspan') ?? cell.getAttribute('aria-colspan') ?? 1);
      const first = hits[0], last = hits.at(-1);
      if (!first || !last || hits.length !== span || first.index < next
        || last.index !== first.index + span - 1
        || start < Math.min(first.low, last.low) - tolerance || end > Math.max(first.high, last.high) + tolerance) return undefined;
      slots.push(first.index + 1);
      next = first.index + span;
    }
    return `tracks-${tracks.length}:${slots.join(',')}`;
  };
  const listOrdinals = new WeakMap<Element, Map<Element, { value: number; style: string }>>();
  const ordinalListStyle = /^(?:decimal(?:-leading-zero)?|(?:lower|upper)-(?:roman|alpha|latin))$/;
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
  let readableFrameOrdinal = 0;
  let frameObservation: string | undefined;
  const observeFrame = () => frameObservation ??=
    Array.from(crypto.getRandomValues(new Uint32Array(2)), word => word.toString(16).padStart(8, '0')).join('');
  const recordFrame = (path: string, slot: FrameSlot) => {
    frameSlots.set(path, slot);
    (globalThis as FrameObservationWorld).recuedFrameObservation = { id: observeFrame(), url: location.href, slots: frameSlots };
  };
  const isProtected = (element: Element) => {
    const type = element.localName === 'input' ? (element as HTMLInputElement).type : '';
    return type === 'password' || type === 'hidden' || PROTECTED.test(element.getAttribute('autocomplete') ?? '');
  };
  const radioResetGroups = new WeakMap<HTMLFormElement, Map<string, HTMLInputElement>>();
  const requiredRadioGroups = new WeakMap<Document | ShadowRoot, Map<HTMLFormElement | null, Set<string>>>();
  const belongsToRequiredRadioGroup = (field: HTMLInputElement): boolean => {
    const tree = field.getRootNode() as Document | ShadowRoot;
    let groups = requiredRadioGroups.get(tree);
    if (!groups) {
      groups = new Map();
      for (const member of tree.querySelectorAll<HTMLInputElement>('input[type="radio" i][required][name]')) {
        if (member.type !== 'radio' || !member.name) continue;
        const names = groups.get(member.form) ?? new Set<string>();
        names.add(member.name);
        groups.set(member.form, names);
      }
      requiredRadioGroups.set(tree, groups);
    }
    return groups.get(field.form)?.has(field.name) === true;
  };
  const formResetChecked = (field: HTMLInputElement, form: HTMLFormElement): boolean => {
    if (field.type !== 'radio' || !field.name) return field.defaultChecked;
    let groups = radioResetGroups.get(form);
    if (!groups) {
      groups = new Map();
      const controls = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements')!.get!.call(form) as HTMLFormControlsCollection;
      // Reset visits the form's controls in tree order. A later default-checked
      // radio replaces the earlier selection in the same group.
      for (const control of Array.from(controls)) {
        if (control.localName !== 'input') continue;
        const radio = control as HTMLInputElement;
        if (radio.type === 'radio' && radio.name && radio.defaultChecked) groups.set(radio.name, radio);
      }
      radioResetGroups.set(form, groups);
    }
    return groups.get(field.name) === field;
  };
  const hiddenOption = (option: Element): boolean => {
    const style = styleOf(option);
    return option.hasAttribute('hidden') || option.getAttribute('aria-hidden') === 'true'
      || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse';
  };
  const styledSelectPicker = (select: HTMLSelectElement) =>
    styleOf(select).appearance === 'base-select'
    && (select.ownerDocument.defaultView ?? window).getComputedStyle(select, '::picker(select)').appearance === 'base-select';
  const visibleSelectButtonText = (select: HTMLSelectElement): string => {
    const button = select.firstElementChild;
    if (button?.localName !== 'button' || select.multiple || select.size > 1 || isProtected(select)
      || styleOf(select).appearance !== 'base-select' || !shown(button)
      || button.closest('[data-recued-owner-surface]')
      || button.querySelector('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [data-recued-owner-surface]')) return '';
    // The rendered button may contain a styled, previously cloned selected option.
    return said((button as HTMLElement).innerText);
  };
  // Keep this name resolution in sync with the separately injected fillPageField.
  const richOptionName = (option: HTMLOptionElement): string => {
    const view = option.ownerDocument.defaultView ?? window;
    const compact = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim();
    const hiddenBox = (style: CSSStyleDeclaration) => style.display === 'none' || style.contentVisibility === 'hidden';
    const hiddenText = (style: CSSStyleDeclaration) => style.visibility === 'hidden' || style.visibility === 'collapse';
    const isHiddenReference = (source: Element): boolean => {
      if (hiddenText(view.getComputedStyle(source))) return true;
      for (let at: Element | null = source; at; at = at.parentElement) {
        if (at.getAttribute('aria-hidden') === 'true' || hiddenBox(view.getComputedStyle(at))) return true;
      }
      return false;
    };
    const contents = (source: Element, referenced = false): string | undefined => {
      if (source.closest('[data-recued-owner-surface]')) return '';
      const includeHidden = referenced && isHiddenReference(source);
      let text = '', visited = 0;
      const add = (part: string) => { text += part.slice(0, 4_097 - text.length); };
      const collect = (node: Node, visibleText = true): void => {
        visited++;
        if (node.nodeType === Node.TEXT_NODE) {
          if (visibleText) add(node.nodeValue ?? '');
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const part = node as HTMLElement;
        if (!includeHidden && part.getAttribute('aria-hidden') === 'true' || part.isContentEditable
          || part.matches('input, textarea, select, script, style, template, iframe, [data-recued-owner-surface]')) return;
        // The closed picker has no painted rows. Use the descendants' CSS
        // rather than asking whether the option currently has a box.
        const style = includeHidden ? undefined : view.getComputedStyle(part);
        if (style && hiddenBox(style)) return;
        const visible = !style || !hiddenText(style);
        if (visible) {
          const given = (referenced || part !== source) && compact(part.getAttribute('aria-label'));
          const svgTitle = part.localName === 'svg' && !part.matches('[role="none"], [role="presentation"]')
            ? part.querySelector(':scope > title')?.textContent : null;
          const alternative = given || svgTitle || (part.localName === 'img' ? part.getAttribute('alt') ?? '' : undefined);
          if (alternative !== undefined) {
            add(' ');
            add(alternative);
            add(' ');
            return;
          }
        }
        if (part !== source) add(' ');
        for (const child of part.childNodes) {
          if (visited >= 256 || text.length > 4_096) break;
          collect(child, visible);
        }
        if (part !== source) add(' ');
      };
      collect(source);
      return visited >= 256 || text.length > 4_096 ? undefined : compact(text);
    };
    // The reflected getter resolves literal IDREFs and current element references.
    const sources = option.ariaLabelledByElements;
    if (sources?.length && sources.length <= 16) {
      const names = sources.map(source => contents(source, true));
      const referencedName = names.every(name => name !== undefined) ? compact(names.join(' ')) : '';
      if (referencedName) return referencedName;
    }
    const authored = compact(option.getAttribute('aria-label'));
    if (authored) return authored;
    const first = option.firstChild;
    if (first?.nodeType === Node.TEXT_NODE && first === option.lastChild) return compact(option.label || option.text);
    return contents(option) || compact(option.getAttribute('title'));
  };
  const selectResetLabels = (select: HTMLSelectElement): string[] | undefined => {
    if (!select.form || isProtected(select) || select.options.length === 0 || select.options.length > 128) return undefined;
    const options = Array.from(select.options);
    const doc = select.ownerDocument;
    const form = doc.createElement('form');
    const mirror = doc.createElement('select');
    mirror.multiple = select.multiple;
    if (select.size > 0) mirror.size = select.size;
    // Use native reset on plain detached elements. Only option state is
    // needed to identify the corresponding labels in the visible control.
    for (const option of options) {
      const copy = doc.createElement('option');
      copy.defaultSelected = option.defaultSelected;
      copy.disabled = option.matches(':disabled');
      mirror.append(copy);
    }
    form.append(mirror);
    form.reset();
    if (options.every((option, index) => option.selected === mirror.options[index]!.selected)) return undefined;
    const restored = options.filter((_, index) => mirror.options[index]!.selected);
    if (restored.some(option => hiddenOption(option) || option.parentElement?.localName === 'optgroup' && hiddenOption(option.parentElement))) {
      return undefined;
    }
    return restored.map(styledSelectPicker(select) ? richOptionName : option => option.label);
  };
  const formDirectionField = (field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) =>
    field.localName === 'textarea' || field.localName === 'input'
      && /^(?:text|search|tel|url|email|password)$/.test(field.type);

  const readableScopedElement = (element: Element): boolean => {
    if (!element.isConnected || !shown(element) || inertOf(element)) return false;
    const modal = focusedModal?.ownerDocument === element.ownerDocument ? focusedModal : null;
    let inModal = modal === null;
    for (let at: Element | null = element; at; at = above(at) ?? at.ownerDocument.defaultView?.frameElement ?? null) {
      if (at === modal) inModal = true;
      if (at.hasAttribute('data-recued-owner-surface') || isProtected(at) || collapsedCell(at)
        || at.localName === 'iframe' && !shown(at)) return false;
    }
    return inModal;
  };
  const captureFormData = (controls: ArrayLike<Element>, inventory?: BridgeFormControls) => {
    // Constructing FormData on the live form dispatches a bubbling event that
    // can run page code and change the entries. Mirror only native live state
    // into a detached document with no page handlers or custom elements.
    const snapshot = document.implementation.createHTMLDocument('');
    const mirror = snapshot.createElement('form');
    const copies = snapshot.createDocumentFragment();
    const limit = 256;
    const hiddenNames = new Set<string>();
    let complete = controls.length <= limit;
    let optionBudget = limit;
    for (let index = 0; index < Math.min(controls.length, limit); index++) {
      const field = controls[index]! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      if (field.matches(':disabled') || field.closest('datalist') || field.matches('button, fieldset, output')) continue;
      if (!field.matches('input, select, textarea')) { complete = false; continue; }
      if (!field.name || field.localName === 'input' && /^(?:button|image|reset|submit)$/.test(field.type)) continue;
      if (field.localName === 'input' && /^(?:checkbox|radio)$/.test(field.type) && !(field as HTMLInputElement).checked) continue;
      if (field.name.length > limits.max_value_chars) { complete = false; continue; }
      if (field.localName === 'input' && field.type === 'hidden') {
        // Never read its value. Compare scalar names because FormData replaces
        // unpaired surrogates, and keep the ordinary full-form read incomplete.
        hiddenNames.add(field.name.replace(/[\uD800-\uDFFF]/gu, '\uFFFD'));
        continue;
      }
      if (!readableScopedElement(field)) { complete = false; continue; }

      let copy: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      if (field.localName === 'select') {
        const select = snapshot.createElement('select');
        // Multiple mode preserves even an empty live selection.
        select.multiple = true;
        const selected = (field as HTMLSelectElement).selectedOptions;
        for (let optionIndex = 0; optionIndex < selected.length; optionIndex++) {
          if (optionBudget <= 0) { complete = false; break; }
          optionBudget--;
          const option = selected.item(optionIndex)!;
          if (option.matches(':disabled')) continue;
          const group = option.closest('optgroup');
          if (hiddenOption(option) || group && hiddenOption(group)
            || option.value.length > limits.max_value_chars) { complete = false; continue; }
          const selectedCopy = snapshot.createElement('option');
          selectedCopy.value = option.value;
          selectedCopy.selected = true;
          select.append(selectedCopy);
        }
        copy = select;
      } else {
        if (field.type === 'file' || field.getAttribute('wrap')?.toLowerCase() === 'hard' && field.localName === 'textarea'
          || field.value.length > limits.max_value_chars) { complete = false; continue; }
        if (field.localName === 'textarea') copy = snapshot.createElement('textarea');
        else {
          const input = snapshot.createElement('input');
          // Radio grouping is already reflected in checkedness on the live form.
          // A color contributes its serialized value verbatim. A new color
          // input could strip alpha or convert that value to a different gamut.
          input.type = field.type === 'radio' ? 'checkbox' : field.type === 'color' ? 'text' : field.type;
          input.checked = (field as HTMLInputElement).checked;
          input.multiple = (field as HTMLInputElement).multiple;
          if (input.type === 'range') {
            input.min = (field as HTMLInputElement).min;
            input.max = (field as HTMLInputElement).max;
            input.step = 'any';
          }
          copy = input;
        }
        copy.value = field.value;
        if (copy.value !== field.value) { complete = false; continue; }
      }

      copy.name = field.name;
      const dirname = field.getAttribute('dirname');
      if (dirname && formDirectionField(field)) {
        if (dirname.length > limits.max_value_chars || !CSS.supports('selector(:dir(rtl))')) complete = false;
        else {
          copy.setAttribute('dirname', dirname);
          copy.dir = field.matches(':dir(rtl)') ? 'rtl' : 'ltr';
        }
      }
      copies.append(copy);
    }
    mirror.append(copies);
    const entries: BridgeFormData['entries'] = [];
    let chars = 2;
    for (const [name, value] of new FormData(mirror)) {
      if (typeof value !== 'string') { complete = false; continue; }
      const entry = { name, value };
      chars += JSON.stringify(entry).length + 1;
      if (entries.length >= limit || chars > limits.max_chars) { complete = false; break; }
      entries.push(entry);
    }
    const hiddenOnly = hiddenNames.size > 0 && complete && inventory?.complete
      && !inventory.items.some(item => hiddenNames.has(item.name.replace(/[\uD800-\uDFFF]/gu, '\uFFFD')))
      && !entries.some(entry => hiddenNames.has(entry.name));
    return { form_data: { entries, complete: complete && !hiddenNames.size },
      ...(hiddenOnly ? { only_hidden_inputs_omitted: true as const } : {}) };
  };

  const inventoryFormControls = (controls: HTMLFormControlsCollection): BridgeFormControls => {
    const items: BridgeFormControls['items'] = [];
    const scanLimit = Math.min(256, controls.length);
    const fieldLimit = Math.min(160, limits.max_value_chars);
    const charLimit = Math.min(4_000, limits.max_chars);
    let complete = controls.length <= scanLimit;
    let chars = 2;
    for (let index = 0; index < scanLimit; index++) {
      const field = controls[index] as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      if (!field.matches('input, select, textarea') || !field.name
        || field.localName === 'input' && /^(?:hidden|button|image|reset|submit)$/.test(field.type)
        || field.closest('datalist') || !shown(field)) continue;
      if (!readableScopedElement(field) || field.name.length > fieldLimit) { complete = false; continue; }
      const selector = field.id && field.getRootNode() === document ? '#' + CSS.escape(field.id) : '';
      const matches = selector && selector.length <= fieldLimit + 1 ? document.querySelectorAll(selector) : undefined;
      const item = { name: field.name, type: field.type, disabled: field.matches(':disabled'),
        ...(matches?.length === 1 && matches[0] === field ? { selector } : {}) };
      chars += JSON.stringify(item).length + 1;
      if (items.length >= 64 || chars > charLimit) { complete = false; break; }
      items.push(item);
    }
    return { items, complete };
  };

  if (scope.data_format === 'form_data') {
    if (selectorMatches && selectorMatches.length !== 1) return { form_scope: 'ambiguous' };
    const owner = root.namespaceURI === 'http://www.w3.org/1999/xhtml'
      ? root.localName === 'form' ? root as HTMLFormElement
        : root.matches('button, fieldset, input, object, output, select, textarea') ? (root as HTMLInputElement).form : null
      : null;
    if (!owner || !readableScopedElement(root) || !readableScopedElement(owner)) return { form_scope: 'unavailable' };
    // Native named properties can shadow form.elements (name="elements").
    const controls = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements')!.get!.call(owner) as HTMLFormControlsCollection;
    const name = root === owner ? null : root.getAttribute('name');
    // FormData keys use scalar strings, which replace any unpaired surrogates.
    const controlName = name && name.length <= limits.max_value_chars ? name.replace(/[\uD800-\uDFFF]/gu, '\uFFFD') : undefined;
    const inventory = inventoryFormControls(controls);
    return { outputs: { url: location.href, title: document.title, ...captureFormData(controls, inventory),
      form_controls: inventory,
      ...(controlName ? { control_name: controlName } : {}) } };
  }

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
  const firstSummary = (details: Element) => Array.from(details.children)
    .find(child => child.localName === 'summary' && child.namespaceURI === 'http://www.w3.org/1999/xhtml');
  const summaryPanel = (element: Element): HTMLDetailsElement | undefined => {
    const parent = element.parentElement;
    return element.localName === 'summary' && parent?.localName === 'details' && parent.namespaceURI === 'http://www.w3.org/1999/xhtml'
      && firstSummary(parent) === element ? parent as HTMLDetailsElement : undefined;
  };
  const defaultDisclosure = (element: Element): element is HTMLDetailsElement => element.localName === 'details'
    && element.namespaceURI === 'http://www.w3.org/1999/xhtml' && firstSummary(element) === undefined;
  const imageOf = (element: Element): HTMLImageElement | undefined => element.localName === 'img'
    && element.namespaceURI === 'http://www.w3.org/1999/xhtml' ? element as HTMLImageElement : undefined;
  const nativeDragAllowedByCss = (element: HTMLElement): boolean =>
    styleOf(element).getPropertyValue('-webkit-user-drag') !== 'none';
  const loadedImageSource = (image: HTMLImageElement | undefined): URL | undefined => {
    if (!image?.complete || image.naturalWidth === 0) return;
    const source = resolveHref(image.currentSrc);
    if (source && (source.protocol === 'https:' || source.protocol === 'http:') && !source.username && !source.password) return source;
  };
  const actionable = (element: Element) => {
    const tag = element.localName;
    if (element.getAttribute('draggable')?.toLowerCase() === 'true') return true;
    if (tag === 'a') return element.hasAttribute('href') || isSvgLink(element);
    if (tag === 'area') return element.hasAttribute('href') && mappedArea(element);
    if (['button', 'input', 'select', 'textarea'].includes(tag) || summaryPanel(element)) return true;
    if (defaultDisclosure(element)) return true;
    if ((tag === 'audio' || tag === 'video') && element.hasAttribute('controls')) return true;
    // An editor's own paragraphs are part of it; only the editor takes a ref.
    if ((element as HTMLElement).isContentEditable) return !element.parentElement?.isContentEditable;
    if (ACTIONABLE_ROLES.has((element.getAttribute('role') ?? '').trim().split(/\s+/)[0]!)) return true;
    const tabindex = element.getAttribute('tabindex');
    return tabindex !== null && tabindex.trim() !== '' && Number(tabindex) >= 0;
  };
  let hasFrameDragSource: boolean | undefined;
  const frameDragSource = () => hasFrameDragSource ??= (() => {
    const documents = [document];
    for (const owner of documents) {
      for (const frame of owner.querySelectorAll<HTMLIFrameElement>('iframe, frame')) {
        if (documents.length >= 64) break;
        if (!shown(frame) || inertOf(frame)) continue;
        const inner = frame.contentDocument;
        if (inner?.documentElement && inner.defaultView?.frameElement === frame
          && inner.defaultView.origin === window.origin && !inner.documentElement.hasAttribute('data-recued-owner-surface')) {
          documents.push(inner);
        }
      }
    }
    return documents.length > 1 && documents.some(owner =>
      [...owner.querySelectorAll('[draggable="true" i]')].some(element => shown(element) && !inertOf(element)));
  })();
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
  const pointerTextTarget = (element: Element, computed?: CSSStyleDeclaration): boolean => {
    if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !['div', 'span', 'li'].includes(element.localName)
      || element.childElementCount !== 0 || !element.firstChild) return false;
    const style = computed ?? styleOf(element);
    if (style.cursor !== 'pointer' || style.pointerEvents === 'none' || style.display === 'contents'
      || !shown(element) || isProtected(element)) return false;
    const label = said(element.textContent);
    if (!label || label.length > 120) return false;
    if (element.getAttribute('aria-disabled')?.toLowerCase() === 'true') return false;
    for (let parent = above(element); parent; parent = above(parent)) {
      if (actionable(parent) || parent.localName === 'label'
        || parent.getAttribute('aria-disabled')?.toLowerCase() === 'true') return false;
      if (parent === element.ownerDocument.body && styleOf(parent).cursor === 'pointer') return false;
    }
    return true;
  };
  const NON_LABEL_CONTENT = new Set([...SKIPPED, 'input', 'textarea', 'select', 'option', 'iframe', 'frame']);
  const documentSelectionOf = (region: Element): { text: string; block: Element | null; source: Element | null } | undefined => {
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
    const candidate = owner?.closest('p, li, dt, dd, pre, blockquote, figcaption, h1, h2, h3, h4, h5, h6') ?? null;
    const block = candidate && region.contains(candidate) && readable(candidate)
      && !candidate.closest('[contenteditable]:not([contenteditable="false"])') ? candidate : null;
    const editor = active as HTMLElement | null;
    const selectionInEditor = editor?.isContentEditable && region.contains(editor) && editor.contains(common)
      && readable(editor) && !editor.closest('[aria-readonly="true"], [aria-disabled="true"]')
      && styleOf(editor).userSelect !== 'none'
      && !range.cloneContents().querySelector(
        'img,svg,video,audio,canvas,iframe,input,textarea,select,button,[contenteditable="false"],[aria-readonly="true"],[aria-hidden="true"],[inert]',
      );
    return { text: value, block, source: selectionInEditor ? editor : block };
  };
  const documentSelection = documentSelectionOf(root);
  const reflectedRelations = {
    'aria-labelledby': 'ariaLabelledByElements',
    'aria-describedby': 'ariaDescribedByElements',
    'aria-errormessage': 'ariaErrorMessageElements',
    'aria-details': 'ariaDetailsElements',
    'aria-controls': 'ariaControlsElements',
    'aria-flowto': 'ariaFlowToElements',
  } as const;
  const labelReferencesOf = (element: Element, relation: keyof typeof reflectedRelations) => {
    const references = element.getAttribute(relation);
    if (references === null || references.length > 2_000) return;
    // Setting the reflected elements clears the markup value. The getter
    // preserves their order and applies the allowed tree scopes.
    const reflected = references === '' ? element[reflectedRelations[relation]] : null;
    if (!references && !reflected?.length) return;
    const root = element.getRootNode() as Document | ShadowRoot;
    const ids = references ? [...new Set(said(references).split(' '))] : [];
    return {
      sources: reflected?.slice(0, 16) ?? ids.slice(0, 16).map(id => root.getElementById?.(id)),
      partial: (reflected?.length ?? ids.length) > 16,
    };
  };
  const svgTitleOf = (element: Element): Element | null => {
    const title = element.querySelector(':scope > title');
    return title?.namespaceURI === SVG_NAMESPACE ? title : null;
  };
  const textFromLabelSources = (sources: readonly (Element | null)[], allowHiddenSources: boolean,
    partial: boolean, followingReference = false, excludedSubtree?: Element): string => {
    const max = 200;
    let name = '', count = 0, incomplete = partial;
    const append = (text: string) => {
      const room = max + 1 - name.length;
      if (room > 0) name += text.slice(0, room * 4).replace(/\s+/g, ' ').slice(0, room);
    };
    const readName = (node: Node, includeHidden: boolean, inReference: boolean): void => {
      if (count++ >= 256 || name.length > max) return;
      if (node.nodeType === Node.TEXT_NODE) { append(node.nodeValue ?? ''); return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const part = node as HTMLElement;
      if (part === excludedSubtree || NON_LABEL_CONTENT.has(part.localName) || part.isContentEditable || isProtected(part)
        || part.hasAttribute('data-recued-owner-surface') || !includeHidden && !shown(part)) return;
      const referenced = inReference ? undefined : labelReferencesOf(part, 'aria-labelledby');
      if (referenced) {
        const before = name;
        // A referenced node can supply its own text alternative. Do not
        // follow another reference from that traversal, including a cycle.
        readSources(referenced.sources, true, true);
        incomplete ||= referenced.partial;
        if (name.slice(before.length).trim()) return;
        name = before;
      }
      let given = said(part.getAttribute('aria-label') ?? (part.localName === 'img' ? part.getAttribute('alt') : null));
      if (!given && part.localName === 'svg' && part.namespaceURI === SVG_NAMESPACE
        && !['none', 'presentation'].includes(roleOf(part) ?? '')) {
        given = said(svgTitleOf(part)?.textContent);
      }
      if (given) { append(given); return; }
      const block = !['inline', 'contents'].includes((part.ownerDocument.defaultView ?? window).getComputedStyle(part).display);
      if (block) append(' ');
      append(generatedText(part, '::before', true));
      const children = part.localName === 'slot' ? (part as HTMLSlotElement).assignedNodes({ flatten: true }) : [];
      for (const child of children.length ? children : (shadowOf(part) ?? part).childNodes) {
        if (count >= 256 || name.length > max) break;
        readName(child, includeHidden, inReference);
      }
      append(generatedText(part, '::after', true));
      if (block) append(' ');
    };
    const readSources = (elements: readonly (Element | null)[], allowHidden: boolean, inReference: boolean) => {
      const start = name.length;
      for (const source of elements) {
        if (count >= 256 || name.length > max) break;
        if (!source) continue;
        if (name.length > start) append(' ');
        readName(source, allowHidden && !shown(source), inReference);
      }
    };
    readSources(sources, allowHiddenSources, followingReference);
    const normalized = said(name);
    return normalized && (normalized.length > max || count >= 256 || incomplete)
      ? normalized.slice(0, max).trimEnd() + '…' : normalized;
  };
  // Resolve relationships in the browser before taking bounded text.
  const referencedText = (element: Element, relation: keyof typeof reflectedRelations): string => {
    const references = labelReferencesOf(element, relation);
    return references
      ? textFromLabelSources(references.sources, relation !== 'aria-errormessage', references.partial, true) : '';
  };
  const accessibleDescriptionOf = (element: Element) =>
    referencedText(element, 'aria-describedby') || said(element.getAttribute('aria-description')).slice(0, 200);
  const nativeLabelOf = (element: Element): string | undefined => {
    const labels = (element as HTMLInputElement).labels;
    if (labels == null) return undefined;
    const count = Math.min(labels.length, 16);
    return count === 0 ? '' : textFromLabelSources(
      Array.from({ length: count }, (_, index) => labels.item(index)), false, labels.length > count,
    );
  };
  const delegatedLabelOf = (element: Element, referencedName: string): string => {
    const field = element as HTMLInputElement | HTMLTextAreaElement;
    if (element.localName !== 'textarea' && !(element.localName === 'input'
      && /^(?:text|search|tel|url|email|number|password)$/.test(field.type))) return '';
    if (field.labels?.length !== 0 || referencedName || said(field.getAttribute('aria-label'))) return '';
    const shadow = field.getRootNode() as ShadowRoot;
    const host = shadow.host;
    if (!shadow.delegatesFocus || !host?.localName.includes('-') || !shown(field) || inertOf(field)
      || field.matches(':disabled, [readonly], [aria-disabled="true"], [aria-readonly="true"]')
      || host.matches(':disabled, [readonly], [aria-disabled="true"], [aria-readonly="true"]')
      || shadow.activeElement && shadow.activeElement !== field) return '';

    // The browser resolves the association in the host's own tree, including implicit labels.
    const tree = host.getRootNode() as Document | ShadowRoot;
    const labels = host.id
      ? [...tree.querySelectorAll<HTMLLabelElement>(`label[for="${CSS.escape(host.id)}"]`)] : [];
    for (let label = host.closest<HTMLLabelElement>('label:not([for])'); label;
      label = label.parentElement?.closest<HTMLLabelElement>('label:not([for])') ?? null) {
      labels.push(label);
    }
    const sources = labels.filter(label => label.control === host && !inertOf(label));
    if (!sources.length) return '';

    // Only carry the host caption to a single provable editing destination.
    // Other focus stops, nested shadow roots and assigned content can redirect focus.
    const descendants = shadow.querySelectorAll('*');
    if (descendants.length > 256) return '';
    for (const other of descendants) {
      if (other === field) continue;
      if (other.localName === 'slot' && (other as HTMLSlotElement).assignedElements({ flatten: true }).length
        || shadowOf(other)) return '';
      if (!other.checkVisibility({ checkVisibilityCSS: true }) || inertOf(other)
        || other.matches(':disabled, input[type="hidden"]')) continue;
      if ((other as HTMLElement).tabIndex >= 0 || actionable(other)
        || other.matches('[tabindex], [autofocus], iframe, frame, embed, object, dialog')) return '';
      const horizontal = other.scrollWidth > other.clientWidth, vertical = other.scrollHeight > other.clientHeight;
      if (horizontal || vertical) {
        const style = styleOf(other);
        const userScroll = /^(?:auto|scroll|overlay)$/;
        if (horizontal && userScroll.test(style.overflowX) || vertical && userScroll.test(style.overflowY)) return '';
      }
    }
    sources.sort((a, b) => a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1);
    return textFromLabelSources(sources.slice(0, 16), false, sources.length > 16, false, host);
  };
  const labelledByName = (element: Element): string => referencedText(element, 'aria-labelledby');
  const outputSourcesOf = (output: HTMLOutputElement): string | undefined => {
    const ids = output.htmlFor;
    if (!ids?.length || ids.length > 16 || ids.value.length > limits.max_value_chars) return undefined;
    const tree = output.getRootNode() as Document | ShadowRoot;
    const labels: string[] = [];
    for (const id of ids) {
      const source = tree.getElementById?.(id);
      if (!source || source === output || !shown(source) || inertOf(source)) return undefined;
      for (let at: Element | null = source; at; at = above(at)) {
        if (isProtected(at) || at.hasAttribute('data-recued-owner-surface')) return undefined;
      }
      const caption = labelledByName(source) || said(source.getAttribute('aria-label'))
        || nativeLabelOf(source) || delegatedLabelOf(source, '') || said(source.getAttribute('placeholder'))
        || said(source.getAttribute('title'));
      labels.push(caption && caption.length <= 120 ? caption : '#' + id);
    }
    const names = labels.map((label, index) => labels.indexOf(label) === labels.lastIndexOf(label)
      ? label : `${label} (#${ids.item(index)})`);
    if (names.some(name => name.length > 160)) return undefined;
    const encoded = JSON.stringify(names);
    return encoded.length <= limits.max_value_chars ? encoded : undefined;
  };
  const roleOf = (element: Element) => element.getAttribute('role')?.trim().split(/\s+/, 1)[0];
  const isControlledRegion = (source: Element, target: Element | null): target is Element => {
    if (!target || target === source || !target.isConnected || target.ownerDocument !== source.ownerDocument) return false;
    const role = roleOf(target);
    return ['region', 'tabpanel', 'group', 'dialog'].includes(role ?? '')
      || role === undefined && ['section', 'details', 'article', 'aside', 'fieldset', 'div'].includes(target.localName);
  };
  const declaredRegionOf = (source: Element, relation = labelReferencesOf(source, 'aria-controls')): Element | undefined => {
    if (relation?.partial || relation?.sources.length !== 1
      || /^(?:combobox|textbox|searchbox|scrollbar)$/.test(roleOf(source) ?? '')) return;
    const target = relation.sources[0]!;
    if (!isControlledRegion(source, target) || target.contains(source)) return;
    const id = source.getAttribute('aria-controls')?.trim();
    if (id && (source.getRootNode() as Document | ShadowRoot).querySelectorAll('#' + CSS.escape(id)).length !== 1) return;
    return target;
  };
  const safeRelationTarget = (source: Element, target: Element | null): target is Element => {
    if (!target || target === source || !target.isConnected
      || target.ownerDocument !== source.ownerDocument || SKIPPED.has(target.localName)) return false;
    for (let at: Element | null = target; at; at = above(at)) {
      if (at.hasAttribute('data-recued-owner-surface') || isProtected(at)) return false;
    }
    return true;
  };
  if (scope.controlled_by !== undefined) {
    const source = refs.byRef.get(scope.controlled_by);
    if (scope.ref === undefined || !source?.isConnected || declaredRegionOf(source) !== root
      || !safeRelationTarget(source, root)) return { stale: true };
    if (source.getAttribute('aria-expanded')?.trim().toLowerCase() === 'false'
      || root.getAttribute('aria-busy')?.trim().toLowerCase() === 'true'
      || !shown(root) || inertOf(root)
      || !((root as HTMLElement).innerText ?? root.textContent ?? '').trim()
        && ![...root.querySelectorAll('img, svg, video, audio, canvas, input, select, textarea, button, a[href]')].some(shown)) {
      return { waiting: { url: location.href, title: document.title.slice(0, 200) } };
    }
  }
  const treeOwnership = new WeakMap<Element, boolean>();
  const domTreeLevel = (item: Element): number | undefined => {
    let level = 1;
    for (let ancestor = above(item); ancestor && level <= 100; ancestor = above(ancestor)) {
      if (ancestor.hasAttribute('aria-owns')) return;
      const role = roleOf(ancestor);
      if (role === 'treeitem') level += 1;
      else if (role === 'tree') {
        let ownsItems = treeOwnership.get(ancestor);
        if (ownsItems === undefined) {
          ownsItems = ancestor.querySelector('[aria-owns]') !== null;
          treeOwnership.set(ancestor, ownsItems);
        }
        return ownsItems ? undefined : level;
      } else if (role && role !== 'group' && role !== 'presentation' && role !== 'none') {
        return;
      }
    }
  };
  const isList = (element: Element, role: string | undefined) => role === 'list'
    || !role && (element.localName === 'ol' || element.localName === 'ul');
  const isListItem = (element: Element, role: string | undefined) =>
    role === 'listitem' || !role && element.localName === 'li';
  const descriptionMembers = new WeakMap<Element, string>();
  const scannedDescriptions = new WeakSet<Element>();
  let nextDescription = 0, descriptionNodes = 0;
  const descriptionMemberOf = (element: Element): string | undefined => {
    const parent = element.parentElement;
    const list = parent?.localName === 'div' ? parent.parentElement : parent;
    if (list?.localName !== 'dl') return undefined;
    if (scannedDescriptions.has(list)) return descriptionMembers.get(element);
    scannedDescriptions.add(list);
    // Group the native children before visibility filtering removes a name
    // or wrapper that separates two groups.
    let names: Element[] = [], values: Element[] = [], seenValue = false;
    const finish = () => {
      if (names.length && values.length) {
        const group = `description-${++nextDescription}`;
        for (const name of names) descriptionMembers.set(name, `${group}:${values.length}`);
        for (const [index, value] of values.entries()) descriptionMembers.set(value, `${group}:${index + 1}`);
      }
      names = [];
      values = [];
      seenValue = false;
    };
    for (const child of list.children) {
      for (const node of child.localName === 'div' ? child.children : [child]) {
        if (++descriptionNodes > 8_000) return descriptionMembers.get(element);
        if (node.localName === 'dt') {
          if (seenValue) finish();
          names.push(node);
        } else if (node.localName === 'dd') {
          seenValue = true;
          if (shown(node)) values.push(node);
        }
      }
    }
    finish();
    return descriptionMembers.get(element);
  };
  const listOwners = new WeakMap<Element, string>();
  const ownedItems = new WeakMap<Element, string>();
  const scannedListTrees = new WeakSet<Document | ShadowRoot>();
  let listOwnerCount = 0, ownershipChars = 0;
  const captureListOwners = (tree: Document | ShadowRoot) => {
    if (scannedListTrees.has(tree)) return;
    scannedListTrees.add(tree);
    const claims = new Map<string, Element | null>();
    const declarations = new Map<Element, Set<string>>();
    for (const owner of tree.querySelectorAll('[aria-owns]')) {
      const raw = owner.getAttribute('aria-owns')!;
      ownershipChars += raw.length + 1;
      if (ownershipChars > limits.max_chars) break;
      const ids = new Set(raw.split(/[\t\n\f\r ]+/).filter(Boolean));
      if (isList(owner, roleOf(owner)) && ids.size && shown(owner)) declarations.set(owner, ids);
      for (const id of ids) claims.set(id, claims.has(id) ? null : owner);
    }
    for (const [owner, ids] of declarations) {
      const key = `list-${++listOwnerCount}`;
      let position = 0, partial = ownershipChars > limits.max_chars;
      if (!partial) for (const id of ids) {
        const targets = tree.querySelectorAll('#' + CSS.escape(id));
        const item = targets[0];
        if (claims.get(id) !== owner || targets.length !== 1 || !item
          || item.id !== id || !isListItem(item, roleOf(item)) || item.contains(owner)) {
          partial = true;
          continue;
        }
        if (shown(item)) ownedItems.set(item, `${key}:${++position}`);
      }
      listOwners.set(owner, `${key}:${position}${partial ? ':partial' : ''}`);
    }
  };
  const ICON_CONTROL = 'button, a:any-link, summary, [role="button"], [role="link"]';
  const svgLabelOf = (element: Element): string => {
    if (!element.matches(ICON_CONTROL)
      || ['aria-label', 'aria-labelledby', 'title'].some(name => said(element.getAttribute(name)))) return '';
    if (element.localName === 'a' && element.namespaceURI === SVG_NAMESPACE) {
      return said(svgTitleOf(element)?.textContent);
    }
    const icons = element.querySelectorAll('svg');
    if (!icons.length || said((element as HTMLElement).innerText)) return '';
    const labels: string[] = [];
    for (const icon of icons) {
      if (icon.namespaceURI !== SVG_NAMESPACE || icon.closest(ICON_CONTROL) !== element || ariaExcluded(icon)
        || !icon.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) continue;
      const role = said(icon.getAttribute('role')).split(' ')[0];
      if (role === 'none' || role === 'presentation') continue;
      const title = svgTitleOf(icon);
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
  const observedInvokerTarget = (source: Element, target: Element | null | undefined): target is Element => {
    if (!target?.isConnected || target.ownerDocument !== source.ownerDocument) return false;
    for (let at: Element | null = target; at; at = above(at)) {
      if (at.hasAttribute('data-recued-owner-surface') || isProtected(at)) return false;
    }
    return true;
  };
  const invokerTargetId = (source: Element, target: Element): string => {
    const root = target.getRootNode() as Document | ShadowRoot;
    // A reflected element can be bound directly and have no unique selector.
    return root === source.getRootNode() && /^[A-Za-z][\w-]{0,119}$/.test(target.id)
      && root.getElementById?.(target.id) === target && root.querySelectorAll('#' + target.id).length === 1 ? target.id : '';
  };
  const invokerOf = (element: Element) => {
    const tag = element.localName;
    if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' || tag !== 'button' && tag !== 'input') return;
    const invoker = element as (HTMLButtonElement | HTMLInputElement) & { command?: string; commandForElement?: Element | null };
    if (tag === 'input' && invoker.type !== 'button') return;
    // Chrome requires an explicit button type for an invoker with a form owner.
    if (invoker.form && invoker.getAttribute('type')?.toLowerCase() !== 'button') return;
    const commandTarget = tag === 'button' ? invoker.commandForElement : null;
    const target = commandTarget ?? invoker.popoverTargetElement;
    if (!observedInvokerTarget(element, target)) return;
    const kind = commandTarget ? 'command' : 'popover';
    const action = commandTarget ? invoker.command : invoker.popoverTargetAction;
    if (!action || (commandTarget ? !/^[A-Za-z-][\w-]{0,119}$/.test(action)
      : (target as HTMLElement).popover == null || !/^(show|hide|toggle)$/.test(action))) return;
    return { target, kind, action };
  };
  const invokerAttributes = (element: Element): string => {
    const relation = invokerOf(element);
    if (!relation) return '';
    const { target, kind, action } = relation;
    const id = invokerTargetId(element, target);
    const targetKind = target.localName === 'dialog' ? 'dialog' : (target as HTMLElement).popover != null ? 'popover' : 'element';
    const references = labelReferencesOf(target, 'aria-labelledby');
    const referenced = references ? textFromLabelSources(references.sources, false, references.partial, true) : '';
    const label = referenced || said(target.getAttribute('aria-label'));
    return attribute(kind === 'command' ? 'command' : 'data-recued-popover-action', action)
      + (id ? attribute(kind === 'command' ? 'data-recued-command-target' : 'data-recued-popover-target', id)
        : attribute('data-recued-invoker-target-kind', targetKind))
      + (label && label.length <= 120 ? attribute('data-recued-invoker-target-label', label) : '');
  };
  const interestAttributes = (element: Element): string => {
    if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' || element.matches(':disabled')) return '';
    const target = (element as HTMLElement & { interestForElement?: Element | null }).interestForElement;
    if (!observedInvokerTarget(element, target)) return '';
    const mode = (target as HTMLElement).popover;
    if (mode !== 'auto' && mode !== 'hint' && mode !== 'manual') return '';
    const id = invokerTargetId(element, target);
    return attribute('data-recued-hover-popover', mode) + (id ? attribute('data-recued-hover-popover-target', id) : '');
  };
  const printOf = (element: Element, iconLabel = svgLabelOf(element), referencedName = labelledByName(element),
    cssLabel = cssImageLabelOf(element), delegatedLabel = delegatedLabelOf(element, referencedName)): Print => {
    const form = (element as HTMLInputElement).form ?? element.closest('form');
    const row = element.parentElement?.closest(ROW) ?? null;
    // A field's text is what it holds, which typing changes.
    const fallback = defaultDisclosure(element);
    const caption = buttonCaption(element) ?? '';
    const text = fallback || element.matches('input, textarea, select') ? '' : said(element.textContent).slice(0, 200);
    const image = imageOf(element);
    const label = fallback ? 'Details' : referencedName || said(element.getAttribute('aria-label')) || delegatedLabel
      || cssLabel || iconLabel || caption || said(image?.alt);
    const title = said(element.getAttribute('title'));
    const placeholder = said(element.getAttribute('placeholder'));
    const rowText = row === null ? '' : said(row.textContent).slice(0, 300);
    const invoker = invokerOf(element);
    return {
      tag: element.localName, type: said(element.getAttribute('type')).toLowerCase(), name: element.getAttribute('name') ?? '',
      ...(element.localName === 'option' && element.closest('select') ? {
        choice: JSON.stringify([contextOf(element.closest('select')!), (element as HTMLOptionElement).label,
          (element as HTMLOptionElement).value]),
      } : {}),
      ...(fallback ? { defaultDisclosure: 'true' } : {}),
      ...(invoker ? { invoker: JSON.stringify([invoker.kind, invoker.action, contextOf(invoker.target)]) } : {}),
      ...(delegatedLabel ? { delegatedLabel: delegatedLabel.toLowerCase() } : {}),
      accesskey: element.getAttribute('accesskey') ?? '',
      role: said(element.getAttribute('role')).toLowerCase(), label: label.toLowerCase(), labelledBy: referencedName.toLowerCase(),
      placeholder: placeholder.toLowerCase(),
      title: title.toLowerCase(), text: text.toLowerCase(),
      value: element.matches('input[type="submit" i], input[type="button" i], input[type="reset" i]')
        ? said((element as HTMLInputElement).value || caption).toLowerCase() : '',
      href: linkHref(element) ?? '',
      ...(image ? { imageSrc: image.currentSrc, imageDraggable: String(image.draggable && nativeDragAllowedByCss(image)) } : {}),
      form: form === null ? '' : `${form.id}|${form.getAttribute('action') ?? ''}|${said(form.getAttribute('method')).toLowerCase()}`,
      row: rowText.toLowerCase(),
      links: row === null ? '' : [...row.querySelectorAll('a:any-link')].filter((link) => link !== element)
        .map((link) => linkHref(link) ?? '').sort().join(' ').slice(0, 300),
      shows: (label || text || title || placeholder || element.localName).slice(0, 60),
      in: rowText.slice(0, 80),
    };
  };
  refs.seen ??= new WeakMap();
  refs.print = printOf;
  refs.svgLabel = svgLabelOf;
  refs.labelledByName = labelledByName;
  refs.cssImageLabel = cssImageLabelOf;
  const tableRefOf = (element: Element): string | undefined => {
    const tables = world.recuedTableRefs ??= { byRef: new Map(), byElement: new WeakMap() };
    const existing = tables.byElement.get(element);
    if (existing !== undefined) return existing;
    const frames: { owner: HTMLIFrameElement | HTMLFrameElement | HTMLObjectElement;
      child: Document; parent: Document; address: string }[] = [];
    for (let child = element.ownerDocument; child !== document;) {
      const view = child.defaultView;
      const owner = view?.frameElement as (typeof frames)[number]['owner'] | null | undefined;
      if (!owner?.isConnected || !['iframe', 'frame', 'object'].includes(owner.localName)
        || owner.contentDocument !== child || view?.origin !== window.origin || frames.length === 32) return undefined;
      const parent = owner.ownerDocument;
      frames.push({ owner, child, parent, address: child.URL });
      child = parent;
    }
    const root = element.getRootNode();
    const owner = element.ownerDocument;
    const address = location.href;
    // These share the document's sequence with control refs and resolve only in
    // the table reader. A replacement cannot inherit a reference by matching an ID.
    const ref = `e${refs.next++}`;
    tables.byElement.set(element, ref);
    tables.byRef.set(ref, { element, frames: frames.map(frame => frame.owner), current: () =>
      location.href === address && element.isConnected && element.ownerDocument === owner && element.getRootNode() === root
      && frames.every(frame => frame.owner.isConnected && frame.owner.ownerDocument === frame.parent
        && frame.owner.contentDocument === frame.child && frame.child.URL === frame.address
        && !frame.child.documentElement?.hasAttribute('data-recued-owner-surface')),
    });
    return ref;
  };
  // Separate node identities keep non-actionable owners out of the public eN
  // sequence, while detecting a replaced owner even with identical attributes.
  const contextOf = (element: Element): number => {
    refs.fieldContexts ??= new WeakMap();
    const old = refs.fieldContexts.get(element);
    if (old !== undefined) return old;
    const next = refs.nextFieldContext = (refs.nextFieldContext ?? 0) + 1;
    refs.fieldContexts.set(element, next);
    return next;
  };
  const popupKey = (element: Element) => `popup-${contextOf(element)}`;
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
  const loadedVideoChapters = (video: HTMLVideoElement): string | undefined => {
    const Cue = (video.ownerDocument.defaultView as (Window & typeof globalThis) | null)?.VTTCue;
    if (!Cue) return undefined;
    const chapters: { label: string; cues: { title: string; start: number }[] }[] = [];
    let count = 0;
    for (const track of video.textTracks) {
      if (track.kind !== 'chapters' || !track.cues?.length) continue;
      count += track.cues.length;
      if (count > 16 || chapters.length >= 8) return undefined;
      const cues = Array.from(track.cues).flatMap(cue => {
        if (!(cue instanceof Cue) || !Number.isFinite(cue.startTime) || cue.startTime < 0) return [];
        const title = said(cue.getCueAsHTML().textContent);
        return title ? [{ title, start: cue.startTime }] : [];
      });
      if (cues.length) chapters.push({ label: said(track.label), cues });
    }
    const encoded = JSON.stringify(chapters);
    return chapters.length && encoded.length <= limits.max_value_chars ? encoded : undefined;
  };
  const tableGraphicName = (image: Element): string => {
    const { width, height } = image.getBoundingClientRect();
    if (width <= 0 || height <= 0) return '';
    for (let container = above(image); container; container = above(container)) {
      if (container.matches(ICON_CONTROL)) return '';
      if (container.matches(`th,td,${gridCellRoles}`)) {
        return labelledByName(image) || said(image.getAttribute('aria-label'))
          || said(image.querySelector(':scope > title')?.textContent);
      }
    }
    return '';
  };
  const fragmentHeadingName = (element: Element): string | undefined => {
    if (element.getRootNode() !== document) return undefined;
    let before = element.previousSibling;
    while (before?.nodeType === Node.COMMENT_NODE || before?.nodeType === Node.TEXT_NODE && !before.textContent?.trim()) {
      before = before.previousSibling;
    }
    if (!(before instanceof HTMLAnchorElement) || before.hasAttribute('href')
      || before.childElementCount || before.textContent?.trim() || !shown(before) || inertOf(before)) return undefined;
    const name = before.getAttribute('name');
    if (name && name.trimEnd() === name && name.length <= limits.max_value_chars
      && !document.getElementById(name) && firstNamedAnchor(name) === before) {
      return name;
    }
    return undefined;
  };
  const formOwnerTags = ['button', 'fieldset', 'input', 'output', 'select', 'textarea'];
  const assignedControlsSelector = formOwnerTags.map(tag => tag + '[form]').join(',');
  const formAssignments = new WeakMap<HTMLFormElement, boolean>();
  const disclosureGroups = new WeakMap<Node, Map<string, string>>();
  const hiddenBlockers = new WeakMap<HTMLFormElement, number>();
  const hiddenBlockerCount = (owner: HTMLFormElement): number => {
    const previous = hiddenBlockers.get(owner);
    if (previous !== undefined) return previous;
    const controls = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements')!.get!.call(owner) as HTMLFormControlsCollection;
    let count = 0;
    if (controls.length <= 256) for (const control of Array.from(controls)) {
      if (!['input', 'select', 'textarea'].includes(control.localName)
        || control.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
      const field = control as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      if (field.willValidate && !field.validity.valid && !field.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) count++;
    }
    hiddenBlockers.set(owner, count);
    return count;
  };
  let nextDisclosureGroup = 0;
  const formHasExplicitControls = (form: HTMLFormElement): boolean => {
    const cached = formAssignments.get(form);
    if (cached !== undefined) return cached;
    const present = Element.prototype.querySelector.call(form, assignedControlsSelector) !== null;
    formAssignments.set(form, present);
    return present;
  };
  const resizeAxis = (style: CSSStyleDeclaration): string => {
    const vertical = /^(?:vertical|sideways)-/.test(style.writingMode);
    return style.resize === 'block' ? (vertical ? 'horizontal' : 'vertical')
      : style.resize === 'inline' ? (vertical ? 'vertical' : 'horizontal') : style.resize;
  };
  const multicolumnLayout = (style: CSSStyleDeclaration): boolean =>
    (style.columnCount !== 'auto' || style.columnWidth !== 'auto') && /^(?:block|inline-block|flow-root|list-item)$/.test(style.display);
  const inMulticolumnFlow = (element: Element): boolean => {
    for (let parent = above(element); parent; parent = above(parent)) {
      const style = styleOf(parent);
      if (multicolumnLayout(style)) return true;
      if (/(?:flex|grid|table)/.test(style.display) || /^(?:absolute|fixed)$/.test(style.position)) return false;
    }
    return false;
  };
  const passiveGridViewport = (element: Element, role: string | undefined, canAct: boolean,
    editable: boolean, style?: CSSStyleDeclaration): string => {
    if (canAct || editable || (role !== 'grid' && role !== 'treegrid') || ariaExcluded(element)
      || inertOf(element) || !element.clientWidth || !element.clientHeight) return '';
    const label = labelledByName(element);
    if (!label && !said(element.getAttribute('aria-label'))) return '';
    const across = element.scrollWidth - element.clientWidth;
    const down = element.scrollHeight - element.clientHeight;
    if (across <= 0 || down <= 0) return '';
    const layout = style ?? styleOf(element);
    const userOverflow = /^(?:auto|scroll|overlay)$/;
    if (!userOverflow.test(layout.overflowX) || !userOverflow.test(layout.overflowY)) return '';
    const sign = layout.direction === 'rtl' ? -1 : 1;
    const x = element.scrollLeft + (sign < 0 ? across : 0);
    const y = element.scrollTop;
    const start = (offset: number) => offset <= 0.5;
    const end = (offset: number, extent: number) => extent - offset <= 0.5;
    return ' data-recued-scroll-area="both"'
      + attribute('data-recued-scroll-horizontal-position', start(x) ? 'left' : end(x, across) ? 'right' : 'middle')
      + attribute('data-recued-scroll-vertical-position', start(y) ? 'top' : end(y, down) ? 'bottom' : 'middle')
      + (label ? attribute('data-recued-labelledby-name', label) : '');
  };
  const rangeDescription = (field: HTMLInputElement, track: CSSStyleDeclaration): string => {
    let text = '';
    const vertical = /^(?:vertical|sideways)-/.test(track.writingMode);
    if (vertical) text += attribute('data-recued-range-axis', 'vertical');
    if (!transformedLayout(field)) {
      const rtl = track.direction === 'rtl';
      const upward = rtl !== (track.writingMode === 'sideways-lr');
      const increasing = vertical ? (upward ? 'up' : 'down') : (rtl ? 'left' : 'right');
      text += attribute('data-recued-range-increases', increasing);
    }
    // Parse constraints through Chrome's numeric input grammar.
    const number = field.ownerDocument.createElement('input');
    number.type = 'number';
    const readNumber = (raw: string, fallback: number) => {
      number.value = raw;
      return Number.isFinite(number.valueAsNumber) ? number.valueAsNumber : fallback;
    };
    const authoredMinimum = readNumber(field.min, NaN);
    const hasMinimum = Number.isFinite(authoredMinimum);
    const min = hasMinimum ? authoredMinimum : 0;
    const max = Math.max(min, readNumber(field.max, 100));
    const step = readNumber(field.step, 1);
    const continuous = field.step.toLowerCase() === 'any';
    text += attribute('min', String(min)) + attribute('max', String(max))
      + attribute('step', continuous ? 'any' : String(step > 0 ? step : 1));
    if (!continuous && !hasMinimum && !isProtected(field)) {
      // The default lower bound is zero, but without a valid min the
      // authored value can put the allowed steps on a different alignment.
      const base = readNumber(field.defaultValue, 0);
      number.step = field.step;
      if (number.validity.stepMismatch) text += attribute('data-recued-range-step-base', String(base));
    }
    return text;
  };

  // Keep literal hrefs for selectors. Add the effective destination when the
  // browser resolves it differently and keep authored query/fragment state.
  const linkDestinationAttributes = (element: Element, written: string | null, literal: string | null): string => {
    if (literal === null) return '';
    const svg = isSvgLink(element);
    if (element.baseURI === location.href && !svg) return '';
    const nativeHref = svg ? element.href.animVal : (element as HTMLAnchorElement).href;
    const resolved = resolveHref(typeof nativeHref === 'string' ? nativeHref : literal, element.baseURI);
    if (written !== null && resolved?.href === resolveHref(written, location.href)?.href) return '';
    const safe = resolved && /^https?:$/.test(resolved.protocol)
      && !resolved.username && !resolved.password ? resolved : undefined;
    const destination = attribute('data-recued-resolved-href', safe?.href ?? '');
    if (!safe || safe.origin !== location.origin || safe.pathname.startsWith('//') || written === null) return destination;
    const authored = resolveHref(written, location.origin);
    if (!authored || authored.search !== safe.search || authored.hash !== safe.hash) return destination;
    const path = safe.pathname + safe.search + safe.hash;
    return path.length <= limits.max_value_chars ? destination + attribute('data-recued-resolved-path', path) : destination;
  };

  // Mark an actionable selected root so descendants cannot stand in for it.
  const selectorRootMarker = (element: Element, canAct: boolean, inert: boolean): string =>
    element === root && element instanceof HTMLElement
      && (['a', 'button', 'input', 'textarea'].includes(element.localName) || element.hasAttribute('aria-controls'))
      && canAct && !inert && selectorMatches?.length === 1
      ? ' data-recued-selector-root' : '';

  const nativeScrollAttributes = (element: Element, style: CSSStyleDeclaration | undefined, options: {
    canAct: boolean; html: boolean; inert: boolean; namedLayoutRegion: boolean; preserveStructure: boolean;
    role?: string; editable: boolean; documentId?: Element | null;
  }) => {
    const { canAct, html, inert, namedLayoutRegion, preserveStructure, role, editable, documentId } = options;
    const tag = element.localName;
    if (element === element.ownerDocument.scrollingElement || tag === 'body'
      || element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth) return;
    const passiveScrollTarget = !canAct && html
      && (documentId === element || !element.id && element.getRootNode() === document) && !ariaExcluded(element);
    if (canAct ? inert : !(namedLayoutRegion || passiveScrollTarget) || inertOf(element)) return;
    let text = '';
    style ??= styleOf(element);
    const userOverflow = /^(?:auto|scroll|overlay)$/;
    const overflowingY = element.clientHeight > 0 && element.scrollHeight > element.clientHeight;
    const vertical = overflowingY && userOverflow.test(style.overflowY);
    const overflowingX = element.clientWidth > 0 && element.scrollWidth > element.clientWidth;
    const horizontal = overflowingX && userOverflow.test(style.overflowX);
    const panelObservation = !editable && !['input', 'select', 'textarea'].includes(tag)
      && (preserveStructure || role === 'region' || Boolean(element.getAttribute('aria-label') || element.getAttribute('aria-labelledby')));
    const horizontalPolicy = panelObservation && overflowingX && /^(?:clip|hidden)$/.test(style.overflowX);
    let passiveScrollNotes = horizontalPolicy;
    // Passive named viewports have observable policies even when they do
    // not qualify for an interaction ref.
    if (panelObservation && (vertical || horizontal)) {
      const padding = scrollInsetsOf(style, 'padding');
      if (padding) text += attribute('data-recued-scroll-padding', padding);
      const touch = style.touchAction;
      const touchPolicy = touch && touch !== 'auto' && touch.length <= 64;
      if (touchPolicy) text += attribute('data-recued-touch-action', touch);
      const smooth = style.scrollBehavior === 'smooth';
      if (smooth) text += ' data-recued-scroll-behavior="smooth"';
      passiveScrollNotes ||= Boolean(padding || smooth || touchPolicy);
    }
    if (canAct && panelObservation && overflowingY && /^(?:clip|hidden)$/.test(style.overflowY)) {
      text += attribute('data-recued-overflow-y', style.overflowY);
    }
    if (horizontalPolicy) text += attribute('data-recued-overflow-x', style.overflowX);
    if (!canAct && passiveScrollNotes) {
      const name = labelledByName(element);
      if (name) text += attribute('data-recued-labelledby-name', name);
    }
    if (vertical || horizontal) {
      const path = passiveScrollTarget && !element.id ? selectorInRoot(element, document) : undefined;
      if (canAct || passiveScrollTarget && (documentId === element || path && path.length <= 512)) {
        text += attribute('data-recued-scroll-area', vertical && horizontal ? 'both' : vertical ? 'vertical' : 'horizontal');
        if (path !== undefined) text += attribute('data-recued-scroll-selector', path);
      }
    }
    if (canAct && (vertical || horizontal)) {
      if (style.scrollbarWidth === 'none') text += ' data-recued-scrollbar-hidden="true"';
      if (panelObservation && /^(?:none|auto)$/.test(style.overflowAnchor)) {
        text += attribute('data-recued-scroll-anchor', style.overflowAnchor);
      }
      const snap = style.scrollSnapType;
      if (panelObservation && /^(?:x|y|inline|block|both)(?: (?:mandatory|proximity))?$/.test(snap)) {
        text += attribute('data-recued-scroll-snap', snap);
      }
      if (vertical && /^(?:contain|none)$/.test(style.overscrollBehaviorY)) {
        text += attribute('data-recued-overscroll-y', style.overscrollBehaviorY);
      }
      if (horizontal && /^(?:contain|none)$/.test(style.overscrollBehaviorX)) {
        text += attribute('data-recued-overscroll-x', style.overscrollBehaviorX);
      }
    }
    if (canAct && vertical && !editable && tag !== 'select' && style.writingMode === 'horizontal-tb') {
      const extent = element.scrollHeight - element.clientHeight;
      const column = /^(?:inline-)?flex$/.test(style.display) && style.flexDirection.startsWith('column');
      const reverse = column && style.flexDirection === 'column-reverse';
      const alignment = column ? style.justifyContent : style.alignContent;
      const offset = element.scrollTop + (reverse ? extent : 0);
      // A centered or end-aligned scroll origin can clip content beyond
      // the native scroll bounds. Keep the position for start-aligned areas.
      if (/^(?:normal|start|flex-start|stretch)$/.test(alignment) && offset >= -0.5 && offset <= extent + 0.5) {
        const position = offset <= 0.5 ? 'top' : extent - offset <= 0.5 ? 'bottom' : 'middle';
        text += attribute('data-recued-scroll-vertical-position', position);
        if (panelObservation && !reverse) {
          const remaining = Number((extent - Math.min(extent, Math.max(0, offset))).toFixed(3));
          text += attribute('data-recued-scroll-down-remaining', remaining + 'px');
        }
      }
    }
    if (canAct && horizontal && !editable && tag !== 'select' && style.writingMode === 'horizontal-tb'
      && !/(?:flex|grid|table)/.test(style.display)) {
      const rightOrigin = style.direction === 'rtl';
      const start = rightOrigin ? 'right' : 'left';
      if (style.textAlign === 'start' || style.textAlign === start) {
        const extent = element.scrollWidth - element.clientWidth;
        const offset = element.scrollLeft + (rightOrigin ? extent : 0);
        if (offset >= -0.5 && offset <= extent + 0.5) {
          const position = offset <= 0.5 ? 'left' : extent - offset <= 0.5 ? 'right' : 'middle';
          text += attribute('data-recued-scroll-horizontal-position', position);
        }
      }
    }
    return { text, style };
  };
  const openTag = (element: Element, whiteSpace?: WhiteSpace, style?: CSSStyleDeclaration) => {
    const tag = element.localName;
    let text = `<${tag}`;
    const htmlElement = element.namespaceURI === 'http://www.w3.org/1999/xhtml' ? element as HTMLElement : null;
    if (element === root && element.namespaceURI === SVG_NAMESPACE && (tag === 'g' || tag === 'switch')) {
      text += ' data-recued-scoped-svg-group';
    }
    if (htmlElement && tag === 'caption' && element.parentElement?.localName === 'table') {
      style ??= styleOf(element);
      if (style.display === 'table-caption' && style.captionSide === 'bottom') {
        text += attribute('data-recued-caption-side', 'bottom');
      }
    }
    if (htmlElement && tag === 'table' && !ariaExcluded(element) && !inertOf(element)) {
      style ??= styleOf(element);
      if (style.display === 'table' || style.display === 'inline-table') {
        const fixed = style.tableLayout === 'fixed';
        const collapsed = style.borderCollapse === 'collapse';
        const hiddenEmpty = style.borderCollapse === 'separate' && style.emptyCells === 'hide';
        const table = element as HTMLTableElement;
        const labelled = labelledByName(table);
        const named = said(table.getAttribute('aria-label')) || labelled || table.caption && shown(table.caption);
        const borderSpacing = named && !collapsed && !/^2px(?: 2px)?$/.test(style.borderSpacing)
          && /^\d{1,6}(?:\.\d{1,6})?px(?: \d{1,6}(?:\.\d{1,6})?px)?$/.test(style.borderSpacing)
          && style.borderSpacing.split(' ').some(value => parseFloat(value) > 0) ? style.borderSpacing : '';
        const collapsedRows = named && table.rows.length <= 128 ? Array.from(table.rows).filter(row => {
          const style = styleOf(row);
          return style.display === 'table-row' && style.visibility === 'collapse' && row.getBoundingClientRect().height === 0;
        }).length : 0;
        if (fixed) text += ' data-recued-table-layout-policy="fixed"';
        if (collapsed) text += ' data-recued-border-collapse="collapse"';
        if (hiddenEmpty) text += ' data-recued-empty-cells="hide"';
        if (collapsedRows) text += attribute('data-recued-collapsed-rows', 'count-' + collapsedRows);
        if (borderSpacing) text += attribute('data-recued-table-border-spacing', borderSpacing);
        if ((fixed || collapsed || hiddenEmpty || collapsedRows || borderSpacing) && labelled) text += attribute('data-recued-labelledby-name', labelled);
      }
    }
    if (htmlElement && (tag === 'ol' || tag === 'ul' || tag === 'menu') && element.children.length <= 32
      && (said(element.getAttribute('aria-label')) || labelledByName(element)) && !ariaExcluded(element) && !inertOf(element)) {
      const markers = Array.from(element.children).flatMap(child => {
        if (child.localName !== 'li' || !shown(child) || ariaExcluded(child)) return [];
        const marker = styleOf(child);
        if (!marker.display.split(' ').includes('list-item')) return [];
        const content = child.ownerDocument.defaultView?.getComputedStyle(child, '::marker').content;
        const hasMarker = content === 'normal' ? marker.listStyleType !== 'none' || marker.listStyleImage !== 'none'
          : content !== undefined && content !== 'none' && content !== '""';
        return hasMarker ? [{ position: marker.listStylePosition, image: content === 'normal' && marker.listStyleImage !== 'none' }] : [];
      });
      if (markers.length && markers.every(marker => marker.position === 'inside')) {
        text += ' data-recued-list-marker-position="inside"';
      }
      if (markers.length && markers.every(marker => marker.image)) text += ' data-recued-list-marker-kind="image"';
    }
    if (htmlElement && tag === 'a' && element.matches(':any-link') && !ariaExcluded(element) && !inertOf(element)) {
      style ??= styleOf(element);
      const decoration = style.getPropertyValue('box-decoration-break') || style.getPropertyValue('-webkit-box-decoration-break');
      if (style.display === 'inline' && decoration === 'clone' && element.getClientRects().length > 1) {
        text += ' data-recued-box-decoration-break="clone"';
      }
    }
    if (htmlElement && (/^h[1-6]$/.test(tag) || element.getAttribute('role') === 'heading') && !ariaExcluded(element)) {
      style ??= styleOf(element);
      const parent = above(element);
      if (style.columnSpan === 'all' && parent && Number(styleOf(parent).columnCount) > 1
        && style.display === 'block' && style.cssFloat === 'none' && style.position !== 'absolute' && style.position !== 'fixed') {
        text += ' data-recued-column-span="all"';
      }
    }
    const busy = element.getAttribute('aria-busy')?.trim().toLowerCase();
    if (busy === 'true' || busy === 'false') text += attribute('aria-busy', busy);
    if (htmlElement?.hasAttribute('popover')) {
      const mode = htmlElement.popover;
      if ((mode === 'auto' || mode === 'hint' || mode === 'manual') && htmlElement.matches(':popover-open')) {
        text += attribute('popover', mode) + ' data-recued-popover-visible';
      }
    }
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
      if (start !== null && start === end && (field.value !== '' || preserveStructure)) {
        text += attribute('data-recued-caret', 'offset-' + start);
      } else if (start !== null && end !== null && end > start) {
        text += attribute('data-recued-selection-offsets', 'offset-' + start + '-' + end);
        if (end - start <= limits.max_value_chars) {
          const selected = field.value.slice(start, end);
          text += attribute('data-recued-selected-text', selected);
          const direction = field.selectionDirection;
          if (direction === 'forward' || direction === 'backward') {
            text += attribute('data-recued-selection-direction', direction);
          }
          if (selected.trim() && styleOf(field).userSelect !== 'none') text += ' data-recued-drag-selection';
        }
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
      const line = style.textDecorationLine;
      const decorationStyle = style.textDecorationStyle;
      if (/^(?:double|dotted|dashed|wavy)$/.test(decorationStyle)
        && /^(?:underline|overline|line-through)(?: (?:underline|overline|line-through)){0,2}$/.test(line)) {
        text += attribute('data-recued-decoration-style', decorationStyle + ' ' + line);
      }
      if (style.display === 'inline' && /^(?:sub|super)$/.test(style.verticalAlign)) {
        text += attribute('data-recued-script-position', style.verticalAlign);
      }
      const bidi = style.unicodeBidi;
      // Native outputs already isolate their values. Their default style adds
      // no directional information to the value or its source labels.
      const defaultOutputIsolation = tag === 'output' && bidi === 'isolate';
      if (style.display === 'inline' && !defaultOutputIsolation && /^(?:embed|isolate|bidi-override|isolate-override|plaintext)$/.test(bidi)) {
        text += attribute('data-recued-bidi', bidi);
      }
      if (style.userSelect === 'none' && htmlElement && !htmlElement.isContentEditable && !element.closest(ICON_CONTROL)
        && !isProtected(element) && !element.childElementCount) {
        const parent = above(element);
        if (element === root || !parent || styleOf(parent).userSelect !== 'none') {
          text += ' data-recued-text-selection="none"';
        }
      }
    }
    if (tag === 'pre' && htmlElement && style && whiteSpaceOf(style) === 'preserve') {
      if (element.textContent?.includes('\t') && style.tabSize && style.tabSize.length <= limits.max_value_chars) {
        text += attribute('data-recued-tab-size', style.tabSize);
      }
      if (style.getPropertyValue('text-wrap-mode') === 'wrap') text += ' data-recued-pre-wrap="true"';
    }
    const emphasis = /^(?:(filled|open) )?(dot|circle|double-circle|triangle|sesame)$/.exec(style?.textEmphasisStyle ?? '');
    if (emphasis) {
      const parent = above(element);
      if (element === root || !parent || styleOf(parent).textEmphasisStyle !== style?.textEmphasisStyle) {
        text += attribute('data-recued-text-emphasis', (emphasis[1] ?? 'filled') + ' ' + emphasis[2]);
      }
    }
    const rendered = renderedText(element, style);
    if (rendered !== undefined) text += attribute('data-recued-rendered-text', rendered);
    if (style?.position === 'sticky') {
      const sticky = style;
      const edges = (['top', 'right', 'bottom', 'left'] as const).filter(edge => sticky[edge] !== 'auto');
      if (edges.length) text += attribute('data-recued-sticky-edges', edges.join(' '));
      const insets = edges.flatMap(edge => {
        const value = sticky[edge];
        return /^-?\d{1,8}(?:\.\d{1,6})?(?:px|%)$/.test(value) && parseFloat(value) !== 0 ? [edge + '=' + value] : [];
      });
      if (insets.length) text += attribute('data-recued-sticky-insets', insets.join(' '));
    }
    if ((tag === 'audio' || tag === 'video') && element.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      const media = element as HTMLMediaElement;
      if (media.controls) {
        text += ' controls';
        if (media.autoplay) text += ' data-recued-media-autoplay="autoplay"';
        const cors = media.crossOrigin;
        if (cors === 'anonymous' || cors === 'use-credentials') text += attribute('data-recued-media-cors', cors);
        if (tag === 'video') {
          const video = media as HTMLVideoElement;
          if (video.playsInline) text += ' data-recued-video-playback-placement="inline"';
          const videoStyle = style ?? styleOf(video);
          const fit = videoStyle.objectFit;
          if (/^(?:contain|cover|none|scale-down)$/.test(fit)) text += attribute('data-recued-video-object-fit', fit);
          const position = videoStyle.objectPosition;
          if (fit === 'cover' && position && position !== '50% 50%' && position.length <= 80) {
            text += attribute('data-recued-video-object-position', position);
          }
          const poster = documentReferenceOf(media, media.getAttribute('poster') ?? '');
          if (poster) text += attribute('data-recued-media-poster', poster);
          if (video.disablePictureInPicture) text += ' data-recued-media-picture-in-picture="disabled"';
          if (video.videoWidth > 0 && video.videoHeight > 0) {
            text += attribute('data-recued-video-frame-size', video.videoWidth + '×' + video.videoHeight);
          }
        }
        const currentSource = media.readyState >= media.HAVE_METADATA && !media.error
          ? documentReferenceOf(media, media.currentSrc, true) : undefined;
        if (currentSource) text += attribute('data-recued-media-current-source', currentSource);
        if (!media.error && (media.currentSrc || media.getAttribute('src') || media.srcObject)) {
          text += attribute('data-recued-media-readiness', media.readyState >= media.HAVE_METADATA ? 'metadata' : 'empty');
        }
        const preferences = media.getAttribute('controlslist')?.split(/\s+/)
          .filter(token => /^(?:nodownload|nofullscreen|noremoteplayback)$/.test(token)) ?? [];
        if (preferences.length) text += attribute('controlslist', [...new Set(preferences)].join(' '));
        // The controls list hides UI. The separate native boolean governs
        // the Remote Playback API and can differ from that UI preference.
        if (media.disableRemotePlayback || preferences.includes('noremoteplayback')) {
          text += attribute('data-recued-media-remote-playback', media.disableRemotePlayback ? 'disabled' : 'default');
        }
        const mediaError = ['', 'aborted', 'network', 'decode', 'source-not-supported'][media.error?.code ?? 0];
        if (mediaError) text += attribute('data-recued-media-error', mediaError);
        text += attribute('data-recued-media-current', `${media.currentTime}s`);
        if (Number.isFinite(media.duration)) text += attribute('data-recued-media-duration', `${media.duration}s`);
        else if (media.duration === Infinity) text += ' data-recued-media-duration="indefinite"';
        // A requested play can remain unpaused while the browser waits for more data.
        const playback = media.ended ? 'ended'
          : media.seeking ? 'seeking'
          : media.paused ? 'paused'
          : media.readyState < media.HAVE_FUTURE_DATA ? 'buffering'
          : 'playing';
        text += attribute('data-recued-media-state', playback);
        text += attribute('data-recued-media-rate', String(media.playbackRate));
        if (media.defaultPlaybackRate !== 1 || media.defaultPlaybackRate !== media.playbackRate) {
          text += attribute('data-recued-media-default-rate', String(media.defaultPlaybackRate));
        }
        if (media.playbackRate !== 1 || !media.preservesPitch) {
          text += attribute('data-recued-media-preserves-pitch', String(media.preservesPitch));
        }
        text += attribute('data-recued-media-muted', String(media.muted));
        if (media.defaultMuted !== media.muted) {
          text += attribute('data-recued-media-default-muted', String(media.defaultMuted));
        }
        text += attribute('data-recued-media-volume', String(media.volume));
        const buffered = compactTimeRanges(media.buffered);
        if (buffered) text += attribute('data-recued-media-buffered', buffered);
        const playedRanges = media.played;
        const played = compactTimeRanges(playedRanges);
        if (played) text += attribute('data-recued-media-played', played);
        if (media.controls) {
          if (playedRanges.length === 0) text += ' data-recued-media-played-empty="true"';
          const witnessed = observedNativePlayback(media);
          text += attribute('data-recued-media-continuous-playback', `${witnessed.seconds}s`);
          if (witnessed.seek) text += ' data-recued-media-observed-seek="true"';
        }
        const seekable = media.seekable;
        let canSeek = false;
        for (let index = 0; index < seekable.length && !canSeek; index++) canSeek = seekable.end(index) > seekable.start(index);
        text += attribute('data-recued-media-seekable', String(canSeek));
        if (media.loop) text += ' data-recued-media-loop="true"';
        const preload = media.getAttribute('preload');
        if (preload && /^(?:none|metadata|auto)$/i.test(preload)) text += attribute('preload', preload);
        if (tag === 'video' && media.textTracks.length <= 32) {
          const chapters = loadedVideoChapters(media as HTMLVideoElement);
          if (chapters) text += attribute('data-recued-media-chapters', chapters);
          const descriptions = Array.from(media.textTracks).filter(track => track.kind === 'descriptions')
            .map(track => said(track.label) || said(track.language));
          if (descriptions.length > 0 && descriptions.length <= 8) {
            const encoded = JSON.stringify(descriptions);
            if (encoded.length <= limits.max_value_chars) text += attribute('data-recued-media-description-tracks', encoded);
          }
          const failed = new Set<TextTrack>();
          const defaults: string[] = [];
          for (const entry of media.querySelectorAll<HTMLTrackElement>(':scope > track')) {
            if (!/^(?:captions|subtitles)$/.test(entry.kind)) continue;
            if (entry.readyState === HTMLTrackElement.ERROR) failed.add(entry.track);
            if (entry.default) defaults.push(said(entry.label) || said(entry.srclang));
          }
          if (defaults.length > 0 && defaults.length <= 8) {
            const encoded = JSON.stringify(defaults);
            if (encoded.length <= limits.max_value_chars) text += attribute('data-recued-media-default-tracks', encoded);
          }
          if (failed.size > 0 && failed.size <= 8) {
            const names = [...failed].map(track => said(track.label) || said(track.language));
            const encoded = JSON.stringify(names);
            if (encoded.length <= limits.max_value_chars) text += attribute('data-recued-media-failed-tracks', encoded);
          }
          const textTracks = Array.from(media.textTracks)
            .filter(track => /^(?:captions|subtitles)$/.test(track.kind) && !failed.has(track))
            .map(track => ({ label: said(track.label), kind: track.kind,
              language: captureLanguage(track.language) ? track.language : '', mode: track.mode }));
          const showing = textTracks.filter(track => track.mode === 'showing')
            .map(({ label, kind, language }) => ({ label, kind, language }));
          const encoded = JSON.stringify(showing);
          if (showing.length && showing.length <= 8 && encoded.length <= limits.max_value_chars) {
            text += attribute('data-recued-media-showing-tracks', encoded);
            text += ' data-recued-media-transcript="supported"';
          }
          if (textTracks.length > 0 && textTracks.length <= 8) {
            const choices = JSON.stringify(textTracks);
            if (choices.length <= limits.max_value_chars) text += attribute('data-recued-media-text-tracks', choices);
          }
        }
      }
      if (tag === 'video') {
        const caption = activeVideoCaption(element as HTMLVideoElement);
        if (caption) text += attribute('data-recued-media-caption', caption);
      }
    }
    if (element === activeItem) text += ' data-recued-keyboard-item';
    if ((activeItem !== null || focusInPopover) && element === focused) text += ' data-recued-keyboard-owner';
    const layout = displayOrderOf(element);
    if (layout) {
      const axis = layout.axis ? layout.axis + ':' : '';
      text += attribute('data-recued-display-order', `${axis}${layout.direction}:${layout.positions.size}`);
      const slots = gridColumnSlots(element, layout);
      if (slots) text += attribute('data-recued-grid-slots', slots);
    }
    const layoutParent = element.parentElement;
    const position = layoutParent === null ? undefined : displayOrderOf(layoutParent)?.positions.get(element);
    // A bare "1" can be classified as a numeric hostname in a Chat HTML value.
    if (position !== undefined) text += attribute('data-recued-display-position', `position-${position}`);
    const role = roleOf(element);
    if (role === 'progressbar' && tag !== 'progress' && tag !== 'meter' && !element.hasAttribute('aria-valuenow')
      && !isProtected(element) && !inertOf(element)) {
      text += ' data-recued-aria-progress-state="indeterminate"';
    }
    if (element.id || role === 'heading' || /^h[1-6]$/.test(tag) || element === root && preserveStructure) {
      const targetStyle = style ??= styleOf(element);
      const margin = scrollInsetsOf(targetStyle, 'margin');
      const align = targetStyle.scrollSnapAlign;
      const hasSnap = /^(?:none|start|center|end)(?: (?:none|start|center|end))?$/.test(align)
        && align.split(' ').some(part => part !== 'none');
      if ((margin || hasSnap) && !inertOf(element)) {
        if (margin) text += attribute('data-recued-scroll-margin', margin);
        if (hasSnap) {
          text += attribute('data-recued-scroll-snap-align', align);
          if (targetStyle.scrollSnapStop === 'always') text += ' data-recued-scroll-snap-stop="always"';
        }
      }
    }
    if ((tag === 'section' || /^(?:region|status|progressbar)$/.test(role ?? ''))
      && (said(element.getAttribute('aria-label')) || labelledByName(element)) && !inertOf(element)) {
      const animations = element.getAnimations();
      const running = animations.some(animation => animation.playState === 'running');
      const paused = animations.some(animation => animation.playState === 'paused');
      if (running || paused) {
        text += attribute('data-recued-animation-state', running && paused ? 'running and paused' : running ? 'running' : 'paused');
      }
      for (const animation of animations) {
        const effect = animation.effect;
        if (animation.playState !== 'finished' || !effect || effect.getComputedTiming().progress === null) continue;
        const fill = effect.getTiming().fill;
        if (fill === 'forwards' || fill === 'both') {
          text += attribute('data-recued-animation-final-fill', fill);
          break;
        }
      }
    }
    if (role === 'textbox') {
      const multiline = element.ariaMultiLine?.trim().toLowerCase();
      if (multiline === 'true' || multiline === 'false') text += attribute('aria-multiline', multiline);
    }
    if (element === root && (tag === 'body' || tag === 'html' || tag === 'main' || role === 'main')) {
      for (const [rel, key] of [['canonical', 'canonical-address'], ['next', 'next-page'], ['prev', 'previous-page'],
        ['help', 'help-address'], ['license', 'license-address'], ['author', 'author-address'],
        ['manifest', 'manifest-address'], ['privacy-policy', 'privacy-policy-address'],
        ['terms-of-service', 'terms-of-service-address']] as const) {
        const links = element.ownerDocument.head?.querySelectorAll('link[rel~="' + rel + '" i][href]');
        const link = links?.length === 1 ? links[0] : undefined;
        const address = link && documentReferenceOf(link, link.getAttribute('href')!);
        if (address) text += attribute('data-recued-' + key, address);
      }
      const doc = element.ownerDocument;
      if (/^[a-z][a-z\d.+-]{0,31}\/[a-z\d][a-z\d.+-]{0,47}$/i.test(doc.contentType)) {
        text += attribute('data-recued-document-content-type', doc.contentType);
      }
      if (doc.contentType === 'text/html') {
        if (doc.compatMode === 'BackCompat' || doc.compatMode === 'CSS1Compat') {
          text += attribute('data-recued-document-compat-mode', doc.compatMode);
        }
        const designMode = doc.designMode;
        if (designMode === 'on' || designMode === 'off') text += attribute('data-recued-document-design-mode', designMode);
      }
      try {
        const restoration = doc.defaultView?.history.scrollRestoration;
        if (restoration === 'auto' || restoration === 'manual') {
          text += attribute('data-recued-document-scroll-restoration', restoration);
        }
      } catch {
        // A frame can become inactive during capture.
      }
      const searchLinks = doc.head?.querySelectorAll<HTMLLinkElement>('link[rel~="search" i][href][type]');
      const descriptors = Array.from(searchLinks ?? []).filter(link => /^application\/opensearchdescription\+xml(?:\s*;|$)/i.test(link.type.trim()));
      const descriptor = descriptors.length === 1 ? descriptors[0] : undefined;
      const searchAddress = descriptor && documentReferenceOf(descriptor, descriptor.getAttribute('href')!);
      if (searchAddress) text += attribute('data-recued-opensearch-address', searchAddress);
      const descriptions = doc.head?.querySelectorAll<HTMLMetaElement>('meta[name="description" i][content]');
      const description = descriptions?.length === 1 ? descriptions[0]?.content.trim() : undefined;
      if (description && description.length <= Math.min(200, limits.max_value_chars)) {
        text += attribute('data-recued-document-description', description);
      }
      const robots = doc.head?.querySelectorAll<HTMLMetaElement>('meta[name="robots" i][content]');
      const directives = Array.from(robots ?? [], entry => entry.content.toLowerCase().split(/[,\s]+/)).flat();
      const indexing = directives.includes('noindex') || directives.includes('none') ? 'noindex'
        : directives.includes('index') || directives.includes('all') ? 'index' : undefined;
      if (indexing) text += attribute('data-recued-document-indexing', indexing);
      const view = doc.defaultView;
      if (view) {
        const themes = doc.head?.querySelectorAll<HTMLMetaElement>('meta[name="theme-color" i][content]');
        for (const theme of themes ?? []) {
          const color = theme.content.trim();
          if (!color || color.length > 96 || /^(?:inherit|initial|unset|revert(?:-layer)?|currentcolor)$/i.test(color)
            || /\b(?:var|env)\s*\(/i.test(color) || !CSS.supports('color', color)) continue;
          if (theme.media && !view.matchMedia(theme.media).matches) continue;
          text += attribute('data-recued-document-theme-color', color);
          break;
        }
      }
      const links = doc.head?.querySelectorAll<HTMLLinkElement>('link[rel~="alternate" i][href]:is([hreflang], [type], [media])');
      if (links?.length) {
        const alternates: { language: string; address: string }[] = [];
        const feeds: { kind: string; address: string }[] = [];
        const mediaAlternates: { media: string; address: string }[] = [];
        for (const link of links) {
          const language = link.hreflang.trim();
          const type = link.type.trim().toLowerCase();
          const feedKind = /^application\/(rss|atom)\+xml(?:\s*;|$)/.exec(type)?.[1];
          const media = link.media.trim();
          const languageAlternate = alternates.length < 8 && captureLanguage(language);
          const feedAlternate = feeds.length < 8 && feedKind !== undefined;
          const mediaAlternate = mediaAlternates.length < 8 && media !== '' && media.length <= 120
            && (type === '' || /^text\/html(?:\s*;|$)/.test(type)) && view?.matchMedia(media).matches === true;
          if (!languageAlternate && !feedAlternate && !mediaAlternate) continue;
          const address = documentReferenceOf(link, link.getAttribute('href')!);
          if (!address) continue;
          if (languageAlternate) alternates.push({ language, address });
          if (feedAlternate) feeds.push({ kind: feedKind, address });
          if (mediaAlternate) mediaAlternates.push({ media, address });
          if (alternates.length === 8 && feeds.length === 8 && mediaAlternates.length === 8) break;
        }
        for (const [key, values] of [['language-alternates', alternates], ['feeds', feeds], ['media-alternates', mediaAlternates]] as const) {
          if (!values.length) continue;
          const encoded = JSON.stringify(values);
          if (encoded.length <= limits.max_value_chars) text += attribute('data-recued-document-' + key, encoded);
        }
      }
      const referrer = documentReferrerOf(element.ownerDocument);
      if (referrer) text += attribute('data-recued-document-referrer-policy', referrer);
    }
    const authoredLive = element.getAttribute('aria-live');
    const live = authoredLive?.trim().toLowerCase();
    const declaredLive = live === 'off' || live === 'polite' || live === 'assertive';
    if (declaredLive && authoredLive) text += attribute('aria-live', authoredLive);
    const implicitLive = role === 'alert' ? 'assertive' : role === 'status' || role === 'log' ? 'polite' : undefined;
    const announces = declaredLive ? live !== 'off' : implicitLive !== undefined;
    const atomic = element.getAttribute('aria-atomic')?.trim().toLowerCase();
    if (announces) {
      if (atomic === 'true' || atomic === 'false') text += attribute('aria-atomic', atomic);
      const relevant = element.getAttribute('aria-relevant')?.trim().toLowerCase().split(/\s+/) ?? [];
      const changes = ['additions', 'removals', 'text'].filter(change => relevant.includes(change));
      if (relevant.includes('all')) text += attribute('aria-relevant', 'all');
      else if (changes.length > 0) text += attribute('aria-relevant', changes.join(' '));
    }
    if (role && /^(?:grid|listbox|tablist|tree|treegrid)$/.test(role)) {
      const mode = element.getAttribute('aria-multiselectable')?.trim().toLowerCase();
      if (mode === 'true' || mode === 'false') text += attribute('aria-multiselectable', mode);
    }
    if (role && /^(?:combobox|searchbox|textbox)$/.test(role)) {
      const mode = element.getAttribute('aria-autocomplete')?.trim().toLowerCase();
      if (mode && /^(?:none|inline|list|both)$/.test(mode)) text += attribute('aria-autocomplete', mode);
    }
    const editable = htmlElement && (htmlElement.isContentEditable || tag === 'textarea'
      || tag === 'input' && formDirectionField(element as HTMLInputElement));
    if ((editable || /^(?:combobox|searchbox|textbox)$/.test(role ?? '')) && !isProtected(element)) {
      const placeholder = element.getAttribute('aria-placeholder');
      if (placeholder?.trim() && placeholder.length <= limits.max_value_chars) text += attribute('aria-placeholder', placeholder);
    }
    const editingHost = editable && htmlElement && !isProtected(element) && !inertOf(element)
      && !element.matches(':disabled') ? htmlElement : null;
    if (editingHost) {
      const { inputMode, enterKeyHint } = editingHost;
      if (/^(?:none|text|decimal|numeric|tel|search|email|url)$/.test(inputMode)) text += attribute('inputmode', inputMode);
      if (/^(?:enter|done|go|next|previous|search|send)$/.test(enterKeyHint)) text += attribute('enterkeyhint', enterKeyHint);
      const authored = editingHost.contentEditable;
      if (editingHost.isContentEditable && (authored !== 'inherit' || role === 'textbox' || element === root)) {
        style ??= styleOf(element);
        const mode = style.getPropertyValue('-webkit-user-modify');
        const effective = mode === 'read-write-plaintext-only' ? 'plaintext-only' : mode === 'read-write' ? 'true' : undefined;
        if (effective && effective !== authored) text += attribute('data-recued-editor-mode', effective);
      }
    }
    if (POPUP_ROLES.has(role ?? '') && !inertOf(element)) {
      text += attribute('data-recued-popup-key', popupKey(element));
    }
    if (!preserveStructure && (tag === 'dt' || tag === 'dd')) {
      const member = descriptionMemberOf(element);
      if (member !== undefined) text += attribute('data-recued-description-group', member);
    }
    const list = isList(element, role);
    const owns = list && Boolean(element.getAttribute('aria-owns')?.trim());
    if (!preserveStructure && (owns || element.id && isListItem(element, role))) {
      // Bind ID references to their actual nodes before flattening shadow roots
      // and frames. These observation-local keys carry no selectors or refs.
      captureListOwners(element.getRootNode() as Document | ShadowRoot);
      const owner = listOwners.get(element);
      const member = ownedItems.get(element);
      if (owner !== undefined) text += attribute('data-recued-list-owns', owner);
      else if (owns && ownershipChars > limits.max_chars) text += attribute('data-recued-list-owns', `list-${++listOwnerCount}:0:partial`);
      if (member !== undefined) text += attribute('data-recued-list-member', member);
    }
    if (tag === 'table' || ['table', 'grid', 'treegrid'].includes(role ?? '')) {
      // Preserve reusable page selectors when the document can name the table.
      // Outside that tree, a page selector cannot prove the observed target.
      const needsRef = element.getRootNode() !== document
        || /^[A-Za-z_][A-Za-z0-9_-]{0,79}$/.test(element.id) && document.querySelector(`#${element.id}`) !== element;
      if (needsRef && (tag !== 'table' || role !== 'presentation' && role !== 'none')) {
        const ref = tableRefOf(element);
        if (ref) text += attribute('data-recued-table-ref', ref);
      }
      for (const name of ['aria-rowcount', 'aria-colcount']) {
        const count = element.getAttribute(name);
        if (count !== null && count.length <= limits.max_value_chars) text += attribute(name, count);
      }
      // A cleaned capture cannot align omitted cells or flattened shadow/slot
      // structure with the native table reader. Keep header texts in that case,
      // but do not advertise them as complete column keys. Bound the extra walk.
      const pending: Element[] = [element];
      let known = tag !== 'table' || !hasCollapsedColumn(element), visited = 0;
      while (known && pending.length) {
        const node = pending.pop()!;
        if (++visited > 1_000 || shadowOf(node) || node.localName === 'slot'
          || node.matches('th,td,[role="columnheader"],[role="rowheader"],[role="cell"],[role="gridcell"]') && !shown(node)) { known = false; break; }
        if (tag !== 'table' && node.matches('[role="row"]:not([aria-colindex])')
          && /^(?:(?:inline-)?(?:flex|grid)|contents)$/.test(styleOf(node).display)) {
          const cells = [...node.children];
          // Source header text is useful, but its original positions would
          // advertise column keys that can disagree with a displayed read.
          if (cells.every(cell => cell.matches('[role="columnheader"]:not([aria-colindex])'))) {
            const order = displayOrderOf(node);
            const starts = cells.map(cell => order?.axis === 'columns'
              ? order.positions.get(cell)! : cell.getBoundingClientRect().left);
            if (starts.some((start, index) => index > 0 && start + 0.5 < starts[index - 1]!)) { known = false; break; }
          }
        }
        pending.push(...node.children);
      }
      text += ` data-recued-table-layout="${known ? '1' : '0'}"`;
    }
    const tableCell = ['th', 'td'].includes(tag) || ['columnheader', 'rowheader', 'cell', 'gridcell'].includes(role ?? '');
    if (tableCell && (!role || /^(?:gridcell|columnheader|rowheader)$/.test(role)) && !inertOf(element)) {
      const grid = element.closest('table, [role~="table"], [role~="grid"], [role~="treegrid"]');
      if (grid && /^(?:grid|treegrid)$/.test(roleOf(grid) ?? '')) {
        const ownReadOnly = element.ariaReadOnly?.trim().toLowerCase();
        const inheritedReadOnly = grid.ariaReadOnly?.trim().toLowerCase();
        const readOnly = ownReadOnly === 'true' || ownReadOnly === 'false' ? ownReadOnly : inheritedReadOnly;
        if (readOnly === 'true' || readOnly === 'false') {
          text += attribute('data-recued-gridcell-readonly', readOnly);
        }
      }
    }
    if (tableCell || tag === 'tr' || role === 'row') {
      const column = element.getAttribute('aria-colindex');
      if (column !== null && column.length <= limits.max_value_chars) text += attribute('aria-colindex', column);
      const label = element.ariaColIndexText;
      if (label?.trim() && label.length <= Math.min(120, limits.max_value_chars)) text += attribute('aria-colindextext', label);
    }
    if (tag === 'tr' || role === 'row') {
      const index = element.getAttribute('aria-rowindex');
      if (index !== null && index.length <= limits.max_value_chars) text += attribute('aria-rowindex', index);
      const label = element.ariaRowIndexText;
      if (label?.trim() && label.length <= Math.min(120, limits.max_value_chars)) text += attribute('aria-rowindextext', label);
    }
    if (htmlElement && tag === 'th') {
      const abbreviation = (element as HTMLTableCellElement).abbr;
      if (abbreviation.trim() && abbreviation.length <= Math.min(120, limits.max_value_chars)) {
        text += attribute('abbr', abbreviation);
      }
    }
    if (tableCell) {
      for (const name of ['colspan', 'rowspan', 'aria-colspan', 'aria-rowspan']) {
        const value = element.getAttribute(name);
        if (value !== null) text += attribute(name, value);
      }
    }
    if (tag === 'td' || tag === 'th') {
      const headers = element.getAttribute('headers');
      const table = headers !== null && element.closest('table');
      if (table && headers !== null && headers.length <= limits.max_value_chars) {
        const root = element.getRootNode() as Document | ShadowRoot;
        const ids = [...new Set(headers.split(/[\t\n\f\r ]+/).filter(Boolean))].filter(id => {
          const header = root.getElementById?.(id);
          return header && header !== element && header.localName === 'th' && header.closest('table') === table
            && shown(header) && !inertOf(header) && !header.closest('[data-recued-owner-surface]');
        });
        text += attribute('headers', ids.join(' '));
      }
    }
    if (tag === 'a' || tag === 'area') {
      if (htmlElement && element.hasAttribute('href') && element.hasAttribute('rel')) {
        const tokens = Array.from((htmlElement as HTMLAnchorElement | HTMLAreaElement).relList, token => token.toLowerCase())
          .filter(token => /^(?:nofollow|sponsored|ugc|bookmark)$/.test(token));
        if (tokens.length && (preserveStructure || tokens.some(token => token !== 'nofollow'))) {
          text += attribute('data-recued-link-relationship', [...new Set(tokens)].join(' '));
        }
      }
      const download = element.getAttribute('download');
      if (download !== null) {
        text += ' data-recued-download';
        if (download.length <= limits.max_value_chars) text += attribute('download', download);
      }
    }
    if (tag === 'a' && htmlElement && element.hasAttribute('href')) {
      const allowedByCss = nativeDragAllowedByCss(htmlElement);
      if (!htmlElement.draggable || !allowedByCss) text += ' data-recued-link-drag="disabled"';
      if (!allowedByCss) text += ' data-recued-link-drag-policy="css-none"';
    }
    const image = imageOf(element);
    const cssAllowsImageDrag = !image || nativeDragAllowedByCss(image);
    const explicitDrag = element.getAttribute('draggable')?.toLowerCase() === 'true'
      && (image ? cssAllowsImageDrag : !htmlElement || nativeDragAllowedByCss(htmlElement));
    if (explicitDrag) text += ' draggable="true"';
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
    // A named region can receive a text selection or a drop involving a
    // readable frame. The gesture still verifies the observed endpoint and
    // lets the page decide whether it accepts the drop.
    const regionRole = element.getAttribute('role')?.trim().split(/\s+/)[0] === 'region';
    const namedLayoutRegion = (tag === 'section' || regionRole)
      && Boolean(said(element.getAttribute('aria-label')) || labelledByName(element));
    const namedRegion = namedLayoutRegion
      && (documentSelection?.block != null || regionRole && element.id !== '' && frameDragSource());
    const namedCanvas = tag === 'canvas'
      && Boolean(said(element.getAttribute('aria-label')) || labelledByName(element) || said(element.getAttribute('title')));
    const imageSource = loadedImageSource(image);
    // Named standalone images expose a drag target. Linked images keep their
    // caption on the enclosing control.
    const imageDrag = imageSource !== undefined && cssAllowsImageDrag && image?.draggable && image.alt.trim() !== ''
      && !image.closest('a:any-link, button, [role="link"], [role="button"]');
    // A whole selectable phrase has its own pointer coordinates. Keep that
    // element visible in the outline even before it has a live selection.
    const selectAllText = style?.userSelect === 'all' && element instanceof HTMLElement
      && !element.isContentEditable && element.parentElement !== null && element !== document.body
      && !element.closest('a:any-link, area[href], button, input, textarea, select, summary, label, [draggable="true"], '
        + 'audio[controls], video[controls], [role~="link"], [role~="button"], [role~="slider"], [role~="textbox"], '
        + '[role~="spinbutton"], [role~="scrollbar"], [role~="option"]')
      && styleOf(element.parentElement).userSelect !== 'all' && Boolean(element.textContent?.trim())
      && element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const semanticAction = actionable(element);
    const pointerTarget = !semanticAction && pointerTextTarget(element, style);
    const canAct = choice !== undefined || semanticAction || pointerTarget || element === documentSelection?.block || namedRegion || namedCanvas
      || imageDrag || selectAllText;
    const inert = canAct && inertOf(element);
    const declaredDirection = element.getAttribute('dir');
    const hasDirection = declaredDirection !== null && /^(?:auto|ltr|rtl)$/i.test(declaredDirection);
    const orientation = element.getAttribute('aria-orientation')?.trim();
    const hasOrientation = orientation !== undefined && /^(?:horizontal|vertical)$/i.test(orientation);
    let layoutSemanticDirection: 'rtl' | 'ltr' | undefined;
    let observedState = '';
    if (!hasOrientation && role && /^(?:tablist|toolbar|menu|menubar|listbox|tree)$/.test(role)
      && !inertOf(element) && (said(element.getAttribute('aria-label')) || labelledByName(element))) {
      const defaultOrientation = /^(?:tablist|toolbar|menubar)$/.test(role) ? 'horizontal' : 'vertical';
      observedState += attribute('data-recued-default-orientation', defaultOrientation);
    }
    const searchLandmark = role === 'search' || !role && tag === 'search' && htmlElement;
    const formLandmark = role === 'form' || !role && tag === 'form' && htmlElement;
    if ((searchLandmark || formLandmark)
      && !ariaExcluded(element) && !inertOf(element)
      && (said(element.getAttribute('aria-label')) || labelledByName(element))) {
      observedState += attribute('data-recued-landmark', formLandmark ? 'form' : 'search');
    }
    if (namedLayoutRegion && !inertOf(element)) {
      const layoutStyle = style ??= styleOf(element);
      if (element.matches(':target')) observedState += ' data-recued-current-fragment-target="true"';
      const { aspectRatio, breakInside, colorScheme, contentVisibility, direction, hyphens, overflowWrap, scrollbarColor,
        scrollbarGutter, scrollbarWidth, textAlign, textIndent, textOrientation, wordBreak, writingMode } = layoutStyle;
      if (layoutStyle.position === 'fixed') observedState += ' data-recued-layout-position="fixed"';
      const { display, flexWrap, fontVariantNumeric, gridAutoFlow, overflowX, overflowY, transformOrigin } = layoutStyle;
      const flex = /(?:^|[ -])flex$/.test(display);
      const grid = /(?:^|[ -])grid$/.test(display);
      if (display !== 'contents' && display !== 'none') {
        if (flex && /^(?:space-between|space-around|space-evenly)$/.test(layoutStyle.justifyContent)) {
          observedState += attribute('data-recued-justify-content', layoutStyle.justifyContent);
        }
        const { alignItems, backgroundBlendMode, textAlignLast, textCombineUpright, transformStyle } = layoutStyle;
        if ((flex || grid) && /^(?:(?:safe |unsafe )?(?:center|start|end|flex-start|flex-end|self-start|self-end)|(?:first |last )?baseline)$/.test(alignItems)) {
          observedState += attribute('data-recued-align-items', alignItems);
        }
        const { alignContent, translate, borderRadius, wordSpacing, textDecorationLine, textDecorationSkipInk } = layoutStyle;
        if ((grid || flex && flexWrap !== 'nowrap')
          && /^(?:(?:safe |unsafe )?(?:center|start|end|flex-start|flex-end)|space-between|space-around|space-evenly|(?:first |last )?baseline)$/.test(alignContent)) {
          observedState += attribute('data-recued-align-content', alignContent);
        }
        if (/^-?\d{1,6}(?:\.\d{1,6})?(?:px|%)(?: -?\d{1,6}(?:\.\d{1,6})?(?:px|%))?(?: -?\d{1,6}(?:\.\d{1,6})?px)?$/.test(translate)
          && translate.split(' ').some(value => parseFloat(value) !== 0)) {
          observedState += attribute('data-recued-individual-translate', translate);
        }
        if (/^\d{1,6}(?:\.\d{1,6})?(?:px|%)$/.test(borderRadius) && parseFloat(borderRadius) > 0) {
          observedState += attribute('data-recued-uniform-border-radius', borderRadius);
        }
        if (/^-?\d{1,6}(?:\.\d{1,6})?px$/.test(wordSpacing) && parseFloat(wordSpacing) !== 0) {
          observedState += attribute('data-recued-word-spacing', wordSpacing);
        }
        if (/\b(?:underline|overline)\b/.test(textDecorationLine) && /^(?:all|none)$/.test(textDecorationSkipInk)) {
          observedState += attribute('data-recued-skip-ink', textDecorationSkipInk);
        }
        const thickness = layoutStyle.textDecorationThickness;
        if (/\b(?:underline|overline|line-through)\b/.test(textDecorationLine)
          && /^\d{1,6}(?:\.\d{1,6})?(?:px|%)$/.test(thickness) && parseFloat(thickness) > 0) {
          observedState += attribute('data-recued-decoration-thickness', thickness);
        }
        if (layoutStyle.whiteSpaceCollapse === 'preserve-breaks') {
          observedState += ' data-recued-preserve-line-breaks="preserve-breaks"';
        }
        if (/(?:^|[\s,])inset(?:$|[\s,])/.test(layoutStyle.boxShadow)) {
          observedState += ' data-recued-inset-box-shadow="true"';
        }
        const { lineHeight, rowGap, columnGap, opacity } = layoutStyle;
        const parent = above(element);
        if (/^\d{1,6}(?:\.\d{1,6})?px$/.test(lineHeight) && parseFloat(lineHeight) > 0
          && (element === root || !parent || styleOf(parent).lineHeight !== lineHeight)) {
          observedState += attribute('data-recued-line-height', lineHeight);
        }
        if ((flex || grid) && [rowGap, columnGap].every(value => /^(?:normal|\d{1,6}(?:\.\d{1,6})?(?:px|%))$/.test(value))
          && [rowGap, columnGap].some(value => parseFloat(value) > 0)) {
          observedState += attribute('data-recued-grid-flex-gap', rowGap + ' ' + columnGap);
        }
        if (/^0\.\d{1,6}$/.test(opacity) && parseFloat(opacity) > 0) observedState += attribute('data-recued-box-opacity', opacity);
        if (/^(?:block|flow-root|inline-block|list-item|table-cell|table-caption)$/.test(display)) {
          const firstLine = element.ownerDocument.defaultView?.getComputedStyle(element, '::first-line').color;
          if (firstLine && firstLine !== layoutStyle.color && /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(firstLine)) {
            observedState += attribute('data-recued-first-line-color', firstLine);
          }
        }
        if (transformStyle === 'preserve-3d') observedState += ' data-recued-transform-style="preserve-3d"';
        if (/^(?:block|inline-block|flow-root|list-item|table-cell|table-caption)$/.test(display)
          && /^(?:left|right|center|justify|start|end)$/.test(textAlignLast)) {
          observedState += attribute('data-recued-text-align-last', textAlignLast);
        }
        if (writingMode.startsWith('vertical-') && textCombineUpright === 'all') {
          observedState += ' data-recued-text-combine-upright="all"';
        }
        const rubyAlign = layoutStyle.getPropertyValue('ruby-align');
        if (/^(?:start|center|space-between)$/.test(rubyAlign) && element.querySelector('ruby')) {
          observedState += attribute('data-recued-ruby-align', rubyAlign);
        }
        if (layoutStyle.backfaceVisibility === 'hidden' && layoutStyle.transform.startsWith('matrix3d(')) {
          observedState += ' data-recued-backface-visibility="hidden"';
        }
        const mask = layoutStyle.getPropertyValue('mask-image');
        if (mask && mask !== 'none') observedState += ' data-recued-mask-image="present"';
        if (layoutStyle.backgroundClip === 'text') observedState += ' data-recued-background-clip="text"';
        const { backgroundOrigin, backgroundImage, backgroundColor, backgroundClip, borderImageSource, clipPath, columnFill } = layoutStyle;
        const hasBackground = backgroundImage !== 'none' || Boolean(backgroundColor)
          && backgroundColor !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(backgroundColor);
        if (hasBackground && /^(?:padding|content)-box$/.test(backgroundClip)) {
          observedState += attribute('data-recued-background-box-clip', backgroundClip);
        }
        const repeating = /^(repeating-(?:linear|radial|conic)-gradient)\(/.exec(backgroundImage)?.[1];
        if (repeating && cssImageList(backgroundImage).length === 1) {
          observedState += attribute('data-recued-repeating-background-gradient', repeating);
        }
        if (backgroundImage !== 'none' && /^[a-z-]{3,24}(?:, [a-z-]{3,24}){0,7}$/.test(backgroundBlendMode)
          && backgroundBlendMode.split(', ').some(mode => mode !== 'normal')) {
          observedState += attribute('data-recued-background-blend-mode', backgroundBlendMode);
        }
        if (backgroundImage !== 'none' && /^(?:content|border)-box$/.test(backgroundOrigin)) {
          observedState += attribute('data-recued-background-origin', backgroundOrigin);
        }
        if (borderImageSource && borderImageSource !== 'none') observedState += ' data-recued-border-image="present"';
        const clipShape = basicShapeKind.exec(clipPath)?.[1];
        if (clipShape) observedState += attribute('data-recued-clip-path-shape', clipShape);
        if (multicolumnLayout(layoutStyle)) {
          if (/^(?:auto|balance-all)$/.test(columnFill)) observedState += attribute('data-recued-column-fill', columnFill);
          const { columnRuleStyle, columnRuleWidth, columnRuleColor } = layoutStyle;
          if (/^(?:solid|dotted|dashed|double|groove|ridge|inset|outset)$/.test(columnRuleStyle)
            && /^\d{1,6}(?:\.\d{1,6})?px$/.test(columnRuleWidth) && parseFloat(columnRuleWidth) > 0
            && columnRuleColor !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(columnRuleColor)) {
            observedState += attribute('data-recued-column-rule', columnRuleStyle + ' ' + columnRuleWidth);
          }
        }
        if (layoutStyle.breakBefore === 'column' && /^(?:block|flow-root|list-item|flex|grid|table)(?:$| )/.test(display)
          && !/^(?:absolute|fixed)$/.test(layoutStyle.position)
          && inMulticolumnFlow(element)) observedState += ' data-recued-break-before-column="column"';
        const containment = layoutStyle.contain.split(' ');
        const widthContained = containment.includes('strict') || containment.includes('size')
          || containment.includes('inline-size') && writingMode === 'horizontal-tb';
        const intrinsic = layoutStyle.containIntrinsicWidth;
        if (widthContained && /^(?:auto )?\d{1,6}(?:\.\d{1,6})?px$/.test(intrinsic)) {
          observedState += attribute('data-recued-contain-intrinsic-width', intrinsic);
        }
        const container = layoutStyle.getPropertyValue('container-type').split(' ');
        const sizeQuery = container.includes('inline-size') ? 'inline-size' : container.includes('size') ? 'size' : '';
        if (sizeQuery) observedState += attribute('data-recued-container-type', sizeQuery);
        if (layoutStyle.contain === 'strict' || layoutStyle.contain === 'content' || layoutStyle.contain.split(' ').includes('paint')) {
          observedState += ' data-recued-paint-containment="paint"';
        }
        if (display === 'flow-root' || display === 'block flow-root') observedState += ' data-recued-flow-root="flow-root"';
        const area = layoutStyle.getPropertyValue('position-area');
        const anchor = layoutStyle.getPropertyValue('position-anchor');
        if (/^(?:absolute|fixed)$/.test(layoutStyle.position) && /^--[\w-]{1,80}$/.test(anchor)
          && /^(?:top|bottom|left|right|block-start|block-end|inline-start|inline-end)$/.test(area)) {
          observedState += attribute('data-recued-anchor-position-area', area);
        }
        const blend = layoutStyle.mixBlendMode;
        if (blend !== 'normal' && /^[a-z][a-z-]{2,23}$/.test(blend)) observedState += attribute('data-recued-blend-mode', blend);
        const zoom = element.currentCSSZoom;
        if (Number.isFinite(zoom) && zoom > 0 && Math.abs(zoom - 1) >= 0.001 && zoom < 100) {
          observedState += attribute('data-recued-effective-zoom', String(Number(zoom.toFixed(4))));
        }
        if (layoutStyle.isolation === 'isolate') observedState += ' data-recued-stacking-isolation="isolate"';
        const clipMargin = layoutStyle.getPropertyValue('overflow-clip-margin');
        if ((overflowX === 'clip' || overflowY === 'clip') && /^(?:(?:border|padding|content)-box )?\d{1,6}(?:\.\d{1,6})?px$/.test(clipMargin)
          && parseFloat(clipMargin.split(' ').at(-1)!) > 0) {
          observedState += attribute('data-recued-overflow-clip-margin', clipMargin);
        }
      }
      if (grid) {
        // The resolved subgrid form includes the parent's computed line names.
        const columns = layoutStyle.gridTemplateColumns.startsWith('subgrid [');
        const rows = layoutStyle.gridTemplateRows.startsWith('subgrid [');
        if (columns || rows) observedState += attribute('data-recued-subgrid-axes', columns && rows ? 'columns and rows' : columns ? 'columns' : 'rows');
        if (!rows && /^\d{1,6}(?:\.\d{1,6})?px$/.test(layoutStyle.gridAutoRows)) {
          observedState += attribute('data-recued-grid-auto-rows', layoutStyle.gridAutoRows);
        }
      }
      if (flex && (flexWrap === 'wrap' || flexWrap === 'wrap-reverse')) {
        observedState += attribute('data-recued-flex-wrap', flexWrap);
      }
      if (grid && /^(?:(?:row|column) )?dense$/.test(gridAutoFlow)) {
        observedState += attribute('data-recued-grid-auto-flow', gridAutoFlow);
      }
      if (fontVariantNumeric.split(' ').includes('tabular-nums')) {
        observedState += ' data-recued-font-variant-numeric="tabular-nums"';
      }
      if (/^(?:(?:all-)?(?:small|petite)-caps|unicase|titling-caps)$/.test(layoutStyle.fontVariantCaps)) {
        observedState += attribute('data-recued-font-variant-caps', layoutStyle.fontVariantCaps);
      }
      const underlineOffset = layoutStyle.textUnderlineOffset;
      if (/\bunderline\b/.test(layoutStyle.textDecorationLine) && /^-?\d{1,6}(?:\.\d{1,6})?(?:px|%)$/.test(underlineOffset)) {
        observedState += attribute('data-recued-underline-offset', underlineOffset);
      }
      const backdropBlur = /^blur\((\d{1,6}(?:\.\d{1,6})?px)\)$/.exec(layoutStyle.backdropFilter)?.[1];
      if (backdropBlur && parseFloat(backdropBlur) > 0) {
        observedState += attribute('data-recued-backdrop-blur', backdropBlur);
      }
      if ([layoutStyle.transform, layoutStyle.rotate, layoutStyle.scale].some(value => value && value !== 'none')
        && /^-?\d{1,8}(?:\.\d{1,6})?px -?\d{1,8}(?:\.\d{1,6})?px$/.test(transformOrigin)) {
        observedState += attribute('data-recued-transform-origin', transformOrigin);
      }
      if (htmlElement && display !== 'inline' && display !== 'contents'
        && [overflowX, overflowY].some(overflow => /^(?:auto|scroll|hidden|overlay)$/.test(overflow))) {
        const axis = resizeAxis(layoutStyle);
        if (/^(?:horizontal|vertical|both)$/.test(axis)) observedState += attribute('data-recued-resize-axis', axis);
      }
      const float = layoutStyle.cssFloat;
      if (float === 'left' || float === 'right' || float === 'inline-start' || float === 'inline-end') {
        let parent = above(element);
        while (parent && styleOf(parent).display === 'contents') parent = above(parent);
        if (parent && !/(?:^|[ -])(?:flex|grid)$/.test(styleOf(parent).display)) {
          observedState += attribute('data-recued-css-float', float);
          const contour = basicShapeKind.exec(layoutStyle.shapeOutside)?.[1];
          if (contour) observedState += attribute('data-recued-shape-outside', contour);
        }
      }
      const wrapStyle = layoutStyle.getPropertyValue('text-wrap-style');
      if (layoutStyle.getPropertyValue('text-wrap-mode') === 'wrap' && /^(?:balance|pretty|stable)$/.test(wrapStyle)) {
        observedState += attribute('data-recued-text-wrap-style', wrapStyle);
      }
      if (layoutStyle.getPropertyValue('white-space-collapse') === 'break-spaces'
        && layoutStyle.getPropertyValue('text-wrap-mode') === 'wrap') {
        observedState += ' data-recued-break-spaces="break-spaces"';
      }
      if (textIndent.length <= 32 && /^-?\d+(?:\.\d+)?(?:px|%)$/.test(textIndent) && parseFloat(textIndent) !== 0) {
        observedState += attribute('data-recued-text-indent', textIndent);
      }
      if (/^(?:avoid|avoid-column|avoid-page)$/.test(breakInside)) {
        observedState += attribute('data-recued-break-inside', breakInside);
      }
      if (contentVisibility === 'auto' && Array.from(element.children).slice(0, 4).some(child =>
        child.checkVisibility({ checkVisibilityCSS: true }) && !child.checkVisibility({ checkVisibilityCSS: true, contentVisibilityAuto: true }))) {
        observedState += ' data-recued-rendering-deferred="true"';
      }
      if (scrollbarGutter === 'stable' || scrollbarGutter === 'stable both-edges') {
        observedState += attribute('data-recued-scrollbar-gutter', scrollbarGutter);
      }
      if (scrollbarWidth === 'thin') observedState += ' data-recued-scrollbar-width="thin"';
      if (scrollbarColor && scrollbarColor !== 'auto' && scrollbarColor.length <= 128) {
        observedState += attribute('data-recued-scrollbar-colors', scrollbarColor);
      }
      if (/^(?:light|dark)(?: (?:light|dark))?(?: only)?$/.test(colorScheme)) {
        observedState += attribute('data-recued-color-scheme', colorScheme);
      }
      if (aspectRatio && aspectRatio.length <= 40 && /^(?:auto )?\d+(?:\.\d+)? \/ \d+(?:\.\d+)?$/.test(aspectRatio)) {
        observedState += attribute('data-recued-aspect-ratio', aspectRatio);
      }
      if (overflowWrap === 'anywhere' || overflowWrap === 'break-word') {
        observedState += attribute('data-recued-overflow-wrap', overflowWrap);
      }
      if (hyphens === 'none' || hyphens === 'auto') observedState += attribute('data-recued-hyphens', hyphens);
      if (wordBreak === 'keep-all' || wordBreak === 'break-all') observedState += attribute('data-recued-word-break', wordBreak);
      if (/^vertical-(?:lr|rl)$/.test(writingMode) && (textOrientation === 'upright' || textOrientation === 'sideways')) {
        observedState += attribute('data-recued-text-orientation', textOrientation);
      }
      const semanticDirection = element.matches(':dir(rtl)') ? 'rtl' : 'ltr';
      if ((direction === 'rtl' || direction === 'ltr') && (hasDirection || direction !== semanticDirection)) {
        observedState += attribute('data-recued-layout-direction', direction);
        layoutSemanticDirection = semanticDirection;
      }
      const languageSource = element.closest('[lang]');
      if (languageSource && languageSource !== element && languageSource !== element.ownerDocument.documentElement) {
        const language = languageSource.getAttribute('lang')?.trim();
        if (language && captureLanguage(language) && element.matches(':lang(' + CSS.escape(language) + ')')) {
          observedState += attribute('data-recued-inherited-language', language);
        }
      }
      if (!canAct && !isProtected(element)) {
        const description = accessibleDescriptionOf(element);
        if (description) observedState += attribute('data-recued-description', description);
      }
      if (writingMode === 'horizontal-tb') {
        const alignment = textAlign === 'start' ? direction === 'rtl' ? 'right' : ''
          : textAlign === 'end' ? direction === 'rtl' ? 'left' : 'right' : textAlign;
        if (/^(?:left|right|center|justify)$/.test(alignment)) {
          observedState += attribute('data-recued-physical-text-align', alignment);
        }
      }
    }
    if (implicitLive && !inertOf(element) && (said(element.getAttribute('aria-label')) || labelledByName(element))) {
      if (!declaredLive) observedState += attribute('data-recued-implicit-live', implicitLive);
      if (announces && atomic !== 'true' && atomic !== 'false') {
        observedState += attribute('data-recued-implicit-atomic', String(role !== 'log'));
      }
    }
    if (htmlElement && (element.hasAttribute('aria-label') || element.hasAttribute('aria-labelledby') || element === root && preserveStructure)
      && !inertOf(element) && shadowOf(element)?.delegatesFocus) {
      observedState += ' data-recued-shadow-focus="delegates"';
    }
    if (element.hasAttribute('aria-flowto') && !inertOf(element) && !isProtected(element)) {
      const flow = labelReferencesOf(element, 'aria-flowto');
      if (flow && !flow.partial) {
        const names = flow.sources.map(target => {
          if (!target || target.ownerDocument !== element.ownerDocument || !shown(target) || inertOf(target)
            || isProtected(target) || target.closest('[data-recued-owner-surface]')) return '';
          return labelledByName(target) || said(target.getAttribute('aria-label')) || textFromLabelSources([target], false, false);
        });
        const encoded = JSON.stringify(names);
        if (names.length && names.every(name => name && name.length <= 160) && encoded.length <= limits.max_value_chars) {
          observedState += attribute('data-recued-reading-flow', encoded);
        }
      }
    }
    if (observedState) {
      text += observedState;
      if (!canAct) {
        const name = labelledByName(element);
        if (name) text += attribute('data-recued-labelledby-name', name);
      }
    }
    if (namedCanvas && htmlElement && !inert) {
      const canvas = htmlElement as HTMLCanvasElement;
      if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight || preserveStructure) {
        text += attribute('data-recued-canvas-backing-size', `${canvas.width}×${canvas.height}`);
      }
    }
    let delegatedLabel = '';
    if (inert) text += ' data-recued-inert';
    else if (canAct) {
      const ref = refOf(element);
      text += ` ref="${ref}"`;
      if (pointerTarget) text += ' data-recued-pointer-target';
      const ownDisabled = element.getAttribute('aria-disabled')?.toLowerCase();
      if (ownDisabled !== 'true' && ownDisabled !== 'false' && !element.matches(':disabled')
        && (['a', 'button', 'input', 'select', 'textarea'].includes(tag) || role && ACTIONABLE_ROLES.has(role))) {
        for (let ancestor = above(element); ancestor?.ownerDocument === element.ownerDocument; ancestor = above(ancestor)) {
          const declared = ancestor.getAttribute('aria-disabled')?.toLowerCase();
          if (declared === 'true') text += ' data-recued-inherited-aria-disabled="true"';
          if (declared === 'true' || declared === 'false') break;
        }
      }
      if (role === 'combobox') {
        const reflected = new Set([
          ...(element.getAttribute('aria-controls')?.trim() ? [] : element.ariaControlsElements?.slice(0, 32) ?? []),
          ...(element.getAttribute('aria-owns')?.trim() ? [] : element.ariaOwnsElements?.slice(0, 32) ?? []),
        ]);
        // Element reflection can link an ID-less popup or one in an outer tree.
        // Carry only live, same-document relationships in the cleaned snapshot.
        const popups = [...reflected].filter(target => target.isConnected && target.ownerDocument === element.ownerDocument
          && POPUP_ROLES.has(roleOf(target) ?? '') && shown(target) && !inertOf(target)).slice(0, 32);
        if (popups.length) text += attribute('data-recued-combobox-popups', popups.map(popupKey).join(' '));
      }
      if (choice) {
        (refs.labelChoices ??= new Map()).set(ref, { control: choice, type: choice.type });
        text += attribute('data-recued-label-choice', choice.type);
        if (choice.checked) text += ' checked';
      }
      const iconLabel = svgLabelOf(element);
      const referencedName = labelledByName(element);
      const cssLabel = cssImageLabelOf(element);
      delegatedLabel = delegatedLabelOf(element, referencedName);
      if (iconLabel) text += attribute('data-recued-svg-label', iconLabel);
      if (referencedName) text += attribute('data-recued-labelledby-name', referencedName);
      if (cssLabel) text += attribute('data-recued-accessible-name', cssLabel);
      const help = accessibleDescriptionOf(element);
      if (help) text += attribute('data-recued-description', help);
      const invalid = element.getAttribute('aria-invalid')?.trim().toLowerCase();
      const error = invalid && invalid !== 'false' && !isProtected(element)
        ? referencedText(element, 'aria-errormessage') : '';
      if (error) text += attribute('data-recued-field-error', error);
      refs.seen!.set(element, printOf(element, iconLabel, referencedName, cssLabel, delegatedLabel));
    }
    if (image && !canAct && !inertOf(element)) {
      const help = accessibleDescriptionOf(element);
      if (help) text += attribute('data-recued-description', help);
    }
    if (image) {
      if (image.draggable && !cssAllowsImageDrag) text += ' data-recued-image-drag-policy="css-none"';
      const useMap = image.useMap;
      if (image.complete && image.naturalWidth > 0 && /^#[a-zA-Z][a-zA-Z0-9_.:\-]{0,119}$/.test(useMap) && !inertOf(element)) {
        const tree = image.getRootNode() as Document | ShadowRoot;
        const map = tree.querySelector('map[name="' + CSS.escape(useMap.slice(1)) + '"]');
        const area = map?.querySelector('area[href]');
        if (map && area && !map.closest('[data-recued-owner-surface]') && mappedArea(area)) {
          text += attribute('data-recued-client-map', useMap);
        }
      }
      const priority = image.fetchPriority;
      if (priority === 'high' || priority === 'low') text += attribute('data-recued-image-fetch-priority', priority);
      const cors = image.crossOrigin;
      if (cors === 'anonymous' || cors === 'use-credentials') text += attribute('data-recued-image-cors', cors);
      const referrer = image.referrerPolicy;
      if (referrerPolicyNames.test(referrer)) text += attribute('data-recued-image-referrer-policy', referrer);
      if (image.loading === 'lazy' || image.loading === 'eager' && image.hasAttribute('loading')) {
        text += attribute('data-recued-image-loading', image.loading);
      }
      const decoding = image.decoding;
      if (decoding === 'async' || decoding === 'sync') text += attribute('data-recued-image-decoding', decoding);
      const link = image.isMap ? image.closest('a[href]') : null;
      if (link?.namespaceURI === 'http://www.w3.org/1999/xhtml') text += ' data-recued-server-image-map="true"';
    }
    if (image && image.complete && image.naturalWidth > 0 && !ariaExcluded(element)) {
      style ??= styleOf(element);
      if (style.display === 'inline' && !/^(?:absolute|fixed)$/.test(style.position)
        && /^(?:middle|text-top|text-bottom|top|bottom|sub|super)$/.test(style.verticalAlign)) {
        text += attribute('data-recued-image-vertical-align', style.verticalAlign);
      }
    }
    if (image || tag === 'canvas') {
      const rendering = (style ?? styleOf(element)).imageRendering;
      if (/^(?:pixelated|crisp-edges)$/.test(rendering)) text += attribute('data-recued-image-rendering', rendering);
    }
    if ((image && (said(image.alt) || said(image.getAttribute('aria-label')))
      || role === 'img' && (said(element.getAttribute('aria-label')) || labelledByName(element)))
      && !inertOf(element) && !isProtected(element)) {
      const imageStyle = style ??= styleOf(element);
      const filter = imageStyle.filter;
      const filtered = filter && filter !== 'none' && filter.length <= 160 && !/\burl\s*\(/i.test(filter);
      if (filtered) text += attribute('data-recued-image-filter', filter);
      const scale = imageStyle.scale?.trim().split(/\s+/).map(Number);
      let mirrored: string | undefined;
      if (scale?.length && scale.every(Number.isFinite)) {
        const [x = 0, y = x] = scale;
        if (x !== 0 && y !== 0 && (x < 0 || y < 0)) {
          mirrored = x < 0 && y < 0 ? 'both' : x < 0 ? 'horizontal' : 'vertical';
          text += attribute('data-recued-image-mirroring', mirrored);
        }
      }
      const rotation = imageStyle.rotate;
      const rotated = rotation && rotation.length <= 24 && /^(?:z )?-?\d+(?:\.\d+)?deg$/.test(rotation)
        && parseFloat(rotation.replace(/^z /, '')) % 360 !== 0;
      if (rotated) text += attribute('data-recued-image-rotation', rotation);
      if (!image && !canAct && (filtered || mirrored || rotated)) {
        const name = labelledByName(element);
        if (name) text += attribute('data-recued-labelledby-name', name);
      }
    }
    if (role === 'img' && !image && !inertOf(element) && !isProtected(element)) {
      const backgroundStyle = style ?? styleOf(element);
      const layers = cssImageList(backgroundStyle.backgroundImage);
      const addresses = layers.map(layer => {
        const source = /^url\("((?:[^"\\]|\\.)*)"\)$/.exec(layer)?.[1];
        return source ? documentReferenceOf(element, cssString(source), true) : undefined;
      });
      const encoded = addresses.length === 1 ? addresses[0] : addresses.some(Boolean) ? JSON.stringify(addresses) : undefined;
      if (encoded && encoded.length <= limits.max_value_chars) {
        const referencedName = labelledByName(element);
        if (referencedName || said(element.getAttribute('aria-label'))) {
          text += attribute(addresses.length === 1 ? 'data-recued-background-image' : 'data-recued-background-image-layers', encoded);
          if (addresses.length === 1) {
            const { backgroundSize, backgroundRepeat, backgroundAttachment, backgroundPosition } = backgroundStyle;
            if (backgroundSize === 'contain' || backgroundSize === 'cover') {
              text += attribute('data-recued-background-sizing', backgroundSize);
            }
            if (backgroundRepeat !== 'repeat'
              && /^(?:repeat-[xy]|(?:no-repeat|repeat|round|space)(?: (?:no-repeat|repeat|round|space))?)$/.test(backgroundRepeat)) {
              text += attribute('data-recued-background-repeat', backgroundRepeat);
            }
            if (backgroundAttachment === 'fixed' || backgroundAttachment === 'local') {
              text += attribute('data-recued-background-attachment', backgroundAttachment);
            }
            if (backgroundPosition !== '0% 0%' && backgroundPosition.length <= 80
              && /^-?\d+(?:\.\d+)?(?:px|%) -?\d+(?:\.\d+)?(?:px|%)$/.test(backgroundPosition)) {
              text += attribute('data-recued-background-position', backgroundPosition);
            }
          }
          if (!canAct && referencedName) text += attribute('data-recued-labelledby-name', referencedName);
        }
      }
    }
    if (tag === 'details' && element.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      const details = element as HTMLDetailsElement;
      const name = details.getAttribute('name');
      if (typeof details.name === 'string' && name && name.length <= limits.max_value_chars) {
        const tree = details.getRootNode();
        const groups = disclosureGroups.get(tree) ?? new Map<string, string>();
        const key = groups.get(name) ?? `disclosure-${++nextDisclosureGroup}`;
        groups.set(name, key);
        disclosureGroups.set(tree, groups);
        text += attribute('data-recued-disclosure-group', key);
      }
    }
    if (defaultDisclosure(element)) {
      text += attribute('data-recued-summary-expanded', String(element.open));
    } else if (tag === 'summary') {
      const details = summaryPanel(element);
      if (details) text += attribute('data-recued-summary-expanded', String(details.open));
    }
    if (!canAct && (image || role === 'tree' || role === 'radiogroup'
      || (tableCell || role === 'heading' || list) && element.hasAttribute('aria-labelledby'))) {
      const name = labelledByName(element);
      if (name) text += attribute('data-recued-labelledby-name', name);
    }
    if (role === 'heading' || role === 'treeitem') {
      const level = element.getAttribute('aria-level')?.trim();
      if (level && level.length <= limits.max_value_chars) text += attribute('aria-level', level);
      else if (role === 'treeitem' && !inertOf(element)) {
        const depth = domTreeLevel(element);
        if (depth !== undefined) text += attribute('data-recued-tree-level', String(depth));
      }
    }
    if (tag === 'math' && element.namespaceURI === MATHML_NAMESPACE && !inertOf(element) && !isProtected(element)) {
      const labelled = labelledByName(element);
      const name = labelled || said(element.getAttribute('aria-label'));
      let expression = element.childElementCount === 1 ? element.firstElementChild : null;
      if (expression?.localName === 'mrow' && expression.childElementCount === 1) expression = expression.firstElementChild;
      const layout = expression ? mathOperandLayouts.get(expression.localName) : undefined;
      if (name && expression && layout && expression.namespaceURI === MATHML_NAMESPACE && shown(expression)
        && styleOf(expression).display.split(' ').includes('math') && expression.childElementCount === 2) {
        const parts = Array.from(expression.children);
        const visible = parts.every(part => part.namespaceURI === MATHML_NAMESPACE && /^(?:mn|mi|mo|mtext)$/.test(part.localName)
          && !part.childElementCount && shown(part) && !/^(?:absolute|fixed)$/.test(styleOf(part).position));
        const tokens = parts.map(part => said(part.textContent));
        if (visible && tokens.every(token => token && token.length <= Math.min(80, limits.max_value_chars))) {
          text += attribute('data-recued-math-' + layout, JSON.stringify(tokens));
          if (labelled) text += attribute('data-recued-labelledby-name', labelled);
        }
      }
    }
    const isSvg = tag === 'svg' && element.namespaceURI === SVG_NAMESPACE;
    const shapeOnlySvg = isSvg && !element.querySelector('text,a,foreignObject');
    if (isSvg && (role === 'img' || !role && shapeOnlySvg)) {
      let name = tableGraphicName(element);
      if (!element.closest(ICON_CONTROL) && !ariaExcluded(element) && !inertOf(element) && !isProtected(element)) {
        const desc = element.querySelector(':scope > desc');
        const description = accessibleDescriptionOf(element)
          || (desc?.namespaceURI === SVG_NAMESPACE ? textFromLabelSources([desc], true, false) : '');
        const svgText = !shapeOnlySvg && element.children.length <= 24
          ? [...element.children].filter((child): child is SVGTextElement => child.namespaceURI === SVG_NAMESPACE && child.localName === 'text')
          : [];
        const textRun = svgText.length === 1 ? svgText[0] : undefined;
        const textStyle = textRun && shown(textRun) && !textRun.childElementCount ? styleOf(textRun) : undefined;
        const textAnchor = textStyle?.textAnchor;
        const anchoredText = (textAnchor === 'middle' || textAnchor === 'end') && Boolean(textRun?.textContent?.trim());
        let lengthAdjust: string | undefined;
        if (textRun?.hasAttribute('textLength') && textStyle
          && !/[\n\r]/.test(textRun.textContent ?? '') && textRun.textLength.animVal.value > 0
          && textStyle.inlineSize === 'auto') {
          const adjust = textRun.lengthAdjust.animVal;
          lengthAdjust = adjust === SVGTextContentElement.LENGTHADJUST_SPACINGANDGLYPHS ? 'spacingAndGlyphs'
            : adjust === SVGTextContentElement.LENGTHADJUST_SPACING ? 'spacing' : undefined;
        }
        if (description || shapeOnlySvg || lengthAdjust || anchoredText) {
          name ||= labelledByName(element) || said(element.getAttribute('aria-label')) || said(svgTitleOf(element)?.textContent);
          if (name && description) text += attribute('data-recued-svg-description', description);
          if (name && lengthAdjust) text += attribute('data-recued-svg-length-adjust', lengthAdjust);
          if (name && anchoredText) text += attribute('data-recued-svg-text-anchor', textAnchor);
        }
        if (name && element.children.length <= 24) {
          const children = Array.from(element.children);
          const fixedStroke = children.some(shape => shape.namespaceURI === SVG_NAMESPACE
            && /^(?:path|line|polyline|polygon|rect|circle|ellipse)$/.test(shape.localName)
            && shape.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })
            && paintedNonScalingStroke(shape));
          if (fixedStroke) text += ' data-recued-svg-stroke="non-scaling-stroke"';
          const routes = children.filter((shape): shape is SVGGeometryElement => shape.namespaceURI === SVG_NAMESPACE
            && /^(?:line|path|polyline)$/.test(shape.localName) && !ariaExcluded(shape)
            && shape.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }));
          if (routes.length === 1) {
            const shape = routes[0]!;
            const route = styleOf(shape);
            const markerSites = ['start', 'mid', 'end'].filter(site =>
              hasLocalSvgMarker(shape, route.getPropertyValue('marker-' + site)));
            if (markerSites.length) text += attribute('data-recued-svg-marker-placement', markerSites.join(' '));
            if (visibleSvgStroke(route) && /^(?:round|square)$/.test(route.strokeLinecap)) {
              text += attribute('data-recued-svg-stroke-linecap', route.strokeLinecap);
            }
            if (shape.localName !== 'line' && visibleSvgStroke(route) && /^(?:round|bevel|miter-clip|arcs)$/.test(route.strokeLinejoin)) {
              text += attribute('data-recued-svg-stroke-linejoin', route.strokeLinejoin);
            }
            const miter = route.strokeMiterlimit;
            if (shape.localName !== 'line' && /^(?:miter|miter-clip|arcs)$/.test(route.strokeLinejoin) && visibleSvgStroke(route)
              && /^\d{1,6}(?:\.\d{1,6})?$/.test(miter) && parseFloat(miter) >= 1 && parseFloat(miter) !== 4) {
              text += attribute('data-recued-svg-miter-limit', miter);
            }
            const dash = route.strokeDasharray;
            if (visibleSvgStroke(route) && /^\d{1,6}(?:\.\d{1,6})?(?:px|%)(?:, \d{1,6}(?:\.\d{1,6})?(?:px|%)){0,7}$/.test(dash)
              && dash.split(', ').some(part => parseFloat(part) > 0)) {
              try {
                if (shape.getTotalLength() > 0) {
                  text += attribute('data-recued-stroke-dasharray', dash);
                  const offset = route.strokeDashoffset;
                  if (/^-?\d{1,6}(?:\.\d{1,6})?(?:px|%)$/.test(offset) && parseFloat(offset) !== 0) {
                    text += attribute('data-recued-svg-dashoffset', offset);
                  }
                }
              } catch {
                // A path without valid geometry has no visible stroke.
              }
            }
          }
          const filled = children.filter(shape => shape.namespaceURI === SVG_NAMESPACE && /^(?:path|polygon)$/.test(shape.localName)
            && !ariaExcluded(shape) && shape.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }));
          if (filled.length === 1) {
            const fill = styleOf(filled[0]!);
            if (fill.fillRule === 'evenodd' && fill.fill !== 'none' && fill.fill !== 'transparent'
              && !/^rgba\(.*,\s*0\)$/.test(fill.fill) && parseFloat(fill.fillOpacity) > 0) {
              text += ' data-recued-svg-fill-rule="evenodd"';
            }
          }
          const paintShapes = children.filter(shape => shape.namespaceURI === SVG_NAMESPACE
            && /^(?:path|polygon|polyline|rect|circle|ellipse|text)$/.test(shape.localName)
            && !ariaExcluded(shape) && shape.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }));
          if (paintShapes.length === 1) {
            const paint = styleOf(paintShapes[0]!);
            const declared = paint.paintOrder.split(' ');
            const sequence = ['fill', 'stroke', 'markers'];
            if (visibleSvgStroke(paint) && paint.fill !== 'none' && paint.fill !== 'transparent'
              && !/^rgba\(.*,\s*0\)$/.test(paint.fill) && parseFloat(paint.fillOpacity) > 0
              && declared.every(operation => sequence.includes(operation))) {
              const order = [...declared, ...sequence.filter(operation => !declared.includes(operation))].join(' ');
              if (order !== sequence.join(' ')) text += attribute('data-recued-svg-paint-order', order);
            }
          }
          const instances = children.filter(child => child.localName === 'use' && child.namespaceURI === SVG_NAMESPACE);
          if (instances.length === 1) {
            const symbol = drawnLocalSymbol(instances[0] as SVGUseElement);
            if (symbol) text += attribute('data-recued-svg-symbol', symbol);
          }
        }
      }
      if (name) text += attribute('data-recued-svg-label', name);
    }
    if (tag === 'svg' && element.namespaceURI === SVG_NAMESPACE && element.hasAttribute('viewBox')
      && (element === root && preserveStructure || !element.closest(ICON_CONTROL)
        && (role === 'img' || said(element.getAttribute('aria-label')) || labelledByName(element) || svgTitleOf(element)))) {
      const svg = element as SVGSVGElement;
      const { x, y, width, height } = svg.viewBox.animVal;
      const values = [x, y, width, height];
      if (width > 0 && height > 0 && values.every(Number.isFinite)) {
        text += attribute('data-recued-svg-view-box', values.join(' '));
        const { align, meetOrSlice } = svg.preserveAspectRatio.animVal;
        const alignment = [undefined, 'none', 'xMinYMin', 'xMidYMin', 'xMaxYMin', 'xMinYMid', 'xMidYMid',
          'xMaxYMid', 'xMinYMax', 'xMidYMax', 'xMaxYMax'][align];
        if (alignment && (svg.hasAttribute('preserveAspectRatio') || alignment !== 'xMidYMid'
          || meetOrSlice === SVGPreserveAspectRatio.SVG_MEETORSLICE_SLICE)) {
          const fit = alignment === 'none' ? ''
            : meetOrSlice === SVGPreserveAspectRatio.SVG_MEETORSLICE_SLICE ? ' slice' : ' meet';
          text += attribute('data-recued-svg-aspect-ratio', alignment + fit);
        }
      }
    }
    for (const name of KEPT) {
      if (mixed && name === 'aria-checked') continue;
      const value = element.getAttribute(name);
      if (value !== null) text += attribute(name, value);
    }
    if (canAct && !inert && role === 'combobox' && !element.hasAttribute('aria-haspopup')) {
      text += ' data-recued-implicit-popup="listbox"';
    }
    if (canAct && !inert && role === 'slider' && !element.matches('input[type="range" i]')) {
      if (!element.hasAttribute('aria-valuemin')) text += ' data-recued-aria-range-min="0"';
      if (!element.hasAttribute('aria-valuemax')) text += ' data-recued-aria-range-max="100"';
    }
    const language = element.getAttribute('lang');
    if (language && captureLanguage(language)) text += attribute('lang', language);
    if (hasDirection) text += attribute('dir', declaredDirection);
    if (htmlElement && (hasDirection || tag === 'bdi' || layoutSemanticDirection)) {
      text += attribute('data-recued-text-direction', layoutSemanticDirection ?? (element.matches(':dir(rtl)') ? 'rtl' : 'ltr'));
    }
    if (htmlElement) {
      const translate = htmlElement.getAttribute('translate')?.toLowerCase();
      if (translate === 'no' || translate === 'yes' || translate === '' || element === root && !htmlElement.translate) {
        text += attribute('data-recued-translation', htmlElement.translate ? 'yes' : 'no');
      }
    }
    const writingMode = style?.writingMode;
    if (writingMode && /^(?:vertical|sideways)-(?:lr|rl)$/.test(writingMode)) {
      const parent = above(element);
      if (element === root || !parent || styleOf(parent).writingMode !== writingMode) {
        text += attribute('data-recued-writing-mode', writingMode);
      }
    }
    if (hasOrientation) text += attribute('aria-orientation', orientation);
    const roleDescription = element.getAttribute('aria-roledescription')?.trim();
    if (roleDescription && roleDescription.length <= Math.min(120, limits.max_value_chars)) {
      text += attribute('aria-roledescription', roleDescription);
    }
    const tabIndex = htmlElement?.getAttribute('tabindex');
    if (htmlElement && tabIndex && /^[+-]?\d+$/.test(tabIndex.trim()) && !inertOf(element) && !element.matches(':disabled')) {
      text += attribute('tabindex', tabIndex) + attribute('data-recued-tab-order', `index:${htmlElement.tabIndex}`);
    }
    const accessKey = canAct && !inert ? htmlElement?.accessKey?.trim() : undefined;
    if (accessKey && accessKey.length <= Math.min(32, limits.max_value_chars)) text += attribute('accesskey', accessKey);
    if (editingHost?.closest('[spellcheck]')) text += attribute('spellcheck', String(editingHost.spellcheck));
    if (editingHost === element) {
      const editStyle = style ??= styleOf(editingHost);
      const caret = editStyle.caretColor === 'rgba(0, 0, 0, 0)' ? 'transparent' : editStyle.caretColor;
      if (caret && caret !== 'auto' && caret !== editStyle.color && caret.length <= 96) {
        text += attribute('data-recued-caret-color', caret);
      }
    }
    if (editingHost === element && 'writingSuggestions' in editingHost) {
      const suggestions = editingHost.writingSuggestions;
      if (suggestions === 'false' || suggestions === 'true' && editingHost.hasAttribute('writingsuggestions')) {
        text += attribute('data-recued-writing-suggestions', suggestions);
      }
    }
    if (editingHost === element && editingHost.isContentEditable && 'virtualKeyboardPolicy' in editingHost) {
      const policy = editingHost.virtualKeyboardPolicy;
      if (policy === 'manual' || policy === 'auto' && editingHost.hasAttribute('virtualkeyboardpolicy')) {
        text += attribute('data-recued-virtual-keyboard-policy', policy);
      }
    }
    if (selectAllText && !inert) text += ' data-recued-select-all-text';
    // A document selector must reach this element rather than an earlier node
    // with the same id. Shadow-tree ids are absent from the document's lookup.
    const documentId = element.ownerDocument === document && element.id
      ? document.getElementById(element.id) : undefined;
    if (documentId !== undefined && documentId !== element) {
      text += ' data-recued-id-unaddressable';
    }
    if (canAct && !inert) {
      style ??= styleOf(element);
      if (style.pointerEvents === 'none') text += ' data-recued-pointer-events="none"';
      else if (/^(?:col|row|ew|ns|nwse|nesw|[ewns]|ne|nw|se|sw)-resize$/.test(style.cursor)) {
        text += attribute('data-recued-resize-cursor', style.cursor);
      } else if (/^(?:help|progress|wait|not-allowed|no-drop)$/.test(style.cursor)) {
        text += attribute('data-recued-cursor-hint', style.cursor);
      }
      if (isSvgLink(element) && /^(?:stroke|fill|visiblestroke|visiblefill|bounding-box)$/i.test(style.pointerEvents)) {
        text += attribute('data-recued-svg-pointer-events', style.pointerEvents.toLowerCase());
      }
      if (htmlElement?.autofocus) text += ' data-recued-autofocus="on"';
      if (element === focused && tag !== 'body' && tag !== 'html') {
        text += ' data-recued-focused' + attribute('data-recued-focus-visible', String(element.matches(':focus-visible')));
        const { outlineStyle, outlineWidth, outlineColor, outlineOffset } = style;
        if (outlineStyle !== 'none' && parseFloat(outlineWidth) > 0 && outlineColor !== 'transparent'
          && !/^rgba\(.*,\s*0\)$/.test(outlineColor) && /^-?\d{1,6}(?:\.\d{1,6})?px$/.test(outlineOffset)
          && parseFloat(outlineOffset) !== 0) {
          text += attribute('data-recued-focus-outline-offset', outlineOffset);
        }
      }
    }
    const scrollObservation = nativeScrollAttributes(element, style, { canAct, html: Boolean(htmlElement),
      inert: Boolean(inert), namedLayoutRegion, preserveStructure, role, editable: Boolean(editable), documentId });
    if (scrollObservation) {
      style = scrollObservation.style;
      text += scrollObservation.text;
    }
    text += passiveGridViewport(element, role, Boolean(canAct), Boolean(editable), style);
    const shortcuts = element.getAttribute('aria-keyshortcuts');
    if (shortcuts !== null && shortcuts.length <= limits.max_value_chars) text += attribute('aria-keyshortcuts', shortcuts);
    if (element.namespaceURI === 'http://www.w3.org/1999/xhtml' && formOwnerTags.includes(tag)) {
      const assigned = element.getAttribute('form');
      if (assigned !== null && assigned.length <= limits.max_value_chars) text += attribute('form', assigned);
      const owner = (element as HTMLInputElement).form;
      if (assigned !== null && owner === null) text += ' data-recued-unassigned-form';
      if (owner && (tag === 'select' || tag === 'input' && /^(?:checkbox|radio|date)$/.test((element as HTMLInputElement).type))
        && shown(owner) && !inertOf(owner) && !owner.closest('[data-recued-owner-surface]')) text += ' data-recued-native-form';
      // Preserve actual owners for neighboring fields when explicit assignments
      // make the visible grouping alone incomplete.
      if (owner && (assigned !== null || formHasExplicitControls(owner))) {
        const name = shown(owner) && !inertOf(owner) && !owner.closest('[data-recued-owner-surface]')
          ? labelledByName(owner) || said(owner.getAttribute('aria-label')) || said(owner.getAttribute('name'))
          : '';
        const ownerName = name || (assigned ?? owner.getAttribute('id'));
        if (ownerName && ownerName.length <= Math.min(160, limits.max_value_chars)) {
          text += attribute('data-recued-form-owner', ownerName);
        }
      }
    }
    if (tag === 'button' || tag === 'input') {
      const submitter = element as HTMLButtonElement | HTMLInputElement;
      const form = submitter.form;
      const action = element.getAttribute('formaction');
      const method = element.getAttribute('formmethod');
      const formMethod = form && Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'method')!.get!.call(form) as string;
      const methodName = (method === null ? formMethod : submitter.formMethod)?.toLowerCase();
      const submits = submitter.type === 'submit' || tag === 'input' && submitter.type === 'image';
      if (form && tag === 'button' && submitter.type !== element.getAttribute('type')?.toLowerCase()) {
        text += attribute('data-recued-button-type', submitter.type);
      }
      if (form && submits && submitter.matches(':default')) text += ' data-recued-default-submitter="true"';
      if (form && submits && (submitter.formNoValidate || Element.prototype.hasAttribute.call(form, 'novalidate'))) {
        text += ' data-recued-submit-validation="skip"';
      } else if (form && submits && canAct && !inert && !element.matches(':disabled')) {
        const blockers = hiddenBlockerCount(form);
        if (blockers > 0) text += attribute('data-recued-hidden-submit-blockers', `count-${blockers}`);
      }
      if (form && submits && methodName !== 'dialog' && !element.matches(':disabled') && !inertOf(element)) {
        if (!isProtected(element) && (submitter.type === 'image' || submitter.type === 'submit' && submitter.name)) {
          // Preserve the browser's default for an input with no value attribute
          // without firing a formdata event on the observed page.
          const owner = element.ownerDocument.createElement('form');
          const copy = element.ownerDocument.createElement(tag) as HTMLButtonElement | HTMLInputElement;
          copy.type = submitter.type;
          copy.name = submitter.name;
          if (element.hasAttribute('value')) copy.value = submitter.value;
          owner.append(copy);
          const entries = new FormData(owner, copy);
          if (copy.type === 'image') {
            const keys = JSON.stringify([...entries.keys()]);
            if (keys.length <= limits.max_value_chars) text += attribute('data-recued-image-submit-keys', keys);
          } else {
            const value = entries.get(copy.name);
            if (typeof value === 'string') {
              const entry = JSON.stringify([copy.name, value]);
              if (entry.length <= limits.max_value_chars) text += attribute('data-recued-submit-entry', entry);
            }
          }
        }
        const target = navigationTargetOf(form, element.getAttribute('formtarget'));
        const name = target ? capturedTargetName(target) : '';
        if (name) text += attribute('data-recued-submit-target', name);
        if (name === '_blank') {
          const rel = Element.prototype.getAttribute.call(form, 'rel')?.toLowerCase().split(/\s+/) ?? [];
          text += attribute('data-recued-submit-opener', openerRequest(rel));
        }
      }
      if (form && submits && methodName === 'post' && !element.matches(':disabled') && !inertOf(element)) {
        const override = element.hasAttribute('formenctype');
        if (override || form.hasAttribute('enctype')) {
          const encoding = override ? submitter.formEnctype
            : Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'enctype')!.get!.call(form) as string;
          text += attribute('data-recued-submit-encoding', encoding);
        }
      }
      if (submitter.type === 'submit' && methodName === 'dialog' && form?.closest('dialog')?.open
        && !element.matches(':disabled') && !isProtected(element)) {
        const value = element.getAttribute('value');
        if (value !== null && value.length <= limits.max_value_chars) text += attribute('data-recued-dialog-return', value);
      }
      if (form && submits) {
        const declaredRoute = action !== null || method !== null
          || Element.prototype.hasAttribute.call(form, 'action') || Element.prototype.hasAttribute.call(form, 'method');
        if (declaredRoute) {
          for (const [name, value] of [['formaction', action], ['formmethod', method]] as const) {
            if (value !== null && value.length <= limits.max_value_chars) text += attribute(name, value);
          }
        }
        const address = action === null
          ? Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'action')!.get!.call(form) as string
          : submitter.formAction;
        const url = resolveHref(address, form.baseURI);
        if (methodName !== 'dialog' && url && (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password) {
          if (url.search && canAct && !inert && !element.matches(':disabled')) {
            text += attribute('data-recued-submit-action-query', methodName === 'post' ? 'retain' : 'replace');
          }
          if (declaredRoute) {
            const origin = resolveHref(element.ownerDocument.URL)?.origin;
            const destination = url.origin === origin ? url.pathname + url.search : url.href;
            const route = `${methodName === 'post' ? 'POST' : 'GET'} ${destination}`;
            if (route.length <= limits.max_value_chars) text += attribute('data-recued-submit-route', route);
          }
        }
      }
    }
    text += invokerAttributes(element);
    if (canAct) text += interestAttributes(element);
    if (role === 'button' || !role && (tag === 'button' || tag === 'input'
      && /^(?:button|submit|reset|image)$/.test((element as HTMLInputElement).type))) {
      const pressed = element.getAttribute('aria-pressed')?.trim().toLowerCase();
      if (pressed === 'true' || pressed === 'false' || pressed === 'mixed') text += attribute('aria-pressed', pressed);
    }
    const nativeMeasure = tag === 'meter' || tag === 'progress';
    const nativeRange = tag === 'input' && ['range', 'number'].includes((element as HTMLInputElement).type);
    if (htmlElement && (tag === 'progress' || tag === 'input' && /^(?:checkbox|radio|range)$/.test((element as HTMLInputElement).type))) {
      const controlStyle = style ?? styleOf(element);
      const accent = controlStyle.accentColor;
      if (controlStyle.appearance === 'auto' && accent && accent !== 'auto' && accent.length <= limits.max_value_chars) {
        text += attribute('data-recued-native-accent', accent);
      }
    }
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
    if (htmlElement && (tag === 'time' || tag === 'ins' || tag === 'del')) {
      const datetime = (element as HTMLTimeElement | HTMLModElement).dateTime;
      // Preserve the authored value and offset. A clipped value could look like a different time.
      if (datetime && datetime.length <= limits.max_value_chars) text += attribute('datetime', datetime);
    }
    if (htmlElement && (tag === 'q' || tag === 'blockquote' || tag === 'ins' || tag === 'del')) {
      const cite = documentReferenceOf(element, htmlElement.getAttribute('cite') ?? '');
      if (cite) text += attribute(tag === 'ins' || tag === 'del' ? 'data-recued-edit-source' : 'data-recued-quote-source', cite);
    }
    if (htmlElement && tag === 'dfn') {
      const child = element.childElementCount === 1 ? element.firstElementChild : null;
      const abbreviation = child?.matches('abbr[title]') && [...element.childNodes].every(node =>
        node === child || node.nodeType === Node.COMMENT_NODE || node.nodeType === Node.TEXT_NODE && !node.nodeValue?.trim());
      const term = htmlElement.getAttribute('title') ?? (abbreviation ? child?.getAttribute('title') : undefined);
      if (term?.trim() && term.length <= limits.max_value_chars) text += attribute('data-recued-defined-term', term);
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
        text += attribute('data-recued-list-ordinal', String(ordinal.value));
        const marker = formatCounter(ordinal.value, ordinal.style);
        if (marker !== String(ordinal.value)) text += attribute('data-recued-list-marker', marker);
      }
    }
    if (mixed) text += ' aria-checked="mixed"';
    // Keep literal hrefs for CSS. Record the browser destination only where the document or frame
    // base changes it. An empty marker means the modeled link has no usable web destination.
    const written = tag === 'a' || tag === 'area' ? element.getAttribute('href') : null;
    const svgAnchor = isSvgLink(element);
    const legacy = svgAnchor ? element.getAttributeNS('http://www.w3.org/1999/xlink', 'href') : null;
    if (legacy !== null) text += attribute('xlink:href', legacy);
    const literal = written ?? legacy;
    if (literal !== null) {
      const target = svgAnchor ? element.target.animVal : navigationTargetOf(element);
      const targetName = target ? capturedTargetName(target) : '';
      if (target) text += attribute('data-recued-link-target', targetName);
      if (targetName && !targetName.startsWith('_') && !element.hasAttribute('download')) {
        const candidates = [...element.ownerDocument.getElementsByName(targetName)]
          .filter(node => /^(?:iframe|frame)$/.test(node.localName) && node.namespaceURI === 'http://www.w3.org/1999/xhtml');
        const frame = candidates.length === 1 ? candidates[0] : undefined;
        const title = frame && frame !== element && shown(frame) && !inertOf(frame) && !frame.closest('[data-recued-owner-surface]')
          ? frame.getAttribute('title')?.trim() : undefined;
        if (title && title.length <= Math.min(100, limits.max_value_chars)) text += attribute('data-recued-link-target-frame', title);
      }
      if (htmlElement && (tag === 'a' || tag === 'area')) {
        const protocol = resolveHref(literal, element.baseURI)?.protocol ?? '';
        if (/^(?:mailto|tel|sms):$/.test(protocol)) text += attribute('data-recued-contact-protocol', protocol);
        const authoredRel = element.getAttribute('rel');
        const rel = authoredRel?.toLowerCase().split(/\s+/) ?? [];
        if (authoredRel && authoredRel.length <= limits.max_value_chars && (rel.includes('next') || rel.includes('prev'))) {
          text += attribute('rel', authoredRel);
        }
        const noReferrer = rel.includes('noreferrer');
        if (targetName === '_blank' && !element.hasAttribute('download')) {
          text += attribute('data-recued-link-opener', openerRequest(rel));
        }
        const policy = noReferrer ? 'no-referrer' : (element as HTMLAnchorElement | HTMLAreaElement).referrerPolicy;
        if (referrerPolicyNames.test(policy)) {
          text += attribute('data-recued-link-referrer-policy', policy);
        } else if ((scope.selector !== undefined || scope.ref !== undefined || preserveStructure) && /^https?:$/.test(protocol)) {
          const declared = documentReferrerOf(element.ownerDocument);
          if (declared) text += attribute('data-recued-document-referrer-policy', declared);
        }
        const pings = /^https?:$/.test(protocol) && !element.hasAttribute('download')
          ? element.getAttribute('ping')?.trim().split(/[\t\n\f\r ]+/) : undefined;
        if (pings && pings.length <= 32) {
          const count = pings.filter(ping => ping && /^https?:$/.test(resolveHref(ping, element.baseURI)?.protocol ?? '')).length;
          if (count > 0) text += attribute('data-recued-link-audit-count', `count-${count}`);
        }
        if (tag === 'a') {
          const destinationLanguage = (element as HTMLAnchorElement).hreflang;
          if (captureLanguage(destinationLanguage)) text += attribute('hreflang', destinationLanguage);
          const mediaType = (element as HTMLAnchorElement).type.trim().toLowerCase();
          if (/^[a-z\d][a-z\d.+_-]{0,62}\/[a-z\d][a-z\d.+_-]{0,62}$/.test(mediaType)) {
            text += attribute('data-recued-link-media-type', mediaType);
          }
        }
      }
      if (!target || targetName === '_self') {
        const fragment = fragmentTargetOf(element, svgAnchor ? element.href.animVal : literal);
        if (fragment === 'reveal' || fragment === 'top' || fragment === 'text') {
          if (!element.hasAttribute('download')) text += attribute(`data-recued-fragment-${fragment}`, 'true');
        } else if (fragment !== undefined) text += attribute('data-recued-fragment-target', fragment);
      }
    }
    if (/^h[1-6]$/.test(tag) || role === 'heading') {
      const name = fragmentHeadingName(element);
      if (name !== undefined) text += attribute('data-recued-fragment-name', name);
    }
    text += linkDestinationAttributes(element, written, literal);
    if (imageSource) {
      if (imageDrag && !inert && !explicitDrag) text += ' data-recued-native-image-drag';
      const path = imageSource.origin === location.origin && !imageSource.pathname.startsWith('//')
        ? imageSource.pathname + imageSource.search + imageSource.hash : imageSource.href;
      // Keep the selected, loaded URL whole, including any query from srcset or picture.
      if (path.length <= limits.max_value_chars) text += attribute('data-recued-current-src', path);
    }
    const names = [...element.classList].filter(name => name.length >= 3 && !/[\d:[]/.test(name)).slice(0, 3);
    if (names.length > 0) text += attribute('class', names.join(' '));
    if (element.matches(':disabled')) {
      if (htmlElement && ['button', 'input', 'select', 'textarea'].includes(tag)
        && !(htmlElement as HTMLInputElement).disabled && element.closest('fieldset[disabled]')) {
        text += ' data-recued-disabled-source="fieldset"';
      }
      text += ' disabled';
    }
    if (tag === 'select') {
      const list = element as HTMLSelectElement;
      if (list.multiple) text += ' multiple';
      if (list.size > 0) text += attribute('size', String(list.size));
      if ((list.multiple || list.size > 1) && (style ?? styleOf(list)).appearance === 'auto') {
        // Chrome defaults to four rows in a native multiple-select listbox.
        text += attribute('data-recued-select-rows', 'rows-' + (list.size || 4));
      }
      const first = list.options[0];
      if (list.willValidate && list.required && !list.multiple && list.size <= 1 && list.validity.valueMissing
        && first?.selected && first.parentElement === list && first.value === '') {
        text += ' data-recued-select-placeholder-shown="true"';
      }
      const reset = selectResetLabels(list);
      if (reset !== undefined) {
        const labels = JSON.stringify(reset);
        if (labels.length <= limits.max_value_chars) text += attribute('data-recued-select-reset-labels', labels);
      }
    }
    if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      const field = element as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      if (tag === 'input' && field.type === 'time' && !isProtected(field)) {
        const time = field as HTMLInputElement;
        if (time.min && time.max) {
          const check = time.ownerDocument.createElement('input');
          check.type = 'time';
          check.value = time.min;
          const lower = check.valueAsNumber;
          check.value = time.max;
          if (lower > check.valueAsNumber) text += ' data-recued-time-wrap="true"';
        }
      }
      if (htmlElement && tag !== 'select' && element.hasAttribute('placeholder') && !isProtected(field)) {
        text += attribute('data-recued-placeholder-shown', String(element.matches(':placeholder-shown')));
      }
      const dirname = field.getAttribute('dirname');
      if (dirname && dirname.length <= limits.max_value_chars && field.namespaceURI === 'http://www.w3.org/1999/xhtml'
        && formDirectionField(field)) {
        text += attribute('dirname', dirname);
        const direction = field.getAttribute('dir');
        if (direction && /^(?:ltr|rtl|auto)$/i.test(direction)) text += attribute('dir', direction);
        // Form submission uses semantic directionality, which CSS can paint differently.
        if (field.form && field.name && !field.matches(':disabled') && !field.closest('datalist')
          && !isProtected(field) && CSS.supports('selector(:dir(rtl))')) {
          text += attribute('data-recued-submitted-direction', field.matches(':dir(rtl)') ? 'rtl' : 'ltr');
        }
      }
      if (tag === 'input' && /^(?:checkbox|radio)$/.test(field.type) && !isProtected(field) && !inertOf(field)
        && (style ??= styleOf(field)).appearance === 'none') {
        text += ' data-recued-native-appearance="none"';
      }
      if (field.required) text += ' required';
      if ('readOnly' in field && field.readOnly) text += ' readonly';
      if (field.form && field.name && !isProtected(field) && !field.closest('datalist')) {
        const selected = tag === 'select' ? (field as HTMLSelectElement).selectedOptions : undefined;
        const showSubmission = selected ? selected.length <= 32 && (selected.length === 0 || field.matches(':disabled')
          || Array.from(selected).some(option => option.matches(':disabled') || !option.value || option.value !== option.label))
          : tag === 'input' && mixed && field.type === 'checkbox';
        if (showSubmission) {
          // This preview covers only the observed control. A scoped form read
          // can also return contributions from other controls of the same name.
          const capture = captureFormData([field]).form_data;
          const values = JSON.stringify(capture.entries.map(entry => entry.value));
          if (capture.complete && values.length <= limits.max_value_chars) text += attribute('data-recued-native-form-entries', values);
        }
      }
      const textInput = tag === 'input' && /^(?:text|search|tel|url|email|password)$/.test(field.type);
      if (textInput && field.hasAttribute('size') && !isProtected(field)) {
        text += attribute('data-recued-native-input-size', String((field as HTMLInputElement).size));
      }
      if ((textInput || tag === 'textarea') && !isProtected(field)) {
        style ??= styleOf(field);
        if (style.getPropertyValue('field-sizing') === 'content') text += ' data-recued-field-sizing="content"';
      }
      if (tag === 'input' && field.type === 'search' && 'incremental' in field && field.incremental === true) {
        text += ' incremental';
      }
      if (tag === 'input' && field.type === 'radio' && !field.required && field.name && field.willValidate
        && belongsToRequiredRadioGroup(field as HTMLInputElement)) {
        text += ' data-recued-radio-required-group="true"';
      }
      if ((textInput || tag === 'textarea') && !isProtected(field)) {
        const declared = field.getAttribute('autocomplete')?.trim().toLowerCase();
        const owner = field.form && Element.prototype.getAttribute.call(field.form, 'autocomplete')?.trim().toLowerCase();
        if (declared === 'off' || !declared && owner === 'off') text += ' data-recued-autocomplete="off"';
      }
      if ((textInput || tag === 'textarea' || tag === 'select') && !isProtected(field)) {
        const purpose = field.autocomplete?.trim().toLowerCase().replace(/\s+/g, ' ') ?? '';
        const address = /^(?:(section-\S+) )?((?:(?:billing|shipping) )?(?:street-address|address-line[123]|address-level[1-4]|country(?:-name)?|postal-code))$/
          .exec(purpose);
        const autofill = address ?? /^(?:(section-\S+) )?((?:(?:billing|shipping) )?(?:home|work|mobile|fax|pager) (?:email|impp|tel(?:-(?:country-code|national|area-code|local(?:-prefix|-suffix)?|extension))?))$/
          .exec(purpose);
        if (autofill?.[2]) {
          text += attribute(address ? 'data-recued-autofill-address' : 'data-recued-autofill-contact', autofill[2]);
          const section = autofill[1];
          if (section && /^section-[a-z\d_-]{1,56}$/.test(section)) text += attribute('data-recued-autofill-section', section);
        }
      }
      if ((tag === 'textarea' || tag === 'input' && /^(?:text|search)$/.test(field.type)) && !isProtected(field)) {
        const capitalization = field.autocapitalize;
        if (/^(?:none|sentences|words|characters)$/.test(capitalization)) {
          text += attribute('data-recued-autocapitalize', capitalization);
        }
      }
      if (tag === 'textarea') {
        style ??= styleOf(field);
        const { resize } = style;
        if (resize === 'none' || !/^(?:visible|clip)$/.test(style.overflowX)) {
          const axis = resizeAxis(style);
          if (/^(?:none|horizontal|vertical|both)$/.test(axis)) text += attribute('data-recued-resize-axis', axis);
          if ((axis === 'horizontal' || axis === 'both') && /^\d{1,8}(?:\.\d{1,6})?px$/.test(style.maxWidth)) {
            text += attribute('data-recued-resize-max-width', style.maxWidth);
          }
          if ((axis === 'vertical' || axis === 'both') && /^\d{1,8}(?:\.\d{1,6})?px$/.test(style.maxHeight)) {
            text += attribute('data-recued-resize-max-height', style.maxHeight);
          }
        }
      }
      if ((tag === 'textarea' || textInput) && field.form && !isProtected(field) && !field.closest('datalist')) {
        const textField = field as HTMLTextAreaElement | HTMLInputElement;
        if (textField.defaultValue !== textField.value && textField.defaultValue.length <= limits.max_value_chars) {
          // Ask a plain detached control to apply the native value sanitization without resetting the page.
          const control = tag === 'textarea' ? field.ownerDocument.createElement('textarea') : field.ownerDocument.createElement('input');
          if (control.localName === 'input') {
            const input = control as HTMLInputElement;
            input.type = field.type;
            input.multiple = (field as HTMLInputElement).multiple;
          }
          control.value = textField.defaultValue;
          if (control.value !== textField.value) text += attribute('data-recued-reset-value', control.value);
        }
      }
      if (tag === 'textarea') {
        const area = field as HTMLTextAreaElement;
        if (area.wrap.toLowerCase() === 'hard') text += ' wrap="hard"' + attribute('cols', String(area.cols));
        if ((style ?? styleOf(area)).getPropertyValue('text-wrap-mode') === 'nowrap') {
          text += ' data-recued-textarea-wrap-mode="nowrap"';
        }
        if (preserveStructure || area.hasAttribute('rows') || area.hasAttribute('cols')) {
          text += attribute('data-recued-textarea-size', 'rows-' + area.rows + '-cols-' + area.cols);
        }
      }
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
        if (!isProtected(field) && !inertOf(field) && !field.validity.valid) {
          if (field.matches(':user-invalid')) text += ' data-recued-user-invalid="true"';
          const validity = field.validity;
          const reasons = [
            validity.badInput && 'bad-input',
            validity.typeMismatch && 'type-mismatch',
            validity.patternMismatch && 'pattern-mismatch',
            validity.rangeUnderflow && 'range-underflow',
            validity.rangeOverflow && 'range-overflow',
            validity.stepMismatch && 'step-mismatch',
            validity.tooShort && 'too-short',
            validity.tooLong && 'too-long',
            validity.customError && 'custom-error',
          ].filter(Boolean);
          if (reasons.length) text += attribute('data-recued-invalid-reasons', reasons.join(' '));
        }
      }
    }
    // Slice U — a dialog shown as a modal one: nothing behind it can be used until it closes.
    if (tag === 'dialog' && element.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      const dialog = element as HTMLDialogElement & { closedBy?: string };
      const policy = dialog.closedBy;
      if (dialog.open && (policy === 'any' || policy === 'closerequest' || policy === 'none')) text += attribute('closedby', policy);
      if (dialog.matches(':modal')) {
        text += ' modal';
        if (dialog === focusedModal) text += ' data-recued-focused-modal';
      }
    }
    // 2026-11-22 — what covers the page though the page marks it hidden (`covers`): only the Bridge writes it.
    if (covers.has(element)) text += ' data-recued-cover';
    if ((tag === 'meter' || tag === 'progress') && element.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      if (tag === 'meter') {
        const meter = element as HTMLMeterElement;
        for (const key of ['value', 'min', 'max'] as const) text += attribute(key, String(meter[key]));
        if (meter.hasAttribute('low') || meter.hasAttribute('high') || meter.hasAttribute('optimum')) {
          for (const key of ['low', 'high', 'optimum'] as const) text += attribute(key, String(meter[key]));
          const { value, low, high, optimum } = meter;
          let band = 'optimum';
          if (optimum < low && value > low) band = value > high ? 'even-less-good' : 'suboptimum';
          else if (optimum > high && value < high) band = value < low ? 'even-less-good' : 'suboptimum';
          else if (optimum >= low && optimum <= high && (value < low || value > high)) band = 'suboptimum';
          text += attribute('data-recued-meter-band', band);
        }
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
      if ((field.type === 'week' || field.type === 'month') && !isProtected(element)) {
        const parsed = field.valueAsDate;
        if (parsed && Number.isFinite(parsed.getTime())) text += attribute('data-recued-period-start', parsed.toISOString().split('T')[0]!);
      }
      if (field.multiple && (field.type === 'email' || field.type === 'file')) text += ' multiple';
      if (field.type === 'file') {
        if (field.webkitdirectory) text += ' webkitdirectory';
        const accept = field.getAttribute('accept');
        if (accept !== null && accept.length <= limits.max_value_chars) text += attribute('accept', accept);
        const capture = field.getAttribute('capture')?.toLowerCase();
        if (capture === 'user' || capture === 'environment') text += attribute('data-recued-file-capture', capture);
        const files = field.files;
        if (files != null && !isProtected(element)) {
          const captions = limits.native_file_picker_captions;
          if (captions) {
            text += attribute('data-recued-file-button', field.multiple ? captions.multiple : captions.single);
            if (files.length === 0) text += attribute('data-recued-file-empty', captions.empty);
          }
          const names: string[] = [];
          const metadata: string[] = [];
          let chars = 2;
          let metadataChars = 2;
          for (const file of files) {
            if (file.name.length + 2 > limits.max_value_chars - chars) break;
            const name = JSON.stringify(file.name);
            chars += name.length + (names.length ? 1 : 0);
            if (chars > limits.max_value_chars) break;
            names.push(name);
            if (metadata.length < 8 && metadata.length === names.length - 1) {
              const details = JSON.stringify({ name: file.name, size: file.size, type: file.type, lastModified: file.lastModified });
              metadataChars += details.length + (metadata.length ? 1 : 0);
              if (metadataChars <= limits.max_value_chars) metadata.push(details);
            }
          }
          text += attribute('data-recued-file-count', String(files.length));
          if (limits.max_value_chars >= 2) text += attribute('data-recued-file-names', `[${names.join(',')}]`);
          if (metadata.length) text += attribute('data-recued-file-metadata', '[' + metadata.join(',') + ']');
        }
      } else if (field.type === 'checkbox' || field.type === 'radio') {
        if (field.checked) text += ' checked';
        if (field.hasAttribute('aria-checked')) {
          text += attribute('data-recued-native-check-state',
            field.type === 'checkbox' && field.indeterminate ? 'mixed' : String(field.checked));
        }
        if (field.form && !isProtected(field)) {
          const reset = formResetChecked(field, field.form);
          if (reset !== field.checked) text += attribute('data-recued-reset-checked', String(reset));
        }
        // D-402 slice G — what the box sends, as the page wrote it, which tells boxes of one name apart
        // (`checkboxes[]`, `cb1` to `cb3`) for a selector that finds one alone. Never `.value`, which
        // reads "on" for a box the page gave no value.
        const sent = element.getAttribute('value');
        if (sent !== null && sent.length <= 200) text += attribute('value', sent);
      } else if (field.value !== '' && !isProtected(element)) {
        text += attribute('value', field.value);
      } else if (field.value !== '' && (globalThis as PageInteractionWorld).recuedTypedSecrets?.has(element)) {
        text += attribute('value', '•••');
      }
      if (field.type === 'range') {
        text += rangeDescription(field as HTMLInputElement, style ?? styleOf(field));
      } else if (['number', 'date', 'datetime-local', 'time', 'month', 'week'].includes(field.type)) {
        const parser = element.ownerDocument.createElement('input');
        parser.type = field.type;
        let minimum: string | undefined;
        for (const key of ['min', 'max'] as const) {
          parser.value = field[key];
          if (Number.isFinite(parser.valueAsNumber)) {
            if (key === 'min') minimum = parser.value;
            text += attribute(key, parser.value);
          }
        }
        parser.type = 'number';
        parser.value = field.step;
        const step = parser.valueAsNumber;
        const anyStep = field.step.toLowerCase() === 'any';
        if (anyStep) text += attribute('step', 'any');
        else if (Number.isFinite(step) && step > 0) text += attribute('step', String(step));
        const calendar = calendarStepBases.get(field.type);
        const effectiveStep = Number.isFinite(step) && step > 0 ? step : calendar?.defaultStep;
        if (calendar && !anyStep && effectiveStep !== undefined && effectiveStep > 1 && !isProtected(field)) {
          // The live value can change without changing the native step base.
          parser.type = field.type;
          parser.value = minimum ?? field.defaultValue;
          const base = parser.value || calendar.initial;
          if (calendar.format.test(base)) text += attribute('data-recued-' + field.type + '-step-base', base);
        }
        if (field.type === 'number' && minimum === undefined && !anyStep && !isProtected(field)) {
          // Without a valid min, the authored default value sets the native step base.
          parser.value = field.defaultValue;
          const base = parser.valueAsNumber;
          if (Number.isFinite(base) && base !== 0) {
            const increment = Number.isFinite(step) && step > 0 ? step : 1;
            text += attribute('data-recued-step-alignment', `base=${base} step=${increment}`);
            if (field.value !== '' && field.validity.stepMismatch) {
              // Preview the browser's next aligned values on a detached input.
              parser.defaultValue = field.defaultValue;
              parser.max = field.max;
              parser.step = String(increment);
              const nearby: string[] = [];
              for (const adjustment of [-1, 1]) {
                parser.value = field.value;
                parser.stepUp(adjustment);
                if (parser.value && parser.value !== field.value && parser.validity.valid) nearby.push(parser.value);
              }
              if (nearby.length) text += attribute('data-recued-step-neighbors', `values:${nearby.join(', ')}`);
            }
          }
        }
      }
      const list = field.list;
      if (list && !isProtected(element) && !element.matches(':disabled, [readonly]') && !ariaExcluded(list)) {
        // A range list contributes numeric tick marks through the native bounds and step.
        // Other input types keep their authored suggestion labels and values.
        const range = field.type === 'range' ? element.ownerDocument.createElement('input') : undefined;
        if (range) {
          // A customized input's clone can run its author-defined constructor.
          range.type = 'range';
          for (const key of ['min', 'max', 'step', 'value'] as const) {
            const constraint = field.getAttribute(key);
            if (constraint !== null) range.setAttribute(key, constraint);
          }
        }
        const number = range ? element.ownerDocument.createElement('input') : undefined;
        if (number) number.type = 'number';
        const choices: string[] = [];
        const ticks = new Set<number>();
        let chars = 2;
        let inspected = 0;
        let incomplete = false;
        for (const option of list.options) {
          if (++inspected > limits.max_value_chars) { incomplete = true; break; }
          const value = option.value;
          if (value === '' || option.matches(':disabled, [hidden]') || ariaExcluded(option)) continue;
          const style = (option.ownerDocument.defaultView ?? window).getComputedStyle(option);
          if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') continue;
          let entry: string;
          let tick: number | undefined;
          if (range && number) {
            number.value = value;
            tick = number.valueAsNumber;
            if (!Number.isFinite(tick) || ticks.has(tick)) continue;
            range.value = value;
            if (range.valueAsNumber !== tick) continue;
            entry = JSON.stringify(String(tick));
          } else {
            const label = option.label;
            if (value.length + label.length > limits.max_value_chars) { incomplete = true; continue; }
            entry = JSON.stringify([label, value]);
          }
          const length = entry.length + (choices.length ? 1 : 0);
          if (chars + length > limits.max_value_chars) { incomplete = true; break; }
          choices.push(entry);
          if (tick !== undefined) ticks.add(tick);
          chars += length;
        }
        if (choices.length || incomplete) {
          const evidence = range ? 'data-recued-range-ticks' : 'data-recued-suggestions';
          const captured = range ? JSON.stringify([...ticks].sort((a, b) => a - b).map(String)) : `[${choices.join(',')}]`;
          text += attribute('list', list.id) + attribute(evidence, captured);
          if (incomplete) text += ' ' + evidence + '-incomplete';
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
    if (documentSelection !== undefined && (element === root || element === documentSelection.source)) {
      text += attribute('data-recued-selected-text', documentSelection.text);
      if (element === documentSelection.source) text += ' data-recued-drag-selection';
    }
    const nativeLabel = nativeLabelOf(element);
    // Record the binding before tree flattening, including an empty name.
    if (nativeLabel !== undefined) text += attribute('data-recued-native-label', nativeLabel || delegatedLabel);
    if (tag === 'output' && element.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      const output = element as HTMLOutputElement;
      if (/^(?:block|flow-root|grid|flex|table)$/.test((style ??= styleOf(element)).display)) text += ' data-recued-block-output';
      const sources = outputSourcesOf(output);
      if (sources) text += attribute('data-recued-output-sources', sources);
      if (output.form && output.defaultValue !== output.value && output.defaultValue.length <= limits.max_value_chars) {
        text += attribute('data-recued-output-reset-value', output.defaultValue);
      }
    }
    return `${text}${selectorRootMarker(element, canAct, inert)}>`;
  };

  /** A child whose DOM is readable in the current document world. */
  const inlineDocument = (inner: Document, tag: string, open: string) => {
    if (inner.documentElement?.hasAttribute('data-recued-owner-surface')) {
      // Keep its sibling slot without any owner-client content or identity.
      if (preserveStructure) {
        const placeholder = `<${tag} data-recued-structural-only data-recued-structure-incomplete></${tag}>`;
        if (fits(placeholder)) write(placeholder); else truncated = true;
      }
      return false;
    }
    if (tag === 'iframe') {
      const scroll = inner.scrollingElement;
      const allowsScroll = (element: Element | null) => element === null || !/^(hidden|clip)$/.test(styleOf(element).overflowY);
      if (scroll && scroll.clientHeight > 0 && scroll.scrollHeight > scroll.clientHeight + 1
        && allowsScroll(inner.documentElement) && allowsScroll(inner.body)) {
        open += ' data-recued-frame-vertical-scroll="true"';
      }
    }
    const close = `</${tag}>`;
    if (!fits(`${open}>${close}`)) { truncated = true; return false; }
    const mark = out.length;
    write(`${open}>`);
    owed += close.length;
    const body = inner.body ?? inner.documentElement;
    if (body) walk(body);
    owed -= close.length;
    const captured = out.length > mark + 1;
    if (truncated && !captured) {
      out.length = mark;
      length -= open.length + 1;
      return false;
    }
    write(close);
    return captured;
  };

  const objectDocument = (owner: HTMLObjectElement): Document | undefined => {
    try {
      const inner = owner.contentDocument;
      const view = inner?.defaultView;
      if (inner && (inner.contentType === 'text/html' || inner.contentType === 'image/svg+xml') && view?.frameElement === owner
        && view.origin === window.origin && /^https?:/.test(inner.URL)) return inner;
    } catch { /* Only the live same-origin document is readable. */ }
    return undefined;
  };
  const embedDocument = (owner: HTMLEmbedElement): EmbeddedFrameSlot | undefined => {
    try {
      const child = owner.getSVGDocument()?.defaultView ?? world.recuedEmbedWindows?.get(owner)?.deref();
      if (child?.frameElement !== owner || child.origin !== window.origin) return;
      const inner = child.document;
      if ((inner.contentType === 'image/svg+xml' || inner.contentType === 'text/html') && /^https?:/i.test(inner.URL)
        && !inner.documentElement?.hasAttribute('data-recued-owner-surface')) {
        return { element: owner, child, src: owner.src, parent: owner.ownerDocument, document: inner, url: inner.URL };
      }
    } catch { /* The document is outside the owner's readable origin. */ }
  };
  const objectShowsFallback = (owner: Element): boolean => {
    if (!shown(owner)) return false;
    return [...owner.childNodes].some(node => {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const child = node as Element;
        return shown(child) && [...child.getClientRects()].some(rect => rect.width > 0 && rect.height > 0);
      }
      if (node.nodeType !== Node.TEXT_NODE || !node.nodeValue?.trim()) return false;
      const text = owner.ownerDocument.createRange();
      text.selectNodeContents(node);
      return [...text.getClientRects()].some(rect => rect.width > 0 && rect.height > 0);
    });
  };

  const out: string[] = [];
  const completeOpenings = new WeakMap<Element, number>();
  const focusgroupAttributes = (element: Element): string => {
    if (!element.hasAttribute('focusgroup') && !element.hasAttribute('focusgroupstart')) return '';
    const native = element as Element & { focusGroup?: DOMTokenList; focusGroupStart?: boolean };
    const tokens = native.focusGroup ? [...native.focusGroup] : [];
    const behavior = tokens.includes('none') ? 'none'
      : tokens.find(token => /^(?:toolbar|tablist|radiogroup|listbox|menu|menubar)$/.test(token));
    if (behavior && !native.focusGroup?.supports(behavior)) return '';
    const modifiers = behavior && behavior !== 'none'
      ? tokens.filter(token => /^(?:inline|block|wrap|nowrap|nomemory)$/.test(token) && native.focusGroup!.supports(token)) : [];
    return (behavior ? attribute('data-recued-native-focusgroup', [behavior, ...modifiers].join(' ')) : '')
      + (native.focusGroupStart === true ? ' data-recued-focusgroup-start' : '');
  };
  const readingFlows = new WeakMap<Element, string>();
  const readingFlowFor = (element: Element, computed?: CSSStyleDeclaration): string => {
    const saved = readingFlows.get(element);
    if (saved !== undefined) return saved;
    const style = computed ?? styleOf(element);
    const flow = style.getPropertyValue('reading-flow');
    const applicable = flow === 'source-order'
      && /^(?:block|inline-block|flow-root|(?:inline-)?(?:flex|grid|table)|table-(?:cell|caption)|(?:flow-root |inline flow-root )?list-item)$/.test(style.display)
      || (flow === 'flex-visual' || flow === 'flex-flow') && /^(?:inline-)?flex$/.test(style.display)
      || /^grid-(?:rows|columns|order)$/.test(flow) && /^(?:inline-)?grid$/.test(style.display);
    const result = style.display === 'contents' ? 'contents' : applicable ? flow : '';
    readingFlows.set(element, result);
    return result;
  };
  const readingFlowAttributes = (element: Element, style: CSSStyleDeclaration): string => {
    const flow = readingFlowFor(element, style);
    let attrs = flow && flow !== 'contents' && element.childElementCount ? attribute('data-recued-css-reading-flow', flow) : '';
    if (attrs && flow === 'flex-flow') attrs += attribute('data-recued-css-reading-flex-direction', style.flexDirection);
    let parentFlow = '';
    for (let owner = above(element); owner; owner = above(owner)) {
      const mode = readingFlowFor(owner);
      if (mode === 'contents') continue;
      parentFlow = mode;
      break;
    }
    if (parentFlow) {
      const rank = style.getPropertyValue('reading-order');
      if (/^-?[1-9]\d{0,9}$/.test(rank)) attrs += attribute('data-recued-css-reading-order', 'rank:' + rank);
      if (flow === 'contents' && element.childElementCount) attrs += ' data-recued-css-reading-subgroup';
      if (element.hasAttribute('tabindex') && (element as HTMLElement | SVGElement).tabIndex > 0) {
        attrs += ' data-recued-css-reading-tabindex-override';
      }
    }
    if (parentFlow && flow !== 'contents' && !/^(?:absolute|fixed)$/.test(style.position)) {
      if ((parentFlow.startsWith('flex-') || parentFlow === 'grid-order') && /^-?[1-9]\d{0,9}$/.test(style.order)) {
        attrs += attribute('data-recued-css-reading-layout-order', 'rank:' + style.order);
      }
      if ((parentFlow === 'grid-rows' || parentFlow === 'grid-columns')
        && /^[1-9]\d{0,4}$/.test(style.gridRowStart) && /^[1-9]\d{0,4}$/.test(style.gridColumnStart)
        && !/^[-\d]/.test(style.gridRowEnd) && !/^[-\d]/.test(style.gridColumnEnd)) {
        attrs += attribute('data-recued-css-reading-grid-position', style.gridRowStart + ',' + style.gridColumnStart);
      }
    }
    return attrs && !inertOf(element) ? attrs : '';
  };
  const detailsSources: Array<{ source: Element; index: number }> = [];
  const regionControllers: Array<{ source: Element; index: number }> = [];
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
  // Only CSS collapsible spaces are replaceable. Nonbreaking spaces are rendered text.
  const hasRenderedText = (text: string) => /[^ \t\n\r\f]/.test(text);
  const writeText = (raw: string, keepWhitespace = false, whiteSpace: WhiteSpace = 'collapse') => {
    if (raw === '' || whiteSpace === 'collapse' && !keepWhitespace && !hasRenderedText(raw)) return;
    const lines = whiteSpace === 'collapse' ? raw : raw.replace(/\r\n?/g, '\n');
    const value = whiteSpace === 'preserve' ? lines : whiteSpace === 'preserve-spaces' ? lines.replace(/[\n\t]/g, ' ')
      : whiteSpace === 'preserve-breaks' ? lines.replace(/[ \t]*\n[ \t]*/g, '\n').replace(/[ \t]+/g, ' ')
        : lines.replace(/[ \t\n\r\f]+/g, ' ');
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
  const cssImageList = (value: string, separator: ',' | ' ' = ',', maxItems = 8): string[] => {
    if (value.length > 65_536) return [];
    const layers: string[] = [];
    let depth = 0, start = 0, quote = '';
    for (let index = 0; index < value.length; index++) {
      const char = value[index];
      if (char === '\\') { index++; continue; }
      if (quote) {
        if (char === quote) quote = '';
        continue;
      }
      if (char === '"' || char === "'") quote = char;
      else if (char === '(') depth++;
      else if (char === ')') depth--;
      else if (char === separator && depth === 0) {
        layers.push(value.slice(start, index).trim());
        if (layers.length === maxItems) return [];
        start = index + 1;
      }
      if (depth < 0) return [];
    }
    return depth || quote ? [] : [...layers, value.slice(start).trim()];
  };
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
  type CounterStyleCache = WeakMap<Document, Map<string, CSSCounterStyleRule | null> | null>;
  const counterRules: CounterStyleCache = new WeakMap();
  const counterStyleRules = (element: Element, cache = counterRules): Map<string, CSSCounterStyleRule | null> | null => {
    const doc = element.ownerDocument;
    if (element.getRootNode() !== doc) return null;
    const cached = cache.get(doc);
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
      cache.set(doc, rules);
      return rules;
    } catch {
      // An unreadable stylesheet can redefine a named style in this scope.
      cache.set(doc, null);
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
  const generatedAlternative = (content: string): string | undefined => {
    if (content.length > 65_536 || !content.includes(' / ')) return;
    // CSSOM quotes strings and image URLs. A slash inside one of them or
    // inside a function is part of the painted content.
    let depth = 0;
    for (const token of content.matchAll(/"(?:[^"\\]|\\.)*"|\\(?:[\da-f]{1,6} ?|.)|[()]| \/ /gi)) {
      if (token[0] === '(') depth++;
      else if (token[0] === ')') depth--;
      else if (token[0] === ' / ' && depth === 0) return content.slice(token.index + 3);
    }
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
  const renderedCounter = (element: Element, part: GeneratedCounter, values?: Array<number | null>,
    styleRules?: CounterStyleCache): string | undefined => {
    if (!values) return undefined;
    const predefined = predefinedCounterStyle.test(part.style);
    const rules = predefined ? null : counterStyleRules(element, styleRules);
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
  const counterContainment = (style: CSSStyleDeclaration) => /(?:^| )(?:style|content|strict)(?: |$)/.test(style.contain)
    || style.contentVisibility === 'auto' || style.contentVisibility === 'hidden';
  const hasCounterDirectives = (style: CSSStyleDeclaration) =>
    [style.counterReset, style.counterIncrement, style.counterSet].some(value => value && value !== 'none');
  const walkCounterTree = (doc: Document, readings?: CounterReadings, stopAt?: Element) => {
    let position: {
      context: CounterContext; siblings: CounterScope; style: CSSStyleDeclaration; beforeGroup?: CSSStyleDeclaration;
    } | undefined;
    const view = doc.defaultView ?? window;
    const record = (node: Element, part: GeneratedPseudo, context: CounterContext, siblings: CounterScope) => {
      const style = view.getComputedStyle(node, part);
      if (style.display === 'none' || style.content === 'none' || (part !== '::marker' && style.content === 'normal')) return;
      const nested = applyCounters(style, context, siblings);
      if (readings && /\bcounters?\(/.test(style.content)) {
        const parts = generatedParts(style.content) ?? [];
        const alternative = generatedAlternative(style.content);
        const namedParts = alternative === undefined ? [] : generatedParts(alternative) ?? [];
        const values: CounterSnapshot = new Map();
        for (const token of [...parts, ...namedParts]) {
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
      let beforeGroup: CSSStyleDeclaration | undefined;
      if (stopAt && !contents && scrollContainer(style) && markerGroup(style)
        && (node !== stopAt || style.getPropertyValue('scroll-marker-group').trim().startsWith('before'))) {
        const group = view.getComputedStyle(node, '::scroll-marker-group');
        if (!['none', 'contents'].includes(group.display) && hasCounterDirectives(group)) {
          // A different scroller's generated group can be visited in a
          // different counter scope during layout attachment and updates.
          if (node !== stopAt) return false;
          beforeGroup = group;
        }
      }
      if (node === stopAt) {
        if (style.display.split(' ').includes('list-item')
          && hasCounterDirectives(view.getComputedStyle(node, '::marker'))) return false;
        position = { context, siblings, style, beforeGroup };
        return false;
      }
      const nested = applyCounters(style, context, siblings, node);
      if (!replaced.has(node.localName)) {
        const contained = !contents && counterContainment(style);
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
    return position;
  };
  const counterValues = (element: Element, pseudo: GeneratedPseudo): CounterSnapshot | undefined => {
    const doc = element.ownerDocument;
    let readings = counterScans.get(doc);
    if (readings === undefined) {
      readings = new WeakMap();
      counterScans.set(doc, readings);
      walkCounterTree(doc, readings);
    }
    return readings.get(element)?.[pseudo];
  };
  const scrollButtonCounterScopes = (host: Element) => {
    const position = walkCounterTree(host.ownerDocument, undefined, host);
    if (!position) return;
    const { context, siblings, style, beforeGroup } = position;
    if (beforeGroup) {
      // The before group precedes the button in both traversals. A host
      // directive or style boundary can change which scope the group updates.
      if (hasCounterDirectives(style) || counterContainment(style) || style.display.split(' ').includes('list-item')) return;
      restoreCounters(applyCounters(beforeGroup, context, siblings), context);
    }
    const snapshot = ({ context }: typeof position): CounterSnapshot => {
      const counters: CounterSnapshot = new Map();
      for (let at: CounterContext | undefined = context; at !== undefined; at = at.outer) {
        for (const name of at.counters.keys()) if (!counters.has(name)) {
          counters.set(name, valuesOfCounter(context, name));
        }
      }
      return counters;
    };
    // Layout attaches scroll buttons before their host. Chromium's counter
    // update walks them after entering the host. Require the same name from both.
    const before = snapshot(position);
    applyCounters(style, context, siblings, host);
    return { before, entered: snapshot(position) };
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
          const value = renderedCounter(node, piece, counterReadings?.get(piece.counter));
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
  const generatedText = (element: Element, pseudo: GeneratedPseudo, forLabel = false): string => {
    const view = element.ownerDocument?.defaultView;
    const marker = pseudo === '::marker' ? styleOf(element) : undefined;
    if (marker && !marker.display.split(' ').includes('list-item')) return '';
    const style = view?.getComputedStyle(element, pseudo) ?? getComputedStyle(element, pseudo);
    const normalMarker = marker && style.content === 'normal' && marker.listStyleImage === 'none';
    const generated = normalMarker ? marker.listStyleType : style.content;
    if (forLabel && generated.length > 65_536) return '';
    const alternative = forLabel ? generatedAlternative(generated) : undefined;
    const content = alternative ?? generated;
    const ordinal = normalMarker && content !== 'none' && !ordinalListStyle.test(content) && namedCounterStyle.test(content)
      ? listOrdinal(element) : undefined;
    if (!content || (ordinal === undefined && !content.startsWith('"') && !/^counters?\(/.test(content)
      && !/^(?:no-)?(?:open|close)-quote(?: |$)/.test(content))
      || style.display === 'none' || style.visibility !== 'visible'
      || style.opacity === '0' || style.contentVisibility === 'hidden'
      || style.fontSize === '0px' && alternative === undefined) return '';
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
      const values = parts.map(part => 'counter' in part ? renderedCounter(element, part, counters?.get(part.counter))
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
  const visibleSvgStroke = (style: CSSStyleDeclaration): boolean => style.stroke !== 'none' && style.stroke !== 'transparent'
    && !/^rgba\(.*,\s*0\)$/.test(style.stroke) && parseFloat(style.strokeWidth) > 0 && parseFloat(style.strokeOpacity) > 0;
  const localSvgResource = (element: Element, computed: string): Element | undefined => {
    const reference = /^url\("([^"]{1,4096})"\)$/.exec(computed)?.[1];
    if (!reference) return;
    const address = resolveHref(reference, element.ownerDocument.URL);
    const page = resolveHref(element.ownerDocument.URL);
    if (!address?.hash || !page) return;
    let id: string;
    try { id = decodeURIComponent(address.hash.slice(1)); } catch { return; }
    address.hash = page.hash = '';
    if (address.href !== page.href) return;
    const target = (element.getRootNode() as Document | ShadowRoot).getElementById(id);
    if (target?.namespaceURI === SVG_NAMESPACE && !target.closest('[data-recued-owner-surface]') && !isProtected(target)) return target;
  };
  const hasLocalSvgMarker = (shape: Element, computed: string): boolean => localSvgResource(shape, computed)?.localName === 'marker';
  const paintedNonScalingStroke = (shape: Element): boolean => {
    const style = styleOf(shape);
    return style.getPropertyValue('vector-effect') === 'non-scaling-stroke' && visibleSvgStroke(style);
  };
  const drawnLocalSymbol = (instance: SVGUseElement): string | undefined => {
    const target = svgUseTarget(instance);
    if (!target?.local || !/^[a-zA-Z][a-zA-Z0-9_:.\-]{0,119}$/.test(target.id) || !svgUseIsDrawn(instance)) return;
    const symbol = (instance.getRootNode() as Document | ShadowRoot).getElementById(target.id);
    if (symbol?.namespaceURI === SVG_NAMESPACE && symbol.localName === 'symbol'
      && !symbol.closest('[data-recued-owner-surface]') && !isProtected(symbol)) return '#' + target.id;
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
    const inline = element.localName === 'iframe' && inner?.URL === 'about:srcdoc';
    if (!inline && /^https?:/i.test(src)) open += attribute('src', src);
    const title = element.getAttribute('title') ?? element.getAttribute('name');
    if (title && !preserveStructure) open += attribute('title', title);
    if (element.localName === 'iframe' && element.loading === 'lazy') open += ' loading="lazy"';
    if (element.localName === 'iframe' && referrerPolicyNames.test(element.referrerPolicy)) {
      open += attribute('data-recued-frame-referrer-policy', element.referrerPolicy);
    }
    if (element.localName === 'iframe' && element.hasAttribute('sandbox')) {
      const permissions = Array.from(element.sandbox, token => token.toLowerCase());
      open += attribute('data-recued-frame-form-policy', permissions.includes('allow-forms') ? 'allow' : 'block');
      open += attribute('data-recued-frame-download-policy', permissions.includes('allow-downloads') ? 'allow' : 'block');
      open += attribute('data-recued-frame-modal-policy', permissions.includes('allow-modals') ? 'allow' : 'block');
      const popupsAllowed = permissions.includes('allow-popups');
      open += attribute('data-recued-frame-popup-policy', popupsAllowed ? 'allow' : 'block');
      if (popupsAllowed) {
        open += attribute('data-recued-frame-popup-inheritance',
          permissions.includes('allow-popups-to-escape-sandbox') ? 'independent' : 'inherits');
      }
      open += attribute('data-recued-frame-origin-policy', permissions.includes('allow-same-origin') ? 'same-origin' : 'opaque');
      const topNavigation = permissions.includes('allow-top-navigation') ? 'allow'
        : permissions.includes('allow-top-navigation-by-user-activation') ? 'activation' : 'block';
      open += attribute('data-recued-frame-top-navigation', topNavigation);
    }
    if (element.localName === 'iframe' && 'credentialless' in element && element.credentialless === true) {
      open += ' data-recued-frame-credentialless="true"';
    }
    if (inner !== null) {
      if (!inner.documentElement?.hasAttribute('data-recued-owner-surface')) {
        const documentLanguage = inner.documentElement?.getAttribute('lang')?.trim();
        if (documentLanguage && captureLanguage(documentLanguage)) {
          open += attribute('data-recued-frame-document-language', documentLanguage);
        }
        const liveTitle = said(inner.title);
        if (liveTitle && liveTitle !== said(title) && liveTitle.length <= limits.max_value_chars) {
          open += attribute('data-recued-frame-document-title', liveTitle);
        }
      }
      if (element.localName === 'iframe') {
        if (inline) open += ' data-recued-frame-inline="true"';
        else if (title && /^https?:/i.test(inner.URL)) open += ' data-recued-frame-inline="false"';
        const policy = (inner as Document & { featurePolicy?: { allowsFeature(feature: string): boolean } }).featurePolicy;
        const enabled = policy?.allowsFeature('fullscreen');
        const explicit = element.hasAttribute('allowfullscreen') || /(?:^|;)\s*fullscreen(?:\s|;|$)/i.test(element.allow);
        if (enabled === false || enabled === true && explicit) {
          open += attribute('data-recued-frame-fullscreen', enabled ? 'allow' : 'block');
        }
        if (policy && element.allow) {
          const declared = new Set(element.allow.split(';').map(clause => clause.trim().toLowerCase().split(/\s+/, 1)[0]));
          for (const feature of ['geolocation', 'camera', 'microphone', 'clipboard-read', 'clipboard-write', 'autoplay', 'picture-in-picture']) {
            if (declared.has(feature)) open += attribute('data-recued-frame-' + feature, policy.allowsFeature(feature) ? 'allow' : 'block');
          }
        }
      }
      const child = scope.bind_frames === true ? inner.defaultView : null;
      const path = child && /^https?:/i.test(inner.URL) && /^https?:/i.test(src) ? `e${readableFrameOrdinal++}` : undefined;
      if (path !== undefined) open += attribute('data-recued-frame', `${observeFrame()}:${path}`);
      if (inlineDocument(inner, tag, open)) {
        if (path !== undefined && child !== null) {
          const slot = { element, child, src, parent: element.ownerDocument, document: inner, url: inner.URL };
          recordFrame(path, slot);
          (child as Window & Pick<FrameObservationWorld, 'recuedFrameRead'>).recuedFrameRead =
            { id: observeFrame(), path, slot: new WeakRef(slot) };
        }
        const observed = world.recuedObservedFrames ??= new WeakMap();
        const prior = observed.get(element);
        if (prior?.doc !== inner || prior.url !== inner.URL) {
          const id = Array.from(crypto.getRandomValues(new Uint32Array(2)), word => word.toString(16).padStart(8, '0')).join('');
          observed.set(element, { doc: inner, url: inner.URL, id });
        }
      }
      return;
    }
    const child = element.contentWindow;
    let path: string | undefined;
    if (child !== null) {
      // WindowProxy exposes parent and indexed frame slots across origins, but no foreign DOM.
      const indices: (number | 'u')[] = [];
      let at = child;
      const top = at.top;
      while (at !== top && indices.length < 32) {
        const parent = at.parent;
        let index = 0;
        const length = Math.min(parent.length, 4_096);
        while (index < length && parent.frames[index] !== at) index++;
        if (index === length) {
          // A shadow-hosted child can be absent from the indexed window list.
          // Its opaque slot is resolved only when both views establish a singleton.
          if (at !== child || element.getRootNode().nodeType !== Node.DOCUMENT_FRAGMENT_NODE) break;
          indices.push('u');
        } else indices.push(index);
        at = parent;
      }
      if (at === top && indices.length > 0) path = ['0', ...indices.reverse()].join('.');
    }
    const named = `${open} data-recued-frame="${observeFrame()}:${path ?? '-'}"></${tag}>`;
    if (fits(named)) {
      write(named);
      if (path !== undefined && child !== null) recordFrame(path, { element, child, src });
    } else truncated = true;
  };

  const describeEmbed = (slot: EmbeddedFrameSlot) => {
    const path = `e${readableFrameOrdinal++}`;
    const open = openTag(slot.element).slice(0, -1);
    const html = `${open}${attribute('src', slot.src)} data-recued-frame="${observeFrame()}:${path}">`;
    if (!fits(html)) { truncated = true; return; }
    write(html);
    // The isolated worlds share the live same-origin window, so Chrome can
    // identify this specific document even when its owner is in a shadow tree.
    recordFrame(path, slot);
    (slot.child as Window & Pick<FrameObservationWorld, 'recuedFrameRead'>).recuedFrameRead =
      { id: observeFrame(), path, slot: new WeakRef(slot) };
    (world.recuedEmbedWindows ??= new WeakMap()).set(slot.element, new WeakRef(slot.child));
  };

  // Only share the CSS rule scan during this synchronous capture. Actions
  // use the live CSSOM when they resolve or focus an observed button.
  const scrollButtonStyles: ScrollButtonStyles = new WeakMap();
  const svgDescendants = 'text, a:any-link, use, foreignObject, '
    + [...ACTIONABLE_ROLES].map(role => `[role~="${role}"]`).join(', ');
  const walk = (node: Node, svgParent?: 'group' | 'text', parentSpace: WhiteSpace = 'collapse'): void => {
    if (truncated) return;
    if (node.nodeType === Node.TEXT_NODE) {
      if (svgParent === 'group') return;
      const raw = node.nodeValue ?? '';
      if (parentSpace !== 'collapse' || svgParent === 'text' || hasRenderedText(raw)) {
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
    const inSvg = element.namespaceURI === SVG_NAMESPACE;
    const svgRole = inSvg ? roleOf(element) : undefined;
    const svgControl = ACTIONABLE_ROLES.has(svgRole ?? '');
    if (tag === 'use' && inSvg && !svgControl) {
      structureComplete = false;
      const text = svgInstanceText(element as SVGUseElement);
      if (text !== undefined) {
        const instance = `${openTag(element).slice(0, -1)}${attribute('data-recued-rendered-text', text)}></use>`;
        if (fits(instance)) write(instance); else truncated = true;
      }
      return;
    }
    const svgText = svgParent === 'text' || svgParent === 'group' && tag === 'text';
    const foreignObject = tag === 'foreignObject' && inSvg;
    if (svgParent !== undefined) {
      const allowed = svgParent === 'text' ? SVG_TEXT_CHILDREN : SVG_GROUPS;
      if (!inSvg || (!allowed.has(tag) && !svgControl) || ariaExcluded(element)
        || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: svgText })) return;
    }
    if (svgText || foreignObject || svgControl || tag === 'svg' && svgRole === 'img') {
      // Chrome can report visibility for SVG content with no rendered area.
      const { width, height } = element.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
    }
    const object = tag === 'object' && element.namespaceURI === 'http://www.w3.org/1999/xhtml';
    const inner = object ? objectDocument(element as HTMLObjectElement) : undefined;
    const embed = tag === 'embed' && element.namespaceURI === 'http://www.w3.org/1999/xhtml'
      ? embedDocument(element as HTMLEmbedElement) : undefined;
    const objectFallback = object && inner === undefined && objectShowsFallback(element);
    // Rendered XML links carry document data, including possible text children.
    const xmlLink = isXmlLink(element);
    const isVoid = VOID.has(tag) && !xmlLink;
    const excluded = SKIPPED.has(tag) && !xmlLink && inner === undefined && embed === undefined && !objectFallback || ariaExcluded(element)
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
    const canReveal = !object && !isVoid && (transparent ? !preserveStructure
      : style?.visibility === 'hidden' && style.contentVisibility !== 'hidden'
        && (style.display === 'contents' || element.checkVisibility()));
    if (preserveStructure && !visible && !canReveal) {
      // Internal marker, never copied from page attributes. Keep only the
      // original root tag: no hidden text, values, attributes, refs or subtree.
      const placeholder = `<${tag}${xmlLink ? xmlLinkMarker : ''} data-recued-structural-only>${isVoid ? '' : `</${tag}>`}`;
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
      const kind = inner.contentType === 'image/svg+xml' ? 'svg-document' : 'document';
      inlineDocument(inner, tag, openTag(element).slice(0, -1) + attribute('data-recued-object-content', kind));
      return;
    }
    if (embed !== undefined) {
      structureComplete = false;
      describeEmbed(embed);
      return;
    }
    const textStyle = svgParent === undefined && tag !== 'textarea' && tag !== 'select' && !isVoid
      ? style ?? styleOf(element) : undefined;
    const whiteSpace = textStyle ? whiteSpaceOf(textStyle) : parentSpace;
    const defaultSpace = tag === 'pre' ? 'preserve' : parentSpace;
    let open = openTag(element, whiteSpace === defaultSpace ? undefined : whiteSpace, textStyle);
    const groupAttributes = focusgroupAttributes(element);
    if (groupAttributes) open = open.slice(0, -1) + groupAttributes + '>';
    if (tag === 'input' && element.namespaceURI === 'http://www.w3.org/1999/xhtml' && !isProtected(element)) {
      const field = element as HTMLInputElement & { alpha?: boolean; colorSpace?: string };
      if (field.type === 'color') {
        const gamut = field.colorSpace === 'display-p3' ? attribute('data-recued-color-space', 'display-p3') : '';
        const alpha = field.alpha === true ? ' data-recued-color-alpha' : '';
        if (gamut || alpha) open = open.slice(0, -1) + gamut + alpha + '>';
      }
    }
    if (tag === 'select' && element.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      const caption = visibleSelectButtonText(element as HTMLSelectElement);
      if (caption) open = open.slice(0, -1) + attribute('data-recued-select-button-text', caption) + '>';
    }
    if (svgParent === undefined) {
      const reading = readingFlowAttributes(element, textStyle ?? style ?? styleOf(element));
      if (reading) open = open.slice(0, -1) + reading + '>';
    }
    if (xmlLink) {
      const rel = element.getAttribute('rel');
      const relationship = rel !== null && rel.length <= limits.max_value_chars ? attribute('rel', rel) : '';
      open = open.slice(0, -1) + xmlLinkMarker + relationship + '>';
    }
    if (objectFallback) open = open.slice(0, -1) + ' data-recued-object-content="fallback">';
    const image = visible ? imageOf(element) : undefined;
    const hasImageSource = image !== undefined && Boolean(image.currentSrc || image.getAttribute('src')?.trim()
      || image.getAttribute('srcset')?.trim());
    if (image && !image.complete && hasImageSource) {
      open = open.slice(0, -1) + ' data-recued-image-state="pending">';
    } else if (image?.complete && image.naturalWidth > 0) {
      const { clientWidth, clientHeight, naturalWidth, naturalHeight } = image;
      if (naturalHeight > 0 && (preserveStructure || image.alt.trim()
        && (naturalWidth !== clientWidth || naturalHeight !== clientHeight))) {
        open = open.slice(0, -1) + attribute('data-recued-image-intrinsic-size', `${naturalWidth}×${naturalHeight}`);
        if (clientWidth > 0 && clientHeight > 0) {
          open += attribute('data-recued-image-layout-size', `${clientWidth}×${clientHeight}`);
        }
        open += '>';
      }
      const imageStyle = style ?? styleOf(image);
      const fit = imageStyle.objectFit;
      const sourceCrop = imageStyle.getPropertyValue('object-view-box');
      if ((image.alt.trim() || image.ariaLabel) && sourceCrop.length <= 120
        && /^(?:inset|rect|xywh)\([^<>]+\)$/.test(sourceCrop)) {
        open = open.slice(0, -1) + attribute('data-recued-image-view-box', sourceCrop) + '>';
      }
      if (/^(?:contain|cover|none|scale-down)$/.test(fit)) {
        open = open.slice(0, -1) + attribute('data-recued-object-fit', fit) + '>';
        const position = imageStyle.objectPosition;
        if (position !== '50% 50%' && position && position.length <= Math.min(80, limits.max_value_chars)) {
          open = open.slice(0, -1) + attribute('data-recued-object-position', position) + '>';
        }
      }
    }
    const close = isVoid ? '' : `</${tag}>`;
    if (!fits(open + close)) {
      truncated = true;
      return;
    }
    const mark = out.length;
    if (image && imageFallbacks.length < 32) {
      const { alt, src, currentSrc } = image;
      const unavailable = () => image.complete && image.naturalWidth === 0 && image.naturalHeight === 0;
      const unavailableNow = unavailable();
      const showsAlt = unavailableNow && alt.trim() && (style ?? styleOf(image)).content === 'normal';
      if (unavailableNow && (hasImageSource || showsAlt) && typeof image.decode === 'function') {
        const marked = open.slice(0, -1) + (showsAlt ? ' data-recued-image-fallback' : '')
          + (hasImageSource ? ' data-recued-image-state="failed"' : '') + '>';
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
      const custom = styledSelectPicker(list);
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
        const groupHidden = owner !== null && hiddenOption(owner);
        const unavailable = groupHidden || hiddenOption(option);
        if (unavailable && !preserveStructure) continue;
        const group = groupHidden ? null : owner;
        if (openGroup !== group) closeGroup();
        const begin = group !== null && group !== openGroup
          ? `<optgroup${attribute('label', group.label)}${group.disabled ? ' disabled' : ''}>` : '';
        let piece = '<option data-recued-structural-only></option>';
        if (!unavailable) {
          const text = custom ? richOptionName(option) : option.text.trim();
          const label = custom ? '' : option.label;
          piece = '<option';
          // Custom picker text can differ from the implicit HTML option value.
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
      if (svgParent !== undefined || element.querySelector(svgDescendants) !== null) {
        for (const child of element.childNodes) walk(child, svgText ? 'text' : 'group');
      }
    } else if (!isVoid) {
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
    const svgLink = svgParent !== undefined && isSvgLink(element);
    if ((truncated || svgParent !== undefined && !svgLink && !svgControl) && out.length === mark + 1) {
      // Labeled controls can be made entirely of geometry or hidden label spans.
      out.length = mark;
      length -= open.length;
      return;
    }
    write(close);
    if (!preserveStructure) {
      if (!truncated && !isVoid) completeOpenings.set(element, mark);
      if (tag !== 'img' && /\sref="e[1-9]\d*"/.test(open)) {
        if (detailsSources.length < 32 && element.hasAttribute('aria-details')) detailsSources.push({ source: element, index: mark });
        if (regionControllers.length < 32 && element.hasAttribute('aria-controls')
          && !/^(?:combobox|textbox|searchbox|scrollbar)$/.test(roleOf(element) ?? '')) {
          regionControllers.push({ source: element, index: mark });
        }
      }
    }
    if (!preserveStructure && !truncated && textStyle && scrollContainer(textStyle)) {
      for (const button of positionedScrollButtons(element, undefined, scrollButtonStyles)) {
        const directions = scrollButtons.byHost.get(button.host) ?? new Map<PageScrollButton['direction'], string>();
        const previous = directions.get(button.direction);
        const known = previous === undefined ? undefined : scrollButtons.byRef.get(previous);
        const ref = known?.label === button.label ? previous! : 'e' + refs.next++;
        const line = '<button type="button" ref="' + ref + '"' + (!button.enabled ? ' disabled' : '') + '>'
          + escapeText(button.label) + '</button>';
        if (fits(line)) {
          if (previous !== undefined && ref !== previous) scrollButtons.byRef.delete(previous);
          directions.set(button.direction, ref);
          scrollButtons.byHost.set(button.host, directions);
          scrollButtons.byRef.set(ref, { host: button.host, label: button.label, direction: button.direction,
            visibleFraction: button.visibleFraction });
          write(line);
        }
      }
    }
    if (!preserveStructure && !truncated && textStyle) {
      for (const marker of markersOn(element, textStyle)) {
        const columnRefs = marker.column ? scrollMarkers.byColumn.get(marker.scroller) ?? new Map<number, string>() : undefined;
        const previous = marker.column ? columnRefs?.get(marker.column.index) : scrollMarkers.byOwner.get(marker.owner);
        const known = previous === undefined ? undefined : scrollMarkers.byRef.get(previous);
        const ref = known?.scroller === marker.scroller && known.label === marker.label ? previous! : 'e' + refs.next++;
        const line = '<button type="button" ref="' + ref + '">' + escapeText(marker.label) + '</button>';
        if (!fits(line)) break;
        if (previous !== undefined && previous !== ref) scrollMarkers.byRef.delete(previous);
        if (columnRefs && marker.column) {
          columnRefs.set(marker.column.index, ref);
          scrollMarkers.byColumn.set(marker.scroller, columnRefs);
        } else scrollMarkers.byOwner.set(marker.owner, ref);
        scrollMarkers.byRef.set(ref, marker);
        write(line);
      }
    }
  };
  const addAttributes = (index: number, extra: string): boolean => {
    if (!fits(extra)) return false;
    out[index] = out[index]!.slice(0, -1) + extra + '>';
    length += extra.length;
    return true;
  };
  const readableRelationTarget = (source: Element, target: Element | null): target is Element => {
    return safeRelationTarget(source, target) && shown(target) && !inertOf(target);
  };
  const relationTargetRef = (target: Element): string => {
    const ref = refOf(target);
    if (!refs.seen?.has(target)) refs.seen!.set(target, printOf(target));
    return ref;
  };
  // Resolve after the walk so a details panel can precede its source.
  const captureDetails = () => {
    const namedTargets = new Set<Element>();
    for (const { source, index } of detailsSources) {
      const relation = labelReferencesOf(source, 'aria-details');
      if (!relation) continue;
      const targets = [...new Set(relation.sources.filter((target): target is Element => readableRelationTarget(source, target)))];
      if (!targets.length) continue;
      const refsForTargets = targets.map(relationTargetRef);
      const compactRefs = refsForTargets.join(' ');
      if (compactRefs.length > limits.max_value_chars) continue;
      let links = attribute('data-recued-details-refs', compactRefs);
      // For ordinary document IDs the scoped HTML can also expose a usable
      // IDREF. A repeated ID or one inside a shadow tree stays bound by ref.
      const ids = targets.map(target => /^[A-Za-z_][\w-]*$/.test(target.id)
        && target.getRootNode() === document
        && document.querySelectorAll('#' + target.id).length === 1 ? target.id : '');
      const details = ids.join(' ');
      if (!relation.partial && ids.every(Boolean) && details.length <= limits.max_value_chars) {
        links += attribute('aria-details', details);
      }
      if (!addAttributes(index, links)) continue;
      for (const [position, target] of targets.entries()) {
        const opening = completeOpenings.get(target);
        if (opening !== undefined && !namedTargets.has(target)
          && addAttributes(opening, attribute('data-recued-details-target', refsForTargets[position]!))) {
          namedTargets.add(target);
        }
      }
    }
  };
  const captureControlledRegions = () => {
    const namedTargets = new Set<Element>();
    for (const { source, index } of regionControllers) {
      const relation = labelReferencesOf(source, 'aria-controls');
      if (!relation) continue;
      const declared = declaredRegionOf(source, relation);
      if (declared && safeRelationTarget(source, declared)) {
        addAttributes(index, attribute('data-recued-controlled-region', relationTargetRef(declared)));
        if (source.getAttribute('aria-expanded')?.trim().toLowerCase() === 'false') continue;
      }
      const targets = [...new Set(relation.sources.filter((target): target is Element =>
        isControlledRegion(source, target) && readableRelationTarget(source, target)))];
      if (!targets.length) continue;
      const refsForTargets = targets.map(relationTargetRef);
      const compact = refsForTargets.join(' ');
      if (compact.length > limits.max_value_chars
        || !addAttributes(index, attribute('data-recued-controls-refs', compact))) continue;
      for (const [position, target] of targets.entries()) {
        const opening = completeOpenings.get(target);
        if (opening !== undefined && !namedTargets.has(target)
          && addAttributes(opening, attribute('data-recued-controls-target', refsForTargets[position]!))) {
          namedTargets.add(target);
        }
      }
    }
  };
  if (scope.data_format === 'transcript') {
    if (selectorMatches && selectorMatches.length !== 1) return { transcript_scope: 'ambiguous' };
    if (root.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !root.matches('video, audio') || !readableScopedElement(root)) {
      return { transcript_scope: 'unavailable' };
    }
    const media = root as HTMLMediaElement;
    const Cue = (media.ownerDocument.defaultView as (Window & typeof globalThis) | null)?.VTTCue;
    const trackElements = new Map([...media.querySelectorAll<HTMLTrackElement>(':scope > track')]
      .map(element => [element.track, element]));
    const selected = [...media.textTracks].filter(track => track.mode === 'showing'
      && (track.kind === 'captions' || track.kind === 'subtitles'));
    const visible = selected.slice(0, 32);
    const tracks: BridgeMediaTranscript['tracks'] = [];
    const lists: Array<TextTrackCueList | null> = [];
    let tracksTruncated = selected.length > visible.length;
    for (const track of visible) {
      const element = trackElements.get(track);
      const state = element && element.readyState === element.ERROR ? 'failed'
        : !track.cues || element && element.readyState !== element.LOADED ? 'loading' : 'ready';
      const list = state === 'failed' ? null : track.cues;
      const label = track.label.slice(0, 256);
      tracksTruncated ||= label !== track.label;
      tracks.push({ label, language: captureLanguage(track.language) ? track.language : '',
        kind: track.kind === 'captions' ? 'captions' : 'subtitles', state, cue_count: list?.length ?? 0 });
      lists.push(list);
    }
    const available = tracks.reduce((sum, track) => sum + track.cue_count, 0);
    const from = scope.transcript_from ?? 0;
    let cursor = Math.min(from, available);
    let skip = cursor;
    let omitted = 0;
    let size = 0;
    const cues: BridgeMediaTranscript['cues'] = [];
    read: for (const [track, list] of lists.entries()) {
      if (!list) continue;
      const start = Math.min(skip, list.length);
      skip -= start;
      for (let index = start; index < list.length; index++) {
        if (cursor - from >= 500) break read;
        const cue = list[index];
        if (!Cue || !(cue instanceof Cue) || !Number.isFinite(cue.startTime)
          || cue.endTime < cue.startTime || (!Number.isFinite(cue.endTime) && cue.endTime !== Infinity)) {
          cursor++;
          omitted++;
          continue;
        }
        const text = cue.getCueAsHTML().textContent?.trim() ?? '';
        const row = { track, start_seconds: cue.startTime, end_seconds: Number.isFinite(cue.endTime) ? cue.endTime : null, text };
        const rowSize = text.length > limits.max_chars ? Infinity : JSON.stringify(row).length + 1;
        if (rowSize > limits.max_chars) {
          omitted++;
        } else {
          if (size + rowSize > limits.max_chars) break read;
          size += rowSize;
          cues.push(row);
        }
        cursor++;
      }
    }
    const label = labelledByName(media) || said(media.getAttribute('aria-label')) || said(media.getAttribute('title'));
    const source = documentReferenceOf(media, media.currentSrc);
    return { outputs: { url: location.href, title: document.title,
      transcript: { ...(label ? { label: cut(label) } : {}), ...(source ? { source } : {}),
        media_kind: root.localName === 'video' ? 'video' : 'audio', paused: media.paused,
        tracks, cues, from, available_cues: available, omitted_cues: omitted,
        ...(cursor < available ? { next_from: cursor } : {}), tracks_truncated: tracksTruncated,
        complete: from === 0 && cursor === available && omitted === 0 && !tracksTruncated
          && tracks.length > 0 && tracks.every(track => track.state === 'ready') } } };
  }

  const capture = (): PageInspectAnswer | Promise<PageInspectAnswer> => {
    walk(root);
    captureDetails();
    captureControlledRegions();

    const siblings = preserveStructure ? [...(root.parentNode?.children ?? [root])] : [];
    const typed = siblings.filter(element => element.localName === root.localName);
    const rootPosition = `${siblings.indexOf(root) + 1},${siblings.length},${typed.indexOf(root) + 1},${typed.length}`;

    const url = location.href;
    const outputs = { url, title: cut(document.title), html: '', truncated,
      ...documentResponse(url),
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
  | { outputs: { url: string; title: string; role: string; label: string; protected: boolean;
    protected_kind?: BridgeProtectedKind; stable_selector?: string;
    prepared_sends?: boolean; prepared_unsent?: string; focus_source_url?: string; focus_source_title?: string;
    inline_frame_url?: string; observes_frame_navigation?: true; observes_form?: true; observes_named_link?: true } }
  | { missing: true }
  | { invalid: true }
  | { stale: true }
  | { inert: true }
  | { blocked: true };

export type EmbeddedFrameOwner = HTMLIFrameElement | HTMLFrameElement | HTMLObjectElement | HTMLEmbedElement;

/** D-335 slice B — one element as a person would name it: what kind of thing
 *  it is (`button`, `link`, `text field`…) and its label, read from the page
 *  itself, never from what a model called it. An ask for a write shows this,
 *  and a write by ref reads it first to know its page and element are still
 *  there before anything is typed or clicked. `protected` marks a password,
 *  sign-in code or card field. Injected, so self-contained. */
export const describePageElement = (target: PageInspectScope, expectedUrl?: string | null,
  rules?: SelectorRules | null, messages?: PageMessageRules | null, focusToken?: string | null,
  navigationToken?: string | null, errorSignal?: string | null): PageDescribeAnswer => {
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
  const marker = target.ref === undefined ? undefined : world.recuedScrollMarkers?.byRef.get(target.ref);
  if (button && !world.recuedScrollButtons?.resolve?.(button)) return { stale: true };
  if (marker) {
    const markers = world.recuedScrollMarkers;
    const current = markers?.resolve ? markers.resolve(marker) : markers?.read(marker.owner, marker.x, marker.y);
    if (current?.scroller !== marker.scroller || current.label !== marker.label) return { stale: true };
  }
  let element: Element | null;
  if (target.frame_token !== undefined) {
    const bound = world.recuedFrameTarget;
    element = bound?.element.deref() ?? null;
    if (!element || bound?.token !== target.frame_token || element.ownerDocument !== document || !bound.current(element)) return { stale: true };
  } else if (target.ref !== undefined) {
    element = button?.host ?? marker?.scroller ?? marked?.byRef.get(target.ref) ?? null;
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

  const frameOwner = (element: Element | null): EmbeddedFrameOwner | undefined => {
    const tag = element?.localName;
    if (tag !== 'iframe' && tag !== 'frame' && tag !== 'object' && tag !== 'embed') return;
    if (element?.namespaceURI === 'http://www.w3.org/1999/xhtml') return element as EmbeddedFrameOwner;
  };
  const frameWindow = (slot: EmbeddedFrameOwner): Window | null => {
    if ('contentWindow' in slot) return slot.contentWindow;
    const child = slot.getSVGDocument()?.defaultView;
    if (child?.frameElement === slot) {
      (world.recuedEmbedWindows ??= new WeakMap()).set(slot, new WeakRef(child));
      return child;
    }
    // Once the embedded SVG navigates to HTML this getter no longer exposes
    // its document. Keep the observed WindowProxy while its owner still agrees.
    const observed = world.recuedEmbedWindows?.get(slot)?.deref();
    if (!observed || observed.parent !== slot.ownerDocument.defaultView) return null;
    try { return observed.document.defaultView?.frameElement === slot ? observed : null; }
    catch { return observed; } // An opaque branch can still make a named target ambiguous.
  };
  const frameDocument = (slot: EmbeddedFrameOwner): Document | null => {
    if ('contentDocument' in slot) return slot.contentDocument;
    try { return frameWindow(slot)?.document ?? null; }
    catch { return null; }
  };
  const inlineAddress = (address: string) => /^about:(?:blank(?:\?[^#]*)?|srcdoc)(?:#.*)?$/.test(address);
  const inlineOwner = (inline: Document): Document | undefined => {
    for (let child = inline, depth = 0; depth < 32 && inlineAddress(child.URL); depth++) {
      const view = child.defaultView;
      if (!view || view.origin !== window.origin || child.documentElement?.hasAttribute('data-recued-owner-surface')) return;
      const slot = frameOwner(view.frameElement);
      if (!slot?.isConnected || frameDocument(slot) !== child) return;
      const parent = slot.ownerDocument;
      if (parent.defaultView?.origin !== view.origin || parent.documentElement?.hasAttribute('data-recued-owner-surface')) return;
      if (/^https?:/i.test(parent.URL)) return parent;
      child = parent;
    }
    return undefined;
  };
  const dom = (globalThis as typeof globalThis & {
    chrome?: { dom?: { openOrClosedShadowRoot?: (host: Element) => ShadowRoot | null | undefined } };
  }).chrome?.dom;
  const frameLimit = 64;
  const shadowChildren = (doc: Document): Window[] => {
    const roots: (Document | ShadowRoot)[] = [doc];
    const children: Window[] = [];
    for (const root of roots) {
      for (const element of root.querySelectorAll('*')) {
        if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
        if (root !== doc) {
          const slot = frameOwner(element);
          const child = slot ? frameWindow(slot) : null;
          if (child) children.push(child);
          if (children.length > frameLimit) return children;
        }
        const shadow = element.shadowRoot ?? dom?.openOrClosedShadowRoot?.(element);
        if (shadow) roots.push(shadow);
      }
    }
    return children;
  };
  const actionFrames = (source: Window) => {
    const localDocument = (view: Window): Document | undefined => {
      try {
        const doc = view.document;
        if (view.origin === source.origin && (/^https?:/i.test(doc.URL) || inlineOwner(doc))
          && !doc.documentElement?.hasAttribute('data-recued-owner-surface')) return doc;
      } catch { /* This browsing context is outside the same-origin tree. */ }
      return undefined;
    };
    let host = source;
    for (let at = host, depth = 0; at.parent !== at && depth < 32; depth++) {
      const parent = localDocument(at.parent);
      if (!parent) break;
      at = at.parent;
      if (/^https?:/i.test(parent.URL)) host = at;
    }
    const frameTree = () => {
      const candidates: Window[] = [host];
      const contexts: { view: Window; doc: Document }[] = [];
      for (let i = 0; i < candidates.length; i++) {
        const view = candidates[i]!;
        const doc = localDocument(view);
        if (!doc) continue;
        contexts.push({ view, doc });
        for (let child = 0; child < view.length && candidates.length < frameLimit; child++) {
          candidates.push(view.frames[child]!);
        }
        if (candidates.length < frameLimit) {
          for (const child of shadowChildren(doc)) {
            if (candidates.length >= frameLimit) break;
            if (!candidates.includes(child)) candidates.push(child);
          }
        }
      }
      return contexts;
    };
    const namedFrame = (name: string) => {
      let visited = 0;
      const search = (view: Window, skip?: Window): { view: Window; doc: Document } | null | undefined => {
        if (view === skip) return undefined;
        if (++visited > frameLimit) return null;
        const doc = localDocument(view);
        // null means the search cannot establish precedence past this branch.
        if (!doc) return null;
        if (view.name === name) return { view, doc };
        let match: ReturnType<typeof search> = undefined;
        for (let index = 0; index < view.length; index++) {
          match = search(view.frames[index]!, skip);
          if (match === null) return null;
          if (match) break;
        }
        // Chrome doesn't expose the relative positions of these children in window.frames.
        // One eligible branch is enough to bind the target regardless of that order.
        for (const child of shadowChildren(doc)) {
          const hidden = search(child, skip);
          if (hidden === null || hidden && match && hidden.view !== match.view) return null;
          if (hidden) match = hidden;
        }
        return match;
      };
      // Chromium searches the source subtree before the rest of its tab, in frame order.
      let match = search(source);
      if (match === undefined && host !== source && host === source.top) {
        for (let at = source; at !== host; at = at.parent) {
          if (at.frameElement?.hasAttribute('sandbox')) return;
        }
        match = search(host, source);
      }
      return match ?? undefined;
    };
    return { host, localDocument, frameTree, namedFrame };
  };
  let receiver = element;
  if (focusToken != null && target.ref === undefined && target.selector === ':focus') {
    let focused = element;
    for (let depth = 0; depth < 32; depth++) {
      const slot = frameOwner(focused);
      const possible = slot ? frameDocument(slot) : null;
      const child = possible?.documentElement && !possible.documentElement.hasAttribute('data-recued-owner-surface') ? possible : null;
      const inside = child?.activeElement;
      let shadow = focused.shadowRoot;
      try { shadow ??= dom?.openOrClosedShadowRoot?.(focused) ?? null; } catch { /* The host has no accessible shadow root. */ }
      const inner = shadow?.activeElement ?? (inside === child?.body || inside === child?.documentElement ? null : inside);
      if (!inner) break;
      focused = inner;
    }
    receiver = focused;
  }
  let focusSource: { focus_source_url: string; focus_source_title: string; inline_frame_url?: string } | undefined;
  const child = receiver.ownerDocument;
  const token = focusToken ?? navigationToken;
  const owner = child !== document && token != null ? inlineOwner(child) : undefined;
  if (child !== document && token != null && child.defaultView && (owner || focusToken != null && /^https?:/i.test(child.URL))) {
    element = receiver;
    const liveAddress = child.URL;
    const ownerAddress = owner?.URL;
    const ownerRef = owner ? new WeakRef(owner) : undefined;
    focusSource = { focus_source_url: location.href, focus_source_title: document.title.slice(0, 200),
      ...(owner ? { inline_frame_url: liveAddress } : {}) };
    // Verify the element and the inherited owner again when the action runs.
    const realm = child.defaultView as Window & PageInteractionWorld;
    const reference = new WeakRef(receiver);
    const original = new WeakRef(child);
    const binding: NonNullable<PageInteractionWorld['recuedFrameTarget']> = {
      token, element: reference, ...(owner ? { inline: true as const } : {}),
      current: node => {
        if (node !== reference.deref() || !node.isConnected || node.ownerDocument !== original.deref() || node.ownerDocument.URL !== liveAddress
          || node.ownerDocument.documentElement?.hasAttribute('data-recued-owner-surface')) return false;
        if (!ownerRef) return true;
        const liveOwner = inlineOwner(node.ownerDocument);
        return liveOwner !== undefined && liveOwner === ownerRef.deref() && liveOwner.URL === ownerAddress;
      },
      claim: (requested, node) => {
        if (requested !== token || world.recuedFrameTarget !== binding || realm.recuedFrameTarget !== binding || !binding.current(node)) return false;
        delete world.recuedFrameTarget;
        delete realm.recuedFrameTarget;
        return true;
      },
    };
    world.recuedFrameTarget = binding;
    realm.recuedFrameTarget = binding;
  }
  const described = focusSource ? element.ownerDocument : document;

  // A standalone selector can arrive before any page capture installed the check.
  const inertOf = world.recuedInertOf ??= (node: Element): boolean => {
    for (let at: Element | null = node; at !== null;) {
      if (at.hasAttribute('inert')
        || at.ownerDocument.defaultView?.getComputedStyle(at).getPropertyValue('interactivity') === 'inert') return true;
      const frame: Element | null = at.ownerDocument.defaultView?.frameElement ?? null;
      at = at.matches('dialog:modal') ? frame : at.assignedSlot ?? at.parentElement ?? (at.getRootNode() as ShadowRoot).host ?? frame;
    }
    return false;
  };
  if (inertOf(element)) return { inert: true };
  // The action preflight prepares the same bounded observer for pointer and
  // keyboard activation. Its listeners live only around the dispatched action.
  // Resolve again at activation, including labels and external submitters.
  // Never put a marker in the page or compare user-entered field values.
  world.recuedFormRefusal = (target, guard) => {
    if (!guard?.blocked.length) return;
    const native = target.closest('button, input, select, textarea, label');
    const control = (native?.localName === 'label' ? (native as HTMLLabelElement).control : native) as HTMLInputElement | null;
    const form = control?.form ?? target.closest('form');
    if (!form) return;
    const realm = form.ownerDocument.defaultView as (Window & PageInteractionWorld) | null;
    const previous = realm?.recuedFormAttempts?.get(form);
    if (previous && guard.blocked.includes(previous)) {
      return 'This form already had an unverified submission in this turn. The action was not sent. Do not resubmit. Verify the result without writing.';
    }
  };
  world.recuedObserveFormSubmission = (form, success, guard) => {
    const doc = form.ownerDocument;
    const view = doc.defaultView;
    if (!view) return () => undefined;
    const root = form.getRootNode();
    let submission: SubmitEvent | undefined;
    const observation: BridgeFormObservation = { submit_events: 0 };
    // Only count an uncaught exception during propagation of this form's
    // submit event. A click handler, resource error or later timer is unrelated.
    const scriptError = () => {
      if (submission && submission.eventPhase !== Event.NONE) observation.script_error = true;
    };
    const requiredControls = () => {
      // Read validity flags without calling checkValidity (which fires events).
      // Use native accessors even when a form contains a field named elements.
      const controls = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements')!.get!.call(form) as HTMLFormControlsCollection;
      if (controls.length > 512) return;
      let total = 0, missing = 0;
      for (const element of Array.from(controls)) {
        if (!['input', 'select', 'textarea'].includes(element.localName)) continue;
        const field = element as HTMLInputElement;
        if (!field.required || !field.willValidate) continue;
        total++;
        if (field.validity.valueMissing) missing++;
      }
      if (total) observation.required_controls = { total, missing };
    };
    let accepted: SubmitEvent | undefined;
    let multiple = false;
    let dialog: HTMLDialogElement | null = null;
    const stopNavigation = new AbortController();
    const watched = new Set<FormNavigation>();
    const { localDocument, frameTree } = actionFrames(view);
    const frameNavigation = (view as Window & FrameNavigationWorld).recuedFrameNavigation?.state;
    const topForm = frameNavigation?.armed && frameNavigation.named?.form?.deref() === form ? frameNavigation.topForm : undefined;
    let navigation: FormNavigationObservation | undefined;
    const rememberCompleted = () => {
      if (submission?.eventPhase !== Event.NONE || submission.defaultPrevented || submission === accepted) return;
      multiple ||= accepted !== undefined;
      accepted = submission;
    };
    const watchFrame = (frame: Window, original: Document) => {
      const target = (frame as Window & { navigation?: FormNavigation }).navigation;
      if (!target || watched.has(target)) return;
      watched.add(target);
      const options = { capture: true, signal: stopNavigation.signal };
      target.addEventListener('navigate', received => {
        if (!received.isTrusted || localDocument(frame) !== original) return;
        if (navigation?.target === target) navigation.superseded = true;
        rememberCompleted();
        const event = received as FormNavigateEvent;
        const source = event.sourceElement;
        const signal = event.signal;
        if (!accepted || accepted !== submission || !source || source !== form && source !== accepted.submitter
          || !event.destination || !signal || event.downloadRequest != null) return;
        if (navigation) { multiple = true; return; }
        const observed: FormNavigationObservation = { target, event, destination: event.destination, previous: target.currentEntry,
          checked: false, superseded: false };
        navigation = observed;
        const observedTop = frame === view.top && topForm && !observed.destination.sameDocument ? topForm : undefined;
        const afterDispatch = () => {
          if (stopNavigation.signal.aborted || observed.superseded || localDocument(frame) !== original) return true;
          if (event.eventPhase !== Event.NONE) return false;
          // A late preventDefault can set the flag on an event whose default already ran.
          // Accept a cancellation only while observing the original dispatch and abort.
          if (!observed.outcome && (!observed.checked && event.defaultPrevented && signal.aborted
            || target.transition?.to === observed.destination)) observed.outcome = 'attempted';
          observed.checked = true;
          return true;
        };
        signal.addEventListener('abort', afterDispatch, options);
        queueMicrotask(() => { if (!afterDispatch()) view.setTimeout(afterDispatch, 0); });
        if (observedTop) frame.setTimeout(() => {
          // Chrome starts the new document's clock after navigate dispatch.
          // Sample again after dispatch so this timestamp can bound the commit.
          if (!afterDispatch() || multiple || observed.superseded || observed.outcome || signal.aborted || stopNavigation.signal.aborted
            || frameNavigation?.stop.signal.aborted || localDocument(frame) !== original) return;
          const receipt = { url: observed.destination.url, observedAt: performance.timeOrigin + performance.now() };
          observedTop.receipt = receipt;
          observedTop.reply?.(receipt);
        }, 0);
      }, options);
      target.addEventListener('currententrychange', change => {
        const observed = navigation;
        if (!change.isTrusted || !observed || observed.target !== target || observed.superseded || localDocument(frame) !== original
          || observed.event.eventPhase !== Event.NONE || (change as Event & { from?: unknown }).from !== observed.previous
          || target.currentEntry?.url !== observed.destination.url) return;
        if (target.transition?.to !== observed.destination && !observed.destination.sameDocument) return;
        observed.outcome = 'local';
        // A handler can reject after a same-document commit. Preserve the actual
        // destination for the page watch even if that rejection aborts the signal.
        const frameReceipt = (frame as Window & FrameNavigationWorld).recuedFrameNavigation?.state.receipt;
        if (frameReceipt?.event === observed.event) frameReceipt.sameDocumentCommit = true;
      }, options);
    };
    watchFrame(view, doc);
    const observe = (event: Event) => {
      if (event.target !== form || !event.isTrusted) return;
      // Native formdata confirms that the default continued past propagation.
      // A later handler can still set the flag on the finished submit event.
      rememberCompleted();
      if (event.type === 'submit') {
        if (guard) {
          const realm = view as Window & PageInteractionWorld;
          (realm.recuedFormAttempts ??= new WeakMap()).set(form, guard.attempt);
        }
        submission = event as SubmitEvent;
        if (++observation.submit_events === 1) requiredControls();
        const ancestor = form.closest<HTMLDialogElement>('dialog');
        dialog = ancestor?.open ? ancestor : null;
      } else if (accepted && accepted === submission) {
        for (const { view: frame, doc: original } of frameTree()) watchFrame(frame, original);
      }
    };
    let route: URL | undefined;
    let get = true;
    let blocked = false;
    const early: URL[] = [];
    const matches = (address: URL) => route?.origin === address.origin && route.pathname === address.pathname
      && (get || route.search === address.search);
    const policy = (event: SecurityPolicyViolationEvent) => {
      if (!submission || !event.isTrusted || event.effectiveDirective !== 'form-action' || event.disposition !== 'enforce'
        || event.target !== doc && event.target !== form) return;
      try {
        const address = new URL(event.blockedURI);
        if (route) blocked ||= matches(address);
        else if (early.length < 8) early.push(address);
      } catch { /* Only a browser-reported address can identify this submission. */ }
    };
    root.addEventListener('submit', observe, true);
    if (errorSignal) view.addEventListener(errorSignal, scriptError, true);
    root.addEventListener('formdata', observe, true);
    view.addEventListener('securitypolicyviolation', policy, true);
    return () => {
      root.removeEventListener('submit', observe, true);
      if (errorSignal) {
        view.removeEventListener(errorSignal, scriptError, true);
        // Pointer down and click may each open a separate observation.
        if (submission) view.dispatchEvent(new Event(errorSignal + '-end'));
      }
      root.removeEventListener('formdata', observe, true);
      rememberCompleted();
      const stop = () => {
        stopNavigation.abort();
        view.removeEventListener('securitypolicyviolation', policy, true);
      };
      if (!accepted || !form.isConnected || form.ownerDocument !== doc) {
        stop();
        return submission ? { submit_attempted: true, form_observation: observation } : undefined;
      }
      const attr = (node: Element | null, name: string): string | null =>
        node && Element.prototype.getAttribute.call(node, name);
      const attribute = (name: string) => attr(accepted!.submitter, `form${name}`) ?? attr(form, name);
      const method = attribute('method')?.toLowerCase();
      if (method === 'dialog') {
        stop();
        return dialog && dialog === form.closest('dialog') && !dialog.open
          ? { form_dialog_closed: true } : { submit_attempted: true, form_observation: observation };
      }
      get = method !== 'post';
      try {
        const address = attribute('action');
        route = address ? new URL(address, doc.baseURI) : new URL(doc.URL);
      } catch { /* A missing route cannot be matched to a policy violation. */ }
      // Chrome uses the base target for an empty form target. An empty
      // submitter override still takes precedence over the form attribute.
      let effectiveTarget = attribute('target');
      if (!effectiveTarget) {
        const base = [...doc.querySelectorAll('base[target]')]
          .find(candidate => candidate.namespaceURI === 'http://www.w3.org/1999/xhtml');
        effectiveTarget = attr(base ?? null, 'target');
      }
      const target = (effectiveTarget ?? '').toLowerCase();
      let kind: FormDestination['kind'] | undefined;
      if (target === '_blank' || target.includes('<') && /[\t\n\r]/.test(target)) kind = 'tab';
      else if (view !== view.top && (target === '_top' || target === '_parent' && view.parent === view.top)) kind = 'top';
      else if (target === '_parent' && view !== view.parent) kind = 'parent';
      else if (target && target !== '_self' && target !== '_top' && target !== '_parent') kind = 'named';
      const webRoute = route && /^https?:$/.test(route.protocol);
      const destination: FormDestination | undefined = kind ? {
        kind, get,
        url: webRoute && route && !route.username && !route.password
          ? route.origin + route.pathname + (get ? '' : route.search) : null,
      } : undefined;
      const addressEvidence = destination ? { form_destination: destination } : {};
      if (multiple || !webRoute) {
        stop();
        return { [success]: true, form_observation: observation, ...addressEvidence };
      }
      blocked ||= early.some(matches);
      early.length = 0;
      const formWatches = world.recuedFormOutcomes ??= { next: 0, pending: new Map() };
      const id = ++formWatches.next;
      const release = () => {
        stop();
        view.clearTimeout(timer);
        formWatches.pending.delete(id);
      };
      const timer = view.setTimeout(release, 30_000);
      const outcome = (): FormSubmissionOutcome | null => {
        const navigationOutcome = multiple ? null : navigation?.outcome ?? null;
        if (navigationOutcome === 'local') return navigationOutcome;
        if (blocked) return 'blocked';
        if (navigationOutcome) return navigationOutcome;
        return !multiple && navigation?.checked && !navigation.superseded && !navigation.event.signal?.aborted ? 'started' : null;
      };
      formWatches.pending.set(id, { outcome, release });
      return { [success]: true, form_outcome_watch: id, form_observation: observation, ...addressEvidence };
    };
  };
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
    const explicitWait = waitMs != null;
    // Let a primary click deliver a Blob queued by its handler. A longer
    // asynchronous export still uses the explicit download-wait argument.
    const observeMs = waitMs ?? (linked ? 240 : undefined);
    const until = observeMs === undefined ? undefined : performance.now() + observeMs;
    const controller = until === undefined ? undefined : new AbortController();
    const link = explicitWait && linked ? target.closest('a[download][href], area[download][href]') : null;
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
      if (controller && until !== undefined && !controller.signal.aborted && !interrupted()
        && (explicitWait || downloads.length === 0)) {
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
        return explicitWait || downloads.length ? withDownloads({ generated_download: { failure: 'interrupted' } }) : result;
      }
      if (overflow) {
        return withDownloads({ generated_download: { failure: limit === 1 ? 'multiple' : 'too_many' } });
      }
      if (downloads.length === 0) {
        return explicitWait ? withDownloads({ generated_download: { failure: 'timed_out' } }) : result;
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
  if (button || marker) {
    return { outputs: { url: location.href, title: document.title, role: 'button', label: (button ?? marker)!.label, protected: false,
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
  const summaryParent = element.parentElement;
  const nativeSummary = tag === 'summary' && summaryParent?.localName === 'details'
    && summaryParent.namespaceURI === 'http://www.w3.org/1999/xhtml'
    && [...summaryParent.children].find(child => child.localName === 'summary' && child.namespaceURI === summaryParent.namespaceURI) === element;
  // D-335 slice L — a field typed into that suggests as you type is a text field to its owner; a
  // combobox that is no field is a list to choose from.
  const role = choice ? INPUT_WORDS[choice.type]!
    : explicit === 'combobox' && (tag === 'input' || tag === 'textarea') ? 'text field'
    : explicit ? ROLE_WORDS[explicit] ?? explicit
    : (tag === 'a' || tag === 'area') && element.matches(':any-link') ? 'link'
      : tag === 'button' || nativeSummary ? 'button'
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
      // Named controls can shadow properties on their owning HTMLFormElement.
      const id = Element.prototype.getAttribute.call(node, 'id') ?? '';
      if (id !== '' && !looksGenerated(id) && !id.includes('{{')) {
        if (/^-?[A-Za-z_][\w-]*$/.test(id)) return `#${id}`;
        if (usable(id)) return `${node.localName}[id="${quoted(id)}"]`;
      }
      for (const name of rules.precedence) {
        const value = Element.prototype.getAttribute.call(node, name);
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
      && (item.checkVisibility({ checkVisibilityCSS: true }) || described.defaultView?.getComputedStyle(item).display === 'contents');
    const normalize = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim();
    const textOf = (item: Element) => normalize((item as HTMLElement).innerText ?? item.textContent);
    const messageWorld = (described.defaultView ?? globalThis) as { recuedMessageWatch?: PageMessageWatch };
    messageWorld.recuedMessageWatch?.stop?.();
    const notes = new Map<Element, string>();
    const watched = new Map<Element, string>();
    const renewed = new WeakSet<Element>();
    const watch: PageMessageWatch = { notes, renewed };
    messageWorld.recuedMessageWatch = watch;
    for (const item of described.querySelectorAll(messages.candidates)) {
      const text = shown(item) ? textOf(item) : undefined;
      notes.set(item, `${text ?? '∅'}|${item.getAttribute('aria-invalid') ?? ''}`);
      if (text !== undefined && text.length >= 3 && text.length <= messages.maxText && !item.matches(messages.never)) {
        watched.set(item, text);
      }
    }
    if (watched.size) {
      const observer = new MutationObserver(records => {
        const touched = new Set<Element>();
        for (const change of records) {
          let item = change.target.nodeType === Node.ELEMENT_NODE ? change.target as Element : change.target.parentElement;
          for (; item !== null; item = item.parentElement) if (watched.has(item)) touched.add(item);
          // Full text replacements also expose an intermediate message when
          // the page restores the original text within the same JS task.
          if (change.type === 'characterData') {
            const parent = change.target.parentElement;
            const before = normalize(change.oldValue);
            if (parent?.firstChild === change.target && parent.lastChild === change.target
              && watched.has(parent) && before && before !== watched.get(parent)) renewed.add(parent);
            continue;
          }
          const target = change.target as Element;
          if (watched.has(target) && change.type === 'childList' && change.previousSibling === null && change.nextSibling === null
            && change.removedNodes.length === 1 && change.removedNodes[0]!.nodeType === Node.TEXT_NODE
            && change.addedNodes.length === 1 && change.addedNodes[0]!.nodeType === Node.TEXT_NODE) {
            const before = normalize(change.removedNodes[0]!.textContent);
            const after = normalize(change.addedNodes[0]!.textContent);
            if (before && after && before !== after) renewed.add(target);
          }
        }
        for (const item of touched) {
          if (shown(item) && textOf(item) !== watched.get(item)) renewed.add(item);
          if (renewed.has(item)) watched.delete(item);
        }
        if (!watched.size) watch.stop?.();
      });
      for (const item of watched.keys()) observer.observe(item, { childList: true, characterData: true, characterDataOldValue: true, subtree: true });
      const timer = setTimeout(() => watch.stop?.(), messages.observeMs);
      watch.stop = () => {
        clearTimeout(timer);
        observer.disconnect();
        watched.clear();
        delete watch.stop;
      };
    }
    // Use the browser's normalized type and form owner for the submit watch.
    const submitter = tag === 'button' && field.type === 'submit'
      || tag === 'input' && (field.type === 'submit' || field.type === 'image');
    const form = submitter ? field.form : null;
    const sends = element.isConnected && form !== null && !element.matches(':disabled');
    preparation = { prepared_sends: sends };
    // :invalid reads native validity without firing the page's invalid handler.
    if (sends && form !== null && !Element.prototype.hasAttribute.call(form, 'novalidate') && !element.hasAttribute('formnovalidate')) {
      const controls = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements')!.get!.call(form) as HTMLFormControlsCollection;
      const invalid = [...controls].find(item => item.matches(':invalid:not(fieldset)')) as HTMLInputElement | undefined;
      if (invalid !== undefined) {
        const name = invalid.getAttribute('aria-label') || invalid.getAttribute('name') || invalid.id || 'a field';
        preparation = { prepared_sends: false,
          prepared_unsent: `The form was not sent: ${name}: ${invalid.validationMessage || 'is not valid'}` };
      }
    }
  }
  let observesFrameNavigation = false;
  let observesForm = false;
  let observesNamedLink = false;
  if (navigationToken != null) {
    const link = element.closest('a:any-link, area[href]');
    const native = element.closest('button, input, select, textarea, label');
    const control = (native?.localName === 'label' ? (native as HTMLLabelElement).control : native) as HTMLInputElement | null;
    const form = control?.form ?? element.closest('form');
    observesForm = !!form;
    const source = described.defaultView;
    if (source && (link || form) && (owner || /^https?:/i.test(described.URL))) {
      // Keep the receipt above the affected frames, so replacing an intermediate parent
      // also keeps the evidence of which frame Chrome navigated.
      const { host, localDocument, frameTree, namedFrame } = actionFrames(source);
      const holder = host as Window & FrameNavigationWorld;
      const state: FrameNavigationState = { token: navigationToken, source: new WeakRef(element), armed: false, stop: new AbortController() };
      if (form && source !== host && host === source.top) state.topForm = {};
      const blankSlots = new WeakMap<Document, number>();
      let slot = 0;
      for (const { view: candidate, doc } of frameTree()) {
        if (candidate === host || candidate === source) continue;
        const context = candidate as Window & FrameNavigationWorld & { navigation?: EventTarget & { currentEntry?: unknown } };
        if (!context.navigation) continue;
        const destination = ++slot;
        const inheritedUrl = inlineOwner(doc)?.URL;
        if (inheritedUrl && /^about:blank(?:[?#].*)?$/.test(doc.URL) && context.navigation.currentEntry === null) {
          blankSlots.set(doc, destination);
        }
        context.recuedFrameNavigation = { slot: destination, state, ...(inheritedUrl ? { inlineOwner: inheritedUrl } : {}) };
        context.navigation.addEventListener('navigate', received => {
          if (!state.armed || !received.isTrusted || state.receipt === null || localDocument(candidate) !== doc
            || inheritedUrl !== undefined && inlineOwner(doc)?.URL !== inheritedUrl) return;
          const event = received as Event & { sourceElement?: Element; signal: AbortSignal; downloadRequest?: string | null };
          const origin = event.sourceElement;
          // Chrome supplies the actual submitting element, including a submitter changed by
          // a page handler. A background frame refresh supplies no matching source element.
          if (!origin || origin.ownerDocument !== described || event.downloadRequest != null || !event.signal
            || origin !== link && !(form && (origin === form || (origin as HTMLInputElement).form === form))) return;
          const previous = state.receipt;
          state.receipt = previous && previous.slot !== destination && (previous.sameDocumentCommit || !previous.event.signal.aborted)
            ? null : { slot: destination, event };
        }, { capture: true, signal: state.stop.signal });
      }
      // A named target can be created by a site handler, even with no other
      // frames to watch before the action.
      const namesFrame = (target: string | null | undefined) => Boolean(target && !target.startsWith('_'));
      const base = [...described.querySelectorAll('base[target]')]
        .find(candidate => candidate.namespaceURI === 'http://www.w3.org/1999/xhtml');
      observesNamedLink = Boolean(link && !link.hasAttribute('download')
        && namesFrame(link.getAttribute('target') || base?.getAttribute('target')));
      const canCreateDestination = namesFrame((link ?? form)?.getAttribute('target'))
        || namesFrame(control?.getAttribute('formtarget')) || namesFrame(base?.getAttribute('target'));
      // A form in the only child frame may still replace its parent. Keep
      // the host's identity even when there are no other child slots.
      const observesDestinations = slot > 0 || canCreateDestination || Boolean(form && source !== source.top);
      // This binding also identifies the native source if it navigates an existing tab.
      if (observesDestinations || form) {
        holder.recuedFrameNavigation?.state.stop.abort();
        const createdFrames = new WeakMap<Document, NamedFrameTarget>();
        const target = (name: string): NamedFrameTarget | undefined => {
          const match = namedFrame(name);
          if (!match) return;
          const { view, doc } = match;
          const context = view as Window & FrameNavigationWorld & { navigation?: { currentEntry: unknown } };
          if (view === host || view === source || !/^about:blank(?:[?#].*)?$/.test(doc.URL)
            || context.navigation?.currentEntry !== null) return;
          const slot = blankSlots.get(doc);
          if (slot !== undefined) return slot;
          const owner = inlineOwner(doc);
          const frame = frameOwner(view.frameElement);
          if (!owner || !frame) return;
          const saved = createdFrames.get(doc);
          if (saved) return saved;
          const parent = frame.ownerDocument;
          const ownerUrl = owner.URL;
          const receipt: NamedFrameTarget = { observe: () => {
            if (!frame.isConnected || frame.ownerDocument !== parent || frameWindow(frame) !== view
              || owner.URL !== ownerUrl || !owner.defaultView || localDocument(owner.defaultView) !== owner
              || (parent !== owner && inlineOwner(parent) !== owner)) return null;
            const current = frameDocument(frame);
            if (current === doc) return 'pending';
            if (!current || !/^https?:/i.test(current.URL) || localDocument(view) !== current) return 'unreadable';
            // Mark only the document now occupying the original WindowProxy.
            // The Chrome listing will supply its browser-issued document ID.
            context.recuedFrameNavigation = { state, created: true, inlineOwner: ownerUrl };
            return 'committed';
          } };
          createdFrames.set(doc, receipt);
          return receipt;
        };
        state.named = { target, ...(link ? { link: new WeakRef(link) } : { form: new WeakRef(form!) }) };
        (source as Window & FrameNavigationWorld).recuedFrameNavigation = { state };
        holder.recuedFrameNavigation = { host: true, state };
        state.stop.signal.addEventListener('abort', () => { delete state.receipt; delete state.named; }, { once: true });
        host.setTimeout(() => state.stop.abort(), 30_000);
        observesFrameNavigation = observesDestinations;
      }
    }
  }
  return { outputs: { url: owner?.URL ?? described.URL, title: cut(described.title), role, label: cut(label), protected: isProtected,
    ...(protectedKind !== undefined ? { protected_kind: protectedKind } : {}),
    ...(stable !== undefined ? { stable_selector: stable } : {}), ...preparation, ...focusSource,
    ...(observesFrameNavigation ? { observes_frame_navigation: true as const } : {}),
    ...(observesForm ? { observes_form: true as const } : {}),
    ...(observesNamedLink ? { observes_named_link: true as const } : {}) } };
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
  const { page, ref, selector, max_chars, max_value_chars, data_format, transcript_from, table_from, bind_frames } = args;
  if (bind_frames !== undefined && (bind_frames !== true || page === undefined || ref !== undefined
    || selector !== undefined || data_format !== undefined || args.preserve_structure === true)) {
    return { error: 'bind_frames needs a whole-page read of a document by its handle.' };
  }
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
  if (ref !== undefined && !isBrowserElementRef(ref)) {
    return { error: 'A ref looks like e12.' };
  }
  if (selector !== undefined && (typeof selector !== 'string' || selector.trim() === '')) {
    return { error: 'The selector is empty.' };
  }
  if (ref !== undefined && selector !== undefined) return { error: 'Give a ref or a selector, not both.' };
  if (ref !== undefined && handle === undefined) return { error: 'A ref needs the page it came from.' };
  if (data_format === 'form_data' && (handle === undefined || ref === undefined && selector === undefined)) {
    return { error: 'form_data needs an observed page and a ref or selector for a native form or its control.' };
  }
  if (data_format === 'transcript' && (handle === undefined || ref === undefined && selector === undefined)) {
    return { error: 'A transcript needs an observed page and a ref or selector for one media player.' };
  }
  if (data_format !== undefined && data_format !== 'form_data' && data_format !== 'transcript') {
    return { error: 'The read format is unsupported.' };
  }
  if (transcript_from !== undefined && (data_format !== 'transcript' || typeof transcript_from !== 'number'
    || !Number.isSafeInteger(transcript_from) || transcript_from < 0)) {
    return { error: 'The transcript offset is a nonnegative cue index.' };
  }
  if (table_from !== undefined && (data_format !== undefined || bind_frames !== undefined || typeof table_from !== 'number'
    || !Number.isSafeInteger(table_from) || table_from < 0)) {
    return { error: 'The table offset is a nonnegative count of body rows.' };
  }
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
    scope: { ...(ref !== undefined ? { ref: ref as string } : {}), ...(selector !== undefined ? { selector: selector as string } : {}),
      ...(data_format === 'form_data' || data_format === 'transcript' ? { data_format } : {}),
      ...(typeof transcript_from === 'number' ? { transcript_from } : {}), ...(typeof table_from === 'number' ? { table_from } : {}),
      ...(bind_frames === true ? { bind_frames } : {}) },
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
  shape: Record<string, 'string' | 'boolean' | 'number' | 'object'>,
  /** Keys an answer may hold beside the shape's, of these types. */
  optional: Record<string, 'string' | 'boolean' | 'number' | 'object'> = {},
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
  if (reply.form_scope === 'ambiguous') return error('selector_not_found', 'The form_data selector matched multiple elements. Choose one observed form or its control.');
  if (reply.form_scope === 'unavailable') return error('selector_not_found', 'The form_data scope needs a readable native form or its control.');
  if (reply.transcript_scope === 'ambiguous') return error('selector_not_found', 'The transcript selector matched multiple elements. Choose one observed player.');
  if (reply.transcript_scope === 'unavailable') return error('selector_not_found', 'The transcript scope needs a readable video or audio player.');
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
    { loading: 'boolean', structure_complete: 'boolean', structure_root: 'string', structure_scoped: 'boolean', selector_matches: 'number',
      selected_index: 'number', document_response_status: 'number' });
  if (outcome.status === 'ok' && outcome.outputs?.document_response_status !== undefined
    && !isBrowserDocumentResponseStatus(outcome.outputs.document_response_status)) {
    return { status: 'error', error: { code: 'unknown', message: 'bridge: invalid document response status' } };
  }
  if (outcome.status === 'ok' && outcome.outputs && (outcome.outputs.selector_matches !== undefined || outcome.outputs.selected_index !== undefined)
    && (!Number.isSafeInteger(outcome.outputs.selector_matches) || Number(outcome.outputs.selector_matches) < 1
      || !Number.isSafeInteger(outcome.outputs.selected_index) || Number(outcome.outputs.selected_index) < 1
      || Number(outcome.outputs.selected_index) > Number(outcome.outputs.selector_matches))) return { status: 'error', error: { code: 'unknown', message: 'bridge: invalid selector selection evidence' } };
  return outcome;
};

export const formDataOutcome = (
  answer: unknown,
  document: { tab_id: number; document_id: string },
  options: { pattern?: string; blockedMessage: string },
): ActionExecutorOutcome => {
  const outcome = pageReadOutcome(answer, document, options, { url: 'string', title: 'string', form_data: 'object' },
    { control_name: 'string', form_controls: 'object', only_hidden_inputs_omitted: 'boolean' });
  if (outcome.status === 'ok' && (!isBridgeFormData(outcome.outputs?.form_data)
    || outcome.outputs?.form_controls !== undefined && !isBridgeFormControls(outcome.outputs.form_controls))) {
    return { status: 'error', error: { code: 'unknown', message: 'bridge: invalid form data evidence' } };
  }
  return outcome;
};

export const transcriptOutcome = (
  answer: unknown,
  document: { tab_id: number; document_id: string },
  options: { pattern?: string; blockedMessage: string },
): ActionExecutorOutcome => {
  const outcome = pageReadOutcome(answer, document, options, { url: 'string', title: 'string', transcript: 'object' });
  return outcome.status === 'ok' && !isBridgeMediaTranscript(outcome.outputs?.transcript)
    ? { status: 'error', error: { code: 'unknown', message: 'bridge: invalid timed caption evidence' } } : outcome;
};

/** `describePageElement`'s answer from one document (see `pageReadOutcome`). */
export const describeOutcome = (
  answer: unknown,
  document: { tab_id: number; document_id: string },
  options: { pattern?: string; blockedMessage: string },
): ActionExecutorOutcome => pageReadOutcome(answer, document, options,
  { url: 'string', title: 'string', role: 'string', label: 'string', protected: 'boolean' },
  // Slice W — when the executor asked for it.
  { stable_selector: 'string', prepared_sends: 'boolean', prepared_unsent: 'string', protected_kind: 'string',
    focus_source_url: 'string', focus_source_title: 'string', inline_frame_url: 'string',
    observes_frame_navigation: 'boolean', observes_form: 'boolean', observes_named_link: 'boolean' });

/** The `executeInDocument` of `BridgeBrowserApi` over chrome.scripting, which
 *  the extension and the real-Chrome fixture both use. Chrome refuses a
 *  `document_id` that has gone; without one it runs in the tab's top document.
 *  `frame_id` is 0 for a tab's top document (slice R). */
export const executeInChromeDocument = (scripting: DocumentScripting) => async (
  target: { tab_id: number; document_id?: string },
  func: (...args: any[]) => unknown,
  args: readonly unknown[],
  options?: { immediate?: boolean; world?: 'MAIN' },
): Promise<{ document_id: string; result: unknown; frame_id?: number } | null> => {
  const results = await scripting.executeScript({
    target: { tabId: target.tab_id, ...(target.document_id !== undefined ? { documentIds: [target.document_id] } : {}) },
    ...(options?.immediate ? { injectImmediately: true } : {}),
    ...(options?.world ? { world: options.world } : {}),
    func,
    args,
  });
  const first = results[0];
  return first && typeof first.documentId === 'string'
    ? { document_id: first.documentId, result: first.result, ...(typeof first.frameId === 'number' ? { frame_id: first.frameId } : {}) }
    : null;
};

/** Chrome delivers uncaught page exceptions only in the page world. Relay
 * an empty signal to the isolated submit observer. No page globals, handler
 * replacements, exception data or authority over success or failure. */
export const observePageScriptErrors = (expectedUrl: string, signal: string, lifetime: number): void => {
  if (location.href !== expectedUrl || document.documentElement.hasAttribute('data-recued-owner-surface')) return;
  const controller = new AbortController();
  const options = { capture: true, passive: true, signal: controller.signal };
  const timer = setTimeout(() => controller.abort(), lifetime);
  window.addEventListener(signal + '-end', () => { clearTimeout(timer); controller.abort(); }, options);
  window.addEventListener('error', event => {
    if (event.isTrusted && event.target === window && event instanceof ErrorEvent) window.dispatchEvent(new Event(signal));
  }, options);
};

/** Consume the browser's form outcome evidence in the document that performed the write. Injected. */
export const readPageFormOutcome = (id: number): FormSubmissionOutcome | null => {
  if (document.documentElement.hasAttribute('data-recued-owner-surface')) return null;
  const receipt = (globalThis as PageInteractionWorld).recuedFormOutcomes?.pending.get(id);
  if (!receipt) return null;
  const outcome = receipt.outcome();
  receipt.release();
  return outcome;
};

/** D-335 slice R — how long a tab's frames are waited for. A frame still loading answers as soon as
 *  it can; past this, the frames from another site are named as ones the Bridge cannot read. */
export const PAGE_FRAMES_WAIT_MS = 2_000;

type ReadableFrameSlot = {
  element: HTMLIFrameElement | HTMLEmbedElement; child: Window; src: string; parent: Document; document: Document; url: string;
};
type EmbeddedFrameSlot = ReadableFrameSlot & { element: HTMLEmbedElement };
type FrameSlot = { element: HTMLIFrameElement; child: Window; src: string } | ReadableFrameSlot;
type FrameObservationWorld = typeof globalThis & {
  recuedFrameObservation?: { id: string; url: string; slots: Map<string, FrameSlot> };
  recuedFrameRead?: { id: string; path: string; slot: WeakRef<ReadableFrameSlot> };
};

/** Recheck the original iframe elements after collecting the document IDs. Injected in the
 * same document that inspected them. A removed, moved or retargeted iframe stays unread. */
export const verifyFrameObservation = (id: string): string[] => {
  const seen = (globalThis as FrameObservationWorld).recuedFrameObservation;
  if (seen?.id !== id || seen.url !== location.href || document.documentElement.hasAttribute('data-recued-owner-surface')) return [];
  const uniqueOpaqueChild = (owner: HTMLIFrameElement, parent: Window): boolean => {
    if (owner.getRootNode().nodeType !== Node.DOCUMENT_FRAGMENT_NODE || parent.length > 4_096) return false;
    const openShadow = (globalThis as typeof globalThis & {
      chrome?: { dom?: { openOrClosedShadowRoot?: (element: Element) => ShadowRoot | null | undefined } };
    }).chrome?.dom?.openOrClosedShadowRoot;
    if (!openShadow) return false;
    const indexed = new Set(Array.from({ length: parent.length }, (_, index) => parent.frames[index]));
    const roots: Array<Document | ShadowRoot> = [owner.ownerDocument];
    let scanned = 0;
    let matched = false;
    for (let i = 0; i < roots.length; i++) {
      for (const element of roots[i]!.querySelectorAll('*')) {
        if (++scanned > 16_384 || roots.length > 256) return false;
        let shadow: ShadowRoot | null | undefined;
        try { shadow = openShadow(element); } catch { return false; }
        if (shadow) roots.push(shadow);
        if (element.matches('object,embed,fencedframe') && element.getRootNode() !== owner.ownerDocument) return false;
        if (!element.matches('iframe,frame')) continue;
        const frame = element as HTMLIFrameElement;
        const child = frame.contentWindow;
        if (!child || indexed.has(child) || frame.contentDocument !== null) continue;
        if (frame !== owner || matched) return false;
        matched = true;
      }
    }
    return matched;
  };
  const verified: string[] = [];
  for (const [path, slot] of seen.slots) {
    const { element, child, src } = slot;
    if (!element.isConnected || element.src !== src) continue;
    if ('document' in slot) {
      try {
        if (child.frameElement === element && child.document === slot.document && child.location.href === slot.url
          && element.ownerDocument === slot.parent) verified.push(path);
      } catch { /* The original window is now outside the readable origin. */ }
      continue;
    }
    if (slot.element.contentWindow !== child) continue;
    let at: Window | null | undefined = window.top;
    const indices = path.split('.').slice(1);
    const unindexed = indices.at(-1) === 'u';
    for (const index of unindexed ? indices.slice(0, -1) : indices) at = at?.frames[Number(index)];
    if (unindexed ? at && at === slot.element.ownerDocument.defaultView && child.parent === at && uniqueOpaqueChild(slot.element, at)
      : at === child) verified.push(path);
  }
  return verified;
};

/** The live address and Chrome-issued identity at a slot in this tab's frame tree. */
export interface PageFrame {
  frame_id: number;
  document_id: string;
  url: string;
  path: string;
  read_slot?: string;
  action_target?: true;
  navigation_host?: true;
  navigation_slot?: number;
  navigation_created?: true;
  navigation_owner_url?: string;
}

/** Each frame's own answer to `listChromeFrames`: its address and where it is, nothing it holds,
 *  since a frame on a site the owner listed answers too. Injected, so self-contained. */
export const describePageFrame = (interactionToken?: string, observeUnindexed = false): { url: string; path?: string; owner: boolean; action_target?: true;
  read_slot?: string; navigation_host?: true; navigation_slot?: number; navigation_created?: true; navigation_owner_url?: string } => {
  const shadowSegment = (view: Window): string | undefined => {
    try {
      const frame = view.frameElement as EmbeddedFrameOwner | null;
      if (!frame?.isConnected || frame.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !frame.matches('iframe,frame,object,embed')
        || 'contentWindow' in frame && frame.contentWindow !== view || frame.ownerDocument !== view.parent.document
        || frame.getRootNode().nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
      // The actual owner element gives the interaction an ancestry path even
      // when Chrome leaves this child out of its indexed frame list.
      const owner = frame.ownerDocument;
      const position: (number | 's')[] = [];
      for (let node: Element | null = frame; node && position.length < 64;) {
        let index = 0;
        for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) index++;
        position.push(index);
        if (node.parentElement) {
          node = node.parentElement;
          continue;
        }
        const root = node.getRootNode();
        if (root === owner && node === owner.documentElement) return 's' + position.reverse().join('_');
        const host: Element | undefined = (root as ShadowRoot).host;
        if (!host || host.ownerDocument !== owner) return;
        position.push('s');
        node = host;
      }
    } catch { /* The frame's owner is across an origin boundary. */ }
  };
  const indices: (number | string)[] = [];
  let at: Window = window;
  const top = window.top;
  while (at !== top && indices.length < 32) {
    const parent = at.parent;
    let index = 0;
    const length = Math.min(parent.length, 4_096);
    while (index < length && parent.frames[index] !== at) index++;
    if (index === length) {
      const segment = (interactionToken === undefined ? undefined : shadowSegment(at))
        ?? (observeUnindexed && at === window ? 'u' : undefined);
      if (!segment) break;
      indices.push(segment);
    } else {
      indices.push(index);
    }
    at = parent;
  }
  const binding = (globalThis as PageInteractionWorld).recuedFrameTarget;
  const element = binding?.element.deref();
  const targeted = interactionToken !== undefined && binding?.token === interactionToken
    && element?.ownerDocument === document && binding.current(element);
  const witness = (globalThis as FrameNavigationWorld).recuedFrameNavigation;
  const navigation = interactionToken !== undefined && witness?.state.token === interactionToken ? witness : undefined;
  const read = (globalThis as FrameObservationWorld).recuedFrameRead;
  const observed = read?.slot.deref();
  const readSlot = interactionToken !== undefined && interactionToken === read?.id
    && observed?.document === document && observed.url === location.href && observed.element === window.frameElement
    && observed.element.isConnected && observed.element.ownerDocument === observed.parent ? read.path : undefined;
  return { url: location.href, ...(at === top ? { path: ['0', ...indices.reverse()].join('.') } : {}),
    owner: document.documentElement?.hasAttribute('data-recued-owner-surface') === true, ...(targeted ? { action_target: true } : {}),
    ...(readSlot !== undefined ? { read_slot: readSlot } : {}),
    ...(navigation?.host ? { navigation_host: true } : {}),
    ...(navigation?.slot !== undefined ? { navigation_slot: navigation.slot } : {}),
    ...(navigation?.created === true ? { navigation_created: true } : {}),
    ...(navigation?.inlineOwner !== undefined ? { navigation_owner_url: navigation.inlineOwner } : {}) };
};

/** Chrome asks every frame it has a site permission for and leaves out the rest.
 *  Include the top document so the inspected document's ancestry can be checked.
 *  Rejects past {@link PAGE_FRAMES_WAIT_MS}. */
export const listChromeFrames = (scripting: DocumentScripting) => async (tab_id: number, interactionToken?: string, observeUnindexed = false): Promise<PageFrame[]> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const results = await Promise.race([
    scripting.executeScript({ target: { tabId: tab_id, allFrames: true }, func: describePageFrame,
      args: observeUnindexed ? [interactionToken ?? null, true] : interactionToken !== undefined ? [interactionToken] : [],
      injectImmediately: true }),
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('the frames did not answer in time')), PAGE_FRAMES_WAIT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
  const framePath = interactionToken === undefined ? /^0(?:\.\d+){0,32}$/ : /^0(?:\.(?:\d+|s\d+(?:_(?:s|\d+))*)){0,32}$/;
  return results.flatMap((entry) => {
    const answer = entry.result as ReturnType<typeof describePageFrame> | undefined;
    return typeof entry.frameId === 'number' && typeof entry.documentId === 'string'
      && answer && typeof answer.url === 'string' && typeof answer.path === 'string'
      && (framePath.test(answer.path) || observeUnindexed && /^0(?:\.\d+){0,31}\.u$/.test(answer.path))
      && (entry.frameId === 0) === (answer.path === '0') && answer.owner === false
      ? [{ frame_id: entry.frameId, document_id: entry.documentId, url: answer.url, path: answer.path,
        ...(answer.read_slot !== undefined && /^e\d+$/.test(answer.read_slot) ? { read_slot: answer.read_slot } : {}),
        ...(answer.action_target === true ? { action_target: true as const } : {}),
        ...(answer.navigation_host === true ? { navigation_host: true as const } : {}),
        ...(answer.navigation_slot !== undefined ? { navigation_slot: answer.navigation_slot } : {}),
        ...(answer.navigation_created === true ? { navigation_created: true as const } : {}),
        ...(answer.navigation_owner_url !== undefined ? { navigation_owner_url: answer.navigation_owner_url } : {}) }] : [];
  });
};

export const frameObservationId = (html: string): string | undefined =>
  / data-recued-frame="([a-f0-9]{16}):/.exec(html)?.[1];

/** Assign only documents in the verified iframe slots beneath the inspected document. Ambiguous
 *  slots and ungranted or blocked ancestors cannot name a page. Reviewed reads pass no listing. */
export const settleFrames = (html: string, tab_id: number, frames: readonly PageFrame[] | null,
  blocked: (url: string) => boolean,
  observation?: { id: string; document_id: string; url: string; paths: readonly string[] },
  bindFrames = false,
): string => {
  const NAMED = /<(iframe|frame|embed)((?: [\w-]+(?:="[^"]*")?)*) data-recued-frame="([a-f0-9]+):([\d.]+(?:\.u)?|e\d+|-)">(?:<\/\1>)?/g;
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
  const bySlot = new Map<string, PageFrame | undefined>();
  for (const frame of frames ?? []) {
    byPath.set(frame.path, byPath.has(frame.path) ? undefined : frame);
    if (frame.read_slot !== undefined) bySlot.set(frame.read_slot, bySlot.has(frame.read_slot) ? undefined : frame);
  }
  const source = observation && (frames ?? []).find(frame => frame.document_id === observation.document_id && frame.url === observation.url);
  const verified = new Set(observation?.paths);
  return html.replace(NAMED, (opening, tag: string, attributes: string, id: string, path: string) => {
    const inline = tag !== 'embed' && path.startsWith('e');
    const end = `</${tag}>`;
    const close = tag === 'embed' || (inline && !opening.endsWith(end)) ? '' : end;
    const unread = `<${tag}${attributes} unread="">${close}`;
    if (id !== observation?.id || !source || byPath.get(source.path) !== source || !verified.has(path)) return unread;
    const frame = tag === 'embed' || inline ? bySlot.get(path) : byPath.get(path);
    const src = address(unescape(/ src="([^"]*)"/.exec(attributes)?.[1] ?? ''));
    if (!frame || byPath.get(frame.path) !== frame || !frame.path.startsWith(source.path + '.')
      || !src || address(frame.url)?.origin !== src.origin || blocked(src.href)) return unread;
    let branch = '';
    for (const part of frame.path.split('.')) {
      branch = branch === '' ? part : branch + '.' + part;
      const ancestor = byPath.get(branch);
      if (!ancestor || blocked(ancestor.url)) return unread;
    }
    const liveUrl = bindFrames
      ? ` data-recued-frame-url="${frame.url.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"`
      : '';
    return `<${tag}${attributes} page="${formatPageHandle({ tab_id, document_id: frame.document_id })}"${liveUrl}>${close}`;
  });
};
