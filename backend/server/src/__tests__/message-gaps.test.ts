/** D-429 §3.2 — real admission, ask, answer and resume. Only the model and the mail transport are local fakes. */
import { describe, expect, it, vi } from 'vitest';
import type { ExecutionSource, IngredientManifest } from '@recued/contracts';
import { RUN_INGREDIENT_RECIPE } from '../run-ingredient-recipe.js';
import { handleExecute } from '../execute-handler.js';
import { triggerPreapprovalRecipeSha256 } from '../trigger-preapproval-rpc.js';
import { APP, CHAT, EMAIL, mailRunFixture, recipeOf, send } from './run-question-mail-fixture.js';

const draft = vi.hoisted(() => vi.fn());
vi.mock('@recued/llm', async (original) => ({ ...await original<typeof import('@recued/llm')>(), executeLLM: draft }));

const owner: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner-1', client_token_id: 'web' };
const schedule: ExecutionSource = { channel: 'schedule', actor: 'system', source_recipe: 'write-to-people', schedule_id: 'morning', cron: '0 8 * * *' };
const body = 'See you then,\n[Owner]';
const write = { id: 'write', ingredient: 'ai-summarize', input: { 'llm.data': 'Sign off. Never write [Your Name].' } };
const withDraft = (steps: unknown[], result: unknown) => {
  const recipe = recipeOf([write, ...steps], {});
  const f = mailRunFixture(recipe);
  f.deps.executorConfig.manifests.register({ slug: 'ai-summarize', name: 'ai-summarize', description: 'Draft', author: 'recued-core',
    kind: 'ai', risk_tier: 'read', version: 1, category: 'ai', input: {}, output: { result: 'result' } } as unknown as IngredientManifest);
  Object.assign(f.deps.executorConfig, { llmConfig: { slot_1: { provider: 'openai', model: 'gpt-4.1-mini' } } });
  draft.mockResolvedValue({ result });
  return { ...f, recipe };
};

describe('An unfinished message', () => {
  it.each([CHAT, APP])('a $channel call asks once and the owner can send it just as it stands', async (source) => {
    const f = mailRunFixture();
    const held = await f.run({ ...EMAIL, body }, source);
    expect(held.awaiting_approval, JSON.stringify(held.errors)).toBe(true);
    const ask = await f.asked();
    expect(ask.handler_kind).toBe('gateway.preflight');
    expect((await f.card(ask as never))?.[0]).toMatchObject({ label: 'Still to fill in', value: '[Owner]' });
    expect(ask.message.text).toContain('Still to fill in: [Owner]');
    expect(f.mailSend).not.toHaveBeenCalled();
    await f.answer('approve');
    expect(f.mailSend).toHaveBeenCalledTimes(1);
    expect(f.mailSend.mock.calls[0]![0].body_text).toBe(body);
    expect(await f.asked()).toBeUndefined();
  });

  it('a connected AI calling the send ingredient directly cannot pre-approve a gap', async () => {
    const f = mailRunFixture(RUN_INGREDIENT_RECIPE, { heldCallDetails: undefined });
    const held = await f.run({ ingredient_slug: 'mail-send', input: { ...EMAIL, body, sender_mail_instance: 'work' } }, APP);
    expect(held.awaiting_approval, JSON.stringify(held.errors)).toBe(true);
    expect((await f.card(await f.asked() as never))?.[0]?.value).toBe('[Owner]');
    expect((await f.asked()).message.text).toContain('Still to fill in: [Owner]');
    expect([...f.rows.values()][0]?.preflight_context?.authorization_provenance?.lift_reason).toBe('message_gap');
    expect(f.mailSend).not.toHaveBeenCalled();
  });

  it('the owner’s own setting goes straight through', async () => {
    const f = mailRunFixture();
    await handleExecute(f.deps, { recipe_id: 'send-composed-mail', trigger_source: 'manual', execution_source: owner, config: { ...EMAIL, body } });
    expect(f.mailSend).toHaveBeenCalledTimes(1);
  });

  it('the owner runs an AI step. A fixed prefix and an instruction in its prompt differ', async () => {
    const f = withDraft([send('send', { to: EMAIL.to, body: '[Weekly report] {{step.write.result}}' })], body + ' [Your Name]');
    const held = await handleExecute(f.deps, { recipe_id: f.recipe.recipe_id, trigger_source: 'manual', execution_source: owner });
    expect(held.awaiting_approval, JSON.stringify(held.errors)).toBe(true);
    expect((await f.card(await f.asked() as never))?.[0]).toMatchObject({ label: 'Still to fill in', value: '[Owner], [Your Name]' });
    expect(f.mailSend).not.toHaveBeenCalled();
    await f.answer('approve');
    expect(f.mailSend).toHaveBeenCalledTimes(1);
  });

  it('shows what remains after the owner fills in one field, then sends the edited call once', async () => {
    const f = mailRunFixture();
    await f.run({ ...EMAIL, subject: 'Coming on [Date]', body }, APP);
    const ask = await f.asked();
    const held = [...f.rows.values()][0]!;
    expect(held.preflight_context?.authorization_provenance?.lift_reason).toBe('message_gap');
    expect(held.preflight_context?.trigger_preapproval).toBeUndefined();
    held.arg_overrides = { subject: 'Friday' };
    expect((await f.card(ask as never))?.[0]?.value).toBe('[Owner]');
    held.arg_overrides.body = 'Thanks, Dana';
    expect((await f.card(ask as never))?.some((row) => row.label === 'Still to fill in')).toBe(false);
    await f.answer('approve');
    expect(f.mailSend.mock.calls.map(([args]) => [args.subject, args.body_text])).toEqual([['Friday', 'Thanks, Dana']]);
  });

  it('reads the words of an HTML reply and checks every destination, including Bcc', async () => {
    const f = mailRunFixture(undefined, { ownerMailboxAddresses: () => ['old@example.test'] });
    await f.run({ ...EMAIL, to: ['old@example.test'], bcc: EMAIL.to, subject: 'Re: [List]', in_reply_to: '<id@example.test>',
      body_format: 'html', body: '<!--[if mso]><style>a[href]{}</style><![endif]--><style>a[href]{}</style><p>[<b>Owner</b>]</p>' }, CHAT);
    expect((await f.card(await f.asked() as never))?.[0]).toMatchObject({ label: 'Still to fill in', value: '[Owner]' });
    const own = mailRunFixture(undefined, { ownerMailboxAddresses: () => ['old@example.test'] });
    await own.question({ ...EMAIL, to: ['Owner <OLD@example.test>'], body }, CHAT);
  });

  it('an owner’s scheduled prompt writes through an AI even when the recipe itself has no AI step', async () => {
    const f = mailRunFixture();
    const source: ExecutionSource = { channel: 'schedule', actor: 'system', schedule_id: 'morning', cron: schedule.cron,
      chat_session_id: 'scheduled-morning', turn_id: 'turn-1',
      prompt_schedule: { schedule_id: 'morning', occurrence_id: 'today', revision: 1, due_at: 1, cron: schedule.cron } };
    await handleExecute(f.deps, { recipe_id: 'send-composed-mail', trigger_source: 'schedule', execution_source: source, config: { ...EMAIL, body } });
    expect([...f.rows.values()][0]?.preflight_context?.authorization_provenance?.lift_reason).toBe('message_gap');
    expect((await f.card(await f.asked() as never))?.[0]?.value).toBe('[Owner]');
    expect(f.mailSend).not.toHaveBeenCalled();
  });

  it.each(['outside@example.test', 'old@example.test'])('an empty To with a Bcc to %s never gets the owner-only exemption', async (address) => {
    const f = mailRunFixture(undefined, { ownerMailboxAddresses: () => ['old@example.test'] });
    await f.run({ ...EMAIL, to: [], bcc: [address], body }, CHAT);
    expect((await f.card(await f.asked() as never))?.[0]).toMatchObject({ label: 'Still to fill in', value: '[Owner]' });
    expect(f.mailSend).not.toHaveBeenCalled();
  });

  it('a plain text email keeps its literal markup, even inside brackets', async () => {
    await mailRunFixture().question({ ...EMAIL, body_format: 'text', body: 'Copy the markup [<b>Owner</b>] into your template.' });
  });

  it.each(['[Reminder] Invoice 2031 is due', '[Action required] Sign here', '[Juniper Kitchens] Weekly report', 'Re: [EXTERNAL] Hello', 'Fwd: Re: [News] May'])(
    'a subject label keeps the ordinary run question for %s', async (subject) => {
      await mailRunFixture().question({ ...EMAIL, subject });
    });

  it.each([
    ['News from [Company]', EMAIL.body, '[Company]'],
    ['[News] From [News]', EMAIL.body, '[News]'],
    ['Re: [Owner] News from [Company]', body, '[Owner]'],
  ])('the label exception only applies to the first bracket in %s', async (subject, text, gap) => {
    const f = mailRunFixture();
    await f.run({ ...EMAIL, subject, body: text }, APP);
    const ask = await f.asked();
    expect((await f.card(ask as never))?.[0]?.value).toContain(gap);
    if (text === body) {
      const held = [...f.rows.values()][0]!;
      expect(held.preflight_context?.message_gaps?.[0]).toContainEqual({ arg: 'subject', gap: '[Owner]' });
      held.arg_overrides = { body: 'Thanks, Dana' };
      expect((await f.card(ask as never))?.[0]?.value).toBe('[Company]');
    }
  });

  it('a mixed run promises to send only the complete message before it asks again', async () => {
    const f = mailRunFixture(recipeOf([send('ready', { to: EMAIL.to }), send('draft', { to: ['jo@example.test'], body: '{{config.body}}' })], { body: '' }));
    const question = await f.question({ body });
    expect(question.message.text).toContain('It will still ask before: send an email to jo@example.test');
    await f.answer('run_once');
    expect(f.mailSend).toHaveBeenCalledTimes(1);
    expect((await f.card(await f.asked() as never))?.[0]?.value).toBe('[Owner]');
  });

  it('a later gap changes an ordinary hold before the owner approves the loop', async () => {
    const f = withDraft([send('send', { to: ['{{item.to}}'], body: '{{item.body}}' }, { foreach: '{{step.write.result}}' })],
      [{ to: 'jo@example.test', body: 'Thanks' }, { to: 'dana@example.test', body }]);
    await handleExecute(f.deps, { recipe_id: f.recipe.recipe_id, trigger_source: 'schedule', execution_source: schedule });
    const held = [...f.rows.values()][0]!;
    expect(held.preflight_context?.authorization_provenance?.lift_reason).toBe('message_gap');
    expect(held.preflight_context?.trigger_preapproval).toBeUndefined();
    expect((await f.card(await f.asked() as never))?.[0]?.value).toBe('[Owner] (to dana@example.test)');
    await f.answer('approve');
    expect(f.mailSend).toHaveBeenCalledTimes(2);
  });

  it.each([
    { count: 103, size: 20, missing: 0 },
    { count: 103, size: 20, missing: 1 },
    { count: 103, size: 20, missing: 8 },
    { count: 5, size: 6_000, missing: 1 },
    { count: 5, size: 220_000, missing: 1 },
  ])('one approval covers $count emails of $size characters with $missing unfinished', async ({ count, size, missing }) => {
    const messages = Array.from({ length: count }, (_, i) => ({
      to: 'p' + i + '@example.test', body: 'A'.repeat(size) + (i >= count - missing ? body : 'Thanks'),
    }));
    const f = withDraft([send('send', { to: ['{{item.to}}'], body: '{{item.body}}' }, { foreach: '{{step.write.result}}' })], messages);
    const held = await handleExecute(f.deps, { recipe_id: f.recipe.recipe_id, trigger_source: 'schedule', execution_source: schedule });
    expect(held.awaiting_approval, JSON.stringify(held.errors)).toBe(true);
    const ask = await f.asked();
    const context = [...f.rows.values()][0]!.preflight_context!;
    if (count > 100) {
      expect(ask.message.text).toContain('up to ' + count + ' items');
      expect(context.foreach_cover).toEqual({ total: count });
      expect(context.foreach_call).toBeUndefined();
    }
    if (missing) {
      const names = messages.slice(count - missing).slice(0, 5).map(({ to }) => '[Owner] (to ' + to + ')');
      const value = [...names, ...(missing > 5 ? ['and ' + (missing - 5) + ' more'] : [])].join(' · ');
      expect(context.authorization_provenance?.lift_reason).toBe('message_gap');
      expect((await f.card(ask as never))?.[0]).toMatchObject({ label: 'Still to fill in', value });
      expect(ask.message.text).toContain('Still to fill in: ' + value);
      expect(ask.message.plain?.text).toContain('Still to fill in: ' + value);
    } else {
      expect(context.authorization_provenance?.lift_reason).not.toBe('message_gap');
      expect(ask.message.text).not.toContain('Still to fill in');
    }
    expect(f.mailSend).not.toHaveBeenCalled();
    await f.answer('approve');
    expect(f.mailSend.mock.calls.map(([args]) => args.body_text)).toEqual(messages.map((one) => one.body));
    expect(await f.asked()).toBeUndefined();
  });

  it('a single loop item over the batch preview limit still names the gap', async () => {
    const f = withDraft([send('send', { to: EMAIL.to, body: '{{item}}' }, { foreach: '{{step.write.result}}' })],
      ['A'.repeat(5000) + body]);
    await handleExecute(f.deps, { recipe_id: f.recipe.recipe_id, trigger_source: 'schedule', execution_source: schedule });
    const ask = await f.asked();
    expect((await f.card(ask as never))?.[0]?.value).toBe('[Owner]');
    expect(ask.message.text).toContain('Still to fill in: [Owner]');
  });

  it.each([[], [0], [2], [0, 2]].map((indexes) => ({ indexes })))('a pre-approved schedule, gaps at $indexes', async ({ indexes }) => {
    const messages = ['dana', 'jo', 'pat'].map((name, i) => ({ to: name + '@example.test', body: indexes.includes(i) ? body : 'Thanks' }));
    const f = withDraft([send('send', { to: ['{{item.to}}'], body: '{{item.body}}' }, { foreach: '{{step.write.result}}' })], messages);
    f.deps.triggerPreapprovals!.grant({ trigger: { kind: 'schedule', schedule_id: 'morning' }, recipe_id: f.recipe.recipe_id,
      recipe_sha256: triggerPreapprovalRecipeSha256(f.recipe), writes: ['mail-send'], max_per_run: 5, now: Date.now() });
    const held = await handleExecute(f.deps, { recipe_id: f.recipe.recipe_id, trigger_source: 'schedule', execution_source: schedule });
    expect(f.mailSend, JSON.stringify(held.errors)).toHaveBeenCalledTimes(indexes[0] ?? 3);
    if (indexes.length) {
      const ask = await f.asked();
      const value = indexes[0] === 2 ? '[Owner]' : indexes.map((i) => '[Owner] (to ' + messages[i]!.to + ')').join(' · ');
      expect((await f.card(ask as never))?.[0]).toMatchObject({ label: 'Still to fill in', value });
      expect(ask.message.text).toContain('Still to fill in: ' + value);
      await f.answer('approve');
    }
    expect(f.mailSend.mock.calls.map(([args]) => args.body_text)).toEqual(messages.map((one) => one.body));
    expect(await f.asked()).toBeUndefined();
  });
});
