/** D-410 slice 10, part 4, step 4c-3 — what an email automation's settings set, as its What it does says it (§17.3; §4,
 *  §4.1, §5; ruling 11): when its Notify first cells tell the owner, and the messages they wait for, under When it tells
 *  you, with a message that is off, or reaches the owner only in the app, among what is missing; the limits it acts on
 *  its own within, as its history raised them; and the line each reply it sends ends with. Pure. */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_LIMITS_WORDS, AI_AUTOMATION_WHERE_KINDS, GRID_PRESETS, aiAutomationNotifyFirstTellsWords,
  aiAutomationSetupLine, aiAutomationWhatItDoes,
  type AiAutomationDayMessage, type AiAutomationDayMessages, type AiAutomationGrid, type AiAutomationWhatFacts,
  type AiAutomationWhatItDoes, type AiAutomationWhatLine, type DishAiAutomation, type GridCell,
} from '../index.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 11, 12);
const ORDERS = 'recued-core/shopify.order.search';
const A: GridCell = 'auto', N: GridCell = 'notify_first', L: GridCell = 'ask_until_learned', E: GridCell = 'ask_every_time';
const X: GridCell = 'not_allowed';

/** An automation with every piece set and read, on the grid given. */
const settingsWith = (extra: Partial<DishAiAutomation> = {}): DishAiAutomation => ({
  switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1',
  knowledge: { memory_ids: ['m1'], reviewed_at: NOW - 10 * DAY }, reach: { lookups: [ORDERS] }, ...extra,
});
const facts = (extra: Partial<AiAutomationWhatFacts> = {}): AiAutomationWhatFacts => ({
  automation_id: 'dsh_desk',
  name: 'Front desk',
  settings: settingsWith(),
  dish_on: true,
  sources: { all: false, mailboxes: ['shop@example.com'], triggers: 1, triggers_on: 1, filtered: false },
  knowledge: { found: 1, deleted: 0 },
  lookups: [{ op_id: ORDERS, installed: true }],
  data_apps: [],
  model_set_up: true,
  calls: { read: 4, total: 4, more: false, on_its_own: { balanced: 1, cautious: 0, hands_off: 3 } },
  ask_channels: ['ui', 'telegram'],
  paused_all: { ai: false, server: false },
  others: [],
  starts: { kinds: ['task'], recipes: [], deeper: false },
  now: NOW,
  time_zone: 'Europe/London',
  ...extra,
});
const AUTO = { on_at: NOW - DAY };

const keysOf = (page: AiAutomationWhatItDoes, section: string): string[] =>
  (page.sections.find((candidate) => candidate.key === section)?.lines ?? []).map((one) => one.key);
const line = (page: AiAutomationWhatItDoes, key: string): AiAutomationWhatLine | undefined =>
  page.sections.flatMap((section) => section.lines).find((candidate) => candidate.key === key);
const sectionOf = (page: AiAutomationWhatItDoes, key: string): string | undefined =>
  page.sections.find((section) => section.lines.some((candidate) => candidate.key === key))?.key;

/** Its own cells: Routine and Normal sends tell first (Recued's short wait); Routine changes of records too ("Your day"
 *  by Recued's), and Important creations; Normal changes of records, timed by the owner, in Close the day. */
const CUSTOM: AiAutomationGrid = {
  preset: 'custom',
  cells: { routine: [A, A, N, N, E], normal: [A, A, N, N, E], important: [A, N, E, E, E], critical: [A, E, E, E, X] },
  notify_first: { timings: { 'normal.3': 'close_the_day' } },
};
const message = (extra: Partial<AiAutomationDayMessage> = {}): AiAutomationDayMessage =>
  ({ on: true, reaches: true, time: '07:30', brings: ['agenda'], ...extra });
const MESSAGES: AiAutomationDayMessages = { your_day: message(), close_the_day: message({ time: '21:00', brings: [] }) };

describe('D-410 slice 10, part 4, step 4c-3 — when its Notify first cells tell you, on What it does (§17.3, §4.1)', () => {
  it('a grid with no Notify first cell says nothing of them, and reads no message', () => {
    const page = aiAutomationWhatItDoes(facts({ messages: MESSAGES }));
    expect(keysOf(page, 'tells_you').filter((key) => key.startsWith('notify_first'))).toEqual([]);
    expect(keysOf(page, 'missing')).toEqual([]);
  });

  it('Hands-off\'s send: told in a notice of its own, going after the short wait; in rehearsal, as it will once Auto is on', () => {
    const on = aiAutomationWhatItDoes(facts({ settings: settingsWith({ grid: { preset: 'hands_off' }, auto: AUTO }) }));
    expect(line(on, 'notify_first:short_wait')?.text).toBe('Before it sends outside in Normal cases, it tells you what it is'
      + ' about to do in a notice of its own, and goes ahead 10 minutes later unless you stop it.');
    expect(sectionOf(on, 'notify_first:short_wait')).toBe('tells_you');
    const rehearsal = aiAutomationWhatItDoes(facts({ settings: settingsWith({ grid: { preset: 'hands_off' } }) }));
    expect(line(rehearsal, 'notify_first:short_wait')?.text).toBe('Once Auto is on, before it sends outside in Normal cases,'
      + ' it tells you what it is about to do in a notice of its own, and goes ahead 10 minutes later unless you stop it.');
    // The owner's wait, a minute or many.
    const wait = (minutes: number): string | undefined => line(aiAutomationWhatItDoes(facts({
      settings: settingsWith({ grid: { preset: 'hands_off', notify_first: { wait_minutes: minutes } }, auto: AUTO }),
    })), 'notify_first:short_wait')?.text;
    expect(wait(1)).toContain('goes ahead 1 minute later unless you stop it.');
    expect(wait(45)).toContain('goes ahead 45 minutes later unless you stop it.');
  });

  it('each timing its cells use, once, in order: what they do, column by column, with the cases', () => {
    const page = aiAutomationWhatItDoes(facts({ settings: settingsWith({ grid: CUSTOM, auto: AUTO }) }));
    expect(keysOf(page, 'tells_you').filter((key) => key.startsWith('notify_first'))).toEqual([
      'notify_first:short_wait', 'notify_first:your_day', 'notify_first:close_the_day',
    ]);
    expect(line(page, 'notify_first:short_wait')?.text).toBe('Before it sends outside in Routine and Normal cases, it tells you'
      + ' what it is about to do in a notice of its own, and goes ahead 10 minutes later unless you stop it.');
    expect(line(page, 'notify_first:your_day')?.text).toBe('Before it creates inside Recued in Important cases or changes'
      + ' records in Routine cases, it lists what it is about to do in Your day, your morning message, and goes ahead an hour'
      + ' after that reaches you unless you stop it.');
    expect(line(page, 'notify_first:close_the_day')?.text).toBe('Before it changes records in Normal cases, it lists what it is'
      + ' about to do in Close the day, your evening notice, and goes ahead an hour after that reaches you unless you stop'
      + ' it.');
    // Every case, and three columns.
    const wide: AiAutomationGrid = {
      preset: 'custom',
      cells: { routine: [N, N, N, L, E], normal: [N, N, E, E, E], important: [N, E, E, E, E], critical: [N, E, E, E, X] },
    };
    expect(aiAutomationNotifyFirstTellsWords(wide, true).map((one) => one.text)).toEqual([
      'Before it looks and drafts in every case, creates inside Recued in Routine and Normal cases or changes records in'
        + ' Routine cases, it lists what it is about to do in Your day, your morning message, and goes ahead an hour after'
        + ' that reaches you unless you stop it.',
    ]);
    // Read from Recued's presets as they are: only Hands-off has one.
    expect(GRID_PRESETS.balanced.normal).not.toContain(N);
  });

  it('a message read as on and reaching you is said with its time; with no gap', () => {
    const page = aiAutomationWhatItDoes(facts({ settings: settingsWith({ grid: CUSTOM, auto: AUTO }), messages: MESSAGES }));
    expect(line(page, 'notify_first:your_day')?.text).toContain('in Your day, your morning message at 07:30, and goes ahead');
    expect(line(page, 'notify_first:close_the_day')?.text).toContain('in Close the day, your evening notice at 21:00, and goes');
    expect(keysOf(page, 'missing')).toEqual([]);
    expect(line(page, 'notify_first_messages')).toBeUndefined();
  });

  it('one off, or reaching you only in the app, is missing, with where it is set; said without a time', () => {
    const page = aiAutomationWhatItDoes(facts({
      settings: settingsWith({ grid: CUSTOM, auto: AUTO }),
      messages: { your_day: message({ on: false }), close_the_day: message({ time: '21:00', reaches: false }) },
    }));
    expect(keysOf(page, 'missing')).toEqual(['notify_first_message:your_day', 'notify_first_message:close_the_day']);
    expect(line(page, 'notify_first_message:your_day')?.text).toBe('Your day is off, so what waits for it asks you instead.');
    expect(line(page, 'notify_first_message:close_the_day')?.text)
      .toBe('Close the day reaches you only in the app, so what waits for it asks you instead.');
    expect(line(page, 'notify_first_message:your_day')?.where).toEqual({ kind: 'today', words: 'Today → Daily stream' });
    expect(AI_AUTOMATION_WHERE_KINDS).toContain('today');
    expect(line(page, 'notify_first:your_day')?.text).toContain('in Your day, your morning message, and goes ahead');
    expect(line(page, 'notify_first:close_the_day')?.text).toContain('in Close the day, your evening notice, and goes ahead');
    // A gap the Set up page lists, as it lists every gap.
    const setup = aiAutomationSetupLine({
      recipe_id: 'support-desk', name: 'Front desk', dish: { automation_id: 'dsh_desk', dish_on: true, page },
    });
    expect(setup.state).toBe('todo');
    expect(setup.gaps.map((gap) => gap.key)).toEqual(['notify_first_message:your_day', 'notify_first_message:close_the_day']);
  });

  it('only the messages its cells wait for: one off that none waits for is no gap', () => {
    const sends: AiAutomationGrid = { preset: 'hands_off', notify_first: { timings: { 'normal.4': 'your_day' } } };
    const page = aiAutomationWhatItDoes(facts({
      settings: settingsWith({ grid: sends, auto: AUTO }),
      messages: { your_day: message(), close_the_day: message({ on: false }) },
    }));
    expect(keysOf(page, 'tells_you').filter((key) => key.startsWith('notify_first'))).toEqual(['notify_first:your_day']);
    expect(keysOf(page, 'missing')).toEqual([]);
  });

  it('messages Recued could not read are said so, on their own line, and never as on or off', () => {
    const both = aiAutomationWhatItDoes(facts({ settings: settingsWith({ grid: CUSTOM, auto: AUTO }), messages: 'unreadable' }));
    expect(line(both, 'notify_first_messages')).toEqual({
      key: 'notify_first_messages',
      text: 'Recued could not read whether Your day and Close the day are on. While either is off, or reaches you only in'
        + ' the app, what waits for it asks you instead.',
      where: { kind: 'today', words: 'Today → Daily stream' },
      unreadable: true,
    });
    expect(sectionOf(both, 'notify_first_messages')).toBe('tells_you');
    expect(keysOf(both, 'missing')).toEqual([]);
    expect(line(both, 'notify_first:your_day')?.text).toContain('your morning message, and goes ahead');
    // One the server cannot tell is named alone; the other, read, says how it stands.
    const one = aiAutomationWhatItDoes(facts({
      settings: settingsWith({ grid: CUSTOM, auto: AUTO }), messages: { your_day: null, close_the_day: message({ on: false }) },
    }));
    expect(line(one, 'notify_first_messages')?.text).toBe('Recued could not read whether Your day is on. While it is off, or'
      + ' reaches you only in the app, what waits for it asks you instead.');
    expect(keysOf(one, 'missing')).toEqual(['notify_first_message:close_the_day']);
    // Messages not said: nothing of them.
    const unsaid = aiAutomationWhatItDoes(facts({ settings: settingsWith({ grid: CUSTOM, auto: AUTO }) }));
    expect(line(unsaid, 'notify_first_messages')).toBeUndefined();
    expect(keysOf(unsaid, 'missing')).toEqual([]);
  });
});

describe('D-410 slice 10, part 4, step 4c-3 — the limits it acts on its own within, on What it does (§17.3; §4, ruling 11)', () => {
  const NONE = { busiest_hour: 0, busiest_day: 0 };
  const limits = (extra: Partial<DishAiAutomation>, history: AiAutomationWhatFacts['limits_history']): AiAutomationWhatLine | undefined =>
    line(aiAutomationWhatItDoes(facts({ settings: settingsWith(extra), ...(history !== undefined ? { limits_history: history } : {}) })),
      'limits');
  const PAST = ' Past either, what it would do on its own waits for you: the first asks at once, and the rest of that hour in'
    + ` one ask when the hour is up. ${AI_AUTOMATION_LIMITS_WORDS.person}`;

  it('whose they are, as they start, and what goes past them; in rehearsal, as they will hold', () => {
    expect(limits({ auto: AUTO }, NONE)).toEqual({
      key: 'limits', text: `It acts on its own up to 10 times an hour and 50 times a day, Recued's limits.${PAST}`,
    });
    expect(limits({}, NONE)?.text)
      .toBe(`Once Auto is on, it acts on its own up to 10 times an hour and 50 times a day, Recued's limits.${PAST}`);
    expect(limits({ auto: AUTO, limits: { per_hour: 1, per_day: 200 } }, NONE)?.text)
      .toBe(`It acts on its own up to once an hour and 200 times a day, your limits.${PAST}`);
  });

  it('as its history raised them, from what', () => {
    expect(limits({ auto: AUTO }, { busiest_hour: 10, busiest_day: 40 })?.text).toBe('It acts on its own up to 15 times an'
      + ` hour and 60 times a day: its history raised Recued's limits, 10 times an hour and 50 times a day.${PAST}`);
    // One raised is enough to say so; the other is where it starts.
    expect(limits({ auto: AUTO, limits: { per_hour: 2, per_day: 500 } }, { busiest_hour: 3, busiest_day: 40 })?.text)
      .toBe('It acts on its own up to 4 times an hour and 500 times a day: its history raised your limits, 2 times an hour'
        + ` and 500 times a day.${PAST}`);
    // …or the day alone.
    expect(limits({ auto: AUTO, limits: { per_hour: 20, per_day: 50 } }, { busiest_hour: 5, busiest_day: 40 })?.text)
      .toBe('It acts on its own up to 20 times an hour and 60 times a day: its history raised your limits, 20 times an hour'
        + ` and 50 times a day.${PAST}`);
  });

  it('a history Recued could not read leaves them as they start, and says it may act more often', () => {
    const unread = limits({ auto: AUTO }, 'unreadable');
    expect(unread).toEqual({
      key: 'limits',
      text: `It acts on its own up to 10 times an hour and 50 times a day, Recued's limits. ${AI_AUTOMATION_LIMITS_WORDS.unread}`
        + PAST,
      unreadable: true,
    });
  });

  it('under When it tells you, after its Notify first cells and before where its asks reach; not said, nothing', () => {
    const page = aiAutomationWhatItDoes(facts({
      settings: settingsWith({ grid: { preset: 'hands_off' }, auto: AUTO }), limits_history: NONE,
    }));
    const told = keysOf(page, 'tells_you');
    expect(told.indexOf('limits')).toBe(told.indexOf('notify_first:short_wait') + 1);
    expect(told.indexOf('asks')).toBe(told.indexOf('limits') + 1);
    expect(limits({ auto: AUTO }, undefined)).toBeUndefined();
  });
});

describe('D-410 slice 10, part 4, step 4c-3 — the line each reply it sends ends with, on What it does (§5; ruling 9, Q10)', () => {
  const said = (voice?: DishAiAutomation['voice']): AiAutomationWhatItDoes =>
    aiAutomationWhatItDoes(facts({ settings: settingsWith(voice !== undefined ? { voice } : {}) }));

  it('Recued\'s words, in its voice, or the owner\'s own, as its replies carry them', () => {
    expect(line(said(), 'ai_line')?.text).toBe('Each reply it sends ends with “Written by an AI assistant.”, Recued\'s words,'
      + ' so whoever reads it knows an AI wrote it.');
    expect(line(said({ speaks_for: 'owner' }), 'ai_line')?.text).toBe('Each reply it sends ends with “Written by my AI'
      + ' assistant.”, Recued\'s words, so whoever reads it knows an AI wrote it.');
    expect(line(said({ speaks_for: 'business', ai_line: '  Sent by Ana\'s AI assistant.  ' }), 'ai_line')?.text)
      .toBe('Each reply it sends ends with “Sent by Ana\'s AI assistant.”, your own words, so whoever reads it knows an AI'
        + ' wrote it.');
    expect(sectionOf(said(), 'ai_line')).toBe('on_its_own');
  });

  it('2026-12-24 — an email Recued words itself ends with a line that is true of it, where the automation sends one', () => {
    const line_ = (over: Partial<DishAiAutomation>) => line(aiAutomationWhatItDoes(facts({ settings: settingsWith(over) })), 'ai_line')?.text;
    const replies = 'Each reply it sends ends with “Written by an AI assistant.”, Recued\'s words, so whoever reads it knows an AI wrote it.';
    expect(line_({ reminds_invoices: { from: 'gmail-main' } }))
      .toBe(`${replies} An email Recued words itself, such as a payment reminder, ends with “Sent by an AI assistant.”`);
    expect(line_({ tenant_requests: {} }))
      .toBe(`${replies} An email Recued words itself, such as the one to your contractor, ends with “Sent by an AI assistant.”`);
    // The owner's own words end every email alike, so nothing more is said.
    expect(line_({ reminds_invoices: { from: 'gmail-main' },
      voice: { speaks_for: 'business', ai_line: 'Sent by Ana\'s AI assistant.' } }))
      .toBe('Each reply it sends ends with “Sent by Ana\'s AI assistant.”, your own words, so whoever reads it knows an AI wrote it.');
  });

  it('turned off, it says so and why it is on by default; nothing asks because of it, so it is no gap', () => {
    const off = said({ speaks_for: 'business', ai_line: '' });
    expect(line(off, 'ai_line')?.text).toBe('Its replies do not say an AI wrote them: its AI line is off. Since 2 August 2026,'
      + ' the EU\'s AI Act requires telling people they are dealing with an AI, unless it is obvious (Article 50(1)).');
    expect(sectionOf(off, 'ai_line')).toBe('on_its_own');
    expect(keysOf(off, 'missing')).toEqual([]);
    const setup = aiAutomationSetupLine({
      recipe_id: 'support-desk', name: 'Front desk', dish: { automation_id: 'dsh_desk', dish_on: true, page: off },
    });
    expect(setup.state).toBe('done');
  });
});
