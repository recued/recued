/** D-282 B7 (the owner's decision of 2026-12-24) — a list in the app leaves out
 *  a column that holds nothing but codes, says so, and brings it back on a tick.
 *
 *  ⛔ Both ways of being wrong are pinned: a code left standing in front of a
 *  person, and an order number taken away from one. */
import { afterEach, describe, expect, it } from 'vitest';
import {
  createResultActionRegistry,
  renderRecipeResultSection,
  RECIPE_RESULT_PANEL_STYLES,
} from '../recipes/recipe-result-panel.js';
import {
  isResultCodeColumn,
  rememberResultCodesTick,
  RESULT_CODES_TOGGLE_ATTR,
} from '../recipes/result-code-columns.js';

const ID_A = 'rec_d6460f8a-0062-4c1e-9b0a-5f0f3b8f7a11';
const ID_B = 'rec_7d35fda9-6bed-4d4a-a2da-f136872d1f75';

const isCode = (label: string, field: string, ...cells: unknown[]): boolean =>
  isResultCodeColumn({ label, field }, cells);

describe('which columns hold nothing but codes', () => {
  it('Recued’s own ids, whatever the column is called', () => {
    expect(isCode('Id', 'id', ID_A, ID_B)).toBe(true);
    expect(isCode('Contract', 'contract_ref', `rental_contract/${ID_A}`)).toBe(true);
    expect(isCode('Hold', 'hold', `fsdp.hold.${ID_A}`)).toBe(true);
    expect(isCode('Project', 'project', ID_A, null, '', undefined)).toBe(true);
    expect(isCode('Tasks', 'task_ids', [ID_A, ID_B], [])).toBe(true);
    expect(isCode('Mail', 'source', `mail:${'0a1b2c3d'.repeat(4)}`)).toBe(true);
  });

  it('a service’s ids, where the column says it is one', () => {
    for (const [label, field, ...ids] of [
      ['Message', 'id', '18c2f3a9d2b1e7f0', '193af01b22c4d5e6'],
      ['Channel ID', 'channel', 'C024BE91L'],
      ['Video', 'snippet.videoId', 'dQw4w9WgXcQ'],
      ['Payment', 'payment_id', 'pi_3NkXyz2eZvKYlo2C1a2b3c4d'],
      ['Order ID', 'node.id', 'gid://shopify/Order/5012345678901'],
      ['Deal ID', 'hs_object_id', '51234567890', 51234567891],
      ['Opportunity', 'Id', '0065g00000XyZ12AAF'],
      ['Position ID', '/position/id.value', '3332883894235038064'],
    ] as Array<[string, string, ...unknown[]]>) {
      expect(isCode(label, field, ...ids), `${label} ${field}`).toBe(true);
    }
  });

  it('one id that happens to look like a word does not bring the column back', () => {
    expect(isCode('Base', 'id', 'recA1b2C3d4E5f6G7', 'recXkWqPzLmNoYtRs')).toBe(true);
    // …unless most of them do, or one is of another length: then it is a list of names.
    expect(isCode('Base', 'id', 'recA1b2C3d4E5f6G7', 'recXkWqPzLmNoYtRs', 'recQqWqPzLmNoYtRs')).toBe(false);
    expect(isCode('Base', 'id', 'recA1b2C3d4E5f6G7', 'garden')).toBe(false);
  });

  it('⛔ what a person goes by stays', () => {
    for (const [label, field, ...cells] of [
      ['Order', 'receipt_id', '3012345678'],
      ['Ticket', 'id', 35436],
      ['Employee ID', 'employee_id', 'E-1042'],
      ['VAT ID', 'vat_id', 'DE123456789'],
      ['Invoice', 'invoice_id', 'INV-2026-0012'],
      ['Model', 'model.id', 'gpt-5-mini-2026-08-07', 'claude-haiku-4-5-20251001'],
      ['CVE', 'cve.id', 'CVE-2026-12345'],
      ['Contact', 'target_id', 'grace@miller.example', ID_A],
      ['Project', 'project', 'Kitchen refit', ID_A],
      ['Part', 'part_no', 'A1B2C3D4E5'],
      ['Purchase order', 'po_id', 'PO20261224A'],
      ['Room', 'room_id', 'B2F4A1'],
      ['Phone', 'phone', '447700900123'],
      ['File', 'name', 'IMG_20261224_181233.jpg'],
      ['When', 'at', '2026-12-24T18:12:33.000Z'],
      ['Done', 'done', true],
      ['Empty', 'id', null, ''],
    ] as Array<[string, string, ...unknown[]]>) {
      expect(isCode(label, field, ...cells), `${label} ${field}`).toBe(false);
    }
  });

  it('⛔ a code that is the point of its column stays', () => {
    const digest = '0a1b2c3d'.repeat(8);
    for (const [label, field, cell] of [
      ['Commit', 'deploy.commit.id', '9f2c1e7ab04d5c6677889900aabbccddeeff0011'],
      ['SHA-256', 'sha256', digest],
      ['Fingerprint', 'fingerprint', digest],
      ['Licence key', 'value', '3f2b8c1a-0062-4c1e-9b0a-5f0f3b8f7a11'],
      ['Booking reference', 'id', '3f2b8c1a-0062-4c1e-9b0a-5f0f3b8f7a11'],
    ] as const) {
      expect(isCode(label, field, cell), label).toBe(false);
    }
  });
});

const draw = (
  section: Record<string, unknown>,
  recipeId = 'list-photo-sets',
): string => renderRecipeResultSection(
  { type: 'table', ...section } as never,
  createResultActionRegistry([], null, false, new Set(), new Map(), new Set()),
  new Map(),
  recipeId,
  false,
);

const sets = {
  label: 'Photo sets',
  data: {
    columns: [
      { field: 'id', label: 'Set id' },
      { field: 'label', label: 'Set' },
      { field: 'status', label: 'Status' },
    ],
    rows: [
      { id: ID_A, label: 'Garden wall', status: 'open' },
      { id: ID_B, label: 'Kitchen', status: 'delivered' },
    ],
  },
};

const tick = (html: string, checked: boolean): void => {
  const key = new RegExp(`${RESULT_CODES_TOGGLE_ATTR}="([^"]*)"`, 'u').exec(html)?.[1];
  expect(key).toBeDefined();
  rememberResultCodesTick({
    target: { checked, getAttribute: (name: string) => (name === RESULT_CODES_TOGGLE_ATTR ? key : null) },
  } as unknown as Event);
};

describe('a list without its codes', () => {
  afterEach(() => { tick(draw(sets), false); });

  it('marks the column for the stylesheet and names it under the list', () => {
    const html = draw(sets);
    expect(html).toContain('<th class="is-code">Set id</th>');
    expect(html).toContain(`<td class="is-code">${ID_A}</td>`);
    expect(html).toContain('<th>Set</th>');
    expect(html).toContain('Show codes: Set id');
    // ⛔ The rule that leaves it out reads the tick: gone from here, a list
    // would show its codes for good or lose them for good.
    expect(RECIPE_RESULT_PANEL_STYLES).toContain(
      `.recipes-result-codes:not(:has([${RESULT_CODES_TOGGLE_ATTR}]:checked)) .is-code {\n  display: none;`,
    );
  });

  it('says nothing on a list that has none', () => {
    const html = draw({ data: { columns: [{ field: 'label', label: 'Set' }], rows: [{ label: 'Kitchen' }] } });
    expect(html).not.toContain('is-code');
    expect(html).not.toContain(RESULT_CODES_TOGGLE_ATTR);
  });

  it('⛔ keeps them where nothing else would be left', () => {
    const html = draw({
      data: {
        columns: [
          { field: 'id', label: 'Draft' },
          { field: 'actions', label: '', type: 'action' },
        ],
        rows: [{ id: ID_A, actions: [] }],
      },
    });
    expect(html).toContain(ID_A);
    expect(html).not.toContain('is-code');
  });

  it('keeps the tick when the page is painted again, for that list alone', () => {
    const other = { ...sets, label: 'Older photo sets' };
    expect(draw(sets)).not.toContain(' checked');
    tick(draw(sets), true);
    expect(draw(sets)).toContain(' checked');
    expect(draw(other)).not.toContain(' checked');
    expect(draw(sets, 'another-recipe')).not.toContain(' checked');
    tick(draw(sets), false);
    expect(draw(sets)).not.toContain(' checked');
  });

  it('never takes away a column the owner types into', () => {
    const html = draw({
      ...sets,
      table_edit: {
        section_index: 0, recipe_hash: 'h', into: 'sets', submit: 'Save',
        rows: 'fixed', editable: ['id'], carry: ['label'], hidden: {},
      },
    });
    expect(html).toContain('result-grid-cell');
    expect(html).not.toContain('is-code');
  });

  it('a screen reader hears a row’s name at its tick box, not its id', () => {
    const html = draw({
      ...sets,
      table_select: {
        section_index: 0, recipe_hash: 'h', into: 'accept_ids', submit: 'Accept selected',
        id_field: 'id', hidden: {},
      },
    });
    expect(html).toContain('aria-label="Select Garden wall"');
    expect(html).not.toContain(`aria-label="Select ${ID_A}"`);
  });

  it('slides a scrolling list to the column that came back', () => {
    const rail = { scrollLeft: 0, clientWidth: 300 };
    const column = { offsetLeft: 420, offsetWidth: 140 };
    const list = { querySelector: (what: string) => (what === 'th.is-code' ? column : rail) };
    const box = {
      checked: true,
      getAttribute: () => 'list-photo-sets#codes-slide',
      closest: () => list,
    };
    rememberResultCodesTick({ target: box } as unknown as Event);
    expect(rail.scrollLeft).toBe(260);
    // A first column, on a list scrolled to its end.
    column.offsetLeft = 0;
    rememberResultCodesTick({ target: box } as unknown as Event);
    expect(rail.scrollLeft).toBe(0);
    rememberResultCodesTick({ target: { ...box, checked: false } } as unknown as Event);
  });
});
