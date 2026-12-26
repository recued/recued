/** D-410 slice 10, part 4 — an email automation's limits and its AI line, on its settings (§4, §5; rulings 9, 11 and
 *  27): where its limits start and what its history raised them to, what a change to them lets it do that is said
 *  first, the numbers the server keeps, and what keeping a typed AI line sets. Pure. */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_AI_LINE_WORDS, AI_AUTOMATION_LIMITS_WORDS, AI_AUTOMATION_START_LIMITS, aiAutomationAiLine,
  aiAutomationAiLineTyped, aiAutomationLimits, aiAutomationLimitsLoosened, aiAutomationLimitsRaisedWords,
  aiAutomationLimitsStartWords, aiAutomationLimitsTyped, aiAutomationSentLine, isAiAutomationLimits, parseDishAiAutomation,
  type DishAiAutomation,
} from '../index.js';

const NONE = { busiest_hour: 0, busiest_day: 0 };

describe('D-410 slice 10, part 4 — where its limits start, and what its history raised them to', () => {
  it('says whose they are: Recued\'s until the owner sets their own', () => {
    expect(AI_AUTOMATION_START_LIMITS).toEqual({ per_hour: 10, per_day: 50 });
    expect(aiAutomationLimitsStartWords({})).toBe('Recued\'s, until you set your own: 10 times an hour and 50 times a day.');
    expect(aiAutomationLimitsStartWords({ limits: { per_hour: 1, per_day: 200 } })).toBe('Yours: once an hour and 200 times a day.');
  });

  it('says nothing more while its history raised neither', () => {
    expect(aiAutomationLimitsRaisedWords({}, NONE)).toBeUndefined();
    // 1.5 times 6 is 9, under Recued's 10; 1.5 times 33 is 49, under 50.
    expect(aiAutomationLimitsRaisedWords({}, { busiest_hour: 6, busiest_day: 33 })).toBeUndefined();
    // Raised to exactly where it starts is not raised.
    expect(aiAutomationLimitsRaisedWords({ limits: { per_hour: 15, per_day: 60 } }, { busiest_hour: 10, busiest_day: 40 })).toBeUndefined();
  });

  it('names which its history raised, and the limits it acts within now', () => {
    expect(aiAutomationLimitsRaisedWords({}, { busiest_hour: 10, busiest_day: 40 }))
      .toBe('Its history raised both: it acts on its own up to 15 times an hour and 60 times a day now.');
    expect(aiAutomationLimitsRaisedWords({}, { busiest_hour: 6, busiest_day: 40 }))
      .toBe('Its history raised the day\'s: it acts on its own up to 10 times an hour and 60 times a day now.');
    expect(aiAutomationLimitsRaisedWords({ limits: { per_hour: 2, per_day: 500 } }, { busiest_hour: 3, busiest_day: 40 }))
      .toBe('Its history raised the hour\'s: it acts on its own up to 4 times an hour and 500 times a day now.');
    // As its turn works them out.
    expect(aiAutomationLimits({}, { busiest_hour: 10, busiest_day: 40 })).toEqual({ per_hour: 15, per_day: 60 });
  });

  it('says how they rise, and one person\'s backstop', () => {
    expect(AI_AUTOMATION_LIMITS_WORDS.rises)
      .toBe('Each rises with its history, to 1.5 times its busiest hour and day of the last 30, and never falls below the number set here.');
    expect(AI_AUTOMATION_LIMITS_WORDS.person).toBe('Whatever they are, one person gets at most 3 replies an hour from it without you.');
    expect(AI_AUTOMATION_LIMITS_WORDS.invalid).toBe('Each is a whole number from 1 to 100,000, an hour\'s no more than a day\'s.');
  });
});

describe('D-410 slice 10, part 4 — a change to its limits that lets it do more is said first (ruling 27)', () => {
  it('says each limit it acts within that rises, from what to what', () => {
    expect(aiAutomationLimitsLoosened({}, { limits: { per_hour: 20, per_day: 50 } }))
      .toEqual(['It may act on its own up to 20 times an hour, not 10 times.']);
    expect(aiAutomationLimitsLoosened({}, { limits: { per_hour: 10, per_day: 80 } }))
      .toEqual(['It may act on its own up to 80 times a day, not 50 times.']);
    expect(aiAutomationLimitsLoosened({ limits: { per_hour: 1, per_day: 1 } }, {}))
      .toEqual(['It may act on its own up to 10 times an hour, not once.', 'It may act on its own up to 50 times a day, not once.']);
  });

  it('says nothing of a change that lowers them, or raises one only to where its history holds it already', () => {
    expect(aiAutomationLimitsLoosened({}, { limits: { per_hour: 5, per_day: 20 } })).toEqual([]);
    expect(aiAutomationLimitsLoosened({ limits: { per_hour: 20, per_day: 100 } }, {})).toEqual([]);
    // Its history keeps it at 30 an hour and 150 a day: 25 and 150 raise neither.
    const busy = { busiest_hour: 20, busiest_day: 100 };
    expect(aiAutomationLimitsLoosened({}, { limits: { per_hour: 25, per_day: 150 } }, busy)).toEqual([]);
    // 40 an hour passes it: said, from what its history had raised it to.
    expect(aiAutomationLimitsLoosened({}, { limits: { per_hour: 40, per_day: 150 } }, busy))
      .toEqual(['It may act on its own up to 40 times an hour, not 30 times.']);
    // Without its history, a raise of where it starts is said.
    expect(aiAutomationLimitsLoosened({}, { limits: { per_hour: 25, per_day: 150 } }))
      .toEqual(['It may act on its own up to 25 times an hour, not 10 times.', 'It may act on its own up to 150 times a day, not 50 times.']);
  });
});

describe('D-410 slice 10, part 4 — the limits as typed: only what the server keeps', () => {
  it('reads whole numbers, spaces around them allowed', () => {
    expect(aiAutomationLimitsTyped('12', '80')).toEqual({ per_hour: 12, per_day: 80 });
    expect(aiAutomationLimitsTyped(' 7 ', '7')).toEqual({ per_hour: 7, per_day: 7 });
    expect(aiAutomationLimitsTyped('1', '100000')).toEqual({ per_hour: 1, per_day: 100_000 });
  });

  it('refuses what the server refuses: none, a fraction, a sign, zero, past the most, an hour\'s over the day\'s', () => {
    for (const [hour, day] of [['', '50'], ['10', ''], ['1.5', '50'], ['-1', '50'], ['+5', '50'], ['0', '50'], ['10', '100001'],
      ['60', '50'], ['1e2', '500'], ['ten', '50'], ['1 0', '50']] as const) {
      expect(aiAutomationLimitsTyped(hour, day), `${hour} / ${day}`).toBeNull();
    }
    // Each one it reads, the server keeps.
    const read = aiAutomationLimitsTyped('100000', '100000')!;
    expect(isAiAutomationLimits(read)).toBe(true);
    expect(parseDishAiAutomation({ switched_over: true, grid: { preset: 'balanced' }, limits: read })).toMatchObject({ ok: true });
  });
});

describe('D-410 slice 10, part 4 — what keeping a typed AI line sets (§5; ruling 9, Q10)', () => {
  const recued: Pick<DishAiAutomation, 'voice'> = {};
  const own: Pick<DishAiAutomation, 'voice'> = { voice: { speaks_for: 'business', ai_line: 'Sent by Ana\'s AI assistant.' } };
  const off: Pick<DishAiAutomation, 'voice'> = { voice: { speaks_for: 'owner', ai_line: '' } };

  it('the line its replies carry already changes nothing', () => {
    expect(aiAutomationAiLineTyped(recued, 'Written by an AI assistant.')).toBeNull();
    expect(aiAutomationAiLineTyped(recued, '  Written by an AI assistant.  ')).toBeNull();
    expect(aiAutomationAiLineTyped(own, 'Sent by Ana\'s AI assistant.')).toBeNull();
    expect(aiAutomationAiLineTyped(off, '   ')).toBeNull();
    expect(aiAutomationAiLineTyped({ voice: { speaks_for: 'owner' } }, 'Written by my AI assistant.')).toBeNull();
    // A line kept with spaces round it is carried without them, as its field shows it.
    const spaced: Pick<DishAiAutomation, 'voice'> = { voice: { speaks_for: 'business', ai_line: '  Mine.  ' } };
    expect(aiAutomationAiLine(spaced)).toBe('Mine.');
    expect(aiAutomationAiLineTyped(spaced, 'Mine.')).toBeNull();
  });

  it('the owner\'s own words are theirs, trimmed; Recued\'s typed in their place go back to Recued\'s', () => {
    expect(aiAutomationAiLineTyped(recued, ' Sent by Ana\'s AI assistant. ')).toBe('Sent by Ana\'s AI assistant.');
    expect(aiAutomationAiLineTyped(own, 'Written by an AI assistant.')).toBeUndefined();
    expect(aiAutomationAiLineTyped(off, 'Written by my AI assistant.')).toBeUndefined();
    // Recued's words in the other voice are the owner's own here.
    expect(aiAutomationAiLineTyped(off, 'Written by an AI assistant.')).toBe('Written by an AI assistant.');
    expect(aiAutomationAiLineTyped(off, 'An AI wrote this.')).toBe('An AI wrote this.');
  });

  it('nothing typed turns it off, while it is on', () => {
    expect(aiAutomationAiLineTyped(recued, '')).toBe('');
    expect(aiAutomationAiLineTyped(own, ' ')).toBe('');
    // What it sets is the line its replies carry.
    expect(aiAutomationAiLine({ voice: { speaks_for: 'business', ai_line: '' } })).toBeUndefined();
  });

  it('2026-12-24 — an email Recued words itself does not say an AI wrote it; the owner\'s own line, or none, is as in its replies', () => {
    expect(aiAutomationSentLine(recued)).toBe('Sent by an AI assistant.');
    expect(aiAutomationSentLine({ voice: { speaks_for: 'owner' } })).toBe('Sent by my AI assistant.');
    expect(aiAutomationSentLine(own)).toBe('Sent by Ana\'s AI assistant.');
    expect(aiAutomationSentLine({ voice: { speaks_for: 'business', ai_line: '  Mine.  ' } })).toBe('Mine.');
    expect(aiAutomationSentLine(off)).toBeUndefined();
  });

  it('turning it off says the EU requires it', () => {
    expect(AI_AUTOMATION_AI_LINE_WORDS.offWhy).toBe('Since 2 August 2026, the EU\'s AI Act requires telling people they are dealing'
      + ' with an AI, unless it is obvious (Article 50(1)). Its replies would no longer say an AI wrote them.');
    expect(AI_AUTOMATION_AI_LINE_WORDS.long).toBe('At most 200 characters.');
  });
});
