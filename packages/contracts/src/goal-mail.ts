/** D-444 §4.2 — a goal and the emails of one kind: its number can count them, and they can wake its own work. The kinds,
 *  what is read from each and the "Only when" are a mail fact's (D-315), so a goal means the same emails as an automation's
 *  rule on that kind.
 *
 *  ⛔ What counts is the thing the emails are about: an order that three emails speak of is one order. */

import { isAssetDate } from './assets.js';
import {
  getMailFactBuiltinType, isMailFactTypeId, mailFactOn, mailFactTypeVariables, type MailFactTypeId, type MailFactTypeSpec, type MailTemplate,
} from './mail-facts.js';
import { compileTriggerSugarEntry } from './trigger-sugar.js';

/** The most kinds of email that wake one goal. */
export const GOAL_WAKES_ON_MAX = 5;
/** The longest name of what a goal counts. */
export const GOAL_MEASURE_MAX = 200;

/** Emails of one kind, and what one value of theirs must be. */
export interface GoalMailKind {
  readonly type: MailFactTypeId;
  readonly where?: Readonly<Record<string, string | number | boolean>>;
}

/** A goal's number that counts them. */
export interface GoalMailNumber extends GoalMailKind {
  readonly kind: 'mail';
  /** What it is called ({@link goalMailName}), as it was when it was chosen. */
  readonly measure: string;
  /** One value of theirs, added up: money in one currency. Absent: how many there are. */
  readonly add_up?: { readonly variable: string; readonly currency?: string };
  /** The first day that counts, a day of the owner's. */
  readonly since: string;
}

/** What a goal can count and wake for: the kinds the owner made, beside those Recued knows, and the templates that read them. */
export interface GoalMailChoices {
  readonly types: readonly MailFactTypeSpec[];
  readonly templates: readonly Pick<MailTemplate, 'template_id' | 'name' | 'type' | 'active'>[];
}

type Parsed<T> = { readonly value: T } | { readonly error: string };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const hasOnly = (value: Record<string, unknown>, known: readonly string[]): boolean => Object.keys(value).every((key) => known.includes(key));
const NAME = /^[a-z][a-z0-9_]{0,63}$/u;

const KIND_KEYS = ['type', 'where'] as const;
/** The kind alone. Whether it is on this server, and has that value, is the server's to say ({@link goalMailProblem}). */
const kindOf = (raw: Record<string, unknown>): Parsed<GoalMailKind> => {
  if (!isMailFactTypeId(raw.type)) return { error: 'Choose a kind of email.' };
  if (raw.where === undefined) return { value: { type: raw.type } };
  const [test, ...more] = isRecord(raw.where) ? Object.entries(raw.where) : [];
  if (test === undefined || more.length > 0 || !NAME.test(test[0]) || !['string', 'number', 'boolean'].includes(typeof test[1])) {
    return { error: 'Choose what these emails must say.' };
  }
  return { value: { type: raw.type, where: { [test[0]]: test[1] as string | number | boolean } } };
};
export const parseGoalMailKind = (raw: unknown): Parsed<GoalMailKind> =>
  (isRecord(raw) && hasOnly(raw, KIND_KEYS) ? kindOf(raw) : { error: 'Choose a kind of email.' });

export const parseGoalMailNumber = (raw: Record<string, unknown>): Parsed<GoalMailNumber> => {
  const { kind: _kind, measure, add_up, since, ...rest } = raw;
  const kind = parseGoalMailKind(rest);
  if ('error' in kind) return kind;
  const name = typeof measure === 'string' ? measure.trim() : '';
  if (name === '' || name.length > GOAL_MEASURE_MAX) return { error: 'Choose the emails to count.' };
  if (add_up !== undefined && (!isRecord(add_up) || !hasOnly(add_up, ['variable', 'currency']) || typeof add_up.variable !== 'string' || !NAME.test(add_up.variable))) {
    return { error: 'Choose what to add up.' };
  }
  if (add_up?.currency !== undefined && !(typeof add_up.currency === 'string' && /^[A-Z]{3}$/u.test(add_up.currency))) {
    return { error: 'Write the currency as three letters, such as EUR.' };
  }
  if (!isAssetDate(since)) return { error: 'Set the first day that counts.' };
  return { value: { kind: 'mail', ...kind.value, measure: name, since, ...(add_up === undefined ? {}
    : { add_up: { variable: add_up.variable as string, ...(add_up.currency !== undefined ? { currency: add_up.currency as string } : {}) } }) } };
};

/** The values of a kind that can be added up. */
export const goalMailSums = (spec: MailFactTypeSpec): { readonly variable: string; readonly money: boolean }[] =>
  mailFactTypeVariables(spec).flatMap(({ name, kind }) => (kind === 'money' || kind === 'number' ? [{ variable: name, money: kind === 'money' }] : []));

export const goalMailTypeOf = (type: string, types: readonly MailFactTypeSpec[]): MailFactTypeSpec | undefined =>
  getMailFactBuiltinType(type) ?? types.find((one) => one.id === type);

/** The rule of an automation that starts on the same emails, once each has come to say it. */
export const goalMailRule = ({ type, where }: GoalMailKind, types: readonly MailFactTypeSpec[]) => {
  const watched = Object.keys(where ?? {}).filter((name) => name !== 'complete');
  return compileTriggerSugarEntry({ on: mailFactOn(type), ...(where !== undefined ? { where } : {}), ...(watched.length > 0 ? { fields: watched } : {}) },
    [], { mailFactTypes: () => types })?.[0];
};

/** Why these emails cannot be counted, or wake anything, on a server with these kinds: a kind can lose a value, or go. */
export const goalMailProblem = (of: GoalMailKind & Pick<GoalMailNumber, 'add_up'>, types: readonly MailFactTypeSpec[]): string | undefined => {
  const spec = goalMailTypeOf(of.type, types);
  if (spec === undefined) return 'That kind of email is not here any more. Choose again.';
  if (goalMailRule(of, types) === undefined) return `“${spec.name}” has no such value any more. Choose again what these emails must say.`;
  if (of.add_up === undefined) return undefined;
  const sum = goalMailSums(spec).find((one) => one.variable === of.add_up!.variable);
  if (sum === undefined) return `“${spec.name}” has no such value to add up any more. Choose again.`;
  if (sum.money && of.add_up.currency === undefined) return 'Say which currency to add up.';
  return !sum.money && of.add_up.currency !== undefined ? 'That value is not money. Leave out the currency.' : undefined;
};

/** A value's name as it is read: "order id". */
export const goalMailWords = (name: string): string => name.replaceAll('_', ' ').trim() || name;

/** What one of their values must be, in words: "answer: yes". */
export const goalMailSays = (spec: MailFactTypeSpec, { where }: Pick<GoalMailKind, 'where'>): string | undefined => {
  const [test] = Object.entries(where ?? {});
  if (test === undefined) return undefined;
  const [name, value] = test;
  if (name === 'complete') return value === true ? 'every required value read' : 'a required value missing';
  const closed = mailFactTypeVariables(spec).find((one) => one.name === name)?.kind === 'enum';
  return `${goalMailWords(name)}: ${typeof value === 'boolean' ? (value ? 'yes' : 'no') : closed ? goalMailWords(String(value)) : String(value)}`;
};

/** What these emails are called: "Quote answer (answer: yes)", "Order received, total (state: paid)". */
export const goalMailName = (spec: MailFactTypeSpec, { where, add_up }: Pick<GoalMailNumber, 'where' | 'add_up'>): string => {
  const says = goalMailSays(spec, { where });
  const name = `${spec.name}${add_up === undefined ? '' : `, ${goalMailWords(add_up.variable)}`}${says === undefined ? '' : ` (${says})`}`;
  return name.length <= GOAL_MEASURE_MAX ? name : `${name.slice(0, GOAL_MEASURE_MAX - 1).trimEnd()}…`;
};
/** The same of emails that wake a goal, whose kind may have gone since. */
export const goalMailKindName = (kind: GoalMailKind, types: readonly MailFactTypeSpec[]): string => {
  const spec = goalMailTypeOf(kind.type, types);
  return spec === undefined ? 'a kind of email that is not here any more' : goalMailName(spec, { where: kind.where });
};
