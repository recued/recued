type Axis = 'x' | 'y';

export interface PageScrollbarHit {
  axis: Axis;
  part: 'thumb' | 'before' | 'after';
  scale: number;
  minimum: number;
  maximum: number;
  offset: number;
  thumbStart: number;
  travel: number;
  pageStep: number;
  centeredOffset: number;
}

export interface PageScrollbars {
  at(element: Element, x: number, y: number): PageScrollbarHit | undefined;
  move(element: Element, axis: Axis, offset: number, onScroll?: () => void): Promise<boolean>;
}

/** Install the shared scrollbar geometry in the extension's isolated document world. */
export const preparePageScrollbars = (expectedUrl: string): boolean => {
  if (location.href !== expectedUrl || document.documentElement.hasAttribute('data-recued-owner-surface')) return false;
  const world = globalThis as typeof globalThis & { recuedPageScrollbars?: PageScrollbars };
  if (world.recuedPageScrollbars) return true;
  const pixels = (value: string) => Number.parseFloat(value) || 0;
  const scrolls = /^(?:auto|scroll|overlay)$/;
  const at: PageScrollbars['at'] = (element, x, y) => {
    if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml') return;
    const scroller = element as HTMLElement;
    const owner = scroller.ownerDocument, view = owner.defaultView;
    if (!view || scroller === owner.scrollingElement || scroller === owner.body || !scroller.isConnected) return;
    const { offsetWidth: width, offsetHeight: height, clientLeft: left, clientTop: top,
      clientWidth: innerWidth, clientHeight: innerHeight, scrollWidth, scrollHeight } = scroller;
    if (width === 0 || height === 0 || scrollWidth <= innerWidth && scrollHeight <= innerHeight) return;
    const box = scroller.getBoundingClientRect();
    const sx = box.width / width, sy = box.height / height;
    if (!(sx > 0 && sy > 0)) return;
    const px = (x - box.left) / sx, py = (y - box.top) / sy;
    const right = left + innerWidth, bottom = top + innerHeight;
    // The normal content box and the resize corner are outside either track.
    const vertical = scrollHeight > innerHeight && py >= top && py < bottom && (px < left || px >= right);
    const horizontal = scrollWidth > innerWidth && px >= left && px < right && (py < top || py >= bottom);
    if (!vertical && !horizontal) return;
    const style = view.getComputedStyle(scroller);
    if (style.scrollbarWidth === 'none' || !scrolls.test(vertical ? style.overflowY : style.overflowX)) return;
    const leading = vertical ? pixels(style.borderLeftWidth) : pixels(style.borderTopWidth);
    const trailing = vertical ? width - pixels(style.borderRightWidth) : height - pixels(style.borderBottomWidth);
    const before = vertical ? left : top, after = vertical ? right : bottom;
    const cross = vertical ? px : py;
    const near = cross >= leading && cross < before;
    if (!near && !(cross >= after && cross < trailing)) return;
    if (Math.min(before - leading, trailing - after) >= 3) {
      // With stable both-edges the other gutter is intentionally empty.
      if (!vertical || near !== (style.direction === 'rtl')) return;
    }
    const thickness = near ? before - leading : trailing - after;
    if (thickness < 3) return;
    for (let node: Element | null = scroller; node; node = node.assignedSlot ?? node.parentElement
      ?? (node.getRootNode() as ShadowRoot).host ?? null) {
      const css = view.getComputedStyle(node);
      if (css.perspective !== 'none' || css.rotate !== 'none' || css.scale !== 'none') return;
      if (css.transform !== 'none') {
        const matrix = new DOMMatrixReadOnly(css.transform);
        if (!matrix.is2D || matrix.a <= 0 || matrix.d <= 0 || matrix.b !== 0 || matrix.c !== 0) return;
      }
    }

    const axis = vertical ? 'y' : 'x';
    const dimension = vertical ? 'height' : 'width';
    const viewport = vertical ? innerHeight : innerWidth;
    const total = vertical ? scrollHeight : scrollWidth;
    const offset = vertical ? scroller.scrollTop : scroller.scrollLeft;
    const horizontalWriting = style.writingMode === 'horizontal-tb';
    const inline = horizontalWriting === horizontal;
    const inlineReversed = (style.direction === 'rtl') !== (style.writingMode === 'sideways-lr');
    const axisReversed = inline ? inlineReversed : style.writingMode.endsWith('-rl');
    const flexReversed = /^(?:inline-)?flex$/.test(style.display) && style.flexDirection.endsWith('-reverse')
      && style.flexDirection.startsWith('row') === inline;
    const reversed = axisReversed !== flexReversed;
    const extent = total - viewport;
    const minimum = reversed ? -extent : 0, maximum = reversed ? 0 : extent;
    if (offset < minimum || offset > maximum) return;

    const mac = view.navigator.platform.startsWith('Mac');
    const pseudo = view.getComputedStyle(scroller, '::-webkit-scrollbar');
    const custom = style.scrollbarWidth === 'auto' && style.scrollbarColor === 'auto'
      && pixels(vertical ? pseudo.width : pseudo.height) > 0;
    if (custom && (pseudo.display === 'none' || pseudo.visibility === 'hidden')) return;
    let start = vertical ? top : left, length = viewport, minimumThumb = thickness;
    if (custom) {
      const thumb = view.getComputedStyle(scroller, '::-webkit-scrollbar-thumb');
      const track = view.getComputedStyle(scroller, '::-webkit-scrollbar-track');
      const button = view.getComputedStyle(scroller, '::-webkit-scrollbar-button');
      if (thumb.display === 'none' || thumb.visibility === 'hidden' || track.display === 'none'
        || button.display !== 'none' && pixels(button[dimension]) > 0) return;
      // The track and thumb styles can vary with their orientation. Use the
      // geometry of the visible, unbuttoned track on the requested axis.
      const leadingMargin = pixels(vertical ? track.marginTop : track.marginLeft);
      const trailingMargin = pixels(vertical ? track.marginBottom : track.marginRight);
      start += leadingMargin;
      length -= leadingMargin + trailingMargin;
      minimumThumb = Math.max(minimumThumb, pixels(thumb[dimension]), pixels(vertical ? thumb.minHeight : thumb.minWidth));
    } else if (!mac && style.scrollbarWidth !== 'thin') {
      // Classic desktop Chromium puts one square arrow at either end.
      start += thickness;
      length -= 2 * thickness;
    }
    const along = (vertical ? py : px) - start;
    const thumb = Math.min(length, Math.max(minimumThumb, Math.round(length * viewport / total)));
    const travel = length - thumb;
    if (!(along >= 0 && along < length && travel > 0)) return;
    const position = (offset - minimum) * travel / extent;
    const thumbStart = position > 0 ? Math.max(1, Math.floor(position)) : 0;
    const part = along < thumbStart ? 'before' : along < thumbStart + thumb ? 'thumb' : 'after';
    const pageStep = Math.max(1, Math.floor(viewport * 0.875), mac ? viewport - 40 : 0);
    const scale = vertical ? sy : sx;
    const trackOrigin = (vertical ? box.top : box.left) + start * scale;
    // Chromium floors the mouse point, uses the snapped scrollbar bounds,
    // and moves the thumb by the difference from its integer center.
    const pressed = Math.floor((Math.floor(vertical ? y : x) - Math.round(trackOrigin)) / scale);
    const centered = Math.max(0, Math.min(travel, pressed - Math.floor(thumb / 2)));
    const centeredOffset = Math.round(minimum + centered * extent / travel);
    return { axis, part, scale, minimum, maximum, offset, thumbStart, travel, pageStep, centeredOffset };
  };
  const move: PageScrollbars['move'] = (element, axis, offset, onScroll) => {
    const read = () => axis === 'x' ? element.scrollLeft : element.scrollTop;
    const original = read();
    if (original === offset) return Promise.resolve(false);
    return new Promise(resolve => {
      const started = () => onScroll?.();
      const finish = (settled: boolean) => {
        clearTimeout(timer);
        element.removeEventListener('scroll', started);
        element.removeEventListener('scrollend', complete);
        resolve(settled && read() !== original);
      };
      const complete = () => finish(true);
      const timer = setTimeout(() => finish(false), 2_000);
      element.addEventListener('scroll', started, { once: true });
      element.addEventListener('scrollend', complete, { once: true });
      element.scrollTo({ [axis === 'x' ? 'left' : 'top']: offset, behavior: 'smooth' });
    });
  };
  world.recuedPageScrollbars = { at, move };
  return true;
};
