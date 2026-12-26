/** D-423 P3b — where a typed number came from, read back from a checkpoint's or an ask's stored JSON (`typed-from.ts`): only
 *  what this version can read, so a card never shows half a sentence or opens an email it cannot name. */
import { describe, expect, it } from 'vitest';

import { readTypedFrom, TYPED_FROM_MAX } from '../typed-from.js';

const EMAIL = { slug: 'main', record_id: 'm1' };
const ONE = { words: 'This number came by email at 10:42.', email: EMAIL };

describe('D-423 — where a typed number came from, read back', () => {
  it('keeps the sentences, their emails, and why it asks', () => {
    const whole = { sources: [ONE, { words: 'This number was on a page this app read at 10:43.' }], sign_in_code: true, why: 'It asks all the same.' };
    expect(readTypedFrom(JSON.parse(JSON.stringify({ ...whole, code: '482915', sources: whole.sources.map((one) => ({ ...one, code: '482915' })) })))).toEqual(whole);
  });

  it('P3c — keeps what the email says around its code, the email whose code a yes types, and the step it goes into', () => {
    const offered = { sources: [{ ...ONE, says: 'Your code is •••.' }], code_in: EMAIL, step: 2 };
    expect(readTypedFrom(JSON.parse(JSON.stringify({ ...offered, email_code: '482915' })))).toEqual(offered);
    // A step means nothing without its email; and an email it cannot name offers nothing.
    for (const code_in of [undefined, 'm1', { slug: 'main' }, { slug: 'main', record_id: 7 }]) expect(readTypedFrom({ ...offered, code_in })).toEqual({ sources: offered.sources });
    expect(readTypedFrom({ ...offered, step: '2', sources: [{ ...ONE, says: 7 }] })).toEqual({ sources: [ONE], code_in: EMAIL });
  });

  it('leaves out what it cannot read, and names three at most', () => {
    expect(readTypedFrom({ sources: [{ words: ' ' }, 7, null, { words: 1 }, { ...ONE, email: { slug: 'main' } }], sign_in_code: 'yes', why: 3 })).toEqual({ sources: [{ words: ONE.words }] });
    expect(readTypedFrom({ sources: Array.from({ length: 9 }, () => ONE) })?.sources).toHaveLength(TYPED_FROM_MAX);
  });

  it.each([undefined, null, 'x', [], {}, { sources: [] }, { sources: 'x' }, { sources: [{ email: EMAIL }] }])('reads nothing from %j', (value) => {
    expect(readTypedFrom(value)).toBeUndefined();
  });
});
