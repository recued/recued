/** A stored amount as an AI reads it (2026-12-25): "850.00".
 *
 *  The record store keeps an amount with four decimals and hands it out so, "850.0000". A page writes it as money. An AI
 *  got it raw, told the owner that Grace pays "850.0000", and typed it into its next call, where the question before the
 *  run showed it once more.
 *
 *  ⛔ Only what a result itself calls an amount is shortened: a field or a column whose kind is `decimal` or whose format
 *  is `currency` or `number`, and the field of that name in the rows beside it. A figure from a page, a file or an email
 *  ("1.2500", invoice 2026.1200) stays as it stands there, since the owner may want it to the letter.
 *
 *  Nothing is lost for the next call: the store takes both forms, and the short one is how the long one begins, so a check
 *  that looks for the AI's figure in the stored result finds it. */

type Fields = Record<string, unknown>;

const STORED_AMOUNT = /^-?\d+\.\d{4}$/u;
const shortened = (value: unknown): unknown =>
  (typeof value === 'string' && STORED_AMOUNT.test(value) ? value.replace(/0{1,2}$/u, '') : value);

const isObject = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A field of a card, or a column of a table, that holds an amount or another number. */
const holdsAmount = (field: Fields): boolean =>
  field.kind === 'decimal' || field.format === 'currency' || field.format === 'number';

/** The names under which the rows of these sections keep their amounts; `value` stands for a card's own. */
const amountNames = (value: unknown, names: Set<string>): Set<string> => {
  if (Array.isArray(value)) for (const one of value) amountNames(one, names);
  else if (isObject(value)) {
    if (holdsAmount(value)) {
      const name = value.field ?? value.key;
      if (typeof name === 'string') names.add(name.split('.').at(-1)!);
      if (value.value !== undefined) names.add('');
    }
    for (const one of Object.values(value)) amountNames(one, names);
  }
  return names;
};

const withAmounts = (value: unknown, names: ReadonlySet<string>): unknown => {
  if (Array.isArray(value)) return value.map((one) => withAmounts(one, names));
  if (!isObject(value)) return value;
  const own = holdsAmount(value);
  return Object.fromEntries(Object.entries(value).map(([key, one]) =>
    [key, names.has(key) || (own && key === 'value') ? shortened(one) : withAmounts(one, names)]));
};

/** A run's result with its amounts written as "850.00". One without any is returned as it is, by reference. */
export const amountsForAgent = (result: unknown): unknown => {
  const output = isObject(result) ? result.output : undefined;
  if (!isObject(output) || !Array.isArray(output.render)) return result;
  const names = amountNames(output.render, new Set());
  return names.size === 0 ? result
    : { ...(result as Fields), output: { ...output, render: withAmounts(output.render, names) } };
};
