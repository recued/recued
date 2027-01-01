/** D-444 §10 — "Get a one-word answer by email": what the owner says on one form, as the kind of email, the template and the
 *  starts it stands for. Nothing here is new machinery: each part stands where the owner could have made it, and is changed
 *  there. */
import {
  canonicalMailFactText, FREE_MAIL_DOMAINS, mailFactEnumValueOf, MAIL_FACT_BUILTIN_TYPES, MAIL_TEMPLATE_LIMITS, type DishListRow,
  type MailFactTypeSpec, type MailTemplate, type MailTemplateCondition, type MailTemplateDefinition, type RecipeDefinition,
} from '@recued/contracts';
import { mailFactTypeIdOf } from '../data/mail-fact-type-editor.js';
import { mailTemplateAddress } from '../data/mail-template-choices.js';
import { answerWords, askForOneWord } from '../data/one-word-answer.js';
import { noticeRecipe } from './flow-changes.js';
import { emailStart } from './flow-email-step.js';
import type { FlowCall } from './flow-model.js';

/** As the fields hold it. What an answer starts: `''` not chosen yet, `nothing`, `notice`, or an automation's id. */
export interface OneWordForm {
  who: string;
  /** Whoever gets the email may answer it: the customers a quote goes to. */
  anyone: boolean;
  subject: string;
  answers: { typed: string; start: string }[];
  ai: boolean;
}
export const MAX_ANSWERS = MAIL_TEMPLATE_LIMITS.maxOwnerChoices - 1;
export const emptyForm = (): OneWordForm => ({
  who: '', anyone: false, subject: '', ai: false, answers: [{ typed: 'Approved', start: '' }, { typed: 'Rejected', start: '' }],
});

/** What the server has already. */
export interface OneWordKnown {
  types: readonly MailFactTypeSpec[];
  templates: readonly MailTemplate[];
  dishes: readonly DishListRow[];
}

/** What is still missing, the field it is about, and where to look. */
export class FormProblem extends Error {
  constructor(message: string, readonly field: string, readonly href?: string) { super(message); }
}

/** The automations an answer can start: not a mailbox's AI, which its own mail starts, nor the one that asked. */
export const startable = (dishes: readonly DishListRow[], flow?: string): DishListRow[] => {
  const asks = dishes.find(({ dish_id }) => dish_id === flow)?.recipe_id;
  return dishes.filter((row) => row.enabled && row.recipe_id !== asks && !row.ai_automation?.inbox);
};

const folded = (text: string): string => canonicalMailFactText(text).trim().toLowerCase();
/** What tells two words apart: "Yes" and "yes!" are one. */
const keyOf = (word: string): string => mailFactEnumValueOf(word) ?? folded(word);

const senderOf = (who: string): MailTemplateCondition => {
  const typed = (/<([^<>\s]+)>/u.exec(who)?.[1] ?? who).trim().toLowerCase().replace(/^@/u, '');
  if (/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/u.test(typed)) return { field: 'from', op: 'is', value: typed };
  if (!/^[^\s@,;<>/:]+\.[^\s@,;<>/:.]+$/u.test(typed)) {
    throw new FormProblem('Enter one address, like ana@company.com, or a company’s domain, like company.com.', 'who');
  }
  if (FREE_MAIL_DOMAINS.has(typed)) throw new FormProblem(`Anyone can have an address at ${typed}. Enter the person’s whole address.`, 'who');
  return { field: 'from', op: 'domain_is', value: typed };
};

/** Whether an email could meet both: each would then read the same answer, and start what it starts. */
const meets = (a: readonly MailTemplateCondition[], b: readonly MailTemplateCondition[]): boolean => {
  const of = (conditions: readonly MailTemplateCondition[], field: 'from' | 'subject') =>
    conditions.filter((one) => one.field === field && one.negate !== true && one.op !== 'matches').map(({ value }) => folded(value).replace(/^@/u, ''));
  const within = (one: string, other: string) => one === other || one.endsWith(`.${other}`) || one.endsWith(`@${other}`);
  const senders = of(a, 'from').every((one) => of(b, 'from').every((other) => within(one, other) || within(other, one)));
  return senders && of(a, 'subject').every((one) => of(b, 'subject').every((other) => one.includes(other) || other.includes(one)));
};

export interface OneWordPlan {
  spec: MailFactTypeSpec;
  definition: MailTemplateDefinition;
  sentence: string;
  /** Each answer by its first word, and what it starts. */
  answers: { word: string; value: string; starts: 'nothing' | 'notice' | DishListRow }[];
}

/** What is checked here is what the owner can put right on the form; the server checks the rest again. */
export const planOneWord = (form: OneWordForm, known: OneWordKnown, flow?: string): OneWordPlan => {
  const sender = form.anyone ? [] : [senderOf(form.who)];
  // "Re:" is their mail app's, and a request has none.
  const subject = form.subject.trim().replace(/^(?:(?:re|fwd?)\s*:\s*)+/iu, '');
  if (folded(subject).length < 3) throw new FormProblem('Enter words that are in the subject of every request you send.', 'subject');
  const conditions: MailTemplateCondition[] = [...sender, { field: 'subject', op: 'contains', value: subject }];
  const same = known.templates.find((row) => row.active && row.rules.some(({ find }) => find.kind === 'word_alone') && meets(row.entrance.conditions, conditions));
  if (same) {
    throw new FormProblem(`“${same.name}” would read these answers too, and each would start twice. Use other words in the subject, or change that one.`,
      'subject', mailTemplateAddress(same.template_id));
  }

  const targets = startable(known.dishes, flow);
  const taken = new Map<string, string>();
  const values = new Set<string>();
  /** The word itself where it can be one of a list's values, else a name for it: "42" and "👍" cannot. */
  const valueFor = (word: string): string => {
    let value = mailFactEnumValueOf(word);
    for (let n = 1; value === null || values.has(value); n += 1) value = `answer_${n}`;
    values.add(value);
    return value;
  };
  const cases: { word: string; value: string }[] = [];
  const answers = form.answers.map(({ typed, start }, index) => {
    const words = answerWords(typed);
    const word = words[0];
    if (word === undefined) throw new FormProblem('Write the answer, or remove it.', `word-${index}`);
    for (const one of words) {
      const other = taken.get(keyOf(one));
      if (other !== undefined) throw new FormProblem(`“${one}” already stands for “${other}”. Each word can stand for one answer only.`, `word-${index}`);
    }
    for (const one of words) taken.set(keyOf(one), word);
    const value = valueFor(word);
    cases.push(...words.map((one) => ({ word: one, value })));
    const starts: OneWordPlan['answers'][number]['starts'] | undefined = start === 'nothing' || start === 'notice'
      ? start : targets.find(({ dish_id }) => dish_id === start);
    if (!starts) throw new FormProblem(`Choose what “${word}” starts.`, `start-${index}`);
    return { word, value, starts };
  });

  const names = new Set([...MAIL_FACT_BUILTIN_TYPES, ...known.types].map(({ name }) => name.trim().toLowerCase()));
  const ids = new Set<string>(known.types.map(({ id }) => id));
  const base = mailFactTypeIdOf(`answers ${subject}`).slice(0, 42).replace(/_+$/u, '');
  const called = `Answers to ${subject.slice(0, 60).trim()}`;
  let id = base;
  let name = called;
  for (let n = 2; ids.has(id) || names.has(name.toLowerCase()); n += 1) {
    id = `${base}_${n}`;
    name = `${called} (${n})`;
  }
  const sentence = askForOneWord(answers.map(({ word }) => word));
  return {
    sentence,
    answers,
    spec: {
      id: id as MailFactTypeSpec['id'],
      name,
      description: `What people answer to an email with “${subject.slice(0, 120)}” in its subject.`,
      variables: [
        { name: 'answer', kind: 'enum', values: answers.map(({ value }) => value), required: true },
        { name: 'subject', kind: 'text', required: false },
        { name: 'answered_email', kind: 'id', required: false, description: 'The request it answers' },
        { name: 'answered_by', kind: 'text', required: false },
      ],
      states: [],
      notices: [],
      // One request, one answer: the same word twice starts once, and the last answer counts.
      identity: [['answered_email']],
    },
    definition: {
      name,
      type: id as MailTemplateDefinition['type'],
      // From anyone at all, only an answer to an email is read: never a newsletter with the same words in its subject.
      entrance: { conditions, variables: form.anyone ? ['answered_email'] : [] },
      rules: [
        { target: { variable: 'answer' }, source: 'body', find: { kind: 'word_alone', cases } },
        { target: { variable: 'subject' }, source: 'subject', find: { kind: 'whole' } },
        { target: { variable: 'answered_email' }, source: 'header', header: 'In-Reply-To', find: { kind: 'pattern', pattern: '([^<>\\s]+@[^<>\\s]+)' } },
        { target: { variable: 'answered_by' }, source: 'from_address', find: { kind: 'whole' } },
      ],
      html: false,
      ai: form.ai
        ? {
            enabled: true,
            prompt: `Someone answers a request that ended with: “${sentence}” Say which of these answers they mean. Leave it empty when they set a condition, ask something back, or it is not clear.`,
            slots: ['answer'],
            pool: 'free_only',
          }
        : { enabled: false },
      ask_owner: 'answer',
    },
  };
};

/** The setup did not finish. `left`: something of it could not be taken back. */
export class SetUpFailed extends Error {
  constructor(override readonly cause: unknown, readonly left: boolean) { super('The setup did not finish.'); }
}

/** Takes back all that belongs to this kind of email, by what it belongs to: an answer that was lost on the way leaves no id
 *  to go by, and a start left behind would run beside the next try's. */
const takeBack = async (call: FlowCall, type: string, pattern: string, notice?: RecipeDefinition): Promise<void> => {
  const { templates } = await call('mail_fact.template.list', undefined);
  for (const row of templates) if (row.type === type) await call('mail_fact.template.delete', { template_id: row.template_id });
  const { triggers } = await call('triggers.list', undefined);
  for (const row of triggers) if (row.pattern === pattern) await call('triggers.delete', { trigger_id: row.trigger_id });
  if (notice) {
    const { dishes } = await call('dishes.list', {});
    for (const row of dishes) if (row.recipe_id === notice.recipe_id) await call('dishes.delete', { dish_id: row.dish_id });
    await call('recipe.delete', { recipe_id: notice.recipe_id });
  }
  await call('mail_fact.type.delete', { type_id: type });
};

/** Makes what the form stands for and returns the template's id. The template is switched on last: what fails on the way
 *  leaves nothing that runs. No call is sent twice. */
export const setUpOneWord = async (call: FlowCall, { spec, definition, answers }: OneWordPlan, flow?: string): Promise<string> => {
  const once = { replay: false } as const;
  const starts = answers.map(({ word, value, starts: what }) => ({ word, what, ...emailStart({ types: [spec], templates: [] }, spec.id, 'answer', value) }));
  const notice = answers.some((answer) => answer.starts === 'notice') ? noticeRecipe(`flow-${crypto.randomUUID()}`, 0, true) : undefined;
  // Refused, it made nothing. From here on, all there is of this kind is what follows.
  await call('mail_fact.type.create', { spec }, once);
  try {
    const { template } = await call('mail_fact.template.create', { definition, active: false }, once);
    if (notice) {
      const saved = await call('recipe.save', { recipe: notice }, once);
      if (!saved.saved || saved.recipe_id !== notice.recipe_id) throw new Error('The notice was not saved.');
    }
    for (const { word, what, args } of starts) {
      if (what === 'nothing') continue;
      const target = what !== 'notice' ? what : (await call('dishes.create', {
        recipe_id: notice!.recipe_id, publisher_id: 'kitchen', name: `Notification · ${spec.name} · ${word}`,
        config_overlay: { message: `The answer is “${word}”.` }, enabled: true,
      }, once)).dish;
      await call('triggers.create', {
        recipe_id: target.recipe_id, publisher_id: target.publisher_id, dish_id: target.dish_id, ...(flow && { after_dish_id: flow }), ...args, enabled: true,
      }, once);
    }
    await call('mail_fact.template.update', { template_id: template.template_id, active: true }, once);
    return template.template_id;
  } catch (cause) {
    const left = await takeBack(call, spec.id, starts[0]!.pattern, notice).then(() => false, () => true);
    throw new SetUpFailed(cause, left);
  }
};
