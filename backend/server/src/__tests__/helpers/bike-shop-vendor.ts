/** A made-up vendor with customers, and a made-up desk that keeps them: two small packs and the vendor's side of the wire. For
 *  tests of what Recued does with any such pair, so they need none of the marketplace's. */
import type { RecipeDefinition } from '@recued/contracts';

import type { PackByValue } from './composed-server.js';

const PUBLISHER = 'recued-core', AUTHOR = PUBLISHER;
export const DESK = { publisher: PUBLISHER, pack_slug: 'front-desk' } as const;
export const CUSTOMERS = 'customers-from-the-shop';
const base = 'https://api.bike-shop.example';

const canary: RecipeDefinition = {
  recipe_id: 'front-desk-require-records-runtime', version: 1, ttl: 0, chat_exposed: false, variables: {}, prefetch_steps: [],
  metadata: { name: 'Records runtime compatibility canary', description: 'Checks that this server can hold the pack’s records.', author: AUTHOR, supported_platforms: [], recipe_bundle: `${PUBLISHER}/front-desk` },
  steps: [{ id: 'require_runtime', op: 'core.records.require-runtime', args: {} }], output: { render: [] },
} as unknown as RecipeDefinition;

/** Reads the customers part by part, shapes them, and names what saves them. */
export const importCustomers: RecipeDefinition = {
  recipe_id: CUSTOMERS, version: 1, ttl: 0, chat_exposed: true, requires: [], depends_on: [`${PUBLISHER}.bike-shop`, `${PUBLISHER}.front-desk`],
  metadata: { name: 'Customers from the Bike Shop', description: 'Reads the shop’s customers for the desk.', author: AUTHOR, supported_platforms: [], recipe_bundle: `${PUBLISHER}/front-desk`, tags: ['pack:front-desk'] },
  variables: { only: { type: 'text', label: 'Only this town', default: '' } }, prefetch_steps: [],
  steps: [
    { id: 'page', op: `${PUBLISHER}.bike-shop.customer.list`, args: { 'query.town': '{{config.only}}' }, from: '{{context.import.position}}' },
    { id: 'people', transform: 'map', array: '{{step.page.result.customers}}', expression: { id: 'shop-{{item.id}}', values: { name: '{{item.name}}', email: '{{item.email}}' } } },
  ],
  output: { render: [{ type: 'json', source: 'step.people' }],
    import: { rows: '{{step.people}}', next: '{{step.page.next_position}}', save: `${PUBLISHER}.front-desk.customer.batch` } },
} as unknown as RecipeDefinition;

export const bikeShop: PackByValue = { recipes: [], manifest: {
  manifest_version: 2, slug: 'bike-shop', publisher: PUBLISHER, name: 'Bike Shop', description: 'The customers of a made-up shop.', version: 1, recipes: [],
  requires: ['install_bulk_pack', 'read_connection_bike_shop'], tags: ['pack:bike-shop'], pack_kind: 'app_pack', service_kind: 'entity_platform',
  connection_requirements: [{ api_base: base, vendor: 'bike_shop', auth: { type: 'bearer' } }],
  contents: [{ type: 'composition', composition: { schema_version: 1, slug: 'bike-shop', catalog_kind: 'official', tags: ['bike-shop'],
    ingredients: [{ slug: 'bike-shop', kind: 'http', http: { base, connection: 'bike_shop' } }],
    operations: [{ op: 'customer.list', ingredient: 'bike-shop', risk: 'read', approval: 'never', description: 'List the customers.', args: [{ key: 'query.town', type: 'string' }],
      bind: { kind: 'rest', method: 'GET', path_template: '/customers' }, result_path: 'customers',
      pagination: { style: 'query_token', page_size: { placement: 'query', param: 'limit', value: 100 }, token_from: 'next', token_to: { placement: 'query', param: 'after' } } }],
  } }],
} };

const text = (maps_to: string, field_path: string) => ({ maps_to, field_path: field_path.replace('?', ''), type: 'string', source_operation: 'customer.get', label: maps_to, ...(field_path.endsWith('?') ? { optional: true } : {}) });
export const frontDesk: PackByValue = { recipes: [importCustomers, canary], manifest: {
  manifest_version: 2, slug: 'front-desk', publisher: PUBLISHER, name: 'Front Desk', description: 'The customers of a made-up desk.', version: 1, recipes: [],
  requires: ['install_bulk_pack'], tags: ['pack:front-desk'], pack_kind: 'app_pack', service_kind: 'workflow', dependencies: [{ type: 'pack', slug: 'bike-shop', min_version: 1 }],
  contents: [{ type: 'composition', composition: { schema_version: 1, slug: 'front-desk',
    ingredients: [{ slug: 'front-desk-records', kind: 'storage', entities: { customer: { fields: [text('id', 'pk'), text('name', 's1'), text('email', 's2?')] } } }],
    operations: [
      { op: 'customer.get', ingredient: 'front-desk-records', risk: 'read', approval: 'never', description: 'Read one customer.', args: [{ key: 'id', type: 'string', required: true, affects_target: true }], bind: { kind: 'core.records', action: 'get', entity: 'customer' } },
      { op: 'customer.batch', ingredient: 'front-desk-records', risk: 'write', approval: 'never', description: 'Save several customers.', args: [{ key: 'ops', type: 'array', required: true }],
        bind: { kind: 'core.records', action: 'batch', entity: 'customer', allow: [{ entity: 'customer', action: 'create' }, { entity: 'customer', action: 'update' }] } },
    ] } },
    { type: 'recipe', slug: CUSTOMERS, version: 1, visible: true }, { type: 'recipe', slug: canary.recipe_id, version: 1, visible: false }],
} };

/** The recipes of a made-up app that keeps the desk's customers: it hands in a list of its own, says yes to it, and has the
 *  shop's customers read for itself. */
const ofTheApp = (recipe_id: string, name: string, rest: Record<string, unknown>): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 0, chat_exposed: true, requires: [], depends_on: [`${PUBLISHER}.bike-shop`, `${PUBLISHER}.front-desk`],
  metadata: { name, description: `${name}, for the counter app.`, author: AUTHOR, supported_platforms: [], recipe_bundle: `${PUBLISHER}/counter-app`, tags: ['pack:counter-app'] },
  prefetch_steps: [], ...rest,
}) as unknown as RecipeDefinition;
export const HAND_IN = 'hand-in-customers', SAY_YES = 'save-handed-in-customers', READ_ONLY = 'read-customers';
const counterRecipes = [
  ofTheApp(HAND_IN, 'Hand in customers', {
    variables: { rows: { type: 'array', label: 'Customers', default: [] }, list: { type: 'text', label: 'Name of the list', default: '' }, last: { type: 'boolean', label: 'This is the last part', default: false },
      by: { type: 'text', label: 'Who does it', default: '' } },
    steps: [
      { id: 'known', guard: '{{config.by}} is_empty', fail_reason: 'Say who hands them in.' },
      { id: 'people', transform: 'map', array: '{{config.rows}}', expression: { id: 'desk-{{item.id}}', values: { name: '{{item.name}}', email: '{{item.email}}' } } },
    ],
    output: { render: [], import: { rows: '{{step.people}}', list: '{{config.list}}', last: '{{config.last}}', save: `${PUBLISHER}.front-desk.customer.batch` } },
  }),
  ofTheApp(SAY_YES, 'Save handed-in customers', {
    variables: { import_id: { type: 'text', label: 'Import', default: '' }, review_id: { type: 'text', label: 'Review', default: '' }, on_changed: { type: 'text', label: 'Those that changed', default: 'keep' } },
    steps: [{ id: 'staff', transform: 'template', template: 'ok', fail_on: '{{context.caller.contract_id}} is_null', fail_reason: 'Only the counter app can do this.' },
      { id: 'save', op: `${PUBLISHER}.front-desk.customer.batch`, args: { import_id: '{{config.import_id}}', review_id: '{{config.review_id}}', on_changed: '{{config.on_changed}}' } }],
    output: { render: [{ type: 'json', source: 'step.save' }] },
  }),
  ofTheApp(READ_ONLY, 'Read customers', {
    variables: { only: { type: 'text', label: 'Only this town', default: '' } }, steps: importCustomers.steps,
    output: { render: [], import: { rows: '{{step.people}}', next: '{{step.page.next_position}}' } },
  }),
];
export const counterApp: PackByValue = { recipes: counterRecipes, manifest: {
  manifest_version: 2, slug: 'counter-app', publisher: PUBLISHER, name: 'Counter App', description: 'What a made-up app does at the desk.', version: 1, recipes: [],
  requires: ['install_bulk_pack'], tags: ['pack:counter-app'], pack_kind: 'app_pack', service_kind: 'workflow',
  dependencies: [{ type: 'pack', slug: 'bike-shop', min_version: 1 }, { type: 'pack', slug: 'front-desk', min_version: 1 }],
  contents: counterRecipes.map(({ recipe_id }) => ({ type: 'recipe', slug: recipe_id, version: 1, visible: true })),
} };

export interface Asked { from: number; town: string; authorization: string }
/** The shop's own side: `answer` may refuse a request instead. */
export const shopAnswers = (count: number, answer?: (asked: Asked) => Response | undefined) => {
  const asked: Asked[] = [];
  const respond = (url: string, init?: RequestInit): Response | undefined => {
    if (!url.startsWith(base)) return undefined;
    const { searchParams } = new URL(url), limit = Number(searchParams.get('limit') ?? 10);
    const one: Asked = { from: Number((searchParams.get('after') ?? 'c0').slice(1)), town: searchParams.get('town') ?? '', authorization: new Headers(init?.headers).get('authorization') ?? '' };
    asked.push(one);
    const refused = answer?.(one);
    if (refused !== undefined) return refused;
    const customers = Array.from({ length: Math.min(limit, count - one.from) }, (_, i) => ({ id: one.from + i + 1, name: `Customer ${one.from + i + 1}`, email: `c${one.from + i + 1}@example.com` }));
    const next = one.from + customers.length;
    return Response.json({ customers, ...(next < count ? { next: `c${next}` } : {}) });
  };
  return { asked, respond };
};
