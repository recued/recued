import type { PageInteractionWorld } from './page-inspect.js';

type Print = Record<string, string>;
type Refusal = ({ stale: true } | { changed: { now: string; was: string } }) & {
  matches?: { count: number; buttons: boolean };
};
export type PageActionRefs = {
  byRef: Map<string, Element>;
  byElement: WeakMap<Element, string>;
  labelChoices?: Map<string, { control: HTMLInputElement; type: string }>;
  seen?: WeakMap<Element, Print>;
  print?: (element: Element) => Print;
  labelledByName?: (element: Element) => string;
  sameControl?: (live: Print, seen: Print, exact: boolean) => boolean;
};

/** D-335 slice M (2026-11-04) — a ref whose element the page rebuilt, found again.
 *
 *  Many pages render a control anew when something changes: Wikipedia replaces its whole search
 *  form once the box has focus, and an app's Save button is drawn again once the form is valid. A
 *  ref read before then names an element that has left the page, and a click by it failed "The
 *  page changed since it was inspected: inspect it again" (measured 2026-11-04: in the search task
 *  a sequence's click on Search after its typing stopped there, and the model inspected and asked
 *  again). The control a person sees is the same one.
 *
 *  So before a step by ref, {@link rebindPageRef} looks at the element the ref names. Still on the
 *  page: nothing changes. Gone: the page's one shown element that is the same control takes the
 *  ref, as a person would find the Search button again. The same control: the same tag, type,
 *  name, role, label (`aria-label`, placeholder, title), text (a field's is its value, so none),
 *  a button input's value and a link's address; an id, when both have one; and, when the gone
 *  element's own surroundings left the page with it (as a rebuilt form does), the same form (its
 *  id, address and method) and the same row (a list item or table row, by its text), so a Delete
 *  in another row is never taken for one whose row was removed. None, or more than one, and the
 *  ref stays gone, refusing as before.
 *
 *  Only the ordinary executor does this: a run reviewed before it starts (D-261) acts on the
 *  elements its reviewer saw, or not at all. Since slice R it looks in web components and frames
 *  from the same site too, when the page itself has none.
 *
 *  D-347 follow-up 17 (2026-11-08) — and before a step that acts (`act`), a ref whose element is still on
 *  the page is held to what the page's last read showed of it (`page-inspect.ts` keeps that beside the
 *  ref): a page can draw other content into the same elements, on its own (a timer, a push) or after a
 *  step, and a list drawn anew so would have the step act on another row. The same, it acts. Else the
 *  one shown element that now shows exactly that takes the ref (the content moved); none, or more than
 *  one, and the step is refused saying what the element shows now and showed then. Its own words and
 *  attributes and its row's words and links count; a number with a point, a comma or a colon (a price,
 *  an amount, a time) may have moved on, but a whole number names the row as its words do.
 *
 *  ⛔ INJECTED, SO SELF-CONTAINED. */
export const rebindPageRef = (ref: string, act?: boolean | null)
  : { kept: true } | { rebound: true } | { missing: true } | Refusal => {
  const world = globalThis as typeof globalThis & PageInteractionWorld & { recuedPageRefs?: PageActionRefs };
  const button = world.recuedScrollButtons?.byRef.get(ref);
  if (button) {
    return world.recuedScrollButtons?.resolve?.(button) ? { kept: true } : { stale: true };
  }
  const marker = world.recuedScrollMarkers?.byRef.get(ref);
  if (marker) {
    const markers = world.recuedScrollMarkers;
    const current = markers?.resolve ? markers.resolve(marker) : markers?.read(marker.owner, marker.x, marker.y);
    return current?.scroller === marker.scroller && current.label === marker.label ? { kept: true } : { stale: true };
  }
  const refs = world.recuedPageRefs;
  const old = refs?.byRef.get(ref);
  if (refs === undefined || old === undefined) return { missing: true };
  const shown = (element: Element) => element.getAttribute('aria-hidden') !== 'true'
    && element.checkVisibility({ checkVisibilityCSS: true });
  /** The shown elements of `tag` that pass `test`: in the page itself, else (D-335 slice R) the ones a web
   *  component draws or a frame from this site holds, as the outline reads them. */
  const findShown = (tag: string, test: (element: Element) => boolean): Element[] => {
    const matching = (root: Document | ShadowRoot) => [...root.querySelectorAll(tag)].filter((element) => shown(element) && test(element));
    const found = matching(document);
    if (found.length > 0) return found;
    // Components' shadow roots, open or closed, and frames' documents.
    const shadowOf = (element: Element): ShadowRoot | null => {
      try {
        const dom = (globalThis as typeof globalThis & {
          chrome?: { dom?: { openOrClosedShadowRoot?: (host: Element) => ShadowRoot | null | undefined } } }).chrome?.dom;
        return dom?.openOrClosedShadowRoot?.(element) ?? element.shadowRoot;
      } catch {
        return element.shadowRoot;
      }
    };
    const roots: Array<Document | ShadowRoot> = [document];
    for (let at = 0; at < roots.length && at < 1_000; at += 1) {
      for (const element of roots[at]!.querySelectorAll('*')) {
        const shadow = shadowOf(element);
        if (shadow !== null) roots.push(shadow);
        if (element.localName === 'iframe' || element.localName === 'frame') {
          try {
            const inner = (element as HTMLIFrameElement).contentDocument;
            if (inner !== null && !inner.documentElement.hasAttribute('data-recued-owner-surface')) roots.push(inner);
          } catch {
            // Another site's frame: not this document's to read.
          }
        }
      }
    }
    return roots.slice(1).flatMap(matching);
  };
  const observed = refs.seen?.get(old);
  const take = (element: Element) => {
    // A redraw can reuse both buttons. Retire the destination's previous ref and
    // let the old button get a fresh one on the next read. Its new row is unknown.
    const displaced = refs.byElement.get(element);
    if (displaced !== undefined && displaced !== ref) {
      refs.byRef.delete(displaced);
      refs.labelChoices?.delete(displaced);
    }
    refs.byElement.delete(old);
    refs.byRef.set(ref, element);
    refs.byElement.set(element, ref);
    // A second action can arrive before the next read. Check it against the
    // original observation, even when the destination used to show another row.
    refs.seen?.delete(old);
    if (observed !== undefined) refs.seen?.set(element, observed);
    else refs.seen?.delete(element);
  };
  // A site's platform shortcut decoration can arrive after the read: Wikipedia
  // changes "Search Wikipedia [f]" to "Search Wikipedia [ctrl-option-f]".
  // Only a trailing hint for the recorded access key is decoration; keep the
  // rest of the title, and compare accesskey itself as part of the identity.
  const shortcutTitle = (title: string, accessKey: string | undefined): string => {
    const key = accessKey?.trim().toLowerCase();
    if (key === undefined || !/^[a-z0-9]$/.test(key) || !title.endsWith(']')) return title;
    const start = title.lastIndexOf(' [');
    if (start <= 0 || title.length - start > 64) return title;
    const parts = title.slice(start + 2, -1).toLowerCase().split(/[+-]/).map(part => part.trim());
    if (parts.length > 5 || parts.at(-1) !== key) return title;
    const modifiers = parts.slice(0, -1).map(part => part === 'control' ? 'ctrl' : part === 'option' ? 'alt'
      : part === 'cmd' || part === 'command' ? 'meta' : part);
    if (modifiers.some(part => !['ctrl', 'alt', 'shift', 'meta'].includes(part))
      || new Set(modifiers).size !== modifiers.length) return title;
    return title.slice(0, start);
  };
  // The click runs in a separate injection. Share the comparison in the document's
  // isolated world so it can check the row after a wait with the same tolerances.
  const seen = act === true ? observed : undefined;
  const printOf = refs.print;
  if (seen && printOf && !refs.sameControl) {
    const KEYS = ['tag', 'type', 'name', 'accesskey', 'role', 'label', 'labelledBy', 'delegatedLabel', 'placeholder', 'title', 'text', 'value', 'href', 'invoker', 'imageSrc', 'imageDraggable', 'form', 'row', 'links'];
    const LOOSE = new Set(['label', 'title', 'text', 'value', 'row']);
    const loose = (text: string) => text.replace(/\d+(?:[.,:]\d+)+/g, '#');
    refs.sameControl = (a, b, exact) => KEYS.every((key) => {
      const left = key === 'title' ? shortcutTitle(a.title ?? '', a.accesskey) : a[key];
      const right = key === 'title' ? shortcutTitle(b.title ?? '', b.accesskey) : b[key];
      return exact || !LOOSE.has(key) ? left === right : loose(left ?? '') === loose(right ?? '');
    });
  }
  if (old.isConnected) {
    const alike = refs.sameControl;
    if (!seen || !printOf || !alike) return { kept: true };
    const now = printOf(old);
    if (alike(now, seen, false)) return { kept: true };
    const moved = findShown(seen.tag ?? old.localName, (element) => alike(printOf(element), seen, true));
    if (moved.length === 1) {
      take(moved[0]!);
      return { rebound: true };
    }
    const ambiguity = moved.length > 1 ? { matches: { count: moved.length, buttons: old.localName === 'button' } } : {};
    if (now.invoker !== seen.invoker) return { stale: true, ...ambiguity };
    const say = (print: Print) => `“${print.shows ?? ''}”${print.in ? ` in “${print.in}”` : ''}`;
    const changed = { now: say(now), was: say(seen) };
    // Keep the changed-ref receipt older hosts recognize. Unlike a page label,
    // these descriptions are unquoted and contain neither address.
    if (old.localName === 'a' && changed.now === changed.was
      && seen.href !== undefined && now.href !== undefined && now.href !== seen.href) {
      return { changed: { now: 'a different link destination', was: 'the original one' }, ...ambiguity };
    }
    return { changed, ...ambiguity };
  }
  const norm = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const ROWS = 'li, tr, [role="row"], [role="listitem"], [role="option"], [role="article"], article';
  const print = (element: Element) => {
    const form = (element as HTMLInputElement).form ?? element.closest('form');
    const row = element.closest(ROWS);
    return {
      tag: element.localName,
      type: norm(element.getAttribute('type')),
      name: element.getAttribute('name') ?? '',
      accesskey: element.getAttribute('accesskey') ?? '',
      role: norm(element.getAttribute('role')),
      label: norm(element.getAttribute('aria-label')),
      placeholder: norm(element.getAttribute('placeholder')),
      title: norm(element.getAttribute('title')),
      // A field's text is what it holds, which typing changes.
      text: element.matches('input, textarea, select') ? '' : norm(element.textContent).slice(0, 200),
      value: element.matches('input[type="submit" i], input[type="button" i], input[type="reset" i]')
        ? norm((element as HTMLInputElement).value) : '',
      href: element.localName === 'a' && element.namespaceURI === 'http://www.w3.org/2000/svg' && element.matches(':any-link')
        ? (element as SVGAElement).href.animVal : element.getAttribute('href') ?? '',
      form: form === null ? null : `${form.id}|${form.getAttribute('action') ?? ''}|${norm(form.getAttribute('method'))}`,
      row: row === null || row === element ? null : norm(row.textContent).slice(0, 300),
    };
  };
  const was = print(old);
  // A redraw can rewrite the link before removing it. Match the address from
  // the last read, even if the page cloned the rewritten link.
  if (was.tag === 'a' && observed?.href !== undefined) was.href = observed.href;
  const readAccessKey = observed?.accesskey;
  if (readAccessKey !== undefined && was.accesskey !== readAccessKey) return { stale: true };
  const same = (element: Element) => {
    if (element.id !== '' && old.id !== '' && element.id !== old.id) return false;
    if (observed?.labelledBy && norm(refs.labelledByName?.(element)) !== observed.labelledBy) return false;
    if (observed?.imageSrc !== undefined || observed?.delegatedLabel !== undefined || observed?.invoker !== undefined) {
      const live = refs.print?.(element);
      if (observed.delegatedLabel !== undefined && live?.delegatedLabel !== observed.delegatedLabel) return false;
      if (observed.invoker !== undefined && live?.invoker !== observed.invoker) return false;
      if (observed.imageSrc !== undefined && (live?.imageSrc !== observed.imageSrc
        || live.imageDraggable !== observed.imageDraggable || live.label !== observed.label)) return false;
    }
    const now = print(element);
    for (const key of ['tag', 'type', 'name', 'accesskey', 'role', 'label', 'placeholder', 'title', 'text', 'value', 'href'] as const) {
      if (key === 'title' ? shortcutTitle(now.title, readAccessKey) !== shortcutTitle(was.title, readAccessKey)
        : now[key] !== was[key]) return false;
    }
    // Surroundings that left with it say where it was; ones that did not are not known.
    if (was.form !== null && now.form !== was.form) return false;
    if (was.row !== null && now.row !== was.row) return false;
    return true;
  };
  const found = findShown(was.tag, same);
  if (found.length > 1) return { stale: true, matches: { count: found.length, buttons: was.tag === 'button' } };
  if (found.length !== 1) return { stale: true };
  take(found[0]!);
  return { rebound: true };
};
