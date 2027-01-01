/** D-444 — "An email is read" in "+ Add a step": what the form offers, the rule a choice makes, what is reviewed and
 *  sent, and how the flow shows it. The form on the page: `e2e/automation-flow.spec.ts`. The notice as it runs:
 *  `backend/server/src/__tests__/d-444-email-notice-live.test.ts`. */
import { describe, expect, it } from 'vitest';
import type { Dish, EventTrigger, MailFactTypeSpec } from '@recued/contracts';
import { validateRecipe } from '@recued/recipes';
import { safeNotifyLink } from '../../notify-toasts.js';
import { noticeChange, noticeRecipe, type FlowChange } from '../flow-changes.js';
import { emailBranchChange, emailFields, emailKindNote, emailStart, emailUnfollowChange, emailValueField, emailWhenField,
  offersEmailStep } from '../flow-email-step.js';
import { readFlowSource, type FlowCall, type FlowSource, type FlowStep, type MailKinds } from '../flow-model.js';
import { plannedFlow } from '../flow-plan.js';
import { startStep } from '../flow-starts.js';
import { stepTools } from '../flow-tools.js';

const GATE = {
  id: 'custom_gate_answer', name: 'Answer at the gate', description: 'Whether we may come in.',
  variables: [{ name: 'pass', kind: 'id', required: true }, { name: 'answer', kind: 'boolean', required: true },
    { name: 'mood', kind: 'enum', required: false, values: ['very_good', 'bad'] }, { name: 'day', kind: 'date', required: false }],
  states: [], notices: [], identity: [['pass']],
} as unknown as MailFactTypeSpec;
const template = { template_id: 'mtpl_1', name: 'Gate answers', type: GATE.id, active: true };
const kinds: MailKinds = { types: [GATE], templates: [template] };
const PATTERN = 'data.mail_fact.custom_gate_answer.thing.*';

const dish = (name: string, enabled = true): Dish => ({
  dish_id: `dsh_${name}`, recipe_id: name, publisher_id: 'local', name: name[0]!.toUpperCase() + name.slice(1),
  is_default: true, config_overlay: {}, enabled, created_at: 1,
});
const ask = dish('ask');
const open = dish('open');
const note = dish('note');
const rule = (over: Partial<EventTrigger> = {}): EventTrigger => ({
  trigger_id: 'evt_yes', recipe_id: open.recipe_id, dish_id: open.dish_id, publisher_id: 'local', origin: 'user', enabled: true,
  created_at: 1, last_fired_at: null, last_error: null, pattern: PATTERN, filter: { 'record.answer': true }, fields: ['answer'], ...over,
});
const flow = (triggers: EventTrigger[] = [], at: Dish = ask, dishes = [ask, open, note]): FlowSource => ({
  target: { section: 'dishes', id: at.dish_id }, dish: at, name: at.name, recipeId: at.recipe_id, dishes, enabled: true,
  schedules: [], triggers, timers: [], warnings: [], limits: { email_steps: true }, mail: kinds,
});

/** A server that holds the rules, and keeps what it was sent. */
const server = (triggers: EventTrigger[] = [], dishes = [ask, open, note]) => {
  const sent: Array<[string, Record<string, unknown>]> = [];
  const call = (async (method: string, args: Record<string, unknown>) => {
    if (method === 'dishes.list') return { dishes, automation_limits: { email_steps: true } };
    if (method === 'triggers.list') return { triggers };
    if (method === 'mail_fact.type.list') return { types: kinds.types };
    if (method === 'mail_fact.template.list') return { templates: kinds.templates };
    if (method === 'schedules.list') return { schedules: [] };
    if (method === 'auto_run.list') return { entries: [] };
    if (method === 'recipe.get') return { recipe: { recipe: { recipe_id: args.recipe_id, metadata: { name: args.recipe_id }, steps: [] } } };
    if (method === 'dishes.conflicts') return { automations: [] };
    sent.push([method, args]);
    if (method === 'recipe.save') return { saved: true, name: 'Saved', recipe_id: (args.recipe as { recipe_id: string }).recipe_id };
    if (method === 'dishes.create') return { dish: { ...dish('made'), ...args } };
    if (method === 'triggers.update') return { trigger: { ...triggers.find(row => row.trigger_id === args.trigger_id)!, ...args } };
    return { trigger: { ...rule(), trigger_id: 'evt_new', dish_id: args.dish_id, after_dish_ids: [args.after_dish_id] } };
  }) as unknown as FlowCall;
  return { call, sent };
};
const yes = () => emailStart(kinds, GATE.id, 'answer', 'true');

describe('the form', () => {
  it('names the owner’s kinds first and chooses nothing for them', () => {
    const html = emailFields(kinds);
    expect(html.indexOf('Answer at the gate')).toBeLessThan(html.indexOf('Kinds Recued knows'));
    expect(html).toContain('href="#data/mail_fact"');
    expect(html).not.toContain('You have not made a kind');
    expect(emailFields({ types: [], templates: [] })).toContain('You have not made a kind of email yet.');
    // "Always" is a choice like the others: left alone, a yes and a no would both start it.
    for (const field of [html, emailWhenField(kinds, GATE.id), emailValueField(kinds, GATE.id, 'answer')]) {
      expect(field.match(/<option[^>]* selected[^>]*>/g)).toEqual(['<option value="" selected disabled>']);
      expect(field).toMatch(/<(?:select|input) name="\w+"[^>]* required/);
    }
  });

  it('offers what the kind can compare, each with the way to say it', () => {
    const when = [...emailWhenField(kinds, GATE.id).matchAll(/<option value="([^"]+)">([^<]+)</g)].map(([, value, label]) => [value, label]);
    expect(when).toEqual(expect.arrayContaining([['*', 'Always: any such email'], ['pass', 'Pass'], ['answer', 'Answer'], ['mood', 'Mood'],
      ['day', 'Day'], ['complete', 'Every required value was read']]));
    const value = (variable: string) => emailValueField(kinds, GATE.id, variable);
    expect(value('answer')).toMatch(/value="true">Yes<.*value="false">No</);
    expect(value('complete')).toMatch(/value="true">Yes<.*value="false">No</);
    expect(value('mood')).toMatch(/value="very_good">Very good<.*value="bad">Bad</);
    expect(value('pass')).toContain('type="text"');
    expect(value('day')).toContain('type="date"');
    expect(value('*')).toBe('');
  });

  it('says when no template reads the kind: the step would wait for ever', () => {
    expect(emailKindNote(kinds, GATE.id)).toBe('Whether we may come in.');
    for (const templates of [[], [{ ...template, active: false }], [{ ...template, type: 'shipment' }]]) {
      expect(emailKindNote({ types: [GATE], templates }, GATE.id)).toMatch(/^Whether we may come in\. No template reads this kind now/);
    }
    // Recued reads its own kinds from markup too.
    expect(emailKindNote({ types: [], templates: [] }, 'shipment')).not.toMatch(/No template/);
  });

  it('is offered only by a server that keeps whose flow it is', () => {
    expect(offersEmailStep(flow())).toBe(true);
    expect(offersEmailStep({ ...flow(), limits: { booking_days: true, draft_only: true } })).toBe(false);
    expect(offersEmailStep({ ...flow(), limits: undefined })).toBe(false);
  });
});

describe('the rule a choice makes', () => {
  it('watches the value it compares, so it starts when the answer becomes yes', () => {
    expect(yes()).toEqual({
      args: { on: 'mail_fact.custom_gate_answer', fields: ['answer'], where: { answer: true } },
      pattern: PATTERN, filter: { 'record.answer': true }, fields: ['answer'],
      kind: 'Answer at the gate', words: 'an answer at the gate read from mail, when answer becomes yes',
    });
  });

  it('starts on every email when told so, and on one that could not be read in full', () => {
    expect(emailStart(kinds, GATE.id, '*', '').args).toEqual({ on: 'mail_fact.custom_gate_answer' });
    // What is missing is no value that changes: nothing to watch.
    const missing = emailStart(kinds, GATE.id, 'complete', 'false');
    expect(missing.args).toEqual({ on: 'mail_fact.custom_gate_answer', where: { complete: false } });
    expect(missing.words).toBe('an answer at the gate read from mail, on every change, only when a value is missing');
  });

  it('is not made from half a choice', () => {
    expect(() => emailStart(kinds, '', '*', '')).toThrow('Choose a kind of email.');
    expect(() => emailStart(kinds, 'custom_gone', '*', '')).toThrow('Choose a kind of email.');
    expect(() => emailStart(kinds, GATE.id, '', '')).toThrow('Choose when it starts.');
    expect(() => emailStart(kinds, GATE.id, 'answer', '')).toThrow('Choose yes or no.');
    expect(() => emailStart(kinds, GATE.id, 'pass', ' ')).toThrow('Say which pass it must be.');
  });
});

describe('starting another automation', () => {
  it('says what starts it and what counts, then adds one rule in this flow', async () => {
    const { call, sent } = server();
    const change = emailBranchChange(call, flow(), open, yes());
    expect(change.lines).toEqual([
      '“Open” starts on an answer at the gate read from mail, when answer becomes yes.',
      'Any such email starts it, whether or not “Ask” ran before.',
      'It receives what was read from the email. It uses its own settings and approval checks.',
      'What you let it do without asking still asks you when Recued cannot confirm who sent the email.',
    ]);
    expect(sent).toEqual([]);
    await change.apply();
    expect(sent).toEqual([['triggers.create', { recipe_id: 'open', publisher_id: 'local', dish_id: 'dsh_open', after_dish_id: 'dsh_ask',
      on: 'mail_fact.custom_gate_answer', fields: ['answer'], where: { answer: true }, enabled: true }]]);
  });

  it('shows the rule it already has instead of a second one that would start it twice', async () => {
    // Made on its own page, and wider: on every change while the answer is yes.
    const wider = rule({ fields: undefined, after_dish_ids: ['dsh_note'] });
    const { call, sent } = server([wider]);
    const change = emailBranchChange(call, flow([wider]), open, yes());
    expect(change.confirm).toBe('Show it here');
    expect(change.lines).toEqual(['“Open” already starts on such an email: an answer at the gate read from mail, on every change, only when answer is yes.',
      'The rule stays as it is. This flow shows it too.']);
    await change.apply();
    expect(sent).toEqual([['triggers.update', { trigger_id: 'evt_yes', after_dish_ids: ['dsh_note', 'dsh_ask'] }]]);
    expect(emailBranchChange(call, flow([{ ...wider, enabled: false }]), open, yes()).lines.at(-1)).toMatch(/paused/);
  });

  it('refuses what this flow shows already, and a rule that would include one it has', () => {
    const shown = rule({ after_dish_ids: ['dsh_ask'] });
    expect(() => emailBranchChange(server().call, flow([shown]), open, yes())).toThrow(/this flow shows it/);
    expect(() => emailBranchChange(server().call, flow([rule()]), open, emailStart(kinds, GATE.id, '*', '')))
      .toThrow(/some of these emails: an answer at the gate read from mail, when answer becomes yes\. With a second start it would run twice/);
    // The no is another start, and so is another automation's yes.
    expect(emailBranchChange(server().call, flow([shown]), open, emailStart(kinds, GATE.id, 'answer', 'false')).confirm).toBe('Add this start');
    expect(emailBranchChange(server().call, flow([shown]), note, yes()).confirm).toBe('Add this start');
  });

  it('stops when the rules changed since they were reviewed', async () => {
    const { call, sent } = server([rule()]);
    await expect(emailBranchChange(call, flow(), open, yes()).apply()).rejects.toThrow(/flow changed/);
    const gone = server();
    await expect(emailBranchChange(gone.call, flow([rule()]), open, yes()).apply()).rejects.toThrow(/flow changed/);
    expect([...sent, ...gone.sent]).toEqual([]);
  });
});

describe('a notice or a reminder', () => {
  const made = async (change: FlowChange, sent: Array<[string, Record<string, unknown>]>) => {
    await change.apply();
    return Object.fromEntries(sent);
  };

  it('is started by the email, and says which one it was', async () => {
    const { call, sent } = server();
    const change = noticeChange(call, flow(), yes(), 'Let them in.', 0);
    expect(change.lines).toEqual(expect.arrayContaining(['It comes with an answer at the gate read from mail, when answer becomes yes.',
      'Let them in.', 'The subject of the email is added, with a link to the email.']));
    const writes = await made(change, sent);
    expect(writes['triggers.create']).toMatchObject({ after_dish_id: 'dsh_ask', on: 'mail_fact.custom_gate_answer', fields: ['answer'], where: { answer: true } });
    expect(writes['triggers.create']).not.toHaveProperty('pattern');
    expect(writes['dishes.create']).toMatchObject({ name: 'Notification · Ask · Answer at the gate', config_overlay: { message: 'Let them in.' } });
    expect(JSON.stringify(writes['recipe.save'])).not.toContain('Let them in');
  });

  it.each([[0], [30]])('is a recipe without a fault, delay %i', minutes => {
    for (const email of [false, true]) {
      expect(validateRecipe(noticeRecipe('flow-62efb8e7-334d-4032-87bf-d590e1f0018f', minutes, email)).issues
        // Tags are for the marketplace, and this one stays here.
        .filter(({ severity, code }) => severity !== 'info' && code !== 'tags_missing')).toEqual([]);
    }
  });

  it('links to an email the app opens', () => {
    const address = ['work', 'INBOX:42/<a@example.test>'].map(encodeURIComponent).join('/');
    expect(safeNotifyLink(`#data/mail/record/${address}`)).toBe(`#data/mail/record/${address}`);
    expect(safeNotifyLink('#data/mail/record/work')).toBeUndefined();
    expect(safeNotifyLink('#data/mail/record/work/1/../../settings')).toBeUndefined();
  });

  it('after a run stays as it was', async () => {
    const { call, sent } = server();
    const writes = await made(noticeChange(call, flow(), 'failed', 'Check it.', 0), sent);
    expect(writes['triggers.create']).toMatchObject({ pattern: 'run.ask.dsh_ask.failed' });
    expect(JSON.stringify(writes['recipe.save'])).not.toContain('mail');
  });
});

describe('the flow', () => {
  const group = (source: FlowSource): FlowStep | undefined => plannedFlow(source).steps.find(step => step.title === 'When an email is read' && step.role === 'connections');

  it('shows what comes after the answer, beside what follows the run', () => {
    const shown = rule({ after_dish_ids: ['dsh_ask'] });
    const after = rule({ trigger_id: 'evt_note', recipe_id: 'note', dish_id: 'dsh_note', pattern: 'run.open.dsh_open.completed', filter: undefined, fields: undefined });
    const source = flow([shown, after]);
    expect(group(source)?.paths).toMatchObject([{ title: 'Open', tag: 'By email', follows: 'evt_yes',
      text: 'An answer at the gate read from mail, when answer becomes yes', paths: [{ title: 'Note', tag: 'On success' }] }]);
    expect(stepTools(source, false, group(source)!.paths![0]!)).toContain('Take out of this flow');
    // It follows Ask, not Note: Note's own flow has nothing of it.
    expect(group(flow([shown, after], note))).toBeUndefined();
    expect(group(flow([rule()]))).toBeUndefined();
  });

  it('shows a paused one as off, and an answer that comes back to the start only once', () => {
    const paused = [rule({ after_dish_ids: ['dsh_ask'], enabled: false }), rule({ after_dish_ids: ['dsh_ask'] })];
    expect(group(flow([paused[0]!]))?.paths).toMatchObject([{ tag: 'Off', text: expect.stringMatching(/^Paused · An answer/) }]);
    expect(group(flow([paused[1]!], ask, [ask, { ...open, enabled: false }, note]))?.paths).toMatchObject([{ tag: 'Off' }]);
    const back = rule({ trigger_id: 'evt_back', recipe_id: 'ask', dish_id: 'dsh_ask', after_dish_ids: ['dsh_open'] });
    const [first] = group(flow([paused[1]!, back]))!.paths!;
    expect(first!.paths).toMatchObject([{ title: 'Ask', text: 'This returns to an earlier automation.' }]);
    expect(first!.paths![0]).not.toHaveProperty('paths');
    // Taken out where it stands: in the flow of Open.
    expect(first!.paths![0]).not.toHaveProperty('follows');
  });

  it('of the automation that starts leads back to the one that asked', () => {
    const start = startStep(flow([rule({ after_dish_ids: ['dsh_ask', 'dsh_deleted'] })], open));
    expect(start).toMatchObject({ title: 'When an email is read', text: 'An answer at the gate read from mail, when answer becomes yes' });
    expect(start.links?.map(({ label, href }) => [label, href])).toEqual([
      ['Rule settings', '#automation/triggers/evt_yes'], ['View “Ask”', '#automation/flow/dishes/dsh_ask']]);
  });

  it('stops showing it without touching the rule', async () => {
    const shown = rule({ after_dish_ids: ['dsh_ask', 'dsh_note'] });
    const { call, sent } = server([shown]);
    const change = emailUnfollowChange(call, flow([shown]), 'evt_yes');
    expect(change.lines[0]).toBe('“Open” still starts on an answer at the gate read from mail, when answer becomes yes.');
    await change.apply();
    expect(sent).toEqual([['triggers.update', { trigger_id: 'evt_yes', after_dish_ids: ['dsh_note'] }]]);
    expect(() => emailUnfollowChange(call, flow([rule()]), 'evt_yes')).toThrow(/flow changed/);
  });

  it('reads the kinds only for a rule on an email, and does without them when it cannot', async () => {
    const asked: string[] = [];
    const read = async (triggers: EventTrigger[], fail = false) => {
      const { call } = server(triggers);
      asked.length = 0;
      return readFlowSource({ section: 'dishes', id: 'dsh_ask' }, (async (method: string, args: never) => {
        asked.push(method);
        if (fail && method === 'mail_fact.type.list') throw new Error('gone');
        return (call as unknown as (m: string, a: never) => Promise<unknown>)(method, args);
      }) as unknown as FlowCall);
    };
    await read([rule({ pattern: 'data.mail.**', filter: undefined, fields: undefined, dish_id: 'dsh_ask' })]);
    expect(asked).not.toContain('mail_fact.type.list');
    const shown = rule({ after_dish_ids: ['dsh_ask'] });
    expect((await read([shown]))?.mail).toEqual(kinds);
    const without = (await read([shown], true))!;
    expect(without.warnings).toEqual([]);
    expect(group(without)?.paths?.[0]?.text).toBe('A gate answer read from mail, when answer becomes yes');
  });
});
