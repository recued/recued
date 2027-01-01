/** D-148 § A.3 — Browser Bridge contract.
 *
 *  The bridge is a thin executor: receives one BridgeCommand from
 *  server → executes against the browser session → returns one
 *  BridgeResult. No engine. No recipe shape. No DOM logic beyond the
 *  closed-list `BridgeAction` set. The server is the orchestrator;
 *  the bridge is the actuator.
 *
 *  P1 ships the contract types + per-domain permission gates +
 *  capacity-gap remediation surface. P3 builds the bridge app
 *  (`apps/bridge/`) against this contract.
 *
 *  Hard rules per § A.3.4 + § A.3.4.1 (D-169 P0 amends per-command
 *  authority signing — see N.3 / I-3):
 *   - Bridge stores only the documented closed-list of fields.
 *   - No `<all_urls>` blanket grant — per-ingredient per-domain
 *     `chrome.permissions.request()` flow is the only path to a
 *     host permission.
 *   - Two-way intersection per § A.7: command's `target_domain_pattern`
 *     MUST be a member of the ingredient's signed `domain_allowlist`
 *     AND of the user's per-ingredient grant for that bridge.
 *   - No per-command Authority signing on either webclient or bridge
 *     (DL-1) — WS connection auth (pair-blob) is the trust boundary.
 */

import type { BrowserClickObstruction, BrowserTargetMismatch } from './browser-failure.js';

/** CSS-pixel offsets from the top-left of the target's bounding box. */
export interface BrowserClickPoint {
  readonly x: number;
  readonly y: number;
}

export const readBrowserClickPoint = (value: unknown): BrowserClickPoint | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2
    || !Object.hasOwn(value, 'x') || !Object.hasOwn(value, 'y')) return undefined;
  const { x, y } = value as Record<string, unknown>;
  if (typeof x !== 'number' || !Number.isFinite(x) || x < 0
    || typeof y !== 'number' || !Number.isFinite(y) || y < 0) return undefined;
  return { x, y };
};

export const BROWSER_AUXILIARY_BUTTONS = ['middle', 'right'] as const;
export type BrowserAuxiliaryButton = typeof BROWSER_AUXILIARY_BUTTONS[number];

export const readBrowserAuxiliaryButton = (value: unknown): BrowserAuxiliaryButton | undefined =>
  value === 'middle' || value === 'right' ? value : undefined;

export const BROWSER_CLICK_MODIFIERS = ['Control', 'Alt', 'Shift', 'Meta'] as const;
export type BrowserClickModifier = typeof BROWSER_CLICK_MODIFIERS[number];

/** The keys held for the duration of a browser gesture. */
export const readBrowserClickModifiers = (value: unknown): readonly BrowserClickModifier[] | undefined => {
  if (!Array.isArray(value) || value.length === 0 || value.length > BROWSER_CLICK_MODIFIERS.length) return undefined;
  const held = new Set(value);
  const modifiers = BROWSER_CLICK_MODIFIERS.filter(modifier => held.has(modifier));
  return modifiers.length === value.length ? modifiers : undefined;
};

/** D-148 § A.3.1 — closed list of browser-DOM actions the bridge can
 *  perform. The bridge declines anything not in this set; ingredient
 *  manifests declare `permitted_actions` from this list at publish
 *  time. */
export type BridgeAction =
  /** What the element shows, as `{ text }`: a form field's value (a list's
   *  chosen options, `true`/`false` for a checkbox or radio button), else its
   *  `innerText`. A password, hidden, sign-in code or payment card field
   *  answers `field_protected` instead of its value. */
  | 'read_dom'
  | 'click'
  /** Types `value` into an input, textarea, list (by option value or text),
   *  checkbox or radio button (`true`/`false`), or rich-text editor, then
   *  confirms the element holds it; otherwise answers `value_not_applied`. */
  | 'fill'
  | 'wait_for_selector'
  | 'extract_table'
  | 'screenshot'
  | 'os_notification'
  /** D-335 — the page, or one region of it, as cleaned HTML for an AI to read,
   *  as `{ page, url, title, html, truncated }`. `args.selector` names a region
   *  by CSS; `args.page` (a handle an earlier inspect answered) with `args.ref`
   *  names an element that inspect marked. `apps/bridge/src/actions/page-inspect.ts`. */
  | 'inspect'
  /** D-335 slice B — one element as a person would name it, read live for an
   *  approval ask: `{ page, url, title, role, label, protected }`. Named like
   *  an inspect region: `args.selector`, or `args.page` with `args.ref`. */
  | 'describe'
  /** D-335 slice C — the open tabs on the command's site, never the owner
   *  client: `{ tabs: [{ page, url, title }], truncated }`. `page-tabs.ts`. */
  | 'list_tabs'
  /** D-335 slice C — opens `args.url` in a new background tab, never in one
   *  already open, and answers the loaded page: `{ page, url, title }`. */
  | 'open_tab'
  /** D-335 slice H — waits in the document `args.page` names until an element
   *  matching `args.selector` shows (or, with `args.until: 'gone'`, until none
   *  does), holding `args.text` when given, for at most `args.timeout_ms`:
   *  `{ page, url, title, found, waited_ms }`. Not finding it in time answers
   *  `found: false`, not an error. ⛔ Not `wait_for_selector`, which an older
   *  Bridge runs against whichever tab matches the site, and checks only once.
   *  `apps/bridge/src/actions/page-wait.ts`. */
  | 'wait_for_element'
  /** Wait for an observed native player's uninterrupted playback at normal speed. */
  | 'wait_for_playback'
  /** D-335 slice H — one table in the document `args.page` names: a `<table>`
   *  or an ARIA table or grid, by `args.selector` or `args.ref`, else the first
   *  shown. `{ page, url, title, columns, rows, truncated }`: the text a person
   *  sees in each cell, a protected field's value left out. ⛔ Not
   *  `extract_table`, which reads hidden text and has no bound.
   *  `apps/bridge/src/actions/page-table.ts`. */
  | 'read_table'
  /** D-335 slice H — a picture of the document `args.page` names as Chrome draws
   *  it: the visible part of the page, or the element `args.ref` or
   *  `args.selector` names. `{ page, url, title, image, mime_type, width,
   *  height }`, `image` in base64. Chrome only captures the tab in front, so the
   *  Bridge brings the tab forward for the capture and then puts back the tab the
   *  owner was on (owner's ruling, 2026-11-01). ⛔ Not `screenshot`, which an
   *  older Bridge takes of whichever tab matches the site, and leaves in front.
   *  `apps/bridge/src/actions/page-capture.ts`.
   *
   *
   *  Chrome captures a tab only for an extension holding `<all_urls>` or
   *  `activeTab`. The owner's ruling (2026-11-01) amends invariant I-9 (D-148
   *  § A.3.4): `<all_urls>` is an optional grant the owner asks for with "Allow
   *  screenshots" in the side panel, never in the manifest's host permissions.
   *  Without it the Bridge refuses before any tab moves, naming the switch. */
  | 'screenshot_page'
  /** Read the current decoded frame of one observed, paused video. Uses the
   * screenshot grant and the existing document's access to its media. */
  | 'capture_video_frame'
  | 'capture_video_frame_ocr'
  /** Seek one bound paused video and capture that position for local OCR. */
  | 'seek_video_frame_ocr'
  /** D-335 slice J (2026-11-04) — sends the form an element is in, as pressing
   *  Enter in it would: its default button is clicked, else the form is
   *  submitted with its own handlers and checks. With `args.value`, types it into
   *  the element first, in the same script, so a page that rebuilds its form
   *  once the field has focus (Wikipedia's search does) is sent before it can.
   *  Named like a write by ref: `args.page` with `args.ref`, or `args.selector`.
   *  `submitted` records that the trusted native form submission proceeded. `submit_attempted`
   *  records activation when the browser's submission is unconfirmed or blocked.
   *  `form_dialog_closed` records a native dialog submission that closed its dialog.
   *  `form_navigation_local` records a form navigation that committed in the same document. The answer includes `filled`
   *  when it typed first and a view of the page after activation. `args.watch_ms` sets how long to observe it.
   *  `apps/bridge/src/actions/page-fields.ts`. */
  | 'submit'
  /** D-335 slice L (2026-11-04) — types `args.value` into a field that suggests as you type, then
   *  picks the suggestion whose text is `args.pick`: it waits up to `args.pick_ms` for the field's
   *  own list (the one its `aria-controls` or `aria-owns` names, else one that showed just below it
   *  since the typing), types again a key at a time when none shows within a second (a picker
   *  that reads keys rather than the value), clicks the option that matches as a person would, and
   *  checks the field took it (a hidden value of its form changed, or the field or its chips show
   *  it). None or several matching answer the suggestions instead, and nothing is clicked. Named
   *  like a write by ref. `{ filled, picked, page, url, title, moved, challenge? }`: the option's
   *  text, and the page as a click answers it, since a suggestion can be a link.
   *  `apps/bridge/src/actions/page-pick.ts`. */
  | 'pick'
  /** D-335 slice T (2026-11-05) — reads a page as `inspect` does, for the server to answer what an
   *  action changed on it, but keeps the refs of elements the page removed (the latest of them), so a
   *  ref a model read before the action is still found again (slice M). `inspect` drops them, as it
   *  always has. A Bridge before 0.0.8 does not run it, and the server then answers an action as
   *  before. `apps/bridge/src/actions/page-inspect.ts`. */
  | 'reread'
  /** D-335 slice U (2026-11-05) — presses a key (`args.key`, as {@link parseBridgeKey} reads it) in
   *  the element a page handle names with a ref or a selector, or, with neither, in the element that
   *  has the focus: the key's events, then what the browser does for it that a script's events do
   *  not (Enter sends a field's form or activates a button or link, Space activates a button or a
   *  checkbox, Escape closes an open dialog, Tab moves the focus). Answers as a click does, with
   *  `pressed` (the key as read) for `clicked`. `apps/bridge/src/actions/page-keys.ts`. */
  | 'press'
  /** D-335 slice U (2026-11-05) — scrolls the page a handle names (or the panel it scrolls instead,
   *  or the element a ref or a selector names) by a screen, as a screenshot's `screen` steps:
   *  `args.to` is `next` (the default), `previous`, `top` or `bottom`, or `args.screen` names one
   *  from 1. It is left there, unlike a screenshot's, and the page is given a moment to draw what
   *  scrolling brought in. `{ page, url, title, screen, screens }`.
   *  `apps/bridge/src/actions/page-scroll.ts`. */
  | 'scroll'
  /** D-335 slice X (2026-11-06) — loads `args.url` in the tab a page handle names, as following a
   *  link would, and answers the page it then shows as `open_tab` does: `{ page, url, title }`.
   *  Only an http or https address on the command's pattern, never on a site the owner listed. The
   *  tab is the owner's, so a page that goes on where the step may not read is left there, and the
   *  answer says so. `apps/bridge/src/actions/page-tabs.ts`. */
  | 'navigate'
  /** D-335 slice X — the tab's back button, and its reload: the page it then shows, as `navigate`
   *  answers it. */
  | 'go_back'
  | 'reload_page'
  /** D-335 slice X — closes the tab a page handle names, never the owner client's: `{ closed }`. */
  | 'close_tab'
  /** D-335 slice X — points at the element a page handle names with a ref or a selector: the
   *  events a mouse moved onto it sends, for a menu that opens under the pointer. A style sheet's
   *  `:hover` rule does not apply, which only a real pointer does. `{ hovered, page, url, title }`.
   *  `apps/bridge/src/actions/page-hover.ts`. */
  | 'hover'
  /** One wheel gesture over an observed element in a bound document. */
  | 'wheel'
  /** Drag a draggable element onto a second element in the same document. */
  | 'drag'
  /** Seek within an observed native media player. */
  | 'seek_media'
  /** D-335 slice AP (2026-11-07) — fetches a file the page a handle names links to, as the page would
   *  fetch it, its cookies with it: the link `args.ref` or `args.selector` names (its `href`, or a
   *  `src`), or `args.address`. At most `args.max_bytes`, and {@link BRIDGE_FILE_MAX_BYTES}: a larger
   *  file is refused, saying its size. `{ page, url, title, address, filename, mime_type, size, data }`,
   *  `data` the file in base64, which the server keeps among the owner's files and answers by its ref.
   *  `apps/bridge/src/actions/page-files.ts`. */
  | 'download_file'
  /** D-335 slice AQ (2026-11-07) — puts a file into the file field (`<input type="file">`) a page
   *  handle's `args.ref` or `args.selector` names, as choosing it in the field's dialog would:
   *  `args.filename`, `args.mime_type` and `args.data` (base64, at most {@link BRIDGE_FILE_MAX_BYTES}),
   *  then the field's `input` and `change` events. A label for the field, or what wraps it (a button,
   *  a drop zone), names it too. `{ attached, page, url, title }`. `apps/bridge/src/actions/page-files.ts`. */
  | 'upload_file'
  /** Set one file input's entire selection in a single action. */
  | 'upload_files';

export const BRIDGE_ACTIONS: ReadonlyArray<BridgeAction> = [
  'read_dom',
  'click',
  'fill',
  'wait_for_selector',
  'extract_table',
  'screenshot',
  'os_notification',
  'inspect',
  'describe',
  'list_tabs',
  'open_tab',
  'wait_for_element',
  'wait_for_playback',
  'read_table',
  'screenshot_page',
  'capture_video_frame',
  'capture_video_frame_ocr',
  'seek_video_frame_ocr',
  'submit',
  'pick',
  'reread',
  'press',
  'scroll',
  'navigate',
  'go_back',
  'reload_page',
  'close_tab',
  'hover',
  'wheel',
  'drag',
  'seek_media',
  'download_file',
  'upload_file',
  'upload_files',
] as const;

/** The actions every Bridge has run since D-148. A Bridge whose capability
 *  profile has no `supported_actions` predates `inspect` and runs only these. */
export const ORIGINAL_BRIDGE_ACTIONS: ReadonlyArray<BridgeAction> = [
  'read_dom',
  'click',
  'fill',
  'wait_for_selector',
  'extract_table',
  'screenshot',
  'os_notification',
] as const;

/** Whether a Bridge with this profile runs `action`, so the server can say
 *  "update the Bridge" before sending one it would answer "unsupported". */
export const bridgeRunsAction = (
  profile: Pick<BridgeCapabilityProfile, 'supported_actions'>,
  action: BridgeAction,
): boolean => {
  const actions: readonly string[] = profile.supported_actions ?? ORIGINAL_BRIDGE_ACTIONS;
  return actions.includes(action);
};

/** Whether a Bridge with this profile runs this command. A `fill` or `click`
 *  that names a page handle or a ref needs a Bridge that runs `describe`: the
 *  two came in the same Bridge (D-335 slice B), and an older Bridge answers a
 *  write with no selector "requires selector argument". */
export const bridgeRunsCommand = (
  profile: Pick<BridgeCapabilityProfile, 'supported_actions' | 'guarded_links' | 'structural_reads' | 'row_checks'
    | 'card_rows' | 'settled_reads' | 'settled_table_reads' | 'table_row_windows' | 'long_waits' | 'horizontal_scroll' | 'generated_download_wait' | 'double_click' | 'triple_click' | 'point_click' | 'point_wheel'
    | 'modified_click' | 'middle_click' | 'right_click' | 'modified_wheel' | 'modified_drag' | 'file_drop'
    | 'text_paste' | 'scroll_positioning' | 'controlled_region_read' | 'target_checks' | 'form_target_checks'>,
  action: BridgeAction,
  args: Record<string, unknown>,
): boolean => bridgeRunsAction(profile, action)
  && (action !== 'scroll' || !isHorizontalScrollDirection(args.to) || profile.horizontal_scroll === true)
  && (action !== 'scroll' || args.percent === undefined && args.viewports === undefined
    || profile.scroll_positioning === true && args.screen === undefined
      && readBridgeScrollAmount(args.percent, args.viewports, args.to) !== undefined)
  && (args.download_wait_ms === undefined || action === 'click' && profile.generated_download_wait === true)
  && (args.click_count === undefined || action === 'click'
    && (args.click_count === 2 && profile.double_click === true || args.click_count === 3 && profile.triple_click === true))
  && (args.click_point === undefined || action === 'click' && profile.point_click === true && readBrowserClickPoint(args.click_point) !== undefined)
  && (args.click_button === undefined || action === 'click'
    && (args.click_button === 'middle' && profile.middle_click === true || args.click_button === 'right' && profile.right_click === true)
    && args.click_count === undefined && args.click_modifiers === undefined && args.navigation_guard === undefined && args.download_wait_ms === undefined)
  && (args.wheel_point === undefined || action === 'wheel' && profile.point_wheel === true && readBrowserClickPoint(args.wheel_point) !== undefined)
  && (args.wheel_modifiers === undefined || action === 'wheel' && profile.modified_wheel === true
    && readBrowserClickModifiers(args.wheel_modifiers) !== undefined)
  && (args.drag_modifiers === undefined || action === 'drag' && profile.modified_drag === true
    && readBrowserClickModifiers(args.drag_modifiers) !== undefined)
  && (args.click_modifiers === undefined || action === 'click' && profile.modified_click === true
    && args.navigation_guard === undefined && readBrowserClickModifiers(args.click_modifiers) !== undefined)
  && (args.delivery === undefined
    || action === 'fill' && args.delivery === 'paste' && profile.text_paste === true
    || (action === 'upload_file' || action === 'upload_files') && args.delivery === 'drop' && profile.file_drop === true)
  && (args.navigation_guard === undefined || action === 'click' && profile.guarded_links === true)
  && (args.controlled_by === undefined || action === 'wait_for_element' && profile.controlled_region_read === true)
  // D-402 slice G — a click or typing named by the row it sits in needs a Bridge that checks the row
  // again at the step: an older one drops the argument and acts on the element alone.
  && (args.within === undefined || (action === 'click' || action === 'fill' || action === 'submit') && profile.row_checks === true)
  // 2026-11-21 (task P) — and one named by the card it sits in needs a Bridge that finds the card: one that
  // checks rows alone finds no row around it and refuses every such step.
  && (args.within_card === undefined || profile.card_rows === true)
  && (args.require_target === undefined || action === 'click' && profile.target_checks === true
    && typeof args.require_target === 'object' && args.require_target !== null
    && (!('form' in args.require_target || 'fields' in args.require_target) || profile.form_target_checks === true))
  // 2026-11-21 (D-402, task H) — a click or a sent form watched longer than an older Bridge watches needs one that watches
  // that long: an older one stops at 10 s, and the step's check fails before its time.
  && (Math.max(Number(args.watch_ms ?? 0), Number(args.send_watch_ms ?? 0)) <= BRIDGE_SHORT_WAIT_MAX_MS || profile.long_waits === true)
  && (args.preserve_structure !== true || ['inspect', 'reread'].includes(action) && profile.structural_reads === true)
  // 2026-11-20 — a read asked to settle needs a Bridge that waits: an older one ignores the argument and reads at once.
  // 2026-12-21 — a table read from a row offset needs a Bridge that skips the rows: an older one drops the argument
  //   and answers the table's first rows again.
  && (args.table_from === undefined || action === 'read_table' && profile.table_row_windows === true)
  && (args.settle_ms === undefined || (action === 'read_table' ? profile.settled_table_reads === true
    : ['inspect', 'reread'].includes(action) && profile.settled_reads === true))
  && (action === 'inspect' || action === 'describe' || (args.page === undefined && args.ref === undefined)
    || bridgeRunsAction(profile, 'describe'));

/** D-335 §3.2 — the most HTML one `inspect` answers when the command names no
 *  `max_chars`, about 10k tokens. A page that does not fit is cut at an element
 *  boundary and answers `truncated`. Since slice P the server names the size of
 *  each read; a server from before names none and hands the HTML to a model as
 *  it is, so this stays its size. */
export const BRIDGE_INSPECT_MAX_CHARS = 40_000;
/** D-335 §3.2 — the most of one text node, field value or attribute `inspect`
 *  keeps when the command names no `max_value_chars`; a longer one is cut and
 *  ends with an ellipsis. */
export const BRIDGE_INSPECT_MAX_VALUE_CHARS = 2_000;
/** D-335 slice P — the most one `inspect` answers whatever size the server
 *  names, a fit rather than a choice: the answer is one WebSocket message, the
 *  server takes one of at most 4 MiB (`RPC_WS_MAX_PAYLOAD_BYTES`, pinned against
 *  this by `bridge-inspect-ceiling.test.ts`), and a character costs at most 6
 *  bytes of JSON (`\u001f`), so 600,000 of them always fit. */
export const BRIDGE_INSPECT_CEILING_CHARS = 600_000;
/** The keys of an `inspect` answer. */
export const BRIDGE_INSPECT_OUTPUT_KEYS = ['page', 'url', 'title', 'html', 'truncated', 'selector_matches', 'selected_index',
  'document_response_status'] as const;
export const BRIDGE_FORM_DATA_OUTPUT_KEYS = ['page', 'url', 'title', 'form_data', 'form_controls', 'control_name'] as const;
/** Drafts alone may verify visible fields when every omission is a native
 * hidden input with a name disjoint from visible controls and captured entries.
 * Never evidence of a complete submission. No hidden names or values travel. */
export const BRIDGE_DRAFT_FORM_OUTPUT_KEYS = [...BRIDGE_FORM_DATA_OUTPUT_KEYS, 'only_hidden_inputs_omitted'] as const;
export const BRIDGE_TRANSCRIPT_OUTPUT_KEYS = ['page', 'url', 'title', 'transcript'] as const;

export interface BridgeMediaTranscript {
  label?: string;
  source?: string;
  media_kind?: 'audio' | 'video';
  paused?: boolean;
  tracks: Array<{
    label: string;
    language: string;
    kind: 'captions' | 'subtitles';
    state: 'ready' | 'loading' | 'failed';
    cue_count: number;
  }>;
  cues: Array<{ track: number; start_seconds: number; end_seconds: number | null; text: string }>;
  from: number;
  available_cues: number;
  omitted_cues: number;
  next_from?: number;
  tracks_truncated: boolean;
  complete: boolean;
}

export const isBridgeMediaTranscript = (value: unknown): value is BridgeMediaTranscript => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { label, source, media_kind, paused, tracks, cues, from, available_cues, omitted_cues,
    next_from, tracks_truncated, complete } = value as BridgeMediaTranscript;
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if ((label !== undefined && typeof label !== 'string') || (source !== undefined && typeof source !== 'string')
    || (media_kind !== undefined && media_kind !== 'audio' && media_kind !== 'video')
    || (paused !== undefined && typeof paused !== 'boolean')
    || typeof tracks_truncated !== 'boolean' || typeof complete !== 'boolean'
    || !count(from) || !count(available_cues) || !count(omitted_cues)
    || !Array.isArray(tracks) || tracks.length > 32 || !Array.isArray(cues)) return false;
  if (!tracks.every(track => track && typeof track.label === 'string' && typeof track.language === 'string'
    && (track.kind === 'captions' || track.kind === 'subtitles')
    && ['ready', 'loading', 'failed'].includes(track.state) && count(track.cue_count))
    || tracks.reduce((sum, track) => sum + track.cue_count, 0) !== available_cues) return false;
  if (!cues.every(cue => cue && count(cue.track) && cue.track < tracks.length && typeof cue.text === 'string'
    && Number.isFinite(cue.start_seconds) && (cue.end_seconds === null
      || Number.isFinite(cue.end_seconds) && cue.end_seconds >= cue.start_seconds))) return false;
  const end = Math.min(from, available_cues) + cues.length + omitted_cues;
  if (end > available_cues || next_from !== (end < available_cues ? end : undefined) || next_from === from) return false;
  return complete === (from === 0 && next_from === undefined && omitted_cues === 0 && !tracks_truncated
    && tracks.length > 0 && tracks.every(track => track.state === 'ready'));
};

export interface BridgeFormData {
  entries: Array<{ name: string; value: string }>;
  complete: boolean;
}
export const isBridgeFormData = (value: unknown): value is BridgeFormData => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const { entries, complete } = value as Record<string, unknown>;
  return Object.keys(value).length === 2 && typeof complete === 'boolean' && Array.isArray(entries)
    && entries.every(entry => entry !== null && typeof entry === 'object' && !Array.isArray(entry)
      && Object.keys(entry).length === 2 && typeof entry.name === 'string' && entry.name.length > 0 && typeof entry.value === 'string');
};

export interface BridgeFormControls {
  items: Array<{ name: string; type: string; disabled: boolean; selector?: string }>;
  complete: boolean;
}
export const isBridgeFormControls = (value: unknown): value is BridgeFormControls => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const { items, complete } = value as Record<string, unknown>;
  return Object.keys(value).length === 2 && typeof complete === 'boolean' && Array.isArray(items) && items.length <= 64
    && items.every(item => item !== null && typeof item === 'object' && !Array.isArray(item)
      && Object.keys(item).length === (item.selector === undefined ? 3 : 4)
      && typeof item.name === 'string' && item.name.length > 0 && item.name.length <= 160
      && typeof item.type === 'string' && item.type.length > 0 && item.type.length <= 32
      && typeof item.disabled === 'boolean'
      && (item.selector === undefined || typeof item.selector === 'string'
        && item.selector.startsWith('#') && item.selector.length > 1 && item.selector.length <= 161));
};
/** The keys of a `describe` answer. */
export const BRIDGE_DESCRIBE_OUTPUT_KEYS = ['page', 'url', 'title', 'role', 'label', 'protected'] as const;
/** The keys of a `list_tabs` answer, and the most tabs it lists. */
export const BRIDGE_TABS_OUTPUT_KEYS = ['tabs', 'truncated'] as const;
export const BRIDGE_TABS_MAX = 50;
/** The keys of an `open_tab` answer. */
export const BRIDGE_OPEN_OUTPUT_KEYS = ['page', 'url', 'title'] as const;
/** The keys of a `click` answer. Since 2026-11-04 a click by page handle also answers the page the
 *  tab shows once the click has settled, as `open_tab` does: a new handle when the click loaded a
 *  new page, so the model need not list the tabs to find it. A Bridge adds them only when the
 *  server lists them here, and a server takes `clicked` alone from an older Bridge. Slice J adds
 *  `moved`, whether a page started loading or the address changed, and `challenge`: the CAPTCHA
 *  that page shows and nobody has solved, named by its maker; and `args.watch_ms`, how long to
 *  watch for the page to start moving, up to {@link BRIDGE_WATCH_MAX_MS}.
 *
 *  Slice K adds `problem`: the text of an error message the click led to, one the page did not
 *  show before it (or, on a page it loaded, one a form's answer shows). `failed`: `args.fail`
 *  (`{ selector, text? }`, the step's `fail_when` on the page) showed while the Bridge watched.
 *  `sent` records that a trusted native submit on the clicked control's form proceeded.
 *  `submit_attempted` records activation when submission is unconfirmed or blocked.
 *  `form_dialog_closed` records a native dialog submission that closed its dialog.
 *  `form_navigation_local` records a form navigation that committed in the same document. Native
 *  validation failures observed during the browser's submit default can supply `problem`. A prepared
 *  submitter or an observed submit event can extend the watch with `args.send_watch_ms`.
 *  A watch ends as soon as a CAPTCHA, a problem or the failure shows.
 *  `opened_tabs` holds the readable tabs Chrome observed opening during the action.
 *  `destination_tab` holds a readable existing tab that received the link navigation.
 *  `frame_ready` confirms a new match inside the verified action frame. */
export const BRIDGE_CLICK_OUTPUT_KEYS = ['clicked', 'page', 'url', 'title', 'moved', 'challenge', 'problem', 'failed',
  'sent', 'submit_attempted', 'form_dialog_closed', 'form_navigation_local', 'acted_on',
  'opened_tabs', 'destination_tab', 'frame_ready'] as const;
/** Optional private click output. The server stores the generated file before returning the click result. */
export const BRIDGE_GENERATED_DOWNLOAD_KEY = 'generated_download';
/** Optional private click output for a set of files, with one shared Bridge file byte budget. */
export const BRIDGE_GENERATED_DOWNLOADS_KEY = 'generated_downloads';
/** Private handoff from an action to its own read-only success check. The
 * containing page stays current. Only the child that received the action
 * can supply additional evidence, while both documents are unchanged. */
export const BRIDGE_FRAME_WAIT_KEY = 'frame_wait';
export interface BridgeFrameWait {
  page: string;
  url: string;
  owner_url: string;
  depth: number;
}
export const isBridgeFrameWait = (value: unknown): value is BridgeFrameWait => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 4) return false;
  const frame = value as Partial<BridgeFrameWait>;
  if (typeof frame.page !== 'string' || !/^\d{1,10}:[\w-]{1,128}$/.test(frame.page)
    || typeof frame.url !== 'string' || typeof frame.owner_url !== 'string'
    || typeof frame.depth !== 'number' || !Number.isSafeInteger(frame.depth) || frame.depth < 1 || frame.depth > 32) return false;
  try {
    const url = new URL(frame.url), owner = new URL(frame.owner_url);
    return /^https?:$/.test(url.protocol) && url.origin === owner.origin && owner.protocol === url.protocol
      && !url.username && !url.password && !owner.username && !owner.password;
  } catch { return false; }
};
/** A fill can confirm a selection already matched without dispatching an input event. */
export const BRIDGE_FILL_OUTPUT_KEYS = ['filled', 'challenge', 'acted_on', 'selection_unchanged'] as const;
export const BRIDGE_PASTE_OUTPUT_KEYS = ['pasted', 'challenge', 'acted_on'] as const;
export const BRIDGE_TEXT_MAX_CHARS = 20_000;
/** A submit answer carries submission evidence and the view after activation.
 *  An attempted submission may report a native activation validation failure in `problem`.
 *  A response in a separate tab is carried in `opened_tabs`. */
export const BRIDGE_SUBMIT_OUTPUT_KEYS = ['submitted', 'submit_attempted', 'form_dialog_closed', 'form_navigation_local',
  'filled', 'page', 'url', 'title', 'moved', 'challenge', 'problem',
  'failed', 'acted_on', 'opened_tabs', 'frame_ready'] as const;
/** D-335 slice U — the keys of a `press` answer: `pressed` (the key as read), then as a click
 *  answers, including the same form evidence. `problem` records observed validation
 *  during native submit activation, `selected_text` after a text selection shortcut,
 *  and `focused` for the observed label after Tab. An observed submit can extend the
 *  watch with `args.send_watch_ms`. */
export const BRIDGE_PRESS_OUTPUT_KEYS = ['pressed', 'page', 'url', 'title', 'moved', 'challenge', 'problem', 'failed',
  'sent', 'submit_attempted', 'form_dialog_closed', 'form_navigation_local', 'acted_on', 'selected_text', 'focused',
  'opened_tabs', 'destination_tab', 'frame_ready'] as const;

/** D-335 slice W — `acted_on`, in a `click`, `fill`, `submit`, `press` or `pick` answer by page handle: the element
 *  acted on, as the Bridge read it just before (the page's address and title, its role and label as an ask names it,
 *  whether it is a field for a password, a sign-in code or a card) and `selector`, a CSS selector that finds it again
 *  another day, by the picker's rules, present only when it matches that element alone (never one inside a web
 *  component or a frame). From Bridge 0.0.8, to a server that asks; the server keeps it for the turn's steps and does
 *  not pass it to the model. */
export const BRIDGE_ACTED_ON_KEY = 'acted_on';
export interface BridgeActedOn {
  url: string;
  title: string;
  role: string;
  label: string;
  protected: boolean;
  /** D-402 slice G (§3.1) — the kind of secret a protected field takes, as the page says it (Bridge 0.0.13). */
  protected_kind?: BridgeProtectedKind;
  selector?: string;
}
/** D-402 slice G — the kinds of secret a protected field can take, from its `autocomplete`. */
export type BridgeProtectedKind = 'password' | 'sign-in code' | 'card';
/** D-402 slice G (§4.1) — the `detail` of the Bridge's refusal of a click or typing whose row no longer
 *  shows the texts the step named it by. Checked before anything is typed or clicked, so the server
 *  may find the element again and send the step once more. */
export const BRIDGE_ROW_CHANGED_DETAIL = 'row_changed';
const PROTECTED_KINDS: ReadonlySet<string> = new Set(['password', 'sign-in code', 'card']);
/** The `acted_on` of an answer, when it is one. */
export const readBridgeActedOn = (value: unknown): BridgeActedOn | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.url !== 'string' || typeof v.title !== 'string' || typeof v.role !== 'string' || typeof v.label !== 'string'
    || typeof v.protected !== 'boolean' || (v.selector !== undefined && typeof v.selector !== 'string')) return undefined;
  return { url: v.url, title: v.title, role: v.role, label: v.label, protected: v.protected,
    ...(typeof v.protected_kind === 'string' && PROTECTED_KINDS.has(v.protected_kind)
      ? { protected_kind: v.protected_kind as BridgeProtectedKind } : {}),
    ...(typeof v.selector === 'string' ? { selector: v.selector } : {}) };
};

/** D-335 slice U — the keys of a `scroll` answer: the page, and the screen it now shows, of how many. */
export const BRIDGE_SCROLL_OUTPUT_KEYS = ['page', 'url', 'title', 'screen', 'screens'] as const;
/** D-335 slice U — where a `scroll` goes, a screen at a time. */
export const BRIDGE_SCROLL_TO = ['next', 'previous', 'top', 'bottom', 'left', 'right'] as const;
export type BridgeScrollTo = typeof BRIDGE_SCROLL_TO[number];
export const isHorizontalScrollDirection = (to: unknown): to is 'left' | 'right' => to === 'left' || to === 'right';

export type BridgeScrollAmount =
  | { percent: number; viewports?: never; to?: never }
  | { percent?: never; viewports: number; to: 'next' | 'previous' };

export const readBridgeScrollAmount = (percent: unknown, viewports: unknown, to: unknown): BridgeScrollAmount | undefined => {
  if (typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && percent <= 100
    && viewports === undefined && to === undefined) {
    return { percent };
  }
  if (percent === undefined && typeof viewports === 'number' && Number.isFinite(viewports) && viewports > 0
    && (to === undefined || to === 'next' || to === 'previous')) {
    return { viewports, to: to ?? 'next' };
  }
  return undefined;
};

/** D-335 slice X — the keys of a `navigate`, `go_back` or `reload_page` answer: the page the tab
 *  then shows. */
export const BRIDGE_NAVIGATE_OUTPUT_KEYS = ['page', 'url', 'title'] as const;
/** D-335 slice X — the keys of a `close_tab` answer. */
export const BRIDGE_CLOSE_OUTPUT_KEYS = ['closed'] as const;
/** D-335 slice X — the keys of a `hover` answer. */
export const BRIDGE_HOVER_OUTPUT_KEYS = ['hovered', 'page', 'url', 'title'] as const;
export const BRIDGE_WHEEL_OUTPUT_KEYS = ['wheel_dispatched', 'wheel_prevented', 'page', 'url', 'title'] as const;
export const BRIDGE_WHEEL_DIRECTIONS = ['up', 'down', 'left', 'right'] as const;
export const BRIDGE_WHEEL_DEFAULT_PIXELS = 120;
export const BRIDGE_WHEEL_MAX_PIXELS = 10_000;
export interface BrowserWheelGesture {
  readonly direction: typeof BRIDGE_WHEEL_DIRECTIONS[number];
  readonly pixels: number;
  readonly point?: BrowserClickPoint;
  readonly modifiers?: readonly BrowserClickModifier[];
}

export const readBrowserWheelGesture = (
  direction: unknown, pixels: unknown, point?: unknown, modifiers?: unknown,
): BrowserWheelGesture | undefined => {
  if (!(BRIDGE_WHEEL_DIRECTIONS as readonly unknown[]).includes(direction)) return undefined;
  const distance = pixels === undefined ? BRIDGE_WHEEL_DEFAULT_PIXELS : pixels;
  if (typeof distance !== 'number' || !Number.isSafeInteger(distance) || distance < 1 || distance > BRIDGE_WHEEL_MAX_PIXELS) return undefined;
  const position = readBrowserClickPoint(point);
  const held = readBrowserClickModifiers(modifiers);
  if (point !== undefined && position === undefined || modifiers !== undefined && held === undefined) return undefined;
  return { direction: direction as BrowserWheelGesture['direction'], pixels: distance,
    ...(position !== undefined ? { point: position } : {}), ...(held !== undefined ? { modifiers: held } : {}) };
};

export const BRIDGE_DRAG_OUTPUT_KEYS = [
  'dropped', 'selected', 'resized', 'adjusted', 'dragged', 'drag_start_cancelled', 'page', 'url', 'title', 'moved',
] as const;
export const BRIDGE_SEEK_OUTPUT_KEYS = ['seeked_to', 'paused', 'acted_on'] as const;

/** D-335 slice U — a key to press, with its modifiers, as a page's handlers see it in a
 *  `KeyboardEvent`. `name` is how Recued writes it back: `Control+Enter`. */
export interface BridgeKeyPress {
  name: string;
  key: string;
  code: string;
  keyCode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

const NAMED_KEYS: Readonly<Record<string, readonly [key: string, code: string, keyCode: number]>> = {
  enter: ['Enter', 'Enter', 13], escape: ['Escape', 'Escape', 27], esc: ['Escape', 'Escape', 27], tab: ['Tab', 'Tab', 9],
  space: [' ', 'Space', 32], backspace: ['Backspace', 'Backspace', 8], delete: ['Delete', 'Delete', 46],
  arrowup: ['ArrowUp', 'ArrowUp', 38], arrowdown: ['ArrowDown', 'ArrowDown', 40], arrowleft: ['ArrowLeft', 'ArrowLeft', 37],
  arrowright: ['ArrowRight', 'ArrowRight', 39], up: ['ArrowUp', 'ArrowUp', 38], down: ['ArrowDown', 'ArrowDown', 40],
  left: ['ArrowLeft', 'ArrowLeft', 37], right: ['ArrowRight', 'ArrowRight', 39], home: ['Home', 'Home', 36],
  end: ['End', 'End', 35], pageup: ['PageUp', 'PageUp', 33], pagedown: ['PageDown', 'PageDown', 34],
};
const PUNCTUATION: Readonly<Record<string, readonly [code: string, keyCode: number, shifted: string]>> = {
  '/': ['Slash', 191, '?'], '.': ['Period', 190, '>'], ',': ['Comma', 188, '<'],
  '-': ['Minus', 189, '_'], '=': ['Equal', 187, '+'], ';': ['Semicolon', 186, ':'], "'": ['Quote', 222, '"'],
  '[': ['BracketLeft', 219, '{'], ']': ['BracketRight', 221, '}'], '\\': ['Backslash', 220, '|'], '`': ['Backquote', 192, '~'],
};
const US_SHIFTED_DIGITS = ')!@#$%^&*(';
const MODIFIERS: Readonly<Record<string, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>> = {
  control: 'ctrlKey', ctrl: 'ctrlKey', meta: 'metaKey', cmd: 'metaKey', command: 'metaKey', alt: 'altKey',
  option: 'altKey', shift: 'shiftKey',
};

/** D-335 slice U — a key as an AI or a recipe writes it: a named key (Enter, Escape, Tab, Space,
 *  Backspace, Delete, the arrows, Home, End, PageUp, PageDown, F1 to F12), a letter, a digit, or
 *  one of / . , - = ; ' [ ] \ `, after any of Control, Meta, Alt and Shift joined with `+`
 *  (`Control+Enter`, `Shift+Tab`, `Meta+k`). Printable chords use the US layout.
 *  Case does not matter. `null` for anything else. */
export const parseBridgeKey = (text: unknown): BridgeKeyPress | null => {
  if (typeof text !== 'string') return null;
  const parts = text.trim().split('+').map((part) => part.trim());
  // `Control++` is Control with the plus key, which is not on the list.
  if (parts.length === 0 || parts.length > 5 || parts.some((part) => part === '')) return null;
  const press: BridgeKeyPress = { name: '', key: '', code: '', keyCode: 0, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  for (const part of parts.slice(0, -1)) {
    const modifier = MODIFIERS[part.toLowerCase()];
    if (modifier === undefined || press[modifier]) return null;
    press[modifier] = true;
  }
  const base = parts.at(-1)!;
  const lower = base.toLowerCase();
  const named = Object.hasOwn(NAMED_KEYS, lower) ? NAMED_KEYS[lower] : undefined;
  const fkey = /^f([1-9]|1[0-2])$/.exec(lower);
  if (named) {
    [press.key, press.code, press.keyCode] = named;
  } else if (fkey) {
    press.key = `F${fkey[1]!}`;
    press.code = press.key;
    press.keyCode = 111 + Number(fkey[1]);
  } else if (/^[a-z]$/.test(lower)) {
    press.key = press.shiftKey ? lower.toUpperCase() : lower;
    press.code = `Key${lower.toUpperCase()}`;
    press.keyCode = lower.toUpperCase().charCodeAt(0);
  } else if (/^[0-9]$/.test(base)) {
    press.key = press.shiftKey ? US_SHIFTED_DIGITS[Number(base)]! : base;
    press.code = `Digit${base}`;
    press.keyCode = base.charCodeAt(0);
  } else if (Object.hasOwn(PUNCTUATION, base)) {
    const [code, keyCode, shifted] = PUNCTUATION[base]!;
    press.key = press.shiftKey ? shifted : base;
    press.code = code;
    press.keyCode = keyCode;
  } else {
    return null;
  }
  const shown = press.key === ' ' ? 'Space' : press.key.length === 1 ? lower : press.key;
  press.name = [press.ctrlKey ? 'Control' : '', press.metaKey ? 'Meta' : '', press.altKey ? 'Alt' : '', press.shiftKey ? 'Shift' : '', shown]
    .filter((piece) => piece !== '').join('+');
  return press;
};

/** D-335 slice L — the keys of a `pick` answer: `filled`, `picked` (the text of the option it
 *  clicked), and the page the tab shows once the click settles, as a click answers it. */
export const BRIDGE_PICK_OUTPUT_KEYS = ['filled', 'picked', 'page', 'url', 'title', 'moved', 'challenge',
  'acted_on'] as const;
/** D-335 slice L — the longest a `pick` waits for its suggestion (`args.pick_ms`). */
export const BRIDGE_PICK_MAX_MS = 10_000;
/** How long a click by page handle watches its tab for a page to start loading, and the longest
 *  it then waits for that page to finish. A click that loads nothing costs the first. */
export const BRIDGE_CLICK_SETTLE_MS = 800;
export const BRIDGE_CLICK_LOAD_MAX_MS = 10_000;
/** 2026-11-20 — a read asked to settle (`settle_ms`, a Bridge with `settled_reads`) reads once no content of the page has
 *  been added, removed or changed for this long, and no shown region says it is busy (`aria-busy="true"`). Changes to
 *  attributes alone, such as an animation's, do not count. A click that loads nothing gets only the
 *  {@link BRIDGE_CLICK_SETTLE_MS} watch, so a dialog, a list drawn by a script or a route change was read as it was
 *  drawn; the model padded nearly every batch with a fixed wait instead (27 of 30 batches in P's runs on `ba7af419d`). */
export const BRIDGE_READ_QUIET_MS = 400;
/** The longest a read waits to settle. It then reads anyway and answers `settled: false`. */
export const BRIDGE_READ_SETTLE_MAX_MS = 3_000;
/** 2026-11-20 (the owner: "go ahead", a wait at the Bridge) — the longest a read asked to wait for the page to change
 *  (`wait_change_ms`, a Bridge with `settled_waits`) waits, the act tool's longest wait. It then reads anyway and
 *  answers whether the page had changed (`changed`) and held still (`settled`). 2026-11-21 (D-402, task H) — 30 s from
 *  Bridge 0.0.14 (`long_waits`), as long as one wait may take; an older Bridge stops at {@link BRIDGE_SHORT_WAIT_MAX_MS}. */
export const BRIDGE_WAIT_CHANGE_MAX_MS = 30_000;
/** D-335 slice J — the longest a click or a sent form watches for its page to start moving, when
 *  the command asks for longer than {@link BRIDGE_CLICK_SETTLE_MS} (`args.watch_ms`): a sign-in
 *  form that checks the password with the site before it loads the next page moves on only once
 *  the site has answered. A Bridge asked for a CAPTCHA (`challenge`) stops watching as soon as one
 *  shows, and one that predates the argument watches for the usual time. 2026-11-21 (D-402, task H) — 30 s from Bridge
 *  0.0.14 (`long_waits`), as long as one check may take; an older Bridge stops at {@link BRIDGE_SHORT_WAIT_MAX_MS}. */
export const BRIDGE_WATCH_MAX_MS = 30_000;
/** 2026-11-21 (D-402, benchmark task H, live) — the most a Bridge before 0.0.14 watches a click or a sent form
 *  ({@link BRIDGE_WATCH_MAX_MS}) or waits for a page to change ({@link BRIDGE_WAIT_CHANGE_MAX_MS}). A longer watch
 *  needs `long_waits`; a longer wait for a change is waited by the server instead (`bridge-performance.ts`). */
export const BRIDGE_SHORT_WAIT_MAX_MS = 10_000;
/** D-347 follow-up 18 (2026-11-08) — the longest a click by its page waits for what covers its element to go:
 *  a banner shown in turn over the one it names, a notice that new mail has come, a list's loading veil. A
 *  dialog over it is refused at once. Within the command's budget, leaving 15 s for the click and the watch
 *  after it, so a command of the default 30 s waits this long and a shorter one less. */
export const BRIDGE_CLICK_WAIT_MS = 8_000;

/** D-335 — the Bridge's answer (`selector_not_found`) for a ref whose element has gone from a
 *  page still open. */
export const BRIDGE_PAGE_CHANGED_MESSAGE = 'The page changed since it was inspected: inspect it again.';
/** D-335 — the Bridge's answer (`selector_not_found`) for a page handle whose document Chrome no
 *  longer has: it navigated, reloaded or closed. Inspecting the same handle again can only fail
 *  again, so the AI is sent to the tabs for the page's current one (slice D). */
export const BRIDGE_PAGE_GONE_MESSAGE = 'The page has reloaded, gone to another address or closed since it was read: '
  + 'list the tabs for its current page handle, then inspect it.';

/** 2026-11-04 — whether a Bridge error says a page handle or a ref will never read again. Neither
 *  comes back, so a held write whose element reads as one fails then instead of being asked (an
 *  approval could only end in the same error). Matched on the message, which a 0.0.6 Bridge
 *  already sends; a selector that matches nothing is not one, since its element may yet appear. */
export const isBridgeTargetGone = (error: { readonly code?: string; readonly message?: string } | undefined): boolean =>
  error?.code === 'selector_not_found'
  && (error.message === BRIDGE_PAGE_CHANGED_MESSAGE || error.message === BRIDGE_PAGE_GONE_MESSAGE);

/** D-347 follow-up 17 (2026-11-08) — the Bridge's answer (`selector_not_found`) before a step that acts by a
 *  ref whose element is still on the page but shows something other than the page's last read did, when no
 *  other element now shows that: a list the page drew anew into the same elements, on its own (a timer, a
 *  push) or after a step. `now` and `was` say what it shows, in its row when it has one (`page-rebind.ts`). */
export const bridgeElementChangedMessage = (ref: string, now: string, was: string): string =>
  `${ref} now shows ${now}, where the page's last read showed ${was}: the page changed it since it was `
  + 'inspected. Inspect it again.';
const BRIDGE_ELEMENT_CHANGED = /^e\d+ now shows .+, where the page's last read showed .+: the page changed it since it was inspected\. Inspect it again\.$/s;
/** D-347 follow-up 17 — whether a Bridge error says the page changed what a ref names since it was read: its
 *  element gone ({@link BRIDGE_PAGE_CHANGED_MESSAGE}) or showing something else
 *  ({@link bridgeElementChangedMessage}). The server then reads the page again and answers what changed with
 *  the error, so the AI can act on the page as it is without a round to inspect it. */
export const isBridgeRefChanged = (error: { readonly code?: string; readonly message?: string } | undefined): boolean =>
  error?.code === 'selector_not_found'
  && (error.message === BRIDGE_PAGE_CHANGED_MESSAGE || BRIDGE_ELEMENT_CHANGED.test(error.message ?? ''));

/** D-335 slice H — how long `wait_for_element` waits when no time is given,
 *  and the longest it waits. The command's own budget stays above it. */
export const BRIDGE_WAIT_DEFAULT_MS = 10_000;
export const BRIDGE_WAIT_MAX_MS = 30_000;
/** The keys of a `wait_for_element` answer. Slice K: with `args.fail` (`{ selector, text? }`) it
 *  also watches for that, and ends `found: false, failed: true` as soon as it shows; with
 *  `args.problems`, for an error message the step before led to (`problem`, its text). A Bridge
 *  answers them only when asked. */
export const BRIDGE_WAIT_OUTPUT_KEYS = ['page', 'url', 'title', 'found', 'waited_ms', 'failed', 'problem', 'match_counts'] as const;
export const BRIDGE_PLAYBACK_WAIT_OUTPUT_KEYS = ['page', 'url', 'title', 'found', 'waited_ms', 'playback', 'playback_results', 'playback_checkpoint'] as const;
/** D-335 slice H — the most rows one `read_table` answers. Its cells share
 *  inspect's budget: at most {@link BRIDGE_INSPECT_MAX_CHARS} characters in all,
 *  and at most {@link BRIDGE_INSPECT_MAX_VALUE_CHARS} in one cell. A table that
 *  does not fit answers the rows that did, with `truncated`.
 *  2026-12-21 — and, to a command that expects it, `next_from`: the body rows
 *  before the first one it did not answer. `table_from` skips that many body
 *  rows (a Bridge with `table_row_windows`), and the answer says `from`. */
export const BRIDGE_TABLE_MAX_ROWS = 500;
/** An active sort declared on one visible table header. */
export interface BridgeTableSort {
  readonly header: string;
  readonly direction: 'ascending' | 'descending' | 'other';
}

export const isBridgeTableSort = (value: unknown): value is BridgeTableSort => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const { header, direction } = value as Record<string, unknown>;
  return Object.keys(value).length === 2 && typeof header === 'string' && header.trim() !== ''
    && header.length <= BRIDGE_INSPECT_MAX_VALUE_CHARS + 1
    && (direction === 'ascending' || direction === 'descending' || direction === 'other');
};

/** Declared totals refer to the full table, including its header rows.
 *  -1 is an explicitly unknown total. Index arrays parallel the returned
 *  rows and columns. Text labels parallel their numeric indices, with null
 *  entries where the observed position has no unambiguous label. */
export interface BridgeTablePositions {
  total_rows?: number;
  total_columns?: number;
  row_indices?: Array<number | null>;
  column_indices?: number[];
  row_index_texts?: Array<string | null>;
  column_index_texts?: Array<string | null>;
}

export const isBridgeTablePositions = (value: unknown, rows: number, columns: number): value is BridgeTablePositions => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.length === 0 || keys.some(key => !['total_rows', 'total_columns', 'row_indices', 'column_indices',
    'row_index_texts', 'column_index_texts'].includes(key))) return false;
  const { total_rows, total_columns, row_indices, column_indices, row_index_texts, column_index_texts } = value as Record<string, unknown>;
  const total = (count: unknown): count is number => typeof count === 'number' && Number.isSafeInteger(count) && count >= -1;
  const ordered = (indices: unknown, length: number, count: unknown, nullable: boolean): boolean => {
    if (!Array.isArray(indices) || indices.length !== length) return false;
    let last = 0;
    return indices.every(index => {
      if (nullable && index === null) return true;
      if (!Number.isSafeInteger(index) || index <= last || total(count) && count >= 0 && index > count) return false;
      last = index;
      return true;
    }) && last > 0;
  };
  const alignedText = (labels: unknown, indices: unknown, length: number): boolean =>
    Array.isArray(indices) && Array.isArray(labels) && labels.length === length && labels.some(label => label !== null)
    && labels.every((label, i) => label === null || typeof indices[i] === 'number' && typeof label === 'string'
      && label.trim() !== '' && label.length <= BRIDGE_INSPECT_MAX_VALUE_CHARS);
  return (total_rows === undefined || total(total_rows)) && (total_columns === undefined || total(total_columns))
    && (row_indices === undefined || ordered(row_indices, rows, total_rows, true))
    && (column_indices === undefined || ordered(column_indices, columns, total_columns, false))
    && (row_index_texts === undefined || alignedText(row_index_texts, row_indices, rows))
    && (column_index_texts === undefined || alignedText(column_index_texts, column_indices, columns));
};

/** The keys of a `read_table` answer, including optional observed metadata. */
export const BRIDGE_TABLE_OUTPUT_KEYS = ['page', 'url', 'title', 'columns', 'rows', 'truncated', 'sort', 'display_order', 'positions', 'cell_headers', 'grid_cells', 'grid_scroll', 'busy_wait_ms', 'navigation_links', 'cell_links', 'cell_link_urls', 'cell_link_url_column', 'from', 'next_from'] as const;

/** An observed link in a displayed cell. Positions are one-based within the returned rows and columns. */
export interface BridgeTableCellLink {
  readonly row: number;
  readonly column: number;
  readonly label: string;
  readonly ref: string;
}

export const BRIDGE_TABLE_CELL_LINK_LIMITS = { links: 16, label_chars: 120, json_chars: 1_600 };
export const BRIDGE_TABLE_CELL_URL_LIMITS = { links: 16, url_chars: 640, json_chars: 2_400 };

export interface BridgeTableCellUrl {
  readonly row: number;
  readonly column: number;
  readonly url: string;
}

/** The one witnessed navigation column has one address for every returned row. */
export const isBridgeTableCellUrlColumn = (column: unknown, links: readonly BridgeTableCellUrl[], rows: number): column is number =>
  Number.isSafeInteger(column) && rows > 0 && links.length === rows
  && links.every((link, index) => link.row === index + 1 && link.column === column);

export const isBridgeTableCellLinks = (value: unknown, rows: number, columns: number): value is BridgeTableCellLink[] => {
  const limits = BRIDGE_TABLE_CELL_LINK_LIMITS;
  if (!Array.isArray(value) || value.length < 1 || value.length > limits.links) return false;
  const positions = new Set<string>();
  const refs = new Set<string>();
  for (const link of value) {
    if (!link || typeof link !== 'object' || Array.isArray(link) || Object.keys(link).length !== 4
      || !Number.isSafeInteger(link.row) || link.row < 1 || link.row > rows
      || !Number.isSafeInteger(link.column) || link.column < 1 || link.column > columns
      || typeof link.label !== 'string' || !link.label.trim() || link.label.length > limits.label_chars
      || typeof link.ref !== 'string' || !/^e[1-9]\d{0,8}$/u.test(link.ref) || refs.has(link.ref)) return false;
    const position = String(link.row) + ':' + String(link.column);
    if (positions.has(position)) return false;
    positions.add(position);
    refs.add(link.ref);
  }
  return JSON.stringify(value).length <= limits.json_chars;
};

/** Addresses name one displayed cell in the returned rows and columns. */
export const isBridgeTableCellUrls = (value: unknown, rows: number, columns: number): value is BridgeTableCellUrl[] => {
  const limits = BRIDGE_TABLE_CELL_URL_LIMITS;
  if (!Array.isArray(value) || !value.length || value.length > limits.links) return false;
  let previous = 0;
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).length !== 3
      || !Number.isSafeInteger(entry.row) || entry.row < 1 || entry.row > rows
      || !Number.isSafeInteger(entry.column) || entry.column < 1 || entry.column > columns
      || typeof entry.url !== 'string' || entry.url.length > limits.url_chars) return false;
    const position = (entry.row - 1) * columns + entry.column;
    if (position <= previous) return false;
    previous = position;
    try {
      const url = new URL(entry.url);
      if (url.href !== entry.url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
    } catch { return false; }
  }
  return JSON.stringify(value).length <= limits.json_chars;
};

export interface BridgeTableNavigationLink {
  readonly label: string;
  readonly url: string;
}

export const BRIDGE_TABLE_NAVIGATION_LIMITS = { links: 6, label_chars: 120, url_chars: 640, json_chars: 1_200 };

export const isBridgeTableNavigationLinks = (value: unknown): value is BridgeTableNavigationLink[] => {
  const limits = BRIDGE_TABLE_NAVIGATION_LIMITS;
  if (!Array.isArray(value) || value.length < 1 || value.length > limits.links) return false;
  const addresses = new Set<string>();
  for (const link of value) {
    if (!link || typeof link !== 'object' || Object.keys(link).length !== 2
      || typeof link.label !== 'string' || !link.label.trim() || link.label.length > limits.label_chars
      || typeof link.url !== 'string' || link.url.length > limits.url_chars || addresses.has(link.url)) return false;
    try {
      const url = new URL(link.url);
      if (url.href !== link.url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
    } catch { return false; }
    addresses.add(link.url);
  }
  return JSON.stringify(value).length <= limits.json_chars;
};
/** A bounded read stopped while the page still declared the table busy. */
export const BRIDGE_TABLE_BUSY_DETAIL = 'table_busy';
export const BRIDGE_TABLE_NOT_FOUND_MESSAGE = 'No table on the page matches.';

/** One cell's explicitly associated header labels. Row and column address
 *  the returned arrays in order, starting at 1. */
export interface BridgeTableCellHeaders {
  row: number;
  column: number;
  headers: string[];
}

export const isBridgeTableCellHeaders = (value: unknown, rows: number, columns: number): value is BridgeTableCellHeaders[] => {
  if (!Array.isArray(value) || !value.length) return false;
  let last = 0;
  return value.every(entry => {
    if (!entry || typeof entry !== 'object' || Object.keys(entry).length !== 3) return false;
    const { row, column, headers } = entry as BridgeTableCellHeaders;
    if (!Number.isSafeInteger(row) || row < 1 || row > rows || !Number.isSafeInteger(column) || column < 1 || column > columns
      || !Array.isArray(headers) || headers.length < 1 || headers.length > 16
      || !headers.every(header => typeof header === 'string' && header.trim() !== '' && header.length <= BRIDGE_INSPECT_MAX_VALUE_CHARS + 1)) return false;
    const position = (row - 1) * columns + column;
    if (position <= last) return false;
    last = position;
    return true;
  });
};
/** D-335 slice H — the longest side of a screenshot, in pixels. A larger capture
 *  is scaled down to it: about the most a model reads at full detail. */
export const BRIDGE_SCREENSHOT_MAX_EDGE = 1568;
/** The most base64 one screenshot may be (about 1.5 MB of picture), well under
 *  the server socket's 4 MiB message cap. A JPEG over it is re-encoded smaller. */
export const BRIDGE_SCREENSHOT_MAX_BASE64 = 2_000_000;
/** D-335 slice AP — the largest file one Bridge answer hands the server: its base64, a third larger,
 *  stays under the server socket's 4 MiB message cap. */
export const BRIDGE_FILE_MAX_BYTES = 2_500_000;
/** Bounds per-file metadata and the approval summary within one upload. */
export const BRIDGE_UPLOAD_MAX_FILES = 20;
/** D-335 slice AP — the keys of a `download_file` answer. */
export const BRIDGE_DOWNLOAD_OUTPUT_KEYS = ['page', 'url', 'title', 'address', 'filename', 'mime_type', 'size', 'data'] as const;
/** D-335 slice AQ — the keys of an `upload_file` answer. */
export const BRIDGE_UPLOAD_OUTPUT_KEYS = ['attached', 'page', 'url', 'title'] as const;
/** The keys of a `screenshot_page` answer. D-335 slice S — `screen` and `screens`: which screen of
 *  the page (or of the element) the picture shows, counted from 1 at its top, of how many. A Bridge
 *  before 0.0.8 answers neither, and the Bridge answers them only to a server that asks.
 *  `viewport` measures the source in CSS pixels. `width` and `height` measure the encoded image. */
export const BRIDGE_SCREENSHOT_OUTPUT_KEYS = ['page', 'url', 'title', 'image', 'mime_type', 'width', 'height',
  'screen', 'screens', 'viewport', 'crop'] as const;

/** A rectangle relative to the screenshot's captured area, in fractions of its width and height. */
export interface BrowserScreenshotCrop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const readBrowserScreenshotCrop = (value: unknown): BrowserScreenshotCrop | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 4
    || !['x', 'y', 'width', 'height'].every(key => Object.hasOwn(value, key))) return undefined;
  const { x, y, width, height } = value as Record<string, unknown>;
  const fraction = (part: unknown): part is number => typeof part === 'number' && part >= 0 && part <= 1;
  if (!fraction(x) || !fraction(y) || !fraction(width) || !fraction(height)
    || width === 0 || height === 0 || x + width > 1 || y + height > 1) return undefined;
  return { x, y, width, height };
};

export const BRIDGE_VIDEO_FRAME_OUTPUT_KEYS = ['page', 'url', 'title', 'image', 'mime_type', 'width', 'height', 'video_frame'] as const;

export interface BridgeVideoFrame {
  source_url: string;
  time_seconds: number;
}

export const isBridgeVideoFrame = (value: unknown): value is BridgeVideoFrame => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const frame = value as Record<string, unknown>;
  if (Object.keys(frame).length !== 2 || typeof frame.source_url !== 'string' || frame.source_url.length > 8192
    || typeof frame.time_seconds !== 'number' || !Number.isFinite(frame.time_seconds) || frame.time_seconds < 0) return false;
  try { return ['http:', 'https:', 'blob:'].includes(new URL(frame.source_url).protocol); }
  catch { return false; }
};

/** D-335 slice H — a picture in a step's output, by reference: the server keeps
 *  the bytes for {@link BROWSER_IMAGE_TTL_MS} and the output carries this. An
 *  AI app over MCP receives the picture itself beside the result; a run's
 *  history, chat and the audit log keep only the reference, so a screenshot is
 *  never stored with them. */
export interface BrowserImageRef {
  type: 'image';
  image_id: string;
  mime_type: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
}

/** How long the server keeps a screenshot after taking it. */
export const BROWSER_IMAGE_TTL_MS = 10 * 60_000;

export const isBrowserImageRef = (value: unknown): value is BrowserImageRef => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const ref = value as Record<string, unknown>;
  return ref.type === 'image' && typeof ref.image_id === 'string' && /^[\w-]{8,64}$/.test(ref.image_id)
    && (ref.mime_type === 'image/jpeg' || ref.mime_type === 'image/png')
    && Number.isSafeInteger(ref.width) && (ref.width as number) > 0
    && Number.isSafeInteger(ref.height) && (ref.height as number) > 0;
};

/** D-148 § A.3.1 — the surface kind a bridge-bound ingredient
 *  represents. `messaging` is permanently rejected by the marketplace
 *  validator (D-145 publishing-vs-messaging rule); only the three
 *  values below are accepted at publish time. */
export type BridgeSurfaceKind = 'publishing' | 'authoring' | 'reading';

export const BRIDGE_SURFACE_KINDS: ReadonlyArray<BridgeSurfaceKind> = [
  'publishing',
  'authoring',
  'reading',
] as const;

export interface BridgeIngredientRef {
  slug: string;
  publisher_id: string;
  /** Semver of the published ingredient. Bridge persists per-version
   *  domain grants — a new version with a wider domain list re-prompts. */
  version: string;
  surface_kind: BridgeSurfaceKind;
  /** Closed list of URL patterns the ingredient touches. Signed by
   *  the ingredient publisher's `publisher_identity_key` at publish
   *  time; bridge verifies the signature at install + at every
   *  grant prompt + at every command dispatch. Tampered domain
   *  lists fail with `ingredient_domain_signature_invalid`. */
  domain_allowlist: string[];
  /** Ed25519 signature over canonical JSON of the ingredient
   *  manifest's domain block, signed with the ingredient's
   *  `publisher_identity_key`. P1 reserves the field; P3 + the
   *  marketplace validator (later D) populate. Spec field name. */
  domain_allowlist_signature: string;
}

/** D-169 P0 Slice 2A — per-command capability envelope (unsigned).
 *
 *  Pre-D-169 the scope rode inside a server-signed `BridgeAuthority`
 *  struct that the bridge verified at every dispatch. D-169 retires the
 *  signing layer (DL-1) — Recued's single-trust-context server makes
 *  per-RPC signing asymmetric defense at a smaller harm surface than
 *  the webclient. The scope shape (action × domain pattern × duration)
 *  is preserved as plain unsigned envelope fields on `BridgeCommand`.
 *
 *  Per-action authorization is the two-way intersection per § A.7:
 *    1. Ingredient's signed `domain_allowlist` includes `target_domain_pattern`
 *       (signature verified upstream; the bridge trusts the ingredient
 *       ref's `domain_allowlist` as already-verified at dispatch).
 *    2. User's `BridgeIngredientGrant.granted_origins` includes the
 *       same pattern.
 *
 *  Both must hold; failure raises `authority_invalid_grant_scope`.
 *  Wider-than-allowlist patterns shouldn't be reachable: the server-side
 *  dispatcher only sends commands whose `target_domain_pattern` is a
 *  member of the ingredient's allowlist (server-side fail-fast). */
/** A main-frame document observed by the paired bridge. Document IDs come
 * from Chrome, rotate on navigation, and are never supplied by a recipe. */
export interface BridgeDocumentIdentity {
  tab_id: number;
  document_id: string;
  url: string;
}

export const BRIDGE_REVIEW_DOCUMENT_LIMIT = 128;
export const isBridgeDocumentIdentity = (value: unknown): value is BridgeDocumentIdentity => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some(key => !['tab_id', 'document_id', 'url'].includes(key))
    || !Number.isSafeInteger(row.tab_id) || (row.tab_id as number) < 0
    || typeof row.document_id !== 'string' || row.document_id.length < 1 || row.document_id.length > 128
    || typeof row.url !== 'string' || row.url.length > 8192) return false;
  try { const url = new URL(row.url); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password; }
  catch { return false; }
};

export interface BridgeCommand {
  /** Server-issued opaque id. Bridge uses for idempotency. */
  command_id: string;
  /** Server-side recipe execution id; used for audit cross-reference
   *  and cancellation routing. */
  recipe_run_id: string;
  /** Server-side step id; used for audit cross-reference. */
  step_id: string;
  ingredient: BridgeIngredientRef;
  /** D-169 P0 Slice 2A — explicit action discriminator (was
   *  `authority.permitted_actions[0]`). Must be a member of the
   *  ingredient manifest's `permitted_actions` (server-side gate). */
  action: BridgeAction;
  /** D-169 P0 Slice 2A — Chrome match-pattern naming the tab + origin
   *  the bridge dispatches against (was `authority.domain_pattern`).
   *  Must be a member of the ingredient's signed `domain_allowlist`
   *  AND the user's per-ingredient grant. */
  target_domain_pattern: string;
  args: Record<string, unknown>;
  /** Closed list per the ingredient manifest. Bridge validates the
   *  output keys it returns are in this set. */
  expects_output_keys: string[];
  /** Wall-clock budget. Default 30_000; max 60_000. */
  timeout_ms: number;
  /** Server-issued idempotency key. Bridge stores in IndexedDB for
   *  24h and replays prior result on retry. */
  idempotency_key: string;
  /** Server-narrowed execution target; never grants a browser permission. An
   * older bridge without this capability cannot be selected for review. */
  reviewed_document?: BridgeDocumentIdentity;
}

export const BRIDGE_COMMAND_DEFAULT_TIMEOUT_MS = 30_000;
export const BRIDGE_COMMAND_MAX_TIMEOUT_MS = 60_000;

/** D-148 § A.3.1 — closed list of error codes a bridge returns. */
export type BridgeErrorCode =
  | 'capacity_gap_logged_in'
  | 'capacity_gap_tab_unavailable'
  | 'capacity_gap_permission_missing'
  | 'selector_not_found'
  | 'authority_invalid'
  | 'authority_expired'
  | 'authority_invalid_grant_scope'
  | 'ingredient_domain_signature_invalid'
  | 'tab_navigation_blocked'
  | 'idempotency_violation'
  | 'delivery_uncertain'
  /** A `fill` ran and read the element back, and it does not hold the value:
   *  an editor that ignored the text, a list with no matching option, a date or
   *  number field that emptied what it could not parse, an element that takes
   *  no typing. Confirmed, unlike `delivery_uncertain`. */
  | 'value_not_applied'
  /** A `read_dom` reached a password, hidden, sign-in code or payment card
   *  field. The bridge never returns what such a field holds. */
  | 'field_protected'
  | 'mv3_lifecycle_killed'
  | 'queue_full'
  | 'unknown';

export const BRIDGE_ERROR_CODES: ReadonlyArray<BridgeErrorCode> = [
  'capacity_gap_logged_in',
  'capacity_gap_tab_unavailable',
  'capacity_gap_permission_missing',
  'selector_not_found',
  'authority_invalid',
  'authority_expired',
  'authority_invalid_grant_scope',
  'ingredient_domain_signature_invalid',
  'tab_navigation_blocked',
  'idempotency_violation',
  'delivery_uncertain',
  'value_not_applied',
  'field_protected',
  'mv3_lifecycle_killed',
  'queue_full',
  'unknown',
] as const;

export type BridgeResultStatus = 'ok' | 'error' | 'timeout' | 'cancelled' | 'rejected';

export interface BridgeResult {
  command_id: string;
  status: BridgeResultStatus;
  /** Present when `status === 'ok'`. Keys are subset of the
   *  command's `expects_output_keys`. */
  outputs?: Record<string, unknown>;
  error?: {
    code: BridgeErrorCode;
    message: string;
    detail?: string;
    /** Multiple shown candidates for this ref at action validation. The existing
     *  selector_not_found message still tells older servers to refresh the page. */
    ambiguous_ref?: { ref: string; count: number; buttons: boolean };
    /** Present only for a confirmed, hit-tested click refusal. */
    obstruction?: BrowserClickObstruction;
    /** Confirmed refusal before a guarded click. */
    target_mismatch?: BrowserTargetMismatch;
  };
  duration_ms: number;
  bridge_version: string;
  /** True iff the server retried with an idempotency_key this bridge
   *  has already seen — helps server detect drift between server
   *  + bridge views. */
  idempotency_key_seen: boolean;
}

/** D-148 § A.3.2 — bridge cancellation primitive. Server can cancel
 *  a queued or executing command; bridge attempts cooperative
 *  cancel + returns BridgeResult `status: 'cancelled'`. */
export interface BridgeCancelCommand {
  command_id: string;
  reason: string;
}

/** D-148 § A.3 — server → bridge wire-envelope union. The bridge SW
 *  parses inbound JSON text frames into one of these variants and
 *  routes to the matching handler (action executor for `command`,
 *  cancel router for `cancel`, OS-notification dispatcher for
 *  `notification`). Adding a fourth variant requires extending this
 *  union — the bridge's envelope router asserts exhaustivity, so an
 *  unhandled kind is a compile-time error.
 *
 *  Lives in `@recued/contracts` so both the server-side dispatcher
 *  (which composes the union) and the bridge-side SW (which consumes
 *  it) share one source of truth — wire-protocol drift is a
 *  compile-time failure on one side or the other. */
export type BridgeWireEnvelope =
  | { kind: 'command'; command: BridgeCommand }
  | { kind: 'cancel'; cancel: BridgeCancelCommand }
  | { kind: 'notification'; notification: ServerToBridgeNotification; receipt_request_id?: string }
  | { kind: 'notification.probe'; request_id: string }
  | { kind: 'notification.clear'; request_id: string; notification_id: string };

/** D-169 P0 Slice 1 — bridge → server wire-envelope union. Sister to
 *  `BridgeWireEnvelope` (server → bridge). Today only `result` is
 *  defined; future bridge → server frames (capability profile
 *  re-push, cancel ack, etc.) add new `kind` variants to this union.
 *
 *  Wire format: same JSON-text framing as the inbound side. The bridge
 *  serializes via `JSON.stringify` + `WsClient.send`; the server-side
 *  inbound router parses + dispatches by `kind`.
 *
 *  Lives in `@recued/contracts` so the bridge (producer) + the future
 *  server-side WS inbound router (consumer) share one source of truth.
 *  Wire-protocol drift between sides is a compile-time failure. */
export type BridgeFromBridgeWireEnvelope =
  | { kind: 'result'; result: BridgeResult }
  | { kind: 'notification_receipt'; receipt: BridgeNotificationReceipt };

export interface BridgeNotificationReceipt {
  request_id: string;
  outcome: 'ready' | 'denied' | 'displayed' | 'cleared' | 'failed';
  notification_id?: string;
}

/** D-148 § A.3.2 — queue state visible to server. Bridge enforces
 *  `max_queue_depth = 32` by default; overflow returns 429 to server. */
export interface BridgeQueueState {
  current_command_id?: string;
  queue: BridgeCommand[];
  max_queue_depth: number;
  paused: boolean;
}

export const BRIDGE_MAX_QUEUE_DEPTH = 32;
export const BRIDGE_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24h

/** D-148 § A.3.5 — content-minimized notification payload server →
 *  bridge. Body field renders as plain text without inline detail by
 *  default (lock-screen leak protection); user opts into expanded
 *  notifications per-recipe in settings. */
export interface ServerToBridgeNotification {
  notification_id: string;
  title: string;
  body: string;
  icon_url?: string;
  /** Groups same-tag notifications to avoid spam. */
  tag?: string;
  click_action?: BridgeClickAction;
}

export type BridgeClickAction =
  | { kind: 'open_url'; url: string }
  | { kind: 'open_webclient'; path: string }
  | { kind: 'rpc_callback'; rpc: string; args: Record<string, unknown> };

/** D-148 § A.3.6 — closed list of bridge capacity gaps. The server
 *  invokes a bridge-bound ingredient + the bridge can't serve →
 *  engine returns a `capacity_gap` with one of these kinds + a
 *  remediation hint. */
export type BridgeCapacityGap =
  | { kind: 'bridge_online' }
  | { kind: 'logged_in'; site: string }
  | { kind: 'tab_unavailable'; url_pattern: string }
  | { kind: 'permission_missing'; permission: string };

/** D-169 P0 Slice 4 § N.9 / A.8 — aggregate capacity gap.
 *
 *  When the multi-bridge dispatcher exhausts every eligible bridge
 *  with `capacity_gap_*` results, it returns this aggregate. Per-bridge
 *  `gap_reason` carries the specific gap each bridge reported so the
 *  user-visible remediation surface (D-169 P2 side-panel display-only
 *  card, or recipe engine's capacity-gap projection) can render
 *  "Bridge A: tab not open; Bridge B: not logged in" instead of a
 *  generic "no bridge can serve this".
 *
 *  Sibling to `BridgeCapacityGap` (per-bridge single-gap). The
 *  dispatcher emits one or the other depending on whether the
 *  eligibility filter found 0 candidates (single `bridge_online`
 *  gap) or 1+ candidates that all returned per-bridge gaps
 *  (aggregate). */
export interface AggregateCapacityGap {
  kind: 'aggregate_capacity_gap';
  bridges: ReadonlyArray<{
    bridge_id: string;
    bridge_label: string;
    gap_reason: BridgeCapacityGap;
    /** D-335 slice H — what the Bridge said, worded for the AI to pass on
     *  ("Screenshots are off: turn on …", "Chrome's window with this page is
     *  minimized …"). Absent when it said nothing. */
    message?: string;
  }>;
}

export type BridgeCapacityRemediationAction =
  | 'show_bridge_install_prompt'
  | 'open_login_tab'
  | 'request_tab_grant'
  | 'request_permission_grant';

export interface BridgeCapacityRemediation {
  gap: BridgeCapacityGap;
  action: BridgeCapacityRemediationAction;
  user_facing_copy: string;
}

/** D-148 § A.3.4 — closed list of Chrome permissions the bridge
 *  manifest declares. Anything else is a CI lint failure (Appendix I.4).
 *  `<all_urls>` is explicitly excluded — host permissions follow the
 *  per-domain opt-in flow. */
export const BRIDGE_ALLOWED_CHROME_PERMISSIONS: ReadonlyArray<string> = [
  'storage',
  'alarms',
  'offscreen',
  'notifications',
  'tabs',
  'scripting',
  // Chrome supplies the selection only when the owner invokes the Notes action.
  'contextMenus',
  // D-169 P1 § A.3 — `sidePanel` permission enables
  // `chrome.sidePanel.open` from the SW so the action-icon click
  // routes to the side-panel viewer (the bridge's primary user
  // surface per N.5). No additional capability surface; the API
  // operates against the panel registered via the manifest's
  // `side_panel.default_path` field.
  'sidePanel',
] as const;

/** D-148 § A.3.4 — explicitly-prohibited Chrome permissions. CI gate
 *  fails any PR that adds one. */
export const BRIDGE_PROHIBITED_CHROME_PERMISSIONS: ReadonlyArray<string> = [
  'cookies',
  'webRequest',
  'webRequestBlocking',
  'history',
  'bookmarks',
  'tabCapture',
  'desktopCapture',
  'pageCapture',
  'proxy',
  'vpnProvider',
  'debugger',
  '<all_urls>',
] as const;

/** D-148 § A.3.6 — bridge capability profile carried in
 *  `context.bridge.capabilities`, pushed over the wire by D-169's
 *  `bridge.capability.push` and held per-bridge in the server's registry.
 *  ⚠ It was ALSO carried in `ReachabilityBridgeEntry`, which was deleted with
 *  the rest of the report family (2026-09-16) — reachability.ts no longer
 *  re-exports this type, and `index.ts` exports it from here. */
export interface BridgeCapabilityProfile {
  /** Supports scrolling left and right on a page or an observed panel. */
  horizontal_scroll?: boolean;
  /** Supports vertical percentages and movement in full viewport heights. */
  scroll_positioning?: boolean;
  /** Can wait for a document to generate a file after a click. */
  generated_download_wait?: boolean;
  /** Can deliver a double-click gesture in one document-bound command. */
  double_click?: boolean;
  /** Can deliver a triple-click gesture in one document-bound command. */
  triple_click?: boolean;
  point_click?: boolean;
  /** Can wheel at an offset within the observed target. */
  point_wheel?: boolean;
  modified_wheel?: boolean;
  modified_click?: boolean;
  middle_click?: boolean;
  right_click?: boolean;
  modified_drag?: boolean;
  /** Can deliver stored files to an observed drop area. */
  file_drop?: boolean;
  /** Delivers explicitly supplied text to a focused page target as a paste event. */
  text_paste?: boolean;
  /** Rechecks a recovered navigation link's source URL and destination at dispatch. */
  guarded_links?: boolean;
  /** Returns a sanitized region in the same injection that satisfies a shown-element wait. */
  wait_read?: boolean;
  /** Can wait for and capture the current region bound to a control ref. */
  controlled_region_read?: boolean;
  /** Preserves omitted element siblings for positional collection. */
  structural_reads?: boolean;
  /** D-402 slice G — checks, just before a click or typing named by the row it sits in (`within`), that
   *  the row still shows those texts; refuses a write by a selector that names several elements; and
   *  says which kind of secret a protected field takes (Bridge 0.0.13). */
  row_checks?: boolean;
  /** 2026-11-21 (D-402, task P) — checks the card a step's element sits in (`within_card`, the kind of card a
   *  `within` names: `div[data-testid="note-card"]`) as it checks a row, for an item that is no list item, table
   *  row, article or row by its role (Bridge 0.0.14). */
  card_rows?: boolean;
  /** Rechecks the required URL and record in the document that receives the click. */
  target_checks?: boolean;
  /** Checks live native fields and their submitter immediately before the press. */
  form_target_checks?: boolean;
  /** 2026-11-21 (D-402, benchmark task H, live) — watches a click or a sent form, and waits for a page to change, up to
   *  30 s ({@link BRIDGE_WATCH_MAX_MS}, {@link BRIDGE_WAIT_CHANGE_MAX_MS}), as long as one wait or check may take; an
   *  older Bridge stops both at {@link BRIDGE_SHORT_WAIT_MAX_MS} (Bridge 0.0.14). */
  long_waits?: boolean;
  /** Accepts DOM-ready snapshots and optional predicate-driven click completion.
   * Older servers keep full-load behavior by omitting these command arguments. */
  dom_readiness?: boolean;
  /** 2026-11-20 — a read (`inspect`, `reread`) asked to settle (`settle_ms`) first waits until the page's content has
   *  stopped changing, at most {@link BRIDGE_READ_SETTLE_MAX_MS}, and answers whether it had (`settled`). Older
   *  servers omit the argument, and an older Bridge is never sent it. */
  settled_reads?: boolean;
  /** Can wait for content to settle before capturing a table after a changed selection. */
  settled_table_reads?: boolean;
  /** 2026-12-21 — `read_table` skips `table_from` body rows before it reads, and answers `from` and, when it stopped
   *  before the last row, `next_from`. An older Bridge drops the argument and reads from the top, so it is never sent
   *  one (`bridgeRunsCommand`). */
  table_row_windows?: boolean;
  /** 2026-11-20 (the owner: "go ahead", a wait at the Bridge) — a read (`inspect`, `reread`) asked to wait for a change
   *  (`wait_change_ms`) first waits until the page has changed since the Bridge last read it (a document it has not
   *  watched counts as changed) and then holds still, at most {@link BRIDGE_WAIT_CHANGE_MAX_MS}. Holding still is the
   *  settle of {@link settled_reads}, and no endless animation, such as a spinner, started since that read. It answers
   *  `changed` and `settled`. A plain wait of seconds is sent as one; to an older Bridge the server strips the
   *  argument, the read answers at once, and the server waits as it did. */
  settled_waits?: boolean;
  /** Bridge-side semver matching the `apps/bridge/` package version. */
  software_version: string;
  /** Major Chrome version detected at the bridge's offscreen
   *  document — `chrome.runtime.getPlatformInfo()` + UA parsing. */
  chrome_version: string;
  /** Active Chrome permissions visible to the bridge (subset of
   *  `BRIDGE_ALLOWED_CHROME_PERMISSIONS`). */
  permissions_granted: string[];
  /** Active per-domain Chrome host permissions. Shape:
   *  `['*://app.hubspot.com/*', '*://linkedin.com/*']`. */
  granted_origins: string[];
  /** Whether the offscreen-document keepalive is active. P3 gate. */
  offscreen_supported: boolean;
  /** Whether the chrome.alarms keepalive is active. P3 gate. */
  alarms_supported: boolean;
  /** Optional user-agent string for diagnostic context. */
  user_agent?: string;
  /** Private preparation metadata. The server registry removes this inventory
   * from public presence/context/diagnostic profiles. No page content. */
  dom_documents?: { version: 1; documents: BridgeDocumentIdentity[] };
  /** The `BridgeAction`s this Bridge runs (D-335). Absent on a Bridge that
   *  predates `inspect`: it runs {@link ORIGINAL_BRIDGE_ACTIONS}. Strings, since
   *  a newer Bridge may list an action this server does not know. */
  supported_actions?: string[];
}

export interface BridgeReadinessCheck {
  selector: string;
  until: 'shown' | 'gone';
  text?: string;
}

/** D-148 § A.3.4 — closed list of fields the bridge persists in
 *  chrome.storage.local (plus an IndexedDB-backed AES-GCM key for
 *  the wrapped bearer record). The popup inspector renders these;
 *  CI gate (Appendix I.15) asserts no other stores exist.
 *
 *  D-169 P0 Slice 2B — `bridge_token` (raw bearer string) retired.
 *  The bridge now persists the same AES-GCM-wrapped `webclient_token`
 *  record the webclient does (carrying `token_id` + `ciphertext_b64`
 *  + `iv_b64` + `issued_at`), plus the two § A.4.1-aligned widenings
 *  (`pair_metadata` + `cert_pin_state`). The substrate matches
 *  `WEBCLIENT_LOCAL_STORAGE_FIELDS` for the auth + pair-state slice;
 *  the bridge-specific fields (`chrome_permissions_state`,
 *  `idempotency_cache`, `pending_outbox`) follow because the bridge
 *  carries DOM-executor state the webclient doesn't.
 *
 *  Auth pivot rationale: per § N.3 / N.8 / TR-1, two parallel auth
 *  paths (`bridge_token` + `webclient_token`) doubled the substrate
 *  surface; the bridge now follows the webclient's pair-blob flow
 *  end-to-end so a single rotation / re-pair primitive serves both
 *  paired clients. */
export const BRIDGE_LOCAL_STORAGE_FIELDS: ReadonlyArray<string> = [
  'server_url',
  'webclient_token',
  'server_public_key',
  'pair_metadata',
  'cert_pin_state',
  'chrome_permissions_state',
  'idempotency_cache',
  'pending_outbox',
  // D-335 slice G — the owner's list of sites Recued must never use: hosts,
  // kept when the Bridge is disconnected (`clear`), since dropping it would
  // let the Bridge act on a site the owner listed.
  'blocked_sites',
  // D-163 O-2's follow-up — the approvals this Bridge has shown as OS
  // notifications: ids only, the newest 200, so each shows once. An id leaves
  // once its approval closes; `clear` drops the list, unlike `blocked_sites`.
  'approval_notices_shown',
] as const;

/** Per-ingredient grant record persisted by the bridge. Three-way
 *  intersection per § A.3.4.1 binds a granted origin to a specific
 *  `(publisher_id, slug, version)` tuple — re-installing a different
 *  version of the same ingredient with a wider domain list does NOT
 *  inherit the prior grant; the user must re-confirm. P3 builds the
 *  IndexedDB persistence; P1 ships the contract + check function. */
export interface BridgeIngredientGrant {
  publisher_id: string;
  slug: string;
  version: string;
  granted_origins: string[];
  granted_at: number;
}

/** Type predicate — does this URL pattern fall within the granted
 *  origin set for a specific ingredient version? Three-way
 *  intersection enforcement (§ A.3.4.1):
 *    1. The grant must match the ingredient's
 *       `(publisher_id, slug, version)` tuple.
 *    2. The pattern must be present in the ingredient's signed
 *       `domain_allowlist` (signature verified upstream by the
 *       caller; this function trusts the ingredient ref's allowlist
 *       as already-verified).
 *    3. The pattern must be a subset of the user's granted origins
 *       for that ingredient.
 *
 *  All three must hold. Returns false if any axis fails.
 *
 *  Closed-form for use at every BridgeCommand dispatch + at every
 *  authority signature verification path. */
export const isCommandWithinIngredientGrant = (
  domain_pattern: string,
  ingredient: Pick<BridgeIngredientRef, 'publisher_id' | 'slug' | 'version' | 'domain_allowlist'>,
  grant: BridgeIngredientGrant,
): boolean => {
  // Axis 1: tuple match.
  if (grant.publisher_id !== ingredient.publisher_id) return false;
  if (grant.slug !== ingredient.slug) return false;
  if (grant.version !== ingredient.version) return false;
  // Axis 2: pattern in ingredient's signed allowlist. Membership
  // check uses the same subset semantics — pattern must be allowed
  // by at least one allowlist entry (allowlist entries are
  // wider-than-exact patterns).
  if (!isPatternWithinGrantedOrigins(domain_pattern, ingredient.domain_allowlist)) {
    return false;
  }
  // Axis 3: pattern within user's granted origins for this grant.
  return isPatternWithinGrantedOrigins(domain_pattern, grant.granted_origins);
};

/** Type predicate — does this URL pattern fall within the granted
 *  origin set? Used by the bridge at command dispatch as the second
 *  axis of three-way intersection (per § A.3.4.1). For full
 *  intersection check including ingredient-tuple binding, use
 *  `isCommandWithinIngredientGrant`. */
export const isPatternWithinGrantedOrigins = (
  domain_pattern: string,
  granted_origins: ReadonlyArray<string>,
): boolean => {
  if (granted_origins.length === 0) return false;
  // Pattern must match at least one granted origin entry.
  // Granted origins use Chrome match-pattern syntax (e.g.
  // '*://app.hubspot.com/*'). The pattern must be a subset:
  // exact equality OR pattern's host is a subdomain match for the
  // granted origin's host, AND pattern's path is a subset of the
  // granted origin's path. P1 ships the simple equality + literal-
  // host-match form; P3 widens to full Chrome match-pattern semantics.
  for (const origin of granted_origins) {
    if (domain_pattern === origin) return true;
    // Conservative subset check: same host + same path-prefix.
    const p = parseChromeMatchPattern(domain_pattern);
    const g = parseChromeMatchPattern(origin);
    if (!p || !g) continue;
    if (p.scheme !== g.scheme && g.scheme !== '*') continue;
    if (!hostMatches(p.host, g.host)) continue;
    if (!pathMatches(p.path, g.path)) continue;
    return true;
  }
  return false;
};

interface ChromeMatchPattern {
  scheme: string;
  host: string;
  path: string;
}

const parseChromeMatchPattern = (pattern: string): ChromeMatchPattern | null => {
  // Format: '<scheme>://<host>/<path>' where scheme ∈ {'*','http','https'}.
  const schemeMatch = pattern.match(/^([\w*]+):\/\/([^/]+)(\/.*)?$/);
  if (!schemeMatch) return null;
  const [, scheme, host, path] = schemeMatch;
  return { scheme, host, path: path ?? '/' };
};

/** True when `pattern` parses as a Chrome match pattern
 *  (`<scheme>://<host>[/<path>]`). The single grammar the bridge's
 *  grant intersection uses — surfaced so authoring boundaries (e.g. the
 *  `triggers.createElementWatch` dom-watch rpc) can fail closed on a
 *  malformed url BEFORE it becomes a `domain_allowlist` /
 *  `target_domain_pattern` that no `granted_origins` entry can ever
 *  match (a silently-dead watch). */
export const isValidChromeMatchPattern = (pattern: string): boolean =>
  parseChromeMatchPattern(pattern) !== null;

/** An open can name a recorded redirect destination by its exact origin. */
export const readBridgeLandingOrigin = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password
      || url.hostname.includes('*') || url.pathname !== '/' || url.search || url.hash) return undefined;
    return url.origin;
  } catch { return undefined; }
};

const hostMatches = (pattern_host: string, granted_host: string): boolean => {
  if (pattern_host === granted_host) return true;
  if (granted_host === '*') return true;
  if (granted_host.startsWith('*.')) {
    const rest = granted_host.slice(2);
    return pattern_host === rest || pattern_host.endsWith('.' + rest);
  }
  return false;
};

const pathMatches = (pattern_path: string, granted_path: string): boolean => {
  if (granted_path === '/' + '*' || granted_path === '/*') return true;
  if (granted_path === pattern_path) return true;
  // Granted '/foo/*' subsumes pattern '/foo/bar' or '/foo/*'.
  if (granted_path.endsWith('/*')) {
    const prefix = granted_path.slice(0, -2);
    return pattern_path === prefix || pattern_path.startsWith(prefix + '/');
  }
  return false;
};
