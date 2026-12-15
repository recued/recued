import type Database from 'better-sqlite3';
import type { RecordsExecutionBinding, RecordsSchemaSnapshot } from '@recued/contracts';
import { createRecordsStore, type CreateRecordsStoreOptions } from '../../records/store.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';
import type { WsClient } from '../../ws-server.js';

export const trashFixtureOwner = { publisher: 'local-publisher', pack_slug: 'delivery-jobs' };
export const trashFixtureScope = { owner: trashFixtureOwner, entity: 'job' };
export const trashFixtureClient = {
  ws: null, realm: 'fixture', connected_at: 1_000, display_name: 'Paired browser',
  instance_id: 'owner-browser', client_token_id: 'owner-token', client_kind: 'webclient',
} satisfies WsClient;

const schema: RecordsSchemaSnapshot = { decimal_scale: 4, entities: {
  job: { kind: 'job', fields: [
    { key: 'id', kind: 'id', slot: 'pk', required: true },
    { key: 'title', kind: 'string', slot: 's1', required: true },
    { key: 'amount', kind: 'decimal', slot: 'dec1', required: true },
    { key: 'flags.sent', kind: 'boolean', slot: 'b1', required: true },
    { key: 'parent', kind: 'ref', slot: 'r1', required: false },
  ] },
} };

export function recordsTrashFixture(db: Database.Database, opts?: CreateRecordsStoreOptions, owner = trashFixtureOwner) {
  const scope = { owner, entity: trashFixtureScope.entity };
  const store = createRecordsStore(db, {
    importUndoCodec: createPreapprovalCodec(() => new Uint8Array(32).fill(72)),
    ...opts,
  });
  const binding: RecordsExecutionBinding = {
    kind: 'core.records', action: 'create', ...scope, pack_version: 1,
    storage_schema_hash: 'a'.repeat(64), declaration_hash: 'b'.repeat(64), operation_digest: 'job-create',
  };
  if (!store.getNamespace(owner)) {
    store.installNamespace({ owner, version: 1, storage_schema_hash: binding.storage_schema_hash,
      declaration_hash: binding.declaration_hash, artifact_digest: 'test-delivery-jobs', schema, bindings: { create: binding } });
  }
  const add = (id: string, title: string, parent?: string) => store.execute({
    binding, principal: 'fixture',
    args: { id, values: { title, amount: '12.3456', flags: { sent: false }, ...(parent ? { parent } : {}) } },
  });
  const address = (id: string) => {
    const row = store.reviewSnapshot(owner, scope.entity, id)!;
    return { ...scope, id, expected_incarnation: row.incarnation,
      expected_version: row.record._record.version, expected_revision: row.record._record.revision };
  };
  return { store, add, address };
}
