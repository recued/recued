/** D-444 §4.2 — the emails of one kind on a goal's form: those its number counts, and those that wake it. The kind and its
 *  "Only when" are those of "An email is read" in View flow, so a goal means the same emails as an automation there.
 *
 *  ⛔ Nothing is chosen for the owner: left at "any such email", a goal of ten yeses would count the noes too. */

import {
  GOAL_WAKES_ON_MAX, goalMailName, goalMailSums, goalMailTypeOf, isMailFactTypeId, MAIL_FACT_BUILTIN_TYPES,
  type GoalMailChoices, type GoalMailKind, type GoalMailNumber,
} from '@recued/contracts';
import { escapeHtml as e, RunModal } from '@recued/ui-shared';

import { emailKindNote } from '../automation/flow-email-step.js';
import { serializeShellRoute } from '../shell/route.js';

/** Any such email. No value of a kind can have this name. */
const ANY = '*';

/** What is chosen in the fields so far, as text. */
export interface GoalMailPick {
  type: string;
  /** The value it is chosen by, {@link ANY}, or nothing yet. */
  variable: string;
  value: string;
}
/** The same for a number: what of theirs is added up (nothing: how many there are), and the first day that counts. */
export interface GoalMailCount extends GoalMailPick {
  add_up: string;
  currency: string;
  since: string;
}

export const goalMailPick = (kind?: GoalMailKind): GoalMailPick => {
  if (kind === undefined) return { type: '', variable: '', value: '' };
  const [test] = Object.entries(kind.where ?? {});
  return { type: kind.type, variable: test?.[0] ?? ANY, value: test === undefined ? '' : String(test[1]) };
};
export const goalMailCount = (number?: GoalMailNumber): GoalMailCount => ({
  ...goalMailPick(number), add_up: number?.add_up?.variable ?? '', currency: number?.add_up?.currency ?? '', since: number?.since ?? '',
});

/** What is chosen once `part` is `value`: another kind has other values, and another value is another answer. */
export const goalMailPicked = <T extends GoalMailPick>(pick: T, part: string, value: string): T => {
  if (part === 'type') return { ...pick, variable: '', value: '', ...('add_up' in pick ? { add_up: '', currency: '' } : {}), type: value };
  return part === 'variable' ? { ...pick, variable: value, value: '' } : { ...pick, [part]: value };
};
/** Whether another part than the one that changed shows once it did. */
export const goalMailRepaints = (part: string): boolean => part === 'type' || part === 'variable' || part === 'add_up';

type Made<T> = { readonly value: T } | { readonly error: string };
/** The emails that are chosen, as a goal keeps them. */
export const goalMailKindOf = ({ types }: GoalMailChoices, { type, variable, value }: GoalMailPick): Made<GoalMailKind> => {
  if (!isMailFactTypeId(type) || goalMailTypeOf(type, types) === undefined) return { error: 'Choose a kind of email.' };
  if (variable === ANY) return { value: { type } };
  const test = RunModal.mailFactWhereOptions(types, type).find((one) => one.name === variable);
  if (test === undefined) return { error: 'Choose which of these emails you mean.' };
  const typed = RunModal.mailFactWhereValue(test, value);
  return 'error' in typed ? typed : { value: { type, where: { [variable]: typed.value } } };
};
/** The number that counts them. What is wrong with its day or its currency the goal's own check says. */
export const goalMailNumberOf = (mail: GoalMailChoices, pick: GoalMailCount): Made<GoalMailNumber> => {
  const kind = goalMailKindOf(mail, pick);
  if ('error' in kind) return kind;
  const spec = goalMailTypeOf(pick.type, mail.types)!; const sum = goalMailSums(spec).find((one) => one.variable === pick.add_up);
  const currency = pick.currency.trim().toUpperCase();
  if (sum?.money === true && currency === '') return { error: 'Say which currency to add up, such as EUR.' };
  const add_up = sum === undefined ? {} : { add_up: { variable: sum.variable, ...(sum.money ? { currency } : {}) } };
  return { value: { kind: 'mail', ...kind.value, ...add_up, measure: goalMailName(spec, { ...kind.value, ...add_up }), since: pick.since } };
};

// ── the fields ──────────────────────────────────────────────────

const option = (value: string, text: string, now: string): string => `<option value="${e(value)}"${value === now ? ' selected' : ''}>${e(text)}</option>`;
const unchosen = (text: string, now: string): string => (now === '' ? `<option value="" selected disabled>${e(text)}</option>` : '');
const select = (label: string, name: string, options: string, required = ' required'): string =>
  `<label class="goal-field">${e(label)}<select name="${e(name)}"${required}>${options}</select></label>`;

/** A kind of email, and which of them. `name`: what its fields are called, before the part each is. `unread`: what comes of a
 *  kind that no template reads. */
const pickFields = (mail: GoalMailChoices, pick: GoalMailPick, name: string, unread: string): string => {
  const { types } = mail; const spec = goalMailTypeOf(pick.type, types); const { type, variable, value } = pick;
  const kinds = (of: readonly { readonly id: string; readonly name: string }[]): string => of.map((one) => option(one.id, one.name, type)).join('');
  const note = emailKindNote(mail, type, unread);
  const tests = RunModal.mailFactWhereOptions(types, type === '' ? null : type); const test = tests.find((one) => one.name === variable);
  return `${select('Kind of email', `${name}type`, `${unchosen('Choose a kind', type)}${type !== '' && spec === undefined ? option(type, 'A kind that is not here any more', type) : ''}
      ${types.length === 0 ? '' : `<optgroup label="Kinds you made">${kinds(types)}</optgroup>`}<optgroup label="Kinds Recued knows">${kinds(MAIL_FACT_BUILTIN_TYPES)}</optgroup>`)}
    ${note === '' ? '' : `<small>${e(note)}</small>`}
    ${spec === undefined ? '' : `<div class="goal-mail-when">${select('Only when', `${name}variable`, `${unchosen('Choose when', variable)}${option(ANY, 'Always: any such email', variable)}
      ${variable !== '' && variable !== ANY && test === undefined ? option(variable, `${RunModal.humanizeFactName(variable)} (not read any more)`, variable) : ''}${
      tests.map((one) => option(one.name, one.kind === 'complete' ? 'Every required value was read' : RunModal.humanizeFactName(one.name), variable)).join('')}`)}
      ${test === undefined ? '' : test.values !== undefined
        ? select('Must be', `${name}value`, `${unchosen('Choose', value)}${test.values.map((one) => option(one, test.kind === 'enum' ? RunModal.humanizeFactName(one) : one === 'true' ? 'Yes' : 'No', value)).join('')}`)
        : `<label class="goal-field">Must be<input name="${e(`${name}value`)}" type="${test.kind === 'date' ? 'date' : 'text'}" value="${e(value)}" required maxlength="200"></label>`}</div>`}`;
};
/** Where a kind is made, and where each email shows with what was read from it. */
export const goalMailFactsLink = (text: string): string => `<a href="${e(serializeShellRoute('data', 'mail_fact'))}">${e(text)}</a>`;

export const renderGoalMailCount = (mail: GoalMailChoices, pick: GoalMailCount): string => {
  const spec = goalMailTypeOf(pick.type, mail.types); const sums = spec === undefined ? [] : goalMailSums(spec);
  const money = sums.find((one) => one.variable === pick.add_up)?.money === true;
  return `${pickFields(mail, pick, 'mail:', 'nothing would be counted')}
    ${spec === undefined ? '' : `<div class="goal-mail-when">${sums.length === 0 ? '' : select('What it counts', 'mail:add_up', `${option('', 'How many there are', pick.add_up)}${
      sums.map((one) => option(one.variable, `${RunModal.humanizeFactName(one.variable)}, added up`, pick.add_up)).join('')}`, '')}
      ${money ? `<label class="goal-field">Currency<input name="mail:currency" type="text" value="${e(pick.currency)}" required minlength="3" maxlength="3" placeholder="EUR" autocapitalize="characters" spellcheck="false"></label>` : ''}
      <label class="goal-field">From which day<input name="mail:since" type="date" value="${e(pick.since)}" required></label></div>
      <small>Several emails about the same thing count once. What you or Recued sent does not count.</small>`}
    <p class="automation-section-hint">Say in ${goalMailFactsLink('Data → Mail facts')} which emails are of a kind, and what to read from them.</p>`;
};

/** The emails that wake a goal, each with its fields: what is chosen counts, with nothing more to press. */
export const renderGoalMailWakes = (mail: GoalMailChoices, picks: readonly GoalMailPick[], action: string): string =>
  `<fieldset class="goal-wakes"><legend>An email can start its work</legend>
    ${picks.length === 0 ? '' : `<ul class="goal-chosen">${picks.map((pick, index) => `<li>${pickFields(mail, pick, `wake:${String(index)}:`, 'nothing would start it')}
      <button type="button" class="automation-button" ${action}="remove-wake" value="${String(index)}" aria-label="${
        e(`Take out ${goalMailTypeOf(pick.type, mail.types)?.name ?? 'this kind of email'}`)}">Take out</button></li>`).join('')}</ul>`}
    ${picks.length >= GOAL_WAKES_ON_MAX ? '' : `<button type="button" class="automation-button" ${action}="add-wake">${picks.length === 0 ? 'Choose a kind of email' : 'Add another kind'}</button>`}
    <small>It starts as soon as such an email was read. Each start is one of its AI turns.</small></fieldset>`;
