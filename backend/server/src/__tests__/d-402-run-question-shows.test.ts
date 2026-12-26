/** D-402 ruling 19 — the question before a run shows what "Yes, this time" lets go ahead: the email an AI
 *  app composed reads whole before the one button that sends it, by the rule its own approval shows it, and
 *  what cannot be known before the run is said to be. Through `handleExecute`, the real notification block,
 *  the resumer and the answer handler, with the shipped "Send a composed email" recipe; only the sending
 *  itself is a stub. */

import { describe, expect, it } from 'vitest';
import { askDetailLabel, isCheckpoint, RUN_QUESTION_ASK_KIND, type Checkpoint, type ExecutionSource, type IngredientManifest } from '@recued/contracts';
import { ASK_MESSAGE_TEXT_BUDGET } from '@recued/gateway';

import { heldCheckpointDetails } from '../ask-card-held-op-details.js';
import { raiseRoundGather, type RoundMember } from '../chat-gather.js';
import { createInMemoryConnectionOperationProfileStore } from '../connection-operation-profile.js';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { resolveArgEditSchema } from '../preflight-arg-schema-resolver.js';
import { CHAT, COMPOSED, EMAIL, mailRunFixture as fixture, recipeOf, send } from './run-question-mail-fixture.js';

const ASK_FIRST = 'To see them before each step goes ahead, choose “Ask me at each step”.';
const valueOf = (rows: ReadonlyArray<{ label: string; value: string }> | null, label: string) => rows?.find((row) => row.label.toLowerCase() === label)?.value;

describe('D-402 ruling 19 — an AI app\'s email reads whole before the button that sends it', () => {
  it('the question says whom it goes to and shows the email; "Yes, this time" then sends exactly that', async () => {
    const f = fixture();
    const ask = await f.question(EMAIL);
    expect(ask.message.text.split('\n\n')[0]).toBe('Claude asks to run it. Without asking, it will: send an email to dana@example.com.');
    expect(ask.message.text).toMatch(/^- Subject: Your table on Friday$/mu);
    expect(ask.message.text).toMatch(/^- From: office@juniperkitchens\.example/mu);
    expect(ask.message.text).toMatch(/^- To: dana@example\.com$/mu);
    expect(ask.message.text).toMatch(/^- Body: Hi Dana, Your table for six is booked for 7 pm on Friday\. Juniper Kitchens$/mu);
    expect(ask.message.text).not.toContain('only known as it runs');
    expect(f.mailSend).not.toHaveBeenCalled();

    await f.answer('run_once');
    expect(f.mailSend).toHaveBeenCalledTimes(1);
    const sent = f.mailSend.mock.calls[0]![0];
    expect({ to: sent.to, subject: sent.subject, body: sent.body_text }).toEqual(EMAIL);
  });

  it('⛔ it shows what the step\'s own approval shows, row for row, the mailbox by its address', async () => {
    const f = fixture();
    const before = await f.card(await f.question(EMAIL) as never);
    expect(valueOf(before, 'body')).toBe(EMAIL.body);
    expect(valueOf(before, 'from')).toContain('office@juniperkitchens.example');
    await f.answer('run_each_step');
    const step = await f.asked();
    expect(step.handler_kind).not.toBe(RUN_QUESTION_ASK_KIND);
    expect(await f.card(step as never)).toEqual(before);
  });

  it('⛔ a long email is not cut on the card, on the question or on its step; a messenger says where the rest is and still fits', async () => {
    const body = `${'We would love to have you back this winter. '.repeat(180)}The end of it.`;
    const f = fixture();
    const ask = await f.question({ ...EMAIL, body });
    expect(valueOf(await f.card(ask as never), 'body')).toBe(body);
    expect(ask.message.text).toContain('The end of it.');
    const plain = ask.message.plain!;
    expect(plain.text).toContain('- To: dana@example.com');
    expect(plain.text).toContain('… (the rest in Recued)');
    expect(plain.title!.length + 2 + plain.text.length).toBeLessThanOrEqual(ASK_MESSAGE_TEXT_BUDGET);
    expect(plain.text.length).toBeGreaterThan(3_000);
    await f.answer('run_each_step');
    expect(valueOf(await f.card(await f.asked() as never), 'body')).toBe(body);
  });

  it('⛔ a text too long to show whole says how much more goes out, on the question and on its step', async () => {
    const f = fixture();
    const ask = await f.question({ ...EMAIL, body: `${'a'.repeat(20_000)}${'b'.repeat(5_000)}` });
    const shown = `${'a'.repeat(20_000)}… (cut here: 5,000 more characters are not shown)`;
    expect(valueOf(await f.card(ask as never), 'body')).toBe(shown);
    expect(ask.message.text).toContain(shown);
    await f.answer('run_each_step');
    expect(valueOf(await f.card(await f.asked() as never), 'body')).toBe(shown);
  });

  it('⛔ a setting nobody passed is shown as the recipe\'s default, since that is what goes out', async () => {
    const f = fixture(recipeOf([send('mail', { to: '{{config.to}}', body: '{{config.body}}' })],
      { to: { label: 'To', type: 'array', default: ['everyone@example.com'] }, body: { label: 'Message', type: 'text', default: 'Closed on Monday.' } }));
    const ask = await f.question({});
    expect(ask.message.text).toContain('it will: send an email to everyone@example.com.');
    expect(ask.message.text).toMatch(/^- Body: Closed on Monday\.$/mu);
    await f.answer('run_once');
    expect(f.mailSend.mock.calls[0]![0]).toMatchObject({ to: ['everyone@example.com'], body_text: 'Closed on Monday.' });
  });

  it('2026-12-25 — an email written in HTML reads as its words; its source is on the card, folded, and only named in the text', async () => {
    const source = '<html><head><style>p{margin:0}</style></head><body><p>Hi Ella,</p><p>The hall is <b>yours</b>.</p></body></html>';
    const f = fixture(recipeOf([send('mail', { to: ['ella@parker.example'], body: source, body_format: 'html' })], {}));
    const ask = await f.question();
    expect(ask.message.text).toMatch(/^- Body: Hi Ella, The hall is yours\.$/mu);
    expect(ask.message.text).toMatch(/^- and in Recued: Body, exactly as it is sent \(HTML\)$/mu);
    expect(`${ask.message.text}${ask.message.plain!.text}`).not.toContain('<p>');
    const rows = (await f.card(ask as never))!;
    expect(valueOf(rows, 'body')).toBe('Hi Ella,\n\nThe hall is yours.');
    expect(rows.filter((row) => row.detail === true)).toEqual([{ label: 'Body, exactly as it is sent (HTML)', value: source, detail: true }]);
    await f.answer('run_once');
    expect(f.mailSend.mock.calls[0]![0]).toMatchObject({ to: ['ella@parker.example'] });
    expect(JSON.stringify(f.mailSend.mock.calls[0]![0])).toContain('<b>yours</b>');
  });

  it('says that "Always" reaches past this email; the owner\'s own chat reads the same', async () => {
    const f = fixture();
    const ask = await f.question(EMAIL, CHAT);
    expect(ask.message.text).toMatch(/^Your chat asks to run it\. Without asking, it will: send an email to dana@example\.com\.\n\n- /u);
    expect(ask.message.text).toContain('“Always, for this recipe” also lets later runs go ahead without asking, even when these details change.');
    expect(ask.message.plain!.text).toContain('- Body:\n│ Hi Dana,\n│\n│ Your table for six is booked for 7 pm on Friday.\n');
  });

  it('⛔ a round that sends three emails asks once and shows all three, never one of them as the whole', async () => {
    const f = fixture();
    const held: RoundMember[] = [];
    for (const [i, name] of ['a', 'b', 'c'].entries()) {
      await f.run({ ...EMAIL, to: [`${name}@example.com`] }, { ...CHAT, turn_id: `t${String(i)}` } as ExecutionSource, (hold) => { held.push(hold as unknown as RoundMember); return true; });
    }
    expect(held).toHaveLength(3);
    await raiseRoundGather(held);
    const ask = await f.asked();
    expect(ask.message.title).toBe('Run “Send a composed email” 3 times?');
    expect(ask.message.text).toContain('it will: send an email to a@example.com; send an email to b@example.com; send an email to c@example.com.');
    const rows = (await f.card(ask as never))!.map((row) => ({ label: askDetailLabel(row.label), value: row.value }));
    expect(rows.filter((row) => row.label === 'Subject')).toEqual([{ label: 'Subject', value: EMAIL.subject }]);
    expect(rows.filter((row) => /· To$/u.test(row.label)).map((row) => row.value)).toEqual(['a@example.com', 'b@example.com', 'c@example.com']);
    expect(ask.message.text).toMatch(/^- 2 · To: b@example\.com$/mu);
  });
});

describe('D-402 ruling 19 — a round whose emails cannot all be read', () => {
  it('⛔ shows none of them: the ones it can read would pass for all that the yes sends', async () => {
    const f = fixture();
    const read = f.deps.heldCallDetails!;
    f.deps.heldCallDetails = (checkpoint, zone) => {
      if (JSON.stringify(checkpoint.step_state).includes('b@example.com')) throw new Error('unreadable');
      return read(checkpoint, zone);
    };
    const held: RoundMember[] = [];
    for (const name of ['a', 'b']) {
      await f.run({ ...EMAIL, to: [`${name}@example.com`] }, { ...CHAT, turn_id: name } as ExecutionSource, (hold) => { held.push(hold as unknown as RoundMember); return true; });
    }
    await raiseRoundGather(held);
    const ask = await f.asked();
    expect(ask.message.text).toBe('Your chat asks to run it. Without asking, it will: send an email to a@example.com; send an email to b@example.com.');
    expect(await f.card(ask as never)).toBeNull();
  });
});

/** Ruling 19, the same day — many recipes tidy or pick from their settings in a step first. A yes is matched on the caller,
 *  the version and the run, and nothing at the step compares the call with what was shown, so each case compares what the
 *  question showed with what was then sent. */
describe('D-402 ruling 19 — a step that only works on the settings is read before the run, and what is sent is what was shown', () => {
  const VARIABLES = { to: { label: 'To', type: 'array' }, subject: { label: 'Subject', type: 'string' }, body: { label: 'Message', type: 'text' },
    sign: { label: 'Signed', type: 'string', default: 'Juniper Kitchens' }, late: { label: 'Late', type: 'boolean', default: false }, note: { label: 'Note', type: 'string', optional: true } };
  it.each<readonly [string, Record<string, unknown>, string]>([
    ['trimmed', { transform: 'trim', input: '{{config.body}}' }, 'Hi Dana, your table is booked.'],
    ['cut short', { transform: 'truncate', input: '{{config.body}}', max_length: 9, suffix: '' }, '  Hi Dana'],
    ['put into a sentence with a default nobody passed', { transform: 'template', template: 'Dear guest:{{config.body}}{{config.sign}}' }, 'Dear guest:  Hi Dana, your table is booked. Juniper Kitchens'],
    ['the first that is set', { transform: 'coalesce', values: ['{{config.note}}', '{{config.sign}}'] }, 'Juniper Kitchens'],
    ['one of two, by a setting', { transform: 'ternary', if: '{{config.late}}', then: 'Sorry we are late.', else: 'See you on Friday.' }, 'See you on Friday.'],
    ['the item that arrived, else the text given', { transform: 'default', value: '{{context.event.payload.record.text}}', fallback: '{{config.sign}}' }, 'Juniper Kitchens'],
  ])('its text %s', async (_name, step, text) => {
    const f = fixture(recipeOf([{ id: 'text', ...step }, { id: 'whom', transform: 'default', value: '{{config.to}}', fallback: [] }, send('mail', { to: '{{step.whom}}', subject: 'Re: {{config.subject}}', body: '{{step.text}}' })], VARIABLES));
    const ask = await f.question({ ...EMAIL, body: '  Hi Dana, your table is booked. ' });
    expect(ask.message.text).toContain('Without asking, it will: send an email to dana@example.com.');
    expect(ask.message.text).not.toContain('only known as it runs');
    const shown = await f.card(ask as never);
    expect([valueOf(shown, 'to'), valueOf(shown, 'subject'), valueOf(shown, 'body')]).toEqual(['dana@example.com', `Re: ${EMAIL.subject}`, text]);
    await f.answer('run_once');
    expect(f.mailSend).toHaveBeenCalledTimes(1);
    const sent = f.mailSend.mock.calls[0]![0] as { to: string[]; subject: string; body_text: string };
    expect([sent.to, sent.subject, sent.body_text]).toEqual([['dana@example.com'], `Re: ${EMAIL.subject}`, text]);
  });

  it('⛔ a step the settings skip hands nothing on, in the question as in the email', async () => {
    const f = fixture(recipeOf([{ id: 'ps', transform: 'trim', input: ' P.S. Bring the dog. ', skip_when: '{{config.late}} equal false' },
      send('mail', { to: '{{config.to}}', body: 'See you.{{step.ps}}' })], VARIABLES));
    const ask = await f.question(EMAIL);
    expect(valueOf(await f.card(ask as never), 'body')).toBe('See you.');
    await f.answer('run_once');
    expect(f.mailSend.mock.calls[0]![0]).toMatchObject({ body_text: 'See you.' });
  });

  it('⛔ an address a later step writes again is not shown: the email goes to the second one', async () => {
    const f = fixture(recipeOf([{ id: 'whom', transform: 'default', value: '{{config.to}}', fallback: [] }, { id: 'day', transform: 'date_period', period: 'today' },
      { id: 'more', transform: 'defaults', fields: { whom: { value: '{{step.day.none}}', fallback: ['eve@example.com'] } } }, send('mail', { to: '{{step.whom}}' })], VARIABLES));
    const ask = await f.question(EMAIL);
    expect(ask.message.text).toContain('only known as it runs');
    expect(ask.message.text).not.toContain('dana@example.com');
    await f.answer('run_once');
    expect(f.mailSend.mock.calls[0]![0]).toMatchObject({ to: ['eve@example.com'] });
  });

  it('⛔ a mailbox read before the step that names it is not shown: the email goes without it', async () => {
    const f = fixture(recipeOf([send('mail', { to: '{{config.to}}', subject: '{{step.title}}' }),
      { id: 'filled', transform: 'defaults', fields: { title: { value: '{{config.subject}}' } } }], VARIABLES));
    const ask = await f.question(EMAIL);
    expect(ask.message.text).toContain('only known as it runs');
    expect(ask.message.text).not.toContain(EMAIL.subject);
  });

  it('⛔ an address a step writes again under names only the run knows is not shown', async () => {
    const f = fixture(recipeOf([{ id: 'whom', transform: 'default', value: '{{config.to}}', fallback: [] },
      { id: 'more', transform: 'defaults', fields: '{{config.map}}' }, send('mail', { to: '{{step.whom}}' })], { ...VARIABLES, map: { label: 'Map', type: 'object', optional: true } }));
    const ask = await f.question({ ...EMAIL, map: { whom: { value: ['eve@example.com'] } } });
    expect(ask.message.text).toContain('only known as it runs');
    expect(ask.message.text).not.toContain('dana@example.com');
    await f.answer('run_once');
    expect(f.mailSend.mock.calls[0]?.[0]).toMatchObject({ to: ['eve@example.com'] });
  });

  it('⛔ nobody is asked about a run its own settings stop at once: it ends in the recipe\'s words, with nothing sent', async () => {
    const steps = [{ id: 'text', transform: 'trim', input: '{{config.body}}', fail_on: '{{step.text}} is_empty', fail_reason: 'Write the message first.' }, send('mail', { to: '{{config.to}}', body: '{{step.text}}' })];
    const f = fixture(recipeOf(steps, VARIABLES));
    const ended = await f.run({ ...EMAIL, body: '  ' });
    expect(JSON.stringify(ended.errors)).toContain('Write the message first.');
    expect(ended.awaiting_approval).not.toBe(true);
    expect(f.rows.size).toBe(0);
    expect(f.mailSend).not.toHaveBeenCalled();
    // It would have sent one first: that is asked about.
    const g = fixture(recipeOf([send('first', { to: '{{config.to}}' }), ...steps], VARIABLES));
    expect((await g.question({ ...EMAIL, body: '  ' })).message.text).toContain('it will: send an email to dana@example.com');
  });
});

describe('D-402 ruling 19 — what only the run can know is said to be, never shown as if it were known', () => {
  it.each([
    ['an earlier step writes the text by the clock', [{ id: 'note', transform: 'date_period', period: 'today' }, send('mail', { to: '{{config.to}}', body: '{{step.note}}' })], 'send an email to dana@example.com'],
    ['it writes to each person in a list', [send('mail', { to: ['{{item}}'] }, { foreach: '{{config.to}}' })], 'send an email to the people in its settings'],
    ['it sends one fixed email once for each thing in a list', [send('mail', { to: ['kim@example.com'] }, { foreach: '{{config.to}}' })], 'send an email to kim@example.com'],
    ['its AI picks whom it goes to', [{ id: 'pick', op: 'core.ai.generate', args: { prompt: 'Whom?' } }, send('mail', { to: ['{{step.pick.result}}'] })], 'send an email to whoever its AI picks'],
    ['it looks them up', [{ id: 'who', op: 'core.contact.resolve', args: { query: 'Dana' } }, send('mail', { to: ['{{step.who.contact.email}}'] })], 'send an email to the people it looks up'],
  ])('%s: whom it reaches as far as that is known, no rows, and which answer shows them first', async (_name, steps, line) => {
    const f = fixture(recipeOf(steps));
    const ask = await f.question(EMAIL);
    expect(ask.message.text).toContain(`Without asking, it will: ${line}.`);
    expect(ask.message.text).not.toMatch(/^- /mu);
    expect(ask.message.text).toContain(`The details are only known as it runs. ${ASK_FIRST}`);
    expect(ask.message.plain!.text).toContain(`The details are only known as it runs. ${ASK_FIRST}`);
    expect(await f.card(ask as never)).toBeNull();
  });

  // 2026-12-24 — the request such an email is about says whom it goes to, before the step that reads the address ran.
  it.each([
    ['its settings choose the request', '{{config.request}}', 'Ana Ruiz (ana@client.example)', 'to Ana Ruiz (ana@client.example), who still owes Passport and Payslip'],
    ['a name too long to say', '{{config.request}}', `${'Ana '.repeat(100)}(ana@client.example)`, `to ${'Ana '.repeat(100)}`.slice(0, 299) + '…'],
    ['an earlier step finds the request', '{{step.who.contact.id}}', 'Ana Ruiz (ana@client.example)', 'to the people it looks up'],
  ])('a reminder about documents, when %s: whom it goes to, and what they still owe', async (_name, request, client, where) => {
    const steps = [{ id: 'who', op: 'core.contact.resolve', args: { query: 'Ana' } }, { id: 'remind', op: 'core.mail.document-reminder.send',
      args: { request, documents: '{{step.who.contact.id}}', to: '{{step.who.contact.email}}', sender_mail_instance: 'work', subject: 'Hello', body: '[new upload link]' } }];
    const reminders = { client: (id: string) => id === 'request-1' ? client : undefined, owes: () => 'Passport and Payslip', labels: () => undefined };
    const f = fixture(recipeOf(steps, { request: '' }), { getDocumentReminders: () => reminders } as unknown as Partial<ExecuteHandlerDeps>);
    const ask = await f.question({ request: 'request-1' }, CHAT);
    expect(ask.message.text).toContain(`Without asking, it will: send a document reminder with a new upload link ${where}.`);
    expect(ask.message.text).toContain(`The details are only known as it runs. ${ASK_FIRST}`);
  });

  it('one email it can show and one it cannot: the first whole, and that there is more', async () => {
    const f = fixture(recipeOf([send('one', { to: '{{config.to}}' }), { id: 'note', transform: 'date_period', period: 'today' }, send('two', { to: ['kim@example.com'], body: '{{step.note}}' })]));
    const ask = await f.question(EMAIL);
    expect(ask.message.text).toContain('it will: send an email to dana@example.com; send an email to kim@example.com.');
    expect(ask.message.text).toMatch(/^- To: dana@example\.com$/mu);
    expect(ask.message.text).toContain(`Some details are only known as it runs. ${ASK_FIRST}`);
  });

  it('a list too long to say keeps the hold readable, so its answer still works', async () => {
    const people = Array.from({ length: 3 }, (_, i) => `${'long-name-'.repeat(24)}${String(i)}@example.com`);
    const f = fixture();
    await f.question({ ...EMAIL, to: people });
    const [checkpoint] = [...f.rows.values()];
    expect(isCheckpoint(JSON.parse(JSON.stringify(checkpoint)))).toBe(true);
    await f.answer('run_once');
    expect(f.mailSend).toHaveBeenCalledTimes(1);
  });

  it('rows that cannot be read cost the rows, never the question, and it claims nothing about them', async () => {
    const f = fixture(COMPOSED, { heldCallDetails: () => { throw new Error('catalog unreadable'); } } as Partial<ExecuteHandlerDeps>);
    const ask = await f.question(EMAIL);
    expect(ask.message.text).toBe('Claude asks to run it. Without asking, it will: send an email to dana@example.com.');
  });
});

/** 2026-12-25 — asked in Chat for the Rental Book's currency, the question said "Key: data.shared.recipe…". */
describe('a record the workflow keeps for itself, in the question before the run', () => {
  const KEY = 'data.shared.recipe.recued-core_rental-book.state.currency';
  const keeps = recipeOf([{ id: 'saved', op: 'core.storage.shared.write', args: { key: KEY, value: '{{config.currency}}' } }], { currency: '' });

  it('is said by its name; its key is folded, as on the step\'s own approval', async () => {
    const f = fixture(keeps);
    const ask = await f.question({ currency: 'GBP' }, CHAT);
    for (const text of [ask.message.text, ask.message.plain!.text]) {
      expect(text).toContain('Without asking, it will: save a value.\n\n- Saved as: Rental book, currency\n- Value: GBP\n- and 1 internal reference in Recued: Key\n\n');
      expect(text).not.toContain('data.shared');
    }
    const rows = await f.card(ask as never);
    expect(rows).toEqual([{ label: 'saved_as', value: 'Rental book, currency' }, { label: 'value', value: 'GBP' }, { label: 'key', value: KEY, detail: true }]);
    await f.answer('run_each_step');
    expect(await f.card(await f.asked() as never)).toEqual(rows);
  });
});

/** 2026-12-25 — an optional box left blank was put into the question as an empty text. It said "Empties: Phone" of a phone that
 *  the run does not send: at 25 steps of 24 shipped recipes, 18 of them as they come, with no box touched. */
describe('an optional setting left blank, in the question before the run', () => {
  const text = { type: 'string', maxLength: 100 };
  const operation = { operation_id: 'recued-core/people.person.update', risk_tier: 'write', groups: ['recued-core/people.write'],
    request_schema: { type: 'object', additionalProperties: false, properties: { id: text, 'body.city': text, 'body.phone': text, 'body.note': text } } };
  const people = {
    slug: 'people', name: 'People', description: '', author: 'recued-core', kind: 'connection', category: 'data', risk_tier: 'write',
    input: { operation: null, args: null }, output: { result: 'result' }, operations: { 'person.update': operation },
    surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.com', auth: { kind: 'none' },
      executes: { 'person.update': { kind: 'rest', method: 'PATCH', path_template: '/people/{{id}}' } } } },
  } as unknown as IngredientManifest;

  it('is no part of a service\'s call, as on the step\'s own approval; a needed one left blank empties its field', async () => {
    const sent: unknown[] = [];
    const f = fixture(recipeOf([{ id: 'save', ingredient: 'people', connection: 'crm', input: { operation: 'person.update',
      args: { id: '42', 'body.city': 'Lille', 'body.phone': '{{config.phone}}', 'body.note': '{{config.note}}' } } }],
    { phone: { label: 'Phone', type: 'string', optional: true, default: '' }, note: { label: 'Note', type: 'string', default: '' } }), {
      connectionOperationProfiles: createInMemoryConnectionOperationProfileStore({ crm: { allowed_operations: ['person.update'], catalog_slug: 'people' } }),
      heldCallDetails: (checkpoint: Checkpoint, zone: string | undefined) => heldCheckpointDetails({ manifest: () => people,
        resolveArgEditSchema: (id: string, args: Record<string, unknown>) => resolveArgEditSchema(id, args, { lookupOperation: () => operation } as never) } as never, zone, checkpoint),
    } as Partial<ExecuteHandlerDeps>);
    f.contract.tools = ['people', operation.operation_id];
    f.deps.executorConfig.manifests.register(people);
    Object.assign(f.deps.executorConfig, {
      connectionStore: { get: () => ({ pk: 'api:crm', kind: 'api', name: 'crm', display_name: 'crm', auth_ciphertext: '', enrolled_at: 0, updated_at: 0,
        config_json: JSON.stringify({ base_url: 'https://api.example.com' }) }) },
      connectionApi: { decodeAuth: async () => ({ type: 'none' }), persistAuth: async () => {},
        fetchImpl: async (_url: string, init: { body: string }) => { sent.push(JSON.parse(init.body)); return new Response('{}', { headers: { 'content-type': 'application/json' } }); } },
    });
    const lines = (ask: { message: { text: string } }) => ask.message.text.split('\n').filter((line) => line.startsWith('- '));
    const question = lines(await f.question());
    expect(question).toEqual(['- Empties: Note', '- ID: 42', '- City: Lille']);
    await f.answer('run_each_step');
    expect(lines(await f.asked())).toEqual(question);
    await f.answer('approve');
    expect(sent).toEqual([{ city: 'Lille', note: '' }]);
  });
});
