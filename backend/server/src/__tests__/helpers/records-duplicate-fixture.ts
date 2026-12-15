import type Database from 'better-sqlite3';
import type { RecordsExecutionBinding, RecordsPackRef, RecordsSchemaSnapshot } from '@recued/contracts';
import { createRecordsStore, type CreateRecordsStoreOptions } from '../../records/store.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';
import type { WsClient } from '../../ws-server.js';

export const duplicateScope = { owner: { publisher: 'test-owner', pack_slug: 'product-catalog' }, entity: 'product' };
export const duplicateClient = {
  ws: null, realm: 'fixture', connected_at: 1000, display_name: 'Paired browser',
  instance_id: 'duplicate-browser', client_token_id: 'duplicate-token', client_kind: 'webclient',
} satisfies WsClient;

const vendorOwner = { publisher: 'test-owner', pack_slug: 'vendors' };
const id = { key: 'id', slot: 'pk', kind: 'id', required: true } as const;
const schema: RecordsSchemaSnapshot = { decimal_scale: 4, entities: {
  product: { kind: 'product', fields: [
    id, { key: 'sku', slot: 's1', kind: 'string', required: true },
    { key: 'name', slot: 's2', kind: 'string', required: true },
    { key: 'bin', slot: 's3', kind: 'string', required: false },
    { key: 'details.unit_cost', slot: 'dec1', kind: 'decimal', required: false },
  ] },
  stock_receipt: { kind: 'stock_receipt', fields: [
    id, { key: 'name', slot: 's1', kind: 'string', required: true },
    { key: 'product', slot: 'r1', kind: 'ref', required: true, references: 'product' },
  ] },
} };
const vendorSchema: RecordsSchemaSnapshot = { decimal_scale: 4, entities: {
  vendor: { kind: 'vendor', fields: [id, { key: 'name', slot: 's1', kind: 'string', required: true }] },
} };

export const recordsDuplicateFixture = (db: Database.Database, options: CreateRecordsStoreOptions = {}, editableReceipts = true) => {
  const store = createRecordsStore(db, { ...options, importUndoCodec: createPreapprovalCodec(() => new Uint8Array(32).fill(9)) });
  const { owner, entity } = duplicateScope;
  const binding = (owner: RecordsPackRef, entity: string, action: 'create' | 'update'): RecordsExecutionBinding => ({
    owner, entity, action, kind: 'core.records', pack_version: 1, storage_schema_hash: '7'.repeat(64),
    declaration_hash: '8'.repeat(64), operation_digest: entity + '-' + action,
  });
  const product = binding(owner, entity, 'create');
  const receipt = binding(owner, 'stock_receipt', 'create');
  const editReceipt = binding(owner, 'stock_receipt', 'update');
  const vendor = binding(vendorOwner, 'vendor', 'create');
  const install = (b: RecordsExecutionBinding, schema: RecordsSchemaSnapshot, bindings: Record<string, RecordsExecutionBinding>) =>
    store.installNamespace({ owner: b.owner, version: b.pack_version, storage_schema_hash: b.storage_schema_hash,
      declaration_hash: b.declaration_hash, artifact_digest: b.owner.pack_slug, schema, bindings });
  install(product, schema, { product, edit_product: binding(owner, entity, 'update'), receipt,
    ...(editableReceipts ? { edit_receipt: editReceipt } : {}) });
  install(vendor, vendorSchema, { vendor });
  const add = (binding: RecordsExecutionBinding, id: string, values: Record<string, unknown>) =>
    store.execute({ binding, principal: 'fixture', args: { id, values } });
  const addProduct = (id: string, sku: string, name: string, bin?: string, unitCost?: string) =>
    add(product, id, { sku, name, ...(bin ? { bin } : {}), ...(unitCost ? { details: { unit_cost: unitCost } } : {}) });
  const addReceipt = (id: string, productId: string) =>
    add(receipt, id, { name: 'Stock delivery', product: 'product/' + productId });
  const addVendor = (id: string, name: string) => add(vendor, id, { name });
  const ref = (id: string, kind = entity, pack = owner) => {
    const row = store.reviewSnapshot(pack, kind, id)!;
    return { owner: pack, entity: kind, id, expected_incarnation: row.incarnation };
  };
  const productRow = (id: string) => store.ownerGet(owner, entity, id);
  const delivery = (id: string) => store.ownerGet(owner, 'stock_receipt', id)!;
  const reviseDelivery = (id: string, name: string) => store.execute({ binding: editReceipt,
    principal: 'fixture', args: { id, set: { name }, expected_revision: delivery(id)._record.revision, expected_version: 1 } });
  return { store, addProduct, addReceipt, addVendor, productRow, delivery, reviseDelivery,
    productRef: (id: string) => ref(id), vendorRef: (id: string) => ref(id, 'vendor', vendorOwner) };
};
