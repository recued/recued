/** D-444 §10.2–§10.4 — the question to the owner about an email with no clear answer: when it is asked, what it says, when
 *  it is taken back, and what a choice does. Through the real store, fact writer and notification block. */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CollectionRecord, MailFactTypeSpec, MailTemplateDefinition } from '@recued/contracts';
import {
  createAskStore, createNotificationBlock, createNotificationSettingsStore, createUiChannel,
  type AskStore, type NotificationBlock, type NotificationSettings, type PendingAsk,
} from '@recued/notification';
import { createInMemoryCollection } from '@recued/storage';
import type { WarehouseEvent } from '@recued/warehouse-events';

import { createMailFactWriter, type MailFactWriter } from '../mail-facts/fact-writer.js';
import { createMailFactOwnerAsks, MAIL_FACT_ANSWER_ASK_KIND, type MailFactOwnerAsks } from '../mail-facts/owner-ask.js';
import { createMailFactStore, type MailFactStore } from '../storage/mail-fact-store.js';

const KIND: MailFactTypeSpec = {
  id: 'custom_answers',
  name: 'Answers to Purchase request',
  description: 'One-word answers.',
  variables: [
    { name: 'answer', kind: 'enum', values: ['approved', 'rejected'], required: true },
    { name: 'answered_email', kind: 'id', required: false },
  ],
  states: [],
  notices: [],
  identity: [['answered_email']],
};
const definition = (over: Partial<MailTemplateDefinition> = {}): MailTemplateDefinition => ({
  name: 'Answers to Purchase request',
  type: KIND.id,
  entrance: { conditions: [{ field: 'subject', op: 'contains', value: 'Purchase request' }], variables: [] },
  rules: [
    {
      target: { variable: 'answer' },
      source: 'body',
      find: {
        kind: 'word_alone',
        cases: [{ word: 'Approved', value: 'approved' }, { word: 'Yes', value: 'approved' }, { word: 'Rejected', value: 'rejected' }],
      },
    },
    { target: { variable: 'answered_email' }, source: 'header', header: 'In-Reply-To', find: { kind: 'pattern', pattern: '([^<>\\s]+@[^<>\\s]+)' } },
  ],
  html: false,
  ai: { enabled: false },
  ask_owner: 'answer',
  ...over,
});

const REQUEST = 'request-47@home.example';

interface Mail {
  readonly id: string;
  readonly body: string;
  readonly from?: string;
  readonly name?: string;
  readonly subject?: string;
  readonly answers?: string | null;
  readonly thread?: string;
  readonly automatic?: boolean;
  /** Not read for facts: the owner's own email, as the mailbox keeps it. */
  readonly ours?: boolean;
}

let dir: string;
let db: Database.Database;
let store: MailFactStore;
let writer: MailFactWriter;
let askStore: AskStore;
let block: NotificationBlock;
let asks: MailFactOwnerAsks;
let events: WarehouseEvent[];
let rows: Map<string, CollectionRecord & { readonly body: string }>;
let boxStarted: boolean;
let clock: number;
let template_id: string;
let changes: number;

/** A server started over the same database and the same questions. */
const start = (): void => {
  block = createNotificationBlock({
    askStore,
    channels: [createUiChannel({ busSink: () => undefined })],
    settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()),
  });
  asks = createMailFactOwnerAsks({
    store,
    answerByOwner: writer.answerByOwner,
    notifier: block,
    mailbox: (slug) => slug !== 'work' || !boxStarted ? undefined : {
      get: (id) => rows.get(id) ?? null,
      findReplyOriginal: (message_id) => [...rows.values()].find((row) => row.hot_fields.rfc_message_id === message_id) ?? null,
      inThreads: (threads, since, limit = 20) => [...rows.values()]
        .filter((row) => threads.includes(row.hot_fields.thread_id as string) && row.received_at > since)
        .sort((a, b) => b.received_at - a.received_at).slice(0, limit),
    },
    bodyOf: async (record) => rows.get(record.record_id)?.body,
    onChanged: () => { changes += 1; },
    now: () => clock,
  });
  asks.register();
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'd-444-ask-'));
  db = new Database(join(dir, 'test.db'));
  clock = 1_000_000;
  changes = 0;
  events = [];
  rows = new Map();
  boxStarted = true;
  store = createMailFactStore(db, { now: () => clock });
  writer = createMailFactWriter({ store, emit: (event) => events.push(event), now: () => clock });
  askStore = createAskStore(createInMemoryCollection<PendingAsk>());
  store.saveCustomType(KIND);
  template_id = store.createTemplate({ definition: definition(), origin: { kind: 'owner' } }).template_id;
  start();
  rows.set('request', {
    record_id: 'request', received_at: clock, body: 'Can we order two chairs?\n\nPlease reply with one word: Approved or Rejected.',
    hot_fields: { from: 'me@home.example', subject: 'Purchase request 47', thread_id: 'T1', rfc_message_id: REQUEST, direction: 'outbound' },
  } as unknown as CollectionRecord & { readonly body: string });
});

afterEach(async () => {
  vi.useRealTimers();
  await asks.dispose();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const arrive = (mail: Mail): void => {
  clock += 60_000;
  const { id, body, from = 'ana@acme.example', name = 'Ana Silva', subject = 'Re: Purchase request 47', answers = REQUEST, thread = 'T1' } = mail;
  rows.set(id, {
    record_id: id, received_at: clock, body,
    hot_fields: {
      from, sender_name: name, subject, thread_id: thread, rfc_message_id: `${id}@acme.example`,
      ...(answers === null ? {} : { in_reply_to: answers }), reply_automation: mail.automatic === true ? 'v1:automatic' : 'v1:unmarked',
    },
  } as unknown as CollectionRecord & { readonly body: string });
  if (mail.ours === true) return;
  writer.write({
    ref: { slug: 'work', record_id: id },
    email: {
      subject, body_text: body, html: null, from_address: from, from_name: name, headers: {}, labels: [], relationships: [], attachments: [],
      ...(answers === null ? {} : { in_reply_to: answers }),
    },
    email_at: clock,
    content_fingerprint: `content-of-${id}`,
    may_trigger: true,
    count_health: true,
  });
};
const open = async (): Promise<PendingAsk[]> => (await block.listOpenAsks()).filter((ask) => ask.handler_kind === MAIL_FACT_ANSWER_ASK_KIND);
const choose = async (label: string): Promise<void> => {
  const [ask] = await open();
  await block.submitAnswer({ ask_id: ask!.ask_id, option: ask!.options.find((one) => one.label === label)!.id, via: 'ui' });
};
const ownerOf = (id: string) => store.factsForEmail({ slug: 'work', record_id: id })[0]?.owner;
/** What an automation that waits for an answer would hear. */
const heard = () => events.filter((event) => event.changed_fields?.includes('answer')).map((event) => (event.record as { answer: unknown }).answer);

describe('a reply with no clear answer', () => {
  it('asks the owner which answer it is, with the words they asked for as buttons', async () => {
    arrive({ id: 'a', body: 'Not approved, sorry.\n\nOn Monday Sam <me@home.example> wrote:\n> Please reply with one word: Approved or Rejected.' });
    await asks.look();
    const [ask, ...more] = await open();
    expect(more).toEqual([]);
    expect(ask!.message).toEqual({
      title: 'Which answer is this?',
      text: [
        'Ana Silva (ana@acme.example) answered “Re: Purchase request 47”:',
        '“Not approved, sorry.”',
        'You asked for one word: Approved or Rejected. Which one is it?',
        'Nothing starts until you choose.',
      ].join('\n\n'),
      link_url: '#data/mail/record/work/a',
    });
    expect(ask!.options).toEqual([
      { id: 'answer:approved', label: 'Approved' }, { id: 'answer:rejected', label: 'Rejected' }, { id: 'none', label: 'None of these' },
    ]);
    expect(ownerOf('a')).toEqual({ state: 'asked', at: clock, ask_id: ask!.ask_id });
    expect(heard()).toEqual([]);
    expect(changes).toBe(1);
    // Looked at again, it is the same question.
    await asks.look();
    expect((await open()).map((one) => one.ask_id)).toEqual([ask!.ask_id]);
  });

  it('starts what the owner chose, once', async () => {
    arrive({ id: 'a', body: 'Not approved, sorry.' });
    await asks.look();
    await choose('Rejected');
    expect(heard()).toEqual(['rejected']);
    expect(ownerOf('a')).toMatchObject({ state: 'chosen' });
    await asks.look();
    expect(await open()).toEqual([]);
    expect(heard()).toEqual(['rejected']);
  });

  it('starts nothing on "None of these", and asks no second time', async () => {
    arrive({ id: 'a', body: 'I will think about it' });
    await asks.look();
    await choose('None of these');
    await asks.look();
    expect(ownerOf('a')).toMatchObject({ state: 'none' });
    expect(await open()).toEqual([]);
    expect(heard()).toEqual([]);
  });

  it('shows enough to choose by of a long answer, and says so of an empty one', async () => {
    arrive({ id: 'a', body: `${'It depends on the price. '.repeat(40)}\n\n\n\nAna` });
    arrive({ id: 'b', body: '', name: '' });
    await asks.look();
    const [long, empty] = (await open()).map((ask) => ask.message.text);
    expect(long).toMatch(/“It depends on the price\. (?:It depends on the price\. ?)+.*…”/u);
    expect(long!.length).toBeLessThan(800);
    expect(empty).toContain('ana@acme.example answered “Re: Purchase request 47”. Recued found no words in the answer: open the email to see it.');
  });

  it('shows an unknown signature once: chosen, the next answer above it counts by itself', async () => {
    const signed = 'Approved\n\nAna Silva\nHead of Purchasing\nAcme Holding, Lisbon';
    arrive({ id: 'a', body: signed });
    await asks.look();
    expect((await open())[0]!.message.text).toContain(
      'The answer is Approved, but there is text with it that Recued does not know. If that is only a signature, choose Approved: next time Recued knows it.');
    await choose('Approved');
    arrive({ id: 'b', body: signed, answers: 'request-48@home.example', thread: 'T2', subject: 'Re: Purchase request 48' });
    await asks.look();
    expect(await open()).toEqual([]);
    expect(heard()).toEqual(['approved', 'approved']);
  });

  it('a kind whose answers have no words in the template: each value in words', async () => {
    store.saveCustomType({ ...KIND, variables: [{ ...KIND.variables[0]!, values: ['approved', 'not_now'] }, KIND.variables[1]!] });
    store.updateTemplate(template_id, {
      definition: definition({ rules: [{ target: { variable: 'answer' }, source: 'body', find: { kind: 'after_label', label: 'Answer:' } }, definition().rules[1]!] }),
    });
    arrive({ id: 'a', body: 'Hm' });
    await asks.look();
    const [ask] = await open();
    expect(ask!.options.map(({ label }) => label)).toEqual(['Approved', 'Not now', 'None of these']);
    expect(ask!.message.text).toContain('Which one is it: Approved or Not now?');
  });
});

describe('nothing to ask', () => {
  it.each<[string, Mail]>([
    ['not_a_reply', { id: 'a', body: 'A new wish of mine', subject: 'Purchase request 48', answers: null }],
    ['automatic', { id: 'a', body: 'I am away until Monday.', automatic: true }],
    ['only_thanks', { id: 'a', body: 'Thank you!' }],
  ])('%s', async (reason, mail) => {
    arrive(mail);
    await asks.look();
    expect(await open()).toEqual([]);
    expect(ownerOf('a')).toMatchObject({ state: 'not_asked', reason });
    expect(changes).toBe(1);
  });

  it('after_the_answer: the talk that goes on, unless what it replies to asks for a word again', async () => {
    arrive({ id: 'a', body: 'Approved' });
    arrive({ id: 'ours', ours: true, from: 'me@home.example', body: 'Thanks. When do you need them?' });
    arrive({ id: 'b', body: 'By Friday', answers: 'ours@acme.example' });
    await asks.look();
    expect(ownerOf('b')).toMatchObject({ state: 'not_asked', reason: 'after_the_answer' });
    // A second request in the same conversation, and an email that is not here: the owner says.
    arrive({ id: 'ours2', ours: true, from: 'me@home.example', body: 'And a table for it? Please reply Approved or Rejected.' });
    arrive({ id: 'c', body: 'Only a small one', answers: 'ours2@acme.example' });
    arrive({ id: 'd', body: 'And a lamp', answers: 'elsewhere@home.example' });
    await asks.look();
    expect(ownerOf('c')).toMatchObject({ state: 'asked' });
    expect(ownerOf('d')).toMatchObject({ state: 'asked' });
  });
});

describe('an open question', () => {
  const asked = async (): Promise<PendingAsk> => {
    arrive({ id: 'a', body: 'Let me ask finance' });
    await asks.look();
    return (await open())[0]!;
  };
  /** Over, with no answer. */
  const takenBack = async ({ ask_id }: PendingAsk): Promise<boolean> => {
    const ask = await block.getAsk(ask_id);
    return ask?.status === 'handled' && ask.answer === undefined;
  };

  it('is taken back once its sender answers clearly, not once somebody else does', async () => {
    const ask = await asked();
    arrive({ id: 'b', body: 'Approved', from: 'ben@acme.example', name: 'Ben' });
    await asks.look();
    expect(await takenBack(ask)).toBe(false);
    arrive({ id: 'c', body: 'Rejected' });
    await asks.look();
    expect(await takenBack(ask)).toBe(true);
    expect(ownerOf('a')).toMatchObject({ state: 'not_asked', reason: 'answered_since' });
    expect(heard()).toEqual(['approved', 'rejected']);
  });

  it('is taken back when the template is switched off or deleted', async () => {
    const first = await asked();
    store.updateTemplate(template_id, { active: false });
    await asks.look();
    expect(await takenBack(first)).toBe(true);
    expect(ownerOf('a')).toMatchObject({ state: 'not_asked', reason: 'template_off' });
    store.updateTemplate(template_id, { active: true });
    arrive({ id: 'b', body: 'Hm', answers: 'request-48@home.example', thread: 'T2' });
    await asks.look();
    const [second] = await open();
    store.deleteTemplate(template_id);
    await asks.look();
    expect(await takenBack(second!)).toBe(true);
  });

  it('is taken back when its email goes, or is read again with the answer', async () => {
    const first = await asked();
    writer.removeEmails('work', ['a']);
    rows.delete('a');
    await asks.look();
    expect(await takenBack(first)).toBe(true);
    arrive({ id: 'b', body: 'Fine' });
    await asks.look();
    const [second] = await open();
    store.updateTemplate(template_id, {
      definition: definition({ rules: [{ target: { variable: 'answer' }, source: 'body', find: { kind: 'word_alone', cases: [{ word: 'Fine', value: 'approved' }] } }, definition().rules[1]!] }),
    });
    writer.write({
      ref: { slug: 'work', record_id: 'b' }, email_at: clock, content_fingerprint: 'content-of-b', may_trigger: false, count_health: false, force: true,
      email: { subject: 'Re: Purchase request 47', body_text: 'Fine', html: null, from_address: 'ana@acme.example', from_name: '', headers: {}, labels: [], relationships: [], attachments: [], in_reply_to: REQUEST },
    });
    await asks.look();
    expect(await takenBack(second!)).toBe(true);
  });

  it('is asked again with the answers as they are now', async () => {
    const first = await asked();
    store.saveCustomType({ ...KIND, variables: [{ ...KIND.variables[0]!, values: ['approved', 'rejected', 'later'] }, KIND.variables[1]!] });
    await asks.look();
    expect(await takenBack(first)).toBe(true);
    const [second] = await open();
    expect(second!.options.map(({ label }) => label)).toEqual(['Approved', 'Rejected', 'Later', 'None of these']);
    await choose('Later');
    expect(heard()).toEqual(['later']);
  });

  it('answered while the template lost that answer: nothing starts, and it is asked again', async () => {
    await asked();
    store.saveCustomType({ ...KIND, variables: [{ ...KIND.variables[0]!, values: ['approved', 'later'] }, KIND.variables[1]!] });
    await choose('Rejected');
    expect(heard()).toEqual([]);
    await asks.look();
    expect((await open()).map((ask) => ask.options.map(({ label }) => label))).toEqual([['Approved', 'Later', 'None of these']]);
  });

  it('an answer that comes while it is being taken back stands', async () => {
    const ask = await asked();
    arrive({ id: 'b', body: 'Approved' });
    // The owner answers in the moment between the look and the closing.
    const cancel = vi.spyOn(block, 'cancelAsk').mockImplementationOnce(async (ask_id) => {
      await block.submitAnswer({ ask_id, option: 'answer:rejected', via: 'ui' });
      return 'not_open';
    });
    await asks.look();
    expect(cancel).toHaveBeenCalledWith(ask.ask_id, expect.anything());
    expect(ownerOf('a')).toMatchObject({ state: 'chosen' });
    expect(store.factsForEmail({ slug: 'work', record_id: 'a' })[0]!.variables.answer).toBe('rejected');
    // The newer email is the newer word.
    expect(heard()).toEqual(['approved']);
  });
});

describe('a restart', () => {
  it('raises a question that was noted and never raised, once', async () => {
    arrive({ id: 'a', body: 'Hm' });
    vi.spyOn(block, 'ask').mockRejectedValueOnce(new Error('the process ended here'));
    await asks.look();
    expect(ownerOf('a')).toMatchObject({ state: 'asked' });
    expect(await open()).toEqual([]);
    await asks.dispose();
    start();
    await asks.look();
    expect(await open()).toHaveLength(1);
    expect(ownerOf('a')).toMatchObject({ state: 'asked', ask_id: (await open())[0]!.ask_id });
  });

  it('keeps an open question, whose answer still counts', async () => {
    arrive({ id: 'a', body: 'Hm' });
    await asks.look();
    const [ask] = await open();
    await asks.dispose();
    start();
    await asks.look();
    expect((await open()).map((one) => one.ask_id)).toEqual([ask!.ask_id]);
    await choose('Approved');
    expect(heard()).toEqual(['approved']);
  });

  it('asks once the mailbox has started, by itself', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    arrive({ id: 'a', body: 'Hm' });
    boxStarted = false;
    await asks.look();
    expect(await open()).toEqual([]);
    expect(ownerOf('a')).toMatchObject({ state: 'waiting' });
    boxStarted = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await open()).toHaveLength(1);
  });
});
