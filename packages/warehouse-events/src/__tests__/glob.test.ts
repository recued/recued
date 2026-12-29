import { describe, expect, it } from 'vitest';

import { eventPath, matchesPattern, patternsMeet } from '../glob.js';

describe('eventPath', () => {
  it('composes the canonical dotted path', () => {
    expect(eventPath('mail', 'work', 'message', 'created')).toBe(
      'data.mail.work.message.created',
    );
  });
});

// D-432 — two rules that one event can start.
describe('patternsMeet', () => {
  it.each([
    ['data.mail.**.created', 'data.mail.work.message.created', true],
    ['data.mail.**.created', 'data.mail.*.message.created', true],
    ['data.mail.**.created', 'data.mail.**.updated', false],
    ['data.mail.work.**', 'data.mail.*.message.created', true],
    ['data.mail.work.**', 'data.mail.home.**', false],
    ['data.mail.**', 'data.**.created', true],
    ['data.mail.**', 'data.mail', true],
    ['data.mail.*', 'data.mail', false],
    ['data.mail.*.message.created', 'data.mail.*.created', false],
    ['data.**', 'run.**', false],
    ['**', 'data.file.x.item.deleted', true],
  ])('%s and %s: %s', (a, b, met) => {
    expect(patternsMeet(a, b)).toBe(met);
    expect(patternsMeet(b, a)).toBe(met);
  });
});

describe('matchesPattern', () => {
  it('matches a literal path', () => {
    expect(matchesPattern('data.mail.work.message.created', 'data.mail.work.message.created')).toBe(true);
  });

  it('* matches a single segment', () => {
    expect(matchesPattern('data.mail.*.message.created', 'data.mail.work.message.created')).toBe(true);
    expect(matchesPattern('data.mail.*.message.created', 'data.mail.work.extra.message.created')).toBe(false);
  });

  it('** matches zero or more trailing segments', () => {
    expect(matchesPattern('data.mail.**', 'data.mail.work.message.created')).toBe(true);
    expect(matchesPattern('data.mail.**', 'data.mail')).toBe(true);
    expect(matchesPattern('data.mail.**', 'data.file.work.message.created')).toBe(false);
  });

  it('** in the middle matches the suffix', () => {
    expect(matchesPattern('data.**.created', 'data.mail.work.message.created')).toBe(true);
    expect(matchesPattern('data.**.created', 'data.mail.work.message.updated')).toBe(false);
  });

  it('differs on segment boundaries', () => {
    expect(matchesPattern('a.b', 'a.b.c')).toBe(false);
    expect(matchesPattern('a.b.c', 'a.b')).toBe(false);
  });
});
