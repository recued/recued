// Runs during the action's temporary registration on the granted source site.
(() => {
  if (globalThis.recuedPopupReceiptObserved) return;
  globalThis.recuedPopupReceiptObserved = true;
  const publish = () => {
    const root = document.documentElement;
    if (!root) return false;
    const navigation = performance.getEntriesByType('navigation')[0];
    if (!root.hasAttribute('data-recued-owner-surface') && navigation?.type === 'navigate' && navigation.name === location.href) {
      void chrome.runtime.sendMessage({
        kind: 'recued-popup-document',
        url: navigation.name,
        referrer: document.referrer,
        startedAt: performance.timeOrigin,
        // Chrome can reuse the clock from a navigation that never committed.
        requestStartedAt: performance.timeOrigin + (navigation.redirectStart || navigation.fetchStart),
        redirected: navigation.redirectCount > 0,
      }).catch(() => {});
    }
    return true;
  };
  if (publish()) return;
  const observer = new MutationObserver(() => {
    if (publish()) observer.disconnect();
  });
  observer.observe(document, { childList: true });
})();
