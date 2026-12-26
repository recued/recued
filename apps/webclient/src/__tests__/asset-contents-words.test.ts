/** 2026-12-25 — a part without a serial number, and a kit without one, carried their record's long ID on "Check contents". */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AssetContentsCheck, YoursMoveDestination, YoursReservationMoveResolution, YoursReservationMoveReview } from '@recued/contracts';

import { contentsFindings, equipmentList, equipmentName, equipmentTag } from '../yours/asset-contents-review.js';
import { bookedNames, moveChanges, moveDecision, moveOption, moveReceipt, moveTag } from '../yours/asset-move-view.js';

const kit = { id: 'asset-9f3c21', name: 'Camera kit', created_at: 1 };
const lens = { id: 'asset-11aa', name: 'Lens', serial_number: 'L-041' };
const batteries = [{ id: 'asset-b1', name: 'Battery' }, { id: 'asset-b2', name: 'Battery' }, { id: 'asset-b3', name: 'Battery' }];
const items = [kit, lens, ...batteries];

const plainDocument = () => {
  const doc: Record<string, unknown> = {};
  doc.createElement = () => {
    const children: unknown[] = [];
    return { ownerDocument: doc, className: '', textContent: '', dataset: {}, children, setAttribute: () => undefined, addEventListener: () => undefined,
      append: (...more: unknown[]) => children.push(...more), appendChild: (one: unknown) => { children.push(one); return one; } };
  };
  return doc as unknown as Document;
};
interface Drawn { textContent: string; children: Drawn[] }
/** Every text a page drew, in its order. */
const texts = (one: Drawn): string[] => [one.textContent, ...one.children.flatMap(texts)].filter(Boolean);

describe('what tells the things in a kit apart', () => {
  it('is the serial number, or nothing where the name does it', () => {
    expect([equipmentTag(lens, items), equipmentTag(kit, items)]).toEqual(['L-041', '']);
    expect([equipmentName(lens, items), equipmentName(kit, items)]).toEqual(['Lens · L-041', 'Camera kit']);
  });
  it('is the place in the kit for those that share a name, or a serial number', () => {
    expect(batteries.map(one => equipmentName(one, items))).toEqual(['Battery · 1 of 3', 'Battery · 2 of 3', 'Battery · 3 of 3']);
    const twin = { ...lens, id: 'asset-12bb' };
    expect([lens, twin].map(one => equipmentTag(one, [lens, twin]))).toEqual(['L-041 · 1 of 2', 'L-041 · 2 of 2']);
  });
  it('⛔ is never a record ID, in a saved check either', () => {
    const check = { id: 'check-1', checked_at: 2, kit, returned: { loan_id: 'loan-1', repair: { ...lens, created_at: 1 }, lending_paused: true },
      parts: [{ ...lens, outcome: 'found' }, { ...batteries[1]!, outcome: 'missing' }, { ...batteries[2]!, outcome: 'on_loan' }] } as AssetContentsCheck;
    const list = contentsFindings(plainDocument(), check) as unknown as { children: Array<{ textContent: string }> };
    expect(list.children.map(line => line.textContent)).toEqual(['Camera kit', 'Lens · L-041 · Found', 'Battery · 1 of 2 · Missing',
      'Battery · 2 of 2 · On loan', 'Kit lending was paused at return.', 'Repair hold · Lens · L-041']);
  });
  it('counts what is missing where nothing tells the pieces apart', () => {
    expect(equipmentList([lens, batteries[0]!, batteries[2]!])).toEqual(['Lens · L-041', '2 × Battery']);
  });
  it('⛔ is the name, with its number, on every page of moving a booking', () => {
    const at = { created_at: 1 };
    const spare = { id: 'asset-77ee', name: 'Spare kit', ...at };
    const available = { status: 'available' } as const;
    const booking = { id: 'reserve-1', revision: 3, pickup_on: '2026-10-20', due_on: '2026-10-21', borrower: { id: 'mira', name: 'Mira' }, included_parts: [{ ...lens, ...at }] };
    const choice = { asset: spare, availability: available, revision: 'r1', parts: [{ ...batteries[0]!, ...at, availability: available },
      { ...batteries[1]!, ...at, availability: { status: 'blocked', reason: 'On loan to Ana.' } }] } as YoursMoveDestination;
    const review = { source: { ...kit, ...at }, reservation: booking, today: '2026-10-01', choices: [choice], total: 1, keep_issue: 'Lens · L-041 is damaged.' } as unknown as YoursReservationMoveReview;
    const drawn = (draw: (host: HTMLElement, side: HTMLElement) => void) => {
      const [host, side] = [plainDocument().createElement('div'), plainDocument().createElement('div')];
      draw(host, side);
      return [...texts(host as unknown as Drawn), ...texts(side as unknown as Drawn)];
    };
    const pages = [
      drawn(host => { moveOption(host, choice, review.keep_issue, () => undefined); }),
      drawn(host => { moveDecision(host, { ...review, keep_issue: undefined }, choice, undefined, () => undefined); }),
      drawn((host, side) => { moveChanges(host, side, review, choice, true); }),
      drawn(host => { moveReceipt(host, { request_id: 'move:1', state: 'reserved', destination: spare, moved_revision: 2, asset: { ...kit, ...at }, reservation: booking } as unknown as YoursReservationMoveResolution); }),
    ];
    expect(pages[0]).toContain('Battery — On loan to Ana.');
    expect(pages[0]).toContain('Battery · On loan to Ana.');
    expect(pages[1]).toContain('Take L-041 with Spare kit.');
    expect(pages[1]).toContain('Battery — On loan to Ana.');
    expect(pages[2]).toContain('Reserve Spare kit, 2 × Battery for Mira.');
    expect(pages[3]).toEqual(['Reservation moved again', 'The earlier move was to Spare kit.', 'Mira · Oct 20, 2026 to Oct 21, 2026',
      'Current reservation', 'Camera kit', 'Lens', 'L-041', 'View Camera kit']);
    expect(pages.flat().filter(text => text.includes('asset-'))).toEqual([]);
  });
  it('⛔ is no record ID where things are lent, booked, moved or checked out either', () => {
    expect([lens, ...batteries].map(moveTag)).toEqual(['L-041', 'Battery', 'Battery', 'Battery']);
    expect(bookedNames([lens, ...batteries])).toBe('Lens · L-041, 3 × Battery');
    // Two records that carry one number: nothing but the ID differs.
    expect(bookedNames([{ ...lens, shared_serial: true }])).toBe('Lens · L-041 · asset-11aa');
    // No page of Yours falls back to the ID by itself, or prints the name a second time where the number stands.
    const folder = new URL('../yours/', import.meta.url);
    const files = readdirSync(folder).filter(name => name.endsWith('.ts') && !name.endsWith('.test.ts'));
    expect(files.length).toBeGreaterThan(60);
    expect(files.filter(name => /serial_number (?:\?\?|\|\||\?[^:]*:) [\w.]+\.id\b(?!\.slice)|'code', '[^']*', moveTag\(/u.test(readFileSync(new URL(name, folder), 'utf8')))).toEqual([]);
  });
});
