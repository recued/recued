/** 2026-12-25 — the pack page said "1 recipes" and an account statement "1 linked jobs". */
import { describe, expect, it } from 'vitest';

import { counted } from '../index.js';

describe('a number and its word', () => {
  it('says one of something as one', () => {
    expect([0, 1, 2, 11, 21].map((count) => counted(count, 'recipe'))).toEqual(['0 recipes', '1 recipe', '2 recipes', '11 recipes', '21 recipes']);
  });
  it('takes the other form where an s does not make it', () => {
    expect([1, 3].map((count) => counted(count, 'entry', 'entries'))).toEqual(['1 entry', '3 entries']);
    expect([1, 3].map((count) => counted(count, 'proposal or question waits', 'proposals and questions wait')))
      .toEqual(['1 proposal or question waits', '3 proposals and questions wait']);
  });
});
