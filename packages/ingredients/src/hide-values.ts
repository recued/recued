/** Take the values a connection keeps encrypted out of a text Recued did not write:
 *  a service's error, or what a local program printed before it stopped. */

/** Shorter than this, a value is a setting (`1`, `on`), not a key. Hiding it would
 *  blank out unrelated text, such as the digits of a port. */
const SHORTEST_HIDDEN = 4;

/** The password inside a connection string. A program that is given
 *  `postgres://owner:…@host/db` can print the password without the rest. */
const passwordIn = (value: string): string[] => {
  const password = URL.canParse(value) ? new URL(value).password : '';
  if (password === '') return [];
  try { return [password, decodeURIComponent(password)]; } catch { return [password]; }
};

/** Every way a value may be written: as it is, or as a web address would carry it. */
const writtenAs = (value: string): string[] => {
  const forms = [value];
  try { forms.push(encodeURI(value), encodeURIComponent(value)); } catch { /* malformed surrogate */ }
  try {
    forms.push(new URLSearchParams({ value }).toString().slice('value='.length));
  } catch { /* defensive: URLSearchParams accepts strings */ }
  return forms;
};

/** What `values` look like in a text, longest first: hiding a short value that is
 *  part of a longer one first would leave the rest of the longer one readable. */
const formsOf = (values: readonly string[]): string[] =>
  [...new Set(values.flatMap((value) => [value, ...passwordIn(value)]).flatMap(writtenAs))]
    .filter((form) => form.length >= SHORTEST_HIDDEN)
    .sort((a, b) => b.length - a.length);

export const hideValues = (text: string, values: readonly string[]): string =>
  formsOf(values).reduce((shown, form) => shown.split(form).join('***'), text);

/** Keeps the end of a text that arrives in pieces, without the values in it.
 *
 *  Cutting first and hiding afterwards would leave the end of a value that the cut
 *  went through. So a little more than `max` is kept, the values are hidden in all
 *  of it, and the extra is dropped last: it is as long as the longest form, so it
 *  covers whatever part of a value the start of the kept text could hold. */
export const createHiddenTail = (max: number, values: readonly string[]) => {
  const extra = formsOf(values)[0]?.length ?? 0;
  let kept = '';
  let cut = false;
  return {
    add: (piece: string): void => {
      kept += piece;
      if (kept.length <= max + extra) return;
      kept = kept.slice(-(max + extra));
      cut = true;
    },
    text: (): string => {
      const shown = hideValues(kept, values);
      return (cut ? shown.slice(extra) : shown).slice(-max);
    },
  };
};
