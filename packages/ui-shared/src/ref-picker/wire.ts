/** Shared ref-picker — DOM glue (`wireRefPicker`).
 *
 *  ATTACH-based: the host renders the shell (via `renderRefPicker`) inside
 *  its own markup; this function finds that shell and wires it. It never
 *  builds the shell from its own innerHTML, so it stays testable against a
 *  string-only fake DOM (the surgical repaint targets the pre-existing
 *  `<ul>` results node, which the host — or a test — has already created).
 *
 *  State lives in this closure (NOT in the DOM), so it survives a host
 *  re-paint: after the host overwrites its container's innerHTML, call
 *  `handle.rewire(root)` and the picker re-attaches + repaints from state
 *  (restoring an open dropdown / in-progress query / focus).
 *
 *  Keystrokes repaint ONLY the results `<ul>` body, leaving the input
 *  element untouched → focus + caret are preserved while typing.
 */

import {
  clearSelection,
  closeList,
  commitOption,
  enterTarget,
  initialRefPickerState,
  moveActive,
  openList,
  revertQuery,
  setError,
  setLoading,
  setQuery,
  setResults,
} from './model.js';
import {
  REF_PICKER_CLEAR_ATTR,
  REF_PICKER_INPUT_ATTR,
  REF_PICKER_OPTION_INDEX_ATTR,
  REF_PICKER_RESULTS_ATTR,
  REF_PICKER_RECOVERY_ATTR,
  REF_PICKER_RECOVERY_MESSAGE_ATTR,
  REF_PICKER_RETRY_ATTR,
  REF_PICKER_KEEP_QUERY_ATTR,
  REF_PICKER_VALUE_ATTR,
  refPickerOptionDomId,
  refPickerResultsVisible,
  renderRefPickerResultRows,
} from './render.js';
import { asRefPickerSearchPage } from './types.js';
import type {
  RefPickerHandle,
  RefPickerSelection,
  RefPickerState,
  WireRefPickerOptions,
} from './types.js';

/** Minimal structural views — we duck-type so the production DOM and the
 *  fake-DOM test harness both compose without pulling in lib.dom. */
interface ElementLike {
  value?: string;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  querySelector(selector: string): ElementLike | null;
  addEventListener(type: string, fn: (event: EventLike) => void): void;
  removeEventListener(type: string, fn: (event: EventLike) => void): void;
  parentElement?: ElementLike | null;
  innerHTML?: string;
  textContent?: string | null;
  focus?: () => void;
  scrollIntoView?: (options?: { block?: 'nearest' }) => void;
}
interface EventLike {
  target?: unknown;
  relatedTarget?: unknown;
  key?: string;
  isComposing?: boolean;
  preventDefault?: () => void;
  stopPropagation?: () => void;
}

export const wireRefPicker = (
  root: ParentNode,
  opts: WireRefPickerOptions,
): RefPickerHandle => {
  const { config } = opts;
  const minChars = opts.minChars ?? 1;
  const debounceMs = opts.debounceMs ?? 160;
  const schedule = opts.schedule ?? defaultSchedule;

  let state: RefPickerState = initialRefPickerState(opts.initialValue);
  let shellEl: ElementLike | null = null;
  let inputEl: ElementLike | null = null;
  let resultsEl: ElementLike | null = null;
  let clearEl: ElementLike | null = null;
  // The hidden `data-form-field` / `data-form-array-item` mirror (present
  // only when the picker backs a form-renderer `ref` field). `readFormValues`
  // reads the committed id off THIS element, not the visible input — so a
  // commit/clear must write the id through here or the form reads a stale id.
  let mirrorEl: ElementLike | null = null;
  let recoveryEl: ElementLike | null = null;
  let recoveryMessageEl: ElementLike | null = null;
  let retryEl: ElementLike | null = null;
  let lastSearchQuery = '';
  let hadFocus = false;
  let keepQueryOnBlur = false;
  let restoringFocus = false;
  let destroyed = false;
  let searchSeq = 0;
  let cancelDebounce: (() => void) | null = null;
  const bound: Array<[ElementLike, string, (event: EventLike) => void]> = [];

  // ── DOM patch ──────────────────────────────────────────────────────
  // Surgical: only the results `<ul>` body + a handful of attributes are
  // touched. The input element is left alone unless its value genuinely
  // drifted from state (commit / clear / revert), so typing never moves
  // the caret.
  const paint = (): void => {
    const resultsVisible = refPickerResultsVisible(state);
    if (resultsEl !== null) {
      if (resultsEl.innerHTML !== undefined) {
        resultsEl.innerHTML = resultsVisible
          ? renderRefPickerResultRows(state, config)
          : '';
      }
      setBoolAttr(resultsEl, 'hidden', !resultsVisible);
      resultsEl.setAttribute('aria-busy', state.loading ? 'true' : 'false');
    }
    if (inputEl !== null) {
      if ((inputEl.value ?? '') !== state.query) inputEl.value = state.query;
      inputEl.setAttribute('aria-expanded', resultsVisible ? 'true' : 'false');
      inputEl.setAttribute('aria-busy', state.loading ? 'true' : 'false');
      if (state.open && state.activeIndex >= 0) {
        inputEl.setAttribute(
          'aria-activedescendant',
          refPickerOptionDomId(config.pickerId, state.activeIndex),
        );
      } else {
        inputEl.removeAttribute('aria-activedescendant');
      }
    }
    if (state.open && state.activeIndex >= 0 && resultsEl !== null) {
      resultsEl.querySelector(
        `[${REF_PICKER_OPTION_INDEX_ATTR}="${state.activeIndex}"]`,
      )?.scrollIntoView?.({ block: 'nearest' });
    }
    if (clearEl !== null) {
      setBoolAttr(clearEl, 'hidden', state.selectedId === null);
    }
    if (mirrorEl !== null && mirrorEl.value !== undefined) {
      const next = state.selectedId ?? '';
      if (mirrorEl.value !== next) mirrorEl.value = next;
    }
    if (recoveryEl !== null) setBoolAttr(recoveryEl, 'hidden', state.retryableError === null);
    const recoveryMessage = state.retryableError ?? '';
    if (recoveryMessageEl !== null && recoveryMessageEl.textContent !== recoveryMessage) {
      recoveryMessageEl.textContent = recoveryMessage;
    }
    if (retryEl !== null) {
      const label = state.loading ? 'Searching…' : 'Try again';
      if (retryEl.textContent !== label) retryEl.textContent = label;
      retryEl.setAttribute('aria-disabled', state.loading ? 'true' : 'false');
      retryEl.setAttribute('aria-busy', state.loading ? 'true' : 'false');
    }
  };

  // ── search ─────────────────────────────────────────────────────────
  const runSearch = (value: string, immediate: boolean): void => {
    lastSearchQuery = value;
    cancelDebounce?.();
    cancelDebounce = null;
    // Bump the invalidation token NOW (not inside `fire`), so a newer
    // query — or a clear below `minChars` — drops any OLDER in-flight
    // result even while this newer one is still waiting out its debounce.
    const seq = ++searchSeq;
    if (value.trim().length < minChars) {
      state = closeList(setResults(state, []));
      paint();
      return;
    }
    state = setLoading(state, true);
    paint();
    const fire = (): void => {
      let pending: ReturnType<typeof opts.search>;
      try {
        pending = opts.search(value);
      } catch (err: unknown) {
        if (!destroyed && seq === searchSeq) {
          state = setError(state, errorMessage(err));
          paint();
        }
        return;
      }
      Promise.resolve(pending).then(
        (result) => {
          if (destroyed || seq !== searchSeq) return;
          const page = asRefPickerSearchPage(result);
          state = setResults(state, page.options, page.truncated === true, page.retryableError ?? null, page.emptyText);
          paint();
        },
        (err: unknown) => {
          if (destroyed || seq !== searchSeq) return;
          state = setError(state, errorMessage(err));
          paint();
        },
      );
    };
    if (immediate) {
      fire();
    } else {
      cancelDebounce = schedule(fire, debounceMs);
    }
  };

  // ── commit helpers ─────────────────────────────────────────────────
  const invalidateSearch = (): void => {
    cancelDebounce?.();
    cancelDebounce = null;
    searchSeq += 1;
  };
  const select = (optionIndex: number): void => {
    const option = state.options[optionIndex];
    if (option === undefined) return;
    invalidateSearch();
    state = commitOption(state, option);
    paint();
    opts.onChange?.(opts.explicitChoice ? option : { id: option.id, label: option.label });
  };
  const doClear = (): void => {
    invalidateSearch();
    state = clearSelection(state);
    paint();
    opts.onChange?.(null);
  };

  // ── event handlers ─────────────────────────────────────────────────
  const onInput = (event: EventLike): void => {
    if (!isInput(event.target)) return;
    const value = (inputEl?.value as string | undefined) ?? '';
    const invalidated = opts.explicitChoice && state.selectedId !== null;
    state = setQuery(invalidated ? clearSelection(state) : state, value);
    paint();
    if (invalidated) opts.onChange?.(null);
    runSearch(value, false);
  };

  const onKeydown = (event: EventLike): void => {
    if (!isInput(event.target)) return;
    // IMEs use Enter, Escape, and the arrow keys to navigate and commit their
    // own candidate list. The picker must not move or select underneath that
    // composition; the next non-composing keydown can operate normally.
    if (event.isComposing === true) return;
    switch (event.key) {
      case 'ArrowDown':
        prevent(event);
        state = moveActive(state, 1);
        paint();
        return;
      case 'ArrowUp':
        prevent(event);
        state = moveActive(state, -1);
        paint();
        return;
      case 'Enter': {
        if (!state.open) return;
        const target = enterTarget(state);
        if (target === null) return;
        prevent(event);
        select(state.options.indexOf(target));
        return;
      }
      case 'Escape':
        if (!state.open) return;
        prevent(event);
        // A combobox consumes the first Escape to dismiss its popup. Without
        // this, the same bubbling keydown also closes a containing modal or
        // config editor, turning a local cancel into a destructive exit.
        event.stopPropagation?.();
        state = revertQuery(closeList(state));
        paint();
        return;
      default:
    }
  };

  const chooseRow = (row: ElementLike): void => {
    const raw = row.getAttribute(REF_PICKER_OPTION_INDEX_ATTR);
    const index = raw === null ? NaN : Number(raw);
    if (Number.isInteger(index)) select(index);
  };
  // Prevent blur on press. Explicit choices keep the row under the pointer
  // through release, so the ensuing click cannot land on a form action.
  const onPress = (event: EventLike): void => {
    keepQueryOnBlur = closestWithAttr(event.target, REF_PICKER_KEEP_QUERY_ATTR, shellEl) !== null;
    const optionEl = closestWithAttr(
      event.target,
      REF_PICKER_OPTION_INDEX_ATTR,
      shellEl,
    );
    if (optionEl !== null) {
      prevent(event);
      if (!opts.explicitChoice) chooseRow(optionEl);
    }
  };

  const onClick = (event: EventLike): void => {
    keepQueryOnBlur = false;
    if (opts.explicitChoice) {
      const row = closestWithAttr(event.target, REF_PICKER_OPTION_INDEX_ATTR, shellEl);
      if (row !== null) {
        prevent(event);
        chooseRow(row);
        return;
      }
    }
    if (closestWithAttr(event.target, REF_PICKER_RETRY_ATTR, shellEl) !== null) {
      prevent(event);
      if (destroyed || state.loading || state.retryableError === null) return;
      // Blur restores the committed label. Retry still belongs to the failed
      // query, even after the owner visited another field.
      state = { ...state, query: lastSearchQuery, open: true };
      restoringFocus = true;
      try { inputEl?.focus?.(); } finally { restoringFocus = false; }
      paint();
      runSearch(lastSearchQuery, true);
      return;
    }
    if (closestWithAttr(event.target, REF_PICKER_CLEAR_ATTR, shellEl) === null) {
      return;
    }
    prevent(event);
    doClear();
    inputEl?.focus?.();
  };

  const onFocusin = (event: EventLike): void => {
    if (!isInput(event.target)) return;
    keepQueryOnBlur = false;
    hadFocus = true;
    // A host repaint can replace the focused input immediately after a
    // selection. Rewire restores that focus, but the synthetic focus-in must
    // not reopen the list that the commit just closed. A genuinely new user
    // focus still opens and searches as usual.
    if (restoringFocus) return;
    state = openList(state);
    paint();
    const value = (inputEl?.value as string | undefined) ?? '';
    // Re-opening a committed picker should show the inventory, not search its
    // display label and usually return only itself. Empty-query inventories opt
    // into this with minChars=0; other pickers preserve their threshold.
    const query = minChars === 0
      && state.selectedId !== null
      && value === state.selectedLabel
        ? ''
        : value;
    runSearch(query, true);
  };

  // Moving to controls inside the picker closes the list and retains the
  // query. Leaving the picker reverts to the committed label. The clear
  // button may take focus normally, then its click clears and returns focus —
  // important on touch, where cancelling pointerdown can suppress click.
  const onFocusout = (event: EventLike): void => {
    if (restoringFocus) return;
    hadFocus = false;
    const keep = keepQueryOnBlur; keepQueryOnBlur = false;
    if (opts.explicitChoice || keep || shellEl !== null && closestWithAttr(event.relatedTarget, 'data-ref-picker', shellEl) === shellEl) {
      state = closeList(state);
      paint();
      return;
    }
    state = revertQuery(closeList(state));
    paint();
  };

  // ── attach / detach ────────────────────────────────────────────────
  const detach = (): void => {
    for (const [el, type, fn] of bound) el.removeEventListener(type, fn);
    bound.length = 0;
  };

  const attach = (searchRoot: ParentNode): void => {
    detach();
    recoveryEl = recoveryMessageEl = retryEl = null;
    const queryable = searchRoot as unknown as ElementLike;
    // Degrade gracefully on a root that can't be queried (a minimal-DOM
    // test host, or a surface that string-renders its innerHTML): the
    // picker simply doesn't mount rather than throwing.
    if (typeof queryable.querySelector !== 'function') {
      shellEl = inputEl = resultsEl = clearEl = mirrorEl = null;
      return;
    }
    shellEl = queryable.querySelector(`[data-ref-picker="${config.pickerId}"]`);
    if (shellEl === null) {
      inputEl = resultsEl = clearEl = mirrorEl = null;
      return;
    }
    inputEl = shellEl.querySelector(`[${REF_PICKER_INPUT_ATTR}]`);
    resultsEl = shellEl.querySelector(`[${REF_PICKER_RESULTS_ATTR}]`);
    clearEl = shellEl.querySelector(`[${REF_PICKER_CLEAR_ATTR}]`);
    mirrorEl = shellEl.querySelector(`[${REF_PICKER_VALUE_ATTR}]`);
    recoveryEl = shellEl.querySelector(`[${REF_PICKER_RECOVERY_ATTR}]`);
    recoveryMessageEl = shellEl.querySelector(`[${REF_PICKER_RECOVERY_MESSAGE_ATTR}]`);
    retryEl = shellEl.querySelector(`[${REF_PICKER_RETRY_ATTR}]`);
    bind(shellEl, 'input', onInput);
    bind(shellEl, 'keydown', onKeydown);
    const pointerEventsAvailable =
      typeof (globalThis as { PointerEvent?: unknown }).PointerEvent === 'function';
    // For click selection, prevent the focus transfer on mousedown only.
    // Cancelling touch pointerdown can suppress WebKit’s click altogether.
    bind(shellEl, pointerEventsAvailable && !opts.explicitChoice ? 'pointerdown' : 'mousedown', onPress);
    bind(shellEl, 'pointercancel', () => { keepQueryOnBlur = false; });
    bind(shellEl, 'click', onClick);
    bind(shellEl, 'focusin', onFocusin);
    bind(shellEl, 'focusout', onFocusout);
    // Reconcile the freshly-rendered (resting) shell with our live state.
    paint();
    if (hadFocus && inputEl !== null && typeof inputEl.focus === 'function') {
      restoringFocus = true;
      try {
        inputEl.focus();
      } finally {
        restoringFocus = false;
      }
    }
  };

  const bind = (
    el: ElementLike,
    type: string,
    fn: (event: EventLike) => void,
  ): void => {
    el.addEventListener(type, fn);
    bound.push([el, type, fn]);
  };

  const isInput = (target: unknown): boolean =>
    target === inputEl ||
    (isElementLike(target) &&
      target.getAttribute(REF_PICKER_INPUT_ATTR) !== null);

  attach(root);

  return {
    getValue: () =>
      state.selectedId !== null
        ? { id: state.selectedId, label: state.selectedLabel ?? '' }
        : null,
    getQuery: () => state.query,
    refresh: () => { if (!destroyed) runSearch(lastSearchQuery, true); },
    setQuery: (query: string) => {
      if (destroyed) return;
      state = setQuery(state, query);
      paint();
      runSearch(query, true);
    },
    setValue: (selection: RefPickerSelection | null) => {
      if (destroyed) return;
      if (selection === null) {
        invalidateSearch();
        state = clearSelection(state);
      } else if (selection.id === state.selectedId) {
        // Label hydration is not a new choice. Preserve an open inventory,
        // highlight, and in-flight search; update the visible text only while
        // it still shows the prior committed label (never clobber typing).
        const priorLabel = state.selectedLabel ?? '';
        state = {
          ...state,
          selectedLabel: selection.label,
          query: state.query === priorLabel ? selection.label : state.query,
        };
      } else {
        invalidateSearch();
        state = commitOption(state, { id: selection.id, label: selection.label });
      }
      paint();
    },
    beforeRender: () => { keepQueryOnBlur = false; if (!destroyed) detach(); },
    rewire: (nextRoot: ParentNode) => {
      if (destroyed) return;
      attach(nextRoot);
    },
    destroy: () => {
      destroyed = true;
      cancelDebounce?.();
      cancelDebounce = null;
      detach();
      shellEl = inputEl = resultsEl = clearEl = mirrorEl = null;
      recoveryEl = recoveryMessageEl = retryEl = null;
    },
  };
};

// ── helpers ──────────────────────────────────────────────────────────

const defaultSchedule = (fn: () => void, ms: number): (() => void) => {
  const handle = setTimeout(fn, ms);
  return () => clearTimeout(handle);
};

const prevent = (event: EventLike): void => {
  if (typeof event.preventDefault === 'function') event.preventDefault();
};

const setBoolAttr = (el: ElementLike, name: string, on: boolean): void => {
  if (on) el.setAttribute(name, '');
  else el.removeAttribute(name);
};

/** Walk up from `target` (inclusive) to `boundary` (inclusive), returning
 *  the first element carrying `attr`. */
const closestWithAttr = (
  target: unknown,
  attr: string,
  boundary: ElementLike | null,
): ElementLike | null => {
  let cur = isElementLike(target) ? target : null;
  while (cur !== null) {
    if (cur.getAttribute(attr) !== null) return cur;
    if (cur === boundary) break;
    cur = cur.parentElement ?? null;
  }
  return null;
};

const isElementLike = (value: unknown): value is ElementLike =>
  value !== null &&
  typeof value === 'object' &&
  typeof (value as { getAttribute?: unknown }).getAttribute === 'function';

const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);
