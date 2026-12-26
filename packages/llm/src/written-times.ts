/** The times in what a workflow's AI step reads, written out.
 *
 *  Recued and most services keep a moment as a number (`1798675200000`), and a model reads such a number wrong. Of 121 shipped
 *  steps whose data has them, 24 answers named a wrong day ("due 23 December", for the 31st), and 7 with the times written
 *  out; a judge who was not told which was which found 76 of those better and 17 worse (DeepSeek, 2026-12-25). */

/** `dueDate`, `due_date_ms`, `Modified_Time` and `last_triggered_ts` as words. */
const wordsOf = (name: string): string[] =>
  name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((word) => word !== '' && !/^(?:ms|millis|utc)$/.test(word));

/** The last word of a name of a moment: `created_at`, `due_by`, `last_triggered_ts`, `lastmodifieddate`. */
const MOMENT = /(?:^| )(?:at|on|ts|since|until|due by|deadline|expiry|epoch)$|(?:date|stamp)s?$/;
/** It may be one: `Modified_Time`, `current_period_end`, `last_contacted`. */
const MAYBE = /(?:^| )(?:due|ready|starts?|ends?|expires|created|updated|modified|edited|started|ended|completed|finished|closed|opened|received|sent|scheduled|published|resolved|triggered|contacted|seen)$|times?$/;
/** It is none, but an amount (`amount_due`), a length (`response_time`) or somebody (`candidate`). */
const NO_MOMENT = /(?:^| )(?:amount|balance|total|sum|price|cost|value|cents|count|number|id|size|bytes|elapsed|run|up|response|spent|lead|cycle|wait|average|avg|mean|max|min|(?:run|up|down|life|over)time)(?: |$)/;

const namesAMoment = (name: string): boolean => {
  const words = wordsOf(name).join(' ');
  return MOMENT.test(words) ? !/(?:candi|man)dates?$/.test(words) : MAYBE.test(words) && !NO_MOMENT.test(words);
};
/** The moment is a day: a due date is kept as the midnight it begins with, in UTC. */
const namesADay = (name: string): boolean => /(?:^| )(?:on|due|due by|deadline)$|dates?$/.test(wordsOf(name).join(' '));

const DAY = 86_400_000;
/** From September 2001, where the count of seconds has ten digits, to 2099. */
const momentOf = (count: number): number | undefined => {
  const ms = count < 1e11 ? count * 1000 : count;
  return Number.isInteger(count) && ms >= 1e12 && ms < 4_102_444_800_000 ? ms : undefined;
};

/**
 * `value` with every moment that is a number, under a name that says it is one, written as people and programs both read it:
 * `2026-12-31T14:05:00+01:00`, by the owner's clock. In a text, where the data stands in it as JSON.
 *
 * ⛔ Only by its name. `1766620800` is also a receipt's id, and an amount in dong.
 * ⛔ Midnight UTC stays that day (`2026-12-31`, or `2026-12-31T00:00:00Z` where the name says a time): it is how a plain date
 * is kept, and by a clock west of Greenwich it would be the day before.
 */
export const writeOutTimes = (value: unknown, timeZone: string, idField?: string): unknown => {
  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' });
  const written = (name: string, count: number): string | undefined => {
    const ms = namesAMoment(name) ? momentOf(count) : undefined;
    if (ms === undefined) return undefined;
    const utc = new Date(ms).toISOString();
    if (ms % DAY === 0) return namesADay(name) ? utc.slice(0, 10) : `${utc.slice(0, 19)}Z`;
    const local = clock.format(ms).replace(' ', 'T');
    const ahead = Math.round((Date.parse(`${local}Z`) - ms) / 60_000);
    const two = (n: number): string => String(n).padStart(2, '0');
    return `${local}${ahead < 0 ? '-' : '+'}${two(Math.trunc(Math.abs(ahead) / 60))}:${two(Math.abs(ahead) % 60)}`;
  };
  const inText = (text: string): string =>
    text.replace(/(\\?")([A-Za-z_][\w.-]*)(\1\s*:\s*)(\\?"|)(\d{10}(?:\d{3})?)\4(?![\d.])/g,
      (all, quote: string, name: string, colon: string, _open: string, digits: string) => {
        const out = name === idField ? undefined : written(name, Number(digits));
        return out === undefined ? all : `${quote}${name}${colon}${quote}${out}${quote}`;
      })
      // "Due: 1798761600000", as an author writes a field into a sentence.
      .replace(/(^|\n)([A-Za-z][A-Za-z ]*)(:\s*)(\d{13})(?![\d.])/g,
        (all, begin: string, name: string, colon: string, digits: string) => {
          const out = written(name, Number(digits));
          return out === undefined ? all : `${begin}${name}${colon}${out}`;
        });
  const walk = (one: unknown, name: string): unknown => {
    if (typeof one === 'number') return written(name, one) ?? one;
    if (typeof one === 'string') return (/^\d{10}(?:\d{3})?$/.test(one) ? written(name, Number(one)) : undefined) ?? inText(one);
    if (Array.isArray(one)) return one.map((item) => walk(item, name));
    if (one === null || typeof one !== 'object') return one;
    const proto = Object.getPrototypeOf(one) as unknown;
    if (proto !== Object.prototype && proto !== null) return one;
    return Object.fromEntries(Object.entries(one).map(([key, item]) => [key, key === idField ? item : walk(item, key)]));
  };
  return walk(value, '');
};
