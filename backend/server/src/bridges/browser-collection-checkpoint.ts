import type { BrowserCollectSpec } from '@recued/contracts';
import { canonicalJSONStringify } from '@recued/crypto/canonical-json';
import type { BrowserCollection } from './browser-collect.js';
import { browserDataError, type BrowserDataAccess, type BrowserDataStore } from './browser-data-store.js';

export type CollectionPrefix = Pick<BrowserCollection, 'pages' | 'records'> & {
  next_url: string;
  identities: string[];
  total?: number;
  rechecked_page?: number;
};
type Checkpoint = { plan: string; bridge: string; prefix: CollectionPrefix };

// Share the immutable snapshot store's size, eviction and expiry limits.
// A checkpoint is never a data source, even with its token relabelled.
const privateScope = (scope: BrowserDataAccess) => 'collection:' + (typeof scope === 'string' ? scope : scope.targetScope);
const plan = (spec: BrowserCollectSpec) => canonicalJSONStringify({
  items: spec.items, fields: spec.fields, next: spec.next, dedupe_by: spec.dedupe_by,
  ...(spec.where && { where: spec.where }), ...(spec.verify_empty && { verify_empty: spec.verify_empty }),
});

export function saveCollectionCheckpoint(store: BrowserDataStore, scope: BrowserDataAccess, spec: BrowserCollectSpec,
  bridge: string, prefix: CollectionPrefix): string {
  const saved = store.keep(privateScope(scope), { plan: plan(spec), bridge, prefix }, []);
  return saved.descriptor.data_ref.replace(/^data:/, 'collection:');
}

export function readCollectionCheckpoint(store: BrowserDataStore, scope: BrowserDataAccess,
  spec: BrowserCollectSpec & { url?: string }): Checkpoint {
  // Only saveCollectionCheckpoint writes this private scope. The caller
  // cannot supply captured rows, identities, a page offset or a new URL.
  const saved = store.read(privateScope(scope), spec.resume_from!.replace(/^collection:/, 'data:')).value as Checkpoint;
  if (saved.plan !== plan(spec) || saved.prefix.next_url !== spec.url) {
    throw browserDataError('the collection checkpoint needs the same plan and its exact next_url');
  }
  return saved;
}
