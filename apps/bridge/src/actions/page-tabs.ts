/** D-335 slice C — the open tabs on a site a step may read, and a new tab a
 *  step opens. The extension (`boot/service-worker-entry.ts`) and the
 *  real-Chrome fixture both bind these over chrome.tabs and chrome.scripting
 *  with `chromePageTabs`.
 *
 *  Both answer pages the way `inspect` does, by handle (`<tab id>:<document
 *  id>`), so the model can inspect or act on what it found or opened. The owner
 *  client is never listed or opened, as it is never read.
 *
 *  ⛔ OPENING A PAGE IS A WRITE: the address is asked for as the owner, signed
 *  in, and an address can carry data out. Once the tab exists the request has
 *  gone, so a failure after that is uncertain, never "not opened", and the
 *  model is told to look before opening it again. */

import { BRIDGE_CLICK_LOAD_MAX_MS, BRIDGE_TABS_MAX, isPatternWithinGrantedOrigins, type BridgeErrorCode } from '@recued/contracts';
import type { ActionExecutorOutcome } from '../queue/dispatcher.js';
import { frameNavigationDestination, type FrameNavigationWatch, type FrameNavigationWorld } from './frame-navigation.js';
import { pageChallenge } from './page-challenge.js';
import { executeInChromeDocument, formatPageHandle, listChromeFrames, parsePageHandle } from './page-inspect.js';
import { pageProblem, type PageMessageRules } from './page-problems.js';
import { checkPageElement, waitCheckOutcome, type PageWaitCheck } from './page-wait.js';
import type { DocumentScripting } from './reviewed-document.js';

interface TabState {
  id?: number;
  openerTabId?: number;
  url?: string;
  pendingUrl?: string;
  status?: string;
}

/** The chrome.tabs this needs. */
export interface PageTabsChrome {
  query(opts: { url?: string | string[] }): Promise<TabState[]>;
  onCreated?: {
    addListener(listener: (tab: TabState) => void): void;
    removeListener(listener: (tab: TabState) => void): void;
  };
  onRemoved?: {
    addListener(listener: (tabId: number) => void): void;
    removeListener?(listener: (tabId: number) => void): void;
  };
  create(opts: { url: string; active?: boolean }): Promise<{ id?: number }>;
  get(tabId: number): Promise<TabState>;
  remove(tabId: number): Promise<void>;
  /** D-335 slice X — an address loaded in a tab, and its reload. Back is the page's own
   *  `history.back()` (`pageGoBack`): Chrome's back skips an entry nobody clicked to, as its back
   *  button does, and a batch's back means the page before. */
  update?(tabId: number, opts: { url: string }): Promise<unknown>;
  reload?(tabId: number): Promise<void>;
}

type HistoryEntry = { url: string | null; key: string; index: number };
type PageNavigation = { canGoBack: boolean; currentEntry: HistoryEntry | null; entries(): HistoryEntry[] };
type BackAnswer = { going: true } | { nowhere: true };

/** Inject into the observed document. The History API traverses the tab's joint history. */
export const pageGoBack = (url: string, entry: string | null = null): BackAnswer | null => {
  const nav = (globalThis as typeof globalThis & { navigation?: PageNavigation }).navigation;
  if (location.href !== url || entry !== null && nav?.currentEntry?.key !== entry
    || document.documentElement?.hasAttribute('data-recued-owner-surface')) return null;
  if (nav?.canGoBack === false) return { nowhere: true };
  history.back();
  return { going: true };
};

const isBackAnswer = (value: unknown): value is BackAnswer => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const answer = value as Record<string, unknown>;
  const keys = Object.keys(answer);
  return keys.length === 1 && (keys[0] === 'going' && answer.going === true
    || keys[0] === 'nowhere' && answer.nowhere === true);
};

type FrameHistoryEntry = { url: string; key: string; previous?: { url: string; key: string } };

/** Identify the active entry and its visible predecessor in a same-origin frame. */
const frameHistoryEntry = (origin: string): FrameHistoryEntry | null => {
  if (window.origin !== origin || document.documentElement?.hasAttribute('data-recued-owner-surface')) return null;
  const nav = (globalThis as typeof globalThis & { navigation?: PageNavigation }).navigation;
  const entry = nav?.currentEntry;
  if (!entry) return null;
  const previous = nav?.canGoBack ? nav.entries()[entry.index - 1] : undefined;
  return { url: location.href, key: entry.key,
    ...(previous?.url ? { previous: { url: previous.url, key: previous.key } } : {}) };
};

/** D-335 slice X — how a step moves a tab: to an address, back, or a reload. */
export type PageMove = { to: 'address'; url: string } | { to: 'back' } | { to: 'reload' };

/** D-335 slice X — how long a moved tab is watched for its page to start loading: a move that
 *  starts nothing (a back with nowhere to go, an address that only changes the fragment) is
 *  answered as the tab then is. */
const MOVE_START_MS = 1_500;

export interface OpenPage {
  page: string;
  url: string;
  title: string;
  loading?: boolean;
}

type CommittedTab = Pick<OpenPage, 'page' | 'url'>;

/** Private evidence for a form submission in another browser context. */
export interface FormRedirectWatch {
  popup: { sourceUrl: string; token?: string; requestDeadline(): number | undefined };
  source?: {
    url: string;
    committed(): CommittedTab | undefined;
    pending?(url: string, observedAt: number): void;
  };
  matches(tabId: number, requestedUrl: string, reused?: true): boolean;
  confirm(page: string): void;
  /** A receipt for a popup that was already open or has since closed. */
  confirmPopup(tabId: number): void;
}

export type PopupDestinationWatch = FormRedirectWatch | {
  kind: 'link'; popup: { sourceUrl: string; token: string }; deadline: number; form?: FormRedirectWatch;
};

// Only the action's source and newly opened popups with a known opener are sampled.
const FORM_NAVIGATION_SAMPLE_MS = 15;
const FORM_NAVIGATION_SAMPLE_LIMIT = 20;

/** Injected into the readable destination. Bind the browser's observation to
 * this document's navigation even if the tab was used again. */
export const committedFormNavigation = (url: string, began: number, seen: number, needsRedirectCount: boolean): boolean => {
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  return location.href === url && !document.documentElement?.hasAttribute('data-recued-owner-surface')
    && navigation?.type === 'navigate' && (!needsRedirectCount || navigation.redirectCount > 0)
    && performance.timeOrigin >= Math.floor(began) && performance.timeOrigin <= Math.ceil(seen);
};

export interface PageReadiness { domReady?: boolean; previousPage?: string; landingOrigin?: string }

export interface ActionPageBefore {
  url: string;
  page?: string;
  frame_id?: number;
  inline_owner?: { document_id: string; url: string };
  ancestors?: ReadonlyArray<{ frame_id: number; document_id: string; url: string }>;
  navigation?: FrameNavigationWatch;
  /** Observe the browser's document identity separately from returning a readable page. */
  noteFormCommit?(url: string, frameId: number, documentId: string): void;
}

/** A page's address and title, unless it is the owner client. Injected, so
 *  self-contained. */
export const pageIdentity = (domReady = false, metadata = false): { url: string; title: string; loading?: boolean } | { blocked: true } | { not_ready: true } => {
  const root = document.documentElement;
  if ((metadata || domReady) && !root) return { not_ready: true };
  if (root?.hasAttribute('data-recued-owner-surface')) return { blocked: true };
  // HTML pages need their body. Standalone documents such as SVG are read from their root.
  const html = root?.namespaceURI === 'http://www.w3.org/1999/xhtml' && root.localName === 'html';
  if (domReady && (document.readyState === 'loading' || html && !document.body)) return { not_ready: true };
  // interactive precedes deferred/module script completion. The navigation
  // timing entry establishes DOMContentLoaded without waiting for images or
  // background network traffic. Existing callers own polling and deadlines.
  if (domReady && document.readyState !== 'complete') {
    let parsed = false;
    try { parsed = performance.getEntriesByType('navigation').some(entry =>
      (entry as PerformanceNavigationTiming).domContentLoadedEventEnd > 0); } catch { /* Unavailable timing is not readiness evidence. */ }
    if (!parsed) return { not_ready: true };
  }
  return { url: location.href, title: document.title.length > 200 ? `${document.title.slice(0, 200)}…` : document.title,
    ...((domReady || metadata) && document.readyState !== 'complete' ? { loading: true } : {}) };
};

/** What `pageIdentity` answered for one tab, or (slice R) one frame of it: its page, or why it has
 *  none. */
const identify = async (
  scripting: DocumentScripting,
  tab_id: number,
  frame_id?: number,
  domReady = false,
  metadata = false,
): Promise<OpenPage | 'owner' | 'unreadable'> => {
  let first: { documentId?: string; result: unknown } | undefined;
  try {
    [first] = await scripting.executeScript({ target: { tabId: tab_id, ...(frame_id !== undefined ? { frameIds: [frame_id] } : {}) },
      func: pageIdentity, args: metadata ? [false, true] : domReady ? [true] : [],
      ...(domReady || metadata ? { injectImmediately: true } : {}) });
  } catch {
    return 'unreadable';
  }
  const result = first?.result as { blocked?: unknown; url?: unknown; title?: unknown; loading?: unknown } | undefined;
  if (result?.blocked === true) return 'owner';
  if (typeof first?.documentId !== 'string' || typeof result?.url !== 'string' || typeof result.title !== 'string') {
    return 'unreadable';
  }
  return { page: formatPageHandle({ tab_id, document_id: first.documentId }), url: result.url, title: result.title,
    ...(result.loading === true ? { loading: true } : {}) };
};

const error = (code: BridgeErrorCode, message: string): ActionExecutorOutcome => ({ status: 'error', error: { code, message } });

const cancelled = (): ActionExecutorOutcome => ({ status: 'cancelled',
  error: { code: 'unknown', message: 'bridge: cooperative cancel observed mid-execution' } });

/** D-335 slice R — a frame's address, and whether its page has loaded. Injected, so self-contained. */
export const documentState = (): { url: string; loaded: boolean } =>
  ({ url: location.href, loaded: document.readyState === 'complete' });

/** D-335 slice K — what a step's watch looks for besides the page moving: an unsolved CAPTCHA, the
 *  step's own failure (`fail_when` on the page), and an error message the step led to. */
export interface StepChecks {
  domReady?: boolean;
  ready?: PageWaitCheck;
  challenge?: boolean;
  problems?: PageMessageRules;
  fail?: PageWaitCheck;
}

/** What a page shows that ends a step's watch. */
export interface StepTrouble {
  challenge?: string;
  failed?: true;
  problem?: string;
}

/** D-335 slice K — what the document a handle names shows of `checks`: each one asked, empty when
 *  none shows or the page cannot be asked (no answer is no reason to stop). */
export const troubleOn = async (scripting: DocumentScripting, handle: string, checks: StepChecks): Promise<StepTrouble> => {
  const document = parsePageHandle(handle);
  if (document === null) return {};
  const run = executeInChromeDocument(scripting);
  const ask = async (func: (...args: any[]) => unknown, args: readonly unknown[]): Promise<unknown> => {
    try {
      const ran = await run(document, func, args, ...(checks.domReady || checks.ready ? [{ immediate: true }] : []));
      return ran !== null && ran.document_id === document.document_id ? ran.result : undefined;
    } catch {
      return undefined;
    }
  };
  const found: StepTrouble = {};
  if (checks.challenge === true) {
    const challenge = await ask(pageChallenge, []);
    if (typeof challenge === 'string') found.challenge = challenge;
  }
  const failing = async (): Promise<boolean> => {
    const read = waitCheckOutcome(await ask(checkPageElement, [checks.fail]));
    return !('error' in read) && read.met;
  };
  if (checks.fail !== undefined && await failing()) found.failed = true;
  if (checks.problems !== undefined) {
    const problem = await ask(pageProblem, [checks.problems]);
    if (typeof problem === 'string') found.problem = problem;
  }
  // ⛔ The two are asked one after the other, so what the page shows between them is seen by the second
  // alone: a sign-in's "Wrong password. Try again." is both the step's own `fail_when` and the page's
  // message, and appearing between the asks it was reported as the message only, the step's own check
  // lost (a real-Chrome test, red in sweeps now and then). A message found without the step's failure
  // has the failure asked once more, so the step's own check wins as it does when both show at once
  // (the wait's loop in the executor does the same).
  if (found.problem !== undefined && checks.fail !== undefined && found.failed !== true && await failing()) found.failed = true;
  return found;
};

/** D-335 slice J — how often a click's watch asks its page for a CAPTCHA (slice K: for any of its
 *  checks). */
const CHECK_POLL_MS = 500;

/** An opened page that went on to a site the owner listed (slice G). */
const LANDED_ON_LISTED_SITE =
  'The page went on to a site the owner listed as one Recued must never use, so its tab was closed.';

interface PageTabsScripting extends DocumentScripting {
  getRegisteredContentScripts?(): Promise<Array<{ id: string }>>;
  registerContentScripts?(scripts: Array<{
    id: string; matches: string[]; js: string[]; runAt: 'document_start'; persistAcrossSessions: false;
  }>): Promise<void>;
  unregisterContentScripts?(filter: { ids: string[] }): Promise<void>;
}

const temporaryScriptPrefixes = {
  'page-focus.js': 'recued-initial-focus-',
  'page-form-receipt.js': 'recued-popup-receipt-',
} as const;
const scriptRegistryReady = new WeakMap<PageTabsScripting, Promise<void>>();

const registerTemporaryPageScript = async (scripting: PageTabsScripting, match: string,
  script: keyof typeof temporaryScriptPrefixes): Promise<(() => Promise<void>) | undefined> => {
  if (!scripting.registerContentScripts || !scripting.unregisterContentScripts) return undefined;
  const remove = async (ids: string[]) => {
    try { if (ids.length) await scripting.unregisterContentScripts!({ ids }); }
    catch { /* Observation cleanup cannot change an already requested navigation. */ }
  };
  // A worker that stopped during a navigation can leave a session-only registration.
  let ready = scriptRegistryReady.get(scripting);
  if (!ready) {
    ready = (async () => {
      try {
        const existing = await scripting.getRegisteredContentScripts?.();
        const prefixes = Object.values(temporaryScriptPrefixes);
        await remove((existing ?? []).map(script => script.id).filter(id => prefixes.some(prefix => id.startsWith(prefix))));
      } catch { /* A failed inventory cannot prevent a page from opening. */ }
    })();
    scriptRegistryReady.set(scripting, ready);
  }
  await ready;
  const id = temporaryScriptPrefixes[script] + crypto.randomUUID();
  try {
    await scripting.registerContentScripts([{
      id, matches: [match], js: [script], runAt: 'document_start', persistAcrossSessions: false,
    }]);
    return () => remove([id]);
  } catch {
    // Sites without Chrome's host grant still follow the ordinary navigation result.
    return undefined;
  }
};

const withInitialFocus = async <T>(scripting: PageTabsScripting, url: string | undefined,
  open: () => Promise<T>): Promise<T> => {
  const match = url?.split('#')[0];
  if (!match || match.includes('*')) return open();
  const release = await registerTemporaryPageScript(scripting, match, 'page-focus.js');
  try { return await open(); }
  finally { await release?.(); }
};

type PopupMessageListener = (message: unknown, sender: unknown) => undefined;
export interface PopupMessageEvent {
  addListener(listener: PopupMessageListener): void;
  removeListener?(listener: PopupMessageListener): void;
}

type PopupDocument = { documentId: string; url: string; startedAt: number; requestStartedAt: number; redirected: boolean };
type PopupNavigation = { url: string; observedAt: number; sameDocument?: true };
type ReusedPopup = {
  page: { tab_id: number; document_id: string };
  blank?: { url: string; origin: string };
  sequence: number;
  navigation?: PopupNavigation;
};
type PopupNavigationWorld = typeof globalThis & { recuedReusedPopupNavigation?: Map<string, AbortController> };
const isBlankPopupUrl = (url: string): boolean => /^about:blank(?:[?#].*)?$/.test(url);

/** Observe the original document of a tab already open before the action. Injected. */
const watchReusedPopupNavigation = (url: string, token: string, blankOrigin: string | null, link: boolean): boolean => {
  const world = globalThis as PopupNavigationWorld & {
    chrome?: { runtime?: { sendMessage(message: unknown): Promise<unknown> } };
    navigation?: EventTarget & { currentEntry?: unknown; transition?: { to?: unknown } | null };
  };
  const navigation = world.navigation;
  const runtime = world.chrome?.runtime;
  if (!navigation || !runtime || location.href !== url) return false;
  // A site can navigate a loaded popup back to a blank document with an inherited origin.
  // The initial empty document has no Navigation API entry or event to bind to the form.
  if (blankOrigin !== null && (world.origin !== blankOrigin || !navigation.currentEntry)) return false;
  if (!document.documentElement
    || document.documentElement.hasAttribute('data-recued-owner-surface')) return false;
  // Multiple sources can navigate tabs on the same site at the same time.
  const watchers = world.recuedReusedPopupNavigation ?? new Map<string, AbortController>();
  watchers.get(token)?.abort();
  const stop = new AbortController();
  watchers.set(token, stop);
  world.recuedReusedPopupNavigation = watchers;
  const timer = window.setTimeout(() => stop.abort(), 30_000);
  stop.signal.addEventListener('abort', () => {
    window.clearTimeout(timer);
    if (watchers.get(token) === stop) watchers.delete(token);
    if (!watchers.size && world.recuedReusedPopupNavigation === watchers) delete world.recuedReusedPopupNavigation;
  }, { once: true });
  let generation = 0;
  let sequence = 0;
  let reported = false;
  const publish = (result: PopupNavigation | null) => {
    reported = result !== null;
    void runtime.sendMessage({ kind: 'recued-popup-navigation', token, sequence: ++sequence, navigation: result }).catch(() => {});
  };
  navigation.addEventListener('navigate', received => {
    if (!received.isTrusted) return;
    const owned = ++generation;
    if (reported) publish(null);
    const event = received as Event & {
      sourceElement?: Element;
      destination?: { url: string; sameDocument: boolean };
      downloadRequest?: string | null;
      signal: AbortSignal;
    };
    const element = event.sourceElement;
    const state = (element?.ownerDocument.defaultView as (Window & FrameNavigationWorld) | undefined)
      ?.recuedFrameNavigation?.state;
    const destination = event.destination;
    if (!element || state?.token !== token || state.stop.signal.aborted
      || !destination || event.downloadRequest != null || !event.signal) return;
    if (link) {
      if (!state.armed || state.named?.link?.deref() !== element) return;
    } else {
      const form = state.named?.form?.deref();
      if (!form || element !== form && (element as HTMLInputElement).form !== form || destination.sameDocument) return;
    }
    event.signal.addEventListener('abort', () => {
      if (owned === generation && reported && !stop.signal.aborted) publish(null);
    }, { once: true, signal: stop.signal });
    window.setTimeout(() => {
      // A late preventDefault can set the flag after Chrome has proceeded.
      if (owned !== generation || stop.signal.aborted || event.eventPhase !== Event.NONE
        || event.signal.aborted || navigation.transition?.to === destination) return;
      publish({ url: destination.url, observedAt: performance.timeOrigin + performance.now(),
        ...(destination.sameDocument ? { sameDocument: true } : {}) });
    }, 0);
  }, { capture: true, signal: stop.signal });
  return true;
};

const releaseReusedPopupNavigation = (token: string): void => {
  (globalThis as PopupNavigationWorld).recuedReusedPopupNavigation?.get(token)?.abort();
};

/** Scope the transient observer to the initiating site's origin and the step's allowed path. */
const popupScriptPattern = (triggerUrl: string, pattern: string, blocked: (url: string) => boolean): string | undefined => {
  if (!/^https?:\/\//.test(triggerUrl) || blocked(triggerUrl) || !isPatternWithinGrantedOrigins(triggerUrl, [pattern])) {
    return undefined;
  }
  const match = pattern.replace(/^[^:]+:\/\/[^/]+/, new URL(triggerUrl).origin);
  return isPatternWithinGrantedOrigins(match, [pattern]) ? match : undefined;
};

/** Bind `listPages` and `openPage` over chrome. */
export const chromePageTabs = (tabs: PageTabsChrome, scripting: PageTabsScripting, sleep = (ms: number) =>
  new Promise<void>(resolve => setTimeout(resolve, ms)), popupMessages?: PopupMessageEvent) => ({

  /** Observe tabs opened by the action and existing Chrome targets that may receive a navigation.
   * The observation uses the same pattern, block list and document check as tab listing. */
  async withOpenedTabs(source: number, pattern: string, blocked: (url: string) => boolean,
    perform: (beginObserving?: () => void) => Promise<ActionExecutorOutcome>, cancel: { readonly signalled: boolean },
    watch?: PopupDestinationWatch): Promise<ActionExecutorOutcome> {
    const watchesLink = watch !== undefined && 'kind' in watch;
    const link = watchesLink ? watch : undefined;
    const form = watchesLink ? watch.form : watch;
    const popup = watch?.popup;
    const events = tabs.onCreated;
    // The fallback may list tabs whose opener Chrome did not establish.
    const opened = new Map<number, boolean>();
    const closed = new Set<number>();
    const reused = new Map<number, ReusedPopup>();
    const removals = watch && tabs.onRemoved?.removeListener ? tabs.onRemoved : undefined;
    const otherOpeners = new Set<number>();
    const pending = new Map<number, { url: string; seen: number }>();
    const popupDocuments = new Map<number, PopupDocument | null>();
    const popupReferrer = form?.popup.sourceUrl.split('#', 1)[0];
    let releasePopupScript: (() => Promise<void>) | undefined;
    let active = true;
    let began: number | undefined;
    let samplingSource = false;
    const sample = async (id: number, previous: string | undefined, initial?: TabState) => {
      for (let n = 0; n < FORM_NAVIGATION_SAMPLE_LIMIT && active && !cancel.signalled; n++) {
        const tab = n === 0 && initial?.pendingUrl ? initial : await tabs.get(id).catch(() => undefined);
        if (!active || !tab || (previous === undefined ? tab.url && tab.url !== 'about:blank' : tab.url !== previous)) return;
        if (tab.pendingUrl && tab.pendingUrl !== 'about:blank') {
          const url = tab.pendingUrl;
          if (isPatternWithinGrantedOrigins(url, [pattern]) && !blocked(url)) {
            pending.set(id, { url, seen: performance.timeOrigin + performance.now() });
          }
          return;
        }
        await sleep(FORM_NAVIGATION_SAMPLE_MS);
      }
    };
    const matchesPopupDocument = (id: number): boolean => {
      const popup = popupDocuments.get(id);
      const deadline = form?.popup.requestDeadline();
      if (!form || !popup || cancel.signalled || deadline === undefined || popup.requestStartedAt > Math.ceil(deadline)) return false;
      const existing = reused.get(id);
      if (existing) {
        if (link) return false;
        const navigation = existing.navigation;
        if (!navigation || !form.matches(id, navigation.url, true)) return false;
        return popup.startedAt <= Math.ceil(navigation.observedAt) && (popup.url === navigation.url || popup.redirected);
      }
      const request = pending.get(id);
      return request ? form.matches(id, request.url) && popup.startedAt <= Math.ceil(request.seen)
        && (popup.url === request.url || popup.redirected)
        : !popup.redirected && form.matches(id, popup.url);
    };
    const confirmRedirect = async (id: number, page: CommittedTab) => {
      const document = parsePageHandle(page.page);
      if (!form || began === undefined || cancel.signalled || document?.tab_id !== id
        || blocked(page.url) || !isPatternWithinGrantedOrigins(page.url, [pattern])) return;
      if (matchesPopupDocument(id)) {
        form.confirm(page.page);
        return;
      }
      const request = pending.get(id);
      if (!request || !form.matches(id, request.url)) return;
      if (id === source) form.source?.pending?.(request.url, request.seen);
      const seen = await executeInChromeDocument(scripting)(document, committedFormNavigation, [page.url, began, request.seen, true],
        { immediate: true }).catch(() => null);
      if (seen?.document_id === document.document_id && seen.result === true && !cancel.signalled) form.confirm(page.page);
    };
    const collect = (tab: TabState) => {
      if (tab.id === undefined || !Number.isSafeInteger(tab.id)) return;
      if (tab.openerTabId === source && opened.size < 4 && !opened.has(tab.id)) {
        opened.set(tab.id, true);
        if (form && began !== undefined) void sample(tab.id, undefined, tab).catch(() => undefined);
      }
      if (tab.openerTabId !== undefined && tab.openerTabId !== source) otherOpeners.add(tab.id);
    };
    const observePopup: PopupMessageListener = (message, sender) => {
      const proof = message as Partial<PopupDocument> & { kind?: unknown; referrer?: unknown } | null;
      const from = sender as { tab?: TabState; url?: string; origin?: string; frameId?: number; documentId?: string } | null;
      const id = from?.tab?.id;
      if (!active || cancel.signalled || began === undefined || id === undefined
        || from?.frameId !== 0 || typeof from.documentId !== 'string' || !from.documentId) return undefined;
      const existing = reused.get(id);
      if (proof?.kind === 'recued-popup-navigation') {
        const update = message as { token?: string; sequence?: number; navigation?: PopupNavigation | null };
        if (!existing || from.documentId !== existing.page.document_id || update.token !== popup?.token
          || typeof update.sequence !== 'number' || !Number.isSafeInteger(update.sequence) || update.sequence <= existing.sequence
          || typeof from.url !== 'string' || blocked(from.url)) return undefined;
        const sameScope = existing.blank
          ? from.url === existing.blank.url && from.origin === existing.blank.origin
          : isPatternWithinGrantedOrigins(from.url, [pattern]);
        if (!sameScope) return undefined;
        existing.sequence = update.sequence;
        const navigation = update.navigation;
        existing.navigation = navigation && typeof navigation.url === 'string'
          && typeof navigation.observedAt === 'number' && Number.isFinite(navigation.observedAt)
          && navigation.observedAt >= Math.floor(began)
          && isPatternWithinGrantedOrigins(navigation.url, [pattern]) && !blocked(navigation.url) ? navigation : undefined;
        return undefined;
      }
      if (proof?.kind !== 'recued-popup-document' || (opened.get(id) !== true && !existing) || popupDocuments.has(id)
        || existing?.page.document_id === from.documentId || typeof proof.url !== 'string' || proof.url !== from.url
        || !isPatternWithinGrantedOrigins(proof.url, [pattern]) || blocked(proof.url)) return undefined;
      // A different visit to the same route cannot stand in for the source document.
      popupDocuments.set(id, (existing || proof.referrer === popupReferrer) && typeof proof.startedAt === 'number'
        && Number.isFinite(proof.startedAt) && proof.startedAt >= Math.floor(began)
        && typeof proof.requestStartedAt === 'number' && Number.isFinite(proof.requestStartedAt)
        && proof.requestStartedAt >= proof.startedAt && typeof proof.redirected === 'boolean'
        ? { documentId: from.documentId, url: proof.url, startedAt: proof.startedAt,
          requestStartedAt: proof.requestStartedAt, redirected: proof.redirected } : null);
      return undefined;
    };
    const collectRemoval = (id: number) => {
      if (opened.has(id) || reused.has(id)) closed.add(id);
    };
    if (!events && !form?.source) return perform();
    try { events?.addListener(collect); } catch { return perform(); }
    try {
      try { removals?.addListener(collectRemoval); } catch { /* Open tabs can still supply receipts. */ }
      const popupPattern = events && popup && popupMessages?.removeListener ? popupScriptPattern(popup.sourceUrl, pattern, blocked) : undefined;
      if (popupPattern) {
        try {
          popupMessages?.addListener(observePopup);
          releasePopupScript = await registerTemporaryPageScript(scripting, popupPattern, 'page-form-receipt.js');
        } catch { /* Tabs opened during the action can still be listed. */ }
      }
      const before = await tabs.query({}).catch(() => undefined);
      const token = popup?.token;
      const sourceOrigin = popupPattern && popup ? new URL(popup.sourceUrl).origin : undefined;
      // A named tab may outlive its opener. Its old document must witness the actual source and action token.
      const watchable = popupPattern && token && releasePopupScript ? (before ?? []).filter(
        (tab): tab is TabState & { id: number; url: string } =>
          tab.id !== undefined && tab.id !== source && !tab.pendingUrl && typeof tab.url === 'string'
          && !blocked(tab.url) && (isBlankPopupUrl(tab.url) || isPatternWithinGrantedOrigins(tab.url, [popupPattern]))) : [];
      await Promise.all(watchable.map(async tab => {
        if (cancel.signalled) return;
        const blank = isBlankPopupUrl(tab.url) && sourceOrigin ? { url: tab.url, origin: sourceOrigin } : undefined;
        const old = await executeInChromeDocument(scripting)({ tab_id: tab.id }, watchReusedPopupNavigation,
          [tab.url, token, blank?.origin ?? null, watchesLink], { immediate: true }).catch(() => null);
        if (old?.result === true) reused.set(tab.id, { page: { tab_id: tab.id, document_id: old.document_id }, sequence: 0, blank });
      }));
      const beginObserving = watch ? () => {
        began ??= performance.timeOrigin + performance.now();
        const initial = before?.find(tab => tab.id === source);
        if (form?.source && initial?.url === form.source.url && !initial.pendingUrl && !samplingSource && !pending.has(source)) {
          samplingSource = true;
          void sample(source, initial.url).catch(() => undefined).finally(() => { samplingSource = false; });
        }
      } : undefined;
      const outcome = await perform(beginObserving);
      if (outcome.status !== 'ok' || cancel.signalled) return outcome;
      const sourceCommit = form?.source?.committed();
      if (sourceCommit) await confirmRedirect(source, sourceCommit);
      if (!events) return outcome;
      // Chrome can omit opener identity or deliver it after the click settles.
      // The fallback reports new readable tabs as observations, without
      // redirecting any action or inferring a relationship between documents.
      if (!opened.size && before) {
        const prior = new Set(before.map(tab => tab.id));
        const after = await tabs.query({}).catch(() => []);
        for (const tab of after) {
          if (opened.size >= 4) break;
          if (tab.id !== undefined && Number.isSafeInteger(tab.id) && !prior.has(tab.id) && !otherOpeners.has(tab.id)
            && (tab.openerTabId === undefined || tab.openerTabId === source)) opened.set(tab.id, false);
        }
      }
      const readablePopup = async (id: number): Promise<OpenPage | undefined> => {
        for (let attempt = 0; attempt < 3 && !closed.has(id) && !cancel.signalled; attempt++) {
          const tab = await tabs.get(id).catch(() => undefined);
          if (!tab) break;
          if (tab.url && blocked(tab.url)) break;
          if (tab.url && isPatternWithinGrantedOrigins(tab.url, [pattern])) {
            const page = await identify(scripting, id, undefined, false, true).catch(() => undefined);
            if (page && typeof page === 'object' && isPatternWithinGrantedOrigins(page.url, [pattern]) && !blocked(page.url)) {
              return page;
            }
          }
          if (attempt < 2) await sleep(100);
        }
        return undefined;
      };
      const visible = new Map<number, OpenPage>();
      for (const id of opened.keys()) {
        if (cancel.signalled) return outcome;
        const page = await readablePopup(id);
        if (page) {
          visible.set(id, page);
          await confirmRedirect(id, page);
        }
      }
      for (const id of reused.keys()) {
        if (closed.has(id) || !matchesPopupDocument(id)) continue;
        const page = await readablePopup(id);
        if (page && matchesPopupDocument(id)) form?.confirmPopup(id);
      }
      // A popup can close before it is read, or while another tab settles.
      // Keep its form receipt separately from the handles the caller can use.
      for (const id of closed) {
        visible.delete(id);
        if (matchesPopupDocument(id)) form?.confirmPopup(id);
      }
      const findLinkDestination = async (id: number, previous: ReusedPopup, deadline: number) => {
        const navigation = previous.navigation;
        if (!navigation) return;
        let receiptGrace = Date.now() + 200;
        while (previous.navigation === navigation && !closed.has(id) && !cancel.signalled) {
          const committed = popupDocuments.get(id);
          if (navigation.sameDocument || committed) {
            const documentId = navigation.sameDocument ? previous.page.document_id : committed?.documentId;
            const address = navigation.sameDocument ? navigation.url : committed?.url;
            if (committed && !navigation.sameDocument && (committed.startedAt > Math.ceil(navigation.observedAt)
              || committed.url !== navigation.url && !committed.redirected)) return;
            const page = await readablePopup(id);
            if (page && page.url === address && parsePageHandle(page.page)?.document_id === documentId
              && previous.navigation === navigation && !closed.has(id)) return { id, page, previous, navigation };
            return;
          }
          const tab = await tabs.get(id).catch(() => undefined);
          const pendingAddress = tab?.pendingUrl;
          // Allow the commit message to catch up. A longer wait requires a live, in-scope navigation.
          if (!tab || committed === null) return;
          if (pendingAddress) {
            if (blocked(pendingAddress) || !isPatternWithinGrantedOrigins(pendingAddress, [pattern])) return;
            receiptGrace = Date.now() + 200;
          } else if (Date.now() >= receiptGrace) return;
          const left = deadline - Date.now();
          if (left <= 0) return;
          await sleep(Math.min(100, left));
        }
      };
      let destinationTab: OpenPage | undefined;
      if (link) {
        const deadline = Math.min(link.deadline, Date.now() + BRIDGE_CLICK_LOAD_MAX_MS);
        const destinations = (await Promise.all([...reused].map(([id, previous]) => findLinkDestination(id, previous, deadline))))
          .filter(receipt => receipt && !closed.has(receipt.id) && receipt.previous.navigation === receipt.navigation);
        if (destinations.length === 1) destinationTab = destinations[0]?.page;
      }
      return (visible.size || destinationTab) && !cancel.signalled ? {
        ...outcome, outputs: { ...outcome.outputs, ...(visible.size ? { opened_tabs: [...visible.values()] } : {}),
          ...(destinationTab ? { destination_tab: destinationTab } : {}) },
      } : outcome;
    } finally {
      active = false;
      try { events?.removeListener(collect); } catch { /* The browser may have disconnected the listener. */ }
      try { removals?.removeListener?.(collectRemoval); } catch { /* The browser may have disconnected the listener. */ }
      try { popupMessages?.removeListener?.(observePopup); } catch { /* The browser may have disconnected the listener. */ }
      await Promise.all([...reused.values()].filter(({ page }) => !closed.has(page.tab_id)).map(({ page }) =>
        executeInChromeDocument(scripting)(page, releaseReusedPopupNavigation, [popup?.token], { immediate: true }).catch(() => null)));
      await releasePopupScript?.();
    }
  },

  /** The open tabs on `pattern`, at most `BRIDGE_TABS_MAX`, read from the
   *  pages themselves, each still on `pattern` when read. A tab that cannot be
   *  read (closed, restricted) or is the owner client is left out, and so is
   *  one on a site the owner listed (`blocked`, slice G): that one is never
   *  read at all. Failure to enumerate tabs rejects, rather than claiming an empty list. */
  async listPages(pattern: string, blocked: (url: string) => boolean = () => false):
    Promise<{ tabs: OpenPage[]; truncated: boolean }> {
    const open = await tabs.query({ url: pattern });
    const pages: OpenPage[] = [];
    for (const tab of open) {
      if (!Number.isSafeInteger(tab.id)) continue;
      if (typeof tab.url === 'string' && blocked(tab.url)) continue;
      if (pages.length === BRIDGE_TABS_MAX) return { tabs: pages, truncated: true };
      // Listing only needs the committed document's identity, even before it
      // has a body. Do not wait for document_idle (slow subresources can hold
      // that for seconds), or claim this is an actionable DOM-ready read.
      const page = await identify(scripting, tab.id!, undefined, false, true);
      if (typeof page === 'object' && isPatternWithinGrantedOrigins(page.url, [pattern]) && !blocked(page.url)) pages.push(page);
    }
    return { tabs: pages, truncated: false };
  },

  /** Opens `url` in a new background tab, so it never takes the owner's focus
   *  or replaces a tab they have open, waits up to `waitMs` for it to load,
   *  and answers its page. Only an `http:` or `https:` address on `pattern`;
   *  a page that ends up anywhere else (a redirect), or on a site the owner
   *  listed (`blocked`, slice G), has its tab closed. Unconfirmed cleanup is uncertain. */
  async openPage(url: string, pattern: string, waitMs: number, blocked: (url: string) => boolean = () => false,
    readiness: PageReadiness = {}):
    Promise<ActionExecutorOutcome> {
    let address: URL;
    try {
      address = new URL(url);
    } catch {
      return error('tab_navigation_blocked', 'The address is not a web address.');
    }
    if ((address.protocol !== 'http:' && address.protocol !== 'https:') || address.username || address.password) {
      return error('tab_navigation_blocked', 'Only an http or https address, without a user name or password, can be opened.');
    }
    if (!isPatternWithinGrantedOrigins(address.href, [pattern])) {
      return error('tab_navigation_blocked', 'The address is not on a site this step may open.');
    }
    const landingPattern = readiness.landingOrigin === undefined ? pattern : readiness.landingOrigin + '/*';
    const matchesLanding = (url: string) => isPatternWithinGrantedOrigins(url, [landingPattern]);
    const outsideScope = readiness.landingOrigin === undefined
      ? 'The page went on to a site this step may not open, so its tab was closed.'
      : 'The page landed outside the recorded origin, so its tab was closed.';
    return withInitialFocus(scripting, blocked(address.href) ? undefined : address.href, async () => {
      let tab_id: number | undefined;
      try {
        tab_id = (await tabs.create({ url: address.href, active: false })).id;
      } catch {
        return error('delivery_uncertain', 'The browser could not confirm whether the tab opened. List the tabs before opening it again.');
      }
      // From here the address has been asked for.
      const uncertain = (message: string) => error('delivery_uncertain', message);
      if (!Number.isSafeInteger(tab_id)) {
        return uncertain('The browser may have opened the tab without saying which. List the tabs before opening it again.');
      }
      const close = async (message: string) => {
        try {
          await tabs.remove(tab_id!);
        } catch {
          return uncertain('The opened page cannot be used by this step, and the browser could not confirm whether its tab closed. '
            + 'Check the tabs before opening it again.');
        }
        return error('tab_navigation_blocked', message);
      };
      const deadline = Date.now() + waitMs;
      let landed: string | undefined;
      let loaded = false;
      let readyPage: OpenPage | undefined;
      for (;;) {
        const tab = await tabs.get(tab_id!).catch(() => null);
        if (!tab) return uncertain('The tab closed before its page could be read.');
        landed = tab.url;
        if (readiness.domReady && typeof landed === 'string' && /^https?:/i.test(landed)
          && matchesLanding(landed) && !blocked(landed)) {
          const candidate = await identify(scripting, tab_id!, undefined, true);
          if (candidate === 'owner') return close('The owner client cannot be automated, so its tab was closed.');
          if (typeof candidate === 'object' && candidate.url === landed) { readyPage = candidate; loaded = true; break; }
        }
        if (tab.status === 'complete') {
          loaded = true;
          break;
        }
        if (Date.now() >= deadline) break;
        await sleep(100);
      }
      // A redirect to a site the step may not read: chrome.tabs still names the
      // address the tab landed on, though the page cannot be scripted there. (A
      // tab that has not committed a page yet names `about:blank` or nothing.)
      if (landed !== undefined && /^https?:/i.test(landed) && !matchesLanding(landed)) {
        return close(outsideScope);
      }
      if (landed !== undefined && /^https?:/i.test(landed) && blocked(landed)) return close(LANDED_ON_LISTED_SITE);
      // Still loading: its first document is a blank one, which says nothing yet.
      if (!loaded) {
        return uncertain('The tab opened, but its page had not finished loading. List the tabs, or inspect it, before opening it again.');
      }
      const page = readyPage ?? await identify(scripting, tab_id!, undefined, readiness.domReady);
      if (page === 'owner') return close('The owner client cannot be automated, so its tab was closed.');
      if (page === 'unreadable') {
        return uncertain('The tab opened, but its page could not be read yet. List the tabs, or inspect it, before opening it again.');
      }
      if (!matchesLanding(page.url)) {
        return close(outsideScope);
      }
      if (blocked(page.url)) return close(LANDED_ON_LISTED_SITE);
      return { status: 'ok', outputs: { ...page } };
    });
  },

  /** The page a tab shows once a click on it has settled (2026-11-04), so the model need not list
   *  the tabs to find a page the click loaded. Watches the tab for `settleMs` for a page to start
   *  loading or the address to change; when one does, waits up to `loadMs` for it to finish. Then
   *  answers the page as `listPages` does: the same handle when the click loaded nothing, a new
   *  one when it loaded a page. `moved` (slice J) says whether a page started loading or the
   *  address changed, which a sent form is checked by: alone when that page cannot be answered
   *  (still loading at the end, the owner client, off `pattern`, or on a site the owner listed,
   *  which is not read at all). Undefined when the tab has closed or cannot be read. With
   *  `checks.challenge` (slice J), the answer also names a CAPTCHA that page shows and nobody has
   *  solved (`page-challenge.ts`); with `checks.fail` and `checks.problems` (slice K), whether the
   *  step's failure shows and an error message the click led to (`page-problems.ts`). While it
   *  watches, any of them on the page it was clicked on (`before.page`) ends the watch: a sign-in
   *  form that answers with a CAPTCHA or "Your password is invalid!" does not move on, and the
   *  owner learns it then, not once the watch is over. The caller passes on only the keys its
   *  server asked for.
   *
   *  Slice R — a click in a frame from another site, whose handle names the frame (`frame_id`),
   *  is watched in that frame, since the tab's address is the page around it: the answer is the
   *  frame's page, the same handle when the click loaded nothing there. Chrome keeps a frame's id
   *  while the frame loads another page and drops it once the frame has gone, and then (the page
   *  around it loaded, or took the frame away) the answer is the tab's page, moved. */
  async pageAfterClick(tab_id: number, before: ActionPageBefore, pattern: string,
    waits: { settleMs: number; loadMs: number }, blocked: (url: string) => boolean = () => false,
    checks: StepChecks = {}):
    Promise<({ moved: boolean } & Partial<OpenPage> & StepTrouble) | undefined> {
    let watched = before;
    const readDestination = async (watch: FrameNavigationWatch): Promise<{
      page: ActionPageBefore; kind: 'existing' | 'blank' | 'created'; document_id: string;
    } | 'pending' | 'unreadable' | undefined> => {
      const answered = await executeInChromeDocument(scripting)({ tab_id, document_id: watch.host_document },
        frameNavigationDestination, [watch.token], { immediate: true }).catch(() => null);
      if (answered?.document_id !== watch.host_document) return undefined;
      const result = answered.result as ReturnType<typeof frameNavigationDestination> | undefined;
      if (result && typeof result === 'object' && 'created' in result) {
        if (result.created !== 'committed') return result.created;
        const frames = await listChromeFrames(scripting)(tab_id, watch.token).catch(() => []);
        const host = frames.find(frame => frame.document_id === watch.host_document && frame.navigation_host);
        const matches = host ? frames.filter(frame => frame.navigation_created && frame.path.startsWith(host.path + '.')) : [];
        if (matches.length !== 1) return 'unreadable';
        const { document_id, frame_id, url, navigation_owner_url: owner } = matches[0]!;
        if (!owner || blocked(owner) || !isPatternWithinGrantedOrigins(owner, [pattern])) return 'unreadable';
        return { page: { url, page: formatPageHandle({ tab_id, document_id }), frame_id }, kind: 'created', document_id };
      }
      const initialBlank = result && typeof result === 'object';
      const slot = initialBlank ? result.blankSlot : result;
      if (typeof slot !== 'number') return undefined;
      const destinations = watch.destinations.filter(frame => frame.slot === slot);
      if (destinations.length !== 1) return undefined;
      const { document_id, frame_id, url } = destinations[0]!;
      return { page: { url, page: formatPageHandle({ tab_id, document_id }), frame_id },
        kind: initialBlank ? 'blank' : 'existing', document_id };
    };
    const inFrame = async (frameId: number): Promise<{ document_id: string; url: string; loaded: boolean } | null> => {
      try {
        const [first] = await scripting.executeScript({ target: { tabId: tab_id, frameIds: [frameId] },
          func: documentState, args: [], injectImmediately: true });
        const state = first?.result as { url?: unknown; loaded?: unknown } | null | undefined;
        return typeof first?.documentId === 'string' && typeof state?.url === 'string'
          ? { document_id: first.documentId, url: state.url, loaded: state.loaded === true } : null;
      } catch {
        return null;
      }
    };
    /** The watched frame shows another page, or has gone. */
    const frameMoved = (frame: { document_id: string; url: string } | null) =>
      frame === null || frame.document_id !== parsePageHandle(watched.page)?.document_id || frame.url !== watched.url;
    const watchedFrameId = () => watched.frame_id !== undefined && watched.frame_id > 0 ? watched.frame_id : undefined;
    const changedAncestor = async (): Promise<ActionPageBefore | undefined> => {
      // Initial about:blank frames have no Navigation API events. If the
      // action frame disappeared, look for an actual commit in its known ancestry.
      for (const ancestor of before.ancestors ?? []) {
        const current = await inFrame(ancestor.frame_id);
        if (current && current.document_id !== ancestor.document_id) {
          return { url: ancestor.url, page: formatPageHandle({ tab_id, document_id: ancestor.document_id }), frame_id: ancestor.frame_id };
        }
      }
      return undefined;
    };
    const inlineOwnerIsCurrent = async (): Promise<boolean> => {
      if (!before.inline_owner) return true;
      const { document_id, url } = before.inline_owner;
      const owner = await executeInChromeDocument(scripting)({ tab_id, document_id }, pageIdentity, [false, true],
        { immediate: true }).catch(() => null);
      const identity = owner?.result as { url?: unknown } | undefined;
      return owner?.document_id === document_id && identity?.url === url;
    };
    const settleBy = Date.now() + waits.settleMs;
    const watching = checks.challenge === true || checks.fail !== undefined || checks.problems !== undefined;
    let started = false;
    let sameDocumentLoad = false;
    let created = false;
    let watchedDestination = false;
    let trouble: StepTrouble = {};
    let readyPage: OpenPage | undefined;
    let askedAt = Date.now();
    for (;;) {
      const tab = await tabs.get(tab_id).catch(() => null);
      if (!tab) return undefined;
      const observation = before.navigation ? await readDestination(before.navigation) : undefined;
      if (observation === 'unreadable') return { moved: true };
      const destination = observation === 'pending' ? undefined : observation;
      if (destination?.kind === 'created') {
        watched = destination.page;
        watchedDestination = true;
        created = true;
        started = true;
        break;
      }
      const firstDocument = destination?.kind === 'blank' && destination.page.frame_id !== undefined
        ? await inFrame(destination.page.frame_id) : null;
      // The source's target names a slot. An initial blank needs a Chrome
      // document change in that slot before it can supply any receipt.
      const waitingForBlank = observation === 'pending' || destination?.kind === 'blank'
        && (!firstDocument || firstDocument.document_id === destination.document_id);
      watched = destination && !waitingForBlank ? destination.page : before;
      watchedDestination = watched !== before;
      const frameId = watchedFrameId();
      const state = frameId === undefined ? null : watched !== before && firstDocument ? firstDocument : await inFrame(frameId);
      if (frameId === undefined
        ? (!waitingForBlank && tab.status === 'loading') || (typeof tab.url === 'string' && tab.url !== before.url)
        : frameMoved(state)) {
        // A tab's loading status also covers resources in the existing page.
        // Keep track of whether Chrome names a pending or committed address.
        sameDocumentLoad = waits.loadMs > 0 && frameId === undefined && watched === before && !waitingForBlank
          && before.page !== undefined && before.navigation === undefined && before.inline_owner === undefined
          && tab.url === before.url && !tab.pendingUrl;
        if (frameId !== undefined && state === null && watched === before && before.ancestors?.length) {
          watched = await changedAncestor() ?? before;
        }
        started = true;
        break;
      }
      if (Date.now() >= settleBy) break;
      if (watched === before && before.inline_owner && !await inlineOwnerIsCurrent()) {
        // The owner may commit between the frame read and the owner read.
        // Recheck the frame before deciding whether its departure can be followed.
        if (frameId === undefined || await inFrame(frameId) !== null) return { moved: true };
        watched = await changedAncestor() ?? before;
        started = true;
        break;
      }
      if (watched !== before || waitingForBlank) {
        // There is a pending navigation in the actual destination. Its previous
        // document cannot answer the action's success or failure checks.
        await sleep(100);
        continue;
      }
      if (checks.ready && before.page !== undefined) {
        trouble = await troubleOn(scripting, before.page, checks);
        if (Object.keys(trouble).length > 0) break;
        const document = parsePageHandle(before.page);
        const read = document ? await executeInChromeDocument(scripting)(document, checkPageElement, [checks.ready], { immediate: true }).catch(() => null) : null;
        if (read?.document_id === document?.document_id) {
          const state = waitCheckOutcome(read!.result);
          if (!('error' in state) && state.met && state.url === before.url) break;
        }
      }
      if (watching && before.page !== undefined && Date.now() - askedAt >= CHECK_POLL_MS) {
        trouble = await troubleOn(scripting, before.page, checks);
        askedAt = Date.now();
        if (Object.keys(trouble).length > 0) break;
      }
      await sleep(100);
    }
    if (!started) watched = before;
    let frame_id = watchedFrameId();
    if (started) {
      const loadBy = Date.now() + waits.loadMs;
      for (;;) {
        const tab = await tabs.get(tab_id).catch(() => null);
        if (!tab) return undefined;
        sameDocumentLoad &&= tab.url === before.url && !tab.pendingUrl;
        let frame = frame_id === undefined ? null : await inFrame(frame_id);
        if (frame_id !== undefined && frame === null && watched === before && before.ancestors?.length) {
          watched = await changedAncestor() ?? before;
          frame_id = watchedFrameId();
          if (watched !== before && frame_id !== undefined) frame = await inFrame(frame_id);
        }
        if (checks.domReady && frame_id === undefined && typeof tab.url === 'string' && /^https?:/i.test(tab.url)
          && !blocked(tab.url) && isPatternWithinGrantedOrigins(tab.url, [pattern])) {
          const candidate = await identify(scripting, tab_id, undefined, true);
          if (typeof candidate === 'object' && candidate.url === tab.url) {
            const committed = candidate.page !== before.page || candidate.url !== before.url && !tab.pendingUrl;
            // A DOM-ready page can still be loading resources after an in-place
            // action. Give the action its full navigation watch before returning
            // the same verified document. Any pending destination invalidates it.
            if (committed || sameDocumentLoad && Date.now() >= settleBy) {
              readyPage = candidate; break;
            }
          }
        }
        // A frame whose page has loaded; else, as a frame that has gone, the tab once it has.
        if (frame !== null ? frame.loaded : watched === before && tab.status === 'complete') break;
        if (Date.now() >= loadBy) {
          if (!sameDocumentLoad || blocked(before.url) || !isPatternWithinGrantedOrigins(before.url, [pattern])) return { moved: true };
          const current = await identify(scripting, tab_id, undefined, true);
          if (typeof current !== 'object' || current.page !== before.page || current.url !== before.url) return { moved: true };
          const confirmed = await tabs.get(tab_id).catch(() => null);
          if (!confirmed || confirmed.url !== before.url || confirmed.pendingUrl) return { moved: true };
          readyPage = current;
          break;
        }
        await sleep(100);
      }
    }
    // Where the page is, from Chrome, before anything in it is read: the frame clicked in, or the tab.
    let frame = frame_id === undefined ? null : await inFrame(frame_id);
    if (watched !== before && !created && frame !== null && !frameMoved(frame)) {
      // A pending navigation can be cancelled. The unchanged destination
      // document cannot replace the source as this action's receipt.
      watched = before;
      started = false;
      frame_id = watchedFrameId();
      frame = frame_id === undefined ? null : await inFrame(frame_id);
    }
    if (frame !== null && !frameMoved(frame) && watched === before && before.inline_owner && before.page !== undefined) {
      if (await inlineOwnerIsCurrent()) {
        // A frame receipt cannot override an explicit failure or a challenge
        // on the containing page, which remains the readable view.
        const found = Object.keys(trouble).length > 0 || !watching ? trouble : await troubleOn(scripting, before.page, checks);
        const owner = formatPageHandle({ tab_id, document_id: before.inline_owner.document_id });
        const outside = checks.fail || checks.challenge
          ? await troubleOn(scripting, owner, { fail: checks.fail, challenge: checks.challenge }) : {};
        return { moved: false, ...found, ...outside };
      }
      if (frame_id === undefined || await inFrame(frame_id) !== null) return { moved: true };
      frame = null;
    }
    let moved: { moved: boolean };
    let page: OpenPage | 'owner' | 'unreadable';
    if (frame !== null) {
      moved = { moved: created || frameMoved(frame) };
      if (blocked(frame.url)) return moved;
      if (moved.moved && watchedDestination && watched !== before && frame_id !== undefined
        && (created || frame.document_id !== parsePageHandle(watched.page)?.document_id)) {
        before.noteFormCommit?.(frame.url, frame_id, frame.document_id);
      }
      if (!isPatternWithinGrantedOrigins(frame.url, [pattern])) return moved;
      page = await identify(scripting, tab_id, frame_id);
    } else {
      if (watched !== before) return { moved: true };
      moved = { moved: started || frame_id !== undefined };
      const now = await tabs.get(tab_id).catch(() => null);
      if (!now) return undefined;
      if (typeof now.url === 'string' && /^https?:/i.test(now.url)
        && (blocked(now.url) || !isPatternWithinGrantedOrigins(now.url, [pattern]))) return moved;
      if (sameDocumentLoad && readyPage?.page === before.page
        && (now.pendingUrl || now.url !== before.url)) return moved;
      page = readyPage ?? await identify(scripting, tab_id, undefined, checks.domReady);
      if (sameDocumentLoad && !now.pendingUrl && typeof page === 'object' && page.page === before.page && page.url === before.url) {
        moved.moved = false;
      }
    }
    if (typeof page !== 'object' || blocked(page.url) || !isPatternWithinGrantedOrigins(page.url, [pattern])) return moved;
    if (frame === null && moved.moved && before.noteFormCommit) {
      const documentId = parsePageHandle(page.page)?.document_id;
      if (documentId !== undefined) before.noteFormCommit(page.url, 0, documentId);
    }
    if (!watching) return { ...moved, ...page };
    // What the watch saw, else the page as it is now: on a page the click loaded, its first look.
    const found = Object.keys(trouble).length > 0 ? trouble : await troubleOn(scripting, page.page, checks);
    return { ...moved, ...page, ...found };
  },

  /** D-335 slice X (2026-11-06) — moves the tab `tab_id` names: to an address, as following a link
   *  would (only an `http:` or `https:` one on `pattern`, without a user name or password), back,
   *  or reloaded; then answers the page it shows once loaded, as `openPage` does. The tab is the
   *  owner's, so it is never closed here: a page that went on where the step may not read (off
   *  `pattern`, on a site the owner listed, the owner client) is left there, and the answer says
   *  so. Before asking for a move, verify that its current page is not the owner client.
   *  Once the move is asked for, a failure is uncertain, never "not moved". */
  async movePage(tab_id: number, move: PageMove, pattern: string, waitMs: number,
    blocked: (url: string) => boolean = () => false, readiness: PageReadiness = {},
    cancel?: { readonly signalled: boolean }): Promise<ActionExecutorOutcome> {
    if (cancel?.signalled) return cancelled();
    if (move.to === 'address') {
      let address: URL;
      try {
        address = new URL(move.url);
      } catch {
        return error('tab_navigation_blocked', 'The address is not a web address.');
      }
      if ((address.protocol !== 'http:' && address.protocol !== 'https:') || address.username || address.password) {
        return error('tab_navigation_blocked', 'Only an http or https address, without a user name or password, can be loaded.');
      }
      if (!isPatternWithinGrantedOrigins(address.href, [pattern])) {
        return error('tab_navigation_blocked', 'The address is not on a site this step may open.');
      }
      if (blocked(address.href)) return error('tab_navigation_blocked', 'The owner listed this site as one Recued must never use.');
    }
    const start = await tabs.get(tab_id).catch(() => null);
    if (cancel?.signalled) return cancelled();
    if (!start) return error('selector_not_found', 'The tab has closed.');
    if ((move.to === 'address' && tabs.update === undefined) || (move.to === 'reload' && tabs.reload === undefined)) {
      return error('unknown', 'bridge: this browser cannot move a tab');
    }
    const current = await identify(scripting, tab_id);
    if (cancel?.signalled) return cancelled();
    if (current === 'owner') return error('tab_navigation_blocked', 'The owner client cannot be automated.');
    if (current === 'unreadable') return error('tab_navigation_blocked',
      'The browser could not verify this tab\'s current page. List the tabs before trying again.');
    const nextUrl = move.to === 'address' ? new URL(move.url).href : move.to === 'reload' ? current.url : undefined;
    const observeUrl = nextUrl && /^https?:/i.test(nextUrl) && isPatternWithinGrantedOrigins(nextUrl, [pattern])
      && !blocked(nextUrl) ? nextUrl : undefined;
    return withInitialFocus(scripting, observeUrl, async () => {
      if (cancel?.signalled) return cancelled();
      const unconfirmed = error('delivery_uncertain',
        'The browser could not confirm whether the tab moved. List the tabs, or inspect it, before moving it again.');
      const backDocument = parsePageHandle(current.page);
      const readHistory = async () => {
        const results = await scripting.executeScript({ target: { tabId: tab_id, allFrames: true },
          func: frameHistoryEntry, args: [new URL(current.url).origin], injectImmediately: true }).catch(() => []);
        return results.flatMap(({ frameId, documentId, result }) => {
          const entry = result as FrameHistoryEntry | null;
          return typeof frameId === 'number' && frameId > 0 && typeof documentId === 'string'
            && typeof entry?.key === 'string' && typeof entry.url === 'string' ? [{ frameId, documentId, ...entry }] : [];
        });
      };
      const permitted = (url: string) => /^https?:/i.test(url) && isPatternWithinGrantedOrigins(url, [pattern]) && !blocked(url);
      const frameBack = new Map<number, { url: string; key: string }>();
      try {
        if (move.to === 'address') await tabs.update!(tab_id, { url: move.url });
        else if (move.to === 'reload') await tabs.reload!(tab_id);
        else {
          if (!backDocument) return unconfirmed;
          const runBack = executeInChromeDocument(scripting);
          const ran = await runBack(backDocument, pageGoBack, [current.url]);
          if (ran?.document_id !== backDocument.document_id || !isBackAnswer(ran.result)) return unconfirmed;
          if ('nowhere' in ran.result) {
            // The Navigation API reports history for one frame. A tab's previous
            // entry can belong to a child even when its top document has no predecessor.
            const children = permitted(current.url) ? (await readHistory()).filter(frame =>
              frame.previous && permitted(frame.url) && permitted(frame.previous.url)) : [];
            const child = children[0];
            if (!child) return error('unknown', 'The tab has no page to go back to.');
            for (const frame of children) frameBack.set(frame.frameId, frame.previous!);
            const traversed = await runBack({ tab_id, document_id: child.documentId }, pageGoBack, [child.url, child.key]);
            if (traversed?.document_id !== child.documentId || !isBackAnswer(traversed.result)
              || 'nowhere' in traversed.result) return unconfirmed;
          }
        }
      } catch {
        return unconfirmed;
      }
      // From here the tab may be moving.
      const uncertain = (message: string) => error('delivery_uncertain', message);
      const deadline = Date.now() + waitMs;
      const startBy = Date.now() + MOVE_START_MS;
      let started = false;
      let childRestored = false;
      let landed: string | undefined;
      let readyPage: OpenPage | undefined;
      for (;;) {
        const tab = await tabs.get(tab_id).catch(() => null);
        if (!tab) return uncertain('The tab closed while its page loaded.');
        landed = tab.url;
        if (tab.status === 'loading' || tab.url !== start.url) started = true;
        if (frameBack.size > 0 && !childRestored && landed === current.url) {
          childRestored = (await readHistory()).some(frame => {
            const previous = frameBack.get(frame.frameId);
            return previous?.key === frame.key && previous.url === frame.url;
          });
          started ||= childRestored;
        }
        if (started && readiness.domReady && typeof landed === 'string' && permitted(landed)) {
          const candidate = await identify(scripting, tab_id, undefined, true);
          // A reload can still expose its outgoing document while Chrome says loading.
          // Preflight verified the departure page; the caller's handle can name an older document.
          // Only the committed replacement, or a genuine same-document URL move, is ready.
          const sameDocumentMove = move.to !== 'reload' && typeof candidate === 'object'
            && candidate.url !== start.url && candidate.url.split('#')[0] === start.url?.split('#')[0];
          if (typeof candidate === 'object' && candidate.url === landed
            && (candidate.page !== current.page || sameDocumentMove || childRestored)) {
            readyPage = candidate; break;
          }
        }
        if (started && tab.status === 'complete' && (!frameBack.size || childRestored || landed !== current.url)) break;
        if (!started && !frameBack.size && Date.now() >= startBy) break;
        if (Date.now() >= deadline) {
          if (frameBack.size && !childRestored) return unconfirmed;
          return uncertain('The tab started loading a page that had not finished in time. List the tabs, or inspect it, '
            + 'before moving it again.');
        }
        await sleep(100);
      }
      const away = (where: string) => error('tab_navigation_blocked', `The tab went on to ${where}, so its page cannot be read.`);
      if (landed !== undefined && /^https?:/i.test(landed)) {
        if (!isPatternWithinGrantedOrigins(landed, [pattern])) return away('a site this step may not read');
        if (blocked(landed)) return away('a site the owner listed as one Recued must never use');
      }
      // A page Chrome restores from its back-forward cache says it has loaded a moment before a script
      // can run in it: read again until it can, within the move's own time.
      let page = readyPage ?? await identify(scripting, tab_id, undefined, readiness.domReady);
      while (page === 'unreadable' && Date.now() < deadline) {
        await sleep(100);
        page = await identify(scripting, tab_id, undefined, readiness.domReady);
      }
      if (page === 'owner') return away('the owner client');
      if (page === 'unreadable') return uncertain('The tab moved, but its page could not be read yet. List the tabs, or inspect it.');
      if (!isPatternWithinGrantedOrigins(page.url, [pattern])) return away('a site this step may not read');
      if (blocked(page.url)) return away('a site the owner listed as one Recued must never use');
      return { status: 'ok', outputs: { ...page } };
    });
  },

  /** D-335 slice X — closes the tab `tab_id` names, never the owner client's.
   *  Refuse when its current page cannot be verified. */
  async closePage(tab_id: number, cancel?: { readonly signalled: boolean }): Promise<ActionExecutorOutcome> {
    if (cancel?.signalled) return cancelled();
    const page = await identify(scripting, tab_id);
    if (cancel?.signalled) return cancelled();
    if (page === 'owner') return error('tab_navigation_blocked', 'The owner client cannot be automated.');
    if (page === 'unreadable') return error('tab_navigation_blocked',
      'The browser could not verify this tab\'s current page. List the tabs before trying again.');
    try {
      await tabs.remove(tab_id);
    } catch {
      return error('delivery_uncertain', 'The browser could not confirm whether the tab closed. List the tabs before trying again.');
    }
    return { status: 'ok', outputs: { closed: true } };
  },
});
