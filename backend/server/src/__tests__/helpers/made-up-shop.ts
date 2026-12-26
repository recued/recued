/** A made-up repair shop: two small packs whose records people with a key each work on. For tests of what Recued does for any
 *  such pack, so they need none of the marketplace's. Staff List keeps who works there and what they did. Repair Desk keeps
 *  the jobs, and it writes who changed one into Staff List. */
import type { RecipeDefinition } from '@recued/contracts';

import type { PackByValue } from './composed-server.js';

const PUBLISHER = 'recued-core';
export const STAFF_LIST = { publisher: PUBLISHER, pack_slug: 'staff-list' } as const;
export const REPAIR_DESK = { publisher: PUBLISHER, pack_slug: 'repair-desk' } as const;
const STAFF = `${PUBLISHER}.${STAFF_LIST.pack_slug}`, REPAIRS = `${PUBLISHER}.${REPAIR_DESK.pack_slug}`;

/** A key may be given a recipe over a pack's records only when its first step refuses a caller without a contract. */
const staffOnly = { id: 'staff_only', transform: 'template', template: 'staff', fail_on: '{{context.caller.contract_id}} is_null', fail_reason: 'Staff only' };
const person = { id: 'person', op: `${STAFF}.person.get`, args: { id: '{{context.caller.contract_id}}' }, cache: 'fresh' };
const read = (id: string, op: string, key: string) => ({ id, op, args: { id: key }, cache: 'fresh' });
/** Who did it, kept in the other pack. */
const log = (what: string) => ({ id: 'log', op: `${STAFF}.change.create`, args: { values: { who: '{{step.person.record.name}}', what } } });
/** A change names the version of its pack, so each release of the pack changes every recipe that makes one. */
const change = (id: string, op: string, row: string, set: object, more: object = {}) => ({ id, op, args: { id: `{{step.${row}.record.id}}`, expected_version: 1,
  expected_revision: `{{step.${row}.record._record.revision}}`, set, unset: [] }, ...more });
const text = (label: string) => ({ type: 'string', label });

const recipe = (pack: string, recipe_id: string, name: string, variables: Record<string, unknown>, steps: ReadonlyArray<{ id: string }>): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 0, chat_exposed: true, variables, requires: [], prefetch_steps: [], steps,
  metadata: { name, description: `${name}, in a made-up repair shop.`, author: PUBLISHER, supported_platforms: [], recipe_bundle: `${PUBLISHER}/${pack}`, tags: [`pack:${pack}`] },
  depends_on: pack === STAFF_LIST.pack_slug ? [STAFF] : [STAFF, REPAIRS],
  output: { render: [{ type: 'json', source: `step.${steps.at(-1)!.id}` }] },
}) as unknown as RecipeDefinition;

/** Every pack that keeps records brings one: it stops the install on a server that cannot hold them. */
const canary = (pack: string): RecipeDefinition => ({
  recipe_id: `${pack}-require-records-runtime`, version: 1, ttl: 0, chat_exposed: false, variables: {}, prefetch_steps: [],
  metadata: { name: 'Records runtime compatibility canary', description: 'Checks that this server can hold the pack’s records.', author: PUBLISHER, supported_platforms: [], recipe_bundle: `${PUBLISHER}/${pack}` },
  steps: [{ id: 'require_runtime', op: 'core.records.require-runtime', args: {} }], output: { render: [] },
}) as unknown as RecipeDefinition;

const ARGS: Record<string, unknown[]> = {
  create: [{ key: 'id', type: 'string' }, { key: 'values', type: 'object', required: true }],
  get: [{ key: 'id', type: 'string', required: true, affects_target: true }],
  search: [{ key: 'filters', type: 'object' }, { key: 'sort', type: 'string' }, { key: 'cursor', type: 'string' }, { key: 'limit', type: 'number' }],
  update: [{ key: 'id', type: 'string', required: true, affects_target: true }, { key: 'expected_version', type: 'number', required: true },
    { key: 'expected_revision', type: 'number', required: true }, { key: 'set', type: 'object' }, { key: 'unset', type: 'array' }],
};
/** `tables`: each field's name and where it is stored, with a `?` where it may be missing. `operations`: what each may do, in the words the owner is asked with. */
const pack = (slug: string, name: string, tables: Record<string, Record<string, string>>, operations: Record<string, string>, recipes: readonly RecipeDefinition[], dependencies: readonly string[] = []): PackByValue => ({
  recipes: [...recipes, canary(slug)],
  manifest: {
    manifest_version: 2, slug, publisher: PUBLISHER, name, description: `${name} of a made-up repair shop.`, version: 1, recipes: [],
    requires: ['install_bulk_pack', ...(recipes.some((one) => JSON.stringify(one).includes('core.mail.send')) ? ['mail_send'] : [])],
    tags: [`pack:${slug}`], pack_kind: 'app_pack', service_kind: 'workflow',
    dependencies: dependencies.map((other) => ({ type: 'pack', slug: other, min_version: 1 })),
    contents: [
      { type: 'composition', composition: { schema_version: 1, slug, ingredients: [{ slug: `${slug}-records`, kind: 'storage',
        entities: Object.fromEntries(Object.entries(tables).map(([entity, fields]) => [entity, { fields: Object.entries({ id: 'pk', ...fields }).map(([maps_to, place]) => ({ maps_to, field_path: place.replace('?', ''), type: 'string', ...(place.endsWith('?') ? { optional: true } : {}), source_operation: `${entity}.search` })) }])) }],
      operations: Object.entries(operations).map(([op, description]) => {
        const [entity, action] = op.split('.') as [string, string];
        return { op, ingredient: `${slug}-records`, risk: action === 'get' || action === 'search' ? 'read' : 'write', approval: 'never', description, args: ARGS[action], bind: { kind: 'core.records', action, entity } };
      }) } },
      ...recipes.map(({ recipe_id }) => ({ type: 'recipe', slug: recipe_id, version: 1, visible: true })),
      { type: 'recipe', slug: `${slug}-require-records-runtime`, version: 1, visible: false },
    ],
  },
});

/** Two recipes for people with a key, and two for the owner alone. */
export const staffList = pack('staff-list', 'Staff List',
  { person: { name: 's1' }, change: { who: 's1', what: 's2' } },
  { 'person.get': 'Read one person.', 'person.search': 'Page the people.', 'person.create': 'Put a person on the list.',
    'change.search': 'Page what people did.', 'change.create': 'Write down who did it.' },
  [
    recipe('staff-list', 'set-up-phone', 'Set up this phone', { name: text('Your name') }, [staffOnly, person,
      { id: 'added', op: `${STAFF}.person.create`, args: { id: '{{context.caller.contract_id}}', values: { name: '{{config.name}}' } }, skip_when: '{{step.person.record}} is_not_null' } as never,
      { id: 'log', op: `${STAFF}.change.create`, args: { values: { who: '{{config.name}}', what: 'Set up a phone' } } } as never]),
    recipe('staff-list', 'who-am-i', 'Who am I', {}, [staffOnly, person]),
    recipe('staff-list', 'see-people', 'People', {}, [{ id: 'people', op: `${STAFF}.person.search`, args: {} } as never]),
    recipe('staff-list', 'see-changes', 'What people did', {}, [{ id: 'changes', op: `${STAFF}.change.search`, args: {} } as never]),
  ]);

const job = read('job', `${REPAIRS}.job.get`, '{{config.id}}');
/** Adds the row the first time and changes it after that. */
const kept = (table: string, key: string, values: object) => [read('was', `${REPAIRS}.${table}.get`, key),
  { id: 'added', op: `${REPAIRS}.${table}.create`, args: { id: key, values: { job: '{{config.id}}', ...values } }, skip_when: '{{step.was.record}} is_not_null' },
  change('changed', `${REPAIRS}.${table}.update`, 'was', values, { skip_when: '{{step.was.record}} is_null' })];
export const repairDesk = pack('repair-desk', 'Repair Desk',
  { job: { what: 's1', stage: 's2', note: 's3?' }, price: { job: 's1', amount: 's2' }, point: { job: 's1', mark: 's2' } },
  { 'job.get': 'Read one job.', 'job.search': 'Page the jobs.', 'job.create': 'Take in a job.', 'job.update': 'Change a job.',
    'price.get': 'Read one price.', 'price.search': 'Page the prices.', 'price.create': 'Put a price on a job.', 'price.update': 'Change the price of a job.',
    'point.get': 'Read one checked point.', 'point.search': 'Page the checked points.', 'point.create': 'Record a checked point.', 'point.update': 'Change a checked point.' },
  [
    recipe('repair-desk', 'see-jobs', 'See the jobs', {}, [staffOnly, { id: 'jobs', op: `${REPAIRS}.job.search`, args: {}, cache: 'fresh' } as never]),
    recipe('repair-desk', 'take-in-job', 'Take in a job', { id: text('Number'), what: text('What it is') }, [staffOnly, person,
      { id: 'job', op: `${REPAIRS}.job.create`, args: { id: '{{config.id}}', values: { what: '{{config.what}}', stage: 'new' } } } as never, log('Took in a job')]),
    recipe('repair-desk', 'move-job', 'Move a job', { id: text('Number'), stage: text('Stage') }, [staffOnly, person, job,
      change('moved', `${REPAIRS}.job.update`, 'job', { stage: '{{config.stage}}' }), log('Moved a job')]),
    recipe('repair-desk', 'correct-job', 'Correct a job', { id: text('Number'), what: text('What it is') }, [staffOnly, person, job,
      change('corrected', `${REPAIRS}.job.update`, 'job', { what: '{{config.what}}' }), log('Corrected a job')]),
    recipe('repair-desk', 'price-job', 'Put a price on a job', { id: text('Number'), amount: text('Price') }, [staffOnly, person, job,
      ...kept('price', '{{config.id}}', { amount: '{{config.amount}}' }), log('Put a price on a job')]),
    recipe('repair-desk', 'check-job', 'Check a point of a job', { id: text('Number'), point: text('Point'), mark: text('Mark') }, [staffOnly, person, job,
      ...kept('point', '{{config.id}}.{{config.point}}', { mark: '{{config.mark}}' }), log('Checked a point')]),
    recipe('repair-desk', 'email-customer', 'Email the customer', { mailbox: text('From'), to: text('To'), body: text('Text') }, [staffOnly, person,
      { id: 'sent', op: 'core.mail.send', args: { sender_mail_instance: '{{config.mailbox}}', to: ['{{config.to}}'], subject: 'Your repair', body: '{{config.body}}', body_format: 'text' } } as never, log('Emailed the customer')]),
  ], ['staff-list']);
