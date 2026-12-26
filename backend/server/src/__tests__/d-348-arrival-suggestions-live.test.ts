/** D-348 §8.8 slices 4c, 4d — path 2's suggestion on the composed server, and the automation made from it.
 *
 *  ⚠ Driven as the server composes it: the owner forwards three bills from one issuer from Chat, each with a note of
 *  its own (`helpers/arrival-story.ts`); the housekeeping scan keeps the pattern as path 2's; a new bill arrives as
 *  news through the mail sync (Gmail scripted), and its fact, heard on the bus, runs the draft through
 *  `composeArrivalSuggestions`, as compose-listeners composes it, with the owner's free model answering at a scripted
 *  endpoint. The held send is answered through the notification block, as the approval card answers it. */

import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';

import { simpleParser } from 'mailparser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ARRIVAL_SUGGESTIONS_PER_DAY, type ArrivalSuggestion, type RehearsalDocument } from '@recued/contracts';

import { createLLMConfigManager } from '../llm-config.js';
import { ACCOUNTANT, bill, DAY, FORWARD, story, type Live } from './helpers/arrival-story.js';
import {
  bootMailFactsServer,
  mailRecordId,
  type GmailMessage,
  type GmailSent,
} from './helpers/mail-facts-live-server.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const boot = () => bootMailFactsServer([], { sendCapable: true, arrivalSuggestions: true });

const LLM_BASE_URL = 'https://llm.example.test/v1';
const REQUEST = 'Forward this bill to my accountant, and tell her which month it is for.';
const NOTES = ['For October.', 'For November.', 'For December.'];
/** What the draft's AI step is asked, and nothing else is (`arrival-drafts.ts`). */
const DRAFT_ASK = 'for this email, as the owner asks';

/** The owner's free model, answering the draft's ask with `write(body)`; every request body, as it left the server. */
const model = (live: Live, write: (body: string) => string): string[] => {
  createLLMConfigManager(live.storage.db!).upsertPoolEntry({
    id: 'free-1', type: 'api', provider: 'openai-compatible', model: 'test-model', api_key: 'k',
    base_url: LLM_BASE_URL, speed: 'quality', supports_json: true, enabled: true,
  });
  const asked: string[] = [];
  const gmail = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url !== `${LLM_BASE_URL}/chat/completions`) return gmail(input, init);
    const body = typeof init?.body === 'string' ? init.body : '';
    asked.push(body);
    return new Response(JSON.stringify({
      id: 'cmpl-1', object: 'chat.completion', model: 'test-model',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: write(body) } }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  return asked;
};

/** The three forwards, each with its month's note, the owner's request the same each time; then the scan. */
const handled = (live: Live, sent: GmailSent[]) =>
  story(live, sent, (n) => ({ to: [ACCOUNTANT], note: NOTES[n] }), undefined, () => REQUEST);

const forwarded = async (out: GmailSent) => {
  const parsed = await simpleParser(Buffer.from(out.raw));
  return { to: parsed.to && !Array.isArray(parsed.to) ? parsed.to.text : null, subject: parsed.subject, text: parsed.text ?? '' };
};

/** A new bill arrives as news; resolves once its fact has been considered and any suggestion's run holds. */
const arrives = async (live: Live, mailbox: GmailMessage[], message: GmailMessage): Promise<ArrivalSuggestion[]> => {
  await live.receive(mailbox, message);
  await vi.waitFor(async () => {
    await live.arrivalSuggestions!.drained();
    expect(live.facts.factsForEmail({ slug: 'work', record_id: mailRecordId(message.id) }).length).toBeGreaterThan(0);
  }, { timeout: 15_000 });
  await live.arrivalSuggestions!.drained();
  return live.arrivalSuggestions!.suggestions.list({ email: { slug: 'work', record_id: mailRecordId(message.id) } });
};

const settled = async (live: Live, run_id: string): Promise<void> => {
  await vi.waitFor(async () => {
    expect((await live.storage.auditLog!.get(run_id))?.commit_status).not.toMatch(/^(awaiting_approval|running|pending)$/u);
  }, { timeout: 15_000 });
};

describe('D-348 slice 4c — path 2\'s suggestion', () => {
  it('runs the would-be automation on the next bill, holds its send with the note the AI wrote, and sends it on Do it', async () => {
    const live = await boot();
    try {
      const sent: GmailSent[] = [];
      const mailbox = await handled(live, sent);
      expect(sent).toHaveLength(3);
      const asked = model(live, (body) => (body.includes(DRAFT_ASK) ? 'For January.' : 'ok'));

      const [suggestion, ...more] = await arrives(live, mailbox, bill('a4', Date.now() - DAY / 2, 'Acme Power', 'INV-4'));
      expect(more).toEqual([]);
      expect(suggestion).toMatchObject({
        type: 'bill',
        key_value: 'Acme Power',
        recipe_name: 'Forward an email',
        text: 'Prepared as you handled the last three bills from Acme Power.',
        email: { slug: 'work', record_id: mailRecordId('a4') },
        settings: [{ key: 'to', label: 'Forward to', value: ACCOUNTANT }],
        written: [{ key: 'note', label: 'Note', text: 'For January.', editable: true }],
        status: 'waiting',
        accepted_in_a_row: 0,
      });
      expect(typeof suggestion!.ask_id).toBe('string');
      // Nothing happened: the send waits.
      expect(sent).toHaveLength(3);
      // It is with the approvals, as the run it is.
      expect(await live.arrivalSuggestions!.suggestions.list()).toEqual([suggestion]);
      const run = await live.storage.auditLog!.get(suggestion!.run_id);
      expect(run).toMatchObject({ commit_status: 'awaiting_approval', ask_id: suggestion!.ask_id });

      // The model was shown the new email, the owner's request, and the three notes written before.
      const draftAsks = asked.filter((body) => body.includes(DRAFT_ASK));
      expect(draftAsks).toHaveLength(1);
      expect(draftAsks[0]).toContain('Your Acme Power bill INV-4');
      expect(draftAsks[0]).toContain('tell her which month it is for');
      for (const note of NOTES) expect(draftAsks[0]).toContain(note);

      await expect(live.arrivalSuggestions!.suggestions.answer(suggestion!.suggestion_id, 'do_it'))
        .resolves.toEqual({ suggestion_id: suggestion!.suggestion_id, status: 'accepted' });
      await settled(live, suggestion!.run_id);
      expect(sent).toHaveLength(4);
      const out = await forwarded(sent[3]!);
      expect(out.to).toBe(ACCOUNTANT);
      expect(out.subject).toContain('Your Acme Power bill INV-4');
      expect(out.text.startsWith('For January.')).toBe(true);
      const [after] = await live.arrivalSuggestions!.suggestions.list({ email: suggestion!.email });
      expect(after).toMatchObject({ status: 'accepted', accepted_in_a_row: 1 });
      expect(after!.ask_id).toBeUndefined();
      expect(await live.arrivalSuggestions!.suggestions.list()).toEqual([]);
      // Answered, it is answered once.
      await expect(live.arrivalSuggestions!.suggestions.answer(suggestion!.suggestion_id, 'do_it'))
        .rejects.toMatchObject({ code: 'conflict' });
    } finally {
      await live.close();
    }
  }, 120_000);

  it('sends the owner\'s words in place of the AI\'s on Edit, shows them to the next draft, and starts the count again', async () => {
    const live = await boot();
    try {
      const sent: GmailSent[] = [];
      const mailbox = await handled(live, sent);
      const months = ['For January.', 'For February.', 'For March.'];
      let n = 0;
      const asked = model(live, (body) => (body.includes(DRAFT_ASK) ? months[n++]! : 'ok'));

      const [first] = await arrives(live, mailbox, bill('a4', Date.now() - DAY / 2, 'Acme Power', 'INV-4'));
      await live.arrivalSuggestions!.suggestions.answer(first!.suggestion_id, 'do_it');
      await settled(live, first!.run_id);

      const [second] = await arrives(live, mailbox, bill('a5', Date.now() - DAY / 3, 'Acme Power', 'INV-5'));
      expect(second!.written).toEqual([{ key: 'note', label: 'Note', text: 'For February.', editable: true }]);
      // Only what the AI wrote can change, and never to nothing.
      await expect(live.arrivalSuggestions!.suggestions.answer(second!.suggestion_id, 'do_it', { to: 'thief@evil.example' }))
        .rejects.toMatchObject({ code: 'bad_request' });
      await expect(live.arrivalSuggestions!.suggestions.answer(second!.suggestion_id, 'do_it', { note: '  ' }))
        .rejects.toMatchObject({ code: 'bad_request' });
      await expect(live.arrivalSuggestions!.suggestions.answer(second!.suggestion_id, 'do_it',
        { note: 'For February, paid by card.' })).resolves.toMatchObject({ status: 'edited' });
      await settled(live, second!.run_id);
      expect(sent).toHaveLength(5);
      const out = await forwarded(sent[4]!);
      expect(out.to).toBe(ACCOUNTANT);
      expect(out.text.startsWith('For February, paid by card.')).toBe(true);
      expect(out.text).not.toContain('For February.\n');
      expect(out.text).toContain('Your Acme Power bill INV-5 is ready.');
      const [edited] = await live.arrivalSuggestions!.suggestions.list({ email: second!.email });
      expect(edited).toMatchObject({ status: 'edited', accepted_in_a_row: 0,
        written: [{ key: 'note', label: 'Note', text: 'For February, paid by card.' }] });

      // The next draft is shown the owner's words as the newest example, in place of the oldest.
      await arrives(live, mailbox, bill('a6', Date.now() - DAY / 4, 'Acme Power', 'INV-6'));
      const draftAsks = asked.filter((body) => body.includes(DRAFT_ASK));
      expect(draftAsks).toHaveLength(3);
      expect(draftAsks[2]).toContain('For February, paid by card.');
      expect(draftAsks[2]).not.toContain('For October.');
    } finally {
      await live.close();
    }
  }, 120_000);

  it('sends nothing on Not this one; Never for this kind ends it; another issuer, or the sixth of a day, gets none', async () => {
    const live = await boot();
    try {
      const sent: GmailSent[] = [];
      const mailbox = await handled(live, sent);
      model(live, (body) => (body.includes(DRAFT_ASK) ? 'For the month.' : 'ok'));

      const [no] = await arrives(live, mailbox, bill('a4', Date.now() - DAY / 2, 'Acme Power', 'INV-4'));
      await expect(live.arrivalSuggestions!.suggestions.answer(no!.suggestion_id, 'not_this_one'))
        .resolves.toEqual({ suggestion_id: no!.suggestion_id, status: 'declined' });
      await settled(live, no!.run_id);
      expect(sent).toHaveLength(3);
      expect((await live.arrivalSuggestions!.suggestions.list({ email: no!.email }))[0]).toMatchObject({ status: 'declined' });

      // A bill from another issuer was never handled so: nothing.
      expect(await arrives(live, mailbox, bill('b2', Date.now() - DAY / 3, 'Beta Gas', 'BG-2'))).toEqual([]);
      // Nor one older than the last the owner handled, found only now: what came after it was handled by hand.
      expect(await arrives(live, mailbox, bill('a2b', Date.now() - 15 * DAY, 'Acme Power', 'INV-2B'))).toEqual([]);

      const [never] = await arrives(live, mailbox, bill('a5', Date.now() - DAY / 3, 'Acme Power', 'INV-5'));
      await live.arrivalSuggestions!.suggestions.answer(never!.suggestion_id, 'never');
      await settled(live, never!.run_id);
      expect(sent).toHaveLength(3);
      expect(await arrives(live, mailbox, bill('a6', Date.now() - DAY / 4, 'Acme Power', 'INV-6'))).toEqual([]);
      expect((await live.storage.auditLog!.listByRecipe(FORWARD)).length).toBe(3);
    } finally {
      await live.close();
    }
  }, 120_000);

  it(`makes at most ${ARRIVAL_SUGGESTIONS_PER_DAY} a day`, async () => {
    const live = await boot();
    try {
      const sent: GmailSent[] = [];
      const mailbox = await handled(live, sent);
      model(live, (body) => (body.includes(DRAFT_ASK) ? 'For the month.' : 'ok'));
      const made: ArrivalSuggestion[] = [];
      for (let i = 4; i <= ARRIVAL_SUGGESTIONS_PER_DAY + 4; i++) {
        made.push(...await arrives(live, mailbox, bill(`a${i}`, Date.now() - DAY / (i + 1), 'Acme Power', `INV-${i}`)));
      }
      expect(made).toHaveLength(ARRIVAL_SUGGESTIONS_PER_DAY);
      expect(await live.arrivalSuggestions!.suggestions.list()).toHaveLength(ARRIVAL_SUGGESTIONS_PER_DAY);
      expect(sent).toHaveLength(3);
    } finally {
      await live.close();
    }
  }, 180_000);
});

describe('D-348 slice 4d — Make it an automation', () => {
  const ACTOR = JSON.stringify(['token-1', 'webclient']);
  const check = (): void => {};
  const named = (doc: RehearsalDocument) => doc.cases.map((entry) => [entry.name.split(' · ').slice(1).join(' · '), entry.expected]);

  it('saves what was suggested as the owner\'s recipe, armed switched off; switched on, it forwards the next bill with the AI\'s note, asking first', async () => {
    const live = await boot();
    try {
      const sent: GmailSent[] = [];
      const mailbox = await handled(live, sent);
      model(live, (body) => (body.includes(DRAFT_ASK) ? 'For the month on the bill.' : 'ok'));
      // Three suggestions: one approved, one refused, and one still waiting, made an automation from its card.
      const [yes] = await arrives(live, mailbox, bill('a4', Date.now() - DAY / 2, 'Acme Power', 'INV-4'));
      await live.arrivalSuggestions!.suggestions.answer(yes!.suggestion_id, 'do_it');
      await settled(live, yes!.run_id);
      const [no] = await arrives(live, mailbox, bill('a5', Date.now() - DAY / 3, 'Acme Power', 'INV-5'));
      await live.arrivalSuggestions!.suggestions.answer(no!.suggestion_id, 'not_this_one');
      await settled(live, no!.run_id);
      const [waiting] = await arrives(live, mailbox, bill('a6', Date.now() - DAY / 4, 'Acme Power', 'INV-6'));
      expect(sent).toHaveLength(4);
      const ran = (await live.storage.auditLog!.get(waiting!.run_id))!.recipe_id;

      const made = await live.arrivalSuggestions!.suggestions.automate(waiting!.suggestion_id, randomUUID(), ACTOR, check);
      expect(made.rehearsal).toEqual({ saved: true, cases: 7 });

      // The draft the suggestions ran, saved as the owner's recipe, in Kitchen.
      expect(made.recipe_id).toBe(ran);
      expect(live.storage.recipeStore.getStored(made.recipe_id)).toMatchObject({ publisher_id: 'kitchen', source: 'inline' });
      expect(live.storage.recipeStore.get(made.recipe_id)!.metadata?.name).toBe('Forward an email, as you did for bills from Acme Power');
      // Its trigger: on bills from Acme Power, switched off, on a dish with what stayed the same each time.
      const trigger = live.triggers.store.get(made.trigger_id)!;
      expect(trigger).toMatchObject({ recipe_id: made.recipe_id, pattern: 'data.mail_fact.bill.thing.*', dish_id: made.dish_id });
      expect(trigger.filter).toEqual({ 'record.issuer': 'Acme Power' });
      expect(live.triggers.store.ownerEnabled(made.trigger_id)).toBe(false);
      expect(live.execution.executeDeps.dishStore!.get(made.dish_id)).toMatchObject({ recipe_id: made.recipe_id, enabled: true,
        config_overlay: { to: [ACCOUNTANT] } });
      // Every card of the kind says so, the one waiting can still be answered, and the next Acme bill gets no suggestion.
      for (const card of [yes!, no!, waiting!]) {
        expect((await live.arrivalSuggestions!.suggestions.list({ email: card.email }))[0]).toMatchObject({
          automation: { recipe_id: made.recipe_id, trigger_id: made.trigger_id, dish_id: made.dish_id } });
      }
      expect((await live.arrivalSuggestions!.suggestions.list())[0]).toMatchObject({ suggestion_id: waiting!.suggestion_id,
        status: 'waiting' });
      expect(await arrives(live, mailbox, bill('a7', Date.now() - DAY / 5, 'Acme Power', 'INV-7'))).toEqual([]);

      // The rehearsal, saved for the owner: the three handlings, the suggestion approved (the same), the one refused,
      // and the bills left alone; the one still waiting is not known yet.
      const target = { kind: 'trigger' as const, id: made.trigger_id };
      const saved = await live.rehearsal!.read(target, ACTOR, check);
      const document = saved.draft!.document;
      expect(named(document)).toEqual([
        ['Acme Power · one of the three you ran it on', 'start'],
        ['Acme Power · one of the three you ran it on', 'start'],
        ['Acme Power · one of the three you ran it on', 'start'],
        ['Acme Power · you refused what it asked', 'skip'],
        ['Acme Power · you ran it the same way', 'start'],
        ['Acme Power · you left it alone', 'skip'],
        ['Beta Gas · you left it alone', 'skip'],
      ]);

      // Tested: it would start on every Acme bill, so the one refused is a near miss until the owner says otherwise.
      const tested = await live.rehearsal!.test({ target, expected_revision: saved.revision, draft_revision: saved.draft!.revision },
        ACTOR, check);
      expect(tested.comparison.cases.map((entry) => [entry.candidate.verdict, entry.passed])).toEqual([
        ['start', true], ['start', true], ['start', true], ['start', false], ['start', true], ['start', false], ['skip', true],
      ]);
      expect(tested.qualification).toBeNull();
      const accepted: RehearsalDocument = { ...document, cases: document.cases.map((entry) => ({ ...entry,
        expected: entry.name.includes('Acme Power') ? 'start' : entry.expected })) };
      const resaved = await live.rehearsal!.save({ target, expected_revision: tested.revision, expected_live_digest: tested.live_digest,
        request_id: randomUUID(), document: accepted }, ACTOR, check);
      const passed = await live.rehearsal!.test({ target, expected_revision: resaved.revision,
        draft_revision: resaved.saved_draft!.revision }, ACTOR, check);
      expect(passed.comparison.failed).toBe(0);
      const review = await live.rehearsal!.prepare({ target, expected_revision: passed.revision, draft_revision: passed.draft!.revision,
        receipt_id: passed.qualification!.receipt_id }, ACTOR, check);
      await live.rehearsal!.activate({ target, expected_revision: passed.revision, review_id: review.review_id,
        request_id: randomUUID() }, ACTOR, check);
      expect(live.triggers.store.ownerEnabled(made.trigger_id)).toBe(true);
      expect(sent).toHaveLength(4);

      // Switched on: the next Acme bill starts the automation, the AI writes its note, and the forward asks first;
      // approved, it goes to the accountant with that note.
      await live.receive(mailbox, bill('a8', Date.now() - DAY / 6, 'Acme Power', 'INV-8'));
      expect(await live.approveHeld(made.recipe_id)).toBe(1);
      expect(sent).toHaveLength(5);
      const out = await forwarded(sent[4]!);
      expect(out.to).toBe(ACCOUNTANT);
      expect(out.subject).toContain('Your Acme Power bill INV-8');
      expect(out.text.startsWith('For the month on the bill.')).toBe(true);
    } finally {
      await live.close();
    }
  }, 180_000);
});
