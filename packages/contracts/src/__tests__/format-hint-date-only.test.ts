/** A date with no time is the day it names, in both formatters.
 *
 *  `new Date('2026-08-01')` is midnight UTC, so a `:date` hint on it showed
 *  Jul 31 to anyone west of UTC (the month-end drive, 2026-09-24). The same
 *  vocabulary is read by two formatters (see `format-hint-epoch-number.test.ts`):
 *  the renderer's `formatValue` for a render section, and `formatHint` here for
 *  a hint inside a transform param, which runs in the SERVER's zone. Both are
 *  fixed; this pins the second. */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { formatHint, ownerTimeZoneIn, resolveValue, type NamespaceStores } from '../resolve.js';

describe('formatHint — a date with no time, west of UTC', () => {
  const zone = process.env.TZ;
  beforeAll(() => { process.env.TZ = 'America/Los_Angeles'; });
  afterAll(() => {
    vi.useRealTimers();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it('the zone is west of UTC here, so the old reading was a day early', () => {
    expect(new Date('2026-08-01').getDate()).toBe(31);
  });

  it('⛔ :date shows 2026-08-01 as Aug 1', () => {
    expect(formatHint('2026-08-01', 'date')).toMatch(/Aug 1, 2026/);
  });

  it('⛔ :relative counts it from today\'s calendar day', () => {
    vi.useFakeTimers();
    // 20:00 on Sep 25 in California is 03:00 on Sep 26 in UTC.
    vi.setSystemTime(new Date('2026-09-26T03:00:00Z'));
    expect(formatHint('2026-09-25', 'relative')).toBe('today');
    expect(formatHint('2026-09-24', 'relative')).toBe('yesterday');
    expect(formatHint('2026-09-27', 'relative')).toBe('in 2 days');
    vi.useRealTimers();
  });

  it('an instant keeps its zone', () => {
    expect(formatHint('2026-08-01T00:00:00Z', 'date')).toMatch(/Jul 31, 2026/);
  });
});

/** A server is rarely on its owner's clock: a rented one runs in UTC. A hint in a recipe's text used the server's, so an
 *  evening's email was dated tomorrow in American time (2026-12-22). */
describe('a date hint in a recipe\'s text, on a server in UTC', () => {
  const zone = process.env.TZ;
  beforeAll(() => { process.env.TZ = 'UTC'; vi.useFakeTimers(); });
  afterAll(() => {
    vi.useRealTimers();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  const stores = (time_zone: unknown, sent: unknown): NamespaceStores => ({
    config: {}, meta: {}, vault: {}, context: { server: { available: true, time_zone } }, step: { mail: { sent } },
  } as unknown as NamespaceStores);
  const LA = 'America/Los_Angeles';
  // 20:00 on Sep 25 in California.
  const EVENING = '2026-09-26T03:00:00Z';

  it('⛔ :date is the day it was for the owner, for a moment written either way', () => {
    expect(resolveValue('Sent {{step.mail.sent:date}}.', stores(LA, EVENING))).toBe('Sent Sep 25, 2026.');
    expect(resolveValue('Sent {{step.mail.sent:date}}.', stores(LA, Date.parse(EVENING)))).toBe('Sent Sep 25, 2026.');
    expect(resolveValue('Sent {{step.mail.sent:date}}.', stores('UTC', EVENING))).toBe('Sent Sep 26, 2026.');
  });

  it('a time the owner typed stays the time they typed, and a plain date its day', () => {
    expect(resolveValue('On {{step.mail.sent:date}}.', stores(LA, '2026-09-25 22:00'))).toBe('On Sep 25, 2026.');
    for (const owner of [LA, 'Asia/Tokyo', 'UTC']) {
      expect(resolveValue('Due {{step.mail.sent:date}}.', stores(owner, '2026-08-01'))).toBe('Due Aug 1, 2026.');
      expect(resolveValue('Due {{step.mail.sent:date}}.', stores(owner, ' 2026-08-01 '))).toBe('Due Aug 1, 2026.');
    }
  });

  it('⛔ :relative counts a plain date from the owner\'s today', () => {
    vi.setSystemTime(new Date(EVENING));
    expect(resolveValue('{{step.mail.sent:relative}}.', stores(LA, '2026-09-25'))).toBe('today.');
    expect(resolveValue('{{step.mail.sent:relative}}.', stores(LA, '2026-09-27'))).toBe('in 2 days.');
    expect(resolveValue('{{step.mail.sent:relative}}.', stores('UTC', '2026-09-25'))).toBe('yesterday.');
  });

  it('counts dates on the owner’s clock within an hour of midnight, including seconds and milliseconds', () => {
    vi.setSystemTime(new Date('2026-12-25T08:05Z'));
    const before = '2026-12-25T07:55Z';
    for (const time of [before, Date.parse(before), Date.parse(before) / 1000]) {
      expect(resolveValue('Sent {{step.mail.sent:relative}}.', stores(LA, time))).toBe('Sent yesterday.');
      expect(resolveValue('Sent {{step.mail.sent:relative}}.', stores('UTC', time))).toBe('Sent today.');
    }
    expect(resolveValue('Due {{step.mail.sent:relative}}.', stores(LA, '2026-12-25T23:00'))).toBe('Due today.');
    expect(resolveValue('Due {{step.mail.sent:relative}}.', stores(LA, '2026-12-26T00:00'))).toBe('Due tomorrow.');
  });

  it('counts the 23-hour day once and the repeated autumn hour as part of the same day', () => {
    vi.setSystemTime(new Date('2026-03-09T07:00Z'));
    expect(formatHint('2026-03-08T08:00Z', 'relative', LA)).toBe('yesterday');
    vi.setSystemTime(new Date('2026-11-02T07:45Z'));
    expect(formatHint('2026-11-01T07:15Z', 'relative', LA)).toBe('today');
  });

  it.each([
    [364, '364 days ago', 'in 364 days'], [365, '12 months ago', 'in 12 months'], [548, '18 months ago', 'in 18 months'],
    [729, '23 months ago', 'in 23 months'], [730, '2 years ago', 'in 2 years'], [9155, '25 years ago', 'in 25 years'],
  ])('%s days away: “%s” and “%s”', (days, past, ahead) => {
    vi.setSystemTime(new Date('2026-12-25T18:00Z'));
    const at = (offset: number): string => new Date(Date.parse('2026-12-25T18:00Z') + offset * 86_400_000).toISOString();
    expect([formatHint(at(-days), 'relative', 'UTC'), formatHint(at(days), 'relative', 'UTC')]).toEqual([past, ahead]);
  });

  it('a hint inside another reference reads the same clock', () => {
    const nested = { ...stores(LA, EVENING), data: { 'Sep 25, 2026': 'the evening' } } as unknown as NamespaceStores;
    expect(resolveValue('{{data.{{step.mail.sent:date}}}}', nested)).toBe('the evening');
  });

  it('without the owner\'s zone, or with no such zone, it is the server\'s day, as before', () => {
    for (const unset of [undefined, '', 'Nowhere/City', 7]) {
      expect(ownerTimeZoneIn(stores(unset, EVENING))).toBeUndefined();
      expect(resolveValue('Sent {{step.mail.sent:date}}.', stores(unset, EVENING))).toBe('Sent Sep 26, 2026.');
    }
  });
});
