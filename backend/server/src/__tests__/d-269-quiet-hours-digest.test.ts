/** D-269 step 4 — the card at the end of quiet hours: what it names, what it counts, and the clock it says its times on.
 *
 *  ⛔⛔ NOTHING IS HELD DURING THE WINDOW, AND THAT IS THE DESIGN RATHER THAN AN OPTIMISATION. A reminder is worked out again from
 *  its row's date, so the rows are the queue, and one cancelled at 03:00 is not in the card. The only thing stored is since when
 *  the window is on. Driven, with the reminders, in `d-269-work-reminders.test.ts`. */

import { describe, expect, it } from 'vitest';
import {
  buildQuietHoursDigest,
  isQuietHoursDigestEmpty,
  renderQuietHoursDigest,
  type QuietHoursDigest,
} from '@recued/contracts';

const NIGHT = Date.parse('2026-06-15T18:00:00Z');
const MORNING = Date.parse('2026-06-16T02:00:00Z');
const HOUR = 60 * 60 * 1000;

describe('D-269 step 4 — the split is the message', () => {
  const item = (id: string, anchor_at: number) =>
    ({ kind: 'task', id, title: id, anchor_at });

  it('⛔ still-ahead is LISTED, already-passed is COUNTED', () => {
    // "Catch up" for a reminder is NOT "fire it now". Replaying a 07:00
    // reminder for an 08:00 meeting is useful; replaying one for a meeting at
    // 23:00 last night is noise pretending to be diligence.
    const d = buildQuietHoursDigest(
      [item('gone', MORNING - HOUR), item('soon', MORNING + HOUR), item('later', MORNING + 5 * HOUR)],
      { from: NIGHT, to: MORNING }, MORNING,
    );
    expect(d.still_ahead.map((i) => i.id)).toEqual(['soon', 'later']);
    expect(d.already_passed).toBe(1);
  });

  it('⚠ and the COUNT is kept — it is the record of what the window cost', () => {
    // The same role the miss count plays in D-266, and the only way an owner
    // learns the window took something from them.
    const d = buildQuietHoursDigest(
      [item('a', MORNING - 1), item('b', MORNING - 2)], { from: NIGHT, to: MORNING }, MORNING,
    );
    expect(d.still_ahead).toEqual([]);
    expect(d.already_passed).toBe(2);
    expect(isQuietHoursDigestEmpty(d)).toBe(false);
  });

  it('soonest first — the owner reads the top of a card', () => {
    const d = buildQuietHoursDigest(
      [item('late', MORNING + 9 * HOUR), item('next', MORNING + HOUR)],
      { from: NIGHT, to: MORNING }, MORNING,
    );
    expect(d.still_ahead.map((i) => i.id)).toEqual(['next', 'late']);
  });

  it('⛔ an EMPTY digest is empty — a nightly "nothing happened" is the card people switch off', () => {
    expect(isQuietHoursDigestEmpty(
      buildQuietHoursDigest([], { from: NIGHT, to: MORNING }, MORNING),
    )).toBe(true);
  });

  it('renders the split, naming the passed ones rather than listing them', () => {
    const d: QuietHoursDigest = {
      from: NIGHT, to: MORNING,
      still_ahead: [item('Dentist', MORNING + HOUR)],
      already_passed: 2,
    };
    const text = renderQuietHoursDigest(d, 'UTC');
    expect(text).toContain('Still ahead:');
    expect(text).toContain('Dentist');
    expect(text).toContain('2 deadlines passed while you were away.');
  });
});

describe('the digest reads a deadline stored as a DAY by its day', () => {
  // A deadline at UTC midnight is due for the whole of its day in the owner's
  // zone (`due-day.ts`): at the end of a Sunday-night quiet window in Pacific
  // time, "due Monday" is still ahead — its instant has passed, its day has not.
  it('lists "due Monday" as still ahead on Monday morning, not as already gone', () => {
    const monday = Date.UTC(2026, 8, 28);
    const mondayMorning = Date.parse('2026-09-28T07:00:00-07:00');
    const items = [{ kind: 'task' as const, id: 't', title: 'File the return', anchor_at: monday }];
    const inPacific = buildQuietHoursDigest(items, { from: 0, to: mondayMorning }, mondayMorning, 'America/Los_Angeles');
    expect(inPacific.still_ahead.map((i) => i.id)).toEqual(['t']);
    expect(inPacific.already_passed).toBe(0);
    // Once Monday is over there, it has passed.
    const tuesday = Date.parse('2026-09-29T07:00:00-07:00');
    expect(buildQuietHoursDigest(items, { from: 0, to: tuesday }, tuesday, 'America/Los_Angeles').already_passed).toBe(1);
  });
});

describe('⛔ the card says its times on the clock the digest was judged in, the owner\'s (2026-10-22)', () => {
  // The server rendered it with no zone, so it read the server process's clock
  // (UTC on a VPS): "Quiet hours ran 13:00 → 23:00." for a 22:00–08:00 window in Tokyo.
  const TOKYO = 'Asia/Tokyo';
  const from = Date.parse('2026-10-22T22:00:00+09:00');
  const to = Date.parse('2026-10-23T08:00:00+09:00');
  const item = (title: string, anchor_at: number) => ({ kind: 'task', id: title, title, anchor_at });

  it('words the window, and a time later that day, on that clock', () => {
    const d = buildQuietHoursDigest([item('Dentist', Date.parse('2026-10-23T09:30:00+09:00'))], { from, to }, to, TOKYO);
    expect(d.time_zone).toBe(TOKYO);
    expect(renderQuietHoursDigest(d)).toBe('Quiet hours ran 22:00 → 08:00.\n\nStill ahead:\n· Dentist — 09:30');
  });

  it('a deadline on a day names that day, and a time tomorrow names tomorrow', () => {
    const d = buildQuietHoursDigest([
      item('File the return', Date.UTC(2026, 9, 23)), // due Friday 23 October, as a day
      item('renew the domain', Date.parse('2026-10-24T07:00:00+09:00')),
    ], { from, to }, to, TOKYO);
    expect(renderQuietHoursDigest(d).split('\n').slice(3)).toEqual([
      '· File the return — Friday 23 October',
      '· renew the domain — Saturday 24 October at 07:00',
    ]);
  });

  it('a zone given still wins', () => {
    expect(renderQuietHoursDigest(buildQuietHoursDigest([], { from, to }, to, TOKYO), 'UTC'))
      .toBe('Quiet hours ran 13:00 → 23:00.');
  });
});
