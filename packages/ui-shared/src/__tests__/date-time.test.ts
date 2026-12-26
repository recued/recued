import { describe, expect, it } from 'vitest';

import { clientTimeHtml, formatClientDateTime, formatClientDateTimes, formatClientTime, formatExactDateTime } from '../date-time.js';

describe('formatClientDateTime', () => {
  const instant = '2026-07-18T16:00:46.800Z';
  const options = {
    locale: 'en-US',
    timeZone: 'America/Los_Angeles',
  } as const;

  it('renders a friendly instant in the requested client time zone', () => {
    const expected = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
      timeZone: 'America/Los_Angeles',
    }).format(new Date(instant));

    expect(formatClientDateTime(instant, options)).toBe(expected);
    expect(formatClientDateTime(instant, options)).not.toContain('T16:00:46.800Z');
  });

  it('writes hours and minutes unless the second is asked for', () => {
    expect(formatClientDateTime(instant, options)).toMatch(/9:00\sAM PDT$/u);
    expect(formatExactDateTime(instant, options)).toMatch(/9:00:46\sAM PDT$/u);
    expect(formatExactDateTime(instant, { ...options, includeSeconds: false })).toBe(formatExactDateTime(instant, options));
    expect(formatClientTime(instant, options)).toMatch(/^9:00\sAM$/u);
    expect(formatClientTime('not-a-date')).toBe('Unknown time');
  });

  it('keeps the second in the title of a time on a page', () => {
    const html = clientTimeHtml(instant, options);
    expect(html).toBe(`<time datetime="${instant}" title="${formatExactDateTime(instant, options)}">${formatClientDateTime(instant, options)}</time>`);
    expect(clientTimeHtml('not-a-date', { invalidText: '<unknown>' })).toBe('&lt;unknown&gt;');
  });

  it('adds the second only to times of a list that would read the same', () => {
    const at = Date.parse(instant);
    const [first, second, third] = formatClientDateTimes([at, at + 5_000, at + 120_000], options);
    expect([first, second]).toEqual([formatExactDateTime(at, options), formatExactDateTime(at + 5_000, options)]);
    expect(first).not.toBe(second);
    expect(third).toBe(formatClientDateTime(at + 120_000, options));
  });

  it('supports quieter displays and explicit empty/invalid copy', () => {
    const quietExpected = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'America/Los_Angeles',
    }).format(new Date(instant));

    expect(formatClientDateTime(new Date(instant), {
      ...options,
      includeSeconds: false,
      includeTimeZone: false,
    })).toBe(quietExpected);
    expect(formatClientDateTime(null, { emptyText: 'Never' })).toBe('Never');
    // D-410 part 5c, step 4c — a booking's time names its weekday; nothing else does unless it asks.
    const withWeekday = formatClientDateTime(instant, { ...options, includeSeconds: false, includeTimeZone: false, includeWeekday: true });
    expect(withWeekday).toBe(new Intl.DateTimeFormat('en-US', {
      year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', weekday: 'short',
      timeZone: 'America/Los_Angeles',
    }).format(new Date(instant)));
    expect(withWeekday).toContain('Sat');
    expect(formatClientDateTime(instant, { ...options, includeSeconds: false, includeTimeZone: false })).not.toContain('Sat');
    expect(formatClientDateTime('not-a-date', { invalidText: 'Unknown' })).toBe('Unknown');
  });
});
