/** D-410 slice 4a — a reply ranks as what its draft promises (§3.4, 8; ruling 7), at the gate (`gridAdmission`'s
 *  `draft`). The grid here is all Auto, so whatever asks, asks because of the draft: every case that tightens is paired
 *  with one that must not. */
import { describe, expect, it } from 'vitest';
import {
  aiAutomationMisreadWords, aiAutomationPromiseWords, aiAutomationReplyTerms, decideInsideAiAutomation, gridAdmission,
  type AdmissionDecision, type AiAutomationDraftReading, type AiAutomationPromise, type AiAutomationSourceContext,
  type ExecutionSource, type GridCell, type GridRow,
} from '../index.js';

const row = (cell: GridCell): GridRow => [cell, cell, cell, cell, cell];
const ALL_AUTO = { preset: 'custom', cells: { routine: row('auto'), normal: row('auto'), important: row('auto'), critical: row('auto') } } as const;
const context = (over: Partial<AiAutomationSourceContext> = {}): AiAutomationSourceContext => ({
  automation_id: 'dsh_desk', incident_rank: 'routine', grid: ALL_AUTO, auto_on: true, ...over,
});
const reactive = { channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: 'recued-core/desk' } as const;
const inside = (over: Partial<AiAutomationSourceContext> = {}): ExecutionSource => ({ ...reactive, ai_automation: context(over) });
// The chat's own base for a write it holds (`tier1Grid`).
const BASE: AdmissionDecision = { verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' } };

const reply = (draft: AiAutomationDraftReading | undefined, source: ExecutionSource | undefined = inside()) => gridAdmission({
  source, op: 'case.reply', risk: 'write', args: { body: 'Hello', to: 'ana@shop.example' },
  terms: aiAutomationReplyTerms('reply'), base: BASE, ...(draft !== undefined ? { draft } : {}),
});
const read = (...promises: AiAutomationPromise[]): AiAutomationDraftReading => ({ read: true, promises, variables: {} });
const promise = (over: Partial<AiAutomationPromise> & Pick<AiAutomationPromise, 'kind'>): AiAutomationPromise =>
  ({ stated: true, unheld: [], ...over });

describe('a draft that promises nothing', () => {
  it('leaves the reply as its own terms rank it, a Reply at 4', () => {
    const plain = reply(undefined);
    expect(reply(read())).toEqual(plain);
    expect(plain?.grid).toMatchObject({ action_rank: 4, term: 'reply' });
  });
});

describe('a promise ranks the reply as what it promises (§3.4, 8)', () => {
  it('a refund ranks as a Refund, and asks every time, since a Refund always asks', () => {
    const decided = reply(read(promise({ kind: 'refund', amount: '40 euros' })));
    expect(decided).toMatchObject({
      verdict: 'ask',
      grid: { action_rank: 5, term: 'refund', cell: 'ask_every_time', action: 'ask' },
      authorization_provenance: { lift_reason: 'term_refund' },
    });
    expect(decided?.grid?.pieces).toEqual(expect.arrayContaining([
      'action: 5, pay or delete (Refund: the reply promises a refund of 40 euros)',
      'asks every time: the reply promises a refund of 40 euros, and Refund always asks',
    ]));
  });

  it('a discount the owner\'s notes state is in pattern: it ranks as Change what\'s owed, and its cell decides', () => {
    const stated = reply(read(promise({ kind: 'change_owed', amount: '10%' })));
    expect(stated).toMatchObject({ verdict: 'admit', grid: { action_rank: 5, term: 'change_owed', cell: 'auto', action: 'run' } });
    // The same discount, which the notes do not state, asks every time.
    const unstated = reply(read(promise({ kind: 'change_owed', amount: '10%', stated: false })));
    expect(unstated).toMatchObject({ verdict: 'ask', grid: { action_rank: 5, cell: 'ask_every_time' } });
    expect(unstated?.grid?.pieces).toContain('asks every time: the reply promises a discount or credit of 10%, which your notes do not state');
  });

  it('a booking is a Make a booking, not a Reply that the grid lets go on its own', () => {
    const decided = reply(read(promise({ kind: 'booking', date: 'Friday 7pm' })));
    expect(decided?.grid).toMatchObject({ action_rank: 4, term: 'make_booking', cell: 'ask_until_learned' });
    expect(decided?.grid?.pieces).toEqual(expect.arrayContaining([
      'action: 4, send outside (Make a booking: the reply promises a booking (Friday 7pm))',
      'Ask until learned instead: only a Reply in the case goes out on its own, and this is not one',
    ]));
  });

  it('the strictest promise decides, and each one out of pattern says why', () => {
    const decided = reply(read(
      promise({ kind: 'booking', stated: false }),
      promise({ kind: 'refund', amount: '40 euros' }),
    ));
    expect(decided?.grid).toMatchObject({ action_rank: 5, term: 'refund', cell: 'ask_every_time' });
    expect(decided?.grid?.pieces).toContain('asks every time: the reply promises a booking, which your notes do not state;'
      + ' the reply promises a refund of 40 euros, and Refund always asks');
  });
});

describe('a promise only ever raises the rank (§7.1\'s direction rule)', () => {
  it('one without a term, in pattern, leaves the reply a Reply at 4, asking nothing more', () => {
    const decided = reply(read(promise({ kind: 'delivery', date: 'Monday' })));
    expect(decided).toEqual(reply(undefined));
  });

  it('one without a term that the notes do not state still asks every time, at the reply\'s rank', () => {
    const decided = reply(read(promise({ kind: 'other', stated: false })));
    expect(decided?.grid).toMatchObject({ action_rank: 4, term: 'reply', cell: 'ask_every_time' });
    expect(decided?.grid?.pieces).toContain('asks every time: the reply promises something, which your notes do not state');
    // Asked by the cell, with no term that always asks.
    expect(decided?.authorization_provenance).toMatchObject({ lift_reason: 'ai_automation_cell' });
  });
});

describe('a tripwire: an amount or a date that neither the notes nor the case\'s emails hold (§3.4, 8)', () => {
  it('ranks the reply 5 and asks every time, even for a promise without a term', () => {
    const decided = reply(read(promise({ kind: 'delivery', date: 'by Monday', unheld: ['date'] })));
    expect(decided?.grid).toMatchObject({ action_rank: 5, cell: 'ask_every_time' });
    expect(decided?.grid?.pieces).toEqual(expect.arrayContaining([
      'action: 5, pay or delete (the reply promises a delivery or a job done (by Monday))',
      'asks every time: the reply promises a delivery or a job done (by Monday), and neither your notes nor the case\'s emails hold its date',
    ]));
  });

  it('wins over the notes stating the promise: a refund of an amount nothing holds asks', () => {
    const decided = reply(read(promise({ kind: 'change_owed', amount: '45 euros', unheld: ['amount'] })));
    expect(decided?.grid).toMatchObject({ action_rank: 5, term: 'change_owed', cell: 'ask_every_time' });
  });
});

describe('a draft the pass could not read', () => {
  it('ranks 5 and asks every time: nothing says what it promises', () => {
    const decided = reply({ read: false });
    expect(decided?.grid).toMatchObject({ action_rank: 5, term: 'reply', cell: 'ask_every_time' });
    expect(decided?.grid?.pieces).toEqual(expect.arrayContaining([
      'action: 5, pay or delete (Recued could not read what the reply promises)',
      'asks every time: Recued could not read what the reply promises',
    ]));
  });
});

describe('outside an AI automation', () => {
  it('the gate\'s own decision stands, whatever a draft says', () => {
    expect(reply({ read: false }, { ...reactive })).toBeUndefined();
  });
});

describe('a promise in the owner\'s words', () => {
  it('names its kind, then its amount and date as the draft states them', () => {
    expect(aiAutomationPromiseWords(promise({ kind: 'refund', amount: '40 euros', date: 'by Friday' })))
      .toBe('a refund of 40 euros (by Friday)');
    expect(aiAutomationPromiseWords(promise({ kind: 'change_owed' }))).toBe('a discount or credit');
  });
});

describe('D-410 part 5e, step 2 — a sales case\'s amounts held to its price (§3.9, checkpoint 2)', () => {
  const priced = (over: Partial<NonNullable<Extract<AiAutomationDraftReading, { read: true }>['priced']>>, ...promises: AiAutomationPromise[]) =>
    ({ ...read(...promises), priced: { unheld: [], lower: [], ...over } });

  it('a reply whose every amount the price holds raises nothing: it ranks as a Reply', () => {
    expect(reply(priced({}))).toEqual(reply(undefined));
  });

  it('an amount the price does not list is a tripwire: it ranks 5 and asks every time, each amount named', () => {
    const decided = reply(priced({ unheld: ['£25', '5%'] }));
    expect(decided).toMatchObject({ verdict: 'ask', grid: { action_rank: 5, cell: 'ask_every_time' } });
    expect(decided?.grid?.pieces).toEqual(expect.arrayContaining([
      'action: 5, pay or delete (the reply states £25 and 5%, which the price your recipe worked out does not list)',
      'asks every time: the reply states £25 and 5%, which the price your recipe worked out does not list',
    ]));
  });

  it('a case with no price asks for every amount, saying why there is none', () => {
    const decided = reply(priced({ unheld: ['£960.00'], none: 'your price recipe needs how many or how much, which this case does not have yet' }));
    expect(decided?.grid?.pieces).toContain('asks every time: the reply states £960.00, and this case has no price: your price'
      + ' recipe needs how many or how much, which this case does not have yet');
    // With no amount in it, a reply in a case with no price raises nothing.
    expect(reply(priced({ none: 'your price recipe gave none' }))).toEqual(reply(undefined));
  });

  it('a total agreed within the price\'s room is Change what\'s owed: its cell decides, and nothing asks every time', () => {
    const decided = reply(priced({ lower: ['£955'] }));
    expect(decided).toMatchObject({ verdict: 'admit', grid: { action_rank: 5, term: 'change_owed', cell: 'auto', action: 'run' } });
    expect(decided?.grid?.pieces).toContain(
      'action: 5, pay or delete (Change what\'s owed: the reply agrees to a lower total, £955, within your price\'s room)');
    // Beside an amount the price does not hold, the term still names it, and the amount asks.
    const both = reply(priced({ lower: ['£955'], unheld: ['£25'] }));
    expect(both).toMatchObject({ verdict: 'ask', grid: { action_rank: 5, term: 'change_owed', cell: 'ask_every_time' } });
    expect(both?.grid?.pieces).toContain('asks every time: the reply states £25, which the price your recipe worked out does not list');
  });

  it('a promise whose amount nothing holds asks by the price, not by the notes: there being one or none, and its date as before', () => {
    const bare = promise({ kind: 'change_owed', amount: 'the lot for 900', unheld: ['amount'] });
    expect(reply(priced({}, bare))?.grid?.pieces).toContain('asks every time: the reply promises a discount or credit of the'
      + ' lot for 900, and the price your recipe worked out does not hold its amount');
    const none = 'your price recipe needs how many or how much, which this case does not have yet';
    expect(reply(priced({ none }, bare))?.grid?.pieces).toContain('asks every time: the reply promises a discount or credit'
      + ` of the lot for 900, and this case has no price: ${none}`);
    // Why there is none is said once: by the reply's other amounts, where there are any.
    expect(reply(priced({ none, unheld: ['£960'] }, bare))?.grid?.pieces).toContain('asks every time: the reply promises a'
      + ' discount or credit of the lot for 900, and this case has no price; the reply states £960, and this case has no'
      + ` price: ${none}`);
    const dated = promise({ kind: 'other', amount: 'the lot for 900', date: 'Monday', unheld: ['amount', 'date'] });
    expect(reply(priced({}, dated))?.grid?.pieces).toContain('asks every time: the reply promises something of the lot for'
      + ' 900 (Monday), and the price your recipe worked out does not hold its amount, and neither your notes nor the'
      + ' case\'s emails hold its date');
    // Unpriced, as before.
    expect(reply(read(dated))?.grid?.pieces).toContain('asks every time: the reply promises something of the lot for 900'
      + ' (Monday), and neither your notes nor the case\'s emails hold its amount or date');
  });

  it('a promise the reading found still ranks as it did beside the price\'s amounts', () => {
    const decided = reply(priced({ lower: ['£955'] }, promise({ kind: 'refund', amount: '£15' })));
    expect(decided).toMatchObject({ grid: { action_rank: 5, term: 'refund', cell: 'ask_every_time' } });
  });
});

describe('D-410 part 5e, step 3 — an amount its price holds, given as something it does not list it as (§3.9)', () => {
  const priced = (over: Partial<NonNullable<Extract<AiAutomationDraftReading, { read: true }>['priced']>>, ...promises: AiAutomationPromise[]) =>
    ({ ...read(...promises), priced: { unheld: [], lower: [], ...over } });

  it('is a tripwire: it ranks 5 and asks every time, saying what the call read it as and what the price lists it as', () => {
    const decided = reply(priced({ misread: [
      { amount: '£4.95', read_as: 'Mug, each', listed_as: ['UK shipping'] },
      { amount: '£96', read_as: null, listed_as: ['Large platter, each'] },
      { amount: '£975.00', listed_as: ['total'] },
    ] }));
    expect(decided).toMatchObject({ verdict: 'ask', grid: { action_rank: 5, cell: 'ask_every_time' } });
    expect(decided?.grid?.pieces).toContain('asks every time: the reply states £4.95 as "Mug, each", which your price lists as'
      + ' "UK shipping"; £96 as something your price does not list it as (it lists it as "Large platter, each"); £975.00,'
      + ' and Recued could not tell what it is for (your price lists it as the total)');
  });

  it('names each line an amount is, and the total as the total, whatever case the call wrote it in', () => {
    expect(aiAutomationMisreadWords([{ amount: '£840', read_as: 'Mug, each', listed_as: ['30 mugs', 'Packed for you', 'total'] }]))
      .toBe('£840 as "Mug, each", which your price lists as "30 mugs", "Packed for you" or the total');
    expect(aiAutomationMisreadWords([{ amount: '£28', read_as: 'Total', listed_as: ['Mug, each'] }]))
      .toBe('£28 as the total, which your price lists as "Mug, each"');
  });

  it('none misread raises nothing; beside a lower total, the term still names it and the misread amount asks', () => {
    expect(reply(priced({ misread: [] }))).toEqual(reply(undefined));
    const both = reply(priced({ lower: ['£955'], misread: [{ amount: '£15', read_as: 'Mug, each', listed_as: ['Delivery'] }] }));
    expect(both).toMatchObject({ verdict: 'ask', grid: { action_rank: 5, term: 'change_owed', cell: 'ask_every_time' } });
    expect(both?.grid?.pieces).toContain('asks every time: the reply states £15 as "Mug, each", which your price lists as "Delivery"');
  });
});

describe('D-410 part 5e, step 4 — the reply\'s own words beside the owner\'s quote (§3.9)', () => {
  const priced = (over: Partial<NonNullable<Extract<AiAutomationDraftReading, { read: true }>['priced']>>, ...promises: AiAutomationPromise[]) =>
    ({ ...read(...promises), priced: { unheld: [], lower: [], ...over } });

  it('an amount of the price\'s lines its own words state is a tripwire: it ranks 5 and asks every time', () => {
    const decided = reply(priced({ restated: ['£96', '12%'], quoted: true }));
    expect(decided).toMatchObject({ verdict: 'ask', grid: { action_rank: 5, cell: 'ask_every_time' } });
    expect(decided?.grid?.pieces).toContain('asks every time: the reply states £96 and 12% in its own words, not in your quote');
  });

  it('a lower total beside the quote asks every time, named as Change what\'s owed; without the quote, its cell decides', () => {
    const decided = reply(priced({ lower: ['£830'], quoted: true }));
    expect(decided).toMatchObject({ verdict: 'ask', grid: { action_rank: 5, term: 'change_owed', cell: 'ask_every_time' } });
    expect(decided?.grid?.pieces).toContain('asks every time: the reply agrees to a lower total, £830, beside your quote,'
      + ' which states your price\'s total');
    expect(reply(priced({ lower: ['£830'] }))).toMatchObject({ verdict: 'admit', grid: { term: 'change_owed', cell: 'auto' } });
  });

  it('the quote put in, and nothing of the price\'s lines in its own words, raises nothing', () => {
    expect(reply(priced({ quoted: true }))).toEqual(reply(undefined));
    expect(reply(priced({ restated: [] }))).toEqual(reply(undefined));
  });
});

describe('D-410 part 5e, step 5 — the quote of the price worked out at the lower total the reply agrees (§3.9)', () => {
  const priced = (over: Partial<NonNullable<Extract<AiAutomationDraftReading, { read: true }>['priced']>>) =>
    ({ ...read(), priced: { unheld: [], lower: [], ...over } });

  it('that total beside its own quote ranks as one within the room: Change what\'s owed, its cell decides', () => {
    const decided = reply(priced({ lower: ['£830'], quoted: true, agreed: true }));
    expect(decided).toMatchObject({ verdict: 'admit', grid: { action_rank: 5, term: 'change_owed', cell: 'auto', action: 'run' } });
    expect(decided?.grid?.pieces).toContain('action: 5, pay or delete (Change what\'s owed: the reply agrees to a lower total,'
      + ' £830, within your price\'s room, with your quote for that total)');
    expect(decided?.grid?.pieces?.some((piece) => piece.includes('beside your quote'))).toBe(false);
  });

  it('beside it, a line\'s amount in the reply\'s own words still asks every time', () => {
    const decided = reply(priced({ lower: ['£830'], restated: ['£960.00'], quoted: true, agreed: true }));
    expect(decided).toMatchObject({ verdict: 'ask', grid: { action_rank: 5, term: 'change_owed', cell: 'ask_every_time' } });
    expect(decided?.grid?.pieces).toContain('asks every time: the reply states £960.00 in its own words, not in your quote');
  });
});

describe('D-410 slice 9 — promises its notes do not state, kept on the decision when a note would have saved the ask (§17.3)', () => {
  it('names each kind once when they alone make it ask every time, in rehearsal too', () => {
    const draft = read(promise({ kind: 'delivery', stated: false }), promise({ kind: 'other', stated: false }),
      promise({ kind: 'delivery', date: 'Friday', stated: false }));
    expect(reply(draft)?.grid).toMatchObject({ cell: 'ask_every_time', action: 'ask', unstated: ['delivery', 'other'] });
    expect(reply(draft, inside({ auto_on: false }))?.grid).toMatchObject({ rehearsal: true, unstated: ['delivery', 'other'] });
  });

  it('none when a note would not have saved it: a promise stated, a tripwire beside it, a Refund, or a cell that asks anyway', () => {
    expect(reply(read(promise({ kind: 'delivery' })))?.grid?.unstated).toBeUndefined();
    // An amount nothing holds asks whatever a note says.
    expect(reply(read(promise({ kind: 'delivery', stated: false }),
      promise({ kind: 'change_owed', amount: '£99', unheld: ['amount'] })))?.grid?.unstated).toBeUndefined();
    // A Refund asks every time until it is lifted, a note or not.
    const refund = reply(read(promise({ kind: 'refund', stated: false })));
    expect(refund?.grid?.cell).toBe('ask_every_time');
    expect(refund?.grid?.unstated).toBeUndefined();
    // A cell that asks every time already.
    const asking = {
      preset: 'custom',
      cells: { routine: row('ask_every_time'), normal: row('ask_every_time'), important: row('ask_every_time'), critical: row('ask_every_time') },
    } as const;
    expect(reply(read(promise({ kind: 'delivery', stated: false })), inside({ grid: asking }))?.grid?.unstated).toBeUndefined();
  });

  it('none when anything else asks every time beside it, and none without the promise it names', () => {
    const decide = (tighten: Record<string, unknown>) => decideInsideAiAutomation({
      automationId: 'dsh_desk', grid: ALL_AUTO, incident: 'routine', action: 4, actionBecause: 'a reply', term: 'reply', tighten,
    });
    const promised = { promise: 'the reply promises a delivery, which your notes do not state', unstated: ['delivery'] };
    expect(decide(promised)).toMatchObject({ cell: 'ask_every_time', unstated: ['delivery'] });
    // A send rule asks too: a note alone would not have saved it.
    const beside = decide({ ...promised, sendRule: 'it answers an email that reads as automatic' });
    expect(beside.cell).toBe('ask_every_time');
    expect(beside.unstated).toBeUndefined();
    // Kinds with no promise among its reasons name nothing that asked.
    const alone = decide({ sendRule: 'it answers an email that reads as automatic', unstated: ['delivery'] });
    expect(alone.cell).toBe('ask_every_time');
    expect(alone.unstated).toBeUndefined();
  });
});
