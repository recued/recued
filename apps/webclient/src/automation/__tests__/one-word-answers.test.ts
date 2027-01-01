/** D-444 §10 — "Get a one-word answer by email": what the form stands for, what it asks the owner to put right, and that a
 *  setup that fails leaves nothing that runs. How the answers are read and what they start, on a whole server:
 *  `backend/server/src/__tests__/d-444-one-word-answers-live.test.ts`. The page: `e2e/one-word-answers.spec.ts`. */
import { validateMailFactCustomType, validateMailTemplateDefinition, type DishListRow, type MailFactTypeSpec, type MailTemplate } from '@recued/contracts';
import { describe, expect, it } from 'vitest';
import { oneWordHref, oneWordTarget } from '../email-automation-entry.js';
import { emailFields } from '../flow-email-step.js';
import { oneWordHtml, sentenceFor, type OneWordPage } from '../one-word-answers-view.js';
import {
  emptyForm, FormProblem, MAX_ANSWERS, planOneWord, SetUpFailed, setUpOneWord, startable, type OneWordForm, type OneWordKnown,
} from '../one-word-answers.js';
import type { FlowCall } from '../flow-model.js';

const dish = (name: string, over: Partial<DishListRow> = {}): DishListRow => ({
  dish_id: `dsh_${name}`, recipe_id: name, publisher_id: 'local', name, is_default: true, config_overlay: {}, enabled: true, created_at: 1, ...over,
}) as DishListRow;
const order = dish('order');
const ask = dish('ask');
const known = (over: Partial<OneWordKnown> = {}): OneWordKnown => ({ types: [], templates: [], dishes: [ask, order], ...over });
const form = (over: Partial<OneWordForm> = {}): OneWordForm => ({
  ...emptyForm(), who: 'Ana@Company.example', subject: 'Purchase request',
  answers: [{ typed: 'Approved, Yes', start: order.dish_id }, { typed: 'Rejected', start: 'notice' }], ...over,
});
/** A template as the server keeps it, of an earlier form. */
const kept = (over: Partial<OneWordForm> = {}, active = true): MailTemplate =>
  ({ ...planOneWord(form(over), known()).definition, template_id: 'mtpl_old', active, origin: { kind: 'owner' } }) as unknown as MailTemplate;
const problem = (over: Partial<OneWordForm>, has: Partial<OneWordKnown> = {}): FormProblem => {
  try { planOneWord(form(over), known(has)); } catch (err) { if (err instanceof FormProblem) return err; throw err; }
  throw new Error('no problem found');
};

describe('what the form stands for', () => {
  it('is a kind of email, its template and the sentence to send, each as the server takes it', () => {
    const plan = planOneWord(form(), known());
    expect(validateMailFactCustomType(plan.spec)).toEqual([]);
    expect(validateMailTemplateDefinition(plan.definition, plan.spec)).toEqual([]);
    expect(plan.sentence).toBe('Please reply with one word: Approved or Rejected.');
    expect(plan.spec).toMatchObject({ id: 'custom_answers_purchase_request', name: 'Answers to Purchase request', identity: [['answered_email']] });
    expect(plan.definition).toMatchObject({
      entrance: { conditions: [{ field: 'from', op: 'is', value: 'ana@company.example' }, { field: 'subject', op: 'contains', value: 'Purchase request' }], variables: [] },
      ask_owner: 'answer', ai: { enabled: false },
    });
    expect(plan.definition.rules[0]!.find).toEqual({ kind: 'word_alone', cases: [
      { word: 'Approved', value: 'approved' }, { word: 'Yes', value: 'approved' }, { word: 'Rejected', value: 'rejected' }] });
    expect(plan.answers.map(({ word, starts }) => [word, typeof starts === 'object' ? starts.name : starts])).toEqual([['Approved', 'order'], ['Rejected', 'notice']]);
  });

  it('takes a whole company, a pasted “Name <address>”, and whoever gets the email', () => {
    const conditions = (over: Partial<OneWordForm>) => planOneWord(form(over), known()).definition.entrance;
    for (const who of ['company.example', '@company.example']) expect(conditions({ who }).conditions[0]).toEqual({ field: 'from', op: 'domain_is', value: 'company.example' });
    expect(conditions({ who: 'Ana Silva <ana@company.example>' }).conditions[0]).toEqual({ field: 'from', op: 'is', value: 'ana@company.example' });
    // From anyone, only an answer to an email makes a fact: a newsletter with the same subject does not.
    expect(conditions({ who: '', anyone: true })).toEqual({ conditions: [{ field: 'subject', op: 'contains', value: 'Purchase request' }], variables: ['answered_email'] });
    const anyone = planOneWord(form({ anyone: true, ai: true }), known());
    expect(validateMailTemplateDefinition(anyone.definition, anyone.spec)).toEqual([]);
  });

  it('takes answers in any alphabet, of two words, and ones that cannot be a value', () => {
    const plan = planOneWord(form({ subject: 'Bestellung 采购', answers: [
      { typed: '同意，好', start: 'nothing' }, { typed: 'Not now', start: 'nothing' }, { typed: '42', start: 'nothing' }, { typed: '👍', start: 'nothing' },
    ] }), known());
    expect(validateMailFactCustomType(plan.spec)).toEqual([]);
    expect(validateMailTemplateDefinition(plan.definition, plan.spec)).toEqual([]);
    expect(plan.spec.variables[0]!.values).toEqual(['同意', 'not_now', 'answer_1', 'answer_2']);
    expect(plan.sentence).toBe('Please reply with only one of these: 同意, Not now, 42 or 👍.');
  });

  it('lets AI read an answer only where the owner says so, and only what they mean', () => {
    const { definition, spec } = planOneWord(form({ who: 'company.example', ai: true }), known());
    expect(validateMailTemplateDefinition(definition, spec)).toEqual([]);
    expect(definition.ai).toMatchObject({ enabled: true, slots: ['answer'], pool: 'free_only', prompt: expect.stringContaining('Leave it empty when they set a condition') });
  });

  it('gives a second one for the same subject its own name', () => {
    const first = planOneWord(form(), known()).spec;
    const second = planOneWord(form({ who: 'ben@other.example' }), known({ types: [first] })).spec;
    expect([second.id, second.name]).toEqual(['custom_answers_purchase_request_2', 'Answers to Purchase request (2)']);
    const long = planOneWord(form({ subject: 'x'.repeat(100) }), known({ types: [planOneWord(form({ subject: 'x'.repeat(100) }), known()).spec] })).spec;
    expect(validateMailFactCustomType(long)).toEqual([]);
  });
});

describe('what it asks the owner to put right', () => {
  it.each([
    [{ who: '' }, 'who', /one address, like ana@company\.com/],
    [{ who: 'Ana' }, 'who', /one address/],
    [{ who: 'ana@company.example, ben@company.example' }, 'who', /one address/],
    [{ who: 'gmail.com' }, 'who', /Anyone can have an address at gmail\.com/],
    [{ subject: ' Re: ' }, 'subject', /in the subject of every request/],
    [{ answers: [{ typed: 'Approved', start: '' }] }, 'start-0', /Choose what “Approved” starts/],
    [{ answers: [{ typed: 'Approved', start: 'dsh_gone' }] }, 'start-0', /Choose what “Approved” starts/],
    [{ answers: [{ typed: 'Yes', start: 'nothing' }, { typed: ' , ', start: 'nothing' }] }, 'word-1', /Write the answer, or remove it/],
    [{ answers: [{ typed: 'Yes, Ok', start: 'nothing' }, { typed: 'No, ok!', start: 'nothing' }] }, 'word-1', /“ok!” already stands for “Yes”/],
  ] as [Partial<OneWordForm>, string, RegExp][])('%j', (over, field, message) => {
    const found = problem(over);
    expect(found.field).toBe(field);
    expect(found.message).toMatch(message);
  });

  it('refuses a second reader of the same answers, which would start everything twice, and says where the first is', () => {
    for (const [over, old] of [
      [{}, {}], [{ subject: 'purchase' }, {}], [{ subject: 'Purchase request IT' }, {}], [{ who: 'company.example' }, {}], [{ anyone: true }, {}],
      [{}, { who: 'company.example' }], [{}, { anyone: true }], [{ who: 'ana@eu.company.example' }, { who: 'company.example' }],
    ] as [Partial<OneWordForm>, Partial<OneWordForm>][]) {
      expect(problem(over, { templates: [kept(old)] })).toMatchObject({ field: 'subject', href: '#data/mail_fact/templates/mtpl_old' });
    }
    for (const [over, old, active] of [
      [{ who: 'ben@company.example' }, {}, true], [{ subject: 'Holiday' }, {}, true], [{ who: 'mycompany.example' }, { who: 'company.example' }, true], [{}, {}, false],
    ] as [Partial<OneWordForm>, Partial<OneWordForm>, boolean][]) {
      expect(() => planOneWord(form(over), known({ templates: [kept(old, active)] }))).not.toThrow();
    }
  });

  it('offers the automations an answer can start: switched on, no mailbox’s AI, not the one that asked', () => {
    const rows = [ask, order, dish('off', { enabled: false }), dish('desk', { ai_automation: { inbox: { slug: 'work' } } as never })];
    expect(startable(rows).map(({ name }) => name)).toEqual(['ask', 'order']);
    expect(startable(rows, ask.dish_id).map(({ name }) => name)).toEqual(['order']);
  });
});

/** A server that keeps what it is told, and fails at one call: before it does it, or after (`lost`: its answer never came). */
const server = (fail?: { at: string; lost?: boolean; undo?: boolean }) => {
  const made: Record<'types' | 'templates' | 'triggers' | 'dishes' | 'recipes', Record<string, unknown>[]> = { types: [], templates: [], triggers: [], dishes: [], recipes: [] };
  const calls: string[] = [];
  const drop = (list: keyof typeof made, key: string, id: unknown) => { made[list] = made[list].filter((row) => row[key] !== id); return { deleted: true }; };
  const act = (method: string, args: Record<string, any>): unknown => {
    switch (method) {
      case 'mail_fact.type.create': made.types.push(args.spec); return { type: args.spec };
      case 'mail_fact.template.create': made.templates.push({ ...args.definition, active: args.active, template_id: 'mtpl_new' }); return { template: made.templates.at(-1) };
      case 'mail_fact.template.update': Object.assign(made.templates.find((row) => row.template_id === args.template_id)!, args); return { template: made.templates[0] };
      case 'recipe.save': made.recipes.push(args.recipe); return { saved: true, recipe_id: args.recipe.recipe_id, name: args.recipe.metadata.name };
      case 'dishes.create': made.dishes.push({ ...args, dish_id: `dsh_new_${made.dishes.length}` }); return { dish: made.dishes.at(-1) };
      case 'triggers.create': {
        const row = { ...args, trigger_id: `evt_${made.triggers.length}`, pattern: `data.${String(args.on).replace('mail_fact.', 'mail_fact.')}.thing.*` };
        made.triggers.push(row);
        return { trigger: row };
      }
      case 'mail_fact.template.list': return { templates: made.templates };
      case 'triggers.list': return { triggers: [...made.triggers, { trigger_id: 'evt_other', pattern: 'data.mail_fact.custom_other.thing.*' }] };
      case 'dishes.list': return { dishes: [order, ...made.dishes] };
      case 'mail_fact.template.delete': return drop('templates', 'template_id', args.template_id);
      case 'triggers.delete': return drop('triggers', 'trigger_id', args.trigger_id);
      case 'dishes.delete': return drop('dishes', 'dish_id', args.dish_id);
      case 'recipe.delete': return drop('recipes', 'recipe_id', args.recipe_id);
      case 'mail_fact.type.delete': return drop('types', 'id', args.type_id);
      default: throw new Error(`unexpected ${method}`);
    }
  };
  const call = (async (method: string, args: Record<string, unknown>, opts?: { replay?: false }) => {
    calls.push(`${method}${opts?.replay === false ? ' once' : ''}`);
    if (fail?.undo && method.endsWith('.delete')) throw new Error('offline');
    if (method !== fail?.at) return act(method, args);
    if (fail.lost) act(method, args);
    throw new Error('the call failed');
  }) as unknown as FlowCall;
  return { call, made, calls };
};

describe('setting it up', () => {
  const plan = () => planOneWord(form(), known());

  it('switches the template on last, sends nothing twice, and draws the starts in the flow it came from', async () => {
    const { call, made, calls } = server();
    expect(await setUpOneWord(call, plan(), ask.dish_id)).toBe('mtpl_new');
    expect(calls).toEqual(['mail_fact.type.create once', 'mail_fact.template.create once', 'recipe.save once', 'triggers.create once',
      'dishes.create once', 'triggers.create once', 'mail_fact.template.update once']);
    expect(made.templates).toMatchObject([{ active: true }]);
    expect(made.triggers).toMatchObject([
      { dish_id: order.dish_id, after_dish_id: ask.dish_id, on: 'mail_fact.custom_answers_purchase_request', fields: ['answer'], where: { answer: 'approved' }, enabled: true },
      { dish_id: 'dsh_new_0', after_dish_id: ask.dish_id, where: { answer: 'rejected' } },
    ]);
    expect(made.dishes).toMatchObject([{ config_overlay: { message: 'The answer is “Rejected”.' } }]);
  });

  it('makes one notice for several answers, and none where none is asked for', async () => {
    const two = server();
    await setUpOneWord(two.call, planOneWord(form({ answers: [{ typed: 'Yes', start: 'notice' }, { typed: 'No', start: 'notice' }] }), known()));
    expect([two.made.recipes.length, two.made.dishes.length, two.made.triggers.length]).toEqual([1, 2, 2]);
    const none = server();
    await setUpOneWord(none.call, planOneWord(form({ answers: [{ typed: 'Yes', start: order.dish_id }, { typed: 'No', start: 'nothing' }] }), known()));
    expect([none.made.recipes.length, none.made.dishes.length, none.made.triggers.length]).toEqual([0, 0, 1]);
  });

  it.each(['mail_fact.template.create', 'recipe.save', 'dishes.create', 'triggers.create', 'mail_fact.template.update'].flatMap((at) => [[at, false], [at, true]] as const))(
    'takes back all of it when %s fails (its answer lost: %s)', async (at, lost) => {
      const { call, made } = server({ at, lost });
      const failed = await setUpOneWord(call, plan()).catch((err: unknown) => err);
      expect(failed).toBeInstanceOf(SetUpFailed);
      expect((failed as SetUpFailed).left).toBe(false);
      expect(Object.values(made).flat()).toEqual([]);
    });

  it('says when something is left, and touches nothing where the kind of email was refused', async () => {
    const offline = server({ at: 'triggers.create', undo: true });
    expect(await setUpOneWord(offline.call, plan()).catch((err: unknown) => err)).toMatchObject({ left: true });
    const refused = server({ at: 'mail_fact.type.create' });
    await expect(setUpOneWord(refused.call, plan())).rejects.toThrow('the call failed');
    expect(refused.calls).toEqual(['mail_fact.type.create once']);
  });
});

const shown = (over: Partial<OneWordPage> = {}): string => oneWordHtml({
  form: form(), known: { ...known(), offered: true, mailboxes: 1 }, ...over });

describe('the page', () => {
  it('chooses nothing for the owner, and the sentence follows what stands in the fields', () => {
    const html = shown({ form: emptyForm() });
    expect(html.match(/<option value="" disabled selected>Choose</g)).toHaveLength(2);
    expect(html).toContain('<q id="ow-sentence">Please reply with one word: Approved or Rejected.</q>');
    expect(sentenceFor({ ...emptyForm(), answers: [{ typed: ' Yes , Ok', start: '' }, { typed: ' ', start: '' }] })).toBe('Please reply with one word: Yes.');
    expect(sentenceFor({ ...emptyForm(), answers: [{ typed: '', start: '' }] })).toBe('');
  });

  it('puts a problem at its field, and everything it was given is escaped', () => {
    const html = shown({ problem: { text: 'Use “other” words <now>.', field: 'subject', href: '#data/mail_fact/templates/mtpl_old' },
      form: form({ who: '"><img src=x>' }) });
    expect(html).toMatch(/id="ow-subject"[^>]*aria-invalid="true" aria-describedby="ow-problem ow-subject-note"/);
    expect(html).toMatch(/id="ow-who"[^>]*aria-describedby="ow-who-note"/);
    expect(html).toContain('Use “other” words &lt;now&gt;. <a href="#data/mail_fact/templates/mtpl_old">Open it</a>');
    expect(html).not.toContain('<img src=x>');
    expect(shown({ problem: { text: 'Nothing was set up.' } })).toMatch(/<p id="ow-problem"[^>]*tabindex="-1">Nothing was set up\.<\/p>\s*<button class="eg-primary"/);
  });

  it('offers one to six answers, and says when no mailbox is read or the server is older', () => {
    const answers = (count: number) => shown({ form: form({ answers: Array.from({ length: count }, () => ({ typed: 'x', start: '' })) }) });
    expect(answers(1)).not.toContain('data-remove');
    expect(answers(1)).toContain('id="ow-add"');
    expect(answers(MAX_ANSWERS)).not.toContain('id="ow-add"');
    expect(shown({ known: { ...known(), offered: true, mailboxes: 0 } })).toContain('Recued reads no mailbox yet');
    expect(shown({ known: { ...known(), offered: false, mailboxes: 1 } })).toMatch(/Your server does not have this yet\./);
    expect(shown({ known: undefined, problem: { text: 'offline' } })).toContain('id="ow-retry"');
  });

  it('then says what each answer starts, where to change it, and what each request needs', () => {
    const plan = planOneWord(form(), known());
    const html = shown({ done: { plan, template_id: 'mtpl_new' }, flow: ask.dish_id });
    expect(html).toContain('Ready. Recued now reads the answers of ana@company.example.');
    expect(html).toMatch(/<dt>Approved<\/dt><dd>Starts “order”\.<\/dd><dt>Rejected<\/dt><dd>You get a notice in Recued\.<\/dd>/);
    expect(html).toContain('You are asked, and nothing starts until you choose.');
    expect(html).toContain('Each request needs “Purchase request” in its subject.');
    expect(html).toContain('href="#data/mail_fact/templates/mtpl_new"');
    expect(html).toContain('href="#automation/flow/dishes/dsh_ask">Back to the flow');
    expect(shown({ done: { plan: planOneWord(form({ anyone: true, ai: true }), known()), template_id: 'x' }, form: form({ ai: true }) }))
      .toMatch(/answers of everyone you send it to\.[\s\S]*AI reads it\. If it is not sure, you are asked\./);
  });

  it('has an address of its own, with the automation it was opened from', () => {
    expect([oneWordHref(), oneWordHref('dsh_ask')]).toEqual(['#automation/new/answers', '#automation/new/answers/dsh_ask']);
    expect([oneWordTarget(['new', 'answers']), oneWordTarget(['new', 'answers', 'dsh_ask'])]).toEqual([{ dish_id: undefined }, { dish_id: 'dsh_ask' }]);
    for (const other of [['new'], ['new', 'email'], ['flow', 'answers'], ['new', 'answers', 'a', 'b']]) expect(oneWordTarget(other)).toBeUndefined();
    expect(emailFields({ types: [], templates: [] }, 'dsh_ask')).toContain('href="#automation/new/answers/dsh_ask"');
  });
});
