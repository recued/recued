/** On a result page and a chat card, a time that came as a program writes it is written for the person who reads it.
 *
 *  ⛔ Until 2026-12-25 a card or column without a `format` printed `2027-01-01T09:30:00.000Z`: record packs and most services
 *  send that. It holds for the value of a card, a cell, a group's heading and a row's name, for shipped recipes, for installed
 *  copies and for the owner's own, and only where the value stands alone: a sentence, JSON and a text to copy keep it.
 *
 *  What a time looks like is `packages/renderer`'s `readableTime`. Which shipped recipe still shows one is
 *  `test/result-pages-write-dates.test.ts`. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readToolResult } from '../chat/tool-rows.js';
import { createResultActionRegistry, renderRecipeResultPanel, type RecipesResultPanelSnapshot } from '../recipes/recipe-result-panel.js';

const zone = process.env.TZ;
beforeEach(() => { process.env.TZ = 'America/Los_Angeles'; });
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

const AT = '2027-01-01T09:30:00.000Z', READ = 'Jan 1, 2027, 01:30 AM', MS = 1_798_795_800_000;
const rowWith = (due: unknown) => ({ id: 'a1', due });

const outputOf = (section: Record<string, unknown>) => ({ render: [section], sidebar: [] });
/** The page, with the plain spaces that a person sees. */
const draw = (section: Record<string, unknown>): string => renderRecipeResultPanel({
  route_recipe_id: 'list-things', source_recipe_id: null, render_recipe_id: 'list-things', origin: 'run',
  result: { recipe_id: 'list-things', recipe_hash: 'h', success: true, duration_ms: 1, steps: [], errors: [], output: outputOf(section) },
} as unknown as RecipesResultPanelSnapshot, [], createResultActionRegistry([], new Map(), false, new Set(), new Map(), new Set()), new Map(), new Map(), false).replace(/\u202f/gu, ' ');

const shownInCell = (value: unknown, format?: string): string =>
  /<td[^>]*>([\s\S]*?)<\/td>/.exec(draw({ type: 'table', source: 'step.t', data: { columns: [{ field: 'due', label: 'Due', ...(format && { format }) }], rows: [rowWith(value)] } }))![1]!.trim();
const field = (value: unknown, format?: string) => ({ type: 'summary', source: 'step.card', data: { fields: [{ label: 'Due', value, ...(format && { format }) }] } });
const shownOnCard = (value: unknown, format?: string): string => /<dd[^>]*>([\s\S]*?)<\/dd>/.exec(draw(field(value, format)))![1]!.trim();
const shownInChat = (value: unknown, format?: string): string =>
  readToolResult(`recued-core/list-things: ${JSON.stringify({ output: outputOf(field(value, format)) })}`).summary[0]!.value.replace(/\u202f/gu, ' ');

describe.each([['a table cell', shownInCell], ['a card', shownOnCard], ['a card in the chat', shownInChat]])('%s', (_where, shown) => {
  it.each([
    ['a time without a format', AT, undefined, READ],
    ['a time whose format this app does not know', AT, 'relative_date', READ],
    ["Xero's form", '/Date(1552521600000+0000)/', undefined, 'Mar 14, 2019'],
    ['a number that is said to be a time', MS, 'datetime', READ],
    ['the same number sent as text', String(MS), 'datetime', READ],
    ['a day', '2027-01-05', undefined, '2027-01-05'],
    ['⛔ a long number that nobody calls a time: it may be an id', MS, undefined, String(MS)],
    ['a time inside a sentence', `Signed on ${AT}.`, undefined, `Signed on ${AT}.`],
  ])('%s', (_what, value, format, words) => { expect(shown(value, format)).toBe(words); });
});

describe('around the cells', () => {
  const rows = { type: 'table', source: 'step.t', data: { columns: [{ field: 'due', label: 'Due' }], rows: [rowWith(AT)] } };

  it('a group is headed by the time in the same words', () => {
    expect(/<th scope="rowgroup"[^>]*>\s*([^<]*?)\s*</.exec(draw({ ...rows, group_by: 'due' }))?.[1]).toBe(READ);
  });

  it('a screen reader hears it so at the tick box of the row', () => {
    const table_select = { section_index: 0, recipe_hash: 'h', into: 'ids', submit: 'Accept', id_field: 'id', hidden: {} };
    expect(draw({ ...rows, table_select })).toContain(`aria-label="Select ${READ}"`);
  });

  it('raw data and a text to copy keep it as it came', () => {
    expect(draw({ type: 'json', source: 'step.t', data: { due: AT } })).toContain(AT);
    expect(draw({ type: 'copyable', source: 'step.t', data: { text: AT } })).toContain(AT);
  });
});
