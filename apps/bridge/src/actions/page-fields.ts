/** The Bridge's field read, field write and click, written once and shared by
 *  the ordinary executor (`executor.ts`), the reviewed-document executor
 *  (`reviewed-document.ts`) and the "Watch this element" preview, so a recipe
 *  step, an owner-reviewed step and a watch all see the same thing.
 *
 *  ⛔ EVERY FUNCTION HERE IS INJECTED, SO EACH MUST BE SELF-CONTAINED. Chrome
 *  serializes an injected function's source and runs it in the page with only
 *  its arguments. A helper, constant or import from outside the function is a
 *  ReferenceError in the page, which Chrome hands back as an empty result.
 *  Declare everything inside them.
 *
 *  🔑 A WRITE BY REF (D-335) finds the element in the ref map `inspectPage`
 *  keeps in the Bridge's isolated world (`page-inspect.ts`, `recuedPageRefs`),
 *  and never falls back to the selector: a ref whose element has gone answers
 *  `stale`.
 *
 *  Each answers with exactly one key, the reviewed executor's acknowledgement
 *  shape, so a caller can tell a confirmed answer from a malformed one. */

import type { BrowserClickModifier, BrowserClickPoint, BrowserClickRefusal } from '@recued/contracts';
import type { PageInteractionWorld } from './page-inspect.js';

export type PageFieldAnswer =
  | { outputs: Record<string, unknown> }
  | { missing: true }
  | { blocked: true }
  | { protected: true }
  | { not_applied: string | BrowserClickRefusal }
  | { uncertain: true }
  | { partial_clicks: 1 | 2 }
  | { linked_download: string }
  /** The ref names no element on this page any more; nothing was done. */
  | { stale: true }
  /** D-402 slice G (§4 rule 4) — the selector names this many elements: which one is not said, so
   *  none is written to. */
  | { several: number }
  /** D-402 slice G (§4.1) — the row the step named its element by (`within`) no longer shows what it
   *  did, just before the change: nothing was done. */
  | { row_changed: string };

export interface NavigationGuard { before_url: string; after_url: string }
export const readNavigationGuard = (value: unknown): NavigationGuard | undefined | null => {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).some(key => !['before_url', 'after_url'].includes(key))
    || typeof raw.before_url !== 'string' || typeof raw.after_url !== 'string'
    || raw.before_url.length > 2_048 || raw.after_url.length > 2_048) return null;
  try {
    const before = new URL(raw.before_url), after = new URL(raw.after_url);
    if (!['http:', 'https:'].includes(before.protocol) || before.origin !== after.origin || before.href === after.href
      || before.hash || after.hash || before.username || before.password || after.username || after.password) return null;
    return { before_url: raw.before_url, after_url: raw.after_url };
  } catch { return null; }
};

/** What the element shows, as `{ text }`. A form field shows its value — an
 *  `<input>`'s `innerText` is always empty — so a list shows its chosen
 *  options' labels, one per line, and a checkbox or radio button shows `true` or
 *  `false`. Anything else shows its `innerText`.
 *
 *  A password, hidden, sign-in code or payment card field answers `protected`:
 *  the Bridge never returns what such a field holds. `expectedUrl` is a reviewed
 *  document's address, checked in the same injection as the read. `page` is for
 *  the in-page preview; an injection never passes it. */
export const readPageField = (selector: string, expectedUrl?: string, page: Document = document): PageFieldAnswer => {
  if (page.documentElement.hasAttribute('data-recued-owner-surface')
    || (expectedUrl !== undefined && location.href !== expectedUrl)) return { blocked: true };
  const element = page.querySelector(selector) as HTMLElement | null;
  if (!element) return { missing: true };
  const tag = element.localName;
  if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') return { outputs: { text: element.innerText } };
  const field = element as HTMLInputElement;
  if (field.type === 'password' || field.type === 'hidden'
    || /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i.test(field.getAttribute('autocomplete') ?? '')) {
    return { protected: true };
  }
  if (tag === 'select') {
    return { outputs: { text: [...(element as HTMLSelectElement).selectedOptions]
      .map(option => option.label || option.text).join('\n') } };
  }
  if (field.type === 'checkbox' || field.type === 'radio') return { outputs: { text: String(field.checked) } };
  return { outputs: { text: field.value } };
};

/** Types `value` into the element the way a person would, then confirms the
 *  element holds it. An input or textarea takes the value; a list takes the
 *  option whose value or displayed label matches (one per line for a multiple list); a
 *  checkbox or radio button takes `true` or `false`; a rich-text editor
 *  (`contenteditable`, as most post and message composers are) gets the text
 *  as typing delivers it: a `beforeinput`, else the browser's insert command.
 *
 *  Whatever leaves the element without the value answers `not_applied` with the
 *  reason, never `filled`. This used to set `.value` on any element and report
 *  success, and on an editor `<div>` that changes nothing on the page.
 *
 *  `ref`, when given, names the element instead of `selector`.
 *
 *  D-335 slice J — with `submit`, it then sends the form the field is in, as pressing Enter there
 *  would, in this same script and so before the page can do anything about the field's focus
 *  (Wikipedia rebuilds its search form once the box has focus). The answer is then
 *  `{ submitted: true }`, or why the form was not sent. */
export const fillPageField = async (selector: string, value = '', expectedUrl?: string, ref?: string | null,
  submit?: boolean | null, rowTexts?: string[] | null, rowCard?: string | null, delivery?: 'paste' | null): Promise<PageFieldAnswer> => {
  // Chrome passes arguments as JSON, so an absent one can arrive as null.
  if (document.documentElement.hasAttribute('data-recued-owner-surface')
    || (expectedUrl != null && location.href !== expectedUrl)) return { blocked: true };
  const marked = (globalThis as typeof globalThis & { recuedPageRefs?: { byRef: Map<string, Element> } }).recuedPageRefs;
  // D-402 slice G (§4 rule 4) — a selector that names several fields types into none of them. Counted as a
  // read shows them, which leaves out what is aria-hidden or not drawn (`page-inspect.ts`): a selector
  // worked out from a read names one of those; of several in the page, the one it shows is the one meant.
  let bySelector: Element | null = null;
  if (ref == null) {
    const all = [...document.querySelectorAll(selector)];
    const shown = all.filter((one) => one.closest('[aria-hidden="true"]') === null && one.checkVisibility({ checkVisibilityCSS: true }));
    if (shown.length > 1 || (shown.length === 0 && all.length > 1)) return { several: shown.length > 1 ? shown.length : all.length };
    bySelector = shown[0] ?? all[0] ?? null;
  }
  const found = ref == null ? bySelector : marked?.byRef.get(ref) ?? null;
  if (ref != null && !found?.isConnected) return { stale: true };
  const element = found as HTMLElement | null;
  if (!element) return { missing: true };
  const inertOf = (globalThis as PageInteractionWorld).recuedInertOf
    ?? ((node: Element) => node.closest('[inert], dialog:modal')?.hasAttribute('inert') === true);
  if (inertOf(element)) return { not_applied: 'This field is in an inactive (inert) part of the page.' };
  if (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true') {
    return { not_applied: 'This field is disabled.' };
  }
  // Filling is a write too: an old ref must not reach behind an open dialog.
  // Composed ancestry includes fields in a dialog's shadow roots.
  const within = (parent: Element, child: Element): boolean => {
    for (let at: Element | null = child; at;) {
      if (at === parent) return true;
      const root = at.getRootNode();
      at = at.parentElement ?? (root as ShadowRoot).host ?? null;
    }
    return false;
  };
  const modalBlocks = () => [...document.querySelectorAll('dialog:modal, [aria-modal="true"]')]
    .some(modal => modal.checkVisibility({ checkVisibilityCSS: true }) && !within(modal, element));
  if (modalBlocks()) {
    return { not_applied: 'An open dialog blocks this field. Use the control inside the active dialog.' };
  }
  // D-402 slice G (§4.1) — a field named by the row it sits in: that row still shows every text the
  // step named it by, just before anything is typed. (The same list of rows as the read's own.)
  if (rowTexts != null && rowTexts.length > 0) {
    const fold = (text: string): string => text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
    // 2026-11-21 (D-402, task P) — or the card it sits in, the nearest of the kind the step names (`card_rows`).
    //   A kind that is no selector finds no card.
    let row: Element | null | undefined = null;
    try {
      row = element.parentElement?.closest(rowCard != null ? rowCard
        : 'li, tr, [role="row"], [role="listitem"], [role="option"], [role="article"], article');
    } catch { row = null; }
    const shown = row ? fold((row as HTMLElement).innerText ?? row.textContent ?? '') : '';
    const gone = rowTexts.filter((text) => !shown.includes(fold(text)));
    if (row == null || gone.length > 0) {
      return { row_changed: `the ${rowCard != null ? 'card' : 'row'} it sits in no longer shows ${gone.map((text) => `“${text}”`).join(' and ') || 'what it did'}, so nothing was typed` };
    }
  }
  // ⛔ The same sending as `submitPageForm`'s, written out again: an injected function can use
  // nothing declared outside it.
  const send = (from: Element): PageFieldAnswer => {
    const SEND_BUTTON = 'button:not([type]), button[type="submit"], input[type="submit"], input[type="image"]';
    const form = from instanceof HTMLFormElement ? from : (from as HTMLInputElement).form ?? from.closest('form');
    if (!form) return { not_applied: 'It is in no form, so there is nothing to send.' };
    const button = (from.matches(SEND_BUTTON) ? from : [...form.elements].find(item => item.matches(SEND_BUTTON))) as
      HTMLButtonElement | HTMLInputElement | undefined;
    if (button?.matches(':disabled')) return { not_applied: 'Its send button is disabled, so it was not sent.' };
    if (button && inertOf(button)) return { not_applied: 'Its send button is in an inactive (inert) part of the page.' };
    if (!form.noValidate && !button?.formNoValidate && !form.checkValidity()) {
      const invalid = form.querySelector(':invalid') as HTMLInputElement | null;
      const named = invalid?.getAttribute('aria-label') || invalid?.getAttribute('name') || invalid?.id || 'a field';
      return { not_applied: `The form was not sent: ${named}: ${invalid?.validationMessage || 'is not valid'}` };
    }
    if (button) button.click();
    else if (typeof form.requestSubmit === 'function') form.requestSubmit();
    else form.submit();
    return { outputs: { submitted: true } };
  };
  const filled = { outputs: { filled: true } };
  const done = (from: Element = element): PageFieldAnswer => (submit === true ? send(from) : filled);
  const tag = element.localName;
  const field = element as HTMLInputElement;

  if (delivery === 'paste') {
    const protectedField = () => field.type === 'password' || field.type === 'hidden'
      || /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i.test(element.getAttribute('autocomplete') ?? '');
    if (submit || protectedField()) {
      return { not_applied: 'Use the separate field or form action for protected entry or form submission.' };
    }
    const doc = element.ownerDocument;
    const view = doc.defaultView as (Window & typeof globalThis) | null;
    const startUrl = doc.URL;
    const eligible = () => element.isConnected && element.ownerDocument === doc && doc.defaultView === view
      && doc.URL === startUrl && (expectedUrl == null || location.href === expectedUrl)
      && !document.documentElement.hasAttribute('data-recued-owner-surface')
      && !protectedField()
      && !element.matches(':disabled, [aria-disabled="true"], [aria-readonly="true"]')
      && !((tag === 'input' || tag === 'textarea') && field.readOnly)
      && element.closest('[aria-hidden="true"]') === null && element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })
      && !inertOf(element) && !modalBlocks();
    const hasFocus = () => (element.getRootNode() as Document | ShadowRoot).activeElement === element;
    if (!view || typeof element.focus !== 'function' || !eligible()) {
      return { not_applied: 'The paste target is unavailable for editing.' };
    }
    if (!hasFocus()) element.focus();
    if (!hasFocus() || !eligible()) {
      return { not_applied: 'The paste target changed before receiving the text.' };
    }
    const transfer = new view.DataTransfer();
    transfer.setData('text/plain', value);
    const delivered = { outputs: { pasted: true } };
    const released = element.dispatchEvent(new view.ClipboardEvent('paste',
      { clipboardData: transfer, bubbles: true, cancelable: true, composed: true }));
    // A handler can consume the paste itself. The result acknowledges delivery
    // to the page. Read application state to establish what the handler did.
    if (!released) return delivered;
    const textField = tag === 'textarea' || tag === 'input' && /^(?:text|search|url|tel|email|number)$/.test(field.type);
    // A scratch ClipboardEvent has no browser default. Use the target's own
    // editing engine for plain text, preserving its caret and undo semantics.
    if (!(textField || element.isContentEditable) || !eligible() || !hasFocus()) return { uncertain: true };
    if (element.isContentEditable) {
      const selected = view.getSelection();
      if (!selected) return { uncertain: true };
      if (!element.contains(selected.anchorNode) || !element.contains(selected.focusNode)) {
        const range = doc.createRange();
        range.selectNodeContents(element);
        range.collapse(false);
        selected.removeAllRanges();
        selected.addRange(range);
      }
    }
    const edit = { inputType: 'insertFromPaste', data: textField ? value : null, dataTransfer: textField ? null : transfer,
      bubbles: true, composed: true, cancelable: true };
    if (!element.dispatchEvent(new view.InputEvent('beforeinput', edit))) return delivered;
    return eligible() && hasFocus() && doc.execCommand('insertText', false, value) ? delivered : { uncertain: true };
  }

  if (tag === 'select') {
    const list = element as HTMLSelectElement;
    const options = [...list.options];
    const wanted = list.multiple ? value.split('\n').filter(line => line.trim() !== '') : [value];
    const chosen: HTMLOptionElement[] = [];
    for (const line of wanted) {
      const byValue = options.filter(option => option.value === line);
      const label = line.trim();
      const byLabel = byValue.length ? byValue : options.filter(option => (option.label || option.text).trim() === label);
      // Older recipes could have copied the option body from a captured list.
      const matches = byLabel.length ? byLabel : options.filter(option => option.text.trim() === label);
      if (matches.length !== 1) return { not_applied: matches.length ? 'Several options match; use a unique option value.' : 'No option in the list matches the value.' };
      const option = matches[0]!;
      const group = option.closest<HTMLOptGroupElement>('optgroup');
      if (option.disabled || group?.disabled
        || [option, ...(group ? [group] : [])].some(node =>
          node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true'
          || getComputedStyle(node).display === 'none' || ['hidden', 'collapse'].includes(getComputedStyle(node).visibility))) {
        return { not_applied: 'That option is hidden or disabled.' };
      }
      chosen.push(option);
    }
    if (options.every(option => option.selected === chosen.includes(option))) return done();
    for (const option of options) option.selected = chosen.includes(option);
    list.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    list.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
    if (!list.isConnected) return { uncertain: true };
    if (!options.every(option => option.selected === chosen.includes(option))) {
      return { not_applied: 'The page did not keep the requested selected options. Inspect the list before trying again.' };
    }
    return done();
  }

  if (tag === 'input' && (field.type === 'checkbox' || field.type === 'radio')) {
    const wanted = value.trim().toLowerCase();
    if (wanted !== 'true' && wanted !== 'false') return { not_applied: 'A checkbox or radio button takes true or false.' };
    if (field.type === 'radio' && wanted === 'false' && field.checked) {
      return { not_applied: 'Select another radio button in this group with true; an already selected radio cannot be cleared by clicking it.' };
    }
    if (field.indeterminate) return { not_applied: 'This checkbox has a mixed state. Inspect its choices and use a click followed by a read.' };
    // A click is how a person ticks it, so the page's own handlers run.
    if (field.checked !== (wanted === 'true')) field.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    if (!field.isConnected) return { uncertain: true };
    return field.checked === (wanted === 'true') ? done() : { not_applied: 'The page did not change the checkbox or radio button.' };
  }

  if (tag === 'input' || tag === 'textarea') {
    if (field.type === 'file') return { not_applied: 'A file field cannot be typed into.' };
    const takesTextLength = () => tag === 'textarea' || /^(?:text|search|tel|url|email|password)$/.test(field.type);
    const readOnly = () => field.readOnly && (takesTextLength() || /^(?:number|date|month|week|time|datetime-local)$/.test(field.type));
    // ⛔ THROUGH THE ELEMENT'S OWN VALUE SETTER, NOT `field.value = value`. React,
    // and frameworks built the same way, keep a copy of the field's last value on
    // the element itself and drop an input event whose value matches that copy. A
    // plain assignment updates the copy first, so the page showed the text while
    // the app's state never changed, a form sent what it held before, and this
    // reported `filled` (2026-11-01). The prototype's setter leaves the copy alone.
    // Slice R — a field in a frame from this site is of its frame's window: its own setter.
    const view = element.ownerDocument.defaultView as (Window & typeof globalThis) | null;
    const Input = view?.InputEvent ?? InputEvent;
    const own = Object.getOwnPropertyDescriptor(
      tag === 'textarea' ? (view?.HTMLTextAreaElement ?? HTMLTextAreaElement).prototype
        : (view?.HTMLInputElement ?? HTMLInputElement).prototype, 'value')?.set;
    // A person clicks into a field before typing.
    field.focus();
    if (!field.isConnected) return { uncertain: true };
    if (inertOf(field)) return { not_applied: 'This field is in an inactive (inert) part of the page.' };
    if (readOnly()) return { not_applied: 'This field is read-only.' };
    const before = field.value;
    const originalType = field.type;
    const textEdit = takesTextLength();
    const clearing = textEdit && value === '';
    const edit = { bubbles: true, composed: true, inputType: clearing ? 'deleteContentBackward' : 'insertText',
      data: clearing ? null : value };
    let replacement = value;
    let handled = false;
    if (textEdit) {
      // Email supports selecting its contents but exposes no selection offsets.
      if (field.selectionStart === null) field.select();
      else field.setSelectionRange(0, field.value.length);
      // A mask or editor can own the replacement by canceling the default edit.
      handled = !field.dispatchEvent(new Input('beforeinput', { ...edit, cancelable: true }));
    }
    if (!field.isConnected) return { uncertain: true };
    if (!handled) {
      if (field.type !== originalType || field.matches(':disabled') || inertOf(field) || readOnly()) {
        return { not_applied: 'The field stopped accepting edits.' };
      }
      const maximum = takesTextLength() ? field.maxLength : -1;
      if (maximum >= 0) {
        // The value setter bypasses the browser's typing limit. Count normalized
        // line endings without splitting a surrogate at the boundary.
        const text = tag === 'textarea' ? value.replace(/\r\n?/g, '\n')
          : value.replace(/(?<![\r\n])[\r\n]+$/, '').replace(/\r\n?|\n/g, ' ');
        const last = text.charCodeAt(maximum - 1);
        const splitSurrogate = text.length > maximum && last >= 0xd800 && last <= 0xdbff;
        replacement = text.slice(0, splitSurrogate ? maximum - 1 : maximum);
      }
      if (own) own.call(field, replacement);
      else field.value = replacement;
      field.dispatchEvent(new Input('input', { ...edit, data: clearing ? null : replacement }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
    // A framework commits after the input event, so read back once it has.
    await new Promise(resolve => setTimeout(resolve, 0));
    // The default edit may already have been copied into a rebuilt form by its input listener.
    // A canceled edit that removed its field leaves no value we can verify here.
    if (handled && !field.isConnected) return { uncertain: true };
    // A number or date field empties text it cannot parse.
    if (replacement.trim() !== '' && field.value === '') return { not_applied: 'The field emptied the value. Check its format.' };
    if (before !== replacement && field.value === before) {
      return { not_applied: handled ? 'The page declined the edit and kept the previous value.'
        : 'The page put back what the field held, so the value did not go in.' };
    }
    return done();
  }

  if (element.isContentEditable) {
    // Editor frameworks keep their own model and ignore or undo a direct DOM
    // write, so the text goes in the two ways typing reaches them. First a
    // `beforeinput`, which an editor that applies input itself (Lexical, Slate)
    // cancels. Only if none did, the browser's insert command, which edits the
    // page for editors that read the change back from it (Quill, ProseMirror).
    // ⛔ The insert command alone is not enough: Chrome fires no `beforeinput`
    // for it, so the first kind saw nothing while the page showed the text.
    element.focus();
    // Slice R — an editor in a frame from this site (most rich-text editors' frames) is selected
    // and typed into in its own document.
    const page = element.ownerDocument;
    const range = page.createRange();
    range.selectNodeContents(element);
    const selection = (page.defaultView ?? window).getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    const handled = !element.dispatchEvent(new InputEvent('beforeinput', {
      inputType: value === '' ? 'deleteContentBackward' : 'insertText', data: value === '' ? null : value,
      targetRanges: [new StaticRange(range)], bubbles: true, cancelable: true, composed: true }));
    if (!handled) page.execCommand(value === '' ? 'delete' : 'insertText', false, value);
    // A framework commits after the input event, so read back once it has, and
    // through the selector, since it may have replaced the element. A ref
    // names that one element, so it is read back while it is still on the page.
    const shown = (text: string) => text.replace(/[​-‍﻿]/g, '').replace(/\s+/g, ' ').trim();
    for (const wait of [0, 50, 250]) {
      await new Promise(resolve => setTimeout(resolve, wait));
      const current = ref == null ? document.querySelector(selector) as HTMLElement | null
        : element.isConnected ? element : null;
      if (current && shown(current.innerText) === shown(value)) return done(current);
    }
    return { not_applied: 'The editor did not take the text.' };
  }

  return { not_applied: 'The element is not a field or an editor.' };
};

/** D-335 slice J — sends the form the element is in, as pressing Enter in it would: its default
 *  button (the first that sends it) is clicked, so the page's own handlers run, or, when the
 *  element is a send button, that one; a form with none is submitted with its handlers and
 *  checks. A form the browser would not send (a required field empty, a value in the wrong
 *  format) is not sent, and the answer names the field. `ref`, when given, names the element
 *  instead of `selector`. Answers `{ submitted: true }` once it is sent; what the page does next
 *  is the page's. */
export const submitPageForm = (selector: string, expectedUrl?: string, ref?: string | null): PageFieldAnswer => {
  // Chrome passes arguments as JSON, so an absent one can arrive as null.
  if (document.documentElement.hasAttribute('data-recued-owner-surface')
    || (expectedUrl != null && location.href !== expectedUrl)) return { blocked: true };
  const marked = (globalThis as typeof globalThis & { recuedPageRefs?: { byRef: Map<string, Element> } }).recuedPageRefs;
  // D-402 slice G (§4 rule 4) — a selector that names several elements sends no form. Counted as a
  // read shows them, which leaves out what is aria-hidden or not drawn (`page-inspect.ts`): a selector
  // worked out from a read names one of those; of several in the page, the one it shows is the one meant.
  let bySelector: Element | null = null;
  if (ref == null) {
    const all = [...document.querySelectorAll(selector)];
    const shown = all.filter((one) => one.closest('[aria-hidden="true"]') === null && one.checkVisibility({ checkVisibilityCSS: true }));
    if (shown.length > 1 || (shown.length === 0 && all.length > 1)) return { several: shown.length > 1 ? shown.length : all.length };
    bySelector = shown[0] ?? all[0] ?? null;
  }
  const found = ref == null ? bySelector : marked?.byRef.get(ref) ?? null;
  if (ref != null && !found?.isConnected) return { stale: true };
  if (!found) return { missing: true };
  const inertOf = (globalThis as PageInteractionWorld).recuedInertOf
    ?? ((node: Element) => node.closest('[inert], dialog:modal')?.hasAttribute('inert') === true);
  if (inertOf(found)) return { not_applied: 'The form target is in an inactive (inert) part of the page.' };
  const SEND_BUTTON = 'button:not([type]), button[type="submit"], input[type="submit"], input[type="image"]';
  const form = found instanceof HTMLFormElement ? found : (found as HTMLInputElement).form ?? found.closest('form');
  if (!form) return { not_applied: 'It is in no form, so there is nothing to send.' };
  const button = (found.matches(SEND_BUTTON) ? found : [...form.elements].find(item => item.matches(SEND_BUTTON))) as
    HTMLButtonElement | HTMLInputElement | undefined;
  if (button?.matches(':disabled')) return { not_applied: 'Its send button is disabled, so it was not sent.' };
  if (button && inertOf(button)) return { not_applied: 'Its send button is in an inactive (inert) part of the page.' };
  if (!form.noValidate && !button?.formNoValidate && !form.checkValidity()) {
    const invalid = form.querySelector(':invalid') as HTMLInputElement | null;
    const named = invalid?.getAttribute('aria-label') || invalid?.getAttribute('name') || invalid?.id || 'a field';
    return { not_applied: `The form was not sent: ${named}: ${invalid?.validationMessage || 'is not valid'}` };
  }
  if (button) button.click();
  else if (typeof form.requestSubmit === 'function') form.requestSubmit();
  else form.submit();
  return { outputs: { submitted: true } };
};

/** Clicks the element the way a person would, and answers once the click is
 *  sent: what the page does with it (navigate, open a menu, send) is the page's.
 *  `ref`, when given, names the element instead of `selector`.
 *
 *  ⛔ A CLICK IS THE WHOLE GESTURE, NOT `element.click()`. That sends one `click`
 *  and nothing before it, so a menu, list or button that answers the press (a
 *  `pointerdown` or `mousedown`, as many app widgets do) never opened, a field
 *  was not focused, and nothing hovered (2026-11-01). So, as a person:
 *   - an element that is disabled is not clicked, and the answer says so;
 *   - it is scrolled into view and pressed at the centre or a hit-tested exposed point;
 *   - what is on top there is what a person's click would land on. A fully covered
 *     target or blocking dialog refuses with the cover named. A part of the target
 *     (the icon in a button) takes the click, as a person's would;
 *   - the pointer arrives, presses and lets go, with the mouse events a browser
 *     sends for it, focus moves to what was pressed, and the click comes last.
 *  The events are still the page's own (`isTrusted: false`): a page that
 *  checks for a real person, or a browser feature that needs one (a pop-up
 *  window, the clipboard), still refuses. An element that draws nothing cannot
 *  be pointed at, so it gets the click alone, as before.
 *
 *  D-347 follow-up 18 (2026-11-08) — what covers it can be on its way out: the banner that shows in turn
 *  over the one the step names, a notice that new mail has come, a list's loading veil. So while
 *  something covers it, the click waits for that to go, up to `waitMs`, looking every tenth of a second,
 *  as a person waits for the banner they want to come round; then it clicks, or answers what still covers
 *  it. A dialog over it is answered or closed first, so it is refused at once, as before. An element the
 *  page takes away meanwhile is `stale`, for the executor to find again (`page-rebind.ts`). */
export const clickPageElement = async (selector: string, expectedUrl?: string, ref?: string | null,
  waitMs?: number | null, expectedHref?: string | null, rowTexts?: string[] | null, rowCard?: string | null,
  downloadMaxBytes?: number | null, downloadWaitMs?: number | null, downloadMaxFiles?: number | null,
  clickCount?: 2 | null, point?: BrowserClickPoint | null,
  modifiers?: readonly BrowserClickModifier[] | null, hover?: boolean | null): Promise<PageFieldAnswer> => {
  // Chrome passes arguments as JSON, so an absent one can arrive as null.
  if (document.documentElement.hasAttribute('data-recued-owner-surface')
    || (expectedUrl != null && location.href !== expectedUrl)) return { blocked: true };
  const world = globalThis as PageInteractionWorld;
  const observedButton = ref == null ? undefined : world.recuedScrollButtons?.byRef.get(ref);
  if (observedButton && (hover || clickCount === 2 || point != null || modifiers != null || expectedHref != null)) {
    return { not_applied: 'Use a single unmodified click on the observed scroll button.' };
  }
  const marked = (globalThis as typeof globalThis & { recuedPageRefs?: { byRef: Map<string, Element>;
    byElement?: WeakMap<Element, string>;
    labelChoices?: Map<string, { control: HTMLInputElement; type: string }>;
    seen?: WeakMap<Element, Record<string, string>>; print?: (element: Element) => Record<string, string> } }).recuedPageRefs;
  // D-402 slice G (§4 rule 4) — a selector that names several elements clicks none of them. Counted as a
  // read shows them, which leaves out what is aria-hidden or not drawn (`page-inspect.ts`): a selector
  // worked out from a read names one of those; of several in the page, the one it shows is the one meant.
  let bySelector: Element | null = null;
  if (ref == null) {
    const all = [...document.querySelectorAll(selector)];
    const shown = all.filter((one) => one.closest('[aria-hidden="true"]') === null && one.checkVisibility({ checkVisibilityCSS: true }));
    if (shown.length > 1 || (shown.length === 0 && all.length > 1)) return { several: shown.length > 1 ? shown.length : all.length };
    bySelector = shown[0] ?? all[0] ?? null;
  }
  const found = ref == null ? bySelector : observedButton?.host ?? marked?.byRef.get(ref) ?? null;
  if (ref != null && !found?.isConnected) return { stale: true };
  if (!found) return { missing: true };
  const target = found as HTMLElement;
  const liveButton = () => {
    const live = world.recuedScrollButtons?.read(target);
    return observedButton === undefined || live?.direction === observedButton.direction && live.label === observedButton.label ? live : undefined;
  };
  if (observedButton && !liveButton()) return { stale: true };
  const svgLink = target.localName === 'a' && target.namespaceURI === 'http://www.w3.org/2000/svg'
    && target.hasAttribute('href');
  const inertOf = (globalThis as PageInteractionWorld).recuedInertOf
    ?? ((node: Element) => node.closest('[inert], dialog:modal')?.hasAttribute('inert') === true);
  if (inertOf(target)) return { not_applied: 'This control is in an inactive (inert) part of the page.' };
  // D-402 slice G (§4.1) — an element named by the row it sits in (`within`): the row still shows every
  // text the step named it by. Checked just before the press, after any wait for what covered it (a
  // list redrawn under a notice shows another item in the same row): a row that no longer does is
  // answered, and nothing is clicked. (The same list of rows as the read's own.)
  const rowChanged = (): string | undefined => {
    if (rowTexts == null || rowTexts.length === 0) return undefined;
    const fold = (text: string): string => text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
    // 2026-11-21 (D-402, task P) — or the card it sits in, the nearest of the kind the step names (`card_rows`).
    //   A kind that is no selector finds no card.
    let row: Element | null | undefined = null;
    try {
      row = target.parentElement?.closest(rowCard != null ? rowCard
        : 'li, tr, [role="row"], [role="listitem"], [role="option"], [role="article"], article');
    } catch { row = null; }
    const shown = row ? fold((row as HTMLElement).innerText ?? row.textContent ?? '') : '';
    const gone = rowTexts.filter((text) => !shown.includes(fold(text)));
    return row == null || gone.length > 0
      ? `the ${rowCard != null ? 'card' : 'row'} it sits in no longer shows ${gone.map((text) => `“${text}”`).join(' and ') || 'what it did'}, so nothing was clicked` : undefined;
  };
  const remembered = expectedHref != null ? marked?.seen?.get(target) : undefined;
  const fingerprint = remembered === undefined ? undefined : JSON.stringify(remembered);
  const choice = ref == null ? undefined : marked?.labelChoices?.get(ref);
  const linkHref = (): string | undefined => {
    if (!svgLink) return (target as HTMLAnchorElement).href;
    const anchor = found as SVGAElement;
    if (!anchor.hasAttribute('href')) return undefined;
    try { return new URL(anchor.href.animVal, anchor.baseURI).href; } catch { return undefined; }
  };
  const guarded = (): boolean => {
    if (inertOf(target)) return false;
    // A label can be retargeted after the read. Activate only the choice it represented.
    if (choice && (!target.isConnected || (target as HTMLLabelElement).control !== choice.control
      || choice.control.type !== choice.type || choice.control.matches(':disabled, [aria-disabled="true"]')
      || inertOf(choice.control))) return false;
    return expectedHref == null || (location.href === expectedUrl && target.isConnected && target.ownerDocument === document
      && fingerprint !== undefined && marked?.print !== undefined && JSON.stringify(marked.print(target)) === fingerprint
      && (target.localName === 'a' || target.localName === 'area') && linkHref() === expectedHref
      && !target.closest('form') && !target.hasAttribute('download') && !target.hasAttribute('onclick')
      && !target.hasAttribute('onmousedown') && !target.hasAttribute('onpointerdown')
      && ['', '_self'].includes(target.getAttribute('target') ?? ''));
  };
  if (!guarded()) return { stale: true };
  if (!hover && target.matches(':disabled')) return { not_applied: 'It is disabled, so it was not clicked.' };
  // D-335 slice R — an element in a frame from this site is measured and pressed in its frame's
  // window, and one in a web component through the component's shadow root: what is on top at a
  // point is looked for down through components, and "inside" crosses their boundaries.
  const doc = target.ownerDocument;
  const win = (doc.defaultView ?? window) as Window & typeof globalThis;
  const disclosure = target.localName === 'details' && target.namespaceURI === 'http://www.w3.org/1999/xhtml'
    && target.querySelector(':scope > summary') === null ? target as HTMLDetailsElement : undefined;
  if (ref != null && marked?.seen?.get(target)?.defaultDisclosure === 'true' && disclosure === undefined) return { stale: true };
  if (disclosure && point != null) return { not_applied: 'The browser disclosure has no separate summary box for a click position.' };
  const disclosureUrl = doc.URL;
  const disclosurePage = location.href;
  const disclosureName = disclosure?.getAttribute('name');
  const currentDisclosure = () => disclosure === undefined || disclosure.isConnected && disclosure.ownerDocument === doc
    && doc.URL === disclosureUrl && location.href === disclosurePage && disclosure.getAttribute('name') === disclosureName
    && !document.documentElement.hasAttribute('data-recued-owner-surface')
    && disclosure.querySelector(':scope > summary') === null && disclosure.closest('[aria-disabled="true"]') === null
    && disclosure.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !inertOf(disclosure);
  if (!currentDisclosure()) return { not_applied: 'The browser disclosure is not available for activation.' };
  const doubleClick = clickCount === 2;
  const needsHit = point != null || modifiers != null || observedButton !== undefined;
  const navigation = (win as Window & { navigation?: EventTarget }).navigation;
  const capture = (globalThis as PageInteractionWorld).recuedCaptureDownloads;
  if (downloadWaitMs != null && (!navigation || downloadMaxBytes == null)
    || downloadMaxBytes != null && !capture) {
    return { not_applied: 'The browser cannot capture a generated download from this page, so it was not clicked.' };
  }
  type GestureRefusal = { uncertain: true } | { partial_clicks: 1 | 2 };
  const clickWithDownload = async (dispatch: () => void | Promise<GestureRefusal | undefined>): Promise<PageFieldAnswer> => {
    const perform = () => {
      const result = dispatch();
      const clicked = { outputs: { clicked: true } };
      return result ? result.then(refusal => refusal ?? clicked) : clicked;
    };
    if (downloadMaxBytes == null) return perform();
    return capture!(target, { maxBytes: downloadMaxBytes, maxFiles: downloadMaxFiles,
      waitMs: downloadWaitMs, linked: !doubleClick }, perform);
  };
  // An area is a native link with no layout box of its own. Focus must land
  // on the area before activation, which requires a live rendered image map.
  if (target.localName === 'area') {
    if (hover) return { not_applied: 'The image map area has no pointer box.' };
    if (point != null) return { not_applied: 'The image map area has no box for a click position.' };
    if (modifiers != null) return { not_applied: 'This image map area does not support pointer modifiers.' };
    if (doubleClick) return { not_applied: 'This image map area does not support a pointer double-click.' };
    if (!target.hasAttribute('href')) return { not_applied: 'The image map area has no link.' };
    target.focus();
    if (!target.isConnected || expectedUrl != null && location.href !== expectedUrl || !guarded()) return { uncertain: true };
    if (!target.matches(':focus')) return { not_applied: 'The image map area is not available for activation.' };
    const moved = rowChanged();
    if (moved !== undefined) return { row_changed: moved };
    return clickWithDownload(() => target.click());
  }
  const shadowOf = (element: Element): ShadowRoot | null => {
    try {
      const dom = (globalThis as typeof globalThis & {
        chrome?: { dom?: { openOrClosedShadowRoot?: (host: Element) => ShadowRoot | null | undefined } } }).chrome?.dom;
      return dom?.openOrClosedShadowRoot?.(element) ?? element.shadowRoot;
    } catch {
      return element.shadowRoot;
    }
  };
  const within = (outer: Node, inner: Node | null): boolean => {
    for (let node: Node | null = inner; node !== null; node = node.parentNode ?? (node as ShadowRoot).host ?? null) {
      if (node === outer) return true;
    }
    return false;
  };
  const topAt = (scope: Document, px: number, py: number): Element | null => {
    let found = scope.elementFromPoint(px, py);
    for (let depth = 0; found !== null && depth < 32; depth += 1) {
      const inner = shadowOf(found)?.elementFromPoint(px, py) ?? null;
      if (inner === null || inner === found) break;
      found = inner;
    }
    return found;
  };
  const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
  const covered = (cover: Element, waited = 0): PageFieldAnswer => {
    const shown = cover.closest(DIALOG) ?? cover;
    const words = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
    const observedName = words(shown.getAttribute('aria-label')) || words(shown.getAttribute('title'))
      || words((shown as HTMLElement).innerText);
    const name = observedName.slice(0, 80);
    const message = `Something else on the page covers it${name ? ` (“${name}”)` : ''}`
      + `${waited > 0 ? `, and still did after ${String(Math.round(waited / 1000))} s` : ''}, so it was not clicked. `
      + 'Close or answer that first.';
    const element = (node: Element): { tag: string; ref?: string } => {
      const tag = /^[a-z][a-z0-9._:-]{0,63}$/.test(node.localName) ? node.localName : 'unknown';
      const known = node === target && ref != null ? ref : marked?.byElement?.get(node);
      return { tag, ...(known && /^e[1-9]\d{0,8}$/.test(known) ? { ref: known } : {}) };
    };
    const role = words(shown.getAttribute('role'));
    return { not_applied: { message, obstruction: { operation: 'click', executed: false,
      reason: 'target_occluded', source: 'hit_test', target: element(target),
      blocker: { ...element(shown), ...(name ? { label: name } : {}),
        ...(observedName.length > name.length ? { label_truncated: true } : {}), ...(role && role.length <= 48 ? { role } : {}) },
      waited_ms: Math.max(0, Date.now() - begun) } } };
  };

  let box = target.getBoundingClientRect();
  if (!svgLink && (box.width <= 0 || box.height <= 0)) {
    if (hover) return { not_applied: 'The pointer target has no visible box.' };
    if (point != null) return { not_applied: 'This target has no visible box for a click position.' };
    if (modifiers != null) return { not_applied: 'This target has no visible box for a click with modifiers.' };
    if (disclosure) return { not_applied: 'The browser disclosure has no visible box.' };
    if (doubleClick) return { not_applied: 'This target has no visible box for a double-click.' };
    if (!guarded()) return { stale: true };
    const moved = rowChanged();
    if (moved !== undefined) return { row_changed: moved };
    // An SVG element has no click(); the event is what a person's click sends.
    return clickWithDownload(() => {
      if (typeof target.click === 'function') target.click();
      else target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
    });
  }
  const covering = (over: Element | null): over is Element => over !== null && !within(target, over) && !within(over, target);
  const hitAt = (bounds: DOMRect) => {
    const x = Math.min(Math.max(bounds.left + bounds.width / 2, 0), win.innerWidth - 1);
    const y = Math.min(Math.max(bounds.top + bounds.height / 2, 0), win.innerHeight - 1);
    return { x, y, hit: topAt(doc, x, y) };
  };
  const hitTarget = (bounds: DOMRect) => {
    if (observedButton) {
      const button = liveButton();
      return button ? hitAt(button.rect) : { x: 0, y: 0, hit: null };
    }
    if (point != null) {
      const x = bounds.left + point.x, y = bounds.top + point.y;
      const inBox = point.x >= 0 && point.x < bounds.width && point.y >= 0 && point.y < bounds.height;
      return { x, y, hit: inBox && x >= 0 && x < win.innerWidth && y >= 0 && y < win.innerHeight
        && target.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ? topAt(doc, x, y) : null };
    }
    if (disclosure) {
      // The browser's summary is at the start of the details box. Clicking
      // the center of an open disclosure could instead activate its contents.
      const style = win.getComputedStyle(disclosure);
      const vertical = style.writingMode !== 'horizontal-tb';
      const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
      const start = parseFloat(style.borderBlockStartWidth) + parseFloat(style.paddingBlockStart);
      const extent = vertical ? bounds.width : bounds.height;
      const offset = Math.min(Math.max(0, extent - 1), start + line / 2);
      const left = style.writingMode.endsWith('-rl') ? bounds.right - offset - 1 : bounds.left + offset;
      return hitAt(vertical ? new win.DOMRect(left, bounds.top, 1, bounds.height)
        : new win.DOMRect(bounds.left, bounds.top + offset, bounds.width, 1));
    }
    const center = hitAt(bounds);
    if (!svgLink || within(target, center.hit)) return center;
    // The anchor's bounding center can sit in an unpainted gap between its shapes.
    const shapes = target.querySelectorAll('path, rect, circle, ellipse, line, polygon, polyline, text, image, use, foreignObject');
    for (const shape of [...shapes].slice(0, 32)) {
      const shapeBox = shape.getBoundingClientRect();
      const spot = hitAt(shapeBox);
      if (within(target, spot.hit)) return spot;
    }
    return center;
  };
  const coveringFrame = (x: number, y: number): Element | undefined => {
    for (let view: Window = win; view !== window && view.frameElement; view = view.frameElement.ownerDocument.defaultView ?? window) {
      const holder = view.frameElement;
      const shown = holder.getBoundingClientRect();
      x += shown.left + holder.clientLeft;
      y += shown.top + holder.clientTop;
      const over = topAt(holder.ownerDocument, x, y);
      if (needsHit && over === null) return holder;
      if (over && over !== holder && !within(holder, over)) return over;
    }
  };
  type HitPoint = { x: number; y: number; hit: Element | null; alternate?: true };
  const blockingDialog = (cover: Element): boolean => {
    const dialog = cover.closest(DIALOG);
    return dialog !== null && !within(dialog, target);
  };
  const exposedPoint = (): HitPoint | undefined => {
    const rects = target.getClientRects();
    for (let index = 0; index < Math.min(rects.length, 8); index += 1) {
      const rect = rects[index]!;
      const left = Math.max(0, rect.left), right = Math.min(win.innerWidth, rect.right);
      const top = Math.max(0, rect.top), bottom = Math.min(win.innerHeight, rect.bottom);
      if (right <= left || bottom <= top) continue;
      const dx = Math.min(4, (right - left) / 4), dy = Math.min(4, (bottom - top) / 4);
      // Probe inside the rendered fragments. A bounding rectangle alone does not establish a hit.
      for (const x of [left + dx, right - dx, (left + right) / 2]) {
        for (const y of [(top + bottom) / 2, top + dy, bottom - dy]) {
          const hit = topAt(doc, x, y);
          if (within(target, hit) && !coveringFrame(x, y)) return { x, y, hit, alternate: true };
        }
      }
    }
  };
  /** Where a person's press on it would land now, and what is on top there; or what covers it. */
  const aim = (): HitPoint | { cover: Element } => {
    const block = disclosure ? 'start' : 'center';
    box = target.getBoundingClientRect();
    if (box.top < 0 || box.left < 0 || box.bottom > win.innerHeight || box.right > win.innerWidth) {
      target.scrollIntoView({ block, inline: 'center' });
      box = target.getBoundingClientRect();
    }
    // The frames it is in, from this site, shown in their pages too.
    for (let view: Window = win; view !== window && view.frameElement; view = view.frameElement.ownerDocument.defaultView ?? window) {
      const holder = view.frameElement;
      const shown = holder.getBoundingClientRect();
      const outer = holder.ownerDocument.defaultView ?? window;
      if (shown.top < 0 || shown.left < 0 || shown.bottom > outer.innerHeight || shown.right > outer.innerWidth) {
        holder.scrollIntoView({ block: 'center', inline: 'center' });
      }
    }
    box = target.getBoundingClientRect();
    let { x, y, hit } = hitTarget(box);
    if (covering(hit)) {
      // D-347 follow-up (2026-11-08) — what covers an element at an edge of the window (a banner kept
      // there, an advertisement anchored to the bottom) is often off it once the element is in the
      // middle: an upload button under an "Advertisement" was refused three times in one head-to-head
      // run, each refusal a model round. So it is scrolled to the middle at once and looked at again,
      // once; a dialog over the whole page still covers it there.
      target.scrollIntoView({ block, inline: 'center', behavior: 'instant' });
      box = target.getBoundingClientRect();
      ({ x, y, hit } = hitTarget(box));
    }
    // Nothing in the pages around its frames is over the frame where it is pressed.
    const cover = covering(hit) ? hit : coveringFrame(x, y);
    if (cover === undefined) return { x, y, hit };
    return (point != null || observedButton || disclosure || blockingDialog(cover) ? undefined : exposedPoint()) ?? { cover };
  };
  // D-347 follow-up 18 — covered by something other than a dialog it is not in: waited for, up to `waitMs`.
  const begun = Date.now();
  const until = begun + Math.max(0, Number(waitMs ?? 0) || 0);
  let spot = aim();
  while ('cover' in spot && Date.now() < until) {
    if (blockingDialog(spot.cover)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (!target.isConnected) return { stale: true };
    if (target.matches(':disabled')) return { not_applied: 'It is disabled, so it was not clicked.' };
    spot = aim();
  }
  if ('cover' in spot) return covered(spot.cover, Date.now() - begun >= 1_000 ? Date.now() - begun : 0);
  if (hover && !within(target, spot.hit)) return { not_applied: 'The pointer target is outside the visible viewport or covered.' };
  if (point != null && !within(target, spot.hit)) {
    return { not_applied: 'The requested click position is outside the visible target.' };
  }
  if (modifiers != null && !within(target, spot.hit)) {
    return { not_applied: 'No visible part of this target could be clicked with modifiers.' };
  }
  if (disclosure && (!currentDisclosure() || spot.hit !== disclosure)) {
    return { not_applied: 'No visible part of the browser disclosure summary could be clicked.' };
  }
  if (svgLink && !within(target, spot.hit)) return { not_applied: 'No visible part of this SVG link could be clicked.' };
  if (doubleClick && !within(target, spot.hit)) return { not_applied: 'No visible part of this target could be double-clicked.' };
  if (!guarded()) return { stale: true };
  const moved = rowChanged();
  if (moved !== undefined) return { row_changed: moved };
  const { x, y, hit } = spot;
  const receiver = hit && within(target, hit) ? hit : target;
  const buttonAtPoint = () => {
    const button = liveButton();
    return button && x >= button.rect.left && x < button.rect.right && y >= button.rect.top && y < button.rect.bottom
      && topAt(doc, x, y) === target ? button : undefined;
  };
  const scrollButton = !hover && !doubleClick && modifiers == null && hit === target && (observedButton || point != null)
    ? buttonAtPoint() : undefined;
  if (observedButton && !scrollButton) return { not_applied: 'The observed scroll button is no longer visible at its position.' };
  if (scrollButton && !scrollButton.enabled) return { not_applied: 'The scroller is already at the end in that direction.' };
  const sameScrollButton = () => {
    const live = buttonAtPoint();
    return live?.direction === scrollButton?.direction && live?.label === scrollButton?.label ? live : undefined;
  };
  const scrollOffset = () => scrollButton?.horizontal ? target.scrollLeft : target.scrollTop;
  const originalOffset = scrollOffset();
  const receiverEnabled = () => !receiver.matches(':disabled, [aria-disabled="true"]')
    && !target.matches('[aria-disabled="true"]') && !inertOf(receiver);
  if (needsHit && !receiverEnabled()) return { not_applied: point != null
    ? 'The requested click position is on an inactive control.' : 'The click would land on an inactive control.' };
  const startUrl = doc.URL, startPageUrl = location.href;
  const hitsReceiver = () => {
    const aimed = point != null ? hitTarget(target.getBoundingClientRect()) : { x, y, hit: topAt(doc, x, y) };
    return receiver.isConnected && within(target, receiver) && (!needsHit || receiverEnabled())
      && !target.matches(':disabled') && aimed.x === x && aimed.y === y && aimed.hit === receiver && !coveringFrame(x, y);
  };
  const at = { composed: true, view: win, clientX: x, clientY: y, screenX: win.screenX + x,
    screenY: win.screenY + y, button: 0,
    ctrlKey: modifiers?.includes('Control') === true, altKey: modifiers?.includes('Alt') === true,
    shiftKey: modifiers?.includes('Shift') === true, metaKey: modifiers?.includes('Meta') === true };
  const pointer = (type: string, buttons: number, bubbles = true) => receiver.dispatchEvent(new win.PointerEvent(type,
    { ...at, bubbles, cancelable: bubbles, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  const mouse = (type: string, buttons: number, detail: number, bubbles = true) => receiver.dispatchEvent(new win.MouseEvent(type,
    { ...at, bubbles, cancelable: bubbles, buttons, detail }));
  const activateClick = (detail: 1 | 2, wasOpen: boolean | undefined) => {
    const clicked = receiver.dispatchEvent(new win.PointerEvent('click', {
      ...at, bubbles: true, cancelable: true, buttons: 0, detail, pointerId: 1, pointerType: 'mouse',
      clientX: Math.floor(at.clientX), clientY: Math.floor(at.clientY),
      screenX: Math.floor(at.screenX), screenY: Math.floor(at.screenY),
    }));
    if (clicked && disclosure && currentDisclosure() && hitsReceiver() && disclosure.open === wasOpen) {
      // Chromium's built-in summary is inside user-agent UI. Setting the
      // host's open state uses the native toggle event and details grouping.
      disclosure.open = !wasOpen;
    }
    return clicked;
  };
  const caretAtPoint = (px: number, py: number) => {
    const shadowRoots: ShadowRoot[] = [];
    for (let root = receiver.getRootNode(); root instanceof win.ShadowRoot; root = root.host.getRootNode()) {
      shadowRoots.push(root);
    }
    return doc.caretPositionFromPoint?.(px, py, { shadowRoots });
  };
  const selectAtPoint = (wordSelection: boolean, stillCurrent: () => boolean) => {
    if (at.ctrlKey || at.altKey || at.metaKey
      || receiver.closest('select, button, summary, img, video, audio')) return;
    const field = receiver.closest<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
    if (at.shiftKey && doubleClick) return;
    if ((!field && doubleClick && !wordSelection) || !stillCurrent()) return;
    const caret = caretAtPoint(x, y);
    const wordsOf = (text: string) => new win.Intl.Segmenter(undefined, { granularity: 'word' }).segment(text);
    if (field) {
      // Chromium reports the control itself and the UTF-16 offset in its live value.
      if (caret?.offsetNode !== field || field.selectionStart === null || !field.matches(':focus')
        || field.type === 'password' || win.getComputedStyle(field).userSelect === 'none'
        || /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i.test(field.autocomplete)) return;
      if (at.shiftKey) {
        const anchor = field.selectionDirection === 'backward' ? field.selectionEnd! : field.selectionStart;
        field.setSelectionRange(Math.min(anchor, caret.offset), Math.max(anchor, caret.offset),
          caret.offset < anchor ? 'backward' : 'forward');
      } else if (!wordSelection) field.setSelectionRange(caret.offset, caret.offset);
      else {
        const part = wordsOf(field.value).containing(Math.min(caret.offset, field.value.length - 1));
        if (part) field.setSelectionRange(part.index, part.index + part.segment.length);
      }
      return;
    }
    const legacy = caret ? undefined : doc.caretRangeFromPoint?.(x, y);
    const node = caret?.offsetNode ?? legacy?.startContainer;
    const offset = caret?.offset ?? legacy?.startOffset;
    if (!node || offset === undefined || !within(receiver, node)) return;
    const textNode = node instanceof win.Text ? node : undefined;
    if (!textNode && (wordSelection || !(node instanceof win.HTMLElement) || !node.isContentEditable)) return;
    const elementAt = (part: Node) => part instanceof win.Element ? part : part.parentElement;
    const editorOf = (part: Node): HTMLElement | null => {
      const leaf = elementAt(part);
      if (!(leaf instanceof win.HTMLElement) || !leaf.isContentEditable) return null;
      let editor: HTMLElement = leaf;
      while (editor.parentElement?.isContentEditable) editor = editor.parentElement;
      return editor;
    };
    let atomic: Element | null = null;
    for (let parent = elementAt(node); parent; parent = parent.assignedSlot ?? parent.parentElement
      ?? (parent.getRootNode() as ShadowRoot).host ?? null) {
      const { userSelect } = win.getComputedStyle(parent);
      if (userSelect === 'none') return;
      if (userSelect === 'all') atomic = parent;
      else if (userSelect === 'text' || atomic) break;
    }
    const tree = node.getRootNode() as Document | (ShadowRoot & { getSelection?: () => Selection | null });
    const selection = tree.getSelection?.() ?? doc.getSelection();
    if (!selection) return;
    const text = textNode?.data;
    const previous = node.childNodes.item(offset - 1), next = node.childNodes.item(offset);
    const sameCaret = () => node.isConnected && within(receiver, node) && stillCurrent()
      && (textNode ? textNode.data === text : node instanceof win.HTMLElement && node.isContentEditable
        && node.childNodes.item(offset - 1) === previous && node.childNodes.item(offset) === next);
    const startSelection = () => node.dispatchEvent(new win.Event('selectstart', { bubbles: true, cancelable: true }))
      && sameCaret();
    const selectRange = (range: Range) => {
      const { startContainer, startOffset, endContainer, endOffset } = range;
      const text = range.toString();
      if (startSelection() && startContainer.getRootNode() === tree && endContainer.getRootNode() === tree
        && range.startContainer === startContainer && range.startOffset === startOffset
        && range.endContainer === endContainer && range.endOffset === endOffset && range.toString() === text
        && (!atomic || win.getComputedStyle(atomic).userSelect === 'all')) {
        selection.setBaseAndExtent(startContainer, startOffset, endContainer, endOffset);
      }
    };
    if (at.shiftKey) {
      const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
      const editor = editorOf(node);
      if (atomic || !anchorNode || anchorNode.getRootNode() !== tree || editorOf(anchorNode) !== editor
        || (!editor && receiver.closest('a[href], area[href]'))) return;
      if (startSelection() && anchorNode.isConnected && editorOf(node) === editor && editorOf(anchorNode) === editor
        && selection.anchorNode === anchorNode && selection.anchorOffset === anchorOffset
        && selection.focusNode === focusNode && selection.focusOffset === focusOffset) {
        selection.setBaseAndExtent(anchorNode, anchorOffset, node, offset);
      }
      return;
    }
    if (!wordSelection) {
      if (!selection.isCollapsed && selection.rangeCount === 1
        && [...selection.getRangeAt(0).getClientRects()].some(rect => x >= rect.left && x < rect.right
          && y >= rect.top && y < rect.bottom)) {
        // A press inside the old highlight leaves it available for dragging until release.
        const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
        return () => {
          if (!sameCaret() || selection.anchorNode !== anchorNode || selection.anchorOffset !== anchorOffset
            || selection.focusNode !== focusNode || selection.focusOffset !== focusOffset) return;
          if (editorOf(node)) selection.collapse(node, offset);
          else selection.removeAllRanges();
        };
      }
      if (!atomic) {
        if (startSelection()) selection.collapse(node, offset);
        return;
      }
    }
    if (atomic) {
      if (atomic.getRootNode() !== tree) return;
      // Keep the range inside the selectable block. Its first and last
      // rendered runs supply the same text endpoints as a mouse selection.
      const bounds = doc.createRange();
      const walker = doc.createTreeWalker(atomic, win.NodeFilter.SHOW_TEXT, {
        acceptNode: leaf => {
          if (!leaf.nodeValue || !leaf.parentElement) return win.NodeFilter.FILTER_REJECT;
          const style = win.getComputedStyle(leaf.parentElement);
          if (style.userSelect === 'none' || style.visibility !== 'visible') return win.NodeFilter.FILTER_REJECT;
          bounds.selectNodeContents(leaf);
          return [...bounds.getClientRects()].some(rect => rect.width > 0 && rect.height > 0)
            ? win.NodeFilter.FILTER_ACCEPT : win.NodeFilter.FILTER_REJECT;
        },
      });
      const first = walker.firstChild();
      walker.currentNode = atomic;
      const last = walker.lastChild();
      if (first && last) {
        bounds.setStart(first, 0);
        bounds.setEnd(last, last.nodeValue!.length);
        selectRange(bounds);
      }
      return;
    }
    if (!textNode) return;
    const words = wordsOf(textNode.data);
    const wordRange = doc.createRange();
    for (const word of [words.containing(offset), words.containing(offset - 1)]) {
      if (!word?.isWordLike) continue;
      wordRange.setStart(node, word.index);
      wordRange.setEnd(node, word.index + word.segment.length);
      // A nearby caret can also be reported when the click landed on a gap.
      if ([...wordRange.getClientRects()].some(rect => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom)) {
        const end = word.index + word.segment.length;
        if (word.index === 0 || end === textNode.length) {
          // Chromium can expand a detached Range across inline runs without
          // changing the page's actual selection before the veto.
          const expanded: Range & { expand?: (unit: 'word') => void } = doc.createRange();
          expanded.setStart(node, Math.min(offset, end - 1));
          expanded.collapse(true);
          expanded.expand?.('word');
          const editor = editorOf(node);
          if (!expanded.collapsed && expanded.startContainer.getRootNode() === tree
            && expanded.endContainer.getRootNode() === tree && editorOf(expanded.startContainer) === editor
            && editorOf(expanded.endContainer) === editor && expanded.isPointInRange(node, word.index)
            && expanded.isPointInRange(node, end) && expanded.toString() !== word.segment) {
            selectRange(expanded);
            return;
          }
        }
        selectRange(wordRange);
        break;
      }
    }
  };
  const selectListboxOption = () => {
    const mac = win.navigator.platform.startsWith('Mac');
    const toggle = mac ? at.metaKey && !at.ctrlKey : at.ctrlKey && !at.metaKey;
    if (at.altKey || (at.ctrlKey || at.metaKey) && !toggle) return;
    const option = receiver.closest<HTMLOptionElement>('option');
    const list = option?.closest('select');
    if (!list || !option || !list.multiple && list.size <= 1 || !list.matches(':focus')
      || list.matches(':disabled, [aria-disabled="true"], [aria-readonly="true"]')
      || option.matches(':disabled, [aria-disabled="true"]') || !option.checkVisibility({ checkVisibilityCSS: true })
      || inertOf(list) || !guarded() || !hitsReceiver() || doc.URL !== startUrl || location.href !== startPageUrl) return;
    const previous = [...list.selectedOptions];
    const states = world.recuedListboxSelection ??= new WeakMap();
    if (!states.has(list)) {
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
    let anchor = option;
    if (at.shiftKey && list.multiple) {
      const available = (row: HTMLOptionElement) => row.closest('select') === list
        && !row.matches(':disabled, [aria-disabled="true"]') && row.checkVisibility({ checkVisibilityCSS: true });
      const saved = states.get(list);
      const sameSelection = saved && saved.selected.length === previous.length
        && previous.every((row, index) => saved.selected[index] === row);
      anchor = sameSelection && available(saved.anchor) ? saved.anchor : previous.find(available) ?? option;
      const start = Math.min(anchor.index, option.index), end = Math.max(anchor.index, option.index);
      for (const row of list.options) {
        if (available(row)) row.selected = row.index >= start && row.index <= end;
      }
    } else if (toggle && list.multiple) option.selected = !option.selected;
    else list.selectedIndex = option.index;
    states.set(list, { anchor, head: option, selected: [...list.selectedOptions] });
    return () => {
      if (!list.isConnected || doc.URL !== startUrl || location.href !== startPageUrl) return;
      const selected = [...list.selectedOptions];
      if (previous.length !== selected.length || selected.some((item, index) => item !== previous[index])) {
        list.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
        list.dispatchEvent(new win.Event('change', { bubbles: true }));
      }
    };
  };
  const composedAncestors = (element: Element | null) => {
    const ancestors: Element[] = [];
    for (let node = element; node; node = node.assignedSlot ?? node.parentElement
      ?? (node.getRootNode() as ShadowRoot).host ?? null) ancestors.push(node);
    return ancestors;
  };
  const number = point != null && receiver instanceof win.HTMLInputElement && receiver.type === 'number'
    ? receiver : undefined;
  const spinDirection = (field: HTMLInputElement): 1 | -1 | undefined => {
    if (field.type !== 'number' || field.readOnly || !receiverEnabled() || field.matches('[aria-readonly="true"]')
      || !field.matches(':focus') || !hitsReceiver()) return;
    const style = win.getComputedStyle(field);
    if (style.appearance !== 'auto' && style.appearance !== 'textfield') return;
    const bounds = field.getBoundingClientRect();
    const xInContent = (x - bounds.left) * field.offsetWidth / bounds.width
      - parseFloat(style.borderLeftWidth) - parseFloat(style.paddingLeft);
    const yInContent = (y - bounds.top) * field.offsetHeight / bounds.height
      - parseFloat(style.borderTopWidth) - parseFloat(style.paddingTop);
    const width = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const height = field.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (!(xInContent >= 0 && xInContent < width && yInContent >= 0 && yInContent < height)) return;
    const vertical = style.writingMode !== 'horizontal-tb';
    const reversed = (style.direction === 'rtl') !== (style.writingMode === 'sideways-lr');
    const inset = vertical ? reversed ? yInContent : height - yInContent
      : reversed ? xInContent : width - xInContent;
    // Chromium retargets its UA spin button to the input. Use the interior
    // of the default spinner at inline-end, only when its styling is known.
    if (!(inset > 0 && inset < 12)) return;
    const roots = new Set<Document | ShadowRoot>([doc]);
    for (const node of composedAncestors(field)) {
      roots.add(node.getRootNode() as Document | ShadowRoot);
      const css = win.getComputedStyle(node);
      if (css.transform !== 'none' || css.rotate !== 'none' || css.scale !== 'none' || css.perspective !== 'none') return;
    }
    const seen = new Set<CSSStyleSheet>();
    const mayOverrideSpinner = (sheet: CSSStyleSheet | null): boolean => {
      if (!sheet) return true;
      if (seen.has(sheet) || sheet.disabled || (sheet.media.mediaText && !win.matchMedia(sheet.media.mediaText).matches)) return false;
      seen.add(sheet);
      try {
        return [...sheet.cssRules].some(rule => rule instanceof win.CSSImportRule
          ? mayOverrideSpinner(rule.styleSheet)
          : /-webkit-(?:inner|outer)-spin-button/i.test(rule.cssText));
      } catch {
        return true; // The stylesheet is opaque to this document.
      }
    };
    if ([...roots].some(root => [...root.styleSheets, ...root.adoptedStyleSheets].some(mayOverrideSpinner))) return;
    const beforeMiddle = Math.round(vertical ? xInContent : yInContent) < (vertical ? width : height) / 2;
    const increases = vertical && style.writingMode.endsWith('-rl') ? !beforeMiddle : beforeMiddle;
    return increases ? 1 : -1;
  };
  const spinNumber = (field: HTMLInputElement, before: string) => {
    const usable = () => canPress() && rowChanged() === undefined && field.type === 'number' && !field.readOnly;
    if (field.value !== before || !usable()) return;
    const direction = spinDirection(field);
    if (!direction) return;
    const mirror = doc.createElement('input');
    mirror.type = 'number';
    const bound = (raw: string, fallback: number) => {
      mirror.value = raw;
      return Number.isFinite(mirror.valueAsNumber) ? mirror.valueAsNumber : fallback;
    };
    const min = bound(field.min, -Infinity);
    const max = bound(field.max, Infinity);
    if (min > max) return;
    const anyStep = field.step.toLowerCase() === 'any';
    mirror.step = anyStep ? '1' : field.step;
    const offset = (base: string, count: number) => {
      mirror.defaultValue = base;
      mirror.value = base;
      mirror.stepUp(count);
      return mirror.value;
    };
    let start = before || '0';
    if (before === '') {
      if (min > -Infinity) {
        const nearMin = offset(field.min, -direction);
        if (Number(nearMin) > Number(start)) start = nearMin;
      }
      if (max < Infinity) {
        const nearMax = offset(field.max, -direction);
        if (Number(nearMax) < Number(start)) start = nearMax;
      }
    }
    const current = Number(start);
    let next = start;
    if (direction > 0 && current < min) next = String(min);
    else if (direction < 0 && current > max) next = String(max);
    else if (direction > 0 ? current < max : current > min) {
      if (anyStep) {
        const candidate = offset(start, direction);
        const value = Number(candidate);
        if (value > max) {
          mirror.min = field.min;
          mirror.defaultValue = field.defaultValue;
          mirror.value = String(max);
          if (mirror.validity.stepMismatch) mirror.stepDown();
          if (mirror.valueAsNumber >= current) next = mirror.value;
        } else if (value >= min) next = candidate;
      } else {
        mirror.min = field.min;
        mirror.max = field.max;
        mirror.defaultValue = field.defaultValue;
        mirror.value = start;
        mirror.stepUp(direction);
        next = mirror.value;
      }
    }
    if (next === '' || next === before) return;
    const constraints = ['min', 'max', 'step', 'value'] as const;
    const authored = constraints.map(name => field.getAttribute(name));
    if (!field.dispatchEvent(new win.InputEvent('beforeinput', {
      inputType: 'insertText', data: next, bubbles: true, composed: true, cancelable: true,
    })) || !usable() || field.value !== before || spinDirection(field) !== direction
      || constraints.some((name, index) => field.getAttribute(name) !== authored[index])) return;
    field.value = next;
    if (field.value === before) return;
    field.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
    return () => {
      if (field.isConnected && field.type === 'number' && canPress() && rowChanged() === undefined && field.value !== before) {
        field.dispatchEvent(new win.Event('change', { bubbles: true }));
      }
    };
  };
  const range = receiver instanceof win.HTMLInputElement && receiver.type === 'range' ? receiver : undefined;
  const moveRangeAtPoint = (input: HTMLInputElement, before: string) => {
    const usable = () => input.type === 'range' && receiverEnabled() && !input.matches('[aria-readonly="true"]')
      && doc.URL === startUrl && location.href === startPageUrl
      && !document.documentElement.hasAttribute('data-recued-owner-surface') && guarded() && hitsReceiver();
    if (!usable() || input.value !== before) return;
    const style = win.getComputedStyle(input);
    if (!['auto', 'slider-horizontal', 'slider-vertical'].includes(style.appearance)) return;
    const legacyVertical = style.appearance === 'slider-vertical' && style.writingMode === 'horizontal-tb';
    const vertical = legacyVertical || style.writingMode !== 'horizontal-tb';
    const reversed = legacyVertical || (style.direction === 'rtl') !== (style.writingMode === 'sideways-lr');
    const bounds = input.getBoundingClientRect();
    const size = vertical ? bounds.height : bounds.width;
    const startInset = vertical ? parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop)
      : parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
    const endInset = vertical ? parseFloat(style.borderBottomWidth) + parseFloat(style.paddingBottom)
      : parseFloat(style.borderRightWidth) + parseFloat(style.paddingRight);
    const insets = startInset + endInset;
    const dimension = parseFloat(vertical ? style.height : style.width);
    const outer = style.boxSizing === 'border-box' ? dimension : dimension + insets;
    // Chromium's native thumb is 16 CSS pixels along the track. The
    // value spans the travel of its center inside the content box.
    const thumb = 16;
    const travel = outer - insets - thumb;
    if (!(travel > 0 && size > 0)) return;
    const position = (vertical ? y - bounds.top : x - bounds.left) * outer / size - startInset;
    if (position < 0 || position > travel + thumb) return;
    const number = doc.createElement('input');
    number.type = 'number';
    const readNumber = (raw: string, fallback: number) => {
      number.value = raw;
      return Number.isFinite(number.valueAsNumber) ? number.valueAsNumber : fallback;
    };
    const min = readNumber(input.min, 0);
    const max = Math.max(min, readNumber(input.max, 100));
    if (min === max) return;
    const current = (input.valueAsNumber / 2 - min / 2) / (max / 2 - min / 2);
    const center = thumb / 2 + (reversed ? 1 - current : current) * travel;
    // A press on the thumb begins a drag without jumping the value.
    if (Math.abs(position - center) < thumb / 2) return;
    const ratio = Math.min(1, Math.max(0, (position - thumb / 2) / travel));
    const fraction = reversed ? 1 - ratio : ratio;
    input.valueAsNumber = (1 - fraction) * min + fraction * max;
    if (input.value === before) return;
    input.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
    return () => {
      if (usable() && input.value !== before) input.dispatchEvent(new win.Event('change', { bubbles: true }));
    };
  };
  const popoverState = () => {
    const ancestors = composedAncestors(receiver);
    const roots = new Set<Document | ShadowRoot>([doc, ...ancestors.map(node => node.getRootNode() as Document | ShadowRoot)]);
    const open = [...new Set([...roots].flatMap(root => [...root.querySelectorAll<HTMLElement>(':popover-open')]))]
      .filter(popup => (popup.popover === 'auto' || popup.popover === 'hint') && !inertOf(popup));
    const keep = new Set(open.filter(popup => ancestors.includes(popup)));
    for (const node of ancestors) {
      if (!(node instanceof win.HTMLButtonElement || node instanceof win.HTMLInputElement) || node.matches(':disabled')) continue;
      if (node.type === 'submit' && node.form || node instanceof win.HTMLInputElement && node.type !== 'button') continue;
      const target = node.popoverTargetElement;
      if (target instanceof win.HTMLElement && open.includes(target)) keep.add(target);
      if (node instanceof win.HTMLButtonElement) {
        const commandTarget = (node as HTMLButtonElement & { commandForElement?: Element | null }).commandForElement;
        if (commandTarget instanceof win.HTMLElement && open.includes(commandTarget)) keep.add(commandTarget);
      }
    }
    const invokers = (win as unknown as PageInteractionWorld).recuedPopovers;
    for (const popup of keep) {
      const invoker = invokers?.byPopover.get(popup)?.deref();
      const parents = composedAncestors(popup);
      if (invoker?.isConnected) parents.push(...composedAncestors(invoker));
      for (const other of open) {
        if (parents.includes(other)) keep.add(other);
      }
    }
    return { open, keep };
  };
  let dismissedPopover = false;
  const lightDismiss = (before: ReturnType<typeof popoverState>) => {
    if (!before.open.length || !canPress() || !hitsReceiver() || !receiverEnabled() || rowChanged() !== undefined) return;
    const after = popoverState();
    if (after.open.length !== before.open.length || after.open.some((popup, index) => popup !== before.open[index])
      || after.keep.size !== before.keep.size || [...after.keep].some(popup => !before.keep.has(popup))) return;
    // On pointer release the browser closes auto and hint popovers outside
    // the click's scope. Native hidePopover keeps their toggle behavior.
    const closing = after.open.reverse().filter(popup => !after.keep.has(popup));
    closing.sort((left, right) => Number(right.popover === 'hint') - Number(left.popover === 'hint'));
    for (const popup of closing) {
      if (!canPress() || !hitsReceiver() || !receiverEnabled() || rowChanged() !== undefined) break;
      if (!popup.matches(':popover-open') || popup.popover !== 'auto' && popup.popover !== 'hint') continue;
      popup.hidePopover();
      dismissedPopover ||= !popup.matches(':popover-open');
    }
  };
  const pressAndRelease = (detail: 1 | 2, afterMouseDown?: () => void | (() => void)) => {
    // As in Chromium, cancelling pointerdown suppresses compatibility mouse
    // down/up events while still allowing the click.
    const rangeBefore = range?.value;
    const numberBefore = number?.value;
    const popoversBefore = popoverState();
    const pressed = pointer('pointerdown', 1);
    const mouseDown = pressed && mouse('mousedown', 1, detail);
    let finishSelection: (() => void) | undefined;
    let finishTextSelection: void | (() => void) = undefined;
    if (mouseDown) {
      const focusable = scrollButton ? target : receiver.closest('a[href], area[href], button, input, select, textarea, summary, iframe, [tabindex], '
        + '[contenteditable]:not([contenteditable="false"])');
      if (focusable !== null && typeof (focusable as HTMLElement).focus === 'function' && !focusable.matches(':disabled')) {
        (focusable as HTMLElement).focus({ preventScroll: true });
      } else if (doc.activeElement !== null && typeof (doc.activeElement as HTMLElement).blur === 'function') {
        (doc.activeElement as HTMLElement).blur();
      }
      finishTextSelection = afterMouseDown?.();
      if (range && rangeBefore !== undefined) finishSelection = moveRangeAtPoint(range, rangeBefore);
      else if (number && numberBefore !== undefined) finishSelection = spinNumber(number, numberBefore);
      else finishSelection = selectListboxOption();
    }
    lightDismiss(popoversBefore);
    pointer('pointerup', 0);
    if (pressed && mouse('mouseup', 0, detail)) {
      finishTextSelection?.();
      finishSelection?.();
    }
    return mouseDown;
  };
  const gesture = () => {
    const meaning = marked?.print ? JSON.stringify(marked.print(target)) : undefined;
    let navigating = false;
    const onNavigate = (event: Event & { downloadRequest?: string | null }) => {
      if (event.isTrusted && !event.defaultPrevented && event.downloadRequest == null) navigating = true;
    };
    const current = () => !navigating && doc.defaultView === win && doc.URL === startUrl && location.href === startPageUrl
      && !document.documentElement.hasAttribute('data-recued-owner-surface')
      && !target.matches('[aria-disabled="true"]') && guarded() && currentDisclosure() && rowChanged() === undefined && hitsReceiver()
      && (meaning === undefined || JSON.stringify(marked?.print?.(target)) === meaning);
    return clickWithDownload(async () => {
      navigation?.addEventListener('navigate', onNavigate);
      try {
        if (!current()) return { uncertain: true };
        const firstOpen = disclosure?.open;
        const firstPress = pressAndRelease(1, () => selectAtPoint(false, current));
        if (!current()) return { uncertain: true };
        activateClick(1, firstOpen);
        // Let click handlers settle their DOM changes before the second press.
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (!current()) return { partial_clicks: 1 };
        const secondOpen = disclosure?.open;
        pressAndRelease(2, () => {
          if (firstPress) selectAtPoint(true, current);
        });
        if (!current()) return { partial_clicks: 1 };
        activateClick(2, secondOpen);
        if (!current()) return { partial_clicks: 2 };
        mouse('dblclick', 0, 2);
        return undefined;
      } finally {
        navigation?.removeEventListener('navigate', onNavigate);
      }
    });
  };
  const wasOpen = disclosure?.open;
  const currentPage = () => doc.URL === startUrl && location.href === startPageUrl
    && !document.documentElement.hasAttribute('data-recued-owner-surface');
  const canPress = () => guarded() && currentDisclosure() && currentPage() && (!scrollButton || sameScrollButton()?.enabled === true)
    && ((!needsHit && !spot.alternate && !disclosure) || hitsReceiver() && rowChanged() === undefined);
  const positions = world.recuedMousePositions ??= new WeakMap();
  const position = positions.get(doc);
  const previous = position?.target.isConnected && position.target.ownerDocument === doc ? position.target : null;
  if (previous !== receiver) {
    const oldPath = composedAncestors(previous), newPath = composedAncestors(receiver);
    const leaving = oldPath.filter(node => !newPath.includes(node));
    const entering = newPath.filter(node => !oldPath.includes(node)).reverse();
    const over = { ...at, buttons: 0, relatedTarget: previous, bubbles: true, cancelable: true };
    const out = { ...over, relatedTarget: receiver };
    const boundary = { bubbles: false, cancelable: false, composed: false };
    const identity = { pointerId: 1, pointerType: 'mouse', isPrimary: true };
    if (previous) {
      previous.dispatchEvent(new win.PointerEvent('pointerout', { ...out, ...identity }));
      for (const node of leaving) node.dispatchEvent(new win.PointerEvent('pointerleave', { ...out, ...boundary, ...identity }));
      if (!currentPage() || hit === receiver && topAt(doc, x, y) !== receiver) {
        positions.delete(doc);
        return { uncertain: true };
      }
    }
    receiver.dispatchEvent(new win.PointerEvent('pointerover', { ...over, ...identity }));
    for (const node of entering) node.dispatchEvent(new win.PointerEvent('pointerenter', { ...over, ...boundary, ...identity }));
    if (previous) {
      previous.dispatchEvent(new win.MouseEvent('mouseout', out));
      for (const node of leaving) node.dispatchEvent(new win.MouseEvent('mouseleave', { ...out, ...boundary }));
    }
    receiver.dispatchEvent(new win.MouseEvent('mouseover', over));
    for (const node of entering) node.dispatchEvent(new win.MouseEvent('mouseenter', { ...over, ...boundary }));
  }
  positions.set(doc, { target: receiver, x, y });
  if (previous !== receiver || position?.x !== x || position.y !== y) {
    pointer('pointermove', 0);
    mouse('mousemove', 0, 0);
  }
  if (hover) return currentPage() ? { outputs: { hovered: true } } : { uncertain: true };
  if (!canPress()) return { uncertain: true };
  if (doubleClick) return gesture();
  const search = point != null && !at.ctrlKey && !at.altKey && !at.shiftKey && !at.metaKey
    && receiver instanceof win.HTMLInputElement && receiver.type === 'search' ? receiver : undefined;
  const searchClearHit = (field: HTMLInputElement) => {
    if (!field.value || field.type !== 'search' || field.readOnly || field.matches('[aria-readonly="true"]')
      || !canPress() || !receiverEnabled()) return false;
    const caret = caretAtPoint(x, y);
    if (caret?.offsetNode !== field || caret.offset !== 0) return false;
    const style = win.getComputedStyle(field);
    const bounds = field.getBoundingClientRect();
    const vertical = style.writingMode !== 'horizontal-tb';
    const reversed = (style.direction === 'rtl') !== (style.writingMode === 'sideways-lr');
    const start = vertical ? bounds.top : bounds.left;
    const end = vertical ? bounds.bottom : bounds.right;
    const edge = reversed ? start : end;
    const edgeInset = parseFloat(style.borderInlineEndWidth) + parseFloat(style.paddingInlineEnd);
    const startInset = parseFloat(style.borderInlineStartWidth) + parseFloat(style.paddingInlineStart);
    const inlineSize = parseFloat(style.inlineSize) + (style.boxSizing === 'border-box' ? 0 : edgeInset + startInset);
    const scale = (end - start) / inlineSize;
    if (!(scale > 0 && Number.isFinite(scale))) return false;
    const inset = Math.abs((vertical ? y : x) - edge) / scale;
    // Chromium reports offset zero at the browser-owned clear button. Require
    // the same nonzero text caret on both sides of that small inline-end area.
    // The 21px native button limit leaves room here for the UA margins.
    const limit = Math.min(inlineSize / 2, edgeInset + 32);
    if (!(inset > edgeInset && inset < limit)) return false;
    const offsetAt = (distance: number) => {
      const along = edge + (reversed ? distance : -distance) * scale;
      const hit = caretAtPoint(vertical ? x : along, vertical ? along : y);
      return hit?.offsetNode === field ? hit.offset : undefined;
    };
    const outside = offsetAt(Math.min(1, inset / 2));
    if (outside === undefined || outside === 0) return false;
    for (let distance = inset + 1; distance <= limit; distance += 1) {
      const inside = offsetAt(distance);
      if (inside !== 0) return inside === outside;
    }
    return false;
  };
  const query = search && searchClearHit(search) ? search.value : undefined;
  pressAndRelease(1, () => {
    if (query === undefined) return selectAtPoint(false, () => canPress() && hitsReceiver());
  });
  if (!canPress()) return { uncertain: true };
  // The click, whose default action follows a link, submits a form or ticks a box.
  return clickWithDownload(() => {
    const clicked = activateClick(1, wasOpen);
    const settled = dismissedPopover ? new Promise<undefined>(resolve => win.setTimeout(resolve, 0, undefined)) : undefined;
    if (clicked && scrollButton && canPress() && scrollOffset() === originalOffset) {
      const live = sameScrollButton();
      if (live) {
        // Emit the ordinary click first and give page handlers their veto.
        // Chromium does not expose a DOM click target for this generated control.
        target.scrollBy(live.horizontal ? { left: live.delta, behavior: 'instant' }
          : { top: live.delta, behavior: 'instant' });
      }
    }
    if (!clicked || !search || query === undefined || search.value !== query || !searchClearHit(search)) return settled;
    const focused = search.matches(':focus');
    const sameSearch = () => search.isConnected && search.ownerDocument === doc && currentPage() && search.type === 'search';
    const changes = world.recuedDeferredTextChanges ??= new WeakSet();
    if (focused && !changes.has(search)) {
      changes.add(search);
      const watch = new win.AbortController();
      const clear = () => {
        changes.delete(search);
        watch.abort();
      };
      const options = { capture: true, signal: watch.signal };
      search.addEventListener('change', clear, options);
      search.addEventListener('blur', () => {
        clear();
        if (sameSearch() && search.value !== query) search.dispatchEvent(new win.Event('change', { bubbles: true }));
      }, options);
    }
    search.value = '';
    search.dispatchEvent(new win.Event(focused ? 'input' : 'change', { bubbles: true, composed: focused }));
    if (sameSearch()) search.dispatchEvent(new win.Event('search', { bubbles: true }));
    return settled;
  });
};
