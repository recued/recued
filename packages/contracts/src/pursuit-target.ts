/** 2026-12-11 (D-342 §56; the owner: "so now we have two patterns: total, best?", then "go with your recommendation but
 *  reaching the goal does not mean that the pursuit is stopped") — a pursuit's target read as a number and what it
 *  measures, one reading for the server's pace and the page's words.
 *
 *  - **A total or a best** (`attributes.target_kind`): a total adds up over time (hours practised, books read); a best is
 *    the best single effort so far (the longest run, the fastest 100 m). None is a total, as every target before it was.
 *  - **Forms:** a number and what it counts ("21.1 km", "20 units"), and a time as a clock of three parts ("1:59:30") or in
 *    parts ("2h 30m"), read in its smallest part (7170 s, 150 min). A clock of two parts ("1:59") is not read: it could be
 *    hours and minutes or minutes and seconds. Nor is anything else: "100 m in 9.65 s" is not 100 of "m in 9.65 s".
 *  - **Units by what they measure:** a time (s, min, h), a distance (m, km, mi) or a weight (kg, lb) converts within its
 *    measure; any other unit is matched as written, singular or plural ("unit" and "units"). Converting only reads one
 *    number against another: nothing is added up (D-342 rulings 3 and 12). */

export const PURSUIT_TARGET_KINDS = ['total', 'best'] as const;
export type PursuitTargetKind = (typeof PURSUIT_TARGET_KINDS)[number];
/** A pursuit's target, a total unless it says it is a best. */
export const pursuitTargetKind = (attributes: Readonly<Record<string, unknown>> | undefined): PursuitTargetKind =>
  attributes?.target_kind === 'best' ? 'best' : 'total';

type Measure = 'time' | 'distance' | 'weight';
const UNITS: ReadonlyArray<readonly [Measure, number, readonly string[]]> = [
  ['time', 1, ['s', 'sec', 'secs', 'second', 'seconds']],
  ['time', 60, ['min', 'mins', 'minute', 'minutes']],
  ['time', 3600, ['h', 'hr', 'hrs', 'hour', 'hours']],
  ['distance', 1, ['m', 'metre', 'metres', 'meter', 'meters']],
  ['distance', 1000, ['km', 'kms', 'kilometre', 'kilometres', 'kilometer', 'kilometers']],
  ['distance', 1609.344, ['mi', 'mile', 'miles']],
  ['weight', 1, ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms']],
  ['weight', 0.45359237, ['lb', 'lbs', 'pound', 'pounds']],
];
const SIZES: ReadonlyMap<string, readonly [Measure, number]> = new Map(UNITS.flatMap(([measure, size, names]) =>
  names.map((name): [string, readonly [Measure, number]] => [name, [measure, size]])));
const plain = (unit: string): string => unit.trim().toLowerCase().replace(/\s+/gu, ' ');
const sizeOf = (unit: string): readonly [Measure, number] | undefined => SIZES.get(plain(unit));
const sameWords = (a: string, b: string): boolean => {
  const x = plain(a); const y = plain(b);
  return x !== '' && (x === y || `${x}s` === y || `${y}s` === x || `${x}es` === y || `${y}es` === x);
};
/** Converting 20 h to minutes gives 1200, not 1199.9999999999998. */
const exact = (value: number): number => Math.round(value * 1e6) / 1e6;

/** `value` in `from` as a number in `to`: converted within a time, a distance or a weight, as it is in the same unit
 *  (singular or plural); none when the two measure different things. */
export const pursuitAmountIn = (value: number, from: string, to: string): number | undefined => {
  if (!Number.isFinite(value)) return undefined;
  const a = sizeOf(from); const b = sizeOf(to);
  if (a || b) return a && b && a[0] === b[0] ? exact((value * a[1]) / b[1]) : undefined;
  return sameWords(from, to) ? value : undefined;
};

const ONE = /^(\d+(?:\.\d+)?)\s*([^\d\s.,:][^\d]*)$/u;
const CLOCK = /^(\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)$/u;
const PART = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![\p{L}])\s*/iuy;
const PART_SIZES: ReadonlyArray<readonly [RegExp, number, string]> = [[/^h/u, 3600, 'h'], [/^m/u, 60, 'min'], [/^s/u, 1, 's']];

/** A pursuit's target in words as a number and its unit: "9.65 s", "21.1 km", "20 units"; "1:59:30" as 7170 s and "2h
 *  30m" as 150 min. None for words it cannot read so. */
export const readPursuitAmount = (words: string): { value: number; unit: string } | undefined => {
  const text = words.trim();
  const clock = CLOCK.exec(text);
  if (clock) return { value: exact(Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3])), unit: 's' };
  // A time in two or three parts, largest first, each once: "2h 30m", "1 h 5 min 3 s". Its "m" is minutes.
  const parts: Array<readonly [number, number, string]> = [];
  PART.lastIndex = 0;
  for (let match = PART.exec(text); match; match = PART.exec(text)) {
    const [, size, unit] = PART_SIZES.find(([pattern]) => pattern.test(match![2]!.toLowerCase()))!;
    parts.push([Number(match[1]), size, unit]);
    if (PART.lastIndex === text.length) break;
  }
  if (parts.length >= 2 && PART.lastIndex === text.length && parts.every(([, size], at) => at === 0 || size < parts[at - 1]![1])) {
    const smallest = parts.at(-1)!;
    return { value: exact(parts.reduce((sum, [value, size]) => sum + value * size, 0) / smallest[1]), unit: smallest[2] };
  }
  const one = ONE.exec(text);
  return one && Number.isFinite(Number(one[1])) ? { value: Number(one[1]), unit: one[2]!.trim() } : undefined;
};

