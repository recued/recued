/** 2026-12-25 — the editors of the owner's own records ask nothing they throw away. "Due status", "Reception record id" and,
 *  on an edit, "Direction" and "Derivation" could be filled in, and Save sent none of them. An amount without its currency was
 *  dropped without a word, and half a booking's time came back as "writeBooking: slot_start_at and slot_end_at must be…". */
import type { FormField, WorkEntityKind, WorkEntityPageState } from '@recued/contracts';
import { renderField } from '@recued/ui-shared/form-renderer';
import { describe, expect, it } from 'vitest';

import { formDefinitionForKind, projectWorkEntityUpsert } from '../bootstrap-data-route.js';

type Mode = 'create' | 'edit';
const values = (field: FormField, other: boolean): unknown => {
  if (field.name === 'monetary_amount') return other ? '20.00' : '10.00';
  if (field.name === 'monetary_currency') return other ? 'USD' : 'EUR';
  if (field.name === 'slot_end_at') return other ? '2030-01-02T18:00:00+00:00' : '2030-01-02T17:00:00+00:00';
  if (field.type === 'timestamp') return other ? '2030-01-02T10:00:00+00:00' : '2030-01-02T09:00:00+00:00';
  if (field.type === 'enum') return field.enum_values![other ? 1 : 0];
  if (field.type === 'array') return [other ? 'b' : 'a'];
  if (field.type === 'boolean') return other;
  if (field.type === 'number') return other ? 2 : 1;
  return other ? 'b' : 'a';
};
const request = (kind: WorkEntityKind, mode: Mode, filled: Record<string, unknown>) =>
  projectWorkEntityUpsert(kind, { kind, dialog: { mode, source_id: `recued.${kind}`, entity_id: 'one', values: filled, errors: {} } } as unknown as WorkEntityPageState,
    formDefinitionForKind(kind, undefined, mode));
const asked = (kind: WorkEntityKind, mode: Mode) => formDefinitionForKind(kind, undefined, mode).fields.filter((field) => !field.hidden);

const CASES = (['task', 'note', 'commitment', 'project', 'booking'] as const).flatMap((kind) => [[kind, 'create'], [kind, 'edit']] as const);

describe('the editor of a record', () => {
  it.each(CASES)('%s, %s: every box changes what Save sends', (kind, mode) => {
    const fields = asked(kind, mode);
    const base = Object.fromEntries(fields.map((field) => [field.name, values(field, false)]));
    const sent = JSON.stringify(request(kind, mode, base));
    expect(fields.filter((field) => JSON.stringify(request(kind, mode, { ...base, [field.name]: values(field, true) })) === sent)
      .map((field) => field.name)).toEqual([]);
  });

  it('⛔ says so when an amount has no currency, or a currency no amount', () => {
    for (const kind of ['commitment', 'booking'] as const) {
      expect(() => request(kind, 'create', { title: 'x', statement: 'x', monetary_amount: '120.50', monetary_currency: '' }))
        .toThrow('Fill in the amount and its currency, or leave both empty.');
      expect(() => request(kind, 'edit', { title: 'x', statement: 'x', monetary_amount: '', monetary_currency: 'EUR' }))
        .toThrow('Fill in the amount and its currency, or leave both empty.');
      expect(request(kind, 'create', { title: 'x', statement: 'x' })).not.toHaveProperty('monetary_value');
    }
  });

  it('⛔ says in words that a booking has a start and an end, in that order', () => {
    const at = (start: string | null, end: string | null) => () => request('booking', 'create', { title: 'x', slot_start_at: start, slot_end_at: end });
    expect(at('2030-01-02T09:00:00+00:00', null)).toThrow('Fill in when the booking starts and when it ends, or leave both empty.');
    expect(at(null, '2030-01-02T09:00:00+00:00')).toThrow('Fill in when the booking starts and when it ends, or leave both empty.');
    expect(at('2030-01-02T09:00:00+00:00', '2030-01-02T09:00:00+00:00')).toThrow('A booking ends after it starts.');
    expect(at(null, null)()).not.toHaveProperty('slot_start_at');
    expect(at('2030-01-02T09:00:00+00:00', '2030-01-02T10:00:00+00:00')()).toMatchObject({ slot_start_at: Date.parse('2030-01-02T09:00:00Z') });
  });

  it('offers what only Recued writes where the record has it, and nowhere else', () => {
    const field = formDefinitionForKind('commitment', undefined, 'create').fields.find(({ name }) => name === 'derivation')!;
    const options = (value: string) => [...renderField(field, { values: { derivation: value }, errors: {} }).matchAll(/<option value="([^"]*)" (selected)?>([^<]*)</g)]
      .map(([, id, selected, words]) => [id, selected === 'selected', words]);
    expect(options('user_declared')).toEqual([['user_declared', true, 'I wrote it down'], ['mail_extracted', false, 'From an email'],
      ['meeting_extracted', false, 'From a meeting'], ['recipe_emitted', false, 'From a workflow'], ['peer_received', false, 'From another person’s Recued']]);
    expect(options('rule_emitted')).toContainEqual(['rule_emitted', true, 'From a reminder rule']);
  });
});
