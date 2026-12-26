/** 2026-12-25 — Yours asked for a new date, reading or condition by a code ("last_tuned_on"), and refused "Last tuned". */
import { describe, expect, it } from 'vitest';
import type { Asset } from '@recued/contracts';

import { fakeDocument } from '../kitchen/__tests__/kitchen-fake-dom.js';
import { mountAssetObservationEditor } from '../yours/asset-observation-editor.js';
import { namedDateKey } from '../yours/fact-words.js';

const boiler = { id: 'boiler', name: 'Boiler', class_id: 'boiler', status: 'active', readings: { pressure: { value: 2, unit: 'bar', as_of: 1, evidence: [] } },
  observations: {}, rules: [], dates: {}, settings: {}, attributes: {}, created_at: 1, updated_at: 1 } as unknown as Asset;

const editor = (kind: 'reading' | 'condition') => {
  const doc = fakeDocument() as unknown as Document;
  const make = doc.createElement.bind(doc);
  // What a field's own error message touches, which the small document does not have.
  const own = (tag: string) => Object.defineProperties(make(tag), { ownerDocument: { value: doc }, dataset: { value: {} },
    closest: { value: () => null }, insertAdjacentElement: { value: () => null }, focus: { value: () => undefined } });
  Object.assign(doc, { createElement: own, getElementById: () => null });
  const fields = mountAssetObservationEditor(own('div'), boiler, kind, () => undefined);
  fields.picker.value = '__new__';
  return fields;
};

describe('a name typed in words', () => {
  it('is a date\'s key, and anything without a letter is asked for again', () => {
    expect(['Last tuned', 'last_tuned_on', 'Révision annuelle'].map(namedDateKey)).toEqual(['last_tuned', 'last_tuned_on', 'revision_annuelle']);
    for (const nothing of ['', '  ', '…', '上次调音']) expect(() => namedDateKey(nothing)).toThrow('Use a short name in Latin letters, such as last tuned.');
  });
  it('names a new reading, and one that is there is told as taken', () => {
    const fields = editor('reading');
    fields.name.value = 'Gas pressure'; expect(fields.field()).toBe('gas_pressure');
    fields.name.value = 'Pressure'; expect(() => fields.read()).toThrow('That field already exists. Choose it from the list.');
    fields.name.value = 'constructor'; expect(() => fields.read()).toThrow('Use another short name in Latin letters, such as gas pressure.');
  });
  it('names a new condition by an example of its own kind', () => {
    const fields = editor('condition');
    fields.name.value = 'Water leak'; expect(fields.field()).toBe('water_leak');
    fields.name.value = '!'; expect(() => fields.read()).toThrow('Use another short name in Latin letters, such as water leak.');
  });
});
