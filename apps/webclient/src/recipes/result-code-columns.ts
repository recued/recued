/** A list in the app without its codes (D-282 B7, the owner's decision of
 *  2026-12-24).
 *
 *  Half of the shipped recipes' tables carry a record's id, and in four of five
 *  of those it is the FIRST column: a person's list of rents began with
 *  `rental_contract/rec_c39994e0-…`. An AI needs the id for its next step and
 *  reads it from the result itself, which nothing here touches. A person reads
 *  past it, on a phone past the whole screen.
 *
 *  So the app leaves out a column that holds nothing but codes, and names it in
 *  one line under the list with a tick that brings it back.
 *
 *  ⛔ LEFT OUT, NEVER LOST. Some forms take an id a person copies from such a
 *  list ("the visit id from the board"), so the tick has to be there wherever a
 *  column is not.
 *
 *  Which columns those are: `packages/renderer/src/code-columns.ts`. */

export { isResultCodeColumn, resultCodeColumns, type ResultCodeColumnProbe } from '@recued/renderer';

/** On the tick under a list; its value is the list's key. */
export const RESULT_CODES_TOGGLE_ATTR = 'data-recued-result-codes';

/** The lists the owner asked to see with their codes, while the app is open.
 *  Kept here because both pages that draw a result repaint it whole, which
 *  would put the codes away while somebody copies one. */
const shown = new Set<string>();

export const resultCodesShown = (key: string): boolean => shown.has(key);

/** On a phone the column comes back past the right edge of a list that scrolls,
 *  where a tick would seem to do nothing. */
const slideToCodes = (box: Partial<HTMLInputElement>): void => {
  const list = box.closest?.('.recipes-result-codes');
  const rail = list?.querySelector<HTMLElement>('.recipes-result-table-wrap');
  const column = list?.querySelector<HTMLElement>('th.is-code');
  if (!rail || !column) return;
  // Column offsets start at the table. The scrollport also includes
  // the room for its two edge marks, which cannot hold a readable code.
  const style = rail.ownerDocument?.defaultView?.getComputedStyle(rail);
  const width = rail.clientWidth - (style ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) : 0);
  const end = column.offsetLeft + column.offsetWidth;
  if (column.offsetLeft < rail.scrollLeft) rail.scrollLeft = column.offsetLeft;
  else if (end > rail.scrollLeft + width) rail.scrollLeft = end - width;
};

/** For a page's `change` listener: remembers a tick under a list. The stylesheet
 *  does the showing, so nothing is painted again and the tick keeps the focus. */
export const rememberResultCodesTick = (event: Event): void => {
  const box = event.target as (EventTarget & Partial<HTMLInputElement>) | null;
  const key = box?.getAttribute?.(RESULT_CODES_TOGGLE_ATTR) ?? null;
  if (key === null) return;
  if (box?.checked !== true) {
    shown.delete(key);
    return;
  }
  shown.add(key);
  slideToCodes(box);
};

/** The list whose tick holds the focus, for a page about to paint itself again. */
export const captureResultCodesTickFocus = (
  activeElement: Element | null | undefined,
): string | null => activeElement?.getAttribute?.(RESULT_CODES_TOGGLE_ATTR) ?? null;

export const restoreResultCodesTickFocus = (root: ParentNode, key: string | null): boolean => {
  if (key === null) return false;
  const box = Array.from(root.querySelectorAll<HTMLInputElement>(`[${RESULT_CODES_TOGGLE_ATTR}]`))
    .find((one) => one.getAttribute(RESULT_CODES_TOGGLE_ATTR) === key);
  if (box === undefined) return false;
  box.focus({ preventScroll: true });
  if (box.checked) slideToCodes(box);
  return true;
};
