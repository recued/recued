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

import { BROWSER_TARGET_MISMATCH, readBrowserClickTarget, type BrowserTargetMismatch, type BrowserClickTarget, type BridgeFormGuard, type BrowserAuxiliaryButton,
  type BrowserClickModifier, type BrowserClickPoint, type BrowserClickRefusal } from '@recued/contracts';
import type { PageDatePointFocus, PageFormReceipt, PageInteractionWorld } from './page-inspect.js';
import type { PageActionRefs } from './page-rebind.js';

export type PageFieldAnswer =
  | { outputs: Record<string, unknown> }
  | { missing: true }
  | { blocked: true }
  | { protected: true }
  | { not_applied: string | BrowserClickRefusal }
  | { target_mismatch: BrowserTargetMismatch }
  | { uncertain: true }
  | { partial_clicks: 1 | 2 }
  | { linked_download: string }
  | { auxiliary_link: string }
  /** The ref names no element on this page any more; nothing was done. */
  | { stale: true }
  /** D-402 slice G (§4 rule 4) — the selector names this many elements: which one is not said, so
   *  none is written to. */
  | { several: number }
  /** D-402 slice G (§4.1) — the row the step named its element by (`within`) no longer shows what it
   *  did, just before the change: nothing was done. */
  | { row_changed: string };

export const targetRefusal = (reason: BrowserTargetMismatch) => ({ status: 'error' as const, error: {
  code: 'value_not_applied' as const, message: BROWSER_TARGET_MISMATCH[reason] + ' Nothing was clicked.', target_mismatch: reason,
} });

/** Both executors validate the command before injecting the check into the page. */
export const requiredClickTarget = (action: string, args: Record<string, unknown>): BrowserClickTarget | undefined | null => {
  if (args.require_target === undefined) return undefined;
  if (action !== 'click' || args.navigation_guard !== undefined || args.click_point !== undefined || args.click_modifiers !== undefined
    || args.click_button !== undefined || args.click_count !== undefined || args.download_wait_ms !== undefined) return null;
  return readBrowserClickTarget(args.require_target) ?? null;
};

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
    const list = element as HTMLSelectElement;
    const button = list.firstElementChild;
    const view = list.ownerDocument.defaultView;
    if (button?.localName === 'button' && !list.multiple && list.size <= 1
      && view?.getComputedStyle(list).appearance === 'base-select'
      && list.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      && !button.closest('[aria-hidden="true"], [data-recued-owner-surface]')
      && !button.querySelector('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [data-recued-owner-surface]')) {
      const style = view.getComputedStyle(button);
      // The native button normally uses display:contents in this appearance.
      if (button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        || style.display === 'contents' && style.visibility === 'visible' && style.contentVisibility !== 'hidden') {
        const text = (button as HTMLElement).innerText.replace(/\s+/g, ' ').trim();
        if (text) return { outputs: { text } };
      }
    }
    return { outputs: { text: [...list.selectedOptions]
      .map(option => option.label || option.text).join('\n') } };
  }
  if (field.type === 'checkbox' || field.type === 'radio') return { outputs: { text: String(field.checked) } };
  return { outputs: { text: field.value } };
};

export type PageActionAddress = string | { url: string; frame_token: string };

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
 *  (Wikipedia rebuilds its search form once the box has focus). The answer records
 *  the form activation and whether the browser let the submit proceed after propagation.
 *
 *  Slice Z — with `secret`, the text is the owner's: many sites mark their code field as plain text, so the field is
 *  marked here as HTML marks one, and every later read leaves what it holds out.
 *
 *  A code goes into a row of boxes that take one sign each as typing by hand puts it there: one sign to a box. */
export const fillPageField = async (selector: string, value = '', address?: PageActionAddress, ref?: string | null,
  submit?: boolean | null, rowTexts?: string[] | null, rowCard?: string | null, delivery?: 'paste' | null,
  secret?: 'code' | 'other' | null, guard?: BridgeFormGuard): Promise<PageFieldAnswer> => {
  const inline = typeof address === 'object' ? address : undefined;
  const expectedUrl = inline?.url ?? (typeof address === 'string' ? address : undefined);
  // Chrome passes arguments as JSON, so an absent one can arrive as null.
  if (document.documentElement.hasAttribute('data-recued-owner-surface')
    || (expectedUrl != null && location.href !== expectedUrl)) return { blocked: true };
  const marked = (globalThis as typeof globalThis & {
    recuedPageRefs?: { byRef: Map<string, Element>; print?: (element: Element) => Record<string, string> };
  }).recuedPageRefs;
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
  const blocked = submit && (globalThis as PageInteractionWorld).recuedFormRefusal?.(element, guard);
  if (blocked) return { not_applied: blocked };
  const frameBinding = inline ? (globalThis as PageInteractionWorld).recuedFrameTarget : undefined;
  if (inline && !frameBinding?.claim(inline.frame_token, element)) return { stale: true };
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
  const modalBlocks = (target: Element = element) => [...document.querySelectorAll('dialog:modal, [aria-modal="true"]')]
    .some(modal => modal.checkVisibility({ checkVisibilityCSS: true }) && !within(modal, target));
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
    if (frameBinding && !frameBinding.current(from)) return { uncertain: true };
    const owner = (from as HTMLInputElement).form;
    const form = from instanceof HTMLFormElement ? from : owner === undefined ? from.closest('form') : owner;
    if (!form) return { not_applied: 'It is in no form, so there is nothing to send.' };
    const refusal = (globalThis as PageInteractionWorld).recuedFormRefusal?.(form, guard);
    if (refusal) return { not_applied: refusal };
    const root = Node.prototype.getRootNode.call(form) as Node & ParentNode;
    const isSubmitter = (element: Element): element is HTMLButtonElement | HTMLInputElement => {
      const control = element as HTMLButtonElement | HTMLInputElement;
      return control.form === form && (control.localName === 'button' && control.type === 'submit'
        || control.localName === 'input' && (control.type === 'submit' || control.type === 'image'));
    };
    // The browser's default includes image submitters omitted from form.elements.
    const button = isSubmitter(from) ? from : [...root.querySelectorAll('button:default, input:default')].find(isSubmitter);
    const controls = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements')!.get!.call(form) as HTMLFormControlsCollection;
    if (button?.matches(':disabled')) return { not_applied: 'Its send button is disabled, so it was not sent.' };
    if (button && inertOf(button)) return { not_applied: 'Its send button is in an inactive (inert) part of the page.' };
    let preflight = true;
    let receipt: PageFormReceipt | undefined;
    let finish: (() => PageFormReceipt | undefined) | undefined;
    let problem: string | undefined;
    let activation: Event | undefined;
    const observeClick = (event: Event) => {
      if (event.target === button) activation ??= event;
    };
    const invalid = (event: Event) => {
      // Chromium validates the click's submit default after click propagation.
      if (!preflight && button && (!activation || activation.eventPhase !== Event.NONE || activation.defaultPrevented)) return;
      const field = event.target as HTMLInputElement | null;
      if (!event.isTrusted || problem !== undefined || !field
        || field.form !== form && !Array.prototype.includes.call(controls, field)) return;
      const name = field.getAttribute('aria-label') || field.getAttribute('name') || field.id || 'a field';
      problem = `The form was not sent: ${name.slice(0, 100)}: ${(field.validationMessage || 'is not valid').slice(0, 200)}`;
    };
    root.addEventListener('invalid', invalid, true);
    try {
      if (!Element.prototype.hasAttribute.call(form, 'novalidate') && !button?.formNoValidate
        && !HTMLFormElement.prototype.checkValidity.call(form)) {
        return { not_applied: problem ?? 'The form was not sent: a field: is not valid' };
      }
      preflight = false;
      finish = (globalThis as PageInteractionWorld).recuedObserveFormSubmission?.(form, 'submitted', guard);
      if (button) {
        root.addEventListener('click', observeClick, true);
        button.click();
      } else HTMLFormElement.prototype.requestSubmit.call(form);
    } finally {
      root.removeEventListener('invalid', invalid, true);
      root.removeEventListener('click', observeClick, true);
      receipt = finish?.();
    }
    return { outputs: { ...(receipt ?? { submit_attempted: true }),
      ...(problem && !receipt?.submitted && !receipt?.form_dialog_closed ? { problem } : {}) } };
  };
  const filled = { outputs: { filled: true } };
  const hideSecret = (holder: Element): void => {
    if (secret == null) return;
    const world = globalThis as PageInteractionWorld;
    (world.recuedTypedSecrets ??= new WeakSet()).add(holder);
    // A password field too: "Show password" makes it a text field.
    if (!/(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i.test(holder.getAttribute('autocomplete') ?? '')) {
      holder.setAttribute('autocomplete', (holder as HTMLInputElement).type === 'password' ? 'current-password' : 'one-time-code');
    }
  };
  const done = (from: Element = element): PageFieldAnswer => {
    hideSecret(from);
    return submit === true ? send(from) : filled;
  };
  const selectionUnchanged = (): PageFieldAnswer => submit === true ? done() : { outputs: { filled: true, selection_unchanged: true } };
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
    const view = list.ownerDocument.defaultView ?? window;
    const custom = view.getComputedStyle(list).appearance === 'base-select'
      && view.getComputedStyle(list, '::picker(select)').appearance === 'base-select';
    // Keep this name resolution in sync with the separately injected inspectPage.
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
    const optionName = (option: HTMLOptionElement) => (custom ? richOptionName(option) : option.label || option.text).trim();
    const options = [...list.options];
    const wanted = list.multiple ? value.split('\n').filter(line => line.trim() !== '') : [value];
    const chosen = new Map<HTMLOptionElement, { value: string; name?: string; text?: string }>();
    for (const line of wanted) {
      const byValue = options.filter(option => option.value === line);
      const label = line.trim();
      const byName = byValue.length ? [] : options.filter(option => optionName(option) === label);
      const preferred = byValue.length ? byValue : byName;
      // Consider old option-body text only after checking current names across the list.
      const matches = preferred.length ? preferred : options.filter(option => option.text.trim() === label);
      if (matches.length !== 1) return { not_applied: matches.length ? 'Several options match; use a unique option value.' : 'No option in the list matches the value.' };
      const option = matches[0]!;
      const group = option.closest<HTMLOptGroupElement>('optgroup');
      if (option.disabled || group?.disabled
        || [option, ...(group ? [group] : [])].some(node =>
          node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true'
          || getComputedStyle(node).display === 'none' || ['hidden', 'collapse'].includes(getComputedStyle(node).visibility))) {
        return { not_applied: 'That option is hidden or disabled.' };
      }
      chosen.set(option, { ...chosen.get(option), value: option.value,
        ...(byValue.length ? {} : byName.length ? { name: label } : { text: label }) });
    }
    if (options.every(option => option.selected === chosen.has(option))) return selectionUnchanged();
    for (const option of options) option.selected = chosen.has(option);
    list.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    list.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
    if (!list.isConnected) return { uncertain: true };
    // The change handler may replace options while leaving the select connected.
    // Verify the live selection against the values and labels observed before the write.
    const live = [...list.selectedOptions];
    const mismatch = { not_applied: 'The page did not keep the requested selected options. Inspect the list before trying again.' };
    if (live.length !== chosen.size) return mismatch;
    for (const [original, { value: expectedValue, name, text }] of chosen) {
      const exact = live.findIndex(option => option === original && option.value === expectedValue);
      const at = exact >= 0 ? exact : live.findIndex(option => option.value === expectedValue
        && (name === undefined || optionName(option) === name)
        && (text === undefined || option.text.trim() === text));
      if (at < 0) return mismatch;
      live.splice(at, 1);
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
    const changed = field.checked !== (wanted === 'true');
    if (changed) field.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    if (!field.isConnected) return { uncertain: true };
    if (field.checked !== (wanted === 'true')) return { not_applied: 'The page did not change the checkbox or radio button.' };
    return changed ? done() : selectionUnchanged();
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
    const pickerType = () => tag === 'input' && (field.type === 'color' || field.type === 'range') ? field.type : undefined;
    const picker = pickerType();
    const requested = picker ? value.trim() : value;
    const isNativeDate = () => tag === 'input' && field.type === 'date';
    const calendarValue = (): string | undefined => {
      if (value === '') return '';
      // A date input's Date representation uses the UTC calendar day.
      // Match the clock before letting Chrome validate the calendar portion.
      const utcTimestamp = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?Z$/u.exec(value);
      const probe = field.ownerDocument.createElement('input');
      probe.type = 'date';
      probe.value = utcTimestamp?.[1] ?? value;
      return probe.value || undefined;
    };
    const wasDate = isNativeDate();
    let date = wasDate ? calendarValue() : undefined;
    const dateFormat = { not_applied: 'Use a calendar date in YYYY-MM-DD format.' };
    if (wasDate && date === undefined) return dateFormat;
    const colorValue = (): string | undefined => {
      const probe = field.ownerDocument.createElement('input');
      probe.type = 'color';
      probe.toggleAttribute('alpha', field.hasAttribute('alpha'));
      const space = field.getAttribute('colorspace');
      if (space !== null) probe.setAttribute('colorspace', space);
      const fallback = probe.value;
      probe.value = requested;
      if (probe.value !== fallback || /^#000000$/i.test(requested)) return probe.value;

      // A color input also returns opaque black for an unsupported value.
      // Check that black was intended with a second native parser. A legacy
      // color input only supports six-digit hex, already handled above.
      probe.value = 'rebeccapurple';
      if (probe.value === fallback) return undefined;
      probe.style.color = requested;
      if (!probe.style.color || /\bcurrentcolor\b/i.test(probe.style.color)) return undefined;
      const canvas = field.ownerDocument.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d');
      if (!context) return undefined;
      context.fillStyle = '#ff00ff';
      context.fillStyle = requested;
      if (context.fillStyle === '#ff00ff') return undefined;
      probe.value = context.fillStyle;
      return probe.value === fallback ? fallback : undefined;
    };
    const color = picker === 'color' ? colorValue() : undefined;
    if (picker === 'color' && color === undefined) return { not_applied: 'Use an explicit color accepted by this picker, such as #336699.' };
    const rangeAttributes = ['min', 'max', 'step', 'value'];
    let rangeValue: number | undefined;
    if (picker === 'range') {
      const number = field.ownerDocument.createElement('input');
      number.type = 'number';
      number.value = requested;
      rangeValue = number.valueAsNumber;
      if (!Number.isFinite(rangeValue)) return { not_applied: 'A slider takes a finite number.' };
      // Let Chrome check the actual step base and limits without changing the live field.
      const range = field.ownerDocument.createElement('input');
      range.type = 'range';
      for (const name of rangeAttributes) {
        const constraint = field.getAttribute(name);
        if (constraint !== null) range.setAttribute(name, constraint);
      }
      range.value = requested;
      if (range.valueAsNumber !== rangeValue) {
        return { not_applied: `This slider would set ${range.value}. Choose a value within its bounds and aligned with its step.` };
      }
    }
    const pickerConfiguration = () => JSON.stringify(picker === 'range' ? rangeAttributes.map(name => field.getAttribute(name))
      : [field.hasAttribute('alpha'), field.getAttribute('colorspace')]);
    const initialConfiguration = picker ? pickerConfiguration() : undefined;
    const keptPickerValue = (control: HTMLInputElement) => control.type === picker
      && (rangeValue === undefined ? control.value === color : control.valueAsNumber === rangeValue);
    // A person clicks into a field before typing.
    field.focus();
    if (!field.isConnected) return { uncertain: true };
    if (inertOf(field)) return { not_applied: 'This field is in an inactive (inert) part of the page.' };
    if (readOnly()) return { not_applied: 'This field is read-only.' };
    if (picker !== pickerType() || picker && (initialConfiguration !== pickerConfiguration()
      || field.matches(':disabled, [aria-disabled="true"]') || modalBlocks())) {
      const label = picker === 'range' || field.type === 'range' ? 'slider' : 'color picker';
      return { not_applied: `The ${label} changed before the edit. Inspect it before trying again.` };
    }
    if (isNativeDate()) {
      date ??= calendarValue();
      if (date === undefined) return dateFormat;
    } else if (wasDate) {
      return { not_applied: 'The date field changed before the edit. Inspect it before trying again.' };
    }
    const before = field.value;
    if (picker && keptPickerValue(field)) return done();
    const originalType = field.type;
    const fieldId = field.id;
    const root = field.getRootNode() as Document | ShadowRoot;
    const address = field.ownerDocument.URL;
    const form = field.form;
    const formId = form?.id;
    const declaredAction = form?.getAttribute('action');
    const formIdentity = (owner: HTMLFormElement) =>
      JSON.stringify([owner.id, owner.action, owner.method, owner.enctype, owner.target, owner.noValidate]);
    const formBefore = form && formIdentity(form);
    const nameAttributes = ['id', 'name', 'aria-label', 'aria-labelledby', 'placeholder', 'title'];
    const identityAttributes = [...nameAttributes, 'role', 'autocomplete'];
    const labelsOf = (control: HTMLInputElement) => Array.from(control.labels ?? [], label => label.textContent?.trim() ?? '');
    const identityOf = (control: HTMLInputElement) => {
      const printed = marked?.print?.(control);
      return JSON.stringify([control.type, identityAttributes.map(attr => control.getAttribute(attr)), labelsOf(control),
        printed?.label, printed?.labelledBy, printed?.row, printed?.links]);
    };
    const identity = identityOf(field);
    const addressed = ref == null || nameAttributes.some(attr => field.getAttribute(attr)?.trim()) || labelsOf(field).some(Boolean);
    const textEdit = takesTextLength();
    const signs = tag === 'input' && textEdit && field.maxLength === 1 ? [...value.replace(/[\s\-–—]/gu, '')] : [];
    if (signs.length > 1) {
      // The row this box is in: the closest group with more boxes built like this one, or a wider one that holds as many
      // as the text has signs (two groups of three).
      let row = [field];
      for (let group = field.parentElement; group && row.length < signs.length; group = group === form ? null : group.parentElement) {
        const path = (one: Element) => { let to = ''; for (let at: Element | null = one; at && at !== group; at = at.parentElement) to += `${at.localName} `; return to; };
        const found = [...group.querySelectorAll('input')].filter(one => one.type === field.type && one.maxLength === 1 && one.form === form
          && path(one) === path(field) && one.closest('[aria-hidden="true"]') === null && one.checkVisibility({ checkVisibilityCSS: true }));
        if (found.includes(field) && (row.length === 1 ? found.length > 1 : found.length === signs.length)) row = found;
      }
      if (row.length > 1 || secret != null) {
        const typedInto = (row.length === signs.length ? row : row.slice(row.indexOf(field))).slice(0, signs.length);
        if (typedInto.length < signs.length) {
          return { not_applied: `The page takes ${row.length > 1 ? `${row.length} signs in boxes of one` : 'one sign'} here, and the text has ${signs.length}. Nothing was typed.` };
        }
        for (const [index, box] of typedInto.entries()) {
          if (!box.isConnected) return { uncertain: true };
          hideSecret(box);
          box.focus();
          if (box.readOnly || box.matches(':disabled')) return { not_applied: `Box ${index + 1} of ${typedInto.length} takes no text.` };
          const sign = signs[index]!;
          const key = { key: sign, bubbles: true, composed: true, cancelable: true };
          const Keys = view?.KeyboardEvent ?? KeyboardEvent;
          const typing = { bubbles: true, composed: true, inputType: 'insertText', data: sign };
          box.setSelectionRange(0, box.value.length);
          box.dispatchEvent(new Keys('keydown', key));
          if (box.dispatchEvent(new Input('beforeinput', { ...typing, cancelable: true }))) {
            if (own) own.call(box, sign);
            else box.value = sign;
            box.dispatchEvent(new Input('input', typing));
            box.dispatchEvent(new Event('change', { bubbles: true }));
          }
          box.dispatchEvent(new Keys('keyup', key));
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        if (typedInto.some(box => !box.isConnected)) return { uncertain: true };
        if (typedInto.map(box => box.value).join('').toLowerCase() !== signs.join('').toLowerCase()) {
          return { not_applied: 'The boxes did not keep the text, one sign each. Inspect them before trying again.' };
        }
        return done(typedInto.at(-1)!);
      }
    }
    const clearing = textEdit && value === '';
    const edit = { bubbles: true, composed: true, inputType: clearing ? 'deleteContentBackward' : 'insertText',
      data: clearing ? null : value };
    let replacement = date ?? requested;
    let applied = value;
    let handled = false;
    const pickerMismatch = { not_applied: picker === 'range' ? 'The page did not keep the requested slider value.'
      : 'The page did not keep the requested color.' };
    if (textEdit) {
      // Email supports selecting its contents but exposes no selection offsets.
      if (field.selectionStart === null) field.select();
      else field.setSelectionRange(0, field.value.length);
      // A mask or editor can own the replacement by canceling the default edit.
      handled = !field.dispatchEvent(new Input('beforeinput', { ...edit, cancelable: true }));
    }
    if (!field.isConnected && !handled) return { uncertain: true };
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
        // Nobody could see that a code went in cut short. A password goes in cut as by hand: its site cut it when it was set, too.
        if (secret === 'code' && replacement !== text) return { not_applied: `This field takes ${maximum} signs, and the text has ${text.length}. Nothing was typed.` };
      }
      hideSecret(field);
      if (own) own.call(field, replacement);
      else field.value = replacement;
      applied = field.value;
      if (picker) {
        if (!keptPickerValue(field)) return pickerMismatch;
        field.dispatchEvent(new (view?.Event ?? Event)('input', { bubbles: true, composed: true }));
      } else field.dispatchEvent(new Input('input', { ...edit, data: clearing ? null : replacement }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
    // A framework commits after the input event, so read back once it has.
    await new Promise(resolve => setTimeout(resolve, 0));
    if (!field.isConnected) {
      // A removed input still holds its value. Confirm the unique live field
      // through a read-only lookup.
      if (!addressed || field.ownerDocument.URL !== address || field.ownerDocument.defaultView !== view) return { uncertain: true };
      const candidates = Array.from(root.querySelectorAll(ref == null ? selector : tag), node => node as HTMLInputElement)
        .filter(candidate => candidate.localName === tag && candidate.namespaceURI === field.namespaceURI && candidate.isConnected
          && candidate.closest('[aria-hidden="true"]') === null && candidate.checkVisibility({ checkVisibilityCSS: true })
          && (candidate.form === form || formId && !form?.isConnected && candidate.form !== null && formIdentity(candidate.form) === formBefore));
      // A label with a duplicate target id can appear on only the first
      // candidate even though the page has offered two replacements.
      if (fieldId && candidates.filter(candidate => candidate.id === fieldId).length > 1) return { uncertain: true };
      const replacements = candidates.filter(candidate => identityOf(candidate) === identity);
      if (replacements.length !== 1) return { uncertain: true };
      const live = replacements[0]!;
      if (picker ? !keptPickerValue(live) : live.value !== (date ?? applied)) {
        return { not_applied: 'The rebuilt field did not keep the requested value.' };
      }
      if (replacement.trim() !== '' && applied === '') return { not_applied: 'The field emptied the value. Check its format.' };
      if (submit === true && (!form || live.form !== form || formIdentity(form) !== formBefore || form.getAttribute('action') !== declaredAction
        || live.matches(':disabled, [aria-disabled="true"]') || inertOf(live) || modalBlocks(live))) {
        return { not_applied: 'The form changed while the field was edited. Inspect it before submitting.' };
      }
      return done(live);
    }
    if (picker) return keptPickerValue(field) ? done() : pickerMismatch;
    if (date !== undefined && (!isNativeDate() || field.value !== date)) {
      return { not_applied: 'The page did not keep the requested date.' };
    }
    // A native input can empty text it cannot parse.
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
 *  instead of `selector`. Observe the outcome of the trusted submit event after
 *  site handlers have had the opportunity to cancel the browser's default. */
export const submitPageForm = (selector: string, address?: PageActionAddress, ref?: string | null, guard?: BridgeFormGuard): PageFieldAnswer => {
  const inline = typeof address === 'object' ? address : undefined;
  const expectedUrl = inline?.url ?? (typeof address === 'string' ? address : undefined);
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
  const frameBinding = inline ? (globalThis as PageInteractionWorld).recuedFrameTarget : undefined;
  if (inline && !frameBinding?.claim(inline.frame_token, found)) return { stale: true };
  const inertOf = (globalThis as PageInteractionWorld).recuedInertOf
    ?? ((node: Element) => node.closest('[inert], dialog:modal')?.hasAttribute('inert') === true);
  if (inertOf(found)) return { not_applied: 'The form target is in an inactive (inert) part of the page.' };
  const owner = (found as HTMLInputElement).form;
  const form = found instanceof HTMLFormElement ? found : owner === undefined ? found.closest('form') : owner;
  if (!form) return { not_applied: 'It is in no form, so there is nothing to send.' };
  const refusal = (globalThis as PageInteractionWorld).recuedFormRefusal?.(form, guard);
  if (refusal) return { not_applied: refusal };
  const root = Node.prototype.getRootNode.call(form) as Node & ParentNode;
  const isSubmitter = (element: Element): element is HTMLButtonElement | HTMLInputElement => {
    const control = element as HTMLButtonElement | HTMLInputElement;
    return control.form === form && (control.localName === 'button' && control.type === 'submit'
      || control.localName === 'input' && (control.type === 'submit' || control.type === 'image'));
  };
  // The browser's default includes image submitters omitted from form.elements.
  const button = isSubmitter(found) ? found : [...root.querySelectorAll('button:default, input:default')].find(isSubmitter);
  const controls = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements')!.get!.call(form) as HTMLFormControlsCollection;
  if (button?.matches(':disabled')) return { not_applied: 'Its send button is disabled, so it was not sent.' };
  if (button && inertOf(button)) return { not_applied: 'Its send button is in an inactive (inert) part of the page.' };
  // Capture at the form's own root, including a shadow root, before site handlers.
  let preflight = true;
  let receipt: PageFormReceipt | undefined;
  let finish: (() => PageFormReceipt | undefined) | undefined;
  let problem: string | undefined;
  let activation: Event | undefined;
  const observeClick = (event: Event) => {
    if (event.target === button) activation ??= event;
  };
  const invalid = (event: Event) => {
    // Chromium validates the click's submit default after click propagation.
    if (!preflight && button && (!activation || activation.eventPhase !== Event.NONE || activation.defaultPrevented)) return;
    const field = event.target as HTMLInputElement | null;
    if (!event.isTrusted || problem !== undefined || !field
      || field.form !== form && !Array.prototype.includes.call(controls, field)) return;
    const name = field.getAttribute('aria-label') || field.getAttribute('name') || field.id || 'a field';
    problem = `The form was not sent: ${name.slice(0, 100)}: ${(field.validationMessage || 'is not valid').slice(0, 200)}`;
  };
  root.addEventListener('invalid', invalid, true);
  try {
    if (!Element.prototype.hasAttribute.call(form, 'novalidate') && !button?.formNoValidate
      && !HTMLFormElement.prototype.checkValidity.call(form)) {
      return { not_applied: problem ?? 'The form was not sent: a field: is not valid' };
    }
    preflight = false;
    finish = (globalThis as PageInteractionWorld).recuedObserveFormSubmission?.(form, 'submitted', guard);
    if (button) {
      root.addEventListener('click', observeClick, true);
      button.click();
    } else HTMLFormElement.prototype.requestSubmit.call(form);
  } finally {
    root.removeEventListener('invalid', invalid, true);
    root.removeEventListener('click', observeClick, true);
    receipt = finish?.();
  }
  return { outputs: { ...(receipt ?? { submit_attempted: true }),
    ...(problem && !receipt?.submitted && !receipt?.form_dialog_closed ? { problem } : {}) } };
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
export const clickPageElement = async (selector: string, address?: PageActionAddress | { url: string; require_target: BrowserClickTarget }, ref?: string | null,
  waitMs?: number | null, expectedHref?: string | null, rowTexts?: string[] | null, rowCard?: string | null,
  downloadMaxBytes?: number | null, downloadWaitMs?: number | null, downloadMaxFiles?: number | null,
  clickCount?: 2 | 3 | null, point?: BrowserClickPoint | null,
  modifiers?: readonly BrowserClickModifier[] | null, hover?: boolean | null, button?: BrowserAuxiliaryButton | null,
  guard?: BridgeFormGuard): Promise<PageFieldAnswer> => {
  const binding = typeof address === 'object' && address ? address : undefined;
  const inline = binding && 'frame_token' in binding ? binding : undefined;
  const required = binding && 'require_target' in binding ? binding.require_target : undefined;
  const expectedUrl = binding?.url ?? (typeof address === 'string' ? address : undefined);
  const initialUrl = location.href;
  if (required?.url && initialUrl !== required.url) return { target_mismatch: 'url' };
  // Chrome passes arguments as JSON, so an absent one can arrive as null.
  if (document.documentElement.hasAttribute('data-recued-owner-surface')
    || (expectedUrl != null && initialUrl !== expectedUrl)) return { blocked: true };
  const auxiliary = button != null;
  const contextMenu = button === 'right';
  const world = globalThis as PageInteractionWorld;
  const scrollButtons = world.recuedScrollButtons;
  const observedButton = ref == null ? undefined : scrollButtons?.byRef.get(ref);
  const observedMarker = ref == null ? undefined : world.recuedScrollMarkers?.byRef.get(ref);
  const observedScrollControl = observedButton ?? observedMarker;
  if (observedButton && point != null) return {
    not_applied: 'Use the point on the scroller itself, or click the generated button directly by ref.',
  };
  if (observedScrollControl && (auxiliary || hover || clickCount != null || point != null || modifiers != null || expectedHref != null)) {
    return { not_applied: 'Use a single unmodified click on the observed scroll control.' };
  }
  const marked = (globalThis as typeof globalThis & { recuedPageRefs?: PageActionRefs }).recuedPageRefs;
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
  const found = ref == null ? bySelector : observedButton?.host ?? observedMarker?.scroller ?? marked?.byRef.get(ref) ?? null;
  if (ref != null && !found?.isConnected) return { stale: true };
  if (!found) return { missing: true };
  const target = found as HTMLElement;
  // A previous inspect can be stale by the time the pointer arrives. Read
  // native state here, without constructing FormData (which fires page code).
  let boundForm: HTMLFormElement | undefined;
  const boundFields = new Map<string, { el: Element; name: string; type: string }>();
  const formMismatch = (recipient: Element): BrowserTargetMismatch | undefined => {
    if (!required?.form) return;
    const owners = document.querySelectorAll(required.form);
    const form = owners[0];
    const unavailable = (el: Element) => !!el.closest('[inert],[aria-hidden="true"],[aria-disabled="true"],[aria-busy="true"],[data-recued-owner-surface]')
      || el.matches(':disabled') || !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || !el.getClientRects().length;
    if (owners.length !== 1 || !(form instanceof HTMLFormElement) || boundForm && boundForm !== form
      || !(target instanceof HTMLButtonElement || target instanceof HTMLInputElement) || target.type !== 'submit'
      || target.form !== form || unavailable(target) || target.closest('label,a[href]')
      || recipient.closest('button,input,label,a[href],select,textarea') !== target) return 'submitter';
    // Form controls can shadow form.elements and the collection's namedItem.
    const controls = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements')!.get!.call(form) as HTMLFormControlsCollection;
    for (const field of required.fields) {
      const matches = document.querySelectorAll(field.selector);
      const el = matches[0];
      if (matches.length !== 1 || !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)
        || el.form !== form || el.closest('form') !== form || !el.name || unavailable(el)
        || HTMLFormControlsCollection.prototype.namedItem.call(controls, el.name) !== el
        || el.closest('datalist,[aria-invalid="true"]') || world.recuedTypedSecrets?.has(el)
        || /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i.test(el.getAttribute('autocomplete') ?? '')) return 'form_control';
      const original = boundFields.get(field.selector);
      if (boundForm && (!original || original.el !== el || original.name !== el.name || original.type !== el.type)) return 'form_control';
      if (!boundForm) boundFields.set(field.selector, { el, name: el.name, type: el.type });
      if ('checked' in field) {
        if (!(el instanceof HTMLInputElement) || el.type !== 'checkbox' || el.indeterminate
          || el.hasAttribute('aria-checked') && el.getAttribute('aria-checked') !== String(el.checked)) return 'form_control';
        if (el.checked !== field.checked) return 'form_value';
      } else if ('selected' in field) {
        if (!(el instanceof HTMLSelectElement) || el.multiple !== Array.isArray(field.selected)) return 'form_control';
        const values = typeof field.selected === 'string' ? [field.selected] : field.selected;
        if (el.selectedOptions.length !== values.length) return 'form_value';
        for (const [index, value] of values.entries()) {
          const option = el.selectedOptions[index];
          if (!option || option.matches(':disabled') || option.closest('[hidden],[aria-hidden="true"],[aria-disabled="true"]')) return 'form_control';
          if (option.value !== value) return 'form_value';
        }
      } else {
        if (!(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement && /^(text|number|email|url|tel|search|date)$/.test(el.type))) return 'form_control';
        if (el.value !== field.value) return 'form_value';
      }
    }
    boundForm = form;
  };
  // Check the identifier inside the control's own record, never a sibling's
  // or a nested record's. A missing or ambiguous identifier proves nothing.
  const targetMismatch = (recipient: Element = target): BrowserTargetMismatch | undefined => {
    if (!required) return;
    if (window !== window.top || target.ownerDocument !== document) return 'frame';
    if (location.href !== initialUrl || !target.isConnected) return 'changed';
    const formIssue = formMismatch(recipient);
    if (formIssue) return formIssue;
    const record = required.record;
    if (!record) return;
    try {
      const container = target.parentElement?.closest(record.container);
      // The actual hit can be in a nested record. A label also forwards
      // activation to its associated control, potentially in a sibling.
      const forwarded = recipient.closest('label')?.control;
      if (!container || recipient.closest(record.container) !== container
        || forwarded && forwarded.closest(record.container) !== container) return 'container';
      const identifiers = [...container.querySelectorAll<HTMLElement>(record.selector)].filter(node =>
        node.closest(record.container) === container && !node.closest('[aria-hidden="true"]')
        && node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && node.getClientRects().length > 0);
      if (identifiers.length !== 1) return 'identifier';
      const normalize = (s: string) => s.replace(/\s+/gu, ' ').trim();
      if (normalize(identifiers[0]!.innerText ?? '') !== normalize(record.text)) return 'record';
    } catch { return 'selector'; }
  };
  const mismatch = targetMismatch();
  if (mismatch) return { target_mismatch: mismatch };
  const blocked = world.recuedFormRefusal?.(target, guard);
  if (blocked) return { not_applied: blocked };
  const frameBinding = inline ? world.recuedFrameTarget : undefined;
  if (inline && !frameBinding?.claim(inline.frame_token, target)) return { stale: true };
  const liveButtons = (at?: { x: number; y: number }) => scrollButtons?.read(target, at) ?? [];
  const liveButton = () => observedButton && scrollButtons?.resolve?.(observedButton);
  if (observedButton && !liveButton()) return { stale: true };
  const readMarker = (owner: Element, x: number, y: number) => {
    if (observedMarker?.column) {
      const live = world.recuedScrollMarkers?.resolve(observedMarker);
      return live?.owner === owner && live.x === x && live.y === y ? live : undefined;
    }
    const markers = world.recuedScrollMarkers;
    const column = !observedMarker ? markers?.readColumn?.(owner, { x, y }) : undefined;
    const live = column ?? markers?.read(owner, x, y);
    return !observedMarker || live?.scroller === observedMarker.scroller && live.label === observedMarker.label ? live : undefined;
  };
  const liveMarker = () => observedMarker?.column ? world.recuedScrollMarkers?.resolve(observedMarker)
    : observedMarker && readMarker(observedMarker.owner, observedMarker.x, observedMarker.y);
  if (observedMarker && !liveMarker()) return { stale: true };
  const svgLink = target.localName === 'a' && target.namespaceURI === 'http://www.w3.org/2000/svg' && target.matches(':any-link');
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
    if (!anchor.matches(':any-link')) return undefined;
    try { return new URL(anchor.href.animVal, anchor.baseURI).href; } catch { return undefined; }
  };
  const guarded = (): boolean => {
    if (frameBinding && !frameBinding.current(target)) return false;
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
  if (!hover && !contextMenu && target.matches(':disabled')) return { not_applied: 'It is disabled, so it was not clicked.' };
  // D-335 slice R — an element in a frame from this site is measured and pressed in its frame's
  // window, and one in a web component through the component's shadow root: what is on top at a
  // point is looked for down through components, and "inside" crosses their boundaries.
  const doc = target.ownerDocument;
  const win = (doc.defaultView ?? window) as Window & typeof globalThis;
  const hasSummary = (details: Element) => Array.from(details.children)
    .some(child => child.localName === 'summary' && child.namespaceURI === 'http://www.w3.org/1999/xhtml');
  const disclosure = target.localName === 'details' && target.namespaceURI === 'http://www.w3.org/1999/xhtml'
    && !hasSummary(target) ? target as HTMLDetailsElement : undefined;
  if (ref != null && marked?.seen?.get(target)?.defaultDisclosure === 'true' && disclosure === undefined) return { stale: true };
  if (disclosure && point != null) return { not_applied: 'The browser disclosure has no separate summary box for a click position.' };
  const disclosureUrl = doc.URL;
  const disclosurePage = location.href;
  const disclosureName = disclosure?.getAttribute('name');
  const currentDisclosure = () => disclosure === undefined || disclosure.isConnected && disclosure.ownerDocument === doc
    && doc.URL === disclosureUrl && location.href === disclosurePage && disclosure.getAttribute('name') === disclosureName
    && !document.documentElement.hasAttribute('data-recued-owner-surface')
    && !hasSummary(disclosure) && disclosure.closest('[aria-disabled="true"]') === null
    && disclosure.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !inertOf(disclosure);
  if (!currentDisclosure()) return { not_applied: 'The browser disclosure is not available for activation.' };
  const multiClick = clickCount != null;
  const gestureName = clickCount === 3 ? 'triple-click' : 'double-click';
  const needsHit = auxiliary || point != null || modifiers != null || observedScrollControl !== undefined;
  // Ordinary single clicks get a wait budget (possibly zero). A redraw can
  // reuse a row or retarget a link after rebindPageRef, even during a wait.
  // Only a refusal before input may ask byRef to find the original once.
  const observed = ref != null && waitMs != null && !hover && !needsHit && !multiClick
    && expectedHref == null && !rowTexts?.length ? marked?.seen?.get(target) : undefined;
  const sameObservedTarget = () => {
    if (!observed) return true;
    const inRow = observed.row || observed.links;
    if (!inRow && (target.localName !== 'a' || observed.href === undefined)) return true;
    if (!target.isConnected || ref == null || marked?.byRef.get(ref) !== target) return false;
    if (inRow) return !!marked.print && marked.sameControl?.(marked.print(target), observed, false) === true;
    // Match the raw address stored by inspectPage, including an empty href.
    // The navigation guard's linkHref resolves relative addresses instead.
    const href = target.namespaceURI === 'http://www.w3.org/2000/svg' && target.matches(':any-link')
      ? (found as SVGAElement).href.animVal : target.getAttribute('href') ?? '';
    return href === observed.href;
  };
  const navigation = (win as Window & { navigation?: EventTarget }).navigation;
  const capture = (globalThis as PageInteractionWorld).recuedCaptureDownloads;
  if (downloadWaitMs != null && (!navigation || downloadMaxBytes == null)
    || downloadMaxBytes != null && !capture) {
    return { not_applied: 'The browser cannot capture a generated download from this page, so it was not clicked.' };
  }
  let formSubmission: PageFormReceipt | undefined;
  let formProblem: string | undefined;
  const observeFormEvents = <T>(hit: Element, dispatch: () => T): T => {
    const native = hit.closest('button, input, select, textarea, label');
    const control = (native?.localName === 'label' ? (native as HTMLLabelElement).control : native) as HTMLInputElement | null;
    const form = control?.form ?? hit.closest('form');
    if (!form) return dispatch();
    const root = Node.prototype.getRootNode.call(form);
    // A label's default forwards a separate click to the submitter.
    const activationTarget = native?.localName === 'label' ? control : hit;
    let activation: Event | undefined;
    const observeClick = (event: Event) => {
      if (event.target === activationTarget) activation ??= event;
    };
    const invalid = (event: Event) => {
      // Check the form's native submit default after click propagation.
      if (!activation || activation.eventPhase !== Event.NONE || activation.defaultPrevented
        || control?.type !== 'submit' && control?.type !== 'image') return;
      const field = event.target as HTMLInputElement | null;
      if (!event.isTrusted || formProblem !== undefined || !field) return;
      // A form-associated custom element can validate without a public .form property.
      if (field.form !== form) {
        const controls = Object.getOwnPropertyDescriptor(win.HTMLFormElement.prototype, 'elements')!.get!.call(form) as HTMLFormControlsCollection;
        if (!Array.prototype.includes.call(controls, field)) return;
      }
      const name = field.getAttribute('aria-label') || field.getAttribute('name') || field.id || 'a field';
      formProblem = `The form was not sent: ${name.slice(0, 100)}: ${(field.validationMessage || 'is not valid').slice(0, 200)}`;
    };
    const finish = world.recuedObserveFormSubmission?.(form, 'sent', guard);
    if (control?.localName === 'button' || control?.localName === 'input') {
      root.addEventListener('click', observeClick, true);
      root.addEventListener('invalid', invalid, true);
    }
    try { return dispatch(); }
    finally {
      root.removeEventListener('invalid', invalid, true);
      root.removeEventListener('click', observeClick, true);
      const receipt = finish?.();
      if (receipt?.sent || receipt?.form_dialog_closed) {
        const previous = formSubmission?.form_outcome_watch;
        if (previous !== undefined) world.recuedFormOutcomes?.pending.get(previous)?.release();
        formSubmission = receipt;
      } else formSubmission ??= receipt;
    }
  };
  const clickWithDownload = async (dispatch: () => void | PageFieldAnswer | Promise<void | PageFieldAnswer>): Promise<PageFieldAnswer> => {
    const perform = () => {
      const result = dispatch();
      const clicked = () => ({ outputs: { clicked: true, ...(formSubmission ?? (formProblem ? { problem: formProblem } : {})) } });
      return result instanceof Promise ? result.then(answer => answer ?? clicked()) : result ?? clicked();
    };
    if (downloadMaxBytes == null) return perform();
    return capture!(target, { maxBytes: downloadMaxBytes, maxFiles: downloadMaxFiles,
      waitMs: downloadWaitMs, linked: !multiClick }, perform);
  };
  // An area is a native link with no layout box of its own. Focus must land
  // on the area before activation, which requires a live rendered image map.
  if (target.localName === 'area') {
    if (hover) return { not_applied: 'The image map area has no pointer box.' };
    if (auxiliary) return { not_applied: `The image map area has no pointer box for a ${button}-click.` };
    if (point != null) return { not_applied: 'The image map area has no box for a click position.' };
    if (modifiers != null) return { not_applied: 'This image map area does not support pointer modifiers.' };
    if (multiClick) return { not_applied: `This image map area does not support a pointer ${gestureName}.` };
    if (!target.hasAttribute('href')) return { not_applied: 'The image map area has no link.' };
    if (!sameObservedTarget()) return { stale: true };
    target.focus();
    if (!target.isConnected || expectedUrl != null && location.href !== expectedUrl || !guarded()) return { uncertain: true };
    if (!target.matches(':focus')) return { not_applied: 'The image map area is not available for activation.' };
    const moved = rowChanged();
    if (moved !== undefined) return { row_changed: moved };
    return clickWithDownload(() => observeFormEvents(target, () => target.click()));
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
    if (required) return { target_mismatch: 'hidden' };
    if (hover) return { not_applied: 'The pointer target has no visible box.' };
    if (auxiliary) return { not_applied: `This target has no visible box for a ${button}-click.` };
    if (point != null) return { not_applied: 'This target has no visible box for a click position.' };
    if (modifiers != null) return { not_applied: 'This target has no visible box for a click with modifiers.' };
    if (disclosure) return { not_applied: 'The browser disclosure has no visible box.' };
    if (multiClick) return { not_applied: `This target has no visible box for a ${gestureName}.` };
    if (!guarded() || !sameObservedTarget()) return { stale: true };
    const moved = rowChanged();
    if (moved !== undefined) return { row_changed: moved };
    // An SVG element has no click(); the event is what a person's click sends.
    return clickWithDownload(() => observeFormEvents(target, () => {
      if (typeof target.click === 'function') target.click();
      else target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
    }));
  }
  const covering = (over: Element | null): over is Element => over !== null && !within(target, over) && !within(over, target);
  // A navigation card can expose a pointer-transparent semantic link above
  // its own visible content. Require the link and its immediate click owner
  // to declare the same literal same-origin navigation before using the hit.
  const sharedNavigation = (hit: Element | null): string | undefined => {
    if (!hit || hover || needsHit || multiClick || disclosure || expectedHref != null || required) return;
    const owner = target.parentElement;
    if (!owner?.contains(hit) || !(target instanceof win.HTMLElement) || !target.matches('[role="link"]:not(a, area, button, input)')
      || target.closest('form, [aria-disabled="true"], [inert]') || inertOf(hit)
      || win.getComputedStyle(target).pointerEvents !== 'none'
      || !target.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return;
    const receiverAction = hit.closest('a:any-link, area[href], button, input, select, textarea, label, summary, '
      + 'dialog, [role], [tabindex], [contenteditable]:not([contenteditable="false"]), [onclick], '
      + '[onmousedown], [onpointerdown], [onmouseup], [onpointerup], [aria-disabled="true"], [inert], [popover]');
    if (receiverAction !== owner) return;
    const handler = target.getAttribute('onclick')?.trim();
    if (!handler || handler.length > 512 || handler !== owner.getAttribute('onclick')?.trim()) return;
    const literal = /^(?:window\.)?location\.href\s*=\s*(["'])([^"'\\\s]+)\1;?$/u.exec(handler)?.[2];
    if (!literal) return;
    try {
      const href = new URL(literal, doc.baseURI);
      if (/^https?:$/u.test(href.protocol) && href.origin === win.location.origin && !href.username && !href.password) return href.href;
    } catch { /* The observed statement supplies no usable destination. */ }
  };
  const hitAt = (bounds: DOMRect) => {
    const x = Math.min(Math.max(bounds.left + bounds.width / 2, 0), win.innerWidth - 1);
    const y = Math.min(Math.max(bounds.top + bounds.height / 2, 0), win.innerHeight - 1);
    return { x, y, hit: topAt(doc, x, y) };
  };
  const hitTarget = (bounds: DOMRect) => {
    if (observedMarker) {
      const live = liveMarker();
      const { x, y } = live ?? observedMarker;
      return { x, y, hit: live ? topAt(doc, x, y) : null };
    }
    if (observedButton) {
      const button = liveButton();
      if (button?.hitPoint) {
        const { x, y } = button.hitPoint;
        return { x, y, hit: topAt(doc, x, y) };
      }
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
  type HitPoint = { x: number; y: number; hit: Element | null; alternate?: true; navigationHref?: string };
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
    // Generated scroll controls have their own live hit point, even when their scroller is offscreen.
    if (!observedScrollControl && (box.top < 0 || box.left < 0 || box.bottom > win.innerHeight || box.right > win.innerWidth)) {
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
    if (!observedScrollControl && covering(hit)) {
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
    const navigationHref = covering(hit) ? sharedNavigation(hit) : undefined;
    const cover = covering(hit) && navigationHref === undefined ? hit : coveringFrame(x, y);
    if (cover === undefined) return { x, y, hit, navigationHref };
    return (point != null || observedScrollControl || disclosure || blockingDialog(cover) ? undefined : exposedPoint()) ?? { cover };
  };
  // D-347 follow-up 18 — covered by something other than a dialog it is not in: waited for, up to `waitMs`.
  const begun = Date.now();
  const until = begun + Math.max(0, Number(waitMs ?? 0) || 0);
  const vignetteHash = '#google_vignette';
  const centerHit = () => topAt(document, window.innerWidth / 2, window.innerHeight / 2);
  const vignetteCovers = (cover: Element): boolean => window === window.top && cover.ownerDocument === document
    && location.hash === vignetteHash && cover.localName === 'iframe' && centerHit() === cover;
  let traversedVignette = false;
  const leaveVignette = async (cover: Element): Promise<(() => boolean) | undefined> => {
    // Traverse only to the exact predecessor in this document, once per click.
    const deadline = Math.min(until, Date.now() + 1_000);
    if (traversedVignette || Date.now() >= deadline || !vignetteCovers(cover) || expectedUrl == null || doc !== document
      || inline || hover || needsHit || multiClick || disclosure || downloadMaxBytes != null || expectedHref != null) return;
    type Entry = { index: number; key: string; url: string | null; sameDocument: boolean };
    const history = navigation as (EventTarget & {
      currentEntry: Entry | null;
      entries(): Entry[];
      traverseTo(key: string): { committed: Promise<Entry>; finished: Promise<Entry> };
    }) | undefined;
    const current = history?.currentEntry;
    const coveredUrl = location.href;
    const underlyingUrl = coveredUrl.slice(0, -vignetteHash.length);
    if (!history || !current || current.url !== coveredUrl
      || initialUrl !== coveredUrl && initialUrl !== underlyingUrl) return;
    const previous = history.entries()[current.index - 1];
    if (!previous?.sameDocument || previous.url !== underlyingUrl) return;

    traversedVignette = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const { committed, finished } = history.traverseTo(previous.key);
      const reached = await Promise.race([
        Promise.all([committed, finished]).then(([, entry]) => entry.key === previous.key),
        new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), Math.max(0, deadline - Date.now())); }),
      ]);
      if (!reached) return;
    } catch {
      return;
    } finally {
      clearTimeout(timer);
    }

    // The same-document traversal can finish before the ad's frame stops receiving hits.
    const atPredecessor = () => location.href === underlyingUrl && history.currentEntry?.key === previous.key;
    while (atPredecessor() && centerHit() === cover && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return atPredecessor() ? atPredecessor : undefined;
  };
  let spot = aim();
  while ('cover' in spot) {
    if (!required && vignetteCovers(spot.cover)) {
      // A vignette can keep covering the target until its own history entry is left.
      const previousPrint = JSON.stringify(marked?.print?.(target));
      const atPredecessor = await leaveVignette(spot.cover);
      if (!atPredecessor) break;
      if (!target.isConnected || target.ownerDocument !== document || document.documentElement.hasAttribute('data-recued-owner-surface')
        || (ref == null ? !target.matches(selector) : marked?.byRef.get(ref) !== target)
        || !guarded() || target.matches(':disabled, [aria-disabled="true"]')
        || previousPrint !== JSON.stringify(marked?.print?.(target))) {
        return { not_applied: 'The page or control changed while the ad closed, so it was not clicked.' };
      }
      spot = aim();
      if (!atPredecessor() || !('cover' in spot) && !within(target, spot.hit)) {
        return { not_applied: 'The target has no open hit point after the ad closed.' };
      }
      break;
    }
    if (Date.now() >= until || blockingDialog(spot.cover)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
    const changed = targetMismatch();
    if (changed) return { target_mismatch: changed };
    if (!target.isConnected) return { stale: true };
    if (!contextMenu && target.matches(':disabled')) return { not_applied: 'It is disabled, so it was not clicked.' };
    spot = aim();
  }
  if ('cover' in spot) return covered(spot.cover, Date.now() - begun >= 1_000 ? Date.now() - begun : 0);
  if (hover && !within(target, spot.hit)) return { not_applied: 'The pointer target is outside the visible viewport or covered.' };
  if (point != null && !within(target, spot.hit)) {
    return { not_applied: 'The requested click position is outside the visible target.' };
  }
  if (auxiliary && !within(target, spot.hit)) return { not_applied: `No visible part of this target could be ${button}-clicked.` };
  if (modifiers != null && !within(target, spot.hit)) {
    return { not_applied: 'No visible part of this target could be clicked with modifiers.' };
  }
  if (disclosure && (!currentDisclosure() || spot.hit !== disclosure)) {
    return { not_applied: 'No visible part of the browser disclosure summary could be clicked.' };
  }
  if (svgLink && !within(target, spot.hit)) return { not_applied: 'No visible part of this SVG link could be clicked.' };
  if (multiClick && !within(target, spot.hit)) return { not_applied: `No visible part of this target could be ${gestureName}ed.` };
  const { x, y, hit, navigationHref } = spot;
  const receiver = hit && (within(target, hit) || navigationHref !== undefined) ? hit : target;
  const changedTarget = targetMismatch(receiver);
  if (changedTarget) return { target_mismatch: changedTarget };
  if (!guarded() || !sameObservedTarget()) return { stale: true };
  const moved = rowChanged();
  if (moved !== undefined) return { row_changed: moved };
  const refusal = world.recuedFormRefusal?.(receiver, guard);
  if (refusal) return { not_applied: refusal };
  const backdropAtPoint = () => {
    if (point == null || hover || multiClick || modifiers != null || !(receiver instanceof win.HTMLDialogElement)
      || !receiver.matches(':modal') || (receiver as HTMLDialogElement & { closedBy?: string }).closedBy !== 'any'
      || typeof receiver.requestClose !== 'function'
      || topAt(doc, x, y) !== receiver) return;
    const box = receiver.getBoundingClientRect();
    if (x < box.left || x >= box.right || y < box.top || y >= box.bottom) return receiver;
  };
  const backdrop = backdropAtPoint();
  let backdropClose: Promise<undefined> | undefined;
  let dismissedDialog = false;
  const date = point != null && receiver instanceof win.HTMLInputElement && receiver.type === 'date' ? receiver : undefined;
  const dateSegmentAtPoint = (field: HTMLInputElement): PageDatePointFocus['segment'] => {
    // Chromium retargets its date subfields to the input. Use the default
    // locale layout only when its geometry can be bounded from the host.
    const style = win.getComputedStyle(field);
    if (!/(?:Chrome|Chromium)\/\d+/.test(win.navigator.userAgent) || !/^\d{4}-\d{2}-\d{2}$/.test(field.value)
      || style.appearance !== 'auto' || style.writingMode !== 'horizontal-tb' || style.direction !== 'ltr'
      || style.textIndent !== '0px' || style.textTransform !== 'none' || Number(style.zoom || 1) !== 1
      || !['0px', 'normal'].includes(style.letterSpacing) || !['0px', 'normal'].includes(style.wordSpacing)
      || style.fontVariantNumeric !== 'normal' || style.fontFeatureSettings !== 'normal'
      || style.fontVariationSettings !== 'normal') return;
    const root = field.getRootNode() as Document | ShadowRoot;
    const visited = new Set<CSSStyleSheet>();
    const customRules = (rules: CSSRuleList): boolean => [...rules].some(rule => {
      if (rule instanceof win.CSSStyleRule && /::-webkit-(?:datetime-edit|calendar-picker-indicator|inner-spin-button)/i.test(rule.selectorText)) return true;
      if (rule instanceof win.CSSImportRule && rule.styleSheet) return customSheet(rule.styleSheet);
      return 'cssRules' in rule && customRules((rule as CSSGroupingRule).cssRules);
    });
    const customSheet = (sheet: CSSStyleSheet): boolean => {
      if (visited.has(sheet) || sheet.disabled || sheet.media.mediaText && !win.matchMedia(sheet.media.mediaText).matches) return false;
      visited.add(sheet);
      try { return customRules(sheet.cssRules); }
      catch { return true; }
    };
    if ([...root.styleSheets, ...root.adoptedStyleSheets].some(customSheet)) return;
    const box = field.getBoundingClientRect();
    if (Math.abs(box.width - field.offsetWidth) > 0.6 || Math.abs(box.height - field.offsetHeight) > 0.6) return;
    for (let at: Element | null = field; at; at = at.assignedSlot ?? at.parentElement ?? (at.getRootNode() as ShadowRoot).host ?? null) {
      const css = win.getComputedStyle(at);
      if (css.transform !== 'none' || css.rotate !== 'none' || css.scale !== 'none' || Number(css.zoom || 1) !== 1) return;
    }
    const locale = (world as typeof world & { chrome?: { i18n?: { getUILanguage?: () => string } } }).chrome
      ?.i18n?.getUILanguage?.() || win.navigator.language;
    const format = new win.Intl.DateTimeFormat(locale, {
      year: 'numeric', month: '2-digit', day: '2-digit', calendar: 'gregory', timeZone: 'UTC',
    });
    const parts = format.formatToParts(new win.Date(field.value + 'T00:00:00Z'));
    if (parts.length !== 5 || parts.some(({ type, value }) => type === 'literal' ? !/^[ /.\-]+$/.test(value) : !/^\d{2,4}$/.test(value))) return;
    const canvas = doc.createElement('canvas').getContext('2d');
    if (!canvas || !style.font || doc.fonts.status !== 'loaded') return;
    canvas.font = style.font;
    canvas.fontKerning = style.fontKerning as CanvasFontKerning;
    const fontSize = Number.parseFloat(style.fontSize);
    const boxTop = Number.parseFloat(style.borderTopWidth) + Number.parseFloat(style.paddingTop);
    const boxBottom = box.height - Number.parseFloat(style.borderBottomWidth) - Number.parseFloat(style.paddingBottom);
    if (boxBottom <= boxTop || Math.abs(y - box.top - (boxTop + boxBottom) / 2) > Math.min(fontSize / 2, (boxBottom - boxTop) / 2 - 1)) return;
    const left = Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft);
    const right = box.width - Number.parseFloat(style.borderRightWidth) - Number.parseFloat(style.paddingRight);
    const runs = parts.map(({ type, value }) => ({ type, width: canvas.measureText(value).width + (type === 'literal' ? 0 : 2) }));
    // A clipped edit or a hit near a separator is ambiguous. The standard
    // subfields have one CSS pixel of inline padding on each side.
    if (left + runs.reduce((total, part) => total + part.width, 0) + fontSize * 2 > right) return;
    let start = left;
    for (const { type, width } of runs) {
      const local = x - box.left - start;
      if ((type === 'month' || type === 'day' || type === 'year') && local >= 2 && local <= width - 2) return type;
      start += width;
    }
  };
  const rememberDatePoint = (field: HTMLInputElement) => {
    const points = world.recuedDatePointFocus ??= new WeakMap();
    points.get(field)?.lifetime.abort();
    const lifetime = new win.AbortController();
    const evidence = { value: field.value, min: field.min, max: field.max, step: field.step,
      segment: dateSegmentAtPoint(field), lifetime };
    points.set(field, evidence);
    const clear = () => {
      if (points.get(field) === evidence) points.delete(field);
      lifetime.abort();
    };
    field.addEventListener('blur', clear, { signal: lifetime.signal, once: true });
    for (const type of ['pointerdown', 'keydown']) field.addEventListener(type, event => {
      if (event.isTrusted) clear();
    }, { signal: lifetime.signal, capture: true });
  };
  const buttonAtPoint = () => {
    if (topAt(doc, x, y) !== target) return;
    return liveButtons({ x, y }).find(button =>
      (!observedButton || button.direction === observedButton.direction && button.label === observedButton.label)
      && x >= button.rect.left && x < button.rect.right && y >= button.rect.top && y < button.rect.bottom);
  };
  const scrollButton = !hover && !multiClick && modifiers == null && hit === target && (observedButton || point != null)
    ? buttonAtPoint() : undefined;
  const markerAtPoint = () => topAt(doc, x, y) === receiver ? readMarker(receiver, x, y) : undefined;
  const scrollMarker = !hover && !multiClick && modifiers == null && hit === receiver && (observedMarker || point != null)
    ? markerAtPoint() : undefined;
  if (observedMarker && !scrollMarker) return { not_applied: 'The observed scroll marker is no longer visible at its position.' };
  const nearestScroll = () => {
    // A detached element lets us check the Web IDL option without scrolling anything.
    let supported = false;
    const options: ScrollIntoViewOptions & { readonly container: 'nearest' } = {
      behavior: 'instant', block: 'start', inline: 'start',
      get container(): 'nearest' { supported = true; return 'nearest'; },
    };
    doc.createElement('div').scrollIntoView(options);
    return supported ? options : undefined;
  };
  const markerScrollOptions = scrollMarker && !scrollMarker.column ? nearestScroll() : undefined;
  if (scrollMarker && !scrollMarker.column && !markerScrollOptions) {
    return { not_applied: 'This browser cannot scope the marker jump to its scroll container.' };
  }
  if (observedButton && !scrollButton) return { not_applied: 'The observed scroll button is no longer visible at its position.' };
  if (scrollButton && !scrollButton.enabled) return { not_applied: 'The scroller is already at the end in that direction.' };
  const sameScrollButton = () => {
    const live = buttonAtPoint();
    return live?.direction === scrollButton?.direction && live?.label === scrollButton?.label ? live : undefined;
  };
  const scrollOffset = () => scrollButton?.horizontal ? target.scrollLeft : target.scrollTop;
  const originalOffset = scrollOffset();
  const markerLeft = scrollMarker?.scroller.scrollLeft, markerTop = scrollMarker?.scroller.scrollTop;
  const sameMarker = () => {
    const live = markerAtPoint();
    return live?.scroller === scrollMarker?.scroller && live?.label === scrollMarker?.label
      && live?.column?.horizontal === scrollMarker?.column?.horizontal && live?.column?.offset === scrollMarker?.column?.offset;
  };
  const receiverAvailable = () => !receiver.matches('[aria-disabled="true"]')
    && !target.matches('[aria-disabled="true"]') && !inertOf(receiver);
  const receiverEnabled = () => receiverAvailable() && !receiver.matches(':disabled');
  const canHit = () => contextMenu ? receiverAvailable() : receiverEnabled();
  if (needsHit && !canHit()) return { not_applied: point != null
    ? 'The requested click position is on an inactive control.' : 'The click would land on an inactive control.' };
  const startUrl = doc.URL, startPageUrl = location.href;
  const hitsReceiver = () => {
    const aimed = point != null ? hitTarget(target.getBoundingClientRect()) : { x, y, hit: topAt(doc, x, y) };
    return receiver.isConnected && (within(target, receiver)
        || navigationHref !== undefined && sharedNavigation(receiver) === navigationHref) && (!needsHit || canHit())
      && (contextMenu || !target.matches(':disabled')) && aimed.x === x && aimed.y === y
      && aimed.hit === receiver && !coveringFrame(x, y);
  };
  const at = { composed: true, view: win, clientX: x, clientY: y, screenX: win.screenX + x,
    screenY: win.screenY + y, button: 0,
    ctrlKey: modifiers?.includes('Control') === true, altKey: modifiers?.includes('Alt') === true,
    shiftKey: modifiers?.includes('Shift') === true, metaKey: modifiers?.includes('Meta') === true };
  const pointer = (type: string, buttons: number, bubbles = true, button = 0) => receiver.dispatchEvent(new win.PointerEvent(type,
    { ...at, bubbles, cancelable: bubbles, button, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  const mouse = (type: string, buttons: number, detail: number, bubbles = true, button = 0) => receiver.dispatchEvent(new win.MouseEvent(type,
    { ...at, bubbles, cancelable: bubbles, button, buttons, detail }));
  const activateClick = (detail: 1 | 2 | 3, wasOpen: boolean | undefined) => observeFormEvents(receiver, () => {
    const init = {
      ...at, bubbles: true, cancelable: true, buttons: 0, detail, pointerId: 1, pointerType: 'mouse',
      clientX: Math.floor(at.clientX), clientY: Math.floor(at.clientY),
      screenX: Math.floor(at.screenX), screenY: Math.floor(at.screenY),
    };
    // Chrome retargets a marker's click to the originating element. A
    // synthetic pointer click on a link would also run its hyperlink default.
    const event = scrollMarker && receiver.closest('a[href]') ? new win.Event('click', init) : new win.PointerEvent('click', init);
    const clicked = receiver.dispatchEvent(event);
    if (clicked && disclosure && currentDisclosure() && hitsReceiver() && disclosure.open === wasOpen) {
      // Chromium's built-in summary is inside user-agent UI. Setting the
      // host's open state uses the native toggle event and details grouping.
      disclosure.open = !wasOpen;
    }
    return clicked;
  });
  const caretAtPoint = (px: number, py: number) => {
    const shadowRoots: ShadowRoot[] = [];
    for (let root = receiver.getRootNode(); root instanceof win.ShadowRoot; root = root.host.getRootNode()) {
      shadowRoots.push(root);
    }
    return doc.caretPositionFromPoint?.(px, py, { shadowRoots });
  };
  const selectAtPoint = (detail: 1 | 2 | 3, stillCurrent: () => boolean) => {
    if (at.ctrlKey || at.altKey || at.metaKey
      || receiver.closest('select, button, summary, img, video, audio')) return;
    const field = receiver.closest<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
    if (at.shiftKey && multiClick) return;
    if ((!field && multiClick && detail === 1) || !stillCurrent()) return;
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
      } else if (detail === 1) field.setSelectionRange(caret.offset, caret.offset);
      else if (detail === 3) {
        const value = field.value;
        const start = value.slice(0, caret.offset).lastIndexOf('\n') + 1;
        const newline = value.indexOf('\n', caret.offset);
        field.setSelectionRange(start, newline === -1 ? value.length : newline + 1);
      } else {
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
    if (!textNode && (detail !== 1 || !(node instanceof win.HTMLElement) || !node.isContentEditable)) return;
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
    const sameRange = (range: Range) => {
      const { startContainer, startOffset, endContainer, endOffset } = range;
      const text = range.toString();
      return () => startContainer.getRootNode() === tree && endContainer.getRootNode() === tree
        && range.startContainer === startContainer && range.startOffset === startOffset
        && range.endContainer === endContainer && range.endOffset === endOffset && range.toString() === text
        && (!atomic || win.getComputedStyle(atomic).userSelect === 'all');
    };
    const selectRange = (range: Range) => {
      const unchanged = sameRange(range);
      if (startSelection() && unchanged()) {
        selection.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
      }
    };
    const atomicRange = () => {
      if (!atomic || atomic.getRootNode() !== tree) return;
      // Use the first and last rendered text runs of the selectable block.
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
      if (!first || !last) return;
      bounds.setStart(first, 0);
      bounds.setEnd(last, last.nodeValue!.length);
      return bounds;
    };
    if (at.shiftKey) {
      const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
      const editor = editorOf(node);
      if (!anchorNode || anchorNode.getRootNode() !== tree || editorOf(anchorNode) !== editor
        || (!editor && receiver.closest('a:any-link, area[href]'))) return;
      const bounds = atomicRange();
      if (atomic && !bounds) return;
      const unchanged = bounds && sameRange(bounds);
      const toEnd = bounds?.comparePoint(anchorNode, anchorOffset) === -1;
      if (startSelection() && (!unchanged || unchanged()) && anchorNode.isConnected
        && editorOf(node) === editor && editorOf(anchorNode) === editor
        && selection.anchorNode === anchorNode && selection.anchorOffset === anchorOffset
        && selection.focusNode === focusNode && selection.focusOffset === focusOffset) {
        const head = bounds ? toEnd ? bounds.endContainer : bounds.startContainer : node;
        const headOffset = bounds ? toEnd ? bounds.endOffset : bounds.startOffset : offset;
        if (editorOf(head) === editor) selection.setBaseAndExtent(anchorNode, anchorOffset, head, headOffset);
      }
      return;
    }
    if (detail === 1) {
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
      const bounds = atomicRange();
      if (bounds) selectRange(bounds);
      return;
    }
    if (!textNode) return;
    if (detail === 3) {
      // Chromium expands a detached block range to the rendered paragraph.
      const paragraph: Range & { expand?: (unit: 'block') => void } = doc.createRange();
      paragraph.setStart(node, offset);
      paragraph.collapse(true);
      paragraph.expand?.('block');
      const editor = editorOf(node);
      if (!paragraph.collapsed && paragraph.startContainer.getRootNode() === tree && paragraph.endContainer.getRootNode() === tree
        && editorOf(paragraph.startContainer) === editor && editorOf(paragraph.endContainer) === editor) selectRange(paragraph);
      return;
    }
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
      if (css.rotate !== 'none' || css.perspective !== 'none'
        || css.scale !== 'none' && !css.scale.split(/\s+/).every(value => parseFloat(value) > 0)) return;
      if (css.transform !== 'none') {
        const matrix = new win.DOMMatrixReadOnly(css.transform);
        if (!matrix.is2D || matrix.a <= 0 || matrix.d <= 0 || matrix.b !== 0 || matrix.c !== 0) return;
      }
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
    const trackPosition = Math.min(travel, Math.max(0, position - thumb / 2));
    const ratio = trackPosition / travel;
    const fraction = reversed ? 1 - ratio : ratio;
    let value = (1 - fraction) * min + fraction * max;
    const ticks = input.list;
    if (ticks) {
      // Both pointer entry points use the native step conversion before
      // comparing enabled tick marks with the local pointer position.
      const range = doc.createElement('input');
      range.type = 'range';
      for (const name of ['min', 'max', 'step', 'value']) {
        const attribute = input.getAttribute(name);
        if (attribute !== null) range.setAttribute(name, attribute);
      }
      range.valueAsNumber = value;
      const stepValue = range.valueAsNumber;
      let closest: number | undefined;
      for (const option of ticks.options) {
        if (option.matches(':disabled')) continue;
        const tick = readNumber(option.value, NaN);
        if (!Number.isFinite(tick) || tick < min || tick > max) continue;
        range.valueAsNumber = tick;
        if (range.valueAsNumber !== tick) continue;
        if (closest === undefined || Math.abs(tick - stepValue) < Math.abs(closest - stepValue)
          || Math.abs(tick - stepValue) === Math.abs(closest - stepValue) && tick < closest) closest = tick;
      }
      if (closest !== undefined) {
        const tickFraction = (closest / 2 - min / 2) / (max / 2 - min / 2);
        const tickPosition = (reversed ? 1 - tickFraction : tickFraction) * travel;
        if (Math.abs(tickPosition - trackPosition) <= 5) value = closest;
      }
    }
    input.valueAsNumber = value;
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
  const shiftScrollbar = modifiers?.length === 1 && at.shiftKey;
  const scrollbarControls = point != null && !hover && !auxiliary && !multiClick && (!modifiers?.length || shiftScrollbar) && downloadWaitMs == null
    && !scrollButton && !scrollMarker && !backdrop ? world.recuedPageScrollbars : undefined;
  const scrollbar = scrollbarControls?.at(receiver, x, y);
  let pressedMarker: PageInteractionWorld['recuedMarkerFocus'];
  const focusScrollMarker = (current: () => boolean) => {
    if (scrollMarker && world.recuedScrollMarkers?.focus?.(scrollMarker, current, { pointer: true })) {
      pressedMarker = world.recuedMarkerFocus;
    }
  };
  const focusOnPress = (blurOnly = false) => {
    if (!blurOnly && scrollMarker) {
      focusScrollMarker(canPress);
      return;
    }
    if (!blurOnly && scrollButton) {
      scrollButtons?.focus(scrollButton, canPress, true);
      return;
    }
    const focusable = blurOnly ? null : backdrop ?? (scrollbar ? receiver
      : receiver.closest('a:any-link, area[href], button, input, select, textarea, summary, iframe, [tabindex], '
        + '[contenteditable]:not([contenteditable="false"])'));
    if (focusable !== null && typeof (focusable as HTMLElement).focus === 'function' && !focusable.matches(':disabled')) {
      const control = focusable as HTMLElement;
      // Pointer focus retains the browser's indicator policy for fields that
      // accept keyboard input and hosts that forward focus to another control.
      const useBrowserIndicator = control.isContentEditable || control.matches('select, textarea, iframe')
        || control instanceof win.HTMLInputElement && !/^(?:button|checkbox|image|radio|range|reset|submit)$/.test(control.type)
        || 'editContext' in control && control.editContext != null || shadowOf(control)?.delegatesFocus;
      control.focus({ preventScroll: true, ...(useBrowserIndicator ? {} : { focusVisible: false }) });
    } else if (doc.activeElement !== null && typeof (doc.activeElement as HTMLElement).blur === 'function') {
      (doc.activeElement as HTMLElement).blur();
    }
  };
  const pressAndRelease = (detail: 1 | 2 | 3, afterMouseDown?: () => void | (() => void)) => observeFormEvents(receiver, () => {
    // As in Chromium, cancelling pointerdown suppresses compatibility mouse
    // down/up events while still allowing the click.
    const rangeBefore = range?.value;
    const numberBefore = number?.value;
    const popoversBefore = popoverState();
    const pressed = pointer('pointerdown', 1);
    // A handler can recycle the record synchronously. Once the press
    // starts, stop the rest of the gesture and keep delivery uncertain.
    if (required && !canPress()) return false;
    const mouseDown = pressed && mouse('mousedown', 1, detail);
    if (required && !canPress()) return false;
    let finishSelection: (() => void) | undefined;
    let finishTextSelection: void | (() => void) = undefined;
    if (mouseDown) {
      if (range && rangeBefore !== undefined) finishSelection = moveRangeAtPoint(range, rangeBefore);
      if (!range || canPress() && guarded() && hitsReceiver() && receiverEnabled()) focusOnPress();
      if (required && !canPress()) return false;
      finishTextSelection = afterMouseDown?.();
      if (!range) {
        if (number && numberBefore !== undefined) finishSelection = spinNumber(number, numberBefore);
        else finishSelection = selectListboxOption();
      }
    }
    lightDismiss(popoversBefore);
    if (mouseDown && backdrop && canPress() && backdropAtPoint() === backdrop) {
      // The pointer target is the modal's backdrop, retargeted to the
      // dialog. Use its close request so the page can veto the dismissal.
      backdropClose = new Promise(resolve => {
        const finish = () => {
          win.clearTimeout(timeout);
          backdrop.removeEventListener('close', finish);
          resolve(undefined);
        };
        const timeout = win.setTimeout(finish, 250);
        backdrop.addEventListener('close', finish, { once: true });
        backdrop.requestClose();
        dismissedDialog = !backdrop.open;
        if (!dismissedDialog) finish();
      });
    }
    pointer('pointerup', 0);
    if (required && !canPress()) return false;
    if (pressed && mouse('mouseup', 0, detail)) {
      finishTextSelection?.();
      finishSelection?.();
    }
    return mouseDown;
  });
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
        const firstPress = pressAndRelease(1, () => selectAtPoint(1, current));
        if (!current()) return { uncertain: true };
        activateClick(1, firstOpen);
        // Let click handlers settle their DOM changes before the second press.
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (!current()) return { partial_clicks: 1 };
        const secondOpen = disclosure?.open;
        pressAndRelease(2, () => {
          if (firstPress) selectAtPoint(2, current);
        });
        if (!current()) return { partial_clicks: 1 };
        activateClick(2, secondOpen);
        if (!current()) return { partial_clicks: 2 };
        mouse('dblclick', 0, 2);
        if (clickCount === 3) {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          if (!current()) return { partial_clicks: 2 };
          const thirdOpen = disclosure?.open;
          pressAndRelease(3, () => selectAtPoint(3, current));
          if (!current()) return { partial_clicks: 2 };
          activateClick(3, thirdOpen);
        }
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
    && (!scrollMarker || sameMarker())
    && (!required || !targetMismatch(receiver) && rowChanged() === undefined && hitsReceiver() && canHit())
    && ((!needsHit && !spot.alternate && !disclosure && navigationHref === undefined) || hitsReceiver() && rowChanged() === undefined);
  const pointerDeliveryUncertain = async (): Promise<PageFieldAnswer> => {
    if (!required && location.hash === vignetteHash) {
      const cover = topAt(doc, x, y);
      if (cover && covering(cover)) await leaveVignette(cover);
    }
    // A pointer handler may already have changed the application. Even if the ad is gone,
    // leave the delivery uncertain so the caller verifies the page before any further write.
    return { uncertain: true };
  };
  const auxiliaryClick = (nativeControl = false): PageFieldAnswer => {
    const middle = button === 'middle';
    const code = middle ? 1 : 2;
    const buttons = middle ? 4 : 2;
    const link = middle ? composedAncestors(receiver).find(node => node.matches('a:any-link')) : undefined;
    const address = (): string | undefined => {
      if (!link?.isConnected || !link.matches('a:any-link') || link.hasAttribute('download')) return;
      try {
        const raw = link instanceof win.SVGAElement ? link.href.animVal : (link as HTMLAnchorElement).href;
        const url = new URL(raw, link.baseURI);
        if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
      } catch { /* An unavailable address has no background-tab default. */ }
    };
    const before = address();
    const disabledMenu = () => contextMenu && (receiver.matches(':disabled')
      || composedAncestors(receiver).some(node => node.matches(':disabled:not(fieldset)')));
    const startedDisabled = disabledMenu();
    // Chrome exposes contextmenu and auxclick from the media panel to the page.
    const pressed = !nativeControl && pointer('pointerdown', buttons, true, code);
    const skipMouse = startedDisabled || disabledMenu();
    const mouseDown = pressed && !skipMouse && canPress();
    const mouseDefault = mouseDown ? mouse('mousedown', buttons, 1, true, code) : pressed && skipMouse;
    // Chromium can deliver a page context menu on a disabled control.
    // Only an uncanceled press runs the focus default before that menu.
    if (contextMenu && mouseDefault && canPress()) focusOnPress(skipMouse || disabledMenu());
    const menu = contextMenu && canPress();
    if (menu) {
      receiver.dispatchEvent(new win.PointerEvent('contextmenu', {
        ...at, button: code, buttons, detail: 0, bubbles: true, cancelable: true,
        pointerId: 1, pointerType: 'mouse', isPrimary: true,
      }));
    }
    if (!nativeControl && receiver.isConnected && currentPage()) {
      pointer('pointerup', 0, true, code);
      if (mouseDown && !disabledMenu() && receiver.isConnected && currentPage()) mouse('mouseup', 0, 1, true, code);
    }
    if (!canPress()) return menu ? { outputs: { clicked: true } } : { uncertain: true };
    if (!middle && !menu) return { uncertain: true };
    const allowed = receiver.dispatchEvent(new win.PointerEvent('auxclick', {
      ...at, button: code, buttons: 0, detail: 1, bubbles: true, cancelable: true,
      pointerId: 1, pointerType: 'mouse', isPrimary: true,
    }));
    if (!allowed || before === undefined) return { outputs: { clicked: true } };
    // Chromium does not follow a scripted auxiliary click. Return the
    // unchanged address so the worker can apply the guarded tab default.
    return canPress() && address() === before ? { auxiliary_link: before } : { uncertain: true };
  };
  const ordinaryMediaClick = !auxiliary && !multiClick && !modifiers?.length;
  if (point != null && receiver === target && target instanceof win.HTMLMediaElement && target.controls
    && !hover && (ordinaryMediaClick || target instanceof win.HTMLVideoElement)) {
    const media = target;
    const audio = media instanceof win.HTMLAudioElement;
    const player = audio ? 'audio' : 'video';
    type Control = { part: 'play' } | { part: 'mute' } | { part: 'timeline'; time: number }
      | { part: 'volume'; volume: number } | { part: 'chrome-controls' };
    const controlAtPoint = (): Control | undefined => {
      const root = media.getRootNode();
      if (!(root instanceof win.Document || root instanceof win.ShadowRoot) || !canPress()) return;
      const path: string[] = [];
      for (let node: Element | null = media; node; node = node.parentElement) {
        const parent = node.parentNode as (Document | Element | ShadowRoot) | null;
        if (!parent) return;
        path.unshift(':nth-child(' + (Array.prototype.indexOf.call(parent.children, node) + 1) + ')');
      }
      const selector = path[0] + ':not(* > *)' + path.slice(1).map(part => ' > ' + part).join('');
      if (root.querySelector(selector) !== media) return;
      // Re-enabling pointer hits for measurement would override inherited
      // or layered author rules on the browser's parts. Decline the probe
      // when those declarations cannot be ruled out.
      const read = new Set<CSSStyleSheet>();
      let authorVisibility = false;
      let authorBarLayout = false;
      let authorPointerEvents = false;
      const affected = ['all', 'animation', 'transform', 'rotate', 'scale',
        'direction', 'writing-mode', 'appearance', '-webkit-appearance', 'clip-path'];
      const useSheet = (sheet: CSSStyleSheet): boolean => {
        if (read.has(sheet) || sheet.disabled || sheet.media.mediaText && !win.matchMedia(sheet.media.mediaText).matches) return true;
        read.add(sheet);
        try { return [...sheet.cssRules].every(useRule); }
        catch { return false; }
      };
      const useRule = (rule: CSSRule): boolean => {
        if (rule instanceof win.CSSImportRule) return !rule.styleSheet || useSheet(rule.styleSheet);
        if (rule instanceof win.CSSStyleRule && rule.selectorText.includes('::-webkit-media-controls')) {
          if (affected.some(property => rule.style.getPropertyValue(property))) return false;
          if (rule.style.getPropertyValue('pointer-events')) authorPointerEvents = true;
          if (rule.style.getPropertyValue('visibility')) {
            authorVisibility = true;
            // Hiding the volume slider alone does not change the rest of the button bar.
            if (rule.selectorText.split(',').some(selector => selector.includes('::-webkit-media-controls')
              && !selector.includes('::-webkit-media-controls-volume-slider'))) authorBarLayout = true;
          }
          if (rule.style.getPropertyValue('position') || rule.style.getPropertyValue('overflow')
            || rule.style.getPropertyValue('overflow-x') || rule.style.getPropertyValue('overflow-y')) authorBarLayout = true;
        }
        if (rule instanceof win.CSSMediaRule && !win.matchMedia(rule.conditionText).matches) return true;
        return !('cssRules' in rule) || [...(rule as CSSGroupingRule).cssRules].every(useRule);
      };
      if (![...root.styleSheets, ...root.adoptedStyleSheets].every(useSheet)) return;
      const bounds = media.getBoundingClientRect();
      const onRow = (px: number) => root.elementsFromPoint(px, y).includes(media);
      const fullRow = bounds.left >= 0 && bounds.right <= win.innerWidth
        && onRow(bounds.left + 1) && onRow(bounds.right - 1);
      const sheets = [...root.adoptedStyleSheets];
      const probe = new win.CSSStyleSheet();
      const hostOff = selector + '{pointer-events:none!important}';
      const hostHidden = selector + '{visibility:hidden!important}';
      const pseudo = (part: string) => ':where(' + selector + ')::-webkit-media-controls-' + part;
      const reveal = (parts: readonly string[], style = '') => hostHidden
        + '@layer {' + parts.map(pseudo).join(',') + '{visibility:visible;' + style + '}}';
      const allow = (part: string, clip = '') => part === 'volume-slider' ? reveal([part], clip)
        : hostOff + '@layer {' + pseudo(part) + '{pointer-events:auto;' + clip + '}}';
      const transformed = () => composedAncestors(media).some(node => {
        const style = win.getComputedStyle(node);
        return [style.transform, style.rotate, style.scale, style.perspective, style.offsetPath].some(value => value !== 'none');
      });
      const nativeControl: Control = { part: 'chrome-controls' };
      const buttonBarAtPoint = (): Control | undefined => {
        if (audio || authorBarLayout || transformed()) return;
        probe.replaceSync(hostHidden);
        if (win.getComputedStyle(media).visibility !== 'hidden' || root.elementFromPoint(x, y) === media) return;
        probe.replaceSync(reveal(['panel'], 'clip-path:inset(0) content-box!important;'));
        if (root.elementFromPoint(x, y) !== media) return;

        // The outer panel also covers the picture. Its visible buttons are
        // clipped to a separate row that spans the panel's content box.
        probe.replaceSync(hostHidden);
        const left = Math.max(0, bounds.left), right = Math.min(win.innerWidth, bounds.right);
        const spacing = Math.max(2, 12 * (media.currentCSSZoom || 1));
        const samples: number[] = [];
        for (let px = left + Math.min(spacing / 2, (right - left) / 2); px < right; px += spacing) {
          if (!onRow(px)) samples.push(px);
        }
        probe.replaceSync(reveal(['play-button', 'mute-button', 'fullscreen-button', 'toggle-closed-captions-button']));
        if (samples.some(onRow)) return nativeControl;
      };
      try {
        // User-agent shadow nodes are retargeted to the media host. Mask
        // pointer hits, then expose each candidate part individually. The
        // author can still hide parts or override their pointer behavior.
        root.adoptedStyleSheets = [...sheets, probe];
        if (authorPointerEvents) return buttonBarAtPoint();
        probe.replaceSync(hostOff);
        if (root.elementFromPoint(x, y) === media) return buttonBarAtPoint();
        const parts = ['play-button', 'mute-button', 'timeline', 'volume-slider'] as const;
        const hits = parts.filter(part => {
          if (part === 'volume-slider') {
            if (authorVisibility) return false;
            // During collapse the slider can still have width after Chrome has disabled its hits.
            // Mask by visibility here so the probe leaves its native pointer-events in force.
            probe.replaceSync(hostHidden);
            if (root.elementFromPoint(x, y) === media) return false;
          }
          probe.replaceSync(allow(part));
          return root.elementFromPoint(x, y) === media;
        });
        if (hits.length !== 1) return buttonBarAtPoint();
        if (!ordinaryMediaClick) return nativeControl;
        const part = hits[0]!;
        if (part === 'play-button') return { part: 'play' };
        if (part === 'mute-button') return { part: 'mute' };
        if (!fullRow || part === 'timeline' && (!Number.isFinite(media.duration) || media.duration <= 0)) return nativeControl;

        const style = win.getComputedStyle(media);
        if (style.writingMode !== 'horizontal-tb' || style.direction !== 'ltr' || transformed()) return nativeControl;
        // Clip the hit probe to the actual track's horizontal content box.
        // This excludes padding even when the control is resized by the page.
        probe.replaceSync(allow(part, 'clip-path:inset(-1000px 0) content-box!important;'));
        if (onRow(bounds.left) || onRow(bounds.right - 0.01)) return nativeControl;
        let inside: number | undefined = onRow(x) ? x : undefined;
        for (let index = 1; inside === undefined && index < 16; index++) {
          const sample = bounds.left + bounds.width * index / 16;
          if (onRow(sample)) inside = sample;
        }
        if (inside === undefined) return nativeControl;
        const boundary = (outside: number, inside: number) => {
          for (let pass = 0; pass < 16 && Math.abs(outside - inside) > 0.01; pass++) {
            const midpoint = (outside + inside) / 2;
            if (onRow(midpoint)) inside = midpoint;
            else outside = midpoint;
          }
          return (outside + inside) / 2;
        };
        // Chromium maps the range over the travel of its 12 CSS pixel thumb.
        const halfThumb = 6 * (media.currentCSSZoom || 1);
        const left = boundary(bounds.left, inside);
        const right = boundary(bounds.right, inside);
        const volumeSlider = part === 'volume-slider';
        // Blink stores slider bounds in 1/64 px layout units and floors the input point.
        const start = (volumeSlider ? Math.round(left * 64) / 64 : left) + halfThumb;
        const end = (volumeSlider ? Math.round(right * 64) / 64 : right) - halfThumb;
        if (end <= start) return nativeControl;
        const pointX = volumeSlider ? Math.floor(x * 64) / 64 : x;
        const proportion = Math.max(0, Math.min(1, (pointX - start) / (end - start)));
        return volumeSlider ? { part: 'volume', volume: proportion }
          : { part: 'timeline', time: proportion * media.duration };
      } catch {
        return;
      } finally {
        root.adoptedStyleSheets = sheets;
      }
    };
    const initialControl = controlAtPoint();
    if (initialControl?.part === 'chrome-controls' && !audio) {
      if (auxiliary) return auxiliaryClick(true);
      return { not_applied: "This point is on Chrome's native video controls. Choose a supported media control or a point on the video surface." };
    }
    if (initialControl?.part === 'chrome-controls' || !initialControl && audio) {
      return { not_applied: 'This point does not identify a supported native audio control.' };
    }
    if (initialControl) return clickWithDownload(() => {
      let control = initialControl;
      const source = media.currentSrc;
      const available = () => canPress() && media.controls && media.currentSrc === source;
      if (!media.matches(':focus')) {
        media.focus({ preventScroll: true });
        if (!available()) return { uncertain: true };
        const focusedControl = controlAtPoint();
        if (!focusedControl || focusedControl.part !== control.part) return { uncertain: true };
        control = focusedControl;
      }
      if (!available()) return { stale: true };
      const clicked: PageFieldAnswer = { outputs: { clicked: true } };
      if (control.part === 'mute') {
        const muted = !media.muted;
        media.muted = muted;
        return media.muted === muted ? clicked : { uncertain: true };
      }
      if (control.part === 'volume') {
        const { volume } = control;
        // The native slider shows zero while muted, and an unchanged thumb emits no input.
        if (volume === (media.muted ? 0 : media.volume)) return clicked;
        // Chrome delivers the slider input before its default action changes the player.
        media.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
        if (!available()) return { uncertain: true };
        media.volume = volume;
        media.muted = false;
        return media.volume === volume && !media.muted ? clicked : { uncertain: true };
      }
      if (control.part === 'play') {
        if (!media.paused) {
          media.pause();
          return media.paused ? clicked : { uncertain: true };
        }
        return new Promise<PageFieldAnswer>(resolve => {
          const timeout = win.setTimeout(() => resolve({ uncertain: true }), 3_000);
          media.play().then(() => {
            win.clearTimeout(timeout);
            resolve(available() && !media.paused ? clicked : { uncertain: true });
          }, (error: unknown) => {
            win.clearTimeout(timeout);
            resolve(error instanceof win.DOMException && error.name === 'NotAllowedError' && available()
              ? { not_applied: `Chrome refused ${player} playback under its autoplay policy.` } : { uncertain: true });
          });
        });
      }
      const { time } = control;
      const ranges = media.seekable;
      if (!Array.from({ length: ranges.length }, (_, i) => i).some(i => time >= ranges.start(i) && time <= ranges.end(i))) {
        return { not_applied: `The point on the ${player} timeline is outside its current seekable ranges.` };
      }
      if (media.currentTime === time && !media.seeking) return clicked;
      return new Promise<PageFieldAnswer>(resolve => {
        const finish = (answer: PageFieldAnswer) => {
          win.clearTimeout(timeout);
          media.removeEventListener('seeked', settled);
          resolve(answer);
        };
        const settled = (event: Event) => {
          if (!event.isTrusted || media.seeking) return;
          finish(available() && Math.abs(media.currentTime - time) <= (media.paused ? 0.02 : 0.1)
            ? clicked : { uncertain: true });
        };
        const timeout = win.setTimeout(() => finish({ uncertain: true }), 3_000);
        media.addEventListener('seeked', settled);
        try {
          media.currentTime = time;
          media.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
        } catch { finish({ uncertain: true }); }
      });
    });
  }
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
  if (hover) {
    if (!currentPage()) return { uncertain: true };
    type Invoker = HTMLElement & { interestForElement?: Element | null };
    const Interest = (win as typeof win & {
      InterestEvent?: new (type: string, init: { source: HTMLElement; cancelable: boolean }) => Event;
    }).InterestEvent;
    const source = Interest && composedAncestors(receiver).find((node): node is Invoker =>
      node instanceof win.HTMLElement && (node as Invoker).interestForElement != null);
    const destination = source && source.interestForElement;
    if (Interest && source && destination && win.CSS.supports('selector(:interest-source)')) {
      const interests = world.recuedHoverInterest ??= new WeakMap();
      const owners = world.recuedInterestTargets ??= new WeakMap();
      const popup = destination instanceof win.HTMLElement && destination.popover !== null ? destination : undefined;
      const isOpen = () => popup?.matches(':popover-open') === true;
      const valid = () => currentPage() && !doc.documentElement.hasAttribute('data-recued-owner-surface')
        && source.isConnected && source.ownerDocument === doc && !source.matches(':disabled')
        && destination.isConnected && destination.ownerDocument === doc && (!popup || popup.popover !== null)
        && source.interestForElement === destination && !inertOf(source) && !inertOf(destination);
      const delay = (phase: 'start' | 'end') => {
        const value = win.getComputedStyle(source).getPropertyValue('interest-delay-' + phase);
        if (value === 'normal') return 500;
        const ms = parseFloat(value) * (value.endsWith('ms') ? 1 : 1000);
        return ms >= 0 && ms <= 2_147_483_647 ? ms : undefined;
      };
      const enterDelay = delay('start');
      if (enterDelay !== undefined && valid() && receiverEnabled() && hitsReceiver()
        && !interests.has(source) && (!isOpen() || owners.has(destination))) {
        const lifetime = new win.AbortController();
        const options = { capture: true, signal: lifetime.signal };
        interests.set(source, lifetime);
        let opening = 0, closing = 0, releasing = false;
        const tracked = { release: (cancelable: boolean): boolean => {
          if (releasing) return false;
          if (ownsInterest() && valid() && !nativeInterest()) {
            releasing = true;
            try {
              if (!destination.dispatchEvent(new Interest('loseinterest', { source, cancelable }))) return false;
            } finally {
              releasing = false;
            }
          }
          retire();
          return true;
        } };
        const ownsInterest = () => owners.get(destination) === tracked;
        const retire = () => {
          win.clearTimeout(opening);
          win.clearTimeout(closing);
          if (interests.get(source) === lifetime) interests.delete(source);
          if (ownsInterest()) owners.delete(destination);
          lifetime.abort();
        };
        const belongs = (node: Element | null) => composedAncestors(node).includes(source);
        const nativeInterest = () => source.matches(':interest-source') || destination.matches(':interest-target');
        const mayGainInterest = () => {
          const position = positions.get(doc);
          if (lifetime.signal.aborted || !position || !valid() || nativeInterest()) return false;
          const hit = topAt(doc, position.x, position.y);
          return hit === position.target && belongs(hit) && !inertOf(hit) && !coveringFrame(position.x, position.y);
        };
        const move = (event: PointerEvent) => {
          if (event.pointerType !== 'mouse') return;
          if (!valid() || nativeInterest()) return retire();
          const other = event.type === 'pointerout' ? event.relatedTarget : event.target;
          const path = other instanceof win.Element ? composedAncestors(other) : [];
          if (path.includes(source) || ownsInterest() && path.includes(destination)) {
            win.clearTimeout(closing);
            closing = 0;
            return;
          }
          if (!ownsInterest()) return retire();
          const leaveDelay = delay('end');
          if (closing || leaveDelay === undefined) return;
          closing = win.setTimeout(() => {
            closing = 0;
            if (!valid() || nativeInterest() || !ownsInterest()) return retire();
            const hasFocusOrPointer = () => source.matches(':focus-within') || destination.matches(':hover, :focus-within');
            if (!hasFocusOrPointer() && tracked.release(true) && valid() && !nativeInterest()
              && !owners.has(destination) && !hasFocusOrPointer() && popup?.matches(':popover-open')) popup.hidePopover();
          }, leaveDelay);
        };
        doc.addEventListener('pointerout', move, options);
        doc.addEventListener('pointerover', move, options);
        win.addEventListener('pagehide', retire, options);
        popup?.addEventListener('beforetoggle', event => {
          if ((event as ToggleEvent).newState === 'closed' && ownsInterest() && !releasing) tracked.release(false);
        }, options);
        popup?.addEventListener('toggle', () => {
          if (!isOpen() && ownsInterest()) retire();
        }, options);
        opening = win.setTimeout(() => {
          if (!mayGainInterest()) return retire();
          const previous = owners.get(destination);
          if (previous) {
            if (!previous.release(true) || owners.has(destination) || !mayGainInterest()) return retire();
            if (popup?.matches(':popover-open')) popup.hidePopover();
          } else if (isOpen()) return retire();
          if (!mayGainInterest() || !destination.dispatchEvent(new Interest('interest', { source, cancelable: true }))
            || !mayGainInterest() || owners.has(destination)) return retire();
          // The destination may handle interest itself. Let the browser open
          // declarative popovers with the source set for focus and anchoring.
          owners.set(destination, tracked);
          if (!popup) return;
          try {
            if (!isOpen()) (popup.showPopover as (options: { source: HTMLElement }) => void)({ source });
          } finally {
            if (!isOpen()) retire();
          }
        }, enterDelay);
      }
    }
    return { outputs: { hovered: true } };
  }
  const beforePress = targetMismatch(receiver);
  if (beforePress) return { target_mismatch: beforePress };
  if (!canPress()) return pointerDeliveryUncertain();
  if (auxiliary) return auxiliaryClick();
  if (multiClick) return gesture();
  if (scrollbar && scrollbarControls) {
    return clickWithDownload(async () => {
      let movement: Promise<boolean> | undefined;
      pressAndRelease(1, () => {
        if (!canPress() || !hitsReceiver() || rowChanged() !== undefined) return;
        const live = scrollbarControls.at(receiver, x, y);
        if (!live || live.axis !== scrollbar.axis || live.part !== scrollbar.part || live.offset !== scrollbar.offset
          || live.part === 'thumb') return;
        const center = shiftScrollbar && !win.navigator.platform.startsWith('Mac');
        const next = center ? live.centeredOffset : live.offset + (live.part === 'after' ? live.pageStep : -live.pageStep);
        const offset = Math.max(live.minimum, Math.min(live.maximum, next));
        if (offset !== live.offset) movement = scrollbarControls.move(receiver, live.axis, offset);
      });
      // Scrollbar activation consumes the primary click. Keep the browser's
      // own scroll and scrollend events from the scroll operation.
      return (!movement || await movement) && canPress() ? undefined : { uncertain: true };
    });
  }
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
  const pressed = pressAndRelease(1, () => {
    if (query === undefined && !backdrop) return selectAtPoint(1, () => canPress() && hitsReceiver());
  });
  if (dismissedDialog ? !currentPage() || !receiver.isConnected : !canPress()) return pointerDeliveryUncertain();
  // The click, whose default action follows a link, submits a form or ticks a box.
  return clickWithDownload(() => {
    delete world.recuedPendingActivation;
    const control = doc === document && !scrollButton && !scrollMarker && downloadWaitMs == null
      && modifiers == null ? receiver.closest<HTMLElement>('button, input:is([type="button"], [type="submit"], [type="image"])') : null;
    const liveStatuses = () => [...doc.querySelectorAll<HTMLElement>(
      '[role="status"]:not([aria-live="off"]), [aria-live="polite"], [aria-live="assertive"]')]
      .filter(region => !region.closest('[aria-hidden="true"]') && region.checkVisibility({ checkVisibilityCSS: true }));
    const statusText = (region: HTMLElement) => region.innerText?.trim().slice(0, 256) ?? '';
    const before = control?.matches(':enabled') ? new Map(liveStatuses().map(region => [region, statusText(region)])) : undefined;
    const clicked = activateClick(1, wasOpen);
    if (before && control?.isConnected && control.matches(':disabled') && doc.URL === startUrl
      && liveStatuses().some(region => {
        const text = statusText(region);
        return text !== '' && before.get(region) !== text;
      })) {
      // A new visible live update and a disabled submitter can signal work on
      // a loaded document. Save the exact control for a passive settled read.
      world.recuedPendingActivation = { control, url: location.href, started: performance.now() };
    }
    if (backdropClose) return backdropClose;
    if (pressed && date?.type === 'date' && canPress()
      && (date.getRootNode() as Document | ShadowRoot).activeElement === date) rememberDatePoint(date);
    const settled = dismissedPopover ? new Promise<undefined>(resolve => win.setTimeout(resolve, 0, undefined)) : undefined;
    if (scrollButton) {
      if (clicked && canPress() && scrollOffset() === originalOffset) {
        const live = sameScrollButton();
        if (live) {
          // Emit the ordinary click first and give page handlers their veto.
          // Chromium does not expose a DOM click target for this generated control.
          target.scrollBy(live.horizontal ? { left: live.delta, behavior: 'instant' }
            : { top: live.delta, behavior: 'instant' });
        }
      }
      if (scrollOffset() !== originalOffset) {
        return scrollButtons?.settleFocus(scrollButton, () => currentPage() && guarded()) ?? settled;
      }
    }
    let markerActivated = false;
    if (clicked && scrollMarker && canPress() && scrollMarker.scroller.scrollLeft === markerLeft
      && scrollMarker.scroller.scrollTop === markerTop) {
      markerActivated = true;
      const { column, scroller, owner } = scrollMarker;
      if (column) scroller.scrollTo(column.horizontal ? { left: column.offset, behavior: 'instant' }
        : { top: column.offset, behavior: 'instant' });
      else owner.scrollIntoView(markerScrollOptions);
      // An accepted activation refocuses the marker after scrolling, even
      // if mousedown was canceled or a click handler moved focus elsewhere.
      if (!pressedMarker || world.recuedMarkerFocus !== pressedMarker) {
        focusScrollMarker(() => currentPage() && guarded() && owner.isConnected && scroller.isConnected
          && owner.ownerDocument === doc && scroller.ownerDocument === doc);
      }
    }
    const markerFocus = pressedMarker;
    if (markerFocus && world.recuedMarkerFocus === markerFocus && currentPage()) {
      const { scroller } = markerFocus.marker;
      markerFocus.left = scroller.scrollLeft;
      markerFocus.top = scroller.scrollTop;
      markerFocus.activated = markerActivated;
      if (markerActivated) return world.recuedScrollMarkers?.settleFocus(() => currentPage() && guarded()) ?? settled;
    }
    if (!clicked || !search || query === undefined || search.value !== query || !searchClearHit(search)) return settled;
    const focused = search.matches(':focus');
    const sameSearch = () => search.isConnected && search.ownerDocument === doc && currentPage() && search.type === 'search';
    const changes = world.recuedDeferredTextChanges ??= new WeakMap();
    if (focused && !changes.has(search)) {
      changes.set(search, query);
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
