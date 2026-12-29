/** D-432 §5 — the owner's words for what a recipe names: a thing, a field, what started it. */
import { describe, expect, it } from 'vitest';

import type { Conflict } from '../compare.js';
import { conflictInWords, fieldInWords, thingInWords } from '../words.js';

const say = (conflict: Partial<Conflict>, starts: readonly string[] = ['data.mail.**.created'], others: readonly string[] = ['B']): string => conflictInWords(
  { kind: 'same_field', thing: 'core.work-entity.task', fields: ['status'], same: true, together: true, copies: false, ...conflict }, others, starts.map((pattern) => ({ pattern })), (mailbox) => `${mailbox}@example.com`);

describe('what a thing and a field are called', () => {
  it.each([
    ['core.work-entity.task', 'task'], ['core.mail', 'email'], ['core.mail.draft', 'email draft'], ['core.data.calendar', 'calendar event'], ['core.storage.file', 'file'],
    ['core.data.form-response', 'form answer'], ['core.crm.deal', 'deal'], ['recued-core/invoice-book.invoice', 'invoice'], ['shopify-catalog.order.note', 'order note'],
    ['zendesk-catalog.sla_policy', 'sla policy'], ['shopify-catalog.draftOrder', 'draft order'],
  ])('%s: %s', (thing, words) => { expect(thingInWords(thing)).toBe(words); });
  it.each([
    ['status', 'status'], ['due_at', 'due date'], ['value.status', 'status'], ['attributes.ownerId', 'owner'], ['relationships.owner.data', 'owner'], ['content', 'content'], ['body', 'content'], ['nextStep', 'next step'],
  ])('%s: the %s', (field, words) => { expect(fieldInWords(field)).toBe(words); });
  it('takes the app\'s own name for a field, in the middle of a sentence', () => {
    expect(fieldInWords('dealstage', 'Deal stage')).toBe('deal stage');
    expect(fieldInWords('link', 'URL of the file')).toBe('URL of the file');
  });
});

describe('what started it, and who is written to', () => {
  const twice = { kind: 'made_twice', fields: ['title'] } as const, person = { kind: 'same_person', step_id: 's', fields: [] } as const;
  it.each([
    [['data.mail.work.message.created'], 'the same email'], [['data.file.**.created'], 'the same file'], [['data.form_response.**.created'], 'the same form answer'],
    [['data.connection.api.hubspot.deal.**.updated'], 'the same deal'], [['data.work.task.item.created'], 'the same task'], [['data.mail_fact.custom_lead.**'], 'the same lead'],
    [['data.mail.**.created', 'data.file.**.created'], 'the same event'], [['run.r.d.completed'], 'the same event'],
  ])('%s: from %s', (starts, words) => { expect(say(twice, starts)).toContain(`from ${words}, with the same title.`); });
  it.each([
    ['data.mail.**.created', 'the person who wrote this email'], ['data.form_response.**.created', 'the person who filled in this form'], ['data.connection.api.x.order.**.created', 'the same person'],
  ])('%s: %s', (start, words) => { expect(say(person, [start])).toBe(`“B” also writes to ${words}. They can get two messages.`); });
  it('says a, or an, by the word after it', () => {
    expect(say({ ...twice, thing: 'recued-core/book.invoice' })).toContain('also makes an invoice from');
    expect(say({ ...twice, thing: 'recued-core/book.user' })).toContain('also makes a user from');
    expect(say(twice)).toContain('also makes a task from');
  });
});

describe('a file one of them moves', () => {
  it('is not where the other looks', () => {
    const file = { thing: 'core.storage.file', fields: [] } as const;
    expect(say({ ...file, kind: 'taken_away' })).toBe('“B” moves or deletes the same file. If it goes first, this step does not find it.');
    expect(say({ ...file, kind: 'takes_away' })).toBe('“B” works on the same file, which this step moves or deletes. If this goes first, “B” does not find it.');
  });
});

describe('the mailboxes both take', () => {
  it.each([
    [['*'], 'new emails'], [['a'], 'new emails to a@example.com'], [['a', 'b'], 'new emails to a@example.com and b@example.com'],
    [['a', 'b', 'c', 'd'], 'new emails to a@example.com, b@example.com and 2 more mailboxes'],
  ])('%s: %s', (mailboxes, words) => { expect(say({ kind: 'gives_way', mailboxes })).toContain(`“B” takes ${words} first.`); });
});
