/** D-444 §4.2 — the emails of one kind as one of the numbers a goal drafted in Chat can be measured by. Beside the numbers
 *  of recipes in `goal.read`, chosen with the same two arguments: its id, and its settings.
 *
 *  Only what the AI can choose from a list is offered: a value the owner would have to type (a client's name) is chosen on
 *  the goal's form. ⚠ Model-facing — internal design notes. */

import {
  goalMailName, goalMailSays, goalMailSums, goalMailTypeOf, goalMailWords, mailFactTypeVariables,
  type GoalMailChoices, type GoalMailKind, type GoalMailNumber, type GoalNumberSetting, type MailFactTypeSpec,
} from '@recued/contracts';

/** One kind whose emails something here reads, as a number. */
export interface GoalChatMailNumber {
  readonly id: string;
  readonly spec: MailFactTypeSpec;
  readonly settings: readonly GoalNumberSetting[];
}

/** Each thing they can say that is one of a few, in words, and what it is to the goal. */
const conditions = (spec: MailFactTypeSpec): ReadonlyMap<string, NonNullable<GoalMailKind['where']>> => new Map(
  [...mailFactTypeVariables(spec).flatMap(({ name, kind, values }) => (kind === 'enum' ? (values ?? []) : kind === 'boolean' ? [true, false] : [])
    .map((value) => ({ [name]: value }))), { complete: true }].map((where) => [goalMailSays(spec, { where })!, where]),
);

/** The kinds a template of the owner's reads: one that nothing reads would stay at 0. */
export const goalChatMailNumbers = (mail: GoalMailChoices | undefined, today: string): GoalChatMailNumber[] =>
  [...new Set((mail?.templates ?? []).map((one) => one.type))].flatMap((type) => {
    const spec = goalMailTypeOf(type, mail!.types);
    if (spec === undefined) return [];
    const sums = goalMailSums(spec);
    return [{ id: `emails/${type}`, spec, settings: [
      { key: 'only_when', label: 'Only when', type: 'text', options: [...conditions(spec).keys()] },
      ...(sums.length === 0 ? [] : [{ key: 'add_up', label: 'Add up, instead of how many', type: 'text' as const, options: sums.map((one) => goalMailWords(one.variable)) }]),
      ...(sums.some((one) => one.money) ? [{ key: 'currency', label: 'Currency of what is added up, such as EUR', type: 'text' as const }] : []),
      { key: 'count_from', label: 'First day that counts', type: 'date', default: today },
    ] }];
  });

export const goalChatMailFacts = ({ id, spec, settings }: GoalChatMailNumber): Record<string, unknown> => ({
  id, name: spec.name, counts: `Emails of this kind that others sent the user: how many, or one value of theirs added up. ${spec.description}`.trim(),
  up_to: 'the goal\'s last day', settings,
});

/** The number with what the AI set, each value one its setting takes. */
export const goalChatMailNumber = ({ spec }: GoalChatMailNumber, config: Readonly<Record<string, unknown>>, today: string): { readonly number: GoalMailNumber } | { readonly why: string } => {
  const { only_when, add_up, currency, count_from } = config;
  const where = typeof only_when === 'string' ? conditions(spec).get(only_when) : undefined;
  const sum = goalMailSums(spec).find((one) => goalMailWords(one.variable) === add_up);
  if (sum?.money === true && !(typeof currency === 'string' && /^[A-Za-z]{3}$/u.test(currency.trim()))) {
    return { why: '`settings.currency` is the currency to add up, three letters such as EUR: ask the user if they did not say' };
  }
  const chosen = { ...(where !== undefined ? { where } : {}),
    ...(sum !== undefined ? { add_up: { variable: sum.variable, ...(sum.money ? { currency: String(currency).trim().toUpperCase() } : {}) } } : {}) };
  return { number: { kind: 'mail', type: spec.id, ...chosen, measure: goalMailName(spec, chosen), since: typeof count_from === 'string' ? count_from : today } };
};
