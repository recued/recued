/** D-419 §5.2 — a number the owner typed, or none: never a guess. */
import { describe, expect, it } from 'vitest';

import { typedNumber } from '../goal-answer.js';

describe('D-419 — a typed number', () => {
  it.each<[string, number]>([['1200', 1200], [' 12 ', 12], ['1,200.50', 1200.5], ['1,234,567', 1234567], ['€ 1,200', 1200], ['1200 EUR', 1200], ['usd 40', 40],
    ['45 %', 45], ['-3', -3], ['−3.5', -3.5], ['0', 0], ['0.125', 0.125], ['1200.125', 1200.125], ['12.5', 12.5], ['1 200', 1200]])('reads %s', (text, value) => {
    expect(typedNumber(text)).toBe(value);
  });
  // "1.200" and "1.200,50" are how much of Europe writes a thousand and some; "5 mil" is five thousand in Spanish.
  it.each(['', 'ten', '1.200', '1.200,50', '1200,50', '1,20', '1.5k', '2m', '5 mil', 'about 12', '12 clients', '+3', '1-2', '12/40', '1e3', 'NaN'])('asks again on %j', (text) => {
    expect(typedNumber(text)).toBeUndefined();
  });
});
