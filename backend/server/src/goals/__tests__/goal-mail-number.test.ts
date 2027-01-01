/** D-444 §4.2 — a goal's number counted from the facts read from the owner's emails, over the store that keeps them. */
import { describe, expect, it } from 'vitest';

import type { GoalMailNumber, MailFactTypeSpec } from '@recued/contracts';

import { createGoalMailNumbers } from '../goal-mail-number.js';
import { ANY, eur, inbox, LAST, NOW, QUOTES, TOTAL, YES } from './goal-inbox.js';
import { at, TZ } from './goal-world.js';

const said = (value: number, rest: object = {}) => ({ state: 'read', by: 'mail', value, ...rest });

describe('how many emails came to say it', () => {
  it('counts what others wrote, once for each thing they are about', () => {
    const mail = inbox();
    expect(mail.read()).toEqual(said(0));
    mail.came('a', '2027-01-05', { quote_no: '1', answer: 'yes' }, { thing: 'q1' });
    // A second yes to the same quote, and a no to another.
    mail.came('b', '2027-01-07', { quote_no: '1', answer: 'yes' }, { thing: 'q1' });
    mail.came('c', '2027-01-08', { quote_no: '2', answer: 'no' }, { thing: 'q2' });
    mail.came('d', '2027-01-09', { quote_no: '3', answer: 'yes' }, { thing: 'q3' });
    expect(mail.read()).toEqual(said(2));
    expect(mail.read(ANY)).toEqual(said(3));
    // On the day each came to say it.
    expect(mail.numbers.read(YES, LAST).counted?.map((one) => [one.thing_id, one.at])).toEqual([['q3', at('2027-01-09')], ['q1', at('2027-01-05')]]);
  });
  it('leaves out what the owner sent, or Recued for them, before anything is put together', () => {
    const mail = inbox();
    mail.came('a', '2027-01-05', { answer: 'yes' }, { from: 'me@studio.example', direction: 'outbound' });
    mail.came('b', '2027-01-05', { answer: 'yes' }, { direction: 'draft' });
    // From another mailbox of theirs, whose name is written another way.
    mail.boxes.push({ slug: 'home', accountEmail: 'Me@Home.example', receiveCapable: true });
    mail.came('c', '2027-01-05', { answer: 'yes' }, { from: 'me@home.example' });
    expect(mail.read()).toEqual(said(0));
    // A no of the client's, which the owner's own email afterwards does not turn into a yes.
    mail.came('d', '2027-01-06', { quote_no: '1', answer: 'no' }, { thing: 'q1' });
    mail.came('e', '2027-01-07', { quote_no: '1', answer: 'yes' }, { thing: 'q1', from: 'me@studio.example', direction: 'outbound' });
    expect(mail.read()).toEqual(said(0));
    // One that came in, though it carries the owner's own address in Gmail's copy of it.
    mail.came('f', '2027-01-08', { answer: 'yes' }, { direction: 'outbound', came_in: true });
    expect(mail.read()).toEqual(said(1));
  });
  it('counts a thing for as long as it says so: a no after a yes is a no', () => {
    const mail = inbox();
    mail.came('a', '2027-01-05', { quote_no: '1', answer: 'yes' }, { thing: 'q1' });
    expect(mail.read()).toEqual(said(1));
    mail.came('b', '2027-01-07', { quote_no: '1', answer: 'no' }, { thing: 'q1' });
    expect(mail.read()).toEqual(said(0));
    mail.came('c', '2027-01-09', { quote_no: '1', answer: 'yes' }, { thing: 'q1' });
    expect(mail.read()).toEqual(said(1));
    expect(mail.counted()[0]?.at).toBe(at('2027-01-09'));
  });
  it('counts from its first day to the end of its last, by the owner\'s clock', () => {
    const mail = inbox();
    mail.came('a', '2027-01-03T23:59', { answer: 'yes' }); mail.came('b', '2027-01-04T00:00', { answer: 'yes' });
    mail.came('c', '2027-01-31T23:59', { answer: 'yes' }); mail.came('d', '2027-02-01T00:00', { answer: 'yes' });
    expect(mail.read()).toEqual(said(2));
    // An order of before is no new one when it is shipped.
    mail.came('e', '2027-01-02', { quote_no: '9', answer: 'yes' }, { thing: 'q9' });
    mail.came('f', '2027-01-06', { quote_no: '9' }, { thing: 'q9' });
    expect(mail.read()).toEqual(said(2)); expect(mail.read(ANY)).toEqual(said(2));
  });
  it('counts an email that reached two of the owner\'s mailboxes once', () => {
    const mail = inbox(); mail.boxes.push({ slug: 'info', accountEmail: 'info@studio.example', receiveCapable: true });
    mail.came('a', '2027-01-05', { answer: 'yes' }, { message_id: 'one@client.example' });
    mail.came('z', '2027-01-05', { answer: 'yes' }, { message_id: 'one@client.example', box: 'info' });
    expect(mail.read()).toEqual(said(1));
    // Two answers in one email are two.
    mail.came('b', '2027-01-06', { quote_no: '5', answer: 'yes' }, { message_id: 'two@client.example', thing: 'q5' });
    mail.came('b', '2027-01-06', { quote_no: '6', answer: 'yes' }, { message_id: 'two@client.example', thing: 'q6', position: 1 });
    expect(mail.read()).toEqual(said(3));
  });
  it('can ask that every required value was read', () => {
    const mail = inbox(); const whole: GoalMailNumber = { ...ANY, where: { complete: true } };
    mail.came('a', '2027-01-05', { quote_no: '1' }, { thing: 'q1' }); mail.came('b', '2027-01-06', { answer: 'no' });
    expect(mail.read(whole)).toEqual(said(1));
    mail.came('c', '2027-01-07', { quote_no: '1', answer: 'yes' }, { thing: 'q1' });
    expect(mail.read(whole)).toEqual(said(2));
  });
});

describe('one value of theirs, added up', () => {
  it('adds the latest amount of each, and says what it leaves out', () => {
    const mail = inbox();
    mail.came('a', '2027-01-05', { quote_no: '1', answer: 'yes', total: eur('0.10') }, { thing: 'q1' }); mail.came('b', '2027-01-06', { answer: 'yes', total: eur('0.2') });
    expect(mail.read(TOTAL)).toEqual(said(0.3, { unit: 'EUR' }));
    // Its price changed in a later email: the day stays the one of the yes.
    mail.came('c', '2027-01-08', { quote_no: '1', total: eur('1200.00') }, { thing: 'q1' });
    expect(mail.read(TOTAL)).toEqual(said(1200.2, { unit: 'EUR' }));
    expect(mail.counted().find((one) => one.thing_id === 'q1')).toMatchObject({ at: at('2027-01-05'), amount: 1200 });
    mail.came('d', '2027-01-09', { answer: 'yes', total: eur('50', 'USD') }); mail.came('e', '2027-01-09', { answer: 'yes', total: eur('30', 'USD') }); mail.came('f', '2027-01-09', { answer: 'yes' });
    // Of days that do not count, nothing is left out.
    mail.came('g', '2027-02-09', { answer: 'yes' });
    expect(mail.read(TOTAL)).toEqual(said(1200.2, { unit: 'EUR', not_counted: 'Not counted: 1 with no total that could be read and 80 USD.' }));
  });
  it('adds the thousandths of a currency that has them', () => {
    const mail = inbox(); const dinars: GoalMailNumber = { ...TOTAL, add_up: { variable: 'total', currency: 'KWD' } };
    for (const id of ['a', 'b']) mail.came(id, '2027-01-05', { answer: 'yes', total: eur('0.125', 'KWD') });
    expect(mail.read(dinars)).toEqual(said(0.25, { unit: 'KWD' }));
  });
  it('adds plain numbers too, with no currency', () => {
    const mail = inbox(); mail.came('a', '2027-01-05', { answer: 'yes', seats: 3 }); mail.came('b', '2027-01-06', { answer: 'yes', seats: 4 });
    expect(mail.read({ ...YES, add_up: { variable: 'seats' } })).toEqual(said(7));
  });
});

describe('what could not be read', () => {
  it('stands beside the number', () => {
    const mail = inbox();
    mail.came('a', '2027-01-05', { answer: 'yes' }); mail.came('b', '2027-01-06', {}, { ai: 'waiting' }); mail.came('c', '2027-01-06', {}, { ai: 'waiting' });
    mail.came('d', '2027-01-07', {}, { ai: 'not_read' }); mail.came('e', '2027-01-07', { seats: 2 }, { thing: null, template: null });
    // Of a day that does not count, and the owner's own.
    mail.came('f', '2027-01-01', {}, { ai: 'waiting' }); mail.came('g', '2027-01-08', {}, { ai: 'waiting', direction: 'outbound' });
    expect(mail.read()).toEqual(said(1, { not_counted: 'Not counted: 2 emails that AI has still to read, 1 with no answer that could be read and 1 email that may be about something counted already.' }));
  });
  it('makes the reading incomplete while a mailbox is behind, and never lower', () => {
    const mail = inbox(); mail.came('a', '2027-01-05', { answer: 'yes' });
    expect(mail.read()).toEqual(said(1));
    const not = (address: string) => ({ state: 'incomplete', by: 'mail', why: `The mail of ${address} is not up to date here, so something may be missing.` });
    mail.health.work = { last_indexed_at: NOW - 24 * 3_600_000 };
    expect(mail.read()).toEqual(not('me@studio.example'));
    mail.boxes.push({ slug: 'info', accountEmail: 'info@studio.example', receiveCapable: true }, { slug: 'out', accountEmail: 'out@studio.example', receiveCapable: false });
    mail.health.info = { last_indexed_at: null as never }; mail.health.out = { last_indexed_at: null as never };
    expect(mail.read()).toEqual(not('me@studio.example and info@studio.example'));
    // What it had counted is still there for the next one.
    mail.health.work = undefined; mail.health.info = undefined; mail.deleted('a');
    expect(mail.read()).toEqual(said(1));
  });
  it('says so where nothing brings mail, or the kind has gone or changed', () => {
    const mail = inbox(); mail.boxes.splice(0);
    expect(mail.read()).toEqual({ state: 'incomplete', by: 'mail', why: 'No mailbox that brings your mail is connected.' });
    const other = inbox([]);
    expect(other.read()).toEqual({ state: 'failed', by: 'mail', why: 'That kind of email is not here any more. Choose again.' });
    const changed = inbox([{ ...QUOTES, variables: QUOTES.variables.filter((one) => one.name !== 'answer') }]);
    expect(changed.read()).toEqual({ state: 'failed', by: 'mail', why: '“Quote answers” has no such value any more. Choose again what these emails must say.' });
  });
});

describe('an email that is gone', () => {
  it('keeps its day and its amount, and nothing it said', () => {
    const mail = inbox();
    mail.came('a', '2027-01-05', { quote_no: '1042', answer: 'yes', total: eur('100') }, { thing: 'q1', message_id: 'secret@client.example' });
    expect(mail.read(TOTAL)).toEqual(said(100, { unit: 'EUR' }));
    mail.deleted('a');
    expect(mail.read(TOTAL)).toEqual(said(100, { unit: 'EUR' })); expect(mail.read(TOTAL)).toEqual(said(100, { unit: 'EUR' }));
    expect(mail.counted()).toMatchObject([{ thing_id: 'q1', at: at('2027-01-05'), amount: 100 }]);
    expect(JSON.stringify(mail.counted())).not.toMatch(/1042|yes|secret|client/u);
  });
  it('is the same thing as the next email about it', () => {
    const mail = inbox();
    mail.came('a', '2027-01-05', { quote_no: '1042', answer: 'yes', total: eur('100') }, { thing: 'q1' }); mail.read(TOTAL); mail.deleted('a');
    // The writer had nothing left of that thing, so this one is new to it.
    mail.came('b', '2027-01-09', { quote_no: '1042' }, { thing: 'q1_again' });
    expect(mail.read(TOTAL)).toEqual(said(100, { unit: 'EUR' }));
    mail.came('c', '2027-01-10', { quote_no: '1042', answer: 'yes', total: eur('120') }, { thing: 'q1_again' });
    expect(mail.read(TOTAL)).toEqual(said(120, { unit: 'EUR' }));
    expect(mail.counted()).toMatchObject([{ at: at('2027-01-05'), amount: 120 }]);
    // It says no in the end.
    mail.came('d', '2027-01-11', { quote_no: '1042', answer: 'no' }, { thing: 'q1_again' });
    expect(mail.read(TOTAL)).toEqual(said(0, { unit: 'EUR' }));
  });
  it('is no other thing that shares a value with it and differs in another', () => {
    const returns: MailFactTypeSpec = { ...QUOTES, identity: [['quote_no'], ['seats']] }; const mail = inbox([returns]);
    mail.came('a', '2027-01-05', { quote_no: '1', answer: 'yes' }, { thing: 'q1' }); mail.db.prepare('UPDATE mail_fact SET identity_keys_blob=?').run(JSON.stringify(['quote_no=1', 'seats=2']));
    mail.read(); mail.deleted('a');
    mail.came('b', '2027-01-06', { quote_no: '1', answer: 'yes' }, { thing: 'q2' }); mail.db.prepare('UPDATE mail_fact SET identity_keys_blob=?').run(JSON.stringify(['quote_no=1', 'seats=3']));
    expect(mail.read()).toEqual(said(2));
  });
  it('is counted once when it comes back under another name', () => {
    const mail = inbox(); mail.came('a', '2027-01-05', { answer: 'yes' }, { message_id: 'one@client.example' }); mail.read(); mail.deleted('a');
    mail.came('a2', '2027-01-05', { answer: 'yes' }, { message_id: 'one@client.example' });
    expect(mail.read()).toEqual(said(1));
    // As the owner corrects it there.
    mail.corrected('a2', { answer: 'no' });
    expect(mail.read()).toEqual(said(0));
  });
  it('does not make a new thing of an old one', () => {
    const mail = inbox();
    mail.came('a', '2027-01-02', { quote_no: '1', answer: 'yes' }, { thing: 'q1' }); mail.came('b', '2027-01-06', { quote_no: '1', answer: 'yes' }, { thing: 'q1' });
    expect(mail.read()).toEqual(said(0));
    mail.deleted('a');
    expect(mail.read()).toEqual(said(0));
  });
  it('while it is here, says what is read from it now', () => {
    const mail = inbox(); mail.came('a', '2027-01-05', { answer: 'yes' });
    expect(mail.read()).toEqual(said(1));
    mail.corrected('a', { answer: 'no' });
    expect(mail.read()).toEqual(said(0)); expect(mail.counted()).toEqual([]);
    // Moved to another folder, it is the same email.
    mail.corrected('a', { answer: 'yes' }); mail.read();
    mail.store.recordEmailMove('work', 'a', 'a9', NOW); mail.db.prepare('DELETE FROM mail_fact').run(); mail.came('a9', '2027-01-05', { answer: 'no' });
    expect(mail.read()).toEqual(said(0));
  });
});

describe('when it is read again', () => {
  it('is when anything it is counted from changed', () => {
    const mail = inbox(); const seen: string[] = []; const now = (): boolean => { const is = JSON.stringify(mail.numbers.state(YES)); const fresh = !seen.includes(is); seen.push(is); return fresh; };
    now(); expect(now()).toBe(false);
    mail.came('a', '2027-01-05', { answer: 'yes' }); expect(now()).toBe(true);
    mail.corrected('a', { answer: 'no' }); expect(now()).toBe(true);
    mail.health.work = { last_indexed_at: 1 }; expect(now()).toBe(true);
    mail.health.work = undefined; mail.db.prepare('UPDATE mail_fact SET thing_id=NULL').run(); expect(now()).toBe(true);
    expect(now()).toBe(false);
  });
  it('asks each email only once who wrote it', () => {
    const mail = inbox(); for (let i = 0; i < 50; i += 1) mail.came(`m${String(i)}`, '2027-01-05', { answer: 'yes' });
    expect(mail.read(ANY)).toEqual(said(50)); const { reads } = mail.asked;
    mail.numbers.read(ANY, LAST); expect(mail.asked.reads).toBe(reads);
    // The owner adds a mailbox that turns out to be who wrote them.
    mail.boxes.push({ slug: 'client', accountEmail: 'anna@client.example', receiveCapable: false });
    expect(mail.numbers.read(ANY, LAST).reading).toEqual(said(0));
  });
});

describe('an email that comes in for a goal that waits for it', () => {
  const YESES = [{ type: 'custom_quotes' as const, where: { answer: 'yes' } }];
  it('is one that came to say it, and names the kind and the value', () => {
    const mail = inbox(); mail.came('a', '2027-01-05', { answer: 'yes' }); mail.came('b', '2027-01-05', { answer: 'no' });
    expect(mail.numbers.came(mail.event('a'), YESES)).toEqual({ email: { slug: 'work', record_id: 'a', thing_id: 'thing_a' }, text: 'An email came in: “Quote answers”, answer: yes.' });
    expect(mail.numbers.came(mail.event('b'), YESES)).toBeUndefined();
    expect(mail.numbers.came(mail.event('b'), [...YESES, { type: 'custom_quotes' }])?.text).toBe('An email came in: “Quote answers”.');
    expect(mail.numbers.came(mail.event('a', { slug: 'purchase' }), YESES)).toBeUndefined();
    // The answer was there before: only the time of its newest email changed.
    expect(mail.numbers.came(mail.event('a', { event_kind: 'updated', prev: {}, changed_fields: ['last_email_at'] }), YESES)).toBeUndefined();
  });
  it('is not one the owner sent, nor a mailbox\'s old mail; one that arrives late is, whatever its date', () => {
    const mail = inbox(); mail.came('a', '2027-01-05', { answer: 'yes' }); mail.came('own', '2027-01-05', { answer: 'yes' }, { direction: 'outbound' }); mail.came('late', '2026-12-03', { answer: 'yes' });
    expect(mail.numbers.came(mail.event('own'), YESES)).toBeUndefined(); expect(mail.numbers.came(mail.event('late'), YESES)).toBeDefined();
    expect(mail.numbers.came(mail.event('a', { origin: 'backfill' }), YESES)).toBeUndefined(); expect(mail.numbers.came(mail.event('a', { in_drain: true }), YESES)).toBeUndefined();
    expect(mail.numbers.came(mail.event('a'), YESES)).toBeDefined();
  });
});

describe('what a goal can choose from', () => {
  it('is the owner\'s kinds and the templates that read them', () => {
    const mail = inbox();
    expect(mail.numbers.choices()).toEqual({ types: [QUOTES], templates: [] });
    expect(mail.numbers.problem(YES)).toBeUndefined(); expect(mail.numbers.problem({ type: 'custom_other' })).toBe('That kind of email is not here any more. Choose again.');
    const none = createGoalMailNumbers({ facts: () => undefined, mailboxes: () => [], timeZone: () => TZ, now: () => NOW });
    expect(none.choices()).toBeUndefined(); expect(none.problem(YES)).toBe('Recued reads no emails here.');
    expect(none.read(YES, LAST).reading).toEqual({ state: 'failed', by: 'mail', why: 'Recued reads no emails here.' });
  });
});
