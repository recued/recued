/** D-419 §5.13 — what a run showed, in the words an AI reads later. */
import { describe, expect, it } from 'vitest';

import { SHOWN_ROWS_MAX, runShownText } from '../run-shown-text.js';

const ZONE = 'Europe/Madrid';
const shown = (...sections: unknown[]): string => runShownText(sections, ZONE);
const table = (rows: unknown[], columns: unknown[] = [{ field: 'name', label: 'Name' }, { field: 'site', label: 'Site' }], more: object = {}): object => ({ type: 'table', data: { columns, rows }, ...more });

describe('D-419 §5.13 — what a run showed, as text', () => {
  it('has each part of the page by its own words, in the page\'s order', () => {
    expect(shown(
      { type: 'summary', data: { fields: [{ label: 'New places', value: 2 }, { label: 'Owed', value: 1200, format: 'currency', currency: 'EUR' }, { label: 'Note', value: '' }, { label: 'Done', value: true }] } },
      table([{ name: 'Garden Post', site: 'https://post.example' }, { name: 'Seed\nClub' }], undefined, { label: 'Places', list_note: 'Recued read 50 rows. There may be more.' }),
      { type: 'text', label: 'Why', data: 'Both write to gardeners.' },
      { type: 'checklist', data: { title: 'Checks', items: [{ label: 'Has an address', status: 'ok', detail: 'hello@post.example' }, { label: 'Takes guests', status: 'issue' }, { label: 'Fee', status: 'skipped', detail: 'not said' }] } },
      { type: 'link_button', data: [{ label: 'Open it', url: 'https://post.example/write' }] }, { type: 'file_artifact', data: { filename: 'places.csv', sha256: 'abc', record_id: 'file:1' } },
      { type: 'ai_analysis', data: { summary: 'Write to the first.', key_points: ['It has 640 readers'], confidence: 0.8 } },
    )).toBe(`New places: 2
Owed: €1,200.00
Note: —
Done: yes

Places:
Recued read 50 rows. There may be more.
Name | Site
Garden Post | https://post.example
Seed Club | —

Why: Both write to gardeners.

Checks
[ok] Has an address: hello@post.example
[issue] Takes guests
[-] Fee: not said

Open it: https://post.example/write

File: places.csv

Write to the first.
Confidence: 0.8
- It has 640 readers`);
  });

  it('⛔ writes a time as the day and hour of the owner\'s clock: it is read days later, when "3 days ago" is wrong', () => {
    const at = Date.parse('2026-12-30T23:30:00Z');
    const text = shown(table([{ seen: at, due: '2027-01-05', raw: '2026-12-30T23:30:00Z' }], [{ field: 'seen', label: 'Seen', format: 'relative' }, { field: 'due', label: 'Due', format: 'date' }, { field: 'raw', label: 'Raw' }]),
      { type: 'summary', data: { fields: [{ label: 'Last', value: at, format: 'relative' }] } }, { type: 'timestamp', label: 'Checked', data: at });
    expect(text).not.toContain('ago'); expect(text.match(/Dec 31, 2026/gu)).toHaveLength(4); expect(text).toContain('| Jan 5, 2027 |');
  });

  it('⛔ has the start of a long table, and says how many rows are not there', () => {
    const rows = Array.from({ length: SHOWN_ROWS_MAX + 1_240 }, (_, n) => ({ name: `Place ${String(n)}` })); const text = shown(table(rows));
    expect(text.split('\n')).toHaveLength(SHOWN_ROWS_MAX + 2); expect(text).toContain('Place 99 |'); expect(text).not.toContain('Place 100 |');
    expect(text.split('\n').at(-1)).toBe('(1,240 more rows are left out here)');
    expect(shown(table(rows.slice(0, SHOWN_ROWS_MAX + 1))).split('\n').at(-1)).toBe('(1 more row is left out here)');
    expect(shown(table([]))).toBe('Name | Site\n(no rows)');
  });

  it('reads a table that follows a record type, and the fields of one record', () => {
    expect(shown({ type: 'table', data: [{ name: 'Ana', secret: 'x' }], record_columns: { columns: [{ field: 'name', label: 'Name' }] } })).toBe('Name\nAna');
    expect(shown({ type: 'record_fields', label: 'Invoice', data: { raw: 1 }, record_fields: { entity: 'invoice', fields: [{ label: 'Number', value: '2031', present: true }, { label: 'Paid on', value: null, present: false }] } }))
      .toBe('Invoice:\nNumber: 2031\nPaid on: Not set');
  });

  it('⛔ leaves out what a page folds away, buttons and the form to run it again, unless raw detail is all there is', () => {
    const detail = { type: 'json', label: 'Detail', data: { place: 'Garden Post', token: 't' } };
    const more = [{ type: 'button', data: { kind: 'recipe.run', label: 'Write to them', recipe_id: 'write' } }, { type: 'filter', data: null, fields: ['a'] }, { type: 'actions', data: { buttons: [] } }, { type: 'later-kind', data: 'x' }];
    expect(shown(detail, { type: 'text', data: 'One place.' }, ...more)).toBe('One place.');
    expect(shown(detail, ...more)).toBe('Detail: {"place":"Garden Post","token":"t"}');
    expect(shown(table([{ name: 'A', go: [] }], [{ field: 'name', label: 'Name' }, { field: 'go', label: 'Go', type: 'action' }]))).toBe('Name\nA');
  });

  it('is nothing for a run that showed nothing', () => {
    expect([runShownText(undefined, ZONE), runShownText([], ZONE), shown({ type: 'text', data: null }, { type: 'table', data: null }, { type: 'summary', data: undefined }, null, { type: 'text', data: '  ' })]).toEqual(['', '', '']);
  });
});
