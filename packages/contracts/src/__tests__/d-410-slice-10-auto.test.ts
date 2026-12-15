/** D-410 slice 10, part 4 — Auto switched on (§1.1, §4; the owner, 2026-12-11: "Yes, your call"). The setting only its
 *  switch sets, a save that keeps it, the case's turn that carries it, and the review's pieces in the owner's words:
 *  the columns where Auto lets the grid act, what its grid would have done in rehearsal, and its limits. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_AUTO_NOTHING_MORE,
  AI_AUTOMATION_START_LIMITS,
  GRID_PRESETS,
  aiAutomationAutoColumnWords,
  aiAutomationAutoColumns,
  aiAutomationAutoLimitsWords,
  aiAutomationAutoOn,
  aiAutomationAutoRehearsalWords,
  aiAutomationKeepingAuto,
  aiAutomationTurnSource,
  isAiAutomationAuto,
  parseDishAiAutomation,
  type AiAutomationGrid,
  type DishAiAutomation,
  type GridCell,
  type GridRow,
} from '../index.js';

const BALANCED: DishAiAutomation = { switched_over: true, grid: { preset: 'balanced' } };
const ON = { on_at: 1_765_400_000_000 };

describe('D-410 slice 10, part 4 — Auto on a dish\'s AI automation (§1.1)', () => {
  it('is kept as when it was switched on, and as nothing else', () => {
    expect(parseDishAiAutomation({ ...BALANCED, auto: ON })).toEqual({ ok: true, value: { ...BALANCED, auto: ON } });
    for (const auto of [{}, { on_at: 0 }, { on_at: -5 }, { on_at: 1.5 }, { on_at: '5' }, { on_at: 5, by: 'owner' }, true, null, 5, [5]]) {
      expect(parseDishAiAutomation({ ...BALANCED, auto }), JSON.stringify(auto))
        .toEqual({ ok: false, reason: 'ai_automation.auto must say when it was switched on (on_at)' });
    }
    expect(isAiAutomationAuto({ on_at: Number.MAX_SAFE_INTEGER + 2 })).toBe(false);
    expect(isAiAutomationAuto(ON)).toBe(true);
  });

  it('is on only while it is switched over: kept on a dish that keeps today\'s rules, it is not', () => {
    expect(aiAutomationAutoOn({ switched_over: true, auto: ON })).toBe(true);
    expect(aiAutomationAutoOn({ switched_over: true })).toBe(false);
    expect(aiAutomationAutoOn({ switched_over: false, auto: ON })).toBe(false);
    expect(aiAutomationAutoOn(undefined)).toBe(false);
  });

  it('a save keeps it as the dish holds it: left out or named as kept, kept; named otherwise, refused; switched back, gone', () => {
    // Left out, as a page read before the switch saves it: the dish's own.
    expect(aiAutomationKeepingAuto(BALANCED, { auto: ON })).toEqual({ ...BALANCED, auto: ON });
    // Named as kept: kept.
    expect(aiAutomationKeepingAuto({ ...BALANCED, auto: { on_at: ON.on_at } }, { auto: ON })).toEqual({ ...BALANCED, auto: ON });
    // Another, or one where none is kept (a new dish's among them): refused.
    expect(aiAutomationKeepingAuto({ ...BALANCED, auto: { on_at: ON.on_at + 1 } }, { auto: ON })).toBeNull();
    expect(aiAutomationKeepingAuto({ ...BALANCED, auto: ON }, {})).toBeNull();
    expect(aiAutomationKeepingAuto({ ...BALANCED, auto: ON }, undefined)).toBeNull();
    // None kept and none named: none.
    expect(aiAutomationKeepingAuto(BALANCED, undefined)).toEqual(BALANCED);
    expect(aiAutomationKeepingAuto(BALANCED, undefined)).not.toHaveProperty('auto');
    // Switched back to today's rules: it goes, named or not.
    const back: DishAiAutomation = { ...BALANCED, switched_over: false };
    expect(aiAutomationKeepingAuto(back, { auto: ON })).toEqual(back);
    expect(aiAutomationKeepingAuto({ ...back, auto: ON }, { auto: ON })).toEqual(back);
  });

  it('a case\'s turn carries it from its settings, only while it is on', () => {
    const turn = (settings: DishAiAutomation) => aiAutomationTurnSource({
      dish_id: 'dsh_desk', recipe_id: 'front-desk', settings, case_id: 'case_1', incident_rank: 'routine',
    }).ai_automation;
    expect(turn({ ...BALANCED, auto: ON })).toMatchObject({ auto_on: true });
    expect(turn({ ...BALANCED, auto: ON })).not.toHaveProperty('auto');
    expect(turn(BALANCED)).not.toHaveProperty('auto_on');
    expect(turn({ ...BALANCED, switched_over: false, auto: ON })).not.toHaveProperty('auto_on');
  });
});

describe('D-410 slice 10, part 4 — Auto\'s review: where its grid acts, in the owner\'s words (§4)', () => {
  const row = (cell: GridCell): GridRow => [cell, cell, cell, cell, cell];
  const ALL = (cell: GridCell): AiAutomationGrid =>
    ({ preset: 'custom', cells: { routine: row(cell), normal: row(cell), important: row(cell), critical: row(cell) } });

  it('each column from the second on with a cell that acts on its own, tells first or learns, by rank', () => {
    expect(aiAutomationAutoColumns({ preset: 'hands_off' })).toEqual([
      { action: 2, auto: ['routine', 'normal', 'important'], notify_first: [], learns: [] },
      { action: 3, auto: ['routine', 'normal'], notify_first: [], learns: ['important'] },
      { action: 4, auto: ['routine'], notify_first: ['normal'], learns: [] },
      { action: 5, auto: [], notify_first: [], learns: ['routine'] },
    ]);
    expect(aiAutomationAutoColumns({ preset: 'cautious' })).toEqual([
      { action: 2, auto: ['routine'], notify_first: [], learns: ['normal'] },
      { action: 3, auto: [], notify_first: [], learns: ['routine'] },
      { action: 4, auto: [], notify_first: [], learns: ['routine'] },
    ]);
    // A grid of the owner's own, read by its own cells.
    expect(aiAutomationAutoColumns({ preset: 'custom', cells: GRID_PRESETS.balanced }))
      .toEqual(aiAutomationAutoColumns({ preset: 'balanced' }));
  });

  it('the first column never: a look or a draft goes on its own in rehearsal too; a grid where every other cell asks, none', () => {
    expect(aiAutomationAutoColumns(ALL('auto')).map((column) => column.action)).toEqual([2, 3, 4, 5]);
    expect(aiAutomationAutoColumns(ALL('ask_every_time'))).toEqual([]);
    expect(aiAutomationAutoColumns(ALL('not_allowed'))).toEqual([]);
    expect(AI_AUTOMATION_AUTO_NOTHING_MORE).toBe('Every cell of its grid asks you, so switching Auto on lets it do nothing more on its own.');
  });

  it('says each column as the grid\'s own warnings do, with what still holds in it said once, after its last line', () => {
    const [create, change, send, pay] = aiAutomationAutoColumns({ preset: 'hands_off' });
    expect(aiAutomationAutoColumnWords(create!)).toEqual(['It creates inside Recued on its own in Routine, Normal and Important cases.']);
    expect(aiAutomationAutoColumnWords(change!)).toEqual([
      'It changes records on its own in Routine and Normal cases.',
      'It learns changing records in Important cases: once you approve the same kind of action 3 times, the next goes on its own for 30 days.',
    ]);
    expect(aiAutomationAutoColumnWords(send!)).toEqual([
      'It sends outside on its own in Routine cases.',
      'It sends outside in Normal cases after telling you first, unless you stop it. Only a reply in the case goes, and only while its reach is limited.',
    ]);
    expect(aiAutomationAutoColumnWords(pay!)).toEqual([
      'It learns paying and deleting in Routine cases: once you approve the same kind of action 3 times, the next goes on its own for 30 days.'
        + ' Only an op whose terms are complete and in pattern goes, and Pay out, Buy and Refund only once you lift them.',
    ]);
    // Every rank: said so.
    expect(aiAutomationAutoColumnWords({ action: 2, auto: ['routine', 'normal', 'important', 'critical'], notify_first: [], learns: [] }))
      .toEqual(['It creates inside Recued on its own in every case.']);
  });

  it('what its grid would have done in rehearsal, with the calls it asked about; said plainly when there are none', () => {
    expect(aiAutomationAutoRehearsalWords({ read: 0, total: 0, more: false, on_its_own: 0 }))
      .toBe('It has made no call in rehearsal yet, so there is nothing to compare.');
    // Calls, none of which asked: a look, a draft, a refusal.
    expect(aiAutomationAutoRehearsalWords({ read: 4, total: 0, more: false, on_its_own: 0 }))
      .toBe('None of its calls in rehearsal asked you, so there is nothing to compare.');
    expect(aiAutomationAutoRehearsalWords({ read: 2, total: 1, more: false, on_its_own: 1 }))
      .toBe('It asked you about one call in rehearsal, which its grid would have made without asking.');
    expect(aiAutomationAutoRehearsalWords({ read: 2, total: 1, more: false, on_its_own: 0 }))
      .toBe('It asked you about one call in rehearsal, which its grid would have asked you about too.');
    expect(aiAutomationAutoRehearsalWords({ read: 12, total: 9, more: false, on_its_own: 4 }))
      .toBe('Of the 9 calls it asked you about in rehearsal, its grid would have made 4 without asking.');
    expect(aiAutomationAutoRehearsalWords({ read: 40, total: 31, more: true, on_its_own: 0 }))
      .toBe('Of the last 31 calls it asked you about in rehearsal, its grid would have made 0 without asking.');
  });

  it('its limits, and what waits past them', () => {
    expect(aiAutomationAutoLimitsWords(AI_AUTOMATION_START_LIMITS))
      .toBe('It acts on its own at most 10 times an hour and 50 times a day; past that, what would go waits for you.');
    expect(aiAutomationAutoLimitsWords({ per_hour: 1, per_day: 1 }))
      .toBe('It acts on its own at most once an hour and once a day; past that, what would go waits for you.');
  });
});
