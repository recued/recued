/** D-325 — the page of a lent thing says when it is due back in the words of the On loan list, "Overdue" once its day
 *  has passed. The list is sent that state; the page is sent the date alone and the server's own day. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AssetInventoryCount, YoursReturnDateResolution } from '@recued/contracts';
import { countView } from '../yours/asset-inventory-views.js';
import { dateReceipt } from '../yours/asset-return-date-view.js';
import { loanDueWords } from '../yours/bootstrap-yours-route.js';
import { returnDateWords, yoursCalendarDate } from '../yours/yours-dates.js';

const due_on = '2027-01-03';
const date = yoursCalendarDate(due_on);

describe('when a lent thing is due back', () => {
  it.each([
    ['the day before', '2027-01-02', 'upcoming', `Due back ${date}`],
    ['on the day', '2027-01-03', 'today', `Due today ${date}`],
    ['the day after', '2027-01-04', 'overdue', `Overdue ${date}`],
  ] as const)('reads the same on its page and in the list, %s', (_, today, due_state, words) => {
    expect(returnDateWords(due_on, today)).toBe(words);
    expect(loanDueWords({ due_on, due_state })).toBe(words);
  });

  it('gives the date alone when an older server sends no day', () => {
    expect(returnDateWords(due_on, undefined)).toBe(`Due back ${date}`);
  });

  it('is written that way on the page, for its own loan and for the kit it left with', () => {
    const route = readFileSync(new URL('../yours/bootstrap-yours-route.ts', import.meta.url), 'utf8');
    expect(route).toContain('const serverDay = (): string | undefined => snapshot?.asset_lending_availability?.today ?? snapshot?.asset_loans?.reservations?.today;');
    expect(route).toContain('const lendingDay = serverDay();');
    expect(route).toContain("el('p', returnDateWords(current.due_on, lendingDay), lending)");
    expect(route).toContain('`On loan with ${hold.kit_name}${hold.due_on ? ` · ${returnDateWords(hold.due_on, lendingDay)}` : \'\'}`');
  });

  // 2026-12-25 — a stocktake, a kit's contents, a pause and a changed date still said "Due back" after the day.
  it('reads the same in a stocktake: at the start by that day, now by today, and in a finished one by the day it was finished', () => {
    const state = { status: 'lent' as const, loan: { id: 'loan', borrower: 'Ana', due_on } };
    const count = (days: AssetInventoryCount['days'], finished_at: number | null = null): string => countView({ id: 'count', title: 'Shed', started_at: 1, finished_at,
      asset_count: 1, version: 1, review_revision: 'r', ...(days && { days }), items: [{ asset_id: 'mic', asset_created_at: 1, name: 'Microphone',
        finding: null, checked_at: null, at_start: state, current: state, changed: true, custody_changed: true }] }, false, new Set(), '');
    const open = count({ at_start: '2027-01-02', current: '2027-01-04' });
    expect(open).toContain(`<small>At start</small><strong>On loan to Ana · Due back ${date}</strong>`);
    expect(open).toContain(`<small>Now</small><strong>On loan to Ana · Overdue ${date}</strong>`);
    expect(count({ at_start: '2027-01-02', current: '2027-01-04' }, 2)).toContain(`<small>At finish</small><strong>On loan to Ana · Overdue ${date}</strong>`);
    expect(count(undefined)).toContain(`On loan to Ana · Due back ${date}`);
  });

  it('reads the same after its date was changed to a day that has passed', () => {
    const saved = { state: 'saved', current_due_on: due_on } as YoursReturnDateResolution;
    expect(dateReceipt(saved, 'Return date updated.', '2027-01-04')).toBe(`Return date updated. Overdue ${date}.`);
    expect(dateReceipt(saved, 'Return date updated.', '2027-01-02')).toBe(`Return date updated. Due back ${date}.`);
  });

  it('is given the server\'s day by the page wherever it is written', () => {
    const route = readFileSync(new URL('../yours/bootstrap-yours-route.ts', import.meta.url), 'utf8');
    for (const handed of ['mountAssetContentsCheck({ ...value, today: serverDay(),', 'asset, checkId, today: serverDay(),', 'result.message, serverDay())']) expect(route).toContain(handed);
    // Every other "Due back" with a date is a day still to come, a closed loan's, or the name of a field.
    const said = (file: string) => readFileSync(new URL(`../yours/${file}`, import.meta.url), 'utf8').match(/Due back \$\{|Due back ' \+|due back \$\{/gu)?.length ?? 0;
    expect(['asset-block-view.ts', 'asset-contents-check.ts', 'asset-inventory-views.ts', 'asset-lending-pause.ts', 'asset-return-date-view.ts'].map(said)).toEqual([0, 0, 0, 0, 0]);
  });
});
