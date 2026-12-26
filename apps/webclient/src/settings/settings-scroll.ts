/** Keep the app bar in place when revealing a setting. Some browsers also
 * scroll the document after positioning the independently scrolling main. */
export const scrollSettingsTarget = (target: HTMLElement, block: ScrollLogicalPosition = 'start'): void => {
  const outer = target.closest?.('[data-recued-webclient-content]')?.ownerDocument.scrollingElement;
  const top = outer?.scrollTop;
  target.scrollIntoView?.({ block, inline: 'nearest' });
  if (outer && top !== undefined && outer.scrollTop !== top) outer.scrollTop = top;
};
