/** A setting that holds a table: what the form reads from it, what a new row gets, and what is refused.
 *
 *  Until 2026-12-24 such a setting was a one-line box that showed `[object Object]`, and the settings of 25 shipped recipes
 *  could not be saved. */
import type { VariableDefault } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { requiredSettingProblem } from '../config-editor-overlay.js';
import { renderTable } from '../table-setting-view.js';
import {
  addRow, asTable, fillRow, nameRow, removeRow, setRowKind, tableDraft, tableProblem, tableValue, type TableDraft, type TableKind, type TableRow,
} from '../table-setting.js';
import { toWidgetShape } from '../variable-widgets.js';

const RANGES = { qualified: { min: 1000, max: 250000 }, sent: { min: 5000, max: 1000000 } };
const RULES = {
  CA: { statutes: { broker: '§10159' }, must: { broker: true, housing: true }, notes: ['Two signatures, both dated', 'Form A'], days: 30 },
  default: { statutes: { broker: 'state law', housing: 'state law' }, must: { broker: true }, notes: [], days: 30 },
};

const rowNamed = (rows: readonly TableRow[], ...path: string[]): TableRow => {
  const row = rows.find((one) => one.name === path[0])!;
  return path.length === 1 ? row : rowNamed(row.cell.rows, ...path.slice(1));
};
const fill = (draft: TableDraft, path: string[], text: string): void => fillRow(draft, rowNamed(draft.root.rows, ...path).id, { text });
/** A row as the owner adds it: its name, what kind of box it is when the table asks, and what goes in it. */
const add = (draft: TableDraft, name: string, text?: string, kind?: TableKind): TableRow => {
  const row = addRow(draft);
  nameRow(draft, row.id, name);
  if (kind !== undefined) setRowKind(draft, row.id, kind);
  if (text !== undefined) fillRow(draft, row.id, { text });
  return row;
};
const problem = (draft: TableDraft): string | undefined => tableProblem(draft)?.text;

describe('how a table is drawn', () => {
  it.each([
    ['lines', 'a range each', RANGES],
    ['lines', 'one short text each', { en: 'Hello', es: 'Hola' }],
    ['cards', 'two texts each, which a line cuts short', { AL: { form: 'Agency Disclosure', statute: '§34-27-1' }, AK: { form: 'Brokerage Disclosure', statute: '§08.88' } }],
    ['cards', 'more than two boxes each', RULES],
    ['open rows', 'nothing said about a new row', { format: { type: 'text' } }],
  ])('as %s: %s', (how, _what, table) => {
    const html = renderTable(tableDraft(table, table), 'x');
    expect(html.includes('var-table-card') ? 'cards' : html.includes('var-table-cols-') ? 'lines' : 'open rows').toBe(how);
  });
});

describe('a row', () => {
  it('that is new gets the boxes the others have', () => {
    const draft = tableDraft(RANGES, RANGES);
    add(draft, ' won ');
    fill(draft, ['won', 'min'], '2500.50');
    // A box left empty is a field left out: no largest amount.
    expect(tableValue(draft)).toEqual({ ...RANGES, won: { min: 2500.5 } });
  });

  it('that is new holds what is in it, group by group', () => {
    const draft = tableDraft(RULES, RULES);
    add(draft, 'TX');
    fill(draft, ['TX', 'statutes', 'housing'], '§301');
    fillRow(draft, rowNamed(draft.root.rows, 'TX', 'must', 'housing').id, { ticked: true });
    fill(draft, ['TX', 'notes'], 'Price, in dollars\n\n Form B ');
    expect(tableValue(draft)).toEqual({ ...RULES, TX: { statutes: { housing: '§301' }, must: { broker: false, housing: true }, notes: ['Price, in dollars', 'Form B'] } });
  });

  it('⛔ keeps what nobody touched, also what no box shows well', () => {
    const odd = { a: { text: ' x ', none: null, deep: [[1], { b: 2 }], list: [1, 2] }, ' b ': { text: 'y' } };
    const draft = tableDraft(odd, odd);
    fill(draft, [' b ', 'text'], 'z');
    expect(tableValue(draft)).toEqual({ ...odd, ' b ': { text: 'z' } });
    // Also in the row that did change.
    fill(draft, ['a', 'text'], 'w');
    expect(tableValue(draft)).toEqual({ a: { ...odd.a, text: 'w' }, ' b ': { text: 'z' } });
  });

  it('can be renamed, emptied and removed', () => {
    const draft = tableDraft({ hello: 'Hi', bye: 'Bye' }, { hello: 'Hi', bye: 'Bye', later: 'Soon' });
    nameRow(draft, rowNamed(draft.root.rows, 'hello').id, 'greeting');
    fill(draft, ['bye'], '');
    removeRow(draft, rowNamed(draft.root.rows, 'later').id);
    expect(tableValue(draft)).toEqual({ greeting: 'Hi', bye: '' });
  });

  it('left blank is not a row', () => {
    const draft = tableDraft(RANGES, RANGES);
    addRow(draft);
    expect(problem(draft)).toBeUndefined();
    expect(tableValue(draft)).toEqual(RANGES);
  });
});

describe('a table the recipe brings no rows for', () => {
  it('lets each row say what it holds', () => {
    const draft = tableDraft({}, undefined);
    add(draft, 'zip', '02134');
    add(draft, 'limit', '5', 'number');
    add(draft, 'tags', 'new\nvip', 'list');
    add(draft, 'sizes', '[[1, 2]]', 'json');
    const open = add(draft, 'open', undefined, 'boolean');
    const format = add(draft, 'format', undefined, 'group');
    const [inside] = format.cell.rows;
    nameRow(draft, inside!.id, 'type');
    fillRow(draft, inside!.id, { text: 'text' });
    expect(tableValue(draft)).toEqual({ zip: '02134', limit: 5, tags: ['new', 'vip'], sizes: [[1, 2]], open: false, format: { type: 'text' } });
    fillRow(draft, open.id, { ticked: true });
    expect(tableValue(draft)).toMatchObject({ open: true });
    // What was typed is still there as something else.
    setRowKind(draft, format.id, 'json');
    expect(rowNamed(draft.root.rows, 'format').cell.text).toBe('{\n  "type": "text"\n}');
    setRowKind(draft, format.id, 'group');
    expect(tableValue(draft)).toMatchObject({ format: { type: 'text' } });
  });

  it('is asked for only when the recipe brings none at all', () => {
    const variables = (hint: object) => ({ fields: { label: 'Fields', type: 'object', ...hint } as unknown as VariableDefault });
    expect(requiredSettingProblem(variables({}), {})).toBe('Fields: Add at least one row');
    expect(requiredSettingProblem(variables({}), { fields: { title: 'Hi' } })).toBeNull();
    expect(requiredSettingProblem(variables({ optional: true }), {})).toBeNull();
    expect(requiredSettingProblem(variables({ default: {} }), {})).toBeNull();
  });

  it('emptied is no value there, and an empty table where the recipe brings one', () => {
    for (const [declared, emptied] of [[undefined, undefined], [{}, {}], [{ a: 'x' }, {}]]) {
      const draft = tableDraft(declared, { b: 'y' });
      removeRow(draft, draft.root.rows[0]!.id);
      expect(tableValue(draft)).toEqual(emptied);
    }
  });

  it('⛔ does not take one record for the pattern of all', () => {
    // `{"format": {…}}` is the place for a format, not the first of many formats.
    const draft = tableDraft({ format: { type: 'text' } }, undefined);
    add(draft, 'verbosity', 'low');
    expect(tableValue(draft)).toEqual({ format: { type: 'text' }, verbosity: 'low' });
  });
});

describe('a list of records', () => {
  it('has rows without names', () => {
    const sources = [{ type: 'web' }, { type: 'news' }];
    expect(toWidgetShape('sources', { label: 'Sources', type: 'array', default: sources } as unknown as VariableDefault).type).toBe('table');
    const draft = tableDraft(sources, sources);
    const row = addRow(draft);
    fillRow(draft, row.cell.rows[0]!.id, { text: 'images' });
    addRow(draft);
    expect(problem(draft)).toBeUndefined();
    expect(tableValue(draft)).toEqual([...sources, { type: 'images' }]);
  });

  it('⛔ and a list of plain items keeps its one-line box', () => {
    const list = (value: unknown, saved?: unknown) => toWidgetShape('tags', { label: 'Tags', type: 'array', default: value } as unknown as VariableDefault, saved).type;
    expect([list(['a']), list([]), list(undefined), list([{ a: 1 }], ['a'])]).toEqual(['text', 'text', 'text', 'text']);
  });
});

describe('what stops a table from being saved', () => {
  it.each<[string, (draft: TableDraft) => unknown, string]>([
    ['a row without a name', (draft) => fillRow(draft, addRow(draft).cell.rows[0]!.id, { text: '5' }), 'give every row a name.'],
    ['two rows with one name', (draft) => add(draft, 'sent '), 'two rows are named “sent”.'],
    ['words where a number goes', (draft) => fill(draft, ['sent', 'max'], 'a lot'), '“sent” needs a number in Max.'],
  ])('%s', (_what, change, said) => {
    const draft = tableDraft(RANGES, RANGES);
    change(draft);
    expect(problem(draft)).toBe(said);
  });

  it('a row of its own kind that cannot be read, or is empty', () => {
    const said = (kind: TableKind, text?: string) => {
      const draft = tableDraft({}, {});
      add(draft, 'x', text, kind);
      return problem(draft);
    };
    expect([said('number', '1,5'), said('number'), said('json', '{'), said('number', '-1.5'), said('text')])
      .toEqual(['“x” needs a number.', '“x” needs a number.', '“x” needs valid JSON.', undefined, undefined]);
    const lists = tableDraft({ a: [1], b: [2] }, { a: [1], b: [2] });
    fill(lists, ['a'], '1\ntwo');
    expect(problem(lists)).toBe('“a” needs a number on each line.');
  });
});

describe('text that the one-line box saved', () => {
  it('is read as the table it spells, else as none', () => {
    expect(asTable('{"en": "Hi"}')).toEqual({ en: 'Hi' });
    for (const text of ['', 'Fridge, Freezer', '[1, 2]', '3', 'null']) expect(asTable(text)).toBeUndefined();
    expect(tableValue(tableDraft({ en: 'Title' }, 'Fridge'))).toEqual({ en: 'Title' });
  });
});
