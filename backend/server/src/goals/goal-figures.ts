/** D-419 §5.8 — the amounts in an email a goal writes that its AI read nowhere: it worked them out, or made them up.
 *
 *  LIVE, 2027-01-01: a customer asked what a whole society pays, which nobody had settled. Each of the 8 answers that a weaker model wrote named a
 *  price all the same, and so did one written after its tool told it not to ("$50 per plot for a year, which comes to $2,300"). The owner
 *  reads every email before it goes, and nothing told them that the price was nobody's. So Recued looks for each amount itself, whatever the model.
 *
 *  ⛔ It only ever says "not found", never "right". An amount in words, or without a currency, is not looked at, and one that stood in a text about
 *  something else counts as found. */
import { aiAutomationAmountsWords, type AiAutomationAskRow } from '@recued/contracts';

import { amountsWrittenIn, writesAmount, type WrittenAmount } from '../ai-automation/draft-reading.js';
import { addsUp, namesAmount, OWN_WORDS, sentencesOf } from './goal-reach.js';

/** A whole number below this stands in any text, as a day or a count: there it has to be written as money. */
const PLAIN_MIN = 100;
const exact = (value: number): number => Math.round(value * 1e6) / 1e6;
/** "2300", "4.80", "4,80", "1.250": three digits after the last mark are thousands. */
const valueOf = ({ figure, unit }: WrittenAmount): number => {
  const parts = figure.split(/[.,]/u); const last = parts.at(-1)!;
  if (parts.length === 1) return Number(figure);
  return unit === 'sum' && last.length === 3 ? Number(parts.join('')) : Number(`${parts.slice(0, -1).join('')}.${last}`);
};
/** A figure that is all its field has: "Acme,45,open" in a list saved as a file. */
const aloneInAField = (text: string, value: number): boolean =>
  text.split(/[,;|\t\n"]/u).some((field) => /^\s*\d+\s*$/u.test(field) && Number(field) === value);

/** What an app calls a field with money in it, and it may keep that in cents: `amount_due: 40000` is 400 dollars too. */
const MONEY_FIELD = /amount|total|price|cost|fee|sum|balance|due|paid|cents|minor/iu;
/** All that was read, its texts apart from its numbers. */
const gather = (read: unknown, texts: string[], numbers: Set<number>, name = ''): void => {
  if (typeof read === 'number' || (typeof read === 'string' && /^\d+(?:\.\d+)?$/u.test(read))) {
    const value = Number(read); numbers.add(exact(value));
    if (Number.isInteger(value) && MONEY_FIELD.test(name)) numbers.add(exact(value / 100));
  } else if (typeof read === 'string') texts.push(read);
  else if (Array.isArray(read)) for (const one of read) gather(one, texts, numbers, name);
  else if (read !== null && typeof read === 'object') for (const [key, one] of Object.entries(read)) if (!OWN_WORDS.has(key)) gather(one, texts, numbers, key);
};

/** As the email writes it: the rule reads it without its thousands commas. */
const asWritten = (email: string, written: string, figure: string): string => {
  const whole = figure.split(/[.,]/u)[0]!; const grouped = whole.replace(/\B(?=(?:\d{3})+$)/gu, ',');
  return grouped !== whole && email.includes(grouped) ? written.replace(whole, grouped) : written;
};

/** The amounts an email names that stand in nothing of `read`, each once, in its order. A total beside the parts that add up to it is no news:
 *  the parts are looked for themselves. */
export const amountsReadNowhere = (email: string, read: readonly unknown[]): string[] => {
  const amounts = amountsWrittenIn(email);
  if (amounts.length === 0) return [];
  const texts: string[] = []; const numbers = new Set<number>();
  for (const one of read) gather(one, texts, numbers);
  const found = (amount: WrittenAmount): boolean => {
    const value = valueOf(amount); const sum = amount.unit === 'sum';
    if (numbers.has(value)) return true;
    const plain = value >= PLAIN_MIN || !Number.isInteger(value) ? namesAmount : aloneInAField;
    return texts.some((text) => writesAmount(text, amount.written) || (sum && plain(text, value)))
      || (sum && sentencesOf(email).some((one) => namesAmount(one, value) && addsUp(one, value)));
  };
  return [...new Set(amounts.filter((amount) => !found(amount)).map(({ written, figure }) => asWritten(email, written, figure)))];
};

const SHOWN = 5;
/** What the question says of them, above the email its owner is asked about. */
export const amountsToCheck = (amounts: readonly string[]): AiAutomationAskRow | undefined => {
  if (amounts.length === 0) return undefined;
  const more = amounts.length - SHOWN; const one = amounts.length === 1;
  return { label: one ? 'Amount to check' : 'Amounts to check',
    value: `${aiAutomationAmountsWords([...amounts.slice(0, SHOWN), ...(more > 0 ? [`${String(more)} more`] : [])])}. Recued did not find ${one ? 'it' : 'them'} in the emails, files or records that your AI read before it wrote this.` };
};
