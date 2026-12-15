/** D-410 part 5d, step 4d — a paid-documents automation's What it does (§7.6, §17.3): each piece in the owner's words,
 *  in an email automation's sections, with the keys the Set up page reads. The server's reads are
 *  `backend/server/src/__tests__/d-410-part-5d-composed.test.ts`'s. */
import { describe, expect, it } from 'vitest';

import {
  aiAutomationPaidDocumentsWhatItDoes, aiAutomationSetupLine, aiAutomationWhatItDoes, GRID_PRESETS,
  type AiAutomationPaidDocumentsWhatFacts, type AiAutomationWhatFacts, type AiAutomationWhatItDoes, type GridCell,
} from '../index.js';

const NOW = Date.UTC(2026, 11, 11, 12);
const facts = (over: Partial<AiAutomationPaidDocumentsWhatFacts> = {}): AiAutomationPaidDocumentsWhatFacts => ({
  automation_id: 'dsh_docs',
  name: 'Paid briefs',
  settings: { switched_over: true, grid: { preset: 'balanced' } },
  dish_on: true,
  offer: null,
  shared: [],
  mode: 'static',
  ask_channels: ['ui', 'telegram'],
  paused_all: { ai: false, server: false },
  now: NOW,
  ...over,
});
const page = (over: Partial<AiAutomationPaidDocumentsWhatFacts> = {}): AiAutomationWhatItDoes =>
  aiAutomationPaidDocumentsWhatItDoes(facts(over));
/** Each section's lines, as `key: text`. */
const said = (what: AiAutomationWhatItDoes, section: string): Record<string, string> =>
  Object.fromEntries((what.sections.find((each) => each.key === section)?.lines ?? []).map((line) => [line.key, line.text]));
const keys = (what: AiAutomationWhatItDoes, section: string): string[] => Object.keys(said(what, section));

describe('D-410 part 5d, step 4d — a paid-documents automation\'s What it does', () => {
  it('its sections are an email automation\'s, with what else works its orders, in order, empty ones left out', () => {
    const what = page({ shared: [{ automation_id: 'dsh_two', name: 'Second desk' }] });
    expect(what.automation_id).toBe('dsh_docs');
    expect(what.name).toBe('Paid briefs');
    expect(what.sections.map((section) => [section.key, section.title])).toEqual([
      ['reads', 'What it reads'],
      ['on_its_own', 'What it does on its own'],
      ['always_asks', 'What always asks'],
      ['tells_you', 'When it tells you'],
      ['others', 'What else works its orders'],
      ['missing', 'What is missing'],
    ]);
    // Nothing missing (a messenger among its channels, no one sharing its orders): no such section.
    expect(page().sections.map((section) => section.key)).not.toContain('missing');
  });

  it('what it reads: the orders it works, what it reads of each, and how its dish makes each document', () => {
    expect(said(page(), 'reads')).toEqual({
      source: 'It works each order paid for an offer no other automation names, as a case.',
      order: 'From each order it reads what was paid, the answers on its form, and the email Stripe has for the payer.',
      document: 'Its dish makes each document from its template, filled in with the form\'s answers: no AI reads them.',
    });
    const named = page({ offer: { offer_id: 'brief', display_name: 'One research brief', document: true, state: 'active' } });
    expect(said(named, 'reads').source).toBe('It works each order paid for “One research brief” as a case.');
    expect(said(page({ mode: 'ai' }), 'reads').document).toBe('Its dish makes each document from its template with a draft'
      + ' its AI writes from the form\'s answers, so those answers go to the AI your recipes\' AI steps run on.');
    const unread = page({ mode: 'unreadable', offer: 'unreadable' });
    expect(unread.sections[0]!.lines.filter((line) => line.unreadable === true).map((line) => line.key)).toEqual(['source', 'document']);
  });

  it('not switched over: today\'s rules are missing, and it says what it would work once switched over', () => {
    const what = page({ settings: { switched_over: false, grid: { preset: 'balanced' } } });
    expect(said(what, 'missing').switched_over).toBe('It keeps today\'s rules until you switch it over: you make and send'
      + ' each paid document yourself.');
    expect(said(what, 'reads').source).toBe('Once you switch it over, it works each order paid for an offer no other'
      + ' automation names, as a case.');
  });

  it('an offer that brings it no order is missing: switched off, gone, not a document offer, or not on sale', () => {
    expect(said(page({ dish_on: false }), 'missing').source).toBe('It is switched off, so no paid order reaches it.');
    expect(keys(page({ dish_on: false }), 'reads')).not.toContain('source');
    expect(said(page({ offer: { offer_id: 'old', gone: true } }), 'missing').source).toBe('The offer it names is no longer'
      + ' one of yours, so no order reaches it. Name another in its settings.');
    expect(said(page({ offer: { offer_id: 'call', display_name: 'A call', document: false, state: 'active' } }), 'missing').source)
      .toBe('“A call” is not a document offer, so no order of it reaches it. Name another in its settings.');
    for (const [state, words] of [['draft', 'a draft'], ['paused', 'paused'], ['archived', 'archived']] as const) {
      const what = page({ offer: { offer_id: 'brief', display_name: 'One research brief', document: true, state } });
      expect(said(what, 'reads').source).toBe('It works each order paid for “One research brief” as a case.');
      expect(said(what, 'missing').offer).toBe(`“One research brief” is ${words}, so no one can buy it now, and no new`
        + ' order of it comes.');
    }
  });

  it('on its own: in rehearsal it asks before each document; with Auto on, as its grid\'s Routine cell for creating', () => {
    expect(said(page(), 'on_its_own').rehearsal).toBe('Nothing yet: it is in rehearsal, so it asks you before it makes each'
      + ' document.');
    // Slice 10, part 4 — Auto, switched on from its review.
    const AUTO = { on_at: NOW - 1000 };
    expect(said(page({ settings: { switched_over: true, grid: { preset: 'balanced' }, auto: AUTO } }), 'on_its_own').auto)
      .toBe('Auto is on: it makes each paid order\'s document without asking you, as its grid lets a Routine case create'
        + ' inside Recued.');
    // Not switched over, its Auto is not on: it keeps today's rules.
    expect(keys(page({ settings: { switched_over: false, grid: { preset: 'balanced' }, auto: AUTO } }), 'on_its_own'))
      .toContain('rehearsal');
    const withCell = (cell: GridCell): string => {
      const cells = { ...GRID_PRESETS.balanced, routine: [GRID_PRESETS.balanced.routine[0], cell, ...GRID_PRESETS.balanced.routine.slice(2)] };
      return said(page({ settings: { switched_over: true, grid: { preset: 'custom', cells } as never, auto: AUTO } }), 'on_its_own').auto!;
    };
    expect(withCell('notify_first')).toBe('Auto is on: it tells you before it makes each paid order\'s document, and makes'
      + ' it unless you stop it.');
    expect(withCell('ask_until_learned')).toBe('Auto is on, and its grid asks you before it makes each document until your'
      + ' approvals teach it.');
    expect(withCell('ask_every_time')).toBe('Auto is on, and its grid asks you before it makes each document.');
    expect(withCell('not_allowed')).toBe('Auto is on, but its grid lets a Routine case create nothing, so each order waits'
      + ' for you to make its document.');
    // Its grid, and what a no does.
    expect(said(page(), 'on_its_own').grid).toBe('Its grid is Balanced, one of Recued\'s presets. A paid order is a Routine'
      + ' case, and one under dispute Important at least.');
    expect(said(page({ settings: { switched_over: true, grid: { preset: 'custom', cells: GRID_PRESETS.cautious } as never } }),
      'on_its_own').grid).toBe('Its grid is your own. A paid order is a Routine case, and one under dispute Important at least.');
    expect(said(page(), 'on_its_own').held).toBe('An order you answer Not this one is yours from then on: it does nothing'
      + ' more in its case.');
  });

  it('slice 7, part 4 — its send is learned per template, as its grid\'s Routine cell for a send lets it (Ask until learned at'
    + ' most: a document is no Reply)', () => {
    const learned = 'Sending each document asks you, with the document to read first, until you approve 3 made from one'
      + ' template: once Auto is on, that template\'s documents then go without asking for 30 days. Another template, or the'
      + ' same one in the other mode, is learned again.';
    expect(said(page(), 'on_its_own').send).toBe(learned);
    // Hands-off's Auto is capped as Balanced's Ask until learned is; with Auto on, no "once".
    expect(said(page({ settings: { switched_over: true, grid: { preset: 'hands_off' } } }), 'on_its_own').send).toBe(learned);
    expect(said(page({ settings: { switched_over: true, grid: { preset: 'balanced' }, auto: { on_at: NOW - 1000 } } }), 'on_its_own').send)
      .toBe(learned.replace('once Auto is on, ', ''));
    const withSend = (cell: GridCell): string => said(page({ settings: { switched_over: true, grid: { preset: 'custom',
      cells: { ...GRID_PRESETS.balanced, routine: ['auto', 'auto', 'auto', cell, 'ask_every_time'] } } as never } }), 'on_its_own').send!;
    expect(withSend('notify_first')).toBe(learned);
    expect(withSend('ask_every_time')).toBe('Sending each document asks you every time, with the document to read first: its'
      + ' grid asks every time for a send in a Routine case.');
    expect(withSend('not_allowed')).toBe('Its grid lets it send no document: you send each one yourself.');
  });

  it('slice 7, part 4 — how many templates its approvals have taught it, and how long each holds; none said, no line', () => {
    expect(keys(page(), 'on_its_own')).not.toContain('learned');
    expect(said(page({ learned: 0 }), 'on_its_own').learned).toBe('It has learned no template yet.');
    expect(said(page({ learned: 1 }), 'on_its_own').learned).toBe('Your approvals have taught it 1 template: once Auto is on, its'
      + ' documents go without asking until it lapses 30 days after it was learned.');
    expect(said(page({ learned: 2, settings: { switched_over: true, grid: { preset: 'balanced' }, auto: { on_at: NOW - 1000 } } }),
      'on_its_own').learned).toBe('Your approvals have taught it 2 templates: each one\'s documents go without asking until each'
      + ' lapses 30 days after it was learned.');
    const unread = page({ learned: 'unreadable' }).sections.find((section) => section.key === 'on_its_own')!.lines
      .find((line) => line.key === 'learned');
    expect(unread).toEqual({ key: 'learned', text: 'Recued could not read what it has learned.', unreadable: true });
  });

  it('a payer the payment does not vouch for always asks; it tells you of an order that needs you, where its asks reach you,'
    + ' and what pauses it', () => {
    expect(said(page(), 'always_asks')).toEqual({
      payer: 'A document whose payer Stripe names otherwise than its form, or not at all, asks you every time before it goes.'
        + ' Your yes sends the exact file you were shown.',
    });
    // Slice 11 — a draft its AI left unfinished, where its dish drafts with AI, or Recued could not read how it does.
    for (const mode of ['ai', 'unreadable'] as const) {
      expect(said(page({ mode }), 'always_asks').placeholder, mode).toBe('A document whose AI draft still holds a placeholder'
        + ' for someone to fill in, such as a date in brackets, asks you every time before it goes, as does one Recued did not'
        + ' see made, whose draft it could not check.');
    }
    expect(said(page(), 'tells_you')).toEqual({
      notices: 'An order that needs you sends you a notice at once: a document it could not make, a send that failed, or a'
        + ' dispute.',
      asks: 'Its asks wait in Approvals and the tray, and reach you by Telegram.',
      pause: 'It is not paused. Its own pause is on its line.',
      pause_all: 'Pause AI holds it too, as it holds every automation.',
    });
    expect(said(page({ settings: { switched_over: true, grid: { preset: 'balanced' }, paused: true } }), 'tells_you').pause)
      .toBe('It is paused: paid orders wait in their cases until you resume it.');
    expect(said(page({ paused_all: { ai: false, server: true } }), 'tells_you').pause_all)
      .toBe('Recued is paused, so no automation works until it resumes.');
    // No messenger: its asks reach only the app (and email), which is missing.
    expect(said(page({ ask_channels: ['ui', 'email'] }), 'missing').messenger).toBe('No messenger: its asks reach you only in'
      + ' the app and by email.');
  });

  it('where asks reach you and what Pause AI does are said as an email automation\'s page says them', () => {
    const mail: AiAutomationWhatFacts = {
      automation_id: 'dsh_desk', name: 'Support desk', settings: { switched_over: true, grid: { preset: 'balanced' } },
      dish_on: true, sources: 'unreadable', knowledge: 'unreadable', lookups: [], data_apps: [], model_set_up: undefined,
      calls: 'unreadable', ask_channels: ['ui', 'email'], paused_all: { ai: true, ai_until: NOW + 3_600_000, server: false },
      others: [], starts: 'unreadable', now: NOW, time_zone: 'UTC',
    };
    const theirs = aiAutomationWhatItDoes(mail);
    const ours = page({ ask_channels: ['ui', 'email'], paused_all: { ai: true, ai_until: NOW + 3_600_000, server: false }, time_zone: 'UTC' });
    for (const [section, key] of [['tells_you', 'asks'], ['tells_you', 'pause_all'], ['missing', 'messenger']] as const) {
      expect(said(ours, section)[key]).toBe(said(theirs, section)[key]);
    }
    expect(said(ours, 'tells_you').pause_all).toContain('Pause AI is on until');
  });

  it('what else works its orders: each automation that shares them, linked, and the gap it leaves; D-200\'s own runs', () => {
    const what = page({ shared: [{ automation_id: 'dsh_two', name: 'Second desk' }, { automation_id: 'dsh_three', name: 'Third' }] });
    const others = what.sections.find((section) => section.key === 'others')!.lines;
    expect(others.map((line) => [line.key, line.text, line.where?.automation_id])).toEqual([
      ['automation:dsh_two', '“Second desk” works the same orders: while both are switched over, neither works them.', 'dsh_two'],
      ['automation:dsh_three', '“Third” works the same orders: while both are switched over, neither works them.', 'dsh_three'],
      ['delivery', 'Stripe\'s payment confirms each order, as it always has, and “Approve and deliver” sends each'
        + ' document with its own sender, subject and body.', undefined],
    ]);
    expect(said(what, 'missing').shared).toBe('It shares its orders with “Second desk” and “Third”, so none of them works'
      + ' them, and each is left to you. Name a different offer for one in its settings.');
    const unread = page({ shared: 'unreadable' });
    expect(said(unread, 'others').automations).toBe('Recued could not read which other automations work its orders.');
    expect(keys(unread, 'missing')).not.toContain('shared');
  });

  it('the Set up page\'s line is made from it as an email automation\'s is', () => {
    const line = (what: AiAutomationWhatItDoes, dish_on = true) => aiAutomationSetupLine({
      recipe_id: 'generate-paid-document', name: 'Paid briefs', dish: { automation_id: 'dsh_docs', dish_on, page: what },
    });
    expect(line(page())).toMatchObject({ state: 'done', text: '“Paid briefs” is switched on, in rehearsal.', gaps: [] });
    const shared = line(page({ shared: [{ automation_id: 'dsh_two', name: 'Second desk' }] }));
    expect(shared.state).toBe('todo');
    expect(shared.gaps.map((gap) => gap.key)).toEqual(['shared']);
    const off = line(page({ dish_on: false }), false);
    expect(off).toMatchObject({ state: 'todo', text: '“Paid briefs” is switched off.' });
    // Switched off, its source's line would say it again.
    expect(off.gaps.map((gap) => gap.key)).not.toContain('source');
    expect(line(page({ settings: { switched_over: false, grid: { preset: 'balanced' } } })).gaps.map((gap) => gap.key))
      .toContain('switched_over');
  });
});

describe('D-410 ruling 33 — whether its Stripe disputes are read', () => {
  it('read: said under What it reads; not installed, outdated, or no connection: what is missing; unreadable: said; unsaid: '
    + 'nothing', () => {
    expect(said(page({ disputes: 'read' }), 'reads').disputes).toBe('It reads Stripe\'s disputes every 10 minutes: one of an order'
      + ' paid in the last 120 days tells its case, which rises to Important, and you get a notice saying when its response is due.');
    expect(said(page({ disputes: 'not_installed' }), 'missing').disputes)
      .toBe('Stripe\'s disputes are not read: Stripe for Sellers is not installed here. Install it from Packs.');
    expect(said(page({ disputes: 'outdated' }), 'missing').disputes).toBe('Stripe\'s disputes are not read: the Stripe for'
      + ' Sellers installed here is a version that reads none. Update it from Packs.');
    expect(said(page({ disputes: 'no_connection' }), 'missing').disputes)
      .toBe('Stripe\'s disputes are not read: no Stripe connection is set up, or several are and none is the default.');
    const unread = page({ disputes: 'unreadable' }).sections.flatMap((section) => section.lines).find((line) => line.key === 'disputes');
    expect(unread).toMatchObject({ unreadable: true, text: 'Recued could not read whether Stripe\'s disputes are read.' });
    expect(page().sections.flatMap((section) => section.lines).map((line) => line.key)).not.toContain('disputes');
  });
});
