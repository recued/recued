/** D-423 P3b — where a number came from that is typed into a page (`mail-typed-source.ts`): the words the question says, which
 *  numbers ask where a pass stands, and whose codes an "always" may be given for. The question itself, and a pass over it,
 *  are tested over a real run in `d-423-typed-from-question.test.ts`. */
import type { CollectionListQuery, CollectionRecord, HeldBrowserTarget } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createPagesRead } from '../bridges/pages-read.js';
import { createTypedOrigin, typedFromOf, type TypedWrite } from '../mail-typed-source.js';

const NOW = Date.UTC(2026, 11, 23, 10, 45), MINUTE = 60_000;
const BANK = 'no-reply@bank.example';

interface Mail { readonly subject?: string; readonly text?: string; readonly from?: string; readonly at?: number; readonly stored?: number; readonly fields?: Record<string, unknown>; readonly blob?: string }
const email = ({ subject = 'Your security code', text = 'Your security code is 482915. It expires in 10 minutes.', from = BANK, at = NOW - 3 * MINUTE, stored = at, fields = {}, blob }: Mail = {}, n = 0): CollectionRecord => ({
  record_id: `m${n}`, source_id: `s${n}`, received_at: at, modified_at: stored, size_bytes: 1, ...(blob !== undefined ? { blob_hash: blob } : { body_inline: text }),
  hot_fields: { subject, from, direction: 'inbound', sender_check: 'v1:pass', ...fields },
});
/** A mailbox as the store lists it: newest first, by both times. */
const mailbox = (slug: string, mails: readonly Mail[]) => {
  const rows = mails.map(email).sort((a, b) => b.received_at - a.received_at);
  return {
    slug, list: vi.fn((query: CollectionListQuery) => rows
      .filter((row) => row.received_at >= (query.since ?? 0) && row.modified_at >= (query.modified_since ?? 0)).slice(0, query.limit)),
  };
};
const page = (site: string, over: Partial<Extract<HeldBrowserTarget, { title: string }>> = {}): HeldBrowserTarget =>
  ({ site: new URL(site).host, title: 'Sign in', role: 'text box', label: 'Code', protected: false, origin: site, ...over });
const type = (value: string, target = page('https://bank.example')): TypedWrite => ({ slug: 'core-dom-write', input: { page: 'p1', ref: 'e1', value }, target });
const find = (mails: readonly Mail[], write: TypedWrite, more: Partial<Parameters<typeof createTypedOrigin>[0]> = {}) =>
  createTypedOrigin({ mailboxes: () => [mailbox('main', mails)], now: () => NOW, timeZone: () => 'UTC', ...more })(write);
const words = async (...args: Parameters<typeof find>): Promise<string[]> => ((await find(...args))?.sources ?? []).map((one) => one.words);

describe('D-423 — a number that came by email', () => {
  it('says when, in which email and from whom, and what that email says of it, the code covered', async () => {
    expect(await find([{}], type('482915'))).toEqual({
      sources: [{ words: 'This number came by email at 10:42: “Your security code”, from no-reply@bank.example.', email: { slug: 'main', record_id: 'm0' },
        says: 'Your security code is •••. It expires in 10 minutes.' }],
      sign_in_code: true, code_from: BANK,
    });
  });

  it.each(['482 915', '482-915', '４８２９１５', '٤٨٢٩١٥', ' 482915 '])('typed as %j it is the same number', async (value) => {
    expect((await find([{}], type(value)))?.sign_in_code).toBe(true);
  });

  it.each([['another number', '482916'], ['a word', 'Hello there'], ['a price', '£482,915'], ['nothing', '']])('says nothing for %s', async (_, value) => {
    expect(await find([{}], type(value))).toBeUndefined();
  });

  it('looks into no mailbox when nothing typed could be a code, nor for a click', async () => {
    const box = mailbox('main', [{}]);
    const origin = createTypedOrigin({ mailboxes: () => [box], now: () => NOW });
    await origin(type('Dana Baker'));
    await origin({ slug: 'core-dom-click', input: { page: 'p1', ref: 'e1' }, target: page('https://bank.example') });
    expect(box.list).not.toHaveBeenCalled();
  });

  it('goes back one hour, by when Recued stored it too: an email’s own date is its sender’s word', async () => {
    const hours = 3 * 60 * MINUTE;
    expect(await find([{ at: NOW - hours }], type('482915'))).toBeUndefined();
    expect(await words([{ at: NOW - hours, stored: NOW - MINUTE }], type('482915'))).toEqual(['This number came by email at 07:45: “Your security code”, from no-reply@bank.example.']);
    expect(await words([{ at: NOW - 24 * 60 * MINUTE, stored: NOW }], type('482915')))
      .toEqual(['This number came by email on 22 December at 10:45: “Your security code”, from no-reply@bank.example.']);
  });

  it('reads the whole text of an email too long to stand in its row', async () => {
    const readBody = async (row: CollectionRecord) => (row.blob_hash === 'b1' ? 'Your security code is 482915.' : null);
    expect((await find([{ blob: 'b1' }], type('482915'), { readBody }))?.sign_in_code).toBe(true);
    expect(await find([{ blob: 'gone' }], type('482915'), { readBody })).toBeUndefined();
  });

  it('names the email the code came in, not a newer one that repeats the number', async () => {
    const forwarded = { subject: 'Numbers for Monday', text: 'Row 1: 482915 pieces', at: NOW - MINUTE };
    expect((await find([forwarded, {}], type('482915')))?.sources[0]?.email?.record_id).toBe('m1');
  });

  it('covers the code where the subject has it, and keeps the subject to one line', async () => {
    expect(await words([{ subject: '482 915 is your\n security code' }], type('482915'))).toEqual(['This number came by email at 10:42: “••• is your security code”, from no-reply@bank.example.']);
    expect(await words([{ subject: '' }], type('482915'))).toEqual(['This number came by email at 10:42, from no-reply@bank.example.']);
    const [long] = await words([{ subject: `Your security code ${'and more '.repeat(40)}` }], type('482915'));
    expect(long!.length).toBeLessThan(180);
  });

  it('a code with letters is called a code', async () => {
    expect(await words([{ text: 'Your security code is K7M2P9.' }], type('k7m2p9'))).toEqual(['This code came by email at 10:42: “Your security code”, from no-reply@bank.example.']);
  });

  it('leaves out what the owner wrote, their conversation with Recued, and Recued’s own question by email', async () => {
    const isOwnAsk = async (ask_id: string) => ask_id === 'ask-1';
    for (const fields of [{ direction: 'outbound' }, { direction: 'draft' }, { mail_chat: true }]) expect(await find([{ fields }], type('482915'))).toBeUndefined();
    expect(await find([{ subject: 'Approve: type into a page [#ask-1]' }], type('482915'), { isOwnAsk })).toBeUndefined();
    // Any sender can write such a subject: an id this server never asked hides nothing.
    expect((await find([{ subject: 'Your security code [#ask-2]' }], type('482915'), { isOwnAsk }))?.sign_in_code).toBe(true);
  });
});

describe('D-423 — which numbers ask where a pass stands, and whose', () => {
  const order = { subject: 'Your order 48291577', text: 'Order number 48291577 is on its way.', from: 'shop@shop.example' };

  it('an order number is named, and asks nothing of its own', async () => {
    expect(await find([order], type('48291577'))).toEqual({
      sources: [{ words: 'This number came by email at 10:42: “Your order •••”, from shop@shop.example.', email: { slug: 'main', record_id: 'm0' } }], sign_in_code: false,
    });
  });

  it.each([['four digits that are no code', '2026', 'Our prices for 2026'], ['a date', '24.12.2026', 'We deliver on 24.12.2026'], ['a phone number', '0791 234 567', 'Call us on 0791 234 567']])(
    '%s in an ordinary email: not named', async (_, value, text) => { expect(await find([{ subject: 'News', text }], type(value))).toBeUndefined(); });

  it('any of them typed into a field for a password, a code or a card asks', async () => {
    expect((await find([order], type('48291577', page('https://bank.example', { protected: true }))))?.sign_in_code).toBe(true);
  });

  it('an "always" goes by a sender the owner’s mailbox confirmed; any other is said to be unconfirmed, or forged', async () => {
    const unknown = await find([{ fields: { sender_check: 'v1:unknown' } }], type('482915'));
    expect(unknown).toMatchObject({ sign_in_code: true, sources: [{ words: 'This number came by email at 10:42: “Your security code”, from no-reply@bank.example. Recued could not confirm the sender.' }] });
    expect(unknown).not.toHaveProperty('code_from');
    const forged = await find([{ fields: { sender_check: 'v1:fail' } }], type('482915'));
    expect(forged?.sources[0]?.words).toMatch(/ The sender’s address may be forged\.$/);
    expect(forged).not.toHaveProperty('code_from');
    expect((await find([{ from: 'Business Bank <No-Reply@Bank.example>' }], type('482915')))?.code_from).toBe(BANK);
  });

  it('two codes from two senders have no "always"; two from one do', async () => {
    const steps = (...values: string[]): TypedWrite => ({ slug: 'core-dom-act', input: { page: 'p1', steps: values.map((value, i) => ({ do: 'type', ref: `e${i + 1}`, value })) }, target: page('https://bank.example') });
    const other = { text: 'Your security code is 771204.', from: 'codes@other.example' };
    const both = await find([{}, other], steps('482915', '771204'));
    expect(both?.sources.map((one) => one.words.slice(0, 41))).toEqual(['The number in step 1 came by email at 10:', 'The number in step 2 came by email at 10:']);
    expect(both).not.toHaveProperty('code_from');
    expect((await find([{}, { ...other, from: BANK }], steps('482915', '771204')))?.code_from).toBe(BANK);
  });

  it('says why it asks where the owner lets the app type', async () => {
    const origin = (await find([{}], type('482915')))!;
    expect(typedFromOf(origin, { asks: true, allowed: 'site' })).toEqual({ sources: origin.sources, sign_in_code: true,
      why: 'You let this run here without asking. A sign-in code that has just come asks all the same.' });
    expect(typedFromOf(origin, { asks: true })).toEqual({ sources: origin.sources, sign_in_code: true });
    expect(typedFromOf(origin, { asks: false, allowed: 'site' })).toEqual({ sources: origin.sources });
  });
});

describe('D-423 — a sequence of steps', () => {
  const act = (steps: readonly unknown[], hidden: readonly number[] = []): TypedWrite => ({
    slug: 'core-dom-act', input: { page: 'p1', steps },
    target: page('https://bank.example', { steps: steps.map((_, i) => ({ role: 'text box', label: '', protected: hidden.includes(i + 1) })) }),
  });

  it('names the step', async () => {
    expect(await words([{}], act([{ do: 'click', ref: 'e1' }, { do: 'type', ref: 'e2', value: '482915' }, { do: 'click', ref: 'e3' }])))
      .toEqual(['The number in step 2 came by email at 10:42: “Your security code”, from no-reply@bank.example.']);
  });

  it('six boxes with a digit each, or six keys, are one number', async () => {
    const boxes = [...'482915'].map((value, i) => ({ do: 'type', ref: `e${i + 2}`, value }));
    const keys = [...'482915'].map((key) => ({ do: 'press', ref: 'e2', key }));
    const said = ['The number in steps 2 to 7 came by email at 10:42: “Your security code”, from no-reply@bank.example.'];
    expect(await words([{}], act([{ do: 'click', ref: 'e1' }, ...boxes, { do: 'click', ref: 'e9' }]))).toEqual(said);
    expect(await words([{}], act([{ do: 'click', ref: 'e1' }, ...keys]))).toEqual(said);
    expect((await find([{ subject: 'Hello', text: 'Seat 482915' }], act(boxes, [3])))?.sign_in_code).toBe(true);
  });

  it('a text taken from an earlier result is not known yet', async () => {
    expect(await find([{}], act([{ do: 'read', find: 'code', as: '$code' }, { do: 'type', ref: 'e2', value_from: '$code' }]))).toBeUndefined();
  });
});

describe('D-423 — a number on a page the same reader has read', () => {
  const INBOX = '<div ref="e1">Your security code is <b>482</b>&nbsp;<b>915</b>. It expires in 10 minutes.</div>';
  const read = (html = INBOX, url = 'https://mail.example/inbox/7', reader = 'app:a') => {
    const pages = createPagesRead(() => NOW - 2 * MINUTE);
    pages.readAs('run-1', 'app:a');
    pages.record('run-1', { url, title: 'Inbox', html });
    return pages.of(reader);
  };

  it('says which page, and offers no "always"', async () => {
    expect(await find([], { ...type('482915'), pages: read(), reader: 'app' })).toEqual({
      sources: [{ words: 'This number was on a page this app read at 10:43: “Inbox” (mail.example).' }], sign_in_code: true,
    });
    expect(await words([], { ...type('482915'), pages: read(), reader: 'chat' })).toEqual(['This number was on a page read in this chat at 10:43: “Inbox” (mail.example).']);
  });

  it('the email itself, where Recued has it', async () => {
    expect((await find([{}], { ...type('482915'), pages: read(), reader: 'app' }))?.sources[0]?.email).toEqual({ slug: 'main', record_id: 'm0' });
  });

  it('not a page of the very site it is typed into, nor another reader’s, nor what a field on it holds', async () => {
    expect(await find([], { ...type('482915'), pages: read(INBOX, 'https://bank.example/help') })).toBeUndefined();
    expect(read(INBOX, 'https://mail.example/', 'app:b')).toEqual([]);
    expect(await find([], { ...type('482915'), pages: read('<input value="482915"> Your security code') })).toBeUndefined();
  });

  it('an ordinary number on a page is named, and asks nothing of its own', async () => {
    expect(await find([], { ...type('48291577'), pages: read('<td>48291577</td><td>Blue chairs</td>') })).toMatchObject({ sign_in_code: false });
  });
});

describe('D-423 — the pages kept in memory', () => {
  it('for an hour, the newest twelve, and only for a run whose reader is known', () => {
    let now = NOW;
    const pages = createPagesRead(() => now);
    pages.record('nobody', { url: 'https://a.example/', html: 'x' });
    pages.readAs('run-1', 'app:a');
    for (let n = 1; n <= 14; n += 1) pages.record('run-1', { url: `https://a.example/${n}`, html: `<p>${n}</p>` });
    pages.record('run-1', { url: 'https://a.example/14', html: '<p>14</p>' });
    expect(pages.of('app:a').map((one) => one.text)).toEqual(['14', '13', '12', '11', '10', '9', '8', '7', '6', '5', '4', '3']);
    now += 61 * MINUTE;
    expect(pages.of('app:a')).toEqual([]);
  });
});
