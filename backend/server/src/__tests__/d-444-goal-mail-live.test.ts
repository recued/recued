/** D-444 §4.2 — a goal that counts emails of the owner's kind and is woken by one, on a server composed as `recued serve`
 *  composes it: Gmail and the model are scripted at their endpoints, everything between them is the server's. What counts
 *  and what wakes is in `../goals/__tests__/goal-mail-number.test.ts` and `goal-mail-goals.test.ts`. */
import type { GoalDraft, MailFactTypeSpec } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import { boot, day, END, goals, live, page, SOON, told, trail, waits } from './helpers/goals-scripted-model.js';
import { mailRecordId, OWNER, type GmailMessage } from './helpers/mail-facts-live-server.js';

const QUOTES: MailFactTypeSpec = { id: 'custom_quotes', name: 'Quote answers', description: 'What clients say of our quotes.',
  variables: [{ name: 'quote', kind: 'id', required: true }, { name: 'answer', kind: 'enum', values: ['yes', 'no'], required: true }, { name: 'total', kind: 'money', required: false }],
  states: [], notices: [], identity: [['quote']] };
const email = (id: string, quote: string, line: string, { from = 'Anna <anna@client.example>', minutes_ago = 0 } = {}): GmailMessage => {
  const at = Date.now() - minutes_ago * 60_000;
  return { id, at, raw: [`From: ${from}`, `To: ${OWNER}`, `Subject: Re: Quote ${quote}`, `Message-ID: <${id}@client.example>`, `Date: ${new Date(at).toUTCString()}`,
    'Content-Type: text/plain; charset=utf-8', '', line, ''].join('\r\n') };
};
const kindOf = async (): Promise<void> => {
  await live!.screens['mail_fact.type.create']({ spec: QUOTES }, live!.client);
  await live!.screens['mail_fact.template.create']({ definition: {
    name: 'What clients answer', type: QUOTES.id, entrance: { conditions: [{ field: 'subject', op: 'contains', value: 'Quote' }], variables: ['quote'] },
    rules: [
      { target: { variable: 'quote' }, source: 'subject', find: { kind: 'pattern', pattern: '(Q-[0-9]+)' } },
      { target: { variable: 'answer' }, source: 'body', find: { kind: 'keyword_map', cases: [{ contains: 'Please go ahead', value: 'yes' }, { contains: 'Not for us', value: 'no' }] } },
      { target: { variable: 'total' }, source: 'body', find: { kind: 'after_label', label: 'Total:' } },
    ],
    html: false, ai: { enabled: false },
  } }, live!.client);
};
const numberIs = (value: number, over: object = {}) => vi.waitFor(async () => { expect((await page()).standing.now).toMatchObject({ value, ...over }); }, SOON);

describe('a goal and the emails of one kind', () => {
  it('counts them as they come in, starts its work for one, and has read that very email and its own last page before it does', async () => {
    const { asked, mailbox, rounds, sent } = await boot([[['mail.search', { query: 'quote' }]], [['goal.keep_result', { title: 'Who said yes', text: 'Q-1, 250 EUR' }]], [END]]);
    await kindOf();
    // Before the goal: one yes that counts from the first day on, and the goal's first look knows it.
    await live!.receive(mailbox, email('first', 'Q-1', 'Please go ahead. Total: 250.00 EUR', { minutes_ago: 30 }));
    const { mail } = await goals!.service.choices();
    expect(mail).toMatchObject({ types: [{ id: 'custom_quotes' }], templates: [{ type: 'custom_quotes', name: 'What clients answer' }] });
    const draft: GoalDraft = { words: 'Ten clients say yes', number: { kind: 'mail', type: 'custom_quotes', where: { answer: 'yes' }, measure: 'Quote answers (answer: yes)', since: day(-1) },
      target: { value: 10, way: 'up' }, target_on: day(30), automations: [], work: { uses: { kinds: ['mail'], packs: [] }, quota: { turns: 10, past: 'ask' }, model: 'free_pool', wakes_on: [{ type: 'custom_quotes', where: { answer: 'yes' } }] } };
    const { revision } = await goals!.service.save({ goal_id: 'goal_00001', revision: null, draft });
    await goals!.service.start('goal_00001', revision, {}); await goals!.service.tick(); await waits();
    expect(await page()).toMatchObject({ standing: { from: { value: 1 }, now: { value: 1 } }, wakes: ['Quote answers (answer: yes)'], counted: { total: 1 } });

    // A no starts nothing and counts nothing.
    await live!.receive(mailbox, email('no', 'Q-2', 'Not for us.'));
    // A yes does both, though it was sent before the goal began and only comes in now.
    rounds.push([END]); const before = asked.length;
    await live!.receive(mailbox, email('yes', 'Q-3', 'Please go ahead. Total: 90.50 EUR', { minutes_ago: 20 }));
    await numberIs(2); await waits(2);
    // One round: its model had the email and the page in front of it before it said anything, and its record still says where.
    expect(asked).toHaveLength(before + 1); const turn = asked.at(-1)!;
    expect(turn.user_message).toContain('You work now because an email came in of a kind that the user let wake you, and the record says where it is');
    expect(turn.prior_tool_calls!.map(({ tool_name }) => tool_name)).toEqual(['goal.record', 'mail.read', 'goal.read_result']);
    expect(JSON.stringify(told(turn, 'mail.read')!.result)).toContain('Please go ahead. Total: 90.50 EUR'); expect(JSON.stringify(told(turn, 'goal.read_result')!.result)).toContain('Q-1, 250 EUR');
    expect(JSON.stringify(told(turn, 'goal.record')!.result)).toContain(`Read it with mail.read, slug \\"work\\", record_id \\"`);
    expect(await trail()).toEqual(expect.arrayContaining(['An email came in: “Quote answers”, answer: yes.', 'Quote answers (answer: yes): from 1 to 2.']));
    const line = (await page()).trail.find((entry) => entry.kind === 'email')!;
    expect(line.email).toMatchObject({ slug: 'work', record_id: mailRecordId('yes') }); expect((await page()).trail.filter((entry) => entry.kind === 'email')).toHaveLength(1);
    // Another email about the same quote: the same yes.
    await live!.receive(mailbox, email('again', 'Q-3', 'Please go ahead, and thank you.'));
    expect((await page()).work).toMatchObject({ state: 'waiting', turns_today: 2 });

    // Its owner's own words are nobody's answer.
    await live!.receive(mailbox, email('own', 'Q-4', 'Please go ahead.', { from: `Me <${OWNER}>` }));
    // The same emails, by what they add up to.
    const total = await goals!.service.tryNumber({ number: { ...draft.number, add_up: { variable: 'total', currency: 'EUR' }, measure: 'x' }, target_on: draft.target_on });
    expect(total).toMatchObject({ state: 'read', value: 340.5, unit: 'EUR', by: 'mail' });
    await goals!.service.tick(); await numberIs(2);
    expect(sent).toEqual([]);
  }, 90_000);
});
