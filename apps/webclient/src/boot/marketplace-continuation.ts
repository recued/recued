/** D-435. Pairing already resumes the tab's current route, even when another
 * tab pairs first. Keep just enough to recover that route if the owner pastes
 * the CLI's link over this page. Never copy a URL, query or nested route. */
import { GROWTH_PACK, SLUG_RE } from '@recued/contracts';
import { parseShellRoute, serializeShellRoute } from '../shell/route.js';

export const MARKETPLACE_CHOICE = 'recued.marketplace.choice';
const LIFETIME = 30 * 60_000;
type Selection = { kind: 'pack' | 'recipe'; slug: string };
type Pending = Selection & { expiresAt: number };

const isSlug = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 128 && SLUG_RE.test(value);

const route = ({ kind, slug }: Selection): string =>
  kind === 'pack' ? serializeShellRoute('packs', slug) : serializeShellRoute('recipes', 'install', slug);

const discard = (view: Window) => {
  try { view.sessionStorage.removeItem(MARKETPLACE_CHOICE); }
  catch { /* The current page still has its route. */ }
};

const pending = (raw: string | null, now: number): Pending | null => {
  if (!raw || raw.length > 256) return null;
  try {
    const saved = JSON.parse(raw) as Pending;
    const { kind, slug, expiresAt } = saved;
    if (Object.keys(saved).length === 3 && (kind === 'pack' || kind === 'recipe') && isSlug(slug)
      && Number.isSafeInteger(expiresAt) && expiresAt > 0 && expiresAt <= now + LIFETIME) {
      return { kind, slug, expiresAt };
    }
  } catch { /* A damaged entry is not a destination. */ }
  return null;
};

/** Only accept the two exact listing links. The shell also has pack lookups
 * and Chat returns with private segments. They belong to the shell alone. */
export const choiceForPairing = (
  hash: string, pairEntry: boolean, raw: string | null, now: number,
): Pending | 'expired' | null => {
  const saved = pending(raw, now);
  if (saved && (hash === route(saved) || (!hash && pairEntry))) {
    return saved.expiresAt <= now ? 'expired' : saved;
  }
  if (!hash || hash.length > 160) return null;
  const { surface, segments } = parseShellRoute(hash);
  const slug = segments.at(-1);
  if ((surface !== 'packs' && surface !== 'recipes') || !isSlug(slug)) return null;
  const choice: Selection = { kind: surface === 'packs' ? 'pack' : 'recipe', slug };
  return route(choice) === hash ? { ...choice, expiresAt: now + LIFETIME } : null;
};

const styles = `
.marketplace-choice {
  box-sizing: border-box; width: min(32rem, 100vw - 32px); padding: 12px 16px 4px;
  background: var(--surface); border: 1px solid var(--border); border-radius: 12px;
  font-size: 14px; line-height: 1.5; color: var(--fg-muted); overflow-wrap: anywhere;
}
.marketplace-choice strong { display: block; font-size: 16px; color: var(--fg); }
.marketplace-choice div { display: flex; flex-wrap: wrap; gap: 0 20px; }
.marketplace-choice :is(a,button) {
  display: inline-flex; align-items: center; min-height: 44px; padding: 0;
  border: none; background: none; color: var(--accent); cursor: pointer;
  font: inherit; text-decoration: underline; text-underline-offset: 3px;
}
.marketplace-choice :is(a,button):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (min-width: 1024px) {
  .marketplace-choice { width: min(64rem, 100vw - 48px); }
}
`;

/** Outside the pair form's redraw slot. Route changes take precedence over a
 * previous choice. Only a bare pairing entry may resume one from this tab. */
export const mountMarketplaceContinuation = (
  slot: HTMLElement, pairEntry: boolean, replaceHash: (hash: string) => void,
): { dispose(): void } | null => {
  const doc = slot.ownerDocument;
  const view = doc?.defaultView;
  if (!view || !slot.parentNode) return null;
  let raw: string | null = null;
  try { raw = view.sessionStorage.getItem(MARKETPLACE_CHOICE); }
  catch { /* The selected route still works in this tab. */ }
  const hash = view.location.hash;
  const choice = choiceForPairing(hash, pairEntry || view.location.pathname === '/pair', raw, Date.now());
  if (!choice) {
    if (raw !== null) discard(view);
    return null;
  }
  const card = doc.createElement('section');
  card.className = 'marketplace-choice';
  card.setAttribute('aria-label', 'Marketplace selection');
  const style = doc.createElement('style');
  style.textContent = styles;
  const status = doc.createElement('span');
  status.setAttribute('role', 'status');
  card.append(style, status);
  slot.before(card);

  let timer: number | undefined;
  const dispose = () => {
    view.clearTimeout(timer);
    view.removeEventListener('hashchange', dispose);
    card.remove();
    discard(view);
  };
  const target = choice === 'expired' ? hash : route(choice);
  const clear = (message: string) => {
    view.clearTimeout(timer);
    discard(view);
    if (target && view.location.hash === target) {
      replaceHash(target.startsWith('#packs/') ? '#packs' : '#recipes');
    }
    card.replaceChildren(style, status);
    status.textContent = message;
  };
  const expired = () => clear('The selection expired. Finish pairing and reopen the listing to review it.');
  if (choice === 'expired') {
    expired();
    return { dispose };
  }

  const { kind, slug, expiresAt } = choice;
  if (!hash) replaceHash(target);
  try {
    view.sessionStorage.setItem(MARKETPLACE_CHOICE, JSON.stringify(choice));
  } catch { /* Leave the selected route in this tab even without storage. */ }
  const title = doc.createElement('strong');
  title.textContent = kind === 'pack' && slug === GROWTH_PACK
    ? 'Marketing & Audience Growth pack' : `${kind === 'pack' ? 'Pack' : 'Recipe'} · ${slug}`;
  const actions = doc.createElement('div');
  const setup = doc.createElement('a');
  setup.href = 'https://recued.com/get-started';
  setup.target = '_blank';
  setup.rel = 'noopener noreferrer';
  setup.textContent = 'Set up a server';
  const cancel = doc.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Clear selection';
  actions.append(setup, cancel);
  status.textContent = 'Pair this browser to review your choice. Nothing installs automatically. '
    + 'Need a server? Open setup in a new tab, then enter the code here. '
    + `This tab keeps your choice until ${new Date(expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`;
  card.replaceChildren(style, title, status, actions);
  cancel.onclick = () => {
    clear('Selection cleared. You can still pair this browser.');
    slot.querySelector<HTMLElement>('input:not([disabled])')?.focus();
  };
  view.addEventListener('hashchange', dispose);
  timer = view.setTimeout(expired, expiresAt - Date.now());
  return {
    dispose() {
      // Timers can be suspended while a sibling tab finishes pairing.
      if (Date.now() >= expiresAt) expired();
      dispose();
    },
  };
};
