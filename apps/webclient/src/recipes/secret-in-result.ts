/** D-443 (2026-12-31) — a password or a key in what an action gave back. Recued hides it in what it keeps, so where it is shown once,
 *  a line says so: a new webhook's secret, the key of a new account. */
import { answerWithoutSecrets, HIDDEN_NOTE_REFUSAL, HIDDEN_SECRET_VALUE } from '@recued/contracts';

/** On the run's page, which shows a result once. */
export const SECRET_IN_RESULT_LINE = 'There is a password or key in this result. Copy it now if you need it: Recued will not show this result again.';
/** In a conversation, where the result stays. */
export const SECRET_IN_CHAT_LINE = 'There is a password or key in this result. Copy it now if you need it: Recued hides it after a day.';
/** …and once it is hidden there: what is missing, why, and where to get one. */
export const SECRET_GONE_FROM_CHAT_LINE = 'There was a password or key in this result. Recued hides it after a day. If you still need it, look for it in the service it belongs to, or make a new one there.';

/** Where a list goes on is nobody's secret: `nextPageToken`. */
const GOES_ON = /^(?:next|prev|page|sync|continuation|pagination|cursor)/i;

/** What stands under a name the rule hides. The rule gives back the very value where there is nothing to hide. */
const hides = (was: unknown, is: unknown, name = ''): boolean => {
  if (was === is) return false;
  if (typeof is === 'string') return (is === HIDDEN_SECRET_VALUE || is.includes(HIDDEN_SECRET_VALUE)) && !GOES_ON.test(name);
  return is !== null && typeof is === 'object' && was !== null && typeof was === 'object'
    && Object.entries(is).some(([key, inner]) => hides((was as Record<string, unknown>)[key], inner, Array.isArray(is) ? name : key));
};

const known = new WeakMap<object, boolean>();
/** Read once per result: a page draws the same one again and again. */
export const holdsSecret = (result: unknown): boolean => {
  if (result === null || typeof result !== 'object') return hides(result, answerWithoutSecrets(result));
  const before = known.get(result);
  if (before !== undefined) return before;
  const found = hides(result, answerWithoutSecrets(result));
  known.set(result, found);
  return found;
};

/** Whether Recued's note stands where one was. A refusal that only speaks of the note hides nothing. */
export const hidSecret = (result: unknown, name = ''): boolean => {
  if (typeof result === 'string') return result.includes(HIDDEN_SECRET_VALUE) && !result.includes(HIDDEN_NOTE_REFUSAL) && !GOES_ON.test(name);
  return result !== null && typeof result === 'object'
    && Object.entries(result).some(([key, inner]) => hidSecret(inner, Array.isArray(result) ? name : key));
};
