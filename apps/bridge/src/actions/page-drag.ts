import type { BrowserDragTarget } from '@recued/contracts';
import type { PageFieldAnswer } from './page-fields.js';

/** Injected into one observed document. Dispatch the HTML drag sequence with one data transfer. */
export const dragPageElement = (
  start: BrowserDragTarget, drop: BrowserDragTarget, expectedUrl: string,
): PageFieldAnswer => {
  const samePage = () => location.href === expectedUrl && !document.documentElement.hasAttribute('data-recued-owner-surface');
  if (!samePage()) return { blocked: true };
  const refs = (globalThis as typeof globalThis & { recuedPageRefs?: { byRef: Map<string, Element> } }).recuedPageRefs;
  const find = (target: BrowserDragTarget): Element | undefined => {
    if (target.ref !== undefined) return refs?.byRef.get(target.ref);
    try {
      const matches = [...document.querySelectorAll(target.selector)].filter(element =>
        element.checkVisibility({ checkVisibilityCSS: true }));
      return matches.length === 1 ? matches[0] : undefined;
    } catch { return undefined; }
  };
  const source = find(start);
  const destination = find(drop);
  if (!source || !destination || source.ownerDocument !== document || destination.ownerDocument !== document
    || !source.isConnected || !destination.isConnected) {
    return { not_applied: 'The drag needs two current elements in the same observed document.' };
  }
  if (!(source instanceof HTMLElement) || source === destination || source.contains(destination)) {
    return { not_applied: 'The drag needs a distinct drop target outside its source.' };
  }
  const inside = (ancestor: Element, element: Element): boolean => {
    for (let at: Element | null = element; at; at = at.assignedSlot ?? at.parentElement ?? (at.getRootNode() as ShadowRoot).host ?? null) {
      if (at === ancestor) return true;
    }
    return false;
  };
  const available = (element: Element): boolean => {
    if (!element.isConnected || !element.checkVisibility({ checkVisibilityCSS: true })) return false;
    for (let at: Element | null = element; at; at = at.assignedSlot ?? at.parentElement ?? (at.getRootNode() as ShadowRoot).host ?? null) {
      if (at.matches(':disabled, [aria-disabled="true"], [aria-hidden="true"], [inert], [data-recued-owner-surface]')) return false;
    }
    for (const modal of document.querySelectorAll('dialog:modal, [aria-modal="true"]')) {
      if (modal.checkVisibility({ checkVisibilityCSS: true }) && !inside(modal, element)) return false;
    }
    return true;
  };
  type Point = { x: number; y: number };
  const hits = (element: Element, { x, y }: Point): boolean => {
    for (let at: Element | null = element; at;) {
      const root = at.getRootNode() as Document | ShadowRoot;
      const hit = root.elementFromPoint(x, y);
      if (hit === null || !inside(at, hit)) return false;
      at = (root as ShadowRoot).host ?? null;
    }
    return true;
  };
  const point = (element: Element, range?: Range): Point | undefined => {
    if (!available(element)) return;
    element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    for (const rect of range?.getClientRects() ?? [element.getBoundingClientRect()]) {
      const left = Math.max(0, rect.left), right = Math.min(innerWidth, rect.right);
      const top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom);
      if (right <= left || bottom <= top) continue;
      const candidate = { x: (left + right) / 2, y: (top + bottom) / 2 };
      if (hits(element, candidate)) return candidate;
    }
  };
  const caretIn = (root: Node) => {
    const shadowRoots: ShadowRoot[] = [];
    for (let scope = root; scope instanceof ShadowRoot; scope = scope.host.getRootNode()) shadowRoots.push(scope);
    return (at: Point) => document.caretPositionFromPoint?.(at.x, at.y, { shadowRoots });
  };
  const field = source instanceof HTMLTextAreaElement || source instanceof HTMLInputElement ? source : undefined;
  const pointOnFieldSelection = (control: HTMLTextAreaElement | HTMLInputElement, start: number, end: number): Point | undefined => {
    if (!available(control) || !control.checkVisibility({ checkOpacity: true })) return;
    control.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    const box = control.getBoundingClientRect();
    const left = Math.max(0, box.left), right = Math.min(innerWidth, box.right);
    const top = Math.max(0, box.top), bottom = Math.min(innerHeight, box.bottom);
    const style = getComputedStyle(control);
    const vertical = style.writingMode !== 'horizontal-tb';
    const [inlineStart, inlineEnd, blockStart, blockEnd] = vertical
      ? [top, bottom, left, right] : [left, right, top, bottom];
    const lineStep = Math.max(1, Math.min(8, parseFloat(style.fontSize) / 2));
    const position = (inline: number, block: number) => vertical ? { x: block, y: inline } : { x: inline, y: block };
    const caretAt = caretIn(control.getRootNode());
    // Text control carets are measured in the live value, including wrapping and scrolling.
    // A boundary hit alone can clamp to text far from the pointer. Use an interior caret
    // or the space between two distinct selected carets on the same line.
    for (let block = blockStart + 0.5; block < blockEnd; block += lineStep) {
      let previous: { offset: number; edge: number; line: number } | undefined;
      for (let inline = inlineStart + 0.5; inline < inlineEnd; inline++) {
        const caret = caretAt(position(inline, block));
        const rect = caret?.offsetNode === control && caret.offset >= start && caret.offset <= end
          ? caret.getClientRect() : null;
        const line = rect && (vertical ? rect.left : rect.top);
        if (!caret || !rect || line === null || block < line || block >= (vertical ? rect.right : rect.bottom)) {
          previous = undefined;
          continue;
        }
        const edge = vertical ? rect.top : rect.left;
        const middle = caret.offset > start && caret.offset < end ? edge
          : previous && previous.line === line && previous.offset !== caret.offset && previous.edge !== edge
            ? (previous.edge + edge) / 2 : undefined;
        if (middle !== undefined && middle >= inlineStart && middle < inlineEnd) {
          const candidate = position(middle, block);
          const at = caretAt(candidate);
          if (at?.offsetNode === control && at.offset >= start && at.offset <= end && hits(control, candidate)) return candidate;
        }
        previous = { offset: caret.offset, edge, line };
      }
    }
  };
  const selectedText = (): { text: string; startNode: Node; startOffset: number; endNode: Node; endOffset: number;
    range?: Range; value?: string } | undefined => {
    const root = source.getRootNode() as Document | (ShadowRoot & { getSelection?: () => Selection | null });
    if (field) {
      const { selectionStart: startOffset, selectionEnd: endOffset, value, type } = field;
      if (root.activeElement !== field || startOffset === null || endOffset === null || endOffset <= startOffset
        || type === 'password' || getComputedStyle(field).userSelect === 'none'
        || /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i.test(field.autocomplete)) return;
      const text = value.slice(startOffset, endOffset);
      if (text.trim()) return { text, startNode: field, startOffset, endNode: field, endOffset, value };
      return;
    }
    const selection = root.getSelection?.() ?? document.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1 || source.isContentEditable) return;
    const range = selection.getRangeAt(0);
    if (!source.contains(range.commonAncestorContainer)) return;
    const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    if (range.startContainer.nodeType === Node.TEXT_NODE) walker.currentNode = range.startContainer;
    let node = walker.currentNode.nodeType === Node.TEXT_NODE ? walker.currentNode : walker.nextNode();
    for (; node; node = walker.nextNode()) {
      if (range.intersectsNode(node) && node.textContent?.trim()) {
        const parent = node.parentElement;
        if (!parent || parent.isContentEditable || !parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
          || parent.closest('input,textarea,select,[aria-hidden="true"],[inert],[data-recued-owner-surface]')) return;
      }
      if (node === range.endContainer) break;
    }
    const text = selection.toString();
    if (text.trim()) return {
      range, text, startNode: range.startContainer, startOffset: range.startOffset,
      endNode: range.endContainer, endOffset: range.endOffset,
    };
  };
  const selected = source.draggable ? undefined : selectedText();
  if (!source.draggable && !selected) return { not_applied: 'The source needs a draggable element or visible selected text.' };
  const end = point(destination);
  const begin = field && selected ? pointOnFieldSelection(field, selected.startOffset, selected.endOffset) : point(source, selected?.range);
  const currentSelection = selected && selectedText();
  if (!begin || !end || !samePage() || find(start) !== source || find(drop) !== destination
    || selected && (!currentSelection || currentSelection.text !== selected.text || currentSelection.value !== selected.value
      || currentSelection.startNode !== selected.startNode || currentSelection.startOffset !== selected.startOffset
      || currentSelection.endNode !== selected.endNode || currentSelection.endOffset !== selected.endOffset)) {
    return { not_applied: 'The drag source or drop target is covered, unavailable, or changed.' };
  }
  // A drag from a DOM selection starts on the selected text under the
  // pointer, even when the act names its containing paragraph.
  const selectedCaret = selected?.range && caretIn(source.getRootNode())(begin);
  if (selected?.range && (!selectedCaret || selectedCaret.offsetNode.nodeType !== Node.TEXT_NODE
    || !source.contains(selectedCaret.offsetNode)
    || selected.range.comparePoint(selectedCaret.offsetNode, selectedCaret.offset) !== 0)) {
    return { not_applied: 'The selected text is no longer under the drag start.' };
  }
  const dragOrigin = selectedCaret?.offsetNode ?? source;
  const textField = () => {
    if (!(destination instanceof HTMLTextAreaElement || destination instanceof HTMLInputElement)
      || destination.selectionStart === null || destination.matches('input[type="password"], [aria-readonly="true"]') || destination.readOnly
      || /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i.test(destination.autocomplete)) return;
    return destination;
  };
  const dropCurrent = (at: Point) => samePage() && find(drop) === destination && available(destination) && hits(destination, at);
  const richDropAt = (at: Point) => {
    if (!(destination instanceof HTMLElement) || !destination.isContentEditable) return;
    const root = destination.getRootNode() as Document | ShadowRoot;
    const target = root.elementFromPoint(at.x, at.y);
    if (!(target instanceof HTMLElement) || !destination.contains(target) || !target.isContentEditable) return;
    let editor = target;
    while (editor.parentElement?.isContentEditable) editor = editor.parentElement;
    const caret = caretIn(root)(at);
    if (!caret || !target.contains(caret.offsetNode) || !available(target)
      || target.closest('[aria-readonly="true"]') || !available(editor)) return;
    const node = caret.offsetNode;
    const extent = node.nodeType === Node.TEXT_NODE ? node.textContent?.length ?? 0 : node.childNodes.length;
    if (caret.offset < 0 || caret.offset > extent) return;
    return { root, target, editor, node, offset: caret.offset, content: node.textContent, mode: editor.contentEditable };
  };
  const insertText = (editor: HTMLElement, root: Document | ShadowRoot, text: string, report: (event: InputEvent) => void) => {
    const normalizeInput = (event: Event) => {
      if (!(event instanceof InputEvent) || !event.isTrusted || event.inputType !== 'insertText'
        || event.composedPath()[0] !== editor) return;
      event.stopImmediatePropagation();
      report(event);
    };
    window.addEventListener('input', normalizeInput, true);
    if (root !== document) root.addEventListener('input', normalizeInput, true);
    try { return document.execCommand('insertText', false, text); }
    finally {
      window.removeEventListener('input', normalizeInput, true);
      if (root !== document) root.removeEventListener('input', normalizeInput, true);
    }
  };
  const insertDropText = (field: HTMLInputElement | HTMLTextAreaElement, text: string, at: Point): boolean => {
    const { value, type } = field;
    const root = field.getRootNode() as Document | ShadowRoot;
    const usable = () => dropCurrent(at) && textField() === field && field.type === type && root.activeElement === field;
    field.focus({ preventScroll: true });
    if (!usable() || field.value !== value) return false;
    const caret = caretIn(root)(at);
    const offset = value === '' ? 0 : caret?.offsetNode === field ? caret.offset : undefined;
    if (offset === undefined || offset < 0 || offset > value.length) return false;
    field.setSelectionRange(offset, offset);
    const edit = { inputType: 'insertFromDrop', data: text, bubbles: true, composed: true };
    if (!field.dispatchEvent(new InputEvent('beforeinput', { ...edit, cancelable: true }))) return true;
    if (!usable() || field.value !== value || field.selectionStart !== offset || field.selectionEnd !== offset) return false;
    return insertText(field, root, text, event => {
      // The native edit keeps undo and length handling. Report the gesture
      // that caused the edit and select the inserted text as Chromium does.
      const size = field.value.length - value.length;
      if (usable() && size > 0) field.setSelectionRange(offset, offset + size);
      field.dispatchEvent(new InputEvent('input', { ...edit, data: event.data ?? field.value.slice(offset, offset + size) }));
    });
  };
  const transfer = new DataTransfer();
  if (selected) {
    transfer.setData('text/plain', selected.text);
  } else if (source instanceof HTMLAnchorElement && source.hasAttribute('href')
    && (source.protocol === 'https:' || source.protocol === 'http:') && !source.username && !source.password) {
    // Seed ordinary link data before dragstart so the page can replace it.
    const url = source.href;
    transfer.setData('text/uri-list', url);
    transfer.setData('text/plain', url);
    const link = document.createElement('a');
    link.href = url;
    link.textContent = source.innerText || url;
    transfer.setData('text/html', link.outerHTML);
  }
  const insertRichDropText = (plan: NonNullable<ReturnType<typeof richDropAt>>, text: string, at: Point): boolean => {
    const { root, editor, target, node, offset, content, mode } = plan;
    const current = () => {
      const now = richDropAt(at);
      return dropCurrent(at) && now?.root === root && now.editor === editor && now.target === target
        && now.node === node && now.offset === offset && now.content === content && now.mode === mode;
    };
    if (!current()) return false;
    editor.focus({ preventScroll: true });
    if (root.activeElement !== editor || !current()) return false;
    const selection = (root as Document | (ShadowRoot & { getSelection?: () => Selection | null })).getSelection?.();
    if (!selection) return false;
    selection.collapse(node, offset);
    const range = selection.rangeCount === 1 ? selection.getRangeAt(0) : undefined;
    if (!range?.collapsed || range.startContainer !== node || range.startOffset !== offset) return false;
    const edit = { inputType: 'insertFromDrop', dataTransfer: transfer, bubbles: true, composed: true };
    const targetRanges = mode === 'plaintext-only' ? [] : [new StaticRange(range)];
    if (!target.dispatchEvent(new InputEvent('beforeinput', { ...edit, targetRanges, cancelable: true }))) return true;
    if (root.activeElement !== editor || !current()
      || !selection.isCollapsed || selection.anchorNode !== node || selection.anchorOffset !== offset) return false;
    return insertText(editor, root, text, () => editor.dispatchEvent(new InputEvent('input', edit)));
  };
  const fire = (target: Node, type: string, at: Point) =>
    target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: transfer,
      clientX: at.x, clientY: at.y }));
  if (!fire(dragOrigin, 'dragstart', begin)) return { not_applied: 'The page cancelled the drag start.' };
  let endAt = begin;
  let receiver: Element | undefined;
  let dropped = false;
  try {
    const targetNow = samePage() && find(drop) === destination ? point(destination) : undefined;
    if (!targetNow) return { uncertain: true };
    endAt = targetNow;
    receiver = richDropAt(endAt)?.target ?? destination;
    fire(dragOrigin, 'drag', begin);
    fire(receiver, 'dragenter', endAt);
    const custom = !fire(receiver, 'dragover', endAt);
    const field = textField();
    const rich = richDropAt(endAt);
    const text = transfer.getData('text/plain');
    // A native text field or editing host can accept text by default.
    if (!custom && ((!field && !rich) || text === '')) {
      return { not_applied: 'The page did not accept a drop at that target.' };
    }
    if (!dropCurrent(endAt) || (rich?.target ?? destination) !== receiver) return { uncertain: true };
    const valueBeforeDrop = field?.value;
    const typeBeforeDrop = field?.type;
    const useDefault = fire(receiver, 'drop', endAt);
    dropped = true;
    if (useDefault && field && text !== '' && field.value === valueBeforeDrop) {
      if (field.type !== typeBeforeDrop || !insertDropText(field, text, endAt)) return { uncertain: true };
    } else if (useDefault && rich && text !== '' && !insertRichDropText(rich, text, endAt)) {
      return { uncertain: true };
    }
    return { outputs: { dropped: true } };
  } finally {
    if (receiver && !dropped) fire(receiver, 'dragleave', endAt);
    fire(dragOrigin, 'dragend', endAt);
  }
};
