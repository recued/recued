/** D-417 slice 3 — path 1's offer and arming for files, on the server as it composes itself.
 *
 *  ⚠ Driven as the server composes it: the files come through a scripted Gmail mailbox and a connected folder on a real
 *  disk (`helpers/file-recipes-server.ts`), each is handled by a real run of the shipped "Save a file to a folder" that
 *  asks and is approved, the owner's turns are the chat store's own rows, the housekeeping scan counts them, and the
 *  offers are composed by `composeArrivalOffers` over a real rehearsal store. What it refuses is
 *  `d-417-arrival-file-offers.test.ts`'s. */

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArrivalFileOffer, ArrivalOfferArmed, RecipeDefinition, RehearsalDocument } from '@recued/contracts';

import { askFromChat, call, DAY, scan, SESSION } from './helpers/arrival-story.js';
import {
  ACCOUNTANT, arm, arrivals, fires, mailWithPdf, received, RECEIVED, SAVE, SEND, withServer, type Live,
} from './helpers/file-recipes-server.js';
import { gmailSentCopy, OWNER, type GmailMessage, type GmailSent } from './helpers/mail-facts-live-server.js';
import { watchedFileRecordId } from '../collections/file/watched-folder-collection.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const ACTOR = JSON.stringify(['token-1', 'webclient']);
const check = (): void => {};
const offers = { arrivalOffers: true } as const;

/** The owner's turn: it reads the file and saves it to a folder, which asks. */
const save = (live: Live, turn_id: string, file_id: string, folder: string): Promise<() => Promise<string>> =>
  askFromChat(live, turn_id, SAVE, { file_id, folder }, () => [call('document.read', { file_ref: file_id })], { search: 'save a file' });
const named = (live: Live, filename: string): string =>
  received(live).list({ platform: 'file', slug: 'received', limit: 50 }).find((row) => row.hot_fields.filename === filename)!.record_id;
/** Each scenario as its name goes on after the date, what the trigger did with it, and whether that was as meant. */
const tried = (cases: readonly { name: string; candidate: { verdict: string }; passed: boolean }[]) =>
  cases.map(({ name, candidate, passed }) => [name.split(' · ').slice(1).join(' · '), candidate.verdict, passed]);

/** The owner tests what is saved, meaning each scenario as `mean` says, reviews it and switches it on. */
const switchOn = async (live: Live, armed: ArrivalOfferArmed, mean: (document: RehearsalDocument) => RehearsalDocument) => {
  const target = { kind: 'trigger' as const, id: armed.trigger_id };
  const rehearsal = live.rehearsal!;
  const saved = await rehearsal.read(target, ACTOR, check);
  const first = await rehearsal.test({ target, expected_revision: saved.revision, draft_revision: saved.draft!.revision }, ACTOR, check);
  const resaved = await rehearsal.save({ target, expected_revision: first.revision, expected_live_digest: first.live_digest,
    request_id: randomUUID(), document: mean(saved.draft!.document) }, ACTOR, check);
  const passed = await rehearsal.test({ target, expected_revision: resaved.revision, draft_revision: resaved.saved_draft!.revision }, ACTOR, check);
  expect(passed.comparison.failed).toBe(0);
  const review = await rehearsal.prepare({ target, expected_revision: passed.revision, draft_revision: passed.draft!.revision,
    receipt_id: passed.qualification!.receipt_id }, ACTOR, check);
  await rehearsal.activate({ target, expected_revision: passed.revision, review_id: review.review_id, request_id: randomUUID() }, ACTOR, check);
  expect(live.triggers.store.ownerEnabled(armed.trigger_id)).toBe(true);
  return { tried: tried(first.comparison.cases), qualified: first.qualification !== null };
};

describe('D-417 slice 3 — files that come by email', () => {
  it('offers what the owner did with the last three of a kind, and does it with the next one once they switch it on', () => withServer(async (live, connect) => {
    const now = Date.now();
    const invoice = (n: number, daysAgo: number): GmailMessage => mailWithPdf(`i${n}`, now - daysAgo * DAY, `Invoice ${n}.pdf`, `%PDF-1.4 invoice ${n}\n`);
    const mailbox: GmailMessage[] = [];
    const sent: GmailSent[] = [];
    await live.firstSync(mailbox, sent);
    const folder = await connect();
    // An older one the owner left alone, and another kind, then the three.
    for (const message of [invoice(0, 40), mailWithPdf('t1', now - 35 * DAY, 'Terms.pdf'), invoice(1, 30), invoice(2, 20), invoice(3, 10)]) {
      await live.receive(mailbox, message);
    }
    for (const n of [1, 2, 3]) await (await save(live, `t-i${n}`, named(live, `Invoice ${n}.pdf`), 'Receipts'))();
    expect(folder.receipts()).toEqual(['Invoice 1.pdf', 'Invoice 2.pdf', 'Invoice 3.pdf', 'march.pdf']);
    await scan(live);

    const [offer, ...more] = await live.arrivalOffers!.list();
    expect(more).toEqual([]);
    expect(offer).toMatchObject({
      type: 'file', name_shape: 'invoice #.pdf', recipe_id: SAVE,
      text: 'You ran “Save a file to a folder” on the last three files named like “Invoice 3.pdf” that came by email, with the same settings each time.',
      settings: [{ key: 'folder', label: 'Folder', value: 'Receipts' }],
      turn: { session_id: SESSION, turn_id: 't-i3' },
    });
    expect((offer as ArrivalFileOffer).files.map(({ filename }) => filename)).toEqual(['Invoice 1.pdf', 'Invoice 2.pdf', 'Invoice 3.pdf']);
    // It still asks each time (A10).
    expect(offer!.asks).toHaveLength(1);

    // Armed: switched off, on such files that came by email, with the folder on the recipe's dish.
    const armed = await live.arrivalOffers!.arm(offer!.offer_id, randomUUID(), ACTOR, check);
    expect(armed.rehearsal).toEqual({ saved: true, cases: 5 });
    expect(live.triggers.store.get(armed.trigger_id)).toMatchObject({ recipe_id: SAVE, dish_id: armed.dish_id, pattern: RECEIVED,
      filter: { 'record.origin': 'mail_attachment', 'record.name_shape': 'invoice #.pdf' } });
    expect(live.triggers.store.ownerEnabled(armed.trigger_id)).toBe(false);
    expect(live.execution.executeDeps.dishStore!.get(armed.dish_id)!.config_overlay).toEqual({ folder: 'Receipts' });
    expect(await live.arrivalOffers!.list()).toEqual([]);
    // Off, the next invoice starts nothing.
    await live.receive(mailbox, invoice(4, 5));
    expect(await fires(live, SAVE)).toEqual([]);

    // Its rehearsal, dated by the emails: the trigger would start on the one left alone too, so nothing can be switched
    // on until the owner says what it should do with it.
    const { draft } = await live.rehearsal!.read({ kind: 'trigger', id: armed.trigger_id }, ACTOR, check);
    expect(draft!.document.cases[0]!.name).toBe(`${new Date(now - 30 * DAY).toISOString().slice(0, 10)} · Invoice 1.pdf · one of the three you ran it on`);
    const { tried: first, qualified } = await switchOn(live, armed, (document) => ({ ...document,
      cases: document.cases.map((entry) => (entry.name.includes('Invoice 0.pdf') ? { ...entry, expected: 'start' } : entry)) }));
    expect(first).toEqual([
      ['Invoice 1.pdf · one of the three you ran it on', 'start', true],
      ['Invoice 2.pdf · one of the three you ran it on', 'start', true],
      ['Invoice 3.pdf · one of the three you ran it on', 'start', true],
      ['Invoice 0.pdf · you left it alone', 'start', false],
      ['Terms.pdf · you left it alone', 'skip', true],
    ]);
    expect(qualified).toBe(false);

    // The next one is saved, asking first.
    await live.receive(mailbox, invoice(5, 2));
    expect(await fires(live, SAVE)).toEqual(['held']);
    expect(folder.receipts()).not.toContain('Invoice 5.pdf');
    expect(await live.approveHeld(SAVE)).toBe(1);
    expect(readFileSync(join(folder.root, 'Receipts', 'Invoice 5.pdf'), 'utf8')).toBe('%PDF-1.4 invoice 5\n');

    // Another kind starts nothing; nor does an invoice the owner sends on, whose email is stored with it too.
    const events = arrivals(live);
    await live.receive(mailbox, mailWithPdf('t2', now - DAY, 'Terms.pdf', 'other terms'));
    const { raw } = mailWithPdf('out', now, 'Invoice 6.pdf', '%PDF-1.4 invoice 6\n');
    await live.receive(mailbox, { id: 'out', at: now, labels: ['SENT'],
      raw: raw.replace(/^From:.*$/mu, `From: ${OWNER}`).replace(/^To:.*$/mu, `To: ${ACCOUNTANT}`) });
    expect(events.map(({ record }) => [record?.filename, record?.sent])).toEqual([['Terms.pdf', false], ['Invoice 6.pdf', true]]);
    expect(await fires(live, SAVE)).toEqual(['held']);
  }, [], offers), 120_000);

  /** Every email the owner sends is stored with its files, as any other. */
  it('⛔ an automation that emails every file that comes does not start itself again with the email it sent', () => withServer(async (live) => {
    const mailbox: GmailMessage[] = [];
    const sent: GmailSent[] = [];
    await live.firstSync(mailbox, sent);
    await arm(live, SEND, RECEIVED, { sender_mail_instance: 'work', to: [ACCOUNTANT] });
    await live.receive(mailbox, mailWithPdf('i1', Date.now() - 60_000));
    expect(await live.allowHeldForTrigger(SEND)).toBe(1);
    expect(sent).toHaveLength(1);
    // Its Sent copy comes in with the file as one more received.
    const events = arrivals(live);
    await live.receive(mailbox, gmailSentCopy(sent[0]!, Date.now()));
    expect(events.map(({ record }) => [record?.filename, record?.sent])).toEqual([['invoice.pdf', true]]);
    expect(await fires(live, SEND)).toEqual(['held']);
    expect(sent).toHaveLength(1);
    // The next month's under the same name is another file: it goes.
    await live.receive(mailbox, mailWithPdf('i2', Date.now() - 30_000, 'invoice.pdf', '%PDF-1.4 April'));
    expect(sent).toHaveLength(2);
  }), 60_000);
});

/** The owner, 2026-12-22: "yes" to an automation made by hand leaving out the files in emails they send. */
describe('D-417 — an automation made by hand that emails on each file that comes, with a copy to the owner', () => {
  const FORWARD = 'forward-each-file';
  /** Unlike the shipped send, it keeps no note of the files it sent: only what starts it stops it. */
  const forwardEachFile = {
    recipe_id: FORWARD, version: 1, ttl: 0,
    metadata: { name: 'Forward each file', description: 'Emails each received file on.', author: 'recued-core', supported_platforms: [] },
    variables: {},
    event_triggers: [{ event: RECEIVED }],
    steps: [{ id: 'send', op: 'core.mail.send', args: { sender_mail_instance: 'work', to: [ACCOUNTANT], cc: [OWNER], subject: 'Passed on',
      body: 'See the file.', body_format: 'text', attachments: ['{{context.event.payload.record_id}}'] } }],
    output: { render: [] },
  } as unknown as RecipeDefinition;
  const inInbox = (message: GmailMessage, id: string): GmailMessage =>
    ({ ...message, id, threadId: id, labels: ['INBOX'], raw: `Received: from mx.example by mail.example; ${new Date(message.at).toUTCString()}\r\n${message.raw}` });
  const fromOwner = (message: GmailMessage): GmailMessage => ({ ...message, raw: message.raw.replace(/^From:.*$/mu, `From: ${OWNER}`) });

  it('starts on each that comes, a stranger\'s under the owner\'s address too, which asks, and on no copy of what it sent', () => withServer(async (live) => {
    const mailbox: GmailMessage[] = [];
    const sent: GmailSent[] = [];
    await live.firstSync(mailbox, sent);
    const events = arrivals(live);
    await live.receive(mailbox, mailWithPdf('i1', Date.now() - 60_000));
    expect(await live.allowHeldForTrigger(FORWARD)).toBe(1);
    expect(sent).toHaveLength(1);

    // The Sent copy, and the owner's own copy as a mailbox that keeps the two apart files it.
    const copy = gmailSentCopy(sent[0]!, Date.now());
    await live.receive(mailbox, copy);
    await live.receive(mailbox, inInbox(copy, 'copy'));
    expect(events.map(({ record }) => record?.sent)).toEqual([false, true, true]);
    expect([await fires(live, FORWARD), sent.length]).toEqual([['held'], 1]);

    // A stranger's file under the owner's address, and the owner trying it again with a file it has sent on before.
    await live.receive(mailbox, inInbox(fromOwner(mailWithPdf('forged', Date.now(), 'invoice.pdf', 'MZ')), 'forged'));
    await live.receive(mailbox, { ...fromOwner(mailWithPdf('try', Date.now())), labels: ['SENT', 'INBOX'] });
    expect(events.map(({ record }) => record?.sent)).toEqual([false, true, true, false, false]);
    // Always allowed, but nothing confirms who sent the stranger's (D-341 § 4.14): it waits for the owner.
    expect([await fires(live, FORWARD), sent.length]).toEqual([['held', 'held', 'completed'], 2]);
  }, [forwardEachFile]), 60_000);
});

describe('D-417 slice 3 — a connected folder\'s files', () => {
  /** What it saves is a new file in the very folder it watches, which is the first thing an owner would set up. The
   *  recipe is one Recued ships and its pack is not installed, as on a new server: the live drive got no offer at all
   *  there (2026-12-22), since only an installed recipe's publisher was known. */
  it('⛔ offers it for the folder each was in, and what it then saves inside that folder starts nothing', () => withServer(async (live, connect) => {
    expect(live.storage.recipeStore.getStored(SAVE)).toBeNull();
    await live.firstSync([]);
    const folder = await connect();
    for (const n of [1, 2, 3]) await folder.put(`Scan ${n}.pdf`, `scan ${n}`);
    // A file that just changed is watched for ten seconds before it is taken: the three yeses come together.
    const yeses = [];
    for (const n of [1, 2, 3]) yeses.push(await save(live, `t-s${n}`, watchedFileRecordId('documents', `Scan ${n}.pdf`), 'documents/Receipts'));
    await Promise.all(yeses.map((yes) => yes()));
    for (const n of [1, 2, 3]) await folder.report(`Receipts/Scan ${n}.pdf`);
    await scan(live);

    const [offer] = await live.arrivalOffers!.list();
    expect(offer).toMatchObject({ type: 'file', name_shape: 'scan #.pdf',
      text: 'You ran “Save a file to a folder” on the last three files named like “Scan 3.pdf” in documents, with the same settings each time.' });
    const armed = await live.arrivalOffers!.arm(offer!.offer_id, randomUUID(), ACTOR, check);
    expect(live.triggers.store.get(armed.trigger_id)).toMatchObject({ publisher_id: 'recued-core', pattern: 'data.file.documents.file.created',
      filter: { 'record.folder_shape': '', 'record.name_shape': 'scan #.pdf' } });
    // The copies it made are of another kind: nothing of this one was left alone, so it can be switched on at once.
    const { tried: first, qualified } = await switchOn(live, armed, (document) => document);
    expect(first.slice(0, 3)).toEqual([1, 2, 3].map((n) => [`Scan ${n}.pdf · one of the three you ran it on`, 'start', true]));
    expect(first.slice(3).map(([name, verdict, passed]) => [String(name).split(' · ')[0], verdict, passed]).sort())
      .toEqual([1, 2, 3].map((n) => [`Receipts/Scan ${n}.pdf`, 'skip', true]).concat([['Receipts/march.pdf', 'skip', true]]).sort());
    expect(qualified).toBe(true);

    const events = arrivals(live);
    await folder.put('Scan 4.pdf', 'scan 4');
    await live.triggers.dispatcher.drained();
    expect(await live.allowHeldForTrigger(SAVE)).toBe(1);
    expect(folder.receipts()).toEqual(['Scan 1.pdf', 'Scan 2.pdf', 'Scan 3.pdf', 'Scan 4.pdf', 'march.pdf']);
    // Always allowed now: what it saved, a scan put elsewhere and another kind each start nothing.
    await folder.report('Receipts/Scan 4.pdf');
    await folder.put('Taxes/Scan 5.pdf', 'scan 5');
    await folder.put('Photo 1.jpg', 'a photo');
    await live.triggers.dispatcher.drained();
    expect(events.map(({ record }) => [record?.path, record?.name_shape, record?.folder_shape])).toEqual([
      ['Scan 4.pdf', 'scan #.pdf', ''], ['Receipts/Scan 4.pdf', 'scan #.pdf', 'receipts'],
      ['Taxes/Scan 5.pdf', 'scan #.pdf', 'taxes'], ['Photo 1.jpg', 'photo #.jpg', ''],
    ]);
    expect(await fires(live, SAVE)).toEqual(['held']);
  }, [], { ...offers, onlyShipped: true }), 120_000);
});
