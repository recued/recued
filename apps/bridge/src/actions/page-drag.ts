import type { BrowserClickModifier, BrowserDragTarget } from '@recued/contracts';
import type { PageFieldAnswer } from './page-fields.js';
import type { PageInteractionWorld } from './page-inspect.js';

/** Expose drag effects and pointer capture for this gesture's synthetic events.
 * The isolated script retains target validation and ownership of all edits. */
export const armPageDragEffects = (expectedUrl: string, type: string, approved?: readonly string[]): boolean => {
  if (location.href !== expectedUrl || document.documentElement.hasAttribute('data-recued-owner-surface')) return false;
  const documents = new Map<Document, string>([[document, expectedUrl]]);
  if (approved) {
    const allowed = new Set(approved);
    for (const [root] of documents) {
      for (const host of root.querySelectorAll<HTMLIFrameElement>('iframe, frame')) {
        const child = host.contentDocument;
        if (child?.defaultView && child.documentElement && allowed.has(child.URL)
          && !child.documentElement.hasAttribute('data-recued-owner-surface')) {
          if (documents.size >= 64) return false;
          documents.set(child, child.URL);
        }
      }
    }
    if (approved.some(url => ![...documents.values()].includes(url))) return false;
  }
  const lifetime = new AbortController();
  const timer = setTimeout(() => lifetime.abort(), 2_000);
  const expose = (event: DragEvent) => {
    const transfer = event.dataTransfer;
    const doc = (event.currentTarget as Window).document;
    if (!transfer || event.isTrusted || doc.URL !== documents.get(doc)
      || doc.documentElement.hasAttribute('data-recued-owner-surface')) return;
    const [phase, initialAllowed, initialEffect] = transfer.getData(type).split('/');
    if (phase !== event.type) return;
    transfer.clearData(type);
    let allowed = initialAllowed, effect = initialEffect;
    const report = () => transfer.setData(type, allowed + '/' + effect);
    Object.defineProperties(transfer, {
      effectAllowed: { configurable: true, get: () => allowed, set: (value: unknown) => {
        if (phase !== 'dragstart' || typeof value !== 'string'
          || !/^(?:none|copy|copyLink|copyMove|link|linkMove|move|all|uninitialized)$/.test(value)) return;
        allowed = value;
        report();
      } },
      dropEffect: { configurable: true, get: () => effect, set: (value: unknown) => {
        if ((phase !== 'dragenter' && phase !== 'dragover') || typeof value !== 'string' || !/^(?:none|copy|link|move)$/.test(value)) return;
        effect = value;
        report();
      } },
    });
    if (phase === 'dragend') {
      lifetime.abort();
      clearTimeout(timer);
    }
  };
  const channel = type + ':pointer';
  for (const [doc, url] of documents) {
    const win = doc.defaultView as (Window & typeof globalThis) | null;
    if (!win) continue;
    for (const phase of ['dragstart', 'drag', 'dragenter', 'dragover', 'dragleave', 'drop', 'dragend']) {
      win.addEventListener(phase, expose as EventListener, { capture: true, signal: lifetime.signal });
    }
    // Synthetic events do not create a browser pointer in the active-buttons
    // state. Provide capture for this one pointer during the synchronous drag.
    const proto = win.Element.prototype;
    const live = () => win.document === doc && doc.URL === url && !!doc.documentElement
      && !doc.documentElement.hasAttribute('data-recued-owner-surface');
    let pointer: number | undefined;
    let pending: Element | undefined;
    let pressed = false;
    let restore = () => {};
    lifetime.signal.addEventListener('abort', () => restore(), { once: true });
    doc.addEventListener(channel, event => {
      const detail = (event as CustomEvent<unknown>).detail;
      const match = !event.isTrusted && typeof detail === 'string' && /^(start|read|lift|release|finish)\/(\d+)$/.exec(detail);
      if (!match) return;
      const phase = match[1], id = Number(match[2]);
      if (phase === 'finish' && id === pointer) {
        clearTimeout(timer);
        lifetime.abort();
      } else if (!live()) return;
      else if (phase === 'start') {
        const pressPath = event.composedPath();
        const scope = pressPath[0];
        if (pointer !== undefined || id < 0x40000000 || id > 0x7fffffff || !(scope instanceof win.Element)) return;
        const inScope = (element: Element) => {
          // The app may delegate the press to an enclosing control.
          if (pressPath.includes(element)) return true;
          for (let at: Element | null = element; at; at = at.assignedSlot ?? at.parentElement
            ?? (at.getRootNode() as ShadowRoot).host ?? null) {
            if (at === scope) return true;
          }
          return false;
        };
        const names = ['setPointerCapture', 'hasPointerCapture', 'releasePointerCapture'] as const;
        const originals = names.map(name => Object.getOwnPropertyDescriptor(proto, name));
        if (originals.some(original => !original?.configurable || typeof original.value !== 'function')) return;
        const intercept = (name: typeof names[number], original: (id: number) => unknown) => function (this: Element, requested: number) {
          if (requested !== pointer || !live() || !(this instanceof win.Element) || this.ownerDocument !== doc) {
            return Reflect.apply(original, this, [requested]);
          }
          if (name === 'hasPointerCapture') return pending === this;
          if (name === 'releasePointerCapture') {
            if (pending === this) pending = undefined;
          } else if (pressed && this.isConnected && inScope(this)) pending = this;
        };
        const wrappers = names.map((name, i) => intercept(name, originals[i]!.value));
        restore = () => {
          pointer = undefined;
          pending = undefined;
          pressed = false;
          for (const [i, name] of names.entries()) {
            if (Object.getOwnPropertyDescriptor(proto, name)?.value === wrappers[i]) {
              Object.defineProperty(proto, name, originals[i]!);
            }
          }
        };
        try {
          names.forEach((name, i) => Object.defineProperty(proto, name, { ...originals[i], value: wrappers[i] }));
        } catch {
          restore();
          return;
        }
        pointer = id;
        pressed = true;
      } else {
        if (pointer !== id) return;
        if (phase === 'read' && pending?.isConnected) {
          pending.dispatchEvent(new win.Event(channel + ':target', { bubbles: true, composed: true }));
        } else if (phase === 'lift') pressed = false;
        else if (phase === 'release') { pressed = false; pending = undefined; }
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true, signal: lifetime.signal });
  }
  return true;
};

export type FrameDragBinding = { readonly urls: readonly string[] } & (
  | { readonly source_ref: string; readonly drop_ref: string }
  | { readonly intermediate: readonly string[] }
);

/** Deliver a pointer gesture or an HTML drag from the observed page. */
export const dragPageElement = (
  start: BrowserDragTarget, drop: BrowserDragTarget, expectedUrl: string, effectType?: string | null,
  approved?: FrameDragBinding | null, modifiers?: readonly BrowserClickModifier[] | null,
  allowPointerDrag = false,
): PageFieldAnswer | { frame_drag: FrameDragBinding } | Promise<PageFieldAnswer> => {
  const samePage = () => location.href === expectedUrl && !document.documentElement.hasAttribute('data-recued-owner-surface');
  if (!samePage()) return { blocked: true };
  type Print = Record<string, string>;
  const world = globalThis as typeof globalThis & PageInteractionWorld & { recuedPageRefs?: {
    byRef: Map<string, Element>; byElement: WeakMap<Element, string>;
    seen?: WeakMap<Element, Print>; print?: (element: Element) => Print;
  } };
  const refs = world.recuedPageRefs;
  const find = (target: BrowserDragTarget): Element | undefined => {
    if (target.ref !== undefined) return refs?.byRef.get(target.ref);
    try {
      const matches = [...document.querySelectorAll(target.selector)].filter(element =>
        element.checkVisibility({ checkVisibilityCSS: true }));
      if (matches.length !== 0) return matches.length === 1 ? matches[0] : undefined;
      // A selector can name a visible ref recorded while reading a same-origin
      // frame. Do not search unobserved frames or choose between duplicates.
      const inFrames = new Set<Element>();
      for (const node of refs?.byRef.values() ?? []) {
        if (node.ownerDocument !== document && node.isConnected && node.matches(target.selector)
          && node.checkVisibility({ checkVisibilityCSS: true })) inFrames.add(node);
        if (inFrames.size > 1) return;
      }
      return inFrames.values().next().value;
    } catch { return undefined; }
  };
  const source = find(start);
  const destination = find(drop);
  if (!source?.isConnected || !destination?.isConnected) {
    return { not_applied: 'The drag needs two current elements on the observed page.' };
  }
  const sourceWin = source.ownerDocument.defaultView as (Window & typeof globalThis) | null;
  if (!sourceWin || !(source instanceof sourceWin.HTMLElement)) return { not_applied: 'The drag needs an HTML source.' };
  const image = source instanceof sourceWin.HTMLImageElement ? source : undefined;
  const nativeDragAllowedByCss = () => sourceWin.getComputedStyle(source).getPropertyValue('-webkit-user-drag') !== 'none';
  const sameTarget = start.ref !== undefined ? start.ref === drop.ref : start.selector === drop.selector;
  const modified = Boolean(modifiers?.length);
  const shiftSelection = sameTarget && modifiers?.length === 1 && modifiers[0] === 'Shift';
  const altSelection = sameTarget && modifiers?.length === 1 && modifiers[0] === 'Alt';
  const copyFieldSelection = sameTarget && modifiers?.length === 1 && modifiers[0] === 'Control';
  const extendEditor = shiftSelection && source.isContentEditable;
  if (modified && sameTarget && !shiftSelection && !altSelection && !copyFieldSelection) {
    return { not_applied: 'These drag modifiers need separate targets.' };
  }
  const shiftRefusal = { not_applied: 'A Shift-drag within one element needs two points and a live selection or caret in that element.' };
  const altRefusal = { not_applied: 'An Alt-drag within one element needs two points on the text of the same link.' };
  if (altSelection && !source.matches('a:any-link')) return altRefusal;
  const acrossFrames = source.ownerDocument !== destination.ownerDocument;
  const pointerSource = allowPointerDrag && (!source.draggable || altSelection) && !source.isContentEditable
    && !source.closest('input, textarea, select, [aria-readonly="true"]');
  const listbox = source.closest<HTMLSelectElement>('select[multiple]');
  const rangeListbox = listbox && !modifiers?.length && (
    source === listbox && destination === listbox && start.point && drop.point
    || source instanceof sourceWin.HTMLOptionElement && destination instanceof sourceWin.HTMLOptionElement
      && destination.closest('select') === listbox
  ) ? listbox : null;
  const frameDrag = source.ownerDocument !== document || destination.ownerDocument !== document;
  type Frame = { doc: Document; url: string; host: Element | null };
  const frameRoute = (initial: Document): Frame[] | undefined => {
    const frames: Frame[] = [];
    for (let at = initial; frames.length < 32;) {
      const view = at.defaultView;
      if (!view || view.document !== at || !at.documentElement || at.documentElement.hasAttribute('data-recued-owner-surface')) return;
      const url = at.URL;
      if (url !== 'about:blank' && url !== 'about:srcdoc' && new URL(url).origin !== location.origin) return;
      const host = at === document ? null : view.frameElement;
      frames.push({ doc: at, url, host });
      if (at === document) return frames;
      if (!host?.isConnected || !['iframe', 'frame'].includes(host.localName)
        || (host as HTMLIFrameElement).contentDocument !== at) return;
      at = host.ownerDocument;
    }
  };
  const observedRef = (element: Element): string | undefined => {
    const ref = refs?.byElement.get(element);
    const seen = refs?.seen?.get(element);
    if (ref && refs?.byRef.get(ref) === element && seen && refs.print
      && JSON.stringify(seen) === JSON.stringify(refs.print(element))) return ref;
  };
  const frames = new Map<Document, Frame>();
  if (frameDrag) {
    const origins = frameRoute(source.ownerDocument);
    const destinations = frameRoute(destination.ownerDocument);
    const source_ref = observedRef(source), drop_ref = observedRef(destination);
    if (!origins || !destinations || !source_ref || !drop_ref
      || !rangeListbox && !pointerSource && (source === destination || !source.draggable)) {
      return { not_applied: 'A frame drag requires an observed source and destination in the same-origin frame tree.' };
    }
    for (const frame of [...origins, ...destinations]) frames.set(frame.doc, frame);
    const urls = [...frames.values()].map(frame => frame.url);
    if (!approved) return { frame_drag: { source_ref, drop_ref, urls } };
    if ('intermediate' in approved || approved.source_ref !== source_ref || approved.drop_ref !== drop_ref
      || approved.urls.length !== urls.length
      || urls.some((url, index) => url !== approved.urls[index])) return { stale: true };
  } else if (approved && (!pointerSource || !('intermediate' in approved))) return { stale: true };
  const currentFrames = () => {
    if (frames.size === 0) return true;
    try {
      return [...frames.values()].every(({ doc, host, url }) => doc.URL === url && doc.defaultView?.document === doc
        && !!doc.documentElement && !doc.documentElement.hasAttribute('data-recued-owner-surface')
        && (host === null || host.isConnected && (host as HTMLIFrameElement).contentDocument === doc));
    } catch { return false; }
  };
  const held = {
    ctrlKey: modifiers?.includes('Control') === true, altKey: modifiers?.includes('Alt') === true,
    shiftKey: modifiers?.includes('Shift') === true, metaKey: modifiers?.includes('Meta') === true,
  };
  if (source === destination && !sameTarget) return { not_applied: 'The drag endpoints resolve to the same control.' };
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
    for (const modal of element.ownerDocument.querySelectorAll('dialog:modal, [aria-modal="true"]')) {
      if (modal.checkVisibility({ checkVisibilityCSS: true }) && !inside(modal, element)) return false;
    }
    return true;
  };
  const ancestors = (element: Element | null) => {
    const path: Element[] = [];
    for (let node = element; node; node = node.assignedSlot ?? node.parentElement
      ?? (node.getRootNode() as ShadowRoot).host ?? null) path.push(node);
    return path;
  };
  const commonElement = (first: Element, second: Element): Element | undefined => {
    for (let at: Element | null = first; at; at = at.parentElement) {
      if (at.contains(second)) return at;
    }
  };
  const interactive = 'a:any-link, area[href], button, input, textarea, select, summary, label, [draggable="true"], '
    + 'audio[controls], video[controls], [role~="link"], '
    + '[role~="button"], [role~="slider"], [role~="textbox"], [role~="spinbutton"], [role~="scrollbar"], [role~="option"]';
  const textContext = (scope: Element, element: Element) => {
    if ((element instanceof sourceWin.HTMLElement && element.isContentEditable) || !available(element)) return;
    let boundary: { element: Element; mode: 'all' | 'none' } | undefined;
    for (const part of ancestors(element).reverse()) {
      if (part.matches(interactive) && !(altSelection && part === source)) return;
      const { userSelect } = sourceWin.getComputedStyle(part);
      if (userSelect === 'all' || userSelect === 'none') {
        if (boundary?.mode !== userSelect) boundary = { element: part, mode: userSelect };
      } else if (userSelect !== 'auto') boundary = undefined;
    }
    if (!boundary || scope.contains(boundary.element)) return { boundary };
  };
  const renderedRuns = (container: Element, include?: (element: Element) => boolean) => {
    const range = container.ownerDocument.createRange();
    return container.ownerDocument.createTreeWalker(container, sourceWin.NodeFilter.SHOW_TEXT, {
      acceptNode: leaf => {
        const element = leaf.parentElement;
        if (!leaf.nodeValue || !element || !element.checkVisibility({ checkVisibilityCSS: true }) || include && !include(element)) {
          return sourceWin.NodeFilter.FILTER_REJECT;
        }
        range.selectNodeContents(leaf);
        return [...range.getClientRects()].some(rect => rect.width > 0 && rect.height > 0)
          ? sourceWin.NodeFilter.FILTER_ACCEPT : sourceWin.NodeFilter.FILTER_REJECT;
      },
    });
  };
  type Point = { x: number; y: number };
  const localHit = (element: Element, { x, y }: Point): boolean => {
    for (let at: Element | null = element; at;) {
      const root = at.getRootNode() as Document | ShadowRoot;
      const hit = root.elementFromPoint(x, y);
      if (hit === null || !inside(at, hit)) return false;
      at = (root as ShadowRoot).host ?? null;
    }
    return true;
  };
  const framePlane = (host: Element) => {
    const element = host as HTMLElement;
    if (!available(element) || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      || element.offsetWidth === 0 || element.offsetHeight === 0) return;
    const box = element.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    const style = element.ownerDocument.defaultView?.getComputedStyle(element);
    const sx = box.width / element.offsetWidth, sy = box.height / element.offsetHeight;
    return { sx, sy,
      x: box.left + (element.clientLeft + (parseFloat(style?.paddingLeft ?? '') || 0)) * sx,
      y: box.top + (element.clientTop + (parseFloat(style?.paddingTop ?? '') || 0)) * sy };
  };
  const documentPlane = (doc: Document) => {
    if (doc !== document && !frames.has(doc)) return;
    let x = 0, y = 0, sx = 1, sy = 1;
    for (let frame = frames.get(doc); frame?.host; frame = frames.get(frame.host.ownerDocument)) {
      const plane = framePlane(frame.host);
      if (!plane) return;
      x = plane.x + x * plane.sx;
      y = plane.y + y * plane.sy;
      sx *= plane.sx;
      sy *= plane.sy;
    }
    return { x, y, sx, sy };
  };
  const hits = (element: Element, at: Point): boolean => {
    if (!localHit(element, at) || !currentFrames()) return false;
    let place = at;
    for (let frame = frames.get(element.ownerDocument); frame?.host; frame = frames.get(frame.host.ownerDocument)) {
      const plane = framePlane(frame.host);
      if (!plane) return false;
      place = { x: plane.x + place.x * plane.sx, y: plane.y + place.y * plane.sy };
      if (!localHit(frame.host, place)) return false;
    }
    return true;
  };
  const inRect = ({ x, y }: Point, rect: DOMRect) =>
    x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
  const hitAt = (element: Element, at: Point): Element | undefined => {
    const root = element.getRootNode() as Document | ShadowRoot;
    const hit = root.elementFromPoint(at.x, at.y);
    return hit && hits(element, at) && available(hit) ? hit : undefined;
  };
  const offsetPoint = (element: Element, offset: Point): Point | undefined => {
    const rect = element.getBoundingClientRect();
    const at = { x: rect.left + offset.x, y: rect.top + offset.y };
    const view = element.ownerDocument.defaultView;
    if (view && inRect(at, rect) && at.x >= 0 && at.x < view.innerWidth && at.y >= 0 && at.y < view.innerHeight
      && element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && hitAt(element, at)) return at;
  };
  const point = (element: Element, range?: Range, offset?: Point): Point | undefined => {
    const view = element.ownerDocument.defaultView;
    if (!view || !available(element) || (frameDrag && !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))) return;
    element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    if (offset) {
      const at = offsetPoint(element, offset);
      return at && (!range || [...range.getClientRects()].some(rect => inRect(at, rect))) ? at : undefined;
    }
    for (const rect of range?.getClientRects() ?? [element.getBoundingClientRect()]) {
      const left = Math.max(0, rect.left), right = Math.min(view.innerWidth, rect.right);
      const top = Math.max(0, rect.top), bottom = Math.min(view.innerHeight, rect.bottom);
      if (right <= left || bottom <= top) continue;
      const candidate = { x: (left + right) / 2, y: (top + bottom) / 2 };
      if (hits(element, candidate)) return candidate;
    }
  };
  const gesturePath = (from: Point, to: Point): Point[] => {
    const count = Math.min(32, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 12));
    return Array.from({ length: count }, (_, index) => {
      const portion = (index + 1) / count;
      return { x: from.x + (to.x - from.x) * portion, y: from.y + (to.y - from.y) * portion };
    });
  };
  const shadow = (globalThis as typeof globalThis & {
    chrome?: { dom?: { openOrClosedShadowRoot?: (element: Element) => ShadowRoot | null } };
  }).chrome?.dom;
  const shadowOf = (element: Element) => shadow?.openOrClosedShadowRoot?.(element) ?? element.shadowRoot;
  const frameByHost = new Map([...frames.values()].filter(frame => frame.host).map(frame => [frame.host!, frame]));
  const boundFrame = (host: Element) => frameByHost.get(host);
  const receiverIn = (doc: Document, at: Point, getFrame?: (host: Element) => Frame | undefined): Element | undefined => {
    let hit = doc.elementFromPoint(at.x, at.y);
    for (let depth = 0; hit && depth < 32; depth++) {
      const inner = shadowOf(hit)?.elementFromPoint(at.x, at.y);
      if (!inner || hit === inner) break;
      hit = inner;
    }
    if (!hit || !available(hit) || !hit.checkVisibility({ checkOpacity: true }) || !hits(hit, at)) return;
    if (!hit.matches('iframe, frame')) return hit;
    const frame = getFrame?.(hit);
    const plane = frame && framePlane(hit), view = frame?.doc.defaultView;
    if (!frame || !plane || !view) return;
    const child = { x: (at.x - plane.x) / plane.sx, y: (at.y - plane.y) / plane.sy };
    if (child.x < 0 || child.y < 0 || child.x >= view.innerWidth || child.y >= view.innerHeight) return hit;
    return receiverIn(frame.doc, child, getFrame);
  };
  // Use one path across the bound frame tree and local viewport coordinates
  // when dispatching to elements in that path.
  let routeCrossesFrames = acrossFrames;
  const receiverOnRoute = (at: Point) => routeCrossesFrames
    ? receiverIn(document, at, boundFrame) : receiverIn(source.ownerDocument, at);
  const toRoute = (owner: Document, at?: Point) => {
    if (!routeCrossesFrames || !at) return at;
    const plane = documentPlane(owner);
    return plane && { x: plane.x + at.x * plane.sx, y: plane.y + at.y * plane.sy };
  };
  const fromRoute = (owner: Document, at: Point) => {
    if (!routeCrossesFrames) return at;
    const plane = documentPlane(owner);
    return plane && { x: (at.x - plane.x) / plane.sx, y: (at.y - plane.y) / plane.sy };
  };
  const caretIn = (root: Node) => {
    const doc = root.ownerDocument ?? (root as Document);
    const shadowRoots: ShadowRoot[] = [];
    for (let scope = root; scope.nodeType === Node.DOCUMENT_FRAGMENT_NODE && 'host' in scope;) {
      const shadow = scope as ShadowRoot;
      shadowRoots.push(shadow);
      scope = shadow.host.getRootNode();
    }
    return (at: Point) => doc.caretPositionFromPoint?.(at.x, at.y, { shadowRoots });
  };
  const field = source instanceof sourceWin.HTMLTextAreaElement || source instanceof sourceWin.HTMLInputElement ? source : undefined;
  const snapshotSelection = (live: Selection) => {
    const { anchorNode, anchorOffset, focusNode, focusOffset, rangeCount } = live;
    return () => live.anchorNode === anchorNode && live.anchorOffset === anchorOffset
      && live.focusNode === focusNode && live.focusOffset === focusOffset && live.rangeCount === rangeCount;
  };
  const firePointer = (target: Element, name: string, where: Point, buttons: number, movement?: Point,
    relatedTarget?: Element | null, pointerId = 1) => {
    const move = name.endsWith('move');
    const cancelled = name === 'pointercancel';
    const crossing = relatedTarget !== undefined;
    const boundary = crossing && (name.endsWith('enter') || name.endsWith('leave'));
    const captureEvent = name.endsWith('pointercapture');
    const view = (target.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
    const init = { bubbles: !boundary, composed: !boundary, cancelable: !boundary && !cancelled && !captureEvent,
      view, clientX: where.x, clientY: where.y, relatedTarget,
      ...(movement ? { movementX: movement.x, movementY: movement.y } : {}),
      button: 0, buttons, detail: move || crossing || cancelled || captureEvent ? 0 : 1, ...held };
    return target.dispatchEvent(name.startsWith('pointer') || name === 'click' || captureEvent
      ? new view.PointerEvent(name, { ...init, button: move || crossing || cancelled || captureEvent ? -1 : 0,
        pointerId, pointerType: 'mouse', isPrimary: true })
      : new view.MouseEvent(name, init));
  };
  const focusOnPress = (origin: Element) => {
    const control = ancestors(origin).find(element => element.matches('a:any-link, area[href], button, input, select, '
      + 'textarea, summary, [tabindex], [contenteditable]:not([contenteditable="false"])')) as HTMLElement | undefined;
    if (control && typeof control.focus === 'function') {
      const useBrowserIndicator = control.isContentEditable || control.matches('select, textarea')
        || control instanceof sourceWin.HTMLInputElement && !/^(?:button|checkbox|image|radio|range|reset|submit)$/.test(control.type)
        || 'editContext' in control && control.editContext != null || shadowOf(control)?.delegatesFocus;
      control.focus({ preventScroll: true, ...(useBrowserIndicator ? {} : { focusVisible: false }) });
    } else {
      (origin.ownerDocument.activeElement as HTMLElement | null)?.blur?.();
    }
  };
  const dragScrollbarThumb = (startAt: Point, endAt: Point): Promise<PageFieldAnswer> | undefined => {
    const controls = world.recuedPageScrollbars;
    if (!allowPointerDrag || modified || !controls) return;
    const from = offsetPoint(source, startAt);
    if (!from) return;
    const bar = controls.at(source, from.x, from.y);
    if (bar?.part !== 'thumb') return;
    const to = offsetPoint(source, endAt);
    const invalid = { not_applied: 'The scrollbar thumb needs a visible release point on the same scroll pane.' };
    if (!to || !currentFrames()) return Promise.resolve(invalid);
    const delta = (bar.axis === 'x' ? to.x - from.x : to.y - from.y) / bar.scale;
    const thumb = Math.max(0, Math.min(bar.travel, bar.thumbStart + delta));
    if (thumb === bar.thumbStart) return Promise.resolve({ not_applied: 'The drag leaves the scrollbar at its current position.' });
    const offset = Math.round(bar.minimum + thumb * (bar.maximum - bar.minimum) / bar.travel);
    const samePoint = (live: Point | undefined, at: Point) => live?.x === at.x && live.y === at.y;
    const availablePage = () => samePage() && currentFrames() && sourceWin.document === source.ownerDocument;
    const current = () => availablePage() && find(start) === source && find(drop) === source && available(source)
      && samePoint(offsetPoint(source, startAt), from) && samePoint(offsetPoint(source, endAt), to);
    const sameThumb = () => {
      const live = controls.at(source, from.x, from.y);
      return live?.part === 'thumb' && live.axis === bar.axis && live.offset === bar.offset
        && live.travel === bar.travel && live.scale === bar.scale && live.minimum === bar.minimum && live.maximum === bar.maximum;
    };
    return (async () => {
      let mouseDown = false, released = false, last = from;
      const release = () => {
        if (released) return;
        released = true;
        if (!availablePage() || !source.isConnected) return;
        firePointer(source, 'pointerup', last, 0);
        if (mouseDown && availablePage() && source.isConnected) firePointer(source, 'mouseup', last, 0);
      };
      try {
        if (!firePointer(source, 'pointerdown', from, 1) || !current() || !sameThumb()) {
          return { not_applied: 'The scrollbar press was cancelled or its position changed.' };
        }
        mouseDown = true;
        if (!firePointer(source, 'mousedown', from, 1)) return { not_applied: 'The page cancelled the scrollbar press.' };
        if (!current() || !sameThumb()) return { uncertain: true };
        source.focus({ preventScroll: true, ...(source.matches('textarea') ? {} : { focusVisible: false }) });
        for (const at of gesturePath(from, to)) {
          if (!current() || !sameThumb()) return { uncertain: true };
          const movement = { x: at.x - last.x, y: at.y - last.y };
          last = at;
          if (!firePointer(source, 'pointermove', at, 1, movement) || !current() || !sameThumb()
            || !firePointer(source, 'mousemove', at, 1, movement)) return { uncertain: true };
        }
        if (!current() || !sameThumb()) return { uncertain: true };
        // A single browser scroll emits live intermediate positions and one
        // scrollend, even when several pointer samples describe the drag.
        const moved = await controls.move(source, bar.axis, offset, release);
        return moved && current() ? { outputs: { dragged: true } } : { uncertain: true };
      } finally {
        release();
      }
    })();
  };
  const dragPointer = (heldPress?: { target: Element; from: Point; to: Point }): PageFieldAnswer | { frame_drag: FrameDragBinding } => {
    const doc = source.ownerDocument;
    const root = source.getRootNode() as Document | (ShadowRoot & { getSelection?: () => Selection | null });
    const selectionActive = () => doc.getSelection()?.isCollapsed === false
      || root !== doc && root.getSelection?.()?.isCollapsed === false;
    const liveDocument = () => samePage() && currentFrames() && sourceWin.document === doc;
    const current = () => liveDocument() && find(start) === source && find(drop) === destination
      && available(source) && available(destination);
    const receiverAt = receiverOnRoute;
    const end = heldPress?.to ?? point(destination, undefined, drop.point);
    const originPoint = heldPress?.from ?? point(source, undefined, start.point);
    const to = toRoute(destination.ownerDocument, end), from = toRoute(doc, originPoint);
    const unusableRoute = (reason: PageFieldAnswer): PageFieldAnswer => {
      if (!heldPress) return reason;
      if (liveDocument() && available(heldPress.target)) firePointer(heldPress.target, 'pointercancel', heldPress.from, 0);
      return { uncertain: true };
    };
    const unavailableEndpoints = { not_applied: 'The pointer drag needs visible endpoints on the observed page.' };
    if (!current()) return unusableRoute(unavailableEndpoints);
    if (!from || !to) {
      const outside = (element: Element, offset?: Point) => {
        const { width, height } = element.getBoundingClientRect();
        return offset && (offset.x < 0 || offset.x >= width || offset.y < 0 || offset.y >= height);
      };
      const key = !to && outside(destination, drop.point) ? 'drop.point' : !from && outside(source, start.point) ? 'point' : undefined;
      if (key) return unusableRoute({ not_applied: `${key} is outside its named element. No drag events ran. Each point is relative to its own element. `
        + 'When both points are in one element, use its selector for both selector and drop.selector, or its ref for both ref and drop.ref.' });
      return unusableRoute(unavailableEndpoints);
    }
    const releaseAt = () => {
      const hit = receiverAt(to);
      if (!hit || !inside(destination, hit)) return;
      if (drop.point) {
        const fixed = toRoute(destination.ownerDocument, offsetPoint(destination, drop.point));
        if (fixed?.x !== to.x || fixed?.y !== to.y) return;
      }
      return hit;
    };
    const origin = receiverAt(from), destinationHit = releaseAt();
    if (!origin || !destinationHit || !inside(source, origin) || (to.x === from.x && to.y === from.y)
      || (heldPress ? origin !== heldPress.target : (origin instanceof sourceWin.HTMLElement && origin.isContentEditable)
        || origin.closest('input, textarea, select, [aria-readonly="true"]'))) {
      return unusableRoute({ not_applied: 'The pointer drag points must reach the observed source and destination.' });
    }
    const path = gesturePath(from, to);
    const unavailablePath = { not_applied: 'The pointer path crosses an unavailable part of the page.' };
    if (!frameDrag && !heldPress && world.recuedObservedFrames) {
      const intermediate: string[] = [];
      const observeFrame = (host: Element): Frame | undefined => {
        const bound = boundFrame(host);
        if (bound) return bound;
        const seen = world.recuedObservedFrames?.get(host);
        if (!seen || seen.doc !== (host as HTMLIFrameElement).contentDocument || seen.url !== seen.doc.URL
          || frames.size >= 63) return;
        const route = frameRoute(seen.doc);
        const frame = route?.[0];
        const top = route?.at(-1);
        if (frame?.host !== host || !top || host.ownerDocument !== document && !frames.has(host.ownerDocument)) return;
        frames.set(document, top);
        frames.set(frame.doc, frame);
        frameByHost.set(host, frame);
        intermediate.push(seen.id);
        return frame;
      };
      if (path.some(at => !receiverIn(document, at, observeFrame))) {
        return approved ? { stale: true } : unavailablePath;
      }
      const urls = [...frames.values()].map(frame => frame.url);
      if (approved) {
        if (!('intermediate' in approved) || intermediate.length !== approved.intermediate.length
          || intermediate.some((id, index) => id !== approved.intermediate[index])
          || urls.length !== approved.urls.length || urls.some((url, index) => url !== approved.urls[index])) return { stale: true };
      } else if (intermediate.length !== 0) {
        return { frame_drag: { intermediate, urls } };
      }
      routeCrossesFrames = intermediate.length !== 0;
    } else if (approved && 'intermediate' in approved) {
      return { stale: true };
    } else if (path.some(at => !receiverAt(at))) {
      return unusableRoute(unavailablePath);
    }
    const scope = !heldPress && !routeCrossesFrames && start.point && drop.point && (!modified || sameTarget)
      ? commonElement(source, destination) : undefined;
    const selection = scope ? root.getSelection?.() ?? doc.getSelection() : null;
    const oldRange = selection?.rangeCount === 1 && (shiftSelection || !selection.isCollapsed) ? selection.getRangeAt(0) : undefined;
    const inScope = oldRange && scope?.contains(oldRange.startContainer) && scope.contains(oldRange.endContainer);
    const selectionRefusal = { not_applied: 'Clear the page’s text selection before starting an application pointer drag.' };
    if (!heldPress && shiftSelection && !inScope) return shiftRefusal;
    if (!heldPress && selectionActive() && !inScope) return selectionRefusal;
    const oldSelectionCurrent = oldRange && selection ? snapshotSelection(selection) : undefined;
    const positions = world.recuedMousePositions ??= new WeakMap();
    const saved = positions.get(doc);
    let previous = heldPress?.target ?? (saved?.target.ownerDocument === doc && available(saved.target) ? saved.target : null);
    const validAt = (receiver: Element, at: Point) => current() && releaseAt() !== undefined && receiverAt(at) === receiver;
    const channel = !heldPress && effectType && effectType + ':pointer';
    const pointerId = channel ? 0x40000000 + (crypto.getRandomValues(new Uint32Array(1))[0]! >>> 2) : 1;
    const emit = (target: Element, name: string, at: Point, buttons: number, movement?: Point, related?: Element | null) => {
      const owner = target.ownerDocument, local = fromRoute(owner, at);
      const prior = movement && fromRoute(owner, { x: at.x - movement.x, y: at.y - movement.y });
      const delta = local && prior ? { x: local.x - prior.x, y: local.y - prior.y } : undefined;
      const neighbor = related && related.ownerDocument !== owner ? null : related;
      return local !== undefined && firePointer(target, name, local, buttons, delta, neighbor, pointerId);
    };
    const signal = (phase: 'start' | 'read' | 'lift' | 'release' | 'finish') => channel
      && !(phase === 'start' ? source : doc).dispatchEvent(new sourceWin.CustomEvent(channel, {
        detail: phase + '/' + pointerId, composed: true, bubbles: true, cancelable: true,
      }));
    let captureArmed = false;
    let captured: Element | undefined, pendingCapture: Element | undefined;
    const pressPath = new Set(ancestors(origin));
    const canCapture = (target: Element) => target.ownerDocument === doc && available(target)
      && (inside(source, target) || pressPath.has(target) && inside(target, origin));
    const collectCapture = (event: Event) => {
      const target = event.composedPath()[0];
      if (target instanceof sourceWin.Element) pendingCapture = target;
    };
    const changeCapture = (next: Element | undefined, at: Point, buttons: 0 | 1) => {
      if (next === captured) return;
      const prior = captured;
      captured = next;
      if (prior?.isConnected && liveDocument()) emit(prior, 'lostpointercapture', at, buttons);
      if (next && current() && canCapture(next)) emit(next, 'gotpointercapture', at, buttons);
    };
    const updateCapture = (at: Point) => {
      if (!captureArmed) return true;
      pendingCapture = undefined;
      if (!signal('read') || pendingCapture && !canCapture(pendingCapture)) return false;
      changeCapture(pendingCapture, at, 1);
      return true;
    };
    // A bounded drag over ordinary rendered text can have a selection default
    // in addition to the same pointer events used by app-managed controls.
    const caretAt = caretIn(root);
    type SelectionPoint = { node: Node; offset: number };
    const samePosition = (first: SelectionPoint | undefined, second: SelectionPoint) =>
      first?.node === second.node && first.offset === second.offset;
    const textAt = (at: Point, receiver: Element) => {
      const caret = caretAt(at);
      if (!caret || !(caret.offsetNode instanceof sourceWin.Text) || !scope?.contains(receiver)) return;
      const node = caret.offsetNode, element = node.parentElement;
      if (!element || !receiver.contains(element) || node.getRootNode() !== root) return;
      const context = textContext(scope, element);
      if (!context) return;
      // A hit on blank space beside a rendered line can still name its caret.
      const box = caret.getClientRect();
      const vertical = sourceWin.getComputedStyle(element).writingMode !== 'horizontal-tb';
      if (!box || !(vertical ? at.x >= box.left && at.x < box.right : at.y >= box.top && at.y < box.bottom)) return;
      return { node, offset: caret.offset, box, vertical, ...context };
    };
    const press = selection ? textAt(from, origin) : undefined;
    const endpoint = press && textAt(to, destinationHit);
    const anchor = shiftSelection && selection?.anchorNode
      ? { node: selection.anchorNode, offset: selection.anchorOffset } : press;
    const anchorAllowed = () => {
      const node = anchor?.node;
      if (!node || node.getRootNode() !== root || !scope?.contains(node)) return false;
      const element = node instanceof sourceWin.Element ? node : node.parentElement;
      const context = element && textContext(scope, element);
      return Boolean(context && context.boundary?.mode !== 'none');
    };
    const selectable = press && !press.boundary && endpoint && anchor
      && (shiftSelection ? anchorAllowed() : !samePosition(endpoint, press));
    if (altSelection && !selectable) return altRefusal;
    const selectionAllowsPress = () => {
      if (!oldRange) return !selectionActive();
      if (!oldSelectionCurrent?.()) return false;
      if (shiftSelection) return anchorAllowed();
      const rects = [...oldRange.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0);
      return rects.length > 0 && !rects.some(rect => inRect(from, rect));
    };
    if ((shiftSelection || oldRange) && (!selectable || !selectionAllowsPress())) {
      return shiftSelection ? shiftRefusal : selectionRefusal;
    }
    let head: SelectionPoint | undefined;
    let changed = false;
    const watch = selectable ? new sourceWin.MutationObserver(() => { changed = true; }) : undefined;
    const textCurrent = () => {
      if (watch?.takeRecords().length) changed = true;
      return !changed;
    };
    const rangeCurrent = () => textCurrent() && anchor !== undefined && head !== undefined
      && selection?.anchorNode === anchor.node && selection.anchorOffset === anchor.offset
      && selection.focusNode === head.node && selection.focusOffset === head.offset;
    const setHead = (next: SelectionPoint) => {
      if (samePosition(head, next)) return;
      selection!.setBaseAndExtent(anchor!.node, anchor!.offset, next.node, next.offset);
      head = next;
    };
    const startSelection = () => {
      if (!selectable || !selection || !selectionAllowsPress() || !textCurrent()) return;
      const unchanged = snapshotSelection(selection);
      const here = textAt(from, origin);
      if (!samePosition(here, press) || here?.boundary) return;
      const allowed = press.node.dispatchEvent(new sourceWin.Event('selectstart', { bubbles: true, cancelable: true }));
      const again = validAt(origin, from) ? textAt(from, origin) : undefined;
      if (allowed && again && !again.boundary && samePosition(again, press)
        && unchanged() && selectionAllowsPress() && textCurrent()) {
        setHead(press);
      }
    };
    type DragCaret = NonNullable<typeof endpoint>;
    const boundaryCaret = (next: DragCaret): SelectionPoint => {
      const { boundary } = next;
      if (!scope || !anchor || !boundary || boundary.mode === 'all' && boundary.element.contains(anchor.node)) return next;
      const start = doc.createRange();
      start.setStart(anchor.node, anchor.offset);
      start.collapse(true);
      const backward = start.comparePoint(next.node, next.offset) === -1;
      if (boundary.mode === 'all') {
        const walker = renderedRuns(boundary.element, element => {
          const context = textContext(scope, element);
          return !!context && context.boundary?.mode !== 'none';
        });
        const edge = backward ? walker.firstChild() : walker.lastChild();
        return edge instanceof sourceWin.Text ? { node: edge, offset: backward ? 0 : edge.length } : next;
      }
      // Chromium ends at the trailing edge of the excluded run. Its selection
      // omits those glyphs, including when the live range crosses the run.
      const walker = renderedRuns(scope);
      walker.currentNode = next.node;
      let edge = next.node;
      for (let leaf = walker.nextNode(); leaf instanceof sourceWin.Text; leaf = walker.nextNode()) {
        const context = leaf.parentElement && textContext(scope, leaf.parentElement);
        if (context?.boundary?.element !== boundary.element) {
          if (backward && context && context.boundary?.mode !== 'none') return { node: leaf, offset: 0 };
          break;
        }
        edge = leaf;
      }
      return { node: edge, offset: edge.length };
    };
    const releasedCaret = (next: DragCaret) => {
      if (next.boundary?.mode === 'none') return boundaryCaret(next);
      if (!scope || next.offset !== 0 || next.boundary) return next;
      // At a shared inline boundary the caret API can name the following run.
      // Keep the selection on the preceding rendered text when the carets coincide.
      let previous: Node | null = null;
      for (let node: Node | null = next.node; node && node !== scope && !previous; node = node.parentNode) {
        previous = node.previousSibling;
      }
      while (previous?.lastChild) previous = previous.lastChild;
      if (!(previous instanceof sourceWin.Text) || !previous.length || !previous.parentElement) return next;
      const context = textContext(scope, previous.parentElement);
      if (!context || context.boundary?.mode === 'none') return next;
      const range = doc.createRange();
      range.setStart(previous, previous.length);
      range.collapse(true);
      const box = range.getBoundingClientRect(), target = next.box;
      const coincides = next.vertical
        ? box.width > 0 && Math.abs(box.top - target.top) <= 1 && box.left < target.right && box.right > target.left
        : box.height > 0 && Math.abs(box.left - target.left) <= 1 && box.top < target.bottom && box.bottom > target.top;
      return coincides ? { node: previous, offset: previous.length } : next;
    };
    const crossTo = (receiver: Element, at: Point, buttons: 0 | 1, valid: () => boolean) => {
      if (receiver !== previous) {
        const oldPath = ancestors(previous), newPath = ancestors(receiver);
        const leaving = oldPath.filter(node => !newPath.includes(node));
        const entering = newPath.filter(node => !oldPath.includes(node)).reverse();
        const dispatchBoundary = (name: string, targets: readonly Element[], side: Element, other: Element | null) => {
          for (const node of targets) {
            if (!valid() || !node.isConnected || !inside(node, side) || other?.isConnected === false) return false;
            emit(node, name, at, buttons, undefined, other);
          }
          return true;
        };
        // A press veto suppresses compatibility mouse presses and moves.
        // Mouse boundary events still track the pointer's path.
        for (const prefix of ['pointer', 'mouse']) {
          if (previous && (!available(previous) || !dispatchBoundary(prefix + 'out', [previous], previous, receiver)
            || !dispatchBoundary(prefix + 'leave', leaving, previous, receiver))) return false;
          if (!dispatchBoundary(prefix + 'over', [receiver], receiver, previous)
            || !dispatchBoundary(prefix + 'enter', entering, receiver, previous)) return false;
        }
      }
      return valid();
    };
    const remember = (receiver: Element, at: Point) => {
      if (previous && previous.ownerDocument !== receiver.ownerDocument) positions.delete(previous.ownerDocument);
      previous = receiver;
      const owner = receiver.ownerDocument, local = fromRoute(owner, at);
      if (local) positions.set(owner, { target: receiver, ...local });
    };
    const forget = () => positions.delete(previous?.ownerDocument ?? doc);
    const moveTo = (hit: Element, at: Point, buttons: 0 | 1, mouse: boolean, movement?: Point) => {
      const receiver = captured ?? hit;
      const valid = () => validAt(hit, at) && (!captured || canCapture(captured));
      if (!crossTo(receiver, at, buttons, valid)) return false;
      emit(receiver, 'pointermove', at, buttons, movement);
      if (mouse) {
        if (!valid()) return false;
        emit(receiver, 'mousemove', at, buttons, movement);
      }
      if (!valid()) return false;
      remember(receiver, at);
      return true;
    };
    let last = from;
    let started = heldPress !== undefined;
    let released = false;
    try {
      let mouse = true;
      if (!heldPress) {
        if (scope) watch?.observe(scope, { subtree: true, childList: true, characterData: true });
        if (previous !== origin || saved?.x !== originPoint?.x || saved?.y !== originPoint?.y) {
          if (!moveTo(origin, from, 0, true)) return { uncertain: true };
        }
        if (!validAt(origin, from) || !selectionAllowsPress()) return { uncertain: true };
        if (channel) {
          doc.addEventListener(channel + ':target', collectCapture, true);
          if (root !== doc) root.addEventListener(channel + ':target', collectCapture, true);
        }
        captureArmed = signal('start') === true;
        if (!validAt(origin, from) || !selectionAllowsPress()) return { uncertain: true };
        started = true;
        mouse = emit(origin, 'pointerdown', from, 1);
        if (!validAt(origin, from)) return { uncertain: true };
        if (mouse && emit(origin, 'mousedown', from, 1)) {
          if (!validAt(origin, from)) return { uncertain: true };
          focusOnPress(origin);
          if (validAt(origin, from)) startSelection();
        }
      }
      if (!validAt(origin, from)) return { uncertain: true };
      for (const at of path) {
        const receiver = receiverAt(at);
        const movement = { x: at.x - last.x, y: at.y - last.y };
        last = at;
        if (!receiver || !updateCapture(at) || !moveTo(receiver, at, 1, mouse, movement)) return { uncertain: true };
        if (head) {
          if (!rangeCurrent()) return { uncertain: true };
          const next = textAt(at, receiver);
          if (next) setHead(boundaryCaret(next));
        }
      }
      const release = releaseAt();
      if (!current() || !release || (captured ?? release) !== previous || !updateCapture(to)
        || !validAt(release, to) || captured && !canCapture(captured)) return { uncertain: true };
      if (head) {
        const final = textAt(to, release);
        if (!final || !rangeCurrent()) return { uncertain: true };
        // Chromium exposes a caret extent at pointer release after the held drag's
        // expansion across an atomic inline element.
        setHead(releasedCaret(final));
      }
      if (captureArmed && !signal('lift')) return { uncertain: true };
      if (!validAt(release, to) || captured && !canCapture(captured)) return { uncertain: true };
      const receiver = captured ?? release;
      const wasCaptured = captured !== undefined;
      emit(receiver, 'pointerup', to, 0);
      released = true;
      const compatibilityRelease = mouse && liveDocument() && receiverAt(to) === release && (!captured || canCapture(captured));
      if (compatibilityRelease) {
        emit(receiver, 'mouseup', to, 0);
      }
      if (captureArmed) signal('release');
      changeCapture(undefined, to, 0);
      if (compatibilityRelease && !altSelection && scope?.contains(origin) && rangeCurrent() && selection?.isCollapsed === false
        && validAt(release, to) && textContext(scope, origin) && textAt(to, release)) {
        // The uncaptured selection drag clicks the closest common DOM ancestor.
        const target = wasCaptured ? receiver : commonElement(origin, release);
        if (target && scope.contains(target) && textContext(scope, target)) emit(target, 'click', to, 0);
      }
      if (wasCaptured) {
        // Capture ends even after a pointerdown veto. The stationary pointer
        // returns to the live release hit without generating another move.
        const hover = liveDocument() ? releaseAt() : undefined;
        if (previous && !available(previous)) previous = null;
        if (hover && crossTo(hover, to, 0, () => validAt(hover, to))) remember(hover, to);
        else forget();
      }
      const selected = liveDocument() && rangeCurrent() && selection?.isCollapsed === false;
      if (heldPress) return { outputs: { dragged: true, drag_start_cancelled: true } };
      return { outputs: selected ? { selected: true } : { dragged: true } };
    } finally {
      watch?.disconnect();
      try {
        if (!released) {
          forget();
          const target = captured ?? origin;
          if (captureArmed) signal('lift');
          if (started && liveDocument() && available(target)) emit(target, 'pointercancel', last, 0);
        }
        if (captured) {
          signal('release');
          changeCapture(undefined, last, 0);
        }
      } finally {
        if (captureArmed) signal('finish');
        if (channel) {
          doc.removeEventListener(channel + ':target', collectCapture, true);
          if (root !== doc) root.removeEventListener(channel + ':target', collectCapture, true);
        }
      }
    }
  };
  if (altSelection || shiftSelection && !extendEditor) {
    return pointerSource && start.point && drop.point ? dragPointer() : shiftSelection ? shiftRefusal : altRefusal;
  }
  if (rangeListbox) {
    const root = rangeListbox.getRootNode() as Document | ShadowRoot;
    const from = point(source, undefined, start.point);
    const to = point(destination, undefined, drop.point);
    const rowAt = (at: Point) => {
      const row = root.elementFromPoint(at.x, at.y)?.closest<HTMLOptionElement>('option');
      return row?.closest('select') === rangeListbox ? row : undefined;
    };
    const selectable = (row: HTMLOptionElement) => !row.matches(':disabled')
      && !row.closest('[aria-disabled="true"], [aria-hidden="true"], [inert]')
      && row.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const anchor = from && rowAt(from), endpoint = to && rowAt(to);
    if (!from || !to || !anchor || !endpoint || !selectable(anchor) || !selectable(endpoint)
      || (source !== rangeListbox && source !== anchor) || (destination !== rangeListbox && destination !== endpoint)) {
      return { not_applied: 'A listbox drag needs two visible enabled options in the same native multi-select. '
        + 'Use points on the select itself, or omit points when naming option refs.' };
    }
    const options = [...rangeListbox.options];
    const before = [...rangeListbox.selectedOptions];
    let selected = before;
    const sameRows = (a: readonly HTMLOptionElement[], b: HTMLCollectionOf<HTMLOptionElement>) =>
      a.length === b.length && a.every((option, index) => b[index] === option);
    const current = () => samePage() && currentFrames() && available(rangeListbox)
      && rangeListbox.multiple && !rangeListbox.matches('[aria-readonly="true"]') && rangeListbox.getRootNode() === root
      && find(start) === source && find(drop) === destination && sameRows(options, rangeListbox.options)
      && sameRows(selected, rangeListbox.selectedOptions);
    const endpointsRemain = () => hits(rangeListbox, from) && hits(rangeListbox, to)
      && rowAt(from) === anchor && rowAt(to) === endpoint && selectable(anchor) && selectable(endpoint);
    const selectThrough = (head: HTMLOptionElement) => {
      const first = Math.min(anchor.index, head.index), last = Math.max(anchor.index, head.index);
      selected = options.slice(first, last + 1).filter(selectable);
      const chosen = new Set(selected);
      for (const option of options) option.selected = chosen.has(option);
    };
    if (!current() || !endpointsRemain()) return { stale: true };
    let at = from, receiver = anchor, head = anchor, mouseDown = false;
    try {
      if (!firePointer(anchor, 'pointerdown', from, 1)) return { not_applied: 'The page cancelled the listbox press.' };
      if (!current() || !endpointsRemain()) return { uncertain: true };
      mouseDown = true;
      if (!firePointer(anchor, 'mousedown', from, 1)) return { not_applied: 'The page cancelled listbox selection.' };
      if (!current() || !endpointsRemain()) return { uncertain: true };
      rangeListbox.focus({ preventScroll: true });
      if (!current() || root.activeElement !== rangeListbox || !endpointsRemain()) return { uncertain: true };
      selectThrough(anchor);
      const steps = Math.max(1, Math.min(24, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 12)));
      for (let i = 1; i <= steps; i++) {
        const next = { x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps };
        if (!current() || root.activeElement !== rangeListbox || !hits(rangeListbox, next)) return { uncertain: true };
        const row = rowAt(next);
        // Disabled rows and group headings do not advance the selection.
        if (!row || !selectable(row)) continue;
        at = next;
        receiver = row;
        if (!firePointer(row, 'pointermove', at, 1)) continue;
        if (!current() || root.activeElement !== rangeListbox || rowAt(at) !== row
          || !hits(rangeListbox, at)) return { uncertain: true };
        if (!firePointer(row, 'mousemove', at, 1)) continue;
        if (!current() || root.activeElement !== rangeListbox || rowAt(at) !== row
          || !hits(rangeListbox, at) || !selectable(row)) return { uncertain: true };
        if (row !== head) {
          head = row;
          selectThrough(head);
        }
      }
    } finally {
      if (samePage() && currentFrames() && receiver.isConnected && receiver.closest('select') === rangeListbox) {
        firePointer(receiver, 'pointerup', at, 0);
        if (mouseDown && samePage() && currentFrames() && receiver.isConnected
          && receiver.closest('select') === rangeListbox) firePointer(receiver, 'mouseup', at, 0);
      }
    }
    if (!current() || head !== endpoint || root.activeElement !== rangeListbox || !endpointsRemain()) return { uncertain: true };
    const states = world.recuedListboxSelection ??= new WeakMap();
    if (!states.has(rangeListbox)) {
      const watch = new sourceWin.AbortController();
      const forget = (event: Event) => {
        if (!event.isTrusted) return;
        states.delete(rangeListbox);
        watch.abort();
      };
      for (const type of ['blur', 'pointerdown', 'keydown']) {
        rangeListbox.addEventListener(type, forget, { capture: true, signal: watch.signal });
      }
    }
    states.set(rangeListbox, { anchor, head, selected });
    if (!sameRows(before, rangeListbox.selectedOptions)) {
      rangeListbox.dispatchEvent(new sourceWin.Event('input', { bubbles: true, composed: true }));
      if (!current()) return { uncertain: true };
      rangeListbox.dispatchEvent(new sourceWin.Event('change', { bubbles: true }));
    }
    if (!current() || !endpointsRemain()) return { uncertain: true };
    firePointer(anchor === endpoint ? anchor : rangeListbox, 'click', to, 0);
    return current() ? { outputs: { selected: true } } : { uncertain: true };
  }
  const dragRange = (input: HTMLInputElement, startAt: Point, endAt: Point): PageFieldAnswer => {
    const style = getComputedStyle(input);
    const { appearance, direction, writingMode } = style;
    const legacyVertical = appearance === 'slider-vertical' && writingMode === 'horizontal-tb';
    const vertical = legacyVertical || writingMode !== 'horizontal-tb';
    const reversed = legacyVertical || (direction === 'rtl') !== (writingMode === 'sideways-lr');
    const box = input.getBoundingClientRect();
    const root = input.getRootNode() as Document | ShadowRoot;
    const before = input.value;
    const attributes = ['min', 'max', 'step', 'value', 'list'];
    const constraints = attributes.map(name => input.getAttribute(name));
    const number = document.createElement('input');
    number.type = 'number';
    const readNumber = (raw: string, fallback: number) => {
      number.value = raw;
      return Number.isFinite(number.valueAsNumber) ? number.valueAsNumber : fallback;
    };
    const min = readNumber(input.min, 0), max = readNumber(input.max, 100);
    const range = document.createElement('input');
    range.type = 'range';
    for (const [index, name] of attributes.entries()) {
      const value = constraints[index];
      if (name !== 'list' && value != null) range.setAttribute(name, value);
    }
    const inset = (first: string, second: string) => Number.parseFloat(first) + Number.parseFloat(second);
    const left = inset(style.borderLeftWidth, style.paddingLeft), right = inset(style.borderRightWidth, style.paddingRight);
    const top = inset(style.borderTopWidth, style.paddingTop), bottom = inset(style.borderBottomWidth, style.paddingBottom);
    const width = Number.parseFloat(style.width) + (style.boxSizing === 'border-box' ? 0 : left + right);
    const height = Number.parseFloat(style.height) + (style.boxSizing === 'border-box' ? 0 : top + bottom);
    const localX = (x: number) => (x - box.left) * width / box.width - left;
    const localY = (y: number) => (y - box.top) * height / box.height - top;
    const along = (at: Point) => vertical ? localY(at.y) : localX(at.x);
    const across = (at: Point) => vertical ? localX(at.x) : localY(at.y);
    const pointOnPage = ({ x, y }: Point) => ({ x: box.left + x, y: box.top + y });
    const from = pointOnPage(startAt), to = pointOnPage(endAt);
    // Chromium's standard thumb is 16 CSS pixels. These points are in the
    // same coordinate space as the native track-click default.
    const thumb = 16;
    const travel = vertical ? height - top - bottom - thumb : width - left - right - thumb;
    const crossCenter = (vertical ? width - left - right : height - top - bottom) / 2;
    const fraction = (input.valueAsNumber / 2 - min / 2) / (max / 2 - min / 2);
    const center = thumb / 2 + (reversed ? 1 - fraction : fraction) * travel;
    const startPosition = along(from);
    const onThumb = Math.abs(startPosition - center) < thumb / 2;
    let value = before;
    const current = () => {
      if (!samePage() || find(start) !== input || find(drop) !== input || !available(input)
        || input.type !== 'range' || input.matches('[aria-readonly="true"]') || input.value !== value
        || attributes.some((name, index) => input.getAttribute(name) !== constraints[index])) return false;
      const now = input.getBoundingClientRect();
      return now.left === box.left && now.top === box.top && now.width === box.width && now.height === box.height
        && style.appearance === appearance && style.writingMode === writingMode && style.direction === direction;
    };
    if (!['auto', 'slider-horizontal', 'slider-vertical'].includes(appearance)
      || !(max > min && travel > 0) || !current() || !hits(input, from)
      || !(startPosition >= 0 && startPosition <= travel + thumb && Math.abs(across(from) - crossCenter) < thumb / 2)) {
      return { not_applied: 'Start the drag on the visible track or thumb of an available native slider.' };
    }

    const moveTo = (at: Point) => {
      const position = Math.min(travel, Math.max(0, along(at) - thumb / 2));
      const ratio = position / travel;
      const next = reversed ? 1 - ratio : ratio;
      let valueAtPoint = (1 - next) * min + next * max;
      const list = input.list;
      if (list) {
        // Choose the closest valid datalist tick to the step-aligned value.
        // Chromium snaps only within five local CSS pixels of its position.
        range.valueAsNumber = valueAtPoint;
        const stepValue = range.valueAsNumber;
        let closest: number | undefined;
        for (const option of list.options) {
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
          if (Math.abs(tickPosition - position) <= 5) valueAtPoint = closest;
        }
      }
      input.valueAsNumber = valueAtPoint;
      if (input.value === value) return;
      value = input.value;
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    };
    let last = from, mouseDown = false;
    try {
      if (!firePointer(input, 'pointerdown', from, 1)) return { not_applied: 'The page cancelled the slider drag.' };
      if (!current() || !hits(input, from)) return { uncertain: true };
      mouseDown = true;
      if (!firePointer(input, 'mousedown', from, 1)) return { not_applied: 'The page cancelled the slider drag.' };
      if (!current() || !hits(input, from)) return { uncertain: true };
      const activeBefore = root.activeElement;
      if (!onThumb) {
        moveTo(from);
        if (!current() || !hits(input, from) || root.activeElement !== activeBefore && root.activeElement !== input) {
          return { uncertain: true };
        }
      }
      input.focus({ preventScroll: true });
      if (!current() || root.activeElement !== input || !hits(input, from)) return { uncertain: true };
      for (let step = 1; step <= 12; step++) {
        if (!current() || root.activeElement !== input) return { uncertain: true };
        last = { x: from.x + (to.x - from.x) * step / 12, y: from.y + (to.y - from.y) * step / 12 };
        const allowed = firePointer(input, 'pointermove', last, 1);
        if (!current() || root.activeElement !== input) return { uncertain: true };
        if (!firePointer(input, 'mousemove', last, 1) || !allowed) continue;
        if (!current() || root.activeElement !== input) return { uncertain: true };
        moveTo(last);
      }
    } finally {
      if (samePage() && input.isConnected) {
        firePointer(input, 'pointerup', last, 0);
        if (mouseDown && samePage() && input.isConnected) firePointer(input, 'mouseup', last, 0);
      }
    }
    if (!current()) return { uncertain: true };
    if (value === before) return { not_applied: 'The drag left the slider value unchanged.' };
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (current() && hits(input, to)) firePointer(input, 'click', to, 0);
    return { outputs: { adjusted: true } };
  };
  const resizeGrip = (startAt: Point, endAt: Point): Promise<PageFieldAnswer> | undefined => {
    const style = getComputedStyle(source);
    const { resize, direction, writingMode, width, height } = style;
    if (!/^(?:horizontal|vertical|both|inline|block)$/.test(resize)
      || [style.overflowX, style.overflowY].every(value => value === 'visible' || value === 'clip')) return;
    const box = source.getBoundingClientRect();
    if (!source.offsetWidth || !source.offsetHeight) return;
    const scaleX = box.width / source.offsetWidth, scaleY = box.height / source.offsetHeight;
    const leftHanded = writingMode === 'horizontal-tb' && direction === 'rtl';
    const border = (value: string) => Number.parseFloat(value) || 0;
    const left = border(style.borderLeftWidth), right = border(style.borderRightWidth);
    const top = border(style.borderTopWidth), bottom = border(style.borderBottomWidth);
    const grip = getComputedStyle(source, '::-webkit-resizer');
    if (grip.display === 'none' || grip.visibility !== 'visible' || grip.pointerEvents === 'none') return;
    const scrollbarX = source.offsetHeight - source.clientHeight - top - bottom;
    const scrollbarY = source.offsetWidth - source.clientWidth - left - right;
    const fallback = style.scrollbarWidth === 'thin' ? 8 : 15;
    const gripWidth = Number.parseFloat(grip.width) || scrollbarY || scrollbarX || fallback;
    const gripHeight = Number.parseFloat(grip.height) || scrollbarX || scrollbarY || fallback;
    const x = leftHanded ? startAt.x / scaleX - left : (box.right - box.left - startAt.x) / scaleX - right;
    const y = (box.bottom - box.top - startAt.y) / scaleY - bottom;
    if (x < 0 || y < 0 || x > gripWidth || y > gripHeight) return;
    const from = { x: box.left + startAt.x, y: box.top + startAt.y };
    const to = { x: box.left + endAt.x, y: box.top + endAt.y };
    const inlineHorizontal = writingMode === 'horizontal-tb';
    const horizontal = resize === 'horizontal' || resize === 'both' || resize === (inlineHorizontal ? 'inline' : 'block');
    const vertical = resize === 'vertical' || resize === 'both' || resize === (inlineHorizontal ? 'block' : 'inline');
    const axes = [
      ...(horizontal ? [{ property: 'width' as const, base: width, delta: (to.x - from.x) / scaleX * (leftHanded ? -1 : 1) }] : []),
      ...(vertical ? [{ property: 'height' as const, base: height, delta: (to.y - from.y) / scaleY }] : []),
    ].filter(axis => axis.delta !== 0);
    const root = source.getRootNode() as Document | ShadowRoot;
    const active = root.activeElement;
    const value = field?.value, startOffset = field?.selectionStart, endOffset = field?.selectionEnd;
    const current = () => samePage() && find(start) === source && find(drop) === source && available(source)
      && getComputedStyle(source).resize === resize && source.checkVisibility({ checkOpacity: true })
      && root.activeElement === active && field?.value === value
      && field?.selectionStart === startOffset && field?.selectionEnd === endOffset;
    const sameBox = (expected: DOMRect) => {
      const now = source.getBoundingClientRect();
      return now.left === expected.left && now.top === expected.top && now.width === expected.width && now.height === expected.height;
    };
    const sizeChanged = () => {
      const now = source.getBoundingClientRect();
      return now.width !== box.width || now.height !== box.height;
    };
    const resizeObserverBudget = 2_000;
    const waitForResize = (timeout: number) => new Promise<boolean>(resolve => {
      const finish = (observed: boolean) => {
        observer.disconnect();
        clearTimeout(timer);
        resolve(observed);
      };
      const observer = new ResizeObserver(() => finish(true));
      const timer = setTimeout(() => finish(false), timeout);
      observer.observe(source);
    });
    return (async () => {
      if (!current() || !hits(source, from) || to.x < 0 || to.y < 0 || to.x >= innerWidth || to.y >= innerHeight
        || axes.length === 0 || axes.some(axis => !Number.isFinite(Number.parseFloat(axis.base)))) {
        return { not_applied: 'The resize needs a visible grip and movement along an allowed axis.' };
      }
      let mouseDown = false, last = from;
      try {
        if (!firePointer(source, 'pointerdown', from, 1) || !current() || !sameBox(box)) {
          return { not_applied: 'The resize start was cancelled or the control changed.' };
        }
        mouseDown = true;
        if (!firePointer(source, 'mousedown', from, 1)) return { not_applied: 'The page cancelled the resize.' };
        const saved = axes.map(({ property }) => [property, source.style.getPropertyValue(property),
          source.style.getPropertyPriority(property)] as const);
        const path = gesturePath(from, to);
        let expected = box;
        let resized = false;
        let observed = false;
        for (const [index, at] of path.entries()) {
          if (!current() || !sameBox(expected)) return { uncertain: true };
          const movement = { x: at.x - last.x, y: at.y - last.y };
          last = at;
          const allowed = firePointer(source, 'pointermove', at, 1, movement)
            && current() && sameBox(expected) && firePointer(source, 'mousemove', at, 1, movement);
          if (!current() || !sameBox(expected)) return { uncertain: true };
          if (!allowed) {
            if (resized) return { uncertain: true };
            for (const [property, prior, priority] of saved) source.style.setProperty(property, prior, priority);
            return { not_applied: 'The page cancelled moving the resize grip.' };
          }
          const fraction = (index + 1) / path.length;
          for (const { property, base, delta } of axes) {
            source.style.setProperty(property, Math.max(0, Math.round(Number.parseFloat(base) + delta * fraction)) + 'px');
          }
          const layout = source.getBoundingClientRect();
          const sizeChanged = layout.width !== expected.width || layout.height !== expected.height;
          expected = layout;
          if (!sizeChanged) continue;
          // The page must be able to observe the first size change and the
          // final size before release. Intermediate samples can coalesce
          // when Chromium is slow to schedule a rendering frame.
          const intermediate = resized && index + 1 < path.length;
          resized = true;
          observed = await waitForResize(intermediate ? 100 : resizeObserverBudget);
          if (!intermediate && !observed) return { uncertain: true };
        }
        if (!resized) {
          for (const [property, prior, priority] of saved) source.style.setProperty(property, prior, priority);
          return { not_applied: 'The control reached its resize limit.' };
        }
        // A clamped resize may have reached its final size before the last
        // sample, while the browser still owed a resize notification.
        if (!observed && !await waitForResize(resizeObserverBudget)) return { uncertain: true };
        if (!current() || !sameBox(expected)) return { uncertain: true };
      } finally {
        if (samePage() && source.isConnected) {
          firePointer(source, 'pointerup', last, 0);
          if (mouseDown) firePointer(source, 'mouseup', last, 0);
        }
      }
      return current() && sizeChanged() ? { outputs: { resized: true } } : { uncertain: true };
    })();
  };
  const pointOnFieldSelection = (control: HTMLTextAreaElement | HTMLInputElement, start: number, end: number,
    offset?: Point): Point | undefined => {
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
    const requested = offset && offsetPoint(control, offset);
    if (offset && !requested) return;
    const wanted = requested && (vertical ? requested.y : requested.x);
    // Text control carets are measured in the live value, including wrapping and scrolling.
    // A boundary hit alone can clamp to text far from the pointer. Use an interior caret
    // or the space between two distinct selected carets on the same line.
    const onLine = (block: number): Point | undefined => {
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
        if (requested && wanted !== undefined && previous?.line === line && previous.offset !== caret.offset
          && wanted >= Math.min(previous.edge, edge) && wanted < Math.max(previous.edge, edge)) return requested;
        const middle = caret.offset > start && caret.offset < end ? edge
          : previous && previous.line === line && previous.offset !== caret.offset && previous.edge !== edge
            ? (previous.edge + edge) / 2 : undefined;
        if (!requested && middle !== undefined && middle >= inlineStart && middle < inlineEnd) {
          const candidate = position(middle, block);
          const at = caretAt(candidate);
          if (at?.offsetNode === control && at.offset >= start && at.offset <= end && hits(control, candidate)) return candidate;
        }
        previous = { offset: caret.offset, edge, line };
      }
    };
    if (requested) return onLine(vertical ? requested.x : requested.y);
    for (let block = blockStart + 0.5; block < blockEnd; block += lineStep) {
      const found = onLine(block);
      if (found) return found;
    }
  };
  const editingHost = (element: HTMLElement) => {
    let editor = element;
    while (editor.parentElement?.isContentEditable) editor = editor.parentElement;
    return editor;
  };
  type DragSelection = { text: string; startNode: Node; startOffset: number; endNode: Node; endOffset: number;
    range?: Range; value?: string; editor?: HTMLElement };
  const sameSelection = (a: DragSelection, b?: DragSelection) => b !== undefined && a.text === b.text && a.value === b.value
    && a.editor === b.editor && a.startNode === b.startNode && a.endNode === b.endNode
    && a.startOffset === b.startOffset && a.endOffset === b.endOffset;
  const selectionRoot = source.getRootNode() as Document | (ShadowRoot & { getSelection?: () => Selection | null });
  const documentSelection = () => selectionRoot.getSelection?.() ?? document.getSelection();
  const rangeSelection = (range: Range, text: string, editor?: HTMLElement): DragSelection | undefined => {
    if (!text.trim() || !source.contains(range.commonAncestorContainer)) return;
    if (editor && range.cloneContents().querySelector(
      'img,svg,video,audio,canvas,iframe,input,textarea,select,button,[contenteditable="false"],[aria-readonly="true"],[aria-hidden="true"],[inert]',
    )) return;
    const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    if (range.startContainer.nodeType === Node.TEXT_NODE) walker.currentNode = range.startContainer;
    let node = walker.currentNode.nodeType === Node.TEXT_NODE ? walker.currentNode : walker.nextNode();
    for (; node; node = walker.nextNode()) {
      if (range.intersectsNode(node) && node.textContent?.trim()) {
        const parent = node.parentElement;
        if (!parent || parent.isContentEditable !== Boolean(editor) || !parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
          || parent.closest('input,textarea,select,[aria-hidden="true"],[inert],[data-recued-owner-surface]')) return;
      }
      if (node === range.endContainer) break;
    }
    return { range, text, editor, startNode: range.startContainer, startOffset: range.startOffset,
      endNode: range.endContainer, endOffset: range.endOffset };
  };
  const selectedText = (): DragSelection | undefined => {
    if (field) {
      const { selectionStart: startOffset, selectionEnd: endOffset, value, type } = field;
      if (selectionRoot.activeElement !== field || startOffset === null || endOffset === null || endOffset <= startOffset
        || type === 'password' || getComputedStyle(field).userSelect === 'none'
        || /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i.test(field.autocomplete)) return;
      const text = value.slice(startOffset, endOffset);
      if (text.trim()) return { text, startNode: field, startOffset, endNode: field, endOffset, value };
      return;
    }
    const selection = documentSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
    const editor = source.isContentEditable ? editingHost(source) : undefined;
    if (editor && (selectionRoot.activeElement !== editor || !available(editor)
      || source.closest('[aria-readonly="true"]') || getComputedStyle(source).userSelect === 'none')) return;
    return rangeSelection(selection.getRangeAt(0), selection.toString(), editor);
  };
  const fieldSelection = source === destination && field && start.point && drop.point && (!modified || copyFieldSelection)
    && !field.readOnly && !field.closest('[aria-readonly="true"]') ? selectedText() : undefined;
  const dragsFieldSelection = Boolean(field && fieldSelection
    && pointOnFieldSelection(field, fieldSelection.startOffset, fieldSelection.endOffset, start.point));
  if (copyFieldSelection && !dragsFieldSelection) {
    return { not_applied: 'A Control-drag within one field must start on its live selected text.' };
  }
  if (!dragsFieldSelection && source === destination && (start.point || drop.point)) {
    if (start.point && drop.point) {
      if (source instanceof HTMLInputElement && source.type === 'range') return dragRange(source, start.point, drop.point);
      const scrolled = dragScrollbarThumb(start.point, drop.point);
      if (scrolled) return scrolled;
      const resized = resizeGrip(start.point, drop.point);
      if (resized) return resized;
    }
    if ((!field && !source.isContentEditable) || !start.point || !drop.point) {
      if (pointerSource && start.point && drop.point) return dragPointer();
      return { not_applied: 'A point drag needs two points in the same supported control.' };
    }
    if (field && (field.type === 'password' || /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i.test(field.autocomplete))) {
      return { protected: true };
    }
    const root = source.getRootNode() as Document | (ShadowRoot & { getSelection?: () => Selection | null });
    let editor = source;
    if (!field) {
      while (editor.parentElement?.isContentEditable) editor = editor.parentElement;
    }
    const selection = field ? null : root.getSelection?.();
    const box = source.getBoundingClientRect();
    const at = ({ x, y }: Point): Point => ({ x: box.left + x, y: box.top + y });
    const from = at(start.point), to = at(drop.point);
    const caretAt = caretIn(root);
    const value = field?.value, type = field?.type, editable = editor.contentEditable;
    let changed = false;
    const observer = field ? undefined : new MutationObserver(() => { changed = true; });
    const current = () => {
      const now = source.getBoundingClientRect();
      changed ||= Boolean(observer?.takeRecords().length);
      return samePage() && currentFrames() && !changed && (field ? field.type === type && field.value === value
        : source.isContentEditable && editor.contentEditable === editable && editor.contains(source) && available(editor))
        && find(start) === source && find(drop) === source && available(source)
        && source.checkVisibility({ checkOpacity: true }) && getComputedStyle(source).userSelect !== 'none'
        && now.left === box.left && now.top === box.top && now.width === box.width && now.height === box.height;
    };
    const hitAt = (where: Point) => {
      const { x, y } = where;
      if (x < box.left || x >= box.right || y < box.top || y >= box.bottom || !hits(source, where)) return;
      const hit = root.elementFromPoint(x, y);
      if (hit instanceof HTMLElement && source.contains(hit) && available(hit)
        && (field || hit.isContentEditable) && getComputedStyle(hit).userSelect !== 'none') return hit;
    };
    const editablePosition = (node: Node, offset: number) => {
      const owner = node instanceof sourceWin.Element ? node : node.parentElement;
      const size = node instanceof sourceWin.Text ? node.length : node.childNodes.length;
      return source.contains(node) && owner instanceof sourceWin.HTMLElement && owner.isContentEditable
        && getComputedStyle(owner).userSelect !== 'none' && available(owner) && offset >= 0 && offset <= size;
    };
    const positionAt = (where: Point) => {
      if (!hitAt(where)) return;
      const caret = caretAt(where);
      if (!caret || caret.offset < 0 || !source.contains(caret.offsetNode)) return;
      const { offsetNode: node, offset } = caret;
      if (field && (node !== field || offset > field.value.length)) return;
      if (!field && !editablePosition(node, offset)) return;
      return { node, offset };
    };
    if ((field ? field.selectionStart === null : !selection) || !current() || !positionAt(from) || !positionAt(to)) {
      return { not_applied: 'Both drag selection points must reach visible text in the editor.' };
    }
    type Position = NonNullable<ReturnType<typeof positionAt>>;
    const same = (a: Position, b: Position) => a.node === b.node && a.offset === b.offset;
    const savedAnchor = extendEditor && selection?.anchorNode && selection.focusNode && root.activeElement === editor
      && editablePosition(selection.anchorNode, selection.anchorOffset) && editablePosition(selection.focusNode, selection.focusOffset)
      ? { node: selection.anchorNode, offset: selection.anchorOffset } : undefined;
    if (extendEditor && !savedAnchor) return shiftRefusal;
    const existingRange = savedAnchor && selection ? snapshotSelection(selection) : undefined;
    const setRange = (anchor: Position, head: Position) => {
      if (field) field.setSelectionRange(Math.min(anchor.offset, head.offset), Math.max(anchor.offset, head.offset),
        head.offset < anchor.offset ? 'backward' : 'forward');
      else selection!.setBaseAndExtent(anchor.node, anchor.offset, head.node, head.offset);
    };
    const rangeAt = (anchor: Position, head: Position) => field
      ? field.selectionStart === Math.min(anchor.offset, head.offset) && field.selectionEnd === Math.max(anchor.offset, head.offset)
      : selection!.anchorNode === anchor.node && selection!.anchorOffset === anchor.offset
        && selection!.focusNode === head.node && selection!.focusOffset === head.offset;
    const fire = (name: string, where: Point, buttons: number) => {
      return firePointer(field ?? hitAt(where) ?? source, name, where, buttons);
    };
    let mouseDown = false;
    let last = from;
    let anchor: Position | undefined;
    let head: Position | undefined;
    observer?.observe(editor, { subtree: true, childList: true, characterData: true });
    try {
      if (!fire('pointerdown', from, 1) || !current() || !positionAt(from)) {
        return { not_applied: 'The drag start was cancelled or the editor changed.' };
      }
      mouseDown = true;
      if (!fire('mousedown', from, 1)) return { not_applied: 'The page cancelled text selection.' };
      if (!current()) return { uncertain: true };
      editor.focus({ preventScroll: true });
      const press = positionAt(from);
      if (!current() || root.activeElement !== editor || !press || existingRange && !existingRange()) return { uncertain: true };
      if (selection?.isCollapsed) {
        const unchanged = snapshotSelection(selection);
        if (!press.node.dispatchEvent(new sourceWin.Event('selectstart', { bubbles: true, cancelable: true }))) {
          return { not_applied: 'The page cancelled text selection.' };
        }
        const livePress = positionAt(from);
        if (!current() || root.activeElement !== editor || !unchanged() || !livePress || !same(press, livePress)) {
          return { uncertain: true };
        }
      }
      anchor = savedAnchor ?? press;
      head = press;
      setRange(anchor, head);
      const steps = Math.min(24, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 12));
      for (let i = 1; i <= steps; i++) {
        last = { x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps };
        if (!current() || !hitAt(last)) return { uncertain: true };
        if (!fire('pointermove', last, 1)) continue;
        if (!current() || !hitAt(last)) return { uncertain: true };
        if (!fire('mousemove', last, 1)) continue;
        const offset = positionAt(last);
        if (!current() || root.activeElement !== editor || !offset || !rangeAt(anchor, head)) return { uncertain: true };
        if (same(offset, head)) continue;
        head = offset;
        setRange(anchor, head);
      }
    } finally {
      if (samePage() && source.isConnected) {
        fire('pointerup', last, 0);
        if (mouseDown) fire('mouseup', last, 0);
      }
      changed ||= Boolean(observer?.takeRecords().length);
      observer?.disconnect();
    }
    if (!current() || root.activeElement !== editor || !anchor || !head) return { uncertain: true };
    if (same(anchor, head) || selection?.isCollapsed) return { not_applied: 'The drag did not select text.' };
    const final = positionAt(to);
    if (!final || !same(final, head) || !rangeAt(anchor, head)) return { uncertain: true };
    try {
      observer?.observe(editor, { subtree: true, childList: true, characterData: true });
      fire('click', to, 0);
      if (!current() || root.activeElement !== editor || !rangeAt(anchor, head)) return { uncertain: true };
    } finally { observer?.disconnect(); }
    return { outputs: { selected: true } };
  }
  // Chromium can create the whole selection on the press, then start an HTML
  // copy drag from that text during the same gesture.
  const atomicAt = (at: Point) => {
    const caret = caretIn(selectionRoot)(at);
    const text = caret?.offsetNode;
    const parent = text?.parentElement, hit = hitAt(source, at);
    if (!caret || !(text instanceof Text) || !parent || !hit?.contains(parent)) return;
    const boundary = textContext(source, parent)?.boundary;
    if (boundary?.mode !== 'all') return;
    const area = boundary.element;
    const runs = renderedRuns(area);
    const first = runs.nextNode();
    if (!first) return;
    let last = first;
    for (let run: Node | null = first; run; run = runs.nextNode()) {
      if (!run.parentElement || textContext(source, run.parentElement)?.boundary?.element !== area) return;
      last = run;
    }
    const range = document.createRange();
    range.setStart(first, 0);
    range.setEnd(last, last.nodeValue!.length);
    if (range.comparePoint(text, caret.offset) !== 0 || ![...range.getClientRects()].some(rect => inRect(at, rect))) return;
    const candidate = rangeSelection(range, range.toString());
    if (candidate) return { area, text, candidate };
  };
  const planAtomic = () => {
    if (frameDrag || modified || field || !pointerSource || !start.point || source.contains(destination)) return;
    const selection = documentSelection();
    if (!selection?.isCollapsed) return;
    const at = point(source, undefined, start.point);
    const plan = at && atomicAt(at);
    if (plan) return { ...plan, selection, unchanged: snapshotSelection(selection) };
  };
  const imageSrc = image?.currentSrc;
  let selected = source.draggable ? undefined : selectedText();
  const atomic = !source.draggable && !selected ? planAtomic() : undefined;
  selected ??= atomic?.candidate;
  if (!source.draggable) {
    if (!selected && pointerSource) return dragPointer();
    if (!selected || frameDrag) return { not_applied: 'The source needs a draggable element or visible selected text.' };
  } else if (!nativeDragAllowedByCss()) {
    return { not_applied: 'CSS disables native dragging from this element.' };
  }
  if (!effectType) return { not_applied: 'The browser could not verify the operation for this HTML drag.' };
  if (!dragsFieldSelection && (source === destination || source.contains(destination) && !selected?.editor)) {
    return { not_applied: 'The drag needs a distinct drop target outside its source.' };
  }
  const destinationPoint = () => point(destination, undefined, drop.point);
  const sourcePoint = () => field && selected ? pointOnFieldSelection(field, selected.startOffset, selected.endOffset, start.point)
    : point(source, selected?.range, start.point);
  const end = destinationPoint(), begin = sourcePoint();
  let atomicSelected = false;
  const selectionCurrent = (selection: DragSelection) => {
    if (!atomic || atomicSelected) return sameSelection(selection, selectedText());
    const at = start.point && offsetPoint(source, start.point);
    const now = at && atomic.unchanged() ? atomicAt(at) : undefined;
    return now?.area === atomic.area && now.text === atomic.text && sameSelection(selection, now.candidate);
  };
  const current = () => samePage() && currentFrames() && find(start) === source && find(drop) === destination && available(source)
    && (selected ? selectionCurrent(selected) : source.draggable && nativeDragAllowedByCss() && image?.currentSrc === imageSrc);
  if (!begin || !end || !current()) {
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
    if (frameDrag || !(destination instanceof HTMLTextAreaElement || destination instanceof HTMLInputElement)
      || destination.selectionStart === null || destination.matches('input[type="password"], [aria-readonly="true"]') || destination.readOnly
      || /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i.test(destination.autocomplete)) return;
    return destination;
  };
  const samePoint = (one: Point | undefined, two: Point) => one?.x === two.x && one.y === two.y;
  const dropCurrent = (at: Point) => samePage() && find(drop) === destination && available(destination) && hits(destination, at)
    && (!drop.point || samePoint(offsetPoint(destination, drop.point), at));
  const richDropAt = (at: Point) => {
    if (frameDrag || !(destination instanceof HTMLElement) || !destination.isContentEditable) return;
    const root = destination.getRootNode() as Document | ShadowRoot;
    const target = root.elementFromPoint(at.x, at.y);
    if (!(target instanceof HTMLElement) || !destination.contains(target) || !target.isContentEditable) return;
    const editor = editingHost(target);
    const caret = caretIn(root)(at);
    if (!caret || !target.contains(caret.offsetNode) || !available(target)
      || target.closest('[aria-readonly="true"]') || !available(editor)) return;
    const node = caret.offsetNode;
    const extent = node.nodeType === Node.TEXT_NODE ? node.textContent?.length ?? 0 : node.childNodes.length;
    if (caret.offset < 0 || caret.offset > extent) return;
    return { root, target, editor, node, offset: caret.offset, content: node.textContent, mode: editor.contentEditable };
  };
  type RichDrop = NonNullable<ReturnType<typeof richDropAt>>;
  const sameRichDrop = (plan: RichDrop, at: Point) => {
    const next = richDropAt(at);
    return dropCurrent(at) && next?.root === plan.root && next.editor === plan.editor && next.target === plan.target
      && next.node === plan.node && next.offset === plan.offset && next.content === plan.content && next.mode === plan.mode;
  };
  const editText = (editor: HTMLElement, root: Document | ShadowRoot,
    command: 'insertText' | 'insertHTML' | 'delete' | 'undo' | 'redo',
    text: string, report: (event: InputEvent) => void) => {
    const nativeInputTypes = { insertText: 'insertText', insertHTML: '', delete: 'deleteContentBackward',
      undo: 'historyUndo', redo: 'historyRedo' };
    const nativeInputType = nativeInputTypes[command];
    const normalizeInput = (event: Event) => {
      if (!(event instanceof InputEvent) || !event.isTrusted || event.inputType !== nativeInputType
        || event.composedPath()[0] !== editor) return;
      event.stopImmediatePropagation();
      report(event);
    };
    window.addEventListener('input', normalizeInput, true);
    if (root !== document) root.addEventListener('input', normalizeInput, true);
    try { return document.execCommand(command, false, text); }
    finally {
      window.removeEventListener('input', normalizeInput, true);
      if (root !== document) root.removeEventListener('input', normalizeInput, true);
    }
  };
  const fitsField = (control: HTMLInputElement | HTMLTextAreaElement, text: string, removed = 0) =>
    (control.maxLength < 0 || control.value.length + text.length - removed <= control.maxLength)
    && (!(control instanceof HTMLInputElement) || !/[\r\n]/.test(text));
  const fieldDropCaret = (field: HTMLInputElement | HTMLTextAreaElement, at: Point) => {
    if (field.value === '') return 0;
    const caret = caretIn(field.getRootNode())(at);
    return caret?.offsetNode === field ? caret.offset : undefined;
  };
  const insertDropText = (field: HTMLInputElement | HTMLTextAreaElement, text: string, at: Point,
    exact = false, rebasedOffset?: number): boolean => {
    const { value, type } = field;
    const root = field.getRootNode() as Document | ShadowRoot;
    const usable = () => dropCurrent(at) && textField() === field && field.type === type && root.activeElement === field;
    field.focus({ preventScroll: true });
    if (!usable() || field.value !== value) return false;
    const offset = rebasedOffset ?? fieldDropCaret(field, at);
    if (offset === undefined || offset < 0 || offset > value.length) return false;
    field.setSelectionRange(offset, offset);
    const edit = { inputType: 'insertFromDrop', data: text, bubbles: true, composed: true };
    if (!field.dispatchEvent(new InputEvent('beforeinput', { ...edit, cancelable: true }))) return !exact;
    if (!usable() || field.value !== value || field.selectionStart !== offset || field.selectionEnd !== offset
      || exact && !fitsField(field, text)) return false;
    const inserted = editText(field, root, 'insertText', text, event => {
      // The native edit keeps undo and length handling. Report the gesture
      // that caused the edit and select the inserted text as Chromium does.
      const size = field.value.length - value.length;
      if (usable() && size > 0) field.setSelectionRange(offset, offset + size);
      field.dispatchEvent(new InputEvent('input', { ...edit, data: event.data ?? field.value.slice(offset, offset + size) }));
    });
    return inserted && (!exact || dropCurrent(at) && field.value === value.slice(0, offset) + text + value.slice(offset));
  };
  const formattingTags = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'sub', 'sup', 'code', 'mark', 'small',
    'span', 'br', 'p', 'div', 'pre', 'blockquote', 'ul', 'ol', 'li']);
  const textStyles = ['font-weight', 'font-style', 'font-size', 'font-family', 'text-decoration-line', 'vertical-align',
    'color', 'background-color'];
  const formattedSelection = (editor: HTMLElement, range: Range): string => {
    const markup = document.createElement('div');
    const wrapper = (element: Element): HTMLElement | undefined => {
      if (!(element instanceof HTMLElement) || !formattingTags.has(element.localName)) return;
      const safe = document.createElement(element.localName);
      for (const name of textStyles) {
        const value = element.style.getPropertyValue(name);
        if (value) safe.style.setProperty(name, value);
      }
      return safe;
    };
    const fragment = range.cloneContents();
    const pending: Array<{ node: Node; parent: HTMLElement }> =
      [...fragment.childNodes].reverse().map(node => ({ node, parent: markup }));
    while (pending.length) {
      const { node, parent } = pending.pop()!;
      if (node.nodeType === Node.TEXT_NODE) {
        parent.append(node.textContent ?? '');
      } else if (node instanceof Element && !node.matches('script, style, template, noscript')) {
        const safe = wrapper(node);
        if (safe) parent.append(safe);
        for (let child = node.lastChild; child; child = child.previousSibling) pending.push({ node: child, parent: safe ?? parent });
      }
    }
    // cloneContents excludes common ancestors, including the inline element
    // when the entire selection is inside a single formatted run.
    const common = range.commonAncestorContainer;
    let ancestor = common instanceof Element ? common : common.parentElement;
    const inline = /^(?:b|strong|i|em|u|s|strike|del|sub|sup|code|mark|small|span)$/;
    while (ancestor && ancestor !== editor) {
      const safe = inline.test(ancestor.localName) ? wrapper(ancestor) : undefined;
      if (safe) {
        while (markup.firstChild) safe.append(markup.firstChild);
        markup.append(safe);
      }
      ancestor = ancestor.parentElement;
    }
    return markup.innerHTML;
  };
  const markup = selected?.editor && selected.range && selected.editor.contentEditable !== 'plaintext-only'
    ? formattedSelection(selected.editor, selected.range) : undefined;
  const transfer = new DataTransfer();
  if (selected) {
    transfer.setData('text/plain', selected.text);
    if (markup) transfer.setData('text/html', markup);
  } else if (source instanceof sourceWin.HTMLAnchorElement && source.hasAttribute('href')
    && (source.protocol === 'https:' || source.protocol === 'http:') && !source.username && !source.password) {
    // Seed ordinary link data before dragstart so the page can replace it.
    const url = source.href;
    transfer.setData('text/uri-list', url);
    transfer.setData('text/plain', url);
    const link = document.createElement('a');
    link.href = url;
    link.textContent = source.innerText || url;
    transfer.setData('text/html', link.outerHTML);
  } else if (image?.complete && image.naturalWidth > 0 && imageSrc) {
    // Chromium drags the loaded resource selected by srcset or picture.
    const url = new URL(imageSrc);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) {
      transfer.setData('text/uri-list', url.href);
    }
  }
  const insertRichDrop = (plan: RichDrop, text: string, at: Point, exact = false,
    rebased?: () => boolean, insertedNative?: () => void): boolean => {
    const { root, editor, target, node, offset, mode } = plan;
    const before = editor.innerHTML;
    const current = () => (rebased ? rebased() : sameRichDrop(plan, at)) && editor.innerHTML === before;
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
    if (!target.dispatchEvent(new InputEvent('beforeinput', { ...edit, targetRanges, cancelable: true }))) return !exact;
    if (root.activeElement !== editor || !current()
      || !selection.isCollapsed || selection.anchorNode !== node || selection.anchorOffset !== offset) return false;
    const html = mode !== 'plaintext-only' && markup && transfer.getData('text/html') === markup
      && transfer.getData('text/plain') === selected?.text ? markup : undefined;
    const compact = (value: string) => value.replace(/\s+/gu, '');
    let expected: string | undefined;
    if (exact) {
      const content = document.createRange();
      content.selectNodeContents(editor);
      content.setEnd(node, offset);
      const prefix = content.toString();
      content.selectNodeContents(editor);
      content.setStart(node, offset);
      expected = compact(prefix + text + content.toString());
    }
    let inserted = false;
    const command = editText(editor, root, html ? 'insertHTML' : 'insertText', html ?? text, () => {
      inserted = true;
      insertedNative?.();
      editor.dispatchEvent(new InputEvent('input', edit));
    });
    return command && (!exact || inserted && samePage() && available(editor) && editingHost(editor) === editor
      && compact(editor.textContent ?? '') === expected);
  };
  const editSource = field && selected?.value !== undefined && !field.readOnly && !field.matches('[aria-readonly="true"]')
    ? field : selected?.editor;
  const editableDestination = textField() ?? richDropAt(end)?.editor;
  const copyOnly = Boolean(atomic || editableDestination && field && selected?.value !== undefined && !editSource);
  const moveSource = !copyFieldSelection && editableDestination
    && (editableDestination !== editSource || selected?.editor === editableDestination || dragsFieldSelection) ? editSource : undefined;
  const effectChannel = effectType;
  type Effect = 'copy' | 'move' | 'link';
  let effectAllowed = 'uninitialized', dropEffect: Effect | 'none' = 'none', effectsAvailable = true;
  const permits = (effect: Effect) =>
    effectAllowed === 'uninitialized' || effectAllowed === 'all' || effectAllowed.toLowerCase().includes(effect);
  const fire = (target: Node, phase: string, at: Point, data = transfer, relatedTarget?: Element | null) => {
    const metadata = phase + '/' + effectAllowed + '/' + dropEffect;
    data.setData(effectChannel, metadata);
    try {
      const view = (target.ownerDocument?.defaultView ?? window) as Window & typeof globalThis;
      return target.dispatchEvent(new view.DragEvent(phase, { bubbles: true, cancelable: true, composed: true, dataTransfer: data,
        ...(frameDrag ? { view } : {}), ...(phase === 'dragend' ? {} : held), clientX: at.x, clientY: at.y, relatedTarget }));
    } finally {
      const answer = data.getData(effectChannel);
      const choice = /^(none|copy|copyLink|copyMove|link|linkMove|move|all|uninitialized)\/(none|copy|link|move)$/.exec(answer);
      effectsAvailable &&= answer === '' || choice !== null;
      if (choice) {
        effectAllowed = choice[1]!;
        dropEffect = choice[2] as Effect | 'none';
      }
      data.clearData(effectChannel);
    }
  };
  const moveText = (origin: HTMLElement, target: HTMLElement, text: string,
    dropReady: () => boolean, insertDrop: (insertedNative?: () => void) => boolean): boolean => {
    const selection = selected!;
    const { value, startOffset, endOffset, range } = selection;
    const control = value !== undefined ? field : undefined;
    const internal = origin === target;
    const type = control?.type, mode = origin.contentEditable;
    const root = origin.getRootNode() as Document | (ShadowRoot & { getSelection?: () => Selection | null });
    const sourceAvailable = () => samePage() && available(origin) && origin.getRootNode() === root
      && !origin.matches('[aria-readonly="true"]')
      && (control ? control.type === type && !control.readOnly : origin.isContentEditable && origin.contentEditable === mode);
    const current = () => sourceAvailable() && find(start) === source && origin.contains(source)
      && available(source) && !source.closest('[aria-readonly="true"]');
    const canRemove = () => current() && root.activeElement === origin && sameSelection(selection, selectedText())
      && dropReady();
    if (!canRemove()) return false;
    const edit = { inputType: 'deleteByDrag', bubbles: true, composed: true,
      targetRanges: range && mode !== 'plaintext-only' ? [new StaticRange(range)] : [] };
    if (!origin.dispatchEvent(new InputEvent('beforeinput', { ...edit, cancelable: true }))) {
      if (internal) return false;
      dropEffect = permits('copy') ? 'copy' : 'none';
      return dropEffect === 'copy' && dropReady() && insertDrop();
    }
    if (!canRemove()) return false;
    const insert = (insertedNative?: () => void) => current() && (internal || dropReady()) && insertDrop(insertedNative);
    const reportRemoval = () => origin.dispatchEvent(new InputEvent('input', {
      inputType: edit.inputType, bubbles: true, composed: true,
    }));
    const reportRestore = () => origin.dispatchEvent(new InputEvent('input', {
      inputType: 'insertReplacementText', data: text, bubbles: true, composed: true,
    }));
    const targetControl = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target : undefined;
    const targetState = () => targetControl?.value ?? target.innerHTML;
    const targetBefore = targetState(), targetType = targetControl?.type, targetMode = target.contentEditable;
    const targetRoot = target.getRootNode() as Document | ShadowRoot;
    const targetAvailable = () => available(target) && target.getRootNode() === targetRoot
      && !target.closest('[aria-readonly="true"]') && (targetControl
        ? targetControl.type === targetType && !targetControl.readOnly
        : target.isContentEditable && target.contentEditable === targetMode && editingHost(target) === target);
    if (control && value !== undefined) {
      const remaining = value.slice(0, startOffset) + value.slice(endOffset);
      // Keep the native source edit so Undo can still reach edits that
      // preceded the move. Only pair the two commands if their native input
      // events were consecutive in this document.
      const edits: EventTarget[] = [];
      const observe = (event: Event) => {
        const editor = event.composedPath()[0];
        if (event.isTrusted && editor) edits.push(editor);
      };
      window.addEventListener('input', observe, true);
      let confirmed = false;
      try {
        const removed = editText(origin, root, 'delete', '', reportRemoval);
        confirmed = removed && control.value === remaining && insert();
        return confirmed;
      } finally {
        window.removeEventListener('input', observe, true);
        if (!confirmed && control.isConnected && control.type === type && control.value === remaining) {
          control.setRangeText(text, startOffset, startOffset, 'select');
          reportRestore();
        } else if (confirmed && edits.length === 2 && edits[0] === origin && edits[1] === target
          && (internal || control.value === remaining) && sourceAvailable() && targetAvailable()) {
          const targetAfter = targetState();
          let moved = true, replaying = false;
          const lifetime = new AbortController();
          const listener = { signal: lifetime.signal };
          const end = () => lifetime.abort();
          const matches = (isMoved: boolean) => sourceAvailable() && targetAvailable()
            && (internal || control.value === (isMoved ? remaining : value))
            && targetState() === (isMoved ? targetAfter : targetBefore);
          window.addEventListener('input', () => { if (!replaying) end(); }, { ...listener, capture: true });
          // Run after the page's beforeinput handlers have had their veto.
          window.addEventListener('beforeinput', event => {
            if (!(event instanceof InputEvent) || event.defaultPrevented || !event.cancelable || replaying
              || (!event.isTrusted && !world.recuedHistoryBeforeInputs?.has(event))) return;
            const command = moved ? 'undo' : 'redo';
            const inputType = moved ? 'historyUndo' : 'historyRedo';
            const first = moved ? target : origin, second = moved ? origin : target;
            const firstRoot = moved ? targetRoot : root, secondRoot = moved ? root : targetRoot;
            const recipient = event.composedPath()[0];
            if (event.inputType !== inputType || recipient !== first && (event.isTrusted || recipient !== second)) return;
            if (!matches(moved)) { end(); return; }
            const other = recipient === first ? second : first;
            const allowed = internal || other.dispatchEvent(new InputEvent('beforeinput', {
              inputType, bubbles: true, composed: true, cancelable: true,
            }));
            event.preventDefault();
            if (!allowed) return;
            if (lifetime.signal.aborted || !matches(moved)) { end(); return; }
            replaying = true;
            const acknowledged: HTMLElement[] = [];
            try {
              const applied = editText(first, firstRoot, command, '', () => acknowledged.push(first));
              // An unrelated or refused history command must never cause a
              // second command. Verify the first inverse and its actual recipient.
              if (applied && acknowledged[0] === first && sourceAvailable() && targetAvailable()
                && control.value === remaining && (internal || targetState() === targetBefore)) {
                editText(second, secondRoot, command, '', () => acknowledged.push(second));
              }
              if ((acknowledged.length === 2 || internal && applied && acknowledged[0] === first)
                && matches(!moved)) moved = !moved;
              else end();
            } finally {
              // Deliver both input receipts after applying the pair, just
              // as Chromium's own grouped move exposes both restored values.
              for (const editor of new Set(acknowledged)) editor.dispatchEvent(new InputEvent('input', {
                inputType, bubbles: true, composed: true,
              }));
              replaying = false;
              if (!matches(moved)) end();
            }
          }, listener);
          window.addEventListener('pagehide', end, { once: true, signal: lifetime.signal });
        }
      }
    }
    if (!range) return false;
    const liveSelection = () => root.getSelection?.() ?? document.getSelection();
    const original = liveSelection();
    const anchorNode = original?.anchorNode, anchorOffset = original?.anchorOffset ?? 0;
    const focusNode = original?.focusNode, focusOffset = original?.focusOffset ?? 0;
    // A tentative rich-text deletion must be reversible without adding an
    // entry to the browser's undo history. Track only the affected nodes.
    const format = new Set<HTMLElement>();
    for (const node of [range.startContainer, range.endContainer]) {
      for (let at = node instanceof HTMLElement ? node : node.parentElement; at && at !== origin; at = at.parentElement) {
        if (!at.attributes.length && /^(?:b|em|i|mark|s|small|span|strong|sub|sup|u)$/.test(at.localName)) format.add(at);
      }
    }
    const options = { subtree: true, childList: true, characterData: true, characterDataOldValue: true,
      attributes: true, attributeOldValue: true };
    const reverse = (records: readonly MutationRecord[]) => {
      for (const change of [...records].reverse()) {
        if (change.type === 'characterData') (change.target as CharacterData).data = change.oldValue ?? '';
        else if (change.type === 'attributes' && change.attributeName) {
          const element = change.target as Element;
          if (change.oldValue === null) element.removeAttributeNS(change.attributeNamespace, change.attributeName);
          else element.setAttributeNS(change.attributeNamespace, change.attributeName, change.oldValue);
        } else if (change.type === 'childList') {
          for (const node of change.addedNodes) change.target.removeChild(node);
          for (const node of change.removedNodes) change.target.insertBefore(node, change.nextSibling);
        }
      }
    };
    const pairInternalHistory = (records: MutationRecord[], withoutDrop: string, targetAfter: string) => {
      // The source deletion and destination insertion share one host. Its
      // native entry owns the insertion. Reverse the source deletion after
      // Undo, or reapply it before Redo so the native offsets still match.
      let moved = true;
      let changes = records;
      const lifetime = new AbortController();
      const end = () => {
        watcher.disconnect();
        lifetime.abort();
      };
      const watcher = new MutationObserver(end);
      watcher.observe(origin, options);
      window.addEventListener('pagehide', end, { once: true, signal: lifetime.signal });
      window.addEventListener('beforeinput', event => {
        const inputType = moved ? 'historyUndo' : 'historyRedo';
        if (!(event instanceof InputEvent) || event.defaultPrevented || !event.cancelable || event.inputType !== inputType
          || (!event.isTrusted && !world.recuedHistoryBeforeInputs?.has(event)) || event.composedPath()[0] !== origin) return;
        const command = moved ? 'undo' : 'redo';
        if (!sourceAvailable() || !targetAvailable() || root.activeElement !== origin || watcher.takeRecords().length
          || targetState() !== (moved ? targetAfter : targetBefore) || !document.queryCommandEnabled(command)) {
          end();
          return;
        }
        event.preventDefault();
        let inverse: MutationRecord[] | undefined;
        if (!moved) {
          reverse(changes);
          inverse = watcher.takeRecords();
          if (targetState() !== withoutDrop) {
            reverse(inverse);
            end();
            return;
          }
        }
        let receipt = false;
        const applied = editText(origin, root, command, '', () => { receipt = true; });
        watcher.takeRecords();
        if (!applied || !receipt || targetState() !== (moved ? withoutDrop : targetAfter)) {
          if (inverse && targetState() === withoutDrop) reverse(inverse);
          end();
          return;
        }
        if (moved) {
          reverse(changes);
          changes = watcher.takeRecords();
        } else {
          changes = inverse!;
        }
        moved = !moved;
        origin.dispatchEvent(new InputEvent('input', { inputType, bubbles: true, composed: true }));
        if (targetState() !== (moved ? targetAfter : targetBefore) || watcher.takeRecords().length) end();
      }, { signal: lifetime.signal });
    };
    const pairHistory = (records: MutationRecord[], targetAfter: string) => {
      // The destination insertion owns the browser's history entry. Replay
      // the source mutation only with that entry's confirmed Undo or Redo.
      // Stop tracking if either draft is edited independently.
      let moved = true;
      let changes = records;
      const lifetime = new AbortController();
      const end = () => {
        watcher.disconnect();
        lifetime.abort();
      };
      const watcher = new MutationObserver(end);
      watcher.observe(origin, options);
      const usable = () => sourceAvailable() && targetAvailable() && watcher.takeRecords().length === 0;
      const inputType = () => moved ? 'historyUndo' : 'historyRedo';
      const listener = { capture: true, signal: lifetime.signal };
      target.addEventListener('beforeinput', event => {
        if (!(event instanceof InputEvent) || event.defaultPrevented
          || (!event.isTrusted && !world.recuedHistoryBeforeInputs?.has(event)) || event.inputType !== inputType()) return;
        if (targetState() !== (moved ? targetAfter : targetBefore) || !usable()) {
          end();
          return;
        }
        if (!origin.dispatchEvent(new InputEvent('beforeinput', {
          inputType: event.inputType, bubbles: true, composed: true, cancelable: true,
        }))) event.preventDefault();
        if (!usable()) {
          event.preventDefault();
          end();
        }
      }, listener);
      target.addEventListener('input', event => {
        if (!(event instanceof InputEvent) || !event.isTrusted || event.inputType !== inputType()
          || targetState() !== (moved ? targetBefore : targetAfter) || !usable()) {
          end();
          return;
        }
        reverse(changes);
        changes = watcher.takeRecords();
        moved = !moved;
        origin.dispatchEvent(new InputEvent('input', { inputType: event.inputType, bubbles: true, composed: true }));
      }, listener);
      window.addEventListener('pagehide', end, { once: true, signal: lifetime.signal });
    };
    const observer = new MutationObserver(() => {});
    observer.observe(origin, options);
    let changes: MutationRecord[] | undefined, confirmed = false;
    let withoutDrop = '', changedDuringRemoval = false;
    try {
      const removed = range.cloneRange();
      removed.deleteContents();
      // Range deletion keeps a partially selected inline wrapper even when
      // its last character was removed. Clean those empty formatting nodes.
      for (const element of format) {
        if (!element.textContent && !element.childElementCount) element.remove();
      }
      if (origin.contains(removed.startContainer)) liveSelection()?.collapse(removed.startContainer, removed.startOffset);
      changes = observer.takeRecords();
      if (changes.length === 0) return false;
      reportRemoval();
      if (internal) {
        changedDuringRemoval = observer.takeRecords().length > 0;
        if (changedDuringRemoval) return false;
        withoutDrop = targetState();
      }
      confirmed = insert(internal ? () => observer.takeRecords() : undefined);
      return confirmed;
    } finally {
      const pending = observer.takeRecords();
      const laterEdits = changedDuringRemoval || changes !== undefined && pending.length > 0;
      changes ??= pending;
      observer.disconnect();
      if (confirmed && !laterEdits) {
        if (internal) pairInternalHistory(changes, withoutDrop, targetState());
        else pairHistory(changes, targetState());
      } else if (!confirmed && changes.length && !laterEdits && origin.isConnected) {
        reverse(changes);
        if (root.activeElement === origin && anchorNode && focusNode && origin.contains(anchorNode) && origin.contains(focusNode)) {
          liveSelection()?.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
        }
        reportRestore();
      }
    }
  };
  const positioned = frameDrag || modified || start.point !== undefined || drop.point !== undefined;
  const receiverAt = (at: Point) => richDropAt(at)?.target ?? (frameDrag || modified || drop.point ? hitAt(destination, at) : destination);
  const pointerTarget = positioned ? hitAt(source, begin) : undefined;
  if (positioned && (!pointerTarget || !dropCurrent(end))) {
    return { not_applied: 'The drag points are no longer visible on the source and drop target.' };
  }
  if (source.draggable) {
    for (let at = pointerTarget; at && at !== source;
      at = at.assignedSlot ?? at.parentElement ?? (at.getRootNode() as ShadowRoot).host) {
      if (at instanceof sourceWin.HTMLElement && at.draggable) return { not_applied: 'A different draggable element covers the start point.' };
    }
  }
  let sentMouseDown = false;
  const releasePointer = () => {
    if (!pointerTarget?.isConnected || !samePage() || !currentFrames()) return;
    firePointer(pointerTarget, 'pointerup', begin, 0);
    if (sentMouseDown) firePointer(pointerTarget, 'mouseup', begin, 0);
  };
  if (pointerTarget) {
    const stillAtStart = () => current() && hitAt(source, begin) === pointerTarget && dropCurrent(end)
      && (!start.point || samePoint(sourcePoint(), begin));
    const down = firePointer(pointerTarget, 'pointerdown', begin, 1);
    let mouseAllowed = false;
    if (down && stillAtStart()) {
      sentMouseDown = true;
      mouseAllowed = firePointer(pointerTarget, 'mousedown', begin, 1);
    }
    if (!mouseAllowed || !stillAtStart()) {
      releasePointer();
      return { not_applied: 'The page cancelled the press or a drag point changed.' };
    }
    if (!selected) {
      focusOnPress(pointerTarget);
      if (!stillAtStart()) {
        releasePointer();
        return { uncertain: true };
      }
    }
    if (atomic) {
      const allowed = atomic.text.dispatchEvent(new Event('selectstart', { bubbles: true, cancelable: true }));
      if (!allowed || !stillAtStart()) {
        releasePointer();
        return { not_applied: 'The page cancelled selection or the text under the drag start changed.' };
      }
      const { startNode, startOffset, endNode, endOffset } = atomic.candidate;
      atomic.selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset);
      const applied = selectedText();
      if (!applied || applied.startNode !== startNode || applied.startOffset !== startOffset
        || applied.endNode !== endNode || applied.endOffset !== endOffset) {
        releasePointer();
        return { uncertain: true };
      }
      atomicSelected = true;
      selected = applied;
      transfer.setData('text/plain', applied.text);
    }
  }
  if (!fire(dragOrigin, 'dragstart', begin)) {
    if (pointerTarget && allowPointerDrag) return dragPointer({ target: pointerTarget, from: begin, to: end });
    releasePointer();
    return { not_applied: 'The page cancelled the drag start.' };
  }
  if (pointerTarget?.isConnected && samePage() && currentFrames()) firePointer(pointerTarget, 'pointercancel', begin, 0);
  let endAt = begin;
  let receiver: Element | undefined;
  let receiverData = transfer;
  let dropped = false;
  let lastRoute = toRoute(source.ownerDocument, begin);
  const fireOnRoute = (target: Element, phase: string, at: Point, data: DataTransfer, related?: Element) => {
    const local = fromRoute(target.ownerDocument, at);
    if (local) fire(target, phase, local, data, related?.ownerDocument === target.ownerDocument ? related : null);
  };
  const retarget = (next: Element | undefined, at: Point, data = transfer) => {
    if (next === receiver) return;
    const prior = receiver, priorData = receiverData;
    receiver = next;
    receiverData = data;
    if (next) fireOnRoute(next, 'dragenter', at, data, prior);
    if (prior?.isConnected && samePage() && currentFrames()) fireOnRoute(prior, 'dragleave', at, priorData, next);
  };
  try {
    if (!effectsAvailable) return { uncertain: true };
    const targetNow = samePage() && currentFrames() && find(drop) === destination ? destinationPoint() : undefined;
    const targetRoute = toRoute(destination.ownerDocument, targetNow);
    const from = lastRoute;
    if (!targetNow || !from || !targetRoute || !receiverAt(targetNow)) return { uncertain: true };
    const routeCurrent = () => dropCurrent(targetNow) && samePoint(toRoute(destination.ownerDocument, targetNow), targetRoute);
    fire(dragOrigin, 'drag', begin);
    const moving = () => effectsAvailable && moveSource && transfer.getData('text/plain') === selected?.text && permits('move')
      && (!markup || !editableDestination?.isContentEditable || transfer.getData('text/html') === markup);
    const defaultEffect = (): Effect | 'none' => copyFieldSelection ? (permits('copy') ? 'copy' : 'none')
      : !modified && moving() ? 'move' : (['copy', 'move', 'link'] as const).find(permits) ?? 'none';
    if (start.point || drop.point || acrossFrames) {
      // Preview targets can inspect the advertised types. Only the drop
      // target receives the payload the source supplied.
      const preview = new DataTransfer();
      for (const item of transfer.items) {
        if (item.kind === 'string') preview.setData(item.type, '');
        else preview.items.add(new File([], '', { type: item.type }));
      }
      for (const at of gesturePath(from, targetRoute).slice(0, -1)) {
        if (!routeCurrent()) return { uncertain: true };
        const hit = receiverOnRoute(at);
        if (hit && inside(destination, hit)) continue;
        lastRoute = at;
        if (!acrossFrames) endAt = at;
        dropEffect = defaultEffect();
        const next = hit && !inside(source, hit) ? hit : undefined;
        retarget(next, at, preview);
        if (!routeCurrent()) return { uncertain: true };
        if (next && receiverOnRoute(at) === next) fireOnRoute(next, 'dragover', at, preview);
      }
    }
    endAt = targetNow;
    lastRoute = targetRoute;
    const finalReceiver = routeCurrent() ? receiverAt(endAt) : undefined;
    if (!finalReceiver) return { uncertain: true };
    dropEffect = defaultEffect();
    retarget(finalReceiver, targetRoute);
    if (!routeCurrent() || receiverAt(endAt) !== finalReceiver) return { uncertain: true };
    const custom = !fire(finalReceiver, 'dragover', endAt);
    const field = textField();
    const rich = richDropAt(endAt);
    const text = transfer.getData('text/plain');
    if (copyOnly && !custom && dropEffect !== 'none') dropEffect = permits('copy') ? 'copy' : 'none';
    if (!effectsAvailable) return { uncertain: true };
    if (dropEffect === 'none' || !permits(dropEffect) || copyFieldSelection && dropEffect !== 'copy') {
      return { not_applied: 'The drop target declined this drag. Inspect the page for the outcome.' };
    }
    // A native text field or editing host can accept text by default.
    if (!custom && ((!field && !rich) || text === '' || dropEffect === 'link')) {
      return { not_applied: 'The page did not accept a drop at that target.' };
    }
    if (!routeCurrent() || receiverAt(endAt) !== finalReceiver) return { uncertain: true };
    const valueBeforeDrop = field?.value;
    const typeBeforeDrop = field?.type;
    const htmlBeforeDrop = rich?.editor.innerHTML;
    // Page-managed drop zones own their edits. Bridge applies the move only
    // when Chromium's default text drop would handle the same selected text.
    const activeDestination = field ?? rich?.editor;
    const move = activeDestination === editableDestination && !custom && dropEffect === 'move' && moving() ? moveSource : undefined;
    const internalField = field !== undefined && move === field;
    const fieldOffset = internalField && field ? fieldDropCaret(field, endAt) : undefined;
    let rebasedFieldOffset: number | undefined;
    if (internalField) {
      if (fieldOffset === undefined || !selected || fieldOffset >= selected.startOffset && fieldOffset <= selected.endOffset) {
        return { not_applied: 'The drop caret must be outside the selected text to move it.' };
      }
      rebasedFieldOffset = fieldOffset > selected.endOffset ? fieldOffset - selected.text.length : fieldOffset;
    }
    const internal = rich && move === rich.editor ? rich : undefined;
    const dropCaret = internal ? document.createRange() : undefined;
    if (internal && dropCaret) {
      if (!selected?.range || selected.range.comparePoint(internal.node, internal.offset) === 0) {
        return { not_applied: 'The drop caret must be outside the selected text to move it.' };
      }
      dropCaret.setStart(internal.node, internal.offset);
      dropCaret.collapse(true);
    }
    const removed = internalField ? text.length : 0;
    if (move && field && !fitsField(field, text, removed)) return { not_applied: 'The destination cannot keep all of the selected text.' };
    if (!move && !custom && dropEffect === 'move') {
      if (!permits('copy')) return { not_applied: 'The drop no longer accepts the selected text as a move.' };
      dropEffect = 'copy';
    }
    const useDefault = fire(finalReceiver, 'drop', endAt);
    dropped = true;
    if (useDefault && move && activeDestination) {
      const dropReady = () => field ? dropCurrent(endAt) && textField() === field && field.type === typeBeforeDrop
        && field.value === valueBeforeDrop && fitsField(field, text, removed)
        && (!internalField || fieldDropCaret(field, endAt) === fieldOffset)
        : rich !== undefined && sameRichDrop(rich, endAt) && rich.editor.innerHTML === htmlBeforeDrop;
      const insertDrop = (insertedNative?: () => void) => {
        if (field) return insertDropText(field, text, endAt, true, rebasedFieldOffset);
        if (!rich) return false;
        if (!dropCaret) return insertRichDrop(rich, text, endAt, true);
        // A live range follows shifts caused by deleting the selection from
        // this host. Retain the observed destination's identity and scope.
        const { startContainer: node, startOffset: offset } = dropCaret;
        const rebased = () => samePage() && find(drop) === destination && available(rich.target)
          && destination.contains(rich.target) && rich.target.contains(node) && rich.target.isContentEditable
          && editingHost(rich.target) === rich.editor && rich.editor.contentEditable === rich.mode
          && rich.editor.getRootNode() === rich.root && !rich.target.closest('[aria-readonly="true"]')
          && dropCaret.startContainer === node && dropCaret.startOffset === offset;
        return insertRichDrop({ ...rich, node, offset, content: node.textContent }, text, endAt, true, rebased, insertedNative);
      };
      if (!moving() || !moveText(move, activeDestination, text, dropReady, insertDrop)) {
        dropEffect = 'none';
        return { uncertain: true };
      }
    } else if (useDefault && field && text !== '' && field.value === valueBeforeDrop) {
      if (field.type !== typeBeforeDrop || !insertDropText(field, text, endAt)) {
        dropEffect = 'none';
        return { uncertain: true };
      }
    } else if (useDefault && rich && text !== '' && !insertRichDrop(rich, text, endAt)) {
      dropEffect = 'none';
      return { uncertain: true };
    }
    return { outputs: { dropped: true } };
  } finally {
    if (!dropped) {
      dropEffect = 'none';
      if (receiver?.isConnected && lastRoute && samePage() && currentFrames()) {
        fireOnRoute(receiver, 'dragleave', lastRoute, receiverData);
      }
    }
    // A native rich edit can remove the text node that started the drag.
    const originDocument = dragOrigin.ownerDocument;
    if (!frameDrag || samePage() && dragOrigin.isConnected && originDocument?.defaultView?.document === originDocument) {
      fire(dragOrigin.isConnected ? dragOrigin : selected?.editor ?? dragOrigin, 'dragend',
        frameDrag && source.ownerDocument !== destination.ownerDocument ? begin : endAt);
    }
  }
};
