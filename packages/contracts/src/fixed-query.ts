/** D-443 — the values a pack fixes in the query of a call (`RestExecutionBinding.static_query`), against what the caller
 *  gives. The gateway and the editor's preview both ask here, so what is previewed is what is sent. */

import type { RestExecutionBinding } from './ingredient-catalog.js';

/** Two comma-separated lists as one: the pack's first, then what the caller adds. Field names are exact, so case counts. */
const unionCsv = (own: string, given: string): string =>
  [...new Set(`${own},${given}`.split(',').map((part) => part.trim()).filter((part) => part !== ''))].join(',');

const isBlank = (value: unknown): boolean => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/** The names an action lists as its caller's to give. */
export const listedArgumentNames = (requestSchema: unknown): ReadonlySet<string> => {
  const properties = (requestSchema as { properties?: unknown } | null | undefined)?.properties;
  return new Set(properties !== null && typeof properties === 'object' ? Object.keys(properties) : []);
};

/** What is sent for each value that the pack fixes:
 *  - `merge_query`: the pack's list and what the caller adds (D-182);
 *  - a value the action also LISTS as an argument is only where it starts. The caller's goes first, but a number can only
 *    be raised: a recipe hands its "Max rows to show" over as the page size and counts what it reads, so a smaller page
 *    would hide records from it. Until 2026-12-31 the pack's own value always won, and the setting did nothing;
 *  - ⛔ anything else is the pack's: a search filter, an API version. No caller changes what a call is about. */
export const fixedQuery = (
  binding: Pick<RestExecutionBinding, 'static_query' | 'merge_query'>,
  listed: ReadonlySet<string>,
  args: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const merged = new Set(binding.merge_query ?? []);
  return Object.fromEntries(Object.entries(binding.static_query ?? {}).map(([name, own]): [string, unknown] => {
    const given = args[`query.${name}`];
    if (isBlank(given)) return [name, own];
    if (merged.has(name)) return [name, typeof given === 'string' ? unionCsv(own, given) : own];
    if (!listed.has(`query.${name}`)) return [name, own];
    const from = isBlank(own) ? Number.NaN : Number(own);
    return [name, Number.isNaN(from) || Number(given) > from ? given : own];
  }));
};
