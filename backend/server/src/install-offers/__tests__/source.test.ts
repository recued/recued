/** D-323 — the offer source `tools.search` calls: the owner's switch, the
 *  catalogue copy and what is installed, put together per search. */

import type { ChatDispatchContext } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import type { MarketplaceCatalogue, MarketplaceCatalogueSnapshot } from '../catalogue.js';
import { PACK_LIST, letSearchesReadPacks } from '../pack-list.js';
import { createInstallOfferSource } from '../source.js';

const SNAPSHOT: MarketplaceCatalogueSnapshot = {
  packs: [{ slug: 'expense-ledger', name: 'Expense Ledger', tags: ['receipts'], publisher_id: 'recued-core', publisher_certified: true }],
  recipes: [{ recipe_id: 'extract-receipt', name: 'Extract receipt fields', tags: [], publisher_id: 'recued-core', publisher_certified: true }],
  fetched_at: 0,
};

const catalogue = (
  copy: MarketplaceCatalogueSnapshot | null,
  readies: number[] = [],
): MarketplaceCatalogue => ({
  current: () => copy,
  ensureFresh: () => undefined,
  refresh: async () => undefined,
  ready: async (waitMs) => { readies.push(waitMs); return copy; },
});

const RENT: MarketplaceCatalogueSnapshot = {
  packs: [
    { slug: 'rental-book', name: 'Rental Book', tags: ['rent'], publisher_id: 'recued-core', publisher_certified: true },
    { slug: 'commitments', name: 'Commitments', tags: [], publisher_id: 'recued-core', publisher_certified: true },
  ],
  recipes: [
    { recipe_id: 'collection-sheet', name: 'Collection sheet', tags: [], publisher_id: 'recued-core', publisher_certified: true, recipe_bundle: 'recued-core/rental-book' },
    { recipe_id: 'open-items', name: 'Open items', tags: [], publisher_id: 'recued-core', publisher_certified: true, recipe_bundle: 'recued-core/commitments' },
  ],
  fetched_at: 0,
};
const sourceOver = (copy: MarketplaceCatalogueSnapshot) => createInstallOfferSource({
  catalogue: catalogue(copy),
  enabled: () => true,
  installedPackSlugs: () => new Set(),
  hasRecipe: () => false,
});

describe('the offer source', () => {
  // D-405 slice 3 — "Not now" on an offer: keyed as the row keys it, read at each search.
  it('⛔ leaves out an offer the owner said "Not now" to, and offers it again once it comes back', async () => {
    let hidden = new Set(['offer:pack:expense-ledger']);
    const source = createInstallOfferSource({
      catalogue: catalogue(SNAPSHOT),
      enabled: () => true,
      installedPackSlugs: () => new Set(),
      hasRecipe: () => false,
      hidden: (key) => hidden.has(key),
    });
    expect((await source('receipt', [])).map((offer) => offer.slug)).toEqual(['extract-receipt']);
    hidden = new Set(['offer:recipe:extract-receipt']);
    expect((await source('receipt', [])).map((offer) => offer.slug)).toEqual(['expense-ledger']);
    hidden = new Set();
    expect((await source('receipt', [])).map((offer) => offer.slug).sort()).toEqual(['expense-ledger', 'extract-receipt']);
  });

  it('offers from the catalogue, leaving out what is installed, read at each search', async () => {
    let installed = new Set<string>();
    const source = createInstallOfferSource({
      catalogue: catalogue(SNAPSHOT),
      enabled: () => true,
      installedPackSlugs: () => installed,
      hasRecipe: () => false,
    });
    expect((await source('receipt', [])).map((offer) => offer.slug).sort()).toEqual(['expense-ledger', 'extract-receipt']);
    installed = new Set(['expense-ledger']);
    expect((await source('receipt', [])).map((offer) => offer.slug)).toEqual(['extract-receipt']);
  });

  it('⛔ offers nothing, and downloads nothing, once the owner turns offers off', async () => {
    const readies: number[] = [];
    let on = false;
    const source = createInstallOfferSource({
      catalogue: catalogue(SNAPSHOT, readies),
      enabled: () => on,
      installedPackSlugs: () => new Set(),
      hasRecipe: () => false,
    });
    expect(await source('receipt', [])).toEqual([]);
    expect(readies).toEqual([]);
    on = true;
    expect(await source('receipt', [])).not.toEqual([]);
    expect(readies).toEqual([6_000]);
  });

  it('⛔ offers nothing when something it found installed holds what the request is about', async () => {
    const found = [{ name: 'recued-core/receipt-log', description: 'Log each receipt as it comes in.', tags: [] }];
    expect(await sourceOver(SNAPSHOT)('receipt', found)).toEqual([]);
  });

  it('offers when what it found installed shares only letters or minor words with the request', async () => {
    // Live, 2026-10-12: Open commitments matched "rent" inside "for the current view".
    const found = [{ name: 'recued-core/open-commitments', description: 'Open commitments for the current view.', tags: [] }];
    expect((await sourceOver(RENT)('rent collection', found)).map((offer) => offer.slug)).toEqual(['rental-book']);
  });

  it('⛔ waits for a new server\'s first download whatever the search found installed', async () => {
    // Live, 2026-10-12: the first request, about rent, found two installed
    // recipes by letters; answered without waiting, it was offered nothing.
    const readies: number[] = [];
    const source = createInstallOfferSource({
      catalogue: catalogue(RENT, readies),
      enabled: () => true,
      installedPackSlugs: () => new Set(),
      hasRecipe: () => false,
    });
    const found = [{ name: 'recued-core/open-commitments', description: 'for the current view' }];
    expect((await source('rent collection', found)).map((offer) => offer.slug)).toEqual(['rental-book']);
    expect(readies).toEqual([6_000]);
  });

  it('offers nothing without a catalogue copy', async () => {
    const source = createInstallOfferSource({
      catalogue: catalogue(null),
      enabled: () => true,
      installedPackSlugs: () => new Set(),
      hasRecipe: () => false,
    });
    expect(await source('receipt', [])).toEqual([]);
  });
});

describe('when no pack is found by the words of a search (D-419 §5.14)', () => {
  const [ONE, TWO] = PACK_LIST as [typeof PACK_LIST[number], typeof PACK_LIST[number]];
  const COPY: MarketplaceCatalogueSnapshot = {
    packs: [ONE, TWO, { slug: 'sched-uler', name: 'Visits - Sched-Uler' }].map(({ slug, name }) => ({ slug, name, tags: [], publisher_id: 'recued-core', publisher_certified: true })),
    recipes: [
      { recipe_id: 'zzz-first', name: 'The first of them', tags: [], publisher_id: 'recued-core', publisher_certified: true, recipe_bundle: `recued-core/${ONE.slug}` },
      { recipe_id: 'zzz-here', name: 'One that is here', tags: [], publisher_id: 'recued-core', publisher_certified: true, recipe_bundle: `recued-core/${ONE.slug}` },
    ],
    fetched_at: 0,
  };
  const ASKED = 'zzyzx quux'; const HAS = [{ name: 'recued/other', description: 'Does something else', tags: [] }];
  /** A search in a turn whose model names `packs`; what it was asked is kept. */
  const searching = async (packs: readonly string[], over: Partial<Parameters<typeof createInstallOfferSource>[0]> = {}, query = ASKED) => {
    const asked: string[] = []; const turn_state = new Map<string, unknown>();
    letSearchesReadPacks(turn_state, async (_instruction, words) => { asked.push(words); return { packs }; }, 'Remind me before it is too late');
    const source = createInstallOfferSource({ catalogue: catalogue(COPY), enabled: () => true, installedPackSlugs: () => new Set(), hasRecipe: (id) => id === 'zzz-here', ...over });
    return { offers: await source(query, HAS, { channel: 'internal_function_call', turn_state } as unknown as ChatDispatchContext), asked };
  };

  it('⛔ the ones the turn\'s model names from the list are offered, as the marketplace has them', async () => {
    const { offers, asked } = await searching([ONE.name, TWO.name]);
    expect(offers).toEqual([{ kind: 'pack', slug: ONE.slug, name: ONE.name, publisher: 'recued-core', recipes: ['The first of them'] }, { kind: 'pack', slug: TWO.slug, name: TWO.name, publisher: 'recued-core', recipes: [] }]);
    expect(asked).toEqual([['What they want: Remind me before it is too late', `What was looked for: ${ASKED}`, 'What they have already:', '- recued/other: Does something else'].join('\n')]);
  });

  it('⛔ an app they named, by the pack that connects it', async () => {
    expect((await searching(['Sched-Uler'], {}, `${ASKED} sched uler`)).offers).toEqual([{ kind: 'pack', slug: 'sched-uler', name: 'Visits - Sched-Uler', publisher: 'recued-core', recipes: [] }]);
    expect((await searching(['Sched-Uler'])).offers).toEqual([]);
  });

  it('⛔ not one they have, one the marketplace no longer lists or one of a publisher nobody checked, nor one they said "Not now" to or were offered before', async () => {
    expect((await searching([ONE.name, TWO.name], { installedPackSlugs: () => new Set([ONE.slug]) })).offers.map((offer) => offer.slug)).toEqual([TWO.slug]);
    const [first, second] = COPY.packs as [typeof COPY.packs[number], typeof COPY.packs[number]];
    expect((await searching([ONE.name, TWO.name], { catalogue: catalogue({ ...COPY, packs: [second] }) })).offers.map((offer) => offer.slug)).toEqual([TWO.slug]);
    expect((await searching([ONE.name, TWO.name], { catalogue: catalogue({ ...COPY, packs: [{ ...first, publisher_certified: false }, second] }) })).offers.map((offer) => offer.slug)).toEqual([TWO.slug]);
    expect((await searching([ONE.name, TWO.name], { hidden: (key) => key === `offer:pack:${ONE.slug}` })).offers.map((offer) => offer.slug)).toEqual([TWO.slug]);
    expect((await searching([ONE.name, TWO.name], { carried: async () => new Set([`offer:pack:${TWO.slug}`]) })).offers.map((offer) => offer.slug)).toEqual([ONE.slug]);
    expect((await searching([])).offers).toEqual([]);
  });

  it('⛔ the list is not read when the words found one, when something installed does it, when they want no offers, or outside a turn', async () => {
    const byWords = await searching([TWO.name], {}, ONE.name); expect(byWords.offers.map((offer) => offer.slug)).toContain(ONE.slug); expect(byWords.asked).toEqual([]);
    expect((await searching([ONE.name], { enabled: () => false })).asked).toEqual([]);
    expect((await searching([ONE.name], { catalogue: catalogue(null) })).asked).toEqual([]);
    const source = createInstallOfferSource({ catalogue: catalogue(COPY), enabled: () => true, installedPackSlugs: () => new Set(), hasRecipe: () => false });
    expect(await source(ASKED, HAS)).toEqual([]);
    expect(await source(ASKED, HAS, { channel: 'internal_function_call' } as unknown as ChatDispatchContext)).toEqual([]);
    let read = 0; const turn_state = new Map<string, unknown>(); letSearchesReadPacks(turn_state, async () => { read += 1; return { packs: [] }; }, ASKED);
    const ctx = { channel: 'internal_function_call', turn_state } as unknown as ChatDispatchContext;
    await source(ASKED, [{ name: 'recued/quux', description: `Does the ${ASKED}`, tags: [] }], ctx); expect(read).toBe(0);
    await source(ASKED, HAS, ctx); expect(read).toBe(1);
  });
});
