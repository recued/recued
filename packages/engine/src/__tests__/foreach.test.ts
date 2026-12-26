import { describe, expect, it } from 'vitest';

import { collectFormValueRefs, collectWholeFormRecordRefs, resolveDeep } from '@recued/contracts';
import { IngredientError } from '@recued/ingredients';
import type { IngredientExecutor, ExecutionContext } from '../types.js';
import { runStep, MAX_CONTEXT_BYTES } from '../step-runner.js';

const mkCtx = (override: Partial<ExecutionContext> = {}): ExecutionContext => ({
  recipe: { id: 'r', prefetch_steps: [], steps: [], output: { sidebar: [] } } as unknown as ExecutionContext['recipe'],
  stores: {
    vault: {}, config: {}, context: {}, meta: {}, step: {},
  },
  ingredientExecutor: async () => ({}),
  ...override,
});

describe('form batch analysis matches engine bindings', () => {
  const records = [
    { submission_id: 's1', values: { full_name: 'Ada', private_note: 'visitor secret' } },
    { submission_id: 's2', values: { full_name: 'Bo', private_note: 'another secret' } },
  ];
  const pending = { id: 'pending', ingredient: 'form-response-list', input: { endpoint_id: 'door' } };
  const context = () => {
    const ctx = mkCtx();
    ctx.ingredientExecutor = async (slug, input) => {
      if (slug === 'form-response-list') return { records };
      const resolved = resolveDeep(input, ctx.stores) as Record<string, unknown>;
      return { record: records.find((row) => row.submission_id === resolved.submission_id) };
    };
    return ctx;
  };
  const run = async (steps: unknown[], ctx: ExecutionContext) => {
    for (const step of steps) {
      const log = await runStep(step as Parameters<typeof runStep>[0], ctx);
      expect(log.error).toBeNull();
    }
    return ctx.stores.step as Record<string, unknown>;
  };

  it('reads named answers from real foreach envelopes and serializes only the map projection', async () => {
    const steps = [pending,
      { id: 'details', ingredient: 'form-response-get', foreach: '{{step.pending.records}}', input: { submission_id: '{{item.submission_id}}' } },
      { id: 'answered', transform: 'filter', array: '{{step.details}}', field: 'ok', operator: 'equal', value: true },
      { id: 'names', transform: 'map', array: '{{step.answered}}', expression: { full_name: '{{item.result.record.values.full_name}}' } },
      { id: 'body', transform: 'json_stringify', input: '{{step.names}}' },
    ];
    expect(collectFormValueRefs({ steps })).toEqual(['full_name']);
    expect(collectWholeFormRecordRefs({ steps })).toEqual([]);
    const stores = await run(steps, context());
    expect(JSON.parse(stores.body as string)).toEqual([{ full_name: 'Ada' }, { full_name: 'Bo' }]);
    const envelopes = stores.details as Array<{ result: { record: typeof records[number] }; item: typeof records[number] }>;
    expect(envelopes[0]?.result.record.values.private_note).toBe('visitor secret');
    expect(envelopes[0]?.item.values.private_note).toBe('visitor secret');
    expect(stores.body).not.toContain('secret');
  });

  it('resolves a nested map array against the outer item and its expression against each inner record', async () => {
    const steps = [pending,
      { id: 'groups', transform: 'default', value: [{ children: '{{step.pending.records}}' }], fallback: [] },
      { id: 'names', foreach: '{{step.groups}}', transform: 'map', array: '{{item.children}}', expression: '{{item.values.full_name}}' },
    ];
    expect(collectFormValueRefs({ steps })).toEqual(['full_name']);
    expect(collectWholeFormRecordRefs({ steps })).toEqual([]);
    const stores = await run(steps, context());
    expect(stores.names).toEqual([{ ok: true, result: ['Ada', 'Bo'], item: { children: records } }]);
  });
});

describe('step-level foreach', () => {
  /** Mock that mimics the production dispatch layer's ref resolution —
   *  real ingredient adapters receive refs already resolved by the
   *  `resolveRefs` option; we mirror that in tests. */
  const resolveInput = (ctx: ExecutionContext, input: Record<string, unknown>): Record<string, unknown> =>
    resolveDeep(input, ctx.stores) as Record<string, unknown>;

  it('iterates an array, injecting {{item.*}} into the input', async () => {
    const captured: unknown[] = [];
    const ctx = mkCtx();
    const executor: IngredientExecutor = async (_slug, input) => {
      const resolved = resolveInput(ctx, input);
      captured.push(resolved);
      return { ok: true };
    };
    ctx.ingredientExecutor = executor;
    (ctx.stores.step as Record<string, unknown>).arr = [
      { id: '1', name: 'A' },
      { id: '2', name: 'B' },
    ];

    const log = await runStep({
      id: 'write_each',
      ingredient: 'shared-write',
      input: { key: 'deal.{{item.id}}', value: '{{item.name}}' },
      foreach: '{{step.arr}}',
    } as unknown as Parameters<typeof runStep>[0], ctx);

    expect(log.error).toBeNull();
    expect(Array.isArray(log.result)).toBe(true);
    const results = log.result as { ok: boolean; result: unknown }[];
    expect(results).toHaveLength(2);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(captured).toEqual([
      { key: 'deal.1', value: 'A' },
      { key: 'deal.2', value: 'B' },
    ]);
  });

  it('prints its entry in a longer text, with a format, and in a map of its own the inner one', async () => {
    const texts = async (items: unknown[], step: Record<string, unknown>) => {
      const ctx = mkCtx();
      ctx.ingredientExecutor = async (_slug, input) => resolveInput(ctx, input).text;
      const log = await runStep({ id: 'each', foreach: items, ...step } as unknown as Parameters<typeof runStep>[0], ctx);
      return (log.result as { result: unknown }[]).map(({ result }) => result);
    };
    const write = (text: string) => ({ ingredient: 'shared-write', input: { text } });
    expect(await texts(['ada', 'bo'], write('Dear {{item}},'))).toEqual(['Dear ada,', 'Dear bo,']);
    expect(await texts([0.5, 1], write('{{item:percent}} of it'))).toEqual(['50% of it', '100% of it']);
    expect(await texts(['ada'], { transform: 'template', template: 'Dear {{item}},' })).toEqual(['Dear ada,']);
    expect(await texts([['ada', 'bo'], ['cy']], { transform: 'map', array: '{{item}}', expression: 'Dear {{item}},' }))
      .toEqual([['Dear ada,', 'Dear bo,'], ['Dear cy,']]);
    // A condition on the entry is asked for each one, not once for the step, where there is no entry and this one holds.
    expect(await texts([1, 5], { ...write('{{item}}'), skip_when: '{{item:number}} not_equal 5' })).toEqual([null, 5]);
  });

  it('continue-on-error: a failing iteration does not halt the step', async () => {
    const ctx = mkCtx();
    const executor: IngredientExecutor = async (_slug, input) => {
      const resolved = resolveInput(ctx, input);
      const key = (resolved as { key: string }).key;
      if (key === 'fail') throw new Error('boom');
      return { ok: true, key };
    };
    ctx.ingredientExecutor = executor;
    (ctx.stores.step as Record<string, unknown>).arr = [
      { key: 'ok-1' }, { key: 'fail' }, { key: 'ok-2' },
    ];

    const log = await runStep({
      id: 'iter',
      ingredient: 'shared-write',
      input: { key: '{{item.key}}', value: 1 },
      foreach: '{{step.arr}}',
    } as unknown as Parameters<typeof runStep>[0], ctx);

    const results = log.result as { ok: boolean; result?: unknown; error?: unknown }[];
    expect(results).toHaveLength(3);
    expect(results[0].ok).toBe(true);
    expect(results[1].ok).toBe(false);
    expect(results[2].ok).toBe(true);
    expect(log.error).toBeNull();
  });

  it('rejects non-array foreach targets with TRANSFORM_ERROR', async () => {
    const ctx = mkCtx();
    (ctx.stores.step as Record<string, unknown>).not_arr = { a: 1 };

    const log = await runStep({
      id: 'iter',
      ingredient: 'noop',
      input: {},
      foreach: '{{step.not_arr}}',
    } as unknown as Parameters<typeof runStep>[0], ctx);

    expect(log.error).not.toBeNull();
    expect(log.error?.code).toBe('TRANSFORM_ERROR');
  });

  it('restores any prior {{item}} binding after the loop', async () => {
    const ctx = mkCtx();
    (ctx.stores as Record<string, unknown>).item = { sentinel: 'outer' };
    (ctx.stores.step as Record<string, unknown>).arr = [{ id: 1 }, { id: 2 }];

    await runStep({
      id: 'iter',
      ingredient: 'x',
      input: {},
      foreach: '{{step.arr}}',
    } as unknown as Parameters<typeof runStep>[0], ctx);

    expect((ctx.stores as Record<string, unknown>).item).toEqual({ sentinel: 'outer' });
  });

  it('empty array yields an empty result and no iteration errors', async () => {
    const ctx = mkCtx();
    (ctx.stores.step as Record<string, unknown>).arr = [];

    const log = await runStep({
      id: 'iter',
      ingredient: 'noop',
      input: {},
      foreach: '{{step.arr}}',
    } as unknown as Parameters<typeof runStep>[0], ctx);

    expect(log.error).toBeNull();
    expect(log.result).toEqual([]);
  });

  it('item passthrough in results: ingredient foreach echoes exact source items in order', async () => {
    const ctx = mkCtx();
    const items = [
      { id: '1', name: 'A' },
      { id: '2', name: 'B' },
    ];
    const executor: IngredientExecutor = async (_slug, input) => {
      const resolved = resolveInput(ctx, input);
      return { seen: resolved.name };
    };
    ctx.ingredientExecutor = executor;
    (ctx.stores.step as Record<string, unknown>).arr = items;

    const log = await runStep({
      id: 'echo_each',
      ingredient: 'shared-write',
      input: { name: '{{item.name}}' },
      foreach: '{{step.arr}}',
    } as unknown as Parameters<typeof runStep>[0], ctx);

    expect(log.error).toBeNull();
    const results = log.result as Array<{ ok: boolean; result?: unknown; item?: unknown }>;
    expect(results).toEqual([
      { ok: true, result: { seen: 'A' }, item: items[0] },
      { ok: true, result: { seen: 'B' }, item: items[1] },
    ]);
    expect(results[0].item).toBe(items[0]);
    expect(results[1].item).toBe(items[1]);
  });

  it('item on error iterations: log.error path echoes the failing source item', async () => {
    const ctx = mkCtx();
    const items = [
      { key: 'ok' },
      { key: 'fail' },
      { key: 'after' },
    ];
    const executor: IngredientExecutor = async (_slug, input) => {
      const resolved = resolveInput(ctx, input);
      const key = (resolved as { key: string }).key;
      if (key === 'fail') throw new Error('boom');
      return { key };
    };
    ctx.ingredientExecutor = executor;
    (ctx.stores.step as Record<string, unknown>).arr = items;

    const log = await runStep({
      id: 'iter',
      ingredient: 'shared-write',
      input: { key: '{{item.key}}' },
      foreach: '{{step.arr}}',
    } as unknown as Parameters<typeof runStep>[0], ctx);

    expect(log.error).toBeNull();
    const results = log.result as Array<{ ok: boolean; result?: unknown; error?: unknown; item?: unknown }>;
    expect(results).toHaveLength(3);
    expect(results[0]).toEqual({ ok: true, result: { key: 'ok' }, item: items[0] });
    expect(results[1]).toMatchObject({
      ok: false,
      error: { code: 'NETWORK_ERROR', message: 'boom' },
      item: items[1],
    });
    expect(results[1].item).toBe(items[1]);
    expect(results[2]).toEqual({ ok: true, result: { key: 'after' }, item: items[2] });
  });

  it('item on error iterations: thrown-exception path echoes the failing source item', async () => {
    const items = [{ key: 'fail' }];
    const stepStore = new Proxy<Record<string, unknown>>({ arr: items }, {
      set(target, prop, value) {
        // Force the inner runStep catch block itself to reject, so runForeach's
        // direct catch path records the iteration error from the public surface.
        if (prop === 'iter' && value === null) throw new Error('step store rejected inner null');
        target[prop as string] = value;
        return true;
      },
    });
    const ctx = mkCtx({
      stores: {
        vault: {}, config: {}, context: {}, meta: {}, step: stepStore,
      },
    });
    ctx.ingredientExecutor = async () => {
      throw new Error('boom');
    };

    const log = await runStep({
      id: 'iter',
      ingredient: 'shared-write',
      input: { key: '{{item.key}}' },
      foreach: '{{step.arr}}',
    } as unknown as Parameters<typeof runStep>[0], ctx);

    expect(log.error).toBeNull();
    const results = log.result as Array<{ ok: boolean; error?: unknown; item?: unknown }>;
    expect(results).toEqual([
      { ok: false, error: 'step store rejected inner null', item: items[0] },
    ]);
    expect(results[0].item).toBe(items[0]);
  });

  it('Envelope idiom end-to-end: map pairs foreach source fields with ingredient results', async () => {
    const ctx = mkCtx();
    const items = [
      { key: 'first', query: 'alpha' },
      { key: 'second', query: 'beta' },
    ];
    const executor: IngredientExecutor = async (_slug, input) => {
      const resolved = resolveInput(ctx, input);
      return { value: `${resolved.query}-result` };
    };
    ctx.ingredientExecutor = executor;
    (ctx.stores.step as Record<string, unknown>).items = items;

    const foreachLog = await runStep({
      id: 'lookup_each',
      ingredient: 'search',
      input: { query: '{{item.query}}' },
      foreach: '{{step.items}}',
    } as unknown as Parameters<typeof runStep>[0], ctx);
    expect(foreachLog.error).toBeNull();
    expect(foreachLog.result).toEqual([
      { ok: true, result: { value: 'alpha-result' }, item: items[0] },
      { ok: true, result: { value: 'beta-result' }, item: items[1] },
    ]);

    const mapLog = await runStep({
      id: 'pairs',
      transform: 'map',
      array: '{{step.lookup_each}}',
      expression: {
        key: '{{item.item.key}}',
        value: '{{item.result.value}}',
      },
    } as unknown as Parameters<typeof runStep>[0], ctx);

    expect(mapLog.error).toBeNull();
    expect(mapLog.result).toEqual([
      { key: 'first', value: 'alpha-result' },
      { key: 'second', value: 'beta-result' },
    ]);
  });

  it('trackContextSize accounting: foreach result contributes to the context-size cap', async () => {
    const ctx = mkCtx();
    // Sized from the constant — see the note in step-runner.test.ts.
    const payload = 'a'.repeat(Math.ceil(MAX_CONTEXT_BYTES * 0.3));
    (ctx.stores.step as Record<string, unknown>).arr = [{ id: 'only' }];
    ctx.ingredientExecutor = async () => ({ payload });

    await expect(runStep({
      id: 'large_each',
      ingredient: 'large-read',
      input: {},
      foreach: '{{step.arr}}',
    } as unknown as Parameters<typeof runStep>[0], ctx)).rejects.toThrow(/step context is/);
  });
});

describe('a foreach reports how many items it refused', () => {
  /** ⛔⛔ Why this exists. A `foreach` is continue-on-error: a failed item lands
   *  in that item's `{ ok: false }` and the STEP returns `error: null`, so
   *  `errors[]` stays empty and `success` stays true. That is right — a partial
   *  write is not a failed run — but it made "every item refused" and "every
   *  item written" identical at every surface above the step output. Three
   *  defects shipped in one pack that way, each reporting success having written
   *  nothing. */
  const mk = async (outcomes: ReadonlyArray<'ok' | 'fail' | 'paused'>, ingredient = 'shared-write') => {
    const ctx = mkCtx();
    (ctx.stores.step as Record<string, unknown>).arr = outcomes.map((o, i) => ({ id: String(i), o }));
    ctx.ingredientExecutor = async (_slug, input) => {
      const resolved = resolveDeep(input, ctx.stores) as { o?: string };
      if (resolved.o === 'fail') throw new Error('records_invalid');
      if (resolved.o === 'paused') throw new IngredientError('MAIL_AUTOMATION_PAUSED', 'Automated email is paused.');
      return { ok: true };
    };
    return runStep({
      id: 'write_each', ingredient,
      input: { o: '{{item.o}}' }, foreach: '{{step.arr}}',
    } as unknown as Parameters<typeof runStep>[0], ctx);
  };

  it('keeps delivery misses beside the loop count and out of its entries, only for a notification', async () => {
    const answers = [{ delivered_to: [], failed: ['slack'] }, { delivered_to: ['in_app'], failed: ['slack', 'email'] }];
    for (const ingredient of ['core-notification-send', 'notification-send', 'read-report']) {
      let index = 0;
      const ctx = mkCtx({ ingredientExecutor: async () => answers[index++]! });
      const items = ['one', 'two'];
      const log = await runStep({ id: 'send', ingredient, input: {}, foreach: items } as unknown as Parameters<typeof runStep>[0], ctx);
      expect(log.foreach).toEqual({ items: 2, failed: 0 });
      expect(log.failed_channels).toEqual(ingredient === 'read-report' ? undefined : ['slack', 'email']);
      const expected = items.map((item, i) => ({ ok: true, result: answers[i], item }));
      expect(log.result).toEqual(expected);
      expect(ctx.stores.step.send).toEqual(expected);
    }
  });

  it('counts the failures alongside the total', async () => {
    expect((await mk(['ok', 'fail', 'ok', 'fail', 'fail'])).foreach)
      .toEqual({ items: 5, failed: 3 });
  });

  it('reports the TOTAL wipe-out that used to look like success', async () => {
    const log = await mk(['fail', 'fail']);
    expect(log.foreach).toEqual({ items: 2, failed: 2 });
    // …and the step itself still succeeds, which is the point: the tally is the
    // ONLY thing that distinguishes this run from one that wrote both.
    expect(log.error).toBeNull();
  });

  it('counts paused emails separately within the total failures', async () => {
    expect((await mk(['paused', 'paused'])).foreach).toEqual({ items: 2, failed: 2, mail_paused: 2 });
    expect((await mk(['paused', 'fail'])).foreach).toEqual({ items: 2, failed: 2, mail_paused: 1 });
  });

  it('counts the files a loop of file saves left unsaved, and no other loop’s failures (D-348 §8.7)', async () => {
    // `core.storage.file.save-to-folder` reaches the engine as its kernel ingredient.
    expect((await mk(['ok', 'fail', 'ok'], 'file-save-to-folder')).foreach)
      .toEqual({ items: 3, failed: 1, files_unsaved: 1 });
    expect((await mk(['fail', 'fail'], 'file-put-ref')).foreach).toEqual({ items: 2, failed: 2, files_unsaved: 2 });
    expect((await mk(['ok', 'ok'], 'file-save-to-folder')).foreach).toEqual({ items: 2, failed: 0 });
    expect((await mk(['ok', 'fail'], 'file-move')).foreach).toEqual({ items: 2, failed: 1 });
  });

  it('reports zero failures on a clean run, and a clean EMPTY one', async () => {
    // ⚠ Both numbers, not a ratio: 0 of 0 is "there was nothing to do", which is
    // a different thing from 0 of 5 — and a ratio cannot tell them apart.
    expect((await mk(['ok', 'ok'])).foreach).toEqual({ items: 2, failed: 0 });
    expect((await mk([])).foreach).toEqual({ items: 0, failed: 0 });
  });

  it('is ABSENT on a step that is not a foreach', async () => {
    // A surface tests `foreach !== undefined` to decide whether to say anything
    // at all; a `{ items: 0, failed: 0 }` on every ordinary step would make that
    // check meaningless.
    const ctx = mkCtx();
    ctx.ingredientExecutor = async () => ({ ok: true });
    const log = await runStep({
      id: 'once', ingredient: 'shared-write', input: {},
    } as unknown as Parameters<typeof runStep>[0], ctx);
    expect(log.foreach).toBeUndefined();
  });
});
