/** A recipe that names no zone gives the owner's day, whatever the server's clock (2026-12-22).
 *
 *  The server puts the owner's zone on every run (`context.server.time_zone`). Here a whole recipe runs on the real engine,
 *  on a machine in UTC and on one where the owner is: every step, every hint in its text and every row must come out the same.
 *  Then the step cache, which answers a step by what it reads: the zone has to be part of that, and so does the day. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NamespaceStores, RecipeDefinition } from '@recued/contracts';
import { createInMemoryStore, type CacheStore } from '@recued/cache';
import { createTransformContext } from '../context.js';
import { executeRecipe } from '../execute.js';
import { runRecipeRegression } from '../recipe-regression.js';
import { simulateRecipe } from '../recipe-simulation.js';

const LA = 'America/Los_Angeles';
const EVENING = '2026-12-22T03:30:00Z'; // 19:30 on the 21st in Los Angeles

const machine = process.env.TZ;
const setMachine = (zone: string | undefined): void => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
};
afterEach(() => { vi.useRealTimers(); setMachine(machine); });

const recipeOf = (steps: readonly Record<string, unknown>[]): RecipeDefinition => ({
  recipe_id: 'owner-clock', version: 1, ttl: 3600,
  metadata: { name: 'Owner clock', description: 'Prints and reads dates without naming a zone.', author: 'owner', supported_platforms: [] },
  variables: {}, prefetch_steps: [], steps: steps as never, output: { sidebar: [] },
});

/** Runs a recipe for an owner in `owner`'s zone on a server in `server`'s, and gives each step's result. */
const run = async (
  steps: readonly Record<string, unknown>[],
  { server, owner = LA, now = EVENING, config = {}, cache }: { server: string; owner?: string; now?: string; config?: Record<string, unknown>; cache?: CacheStore },
): Promise<Record<string, unknown>> => {
  setMachine(server);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
  const stores: NamespaceStores = { vault: {}, meta: {}, step: {}, config, context: { server: { available: true, time_zone: owner } } };
  const ran = await executeRecipe({
    recipe: recipeOf(steps), stores,
    ingredientExecutor: async () => { throw new Error('no operation here'); },
    ...(cache === undefined ? {} : { stepCache: { store: cache, ingredientPolicy: () => null } }),
  });
  expect(ran.steps.filter((step) => step.error), JSON.stringify(ran.steps.map((step) => step.error))).toEqual([]);
  return { ...stores.step };
};

const DAY = [
  { id: 'now_iso', transform: 'date_add', date: 'now', amount: 0, unit: 'seconds' },
  { id: 'today', transform: 'date_format', date: '{{step.now_iso}}', format: 'YYYY-MM-DD' },
  { id: 'clock', transform: 'date_format', date: '{{step.now_iso}}', format: 'HH:mm' },
  { id: 'typed', transform: 'date_parse', input: '{{config.starts}}' },
  { id: 'typed_back', transform: 'date_format', date: '{{step.typed}}', format: 'YYYY-MM-DD HH:mm' },
  { id: 'line', transform: 'template', template: 'Written {{step.now_iso:date}}, for {{config.starts:date}}, due {{config.due:date}} ({{config.due:relative}}).' },
  { id: 'rows', transform: 'map', array: [{ at: EVENING }], expression: 'Seen {{item.at:date}} here' },
  { id: 'each', foreach: [{ at: EVENING }], transform: 'date_format', date: '{{item.at}}', format: 'YYYY-MM-DD HH:mm' },
  { id: 'card', transform: 'to_summary', fields: [{ label: 'Sent', value: '{{step.now_iso:date}} at {{step.clock}}' }] },
];
const config = { starts: '2026-12-23 09:00', due: '2026-12-22' };

describe('a recipe that names no zone', () => {
  it('⛔ prints and reads the owner\'s clock on a server in UTC', async () => {
    const step = await run(DAY, { server: 'UTC', config });
    expect(step.today).toBe('2026-12-21');
    expect(step.clock).toBe('19:30');
    expect(step.typed).toBe(Date.parse('2026-12-23T17:00:00Z'));
    expect(step.typed_back).toBe('2026-12-23 09:00');
    expect(step.line).toBe('Written Dec 21, 2026, for Dec 23, 2026, due Dec 22, 2026 (tomorrow).');
    expect(step.rows).toEqual(['Seen Dec 21, 2026 here']);
    expect((step.each as { result: unknown }[])[0]!.result).toBe('2026-12-21 19:30');
    expect(JSON.stringify(step.card)).toContain('Dec 21, 2026 at 19:30');
  });

  it('⛔ comes out the same on every server', async () => {
    const own = await run(DAY, { server: LA, config });
    for (const server of ['UTC', 'Europe/Madrid', 'Asia/Tokyo']) expect(await run(DAY, { server, config }), server).toEqual(own);
  });

  it('a host that does not say whose clock it is, or names no such place, leaves the machine\'s', () => {
    const stores = (context: Record<string, unknown>): NamespaceStores => ({ vault: {}, meta: {}, step: {}, config: {}, context });
    expect(createTransformContext(stores({ server: { available: true, time_zone: LA } })).timeZone).toBe(LA);
    for (const context of [{}, { server: { available: true } }, { server: null }, { server: { time_zone: 'Nowhere/City' } }, { server: 'here' }]) {
      expect(createTransformContext(stores(context)).timeZone).toBeUndefined();
    }
  });
});

describe('the step cache', () => {
  const PRINTS = [
    { id: 'day', transform: 'date_format', date: '{{config.at}}', format: 'YYYY-MM-DD HH:mm' },
    { id: 'typed', transform: 'date_parse', input: '{{config.typed}}' },
    { id: 'line', transform: 'template', template: 'Sent {{config.at:date}}' },
  ];

  it('⛔ prints again when the owner changes their time zone', async () => {
    const cache = createInMemoryStore();
    const values = { at: EVENING, typed: '2026-12-22 09:00' };
    const before = await run(PRINTS, { server: 'UTC', owner: LA, config: values, cache });
    expect([before.day, before.line]).toEqual(['2026-12-21 19:30', 'Sent Dec 21, 2026']);
    const after = await run(PRINTS, { server: 'UTC', owner: 'Asia/Tokyo', config: values, cache });
    expect(after).toEqual({ day: '2026-12-22 12:30', typed: Date.parse('2026-12-22T00:00:00Z'), line: 'Sent Dec 22, 2026' });
    // The other way round it is the first answer again, from the cache.
    expect(await run(PRINTS, { server: 'UTC', owner: LA, config: values, cache })).toEqual(before);
  });

  it('⛔ "today" is not said again tomorrow', async () => {
    const CARD = [
      { id: 'card', transform: 'to_summary', fields: [{ label: 'Ordered', value: 'Ordered {{config.at:relative}}' }] },
      { id: 'rows', transform: 'map', array: '{{config.rows}}', expression: 'Ordered {{item.at:relative}}' },
    ];
    const cache = createInMemoryStore();
    const values = { at: EVENING, rows: [{ at: EVENING }] };
    const said = async (now: string): Promise<string> => JSON.stringify(await run(CARD, { server: 'UTC', now, config: values, cache }));
    expect((await said('2026-12-22T05:00:00Z')).match(/Ordered today/gu)).toHaveLength(2);
    // 1 am in Los Angeles, five and a half hours after the order: another day.
    expect((await said('2026-12-22T09:00:00Z')).match(/Ordered yesterday/gu)).toHaveLength(2);
  });
});

describe('a recipe tried out in Kitchen, and its saved test', () => {
  const recipe: RecipeDefinition = { ...recipeOf([
    { id: 'day', transform: 'date_format', date: '{{config.at}}', format: 'YYYY-MM-DD HH:mm' },
    { id: 'named', transform: 'date_format', date: '{{config.at}}', format: 'HH:mm', time_zone: '{{context.server.time_zone}}' },
    { id: 'up', transform: 'ternary', if: '{{context.server.available}}', then: 'yes', else: 'no' },
  ]), variables: { at: null } as never };
  const outputs = async (context: Record<string, unknown> | undefined, ownerTimeZone?: string): Promise<unknown[]> => {
    setMachine('UTC');
    const tried = await simulateRecipe(recipe, { config: { at: EVENING }, ...(context === undefined ? {} : { context }) }, undefined, ownerTimeZone);
    expect(tried.status).toBe('passed');
    return tried.steps.map((step) => step.output);
  };

  it('⛔ show the day a real run would', async () => {
    expect(await outputs(undefined, LA)).toEqual(['2026-12-21 19:30', '19:30', 'yes']);
    expect(await outputs({ server: { available: false } }, LA)).toEqual(['2026-12-21 19:30', '19:30', 'no']);
  });

  it('a zone the sample gives wins, and with neither it is the machine\'s, as before', async () => {
    expect(await outputs({ server: { available: true, time_zone: 'Asia/Tokyo' } }, LA)).toEqual(['2026-12-22 12:30', '12:30', 'yes']);
    expect(await outputs({ server: null }, LA)).toEqual(['2026-12-22 03:30', '03:30', 'no']);
    expect(await outputs(undefined)).toEqual(['2026-12-22 03:30', '03:30', 'no']);
  });

  it('⛔ a saved test runs on the same clock as the try-out it was saved from', async () => {
    setMachine('UTC');
    const suite = {
      title: 'Clock', baseline: recipe, cases: [{
        id: 'evening', name: 'An evening', sample: { config: { at: EVENING } },
        assertions: [{ kind: 'run_status' as const, expected: 'passed' as const }, { kind: 'value' as const, phase: 'sequential' as const, step_id: 'day', field: 'output' as const, path: [], expected: '2026-12-21 19:30' }],
      }],
    };
    expect(await runRecipeRegression(suite, recipe, undefined, LA)).toMatchObject({ passed: 1, failed: 0 });
    expect(await runRecipeRegression(suite, recipe)).toMatchObject({ passed: 0, failed: 1 });
  });
});
