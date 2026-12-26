/** Two forms of a date that JavaScript cannot read. Until 2026-12-25 a column that asks for a date printed them raw:
 *  `1798795800000` for a ClickUp task's due date, `/Date(1552521600000+0000)/` for an invoice's in Xero. */
import { describe, expect, it } from 'vitest';

import { dotNetDateText, formatHint, serviceDateText } from '../index.js';

describe('a date in a form JavaScript cannot read', () => {
  it.each([
    ['milliseconds, from ClickUp and Gmail', '1798795800000', '2027-01-01T09:30:00.000Z'],
    ['seconds', '1798795800', '2027-01-01T09:30:00.000Z'],
    ['seconds with a fraction, from Slack', '1503435956.000247', '2017-08-22T21:05:56.000Z'],
    ['a day from Xero, which is midnight UTC', '/Date(1552521600000+0000)/', '2019-03-14'],
    ['a day before 1970, a date of birth', '/Date(-321580800000+0000)/', '1959-10-24'],
    ['a moment from Xero', '/Date(1550793549320+0000)/', '2019-02-21T23:59:09.320Z'],
    ['the same without an offset', '/Date(1550793549320)/', '2019-02-21T23:59:09.320Z'],
  ])('%s', (_what, text, read) => {
    expect(serviceDateText(text)).toBe(read);
  });

  it.each(['', '12', '20260812', '555123456789', '99999999999999', '4100000000', 'Friday', '2027-01-01', '2027-01-01T09:30:00Z', '/Date()/', '/Date(99999999999999999)/', 'see /Date(1552521600000+0000)/'])(
    'leaves %j to the caller', (text) => { expect(serviceDateText(text)).toBeNull(); },
  );

  it('⛔ takes digits only where the value is said to be a date: alone, they may be an id', () => {
    expect(dotNetDateText('1798795800000')).toBeNull();
    expect(dotNetDateText('/Date(1552521600000+0000)/')).toBe('2019-03-14');
  });

  it('is what {{…:date}} and {{…:relative}} read, on the owner\'s clock', () => {
    expect(formatHint('1798795800000', 'date', 'Europe/Madrid')).toBe(formatHint(1798795800000, 'date', 'Europe/Madrid'));
    expect(formatHint('/Date(1552521600000+0000)/', 'date', 'America/Los_Angeles')).toBe(formatHint('2019-03-14', 'date'));
    expect(formatHint(String(Date.now()), 'relative')).toBe('today');
  });
});
