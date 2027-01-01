/** D-335 slice J (2026-11-04) — a sequence of steps on one web page, approved once.
 *
 *  The owner: "have the bridge accept [action, action, pause_ms, action] … a login is a
 *  combination of [click username, type, click password, type, submit], and that land in one
 *  approval nicely", and "each step should allow optional success logic, or recued default has
 *  it, or both, for submit a redirection is common for non ajax post, captcha blocks login form
 *  which can be observed sooner (no page redirection for example)".
 *
 *  `core.dom.act { target, page, steps }` runs the steps in order through the Bridge's own
 *  actions, and stops at the first one that cannot be done or whose check fails, saying how far
 *  it got. Recued's checks always run: a typed value must be in its field, a step whose page
 *  then shows a CAPTCHA nobody has solved stops the sequence. A submission may navigate or
 *  update the same document through AJAX. A step's `success_when` checks its observed result;
 *  delivery acknowledgement alone does not establish application acceptance. The host returns
 *  a bounded fresh post-action view, including after a later check stops the batch.
 *
 *  Slice K (2026-11-04) — failure, caught as it happens. The owner: "is it a good idea to have
 *  some FAILED_AT,SUCCESS_WHEN conditions so any step results maybe be caught sooner if applied?"
 *  A step's `fail_when` names what means it went wrong (an error box, a text, an address), and
 *  stops the sequence the moment it holds, while the step's checks still wait; whichever of
 *  `success_when` and `fail_when` holds first decides. And Recued stops by itself when a click or a
 *  sent form leads to an error message it recognizes (the Bridge's `pageProblem`), so a sign-in
 *  that answers "Your password is invalid!" stops then, quoting it, rather than after the wait.
 *  A click on a form's send button counts as sending the form. `expect` was renamed
 *  `success_when` in the same slice, before either was released.
 *
 *  Slice L (2026-11-04) — a field that suggests as you type. The owner: "typically human type on
 *  the input, the dropdown display matching list, then the tricky part is in some case the item
 *  has to be selected for submit (internally the website record the object with id), if none is
 *  selected, the display text is just a text string, and most likely the backend will discard
 *  it". A type step's `pick` names the suggestion to choose, by its text: the Bridge types, waits
 *  for the field's own list, clicks the one that matches and checks the field took it. Not the
 *  first suggestion: the first is often not the one meant (a picker ranks by what is recent or
 *  popular), and a wrong record looks right. None or several matching stops the sequence, listing
 *  the suggestions, so the model picks one by name. */

import { BRIDGE_INSPECT_MAX_VALUE_CHARS, BRIDGE_SCROLL_TO, BRIDGE_TEXT_MAX_CHARS, BRIDGE_UPLOAD_MAX_FILES, BRIDGE_WHEEL_MAX_PIXELS,
  isBridgeVideoFrame, parseBridgeKey, readBridgeScrollAmount, readBrowserAuxiliaryButton, readBrowserClickPoint, readBrowserClickModifiers, readBrowserWheelGesture,
  type BridgeScrollTo, type BrowserAuxiliaryButton, type BrowserClickPoint, type BrowserClickModifier, type BrowserWheelGesture } from './bridge.js';
import { BROWSER_COLLECT_KEYS, BROWSER_DRAFT_MARKER, browserControlId, parseBrowserCollectSpec, parseBrowserDetailCheck, parseBrowserDraftSource,
  distinctRecordStates, parseBrowserRecordCheck, parseBrowserRecordFields, type BrowserRecordCheck,
  parseBrowserFormTarget, parseBrowserSavedCheck, parseBrowserSavedFormCheck, type BrowserFormTarget, type BrowserDetailCheck, type BrowserDraftSource, type BrowserSavedCheck,
  type BrowserSavedFormCheck, type BrowserCollectSpec, type BrowserCollectViolation } from './browser-collect.js';
import { BROWSER_DATA_LATEST_REF, BROWSER_DATA_REF, BROWSER_DATA_TRANSFORMS, browserDataOutputName, browserDataReferenceName, isBrowserDataName, namespacedDataAlias, parseBrowserDataStep, type BrowserDataSchemaStep, type BrowserDataStep, type BrowserDataTransform } from './browser-data.js';
import { isBrowserNumberFormat, type BrowserNumberFormat } from './browser-numeric.js';
import { BROWSER_PLAYBACK_MAX_PLAYERS, readBrowserPlaybackPlayers, type BrowserPlaybackTarget } from './browser-field-evidence.js';

/** What a step may check once it is done, to know it worked. At least one of the checks, and
 *  `seconds` to wait for it (default `BROWSER_ACT_CHECK_SECONDS`). */
export interface BrowserActSuccess {
  /** The tab loads a new page or its address changes (`true`), or neither (`false`). */
  readonly page_changes?: boolean;
  /** The address the tab then shows contains this. */
  readonly url_includes?: string;
  /** An element matching this CSS selector shows. */
  readonly shows?: string;
  /** No element matching this CSS selector is shown. */
  readonly gone?: string;
  /** This text shows: inside `shows` when given, else anywhere on the page. */
  readonly text?: string;
  /** Require a new visible confirmation from this form submission before continuing. */
  readonly fresh?: true;
  readonly seconds?: number;
}

/** Slice K — what means a step went wrong, checked while the step waits and stopping the sequence
 *  as soon as it holds. At least one of the checks. It watches as long as the step's checks do:
 *  `success_when`'s `seconds`, else its own, else `BROWSER_ACT_CHECK_SECONDS`. */
export interface BrowserActFailure {
  /** An element matching this CSS selector shows, such as `.error`. */
  readonly shows?: string;
  /** This text shows: inside `shows` when given, else anywhere on the page. */
  readonly text?: string;
  /** The address the tab shows contains this, such as `/login`. */
  readonly url_includes?: string;
  readonly seconds?: number;
}

export interface BrowserActElement {
  /** A ref from the latest inspection of the page. */
  readonly ref?: string;
  /** Or a CSS selector, read when the step runs. */
  readonly selector?: string;
  /** Slice Y — or what the element shows or is called on the page ("Search Wikipedia", "Next",
   *  "Sign in"), found when the step runs among what a person can act on, as an inspection names
   *  them; `role` ("button", "link", "field", …) narrows it. */
  readonly text?: string;
  readonly role?: string;
  /** Resolve a recorded text target by its complete name and control kind. */
  readonly exact?: true;
  /** D-402 slice G (§4.1) — for an element named by `text`, the item it sits in: the nearest row-like
   *  container (a list item, a table row, a row by its role) that shows every one of these texts. Found
   *  on the server from the page's read and sent as a ref, and checked again by the Bridge just before
   *  the click or the typing, so a list drawn again with another item there acts on nothing. A click
   *  or typing only; a Bridge that checks rows (`row_checks`, 0.0.13). 2026-11-21 — or the card it sits
   *  in (`card`), on a Bridge that checks cards (`card_rows`, 0.0.14). */
  readonly within?: BrowserActWithin;
}

export type BrowserChoiceTarget = { readonly ref: string; readonly selector?: never }
  | { readonly selector: string; readonly ref?: never };

export const isBrowserElementRef = (value: unknown): value is string =>
  typeof value === 'string' && /^e[1-9]\d{0,8}$/.test(value);
export interface BrowserChoiceRanking {
  readonly column: string;
  readonly order: 'min' | 'max';
  readonly format?: BrowserNumberFormat;
}
export const BROWSER_TABLE_CHOICE_MAX_CONTROLS = 3;
export const BROWSER_TABLE_CHOICE_MAX_COMBINATIONS = 12;

/** D-402 slice G — the texts the item around an element shows, one to five. 2026-11-21 (task P) — and, for
 *  an item that is no list item, table row, article or row by its role, the kind of card it is
 *  (`card`): a tag with the test id or the classes every card of the page carries,
 *  `div[data-testid="note-card"]`. The Bridge finds the item as the nearest that matches (`card_rows`). */
export interface BrowserActWithin { readonly text: readonly string[]; readonly card?: string }
/** The most texts one `within` names. */
export const BROWSER_ACT_MAX_WITHIN_TEXTS = 5;
/** 2026-11-21 — a card's kind as `within.card` names it: a tag, then its test id or one to three of its
 *  classes. Nothing else: the Bridge matches it with `closest()`. */
export const BROWSER_ACT_WITHIN_CARD = /^[a-z][a-z0-9-]{0,20}(?:\[data-testid="[\w:.-]{1,100}"\]|(?:\.[A-Za-z][\w-]{1,40}){1,3})$/u;
/** D-402 slice G — a `within` as a step gives it, or why it is none: one text or a list of them. */
export const parseBrowserActWithin = (value: unknown): BrowserActWithin | string => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => key !== 'text' && key !== 'card')) return 'within names the item the element sits in by what it shows: {"text": ["Bob", "Invoice 1043"]}';
  const raw = (value as { text?: unknown }).text;
  const texts = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : [];
  if (texts.length === 0 || texts.length > BROWSER_ACT_MAX_WITHIN_TEXTS
    || !texts.every((one) => typeof one === 'string' && one.trim() !== '' && one.length <= 200)) {
    return `within.text is one text, or up to ${String(BROWSER_ACT_MAX_WITHIN_TEXTS)}, that the item shows, each at most 200 characters`;
  }
  const card = (value as { card?: unknown }).card;
  if (card !== undefined && (typeof card !== 'string' || !BROWSER_ACT_WITHIN_CARD.test(card))) {
    return 'within.card names the kind of card the item is: a tag with its test id or classes, such as div[data-testid="note-card"] or li.result';
  }
  return { text: (texts as string[]).map((one) => one.trim()), ...(typeof card === 'string' ? { card } : {}) };
};

export interface BrowserActChecks {
  readonly success_when?: BrowserActSuccess;
  readonly fail_when?: BrowserActFailure;
}

/** Slice AC (2026-11-06) — the part of the page an action's result shows in, read once the step is
 *  done. The owner: *"model -> read page -> understand the tree -> click+expect_content_from#someething
 *  -> bridge: click return #something.textContent or html"*. A CSS selector, which still names the
 *  part after the step loads a new page, as a ref would not: the step waits for it to show, as
 *  `success_when.shows` does, and answers its outline beside the batch's reads, so "act, then read"
 *  is one step and not a model round. */
export interface BrowserActThenRead {
  readonly then_read?: string;
  readonly then_read_form?: 'outline' | 'text';
}

/** Slice X (2026-11-06) — the tab a step runs on. The owner: *"ideally in recued the model can batch
 *  the 3 tab jobs in one call and recued return all the results in result per tab"*, and *"a task
 *  to open wikipedia is internal basically just check if that url is already in any tabs"*. A step
 *  naming neither runs on the tab of the step before; the first step's is the call's `page`. */
export interface BrowserActTab {
  /** A page handle: from List browser tabs, Open a web page, a read, or an earlier answer. */
  readonly page?: string;
  /** Or an address: the tab showing it ({@link browserDestinationKey}), else a new tab opened for it. */
  readonly url?: string;
}

/** Slice Z — the kinds of secret a type step can ask for, as the ask names them. A closed list, so
 *  the words a model writes for it can never be the secret itself. A sign-in code is used once and
 *  never remembered. */
export const BROWSER_ACT_SECRETS = ['password', 'PIN', 'sign-in code'] as const;
export type BrowserActSecret = typeof BROWSER_ACT_SECRETS[number];
/** Slice Z — the secret kind a step's word names, case aside. */
const secretOf = (value: unknown): BrowserActSecret | undefined => typeof value === 'string'
  ? BROWSER_ACT_SECRETS.find((kind) => kind.toLowerCase() === value.trim().toLowerCase()) : undefined;

/** Slice X — where a `scroll` step goes, as Scroll a web page's `to`. */
export type BrowserActScrollTo = BridgeScrollTo;

export type BrowserDragTarget = ({ readonly ref: string; readonly selector?: never }
  | { readonly selector: string; readonly ref?: never }) & { readonly point?: BrowserClickPoint };

/** Preconditions for one click. The record identifier belongs to the nearest
 *  matching ancestor of the control. These checks never select another target. */
export type BrowserClickTarget = ({ readonly url?: string; readonly form?: never; readonly fields?: never }
  | ({ readonly url: string } & BrowserFormTarget)) & {
  readonly record?: { readonly container: string; readonly selector: string; readonly text: string };
};

export interface BrowserDetailOptions {
  readonly verify?: BrowserDetailCheck;
  readonly limit: number;
  readonly exclude?: { readonly field: string; readonly equals: string };
}

export type BrowserActStep = BrowserActTab & (
  /** Types `value` into the element, as Type into a web page does (a list takes an option, a
   *  checkbox or radio button `true` or `false`). With `submit`, then sends its form. */
  | (BrowserActElement & BrowserActChecks & BrowserActThenRead & { readonly do: 'type'; readonly secret?: undefined;
      readonly submit?: boolean;
      readonly delivery?: 'paste';
      /** Slice L — then picks the field's suggestion with this text, as a person clicks one in the list
       *  that shows as they type. */
      readonly pick?: string } & ({ readonly value: string; readonly value_from?: undefined; readonly value_path?: undefined }
        | { readonly value?: undefined; readonly value_from: string; readonly value_path?: readonly (string | number)[] }))
  /** Slice Z — types the owner's secret of this kind for the field, which the model never holds:
   *  one Recued remembers for the field and its site, else what the owner gives when asked at this
   *  step. */
  | (BrowserActElement & BrowserActChecks & BrowserActThenRead & { readonly do: 'type'; readonly secret: BrowserActSecret;
      readonly value?: undefined; readonly value_from?: undefined; readonly value_path?: undefined;
      readonly submit?: boolean; readonly pick?: undefined; readonly delivery?: undefined })
  | (BrowserActElement & BrowserActChecks & BrowserActThenRead & { readonly do: 'click'; readonly then_read_controlled?: true;
      readonly require_target?: BrowserClickTarget;
      readonly count?: 2 | 3; readonly button?: BrowserAuxiliaryButton;
      readonly point?: BrowserClickPoint; readonly modifiers?: readonly BrowserClickModifier[]; readonly download_wait?: number;
      readonly page_from?: string; readonly page_path?: readonly (string | number)[];
      readonly value_from?: string; readonly value_path?: readonly (string | number)[] })
  /** Slice U — presses `key` in the element, as Press a key on a web page does (Enter in a field
   *  sends its form; Escape closes a dialog; the page's own handlers hear the rest). */
  | (BrowserActElement & BrowserActChecks & BrowserActThenRead & { readonly do: 'press'; readonly key: string })
  /** Sends the form the element is in, as pressing Enter in it would. */
  | (BrowserActElement & BrowserActChecks & BrowserActThenRead & { readonly do: 'submit' })
  /** A pause, a bounded wait for a selector or rendered text to show or go,
   *  or a wait for the address to contain `url_includes`. With only text,
   *  the parser scopes the check to the document body. `until: 'ready'`
   *  checks document readiness independently of rendered content. A playback
   *  wait observes a native player until its uninterrupted span meets the threshold. */
  | { readonly do: 'wait'; readonly seconds?: number; readonly ref?: string; readonly selector?: string;
      readonly playback_seconds?: number; readonly playback_players?: readonly BrowserPlaybackTarget[];
      readonly until?: 'shown' | 'gone' | 'ready';
      readonly text?: string; readonly url_includes?: string; readonly fail_when?: BrowserActFailure }
  /** Slice X — the tab's page as Inspect a web page answers it (an outline), or with `form: 'text'`
   *  as Read a web page's text does: one part (`from` a line, `chars` its size), or with `find` the
   *  sections that match. A ref or selector reads only that observed element; from then counts
   *  lines within the element. Changes nothing. */
  | { readonly do: 'read'; readonly form?: 'outline' | 'text' | 'transcript'; readonly data_format?: 'lines' | 'entries' | 'form_data'; readonly find?: string; readonly from?: number;
      readonly chars?: number; readonly ready_seconds?: number; readonly ref?: string; readonly selector?: string; readonly as?: string;
      readonly urls?: readonly string[]; readonly urls_from?: string; readonly url_field?: string;
      readonly track_details?: BrowserDetailOptions; readonly check_record?: BrowserRecordCheck;
      readonly capture_before?: true | Pick<BrowserSavedCheck, 'fields'>; readonly verify_saved?: BrowserSavedCheck | BrowserSavedFormCheck;
      readonly draft_source?: BrowserDraftSource; readonly verify_draft?: true }
  /** A collection ends browser steps unless it is followed only by other
   *  single-page collections without Next. Data steps may follow either. */
  | (BrowserCollectSpec & { readonly do: 'collect'; readonly as?: string })
  | BrowserDataStep
  /** Capture a table through read_table; neither target selects the first table. `from` skips that many
   *  body rows: a cut capture's `next_step` carries it (2026-12-21). */
  | { readonly do: 'table'; readonly ref?: string; readonly selector?: string; readonly from?: number;
      readonly choices?: readonly BrowserChoiceTarget[]; readonly choose?: BrowserChoiceRanking;
      readonly link_column?: string;
      readonly expected_unique_headers?: readonly string[]; readonly as?: string }
  /** Slice AD (2026-11-06) — a question about the tab's page, answered by a separate model from up to
   *  40,000 characters of its text, as Ask a web page answers one, `from` a line on a long page; the
   *  asks of several tabs side by side, where three Ask a web page calls ran one after another (E). */
  | { readonly do: 'ask'; readonly question: string; readonly from?: number }
  /** Scrolls the tab's page or an element's panel. Left and right move horizontally.
   *  `screen` counts down from the top. */
  | (BrowserActElement & { readonly do: 'scroll'; readonly to?: BrowserActScrollTo; readonly screen?: number;
      readonly percent?: number; readonly viewports?: number })
  /** Slice X (Bridge 0.0.8) — loads `address` in the tab, as following a link would. */
  | (BrowserActThenRead & { readonly do: 'go'; readonly address: string })
  /** Slice X (Bridge 0.0.8) — the tab's back button, its reload, and closing it. */
  | (BrowserActThenRead & { readonly do: 'back' })
  | (BrowserActThenRead & { readonly do: 'reload' })
  | { readonly do: 'close' }
  /** Slice X (Bridge 0.0.8) — points at the element, for a menu that opens under the pointer. */
  | (BrowserActElement & BrowserActThenRead & { readonly do: 'hover' })
  | (BrowserActElement & BrowserActThenRead & BrowserWheelGesture & { readonly do: 'wheel' })
  | (BrowserActElement & BrowserActThenRead & { readonly do: 'seek'; readonly at_seconds: number;
      readonly then_capture?: { readonly source_url: string; readonly start_seconds?: number; readonly end_seconds?: number } })
  | (BrowserDragTarget & BrowserActThenRead & { readonly do: 'drag'; readonly drop: BrowserDragTarget;
      readonly modifiers?: readonly BrowserClickModifier[] })
  /** D-335 slice AP (2026-11-07) — saves a file the page links to among the owner's files: the link (an
   *  element by ref, selector or text, its `href` or `src`) or the file's `address`, fetched as the page
   *  would fetch it. Changes nothing on the page; answers the file's ref beside the tab's reads. */
  | (BrowserActElement & { readonly do: 'download'; readonly address?: string })
  /** Selects files in an input or drops them onto an observed area. Approval names every file. */
  | (BrowserActElement & { readonly do: 'upload'; readonly delivery?: 'drop' } & ({ readonly file: string; readonly files?: never }
    | { readonly files: readonly string[]; readonly file?: never }))
);

/** The owner: "20 steps is fine". */
export const BROWSER_ACT_MAX_STEPS = 20;
export const BROWSER_ACT_TABLE_MAX_EXPECTED_HEADERS = 128;
/** The longest one wait or one check may take. 2026-11-21 (D-402, benchmark task H, live) — was 10: a page that draws
 *  its content 10 s after it loads (quotes.toscrape.com/js-delayed: `delayInMilliseconds = 10000`) could not be waited
 *  for in one step, and a recipe that opens a page waits for it in one. A wait or check ends as soon as what it waits
 *  for shows or the page moves on, so a longer bound costs nothing on a quicker page; a sequence's waiting, all
 *  together, stays within {@link BROWSER_ACT_MAX_TOTAL_WAIT_SECONDS}. A click or a sent form watched longer than a
 *  Bridge before 0.0.14 watches needs one that can (`long_watches`, `BRIDGE_SHORT_WATCH_MAX_MS`). */
export const BROWSER_ACT_MAX_WAIT_SECONDS = 30;
/** All the waiting and checking one sequence asks for, together. */
export const BROWSER_ACT_MAX_TOTAL_WAIT_SECONDS = 30;
/** How long a check waits when its step names no `seconds`. */
export const BROWSER_ACT_CHECK_SECONDS = 5;
/** Slice L — how long a type step with `pick` waits for its suggestion to show: a picker asks its
 *  site as you type, a short while after the last key. */
export const BROWSER_ACT_PICK_SECONDS = 5;
/** The most of a suggestion's text `pick` names. */
const MAX_PICK = 200;
/** The longest a typed value or a selector may be. */
const MAX_SELECTOR = 1_000;

/** Slice X — the longest address a step names. */
const MAX_ADDRESS = 2_048;
/** Slice X — the longest text a `read` step's `find` looks for. */
const MAX_FIND = 200;
/** Slice X — the most characters one `read` step's part may hold, as Inspect a web page's `chars`. */
export const BROWSER_ACT_READ_MAX_CHARS = 60_000;
/** Slice X — the most screens a `scroll` step names, as Scroll a web page's `screen`. */
const MAX_SCREEN = 100;
/** Slice AC — the most characters of the part a step's `then_read` names its answer holds, as what
 *  an action changed does (slice T). */
export const BROWSER_ACT_THEN_READ_CHARS = 4_000;
/** Slice AD — the longest question an `ask` step puts. */
const MAX_QUESTION = 500;
/** Slice AD — how much of a page's text an `ask` step puts to its model, as Ask a web page does
 *  (`ASK_CHARS`, `scripts/generate-browser-toolkit.mjs`): about 10,000 tokens, which most free
 *  models take in one call. */
export const BROWSER_ACT_ASK_CHARS = 40_000;

/** Slice X — every step may name its tab. */
const TAB_KEYS = ['page', 'url'];
/** Slice Y — the ways a step names its element. */
const ELEMENT_KEYS = ['ref', 'selector', 'text', 'role', 'exact'];
const STEP_KEYS: Readonly<Record<BrowserActStep['do'], readonly string[]>> = {
  type: ['do', ...ELEMENT_KEYS, 'within', 'value', 'value_from', 'value_path', 'secret', 'delivery', 'submit', 'pick', 'success_when', 'fail_when', 'then_read', 'then_read_form', ...TAB_KEYS],
  click: ['do', ...ELEMENT_KEYS, 'within', 'require_target', 'page_from', 'page_path', 'value_from', 'value_path', 'count', 'button', 'point', 'modifiers', 'download_wait', 'success_when', 'fail_when', 'then_read', 'then_read_controlled', 'then_read_form', ...TAB_KEYS],
  press: ['do', ...ELEMENT_KEYS, 'key', 'success_when', 'fail_when', 'then_read', 'then_read_form', ...TAB_KEYS],
  submit: ['do', ...ELEMENT_KEYS, 'success_when', 'fail_when', 'then_read', 'then_read_form', ...TAB_KEYS],
  wait: ['do', 'seconds', 'ref', 'selector', 'playback_seconds', 'playback_players', 'until', 'text', 'url_includes', 'fail_when', ...TAB_KEYS],
  read: ['do', 'form', 'data_format', 'find', 'from', 'chars', 'ready_seconds', 'ref', 'selector', 'as', 'urls', 'urls_from', 'url_field', 'track_details', 'check_record', 'capture_before', 'verify_saved', 'draft_source', 'verify_draft', ...TAB_KEYS],
  collect: ['do', ...BROWSER_COLLECT_KEYS, 'as', ...TAB_KEYS],
  data: ['do', 'source', 'pipeline', 'classify', 'describe', 'return', 'select', 'as', 'retain'],
  table: ['do', 'ref', 'selector', 'from', 'choices', 'choose', 'link_column', 'expected_unique_headers', 'as', ...TAB_KEYS],
  ask: ['do', 'question', 'from', ...TAB_KEYS],
  scroll: ['do', ...ELEMENT_KEYS, 'to', 'screen', 'percent', 'viewports', ...TAB_KEYS],
  go: ['do', 'address', 'then_read', 'then_read_form', ...TAB_KEYS],
  back: ['do', 'then_read', 'then_read_form', ...TAB_KEYS],
  reload: ['do', 'then_read', 'then_read_form', ...TAB_KEYS],
  close: ['do', ...TAB_KEYS],
  hover: ['do', ...ELEMENT_KEYS, 'then_read', 'then_read_form', ...TAB_KEYS],
  wheel: ['do', ...ELEMENT_KEYS, 'direction', 'pixels', 'point', 'modifiers', 'then_read', 'then_read_form', ...TAB_KEYS],
  seek: ['do', ...ELEMENT_KEYS, 'at_seconds', 'then_capture', 'then_read', 'then_read_form', ...TAB_KEYS],
  drag: ['do', 'ref', 'selector', 'point', 'drop', 'modifiers', 'then_read', 'then_read_form', ...TAB_KEYS],
  download: ['do', ...ELEMENT_KEYS, 'address', ...TAB_KEYS],
  upload: ['do', ...ELEMENT_KEYS, 'file', 'files', 'delivery', ...TAB_KEYS],
};
/** Slice Y — the longest text a step names an element by, and its role. */
export const BROWSER_ACT_MAX_ELEMENT_TEXT = 200;
export const BROWSER_ACT_MAX_VALUE_PATH_PARTS = 32;
export const BROWSER_ACT_MAX_VALUE_PATH_KEY = 160;
const MAX_ROLE = 40;
/** The kinds, as an error names them. */
const KINDS_SAID = 'type, click, press, submit, wait, read, collect, data, table, ask, scroll, go, back, reload, close, hover, wheel, drag, seek, download or upload';
/** The keys other browser tools name a step's kind by, read as "do" when a step has no "do" and
 *  exactly one of them holds a kind. ⛔ Measured (2026-11-04, `d-335-toolkit-measure.mjs` task C,
 *  qwen3.7-plus): in 3 of 3 runs every sequence was refused, its kind under `"type"` (3 calls),
 *  `"action"` (1) or the page's address (1), and the model then typed and clicked one approval at
 *  a time. */
const KIND_ALIASES = ['type', 'action'] as const;
const isKind = (value: unknown): value is BrowserActStep['do'] =>
  typeof value === 'string' && Object.hasOwn(STEP_KEYS, value);
const SUCCESS_KEYS = ['page_changes', 'url_includes', 'shows', 'gone', 'text', 'fresh', 'seconds'];
const FAILURE_KEYS = ['shows', 'text', 'url_includes', 'seconds'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
/** Slice AE — an http or https address where a page handle goes, which a handle never is. */
const isWebAddress = (value: unknown): boolean => typeof value === 'string' && /^https?:\/\//i.test(value.trim());
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max;

/** Parse again at the Bridge boundary. In particular a misspelled or invalid
 *  condition must never turn a guarded click into an ordinary click. */
export function readBrowserClickTarget(value: unknown): BrowserClickTarget | undefined {
  if (!isRecord(value) || Object.keys(value).some(k => !['url', 'record', 'form', 'fields'].includes(k))) return;
  let url: string | undefined;
  if (value.url !== undefined) {
    if (!text(value.url, MAX_ADDRESS) || !/^https?:\/\//iu.test(value.url) || /[\s\\]/u.test(value.url)) return;
    try {
      const parsed = new URL(value.url);
      if (parsed.username || parsed.password || parsed.href.length > MAX_ADDRESS) return;
      url = parsed.href;
    } catch { return; }
  }
  let target: BrowserClickTarget = url ? { url } : {};
  if ('form' in value || 'fields' in value) {
    const form = parseBrowserFormTarget(value.form, value.fields);
    if (!url || !form) return;
    target = { url, ...form };
  }
  const record = value.record;
  if (record === undefined) return url ? target : undefined;
  if (!isRecord(record) || Object.keys(record).some(k => !['container', 'selector', 'text'].includes(k))
    || !text(record.container, MAX_SELECTOR) || !text(record.selector, MAX_SELECTOR) || !text(record.text, MAX_SELECTOR)) return;
  return { ...target, record: { container: record.container.trim(), selector: record.selector.trim(), text: record.text.trim() } };
}

/** A draft is one closed sequence. Check the submitted steps before alias
 * normalization or wait folding so no additional action can disappear. */
function parseBrowserDraft(raw: unknown[]): BrowserActStep[] | undefined {
  const first = raw[0], last = raw.at(-1);
  if (!isRecord(last) || last.do !== 'read' || last.verify_draft !== true
    || Object.keys(last).some(k => !['do', 'selector', 'verify_draft'].includes(k))
    || typeof last.selector !== 'string' || !last.selector.startsWith('form#') || !browserControlId(last.selector.slice(4))) return;
  const steps: BrowserActStep[] = [];
  if (isRecord(first) && first.draft_source !== undefined) {
    const url = readBrowserClickTarget({ url: first.url })?.url;
    if (!url || first.do !== 'read' || !isRecord(first.draft_source)
      || Object.keys(first).some(k => !['do', 'url', 'draft_source'].includes(k))) return;
    const spec = parseBrowserDraftSource(first.draft_source);
    if (!spec || !browserControlId(spec.into)) return;
    steps.push({ do: 'read', url, draft_source: spec });
  }
  const fills = raw.slice(steps.length, -1);
  if (!fills.length) return;
  const editor = isRecord(fills[0]) && readBrowserClickTarget({ url: fills[0].url })?.url;
  const source = steps[0];
  if (!editor || source?.url && (source.url === editor || new URL(source.url).origin !== new URL(editor).origin)) return;
  const draft = source?.do === 'read' ? source.draft_source : undefined;
  const seen = new Set<string>();
  for (const [index, fill] of fills.entries()) {
    if (!isRecord(fill) || fill.do !== 'type' || !browserControlId(fill.selector) || seen.has(fill.selector)
      || !text(fill.value, BRIDGE_INSPECT_MAX_VALUE_CHARS)
      || Object.keys(fill).some(k => !['do', 'selector', 'value'].includes(k) && !(index === 0 && k === 'url'))) return;
    const slots = fill.value.split(BROWSER_DRAFT_MARKER).length - 1;
    if (slots !== (draft?.copy && fill.selector === draft.into ? 1 : 0)) return;
    seen.add(fill.selector);
    steps.push({ do: 'type', selector: fill.selector, value: fill.value, ...(index ? {} : { url: editor }) });
  }
  if (draft && !seen.has(draft.into)) return;
  steps.push({ do: 'read', selector: last.selector, verify_draft: true });
  return steps;
}

/** A source tab supplied on the step or batch lets a lone go.url name the destination. */
export function normalizeBrowserGoDestination(step: Record<string, unknown>, batchPage?: unknown): Record<string, unknown> {
  if (step.do !== 'go' || step.address !== undefined || !isWebAddress(step.url)
    || (step.page === undefined && !text(batchPage, 512))) return step;
  const { url: address, ...source } = step;
  return { ...source, address };
}

const seconds = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= BROWSER_ACT_MAX_WAIT_SECONDS;

/** Static argument facts, never captured field values or a repaired action. */
interface ActArgumentIssue {
  readonly field?: string;
  readonly code: BrowserCollectViolation['code'];
  readonly message: string;
}

const elementArgumentIssues = (value: {
  readonly ref?: unknown; readonly selector?: unknown; readonly text?: unknown; readonly role?: unknown; readonly exact?: unknown;
}, kind: BrowserActStep['do'], role: unknown = value.role): ActArgumentIssue[] => {
  const issues: ActArgumentIssue[] = [];
  const hasRef = value.ref !== undefined, hasSelector = value.selector !== undefined, hasText = value.text !== undefined;
  const naming = [hasRef, hasSelector, hasText].filter(Boolean).length;
  if (kind === 'download' && naming !== 1) issues.push({ code: 'required',
    message: 'name the link by ref, by selector or by text, or give the file\'s address, one of them' });
  else if (naming > 1 || (naming === 0 && kind !== 'scroll')) issues.push({ code: naming ? 'invalid_value' : 'required',
    message: 'name the element by ref, by selector or by text, one of them'
      + (kind === 'press' ? ' (a key with none is pressed in the field the step before typed into)' : '') });
  if (hasRef && !text(value.ref, 64)) issues.push({ field: 'ref', code: 'invalid_value', message: 'ref is a ref from the latest inspection, such as e12' });
  if (hasSelector && !text(value.selector, MAX_SELECTOR)) issues.push({ field: 'selector', code: 'invalid_value', message: 'selector is a CSS selector' });
  if (hasText && !text(value.text, BROWSER_ACT_MAX_ELEMENT_TEXT)) issues.push({ field: 'text', code: 'invalid_value',
    message: 'text is what the element shows or is called on the page, such as "Sign in"' });
  if (role !== undefined && (!hasText || !text(role, MAX_ROLE))) issues.push({ field: 'role', code: 'invalid_value',
    message: 'role narrows an element named by text, such as "button", "link" or "field"' });
  if (value.exact !== undefined && (value.exact !== true || !hasText || !text(value.role, MAX_ROLE))) {
    issues.push({ field: 'exact', code: 'invalid_value', message: 'exact must be true and name the element by text and its observed role' });
  }
  return issues;
};

const isRetainedTextRef = (value: unknown): value is string => typeof value === 'string'
  && (value === BROWSER_DATA_LATEST_REF || BROWSER_DATA_REF.test(value) || browserDataReferenceName(value) !== undefined);

// A dotted page source may select a field of a named computation, unless
// the same spelling already identifies an explicitly declared operation.
const browserClickPageField = (source: string, steps: readonly BrowserActStep[]): readonly [string, string] | undefined => {
  const [binding, key] = browserDataReferenceName(source)?.split('.') ?? [];
  if (binding === undefined || key === undefined) return;
  const [producer, duplicate] = steps.filter(step => browserDataOutputName(step) === binding);
  if (producer?.do !== 'data' || duplicate || producer.pipeline?.some(op => op.id === key)) return;
  if (key === binding && steps.some(step => step.do === 'data' && browserDataOutputName(step) === undefined
    && step.return?.length === 1 && step.return[0] === key)) return;
  return [binding, key];
};

export const isBrowserActValuePath = (value: unknown): value is readonly (string | number)[] =>
  Array.isArray(value) && value.length > 0 && value.length <= BROWSER_ACT_MAX_VALUE_PATH_PARTS
  && value.every(part => typeof part === 'number' ? Number.isSafeInteger(part) && part >= 0
    : text(part, BROWSER_ACT_MAX_VALUE_PATH_KEY) && !['__proto__', 'constructor', 'prototype'].includes(part));

const typeInputIssues = (value: Record<string, unknown>): ActArgumentIssue[] => {
  const issues: ActArgumentIssue[] = [];
  if (value.value_from !== undefined) {
    const source = namespacedDataAlias(value.value_from) ?? value.value_from;
    if (value.value !== undefined || value.secret !== undefined) issues.push({ field: 'value_from', code: 'invalid_value',
      message: 'choose one input: value, value_from or secret' });
    else if (!isRetainedTextRef(source)) issues.push({
      field: 'value_from', code: 'invalid_value', message: 'Use a returned text data_ref, $name for an earlier named result, or "data:latest" for the last computation in this batch. $input names the input inside a pipeline.',
    });
  }
  if (value.value_path !== undefined && (value.value_from === undefined || !isBrowserActValuePath(value.value_path))) {
    issues.push({ field: 'value_path', code: 'invalid_value',
      message: 'type value_path needs value_from and a path of zero-based array indexes or exact field names' });
  }
  if (value.delivery !== undefined) {
    if (value.delivery !== 'paste') issues.push({ field: 'delivery', code: 'invalid_value', message: 'type delivery is "paste" or omitted' });
    else if (value.secret !== undefined || value.pick !== undefined || value.submit === true || value.value === '') {
      issues.push({ field: 'delivery', code: 'invalid_value', message: 'paste needs nonempty text in value and a separate step for any submit' });
    }
  }
  if (value.secret !== undefined) {
    if (value.value !== undefined) issues.push({ field: 'value', code: 'invalid_value',
      message: 'give value, the text to type, or secret, what kind of secret it is, not both' });
    if (secretOf(value.secret) === undefined) issues.push({ field: 'secret', code: 'invalid_value',
      message: `secret is the kind of secret the field takes: ${BROWSER_ACT_SECRETS.map((kind) => `"${kind}"`).join(', ')}; never the secret itself` });
    if (value.pick !== undefined) issues.push({ field: 'pick', code: 'invalid_value', message: 'a secret is typed, never picked from suggestions' });
  } else if (value.value_from === undefined && (typeof value.value !== 'string' || value.value.length > BRIDGE_TEXT_MAX_CHARS)) issues.push({ field: 'value',
    code: value.value === undefined ? 'required' : 'invalid_value', message: 'value is the text to type' });
  if (value.submit !== undefined && typeof value.submit !== 'boolean') issues.push({ field: 'submit', code: 'invalid_type', message: 'submit is true or false' });
  return issues;
};

export const readBrowserDragTarget = (value: unknown): BrowserDragTarget | undefined => {
  if (!isRecord(value) || Object.keys(value).some(key => key !== 'ref' && key !== 'selector' && key !== 'point')
    || Object.hasOwn(value, 'ref') === Object.hasOwn(value, 'selector')) return undefined;
  const point = readBrowserClickPoint(value.point);
  if (Object.hasOwn(value, 'point') && !point) return undefined;
  const where = point ? { point } : {};
  if (typeof value.ref === 'string' && /^e[1-9]\d{0,8}$/.test(value.ref)) return { ref: value.ref, ...where };
  if (typeof value.selector === 'string' && text(value.selector, MAX_SELECTOR)) return { selector: value.selector.trim(), ...where };
  return undefined;
};

export const browserDragSameTarget = (source: BrowserDragTarget, drop: BrowserDragTarget): boolean =>
  source.ref !== undefined ? source.ref === drop.ref : source.selector === drop.selector;

export const browserDragIssue = (source: BrowserDragTarget, drop: BrowserDragTarget,
  modifiers?: readonly BrowserClickModifier[]): string | undefined => {
  if (!browserDragSameTarget(source, drop)) return;
  const from = source.point, to = drop.point;
  if (!from && !to) return 'the drag source and drop target must be different elements';
  if (!from || !to || from.x === to.x && from.y === to.y) {
    return 'a point drag within an element needs two different points. Put the start at point and the end inside the drop object as point';
  }
  if (modifiers && (modifiers.length !== 1 || modifiers[0] === 'Meta')) {
    return 'drag with these modifiers needs a separate drop target. Within one element, use Control to copy selected field text, Shift to extend selection, or Alt to select link text';
  }
};

/** Canonical references in selection order. Validate the whole selection before looking up any file. */
export const browserActUploadRefs = (input: { file?: unknown; files?: unknown }): string[] | undefined => {
  if (input.file !== undefined && input.files !== undefined) return undefined;
  const values: unknown[] = input.files === undefined ? [input.file] : Array.isArray(input.files) ? Array.from(input.files) : [];
  if (values.length === 0 || values.length > BRIDGE_UPLOAD_MAX_FILES
    || !values.every((value): value is string => typeof value === 'string' && /^file:[0-9a-f]{32}$/.test(value.trim()))) return undefined;
  const refs = values.map(value => value.trim());
  return new Set(refs).size === refs.length ? refs : undefined;
};

/** Whether a step sends a form: the Bridge's `submit` action, which an older Bridge lacks. */
export const browserActStepSubmits = (step: BrowserActStep): boolean =>
  step.do === 'submit' || (step.do === 'type' && step.submit === true);

/** Whether a step may load a new page: a click, a key, a sent form, typing that sends its form or
 *  (slice L) picks a suggestion, since a suggestion can be a link, and (slice X) going to an
 *  address, back, reloading and closing the tab. A step after it that names its element by selector
 *  is on the page it leaves, which cannot be read before then. Waiting, reading, scrolling and
 *  pointing leave the page where it is. */
export const browserActStepMayMove = (step: BrowserActStep): boolean => {
  switch (step.do) {
    // Slice AQ — choosing a file leaves the page where it is, as typing does.
    case 'wait': case 'read': case 'data': case 'ask': case 'scroll': case 'hover': case 'download': case 'upload': return false;
    case 'table': return step.choices !== undefined;
    case 'type': return step.submit === true || step.pick !== undefined;
    case 'collect': return step.max_pages > 1;
    default: return true;
  }
};

/** Slice X — whether a step changes something in the owner's browser, which the batch's one ask
 *  covers: typing, a click, a key, a sent form, back, reloading or closing the tab. Reading,
 *  collecting, going to an address, scrolling, waiting and pointing change nothing there, so a batch
 *  of only those asks nothing ({@link browserActReadsOnly}), on tabs open or ones it opens (opening a
 *  page is a read, D-335 amendment 2026-11-23). */
export const browserActStepWrites = (step: BrowserActStep): boolean =>
  step.do !== 'read' && step.do !== 'ask' && step.do !== 'scroll' && step.do !== 'wait' && step.do !== 'hover'
  // Slice AP — saving a file a page links to changes nothing there.
  && step.do !== 'download' && step.do !== 'data' && (step.do !== 'table' || step.choices !== undefined)
  // 2026-11-23 (the owner: "make Collects that turn pages read too") — a collect reads across pages as well: it
  //   turns them only by the page's own Next link, an address on the same site, as opening a page does. So one that
  //   turns pages asks no more than one that stays, though it leaves its tab on the last page it read.
  && step.do !== 'collect'
  // 2026-11-23 (the owner: "make the go read no ask default too") — going to an address loads a page, as opening one
  //   does, in a tab already open: what the tab showed is left, as a collect leaves it. Back and reloading stay writes
  //   (a reload can send a form again), as closing does.
  && step.do !== 'go';

/** D-335 slice AQ / D-430. A transfer requires its own review or upload permission. */
export const browserActUploads = (steps: readonly BrowserActStep[]): boolean => steps.some((step) => step.do === 'upload');

/** Slice AQ, for a gate holding the call's arguments: whether a `core.dom.act` call puts one of the
 *  owner's files into a page. A trigger's pre-approval (D-341 B1), an ordinary site
 *  pass and the chat switch cannot authorize a transfer. Arguments
 *  that do not parse are no batch to admit. */
export const browserActCallUploads = (input: unknown): boolean => {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return false;
  const call = input as Record<string, unknown>;
  const parsed = parseBrowserActSteps(call.steps, { page: call.page });
  return parsed.ok && browserActUploads(parsed.steps);
};

/** Slice X — whether a batch's steps only read, collect, go to addresses, scroll, wait and point. */
export const browserActReadsOnly = (steps: readonly BrowserActStep[]): boolean =>
  !steps.some(browserActStepWrites);

/** Slice X — whether any step names its own tab, which makes the answer one entry per tab. */
export const browserActNamesTabs = (steps: readonly BrowserActStep[]): boolean =>
  steps.some((step) => step.page !== undefined || step.url !== undefined || step.do === 'click' && step.page_from !== undefined
    || step.do === 'read' && (step.urls !== undefined || step.urls_from !== undefined));

/** Validate all addresses before opening any of them. Preserve their order. */
export const browserReadAddresses = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value) || value.length > BROWSER_ACT_MAX_STEPS) return undefined;
  const grouped = new Set<string>();
  for (const address of value) {
    if (typeof address !== 'string' || !/^https?:\/\//iu.test(address) || address.length > MAX_ADDRESS) return undefined;
    try {
      const url = new URL(address);
      if (url.username || url.password || url.href.length > MAX_ADDRESS || grouped.has(url.href)) return undefined;
      grouped.add(url.href);
    } catch { return undefined; }
  }
  return [...grouped];
};

const normalizedBrowserAddress = (address: string, includeFragment: boolean): string | undefined => {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  let path = url.pathname.replace(/\/+$/, '');
  try {
    path = decodeURI(path);
  } catch {
    // An escape that does not decode stays as it is, on both sides.
  }
  return `${host}${url.port === '' ? '' : `:${url.port}`}${path}${url.search}${includeFragment ? url.hash : ''}`;
};

/** HTTP/S document address, normalized across scheme, www, path escapes and trailing slash. */
export const browserAddressKey = (address: string): string | undefined => normalizedBrowserAddress(address, false);

/** A destination keeps its fragment, which may select a different view in the same document. */
export const browserDestinationKey = (address: string): string | undefined => normalizedBrowserAddress(address, true);

/** Whether two addresses name one document, regardless of fragment. */
export const browserAddressesMatch = (a: string, b: string): boolean => {
  const key = browserAddressKey(a);
  return key !== undefined && key === browserAddressKey(b);
};

export const browserDestinationsMatch = (a: string, b: string): boolean => {
  const key = browserDestinationKey(a);
  return key !== undefined && key === browserDestinationKey(b);
};

/** Whether a step's `success_when` waits for something on the page: `shows`, `gone` or `text`. */
export const browserActWaitsForElement = (success: BrowserActSuccess | undefined): boolean =>
  success !== undefined && (success.shows !== undefined || success.gone !== undefined || success.text !== undefined);

/** Slice K — how long a step's checks run, in seconds: `success_when`'s, else `fail_when`'s, else
 *  {@link BROWSER_ACT_CHECK_SECONDS}. A wait's are its own `seconds`. */
export const browserActStepCheckSeconds = (step: BrowserActStep): number => {
  if (step.do === 'wait') return step.seconds ?? BROWSER_ACT_CHECK_SECONDS;
  if (!('success_when' in step) && !('fail_when' in step)) return BROWSER_ACT_CHECK_SECONDS;
  const checked = step as BrowserActChecks;
  return checked.success_when?.seconds ?? checked.fail_when?.seconds ?? BROWSER_ACT_CHECK_SECONDS;
};

/** How long, in seconds, a click or a sent form watches for its page to start moving, when its
 *  checks depend on that: a form sent with no `success_when` (Recued's own check, that the page
 *  moves on), a `success_when` naming `page_changes` or `url_includes`, or (slice K) a `fail_when`
 *  with nothing on the page to wait for, which watches the same time for the failure. Undefined
 *  for the Bridge's own short watch, which is enough to read the page the tab shows. A watch ends
 *  as soon as the page starts moving, a CAPTCHA shows, or the step's failure does. */
export const browserActStepWatchSeconds = (step: BrowserActStep): number | undefined => {
  if (step.do !== 'click' && step.do !== 'press' && step.do !== 'submit' && step.do !== 'type') return undefined;
  if (step.do === 'type' && step.submit !== true) return undefined;
  const success = step.success_when;
  if (success !== undefined) {
    if (success.page_changes !== undefined || success.url_includes !== undefined) return browserActStepCheckSeconds(step);
    // What shows is waited for afterwards, racing the failure; this watch only reads the page.
    if (browserActWaitsForElement(success)) return undefined;
  }
  if (step.fail_when !== undefined || browserActStepSubmits(step)) return browserActStepCheckSeconds(step);
  return undefined;
};

/** The seconds a step's own waiting and checking may take, as its sequence counts them: a wait's,
 *  a watch for the page to move on (`browserActStepWatchSeconds`), a wait for what
 *  `success_when` says shows, goes or reads, and (slice L) a wait for the suggestion `pick` names. A `fail_when` runs alongside, adding nothing. A click
 *  that turns out to send a form is watched as a send is, which this cannot know in advance and
 *  does not count. */
export const browserActStepWaitSeconds = (step: BrowserActStep): number => {
  if (step.do === 'wait') return step.seconds ?? BROWSER_ACT_CHECK_SECONDS;
  if (step.do === 'read') return step.ready_seconds ?? 0;
  // Slice AC — the part `then_read` names is waited for once the step is done, as a check is.
  const then = ('then_read' in step && step.then_read !== undefined
    || step.do === 'click' && step.then_read_controlled === true) ? BROWSER_ACT_CHECK_SECONDS : 0;
  // Slice X — reading, scrolling, pointing and moving the tab wait only for the Bridge's answer.
  if (step.do !== 'click' && step.do !== 'press' && step.do !== 'submit' && step.do !== 'type') return then;
  const element = browserActWaitsForElement(step.success_when) ? browserActStepCheckSeconds(step) : 0;
  // Slice L — and the wait for the suggestion a pick names.
  const pick = step.do === 'type' && step.pick !== undefined ? BROWSER_ACT_PICK_SECONDS : 0;
  const download = step.do === 'click' ? step.download_wait ?? 0 : 0;
  return (browserActStepWatchSeconds(step) ?? 0) + element + pick + then + download;
};

/** D-347 follow-up (2026-11-08) — the step before a `{"do":"wait","page_changes":true}`, with that
 *  wait as its check (`success_when`, with the wait's `seconds`), or undefined when it cannot take it:
 *  the wait says more than `page_changes: true` and `seconds`, names another tab, or does not follow
 *  a step that moves the page (a click, a press, a sent form, typing sent with `submit`) with no
 *  `success_when` of its own. */
const foldPageChangesWait = (wait: Record<string, unknown>, previous: BrowserActStep | undefined): BrowserActStep | undefined => {
  if (wait.page_changes !== true || previous === undefined) return undefined;
  if (Object.keys(wait).some((key) => !['do', 'page_changes', 'seconds', ...TAB_KEYS].includes(key))) return undefined;
  if (wait.seconds !== undefined && !seconds(wait.seconds)) return undefined;
  if (previous.do !== 'click' && previous.do !== 'press' && previous.do !== 'submit' && previous.do !== 'type') return undefined;
  if ((previous.do === 'type' && previous.submit !== true) || previous.success_when !== undefined) return undefined;
  const sameTab = (key: 'page' | 'url') => wait[key] === undefined
    || (typeof wait[key] === 'string' && (wait[key] as string).trim() === previous[key]);
  if (!sameTab('page') || !sameTab('url')) return undefined;
  return { ...previous, success_when: { page_changes: true, ...(wait.seconds !== undefined ? { seconds: wait.seconds as number } : {}) } };
};

/** The steps of a `core.dom.act` call, checked, or why they cannot run, naming the step as the
 *  model counts them (from 1). Strict: a key no step takes is refused rather than ignored, since
 *  an ignored `submit`, `success_when` or `fail_when` would read as done. A step's kind may come
 *  as `"type"` or `"action"` instead of `"do"` ({@link KIND_ALIASES}); it is returned as `do`. A wait
 *  for `page_changes` right after the step that moves the page is that step's check
 *  ({@link foldPageChangesWait}), so the steps returned can be one fewer than the model wrote.
 *  Slice X: any step may name its tab (`page` or `url`), and the steps that read, scroll, point
 *  and move the tab join the ones that act. */
const parseBrowserActStepsInner = (
  raw: unknown,
  /** Slice AE — the call's own `page`, given by every caller that knows it, so they all read the
   *  first step's tab the same way: with no handle there, a first `go` that names no tab is on the
   *  tab showing its address, and a `page` that is an address names the first step's tab as `url`
   *  would. Left out, neither applies. */
  call?: { readonly page?: unknown },
): { readonly ok: true; readonly steps: readonly BrowserActStep[] } | { readonly ok: false; readonly error: string;
  readonly violations?: readonly BrowserCollectViolation[]; readonly violations_truncated?: true; readonly data_schema_step?: BrowserDataSchemaStep } => {
  const fail = (error: string) => ({ ok: false as const, error });
  if (!Array.isArray(raw) || raw.length === 0) return fail('steps must be a list of at least one step');
  if (raw.length > BROWSER_ACT_MAX_STEPS) return fail(`at most ${BROWSER_ACT_MAX_STEPS} steps, and this has ${raw.length}`);
  if (raw.some(item => isRecord(item) && (Object.hasOwn(item, 'verify_draft') || Object.hasOwn(item, 'draft_source')))) {
    const draft = parseBrowserDraft(raw);
    return draft ? { ok: true, steps: draft } : fail('verify_draft needs only an optional first draft_source read, plain type steps with distinct #ids and literal values (exact url on the first), then a final read with selector form#id and verify_draft:true. Only draft_source.copy uses one [[source]] in the named field. No submit, click, pick or key is allowed.');
  }
  const steps: BrowserActStep[] = [];
  let waiting = 0;
  for (const [index, item] of raw.entries()) {
    const at = `step ${index + 1}`;
    if (!isRecord(item)) return fail(`${at} is not an object`);
    // What the step does: "do", else the one alias that holds a kind. Two that do are refused,
    // since either could be meant.
    const aliased = item.do === undefined ? KIND_ALIASES.filter((key) => isKind(item[key])) : [];
    if (aliased.length > 1) {
      return fail(`${at} says what it does twice, in ${aliased.map((key) => `"${key}"`).join(' and ')}: say it once, in "do"`);
    }
    const kind = aliased.length === 1 ? item[aliased[0]!] : item.do;
    if (kind === undefined) {
      return fail(`${at} has no "do", which says what it does: ${KINDS_SAID}, such as {"do":"click","ref":"e7"}`);
    }
    if (!isKind(kind)) {
      return fail(`${at}: "do" is ${KINDS_SAID}${typeof kind === 'string' ? `, not "${kind.slice(0, 40)}"` : ''}`);
    }
    let value: Record<string, unknown> = aliased.length === 0 ? item
      : { ...Object.fromEntries(Object.entries(item).filter(([key]) => key !== aliased[0])), do: kind };
    value = normalizeBrowserGoDestination(value, call?.page);
    // A wait written using action check vocabulary is accepted only when every
    // condition maps exactly. Conflicting or compound checks stay explicit errors.
    if (kind === 'wait' && value.success_when !== undefined) {
      const success = value.success_when;
      if (!isRecord(success) || !Object.keys(success).length
        || Object.keys(success).some(key => !['shows', 'gone', 'text', 'url_includes', 'seconds', 'page_changes'].includes(key)))
        return fail(`${at}: wait.success_when needs a supported shows/gone/text/url_includes check`);
      const { success_when: _success, ...base } = value;
      const merged: Record<string, unknown> = { ...base };
      const set = (key: string, entry: unknown): boolean => entry === undefined
        || (merged[key] === undefined || merged[key] === entry) && (merged[key] = entry, true);
      if (!set('seconds', success.seconds)) return fail(`${at}: wait seconds conflicts with success_when.seconds`);
      if (success.page_changes !== undefined) {
        if (Object.keys(success).some(key => !['page_changes', 'seconds'].includes(key))) return fail(`${at}: page_changes cannot be combined with other wait.success_when conditions; put the complete success_when on the preceding action`);
        if (!set('page_changes', success.page_changes)) return fail(`${at}: conflicting page_changes checks`);
      } else {
        const targets = ['shows', 'gone', 'url_includes'].filter(key => success[key] !== undefined);
        if (targets.length > 1) return fail(`${at}: wait.success_when chooses one shows/gone/url_includes target; compound checks belong on the action`);
        if (success.gone !== undefined && success.text !== undefined) return fail(`${at}: a gone wait cannot also require text; put compound checks on the action`);
        if (success.shows !== undefined && (!set('selector', success.shows) || !set('until', 'shown'))
          || success.gone !== undefined && (!set('selector', success.gone) || !set('until', 'gone'))
          || !set('text', success.text) || !set('url_includes', success.url_includes)) return fail(`${at}: wait fields conflict with success_when`);
        if (!targets.length && success.text === undefined) return fail(`${at}: wait.success_when needs an actual condition`);
      }
      value = merged;
    }
    // D-347 follow-up (2026-11-08) — a wait for the page to move on, written after the step that moves
    //   it: `{"do":"wait","page_changes":true}`. `page_changes` is that step's check (`success_when`),
    //   and the model wrote it as a wait in 2 of 24 runs of the head to head with browser-use (tasks C
    //   and G), each refused at the cost of a round. It becomes that check: nothing is ignored, the step
    //   watches for the page to move on and fails if it does not. Anywhere else it is refused, saying
    //   where it goes.
    if (kind === 'wait' && value.page_changes !== undefined) {
      const before = steps[steps.length - 1];
      const folded = foldPageChangesWait(value, before);
      if (folded === undefined || before === undefined) {
        return fail(`${at}: page_changes is checked on the step that moves the page, not on a wait: give that click, `
          + 'press or sent form "success_when":{"page_changes":true}');
      }
      waiting += browserActStepWaitSeconds(folded) - browserActStepWaitSeconds(before);
      steps[steps.length - 1] = folded;
      continue;
    }
    const stray = Object.keys(value).filter((key) => !STEP_KEYS[kind].includes(key));
    if (kind === 'drag' && (stray.includes('drop_point') || stray.includes('drop.point'))) {
      return fail(`${at}: Put the end coordinates inside the drop object as "point":{"x":...,"y":...}, beside its ref or selector`);
    }
    if (kind === 'wait' && stray.includes('gone')) return fail(`${at}: wait.gone is not supported. Use {"do":"wait","selector":"<observed selector>","until":"gone","seconds":10}; then add {"do":"read"} to inspect the result. No earlier step in this batch ran`);
    const dataHelp = (): { data_schema_step: BrowserDataSchemaStep } => ({ data_schema_step: { do: 'data', describe:
      [...new Set(Array.isArray(value.pipeline) ? value.pipeline.slice(0, 20).flatMap(item => isRecord(item)
        && typeof item.transform === 'string' && (BROWSER_DATA_TRANSFORMS as readonly string[]).includes(item.transform)
        ? [item.transform as BrowserDataTransform] : []) : [])].slice(0, 6) } });
    if (stray.length > 0) return { ...fail(`${at}: a ${kind} step takes ${STEP_KEYS[kind].join(', ')}, not ${stray.join(', ')}`),
      ...(kind === 'data' ? dataHelp() : {}) };

    if (kind === 'data') {
      const parsed = parseBrowserDataStep(value);
      if (!parsed.ok) return { ...fail(`${at}: ${parsed.error}`), ...dataHelp() };
      steps.push(parsed.step);
      continue;
    }
    if (value.as !== undefined && !isBrowserDataName(value.as)) return fail(`${at}: as needs a safe name starting with a letter`);
    const retainedName = isBrowserDataName(value.as) ? { as: value.as } : {};

    // Slice X — the tab the step runs on: a handle, or the address of the page it shows. Slice AE: a
    // `page` that is an http or https address names it as `url` does, since a handle never is one;
    // the model wrote the address there in both runs of E's task A that asked by batch.
    if (value.page !== undefined && value.url !== undefined) return fail(`${at}: name its tab by page or by url, not both`);
    const pageAddress = isWebAddress(value.page) ? (value.page as string).trim() : undefined;
    // Slice AE — and the first step, naming no tab, on the tab the call's `page` names by address, or
    // (a `go` with no call `page`) the tab showing the address it goes to.
    const firstAddress = index > 0 || call === undefined || value.page !== undefined || value.url !== undefined || value.page_from !== undefined
      || value.urls !== undefined || value.urls_from !== undefined ? undefined
      : isWebAddress(call.page) ? (call.page as string).trim()
        : kind === 'go' && !text(call.page, 512) && typeof value.address === 'string'
          && browserAddressKey(value.address.trim()) !== undefined ? value.address.trim() : undefined;
    const url = pageAddress ?? firstAddress ?? value.url;
    if (value.page !== undefined && pageAddress === undefined && !text(value.page, 512)) {
      return fail(`${at}: page is a page handle, such as one List browser tabs answered`);
    }
    if (url !== undefined && (!text(url, MAX_ADDRESS) || browserAddressKey(url) === undefined)) {
      return fail(`${at}: url is the http or https address of the page the step runs on`);
    }
    const tab: BrowserActTab = value.page !== undefined && pageAddress === undefined ? { page: value.page as string }
      : url !== undefined ? { url: (url as string).trim() } : {};

    // Slice K — what means the step went wrong.
    let failWhen: BrowserActFailure | undefined;
    if (value.fail_when !== undefined) {
      const raw = value.fail_when;
      if (!isRecord(raw)) return fail(`${at}: fail_when is an object`);
      const strayFailure = Object.keys(raw).filter((key) => !FAILURE_KEYS.includes(key));
      if (strayFailure.length > 0) {
        return fail(`${at}: fail_when takes ${FAILURE_KEYS.join(', ')}, not ${strayFailure.join(', ')}`);
      }
      for (const key of ['shows', 'text', 'url_includes'] as const) {
        if (raw[key] !== undefined && !text(raw[key], MAX_SELECTOR)) return fail(`${at}: fail_when.${key} is text`);
      }
      if (raw.seconds !== undefined && !seconds(raw.seconds)) {
        return fail(`${at}: fail_when.seconds is a number above 0, at most ${BROWSER_ACT_MAX_WAIT_SECONDS}`);
      }
      if (raw.shows === undefined && raw.text === undefined && raw.url_includes === undefined) {
        return fail(`${at}: fail_when names a check: shows, text or url_includes`);
      }
      failWhen = raw as BrowserActFailure;
    }
    // Slice AC — the part of the page to read once the step is done (`STEP_KEYS` says which steps).
    if (value.then_read !== undefined && !text(value.then_read, MAX_SELECTOR)) {
      return fail(`${at}: then_read is a CSS selector observed on the page for the part to read after the action. `
        + 'For an unfamiliar returned page, add a separate {"do":"read","form":"text"} step after the action instead of guessing a selector');
    }
    const readControlled = value.then_read_controlled === true;
    if (value.then_read_controlled !== undefined && (!readControlled || value.then_read !== undefined
      || value.count !== undefined && value.count !== 1 || value.button !== undefined || value.point !== undefined
      || value.modifiers !== undefined || value.download_wait !== undefined)) {
      return fail(`${at}: then_read_controlled is true for a single primary click that reads its declared region. Omit then_read, alternate click gestures and download_wait`);
    }
    if (value.then_read_form !== undefined && (value.then_read === undefined && !readControlled
      || (value.then_read_form !== 'outline' && value.then_read_form !== 'text'))) {
      return fail(`${at}: then_read_form is outline or text, and needs then_read or then_read_controlled. `
        + 'To read the whole returned page, remove then_read_form and add a separate {"do":"read","form":"text"} step after the action');
    }
    const thenRead: BrowserActThenRead = {
      ...(value.then_read !== undefined ? { then_read: (value.then_read as string).trim() } : {}),
      ...(value.then_read_form !== undefined ? { then_read_form: value.then_read_form as 'outline' | 'text' } : {}),
    };

    if (kind === 'collect') {
      const singlePage = value.max_pages === 1 && value.next === undefined;
      if (raw.slice(index + 1).some(item => !isRecord(item) || item.do !== 'data'
        && !(singlePage && item.do === 'collect' && item.max_pages === 1 && item.next === undefined))) {
        return fail(`${at}: collect must be the last browser step unless the remaining browser steps are single-page collections without Next. `
          + 'Data steps may follow either. For an observed table with same-URL Next, interleave table, click and wait steps. No earlier step ran');
      }
      const { as: _as, ...fields } = value;
      const collection = parseBrowserCollectSpec(fields);
      if (!collection.ok) return { ...fail(`${at}: ${collection.error}`),
        violations: collection.violations.map(violation => ({ ...violation, path: `steps[${index}].${violation.path}` })),
        ...(collection.violations_truncated ? { violations_truncated: true } : {}) };
      if (collection.spec.checkpoint && (raw.length !== 1 || value.as !== undefined || collection.spec.resume_from && !tab.url)) {
        return fail(`${at}: checkpoint needs a standalone collect without as. Resume at the returned next_url. Use data_ref only after completion.`);
      }
      steps.push({ ...tab, do: 'collect', ...collection.spec, ...retainedName });
      continue;
    }

    if (kind === 'table') {
      if (value.ref !== undefined && value.selector !== undefined
        || value.ref !== undefined && !text(value.ref, MAX_SELECTOR)
        || value.selector !== undefined && !text(value.selector, MAX_SELECTOR)) return fail(`${at}: table takes one observed ref or selector, or neither for the first table`);
      if (value.from !== undefined && (!(typeof value.from === 'number' && Number.isSafeInteger(value.from) && value.from >= 0)
        || value.choices !== undefined)) {
        return fail(`${at}: table from is the number of rows to skip on a plain table read: copy it from a cut capture's next_step`);
      }
      const linkColumn = value.link_column;
      if (linkColumn !== undefined && (!text(linkColumn, 160) || value.choices !== undefined)) {
        return fail(`${at}: table link_column needs an exact data_columns field on a plain table read`);
      }
      let expected: unknown = value.expected_unique_headers;
      if (typeof expected === 'string' && expected.length <= BROWSER_ACT_TABLE_MAX_EXPECTED_HEADERS * (160 * 6 + 4) + 2) {
        // Compiled recipes carry observed heading text as escaped JSON to keep it literal during recipe interpolation.
        try { expected = JSON.parse(expected); } catch { /* The shape check below reports the error. */ }
      }
      if (expected !== undefined && (value.choices !== undefined || !Array.isArray(expected)
        || expected.length < 1 || expected.length > BROWSER_ACT_TABLE_MAX_EXPECTED_HEADERS
        || expected.some(label => typeof label !== 'string' || label.length < 1 || label.length > 160)
        || new Set(expected).size !== expected.length)) {
        return fail(`${at}: expected_unique_headers lists distinct observed headings for a plain table read`);
      }
      const choices: BrowserChoiceTarget[] = [];
      if (value.choices !== undefined) {
        if (!Array.isArray(value.choices) || value.choices.length < 1 || value.choices.length > BROWSER_TABLE_CHOICE_MAX_CONTROLS
          || value.ref === undefined && value.selector === undefined) {
          return fail(`${at}: table choices requires an observed table ref or selector and 1–${BROWSER_TABLE_CHOICE_MAX_CONTROLS} native controls`);
        }
        if (steps.some(step => step.do === 'table' && step.choices !== undefined)) return fail(`${at}: use one table comparison per batch`);
        for (const target of value.choices) {
          if (!isRecord(target) || Object.keys(target).length !== 1) return fail(`${at}: each choice takes one observed ref or selector`);
          if (typeof target.ref === 'string' && /^e[1-9]\d{0,8}$/.test(target.ref)) choices.push({ ref: target.ref });
          else if (text(target.selector, MAX_SELECTOR)) choices.push({ selector: (target.selector as string).trim() });
          else return fail(`${at}: each choice takes one observed ref or selector`);
        }
        if (new Set(choices.map(choice => JSON.stringify(choice))).size !== choices.length) return fail(`${at}: list each choice control once`);
      }
      let choose: BrowserChoiceRanking | undefined;
      if (value.choose !== undefined) {
        const ranking = value.choose;
        if (!choices.length || !isRecord(ranking)
          || Object.keys(ranking).some(key => key !== 'column' && key !== 'order' && key !== 'format')
          || typeof ranking.column !== 'string' || !text(ranking.column, 160) || ranking.column.length > 160
          || ranking.order !== 'min' && ranking.order !== 'max'
          || ranking.format !== undefined && !isBrowserNumberFormat(ranking.format)) {
          return fail(`${at}: choose requires table choices, an exact observed column, order min or max, and an optional numeric format`);
        }
        choose = { column: ranking.column, order: ranking.order, ...(ranking.format ? { format: ranking.format } : {}) };
      }
      steps.push({ ...tab, ...retainedName, do: 'table', ...(typeof value.ref === 'string' ? { ref: value.ref } : {}),
        ...(typeof value.selector === 'string' ? { selector: value.selector } : {}),
        // 0 skips nothing, so it is dropped: the read is the plain one an older Bridge can run.
        ...(typeof value.from === 'number' && value.from > 0 ? { from: value.from } : {}), ...(choices.length ? { choices } : {}),
        ...(typeof linkColumn === 'string' ? { link_column: linkColumn } : {}),
        ...(choose ? { choose } : {}), ...(Array.isArray(expected) ? { expected_unique_headers: expected } : {}) });
      continue;
    }

    if (kind === 'wait') {
      if (value.seconds !== undefined && !seconds(value.seconds)) {
        return fail(`${at}: seconds is a number above 0, at most ${BROWSER_ACT_MAX_WAIT_SECONDS}`);
      }
      if (value.playback_seconds !== undefined) {
        if (typeof value.playback_seconds !== 'number' || !Number.isFinite(value.playback_seconds) || value.playback_seconds <= 0) {
          return fail(`${at}: playback_seconds is a finite number above 0`);
        }
        const grouped = value.playback_players !== undefined;
        const targets = readBrowserPlaybackPlayers(grouped ? value.playback_players
          : [{ ...(value.ref !== undefined ? { ref: value.ref } : {}), ...(value.selector !== undefined ? { selector: value.selector } : {}) }]);
        if (!targets || (grouped && (value.ref !== undefined || value.selector !== undefined))
          || value.until !== undefined || value.text !== undefined || value.url_includes !== undefined || failWhen !== undefined) {
          return fail(`${at}: playback_seconds needs one observed player ref or selector, or playback_players with up to ${BROWSER_PLAYBACK_MAX_PLAYERS} distinct players, and optional seconds`);
        }
        const step: BrowserActStep = { ...tab, do: 'wait', playback_seconds: value.playback_seconds,
          ...(grouped ? { playback_players: targets } : targets[0]!),
          ...(value.seconds !== undefined ? { seconds: value.seconds as number } : {}) };
        waiting += browserActStepWaitSeconds(step);
        steps.push(step);
        continue;
      }
      if (value.ref !== undefined) return fail(`${at}: wait takes a ref with playback_seconds`);
      if (value.playback_players !== undefined) return fail(`${at}: playback_players requires playback_seconds`);
      if (value.until === 'ready') {
        if (value.selector !== undefined || value.text !== undefined || value.url_includes !== undefined || failWhen !== undefined) {
          return fail(`${at}: until ready checks document readiness only; do not combine it with selector, text, url_includes or fail_when`);
        }
        const step: BrowserActStep = { ...tab, do: 'wait', until: 'ready',
          ...(value.seconds !== undefined ? { seconds: value.seconds as number } : {}) };
        waiting += browserActStepWaitSeconds(step);
        steps.push(step);
        continue;
      }
      if (value.url_includes !== undefined) {
        // Slice X — until the tab's address contains it.
        if (!text(value.url_includes, MAX_SELECTOR)) return fail(`${at}: url_includes is part of an address, such as /orders/`);
        if (value.selector !== undefined) return fail(`${at}: a wait waits for a selector or for url_includes, not both`);
        if (value.text !== undefined) return fail(`${at}: url_includes cannot be combined with text`);
      }
      const selector = value.selector === undefined && value.text !== undefined ? 'body' : value.selector;
      if (selector === undefined) {
        if (value.until !== undefined) return fail(`${at}: until needs a selector or text`);
        if (value.seconds === undefined && value.url_includes === undefined) {
          return fail(`${at}: a wait takes seconds, a selector, text, or url_includes`);
        }
        if (failWhen !== undefined) return fail(`${at}: fail_when needs something to wait for: give the wait a selector or text`);
      } else if (!text(selector, MAX_SELECTOR)) {
        return fail(`${at}: selector is a CSS selector`);
      }
      if (value.until !== undefined && value.until !== 'shown' && value.until !== 'gone') {
        return fail(`${at}: until is shown or gone`);
      }
      if (value.text !== undefined && !text(value.text, MAX_SELECTOR)) return fail(`${at}: text is the text to wait for`);
      // A wait's fail_when watches as long as the wait itself.
      if (failWhen?.seconds !== undefined) {
        return fail(`${at}: a wait's fail_when watches as long as the wait: give the wait its seconds`);
      }
      const step: BrowserActStep = {
        ...tab,
        do: 'wait' as const,
        ...(value.seconds !== undefined ? { seconds: value.seconds as number } : {}),
        ...(selector !== undefined ? { selector: selector as string } : {}),
        ...(value.until !== undefined ? { until: value.until as 'shown' | 'gone' } : {}),
        ...(value.text !== undefined ? { text: value.text as string } : {}),
        ...(value.url_includes !== undefined ? { url_includes: value.url_includes as string } : {}),
        ...(failWhen !== undefined ? { fail_when: failWhen } : {}),
      };
      waiting += browserActStepWaitSeconds(step);
      steps.push(step);
      continue;
    }

    if (kind === 'read') {
      if (value.check_record !== undefined) {
        const url = readBrowserClickTarget({ url: value.url })?.url;
        const check_record = parseBrowserRecordCheck(value.check_record);
        if (raw.length !== 1 || !url || !check_record || Object.keys(value).some(k => !['do', 'url', 'check_record'].includes(k))) {
          return fail(`${at}: check_record needs a standalone read with an exact url, region, identity and 1 to 4 displayed fields. Optional pending must give different text for every field in the same order`);
        }
        steps.push({ do: 'read', url, check_record });
        continue;
      }
      if (value.capture_before !== undefined) {
        const address = readBrowserClickTarget({ url: value.url })?.url;
        const expected = value.capture_before;
        const fields = isRecord(expected) && Object.keys(expected).length === 1 && parseBrowserRecordFields(expected.fields);
        if (index !== 0 || expected !== true && !fields || !address || Object.keys(value).some(k => !['do', 'url', 'capture_before'].includes(k))) {
          return fail(`${at}: capture_before requires a first read with an exact record url and true or an object giving the expected original fields`);
        }
        steps.push({ do: 'read', url: address, capture_before: fields ? { fields } : true });
        continue;
      }
      if (value.verify_saved !== undefined) {
        const previous = steps.at(-1);
        const editor = previous?.do === 'click' && previous.success_when?.fresh && previous.require_target?.url;
        const url = readBrowserClickTarget({ url: value.url })?.url;
        const check = parseBrowserSavedCheck(value.verify_saved) ?? parseBrowserSavedFormCheck(value.verify_saved);
        const start = steps[0];
        const comparing = start?.do === 'read' && start.capture_before;
        if (!editor || !url || index !== raw.length - 1 || Object.keys(value).some(k => !['do', 'url', 'verify_saved'].includes(k))
          || new URL(editor).origin !== new URL(url).origin
          || !comparing && editor.split('#')[0] === url.split('#')[0] && !(check?.form && editor === url)) {
          return fail(`${at}: verify_saved needs a final same-origin read immediately after a click with require_target.url and success_when.fresh. Only a form check or capture_before can reopen the exact editor URL`);
        }
        if (!check) return fail(`${at}: verify_saved needs a region, an identity and 1 to 4 exact text fields or form#id and 1 to 8 distinct #id fields with value, checked or selected. For multiple selects give 1 to 16 distinct selected values in document order`);
        if (check.form && comparing) return fail(`${at}: capture_before requires displayed text, not form controls`);
        if (check.append_to && !comparing) return fail(`${at}: append_to needs a first capture_before read`);
        if (comparing) {
          if (comparing !== true && (check.form !== undefined || check.append_to || !distinctRecordStates(check.fields, comparing.fields))) {
            return fail(`${at}: capture_before.fields requires replacements of the same fields in the same order, each with different text`);
          }
          const edits = steps.slice(1, -1);
          const open = editor === url ? undefined : edits.shift();
          if (start.url !== url || check.from_navigation || previous?.do !== 'click' || previous.page || previous.url || previous.page_from
            || editor !== url && !(open?.do === 'read' && open.url === editor && Object.keys(open).length === 2)
            || edits.some(edit => edit.do !== 'type' || edit.submit || edit.pick || edit.page || edit.url)) {
            return fail(`${at}: capture_before and verify_saved must read the same record, with only a plain read of a separate editor when needed, field fills and one target-checked submit click between them`);
          }
        }
        if (check.from_navigation) {
          const base = new URL(url);
          if (url !== value.url || base.origin + base.pathname !== url
            || !/^\/(?:[a-z0-9_~-][a-z0-9._~-]{0,127}\/)+$/i.test(base.pathname)) {
            return fail(`${at}: verify_saved.from_navigation needs a literal same-origin directory URL ending in / without a query or fragment`);
          }
        }
        steps.push({ do: 'read', url, verify_saved: check });
        continue;
      }
      if (value.track_details !== undefined) {
        // One bounded operation. Further steps can consume the receipt
        // in a separate Act call, including when there was nothing to open.
        const options = value.track_details;
        if (raw.length !== 1 || value.form !== 'text' || typeof value.urls_from !== 'string' || !BROWSER_DATA_REF.test(value.urls_from)
          || Object.keys(value).some(key => !['do', 'form', 'urls_from', 'track_details'].includes(key))) {
          return fail(`${at}: track_details needs a standalone text read with urls_from set to the collection or progress data_ref`);
        }
        if (!isRecord(options) || Object.keys(options).some(key => key !== 'limit' && key !== 'exclude' && key !== 'verify')
          || typeof options.limit !== 'number' || !Number.isInteger(options.limit) || options.limit < 1 || options.limit > BROWSER_ACT_MAX_STEPS) {
          return fail(`${at}: track_details takes a limit from 1 to ${BROWSER_ACT_MAX_STEPS} and optional exclude and verify rules`);
        }
        const verify = parseBrowserDetailCheck(options.verify);
        if (options.verify !== undefined && !verify) {
          return fail(`${at}: track_details.verify needs a region, an identity selector and listing field, and 1–4 named field selectors without positions`);
        }
        let exclude: BrowserDetailOptions['exclude'];
        if (options.exclude !== undefined) {
          const rule = options.exclude;
          if (!isRecord(rule) || Object.keys(rule).some(key => key !== 'field' && key !== 'equals')
            || !text(rule.field, 160) || !text(rule.equals, 256)) {
            return fail(`${at}: exclude requires a field and an exact nonempty text value in equals`);
          }
          exclude = { field: rule.field, equals: rule.equals };
        }
        steps.push({ do: 'read', form: 'text', urls_from: value.urls_from, track_details: { limit: options.limit,
          ...(exclude && { exclude }), ...(verify && { verify }) } });
        continue;
      }
      const urlSource = namespacedDataAlias(value.urls_from) ?? value.urls_from;
      const multiple = value.urls !== undefined || urlSource !== undefined;
      const addresses = value.urls === undefined ? undefined : browserReadAddresses(value.urls);
      if (value.urls !== undefined && !addresses?.length) {
        return fail(`${at}: urls needs 1–${BROWSER_ACT_MAX_STEPS} distinct absolute HTTP/S addresses`);
      }
      if (value.url_field !== undefined && (urlSource === undefined || !text(value.url_field, 160))) {
        return fail(`${at}: url_field names an exact field of the retained rows selected by urls_from`);
      }
      if (multiple && (value.page !== undefined || value.url !== undefined || value.ref !== undefined
        || addresses !== undefined && urlSource !== undefined)) {
        return fail(`${at}: use either urls or urls_from for a shared read. Keep page, url and ref off that step`);
      }
      if (urlSource !== undefined && !isRetainedTextRef(urlSource)) return fail(`${at}: urls_from needs a data_ref or an earlier named data result`);
      if (urlSource === BROWSER_DATA_LATEST_REF && !steps.some(step => step.do === 'data' && step.pipeline !== undefined)) {
        return fail(`${at}: urls_from "data:latest" needs an earlier data computation in this batch`);
      }
      if (value.ref !== undefined && (typeof value.ref !== 'string' || !/^e[1-9]\d{0,8}$/.test(value.ref))) {
        return fail(`${at}: ref is an observed element reference such as e12`);
      }
      if (value.selector !== undefined && !text(value.selector, MAX_SELECTOR)) return fail(`${at}: selector is an observed CSS selector`);
      if (value.ref !== undefined && value.selector !== undefined) return fail(`${at}: give one of ref and selector`);
      if ((value.ref !== undefined || value.selector !== undefined) && value.find !== undefined) {
        return fail(`${at}: ref or selector reads one element; omit find. from continues within that element`);
      }
      if (value.data_format !== undefined && value.data_format !== 'lines' && value.data_format !== 'entries' && value.data_format !== 'form_data') {
        return fail(`${at}: data_format is lines (the default), entries (observed list/definition rows), or form_data (native form entries)`);
      }
      if (value.data_format === 'form_data') {
        if (value.ref === undefined && value.selector === undefined) {
          return fail(`${at}: form_data needs a ref or selector for an observed native form or a control it owns`);
        }
        if (value.form !== undefined || value.find !== undefined || value.from !== undefined || value.chars !== undefined) {
          return fail(`${at}: form_data returns ordered form entries. Omit form, find, from and chars`);
        }
      }
      // Slice X — the page, as Inspect a web page or Read a web page's text answers it.
      if (value.form !== undefined && value.form !== 'outline' && value.form !== 'text' && value.form !== 'transcript') {
        return fail(`${at}: form is outline (the default) or text, or transcript for one observed media player. For list records use `
          + '{"do":"read","data_format":"entries"}; entries is not a form. No earlier step in this batch ran');
      }
      if (value.form === 'transcript' && (value.ref === undefined && value.selector === undefined
        || value.data_format !== undefined || value.find !== undefined)) {
        return fail(`${at}: transcript needs a ref or selector for one observed media player. Omit find and data_format`);
      }
      if (value.find !== undefined && !text(value.find, MAX_FIND)) {
        const problem = typeof value.find === 'string'
          ? !value.find.trim() ? 'is blank' : 'exceeds ' + MAX_FIND + ' characters'
          : 'received ' + (value.find === null ? 'null' : Array.isArray(value.find) ? 'an array' : typeof value.find === 'object' ? 'an object' : typeof value.find);
        return fail(`${at}: find ${problem}. Use one non-empty section heading of at most ${MAX_FIND} characters, `
          + 'e.g. {"do":"read","find":"History"}. Omit find for an unfiltered read.');
      }
      if (value.from !== undefined && !(typeof value.from === 'number' && Number.isSafeInteger(value.from)
        && value.from >= (value.form === 'transcript' ? 0 : 1))) {
        return fail(value.form === 'transcript' ? `${at}: from is a nonnegative cue index` : `${at}: from is a line number, such as 213`);
      }
      if (value.chars !== undefined && !(typeof value.chars === 'number' && Number.isSafeInteger(value.chars)
        && value.chars > 0 && value.chars <= BROWSER_ACT_READ_MAX_CHARS)) {
        return fail(`${at}: chars is how many characters the part holds, at most ${BROWSER_ACT_READ_MAX_CHARS}`);
      }
      if (value.find !== undefined && value.from !== undefined) return fail(`${at}: give one of find and from`);
      if (value.find !== undefined && value.chars !== undefined) {
        return fail(`${at}: chars sizes a part of the page, and find answers its sections: give one of the two`);
      }
      if (value.ready_seconds !== undefined && (typeof value.ready_seconds !== 'number'
        || !Number.isFinite(value.ready_seconds) || value.ready_seconds <= 0 || value.ready_seconds > BROWSER_ACT_MAX_WAIT_SECONDS
        || addresses !== undefined || urlSource !== undefined || value.form === 'transcript' || value.data_format === 'form_data')) {
        return fail(`${at}: ready_seconds is a bounded readiness observation for one outline or text read, up to ${BROWSER_ACT_MAX_WAIT_SECONDS} seconds`);
      }
      const step: BrowserActStep = {
        ...tab,
        do: 'read',
        ...retainedName,
        ...(addresses !== undefined ? { urls: addresses } : {}),
        ...(typeof urlSource === 'string' ? { urls_from: urlSource,
          ...(typeof value.url_field === 'string' ? { url_field: value.url_field } : {}) } : {}),
        ...(value.ref !== undefined ? { ref: value.ref as string } : {}),
        ...(value.selector !== undefined ? { selector: (value.selector as string).trim() } : {}),
        ...(value.data_format !== undefined ? { data_format: value.data_format } : {}),
        ...(value.form !== undefined ? { form: value.form as 'outline' | 'text' | 'transcript' } : {}),
        ...(value.find !== undefined ? { find: value.find as string } : {}),
        ...(value.from !== undefined ? { from: value.from as number } : {}),
        ...(value.chars !== undefined ? { chars: value.chars as number } : {}),
        ...(value.ready_seconds !== undefined ? { ready_seconds: value.ready_seconds as number } : {}),
      };
      waiting += browserActStepWaitSeconds(step);
      steps.push(step);
      continue;
    }

    if (kind === 'ask') {
      // Slice AD — a question about the page, as Ask a web page puts one.
      if (!text(value.question, MAX_QUESTION)) {
        return fail(`${at}: question is what to find out from the page, in a sentence of at most ${MAX_QUESTION} characters`);
      }
      if (value.from !== undefined && !(typeof value.from === 'number' && Number.isSafeInteger(value.from) && value.from > 0)) {
        return fail(`${at}: from is a line number to ask on from, such as 413`);
      }
      steps.push({ ...tab, do: 'ask', question: (value.question as string).trim(),
        ...(value.from !== undefined ? { from: value.from as number } : {}) });
      continue;
    }

    if (kind === 'go') {
      // Slice X — an address loaded in the tab, as following a link would.
      let address: URL | undefined;
      try {
        address = typeof value.address === 'string' && value.address.length <= MAX_ADDRESS ? new URL(value.address.trim()) : undefined;
      } catch {
        address = undefined;
      }
      if (address === undefined || (address.protocol !== 'http:' && address.protocol !== 'https:')
        || address.username !== '' || address.password !== '') {
        return fail(`${at}: address is the http or https address to load in the tab`);
      }
      const step: BrowserActStep = { ...tab, do: 'go', address: (value.address as string).trim(), ...thenRead };
      waiting += browserActStepWaitSeconds(step);
      steps.push(step);
      continue;
    }

    if (kind === 'download' && value.address !== undefined) {
      // Slice AP — the file's address, or (below) the link to it.
      if (value.ref !== undefined || value.selector !== undefined || value.text !== undefined || value.role !== undefined || value.exact !== undefined) {
        return fail(`${at}: name the link by ref, by selector or by text, or give the file's address, one of them`);
      }
      let address: URL | undefined;
      try {
        address = typeof value.address === 'string' && value.address.length <= MAX_ADDRESS ? new URL(value.address.trim()) : undefined;
      } catch {
        address = undefined;
      }
      if (address === undefined || (address.protocol !== 'http:' && address.protocol !== 'https:')
        || address.username !== '' || address.password !== '') {
        return fail(`${at}: address is the http or https address of the file to save`);
      }
      steps.push({ ...tab, do: 'download', address: (value.address as string).trim() });
      continue;
    }

    if (kind === 'back' || kind === 'reload' || kind === 'close') {
      const step: BrowserActStep = kind === 'close' ? { ...tab, do: kind } : { ...tab, do: kind, ...thenRead };
      waiting += browserActStepWaitSeconds(step);
      steps.push(step);
      continue;
    }

    // An element: a ref, a selector or (slice Y) its text. A scroll may name one (a panel) or none
    // (the page). Slice AE: a key pressed naming none is pressed in the field the step before typed
    // into, on the same tab, when that typing left the page where it was (E's search: "Enter").
    // Navigation keys, Escape and the keyboard context menu can use the live focus.
    const before = steps[steps.length - 1];
    const untargetedPress = kind === 'press' && value.ref === undefined && value.selector === undefined && value.text === undefined;
    const typedBefore = untargetedPress
      && before?.do === 'type' && before.submit !== true && before.pick === undefined
      && tab.page === undefined && tab.url === undefined ? before : undefined;
    const focusKey = untargetedPress ? parseBridgeKey(value.key)?.name : undefined;
    const atFocus = /^(?:Escape|Home|End|Shift\+F10|(?:Shift\+)?(?:Tab|Page(?:Up|Down)|Arrow(?:Up|Down|Left|Right)))$/.test(focusKey ?? '');
    const elementOf = typedBefore ?? (atFocus ? { ...value, selector: ':focus' } : value);
    const hasRef = elementOf.ref !== undefined, hasSelector = elementOf.selector !== undefined, hasText = elementOf.text !== undefined;
    const valuePath = value.value_path;
    if (valuePath !== undefined && (value.value_from === undefined || !isBrowserActValuePath(valuePath))) {
      return fail(`${at}: click value_path needs value_from and a path of zero-based array indexes or exact field names`);
    }
    let clickSource: string | undefined;
    if (kind === 'click' && value.value_from !== undefined) {
      const source = namespacedDataAlias(value.value_from) ?? value.value_from;
      if (!isRetainedTextRef(source)) return fail(`${at}: click value_from needs a data_ref or an earlier named data result`);
      if (hasRef || hasSelector || hasText || !text(value.role, MAX_ROLE)) {
        return fail(`${at}: click value_from resolves the exact label by its observed role. Use it alone as the target`);
      }
      if (value.exact !== undefined && value.exact !== true) return fail(`${at}: click value_from requires exact control matching`);
      if (source === BROWSER_DATA_LATEST_REF && !steps.some(step => step.do === 'data' && step.pipeline !== undefined)) {
        return fail(`${at}: value_from "data:latest" needs an earlier data computation in this batch`);
      }
      clickSource = source;
    } else {
      const targetIssue = elementArgumentIssues(elementOf, kind, value.role)[0];
      if (targetIssue) return fail(`${at}: ${targetIssue.message}`);
    }
    // D-402 slice G — the item an element named by its text sits in.
    let within: BrowserActWithin | undefined;
    if (value.within !== undefined) {
      if (kind !== 'click' && kind !== 'type') return fail(`${at}: within names the item a click or typing acts in`);
      if ((!hasText && clickSource === undefined) || elementOf !== value) return fail(`${at}: within finds the element inside the item by its text: name it by text (and role), not by ref or selector`);
      const parsed = parseBrowserActWithin(value.within);
      if (typeof parsed === 'string') return fail(`${at}: ${parsed}`);
      within = parsed;
    }
    const element = hasRef ? { ref: elementOf.ref as string } : hasSelector ? { selector: elementOf.selector as string }
      : hasText ? { text: (elementOf.text as string).trim(), ...(elementOf.role !== undefined ? { role: (elementOf.role as string).trim() } : {}),
        ...(within !== undefined ? { within } : {}), ...(elementOf.exact === true ? { exact: true as const } : {}) }
        : {};

    if (kind === 'scroll') {
      // Slice X — a screen at a time, as Scroll a web page does.
      if (value.to !== undefined && !(BRIDGE_SCROLL_TO as readonly unknown[]).includes(value.to)) {
        return fail(`${at}: to is next (the default), previous, top, bottom, left or right`);
      }
      if (value.screen !== undefined && !(typeof value.screen === 'number' && Number.isSafeInteger(value.screen)
        && value.screen > 0 && value.screen <= MAX_SCREEN)) {
        return fail(`${at}: screen is a screen's number, from 1`);
      }
      const amount = readBridgeScrollAmount(value.percent, value.viewports, value.to);
      if ((value.percent !== undefined || value.viewports !== undefined)
        && (!amount || value.screen !== undefined)) {
        return fail(`${at}: use percent (0 to 100) alone, or positive viewports with next or previous; omit screen`);
      }
      if (value.to !== undefined && value.screen !== undefined) return fail(`${at}: give one of to and screen`);
      steps.push({
        ...tab,
        do: 'scroll',
        ...element,
        ...(value.to !== undefined ? { to: value.to as BrowserActScrollTo } : {}),
        ...(value.screen !== undefined ? { screen: value.screen as number } : {}),
        ...amount,
      });
      continue;
    }
    if (kind === 'hover') {
      const step: BrowserActStep = { ...tab, do: 'hover', ...element, ...thenRead };
      waiting += browserActStepWaitSeconds(step);
      steps.push(step);
      continue;
    }
    if (kind === 'wheel') {
      if (value.modifiers !== undefined && readBrowserClickModifiers(value.modifiers) === undefined) {
        return fail(`${at}: wheel modifiers takes a nonempty array of distinct Control, Alt, Shift or Meta keys`);
      }
      const gesture = readBrowserWheelGesture(value.direction, value.pixels, value.point, value.modifiers);
      if (!gesture) return fail(`${at}: wheel takes direction up, down, left or right with optional pixels from 1 to ${BRIDGE_WHEEL_MAX_PIXELS} and point {x,y} as nonnegative CSS-pixel offsets`);
      const step: BrowserActStep = { ...tab, do: 'wheel', ...element, ...gesture, ...thenRead };
      waiting += browserActStepWaitSeconds(step);
      steps.push(step);
      continue;
    }
    if (kind === 'seek') {
      const seconds = value.at_seconds;
      if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
        return fail(`${at}: at_seconds must be a finite, nonnegative media timestamp`);
      }
      const capture = value.then_capture;
      if (capture !== undefined) {
        if (!isRecord(capture) || Object.keys(capture).some(key => !['source_url', 'start_seconds', 'end_seconds'].includes(key))
          || !isBridgeVideoFrame({ source_url: capture.source_url, time_seconds: seconds }) || value.then_read !== undefined) {
          return fail(`${at}: then_capture takes the observed video source_url and can include a start_seconds and end_seconds interval. Use it on its own after seek.`);
        }
        const { start_seconds: start, end_seconds: end } = capture;
        if ((start !== undefined || end !== undefined)
          && (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end)
            || start < 0 || seconds < start || seconds >= end)) {
          return fail(`${at}: the capture timestamp must fall inside its finite interval`);
        }
        steps.push({ ...tab, do: 'seek', ...element, at_seconds: seconds, then_capture: {
          source_url: capture.source_url as string, ...(typeof start === 'number' && typeof end === 'number' ? { start_seconds: start, end_seconds: end } : {}),
        } });
        continue;
      }
      const step: BrowserActStep = { ...tab, do: 'seek', ...element, at_seconds: seconds, ...thenRead };
      waiting += browserActStepWaitSeconds(step);
      steps.push(step);
      continue;
    }
    if (kind === 'drag') {
      const source = readBrowserDragTarget({ ...element, ...(value.point === undefined ? {} : { point: value.point }) });
      const drop = readBrowserDragTarget(value.drop);
      if (!source || !drop) {
        const refFields: string[] = [];
        if (hasRef && !readBrowserDragTarget({ ref: element.ref })) refFields.push('ref');
        if (isRecord(value.drop) && Object.hasOwn(value.drop, 'ref') && !readBrowserDragTarget({ ref: value.drop.ref })) {
          refFields.push('drop.ref');
        }
        if (refFields.length) return fail(`${at}: Use observed eN references such as e12 in ${refFields.join(' and ')}. `
          + 'For CSS use selector at the source and drop.selector at the destination. Omit ref at each endpoint named by CSS');
        return fail(`${at}: drag needs an observed source and drop, each with one ref or selector and an optional point`);
      }
      const modifiers = readBrowserClickModifiers(value.modifiers);
      if (value.modifiers !== undefined && modifiers === undefined) {
        return fail(`${at}: drag modifiers takes a nonempty array of distinct Control, Alt, Shift or Meta keys`);
      }
      const issue = browserDragIssue(source, drop, modifiers);
      if (issue) return fail(`${at}: ${issue}`);
      const step: BrowserActStep = { ...tab, do: 'drag', ...source, drop,
        ...(modifiers !== undefined ? { modifiers } : {}), ...thenRead };
      waiting += browserActStepWaitSeconds(step);
      steps.push(step);
      continue;
    }
    if (kind === 'download') {
      steps.push({ ...tab, do: 'download', ...element });
      continue;
    }
    if (kind === 'upload') {
      if (value.delivery !== undefined && value.delivery !== 'drop') return fail(`${at}: delivery must be "drop" or omitted`);
      const refs = browserActUploadRefs(value);
      if (!refs) {
        return fail(`${at}: malformed upload file reference: expected file: followed by exactly 32 lowercase hex digits. Use file for one or files for a list of up to ${BRIDGE_UPLOAD_MAX_FILES} distinct references. No file lookup or upload ran`);
      }
      const delivery = value.delivery === 'drop' ? { delivery: 'drop' as const } : {};
      steps.push(value.files === undefined ? { ...tab, do: 'upload', ...element, ...delivery, file: refs[0]! }
        : { ...tab, do: 'upload', ...element, ...delivery, files: refs });
      continue;
    }

    let successWhen: BrowserActSuccess | undefined;
    if (value.success_when !== undefined) {
      const raw = value.success_when;
      if (!isRecord(raw)) return fail(`${at}: success_when is an object`);
      const straySuccess = Object.keys(raw).filter((key) => !SUCCESS_KEYS.includes(key));
      if (straySuccess.length > 0) {
        return fail(`${at}: success_when takes ${SUCCESS_KEYS.join(', ')}, not ${straySuccess.join(', ')}`);
      }
      if (raw.page_changes !== undefined && typeof raw.page_changes !== 'boolean') {
        return fail(`${at}: success_when.page_changes is true or false`);
      }
      for (const key of ['url_includes', 'shows', 'gone', 'text'] as const) {
        if (raw[key] !== undefined && !text(raw[key], MAX_SELECTOR)) return fail(`${at}: success_when.${key} is text`);
      }
      if (raw.seconds !== undefined && !seconds(raw.seconds)) {
        return fail(`${at}: success_when.seconds is a number above 0, at most ${BROWSER_ACT_MAX_WAIT_SECONDS}`);
      }
      if (raw.shows !== undefined && raw.gone !== undefined) {
        return fail(`${at}: success_when takes one of shows and gone, not both`);
      }
      if (raw.fresh !== undefined && (raw.fresh !== true || raw.gone !== undefined
        || raw.shows === undefined && raw.text === undefined || kind === 'type' && value.submit !== true)) {
        return fail(`${at}: success_when.fresh requires true and a shows or text check on an action that submits a form`);
      }
      if (raw.page_changes === undefined && raw.url_includes === undefined && raw.shows === undefined
        && raw.gone === undefined && raw.text === undefined) {
        return fail(`${at}: success_when names a check: page_changes, url_includes, shows, gone or text`);
      }
      successWhen = raw as BrowserActSuccess;
    }
    const checks = { ...(successWhen !== undefined ? { success_when: successWhen } : {}),
      ...(failWhen !== undefined ? { fail_when: failWhen } : {}) };
    const named = element as { ref: string } | { selector: string } | { text: string; role?: string; within?: BrowserActWithin };

    let step: BrowserActStep;
    if (kind === 'type') {
      // Shared with the bounded multi-error authoring receipt below.
      const inputIssue = typeInputIssues(value)[0];
      if (inputIssue) return fail(`${at}: ${inputIssue.message}`);
      if (value.value_from === BROWSER_DATA_LATEST_REF && !steps.some(step => step.do === 'data' && step.pipeline !== undefined)) {
        return fail(`${at}: value_from "data:latest" needs an earlier data computation in this batch`);
      }
      const secret = secretOf(value.secret);
      // Typing alone leaves the page where it is, so nothing would watch it move.
      if (value.submit !== true && (successWhen?.page_changes !== undefined || successWhen?.url_includes !== undefined)) {
        return fail(`${at}: typing leaves the page where it is: check page_changes or url_includes on the step that `
          + 'sends the form (submit: true), or on a click');
      }
      // Nor does anything wait while a failure shows, unless success_when waits for something.
      if (value.submit !== true && failWhen !== undefined && !browserActWaitsForElement(successWhen)) {
        return fail(`${at}: typing alone waits for nothing, so its fail_when would never be checked: put it on the step `
          + 'that sends the form (submit: true), or on a click');
      }
      // Slice L — the suggestion to pick, by its text. Something typed shows the suggestions.
      if (value.pick !== undefined) {
        if (!text(value.pick, MAX_PICK)) return fail(`${at}: pick is the text of the suggestion to choose`);
        if (typeof value.value === 'string' && value.value.trim() === '') return fail(`${at}: pick needs something typed, which shows the suggestions`);
      }
      step = secret !== undefined
        ? { ...tab, do: 'type', ...named, secret, ...(value.submit === true ? { submit: true } : {}), ...checks, ...thenRead }
        : { ...tab, do: 'type', ...named,
          ...(typeof value.value_from === 'string' ? { value_from: namespacedDataAlias(value.value_from) ?? value.value_from,
            ...(isBrowserActValuePath(value.value_path) ? { value_path: value.value_path } : {}) }
            : { value: value.value as string }),
          ...(value.submit === true ? { submit: true } : {}),
          ...(value.delivery === 'paste' ? { delivery: 'paste' as const } : {}),
          ...(value.pick !== undefined ? { pick: value.pick as string } : {}), ...checks, ...thenRead };
    } else if (kind === 'press') {
      // Slice U — a key, as Press a key on a web page reads it.
      const key = parseBridgeKey(value.key);
      if (key === null) {
        return fail(`${at}: key is a key to press, such as Enter, Escape, Tab, ArrowDown, a letter or a digit, `
          + 'after any of Control, Meta, Alt and Shift joined with + (Control+Enter)');
      }
      step = { ...tab, do: 'press', ...named, key: key.name, ...checks, ...thenRead };
    } else if (kind === 'click') {
      const rawPagePath = value.page_path;
      if (rawPagePath !== undefined && (value.page_from === undefined || !isBrowserActValuePath(rawPagePath))) {
        return fail(`${at}: click page_path needs page_from and a path of zero-based array indexes or exact field names`);
      }
      let pagePath: readonly (string | number)[] | undefined = rawPagePath;
      let pageSource = namespacedDataAlias(value.page_from) ?? value.page_from;
      if (pageSource !== undefined) {
        if (!isRetainedTextRef(pageSource)) return fail(`${at}: click page_from needs a data_ref or an earlier named data result`);
        if (tab.page !== undefined || tab.url !== undefined || hasRef || value.exact === false) {
          return fail(`${at}: click page_from chooses a retained document. Supply an observed selector or exact label, without page, url or ref`);
        }
        if (pageSource === BROWSER_DATA_LATEST_REF && !steps.some(step => step.do === 'data' && step.pipeline !== undefined)) {
          return fail(`${at}: page_from "data:latest" needs an earlier data computation in this batch`);
        }
        const field = pagePath === undefined ? browserClickPageField(pageSource, steps) : undefined;
        if (field) {
          pageSource = '$' + field[0];
          pagePath = [field[1]];
        }
      }
      if (value.count !== undefined && value.count !== 1 && value.count !== 2 && value.count !== 3) {
        return fail(`${at}: a click count must be 1, 2, or 3`);
      }
      const point = readBrowserClickPoint(value.point);
      if (value.point !== undefined && point === undefined) {
        return fail(`${at}: click point takes x and y as nonnegative CSS-pixel offsets from the target's top-left`);
      }
      const modifiers = readBrowserClickModifiers(value.modifiers);
      if (value.modifiers !== undefined && modifiers === undefined) {
        return fail(`${at}: click modifiers takes a nonempty array of distinct Control, Alt, Shift or Meta keys`);
      }
      const button = readBrowserAuxiliaryButton(value.button);
      if (value.button !== undefined && button === undefined) return fail(`${at}: click button takes "middle" or "right"`);
      const downloadWait = value.download_wait;
      const requiredTarget = readBrowserClickTarget(value.require_target);
      if (value.require_target !== undefined && !requiredTarget) {
        return fail(`${at}: require_target needs an exact HTTP(S) url or a record with container, selector and text, or both. A form check needs url, form#id and 1 to 8 distinct #id fields with value, checked or selected`);
      }
      if (requiredTarget && (value.count === 2 || value.count === 3 || button || point || modifiers || downloadWait !== undefined)) {
        return fail(`${at}: require_target needs a single primary click without a point, modifiers or download_wait`);
      }
      if (button !== undefined && (value.count === 2 || value.count === 3 || modifiers !== undefined || downloadWait !== undefined)) {
        return fail(`${at}: a ${button}-click is a single unmodified click without a download wait`);
      }
      if (downloadWait !== undefined && !seconds(downloadWait)) {
        return fail(`${at}: download_wait is a number of seconds above 0, at most ${BROWSER_ACT_MAX_WAIT_SECONDS}`);
      }
      const target = clickSource === undefined ? named : { value_from: clickSource,
        role: (value.role as string).trim(), exact: true as const, ...(within ? { within } : {}),
        ...(valuePath !== undefined ? { value_path: valuePath } : {}) };
      step = { ...tab, do: 'click', ...target, ...checks, ...thenRead,
        ...(requiredTarget ? { require_target: requiredTarget } : {}),
        ...(readControlled ? { then_read_controlled: true as const } : {}),
        ...(typeof pageSource === 'string' ? { page_from: pageSource, ...(pagePath !== undefined ? { page_path: pagePath } : {}),
          ...(hasText ? { exact: true } : {}) } : {}),
        ...(value.count === 2 || value.count === 3 ? { count: value.count } : {}), ...(button !== undefined ? { button } : {}),
        ...(point !== undefined ? { point } : {}),
        ...(modifiers !== undefined ? { modifiers } : {}),
        ...(downloadWait !== undefined ? { download_wait: downloadWait } : {}) };
    } else {
      step = { ...tab, do: 'submit', ...named, ...checks, ...thenRead };
    }
    waiting += browserActStepWaitSeconds(step);
    steps.push(step);
  }
  if (steps[0]?.do === 'read' && steps[0].capture_before) {
    const end = steps.at(-1);
    if (end?.do !== 'read' || !end.verify_saved) return fail('capture_before needs a final verify_saved read of the same record');
  }
  if (waiting > BROWSER_ACT_MAX_TOTAL_WAIT_SECONDS) {
    const related = steps.flatMap((step, index) => step.do === 'wait' && step.playback_seconds !== undefined
      && step.playback_players === undefined ? [{ step, index }] : []);
    const first = related[0];
    const hint = first && related.length > 1 && related.every(({ step, index }, offset) => index === first.index + offset
      && step.page === first.step.page && step.url === first.step.url && step.playback_seconds === first.step.playback_seconds
      && browserActStepCheckSeconds(step) === browserActStepCheckSeconds(first.step))
      ? '. For players running together in one document, use one wait with playback_players and one shared duration threshold and timeout' : '';
    return fail(`the waits and checks add up to ${waiting} seconds, and a sequence may wait at most ${BROWSER_ACT_MAX_TOTAL_WAIT_SECONDS}${hint}`);
  }
  const expandedReads = steps.reduce((count, step) => count + (step.do === 'read' && step.urls ? step.urls.length : 1), 0);
  if (expandedReads > BROWSER_ACT_MAX_STEPS) return fail(`the address lists expand this batch past ${BROWSER_ACT_MAX_STEPS} steps`);
  if (!steps.some((step) => step.do !== 'wait' || step.playback_seconds !== undefined)) return fail('a sequence needs a step that does more than wait');
  return { ok: true, steps };
};

/** Keep parsing authoritative; aggregate independent form authoring facts only
 * after refusal. No partial plan or secret value leaves this boundary. */
export const parseBrowserActSteps = (raw: unknown, call?: { readonly page?: unknown }): ReturnType<typeof parseBrowserActStepsInner> => {
  const parsed = parseBrowserActStepsInner(raw, call);
  if (parsed.ok || !Array.isArray(raw) || raw.length > BROWSER_ACT_MAX_STEPS) return parsed;
  const extra: { violation: BrowserCollectViolation; original: string }[] = [];
  for (const [index, item] of raw.entries()) {
    if (!isRecord(item)) continue;
    const aliases = item.do === undefined ? KIND_ALIASES.filter(key => isKind(item[key])) : [];
    const kind = aliases.length === 1 ? item[aliases[0]!] : item.do;
    if (kind !== 'type') continue;
    for (const issue of [...elementArgumentIssues(item, 'type'), ...typeInputIssues(item)]) {
      extra.push({ violation: { path: `steps[${index}]${issue.field ? '.' + issue.field : ''}`, code: issue.code, message: issue.message },
        original: `step ${index + 1}: ${issue.message}` });
    }
  }
  if (!extra.length) return parsed;
  const primary = parsed.violations?.length ? [...parsed.violations] : extra.some(issue => issue.original === parsed.error) ? []
    : [{ path: 'steps', code: 'invalid_value' as const, message: parsed.error }];
  const all = [...primary, ...extra.map(issue => issue.violation)];
  const violations = all.filter((issue, index) => all.findIndex(other => other.path === issue.path && other.message === issue.message) === index);
  return { ...parsed, violations: violations.slice(0, 16),
    ...(parsed.violations_truncated || violations.length > 16 ? { violations_truncated: true as const } : {}) };
};
