/** A step that names a stored record reads it on every run, the step cache or not.
 *
 *  The records a step names — `{{shared.…}}`, `{{data.shared.…}}`, `{{data.memory.…}}`, a record's annotations, links and
 *  rollups — are looked up as the step runs. The cache made its key BEFORE that look-up, so the key said "nothing" for
 *  every one of them: the step kept what the record said on its first run, and each use renewed the kept answer for
 *  another day, so a workflow that runs daily never saw a change (found 2026-12-24). A forgotten memory was read on, too.
 *
 *  No shipped recipe was affected: the eleven steps that name such a record say `cache: "fresh"`. */

import { describe, expect, it, vi } from 'vitest';
import type { Annotation, Link, NamespaceStores, RecipeDefinition } from '@recued/contracts';
import { createInMemoryStore, type CacheStore } from '@recued/cache';

import { executeRecipe } from '../execute.js';
import type { SharedResolvers } from '../shared-prefetch.js';
import type { ExecutionContext, IngredientExecutor } from '../types.js';

type Step = Record<string, unknown>;

const recipeOf = (steps: Step[], early: Step[] = []): RecipeDefinition => ({
  recipe_id: 'reads-a-record',
  version: 1,
  ttl: 3600,
  metadata: { name: 'Reads a record', description: 'x', author: 'local', supported_platforms: [] },
  variables: {},
  prefetch_steps: early as never,
  steps: steps as never,
  output: { sidebar: [] },
} as unknown as RecipeDefinition);

const mkStores = (over: Partial<NamespaceStores> = {}): NamespaceStores =>
  ({ vault: {}, config: {}, context: {}, meta: {}, step: {}, ...over }) as NamespaceStores;

/** One run over a cache the runs share (null: a host without one). `seen` holds what the cache did for each step, in order. */
const runWith = (cache: CacheStore | null, resolvers: SharedResolvers, executor: IngredientExecutor = vi.fn()) =>
  async (steps: Step[], stores: NamespaceStores = mkStores(), early: Step[] = []) => {
    const seen: string[] = [];
    const ctx: ExecutionContext = {
      recipe: recipeOf(steps, early),
      stores,
      ingredientExecutor: executor,
      sharedResolvers: resolvers,
      ...(cache === null ? {} : {
        stepCache: {
          store: cache,
          ingredientPolicy: () => ({ cacheable: true, ttl_seconds: 300, category: 'data' }),
          onStatus: (status) => seen.push(status),
        },
      }),
    };
    const result = await executeRecipe(ctx);
    return { result, seen, step: ctx.stores.step as Record<string, unknown> };
  };

const annotation = (value: unknown): Annotation => ({ key: 'summary', value }) as unknown as Annotation;
const link = (target: string): Link => ({ role: 'attachment', target_id: target }) as unknown as Link;

/** Each kind of record: the reference a step writes, and a store holding `now` (null: no such record). */
const KINDS: Array<{ kind: string; ref: string; over: (now: () => string | null) => SharedResolvers }> = [
  {
    kind: 'a shared cache entry',
    ref: '{{shared.note}}',
    over: (now) => ({ shared: { lookup: async (key) => (key === 'note' ? now() : null) } }),
  },
  {
    kind: 'a shared record',
    ref: '{{data.shared.client.7.note}}',
    over: (now) => ({
      dataShared: { lookup: async (key) => (key === 'client.7' && now() !== null ? { note: now() } : null) },
    }),
  },
  {
    kind: 'a memory',
    ref: '{{data.memory.m1.summary}}',
    over: (now) => ({ dataMemory: { lookup: async (key) => (key === 'm1' && now() !== null ? { summary: now() } : null) } }),
  },
  {
    kind: 'an annotation',
    ref: '{{data.mail.m1.annotations.summary}}',
    over: (now) => ({ annotationsForRecord: async () => (now() === null ? [] : [annotation(now())]) }),
  },
  {
    kind: 'a link',
    ref: '{{data.mail.m1.links.attachment.0.target_id}}',
    over: (now) => ({ linksForRecord: async () => (now() === null ? [] : [link(now()!)]) }),
  },
  {
    kind: 'a rollup',
    ref: '{{data.contact.ada@example.test.rollups.invoice-book.owed}}',
    over: (now) => ({
      rollupsForRecord: async () => (now() === null ? [] : [{
        publisher: 'recued-core', pack_slug: 'invoice-book', value: { owed: now() }, complete: true,
      }]),
    }),
  },
];

describe('a kept step answers with what the record says now', () => {
  // A link group reached by position is deeper than the tag may sit; its role is read whole instead.
  const refOf = (kind: string, ref: string): string => (kind === 'a link' ? '{{data.mail.m1.links.attachment}}' : ref);
  const said = (kind: string, value: unknown): unknown =>
    (kind === 'a link' && Array.isArray(value) ? (value[0] as { target_id: string }).target_id : value);

  it.each(KINDS)('$kind: changed, then gone', async ({ kind, ref, over }) => {
    let now: string | null = 'first';
    const run = runWith(createInMemoryStore(), over(() => now));
    const steps = [{ id: 'read', transform: 'default', value: refOf(kind, ref), fallback: 'none' }];

    expect(said(kind, (await run(steps)).step.read)).toBe('first');
    now = 'second';
    expect(said(kind, (await run(steps)).step.read)).toBe('second');
    now = null;
    expect(said(kind, (await run(steps)).step.read)).toBe('none');
  });

  it.each(KINDS)('$kind: unchanged, it is not worked out again', async ({ kind, ref, over }) => {
    const run = runWith(createInMemoryStore(), over(() => 'same'));
    const steps = [{ id: 'read', transform: 'default', value: refOf(kind, ref), fallback: 'none' }];

    expect((await run(steps)).seen).toEqual(['miss']);
    const again = await run(steps);
    expect(again.seen).toEqual(['hit']);
    expect(said(kind, again.step.read)).toBe('same');
  });
});

/** A durable shared store the test writes to directly. */
const records = (rows: Record<string, unknown>): SharedResolvers =>
  ({ dataShared: { lookup: async (key) => rows[key] ?? null } });

describe('a kept step and its conditions', () => {
  it('a whole group of annotations is part of the key', async () => {
    let rows = [annotation('first')];
    const run = runWith(createInMemoryStore(), { annotationsForRecord: async () => rows });
    const steps = [{ id: 'read', transform: 'default', value: '{{data.mail.m1.annotations}}', fallback: null }];

    expect((await run(steps)).step.read).toEqual({ summary: 'first' });
    expect((await run(steps)).seen).toEqual(['hit']);
    rows = [annotation('second')];
    expect((await run(steps)).step.read).toEqual({ summary: 'second' });
  });

  it('skip_when sees the flag as it is now', async () => {
    const rows: Record<string, unknown> = { paused: false };
    const run = runWith(createInMemoryStore(), records(rows));
    const steps = [{ id: 'a', transform: 'default', value: 'ran', fallback: '', skip_when: '{{data.shared.paused}} equal true' }];

    expect((await run(steps)).step.a).toBe('ran');
    rows.paused = true;
    expect((await run(steps)).step.a).toBeNull();
  });

  it('stop_when sees the flag as it is now, on an answer worked out again and on a kept one', async () => {
    const rows: Record<string, unknown> = { enough: false };
    const run = runWith(createInMemoryStore(), records(rows));
    const steps = [
      { id: 'a', transform: 'default', value: 'x', fallback: '', stop_when: '{{data.shared.enough}} equal true' },
      { id: 'b', transform: 'default', value: 'ran', fallback: '' },
    ];

    expect((await run(steps)).step.b).toBe('ran');
    rows.enough = true;
    const worked_out = await run(steps);
    expect(worked_out.seen).toEqual(['miss']);
    expect('b' in worked_out.step).toBe(false);
    const kept = await run(steps);
    expect(kept.seen).toEqual(['hit']);
    expect('b' in kept.step).toBe(false);
  });

  it('cache "any" is about age: a changed record is still read', async () => {
    const rows: Record<string, unknown> = { note: 'first' };
    const run = runWith(createInMemoryStore(), records(rows));
    const steps = [{ id: 'read', cache: 'any', transform: 'default', value: '{{data.shared.note}}', fallback: '' }];

    expect((await run(steps)).step.read).toBe('first');
    rows.note = 'second';
    expect((await run(steps)).step.read).toBe('second');
  });

  it.each([
    ['a step', { id: 'read', transform: 'default', value: '{{data.shared.note}}', fallback: '' }, (v: unknown) => v],
    ['each turn of a loop', { id: 'read', foreach: '{{config.rows}}', transform: 'default', value: '{{data.shared.note}}', fallback: '' },
      (v: unknown) => (v as Array<{ result: unknown }>).map((one) => one.result).join()],
  ])('%s works on the value its key was made from, a change in between included', async (_name, step, said) => {
    // Every look-up answers with the next value: one more look-up inside a run would work on a value the key does not hold.
    const values = ['first', 'second', 'first'];
    let lookups = 0;
    const cache = createInMemoryStore();
    const run = runWith(cache, { dataShared: { lookup: async () => values[lookups++] ?? 'too many' } });
    const stores = () => mkStores({ config: { rows: [1, 2] } });

    const all = (word: string) => (step.id === 'read' && 'foreach' in step ? `${word},${word}` : word);
    expect(said((await run([step], stores())).step.read)).toBe(all('first'));
    expect(said((await run([step], stores())).step.read)).toBe(all('second'));
    const third = await run([step], stores());
    expect(third.seen).toEqual(['hit']);
    expect(said(third.step.read)).toBe(all('first'));
    expect(lookups).toBe(3);
  });

  it('a reference inside a reference is worked out every time: the key would hold neither', async () => {
    const executor = vi.fn<IngredientExecutor>(async (_slug, input) => input);
    const run = runWith(createInMemoryStore(), {}, executor);
    const names = { ada: 'Ada', bo: 'Bo' };
    const steps = [
      { id: 'name', transform: 'default', value: '{{config.names.{{config.who}}}}', fallback: 'nobody' },
      { id: 'look', ingredient: 'reader', input: { who: '{{config.names.{{config.who}}}}' } },
    ];

    expect((await run(steps, mkStores({ config: { names, who: 'ada' } }))).step.name).toBe('Ada');
    expect((await run(steps, mkStores({ config: { names, who: 'bo' } }))).step.name).toBe('Bo');
    expect(executor).toHaveBeenCalledTimes(2);
  });
});

describe.each([['with the step cache', true], ['without it', false]])('a record named anywhere in a recipe, %s', (_name, cached) => {
  const cacheOf = () => (cached ? createInMemoryStore() : null);

  it('a loop goes over a shared list', async () => {
    const run = runWith(cacheOf(), records({ clients: [{ name: 'Ada' }, { name: 'Bo' }] }));
    const { result, step } = await run([
      { id: 'names', foreach: '{{data.shared.clients}}', transform: 'uppercase', input: '{{item.name}}' },
    ]);
    expect(result.errors).toEqual([]);
    expect((step.names as Array<{ result: string }>).map((one) => one.result)).toEqual(['ADA', 'BO']);
  });

  it('a shared flag skips a whole loop, not each of its turns', async () => {
    const run = runWith(cacheOf(), records({ paused: true }));
    const { step } = await run(
      [{ id: 'loop', foreach: '{{config.rows}}', skip_when: '{{data.shared.paused}} equal true', transform: 'default', value: '{{item}}', fallback: 0 }],
      mkStores({ config: { rows: [1, 2] } }),
    );
    expect(step.loop).toBeNull();
  });

  it('an early step gets the record, in its input and in its condition', async () => {
    const executor = vi.fn<IngredientExecutor>(async (_slug, input) => input);
    const run = runWith(cacheOf(), records({ request: { word: 'hello' }, paused: true }), executor);
    const { step } = await run([], mkStores(), [
      { id: 'asked', ingredient: 'reader', input: '{{data.shared.request}}', output: {}, skip_when: '{{data.shared.request.word}} not_equal hello' },
      { id: 'held', ingredient: 'reader', input: {}, output: {}, skip_when: '{{data.shared.paused}} equal true' },
    ]);
    expect(executor.mock.calls.map(([, input]) => input)).toEqual([{ word: 'hello' }]);
    expect(step.held).toBeNull();
  });

  it('a record deleted during the run is gone for the steps after it', async () => {
    const rows: Record<string, unknown> = { 'client.7': { note: 'call back', name: 'Ada' }, 'client.8': { name: 'Bo' } };
    const run = runWith(cacheOf(), records(rows), vi.fn(async () => { delete rows['client.7']; return { ok: true }; }));
    const { step } = await run([
      { id: 'whole', transform: 'default', value: '{{data.shared.client.7}}', fallback: 'gone' },
      { id: 'other', transform: 'default', value: '{{data.shared.client.8.name}}', fallback: 'gone' },
      { id: 'remove', cache: 'fresh', ingredient: 'remover', input: {} },
      { id: 'note', transform: 'default', value: '{{data.shared.client.7.note}}', fallback: 'gone' },
      { id: 'other_after', transform: 'default', value: '{{data.shared.client.8.name}}', fallback: 'gone' },
    ]);
    expect(step.note).toBe('gone');
    expect(step.other_after).toBe('Bo');
    // What an earlier step returned stays what it returned.
    expect(step.whole).toEqual({ note: 'call back', name: 'Ada' });
  });
});
