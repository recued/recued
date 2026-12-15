/** D-410 slice 1c — a fixture Records pack whose charge declares Take a payment settling an invoice (§3.4, 10-12).
 *
 *  Shared by `d-410-slice-1c-records-refusals.test.ts` (installed through `records-pack-harness.ts`) and the slice's
 *  live drive, which installs the same manifest on a real server: one fixture, so the drive runs what the tests ran.
 *  The "vendor" is Recued's own store, as §3.4, rule 10 has it for Recued's ops: no vendor is invented. */
import {
  BULK_PACK_INSTALL_PERMISSION, type BulkPackManifest, type OpTermDeclaration, type RecipeDefinition,
} from '@recued/contracts';

export const SLUG = 'd410-invoices';
export const INGREDIENT = 'd410-invoices-records';

/** A charge against an invoice: the customer and the amount are the charge's own; the invoice is read back by its
 *  id, fresh, and must be the customer's, still open, and owe at least the amount. */
export const TAKE_PAYMENT: OpTermDeclaration = {
  term: 'take_payment',
  counterparty: { kind: 'person', from: [{ arg: 'values.customer' }] },
  measure: { kind: 'money_in', amount: { arg: 'values.amount' }, currency: { arg: 'values.currency' }, unit: 'minor' },
  settles: {
    record: 'invoice', from: { arg: 'values.invoice_id' },
    read: {
      op: 'invoice.get', args: { id: 'values.invoice_id' }, record_at: 'record',
      fields: { counterparty: 'customer', due: 'due', currency: 'currency', state: 'status' },
      due_unit: 'minor', done: ['paid'],
    },
  },
};

/** Recording a payment the customer made against an invoice: the payment must be the invoice's whole amount still due
 *  (Record a payment compares equal), from its customer. Its proof is tried against the store. No recipe uses it, and
 *  a Records op is never a direct call either (D-221 §3.3: only behind a receiving recipe). */
export const RECORD_PAYMENT: OpTermDeclaration = {
  term: 'record_payment',
  counterparty: { kind: 'person', from: [{ arg: 'values.customer' }] },
  record: { from: [{ arg: 'values.invoice_id' }] },
  measure: { kind: 'money_in', amount: { arg: 'values.amount' }, currency: { arg: 'values.currency' }, unit: 'minor' },
  settles: {
    record: 'invoice', from: { arg: 'values.invoice_id' },
    read: {
      op: 'invoice.get', args: { id: 'values.invoice_id' }, record_at: 'record',
      fields: { counterparty: 'customer', due: 'due', currency: 'currency', state: 'status' },
      due_unit: 'minor', done: ['paid'],
    },
  },
};

const records = (entity: string) => ({ kind: 'core.records', action: '', entity });
export const FIXTURE = {
  manifest_version: 2, slug: SLUG, publisher: 'recued-core', name: 'D-410 invoices (fixture)',
  description: 'A test pack: charges against invoices, each charge checked against its invoice.',
  version: 1, recipes: [], requires: [BULK_PACK_INSTALL_PERMISSION], tags: ['test'], pack_kind: 'app_pack',
  // No floor: this server reports the last release's version and meets none newer (install warns; the corpus refuses).
  contents: [
    { type: 'recipe', slug: `${SLUG}-require-records-runtime`, version: 1, visible: false },
    // The recipes the owner runs: shipped in the pack, so a real server installs them as it does a shipped pack's.
    ...['d410-invoice', 'd410-charge', 'd410-charge-all', 'd410-fix', 'd410-payout'].map((slug) => ({ type: 'recipe', slug, version: 1 })),
    { type: 'composition', composition: {
    schema_version: 1, slug: SLUG,
    ingredients: [{ slug: INGREDIENT, kind: 'storage', entities: {
      invoice: { fields: [
        { maps_to: 'id', field_path: 'pk', type: 'string', pii: 'external_id' },
        { maps_to: 'customer', field_path: 's1', type: 'string', pii: 'external_id' },
        { maps_to: 'currency', field_path: 's2', type: 'string' },
        { maps_to: 'status', field_path: 's3', type: 'string' },
        { maps_to: 'due', field_path: 'n1', type: 'number' },
      ] },
      payment: { fields: [
        { maps_to: 'id', field_path: 'pk', type: 'string', pii: 'external_id' },
        { maps_to: 'invoice_id', field_path: 's1', type: 'string', pii: 'external_id' },
        { maps_to: 'customer', field_path: 's2', type: 'string', pii: 'external_id' },
        { maps_to: 'currency', field_path: 's3', type: 'string' },
        { maps_to: 'amount', field_path: 'n1', type: 'number' },
      ] },
      charge: { fields: [
        { maps_to: 'id', field_path: 'pk', type: 'string', pii: 'external_id' },
        { maps_to: 'invoice_id', field_path: 's1', type: 'string', pii: 'external_id' },
        { maps_to: 'customer', field_path: 's2', type: 'string', pii: 'external_id' },
        { maps_to: 'currency', field_path: 's3', type: 'string' },
        { maps_to: 'amount', field_path: 'n1', type: 'number' },
      ] },
    } }],
    operations: [
      { op: 'invoice.create', ingredient: INGREDIENT, risk: 'write', approval: 'never', description: 'Create an invoice for a customer.',
        args: [{ key: 'id', type: 'string' }, { key: 'values', type: 'object', required: true }],
        bind: { ...records('invoice'), action: 'create' } },
      { op: 'invoice.get', ingredient: INGREDIENT, risk: 'read', approval: 'never', description: 'Read one invoice by its id.',
        args: [{ key: 'id', type: 'string', required: true, affects_target: true }],
        bind: { ...records('invoice'), action: 'get' } },
      { op: 'invoice.update', ingredient: INGREDIENT, risk: 'write', approval: 'never', description: 'Change an invoice.',
        args: [{ key: 'id', type: 'string', required: true, affects_target: true }, { key: 'expected_version', type: 'number', required: true },
          { key: 'expected_revision', type: 'number', required: true }, { key: 'set', type: 'object' }, { key: 'unset', type: 'array' }],
        bind: { ...records('invoice'), action: 'update' } },
      { op: 'charge.create', ingredient: INGREDIENT, risk: 'write', approval: 'never', description: 'Charge a customer against one of their invoices.',
        args: [{ key: 'id', type: 'string' }, { key: 'values', type: 'object', required: true }],
        bind: { ...records('charge'), action: 'create' }, terms: [TAKE_PAYMENT] },
      // D-410 slice 2 — a payout recorded with no terms: its name trips the money flag, which nothing answers, so it
      // asks every time in a run nobody watches (§3.5; §3.4, 6).
      { op: 'payout.create', ingredient: INGREDIENT, risk: 'write', approval: 'never',
        description: 'Record a payout made to a customer.',
        args: [{ key: 'id', type: 'string' }, { key: 'values', type: 'object', required: true }],
        bind: { ...records('payment'), action: 'create' } },
      { op: 'payment.create', ingredient: INGREDIENT, risk: 'write', approval: 'never',
        description: 'Record a payment a customer made against one of their invoices.',
        args: [{ key: 'id', type: 'string' }, { key: 'values', type: 'object', required: true }],
        bind: { ...records('payment'), action: 'create' }, terms: [RECORD_PAYMENT] },
    ],
  } }],
} as unknown as BulkPackManifest;

const recipe = (recipe_id: string, variables: Record<string, unknown>, steps: unknown[]): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 60,
  metadata: { name: recipe_id, description: 'D-410 slice 1c fixture.', author: 'recued-core', supported_platforms: [],
    recipe_bundle: `recued-core/${SLUG}` },
  // Each with its label, as an installed recipe's variables must have.
  variables: Object.fromEntries(Object.entries(variables).map(([key, spec]) => [key, { label: key.replace(/_/g, ' '), ...(spec as object) }])),
  prefetch_steps: [], steps, output: { render: [], sidebar: [] },
} as unknown as RecipeDefinition);
const op = (name: string) => `recued-core.${SLUG}.${name}`;
const text = { type: 'string' }, number = { type: 'number' };
/** Every Records pack carries its generated, inert compatibility canary (`records/pack-review.ts`). */
const CANARY = {
  recipe_id: `${SLUG}-require-records-runtime`, version: 1, ttl: 0,
  metadata: { name: 'Records runtime compatibility canary',
    description: 'Use “Records runtime” in Recued. It helps you complete this workflow using the connections and settings you choose.',
    author: 'recued-core', supported_platforms: [], recipe_bundle: `recued-core/${SLUG}` },
  variables: {}, prefetch_steps: [], steps: [{ id: 'require_runtime', op: 'core.records.require-runtime', args: {} }],
  output: { render: [] }, chat_exposed: false,
} as unknown as RecipeDefinition;

export const RECIPES: Record<string, RecipeDefinition> = {
  [`${SLUG}-require-records-runtime`]: CANARY,
  'd410-invoice': recipe('d410-invoice', { id: text, customer: text, currency: text, status: text, due: number }, [
    { id: 'made', op: op('invoice.create'), args: { id: '{{config.id}}', values: {
      customer: '{{config.customer}}', currency: '{{config.currency}}', status: '{{config.status}}', due: '{{config.due}}' } } },
  ]),
  'd410-charge': recipe('d410-charge', { invoice_id: text, customer: text, currency: text, amount: number }, [
    { id: 'charge', op: op('charge.create'), args: { values: {
      invoice_id: '{{config.invoice_id}}', customer: '{{config.customer}}', currency: '{{config.currency}}', amount: '{{config.amount}}' } } },
  ]),
  'd410-charge-all': recipe('d410-charge-all', { charges: { type: 'array' } }, [
    { id: 'charges', op: op('charge.create'), foreach: '{{config.charges}}', args: { values: {
      invoice_id: '{{item.invoice_id}}', customer: '{{item.customer}}', currency: '{{item.currency}}', amount: '{{item.amount}}' } } },
  ]),
  'd410-payout': recipe('d410-payout', { invoice_id: text, customer: text, currency: text, amount: number }, [
    { id: 'payout', op: op('payout.create'), args: { values: {
      invoice_id: '{{config.invoice_id}}', customer: '{{config.customer}}', currency: '{{config.currency}}', amount: '{{config.amount}}' } } },
  ]),
  // The owner fixes the invoice, as Data's record page does: reads it, then sets what was wrong.
  'd410-fix': recipe('d410-fix', { id: text, customer: text, due: number }, [
    { id: 'invoice', op: op('invoice.get'), args: { id: '{{config.id}}' }, cache: 'fresh' },
    { id: 'fixed', op: op('invoice.update'), args: { id: '{{config.id}}', expected_version: 1,
      expected_revision: '{{step.invoice.record._record.revision}}', set: { customer: '{{config.customer}}', due: '{{config.due}}' }, unset: [] } },
  ]),
};

export const GOOD = { invoice_id: 'inv_1', customer: 'ana@example.com', currency: 'USD', amount: 12_500 };
