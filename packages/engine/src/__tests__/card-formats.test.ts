/** A card shows a value the way its reference is written: `{{step.total:currency}}` is money, not 1234.5. */
import type { NamespaceStores, RecipeStep } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { analyzeStep } from '../step-seed.js';
import { runTransform } from '../step-runner.js';

const stores = { step: { total: 1234.5, rate: 0.87, count: 12_500, day: '2027-01-31' }, meta: { currency: 'EUR' } } as unknown as NamespaceStores;
const card = (...fields: object[]): RecipeStep => ({ id: 'card', transform: 'to_summary', fields }) as unknown as RecipeStep;
const shown = (value: unknown, more: object = {}): unknown =>
  (runTransform(card({ label: 'x', value, ...more }), { stores }) as { fields: unknown[] }).fields[0];

describe('a card value written with a format', () => {
  it('keeps the value, and carries the format to whoever draws the card', () => {
    expect(shown('{{step.total:currency}}')).toEqual({ label: 'x', value: 1234.5, format: 'currency', currency: 'EUR' });
    expect(shown('{{step.rate:percent}}')).toEqual({ label: 'x', value: 0.87, format: 'percent' });
    expect(shown('{{step.count:number}}')).toEqual({ label: 'x', value: 12_500, format: 'number' });
  });

  it('leaves alone a field with a `format` of its own, a sentence, and a reference without a format', () => {
    expect(shown('{{step.day:date}}', { format: 'datetime' })).toEqual({ label: 'x', value: '2027-01-31', format: 'datetime' });
    expect(shown('{{step.count:number}} of {{step.count:number}}')).toEqual({ label: 'x', value: '12,500 of 12,500' });
    expect(shown('{{step.total}}')).toEqual({ label: 'x', value: 1234.5 });
  });

  it('⛔ is not the card an earlier version kept without the format', async () => {
    const hash = async (step: RecipeStep): Promise<string> => (await analyzeStep(step)).sourceHash;
    const value = '{{step.total:currency}}';
    expect(await hash(card({ label: 'x', value }))).toBe(await hash(card({ label: 'x', value, format: 'currency' })));
    expect(await hash(card({ label: 'x', value: '{{step.total}}' }))).not.toBe(await hash(card({ label: 'x', value: '{{step.total}}', format: 'currency' })));
  });
});
