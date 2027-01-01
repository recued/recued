/** D-444 §10 — "Please reply with one word: Approved or Rejected", on a composed server and with no AI. The web client's own
 *  form sets it up through the server's own handlers; what people write back arrives as Gmail hands it over; only the word
 *  alone starts its automation, and the owner says what the rest mean. */

import type { RecipeDefinition } from '@recued/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import type { FlowCall } from '../../../../apps/webclient/src/automation/flow-model.js';
import { planOneWord, setUpOneWord, type OneWordForm } from '../../../../apps/webclient/src/automation/one-word-answers.js';
import { makeDishHandlers } from '../dish-handler.js';
import { makeRecipeDeleteHandlers } from '../recipe-delete-handler.js';
import { makeRecipeSaveHandlers } from '../recipe-save-handler.js';
import { makeTriggersHandlers } from '../triggers/handler.js';
import { bootMailFactsServer, mailRecordId, OWNER, type GmailMessage } from './helpers/mail-facts-live-server.js';

const automation = (recipe_id: string): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 0,
  metadata: { name: recipe_id, description: 'Runs on an answer.', author: 'test', supported_platforms: [] },
  variables: {}, prefetch_steps: [],
  steps: [{ id: 'now', transform: 'date_format', date: '2026-12-31', format: 'YYYY' }],
  output: { sidebar: [] },
}) as unknown as RecipeDefinition;

const ASK = ['Can we order two chairs?', '', 'Please reply with one word: Approved or Rejected.'];
/** What they wrote, and what starts on it alone: nothing where the owner is asked. */
const ANSWERS: readonly (readonly [string, 'approved' | 'rejected' | 'asked'])[] = [
  ['Approved', 'approved'],
  ['approved', 'approved'],
  ['APPROVED.', 'approved'],
  ['Approved, thanks!', 'approved'],
  ['Hi Sam,\r\n\r\nApproved\r\n\r\nAna', 'approved'],
  ['Rejected', 'rejected'],
  ['Rejected - too expensive', 'asked'],
  ['Not approved', 'asked'],
  ['Approved once finance agrees', 'asked'],
  ['Fine by me', 'asked'],
  ['Aproved', 'asked'],
  ['Ok', 'asked'],
  ['Approved or rejected, I do not mind', 'asked'],
  ['I will tell you on Monday', 'asked'],
];

let live: Awaited<ReturnType<typeof bootMailFactsServer>> | undefined;
afterEach(async () => {
  await live?.close();
  live = undefined;
  vi.unstubAllGlobals();
});

/** The rpc as the page reaches it: every request and answer goes through JSON. `refuse` fails one call before it does a thing. */
const rpc = (server: NonNullable<typeof live>, refuse?: string): FlowCall => {
  const own = Object.assign({}, ...[
    makeRecipeSaveHandlers({ store: server.storage.recipeStore }),
    makeRecipeDeleteHandlers({ store: server.storage.recipeStore }),
    makeDishHandlers({ ...server.dishDeps, recipeAiAutomation: () => false }),
    makeTriggersHandlers(server.triggers.triggersDeps),
  ].map((slice) => slice!.handlers), server.screens) as Record<string, (args: unknown, client: unknown) => Promise<unknown>>;
  const wire = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)) as T);
  return (async (method: string, args: unknown) => {
    if (method === refuse) throw new Error('this call fails');
    return wire(await own[method]!(wire(args), server.client));
  }) as unknown as FlowCall;
};
const known = async (call: FlowCall) => {
  const [{ types }, { templates }, { dishes, automation_limits }] = await Promise.all([
    call('mail_fact.type.list', undefined), call('mail_fact.template.list', undefined), call('dishes.list', {})]);
  return { types, templates, dishes, offered: automation_limits?.one_word_answers };
};
/** The form as the owner fills it in, each answer starting the automation of that recipe. */
const filled = async (call: FlowCall, over: Partial<OneWordForm> = {}): Promise<OneWordForm> => {
  const { dishes } = await known(call);
  const id = (recipe_id: string) => dishes.find((row) => row.recipe_id === recipe_id)!.dish_id;
  return { who: 'company.example', anyone: false, subject: 'Purchase request', ai: false,
    answers: [{ typed: 'Approved', start: id('on-yes') }, { typed: 'Rejected', start: id('on-no') }], ...over };
};
const boot = async () => {
  live = await bootMailFactsServer([]);
  const mailbox: GmailMessage[] = [];
  await live.firstSync(mailbox);
  const call = rpc(live);
  for (const recipe_id of ['on-yes', 'on-no']) {
    live.storage.recipeStore.save(automation(recipe_id), 'me', 'inline');
    await call('dishes.create', { recipe_id, publisher_id: 'me', name: recipe_id, enabled: true });
  }
  return { ...live, mailbox, call };
};

const request = (n: number, at: number): GmailMessage => ({
  id: `request-${n}`, threadId: `thread-${n}`, at, labels: ['SENT'],
  raw: [
    `From: Sam <${OWNER}>`, 'To: Ana <ana@company.example>', `Subject: Purchase request ${n}`, `Message-ID: <request-${n}@mail.gmail.com>`,
    `Date: ${new Date(at).toUTCString()}`, 'Content-Type: text/plain; charset=utf-8', '', ...ASK,
  ].join('\r\n'),
});
const answer = (n: number, at: number, text: string, id = `answer-${n}`): GmailMessage => ({
  id, threadId: `thread-${n}`, at,
  raw: [
    'From: Ana Silva <ana@company.example>', `To: ${OWNER}`, `Subject: Re: Purchase request ${n}`, `Message-ID: <${id}@company.example>`,
    `In-Reply-To: <request-${n}@mail.gmail.com>`, `References: <request-${n}@mail.gmail.com>`,
    `Date: ${new Date(at).toUTCString()}`, 'Content-Type: text/plain; charset=utf-8', '',
    text, '', `On ${new Date(at - 60_000).toDateString()}, Sam <${OWNER}> wrote:`, ...ASK.map((line) => `> ${line}`),
  ].join('\r\n'),
});

it('starts on the word alone, asks the owner about every other answer, and starts what they choose', async () => {
  const { call, execution, mailbox, ownerAsks, triggers } = await boot();
  expect((await known(call)).offered).toBe(true);
  await setUpOneWord(call, planOneWord(await filled(call), await known(call)));

  const start = Date.now() - 3_600_000;
  for (const [i, [text]] of ANSWERS.entries()) {
    await live!.receive(mailbox, request(i, start + i * 60_000), answer(i, start + i * 60_000 + 30_000, text));
  }
  const startsOf = async (recipe_id: string) => (await live!.fired()).filter((activity) => activity.recipe_id === recipe_id).length;
  const alone = (value: string) => ANSWERS.filter(([, right]) => right === value).length;
  expect([await startsOf('on-yes'), await startsOf('on-no')]).toEqual([alone('approved'), alone('rejected')]);

  await ownerAsks.look();
  const open = async () => (await execution.notificationBlock!.listOpenAsks()).filter((ask) => ask.handler_kind === 'mail_fact.answer');
  const asks = await open();
  expect(asks.map((ask) => /“([^”]*)”\n\nYou asked/u.exec(ask.message.text)?.[1])).toEqual(ANSWERS.filter(([, right]) => right === 'asked').map(([text]) => text));
  expect(asks[0]!.message.text).toMatch(/^Ana Silva \(ana@company\.example\) answered “Re: Purchase request 6”:/u);

  // The owner says what two of them mean. Each starts its automation, once.
  const about = (words: string) => asks.find((ask) => ask.message.text.includes(`“${words}”`))!.ask_id;
  await execution.notificationBlock!.submitAnswer({ ask_id: about('Not approved'), option: 'answer:rejected', via: 'ui' });
  await execution.notificationBlock!.submitAnswer({ ask_id: about('Fine by me'), option: 'answer:approved', via: 'ui' });
  await execution.notificationBlock!.submitAnswer({ ask_id: about('I will tell you on Monday'), option: 'none', via: 'ui' });
  await triggers.dispatcher.drained();
  expect([await startsOf('on-yes'), await startsOf('on-no')]).toEqual([alone('approved') + 1, alone('rejected') + 1]);

  // One who promised to answer does: the question about the promise is gone, had it still been open.
  const late = ANSWERS.findIndex(([text]) => text === 'Ok');
  await live!.receive(mailbox, answer(late, Date.now(), 'Rejected', 'answer-again'));
  await ownerAsks.look();
  expect((await open()).map((ask) => ask.ask_id)).not.toContain(about('Ok'));
  expect([await startsOf('on-yes'), await startsOf('on-no')]).toEqual([alone('approved') + 1, alone('rejected') + 2]);
  expect(await open()).toHaveLength(alone('asked') - 4);
}, 120_000);

it('reads whoever answers an email where anyone may, and no newsletter with the same words in its subject', async () => {
  const { call, mailbox, facts } = await boot();
  await setUpOneWord(call, planOneWord(await filled(call, { who: '', anyone: true }), await known(call)));
  const at = Date.now() - 600_000;
  const from = (message: GmailMessage, sender: string): GmailMessage => ({ ...message, raw: message.raw.replace('ana@company.example>\r\nTo', `${sender}>\r\nTo`) });
  await live!.receive(mailbox, request(1, at), from(answer(1, at + 60_000, 'Approved'), 'bob@elsewhere.example'));
  const newsletter = answer(2, at + 120_000, 'Approved');
  await live!.receive(mailbox, from({ ...newsletter, raw: newsletter.raw.replace(/^(?:In-Reply-To|References): .*\r\n/gmu, '') }, 'news@shop.example'));
  expect((await live!.fired()).map(({ recipe_id }) => recipe_id)).toEqual(['on-yes']);
  const factsOf = (id: string) => facts.factsForEmail({ slug: 'work', record_id: mailRecordId(id) }).length;
  expect([factsOf('answer-1'), factsOf('answer-2')]).toEqual([1, 0]);
}, 120_000);

it('leaves nothing behind when a step of the setup fails, and the next try works', async () => {
  const { call } = await boot();
  const before = await known(call);
  const triggers = async () => (await call('triggers.list', undefined)).triggers.length;
  const plan = planOneWord(await filled(call, { answers: [{ typed: 'Approved', start: 'notice' }, { typed: 'Rejected', start: before.dishes[0]!.dish_id }] }), before);
  const recipes = () => live!.storage.recipeStore.listStored().length;
  const [starts, saved] = [await triggers(), recipes()];
  await expect(setUpOneWord(rpc(live!, 'mail_fact.template.update'), plan)).rejects.toMatchObject({ left: false });
  expect(await known(call)).toEqual(before);
  expect([await triggers(), recipes()]).toEqual([starts, saved]);
  await setUpOneWord(call, plan);
  expect(await known(call)).toMatchObject({ types: [{ id: plan.spec.id }], templates: [{ active: true }] });
  expect(await triggers()).toBe(starts + 2);
}, 120_000);
