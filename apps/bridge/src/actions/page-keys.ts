/** D-335 slice U (2026-11-05) — a key pressed in a page, as a person's would land.
 *
 *  browser-use presses keys; the toolkit could only type text and click, so a chat box that sends
 *  on Enter, a dialog that closes on Escape, a menu driven by the arrows and a site's own shortcuts
 *  were out of reach. A key is pressed in the element a ref or a selector names, focused first as a
 *  person clicks into a field before pressing a key there.
 *
 *  A script's key events reach the page's own handlers, which is how most apps act on a key, but a
 *  browser does nothing of its own for them (`isTrusted: false`). So once the page has let `keydown`
 *  through, what the browser would do is done here:
 *   - Enter in a form field uses the form's default submitter or its native implicit submission
 *     rule; on a button or a link it activates it; in a text area or an editor it starts a new line.
 *   - Space activates a button, a checkbox, a radio button or a switch.
 *   - Printable keys insert text at the caret in a text control or editor.
 *   - Escape clears a filled search field, dismisses an auto or hint popover, or cancels a dialog.
 *   - Tab and Shift+Tab move focus in order, including within same-origin frames and open dialogs.
 *   - Backspace and Delete delete in a field or an editor.
 *   - Left, Right, Home and End move a text field or editor's caret, with Shift to extend the selection.
 *   - Control+Left/Right (Option on macOS) moves by a word in horizontal fields.
 *   - Control+A or Command+A selects text in the focused field or editor, enabled rows in a multi-select listbox,
 *     or the browser's document selection when focus is outside an editor.
 *   - Copy and Cut shortcuts deliver a page clipboard event for the current selection.
 *   - Control+B/I/U or Command+B/I/U toggles bold, italic or underline in a rich editor.
 *   - Home, End, arrows and page keys move a native slider.
 *   - Space, arrow and page keys scroll from a focused non-editing control.
 *   - A number field steps with its writing mode's up and down keys.
 *   - Arrow keys move focus and selection within a native radio group.
 *   - The block-axis arrows, Home and End move a native listbox selection. Shift extends it from its anchor.
 *     Control (Command on macOS) moves the active option in a multi-select, and Space toggles it.
 *   - On Chromium platforms with a closed-menu keyboard default, arrows and boundary keys select an option.
 *   - Alt+Down opens a single-choice select with the tab's transient user activation.
 *  Native editors use document editing history for Undo and Redo shortcuts.
 *
 *  ⛔ INJECTED, SO SELF-CONTAINED: only types are imported. */

import type { BridgeKeyPress } from '@recued/contracts';
import type { PageFieldAnswer } from './page-fields.js';
import type { PageInteractionWorld } from './page-inspect.js';

type CalendarSegment = 'year' | 'month' | 'day' | 'week';
interface PageEditContext extends EventTarget {
  readonly text: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  updateText(rangeStart: number, rangeEnd: number, text: string): void;
  updateSelection(start: number, end: number): void;
}
interface PageTextUpdate {
  text: string;
  updateRangeStart: number;
  updateRangeEnd: number;
  selectionStart: number;
  selectionEnd: number;
}
type ClockSegment = {
  name: string;
  unit: number;
  value: number;
  low: number;
  high: number;
  interval: number;
  stepBase: number;
};
type SegmentCursor = {
  index: number | 'picker' | null;
  value: string;
  layout: string;
  weekDraft?: { year: number; week: number };
  dateTimeDraft?: { date: string; time: number };
  dateDraft?: { year: number; month: number; day: number };
  dateDigits?: string;
};

export const pressPageKey = (selector: string, expectedUrl?: string | null, ref?: string | null,
  press?: BridgeKeyPress | null, downloadMaxBytes?: number | null, downloadMaxFiles?: number | null,
  selectionMaxChars?: number | null, reportFocus?: boolean | null): PageFieldAnswer | Promise<PageFieldAnswer> => {
  // Chrome passes arguments as JSON, so an absent one can arrive as null.
  if (document.documentElement.hasAttribute('data-recued-owner-surface')
    || (expectedUrl != null && location.href !== expectedUrl)) return { blocked: true };
  if (press == null) return { not_applied: 'No key was named, so none was pressed.' };
  const world = globalThis as typeof globalThis & PageInteractionWorld & {
    recuedPageRefs?: { byRef: Map<string, Element> };
    recuedTimeSegments?: WeakMap<HTMLInputElement, SegmentCursor>;
    recuedCalendarSegments?: WeakMap<HTMLInputElement, SegmentCursor>;
    recuedListboxTypeahead?: WeakMap<HTMLSelectElement, { at: number; buffer: string; repeated?: string }>;
    recuedDisclosureFocus?: WeakSet<HTMLDetailsElement>;
  };
  const marked = world.recuedPageRefs;
  const capture = world.recuedCaptureDownloads;
  if (downloadMaxBytes != null && !capture) {
    return { not_applied: 'The browser cannot capture a generated download from this page, so no key was pressed.' };
  }
  const inertOf = world.recuedInertOf
    ?? ((node: Element) => node.closest('[inert], dialog:modal')?.hasAttribute('inert') === true);
  const dom = (globalThis as typeof globalThis & {
    chrome?: { dom?: { openOrClosedShadowRoot?: (host: Element) => ShadowRoot | null | undefined } } }).chrome?.dom;
  const shadowOf = (node: Element): ShadowRoot | null => {
    try { return node.shadowRoot ?? dom?.openOrClosedShadowRoot?.(node) ?? null; }
    catch { return null; }
  };
  const frameDocument = (node: Element): Document | null => {
    if (node.localName !== 'iframe') return null;
    const child = (node as HTMLIFrameElement).contentDocument;
    return child?.documentElement && !child.documentElement.hasAttribute('data-recued-owner-surface') ? child : null;
  };
  const deepFocus = (doc: Document, frames = false): Element | null => {
    let active = doc.activeElement;
    for (let depth = 0; active && depth < 32; depth++) {
      const frame = frames ? frameDocument(active) : null;
      const inside = frame?.activeElement;
      const inner: Element | null | undefined = shadowOf(active)?.activeElement
        ?? (inside === frame?.body || inside === frame?.documentElement ? null : inside);
      if (!inner) break;
      active = inner;
    }
    return active;
  };
  const above = (node: Element): Element | null =>
    node.assignedSlot ?? node.parentElement ?? (node.getRootNode() as ShadowRoot).host ?? null;
  const defaultDisclosure = (node: Element): node is HTMLDetailsElement =>
    node.localName === 'details' && node.namespaceURI === 'http://www.w3.org/1999/xhtml'
    && node.querySelector(':scope > summary') === null
    && (!node.hasAttribute('tabindex') || node.getAttribute('tabindex') === '-1'
      && world.recuedDisclosureFocus?.has(node as HTMLDetailsElement) === true);
  const textInput = (control: Element): control is HTMLInputElement => control.localName === 'input'
    && /^(?:text|search|tel|url|email|password|number)$/.test((control as HTMLInputElement).type);
  const focusControl = (control: HTMLElement | SVGElement, selectInput = false) => {
    if (selectInput && textInput(control)) {
      // Chromium resets text-input selection on sequential and access-key
      // focus. Set the cached range first so focus handlers see the selection.
      if (control.selectionStart === null) control.select();
      else {
        control.setSelectionRange(0, control.value.length);
        control.focus();
      }
      return;
    }
    if (!defaultDisclosure(control) || control.hasAttribute('tabindex')) {
      control.focus();
      return;
    }
    // Chromium retargets the built-in summary's focus to the host. Keep the
    // host focusable for this stop and restore its attribute on departure.
    const disclosures = world.recuedDisclosureFocus ??= new WeakSet();
    const restore = () => {
      if (!disclosures.delete(control)) return;
      control.removeEventListener('blur', restore, true);
      if (control.getAttribute('tabindex') === '-1') control.removeAttribute('tabindex');
    };
    control.setAttribute('tabindex', '-1');
    disclosures.add(control);
    control.addEventListener('blur', restore, { capture: true, once: true });
    try { control.focus(); }
    finally { if (deepFocus(control.ownerDocument) !== control) restore(); }
  };
  const enclosingModal = (node: Element | null): HTMLDialogElement | undefined => {
    for (let at = node; at; at = above(at)) {
      if (at.matches('dialog:modal')) return at as HTMLDialogElement;
    }
  };
  // D-402 slice G (§4 rule 4) — a selector that names several elements presses no key in any of them. Counted as a
  // read shows them, which leaves out what is aria-hidden or not drawn (`page-inspect.ts`): a selector
  // worked out from a read names one of those; of several in the page, the one it shows is the one meant.
  let bySelector: Element | null = null;
  if (ref == null && selector === ':focus') bySelector = deepFocus(document, true);
  else if (ref == null) {
    const all = [...document.querySelectorAll(selector)];
    const shown = all.filter((one) => one.closest('[aria-hidden="true"]') === null && one.checkVisibility({ checkVisibilityCSS: true }));
    if (shown.length > 1 || (shown.length === 0 && all.length > 1)) return { several: shown.length > 1 ? shown.length : all.length };
    bySelector = shown[0] ?? all[0] ?? null;
  }
  const found = ref == null ? bySelector : marked?.byRef.get(ref) ?? null;
  if (ref != null && !found?.isConnected) return { stale: true };
  if (!found) return { missing: true };
  const element = found as HTMLElement;
  if (element.matches(':disabled')) return { not_applied: 'It is disabled, so no key was pressed in it.' };
  if (inertOf(element)) return { not_applied: 'It is in an inactive (inert) part of the page, so no key was pressed in it.' };
  // A field in a frame from this site, or in a web component, takes the key in its own window.
  const doc = element.ownerDocument;
  const beforeUrl = doc.URL;
  const win = (doc.defaultView ?? window) as Window & typeof globalThis;
  const active = selector === ':focus' && ref == null ? element : deepFocus(doc);
  let modal = enclosingModal(active);
  if (!modal && (press.key === 'Escape' || press.key === 'Tab')) {
    const open = doc.querySelectorAll<HTMLDialogElement>('dialog:modal');
    if (open.length > 1) return { not_applied: 'The active dialog has no focused control.' };
    modal = open[0] ?? enclosingModal(element);
  }
  if (modal && enclosingModal(element) !== modal) return { not_applied: 'Use a control in the active dialog.' };
  if (active !== element && typeof element.focus === 'function') focusControl(element);
  if (!element.isConnected || inertOf(element)) return { not_applied: 'The control changed before the key was pressed.' };

  const escapePopover = (): HTMLElement | null | undefined => {
    if (typeof win.HTMLElement?.prototype.hidePopover !== 'function') return undefined;
    const roots = new Set<Document | ShadowRoot>([doc]);
    for (let at: Element | null = element; at; at = above(at)) roots.add(at.getRootNode() as Document | ShadowRoot);
    const open = [...new Set([...roots].flatMap(root => [...root.querySelectorAll<HTMLElement>(':popover-open')]))]
      .filter(popup => popup.ownerDocument === doc && (popup.popover === 'auto' || popup.popover === 'hint') && !inertOf(popup)
        && (modal === undefined || enclosingModal(popup) === modal));
    const hints = open.filter(popup => popup.popover === 'hint');
    const stack = hints.length ? hints : open;
    if (stack.length < 2) return stack[0];
    // The DOM exposes open popovers without their top-layer order. A unique
    // innermost popover is safe to dismiss within the known composed scope.
    const parents = new Set<Element>();
    for (const popup of stack) {
      for (let at = above(popup); at; at = above(at)) parents.add(at);
    }
    const leaves = stack.filter(popup => !parents.has(popup));
    return leaves.length === 1 ? leaves[0]! : null;
  };

  const dispatch = (): PageFieldAnswer | Promise<PageFieldAnswer> => {
    const dismiss = press.key === 'Escape' ? escapePopover() : undefined;
    const disclosure = defaultDisclosure(element) ? element : undefined;
    const tag = element.localName;
    const platform = win.navigator.platform;
    const mac = platform.startsWith('Mac');
    const enter = press.key === 'Enter';
    const primary = mac ? press.metaKey && !press.ctrlKey : press.ctrlKey && !press.metaKey;
    const modifiedLink = enter && !press.altKey && !element.isContentEditable && (tag === 'a' || tag === 'area')
      && (primary || press.shiftKey && !press.ctrlKey && !press.metaKey);
    const linkHref = modifiedLink ? element.getAttribute('href') : null;
    const linkBase = linkHref !== null ? doc.baseURI : undefined;
    const input = element.localName === 'input' ? element as HTMLInputElement : undefined;
    const clock = input?.type === 'time' || input?.type === 'datetime-local' ? input : undefined;
    const timeBeforeKey = clock?.value;
    const calendar = input?.type === 'date' || input?.type === 'month' || input?.type === 'week' ? input : undefined;
    const calendarBeforeKey = calendar?.value;
    const editor = element as HTMLElement & { readonly editContext?: PageEditContext | null };
    const { EditContext, TextUpdateEvent } = win as typeof win & {
      EditContext?: new () => PageEditContext;
      TextUpdateEvent?: new (type: string, init: PageTextUpdate) => Event;
    };
    const context = press.key.length === 1 && !press.altKey && !press.ctrlKey && !press.metaKey
      && typeof EditContext === 'function' && typeof TextUpdateEvent === 'function'
      && editor.editContext instanceof EditContext ? editor.editContext : undefined;
    const contextBeforeKey = context && { text: context.text, start: context.selectionStart, end: context.selectionEnd };
    const segmented = calendar ?? clock;
    const onSegmentPicker = calendar !== undefined && world.recuedCalendarSegments?.get(calendar)?.index === 'picker'
      || clock !== undefined && world.recuedTimeSegments?.get(clock)?.index === 'picker';
    const init: KeyboardEventInit = { key: press.key, code: press.code, keyCode: press.keyCode, which: press.keyCode,
      ctrlKey: press.ctrlKey, metaKey: press.metaKey, altKey: press.altKey, shiftKey: press.shiftKey,
      bubbles: true, cancelable: true, composed: true, view: win };
    const keyboardClick = () => element.dispatchEvent(new win.PointerEvent('click', {
      ...init, button: 0, detail: 0, pointerId: -1,
    }));
    const activateAccessKey = (): boolean => {
      if (press.key.length !== 1 || !press.altKey || press.metaKey || press.ctrlKey !== mac) return false;
      const key = press.key.toLowerCase();
      const matches = () => [...doc.querySelectorAll<HTMLElement>('[accesskey]')]
        .filter(node => node instanceof win.HTMLElement && node.accessKey.toLowerCase() === key);
      const bindings = matches();
      if (bindings.length !== 1) return false;
      const binding = bindings[0]!;
      const recipient = () => binding instanceof win.HTMLLabelElement ? binding.control : binding;
      const target = recipient();
      const available = (control: HTMLElement) => control.isConnected && control.ownerDocument === doc
        && doc.URL === beforeUrl && (expectedUrl == null || location.href === expectedUrl)
        && !doc.documentElement.hasAttribute('data-recued-owner-surface')
        && control.closest('[aria-hidden="true"], [aria-disabled="true"]') === null
        && !inertOf(control) && (modal === undefined || enclosingModal(control) === modal)
        && control.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      if (!target || !available(binding) || !available(target)) return false;
      if (target.matches(':disabled')) return true;
      focusControl(target, true);
      const current = matches();
      if (current.length === 1 && current[0] === binding && recipient() === target
        && available(binding) && available(target) && !target.matches(':disabled')
        && !textInput(target) && !target.matches('textarea, select')) {
        target.dispatchEvent(new win.PointerEvent('click', {
          bubbles: true, cancelable: true, composed: true, view: win, button: 0, detail: 0, pointerId: -1,
        }));
      }
      return true;
    };
    const focusBeforeEnter = enter ? deepFocus(doc) : null;
    const accessKeyActivated = activateAccessKey();
    const down = new win.KeyboardEvent('keydown', init);
    if (accessKeyActivated) down.preventDefault();
    let allowed = element.dispatchEvent(down);
    const focusAfterKeydown = enter ? deepFocus(doc) : null;
    let enterFocusMoved = focusAfterKeydown !== focusBeforeEnter;
    const linkKeepsFocus = linkHref !== null && !enterFocusMoved && focusAfterKeydown === element;
    let keypressAllowed = false;
    // Link activation consumes the modified keydown. Other Enter keypresses
    // go to the control holding focus after the page's keydown handler.
    if (allowed && !linkKeepsFocus && (press.key.length === 1 || enter) && !press.ctrlKey && !press.metaKey) {
      const keypressTarget = enterFocusMoved ? focusAfterKeydown ?? element : element;
      const charCode = enter ? 13 : press.key.charCodeAt(0);
      keypressAllowed = keypressTarget.dispatchEvent(new win.KeyboardEvent('keypress',
        { ...init, charCode, keyCode: charCode, which: charCode }));
      if (enter) {
        allowed = keypressAllowed;
        enterFocusMoved ||= deepFocus(doc) !== focusBeforeEnter;
      }
    }

    const type = tag === 'input' ? (element as HTMLInputElement).type : '';
    // Chromium routes Home, End and the arrows to the native timeline or volume slider.
    const nativeMedia = element.matches('audio[controls], video[controls]');
    const role = (element.getAttribute('role') ?? '').toLowerCase();
    const TOGGLES = ['checkbox', 'radio', 'switch'];
    const field = tag === 'input' && !['button', 'submit', 'reset', 'image', 'checkbox', 'radio', 'file', 'color', 'range'].includes(type);
    const writable = field || tag === 'textarea' || element.isContentEditable;
    const textControl = tag === 'textarea' || textInput(element);
    const nativeLink = (tag === 'a' || tag === 'area') && element.hasAttribute('href');
    const linkScrolls = role === 'link' || nativeLink && role === '';
    const activates = tag === 'button' || tag === 'summary' || disclosure !== undefined || nativeLink
      || (tag === 'input' && ['button', 'submit', 'reset', 'image', 'checkbox', 'radio'].includes(type))
      || ['button', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option', ...TOGGLES].includes(role);
    const toggle = TOGGLES.includes(type) || TOGGLES.includes(role);
    // Chromium uses 7/8 of the viewport with a 40px maximum overlap on macOS.
    const pageStep = (height: number) => Math.max(1, Math.floor(height * 0.875), mac ? height - 40 : 0);
    const scrollFromFocus = (direction: -1 | 1, unit: 'page' | 'line' | 'boundary', axis: 'x' | 'y' | 'block' = 'y') => {
      if (!element.isConnected || inertOf(element) || deepFocus(doc) !== element) return;
      const root = doc.scrollingElement;
      const horizontalFor = (style: CSSStyleDeclaration) => axis === 'x' || axis === 'block' && style.writingMode !== 'horizontal-tb';
      const scroll = (scroller: Element, style: CSSStyleDeclaration) => {
        const horizontal = horizontalFor(style);
        const offset = horizontal ? 'scrollLeft' : 'scrollTop';
        const before = scroller[offset];
        let extent = horizontal ? scroller.clientWidth : scroller.clientHeight;
        if (unit === 'page') {
          const padding = (value: string) => (parseFloat(value) || 0) * (value.endsWith('%') ? extent / 100 : 1);
          const [start, end] = horizontal ? [style.scrollPaddingLeft, style.scrollPaddingRight]
            : [style.scrollPaddingTop, style.scrollPaddingBottom];
          extent = Math.max(0, extent - padding(start) - padding(end));
        }
        // Chromium's line-scroll step is 40 CSS pixels at the default zoom.
        const pixels = unit === 'boundary' ? (horizontal ? scroller.scrollWidth : scroller.scrollHeight)
          : unit === 'line' ? 40 : pageStep(extent);
        const reverse = axis === 'block' && style.writingMode.endsWith('-rl');
        const distance = (reverse ? -direction : direction) * Math.max(1, pixels);
        scroller.scrollBy({ [horizontal ? 'left' : 'top']: distance, behavior: 'instant' });
        return scroller[offset] !== before;
      };
      for (let at: Element | null = element; at !== null && at !== root;) {
        if (modal && enclosingModal(at) !== modal) return;
        const style = win.getComputedStyle(at);
        const horizontal = horizontalFor(style);
        const extent = horizontal ? at.scrollWidth - at.clientWidth : at.scrollHeight - at.clientHeight;
        const overflow = horizontal ? style.overflowX : style.overflowY;
        if (extent > 0 && /^(auto|scroll|overlay)$/.test(overflow)) {
          if (scroll(at, style)) return at;
          const boundary = horizontal ? style.overscrollBehaviorX : style.overscrollBehaviorY;
          if (boundary === 'contain' || boundary === 'none') return;
        }
        at = above(at);
      }
      if (!modal && root && scroll(root, win.getComputedStyle(root))) return root;
    };
    const moveRange = (input: HTMLInputElement, key: string) => {
      if (!input.isConnected || input.matches(':disabled')) return;
      const before = input.value;
      const { appearance, direction, writingMode } = win.getComputedStyle(input);
      const legacyVertical = writingMode === 'horizontal-tb' && appearance === 'slider-vertical';
      const vertical = legacyVertical || writingMode !== 'horizontal-tb';
      const rtl = legacyVertical || direction === 'rtl';
      const sideways = writingMode === 'sideways-lr';
      // Chromium increases toward inline-end and the line-over edge.
      const inlineEnd = vertical ? (rtl !== sideways ? 'ArrowUp' : 'ArrowDown') : (rtl ? 'ArrowLeft' : 'ArrowRight');
      const lineOver = vertical ? (sideways ? 'ArrowLeft' : 'ArrowRight') : 'ArrowUp';
      const increase = key === inlineEnd || key === lineOver || key === 'PageUp';
      const anyStep = input.step.toLowerCase() === 'any';
      if (key.startsWith('Arrow') && !anyStep) {
        input.stepUp(increase ? 1 : -1);
      } else {
        const number = doc.createElement('input');
        number.type = 'number';
        const readNumber = (raw: string, fallback: number) => {
          number.value = raw;
          return Number.isFinite(number.valueAsNumber) ? number.valueAsNumber : fallback;
        };
        const min = readNumber(input.min, 0);
        const max = Math.max(min, readNumber(input.max, 100));
        if (key === 'Home' || key === 'End') {
          input.valueAsNumber = key === 'Home' ? min : max;
        } else {
          const configuredStep = readNumber(input.step, 1);
          const step = anyStep ? max / 100 - min / 100 : configuredStep > 0 ? configuredStep : 1;
          const delta = key.startsWith('Page') ? Math.max(max / 10 - min / 10, step) : step;
          const value = input.valueAsNumber + (increase ? delta : -delta);
          // The browser applies the range's actual clamping and step base.
          input.valueAsNumber = Math.max(min, Math.min(max, value));
        }
      }
      if (input.value !== before) {
        input.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
        input.dispatchEvent(new win.Event('change', { bubbles: true }));
      }
    };
    const moveNumber = (input: HTMLInputElement, key: string) => {
      const usable = () => input.isConnected && input.ownerDocument === doc && doc.URL === beforeUrl
        && (expectedUrl == null || location.href === expectedUrl) && deepFocus(doc) === input
        && !doc.documentElement.hasAttribute('data-recued-owner-surface')
        && (modal === undefined || enclosingModal(input) === modal)
        && input.type === 'number' && !input.readOnly && !inertOf(input)
        && !input.matches(':disabled, [aria-disabled="true"], [aria-readonly="true"]');
      if (!usable()) return;
      const { writingMode } = win.getComputedStyle(input);
      const up = writingMode.endsWith('-rl') ? 'ArrowRight' : writingMode.endsWith('-lr') ? 'ArrowLeft' : 'ArrowUp';
      const down = up === 'ArrowRight' ? 'ArrowLeft' : up === 'ArrowLeft' ? 'ArrowRight' : 'ArrowDown';
      if (key !== up && key !== down) return;
      const direction = key === up ? 1 : -1;
      const before = input.value;
      const constraints = ['min', 'max', 'step', 'value'] as const;
      const authored = constraints.map(name => input.getAttribute(name));
      const number = doc.createElement('input');
      number.type = 'number';
      const bound = (value: string, fallback: number) => {
        number.value = value;
        return Number.isNaN(number.valueAsNumber) ? fallback : number.valueAsNumber;
      };
      const min = bound(input.min, -Infinity);
      const max = bound(input.max, Infinity);
      const anyStep = input.step.toLowerCase() === 'any';
      const offset = (base: string, count: number) => {
        number.step = anyStep ? '1' : input.step;
        number.defaultValue = base;
        number.value = base;
        number.stepUp(count);
        return number.value;
      };
      // The spinner starts an empty field at zero or one step from a bound.
      // Do that arithmetic on a detached control to preserve decimal precision.
      let start = before || '0';
      if (!before) {
        if (Number.isFinite(min)) {
          const nearMin = offset(input.min, -direction);
          if (Number(nearMin) > Number(start)) start = nearMin;
        }
        if (Number.isFinite(max)) {
          const nearMax = offset(input.max, -direction);
          if (Number(nearMax) < Number(start)) start = nearMax;
        }
      }
      const current = Number(start);
      const configure = () => {
        number.min = input.min;
        number.max = input.max;
        number.step = anyStep ? '1' : input.step;
        number.defaultValue = input.defaultValue;
      };
      let next = start;
      if (direction > 0 && current < min) next = String(min);
      else if (direction < 0 && current > max) next = String(max);
      else if (direction > 0 ? current < max : current > min) {
        if (anyStep) {
          // The spinner uses a unit step for "any", while the DOM step methods
          // reject it. Carry the fractional part as the detached step base.
          const candidate = offset(start, direction);
          if (Number(candidate) > max) {
            configure();
            number.value = String(max);
            if (number.validity.stepMismatch) number.stepDown();
            if (number.valueAsNumber >= current) next = number.value;
          } else if (Number(candidate) >= min) {
            next = candidate;
          }
        } else {
          configure();
          number.value = start;
          number.stepUp(direction);
          next = number.value;
        }
      }
      if (next === before || next === '') return;
      if (!input.dispatchEvent(new win.InputEvent('beforeinput', {
        inputType: 'insertText', data: next, bubbles: true, composed: true, cancelable: true,
      })) || !usable() || input.value !== before || constraints.some((name, i) => input.getAttribute(name) !== authored[i])) return;
      input.value = next;
      if (input.value !== before) {
        input.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
        input.dispatchEvent(new win.Event('change', { bubbles: true }));
      }
    };
    const moveRadio = (input: HTMLInputElement, key: string): Element | null => {
      const { name, form } = input;
      if (name === '' || deepFocus(doc) !== input) return null;
      const root = input.getRootNode() as Document | ShadowRoot;
      const groupMember = (radio: HTMLInputElement) => radio.isConnected && radio.type === 'radio'
        && radio.name === name && radio.form === form && radio.getRootNode() === root;
      const available = (radio: HTMLInputElement) => groupMember(radio) && !radio.matches(':disabled')
        && !inertOf(radio) && (modal === undefined || enclosingModal(radio) === modal)
        && radio.checkVisibility({ checkVisibilityCSS: true });
      // Arrow navigation wraps in tree order and can focus radios with tabindex="-1".
      const group = [...root.querySelectorAll<HTMLInputElement>('input[type="radio" i]')].filter(available);
      const from = group.indexOf(input);
      if (from === -1 || group.length <= 1) return null;
      const rtl = win.getComputedStyle(input).direction === 'rtl';
      const reverse = key === 'ArrowUp' || key === (rtl ? 'ArrowRight' : 'ArrowLeft');
      const next = group[(from + (reverse ? -1 : 1) + group.length) % group.length]!;
      next.focus();
      // A focus handler can replace, disable or move a choice before activation.
      if (deepFocus(doc) === next && groupMember(input) && available(next)) next.click();
      return deepFocus(doc);
    };
    const list = tag === 'select' ? element as HTMLSelectElement : undefined;
    const menuList = list !== undefined && !list.multiple && list.size <= 1;
    const listNavigationKey = () => {
      if (!list) return;
      if (/^(?:Home|End|PageUp|PageDown)$/.test(press.key)) return press.key;
      if (!/^Arrow(?:Up|Down|Left|Right)$/.test(press.key)) return;
      if (menuList) return press.key === 'ArrowUp' || press.key === 'ArrowLeft' ? 'ArrowUp' : 'ArrowDown';
      const writingMode = win.getComputedStyle(list).writingMode;
      const next = writingMode.endsWith('-rl') ? 'ArrowLeft'
        : writingMode.endsWith('-lr') ? 'ArrowRight' : 'ArrowDown';
      const previous = next === 'ArrowLeft' ? 'ArrowRight' : next === 'ArrowRight' ? 'ArrowLeft' : 'ArrowUp';
      if (press.key === next) return 'ArrowDown';
      if (press.key === previous) return 'ArrowUp';
    };
    const listKey = listNavigationKey();
    const moveListbox = (list: HTMLSelectElement, mode: 'select' | 'move' | 'toggle' | 'all', modified = false) => {
      if (!list.multiple && (mode === 'all' || list.size <= 1)) return;
      const options = [...list.options];
      const selected = [...list.selectedOptions];
      const selectable = options.filter(option => !option.matches(':disabled')
        && option.checkVisibility({ checkVisibilityCSS: true }));
      const available = new Set(selectable);
      const states = world.recuedListboxSelection ??= new WeakMap();
      const previous = states.get(list);
      const saved = previous && previous.selected.length === selected.length
        && selected.every((option, index) => previous.selected[index] === option)
        && options.includes(previous.anchor) && options.includes(previous.head) ? previous : undefined;
      const pageKey = press.key === 'PageDown' || press.key === 'PageUp';
      const current = saved?.head ?? (press.key === 'PageDown' ? selected.at(-1) : selected[0]);
      let head: HTMLOptionElement | undefined;
      if (mode === 'all') {
        head = selectable.at(-1);
      } else if (mode === 'toggle') {
        if (!list.multiple || !modified && !saved?.nonContiguous || !current || !available.has(current)) return;
        head = current;
      } else if (pageKey) {
        // Chromium counts optgroup labels, separators, and disabled rows in
        // the page distance, then scans for an enabled option.
        const rows = [...list.querySelectorAll('option, optgroup, hr')].filter(row => row.closest('select') === list);
        const direction = press.key === 'PageDown' ? 1 : -1;
        const start = current === undefined ? -1 : rows.indexOf(current);
        const target = start + direction * ((list.size || 4) - 1);
        for (let index = direction === 1 ? 1 : rows.length - 2; index >= 0 && index < rows.length; index += direction) {
          const option = rows[index] as HTMLOptionElement;
          if (!available.has(option)) continue;
          head = option;
          if (direction * (index - target) >= 0) break;
        }
      } else {
        const from = current === undefined ? -1 : options.indexOf(current);
        const boundary = press.key === 'Home' || press.key === 'End';
        const backwards = listKey === 'ArrowUp' || press.key === 'End';
        const ahead = boundary ? options.slice()
          : backwards ? options.slice(0, from === -1 ? options.length : from) : options.slice(from + 1);
        if (backwards) ahead.reverse();
        head = ahead.find(option => available.has(option));
      }
      if (!head) return;
      const extend = list.multiple && press.shiftKey;
      const anchor = mode === 'all' ? selectable[0] ?? head
        : mode === 'move' || extend ? saved?.anchor ?? selected[0] ?? head : head;
      // A Shift range after Select All restores the selections that preceded that anchor.
      const rangeBase = mode === 'all' ? new Set(selected) : extend || mode === 'move' ? saved?.rangeBase : undefined;
      if (!previous) {
        const watch = new win.AbortController();
        const forget = (event: Event) => {
          if (!event.isTrusted) return;
          states.delete(list);
          watch.abort();
        };
        for (const type of ['blur', 'pointerdown', 'keydown']) {
          list.addEventListener(type, forget, { capture: true, signal: watch.signal });
        }
      }
      if (mode === 'toggle') head.selected = !head.selected;
      else if (mode !== 'move') {
        const headIndex = options.indexOf(head);
        if (!list.multiple) list.selectedIndex = headIndex;
        else {
          const anchorIndex = options.indexOf(anchor);
          const start = Math.min(anchorIndex, headIndex), end = Math.max(anchorIndex, headIndex);
          for (let i = 0; i < options.length; i++) {
            const option = options[i]!;
            if (available.has(option)) option.selected = i >= start && i <= end || rangeBase?.has(option) === true;
          }
        }
      }
      const updated = [...list.selectedOptions];
      states.set(list, { anchor, head, selected: updated, rangeBase,
        ...(mode === 'move' || mode === 'toggle' ? { nonContiguous: true as const } : {}) });
      if (pageKey) {
        const top = list.getBoundingClientRect().top + list.clientTop;
        const { top: optionTop, bottom: optionBottom } = head.getBoundingClientRect();
        if (optionTop < top) list.scrollTop += optionTop - top;
        else if (optionBottom > top + list.clientHeight) list.scrollTop += optionBottom - top - list.clientHeight;
      } else if (mode === 'move') head.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (updated.length !== selected.length || updated.some((option, index) => option !== selected[index])) {
        list.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
        list.dispatchEvent(new win.Event('change', { bubbles: true }));
      }
    };
    const typeAhead = (list: HTMLSelectElement) => {
      const menuList = !list.multiple && list.size <= 1;
      if (menuList && win.CSS.supports('selector(:open)') && list.matches(':open')) return;
      const states = world.recuedListboxTypeahead ??= new WeakMap();
      const last = states.get(list);
      const now = win.performance.now();
      const previous = last && now - last.at <= 1_000 ? last : undefined;
      const buffer = (previous?.buffer ?? '') + press.key;
      const cycling = previous?.repeated === press.key;
      if (!last) list.addEventListener('blur', () => states.delete(list), { once: true });
      states.set(list, { at: now, buffer, ...(cycling || buffer.length === 1 ? { repeated: press.key } : {}) });
      const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
      const prefix = fold(cycling ? press.key : buffer);
      const options = [...list.options];
      // Without a selection Chromium starts from the first list row, which
      // can be an optgroup header preceding the first selectable option.
      const startsAtOption = list.selectedIndex >= 0 || list.querySelector('option, optgroup, hr') === options[0];
      const after = startsAtOption && (cycling || buffer.length === 1);
      const from = Math.max(0, list.selectedIndex) + (after ? 1 : 0);
      const match = [...options.slice(from), ...options.slice(0, from)]
        .find(option => !option.matches(':disabled') && fold(option.label.trimStart()).startsWith(prefix));
      if (!match || menuList && match.index === list.selectedIndex) return;
      list.selectedIndex = match.index;
      const selection = world.recuedListboxSelection;
      if (selection?.has(list)) selection.set(list, { anchor: match, head: match, selected: [...list.selectedOptions] });
      // A closed dropdown commits input and change during the keypress.
      if (menuList) list.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
      list.dispatchEvent(new win.Event('change', { bubbles: true }));
    };
    const moveClosedSelect = (list: HTMLSelectElement, key: string) => {
      if (mac || press.shiftKey || win.CSS.supports('selector(:open)') && list.matches(':open')
        || win.getComputedStyle(list).appearance === 'base-select') return;
      const backward = key === 'ArrowUp' || key === 'PageUp' || key === 'End';
      const rows = [...list.querySelectorAll('option, optgroup, hr')].filter(row => row.closest('select') === list);
      const direction = backward ? -1 : 1;
      const boundary = key === 'Home' || key === 'End';
      const selected = list.selectedOptions[0];
      let index = boundary ? backward ? rows.length - 1 : 0
        : (selected ? rows.indexOf(selected) : -1) + direction;
      // Page navigation counts three rows, including headings and unavailable options.
      let remaining = key === 'PageUp' || key === 'PageDown' ? 3 : 1;
      let next: HTMLOptionElement | undefined;
      for (; index >= 0 && index < rows.length; index += direction) {
        const row = rows[index]!;
        remaining--;
        if (!(row instanceof win.HTMLOptionElement) || row.matches(':disabled') || row.closest('[hidden]')
          || win.getComputedStyle(row).display === 'none') continue;
        const group = row.closest('optgroup');
        if (group && win.getComputedStyle(group).display === 'none') continue;
        next = row;
        if (remaining <= 0) break;
      }
      if (!next || next === selected) return;
      list.selectedIndex = next.index;
      list.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
      list.dispatchEvent(new win.Event('change', { bubbles: true }));
    };
    let sent = false;
    let selected = false;
    let activateOnRelease = false;
    let focusMoved: Element | null = accessKeyActivated ? deepFocus(doc) : null;
    let pickerRefusal: string | undefined;
    let spaceScrolled: Element | undefined;
    const plain = !press.ctrlKey && !press.metaKey && !press.altKey;
    const listModifier = !press.altKey && !press.shiftKey && (mac ? press.metaKey && !press.ctrlKey : press.ctrlKey && !press.metaKey);
    const wordModifier = !press.metaKey && (mac ? press.altKey && !press.ctrlKey : press.ctrlKey && !press.altKey);
    const wordDelete = (press.key === 'Backspace' || press.key === 'Delete') && !press.shiftKey && wordModifier;
    const lineDelete = press.key === 'Backspace' && press.shiftKey && wordModifier
      && /^(?:Linux|CrOS)\b/.test(platform) && !win.navigator.userAgent.includes('Android');
    const deleteBoundary = wordDelete ? 'word' : lineDelete ? 'lineboundary' : undefined;
    const key = press.key.toLowerCase();
    const shortcut = !press.altKey && press.ctrlKey !== press.metaKey;
    const platformShortcut = shortcut && !press.shiftKey && (mac ? press.metaKey : press.ctrlKey);
    const selectAll = platformShortcut && key === 'a';
    const cutByDelete = !mac && plain && press.shiftKey && press.key === 'Delete';
    const clipboard = cutByDelete || platformShortcut && key === 'x' ? 'cut'
      : platformShortcut && key === 'c' ? 'copy' : undefined;
    const undo = shortcut && key === 'z' && !press.shiftKey;
    const redo = shortcut && (mac ? press.metaKey && press.shiftKey && key === 'z'
      : press.ctrlKey && (press.shiftKey ? key === 'z' : key === 'y'));
    const historyCommand = undo ? 'undo' : redo ? 'redo' : undefined;
    const formats = { b: ['bold', 'formatBold'], i: ['italic', 'formatItalic'], u: ['underline', 'formatUnderline'] } as const;
    const format = platformShortcut
      && (key === 'b' || key === 'i' || key === 'u') ? formats[key] : undefined;
    const edit = tag === 'input' || tag === 'textarea' ? element as HTMLInputElement | HTMLTextAreaElement : undefined;
    const currentControl = () => element.isConnected && element.ownerDocument === doc && doc.URL === beforeUrl
      && (expectedUrl == null || location.href === expectedUrl) && !doc.documentElement.hasAttribute('data-recued-owner-surface');
    const focusedControl = () => currentControl() && deepFocus(doc) === element
      && (modal === undefined || enclosingModal(element) === modal)
      && !inertOf(element) && !element.matches(':disabled, [aria-disabled="true"]');
    const focusedEditable = () => focusedControl() && !edit?.readOnly && !element.matches('[aria-readonly="true"]');
    // Read-only controls can extend a selection that is already active.
    // Keep the writable check for any action that changes the value.
    const canExtendSelection = () => focusedEditable()
      || (press.shiftKey && edit?.readOnly === true && edit.selectionStart !== null
        && edit.selectionStart !== edit.selectionEnd && focusedControl());
    let disclosureChanged = false;
    const activateDisclosure = () => {
      const usable = () => disclosure && defaultDisclosure(disclosure) && focusedControl()
        && disclosure.closest('[aria-disabled="true"]') === null
        && disclosure.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      if (!disclosure || !usable()) return;
      const { open } = disclosure;
      const name = disclosure.getAttribute('name');
      const clicked = disclosure.dispatchEvent(new win.PointerEvent('click', {
        ...init, button: 0, detail: 0,
      }));
      if (clicked && usable() && disclosure.open === open && disclosure.getAttribute('name') === name) {
        disclosure.open = !open;
      }
      disclosureChanged = disclosure.open !== open;
      focusMoved = deepFocus(doc);
    };
    const searchOnEnter = allowed && plain && enter && !enterFocusMoved && type === 'search' && focusedControl()
      ? element as HTMLInputElement : undefined;
    const horizontal = press.key === 'ArrowLeft' || press.key === 'ArrowRight';
    const segmentCursor = (field: HTMLInputElement, states: WeakMap<HTMLInputElement, SegmentCursor>,
      layout: string, canStart: boolean): SegmentCursor | undefined => {
      let state = states.get(field);
      if (!state) {
        if (!canStart) return;
        state = { index: 0, value: field.value, layout };
        states.set(field, state);
        const watch = new win.AbortController();
        const stop = (event: Event) => {
          if (event.type === 'blur') {
            states.delete(field);
            watch.abort();
          } else if (event.isTrusted) {
            const current = states.get(field);
            if (current) current.index = null;
          }
        };
        for (const name of ['blur', 'pointerdown', 'keydown']) {
          field.addEventListener(name, stop, { capture: true, signal: watch.signal });
        }
      }
      if (state.index === null || state.value !== field.value || state.layout !== layout) return;
      return state;
    };
    const adjacentSegment = (index: number, count: number, direction: string) => {
      const delta = (press.key === 'ArrowRight') !== (direction === 'rtl') ? 1 : -1;
      return Math.min(count - 1, Math.max(0, index + delta));
    };
    const commitSegment = (field: HTMLInputElement, state: SegmentCursor) => {
      state.value = field.value;
      field.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
      field.dispatchEvent(new win.Event('change', { bubbles: true }));
    };
    const calendarLocale = () => (world as typeof world & { chrome?: { i18n?: { getUILanguage?: () => string } } })
      .chrome?.i18n?.getUILanguage?.() || win.navigator.language;
    const modulo = (value: number, period: number) => ((value % period) + period) % period;
    const dayMilliseconds = 86_400_000;
    const timeCursor = (field: HTMLInputElement, canStart: boolean) => {
      const combined = field.type === 'datetime-local';
      if (!combined && field.type !== 'time') return;
      const draft = combined ? world.recuedTimeSegments?.get(field)?.dateTimeDraft : undefined;
      const time = field.value ? field.valueAsNumber : draft?.time ?? 0;
      const hour = 3_600_000, minute = 60_000, second = 1_000, day = dayMilliseconds;
      const component = (value: number, unit: number, period: number) => Math.floor(modulo(value, period) / unit);
      const parser = doc.createElement('input');
      parser.type = field.type;
      const parse = (raw: string | null) => {
        parser.value = raw ?? '';
        return parser.valueAsNumber;
      };
      const min = parse(field.min), max = parse(field.max);
      const original = parse(field.getAttribute('value'));
      const base = Number.isFinite(min) ? min : Number.isFinite(original) ? original : 0;
      const declaredStep = Math.round(Number(field.step) * second);
      const step = Number.isSafeInteger(declaredStep) && declaredStep > 0 ? declaredStep : minute;
      const sinceMinimum = Number.isFinite(min) ? min : 0;
      const seconds = Boolean(modulo(time, minute) || modulo(sinceMinimum, minute) || step % minute);
      const fractions = seconds && Boolean(modulo(time, second) || modulo(sinceMinimum, second) || step % second);
      const fields = {
        hour: [hour, day], minute: [minute, hour], second: [second, minute],
        fractionalSecond: [1, second], dayPeriod: [12 * hour, day],
      } as const;
      const partNames = new win.Intl.DateTimeFormat(combined ? calendarLocale() : win.navigator.language, {
        ...(combined ? { year: 'numeric', month: 'numeric', day: 'numeric', calendar: 'gregory', timeZone: 'UTC' } : {}),
        hour: 'numeric', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}),
        ...(fractions ? { fractionalSecondDigits: 3 } : {}),
      }).formatToParts(new win.Date(0)).map(part => part.type);
      const validBounds = Number.isFinite(min) && Number.isFinite(max) && min <= max;
      const segments = partNames.flatMap<ClockSegment | { name: CalendarSegment }>(name => {
        if (name === 'year' || name === 'month' || name === 'day') return combined ? [{ name }] : [];
        if (!Object.hasOwn(fields, name)) return [];
        const [unit, period] = fields[name as keyof typeof fields];
        const count = period / unit;
        const bounded = validBounds && Math.floor(min / period) === Math.floor(max / period);
        const low = bounded ? component(min, unit, period) : 0;
        const high = bounded ? component(max, unit, period) : count - 1;
        const value = component(time, unit, period);
        const nativeStep = step % period === 0 ? period : step;
        const interval = period % nativeStep === 0 && nativeStep % unit === 0 ? nativeStep / unit : 1;
        const stepBase = component(base, unit, period);
        return [{ name, unit, low, high, value, interval, stepBase }];
      });
      if (!segments.length) return;
      const states = world.recuedTimeSegments ??= new WeakMap();
      const direction = combined ? 'ltr' : win.getComputedStyle(field).direction;
      const layout = JSON.stringify([field.type, segments.map(segment => segment.name), field.min, field.max, field.step, field.readOnly,
        direction, base]);
      const state = segmentCursor(field, states, layout, canStart);
      if (state?.index == null) return;
      return { state, segments, time, direction };
    };
    const canStartSegmentCursor = (field: HTMLInputElement) =>
      active !== field || !win.navigator.userActivation?.hasBeenActive;
    const moveTimeSegment = (field: HTMLInputElement) => {
      if (field.value !== timeBeforeKey || !focusedEditable()
        || !field.value && !world.recuedTimeSegments?.get(field)?.dateTimeDraft) return;
      const cursor = timeCursor(field, horizontal || canStartSegmentCursor(field));
      if (!cursor || typeof cursor.state.index !== 'number') return;
      const { state, segments, time, direction } = cursor;
      if (horizontal) {
        state.index = adjacentSegment(cursor.state.index, segments.length, direction);
        return;
      }
      const segment = segments[cursor.state.index];
      if (!segment) return;
      if (!('unit' in segment)) {
        updateCalendarPart(field, state, segment.name);
        return;
      }
      const up = press.key === 'ArrowUp';
      const { value, low, high, interval, stepBase, unit } = segment;
      const round = (candidate: number) => stepBase + (up ? Math.ceil : Math.floor)((candidate - stepBase) / interval) * interval;
      let next = round(value + (up ? 1 : -1));
      if (next < low || next > high) next = round(up ? low : high);
      if (next === value || next < low || next > high) return;
      const updated = time + (next - value) * unit;
      if (state.dateTimeDraft) {
        state.dateTimeDraft.time = updated;
        return;
      }
      field.valueAsNumber = updated;
      if (!field.value || field.value === timeBeforeKey) return;
      // A time edit commits the value before input/change and before keyup.
      commitSegment(field, state);
    };
    const pickerTakesTab = (field: HTMLInputElement): boolean => {
      if (field.readOnly) return false;
      const pseudo = '::-webkit-calendar-picker-indicator';
      const root = field.getRootNode() as Document | ShadowRoot;
      const docView = field.ownerDocument.defaultView ?? win;
      const declarations = new Map<string, { important: boolean; hidden: boolean }>();
      // Selector lists can contain commas inside attributes and functions.
      const selectors = (source: string) => {
        const branches: string[] = [];
        let depth = 0, start = 0, quote = '';
        for (let i = 0; i < source.length; i++) {
          const c = source[i];
          if (c === '\\') { i++; continue; }
          if (quote) {
            if (c === quote) quote = '';
          } else if (c === '"' || c === "'") quote = c;
          else if (c === '[' || c === '(') depth++;
          else if (c === ']' || c === ')') depth--;
          else if (c === ',' && depth === 0) {
            branches.push(source.slice(start, i).trim());
            start = i + 1;
          }
        }
        branches.push(source.slice(start).trim());
        return branches;
      };
      const record = (property: string, hidden: boolean, important: boolean) => {
        const seen = declarations.get(property);
        if (!seen || important && !seen.important) declarations.set(property, { important, hidden });
        else if (seen.important === important) seen.hidden &&= hidden;
      };
      const recordStyle = (rule: CSSStyleRule): boolean => {
        if (!rule.selectorText.toLowerCase().includes(pseudo)) return true;
        const { style } = rule;
        const reset = style.getPropertyValue('all');
        if (!reset && !style.display && !style.visibility) return true;
        const branches = selectors(rule.selectorText).filter(branch => branch.toLowerCase().includes(pseudo));
        if (branches.some(branch => !branch.toLowerCase().endsWith(pseudo))) return false;
        if (!branches.some(branch => field.matches(branch.slice(0, -pseudo.length).trim() || '*'))) return true;
        for (const property of ['display', 'visibility']) {
          const value = style.getPropertyValue(property);
          if (value) record(property, property === 'display' ? value === 'none' : /^(?:hidden|collapse)$/.test(value),
            style.getPropertyPriority(property) === 'important');
          if (reset) record(property, false, style.getPropertyPriority('all') === 'important');
        }
        return true;
      };
      let visited = 0;
      const applies = (media: MediaList) => !media.mediaText || docView.matchMedia(media.mediaText).matches;
      const scan = (rules: CSSRuleList, depth: number): boolean => {
        if (depth > 8) return false;
        for (const rule of rules) {
          if (++visited > 4096) return false;
          if (rule.type === CSSRule.IMPORT_RULE) {
            const imported = rule as CSSImportRule;
            if (!applies(imported.media) || imported.supportsText && !CSS.supports(`(${imported.supportsText})`)) continue;
            if (!imported.styleSheet || !scanSheet(imported.styleSheet, depth + 1)) return false;
          } else if (rule.type === CSSRule.MEDIA_RULE) {
            const media = rule as CSSMediaRule;
            if (applies(media.media) && !scan(media.cssRules, depth + 1)) return false;
          } else if (rule.type === CSSRule.SUPPORTS_RULE) {
            const supports = rule as CSSSupportsRule;
            if (CSS.supports(supports.conditionText) && !scan(supports.cssRules, depth + 1)) return false;
          } else if (typeof CSSLayerBlockRule === 'function' && rule instanceof CSSLayerBlockRule) {
            if (!scan(rule.cssRules, depth + 1)) return false;
          } else {
            if (rule.type === CSSRule.STYLE_RULE && !recordStyle(rule as CSSStyleRule)) return false;
            if ('cssRules' in rule && (rule as CSSGroupingRule).cssRules.length
              && rule.cssText.toLowerCase().includes(pseudo)) return false;
          }
        }
        return true;
      };
      const scanSheet = (sheet: CSSStyleSheet, depth: number) =>
        sheet.disabled || !applies(sheet.media) || scan(sheet.cssRules, depth);
      try {
        for (const sheet of [...root.styleSheets, ...root.adoptedStyleSheets]) if (!scanSheet(sheet, 0)) return true;
      } catch {
        // An unreadable stylesheet can override the indicator's appearance.
        return true;
      }
      // Conflicting declarations at the same importance need the UA cascade.
      return ![...declarations.values()].some(rule => rule.hidden);
    };
    const calendarCursor = (field: HTMLInputElement, canStart: boolean) => {
      if (field.type !== 'date' && field.type !== 'month' && field.type !== 'week') return;
      const hasDay = field.type === 'date';
      let segments: CalendarSegment[];
      if (field.type === 'week') {
        // Chromium's IDS_FORM_INPUT_WEEK_TEMPLATE supplies the segment order.
        const yearFirst = /^(?:ja|ko|lt|zh)(?:-|$)/i.test(calendarLocale());
        segments = yearFirst ? ['year', 'week'] : ['week', 'year'];
      } else {
        segments = new win.Intl.DateTimeFormat(calendarLocale(), {
          year: 'numeric', month: 'numeric', ...(hasDay ? { day: 'numeric' } : {}), calendar: 'gregory', timeZone: 'UTC',
        }).formatToParts(new win.Date(0)).map(part => part.type)
          .filter(name => name === 'year' || name === 'month' || name === 'day');
      }
      if (segments.length !== (hasDay ? 3 : 2)) return;
      const states = world.recuedCalendarSegments ??= new WeakMap();
      const layout = JSON.stringify([field.type, segments, field.min, field.max, field.readOnly]);
      const state = segmentCursor(field, states, layout, canStart);
      if (state?.index == null) return;
      return { state, segments };
    };
    const cursorOf = (field: HTMLInputElement, canStart: boolean) =>
      field.type === 'time' || field.type === 'datetime-local' ? timeCursor(field, canStart) : calendarCursor(field, canStart);
    const tabWithinSegments = (field: HTMLInputElement): boolean => {
      if (field.value !== (field === calendar ? calendarBeforeKey : timeBeforeKey) || !focusedControl()) return false;
      // A prior trusted gesture may have already moved the native segment focus.
      const cursor = cursorOf(field, canStartSegmentCursor(field));
      if (!cursor || cursor.state.index == null) return false;
      const count = cursor.segments.length;
      const index = cursor.state.index === 'picker' ? count : cursor.state.index;
      const next = index + (press.shiftKey ? -1 : 1);
      if (next < 0 || next > count || next === count && !pickerTakesTab(field)) return false;
      cursor.state.index = next === count ? 'picker' : next;
      delete cursor.state.dateDigits;
      return true;
    };
    const editCalendarSegment = (field: HTMLInputElement, digit?: string) => {
      if (field.value !== calendarBeforeKey || !focusedEditable()) return;
      const known = world.recuedCalendarSegments?.get(field);
      if (digit === undefined && !field.value && !known?.weekDraft && !known?.dateDraft) return;
      const cursor = calendarCursor(field, canStartSegmentCursor(field));
      if (!cursor || typeof cursor.state.index !== 'number') return;
      const { state, segments } = cursor;
      const index = cursor.state.index;
      const segment = segments[index];
      if (!segment) return;
      if (horizontal) {
        state.index = adjacentSegment(index, segments.length, 'ltr');
        if (state.index !== index) delete state.dateDigits;
        return;
      }
      if (updateCalendarPart(field, state, segment, digit) && index + 1 < segments.length) {
        state.index = index + 1;
        delete state.dateDigits;
      }
    };
    const updateCalendarPart = (field: HTMLInputElement, state: SegmentCursor, segment: CalendarSegment, digit?: string) => {
      const isWeek = field.type === 'week';
      const combined = field.type === 'datetime-local';
      const partsOf = (value: string) => {
        const [year, number, day = 1] = value.split('T', 1)[0]!.split(isWeek ? '-W' : '-').map(Number);
        return { year: year!, month: isWeek ? 1 : number!, day, week: isWeek ? number! : 1 };
      };
      const parser = doc.createElement('input');
      parser.type = field.type;
      const bound = (value: string) => {
        parser.value = value;
        return parser.value ? partsOf(parser.value) : undefined;
      };
      const min = bound(field.min), max = bound(field.max);
      const order = ({ year, month, day, week }: ReturnType<typeof partsOf>) =>
        year * 10_000 + (isWeek ? week : month) * 100 + day;
      if (digit === undefined && min && max && order(min) > order(max)) return false;
      const sameYear = min !== undefined && max !== undefined && min.year === max.year;
      const sameMonth = sameYear && min.month === max.month;
      const limits = {
        year: [min?.year ?? 1, max?.year ?? 275760],
        month: sameYear ? [min.month, max.month] : [1, 12],
        day: sameMonth ? [min.day, max.day] : [1, 31],
        week: sameYear ? [min.week, max.week] : [1, 53],
      } as const;
      const [low, high] = limits[segment];
      const draft = state.dateTimeDraft;
      const current = draft?.date ?? field.value;
      const parts = current ? partsOf(current) : { year: 0, month: 0, day: 0, week: 0 };
      Object.assign(parts, state.weekDraft, state.dateDraft);
      let advance = false;
      if (digit === undefined) {
        delete state.dateDigits;
        const up = press.key === 'ArrowUp';
        const next = parts[segment] + (up ? 1 : -1);
        parts[segment] = !parts[segment] || next < low || next > high ? up ? low : high : next;
      } else {
        // The date component's own range controls typing and advance. The
        // form validates the resulting date against its declared min/max.
        const hardMaximum = { year: 275760, month: 12, day: 31, week: 53 }[segment];
        const width = Math.max(segment === 'year' ? 4 : 2, String(high).length);
        const digits = ((state.dateDigits ?? '') + digit).slice(-width);
        state.dateDigits = digits;
        const number = Number(digits);
        parts[segment] = Math.min(number, hardMaximum);
        advance = digits.length === width || number * 10 > hardMaximum;
      }
      const value = [String(parts.year).padStart(4, '0'),
        (isWeek ? 'W' : '') + String(isWeek ? parts.week : parts.month).padStart(2, '0')];
      if (field.type === 'date' || combined) value.push(String(parts.day).padStart(2, '0'));
      const date = value.join('-');
      const clock = draft ? new win.Date(draft.time).toISOString().slice(10, -1)
        : combined ? field.value.slice(field.value.indexOf('T')) : '';
      parser.value = date + clock;
      if (isWeek) {
        // The week editor can hold week 53 in a 52-week year. Its public
        // value is empty until another segment edit makes the pair valid.
        if (parser.value) delete state.weekDraft;
        else state.weekDraft = { year: parts.year, week: parts.week };
      } else if (combined) {
        // The calendar segments may temporarily form an invalid date.
        // Preserve the draft only for this focused edit while value is empty.
        if (parser.value) delete state.dateTimeDraft;
        else state.dateTimeDraft = { date, time: draft?.time ?? modulo(field.valueAsNumber, dayMilliseconds) };
      } else if (field.type === 'date' && (digit !== undefined || state.dateDraft)) {
        // Zero placeholders and invalid combinations can be completed by a
        // later digit. Keep them in this focus session while value is empty.
        if (parser.value) delete state.dateDraft;
        else state.dateDraft = { year: parts.year, month: parts.month, day: parts.day };
      } else if (!parser.value) return false;
      if (parser.value !== field.value) {
        field.value = parser.value;
        commitSegment(field, state);
      }
      return advance;
    };
    const extendByPage = (field: HTMLTextAreaElement, direction: 'forward' | 'backward') => {
      const style = win.getComputedStyle(field);
      if (style.writingMode !== 'horizontal-tb') return false;
      let lineHeight = Number.parseFloat(style.lineHeight);
      if (style.lineHeight === 'normal') {
        const context = new win.OffscreenCanvas(1, 1).getContext('2d');
        if (!context) return false;
        context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const metrics = context.measureText('M');
        lineHeight = metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent;
      }
      if (!Number.isFinite(lineHeight) || lineHeight <= 0) return false;
      const viewport = doc.documentElement.clientHeight || win.innerHeight;
      const distance = pageStep(Math.min(field.clientHeight, viewport));
      const lines = Math.min(1024, Math.floor(distance / lineHeight));
      const selection = doc.getSelection();
      if (!selection || lines === 0) return false;
      const { selectionStart: start, selectionEnd: end, selectionDirection: savedDirection } = field;
      const [anchor, focus] = savedDirection === 'backward' ? [end, start] : [start, end];
      // Move a caret through visual lines before extending the range. Stepwise
      // extension can skip wrapped lines when the selection crosses its anchor.
      if (start !== end) field.setSelectionRange(focus, focus);
      for (let index = 0; index < lines && focusedEditable(); index++) {
        const offset = field.selectionStart;
        selection.modify('move', direction, 'line');
        if (field.selectionStart === offset) break;
      }
      if (!focusedEditable()) return false;
      const next = field.selectionStart;
      if (next === focus) {
        if (start !== end) field.setSelectionRange(start, end, savedDirection);
        return false;
      }
      field.setSelectionRange(Math.min(anchor, next), Math.max(anchor, next), next < anchor ? 'backward' : 'forward');
      return true;
    };
    const editingSelection = () => {
      const root = element.getRootNode() as Document | (ShadowRoot & { getSelection?: () => Selection | null });
      return root.getSelection?.() ?? win.getSelection();
    };
    const selectionInEditor = (selection: Selection | null) => selection?.rangeCount === 1
      && element.contains(selection.anchorNode) && element.contains(selection.focusNode);
    const moveSelection = (direction: 'backward' | 'forward' | 'left' | 'right',
      granularity: 'character' | 'word' | 'line' | 'paragraph' | 'lineboundary' | 'documentboundary') => {
      const selection = edit ? doc.getSelection() : editingSelection();
      if (!selection || !edit && !selectionInEditor(selection)) return false;
      const alter = press.shiftKey ? 'extend' : 'move';
      if (!press.shiftKey || edit || !selection.isCollapsed) {
        selection.modify(alter, direction, granularity);
        return press.shiftKey;
      }
      const { focusNode: node, focusOffset: offset } = selection;
      if (!node) return false;
      // Selection.modify supplies Chromium's visual boundary. Restore the
      // original caret before offering the page its veto of a new range.
      selection.modify('extend', direction, granularity);
      const expands = !selection.isCollapsed && selectionInEditor(selection);
      selection.collapse(node, offset);
      if (!expands || !node.dispatchEvent(new win.Event('selectstart', { bubbles: true, cancelable: true }))
        || !focusedEditable() || !selectionInEditor(selection) || !selection.isCollapsed
        || selection.focusNode !== node || selection.focusOffset !== offset) return false;
      selection.modify('extend', direction, granularity);
      return true;
    };
    const insertKeyEdit = (inputType: 'insertText' | 'insertLineBreak' | 'insertParagraph', text?: string) => {
      if (!focusedEditable()) return;
      const mode = element.contentEditable;
      const originalType = edit?.type;
      const selection = edit ? null : editingSelection();
      if (!edit && !selectionInEditor(selection)) return;
      const targetRanges = selection && mode !== 'plaintext-only'
        ? [new win.StaticRange(selection.getRangeAt(0))] : [];
      // The editing command applies Chromium's caret and length rules and emits
      // input. Give the page a chance to cancel the edit before running it.
      const accepted = element.dispatchEvent(new win.InputEvent('beforeinput', {
        inputType, data: text ?? null, targetRanges, bubbles: true, composed: true, cancelable: true,
      }));
      if (accepted && focusedEditable() && (edit ? edit.type === originalType
        : element.isContentEditable && element.contentEditable === mode && selectionInEditor(selection))) {
        doc.execCommand(inputType, false, text);
      }
      focusMoved = deepFocus(doc);
    };
    const insertContextText = (text: string) => {
      if (!context || !contextBeforeKey || !TextUpdateEvent) return;
      const { text: previous, start, end } = contextBeforeKey;
      const attached = () => focusedEditable() && editor.editContext === context;
      const current = () => attached() && context.text === previous
        && context.selectionStart === start && context.selectionEnd === end;
      const updateRangeStart = Math.min(start, end);
      const updateRangeEnd = Math.max(start, end);
      if (updateRangeEnd > previous.length || !current()) return;
      const accepted = element.dispatchEvent(new win.InputEvent('beforeinput', {
        inputType: 'insertText', data: text, bubbles: true, composed: true, cancelable: true,
      }));
      focusMoved = deepFocus(doc);
      if (!accepted || !current()) return;
      const next = previous.slice(0, updateRangeStart) + text + previous.slice(updateRangeEnd);
      const caret = updateRangeStart + text.length;
      context.updateText(updateRangeStart, updateRangeEnd, text);
      if (!attached() || context.text !== next) return;
      context.updateSelection(caret, caret);
      if (!attached() || context.text !== next || context.selectionStart !== caret || context.selectionEnd !== caret) return;
      context.dispatchEvent(new TextUpdateEvent('textupdate', {
        text, updateRangeStart, updateRangeEnd, selectionStart: caret, selectionEnd: caret,
      }));
      focusMoved = deepFocus(doc);
    };
    const allowTextDeletion = (control: HTMLInputElement | HTMLTextAreaElement, inputType: string) => {
      const { selectionStart: start, selectionEnd: end, selectionDirection: direction, value } = control;
      const originalType = control.type;
      return control.dispatchEvent(new win.InputEvent('beforeinput', {
        inputType, bubbles: true, composed: true, cancelable: true,
      })) && focusedEditable() && control.type === originalType && control.value === value
        && control.selectionStart === start && control.selectionEnd === end && control.selectionDirection === direction;
    };
    const editorDeletionRange = (inputType: string, backward: boolean,
      granularity: 'word' | 'lineboundary' | 'character' = 'character') => {
      const selection = editingSelection();
      if (selection?.rangeCount !== 1) return;
      const selectedRange = selection.getRangeAt(0);
      if (!element.contains(selectedRange.commonAncestorContainer)) return;
      const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
      if (!anchorNode || !focusNode) return;
      const mode = element.contentEditable;
      let affected = selectedRange.cloneRange();
      if (affected.collapsed) {
        // Use Chromium's editing boundary across adjacent text and blocks, then
        // restore the caret before the editor sees beforeinput.
        selection.modify('extend', backward ? 'backward' : 'forward', granularity);
        if (selection.rangeCount === 1) affected = selection.getRangeAt(0).cloneRange();
        selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
      }
      if (!element.contains(affected.commonAncestorContainer) || !focusedEditable()) return;
      const range = new win.StaticRange(affected);
      const text = affected.toString();
      const accepted = element.dispatchEvent(new win.InputEvent('beforeinput', {
        inputType, targetRanges: mode === 'plaintext-only' ? [] : [range],
        bubbles: true, composed: true, cancelable: true,
      })) && focusedEditable() && element.isContentEditable && element.contentEditable === mode
        && selection.rangeCount === 1 && selection.anchorNode === anchorNode && selection.anchorOffset === anchorOffset
        && selection.focusNode === focusNode && selection.focusOffset === focusOffset
        && affected.startContainer === range.startContainer && affected.startOffset === range.startOffset
        && affected.endContainer === range.endContainer && affected.endOffset === range.endOffset && affected.toString() === text;
      if (accepted) return affected;
    };
    const deferTextChange = (control: HTMLInputElement | HTMLTextAreaElement) => {
      const changes = world.recuedDeferredTextChanges ??= new WeakSet();
      if (changes.has(control)) return;
      changes.add(control);
      const { value, type } = control;
      const watch = new win.AbortController();
      const clear = () => {
        changes.delete(control);
        watch.abort();
      };
      const options = { capture: true, signal: watch.signal };
      // A later native edit can commit on its own before blur.
      control.addEventListener('change', clear, options);
      control.addEventListener('blur', () => {
        clear();
        if (currentControl() && control.type === type && control.value !== value) {
          control.dispatchEvent(new win.Event('change', { bubbles: true }));
        }
      }, options);
    };
    const deleteSpanWithHistory = (inputType: string, backward: boolean, afterInput?: () => void) => {
      const ordinaryType = backward ? 'deleteContentBackward' : 'deleteContentForward';
      const normalizeInput = (event: Event) => {
        if (!(event instanceof win.InputEvent) || !event.isTrusted || event.inputType !== ordinaryType
          || event.composedPath()[0] !== element) return;
        // The native command adds an undo step. The page sees the boundary edit
        // that produced it when it handles the corresponding input event.
        event.stopImmediatePropagation();
        element.dispatchEvent(new win.InputEvent('input', { inputType, bubbles: true, composed: true }));
        afterInput?.();
      };
      const root = element.getRootNode();
      win.addEventListener('input', normalizeInput, true);
      if (root !== doc) root.addEventListener('input', normalizeInput, true);
      try { doc.execCommand(backward ? 'delete' : 'forwardDelete'); }
      finally {
        win.removeEventListener('input', normalizeInput, true);
        if (root !== doc) root.removeEventListener('input', normalizeInput, true);
      }
    };
    const boundaryInputType = (granularity: 'word' | 'lineboundary', collapsed: boolean, backward: boolean) =>
      (collapsed ? granularity === 'word' ? 'deleteWord' : 'deleteSoftLine' : 'deleteContent')
        + (backward ? 'Backward' : 'Forward');
    const deleteTextBoundary = (control: HTMLInputElement | HTMLTextAreaElement, backward: boolean,
      granularity: 'word' | 'lineboundary') => {
      const { selectionStart: start, selectionEnd: end, selectionDirection: direction } = control;
      if (start === null || end === null || granularity === 'word' && backward && end === 0) return;
      const length = control.value.length;
      const type = control.type;
      const inputType = boundaryInputType(granularity, start === end, backward);
      if (!allowTextDeletion(control, inputType)) return;
      if (start !== end) {
        doc.execCommand(backward ? 'delete' : 'forwardDelete');
        return;
      }
      // Use Chromium's visual boundary and let its native editor delete the span.
      const selection = doc.getSelection();
      if (!selection) return;
      selection.modify('extend', backward ? 'backward' : 'forward', granularity);
      const { selectionStart: from, selectionEnd: to } = control;
      if (from === null || to === null || (backward ? from >= start || to !== end : from !== start || to <= end)) {
        if (granularity === 'lineboundary' && start > 0 && from === start && to === end && focusedEditable()) {
          // A line-start caret deletes the preceding character, as in Chromium.
          deferTextChange(control);
          deleteSpanWithHistory(inputType, backward);
          return;
        }
        control.setSelectionRange(start, end, direction ?? undefined);
        return;
      }
      deferTextChange(control);
      deleteSpanWithHistory(inputType, backward, () => {
        if (!focusedEditable() || control.type !== type || control.value.length !== length - (to - from)
          || control.selectionStart !== from || control.selectionEnd !== from) return;
        // Undo of a selected deletion re-selects the deleted span. Restore
        // the caret for the gesture if this is the next edit to unwind.
        control.addEventListener('input', event => {
          if (event.isTrusted && (event as InputEvent).inputType === 'historyUndo'
            && focusedEditable() && control.type === type && control.value.length === length
            && control.selectionStart === from && control.selectionEnd === to) {
            control.setSelectionRange(start, end, direction ?? undefined);
          }
        }, { capture: true, once: true });
      });
    };
    const deleteEditorBoundary = (backward: boolean, granularity: 'word' | 'lineboundary') => {
      const selection = editingSelection();
      if (!selection || !selectionInEditor(selection)) return;
      const collapsed = selection.isCollapsed;
      const inputType = boundaryInputType(granularity, collapsed, backward);
      const range = editorDeletionRange(inputType, backward, granularity);
      if (!range || range.collapsed && granularity === 'word') return;
      if (!collapsed) {
        doc.execCommand(backward ? 'delete' : 'forwardDelete');
        return;
      }
      if (!range.collapsed) {
        selection.setBaseAndExtent(backward ? range.endContainer : range.startContainer,
          backward ? range.endOffset : range.startOffset, backward ? range.startContainer : range.endContainer,
          backward ? range.startOffset : range.endOffset);
      }
      deleteSpanWithHistory(inputType, backward);
    };
    if (allowed && selectAll && focusedControl()) {
      if (tag === 'select') {
        if (!element.matches('[aria-readonly="true"]')) moveListbox(element as HTMLSelectElement, 'all');
      } else if (writable) {
        if (edit) {
          edit.select();
          selected = true;
        } else doc.getSelection()?.selectAllChildren(element);
      } else if (!edit && !editor.editContext) {
        // Chromium selects rendered document text and honors CSS user-select and selectstart.
        doc.execCommand('selectAll');
      }
      focusMoved = deepFocus(doc);
    }
    if (allowed && clipboard && type !== 'password' && (clipboard === 'cut' ? focusedEditable() : focusedControl())) {
      const selection = edit ? null : editingSelection();
      const start = selection && !selection.isCollapsed && selectionInEditor(selection)
        ? selection.getRangeAt(0).startContainer : undefined;
      const target = edit?.selectionStart != null && edit.selectionStart !== edit.selectionEnd ? edit
        : start instanceof win.Element ? start : start?.parentElement;
      if (target) {
        // Deliver the page-owned clipboard event with a scratch payload.
        target.dispatchEvent(new win.ClipboardEvent(clipboard, {
          clipboardData: new win.DataTransfer(), bubbles: true, cancelable: true, composed: true,
        }));
        focusMoved = deepFocus(doc);
      }
    }
    if (allowed && deleteBoundary && (edit || element.isContentEditable) && focusedEditable()) {
      if (edit) deleteTextBoundary(edit, press.key === 'Backspace', deleteBoundary);
      else deleteEditorBoundary(press.key === 'Backspace', deleteBoundary);
      focusMoved = deepFocus(doc);
    }
    if (allowed && wordModifier && (edit ? edit.selectionStart !== null : element.isContentEditable)
      && (press.key === 'ArrowLeft' || press.key === 'ArrowRight') && focusedEditable()
      && win.getComputedStyle(element).writingMode === 'horizontal-tb') {
      // Match the browser's visual word movement, including bidirectional text.
      selected = moveSelection(press.key === 'ArrowLeft' ? 'left' : 'right', 'word');
    }
    const homeOrEnd = press.key === 'Home' || press.key === 'End';
    const controlBoundary = !mac && press.ctrlKey && !press.metaKey && !press.altKey;
    if (allowed && controlBoundary && (press.key === 'ArrowUp' || press.key === 'ArrowDown')
      && (edit ? tag === 'textarea' : element.isContentEditable) && focusedEditable()
      && win.getComputedStyle(element).writingMode === 'horizontal-tb') {
      selected = moveSelection(press.key === 'ArrowUp' ? 'backward' : 'forward', 'paragraph');
    }
    if (allowed && homeOrEnd && (plain || controlBoundary) && canExtendSelection()
      && (edit ? edit.selectionStart !== null : element.isContentEditable)) {
      // Chromium keeps the anchor across visual lines and bidirectional text.
      const boundary = mac || controlBoundary ? 'documentboundary' : 'lineboundary';
      selected = moveSelection(press.key === 'Home' ? 'backward' : 'forward', boundary);
    }
    if (allowed && historyCommand && (tag === 'textarea' || /^(?:text|search|url|tel|email|number)$/.test(type) || element.isContentEditable)) {
      // A canceled shortcut belongs to the page. Editing history belongs to this document.
      if (focusedEditable() && doc.queryCommandEnabled(historyCommand)
        && element.dispatchEvent(new win.InputEvent('beforeinput', {
          inputType: undo ? 'historyUndo' : 'historyRedo', bubbles: true, composed: true, cancelable: true,
        })) && focusedEditable()) {
        doc.execCommand(historyCommand);
        focusMoved = deepFocus(doc);
      }
    }
    if (allowed && format && element.isContentEditable && focusedEditable()) {
      const [command, inputType] = format;
      const mode = element.contentEditable;
      const selection = editingSelection();
      const range = selection?.rangeCount === 1 ? selection.getRangeAt(0) : undefined;
      if (mode !== 'plaintext-only' && range && element.contains(range.commonAncestorContainer)
        && doc.queryCommandEnabled(command)) {
        const target = new win.StaticRange(range);
        const text = range.toString();
        const accepted = element.dispatchEvent(new win.InputEvent('beforeinput', {
          inputType, targetRanges: [target], bubbles: true, composed: true, cancelable: true,
        }));
        const current = selection?.rangeCount === 1 ? selection.getRangeAt(0) : undefined;
        // Follow the editing selection only while the page leaves it in place.
        // The command changes formatting and delivers the native input event.
        if (accepted && focusedEditable() && element.isContentEditable && element.contentEditable === mode && current
          && current.startContainer === target.startContainer && current.startOffset === target.startOffset
          && current.endContainer === target.endContainer && current.endOffset === target.endOffset
          && current.toString() === text) {
          doc.execCommand(command);
        }
        focusMoved = deepFocus(doc);
      }
    }
    if (allowed && listModifier && list && !menuList && focusedEditable()) {
      if (listKey) moveListbox(list, list.multiple ? 'move' : 'select');
      else if (press.key === ' ') moveListbox(list, 'toggle', true);
      focusMoved = deepFocus(doc);
    }
    if (allowed && linkKeepsFocus && focusedControl() && !element.isContentEditable
      && element.getAttribute('href') === linkHref && doc.baseURI === linkBase) {
      // Enter on a link is a keyboard click. Preserve its modifiers so
      // Chromium applies its normal tab disposition and click veto.
      keyboardClick();
      focusMoved = deepFocus(doc);
    }
    if (allowed && list && menuList && press.key === 'ArrowDown'
      && press.altKey && !press.ctrlKey && !press.metaKey && !press.shiftKey && focusedEditable()) {
      // Chromium owns the picker. Use the real API only while this document
      // has transient activation, and require the rendered popup as evidence.
      if (!win.CSS.supports('selector(select:open)')) {
        pickerRefusal = 'This Chromium version does not expose the state of the native dropdown.';
      } else {
        if (list.matches(':open')) return { outputs: { pressed: press.name } };
        if (!win.navigator.userActivation?.isActive) {
          pickerRefusal = 'Opening this native dropdown requires a user gesture in this tab.';
        } else {
          try { win.HTMLSelectElement.prototype.showPicker.call(list); }
          catch { pickerRefusal = 'Chromium blocked the native dropdown from opening in this document.'; }
        }
        if (list.matches(':open')) return { outputs: { pressed: press.name } };
        pickerRefusal ??= 'Chromium did not open the native dropdown.';
      }
    }
    if (allowed && plain) {
      if (press.key === 'F10' && press.shiftKey && focusedControl()) {
        const rect = element.getBoundingClientRect();
        element.dispatchEvent(new win.PointerEvent('contextmenu', {
          bubbles: true, cancelable: true, composed: true, view: win,
          button: -1, pointerId: 1, pointerType: 'mouse',
          clientX: Math.floor(rect.left + rect.width / 2), clientY: Math.floor(rect.top + rect.height / 2),
        }));
        focusMoved = deepFocus(doc);
      } else if (type === 'range' && /^(?:Home|End|Arrow(?:Up|Down|Left|Right)|Page(?:Up|Down))$/.test(press.key)) {
        moveRange(element as HTMLInputElement, press.key);
      } else if (type === 'number' && /^Arrow(?:Up|Down|Left|Right)$/.test(press.key)) {
        if (horizontal && win.getComputedStyle(element).writingMode === 'horizontal-tb' && focusedEditable()) {
          // Chromium moves the editing caret even though number inputs
          // expose no selection offsets through the input element.
          selected = moveSelection(press.key === 'ArrowLeft' ? 'left' : 'right', 'character');
        } else moveNumber(element as HTMLInputElement, press.key);
      } else if (clock && !press.shiftKey && /^Arrow(?:Up|Down|Left|Right)$/.test(press.key)) {
        moveTimeSegment(clock);
      } else if (calendar && !press.shiftKey && /^Arrow(?:Up|Down|Left|Right)$/.test(press.key)) {
        editCalendarSegment(calendar);
      } else if (calendar?.type === 'date' && !press.shiftKey && keypressAllowed && /^[0-9]$/.test(press.key)) {
        editCalendarSegment(calendar, press.key);
        focusMoved = deepFocus(doc);
      } else if (type === 'radio' && /^Arrow(?:Up|Down|Left|Right)$/.test(press.key)) {
        focusMoved = moveRadio(element as HTMLInputElement, press.key);
      } else if (list && listKey && focusedEditable()) {
        if (menuList) moveClosedSelect(list, listKey);
        else moveListbox(list, 'select');
      } else if (tag === 'select' && keypressAllowed && press.key.length === 1 && press.key !== ' ' && focusedEditable()) {
        typeAhead(element as HTMLSelectElement);
        focusMoved = deepFocus(doc);
      } else if (homeOrEnd && !press.shiftKey && !writable && !nativeMedia && tag !== 'select' && focusedControl()) {
        scrollFromFocus(press.key === 'Home' ? -1 : 1, 'boundary');
      } else if ((press.key === 'PageUp' || press.key === 'PageDown') && !press.shiftKey
        && !writable && tag !== 'select' && focusedControl()) {
        scrollFromFocus(press.key === 'PageUp' ? -1 : 1, 'page');
      } else if (/^Arrow(?:Up|Down|Left|Right)$/.test(press.key) && !press.shiftKey
        && !writable && !nativeMedia && tag !== 'select' && focusedControl()) {
        const direction = press.key === 'ArrowUp' || press.key === 'ArrowLeft' ? -1 : 1;
        scrollFromFocus(direction, 'line', horizontal ? 'x' : 'y');
      } else if (tag === 'textarea' && (press.key === 'PageUp' || press.key === 'PageDown')
        && press.shiftKey && focusedEditable()) {
        selected = extendByPage(element as HTMLTextAreaElement, press.key === 'PageUp' ? 'backward' : 'forward');
      } else if ((tag === 'textarea' || element.isContentEditable)
        && (press.key === 'ArrowUp' || press.key === 'ArrowDown') && focusedEditable()) {
        const up = press.key === 'ArrowUp';
        const { writingMode } = win.getComputedStyle(element);
        // In horizontal text Chromium keeps the desired column across lines.
        // macOS uses that navigation mapping even in vertical writing modes.
        if (mac || writingMode === 'horizontal-tb') selected = moveSelection(up ? 'backward' : 'forward', 'line');
        else {
          const towardTop = up !== (writingMode === 'sideways-lr');
          selected = moveSelection(towardTop ? 'left' : 'right', 'character');
        }
      } else if (horizontal && (edit?.selectionStart != null || element.isContentEditable) && canExtendSelection()) {
        const left = press.key === 'ArrowLeft';
        const { writingMode } = win.getComputedStyle(element);
        // Use visual directions for bidi text. Chromium on macOS keeps character
        // movement here, while other platforms move across vertical lines.
        if (mac || writingMode === 'horizontal-tb') {
          selected = moveSelection(left ? 'left' : 'right', 'character');
        } else {
          const nextLine = left === writingMode.endsWith('-rl');
          selected = moveSelection(nextLine ? 'forward' : 'backward', 'line');
        }
      } else if (enter && !enterFocusMoved && linkHref === null && !onSegmentPicker
        && element.isConnected && !element.matches(':disabled') && !inertOf(element)) {
        const blocksImplicitSubmit = (control: Element) => control.localName === 'input'
          && /^(?:text|search|tel|url|email|password|date|month|week|time|datetime-local|number)$/.test((control as HTMLInputElement).type);
        const form = blocksImplicitSubmit(element) ? (element as HTMLInputElement).form : null;
        if (form !== null) {
          // Use tree order and each control's live form owner. form.elements skips image submitters.
          const root = form.getRootNode() as Document | ShadowRoot;
          const controls = [...root.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input')]
            .filter(control => control.form === form);
          const button = controls.find(control => control.type === 'submit' || control.type === 'image');
          if (button !== undefined) {
            if (!button.matches(':disabled') && !inertOf(button)) {
              button.click();
              sent = true;
            }
          } else if (controls.filter(blocksImplicitSubmit).length <= 1) {
            // When there is no submit button, multiple blocking fields leave the form open.
            win.HTMLFormElement.prototype.requestSubmit.call(form);
            sent = true;
          }
        } else if (tag === 'textarea' || element.isContentEditable) {
          const lineBreak = tag === 'textarea' || press.shiftKey || element.contentEditable === 'plaintext-only';
          insertKeyEdit(lineBreak ? 'insertLineBreak' : 'insertParagraph');
        } else if (activates && !toggle) {
          if (disclosure) activateDisclosure();
          else if (press.shiftKey) keyboardClick();
          else if (typeof element.click === 'function') element.click();
          else element.dispatchEvent(new win.MouseEvent('click', { ...init, button: 0 }));
        }
      } else if (press.key.length === 1) {
        const space = press.key === ' ';
        if (context) {
          if (keypressAllowed) insertContextText(press.key);
        } else if (space && tag === 'select' && keypressAllowed && !press.shiftKey && focusedEditable()) {
          moveListbox(element as HTMLSelectElement, 'toggle');
          focusMoved = deepFocus(doc);
        } else if (space && !writable
          && (linkScrolls || !activates && !nativeMedia && tag !== 'input' && tag !== 'select')) {
          if (keypressAllowed && focusedControl()) spaceScrolled = scrollFromFocus(press.shiftKey ? -1 : 1, 'page', 'block');
        } else if (space && activates && typeof element.click === 'function') activateOnRelease = focusedControl();
        else if (keypressAllowed && (textControl || element.isContentEditable)) insertKeyEdit('insertText', press.key);
      } else if (press.key === 'Escape') {
        const search = type === 'search' ? element as HTMLInputElement : undefined;
        if (search?.value && !search.readOnly && !search.matches(':disabled, [aria-disabled="true"], [aria-readonly="true"]')) {
          const sameControl = () => currentControl() && search.type === 'search';
          if (sameControl() && deepFocus(doc) === search && !inertOf(search)
            && (modal === undefined || enclosingModal(search) === modal)) {
            // A native search clear commits its change when the field blurs.
            deferTextChange(search);
            search.value = '';
            search.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
            if (sameControl()) search.dispatchEvent(new win.Event('search', { bubbles: true }));
          }
        } else if (dismiss !== undefined) {
          if (dismiss && doc.URL === beforeUrl && (expectedUrl == null || location.href === expectedUrl)
            && !doc.documentElement.hasAttribute('data-recued-owner-surface') && escapePopover() === dismiss) {
            dismiss.hidePopover();
            focusMoved = deepFocus(doc);
          }
        } else {
          const dialog = modal ?? (element.closest('dialog[open]') as HTMLDialogElement | null);
          const closePolicy = (dialog as (HTMLDialogElement & { closedBy?: string }) | null)?.closedBy;
          // Older Chromium versions lack closedBy. Their default Escape target is a modal dialog.
          if (dialog?.open && (closePolicy === 'closerequest' || closePolicy === 'any' || closePolicy === undefined
            && dialog.matches(':modal') && dialog.getAttribute('closedby')?.toLowerCase() !== 'none')) {
            if (typeof dialog.requestClose === 'function') dialog.requestClose();
            else if (dialog.dispatchEvent(new win.Event('cancel', { cancelable: true }))) dialog.close();
          }
        }
      } else if (press.key === 'Tab' && segmented && tabWithinSegments(segmented)) {
        focusMoved = segmented;
      } else if (press.key === 'Tab') {
        const from = deepFocus(doc, true) ?? element;
        const tabModal = (node: Element): HTMLDialogElement | undefined => {
          for (let at: Element | null = node; at;) {
            const dialog = enclosingModal(at);
            if (dialog) return dialog;
            const owner: Element | null | undefined = at.ownerDocument === document
              ? null : at.ownerDocument.defaultView?.frameElement;
            at = owner && frameDocument(owner) === at.ownerDocument ? owner : null;
          }
        };
        const within = tabModal(from) ?? modal;
        const controls = 'a[href], area[href], button, input, select, textarea, summary, iframe, '
          + '[tabindex], [contenteditable]:not([contenteditable="false"])';
        type Control = HTMLElement | SVGElement;
        type Stop = { control: Control; order: number; focusable: boolean; origin: boolean;
          nested?: Iterable<Element>; reading?: readonly Element[]; popup?: Element; frame: boolean };
        const popoversOf = (node: Element) =>
          (node.ownerDocument.defaultView as (Window & PageInteractionWorld) | null)?.recuedPopovers;
        const popupOf = (invoker: Element): Element | undefined => {
          const seen = popoversOf(invoker);
          const popup = seen?.byInvoker.get(invoker)?.deref();
          if (popup?.isConnected && popup.ownerDocument === invoker.ownerDocument && popup.matches(':popover-open')
            && seen?.byPopover.get(popup)?.deref() === invoker && !popup.contains(invoker)) return popup;
        };
        const css = (node: Element) => (node.ownerDocument.defaultView ?? win).getComputedStyle(node);
        const eligible = (node: Element) => !node.matches(':disabled, input[type="hidden"]') && !inertOf(node)
          && (within === undefined || tabModal(node) === within) && node.checkVisibility({ checkVisibilityCSS: true });
        const chromiumMajor = /(?:Chrome|Chromium)\/(\d+)/.exec(win.navigator.userAgent)?.[1];
        // Chrome 132 enabled implicit scroller stops by default.
        const implicitScrollers = chromiumMajor === undefined || Number(chromiumMajor) >= 132;
        const scrollable = (node: Element): boolean => {
          if (!implicitScrollers || node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || node.hasAttribute('tabindex')
            || node === node.ownerDocument.scrollingElement || node === node.ownerDocument.body) return false;
          const horizontal = node.scrollWidth > node.clientWidth;
          const vertical = node.scrollHeight > node.clientHeight;
          if (!horizontal && !vertical) return false;
          const style = css(node);
          const userScroll = /^(?:auto|scroll|overlay)$/;
          return horizontal && userScroll.test(style.overflowX) || vertical && userScroll.test(style.overflowY);
        };
        const composedChildren = (node: Element): Element[] => {
          if (node.localName === 'slot') {
            const assigned = (node as HTMLSlotElement).assignedNodes();
            if (assigned.length) return assigned.filter((child): child is Element => child.nodeType === Node.ELEMENT_NODE);
          }
          return [...(shadowOf(node) ?? node).children];
        };
        const hasFocusableDescendant = (node: Element): boolean => {
          const pending = composedChildren(node);
          while (pending.length) {
            const child = pending.pop()!;
            if (child.hasAttribute('inert')) continue;
            const regular = (defaultDisclosure(child) || (child as Control).tabIndex >= 0 && child.matches(controls))
              && !shadowOf(child)?.delegatesFocus;
            // A nested scroll container contributes either its own stop or
            // the focusable descendant that takes its place.
            if ((regular || scrollable(child)) && eligible(child)) return true;
            for (const part of composedChildren(child)) pending.push(part);
          }
          return false;
        };
        const readingItems = (node: Element, children: Iterable<Element>): Element[] | undefined => {
          const style = css(node);
          const flow = style.getPropertyValue('reading-flow');
          const flex = (flow === 'flex-visual' || flow === 'flex-flow') && /^(?:inline-)?flex$/.test(style.display);
          const grid = /^grid-(?:rows|columns|order)$/.test(flow) && /^(?:inline-)?grid$/.test(style.display);
          if (flow !== 'source-order' && !flex && !grid) return;
          const reverse = flow === 'flex-visual' && style.flexDirection.endsWith('-reverse');
          // Reversed wrapping needs flex line boundaries in addition to item order.
          if (flow === 'flex-visual' && (style.flexWrap === 'wrap-reverse' || reverse && style.flexWrap !== 'nowrap')) return;
          type Item = { child: Element; style: CSSStyleDeclaration };
          let items: Item[] = [];
          const pending = [...children].reverse();
          while (pending.length) {
            const child = pending.pop()!;
            const childStyle = css(child);
            if (childStyle.display === 'none' || child.hasAttribute('inert')) continue;
            if ((flex || grid) && childStyle.display === 'contents' && child.localName !== 'slot' && !shadowOf(child)) {
              for (let at = child.lastElementChild; at; at = at.previousElementSibling) pending.push(at);
            } else {
              items.push({ child, style: childStyle });
            }
          }
          if (flex || grid) {
            const outOfFlow = (item: Item) => /^(?:absolute|fixed)$/.test(item.style.position);
            let laidOut = items.filter(item => !outOfFlow(item)).sort((a, b) => Number(a.style.order) - Number(b.style.order));
            if (reverse) laidOut.reverse();
            if (grid && flow !== 'grid-order') {
              // Grid reading order is defined by the area's start tracks. An
              // item's painted box can be inset or centered within that area.
              const startLine = (start: string, end: string) => {
                if (!/^[1-9]\d*$/.test(start) || /^-\d/.test(end)) return undefined;
                return /^[1-9]\d*$/.test(end) ? Math.min(Number(start), Number(end)) : Number(start);
              };
              const tracks = laidOut.map(item => ({
                item, row: startLine(item.style.gridRowStart, item.style.gridRowEnd),
                column: startLine(item.style.gridColumnStart, item.style.gridColumnEnd),
              }));
              const knownRows = tracks.every(track => track.row !== undefined);
              const knownColumns = tracks.every(track => track.column !== undefined);
              const horizontalWriting = style.writingMode === 'horizontal-tb';
              const blockForward = horizontalWriting || !style.writingMode.endsWith('-rl');
              const inlineForward = (style.direction === 'ltr') !== (style.writingMode === 'sideways-lr');
              const startAligned = (self: string, parent: string) =>
                /^(?:normal|start|stretch)$/.test(self === 'auto' ? parent : self);
              const coordinates = tracks.map(({ item, row, column }) => {
                if (knownRows && knownColumns) return { item, row: row!, column: column! };
                if (item.style.transform !== 'none'
                  || !knownRows && !startAligned(item.style.alignSelf, style.alignItems)
                  || !knownColumns && !startAligned(item.style.justifySelf, style.justifyItems)) return null;
                const box = item.child.getBoundingClientRect();
                const edge = (x: boolean, forward: boolean) => {
                  const margin = x ? forward ? item.style.marginLeft : item.style.marginRight
                    : forward ? item.style.marginTop : item.style.marginBottom;
                  const origin = x ? forward ? box.left : -box.right : forward ? box.top : -box.bottom;
                  return origin - (Number.parseFloat(margin) || 0);
                };
                return { item, row: knownRows ? row! : edge(!horizontalWriting, blockForward),
                  column: knownColumns ? column! : edge(horizontalWriting, inlineForward) };
              });
              if (coordinates.every(point => point !== null)) {
                coordinates.sort((a, b) => flow === 'grid-rows' ? a.row - b.row || a.column - b.column
                  : a.column - b.column || a.row - b.row);
                laidOut = coordinates.map(point => point.item);
              }
            }
            items = [...laidOut, ...items.filter(outOfFlow)];
          }
          const authorOrder = (item: Item) => Number(item.style.getPropertyValue('reading-order'));
          return items.sort((a, b) => authorOrder(a) - authorOrder(b)).map(item => item.child);
        };
        // Positive tabindex reorders siblings in the same focus scope. Expand a
        // shadow host, slot, same-origin frame or popover invoker at its scope position.
        const orderedStops = (children: Iterable<Element>, activePopup?: Element,
          originPath?: ReadonlySet<Element>): Control[] => {
          const pending = [...children].reverse();
          const stops: Stop[] = [];
          while (pending.length) {
            const node = pending.pop()!;
            if (node.hasAttribute('inert')) continue;
            const invoker = popoversOf(node)?.byPopover.get(node)?.deref();
            if (invoker?.isConnected && popupOf(invoker) === node && node !== activePopup) continue;
            const control = node as Control;
            const root = shadowOf(node);
            const slot = node.localName === 'slot' && node.namespaceURI === 'http://www.w3.org/1999/xhtml'
              ? node as HTMLSlotElement : undefined;
            const assigned = slot?.assignedNodes();
            const child = frameDocument(node);
            if (child && (inertOf(node) || !control.checkVisibility({ checkVisibilityCSS: true })
              || node.matches(':disabled') || within !== undefined && tabModal(node) !== within)) continue;
            const nested = child?.children ?? root?.children ?? (assigned?.length
              ? assigned.filter((child): child is Element => child.nodeType === Node.ELEMENT_NODE) : slot?.children);
            const reading = !child && (nested !== undefined || node.childElementCount)
              ? readingItems(node, nested ?? node.children) : undefined;
            const popup = popupOf(node);
            const ownsScope = nested !== undefined || reading !== undefined || popup !== undefined;
            const fallbackSummary = defaultDisclosure(node);
            const excludedScope = !fallbackSummary && ownsScope && control.tabIndex < 0 && /^\s*-\d/.test(node.getAttribute('tabindex') ?? '');
            const onOriginPath = originPath?.has(node) === true;
            if (excludedScope && !onOriginPath) continue;
            const regular = fallbackSummary || control.tabIndex >= 0 && control.matches(controls);
            const implicitScroller = !regular && scrollable(control);
            const focusable = !root?.delegatesFocus && (regular || implicitScroller) && eligible(control)
              && (!implicitScroller || control === from || !hasFocusableDescendant(control));
            const origin = onOriginPath && (excludedScope || node === from && !focusable);
            if (ownsScope || focusable || origin) {
              stops.push({ control, order: control.tabIndex > 0 ? control.tabIndex : Infinity, focusable, origin,
                nested, reading, popup, frame: child !== null });
            }
            if (nested === undefined && reading === undefined) {
              for (let child = node.lastElementChild; child; child = child.previousElementSibling) pending.push(child);
            }
          }
          // Inside the scope of a focused element outside the Tab order, use
          // its position in tree order (or the scope's reading-flow order).
          if (!originPath || !stops.some(stop => stop.origin)) stops.sort((a, b) => a.order - b.order);
          return stops.flatMap(({ control, focusable, nested, reading, popup, frame, origin }) => {
            const inner = reading !== undefined ? reading.flatMap(item => orderedStops([item], undefined, originPath))
              : nested === undefined ? [] : orderedStops(nested, undefined, originPath);
            if (popup !== undefined) inner.push(...orderedStops([popup], popup, originPath));
            const startsHere = origin && control === from;
            return startsHere || focusable && (!frame || inner.length === 0) ? [control, ...inner] : inner;
          });
        };
        const children = (within ?? document).children;
        const reachable = orderedStops(children);
        const at = reachable.findIndex(control => control === from);
        let search = reachable;
        if (at < 0 && from !== from.ownerDocument.body && from !== from.ownerDocument.documentElement) {
          const path = new Set<Element>();
          for (let node: Element | null = from; node; node = above(node) ?? node.ownerDocument.defaultView?.frameElement ?? null) {
            path.add(node);
          }
          const anchored = orderedStops(children, undefined, path);
          const position = anchored.findIndex(control => control === from);
          if (position >= 0) search = press.shiftKey ? [...reachable, ...anchored.slice(0, position)]
            : [...anchored.slice(position + 1), ...reachable];
        }
        const namedRadio = (node: Element): HTMLInputElement | undefined => {
          if (node.localName !== 'input') return undefined;
          const input = node as HTMLInputElement;
          return input.type === 'radio' && input.name !== '' ? input : undefined;
        };
        // Form ownership is scoped to a tree. Unowned radios share a group only
        // within their own document or shadow root.
        const radioOwner = (input: HTMLInputElement): Node => input.form ?? input.getRootNode();
        const checkedGroups = new Map<Node, Set<string>>();
        for (const control of search) {
          const radio = namedRadio(control);
          if (!radio?.checked) continue;
          const owner = radioOwner(radio);
          const names = checkedGroups.get(owner) ?? new Set<string>();
          names.add(radio.name);
          checkedGroups.set(owner, names);
        }
        const fromRadio = namedRadio(from);
        const fromOwner = fromRadio && radioOwner(fromRadio);
        const direction = press.shiftKey ? -1 : 1;
        const start = at === -1 && press.shiftKey ? 0 : at;
        for (let distance = 1; distance <= search.length; distance++) {
          if (doc.URL !== beforeUrl || expectedUrl != null && location.href !== expectedUrl
            || doc.documentElement.hasAttribute('data-recued-owner-surface')) break;
          const candidate = search[(start + direction * distance + search.length) % search.length]!;
          if (candidate === from) continue;
          const radio = namedRadio(candidate);
          if (radio && !radio.checked) {
            const owner = radioOwner(radio);
            if (checkedGroups.get(owner)?.has(radio.name) || owner === fromOwner && radio.name === fromRadio?.name) continue;
          }
          focusControl(candidate, true);
          // A browser may decline the implicit stop. Continue only if
          // neither it nor the page moved focus during the attempt.
          if ((defaultDisclosure(candidate) || !candidate.matches(controls) && scrollable(candidate))
            && deepFocus(document, true) === from) continue;
          focusMoved = deepFocus(candidate.ownerDocument);
          if (focusMoved === candidate && candidate.localName === 'input') {
            const input = candidate as HTMLInputElement;
            const entry = cursorOf(input, true);
            if (entry) {
              entry.state.index = !press.shiftKey ? 0
                : pickerTakesTab(input) ? 'picker' : entry.segments.length - 1;
            }
          }
          break;
        }
      } else if ((press.key === 'Backspace' || press.key === 'Delete') && !cutByDelete) {
        if (writable && focusedEditable()) {
          const backward = press.key === 'Backspace';
          const command = backward ? 'delete' : 'forwardDelete';
          if (doc.queryCommandEnabled(command)) {
            // The command emits input. Give the editor its cancellable event first.
            const inputType = backward ? 'deleteContentBackward' : 'deleteContentForward';
            const canDelete = edit === undefined ? editorDeletionRange(inputType, backward)
              : allowTextDeletion(edit, inputType);
            if (canDelete) doc.execCommand(command);
            focusMoved = deepFocus(doc);
          }
        }
      }
    }
    // The key comes up where the focus now is.
    const focusAfterEnter = enter ? deepFocus(doc) : null;
    const keyUp = (focusAfterEnter !== focusBeforeEnter ? focusAfterEnter : null) ?? focusMoved ?? element;
    const keyUpWindow = (keyUp.ownerDocument.defaultView ?? win) as Window & typeof globalThis;
    const released = keyUp.dispatchEvent(new keyUpWindow.KeyboardEvent('keyup', { ...init, view: keyUpWindow }));
    if (pickerRefusal !== undefined) return { not_applied: pickerRefusal };
    // Chromium's Space click is the default action of keyup. Release handlers
    // can cancel it, or move focus away from the original control.
    if (activateOnRelease && released && focusedControl() && deepFocus(document, true) === element
      && (tag !== 'input' || (element as HTMLInputElement).type === type)) {
      if (disclosure) activateDisclosure();
      else if (press.shiftKey) keyboardClick();
      else element.click();
    }
    let selectedText: string | undefined;
    // Use the same protection and full-selection size limit as an element read.
    if (selected && edit && selectionMaxChars != null && focusedControl()
      && edit.type !== 'password' && edit.type !== 'hidden'
      && !/(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i.test(edit.getAttribute('autocomplete') ?? '')) {
      const { selectionStart: start, selectionEnd: end } = edit;
      if (start !== null && end !== null && end > start && end - start <= selectionMaxChars) {
        selectedText = edit.value.slice(start, end);
      }
    }
    const target = reportFocus && press.key === 'Tab' && currentControl() ? deepFocus(document, true) : null;
    let focused: string | undefined;
    if (target && target !== target.ownerDocument.body && target !== target.ownerDocument.documentElement
      && !inertOf(target) && target.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) {
      let hidden = false;
      for (let at: Element | null = target; at; at = above(at) ?? at.ownerDocument.defaultView?.frameElement ?? null) {
        if (at.matches('[aria-hidden="true"], [data-recued-owner-surface]')) {
          hidden = true;
          break;
        }
      }
      if (!hidden) focused = world.recuedElementLabel?.(target);
    }
    const result: PageFieldAnswer = { outputs: { pressed: press.name, ...(sent ? { sent: true } : {}),
      ...(selectedText !== undefined ? { selected_text: selectedText } : {}),
      ...(focused ? { focused } : {}) } };
    if (spaceScrolled?.isConnected) {
      // Let the page finish its scroll handlers before a read in the same batch.
      const scrollTarget = spaceScrolled === doc.scrollingElement ? doc : spaceScrolled;
      return new Promise(resolve => {
        const finish = () => {
          win.clearTimeout(timer);
          scrollTarget.removeEventListener('scrollend', finish);
          resolve(result);
        };
        const timer = win.setTimeout(finish, 100);
        scrollTarget.addEventListener('scrollend', finish, { once: true });
      });
    }
    if (!searchOnEnter && !disclosureChanged) return result;
    // Let queued control events settle before the next read.
    return new Promise(resolve => win.setTimeout(() => {
      if (searchOnEnter?.type === 'search' && currentControl()) searchOnEnter.dispatchEvent(new win.Event('search', { bubbles: true }));
      resolve(result);
    }, 0));
  };
  if (downloadMaxBytes == null) return dispatch();
  return capture!(element, { maxBytes: downloadMaxBytes, maxFiles: downloadMaxFiles }, dispatch);
};
