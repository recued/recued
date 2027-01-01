/** D-444 §10.2, §10.3 — the fact writer, where no pass read the answer: what it keeps for the owner's question, and what
 *  the owner's choice changes and starts. */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { MailFactOwnerAsk, MailTemplateDefinition } from '@recued/contracts';
import type { WarehouseEvent } from '@recued/warehouse-events';

import { createMailFactWriter, type MailFactWriteInput, type MailFactWriter } from '../mail-facts/fact-writer.js';
import type { MailFactSourceEmail } from '../mail-facts/rules-pass.js';
import { createMailFactStore, ensureMailFactSchema, type MailFactStore, type StoredMailFact } from '../storage/mail-fact-store.js';

const KIND = 'custom_answers';

let dir: string;
let db: Database.Database;
let store: MailFactStore;
let writer: MailFactWriter;
let events: WarehouseEvent[];
let clock: number;
let ids: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'd-444-owner-'));
  db = new Database(join(dir, 'test.db'));
  clock = 10_000;
  ids = 0;
  events = [];
  store = createMailFactStore(db, { now: () => clock, mintId: (prefix) => `${prefix}_${(ids += 1)}` });
  writer = createMailFactWriter({ store, emit: (event) => events.push(event), now: () => clock });
  store.saveCustomType({
    id: KIND,
    name: 'Answers to Purchase request',
    description: 'One-word answers.',
    variables: [
      { name: 'answer', kind: 'enum', values: ['approved', 'rejected'], required: true },
      { name: 'answered_email', kind: 'id', required: false },
      { name: 'answered_by', kind: 'text', required: false },
    ],
    states: [],
    notices: [],
    identity: [['answered_email']],
  });
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const definition = (over: Partial<MailTemplateDefinition> = {}): MailTemplateDefinition => ({
  name: 'Answers to Purchase request',
  type: KIND,
  entrance: { conditions: [{ field: 'subject', op: 'contains', value: 'Purchase request' }], variables: [] },
  rules: [
    {
      target: { variable: 'answer' },
      source: 'body',
      find: { kind: 'word_alone', cases: [{ word: 'Approved', value: 'approved' }, { word: 'Rejected', value: 'rejected' }] },
    },
    {
      target: { variable: 'answered_email' },
      source: 'header',
      header: 'In-Reply-To',
      find: { kind: 'pattern', pattern: '([^<>\\s]+@[^<>\\s]+)' },
    },
    { target: { variable: 'answered_by' }, source: 'from_address', find: { kind: 'whole' } },
  ],
  html: false,
  ai: { enabled: false },
  ask_owner: 'answer',
  ...over,
});

const template = (over: Partial<MailTemplateDefinition> = {}) => store.createTemplate({ definition: definition(over), origin: { kind: 'owner' } });

const reply = (body_text: string, over: Partial<MailFactSourceEmail> = {}): MailFactSourceEmail => ({
  subject: 'Re: Purchase request 47',
  body_text,
  html: null,
  from_address: 'ana@acme.example',
  from_name: 'Ana Silva',
  headers: {},
  labels: ['INBOX'],
  relationships: [],
  attachments: [],
  in_reply_to: '<request-47@home.example>',
  ...over,
});

const write = (record_id: string, body: string, over: Partial<MailFactWriteInput> & { email?: MailFactSourceEmail } = {}) => {
  clock += 1_000;
  return writer.write({
    ref: { slug: 'work', record_id },
    email: reply(body),
    email_at: clock,
    content_fingerprint: `content-of-${record_id}:${body}`,
    may_trigger: true,
    count_health: true,
    ...over,
  });
};

const factOf = (record_id: string): StoredMailFact => {
  const facts = store.factRecordsForEmail({ slug: 'work', record_id });
  expect(facts).toHaveLength(1);
  return facts[0]!;
};
const ask = (record_id: string, ask_id = `ask_${record_id}`): string => {
  const { fact_id, owner } = factOf(record_id);
  expect(store.setFactOwner(fact_id, owner!, { ...owner, state: 'asked', at: clock, ask_id } as MailFactOwnerAsk)).toBe(true);
  return ask_id;
};
const started = () => events.map((event) => [event.event_kind, event.changed_fields?.filter((field) => field === 'answer') ?? [], (event.record as { answer: unknown }).answer]);

describe('an email with no clear answer', () => {
  it.each([
    ['Not approved'],
    ['Approved once finance agrees'],
    ['Approved?'],
    ['What is it for?'],
    [''],
  ])('"%s" starts nothing on an answer, and waits for the owner', (body) => {
    template();
    write('mail:1', body);
    expect(factOf('mail:1')).toMatchObject({ variables: { answer: null, answered_by: 'ana@acme.example' }, missing: ['answer'], complete: false, owner: { state: 'waiting', at: clock } });
    // The email itself is news: `where: { answer: … }` is what an automation waits for.
    expect(started()).toEqual([['created', [], null]]);
    expect(store.factsAskingOwner().map((fact) => fact.email.record_id)).toEqual(['mail:1']);
  });

  it('a clear answer asks the owner nothing', () => {
    template();
    write('mail:1', 'Approved');
    expect(factOf('mail:1').owner).toBeUndefined();
    expect(started()).toEqual([['created', ['answer'], 'approved']]);
    expect(store.factsAskingOwner()).toEqual([]);
  });

  it('only a thank-you is noted as that; a template that asks nobody keeps nothing', () => {
    const { template_id } = template();
    write('mail:1', 'Thanks!');
    expect(factOf('mail:1').owner).toEqual({ state: 'waiting', at: clock, only_thanks: true });
    const { ask_owner: _ask, ...asksNobody } = definition();
    store.updateTemplate(template_id, { definition: asksNobody });
    write('mail:2', 'Not approved');
    expect(factOf('mail:2').owner).toBeUndefined();
  });

  it('past mail asks nothing: read silently, or by a backfill that runs automations', () => {
    const { template_id } = template();
    write('mail:1', 'Not approved', { may_trigger: false });
    write('mail:2', 'Not approved', { force: true, origin: 'backfill', backfill_template: template_id });
    expect(factOf('mail:1').owner).toBeUndefined();
    expect(factOf('mail:2').owner).toBeUndefined();
  });

  it('an email stored silently and told later asks then', () => {
    template();
    write('mail:1', 'Not approved', { may_trigger: false });
    write('mail:1', 'Not approved', { force: true });
    expect(factOf('mail:1').owner).toEqual({ state: 'waiting', at: clock });
  });
});

describe('what the owner chooses', () => {
  it('is the answer, by them: its thing changes by that alone, once', () => {
    template();
    write('mail:1', 'Yes, go ahead with the blue ones');
    const ask_id = ask('mail:1');
    const asked_at = events[0]!.at;
    clock += 5_000;
    expect(writer.answerByOwner({ ask_id, value: 'approved' })).toBe('taken');

    const fact = factOf('mail:1');
    expect(fact).toMatchObject({ variables: { answer: 'approved' }, passes: { answer: 'owner' }, missing: [], complete: true, owner: { state: 'chosen', at: clock } });
    expect(store.getThing(fact.thing_id!)).toMatchObject({ variables: { answer: 'approved' }, complete: true });
    expect(events).toHaveLength(2);
    const updated = events[1]!;
    expect(updated).toMatchObject({ event_kind: 'updated', changed_fields: ['answer'], at: asked_at, record: { answer: 'approved' }, prev: { answer: null } });
    expect(updated.origin).toBeUndefined();

    // The same answer again (a restart runs it twice) starts nothing.
    expect(writer.answerByOwner({ ask_id, value: 'approved' })).toBe('gone');
    expect(writer.answerByOwner({ ask_id, value: 'rejected' })).toBe('gone');
    expect(events).toHaveLength(2);
    expect(store.factsAskingOwner()).toEqual([]);
  });

  it('"None of these" ends the question and starts nothing', () => {
    template();
    write('mail:1', 'Let me think about it');
    expect(writer.answerByOwner({ ask_id: ask('mail:1'), value: null })).toBe('taken');
    expect(factOf('mail:1')).toMatchObject({ variables: { answer: null }, owner: { state: 'none', at: clock } });
    expect(events).toHaveLength(1);
  });

  it('a value the kind has no more, a template switched off, an email deleted: nothing starts', () => {
    const { template_id } = template();
    write('mail:1', 'Hm');
    const ask_id = ask('mail:1');
    expect(writer.answerByOwner({ ask_id, value: 'postponed' })).toBe('gone');
    store.updateTemplate(template_id, { active: false });
    expect(writer.answerByOwner({ ask_id, value: 'approved' })).toBe('gone');
    store.updateTemplate(template_id, { active: true });
    writer.removeEmails('work', ['mail:1']);
    expect(writer.answerByOwner({ ask_id, value: 'approved' })).toBe('gone');
    expect(events).toHaveLength(1);
  });

  it('an older email\'s choice changes nothing once a newer one answered', () => {
    template();
    write('mail:1', 'Not sure');
    write('mail:2', 'Rejected');
    expect(started().at(-1)).toEqual(['updated', ['answer'], 'rejected']);
    expect(writer.answerByOwner({ ask_id: ask('mail:1'), value: 'approved' })).toBe('taken');
    expect(events).toHaveLength(2);
    expect(store.getThing(factOf('mail:1').thing_id!)?.variables.answer).toBe('rejected');
  });

  it('an email that answers no other starts on its own choice too', () => {
    template();
    write('mail:1', 'Hm', { email: reply('Hm', { in_reply_to: undefined }) });
    write('mail:2', 'Hm', { email: reply('Hm', { in_reply_to: undefined }) });
    expect(writer.answerByOwner({ ask_id: ask('mail:1'), value: 'approved' })).toBe('taken');
    expect(writer.answerByOwner({ ask_id: ask('mail:2'), value: 'rejected' })).toBe('taken');
    expect(started().slice(2)).toEqual([['updated', ['answer'], 'approved'], ['updated', ['answer'], 'rejected']]);
  });
});

describe('an email read again', () => {
  it('keeps the owner\'s choice over any reading, and starts nothing again', () => {
    const { template_id } = template();
    write('mail:1', 'Not approved');
    writer.answerByOwner({ ask_id: ask('mail:1'), value: 'rejected' });
    // The rules now read "Not approved" as a yes, wrongly.
    store.updateTemplate(template_id, {
      definition: definition({
        rules: [{ target: { variable: 'answer' }, source: 'body', find: { kind: 'keyword_map', cases: [{ contains: 'approved', value: 'approved' }] } }, ...definition().rules.slice(1)],
      }),
    });
    write('mail:1', 'Not approved', { force: true, may_trigger: false });
    expect(factOf('mail:1')).toMatchObject({ variables: { answer: 'rejected' }, passes: { answer: 'owner' }, complete: true, owner: { state: 'chosen' } });
    expect(events).toHaveLength(2);
    // A kind that lost the value: the choice goes, and nobody is asked about the old email again.
    const spec = store.getCustomType(KIND)!;
    store.saveCustomType({ ...spec, variables: spec.variables.map((variable) => variable.name === 'answer' ? { ...variable, values: ['approved'] } : variable) });
    store.updateTemplate(template_id, { definition: definition() });
    write('mail:1', 'Not approved', { force: true, may_trigger: false });
    expect(factOf('mail:1').variables.answer).toBeNull();
    expect(factOf('mail:1').owner).toBeUndefined();
  });

  it('keeps an open question and how one ended, unless the reading now has the answer', () => {
    const { template_id } = template();
    write('mail:1', 'Ok for me');
    const ask_id = ask('mail:1');
    store.updateTemplate(template_id, { definition: definition({ name: 'Answers' , entrance: { conditions: [{ field: 'subject', op: 'contains', value: 'request' }], variables: [] } }) });
    write('mail:1', 'Ok for me', { force: true, may_trigger: false });
    expect(factOf('mail:1').owner).toEqual({ state: 'asked', at: expect.any(Number), ask_id });
    store.updateTemplate(template_id, {
      definition: definition({
        rules: [{ target: { variable: 'answer' }, source: 'body', find: { kind: 'word_alone', cases: [{ word: 'Ok for me', value: 'approved' }] } }, ...definition().rules.slice(1)],
      }),
    });
    write('mail:1', 'Ok for me', { force: true, may_trigger: false });
    expect(factOf('mail:1')).toMatchObject({ variables: { answer: 'approved' }, passes: { answer: 'rule' } });
    expect(factOf('mail:1').owner).toBeUndefined();
  });

  it('moved to another folder, it takes its question and its choice along', () => {
    template();
    write('mail:1', 'Hm');
    const ask_id = ask('mail:1');
    // The sync read the moved copy first.
    write('mail:9', 'Hm', { may_trigger: false });
    writer.rekeyEmail('work', 'mail:1', 'mail:9');
    expect(factOf('mail:9').owner).toMatchObject({ state: 'asked', ask_id });
    expect(writer.answerByOwner({ ask_id, value: 'approved' })).toBe('taken');
    expect(started().at(-1)).toEqual(['updated', ['answer'], 'approved']);
    write('mail:10', 'Hm', { may_trigger: false });
    writer.rekeyEmail('work', 'mail:9', 'mail:10');
    expect(factOf('mail:10')).toMatchObject({ variables: { answer: 'approved' }, passes: { answer: 'owner' }, complete: true, owner: { state: 'chosen' } });
    expect(store.getThing(factOf('mail:10').thing_id!)?.variables.answer).toBe('approved');
    expect(events).toHaveLength(2);
  });
});

describe('a signature', () => {
  const signed = 'Approved\n\nAna Silva\nHead of Purchasing\nAcme Holding, Lisbon';

  it('is shown once: the owner who chose the word above it need not choose again', () => {
    template();
    write('mail:1', signed);
    const waiting = factOf('mail:1').owner as Extract<MailFactOwnerAsk, { state: 'waiting' }>;
    expect(waiting).toMatchObject({ state: 'waiting', value: 'approved', signature: expect.any(Array) });
    expect(events.filter((event) => (event.record as { answer: unknown }).answer === 'approved')).toEqual([]);
    writer.answerByOwner({ ask_id: ask('mail:1'), value: 'approved', from: 'ana@acme.example' });

    write('mail:2', signed, { email: reply(signed, { in_reply_to: '<request-48@home.example>' }) });
    expect(factOf('mail:2')).toMatchObject({ variables: { answer: 'approved' }, passes: { answer: 'rule' } });
    expect(factOf('mail:2').owner).toBeUndefined();
    // Nobody else's, and no line that was not there.
    write('mail:3', signed, { email: reply(signed, { from_address: 'ben@acme.example', from_name: 'Ana Silva', in_reply_to: '<request-49@home.example>' }) });
    expect(factOf('mail:3').owner).toMatchObject({ state: 'waiting', value: 'approved' });
    const changed = `${signed}\nOnly if it costs less than last year`;
    write('mail:4', changed, { email: reply(changed, { in_reply_to: '<request-50@home.example>' }) });
    expect(factOf('mail:4').owner).toMatchObject({ state: 'waiting' });
  });

  it('is not learned from another choice, nor from "None of these"', () => {
    template();
    write('mail:1', signed);
    writer.answerByOwner({ ask_id: ask('mail:1'), value: 'rejected', from: 'ana@acme.example' });
    write('mail:2', signed, { email: reply(signed, { in_reply_to: '<request-48@home.example>' }) });
    writer.answerByOwner({ ask_id: ask('mail:2'), value: null, from: 'ana@acme.example' });
    write('mail:3', signed, { email: reply(signed, { in_reply_to: '<request-49@home.example>' }) });
    expect(factOf('mail:3').owner).toMatchObject({ state: 'waiting' });
  });
});

describe('with AI on for the answer', () => {
  const ai = { enabled: true, prompt: 'Did they agree?', slots: ['answer'], pool: 'free_only' } as const;
  const settle = (record_id: string, answer: string | null) => {
    const job = store.aiJobsForEmail({ slug: 'work', record_id })[0]!;
    const { fact_id, variables, passes, data, refused } = factOf(record_id);
    return writer.applyAi(job, [{
      fact_id,
      reading: {
        refused,
        variables: { ...variables, answer },
        passes: answer === null ? passes : { ...passes, answer: 'ai' },
        data: data as Readonly<Record<string, unknown>> | null,
        missing: answer === null ? ['answer'] : [],
        complete: answer !== null,
      },
      ai: answer === null ? { state: 'not_read', reason: 'no_model', at: clock } : { state: 'read', filled: ['answer'], at: clock },
    }]);
  };

  it('asks only where the AI did not read one', () => {
    template({ ai });
    write('mail:1', 'Go for it', { email: reply('Go for it', { in_reply_to: '<a@home.example>' }) });
    write('mail:2', 'Thank you', { email: reply('Thank you', { in_reply_to: '<b@home.example>' }) });
    expect(factOf('mail:1')).toMatchObject({ ai: { state: 'waiting' }, owner: { state: 'waiting' } });
    settle('mail:1', 'approved');
    settle('mail:2', null);
    expect(factOf('mail:1')).toMatchObject({ variables: { answer: 'approved' }, passes: { answer: 'ai' } });
    expect(factOf('mail:1').owner).toBeUndefined();
    expect(factOf('mail:2')).toMatchObject({ ai: { state: 'not_read' }, owner: { state: 'waiting', only_thanks: true } });
    expect(store.factsAskingOwner().map((fact) => fact.email.record_id)).toEqual(['mail:2']);
  });
});

describe('the store', () => {
  it('adds the question to a database made before it, and keeps a template\'s `ask_owner`', () => {
    const { template_id } = template();
    expect(store.getTemplate(template_id)?.ask_owner).toBe('answer');
    store.updateTemplate(template_id, { active: false });
    store.updateTemplate(template_id, { active: true });
    expect(createMailFactStore(db).getTemplate(template_id)?.ask_owner).toBe('answer');
    write('mail:1', 'Approved');
    db.exec('DROP INDEX idx_mail_fact_owner; ALTER TABLE mail_fact DROP COLUMN owner_blob; DROP TABLE mail_fact_signature_line;');
    ensureMailFactSchema(db);
    const reopened = createMailFactStore(db);
    expect(reopened.factRecordsForEmail({ slug: 'work', record_id: 'mail:1' })[0]).toMatchObject({ variables: { answer: 'approved' } });
    expect(reopened.factsAskingOwner()).toEqual([]);
    expect(reopened.signatureSeen('ana@acme.example', 'x')).toBe(false);
  });
});
