/** D-419 §5.4 — what came back to an email a goal sent, read from the mail as each kind of mailbox stores it. */
import type { CollectionHealth, CollectionRecord, MailSendClaim } from '@recued/contracts';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { mailRecordIdForSource } from '../../collections/mail/mail-collection.js';
import { createCollectionTable } from '../../collections/table.js';
import { createGoalAnswers, createGoalReplies, createGoalSilence, type GoalRepliesDeps } from '../goal-replies.js';

const SENT_AT = Date.UTC(2027, 0, 4, 10); const HOUR = 3_600_000; const DAY = 24 * HOUR;
const TO = 'billing@acme.example'; const ME = 'me@studio.example';
type Hot = Record<string, unknown>;
const mail = (id: string, hot: Hot = {}, at = SENT_AT + HOUR): CollectionRecord => ({ record_id: mailRecordIdForSource(id), source_id: id, received_at: at, modified_at: at, size_bytes: 1,
  hot_fields: { from: TO, to: [ME], subject: 'Re: Invoice 12', direction: 'inbound', reply_automation: 'v1:unmarked', thread_id: `own-${id}`, ...hot } });
/** Gmail knows the email by an id of its own, IMAP and Microsoft by its Message-ID. */
const GMAIL = { sent: mail('18c0', { from: ME, to: [TO], direction: 'outbound', thread_id: 'T1', rfc_message_id: '18c0@mail.gmail.com' }, SENT_AT), id: '18c0' };
const IMAP = { sent: mail('7@Sent', { from: ME, to: [TO], direction: 'outbound', thread_id: 'made@studio.example', rfc_message_id: 'made@studio.example' }, SENT_AT), id: '<made@studio.example>' };
const report = (action: string, address = TO, original = '18c0@mail.gmail.com'): Hot => ({ from: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification', reply_automation: 'v1:unknown',
  delivery_report_original_id: original, delivery_report: { version: 1, original_message_id: original, original_from: ME, original_recipients: [address], recipients: [{ address, action, status: '5.1.1' }] } });

interface Mailbox { readonly of?: typeof GMAIL; readonly claim?: Partial<MailSendClaim> | null; readonly other?: readonly CollectionRecord[]; readonly now?: number;
  /** How the mailbox it was sent from stands, where that is not read a minute ago; and whether it only sends. */
  readonly health?: Partial<CollectionHealth> | 'broken'; readonly only_sends?: true }
/** What is asked of the owner's mailboxes, about the email the goal sent to `TO`. */
const read = <Out>(rows: readonly CollectionRecord[], over: Mailbox, ask: (deps: GoalRepliesDeps, sent: { to: string; reconciliation_id: string; at: number }) => Out): Out => {
  const db = new Database(':memory:');
  const box = (slug: string, accountEmail: string, stored: readonly CollectionRecord[]) => {
    const table = createCollectionTable({ db, platform: 'mail', slug });
    table.ensureAddressIndex('from'); table.ensureHotFieldIndex('rfc_message_id');
    for (const row of stored) table.upsert(row);
    const health = (): CollectionHealth => {
      if (slug === 'work' && over.health === 'broken') throw new Error('No health.');
      // The other mailbox has not been read for weeks: nobody is asked about it.
      return { state: 'idle', auth_state: 'healthy', last_indexed_at: (over.now ?? SENT_AT + DAY) - 60_000, pending_queue_size: 0, error_count_24h: 0,
        ...(slug === 'work' ? over.health as Partial<CollectionHealth> | undefined : { last_indexed_at: 1 }) } as CollectionHealth;
    };
    return { slug, accountEmail, health, receiveCapable: over.only_sends !== true, get: table.get, list: table.list, inThreads: table.inThreads, newestFrom: (email: string) => table.newestByAddress('from', email),
      findReplyOriginal: (id: string) => table.findByHotFieldIn('rfc_message_id', [id])[0] ?? null };
  };
  const of = over.of ?? GMAIL; const boxes = [box('work', ME, [of.sent, ...rows]), box('home', 'me@home.example', over.other ?? [])];
  const out = ask({ mailboxes: () => boxes, now: () => over.now ?? SENT_AT + DAY,
    claimOf: () => (over.claim === null ? null : { sender_slug: 'work', provider_message_id: of.id, sent_at: SENT_AT, ...over.claim }) }, { to: TO, reconciliation_id: 'goal:1', at: SENT_AT });
  db.close();
  return out;
};
const back = (rows: readonly CollectionRecord[], over: Mailbox = {}) => {
  const came = read(rows, over, (deps, sent) => createGoalReplies(deps)(sent));
  return came === undefined ? undefined : `${came.undelivered === true ? 'returned ' : ''}${came.slug} ${came.from} ${came.subject}`;
};

describe('what came back to an email a goal sent', () => {
  it('is what whoever it went to wrote since, in that conversation or a new one, in any of the owner\'s mailboxes', () => {
    expect(back([])).toBeUndefined();
    expect(back([mail('a', { thread_id: 'T1' })])).toBe(`work ${TO} Re: Invoice 12`);
    expect(back([mail('a', { subject: 'We pay on Friday' })])).toBe(`work ${TO} We pay on Friday`);
    expect(back([], { other: [mail('b', { to: ['me@home.example'], subject: 'We pay on Friday' })] })).toBe(`home ${TO} We pay on Friday`);
    // What they had written before is no answer to it.
    expect(back([mail('a', {}, SENT_AT - HOUR)])).toBeUndefined();
    expect(back([mail('a', {}), mail('b', { subject: 'And one more thing' }, SENT_AT + 2 * HOUR)])).toBe(`work ${TO} And one more thing`);
  });

  // Live, 2026-12-23: the email went out at 13:09:16, and Gmail's report on it was dated 13:09:17, in whole seconds.
  it('⛔ one that names it came after it, whatever its sender\'s clock says', () => {
    const early = (hot: Hot, thread_id = 'T1') => back([mail('a', { ...hot, thread_id }, SENT_AT - 900)]);
    expect(early(report('failed'))).toMatch(/^returned work/u); expect(early(report('failed'), 'T9')).toMatch(/^returned work/u);
    expect(early({ in_reply_to: '18c0@mail.gmail.com' })).toBe(`work ${TO} Re: Invoice 12`); expect(early({ in_reply_to: 'other@mail.gmail.com' })).toBeUndefined();
    expect(early(report('failed', TO, 'other@mail.gmail.com'))).toBeUndefined();
  });

  it('is a colleague\'s answer too, at Gmail and over IMAP, though its own copy in Sent is not here yet', () => {
    const ana = { from: 'Ana@acme.example' };
    expect(back([mail('a', { ...ana, thread_id: 'T1' })])).toBe('work ana@acme.example Re: Invoice 12');
    expect(back([mail('a', { ...ana, thread_id: 'made@studio.example' })], { of: IMAP })).toBe('work ana@acme.example Re: Invoice 12');
    expect(back([mail('a', { ...ana, thread_id: 'made@studio.example' })], { of: { sent: mail('old', {}, 1), id: IMAP.id } })).toBe('work ana@acme.example Re: Invoice 12');
    expect(back([mail('a', { ...ana, thread_id: 'T2' })])).toBeUndefined();
  });

  it('⛔ is no automatic reply, no newsletter, and nothing the owner wrote there', () => {
    expect(back([mail('a', { thread_id: 'T1', reply_automation: 'v1:automatic' })])).toBeUndefined();
    expect(back([mail('a', { reply_automation: 'v1:unknown' })])).toBeUndefined();
    expect(back([mail('a', { thread_id: 'T1', from: ME, direction: 'outbound' }), mail('b', { thread_id: 'T1', from: ME, direction: 'draft' }), mail('c', { thread_id: 'T1', from: 'me@home.example' })])).toBeUndefined();
    // In the conversation itself, one that does not say what it is counts: better one turn too many.
    expect(back([mail('a', { thread_id: 'T1', reply_automation: 'v1:unknown' })])).toBe(`work ${TO} Re: Invoice 12`);
  });

  it('⛔ or the news that it did not arrive, said in a conversation of its own; one that is only late is none', () => {
    expect(back([mail('a', report('failed'))])).toBe('returned work mailer-daemon@googlemail.com Delivery Status Notification');
    expect(back([mail('a', report('failed', TO, 'made@studio.example'))], { of: IMAP })).toMatch(/^returned /u);
    expect(back([mail('a', { ...report('failed'), thread_id: 'T1' })])).toMatch(/^returned /u);
    expect(back([mail('a', { ...report('delayed'), thread_id: 'T1' })])).toBeUndefined();
    expect(back([mail('a', report('failed', 'other@acme.example'))])).toBeUndefined();
    expect(back([mail('a', report('failed', TO, 'another@studio.example'))])).toBeUndefined();
  });

  it('is found by whom it went to when the mailbox knows nothing of it any more', () => {
    expect(back([mail('a')], { claim: null })).toBe(`work ${TO} Re: Invoice 12`);
    expect(back([mail('a')], { claim: { provider_message_id: null, sent_at: null } })).toBe(`work ${TO} Re: Invoice 12`);
  });

  it('⛔ looks a conversation up by its index, not through the whole mailbox', () => {
    const db = new Database(':memory:'); const plans: string[] = []; const prepare = db.prepare.bind(db);
    const table = createCollectionTable({ db, platform: 'mail', slug: 'work' });
    table.upsert(mail('a', { thread_id: 'T1' }));
    db.prepare = ((sql: string) => {
      if (sql.includes('+received_at >')) plans.push(...(prepare(`EXPLAIN QUERY PLAN ${sql}`).all('T1', 0, 20) as { detail: string }[]).map((row) => row.detail));
      return prepare(sql);
    }) as typeof db.prepare;
    expect(table.inThreads(['T1', '', 'T1'], 0).map((row) => row.source_id)).toEqual(['a']);
    expect(plans.join('\n')).toMatch(/SEARCH \S+ USING INDEX idx_\S+_thread_id/u);
    expect(table.inThreads([''], 0)).toEqual([]);
    db.close();
  });
});

// Live, 2026-12-23: a client answered a goal's email, and the owner's AI automation drafted an answer beside the goal's.
describe('whether an email is the goal\'s to answer', () => {
  /** Of the row `id`, whether it is; the newest that came back says the same of itself. */
  const goals = (rows: readonly CollectionRecord[], id: string, over: Mailbox = {}, slug = 'work'): boolean => read(rows, over, (deps, sent) => {
    const record_id = mailRecordIdForSource(id); const newest = createGoalReplies(deps)(sent); const is = createGoalAnswers(deps)(sent, { slug, record_id });
    if (newest?.record_id === record_id && newest.slug === slug) expect(newest.answers_it === true || newest.undelivered === true).toBe(is);
    return is;
  });
  const wrote = (id: string, at: number, hot: Hot = {}) => mail(id, { from: ME, to: [TO], direction: 'outbound', thread_id: 'T1', ...hot }, at);

  it('what comes in its conversation is, from whoever it went to or a colleague, over IMAP too; what they write in another one is not', () => {
    expect(goals([mail('a', { thread_id: 'T1' })], 'a')).toBe(true); expect(goals([mail('a', { thread_id: 'T1', from: 'Ana@acme.example' })], 'a')).toBe(true);
    expect(goals([mail('a', { thread_id: 'made@studio.example' })], 'a', { of: IMAP })).toBe(true);
    expect(goals([mail('a', { thread_id: 'made@studio.example' })], 'a', { of: { sent: mail('old', {}, 1), id: IMAP.id } })).toBe(true);
    expect(goals([mail('a')], 'a')).toBe(false); expect(goals([mail('a', { thread_id: 'T1' }, SENT_AT - HOUR)], 'a')).toBe(false); expect(goals([], 'a')).toBe(false);
    // Nothing is known of what it sent, or it is in the owner's other mailbox.
    expect(goals([mail('a', { thread_id: 'T1' })], 'a', { claim: null })).toBe(false); expect(goals([], 'b', { other: [mail('b', { thread_id: 'T1' })] }, 'home')).toBe(false);
  });

  it('⛔ not once the owner, or an automation of theirs, wrote there after it: what comes then answers that', () => {
    const answer = mail('a', { thread_id: 'T1' }, SENT_AT + 3 * HOUR);
    expect(goals([wrote('own', SENT_AT + 2 * HOUR), answer], 'a')).toBe(false); expect(goals([wrote('own', SENT_AT + 4 * HOUR), answer], 'a')).toBe(true);
    // It names which one it answers: the goal's, though somebody wrote since, or the other one, though the goal wrote since.
    const reminder = wrote('own', SENT_AT - 2 * HOUR, { rfc_message_id: 'own@mail.gmail.com' });
    expect(goals([wrote('own', SENT_AT + 2 * HOUR), mail('a', { thread_id: 'T1', in_reply_to: '18c0@mail.gmail.com' }, SENT_AT + 3 * HOUR)], 'a')).toBe(true);
    expect(goals([reminder, mail('a', { thread_id: 'T1', in_reply_to: 'own@mail.gmail.com' })], 'a')).toBe(false);
    // Theirs, or one that is not here: that says nothing of whose it answers.
    expect(goals([reminder, mail('b', { thread_id: 'T1', rfc_message_id: 'b@acme.example' }), mail('a', { thread_id: 'T1', in_reply_to: 'b@acme.example' }, SENT_AT + 2 * HOUR)], 'a')).toBe(true);
    expect(goals([reminder, mail('a', { thread_id: 'T1', in_reply_to: 'gone@acme.example' })], 'a')).toBe(true);
    // A draft was not sent, and what somebody else sent the owner is not theirs.
    expect(goals([wrote('own', SENT_AT + 2 * HOUR, { direction: 'draft' }), answer], 'a')).toBe(true); expect(goals([wrote('own', SENT_AT + 2 * HOUR, { from: 'ana@acme.example', came_in: true }), answer], 'a')).toBe(true);
  });

  it('⛔ every report on its email is, one that is only late as well, and a report on another email there is not', () => {
    expect(goals([mail('r', report('failed'))], 'r')).toBe(true); expect(goals([mail('r', { ...report('delayed'), thread_id: 'T1' })], 'r')).toBe(true);
    // Of another email to the same person, in the same conversation: this one arrived.
    const other = mail('r', { ...report('failed', TO, 'other@mail.gmail.com'), thread_id: 'T1' });
    expect(goals([other], 'r')).toBe(false); expect(back([other])).toBeUndefined();
    // Its own copy is not here yet, so nothing says which email it is about.
    expect(goals([mail('r', { ...report('failed', TO, 'made@studio.example'), thread_id: 'made@studio.example' })], 'r', { of: { sent: mail('old', {}, 1), id: IMAP.id } })).toBe(true);
  });
});

describe('since when an email a goal sent has had no answer', () => {
  const silent = (rows: readonly CollectionRecord[], over: Mailbox = {}): number | undefined => {
    const since = read(rows, { now: SENT_AT + 9 * DAY, ...over }, (deps, sent) => createGoalSilence(deps)(sent));
    return since === undefined ? undefined : (since - SENT_AT) / DAY;
  };
  const ours = (id: string, days: number, hot: Hot = {}): CollectionRecord => mail(id, { from: ME, to: [TO], direction: 'outbound', ...hot }, SENT_AT + days * DAY);

  it('is when it went, or when the owner\'s side last wrote to them: a reminder of an automation\'s in a conversation of its own, or from another mailbox', () => {
    expect(silent([])).toBe(0);
    expect(silent([ours('a', 2), ours('b', 4)])).toBe(4);
    expect(silent([ours('a', 4, { to: ['ana@else.example'], cc: ['Acme Billing <Billing@acme.example>'] })])).toBe(4);
    expect(silent([], { other: [ours('b', 6, { from: 'me@home.example' })] })).toBe(6);
    // Not one to somebody else, one still being written, one from before, or one that only says it is from the owner.
    expect(silent([ours('a', 2, { to: ['ana@else.example'] }), ours('b', 3, { direction: 'draft' }), ours('c', -1), ours('d', 5, { came_in: true })])).toBe(0);
  });

  it('⛔ is nothing once anything came from there: an answer, a report, an automatic reply or a newsletter', () => {
    expect(silent([mail('a', { thread_id: 'T1' })])).toBeUndefined();
    expect(silent([mail('a', report('failed'))], { now: SENT_AT + 4 * DAY })).toBeUndefined();
    expect(silent([mail('a', { reply_automation: 'v1:automatic' })])).toBeUndefined();
    expect(silent([], { other: [mail('b', { to: ['me@home.example'], reply_automation: 'v1:unknown' })] })).toBeUndefined();
    // An office that answers for them, from another address in the same conversation.
    expect(silent([mail('a', { thread_id: 'T1', from: 'office@acme.example', reply_automation: 'v1:automatic' })])).toBeUndefined();
    // What they had written before it is no answer.
    expect(silent([mail('a', {}, SENT_AT - HOUR)])).toBe(0);
  });

  it('⛔ is not known while the mailbox it went from is not being read: an answer may be waiting there', () => {
    const hours = (ago: number) => ({ health: { last_indexed_at: SENT_AT + 9 * DAY - ago * HOUR } });
    expect(silent([], hours(5))).toBe(0); expect(silent([], hours(7))).toBeUndefined();
    expect(silent([], { health: { auth_state: 'expired' as never } })).toBeUndefined(); expect(silent([], { health: { last_indexed_at: 0 } })).toBeUndefined();
    expect(silent([], { health: { pending_queue_size: 3 } })).toBeUndefined(); expect(silent([], { health: 'broken' })).toBeUndefined();
    // One that only sends gets no answer, and of one that is gone nothing is known.
    expect(silent([], { only_sends: true })).toBeUndefined(); expect(silent([], { claim: null })).toBeUndefined(); expect(silent([], { claim: { sender_slug: 'gone' } })).toBeUndefined();
  });
});
