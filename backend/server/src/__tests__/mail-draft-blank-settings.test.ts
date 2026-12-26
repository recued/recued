/** Save a draft through the recipe and its real approvals. No mail provider is involved. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { executionSourceContractId, RUN_QUESTION_ASK_KIND, type StepMeta } from '@recued/contracts';
import { createKernelAdapter } from '@recued/ingredients';
import { handleExecute } from '../execute-handler.js';
import { draftForChange } from '../mail-draft-service.js';
import { createMailDraftStore, type MailDraftStore } from '../storage/mail-drafts.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { closeComposedServers, composedServer } from './helpers/composed-server.js';
import { APP, CHAT, recipeOf } from './run-question-mail-fixture.js';

let server: Awaited<ReturnType<typeof composedServer>>;
let drafts: MailDraftStore;
let next = 0;
const principal = (meta?: StepMeta) => ({
  owner_id: 'local', contract_id: executionSourceContractId(meta?.execution_source ?? CHAT) ?? null, validate() {},
});
beforeAll(async () => {
  server = await composedServer();
  await server.storage.bootSigningIdentity();
  drafts = createMailDraftStore(server.storage.db!, createPreapprovalCodec(() => new Uint8Array(32).fill(17)));
  const deps = server.execution.executeDeps;
  deps.mailDraftForApproval = (id, revision, meta) => drafts.contentForUpdate(id, revision, principal(meta));
  deps.mailDraft = async (method, input, meta) => drafts[method](input, principal(meta));
}, 90_000);
afterAll(closeComposedServers);

const box = '{{config.extra}}';
const run = async (steps: unknown[], config: Record<string, unknown> = {}, first = 'run_each_step') => {
  const recipe = { ...recipeOf(steps, { extra: { label: 'Extra', type: 'text', optional: true } }), recipe_id: `draft-${++next}` };
  server.storage.recipeStore.register(recipe);
  const result = await handleExecute(server.execution.executeDeps, {
    recipe_id: recipe.recipe_id, config, trigger_source: 'chat', execution_source: CHAT,
  });
  const texts: string[] = [];
  for (let ask = server.asks()[0]; ask && texts.length < 5; ask = server.asks()[0]) {
    texts.push(ask.message.text);
    await server.answer(ask, ask.handler_kind === RUN_QUESTION_ASK_KIND ? first : 'approve');
  }
  const log = await server.storage.auditLog!.listByRecipe(recipe.recipe_id, 5);
  const failure = log.flatMap(row => row.errors ?? [])[0] ?? result.errors[0];
  const error = failure && typeof failure === 'object' && 'message' in failure ? failure.message : failure;
  return { texts, error };
};

it('saves an untitled draft with empty text, skips blank entries and still needs a recipient', async () => {
  const make = (key: string, to: string[]) => ({ id: 'make', op: 'core.mail.draft.create', args: {
    idempotency_key: key, content: { sender_mail_instance: 'work', to, subject: box, cc: [box], body_format: box },
  } });
  const saved = await run([make('start', [box, 'jo@example.org'])], {}, 'run_once');
  expect(saved.error).toBeUndefined();
  const id = (await drafts.list({}, principal())).drafts[0]!.draft_id;
  expect((await drafts.get({ draft_id: id }, principal())).content).toEqual({
    sender_mail_instance: 'work', to: ['jo@example.org'], subject: '', body: '', body_format: 'text',
  });
  expect((await run([make('nobody', [box])], { extra: null })).error).toMatch(/\bto\b|recipient/i);
});

const original = { sender_mail_instance: 'work', to: ['jo@example.org'], cc: ['mia@example.org'],
  bcc: ['ed@example.org'], subject: 'Schedule', body: '<b>Please review.</b>', body_format: 'html' };
const makeDraft = (content: Record<string, unknown> = original) => drafts.create({ idempotency_key: `save-${++next}`, content }, principal());
const update = (draft_id: string, content: Record<string, unknown> | string) => ({
  id: 'change', op: 'core.mail.draft.update', args: { draft_id, expected_revision: 1, content },
});

it.each(['run_once', 'run_each_step'])('keeps blank settings but names an omitted CC, with %s', async first => {
  for (const keepCC of [true, false]) {
    const { draft_id } = await makeDraft();
    const content = { sender_mail_instance: 'work', to: [box], ...(keepCC ? { cc: box } : {}), bcc: box,
      subject: box, body: 'Ready.', body_format: box };
    const { texts, error } = await run([update(draft_id, content)], {}, first);
    expect(error).toBeUndefined();
    expect(texts).toHaveLength(first === 'run_once' ? 1 : 2);
    for (const text of texts) {
      expect(text).toContain('Ready.');
      expect(text).toContain(keepCC ? 'Keeps: To, CC, BCC, Subject' : 'Keeps: To, BCC, Subject');
      expect(text).not.toMatch(/(?:Empty|Not set):/u);
      expect(text.split('\n').filter(line => line.startsWith('- Empties:'))).toEqual(
        keepCC ? [] : ['- Empties: CC (now: mia@example.org)']);
    }
    const { cc, ...rest } = original;
    const after = await drafts.get({ draft_id }, principal());
    expect(after.revision).toBe(2);
    expect(after.content).toEqual({
      ...rest, ...(keepCC ? { cc } : {}), body: 'Ready.', body_format: 'text',
    });
  }
});

it('keeps a trimmed blank body with its HTML format, a list and a whole reply preference', async () => {
  const before = await makeDraft({ ...original, attachments: ['file:report'], follow_up: { after_ms: 3_600_000 },
    reply_to: 'desk@example.org', in_reply_to: '<one@example.org>', references: ['<one@example.org>'],
    reconciliation_id: 'receipt-1', undo_send: true });
  const trimmed = '{{step.tidy}}';
  const { texts, error } = await run([{ id: 'tidy', transform: 'trim', input: box }, update(before.draft_id, {
    ...original, body: trimmed, body_format: 'text', attachments: [trimmed], follow_up: { after_ms: trimmed }, subject: 'Revised',
    sender_mail_instance: trimmed, reply_to: trimmed, in_reply_to: trimmed, references: [trimmed],
    reconciliation_id: trimmed, undo_send: trimmed,
  })], { extra: '   ' });
  expect(error).toBeUndefined();
  expect(texts).toHaveLength(2);
  for (const text of texts) expect(text).not.toMatch(/Empties|Empty:|Not set:|Please review|file:report/u);
  expect((await drafts.get({ draft_id: before.draft_id }, principal())).content).toEqual({ ...before.content, subject: 'Revised' });
});

it('uses each draft’s own recipient list in a single approval covering two changes', async () => {
  const rows = [await makeDraft(), await makeDraft({ ...original, to: ['other@example.org'] })];
  const { texts, error } = await run([
    { id: 'ids', transform: 'default', value: rows.map(row => row.draft_id) },
    { ...update('{{item}}', { sender_mail_instance: 'work', body: 'Ready.', to: box, bcc: box, subject: box }), foreach: '{{step.ids}}' },
  ], { extra: '' });
  expect(error).toBeUndefined();
  expect(texts).toHaveLength(2);
  expect(texts[1]).toContain('CC (now: mia@example.org)');
  expect(texts[1]).not.toContain('ed@example.org');
  for (const { draft_id, content } of rows) {
    const after = await drafts.get({ draft_id }, principal());
    expect(after.content.to).toEqual(content.to);
    expect(after.content.cc).toBeUndefined();
    expect(after.content.bcc).toEqual(content.bcc);
    expect(after.content.body).toBe('Ready.');
  }
});

it('uses a filled setting alongside the literal fields the recipe clears', async () => {
  const before = await makeDraft();
  const { texts, error } = await run([update(before.draft_id, { ...original, cc: [box], bcc: [], subject: '' })],
    { extra: 'desk@example.org' }, 'run_once');
  expect(error).toBeUndefined();
  expect(texts[0]).toMatch(/Empties: .*Subject.*BCC|Empties: .*BCC.*Subject/);
  expect(texts[0]).not.toContain('Keeps:');
  const { bcc, ...rest } = original;
  expect((await drafts.get({ draft_id: before.draft_id }, principal())).content).toEqual({
    ...rest, cc: ['desk@example.org'], subject: '',
  });
});

it('names a missing CC from another step and leaves the draft alone', async () => {
  const before = await makeDraft();
  const { error } = await run([{ id: 'found', transform: 'default', value: { other: 'x' } },
    update(before.draft_id, { ...original, cc: ['{{step.found.address}}'], subject: box })]);
  expect(error).toContain('CC');
  expect(await drafts.get({ draft_id: before.draft_id }, principal())).toEqual(before);
});

it.each(['run_once', 'run_each_step'])('names a CC lost from prebuilt content, fresh and cached, with %s', async first => {
  const { cc, ...rest } = original;
  const body = `For ${first}, keep {{config.literal}} in the message.`;
  const steps = [
    { id: 'person', transform: 'default', value: { name: 'Jo' } },
    { id: 'built', transform: 'default', value: { ...rest, cc: '{{step.person.copy}}', body: box } },
  ];
  for (let attempt = 0; attempt < 2; attempt++) {
    const { draft_id } = await makeDraft();
    const { texts, error } = await run([...steps, update(draft_id, '{{step.built}}')], { extra: body }, first);
    expect(error).toBeUndefined();
    expect(texts).toHaveLength(first === 'run_once' ? 1 : 2);
    for (const text of texts) expect(text).toContain(`Empties: CC (now: ${cc[0]})`);
    expect((await drafts.get({ draft_id }, principal())).content).toEqual({ ...rest, body });
  }
});

it('names a part lost from a reply check that an earlier step has put together, fresh and cached', async () => {
  const steps = [
    { id: 'person', transform: 'default', value: { name: 'Jo' } },
    { id: 'built', transform: 'default', value: { after_ms: 3_600_000, notify_on_reply: '{{step.person.copy}}' } },
  ];
  for (let attempt = 0; attempt < 2; attempt++) {
    const { draft_id } = await makeDraft({ ...original, follow_up: { after_ms: 7_200_000, notify_on_reply: true } });
    const { texts, error } = await run([...steps, update(draft_id, { ...original, follow_up: '{{step.built}}' })]);
    expect(error).toBeUndefined();
    expect(texts.at(-1)).toContain('Empties: Follow up notify on reply (now: true)');
    expect((await drafts.get({ draft_id }, principal())).content.follow_up).toEqual({ after_ms: 3_600_000 });
  }
});

it('names a removed CC at the step when its entire input is an earlier result', async () => {
  const { draft_id } = await makeDraft();
  const { cc, ...rest } = original;
  const body = 'An updated reply.';
  const { texts, error } = await run([
    { id: 'built', transform: 'default', value: update(draft_id, { ...rest, cc: box, body }).args },
    { id: 'change', ingredient: 'mail-draft-update', input: '{{step.built}}' },
  ]);
  expect(error).toBeUndefined();
  expect(texts).toHaveLength(2);
  expect(texts[1]).toContain(`Empties: CC (now: ${cc[0]})`);
  expect((await drafts.get({ draft_id }, principal())).content).toEqual({ ...rest, body });
});

it.each(['{{item}}', '{{item.change}}'])('refuses a change in a loop (%s) whose CC an earlier step did not find: no approval would name it', async input => {
  const before = await makeDraft();
  const args = update(before.draft_id, { ...original, cc: '{{step.person.copy}}', body: `Ready, ${input}.` }).args;
  await run([
    { id: 'person', transform: 'default', value: { name: 'Jo' } },
    { id: 'rows', transform: 'default', value: [input === '{{item}}' ? args : { change: args }] },
    { id: 'change', ingredient: 'mail-draft-update', foreach: '{{step.rows}}', input },
  ], {}, 'run_once');
  expect(await drafts.get({ draft_id: before.draft_id }, principal())).toEqual(before);
});

it('refuses a missing recipient when the trim of a filled setting was skipped', async () => {
  const before = await makeDraft();
  const { texts, error } = await run([
    { id: 'tidy', transform: 'trim', input: box, skip_when: '{{config.extra}} is_not_empty' },
    update(before.draft_id, { ...original, to: '{{step.tidy}}', body: 'Private.' }),
  ], { extra: 'new@example.org' });
  expect(error).toMatch(/\bto\b|recipient/i);
  for (const text of texts) expect(text).not.toContain('Keeps: To');
  expect(await drafts.get({ draft_id: before.draft_id }, principal())).toEqual(before);
});

it('refuses an unknown field even when its optional setting is blank', async () => {
  const before = await makeDraft();
  const { cc, ...rest } = original;
  const content = { ...rest, CC: box };
  for (const config of [{}, { extra: cc[0] }]) {
    const change = await run([update(before.draft_id, content)], config);
    expect(change.error).toBe('Invalid saved draft fields.');
    const make = await run([{ id: 'make', op: 'core.mail.draft.create', args: { idempotency_key: 'typo', content } }], config);
    expect(make.error).toBe(change.error);
  }
  expect(await drafts.get({ draft_id: before.draft_id }, principal())).toEqual(before);
});

it('refuses misspelled reply preferences in the same words with a blank or filled setting', async () => {
  const before = await makeDraft();
  for (const typo of [{ notify_on_replies: box }, { waiting_for: { recipient: box } }, { continue_task: { task_ref: { ID: box } } }]) {
    const content = { ...original, follow_up: { after_ms: 3_600_000, ...typo } };
    const filled = await run([update(before.draft_id, content)], { extra: 'yes' });
    expect(filled.error).toContain('Choose a reply check');
    expect((await run([update(before.draft_id, content)])).error).toBe(filled.error);
  }
  expect(await drafts.get({ draft_id: before.draft_id }, principal())).toEqual(before);
});

it('names every field removed from a reply, even the sixth', async () => {
  const { draft_id } = await makeDraft({ ...original, in_reply_to: '<one@example.org>', references: ['<one@example.org>'],
    reply_to: 'desk@example.org', attachments: ['file:report'] });
  const content = { sender_mail_instance: 'work', to: original.to, subject: box, body: 'Ready.' };
  const { texts, error } = await run([update(draft_id, content)]);
  expect(error).toBeUndefined();
  expect(texts).toHaveLength(2);
  for (const text of texts) {
    const line = text.split('\n').find(row => row.startsWith('- Empties:'));
    for (const name of ['CC', 'BCC', 'In reply to', 'References', 'Reply to', 'Attachments']) expect(line).toContain(name);
  }
  expect((await drafts.get({ draft_id }, principal())).content).toEqual({ ...content, subject: original.subject, body_format: 'text' });
});

it('refuses a keep list written by the recipe itself', async () => {
  const before = await makeDraft();
  const { cc, ...rest } = original;
  const change = update(before.draft_id, { ...rest, body: 'Ready.' });
  const { error } = await run([{ ...change, args: { ...change.args, keep: ['cc'] } }]);
  expect(error).toBe('Invalid saved draft fields.');
  expect(await drafts.get({ draft_id: before.draft_id }, principal())).toEqual(before);
});

it('leaves a draft without CC when the CC setting is blank and there was no CC to keep', async () => {
  const { cc, ...rest } = original;
  const { draft_id } = await makeDraft(rest);
  const { error } = await run([update(draft_id, { ...rest, cc: box, subject: 'Friday' })]);
  expect(error).toBeUndefined();
  const after = await drafts.get({ draft_id }, principal());
  expect(after.revision).toBe(2);
  expect(after.content).toEqual({ ...rest, subject: 'Friday' });
});

it('still requires To, Subject and Body when the recipe leaves them out of a change', async () => {
  const before = await makeDraft();
  for (const key of ['to', 'subject', 'body']) {
    const content: Record<string, unknown> = { ...original, cc: box };
    delete content[key];
    expect((await run([update(before.draft_id, content)])).error).toContain(key);
  }
  expect(await drafts.get({ draft_id: before.draft_id }, principal())).toEqual(before);
});

it('only keeps fields for an engine request at the right revision and returns no saved values', async () => {
  const { draft_id } = await makeDraft();
  const deps = server.execution.executeDeps;
  const kernel = createKernelAdapter({
    mailDraft: deps.mailDraft!,
    draftForChange: (input, meta) => draftForChange(input, meta, deps.mailDraftForApproval!).request,
  });
  const keep = ['to', 'cc', 'bcc', 'subject', 'sender_mail_instance'];
  const input = { draft_id, expected_revision: 1, content: { body: 'Ready.' }, keep };
  const call = { slug: 'mail-draft-update', risk_tier: 'write', input, output: {} };
  const stepMeta = { step_id: 'change', execution_source: CHAT, keep_draft_fields: keep };
  await expect(kernel(call)).rejects.toThrow('Invalid saved draft fields');
  await expect(kernel({ ...call, stepMeta: { ...stepMeta, execution_source: APP } })).rejects.toThrow('unavailable');
  await expect(kernel({ ...call, stepMeta, input: { ...input, keep: ['to'] } })).rejects.toThrow('changed after review');
  const result = await kernel({ ...call, stepMeta });
  const saved = await drafts.get({ draft_id }, principal());
  expect(saved.content).toEqual({ ...original, body: 'Ready.', body_format: 'text' });
  expect(result).toEqual({ ...saved, content: input.content, kept: keep });
  await expect(kernel({ ...call, stepMeta })).rejects.toThrow('draft changed');
  const replacement = { draft_id, expected_revision: 2, content: { ...original, cc: [] } };
  const whole = await kernel({ ...call, input: replacement });
  expect(whole).toEqual(await drafts.get({ draft_id }, principal()));
  expect(whole).toMatchObject({ revision: 3, content: { subject: original.subject } });
  expect(whole).not.toHaveProperty('content.cc');
});
