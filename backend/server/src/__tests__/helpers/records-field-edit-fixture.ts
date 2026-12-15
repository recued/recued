import type Database from 'better-sqlite3';
import type { RecordsExecutionBinding, RecordsSchemaSnapshot } from '@recued/contracts';
import { createRecordsStore, type CreateRecordsStoreOptions } from '../../records/store.js';
import type { WsClient } from '../../ws-server.js';

export const fieldEditScope = { owner: { publisher: 'local-publisher', pack_slug: 'delivery-catalog' }, entity: 'shipment' };
export const fieldEditClient = {
  ws: null, realm: 'fixture', connected_at: 1000, display_name: 'Paired browser',
  instance_id: 'owner-browser', client_token_id: 'owner-token', client_kind: 'webclient',
} satisfies WsClient;

const schema: RecordsSchemaSnapshot = { decimal_scale: 4, entities: {
  shipment: { kind: 'shipment', fields: [
    { key: 'id', slot: 'pk', kind: 'id', required: true },
    { key: 'title', slot: 's1', kind: 'string', required: true },
    { key: 'category', slot: 's2', kind: 'string', required: false, owner_editable: true },
  ] },
} };

export const recordsFieldEditFixture = (db: Database.Database, options?: CreateRecordsStoreOptions) => {
  const { owner, entity } = fieldEditScope;
  const store = createRecordsStore(db, options);
  const binding = (action: 'update' | 'create'): RecordsExecutionBinding => ({
    ...fieldEditScope, kind: 'core.records', action, pack_version: 1, storage_schema_hash: 'a'.repeat(64),
    declaration_hash: 'b'.repeat(64), operation_digest: 'shipment-' + action,
  });
  const bindings = { create: binding('create'), update: binding('update') };
  store.installNamespace({ owner, version: 1, storage_schema_hash: bindings.create.storage_schema_hash,
    declaration_hash: bindings.create.declaration_hash, artifact_digest: 'field-edit-fixture', schema, bindings });
  const read = (id: string) => store.ownerGet(owner, entity, id)!;
  const add = (id: string, title: string, category: string) =>
    store.execute({ binding: bindings.create, principal: 'fixture', args: { id, values: { title, category } } });
  const revise = (id: string, category: string) => {
    const { version, revision } = read(id)._record;
    return store.execute({ binding: bindings.update, principal: 'another-editor',
      args: { id, set: { category }, expected_version: version, expected_revision: revision } });
  };
  return { store, read, add, revise };
};
