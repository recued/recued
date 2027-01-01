/** D-437 §4.1 — a list can be read in parts, each from where the one before it stopped: whole pages, every record once, and
 *  never an end that the vendor did not say. The vendor is made up; it pages in each way a pack can declare. */

import { createInMemoryStore } from '@recued/cache';
import type {
  ConnectionOperationProfile, GatewayCallAudit, IngredientManifest, OperationPaginationSpec, PaginationStyle, RecipeDefinition, StepOptions,
} from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { runCatalogOperation } from '../catalog-gateway.js';
import { executeRecipe } from '../execute.js';
import type { ExecutionContext, ListPositionHost } from '../types.js';

type Input = Record<string, unknown>;
interface Way {
  pagination?: OperationPaginationSpec;
  legacy?: PaginationStyle;
  graphql?: true;
  post?: true;
  /** Nothing but an empty page says that the list is over. */
  endsEmpty?: true;
  /** The first record the request asks for, counted from 0. */
  from: (input: Input) => number;
  /** The answer with these records, and the place of the next one while there is more. */
  answer: (items: Array<{ id: string }>, next: number | null) => unknown;
}

const PAGE = 10;
const OP = 'item.search';
const size = (placement: 'query' | 'body' = 'query') => ({ placement, param: 'limit', value: PAGE });
const pathOf = (input: Input): number => Number(/skip=(\d+)/.exec(String(input.path))?.[1] ?? 0);

/** Records with an ID of their own, from 101 on. */
const numbered = (items: Array<{ id: string }>) => items.map(({ id }) => ({ id, ids: { own: Number(id.slice(1)) + 101 } }));

const WAYS: Record<string, Way> = {
  'a token': {
    pagination: { style: 'query_token', page_size: size(), token_from: 'next', token_to: { placement: 'query', param: 'token' } },
    from: (input) => Number(String(input['query.token'] ?? 't0').slice(1)),
    answer: (items, next) => ({ result: { items, ...(next === null ? {} : { next: `t${next}` }) } }),
  },
  'the last record': {
    pagination: {
      style: 'body_cursor', page_size: size('body'), next_when: { path: 'has_more', equals: true },
      cursor_from: { path: 'items', select: 'last', field: 'id' }, cursor_to: { placement: 'body', param: 'after' },
    },
    from: (input) => (input['body.after'] === undefined ? 0 : Number(String(input['body.after']).slice(1)) + 1),
    answer: (items, next) => ({ result: { items, has_more: next !== null } }),
  },
  'a link with a token in it': {
    pagination: {
      style: 'query_token_link', page_size: size(), link_from: 'next', query_param: 'token', token_to: { placement: 'query', param: 'token' },
    },
    from: (input) => Number(input['query.token'] ?? 0),
    answer: (items, next) => ({ result: { items, next: next === null ? null : `https://vendor.example/items?token=${next}` } }),
  },
  'a page number': {
    endsEmpty: true,
    pagination: { style: 'offset', page_size: size(), param: { placement: 'query', param: 'page' }, start: 1, increment: 'page' },
    from: (input) => (Number(input['query.page']) - 1) * PAGE,
    answer: (items) => ({ result: { items } }),
  },
  'a count of records': {
    endsEmpty: true,
    pagination: { style: 'offset', page_size: size(), param: { placement: 'query', param: 'skip' }, start: 0, increment: 'by_page_size' },
    from: (input) => Number(input['query.skip']),
    answer: (items) => ({ result: { items } }),
  },
  'an address in the answer': {
    pagination: { style: 'next_path', page_size: size(), path: 'next' },
    from: pathOf,
    answer: (items, next) => ({ result: { items, ...(next === null ? {} : { next: `https://vendor.example/items?skip=${next}` }) } }),
  },
  'an address in a header': {
    pagination: { style: 'link_header', page_size: size() },
    from: pathOf,
    answer: (items, next) => ({
      result: { items }, headers: next === null ? {} : { link: `<https://vendor.example/items?skip=${next}>; rel="next"` },
    }),
  },
  GraphQL: {
    pagination: { style: 'graphql_relay', page_size: { variable: 'first', value: PAGE }, page_info_path: 'data.pageInfo', cursor_variable: 'after' },
    graphql: true,
    from: (input) => Number((input['body.variables'] as Input | undefined)?.after ?? 0),
    answer: (items, next) => ({ result: { data: { pageInfo: { hasNextPage: next !== null, endCursor: next === null ? null : String(next) } }, items } }),
  },
  'the last ID': {
    endsEmpty: true,
    pagination: {
      style: 'last_id', page_size: size(), id_from: 'ids.own', after: { placement: 'query', param: 'where', value: 'Id > {id}' },
    },
    from: (input) => (input['query.where'] === undefined ? 0 : Number(/^Id > (\d+)$/.exec(String(input['query.where']))![1]) - 100),
    answer: (items) => ({ result: { items: numbered(items) } }),
  },
  'the last ID, in GraphQL': {
    pagination: {
      style: 'last_id', id_from: 'ids.own', after: { placement: 'variable', param: 'query', value: 'id:>{id}' },
      done_when: { path: 'data.pageInfo.hasNextPage', equals: false },
    },
    graphql: true,
    from: (input) => {
      const { query, ...others } = input['body.variables'] as Input;
      expect(others).toEqual({ 'query.owner': 'me' });
      return query === undefined ? 0 : Number(/^id:>(\d+)$/.exec(String(query))![1]) - 100;
    },
    answer: (items, next) => ({ result: { data: { pageInfo: { hasNextPage: next !== null } }, items: numbered(items) } }),
  },
  // It counts through a search, and ends it at 10,000.
  'a HubSpot search': {
    legacy: 'hubspot_after', post: true,
    from: (input) => {
      expect(input).toMatchObject({ 'body.limit': 200, 'body.sorts': [{ propertyName: 'hs_object_id', direction: 'ASCENDING' }] });
      expect(input).not.toHaveProperty(['body.after']);
      const after = ((input['body.filterGroups'] ?? []) as Array<{ filters: Input[] }>).map(({ filters }) =>
        filters.filter(({ propertyName, operator }) => propertyName === 'hs_object_id' && operator === 'GT').map(({ value }) => value));
      return after.length === 0 ? 0 : Number(after[0]![0]) - 100;
    },
    answer: (items, next) => ({
      result: { items: items.map(({ id }) => ({ id: String(Number(id.slice(1)) + 101), name: id })), ...(next === null ? {} : { paging: { next: { after: String(next) } } }) },
    }),
  },
  HubSpot: {
    legacy: 'hubspot_after',
    from: (input) => Number(input['query.after'] ?? 0),
    answer: (items, next) => ({ result: { items, ...(next === null ? {} : { paging: { next: { after: String(next) } } }) } }),
  },
  Salesforce: {
    legacy: 'soql_query_locator',
    from: (input) => Number(/\/query\/(\d+)/.exec(String(input.path))?.[1] ?? 0),
    answer: (items, next) => ({ result: { items, done: next === null, ...(next === null ? {} : { nextRecordsUrl: `/services/data/v60.0/query/${next}` }) } }),
  },
  Pipedrive: {
    legacy: 'pipedrive_cursor',
    from: (input) => Number(input['query.cursor'] ?? 0),
    answer: (items, next) => ({ result: { items, additional_data: { next_cursor: next === null ? null : String(next) } } }),
  },
};

/** What the host keeps in the tests: the place itself, unless a test brings a host of its own. */
const AS_IT_IS: ListPositionHost = { keep: (place) => place, open: (place) => place };

const vendor = (way: Way, total: number, options: {
  answer?: (input: Input, asked: number) => unknown;
  positions?: ListPositionHost | null;
  risk?: 'admin';
  page?: number;
} = {}) => {
  const page = options.page ?? PAGE;
  const catalog = {
    slug: 'made-up', version: 1,
    operations: { [OP]: {
      operation_id: `test/made-up.${OP}`, risk_tier: 'read', approval: 'never', result_path: 'items',
      ...(way.pagination === undefined ? {} : { pagination: way.pagination }),
    } },
    surfaces: { api: {
      default_base_url: 'https://vendor.example',
      ...(way.legacy === undefined ? {} : { pagination_style: way.legacy }),
      executes: { [OP]: way.graphql
        ? { kind: 'graphql', operation_type: 'query', endpoint_path: '/graphql', query: 'query Items { items { id } }' }
        : { kind: 'rest', method: way.post ? 'POST' : 'GET', path_template: '/items' } },
    } },
  } as unknown as IngredientManifest;
  const asked: Input[] = [];
  const audits: GatewayCallAudit[] = [];
  const ctx = {
    recipe: { recipe_id: 'r1' }, stores: {},
    ingredientExecutor: async (_slug: string, input: Input) => {
      asked.push({ ...input });
      if (options.answer) return options.answer(input, asked.length);
      const from = way.from(input);
      const items = Array.from({ length: Math.max(0, Math.min(page, total - from)) }, (_, i) => ({ id: `r${from + i}` }));
      return way.answer(items, from + page < total ? from + page : null);
    },
    connectionProfileResolver: (): ConnectionOperationProfile => ({
      allowed_operations: [OP], catalog_slug: 'made-up', ...(options.risk ? { risk_overrides: { [OP]: options.risk } } : {}),
    }),
    manifestGetter: (slug: string) => (slug === 'made-up' ? catalog : null),
    onGatewayCall: (audit: GatewayCallAudit) => { audits.push(audit); },
    ...(options.positions === null ? {} : { listPositions: options.positions ?? AS_IT_IS }),
  } as unknown as ExecutionContext;
  const part = async (from: string, pages: number, args: Input = {}, connection = 'conn1') => {
    const out = await runCatalogOperation(
      ctx, catalog, 'made-up', { operation: OP, args }, connection, undefined, { part: { from, pages } }, undefined,
    ) as { result: { items?: Array<{ id: string; name?: string }> }; next_position: string | null };
    return { ids: (out.result.items ?? []).map(({ id, name }) => name ?? id), next: out.next_position };
  };
  return { part, asked, audits, ctx };
};
const ids = (from: number, to: number): string[] => Array.from({ length: to - from }, (_, i) => `r${from + i}`);

describe('a list read in parts', () => {
  it.each(Object.entries(WAYS))('goes on by %s, and has every record once', async (_name, way) => {
    const { part, asked, audits } = vendor(way, 47);
    const parts: string[][] = [];
    let next: string | null = '';
    while (next !== null) {
      const read = await part(next, 2, { 'query.owner': 'me' });
      parts.push(read.ids);
      next = read.next;
      expect(parts.length).toBeLessThan(5);
    }
    expect(parts).toEqual([ids(0, 20), ids(20, 40), ids(40, 47)]);
    expect(asked).toHaveLength(way.endsEmpty ? 6 : 5);
    expect(audits.map(({ pages_fetched, truncated }) => [pages_fetched, truncated])).toEqual([[2, true], [2, true], [way.endsEmpty ? 2 : 1, undefined]]);
    // What the step asked for goes along to every page that is not an address of the vendor's own.
    if (!asked.some(({ path }) => String(path).includes('skip=') || String(path).includes('/query/'))) {
      expect(asked.every((input) => input['query.owner'] === 'me' || way.graphql)).toBe(true);
    }
  });

  it('ends with the list when its last page is full', async () => {
    const { part } = vendor(WAYS['a token']!, 40);
    expect(await part('t20', 25)).toEqual({ ids: ids(20, 40), next: null });
  });

  it('is empty where the list is, or where the answer has no content', async () => {
    expect(await vendor(WAYS['a token']!, 0).part('', 1)).toEqual({ ids: [], next: null });
    const { part } = vendor(WAYS['the last record']!, 0, { answer: () => ({ result: '' }) });
    await expect(part('', 1)).resolves.toEqual({ ids: [], next: null });
  });

  it('has whole pages, also beyond the 1,000 records of a reading that follows the pages by itself', async () => {
    const { part } = vendor(WAYS['a token']!, 2_000, { page: 600 });
    const read = await part('', 3);
    expect(read.ids).toHaveLength(1_800);
    expect(read.next).toBe('t1800');
  });

  /** The same way of paging, in a pack that says how large a page may be, from a vendor that gives as many as asked for. */
  const upTo = (name: string, max: number): Way => {
    const way = WAYS[name]!;
    const pagination = structuredClone(way.pagination!) as { page_size: { max?: number } } & OperationPaginationSpec;
    pagination.page_size.max = max;
    return { ...way, pagination };
  };
  const asksFor = (input: Input): number => Number(input['query.limit'] ?? input['body.limit']);

  it.each(['a token', 'the last record', 'a count of records'])(
    'asks for the largest page the pack knows of, on every page (%s)', async (name) => {
      const { part, asked } = vendor(upTo(name, 40), 100, { page: 40 });
      const read = await part('', 2);
      expect(read.ids).toEqual(ids(0, 80));
      expect((await part(read.next!, 1)).ids).toEqual(ids(80, 100));
      expect(asked.map(asksFor)).toEqual([40, 40, 40]);
    });

  it.each([['larger', 10, 40], ['smaller', 40, 10], ['of a size that does not fit', 10, 25]])(
    'leaves nothing out where pages are numbered and the next ones are %s', async (_name, before, after) => {
      const numbered = (size: number): ReturnType<typeof vendor> =>
        vendor({ ...upTo('a page number', size), from: (input) => (Number(input['query.page']) - 1) * size }, 100, { page: size });
      const first = await numbered(before).part('', 3);
      const rest = await numbered(after).part(first.next!, 25);
      expect([...new Set([...first.ids, ...rest.ids])]).toEqual(ids(0, 100));
      expect(rest.next).toBeNull();
    });

  it.each(['a token', 'a count of records', 'a HubSpot search'])('takes the usual pages where the largest are too big for one answer (%s)', async (name) => {
    const search = name === 'a HubSpot search';
    const way = search ? { ...WAYS[name]!, from: ({ 'body.limit': _limit, ...input }: Input) => WAYS[name]!.from({ ...input, 'body.limit': 200 }) } : upTo(name, 40);
    const tooBig = search ? 200 : 40;
    const answer = (input: Input) => {
      if (asksFor(input) === tooBig) throw Object.assign(new Error('response exceeded the 16777216-byte body limit'), { details: { max_bytes: 16_777_216 } });
      const from = way.from(input);
      return way.answer(ids(from, Math.min(47, from + PAGE)).map((id) => ({ id })), from + PAGE < 47 ? from + PAGE : null);
    };
    const { part, asked } = vendor(way, 47, { answer });
    const first = await part('', 2);
    expect(first.ids).toEqual(ids(0, 20));
    expect((await part(first.next!, 3)).ids).toEqual(ids(20, 47));
    expect(asked.map(asksFor).filter((size) => size === tooBig)).toHaveLength(2);
    // Too big at the usual size too: that is said, and not tried for ever.
    const never = vendor(way, 47, { answer: () => { throw Object.assign(new Error('response exceeded the limit'), { details: { max_bytes: 1 } }); } });
    await expect(never.part('', 1)).rejects.toThrow('exceeded');
    expect(never.asked).toHaveLength(2);
  });

  it('does not repeat an oversized request when the usual page would be identical', async () => {
    const tooBig = Object.assign(new Error('response exceeded the limit'), { details: { max_bytes: 1 } });
    for (const [way, from] of [
      [upTo('a page number', PAGE), ''], [WAYS['a token']!, ''], [WAYS.HubSpot!, ''],
      // A returned continuation URL supplies its own size, even if page one had a larger limit.
      [upTo('an address in the answer', 40), '/items?skip=40'],
    ] as const) {
      const { part, asked } = vendor(way, 47, { answer: () => { throw tooBig; } });
      await expect(part(from, 1)).rejects.toBe(tooBig);
      expect(asked).toHaveLength(1);
    }
  });

  it('has no more than 25 pages, and at least one', async () => {
    const { part, asked } = vendor(WAYS['a token']!, 1_000);
    expect((await part('', 400)).next).toBe('t250');
    expect(asked).toHaveLength(25);
    expect((await part('', 0)).next).toBe('t10');
  });

  it.each([
    ['says that there is more, and not where', WAYS['the last record']!, () => ({ result: { items: [], has_more: true } })],
    ['points to another server', WAYS['an address in the answer']!, () => ({ result: { items: [{ id: 'r0' }], next: 'https://elsewhere.example/items?skip=10' } })],
    ['gives the same place again', WAYS['a token']!, () => ({ result: { items: [{ id: 'r0' }], next: 't10' } })],
    ['gives the same page whichever it is asked for', WAYS['a page number']!, () => ({ result: { items: [{ id: 'r0' }] } })],
    ['gives the same last ID again', WAYS['the last ID']!, () => ({ result: { items: [{ ids: { own: 7 } }] } })],
    ['gives a record without its ID', WAYS['the last ID']!, () => ({ result: { items: [{ ids: {} }] } })],
    ['gives an ID that is none', WAYS['the last ID']!, () => ({ result: { items: [{ ids: { own: "7' OR Name != '" } }] } })],
  ])('fails where the vendor %s, and does not read as the end', async (_name, way, answer) => {
    const { part, audits } = vendor(way, 47, { answer });
    await expect(part('', 3)).rejects.toThrow('says that its list goes on, but not where');
    expect(audits).toMatchObject([{ outcome: 'failed' }]);
  });

  it.each([
    ['a list that does not say how it goes on', { from: () => 0, answer: (items: unknown) => ({ result: { items } }) } as Way, {}],
    ['a call that is no plain read here', WAYS['a token']!, { risk: 'admin' as const }],
    ['a host that keeps no places', WAYS['a token']!, { positions: null }],
  ])('refuses %s before anything is asked', async (_name, way, options) => {
    const { part, asked } = vendor(way, 47, options);
    await expect(part('', 1)).rejects.toMatchObject({ code: 'BAD_INPUT' });
    expect(asked).toEqual([]);
  });

  it('adds the last ID to each alternative of a HubSpot search, beside what it was asked for', async () => {
    const { part, asked } = vendor(WAYS['a HubSpot search']!, 47, { answer: () => ({ result: { items: [], done: true } }) });
    const email = { propertyName: 'email', operator: 'HAS_PROPERTY' };
    const phone = { propertyName: 'phone', operator: 'HAS_PROPERTY' };
    const args = {
      'body.filterGroups': [{ filters: [email] }, { filters: [phone] }], 'body.sorts': [{ propertyName: 'createdate' }],
      'body.limit': 10, 'body.properties': ['email'],
    };
    await part('', 1, args);
    await part('200', 1, args);
    const beyond = { propertyName: 'hs_object_id', operator: 'GT', value: '200' };
    expect(asked.map((input) => input['body.filterGroups'])).toEqual([
      [{ filters: [email] }, { filters: [phone] }], [{ filters: [email, beyond] }, { filters: [phone, beyond] }],
    ]);
    expect(asked.every((input) => JSON.stringify(input['body.properties']) === '["email"]' && input['body.limit'] === 200)).toBe(true);
    expect(args['body.filterGroups']).toEqual([{ filters: [email] }, { filters: [phone] }]);
  });

  it('gives a place out under the name its host keeps it by, and asks the host what a name stands for', async () => {
    const kept = new Map<string, string>();
    const positions: ListPositionHost = {
      keep: (place, of) => { const name = `h${kept.size}`; kept.set(name, JSON.stringify([place, of])); return name; },
      open: (name, of) => {
        const [place, whose] = JSON.parse(kept.get(name) ?? '[]') as [string?, unknown?];
        if (place === undefined || JSON.stringify(whose) !== JSON.stringify(of)) throw new Error('not a place in this list');
        return place;
      },
    };
    const { part, asked } = vendor(WAYS['an address in the answer']!, 47, { positions });
    const first = await part('', 1);
    expect(first.next).toBe('h0');
    expect((await part('h0', 1)).ids).toEqual(ids(10, 20));

    asked.length = 0;
    await expect(part('/items?skip=30', 1)).rejects.toThrow('not a place in this list');
    await expect(part('h0', 1, { 'query.owner': 'someone else' })).rejects.toThrow('not a place in this list');
    await expect(part('h0', 1, {}, 'conn2')).rejects.toThrow('not a place in this list');
    expect(asked).toEqual([]);
  });
});

describe('a step that reads one part of a list', () => {
  /** The step in a recipe that has run before: everything Recued may keep, it has kept. */
  const setUp = (step: Record<string, unknown>) => {
    const { ctx, asked } = vendor(WAYS['a token']!, 47);
    const options: Array<StepOptions | undefined> = [];
    const store = createInMemoryStore();
    const run = async (place?: unknown) => {
      const result = await executeRecipe({
        ...ctx,
        ingredientExecutor: async (slug, input, output, stepOptions, meta) => {
          options.push(stepOptions);
          return ctx.ingredientExecutor(slug, input, output, stepOptions, meta);
        },
        recipe: {
          recipe_id: 'r1', version: 1, ttl: 3600, metadata: { name: 'Items', description: '', author: 'local', supported_platforms: [] },
          variables: {}, prefetch_steps: [], output: { render: [{ type: 'json', source: 'step.page' }] },
          steps: [{ id: 'page', ingredient: 'made-up', connection: 'conn1', input: { operation: OP, args: {} }, ...step }],
        } as unknown as RecipeDefinition,
        stores: { vault: {}, config: { place }, context: {}, meta: {}, step: {} },
        stepCache: { store, ingredientPolicy: () => ({ cacheable: true, ttl_seconds: 300 }) },
      });
      return { ...result, page: (result.output.render?.[0] as { data?: Input } | undefined)?.data as Json | undefined };
    };
    return { run, asked, options };
  };
  type Json = { result: { items: Array<{ id: string }> }; next_position: string | null };

  it('has a next_position beside its result, and reads as many pages as it says', async () => {
    const { run, asked, options } = setUp({ from: '{{config.place}}', pages: 2 });
    const first = await run();
    expect(first.errors).toEqual([]);
    expect([first.page!.result.items.length, first.page!.next_position, asked.length]).toEqual([20, 't20', 2]);
    const last = await run('t20');
    expect([last.page!.result.items.length, last.page!.next_position]).toEqual([20, 't40']);
    expect((await run('t40')).page!.next_position).toBeNull();
    expect(options.every((option) => option?.cache === 'fresh')).toBe(true);
  });

  it('reads one page where it does not say how many, and from the beginning where there is no place', async () => {
    const { run, asked } = setUp({ from: '{{config.place}}' });
    for (const nothing of [undefined, null, '']) expect((await run(nothing)).page!.next_position).toBe('t10');
    expect(asked).toHaveLength(3);
  });

  it('⛔ asks the vendor each time, whatever Recued kept', async () => {
    const { run, asked } = setUp({ from: '{{config.place}}', cache: 'any' });
    await run('t10');
    await run('t10');
    expect(asked).toHaveLength(2);
    // The same step without a place is answered from what was kept.
    const usual = setUp({});
    await usual.run();
    const before = usual.asked.length;
    await usual.run();
    expect(usual.asked).toHaveLength(before);
  });

  it.each([[7, 'is not a place'], [{ next: 't10' }, 'is not a place'], [['t10'], 'is not a place']])('refuses %j as a place', async (place, why) => {
    const { run, asked } = setUp({ from: '{{config.place}}' });
    const { success, errors } = await run(place);
    expect([success, errors[0]?.code]).toEqual([false, 'BAD_INPUT']);
    expect(errors[0]?.message).toContain(why);
    expect(asked).toEqual([]);
  });

  it('is refused on an action that is no pack\'s list, where it would read the beginning each time', async () => {
    const { run, asked } = setUp({ ingredient: 'something-else', input: { url: 'https://vendor.example' }, from: '{{config.place}}' });
    const { success, errors } = await run('t10');
    expect([success, errors[0]?.code]).toEqual([false, 'BAD_INPUT']);
    expect(errors[0]?.message).toContain("can't be read in parts");
    expect(asked).toEqual([]);
  });
});
