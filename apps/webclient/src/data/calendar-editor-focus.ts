export const CALENDAR_EDITOR_DESKTOP_MEDIA = '(min-width:1280px) and (hover:hover) and (pointer:fine)';

/** Keep keyboard focus clear of the action bar. Scroll after Tab and actual
 * viewport changes so pointer activation keeps the target under the cursor. */
export const createCalendarEditorFocus = (footerSelector: string) => {
  let editor: HTMLElement | null = null;
  let focusVisibilityObserver: ResizeObserver | null = null;
  const revealFocusedControl = () => {
    const form = editor;
    const footer = form?.querySelector(footerSelector);
    const scroller = form?.closest<HTMLElement>('[data-recued-webclient-content]');
    const control = form?.ownerDocument.activeElement;
    if (!control || !form?.contains(control) || !footer || !scroller
      || form.ownerDocument.defaultView?.getComputedStyle(footer).position !== 'sticky') return;
    const frame = scroller.getBoundingClientRect();
    const bar = footer.getBoundingClientRect();
    const bounds = control.getBoundingClientRect();
    const top = frame.top + 4;
    const bottom = (footer.contains(control) ? frame.bottom : Math.min(frame.bottom, bar.top)) - 4;
    if (bounds.top < top || bounds.height > bottom - top) scroller.scrollTop += bounds.top - top;
    else if (bounds.bottom > bottom) scroller.scrollTop += bounds.bottom - bottom;
  };
  const onEditorKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Tab') editor?.ownerDocument.defaultView?.requestAnimationFrame(revealFocusedControl);
  };
  const mount = (form: HTMLElement | null) => {
    if (form === editor) return;
    editor?.removeEventListener('keydown', onEditorKeyDown);
    focusVisibilityObserver?.disconnect();
    focusVisibilityObserver = null;
    editor = form;
    if (!form) return;
    form.addEventListener('keydown', onEditorKeyDown);
    const scroller = form.closest('[data-recued-webclient-content]');
    if (scroller && typeof ResizeObserver === 'function') {
      let width = scroller.clientWidth, height = scroller.clientHeight;
      focusVisibilityObserver = new ResizeObserver(() => {
        if (editor !== form) return;
        if (!form.isConnected) {
          mount(null);
        } else if (width !== scroller.clientWidth || height !== scroller.clientHeight) {
          width = scroller.clientWidth;
          height = scroller.clientHeight;
          revealFocusedControl();
        }
      });
      focusVisibilityObserver.observe(form);
      focusVisibilityObserver.observe(scroller);
    }
  };
  return {
    mount,
    revealAfterFocus(target: HTMLElement) {
      if (editor?.contains(target)) queueMicrotask(revealFocusedControl);
    },
  };
};
