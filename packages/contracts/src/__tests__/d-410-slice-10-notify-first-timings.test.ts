/** D-410 slice 10, part 4 — when an email automation's Notify first cells tell the owner, on its settings (§4.1; ruling
 *  9): its grid's Notify first cells with their timings, the words each timing and the short wait are said in, the wait
 *  as typed, and what keeping the owner's choices sets. Pure. */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_NOTIFY_FIRST_TIMING_WORDS, AI_AUTOMATION_NOTIFY_FIRST_WORDS, GRID_PRESETS, NOTIFY_FIRST_TIMINGS,
  aiAutomationGridCellWords, aiAutomationNotifyFirstCells, aiAutomationNotifyFirstWaitTyped,
  aiAutomationNotifyFirstWaitWords, aiAutomationNotifyFirstWith, isAiAutomationGrid,
  type AiAutomationGrid, type GridCells,
  // The messages its cells wait for.
  AI_AUTOMATION_DAY_MESSAGE_WORDS, aiAutomationDayMessageBringsWords, aiAutomationDayMessagesUsed,
  aiAutomationDayMessageStateWords, type AiAutomationDayMessage,
} from '../index.js';

/** Custom: Balanced, with an Important change of records and a Routine send set to Notify first. */
const CUSTOM: AiAutomationGrid = {
  preset: 'custom',
  cells: {
    ...GRID_PRESETS.balanced,
    routine: ['auto', 'auto', 'auto', 'notify_first', 'ask_until_learned'],
    important: ['auto', 'auto', 'notify_first', 'ask_every_time', 'ask_every_time'],
  } as GridCells,
};

describe('D-410 slice 10, part 4 — its grid\'s Notify first cells, each with when it tells the owner', () => {
  it('lists them row by row: none in Balanced or Cautious, Hands-off\'s Normal send, and the owner\'s own', () => {
    expect(aiAutomationNotifyFirstCells({ preset: 'balanced' })).toEqual([]);
    expect(aiAutomationNotifyFirstCells({ preset: 'cautious' })).toEqual([]);
    expect(aiAutomationNotifyFirstCells({ preset: 'hands_off' }))
      .toEqual([{ incident: 'normal', action: 4, key: 'normal.4', timing: 'short_wait' }]);
    // Recued's: a send someone waits on after the short wait, anything else in Your day.
    expect(aiAutomationNotifyFirstCells(CUSTOM)).toEqual([
      { incident: 'routine', action: 4, key: 'routine.4', timing: 'short_wait' },
      { incident: 'important', action: 3, key: 'important.3', timing: 'your_day' },
    ]);
  });

  it('says the owner\'s timing for a cell, and keeps one for a cell that is not Notify first out of the list', () => {
    const timed: AiAutomationGrid = {
      ...CUSTOM, notify_first: { timings: { 'routine.4': 'close_the_day', 'normal.2': 'short_wait' } },
    };
    expect(aiAutomationNotifyFirstCells(timed).map((cell) => [cell.key, cell.timing]))
      .toEqual([['routine.4', 'close_the_day'], ['important.3', 'your_day']]);
  });

  it('names each cell as its grid does', () => {
    expect(aiAutomationGridCellWords('normal', 4)).toBe('Normal cases, Send outside');
    expect(aiAutomationGridCellWords('important', 3)).toBe('Important cases, Change records');
  });
});

describe('D-410 slice 10, part 4 — the words its timings and its short wait are said in', () => {
  it('names each timing, and says what each does, a message\'s an hour after it reaches the owner', () => {
    expect(NOTIFY_FIRST_TIMINGS.map((timing) => AI_AUTOMATION_NOTIFY_FIRST_TIMING_WORDS[timing].name))
      .toEqual(['After a short wait', 'In Your day', 'In Close the day']);
    expect(AI_AUTOMATION_NOTIFY_FIRST_TIMING_WORDS.short_wait.does)
      .toBe('Its own notice at once, and it goes after the wait unless you stop it.');
    expect(AI_AUTOMATION_NOTIFY_FIRST_TIMING_WORDS.your_day.does)
      .toBe('Listed in your morning message, and it goes an hour after that reaches you unless you stop it.');
    expect(AI_AUTOMATION_NOTIFY_FIRST_TIMING_WORDS.close_the_day.does)
      .toBe('Listed in your evening notice, and it goes an hour after that reaches you unless you stop it.');
  });

  it('says whose the wait is, and how long', () => {
    expect(aiAutomationNotifyFirstWaitWords({ preset: 'hands_off' })).toBe('Recued\'s, until you set your own: 10 minutes.');
    expect(aiAutomationNotifyFirstWaitWords({ preset: 'hands_off', notify_first: { wait_minutes: 1 } })).toBe('Yours: 1 minute.');
    expect(aiAutomationNotifyFirstWaitWords({ preset: 'hands_off', notify_first: { wait_minutes: 90 } })).toBe('Yours: 90 minutes.');
    expect(AI_AUTOMATION_NOTIFY_FIRST_WORDS.invalid).toBe('A whole number of minutes from 1 to 1,440.');
    expect(AI_AUTOMATION_NOTIFY_FIRST_WORDS.waitRange)
      .toBe('From 1 to 1,440, a day: a longer wait is what Your day and Close the day are for.');
  });
});

describe('D-410 slice 10, part 4 — the short wait as typed: only what the server keeps', () => {
  it('reads whole minutes from 1 to a day, spaces around them allowed', () => {
    expect(aiAutomationNotifyFirstWaitTyped('15')).toBe(15);
    expect(aiAutomationNotifyFirstWaitTyped(' 1 ')).toBe(1);
    expect(aiAutomationNotifyFirstWaitTyped('1440')).toBe(1440);
  });

  it('refuses what the server refuses: none, zero, past a day, a fraction, a sign, words', () => {
    for (const typed of ['', ' ', '0', '1441', '10000', '1.5', '-1', '+5', '1e2', 'ten', '1 0']) {
      expect(aiAutomationNotifyFirstWaitTyped(typed), typed).toBeNull();
    }
    // Each one it reads, the server keeps.
    for (const minutes of [1, 1440]) {
      expect(isAiAutomationGrid({ preset: 'hands_off', notify_first: { wait_minutes: aiAutomationNotifyFirstWaitTyped(String(minutes)) } }))
        .toBe(true);
    }
  });
});

describe('D-410 slice 10, part 4 — what keeping the owner\'s choices sets', () => {
  const kept: AiAutomationGrid = { ...CUSTOM, notify_first: { timings: { 'normal.2': 'close_the_day' }, wait_minutes: 20 } };

  it('a timing chosen joins the others, a timing kept for a cell set to something else stays, and the wait stays', () => {
    const next = aiAutomationNotifyFirstWith(kept, { timings: { 'routine.4': 'your_day' } });
    expect(next).toEqual({ timings: { 'normal.2': 'close_the_day', 'routine.4': 'your_day' }, wait_minutes: 20 });
    expect(isAiAutomationGrid({ ...CUSTOM, notify_first: next })).toBe(true);
    // A timing chosen again replaces the cell's.
    expect(aiAutomationNotifyFirstWith(kept, { timings: { 'normal.2': 'short_wait' } }))
      .toEqual({ timings: { 'normal.2': 'short_wait' }, wait_minutes: 20 });
  });

  it('the wait: the owner\'s, Recued\'s (null), or as it was (absent); the timings stay', () => {
    expect(aiAutomationNotifyFirstWith(kept, { wait_minutes: 45 })).toEqual({ timings: { 'normal.2': 'close_the_day' }, wait_minutes: 45 });
    expect(aiAutomationNotifyFirstWith(kept, { wait_minutes: null })).toEqual({ timings: { 'normal.2': 'close_the_day' } });
    expect(aiAutomationNotifyFirstWith(kept, {})).toEqual(kept.notify_first);
  });

  it('nothing left: none', () => {
    expect(aiAutomationNotifyFirstWith({ preset: 'hands_off', notify_first: { wait_minutes: 5 } }, { wait_minutes: null })).toBeUndefined();
    expect(aiAutomationNotifyFirstWith({ preset: 'hands_off' }, {})).toBeUndefined();
    expect(aiAutomationNotifyFirstWith({ preset: 'hands_off' }, { timings: { 'normal.4': 'your_day' } }))
      .toEqual({ timings: { 'normal.4': 'your_day' } });
  });
});

describe('D-410 slice 10, part 4 — the messages its cells wait for: how each stands, and what turning one on brings', () => {
  const day = (message: Partial<AiAutomationDayMessage> = {}): AiAutomationDayMessage =>
    ({ on: false, reaches: true, time: '07:30', brings: ['agenda', 'coming_up'], ...message });
  const close = (message: Partial<AiAutomationDayMessage> = {}): AiAutomationDayMessage =>
    ({ on: false, reaches: true, time: '21:00', brings: [], ...message });

  it('lists the messages its timings use, once each, in order; the short wait is none', () => {
    expect(aiAutomationDayMessagesUsed([])).toEqual([]);
    expect(aiAutomationDayMessagesUsed(['short_wait', 'short_wait'])).toEqual([]);
    expect(aiAutomationDayMessagesUsed(['close_the_day', 'short_wait', 'your_day', 'close_the_day']))
      .toEqual(['your_day', 'close_the_day']);
    expect(aiAutomationDayMessagesUsed(new Set(['close_the_day'] as const))).toEqual(['close_the_day']);
  });

  it('says how each stands: on and reaching the owner, it carries what waits for it; off, or only in the app, that asks', () => {
    expect(aiAutomationDayMessageStateWords('your_day', day({ on: true }))).toBe('Your day is on, at 07:30.');
    expect(aiAutomationDayMessageStateWords('close_the_day', close({ on: true, time: '22:15' })))
      .toBe('Close the day is on, at 22:15.');
    // Off is off, wherever it would reach.
    for (const reaches of [true, false]) {
      expect(aiAutomationDayMessageStateWords('your_day', day({ reaches })))
        .toBe('Your day is off, so what waits for it asks you instead.');
    }
    expect(aiAutomationDayMessageStateWords('close_the_day', close({ on: true, reaches: false })))
      .toBe('Close the day reaches you only in the app, so what waits for it asks you instead.');
  });

  it('says first what turning "Your day" on brings: when it goes, a day with something to list, and its parts that are on, '
    + 'as Today names them', () => {
    expect(aiAutomationDayMessageBringsWords('your_day', day())).toBe('Turning on Your day sends it at 07:30 each day it has '
      + 'something to list: the Agenda, Coming up and what waits for it.');
    expect(aiAutomationDayMessageBringsWords('your_day', day({ time: '06:45', brings: ['reminders'] })))
      .toBe('Turning on Your day sends it at 06:45 each day it has something to list: your reminders and what waits for it.');
    // In Today's order, however they come.
    expect(aiAutomationDayMessageBringsWords('your_day', day({ brings: ['suggestions', 'reminders', 'agenda', 'due_today', 'coming_up'] })))
      .toBe('Turning on Your day sends it at 07:30 each day it has something to list: the Agenda, Coming up, Due today, your '
        + 'reminders, AI suggestions and what waits for it.');
    expect(aiAutomationDayMessageBringsWords('your_day', day({ brings: [] })))
      .toBe('Turning on Your day sends it at 07:30 each day it has something to list: what waits for it.');
  });

  it('…and Close the day\'s: every evening, quiet days too, to ask what the owner did', () => {
    expect(aiAutomationDayMessageBringsWords('close_the_day', close())).toBe('Turning on Close the day sends it every day at '
      + '21:00, quiet days included, to ask what you did, and it lists what waits for it.');
  });

  it('one that would reach the owner only in the app says so: what waits for it would still ask', () => {
    expect(aiAutomationDayMessageBringsWords('close_the_day', close({ reaches: false }))).toBe('Turning on Close the day sends '
      + 'it every day at 21:00, quiet days included, to ask what you did, and it lists what waits for it. It would reach you '
      + 'only in the app, so what waits for it would still ask you until you choose where it goes on Today.');
    expect(aiAutomationDayMessageBringsWords('your_day', day({ reaches: false, brings: [] }))).toBe('Turning on Your day sends '
      + 'it at 07:30 each day it has something to list: what waits for it. It would reach you only in the app, so what waits '
      + 'for it would still ask you until you choose where it goes on Today.');
  });

  it('says first that saving timings turns on the messages they need that are off', () => {
    expect(AI_AUTOMATION_DAY_MESSAGE_WORDS.chosenOff(['your_day'])).toBe('Your day is off: saving these timings turns it on.');
    expect(AI_AUTOMATION_DAY_MESSAGE_WORDS.chosenOff(['your_day', 'close_the_day']))
      .toBe('Your day and Close the day are off: saving these timings turns them on.');
  });

  it('names the controls, and where its message is set', () => {
    expect(AI_AUTOMATION_DAY_MESSAGE_WORDS.turnOn('your_day')).toBe('Turn on Your day');
    expect(AI_AUTOMATION_DAY_MESSAGE_WORDS.turnOn('close_the_day')).toBe('Turn on Close the day');
    expect(AI_AUTOMATION_DAY_MESSAGE_WORDS.failed('close_the_day')).toBe('Could not turn on Close the day');
    expect(AI_AUTOMATION_DAY_MESSAGE_WORDS.keep).toBe('Turn it on');
    expect(AI_AUTOMATION_DAY_MESSAGE_WORDS.keepAndSave(1)).toBe('Turn it on and save');
    expect(AI_AUTOMATION_DAY_MESSAGE_WORDS.keepAndSave(2)).toBe('Turn both on and save');
    expect(AI_AUTOMATION_DAY_MESSAGE_WORDS.where).toBe('Choose where it goes on Today');
    expect(AI_AUTOMATION_DAY_MESSAGE_WORDS.whereHref).toBe('#today/stream');
  });
});
