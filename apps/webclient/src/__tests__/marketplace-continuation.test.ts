import { describe, expect, it } from 'vitest';
import { choiceForPairing } from '../boot/marketplace-continuation.js';

const now = Date.parse('2026-12-27T12:00:00Z');
const pack = '#packs/marketing-audience-growth';
const recipe = '#recipes/install/find-audience-questions';
const saved = { kind: 'pack', slug: 'marketing-audience-growth', expiresAt: now + 60_000 };
const raw = JSON.stringify(saved);

describe('the public selection on the pair form', () => {
  it('keeps the original deadline on reload or arrival with a code, and respects a new destination', () => {
    expect(choiceForPairing(pack, false, raw, now)).toEqual(saved);
    expect(choiceForPairing('', true, raw, now)).toEqual(saved);
    expect(choiceForPairing('', false, raw, now)).toBeNull();
    expect(choiceForPairing('#connections', true, raw, now)).toBeNull();
    expect(choiceForPairing(recipe, true, raw, now)).toEqual({
      kind: 'recipe', slug: 'find-audience-questions', expiresAt: now + 30 * 60_000,
    });
  });

  it('ends the return at its deadline, including if the pair page was closed at the time', () => {
    expect(choiceForPairing('', true, raw, saved.expiresAt)).toBe('expired');
    expect(choiceForPairing(pack, false, raw, saved.expiresAt + 1)).toBe('expired');
    expect(choiceForPairing(recipe, false, raw, saved.expiresAt + 1)).toMatchObject({ kind: 'recipe' });
  });

  it('never carries private route tails, query values or a redirect as a selection', () => {
    for (const hash of [
      pack + '/return/chat/thread/answer', pack + '/use/read/person-42',
      recipe + '/return/chat/thread/answer', recipe + '?example=private',
      '#packs/?next=https://elsewhere.example', '#packs/%2F%2Felsewhere.example',
      '#recipes/install/..', '#recipes/install/work%2Fname', '#recipes/install//demo',
      '#packs/' + 'a'.repeat(129), '#recipes/saved', '#packs', '#recipes/install',
    ]) {
      expect(choiceForPairing(hash, true, raw, now), hash).toBeNull();
    }
  });

  it('validates a saved choice again before carrying it to the shell', () => {
    for (const value of [
      '{', 'null', '[]', JSON.stringify({ ...saved, kind: 'chat' }),
      JSON.stringify({ ...saved, slug: 'deal/use/show/private' }),
      JSON.stringify({ ...saved, expiresAt: now + 86_400_000 }),
      JSON.stringify({ ...saved, expiresAt: String(now + 10) }),
      JSON.stringify({ ...saved, redirect: 'https://elsewhere.example' }),
    ]) {
      expect(choiceForPairing('', true, value, now)).toBeNull();
    }
  });
});
