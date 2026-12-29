/** 2026-12-26 — two clicks on one spot are one act: a double click, or the habit of a second one. The first can put something
 *  else under the pointer: the same button asking whether it is meant (`askConfirmWords`), or, once the answer went through,
 *  the next approval. The second would then answer what nobody has read.
 *
 *  Measured with real clicks, once a plain yes took one: on the Approvals page and in the Bridge's window the second of two
 *  clicks 0.3 to 0.8 s apart approved the next approval, and in the list behind the bell a double click confirmed what
 *  cannot be undone.
 *
 *  So another click on the same spot counts only after a moment; anywhere else it counts at once. A key press has no spot:
 *  Enter on the same approval waits as well (a key held down repeats), and on the next one it counts, since the focus
 *  never goes to an answer by itself.
 *
 *  And no click counts just after an approval went away that was not answered here ({@link approvalsShown}). */

/** Longer than a double click, and than a held key takes to repeat. */
const DOUBLE_CLICK_MS = 500;
/** Once an answer went through, for the approval that stands there now: nobody reads one in less. */
const NEXT_APPROVAL_MS = 1_000;
/** As big as a button made for a finger: its second tap lands within that. */
const ONE_SPOT_PX = 44;

let last: { readonly id: string; readonly x: number; readonly y: number; at: number; answered: number } | undefined;
/** The approvals answered here: the owner expects one of these to go. */
const answeredHere = new Set<string>();
/** What each place shows, and when one of them last went away by itself. */
const shown = new Map<string, readonly string[]>();
let wentAway = Number.NEGATIVE_INFINITY;

/** Whether a click on one of an approval's answers counts. */
export const answerClickCounts = (id: string, event: Event | undefined): boolean => {
  const { detail, clientX: x, clientY: y, timeStamp: at } = (event ?? {}) as Partial<MouseEvent>;
  if (x === undefined || y === undefined || at === undefined) return true;
  if (detail !== 0 && at - wentAway < NEXT_APPROVAL_MS) return false;
  if (last !== undefined && (detail === 0 ? last.id === id : Math.hypot(x - last.x, y - last.y) <= ONE_SPOT_PX)
    && (at - last.at < DOUBLE_CLICK_MS || (last.id !== id && at - last.answered < NEXT_APPROVAL_MS))) {
    last.at = at;
    return false;
  }
  last = { id, x, y, at, answered: at };
  return true;
};

/** Give an approval's answer. Once it went through, the next approval may stand in its place; one that failed leaves the
 *  approval unanswered. */
export const sendAnswer = async <T>(id: string, send: () => T | Promise<T>): Promise<T> => {
  answeredHere.add(id);
  try {
    const result = await send();
    if (last !== undefined) last.answered = performance.now();
    return result;
  } catch (cause) {
    answeredHere.delete(id);
    throw cause;
  }
};

/** The approvals a place shows, said each time it draws them, and `undefined` once it closes. One that is gone and was not
 *  answered here (answered on the phone, out of time, let go with others of its kind) lets the ones below it move up: for a
 *  moment, an approval nobody has read may stand under the pointer. */
export const approvalsShown = (place: string, ids: readonly string[] | undefined): void => {
  const gone = ids === undefined ? [] : (shown.get(place) ?? []).filter((id) => !ids.includes(id));
  if (gone.some((id) => !answeredHere.has(id))) wentAway = performance.now();
  // One answered here can go before the server says that the answer went through.
  else if (gone.length > 0 && last !== undefined) last.answered = performance.now();
  if (ids === undefined) shown.delete(place);
  else shown.set(place, ids);
};

/** On an answer that asks for a second click: the label it takes then (`askConfirmLabel`). Its room is kept from the start,
 *  since a button that grows can wrap onto another line, and the second click then lands on nothing or on another answer. */
export const ASKS_AGAIN_ATTR = 'data-recued-asks-again';
export const ASKS_AGAIN_STYLES = `
[${ASKS_AGAIN_ATTR}] { flex-direction: column; }
[${ASKS_AGAIN_ATTR}]::after {
  content: attr(${ASKS_AGAIN_ATTR});
  display: block;
  height: 0;
  overflow: hidden;
  visibility: hidden;
  font-weight: 650;
}
`;
