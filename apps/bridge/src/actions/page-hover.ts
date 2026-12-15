/** A scoped wheel event and its scrolling default in the Bridge document world. */

import type { BrowserWheelGesture } from '@recued/contracts';
import type { PageInteractionWorld } from './page-inspect.js';

export const wheelPageElement = (
  selector: string, expectedUrl: string | null, ref: string | null, wheel: BrowserWheelGesture, approved?: readonly string[],
): { wheel_dispatched: true; wheel_prevented: boolean } | { frame_wheel: string[] }
  | { blocked: true } | { missing: true } | { stale: true } | { not_hit: true } => {
  const bound = () => !document.documentElement.hasAttribute('data-recued-owner-surface')
    && (expectedUrl == null || location.href === expectedUrl);
  if (!bound()) return { blocked: true };
  const marked = (globalThis as typeof globalThis & { recuedPageRefs?: { byRef: Map<string, Element> } }).recuedPageRefs;
  const found = ref == null ? document.querySelector(selector) : marked?.byRef.get(ref) ?? null;
  if (ref != null && !found?.isConnected) return { stale: true };
  if (!found) return { missing: true };
  const element = found as HTMLElement;
  const inertOf = (globalThis as PageInteractionWorld).recuedInertOf
    ?? ((node: Element) => node.closest('[inert], dialog:modal')?.hasAttribute('inert') === true);
  if (inertOf(element)) return { stale: true };
  const doc = element.ownerDocument;
  const win = (doc.defaultView ?? window) as Window & typeof globalThis;
  const box = element.getBoundingClientRect();
  const left = Math.max(0, box.left), right = Math.min(win.innerWidth, box.right);
  const top = Math.max(0, box.top), bottom = Math.min(win.innerHeight, box.bottom);
  if (right <= left || bottom <= top || !element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) return { not_hit: true };
  const clientX = wheel.point ? box.left + wheel.point.x : (left + right) / 2;
  const clientY = wheel.point ? box.top + wheel.point.y : (top + bottom) / 2;
  if (clientX < left || clientX >= right || clientY < top || clientY >= bottom) return { not_hit: true };
  const above = (node: Element): Element | null => node.assignedSlot ?? node.parentElement
    ?? (node.getRootNode() as ShadowRoot).host ?? null;
  const chrome = (globalThis as typeof globalThis & {
    chrome?: { dom?: { openOrClosedShadowRoot?: (host: Element) => ShadowRoot | null | undefined } };
  }).chrome;
  const hitAt = (scope: Document, x: number, y: number): Element | null => {
    let hit = scope.elementFromPoint(x, y);
    for (let depth = 0; hit && depth < 32; depth++) {
      const shadow = chrome?.dom?.openOrClosedShadowRoot?.(hit) ?? hit.shadowRoot;
      const inner = shadow?.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    return hit;
  };
  const positionedContainer = (node: Element, view: Window, fixed: boolean): Element => {
    // The wheel default follows the layout containing block. offsetParent can
    // stop at a zoom boundary or the body without identifying that block.
    for (let parent = above(node); parent; parent = above(parent)) {
      const style = view.getComputedStyle(parent);
      if (style.display === 'contents') continue;
      if (!fixed && style.position !== 'static') return parent;
      const transforms = style.display !== 'inline' && (style.transform !== 'none' || style.translate !== 'none'
        || style.rotate !== 'none' || style.scale !== 'none' || style.perspective !== 'none');
      if (transforms || style.filter !== 'none' || style.backdropFilter !== 'none'
        || /(?:^|\s)(?:layout|paint|strict|content)(?:\s|$)/.test(style.contain) || style.contentVisibility === 'auto'
        || style.willChange.split(/\s*,\s*/).some(property =>
          /^(?:transform|translate|rotate|scale|perspective|filter|backdrop-filter|contain|content-visibility)$/.test(property))) {
        return parent;
      }
    }
    return node.ownerDocument.scrollingElement ?? node.ownerDocument.documentElement;
  };
  const within = (target: Element, hit: Element | null): boolean => {
    for (let node = hit; node; node = above(node)) {
      if (node === target) return true;
    }
    return false;
  };
  const hit = hitAt(doc, clientX, clientY);
  if (!hit || !within(element, hit) || inertOf(hit)) return { not_hit: true };

  // The ref can originate inside an inline frame. Bind its host chain to
  // the observed root, so a default scroll cannot escape that scope.
  const frames = new Map<Document, { host: HTMLIFrameElement; url: string }>();
  for (let child = doc; child !== document;) {
    const host = child.defaultView?.frameElement as HTMLIFrameElement | null | undefined;
    if (!host?.isConnected || host.contentDocument !== child || frames.size >= 31
      || !child.documentElement || child.documentElement.hasAttribute('data-recued-owner-surface')) return { blocked: true };
    const url = child.URL;
    if (!['about:blank', 'about:srcdoc'].includes(url) && new URL(url).origin !== location.origin) return { blocked: true };
    frames.set(child, { host, url });
    child = host.ownerDocument;
  }
  const points = new Map<Document, { x: number; y: number }>();
  const reachable = () => {
    let x = clientX, y = clientY;
    points.set(doc, { x, y });
    for (const [child, { host, url }] of frames) {
      if (child.URL !== url || child.documentElement?.hasAttribute('data-recued-owner-surface')
        || !host.isConnected || host.contentDocument !== child || inertOf(host)
        || !host.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        || !host.offsetWidth || !host.offsetHeight) return false;
      const rect = host.getBoundingClientRect();
      const style = host.ownerDocument.defaultView?.getComputedStyle(host);
      x = rect.left + (x + host.clientLeft + (parseFloat(style?.paddingLeft ?? '') || 0)) * rect.width / host.offsetWidth;
      y = rect.top + (y + host.clientTop + (parseFloat(style?.paddingTop ?? '') || 0)) * rect.height / host.offsetHeight;
      if (!within(host, hitAt(host.ownerDocument, x, y))) return false;
      points.set(host.ownerDocument, { x, y });
    }
    return true;
  };
  if (!reachable()) return { not_hit: true };
  if (frames.size) {
    const urls = [location.href, ...[...frames.values()].map(frame => frame.url)];
    if (!approved) return { frame_wheel: urls };
    if (approved.length !== urls.length || urls.some((url, index) => url !== approved[index])) return { stale: true };
  } else if (approved) return { stale: true };

  // Each embedding frame has its own CSS-pixel scale. currentCSSZoom
  // on an element in the child document starts again inside that document.
  const frameZoom = new Map<Document, number>([[document, 1]]);
  for (const [child, { host }] of [...frames].reverse()) {
    frameZoom.set(child, (frameZoom.get(host.ownerDocument) ?? 1) * (host.currentCSSZoom || 1));
  }
  // The viewport can use the body's overflow even when html computes to visible.
  const viewportStyle = (doc: Document, view: Window, rootStyle: CSSStyleDeclaration) => {
    const root = doc.documentElement, body = doc.body;
    const canPropagate = (style: CSSStyleDeclaration) => style.display !== 'none'
      && style.contain === 'none' && style.contentVisibility === 'visible';
    if (root.localName === 'html' && body?.localName === 'body' && body.parentElement === root
      && rootStyle.overflowX === 'visible' && rootStyle.overflowY === 'visible' && canPropagate(rootStyle)) {
      const bodyStyle = view.getComputedStyle(body);
      if (canPropagate(bodyStyle)) return bodyStyle;
    }
    return rootStyle;
  };

  const horizontal = wheel.direction === 'left' || wheel.direction === 'right';
  const pixels = (wheel.direction === 'up' || wheel.direction === 'left' ? -1 : 1) * wheel.pixels;
  const delta = pixels / (frameZoom.get(doc) ?? 1);
  const shifted = wheel.modifiers?.includes('Shift') === true;
  const canUseWheelTarget = () => bound() && hit.isConnected && hit.ownerDocument === doc
    && within(element, hit) && !inertOf(hit) && reachable();
  const overOpenVolumeControl = (media: HTMLMediaElement): boolean => {
    if (!media.controls || !canUseWheelTarget() || hitAt(doc, clientX, clientY) !== media) return false;
    const root = media.getRootNode();
    if (!(root instanceof win.Document || root instanceof win.ShadowRoot)) return false;
    const path: string[] = [];
    for (let node: Element | null = media; node; node = node.parentElement) {
      const parent = node.parentNode as Document | Element | ShadowRoot | null;
      if (!parent) return false;
      path.unshift(':nth-child(' + (Array.prototype.indexOf.call(parent.children, node) + 1) + ')');
    }
    const selector = path[0] + ':not(* > *)' + path.slice(1).map(part => ' > ' + part).join('');
    if (root.querySelector(selector) !== media) return false;

    // The shadow hit is retargeted to the player. Avoid drawing conclusions
    // from isolated parts if the page can reposition or change their hit area.
    const read = new Set<CSSStyleSheet>();
    const hitProperties = ['all', 'pointer-events', 'position', 'inset', 'z-index', 'transform', 'translate',
      'rotate', 'scale', 'clip-path', 'animation', 'animation-name', 'overflow', 'overflow-x', 'overflow-y'];
    const useSheet = (sheet: CSSStyleSheet): boolean => {
      if (read.has(sheet) || sheet.disabled || sheet.media.mediaText && !win.matchMedia(sheet.media.mediaText).matches) return true;
      read.add(sheet);
      try { return [...sheet.cssRules].every(useRule); }
      catch { return false; }
    };
    const useRule = (rule: CSSRule): boolean => {
      if (rule instanceof win.CSSImportRule) return !rule.styleSheet || useSheet(rule.styleSheet);
      if (rule instanceof win.CSSStyleRule && rule.selectorText.includes('::-webkit-media-controls')
        && hitProperties.some(property => rule.style.getPropertyValue(property))) return false;
      if (rule instanceof win.CSSMediaRule && !win.matchMedia(rule.conditionText).matches) return true;
      return !('cssRules' in rule) || [...(rule as CSSGroupingRule).cssRules].every(useRule);
    };
    if (![...root.styleSheets, ...root.adoptedStyleSheets].every(useSheet)) return false;

    const sheets = [...root.adoptedStyleSheets];
    const probe = new win.CSSStyleSheet();
    const hide = selector + '{visibility:hidden!important}';
    const pseudo = (part: string) => ':where(' + selector + ')::-webkit-media-controls-' + part;
    const slider = pseudo('volume-slider');
    const volumeParts = [pseudo('volume-control-container'), pseudo('mute-button'), slider].join(',');
    const isMediaAt = (x: number) => root.elementFromPoint(x, clientY) === media;
    try {
      root.adoptedStyleSheets = [...sheets, probe];
      probe.replaceSync(hide);
      if (win.getComputedStyle(media).visibility !== 'hidden' || isMediaAt(clientX)) return false;
      probe.replaceSync(hide + '@layer {' + volumeParts + '{visibility:visible}}');
      if (!isMediaAt(clientX)) return false;

      // The mute button and its container still hit when the slider is
      // closed. The open slider alone accepts pointer hits, even if the page
      // hides its paint. A closing slider loses those hits before it shrinks.
      probe.replaceSync(hide + slider + '{visibility:visible!important}');
      if (isMediaAt(clientX)) return true;
      const rect = media.getBoundingClientRect();
      const left = Math.max(0, rect.left), right = Math.min(win.innerWidth, rect.right);
      const stride = Math.max(4, 8 * (media.currentCSSZoom || 1), (right - left) / 100);
      for (let x = left + stride / 2; x < right; x += stride) {
        if (isMediaAt(x)) return true;
      }
      return false;
    } finally {
      root.adoptedStyleSheets = sheets;
    }
  };
  // On Chromium the event keeps its original axes while Shift redirects the
  // uncanceled scrolling default to the horizontal axis.
  const scrollHorizontal = horizontal || shifted;
  const offset = scrollHorizontal ? 'scrollLeft' : 'scrollTop';
  const axis = scrollHorizontal ? 'left' : 'top';
  const scrollAndResnap = (node: Element, snapHost: HTMLElement | SVGElement, before: number, distance: number) => {
    const current = () => bound() && node.isConnected && snapHost.isConnected
      && node.ownerDocument === snapHost.ownerDocument && hit.isConnected && !inertOf(hit) && reachable();
    const excursion = () => {
      if (current()) node.scrollTo({ [axis]: before + distance, behavior: 'instant' });
      return node[offset] !== before;
    };

    const view = snapHost.ownerDocument.defaultView;
    const animatedExcursion = (property: string, value: string): boolean | undefined => {
      const effect = snapHost.animate({ [property]: [value, value] }, { duration: 1, fill: 'both' });
      try {
        effect.pause();
        effect.currentTime = 0;
        if (property === 'scrollSnapType' && view?.getComputedStyle(snapHost).scrollSnapType !== 'none') return;
        return excursion();
      } finally {
        effect.cancel();
      }
    };

    // A smaller snapport can admit the excursion within the currently
    // selected area. Keep snapping enabled so Chromium retains that selection.
    const padding = scrollHorizontal ? distance < 0 ? 'scrollPaddingLeft' : 'scrollPaddingRight'
      : distance < 0 ? 'scrollPaddingTop' : 'scrollPaddingBottom';
    const size = scrollHorizontal ? node.clientWidth : node.clientHeight;
    const value = view?.getComputedStyle(snapHost)[padding] ?? 'auto';
    const inset = (parseFloat(value) || 0) * (value.endsWith('%') ? size / 100 : 1);
    let moved = animatedExcursion(padding, (inset + Math.abs(distance)) + 'px');
    if (!moved) moved = animatedExcursion('scrollSnapType', 'none');

    // Preserve completion on layouts that cannot move inside the current
    // snap area and whose important declarations outrank the animation.
    if (moved === undefined && current()) {
      const declaration = snapHost.style;
      const property = 'scroll-snap-type';
      const original = declaration.getPropertyValue(property), priority = declaration.getPropertyPriority(property);
      const hadStyle = snapHost.hasAttribute('style');
      try {
        declaration.setProperty(property, 'none', 'important');
        moved = excursion();
      } finally {
        // Restore just the changed property so a custom element's style
        // reaction can keep other edits.
        if (declaration.getPropertyValue(property) === 'none' && declaration.getPropertyPriority(property) === 'important') {
          if (original) declaration.setProperty(property, original, priority);
          else declaration.removeProperty(property);
          if (!hadStyle && snapHost.getAttribute('style') === '') snapHost.removeAttribute('style');
        }
      }
    }
    if (moved && current()) node.scrollTo({ [axis]: before, behavior: 'smooth' });
  };
  // One gesture has one wheel tick. The legacy tick is separate from
  // the pixel delta and has the opposite sign in Chrome.
  const tick = pixels < 0 ? 120 : -120;
  const event = new win.WheelEvent('wheel', {
    view: win, clientX, clientY, screenX: win.screenX + clientX, screenY: win.screenY + clientY,
    deltaX: horizontal ? delta : 0, deltaY: horizontal ? 0 : delta, deltaMode: 0,
    ...(horizontal ? { wheelDeltaX: tick } : { wheelDeltaY: tick }),
    ctrlKey: wheel.modifiers?.includes('Control') === true, altKey: wheel.modifiers?.includes('Alt') === true,
    shiftKey: shifted, metaKey: wheel.modifiers?.includes('Meta') === true,
    bubbles: true, cancelable: true, composed: true,
  });
  let volumeHandled = false;
  const media = hit instanceof win.HTMLMediaElement && overOpenVolumeControl(hit) ? hit : null;
  const useVolumeWheel = (incoming: Event) => {
    if (!media || incoming !== event || event.cancelBubble || !overOpenVolumeControl(media)) return;
    // Chrome's listener receives the event inside the player after capture
    // and before the page's bubble listeners. preventDefault() can stop the
    // page scroll, but only stopping propagation keeps it out of the control.
    const level = media.muted ? 0 : media.volume;
    media.volume = Math.max(0, Math.min(1, level + Math.sign(tick) * 0.1));
    media.muted = false;
    volumeHandled = true;
  };
  media?.addEventListener('wheel', useVolumeWheel, true);
  let allowed: boolean;
  try { allowed = hit.dispatchEvent(event); }
  finally { media?.removeEventListener('wheel', useVolumeWheel, true); }
  if (allowed && !volumeHandled && canUseWheelTarget()) {
    // Only the hit child gets the event. The default follows its layout and
    // can cross only the already checked same-origin frames.
    const visited = new Set<Element>();
    for (let node: Element | null = hit; node && !visited.has(node);) {
      visited.add(node);
      const owner: Document = node.ownerDocument;
      const view = owner.defaultView as (Window & typeof globalThis) | null;
      if (!view) break;
      const style: CSSStyleDeclaration = view.getComputedStyle(node);
      const viewport: boolean = node === owner.scrollingElement;
      const root = owner.documentElement;
      // The root governs viewport overscroll when quirks mode scrolls the body.
      const boundaryStyle = viewport && node !== root ? view.getComputedStyle(root) : style;
      const overflowStyle = viewport ? viewportStyle(owner, view, boundaryStyle) : style;
      const overflow = scrollHorizontal ? overflowStyle.overflowX : overflowStyle.overflowY;
      const boundary = scrollHorizontal ? boundaryStyle.overscrollBehaviorX : boundaryStyle.overscrollBehaviorY;
      const contained = boundary === 'contain' || boundary === 'none';
      const size = scrollHorizontal ? node.clientWidth : node.clientHeight;
      const extent = (scrollHorizontal ? node.scrollWidth : node.scrollHeight) - size;
      const userScroll = /^(?:auto|scroll|overlay)$/.test(overflow);
      // A native single-line editor scrolls its text along the inline axis
      // even though the input itself reports overflow: clip.
      const textScroll = scrollHorizontal === (style.writingMode === 'horizontal-tb')
        && node instanceof view.HTMLInputElement && /^(?:text|search|tel|url|email|password|number)$/.test(node.type);
      const scrollable = extent > 0 && (viewport ? !/^(?:hidden|clip)$/.test(overflow) : userScroll || textScroll);
      if (scrollable) {
        const before = node[offset];
        // Wheel deltas are in viewport pixels. Element scroll offsets use the
        // scroller's CSS pixels, independently of zoom on the hit child.
        const zoom = (frameZoom.get(owner) ?? 1) * (viewport ? 1 : node.currentCSSZoom || 1);
        const distance = pixels / zoom;
        const snapAxis = boundaryStyle.scrollSnapType.split(' ', 1)[0];
        const inline = scrollHorizontal === (style.writingMode === 'horizontal-tb');
        const snaps = snapAxis === 'both' || snapAxis === (scrollHorizontal ? 'x' : 'y')
          || snapAxis === (inline ? 'inline' : 'block');
        if (snaps) {
          // A pixel wheel selects a destination. scrollBy also supplies an
          // intended direction, which can force the next snap point.
          node.scrollTo({ [axis]: before + distance, behavior: 'instant' });
          const reversedAxis = inline ? (style.direction === 'rtl') !== (style.writingMode === 'sideways-lr')
            : style.writingMode.endsWith('-rl');
          const reversedFlex = style.display.includes('flex') && style.flexDirection === (inline ? 'row-reverse' : 'column-reverse');
          const reversed = reversedAxis !== reversedFlex;
          // A snap back to the same position still consumes the wheel while
          // there is room to scroll in that direction.
          if (pixels < 0 ? before > (reversed ? -extent : 0) : before < (reversed ? 0 : extent)) {
            const snapHost = viewport ? root : node;
            if (node[offset] === before && (snapHost instanceof view.HTMLElement || snapHost instanceof view.SVGElement)) {
              // An instant snap to the same offset never scrolls. Apply the
              // pixel movement and let the browser finish the return and
              // deliver its own scrollend.
              scrollAndResnap(node, snapHost, before, distance);
            }
            break;
          }
        } else node.scrollBy({ [axis]: distance, behavior: 'instant' });
        if (node[offset] !== before || contained) break;
      }
      // Zero scroll range is a boundary for a scroll container. Hidden
      // overflow can contain the wheel as well. Clip creates no container.
      if (contained && (size > 0 && (userScroll || overflow === 'hidden')
        || (viewport || node === root) && frames.has(owner))) break;
      if (node.matches(':modal, :fullscreen')) {
        // The top-layer box uses the viewport even under a transformed ancestor.
        node = owner.scrollingElement;
      } else if (node.matches(':popover-open')) {
        const layer: Element = node;
        const point = points.get(owner);
        // After the popover's own scroll area, the wheel follows the
        // rendered page beneath the pointer. Its DOM parent can be elsewhere.
        // In the document stack, a shadow popover is retargeted to its host.
        // Hit-test in its own tree to see what is painted behind the layer.
        const scope = layer.getRootNode() as Document | ShadowRoot;
        node = point ? scope.elementsFromPoint(point.x, point.y)
          .find(candidate => !within(layer, candidate) && !visited.has(candidate) && !inertOf(candidate)) ?? null : null;
        node ??= owner.scrollingElement;
      } else {
        node = !viewport && node !== root && (style.position === 'fixed' || style.position === 'absolute')
          ? positionedContainer(node, view, style.position === 'fixed') : above(node) ?? frames.get(owner)?.host ?? null;
      }
    }
  }
  return { wheel_dispatched: true, wheel_prevented: !allowed };
};
