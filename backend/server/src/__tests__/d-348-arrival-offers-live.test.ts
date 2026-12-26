/** D-348 §8 slice 2 — path 1's offer and arming on the composed server.
 *
 *  ⚠ Driven as the server composes it: the bills are read into facts by the mail sync (Gmail scripted,
 *  `helpers/mail-facts-live-server.ts`), each forward is a real run of the shipped "Forward an email" that asks and
 *  is approved, the owner's turns are the chat store's own rows, the housekeeping scan counts them, and the offers
 *  are composed by `composeArrivalOffers`, as compose-listeners composes them, over a real rehearsal store. */

import { randomUUID } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ARRIVAL_OFFER_ASK_WHY,
  ARRIVAL_OFFER_QUESTION,
  type RehearsalDocument,
} from '@recued/contracts';

import { ACCOUNTANT, bill, DAY, FORWARD, SESSION, story } from './helpers/arrival-story.js';
import {
  bootMailFactsServer,
  mailRecordId,
  type GmailSent,
} from './helpers/mail-facts-live-server.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const ACTOR = JSON.stringify(['token-1', 'webclient']);
const check = (): void => {};

const boot = () => bootMailFactsServer([], { sendCapable: true, arrivalOffers: true });

describe('D-348 slice 2 — path 1\'s offer', () => {
  it('offers to do automatically what the owner ran on the last three bills from one issuer, and "never" ends it', async () => {
    const live = await boot();
    try {
      const sent: GmailSent[] = [];
      await story(live, sent, () => ({ to: [ACCOUNTANT], note: 'For the books' }));
      expect(sent).toHaveLength(3);
      const offers = await live.arrivalOffers!.list();
      expect(offers).toHaveLength(1);
      const [offer] = offers;
      expect(offer).toMatchObject({
        type: 'bill',
        key_field: 'issuer',
        key_value: 'Acme Power',
        recipe_id: FORWARD,
        recipe_name: 'Forward an email',
        text: 'You ran “Forward an email” on the last three bills from Acme Power, with the same settings each time.',
        question: ARRIVAL_OFFER_QUESTION,
        // The email's own two settings come from each fact; the defaults (Cc) are left out.
        settings: [{ key: 'to', label: 'Forward to', value: ACCOUNTANT }, { key: 'note', label: 'Note', value: 'For the books' }],
        // Under the third forward's answer (A5).
        turn: { session_id: SESSION, turn_id: 't-a3' },
        emails: ['a1', 'a2', 'a3'].map((id) => ({ email: { slug: 'work', record_id: mailRecordId(id) } })),
      });
      // The send still asks each time (A10), with why.
      expect(offer!.asks.length).toBeGreaterThan(0);
      expect(offer!.asks.every((ask) => ask.why === ARRIVAL_OFFER_ASK_WHY.outside)).toBe(true);

      // Offered again until answered; "never" ends it for good (A5), and arming it is refused.
      expect((await live.arrivalOffers!.list()).map((entry) => entry.offer_id)).toEqual([offer!.offer_id]);
      live.arrivalOffers!.never(offer!.offer_id);
      expect(await live.arrivalOffers!.list()).toEqual([]);
      await expect(live.arrivalOffers!.arm(offer!.offer_id, randomUUID(), ACTOR, check)).rejects.toMatchObject({ code: 'conflict' });
      expect(live.triggers.store.list().filter((trigger) => trigger.recipe_id === FORWARD)).toEqual([]);
    } finally {
      await live.close();
    }
  }, 120_000);

  it('offers it when the model ran one of the three through recipe.run (slice 3, found live)', async () => {
    const live = await boot();
    try {
      const sent: GmailSent[] = [];
      // Live, the model forwarded the first bill with "Forward an email" itself, the address as a list and Cc given
      // empty, and the next two with recipe.run naming it, the address as text and Cc left out. Each run ran with the
      // same list and Cc empty: the same way.
      await story(live, sent, (n) => (n === 0 ? { to: [ACCOUNTANT], cc: [] } : { to: ACCOUNTANT }), (n) => n > 0);
      expect(sent).toHaveLength(3);
      const offers = await live.arrivalOffers!.list();
      expect(offers).toHaveLength(1);
      expect(offers[0]).toMatchObject({
        type: 'bill', key_value: 'Acme Power', recipe_id: FORWARD,
        text: 'You ran “Forward an email” on the last three bills from Acme Power, with the same settings each time.',
        turn: { session_id: SESSION, turn_id: 't-a3' },
      });
      expect(offers[0]!.settings).toContainEqual({ key: 'to', label: 'Forward to', value: ACCOUNTANT });
      // Armed in the shape the recipe declares: a run a fact starts reads `to.0` as the address.
      const armed = await live.arrivalOffers!.arm(offers[0]!.offer_id, randomUUID(), ACTOR, check);
      expect(live.execution.executeDeps.dishStore!.get(armed.dish_id)!.config_overlay).toEqual({ to: [ACCOUNTANT] });
    } finally {
      await live.close();
    }
  }, 120_000);

  it('offers nothing when a setting names the email, or the settings were not the same each time', async () => {
    const live = await boot();
    try {
      const sent: GmailSent[] = [];
      // A note naming each email is the same once the email is put aside (§8.4): the scan sees three the same way.
      // Armed, it would name the third email on every bill, so nothing is offered (a fixed note is: the test above).
      await story(live, sent, (n) => ({ to: [ACCOUNTANT], note: `Bill ${mailRecordId(['a1', 'a2', 'a3'][n]!)}` }));
      expect(live.collection.arrivalOfferSources!.patterns()).toHaveLength(1);
      expect(live.execution.executeDeps.recipeStore.getStored(FORWARD)).not.toBeNull();
      expect(await live.arrivalOffers!.list()).toEqual([]);
    } finally {
      await live.close();
    }
    const other = await boot();
    try {
      // The third went to someone else: no three the same way, so the scan keeps no pattern.
      await story(other, [], (n) => ({ to: [n === 2 ? 'boss@firm.example' : ACCOUNTANT] }));
      expect(other.collection.arrivalOfferSources!.patterns()).toEqual([]);
      expect(await other.arrivalOffers!.list()).toEqual([]);
    } finally {
      await other.close();
    }
  }, 240_000);

  it('2026-12-25 — offers nothing for a sender whose address only looks like one the owner knows', async () => {
    // Acme Power bills from acme-power.example. Someone the owner saved at acmepower.example casts doubt on that; someone
    // who came after them, and whom the owner never saved, does not.
    for (const [saved, offered] of [[true, 0], [false, 1]] as const) {
      const live = await boot();
      try {
        live.app.contactStoreRef!.upsertManual({ email: 'billing@acmepower.example' }, Date.now(), saved ? { saved_by_owner: true } : {});
        await story(live, [], () => ({ to: [ACCOUNTANT] }));
        expect(await live.arrivalOffers!.list(), saved ? 'saved' : 'not saved').toHaveLength(offered);
      } finally {
        await live.close();
      }
    }
  }, 240_000);
});

describe('D-348 slice 2 — arming: a switched-off trigger, rehearsed against past bills', () => {
  it('runs nothing until the owner\'s review in rehearsal switches it on; then the next bill is forwarded, asking first', async () => {
    const live = await boot();
    try {
      const sent: GmailSent[] = [];
      const mailbox = await story(live, sent);
      const [offer] = await live.arrivalOffers!.list();
      const armed = await live.arrivalOffers!.arm(offer!.offer_id, randomUUID(), ACTOR, check);
      expect(armed.rehearsal).toEqual({ saved: true, cases: 5 });

      // The trigger: on bills from Acme Power, switched off, on the recipe's main dish with the forward's settings.
      const trigger = live.triggers.store.get(armed.trigger_id)!;
      expect(trigger).toMatchObject({ recipe_id: FORWARD, pattern: 'data.mail_fact.bill.thing.*', dish_id: armed.dish_id });
      expect(trigger.filter).toEqual({ 'record.issuer': 'Acme Power' });
      expect(live.triggers.store.ownerEnabled(armed.trigger_id)).toBe(false);
      const dish = live.execution.executeDeps.dishStore!.get(armed.dish_id)!;
      expect(dish).toMatchObject({ recipe_id: FORWARD, is_default: true, enabled: true, config_overlay: { to: [ACCOUNTANT] } });
      // Answered: not offered again, and a second press gets what the first made.
      expect(await live.arrivalOffers!.list()).toEqual([]);
      await expect(live.arrivalOffers!.arm(offer!.offer_id, randomUUID(), ACTOR, check)).resolves.toMatchObject({
        trigger_id: armed.trigger_id, dish_id: armed.dish_id,
      });
      expect(live.triggers.store.list().filter((row) => row.recipe_id === FORWARD)).toHaveLength(1);

      // The rehearsal, saved for the owner: the three bills it would start on, the older Acme bill left alone, and
      // the other issuer's.
      const target = { kind: 'trigger' as const, id: armed.trigger_id };
      const saved = await live.rehearsal!.read(target, ACTOR, check);
      const document = saved.draft!.document;
      expect(document.candidate).toEqual({ kind: 'trigger', enabled: true, pattern: 'data.mail_fact.bill.thing.*',
        filter: { 'record.issuer': 'Acme Power' }, fields: null, watch_interval_ms: null });
      const expected = (doc: RehearsalDocument) => doc.cases.map((entry) => [entry.name.split(' · ').slice(1).join(' · '), entry.expected]);
      expect(expected(document)).toEqual([
        ['Acme Power · one of the three you ran it on', 'start'],
        ['Acme Power · one of the three you ran it on', 'start'],
        ['Acme Power · one of the three you ran it on', 'start'],
        ['Acme Power · you left it alone', 'skip'],
        ['Beta Gas · you left it alone', 'skip'],
      ]);

      // Tested: the trigger would also start on the Acme bill the owner left alone. A near miss fails, so nothing
      // can be switched on from it until the owner says what it should do.
      const tested = await live.rehearsal!.test({ target, expected_revision: saved.revision, draft_revision: saved.draft!.revision }, ACTOR, check);
      expect(tested.comparison.cases.map((entry) => [entry.candidate.verdict, entry.passed])).toEqual([
        ['start', true], ['start', true], ['start', true], ['start', false], ['skip', true],
      ]);
      expect(tested.qualification).toBeNull();
      expect(sent).toHaveLength(3);

      // The owner wants that one forwarded too: tested again, reviewed and switched on.
      const accepted: RehearsalDocument = { ...document, cases: document.cases.map((entry, i) => (i === 3 ? { ...entry, expected: 'start' } : entry)) };
      const resaved = await live.rehearsal!.save({ target, expected_revision: tested.revision, expected_live_digest: tested.live_digest,
        request_id: randomUUID(), document: accepted }, ACTOR, check);
      const passed = await live.rehearsal!.test({ target, expected_revision: resaved.revision, draft_revision: resaved.saved_draft!.revision }, ACTOR, check);
      expect(passed.comparison.failed).toBe(0);
      const review = await live.rehearsal!.prepare({ target, expected_revision: passed.revision, draft_revision: passed.draft!.revision,
        receipt_id: passed.qualification!.receipt_id }, ACTOR, check);
      await live.rehearsal!.activate({ target, expected_revision: passed.revision, review_id: review.review_id, request_id: randomUUID() }, ACTOR, check);
      expect(live.triggers.store.ownerEnabled(armed.trigger_id)).toBe(true);

      // The next Acme bill starts the forward, which asks first; approved, it goes to the accountant.
      await live.receive(mailbox, bill('a4', Date.now() - DAY, 'Acme Power', 'INV-4'));
      expect(await live.approveHeld(FORWARD)).toBe(1);
      expect(sent).toHaveLength(4);
      // Another issuer's bill starts nothing.
      await live.receive(mailbox, bill('b2', Date.now() - DAY / 2, 'Beta Gas', 'BG-2'));
      expect(await live.heldRuns(FORWARD)).toEqual([]);
      expect(sent).toHaveLength(4);
    } finally {
      await live.close();
    }
  }, 180_000);
});
