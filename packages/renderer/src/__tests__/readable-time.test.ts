/** A date and time in a program's form, as the app writes it for a person. The zones matter: the reader's clock, midnight UTC
 *  that some services mean as a day, and a time that names no zone. */
import { afterEach, describe, expect, it } from 'vitest';

import { formatValue, readableTime } from '../index.js';

const zone = process.env.TZ;
const on = (name: string): void => { process.env.TZ = name; };
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

/** Node puts a narrow space before AM and PM. */
const read = (text: string): string => readableTime(text).replace(/\s/gu, ' ');

describe('readableTime', () => {
  it.each([
    ['Europe/Madrid', 'Jan 1, 2027, 10:30 AM'],
    ['America/Los_Angeles', 'Jan 1, 2027, 01:30 AM'],
    ['Asia/Tokyo', 'Jan 1, 2027, 06:30 PM'],
    ['UTC', 'Jan 1, 2027, 09:30 AM'],
  ])('writes a moment on the clock of a reader in %s', (name, words) => {
    on(name);
    for (const text of ['2027-01-01T09:30:00.000Z', '2027-01-01T09:30Z', '2027-01-01t09:30:00z', '2027-01-01T10:30:00+01:00', '2027-01-01T01:30:00-0800', '2027-01-01T15:00:00.1234567+05:30', '2027-01-01T10:30:00+01', ' 2027-01-01T09:30:00Z ']) {
      expect(read(text), text).toBe(words);
    }
  });

  it.each(['America/Los_Angeles', 'Asia/Tokyo'])('⛔ writes midnight UTC as midnight UTC in %s: it may be a day, or 4 pm in Los Angeles', (name) => {
    on(name);
    for (const text of ['2027-01-05T00:00:00.000Z', '2027-01-05T00:00Z', '2027-01-04T16:00:00-08:00']) {
      expect(read(text), text).toBe('Jan 5, 2027, 12:00 AM UTC');
    }
    expect(read('2027-01-05T00:00:00.250Z')).not.toContain('UTC');
  });

  it.each(['America/Los_Angeles', 'Asia/Tokyo'])('writes a time without a zone as it stands, and its midnight as a day, in %s', (name) => {
    on(name);
    expect(read('2024-01-31T10:05:00')).toBe('Jan 31, 2024, 10:05 AM');
    expect(read('2026-08-25T04:00:00.0000000')).toBe('Aug 25, 2026, 04:00 AM');
    expect(read('2020-02-03T00:00:00')).toBe('Feb 3, 2020');
    expect(read('2020-02-03T00:00:00.0000000')).toBe('Feb 3, 2020');
  });

  it("reads Xero's form, a day as that day", () => {
    on('America/Los_Angeles');
    expect(read('/Date(1552521600000+0000)/')).toBe('Mar 14, 2019');
    expect(read('/Date(1550793549320+0000)/')).toBe('Feb 21, 2019, 03:59 PM');
  });

  it.each([
    '', '—', '1798795800000', '1503435956.000247', '2027-01-01', '2027-01', '09:30', 'Fri, 21 Oct 2011 11:02:55 GMT', '2026-08-12 10:15:30',
    'Signed on 2027-01-01T09:30:00Z.', 'backup-2027-01-01T09:30:00Z.zip', '2027-01-01T09:30:00Z.zip', 'https://example.com/?since=2027-01-01T09:30:00Z',
    '2027-02-30T09:30:00Z', '2027-13-01T09:30:00Z', '2027-01-01T25:30:00Z', '2027-01-01T09:30:00 UTC', '{"at":"2027-01-01T09:30:00Z"}',
  ])('leaves %j as it is', (text) => { expect(readableTime(text)).toBe(text); });
});

describe('formatValue on a date in a form JavaScript cannot read', () => {
  it('reads it where the column says that it is a date', () => {
    on('America/Los_Angeles');
    expect(formatValue('/Date(1552521600000+0000)/', 'date')).toBe('Mar 14, 2019');
    expect(formatValue('/Date(1552521600000+0000)/', 'datetime')).toBe('Mar 14, 2019');
    expect(formatValue('1798795800000', 'date')).toBe('Jan 1, 2027');
    expect(formatValue('1503435956.000247', 'datetime').replace(/\s/gu, ' ')).toBe('Aug 22, 2017, 02:05 PM');
    expect(formatValue(String(Date.now()), 'relative')).toBe('today');
  });

  it('and leaves it where the column says nothing or something else', () => {
    for (const format of [undefined, 'number', 'relative_date']) {
      expect(formatValue('1798795800000', format)).toBe('1798795800000');
      expect(formatValue('/Date(1552521600000+0000)/', format)).toBe('/Date(1552521600000+0000)/');
    }
  });
});
