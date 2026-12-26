/** D-282 B3 — an empty list and a block that cannot be drawn are different things.
 *
 *  ⛔⛔ THEY USED TO PRODUCE THE SAME SENTENCE. The owner panel answered "No rows
 *  returned." both when a table had no COLUMNS — the recipe declared none and no entity
 *  schema supplied any, which is a broken block — and when it simply had no ROWS, which
 *  for a business app is a first-run moment. A reader cannot tell those apart, and
 *  neither can the author debugging it.
 *
 *  🔑 THE GOOD PHRASING WAS ALREADY IN THIS FILE, forty lines below, applied to exactly
 *  one case: a COMPOSING grid says "No rows yet. Add a row to get started." The empty
 *  state was not missing, it was unreached.
 *
 *  ⚠ THE ENTITY IS NOT PLURALISED. `building` → "buildings" is easy; `company` →
 *  "companys" and `person` → "persons" are wrong, and the keys belong to the pack author,
 *  not to a vocabulary this surface controls. "records" is the plural that works after
 *  any noun. */

import { describe, expect, it } from 'vitest';

import {
  createResultActionRegistry,
  renderRecipeResultPanel,
  type RecipesResultPanelSnapshot,
} from '../recipes/recipe-result-panel.js';

const registry = () =>
  createResultActionRegistry([], new Map(), false, new Set(), new Map(), new Set());

const panelWith = (section: Record<string, unknown>): RecipesResultPanelSnapshot => ({
  route_recipe_id: 'list-things',
  source_recipe_id: null,
  render_recipe_id: 'list-things',
  origin: 'run',
  result: {
    recipe_id: 'list-things', recipe_hash: 'h', success: true, duration_ms: 1,
    steps: [], errors: [],
    output: { render: [section], sidebar: [] },
  },
} as unknown as RecipesResultPanelSnapshot);

const render = (section: Record<string, unknown>): string =>
  renderRecipeResultPanel(panelWith(section), [], registry(), new Map(), new Map(), false);

describe('the owner panel tells empty apart from broken', () => {
  it('says a table has no columns to draw, rather than that it returned no rows', () => {
    const html = render({
      type: 'table', source: 'step.t', data: { columns: [], rows: [] },
    });
    expect(html).toContain('no columns to draw');
    expect(html).not.toContain('Nothing here yet');
    expect(html).not.toContain('records yet');
  });

  it('says a list is empty, and does not blame the block', () => {
    const html = render({
      type: 'table', source: 'step.t', data: { columns: [{ field: 'id', label: 'Id' }], rows: [] },
    });
    expect(html).toContain('Nothing here yet.');
    expect(html).not.toContain('no columns to draw');
  });

  /** The entity is what turns "Nothing here yet." into something a reader can act on. */
  it('names the entity when the block declared one', () => {
    const html = render({
      type: 'table',
      source: 'step.t',
      data: { columns: [], rows: [] },
      record_columns: {
        entity: 'item_price',
        columns: [{ field: 'id', label: 'Id', kind: 'string' }],
      },
    });
    expect(html).toContain('No item price records yet.');
    expect(html).not.toContain('no columns to draw');
  });

  /** D-292 — the third case that sat inside the first: the producing step was SKIPPED
   *  (`skip_when`), so the section arrives with `data: null`. The author asked for the
   *  block to be absent; it used to be drawn as a broken one on every clean import. */
  it('draws nothing for a table whose step was skipped — not a broken-block note', () => {
    const skipped = render({ type: 'table', source: 'step.refused', data: null });
    expect(skipped).not.toContain('no columns to draw');
    expect(skipped).not.toContain('recipes-result-card');
    // …while a skipped step feeding an ENTITY-derived table is still the empty
    // state that table owns (its columns come from the schema, not from the step).
    const entityTable = render({
      type: 'table', source: 'step.t', data: null,
      record_columns: { entity: 'building', columns: [{ field: 'id', label: 'Id', kind: 'string' }] },
    });
    expect(entityTable).toContain('No building records yet.');
  });

  /** The note, checklist and summary of a recipe can be skipped the same way: 44 blocks in 24 shipped
   *  recipes. Each drew a card with a heading and nothing in it. */
  it.each([['text', 'Mind the gap'], ['checklist', { title: 'T', items: [{ label: 'Mind the gap', status: 'ok' }] }], ['summary', { fields: [{ label: 'Mind the gap', value: 1 }] }]])(
    'draws nothing for a %s whose step was skipped, and says so when nothing is left', (type, data) => {
      const skipped = { type, source: 'step.note', data: null };
      expect(render(skipped)).not.toContain('recipes-result-card');
      expect(render(skipped)).toContain('There is nothing to show for this run.');
      const beside = renderRecipeResultPanel({ ...panelWith(skipped), result: { ...panelWith(skipped).result, output: { render: [skipped, { type, source: 'step.other', data }], sidebar: [] } } } as unknown as RecipesResultPanelSnapshot,
        [], registry(), new Map(), new Map(), false);
      expect(beside.match(/recipes-result-card/g)).toHaveLength(1);
      expect(beside).toContain('Mind the gap');
      expect(beside).not.toContain('There is nothing to show for this run.');
    });

  it('still says that the answer of an AI is missing', () => {
    expect(render({ type: 'ai_analysis', source: 'step.ai', data: null })).toContain('recipes-result-card');
  });

  it('does not call a failed run complete just because it has no result', () => {
    const panel = panelWith({ type: 'text', data: null });
    const failed = { ...panel, result: { ...panel.result, success: false, output: { render: [], sidebar: [] } } };
    const html = renderRecipeResultPanel(failed as RecipesResultPanelSnapshot, [], registry(), new Map(), new Map(), false);
    expect(html).toContain('Run returned errors');
    expect(html).toContain('There is nothing to show for this run.');
    expect(html).not.toMatch(/run completed/i);
  });

  /** ⚠ The negative control. Without it the two assertions above would both pass on a
   *  panel that rendered nothing at all. */
  it('still draws a table that has both columns and rows', () => {
    const html = render({
      type: 'table',
      source: 'step.t',
      data: { columns: [{ field: 'id', label: 'Id' }], rows: [{ id: 'A-1' }] },
    });
    expect(html).toContain('A-1');
    expect(html).not.toContain('Nothing here yet');
    expect(html).not.toContain('no columns to draw');
  });

  it('writes a card\'s amount in full where the field asks for money, and a dash where there is none', () => {
    const html = render({ type: 'summary', source: 'step.card', data: { fields: [
      { label: 'Pipeline', value: 48_500.4, format: 'currency' }, { label: 'Before', value: null, format: 'currency' }, { label: 'Deals', value: 1200 },
    ] } });
    expect([...html.matchAll(/recipes-result-value">([^<]*)</g)].map(([, value]) => value)).toEqual(['$48,500.40', '—', '1200']);
  });

  it('writes each amount in its own currency: a card\'s, a row\'s, and none where nobody knows', () => {
    const card = render({ type: 'summary', source: 'step.card', data: { fields: [
      { label: 'Pipeline', value: 48_500.4, format: 'currency', currency: 'EUR' }, { label: 'Won', value: 950, format: 'currency', currency: null },
    ] } });
    expect([...card.matchAll(/recipes-result-value">([^<]*)</g)].map(([, value]) => value)).toEqual(['€48,500.40', '950.00']);
    const amount = { field: 'amount', label: 'Amount', format: 'currency' };
    const cells = (column: object, rows: object[]) => [...render({ type: 'table', source: 'step.t', data: { columns: [{ ...amount, ...column }], rows } })
      .matchAll(/<td[^>]*>([^<]*)<\/td>/gu)].map(([, value]) => value);
    const rows = [{ amount: 12_000, properties: { code: 'GBP' } }, { amount: 950, properties: { code: null } }];
    expect(cells({ currency: 'EUR', currency_field: 'properties.code' }, rows)).toEqual(['£12,000.00', '€950.00']);
    expect(cells({ currency: null }, rows)).toEqual(['12,000.00', '950.00']);
    expect(cells({}, rows)).toEqual(['$12,000.00', '$950.00']);
  });

  it('writes the amount due in full and leaves the amount being entered as typed', () => {
    const html = render({
      type: 'table', source: 'step.t',
      data: {
        columns: [{ field: 'due', format: 'currency' }, { field: 'paid', format: 'currency' }],
        rows: [{ due: '1240.11', paid: '1200.0000' }],
      },
      table_edit: { section_index: 0, recipe_hash: 'h', into: 'payments', submit: 'Save', rows: 'fixed', editable: ['paid'], carry: ['due'], hidden: {} },
    });
    expect(html).toContain('$1,240.11');
    expect(html).toContain('value="1200.0000"');
  });
});
