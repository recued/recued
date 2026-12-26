import type Database from 'better-sqlite3';
import { ASSET_SEARCH_TERMS, PURSUIT_CLASS_ID, PURSUIT_TARGET_KINDS, assetSearchTerms, AssetValidationError, pursuitAmountIn, readPursuitAmount,
  pursuitTargetInOneGo,
  type AssetClassPreset, type AssetCreateInput, type AssetPatch, type AssetRule, type AssetRuleOffset } from '@recued/contracts';
import { createAssetClassStore, type AssetClassStore } from './asset-classes.js';

/** D-325 §4.4 amendment (2026-10-24) — a type of thing the owner keeps, as an AI
 * is told it, and what an AI's create of one is held to. The owner: "hint.tool for
 * the create job so AI knows what shape the passport obj is to create a passport
 * out of blank". `work.type` describes a type from its class preset; an extracted
 * create that names a type keeps only that type's fields, and its type's own
 * reminders start at once (ruled "reminders on"). A reminder an AI writes itself
 * still waits for the owner (`writeAsset` stores an extracted rule switched off). */
export type AssetTypes = Pick<AssetClassStore, 'get' | 'list'>;

const catalogs = new WeakMap<Database.Database, AssetTypes>();
/** Building a class store registers the starter types, so one per database. */
export const assetTypes = (db: Database.Database): AssetTypes => {
  let found = catalogs.get(db);
  if (!found) { found = createAssetClassStore(db); catalogs.set(db, found); }
  return found;
};

const GROUPS = ['dates', 'readings', 'observations'] as const;
type FieldGroup = (typeof GROUPS)[number];
const listed = (shown: readonly string[]): string =>
  shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
const quoted = (names: readonly string[]): string => listed(names.map(name => `\`${name}\``));
const span = (offset: AssetRuleOffset): string => `${offset.amount} ${offset.amount === 1 ? offset.unit.slice(0, -1) : offset.unit}`;
/** When a rule falls due, by the field it reads. */
const due = (when: AssetRule['when']): string => {
  switch (when.kind) {
    case 'expiry': return when.offset?.amount ? `${span(when.offset)} before ${when.field}` : `on ${when.field}`;
    case 'interval': return `${span(when.every)} after ${when.field}`;
    case 'objective': return `when ${when.field} ${when.direction === 'rising' ? 'reaches' : 'falls to'} ${when.target} ${when.unit}`;
    case 'condition': return `when ${when.field} is reported`;
  }
};
const remind = (schedule: AssetRule['schedule']): string[] => [...new Set([
  ...schedule.before.map(point => point.amount ? `${span(point)} before` : 'on the day'),
  ...(schedule.on_day ? ['on the day'] : []), ...(schedule.after ? [`then every ${span(schedule.after)}`] : []),
])];
/** A reminder a type brings, as the owner reads it: "Test alarm: 1 month after last tested on; remind on the day". */
export const typeReminderWords = (rule: AssetRule): string => {
  const times = remind(rule.schedule);
  return `${rule.title}: ${due({ ...rule.when, field: rule.when.field.replaceAll('_', ' ') })}${times.length ? `; remind ${times.join(', ')}` : ''}`;
};
/** Whether creating one of this type needs the contact who holds it (§15.3). */
export const assetTypeNeedsHolder = (type: Pick<AssetClassPreset, 'id' | 'fields'>): boolean =>
  ['passport', 'id_card', 'visa', 'driving_licence'].includes(type.id) || type.fields.settings.holder_required === true;

export interface AssetTypeEntry { type: string; name: string; dates: string[]; holder_required?: true }
export interface AssetTypeReminder { title: string; due: string; remind: string[]; off?: true }
export interface AssetTypeShape extends AssetTypeEntry { readings?: string[]; observations?: string[]; attributes?: Record<string, string>; search_keywords?: string[]; reminders: AssetTypeReminder[] }
/** D-342 slice 4 — the details a built-in type keeps as attributes, each with what goes there, so a
 *  model creates one in the owner's words under the names its page and readers use. A class
 *  declares dates, readings, conditions and settings only, so a built-in type names its own here.
 *  A horizon is the year or date it means (ruling 10): "this year" read next year is wrong. */
const TYPE_ATTRIBUTES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  [PURSUIT_CLASS_ID]: {
    horizon: 'when, such as "2027" or "by summer 2027"; none for a habit',
    why: 'why it matters to them',
    where_i_am: 'where they are with it now',
    // 2026-12-02 (the owner: "go ahead with all those still open items") — the number its progress works toward.
    // 2026-12-04 (the owner: "marathon runners don't train on the accumulative target … so it is not an add-up to the sum
    //   math") — a number that adds up, not a race's distance: the example was "21.1 km". ⚠ Model-facing —
    //   `chat-prompt-optimization-log.md`.
    // 2026-12-11 (D-342 §56 slice 3; the owner: "so now we have two patterns: total, best?", and of a 100 m "even seconds
    //   matter") — a total that adds up or a best to beat, and a time in its forms. Was: "the number their progress adds up
    //   to … none for a race or an exam", which left a time to beat nowhere to go. Replayed (the create round of "I want to run
    //   100 m in 9.65 s. My best so far is 10.2 s." and of 30 hours of piano by Christmas, 6 answers an arm): told `target_kind`
    //   was "none for a total", a best was named one 4 of 6 and its 10.2 s kept as progress 2 of 6; told to send it with every
    //   target and where their number so far goes, 6 of 6 each, and the piano a total 6 of 6. Live (3 runs a phrase): every
    //   target, kind and date as wanted 15 of 15; a half marathon's best of "2 hours 5 minutes" kept as progress 1 of 3 (sent
    //   as "2:05:00", which a reading refuses); told a time goes in one unit, 6 of 6 replayed (from 2 of 6).
    target: 'the number they work toward and what it counts, in its progress\'s unit: a total that adds up over time ("20 units" of a '
      + 'course, "100 books", "30 hours"), or a best to beat ("9.65 s" for a 100 m, "100 kg" for a lift, "21.1 km" for a longest run). '
      + 'Send `target_kind` with every target. Their number so far, when they give one, is its progress (`readings.progress`, a number '
      + 'and its unit, such as {"value": 10.2, "unit": "s"}; a time in one unit, such as {"value": 125, "unit": "min"} for 2:05:00). '
      + 'Write a time as "9.65 s", "45 min" or "1:59:30". A race or an exam is '
      + 'reached on its day (its `target_on` date) whatever its target says, so its target is only a best: a time to beat on the day '
      + '("2 h" for a half marathon under 2 hours), or the longest run building up to it',
    target_kind: '"total" for a total that adds up, "best" for a best to beat, whose progress is the best so far and changes only when beaten; '
      + 'sent with every target',
  },
};

/** The attributes a built-in type names (`TYPE_ATTRIBUTES`), or none. A read of a thing of that
 *  type shows an unset one as null, and an AI's write is held to them (D-342): an update calls no
 *  `work.type`, so the names come with the thing. */
export const assetTypeAttributeNames = (classId: string | null | undefined): readonly string[] =>
  classId != null && Object.hasOwn(TYPE_ATTRIBUTES, classId) ? Object.keys(TYPE_ATTRIBUTES[classId]!) : [];

export const listAssetTypes = (types: readonly AssetClassPreset[]): AssetTypeEntry[] => types.map(type => ({
  type: type.id, name: type.name, dates: Object.keys(type.fields.dates), ...(assetTypeNeedsHolder(type) ? { holder_required: true as const } : {}),
}));
export const describeAssetType = (type: AssetClassPreset): AssetTypeShape => {
  const readings = Object.keys(type.fields.readings); const observations = Object.keys(type.fields.observations);
  const searchKeywords = assetSearchTerms(type.fields.settings[ASSET_SEARCH_TERMS]);
  return {
    ...listAssetTypes([type])[0]!, ...(readings.length ? { readings } : {}), ...(observations.length ? { observations } : {}),
    ...(Object.hasOwn(TYPE_ATTRIBUTES, type.id) ? { attributes: { ...TYPE_ATTRIBUTES[type.id] } } : {}),
    ...(searchKeywords.length ? { search_keywords: searchKeywords } : {}),
    reminders: type.rules.map(rule => ({ title: rule.title, due: due(rule.when), remind: remind(rule.schedule),
      ...(!rule.enabled || rule.muted || !rule.reaction.notify ? { off: true as const } : {}) })),
  };
};

/** 2026-12-12 (D-342 §65; the owner: "do the 3 leftover issues") — ruling 10 ("the next year/this morning should try to
 *  be avoided because it is relative time and it may lose accuracy when referenced") held by the host for the chat's writes:
 *  a pursuit's name, horizon, why or where I am with a time relative to the day it is written ("today", "next year") is
 *  refused, with today's date to write it from. work.type's note asks for the date it means, but the close writes Where I am
 *  without reading it: live, "Best half so far 1:58:00, today" (1 of 35 written in a day's runs), and a name, "Read 12
 *  books this year" (1 of 15 creates). What the owner types in Yours is never checked. */
const RELATIVE_TIME = /\b(today|tonight|yesterday|tomorrow|this (?:morning|afternoon|evening|week|month|year)|last (?:night|week|month|year)|next (?:week|month|year))\b/iu;
export const pursuitRelativeTimeText = (classId: string | null | undefined, title: unknown,
  attributes: Readonly<Record<string, unknown>> | undefined, today: string): string | null => {
  if (classId !== PURSUIT_CLASS_ID) return null;
  const fields: Array<readonly [string, unknown]> = [['its name', title], ...(['horizon', 'why', 'where_i_am'] as const)
    .map((name) => [`\`${name}\``, attributes?.[name]] as const)];
  for (const [field, value] of fields) {
    const words = typeof value === 'string' ? RELATIVE_TIME.exec(value)?.[0] : undefined;
    if (words === undefined) continue;
    const day = new Date(`${today}T12:00:00Z`);
    const named = `${day.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })} `
      + day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    return `Type \`pursuit\` keeps its words for later days: write "${words}" in ${field} as the date it means, with its year, `
      + `not as "${words}" (today is ${named}).`;
  }
  return null;
};

/** 2026-12-02 — a pursuit's target: a number and what it counts ("21.1 km", "20 units"), its progress read against
 *  it ("12 of 21.1 km"), in its progress's unit when it has one. Words are refused with the form to use: the live
 *  chat kept "Finish all 20 units of the course", which no line can read a progress against. 2026-12-11 (D-342 §56
 *  slice 3) — as `readPursuitAmount` reads one: a time as a clock ("1:59:30") or in parts ("2h 30m"), and its unit one
 *  the progress's can be read in (minutes against hours, "kilometres" against "km"); the example offered is the amount
 *  in the words that counts ("100 m in 9.65 s" offered "100 s"), or none (it offered "21.1 units" for "B1"). And
 *  `target_kind`, "best" or "total". */
export const pursuitTargetText = (classId: string | null | undefined, attributes: Readonly<Record<string, unknown>> | undefined,
  unit?: string): string | null => {
  if (classId !== PURSUIT_CLASS_ID) return null;
  const kind = attributes?.target_kind;
  if (kind !== undefined && kind !== null && !(PURSUIT_TARGET_KINDS as readonly unknown[]).includes(kind)) {
    return `Type \`pursuit\` keeps under \`target_kind\` "best" for a best to beat, or none for a total, not ${JSON.stringify(kind)}.`;
  }
  const target = attributes?.target;
  if (target === undefined || target === null) return null;
  const words = typeof target === 'string' ? target.trim() : String(target);
  const own = unit?.trim() || undefined;
  const readsIn = (amount: { unit: string }): boolean => own === undefined || pursuitAmountIn(1, amount.unit, own) !== undefined;
  const amount = readPursuitAmount(words);
  if (amount && readsIn(amount)) return null;
  // A target that reads, in another measure than its progress: the two disagree, and neither is the one to change alone.
  //   Live, a progress sent in "time" made the example "2 time", which the chat then wrote.
  if (amount) {
    return `Type \`pursuit\` keeps under \`target\` one number and what it counts, in a unit its progress (${own!}) can be read in: `
      + `${JSON.stringify(words)} is not. Send the target and its progress in the same unit, or in units of one measure, such as minutes and hours.`;
  }
  // The amounts in the words, each a number and its unit, not one inside "B1" or "1,000": the last that reads in the
  //   progress's unit is the one to keep; else a number of them in that unit; else none.
  const amounts = [...words.matchAll(/(?<![\p{L}\d.,])(\d+(?:\.\d+)?)\s*([^\d\s.,:;()]+)/gu)]
    .map((match) => `${match[1]!} ${match[2]!}`).filter((text) => readPursuitAmount(text) !== undefined);
  const number = /(?<![\p{L}\d.,])\d+(?:\.\d+)?(?![\p{L}\d.,])/u.exec(words)?.[0];
  const example = amounts.filter((text) => readsIn(readPursuitAmount(text)!)).at(-1)
    ?? (own !== undefined && number !== undefined ? `${number} ${own}` : undefined);
  return `Type \`pursuit\` keeps under \`target\` one number and what it counts${own ? `, in a unit its progress (${own}) can be read in` : ''}, `
    + `such as ${example ? JSON.stringify(example) : '"20 units", "9.65 s" or "1:59:30"'}, not ${JSON.stringify(words)}`
    + `${/\d/u.test(words) ? '' : ': words with no number are not a target'}.`;
};
/** 2026-12-22 (D-342 §87; case 1's year 2, its ninth run: the close made the half with the target "21.1 km, without
 *  stopping" and no `target_kind`, a total, so its one progress read as not kept up from its third week and no morning
 *  asked for more than "your usual 1.2 km") — a target done in one go is a best: a write that sends a target or a kind
 *  is refused when the two make it a total, read with the one on file (`prior`) for the one it leaves alone. As a
 *  total, it would add up over time. A change that sends neither is not held to it, nor what the owner types. */
export const pursuitOneGoText = (classId: string | null | undefined,
  attributes: Readonly<Record<string, unknown>> | undefined,
  prior?: Readonly<Record<string, unknown>>): string | null => {
  const sends = (name: string): boolean => attributes !== undefined && Object.hasOwn(attributes, name);
  if (classId !== PURSUIT_CLASS_ID || (!sends('target') && !sends('target_kind'))) return null;
  const target = sends('target') ? attributes!.target : prior?.target;
  const kind = sends('target_kind') ? attributes!.target_kind : prior?.target_kind;
  if (typeof target !== 'string' || kind === 'best' || !pursuitTargetInOneGo(target)) return null;
  return `Type \`pursuit\` keeps a target done in one go, such as ${JSON.stringify(target.trim())}, as a best: `
    + 'it does not add up over time, and its progress is the best so far. Send `target_kind` "best" with it.';
};
/** 2026-12-07 (D-342 §42) — a pursuit's target as a number and what it counts, in the form an AI's writes of it are held
 *  to ({@link pursuitTargetText}); none for one kept in words, which no pace can be read against. 2026-12-11 (D-342 §56)
 *  — as `readPursuitAmount` reads it: a time as a clock ("1:59:30", 7170 s) or in parts ("2h 30m", 150 min), and none
 *  for a number with more words after it ("100 m in 9.65 s" was 100 of "m in 9.65 s", "1:59:30" 1 of ":59:30"). */
export const pursuitTargetNumber = (attributes: Readonly<Record<string, unknown>> | undefined): { value: number; unit: string } | undefined => {
  const target = attributes?.target;
  return typeof target === 'string' ? readPursuitAmount(target) : undefined;
};

/** What a typed create sent beyond its type. A preset declares every field its
 * rules read, so its own fields are the whole allowance; a type that names its
 * attributes (a pursuit) allows those, beside search keywords. */
export interface AssetTypeIssues {
  unknown: Partial<Record<FieldGroup | 'attributes', string[]>>;
  holder: boolean;
  rules: boolean;
  settings: boolean;
}
type TypedInput = Pick<AssetCreateInput, FieldGroup | 'attributes' | 'holder_contact' | 'rules' | 'settings'>;
/** The attributes a write sends that a type naming its attributes does not name, nor `has`. */
export const assetTypeExtraAttributes = (classId: string | null | undefined, attributes: Readonly<Record<string, unknown>> | undefined,
  has: (name: string) => boolean = () => false): string[] => {
  const named = assetTypeAttributeNames(classId);
  return named.length === 0 ? [] : Object.keys(attributes ?? {}).filter(name => name !== ASSET_SEARCH_TERMS && !named.includes(name) && !has(name));
};
export const assetTypeIssues = (type: AssetClassPreset, input: TypedInput): AssetTypeIssues | null => {
  const unknown: AssetTypeIssues['unknown'] = {};
  for (const group of GROUPS) {
    const extra = Object.keys(input[group] ?? {}).filter(field => !Object.hasOwn(type.fields[group], field));
    if (extra.length) unknown[group] = extra;
  }
  const attributes = assetTypeExtraAttributes(type.id, input.attributes);
  if (attributes.length) unknown.attributes = attributes;
  const issues = { unknown, holder: assetTypeNeedsHolder(type) && !input.holder_contact,
    rules: input.rules != null && input.rules.length > 0, settings: input.settings != null && Object.keys(input.settings).length > 0 };
  return Object.keys(unknown).length || issues.holder || issues.rules || issues.settings ? issues : null;
};
/** How a surface names its own holder argument and the tool that describes types. */
export interface AssetTypeWords { holder: string; describe: string }
export const KERNEL_ASSET_TYPE_WORDS: AssetTypeWords = {
  holder: '`holder_contact`, the contact id or email address of the person it belongs to', describe: 'work.type',
};
/** A write that sent attributes its type does not name, in the words a model is told: the names
 *  to use instead. An asset's note (`body`) is one such attribute. */
export const assetTypeAttributesText = (classId: string, extra: readonly string[]): string =>
  `Type \`${classId}\` keeps its details under the attributes ${quoted(assetTypeAttributeNames(classId))}, `
  + `not ${listed(extra.map(name => (name === 'note' ? 'a note' : `\`${name}\``)))}.`;
export const assetTypeIssueText = (type: AssetClassPreset, issues: AssetTypeIssues, words: AssetTypeWords): string => {
  const parts: string[] = [];
  for (const group of GROUPS) {
    const extra = issues.unknown[group]; if (!extra?.length) continue;
    const kept = Object.keys(type.fields[group]);
    parts.push(`Type \`${type.id}\` keeps ${kept.length ? `the ${group} ${quoted(kept)}` : `no ${group}`}, not ${quoted(extra)}.`);
  }
  if (issues.unknown.attributes?.length) parts.push(assetTypeAttributesText(type.id, issues.unknown.attributes));
  if (issues.holder) parts.push(`Type \`${type.id}\` needs its holder: pass ${words.holder}.`);
  if (issues.rules) parts.push('Its reminders come from its type, so leave out rules. A reminder of your own can be added to the asset afterwards, and it waits for the owner.');
  if (issues.settings) parts.push('Its settings come from its type, so leave out settings.');
  return [...parts, `${words.describe} describes each type.`].join(' ');
};
export class AssetTypeError extends AssetValidationError {
  constructor(readonly type: AssetClassPreset, readonly issues: AssetTypeIssues) {
    super(assetTypeIssueText(type, issues, KERNEL_ASSET_TYPE_WORDS), 'class_id');
    this.name = 'AssetTypeError';
  }
}
export const unknownAssetTypeText = (id: string, types: AssetTypes, describe: string): string => {
  const known = types.list().map(type => type.id);
  return `There is no asset type \`${id}\`. ${describe} lists them${known.length ? `: ${quoted(known.slice(0, 30))}${known.length > 30 ? ' and more' : ''}` : ''}.`;
};

/** The writer's facts on a new asset of a type, at the writer's rank: the type's
 * empty fields and defaults, under what the writer sent. */
export const typedAssetFacts = (type: AssetClassPreset, patch: AssetPatch): AssetPatch => {
  const sphere = patch.sphere ?? type.sphere;
  return { ...patch, class_id: type.id, audience: patch.audience ?? type.audience, retirement: patch.retirement ?? type.retirement,
    ...(sphere ? { sphere } : {}),
    dates: { ...type.fields.dates, ...patch.dates }, readings: { ...type.fields.readings, ...patch.readings },
    observations: { ...type.fields.observations, ...patch.observations } };
};
/** The type's own part: its reminders, settings and the version they came from,
 * written as accepting its class-update offer would (`applyClass`), so they are
 * on and no lower-ranked writer changes them. The ref names the type, so the
 * asset page says "From its type", never "Entered by you". */
export const assetTypeApplication = (type: AssetClassPreset) => ({
  class_id: type.id,
  settings: { ...structuredClone(type.fields.settings), class_version: type.version, class_rule_ids: type.rules.map(rule => rule.id) },
  rules: structuredClone(type.rules),
  source: { kind: 'owner' as const, ref: `type:${type.id}@${type.version}` },
  preset_application: true as const,
});
