/** D-423 P3 — is what was typed the same as what stands in a text (`typed-text.ts`)? It compares, in the scripts and the groups
 *  people write codes in, and never guesses what a number is. */
import { describe, expect, it } from 'vitest';

import { asTyped, codeStandsIn, sameCode, typedCode, withoutCode, withoutTyped } from '../typed-text.js';

describe('D-423 — what was typed, compared with a text', () => {
  it.each([
    ['482915', '482915'], [' 482 915 ', '482915'], ['482-915', '482915'], ['４８２９１５', '482915'], ['٤٨٢٩١٥', '482915'], ['४८२९१५', '482915'],
    ['k7m-2p9', 'K7M2P9'], ['XKCDQ', 'XKCDQ'], ['4821', '4821'],
  ])('%s is the code %s', (typed, code) => { expect(typedCode(typed)).toBe(code); });

  it.each(['', '48', 'Hello', 'yes', 'Anna Baker', 'dana@example.test', '1234567890123', '£120.00 for lunch', 'a'.repeat(5_000)])('%j is no code', (typed) => {
    expect(typedCode(typed)).toBeUndefined();
  });

  it.each([
    ['Your code is 482915.', true], ['Your code is 482 915', true], ['482-915 is your code', true], ['Code:４８２９１５', true], ['验证码482915，请勿泄露', true],
    ['كودك هو ٤٨٢٩١٥', true], ['4829155', false], ['1482915', false], ['A482915', false], ['482916', false], ['', false],
  ])('482915 stands in %j: %s', (text, stands) => { expect(codeStandsIn(text, '482915')).toBe(stands); });

  it('reads letters whatever their size beside a digit, and capitals as they are without one', () => {
    expect([codeStandsIn('use k7m-2p9 now', 'K7M2P9'), codeStandsIn('XKCDQ', 'XKCDQ'), codeStandsIn('xkcdq', 'XKCDQ')]).toEqual([true, true, false]);
    expect([sameCode('K7M2P9', 'k7m 2p9'), sameCode('482915', '482 915'), sameCode('482915', '482 916')]).toEqual([true, true, false]);
  });

  it.each([
    ['482915 is your code', '••• is your code'], ['Your code: 482 915', 'Your code: •••'], ['Code 482-915, code 482915', 'Code •••, code •••'], ['验证码４８２９１５', '验证码•••'],
    ['رمزك ٤٨٢٩١٥', 'رمزك •••'], ['Your security code', 'Your security code'],
  ])('covers 482915 in %j', (text, covered) => { expect(withoutCode(text, '482915')).toBe(covered); });
  it.each([
    ['482 915', '482915'], ['482-915', '482915'], ['48·29·15', '482915'], ['٤٨٢٩١٥', '482915'], ['４８２９１５', '482915'], ['K7M-2P9', 'K7M-2P9'], ['K7M–2P9', 'K7M-2P9'],
    [' hq7-mzp ', 'hq7-mzp'], ['XK CDQ', 'XKCDQ'],
  ])('a page’s field gets %j as %s', (written, typed) => { expect(asTyped(written)).toBe(typed); });
  it('covers letters whatever their size', () => { expect(withoutCode('Your code is k7m-2p9', 'K7M2P9')).toBe('Your code is •••'); });
});

describe('D-335 slice Z — a page read after Recued typed a secret there', () => {
  it.each([
    ['<input ref="e7" value="732657">', '<input ref="e7" value="•••">'], ['732657', '•••'], ['You typed 732 657.', 'You typed •••.'], ['Code 732-657 accepted', 'Code ••• accepted'],
    ['Order 17326579', 'Order 17326579'], ['Order 732658', 'Order 732658'], ['', ''],
  ])('the code 732657 in %j', (text, covered) => { expect(withoutTyped(text, '732657', true)).toBe(covered); });

  it.each([
    ['a password with signs HTML writes its own way', 'a&b"c<9>', '<input value="a&amp;b&quot;c&lt;9&gt;"> a&b"c<9>', '<input value="•••"> •••'],
    ['a password as it was typed, not one like it', 'Summer2026', 'Our summer 2026 offers, Summer2026 and xSummer2026', 'Our summer 2026 offers, ••• and xSummer2026'],
    ['a password that ends in a mark', 'Winter!?', 'Winter!?Winter!', '•••Winter!'],
    ['a sentence', 'correct horse battery', 'It is correct horse battery now', 'It is ••• now'],
    ['signs that mean something in a pattern', '(a|b)*[c]$^', 'x (a|b)*[c]$^ y', 'x ••• y'],
    ['nothing', '   ', 'a   b', 'a   b'],
  ])('%s', (_name, typed, text, covered) => { expect(withoutTyped(text, typed, false)).toBe(covered); });

  it.each([
    ['a PIN that is also a year', '2026', false, '<input value="2026"><p>15 May 2026</p><b>2026</b> “2026” 2026', '<input value="•••"><p>15 May 2026</p><b>•••</b> “•••” 2026'],
    ['a short code that is also an amount', '4821', true, 'value="4821" Total 4821 EUR', 'value="•••" Total 4821 EUR'],
    ['a password that is also a word', 'summer', false, '<input value="summer"> summer sale', '<input value="•••"> summer sale'],
    ['a PIN that is all a field holds', '2026', false, ' 2026 ', ' ••• '],
  ])('%s is covered only where it is the whole value', (_name, typed, isCode, text, covered) => { expect(withoutTyped(text, typed, isCode)).toBe(covered); });
});
