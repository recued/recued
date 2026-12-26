/** 2026-12-23 — when a schedule runs, as its approval says it (`scheduleRunsWords`). It said "Cron expression: 0 8 * * 1", and
 *  not on whose clock. Read against the real scheduler: what the words say is what it does. */
import { nextScheduleMatch } from '@recued/scheduler';
import { describe, expect, it } from 'vitest';

import { scheduleRunsWords } from '../schedule-ask-labels.js';

const NOW = Date.parse('2026-12-23T12:00:00Z');
const MADRID = 'Europe/Madrid';
const repeat = (cron: string, zone = MADRID, reader: string | undefined = MADRID) => scheduleRunsWords({ cron, zone }, reader, NOW);

describe('when a schedule runs, as its approval says it', () => {
  it.each([
    ['0 8 * * 1', 'every Monday at 08:00'], ['30 7 * * 1-5', 'every weekday at 07:30'], ['0 10 * * 0,6', 'every Saturday and Sunday at 10:00'],
    ['0 0 * * *', 'every day at 00:00'], ['0 9,17 * * 1,3', 'every Monday and Wednesday at 09:00 and 17:00'], ['0 9 1,15 * *', 'on the 1st and 15th of each month at 09:00'],
    ['0 18 LW * *', 'on the last working day of each month at 18:00'], ['*/15 * * * *', 'every 15 minutes'], ['0 9-17 * * 1-5', 'every hour from 09:00 to 17:00 on weekdays'],
    ['0  8  * * 1', 'every Monday at 08:00'],
  ])('%s: %s', (cron, words) => { expect(repeat(cron)).toBe(words); });

  it('names the clock it runs on where that is not the reader\'s, or theirs is not known', () => {
    expect(repeat('0 8 * * 1', MADRID, 'America/New_York')).toBe('every Monday at 08:00 (Europe/Madrid)');
    expect(scheduleRunsWords({ cron: '0 8 * * 1', zone: MADRID }, undefined, NOW)).toBe('every Monday at 08:00 (Europe/Madrid)');
    expect(repeat('0 9 1 1 *', MADRID, 'America/New_York')).toMatch(/, and so on \(Europe\/Madrid\)$/u);
  });

  it('says a one-off by its date on the reader\'s clock, and on the server\'s, by name, where theirs is not known', () => {
    const at = Date.parse('2027-01-15T07:00:00Z');
    expect(scheduleRunsWords({ at }, MADRID, NOW)).toBe('Fri 15 Jan 2027, 08:00, once');
    expect(scheduleRunsWords({ at }, 'America/New_York', NOW)).toBe('Fri 15 Jan 2027, 02:00, once');
    const server = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(scheduleRunsWords({ at }, undefined, NOW)).toBe(`${scheduleRunsWords({ at }, server, NOW)!.replace(/, once$/u, '')} (${server}), once`);
  });

  it('tells times no words say exactly by the next three, as the scheduler runs them', () => {
    expect(repeat('0 9 1 1,4,7,10 *')).toBe('Fri 1 Jan 2027, 09:00, then Thu 1 Apr 2027, 09:00, then Thu 1 Jul 2027, 09:00, and so on');
    // The first Monday of each month: the scheduler needs both days to match, where cron takes either.
    expect(repeat('0 9 1-7 * 1')).toBe('Mon 4 Jan 2027, 09:00, then Mon 1 Feb 2027, 09:00, then Mon 1 Mar 2027, 09:00, and so on');
    expect(repeat('0 9 32 * *')).toBeUndefined();
    expect(repeat('every Monday')).toBeUndefined();
  });

  // Sunday is 0 or 7, for the scheduler as in the words.
  it('names only the days the scheduler runs on', () => {
    const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    for (const days of ['0', '6', '0,6', '6,0', '1-5', '1,3,5', '2-4', '0-6', '6,7', '5-7', '1-7', '0,7', '7']) {
      const runs = new Set<string>();
      for (let at = nextScheduleMatch({ cron_expression: `0 8 * * ${days}` }, NOW, 'UTC'); at !== null && at < NOW + 14 * 86_400_000;
        at = nextScheduleMatch({ cron_expression: `0 8 * * ${days}` }, at + 60_000, 'UTC')) runs.add(DAYS[new Date(at).getUTCDay()]!);
      const said = repeat(`0 8 * * ${days}`, 'UTC', 'UTC')!;
      const named = said.startsWith('every day') ? DAYS : said.startsWith('every weekday') ? DAYS.slice(1, 6) : DAYS.filter((day) => said.includes(day));
      expect([days, [...runs].sort()]).toEqual([days, [...named].sort()]);
    }
    expect(repeat('0 10 * * 6,7')).toBe('every Saturday and Sunday at 10:00');
  });
});
