/** D-437 — a long file on a server composed as `recued serve` composes it: a pack's recipe saves its lines, the server
 *  answers others meanwhile, and the owner's Stop ends it. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { RecipeDefinition, RecordsImportResult } from '@recued/contracts';

import { makeExecuteHandlers } from '../execute-handler.js';
import type { WsClient } from '../ws-server.js';
import { closeComposedServers, composedServer, type PackByValue } from './helpers/composed-server.js';

const PUBLISHER = 'recued-core', PRICES = { publisher: PUBLISHER, pack_slug: 'price-list' };
const recipe = (recipe_id: string, rest: Record<string, unknown>): RecipeDefinition => ({ recipe_id, version: 1, ttl: 0, variables: {}, prefetch_steps: [],
  metadata: { name: recipe_id, description: 'For a made-up price list.', author: PUBLISHER, supported_platforms: [], recipe_bundle: `${PUBLISHER}/price-list` }, ...rest }) as unknown as RecipeDefinition;
const importPrices = recipe('import-prices', {
  requires: [], depends_on: [`${PUBLISHER}.price-list`],
  variables: { csv: { type: 'text', label: 'Lines', default: '' }, check: { type: 'boolean', label: 'Check first', default: false } },
  steps: [{ id: 'saved', op: `${PUBLISHER}.price-list.item.import`, args: { csv: '{{config.csv}}', dry_run: '{{config.check}}',
    spec: { columns: [{ column: 'Name', field: 'name' }, { column: 'Price', field: 'price' }], dedup_on: ['name'] } } }],
  output: { render: [{ type: 'json', source: 'step.saved' }] },
});
const canary = recipe('price-list-require-records-runtime', { chat_exposed: false, steps: [{ id: 'require_runtime', op: 'core.records.require-runtime', args: {} }], output: { render: [] } });
const field = (maps_to: string, field_path: string) => ({ maps_to, field_path, type: 'string', source_operation: 'item.get', label: maps_to });
const priceList: PackByValue = { recipes: [importPrices, canary], manifest: {
  manifest_version: 2, slug: 'price-list', publisher: PUBLISHER, name: 'Price List', description: 'What a made-up shop asks for things.', version: 1, recipes: [],
  requires: ['install_bulk_pack'], tags: ['pack:price-list'], pack_kind: 'app_pack', service_kind: 'workflow',
  contents: [{ type: 'composition', composition: { schema_version: 1, slug: 'price-list',
    ingredients: [{ slug: 'price-list-records', kind: 'storage', entities: { item: { fields: [field('id', 'pk'), field('name', 's1'), field('price', 's2')] } } }],
    operations: [
      { op: 'item.get', ingredient: 'price-list-records', risk: 'read', approval: 'never', description: 'Read one price.', args: [{ key: 'id', type: 'string', required: true, affects_target: true }],
        bind: { kind: 'core.records', action: 'get', entity: 'item' } },
      { op: 'item.import', ingredient: 'price-list-records', risk: 'write', approval: 'never', description: 'Save the lines of a file.',
        args: [{ key: 'csv', type: 'string' }, { key: 'csv_ref', type: 'object' }, { key: 'spec', type: 'object', required: true }, { key: 'dry_run', type: 'boolean' }],
        bind: { kind: 'core.records', action: 'import', entity: 'item' } },
    ] } },
  { type: 'recipe', slug: importPrices.recipe_id, version: 1, visible: true }, { type: 'recipe', slug: canary.recipe_id, version: 1, visible: false }],
} };

let server: Awaited<ReturnType<typeof composedServer>>;
const lines = (from: number, count: number) => ['Name,Price', ...Array.from({ length: count }, (_, n) => `Thing ${from + n},${n}`)].join('\n');
const kept = () => server.storage.recordsStore!.getNamespace(PRICES)!.quota.row_count;
const run = (config: Record<string, unknown>) => makeExecuteHandlers(server.execution.executeDeps)!.handlers.execute(
  { recipe_id: importPrices.recipe_id, trigger_source: 'manual', config } as never, { client_kind: 'webclient', instance_id: 'office-mac' } as WsClient);
const saved = (answer: Awaited<ReturnType<typeof run>>) => (answer.output!.render![0] as unknown as { data: RecordsImportResult }).data;
const turn = () => new Promise((resolve) => { setImmediate(resolve); });

beforeAll(async () => {
  server = await composedServer([priceList]);
  await server.install('price-list');
}, 60_000);
afterAll(closeComposedServers);

it('saves a long file while the server goes on answering, and checks it first the same way', async () => {
  expect(saved(await run({ csv: lines(0, 450), check: true }))).toMatchObject({ dry_run: true, written: 450, not_attempted: 0 });
  expect(kept()).toBe(0);
  const seen = new Set<number>();
  let going = true;
  const others = (async () => { while (going) { seen.add(kept()); await turn(); } })();
  expect(saved(await run({ csv: lines(0, 450) }))).toMatchObject({ written: 450, not_attempted: 0 });
  going = false;
  await others;
  expect([...seen]).toEqual(expect.arrayContaining([100, 200, 300, 400]));
});

it('ends a file when the owner stops its run, and keeps in the history how far it came', async () => {
  const before = kept(), runs = server.execution.executeDeps.inFlightRegistry!;
  const going = run({ csv: lines(10_000, 5_000) });
  while (kept() < before + 200) await turn();
  expect(runs.kill(runs.snapshot().entries[0]!.run_id!)).toBe('killed');
  expect((await going).success).toBe(false);
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  const came = kept() - before;
  expect(came).toBeGreaterThanOrEqual(200);
  expect(came).toBeLessThan(5_000);
  await server.storage.drainAuditWrites!();
  const [last] = (server.storage.db.prepare('SELECT data FROM audit_activities').all() as Array<{ data: string }>).map(({ data }) => JSON.parse(data) as { action: string; detail: string })
    .filter(({ action }) => action === 'records_import').slice(-1);
  expect(JSON.parse(last!.detail)).toMatchObject({ rows_read: 5_000, written: came, not_attempted: 5_000 - came, halted_reason: 'The run was stopped.' });
});
