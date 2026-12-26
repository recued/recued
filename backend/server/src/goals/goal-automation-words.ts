/** D-419 slice 4 (D-419 §5.12) — an automation as its goal is told of it and as an approval shows it: its
 *  settings, with what a goal may set each to, and when it runs, in words. Pure.
 *
 *  ⛔ What stays with the owner is said by leaving out how to set it: a password or any other secret, and a choice of file,
 *  record or connection. A kind of setting that is not known here is theirs as well. */

import {
  describeCron, isAssetDate, listFromTypedText, isListOfNumbers, listSettingChoices, readMonthlyWorkingDay, recipeBrowserSettings, recipeMailboxSettings,
  recipeProjectSettings, startsOnItsOwn, zonedWallClockToEpochMs,
  type MailboxSetting, type RecipeDefinition,
} from '@recued/contracts';
import { isSecretShapedKey } from '@recued/ingredient-authoring';
import { startPhrase } from '@recued/ui-shared/dish-lead';

/** The longest text a goal may put in a setting, and the most it may put in a list. */
export const GOAL_SETTING_TEXT_MAX = 2_000;
const LIST_MAX = 50;

/** One setting of an automation, as it runs now. */
export interface GoalSettingNow {
  readonly key: string;
  readonly label: string;
  readonly value: unknown;
  /** The value as its owner reads it. Nothing when it is empty. */
  readonly shown?: string;
  /** The same for the goal's AI and its trail, where it holds a title that somebody else gave: `shown` is for the owner alone. */
  readonly told?: string;
  /** What a goal may set it to, said to a model. Nothing where only its owner may. */
  readonly takes?: string;
  /** What it names, where its owner has connected none: "a mailbox". */
  readonly lacks?: string;
}

/** What a mailbox or a calendar setting can be: what it saves, and what its owner calls it. */
export interface GoalSettingChoice { readonly value: string; readonly label: string }
export interface GoalSettingsFrom {
  readonly choicesOf: (setting: MailboxSetting) => readonly GoalSettingChoice[];
  /** The owner's project an id names, by its own id, with its title, and where one of a connected service is from. Absent: any
   *  id is taken. */
  readonly projectOf?: (id: string) => { readonly id: string; readonly title: string; readonly from?: string } | undefined;
  readonly timeZone: string;
}

/** How one kind of setting is said and read. `read` gives nothing for what does not fit. */
interface Kind { readonly takes: string; readonly read: (raw: unknown) => unknown; readonly show?: (value: unknown) => string | undefined; readonly tell?: (value: unknown) => string | undefined }

const words = (value: unknown): string => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');
const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);
const oneLine = (text: string): string => text.replace(/\s+/gu, ' ').trim();
const own = (held: Readonly<Record<string, unknown>>, key: string): boolean => Object.prototype.hasOwnProperty.call(held, key);
/** A setting its recipe gave no label, as its owner's form names it (`variable-widgets.ts`). */
const keyWords = (key: string): string => key.replace(/_/gu, ' ').replace(/^./u, (first) => first.toUpperCase());

const text: Kind = {
  takes: 'text',
  // A value in braces is filled in when the automation runs, so its owner could not read here what it would be.
  read: (raw) => { const value = words(raw); return value === '' || value.length > GOAL_SETTING_TEXT_MAX || value.includes('{{') ? undefined : value; },
};
const number: Kind = {
  takes: 'a number',
  read: (raw) => { const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw; return typeof value === 'number' && Number.isFinite(value) ? value : undefined; },
};
const YES = ['true', 'yes']; const NO = ['false', 'no'];
const boolean: Kind = {
  takes: 'true or false',
  read: (raw) => (typeof raw === 'boolean' ? raw : YES.includes(words(raw).toLowerCase()) ? true : NO.includes(words(raw).toLowerCase()) ? false : undefined),
  show: (value) => (value === true ? 'Yes' : 'No'),
};
const url: Kind = { takes: 'a web address', read: (raw) => { const value = text.read(raw); return typeof value === 'string' && /^https?:\/\/\S+$/iu.test(value) ? value : undefined; } };
const date: Kind = { takes: 'a day, YYYY-MM-DD', read: (raw) => (isAssetDate(raw) ? raw : undefined) };
/** "23 December 2026 at 9:00 AM", as a schedule's times are said. */
const momentWords = (at: number, timeZone: string): string => `${new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'long' }).format(at)} at ${
  new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(at).replace(/\s+/gu, ' ')}`;
const instant = (timeZone: string): Kind => ({
  takes: 'a time, YYYY-MM-DDTHH:MM',
  read: (raw) => {
    const value = words(raw);
    const at = /(?:Z|[+-]\d{2}:?\d{2})$/u.test(value) ? Date.parse(value) : zonedWallClockToEpochMs(value, timeZone);
    return at === null || !Number.isFinite(at) ? undefined : new Date(at).toISOString();
  },
  show: (value) => {
    const at = Date.parse(words(value));
    return Number.isFinite(at) ? momentWords(at, timeZone) : words(value);
  },
});
/** One of a few, whatever the case it is written in. */
const oneOf = (choices: readonly GoalSettingChoice[]): Kind => ({
  takes: `one of: ${choices.map(({ label }) => label).join(', ')}`,
  read: (raw) => choices.find((choice) => [choice.label, choice.value].some((one) => one.toLowerCase() === words(raw).toLowerCase()))?.value,
  show: (value) => choices.find((choice) => choice.value === value)?.label ?? words(value),
});
const listOf = (hint: unknown, sample: unknown): Kind => {
  const choices = listSettingChoices(hint); const numbers = isListOfNumbers(sample);
  const label = (item: unknown): string => choices?.choices.find((choice) => choice.value === (choices.normalize(item) ?? item))?.label ?? words(item);
  return {
    takes: choices !== undefined ? `a list out of: ${choices.choices.map((choice) => choice.label).join(', ')}` : numbers ? 'a list of numbers' : 'a list of texts',
    read: (raw) => {
      const typed = typeof raw === 'string' ? listFromTypedText(raw, { numbers, ...(choices !== undefined ? { choices } : {}) }) : Array.isArray(raw) ? raw as unknown[] : undefined;
      if (typed === undefined || typed.length === 0 || typed.length > LIST_MAX) return undefined;
      const items = typed.map((item) => (choices !== undefined
        ? choices.normalize(item) ?? choices.choices.find((choice) => choice.label.toLowerCase() === words(item).toLowerCase())?.value
        : numbers ? number.read(item) : text.read(item)));
      return items.some((item) => item === undefined) ? undefined : items;
    },
    show: (value) => (Array.isArray(value) ? value.map(label).join(', ') : words(value)),
  };
};

/** How the kinds a goal may set are read, by what the recipe says of them. */
const kindOf = (spec: unknown, timeZone: string): Kind | undefined => {
  if (spec === null || typeof spec === 'string') return text;
  if (typeof spec === 'number') return number;
  if (typeof spec === 'boolean') return boolean;
  if (Array.isArray(spec)) return spec.every((item) => typeof item === 'string' || typeof item === 'number') ? listOf(undefined, spec) : undefined;
  const hint = spec as { readonly type?: unknown; readonly options?: unknown; readonly default?: unknown };
  const options = Array.isArray(hint.options) ? hint.options.filter((one): one is string => typeof one === 'string') : [];
  switch (hint.type) {
    case 'string': case 'text': case 'long_text': case 'enum':
      return options.length > 0 ? oneOf(options.map((value) => ({ value, label: value }))) : hint.type === 'enum' ? undefined : text;
    case 'url': return url;
    case 'number': return number;
    case 'boolean': return boolean;
    case 'date': return date;
    case 'datetime': return instant(timeZone);
    case 'array': return Array.isArray(hint.default) && hint.default.some((item) => item !== null && typeof item === 'object') ? undefined : listOf(hint, hint.default);
    // Every other kind, and one this version does not know, is its owner's.
    default: return undefined;
  }
};

/** A setting that holds projects, by whether it holds several. Its label says no more than "Project", as its owner chooses one
 *  by its title, so a model is told here that it takes an id. It is kept as the project's own id, as the forms keep it, and
 *  said by its title. ⛔ Somebody else gave one of a connected service its title: its owner reads it, with where it is from, and
 *  the goal's AI is told only where it is from and how its id ends. */
const holdsProjects = (kind: Kind | undefined, many: boolean | undefined, projectOf: GoalSettingsFrom['projectOf']): Kind | undefined => {
  if (kind === undefined || many === undefined) return kind;
  const id = (one: unknown): unknown => (projectOf === undefined ? one : projectOf(words(one))?.id);
  const named = (one: unknown, told: boolean): string => {
    const project = projectOf?.(words(one)); if (project === undefined) return words(one);
    const title = oneLine(project.title) || 'Untitled project';
    return project.from === undefined ? title : told ? `one of “${oneLine(project.from)}” (…${project.id.slice(-6)})` : `${title} · ${oneLine(project.from)}`;
  };
  const say = (told: boolean) => (value: unknown): string => (many && Array.isArray(value) ? value.map((one) => named(one, told)).join(', ') : named(value, told));
  return many
    ? { takes: 'a list of ids of the user\'s projects', read: (raw) => { const ids = (kind.read(raw) as unknown[] | undefined)?.map(id); return ids?.includes(undefined) === true ? undefined : ids; },
      show: say(false), tell: say(true) }
    : { takes: 'the id of one of the user\'s projects', read: (raw) => { const one = kind.read(raw); return one === undefined ? undefined : id(one); }, show: say(false), tell: say(true) };
};

/** Kinds whose value is a code or a secret: that there is one is all that is said. */
const shownPlain = (spec: unknown, value: unknown): string | undefined => {
  const type = spec !== null && typeof spec === 'object' && !Array.isArray(spec) ? (spec as { readonly type?: unknown }).type : undefined;
  return type === 'file_slug' && typeof value === 'string' ? value : 'as you set it';
};

/** An automation's settings as it runs with them, in its recipe's own order. `held`: what its owner set, over its group's. */
export const goalSettingsNow = (recipe: RecipeDefinition, held: Readonly<Record<string, unknown>>, from: GoalSettingsFrom): GoalSettingNow[] =>
  settingKinds(recipe, from).map(({ key, label, spec, kind, lacks }) => {
    const value = own(held, key) ? held[key] : spec !== null && typeof spec === 'object' && !Array.isArray(spec) ? (spec as { readonly default?: unknown }).default : spec;
    const shown = isEmpty(value) ? undefined : kind === undefined ? shownPlain(spec, value) : kind.show?.(value) ?? oneLine(words(value));
    const told = isEmpty(value) ? undefined : kind?.tell?.(value);
    return { key, label, value, ...(shown !== undefined && shown !== '' ? { shown } : {}), ...(told !== undefined && told !== shown ? { told } : {}), ...(kind !== undefined ? { takes: kind.takes } : {}), ...(lacks !== undefined ? { lacks } : {}) };
  });

const settingKinds = (recipe: RecipeDefinition, from: GoalSettingsFrom): { readonly key: string; readonly label: string; readonly spec: unknown; readonly kind?: Kind; readonly lacks?: string }[] => {
  const places = new Map(recipeMailboxSettings(recipe).map((setting) => [setting.key, setting])); const browsers = new Set(recipeBrowserSettings(recipe).map(({ key }) => key));
  const projects = new Map(recipeProjectSettings(recipe).map(({ key, many }) => [key, many]));
  return Object.entries((recipe.variables ?? {}) as Record<string, unknown>).map(([key, spec]) => {
    const hint = spec !== null && typeof spec === 'object' && !Array.isArray(spec) ? spec as { readonly label?: unknown } : undefined;
    const label = typeof hint?.label === 'string' && hint.label.trim() !== '' ? oneLine(hint.label) : keyWords(key);
    const place = places.get(key); const choices = place === undefined ? [] : from.choicesOf(place);
    const kind = isSecretShapedKey(key) || browsers.has(key) ? undefined
      : place !== undefined ? (choices.length === 0 ? undefined : oneOf(choices)) : holdsProjects(kindOf(spec, from.timeZone), projects.get(key), from.projectOf);
    const lacks = place === undefined || choices.length > 0 ? undefined : place.collection === 'calendar' ? 'a calendar' : place.sends ? 'a mailbox it can send from' : 'a mailbox';
    return { key, label, spec, ...(kind !== undefined ? { kind } : {}), ...(lacks !== undefined ? { lacks } : {}) };
  });
};

/** The settings a goal gave, as they would be kept, or why they cannot be. Those that say what stands already fall away. */
export const readGoalSettings = (recipe: RecipeDefinition, now: readonly GoalSettingNow[], raw: Readonly<Record<string, unknown>>, from: GoalSettingsFrom):
{ readonly settings: Record<string, unknown> } | { readonly problem: string } => {
  const kinds = new Map(settingKinds(recipe, from).map((one) => [one.key, one])); const settings: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(raw)) {
    // By its key, or by what its owner reads it as.
    const one = kinds.get(name) ?? [...kinds.values()].find(({ label }) => label.toLowerCase() === name.trim().toLowerCase());
    if (one === undefined) {
      const may = [...kinds.values()].filter(({ kind }) => kind !== undefined).map(({ key }) => key);
      return { problem: `It has no setting “${name}”.${may.length === 0 ? ' It has none you can set.' : ` You can set: ${may.join(', ')}.`}` };
    }
    if (one.kind === undefined) return { problem: `Only the user sets “${one.label}”. Leave it out, or leave them a task that opens the automation.` };
    const read = one.kind.read(value);
    if (read === undefined) return { problem: `“${one.label}” (${one.key}) takes ${one.kind.takes}. Give a real value, in up to ${String(GOAL_SETTING_TEXT_MAX)} characters.` };
    if (JSON.stringify(read) !== JSON.stringify(now.find(({ key }) => key === one.key)?.value ?? null)) settings[one.key] = read;
  }
  return { settings };
};

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export const andList = (items: readonly string[], word: 'and' | 'or' = 'and'): string => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1)!}`);
const clock = (hour: number, minute: number): string => `${String(hour % 12 === 0 ? 12 : hour % 12)}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
const clock24 = (hour: number, minute: number): string => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
const ordinal = (day: number): string => `${String(day)}${day % 100 >= 11 && day % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'}`;
/** The numbers a cron field names, as "1,3" or "1-5", in order. Nothing for any other way to write them. */
const numbersIn = (field: string, lowest: number, highest: number): number[] | undefined => {
  const out = new Set<number>();
  for (const part of field.split(',')) {
    const [, from, to] = /^(\d{1,2})(?:-(\d{1,2}))?$/u.exec(part) ?? [];
    if (from === undefined) return undefined;
    const first = Number(from); const last = to === undefined ? first : Number(to);
    if (first < lowest || last > highest || last < first) return undefined;
    for (let one = first; one <= last; one += 1) out.add(one);
  }
  return [...out].sort((a, b) => a - b);
};
const stepIn = (field: string, of: number): number | undefined => {
  const step = Number(/^\*\/(\d{1,2})$/u.exec(field)?.[1] ?? Number.NaN);
  return step > 0 && of % step === 0 ? step : undefined;
};
const everyHours = (hours: number): string => (hours === 1 ? 'every hour' : `every ${String(hours)} hours`);

/** When a schedule runs, in words that are exactly true: "on weekdays at 9:00 AM", or as an approval has it, on its 24-hour clock,
 *  "every weekday at 09:00". Nothing for times that cannot be said so, which nobody could say yes to (`describeCron` gives
 *  those back as they are written). */
export const cronWords = (expression: string, { approval = false }: { readonly approval?: boolean } = {}): string | undefined => {
  const time = approval ? clock24 : clock;
  const parts = expression.trim().split(/\s+/u);
  const [minute, hour, day, month, weekday] = parts;
  if (parts.length !== 5 || minute === undefined || hour === undefined || day === undefined || month !== '*' || weekday === undefined) return undefined;
  const working = readMonthlyWorkingDay(parts);
  if (working !== null) {
    const [h, m] = working.time.split(':').map(Number);
    return `on the ${working.position} working day of each month at ${time(h!, m!)}`;
  }
  // With both days set, the scheduler runs where both match, and cron elsewhere on either: nobody reads it so.
  if (day !== '*' && weekday !== '*') return undefined;
  const dates = day === '*' ? undefined : numbersIn(day, 1, 31); const week = weekday === '*' ? undefined : numbersIn(weekday, 0, 7);
  if ((day !== '*' && dates === undefined) || (weekday !== '*' && week === undefined)) return undefined;
  // Monday first; 0 and 7 are both Sunday.
  const on = [...new Set((week ?? []).map((one) => (one + 6) % 7))].sort((a, b) => a - b);
  const weekdays = on.join() === '0,1,2,3,4';
  const days = dates !== undefined ? `on the ${andList(dates.map(ordinal))} of each month`
    : week === undefined || on.length === 7 ? undefined
    : weekdays ? 'on weekdays' : `on ${andList(on.map((one) => `${DAYS[one]!}s`))}`;
  const often = (() => {
    if (hour === '*' && minute === '0') return 'every hour';
    const minutes = hour === '*' ? stepIn(minute, 60) : undefined;
    if (minutes !== undefined) return minutes === 1 ? 'every minute' : `every ${String(minutes)} minutes`;
    const hours = minute === '0' ? stepIn(hour, 24) : undefined;
    if (hours !== undefined) return everyHours(hours);
    const [first, last] = /^\d{1,2}-\d{1,2}$/u.test(hour) && minute === '0' ? [numbersIn(hour, 0, 23)?.[0], numbersIn(hour, 0, 23)?.at(-1)] : [];
    return first === undefined || last === undefined || first === last ? undefined : `every hour from ${time(first, 0)} to ${time(last, 0)}`;
  })();
  if (often !== undefined) return days === undefined ? often : `${often} ${days}`;
  const at = numbersIn(minute, 0, 59); const hours = numbersIn(hour, 0, 23);
  if (at?.length !== 1 || hours === undefined || hours.length === 0 || hours.length > 6) return undefined;
  const each = !approval || dates !== undefined || days === undefined ? days : `every ${weekdays ? 'weekday' : andList(on.map((one) => DAYS[one]!))}`;
  return `${each ?? 'every day'} at ${andList(hours.map((one) => time(one, at[0]!)))}`;
};

/** One of an automation's own times: a schedule that comes back, or one day and time. */
export type GoalTimes = { readonly cron: string } | { readonly at: number };
const timesWords = (times: GoalTimes, timeZone: string): string => ('at' in times
  ? `once, on ${momentWords(times.at, timeZone)}`
  : cronWords(times.cron) ?? describeCron(times.cron));

/** When an automation runs: what its recipe starts on, read with its settings, and its own times. */
export const goalRunsText = (recipe: RecipeDefinition | null, held: Readonly<Record<string, unknown>>, times: readonly GoalTimes[], timeZone: string): string => {
  const own_start = recipe !== null && startsOnItsOwn(recipe) ? startPhrase(recipe, held) : undefined;
  const said = andList([...new Set(times.map((one) => timesWords(one, timeZone)))]);
  const text_ = own_start === undefined ? (said === '' ? 'only when you run it' : `runs ${said}`) : said === '' ? own_start : `${own_start}, and ${said}`;
  return `${text_.charAt(0).toUpperCase()}${text_.slice(1)}.`;
};
