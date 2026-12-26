import type { FlowCall } from './flow-model.js';

interface Place {
  run?: string;
  step?: string;
  pages: number;
}

// Only a key goes into browser history. A new pairing, a fresh visit to
// the same hash, or another server must never inherit the selection.
const places = new WeakMap<FlowCall, Map<string, { hash: string; scope: string; place: Place }>>();

export const flowNavigation = (win: Window | null, call: FlowCall, scope: string) => {
  const hash = win?.location.hash;
  const key = win?.history.state?.recuedFlowVisit;
  const saved = places.get(call)?.get(key);
  const restore = saved && saved.scope === scope && saved.hash === hash ? saved.place : undefined;
  return {
    restore,
    remember(place: Place) {
      if (!win || !hash || hash !== win.location.hash) return;
      const entries = places.get(call) ?? new Map();
      const id = restore ? key : Math.random().toString(36).slice(2);
      try {
        win.history.replaceState({ ...win.history.state, recuedFlowVisit: id }, '');
      } catch { return; }
      entries.delete(id);
      entries.set(id, { hash, scope, place });
      if (entries.size > 20) entries.delete(entries.keys().next().value!);
      places.set(call, entries);
    },
  };
};
