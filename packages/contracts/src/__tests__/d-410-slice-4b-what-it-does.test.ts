/** D-410 slice 4b — an AI automation's What it does (§17.3; ruling 13): every piece, in the owner's words, from the
 *  pieces as the server read them. Each piece says where it is set and whether it holds for every automation; a piece
 *  Recued could not read says so on its own line, and never reads as nothing set. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_ALIAS_NOTE,
  AI_AUTOMATION_KNOWLEDGE_REVIEW_DAYS,
  AI_AUTOMATION_LOOKUP_OWNER_WORDS,
  AI_AUTOMATION_RECORD_START_STEPS,
  AI_AUTOMATION_WHERE_KINDS,
  AI_AUTOMATION_PER_CASE_BOOKING_DOES,
  GRID_PRESETS,
  OP_TERMS,
  SENDER_LOOKUPS,
  aiAutomationRecordKinds,
  aiAutomationSetupLine,
  aiAutomationWhatItDoes,
  type AiAutomationGrid,
  type AiAutomationSetupFacts,
  type GridCell,
  type GridRow,
  type AiAutomationWhatFacts,
  type AiAutomationWhatItDoes,
  type AiAutomationWhatLine,
} from '../index.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 4, 12);
const ORDERS = 'recued-core/shopify.order.search';
const CUSTOMER = 'recued-core/shopify.customer.search';
/** Every kind of record `work.create` makes as a work record, as Recued's presets let an automation make each. */
const MADE = ['task', 'note', 'commitment', 'project', 'asset'] as const;

/** An automation with every piece set and read. */
const facts = (extra: Partial<AiAutomationWhatFacts> = {}): AiAutomationWhatFacts => ({
  automation_id: 'dsh_desk',
  name: 'Front desk',
  settings: {
    switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1',
    knowledge: { memory_ids: ['m1', 'm2', 'm3'], reviewed_at: NOW - 10 * DAY },
    reach: { lookups: [ORDERS, CUSTOMER] },
  },
  dish_on: true,
  sources: { all: false, mailboxes: ['shop@example.com'], triggers: 1, triggers_on: 1, filtered: false },
  knowledge: { found: 3, deleted: 0 },
  lookups: [{ op_id: ORDERS, installed: true }, { op_id: CUSTOMER, installed: true }],
  data_apps: [],
  model_set_up: true,
  calls: { read: 12, total: 12, more: false, on_its_own: { balanced: 3, cautious: 1, hands_off: 7 } },
  ask_channels: ['ui', 'telegram', 'email'],
  paused_all: { ai: false, server: false },
  others: [],
  starts: { kinds: MADE, recipes: [], deeper: false },
  now: NOW,
  time_zone: 'Europe/London',
  ...extra,
});

const sectionsOf = (page: AiAutomationWhatItDoes): string[] => page.sections.map((section) => section.key);
const linesOf = (page: AiAutomationWhatItDoes, section: string): readonly AiAutomationWhatLine[] =>
  page.sections.find((candidate) => candidate.key === section)?.lines ?? [];
const line = (page: AiAutomationWhatItDoes, key: string): AiAutomationWhatLine | undefined =>
  page.sections.flatMap((section) => section.lines).find((candidate) => candidate.key === key);
const sectionOfLine = (page: AiAutomationWhatItDoes, key: string): string | undefined =>
  page.sections.find((section) => section.lines.some((candidate) => candidate.key === key))?.key;

describe('D-410 slice 4b — an AI automation\'s What it does (§17.3)', () => {
  it('reads every piece in the owner\'s words, in order, each saying where it is set', () => {
    const page = aiAutomationWhatItDoes(facts());
    expect(page).toMatchObject({ automation_id: 'dsh_desk', name: 'Front desk' });
    // Nothing missing and nothing out of date: those sections are left out, never shown empty.
    expect(sectionsOf(page)).toEqual(['reads', 'on_its_own', 'always_asks', 'tells_you', 'others']);
    expect(page.sections.map((section) => section.title)).toEqual([
      'What it reads', 'What it does on its own', 'What always asks', 'When it tells you',
      'What else acts on its mail and records',
    ]);
    expect(linesOf(page, 'reads').map((each) => each.text)).toEqual([
      'It works each new email to shop@example.com as a case.',
      'It leaves alone your own mail, mail with no sender and automatic messages: none of it reaches its AI.',
      // D-410 part 5a — an automation made before follows support.
      'Each case is support: a problem with something, a bill, a refund, or how to use something. A newsletter or a receipt'
        + ' with nothing to answer is closed without a reply, unless it matters more.',
      `Its AI runs on your key in slot 1, and customers' emails go there. ${AI_AUTOMATION_ALIAS_NOTE}`,
      'It reads 3 of your notes, and may quote them to any customer.',
      'It looks up the sender\'s own records, and only theirs: their Shopify orders and their Shopify customer record.',
    ]);
    expect(linesOf(page, 'on_its_own').map((each) => each.text)).toEqual([
      'Nothing yet: it is in rehearsal, so it drafts, and asks you before anything goes out.',
      'Its grid is Balanced, one of Recued\'s presets. Once rehearsal ends, its grid decides what its AI does on its own.',
      'Of its 12 calls, each preset would have made this many without waiting for your yes: Balanced 3, Cautious 1 and'
        + ' Hands-off 7.',
      'In a case you take over, or one it hands to you, it only drafts until you hand the case back.',
      // D-410 slice 10, part 4, step 4c-3 — the line each reply it sends ends with.
      'Each reply it sends ends with “Written by an AI assistant.”, Recued\'s words, so whoever reads it knows an AI wrote'
        + ' it.',
    ]);
    expect(line(page, 'asks')?.text).toBe('Its asks wait in Approvals and the tray, and reach you by Telegram and email.');
    expect(line(page, 'pause')?.text).toBe('It is not paused. Its own pause is on its line.');
    expect(line(page, 'pause_all')?.text).toBe('Pause AI holds it too, as it holds every automation.');
    expect(line(page, 'stand_down')?.text).toBe('In a thread it holds, your other rules on that mail stand down, and so do'
      + ' the reply drafts Recued prepares, watch alerts and the email door\'s drafts.');
    // Ruling 17 — what it can make, and that no recipe of the owner's starts on it.
    expect(line(page, 'makes')?.text).toBe('It can make tasks, notes, commitments, projects and assets. None of your recipes'
      + ' starts on those now.');
    // Where each piece is set, by the places the app links.
    expect(line(page, 'source')?.where).toEqual({ kind: 'automation_line', words: 'its line on the Automation page' });
    expect(line(page, 'model')?.where?.kind).toBe('automation_line');
    expect(line(page, 'playbook')?.where?.kind).toBe('automation_line');
    expect(line(page, 'pause')?.where?.kind).toBe('automation_line');
    expect(line(page, 'pause_all')?.where).toEqual({ kind: 'ai_models', words: 'Settings → AI / Models' });
    expect(line(page, 'asks')?.where).toEqual({ kind: 'notifications', words: 'Settings → Approval & notifications' });
    expect(line(page, 'notices')?.where?.kind).toBe('notifications');
    for (const each of page.sections.flatMap((section) => section.lines)) {
      if (each.where !== undefined) expect(AI_AUTOMATION_WHERE_KINDS).toContain(each.where.kind);
      expect(each.unreadable).toBeUndefined();
    }
  });

  it('says which pieces hold for every automation, and only those', () => {
    const page = aiAutomationWhatItDoes(facts());
    const shared = page.sections.flatMap((section) => section.lines).filter((each) => each.shared === true).map((each) => each.key);
    expect(shared).toEqual(['promises', 'pause_all']);
    expect(line(page, 'promises')?.text).toBe('A reply asks you every time when it promises something your notes do not'
      + ' state, names an amount or a date that neither your notes nor the case\'s emails hold, or cannot be read for'
      + ' what it promises. Its AI reads what a reply promises, and can miss a promise.');
  });

  it('lists each gap under What is missing, with what it costs, and leaves it out of the piece\'s own section', () => {
    const page = aiAutomationWhatItDoes(facts({
      settings: { switched_over: true, grid: { preset: 'cautious' } },
      knowledge: { found: 0, deleted: 0 },
      lookups: [],
      model_set_up: undefined,
      ask_channels: ['ui'],
    }));
    expect(linesOf(page, 'missing').map((each) => [each.key, each.text])).toEqual([
      ['model', 'Where its AI runs is not chosen, so no email is handed to it.'],
      ['knowledge', 'It has none of your notes, so it answers from the email alone, and a reply that promises anything'
        + ' asks you every time.'],
      ['lookups', 'It looks up nothing of the sender\'s, such as their orders, so a question about one asks you.'],
      ['messenger', 'No messenger: its asks reach you only in the app.'],
    ]);
    for (const key of ['model', 'knowledge', 'lookups']) expect(sectionOfLine(page, key)).toBe('missing');
    expect(line(page, 'asks')?.text).toBe('Its asks wait in Approvals and the tray.');
    expect(line(page, 'grid')?.text).toContain('Its grid is Cautious, one of Recued\'s presets.');
    // With email on, no messenger still says where its asks go.
    expect(line(aiAutomationWhatItDoes(facts({ ask_channels: ['ui', 'email', 'bridge'] })), 'messenger')?.text)
      .toBe('No messenger: its asks reach you only in the app and by email.');
    expect(line(aiAutomationWhatItDoes(facts({ ask_channels: ['ui', 'email', 'bridge'] })), 'asks')?.text)
      .toBe('Its asks wait in Approvals and the tray, and reach you by email and the Browser Bridge.');
  });

  it('a model no longer set up is a gap; one whose setup it could not read says so', () => {
    expect(line(aiAutomationWhatItDoes(facts({ model_set_up: false })), 'model')).toEqual({
      key: 'model', text: 'Its AI runs on your key in slot 1, which is not set up now, so its emails cannot be worked.',
      where: { kind: 'automation_line', words: 'its line on the Automation page' },
    });
    const unread = line(aiAutomationWhatItDoes(facts({ model_set_up: undefined })), 'model');
    expect(unread).toMatchObject({ unreadable: true });
    expect(unread?.text).toContain('Its AI runs on your key in slot 1');
    expect(line(aiAutomationWhatItDoes(facts({
      settings: { ...facts().settings, model_source_id: 'free_pool' },
    })), 'model')?.text).toContain('Its AI runs on the free pool');
  });

  it('a piece it could not read says so on its own line, and is never read as nothing set', () => {
    const page = aiAutomationWhatItDoes(facts({
      sources: 'unreadable', knowledge: 'unreadable', calls: 'unreadable', ask_channels: 'unreadable',
      paused_all: 'unreadable', others: 'unreadable', starts: 'unreadable',
      lookups: [{ op_id: ORDERS, installed: undefined }],
    }));
    const unread = page.sections.flatMap((section) => section.lines).filter((each) => each.unreadable === true);
    expect(unread.map((each) => [each.key, each.text])).toEqual([
      ['source', 'Recued could not read which mail it works.'],
      ['knowledge', 'Recued could not read its notes.'],
      ['lookups_unread', 'It may look up their Shopify orders, but Recued could not read whether the app is installed.'],
      ['presets', 'Recued could not read its log.'],
      ['asks', 'Its asks wait in Approvals and the tray. Recued could not read where else they reach you.'],
      ['pause_all', 'Recued could not read whether Pause AI is on.'],
      ['automations', 'Recued could not read which other automations work its mail.'],
      ['makes', 'Recued could not read which of your recipes its records can start.'],
    ]);
    // None of them is a gap: no "none of your notes", no "no messenger", and nothing out of date it could not read.
    expect(sectionsOf(page)).not.toContain('missing');
    expect(sectionsOf(page)).not.toContain('out_of_date');
  });

  it('says where its mail comes from, and when none reaches it, why', () => {
    const source = (extra: Partial<AiAutomationWhatFacts>) => line(aiAutomationWhatItDoes(facts(extra)), 'source');
    expect(source({ sources: { all: true, mailboxes: ['a@x.example', 'b@x.example'], triggers: 1, triggers_on: 1, filtered: false } })?.text)
      .toBe('It works each new email to every mailbox you connect (now a@x.example and b@x.example) as a case.');
    expect(source({ sources: { all: true, mailboxes: [], triggers: 1, triggers_on: 1, filtered: false } })?.text)
      .toBe('It works each new email to every mailbox you connect as a case.');
    const none = (extra: Partial<AiAutomationWhatFacts>) => {
      const page = aiAutomationWhatItDoes(facts(extra));
      expect(sectionOfLine(page, 'source')).toBe('missing');
      return line(page, 'source')?.text;
    };
    expect(none({ dish_on: false })).toBe('It is switched off, so no new email reaches it.');
    expect(none({ sources: { all: false, mailboxes: [], triggers: 1, triggers_on: 0, filtered: false } }))
      .toBe('None of its triggers is on, so no new email reaches it.');
    expect(none({ sources: { all: false, mailboxes: [], triggers: 0, triggers_on: 0, filtered: false } }))
      .toBe('It has no trigger that takes new email, so no new email reaches it.');
    expect(none({ sources: { all: false, mailboxes: [], triggers: 2, triggers_on: 2, filtered: false } }))
      .toBe('Its triggers take no mailbox you have connected, so no new email reaches it.');
    // A filter on a trigger lets only some of its mail through.
    expect(source({ sources: { all: false, mailboxes: ['shop@example.com'], triggers: 1, triggers_on: 1, filtered: true } })?.text)
      .toBe('It works each new email to shop@example.com as a case, when its triggers\' filters let it through.');
    // Not switched over yet: what it would work once it is, and that it is not, first among what is missing.
    const kept = aiAutomationWhatItDoes(facts({ settings: { ...facts().settings, switched_over: false } }));
    expect(line(kept, 'source')?.text).toBe('Once you switch it over, it works each new email to shop@example.com as a case.');
    expect(linesOf(kept, 'missing')[0]).toEqual({
      key: 'switched_over', text: 'It keeps today\'s rules until you switch it over, so no email is handed to its AI.',
      where: { kind: 'automation_line', words: 'its line on the Automation page' },
    });
    expect(sectionsOf(aiAutomationWhatItDoes(facts()))).not.toContain('missing');
    // Its blocked list, counted.
    expect(line(aiAutomationWhatItDoes(facts({ settings: { ...facts().settings, blocked: ['@spam.example'] } })), 'declined')?.text)
      .toBe('It leaves alone your own mail, mail with no sender, automatic messages and mail from the 1 address or domain'
        + ' on its blocked list: none of it reaches its AI.');
  });

  it('its notes: deleted ones are counted out, and none left is a gap', () => {
    expect(line(aiAutomationWhatItDoes(facts({ knowledge: { found: 2, deleted: 1 } })), 'knowledge')?.text)
      .toBe('It reads 2 of your notes, and may quote them to any customer. 1 note it was given is deleted, and it reads'
        + ' it no more.');
    const gone = aiAutomationWhatItDoes(facts({ knowledge: { found: 0, deleted: 3 } }));
    expect(sectionOfLine(gone, 'knowledge')).toBe('missing');
    expect(line(gone, 'knowledge')?.text).toContain('3 notes it was given are deleted, and it reads them no more.');
  });

  it('a lookup whose app is not installed is a gap; data granted by name is read too', () => {
    const page = aiAutomationWhatItDoes(facts({
      lookups: [{ op_id: ORDERS, installed: false }, { op_id: CUSTOMER, installed: false }],
      data_apps: ['Shopify', 'Calendly'],
    }));
    expect(line(page, 'lookups_app')?.text)
      .toBe('It may look up their Shopify orders and their Shopify customer record, but Shopify is not installed, so it cannot.');
    expect(sectionOfLine(page, 'lookups_app')).toBe('missing');
    expect(line(page, 'lookups')).toBeUndefined();
    expect(line(page, 'data')?.text).toBe('It also reads data from Shopify and Calendly, as you granted it.');
  });

  it('every lookup Recued declares has its words', () => {
    expect(Object.keys(AI_AUTOMATION_LOOKUP_OWNER_WORDS).sort()).toEqual(Object.keys(SENDER_LOOKUPS).sort());
  });

  it('what each preset would have done, over the calls its log keeps', () => {
    const presets = (calls: AiAutomationWhatFacts['calls']) => line(aiAutomationWhatItDoes(facts({ calls })), 'presets')?.text;
    expect(presets({ read: 0, total: 0, more: false, on_its_own: { balanced: 0, cautious: 0, hands_off: 0 } }))
      .toBe('It has made no call yet, so its log cannot say what each preset would have done.');
    // Calls, none of which kept each preset's cell: not "no call yet".
    expect(presets({ read: 4, total: 0, more: false, on_its_own: { balanced: 0, cautious: 0, hands_off: 0 } }))
      .toBe('Its log kept no preset\'s choice for its calls, so it cannot say what each preset would have done.');
    expect(presets({ read: 1, total: 1, more: false, on_its_own: { balanced: 0, cautious: 0, hands_off: 1 } }))
      .toBe('Of its 1 call, each preset would have made this many without waiting for your yes: Balanced 0, Cautious 0'
        + ' and Hands-off 1.');
    expect(presets({ read: 200, total: 200, more: true, on_its_own: { balanced: 50, cautious: 9, hands_off: 120 } }))
      .toMatch(/^Of its last 200 calls, /u);
    expect(line(aiAutomationWhatItDoes(facts({ settings: { ...facts().settings, grid: { preset: 'custom', cells: GRID_PRESETS.cautious } } })), 'grid')?.text)
      .toBe('Its grid is your own. Once rehearsal ends, its grid decides what its AI does on its own.');
  });

  it('D-410 slice 10, part 4 — with Auto on, it says so: its grid decides now, and its rules go', () => {
    const on = (extra: Partial<AiAutomationWhatFacts> = {}) => aiAutomationWhatItDoes(facts({
      settings: { ...facts().settings, auto: { on_at: NOW - DAY } }, ...extra,
    }));
    expect(linesOf(on(), 'on_its_own').map((one) => one.key)).toEqual(['auto', 'grid', 'presets', 'held', 'ai_line']);
    expect(line(on(), 'auto')?.text).toBe('Auto is on: what its grid lets go goes without asking you, within its limits.');
    expect(line(on(), 'rehearsal')).toBeUndefined();
    expect(line(on(), 'grid')?.text).toBe('Its grid is Balanced, one of Recued\'s presets: it decides what its AI does on its own.');
    expect(line(aiAutomationWhatItDoes(facts({
      settings: { ...facts().settings, grid: { preset: 'custom', cells: GRID_PRESETS.cautious }, auto: { on_at: NOW - DAY } },
    })), 'grid')?.text).toBe('Its grid is your own: it decides what its AI does on its own.');
    expect(line(on({ learned: 2 }), 'learned')?.text)
      .toBe('Your approvals have taught it 2 rules. Each lets one kind of action go without asking, until it lapses 30 days after'
        + ' it was learned.');
    expect(line(on({ learned: 1 }), 'learned')?.text)
      .toBe('Your approvals have taught it 1 rule. It lets one kind of action go without asking, until it lapses 30 days after it'
        + ' was learned.');
    // In rehearsal, each waits for Auto.
    expect(line(aiAutomationWhatItDoes(facts({ learned: 2 })), 'learned')?.text)
      .toBe('Your approvals have taught it 2 rules. Once Auto is on, each lets one kind of action go without asking, until it'
        + ' lapses 30 days after it was learned.');
    // Kept on a dish that keeps today's rules, Auto is not on.
    expect(line(aiAutomationWhatItDoes(facts({
      settings: { ...facts().settings, switched_over: false, auto: { on_at: NOW - DAY } },
    })), 'auto')).toBeUndefined();
  });

  it('its pause and the pauses that hold every automation', () => {
    const own = aiAutomationWhatItDoes(facts({ settings: { ...facts().settings, paused: true } }));
    expect(line(own, 'pause')?.text).toBe('It is paused: new emails wait in their cases until you resume it.');
    const payout = aiAutomationWhatItDoes(facts({
      settings: { ...facts().settings, paused: true, paused_why: { cause: 'payout_differs', payout_id: 'po_1', at: NOW } },
    }));
    expect(line(payout, 'pause')?.text).toMatch(/^Recued paused it: a payout it made read back different/u);
    expect(line(aiAutomationWhatItDoes(facts({ paused_all: { ai: true, server: false } })), 'pause_all')?.text)
      .toBe('Pause AI is on, so no automation works, this one included, until you resume it.');
    // Pause AI is timed: it says when it ends, where the owner is (14:30 UTC is 23:30 in Tokyo).
    const until = Date.UTC(2026, 11, 4, 14, 30);
    expect(line(aiAutomationWhatItDoes(facts({ paused_all: { ai: true, ai_until: until, server: false } })), 'pause_all'))
      .toMatchObject({
        text: 'Pause AI is on until 14:30 on 4 December, so no automation works, this one included, unless you resume'
          + ' it first.',
        where: { kind: 'ai_models' }, shared: true,
      });
    expect(line(aiAutomationWhatItDoes(facts({ paused_all: { ai: true, ai_until: until, server: false }, time_zone: 'Asia/Tokyo' })), 'pause_all')?.text)
      .toContain('until 23:30 on 4 December');
    expect(line(aiAutomationWhatItDoes(facts({ paused_all: { ai: true, ai_until: until, server: false }, time_zone: 'Not/AZone' })), 'pause_all')?.text)
      .toContain('until 14:30 on 4 December');
    const server = line(aiAutomationWhatItDoes(facts({ paused_all: { ai: true, server: true } })), 'pause_all');
    expect(server).toMatchObject({ text: 'Recued is paused, so no automation works until it resumes.', shared: true });
  });

  // D-432 — the owner's automations its mail does not start, by name.
  it('names the owner\'s own automations that start on the same emails, each with the way to it', () => {
    const held = (held_back: AiAutomationWhatFacts['held_back']) => linesOf(aiAutomationWhatItDoes(facts({ held_back })), 'others')
      .filter(({ key }) => key.startsWith('held_back')).map(({ key, text, where, unreadable }) => [key, text, where, unreadable]);
    expect(held([
      { automation_id: 'dsh_tasks', name: 'Emails to tasks', mailboxes: ['shop@example.com', 'help@example.com'], all: false },
      { automation_id: 'dsh_log', name: 'Mail log', mailboxes: [], all: true },
    ])).toEqual([
      ['held_back:dsh_tasks', '“Emails to tasks” starts on new emails to shop@example.com and help@example.com too. One this automation takes does not start it.',
        { kind: 'automation', automation_id: 'dsh_tasks', words: '“Emails to tasks”' }, undefined],
      ['held_back:dsh_log', '“Mail log” starts on new emails to every mailbox too. One this automation takes does not start it.',
        { kind: 'automation', automation_id: 'dsh_log', words: '“Mail log”' }, undefined],
    ]);
    expect(held('unreadable')).toEqual([['held_back', 'Recued could not read which other automations start on its mail.', undefined, true]]);
    expect(held(undefined)).toEqual([]);
    // Neither readable, and one line says so.
    expect(linesOf(aiAutomationWhatItDoes(facts({ others: 'unreadable', held_back: 'unreadable' })), 'others').filter((each) => each.unreadable).map(({ key }) => key))
      .toEqual(['automations']);
  });

  it('names the other automations on its mail, each linked to its own page', () => {
    const page = aiAutomationWhatItDoes(facts({
      others: [
        { automation_id: 'dsh_sales', name: 'Sales desk', mailboxes: ['shop@example.com'], all: false },
        { automation_id: 'dsh_all', name: 'Everything', mailboxes: [], all: true },
      ],
    }));
    expect(linesOf(page, 'others').map((each) => [each.key, each.text, each.where])).toEqual([
      ['automation:dsh_sales', '“Sales desk” works new emails to shop@example.com too. A new thread goes to the automation'
        + ' whose trigger is oldest, and stays with it.', { kind: 'automation', automation_id: 'dsh_sales', words: '“Sales desk”' }],
      ['automation:dsh_all', '“Everything” works new emails to every mailbox too. A new thread goes to the automation whose'
        + ' trigger is oldest, and stays with it.', { kind: 'automation', automation_id: 'dsh_all', words: '“Everything”' }],
      ['makes', expect.any(String), undefined],
      ['stand_down', expect.any(String), undefined],
    ]);
  });

  it('D-419 — says that an answer to a goal\'s email is the goal\'s, while a goal may write emails', () => {
    expect(line(aiAutomationWhatItDoes(facts()), 'goals')).toBeUndefined();
    const page = aiAutomationWhatItDoes(facts({ goals_write: true }));
    expect(line(page, 'goals')).toEqual({ key: 'goals', text: 'An answer to an email that one of your goals sent goes to that goal, not to this automation.' });
    expect(sectionOfLine(page, 'goals')).toBe('others');
  });

  it('D-410 ruling 17 — names each recipe its records can start, linked, whether it acts on its own, and through what', () => {
    const FOLLOW_UP = 'Follow up new tasks, when its trigger runs it, may do this without asking: send an email. Every time'
      + ' it runs, until you turn it off.';
    const page = aiAutomationWhatItDoes(facts({
      others: [{ automation_id: 'dsh_sales', name: 'Sales desk', mailboxes: ['shop@example.com'], all: false }],
      starts: {
        kinds: ['task', 'note'],
        recipes: [
          { trigger_id: 'trg_follow', name: 'Follow up new tasks', dish_id: 'dsh_follow', kinds: ['task'],
            preapprovals: [{ id: 'tpa_1', description: FOLLOW_UP }], records: { task: 3, note: 1 } },
          { trigger_id: 'trg_triage', name: 'Triage', dish_id: 'dsh_triage', kinds: ['task', 'note'], preapprovals: [],
            records: {} },
          // Reached through "Triage": the notes it makes start it.
          { trigger_id: 'trg_log', name: 'Log it', dish_id: 'dsh_log', kinds: ['note'], through: 'Triage', preapprovals: [],
            records: { note: 0 } },
          // A rule kept before D-319 belongs to no dish: named, and linked nowhere. Two pre-approvals on it: each said.
          { trigger_id: 'trg_old', name: 'Old rule', kinds: ['task'], records: { task: 1 },
            preapprovals: [{ id: 'tpa_2', description: 'Old rule, … A.' }, { id: 'tpa_3', description: 'Old rule, … B.' }] },
        ],
        deeper: false,
      },
    }));
    expect(linesOf(page, 'others').map((each) => [each.key, each.text, each.where])).toEqual([
      ['automation:dsh_sales', expect.any(String), expect.objectContaining({ kind: 'automation' })],
      ['makes', 'It can make tasks and notes.', undefined],
      ['starts:trg_follow', `Tasks it makes start “Follow up new tasks”, which acts without asking. ${FOLLOW_UP} This`
        + ' automation\'s grid does not decide what that recipe does. So far, 3 tasks and a note it made have started it.',
      { kind: 'automation', automation_id: 'dsh_follow', words: '“Follow up new tasks”' }],
      ['starts:trg_triage', 'Tasks and notes it makes start “Triage”, whose changes ask you.',
        { kind: 'automation', automation_id: 'dsh_triage', words: '“Triage”' }],
      // Nothing it made has started it: no "0 notes".
      ['starts:trg_log', 'Notes that “Triage” makes start “Log it”, whose changes ask you.',
        { kind: 'automation', automation_id: 'dsh_log', words: '“Log it”' }],
      ['starts:trg_old', 'Tasks it makes start “Old rule”, which acts without asking. Old rule, … A. Old rule, … B. This'
        + ' automation\'s grid does not decide what that recipe does. So far, a task it made has started it.', undefined],
      ['stand_down', expect.any(String), undefined],
    ]);
    // A recipe its records start is not a gap, nor its own: it holds for this automation alone.
    expect(linesOf(page, 'others').filter((each) => each.key.startsWith('starts:')).every((each) => each.shared === undefined
      && each.unreadable === undefined)).toBe(true);
    expect(page.sections.find((section) => section.key === 'others')?.title).toBe('What else acts on its mail and records');
    for (const each of linesOf(page, 'others')) if (each.where !== undefined) expect(AI_AUTOMATION_WHERE_KINDS).toContain(each.where.kind);
    // A recipe further along than Recued follows starts too, and the page says it is not named.
    expect(line(aiAutomationWhatItDoes(facts({ starts: { kinds: ['task'], recipes: [], deeper: true } })), 'starts_deeper')?.text)
      .toBe(`Recued follows them ${String(AI_AUTOMATION_RECORD_START_STEPS)} recipes deep, and a recipe further along starts`
        + ' too: it is not named here.');
    expect(line(page, 'starts_deeper')).toBeUndefined();
    // A grid that lets it make nothing: no recipe starts on its records.
    expect(line(aiAutomationWhatItDoes(facts({ starts: { kinds: [], recipes: [], deeper: false } })), 'makes')?.text)
      .toBe('Its grid lets it make no records, so none of your recipes starts on one.');
  });

  it('D-410 ruling 17 — the kinds it may make are those its grid does not set to Not allowed, ranked as the gate ranks them', () => {
    for (const preset of ['balanced', 'cautious', 'hands_off'] as const) expect(aiAutomationRecordKinds({ preset })).toEqual(MADE);
    const X: GridCell = 'not_allowed', A: GridCell = 'auto';
    const grid = (create: GridCell, send: GridCell, critical?: GridRow): AiAutomationGrid => {
      const row: GridRow = [A, create, A, send, X];
      return { preset: 'custom', cells: { routine: row, normal: row, important: row, critical: critical ?? row } };
    };
    // A task only the owner sees creates inside Recued (2); one with an assignee, and every other kind, may reach anyone (4).
    expect(aiAutomationRecordKinds(grid(X, A))).toEqual(MADE);
    expect(aiAutomationRecordKinds(grid(A, X))).toEqual(['task']);
    expect(aiAutomationRecordKinds(grid(X, X))).toEqual([]);
    // One incident rank open is enough: the cell decides for that rank's cases.
    expect(aiAutomationRecordKinds(grid(X, X, [A, X, A, 'ask_every_time', X]))).toEqual(MADE);
  });

  it('notes past their review, or never reviewed, may be out of date; the month is the owner\'s', () => {
    const reviewed = (reviewed_at: number | undefined, time_zone = 'Europe/London') => aiAutomationWhatItDoes(facts({
      settings: { ...facts().settings, knowledge: { memory_ids: ['m1'], ...(reviewed_at !== undefined ? { reviewed_at } : {}) } },
      time_zone,
    }));
    expect(sectionsOf(reviewed(NOW - (AI_AUTOMATION_KNOWLEDGE_REVIEW_DAYS - 1) * DAY))).not.toContain('out_of_date');
    expect(line(reviewed(Date.UTC(2026, 7, 14)), 'knowledge_review')?.text)
      .toBe('Its notes were last reviewed in August 2026. Prices and policies in them may have changed.');
    // 23:30 UTC on 31 July is already August in Tokyo.
    expect(line(reviewed(Date.UTC(2026, 6, 31, 23, 30), 'Asia/Tokyo'), 'knowledge_review')?.text)
      .toContain('last reviewed in August 2026');
    expect(line(reviewed(Date.UTC(2026, 6, 31, 23, 30), 'Not/AZone'), 'knowledge_review')?.text)
      .toContain('last reviewed in July 2026');
    expect(line(reviewed(undefined), 'knowledge_review')?.text).toBe('Its notes have never been marked reviewed, so'
      + ' Recued cannot say when you last checked them. Prices and policies in them may have changed.');
    // With no notes read, there is nothing to review.
    expect(sectionsOf(aiAutomationWhatItDoes(facts({ knowledge: { found: 0, deleted: 0 } })))).not.toContain('out_of_date');
  });
});

describe('D-410 ruling 28 — its mailboxes whose sender check is not pinned, on its What it does (§2)', () => {
  it('says each reply there asks, and why; nothing when every one is pinned, or when it is not said', () => {
    const one = aiAutomationWhatItDoes(facts({ unpinned: ['shop@example.com'] }));
    expect(line(one, 'unpinned')).toEqual({
      key: 'unpinned', text: 'Each reply to mail at shop@example.com asks you: it is read over IMAP, and its server\'s check'
        + ' is not pinned, so Recued can confirm no sender there.',
      // Pinned on its page, where the app links.
      where: { kind: 'connections_mail', words: 'Connections → Mail, on the mailbox\'s page' },
    });
    expect(AI_AUTOMATION_WHERE_KINDS).toContain('connections_mail');
    expect(sectionOfLine(one, 'unpinned')).toBe('missing');
    expect(line(aiAutomationWhatItDoes(facts({ unpinned: ['a@example.com', 'b@example.com'] })), 'unpinned')?.text)
      .toBe('Each reply to mail at a@example.com and b@example.com asks you: they are read over IMAP, and their server\'s'
        + ' check is not pinned, so Recued can confirm no sender there.');
    // 2026-12-24 — one that takes tenants' requests knows none there: Rental Book finds a tenant by a confirmed address.
    const tenants = facts({ unpinned: ['shop@example.com'] });
    expect(line(aiAutomationWhatItDoes({ ...tenants, settings: { ...tenants.settings, tenant_requests: {} } }), 'unpinned')?.text)
      .toMatch(/ can confirm no sender there\. It handles a tenant's email there as a stranger's\.$/u);
    expect(line(aiAutomationWhatItDoes(facts({ unpinned: [] })), 'unpinned')).toBeUndefined();
    expect(line(aiAutomationWhatItDoes(facts()), 'unpinned')).toBeUndefined();
    // Never read as pinned when it could not be read.
    const unread = aiAutomationWhatItDoes(facts({ unpinned: 'unreadable' }));
    expect(line(unread, 'unpinned')).toMatchObject({ unreadable: true });
    expect(sectionOfLine(unread, 'unpinned')).toBe('reads');
  });
});

describe('D-410 part 5a — the playbook its cases follow, on its What it does (§7.4)', () => {
  const page = (settings: Partial<AiAutomationWhatFacts['settings']>) =>
    aiAutomationWhatItDoes(facts({ settings: { ...facts().settings, ...settings } }));
  const SENDER = 'from email that passed its sender check.';
  /** 2026-12-24 — what an automation set to one job leaves alone. */
  const ALONE = 'A newsletter or a receipt with nothing to answer is closed without a reply, unless it matters more.';

  it('says what each pick does, on its line, and what a sales case needs to be a lead', () => {
    expect(line(page({}), 'playbook')).toEqual({
      key: 'playbook', where: { kind: 'automation_line', words: 'its line on the Automation page' },
      text: `Each case is support: a problem with something, a bill, a refund, or how to use something. ${ALONE}`,
    });
    expect(line(page({ playbook: 'support' }), 'playbook')?.text).toBe(line(page({}), 'playbook')?.text);
    expect(line(page({ playbook: 'sales' }), 'playbook')?.text).toBe(`Each case is sales: buying, prices or a quote. ${ALONE} It`
      + ` becomes a lead once its AI has read what they want and how many or how much, ${SENDER}`);
    expect(line(page({ playbook: 'per_case' }), 'playbook')?.text).toBe('Its AI decides for each email whether it is'
      + ' support or sales. One with nothing to answer, such as a receipt or a newsletter, is closed without a reply,'
      + ` unless it matters more. A sales case becomes a lead once its AI has read what they want and how many or how much, ${SENDER}`);
    // Part 5c — Booking says what it does, and nothing of a lead.
    expect(line(page({ playbook: 'booking', sales: { required: ['need'] } }), 'playbook')?.text)
      .toBe(`Each case is a booking: a time to book, move or cancel, at one of your free times. Its grid decides when it books on its own. ${ALONE}`);
    // Each line under What it reads, after what it leaves alone.
    const reads = linesOf(page({ playbook: 'per_case' }), 'reads').map((each) => each.key);
    expect(reads.indexOf('playbook')).toBe(reads.indexOf('declined') + 1);
  });

  it('names the readings the owner requires, in the lead\'s order', () => {
    expect(line(page({ playbook: 'sales', sales: { required: ['timeframe'] } }), 'playbook')?.text)
      .toContain(`once its AI has read when they want it, ${SENDER}`);
    expect(line(page({ playbook: 'per_case', sales: { required: ['need', 'scope', 'timeframe', 'budget'] } }), 'playbook')?.text)
      .toContain(`once its AI has read what they want, how many or how much, when they want it and their budget, ${SENDER}`);
  });

  it('part 5b — a lead asks, so it sends no notice of its own: every pick tells the same', () => {
    const NOTICES = 'A case it hands to you, a case that becomes Critical, and emails it could not rate each send you a'
      + ' notice at once.';
    for (const playbook of [undefined, 'support', 'sales', 'per_case'] as const) {
      expect(line(page(playbook === undefined ? {} : { playbook }), 'notices')?.text).toBe(NOTICES);
    }
  });
});

describe('D-410 part 5b, step 4 — where its leads go, and the discount it may offer, on its What it does (§7.3)', () => {
  const page = (settings: Partial<AiAutomationWhatFacts['settings']>) =>
    aiAutomationWhatItDoes(facts({ settings: { ...facts().settings, ...settings } }));
  const CLOSE = 'recued-core/close.lead.create';
  const PIPEDRIVE = 'recued-core/pipedrive.person.create';

  it('on Support, neither: no case is sales; part 5c — nor on Booking', () => {
    for (const settings of [{}, { playbook: 'support' as const, sales: { discount_limit: 10, crm: { create: CLOSE, emails_new_leads: true } } },
      { playbook: 'booking' as const, sales: { discount_limit: 10, crm: { create: CLOSE, emails_new_leads: true } } }]) {
      expect(line(page(settings), 'lead')).toBeUndefined();
      expect(line(page(settings), 'discount')).toBeUndefined();
    }
  });

  it('each lead asks, saying where Create the lead makes it and whether the CRM emails the person; set on its line', () => {
    expect(line(page({ playbook: 'sales' }), 'lead')).toEqual({
      key: 'lead', where: { kind: 'automation_line', words: 'its line on the Automation page' },
      text: 'Each lead asks you: Create the lead makes a task in Recued, one per person, or Not a lead.',
    });
    expect(line(page({ playbook: 'per_case', sales: { crm: { create: CLOSE, emails_new_leads: true } } }), 'lead')?.text)
      .toBe('Each lead asks you: Create the lead makes a lead in Close on your Close connection, one per person, or Not a'
        + ' lead. Close emails new leads, so the person gets an email.');
    expect(line(page({ playbook: 'sales', sales: { crm: { create: PIPEDRIVE, emails_new_leads: false } } }), 'lead')?.text)
      .toBe('Each lead asks you: Create the lead makes a contact in Pipedrive on your Pipedrive connection, one per person,'
        + ' or Not a lead.');
    // A create this server's contracts do not declare (no parse lets one in) is named for what it is.
    expect(line(page({ playbook: 'sales', sales: { crm: { create: 'x/new.lead.create', emails_new_leads: true } } }), 'lead')?.text)
      .toBe('Each lead asks you: Create the lead makes a lead in its CRM, one per person, or Not a lead. Its CRM emails new'
        + ' leads, so the person gets an email.');
  });

  it('a discount: none, so asking for one hands the case over; or up to the owner\'s limit; set on its line', () => {
    expect(line(page({ playbook: 'sales' }), 'discount')).toEqual({
      key: 'discount', where: { kind: 'automation_line', words: 'its line on the Automation page' },
      text: 'It offers no discount: a customer asking for one is off your listed terms, so their case is handed to you.',
    });
    expect(line(page({ playbook: 'per_case', sales: { discount_limit: 12.5 } }), 'discount')?.text)
      .toBe('Its AI may offer up to 12.5% off your listed prices. A customer asking for more is off your terms, so their'
        + ' case is handed to you, and a reply offering more, or a sum off, asks you first.');
  });

  it('both under What always asks, after a reply\'s promises, each the automation\'s own', () => {
    const asks = linesOf(page({ playbook: 'sales' }), 'always_asks');
    expect(asks.map((each) => each.key)).toEqual(['promises', 'lead', 'discount']);
    expect(asks.filter((each) => each.shared === true).map((each) => each.key)).toEqual(['promises']);
  });
});

describe('D-410 part 5c, step 4c — a Booking automation on its What it does (§7.5)', () => {
  const page = (settings: Partial<AiAutomationWhatFacts['settings']>) =>
    aiAutomationWhatItDoes(facts({ settings: { ...facts().settings, ...settings } }));
  const LINE_WHERE = { kind: 'automation_line', words: 'its line on the Automation page' };
  const CALCOM = { app: 'calcom', event_type: '7' } as const;
  const BOOKING_KEYS = ['booking', 'booking_today', 'booking_cancel', 'booking_notice'];
  const bookingKeys = (shown: AiAutomationWhatItDoes): string[] =>
    shown.sections.flatMap((section) => section.lines.filter((each) => BOOKING_KEYS.includes(each.key)).map((each) => `${section.key}.${each.key}`));

  it('where it books not chosen: it books nothing and reads no free times, set on its line', () => {
    const shown = page({ playbook: 'booking' });
    expect(line(shown, 'booking')).toEqual({
      key: 'booking', where: LINE_WHERE, text: 'Where it books is not chosen, so it books nothing and reads no free times.',
    });
    expect(bookingKeys(shown)).toEqual(['missing.booking']);
  });

  it('where it books: its free times there, how its grid takes a booking, a cancel and a booking for today, and its notice', () => {
    const shown = page({ playbook: 'booking', booking: CALCOM });
    expect(bookingKeys(shown)).toEqual(['reads.booking', 'on_its_own.booking', 'always_asks.booking_cancel',
      'always_asks.booking_today', 'tells_you.booking_notice']);
    expect(linesOf(shown, 'reads').find((each) => each.key === 'booking')).toEqual({
      key: 'booking', where: LINE_WHERE,
      text: 'It reads your free times at Cal.com for the event type chosen on its line, one day at a time: their start times'
        + ' alone, with no booking and no person in them.',
    });
    expect(linesOf(shown, 'on_its_own').find((each) => each.key === 'booking')?.text).toBe(
      'Its grid decides when it books, moves or cancels a booking on its own, as Make a booking: only the sender\'s own, one'
      + ' per case, and only at one of your free times. Only a sender who passed its sender check has a booking moved or'
      + ' cancelled, and a booking for anyone else is left to you.');
    expect(line(shown, 'booking_cancel')?.text).toBe('Cancelling a booking asks you every time: a cancel cannot be undone.');
    expect(line(shown, 'booking_today')?.text).toBe('Moving or cancelling a booking for today asks you every time: it counts as'
      + ' Important at least, where each of Recued\'s presets asks.');
    expect(line(shown, 'booking_notice')).toEqual({
      key: 'booking_notice', where: LINE_WHERE, text: 'A booking moved or cancelled less than 24 hours before it starts sends you a notice.',
    });
    // Its own notice period; each of Recued's presets asks at Important for Make a booking.
    expect(line(page({ playbook: 'booking', booking: { ...CALCOM, notice_hours: 72 } }), 'booking_notice')?.text)
      .toBe('A booking moved or cancelled less than 72 hours before it starts sends you a notice.');
    // Make a booking's own column, read from its term rather than assumed.
    const column = OP_TERMS.make_booking.rank - 1;
    for (const preset of ['balanced', 'cautious', 'hands_off'] as const) {
      expect(GRID_PRESETS[preset].important[column]).toBe('ask_every_time');
      expect(GRID_PRESETS[preset].critical[column]).toBe('ask_every_time');
      expect(bookingKeys(page({ playbook: 'booking', booking: CALCOM, grid: { preset } }))).toContain('always_asks.booking_today');
    }
  });

  it('each app in its own words: Acuity\'s appointment type; Calendly, which cannot move a booking', () => {
    expect(line(page({ playbook: 'booking', booking: { app: 'acuity', event_type: '12' } }), 'booking')?.text)
      .toContain('at Acuity Scheduling for the appointment type chosen on its line');
    const calendly = page({ playbook: 'booking', booking: { app: 'calendly', event_type: 'https://api.calendly.com/event_types/ABC' } });
    expect(line(calendly, 'booking')?.text).toContain('at Calendly for the event type chosen on its line');
    expect(linesOf(calendly, 'on_its_own').find((each) => each.key === 'booking')?.text)
      .toMatch(/ Calendly cannot move a booking, so a move there is a cancel, which asks you, then a new booking\.$/);
    expect(linesOf(page({ playbook: 'booking', booking: CALCOM }), 'on_its_own').find((each) => each.key === 'booking')?.text)
      .not.toContain('Calendly');
  });

  it('on a grid of the owner\'s own, a booking for today is the grid\'s to decide, not one that always asks', () => {
    const own = page({ playbook: 'booking', booking: CALCOM, grid: { preset: 'custom', cells: GRID_PRESETS.hands_off } as AiAutomationGrid });
    expect(bookingKeys(own)).toEqual(['reads.booking', 'on_its_own.booking', 'on_its_own.booking_today',
      'always_asks.booking_cancel', 'tells_you.booking_notice']);
    expect(linesOf(own, 'on_its_own').find((each) => each.key === 'booking_today')?.text)
      .toBe('Moving or cancelling a booking for today counts as Important at least, where your grid decides it.');
  });

  it('a booking setting kept while it answers as Support or Sales says nothing of bookings', () => {
    for (const playbook of [undefined, 'support', 'sales'] as const) {
      const shown = page({ ...(playbook !== undefined ? { playbook } : {}), booking: CALCOM });
      expect(bookingKeys(shown), String(playbook)).toEqual([]);
    }
  });
});

describe('D-410 part 5c, step 2b — picking per case, where it books is the owner\'s to add (§7.4, §7.5)', () => {
  const page = (settings: Partial<AiAutomationWhatFacts['settings']>) =>
    aiAutomationWhatItDoes(facts({ settings: { ...facts().settings, ...settings } }));
  const BOOKING_KEYS = ['booking', 'booking_today', 'booking_cancel', 'booking_notice'];
  const bookingKeys = (shown: AiAutomationWhatItDoes): string[] =>
    shown.sections.flatMap((section) => section.lines.filter((each) => BOOKING_KEYS.includes(each.key)).map((each) => `${section.key}.${each.key}`));

  it('none set is nothing missing; once set, its lines as Booking\'s, its free times in a booking case, and booking among its places', () => {
    const none = page({ playbook: 'per_case' });
    expect(bookingKeys(none)).toEqual([]);
    expect(line(none, 'playbook')?.text).toMatch(/^Its AI decides for each email whether it is support or sales\. /);
    const set = page({ playbook: 'per_case', booking: { app: 'calcom', event_type: '7' } });
    expect(bookingKeys(set)).toEqual(['reads.booking', 'on_its_own.booking', 'always_asks.booking_cancel',
      'always_asks.booking_today', 'tells_you.booking_notice']);
    expect(line(set, 'booking')?.text).toBe('In a booking case, it reads your free times at Cal.com for the event type chosen on'
      + ' its line, one day at a time: their start times alone, with no booking and no person in them.');
    expect(line(set, 'playbook')?.text).toBe(`${AI_AUTOMATION_PER_CASE_BOOKING_DOES} A sales case becomes a lead once its AI has`
      + ' read what they want and how many or how much, from email that passed its sender check.');
    // Still a sales automation too: its leads and discount always ask.
    expect(linesOf(set, 'always_asks').map((each) => each.key)).toEqual(['promises', 'booking_cancel', 'booking_today', 'lead', 'discount']);
  });
});

describe('D-410 slice 4b — an AI automation\'s line on the Set up page (§17.3)', () => {
  const RECIPE = 'answer-customer-support-mail';
  /** The line for the dish `dsh_desk`, by default on, with every piece set and read. */
  const setup = (dish: Partial<NonNullable<AiAutomationSetupFacts['dish']>> = {}) => aiAutomationSetupLine({
    recipe_id: RECIPE, name: 'Front desk',
    dish: { automation_id: 'dsh_desk', dish_on: true, page: aiAutomationWhatItDoes(facts()), ...dish },
  });

  it('switched on, in rehearsal, nothing missing and every piece read: done, with no gaps', () => {
    expect(setup()).toEqual({
      recipe_id: RECIPE, automation_id: 'dsh_desk', name: 'Front desk', state: 'done',
      text: '“Front desk” is switched on, in rehearsal.', gaps: [],
    });
  });

  it('D-410 slice 10, part 4 — switched on with Auto on: said so', () => {
    const page = aiAutomationWhatItDoes(facts({ settings: { ...facts().settings, auto: { on_at: NOW - DAY } } }));
    expect(setup({ page })).toMatchObject({ state: 'done', text: '“Front desk” is switched on, with Auto on.', gaps: [] });
  });

  it('its gaps are its What it does\'s own lines, what is missing then what may be out of date, and each is to set up', () => {
    const page = aiAutomationWhatItDoes(facts({
      settings: { ...facts().settings, model_source_id: undefined, knowledge: { memory_ids: ['m1'] } },
      knowledge: { found: 1, deleted: 0 },
    }));
    const out = setup({ page });
    expect(out).toMatchObject({ state: 'todo', text: '“Front desk” is switched on, in rehearsal.' });
    expect(out.gaps).toEqual([...linesOf(page, 'missing'), ...linesOf(page, 'out_of_date')]);
    expect(out.gaps.map((gap) => gap.key)).toEqual(['model', 'knowledge_review']);
  });

  it('a piece it could not read is listed; with nothing missing the line is unknown, never done', () => {
    const out = setup({ page: aiAutomationWhatItDoes(facts({ knowledge: 'unreadable' })) });
    expect(out).toMatchObject({ state: 'unknown', text: '“Front desk” is switched on, in rehearsal.' });
    expect(out.gaps.map((gap) => [gap.key, gap.text, gap.unreadable])).toEqual([
      ['knowledge', 'Recued could not read its notes.', true],
    ]);
    // A gap too: a thing to set up, the gap listed first.
    const both = setup({ page: aiAutomationWhatItDoes(facts({ knowledge: 'unreadable', model_set_up: false })) });
    expect(both.state).toBe('todo');
    expect(both.gaps.map((gap) => gap.key)).toEqual(['model', 'knowledge']);
  });

  it('switched off: the line says so, and its source\'s gap does not say it again', () => {
    const off = setup({ dish_on: false, page: aiAutomationWhatItDoes(facts({ dish_on: false, model_set_up: false })) });
    expect(off).toMatchObject({ state: 'todo', text: '“Front desk” is switched off.' });
    expect(off.gaps.map((gap) => gap.key)).toEqual(['model']);
    // Nothing else missing: still a thing to set up, since no email reaches it.
    expect(setup({ dish_on: false, page: aiAutomationWhatItDoes(facts({ dish_on: false })) }))
      .toMatchObject({ state: 'todo', text: '“Front desk” is switched off.', gaps: [] });
  });

  it('on today\'s rules: switched on, not in rehearsal, and why is its gap; a dish with no AI settings reads the same', () => {
    const page = aiAutomationWhatItDoes(facts({ settings: { ...facts().settings, switched_over: false } }));
    const kept = setup({ page });
    expect(kept).toMatchObject({ state: 'todo', text: '“Front desk” is switched on.' });
    expect(kept.gaps.map((gap) => gap.text))
      .toEqual(['It keeps today\'s rules until you switch it over, so no email is handed to its AI.']);
    expect(setup({ page: 'todays_rules' })).toEqual(kept);
  });

  it('a recipe with no dish is not switched on; a dish whose settings could not be read says so', () => {
    expect(aiAutomationSetupLine({ recipe_id: RECIPE, name: 'Reply Desk' }))
      .toEqual({ recipe_id: RECIPE, name: 'Reply Desk', state: 'todo', text: '“Reply Desk” is not switched on.', gaps: [] });
    expect(setup({ page: null })).toEqual({
      recipe_id: RECIPE, automation_id: 'dsh_desk', name: 'Front desk', state: 'unknown',
      text: 'Recued could not read the settings of “Front desk”.', gaps: [],
    });
  });

  it('in rehearsal only while its page says so', () => {
    // A later server's page for an automation past rehearsal has no rehearsal line: the line says switched on, no more.
    const page = aiAutomationWhatItDoes(facts());
    const past = { ...page, sections: page.sections.map((each) => ({ ...each, lines: each.lines.filter((l) => l.key !== 'rehearsal') })) };
    expect(setup({ page: past })).toMatchObject({ state: 'done', text: '“Front desk” is switched on.' });
  });
});

describe('D-410 slice 9 — its gaps by the asks they would have saved, from its log (§17.3)', () => {
  const missing = (page: AiAutomationWhatItDoes): string[] => linesOf(page, 'missing').map((each) => each.key);
  // No notes and no lookups, and where its AI runs not set up now: three gaps, in the order its pieces are read.
  const bare = (extra: Partial<AiAutomationWhatFacts> = {}) => facts({
    settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1' },
    knowledge: { found: 0, deleted: 0 }, lookups: [], model_set_up: false, ...extra,
  });

  it('with none of its notes, says how many replies asked for want of them, and lists that gap first', () => {
    expect(missing(aiAutomationWhatItDoes(bare()))).toEqual(['model', 'knowledge', 'lookups']);
    const page = aiAutomationWhatItDoes(bare({ unstated: { asks: 3, by_kind: { delivery: 2, other: 1 } } }));
    expect(missing(page)).toEqual(['knowledge', 'model', 'lookups']);
    expect(line(page, 'knowledge')!.text).toBe('It has none of your notes, so it answers from the email alone, and a reply that'
      + ' promises anything asks you every time. In its log, 3 replies asked you because of it.');
    expect(line(aiAutomationWhatItDoes(bare({ unstated: { asks: 1, by_kind: { delivery: 1 } } })), 'knowledge')!.text)
      .toMatch(/ In its log, 1 reply asked you because of it\.$/u);
    // None counted, or a log it could not read: as before.
    for (const unstated of [{ asks: 0, by_kind: {} }, 'unreadable' as const]) {
      const quiet = aiAutomationWhatItDoes(bare({ unstated }));
      expect(missing(quiet)).toEqual(['model', 'knowledge', 'lookups']);
      expect(line(quiet, 'knowledge')!.text).not.toContain('In its log');
    }
  });

  it('with notes that leave out what its replies promised, offers a note on it as its first gap', () => {
    const notes = (unstated: AiAutomationWhatFacts['unstated']) => aiAutomationWhatItDoes(facts({ model_set_up: false, ...(unstated !== undefined ? { unstated } : {}) }));
    expect(missing(notes(undefined))).toEqual(['model']);
    const one = notes({ asks: 8, by_kind: { delivery: 8 } });
    expect(missing(one)).toEqual(['knowledge_unstated', 'model']);
    expect(line(one, 'knowledge_unstated')!.text)
      .toBe('Add a note on deliveries or jobs: 8 replies in its log promised a delivery or a job done your notes do not state,'
        + ' so each asked you.');
    expect(line(notes({ asks: 1, by_kind: { booking: 1 } }), 'knowledge_unstated')!.text)
      .toBe('Add a note on bookings: 1 reply in its log promised a booking your notes do not state, so it asked you.');
    // Several kinds, the most asked first; a reply that promised two counts toward both.
    expect(line(notes({ asks: 9, by_kind: { booking: 4, delivery: 6, other: 1 } }), 'knowledge_unstated')!.text)
      .toBe('Add notes on deliveries or jobs, bookings and what it may promise: 9 replies in its log promised what your notes do not'
        + ' state, a delivery or a job done 6 times, a booking 4 times and something once, so each asked you.');
    expect(missing(notes({ asks: 0, by_kind: {} }))).toEqual(['model']);
  });

  it('the Set up page lists its gaps in the same order, so its first is the step that would have saved the most', () => {
    const gaps = aiAutomationSetupLine({
      recipe_id: 'front-desk', name: 'Front desk',
      dish: { automation_id: 'dsh_desk', dish_on: true, page: aiAutomationWhatItDoes(bare({ unstated: { asks: 2, by_kind: { delivery: 2 } } })) },
    }).gaps.map((gap) => gap.key);
    expect(gaps.slice(0, 3)).toEqual(['knowledge', 'model', 'lookups']);
  });
});
