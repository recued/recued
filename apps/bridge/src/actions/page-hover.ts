/** A scoped wheel event and its scrolling default in the Bridge document world. */

import type { BrowserWheelGesture } from '@recued/contracts';
import type { PageInteractionWorld } from './page-inspect.js';

export const wheelPageElement = (selector: string, expectedUrl: string | null, ref: string | null, wheel: BrowserWheelGesture):
  { wheel_dispatched: true; wheel_prevented: boolean }
  | { blocked: true } | { missing: true } | { stale: true } | { not_hit: true } => {
  // Chrome passes arguments as JSON, so an absent one can arrive as null.
  if (document.documentElement.hasAttribute('data-recued-owner-surface')
    || (expectedUrl != null && location.href !== expectedUrl)) return { blocked: true };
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
  const clientX = (left + right) / 2, clientY = (top + bottom) / 2;
  const above = (node: Element): Element | null => node.assignedSlot ?? node.parentElement
    ?? (node.getRootNode() as ShadowRoot).host ?? null;
  let hit = doc.elementFromPoint(clientX, clientY);
  const chrome = (globalThis as typeof globalThis & {
    chrome?: { dom?: { openOrClosedShadowRoot?: (host: Element) => ShadowRoot | null | undefined } };
  }).chrome;
  for (let depth = 0; hit && depth < 32; depth++) {
    const root = chrome?.dom?.openOrClosedShadowRoot?.(hit) ?? hit.shadowRoot;
    const inner = root?.elementFromPoint(clientX, clientY);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  const within = (target: Element): boolean => {
    for (let node: Element | null = target; node; node = above(node)) {
      if (node === element) return true;
    }
    return false;
  };
  if (!hit || !within(hit) || inertOf(hit)) return { not_hit: true };
  const horizontal = wheel.direction === 'left' || wheel.direction === 'right';
  const pixels = (wheel.direction === 'up' || wheel.direction === 'left' ? -1 : 1) * wheel.pixels;
  const offset = horizontal ? 'scrollLeft' : 'scrollTop';
  const movement = horizontal ? { left: pixels } : { top: pixels };
  const url = location.href;
  const allowed = hit.dispatchEvent(new win.WheelEvent('wheel', {
    view: win, clientX, clientY, screenX: win.screenX + clientX, screenY: win.screenY + clientY,
    deltaX: horizontal ? pixels : 0, deltaY: horizontal ? 0 : pixels, deltaMode: 0,
    bubbles: true, cancelable: true, composed: true,
  }));
  if (allowed && hit.isConnected && hit.ownerDocument === doc && within(hit) && location.href === url
    && !doc.documentElement.hasAttribute('data-recued-owner-surface') && !inertOf(hit)) {
    // Synthetic wheel events do not scroll. Apply that default only when the
    // page allows it, following the scrollers under the pointer.
    for (let node: Element | null = hit; node; node = above(node)) {
      const style = win.getComputedStyle(node);
      const overflow = horizontal ? style.overflowX : style.overflowY;
      const extent = horizontal ? node.scrollWidth - node.clientWidth : node.scrollHeight - node.clientHeight;
      if (extent <= 0 || (node === doc.scrollingElement ? /^(?:hidden|clip)$/.test(overflow)
        : !/^(?:auto|scroll|overlay)$/.test(overflow))) continue;
      const before = node[offset];
      node.scrollBy({ ...movement, behavior: 'instant' });
      const boundary = horizontal ? style.overscrollBehaviorX : style.overscrollBehaviorY;
      if (node[offset] !== before || boundary === 'contain' || boundary === 'none') break;
    }
  }
  return { wheel_dispatched: true, wheel_prevented: !allowed };
};
