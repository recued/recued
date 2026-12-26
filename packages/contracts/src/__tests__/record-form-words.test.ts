/** 2026-12-25 — what the app asks for a record of the owner's own. "New Booking" asked for "Slot start at" and printed the
 *  schema's notes under its boxes ("Decimal-as-string at scale 2 (-?\d+(\.\d{1,2})?)", "(D-210 A.2)"); "New Commitment"
 *  offered "escalate_overdue" under "Expiry policy". */
import { describe, expect, it } from 'vitest';

import { CANONICAL_SCHEMAS, COMMITMENT_SCHEMA, canonicalFieldWords, formForEdit, formFromCanonicalSchema } from '../index.js';
import type { FormField } from '../index.js';

const asked = (kind: keyof typeof CANONICAL_SCHEMAS): readonly FormField[] =>
  formFromCanonicalSchema(CANONICAL_SCHEMAS[kind]).fields.filter((field) => !field.hidden);
const KINDS = Object.keys(CANONICAL_SCHEMAS) as (keyof typeof CANONICAL_SCHEMAS)[];

describe('a record’s form says words', () => {
  it.each(KINDS)('%s: every label is one a person would use', (kind) => {
    const fields = asked(kind);
    expect(fields.length).toBeGreaterThan(2);
    for (const { name, label } of fields) {
      expect(label, name).toMatch(/^[A-Z][a-z]/);
      expect(label, name).not.toMatch(/_|\b(?:at|id|slot|lifecycle|policy|derivation|counterparty|monetary)\b/i);
    }
  });

  it.each(KINDS)('%s: every choice has its words', (kind) => {
    for (const field of asked(kind)) {
      for (const value of field.enum_values ?? []) {
        expect(field.enum_labels?.[value], `${field.name}: ${value}`).toMatch(/^[A-Z][^_]*$/);
      }
    }
  });

  it.each(KINDS)('%s: ⛔ nothing written for whoever works on the schema stands under a box', (kind) => {
    for (const field of asked(kind)) {
      if (field.description === undefined) continue;
      expect(field.description, field.name).not.toMatch(/_|\bD-\d|\\d|NULL|\bnull|schema|canonical/);
      expect(field.description.length, field.name).toBeLessThan(140);
    }
  });

  it('does not ask what Recued works out, and keeps its row for what a save carries', () => {
    const hidden = (kind: 'booking' | 'commitment') => formFromCanonicalSchema(CANONICAL_SCHEMAS[kind]).fields
      .filter((field) => field.hidden && CANONICAL_SCHEMAS[kind].fields.find((f) => f.name === field.name)?.auto !== true)
      .map((field) => [field.name, field.required]);
    expect(hidden('booking')).toEqual([['reception_record_id', false]]);
    expect(hidden('commitment')).toEqual([['due_status', false], ['derivation_confidence', false]]);
  });

  it('an edit leaves out what stays as it was made', () => {
    const names = (fields: readonly FormField[]) => fields.map((field) => field.name);
    const form = formFromCanonicalSchema(COMMITMENT_SCHEMA);
    expect(names(form.fields).filter((name) => !names(formForEdit(form).fields).includes(name))).toEqual(['direction', 'derivation']);
  });

  it('another page takes the same words, without the choices only Recued makes', () => {
    expect(canonicalFieldWords(COMMITMENT_SCHEMA, 'expiry_policy')).toEqual({ label: 'After the deadline', choices: [
      { value: 'strict_expire', label: 'Ends by itself' }, { value: 'escalate_overdue', label: 'Stays open, as overdue' },
      { value: 'indefinite', label: 'Stays open' }] });
    expect(canonicalFieldWords(COMMITMENT_SCHEMA, 'derivation').choices.map((choice) => choice.value))
      .toEqual(['user_declared', 'mail_extracted', 'meeting_extracted', 'recipe_emitted', 'peer_received']);
    expect(canonicalFieldWords(COMMITMENT_SCHEMA, 'counterparty_contact')).toEqual({ label: 'With', choices: [] });
    expect(canonicalFieldWords(COMMITMENT_SCHEMA, 'state_changed_at').label).toBe('State changed at');
  });
});
