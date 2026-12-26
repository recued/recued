/**
 * Remember the result being read, independent of the number of groups
 * that have arrived above it. The query and navigation restore their own
 * positions. Never anchor a new query or an explicit change of result type.
 */
export const rememberSearchPosition = (
  root: HTMLElement, host: Element | null, active: Element | null, revealing: boolean,
): ((next: Element | null) => boolean) | undefined => {
  const page = root.querySelector<HTMLElement>('.rq-search');
  if (!page || !host || typeof host.getBoundingClientRect !== 'function') return;
  const matchesLeft = page.querySelector('.rq-matches')?.scrollLeft ?? 0;
  const detailsTop = page.querySelector('.rq-sources[open] .rq-source-body')?.scrollTop ?? 0;
  const bounds = host.getBoundingClientRect();
  const top = host === root.ownerDocument.scrollingElement ? 0 : bounds.top;
  const bottom = top + host.clientHeight;
  const selector = '.rq-row-btn, [data-document-search-file]';
  const focused = active?.closest?.('.rq-row')?.querySelector<HTMLElement>(selector)
    ?? active?.closest?.<HTMLElement>(selector);
  const inView = (node: HTMLElement) => {
    const rect = node.getBoundingClientRect();
    return rect.height > 0 && rect.bottom > top && rect.top < bottom;
  };
  // Leave the beginning of the list at the top while the owner types.
  // Prefer the focused record. Otherwise follow the first visible row.
  let anchor: HTMLElement | undefined;
  if (!revealing) {
    if (focused && page.contains(focused) && inView(focused)) anchor = focused;
    else if (host.scrollTop > 1) {
      anchor = Array.from(page.querySelectorAll<HTMLElement>(selector)).find(inView);
    }
  }
  // Match by action and source-specific keys, never label, position or
  // references to the old (now detached) DOM. Attributes are not selectors.
  const identity = anchor?.getAttributeNames().filter(name => name.startsWith('data-'))
    .map(name => [name, anchor?.getAttribute(name)] as const);
  const y = anchor?.getBoundingClientRect().top;
  return next => {
    const rail = root.querySelector('.rq-matches');
    if (rail && matchesLeft) rail.scrollLeft = matchesLeft;
    const details = root.querySelector('.rq-sources[open] .rq-source-body');
    if (details && detailsTop) details.scrollTop = detailsTop;
    if (!next || !identity?.length || y === undefined) return false;
    const row = Array.from(root.querySelectorAll<HTMLElement>('.rq-search .rq-row-btn, .rq-search [data-document-search-file]'))
      .find(item => identity.every(([name, value]) => item.getAttribute(name) === value));
    if (!row) return false;
    const shift = row.getBoundingClientRect().top - y;
    // Repeated fractional layout differences can drift on integer scroll hosts.
    if (Math.abs(shift) >= 1) next.scrollTop += shift;
    return true;
  };
};
