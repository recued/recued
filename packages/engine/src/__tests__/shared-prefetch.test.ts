import { describe, expect, it, vi } from 'vitest';

import { resolveValue, type NamespaceStores, type RecipeStep } from '@recued/contracts';

import { prefetchSharedRefs, type SharedKeyResolver, type SharedResolvers } from '../shared-prefetch.js';

const mkResolver = (entries: Record<string, unknown>): SharedKeyResolver => ({
  async lookup(key: string) {
    return key in entries ? entries[key] : null;
  },
});

const mkStores = (overrides: Partial<NamespaceStores> = {}): NamespaceStores => ({
  vault: {},
  config: {},
  context: {},
  meta: {},
  step: {},
  ...overrides,
});

describe('prefetchSharedRefs', () => {
  it('populates stores.shared with exact-key hits', async () => {
    const stores = mkStores();
    const step: RecipeStep = {
      id: 's',
      ingredient: 'noop',
      input: { value: '{{shared.counter}}' },
    } as RecipeStep;
    await prefetchSharedRefs(step, stores, {
      shared: mkResolver({ counter: 42 }),
    });
    expect(resolveValue('{{shared.counter}}', stores)).toBe(42);
  });

  it('longest-match resolves flat-leaf storage', async () => {
    const stores = mkStores();
    const step: RecipeStep = {
      id: 's',
      ingredient: 'noop',
      input: { stage: '{{shared.deal.123.stage}}' },
    } as RecipeStep;
    await prefetchSharedRefs(step, stores, {
      shared: mkResolver({ 'deal.123.stage': 'closed_won' }),
    });
    expect(resolveValue('{{shared.deal.123.stage}}', stores)).toBe('closed_won');
  });

  it('longest-match walks into blob storage', async () => {
    const stores = mkStores();
    const step: RecipeStep = {
      id: 's',
      ingredient: 'noop',
      input: { stage: '{{shared.deal.123.stage}}' },
    } as RecipeStep;
    await prefetchSharedRefs(step, stores, {
      shared: mkResolver({ 'deal.123': { stage: 'open', amount: 9000 } }),
    });
    expect(resolveValue('{{shared.deal.123.stage}}', stores)).toBe('open');
    expect(resolveValue('{{shared.deal.123.amount}}', stores)).toBe(9000);
  });

  it('skips prototype-sensitive shared path segments', async () => {
    const stores = mkStores();
    const lookup = vi.fn().mockImplementation(async (key: string) => {
      if (key === 'safe') return 'kept';
      return { polluted: true };
    });
    const step: RecipeStep = {
      id: 's',
      ingredient: 'noop',
      input: {
        safe: '{{shared.safe}}',
        unsafe: '{{shared.constructor.polluted}}',
      },
    } as RecipeStep;
    await prefetchSharedRefs(step, stores, {
      shared: { lookup },
    });
    expect(resolveValue('{{shared.safe}}', stores)).toBe('kept');
    expect(resolveValue('{{shared.constructor.polluted}}', stores)).toBeUndefined();
    expect(lookup).not.toHaveBeenCalledWith('constructor.polluted');
    expect(lookup).not.toHaveBeenCalledWith('constructor');
  });

  it('populates stores.data.shared for data.shared.* refs', async () => {
    const stores = mkStores();
    const step: RecipeStep = {
      id: 's',
      ingredient: 'noop',
      input: { dv: '{{data.shared.deal.123.value}}' },
    } as RecipeStep;
    await prefetchSharedRefs(step, stores, {
      dataShared: mkResolver({ 'deal.123': { value: 5000 } }),
    });
    expect(resolveValue('{{data.shared.deal.123.value}}', stores)).toBe(5000);
  });

  it('falls back across shorter prefixes when a longer key is missing', async () => {
    const stores = mkStores();
    const step: RecipeStep = {
      id: 's',
      ingredient: 'noop',
      input: { x: '{{shared.a.b.c}}' },
    } as RecipeStep;
    const lookup = vi.fn().mockImplementation(async (key: string) => {
      if (key === 'a.b.c') return null;
      if (key === 'a.b') return null;
      if (key === 'a') return { b: { c: 'got-it' } };
      return null;
    });
    await prefetchSharedRefs(step, stores, { shared: { lookup } });
    expect(lookup).toHaveBeenCalledWith('a.b.c');
    expect(lookup).toHaveBeenCalledWith('a.b');
    expect(lookup).toHaveBeenCalledWith('a');
    expect(resolveValue('{{shared.a.b.c}}', stores)).toBe('got-it');
  });

  it('no-ops when neither resolver is configured', async () => {
    const stores = mkStores();
    const step: RecipeStep = {
      id: 's',
      ingredient: 'noop',
      input: { v: '{{shared.whatever}}' },
    } as RecipeStep;
    await prefetchSharedRefs(step, stores, {});
    expect(stores.shared).toBeUndefined();
  });

  it('leaves shared store undefined on full miss', async () => {
    const stores = mkStores();
    const step: RecipeStep = {
      id: 's',
      ingredient: 'noop',
      input: { v: '{{shared.missing}}' },
    } as RecipeStep;
    await prefetchSharedRefs(step, stores, {
      shared: mkResolver({}),
    });
    // No key matched — store stays empty (but may be initialized).
    expect(resolveValue('{{shared.missing}}', stores)).toBeUndefined();
  });
});

describe('prefetchSharedRefs — a record that changed since an earlier step of the run', () => {
  const step = (...values: string[]): RecipeStep => ({ id: 's', ingredient: 'noop', input: { values } }) as unknown as RecipeStep;

  it.each([
    ['shared', '{{shared.client.7.note}}', (r: SharedKeyResolver) => ({ shared: r })],
    ['data.shared', '{{data.shared.client.7.note}}', (r: SharedKeyResolver) => ({ dataShared: r })],
    ['data.memory', '{{data.memory.client.7.note}}', (r: SharedKeyResolver) => ({ dataMemory: r })],
  ])('%s: deleted, it reads as nothing', async (_namespace, ref, wire) => {
    const stores = mkStores();
    const rows: Record<string, unknown> = { 'client.7': { note: 'call back' } };
    const resolvers = wire(mkResolver(rows));
    await prefetchSharedRefs(step(ref), stores, resolvers);
    expect(resolveValue(ref, stores)).toBe('call back');

    delete rows['client.7'];
    await prefetchSharedRefs(step(ref), stores, resolvers);
    expect(resolveValue(ref, stores)).toBeUndefined();
  });

  it.each([
    ['annotations', '{{data.mail.m1.annotations.summary}}', { annotationsForRecord: () => [{ key: 'summary', value: 'was' }] }],
    ['links', '{{data.mail.m1.links.attachment}}', { linksForRecord: () => [{ role: 'attachment' }] }],
    ['inbound_links', '{{data.mail.m1.inbound_links.attachment}}', { linksForRecord: () => [{ role: 'attachment' }] }],
    ['rollups', '{{data.contact.ada@example.test.rollups.invoice-book.owed}}',
      { rollupsForRecord: () => [{ publisher: 'p', pack_slug: 'invoice-book', value: { owed: 5 }, complete: true }] }],
  ])('%s: one that cannot be read any more reads as nothing', async (_group, ref, read) => {
    const stores = mkStores();
    let broken = false;
    const [name, rows] = Object.entries(read)[0]!;
    const resolvers = { [name]: async () => { if (broken) throw new Error('unreadable'); return rows(); } } as unknown as SharedResolvers;
    await prefetchSharedRefs(step(ref), stores, resolvers);
    expect(resolveValue(ref, stores)).toBeDefined();
    broken = true;
    await expect(prefetchSharedRefs(step(ref), stores, resolvers)).rejects.toThrow('unreadable');
    expect(resolveValue(ref, stores)).toBeUndefined();
  });

  it('leaves the object an earlier step holds as it was, a list included', async () => {
    const stores = mkStores();
    const client = { tags: ['new', 'vip'], name: 'Ada' };
    const rows: Record<string, unknown> = { client };
    const resolvers = { dataShared: mkResolver(rows) };
    await prefetchSharedRefs(step('{{data.shared.client}}'), stores, resolvers);
    expect(resolveValue('{{data.shared.client}}', stores)).toBe(client);

    delete rows.client;
    await prefetchSharedRefs(step('{{data.shared.client.tags.0}}'), stores, resolvers);
    expect(resolveValue('{{data.shared.client.tags.0}}', stores)).toBeUndefined();
    expect(client).toEqual({ tags: ['new', 'vip'], name: 'Ada' });
  });

  it('a name that is no record takes nothing from a record under it in the same step', async () => {
    const stores = mkStores();
    const resolvers = { dataShared: mkResolver({ 'client.7': { note: 'call back' } }) };
    // `client` alone is looked up once, `client.7.note` twice: the miss is in before the hit, and after it, too.
    for (const refs of [['{{data.shared.client}}', '{{data.shared.client.7.note}}'], ['{{data.shared.client.7.note}}', '{{data.shared.client}}']]) {
      await prefetchSharedRefs(step(...refs), stores, resolvers);
      expect(resolveValue('{{data.shared.client.7.note}}', stores)).toBe('call back');
    }
  });

  it('one that cannot be read reads as nothing, and the others are in before the step goes on', async () => {
    const stores = mkStores();
    let broken = false;
    const resolvers = {
      dataShared: {
        lookup: async (key: string) => {
          if (key === 'a' && broken) throw new Error('unreadable');
          if (key === 'b') await new Promise<void>((done) => { setTimeout(done, 5); });
          return `${key} ${broken ? 2 : 1}`;
        },
      },
    };
    await prefetchSharedRefs(step('{{data.shared.a}}', '{{data.shared.b}}'), stores, resolvers);
    broken = true;
    await expect(prefetchSharedRefs(step('{{data.shared.a}}', '{{data.shared.b}}'), stores, resolvers)).rejects.toThrow('unreadable');
    expect(resolveValue('{{data.shared.a}}', stores)).toBeUndefined();
    expect(resolveValue('{{data.shared.b}}', stores)).toBe('b 2');
  });
});
