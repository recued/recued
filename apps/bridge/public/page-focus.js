// Registered while Bridge opens or reloads one approved URL. Keep the focus
// position in the isolated document world so a later Tab can resume after
// the page hides its active control before Bridge's first key action.
(() => {
  if (globalThis.recuedTabCursorObserved) return;
  globalThis.recuedTabCursorObserved = true;
  document.addEventListener('focus', event => {
    if (!event.isTrusted || document.documentElement?.hasAttribute('data-recued-owner-surface')) return;
    const node = event.composedPath()[0];
    if (node instanceof Element && node !== document.body && node !== document.documentElement) {
      globalThis.recuedTabCursor = { node: new WeakRef(node), url: document.URL };
    } else {
      delete globalThis.recuedTabCursor;
    }
  }, true);
  document.addEventListener('pointerdown', event => {
    if (event.isTrusted) delete globalThis.recuedTabCursor;
  }, true);
})();
