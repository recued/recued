/** D-342 §43 (2026-12-07; the owner, of a summary on each pursuit: "I do have concerns that it will backfire and steer model in
 *  unexpected way", then "go") — how a pursuit has gone, as its page counts it. The pure count; the page that carries it,
 *  and the read that does not, are `d-342-pursuit-suggestions.test.ts`. */
import { describe, expect, it } from 'vitest';
import { YOURS_PURSUIT_OUTLINE_RECENT_DAYS, type Episode, type Task } from '@recued/contracts';
import { pursuitOutline } from '../situations/pursuit-outline.js';

// Tuesday 15 December 2026, 07:30 UTC.
const NOW = Date.parse('2026-12-15T07:30:00Z');
let made = 0;
const record = (iso: string, extra: Record<string, unknown> = {}): Episode => ({ id: `e${String(++made)}`, title: 'Practised',
  when: { from: Date.parse(iso), to: Date.parse(iso) + 3_600_000 }, ...extra } as unknown as Episode);
const task = (iso?: string): Task => ({ id: `t${String(++made)}`, title: 'A task', done: iso !== undefined,
  ...(iso !== undefined ? { completed_at: Date.parse(iso) } : {}) } as unknown as Task);
const outline = (episodes: Episode[], tasks: Task[] = [], timeZone = 'UTC') => pursuitOutline({ pursuit_id: 'piano', episodes, tasks, now: NOW, timeZone });

describe('2026-12-07 — how a pursuit has gone, as its page counts it (D-342 §43)', () => {
  it('counts the days it was done since the first, those in the last two weeks, each no, and the days skipped', () => {
    expect(outline([
      // Done, then skipped, on one day with no task: still a day done.
      record('2026-09-01T18:00:00Z'), record('2026-09-01T23:00:00Z', { outcome: 'skipped' }),
      // Two records on one day: one session.
      record('2026-12-14T18:00:00Z'), record('2026-12-14T20:00:00Z'),
      // Skipped, then done, on one day: a day done, as the morning reads it.
      record('2026-12-10T18:00:00Z', { outcome: 'skipped' }), record('2026-12-10T21:00:00Z'),
      record('2026-12-09T18:00:00Z', { outcome: 'skipped' }),
      // Two noes: each counts, and neither is a skipped day.
      record('2026-12-08T18:00:00Z', { outcome: 'skipped', declined: true }), record('2026-12-08T19:00:00Z', { outcome: 'skipped', declined: true }),
    // A task finished is a day done, even beside a record that day; one not finished is nothing.
    ], [task('2026-11-30T12:00:00Z'), task('2026-12-14T09:00:00Z'), task()])).toEqual({
      pursuit_id: 'piano', sessions: 4, since: '2026-09-01', recent: 2, declined: 2, skipped: 1 });
  });

  it('counts the last two weeks on the owner\'s clock: today and the thirteen days before it', () => {
    expect(YOURS_PURSUIT_OUTLINE_RECENT_DAYS).toBe(14);
    expect(outline([record('2026-12-02T12:00:00Z'), record('2026-12-01T12:00:00Z')])).toMatchObject({ sessions: 2, recent: 1 });
    // 23:00 UTC on the 1st is the 2nd in Tokyo.
    expect(outline([record('2026-12-01T23:00:00Z')], [], 'Asia/Tokyo')).toMatchObject({ since: '2026-12-02', recent: 1 });
    expect(outline([record('2026-12-01T23:00:00Z')])).toMatchObject({ since: '2026-12-01', recent: 0 });
  });

  it('with only noes or skips has no sessions and no first day, and with nothing recorded gives nothing', () => {
    expect(outline([record('2026-12-10T18:00:00Z', { outcome: 'skipped', declined: true }), record('2026-12-11T18:00:00Z', { outcome: 'skipped' })]))
      .toEqual({ pursuit_id: 'piano', sessions: 0, recent: 0, declined: 1, skipped: 1 });
    expect(outline([], [task()])).toBeUndefined();
  });
});
