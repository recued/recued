/** A secret on screen stays hidden until the owner asks to see it.
 *
 *  Whatever the webclient paints can leave the owner's machine without Recued having a say: a
 *  screen-reading AI (OpenAI's Skydive, 2026-12-14, streams a live video of the whole screen to its
 *  vendor), a screen share, a recording. So a key, a token or a recovery key paints as a mask until
 *  the owner presses Show, and Copy copies the real value without painting it.
 *
 *  ⛔ HIDDEN MEANS THE VALUE IS NOT IN THE PAGE. A CSS cover (`-webkit-text-security`) still leaves the
 *  text in the DOM and the accessibility tree, which a page-reading agent reads. Hidden here means the
 *  text node holds the mask. A test reads the value after pressing Show, or from the clipboard after
 *  Copy.
 *
 *  A FIELD THE OWNER TYPES A SECRET INTO is the exception: what was typed has to stay the field's
 *  value, so there the cover is CSS ({@link secretFieldCss}, and the recovery-word grid's inline
 *  cover in `@recued/ui-shared/primitives`). It keeps the secret off the screen, not out of the page.
 *  The pairing code stays painted (owner, 2026-12-20: the owner checks it is right; it expires), and
 *  so does the mail chat door's enrolment code, for the same reason (owner, 2026-12-20).
 *
 *  A SHARE LINK FOR ONE RECIPIENT is a secret too: whoever holds it opens what it points to. It
 *  paints its server's address and the mask until Show ({@link paintSecretLink}; owner, 2026-12-20).
 *  Links made to be posted (booking, intake and sign-up pages) stay painted, and so does a link shown
 *  because copying failed: showing it is that fallback's whole job.
 *
 *  The masks have a fixed length, so they do not tell how long a secret is. */

/** What a hidden secret paints in place of its value. */
export const SECRET_MASK = '••••••••••••••••';
/** What each hidden word of a recovery key paints: about a word wide, the same for every word. */
export const SECRET_WORD_MASK = '•••••';
/** On the element that holds a secret: `hidden`, or `shown` after the owner pressed Show. */
export const SECRET_STATE_ATTR = 'data-recued-secret';

/** The text a secret paints. */
export const secretText = (value: string, shown: boolean, mask: string = SECRET_MASK): string =>
  shown ? value : mask;

/** The {@link SECRET_STATE_ATTR} value. */
export const secretState = (shown: boolean): 'shown' | 'hidden' => (shown ? 'shown' : 'hidden');

/** The Show / Hide button's words for `what` ("key", "the words"). The words name the action, so the
 *  button carries no `aria-pressed`: a toggle whose label changes must not also announce a state. */
export const secretToggleLabel = (shown: boolean, what: string): string => (shown ? 'Hide ' : 'Show ') + what;

/** CSS covering a box the owner types or pastes a whole secret into (a recovery key, a private key):
 *  a `textarea` carrying {@link SECRET_STATE_ATTR}="hidden" paints discs, focused or not, since a
 *  focused box would paint the whole secret. An empty box keeps its placeholder. Supported by
 *  Chromium, WebKit and Firefox 114+. */
export const secretFieldCss = (scope: string): string =>
  `${scope} textarea[${SECRET_STATE_ATTR}="hidden"]:not(:placeholder-shown) { -webkit-text-security: disc; }`;

/** What a share link paints: all of it when shown; otherwise the address of the server it opens and
 *  the mask, since anything after the address can carry the token. */
export const secretLinkText = (url: string, shown: boolean): string => {
  if (shown || url === '') return url;
  try {
    return `${new URL(url).origin}/${SECRET_MASK}`;
  } catch {
    return SECRET_MASK;
  }
};

/** The real link behind each field {@link paintSecretLink} painted. Kept here, not in the page. */
const realLinks = new WeakMap<object, string>();
const copyWatched = new WeakSet<object>();

const isTextField = (field: HTMLElement): field is HTMLInputElement =>
  field.tagName === 'INPUT' || field.tagName === 'TEXTAREA';

/** Selecting a hidden link and pressing ⌘C copies the link, not the mask: a pasted mask would send
 *  the recipient a dead link. A shown link copies as the browser would. */
const copyRealLink = (event: Event): void => {
  const field = event.currentTarget as HTMLElement | null;
  const url = field === null ? undefined : realLinks.get(field);
  const data = (event as ClipboardEvent).clipboardData;
  if (!field || url === undefined || url === '' || !data || field.getAttribute(SECRET_STATE_ATTR) !== 'hidden') return;
  event.preventDefault();
  data.setData('text/plain', url);
};

/** Paints `url` into `field` (a read-only input, or an element that shows it as text): hidden unless
 *  `shown`. The real link stays in memory for {@link secretLink}. `''` empties the field. */
export const paintSecretLink = (field: HTMLElement, url: string, shown = false): void => {
  const text = secretLinkText(url, shown);
  if (isTextField(field)) field.value = text;
  else field.textContent = text;
  field.setAttribute(SECRET_STATE_ATTR, secretState(shown));
  realLinks.set(field, url);
  if (!copyWatched.has(field)) {
    copyWatched.add(field);
    field.addEventListener('copy', copyRealLink);
  }
};

/** The real link behind a field painted by {@link paintSecretLink}, `''` if none: what Copy copies. */
export const secretLink = (field: HTMLElement): string => realLinks.get(field) ?? '';

/** Whether the owner pressed Show on a field painted by {@link paintSecretLink}. */
export const secretLinkShown = (field: HTMLElement): boolean => field.getAttribute(SECRET_STATE_ATTR) === 'shown';

/** Flips a field painted by {@link paintSecretLink} between hidden and shown, and relabels its button.
 *  Nothing is redrawn, so the button keeps focus. */
export const toggleSecretLink = (field: HTMLElement, toggle: HTMLElement, what = 'the link'): void => {
  const shown = !secretLinkShown(field);
  paintSecretLink(field, secretLink(field), shown);
  toggle.textContent = secretToggleLabel(shown, what);
};
