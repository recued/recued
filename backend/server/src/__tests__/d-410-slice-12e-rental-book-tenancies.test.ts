// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-slice-12e-rental-book-tenancies-shipped.test.ts so the other tests can ship.
import { describe, expect, it } from 'vitest';

import { RENTAL_BOOK_CURRENCY_KEY, RENTAL_BOOK_OWNER, rentalBookTenancies } from '../ai-automation/tenant-requests.js';

const SAM = 'sam.lee@mail.example';
const TODAY = '2026-12-01';

describe('D-410 slice 12e, its fourth part — the live tenancies rent is chased on', () => {
  it('a book holding more than 50 pages of 200 contracts reads as null: nothing is decided on part of it', async () => {
    let asked = 0;
    const tenancies = rentalBookTenancies({
      getNamespaceState: () => ({ state: 'ready' }) as never,
      ownerSearch: () => {
        asked += 1;
        return { records: [{ id: `rec_${String(asked)}`, status: 'active' }], next_cursor: `c${String(asked)}` } as never;
      },
      ownerGet: () => null,
    });
    expect(await tenancies.live(TODAY)).toBeNull();
  });
});

// 2026-12-24 — "Set the currency" keeps one currency for the whole pack, in a shared record of its own.
describe('the currency Rental Book keeps, said with each tenancy', () => {
  const read = (kept: () => Promise<unknown>) => rentalBookTenancies({
    getNamespaceState: () => ({ state: 'ready' }) as never,
    ownerSearch: () => ({ records: [] }) as never,
    ownerGet: (_owner, entity) => (entity === 'rental_contract' ? { id: 'rec_1', rent: '850', status: 'active' } : null) as never,
  }, kept).tenancy('rec_1', TODAY);

  it('as it is now, read each time; none while it is not set, or is no currency\'s three letters', async () => {
    let kept: unknown;
    const now = () => read(() => Promise.resolve(kept));
    expect(await now()).not.toHaveProperty('currency');
    kept = 'GBP';
    expect(await now()).toMatchObject({ rent: '850', currency: 'GBP' });
    kept = ' eur ';
    expect(await now()).toMatchObject({ currency: 'EUR' });
    for (const none of ['', 'pounds', '£', 850, null, { code: 'GBP' }]) {
      kept = none;
      expect(await now(), JSON.stringify(none)).not.toHaveProperty('currency');
    }
  });

  it('one that cannot be read: the tenancy is not read, so nothing is said without the currency it has', async () => {
    await expect(read(() => Promise.reject(new Error('locked')))).rejects.toThrow('locked');
  });

  it('is the record the pack\'s own workflows write and read', () => {
    expect(RENTAL_BOOK_CURRENCY_KEY).toBe('recipe.recued-core_rental-book.state.currency');
  });
});

describe('D-410 slice 12e, its second part — Rental Book not there to read', () => {
  it('its fifth part — a state that cannot be read at all is not ready to read: nothing throws to the form', () => {
    expect(rentalBookTenancies({
      getNamespaceState: () => { throw new Error('locked'); },
      ownerSearch: () => { throw new Error('not read'); },
      ownerGet: () => { throw new Error('not read'); },
    }).state()).toBe('not_ready');
  });

  it('never installed, likewise none', async () => {
    const tenancies = rentalBookTenancies({
      getNamespaceState: () => null,
      ownerSearch: () => { throw new Error('not read'); },
      ownerGet: () => { throw new Error('not read'); },
    });
    expect(tenancies.state()).toBe('not_installed');
    expect(await tenancies.contractOf(SAM, TODAY)).toBeNull();
    expect(await tenancies.tenancy('rec_1', TODAY)).toBeNull();
    expect(await tenancies.live(TODAY)).toEqual([]);
  });

  it('a search finding more than 50 pages of 200 decides nothing: no tenant found from part of the book', async () => {
    const asked: Array<string | undefined> = [];
    const tenancies = rentalBookTenancies({
      getNamespaceState: () => ({ state: 'ready' }) as never,
      ownerSearch: (input) => {
        expect(input).toMatchObject({ owner: RENTAL_BOOK_OWNER, entity: 'customer', limit: 200, include_orphaned: false });
        asked.push(input.cursor);
        return { records: [{ id: `rec_${String(asked.length)}`, email: SAM }], next_cursor: `c${String(asked.length)}` } as never;
      },
      ownerGet: () => null,
    });
    expect(await tenancies.contractOf(SAM, TODAY)).toBeNull();
    expect(asked).toHaveLength(50);
  });
});
